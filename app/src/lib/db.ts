import type {
  Album,
  AlbumSummary,
  CatalogLens,
  ComponentScores,
  RecommendationTiers,
  SearchMode,
  SimilarityResult,
} from './types';
import { BoundedTtlCache, InflightRequests } from './boundedCache';
import { findExploreColor } from './exploreColors';
import { findExploreGenre } from './exploreFilters';
import { generateMatchExplanation } from './visualEngine';

/**
 * Read-only access to the fixed catalog in Postgres (the `catalog` schema that
 * `pipeline/stages/load.mjs` swaps in). Runtime code never writes: the catalog
 * changes only when the pipeline reloads it.
 *
 * Connection: `CATALOG_DATABASE_URL`, the Neon connection string of the
 * read-only role (never the owner role the loader uses). For local work it can
 * be `pglite:<data dir>`, a PGlite copy made by `--stages=load --db=pglite`.
 *
 * Every query lists its columns: the 512-d vectors are large. `clip_embedding`
 * is never read at runtime, `descriptor` only by `findLiveCandidates`.
 */

export type CatalogRow = Record<string, unknown>;
export type CatalogQuery = (text: string, params?: unknown[]) => Promise<CatalogRow[]>;

export class CatalogUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CatalogUnavailableError';
  }
}

export const MODES: SearchMode[] = ['art_style', 'balanced', 'music_relation'];
export const MAX_RECOMMENDATIONS = 18;
export const MAX_PAGE_SIZE = 96;
export const MAX_SEARCH_RESULTS = 50;
const LENS_PREVIEW_COUNT = 4;
const FEATURED_POOL_SIZE = 500;

/** Columns for one album page or recommendation card: everything but vectors. */
const ALBUM_COLUMNS = [
  'id', 'deezer_id', 'itunes_artist_id', 'release_group_mbid', 'upc', 'title', 'artist_name',
  'genre', 'label', 'release_date', 'release_year', 'country', 'track_count', 'explicitness',
  'store_url', 'artwork_url', 'artwork_source', 'dominant_palette', 'visual_features',
  'perceptual_hash', 'feature_version',
].map((column) => `a.${column}`).join(', ');

/** Columns for list cards (Explore, search, featured). */
const SUMMARY_COLUMNS = [
  'id', 'title', 'artist_name', 'genre', 'release_year', 'artwork_url', 'artwork_source', 'dominant_palette',
].map((column) => `a.${column}`).join(', ');

// ---------------------------------------------------------------- connection

let queryOverride: CatalogQuery | null = null;
let defaultQuery: Promise<CatalogQuery> | null = null;

/** Replaces the database connection (tests, local tools). Pass null to restore. */
export function setCatalogQuery(query: CatalogQuery | null): void {
  queryOverride = query;
  clearCatalogCaches();
}

type LocalPglite = { query: (text: string, params?: unknown[]) => Promise<{ rows: CatalogRow[] }> };
const localPglite = globalThis as typeof globalThis & { __articolPglite?: Map<string, Promise<LocalPglite>> };

/** Opens a local PGlite copy of the catalog. Development only: kept on
 * globalThis so hot reloads reuse one instance per data directory. */
async function openLocalPglite(dataDir: string): Promise<CatalogQuery> {
  if (process.env.NODE_ENV === 'production') {
    throw new CatalogUnavailableError('CATALOG_DATABASE_URL=pglite: is for local development only.');
  }
  const instances = (localPglite.__articolPglite ??= new Map());
  let instance = instances.get(dataDir);
  if (!instance) {
    instance = (async () => {
      // Not bundled: PGlite is a dev dependency, resolved from node_modules at runtime.
      const { PGlite } = await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ '@electric-sql/pglite');
      const { vector } = await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ '@electric-sql/pglite-pgvector');
      const { pg_trgm } = await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ '@electric-sql/pglite/contrib/pg_trgm');
      return PGlite.create(dataDir, { extensions: { vector, pg_trgm } }) as Promise<LocalPglite>;
    })();
    instances.set(dataDir, instance);
  }
  const db = await instance;
  return async (text, params = []) => (await db.query(text, params)).rows;
}

