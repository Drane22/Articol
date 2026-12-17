// Stage 6b — curated lens membership from cached CLIP vectors.
//
// For each lens: score = mean(cos to positive prompts) − mean(cos to
// negative prompts). Scores are standardised across the catalog; a cover is
// a member when z ≥ zMin, score ≥ minMargin, and every feature condition
// holds. Rebuilds `lens_scores` and writes `lenses.html` for QA: the top 48
// of each lens and the covers around its cutoff.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createJiti } from 'jiti';
import { displayTitle } from '../lib/normalize.mjs';
import { decodeDescriptor } from './features.mjs';
import { finalCatalog } from './report.mjs';
import { CLIP_MODEL_ID, readLensConfig } from './clip.mjs';

const SRC_LIB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src/lib');

function log(message) {
  console.log(`[lenses] ${message}`);
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function dot(left, right) {
  let sum = 0;
  for (let index = 0; index < left.length; index += 1) sum += left[index] * right[index];
  return sum;
}

function mean(values) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

/** mean(similarity to positives) − mean(similarity to negatives). */
export function lensScore(image, positives, negatives = []) {
  return mean(positives.map((vector) => dot(image, vector))) - mean(negatives.map((vector) => dot(image, vector)));
}

function readPath(object, dotted) {
  return dotted.split('.').reduce((value, key) => (value == null ? undefined : value[key]), object);
}

/** True when every condition holds. `facts` holds visual features plus
 * derived values such as chromaticShare. Missing facts fail the condition. */
export function passesConditions(conditions = [], facts = {}) {
  return conditions.every((condition) => {
    const value = readPath(facts, condition.feature);
    if (typeof value !== 'number' || !Number.isFinite(value)) return false;
    if (condition.min != null && value < condition.min) return false;
    if (condition.max != null && value > condition.max) return false;
    return true;
  });
}

/** Standardises scores and marks members. `items` are {score, eligible}. */
export function selectMembers(items, { zMin, minMargin }) {
  const scores = items.map((item) => item.score);
  const average = mean(scores);
  const spread = Math.sqrt(mean(scores.map((score) => (score - average) ** 2))) || 1;
  return items.map((item) => {
    const z = (item.score - average) / spread;
    return { ...item, z, member: item.eligible && z >= zMin && item.score >= minMargin };
  });
}

function quantile(sorted, fraction) {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor(fraction * sorted.length))];
}

export async function lenses(store, plan) {
  const config = readLensConfig();
  const jiti = createJiti(import.meta.url);
  const { chromaticWeightShare } = await jiti.import(path.join(SRC_LIB, 'colorUtils.ts'));

  const texts = new Map(store.all('SELECT prompt, embedding FROM clip_texts WHERE model = ?', CLIP_MODEL_ID)
    .map((row) => [row.prompt, decodeDescriptor(row.embedding)]));
  const images = new Map(store.all('SELECT deezer_id, embedding FROM clip_images WHERE model = ?', CLIP_MODEL_ID)
    .map((row) => [row.deezer_id, decodeDescriptor(row.embedding)]));
  const featureRows = new Map(store.all('SELECT deezer_id, palette, visual_features FROM features WHERE reliable = 1')
    .map((row) => [row.deezer_id, row]));

  const catalog = finalCatalog(store, plan).all.filter((album) => images.has(album.deezer_id));
  if (!catalog.length) throw new Error('No CLIP vectors for the catalog: run the clip stage first.');

  const facts = new Map(catalog.map((album) => {
    const row = featureRows.get(album.deezer_id);
    if (!row) return [album.deezer_id, {}];
    const visual = JSON.parse(row.visual_features || '{}');
    return [album.deezer_id, { ...visual, chromaticShare: chromaticWeightShare(JSON.parse(row.palette || '[]')) }];
  }));

  const results = [];
  for (const lens of config.lenses) {
    const settings = { ...config.defaults, ...lens };
    const vectorsFor = (prompts = []) => prompts.map((prompt) => {
      const vector = texts.get(prompt);
      if (!vector) throw new Error(`Prompt not encoded: "${prompt}". Run the clip stage after editing lenses.json.`);
      return vector;
    });
    const positives = vectorsFor(lens.positive);
    const negatives = vectorsFor(lens.negative);
    const scored = selectMembers(catalog.map((album) => ({
      album,
      score: lensScore(images.get(album.deezer_id), positives, negatives),
      eligible: passesConditions(lens.conditions, facts.get(album.deezer_id)),
    })), settings).sort((left, right) => right.score - left.score);
    results.push({ lens, settings, scored });
  }

  store.transaction(() => {
    store.run('DELETE FROM lens_scores');
    for (const { lens, scored } of results) {
      for (const item of scored) {
        store.run('INSERT INTO lens_scores(lens_id, deezer_id, score, z, member) VALUES (?, ?, ?, ?, ?)',
          lens.id, item.album.deezer_id, item.score, item.z, item.member ? 1 : 0);
      }
    }
  });

  const summary = results.map(({ lens, scored }) => {
    const members = scored.filter((item) => item.member).length;
    const sorted = scored.map((item) => item.score).sort((a, b) => a - b);
    return {
      id: lens.id,
      members,
      shown: members >= config.minMembersToShow,
      eligible: scored.filter((item) => item.eligible).length,
      score: { p10: quantile(sorted, 0.1), p50: quantile(sorted, 0.5), p90: quantile(sorted, 0.9), max: sorted.at(-1) },
    };
  });
  for (const row of summary) {
    log(`${row.id.padEnd(28)} members ${String(row.members).padStart(4)}${row.shown ? '' : ' (hidden)'}  eligible ${row.eligible}  score p50 ${row.score.p50.toFixed(3)} p90 ${row.score.p90.toFixed(3)} max ${row.score.max.toFixed(3)}`);
  }
  fs.writeFileSync(path.join(plan.workDir, 'lens-summary.json'), JSON.stringify(summary, null, 2));
  writeContactSheet(plan, config, results);
}

