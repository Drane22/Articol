'use client';

import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { ArrowUp, ChevronDown, ChevronLeft, ChevronRight, Compass, RefreshCw } from 'lucide-react';
import { AlbumCard } from '@/components/AlbumCard';
import { CardSkeletonGrid } from '@/components/CardSkeletonGrid';
import { ColorSpectrumSlider } from '@/components/ColorSpectrumSlider';
import { SurpriseButton } from '@/components/SurpriseButton';
import { rememberBrowse, useScrollReturn } from '@/lib/browseReturn';
import { findExploreColor } from '@/lib/exploreColors';
import { EXPLORE_DECADES, EXPLORE_GENRES, EXPLORE_TONES, findExploreGenre, findExploreTone } from '@/lib/exploreFilters';
import { getArtworkSources } from '@/lib/artworkSources';
import { lensCopy } from '@/lib/lensCopy';
import type { AlbumSummary, CatalogLens } from '@/lib/types';

const PAGE_SIZE = 48;

/** What Explore last showed. Kept while the tab is open, so that coming back
 * from an album finds every page that was loaded. */
let lastView: { filterKey: string; offset: number; albums: AlbumSummary[]; total: number; nextOffset: number | null } | null = null;
let lastLenses: CatalogLens[] | null = null;

type ExploreParam = 'lens' | 'color' | 'decade' | 'genre' | 'tone';

