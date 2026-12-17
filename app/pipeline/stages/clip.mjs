// Stage 6 — CLIP embeddings for every catalog cover and every lens prompt.
//
// Runs pipeline/clip/embed.py with the project venv (pipeline/.venv:
// python -m venv pipeline/.venv, then pip install torch from the CPU wheel
// index plus open_clip_torch, pillow and numpy). Python only encodes and
// caches vectors; lens scoring happens in the `lenses` stage.

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { finalCatalog } from './report.mjs';

const PIPELINE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CLIP_MODEL = 'ViT-B-32';
export const CLIP_PRETRAINED = 'laion2b_s34b_b79k';
export const CLIP_MODEL_ID = `${CLIP_MODEL}/${CLIP_PRETRAINED}`;
export const LENSES_FILE = path.join(PIPELINE_DIR, 'lenses.json');

function log(message) {
  console.log(`[clip] ${message}`);
}

export function readLensConfig(file = LENSES_FILE) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/** Every distinct prompt used by the lens definitions. */
export function lensPrompts(config) {
  return [...new Set(config.lenses.flatMap((lens) => [...lens.positive, ...(lens.negative || [])]))];
}

function venvPython() {
  const candidates = [
    path.join(PIPELINE_DIR, '.venv', 'Scripts', 'python.exe'),
    path.join(PIPELINE_DIR, '.venv', 'bin', 'python'),
  ];
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) {
    throw new Error('No Python venv at pipeline/.venv. Create it with: python -m venv pipeline/.venv, then install torch (CPU wheel) and open_clip_torch, pillow, numpy.');
  }
  return found;
}

function runPython(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(venvPython(), args, { stdio: 'inherit' });
    child.on('error', reject);
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`embed.py exited with code ${code}`))));
  });
}

export async function clip(store, plan) {
  const catalog = finalCatalog(store, plan).all;
  const manifest = catalog.map((album) => ({
    id: album.deezer_id,
    path: path.join(plan.workDir, album.artwork_path),
    sha256: album.artwork_sha256,
  }));
  const prompts = lensPrompts(readLensConfig());

  const manifestFile = path.join(plan.workDir, 'clip-manifest.json');
  const promptsFile = path.join(plan.workDir, 'clip-prompts.json');
  fs.writeFileSync(manifestFile, JSON.stringify(manifest));
  fs.writeFileSync(promptsFile, JSON.stringify(prompts));

  log(`Encoding ${manifest.length} covers and ${prompts.length} prompts with ${CLIP_MODEL_ID} (first run downloads ~600 MB of weights)…`);
  await runPython([
    path.join(PIPELINE_DIR, 'clip', 'embed.py'),
    '--db', path.join(plan.workDir, 'catalog.sqlite'),
    '--manifest', manifestFile,
    '--prompts', promptsFile,
    '--model', CLIP_MODEL,
    '--pretrained', CLIP_PRETRAINED,
  ]);
  const stored = store.get('SELECT COUNT(*) AS count FROM clip_images WHERE model = ?', CLIP_MODEL_ID).count;
  log(`${stored} cover vectors stored.`);
}
