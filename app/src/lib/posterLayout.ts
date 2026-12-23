import { hexToOklch, oklchToHex } from './colorUtils';
import { parsePaletteInputColors } from './paletteArtwork';

/**
 * Poster sizes and type. A layout is measured in poster units (a post is 1080
 * units wide) and scaled to the file's pixels, so a print is the post drawn
 * larger, not a different design.
 */
export const POSTER_FORMATS = {
  post: { width: 1080, height: 1350, units: 1080 },
  story: { width: 1080, height: 1920, units: 1080 },
  /** 8 x 10 inches at 300 dots an inch. */
  print: { width: 2400, height: 3000, units: 1080 },
  desktop: { width: 2560, height: 1440, units: 1920 },
  /** The picture beside a pasted link. */
  link: { width: 1200, height: 630, units: 1500 },
  /** The post, small, for the dialog's picker and first preview. */
  thumb: { width: 324, height: 405, units: 1080 },
} as const;

export type PosterFormat = keyof typeof POSTER_FORMATS;

/** The sizes offered for download. */
export const DOWNLOAD_FORMATS = ['post', 'story', 'print', 'desktop'] as const;
export type DownloadFormat = (typeof DOWNLOAD_FORMATS)[number];

export function parsePosterFormat(value: string | null | undefined): PosterFormat {
  return value && Object.hasOwn(POSTER_FORMATS, value) ? value as PosterFormat : 'post';
}

/** The lines a reader can take off a poster. The year goes with the artist. */
export const POSTER_PARTS = ['title', 'artist', 'brand'] as const;
export type PosterPart = (typeof POSTER_PARTS)[number];

export interface PosterText {
  /** Replaces the album title. */
  heading?: string;
  hide?: readonly PosterPart[];
}

export const MAX_HEADING_LENGTH = 90;

export function parsePosterText(params: URLSearchParams): PosterText {
  const hide = (params.get('hide') || '').split(',');
  return {
    heading: (params.get('heading') || '').trim().slice(0, MAX_HEADING_LENGTH) || undefined,
    hide: POSTER_PARTS.filter((part) => hide.includes(part)),
  };
}

/** Advance widths of characters 32-126 in hundredths of an em, from the font files. */
const TITLE_WIDTHS = '23 27 36 62 62 81 77 19 28 28 39 57 24 33 24 39 62 62 62 62 62 62 62 62 62 62 27 28 57 57 57 49 90 75 68 71 79 69 63 78 85 37 42 78 64 105 78 81 66 81 72 58 74 80 73 105 75 72 67 30 39 30 57 41 50 53 60 48 61 50 38 52 61 29 27 59 28 90 61 58 61 59 43 43 39 59 58 81 57 57 49 29 22 29 57'.split(' ').map(Number);
const ARTIST_WIDTHS = '18 34 46 87 65 102 77 29 35 35 52 64 33 57 35 48 72 39 60 61 65 62 60 55 63 60 35 37 64 64 64 56 93 69 69 78 74 60 58 81 73 27 39 67 54 87 74 88 65 88 65 65 53 71 68 101 64 65 58 38 48 38 64 64 37 58 67 61 67 61 40 66 59 25 25 57 25 92 59 65 67 67 36 51 41 59 55 86 54 57 47 37 36 37 64'.split(' ').map(Number);
export const TITLE_SPACING = -0.022;
export const TITLE_LEADING = 0.94;
export const TITLE_GAP = 12;

function measure(text: string, widths: number[], spacing: number): number {
  // An accented letter is as wide as its base letter.
  return Array.from(text.normalize('NFD').replace(/[\u0300-\u036f]/g, '')).reduce((sum, character) => {
    const code = character.codePointAt(0)!;
    return sum + (code > 0x2e7f ? 1.02 : (widths[code - 32] ?? 66) / 100) + spacing;
  }, 0);
}

function truncate(value: string, limit: number): string {
  const characters = Array.from(value);
  return characters.length > limit ? `${characters.slice(0, limit - 1).join('').trimEnd()}…` : value;
}

/** Pieces a line can break between: words, or single characters of scripts without spaces. */
function pieces(title: string): string[] {
  return title.split(/\s+/).filter(Boolean).flatMap((word, index) => {
    const parts = word.match(/[\u2e80-\uffef\u{1f000}-\u{3ffff}]|[^\u2e80-\uffef\u{1f000}-\u{3ffff}]+/gu) ?? [word];
    return parts.map((part, position) => (index && !position ? ` ${part}` : part));
  });
}

function breakLines(title: string, em: number): string[] | null {
  const lines: string[] = [];
  let line = '';
  for (const piece of pieces(title)) {
    if (measure(piece.trim(), TITLE_WIDTHS, TITLE_SPACING) > em) return null;
    if (line && measure(line + piece, TITLE_WIDTHS, TITLE_SPACING) > em) {
      lines.push(line);
      line = piece.trimStart();
    } else line += piece;
  }
  return line ? [...lines, line] : lines;
}

