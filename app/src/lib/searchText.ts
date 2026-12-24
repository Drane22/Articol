/**
 * Folds accents, case and punctuation so typed queries match stored titles.
 * Must stay identical to `searchText` in `pipeline/stages/load.mjs`, which
 * writes the indexed `search_text` column (a test pins the two together).
 */
export function normalizeSearchText(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    // Recompose: NFKD splits Hangul syllables into jamo.
    .normalize('NFC')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}
