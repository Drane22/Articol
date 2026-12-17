// Builds the app's `Album` shape (src/lib/types.ts) from staging rows, so the
// pipeline can run the app's own ranking code and the loader can write the
// same records to Neon.

import { displayTitle } from './normalize.mjs';

/** Stable numeric id for an album. iTunes collection id when matched;
 * Deezer-only albums get the negative Deezer id so ids never collide. */
export function catalogAlbumId(row) {
  return row.itunes_collection_id ? Number(row.itunes_collection_id) : -Number(row.deezer_id);
}

function releaseYear(row) {
  const date = row.original_date || row.release_date || '';
  const year = Number(String(date).slice(0, 4));
  return Number.isFinite(year) && year > 1900 ? year : 0;
}

/**
 * @param row       albums row joined with its `features` row (palette,
 *                  visual_features, perceptual_hash) and artist country
 * @param descriptor Float32 descriptor from the features stage (number[])
 * @param version   the extractor version that produced the features
 */
export function toAppAlbum(row, descriptor, version) {
  const itunes = row.itunes_json ? JSON.parse(row.itunes_json) : null;
  const title = displayTitle(row.title);
  const artistName = itunes?.artistName || row.artist_name;
  const id = catalogAlbumId(row);
  return {
    id: String(id),
    itunesCollectionId: id,
    itunesArtistId: itunes?.artistId || undefined,
    musicbrainzReleaseGroupId: row.release_group_mbid || undefined,
    upc: row.upc || undefined,
    title,
    normalizedTitle: title.toLowerCase().trim(),
    artistName,
    normalizedArtistName: artistName.toLowerCase().trim(),
    genre: itunes?.primaryGenreName || row.genre_name || '',
    label: row.label || undefined,
    releaseDate: row.original_date || row.release_date || '',
    releaseYear: releaseYear(row),
    country: row.mb_country || '',
    trackCount: itunes?.trackCount || row.nb_tracks || 0,
    explicitness: itunes?.collectionExplicitness || (row.explicit ? 'explicit' : 'notExplicit'),
    artworkUrl: row.artwork_url,
    artworkSource: row.resolve_status === 'deezer_only' ? 'deezer' : 'itunes',
    storeUrl: itunes?.collectionViewUrl || undefined,
    dominantPalette: JSON.parse(row.palette || '[]'),
    visualFeatures: JSON.parse(row.visual_features || '{}'),
    perceptualHash: row.perceptual_hash || undefined,
    embedding: descriptor,
    embeddingVersion: version,
    featureExtractionVersion: version,
    visualAnalysisStatus: 'analyzed',
  };
}
