// Stage 1b — confirm artist identity and nationality, and collect
// ListenBrainz album popularity with original release dates.
//
// 1. MusicBrainz: exact artist through its link to the Deezer artist page;
//    otherwise a name search that is only trusted when unambiguous.
// 2. Nationality decides the segment: country PH, or described as Filipino
//    → OPM, any other known country → global. This fixes same-name mix-ups from discovery.
// 3. MusicBrainz release groups (albums only) give original release dates
//    and Live/Compilation labels; ListenBrainz's bulk popularity endpoint
//    adds all-time listens per group. Both need no token. Listens weight the
//    score (fixes Deezer's French skew); dates fix reissue years.

import {
  listenbrainzReleaseGroupListens, musicbrainzArtistForDeezer, musicbrainzArtists, musicbrainzReleaseGroups,
} from '../lib/sources.mjs';
import { mapConcurrent } from '../lib/http.mjs';
import { baseTitle, normalizeText } from '../lib/normalize.mjs';
import { isFilipinoArtist } from '../lib/opmEvidence.mjs';

function log(message) {
  console.log(`[enrich] ${message}`);
}

function escapeLucene(value) {
  return String(value).replace(/([+\-&|!(){}[\]^"~*?:\\/])/g, '\\$1');
}

/** Picks an artist from a name search only when the choice is unambiguous.
 * With several exact-name matches, a playlist-confirmed OPM artist may
 * still resolve to the single Filipino candidate. */
export function chooseSearchedArtist(name, candidates, { preferPhilippines = false } = {}) {
  const target = normalizeText(name);
  const exact = candidates.filter((artist) => normalizeText(artist.name) === target);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1 && preferPhilippines) {
    const filipino = exact.filter((artist) => artist.country === 'PH');
    if (filipino.length === 1) return filipino[0];
  }
  return null;
}

async function identify(artist) {
  const linked = await musicbrainzArtistForDeezer(artist.deezer_id);
  if (linked) return { artist: linked, source: 'deezer-link' };
  const candidates = await musicbrainzArtists(`artist:"${escapeLucene(artist.name)}"`, 10);
  const chosen = chooseSearchedArtist(artist.name, candidates, { preferPhilippines: artist.opm_playlist_hits > 0 });
  return chosen ? { artist: chosen, source: 'name-search' } : null;
}

/** Candidate artists: the strongest by Deezer fans in each segment, with a
 * margin so artists demoted by ListenBrainz can be replaced. */
export function enrichCandidates(store, plan) {
  const margin = 1 + plan.enrichMargin;
  return [
    ...store.all(
      'SELECT * FROM artists WHERE is_opm = 0 AND nb_fan IS NOT NULL ORDER BY nb_fan DESC LIMIT ?',
      Math.ceil(plan.globalArtistsNeeded * margin),
    ),
    ...store.all(
      'SELECT * FROM artists WHERE is_opm = 1 AND nb_fan IS NOT NULL ORDER BY nb_fan DESC LIMIT ?',
      // OPM albums need evidence of their own, so far more artists are
      // checked than for global; most of the extra ones are small acts.
      Math.ceil(plan.opmArtistsNeeded * (margin + plan.opmEnrichExtra)),
    ),
  ];
}

export async function enrich(store, plan) {
  // Moving artists between segments changes who the candidates are, so
  // repeat until every current candidate is enriched.
  for (let round = 1; round <= 6; round += 1) {
    const pending = enrichCandidates(store, plan).filter((artist) => !artist.enriched);
    if (!pending.length) {
      log('All candidate artists are enriched.');
      return;
    }
    log(`Round ${round}:`);
    await enrichArtists(store, pending);
  }
}

async function enrichArtists(store, pending) {
  log(`Enriching ${pending.length} artists (MusicBrainz ~1/s, ~${Math.ceil(pending.length * 2.6 / 60)} min)…`);
  let done = 0;
  let identified = 0;
  let movedToOpm = 0;
  let movedToGlobal = 0;

  // Two workers: MusicBrainz calls stay serialised by its limiter while
  // ListenBrainz calls overlap with them.
  let withListens = 0;
  await mapConcurrent(pending, 2, async (artist) => {
    let identity = null;
    try {
      identity = await identify(artist);
    } catch (error) {
      console.warn(`[enrich] MusicBrainz ${artist.name}: ${error.message}`);
    }

    let releaseGroups = [];
    let listens = new Map();
    if (identity) {
      try {
        releaseGroups = await musicbrainzReleaseGroups(identity.artist.id);
      } catch (error) {
        console.warn(`[enrich] MusicBrainz release groups ${artist.name}: ${error.message}`);
      }
      if (releaseGroups.length) {
        try {
          listens = await listenbrainzReleaseGroupListens(releaseGroups.map((group) => group.id));
        } catch (error) {
          console.warn(`[enrich] ListenBrainz ${artist.name}: ${error.message}`);
        }
      }
    }

    const country = identity?.artist.country || null;
    let isOpm = artist.is_opm;
    const filipino = isFilipinoArtist(identity?.artist);
    if (filipino && !isOpm) { isOpm = 1; movedToOpm += 1; }
    if (country && !filipino && isOpm) { isOpm = 0; movedToGlobal += 1; }
    const lbArtistListens = releaseGroups.reduce((sum, group) => sum + (listens.get(group.id) || 0), 0);
    if (lbArtistListens > 0) withListens += 1;

    store.transaction(() => {
      for (const group of releaseGroups) {
        if (!group.id || !group.title) continue;
        store.run(
          `INSERT INTO lb_release_groups(artist_mbid, release_group_mbid, name, base_name, first_release_date, type, secondary_types, listens)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(artist_mbid, release_group_mbid) DO UPDATE SET listens = excluded.listens,
             first_release_date = excluded.first_release_date, type = excluded.type, secondary_types = excluded.secondary_types`,
          identity.artist.id, group.id, group.title, baseTitle(group.title),
          group['first-release-date'] || null, group['primary-type'] || null,
          (group['secondary-types'] || []).join(','), listens.get(group.id) || 0,
        );
      }
      store.run(
        `UPDATE artists SET enriched = 1, mbid = ?, mb_country = ?, mb_area = ?, mb_source = ?, is_opm = ?,
           lb_listens = CASE WHEN ? > 0 THEN ? ELSE lb_listens END
         WHERE deezer_id = ?`,
        identity?.artist.id || null, country, identity?.artist.area?.name || null, identity?.source || null, isOpm,
        lbArtistListens, lbArtistListens, artist.deezer_id,
      );
    });
    if (identity) identified += 1;
    done += 1;
    if (done % 100 === 0) log(`${done}/${pending.length} artists enriched`);
  });

  log(`Done: ${identified}/${pending.length} identified on MusicBrainz, ${withListens} with ListenBrainz listens; ${movedToOpm} moved to OPM, ${movedToGlobal} moved to global.`);
}
