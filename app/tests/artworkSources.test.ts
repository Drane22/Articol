import { describe, expect, it } from 'vitest';
import { getArtworkSources } from '../src/lib/artworkSources';

describe('responsive artwork sources', () => {
  const apple = 'https://is1-ssl.mzstatic.com/image/thumb/Music/cover/600x600bb.jpg';
  it('serves width variants through the existing proxy, preserving artwork identity', () => {
    const result = getArtworkSources(apple, true);
    expect(decodeURIComponent(result.srcSet!)).toContain('/cover/160x160bb.webp 160w');
    expect(decodeURIComponent(result.srcSet!)).toContain('/cover/1200x1200bb.webp 1200w');
    expect(result.src).toBe(`/api/proxy-image?url=${encodeURIComponent(apple)}`);
  });
  it('serves width variants of Deezer covers', () => {
    const { srcSet } = getArtworkSources('https://cdn-images.dzcdn.net/images/cover/abc/600x600-000000-80-0-0.jpg', false);
    expect(srcSet).toContain('/cover/abc/160x160-000000-80-0-0.jpg 160w');
    expect(srcSet).not.toContain('1200w');
  });
  it('keeps unknown hosts and URL formats intact', () => {
    expect(getArtworkSources('https://example.com/600x600.jpg', false)).toEqual({ src: 'https://example.com/600x600.jpg' });
    expect(getArtworkSources('https://is1-ssl.mzstatic.com/original.jpg', false).srcSet).toBeUndefined();
    expect(getArtworkSources('/local-cover.jpg', false)).toEqual({ src: '/local-cover.jpg' });
  });
});
