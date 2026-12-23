'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Download, LoaderCircle, Share2, X } from 'lucide-react';
import { CoverArtwork } from '@/components/CoverArtwork';
import { DialogFrame } from '@/components/DialogFrame';
import { PaletteArtCanvas } from '@/components/PaletteArtCanvas';
import {
  buildPaletteArtModel,
  PALETTE_ART_STYLES,
  parsePaletteInputColors,
  type PaletteArtStyle,
} from '@/lib/paletteArtwork';
import { fetchPosterFile, prefetchPoster } from '@/lib/posterAssets';
import {
  getAlbumPortraitShareImagePath,
  getAlbumShareFilename,
  isShareCancellation,
  supportsNativeFileShare,
} from '@/lib/share';
import { getShareGround, getShareTitleSize, truncateText } from '@/lib/shareLayout';
import type { Album } from '@/lib/types';

interface ShareCardModalProps {
  album: Album;
  /** Address of the cover card. */
  portraitImageUrl: string;
  copied: boolean;
  onCopyLink: () => Promise<boolean>;
  onClose: () => void;
}

type Design = 'cover' | PaletteArtStyle;

interface ReadyCard { design: Design; file: File; previewUrl: string }

const DESIGNS: Array<{ id: Design; label: string; description: string }> = [
  { id: 'cover', label: 'Album cover', description: 'The original cover on a ground taken from its colors' },
  ...PALETTE_ART_STYLES,
];

function downloadFile(file: File) {
  const objectUrl = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = file.name;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Some browsers start the download after this tick; keep the URL alive for it.
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 30_000);
}

/** Draws the card in the page at once, laid out like the file that replaces it. */
function CardPreview({ album, design }: { album: Album; design: Design }) {
  const palette = parsePaletteInputColors(album.dominantPalette);
  const { ground, ink, muted } = getShareGround(palette, design === 'cover' ? 'cover' : 'palette');
  const { colors } = buildPaletteArtModel(palette, '', 'chromatic-bloom');
  return (
    <div className="share-card" style={{ backgroundColor: ground, color: ink }} aria-hidden="true">
      <div className="share-card__art">
        {design === 'cover'
          ? <CoverArtwork src={album.artworkUrl} alt="" sizes="(max-width: 767px) 60vw, 380px" priority />
          : <PaletteArtCanvas colors={palette} artStyle={design} seed={album.id} visualFeatures={album.visualFeatures} />}
      </div>
      <div className="share-card__strip">
        {colors.map((color) => (
          <span key={color.index} style={{ backgroundColor: color.sourceHex, flexGrow: Math.max(0.05, color.normalizedWeight) }} />
        ))}
      </div>
      <div className="share-card__text">
        <p className="share-card__title" style={{ fontSize: `${getShareTitleSize(album.title, 'portrait') / 10.8}cqw` }}>{truncateText(album.title)}</p>
        <p className="share-card__artist">{album.artistName}</p>
        <p className="share-card__meta" style={{ color: muted }}><span>{album.releaseYear || ''}</span><span>articol</span></p>
      </div>
    </div>
  );
}

