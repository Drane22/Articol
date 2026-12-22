// Stage 1 — discover well-known artists.
//
// Global: seeds from Deezer charts, Deezer genre artist lists and the
// ListenBrainz sitewide top artists, then a best-first walk over Deezer's
// related-artist graph ordered by fan count.
// OPM: artists whose MusicBrainz country is PH, plus artists that recur in
// Deezer OPM playlists, then a related-artist walk restricted to OPM artists,
// then every MusicBrainz artist of the Philippines with a Deezer link.

import {
  deezer, deezerArtistIds, deezerList, listenbrainzTopArtists, musicbrainzAreaArtists, musicbrainzArtists,
} from '../lib/sources.mjs';
import { normalizeText } from '../lib/normalize.mjs';
import { isFilipinoArtist } from '../lib/opmEvidence.mjs';

const OPM_PLAYLIST_TERMS = [
  'opm', 'opm hits', 'opm classics', 'pinoy hits', 'tagalog love songs',
  'p-pop', 'pinoy rock', 'opm rock', 'manila sound', 'pinoy indie', 'opm rap',
];
const MIN_OPM_PLAYLIST_HITS = 3;
const VARIOUS_ARTISTS_ID = 5080;
const PHILIPPINES_AREA = '786532a5-2e36-315a-bdf2-221dc1b64b72';

function log(message) {
  console.log(`[discover] ${message}`);
}

async function loadPhilippineArtistNames(store, plan) {
  const cached = store.getMeta('opm_mb_names');
  if (cached) return new Set(cached);
  // Search results stop at 500 per query, so groups and solo artists are
  // read separately, each up to half of the plan (at most 500).
  const perType = Math.ceil((plan.mbArtistPages * 100) / 2);
  log(`MusicBrainz: reading up to ${perType} groups and ${perType} solo artists with country PH…`);
  const artists = [
    ...await musicbrainzArtists('country:PH AND type:group', perType),
    ...await musicbrainzArtists('country:PH AND type:person', perType),
  ];
  const names = [...new Set(artists.flatMap((artist) => [artist.name, ...(artist.aliases || []).map((alias) => alias.name)])
    .map(normalizeText)
    .filter((name) => name.length > 1))];
  store.setMeta('opm_mb_names', names);
  log(`MusicBrainz: ${names.length} Filipino artist names.`);
  return new Set(names);
}

/** Resolves a name to the best Deezer artist with exactly that name. */
async function findDeezerArtist(name) {
  const body = await deezer(`/search/artist?q=${encodeURIComponent(name)}&limit=5`);
  const target = normalizeText(name);
  return (body?.data || [])
    .filter((artist) => normalizeText(artist.name) === target)
    .sort((a, b) => (b.nb_fan || 0) - (a.nb_fan || 0))[0] || null;
}

async function seedGlobal(store, plan, opmNames) {
  if (store.getMeta('global_seeded')) return;
  // Global seeds never become OPM by name alone: a same-named foreign act
  // (e.g. the US band Cinderella) would be mislabelled. The enrich stage
  // confirms nationality from MusicBrainz.

  log('Seeding from Deezer chart…');
  for (const artist of await deezerList('/chart/0/artists', 100)) {
    store.upsertArtist({ id: artist.id, name: artist.name, nbFan: artist.nb_fan ?? null, seedSource: 'chart' });
  }

  const genres = (await deezer('/genre'))?.data?.filter((genre) => genre.id !== 0) || [];
  log(`Seeding from ${genres.length} Deezer genres (${plan.genreSeedsPerGenre} artists each)…`);
  for (const genre of genres) {
    for (const artist of await deezerList(`/genre/${genre.id}/artists`, plan.genreSeedsPerGenre)) {
      store.upsertArtist({ id: artist.id, name: artist.name, nbFan: artist.nb_fan ?? null, seedSource: `genre:${genre.name}` });
    }
  }

  log(`Seeding from ListenBrainz top ${plan.listenbrainzSeeds} artists…`);
  let mapped = 0;
  for (const lbArtist of await listenbrainzTopArtists(plan.listenbrainzSeeds)) {
    const found = await findDeezerArtist(lbArtist.artist_name);
    if (!found) continue;
    mapped += 1;
    store.upsertArtist({
      id: found.id, name: found.name, nbFan: found.nb_fan ?? null,
      lbListens: lbArtist.listen_count ?? null, seedSource: 'listenbrainz',
    });
  }
  log(`ListenBrainz: matched ${mapped} artists on Deezer.`);
  store.setMeta('global_seeded', true);
}

