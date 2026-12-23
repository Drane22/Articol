import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { buildPaletteArtModel, PALETTE_ART_STYLES } from '../src/lib/paletteArtwork';
import { drawPosterScene } from '../src/lib/posterScenes';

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

/** An upright and a wide sheet, as posterLayout.ts places them. */
const FRAMES = [
  { w: 1080, h: 1350, cx: 540, cy: 540, r: 500 },
  { w: 1920, h: 1080, cx: 1267, cy: 540, r: 497 },
];

describe.each(TEST_FIXTURES)('poster scenes with the palette $name', ({ name, palette }) => {
  it.each(PALETTE_ART_STYLES)('$id covers the whole sheet and has something to see', async ({ id }) => {
    const model = buildPaletteArtModel(palette, name, id);
    for (const frame of FRAMES) {
      const body = drawPosterScene(id, model, frame);
      expect(body).not.toMatch(/NaN|undefined|Infinity/);
      expect(drawPosterScene(id, model, frame)).toBe(body);
      const { data, info } = await sharp(Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${frame.w / 4}" height="${frame.h / 4}" viewBox="0 0 ${frame.w} ${frame.h}">${body}</svg>`,
      ), { unlimited: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      let bare = 0;
      for (let offset = 3; offset < data.length; offset += info.channels) if (data[offset] < 250) bare += 1;
      // Rounding can leave the last row or column half covered.
      expect(bare / (info.width * info.height)).toBeLessThan(0.01);
      const { channels } = await sharp(data, { raw: info }).removeAlpha().greyscale().stats();
      expect(channels[0].stdev).toBeGreaterThan(8);
    }
  }, 15_000);
});
