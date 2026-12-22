// Stage 2 — score albums by popularity and select the catalog.
//
// Reads each chosen artist's Deezer albums (which carry `fans`), keeps
// studio albums only, collapses deluxe/remaster editions, scores them and
// selects the top albums per segment with a per-artist cap. Then fetches
// album details (UPC, label, genre) for the selected albums only.

import fs from 'node:fs';
import { deezer, deezerList, FailureStreak, isPermanentMiss } from '../lib/sources.mjs';
import { opmEvidence } from '../lib/opmEvidence.mjs';
import { sameReleaseGroups, yearGap } from '../lib/releaseMatch.mjs';
import { baseTitle, isCompilationTitle, isEditionTitle, isJunkRelease } from '../lib/normalize.mjs';

function log(message) {
  console.log(`[popularity] ${message}`);
}

/** Popularity score. Deezer (album fans, artist fans) and ListenBrainz
 * (album listens, artist listens) carry equal weight, so neither service's
 * audience skew decides the catalog alone. Album signals outweigh artist
 * reach so an obscure album by a famous artist ranks low. */
export function popularityScore({ albumFans, artistFans, lbAlbumListens, lbArtistListens }) {
  const log10 = (value) => Math.log10(1 + Math.max(0, value || 0));
  return 0.5 * log10(albumFans) + 0.25 * log10(artistFans)
    + 0.5 * log10(lbAlbumListens) + 0.25 * log10(lbArtistListens);
}

// Deezer is French: measured on the 2,000-album run, French artists have
// about 6× more Deezer fans per ListenBrainz listen than the global median,
// so their Deezer counts are divided by this factor before scoring.
export const DEEZER_HOME_MARKETS = new Set(['FR', 'BE']);
export const DEEZER_HOME_MARKET_FACTOR = 6;

/** Deezer fan count adjusted for Deezer's home-market overcount. */
export function adjustedDeezerFans(fans, country) {
  const value = Number(fans) || 0;
  return DEEZER_HOME_MARKETS.has(country) ? value / DEEZER_HOME_MARKET_FACTOR : value;
}

// MusicBrainz secondary types that are not studio albums. Soundtrack and
// Mixtape/Street stay: many are landmark albums (Purple Rain, mixtapes).
const EXCLUDED_SECONDARY_TYPES = new Set([
  'Compilation', 'Live', 'Remix', 'DJ-mix', 'Interview', 'Spokenword', 'Audiobook', 'Audio drama', 'Demo', 'Field recording',
]);

/** True when a MusicBrainz release group is not a studio album. */
export function isExcludedReleaseGroup(group) {
  if (!group) return false;
  if (group.type && group.type !== 'Album') return true;
  return String(group.secondary_types || '').split(',').some((type) => EXCLUDED_SECONDARY_TYPES.has(type.trim()));
}

/** Release group a Deezer album belongs to, or null. Among several with the
 * same title, a studio album beats a live/compilation group, then the group
 * from the album's own year wins (Rancid 1993 and 2000) unless hardly anyone
 * plays it (a reissue listed on its own), then listens decide.
 * @param {string} title
 * @param {any[]} releaseGroups
 * @param {{ releaseDate?: string | null, artistName?: string }} [options] */
export function matchReleaseGroup(title, releaseGroups, { releaseDate = null, artistName = '' } = {}) {
  const studio = (group) => (isExcludedReleaseGroup(group) ? 1 : 0);
  const same = sameReleaseGroups(title, releaseGroups, { releaseDate, artistName });
  const mostListens = Math.max(0, ...same.map((group) => group.listens));
  const year = (group) => (group.listens < mostListens * 0.05 ? 1 : yearGap(group, releaseDate));
  return same.sort((a, b) => studio(a) - studio(b) || year(a) - year(b) || b.listens - a.listens)[0] ?? null;
}

/** True when `candidate` should replace `current` for the same base title.
 * The plain edition wins unless a deluxe/remaster has clearly more fans. */
