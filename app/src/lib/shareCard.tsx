import { readFile } from 'node:fs/promises';
import path from 'node:path';
import React from 'react';
import { ImageResponse } from 'next/og';
import sharp from 'sharp';
import { hexToOklch } from './colorUtils';
import { buildPaletteArtModel, type PaletteArtStyle } from './paletteArtwork';
import { renderPaletteArtSvg } from './renderPaletteArt';
import { SHARE_IMAGE_SIZES } from './share';
import { getShareGround, getShareTitleSize, truncateText, type ShareGround } from './shareLayout';
import type { ShareAlbumData } from './shareImageData';

/**
 * Draws the share cards.
 *
 * `sharp` draws everything except text. `next/og` lays out the text alone, on
 * a small transparent layer: it runs in WebAssembly, where one soft shadow on
 * a full card costs more than two seconds.
 */

interface ShareCardOptions {
  album: ShareAlbumData;
  format: 'landscape' | 'portrait';
  /** Draws this palette art in place of the cover (portrait only). */
  paletteStyle?: PaletteArtStyle;
  seed: string;
}

export interface ShareCard {
  image: Buffer;
  /** False when the album or its cover could not be loaded. */
  isComplete: boolean;
}

interface Box { left: number; top: number; width: number; height: number }

const COVER_TIMEOUT_MS = 6000;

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
    const response = await fetch(url, { signal: AbortSignal.timeout(COVER_TIMEOUT_MS) });
    if (!response.ok) return null;
    return await sharp(Buffer.from(await response.arrayBuffer()))
      .resize(size, size, { fit: 'cover' })
      .toBuffer();
  } catch {
    return null;
  }
}

function drawText(node: React.ReactElement, box: Box): Promise<Buffer> {
  return loadFonts()
    .then((fonts) => new ImageResponse(node, { width: box.width, height: box.height, fonts }).arrayBuffer())
    .then((image) => Buffer.from(image));
}

/** The cover's colors in proportion to the room they take on it. */
function paletteStrip(album: ShareAlbumData, box: Box, vertical = false): string {
  const { colors } = buildPaletteArtModel(album.palette, '', 'chromatic-bloom');
  const extent = vertical ? box.height : box.width;
  // Every color stays visible, however small its share.
  const shares = colors.map((color) => Math.max(0.05, color.normalizedWeight));
  const total = shares.reduce((sum, share) => sum + share, 0);
  let offset = 0;
  return colors.map((color, index) => {
    const length = (shares[index] / total) * extent;
    const position = offset;
    offset += length;
    return vertical
      ? `<rect x="${box.left}" y="${(box.top + position).toFixed(2)}" width="${box.width}" height="${(length + 0.5).toFixed(2)}" fill="${color.sourceHex}"/>`
      : `<rect x="${(box.left + position).toFixed(2)}" y="${box.top}" width="${(length + 0.5).toFixed(2)}" height="${box.height}" fill="${color.sourceHex}"/>`;
  }).join('');
}

function backdrop({ width, height }: { width: number; height: number }, ground: ShareGround, art: Box, inner: string): string {
  const [lightness] = hexToOklch(ground.ground);
  const shadow = lightness > 0.5 ? 0.3 : 0.5;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
<defs>
<filter id="shadow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="22"/></filter>
<radialGradient id="light" gradientUnits="userSpaceOnUse" cx="${width / 2}" cy="${art.top + art.height / 2}" r="${Math.max(width, height) * 0.7}"><stop offset="0" stop-color="#fff" stop-opacity="${lightness > 0.5 ? 0.34 : 0.07}"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
</defs>
<rect width="${width}" height="${height}" fill="${ground.ground}"/>
<rect width="${width}" height="${height}" fill="url(#light)"/>
${inner.replace('{shadow}', `<rect x="${art.left + 6}" y="${art.top + 20}" width="${art.width - 12}" height="${art.height - 12}" fill="#04050a" fill-opacity="${shadow}" filter="url(#shadow)"/>`)}
</svg>`;
}

function CardText({ album, ground, box, titleSize, stacked }: {
  album: ShareAlbumData;
  ground: ShareGround;
  box: Box;
  titleSize: number;
  stacked: boolean;
}) {
  const meta = album.releaseYear ? String(album.releaseYear) : '';
  const small = stacked ? 26 : 28;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', width: box.width, height: box.height, fontFamily: 'Jakarta', color: ground.muted }}>
      <div style={{ display: 'flex', flexDirection: 'column' }}>
        <div style={{ display: 'flex', fontFamily: 'Newsreader', fontSize: titleSize, lineHeight: 1.04, letterSpacing: -titleSize * 0.022, color: ground.ink }}>
          {truncateText(album.title)}
        </div>
        <div style={{ display: 'flex', marginTop: stacked ? 18 : 10, fontSize: stacked ? 32 : 34, lineHeight: 1.25, color: ground.ink, opacity: 0.86 }}>
          {truncateText(album.artistName, stacked ? 48 : 44)}
        </div>
      </div>
      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', fontSize: small }}>
        <div style={{ display: 'flex' }}>{meta}</div>
        <div style={{ display: 'flex', fontFamily: 'Newsreader', fontSize: small + 6, letterSpacing: -0.8 }}>articol</div>
      </div>
    </div>
  );
}

/** A finished card changes only with the catalog or a deploy, so the CDN keeps
 * it; a stand-in is soon retried. */
export function shareCardHeaders(card: ShareCard): Record<string, string> {
  return {
    'Content-Type': 'image/jpeg',
    'Cache-Control': card.isComplete
      ? 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=2592000'
      : 'public, max-age=30',
  };
}

export async function renderShareCard({ album, format, paletteStyle, seed }: ShareCardOptions): Promise<ShareCard> {
  const size = SHARE_IMAGE_SIZES[format];
  const landscape = format === 'landscape';
  const ground = getShareGround(album.palette, paletteStyle ? 'palette' : 'cover');
  const art: Box = landscape
    ? { left: 0, top: 0, width: 630, height: 630 }
    : { left: 72, top: 72, width: 936, height: 936 };
  const strip: Box = landscape
    ? { left: 630, top: 0, width: 18, height: 630 }
    : { left: 72, top: 1036, width: 936, height: 22 };
  const text: Box = landscape
    ? { left: 700, top: 56, width: 440, height: 522 }
    : { left: 72, top: 1086, width: 936, height: 200 };

  const [cover, textLayer] = await Promise.all([
    paletteStyle ? null : loadCover(album.artworkUrl, art.width),
    drawText(<CardText album={album} ground={ground} box={text} titleSize={getShareTitleSize(album.title, format)} stacked={landscape} />, text),
  ]);

  let inner = paletteStrip(album, strip, landscape);
  if (paletteStyle || !cover) {
    // With no cover to show, the card falls back to art from its palette.
    const svg = renderPaletteArtSvg({
      colors: album.palette,
      artStyle: paletteStyle || 'chromatic-bloom',
      seed,
      size: art.width,
      visualFeatures: album.visualFeatures,
    });
    inner += `<g transform="translate(${art.left} ${art.top})">${svg}</g>`;
  } else if (!landscape) {
    inner = `{shadow}${inner}`;
  }

  const image = await sharp(Buffer.from(backdrop(size, ground, art, inner)))
    .composite([
      ...(cover ? [{ input: cover, left: art.left, top: art.top }] : []),
      { input: textLayer, left: text.left, top: text.top },
    ])
    .jpeg({ quality: 90, chromaSubsampling: '4:4:4' })
    .toBuffer();
  return { image, isComplete: !album.isFallback && Boolean(paletteStyle || cover) };
}