async function connect(): Promise<CatalogQuery> {
  const url = process.env.CATALOG_DATABASE_URL?.trim();
  if (!url) {
    throw new CatalogUnavailableError('CATALOG_DATABASE_URL is not set: add the read-only Neon connection string.');
  }
  if (url.startsWith('pglite:')) return openLocalPglite(url.slice('pglite:'.length));
  const { neon } = await import('@neondatabase/serverless');
  const sql = neon(url);
  return (text, params = []) => sql.query(text, params) as Promise<CatalogRow[]>;
}

async function query(text: string, params: unknown[] = []): Promise<CatalogRow[]> {
  if (queryOverride) return queryOverride(text, params);
  if (!defaultQuery) {
    defaultQuery = connect();
    // A failed connection is retried on the next request, not cached.
    defaultQuery.catch(() => { defaultQuery = null; });
  }
  return (await defaultQuery)(text, params);
}

// -------------------------------------------------------------------- caches

// The catalog only changes on a reload (which ends with a deploy), so these
// short process-local caches never serve a mix of catalogs for long.
const albumCache = new BoundedTtlCache<Album | null>({ maxEntries: 1024, ttlMs: 1000 * 60 * 10 });
const albumRequests = new InflightRequests<Album | null>();
const lensCache = new BoundedTtlCache<CatalogLens[]>({ maxEntries: 1, ttlMs: 1000 * 60 * 10 });
const lensRequests = new InflightRequests<CatalogLens[]>();

export function clearCatalogCaches(): void {
  albumCache.clear();
  lensCache.clear();
}

// ------------------------------------------------------------------- mapping

const text = (value: unknown): string => (value == null ? '' : String(value));
const optionalText = (value: unknown): string | undefined => (value == null || value === '' ? undefined : String(value));
const optionalNumber = (value: unknown): number | undefined => {
  if (value == null) return undefined;
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
};
const json = <T>(value: unknown, fallback: T): T => {
  if (value == null) return fallback;
  if (typeof value !== 'string') return value as T;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
};

function albumId(row: CatalogRow): number {
  // Neon returns BIGINT as a string, PGlite as a number.
  const id = Number(row.id);
  if (!Number.isSafeInteger(id)) throw new Error(`Catalog row has an invalid id: ${String(row.id)}`);
  return id;
}

export function mapAlbumSummary(row: CatalogRow): AlbumSummary {
  const id = albumId(row);
  return {
    id: String(id),
    itunesCollectionId: id,
    title: text(row.title),
    artistName: text(row.artist_name),
    genre: text(row.genre),
    releaseYear: optionalNumber(row.release_year) ?? 0,
    artworkUrl: text(row.artwork_url),
    artworkSource: text(row.artwork_source),
    dominantPalette: json(row.dominant_palette, []),
  };
}

export function mapCatalogAlbum(row: CatalogRow): Album {
  const summary = mapAlbumSummary(row);
  const version = optionalText(row.feature_version);
  return {
    ...summary,
    itunesArtistId: optionalNumber(row.itunes_artist_id),
    musicbrainzReleaseGroupId: optionalText(row.release_group_mbid),
    upc: optionalText(row.upc),
    normalizedTitle: summary.title.toLowerCase().trim(),
    normalizedArtistName: summary.artistName.toLowerCase().trim(),
    label: optionalText(row.label),
    releaseDate: text(row.release_date),
    country: text(row.country),
    trackCount: optionalNumber(row.track_count) ?? 0,
    explicitness: optionalText(row.explicitness),
    storeUrl: optionalText(row.store_url),
    visualFeatures: json(row.visual_features, {} as Album['visualFeatures']),
    perceptualHash: optionalText(row.perceptual_hash),
    embeddingVersion: version,
    featureExtractionVersion: version,
    // Every catalog album passed the pipeline's real-pixel analysis.
    visualAnalysisStatus: 'analyzed',
  };
}

// -------------------------------------------------------------------- albums

/** One album by catalog id, or null when the id is not in the catalog. */
export async function getCatalogAlbum(id: number): Promise<Album | null> {
  if (!Number.isSafeInteger(id)) return null;
  const key = String(id);
  const cached = albumCache.get(key);
  if (cached !== undefined) return cached;
  return albumRequests.run(key, async () => {
    const rows = await query(`SELECT ${ALBUM_COLUMNS} FROM catalog.albums a WHERE a.id = $1`, [id]);
    const album = rows[0] ? mapCatalogAlbum(rows[0]) : null;
    albumCache.set(key, album);
    return album;
  });
}

