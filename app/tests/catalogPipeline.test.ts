import { describe, expect, it } from 'vitest';
import { baseTitle, displayTitle, isCompilationTitle, isEditionTitle, isJunkRelease, similarity, upcVariants, albumMatchScore, MATCH_THRESHOLD } from '../pipeline/lib/normalize.mjs';
import { collapseEditions, collapseReleases, selectWithCap, popularityScore, matchReleaseGroup, isExcludedReleaseGroup, adjustedDeezerFans, DEEZER_HOME_MARKET_FACTOR, fetchArtistAlbums, fetchDetails } from '../pipeline/stages/popularity.mjs';
import { FailureStreak } from '../pipeline/lib/sources.mjs';
import { openStore } from '../pipeline/lib/store.mjs';
import { HttpError, RateLimiter } from '../pipeline/lib/http.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chooseSearchedArtist } from '../pipeline/stages/enrich.mjs';
import { assignResults, itunesArtwork } from '../pipeline/stages/resolve.mjs';
import { imageExtension } from '../pipeline/stages/artwork.mjs';
import { colorFamilies, decodeDescriptor, encodeDescriptor } from '../pipeline/stages/features.mjs';
import { EXPLORE_COLORS } from '../src/lib/exploreColors';
import { clearStaleRankings, fetchRelated, nearestRows, packVectors, relatedArtistScores } from '../pipeline/stages/rank.mjs';
import { lensScore, passesConditions, selectMembers } from '../pipeline/stages/lenses.mjs';
import { matchesColorFilter } from '../src/lib/colorUtils';

describe('catalog pipeline normalisation', () => {
  it('strips edition qualifiers from album titles', () => {
    expect(baseTitle('Discovery (Remastered 2021)')).toBe('discovery');
    expect(baseTitle('Rumours [Super Deluxe Edition]')).toBe('rumours');
    expect(baseTitle('OK Computer - 20th Anniversary Edition')).toBe('ok computer');
    expect(baseTitle('Random Access Memories')).toBe('random access memories');
    expect(isEditionTitle('Abbey Road (Deluxe)')).toBe(true);
    expect(isEditionTitle('Abbey Road')).toBe(false);
  });

  it('keeps meaningful parentheses that are not editions', () => {
    expect(baseTitle('(What\'s the Story) Morning Glory?')).toBe('what s the story morning glory');
  });

  it('flags filler releases', () => {
    expect(isJunkRelease('Karaoke Hits of the 80s', 'Some Artist')).toBe(true);
    expect(isJunkRelease('Now That\'s What I Call Music', 'Various Artists')).toBe(true);
    expect(isJunkRelease('Blue', 'Joni Mitchell')).toBe(false);
  });

  it('scores fuzzy matches', () => {
    expect(similarity('Ben&Ben', 'Ben and Ben')).toBe(1);
    expect(similarity('Discovery', 'Homework')).toBeLessThan(0.3);
    expect(albumMatchScore(
      { title: 'Discovery', artist: 'Daft Punk' },
      { title: 'Discovery (Remastered)', artist: 'Daft Punk' },
    )).toBeGreaterThanOrEqual(MATCH_THRESHOLD);
  });

  it('produces both UPC-A and EAN spellings', () => {
    expect(upcVariants('724384960650')).toEqual(['724384960650', '0724384960650']);
    expect(upcVariants('0724384960650')).toEqual(['0724384960650', '724384960650']);
    expect(upcVariants('')).toEqual([]);
  });
});

