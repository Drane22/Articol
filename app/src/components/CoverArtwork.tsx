'use client';

import React, { useEffect, useState } from 'react';
import { ImageOff, RotateCw } from 'lucide-react';
import { getArtworkSources } from '@/lib/artworkSources';

interface CoverArtworkProps {
  src: string;
  alt: string;
  priority?: boolean;
  sizes: string;
  className?: string;
}

export function CoverArtwork({ src, alt, sizes, priority = false, className = '' }: CoverArtworkProps) {
  const [mode, setMode] = useState<'direct' | 'proxy' | 'failed'>('direct');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setMode('direct');
    setAttempt(0);
  }, [src]);

  const handleError = () => {
    setMode((current) => {
      // Our proxy still reaches covers when a blocker stops the store's CDN.
      if (current === 'direct') return 'proxy';
      return 'failed';
    });
  };

  const handleRetry = (event: React.MouseEvent) => {
    // The fallback can sit inside a card's link.
    event.preventDefault();
    event.stopPropagation();
    setMode('direct');
    setAttempt((v) => v + 1);
  };

  if (!src || mode === 'failed') {
    return (
      <div className="cover-artwork-fallback">
        <ImageOff className="w-6 h-6" aria-hidden="true" />
        <span>Cover unavailable</span>
        {src && (
          <button type="button" onClick={handleRetry} className="cover-retry">
            <RotateCw className="w-3 h-3" />
            Retry
          </button>
        )}
      </div>
    );
  }

  const sources = getArtworkSources(src, mode === 'proxy');

  return (
    <img
      key={`${src}-${attempt}-${mode}`}
      src={sources.src}
      srcSet={sources.srcSet}
      sizes={sources.srcSet ? sizes : undefined}
      alt={alt}
      loading={priority ? 'eager' : 'lazy'}
      fetchPriority={priority ? 'high' : 'auto'}
      decoding="async"
      referrerPolicy="no-referrer"
      onError={handleError}
      className={`absolute inset-0 h-full w-full object-cover ${className}`}
    />
  );
}