/** The catalog album with this Deezer id, whatever its public id. */
export async function getCatalogAlbumByDeezerId(deezerId: number): Promise<Album | null> {
  const rows = await query(`SELECT ${ALBUM_COLUMNS} FROM catalog.albums a WHERE a.deezer_id = $1`, [deezerId]);
  return rows[0] ? mapCatalogAlbum(rows[0]) : null;
}

/** Which of these Deezer ids the catalog already holds. */
export async function findCatalogDeezerIds(deezerIds: number[]): Promise<Set<number>> {
  if (!deezerIds.length) return new Set();
  const rows = await query('SELECT a.deezer_id FROM catalog.albums a WHERE a.deezer_id = ANY($1::bigint[])', [deezerIds]);
  return new Set(rows.map((row) => Number(row.deezer_id)));
}

/** Albums by catalog id; ids not in the catalog are left out. */
export async function getCatalogAlbums(ids: number[]): Promise<Map<number, Album>> {
  const unique = [...new Set(ids.filter(Number.isSafeInteger))];
  const albums = new Map<number, Album>();
  const missing: number[] = [];
  for (const id of unique) {
    const cached = albumCache.get(String(id));
    if (cached) albums.set(id, cached);
    else missing.push(id);
  }
  if (missing.length) {
    const rows = await query(`SELECT ${ALBUM_COLUMNS} FROM catalog.albums a WHERE a.id = ANY($1::bigint[])`, [missing]);
    for (const row of rows) {
      const album = mapCatalogAlbum(row);
      albums.set(album.itunesCollectionId, album);
      albumCache.set(album.id, album);
    }
  }
  return albums;
}

// ----------------------------------------------------------- recommendations

/** One stored recommendation, as `pipeline/stages/rank.mjs` compacts it. */
interface StoredRecommendation {
  id: number;
  s: number | null;
  c: number | null;
  v: number | null;
  vc: number | null;
  m: number | null;
  mc: number | null;
  k?: Partial<ComponentScores>;
}

const EMPTY_COMPONENTS: ComponentScores = {
  embedding: null, color: null, layout: null, typography: null, complexity: null, medium: null,
};
const score = (value: unknown): number => (Number.isFinite(Number(value)) && value !== null ? Number(value) : 0);
const nullableScore = (value: unknown): number | null =>
  value == null || !Number.isFinite(Number(value)) ? null : Number(value);

export function expandRecommendation(query: Album, album: Album, stored: StoredRecommendation, mode: SearchMode): SimilarityResult {
  const visualScore = nullableScore(stored.v);
  const musicScore = nullableScore(stored.m);
  const explanation = generateMatchExplanation(query, album, visualScore ?? 0, musicScore ?? 0, mode);
  const queryPalette = query.dominantPalette.map((color) => color.hex);
  const candidatePalette = album.dominantPalette.map((color) => color.hex);
  return {
    album,
    finalScore: score(stored.s),
    finalConfidence: score(stored.c),
    visualScore,
    visualConfidence: score(stored.vc),
    musicScore,
    musicConfidence: score(stored.mc),
    componentScores: { ...EMPTY_COMPONENTS, ...(stored.k || {}) },
    matchReasons: explanation.reasons,
    explanation: explanation.explanation,
    sharedAttributes: explanation.sharedAttrs,
    paletteComparison: queryPalette.length && candidatePalette.length
      ? { query: queryPalette, candidate: candidatePalette }
      : undefined,
  };
}

export interface CatalogRecommendations {
  tiers: RecommendationTiers;
  algorithmVersion: string;
}

/**
 * The precomputed recommendation tiers of a catalog album: one row read, then
 * one read for the (at most 3 × limit) recommended albums. Explanations are
 * rebuilt from the stored features. Null when the album has no row.
 */
export async function getRecommendations(queryAlbum: Album, limit: number = MAX_RECOMMENDATIONS): Promise<CatalogRecommendations | null> {
  const bounded = Math.max(1, Math.min(Math.floor(limit) || MAX_RECOMMENDATIONS, MAX_RECOMMENDATIONS));
  const rows = await query(
    'SELECT art_style, balanced, music_relation, algorithm_version FROM catalog.album_recommendations WHERE album_id = $1',
    [queryAlbum.itunesCollectionId],
  );
  if (!rows[0]) return null;

  const stored = Object.fromEntries(MODES.map((mode) => [
    mode,
    json<StoredRecommendation[]>(rows[0][mode], [])
      .filter((item) => item && Number.isSafeInteger(Number(item.id)))
      .slice(0, bounded),
  ])) as Record<SearchMode, StoredRecommendation[]>;

  const albums = await getCatalogAlbums(MODES.flatMap((mode) => stored[mode].map((item) => Number(item.id))));
  const tiers = Object.fromEntries(MODES.map((mode) => [
    mode,
    stored[mode].flatMap((item) => {
      const album = albums.get(Number(item.id));
      return album ? [expandRecommendation(queryAlbum, album, item, mode)] : [];
    }),
  ])) as RecommendationTiers;

  return { tiers, algorithmVersion: text(rows[0].algorithm_version) };
}

