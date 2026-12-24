'use client';

import React, { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Compass, Bookmark, Sun, Moon, Globe, Search, X, Loader2, ChevronDown, ArrowRight } from 'lucide-react';
import type { AlbumSummary, SearchScope } from '../lib/types';
import { SEARCH_SCOPES, searchPath, useAlbumSearch } from '../lib/useAlbumSearch';
import { CoverArtwork } from './CoverArtwork';
import { STOREFRONTS, useCountry } from './CountryProvider';

const PANEL_RESULTS = 8;
const RESULT_ID = 'global-search-result-';

function storedTheme(): 'dark' | 'light' | null {
  try {
    const value = window.localStorage.getItem('articol_theme');
    return value === 'dark' || value === 'light' ? value : null;
  } catch {
    return null;
  }
}

function applyTheme(dark: boolean) {
  document.documentElement.classList.toggle('dark', dark);
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
}

export const Header: React.FC = () => {
  const pathname = usePathname();
  const router = useRouter();
  const { country, setCountry } = useCountry();
  const [darkMode, setDarkMode] = useState(true);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchScope, setSearchScope] = useState<SearchScope>('all');
  const headerRef = useRef<HTMLElement>(null);
  const searchContainerRef = useRef<HTMLElement>(null);
  const searchButtonRef = useRef<HTMLButtonElement>(null);
  const { results: searchResults, isLoading: isSearching, error: searchError, isPartial } = useAlbumSearch({
    query: searchQuery,
    scope: searchScope,
    limit: PANEL_RESULTS,
    enabled: isSearchOpen && pathname !== '/',
  });
  // Arrow keys move through the results; -1 is the input itself.
  const [activeResult, setActiveResult] = useState(-1);
  useEffect(() => setActiveResult(-1), [searchQuery, searchScope]);

  // The layout's inline script has already set the class. Until the visitor
  // picks a theme, the page follows the system setting.
  useEffect(() => {
    setDarkMode(document.documentElement.classList.contains('dark'));
    const system = window.matchMedia('(prefers-color-scheme: dark)');
    const followSystem = () => {
      if (storedTheme()) return;
      applyTheme(system.matches);
      setDarkMode(system.matches);
    };
    system.addEventListener('change', followSystem);
    return () => system.removeEventListener('change', followSystem);
  }, []);

  const toggleTheme = () => {
    const next = !darkMode;
    setDarkMode(next);
    applyTheme(next);
    try {
      window.localStorage.setItem('articol_theme', next ? 'dark' : 'light');
    } catch {
      // The theme still applies for this visit when storage is unavailable.
    }
  };

  useEffect(() => {
    const header = headerRef.current;
    if (!header) return;

    const updateHeaderHeight = () => {
      document.documentElement.style.setProperty(
        '--app-header-height',
        `${Math.ceil(header.getBoundingClientRect().height)}px`,
      );
    };

    updateHeaderHeight();
    window.addEventListener('resize', updateHeaderHeight);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updateHeaderHeight);
    observer?.observe(header);

    return () => {
      window.removeEventListener('resize', updateHeaderHeight);
      observer?.disconnect();
      document.documentElement.style.removeProperty('--app-header-height');
    };
  }, []);

  useEffect(() => {
    if (!isSearchOpen || pathname === '/') return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setIsSearchOpen(false);
      searchButtonRef.current?.focus();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isSearchOpen, pathname]);

  useEffect(() => {
    setIsSearchOpen(false);
    setSearchQuery('');
  }, [pathname]);

  useEffect(() => {
    if (!isSearchOpen || pathname === '/') return;

    const handlePointerDown = (event: PointerEvent) => {
      if (searchContainerRef.current && !searchContainerRef.current.contains(event.target as Node)) {
        setIsSearchOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [isSearchOpen, pathname]);

  // "/" opens search anywhere, except while typing or inside a dialog.
  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      event.preventDefault();
      if (pathname === '/') document.getElementById('home-search-input')?.focus();
      else setIsSearchOpen(true);
    };
    document.addEventListener('keydown', handleShortcut);
    return () => document.removeEventListener('keydown', handleShortcut);
  }, [pathname]);

  const handleSearchClick = () => {
    if (pathname === '/') {
      const homeSearch = document.getElementById('home-search-input') as HTMLInputElement | null;
      if (homeSearch) {
        homeSearch.scrollIntoView({ behavior: 'smooth', block: 'center' });
        homeSearch.focus();
      } else {
        router.push('/');
      }
      return;
    }

    setIsSearchOpen((open) => !open);
  };

  const handleSearchResultSelect = (album: AlbumSummary) => {
    setIsSearchOpen(false);
    setSearchQuery('');
    router.push(`/album/${album.itunesCollectionId}`);
  };

  const handleSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      const album = searchResults[Math.max(0, activeResult)];
      if (album) handleSearchResultSelect(album);
      // Enter before the answer arrives: show it on the search page.
      else if (isSearching) router.push(searchPath(searchQuery.trim(), searchScope));
      return;
    }
    if ((event.key !== 'ArrowDown' && event.key !== 'ArrowUp') || !searchResults.length) return;
    event.preventDefault();
    const last = searchResults.length - 1;
    const next = event.key === 'ArrowDown'
      ? (activeResult >= last ? -1 : activeResult + 1)
      : (activeResult < 0 ? last : activeResult - 1);
    setActiveResult(next);
    if (next >= 0) document.getElementById(`${RESULT_ID}${next}`)?.scrollIntoView({ block: 'nearest' });
  };

  return (
    <header ref={headerRef} className="site-header sticky top-0 z-50 backdrop-blur-md bg-[var(--bg-canvas)]/80 border-b border-[var(--border-color)] transition-colors">
      <div className="mx-auto grid max-w-7xl grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-4 py-3 sm:flex sm:min-h-16 sm:gap-4 sm:px-6 sm:py-2 lg:px-8">
        
        {/* Wordmark */}
        <Link href="/" className="group flex min-w-0 shrink-0 items-center space-x-2">
          <span className="wordmark-articol text-xl sm:text-2xl font-serif text-[var(--text-primary)] group-hover:opacity-80 transition-opacity">
            articol
          </span>
          <span className="hidden md:inline text-[11px] uppercase tracking-widest px-1.5 py-0.5 rounded border border-[var(--border-color)] text-[var(--text-muted)] font-mono">
            archival
          </span>
        </Link>

        {/* Navigation Links */}
        <nav ref={searchContainerRef} className="relative order-3 col-span-2 flex w-full min-w-0 items-center gap-1.5 text-sm font-medium sm:order-none sm:ml-auto sm:w-auto sm:gap-4 md:gap-6">
          <div
            className="min-w-0 flex-1 sm:flex-none"
            // Tabbing past the last result closes the panel.
            onBlur={(event) => {
              if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setIsSearchOpen(false);
            }}
          >
            <button
              ref={searchButtonRef}
              type="button"
              onClick={handleSearchClick}
              aria-expanded={pathname !== '/' ? isSearchOpen : undefined}
              aria-controls={pathname !== '/' ? 'global-search-panel' : 'home-search-input'}
              className={`inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-lg px-2 transition-colors hover:bg-[var(--accent-soft)] hover:text-[var(--text-primary)] sm:w-auto sm:rounded-none sm:px-0 ${
                pathname === '/' || isSearchOpen ? 'bg-[var(--accent-soft)] text-[var(--text-primary)] font-semibold sm:bg-transparent' : 'text-[var(--text-muted)]'
              }`}
            >
              <Search className="w-4 h-4" />
              <span className="text-[0.6875rem] sm:text-xs md:text-sm">Search</span>
            </button>

            {pathname !== '/' && isSearchOpen && (
              <div
                id="global-search-panel"
                className="absolute left-0 right-0 top-[calc(100%+0.5rem)] z-50 w-auto overflow-hidden rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] text-left shadow-2xl sm:left-auto sm:w-[27rem] md:w-[28rem]"
              >
                <div className="flex items-center gap-2 border-b border-[var(--border-color)] px-3 py-2.5">
                  <Search className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                  <input
                    autoFocus
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                    onKeyDown={handleSearchKeyDown}
                    role="combobox"
                    aria-expanded={searchResults.length > 0}
                    aria-controls="global-search-results"
                    aria-autocomplete="list"
                    aria-activedescendant={activeResult >= 0 ? `${RESULT_ID}${activeResult}` : undefined}
                    autoComplete="off"
                    placeholder="Search an album or artist..."
                    className="min-w-0 flex-1 bg-transparent text-base sm:text-sm text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
                    aria-label="Search albums or artists"
                  />
                  {isSearching && <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[var(--text-muted)]" />}
                  {searchQuery && !isSearching && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--accent-soft)] hover:text-[var(--text-primary)]"
                      aria-label="Clear search"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--border-color)] px-3 py-2" role="group" aria-label="Search by">
                  <span className="mr-1 text-[11px] font-mono uppercase tracking-wider text-[var(--text-muted)]">Search by</span>
                  {SEARCH_SCOPES.map((scope) => (
                    <button
                      key={scope.value}
                      type="button"
                      onClick={() => setSearchScope(scope.value)}
                      aria-pressed={searchScope === scope.value}
                      className={`min-h-10 rounded-full border px-2.5 text-[11px] transition-colors ${
                        searchScope === scope.value
                          ? 'border-[var(--text-primary)] bg-[var(--accent-soft)] font-semibold text-[var(--text-primary)]'
                          : 'border-[var(--border-color)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {scope.label}
                    </button>
                  ))}
                </div>

                <div tabIndex={-1} className="max-h-[min(24rem,calc(100dvh-var(--app-header-height)-11.5rem))] overflow-y-auto overscroll-contain">
                  {!searchQuery.trim() && <p className="px-4 py-4 text-xs text-[var(--text-muted)]">Type an album or artist name.</p>}
                  {isSearching && <p className="px-4 py-4 text-xs text-[var(--text-muted)]" role="status">Finding records...</p>}
                  {!isSearching && searchError && (
                    <p className="px-4 py-4 text-xs theme-danger" role="alert">{searchError}</p>
                  )}
                  {!isSearching && !searchError && searchQuery.trim() && searchResults.length === 0 && (
                    <p className="px-4 py-4 text-xs text-[var(--text-muted)]">
                      {isPartial ? 'Newer albums could not be searched just now. Please try again later.' : 'No albums or artists found.'}
                    </p>
                  )}
                  <div id="global-search-results" role="listbox" aria-label="Albums">
                  {searchResults.map((album, index) => (
                    <div
                      key={album.itunesCollectionId}
                      id={`${RESULT_ID}${index}`}
                      role="option"
                      aria-selected={index === activeResult}
                      onClick={() => handleSearchResultSelect(album)}
                      onPointerMove={() => setActiveResult(index)}
                      className={`flex w-full cursor-pointer items-center gap-3 border-b border-[var(--border-color)] px-3 py-2.5 text-left last:border-b-0 ${index === activeResult ? 'bg-[var(--accent-soft)]' : ''}`}
                    >
                      <div className="relative h-10 w-10 shrink-0 overflow-hidden rounded bg-[var(--accent-soft)]">
                        <CoverArtwork src={album.artworkUrl} alt="" sizes="40px" />
                      </div>
                      <span className="min-w-0 flex-1">
                        <strong className="block truncate text-xs font-medium text-[var(--text-primary)]">{album.title}</strong>
                        <small className="mt-0.5 block truncate text-[11px] text-[var(--text-muted)]">{album.artistName}{album.releaseYear ? ` · ${album.releaseYear}` : ''}</small>
                      </span>
                    </div>
                  ))}
                  </div>
                </div>
                {searchResults.length === PANEL_RESULTS && (
                  <Link
                    href={searchPath(searchQuery.trim(), searchScope)}
                    className="flex min-h-12 items-center justify-between gap-3 border-t border-[var(--border-color)] px-4 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--accent-soft)]"
                  >
                    See all results
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                )}
              </div>
            )}
          </div>
          <Link
            href="/explore"
            onClick={() => setIsSearchOpen(false)}
            aria-current={pathname === '/explore' ? 'page' : undefined}
            className={`flex min-h-11 flex-1 items-center justify-center gap-1 rounded-lg px-2 transition-colors hover:bg-[var(--accent-soft)] hover:text-[var(--text-primary)] sm:flex-none sm:justify-start sm:rounded-none sm:px-0 ${
              pathname === '/explore' && !isSearchOpen ? 'bg-[var(--accent-soft)] text-[var(--text-primary)] font-semibold sm:bg-transparent' : 'text-[var(--text-muted)]'
            }`}
          >
            <Compass className="w-4 h-4" />
            <span className="text-[0.6875rem] sm:text-xs md:text-sm">Explore</span>
          </Link>
          <Link
            href="/saved"
            onClick={() => setIsSearchOpen(false)}
            aria-current={pathname === '/saved' ? 'page' : undefined}
            className={`flex min-h-11 flex-1 items-center justify-center gap-1 rounded-lg px-2 transition-colors hover:bg-[var(--accent-soft)] hover:text-[var(--text-primary)] sm:flex-none sm:justify-start sm:rounded-none sm:px-0 ${
              pathname === '/saved' && !isSearchOpen ? 'bg-[var(--accent-soft)] text-[var(--text-primary)] font-semibold sm:bg-transparent' : 'text-[var(--text-muted)]'
            }`}
          >
            <Bookmark className="w-4 h-4" />
            <span className="text-[0.6875rem] sm:text-xs md:text-sm">Saved</span>
          </Link>
        </nav>

        {/* Utilities: Storefront selector & Theme toggle */}
        <div className="flex shrink-0 items-center justify-self-end gap-2 md:gap-3">
          {/* Storefront selector */}
          <div className="relative flex min-h-11 items-center focus-within:ring-2 focus-within:ring-[var(--accent-info)] gap-1 rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] px-2 text-xs text-[var(--text-muted)]">
            <Globe className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="pointer-events-none px-0.5 pr-4 font-medium text-[var(--text-primary)]" aria-hidden="true">
              {country}<span className="hidden md:inline"> · {STOREFRONTS.find((c) => c.code === country)?.label}</span>
            </span>
            {/* Invisible over the label above, so its width follows the choice. */}
            <select
              value={country}
              aria-label="Storefront country"
              onChange={(event) => setCountry(event.target.value)}
              className="absolute inset-0 h-full w-full cursor-pointer appearance-none text-base opacity-0"
            >
              {STOREFRONTS.map((c) => (
                <option key={c.code} value={c.code} className="bg-[var(--bg-card)] text-[var(--text-primary)]">
                  {c.code} · {c.label}
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute right-1.5 h-3.5 w-3.5 text-[var(--text-muted)]" aria-hidden="true" />
          </div>

          {/* Dark / Light Mode Toggle */}
          <button
            type="button"
            onClick={toggleTheme}
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-[var(--border-color)] p-2 text-[var(--text-muted)] transition-colors hover:bg-[var(--accent-soft)] hover:text-[var(--text-primary)]"
            title={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
            aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </div>
    </header>
  );
};
