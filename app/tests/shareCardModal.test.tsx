import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ShareCardModal } from '../src/components/ShareCardModal';
import type { Album } from '../src/lib/types';

const album = {
  id: '123',
  title: 'Test Record',
  artistName: 'Test Artist',
  country: 'PH',
  releaseYear: 2026,
  dominantPalette: [
    { hex: '#071e22', lab: [10, 0, 0], weight: 0.6 },
    { hex: '#f4c095', lab: [75, 0, 0], weight: 0.4 },
  ],
} as Album;

describe('ShareCardModal', () => {
  it('starts with a palette-colored loader inside the compact artwork dialog', () => {
    const markup = renderToStaticMarkup(
      <ShareCardModal
        album={album}
        shareUrl="https://articol.example/album/123"
        portraitImageUrl="/album/123/share-image?country=PH"
        copied={false}
        onCopyLink={async () => true}
        onClose={() => undefined}
      />,
    );

    expect(markup).toContain('Preparing the original cover.');
    expect(markup).toContain('Share artwork');
    expect(markup).toContain('Test Record');
    expect(markup).toContain('Test Artist');
    expect(markup).not.toContain('Share studio');
    expect(markup).not.toContain('Two ways to share');
    expect(markup).not.toContain('Instagram-ready image');
    expect(markup).toContain('background-color:#071e22');
    expect(markup).toContain('background-color:#f4c095');
  });
});
