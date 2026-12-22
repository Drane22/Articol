// Stage 3 — match selected albums to iTunes collection IDs.
//
// Pass 1-2: batched UPC lookups (PH storefront, then US), all UPC spellings.
// Pass 3: per-album iTunes search on "artist title" with fuzzy matching.
// Anything still unmatched keeps Deezer artwork and link ("deezer_only").
// Two Deezer albums resolving to one iTunes ID keep the higher score.

import { itunesLookupUpcs, itunesSearchAlbum } from '../lib/sources.mjs';
import { albumMatchScore, MATCH_THRESHOLD, upcVariants } from '../lib/normalize.mjs';

// A UPC hit already restricts results to this batch, so the name check only
// has to tell batch members apart.
const UPC_MATCH_THRESHOLD = 0.5;

function log(message) {
  console.log(`[resolve] ${message}`);
}

export function itunesArtwork(url, size = 600) {
  return String(url || '').replace(/\/\d+x\d+bb\.(jpe?g|png|webp)$/i, `/${size}x${size}bb.$1`);
}

/** Greedy one-to-one assignment of iTunes results to albums by match score. */
export function assignResults(albums, results, threshold) {
  const pairs = [];
  for (const album of albums) {
    for (const result of results) {
      const score = albumMatchScore(
        { title: result.collectionName, artist: result.artistName },
        { title: album.title, artist: album.artist_name },
      );
      if (score >= threshold) pairs.push({ album, result, score });
    }
  }
  pairs.sort((a, b) => b.score - a.score);
  const usedAlbums = new Set();
  const usedResults = new Set();
  const matches = [];
  for (const pair of pairs) {
    if (usedAlbums.has(pair.album.deezer_id) || usedResults.has(pair.result.collectionId)) continue;
    usedAlbums.add(pair.album.deezer_id);
    usedResults.add(pair.result.collectionId);
    matches.push(pair);
  }
  return matches;
}

function saveMatch(store, album, result, status) {
  store.run(
    `UPDATE albums SET resolve_status = ?, itunes_collection_id = ?, itunes_json = ?, artwork_url = ?
     WHERE deezer_id = ?`,
    status, result.collectionId, JSON.stringify(result), itunesArtwork(result.artworkUrl100), album.deezer_id,
  );
}

function pendingAlbums(store) {
  return store.all(
    `SELECT deezer_id, title, artist_name, upc, cover_xl, score FROM albums
     WHERE selected = 1 AND detail_fetched = 1 AND resolve_status IS NULL
     ORDER BY score DESC`,
  );
}

async function upcPass(store, plan, country, variantIndex) {
  const albums = pendingAlbums(store)
    .map((album) => ({ ...album, lookupUpc: upcVariants(album.upc)[variantIndex] }))
    .filter((album) => album.lookupUpc);
  if (!albums.length) return;
  let matched = 0;
  for (let start = 0; start < albums.length; start += plan.upcBatchSize) {
    const batch = albums.slice(start, start + plan.upcBatchSize);
    let results = [];
    try {
      results = await itunesLookupUpcs(batch.map((album) => album.lookupUpc), country);
    } catch (error) {
      console.warn(`[resolve] UPC batch failed (${country}): ${error.message}`);
      continue;
    }
    const matches = assignResults(batch, results, UPC_MATCH_THRESHOLD);
    store.transaction(() => {
      for (const { album, result } of matches) saveMatch(store, album, result, 'itunes_upc');
    });
    matched += matches.length;
  }
  log(`UPC pass ${country} #${variantIndex + 1}: ${matched}/${albums.length} matched.`);
}

async function searchPass(store, plan) {
  const albums = pendingAlbums(store);
  if (!albums.length) return;
  log(`Search fallback for ${albums.length} albums (~${Math.ceil(albums.length * 3.2 / 60)} min at the iTunes rate limit)…`);
  let matched = 0;
  for (const album of albums) {
    try {
      const results = await itunesSearchAlbum(`${album.artist_name} ${album.title}`, plan.country);
      const [match] = assignResults([album], results, MATCH_THRESHOLD);
      if (match) {
        saveMatch(store, album, match.result, 'itunes_search');
        matched += 1;
      }
    } catch (error) {
      console.warn(`[resolve] search ${album.deezer_id}: ${error.message}`);
    }
  }
  log(`Search fallback: ${matched}/${albums.length} matched.`);
}

function markDeezerOnly(store) {
  const result = store.run(
    `UPDATE albums SET resolve_status = 'deezer_only',
       artwork_url = REPLACE(cover_xl, '1000x1000', '600x600')
     WHERE selected = 1 AND detail_fetched = 1 AND resolve_status IS NULL AND cover_xl IS NOT NULL`,
  );
  log(`${result.changes} albums kept as Deezer-only.`);
}

function markDuplicates(store) {
  const duplicates = store.all(
    `SELECT deezer_id FROM (
       SELECT deezer_id, ROW_NUMBER() OVER (PARTITION BY itunes_collection_id ORDER BY score DESC) AS rank
       FROM albums WHERE selected = 1 AND itunes_collection_id IS NOT NULL
     ) WHERE rank > 1`,
  );
  store.transaction(() => {
    for (const { deezer_id: id } of duplicates) {
      store.run("UPDATE albums SET resolve_status = 'duplicate' WHERE deezer_id = ?", id);
    }
  });
  if (duplicates.length) log(`${duplicates.length} duplicate iTunes matches dropped.`);
}

/** Albums without a ListenBrainz first-release date take the earliest of
 * the Deezer and iTunes dates (both may be reissue dates, so earliest wins). */
function fillOriginalDates(store) {
  const result = store.run(
    `UPDATE albums SET original_date = (
       SELECT MIN(date) FROM (
         SELECT NULLIF(release_date, '') AS date
         UNION ALL SELECT NULLIF(substr(json_extract(itunes_json, '$.releaseDate'), 1, 10), '')
       ) WHERE date > '1920' -- Deezer uses years such as 1899 for "unknown"
     )
     WHERE selected = 1 AND original_date IS NULL`,
  );
  if (result.changes) log(`${result.changes} albums dated from Deezer/iTunes (no ListenBrainz date).`);
}

export async function resolve(store, plan) {
  for (const country of [plan.country, 'US']) {
    await upcPass(store, plan, country, 0);
    await upcPass(store, plan, country, 1);
  }
  if (plan.searchFallback) await searchPass(store, plan);
  markDeezerOnly(store);
  markDuplicates(store);
  fillOriginalDates(store);

  const summary = store.all(
    `SELECT COALESCE(resolve_status, 'unresolved') AS status, COUNT(*) AS n
     FROM albums WHERE selected = 1 GROUP BY 1 ORDER BY 2 DESC`,
  );
  log(`Done: ${summary.map((row) => `${row.status}=${row.n}`).join(', ')}`);
}
