#!/usr/bin/env node
// Articol offline catalog pipeline: discover → … → rank, then load into Neon.
//
//   node pipeline/run.mjs --target=300                 # dry run
//   node pipeline/run.mjs --target=15000               # full catalog
//   node pipeline/run.mjs --target=300 --stages=resolve,artwork,report
//   node pipeline/run.mjs --target=2000 --stages=load --db=pglite   # local load rehearsal
//   node pipeline/run.mjs --target=15000 --stages=load              # load into Neon
//   node pipeline/run.mjs --target=15000 --rank-workers=4           # fewer rank threads
//
// Every stage checkpoints into <work-dir>/catalog.sqlite, so rerunning the
// same command resumes. Nothing here writes to the production database.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore } from './lib/store.mjs';
import { discover } from './stages/discover.mjs';
import { enrich } from './stages/enrich.mjs';
import { popularity } from './stages/popularity.mjs';
import { resolve } from './stages/resolve.mjs';
import { artwork } from './stages/artwork.mjs';
import { features } from './stages/features.mjs';
import { clip } from './stages/clip.mjs';
import { lenses } from './stages/lenses.mjs';
import { defaultRankWorkers, rank } from './stages/rank.mjs';
import { report } from './stages/report.mjs';
import { load } from './stages/load.mjs';

const PIPELINE_DIR = path.dirname(fileURLToPath(import.meta.url));
const STAGES = { discover, enrich, popularity, resolve, artwork, features, clip, lenses, rank, report, load };
// `load` writes to the database, so it only runs when named in --stages.
const DEFAULT_STAGES = Object.keys(STAGES).filter((stage) => stage !== 'load');

function parseArgs(argv) {
  const args = {};
  for (const token of argv) {
    const match = /^--([^=]+)(?:=(.*))?$/.exec(token);
    if (match) args[match[1]] = match[2] ?? true;
  }
  return args;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/** Derives every scale-dependent knob from the album target. */
function buildPlan(args) {
  const target = clamp(Number(args.target) || 15000, 50, 50000);
  const opmShare = clamp(Number(args['opm-share'] ?? 0.1), 0, 1);
  const targetOpm = Math.round(target * opmShare);
  const targetGlobal = target - targetOpm;
  // ~8 albums per artist at full scale; a small dry run uses fewer so it
  // still samples many artists.
  const perArtistCap = clamp(Number(args['per-artist-cap']) || Math.round(target / 2000), 2, 8);
  const albumsPerArtist = Math.max(1.5, perArtistCap * 0.5);
  const selectionBuffer = 0.12;
  return {
    target,
    targetGlobal,
    targetOpm,
    perArtistCap,
    selectionBuffer,
    // Extra artists checked by enrich, replacing those ListenBrainz demotes
    // or MusicBrainz moves to the other segment.
    enrichMargin: 0.35,
    opmEnrichExtra: 1.5,
    globalArtistsNeeded: Math.ceil((targetGlobal * (1 + selectionBuffer)) / albumsPerArtist),
    opmArtistsNeeded: Math.ceil((targetOpm * (1 + selectionBuffer)) / albumsPerArtist),
    genreSeedsPerGenre: clamp(Math.ceil(target / 300), 5, 50),
    listenbrainzSeeds: clamp(Math.ceil(target / 15), 20, 1000),
    mbArtistPages: clamp(Math.ceil(target / 300), 2, 60),
    opmPlaylistsPerTerm: clamp(Math.ceil(target / 1500), 2, 10),
    country: String(args.country || 'PH').toUpperCase(),
    upcBatchSize: clamp(Number(args['upc-batch']) || 50, 1, 150),
    searchFallback: args['no-search-fallback'] !== true,
    artworkConcurrency: clamp(Number(args.concurrency) || 8, 1, 16),
    rankWorkers: clamp(Number(args['rank-workers']) || defaultRankWorkers(), 1, 32),
    workDir: path.resolve(String(args['work-dir'] || path.join(PIPELINE_DIR, '.work', `run-${target}`))),
    exclusionsFile: path.join(PIPELINE_DIR, 'excluded_ids.txt'),
    loadTarget: String(args.db || 'neon'),
    readerRole: args['reader-role'] ? String(args['reader-role']) : null,
    keepPrevious: args['keep-previous'] === true,
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const plan = buildPlan(args);
  const requested = String(args.stages || DEFAULT_STAGES.join(',')).split(',').map((stage) => stage.trim()).filter(Boolean);
  const unknown = requested.filter((stage) => !STAGES[stage]);
  if (unknown.length) throw new Error(`Unknown stage(s): ${unknown.join(', ')}. Use ${Object.keys(STAGES).join(', ')}.`);

  console.log(`[pipeline] target ${plan.target} (${plan.targetGlobal} global + ${plan.targetOpm} OPM), cap ${plan.perArtistCap}/artist, work dir ${plan.workDir}`);
  const store = openStore(plan.workDir);
  let interrupted = false;
  process.on('SIGINT', () => {
    if (interrupted) process.exit(130);
    interrupted = true;
    console.log('\n[pipeline] Stopping after the current request; rerun the same command to resume.');
    store.close();
    process.exit(130);
  });

  try {
    for (const stage of requested) {
      const started = Date.now();
      await STAGES[stage](store, plan);
      console.log(`[pipeline] ${stage} finished in ${Math.round((Date.now() - started) / 1000)} s`);
    }
  } finally {
    if (!interrupted) store.close();
  }
}

main().catch((error) => {
  console.error('[pipeline] Failed:', error);
  process.exit(1);
});
