import { afterEach, describe, expect, it } from 'vitest';
import { getSuppliedPaletteShareAlbumData, resolvePaletteShareAlbumData } from '../src/lib/shareImageData';
import { setCatalogQuery } from '../src/lib/db';

afterEach(() => setCatalogQuery(null));

describe('supplied palette share album data', () => {
  it('uses validated page context and parses palette with normalized weights', () => {
    const params = new URLSearchParams({
      title: 'Abbey Road (2019 Mix)',
      artist: 'The Beatles',
      year: '1969',
      palette: '#023436:0.5,#95b8d1:0.3,invalid,#d0c7a5:0.2',
    });

    const data = getSuppliedPaletteShareAlbumData(params, 'PH');
    expect(data).not.toBeNull();
    expect(data?.title).toBe('Abbey Road (2019 Mix)');
    expect(data?.artistName).toBe('The Beatles');
    expect(data?.releaseYear).toBe(1969);
    expect(data?.palette).toEqual([
      { hex: '#023436', weight: 0.5 },
      { hex: '#95b8d1', weight: 0.3 },
      { hex: '#d0c7a5', weight: 0.2 },
    ]);
  });

  it('assigns equal weights when no weights are supplied in query string', () => {
    const params = new URLSearchParams({
      title: 'Abbey Road (2019 Mix)',
      artist: 'The Beatles',
      palette: '#023436,#95b8d1,#d0c7a5',
    });

    const data = getSuppliedPaletteShareAlbumData(params, 'PH');
    expect(data?.palette.map((c) => c.hex)).toEqual(['#023436', '#95b8d1', '#d0c7a5']);
    expect(data?.palette[0].weight).toBeCloseTo(1 / 3, 4);
  });

  it('rejects incomplete context so legacy requests can use the server lookup', () => {
    expect(getSuppliedPaletteShareAlbumData(new URLSearchParams({ title: 'Abbey Road' }), 'PH')).toBeNull();
  });

  it('recovers stored visual features for generated artwork while preserving supplied display metadata', async () => {
    const supplied = getSuppliedPaletteShareAlbumData(new URLSearchParams({
      title: 'Abbey Road (2019 Mix)',
      artist: 'The Beatles',
      year: '1969',
      palette: '#ffffff:0.8,#000000:0.2',
    }), 'PH');
    setCatalogQuery(async (_text, params) => params?.[0] === 1474815798 ? [{
      id: '1474815798', title: 'Abbey Road', artist_name: 'The Beatles', release_year: 1969,
      artwork_url: 'https://example.com/abbey.jpg', artwork_source: 'itunes',
      dominant_palette: [{ hex: '#3a6d8c', lab: [43, -10, -22], weight: 0.6 }, { hex: '#d8c9a8', lab: [81, 1, 15], weight: 0.4 }],
      visual_features: { luminance: 0.5, contrast: 0.4 },
    }] : []);
    const resolved = await resolvePaletteShareAlbumData('1474815798', 'PH', supplied);

    expect(resolved.title).toBe('Abbey Road (2019 Mix)');
    expect(resolved.visualFeatures).toBeDefined();
    expect(resolved.palette.length).toBeGreaterThan(1);
    expect(resolved.palette[0].hex).toBe('#3a6d8c');
  });
});
