import sharp from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { contrastRatio } from './helpers/contrast';
import { PALETTE_ART_STYLES } from '../src/lib/paletteArtwork';
import { renderShareCard, shareCardHeaders } from '../src/lib/shareCard';
import { getShareGround } from '../src/lib/shareLayout';
import type { ShareAlbumData } from '../src/lib/shareImageData';

const album: ShareAlbumData = {
  title: 'Abbey Road (2019 Mix)',
  artistName: 'The Beatles',
  artworkUrl: 'https://is1-ssl.mzstatic.com/image/thumb/test/1000x1000bb.jpg',
  releaseYear: 1969,
  country: 'PH',
  palette: [
    { hex: '#023436', weight: 0.35 },
    { hex: '#03045e', weight: 0.25 },
    { hex: '#474747', weight: 0.18 },
    { hex: '#234f4f', weight: 0.12 },
    { hex: '#a8c8e8', weight: 0.10 },
  ],
};

async function pixels(image: Buffer, box: { left: number; top: number; width: number; height: number }) {
  const { data, info } = await sharp(image).extract(box).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const list: [number, number, number][] = [];
  for (let offset = 0; offset < data.length; offset += info.channels) list.push([data[offset], data[offset + 1], data[offset + 2]]);
  return list;
}

/** Counts pixels that differ from the card color at the same place's edge. */
async function inkCount(image: Buffer, box: { left: number; top: number; width: number; height: number }) {
  const list = await pixels(image, box);
  const [r, g, b] = list[0];
  return list.filter((pixel) => Math.abs(pixel[0] - r) + Math.abs(pixel[1] - g) + Math.abs(pixel[2] - b) > 150).length;
}

async function serveCover(color: string) {
  const cover = await sharp({ create: { width: 500, height: 500, channels: 3, background: color } }).jpeg().toBuffer();
  vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array(cover))));
}

vi.setConfig({ testTimeout: 15_000 });
afterEach(() => vi.unstubAllGlobals());

describe('share cards', () => {
  it('prints the cover, title and artist on the portrait card', async () => {
    await serveCover('#ff0000');
    const card = await renderShareCard({ album, format: 'portrait', seed: '1' });
    const metadata = await sharp(card.image).metadata();
    const [center] = await pixels(card.image, { left: 540, top: 540, width: 1, height: 1 });

    expect([metadata.width, metadata.height, metadata.format]).toEqual([1080, 1350, 'jpeg']);
    expect(center[0]).toBeGreaterThan(240);
    expect(center[1]).toBeLessThan(20);
    expect(await inkCount(card.image, { left: 60, top: 1090, width: 960, height: 90 })).toBeGreaterThan(2_000);
    expect(card.isComplete).toBe(true);
    expect(shareCardHeaders(card)['Cache-Control']).toContain('s-maxage=604800');
  });

  it('draws the landscape link preview', async () => {
    await serveCover('#ff0000');
    const card = await renderShareCard({ album, format: 'landscape', seed: '1' });
    const metadata = await sharp(card.image).metadata();
    expect([metadata.width, metadata.height]).toEqual([1200, 630]);
    expect(await inkCount(card.image, { left: 690, top: 50, width: 480, height: 200 })).toBeGreaterThan(2_000);
  });

  it('keeps a two-line title clear of the artist and the footer', async () => {
    await serveCover('#ff0000');
    const card = await renderShareCard({
      album: { ...album, title: 'The Rise and Fall of Ziggy Stardust and the Spiders from Mars (Remastered)' },
      format: 'portrait',
      seed: '1',
    });
    // The bottom margin stays empty when the text block fits.
    expect(await inkCount(card.image, { left: 40, top: 1300, width: 1000, height: 40 })).toBe(0);
  });

  it.each(PALETTE_ART_STYLES)('draws $id in the album colors without fetching the cover', async ({ id }) => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const card = await renderShareCard({ album, format: 'portrait', paletteStyle: id, seed: '1' });
    const colored = (await pixels(card.image, { left: 90, top: 90, width: 900, height: 900 }))
      .filter((pixel) => Math.max(...pixel) - Math.min(...pixel) > 40 && Math.max(...pixel) > 80);
    expect(colored.length).toBeGreaterThan(40_000);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not let a card without its cover stay in the cache', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('gone', { status: 404 })));
    const card = await renderShareCard({ album, format: 'portrait', seed: '1' });
    expect(card.isComplete).toBe(false);
    expect(shareCardHeaders(card)['Cache-Control']).toBe('public, max-age=30');
  });
});

describe('getShareGround', () => {
  it.each([
    ['dark', ['#0a0a0a', '#1d2b3a']],
    ['pale', ['#fdfbf7', '#f4e3d7']],
    ['vivid', ['#ffd400', '#ff0054']],
    ['missing', []],
  ])('keeps text readable for a %s palette', (_name, palette) => {
    for (const variant of ['cover', 'palette'] as const) {
      const { ground, ink, muted } = getShareGround(palette, variant);
      expect(contrastRatio(ink, ground)).toBeGreaterThan(10);
      expect(contrastRatio(muted, ground)).toBeGreaterThan(4.5);
    }
  });
});
