// Stage 7 — precomputed recommendations for every catalog album.
//
// Candidate pool per album:
//   - the CLIP_NEIGHBOURS nearest covers by CLIP (visual semantics),
//   - the DESCRIPTOR_NEIGHBOURS nearest by the app's own 512-d descriptor,
//     which encodes spatial palette, so colour matches are not missed,
//   - every album by the same artist and by Deezer-related artists.
// Each album carries its CLIP vector, which the engine scores as its own
// signal in art_style and balanced (see CLIP_SIMILARITY_* in visualEngine).
// The app's own `rankDistinctRecommendationTiers` then scores the pool, so
// the results match what the runtime would compute. Deezer related-artist
// rank stands in for the old Last.fm artist similarity.
//
// Ranking runs on worker threads (--rank-workers, default cores − 2, max 8)
// and saves each batch as it finishes, so a rerun resumes.
//
// Writes `recommendations` (one compact JSON row per album) and
// `recommendations.html` for QA.

import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { createJiti } from 'jiti';
import { deezerList, FailureStreak, isPermanentMiss } from '../lib/sources.mjs';
import { catalogAlbumId, toAppAlbum } from '../lib/albumRecord.mjs';
import { decodeDescriptor } from './features.mjs';
import { CLIP_MODEL_ID } from './clip.mjs';
import { finalCatalog } from './report.mjs';

const SRC_LIB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src/lib');
const CLIP_NEIGHBOURS = 300;
const DESCRIPTOR_NEIGHBOURS = 150;
const RELATED_PER_ARTIST = 50;
const RESULTS_PER_MODE = 18;
const MODES = ['art_style', 'balanced', 'music_relation'];

