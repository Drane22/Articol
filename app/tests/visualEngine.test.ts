import { describe, it, expect } from 'vitest';
import { calculateClipSimilarity, calculateCosineSimilarity, CLIP_SIMILARITY_CEILING, CLIP_SIMILARITY_FLOOR, CLIP_SIMILARITY_MODEL, MIN_ART_STYLE_SCORE, MIN_ART_STYLE_SCORE_WITH_CLIP, MIN_BALANCED_SCORE, MIN_BALANCED_SCORE_WITH_CLIP, calculateHammingDistance, calculateMusicScore, calculatePaletteCompatibility, calculateRecommendationConfidence, isPaletteFamilyCompatible, isRecommendationConfidenceEligible, MIN_RECOMMENDATION_CONFIDENCE, rankDistinctRecommendationTiers, rankSimilarAlbums } from '../src/lib/visualEngine';
import { calculateColorSimilarity, hexToRgb, rgbToLab } from '../src/lib/colorUtils';
import { buildVisualDescriptor } from '../src/lib/featureExtractor';
import { Album, ColorProfile, DominantColor, VisualFeatures } from '../src/lib/types';

const features: VisualFeatures = {
  luminance: 0.5, contrast: 0.55, saturation: 0.65, warmCool: 0.2,
  monochromeScore: 0.1, edgeDensity: 0.3, visualEntropy: 0.45,
  symmetryScore: 0.6, centroidX: 0.5, centroidY: 0.5,
  foregroundRatio: 0.55, textRatio: 0.12, textRegionCount: 2,
  portraitProb: 0.2, illustrationProb: 0.4, photographyProb: 0.6,
  abstractProb: 0.3, collageProb: 0.2, minimalismScore: 0.5,
};

function palette(hex: string): DominantColor[] {
  const [r, g, b] = hexToRgb(hex);
  return [{ hex, lab: rgbToLab(r, g, b), weight: 1 }];
}

function colorProfile(hex: string): ColorProfile {
  const [r, g, b] = hexToRgb(hex);
  const rNorm = r / 255;
  const gNorm = g / 255;
  const bNorm = b / 255;
  const max = Math.max(rNorm, gNorm, bNorm);
  const min = Math.min(rNorm, gNorm, bNorm);
  const delta = max - min;
  const saturation = max === 0 ? 0 : delta / max;
  let hue = 0;
  if (delta > 0) {
    hue = max === rNorm
      ? ((gNorm - bNorm) / delta) * 60
      : max === gNorm
        ? ((bNorm - rNorm) / delta + 2) * 60
        : ((rNorm - gNorm) / delta + 4) * 60;
    if (hue < 0) hue += 360;
  }
  return {
    neutralCoverage: saturation < 0.12 ? 1 : 0,
    chromaticCoverage: saturation < 0.12 ? 0 : 1,
    dominantHue: hue,
    hueConcentration: saturation < 0.12 ? 0 : 1,
    meanLightness: rgbToLab(r, g, b)[0] / 100,
    lightnessSpread: 0.15,
  };
}

function descriptor(values: number[]): number[] {
  const vector = Array.from({ length: 512 }, (_, index) => values[index] ?? 0);
  const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  return vector.map((value) => norm > 0 ? value / norm : 0);
}

function album(id: number, artist: string, color: string, embedding: number[], overrides: Partial<Album> = {}): Album {
  return {
    id: `album-${id}`, itunesCollectionId: id, itunesArtistId: id,
    title: `Album ${id}`, normalizedTitle: `album ${id}`,
    artistName: artist, normalizedArtistName: artist.toLowerCase(),
    genre: 'Rock', releaseDate: '2000-01-01', releaseYear: 2000,
    country: 'PH', trackCount: 10, artworkUrl: `https://example.com/${id}.jpg`,
    artworkSource: 'itunes', dominantPalette: palette(color), visualFeatures: { ...features, colorProfile: colorProfile(color) },
    embedding: descriptor(embedding), perceptualHash: (id % 2 ? '1' : '0').repeat(64),
    visualAnalysisStatus: 'analyzed', embeddingVersion: 'visual-grid-v4-palette10', featureExtractionVersion: 'visual-grid-v4-palette10',
    ...overrides,
  };
}

