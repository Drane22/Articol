import { NextRequest, NextResponse } from 'next/server';
import { MAX_SEARCH_RESULTS } from '@/lib/db';
import { searchAllAlbums } from '@/lib/albumSearch';
import { catalogErrorResponse, SEARCH_CACHE_HEADERS } from '@/lib/catalogApi';
import type { SearchScope } from '@/lib/types';

/** Searches the catalog and, for albums it does not hold, Deezer. */
export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const query = searchParams.get('q') || '';
  const requestedScope = searchParams.get('scope') || 'all';
  const scope: SearchScope = ['all', 'title', 'artist'].includes(requestedScope)
    ? requestedScope as SearchScope
    : 'all';
  const requestedLimit = Number.parseInt(searchParams.get('limit') || '', 10);
  const limit = Number.isFinite(requestedLimit)
    ? Math.max(1, Math.min(requestedLimit, MAX_SEARCH_RESULTS))
    : MAX_SEARCH_RESULTS;

  if (!query.trim()) {
    return NextResponse.json({ results: [], scope });
  }

  try {
    const { results, complete } = await searchAllAlbums({ query, scope, limit });
    return NextResponse.json({ results, scope, complete }, { headers: complete ? SEARCH_CACHE_HEADERS : { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return catalogErrorResponse('/api/search', error);
  }
}
