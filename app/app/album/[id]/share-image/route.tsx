import { parsePaletteArtStyle } from '@/lib/paletteArtwork';
import { renderShareCard, shareCardHeaders } from '@/lib/shareCard';
import { getShareAlbumData, getSuppliedPaletteShareAlbumData, resolvePaletteShareAlbumData } from '@/lib/shareImageData';
import { normalizeStorefront } from '@/lib/storefronts';

export const runtime = 'nodejs';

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
  const card = await renderShareCard({ album, format: 'portrait', paletteStyle, seed: id });

  return new Response(new Uint8Array(card.image), {
    headers: {
      ...shareCardHeaders(card),
      'Content-Disposition': 'inline; filename="articol-album-artwork.jpg"',
    },
  });
}
