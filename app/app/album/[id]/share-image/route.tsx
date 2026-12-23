import { parsePaletteArtStyle } from '@/lib/paletteArtwork';
import { posterHeaders, renderPoster } from '@/lib/poster';
import { parsePosterFormat, parsePosterText } from '@/lib/posterLayout';
import { getShareAlbumData, getSuppliedPaletteShareAlbumData, resolvePaletteShareAlbumData } from '@/lib/shareImageData';
import { normalizeStorefront } from '@/lib/storefronts';

export const runtime = 'nodejs';
/** A print takes a few seconds to draw. */
export const maxDuration = 60;

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const searchParams = new URL(request.url).searchParams;
  const country = normalizeStorefront(searchParams.get('country') || 'PH');
  const paletteStyle = searchParams.get('variant') === 'palette'
    ? parsePaletteArtStyle(searchParams.get('style'))
    : undefined;
  const album = paletteStyle
    ? await resolvePaletteShareAlbumData(id, country, getSuppliedPaletteShareAlbumData(searchParams, country))
    : await getShareAlbumData(id, country);
  const poster = await renderPoster({ album, format: parsePosterFormat(searchParams.get('size')), paletteStyle, seed: id, text: parsePosterText(searchParams) });

  return new Response(new Uint8Array(poster.image), {
    headers: {
      ...posterHeaders(poster),
      'Content-Disposition': 'inline; filename="articol-album-artwork.jpg"',
    },
  });
}
