import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { hasTagalogTitle, isFilipinoArtist, isInDiscography, opmEvidence } from '../pipeline/lib/opmEvidence.mjs';
import { confirmOpmAlbums } from '../pipeline/stages/popularity.mjs';
import { finalCatalog } from '../pipeline/stages/report.mjs';
import { seedOpmFromMusicBrainz } from '../pipeline/stages/discover.mjs';
import { openStore } from '../pipeline/lib/store.mjs';

type Album = Record<string, unknown>;
const album = (id: number, artist: string, title: string, extra: Album = {}): Album => ({
  deezer_id: id, artist_deezer_id: artist.length, artist_name: artist, title, label: null, upc: null,
  release_date: null, original_date: null, release_group_mbid: null, ...extra,
});

describe('OPM album evidence', () => {
  it('drops foreign albums merged into a Filipino artist page', () => {
    const evidence = opmEvidence([
      album(1, 'Bamboo', 'Light Peace Love', { label: 'PolyEast Records', release_group_mbid: 'a' }),
      album(2, 'Bamboo', 'Barnens favoriter', { label: 'Hans Edler Music AB' }),
    ]);
    expect(evidence.get(1)).toBe('discography');
    expect(evidence.get(2)).toBeNull();
  });

  it('accepts Philippine barcodes and Tagalog titles', () => {
    const evidence = opmEvidence([
      album(1, 'One', 'Clean', { upc: '4800123456789' }),
      album(2, 'Two', 'Humanap Ka Ng Panget!'),
      album(3, 'Six', 'Clean', { upc: '196480123456' }),
    ]);
    expect([...evidence.values()]).toEqual(['barcode', 'title', null]);
    expect(hasTagalogTitle('Para Bailar Comadre')).toBe(false);
  });

  it('trusts a label shared by confirmed artists or already used by the same artist', () => {
    const confirmed = { release_group_mbid: 'x' };
    const evidence = opmEvidence([
      album(1, 'Abc', 'First', { label: 'Viva', ...confirmed }),
      album(2, 'Abcd', 'Second', { label: 'VIVA', ...confirmed }),
      album(3, 'Abcde', 'Third', { label: 'Viva' }),
      album(4, 'Abc', 'Fourth', { label: 'Own Label', ...confirmed }),
      album(5, 'Abc', 'Fifth', { label: 'Own Label' }),
      album(6, 'Abcde', 'Sixth', { label: 'Own Label' }),
    ]);
    expect(evidence.get(3)).toBe('label');
    expect(evidence.get(5)).toBe('label');
    expect(evidence.get(6)).toBeNull();
  });

  it('ignores placeholder and own-name labels, and minus-one releases', () => {
    const confirmed = { release_group_mbid: 'x' };
    const evidence = opmEvidence([
      album(1, 'Abc', 'First', { label: 'Independent', ...confirmed }),
      album(2, 'Abcd', 'Second', { label: 'Independent', ...confirmed }),
      album(3, 'Abcde', 'Third', { label: 'independent' }),
      album(4, 'Better Days', 'One', { label: 'Better Days', ...confirmed }),
      album(5, 'Better Days', 'Two', { label: 'better days' }),
      album(6, 'Abc', 'First (Minus One)', { upc: '4800123456789' }),
    ]);
    expect([3, 5, 6].map((id) => evidence.get(id))).toEqual([null, null, null]);
  });

  it('fills missing OPM places with global albums', () => {
    const row = (id: number, isOpm: number) => ({ deezer_id: id, is_opm: isOpm });
    const store = { all: () => [row(1, 0), row(2, 1), row(3, 0), row(4, 0), row(5, 0)] };
    const plan = { targetGlobal: 2, targetOpm: 2 };
    expect(finalCatalog(store, plan).all.map((entry: { deezer_id: number }) => entry.deezer_id)).toEqual([1, 3, 4, 2]);
  });

  it('needs a matching year for self-titled albums', () => {
    const selfTitled = { release_group_mbid: 'x', original_date: '1996-01-01' };
    expect(isInDiscography(album(1, 'Jaya', 'Jaya', { ...selfTitled, release_date: '1996-05-01' }))).toBe(true);
    expect(isInDiscography(album(2, 'Jaya', 'Jaya', { ...selfTitled, release_date: '2016-05-01' }))).toBe(false);
  });

  it('knows Filipino artists by country or description, not by birthplace', () => {
    expect(isFilipinoArtist({ country: 'PH' })).toBe(true);
    expect(isFilipinoArtist({ country: 'US', disambiguation: 'Filipino Band' })).toBe(true);
    expect(isFilipinoArtist({ country: 'NL', disambiguation: '', 'begin-area': { name: 'Manila' } })).toBe(false);
    expect(isFilipinoArtist(null)).toBe(false);
  });

  it('leaves foreign artists and shared pages global when seeding OPM', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'articol-seed-'));
    const store = openStore(dir);
    const artist = (name: string, id: number, country: string | null, disambiguation = '') => ({
      name, country, disambiguation, relations: [{ url: { resource: `https://www.deezer.com/artist/${id}` } }],
    });
    try {
      for (const id of [1, 2, 3]) store.upsertArtist({ id, name: `Known ${id}` });
      store.run('UPDATE artists SET enriched = 1');
      store.run("UPDATE artists SET mbid = 'x' WHERE deezer_id != 2");
      const artists = [
        artist('Born in Manila', 1, 'NL'), artist('Shared page', 2, 'PH'),
        artist('Emigrated', 3, 'US', 'Filipino band'), artist('New', 4, null),
      ];
      await seedOpmFromMusicBrainz(store, { fetchPage: async () => ({ artists, total: 4 }) });
      expect(store.all('SELECT deezer_id FROM artists WHERE is_opm = 1 ORDER BY deezer_id').map((row: { deezer_id: number }) => row.deezer_id)).toEqual([3, 4]);
    } finally {
      store.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('adds Philippine artists by their Deezer link and resumes where it stopped', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'articol-seed-'));
    const store = openStore(dir);
    const link = (id: number) => ({ url: { resource: `https://www.deezer.com/en/artist/${id}` } });
    const pages = [
      [{ name: 'Linked', relations: [link(11), { url: { resource: 'https://open.spotify.com/artist/x' } }] }, { name: 'Unlinked', relations: [] }],
      [{ name: 'Later', relations: [link(12)] }],
    ];
    const offsets: number[] = [];
    let fail = true;
    const fetchPage = async (_area: string, offset = 0) => {
      offsets.push(offset);
      if (offset === 2 && fail) throw new Error('busy');
      return { artists: pages[offset / 2], total: 3 };
    };
    try {
      await expect(seedOpmFromMusicBrainz(store, { fetchPage })).rejects.toThrow('busy');
      fail = false;
      await seedOpmFromMusicBrainz(store, { fetchPage });
      await seedOpmFromMusicBrainz(store, { fetchPage });
      expect(offsets).toEqual([0, 2, 2]);
      expect(store.all('SELECT deezer_id, name, is_opm FROM artists ORDER BY deezer_id')).toEqual([
        { deezer_id: 11, name: 'Linked', is_opm: 1 }, { deezer_id: 12, name: 'Later', is_opm: 1 },
      ]);
    } finally {
      store.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reads the details of unselected candidates before deciding', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'articol-opm-'));
    const store = openStore(dir);
    try {
      for (const id of [1, 2, 3]) {
        store.run(
          'INSERT INTO albums(deezer_id, artist_deezer_id, artist_name, title, base_title, is_opm) VALUES (?, 7, ?, ?, ?, ?)',
          id, 'Quest', `Album ${id}`, `album ${id}`, id === 3 ? 0 : 1,
        );
      }
      const read: string[] = [];
      const fetchOne = async (pathname: string) => {
        read.push(pathname);
        return { upc: pathname === '/album/1' ? '4800123456789' : '5000000000000' };
      };
      expect(await confirmOpmAlbums(store, [{ id: 1 }, { id: 2 }], { fetchOne })).toEqual([{ id: 1 }]);
      expect(read).toEqual(['/album/1', '/album/2']);
    } finally {
      store.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