describe('Visual similarity engine', () => {
  it('calculates normalized cosine similarity', () => {
    expect(calculateCosineSimilarity([1, 0], [1, 0])).toBe(1);
    expect(calculateCosineSimilarity([1, 0], [-1, 0])).toBe(0);
  });

  it('builds visual descriptors independently of album metadata', () => {
    const first = buildVisualDescriptor(palette('#d02020'), features, [0.2, -0.1, 0.4]);
    const second = buildVisualDescriptor(palette('#d02020'), { ...features }, [0.2, -0.1, 0.4]);
    expect(first).toEqual(second);
    expect(first).toHaveLength(512);
  });

  it('scores close palettes above severe mismatches', () => {
    const close = calculateColorSimilarity(palette('#d02020'), palette('#c92525'));
    const mismatch = calculateColorSimilarity(palette('#d02020'), palette('#164bd8'));
    expect(close).toBeGreaterThan(mismatch);
    expect(mismatch).toBeLessThan(0.42);
  });

  it('rejects a colorful-to-neutral palette conflict even when both covers contain black', () => {
    const neon = album(100, 'Query Artist', '#e0009a', [1, 0], {
      dominantPalette: [
        ...palette('#e0009a'),
        { hex: '#000000', lab: rgbToLab(0, 0, 0), weight: 0.35 },
      ],
      visualFeatures: {
        ...features,
        colorProfile: {
          neutralCoverage: 0.35, chromaticCoverage: 0.65, dominantHue: 319,
          hueConcentration: 0.92, meanLightness: 0.38, lightnessSpread: 0.22,
        },
      },
    });
    const monochrome = album(1, 'Neutral Artist', '#202020', [1, 0], {
      dominantPalette: [
        ...palette('#202020'),
        { hex: '#000000', lab: rgbToLab(0, 0, 0), weight: 0.35 },
      ],
      visualFeatures: {
        ...features,
        colorProfile: {
          neutralCoverage: 0.90, chromaticCoverage: 0.10, dominantHue: 0,
          hueConcentration: 0, meanLightness: 0.18, lightnessSpread: 0.08,
        },
      },
    });

    expect(calculatePaletteCompatibility(neon, monochrome)).toBeLessThan(0.48);
    expect(rankSimilarAlbums(neon, [monochrome], 'art_style')).toEqual([]);
  });

  it('uses circular hue distance for palette-family compatibility', () => {
    const nearZero = album(100, 'Query Artist', '#ef2020', [1, 0], {
      visualFeatures: {
        ...features,
        colorProfile: {
          neutralCoverage: 0.05, chromaticCoverage: 0.95, dominantHue: 359,
          hueConcentration: 0.9, meanLightness: 0.5, lightnessSpread: 0.2,
        },
      },
    });
    const wrappedRed = album(1, 'Wrapped Red', '#ed2424', [1, 0], {
      visualFeatures: {
        ...features,
        colorProfile: {
          neutralCoverage: 0.05, chromaticCoverage: 0.95, dominantHue: 2,
          hueConcentration: 0.9, meanLightness: 0.5, lightnessSpread: 0.2,
        },
      },
    });
    const blue = album(2, 'Blue Artist', '#164bd8', [1, 0]);

    expect(isPaletteFamilyCompatible(nearZero, wrappedRed)).toBe(true);
    expect(isPaletteFamilyCompatible(nearZero, blue)).toBe(false);
  });

  it('keeps neutral and chromatic palette families separate', () => {
    const neutral = album(100, 'Neutral Artist', '#202020', [1, 0]);
    const chromatic = album(1, 'Chromatic Artist', '#d02020', [1, 0]);

    expect(isPaletteFamilyCompatible(neutral, chromatic)).toBe(false);
  });

  it('returns up to 18 accurate Art Style matches without unrelated filler', () => {
    const query = album(100, 'Query Artist', '#d02020', [1, 0]);
    const candidates = Array.from({ length: 24 }, (_, index) =>
      album(index + 1, `Artist ${index + 1}`, '#cf2222', [1, 0]),
    );

    expect(rankSimilarAlbums(query, candidates, 'art_style', {}, 18)).toHaveLength(18);
    expect(rankSimilarAlbums(query, candidates.slice(0, 5), 'art_style', {}, 18)).toHaveLength(5);
  });

  it('keeps visual and music-led modes distinct without requiring every top result to be unique', () => {
    const query = album(100, 'Query Artist', '#d02020', [1, 0]);
    const visual = album(1, 'Visual Artist', '#ce2020', [1, 0], { genre: 'Jazz', releaseYear: 1970 });
    const balanced = album(2, 'Balanced Artist', '#df2929', [0.8, 0.2], { releaseYear: 2001 });
    const musical = album(3, 'Music Artist', '#5b2abf', [0, 1]);
    const candidates = [visual, balanced, musical];
    const musicScores = { 1: 0, 2: 0.25, 3: 0.95 };

    const artTop = rankSimilarAlbums(query, candidates, 'art_style', musicScores)[0]?.album.itunesCollectionId;
    const balancedTop = rankSimilarAlbums(query, candidates, 'balanced', musicScores)[0]?.album.itunesCollectionId;
    const musicTop = rankSimilarAlbums(query, candidates, 'music_relation', musicScores)[0]?.album.itunesCollectionId;
    expect(artTop).not.toBe(musicTop);
    expect(balancedTop).toBeDefined();
  });

  it('keeps Art Style visual and Music Relation music-led', () => {
    const query = album(100, 'Query Artist', '#d02020', [1, 0]);
    const visualMatch = album(1, 'Visual Artist', '#d02020', [1, 0], { genre: 'Classical', releaseYear: 1950 });
    const musicMatch = album(2, 'Music Artist', '#164bd8', [0, 1], { genre: query.genre, releaseYear: query.releaseYear });

    const artWithoutMusic = rankSimilarAlbums(query, [visualMatch], 'art_style', { 1: 0 })[0];
    const artWithMusic = rankSimilarAlbums(query, [visualMatch], 'art_style', { 1: 1 })[0];
    expect(artWithoutMusic.finalScore).toBe(artWithMusic.finalScore);

    const musicResult = rankSimilarAlbums(query, [visualMatch, musicMatch], 'music_relation', { 1: 0, 2: 0.95 })[0];
    expect(musicResult.album.itunesCollectionId).toBe(2);
    expect(musicResult.finalScore).toBe(musicResult.musicScore);
    expect(musicResult.finalScore).toBeGreaterThan(0.6);
  });

  it('does not invent strong artist affinity when Last.fm evidence is missing', () => {
    const query = album(100, 'Query Artist', '#d02020', [1, 0]);
    const sameMetadata = album(1, 'Other Artist', '#d02020', [1, 0]);
    const withoutApiEvidence = calculateMusicScore(query, sameMetadata, 0);
    const withApiEvidence = calculateMusicScore(query, sameMetadata, 0.9);
    const withoutApiConfidence = calculateRecommendationConfidence(query, sameMetadata, 'music_relation', 0);
    const withApiConfidence = calculateRecommendationConfidence(query, sameMetadata, 'music_relation', 0.9);
    expect(withoutApiEvidence).toBeGreaterThan(0);
    expect(withApiEvidence).toBeGreaterThan(0);
    expect(withoutApiConfidence.finalConfidence).toBeLessThan(withApiConfidence.finalConfidence);
  });

  it('uses evidence coverage for confidence and keeps the threshold boundary inclusive', () => {
    const query = album(100, 'Query Artist', '#d02020', [1, 0]);
    const candidate = album(1, 'Candidate Artist', '#c92525', [1, 0]);
    const confidence = calculateRecommendationConfidence(query, candidate, 'balanced', 0.5);

    expect(confidence.finalConfidence).toBeGreaterThan(0.3);
    expect(confidence.visualConfidence).toBeGreaterThan(0.9);
    expect(confidence.finalConfidence).toBeLessThan(1);
    expect(isRecommendationConfidenceEligible(MIN_RECOMMENDATION_CONFIDENCE)).toBe(true);
    expect(isRecommendationConfidenceEligible(MIN_RECOMMENDATION_CONFIDENCE - 0.001)).toBe(false);
  });

  it('does not report complete-but-poor visual agreement as fully confident', () => {
    const query = album(100, 'Query Artist', '#d02020', [1, 0]);
    const mismatch = album(1, 'Mismatch Artist', '#164bd8', [1, 0]);
    const confidence = calculateRecommendationConfidence(query, mismatch, 'art_style', 0, 0.25);

    expect(confidence.visualConfidence).toBeGreaterThan(0.9);
    expect(confidence.finalConfidence).toBeLessThan(MIN_RECOMMENDATION_CONFIDENCE);
  });

  it('filters candidates with missing mode evidence before MMR', () => {
    const query = album(100, 'Query Artist', '#d02020', [1, 0]);
    const missingPalette = album(1, 'Missing Evidence', '#164bd8', [1, 0], { dominantPalette: [] });
    const valid = album(2, 'Valid Evidence', '#c92525', [1, 0]);

    expect(rankSimilarAlbums(query, [missingPalette, valid], 'art_style').map((result) => result.album.itunesCollectionId)).toEqual([2]);
  });

  it('excludes legacy visual descriptors from visual modes', () => {
    const query = album(100, 'Query Artist', '#d02020', [1, 0]);
    const legacy = album(1, 'Legacy Artist', '#d02020', [1, 0], { embeddingVersion: 'visual-grid-v2' });

    expect(rankSimilarAlbums(query, [legacy], 'art_style')).toEqual([]);
    expect(rankSimilarAlbums(query, [legacy], 'balanced')).toEqual([]);
  });

  it('rejects a severe palette mismatch from Art Style instead of merely ranking it lower', () => {
    const query = album(100, 'Query Artist', '#d02020', [1, 0]);
    const close = album(1, 'Close Artist', '#c92525', [1, 0]);
    const mismatch = album(2, 'Mismatch Artist', '#164bd8', [1, 0]);
    const results = rankSimilarAlbums(query, [mismatch, close], 'art_style');
    const ids = results.map(result => result.album.itunesCollectionId);
    expect(ids[0]).toBe(1); // Close palette ranks first
    expect(ids).not.toContain(2);
  });

  it('lets Art Style prefer a close palette over a metadata-free embedding winner', () => {
    const query = album(100, 'Query Artist', '#d02020', [1, 0]);
    const closePalette = album(1, 'Close Artist', '#c92525', [0, 1]);
    const incompatiblePalette = album(2, 'Incompatible Artist', '#164bd8', [1, 0]);

    const results = rankSimilarAlbums(query, [incompatiblePalette, closePalette], 'art_style');
    expect(results[0].album.itunesCollectionId).toBe(1);
  });

  it('filters selected artists and same-title near-identical covers in every mode', () => {
    const query = album(100, 'Query Artist', '#d02020', [1, 0], { normalizedTitle: 'same title' });
    const sameArtist = album(1, 'Query Artist', '#d02020', [1, 0]);
    const duplicate = album(2, 'Other Artist', '#d02020', [1, 0], { normalizedTitle: 'same title', perceptualHash: query.perceptualHash });
    const valid = album(3, 'Valid Artist', '#d02020', [1, 0]);
    for (const mode of ['art_style', 'balanced'] as const) {
      expect(rankSimilarAlbums(query, [sameArtist, duplicate, valid], mode, { 3: 0.8 }).map(result => result.album.itunesCollectionId)).toEqual([3]);
    }
    expect(rankSimilarAlbums(query, [sameArtist, duplicate, valid], 'music_relation', { 3: 0.8 }).map(result => result.album.itunesCollectionId)).toEqual([1, 3]);
  });

  it('keeps at most one recommendation per artist', () => {
    const query = album(100, 'Query Artist', '#d02020', [1, 0]);
    const results = rankSimilarAlbums(query, [
      album(1, 'Repeat Artist', '#d02020', [1, 0]),
      album(2, 'Repeat Artist', '#d02020', [1, 0]),
      album(3, 'Second Artist', '#d02020', [1, 0]),
    ], 'balanced', { 1: 0.5, 2: 0.5, 3: 0.5 });
    expect(results.filter(result => result.album.normalizedArtistName === 'repeat artist')).toHaveLength(1);
    expect(results).toHaveLength(2);
  });

  it('keeps each ranking mode independent over the same candidate pool', () => {
    const query = album(100, 'Query Artist', '#d02020', [1, 0]);
    const candidates = Array.from({ length: 20 }, (_, index) => album(
      index + 1,
      `Artist ${index}`,
      index < 8 ? '#cf2222' : index < 14 ? '#a94332' : '#6b339d',
      index < 10 ? [1, 0] : [0.4, 0.6],
      { releaseYear: 1985 + index },
    ));
    const musicScores = Object.fromEntries(candidates.map((candidate, index) => [candidate.itunesCollectionId, index / 20]));
    const tiers = rankDistinctRecommendationTiers(query, candidates, musicScores, 6);
    const artIds = new Set(tiers.art_style.map(result => result.album.itunesCollectionId));
    const balancedIds = new Set(tiers.balanced.map(result => result.album.itunesCollectionId));
    const musicIds = new Set(tiers.music_relation.map(result => result.album.itunesCollectionId));
    expect(artIds.size).toBeGreaterThan(0);
    expect(balancedIds.size).toBeGreaterThan(0);
    expect(musicIds.size).toBeGreaterThan(0);
    expect([...artIds]).not.toEqual([...musicIds]);
  });

  it('calculates perceptual hash Hamming distance', () => {
    expect(calculateHammingDistance('1010', '1010')).toBe(0);
    expect(calculateHammingDistance('1010', '0101')).toBe(4);
  });
});

