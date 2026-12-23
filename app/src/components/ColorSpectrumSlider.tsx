'use client';

import React, { useEffect, useRef } from 'react';
import { EXPLORE_COLORS } from '@/lib/exploreColors';

interface ColorSpectrumSliderProps {
  onColorSelect: (hex: string | null) => void;
  selectedColor: string | null;
}

const SPECTRUM_COLORS: { label: string; hex: string | null }[] = [
  { label: 'All', hex: null },
  ...EXPLORE_COLORS.map(({ label, hex }) => ({ label, hex })),
];

export const ColorSpectrumSlider: React.FC<ColorSpectrumSliderProps> = ({
  onColorSelect,
  selectedColor,
}) => {
  // On a phone the row is wider than the screen: show the chosen color.
  const rowRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = rowRef.current;
    const chip = row?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!row || !chip) return;
    const offset = chip.getBoundingClientRect().left - row.getBoundingClientRect().left;
    row.scrollLeft += offset - (row.clientWidth - chip.clientWidth) / 2;
  }, [selectedColor]);

  return (
    <div className="w-full">
      <div className="flex min-h-11 justify-between items-center text-xs font-mono text-[var(--text-muted)]">
        <span>Color Spectrum Filter</span>
        {selectedColor && (
          <button
            type="button"
            onClick={() => onColorSelect(null)}
            className="inline-flex min-h-11 items-center px-2 text-[var(--text-primary)] hover:underline"
          >
            Clear spectrum
          </button>
        )}
      </div>

      <div ref={rowRef} className="flex items-center space-x-2 -mx-4 overflow-x-auto px-4 py-1.5 scrollbar-none sm:-mx-1 sm:px-1" role="group" aria-label="Color">
        {SPECTRUM_COLORS.map((c, idx) => {
          const isSelected = selectedColor === c.hex;
          return (
            <button
              key={idx}
              type="button"
              aria-pressed={isSelected}
              onClick={() => onColorSelect(c.hex)}
              className={`min-h-11 flex-shrink-0 flex items-center space-x-1.5 px-3 py-1.5 rounded-full text-xs transition-[border-color,background-color,color] duration-200 border ${
                isSelected
                  ? 'border-[var(--text-primary)] font-semibold shadow-sm bg-[var(--accent-soft)]'
                  : 'border-[var(--border-color)] hover:border-[var(--text-muted)] text-[var(--text-muted)]'
              }`}
            >
              {c.hex !== null ? (
                <span
                  className="w-3 h-3 rounded-full border theme-swatch-border"
                  style={{ backgroundColor: c.hex }}
                />
              ) : (
                <span className="w-3 h-3 rounded-full bg-gradient-to-r from-red-500 via-green-500 to-blue-500 inline-block" />
              )}
              <span>{c.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