async function seedOpm(store, plan, opmNames) {
  if (store.getMeta('opm_seeded')) return;
  const playlistHits = new Map(); // artist id -> { name, playlists:Set }
  const seenPlaylists = new Set();

  log(`Seeding OPM from Deezer playlists (${OPM_PLAYLIST_TERMS.length} searches)…`);
  for (const term of OPM_PLAYLIST_TERMS) {
    const playlists = (await deezerList(`/search/playlist?q=${encodeURIComponent(term)}`, plan.opmPlaylistsPerTerm))
      .filter((playlist) => (playlist.nb_tracks || 0) >= 20 && !seenPlaylists.has(playlist.id));
    for (const playlist of playlists) {
      seenPlaylists.add(playlist.id);
      for (const track of await deezerList(`/playlist/${playlist.id}/tracks`, 200)) {
        const artist = track.artist;
        if (!artist?.id || artist.id === VARIOUS_ARTISTS_ID) continue;
        const entry = playlistHits.get(artist.id) || { name: artist.name, playlists: new Set() };
        entry.playlists.add(playlist.id);
        playlistHits.set(artist.id, entry);
      }
    }
  }

  let opmCount = 0;
  store.transaction(() => {
    for (const [id, entry] of playlistHits) {
      const hits = entry.playlists.size;
      const isOpm = opmNames.has(normalizeText(entry.name)) || hits >= MIN_OPM_PLAYLIST_HITS;
      if (!isOpm) continue;
      opmCount += 1;
      store.upsertArtist({ id, name: entry.name, isOpm: true, seedSource: 'opm-playlist' });
      store.run('UPDATE artists SET opm_playlist_hits = MAX(opm_playlist_hits, ?) WHERE deezer_id = ?', hits, id);
    }
  });
  log(`OPM: ${seenPlaylists.size} playlists, ${opmCount} OPM artists seeded.`);
  store.setMeta('opm_seeded', true);
}

/** Adds every MusicBrainz artist of the Philippines that links to a Deezer
 * page. The area also lists people only born there, so artists of another
 * country are skipped, as are pages enrich found shared with a namesake.
 * Resumes from the last page read. */
export async function seedOpmFromMusicBrainz(store, { fetchPage = musicbrainzAreaArtists } = {}) {
  let offset = store.getMeta('opm_area_offset', 0);
  if (offset === 'done') return;
  log('MusicBrainz: reading all artists of the Philippines…');
  for (;;) {
    const { artists, total } = await fetchPage(PHILIPPINES_AREA, offset);
    offset += artists.length;
    const finished = !artists.length || offset >= total;
    store.transaction(() => {
      for (const artist of artists) {
        if (artist.country && !isFilipinoArtist(artist)) continue;
        for (const id of deezerArtistIds(artist)) {
          const known = store.get('SELECT is_opm, enriched, mbid FROM artists WHERE deezer_id = ?', id);
          if (known && !known.is_opm && known.enriched && !known.mbid) continue;
          store.upsertArtist({ id, name: artist.name, isOpm: true, seedSource: 'opm-musicbrainz' });
        }
      }
      store.setMeta('opm_area_offset', finished ? 'done' : offset);
    });
    if (finished) break;
    if (offset % 1000 === 0) log(`MusicBrainz: ${offset}/${total} artists read`);
  }
  const { n } = store.get("SELECT COUNT(*) AS n FROM artists WHERE seed_source = 'opm-musicbrainz'");
  log(`OPM: ${n} more artists from their MusicBrainz links.`);
}

