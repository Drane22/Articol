import { readFile } from 'node:fs/promises';
import path from 'node:path';
import React from 'react';
import { ImageResponse } from 'next/og';
import sharp, { type OverlayOptions, type Sharp } from 'sharp';
import { buildPaletteArtModel, type PaletteArtStyle } from './paletteArtwork';
import { getPosterGround, getPosterLayout, POSTER_FORMATS, TITLE_GAP, TITLE_LEADING, TITLE_SPACING, type PosterFormat, type PosterLayout, type PosterText } from './posterLayout';
import { drawPosterScene } from './posterScenes';
import type { ShareAlbumData } from './shareImageData';

/**
 * Draws the posters: a full-bleed scene, or the album cover, with the title
 * set large over its foot.
 *
 * `sharp` draws everything except text. `next/og` sets the text alone, on a
 * transparent layer: it runs in WebAssembly, where one soft shadow on a full
 * card costs more than two seconds.
 */

interface PosterOptions {
  album: ShareAlbumData;
  format: PosterFormat;
  /** Draws this scene in place of the cover. */
  paletteStyle?: PaletteArtStyle;
  seed: string;
  /** The reader's own title, and any lines taken off. */
  text?: PosterText;
}

export interface Poster {
  image: Buffer;
  /** False when the album or its cover could not be loaded. */
  isComplete: boolean;
}

const COVER_TIMEOUT_MS = 6000;
/** Vercel functions refuse larger responses. */
const MAX_BYTES = 4_300_000;

let fontsPromise: Promise<{ name: string; data: Buffer; weight: 500 | 600; style: 'normal' }[]> | null = null;

function loadFonts() {
  fontsPromise ??= Promise.all([
    readFile(path.join(process.cwd(), 'assets/fonts/Newsreader-Medium.ttf')),
    readFile(path.join(process.cwd(), 'assets/fonts/PlusJakartaSans-SemiBold.ttf')),
  ]).then(([serif, sans]) => [
    { name: 'Newsreader', data: serif, weight: 500 as const, style: 'normal' as const },
    { name: 'Jakarta', data: sans, weight: 600 as const, style: 'normal' as const },
  ]).catch((error) => {
    fontsPromise = null;
    throw error;
  });
  return fontsPromise;
}

async function loadCover(url: string, size: number): Promise<Buffer | null> {
  if (!url) return null;
  try {
    const wanted = size > 1080 ? url.replace(/1000x1000bb/, '2400x2400bb') : url;
    const response = await fetch(wanted, { signal: AbortSignal.timeout(COVER_TIMEOUT_MS) });
    if (!response.ok) return null;
    return await sharp(Buffer.from(await response.arrayBuffer())).resize(size, size, { fit: 'cover' }).toBuffer();
  } catch {
    return null;
  }
}

/** A faint print grain. It also hides banding in the long gradients. */
async function drawGrain(strength: number): Promise<Buffer> {
  return sharp({ create: { width: 256, height: 256, channels: 3, background: '#808080', noise: { type: 'gaussian', mean: 128, sigma: strength } } })
    .greyscale().png().toBuffer();
}

