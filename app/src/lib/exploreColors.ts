/**
 * The Explore colour slider's fixed swatches. Shared by the slider and the
 * offline catalog pipeline, which precomputes each cover's matches
 * (`color_families`) with `matchesColorFilter` against these exact hexes.
 * Changing a hex here requires re-running the pipeline's features stage.
 */
export const EXPLORE_COLORS = [
  { id: 'red', label: 'Red', hex: '#dc2626' },
  { id: 'orange', label: 'Orange', hex: '#ea580c' },
  { id: 'amber', label: 'Amber/Yellow', hex: '#d97706' },
  { id: 'green', label: 'Green', hex: '#16a34a' },
  { id: 'teal', label: 'Teal/Cyan', hex: '#0d9488' },
  { id: 'blue', label: 'Blue', hex: '#2563eb' },
  { id: 'purple', label: 'Indigo/Purple', hex: '#7c3aed' },
  { id: 'pink', label: 'Pink/Magenta', hex: '#db2777' },
  { id: 'monochrome', label: 'Monochrome', hex: '#18181b' },
  { id: 'neutral', label: 'Neutral/White', hex: '#f8fafc' },
] as const;

export type ExploreColorId = (typeof EXPLORE_COLORS)[number]['id'];

/** The swatch for a URL or API value: its id ('red') or its hex ('#dc2626'). */
export function findExploreColor(value: string | null | undefined): (typeof EXPLORE_COLORS)[number] | null {
  const wanted = (value || '').trim().toLowerCase();
  if (!wanted) return null;
  return EXPLORE_COLORS.find((color) => color.id === wanted || color.hex === wanted) ?? null;
}