/** Fetches nb_fan for artists that were seeded without it. */
async function fillFanCounts(store, whereSql) {
  const missing = store.all(`SELECT deezer_id FROM artists WHERE nb_fan IS NULL AND ${whereSql}`);
  if (missing.length) log(`Fetching fan counts for ${missing.length} artists…`);
  for (const { deezer_id: id } of missing) {
    try {
      const artist = await deezer(`/artist/${id}`);
      store.run('UPDATE artists SET nb_fan = ? WHERE deezer_id = ?', artist?.nb_fan ?? 0, id);
    } catch (error) {
      store.run('UPDATE artists SET nb_fan = 0 WHERE deezer_id = ?', id);
      console.warn(`[discover] artist ${id}: ${error.message}`);
    }
  }
}

/** Best-first expansion by fan count until `needed` artists are expanded. */
async function expand(store, { opm, needed, opmNames }) {
  const segment = opm ? 1 : 0;
  const label = opm ? 'OPM' : 'global';
  let expanded = store.get('SELECT COUNT(*) AS n FROM artists WHERE expanded = 1 AND is_opm = ?', segment).n;
  while (expanded < needed) {
    const next = store.get(
      `SELECT deezer_id, name FROM artists
       WHERE expanded = 0 AND is_opm = ? AND nb_fan IS NOT NULL
       ORDER BY nb_fan DESC LIMIT 1`,
      segment,
    );
    if (!next) {
      log(`${label}: frontier exhausted after ${expanded} expansions.`);
      break;
    }
    let related = [];
    try {
      related = (await deezer(`/artist/${next.deezer_id}/related?limit=50`))?.data || [];
    } catch (error) {
      console.warn(`[discover] related ${next.deezer_id}: ${error.message}`);
    }
    store.transaction(() => {
      for (const artist of related) {
        if (!artist?.id || artist.id === VARIOUS_ARTISTS_ID) continue;
        const isOpmName = opmNames.has(normalizeText(artist.name));
        // The OPM walk only admits artists confirmed by MusicBrainz, so it
        // cannot drift into the global graph through shared fans.
        if (opm && !isOpmName) continue;
        store.upsertArtist({ id: artist.id, name: artist.name, nbFan: artist.nb_fan ?? null, isOpm: opm, seedSource: `related:${next.deezer_id}` });
      }
      store.run('UPDATE artists SET expanded = 1 WHERE deezer_id = ?', next.deezer_id);
    });
    expanded += 1;
    if (expanded % 50 === 0) {
      const known = store.get('SELECT COUNT(*) AS n FROM artists WHERE is_opm = ?', segment).n;
      log(`${label}: expanded ${expanded}/${needed}, ${known} artists known.`);
    }
    await fillFanCounts(store, `is_opm = ${segment}`);
  }
}

export async function discover(store, plan) {
  const opmNames = await loadPhilippineArtistNames(store, plan);
  await seedGlobal(store, plan, opmNames);
  await seedOpm(store, plan, opmNames);
  await fillFanCounts(store, '1 = 1');
  await expand(store, { opm: false, needed: plan.globalArtistsNeeded, opmNames });
  await expand(store, { opm: true, needed: plan.opmArtistsNeeded, opmNames });

  await seedOpmFromMusicBrainz(store);
  await fillFanCounts(store, 'is_opm = 1');

  const summary = store.get(`SELECT
      SUM(is_opm = 0) AS global, SUM(is_opm = 1) AS opm, COUNT(*) AS total
    FROM artists`);
  log(`Done: ${summary.total} artists (${summary.global} global, ${summary.opm} OPM).`);
}
