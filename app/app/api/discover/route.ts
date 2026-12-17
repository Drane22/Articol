import { NextRequest, NextResponse } from 'next/server';
import { discoverAlbums, getFeaturedAlbums } from '@/lib/db';
import { catalogErrorResponse, CATALOG_CACHE_HEADERS, ROTATING_CACHE_HEADERS } from '@/lib/catalogApi';

function pageInteger(value: string | null, fallback: number): number {
  return value !== null && /^\d{1,9}$/.test(value) ? Number(value) : fallback;
}

/**
 * Explore pages: one SQL query per page, combining a lens (`lens`, or the
 * older `collection` name), the colour slider, the decade, a genre and an
 * attribute tag. Ordered by lens rank, else by popularity.
 */
export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;

  try {
    if (searchParams.get('featured') === 'true') {
      const albums = await getFeaturedAlbums(6);
      return NextResponse.json(
        { count: albums.length, albums, partial: albums.length < 6 },
        { headers: ROTATING_CACHE_HEADERS },
      );
    }

    const decade = searchParams.get('decade');
    const page = await discoverAlbums({
      lens: searchParams.get('lens') || searchParams.get('collection'),
      color: searchParams.get('color'),
      decade: decade && /^\d{4}$/.test(decade) ? Number(decade) : null,
      genre: searchParams.get('genre'),
      filter: searchParams.get('filter'),
      limit: pageInteger(searchParams.get('limit'), 48),
      offset: pageInteger(searchParams.get('offset'), 0),
    });
    return NextResponse.json(
      { count: page.total, albums: page.albums, nextOffset: page.nextOffset },
      { headers: CATALOG_CACHE_HEADERS },
    );
  } catch (error) {
    return catalogErrorResponse('/api/discover', error);
  }
}
