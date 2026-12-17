// Stage 8 — load the finished catalog into Postgres (Neon).
//
// Builds every table in a fresh schema (`catalog_next`), verifies it, then
// swaps it in with one transaction: `catalog` → `catalog_previous`,
// `catalog_next` → `catalog`. Pages read `catalog.*`, so they see either the
// old catalog or the new one, never a half-loaded one. The previous copy is
// dropped afterwards (pass --keep-previous to keep it for a rollback).
//
//   --db=neon     (default) owner connection string from NEON_OWNER_DATABASE_URL,
//                 read from the environment or app/.env.local. Never deployed.
//   --db=pglite   local rehearsal in <work dir>/pglite (Postgres in WebAssembly).
//   --reader-role=<name>  role granted read-only access (default: NEON_READER_ROLE
//                 or articol_reader); skipped with a warning if it does not exist.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createJiti } from 'jiti';
import { toAppAlbum } from '../lib/albumRecord.mjs';
import { decodeDescriptor } from './features.mjs';
import { CLIP_MODEL_ID, readLensConfig } from './clip.mjs';
import { finalCatalog } from './report.mjs';

const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SRC_LIB = path.join(APP_DIR, 'src/lib');
export const LIVE_SCHEMA = 'catalog';
const BATCH_SIZE = 250;
const MODES = ['art_style', 'balanced', 'music_relation'];

function log(message) {
  console.log(`[load] ${message}`);
}

/** Lower-case search key that keeps every script's letters (Hangul, kana…),
 * folds accents and joins artist and title. Matched with pg_trgm. */