export default function ExplorePage() {
  // useSearchParams needs a Suspense boundary for the page to prerender.
  return (
    <Suspense fallback={<div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 min-h-screen" />}>
      <ExploreView />
    </Suspense>
  );
}

interface FilterChipsProps {
  label: string;
  options: Array<{ value: string; label: string }>;
  selected: string | null;
  /** Null when the selected chip is pressed again. */
  onSelect: (value: string | null) => void;
}

function FilterChips({ label, options, selected, onSelect }: FilterChipsProps) {
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label={label}>
      <span className="mr-1 text-xs font-mono text-[var(--text-muted)]" aria-hidden="true">{label}</span>
      {options.map((option) => {
        const isSelected = selected === option.value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={isSelected}
            onClick={() => onSelect(isSelected ? null : option.value)}
            className={`min-h-10 px-[11px] py-1 rounded-full border text-xs font-mono transition-colors ${
              isSelected
                ? 'border-[var(--text-primary)] bg-[var(--accent-soft)] font-semibold text-[var(--text-primary)]'
                : 'border-transparent bg-[var(--tag-bg)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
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
  const activeDecade = EXPLORE_DECADES.find((decade) => decade === decadeParam) ?? null;
  const activeGenre = findExploreGenre(searchParams.get('genre'));
  const activeTone = findExploreTone(searchParams.get('tone'));

  const currentSearch = searchParams.toString();
  useEffect(() => rememberBrowse(currentSearch ? `/explore?${currentSearch}` : '/explore'), [currentSearch]);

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
  const [lenses, setLenses] = useState<CatalogLens[] | null>(lastLenses);
  const [lensError, setLensError] = useState(false);
  const [lensRetry, setLensRetry] = useState(0);

  useEffect(() => {
    if (lastLenses) return;
    const controller = new AbortController();
    setLensError(false);
    fetch('/api/lenses', { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error(`Lens request failed: ${response.status}`);
        return response.json();
      })
      .then((data) => {
        lastLenses = data.lenses?.length ? data.lenses : null;
        setLenses(data.lenses || []);
      })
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

  const scrollLenses = (direction: 1 | -1) => {
    const rail = railRef.current;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    rail?.scrollBy({ left: direction * rail.clientWidth * 0.8, behavior: reduceMotion ? 'auto' : 'smooth' });
  };

  // ------------------------------------------------------------------ albums
  const filterKey = JSON.stringify([activeLens, activeColor?.id ?? null, activeDecade, activeGenre?.id ?? null, activeTone?.id ?? null]);
  const [restored] = useState(() => lastView?.filterKey === filterKey ? lastView : null);
  const [albums, setAlbums] = useState<AlbumSummary[]>(restored?.albums ?? []);
  const [isLoading, setIsLoading] = useState(!restored);
  const [total, setTotal] = useState(restored?.total ?? 0);
  const [nextOffset, setNextOffset] = useState<number | null>(restored?.nextOffset ?? null);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [page, setPage] = useState({ filterKey: restored?.filterKey ?? '', offset: restored?.offset ?? 0 });
  // The request whose covers are on the page.
  const shownRequest = useRef(restored ? `${restored.filterKey}@${restored.offset}` : null);
  useScrollReturn(albums.length > 0);
  const offset = page.filterKey === filterKey ? page.offset : 0;

  useEffect(() => {
    const request = `${filterKey}@${offset}`;
    if (shownRequest.current === request) return;
    shownRequest.current = null;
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
    if (activeGenre) params.set('genre', activeGenre.id);
    if (activeTone) params.set('filter', activeTone.id);

    fetch(`/api/discover?${params.toString()}`, { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error(`Explore request failed: ${response.status}`);
        return response.json();
      })
      .then((data) => {
        if (!isCurrentRequest) return;
        const earlier = offset > 0 && lastView?.filterKey === filterKey ? lastView.albums : [];
        lastView = {
          filterKey,
          offset,
          albums: Array.from(
            new Map<number, AlbumSummary>([...earlier, ...(data.albums || [])].map((album) => [album.itunesCollectionId, album])).values(),
          ),
          total: data.count || 0,
          nextOffset: data.nextOffset ?? null,
        };
        shownRequest.current = request;
        setAlbums(lastView.albums);
        setTotal(lastView.total);
        setNextOffset(lastView.nextOffset);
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
    // filterKey stands for every filter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterKey, offset, retry]);

  const hasFilters = Boolean(activeLens || activeColor || activeDecade || activeGenre || activeTone);
  const backToTop = () => {
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
    document.getElementById('main-content')?.focus({ preventScroll: true });
  };
  const resetFilters = () => setParams({ lens: null, color: null, decade: null, genre: null, tone: null });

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
          Browse the catalog through curated visual lenses, dominant color, genre and decade. Combine them to narrow the archive.
        </p>
        <SurpriseButton />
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
          <div className="curated-collections__arrows">
            <button type="button" className="icon-button icon-button--quiet" aria-label="Previous lenses" onClick={() => scrollLenses(-1)}><ChevronLeft className="h-5 w-5" aria-hidden="true" /></button>
            <button type="button" className="icon-button icon-button--quiet" aria-label="More lenses" onClick={() => scrollLenses(1)}><ChevronRight className="h-5 w-5" aria-hidden="true" /></button>
          </div>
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

      {/* Color */}
      <ColorSpectrumSlider
        selectedColor={activeColor?.hex ?? null}
        onColorSelect={(hex) => setParams({ color: findExploreColor(hex)?.id ?? null })}
      />

      {/* Genre, tone and decade */}
      <div className="space-y-4 p-4 rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)]">
        <div>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
            <label className="flex items-center gap-2 text-xs font-mono text-[var(--text-muted)]">
              Genre
              <span className="relative">
                <select
                  value={activeGenre?.id ?? ''}
                  onChange={(event) => setParams({ genre: event.target.value || null })}
                  className="min-h-11 cursor-pointer appearance-none rounded-full border border-[var(--border-color)] bg-[var(--tag-bg)] pl-3 pr-8 font-sans text-xs text-[var(--text-primary)]"
                >
                  <option value="">All genres</option>
                  {EXPLORE_GENRES.map((genre) => <option key={genre.id} value={genre.id}>{genre.label}</option>)}
                </select>
                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2" aria-hidden="true" />
              </span>
            </label>
            <FilterChips
              label="Tone"
              options={EXPLORE_TONES.map((tone) => ({ value: tone.id, label: tone.label }))}
              selected={activeTone?.id ?? null}
              onSelect={(tone) => setParams({ tone })}
            />
          </div>
        </div>
        <FilterChips
          label="Decade"
          options={EXPLORE_DECADES.map((decade) => ({ value: decade, label: `${decade}s` }))}
          selected={activeDecade}
          onSelect={(decade) => setParams({ decade })}
        />
      </div>

      {/* Album grid */}
      <section className="space-y-4" aria-label="Covers" aria-busy={isLoading}>
        <div className="flex flex-wrap min-h-11 justify-between items-center gap-x-4 text-xs font-mono text-[var(--text-muted)]">
          <span role="status">
            {selectedLens ? <span className="font-semibold theme-warning">{selectedLens.title} · </span> : null}
            {isLoading && albums.length === 0 ? 'Loading covers…' : `${total.toLocaleString('en')} ${total === 1 ? 'cover' : 'covers'}`}
            {activeColor ? ` · ${activeColor.label}` : ''}
            {activeGenre ? ` · ${activeGenre.label}` : ''}
            {activeTone ? ` · ${activeTone.label}` : ''}
            {activeDecade ? ` · ${activeDecade}s` : ''}
          </span>
          <span className="flex items-center gap-4">
            {hasFilters && (
              <button type="button" onClick={resetFilters} className="inline-flex min-h-11 items-center gap-1.5 text-[var(--text-primary)] underline underline-offset-4">
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Reset filters
              </button>
            )}
            {albums.length > 0 && <span>Showing {albums.length}</span>}
          </span>
        </div>

        {isLoading && albums.length === 0 ? (
          <CardSkeletonGrid count={12} />
        ) : albums.length === 0 && !error ? (
          <div className="text-center py-20 border border-dashed border-[var(--border-color)] rounded-xl space-y-2">
            <p className="text-sm text-[var(--text-muted)]">No covers match this combination.</p>
            <button type="button" onClick={resetFilters} className="min-h-11 px-3 text-xs font-mono theme-info underline underline-offset-4">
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
        {albums.length >= PAGE_SIZE && (
          <div className="flex flex-wrap items-center justify-center gap-x-4 text-xs font-mono text-[var(--text-muted)]">
            <span>Showing {albums.length.toLocaleString('en')} of {total.toLocaleString('en')}</span>
            <button type="button" onClick={backToTop} className="inline-flex min-h-11 items-center gap-1.5 px-2 text-[var(--text-primary)] underline underline-offset-4">
              <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
              Back to top
            </button>
          </div>
        )}
      </section>

    </div>
  );
}