function log(message) {
  console.log(`[rank] ${message}`);
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

/** Packs equal-length vectors into one Float32Array (row-major). */
export function packVectors(vectors, dimensions) {
  const packed = new Float32Array(vectors.length * dimensions);
  vectors.forEach((vector, row) => packed.set(vector, row * dimensions));
  return packed;
}

/** Indices of the k rows with the highest dot product with row `query`,
 * excluding `query` itself, best first. Uses a size-k min-heap. */
export function nearestRows(packed, dimensions, query, k) {
  const rows = packed.length / dimensions;
  const heapScores = new Float64Array(k);
  const heapRows = new Int32Array(k);
  let size = 0;
  const offsetQ = query * dimensions;

  const siftDown = (start) => {
    let index = start;
    for (;;) {
      const left = 2 * index + 1;
      const right = left + 1;
      let smallest = index;
      if (left < size && heapScores[left] < heapScores[smallest]) smallest = left;
      if (right < size && heapScores[right] < heapScores[smallest]) smallest = right;
      if (smallest === index) return;
      [heapScores[index], heapScores[smallest]] = [heapScores[smallest], heapScores[index]];
      [heapRows[index], heapRows[smallest]] = [heapRows[smallest], heapRows[index]];
      index = smallest;
    }
  };

  for (let row = 0; row < rows; row += 1) {
    if (row === query) continue;
    const offset = row * dimensions;
    let score = 0;
    for (let d = 0; d < dimensions; d += 1) score += packed[offsetQ + d] * packed[offset + d];
    if (size < k) {
      let index = size;
      heapScores[index] = score;
      heapRows[index] = row;
      size += 1;
      while (index > 0) {
        const parent = (index - 1) >> 1;
        if (heapScores[parent] <= heapScores[index]) break;
        [heapScores[index], heapScores[parent]] = [heapScores[parent], heapScores[index]];
        [heapRows[index], heapRows[parent]] = [heapRows[parent], heapRows[index]];
        index = parent;
      }
    } else if (score > heapScores[0]) {
      heapScores[0] = score;
      heapRows[0] = row;
      siftDown(0);
    }
  }

  return Array.from({ length: size }, (_, index) => ({ row: heapRows[index], score: heapScores[index] }))
    .sort((left, right) => right.score - left.score)
    .map((item) => item.row);
}

/** Artist similarity from Deezer related lists, symmetric, in [0.45, 0.95]:
 * the first related artist scores 0.95, the 50th about 0.45. */
export function relatedArtistScores(relatedLists) {
  const scores = new Map();
  const put = (from, to, value) => {
    if (from === to) return;
    const key = `${from}:${to}`;
    scores.set(key, Math.max(scores.get(key) || 0, value));
  };
  for (const [artist, related] of relatedLists) {
    related.forEach((other, rank) => {
      const value = 0.95 - 0.5 * (rank / RELATED_PER_ARTIST);
      put(artist, other, value);
      put(other, artist, value);
    });
  }
  return scores;
}

/** Deezer related artists per catalog artist. An artist is marked done
 * only when Deezer answered; a streak of failures stops the stage, so a
 * blocked network cannot leave the ranking without music similarity. */
export async function fetchRelated(store, artistIds, { fetchList = deezerList, streak = new FailureStreak() } = {}) {
  const known = new Set(store.all('SELECT DISTINCT artist_deezer_id FROM artist_related_fetched').map((row) => row.artist_deezer_id));
  const pending = artistIds.filter((id) => !known.has(id));
  if (pending.length) log(`Reading Deezer related artists for ${pending.length} artists…`);
  let done = 0;
  let failed = 0;
  for (const artistId of pending) {
    let related;
    try {
      related = await fetchList(`/artist/${artistId}/related`, RELATED_PER_ARTIST);
    } catch (error) {
      if (!isPermanentMiss(error)) {
        console.warn(`[rank] related of ${artistId}: ${error.message}`);
        failed += 1;
        streak.failure(error);
        continue; // retried on the next run
      }
      related = [];
    }
    streak.success();
    store.transaction(() => {
      related.forEach((artist, rank) => {
        store.run('INSERT OR REPLACE INTO artist_related(artist_deezer_id, related_deezer_id, rank) VALUES (?, ?, ?)', artistId, artist.id, rank);
      });
      store.run('INSERT OR REPLACE INTO artist_related_fetched(artist_deezer_id) VALUES (?)', artistId);
    });
    done += 1;
    if (done % 200 === 0) log(`related ${done}/${pending.length}`);
  }
  if (failed) log(`Warning: related artists of ${failed} artists could not be read; rerun to retry them.`);
}

function readRelated(store) {
  const lists = new Map();
  for (const row of store.all('SELECT artist_deezer_id, related_deezer_id FROM artist_related ORDER BY artist_deezer_id, rank')) {
    if (!lists.has(row.artist_deezer_id)) lists.set(row.artist_deezer_id, []);
    lists.get(row.artist_deezer_id).push(row.related_deezer_id);
  }
  return lists;
}

const round = (value) => (value == null ? null : Math.round(value * 1000) / 1000);

/** Compact stored form of one result; explanations are rebuilt at runtime. */
export function compactResult(result) {
  return {
    id: result.album.itunesCollectionId,
    s: round(result.finalScore),
    c: round(result.finalConfidence),
    v: round(result.visualScore),
    vc: round(result.visualConfidence),
    m: round(result.musicScore),
    mc: round(result.musicConfidence),
    k: Object.fromEntries(Object.entries(result.componentScores || {}).map(([key, value]) => [key, round(value)])),
  };
}

/** Default worker threads for ranking: leave two cores for the system. */
export function defaultRankWorkers(cores = os.availableParallelism()) {
  return Math.max(1, Math.min(8, cores - 2));
}

/**
 * Everything `rankAlbum` needs, read from the store without network calls.
 * The main thread and every worker build it the same way; `order` (catalog
 * deezer ids) pins the row order so indices mean the same album everywhere.
 */
export async function prepareRankInputs(store, plan, order = null) {
  const jiti = createJiti(import.meta.url);
  const engine = await jiti.import(path.join(SRC_LIB, 'visualEngine.ts'));
  const { VERIFIED_VISUAL_ANALYSIS_VERSION: version } = await jiti.import(path.join(SRC_LIB, 'visualValidation.ts'));
  const algorithmVersion = `${engine.RECOMMENDATION_ALGORITHM_VERSION}+clip-retrieval+clip-score`;
  if (engine.CLIP_SIMILARITY_MODEL !== CLIP_MODEL_ID) {
    throw new Error(`CLIP model ${CLIP_MODEL_ID} does not match the engine's calibrated model ${engine.CLIP_SIMILARITY_MODEL}.`);
  }

  const featureRows = new Map(store.all('SELECT * FROM features WHERE reliable = 1').map((row) => [row.deezer_id, row]));
  const clipRows = new Map(store.all('SELECT deezer_id, embedding FROM clip_images WHERE model = ?', CLIP_MODEL_ID)
    .map((row) => [row.deezer_id, row.embedding]));
  let catalog = finalCatalog(store, plan).all.filter((row) => featureRows.has(row.deezer_id) && clipRows.has(row.deezer_id));
  if (order) {
    const byId = new Map(catalog.map((row) => [row.deezer_id, row]));
    catalog = order.map((id) => byId.get(id));
    if (catalog.some((row) => !row)) throw new Error('The catalog changed while ranking: rerun the rank stage.');
  }

  const clipVectors = catalog.map((row) => decodeDescriptor(clipRows.get(row.deezer_id)));
  const albums = catalog.map((row, index) => {
    const feature = featureRows.get(row.deezer_id);
    const album = toAppAlbum({ ...row, ...feature, deezer_id: row.deezer_id }, decodeDescriptor(feature.descriptor), version);
    // CLIP joins the art_style and balanced scores (calibrated in visualEngine).
    return { ...album, clipEmbedding: Array.from(clipVectors[index]), clipModel: CLIP_MODEL_ID };
  });

  const artistOf = catalog.map((row) => row.artist_deezer_id);
  const rowsByArtist = new Map();
  artistOf.forEach((artist, index) => {
    if (!rowsByArtist.has(artist)) rowsByArtist.set(artist, []);
    rowsByArtist.get(artist).push(index);
  });

  return {
    engine,
    algorithmVersion,
    catalog,
    albums,
    clipPacked: packVectors(clipVectors, 512),
    descriptorPacked: packVectors(albums.map((album) => album.embedding), 512),
    artistOf,
    rowsByArtist,
    artistScores: relatedArtistScores(readRelated(store)),
  };
}

/** Ranks one album: builds its candidate pool and returns the compact tiers
 * and the pool size. Pure, so any thread computes the same result. */
export function rankAlbum(inputs, index) {
  const { engine, albums, clipPacked, descriptorPacked, artistOf, rowsByArtist, artistScores } = inputs;
  const pool = new Set([
    ...nearestRows(clipPacked, 512, index, CLIP_NEIGHBOURS),
    ...nearestRows(descriptorPacked, 512, index, DESCRIPTOR_NEIGHBOURS),
    ...(rowsByArtist.get(artistOf[index]) || []),
  ]);
  const musicScores = {};
  for (const [candidateArtist, rows] of rowsByArtist) {
    const score = artistScores.get(`${artistOf[index]}:${candidateArtist}`);
    if (!score) continue;
    for (const row of rows) {
      pool.add(row);
      musicScores[albums[row].itunesCollectionId] = score;
    }
  }
  pool.delete(index);
  const tiers = engine.rankDistinctRecommendationTiers(albums[index], [...pool].map((row) => albums[row]), musicScores, RESULTS_PER_MODE);
  return { compact: Object.fromEntries(MODES.map((mode) => [mode, tiers[mode].map(compactResult)])), poolSize: pool.size };
}

const BATCH = 25;

/** Ranks `todo` (catalog indices) on `workers` threads, calling `save` with
 * each finished batch as [index, compact, poolSize] tuples. */
async function rankInWorkers(plan, inputs, todo, workers, save) {
  const order = inputs.catalog.map((row) => row.deezer_id);
  const batches = [];
  for (let start = 0; start < todo.length; start += BATCH) batches.push(todo.slice(start, start + BATCH));
  let next = 0;

  await Promise.all(Array.from({ length: Math.min(workers, batches.length) }, () => new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./rankWorker.mjs', import.meta.url), {
      workerData: { workDir: plan.workDir, plan, order },
    });
    const sendNext = () => {
      if (next >= batches.length) {
        worker.postMessage({ done: true });
        return;
      }
      worker.postMessage({ batch: batches[next] });
      next += 1;
    };
    worker.on('message', (message) => {
      if (message.ready) return sendNext();
      if (message.results) {
        save(message.results);
        sendNext();
      }
    });
    worker.on('error', reject);
    worker.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`rank worker exited with code ${code}`))));
  })));
}

