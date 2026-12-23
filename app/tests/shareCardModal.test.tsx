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
    copied={false}
    onCopyLink={async () => true}
    onClose={() => undefined}
  />,
);

describe('ShareCardModal', () => {
  it('shows a small poster while the full file is drawn', () => {
    expect(markup).toContain('share-studio__image--waiting');
    expect(markup).toMatch(/src="\/album\/123\/share-image\?country=PH&amp;size=thumb&amp;hide=title%2Cartist%2Cbrand"/);
  });

  it('offers the cover, ten scenes and four sizes', () => {
    expect(markup.match(/name="share-design"/g)).toHaveLength(11);
    expect(markup.match(/name="share-size"/g)).toHaveLength(4);
    expect(markup.match(/checked=""/g)).toHaveLength(5);
  });

  it('opens on the designs where only one set of controls fits', () => {
    expect(markup.match(/aria-pressed="true"[^>]*>([^<]+)/)?.[1]).toBe('Design');
    expect(markup.match(/<fieldset class="is-current"/g)).toHaveLength(1);
  });

  it('starts with every line on and the album title in the field', () => {
    expect(markup.match(/type="checkbox"[^>]*checked=""/g)).toHaveLength(3);
    expect(markup).toMatch(/<input type="text"[^>]*value="Test Record"/);
  });

  it('waits for the image before sharing it, but not to copy the link', () => {
    const disabled = [...markup.matchAll(/<button([^>]*)>(?:(?!<\/button>).)*?<span[^>]*>([^<]+)<\/span><\/button>/g)]
      .map(([, attributes, label]) => [label, attributes.includes('disabled')]);
    expect(disabled).toEqual([['Share image', true], ['Download', true], ['Copy link', false]]);
  });
});
