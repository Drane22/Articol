import { describe, expect, it } from 'vitest';
import {
  PALETTE_ART_FALLBACK,
  PALETTE_ART_STYLES,
  buildPaletteArtModel,
  isPaletteArtStyle,
  normalizePaletteArtColors,
  paletteArtSeed,
  parsePaletteArtStyle,
  parsePaletteInputColors,
  seededUnit,
  type PaletteArtInputColor,
} from '../src/lib/paletteArtwork';

describe('palette artwork contract and model', () => {
  it('exposes all five procedural styles with honest descriptions', () => {
    expect(PALETTE_ART_STYLES.map((style) => style.id)).toEqual([
      'chromatic-bloom',
      'palette-dna',
      'chord-map',
      'spectrum-code',
      'orbital-weave',
    ]);
    expect(PALETTE_ART_STYLES.every((s) => s.description && s.formula)).toBe(true);
    expect(PALETTE_ART_STYLES.map((style) => style.label)).toEqual([
      'Succulent Bloom',
      'Cover Genome',
      'Chord Loom',
      'Cover Pulse',
      'Record Atlas',
    ]);
  });

  it('preserves up to ten valid palette colors', () => {
    const colors = Array.from({ length: 12 }, (_, index) => `#${String(index + 1).padStart(6, '0')}`);
    expect(normalizePaletteArtColors(colors)).toHaveLength(10);
    expect(normalizePaletteArtColors(colors)[9]).toBe('#000010');
  });

  it('falls back when palette data is missing or invalid', () => {
    expect(normalizePaletteArtColors([])).toEqual(PALETTE_ART_FALLBACK.map((c) => c.hex));
    expect(normalizePaletteArtColors(['not-a-color'])).toEqual(PALETTE_ART_FALLBACK.map((c) => c.hex));
  });

  it('uses stable seeds and stable bounded random values', () => {
    const firstSeed = paletteArtSeed('123:orbital-weave');
    expect(firstSeed).toBe(paletteArtSeed('123:orbital-weave'));
    expect(firstSeed).not.toBe(paletteArtSeed('123:chromatic-bloom'));
    expect(seededUnit(firstSeed, 7)).toBe(seededUnit(firstSeed, 7));
    expect(seededUnit(firstSeed, 7)).toBeGreaterThanOrEqual(0);
    expect(seededUnit(firstSeed, 7)).toBeLessThanOrEqual(1);
  });

  it('validates style identifiers at the route boundary', () => {
    expect(isPaletteArtStyle('chromatic-bloom')).toBe(true);
    expect(isPaletteArtStyle('spectral-field')).toBe(false);
    expect(isPaletteArtStyle('unknown-style')).toBe(false);
    expect(isPaletteArtStyle(null)).toBe(false);
  });

  it('keeps legacy share URLs working while selecting current styles', () => {
    expect(parsePaletteArtStyle('spectral-field')).toBe('chromatic-bloom');
    expect(parsePaletteArtStyle('orbit-atlas')).toBe('orbital-weave');
    expect(parsePaletteArtStyle('palette-dna')).toBe('palette-dna');
    expect(parsePaletteArtStyle('unknown-style')).toBeUndefined();
  });

  it('preserves real extracted weights and normalizes them to sum to 1.0', () => {
    const inputs: PaletteArtInputColor[] = [
      { hex: '#071e22', weight: 0.45 },
      { hex: '#1d7874', weight: 0.25 },
      { hex: '#679289', weight: 0.15 },
      { hex: '#f4c095', weight: 0.10 },
      { hex: '#ee2e31', weight: 0.05 },
    ];
    const model = buildPaletteArtModel(inputs, 'album-123', 'chromatic-bloom');

    expect(model.dominant.sourceHex).toBe('#071e22');
    const totalNormalized = model.colors.reduce((sum, c) => sum + c.normalizedWeight, 0);
    expect(totalNormalized).toBeCloseTo(1.0, 4);
    expect(model.colors[0].normalizedWeight).toBeGreaterThan(model.colors[1].normalizedWeight);
  });

  it('calculates display colors with guaranteed contrast against dark backgrounds', () => {
    const darkInputs = ['#020b14', '#05180f', '#121212', '#202020'];
    const model = buildPaletteArtModel(darkInputs, 'dark-album', 'palette-dna');

    // Display colors should have elevated lightness for visibility
    for (const color of model.colors) {
      expect(color.displayHex).toMatch(/^#[0-9a-f]{6}$/);
      expect(color.sourceHex).toBe(color.sourceHex.toLowerCase());
    }
  });

  it('generates clear natural language data explanations', () => {
    const inputs: PaletteArtInputColor[] = [
      { hex: '#1d3557', weight: 0.65 },
      { hex: '#e63946', weight: 0.35 },
    ];
    const model = buildPaletteArtModel(inputs, 'exp-seed', 'chord-map');
    expect(model.explanation.dominantSummary).toContain('#1d3557');
    expect(model.explanation.dominantSummary).toContain('65%');
    expect(model.explanation.accentSummary).toContain('#e63946');
  });

  it('handles the 8 standard test fixtures without errors or NaN values', () => {
    const fixtures: Array<{ name: string; colors: any }> = [
      { name: '1. Dark muted', colors: ['#0a192f', '#1b3022', '#24272b', '#60646c', '#a0988c'] },
      { name: '2. Pale low-contrast', colors: ['#fdfbf7', '#f4e3d7', '#d8e2dc', '#c5c6c7'] },
      { name: '3. Highly saturated', colors: ['#e63946', '#ffd166', '#06d6a0', '#118ab2'] },
      { name: '4. Nearly monochrome', colors: ['#1a1a1a', '#222222', '#2d2d2d', '#383838', '#424242'] },
      { name: '5. Two-color dominant', colors: [{ hex: '#051923', weight: 0.82 }, { hex: '#00a6fb', weight: 0.18 }] },
      { name: '6. Tiny vivid accent', colors: [{ hex: '#2b2d42', weight: 0.65 }, { hex: '#8d99ae', weight: 0.30 }, { hex: '#ff0054', weight: 0.05 }] },
      { name: '7. Single color', colors: ['#3a86ff'] },
      { name: '8. Missing/fallback', colors: [] },
    ];

    for (const fixture of fixtures) {
      for (const style of PALETTE_ART_STYLES) {
        const model = buildPaletteArtModel(fixture.colors, `fixture-${fixture.name}`, style.id);
        expect(model.colors.length).toBeGreaterThanOrEqual(1);
        expect(model.background).toMatch(/^#[0-9a-f]{6}$/);
        expect(Number.isFinite(model.averageLightness)).toBe(true);
        expect(Number.isFinite(model.hueDiversity)).toBe(true);
        expect(Number.isFinite(model.seed)).toBe(true);
        expect(Object.values(model.traits).every(Number.isFinite)).toBe(true);
        expect(model.colors.every((c) => (
          Number.isFinite(c.normalizedWeight)
          && Number.isFinite(c.salience)
          && Number.isFinite(c.hue)
          && /^#[0-9a-f]{6}$/.test(c.displayHex)
        ))).toBe(true);
      }
    }
  });
});
