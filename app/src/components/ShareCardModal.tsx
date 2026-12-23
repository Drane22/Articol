'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Download, LoaderCircle, Share2, X } from 'lucide-react';
import { DialogFrame } from '@/components/DialogFrame';
import { PALETTE_ART_STYLES, parsePaletteInputColors, type PaletteArtStyle } from '@/lib/paletteArtwork';
import { fetchPosterFile, prefetchPoster } from '@/lib/posterAssets';
import { DOWNLOAD_FORMATS, getPosterGround, MAX_HEADING_LENGTH, POSTER_FORMATS, POSTER_PARTS, type DownloadFormat, type PosterFormat, type PosterPart, type PosterText } from '@/lib/posterLayout';
import { getAlbumPosterPath, getAlbumShareFilename, isShareCancellation, supportsNativeFileShare } from '@/lib/share';
import type { Album } from '@/lib/types';

interface ShareCardModalProps {
  album: Album;
  copied: boolean;
  onCopyLink: () => Promise<boolean>;
  onClose: () => void;
}

type Design = 'cover' | PaletteArtStyle;

interface ReadyPoster { url: string; design: Design; size: DownloadFormat; file: File; previewUrl: string }

const DESIGNS: Array<{ id: Design; label: string; description: string }> = [
  { id: 'cover', label: 'Album cover', description: 'The original sleeve, edge to edge' },
  ...PALETTE_ART_STYLES,
];

const SIZE_LABELS: Record<DownloadFormat, { label: string; detail: string; use: string }> = {
  post: { label: 'Post', detail: '4:5', use: 'for a feed' },
  story: { label: 'Phone', detail: '9:16', use: 'for a story or a phone wallpaper' },
  print: { label: 'Print', detail: '8 × 10 in', use: 'sharp enough to frame' },
  desktop: { label: 'Desktop', detail: '16:9', use: 'for a computer wallpaper' },
};

const PART_LABELS: Record<PosterPart, string> = { title: 'Title', artist: 'Artist and year', brand: 'articol' };
/** Phones and short windows show one of these at a time; larger ones show all three. */
const PANELS = [{ id: 'design', label: 'Design' }, { id: 'size', label: 'Size' }, { id: 'text', label: 'Text' }] as const;
type Panel = (typeof PANELS)[number]['id'];
const NO_TEXT: PosterText = { hide: POSTER_PARTS };
const TYPING_PAUSE_MS = 500;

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

/** The title to ask for, or '' when it is still the album's own. */
function toHeading(input: string, albumTitle: string): string {
  const typed = input.trim().replace(/\s+/g, ' ');
  return typed === albumTitle.trim() ? '' : typed;
}