/** Deletes saved rankings that cannot be resumed. Every album is ranked
 * against the whole catalog, so one added, removed or re-covered album
 * makes all of them stale, not only its own row. */
export function clearStaleRankings(store, catalog, algorithmVersion) {
  const entries = catalog.map((row) => `${row.deezer_id}:${row.artwork_sha256 || ''}`).sort();
  const fingerprint = crypto.createHash('sha256').update([algorithmVersion, ...entries].join('\n')).digest('hex');
  if (store.getMeta('rank_catalog') === fingerprint) return;
  store.transaction(() => {
    store.run('DELETE FROM recommendations');
    store.setMeta('rank_catalog', fingerprint);
  });
}

export async function rank(store, plan) {
  // Network first (Deezer related artists), so workers only read the store.
  const artistIds = [...new Set(finalCatalog(store, plan).all.map((row) => row.artist_deezer_id))];
  await fetchRelated(store, artistIds);

  const inputs = await prepareRankInputs(store, plan);
  const { catalog, albums, algorithmVersion } = inputs;
  if (!catalog.length) throw new Error('No albums with features and CLIP vectors: run features and clip first.');
  log(`${catalog.length} albums with reliable features and CLIP vectors.`);

  // Resumable while the catalog and the algorithm stay the same.
  clearStaleRankings(store, catalog, algorithmVersion);
  const done = new Set(store.all('SELECT deezer_id FROM recommendations').map((row) => row.deezer_id));
  const todo = catalog.map((row, index) => (done.has(row.deezer_id) ? -1 : index)).filter((index) => index >= 0);

  const workers = Math.min(plan.rankWorkers ?? defaultRankWorkers(), Math.max(1, Math.ceil(todo.length / BATCH)));
  log(`${done.size} already ranked; ranking ${todo.length} on ${workers} thread${workers === 1 ? '' : 's'}.`);

  const started = Date.now();
  const pools = [];
  let ranked = 0;
  const save = (results) => {
    store.transaction(() => {
      for (const [index, compact, poolSize] of results) {
        store.run('INSERT OR REPLACE INTO recommendations(deezer_id, album_id, version, tiers) VALUES (?, ?, ?, ?)',
          catalog[index].deezer_id, catalogAlbumId(catalog[index]), algorithmVersion, JSON.stringify(compact));
        pools.push(poolSize);
      }
    });
    const before = ranked;
    ranked += results.length;
    if (Math.floor(ranked / 500) > Math.floor(before / 500) || ranked === todo.length) {
      const seconds = (Date.now() - started) / 1000;
      const eta = ranked < todo.length ? `, about ${Math.round(((todo.length - ranked) * seconds) / ranked / 60)} min left` : '';
      log(`${ranked}/${todo.length} ranked (${Math.round(seconds)} s${eta})`);
    }
  };

  if (workers <= 1) {
    for (let start = 0; start < todo.length; start += BATCH) {
      save(todo.slice(start, start + BATCH).map((index) => {
        const { compact, poolSize } = rankAlbum(inputs, index);
        return [index, compact, poolSize];
      }));
    }
  } else if (todo.length) {
    await rankInWorkers(plan, inputs, todo, workers, save);
  }

  const seconds = (Date.now() - started) / 1000;
  const poolAvg = pools.length ? Math.round(pools.reduce((a, b) => a + b, 0) / pools.length) : 0;
  log(`Ranked ${todo.length} albums in ${seconds.toFixed(0)} s${pools.length ? `; candidate pool avg ${poolAvg}` : ''}.`);

  // Statistics cover every stored row, including ones from earlier runs.
  const stats = Object.fromEntries(MODES.map((mode) => [mode, { counts: [], scores: [] }]));
  for (const row of store.all('SELECT tiers FROM recommendations')) {
    const compact = JSON.parse(row.tiers);
    for (const mode of MODES) {
      stats[mode].counts.push((compact[mode] || []).length);
      stats[mode].scores.push(...(compact[mode] || []).map((item) => item.s));
    }
  }
  const summary = {};
  for (const mode of MODES) {
    const counts = stats[mode].counts;
    const bucket = (low, high) => counts.filter((count) => count >= low && count <= high).length;
    const scores = [...stats[mode].scores].sort((a, b) => a - b);
    summary[mode] = {
      albumsWithNone: bucket(0, 0),
      with1to5: bucket(1, 5),
      with6to11: bucket(6, 11),
      with12to17: bucket(12, 17),
      withFull18: bucket(18, 18),
      scoreP10: scores[Math.floor(scores.length * 0.1)] ?? null,
      scoreP50: scores[Math.floor(scores.length * 0.5)] ?? null,
      scoreP90: scores[Math.floor(scores.length * 0.9)] ?? null,
    };
    log(`${mode.padEnd(15)} none ${summary[mode].albumsWithNone}, 1-5 ${summary[mode].with1to5}, 6-11 ${summary[mode].with6to11}, 12-17 ${summary[mode].with12to17}, 18 ${summary[mode].withFull18}; score p10/p50/p90 ${summary[mode].scoreP10}/${summary[mode].scoreP50}/${summary[mode].scoreP90}`);
  }
  fs.writeFileSync(path.join(plan.workDir, 'rank-summary.json'), JSON.stringify({ algorithmVersion, seconds, workers, poolAvg, summary }, null, 2));
  writeContactSheet(store, plan, catalog, albums);
}

