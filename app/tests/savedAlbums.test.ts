import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const cover = {
  itunesCollectionId: 42,
  title: 'Artwork Study',
  artistName: 'Artist',
  genre: 'Jazz',
  releaseYear: 1972,
  artworkUrl: 'https://example.com/cover.jpg',
  dominantPalette: [{ hex: '#112233' }],
};

describe('saved cover store', () => {
  beforeEach(() => vi.resetModules());
  afterEach(() => vi.unstubAllGlobals());

  it('reads older full-album entries and writes a compact snapshot after a change', async () => {
    let raw: string | null = JSON.stringify([{ ...cover, embedding: Array(512).fill(0.1), visualFeatures: { contrast: 0.8 } }]);
    const handlers = new Map<string, (event: { key: string | null }) => void>();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: () => raw,
        setItem: (_key: string, value: string) => { raw = value; },
        removeItem: () => { raw = null; },
      },
      addEventListener: (name: string, handler: (event: { key: string | null }) => void) => handlers.set(name, handler),
      removeEventListener: (name: string) => handlers.delete(name),
    });
    const store = await import('../src/lib/savedAlbums');
    const updates: number[] = [];
    const unsubscribe = store.subscribeSavedAlbums(() => updates.push(store.getSavedAlbums().length));

    expect(store.getSavedAlbums()).toHaveLength(1);
    expect(store.toggleSavedAlbum({ ...cover, itunesCollectionId: 43 })).toBe(true);
    expect(updates).toEqual([2]);
    expect(JSON.parse(raw!)[0]).not.toHaveProperty('embedding');
    expect(JSON.parse(raw!)[0]).not.toHaveProperty('visualFeatures');

    raw = JSON.stringify([cover]);
    handlers.get('storage')?.({ key: 'articol_saved_albums' });
    expect(store.getSavedAlbums()).toHaveLength(1);
    expect(updates).toEqual([2, 1]);

    expect(store.clearSavedAlbums()).toBe(true);
    expect(store.getSavedAlbums()).toEqual([]);
    expect(updates).toEqual([2, 1, 0]);
    unsubscribe();
    expect(handlers.has('storage')).toBe(false);
  });

  it('fills in what a search result lacked, without moving or adding albums', async () => {
    const bare = { ...cover, itunesCollectionId: -7, genre: '', releaseYear: 0, dominantPalette: [] };
    let raw: string | null = JSON.stringify([bare, cover]);
    vi.stubGlobal('window', {
      localStorage: { getItem: () => raw, setItem: (_key: string, value: string) => { raw = value; } },
      addEventListener: () => undefined, removeEventListener: () => undefined,
    });
    vi.stubGlobal('fetch', async (url: string) => {
      if (url === '/api/albums/-8') throw new Error('offline');
      return Response.json({ album: { ...cover, itunesCollectionId: 99, genre: 'Pop', releaseYear: 2025 } });
    });
    const store = await import('../src/lib/savedAlbums');
    await store.completeSavedAlbum(-7);
    expect(store.getSavedAlbums()).toEqual([{ ...cover, itunesCollectionId: -7, genre: 'Pop', releaseYear: 2025 }, cover]);
    await store.completeSavedAlbum(-8);
    store.updateSavedAlbum({ ...cover, itunesCollectionId: 5 });
    store.updateSavedAlbum({ ...cover, dominantPalette: [] });
    expect(store.getSavedAlbums()).toHaveLength(2);
    expect(store.getSavedAlbums()[1]).toEqual(cover);
  });

  it('ignores malformed entries and keeps one copy of each album', async () => {
    const { parseSavedAlbums } = await import('../src/lib/savedAlbums');
    expect(parseSavedAlbums('broken')).toEqual([]);
    expect(parseSavedAlbums(JSON.stringify([null, { title: 'Missing ID' }, cover, cover]))).toEqual([cover]);
  });
});
