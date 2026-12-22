// Thin clients for the free, keyless sources the pipeline uses.

import { fetchJson, limiters } from './http.mjs';

const DEEZER = 'https://api.deezer.com';
const ITUNES = 'https://itunes.apple.com';
const MUSICBRAINZ = 'https://musicbrainz.org/ws/2';
const LISTENBRAINZ = 'https://api.listenbrainz.org/1';

// ── Deezer ──────────────────────────────────────────────────────────

function deezerBodyError(body) {
  if (!body?.error) return null;
  const code = Number(body.error.code);
  // 4 = quota exceeded (retry); 700 = service busy (retry); 800 = no data.
  if (code === 4 || code === 700) return { message: `Deezer quota/busy (${code})`, retryable: true };
  return { message: `Deezer error ${code}: ${body.error.message || ''}`, retryable: false };
}

export function deezer(pathAndQuery) {
  return fetchJson(`${DEEZER}${pathAndQuery}`, { limiter: limiters.deezer, bodyError: deezerBodyError });
}

/** Reads a paged Deezer list endpoint up to `max` items. */
export async function deezerList(pathname, max = 100, pageSize = 100) {
  const items = [];
  let index = 0;
  while (items.length < max) {
    const separator = pathname.includes('?') ? '&' : '?';
    const limit = Math.min(pageSize, max - items.length);
    let page;
    try {
      page = await deezer(`${pathname}${separator}index=${index}&limit=${limit}`);
    } catch (error) {
      if (/Deezer error 800/.test(String(error?.message))) break; // no data
      throw error;
    }
    const data = Array.isArray(page?.data) ? page.data : [];
    items.push(...data);
    if (data.length < limit || !page.next) break;
    index += data.length;
  }
  return items.slice(0, max);
}

// After this many Deezer failures in a row a stage stops: a streak like
// that means Deezer is refusing this network (as with the HTTP 403 block of
// Dec 18), and carrying on only piles up thousands of refused requests.
export const MAX_CONSECUTIVE_FAILURES = 20;

/** Counts Deezer failures in a row and throws once `limit` is reached. */
export class FailureStreak {
  constructor(limit = MAX_CONSECUTIVE_FAILURES) {
    this.limit = limit;
    this.count = 0;
  }

  success() {
    this.count = 0;
  }

  failure(error) {
    this.count += 1;
    if (this.count >= this.limit) {
      throw new Error(`${this.count} Deezer requests failed in a row (last: ${error?.message}). `
        + 'Deezer may be refusing this network; rerun the same command to resume once it answers again.');
    }
  }
}

/** True when Deezer answered that the item does not exist, so a retry
 * would get the same answer and the item can be marked done. */
export function isPermanentMiss(error) {
  return error?.status === 404 || /Deezer error 800/.test(String(error?.message));
}

// ── iTunes ──────────────────────────────────────────────────────────

/** Batch UPC lookup. iTunes accepts comma-separated UPCs but omits the UPC
 * from each result, so callers must map results back by title/artist. */
export async function itunesLookupUpcs(upcs, country) {
  const params = new URLSearchParams({ upc: upcs.join(','), country });
  const body = await fetchJson(`${ITUNES}/lookup?${params}`, { limiter: limiters.itunes });
  return (body?.results || []).filter((result) => result.wrapperType === 'collection');
}

export async function itunesSearchAlbum(term, country, limit = 8) {
  const params = new URLSearchParams({ term, country, entity: 'album', limit: String(limit) });
  const body = await fetchJson(`${ITUNES}/search?${params}`, { limiter: limiters.itunes });
  return (body?.results || []).filter((result) => result.wrapperType === 'collection');
}

// ── MusicBrainz ─────────────────────────────────────────────────────

// MusicBrainz search returns at most 500 results per query (offset + limit).
export const MUSICBRAINZ_SEARCH_MAX = 500;

/** Artists from a Lucene query, paged at 100 (MusicBrainz allows 1 req/s).
 * Capped at MUSICBRAINZ_SEARCH_MAX: split the query to read more. */
export async function musicbrainzArtists(query, max = 100) {
  max = Math.min(max, MUSICBRAINZ_SEARCH_MAX);
  const artists = [];
  for (let offset = 0; offset < max; offset += 100) {
    const params = new URLSearchParams({ query, fmt: 'json', limit: String(Math.min(100, max - offset)), offset: String(offset) });
    const body = await fetchJson(`${MUSICBRAINZ}/artist?${params}`, { limiter: limiters.musicbrainz });
    const page = body?.artists || [];
    artists.push(...page);
    if (page.length === 0 || offset + page.length >= Number(body?.count || 0)) break;
  }
  return artists;
}