function isPreferredEdition(candidate, current) {
  const candidateIsEdition = isEditionTitle(candidate.title);
  if (candidateIsEdition === isEditionTitle(current.title)) return candidate.fans > current.fans;
  const plain = candidateIsEdition ? current : candidate;
  const edition = candidateIsEdition ? candidate : current;
  const winner = plain.fans >= edition.fans * 0.8 ? plain : edition;
  return winner === candidate;
}

/** Keeps one album per base title (deluxe/remaster editions collapse). */
export function collapseEditions(albums) {
  const byTitle = new Map();
  for (const album of albums) {
    const current = byTitle.get(album.baseTitle);
    if (!current || isPreferredEdition(album, current)) byTitle.set(album.baseTitle, album);
  }
  return [...byTitle.values()];
}

/** Keeps one album per MusicBrainz release: reissues under another title
 * ("Thriller 40") and one release listed on two artist pages collapse. */
export function collapseReleases(albums) {
  const byRelease = new Map();
  for (const album of albums) {
    const key = album.releaseGroup || `deezer:${album.id}`;
    const current = byRelease.get(key);
    if (!current || isPreferredEdition(album, current)) byRelease.set(key, album);
  }
  return [...byRelease.values()];
}

/** Greedy selection by score with at most `cap` albums per artist. */
export function selectWithCap(albums, limit, cap) {
  const perArtist = new Map();
  const chosen = [];
  for (const album of [...albums].sort((a, b) => b.score - a.score)) {
    if (chosen.length >= limit) break;
    const count = perArtist.get(album.artistId) || 0;
    if (count >= cap) continue;
    perArtist.set(album.artistId, count + 1);
    chosen.push(album);
  }
  return chosen;
}

export function readExclusions(file) {
  if (!fs.existsSync(file)) return { deezer: new Set(), itunes: new Set() };
  const exclusions = { deezer: new Set(), itunes: new Set() };
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const match = /^(deezer|itunes):(\d+)$/i.exec(line);
    if (match) exclusions[match[1].toLowerCase()].add(Number(match[2]));
  }
  return exclusions;
}

/** Reads each artist's Deezer albums. An artist is marked done only when
 * Deezer answered; a refused or failed request leaves it for the next run. */
export async function fetchArtistAlbums(store, artists, { fetchList = deezerList, streak = new FailureStreak() } = {}) {
  const pending = artists.filter((artist) => !artist.albums_fetched);
  if (pending.length) log(`Reading albums for ${pending.length} artists…`);
  let done = 0;
  let failed = 0;
  for (const artist of pending) {
    let items;
    try {
      items = await fetchList(`/artist/${artist.deezer_id}/albums`, 100);
    } catch (error) {
      if (!isPermanentMiss(error)) {
        console.warn(`[popularity] albums of ${artist.deezer_id}: ${error.message}`);
        failed += 1;
        streak.failure(error);
        continue;
      }
      items = [];
    }
    streak.success();
    const albums = items
      .filter((item) => item.record_type === 'album'
        && !isJunkRelease(item.title, artist.name)
        && !isCompilationTitle(item.title))
      .map((item) => ({
        id: item.id,
        title: item.title,
        baseTitle: baseTitle(item.title),
        fans: Number(item.fans) || 0,
        releaseDate: item.release_date || null,
        genreId: item.genre_id ?? null,
        explicit: item.explicit_lyrics ? 1 : 0,
        coverXl: item.cover_xl || null,
      }));
    store.transaction(() => {
      for (const album of collapseEditions(albums)) {
        store.run(
          `INSERT INTO albums(deezer_id, artist_deezer_id, artist_name, title, base_title, fans, release_date,
             record_type, genre_id, explicit, cover_xl, is_opm)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'album', ?, ?, ?, ?)
           ON CONFLICT(deezer_id) DO UPDATE SET fans = excluded.fans`,
          album.id, artist.deezer_id, artist.name, album.title, album.baseTitle, album.fans,
          album.releaseDate, album.genreId, album.explicit, album.coverXl, artist.is_opm,
        );
      }
      store.run('UPDATE artists SET albums_fetched = 1 WHERE deezer_id = ?', artist.deezer_id);
    });
    done += 1;
    if (done % 100 === 0) log(`albums read for ${done}/${pending.length} artists`);
  }
  if (failed) log(`Warning: albums of ${failed} artists could not be read; rerun to retry them.`);
}