describe('catalog pipeline selection', () => {
  it('prefers the plain edition unless a reissue has clearly more fans', () => {
    const plainWins = collapseEditions([
      { title: 'Rumours (Deluxe)', baseTitle: 'rumours', fans: 1000 },
      { title: 'Rumours', baseTitle: 'rumours', fans: 900 },
    ]);
    expect(plainWins.map((album: { title: string }) => album.title)).toEqual(['Rumours']);

    const reissueWins = collapseEditions([
      { title: 'Rumours', baseTitle: 'rumours', fans: 100 },
      { title: 'Rumours (Remastered)', baseTitle: 'rumours', fans: 5000 },
    ]);
    expect(reissueWins.map((album: { title: string }) => album.title)).toEqual(['Rumours (Remastered)']);
  });

  it('caps albums per artist while filling by score', () => {
    const albums = [
      { id: 1, artistId: 'a', score: 9 },
      { id: 2, artistId: 'a', score: 8 },
      { id: 3, artistId: 'a', score: 7 },
      { id: 4, artistId: 'b', score: 6 },
    ];
    expect(selectWithCap(albums, 3, 2).map((album: { id: number }) => album.id)).toEqual([1, 2, 4]);
  });

  it('ranks album signals above artist reach', () => {
    const popularAlbum = popularityScore({ albumFans: 100_000, artistFans: 1_000, lbAlbumListens: 500_000, lbArtistListens: 600_000 });
    const famousArtistObscureAlbum = popularityScore({ albumFans: 100, artistFans: 1_000_000, lbAlbumListens: 0, lbArtistListens: 50_000_000 });
    expect(popularAlbum).toBeGreaterThan(famousArtistObscureAlbum);
  });

  it('does not let one service decide alone', () => {
    // Huge on Deezer only (regional skew) vs strong on both services.
    const deezerOnly = popularityScore({ albumFans: 1_000_000, artistFans: 3_000_000, lbAlbumListens: 5_000, lbArtistListens: 50_000 });
    const broadlyKnown = popularityScore({ albumFans: 200_000, artistFans: 3_000_000, lbAlbumListens: 10_000_000, lbArtistListens: 100_000_000 });
    expect(broadlyKnown).toBeGreaterThan(deezerOnly);
  });

  it('filters greatest-hits compilations but keeps studio albums', () => {
    for (const title of ['Greatest Hits', 'The Best of 2Pac', 'ABBA Gold', 'Abba Gold Anniversary Edition', 'Elvis 30 #1 Hits',
      '#1 to Infinity', 'The Immaculate Collection', 'B-sides & Rarities', 'Anthology', 'The Singles 86-98',
      'Rivermaya Greatest Hits 2006 (The Ultimate Collection)']) {
      expect(isCompilationTitle(title), title).toBe(true);
    }
    for (const title of ['Golden Hour', 'Back In Black', 'Night Songs', 'Discovery', 'Collected Works', 'Essentially Fictional']) {
      expect(isCompilationTitle(title), title).toBe(false);
    }
  });

  it('matches Deezer titles to ListenBrainz release groups', () => {
    const groups = [
      { base_name: 'back in black', listens: 900, release_group_mbid: 'a', first_release_date: '1980-07-25' },
      { base_name: 'highway to hell', listens: 800, release_group_mbid: 'b', first_release_date: '1979-07-27' },
    ];
    expect(matchReleaseGroup('Back In Black (Remastered)', groups)?.first_release_date).toBe('1980-07-25');
    expect(matchReleaseGroup('Power Up', groups)).toBeNull();
  });

  const release = (name: string, date: string, listens = 1000) => ({ name, first_release_date: date, listens, type: 'Album', secondary_types: '' });
  const yearFor = (title: string, releaseDate: string, groups: ReturnType<typeof release>[], artistName = '') =>
    matchReleaseGroup(title, groups, { releaseDate, artistName })?.first_release_date.slice(0, 4) ?? null;

  it('never takes the year of another volume or another film', () => {
    expect(yearFor('Bat Out Of Hell 3', '2006', [release('Bat Out of Hell', '1977')])).toBeNull();
    expect(yearFor('Floor Seats', '2019', [release('Floor Seats II', '2020')])).toBeNull();
    expect(yearFor('Rolling Papers 2', '2018', [release('Rolling Papers', '2011'), release('Rolling Papers II', '2018')])).toBe('2018');
    expect(yearFor('Isolation Boulevard', '2020', [release('Desolation Boulevard', '1974')])).toBeNull();
    const films = [release('Dune: Original Motion Picture Soundtrack', '2021'), release('Chappie', '2015')];
    expect(yearFor('Chappie (Original Motion Picture Soundtrack)', '2015', films)).toBe('2015');
    expect(yearFor('Finding Nemo (Original Motion Picture Soundtrack)', '2003', films)).toBeNull();
  });

  it('keeps symbol and non-Latin titles apart', () => {
    expect(yearFor('+', '2011', [release('÷', '2017', 9000), release('+', '2011')])).toBe('2011');
    expect(baseTitle('÷ (Deluxe)')).toBe('÷');
    const albums = ['+', '=', '소녀시대', 'Люди'].map((title, id) => ({ id, title, baseTitle: baseTitle(title), fans: 1 }));
    expect(collapseEditions(albums)).toHaveLength(4);
  });

  it('accepts other spellings, anniversary titles and reissue prefixes', () => {
    expect(yearFor('The Sound of Perserverence (Deluxe Version)', '2011', [release('The Sound of Perseverance', '1998')])).toBe('1998');
    expect(yearFor('Catch Thirty Three', '2005', [release('Catch Thirtythree', '2005')])).toBe('2005');
    expect(yearFor('Illmatic XX', '2014', [release('Illmatic', '1994')])).toBe('1994');
    expect(yearFor('SCE: The Way We Were', '2019', [release('The Way We Were', '1973')])).toBe('1973');
    expect(yearFor('Al Green Is Blues', '1999', [release('Green Is Blues', '1969')], 'Al Green')).toBe('1969');
    expect(yearFor('Beautiful Garbage', '2015', [release('beautifulgarbage', '2001')], 'Garbage')).toBe('2001');
    expect(yearFor("Recorded Fall '61", '1899', [release('Recorded Fall 1961', '1961')])).toBe('1961');
    expect(yearFor('Keeper of the Seven Keys (Pt. 2 / Expanded Edition)', '2008', [release('Keeper of the Seven Keys, Part I', '1987')])).toBeNull();
  });

  it('separates an artist\'s same-titled albums by year, ignoring unplayed reissues', () => {
    expect(yearFor('Rancid', '1993', [release('Rancid', '2000', 9000), release('Rancid', '1993', 5000)])).toBe('1993');
    expect(yearFor('Rosenrot', '2010', [release('Rosenrot', '2005', 9000), release('Rosenrot', '2011', 3)])).toBe('2005');
    expect(yearFor('Fearless (Platinum Edition)', '2009', [release('Fearless (Taylor’s version)', '2021', 9000), release('Fearless', '2008')])).toBe('2008');
  });

  it('keeps one album per release', () => {
    const kept = collapseReleases([
      { id: 1, title: 'Thriller 40', fans: 10, releaseGroup: 'thriller' },
      { id: 2, title: 'Thriller', fans: 900, releaseGroup: 'thriller' },
      { id: 3, title: 'Unknown', fans: 1, releaseGroup: null },
      { id: 4, title: 'Unknown', fans: 1, releaseGroup: null },
    ]);
    expect(kept.map((album: { id: number }) => album.id)).toEqual([2, 3, 4]);
  });

  it('drops live and compilation release groups but keeps soundtracks and mixtapes', () => {
    expect(isExcludedReleaseGroup({ type: 'Album', secondary_types: '' })).toBe(false);
    expect(isExcludedReleaseGroup({ type: 'Album', secondary_types: 'Soundtrack' })).toBe(false);
    expect(isExcludedReleaseGroup({ type: 'Album', secondary_types: 'Mixtape/Street' })).toBe(false);
    expect(isExcludedReleaseGroup({ type: 'Album', secondary_types: 'Live' })).toBe(true);
    expect(isExcludedReleaseGroup({ type: 'Album', secondary_types: 'Compilation,Live' })).toBe(true);
    expect(isExcludedReleaseGroup({ type: 'EP', secondary_types: '' })).toBe(true);
    expect(isExcludedReleaseGroup(null)).toBe(false);
  });

  it('discounts Deezer fans only in Deezer home markets', () => {
    expect(adjustedDeezerFans(600000, 'FR')).toBe(600000 / DEEZER_HOME_MARKET_FACTOR);
    expect(adjustedDeezerFans(600000, 'BE')).toBe(600000 / DEEZER_HOME_MARKET_FACTOR);
    expect(adjustedDeezerFans(600000, 'US')).toBe(600000);
    expect(adjustedDeezerFans(600000, null)).toBe(600000);
    expect(adjustedDeezerFans(null, 'FR')).toBe(0);
  });

  it('prefers the studio release group when titles tie', () => {
    const groups = [
      { base_name: 'parachutes', listens: 5000, type: 'Album', secondary_types: 'Live', release_group_mbid: 'live' },
      { base_name: 'parachutes', listens: 900, type: 'Album', secondary_types: '', release_group_mbid: 'studio' },
    ];
    expect(matchReleaseGroup('Parachutes', groups)?.release_group_mbid).toBe('studio');
  });
});