/** Deezer artist ids MusicBrainz links an artist to. */
export function deezerArtistIds(artist) {
  const ids = (artist?.relations || [])
    .map((relation) => /deezer\.com\/(?:[a-z-]+\/)?artist\/(\d+)/.exec(relation?.url?.resource || '')?.[1])
    .filter(Boolean)
    .map(Number);
  return [...new Set(ids)];
}

/** One page (100) of the artists of a MusicBrainz area, with their links.
 * Browsing, unlike searching, is not cut off after 500 results. */
export async function musicbrainzAreaArtists(areaMbid, offset = 0) {
  const params = new URLSearchParams({ area: areaMbid, inc: 'url-rels', fmt: 'json', limit: '100', offset: String(offset) });
  const body = await fetchJson(`${MUSICBRAINZ}/artist?${params}`, { limiter: limiters.musicbrainz });
  return { artists: body?.artists || [], total: Number(body?.['artist-count'] || 0) };
}

/** Exact MusicBrainz artist for a Deezer artist, via MusicBrainz's URL
 * relationships. Returns null when MusicBrainz has no link to that page. */
export async function musicbrainzArtistForDeezer(deezerArtistId) {
  const params = new URLSearchParams({ resource: `https://www.deezer.com/artist/${deezerArtistId}`, inc: 'artist-rels', fmt: 'json' });
  try {
    const body = await fetchJson(`${MUSICBRAINZ}/url?${params}`, { limiter: limiters.musicbrainz });
    const artists = (body?.relations || []).map((relation) => relation.artist).filter(Boolean);
    return artists.length === 1 ? artists[0] : null; // ambiguous links are not trusted
  } catch (error) {
    if (error?.status === 404) return null;
    throw error;
  }
}

/** Album release groups of an artist (primary type Album), with original
 * release dates and secondary types such as Live or Compilation. Browsed
 * in pages of 100; `max` bounds artists with huge live discographies. */
export async function musicbrainzReleaseGroups(artistMbid, max = 300) {
  const groups = [];
  for (let offset = 0; offset < max; offset += 100) {
    const params = new URLSearchParams({ artist: artistMbid, type: 'album', fmt: 'json', limit: '100', offset: String(offset) });
    let body;
    try {
      body = await fetchJson(`${MUSICBRAINZ}/release-group?${params}`, { limiter: limiters.musicbrainz });
    } catch (error) {
      if (error?.status === 404 || error?.status === 400) break;
      throw error;
    }
    const page = body?.['release-groups'] || [];
    groups.push(...page);
    if (page.length < 100 || groups.length >= Number(body?.['release-group-count'] || 0)) break;
  }
  return groups;
}

// ── ListenBrainz ────────────────────────────────────────────────────

const LB_POPULARITY_BATCH = 200;

/** All-time listen counts for release groups, as a Map mbid → listens.
 * Uses the bulk endpoint, which (unlike the per-artist one) needs no token. */
export async function listenbrainzReleaseGroupListens(mbids) {
  const listens = new Map();
  for (let start = 0; start < mbids.length; start += LB_POPULARITY_BATCH) {
    const batch = mbids.slice(start, start + LB_POPULARITY_BATCH);
    const body = await fetchJson(`${LISTENBRAINZ}/popularity/release-group`, {
      limiter: limiters.listenbrainz,
      init: { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ release_group_mbids: batch }) },
    });
    for (const row of Array.isArray(body) ? body : []) {
      if (row?.release_group_mbid) listens.set(row.release_group_mbid, Number(row.total_listen_count) || 0);
    }
  }
  return listens;
}

/** Sitewide all-time top artists (ListenBrainz computes at most ~1000). */
export async function listenbrainzTopArtists(count = 1000) {
  const artists = [];
  for (let offset = 0; offset < count; offset += 100) {
    const params = new URLSearchParams({ range: 'all_time', count: String(Math.min(100, count - offset)), offset: String(offset) });
    const body = await fetchJson(`${LISTENBRAINZ}/stats/sitewide/artists?${params}`, { limiter: limiters.listenbrainz });
    const page = body?.payload?.artists || [];
    artists.push(...page);
    if (page.length === 0) break;
  }
  return artists;
}
