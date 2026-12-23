import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { GET } from '../app/album/[id]/share-image/route';
import { getAlbumPortraitShareImagePath } from '../src/lib/share';

describe('palette share-image route', () => {
  it('renders supplied album context merged with the stored visual signature', async () => {
    const path = getAlbumPortraitShareImagePath('1474815798', 'PH', {
      variant: 'palette',
      style: 'spectrum-code',
      album: {
        title: 'Abbey Road (2019 Mix)',
        artistName: 'The Beatles',
        releaseYear: 1969,
        palette: ['#023436', '#03045e', '#474747', '#234f4f', '#a8c8e8', '#777777', '#d0c7a5'],
      },
    });
    const response = await GET(
      new Request(`https://articol.example${path}`),
      { params: Promise.resolve({ id: '1474815798' }) },
    );
    const png = Buffer.from(await response.arrayBuffer());
    const { data, info } = await sharp(png)
      .extract({ left: 90, top: 90, width: 900, height: 900 })
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    let coloredPixels = 0;
    for (let offset = 0; offset < data.length; offset += info.channels) {
      const channels = [data[offset], data[offset + 1], data[offset + 2]];
      if (Math.max(...channels) - Math.min(...channels) > 18 && Math.max(...channels) > 38) {
        coloredPixels += 1;
      }
    }

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('image/jpeg');
    expect(coloredPixels).toBeGreaterThan(40_000);
  }, 15000);
});
