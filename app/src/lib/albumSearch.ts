import { findSearchCandidates, MAX_SEARCH_RESULTS } from './db';
import type { AlbumSummary, SearchScope } from './types';

/** Rows fetched from the database before the scope check narrows them. */
const CANDIDATE_LIMIT = 200;

export interface AlbumSearchRequest {
  query: string;
  scope: SearchScope;
  limit: number;
}

/**
 * Folds accents, case and punctuation so typed queries match stored titles.
 * Must stay identical to `searchText` in `pipeline/stages/load.mjs`, which
 * writes the indexed `search_text` column (a test pins the two together).
 */
export function normalizeSearchText(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    // Recompose: NFKD splits Hangul syllables into jamo.
    .normalize('NFC')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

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
