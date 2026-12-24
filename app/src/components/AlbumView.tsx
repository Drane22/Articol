'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { 
  ExternalLink, Bookmark, Share2,
  ArrowLeft, Check, Copy, Music, ShieldAlert, Expand
} from 'lucide-react';
import type { Album, RecommendationTiers, SearchMode, SimilarityResult } from '@/lib/types';
import { AlbumCard } from '@/components/AlbumCard';
import { CoverArtwork } from '@/components/CoverArtwork';
import { RecommendationLoading } from '@/components/RecommendationLoading';
import { PaletteDepth } from '@/components/PaletteDepth';
import { useCountry } from '@/components/CountryProvider';
import { deezerAlbumUrl, getStorefront, storeUrlForStorefront } from '@/lib/storefronts';
import { prefetchPoster } from '@/lib/posterAssets';
import { getAbsoluteUrl, getAlbumPosterPath, getAlbumShareFilename, getAlbumSharePath } from '@/lib/share';
import { DEFAULT_PALETTE_DISPLAY_LIMIT, limitPalette, type PaletteDisplayLimit } from '@/lib/palette';
import { toggleSavedAlbum, updateSavedAlbum, useSavedAlbums } from '@/lib/savedAlbums';
import { recordRecentAlbum } from '@/lib/recentAlbums';
import { readBrowseReturn, returnToBrowse } from '@/lib/browseReturn';
import { copyText } from '@/lib/clipboard';
import { formatPalette, PALETTE_FORMATS, type PaletteFormat } from '@/lib/paletteExport';

const EMPTY_TIERS: RecommendationTiers = {
  art_style: [],
  balanced: [],
  music_relation: [],
};

const MODES: Array<{ id: SearchMode; label: string; hint: string }> = [
  { id: 'art_style', label: 'Art Style', hint: 'Ranked by palette, composition, medium and typography' },
  { id: 'balanced', label: 'Balanced', hint: '70% artwork and 30% music relationship' },
  { id: 'music_relation', label: 'Music Relation', hint: 'Ranked by artist, genre and release era; artwork is context' },
];

const EXPLICITNESS: Record<string, string> = { explicit: 'Explicit', cleaned: 'Clean version', notExplicit: 'Not explicit' };