export function searchText(artistName, title) {
  return `${artistName} ${title}`
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    // Recompose: NFKD splits Hangul syllables into jamo, which typed queries never match.
    .normalize('NFC')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** pgvector text literal with 5 significant digits (halfvec keeps ~3). */
export function vectorLiteral(values) {
  return `[${Array.from(values, (value) => Number(value.toPrecision(5))).join(',')}]`;
}

const ALBUM_COLUMNS = [
  ['id', 'BIGINT PRIMARY KEY', 'bigint'],
  ['deezer_id', 'BIGINT NOT NULL UNIQUE', 'bigint'],
  ['itunes_artist_id', 'BIGINT', 'bigint'],
  ['release_group_mbid', 'TEXT', 'text'],
  ['upc', 'TEXT', 'text'],
  ['title', 'TEXT NOT NULL', 'text'],
  ['artist_name', 'TEXT NOT NULL', 'text'],
  ['search_text', 'TEXT NOT NULL', 'text'],
  ['genre', 'TEXT', 'text'],
  ['label', 'TEXT', 'text'],
  ['release_date', 'TEXT', 'text'],
  ['release_year', 'INT', 'int'],
  ['country', 'TEXT', 'text'],
  ['is_opm', 'BOOLEAN NOT NULL', 'boolean'],
  ['track_count', 'INT', 'int'],
  ['explicitness', 'TEXT', 'text'],
  ['store_url', 'TEXT', 'text'],
  ['artwork_url', 'TEXT NOT NULL', 'text'],
  ['artwork_source', 'TEXT NOT NULL', 'text'],
  ['popularity', 'REAL NOT NULL', 'real'],
  ['dominant_palette', 'JSONB NOT NULL', 'jsonb'],
  ['visual_features', 'JSONB NOT NULL', 'jsonb'],
  ['perceptual_hash', 'TEXT', 'text'],
  ['color_families', 'TEXT[] NOT NULL', 'text[]'],
  ['feature_version', 'TEXT NOT NULL', 'text'],
  // Kept for future runtime similarity; pages never select these.
  ['descriptor', 'HALFVEC(512) NOT NULL', 'text', '::halfvec(512)'],
  ['clip_embedding', 'HALFVEC(512) NOT NULL', 'text', '::halfvec(512)'],
];

/** DDL for one catalog schema. Indexes are created after the bulk insert. */
export function schemaSql(schema) {
  return `
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE SCHEMA ${schema};

CREATE TABLE ${schema}.albums (
  ${ALBUM_COLUMNS.map(([name, type]) => `${name} ${type}`).join(',\n  ')}
);

-- One row per Explore lens; hidden when it has too few members.
CREATE TABLE ${schema}.lenses (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  position INT NOT NULL,
  member_count INT NOT NULL,
  visible BOOLEAN NOT NULL
);

CREATE TABLE ${schema}.album_lenses (
  lens_id TEXT NOT NULL REFERENCES ${schema}.lenses ON DELETE CASCADE,
  album_id BIGINT NOT NULL REFERENCES ${schema}.albums ON DELETE CASCADE,
  score REAL NOT NULL,
  rank INT NOT NULL,
  PRIMARY KEY (lens_id, album_id)
);

-- Precomputed recommendations: compact results, best first, ≤ 18 per mode:
-- {id, s: final score, c: confidence, v/vc: visual score/confidence,
--  m/mc: music score/confidence, k: component scores}.
CREATE TABLE ${schema}.album_recommendations (
  album_id BIGINT PRIMARY KEY REFERENCES ${schema}.albums ON DELETE CASCADE,
  art_style JSONB NOT NULL,
  balanced JSONB NOT NULL,
  music_relation JSONB NOT NULL,
  algorithm_version TEXT NOT NULL
);

-- Load metadata (versions, counts, load time) for cache keys and diagnostics.
CREATE TABLE ${schema}.catalog_info (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;
}

function indexSql(schema) {
  return `
CREATE INDEX albums_color_families_idx ON ${schema}.albums USING gin (color_families);
CREATE INDEX albums_search_text_idx ON ${schema}.albums USING gin (search_text gin_trgm_ops);
CREATE INDEX albums_release_year_idx ON ${schema}.albums (release_year);
CREATE INDEX albums_popularity_idx ON ${schema}.albums (popularity DESC);
CREATE INDEX album_lenses_rank_idx ON ${schema}.album_lenses (lens_id, rank);
CREATE INDEX album_lenses_album_idx ON ${schema}.album_lenses (album_id);
`;
}

/** Everything the loader writes, built from the staging store. */
export async function buildCatalogRecords(store, plan, lensConfig = readLensConfig()) {
  const jiti = createJiti(import.meta.url);
  const { VERIFIED_VISUAL_ANALYSIS_VERSION: version } = await jiti.import(path.join(SRC_LIB, 'visualValidation.ts'));

  const featureRows = new Map(store.all('SELECT * FROM features WHERE reliable = 1').map((row) => [row.deezer_id, row]));
  const clipRows = new Map(store.all('SELECT deezer_id, embedding FROM clip_images WHERE model = ?', CLIP_MODEL_ID)
    .map((row) => [row.deezer_id, row.embedding]));
  const recommendationRows = new Map(store.all('SELECT deezer_id, album_id, version, tiers FROM recommendations')
    .map((row) => [row.deezer_id, row]));

  const catalog = finalCatalog(store, plan).all;
  const skipped = { noFeatures: 0, noClip: 0, noRecommendations: 0 };
  const albums = [];
  for (const row of catalog) {
    const feature = featureRows.get(row.deezer_id);
    if (!feature) { skipped.noFeatures += 1; continue; }
    if (!clipRows.has(row.deezer_id)) { skipped.noClip += 1; continue; }
    if (!recommendationRows.has(row.deezer_id)) { skipped.noRecommendations += 1; continue; }
    const album = toAppAlbum({ ...row, ...feature, deezer_id: row.deezer_id }, decodeDescriptor(feature.descriptor), version);
    albums.push({
      id: album.itunesCollectionId,
      deezer_id: row.deezer_id,
      itunes_artist_id: album.itunesArtistId ?? null,
      release_group_mbid: album.musicbrainzReleaseGroupId ?? null,
      upc: album.upc ?? null,
      title: album.title,
      artist_name: album.artistName,
      search_text: searchText(album.artistName, album.title),
      genre: album.genre || null,
      label: album.label ?? null,
      release_date: album.releaseDate || null,
      release_year: album.releaseYear || null,
      country: album.country || null,
      is_opm: row.is_opm === 1,
      track_count: album.trackCount || null,
      explicitness: album.explicitness ?? null,
      store_url: album.storeUrl ?? null,
      artwork_url: album.artworkUrl,
      artwork_source: album.artworkSource,
      popularity: row.score,
      dominant_palette: album.dominantPalette,
      visual_features: album.visualFeatures,
      perceptual_hash: album.perceptualHash ?? null,
      color_families: String(feature.color_families || '').split(',').filter(Boolean),
      feature_version: version,
      descriptor: vectorLiteral(album.embedding),
      clip_embedding: vectorLiteral(decodeDescriptor(clipRows.get(row.deezer_id))),
    });
  }

  const idByDeezer = new Map(albums.map((album) => [album.deezer_id, album.id]));
  const albumIds = new Set(albums.map((album) => album.id));

  const recommendations = [];
  const versions = new Set();
  let dangling = 0;
  for (const album of albums) {
    const row = recommendationRows.get(album.deezer_id);
    const tiers = JSON.parse(row.tiers);
    versions.add(row.version);
    const record = { album_id: album.id, algorithm_version: row.version };
    for (const mode of MODES) {
      const items = tiers[mode] || [];
      record[mode] = items.filter((item) => albumIds.has(item.id));
      dangling += items.length - record[mode].length;
    }
    recommendations.push(record);
  }

  const lensMembers = store.all(
    'SELECT lens_id, deezer_id, score FROM lens_scores WHERE member = 1 ORDER BY lens_id, score DESC',
  );
  const albumLenses = [];
  const counts = new Map();
  for (const member of lensMembers) {
    const albumId = idByDeezer.get(member.deezer_id);
    if (albumId === undefined) continue;
    const rank = (counts.get(member.lens_id) || 0) + 1;
    counts.set(member.lens_id, rank);
    albumLenses.push({ lens_id: member.lens_id, album_id: albumId, score: member.score, rank });
  }
  const minimum = lensConfig.minMembersToShow ?? 24;
  const lenses = lensConfig.lenses.map((lens, position) => {
    const memberCount = counts.get(lens.id) || 0;
    return { id: lens.id, title: lens.title, position, member_count: memberCount, visible: memberCount >= minimum };
  });
  const lensIds = new Set(lenses.map((lens) => lens.id));
  const unknownLens = albumLenses.filter((row) => !lensIds.has(row.lens_id));
  if (unknownLens.length) {
    throw new Error(`lens_scores has members of lenses not in lenses.json (${[...new Set(unknownLens.map((row) => row.lens_id))].join(', ')}): rerun the lenses stage.`);
  }

  const info = {
    loaded_at: new Date().toISOString(),
    album_count: String(albums.length),
    global_count: String(albums.filter((album) => !album.is_opm).length),
    opm_count: String(albums.filter((album) => album.is_opm).length),
    algorithm_version: [...versions].join(','),
    feature_version: version,
    clip_model: CLIP_MODEL_ID,
    pipeline_target: String(plan.target),
  };
  return { albums, lenses, albumLenses, recommendations, info, skipped, dangling };
}

/** Checks a record set before anything is written. Throws on problems that
 * would load a broken catalog; returns warnings for the rest. */
export function validateRecords(records) {
  const problems = [];
  const warnings = [];
  if (!records.albums.length) problems.push('no albums to load');
  const ids = new Set();
  for (const album of records.albums) {
    if (ids.has(album.id)) problems.push(`duplicate album id ${album.id}`);
    ids.add(album.id);
  }
  if (records.recommendations.length !== records.albums.length) {
    problems.push(`${records.recommendations.length} recommendation rows for ${records.albums.length} albums`);
  }
  const versions = new Set(records.recommendations.map((row) => row.algorithm_version));
  if (versions.size > 1) problems.push(`mixed recommendation versions: ${[...versions].join(', ')} (rerun rank)`);
  const skipped = Object.entries(records.skipped || {}).filter(([, count]) => count > 0);
  if (skipped.length) warnings.push(`skipped albums: ${skipped.map(([reason, count]) => `${count} ${reason}`).join(', ')}`);
  if (records.dangling) warnings.push(`${records.dangling} recommendations pointed outside the catalog and were dropped`);
  const hidden = records.lenses.filter((lens) => !lens.visible);
  if (hidden.length) warnings.push(`hidden lenses (too few members): ${hidden.map((lens) => `${lens.id} ${lens.member_count}`).join(', ')}`);
  if (problems.length) throw new Error(`Catalog failed validation:\n  - ${problems.join('\n  - ')}`);
  return warnings;
}

async function insertRows(db, table, columns, rows) {
  // One JSON parameter per batch; Postgres expands it with jsonb_to_recordset.
  const names = columns.map(([name]) => name);
  const select = columns.map(([name, , , cast = '']) => `r.${name}${cast}`).join(', ');
  const types = columns.map(([name, , type]) => `${name} ${type}`).join(', ');
  const sql = `INSERT INTO ${table} (${names.join(', ')}) SELECT ${select} FROM jsonb_to_recordset($1::jsonb) AS r(${types})`;
  for (let start = 0; start < rows.length; start += BATCH_SIZE) {
    await db.query(sql, [JSON.stringify(rows.slice(start, start + BATCH_SIZE))]);
  }
}

const LENS_COLUMNS = [['id', '', 'text'], ['title', '', 'text'], ['position', '', 'int'], ['member_count', '', 'int'], ['visible', '', 'boolean']];
const ALBUM_LENS_COLUMNS = [['lens_id', '', 'text'], ['album_id', '', 'bigint'], ['score', '', 'real'], ['rank', '', 'int']];
const RECOMMENDATION_COLUMNS = [['album_id', '', 'bigint'], ['art_style', '', 'jsonb'], ['balanced', '', 'jsonb'], ['music_relation', '', 'jsonb'], ['algorithm_version', '', 'text']];
const INFO_COLUMNS = [['key', '', 'text'], ['value', '', 'text']];

async function schemaExists(db, schema) {
  const result = await db.query('SELECT 1 FROM pg_namespace WHERE nspname = $1', [schema]);
  return result.rows.length > 0;
}

/**
 * Writes `records` into `<schema>_next`, verifies the counts and swaps it in.
 * `db` needs `query(text, params?)` returning `{ rows }` and `exec(text)` for
 * multi-statement SQL (pg.Client and PGlite both fit through `wrapClient`).
 * @param {{ query: Function, exec: Function }} db
 * @param {any} records
 * @param {{ schema?: string, readerRole?: string | null, keepPrevious?: boolean, logger?: (message: string) => void }} [options]
 */
export async function loadCatalog(db, records, { schema = LIVE_SCHEMA, readerRole = null, keepPrevious = false, logger = log } = {}) {
  const next = `${schema}_next`;
  const previous = `${schema}_previous`;
  if (readerRole && !/^[a-z_][a-z0-9_]*$/.test(readerRole)) throw new Error(`Invalid reader role name: ${readerRole}`);

  logger(`Building ${next}…`);
  await db.exec(`DROP SCHEMA IF EXISTS ${next} CASCADE;`);
  await db.exec(schemaSql(next));
  await insertRows(db, `${next}.albums`, ALBUM_COLUMNS, records.albums);
  await insertRows(db, `${next}.lenses`, LENS_COLUMNS, records.lenses);
  await insertRows(db, `${next}.album_lenses`, ALBUM_LENS_COLUMNS, records.albumLenses);
  await insertRows(db, `${next}.album_recommendations`, RECOMMENDATION_COLUMNS, records.recommendations);
  await insertRows(db, `${next}.catalog_info`, INFO_COLUMNS, Object.entries(records.info).map(([key, value]) => ({ key, value })));
  await db.exec(indexSql(next));
  await db.exec(`ANALYZE ${next}.albums; ANALYZE ${next}.album_lenses; ANALYZE ${next}.album_recommendations;`);

  const expected = {
    albums: records.albums.length,
    lenses: records.lenses.length,
    album_lenses: records.albumLenses.length,
    album_recommendations: records.recommendations.length,
  };
  for (const [table, count] of Object.entries(expected)) {
    const result = await db.query(`SELECT count(*)::int AS n FROM ${next}.${table}`);
    if (result.rows[0].n !== count) throw new Error(`${next}.${table} has ${result.rows[0].n} rows, expected ${count}; live catalog untouched.`);
  }

  let grantRole = null;
  if (readerRole) {
    const role = await db.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [readerRole]);
    if (role.rows.length) grantRole = readerRole;
    else logger(`Warning: role ${readerRole} does not exist; no read-only grant made. Create it in the Neon console and reload.`);
  }

  logger(`Swapping ${next} in as ${schema}…`);
  const hadLive = await schemaExists(db, schema);
  await db.exec(`BEGIN;
DROP SCHEMA IF EXISTS ${previous} CASCADE;
${hadLive ? `ALTER SCHEMA ${schema} RENAME TO ${previous};` : ''}
ALTER SCHEMA ${next} RENAME TO ${schema};
${grantRole ? `GRANT USAGE ON SCHEMA ${schema} TO ${grantRole};
GRANT SELECT ON ALL TABLES IN SCHEMA ${schema} TO ${grantRole};` : ''}
COMMIT;`);
  if (hadLive && !keepPrevious) await db.exec(`DROP SCHEMA IF EXISTS ${previous} CASCADE;`);

  const sizes = await db.query(
    `SELECT c.relname AS table, pg_total_relation_size(c.oid)::bigint AS bytes
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = $1 AND c.relkind = 'r' ORDER BY 2 DESC`,
    [schema],
  );
  return { granted: grantRole, sizes: sizes.rows.map((row) => ({ table: row.table, bytes: Number(row.bytes) })) };
}

/** Adapts pg.Client or PGlite to the `{ query, exec, close }` the loader uses. */
export function wrapClient(client, kind) {
  return {
    query: (text, params) => client.query(text, params),
    exec: (text) => (kind === 'pglite' ? client.exec(text) : client.query(text)),
    close: () => (kind === 'pglite' ? client.close() : client.end()),
  };
}

export async function openPglite(dataDir) {
  const { PGlite } = await import('@electric-sql/pglite');
  const { vector } = await import('@electric-sql/pglite-pgvector');
  const { pg_trgm } = await import('@electric-sql/pglite/contrib/pg_trgm');
  const client = await PGlite.create(dataDir, { extensions: { vector, pg_trgm } });
  return wrapClient(client, 'pglite');
}

function ownerConnectionString() {
  if (!process.env.NEON_OWNER_DATABASE_URL) {
    const envFile = path.join(APP_DIR, '.env.local');
    if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
  }
  const url = process.env.NEON_OWNER_DATABASE_URL;
  if (!url) {
    throw new Error('NEON_OWNER_DATABASE_URL is not set. Add the Neon owner connection string to app/.env.local (never commit or deploy it), or use --db=pglite for a local rehearsal.');
  }
  return url;
}

async function openNeon() {
  const { default: pg } = await import('pg');
  const client = new pg.Client({ connectionString: ownerConnectionString() });
  await client.connect();
  return wrapClient(client, 'pg');
}

function megabytes(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export async function load(store, plan) {
  const records = await buildCatalogRecords(store, plan);
  const warnings = validateRecords(records);
  for (const warning of warnings) log(`Warning: ${warning}`);
  log(`${records.albums.length} albums (${records.info.global_count} global + ${records.info.opm_count} OPM), `
    + `${records.lenses.filter((lens) => lens.visible).length}/${records.lenses.length} visible lenses, `
    + `${records.albumLenses.length} lens memberships, recommendations ${records.info.algorithm_version}.`);

  const target = plan.loadTarget || 'neon';
  const db = target === 'pglite' ? await openPglite(path.join(plan.workDir, 'pglite')) : await openNeon();
  try {
    const started = Date.now();
    const result = await loadCatalog(db, records, {
      readerRole: plan.readerRole || process.env.NEON_READER_ROLE || 'articol_reader',
      keepPrevious: plan.keepPrevious,
    });
    const total = result.sizes.reduce((sum, row) => sum + row.bytes, 0);
    log(`Loaded into ${target} in ${Math.round((Date.now() - started) / 1000)} s. `
      + `Sizes: ${result.sizes.map((row) => `${row.table} ${megabytes(row.bytes)}`).join(', ')}; total ${megabytes(total)}.`);
    if (result.granted) log(`Read-only access granted to ${result.granted}.`);
  } finally {
    await db.close();
  }
}
