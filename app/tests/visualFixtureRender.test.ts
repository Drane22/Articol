import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { PALETTE_ART_STYLES, type PaletteArtStyle } from '../src/lib/paletteArtwork';
import { renderPaletteArtworkDataUrl } from '../src/lib/renderPaletteArt';

const TEST_FIXTURES = [
  {
    name: '1_dark_muted',
    palette: [
      { hex: '#0a192f', weight: 0.35 },
      { hex: '#1b3022', weight: 0.25 },
      { hex: '#24272b', weight: 0.20 },
      { hex: '#60646c', weight: 0.12 },
      { hex: '#a0988c', weight: 0.08 },
    ],
  },
  {
    name: '2_pale_low_contrast',
    palette: [
      { hex: '#fdfbf7', weight: 0.40 },
      { hex: '#f4e3d7', weight: 0.30 },
      { hex: '#d8e2dc', weight: 0.20 },
      { hex: '#c5c6c7', weight: 0.10 },
    ],
  },
  {
    name: '3_highly_saturated',
    palette: [
      { hex: '#e63946', weight: 0.35 },
      { hex: '#ffd166', weight: 0.25 },
      { hex: '#06d6a0', weight: 0.22 },
      { hex: '#118ab2', weight: 0.18 },
    ],
  },
  {
    name: '4_nearly_monochrome',
    palette: [
      { hex: '#1a1a1a', weight: 0.30 },
      { hex: '#222222', weight: 0.25 },
      { hex: '#2d2d2d', weight: 0.20 },
      { hex: '#383838', weight: 0.15 },
      { hex: '#424242', weight: 0.10 },
    ],
  },
  {
    name: '5_two_color_dominant',
    palette: [
      { hex: '#051923', weight: 0.82 },
      { hex: '#00a6fb', weight: 0.18 },
    ],
  },
  {
    name: '6_tiny_vivid_accent',
    palette: [
      { hex: '#2b2d42', weight: 0.65 },
      { hex: '#8d99ae', weight: 0.30 },
      { hex: '#ff0054', weight: 0.05 },
    ],
  },
  {
    name: '7_single_valid_color',
    palette: ['#3a86ff'],
  },
  {
    name: '8_missing_or_invalid',
    palette: [],
  },
];

describe('Visual Fixture Render Validation (All 8 Fixtures x 5 Styles)', () => {
  for (const fixture of TEST_FIXTURES) {
    describe(`Fixture: ${fixture.name}`, () => {
      it.each(PALETTE_ART_STYLES)('successfully renders and rasters $id through Sharp', async ({ id }) => {
        const dataUrl = await renderPaletteArtworkDataUrl({
          colors: fixture.palette,
          artStyle: id as PaletteArtStyle,
          seed: `fixture-${fixture.name}`,
          size: 400,
        });

        expect(dataUrl.startsWith('data:image/png;base64,')).toBe(true);
        const base64Data = dataUrl.replace('data:image/png;base64,', '');
        const pngBuffer = Buffer.from(base64Data, 'base64');
        expect(pngBuffer.length).toBeGreaterThan(1000);

        const metadata = await sharp(pngBuffer).metadata();
        expect(metadata.width).toBe(400);
        expect(metadata.height).toBe(400);
        expect(metadata.format).toBe('png');
      }, 15000);
    });
  }
});
