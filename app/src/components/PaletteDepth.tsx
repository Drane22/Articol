import React, { useState } from 'react';
import type { DominantColor } from '@/lib/types';
import {
  DEFAULT_PALETTE_DISPLAY_LIMIT,
  getPaletteDepth,
  limitPalette,
  MAX_PALETTE_COLORS,
  type PaletteDisplayLimit,
} from '@/lib/palette';

interface PaletteDepthProps {
  label: string;
  palette: DominantColor[];
  className?: string;
  displayLimit?: PaletteDisplayLimit;
  onDisplayLimitChange?: (limit: PaletteDisplayLimit) => void;
  /** Shown in place of the read-only swatch rail. */
  children?: React.ReactNode;
}

export function PaletteDepth({
  label,
  palette,
  className = '',
  displayLimit,
  onDisplayLimitChange,
  children,
}: PaletteDepthProps) {
  const [internalDisplayLimit, setInternalDisplayLimit] = useState<PaletteDisplayLimit>(DEFAULT_PALETTE_DISPLAY_LIMIT);
  const activeDisplayLimit = displayLimit ?? internalDisplayLimit;
  const colors = limitPalette(palette, activeDisplayLimit);
  const depth = getPaletteDepth(palette);
  const isExpanded = activeDisplayLimit === MAX_PALETTE_COLORS;
  const setDisplayLimit = (nextLimit: PaletteDisplayLimit) => {
    setInternalDisplayLimit(nextLimit);
    onDisplayLimitChange?.(nextLimit);
  };

  return (
    <div className={`palette-depth ${className}`.trim()}>
      <div className="palette-depth__header">
        <span>{label}</span>
        {depth > DEFAULT_PALETTE_DISPLAY_LIMIT && (
          <button
            type="button"
            className="palette-depth__toggle"
            onClick={() => setDisplayLimit(isExpanded ? DEFAULT_PALETTE_DISPLAY_LIMIT : MAX_PALETTE_COLORS)}
          >
            {isExpanded ? `Show ${DEFAULT_PALETTE_DISPLAY_LIMIT} colors` : `Show all ${depth} colors`}
          </button>
        )}
      </div>
      {children ?? <div
        className="palette-depth__rail"
        role="img"
        data-slots={activeDisplayLimit}
        aria-label={`${label}: showing ${colors.length} of ${depth || MAX_PALETTE_COLORS} palette colors`}
      >
        {Array.from({ length: activeDisplayLimit }, (_, index) => {
          const color = colors[index];
          return (
            <span
              key={`${label}-${index}`}
              className={color ? 'is-filled' : 'is-empty'}
              style={color ? { backgroundColor: color.hex } : undefined}
              title={color?.hex || `Palette slot ${index + 1} is not available`}
            />
          );
        })}
      </div>}
    </div>
  );
}