export function ShareCardModal({ album, copied, onCopyLink, onClose }: ShareCardModalProps) {
  const [design, setDesign] = useState<Design>('cover');
  const [size, setSize] = useState<DownloadFormat>('post');
  const [panel, setPanel] = useState<Panel>('design');
  const [titleInput, setTitleInput] = useState(album.title);
  const [heading, setHeading] = useState('');
  const [hidden, setHidden] = useState<PosterPart[]>([]);
  const [ready, setReady] = useState<ReadyPoster | null>(null);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [isSharing, setIsSharing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const previewUrlRef = useRef<string | null>(null);

  const palette = useMemo(() => parsePaletteInputColors(album.dominantPalette), [album.dominantPalette]);
  const { ground } = useMemo(() => getPosterGround(palette), [palette]);
  // A title taken off, or left as it was, asks for nothing special.
  const text: PosterText = { heading: hidden.includes('title') ? undefined : heading, hide: hidden };
  const posterUrl = (style: Design, format: PosterFormat) => getAlbumPosterPath(album.id, album.country, {
    size: format,
    // The small pictures show the art alone; words would be too small to read.
    text: format === 'thumb' ? NO_TEXT : text,
    ...(style !== 'cover' && {
      style,
      album: { title: album.title, artistName: album.artistName, releaseYear: album.releaseYear, palette },
    }),
  });
  const posterFilename = (style: Design, format: DownloadFormat) => (
    getAlbumShareFilename(album.title, album.artistName, `${style}-${format}`)
  );

  const url = posterUrl(design, size);
  const filename = posterFilename(design, size);
  const current = DESIGNS.find((option) => option.id === design)!;
  const { width, height } = POSTER_FORMATS[size];
  const isTyping = !hidden.includes('title') && toHeading(titleInput, album.title) !== heading;
  const poster = ready?.url === url && !isTyping ? ready : null;
  // With only the words changed, the last poster stays up until the next one.
  const shown = poster ?? (ready?.design === design && ready.size === size ? ready : null);
  const hasFailed = failedUrl === url;

  useEffect(() => {
    const timer = window.setTimeout(() => setHeading(toHeading(titleInput, album.title)), TYPING_PAUSE_MS);
    return () => window.clearTimeout(timer);
  }, [album.title, titleInput]);

  useEffect(() => {
    let isCurrent = true;
    setFailedUrl(null);
    fetchPosterFile(url, filename)
      .then((file) => {
        if (!isCurrent) return;
        const previousUrl = previewUrlRef.current;
        previewUrlRef.current = URL.createObjectURL(file);
        if (previousUrl) URL.revokeObjectURL(previousUrl);
        setReady({ url, design, size, file, previewUrl: previewUrlRef.current });
      })
      .catch(() => {
        if (isCurrent) setFailedUrl(url);
      });
    return () => { isCurrent = false; };
  }, [attempt, design, filename, size, url]);

  useEffect(() => () => {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    previewUrlRef.current = null;
  }, []);

  const handleShare = async () => {
    if (!poster) return;
    setMessage(null);
    if (!supportsNativeFileShare(navigator, [poster.file])) {
      downloadFile(poster.file);
      setMessage('Image downloaded. Post it from your photos or files.');
      return;
    }
    setIsSharing(true);
    try {
      await navigator.share({
        files: [poster.file],
        title: `${album.title} - ${album.artistName}`,
        text: `${album.title} by ${album.artistName}, found on Articol.`,
      });
    } catch (error) {
      if (!isShareCancellation(error)) {
        downloadFile(poster.file);
        setMessage('The share sheet did not open, so the image was downloaded.');
      }
    } finally {
      setIsSharing(false);
    }
  };

  const handleDownload = () => {
    if (!poster) return;
    downloadFile(poster.file);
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
            <div className="share-studio__stage">
              <div
                className="share-studio__preview"
                style={{ '--ratio': width / height, backgroundColor: ground } as React.CSSProperties}
                aria-busy={!poster && !hasFailed}
              >
                {shown ? (
                  <img
                    key={shown.previewUrl}
                    src={shown.previewUrl}
                    alt={`${current.label} poster for ${album.title} by ${album.artistName}`}
                    className="share-studio__image"
                  />
                ) : (
                  // The small picture stands in, softly, until the full file arrives.
                  <img key={design} src={posterUrl(design, 'thumb')} alt="" className="share-studio__image share-studio__image--waiting" />
                )}
                {!poster && !hasFailed && <LoaderCircle className="share-studio__spinner animate-spin" strokeWidth={1.5} aria-hidden="true" />}
              </div>
            </div>

            <div className="share-studio__choices">
              <div className="share-studio__tabs" role="group" aria-label="Poster options">
                {PANELS.map(({ id, label }) => (
                  <button key={id} type="button" aria-pressed={panel === id} onClick={() => setPanel(id)}>{label}</button>
                ))}
              </div>

              <fieldset className={panel === 'size' ? 'is-current' : undefined} disabled={isSharing}>
                <legend>
                  <span className="share-studio__legend">Size</span>
                  <span className="share-studio__note">{width} × {height} pixels, {SIZE_LABELS[size].use}</span>
                </legend>
                <div className="share-studio__sizes">
                  {DOWNLOAD_FORMATS.map((format) => (
                    <label key={format} className="share-size">
                      <input
                        type="radio"
                        name="share-size"
                        value={format}
                        checked={size === format}
                        onChange={() => { setMessage(null); setSize(format); }}
                        className="sr-only"
                      />
                      <span className="share-size__label">{SIZE_LABELS[format].label}</span>
                      <span className="share-size__detail">{SIZE_LABELS[format].detail}</span>
                    </label>
                  ))}
                </div>
              </fieldset>

              <fieldset className={panel === 'design' ? 'is-current' : undefined} disabled={isSharing}>
                <legend>
                  <span className="share-studio__legend">Design</span>
                  <span className="share-studio__note">{current.description}</span>
                </legend>
                <div className="share-studio__options">
                  {DESIGNS.map((option) => (
                    <label
                      key={option.id}
                      className="share-option"
                      onPointerEnter={(event) => {
                        // A finger dragging the row is not asking for every poster it touches.
                        if (event.pointerType === 'mouse' && size !== 'print') prefetchPoster(posterUrl(option.id, size), posterFilename(option.id, size));
                      }}
                    >
                      <input
                        type="radio"
                        name="share-design"
                        value={option.id}
                        checked={design === option.id}
                        onChange={() => { setMessage(null); setDesign(option.id); }}
                        className="sr-only"
                      />
                      <span className="share-option__preview" style={{ backgroundColor: ground }} aria-hidden="true">
                        <img src={posterUrl(option.id, 'thumb')} alt="" width={POSTER_FORMATS.thumb.width} height={POSTER_FORMATS.thumb.height} loading="lazy" decoding="async" />
                      </span>
                      <span className="share-option__label">{option.label}</span>
                    </label>
                  ))}
                </div>
              </fieldset>

              <fieldset className={panel === 'text' ? 'is-current' : undefined} disabled={isSharing}>
                <legend>
                  <span className="share-studio__legend">Text</span>
                  <span className="share-studio__note">Choose what is printed</span>
                </legend>
                <div className="share-studio__parts">
                  {POSTER_PARTS.map((part) => (
                    <label key={part} className="share-part">
                      <input
                        type="checkbox"
                        checked={!hidden.includes(part)}
                        onChange={(event) => {
                          const isShown = event.target.checked;
                          setMessage(null);
                          setHidden((parts) => POSTER_PARTS.filter((item) => (item === part ? !isShown : parts.includes(item))));
                        }}
                        className="sr-only"
                      />
                      <Check className="share-part__check" strokeWidth={2.25} aria-hidden="true" />
                      <span className={part === 'brand' ? 'wordmark-articol' : undefined}>{PART_LABELS[part]}</span>
                    </label>
                  ))}
                </div>
                {!hidden.includes('title') && (
                  <input
                    type="text"
                    value={titleInput}
                    onChange={(event) => { setMessage(null); setTitleInput(event.target.value); }}
                    onBlur={() => { if (!titleInput.trim()) setTitleInput(album.title); }}
                    maxLength={MAX_HEADING_LENGTH}
                    placeholder={album.title}
                    aria-label="Title on the poster"
                    className="share-studio__title-input"
                    autoComplete="off"
                    enterKeyHint="done"
                  />
                )}
              </fieldset>
            </div>
          </div>

          <footer className="share-studio__footer">
            <p className="share-studio__status" role={hasFailed ? 'alert' : 'status'}>
              {hasFailed ? (
                <>
                  <span>The image could not be made. The album link still works.</span>
                  <button type="button" onClick={() => setAttempt((value) => value + 1)}>Try again</button>
                </>
              ) : message ?? (!poster && size === 'print' ? 'Drawing the print. This takes a few seconds.' : null)}
            </p>
            <div className="share-studio__actions">
              <button type="button" onClick={() => void handleShare()} disabled={!poster || isSharing} className="premium-button premium-button--primary">
                {!poster && !hasFailed
                  ? <LoaderCircle className="h-4 w-4 animate-spin" strokeWidth={1.5} aria-hidden="true" />
                  : <Share2 className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />}
                <span>Share image</span>
              </button>
              <button type="button" onClick={handleDownload} disabled={!poster || isSharing} className="premium-button premium-button--secondary">
                <Download className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                <span>Download</span>
              </button>
              <button type="button" onClick={() => void handleCopyLink()} className="premium-button premium-button--secondary share-studio__copy">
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