function writeContactSheet(store, plan, catalog, albums) {
  const byId = new Map(albums.map((album, index) => [album.itunesCollectionId, { album, row: catalog[index] }]));
  const step = Math.max(1, Math.floor(catalog.length / 30));
  const sample = catalog.filter((_, index) => index % step === 0).slice(0, 30);
  const cover = (entry, caption) => `<figure><img loading="lazy" src="${escapeHtml(entry.row.artwork_path)}" alt="">
  <figcaption><b>${escapeHtml(entry.album.title)}</b><br>${escapeHtml(entry.album.artistName)}${caption ? `<br><i>${caption}</i>` : ''}</figcaption></figure>`;

  const sections = sample.map((row) => {
    const query = byId.get(catalogAlbumId(row));
    const stored = store.get('SELECT tiers FROM recommendations WHERE deezer_id = ?', row.deezer_id);
    const tiers = stored ? JSON.parse(stored.tiers) : {};
    const lanes = MODES.map((mode) => `<div class="lane"><h3>${mode} (${(tiers[mode] || []).length})</h3><div class="row">${
      (tiers[mode] || []).slice(0, 8).map((item) => {
        const entry = byId.get(item.id);
        return entry ? cover(entry, `${item.s} · conf ${item.c}`) : '';
      }).join('')}</div></div>`).join('');
    return `<section><div class="query">${cover(query)}</div><div class="lanes">${lanes}</div></section>`;
  }).join('\n');

  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Articol recommendations QA</title>
<style>
  body { font: 13px/1.35 system-ui, sans-serif; background: #111; color: #ddd; margin: 24px; }
  h1, h3 { font-weight: 500; } h3 { color: #999; font-size: 12px; margin: 6px 0; }
  section { display: flex; gap: 20px; border-top: 1px solid #333; padding: 16px 0; }
  .query { width: 150px; flex: none; } .lanes { flex: 1; min-width: 0; }
  .row { display: grid; grid-template-columns: repeat(8, 1fr); gap: 8px; }
  figure { margin: 0; } img { width: 100%; aspect-ratio: 1; object-fit: cover; display: block; background: #222; }
  figcaption { margin-top: 3px; font-size: 10px; color: #aaa; } figcaption b { color: #eee; font-weight: 500; }
</style></head><body>
<h1>Recommendations · 30 sampled albums · top 8 per mode</h1>
${sections}
</body></html>`;
  fs.writeFileSync(path.join(plan.workDir, 'recommendations.html'), html);
  log(`Wrote ${path.join(plan.workDir, 'recommendations.html')}`);
}