function writeContactSheet(plan, config, results) {
  const card = (item) => `<figure class="${item.member ? 'in' : 'out'}">
  <img loading="lazy" src="${escapeHtml(item.album.artwork_path)}" alt="">
  <figcaption><b>${escapeHtml(displayTitle(item.album.title))}</b><br>${escapeHtml(item.album.artist_name)}<br>
  <i>z ${item.z.toFixed(2)} · ${item.score.toFixed(3)}${item.eligible ? '' : ' · fails condition'}</i></figcaption></figure>`;

  const sections = results.map(({ lens, settings, scored }) => {
    const members = scored.filter((item) => item.member);
    const lastMember = members.length ? scored.indexOf(members.at(-1)) : 0;
    const around = scored.slice(Math.max(0, lastMember - 11), lastMember + 13);
    const hidden = members.length < config.minMembersToShow ? ' <span class="hid">hidden: under minimum</span>' : '';
    return `<section>
<h2 id="${escapeHtml(lens.id)}">${escapeHtml(lens.title)} · ${members.length} members${hidden}</h2>
<p class="cfg">+ ${escapeHtml(lens.positive.join(' / '))}<br>− ${escapeHtml((lens.negative || []).join(' / '))}<br>
zMin ${settings.zMin} · minMargin ${settings.minMargin}${lens.conditions ? ` · conditions ${escapeHtml(JSON.stringify(lens.conditions))}` : ''}</p>
<h3>Top 48 by score (green border = member)</h3>
<div class="grid">${scored.slice(0, 48).map(card).join('\n')}</div>
<h3>Around the cutoff</h3>
<div class="grid">${around.map(card).join('\n')}</div>
</section>`;
  }).join('\n');

  const nav = results.map(({ lens, scored }) => `<a href="#${escapeHtml(lens.id)}">${escapeHtml(lens.title)} (${scored.filter((item) => item.member).length})</a>`).join(' · ');
  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Articol lenses QA</title>
<style>
  body { font: 13px/1.35 system-ui, sans-serif; background: #111; color: #ddd; margin: 24px; }
  h1, h2, h3 { font-weight: 500; } h2 { margin-top: 40px; } h3 { color: #999; font-size: 13px; }
  a { color: #8ab4f8; } .cfg { color: #999; font-size: 12px; } .hid { color: #f28b82; font-size: 13px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap: 12px; }
  figure { margin: 0; } img { width: 100%; aspect-ratio: 1; object-fit: cover; display: block; background: #222; border: 3px solid transparent; box-sizing: border-box; }
  figure.in img { border-color: #34a853; } figure.out img { opacity: 0.75; }
  figcaption { margin-top: 4px; font-size: 11px; color: #aaa; } figcaption b { color: #eee; font-weight: 500; }
</style></head><body>
<h1>Lenses · ${CLIP_MODEL_ID}</h1>
<p>${nav}</p>
${sections}
</body></html>`;
  fs.writeFileSync(path.join(plan.workDir, 'lenses.html'), html);
  log(`Wrote ${path.join(plan.workDir, 'lenses.html')}`);
}
