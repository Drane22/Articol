'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Search, Loader2, ArrowRight, X } from 'lucide-react';
import { AlbumCard } from '@/components/AlbumCard';
import { CardSkeletonGrid } from '@/components/CardSkeletonGrid';
import { SurpriseButton } from '@/components/SurpriseButton';
import { rememberBrowse, useScrollReturn } from '@/lib/browseReturn';
import { clearRecentAlbums, useRecentAlbums } from '@/lib/recentAlbums';
import type { AlbumSummary, SearchScope } from '@/lib/types';
import { SEARCH_SCOPES, searchPath, useAlbumSearch } from '@/lib/useAlbumSearch';

const RECENT_SHOWN = 6;

/** The featured covers of this visit: a random pick, so it is kept for the way
 * back from an album. */
let lastSpotlight: AlbumSummary[] = [];

/** Reports `?q=` and `?scope=` changes. A separate component, so that only it
 * (and not the whole page) is left out of the prerendered HTML. */
function SearchUrlReader({ onChange }: { onChange: (query: string, scope: SearchScope) => void }) {
  const searchParams = useSearchParams();
  const query = searchParams.get('q') ?? '';
  const scope = SEARCH_SCOPES.find((option) => option.value === searchParams.get('scope'))?.value ?? 'all';
  useEffect(() => onChange(query, scope), [onChange, query, scope]);
  return null;
}

