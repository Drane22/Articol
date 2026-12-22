// Decides whether two album titles name the same release. Plain string
// similarity is not enough: "Rolling Papers 2" is 95% like "Rolling Papers",
// and two soundtracks can share everything but the film's name.

import { baseTitle, normalizeText } from './normalize.mjs';

const NUMBER_WORDS = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10, xi: 11, xii: 12, xv: 15, xx: 20, xxv: 25, xxx: 30,
};
// Words that vary between spellings of one title.
const FILLER = new Set(['the', 'a', 'an', 'and', 'of', 'und', 'et', 'y', 'vol', 'vols', 'volume', 'pt', 'part', 'act', 'mixtape']);
const SCREEN = '(?:motion picture|movie|film|television|tv|netflix|hbo|game|video game)(?: series)?';
const SOUNDTRACK_PATTERNS = [
  [new RegExp(`\\bmusic from (?:and inspired by )?(?:the )?(?:original )?${SCREEN}(?: soundtrack)?\\b`, 'g'), ' '],
  [new RegExp(`\\b(?:original )?${SCREEN} (?:original )?score\\b`, 'g'), ' score '],
  [new RegExp(`\\b(?:original )?${SCREEN} (?:original )?soundtrack\\b`, 'g'), ' '],
  [/\boriginal score\b/g, ' score '],
  [/\b(?:original soundtrack|ost)\b/g, ' '],
];

// Series names that Philippine labels put before the original title.
const REISSUE_PREFIX = /^(?:sce|re issue series|special collector s edition) /;

/** A title split into its words (joined, filler removed; `ownWords` also
 * leaves out the artist's name) and its numbers. */
export function releaseKey(title, artistName = '') {
  // "(Pt. 2 / Expanded Edition)": keep the part number, drop the edition.
  const base = baseTitle(String(title || '').replace(/ß/g, 'ss').replace(/æ/gi, 'ae').replace(/\((pt\.? \w+) \/ /i, '$1 ('));
  let text = base.replace(REISSUE_PREFIX, '');
  for (const [pattern, replacement] of SOUNDTRACK_PATTERNS) text = text.replace(pattern, replacement);
  if (!text.trim()) text = base;
  const artist = new Set(normalizeText(artistName).split(' '));
  const words = [];
  const numbers = [];
  for (const token of text.replace(/(\d)(?=[a-z])|([a-z])(?=\d)/g, '$1$2 ').split(/\s+/).filter(Boolean)) {
    if (/^\d+$/.test(token)) numbers.push(Number(token));
    else if (NUMBER_WORDS[token]) numbers.push(NUMBER_WORDS[token]);
    else if (!FILLER.has(token)) words.push(token);
  }
  const ownWords = words.filter((word) => !artist.has(word));
  return { base, words: words.join(''), ownWords: (ownWords.length ? ownWords : words).join(''), numbers };
}

/** Edit distance, or `limit + 1` once it is certain to be larger. */
function editDistance(a, b, limit) {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    if (Math.min(...next) > limit) return limit + 1;
    row = next;
  }
  return row[b.length];
}

function sameWords(a, b) {
  if (a === b) return true;
  const shorter = Math.min(a.length, b.length);
  if (shorter < 6 || a[0] !== b[0]) return false;
  const limit = shorter >= 16 ? 2 : 1;
  return editDistance(a, b, limit) <= limit;
}

const yearOf = (date) => Number(String(date || '').slice(0, 4)) || null;

// "Fall '61" and "Fall 1961" agree.
const sameNumbers = (a, b) => a.length === b.length
  && a.every((value, index) => value === b[index] || (Math.max(value, b[index]) > 1900 && Math.abs(value - b[index]) === 1900));

/** True when `title` (released on `releaseDate`) is the release `original`
 * first issued on `originalDate`: same words and same numbers, allowing for
 * spelling, a year in the title, or an anniversary ("Illmatic XX"). */
export function isSameRelease(title, releaseDate, original, originalDate) {
  // Spacing never matters: "Catch Thirty Three" and "Catch Thirtythree".
  if (title.base.replaceAll(' ', '') === original.base.replaceAll(' ', '')) return true;
  if (!title.words) return false;
  if (!sameWords(title.words, original.words) && !sameWords(title.ownWords, original.ownWords)) return false;
  if (sameNumbers(title.numbers, original.numbers)) return true;
  const released = yearOf(releaseDate);
  const first = yearOf(originalDate);
  if (!released || !first) return false;
  // "Vol. 1" may be listed without its number, but only from the same time.
  const onlyOne = (numbers) => numbers.every((value) => value === 1);
  if (onlyOne(title.numbers) && onlyOne(original.numbers)) return Math.abs(released - first) <= 1;
  const extra = title.numbers.at(-1);
  if (!sameNumbers(title.numbers.slice(0, -1), original.numbers)) return false;
  if (extra === released && Math.abs(released - first) <= 1) return true;
  return extra >= 10 && extra % 5 === 0 && Math.abs(released - first - extra) <= 1;
}

const keys = new WeakMap();
function groupKey(group, artistName) {
  if (!keys.has(group)) keys.set(group, releaseKey(group.name ?? group.base_name, artistName));
  return keys.get(group);
}

/** Release groups that name the same release as `title`, exact titles first. */
export function sameReleaseGroups(title, groups, { releaseDate = null, artistName = '' } = {}) {
  const key = releaseKey(title, artistName);
  const exact = groups.filter((group) => groupKey(group, artistName).base === key.base);
  if (exact.length) return exact;
  return groups.filter((group) => isSameRelease(key, releaseDate, groupKey(group, artistName), group.first_release_date));
}

/** How far a group's year is from the album's: 0 when within a year. */
export function yearGap(group, releaseDate) {
  const released = yearOf(releaseDate);
  const first = yearOf(group.first_release_date);
  return released && first && Math.abs(released - first) <= 1 ? 0 : 1;
}