// ---------------------------------------------------- albums outside the catalog

/** Popular covers of the same colours that are compared by descriptor.
 * Comparing all 15,000 takes the smallest Neon compute seconds. */
const LIVE_COLOR_POOL = 2500;
const LIVE_VISUAL_CANDIDATES = 120;
const LIVE_ARTIST_CANDIDATES = 90;
const LIVE_GENRE_CANDIDATES = 40;

export interface LiveCandidateRequest {
  descriptor: number[];
  colorFamilies: string[];
  artistName: string;
  relatedArtists: string[];
  genre: string;
  releaseYear: number;
}

/** Decodes pgvector's binary `halfvec` (a 4-byte header, then big-endian
 * 16-bit floats): a fifth of the size of its text form. */
export function decodeHalfvec(base64: string): number[] {
  const bytes = Buffer.from(base64, 'base64');
  const values: number[] = [];
  for (let offset = 4; offset + 1 < bytes.length; offset += 2) {
    const bits = bytes.readUInt16BE(offset);
    const sign = bits & 0x8000 ? -1 : 1;
    const exponent = (bits >> 10) & 0x1f;
    const fraction = bits & 0x3ff;
    values.push(sign * (exponent ? 2 ** (exponent - 15) * (1 + fraction / 1024) : 2 ** -14 * (fraction / 1024)));
  }
  return values;
}

/**
 * Catalog albums worth ranking against an album outside it: the nearest
 * covers of the same colours (with their descriptor), albums by the same and
 * related artists and, when those are few, popular albums of the same genre and
 * years. One query.
 */
export async function findLiveCandidates(request: LiveCandidateRequest): Promise<Album[]> {
  const artists = [request.artistName, ...request.relatedArtists].map((name) => name.toLowerCase().trim());
  const genres = request.genre.split(/[^\p{L}\p{N}&]+/u).filter((word) => word.length > 2).map((word) => `%${escapeLike(word)}%`);
  const rows = await query(
    `WITH pool AS MATERIALIZED (
       SELECT a.id, a.descriptor FROM catalog.albums a
        WHERE (a.color_families && $2::text[] OR (cardinality($2::text[]) = 0 AND a.color_families = '{}'))
          AND lower(a.artist_name) <> $3
        ORDER BY a.popularity DESC LIMIT ${LIVE_COLOR_POOL}
     ), near AS MATERIALIZED (
       SELECT id FROM pool ORDER BY descriptor <=> $1::halfvec LIMIT ${LIVE_VISUAL_CANDIDATES}
     ), kin AS (
       SELECT id FROM (
         SELECT a.id, a.popularity, row_number() OVER (PARTITION BY lower(a.artist_name) ORDER BY a.popularity DESC) AS n
           FROM catalog.albums a WHERE lower(a.artist_name) = ANY($4::text[])
       ) ranked WHERE n <= 3 ORDER BY n, popularity DESC LIMIT ${LIVE_ARTIST_CANDIDATES}
     ), peers AS (
       SELECT a.id FROM catalog.albums a
        WHERE a.genre ILIKE ANY($5::text[]) AND a.release_year BETWEEN $6::int - 5 AND $6::int + 5
        ORDER BY a.popularity DESC LIMIT greatest(0, ${LIVE_GENRE_CANDIDATES} - (SELECT count(*) FROM kin))
     )
     SELECT ${ALBUM_COLUMNS},
            CASE WHEN near.id IS NOT NULL THEN encode(halfvec_send(a.descriptor), 'base64') END AS descriptor
       FROM (SELECT id FROM near UNION SELECT id FROM kin UNION SELECT id FROM peers) wanted
       JOIN catalog.albums a ON a.id = wanted.id
       LEFT JOIN near ON near.id = a.id`,
    [`[${request.descriptor.join(',')}]`, request.colorFamilies, artists[0], artists, genres, request.releaseYear],
  );
  return rows.map((row) => ({
    ...mapCatalogAlbum(row),
    embedding: row.descriptor ? decodeHalfvec(String(row.descriptor)) : undefined,
  }));
}