export default function HomePage() {
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<SearchScope>('all');
  const { results, isLoading, error, isPartial, retry } = useAlbumSearch({ query, scope, limit: 50 });
  const hasQuery = query.trim().length > 0;

  // The search lives in the URL, so it survives a reload, the back button and
  // sharing. `urlPath` is the URL as this page last wrote or read it.
  // The query is read from the URL after the first render.
  const [isUrlRead, setIsUrlRead] = useState(false);
  const urlPath = useRef<string | null>(null);
  const readUrl = useCallback((urlQuery: string, urlScope: SearchScope) => {
    setIsUrlRead(true);
    const path = searchPath(urlQuery, urlScope);
    if (path === urlPath.current) return;
    const isFirstRead = urlPath.current === null;
    urlPath.current = path;
    rememberBrowse(path);
    // Keep text typed before the URL was first read.
    if (isFirstRead && !urlQuery) return;
    setQuery(urlQuery);
    setScope(urlScope);
  }, []);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const path = searchPath(query.trim(), scope);
      if (urlPath.current === null || path === urlPath.current) return;
      urlPath.current = path;
      rememberBrowse(path);
      window.history.replaceState(null, '', path);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [query, scope]);

  const [spotlight, setSpotlight] = useState<AlbumSummary[]>(lastSpotlight);
  const [spotlightError, setSpotlightError] = useState(false);
  const [spotlightRetry, setSpotlightRetry] = useState(0);
  useEffect(() => {
    if (lastSpotlight.length) return;
    const controller = new AbortController();
    setSpotlightError(false);
    fetch('/api/discover?featured=true', { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error('Featured covers failed to load');
        return response.json();
      })
      .then((data) => {
        lastSpotlight = data.albums || [];
        setSpotlight(lastSpotlight);
        setSpotlightError(!data.albums?.length);
      })
      .catch(() => {
        if (!controller.signal.aborted) setSpotlightError(true);
      });
    return () => controller.abort();
  }, [spotlightRetry]);

  const recentAlbums = useRecentAlbums();
  useScrollReturn(isUrlRead && (hasQuery ? results.length > 0 : spotlight.length > 0));

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-16">
      <Suspense fallback={null}>
        <SearchUrlReader onChange={readUrl} />
      </Suspense>

      {/* Hero */}
      <section className="text-center max-w-3xl mx-auto space-y-6 pt-6">
        <h1 className="text-4xl sm:text-6xl font-serif font-normal tracking-tight text-[var(--text-primary)] leading-[1.1] text-balance">
          Find records by the way they look.
        </h1>
        <p className="text-base sm:text-lg text-[var(--text-muted)] font-sans max-w-2xl mx-auto leading-relaxed text-balance">
          Search an album, study its artwork, and discover records with a similar visual language.
        </p>

        <div className="relative max-w-xl mx-auto pt-2" role="search">
          <div className="relative flex items-center overflow-hidden rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] shadow-lg transition-[border-color,background-color,box-shadow] duration-200 focus-within:border-[var(--text-primary)]">
            <Search className="w-5 h-5 text-[var(--text-muted)] ml-4 flex-shrink-0" aria-hidden="true" />
            <input
              id="home-search-input"
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Escape') setQuery(''); }}
              placeholder="Search album or artist..."
              aria-label="Search albums or artists"
              enterKeyHint="search"
              autoComplete="off"
              className="w-full py-4 px-3 bg-transparent text-base sm:text-sm text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none"
            />
            {isLoading && <Loader2 className="w-5 h-5 text-[var(--text-muted)] animate-spin mr-4 flex-shrink-0" aria-hidden="true" />}
            {hasQuery && !isLoading && (
              <button type="button" onClick={() => setQuery('')} className="icon-button icon-button--quiet mr-1 shrink-0" aria-label="Clear search">
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
            {!hasQuery && <kbd className="key-hint mr-4 hidden md:inline-flex" title="Press / to search">/</kbd>}
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2 pt-3" role="group" aria-label="Search by">
            <span className="text-[11px] font-mono uppercase tracking-wider text-[var(--text-muted)]" aria-hidden="true">Search by</span>
            {SEARCH_SCOPES.map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => setScope(option.value)}
                aria-pressed={scope === option.value}
                className={`min-h-10 rounded-full border px-3 text-xs transition-colors ${
                  scope === option.value
                    ? 'border-[var(--text-primary)] bg-[var(--accent-soft)] font-semibold text-[var(--text-primary)]'
                    : 'border-[var(--border-color)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        {!hasQuery && <SurpriseButton />}
      </section>

      {/* Search results */}
      {hasQuery && (
        <section className="space-y-6 pt-4" aria-busy={isLoading}>
          <div className="flex justify-between items-center gap-3 border-b border-[var(--border-color)] pb-3">
            <h2 className="text-xl font-serif font-medium text-[var(--text-primary)]">Search results</h2>
            <span className="text-xs font-mono text-[var(--text-muted)]" role="status">
              {isLoading
                ? 'Searching…'
                : error ? '' : `${results.length} ${results.length === 1 ? 'album' : 'albums'} found`}
            </span>
          </div>

          {isPartial && (
            <div className="flex items-center justify-between gap-4 rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] px-4 py-1.5 text-xs text-[var(--text-muted)]" role="status">
              <span>Newer albums could not be searched just now.</span>
              <button type="button" onClick={retry} className="min-h-11 shrink-0 font-semibold text-[var(--text-primary)] underline underline-offset-4">Try again</button>
            </div>
          )}

          {isLoading ? (
            <CardSkeletonGrid count={6} />
          ) : error ? (
            <div className="text-center py-12 text-[var(--text-muted)] space-y-3">
              <p className="text-sm theme-danger" role="alert">{error}</p>
              <button type="button" onClick={retry} className="premium-button premium-button--secondary">Try again</button>
            </div>
          ) : results.length === 0 ? (
            <div className="text-center py-12 text-[var(--text-muted)] space-y-2">
              <p className="text-sm">No albums found matching “{query.trim()}”</p>
              <p className="text-xs">
                {scope === 'all'
                  ? 'Check the spelling, try the artist’s name, or browse the covers. Singles are not listed.'
                  : 'This search looks at one field only.'}
              </p>
              <div className="pt-3">
                {scope === 'all'
                  ? <Link href="/explore" className="premium-button premium-button--secondary">Explore covers</Link>
                  : <button type="button" onClick={() => setScope('all')} className="premium-button premium-button--secondary">Search all fields</button>}
              </div>
            </div>
          ) : (
            <div className="recommendation-grid">
              {results.map((album) => <AlbumCard key={album.itunesCollectionId} album={album} />)}
            </div>
          )}
        </section>
      )}

      {/* Featured covers */}
      {!hasQuery && (
        <section className="space-y-8 pt-6">
          <div className="flex justify-between items-center gap-4 border-b border-[var(--border-color)] pb-3">
            <h2 className="text-2xl font-serif font-medium text-[var(--text-primary)]">Featured covers</h2>
            <Link href="/explore" className="min-h-11 shrink-0 text-xs font-mono flex items-center space-x-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors">
              <span>Explore all</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </Link>
          </div>

          {spotlightError ? (
            <div className="py-12 text-center rounded-xl border border-dashed border-[var(--border-color)]">
              <p className="text-sm text-[var(--text-muted)] mb-3">Featured covers could not be loaded.</p>
              <button type="button" onClick={() => setSpotlightRetry((value) => value + 1)} className="premium-button premium-button--secondary">Try again</button>
            </div>
          ) : spotlight.length === 0 ? (
            <CardSkeletonGrid count={6} />
          ) : (
            <div className="recommendation-grid">
              {spotlight.map((album) => <AlbumCard key={album.itunesCollectionId} album={album} />)}
            </div>
          )}
        </section>
      )}

      {/* Recently viewed on this device */}
      {!hasQuery && recentAlbums.length > 0 && (
        <section className="space-y-6">
          <div className="flex justify-between items-center gap-4 border-b border-[var(--border-color)] pb-3">
            <h2 className="text-xl font-serif font-medium text-[var(--text-primary)]">Recently viewed</h2>
            <button type="button" onClick={() => clearRecentAlbums()} className="min-h-11 px-2 text-xs font-mono text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors">
              Clear
            </button>
          </div>
          <div className="recommendation-grid">
            {recentAlbums.slice(0, RECENT_SHOWN).map((album) => <AlbumCard key={album.itunesCollectionId} album={album} />)}
          </div>
        </section>
      )}
    </div>
  );
}
