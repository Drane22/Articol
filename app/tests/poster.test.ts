import sharp from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { contrastRatio } from './helpers/contrast';
import { posterHeaders, renderPoster } from '../src/lib/poster';
import { fitTitle, getPosterGround, getPosterLayout, parsePosterFormat, parsePosterText, POSTER_FORMATS, POSTER_PARTS, TITLE_LEADING, type PosterFormat } from '../src/lib/posterLayout';
import type { ShareAlbumData } from '../src/lib/shareImageData';

const album: ShareAlbumData = {
  title: 'Abbey Road (2019 Mix)',
  artistName: 'The Beatles',
  artworkUrl: 'https://is1-ssl.mzstatic.com/image/thumb/test/1000x1000bb.jpg',
  releaseYear: 1969,
  country: 'PH',
  palette: [{ hex: '#023436', weight: 0.6 }, { hex: '#a8c8e8', weight: 0.4 }],
};
const FORMATS = Object.keys(POSTER_FORMATS) as PosterFormat[];

async function serveCover(color: string) {
  const cover = await sharp({ create: { width: 500, height: 500, channels: 3, background: color } }).jpeg().toBuffer();
  const fetchMock = vi.fn(async (_url: string) => new Response(new Uint8Array(cover)));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

async function region(image: Buffer, box: { left: number; top: number; width: number; height: number }) {
  return sharp(await sharp(image).extract(box).toBuffer()).stats();
}

vi.setConfig({ testTimeout: 20_000 });
afterEach(() => vi.unstubAllGlobals());

describe('posters', () => {
  it.each(FORMATS)('prints the cover and bright type at %s size', async (format) => {
    await serveCover('#ff0000');
    const poster = await renderPoster({ album, format, seed: '1' });
    const { width, height, units } = POSTER_FORMATS[format];
    const metadata = await sharp(poster.image).metadata();
    expect([metadata.width, metadata.height, metadata.format]).toEqual([width, height, 'jpeg']);

    const layout = getPosterLayout(format, album.title, album.artistName, 'cover');
    const scale = width / units;
    const text = await region(poster.image, {
      left: Math.round(layout.text.left * scale),
      top: Math.round((layout.text.bottom - layout.textHeight) * scale),
      width: Math.floor(layout.text.width * scale),
      height: Math.floor(layout.textHeight * scale),
    });
    expect(text.channels[1].max).toBeGreaterThan(200);
    // The free right side of the sheet still shows the cover.
    const art = await region(poster.image, { left: Math.round(width * 0.7), top: Math.round(height * 0.35), width: 10, height: 10 });
    expect(art.channels[0].mean).toBeGreaterThan(200);
    expect(poster.image.length).toBeLessThan(4_400_000);
    expect(posterHeaders(poster)['Cache-Control']).toContain('s-maxage=604800');
  });

  it('asks for a larger cover only when printing', async () => {
    const fetchMock = await serveCover('#ff0000');
    await renderPoster({ album, format: 'print', seed: '1' });
    await renderPoster({ album, format: 'post', seed: '1' });
    expect(fetchMock.mock.calls.map(([url]) => /\d+x\d+bb/.exec(url)![0])).toEqual(['2400x2400bb', '1000x1000bb']);
  });

  it('draws a scene without fetching the cover', async () => {
    const fetchMock = await serveCover('#ff0000');
    const poster = await renderPoster({ album, format: 'post', paletteStyle: 'golden-hour', seed: '1' });
    expect(poster.isComplete).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(['post', 'desktop'] as const)('prints no words on a %s with every line taken off', async (format) => {
    await serveCover('#200000');
    const plain = await renderPoster({ album, format, seed: '1', text: { hide: POSTER_PARTS } });
    const branded = await renderPoster({ album, format, seed: '1', text: { hide: ['title', 'artist'] } });
    expect((await sharp(plain.image).stats()).channels[1].max).toBeLessThan(120);
    expect((await sharp(branded.image).stats()).channels[1].max).toBeGreaterThan(200);
  });

  it('does not let a poster without its cover stay in the cache', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('gone', { status: 404 })));
    const poster = await renderPoster({ album, format: 'post', seed: '1' });
    expect(poster.isComplete).toBe(false);
    expect(posterHeaders(poster)['Cache-Control']).toBe('public, max-age=30');
  });
});

