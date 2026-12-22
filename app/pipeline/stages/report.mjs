// Stage report — summarises the run and writes a contact sheet of the
// final catalog (selected, resolved, artwork downloaded, cut to target).

import fs from 'node:fs';
import path from 'node:path';
import { displayTitle, isCompilationTitle } from '../lib/normalize.mjs';

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function countBy(rows, keyFn) {
  const counts = new Map();
  for (const row of rows) {
    const key = keyFn(row);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return Object.fromEntries([...counts].sort((a, b) => b[1] - a[1]));
}

/** The catalog cut to target. Global albums fill any places OPM leaves
 * empty, so the total stays at the target. */
export function finalCatalog(store, plan) {
  const usable = store.all(
    `SELECT albums.*, artists.mb_country FROM albums JOIN artists ON artists.deezer_id = albums.artist_deezer_id
     WHERE albums.selected = 1 AND albums.artwork_status = 'ok'
       AND albums.resolve_status IN ('itunes_upc', 'itunes_search', 'deezer_only')
     ORDER BY albums.score DESC`,
  );
  const opm = usable.filter((album) => album.is_opm).slice(0, plan.targetOpm);
  const global = usable.filter((album) => !album.is_opm).slice(0, plan.targetGlobal + plan.targetOpm - opm.length);
  return { global, opm, all: [...global, ...opm] };
}

function card(album) {
  const date = album.original_date || album.release_date;
  const year = date ? date.slice(0, 4) : '?';
  const badge = album.resolve_status === 'deezer_only' ? 'DZ' : album.resolve_status === 'itunes_search' ? 'IT~' : 'IT';
  return `<figure title="${escapeHtml(`${album.artist_name} — ${album.title} (${year}) · fans ${album.fans} · score ${album.score?.toFixed(2)}`)}">
  <img loading="lazy" src="${escapeHtml(album.artwork_path)}" alt="">
  <figcaption><b>${escapeHtml(displayTitle(album.title))}</b><br>${escapeHtml(album.artist_name)} · ${year} <i>${badge}</i></figcaption>
</figure>`;
}

function contactSheet(catalog, summary) {
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Articol catalog dry run</title>
<style>
  body { font: 13px/1.35 system-ui, sans-serif; background: #111; color: #ddd; margin: 24px; }
  h1, h2 { font-weight: 500; } pre { background: #1b1b1b; padding: 12px; overflow: auto; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 14px; }
  figure { margin: 0; } img { width: 100%; aspect-ratio: 1; object-fit: cover; display: block; background: #222; }
  figcaption { margin-top: 4px; font-size: 11px; color: #aaa; } figcaption b { color: #eee; font-weight: 500; }
  i { color: #7bd; font-style: normal; }
</style></head><body>
<h1>Articol catalog dry run</h1>
<p>IT = matched to iTunes by UPC · IT~ = matched by title search · DZ = Deezer only. Hover a cover for fans and score.</p>
<pre>${escapeHtml(JSON.stringify(summary, null, 2))}</pre>
<h2>OPM (${catalog.opm.length})</h2><div class="grid">${catalog.opm.map(card).join('')}</div>
<h2>Global (${catalog.global.length})</h2><div class="grid">${catalog.global.map(card).join('')}</div>
</body></html>`;
}

export async function report(store, plan) {
  const catalog = finalCatalog(store, plan);
  const selected = store.all('SELECT resolve_status, artwork_status, is_opm FROM albums WHERE selected = 1');
  // Display titles that still carry edition words after cleaning.
  const editionsLeft = catalog.all.filter((album) => /deluxe|remaster|edition|expanded/i.test(displayTitle(album.title)));
  const sameArtistTitle = Object.entries(countBy(catalog.all, (album) => `${album.artist_deezer_id}|${album.base_title}`))
    .filter(([, count]) => count > 1);

  const summary = {
    target: { global: plan.targetGlobal, opm: plan.targetOpm },
    final: { global: catalog.global.length, opm: catalog.opm.length, total: catalog.all.length },
    artists: store.get('SELECT COUNT(*) AS total, SUM(is_opm) AS opm, SUM(expanded) AS expanded FROM artists'),
    selectedWithSpare: selected.length,
    resolveStatus: countBy(selected, (row) => row.resolve_status || 'unresolved'),
    artworkStatus: countBy(selected, (row) => row.artwork_status || 'pending'),
    itunesMatchRate: Number((catalog.all.filter((album) => album.itunes_collection_id).length / Math.max(1, catalog.all.length)).toFixed(3)),
    decades: countBy(catalog.all, (album) => { const date = album.original_date || album.release_date; return date ? `${date.slice(0, 3)}0s` : 'unknown'; }),
    listenbrainzMatched: catalog.all.filter((album) => album.release_group_mbid).length,
    artistCountries: { global: countBy(catalog.global, (album) => album.mb_country || 'unknown'), opm: countBy(catalog.opm, (album) => album.mb_country || 'unknown') },
    compilationTitlesKept: catalog.all.filter((album) => isCompilationTitle(album.title)).map((album) => `${album.artist_name} — ${album.title}`),
    genres: countBy(catalog.all, (album) => album.genre_name || 'unknown'),
    albumsPerArtistTop: Object.fromEntries(Object.entries(countBy(catalog.all, (album) => album.artist_name)).slice(0, 15)),
    editionTitlesKept: editionsLeft.map((album) => `${album.artist_name} — ${displayTitle(album.title)}`),
    titlesCleaned: catalog.all.filter((album) => displayTitle(album.title) !== album.title).length,
    duplicateTitlesPerArtist: sameArtistTitle.map(([key]) => key),
  };

  fs.writeFileSync(path.join(plan.workDir, 'report.json'), JSON.stringify(summary, null, 2));
  fs.writeFileSync(path.join(plan.workDir, 'contact-sheet.html'), contactSheet(catalog, summary));
  console.log('[report]', JSON.stringify({ final: summary.final, resolveStatus: summary.resolveStatus, itunesMatchRate: summary.itunesMatchRate }));
  console.log(`[report] Contact sheet: ${path.join(plan.workDir, 'contact-sheet.html')}`);
  return summary;
}
