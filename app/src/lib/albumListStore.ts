import type { Album } from './types';

/** The compact album snapshot kept in localStorage (saved and recent lists). */
export type StoredAlbum = Pick<
  Album,
  'itunesCollectionId' | 'title' | 'artistName' | 'genre' | 'releaseYear' | 'artworkUrl'
> & { dominantPalette: Array<{ hex: string }> };

const EMPTY: StoredAlbum[] = [];

export function toStoredAlbum(album: StoredAlbum): StoredAlbum {
  return {
    itunesCollectionId: album.itunesCollectionId,
    title: album.title,
    artistName: album.artistName,
    genre: album.genre,
    releaseYear: album.releaseYear,
    artworkUrl: album.artworkUrl,
    dominantPalette: (album.dominantPalette || []).slice(0, 5).map(({ hex }) => ({ hex })),
  };
}

/** Reads a stored (or imported) list. Malformed entries are dropped. */
export function parseStoredAlbums(raw: string | null): StoredAlbum[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const albums = new Map<number, StoredAlbum>();
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const album = item as Record<string, unknown>;
      const id = Number(album.itunesCollectionId);
      // Negative ids are Deezer-only albums; only 0 is never a catalog id.
      if (!Number.isSafeInteger(id) || id === 0 || typeof album.title !== 'string' ||
        typeof album.artistName !== 'string' || typeof album.artworkUrl !== 'string') continue;
      const palette = Array.isArray(album.dominantPalette)
        ? album.dominantPalette.flatMap((color: unknown) => {
            if (!color || typeof color !== 'object') return [];
            const hex = (color as { hex?: unknown }).hex;
            return typeof hex === 'string' && /^#[0-9a-f]{6}$/i.test(hex) ? [{ hex }] : [];
          })
        : [];
      albums.set(id, {
        itunesCollectionId: id,
        title: album.title,
        artistName: album.artistName,
        genre: typeof album.genre === 'string' ? album.genre : 'Music',
        releaseYear: Number.isFinite(Number(album.releaseYear)) ? Number(album.releaseYear) : 0,
        artworkUrl: album.artworkUrl,
        dominantPalette: palette.slice(0, 5),
      });
    }
    return Array.from(albums.values());
  } catch {
    return [];
  }
}

export interface AlbumListStore {
  subscribe: (listener: () => void) => () => void;
  get: () => StoredAlbum[];
  getServer: () => StoredAlbum[];
  /** Writes the list; false when the browser refuses to store it. */
  set: (albums: StoredAlbum[]) => boolean;
  clear: () => boolean;
}

/** A localStorage album list for `useSyncExternalStore`, kept in step across tabs. */
export function createAlbumListStore(storageKey: string): AlbumListStore {
  const listeners = new Set<() => void>();
  let snapshot: StoredAlbum[] = EMPTY;
  let initialized = false;
  let listeningToStorage = false;

  const read = (): StoredAlbum[] => {
    try {
      return parseStoredAlbums(window.localStorage.getItem(storageKey));
    } catch {
      return [];
    }
  };
  const ensureLoaded = () => {
    if (initialized || typeof window === 'undefined') return;
    snapshot = read();
    initialized = true;
  };
  const publish = (next: StoredAlbum[]) => {
    snapshot = next;
    listeners.forEach((listener) => listener());
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key === storageKey || event.key === null) publish(read());
  };

  return {
    subscribe(listener) {
      ensureLoaded();
      if (listeners.size === 0) {
        const latest = read();
        if (JSON.stringify(latest) !== JSON.stringify(snapshot)) snapshot = latest;
      }
      listeners.add(listener);
      if (!listeningToStorage) {
        window.addEventListener('storage', onStorage);
        listeningToStorage = true;
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0 && listeningToStorage) {
          window.removeEventListener('storage', onStorage);
          listeningToStorage = false;
        }
      };
    },
    get() {
      ensureLoaded();
      return snapshot;
    },
    getServer: () => EMPTY,
    set(albums) {
      ensureLoaded();
      try {
        window.localStorage.setItem(storageKey, JSON.stringify(albums));
        publish(albums);
        return true;
      } catch {
        return false;
      }
    },
    clear() {
      ensureLoaded();
      try {
        window.localStorage.removeItem(storageKey);
        publish(EMPTY);
        return true;
      } catch {
        return false;
      }
    },
  };
}
