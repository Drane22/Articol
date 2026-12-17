import { describe, it, expect } from 'vitest';
import {
  hexToRgb,
  rgbToLab,
  rgbToHex,
  ciede2000,
  calculateColorSimilarity,
  getColorCategory,
  matchesColorFilter,
  chromaticWeightShare,
  rgbToOklab,
  oklabToRgb,
  hexToOklch,
  oklchToHex,
  getDisplayColor,
  circularHueStats,
  deduplicatePaletteColors,
} from '../src/lib/colorUtils';
import { DominantColor } from '../src/lib/types';

describe('Color Utilities & CIEDE2000', () => {
  it('correctly converts hex to RGB and back', () => {
    const [r, g, b] = hexToRgb('#d02020');
    expect(r).toBe(208);
    expect(g).toBe(32);
    expect(b).toBe(32);
    expect(rgbToHex(r, g, b).toLowerCase()).toBe('#d02020');
  });

  it('converts RGB to CIELAB correctly', () => {
    const [L, a, b] = rgbToLab(255, 255, 255);
    expect(L).toBeCloseTo(100, 0);
    expect(Math.abs(a)).toBeLessThan(1);
    expect(Math.abs(b)).toBeLessThan(1);
  });

  it('converts RGB to OKLab and back correctly', () => {
    const [L, a, b] = rgbToOklab(200, 100, 50);
    const [r, g, bOut] = oklabToRgb(L, a, b);
    expect(Math.abs(r - 200)).toBeLessThanOrEqual(1);
    expect(Math.abs(g - 100)).toBeLessThanOrEqual(1);
    expect(Math.abs(bOut - 50)).toBeLessThanOrEqual(1);
  });

  it('converts hex to OKLCH and back correctly', () => {
    const [L, C, h] = hexToOklch('#e63946');
    expect(L).toBeGreaterThan(0.5);
    expect(C).toBeGreaterThan(0.15);
    expect(h).toBeGreaterThan(0);
    const hex = oklchToHex(L, C, h);
    expect(hex.toLowerCase()).toBe('#e63946');
  });

  it('elevates display color lightness for dark colors on dark backgrounds', () => {
    const darkNavy = '#030b1e';
    const displayNavy = getDisplayColor(darkNavy, true);
    const [L] = hexToOklch(displayNavy);
    expect(L).toBeGreaterThanOrEqual(0.48);
  });

  it('computes circular hue statistics correctly across 0/360 wrap', () => {
    const items = [
      { hue: 10, weight: 1 },
      { hue: 350, weight: 1 },
    ];
    const stats = circularHueStats(items);
    expect(stats.meanHue).toBeCloseTo(0, 1);
    expect(stats.dispersion).toBeLessThan(0.1);
  });

  it('perceptually deduplicates near-duplicate colors', () => {
    const colors = [
      { hex: '#101010', weight: 0.4 },
      { hex: '#121212', weight: 0.3 },
      { hex: '#ff0000', weight: 0.3 },
    ];
    const deduplicated = deduplicatePaletteColors(colors, 10.0);
    expect(deduplicated).toHaveLength(2);
    expect(deduplicated[0].weight).toBeCloseTo(0.7, 4);
    expect(deduplicated[1].hex).toBe('#ff0000');
  });

  it('calculates CIEDE2000 color difference accurately', () => {
    const labRed1 = rgbToLab(220, 20, 20);
    const labRed2 = rgbToLab(210, 25, 25);
    const labBlue = rgbToLab(20, 20, 220);

    const deltaClose = ciede2000(labRed1, labRed2);
    const deltaFar = ciede2000(labRed1, labBlue);

    expect(deltaClose).toBeLessThan(10);
    expect(deltaFar).toBeGreaterThan(30);
  });

  it('categorizes hex colors into color families', () => {
    expect(getColorCategory('#000000')).toBe('black');
    expect(getColorCategory('#ffffff')).toBe('white');
    expect(getColorCategory('#ff0000')).toBe('red');
    expect(getColorCategory('#0000ff')).toBe('blue');
  });

  it('computes color similarity score between palettes', () => {
    const redPalette: DominantColor[] = [{ hex: '#e02020', lab: rgbToLab(224, 32, 32), weight: 1 }];
    const closeRedPalette: DominantColor[] = [{ hex: '#d52525', lab: rgbToLab(213, 37, 37), weight: 1 }];
    const bluePalette: DominantColor[] = [{ hex: '#1020d0', lab: rgbToLab(16, 32, 208), weight: 1 }];

    const simHigh = calculateColorSimilarity(redPalette, closeRedPalette);
    const simLow = calculateColorSimilarity(redPalette, bluePalette);

    expect(simHigh).toBeGreaterThan(0.7);
    expect(simLow).toBeLessThan(0.45);
  });
});

describe('Explore Monochrome filter', () => {
  const swatch = (hex: string, weight: number): DominantColor => ({ hex, weight, lab: [0, 0, 0] });

  it('matches black-and-grey covers', () => {
    const palette = [swatch('#111111', 0.6), swatch('#7a7a7a', 0.3), swatch('#c44b3a', 0.1)];
    expect(chromaticWeightShare(palette)).toBeCloseTo(0.1, 5);
    expect(matchesColorFilter('#18181b', palette)).toBe(true);
  });

  it('rejects colourful covers that only have a large dark area', () => {
    const palette = [swatch('#121212', 0.5), swatch('#8ace00', 0.5)];
    expect(matchesColorFilter('#18181b', palette)).toBe(false);
    expect(matchesColorFilter('#16a34a', palette)).toBe(true);
  });
});