describe('catalog pipeline artist identity', () => {
  it('rejects ambiguous same-name artists from a name search', () => {
    const candidates = [
      { id: 'us', name: 'Cinderella', country: 'US' },
      { id: 'ph', name: 'Cinderella', country: 'PH' },
    ];
    expect(chooseSearchedArtist('Cinderella', candidates)).toBeNull();
    expect(chooseSearchedArtist('Cinderella', candidates, { preferPhilippines: true })?.id).toBe('ph');
    expect(chooseSearchedArtist('Eraserheads', [{ id: 'e', name: 'Eraserheads', country: 'PH' }])?.id).toBe('e');
  });
});

describe('catalog pipeline resolution', () => {
  it('maps unordered batch results back to their albums one-to-one', () => {
    const albums = [
      { deezer_id: 1, title: 'Discovery', artist_name: 'Daft Punk' },
      { deezer_id: 2, title: 'American II: Unchained', artist_name: 'Johnny Cash' },
      { deezer_id: 3, title: 'Unmatched Album', artist_name: 'Nobody' },
    ];
    const results = [
      { collectionId: 20, collectionName: 'American II: Unchained', artistName: 'Johnny Cash' },
      { collectionId: 10, collectionName: 'Discovery', artistName: 'Daft Punk' },
    ];
    const matches = assignResults(albums, results, 0.5);
    const mapping = Object.fromEntries(matches.map((match: any) => [match.album.deezer_id, match.result.collectionId]));
    expect(mapping).toEqual({ 1: 10, 2: 20 });
  });

  it('upgrades iTunes artwork URLs to 600px', () => {
    expect(itunesArtwork('https://is1-ssl.mzstatic.com/image/thumb/a/b.jpg/100x100bb.jpg'))
      .toBe('https://is1-ssl.mzstatic.com/image/thumb/a/b.jpg/600x600bb.jpg');
  });

  it('recognises image formats by magic bytes', () => {
    expect(imageExtension(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpg');
    expect(imageExtension(Buffer.from('<html>not an image</html>'))).toBeNull();
  });
});

describe('pipeline rate limiter', () => {
  it('spaces request starts by the configured interval', async () => {
    let clock = 0;
    const waits: number[] = [];
    const limiter = new RateLimiter(100, {
      now: () => clock,
      wait: async (ms: number) => { waits.push(ms); },
    });
    await limiter.acquire();
    await limiter.acquire();
    await limiter.acquire();
    expect(waits).toEqual([100, 200]);
    clock = 1000;
    await limiter.acquire();
    expect(waits).toEqual([100, 200]);
  });
});

describe('catalog display titles', () => {
  it('removes edition qualifiers but keeps real title text and casing', () => {
    expect(displayTitle('ANTI (Deluxe)')).toBe('ANTI');
    expect(displayTitle('BEYONCÉ [Platinum Edition]')).toBe('BEYONCÉ');
    expect(displayTitle('Mayonnaise - (15th Anniversary Remaster)')).toBe('Mayonnaise');
    expect(displayTitle('Abbey Road (Remastered 2009)')).toBe('Abbey Road');
    expect(displayTitle('Pebble House, Vol. 1: Kuwaderno')).toBe('Pebble House, Vol. 1: Kuwaderno');
    expect(displayTitle("(What's the Story) Morning Glory?")).toBe("(What's the Story) Morning Glory?");
  });

  it("treats Taylor's Version as a distinct album, not an edition", () => {
    expect(displayTitle("Fearless (Taylor's Version)")).toBe("Fearless (Taylor's Version)");
    expect(baseTitle("Fearless (Taylor's Version)")).not.toBe(baseTitle('Fearless'));
  });
});

describe('catalog features stage helpers', () => {
  it('round-trips descriptors through Float32 blobs', () => {
    const values = [0.5, -0.25, 0.125, 0];
    expect(decodeDescriptor(encodeDescriptor(values))).toEqual(values);
  });

  it('assigns slider colours with the app matcher', () => {
    const palette = [
      { hex: '#2563eb', weight: 0.7, lab: [0, 0, 0] as [number, number, number] },
      { hex: '#f8fafc', weight: 0.3, lab: [0, 0, 0] as [number, number, number] },
    ];
    const families = colorFamilies(palette, EXPLORE_COLORS, matchesColorFilter);
    expect(families).toContain('blue');
    expect(families).not.toContain('red');
  });
});

describe('catalog lenses and ranking helpers', () => {
  it('scores lenses as positive minus negative similarity', () => {
    expect(lensScore([1, 0], [[1, 0]], [[0, 1]])).toBeCloseTo(1);
    expect(lensScore([0, 1], [[1, 0]], [[0, 1]])).toBeCloseTo(-1);
  });

  it('checks feature conditions, failing on missing facts', () => {
    const conditions = [{ feature: 'colorProfile.meanLightness', max: 0.45 }];
    expect(passesConditions(conditions, { colorProfile: { meanLightness: 0.2 } })).toBe(true);
    expect(passesConditions(conditions, { colorProfile: { meanLightness: 0.8 } })).toBe(false);
    expect(passesConditions(conditions, {})).toBe(false);
  });

  it('marks only eligible high-z items as members', () => {
    const items = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1].map((score, index) => ({ score, eligible: index !== 9 }));
    const members = selectMembers(items, { zMin: 1.5, minMargin: 0 }).map((item: { member: boolean }) => item.member);
    expect(members.filter(Boolean)).toHaveLength(1);
    expect(members[8]).toBe(true);
    expect(members[9]).toBe(false);
  });

  it('finds nearest rows by dot product, best first, excluding the query', () => {
    const packed = packVectors([[1, 0], [0.9, 0.1], [0, 1], [0.6, 0.4]], 2);
    expect(nearestRows(packed, 2, 0, 2)).toEqual([1, 3]);
  });

  it('turns Deezer related lists into symmetric artist scores', () => {
    const scores = relatedArtistScores(new Map([[1, [2, 3]]]));
    expect(scores.get('1:2')).toBeCloseTo(0.95);
    expect(scores.get('2:1')).toBeCloseTo(0.95);
    expect(scores.get('1:3')).toBeLessThan(0.95);
    expect(scores.has('2:3')).toBe(false);
  });
});

describe('catalog popularity stage with a failing Deezer', () => {
  function withStore(run: (store: ReturnType<typeof openStore>) => Promise<void>) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'articol-popularity-'));
    const store = openStore(dir);
    return run(store).finally(() => {
      store.close();
      fs.rmSync(dir, { recursive: true, force: true });
    });
  }

  function addArtists(store: ReturnType<typeof openStore>, ids: number[]) {
    for (const id of ids) {
      store.run('INSERT INTO artists(deezer_id, name, norm_name, nb_fan, enriched) VALUES (?, ?, ?, 1000, 1)', id, `Artist ${id}`, `artist ${id}`);
    }
    return store.all('SELECT * FROM artists ORDER BY deezer_id');
  }

  const refused = () => Promise.reject(new HttpError('HTTP 403 https://api.deezer.com', 403, false));
  const flags = (store: ReturnType<typeof openStore>) =>
    store.all('SELECT deezer_id, albums_fetched FROM artists ORDER BY deezer_id').map((row: { albums_fetched: number }) => row.albums_fetched);

  it('marks an artist done only when Deezer answered', () => withStore(async (store) => {
    const artists = addArtists(store, [1, 2, 3]);
    const fetchList = (pathname: string) => {
      if (pathname.startsWith('/artist/2/')) return refused();
      if (pathname.startsWith('/artist/3/')) return Promise.reject(new HttpError('Deezer error 800: no data', 200, false));
      return Promise.resolve([{ id: 10, title: 'Debut', record_type: 'album', fans: 5 }]);
    };
    await fetchArtistAlbums(store, artists, { fetchList });
    expect(flags(store)).toEqual([1, 0, 1]);
    expect(store.all('SELECT deezer_id FROM albums')).toEqual([{ deezer_id: 10 }]);
  }));

  it('stops after a streak of refusals instead of working through every artist', () => withStore(async (store) => {
    const artists = addArtists(store, [1, 2, 3, 4, 5]);
    let calls = 0;
    const fetchList = () => { calls += 1; return refused(); };
    await expect(fetchArtistAlbums(store, artists, { fetchList, streak: new FailureStreak(3) })).rejects.toThrow(/3 Deezer requests failed in a row/);
    expect(calls).toBe(3);
    expect(flags(store)).toEqual([0, 0, 0, 0, 0]);
  }));

  it('resets the streak on every answer', () => withStore(async (store) => {
    const artists = addArtists(store, [1, 2, 3, 4, 5]);
    const fetchList = (pathname: string) => (/\/artist\/[24]\//.test(pathname) ? Promise.resolve([]) : refused());
    await fetchArtistAlbums(store, artists, { fetchList, streak: new FailureStreak(2) });
    expect(flags(store)).toEqual([0, 1, 0, 1, 0]);
  }));

  it('leaves refused album details for the next run', () => withStore(async (store) => {
    addArtists(store, [1]);
    for (const id of [10, 11]) {
      store.run("INSERT INTO albums(deezer_id, artist_deezer_id, artist_name, title, base_title, selected) VALUES (?, 1, 'Artist 1', 'T', 't', 1)", id);
    }
    const fetchOne = (pathname: string) => (pathname === '/album/10' ? Promise.resolve({ upc: '123' }) : refused());
    await fetchDetails(store, { fetchOne });
    expect(store.all('SELECT deezer_id, detail_fetched, upc FROM albums ORDER BY deezer_id')).toEqual([
      { deezer_id: 10, detail_fetched: 1, upc: '123' },
      { deezer_id: 11, detail_fetched: 0, upc: null },
    ]);
  }));

  it('resumes ranking only while the catalog is unchanged', () => withStore(async (store) => {
    const count = () => store.get('SELECT COUNT(*) AS n FROM recommendations').n;
    const save = () => store.run("INSERT OR REPLACE INTO recommendations(deezer_id, album_id, version, tiers) VALUES (1, 1, 'v1', '{}')");
    const catalog = [{ deezer_id: 1, artwork_sha256: 'a' }, { deezer_id: 2, artwork_sha256: 'b' }];
    save();
    clearStaleRankings(store, catalog, 'v1');
    expect(count()).toBe(0);
    save();
    clearStaleRankings(store, [...catalog].reverse(), 'v1');
    expect(count()).toBe(1);
    clearStaleRankings(store, [catalog[0], { deezer_id: 3, artwork_sha256: 'c' }], 'v1');
    expect(count()).toBe(0);
  }));

  it('stops reading related artists after a streak of refusals', () => withStore(async (store) => {
    const fetchList = (pathname: string) => (pathname.startsWith('/artist/1/') ? Promise.resolve([{ id: 2 }]) : refused());
    await expect(fetchRelated(store, [1, 2, 3, 4], { fetchList, streak: new FailureStreak(2) })).rejects.toThrow(/2 Deezer requests failed in a row/);
    expect(store.all('SELECT artist_deezer_id FROM artist_related_fetched')).toEqual([{ artist_deezer_id: 1 }]);
    expect(store.all('SELECT artist_deezer_id, related_deezer_id FROM artist_related')).toEqual([{ artist_deezer_id: 1, related_deezer_id: 2 }]);
  }));
});
