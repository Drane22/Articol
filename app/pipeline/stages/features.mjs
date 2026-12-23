// Stage 5 — visual features for each final album, from its downloaded cover.
//
// Runs the app's own TypeScript extractor (loaded through jiti), so palette,
// colour profile, layout features and the 512-d descriptor are exactly what
// the runtime expects, and `isReliableVisualAnalysis` keeps working. Also
// precomputes `color_families`: which Explore slider colours each cover
// matches under the app's `matchesColorFilter`.
//
// Resumable: a cover is re-extracted only when its file hash or the
// extractor version changes, or its last analysis failed. Writes `colors.html` for QA.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createJiti } from 'jiti';
import { mapConcurrent } from '../lib/http.mjs';
import { displayTitle } from '../lib/normalize.mjs';
import { finalCatalog } from './report.mjs';

const SRC_LIB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src/lib');

function log(message) {
  console.log(`[features] ${message}`);
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

/** Loads the app modules the stage reuses. */
export async function loadAppModules() {
  const jiti = createJiti(import.meta.url);
  const [extractor, colors, validation, exploreColors] = await Promise.all([
    jiti.import(path.join(SRC_LIB, 'featureExtractor.ts')),
    jiti.import(path.join(SRC_LIB, 'colorUtils.ts')),
    jiti.import(path.join(SRC_LIB, 'visualValidation.ts')),
    jiti.import(path.join(SRC_LIB, 'exploreColors.ts')),
  ]);
  return {
    extract: extractor.extractVisualFeaturesFromImage,
    matchesColorFilter: colors.matchesColorFilter,
    isReliableVisualAnalysis: validation.isReliableVisualAnalysis,
    version: validation.VERIFIED_VISUAL_ANALYSIS_VERSION,
    exploreColors: exploreColors.EXPLORE_COLORS,
  };
}

/** Slider colour ids a palette matches, in slider order. */
export function colorFamilies(palette, exploreColors, matchesColorFilter) {
  return exploreColors.filter((color) => matchesColorFilter(color.hex, palette)).map((color) => color.id);
}

export function encodeDescriptor(values) {
  return Buffer.from(new Float32Array(values).buffer);
}

export function decodeDescriptor(blob) {
  const bytes = Buffer.from(blob);
  return Array.from(new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4));
}

async function analyse(album, plan, app) {
  const buffer = fs.readFileSync(path.join(plan.workDir, album.artwork_path));
  const result = await app.extract(buffer, `${album.artist_name} ${album.title}`);
  // The extractor falls back to a seeded palette when decoding fails; that
  // fallback has no perceptual hash and must never count as real analysis.
  if (!result.perceptualHash) throw new Error('image could not be decoded');
  const reliable = app.isReliableVisualAnalysis({
    visualAnalysisStatus: 'analyzed',
    embeddingVersion: app.version,
    perceptualHash: result.perceptualHash,
    embedding: result.embedding,
    dominantPalette: result.palette,
    visualFeatures: result.features,
  });
  return { ...result, reliable, families: colorFamilies(result.palette, app.exploreColors, app.matchesColorFilter) };
}

export async function features(store, plan) {
  const app = await loadAppModules();
  const catalog = finalCatalog(store, plan).all;
  const known = new Map(store.all('SELECT deezer_id, artwork_sha256, version, reliable FROM features').map((row) => [row.deezer_id, row]));
  const pending = catalog.filter((album) => {
    const row = known.get(album.deezer_id);
    return !row || !row.reliable || row.artwork_sha256 !== album.artwork_sha256 || row.version !== app.version;
  });
  log(`${catalog.length} albums in catalog, ${pending.length} to analyse (extractor ${app.version}).`);

  let done = 0;
  await mapConcurrent(pending, Math.min(plan.artworkConcurrency || 4, 4), async (album) => {
    let result = null;
    let error = null;
    try {
      result = await analyse(album, plan, app);
    } catch (caught) {
      error = caught?.message || String(caught);
      console.warn(`[features] ${album.artist_name} — ${album.title}: ${error}`);
    }
    store.run(
      `INSERT INTO features(deezer_id, artwork_sha256, version, palette, visual_features, descriptor, perceptual_hash,
         color_families, reliable, error)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(deezer_id) DO UPDATE SET artwork_sha256 = excluded.artwork_sha256, version = excluded.version,
         palette = excluded.palette, visual_features = excluded.visual_features, descriptor = excluded.descriptor,
         perceptual_hash = excluded.perceptual_hash, color_families = excluded.color_families,
         reliable = excluded.reliable, error = excluded.error`,
      album.deezer_id, album.artwork_sha256, app.version,
      result ? JSON.stringify(result.palette) : null,
      result ? JSON.stringify(result.features) : null,
      result ? encodeDescriptor(result.embedding) : null,
      result?.perceptualHash || null,
      result ? result.families.join(',') : '',
      result?.reliable ? 1 : 0,
      error,
    );
    done += 1;
    if (done % 250 === 0) log(`${done}/${pending.length} analysed`);
  });

  // Colour families depend on the matcher, not the pixels: recompute them
  // from the stored palettes every run so matcher fixes apply without
  // re-extracting.
  store.transaction(() => {
    for (const row of store.all('SELECT deezer_id, palette FROM features WHERE palette IS NOT NULL')) {
      const families = colorFamilies(JSON.parse(row.palette), app.exploreColors, app.matchesColorFilter);
      store.run('UPDATE features SET color_families = ? WHERE deezer_id = ?', families.join(','), row.deezer_id);
    }
  });

  writeSummary(store, plan, catalog, app);
}

