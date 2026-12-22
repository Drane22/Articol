// Local staging store (SQLite via node:sqlite). Every stage reads and
// writes here, so a run can stop at any point and resume where it left off.
// Nothing in this file talks to the production database.

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { normalizeText } from './normalize.mjs';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS artists (
  deezer_id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  norm_name TEXT NOT NULL,
  nb_fan INTEGER,
  lb_listens INTEGER,
  is_opm INTEGER NOT NULL DEFAULT 0,
  opm_playlist_hits INTEGER NOT NULL DEFAULT 0,
  seed_source TEXT,
  expanded INTEGER NOT NULL DEFAULT 0,
  albums_fetched INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_artists_fans ON artists(nb_fan DESC);

CREATE TABLE IF NOT EXISTS albums (
  deezer_id INTEGER PRIMARY KEY,
  artist_deezer_id INTEGER NOT NULL,
  artist_name TEXT NOT NULL,
  title TEXT NOT NULL,
  base_title TEXT NOT NULL,
  fans INTEGER NOT NULL DEFAULT 0,
  release_date TEXT,
  record_type TEXT,
  genre_id INTEGER,
  explicit INTEGER NOT NULL DEFAULT 0,
  cover_xl TEXT,
  is_opm INTEGER NOT NULL DEFAULT 0,
  score REAL,
  selected INTEGER NOT NULL DEFAULT 0,
  detail_fetched INTEGER NOT NULL DEFAULT 0,
  upc TEXT,
  label TEXT,
  genre_name TEXT,
  nb_tracks INTEGER,
  resolve_status TEXT,             -- itunes_upc | itunes_search | deezer_only | duplicate
  itunes_collection_id INTEGER,
  itunes_json TEXT,
  artwork_url TEXT,
  artwork_path TEXT,
  artwork_sha256 TEXT,
  artwork_status TEXT              -- ok | failed
);
CREATE INDEX IF NOT EXISTS idx_albums_selected ON albums(selected, is_opm, score DESC);
CREATE INDEX IF NOT EXISTS idx_albums_artist ON albums(artist_deezer_id);
CREATE INDEX IF NOT EXISTS idx_albums_itunes ON albums(itunes_collection_id);

-- ListenBrainz release groups per artist (popularity + original dates).
CREATE TABLE IF NOT EXISTS lb_release_groups (
  artist_mbid TEXT NOT NULL,
  release_group_mbid TEXT NOT NULL,
  name TEXT NOT NULL,
  base_name TEXT NOT NULL,
  first_release_date TEXT,
  type TEXT,
  listens INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (artist_mbid, release_group_mbid)
);
CREATE INDEX IF NOT EXISTS idx_lb_groups_mbid ON lb_release_groups(release_group_mbid);

-- Stage 5: visual features from the app's own extractor, per cover file.
CREATE TABLE IF NOT EXISTS features (
  deezer_id INTEGER PRIMARY KEY,
  artwork_sha256 TEXT NOT NULL,     -- re-extract when the cover file changes
  version TEXT NOT NULL,            -- extractor version (VERIFIED_VISUAL_ANALYSIS_VERSION)
  palette TEXT,                     -- JSON DominantColor[]
  visual_features TEXT,             -- JSON VisualFeatures
  descriptor BLOB,                  -- Float32 x 512, L2-normalised
  perceptual_hash TEXT,
  color_families TEXT NOT NULL DEFAULT '', -- comma list of EXPLORE_COLORS ids
  reliable INTEGER NOT NULL DEFAULT 0,     -- passes isReliableVisualAnalysis
  error TEXT
);

-- Stage 6: CLIP vectors (written by pipeline/clip/embed.py), float32 x 512, L2-normalised.
CREATE TABLE IF NOT EXISTS clip_images (
  deezer_id INTEGER NOT NULL,
  artwork_sha256 TEXT NOT NULL,
  model TEXT NOT NULL,
  embedding BLOB NOT NULL,
  PRIMARY KEY (deezer_id, model)
);
CREATE TABLE IF NOT EXISTS clip_texts (
  prompt TEXT NOT NULL,
  model TEXT NOT NULL,
  embedding BLOB NOT NULL,
  PRIMARY KEY (prompt, model)
);

-- Stage 6b: lens scores for the current catalog (rebuilt on every run).
CREATE TABLE IF NOT EXISTS lens_scores (
  lens_id TEXT NOT NULL,
  deezer_id INTEGER NOT NULL,
  score REAL NOT NULL,              -- mean(pos) - mean(neg)
  z REAL NOT NULL,                  -- standard deviations above the lens mean
  member INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (lens_id, deezer_id)
);

-- Stage 7: Deezer related artists (music similarity) and ranked results.
CREATE TABLE IF NOT EXISTS artist_related (
  artist_deezer_id INTEGER NOT NULL,
  related_deezer_id INTEGER NOT NULL,
  rank INTEGER NOT NULL,
  PRIMARY KEY (artist_deezer_id, related_deezer_id)
);
CREATE TABLE IF NOT EXISTS artist_related_fetched (artist_deezer_id INTEGER PRIMARY KEY);
CREATE TABLE IF NOT EXISTS recommendations (
  deezer_id INTEGER PRIMARY KEY,
  album_id INTEGER NOT NULL,        -- catalogAlbumId: iTunes id, or -deezer_id
  version TEXT NOT NULL,
  tiers TEXT NOT NULL               -- JSON {art_style|balanced|music_relation: compact results}
);
`;

// Columns added after the first schema version; applied idempotently so an
// existing staging database keeps its progress.
const ADDED_COLUMNS = {
  artists: {
    mbid: 'TEXT',
    mb_country: 'TEXT',
    mb_area: 'TEXT',
    mb_source: 'TEXT',
    enriched: 'INTEGER NOT NULL DEFAULT 0',
  },
  albums: {
    lb_listens: 'INTEGER',
    original_date: 'TEXT',
    release_group_mbid: 'TEXT',
  },
  lb_release_groups: {
    secondary_types: "TEXT NOT NULL DEFAULT ''", // comma list from MusicBrainz, e.g. "Live,Compilation"
  },
};

function applyAddedColumns(db) {
  for (const [table, columns] of Object.entries(ADDED_COLUMNS)) {
    const existing = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((column) => column.name));
    for (const [name, type] of Object.entries(columns)) {
      if (!existing.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
    }
  }
}

export function openStore(workDir) {
  fs.mkdirSync(workDir, { recursive: true });
  const db = new DatabaseSync(path.join(workDir, 'catalog.sqlite'));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
  db.exec(SCHEMA);
  applyAddedColumns(db);
  return new Store(db);
}

export class Store {
  constructor(db) {
    this.db = db;
    this.statements = new Map();
  }

  prepare(sql) {
    let statement = this.statements.get(sql);
    if (!statement) {
      statement = this.db.prepare(sql);
      this.statements.set(sql, statement);
    }
    return statement;
  }

  all(sql, ...params) { return this.prepare(sql).all(...params); }
  get(sql, ...params) { return this.prepare(sql).get(...params); }
  run(sql, ...params) { return this.prepare(sql).run(...params); }

  transaction(fn) {
    this.db.exec('BEGIN');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  getMeta(key, fallback = null) {
    const row = this.get('SELECT value FROM meta WHERE key = ?', key);
    return row ? JSON.parse(row.value) : fallback;
  }

  setMeta(key, value) {
    this.run(
      'INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      key,
      JSON.stringify(value),
    );
  }

  /** Inserts or enriches an artist without discarding known facts. */
  upsertArtist({ id, name, nbFan = null, lbListens = null, isOpm = false, seedSource = null }) {
    this.run(
      `INSERT INTO artists(deezer_id, name, norm_name, nb_fan, lb_listens, is_opm, seed_source)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(deezer_id) DO UPDATE SET
         nb_fan = COALESCE(excluded.nb_fan, artists.nb_fan),
         lb_listens = COALESCE(excluded.lb_listens, artists.lb_listens),
         is_opm = MAX(artists.is_opm, excluded.is_opm),
         seed_source = COALESCE(artists.seed_source, excluded.seed_source)`,
      id,
      name,
      normalizeText(name),
      nbFan,
      lbListens,
      isOpm ? 1 : 0,
      seedSource,
    );
  }

  close() {
    this.db.close();
  }
}
