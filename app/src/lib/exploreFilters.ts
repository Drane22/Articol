/**
 * Explore's genre and tone filters, shared by the page (labels, URL ids) and
 * the catalog query (`buildDiscoverQuery`).
 *
 * Genres are families: the catalog mixes iTunes and Deezer genre names
 * ("Hip-Hop/Rap", "Rap/Hip Hop", "Hip-Hop"), so each family lists the ILIKE
 * patterns that cover them.
 */
export interface ExploreGenre {
  id: string;
  label: string;
  /** ILIKE patterns on `albums.genre`; empty for OPM, which has its own column. */
  patterns: readonly string[];
}

export const EXPLORE_GENRES: readonly ExploreGenre[] = [
  { id: 'opm', label: 'OPM', patterns: [] },
  { id: 'pop', label: 'Pop', patterns: ['%pop%'] },
  { id: 'rock', label: 'Rock', patterns: ['%rock%', '%punk%'] },
  { id: 'alternative', label: 'Alternative & Indie', patterns: ['%alternative%', '%indie%'] },
  { id: 'hip-hop', label: 'Hip-Hop & Rap', patterns: ['%hip-hop%', '%hip hop%', '%rap%'] },
  { id: 'rnb', label: 'R&B, Soul & Funk', patterns: ['%r&b%', '%soul%', '%funk%'] },
  { id: 'metal', label: 'Metal', patterns: ['%metal%'] },
  { id: 'electronic', label: 'Electronic & Dance', patterns: ['%electro%', '%dance%', '%house%', '%techno%', '%trance%'] },
  { id: 'jazz', label: 'Jazz & Blues', patterns: ['%jazz%', '%blues%'] },
  { id: 'latin', label: 'Latin', patterns: ['%latin%', '%spanish%', '%mexican%', '%salsa%'] },
  { id: 'country', label: 'Country & Folk', patterns: ['%country%', '%folk%', '%songwriter%'] },
  { id: 'soundtrack', label: 'Soundtrack', patterns: ['%soundtrack%'] },
];

/** Tones are measured from the cover's pixels (colour temperature, lightness). */
export const EXPLORE_TONES = [
  { id: 'warm', label: 'Warm' },
  { id: 'cool', label: 'Cool' },
  { id: 'dark', label: 'Dark' },
  { id: 'light', label: 'Light' },
] as const;

export const EXPLORE_DECADES = ['1950', '1960', '1970', '1980', '1990', '2000', '2010', '2020'] as const;

export function findExploreGenre(value: string | null | undefined): ExploreGenre | null {
  const wanted = (value || '').trim().toLowerCase();
  return EXPLORE_GENRES.find((genre) => genre.id === wanted) ?? null;
}

export function findExploreTone(value: string | null | undefined): (typeof EXPLORE_TONES)[number] | null {
  const wanted = (value || '').trim().toLowerCase();
  return EXPLORE_TONES.find((tone) => tone.id === wanted) ?? null;
}
