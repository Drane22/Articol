// Stage 4 — download 600×600 artwork for every usable selected album.
// iTunes artwork is preferred; Deezer's cover is the fallback.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fetchBuffer, limiters, mapConcurrent } from '../lib/http.mjs';

const MIN_ARTWORK_BYTES = 4 * 1024;

function log(message) {
  console.log(`[artwork] ${message}`);
}

/** Recognises JPEG, PNG and WebP by magic bytes. */
export function imageExtension(buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg';
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

async function download(url) {
  const buffer = await fetchBuffer(url, { limiter: limiters.artwork });
  const extension = imageExtension(buffer);
  if (!extension) throw new Error('not an image');
  if (buffer.length < MIN_ARTWORK_BYTES) throw new Error(`too small (${buffer.length} bytes)`);
  return { buffer, extension };
}

export async function artwork(store, plan) {
  const artworkDir = path.join(plan.workDir, 'artwork');
  fs.mkdirSync(artworkDir, { recursive: true });
  const pending = store.all(
    `SELECT deezer_id, itunes_collection_id, artwork_url, cover_xl FROM albums
     WHERE selected = 1 AND resolve_status IN ('itunes_upc', 'itunes_search', 'deezer_only')
       AND artwork_status IS NULL`,
  );
  if (!pending.length) {
    log('Nothing to download.');
    return;
  }
  log(`Downloading ${pending.length} covers (${plan.artworkConcurrency} at a time)…`);
  let ok = 0;
  let failed = 0;
  await mapConcurrent(pending, plan.artworkConcurrency, async (album) => {
    const key = album.itunes_collection_id ? String(album.itunes_collection_id) : `dz-${album.deezer_id}`;
    const deezerFallback = album.cover_xl ? album.cover_xl.replace('1000x1000', '600x600') : null;
    const urls = [...new Set([album.artwork_url, deezerFallback].filter(Boolean))];
    for (const url of urls) {
      try {
        const { buffer, extension } = await download(url);
        const file = path.join(artworkDir, `${key}.${extension}`);
        fs.writeFileSync(file, buffer);
        store.run(
          `UPDATE albums SET artwork_status = 'ok', artwork_path = ?, artwork_sha256 = ?, artwork_url = ?
           WHERE deezer_id = ?`,
          path.relative(plan.workDir, file).replace(/\\/g, '/'),
          crypto.createHash('sha256').update(buffer).digest('hex'),
          url,
          album.deezer_id,
        );
        ok += 1;
        if (ok % 250 === 0) log(`${ok}/${pending.length} downloaded`);
        return;
      } catch (error) {
        console.warn(`[artwork] ${key} ${url}: ${error.message}`);
      }
    }
    store.run("UPDATE albums SET artwork_status = 'failed' WHERE deezer_id = ?", album.deezer_id);
    failed += 1;
  });
  log(`Done: ${ok} downloaded, ${failed} failed.`);
}
