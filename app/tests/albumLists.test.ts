import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const cover = (id: number, title = `Album ${id}`, artistName = 'Artist', releaseYear = 2000) => ({
  itunesCollectionId: id, title, artistName, genre: 'Jazz', releaseYear,
  artworkUrl: `https://example.com/${id}.jpg`, dominantPalette: [{ hex: '#112233' }],
});

let storage: Map<string, string>;

beforeEach(() => {
  vi.resetModules();
  storage = new Map();
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => { storage.set(key, value); },
      removeItem: (key: string) => { storage.delete(key); },
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('saved albums', () => {
  it('keeps Deezer-only albums (negative ids) after a reload', async () => {
    const before = await import('../src/lib/savedAlbums');
    expect(before.toggleSavedAlbum(cover(-106))).toBe(true);
    vi.resetModules();
    const after = await import('../src/lib/savedAlbums');
    expect(after.getSavedAlbums().map((album) => album.itunesCollectionId)).toEqual([-106]);
  });

  it('imports an exported list without duplicating or reordering saved covers', async () => {
    const store = await import('../src/lib/savedAlbums');
    store.toggleSavedAlbum(cover(1));
    const file = store.exportSavedAlbums([cover(2), cover(1), cover(-3)]);
    expect(store.importSavedAlbums(file)).toBe(2);
    expect(store.getSavedAlbums().map((album) => album.itunesCollectionId)).toEqual([1, 2, -3]);
    expect(store.importSavedAlbums(file)).toBe(0);
    expect(store.importSavedAlbums('{"not":"a list"}')).toBeNull();
    expect(store.importSavedAlbums('broken')).toBeNull();
  });

  it('filters ignoring accents and sorts without changing the list', async () => {
    const { arrangeSavedAlbums } = await import('../src/lib/savedAlbums');
    const list = [cover(1, 'Lemonade', 'Beyoncé', 2016), cover(2, 'Kid A', 'Radiohead', 2000), cover(3, 'Amnesiac', 'Radiohead', 2001)];
    const ids = (query: string, sort: 'recent' | 'title' | 'artist' | 'year') =>
      arrangeSavedAlbums(list, query, sort).map((album) => album.itunesCollectionId);
    expect(ids('beyonce', 'recent')).toEqual([1]);
    expect(ids('', 'recent')).toEqual([3, 2, 1]);
    expect(ids('', 'title')).toEqual([3, 2, 1]);
    expect(ids('', 'artist')).toEqual([1, 3, 2]);
    expect(ids('', 'year')).toEqual([1, 3, 2]);
    expect(list.map((album) => album.itunesCollectionId)).toEqual([1, 2, 3]);
  });
});

describe('recently viewed albums', () => {
  it('lists the newest first, once each, up to the limit', async () => {
    const { getRecentAlbums, MAX_RECENT_ALBUMS, recordRecentAlbum } = await import('../src/lib/recentAlbums');
    for (let id = 1; id <= MAX_RECENT_ALBUMS + 2; id += 1) recordRecentAlbum(cover(id));
    recordRecentAlbum(cover(5));
    const ids = getRecentAlbums().map((album) => album.itunesCollectionId);
    expect(ids).toHaveLength(MAX_RECENT_ALBUMS);
    expect(ids.slice(0, 2)).toEqual([5, MAX_RECENT_ALBUMS + 2]);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('palette export', () => {
  it('formats a palette as HEX, CSS and JSON', async () => {
    const { formatPalette } = await import('../src/lib/paletteExport');
    const palette = [{ hex: '#112233' }, { hex: '#ffffff' }];
    expect(formatPalette(palette, 'hex')).toBe('#112233, #ffffff');
    expect(formatPalette(palette, 'css')).toBe(':root {\n  --cover-1: #112233;\n  --cover-2: #ffffff;\n}');
    expect(JSON.parse(formatPalette(palette, 'json'))).toEqual(['#112233', '#ffffff']);
  });
});
