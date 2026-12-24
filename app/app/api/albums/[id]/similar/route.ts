import { NextRequest, NextResponse } from 'next/server';
import { getRecommendations, MAX_RECOMMENDATIONS, MODES } from '@/lib/db';
import { catalogErrorResponse, CATALOG_CACHE_HEADERS, parseCatalogId, publicAlbum } from '@/lib/catalogApi';
import { findAlbum, getLiveRecommendations, isLiveAlbum } from '@/lib/liveAlbums';
import { normalizeStorefront } from '@/lib/storefronts';
import type { Album, RecommendationTiers, SearchMode, SimilarityResult } from '@/lib/types';

const EMPTY_TIERS: RecommendationTiers = { art_style: [], balanced: [], music_relation: [] };

/** Explanations are built on the server, so the page needs only each
 * candidate's display fields and palette, not its visual features. */
function slimResult(result: SimilarityResult): SimilarityResult {
  const { visualFeatures: _features, perceptualHash: _hash, embedding: _embedding, ...album } = result.album;
  return { ...result, album: album as Album };
}

/** Precomputed recommendations of a catalog album: one recommendation row,
 * then one read for the recommended albums. An album outside the catalog is
 * ranked on request. */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const albumId = parseCatalogId(id);
  if (albumId === null) {
    return NextResponse.json({ error: 'Invalid album ID' }, { status: 400 });
  }
  const searchParams = request.nextUrl.searchParams;
  const requestedMode = searchParams.get('mode') as SearchMode | null;
  const mode: SearchMode = requestedMode && MODES.includes(requestedMode) ? requestedMode : 'art_style';
  const requestedLimit = Number.parseInt(searchParams.get('limit') || '', 10);
  const limit = Number.isFinite(requestedLimit) ? Math.max(1, Math.min(requestedLimit, MAX_RECOMMENDATIONS)) : MAX_RECOMMENDATIONS;
  const country = normalizeStorefront(searchParams.get('country'));

  try {
    const album = await findAlbum(albumId);
    if (!album) {
      return NextResponse.json({ error: 'Album not found' }, { status: 404, headers: CATALOG_CACHE_HEADERS });
    }
    const recommendations = isLiveAlbum(album)
      ? await getLiveRecommendations(album, limit)
      : await getRecommendations(album, limit);
    const stored = recommendations?.tiers ?? EMPTY_TIERS;
    const tiers = Object.fromEntries(MODES.map((each) => [each, stored[each].map(slimResult)])) as RecommendationTiers;
    return NextResponse.json(
      {
        status: 'indexed',
        queryAlbum: publicAlbum(album, country),
        mode,
        count: Math.max(...MODES.map((each) => tiers[each].length)),
        tiers,
        algorithmVersion: recommendations?.algorithmVersion ?? null,
      },
      { headers: CATALOG_CACHE_HEADERS },
    );
  } catch (error) {
    return catalogErrorResponse(`/api/albums/${id}/similar`, error);
  }
}