/** The largest title that fits, with its line breaks. */
export function fitTitle(title: string, maxWidth: number, maxHeight: number, maxSize: number): { size: number; lines: string[] } {
  const text = truncate(title.trim() || 'Untitled', MAX_HEADING_LENGTH);
  const minSize = 52;
  for (let size = maxSize; size >= minSize; size -= 2) {
    const lines = breakLines(text, (maxWidth * 0.985) / size);
    if (!lines || lines.length > 4 || lines.length * size * TITLE_LEADING > maxHeight) continue;
    // Narrow the column while the line count holds, so no word is left alone.
    let balanced = lines;
    for (let em = maxWidth / size; em > 1; em -= 0.1) {
      const narrower = breakLines(text, em);
      if (!narrower || narrower.length > lines.length) break;
      balanced = narrower;
    }
    return { size, lines: balanced };
  }
  // One endless word, or too many: cut it to a single line.
  const characters = Array.from(text);
  while (characters.length > 1 && measure(`${characters.join('')}…`, TITLE_WIDTHS, TITLE_SPACING) > maxWidth / minSize) characters.pop();
  return { size: minSize, lines: [`${characters.join('').trimEnd()}…`] };
}

export interface PosterLayout {
  /** Poster size in units. */
  w: number;
  h: number;
  /** Where the art gathers, clear of the title. */
  cx: number;
  cy: number;
  r: number;
  text: { left: number; bottom: number; width: number };
  title: { size: number; lines: string[] };
  artist: { size: number; text: string };
  metaSize: number;
  /** Height of the whole text block; 0 when nothing is printed. */
  textHeight: number;
  shows: Record<PosterPart, boolean>;
  /** Neither title nor artist: the art takes the middle of the sheet. */
  isBare: boolean;
}

export function getPosterLayout(format: PosterFormat, title: string, artist: string, variant: 'cover' | 'palette', wording: PosterText = {}): PosterLayout {
  const { width, height, units } = POSTER_FORMATS[format];
  const w = units;
  const h = Math.round((height / width) * units);
  const isWide = w > h;
  const isTall = h / w > 1.5;
  const isCover = variant === 'cover';
  const isShown = (part: PosterPart) => !wording.hide?.includes(part);
  const shows = { title: isShown('title'), artist: isShown('artist'), brand: isShown('brand') };
  const isBare = !shows.title && !shows.artist;
  const margin = isWide ? 92 : 68;
  const text = {
    left: margin,
    // Phones cover the foot of a story with their own buttons.
    bottom: h - (isTall ? 210 : isWide ? 92 : 62),
    width: isWide ? (isCover ? w - h - margin * 2 : Math.round(w * 0.5)) : w - margin * 2,
  };
  const artistText = truncate(artist.trim(), 48);
  const wordmark = 0;
  const artistSize = Math.max(38, Math.min(76, Math.floor((text.width - wordmark) / measure(artistText || ' ', ARTIST_WIDTHS, -0.01))));
  const metaSize = 52;
  // A cover card shows the whole sleeve, so its title gets the room below it.
  const titleHeight = isWide ? h * 0.52 : isTall ? 420 : isCover ? 150 : 330;
  const fitted = shows.title
    ? fitTitle(wording.heading || title, text.width, titleHeight, isWide ? 210 : isTall ? 236 : isCover ? 150 : 224)
    : { size: 0, lines: [] };
  const textHeight = fitted.lines.length * fitted.size * TITLE_LEADING
    + (shows.title && (shows.artist || shows.brand) ? TITLE_GAP : 0)
    + (shows.artist ? artistSize * 1.2 : 0)
    + (shows.artist || shows.brand ? metaSize * 1.25 : 0);
  return {
    w, h, text, title: fitted, artist: { size: artistSize, text: artistText }, metaSize, textHeight, shows, isBare,
    cx: isWide && !isBare ? w * 0.66 : w / 2,
    cy: isWide || isBare ? h / 2 : h * 0.4,
    r: isWide ? h * 0.46 : 500,
  };
}

/** The deep color the foot of a poster settles into, and the ink printed on it. */
export function getPosterGround(palette: unknown[] | null | undefined): { ground: string; ink: string; muted: string } {
  const colors = parsePaletteInputColors(palette).map((color) => {
    const [, chroma, hue] = hexToOklch(color.hex);
    return { chroma, hue, weight: color.weight ?? 1 };
  });
  const tint = colors.reduce((best, color) => (
    color.chroma * Math.sqrt(color.weight) > best.chroma * Math.sqrt(best.weight) ? color : best
  ));
  // Dark yellows turn to mud, so they stay closer to neutral.
  const isYellow = tint.hue > 60 && tint.hue < 125;
  const chroma = Math.min(isYellow ? 0.025 : 0.06, tint.chroma * 0.5);
  return {
    ground: oklchToHex(0.14, chroma, tint.hue),
    ink: oklchToHex(0.98, Math.min(0.012, chroma), tint.hue),
    muted: oklchToHex(0.9, Math.min(0.025, chroma), tint.hue),
  };
}
