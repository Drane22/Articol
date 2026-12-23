import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ShareCardModal } from '../src/components/ShareCardModal';
import type { Album } from '../src/lib/types';

const album = {
  id: '123',
  title: 'Test Record',
  artistName: 'Test Artist',
  artworkUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Music/cover/600x600bb.jpg',
  country: 'PH',
  releaseYear: 2026,
  dominantPalette: [
    { hex: '#071e22', lab: [10, 0, 0], weight: 0.6 },
    { hex: '#f4c095', lab: [75, 0, 0], weight: 0.4 },
  ],
} as Album;

const markup = renderToStaticMarkup(
  <ShareCardModal
    album={album}
    portraitImageUrl="/album/123/share-image?country=PH"
    copied={false}
    onCopyLink={async () => true}
    onClose={() => undefined}
  />,
);

describe('ShareCardModal', () => {
  it('shows the card before the finished image arrives', () => {
    expect(markup).toContain('class="share-card"');
    expect(markup).toContain('cover/600x600bb.jpg');
    expect(markup).toContain('Test Artist');
    expect(markup).toContain('background-color:#071e22');
    expect(markup).toContain('background-color:#f4c095');
  });

  it('offers the cover and the five art styles in one choice', () => {
    expect(markup.match(/type="radio"/g)).toHaveLength(6);
    expect(markup.match(/checked=""/g)).toHaveLength(1);
  });

  it('waits for the image before sharing it, but not to copy the link', () => {
    const disabled = [...markup.matchAll(/<button([^>]*)>(?:(?!<\/button>).)*?<span[^>]*>([^<]+)<\/span><\/button>/g)]
      .map(([, attributes, label]) => [label, attributes.includes('disabled')]);
    expect(disabled).toEqual([['Share image', true], ['Download', true], ['Copy link', false]]);
  });
});
