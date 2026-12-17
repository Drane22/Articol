import { NextRequest, NextResponse } from 'next/server';
import { MAX_SEARCH_RESULTS } from '@/lib/db';
import { searchAlbums } from '@/lib/albumSearch';
import { catalogErrorResponse, CATALOG_CACHE_HEADERS } from '@/lib/catalogApi';
import type { SearchScope } from '@/lib/types';

/** Catalog search (no live iTunes search: every result has an album page). */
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
    const results = await searchAlbums({ query, scope, limit });
    return NextResponse.json({ results, scope }, { headers: CATALOG_CACHE_HEADERS });
  } catch (error) {
    return catalogErrorResponse('/api/search', error);
  }
}