// ------------------------------------------------------------------- explore

/** Explore's attribute tags, as fixed SQL conditions on `visual_features`. */
const VISUAL_FILTERS: Record<string, string> = {
  minimal: "(a.visual_features->>'minimalismScore')::float8 > 0.6",
  portrait: "(a.visual_features->>'portraitProb')::float8 > 0.5",
  illustrated: "(a.visual_features->>'illustrationProb')::float8 > 0.5",
  abstract: "(a.visual_features->>'abstractProb')::float8 > 0.5",
  monochrome: "(a.visual_features->>'monochromeScore')::float8 > 0.5",
  warm: "(a.visual_features->>'warmCool')::float8 > 0.2",
  cool: "(a.visual_features->>'warmCool')::float8 < -0.2",
  dark: "(a.visual_features->>'luminance')::float8 < 0.25",
  light: "(a.visual_features->>'luminance')::float8 > 0.65",
};

export interface DiscoverFilters {
  /** Lens id from `catalog.lenses`. An unknown id matches nothing. */
  lens?: string | null;
  /** Explore colour: a swatch id ('red') or its hex ('#dc2626'). */
  color?: string | null;
  /** First year of a decade, e.g. 1970. */
  decade?: number | null;
  /** A genre family id from `EXPLORE_GENRES` ('opm', 'hip-hop'), or part of a genre name. */
  genre?: string | null;
  /** Attribute tag: a key of `VISUAL_FILTERS`. */
  filter?: string | null;
  limit?: number;
  offset?: number;
}

export interface DiscoverPage {
  albums: AlbumSummary[];
  total: number;
  nextOffset: number | null;
}

/** Maps a swatch id or hex to its `color_families` id; null when unknown. */
export function exploreColorId(value: string | null | undefined): string | null {
  return findExploreColor(value)?.id ?? null;
}

const escapeLike = (value: string): string => value.replace(/[\\%_]/g, (character) => `\\${character}`);

/** Builds the Explore query. Every user value is a bound parameter. */
export function buildDiscoverQuery(filters: DiscoverFilters): { where: string; join: string; order: string; params: unknown[]; limit: number; offset: number } {
  const params: unknown[] = [];
  const conditions: string[] = [];
  const bind = (value: unknown) => {
    params.push(value);
    return `$${params.length}`;
  };

  let join = '';
  let order = 'a.popularity DESC, a.id';
  const lens = (filters.lens || '').trim();
  if (lens) {
    join = `JOIN catalog.album_lenses l ON l.album_id = a.id AND l.lens_id = ${bind(lens)}`;
    order = 'l.rank, a.id';
  }

  const color = exploreColorId(filters.color);
  if (color) conditions.push(`a.color_families @> ARRAY[${bind(color)}]::text[]`);

  const decade = Number(filters.decade);
  if (filters.decade != null && Number.isInteger(decade) && decade >= 1900 && decade <= 2100) {
    conditions.push(`a.release_year >= ${bind(decade)} AND a.release_year < ${bind(decade + 10)}`);
  }

  const genre = (filters.genre || '').trim().slice(0, 60);
  const family = findExploreGenre(genre);
  if (family?.id === 'opm') conditions.push('a.is_opm');
  else if (family) conditions.push(`a.genre ILIKE ANY(${bind(family.patterns)}::text[])`);
  else if (genre) conditions.push(`a.genre ILIKE ${bind(`%${escapeLike(genre)}%`)}`);

  const visual = VISUAL_FILTERS[(filters.filter || '').trim().toLowerCase()];
  if (visual) conditions.push(visual);

  const limit = Math.max(1, Math.min(Math.floor(Number(filters.limit)) || 48, MAX_PAGE_SIZE));
  const offset = Math.max(0, Math.floor(Number(filters.offset)) || 0);
  return { where: conditions.length ? `WHERE ${conditions.join(' AND ')}` : '', join, order, params, limit, offset };
}

