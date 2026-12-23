import { BoundedTtlCache, InflightRequests } from './boundedCache';

// The cover and five art styles, at most 8 MiB each, for five minutes. Store
// Files, never object URLs: the dialog owns (and revokes) its preview URL.
const completedPosters = new BoundedTtlCache<File>({ maxEntries: 6, ttlMs: 5 * 60 * 1000 });
const activePosters = new InflightRequests<File>();

/** Loads a finished card. Callers asking for the same one share its request. */
export async function fetchPosterFile(url: string, filename: string): Promise<File> {
  const key = JSON.stringify([url, filename]);
  const cached = completedPosters.get(key);
  if (cached) return cached;

  return activePosters.run(key, async () => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Share card request failed (${response.status})`);
    const contentType = response.headers.get('content-type') || '';
    if (!contentType.toLowerCase().startsWith('image/')) {
      throw new Error(`Share card returned ${contentType || 'an unknown file type'}`);
    }
    const blob = await response.blob();
    if (blob.size === 0) throw new Error('Share card returned an empty image');
    const file = new File([blob], filename, { type: blob.type || 'image/jpeg' });
    if (file.size <= 8 * 1024 * 1024) completedPosters.set(key, file);
    return file;
  });
}

/** Starts loading a card the reader is about to ask for. */
export function prefetchPoster(url: string, filename: string): void {
  fetchPosterFile(url, filename).catch(() => {
    // The real request reports the failure.
  });
}
