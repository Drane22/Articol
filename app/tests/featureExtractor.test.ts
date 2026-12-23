import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { extractVisualFeaturesFromImage } from '../src/lib/featureExtractor';
import { isReliableVisualAnalysis, VERIFIED_VISUAL_ANALYSIS_VERSION } from '../src/lib/visualValidation';
import type { Album } from '../src/lib/types';

describe('dominant hue', () => {
  it('wraps a red just under 360 degrees to 0, so the cover stays usable', async () => {
    const size = 100;
    const pixels = Buffer.alloc(size * size * 3);
    for (let i = 0; i < size * size; i++) {
      pixels[i * 3] = 254;
      pixels[i * 3 + 2] = i < size * 10 ? 1 : 0; // a tenth leans towards 359.8 degrees
    }
    const cover = await sharp(pixels, { raw: { width: size, height: size, channels: 3 } }).png().toBuffer();
    const result = await extractVisualFeaturesFromImage(cover, 'red cover');

    expect(result.features.colorProfile?.dominantHue).toBe(0);
    expect(isReliableVisualAnalysis({
      visualAnalysisStatus: 'analyzed',
      embeddingVersion: VERIFIED_VISUAL_ANALYSIS_VERSION,
      perceptualHash: result.perceptualHash,
      embedding: result.embedding,
      dominantPalette: result.palette,
      visualFeatures: result.features,
    } as Album)).toBe(true);
  });
});
