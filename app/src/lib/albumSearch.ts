import { withoutCoverVersions } from './coverVersions';
import { findCatalogDeezerIds, findSearchCandidates, MAX_SEARCH_RESULTS } from './db';
import { searchDeezerAlbums } from './deezer';
import { normalizeSearchText } from './searchText';
import type { AlbumSummary, SearchScope } from './types';

/** Rows fetched from the database before the scope check narrows them. */
const CANDIDATE_LIMIT = 200;

export interface AlbumSearchRequest {
  query: string;
  scope: SearchScope;
  limit: number;
}

export { normalizeSearchText };

function tokenize(value: string): string[] {
  return normalizeSearchText(value).split(' ').filter(Boolean);
}

/**
 * Match complete query phrases in order. Only the final query token may be a
 * prefix, which keeps type-ahead useful without accepting a query token
 * wherever it happens to occur in a field.
 */
function matchesTokenSequence(field: string, query: string): boolean {
  const fieldTokens = tokenize(field);
  const queryTokens = tokenize(query);
  if (!fieldTokens.length || !queryTokens.length || queryTokens.length > fieldTokens.length) {
    return false;
  }

  return fieldTokens.some((_, startIndex) =>
    queryTokens.every((queryToken, offset) => {
      const fieldToken = fieldTokens[startIndex + offset];
      if (!fieldToken) return false;
      if (offset < queryTokens.length - 1) return fieldToken === queryToken;
      return fieldToken === queryToken || fieldToken.startsWith(queryToken);
    }),
  );
}

type SearchableAlbum = Pick<AlbumSummary, 'title' | 'artistName'>;

export function matchesSearchScope(album: SearchableAlbum, query: string, scope: SearchScope): boolean {
  if (scope === 'all') return matchesAllQueryTokens(album, query);
  return matchesTokenSequence(scope === 'title' ? album.title : album.artistName, query);
}

/** Every query token starts a word of the artist or title, in any order. */
function matchesAllQueryTokens(album: SearchableAlbum, query: string): boolean {
  const fieldTokens = tokenize(`${album.artistName} ${album.title}`);
  return tokenize(query).every((queryToken) =>
    fieldTokens.some((fieldToken) => fieldToken === queryToken || fieldToken.startsWith(queryToken)),
  );
}

/**
 * Searches the fixed catalog. Scoped searches (title or artist) only return
 * exact token matches. An unscoped search prefers albums matching every
 * token and falls back to typo-tolerant trigram matches when none do.
 */
export async function searchAlbums(request: AlbumSearchRequest): Promise<AlbumSummary[]> {
  const query = normalizeSearchText(request.query.slice(0, 200));
  if (!query) return [];
  const limit = Math.max(1, Math.min(Number.isFinite(request.limit) ? Math.floor(request.limit) : MAX_SEARCH_RESULTS, MAX_SEARCH_RESULTS));

  const candidates = await findSearchCandidates(query, CANDIDATE_LIMIT);
  const exact = candidates.filter((album) => matchesSearchScope(album, query, request.scope));
  if (request.scope === 'all' && exact.length === 0) return candidates.slice(0, limit);
  return exact.slice(0, limit);
}

const releaseKey = (album: SearchableAlbum): string => `${normalizeSearchText(album.artistName)}|${normalizeSearchText(album.title)}`;

/** Results of both sources: albums titled exactly as typed (unless that is an
 * artist's name), then the catalog, then Deezer, which always keeps a third of
 * the places. Deezer goes first when it has what was typed and the catalog only
 * has look-alikes. */
export function mergeSearchResults(catalog: AlbumSummary[], live: AlbumSummary[], query: string, limit: number): AlbumSummary[] {
  const seen = new Set(catalog.map(releaseKey));
  const added = live.filter((album) => {
    const key = releaseKey(album);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const wanted = normalizeSearchText(query);
  // The whole name has to match: "metalica" is a typo, though Deezer has a "Metalican".
  const isNamed = (album: AlbumSummary) => [album.artistName, album.title, album.title.replace(/\([^)]*\)/g, ' ')]
    .some((name) => normalizeSearchText(name) === wanted);
  const liveFirst = added.some(isNamed) && !catalog.some((album) => matchesSearchScope(album, query, 'all'));
  const liveShown = liveFirst
    ? Math.min(added.length, limit)
    : Math.min(added.length, Math.max(Math.ceil(limit / 3), limit - catalog.length));
  const fromCatalog = catalog.slice(0, limit - liveShown);
  const fromLive = added.slice(0, liveShown);
  const merged = liveFirst ? [...fromLive, ...fromCatalog] : [...fromCatalog, ...fromLive];
  // "radiohead" asks for the band, not for a stranger's album of that name.
  if (merged.some((album) => normalizeSearchText(album.artistName) === wanted)) return merged;
  const isExactTitle = (album: AlbumSummary) => normalizeSearchText(album.title) === wanted;
  return [...merged.filter(isExactTitle), ...merged.filter((album) => !isExactTitle(album))];
}

/**
 * Catalog search plus Deezer's. Deezer failing or being slow only leaves its
 * albums out; `complete` is then false, so the answer is not cached.
 */
export async function searchAllAlbums(request: AlbumSearchRequest): Promise<{ results: AlbumSummary[]; complete: boolean }> {
  const query = request.query.trim().slice(0, 200);
  // One letter matches everything; wait for more before asking Deezer.
  const askDeezer = normalizeSearchText(query).length >= 2;
  let complete = true;
  const [catalog, found] = await Promise.all([
    searchAlbums(request),
    askDeezer
      ? searchDeezerAlbums(query).catch((error) => {
        console.warn('Deezer search failed:', error);
        complete = false;
        return [];
      })
      : [],
  ]);
  let live = found;
  // Deezer forgives typos, so keep its other matches when nothing fits exactly.
  const exact = found.filter((album) => matchesSearchScope(album, query, request.scope));
  if (exact.length || request.scope !== 'all' || catalog.some((album) => matchesSearchScope(album, query, 'all'))) live = exact;
  // Before the catalog's own albums go: they are the originals of many covers.
  live = withoutCoverVersions(live, catalog, query);
  const known = await findCatalogDeezerIds(live.map((album) => -album.itunesCollectionId));
  live = live.filter((album) => !known.has(-album.itunesCollectionId));
  return { results: mergeSearchResults(catalog, live, query, request.limit), complete };
}
