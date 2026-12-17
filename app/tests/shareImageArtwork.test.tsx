import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ImageResponse } from 'next/og';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { ShareImageArtwork } from '../src/components/ShareImageArtwork';
import { PALETTE_ART_STYLES } from '../src/lib/paletteArtwork';
import { renderPaletteArtworkDataUrl } from '../src/lib/renderPaletteArt';
import type { ShareAlbumData } from '../src/lib/shareImageData';

const album: ShareAlbumData = {
  title: 'Abbey Road (2019 Mix)',
  artistName: 'The Beatles',
  artworkUrl: '',
  releaseYear: 1969,
  country: 'PH',
  palette: [
    { hex: '#023436', weight: 0.35 },
    { hex: '#03045e', weight: 0.25 },
    { hex: '#474747', weight: 0.18 },
    { hex: '#234f4f', weight: 0.12 },
    { hex: '#a8c8e8', weight: 0.10 },
  ],
};

describe('ShareImageArtwork palette edition', () => {
  it.each(PALETTE_ART_STYLES)('renders visible, album-colored art for $id', async ({ id }) => {
    const paletteArtworkUrl = await renderPaletteArtworkDataUrl({
      colors: album.palette,
      artStyle: id,
      seed: '1474815798',
    });
    const response = new ImageResponse(
      <ShareImageArtwork
        album={album}
        format="portrait"
        variant="palette"
        paletteStyle={id}
        paletteArtworkUrl={paletteArtworkUrl}
      />,
      { width: 1080, height: 1350 },
    );
    const png = Buffer.from(await response.arrayBuffer());
    const { data, info } = await sharp(png)
      .extract({ left: 90, top: 90, width: 900, height: 900 })
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    let coloredPixels = 0;
    for (let offset = 0; offset < data.length; offset += info.channels) {
      const red = data[offset];
      const green = data[offset + 1];
      const blue = data[offset + 2];
      if (Math.max(red, green, blue) - Math.min(red, green, blue) > 16 && Math.max(red, green, blue) > 30) {
        coloredPixels += 1;
      }
    }

    expect(response.status).toBe(200);
    expect(coloredPixels).toBeGreaterThan(4_000);
  }, 15000);

  it('prints album metadata without generic fallback copy or country', () => {
    const markup = renderToStaticMarkup(
      <ShareImageArtwork
        album={album}
        format="portrait"
        variant="palette"
        paletteStyle="spectrum-code"
      />,
    );

    expect(markup).toContain('Abbey Road (2019 Mix)');
    expect(markup).toContain('The Beatles');
    expect(markup).toContain('Released 1969');
    expect(markup).toContain('Cover Pulse');
    expect(markup).not.toContain('Album artwork');
    expect(markup).not.toContain('>PH<');
  });

  it('renders exactly 5 display swatches in the palette legend', () => {
    const tenColorAlbum: ShareAlbumData = {
      ...album,
      palette: Array.from({ length: 10 }, (_, i) => ({ hex: `#${String(i).repeat(6)}`, weight: 0.1 })),
    };
    const markup = renderToStaticMarkup(
      <ShareImageArtwork
        album={tenColorAlbum}
        format="portrait"
        variant="palette"
        paletteStyle="chromatic-bloom"
      />,
    );

    expect(markup).toContain('background-color:#000000');
    expect(markup).toContain('background-color:#444444');
    expect(markup).not.toContain('background-color:#555555');
  });
});
