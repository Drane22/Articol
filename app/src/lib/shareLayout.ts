import { hexToOklch, oklchToHex } from './colorUtils';
import { parsePaletteInputColors } from './paletteArtwork';

export interface ShareGround {
  /** Card background. */
  ground: string;
  /** Title color. */
  ink: string;
  /** Artist, year and wordmark color. */
  muted: string;
}

/**
 * The card color, taken from the cover's own palette. A dark cover sits on a
 * pale tint and a pale cover on a deep one, so its edges always read. Palette
 * art is lit against the dark and always gets the deep ground.
 */
export function getShareGround(palette: unknown[] | null | undefined, variant: 'cover' | 'palette'): ShareGround {
  const colors = parsePaletteInputColors(palette).map((color) => {
    const [lightness, chroma, hue] = hexToOklch(color.hex);
    return { lightness, chroma, hue, weight: color.weight ?? 1 };
  });
  const total = colors.reduce((sum, color) => sum + color.weight, 0) || 1;
  const lightness = colors.reduce((sum, color) => sum + color.lightness * color.weight, 0) / total;
  const tint = colors.reduce((best, color) => (
    color.chroma * Math.sqrt(color.weight) > best.chroma * Math.sqrt(best.weight) ? color : best
  ));

  if (variant === 'cover' && lightness < 0.5) {
    const chroma = Math.min(0.032, tint.chroma * 0.3);
    return {
      ground: oklchToHex(0.92, chroma, tint.hue),
      ink: oklchToHex(0.22, chroma, tint.hue),
      muted: oklchToHex(0.44, chroma, tint.hue),
    };
  }
  // Dark yellows turn to mud, so they stay closer to neutral.
  const isYellow = tint.hue > 60 && tint.hue < 125;
  const chroma = Math.min(isYellow ? 0.02 : 0.05, tint.chroma * 0.45);
  return {
    ground: oklchToHex(variant === 'palette' ? 0.19 : 0.25, chroma, tint.hue),
    ink: oklchToHex(0.96, Math.min(0.015, chroma), tint.hue),
    muted: oklchToHex(0.76, Math.min(0.03, chroma), tint.hue),
  };
}

const TITLE_LIMIT = 64;

export function truncateText(value: string, limit = TITLE_LIMIT): string {
  const characters = Array.from(value);
  return characters.length > limit ? `${characters.slice(0, limit - 1).join('').trimEnd()}…` : value;
}

/** Title size in card pixels. Wide scripts take about twice the room of Latin letters. */
export function getShareTitleSize(title: string, format: 'landscape' | 'portrait'): number {
  const units = Array.from(truncateText(title))
    .reduce((sum, character) => sum + (character.codePointAt(0)! > 0x2e7f ? 1.9 : 1), 0);
  if (format === 'landscape') return units <= 16 ? 76 : units <= 34 ? 62 : 50;
  return units <= 19 ? 82 : units <= 26 ? 62 : 48;
}
