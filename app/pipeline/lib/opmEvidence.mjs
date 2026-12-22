// Album-level check that an OPM candidate really is by the Filipino act.
//
// Deezer merges same-named artists into one page, so a Filipino artist's
// page can hold foreign albums (Bamboo's carries Swedish children's songs).
// The artist check in `enrich` cannot see that; each album needs evidence
// of its own.

import { baseTitle, normalizeText } from './normalize.mjs';

// A label counts as Filipino once this many different artists have a
// MusicBrainz-confirmed OPM album on it.
export const MIN_LABEL_ARTISTS = 2;

// GS1 barcode prefix assigned to the Philippines.
const PHILIPPINE_BARCODE = /^0*480\d{10}$/;

// Tagalog words with no common use in Spanish, Portuguese, Indonesian or
// English titles, so words such as "sa", "na" and "para" are left out.
const TAGALOG_WORDS = new Set([
  'ang', 'ng', 'mga', 'nang', 'ako', 'ikaw', 'kang', 'wag', 'huwag', 'aking', 'ating', 'iyong',
  'pasko', 'paskong', 'pinoy', 'pilipino', 'pilipinas', 'tayo', 'natin', 'kwento', 'awit', 'puso', 'mahal',
]);

/** Whether a MusicBrainz artist is Filipino: by country, or described as such
 * for acts now based abroad ("Filipino band"). Being born there is not enough. */
export function isFilipinoArtist(artist) {
  return artist?.country === 'PH' || /\bfilipin[oa]\b/i.test(artist?.disambiguation || '');
}

export function hasTagalogTitle(title) {
  return normalizeText(title).split(' ').some((word) => TAGALOG_WORDS.has(word));
}

// Placeholder labels that unrelated artists share.
const GENERIC_LABELS = new Set(['independent', 'independiente', 'indie', 'self released', 'no label', 'unsigned']);

/** Label usable as evidence, or ''. A label that is only the artist's own
 * name proves nothing: every same-named act can have one. */
function labelKey(album) {
  const label = normalizeText(album.label || '');
  return GENERIC_LABELS.has(label) || label === normalizeText(album.artist_name) ? '' : label;
}

/** "Minus One" releases are karaoke backing tracks of an existing album. */
export function isMinusOne(title) {
  return /\bminus one\b/i.test(String(title || ''));
}

const yearOf = (date) => Number(String(date || '').slice(0, 4)) || null;

/** True when the album is in the artist's MusicBrainz discography. A
 * self-titled album matches any same-named act, so its year must agree. */
export function isInDiscography(album) {
  if (!album.release_group_mbid) return false;
  if (baseTitle(album.title) !== baseTitle(album.artist_name)) return true;
  const released = yearOf(album.release_date);
  const original = yearOf(album.original_date);
  return released !== null && original !== null && Math.abs(released - original) <= 1;
}

/**
 * Sorts OPM candidates by the evidence that ties them to the Filipino act.
 * Returns Map(deezer_id → 'discography' | 'barcode' | 'title' | 'label' | null);
 * null means nothing supports the album.
 */
export function opmEvidence(albums) {
  const evidence = new Map();
  const labelArtists = new Map();
  const ownLabels = new Set();
  for (const album of albums) {
    const reason = isMinusOne(album.title) ? null : isInDiscography(album) ? 'discography'
      : PHILIPPINE_BARCODE.test(album.upc || '') ? 'barcode'
        : hasTagalogTitle(album.title) ? 'title'
          : null;
    evidence.set(album.deezer_id, reason);
    const label = labelKey(album);
    if (!reason || !label) continue;
    // By name, not id: one act can have two Deezer pages.
    if (!labelArtists.has(label)) labelArtists.set(label, new Set());
    labelArtists.get(label).add(normalizeText(album.artist_name));
    ownLabels.add(`${album.artist_deezer_id}|${label}`);
  }
  for (const album of albums) {
    const label = labelKey(album);
    if (evidence.get(album.deezer_id) || !label || isMinusOne(album.title)) continue;
    // Shared by several Filipino acts, or already used by this artist.
    if ((labelArtists.get(label)?.size || 0) >= MIN_LABEL_ARTISTS
      || ownLabels.has(`${album.artist_deezer_id}|${label}`)) evidence.set(album.deezer_id, 'label');
  }
  return evidence;
}