function writeSummary(store, plan, catalog, app) {
  const rows = new Map(store.all('SELECT * FROM features').map((row) => [row.deezer_id, row]));
  const inCatalog = catalog.map((album) => ({ album, row: rows.get(album.deezer_id) })).filter((item) => item.row);
  const reliable = inCatalog.filter((item) => item.row.reliable);
  const failed = inCatalog.filter((item) => !item.row.reliable);
  const byFamily = Object.fromEntries(app.exploreColors.map((color) => [color.id, []]));
  for (const item of reliable) {
    for (const id of item.row.color_families.split(',').filter(Boolean)) byFamily[id]?.push(item);
  }
  const noFamily = reliable.filter((item) => !item.row.color_families).length;

  log(`Reliable: ${reliable.length}/${catalog.length}; failed: ${failed.length}; with no slider colour: ${noFamily}.`);
  log(`Colour families: ${app.exploreColors.map((color) => `${color.id} ${byFamily[color.id].length}`).join(', ')}.`);
  for (const item of failed) log(`  not reliable: ${item.album.artist_name} — ${item.album.title} (${item.row.error || 'failed validation'})`);

  const card = ({ album, row }) => {
    const swatches = JSON.parse(row.palette || '[]').slice(0, 6)
      .map((color) => `<span style="background:${escapeHtml(color.hex)};flex:${Number(color.weight) || 0.01}"></span>`).join('');
    return `<figure><img loading="lazy" src="${escapeHtml(album.artwork_path)}" alt="">
  <div class="sw">${swatches}</div>
  <figcaption><b>${escapeHtml(displayTitle(album.title))}</b><br>${escapeHtml(album.artist_name)}</figcaption></figure>`;
  };
  const sections = app.exploreColors.map((color) => `<h2><span class="dot" style="background:${color.hex}"></span>${escapeHtml(color.label)} · ${byFamily[color.id].length}</h2>
<div class="grid">${byFamily[color.id].slice(0, 48).map(card).join('\n')}</div>`).join('\n');

  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Articol colour families QA</title>
<style>
  body { font: 13px/1.35 system-ui, sans-serif; background: #111; color: #ddd; margin: 24px; }
  h1, h2 { font-weight: 500; } h2 { margin-top: 32px; display: flex; align-items: center; gap: 8px; }
  .dot { width: 14px; height: 14px; border-radius: 50%; display: inline-block; border: 1px solid #444; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap: 12px; }
  figure { margin: 0; } img { width: 100%; aspect-ratio: 1; object-fit: cover; display: block; background: #222; }
  .sw { display: flex; height: 8px; margin-top: 3px; } .sw span { display: block; }
  figcaption { margin-top: 4px; font-size: 11px; color: #aaa; } figcaption b { color: #eee; font-weight: 500; }
</style></head><body>
<h1>Colour families · ${reliable.length} reliable covers · ${noFamily} match no slider colour</h1>
<p>Each section shows up to 48 covers that the Explore slider would return for that colour (bar = extracted palette by weight).</p>
${sections}
</body></html>`;
  fs.writeFileSync(path.join(plan.workDir, 'colors.html'), html);
  log(`Wrote ${path.join(plan.workDir, 'colors.html')}`);
}
