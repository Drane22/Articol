// Text normalisation and fuzzy matching shared by every pipeline stage.

const EDITION_PATTERN = new RegExp(
  String.raw`\s*[\(\[]\s*(?![^\)\]]*\btaylor['’]?s\s+version)(?:[^\)\]]*\b(?:deluxe|remaster(?:ed)?|expanded|extended|reloaded|anniversary|edition|version|bonus|special|collector'?s?|super|re-?issue|mono|stereo|explicit|clean|edited|remix(?:es)?|tour|platinum|complete|legacy|\d{4}\s*mix)\b[^\)\]]*)[\)\]]`,
  'gi',
);
const DASH_EDITION_PATTERN = /\s+[-–—:]\s+(?:the\s+)?(?:\d+(?:th|st|nd|rd)\s+anniversary|deluxe|remaster(?:ed)?|expanded|special|super deluxe|bonus track|re-?issue)[^]*$/i;

/** Lower-case, accent-free, punctuation-free text for comparisons. */
export function normalizeText(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** Album title without edition / remaster qualifiers. Titles with no Latin
 * letters or digits ("÷", "+", "소녀시대") keep their own characters, so they
 * stay distinct instead of all becoming an empty string. */
export function baseTitle(title) {
  let result = String(title || '');
  for (let pass = 0; pass < 3; pass += 1) {
    const next = result.replace(EDITION_PATTERN, '').replace(DASH_EDITION_PATTERN, '');
    if (next === result) break;
    result = next;
  }
  return normalizeText(result) || result.normalize('NFKC').trim().toLowerCase() || normalizeText(title);
}

/** Title for display: edition qualifiers removed, original casing kept.
 * "ANTI (Deluxe)" → "ANTI"; "Mayonnaise - (15th Anniversary Remaster)" →
 * "Mayonnaise". Falls back to the full title if nothing would remain. */
export function displayTitle(title) {
  const original = String(title || '').trim();
  let result = original;
  for (let pass = 0; pass < 3; pass += 1) {
    const next = result.replace(EDITION_PATTERN, '').replace(DASH_EDITION_PATTERN, '').replace(/\s*[-–—:]\s*$/, '').trim();
    if (next === result) break;
    result = next;
  }
  return result || original;
}

/** True when the title carries an edition qualifier (deluxe, remaster...). */
export function isEditionTitle(title) {
  return baseTitle(title) !== normalizeText(title);
}

function bigrams(text) {
  const compact = ` ${text} `;
  const grams = new Map();
  for (let index = 0; index < compact.length - 1; index += 1) {
    const gram = compact.slice(index, index + 2);
    grams.set(gram, (grams.get(gram) || 0) + 1);
  }
  return grams;
}

/** Sørensen–Dice coefficient on character bigrams, 0..1. */
export function similarity(first, second) {
  const a = normalizeText(first);
  const b = normalizeText(second);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const gramsA = bigrams(a);
  const gramsB = bigrams(b);
  let overlap = 0;
  let total = 0;
  for (const count of gramsA.values()) total += count;
  for (const [gram, count] of gramsB) {
    total += count;
    overlap += Math.min(count, gramsA.get(gram) || 0);
  }
  return total === 0 ? 0 : (2 * overlap) / total;
}

/** Combined title/artist match score used to map iTunes results to albums. */
export function albumMatchScore(candidate, target) {
  const title = Math.max(
    similarity(baseTitle(candidate.title), baseTitle(target.title)),
    similarity(candidate.title, target.title),
  );
  const artist = similarity(candidate.artist, target.artist);
  return 0.6 * title + 0.4 * artist;
}

export const MATCH_THRESHOLD = 0.72;

const JUNK_TITLE_PATTERN = /\b(karaoke|tribute to|in the style of|made famous by|originally performed|lullaby renditions|8[- ]bit|instrumental versions?|backing tracks?|sound ?alike|ringtones?|workout mix|relaxing music|sleep music|white noise)\b/i;
const JUNK_ARTIST_PATTERN = /^(various artists|varios artistas|multi-interpretes|karaoke|the karaoke channel|vitamin string quartet|rockabye baby!?|twinkle twinkle little rock star)$/i;

const COMPILATION_PATTERNS = [
  /\bgreatest hits\b/i,
  /\b(the )?(very )?best of\b/i,
  /\b(the )?hits collection\b/i,
  /\bthe singles\b/i,
  /\bsingles collection\b/i,
  /\b(the )?essentials?\b/i,
  /\banthology\b/i,
  /\b(ultimate|definitive|platinum|immaculate|gold|complete) collection\b/i,
  /^(the )?collection$/i,
  /\bnumber ones\b/i,
  /\bb-sides\b/i,
  /\brarities\b/i,
  /\bretrospective\b/i,
  /(^|\s)#1'?s?(\s|$)/i,          // "#1", "#1s", "30 #1 Hits", "#1 to Infinity"
  /\bgold\b(\s+anniversary edition)?$/i, // "ABBA Gold", "Gold"
];

/** Greatest-hits style compilations: they reuse old artwork and are not
 * studio albums, so the catalog leaves them out. */
export function isCompilationTitle(title) {
  const text = String(title || '');
  return COMPILATION_PATTERNS.some((pattern) => pattern.test(text));
}

/** Filters filler releases that are never "well-known albums". */
export function isJunkRelease(title, artistName) {
  return JUNK_TITLE_PATTERN.test(String(title || '')) || JUNK_ARTIST_PATTERN.test(String(artistName || '').trim());
}

/** UPC spellings to try against iTunes (12-digit UPC-A vs 13-digit EAN). */
export function upcVariants(upc) {
  const digits = String(upc || '').replace(/\D/g, '');
  if (!digits) return [];
  const variants = new Set([digits]);
  if (digits.length === 13 && digits.startsWith('0')) variants.add(digits.slice(1));
  if (digits.length === 12) variants.add(`0${digits}`);
  return [...variants];
}
