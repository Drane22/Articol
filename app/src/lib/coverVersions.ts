import { normalizeSearchText } from './searchText';

/**
 * Finds albums that only re-record someone else's: "HIT ME HARD AND SOFT
 * (Piano Version)", "the life of a showgirl, but lofi". Deezer does not label
 * them, so each is judged against the original in the same results. A search
 * naming the cover's own artist or style does not match the original, and so
 * still finds the cover.
 */

export interface Release {
  title: string;
  artistName: string;
  trackCount?: number;
}

/** Says "cover album" by itself, with no original to compare to. */
const COVER_ALBUM = /\b(piano|violin|guitar|cello|sax|saxophone|ukulele|harp|string quartet|instrumental|lo ?fi) covers?\b|\blullaby (versions?|renditions?)\b/;
/** Marks a cover when it follows another artist's title. */
const COVER_WORDING = new RegExp([
  String.raw`\b(covers?|covered|instrumentals?|lullaby|lullabies|lo ?fi|8d|8 bit|432 ?hz|slowed|reverb|sped up|nightcore|music box|karaoke|tribute)\b`,
  // An instrument alone is not enough: "Goldberg Variations (Guitar Arrangement)".
  String.raw`\b(piano|violin|guitar|cello|sax|saxophone|harp) (versions?|renditions?|sessions?|collection|edition)\b`,
  String.raw`\b(on|for|but)( solo)? (piano|violin|guitar|cello|sax|saxophone|harp|synthwave|jazz)\b`,
  String.raw`^ piano\b`,
].join('|'));
/** Marks an artist who covers whole albums under their original titles. */
const COVER_ARTIST = /\b(covers?|piano|lullaby|lullabies|lo ?fi|karaoke|tribute)\b/;
/** Titles that unrelated albums share. */
const SHARED_TITLE = /\b(best of|hits|live|christmas|collection|unplugged|essentials?|anthology|singles|sessions|soundtrack|motion picture|volume|vol)\b/;

/** Shorter titles are repeated by accident too often to judge by. */
const DISTINCT_WORDS = 3;
/** Words that make a repeated title no accident, whatever the track count. */
const UNMISTAKABLE_WORDS = 5;
/**
 * Labelled covers an album needs in the results before an unlabelled album of
 * the same title counts as one more. Without them it is likely a real album:
 * Queen and Blind Guardian both made "A Night at the Opera".
 */
const MUCH_COVERED = 3;

interface Parsed {
  title: string;
  /** The title without "(Deluxe)" and the like. */
  core: string;
  artist: string;
  trackCount?: number;
}

function parse({ title, artistName, trackCount }: Release): Parsed {
  const full = normalizeSearchText(title);
  return {
    title: full,
    core: normalizeSearchText(title.replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')) || full,
    artist: normalizeSearchText(artistName),
    trackCount,
  };
}

/** The same act, or one credited with guests. "Coldplay Piano Covers" is not Coldplay. */
function sameArtist(a: string, b: string): boolean {
  if (a === b) return true;
  if (COVER_ARTIST.test(a) !== COVER_ARTIST.test(b)) return false;
  return ` ${a} `.includes(` ${b} `) || ` ${b} `.includes(` ${a} `);
}

/** The title says so: another artist's title, then "(Piano Version)" or the like. */
function isLabelledCover(album: Parsed, original: Parsed): boolean {
  return album.title.startsWith(`${original.core} `)
    && !SHARED_TITLE.test(original.core)
    && COVER_WORDING.test(album.title.slice(original.core.length))
    && !sameArtist(album.artist, original.artist);
}

/** Another artist's title, repeated as it is. */
function isRepeatedTitle(album: Parsed, original: Parsed): boolean {
  return album.core === original.core
    && original.core.split(' ').length >= DISTINCT_WORDS
    && !SHARED_TITLE.test(original.core)
    && !sameArtist(album.artist, original.artist);
}

/**
 * `found` without its cover versions. `catalog` holds the results that are
 * well-known albums; `found` has the best match first.
 */
export function withoutCoverVersions<T extends Release>(found: T[], catalog: Release[], query: string): T[] {
  const wantsCovers = COVER_ALBUM.test(normalizeSearchText(query));
  const albums = found.map(parse);
  const originals = [...catalog.map(parse), ...albums];

  const labelled = new Set(albums.filter((album) =>
    (!wantsCovers && (COVER_ALBUM.test(album.title) || COVER_ALBUM.test(album.artist)))
    || originals.some((original) => isLabelledCover(album, original)
      || (COVER_ARTIST.test(album.artist) && !COVER_ARTIST.test(original.artist) && isRepeatedTitle(album, original)))));

  /** The first album of this title, when many others in the results cover it. */
  const coveredOriginal = (album: Parsed): Parsed | undefined => {
    const covers = [...labelled].filter((cover) => cover.core === album.core || cover.title.startsWith(`${album.core} `));
    return covers.length < MUCH_COVERED ? undefined : originals.find((other) => other.core === album.core && !labelled.has(other));
  };

  return found.filter((_, index) => {
    const album = albums[index];
    if (labelled.has(album)) return false;
    const original = coveredOriginal(album);
    if (!original || !isRepeatedTitle(album, original)) return true;
    if (album.core.split(' ').length >= UNMISTAKABLE_WORDS) return false;
    // Catalog results carry no track count; the artist's copy in `found` does.
    const sameLength = albums.some((other) => other.artist === original.artist && other.core === album.core
      && other.trackCount !== undefined && other.trackCount === album.trackCount);
    const coveredItBefore = [...labelled].some((cover) => cover.artist === album.artist && cover.title.startsWith(album.core));
    return !sameLength && !coveredItBefore;
  });
}