async function drawText(layout: PosterLayout, album: ShareAlbumData, colors: { ink: string; muted: string }, scale: number): Promise<OverlayOptions> {
  const { text, title, artist, metaSize, textHeight, shows, w, h } = layout;
  const isWide = w > h;
  // Room above and below for accents and descenders.
  const pad = 36;
  const box = { width: Math.ceil(text.width * scale), height: Math.ceil((textHeight + pad * 2) * scale) };
  const px = (units: number) => units * scale;
  const year = shows.artist && album.releaseYear ? String(album.releaseYear) : '';
  const node = (
    <div style={{ display: 'flex', flexDirection: 'column', width: box.width, height: box.height, paddingTop: px(pad), color: colors.ink, fontFamily: 'Jakarta' }}>
      {title.lines.map((line, index) => (
        <div key={index} style={{ display: 'flex', height: px(title.size * TITLE_LEADING), fontFamily: 'Newsreader', fontSize: px(title.size), lineHeight: TITLE_LEADING, letterSpacing: px(title.size * TITLE_SPACING), whiteSpace: 'nowrap' }}>{line}</div>
      ))}
      {(shows.artist || shows.brand) && (
        <div style={{ display: 'flex', marginTop: px(shows.title ? TITLE_GAP : 0), alignItems: 'flex-end', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            {shows.artist && <div style={{ display: 'flex', fontSize: px(artist.size), lineHeight: 1.2, letterSpacing: px(artist.size * -0.01), whiteSpace: 'nowrap' }}>{artist.text}</div>}
            <div style={{ display: 'flex', height: px(metaSize * 1.25), alignItems: 'center', fontSize: px(metaSize), lineHeight: 1.25, color: colors.muted }}>
              <div style={{ display: 'flex' }}>{year}</div>
              {isWide && shows.brand && <div style={{ display: 'flex', marginLeft: px(year ? 44 : 0), marginTop: px(-2), fontFamily: 'Newsreader', fontSize: px(metaSize * 1.22), lineHeight: 1, letterSpacing: px(-1.6) }}>articol</div>}
            </div>
          </div>
          {!isWide && shows.brand && <div style={{ display: 'flex', height: px(metaSize * 1.25), alignItems: 'center', fontFamily: 'Newsreader', fontSize: px(76), lineHeight: 1, letterSpacing: px(-2) }}>articol</div>}
        </div>
      )}
    </div>
  );
  const image = await new ImageResponse(node, { ...box, fonts: await loadFonts() }).arrayBuffer();
  return { input: Buffer.from(image), left: Math.round(px(text.left)), top: Math.round(px(text.bottom - textHeight - pad)) };
}

/** Lets the art sink into its deepest color where the title sits. */
function drawScrim({ w, h, text, textHeight, isBare }: PosterLayout, ground: string): string {
  if (textHeight === 0) return '';
  const top = text.bottom - textHeight;
  if (isBare) {
    // The wordmark alone needs only a little shade under it.
    const from = top - 170;
    return `<defs><linearGradient id="scrim" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${ground}" stop-opacity="0"/><stop offset=".6" stop-color="${ground}" stop-opacity=".55"/><stop offset="1" stop-color="${ground}" stop-opacity=".78"/></linearGradient></defs><rect y="${from}" width="${w}" height="${h - from}" fill="url(#scrim)"/>`;
  }
  if (w > h) {
    return `<defs><radialGradient id="scrim" gradientUnits="userSpaceOnUse" cx="0" cy="${h}" r="${Math.round(text.width * 1.5)}" gradientTransform="translate(0 ${h}) scale(1 ${Math.max(0.6, (h - top + 160) / (text.width * 0.95)).toFixed(2)}) translate(0 ${-h})"><stop offset="0" stop-color="${ground}" stop-opacity=".95"/><stop offset=".5" stop-color="${ground}" stop-opacity=".8"/><stop offset="1" stop-color="${ground}" stop-opacity="0"/></radialGradient></defs><rect width="${w}" height="${h}" fill="url(#scrim)"/>`;
  }
  const start = top - 300;
  const at = (y: number) => ((y - start) / (h - start)).toFixed(3);
  return `<defs><linearGradient id="scrim" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${ground}" stop-opacity="0"/><stop offset="${at(top - 140)}" stop-color="${ground}" stop-opacity=".3"/><stop offset="${at(top + 30)}" stop-color="${ground}" stop-opacity=".76"/><stop offset="${at(top + textHeight * 0.6)}" stop-color="${ground}" stop-opacity=".92"/><stop offset="1" stop-color="${ground}" stop-opacity=".97"/></linearGradient></defs><rect y="${start}" width="${w}" height="${h - start}" fill="url(#scrim)"/>`;
}

function svg(layout: PosterLayout, width: number, height: number, body: string): Buffer {
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${layout.w} ${layout.h}" preserveAspectRatio="none">${body}</svg>`);
}

/** The cover at full width, in a haze of its own colors. */
async function drawCover(cover: Buffer, layout: PosterLayout, width: number, height: number, ground: string): Promise<Sharp> {
  const size = Math.min(width, height);
  const isWide = width > height;
  const { isBare } = layout;
  const left = isWide ? Math.round((width - size) * (isBare ? 0.5 : 1)) : 0;
  const top = isWide ? 0 : Math.round((height - size) * (isBare ? 0.5 : height / width > 1.5 ? 0.36 : 0));
  // Two passes: a second resize in one sharp pipeline replaces the first.
  const tiny = await sharp(cover).resize(48, 48).blur(5).modulate({ saturation: 1.35 }).png().toBuffer();
  const haze = await sharp(tiny).resize(width, height, { fit: 'cover', kernel: 'cubic' }).toBuffer();
  // The sleeve's free edges melt into the haze instead of ending in a line.
  const fade = Math.round(size * 0.12);
  const edge = (id: string, from: number, to: number) => `<linearGradient id="${id}" x1="0" y1="0" x2="${isWide ? 1 : 0}" y2="${isWide ? 0 : 1}"><stop offset="0" stop-color="#fff" stop-opacity="${from}"/><stop offset="1" stop-color="#fff" stop-opacity="${to}"/></linearGradient>`;
  const upper = isWide || top > 0;
  const lower = !isWide;
  const mask = isWide
    ? `<rect width="${fade}" height="${size}" fill="url(#in)"/><rect x="${fade}" width="${size - fade * (isBare ? 2 : 1)}" height="${size}" fill="#fff"/>${isBare ? `<rect x="${size - fade}" width="${fade}" height="${size}" fill="url(#out)"/>` : ''}`
    : `${upper ? `<rect width="${size}" height="${fade}" fill="url(#in)"/>` : ''}<rect y="${upper ? fade : 0}" width="${size}" height="${size - (upper ? fade : 0) - (lower ? fade : 0)}" fill="#fff"/><rect y="${size - fade}" width="${size}" height="${fade}" fill="url(#out)"/>`;
  const sleeve = await sharp(cover).ensureAlpha()
    .composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><defs>${edge('in', 0, 1)}${edge('out', 1, 0)}</defs>${mask}</svg>`), blend: 'dest-in' }])
    .png().toBuffer();
  return sharp(haze).composite([
    { input: svg(layout, width, height, `<rect width="100%" height="100%" fill="${ground}" fill-opacity=".34"/>`) },
    { input: sleeve, left, top },
    { input: svg(layout, width, height, drawScrim(layout, ground)) },
  ]);
}

/** A finished poster changes only with the catalog or a deploy, so the CDN
 * keeps it; a stand-in is soon retried. */
export function posterHeaders(poster: Poster): Record<string, string> {
  return {
    'Content-Type': 'image/jpeg',
    'Cache-Control': poster.isComplete
      ? 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=2592000'
      : 'public, max-age=30',
  };
}

export async function renderPoster({ album, format, paletteStyle, seed, text: wording }: PosterOptions): Promise<Poster> {
  const { width, height, units } = POSTER_FORMATS[format];
  const scale = width / units;
  const colors = getPosterGround(album.palette);
  const cover = paletteStyle ? null : await loadCover(album.artworkUrl, Math.min(width, height));
  const layout = getPosterLayout(format, album.title, album.artistName, cover ? 'cover' : 'palette', wording);

  let base: Sharp;
  if (cover) {
    base = await drawCover(cover, layout, width, height, colors.ground);
  } else {
    // With no cover to show, the poster falls back to a scene in its colors.
    const style = paletteStyle ?? 'chromatic-bloom';
    const model = buildPaletteArtModel(album.palette, seed, style, album.visualFeatures);
    base = sharp(svg(layout, width, height, drawPosterScene(style, model, layout) + drawScrim(layout, colors.ground)), { unlimited: true });
  }
  const [art, text, grain] = await Promise.all([
    base.removeAlpha().raw().toBuffer({ resolveWithObject: true }),
    layout.textHeight > 0 ? drawText(layout, album, colors, scale) : null,
    format === 'thumb' ? null : drawGrain(cover ? 5 : 11),
  ]);
  const { data, info } = await sharp(art.data, { raw: { width: art.info.width, height: art.info.height, channels: art.info.channels as 3 } })
    .composite([...(grain ? [{ input: grain, tile: true, blend: 'soft-light' as const }] : []), ...(text ? [text] : [])])
    .removeAlpha().raw().toBuffer({ resolveWithObject: true });

  let image: Buffer;
  let quality = format === 'thumb' ? 78 : 90;
  do {
    image = await sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels as 3 } })
      .jpeg({ quality, chromaSubsampling: format === 'thumb' ? '4:2:0' : '4:4:4' }).toBuffer();
    quality -= 8;
  } while (image.length > MAX_BYTES && quality > 50);
  return { image, isComplete: !album.isFallback && Boolean(paletteStyle || cover) };
}
