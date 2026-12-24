'use client';

import { useCallback, useEffect, useState } from 'react';
import type { AlbumSummary, SearchScope } from './types';

export const SEARCH_SCOPES: ReadonlyArray<{ value: SearchScope; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'title', label: 'Album title' },
  { value: 'artist', label: 'Artist' },
];

/** The home page showing a search. */
export function searchPath(query: string, scope: SearchScope): string {
  if (!query) return '/';
  const params = new URLSearchParams({ q: query });
  if (scope !== 'all') params.set('scope', scope);
  return `/?${params}`;
}

export const SEARCH_ERROR = 'Search is unavailable right now. Please try again.';
const SEARCH_DELAY_MS = 250;

interface SearchOutcome {
  key: string;
  results: AlbumSummary[];
  failed: boolean;
  /** Deezer did not answer, so only the catalog was searched. */
  isPartial: boolean;
}

/** The last answer, so that returning to a search shows it at once. */
let lastOutcome: SearchOutcome | null = null;

interface AlbumSearchOptions {
  query: string;
  scope: SearchScope;
  limit: number;
  enabled?: boolean;
}

/**
 * Debounced catalog search. The outcome remembers the query it answers, and
 * "loading" means "no outcome for the current query yet", so results never
 * show under another query and the spinner cannot get stuck.
 */
export function useAlbumSearch({ query, scope, limit, enabled = true }: AlbumSearchOptions) {
  const trimmed = query.trim();
  const key = enabled && trimmed ? JSON.stringify([trimmed, scope, limit]) : '';
  const [outcome, setOutcome] = useState<SearchOutcome | null>(lastOutcome);
  const current = key && outcome?.key === key ? outcome : null;
  const isLoading = Boolean(key) && !current;

  useEffect(() => {
    if (!isLoading) return;
    const controller = new AbortController();
    const [wantedQuery, wantedScope, wantedLimit] = JSON.parse(key) as [string, SearchScope, number];
    const timer = window.setTimeout(async () => {
      try {
        const params = new URLSearchParams({ q: wantedQuery, scope: wantedScope, limit: String(wantedLimit) });
        const response = await fetch(`/api/search?${params}`, { signal: controller.signal });
        if (!response.ok) throw new Error(`Search failed: HTTP ${response.status}`);
        const data = await response.json();
        if (controller.signal.aborted) return;
        lastOutcome = { key, results: data.results || [], failed: false, isPartial: data.complete === false };
        setOutcome(lastOutcome);
      } catch (error) {
        if (controller.signal.aborted) return;
        console.error('Search error:', error);
        setOutcome({ key, results: [], failed: true, isPartial: false });
      }
    }, SEARCH_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [isLoading, key]);

  const retry = useCallback(() => setOutcome(null), []);
  return { results: current?.results ?? [], isLoading, error: current?.failed ? SEARCH_ERROR : null, isPartial: current?.isPartial ?? false, retry };
}
