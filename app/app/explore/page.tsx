'use client';

import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Compass, RefreshCw } from 'lucide-react';
import { AlbumCard } from '@/components/AlbumCard';
import { ColorSpectrumSlider } from '@/components/ColorSpectrumSlider';
import { findExploreColor } from '@/lib/exploreColors';
import { getArtworkSources } from '@/lib/artworkSources';
import { lensCopy } from '@/lib/lensCopy';
import type { AlbumSummary, CatalogLens } from '@/lib/types';

const DECADES = ['1960', '1970', '1980', '1990', '2000', '2010', '2020'];
const PAGE_SIZE = 48;

type ExploreParam = 'lens' | 'color' | 'decade';

export default function ExplorePage() {
  // useSearchParams needs a Suspense boundary for the page to prerender.
  return (
    <Suspense fallback={<div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 min-h-screen" />}>
      <ExploreView />
    </Suspense>
  );
}

function ExploreView() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  // The selection lives in the URL (`/explore?lens=analog-grain&decade=1970`)
  // so it can be shared and survives a reload. `collection` is the old name.
  const activeLens = searchParams.get('lens') || searchParams.get('collection');
  const activeColor = findExploreColor(searchParams.get('color'));
  const decadeParam = searchParams.get('decade');
  const activeDecade = decadeParam && DECADES.includes(decadeParam) ? decadeParam : null;

  const setParams = useCallback((changes: Partial<Record<ExploreParam, string | null>>) => {
    const next = new URLSearchParams(searchParams.toString());
    next.delete('collection');
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }, [pathname, router, searchParams]);

  // ------------------------------------------------------------------ lenses
  const [lenses, setLenses] = useState<CatalogLens[] | null>(null);
  const [lensError, setLensError] = useState(false);
  const [lensRetry, setLensRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLensError(false);
    fetch('/api/lenses', { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error(`Lens request failed: ${response.status}`);
        return response.json();
      })
      .then((data) => setLenses(data.lenses || []))
      .catch((error) => {
        if (error.name === 'AbortError') return;
        console.error('Explore lenses error:', error);
        setLensError(true);
      });
    return () => controller.abort();
  }, [lensRetry]);

  const selectedLens = lenses?.find((lens) => lens.id === activeLens) ?? null;

  // A shared link can name a lens that a later catalog no longer shows.
  useEffect(() => {
    if (lenses && activeLens && !selectedLens) setParams({ lens: null });
  }, [activeLens, lenses, selectedLens, setParams]);

  // Keep the selected card in view (horizontally only: the page does not jump).
  const railRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef(new Map<string, HTMLButtonElement>());
  useEffect(() => {
    const rail = railRef.current;
    const card = activeLens ? cardRefs.current.get(activeLens) : undefined;
    if (!rail || !card) return;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    rail.scrollTo({
      left: card.offsetLeft - (rail.clientWidth - card.clientWidth) / 2,
      behavior: reduceMotion ? 'auto' : 'smooth',
    });
  }, [activeLens, lenses]);

  // ------------------------------------------------------------------ albums
  const [albums, setAlbums] = useState<AlbumSummary[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [total, setTotal] = useState(0);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const filterKey = JSON.stringify([activeLens, activeColor?.id ?? null, activeDecade]);
  const [page, setPage] = useState({ filterKey: '', offset: 0 });
  const offset = page.filterKey === filterKey ? page.offset : 0;

  useEffect(() => {
    const controller = new AbortController();
    let isCurrentRequest = true;
    setIsLoading(true);
    setError(null);
    if (offset === 0) {
      setPage({ filterKey, offset: 0 });
      setAlbums([]);
      setTotal(0);
      setNextOffset(null);
    }

    const params = new URLSearchParams({ offset: String(offset), limit: String(PAGE_SIZE) });
    if (activeLens) params.set('lens', activeLens);
    if (activeColor) params.set('color', activeColor.id);
    if (activeDecade) params.set('decade', activeDecade);

    fetch(`/api/discover?${params.toString()}`, { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error(`Explore request failed: ${response.status}`);
        return response.json();
      })
      .then((data) => {
        if (!isCurrentRequest) return;
        setAlbums((current) => offset === 0 ? data.albums || [] : Array.from(
          new Map<number, AlbumSummary>([...current, ...(data.albums || [])].map((album) => [album.itunesCollectionId, album])).values(),
        ));
        setTotal(data.count || 0);
        setNextOffset(data.nextOffset ?? null);
        setIsLoading(false);
      })
      .catch((fetchError) => {
        if (fetchError.name === 'AbortError' || !isCurrentRequest) return;
        console.error('Explore discover error:', fetchError);
        setError('Covers could not be loaded. Please try again.');
        setIsLoading(false);
      });

    return () => {
      isCurrentRequest = false;
      controller.abort();
    };
    // filterKey stands for the three filters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterKey, offset, retry]);

  const hasFilters = Boolean(activeLens || activeColor || activeDecade);
  const resetFilters = () => setParams({ lens: null, color: null, decade: null });

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-10">

      {/* Header */}
      <div className="space-y-3">
        <div className="flex items-center space-x-2 text-xs font-mono uppercase theme-warning">
          <Compass className="w-4 h-4" />
          <span>Digital Cover Archive</span>
        </div>
        <h1 className="text-3xl sm:text-5xl font-serif font-normal text-[var(--text-primary)]">
          Explore Visual Language
        </h1>
        <p className="text-sm text-[var(--text-muted)] max-w-2xl">
          Browse the catalog through curated visual lenses, dominant colour and decade. Combine them to narrow the archive.
        </p>
      </div>

      {/* Curated lenses */}
      <section className="curated-collections" aria-labelledby="curated-collections-title">
        <div className="curated-collections__heading">
          <div>
            <span className="curated-collections__eyebrow">
              Visual index{lenses ? ` / ${String(lenses.length).padStart(2, '0')} lenses` : ''}
            </span>
            <h2 id="curated-collections-title">Curated Visual Lenses</h2>
          </div>
          <span className="curated-collections__hint">Swipe to browse</span>
        </div>

        {lensError ? (
          <div className="flex items-center gap-3 text-sm text-[var(--text-muted)]" role="alert">
            <span>Lenses could not be loaded.</span>
            <button type="button" className="min-h-11 px-3 underline" onClick={() => setLensRetry((value) => value + 1)}>Try again</button>
          </div>
        ) : (
          <div className="curated-collections__rail" ref={railRef}>
            {lenses === null
              ? Array.from({ length: 5 }, (_, index) => <div key={index} className="lens-card lens-card--placeholder animate-pulse" aria-hidden="true" />)
              : lenses.map((lens) => {
                const copy = lensCopy(lens.id);
                const isSelected = activeLens === lens.id;
                return (
                  <button
                    key={lens.id}
                    type="button"
                    ref={(node) => {
                      if (node) cardRefs.current.set(lens.id, node);
                      else cardRefs.current.delete(lens.id);
                    }}
                    aria-pressed={isSelected}
                    onClick={() => setParams({ lens: isSelected ? null : lens.id })}
                    className={`lens-card${isSelected ? ' is-active' : ''}`}
                    style={{ '--collection-accent': copy.accent } as React.CSSProperties}
                  >
                    <span className="lens-card__mosaic" aria-hidden="true">
                      {lens.previews.slice(0, 4).map((preview) => {
                        const sources = getArtworkSources(preview.artworkUrl, false);
                        return (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img key={preview.itunesCollectionId} src={sources.src} srcSet={sources.srcSet} sizes="64px" alt="" loading="lazy" decoding="async" />
                        );
                      })}
                    </span>
                    <span className="lens-card__eyebrow">{copy.eyebrow}</span>
                    <span className="lens-card__title">{lens.title}</span>
                    <span className="lens-card__description">{copy.description}</span>
                    <span className="lens-card__count">{lens.memberCount} covers</span>
                  </button>
                );
              })}
          </div>
        )}
      </section>

      {/* Colour */}
      <ColorSpectrumSlider
        selectedColor={activeColor?.hex ?? null}
        onColorSelect={(hex) => setParams({ color: findExploreColor(hex)?.id ?? null })}
      />

      {/* Decade */}
      <div className="flex flex-wrap items-center justify-between gap-4 p-4 rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)]">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Decade">
          <span className="text-xs font-mono text-[var(--text-muted)] mr-1">Decade:</span>
          {DECADES.map((decade) => {
            const isSelected = activeDecade === decade;
            return (
              <button
                key={decade}
                type="button"
                aria-pressed={isSelected}
                onClick={() => setParams({ decade: isSelected ? null : decade })}
                className={`min-h-10 px-3 py-1 rounded-full text-xs font-mono transition-colors ${
                  isSelected
                    ? 'theme-info-fill font-medium'
                    : 'bg-[var(--tag-bg)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {decade.slice(2)}s
              </button>
            );
          })}
        </div>

        {hasFilters && (
          <button
            type="button"
            onClick={resetFilters}
            className="flex min-h-10 items-center space-x-1 px-2 text-xs text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
            title="Reset all filters"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Reset</span>
          </button>
        )}
      </div>

      {/* Album grid */}
      <section className="space-y-4" aria-live="polite" aria-busy={isLoading}>
        <div className="flex flex-wrap justify-between items-baseline gap-2 text-xs font-mono text-[var(--text-muted)]">
          <span>
            {selectedLens ? <span className="font-semibold theme-warning">{selectedLens.title} · </span> : null}
            {isLoading && albums.length === 0 ? 'Loading covers…' : `${total} ${total === 1 ? 'cover' : 'covers'}`}
            {activeColor ? ` · ${activeColor.label}` : ''}
            {activeDecade ? ` · ${activeDecade}s` : ''}
          </span>
          {albums.length > 0 && <span>Showing {albums.length}</span>}
        </div>

        {isLoading && albums.length === 0 ? (
          <div className="recommendation-grid">
            {Array.from({ length: 12 }).map((_, i) => (
              <div key={i} className="aspect-square bg-[var(--accent-soft)] rounded-lg animate-pulse" />
            ))}
          </div>
        ) : albums.length === 0 && !error ? (
          <div className="text-center py-20 border border-dashed border-[var(--border-color)] rounded-xl space-y-2">
            <p className="text-sm text-[var(--text-muted)]">No covers match this combination.</p>
            <button type="button" onClick={resetFilters} className="text-xs font-mono theme-info hover:underline">
              Clear filters to view all covers
            </button>
          </div>
        ) : (
          <div className="recommendation-grid">
            {albums.map((album) => (
              <AlbumCard key={album.itunesCollectionId} album={album} />
            ))}
          </div>
        )}
        {error && (
          <div className="flex items-center justify-center gap-3 py-4 text-sm" role="alert">
            <span>{error}</span>
            <button type="button" className="min-h-11 px-3 underline" onClick={() => setRetry((value) => value + 1)}>Try again</button>
          </div>
        )}
        {nextOffset !== null && !error && (
          <div className="flex justify-center pt-4">
            <button
              type="button"
              disabled={isLoading}
              onClick={() => setPage({ filterKey, offset: nextOffset })}
              className="premium-button premium-button--secondary min-h-11"
            >
              {isLoading ? 'Loading covers…' : 'Load more covers'}
            </button>
          </div>
        )}
      </section>

    </div>
  );
}
