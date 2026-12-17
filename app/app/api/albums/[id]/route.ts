import { NextRequest, NextResponse } from 'next/server';
import { getCatalogAlbum } from '@/lib/db';
import { catalogErrorResponse, CATALOG_CACHE_HEADERS, parseCatalogId, publicAlbum } from '@/lib/catalogApi';
import { normalizeStorefront } from '@/lib/storefronts';

/** One catalog album: a single primary-key read. Albums outside the fixed
 * catalog are 404. */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const albumId = parseCatalogId(id);
  if (albumId === null) {
    return NextResponse.json({ error: 'Invalid album ID' }, { status: 400 });
  }
  const country = normalizeStorefront(request.nextUrl.searchParams.get('country'));

  try {
    const album = await getCatalogAlbum(albumId);
    if (!album) {
      return NextResponse.json({ error: 'Album not found' }, { status: 404, headers: CATALOG_CACHE_HEADERS });
    }
    return NextResponse.json({ album: publicAlbum(album, country) }, { headers: CATALOG_CACHE_HEADERS });
  } catch (error) {
    return catalogErrorResponse(`/api/albums/${id}`, error);
  }
}