/** Album details for the selected albums, or for `ids` when given. As with
 * artists, an album is marked done only when Deezer answered. */
export async function fetchDetails(store, { ids = null, fetchOne = deezer, streak = new FailureStreak() } = {}) {
  const wanted = ids && new Set(ids);
  const pending = store.all(`SELECT deezer_id FROM albums WHERE detail_fetched = 0${wanted ? '' : ' AND selected = 1'}`)
    .filter((album) => !wanted || wanted.has(album.deezer_id));
  if (pending.length) log(`Fetching details for ${pending.length} ${wanted ? 'OPM candidate' : 'selected'} albums…`);
  let done = 0;
  let failed = 0;
  for (const { deezer_id: id } of pending) {
    try {
      const detail = await fetchOne(`/album/${id}`);
      store.run(
        `UPDATE albums SET detail_fetched = 1, upc = ?, label = ?, genre_name = ?, nb_tracks = ?,
           release_date = COALESCE(?, release_date), cover_xl = COALESCE(?, cover_xl)
         WHERE deezer_id = ?`,
        detail?.upc || null, detail?.label || null, detail?.genres?.data?.[0]?.name || null,
        detail?.nb_tracks ?? null, detail?.release_date || null, detail?.cover_xl || null, id,
      );
      streak.success();
    } catch (error) {
      if (!isPermanentMiss(error)) {
        console.warn(`[popularity] album ${id}: ${error.message}`);
        failed += 1;
        streak.failure(error);
        continue;
      }
      store.run('UPDATE albums SET detail_fetched = 1 WHERE deezer_id = ?', id);
      streak.success();
    }
    done += 1;
    if (done % 250 === 0) log(`details ${done}/${pending.length}`);
  }
  if (failed) log(`Warning: details of ${failed} albums could not be read; rerun to retry them.`);
}

/** Attaches ListenBrainz listens, original release date and release group
 * to each album of the candidate artists. Recomputed on every run. */
function matchListenBrainz(store, artists) {
  let matched = 0;
  let total = 0;
  store.transaction(() => {
    for (const artist of artists) {
      const groups = artist.mbid
        ? store.all('SELECT * FROM lb_release_groups WHERE artist_mbid = ?', artist.mbid)
        : [];
      for (const album of store.all('SELECT deezer_id, title, release_date FROM albums WHERE artist_deezer_id = ?', artist.deezer_id)) {
        total += 1;
        const group = groups.length ? matchReleaseGroup(album.title, groups, { releaseDate: album.release_date, artistName: artist.name }) : null;
        if (group) matched += 1;
        store.run(
          'UPDATE albums SET lb_listens = ?, original_date = ?, release_group_mbid = ?, is_opm = ? WHERE deezer_id = ?',
          group?.listens ?? null, group?.first_release_date || null, group?.release_group_mbid || null,
          artist.is_opm, album.deezer_id,
        );
      }
    }
  });
  log(`ListenBrainz: matched ${matched}/${total} albums to release groups.`);
}

/** Keeps the OPM candidates whose own details tie them to the Filipino act.
 * Needs labels and barcodes, so it reads the details of every candidate. */