export function ShareCardModal({ album, portraitImageUrl, copied, onCopyLink, onClose }: ShareCardModalProps) {
  const [design, setDesign] = useState<Design>('cover');
  const [ready, setReady] = useState<ReadyCard | null>(null);
  const [failed, setFailed] = useState<Design | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [isSharing, setIsSharing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const previewUrlRef = useRef<string | null>(null);

  const palette = useMemo(() => parsePaletteInputColors(album.dominantPalette), [album.dominantPalette]);
  const cards = useMemo(() => Object.fromEntries(DESIGNS.map(({ id }) => [id, id === 'cover'
    ? { url: portraitImageUrl, filename: getAlbumShareFilename(album.title, album.artistName) }
    : {
      url: getAlbumPortraitShareImagePath(album.id, album.country, {
        variant: 'palette',
        style: id,
        album: { title: album.title, artistName: album.artistName, releaseYear: album.releaseYear, palette },
      }),
      filename: getAlbumShareFilename(album.title, album.artistName, id),
    }])) as Record<Design, { url: string; filename: string }>, [album, palette, portraitImageUrl]);

  const { url, filename } = cards[design];
  const current = DESIGNS.find((option) => option.id === design)!;
  const card = ready?.design === design ? ready : null;
  const hasFailed = failed === design;

  useEffect(() => {
    let isCurrent = true;
    setFailed(null);
    fetchPosterFile(url, filename)
      .then((file) => {
        if (!isCurrent) return;
        const previousUrl = previewUrlRef.current;
        previewUrlRef.current = URL.createObjectURL(file);
        if (previousUrl) URL.revokeObjectURL(previousUrl);
        setReady({ design, file, previewUrl: previewUrlRef.current });
      })
      .catch(() => {
        if (isCurrent) setFailed(design);
      });
    return () => { isCurrent = false; };
  }, [attempt, design, filename, url]);

  useEffect(() => () => {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    previewUrlRef.current = null;
  }, []);

  const chooseDesign = (next: Design) => {
    setMessage(null);
    setDesign(next);
  };

  const handleShare = async () => {
    if (!card) return;
    setMessage(null);
    if (!supportsNativeFileShare(navigator, [card.file])) {
      downloadFile(card.file);
      setMessage('Image downloaded. Post it from your photos or files.');
      return;
    }
    setIsSharing(true);
    try {
      await navigator.share({
        files: [card.file],
        title: `${album.title} - ${album.artistName}`,
        text: `${album.title} by ${album.artistName}, found on Articol.`,
      });
    } catch (error) {
      if (!isShareCancellation(error)) {
        downloadFile(card.file);
        setMessage('The share sheet did not open, so the image was downloaded.');
      }
    } finally {
      setIsSharing(false);
    }
  };

  const handleDownload = () => {
    if (!card) return;
    downloadFile(card.file);
    setMessage('Image downloaded.');
  };

  const handleCopyLink = async () => {
    setMessage(await onCopyLink() ? null : 'The link could not be copied in this browser.');
  };

  return (
    <DialogFrame ariaLabelledBy="share-card-title" onClose={onClose} panelClassName="share-studio" scrollContent={false}>
      {({ closeButtonRef, requestClose }) => (
        <>
          <header className="share-studio__header">
            <h2 id="share-card-title" className="share-studio__title">Share {album.title}</h2>
            <button ref={closeButtonRef} type="button" onClick={requestClose} className="icon-button icon-button--quiet shrink-0" aria-label="Close share dialog">
              <X className="h-5 w-5" strokeWidth={1.5} />
            </button>
          </header>

          <div className="share-studio__body">
            <div className="share-studio__preview" aria-busy={!card && !hasFailed}>
              <CardPreview album={album} design={design} />
              {card && (
                <img
                  key={card.previewUrl}
                  src={card.previewUrl}
                  alt={`${current.label} share card for ${album.title} by ${album.artistName}`}
                  className="share-studio__image"
                />
              )}
            </div>

            <fieldset className="share-studio__designs" disabled={isSharing}>
              <legend>Design</legend>
              <div className="share-studio__options">
                {DESIGNS.map((option) => (
                  <label
                    key={option.id}
                    className="share-option"
                    onPointerEnter={() => prefetchPoster(cards[option.id].url, cards[option.id].filename)}
                  >
                    <input
                      type="radio"
                      name="share-design"
                      value={option.id}
                      checked={design === option.id}
                      onChange={() => chooseDesign(option.id)}
                      className="sr-only"
                    />
                    <span className="share-option__preview" aria-hidden="true">
                      {option.id === 'cover'
                        ? <CoverArtwork src={album.artworkUrl} alt="" sizes="96px" priority />
                        : <PaletteArtCanvas colors={palette} artStyle={option.id} seed={album.id} visualFeatures={album.visualFeatures} />}
                    </span>
                    <span className="share-option__label">{option.label}</span>
                  </label>
                ))}
              </div>
              <p className="share-studio__description">{current.description}.</p>
            </fieldset>
          </div>

          <footer className="share-studio__footer">
            <p className="share-studio__status" role={hasFailed ? 'alert' : 'status'}>
              {hasFailed ? (
                <>
                  <span>The image could not be made. The album link still works.</span>
                  <button type="button" onClick={() => setAttempt((value) => value + 1)}>Try again</button>
                </>
              ) : message}
            </p>
            <div className="share-studio__actions">
              <button type="button" onClick={() => void handleShare()} disabled={!card || isSharing} className="premium-button premium-button--primary">
                {!card && !hasFailed
                  ? <LoaderCircle className="h-4 w-4 animate-spin" strokeWidth={1.5} aria-hidden="true" />
                  : <Share2 className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />}
                <span>Share image</span>
              </button>
              <button type="button" onClick={handleDownload} disabled={!card || isSharing} className="premium-button premium-button--secondary">
                <Download className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                <span>Download</span>
              </button>
              <button type="button" onClick={() => void handleCopyLink()} className="premium-button premium-button--secondary">
                {copied ? <Check className="h-4 w-4 theme-success" strokeWidth={1.5} aria-hidden="true" /> : <Copy className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />}
                <span aria-live="polite">{copied ? 'Copied' : 'Copy link'}</span>
              </button>
            </div>
          </footer>
        </>
      )}
    </DialogFrame>
  );
}