/** One Explore page: a single indexed query with its total count. */
export async function discoverAlbums(filters: DiscoverFilters): Promise<DiscoverPage> {
  const built = buildDiscoverQuery(filters);
  const from = `FROM catalog.albums a ${built.join} ${built.where}`;
  const pageParams = [...built.params, built.limit, built.offset];
  const rows = await query(
    `SELECT ${SUMMARY_COLUMNS}, count(*) OVER () AS total ${from} ORDER BY ${built.order} LIMIT $${pageParams.length - 1} OFFSET $${pageParams.length}`,
    pageParams,
  );

  let total = rows.length ? Number(rows[0].total) : 0;
  if (!rows.length && built.offset > 0) {
    // Past the last page the window count is unavailable; count separately.
    total = Number((await query(`SELECT count(*) AS total ${from}`, built.params))[0]?.total ?? 0);
  }
  const albums = rows.map(mapAlbumSummary);
  const end = built.offset + albums.length;
  return { albums, total, nextOffset: albums.length && end < total ? end : null };
}

/** Random covers from the most popular part of the catalog. */
export async function getFeaturedAlbums(count: number = 6): Promise<AlbumSummary[]> {
  const bounded = Math.max(1, Math.min(Math.floor(count) || 6, 24));
  const rows = await query(
    `SELECT * FROM (SELECT ${SUMMARY_COLUMNS} FROM catalog.albums a ORDER BY a.popularity DESC LIMIT $1) top ORDER BY random() LIMIT $2`,
    [FEATURED_POOL_SIZE, bounded],
  );
  return rows.map(mapAlbumSummary);
}

/** The id of one catalog album picked at random, or null for an empty catalog. */
export async function getRandomAlbumId(): Promise<number | null> {
  const rows = await query('SELECT a.id FROM catalog.albums a ORDER BY random() LIMIT 1');
  return rows[0] ? albumId(rows[0]) : null;
}

/** Every catalog id, most popular first (sitemap). */
export async function getCatalogAlbumIds(): Promise<number[]> {
  return (await query('SELECT a.id FROM catalog.albums a ORDER BY a.popularity DESC, a.id')).map(albumId);
}

/** Visible lenses in display order, each with its member count and first covers. */
export async function getLenses(): Promise<CatalogLens[]> {
  const cached = lensCache.get('lenses');
  if (cached) return cached;
  return lensRequests.run('lenses', async () => {
    const rows = await query(
      `SELECT l.id, l.title, l.member_count,
         (SELECT coalesce(json_agg(json_build_object(
              'id', a.id, 'title', a.title, 'artistName', a.artist_name, 'artworkUrl', a.artwork_url) ORDER BY m.rank), '[]'::json)
            FROM catalog.album_lenses m JOIN catalog.albums a ON a.id = m.album_id
           WHERE m.lens_id = l.id AND m.rank <= $1) AS previews
       FROM catalog.lenses l WHERE l.visible ORDER BY l.position`,
      [LENS_PREVIEW_COUNT],
    );
    const lenses = rows.map((row) => ({
      id: text(row.id),
      title: text(row.title),
      memberCount: Number(row.member_count) || 0,
      previews: json<CatalogRow[]>(row.previews, []).map((preview) => ({
        itunesCollectionId: albumId(preview),
        title: text(preview.title),
        artistName: text(preview.artistName),
        artworkUrl: text(preview.artworkUrl),
      })),
    }));
    lensCache.set('lenses', lenses);
    return lenses;
  });
}

// -------------------------------------------------------------------- search

/**
 * Search candidates for a normalised query (see `normalizeSearchText`): rows
 * containing every query token come first, then trigram (typo-tolerant)
 * matches, each ordered by word similarity and popularity.
 */
export async function findSearchCandidates(normalizedQuery: string, limit: number): Promise<AlbumSummary[]> {
  const tokens = normalizedQuery.split(' ').filter(Boolean);
  if (!tokens.length) return [];
  const patterns = tokens.map((token) => `%${escapeLike(token)}%`);
  const rows = await query(
    `SELECT ${SUMMARY_COLUMNS}
       FROM catalog.albums a
      WHERE a.search_text LIKE ALL ($2::text[]) OR $1 <% a.search_text
      ORDER BY (a.search_text LIKE ALL ($2::text[])) DESC, word_similarity($1, a.search_text) DESC, a.popularity DESC, a.id
      LIMIT $3`,
    [normalizedQuery, patterns, Math.max(1, Math.min(Math.floor(limit) || 50, 200))],
  );
  return rows.map(mapAlbumSummary);
}
