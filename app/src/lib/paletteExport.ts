export type PaletteFormat = 'hex' | 'css' | 'json';

export const PALETTE_FORMATS: ReadonlyArray<{ id: PaletteFormat; label: string }> = [
  { id: 'hex', label: 'HEX' },
  { id: 'css', label: 'CSS' },
  { id: 'json', label: 'JSON' },
];

/** A cover palette as text to paste into a design or stylesheet. */
export function formatPalette(palette: Array<{ hex: string }>, format: PaletteFormat): string {
  const colors = palette.map(({ hex }) => hex);
  if (format === 'css') return `:root {\n${colors.map((hex, index) => `  --cover-${index + 1}: ${hex};`).join('\n')}\n}`;
  if (format === 'json') return JSON.stringify(colors);
  return colors.join(', ');
}