describe('CLIP cover similarity', () => {
  // Unit vector with the given cosine to [1, 0, 0, …].
  const clipAt = (cosine: number) => descriptor([cosine, Math.sqrt(1 - cosine * cosine)]);
  const withClip = (cosine: number, model = CLIP_SIMILARITY_MODEL): Partial<Album> => ({ clipEmbedding: clipAt(cosine), clipModel: model });

  it('rescales raw cosines to the calibrated catalog range', () => {
    const query = clipAt(1);
    expect(calculateClipSimilarity(query, clipAt(CLIP_SIMILARITY_FLOOR))).toBeCloseTo(0, 5);
    expect(calculateClipSimilarity(query, clipAt(CLIP_SIMILARITY_CEILING))).toBeCloseTo(1, 5);
    expect(calculateClipSimilarity(query, clipAt((CLIP_SIMILARITY_FLOOR + CLIP_SIMILARITY_CEILING) / 2))).toBeCloseTo(0.5, 5);
    expect(calculateClipSimilarity(query, clipAt(0.1))).toBe(0);
    expect(calculateClipSimilarity(query, [1, 0])).toBe(0);
  });

  it('lets CLIP separate covers that the other signals score equally, in art_style and balanced', () => {
    const query = album(1, 'Query Artist', '#d02020', [1, 0], withClip(1));
    const close = album(2, 'Close Artist', '#d02020', [1, 0], withClip(0.58));
    const far = album(3, 'Far Artist', '#d02020', [1, 0], withClip(0.32));
    for (const mode of ['art_style', 'balanced'] as const) {
      const ranked = rankSimilarAlbums(query, [far, close], mode, {}, 10);
      expect(ranked.map((item) => item.album.itunesCollectionId)).toEqual([2, 3]);
      expect(ranked[0].finalScore).toBeGreaterThan(ranked[1].finalScore);
      expect(ranked[0].componentScores.clip).toBeGreaterThan(ranked[1].componentScores.clip ?? 1);
    }
  });

  it('uses lower minimum scores only for CLIP-scored pairs', () => {
    expect(MIN_ART_STYLE_SCORE_WITH_CLIP).toBeLessThan(MIN_ART_STYLE_SCORE);
    expect(MIN_BALANCED_SCORE_WITH_CLIP).toBeLessThan(MIN_BALANCED_SCORE);
    const query = album(1, 'Query Artist', '#d02020', [1, 0], withClip(1));
    // A nearby red with an opposite descriptor and CLIP below the floor scores
    // between the two minimums: kept only because the pair is CLIP-scored.
    const weakClip = album(2, 'Other Artist', '#d86030', [-1, 0], withClip(0.1));
    const [result] = rankSimilarAlbums(query, [weakClip], 'art_style', {}, 10);
    expect(result).toBeDefined();
    expect(result.finalScore).toBeGreaterThanOrEqual(MIN_ART_STYLE_SCORE_WITH_CLIP);
    expect(result.finalScore).toBeLessThan(MIN_ART_STYLE_SCORE);
  });

  it('keeps the original scoring when either album lacks CLIP or uses another model', () => {
    const plain = album(1, 'Query Artist', '#d02020', [1, 0]);
    const candidates = [album(2, 'A', '#d02020', [1, 0.2]), album(3, 'B', '#c92525', [1, 0])];
    const before = rankSimilarAlbums(plain, candidates, 'art_style', {}, 10);
    expect(before.length).toBe(2);

    const otherModel = album(1, 'Query Artist', '#d02020', [1, 0], withClip(1, 'ViT-L-14/openai'));
    const withCandidateClip = candidates.map((candidate) => ({ ...candidate, ...withClip(0.9) }));
    for (const [query, pool] of [[plain, withCandidateClip], [otherModel, withCandidateClip]] as const) {
      const after = rankSimilarAlbums(query, [...pool], 'art_style', {}, 10);
      expect(after.map((item) => [item.album.itunesCollectionId, item.finalScore])).toEqual(
        before.map((item) => [item.album.itunesCollectionId, item.finalScore]),
      );
      expect(after.every((item) => item.componentScores.clip === undefined)).toBe(true);
    }
  });
});
