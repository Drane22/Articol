import { describe, expect, it } from 'vitest';
import { loadCatalog, openPglite, searchText, validateRecords, vectorLiteral } from '../pipeline/stages/load.mjs';

type Db = { query: (text: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>; exec: (text: string) => Promise<unknown>; close: () => Promise<void> };

const unit = (index: number) => vectorLiteral(Array.from({ length: 512 }, (_, i) => (i === index ? 1 : 0)));

function albumRecord(id: number, overrides: Record<string, unknown> = {}) {
  return {
    id, deezer_id: Math.abs(id) + 1000, itunes_artist_id: 7, release_group_mbid: null, upc: null,
    title: `Album ${id}`, artist_name: 'Artist', search_text: searchText('Artist', `Album ${id}`),
    genre: 'Rock', label: null, release_date: '1977', release_year: 1977, country: 'GB', is_opm: false,
    track_count: 10, explicitness: 'notExplicit', store_url: null, artwork_url: `https://example.com/${id}.jpg`,
    artwork_source: 'itunes', popularity: 5 + id / 100, dominant_palette: [{ hex: '#d02020', weight: 1 }],
    visual_features: { visualEntropy: 0.4 }, perceptual_hash: '0'.repeat(64), color_families: ['red'],
    feature_version: 'visual-grid-v4-palette10', descriptor: unit(0), clip_embedding: unit(1),
    ...overrides,
  };
}

function records(ids: number[], version = 'v-test') {
  return {
    albums: ids.map((id) => albumRecord(id)),
    lenses: [{ id: 'retro-print', title: 'Retro Print', position: 0, member_count: ids.length, visible: true }],
    albumLenses: ids.map((id, index) => ({ lens_id: 'retro-print', album_id: id, score: 0.1 - index / 100, rank: index + 1 })),
    recommendations: ids.map((id) => ({
      album_id: id,
      art_style: ids.filter((other) => other !== id).map((other) => ({ id: other, s: 0.7 })),
      balanced: [], music_relation: [], algorithm_version: version,
    })),
    info: { album_count: String(ids.length), algorithm_version: version },
    skipped: {}, dangling: 0,
  };
}

const quiet = () => {};
const count = async (db: Db, sql: string) => Number((await db.query(sql)).rows[0].n);
const schemas = async (db: Db) => (await db.query("SELECT nspname FROM pg_namespace WHERE nspname LIKE 'catalog%' ORDER BY 1")).rows.map((row) => row.nspname);

describe('catalog loader helpers', () => {
  it('builds accent-folded search keys that keep non-Latin scripts', () => {
    expect(searchText('Beyoncé', 'Lemonade')).toBe('beyonce lemonade');
    expect(searchText('Simon & Garfunkel', 'Bookends')).toBe('simon and garfunkel bookends');
    expect(searchText('아이유', 'Palette')).toBe('아이유 palette');
  });

  it('writes compact pgvector literals', () => {
    expect(vectorLiteral([0.123456789, -1, 0])).toBe('[0.12346,-1,0]');
  });

  it('rejects duplicate ids and mixed recommendation versions before writing', () => {
    const duplicate = records([1, 2]);
    duplicate.albums.push(albumRecord(1));
    duplicate.recommendations.push({ ...duplicate.recommendations[0] });
    expect(() => validateRecords(duplicate)).toThrow(/duplicate album id 1/);
    const mixed = records([1, 2]);
    mixed.recommendations[1].algorithm_version = 'other';
    expect(() => validateRecords(mixed)).toThrow(/mixed recommendation versions/);
    expect(validateRecords(records([1, 2]))).toEqual([]);
  });
});

describe('catalog loader against Postgres (PGlite)', () => {
  it('loads, swaps in a new catalog and drops the previous one', async () => {
    const db: Db = await openPglite();
    try {
      await loadCatalog(db, records([1, 2, -3]), { logger: quiet });
      expect(await count(db, 'SELECT count(*) AS n FROM catalog.albums')).toBe(3);
      expect(await count(db, "SELECT count(*) AS n FROM catalog.albums WHERE color_families @> ARRAY['red'] AND vector_dims(clip_embedding) = 512")).toBe(3);

      const result = await loadCatalog(db, records([4, 5], 'v2'), { logger: quiet });
      expect(await count(db, 'SELECT count(*) AS n FROM catalog.albums')).toBe(2);
      expect((await db.query("SELECT value FROM catalog.catalog_info WHERE key = 'algorithm_version'")).rows[0].value).toBe('v2');
      expect(await schemas(db)).toEqual(['catalog']);
      expect(result.sizes.map((row: { table: string }) => row.table)).toContain('albums');
    } finally {
      await db.close();
    }
  }, 60000);

  it('keeps the previous catalog on request', async () => {
    const db: Db = await openPglite();
    try {
      await loadCatalog(db, records([1]), { logger: quiet });
      await loadCatalog(db, records([2]), { logger: quiet, keepPrevious: true });
      expect(await schemas(db)).toEqual(['catalog', 'catalog_previous']);
      expect(await count(db, 'SELECT count(*) AS n FROM catalog_previous.albums WHERE id = 1')).toBe(1);
    } finally {
      await db.close();
    }
  }, 60000);

  it('leaves the live catalog untouched when a load fails', async () => {
    const db: Db = await openPglite();
    try {
      await loadCatalog(db, records([1, 2]), { logger: quiet });
      const broken = records([3, 4]);
      broken.albumLenses.push({ lens_id: 'retro-print', album_id: 99, score: 0, rank: 3 }); // no such album
      await expect(loadCatalog(db, broken, { logger: quiet })).rejects.toThrow();
      expect((await db.query('SELECT id FROM catalog.albums ORDER BY id')).rows.map((row) => Number(row.id))).toEqual([1, 2]);
    } finally {
      await db.close();
    }
  }, 60000);

  it('grants read-only access to the reader role when it exists', async () => {
    const db: Db = await openPglite();
    try {
      await db.exec('CREATE ROLE test_reader NOLOGIN;');
      const result = await loadCatalog(db, records([1]), { logger: quiet, readerRole: 'test_reader' });
      expect(result.granted).toBe('test_reader');
      const privileges = (await db.query(
        "SELECT has_table_privilege('test_reader', 'catalog.albums', 'SELECT') AS can_read, has_table_privilege('test_reader', 'catalog.albums', 'INSERT') AS can_write",
      )).rows[0];
      expect(privileges).toEqual({ can_read: true, can_write: false });
      await expect(loadCatalog(db, records([1]), { logger: quiet, readerRole: 'bad;role' })).rejects.toThrow(/Invalid reader role/);
    } finally {
      await db.close();
    }
  }, 60000);
});
