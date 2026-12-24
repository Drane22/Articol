import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { loadCatalog, openPglite, searchText, vectorLiteral } from '../pipeline/stages/load.mjs';
import {
  buildDiscoverQuery,
  decodeHalfvec,
  discoverAlbums,
  exploreColorId,
  getCatalogAlbum,
  getCatalogAlbumIds,
  getFeaturedAlbums,
  getLenses,
  getRecommendations,
  setCatalogQuery,
} from '../src/lib/db';
import { mergeSearchResults, normalizeSearchText, searchAlbums } from '../src/lib/albumSearch';
import { EXPLORE_GENRES, EXPLORE_TONES } from '../src/lib/exploreFilters';
import { deezerAlbumUrl, storeUrlForStorefront } from '../src/lib/storefronts';
import { GET as getAlbumRoute } from '../app/api/albums/[id]/route';
import { GET as getSimilarRoute } from '../app/api/albums/[id]/similar/route';
import { GET as getDiscoverRoute } from '../app/api/discover/route';
import { clearLiveAlbums, findAlbum } from '../src/lib/liveAlbums';
import { GET as getSearchRoute } from '../app/api/search/route';
import { GET as getRandomRoute } from '../app/api/random/route';

type Db = { query: (text: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>; exec: (text: string) => Promise<unknown>; close: () => Promise<void> };

const unit = (index: number) => vectorLiteral(Array.from({ length: 512 }, (_, i) => (i === index ? 1 : 0)));

const FEATURES = {
  luminance: 0.4, contrast: 0.5, saturation: 0.6, warmCool: 0.5, monochromeScore: 0.1, edgeDensity: 0.3,
  visualEntropy: 0.4, symmetryScore: 0.5, centroidX: 0.5, centroidY: 0.5, foregroundRatio: 0.4, textRatio: 0.1,
  textRegionCount: 1, portraitProb: 0.7, illustrationProb: 0.1, photographyProb: 0.8, abstractProb: 0.1,
  collageProb: 0.05, minimalismScore: 0.3,
};

interface Fixture { id: number; artist: string; title: string; year: number; colors: string[]; popularity: number; features?: Record<string, number> }

const FIXTURES: Fixture[] = [
  { id: 101, artist: 'Radiohead', title: 'In Rainbows', year: 2007, colors: ['orange', 'red'], popularity: 9 },
  { id: 102, artist: 'Radiohead', title: 'OK Computer', year: 1997, colors: ['neutral'], popularity: 8.5 },
  { id: 103, artist: 'Beyoncé', title: 'Lemonade', year: 2016, colors: ['amber'], popularity: 8 },
  { id: 104, artist: 'Simon & Garfunkel', title: 'Bookends', year: 1968, colors: ['monochrome'], popularity: 7, features: { warmCool: -0.5 } },
  { id: 105, artist: '아이유', title: 'Palette', year: 2017, colors: ['pink'], popularity: 6 },
  { id: -106, artist: 'Ben&Ben', title: 'Limasawa Street', year: 2019, colors: ['orange'], popularity: 5 },
];

function albumRecord(fixture: Fixture) {
  return {
    id: fixture.id, deezer_id: Math.abs(fixture.id) + 1000, itunes_artist_id: 7, release_group_mbid: null, upc: null,
    title: fixture.title, artist_name: fixture.artist, search_text: searchText(fixture.artist, fixture.title),
    genre: fixture.id === 103 ? 'R&B/Soul' : 'Alternative', label: null, release_date: String(fixture.year),
    release_year: fixture.year, country: 'GB', is_opm: fixture.id < 0, track_count: 10, explicitness: 'notExplicit',
    store_url: fixture.id > 0 ? `https://music.apple.com/ph/album/x/${fixture.id}?uo=4` : null,
    artwork_url: `https://example.com/${fixture.id}.jpg`, artwork_source: fixture.id > 0 ? 'itunes' : 'deezer',
    popularity: fixture.popularity,
    dominant_palette: [{ hex: '#d05020', lab: [50, 40, 45], weight: 0.6 }, { hex: '#202020', lab: [12, 0, 0], weight: 0.4 }],
    visual_features: { ...FEATURES, ...fixture.features }, perceptual_hash: '0'.repeat(64), color_families: fixture.colors,
    feature_version: 'visual-grid-v4-palette10', descriptor: unit(0), clip_embedding: unit(1),
  };
}

const ids = FIXTURES.map((fixture) => fixture.id);
const records = {
  albums: FIXTURES.map(albumRecord),
  lenses: [
    { id: 'retro-print', title: 'Retro Print', position: 0, member_count: 3, visible: true },
    { id: 'tiny-lens', title: 'Tiny Lens', position: 1, member_count: 1, visible: false },
  ],
  albumLenses: [
    { lens_id: 'retro-print', album_id: 104, score: 0.3, rank: 1 },
    { lens_id: 'retro-print', album_id: 101, score: 0.2, rank: 2 },
    { lens_id: 'retro-print', album_id: 103, score: 0.1, rank: 3 },
    { lens_id: 'tiny-lens', album_id: 102, score: 0.1, rank: 1 },
  ],
  recommendations: ids.map((id) => ({
    album_id: id,
    art_style: ids.filter((other) => other !== id).map((other, index) => ({
      id: other, s: 0.8 - index / 20, c: 0.7, v: 0.8, vc: 1, m: null, mc: 0, k: { color: 0.9, clip: 0.6 },
    })),
    balanced: ids.filter((other) => other !== id).slice(0, 2).map((other) => ({ id: other, s: 0.6, c: 0.6, v: 0.6, vc: 1, m: 0.5, mc: 0.4, k: {} })),
    music_relation: [],
    algorithm_version: 'v-test',
  })),
  info: { album_count: String(ids.length), algorithm_version: 'v-test' },
  skipped: {}, dangling: 0,
};

let db: Db;

beforeAll(async () => {
  db = await openPglite();
  await loadCatalog(db, records, { logger: () => {} });
  setCatalogQuery(async (text, params) => (await db.query(text, params)).rows);
}, 60000);

afterAll(async () => {
  setCatalogQuery(null);
  await db?.close();
});

const request = (path: string) => new NextRequest(`https://articol.test${path}`);
const routeParams = (id: string) => ({ params: Promise.resolve({ id }) });

describe('catalog query building', () => {
  it('keeps the search normaliser identical to the loader\'s search_text', () => {
    for (const [artist, title] of [['Beyoncé', 'Lemonade'], ['Simon & Garfunkel', 'Bookends'], ['아이유', 'Palette'], ['Sigur Rós', '( )'], ['AC/DC', 'Back In Black']]) {
      expect(normalizeSearchText(`${artist} ${title}`)).toBe(searchText(artist, title));
    }
  });

  it('binds every user value and maps colours to swatch ids', () => {
    const built = buildDiscoverQuery({ lens: "x' OR 1=1", color: '#DC2626', decade: 1970, genre: '50%_off', filter: 'warm', limit: 500, offset: -4 });
    expect(built.params).toEqual(["x' OR 1=1", 'red', 1970, 1980, '%50\\%\\_off%']);
    expect(built.join).toContain('l.lens_id = $1');
    expect(built.where).not.toContain("x'");
    expect(built.limit).toBe(96);
    expect(built.offset).toBe(0);
    expect(exploreColorId('teal')).toBe('teal');
    expect(exploreColorId('#123456')).toBeNull();
    expect(buildDiscoverQuery({ color: '#123456', filter: 'nonsense', decade: 12 }).where).toBe('');
  });

  it('points Apple Music links at the selected storefront', () => {
    expect(storeUrlForStorefront('https://music.apple.com/ph/album/x/1?uo=4', 'jp')).toBe('https://music.apple.com/jp/album/x/1?uo=4');
    expect(storeUrlForStorefront('https://www.deezer.com/album/1', 'JP')).toBe('https://www.deezer.com/album/1');
    expect(storeUrlForStorefront(undefined, 'JP')).toBeUndefined();
  });
});

describe('Deezer links', () => {
  it('links only albums iTunes does not carry', () => {
    expect(deezerAlbumUrl(-106)).toBe('https://www.deezer.com/album/106');
    expect(deezerAlbumUrl(101)).toBeUndefined();
  });
});

describe('catalog reads (PGlite)', () => {
  it('reads one album without vectors, and null outside the catalog', async () => {
    const album = await getCatalogAlbum(103);
    expect(album).toMatchObject({ itunesCollectionId: 103, title: 'Lemonade', artistName: 'Beyoncé', releaseYear: 2016, visualAnalysisStatus: 'analyzed' });
    expect(album?.visualFeatures.portraitProb).toBe(0.7);
    expect(album?.dominantPalette[0].hex).toBe('#d05020');
    expect(album?.embedding).toBeUndefined();
    expect(album?.clipEmbedding).toBeUndefined();
    expect(await getCatalogAlbum(999)).toBeNull();
    expect((await getCatalogAlbum(-106))?.artworkSource).toBe('deezer');
  });

  it('expands stored recommendations with explanations', async () => {
    const query = (await getCatalogAlbum(101))!;
    const result = await getRecommendations(query, 3);
    expect(result?.algorithmVersion).toBe('v-test');
    expect(result?.tiers.art_style.map((item) => item.album.itunesCollectionId)).toEqual([102, 103, 104]);
    const first = result!.tiers.art_style[0];
    expect(first).toMatchObject({ finalScore: 0.8, visualScore: 0.8, musicScore: null });
    expect(first.componentScores).toMatchObject({ color: 0.9, clip: 0.6, layout: null });
    expect(first.explanation.length).toBeGreaterThan(0);
    expect(first.paletteComparison?.query).toEqual(['#d05020', '#202020']);
    expect(result?.tiers.balanced).toHaveLength(2);
    expect(result?.tiers.music_relation).toEqual([]);
  });

  it('pages Explore by popularity with a total count', async () => {
    const first = await discoverAlbums({ limit: 4 });
    expect(first.total).toBe(6);
    expect(first.albums.map((album) => album.itunesCollectionId)).toEqual([101, 102, 103, 104]);
    expect(first.nextOffset).toBe(4);
    const last = await discoverAlbums({ limit: 4, offset: 4 });
    expect(last.albums).toHaveLength(2);
    expect(last.nextOffset).toBeNull();
    const past = await discoverAlbums({ limit: 4, offset: 40 });
    expect(past).toEqual({ albums: [], total: 6, nextOffset: null });
  });

  it('combines a lens with colour, decade and attribute filters', async () => {
    const lens = await discoverAlbums({ lens: 'retro-print' });
    expect(lens.albums.map((album) => album.itunesCollectionId)).toEqual([104, 101, 103]);
    expect((await discoverAlbums({ lens: 'retro-print', color: 'red', decade: 2000 })).albums.map((a) => a.itunesCollectionId)).toEqual([101]);
    expect((await discoverAlbums({ color: '#ea580c' })).albums.map((a) => a.itunesCollectionId)).toEqual([101, -106]);
    expect((await discoverAlbums({ filter: 'cool' })).albums.map((a) => a.itunesCollectionId)).toEqual([104]);
    expect((await discoverAlbums({ genre: 'r&b' })).albums.map((a) => a.itunesCollectionId)).toEqual([103]);
    expect((await discoverAlbums({ lens: 'no-such-lens' })).total).toBe(0);
  });

  it('filters by genre family, including OPM', async () => {
    const genre = async (id: string) => (await discoverAlbums({ genre: id })).albums.map((a) => a.itunesCollectionId);
    expect(await genre('opm')).toEqual([-106]);
    expect(await genre('rnb')).toEqual([103]);
    expect(await genre('alternative')).toEqual([101, 102, 104, 105, -106]);
    expect(await genre('metal')).toEqual([]);
  });

  it('has a working query for every genre and tone the page offers', async () => {
    for (const { id } of EXPLORE_GENRES) expect(buildDiscoverQuery({ genre: id }).where, id).not.toBe('');
    for (const { id } of EXPLORE_TONES) expect(buildDiscoverQuery({ filter: id }).where, id).not.toBe('');
    await Promise.all(EXPLORE_TONES.map(({ id }) => discoverAlbums({ filter: id })));
  });

  it('lists every id by popularity and picks a random one', async () => {
    expect(await getCatalogAlbumIds()).toEqual([101, 102, 103, 104, 105, -106]);
    const response = await getRandomRoute();
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(ids).toContain((await response.json()).id);
  });

  it('lists visible lenses with ranked previews', async () => {
    const lenses = await getLenses();
    expect(lenses.map((lens) => lens.id)).toEqual(['retro-print']);
    expect(lenses[0].memberCount).toBe(3);
    expect(lenses[0].previews.map((preview) => preview.itunesCollectionId)).toEqual([104, 101, 103]);
  });

  it('serves featured covers from the catalog', async () => {
    const featured = await getFeaturedAlbums(3);
    expect(featured).toHaveLength(3);
    expect(featured.every((album) => ids.includes(album.itunesCollectionId))).toBe(true);
  });

  it('searches the catalog with exact, scoped and typo-tolerant matches', async () => {
    const titles = async (query: string, scope: 'all' | 'title' | 'artist' = 'all') =>
      (await searchAlbums({ query, scope, limit: 10 })).map((album) => album.title);
    expect(await titles('rainbows radiohead')).toEqual(['In Rainbows']);
    expect(await titles('radiohead')).toEqual(['In Rainbows', 'OK Computer']);
    expect(await titles('beyonce')).toEqual(['Lemonade']);
    expect(await titles('simon and garf')).toEqual(['Bookends']);
    expect(await titles('아이유')).toEqual(['Palette']);
    expect(await titles('radiohed in rainbow')).toContain('In Rainbows');
    expect(await titles('radiohead', 'title')).toEqual([]);
    expect(await titles('ok comp', 'title')).toEqual(['OK Computer']);
    expect(await titles('ben', 'artist')).toEqual(['Limasawa Street']);
    expect(await titles('   ')).toEqual([]);
  });
});

describe('catalog routes', () => {
  it('serves an album for the selected storefront and 404s outside the catalog', async () => {
    const response = await getAlbumRoute(request('/api/albums/101?country=JP'), routeParams('101'));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('s-maxage=86400');
    const { album } = await response.json();
    expect(album).toMatchObject({ title: 'In Rainbows', country: 'JP', storeUrl: 'https://music.apple.com/jp/album/x/101?uo=4' });
    expect(album.perceptualHash).toBeUndefined();
    expect((await getAlbumRoute(request('/api/albums/999'), routeParams('999'))).status).toBe(404);
    expect((await getAlbumRoute(request('/api/albums/12abc'), routeParams('12abc'))).status).toBe(400);
  });

  it('returns recommendation tiers in the shape the album page reads', async () => {
    const response = await getSimilarRoute(request('/api/albums/-106/similar?mode=balanced&limit=2'), routeParams('-106'));
    const body = await response.json();
    expect(body.status).toBe('indexed');
    expect(body.mode).toBe('balanced');
    expect(body.queryAlbum.title).toBe('Limasawa Street');
    expect(body.tiers.art_style).toHaveLength(2);
    expect(body.tiers.balanced).toHaveLength(2);
    expect(body.tiers.art_style[0].album.visualFeatures).toBeUndefined();
    expect(body.tiers.art_style[0].album.dominantPalette).toHaveLength(2);
    expect((await getSimilarRoute(request('/api/albums/999/similar'), routeParams('999'))).status).toBe(404);
  });

  it('accepts the older collection parameter as a lens', async () => {
    const response = await getDiscoverRoute(request('/api/discover?collection=retro-print&limit=2'));
    const body = await response.json();
    expect(body.count).toBe(3);
    expect(body.albums.map((album: { title: string }) => album.title)).toEqual(['Bookends', 'In Rainbows']);
    expect(body.nextOffset).toBe(2);
    expect(body.albums[0].visualFeatures).toBeUndefined();
  });
});

describe('albums outside the catalog', () => {
  const row = (id: number, title: string, artist: string, extra = {}) => ({
    id, title, record_type: 'album', cover_xl: `https://cdn-images.dzcdn.net/images/cover/${id}/1000x1000-000000-80-0-0.jpg`,
    artist: { id: 5, name: artist }, ...extra,
  });
  let cover: Buffer;
  let deezerDown = false;
  let calls: string[] = [];

  beforeAll(async () => {
    cover = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#d05020' } }).jpeg().toBuffer();
  });
  beforeEach(() => {
    deezerDown = false;
    calls = [];
    clearLiveAlbums();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.stubGlobal('fetch', async (input: string) => {
      const url = new URL(input);
      calls.push(url.pathname);
      if (deezerDown) return Response.json({ error: { code: 4, message: 'Quota limit exceeded' } });
      if (url.hostname === 'cdn-images.dzcdn.net') return new Response(new Uint8Array(cover));
      if (url.pathname === '/search/album') {
        return Response.json({ data: [
          row(9001, 'Wall of Eyes', 'Radiohead'),
          row(9001 + 1, 'Wall of Eyes', 'Radiohead'),
          row(9003, 'Radiohead Single', 'Radiohead', { record_type: 'single' }),
          row(9004, 'Tribute to Radiohead', 'Players'),
          row(1101, 'In Rainbows (Disc 1)', 'Radiohead'),
          row(9005, 'OK Computer', 'Radiohead'),
          row(9006, 'Something Else', 'Nobody'),
        ] });
      }
      if (url.pathname === '/album/9001') {
        return Response.json(row(9001, 'Wall of Eyes', 'Radiohead', {
          genres: { data: [{ name: 'Alternative' }] }, release_date: '2010-01-26', nb_tracks: 8, label: 'XL', explicit_lyrics: false,
        }));
      }
      if (url.pathname === '/artist/5/related') return Response.json({ data: [{ name: 'Beyoncé' }] });
      return Response.json({ error: { code: 800, message: 'no data' } });
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('adds what the catalog lacks: no singles, tributes, repeats or known albums', async () => {
    const response = await getSearchRoute(request('/api/search?q=radiohead'));
    const { results } = await response.json();
    expect(results.map((album: { id: string }) => album.id)).toEqual(['101', '102', '-9001']);
    expect(results[2].artworkUrl).toContain('/600x600-');
    expect(response.headers.get('cache-control')).toContain('s-maxage');
  });

  it('still answers from the catalog when Deezer fails, without caching it', async () => {
    deezerDown = true;
    const response = await getSearchRoute(request('/api/search?q=radiohead'));
    const body = await response.json();
    expect(body.results).toHaveLength(2);
    expect(body.complete).toBe(false);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('puts an exact title first and keeps places for new albums', () => {
    const album = (id: number, title: string) => ({ id: String(id), itunesCollectionId: id, title, artistName: 'A', genre: '', releaseYear: 0, artworkUrl: '', artworkSource: '', dominantPalette: [] });
    const catalog = Array.from({ length: 9 }, (_, index) => album(index + 1, `Lux ${index}`));
    const merged = mergeSearchResults(catalog, [album(-1, 'LUX'), album(-2, 'Lux Live')], 'lux', 6);
    expect(merged.map(({ id }) => id)).toEqual(['-1', '1', '2', '3', '4', '-2']);
    // An artist's name is not a title search.
    const band = mergeSearchResults([{ ...album(1, 'Blue'), artistName: 'Lux' }], [album(-1, 'Lux')], 'lux', 6);
    expect(band.map(({ id }) => id)).toEqual(['1', '-1']);
  });

  it('puts Deezer first when the catalog only has look-alikes', () => {
    const album = (id: number, title: string, artistName: string) => ({ id: String(id), itunesCollectionId: id, title, artistName, genre: '', releaseYear: 0, artworkUrl: '', artworkSource: '', dominantPalette: [] });
    const ids = (catalog: ReturnType<typeof album>[], live: ReturnType<typeof album>[], query: string) =>
      mergeSearchResults(catalog, live, query, 6).map(({ id }) => id);
    // A band called Kind Of Blue is among the results too.
    expect(ids([album(1, 'A Different Kind Of Human', 'AURORA')], [album(-1, 'Kind Of Blue', 'Miles Davis'), album(-2, 'In Sight', 'Kind Of Blue')], 'kind of blue'))
      .toEqual(['-1', '-2', '1']);
    // A typo: the catalog's guess is the better answer.
    expect(ids([album(1, 'Master Of Puppets', 'Metallica')], [album(-1, 'Railway Desire', 'Metalican')], 'metalica')).toEqual(['1', '-1']);
  });

  it('opens a live album with its cover analysed, and keeps the vector private', async () => {
    const response = await getAlbumRoute(request('/api/albums/-9001'), routeParams('-9001'));
    const { album } = await response.json();
    expect(album).toMatchObject({ id: '-9001', title: 'Wall of Eyes', releaseYear: 2010, label: 'XL', trackCount: 8 });
    expect(album.dominantPalette.length).toBeGreaterThan(0);
    expect(album.embedding).toBeUndefined();
  });

  it('ranks catalog albums for a live album', async () => {
    const response = await getSimilarRoute(request('/api/albums/-9001/similar'), routeParams('-9001'));
    const { tiers } = await response.json();
    const music = tiers.music_relation.map((item: { album: { id: string } }) => item.album.id);
    expect(music).toEqual(expect.arrayContaining(['101', '102', '103']));
    for (const item of [...tiers.art_style, ...tiers.balanced, ...tiers.music_relation]) expect(item.album.embedding).toBeUndefined();
  });

  it('returns the catalog album for its Deezer id, and 404s for unknown ids', async () => {
    expect((await findAlbum(-1101))?.id).toBe('101');
    expect(calls).toEqual([]);
    expect((await getAlbumRoute(request('/api/albums/-777'), routeParams('-777'))).status).toBe(404);
  });

  it('does not mistake a Deezer failure for a missing album', async () => {
    deezerDown = true;
    expect((await getAlbumRoute(request('/api/albums/-9001'), routeParams('-9001'))).status).toBe(500);
  });

  it('decodes binary halfvec values', async () => {
    const { rows } = await db.query("SELECT encode(halfvec_send('[1,-0.5,0,0.25]'::halfvec), 'base64') AS v");
    expect(decodeHalfvec(String(rows[0].v))).toEqual([1, -0.5, 0, 0.25]);
  });
});
