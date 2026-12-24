import { BoundedTtlCache, InflightRequests } from './boundedCache';
import { matchesColorFilter } from './colorUtils';
import { findLiveCandidates, getCatalogAlbum, getCatalogAlbumByDeezerId, MAX_RECOMMENDATIONS } from './db';
import { getDeezerAlbum, getRelatedArtistNames } from './deezer';
import { EXPLORE_COLORS } from './exploreColors';
import { extractVisualFeaturesFromImage } from './featureExtractor';
import type { Album, RecommendationTiers } from './types';
import { RECOMMENDATION_ALGORITHM_VERSION, rankDistinctRecommendationTiers } from './visualEngine';
import { VERIFIED_VISUAL_ANALYSIS_VERSION } from './visualValidation';

/**
 * Albums outside the fixed catalog. Their cover is analysed and matched
 * against the catalog on request; nothing is stored in the database, so the
 * catalog stays the pipeline's alone. The CDN keeps the finished answers.
 */

export interface LiveAlbum extends Album {
  deezerArtistId?: number;
}

const COVER_TIMEOUT_MS = 6000;
const liveCache = new BoundedTtlCache<LiveAlbum | null>({ maxEntries: 100, ttlMs: 1000 * 60 * 60 });
const liveRequests = new InflightRequests<LiveAlbum | null>();

export function clearLiveAlbums(): void {
  liveCache.clear();
}

export const isLiveAlbum = (album: Album): album is LiveAlbum => album.artworkSource === 'deezer-live';

async function loadLiveAlbum(deezerId: number): Promise<LiveAlbum | null> {
  const detail = await getDeezerAlbum(deezerId);
  if (!detail) return null;
  const response = await fetch(detail.artworkUrl, { signal: AbortSignal.timeout(COVER_TIMEOUT_MS), next: { revalidate: 86_400 } });
  if (!response.ok) throw new Error(`Cover of Deezer album ${deezerId}: HTTP ${response.status}`);
  const analysis = await extractVisualFeaturesFromImage(Buffer.from(await response.arrayBuffer()), detail.title);
  // Without a hash the colours are made up, not read from the cover.
  if (!analysis.perceptualHash) throw new Error(`Cover of Deezer album ${deezerId} could not be read`);
  const { deezerId: _deezerId, ...album } = detail;
  return {
    ...album,
    artworkSource: 'deezer-live',
    normalizedTitle: detail.title.toLowerCase().trim(),
    normalizedArtistName: detail.artistName.toLowerCase().trim(),
    country: '',
    dominantPalette: analysis.palette,
    visualFeatures: analysis.features,
    perceptualHash: analysis.perceptualHash,
    embedding: analysis.embedding,
    embeddingVersion: VERIFIED_VISUAL_ANALYSIS_VERSION,
    featureExtractionVersion: VERIFIED_VISUAL_ANALYSIS_VERSION,
    visualAnalysisStatus: 'analyzed',
  };
}

/**
 * An album by its public id: from the catalog, else (negative ids) from
 * Deezer. A Deezer id whose album the catalog holds under its Apple id
 * returns the catalog album. Null when neither has it.
 */
export async function findAlbum(id: number): Promise<Album | null> {
  const stored = await getCatalogAlbum(id);
  if (stored || id >= 0) return stored;
  const key = String(id);
  const cached = liveCache.get(key);
  if (cached !== undefined) return cached;
  return liveRequests.run(key, async () => {
    const twin = await getCatalogAlbumByDeezerId(-id);
    if (twin) return twin as LiveAlbum;
    const album = await loadLiveAlbum(-id);
    liveCache.set(key, album);
    return album;
  });
}

/** As in the pipeline: the first related artist scores 0.95, the 50th 0.45. */
const relatedScore = (rank: number): number => 0.95 - 0.5 * (rank / 50);

/** Ranks catalog albums against a live album with the pipeline's own scoring
 * (without CLIP, which only runs offline). */
export async function getLiveRecommendations(album: LiveAlbum, limit = MAX_RECOMMENDATIONS): Promise<{ tiers: RecommendationTiers; algorithmVersion: string }> {
  // Related artists only sharpen the music tab, so their absence is no error.
  const related = album.deezerArtistId ? await getRelatedArtistNames(album.deezerArtistId).catch(() => []) : [];
  const candidates = await findLiveCandidates({
    descriptor: album.embedding!,
    colorFamilies: EXPLORE_COLORS.filter((color) => matchesColorFilter(color.hex, album.dominantPalette)).map((color) => color.id),
    artistName: album.artistName,
    relatedArtists: related,
    genre: album.genre,
    releaseYear: album.releaseYear,
  });
  const rankOf = new Map(related.map((name, rank) => [name.toLowerCase().trim(), rank]));
  const musicScores: Record<number, number> = {};
  for (const candidate of candidates) {
    const rank = rankOf.get(candidate.normalizedArtistName);
    if (rank !== undefined) musicScores[candidate.itunesCollectionId] = relatedScore(rank);
  }
  return {
    tiers: rankDistinctRecommendationTiers(album, candidates, musicScores, limit),
    algorithmVersion: `${RECOMMENDATION_ALGORITHM_VERSION}+live`,
  };
}
