import type { AlbumSummary } from './types';

/**
 * Deezer's public API (no key), for albums outside the fixed catalog. Deezer
 * allows 50 requests per 5 seconds per address, so callers cache its answers.
 * An album from here has the negative Deezer id, like Deezer-only catalog rows.
 */

const API = 'https://api.deezer.com';
const DEEZER_NO_DATA = 800;
const DAY_SECONDS = 86_400;
const SEARCH_TIMEOUT_MS = 2500;
const ALBUM_TIMEOUT_MS = 6000;

/** Singles are left out: the site is about albums. */
const RECORD_TYPES = new Set(['album', 'ep']);
const FILLER = /\b(karaoke|tribute|made famous|in the style of|originally performed)\b/i;

interface DeezerAlbumRow {
  id: number;
  title: string;
  cover_xl?: string | null;
  record_type?: string;
  nb_tracks?: number;
  artist?: { id: number; name: string };
}

interface DeezerAlbumDetail extends DeezerAlbumRow {
  upc?: string;
  label?: string;
  release_date?: string;
  explicit_lyrics?: boolean;
  genres?: { data?: Array<{ name: string }> };
}

export interface LiveAlbumDetail extends AlbumSummary {
  deezerId: number;
  deezerArtistId?: number;
  upc?: string;
  label?: string;
  trackCount: number;
  releaseDate: string;
  explicitness?: string;
}

/** The parsed answer, or null when Deezer has no such record. */
async function deezer<T>(path: string, timeoutMs: number, init: RequestInit = {}): Promise<T | null> {
  const response = await fetch(`${API}${path}`, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`Deezer answered HTTP ${response.status}`);
  const body = await response.json();
  // Deezer reports errors, rate limiting included, with HTTP 200.
  if (body?.error) {
    if (body.error.code === DEEZER_NO_DATA) return null;
    throw new Error(`Deezer error ${body.error.code}: ${body.error.message}`);
  }
  return body as T;
}

function toSummary(row: DeezerAlbumRow): AlbumSummary {
  return {
    id: String(-row.id),
    itunesCollectionId: -row.id,
    title: row.title,
    artistName: row.artist?.name ?? '',
    genre: '',
    releaseYear: 0,
    // The size the catalog stores; the page asks for others as it needs them.
    artworkUrl: (row.cover_xl ?? '').replace('/1000x1000-', '/600x600-'),
    artworkSource: 'deezer',
    dominantPalette: [],
  };
}

/** Albums and EPs matching a typed query, in Deezer's order. */
export async function searchDeezerAlbums(query: string): Promise<Array<AlbumSummary & { trackCount?: number }>> {
  const params = new URLSearchParams({ q: query, limit: '50' });
  const body = await deezer<{ data?: DeezerAlbumRow[] }>(`/search/album?${params}`, SEARCH_TIMEOUT_MS);
  return (body?.data ?? [])
    .filter((row) => row.id > 0 && row.artist?.name && row.cover_xl
      && RECORD_TYPES.has(row.record_type ?? '')
      && !FILLER.test(`${row.title} ${row.artist.name}`))
    .map((row) => ({ ...toSummary(row), trackCount: row.nb_tracks }));
}

/** One album's details, or null when Deezer does not have it. */
export async function getDeezerAlbum(deezerId: number): Promise<LiveAlbumDetail | null> {
  const row = await deezer<DeezerAlbumDetail>(`/album/${deezerId}`, ALBUM_TIMEOUT_MS, { next: { revalidate: DAY_SECONDS } });
  if (!row?.id || !row.artist?.name || !row.cover_xl) return null;
  const year = Number(row.release_date?.slice(0, 4));
  return {
    // Deezer can answer with the current id of a replaced album: keep the asked one.
    ...toSummary({ ...row, id: deezerId }),
    deezerId,
    deezerArtistId: row.artist.id,
    genre: row.genres?.data?.[0]?.name ?? '',
    releaseYear: year > 1900 ? year : 0,
    releaseDate: year > 1900 ? row.release_date! : '',
    upc: row.upc || undefined,
    label: row.label || undefined,
    trackCount: row.nb_tracks ?? 0,
    explicitness: row.explicit_lyrics ? 'explicit' : 'notExplicit',
  };
}

/** Names of the artists Deezer relates to this one, closest first. */
export async function getRelatedArtistNames(deezerArtistId: number): Promise<string[]> {
  const body = await deezer<{ data?: Array<{ name: string }> }>(
    `/artist/${deezerArtistId}/related?limit=50`, SEARCH_TIMEOUT_MS, { next: { revalidate: DAY_SECONDS } });
  return (body?.data ?? []).map((artist) => artist.name).filter(Boolean);
}