/** "3 October 2025", or the year alone: 1 January stands for an unknown day. */
function formatReleaseDate(date: string, year: number): string {
  const parsed = new Date(`${date.slice(0, 10)}T00:00:00Z`);
  if (!date || Number.isNaN(parsed.getTime()) || date.slice(5, 10) === '01-01') return year ? String(year) : 'Not listed';
  return parsed.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/** Labels that more than three quarters of the matches carry. */
function findCommonReasons(matches: SimilarityResult[]): Set<string> {
  const counts = new Map<string, number>();
  for (const { matchReasons } of matches) {
    for (const label of new Set(matchReasons.map((reason) => reason.label))) counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return new Set([...counts].filter(([, count]) => count >= 4 && count > matches.length * 0.75).map(([label]) => label));
}

const loadShareCardModal = () => import('@/components/ShareCardModal').then(module => module.ShareCardModal);
const ShareCardModal = dynamic(loadShareCardModal);
const loadWhyMatchModal = () => import('@/components/WhyMatchModal').then(module => module.WhyMatchModal);
const WhyMatchModal = dynamic(loadWhyMatchModal);
const loadArtworkFocusModal = () => import('@/components/ArtworkFocusModal').then(module => module.ArtworkFocusModal);
const ArtworkFocusModal = dynamic(loadArtworkFocusModal);

/** Applies the storefront of a shared link (`?country=JP`) once. */
function SharedCountryReader() {
  const sharedCountry = useSearchParams().get('country');
  const { ready, setCountry } = useCountry();
  useEffect(() => {
    if (ready && sharedCountry) setCountry(sharedCountry);
  }, [ready, sharedCountry, setCountry]);
  return null;
}

export function AlbumSkeleton() {
  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 space-y-8 animate-pulse" role="status" aria-label="Loading album">
      <div className="h-6 w-24 bg-[var(--accent-soft)] rounded" />
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-8">
        <div className="sm:col-span-5 aspect-square bg-[var(--accent-soft)] rounded-xl" />
        <div className="sm:col-span-7 space-y-4">
          <div className="h-10 w-3/4 bg-[var(--accent-soft)] rounded" />
          <div className="h-6 w-1/2 bg-[var(--accent-soft)] rounded" />
          <div className="h-24 w-full bg-[var(--accent-soft)] rounded-lg" />
        </div>
      </div>
    </div>
  );
}

/** The album page. The server passes the album. */
export function AlbumView({ id, initialAlbum }: { id: string; initialAlbum: Album }) {
  const { country } = useCountry();

  const [recommendationTiers, setRecommendationTiers] = useState<RecommendationTiers>(EMPTY_TIERS);
  const [mode, setMode] = useState<SearchMode>('art_style');
  const [isLoadingRecs, setIsLoadingRecs] = useState(true);
  const [recommendationError, setRecommendationError] = useState<string | null>(null);
  const [recommendationRetry, setRecommendationRetry] = useState(0);
  const [selectedWhyMatch, setSelectedWhyMatch] = useState<SimilarityResult | null>(null);
  const savedAlbums = useSavedAlbums();
  const isSaved = savedAlbums.some((saved) => saved.itunesCollectionId === initialAlbum.itunesCollectionId);
  const [isArtworkFocused, setIsArtworkFocused] = useState(false);
  const [isShareOpen, setIsShareOpen] = useState(false);
  const [shareOrigin, setShareOrigin] = useState('');
  const [copiedShare, setCopiedShare] = useState(false);
  const [paletteCopy, setPaletteCopy] = useState<{ label: string; failed: boolean } | null>(null);
  const [paletteFormat, setPaletteFormat] = useState<PaletteFormat>('hex');
  const [paletteDisplayLimit, setPaletteDisplayLimit] = useState<PaletteDisplayLimit>(DEFAULT_PALETTE_DISPLAY_LIMIT);
  const [backLink, setBackLink] = useState({ href: '/', label: 'Back to search' });

  // The storefront only changes the store link, so switching it needs no request.
  const album = useMemo<Album>(() => ({
    ...initialAlbum,
    country,
    storeUrl: storeUrlForStorefront(initialAlbum.storeUrl, country),
  }), [initialAlbum, country]);

  useEffect(() => {
    setShareOrigin(window.location.origin);
    setBackLink(readBrowseReturn());
  }, []);

  useEffect(() => {
    recordRecentAlbum(initialAlbum);
    updateSavedAlbum(initialAlbum);
  }, [initialAlbum]);

  // Fetch the dialogs' code once the page has settled, so they open at once.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      Promise.all([loadShareCardModal(), loadWhyMatchModal(), loadArtworkFocusModal()])
        .catch(() => undefined); // Opening a dialog tries again.
    }, 2000);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!copiedShare) return;
    const timer = window.setTimeout(() => setCopiedShare(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copiedShare]);

  useEffect(() => {
    if (!paletteCopy) return;
    const timer = window.setTimeout(() => setPaletteCopy(null), 2500);
    return () => window.clearTimeout(timer);
  }, [paletteCopy]);

  useEffect(() => {
    const controller = new AbortController();
    setIsLoadingRecs(true);
    setRecommendationError(null);
    fetch(`/api/albums/${id}/similar?limit=18`, { signal: controller.signal })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok || !data.tiers) throw new Error(data.error || `HTTP ${response.status}`);
        setRecommendationTiers(data.tiers);
        setIsLoadingRecs(false);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        console.error('Failed to load recommendations:', error);
        setRecommendationError('Recommendations are temporarily unavailable. Please try again.');
        setIsLoadingRecs(false);
      });
    return () => controller.abort();
  }, [id, recommendationRetry]);

  const recommendations = recommendationTiers[mode];
  const commonReasons = useMemo(() => findCommonReasons(recommendations), [recommendations]);
  const recommendationHeading = mode === 'music_relation' ? 'Musically Related Albums' : 'More Like This Cover';
  const recommendationDescription = mode === 'art_style'
    ? 'Covers connected by verified color language, composition, medium, typography, and texture.'
    : mode === 'balanced'
      ? 'Albums connected by a verified visual relationship and music context.'
      : 'Albums connected by artist, genre/style, and release-era evidence. Artwork is shown for context.';

  const toggleSave = () => {
    toggleSavedAlbum(album);
  };

  const sharePath = getAlbumSharePath(id, country);
  const shareUrl = shareOrigin ? getAbsoluteUrl(sharePath, shareOrigin) : sharePath;

  const handleShare = () => {
    setIsShareOpen(true);
  };

  // Reaching for the button is enough to start loading the dialog and card.
  const prepareShare = () => {
    void loadShareCardModal();
    prefetchPoster(getAlbumPosterPath(album.id, album.country), getAlbumShareFilename(album.title, album.artistName, 'cover-post'));
  };

  const handleCopyShare = useCallback(async (): Promise<boolean> => {
    const copied = await copyText(shareUrl);
    if (copied) setCopiedShare(true);
    return copied;
  }, [shareUrl]);

  const copyPalette = async (value: string, label: string) => {
    setPaletteCopy({ label, failed: !(await copyText(value)) });
  };

  // Ambient palette wash color from dominant palette
  const palette = album.dominantPalette?.slice(0, 3).map((color) => color.hex) || ['#1a1a1a'];
  const ambientBackground = `radial-gradient(ellipse at 18% 0%, ${palette[0]} 0%, transparent 52%), radial-gradient(ellipse at 82% 12%, ${palette[1] || palette[0]} 0%, transparent 48%), radial-gradient(ellipse at 50% 24%, ${palette[2] || palette[0]} 0%, transparent 60%)`;
  const albumStorefront = getStorefront(album.country);

  const deezerUrl = deezerAlbumUrl(album.itunesCollectionId);
  const visiblePalette = limitPalette(album.dominantPalette, paletteDisplayLimit);

  return (
    <div className="relative min-h-screen">
      <Suspense fallback={null}><SharedCountryReader /></Suspense>
      
      {/* Dynamic Low-Opacity Palette Ambient Background Wash */}
      <div
        className="ambient-wash"
        style={{
          background: ambientBackground,
        }}
      />

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 pb-8 space-y-6 relative z-10">
        
        {/* Back Link */}
        <Link
          href={backLink.href}
          onClick={returnToBrowse}
          className="inline-flex min-h-11 items-center space-x-1.5 text-xs font-mono text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>{backLink.label}</span>
        </Link>

        {/* Hero Selected Album Gallery Entry Layout */}
        <section className="grid grid-cols-1 sm:grid-cols-12 gap-6 md:gap-8 lg:gap-12 items-start">
          
          {/* Prominent Square Artwork Display */}
          <div className="sm:col-span-5 relative aspect-square rounded-xl overflow-hidden shadow-2xl border border-[var(--border-color)] bg-[var(--bg-card)] group">
            <CoverArtwork src={album.artworkUrl} alt={`Cover artwork for ${album.title} by ${album.artistName}`} priority sizes="(max-width: 639px) calc(100vw - 2rem), 42vw" className="transition-transform duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.02]" />
            {album.artworkUrl && <button
              type="button"
              onClick={() => setIsArtworkFocused(true)}
              className="artwork-focus-trigger"
              aria-haspopup="dialog"
              aria-label={`View full cover artwork for ${album.title}`}
            >
              <Expand className="h-4 w-4" aria-hidden="true" />
              <span>View artwork</span>
            </button>}
          </div>

          {/* Archival Catalog Entry Details */}
          <div className="min-w-0 sm:col-span-7 space-y-6">
            
            {/* Title & Artist */}
            <div>
              <span className="text-xs font-mono uppercase tracking-widest text-[var(--text-muted)] block mb-1">
                {[album.genre, album.releaseYear || ''].filter(Boolean).join(' • ')}
              </span>
              <h1 className={`${album.title.length > 60 ? 'text-2xl lg:text-4xl' : 'text-3xl md:text-4xl lg:text-5xl'} break-words font-serif font-normal text-[var(--text-primary)] leading-tight`}>
                {album.title}
              </h1>
              <p className="text-lg sm:text-xl text-[var(--text-muted)] font-sans mt-1">
                {album.artistName}
              </p>
            </div>

            {/* Extracted palette — up to ten meaningful colors */}
            {album.dominantPalette && album.dominantPalette.length > 0 && (
                <PaletteDepth
                  label="Extracted palette"
                  palette={album.dominantPalette}
                  displayLimit={paletteDisplayLimit}
                  onDisplayLimitChange={setPaletteDisplayLimit}
                  className="palette-depth--album"
                >
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="flex flex-wrap items-center gap-2">
                  {visiblePalette.map((p, idx) => (
                    <div key={idx} className="flex items-center space-x-1">
                      <button
                        type="button"
                        className="h-11 w-11 cursor-pointer rounded-xl border theme-swatch-border shadow-sm transition-transform duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:scale-[1.03]"
                        style={{ backgroundColor: p.hex }}
                        title={`Copy ${p.hex}`}
                        aria-label={`Copy ${p.hex}`}
                        onClick={() => void copyPalette(p.hex, p.hex)}
                      />
                      <span className="text-[11px] font-mono text-[var(--text-muted)] hidden lg:inline">
                        {p.hex}
                      </span>
                    </div>
                  ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex rounded-full border border-[var(--border-color)] p-0.5" role="group" aria-label="Palette format">
                      {PALETTE_FORMATS.map((format) => (
                        <button
                          key={format.id}
                          type="button"
                          aria-pressed={paletteFormat === format.id}
                          onClick={() => setPaletteFormat(format.id)}
                          className={`min-h-10 rounded-full px-2.5 text-[11px] font-mono transition-colors ${paletteFormat === format.id ? 'bg-[var(--accent-soft)] text-[var(--text-primary)]' : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'}`}
                        >
                          {format.label}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => void copyPalette(formatPalette(visiblePalette, paletteFormat), 'palette')}
                      className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border border-[var(--border-color)] px-3 text-[11px] font-mono text-[var(--text-muted)] transition-colors hover:bg-[var(--accent-soft)] hover:text-[var(--text-primary)]"
                    >
                      {paletteCopy && !paletteCopy.failed ? <Check className="h-3 w-3 theme-success" /> : <Copy className="h-3 w-3" />}
                      <span aria-live="polite">{paletteCopy ? (paletteCopy.failed ? 'Copy failed' : `Copied ${paletteCopy.label}`) : 'Copy palette'}</span>
                    </button>
                  </div>
                </div>
                </PaletteDepth>
            )}

            {/* Archival Catalog Metadata Table */}
            <div className="grid grid-cols-2 xl:grid-cols-4 gap-4 p-4 rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)]/50 text-xs">
              <div>
                <span className="text-[var(--text-muted)] block">Label</span>
                <span className="font-semibold text-[var(--text-primary)] truncate block" title={album.label}>{album.label || 'Not listed'}</span>
              </div>
              <div>
                <span className="text-[var(--text-muted)] block">Length</span>
                <span className="font-semibold text-[var(--text-primary)]">{album.trackCount ? `${album.trackCount} ${album.trackCount === 1 ? 'track' : 'tracks'}` : 'Not listed'}</span>
              </div>
              <div>
                <span className="text-[var(--text-muted)] block">Lyrics</span>
                <span className="font-semibold text-[var(--text-primary)] flex items-center space-x-1">
                  {album.explicitness === 'explicit' ? (
                    <span className="theme-danger flex items-center"><ShieldAlert className="w-3 h-3 mr-1" /> Explicit</span>
                  ) : (
                    EXPLICITNESS[album.explicitness || ''] || 'Not listed'
                  )}
                </span>
              </div>
              <div>
                <span className="text-[var(--text-muted)] block">{album.storeUrl ? 'Country store' : 'Released'}</span>
                <span className="font-semibold text-[var(--text-primary)]">
                  {album.storeUrl ? `${albumStorefront.label} (${album.country})` : formatReleaseDate(album.releaseDate, album.releaseYear)}
                </span>
              </div>
            </div>

            {/* Action Buttons */}
            <div className="grid grid-cols-2 gap-3 pt-2 lg:flex lg:flex-wrap">
              {album.storeUrl && (
                <a
                  href={album.storeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="col-span-2 inline-flex w-full lg:w-auto justify-center items-center space-x-2 px-4 py-3 rounded-lg bg-[var(--accent-editorial)] text-[var(--bg-canvas)] hover:opacity-90 transition-opacity text-xs font-semibold shadow-md"
                >
                  <Music className="w-4 h-4" />
                  <span>View on Apple Music</span>
                  <ExternalLink className="w-3.5 h-3.5 opacity-70" />
                </a>
              )}
              {!album.storeUrl && deezerUrl && (
                <a
                  href={deezerUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="col-span-2 inline-flex w-full lg:w-auto justify-center items-center space-x-2 px-4 py-3 rounded-lg bg-[var(--accent-editorial)] text-[var(--bg-canvas)] hover:opacity-90 transition-opacity text-xs font-semibold shadow-md"
                >
                  <Music className="w-4 h-4" />
                  <span>View on Deezer</span>
                  <ExternalLink className="w-3.5 h-3.5 opacity-70" />
                </a>
              )}

              <button
                type="button"
                onClick={toggleSave}
                aria-pressed={isSaved}
                className={`inline-flex w-full lg:w-auto justify-center items-center space-x-2 px-4 py-3 rounded-lg border text-xs font-medium transition-colors ${
                  isSaved
                     ? 'theme-success-soft border'
                    : 'border-[var(--border-color)] text-[var(--text-primary)] hover:bg-[var(--accent-soft)]'
                }`}
              >
                {isSaved ? <Check className="w-4 h-4 theme-success" /> : <Bookmark className="w-4 h-4" />}
                <span>{isSaved ? 'Saved' : 'Save artwork'}</span>
              </button>

              <button
                type="button"
                onClick={handleShare}
                onPointerEnter={prepareShare}
                onFocus={prepareShare}
                className="inline-flex w-full lg:w-auto justify-center items-center space-x-2 px-4 py-3 rounded-lg border border-[var(--border-color)] text-[var(--text-primary)] hover:bg-[var(--accent-soft)] transition-colors text-xs font-medium"
              >
                <Share2 className="w-4 h-4" />
                <span>Share</span>
              </button>
            </div>

          </div>
        </section>

        {/* "More Like This Cover": the album's precomputed recommendations */}
          <section className="!mt-16 space-y-6 pt-10 border-t border-[var(--border-color)]">
            
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
              <div>
                <h2 className="text-2xl sm:text-3xl font-serif font-normal text-[var(--text-primary)]">
                  {recommendationHeading}
                </h2>
                <p className="text-xs sm:text-sm text-[var(--text-muted)] font-sans mt-1">
                  {recommendationDescription}
                </p>
              </div>

              {/* 3 User-Selectable Search Mode Selector Pills */}
              <div role="group" aria-label="Ranking mode" className="grid grid-cols-3 w-full lg:w-auto lg:shrink-0 items-center gap-1 p-1 rounded-full border border-[var(--border-color)] bg-[var(--bg-card)] text-[11px] sm:text-xs">
                {MODES.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={mode === option.id}
                    onClick={() => setMode(option.id)}
                    title={option.hint}
                    className={`min-h-11 min-w-0 rounded-full px-1.5 sm:px-4 py-2 font-medium whitespace-nowrap transition-colors ${
                      mode === option.id
                        ? 'bg-[var(--accent-editorial)] text-[var(--bg-canvas)] shadow-sm'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Grid View */}
            {isLoadingRecs ? (
              <RecommendationLoading />
            ) : recommendationError ? (
              <div className="text-center py-16 border border-dashed border-[var(--border-color)] rounded-xl space-y-3">
                <p className="text-sm text-[var(--text-muted)]">{recommendationError}</p>
                <button type="button" onClick={() => setRecommendationRetry((value) => value + 1)} className="premium-button premium-button--secondary">Try again</button>
              </div>
            ) : recommendations.length === 0 ? (
              <div className="text-center py-16 border border-dashed border-[var(--border-color)] rounded-xl space-y-3">
                <p className="text-sm text-[var(--text-muted)]">
                  {mode === 'music_relation' ? 'No music relationships found in the current candidate pool.' : 'No strong visual matches found in the current candidate pool.'}
                </p>
                <p className="text-xs text-[var(--text-muted)]">
                  Try switching modes or exploring other record covers.
                </p>
              </div>
            ) : (
              <>
                <div className="recommendation-grid animate-fade-in">
                  {recommendations.map((rec) => (
                    <AlbumCard
                      key={rec.album.itunesCollectionId}
                      album={rec.album}
                      similarity={rec}
                      mode={mode}
                      commonReasons={commonReasons}
                      onWhyMatchClick={setSelectedWhyMatch}
                    />
                  ))}
                </div>
                {mode === 'art_style' && recommendations.length < 18 && (
                  <p className="mt-5 text-center text-xs text-[var(--text-muted)]" role="status">
                    Showing {recommendations.length} verified palette-compatible {recommendations.length === 1 ? 'match' : 'matches'}. No unrelated covers were added to fill the grid.
                  </p>
                )}
              </>
            )}
          </section>

        {/* Dialogs. Their own boundary: without it, the whole page would be
            swapped for its loading skeleton while a dialog's code arrives. */}
        <Suspense fallback={null}>
        {selectedWhyMatch && (
          <WhyMatchModal
            queryAlbum={album}
            result={selectedWhyMatch}
            mode={mode}
            onClose={() => setSelectedWhyMatch(null)}
          />
        )}

        {isArtworkFocused && (
          <ArtworkFocusModal album={album} onClose={() => setIsArtworkFocused(false)} />
        )}

        {isShareOpen && (
          <ShareCardModal
            album={album}
            copied={copiedShare}
            onCopyLink={handleCopyShare}
            onClose={() => setIsShareOpen(false)}
          />
        )}
        </Suspense>

      </div>
    </div>
  );
}