export async function confirmOpmAlbums(store, rows, options = {}) {
  await fetchDetails(store, { ...options, ids: rows.map((row) => row.id) });
  const candidates = new Set(rows.map((row) => row.id));
  const albums = store.all(
    `SELECT deezer_id, artist_deezer_id, artist_name, title, label, upc, release_date, original_date, release_group_mbid
     FROM albums WHERE is_opm = 1`,
  ).filter((album) => candidates.has(album.deezer_id));
  const evidence = opmEvidence(albums);
  const confirmed = rows.filter((row) => evidence.get(row.id));
  const counts = {};
  for (const row of confirmed) counts[evidence.get(row.id)] = (counts[evidence.get(row.id)] || 0) + 1;
  log(`OPM check: ${confirmed.length}/${rows.length} albums confirmed (${Object.entries(counts).map(([key, count]) => `${key} ${count}`).join(', ')}).`);
  return confirmed;
}

export async function popularity(store, plan) {
  // Only artists whose identity and nationality were checked by `enrich`.
  const candidates = store.all('SELECT * FROM artists WHERE enriched = 1 AND nb_fan IS NOT NULL');
  if (!candidates.length) throw new Error('No enriched artists: run the enrich stage first.');
  await fetchArtistAlbums(store, candidates);
  matchListenBrainz(store, candidates);

  const exclusions = readExclusions(plan.exclusionsFile);
  const artistFacts = new Map(candidates.map((row) => [row.deezer_id, row]));
  const candidateRows = store.all(
    `SELECT a.deezer_id, a.artist_deezer_id, a.title, a.fans, a.lb_listens, a.release_group_mbid,
       g.type AS type, g.secondary_types AS secondary_types
     FROM albums a
     LEFT JOIN (SELECT release_group_mbid, MAX(type) AS type, MAX(secondary_types) AS secondary_types
                FROM lb_release_groups GROUP BY release_group_mbid) g ON g.release_group_mbid = a.release_group_mbid`,
  )
    .filter((row) => artistFacts.has(row.artist_deezer_id)
      && !exclusions.deezer.has(row.deezer_id)
      && !isCompilationTitle(row.title)
      && !isExcludedReleaseGroup(row))
    .map((row) => {
      const artist = artistFacts.get(row.artist_deezer_id);
      return {
        id: row.deezer_id,
        artistId: row.artist_deezer_id,
        title: row.title,
        fans: row.fans,
        releaseGroup: row.release_group_mbid,
        isOpm: artist.is_opm === 1,
        score: popularityScore({
          albumFans: adjustedDeezerFans(row.fans, artist.mb_country),
          artistFans: adjustedDeezerFans(artist.nb_fan, artist.mb_country),
          lbAlbumListens: row.lb_listens,
          lbArtistListens: artist.lb_listens,
        }),
      };
    });

  const rows = collapseReleases(candidateRows);
  if (rows.length < candidateRows.length) log(`${candidateRows.length - rows.length} reissues of another candidate album dropped.`);

  const buffer = 1 + plan.selectionBuffer;
  const chosenGlobal = selectWithCap(rows.filter((row) => !row.isOpm), Math.ceil(plan.targetGlobal * buffer), plan.perArtistCap);
  const opmRows = await confirmOpmAlbums(store, rows.filter((row) => row.isOpm));
  const chosenOpm = selectWithCap(opmRows, Math.ceil(plan.targetOpm * buffer), plan.perArtistCap);

  store.transaction(() => {
    store.run('UPDATE albums SET selected = 0');
    for (const row of rows) store.run('UPDATE albums SET score = ? WHERE deezer_id = ?', row.score, row.id);
    for (const row of [...chosenGlobal, ...chosenOpm]) store.run('UPDATE albums SET selected = 1 WHERE deezer_id = ?', row.id);
  });
  log(`Selected ${chosenGlobal.length} global + ${chosenOpm.length} OPM albums (targets ${plan.targetGlobal} + ${plan.targetOpm}, ${Math.round(plan.selectionBuffer * 100)}% spare).`);
  if (chosenOpm.length < plan.targetOpm) {
    log(`Warning: only ${chosenOpm.length} OPM albums available; global albums fill the rest. For more OPM, raise mbArtistPages or OPM playlist depth.`);
  }

  await fetchDetails(store);
}
