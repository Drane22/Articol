/**
 * Editorial copy for the Explore lens cards. Lens membership and titles come
 * from the catalog (`catalog.lenses`, scored offline from `pipeline/lenses.json`);
 * this file only dresses them. A lens missing here still renders, with
 * the fallback copy.
 */
export interface LensCopy {
  eyebrow: string;
  description: string;
  /** Card accent colour (hex). */
  accent: string;
}

export const LENS_COPY: Record<string, LensCopy> = {
  'quiet-minimalism': { eyebrow: 'low-noise / high-space', description: 'Covers that let one gesture breathe.', accent: '#b9c7bd' },
  'dreamlike-portraits': { eyebrow: 'face / haze', description: 'Human presence softened into atmosphere.', accent: '#d6a8c2' },
  'hand-drawn-worlds': { eyebrow: 'ink / imagination', description: 'Illustration-led sleeves with their own gravity.', accent: '#d9a75d' },
  'brutalist-type': { eyebrow: 'letter / structure', description: 'Typography treated as architecture, not caption.', accent: '#e1d3b4' },
  'analog-grain': { eyebrow: 'film / friction', description: 'Texture-forward images with a little weather on them.', accent: '#b88c6f' },
  'maximalist-collage': { eyebrow: 'layer / overload', description: 'Dense visual worlds where every corner has a subplot.', accent: '#9d83c8' },
  'geometric-order': { eyebrow: 'grid / proportion', description: 'Shape and symmetry doing all the talking.', accent: '#9a9fe2' },
  'black-and-white-photography': { eyebrow: 'silver / shadow', description: 'Photographs stripped back to light and tone.', accent: '#a7adb4' },
  'neon-nocturne': { eyebrow: 'night / electric', description: 'Dark fields punctured by glowing color.', accent: '#6ee0c1' },
  'stage-and-spotlight': { eyebrow: 'stage / spotlight', description: 'Performers caught in the light of the show.', accent: '#e08a5c' },
  'open-landscapes': { eyebrow: 'horizon / air', description: 'Wide skies, open water and long horizons.', accent: '#7fb3c8' },
  'surreal-composites': { eyebrow: 'dream / impossible', description: 'Scenes that could not happen, rendered as if they did.', accent: '#c58fd6' },
  'retro-print': { eyebrow: 'press / period', description: 'Vintage print design with a period accent.', accent: '#d9b56f' },
  'cities-and-architecture': { eyebrow: 'street / structure', description: 'Buildings, skylines and the streets between them.', accent: '#8fa3b8' },
  'flora-and-fauna': { eyebrow: 'leaf / creature', description: 'Flowers, plants and animals take the frame.', accent: '#8dbf7e' },
};

const FALLBACK_COPY: LensCopy = { eyebrow: 'visual lens', description: 'Covers grouped by a shared visual idea.', accent: '#a8a29e' };

export function lensCopy(id: string): LensCopy {
  return LENS_COPY[id] ?? FALLBACK_COPY;
}
