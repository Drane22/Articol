import { renderShareCard, shareCardHeaders } from '@/lib/shareCard';
import { getShareAlbumData } from '@/lib/shareImageData';

export const runtime = 'nodejs';

/**
 * The picture shown when an album link is pasted elsewhere; the layout's
 * metadata points here. This is a plain route on purpose: Next leaves the card
 * fonts out of the deployed bundle of an `opengraph-image.tsx` file.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const album = await getShareAlbumData(id, 'PH');
  const card = await renderShareCard({ album, format: 'landscape', seed: id });
  return new Response(new Uint8Array(card.image), { headers: shareCardHeaders(card) });
}
