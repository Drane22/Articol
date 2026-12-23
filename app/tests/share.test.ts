import { describe, expect, it } from 'vitest';
import {
  getAbsoluteUrl,
  getAlbumPosterPath,
  getAlbumShareFilename,
  getAlbumShareImagePath,
  getAlbumSharePath,
  isShareCancellation,
  supportsNativeFileShare,
} from '../src/lib/share';

describe('share URL contract', () => {
  it('normalizes storefronts for the album page and both image paths', () => {
    expect(getAlbumSharePath('123', 'us')).toBe('/album/123?country=US');
    expect(getAlbumShareImagePath('123', 'us')).toBe('/album/123/opengraph-image?country=US');
    expect(getAlbumPosterPath('123', 'us')).toBe('/album/123/share-image?country=US');
    expect(getAlbumPosterPath('123', 'us', { size: 'story' })).toBe('/album/123/share-image?country=US&size=story');
    expect(getAlbumPosterPath('123', 'us', { text: { heading: 'For Ana & Leo', hide: ['artist', 'brand'] } }))
      .toBe('/album/123/share-image?country=US&heading=For+Ana+%26+Leo&hide=artist%2Cbrand');
    expect(getAlbumPosterPath('123', 'us', { text: { heading: '', hide: [] } })).toBe('/album/123/share-image?country=US');
    expect(getAlbumPosterPath('123', 'us', {
      style: 'orbital-weave',
    })).toBe('/album/123/share-image?country=US&variant=palette&style=orbital-weave');
  });

  it('carries authoritative album context for generated palette artwork', () => {
    const path = getAlbumPosterPath('123', 'ph', {
      style: 'spectrum-code',
      album: {
        title: 'Abbey Road (2019 Mix)',
        artistName: 'The Beatles',
        releaseYear: 1969,
        palette: ['#023436', '#95b8d1', '#d0c7a5'],
      },
    });
    const params = new URL(path, 'https://articol.example').searchParams;

    expect(params.get('title')).toBe('Abbey Road (2019 Mix)');
    expect(params.get('artist')).toBe('The Beatles');
    expect(params.get('year')).toBe('1969');
    expect(params.get('palette')).toBe('#023436,#95b8d1,#d0c7a5');
  });

  it('builds crawler-safe absolute URLs from a site origin', () => {
    expect(getAbsoluteUrl('/album/123?country=PH', 'https://articol.example')).toBe(
      'https://articol.example/album/123?country=PH',
    );
  });

  it('names files safely for any filesystem', () => {
    expect(getAlbumShareFilename('BALLADS 1 / Deluxe', 'Joji')).toBe(
      'articol-joji-ballads-1-deluxe.jpg',
    );
    expect(getAlbumShareFilename('BALLADS 1 / Deluxe', 'Joji', 'palette-orbital-weave')).toBe(
      'articol-joji-ballads-1-deluxe-palette-orbital-weave.jpg',
    );
  });

  it('uses native file sharing only when share and canShare accept files', () => {
    const files = [{} as File];
    expect(supportsNativeFileShare({ share: async () => undefined, canShare: () => true }, files)).toBe(true);
    expect(supportsNativeFileShare({ share: async () => undefined }, files)).toBe(false);
    expect(supportsNativeFileShare({ share: async () => undefined, canShare: () => false }, files)).toBe(false);
    expect(supportsNativeFileShare({
      share: async () => undefined,
      canShare: () => { throw new Error('unsupported payload'); },
    }, files)).toBe(false);
  });

  it('treats only native-share aborts as silent cancellation', () => {
    expect(isShareCancellation({ name: 'AbortError' })).toBe(true);
    expect(isShareCancellation(new Error('network failed'))).toBe(false);
    expect(isShareCancellation(null)).toBe(false);
  });
});