describe('poster layout', () => {
  const titles = ['X', 'Nevermind', 'A Different Kind Of Human - Step 2', '風街ろまん完全生産限定盤リマスター', 'Supercalifragilisticexpialidocious'.repeat(3), 'The Rise and Fall of Ziggy Stardust and the Spiders from Mars (50th Anniversary Edition)', ''];

  it.each(FORMATS)('keeps every title on the %s sheet', (format) => {
    for (const title of titles) {
      for (const variant of ['cover', 'palette'] as const) {
        const { title: fitted, text, textHeight, artist } = getPosterLayout(format, title, 'Godspeed You! Black Emperor', variant);
        expect(fitted.lines.length).toBeGreaterThan(0);
        expect(fitted.lines.length).toBeLessThanOrEqual(4);
        expect(text.bottom - textHeight).toBeGreaterThan(0);
        expect(artist.size).toBeGreaterThanOrEqual(38);
      }
    }
  });

  it('does not leave a single word on the last line', () => {
    const { lines } = fitTitle('A Different Kind Of Human - Step 2', 944, 330, 224);
    expect(lines.at(-1)!.length).toBeGreaterThan(5);
    expect(lines.join(' ')).toBe('A Different Kind Of Human - Step 2');
  });

  it('prints the reader\'s own title and closes the gap of a missing line', () => {
    const full = getPosterLayout('post', 'IGOR', 'Tyler', 'palette');
    const own = getPosterLayout('post', 'IGOR', 'Tyler', 'palette', { heading: 'Our song' });
    const noArtist = getPosterLayout('post', 'IGOR', 'Tyler', 'palette', { hide: ['artist'] });
    const none = getPosterLayout('post', 'IGOR', 'Tyler', 'palette', { hide: POSTER_PARTS });
    expect(own.title.lines.join(' ')).toBe('Our song');
    expect(noArtist.textHeight).toBeLessThan(full.textHeight);
    expect(none.textHeight).toBe(0);
    expect(none.cy).toBe(none.h / 2);
  });

  it('reads the wording from a link and ignores what it does not know', () => {
    expect(parsePosterText(new URLSearchParams('heading=%20Hi%20&hide=brand,foo,title'))).toEqual({ heading: 'Hi', hide: ['title', 'brand'] });
    expect(parsePosterText(new URLSearchParams(`heading=${'x'.repeat(300)}`)).heading).toHaveLength(90);
    expect(parsePosterText(new URLSearchParams())).toEqual({ heading: undefined, hide: [] });
  });

  it('never breaks a line inside an emoji', () => {
    const { lines } = fitTitle('🎧🎸🥁🎹🎷🎺🎻🪕🎤🎼🎵🎶', 500, 400, 224);
    expect(lines.join('')).toBe('🎧🎸🥁🎹🎷🎺🎻🪕🎤🎼🎵🎶');
    expect(lines.every((line) => line.isWellFormed())).toBe(true);
  });

  it('respects the height it is given', () => {
    const { size, lines } = fitTitle('The Rise and Fall of Ziggy Stardust', 944, 330, 224);
    expect(size * lines.length * TITLE_LEADING).toBeLessThanOrEqual(330);
  });

  it('falls back to a post for an unknown size', () => {
    expect(parsePosterFormat('print')).toBe('print');
    expect(parsePosterFormat('toString')).toBe('post');
    expect(parsePosterFormat(null)).toBe('post');
  });

  it.each([
    ['dark', ['#0a0a0a', '#1d2b3a']], ['pale', ['#fdfbf7', '#f4e3d7']], ['vivid', ['#ffd400', '#ff0054']], ['missing', []],
  ])('keeps text readable for a %s palette', (_name, palette) => {
    const { ground, ink, muted } = getPosterGround(palette);
    expect(contrastRatio(ink, ground)).toBeGreaterThan(14);
    expect(contrastRatio(muted, ground)).toBeGreaterThan(10);
  });
});
