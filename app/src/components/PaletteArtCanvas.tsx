import React from 'react';
import { hexToOklch, oklchToHex } from '@/lib/colorUtils';
import {
  buildPaletteArtModel,
  getPaletteArtStyleLabel,
  seededUnit,
  type PaletteArtColor,
  type PaletteArtInputColor,
  type PaletteArtModel,
  type PaletteArtStyle,
} from '@/lib/paletteArtwork';
import type { VisualFeatures } from '@/lib/types';

interface PaletteArtCanvasProps {
  colors: Array<string | PaletteArtInputColor>;
  artStyle: PaletteArtStyle;
  seed: string;
  size?: number;
  visualFeatures?: VisualFeatures | null;
}

interface ArtProps { model: PaletteArtModel; id: string }

const CANVAS_SIZE = 900;
const CENTER = CANVAS_SIZE / 2;
const TAU = Math.PI * 2;
const GOLDEN_ANGLE = 137.50776;

function round(value: number): number { return Math.round(value * 100) / 100; }

/** Moves a color up or down in lightness while it keeps its hue. */
function shade(hex: string, amount: number): string {
  const [lightness, chroma, hue] = hexToOklch(hex);
  const next = Math.max(0.06, Math.min(0.985, lightness + amount));
  // Highlights lose chroma as real light does; shadows hold on to it.
  return oklchToHex(next, amount > 0 ? chroma * (1 - amount * 0.8) : chroma, hue);
}

/** The least room a color gets, so a small accent still shows. */
const MIN_SHARE = 0.06;

/** The color at `position` (0-1) when each color takes its share of the cover. */
function colorAt(colors: PaletteArtColor[], position: number): PaletteArtColor {
  const total = colors.reduce((sum, color) => sum + Math.max(MIN_SHARE, color.normalizedWeight), 0);
  let cumulative = 0;
  for (const color of colors) {
    cumulative += Math.max(MIN_SHARE, color.normalizedWeight) / total;
    if (position < cumulative) return color;
  }
  return colors[colors.length - 1];
}

function Sphere({ id, color }: { id: string; color: string }) {
  return (
    <radialGradient id={id} cx="36%" cy="30%" r="74%">
      <stop offset="0%" stopColor={shade(color, 0.24)} />
      <stop offset="34%" stopColor={shade(color, 0.05)} />
      <stop offset="72%" stopColor={shade(color, -0.17)} />
      <stop offset="100%" stopColor={shade(color, -0.4)} />
    </radialGradient>
  );
}

/** An echeveria seen from above: petals on the golden angle, accents at the heart. */
function SucculentBloom({ model, id }: ArtProps) {
  const { seed, traits } = model;
  const colors = [...model.colors].sort((a, b) => a.normalizedWeight - b.normalizedWeight);
  const count = 64 + Math.round(traits.complexity * 26);
  const rotation = seededUnit(seed, 1) * 360;
  const plump = 0.4 + Math.min(0.14, model.averageChroma * 0.9);
  return (
    <g data-art-system="succulent-bloom">
      <defs>
        {colors.map((color) => (
          <linearGradient key={color.index} id={`${id}-petal-${color.index}`} x1="0" y1="1" x2="0" y2="0">
            <stop offset="0%" stopColor={shade(color.displayHex, -0.42)} />
            <stop offset="45%" stopColor={shade(color.displayHex, -0.13)} />
            <stop offset="86%" stopColor={shade(color.displayHex, 0.02)} />
            <stop offset="100%" stopColor={shade(color.displayHex, 0.14)} />
          </linearGradient>
        ))}
      </defs>
      {Array.from({ length: count }, (_, step) => {
        const index = count - 1 - step;
        const ratio = index / (count - 1);
        const reach = Math.sqrt(ratio);
        const jitter = seededUnit(seed, 20 + index) - 0.5;
        const color = colorAt(colors, Math.max(0, Math.min(0.999, ratio + jitter * 0.12)));
        const length = 56 + reach * 208 + jitter * 16;
        const width = length * plump * (1.08 - reach * 0.12);
        const distance = reach ** 1.25 * 148;
        const angle = rotation + index * GOLDEN_ANGLE + jitter * (1 - traits.symmetry) * 9;
        const right = `C ${round(width)} ${round(-length * 0.3)} ${round(width * 0.86)} ${round(-length * 0.82)} 0 ${round(-length)}`;
        const petal = `M 0 0 ${right} C ${round(-width * 0.86)} ${round(-length * 0.82)} ${round(-width)} ${round(-length * 0.3)} 0 0 Z`;
        return (
          <g key={index} transform={`translate(${CENTER} ${CENTER}) rotate(${round(angle)}) translate(0 ${round(-distance)})`} data-art-layer="petal">
            <path d={petal} fill="none" stroke="#04050a" strokeOpacity="0.16" strokeWidth="11" strokeLinejoin="round" />
            <path d={petal} fill={`url(#${id}-petal-${color.index})`} stroke={shade(color.displayHex, 0.16)} strokeOpacity="0.5" strokeWidth="1.4" />
            <path d={`M 0 0 ${right} Q ${round(width * 0.1)} ${round(-length * 0.5)} 0 0 Z`} fill="#04050a" fillOpacity="0.1" />
          </g>
        );
      })}
    </g>
  );
}

/** A double helix strung with beads; every bead is a slice of the cover. */
function CoverGenome({ model, id }: ArtProps) {
  const { colors, seed, traits } = model;
  const count = 54;
  const turns = 1.7 + traits.complexity * 0.9;
  const amplitude = 138 + traits.depthRange * 42;
  const lean = (seededUnit(seed, 3) > 0.5 ? 1 : -1) * 27;
  const start = seededUnit(seed, 4) * TAU;
  const strand = (index: number, side: number) => {
    const progress = index / (count - 1);
    const phase = start + progress * TAU * turns + side * Math.PI;
    return {
      x: CENTER + Math.sin(phase) * amplitude,
      y: CENTER - 392 + progress * 784,
      z: Math.cos(phase),
      color: colorAt(colors, side ? 1 - progress - 0.001 : progress),
    };
  };
  type Piece = { z: number; key: string; node: React.ReactNode };
  const pieces: Piece[] = [];
  for (let index = 0; index < count; index += 1) {
    const pair = [strand(index, 0), strand(index, 1)];
    if (index % 3 === 1) {
      const middle = { x: (pair[0].x + pair[1].x) / 2, y: pair[0].y };
      pair.forEach((end, side) => pieces.push({
        z: end.z * 0.5,
        key: `rung-${index}-${side}`,
        node: <path d={`M ${round(end.x)} ${round(end.y)} L ${round(middle.x)} ${round(middle.y)}`} fill="none" stroke={shade(end.color.displayHex, -0.12 + end.z * 0.1)} strokeWidth={round(6 + end.z * 2)} strokeLinecap="round" data-art-layer="rung" />,
      }));
    }
    pair.forEach((bead, side) => {
      const radius = 19 + bead.z * 6 + bead.color.salience * 3;
      pieces.push({
        z: bead.z,
        key: `bead-${index}-${side}`,
        node: (
          <g data-art-layer={bead.z >= 0 ? 'front-bead' : 'rear-bead'}>
            <circle cx={round(bead.x)} cy={round(bead.y)} r={round(radius + 1.8)} fill="#04050a" fillOpacity="0.34" />
            <circle cx={round(bead.x)} cy={round(bead.y)} r={round(radius)} fill={`url(#${id}-bead-${bead.color.index})`} />
            {bead.z < 0 && <circle cx={round(bead.x)} cy={round(bead.y)} r={round(radius)} fill="#04050a" fillOpacity={round(-bead.z * 0.46)} />}
          </g>
        ),
      });
    });
  }
  pieces.sort((a, b) => a.z - b.z);
  return (
    <g data-art-system="cover-genome">
      <defs>{colors.map((color) => <Sphere key={color.index} id={`${id}-bead-${color.index}`} color={color.displayHex} />)}</defs>
      <g transform={`rotate(${lean} ${CENTER} ${CENTER})`}>
        {pieces.map((piece) => <React.Fragment key={piece.key}>{piece.node}</React.Fragment>)}
      </g>
    </g>
  );
}

/** A two-over-two twill. Coverage sets how many threads each color gets. */
function ChordLoom({ model, id }: ArtProps) {
  const { colors, seed, traits } = model;
  const threads = 20 + Math.round(traits.segmentation * 3) * 4;
  const left = 90;
  const extent = 720;
  const cell = extent / threads;
  const repeats = seededUnit(seed, 5) > 0.5 ? 2 : 1;
  // A mirrored sett, as in a tartan, so the cloth has a center.
  const sett = (thread: number) => {
    const position = ((thread + 0.5) / threads) * repeats % 1;
    return colorAt(colors, Math.min(0.999, Math.abs(position * 2 - 1)));
  };
  const gap = Math.max(1, cell * 0.05);
  const floats: React.ReactNode[] = [];
  for (let line = 0; line < threads; line += 1) {
    for (let step = -1; step < threads; step += 1) {
      const phase = (((step + line) % 4) + 4) % 4;
      if (phase === 0) {
        const color = sett(line);
        const from = Math.max(0, step);
        const span = Math.min(threads, step + 2) - from;
        const box = { x: round(left + from * cell + gap), y: round(left + line * cell + gap), width: round(span * cell - gap * 2), height: round(cell - gap * 2), rx: round(cell * 0.3) };
        floats.push(<g key={`weft-${line}-${step}`} data-art-layer="weft"><rect {...box} fill={`url(#${id}-weft-${color.index})`} /><rect {...box} fill={`url(#${id}-dip-x)`} /></g>);
      }
      // The warp fills the cells the weft leaves open.
      if (phase === 2) {
        const color = sett(line);
        const from = Math.max(0, step);
        const span = Math.min(threads, step + 2) - from;
        const box = { x: round(left + line * cell + gap), y: round(left + from * cell + gap), width: round(cell - gap * 2), height: round(span * cell - gap * 2), rx: round(cell * 0.3) };
        floats.push(<g key={`warp-${line}-${step}`} data-art-layer="warp"><rect {...box} fill={`url(#${id}-warp-${color.index})`} /><rect {...box} fill={`url(#${id}-dip-y)`} /></g>);
      }
    }
  }
  const dip = (
    <>
      <stop offset="0%" stopColor="#04050a" stopOpacity="0.5" />
      <stop offset="28%" stopColor="#04050a" stopOpacity="0" />
      <stop offset="72%" stopColor="#04050a" stopOpacity="0" />
      <stop offset="100%" stopColor="#04050a" stopOpacity="0.5" />
    </>
  );
  return (
    <g data-art-system="chord-loom">
      <defs>
        {colors.map((color) => {
          const stops = (lift: number) => (
            <>
              <stop offset="0%" stopColor={shade(color.displayHex, -0.16 + lift)} />
              <stop offset="38%" stopColor={shade(color.displayHex, 0.05 + lift)} />
              <stop offset="100%" stopColor={shade(color.displayHex, -0.26 + lift)} />
            </>
          );
          return (
            <React.Fragment key={color.index}>
              <linearGradient id={`${id}-weft-${color.index}`} x1="0" y1="0" x2="0" y2="1">{stops(0)}</linearGradient>
              <linearGradient id={`${id}-warp-${color.index}`} x1="0" y1="0" x2="1" y2="0">{stops(-0.07)}</linearGradient>
            </React.Fragment>
          );
        })}
        <linearGradient id={`${id}-dip-x`} x1="0" y1="0" x2="1" y2="0">{dip}</linearGradient>
        <linearGradient id={`${id}-dip-y`} x1="0" y1="0" x2="0" y2="1">{dip}</linearGradient>
      </defs>
      {[0, 1].map((edge) => Array.from({ length: threads * 2 }, (_, index) => {
        const color = sett(Math.floor(index / 2));
        const x = left + (index + 0.5) * (cell / 2);
        const y = edge ? left + extent : left;
        const direction = edge ? 1 : -1;
        const length = 30 + seededUnit(seed, 60 + index + edge * 200) * 14;
        const drift = (seededUnit(seed, 500 + index + edge * 200) - 0.5) * 9;
        return <path key={`fringe-${edge}-${index}`} d={`M ${round(x)} ${round(y - direction * 6)} Q ${round(x)} ${round(y + direction * length * 0.6)} ${round(x + drift)} ${round(y + direction * length)}`} fill="none" stroke={shade(color.displayHex, -0.1)} strokeWidth={round(cell * 0.13)} strokeLinecap="round" data-art-layer="fringe" />;
      }))}
      <rect x={left} y={left} width={extent} height={extent} fill="#04050a" fillOpacity="0.72" />
      {floats}
    </g>
  );
}

/** Stacked ridgelines: contrast sets their height, detail their restlessness. */
function CoverPulse({ model, id }: ArtProps) {
  const { colors, seed, traits } = model;
  const lines = 34;
  const top = 212;
  const spacing = (800 - top) / (lines - 1);
  const peak = 0.36 + traits.focalX * 0.28;
  const height = 88 + traits.contrast * 88;
  const waves = Array.from({ length: 5 }, (_, index) => ({
    frequency: 5 + index * (5 + traits.complexity * 6),
    drift: 0.12 + seededUnit(seed, 40 + index) * 0.3,
    phase: seededUnit(seed, 50 + index) * TAU,
    gain: 1 / (1 + index * 0.75),
  }));
  const gainTotal = waves.reduce((sum, wave) => sum + wave.gain, 0);
  const left = 78;
  const width = 744;
  const samples = 124;
  return (
    <g data-art-system="cover-pulse">
      <defs>
        {colors.map((color) => (
          <linearGradient key={color.index} id={`${id}-ridge-${color.index}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={shade(color.displayHex, 0.04)} />
            <stop offset="42%" stopColor={shade(color.displayHex, -0.2)} />
            <stop offset="100%" stopColor={shade(color.displayHex, -0.44)} />
          </linearGradient>
        ))}
      </defs>
      {Array.from({ length: lines }, (_, line) => {
        const progress = line / (lines - 1);
        const color = colorAt(colors, Math.min(0.999, progress));
        const base = top + line * spacing;
        const swell = height * (0.55 + 0.45 * Math.sin(progress * Math.PI)) * (0.8 + seededUnit(seed, 80 + line) * 0.4);
        const center = peak + Math.sin(progress * 5 + waves[0].phase) * 0.05;
        const points = Array.from({ length: samples + 1 }, (_unused, sample) => {
          const t = sample / samples;
          const envelope = Math.exp(-(((t - center) / 0.2) ** 2));
          const noise = waves.reduce((sum, wave) => sum + Math.sin(t * wave.frequency * 2.4 + line * wave.drift * 2 + wave.phase) * wave.gain, 0) / gainTotal;
          const lift = envelope * (0.55 + noise * 0.75) + 0.022 * (noise + 1);
          return `${round(left + t * width)} ${round(base - Math.max(0, lift) * swell)}`;
        });
        const ridge = `M ${points.join(' L ')}`;
        const floor = round(Math.min(836, base + spacing * 2.2));
        return (
          <g key={line} data-art-layer="ridge">
            <path d={`${ridge} L ${left + width} ${floor} L ${left} ${floor} Z`} fill={`url(#${id}-ridge-${color.index})`} />
            <path d={ridge} fill="none" stroke={shade(color.displayHex, 0.16)} strokeWidth="2.2" strokeLinejoin="round" />
          </g>
        );
      })}
    </g>
  );
}

function arc(rx: number, ry: number, front: boolean): string {
  const from = front ? CENTER + rx : CENTER - rx;
  const to = front ? CENTER - rx : CENTER + rx;
  return `M ${round(from)} ${CENTER} A ${round(rx)} ${round(ry)} 0 0 1 ${round(to)} ${CENTER}`;
}

/** A planet whose rings are cut like a record; coverage sets each band's width. */
function RecordAtlas({ model, id }: ArtProps) {
  const { colors, seed, traits } = model;
  const planet = [...colors].sort((a, b) => (b.chroma + b.normalizedWeight * 0.12) - (a.chroma + a.normalizedWeight * 0.12))[0];
  const radius = 158;
  const inner = 212;
  const outer = 408;
  const grooves = 58;
  const pitch = (outer - inner) / grooves;
  const tilt = 0.24 + traits.cameraTilt * 0.14;
  const lean = -14 - seededUnit(seed, 6) * 12;
  const rings = Array.from({ length: grooves }, (_, index) => {
    const position = index / grooves;
    const color = colorAt(colors, position);
    const isGap = index > 0 && colorAt(colors, (index - 1) / grooves) !== color;
    const grain = seededUnit(seed, 100 + index);
    return { rx: inner + index * pitch, color: shade(color.displayHex, (grain - 0.62) * 0.24), opacity: isGap ? 0.08 : round(0.72 + grain * 0.28) };
  });
  const half = (front: boolean) => rings.map((ring, index) => (
    <path key={index} d={arc(ring.rx, ring.rx * tilt, front)} fill="none" stroke={ring.color} strokeOpacity={ring.opacity} strokeWidth={round(pitch * 0.86)} data-art-layer={front ? 'front-ring' : 'rear-ring'} />
  ));
  const moons = colors.filter((color) => color !== planet).slice(0, 4);
  return (
    <g data-art-system="record-atlas">
      <defs>
        {colors.map((color) => <Sphere key={color.index} id={`${id}-body-${color.index}`} color={color.displayHex} />)}
        <clipPath id={`${id}-disc`}><circle cx={CENTER} cy={CENTER} r={radius} /></clipPath>
        <radialGradient id={`${id}-glow`} cx="50%" cy="50%" r="50%">
          <stop offset="30%" stopColor={planet.displayHex} stopOpacity="0.3" />
          <stop offset="100%" stopColor={planet.displayHex} stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`${id}-night`} cx="32%" cy="26%" r="84%">
          <stop offset="46%" stopColor="#04050a" stopOpacity="0" />
          <stop offset="100%" stopColor="#04050a" stopOpacity="0.74" />
        </radialGradient>
      </defs>
      {Array.from({ length: 46 }, (_, index) => (
        <circle key={index} cx={round(30 + seededUnit(seed, 760 + index * 2) * 840)} cy={round(30 + seededUnit(seed, 761 + index * 2) * 840)} r={round(0.8 + seededUnit(seed, 900 + index) ** 3 * 2.4)} fill={shade(colors[index % colors.length].displayHex, 0.14)} fillOpacity={round(0.25 + seededUnit(seed, 960 + index) * 0.5)} data-art-layer="star" />
      ))}
      <circle cx={CENTER} cy={CENTER} r="330" fill={`url(#${id}-glow)`} />
      <g transform={`rotate(${round(lean)} ${CENTER} ${CENTER})`}>
        {half(false)}
        <circle cx={CENTER} cy={CENTER} r={radius} fill={`url(#${id}-body-${planet.index})`} data-art-layer="planet" />
        <g clipPath={`url(#${id}-disc)`}>
          {Array.from({ length: 9 }, (_, index) => {
            const color = colorAt(colors, seededUnit(seed, 300 + index));
            const y = CENTER - radius + ((index + 0.5) / 9) * radius * 2;
            return <path key={index} d={`M ${CENTER - radius} ${round(y)} Q ${CENTER} ${round(y + 38)} ${CENTER + radius} ${round(y)}`} fill="none" stroke={color.displayHex} strokeOpacity={round(0.1 + seededUnit(seed, 320 + index) * 0.22)} strokeWidth={round(8 + seededUnit(seed, 340 + index) * 20)} />;
          })}
          <path d={arc(inner + 34, (inner + 34) * tilt * 1.35, true)} fill="none" stroke="#04050a" strokeOpacity="0.24" strokeWidth="44" />
          <circle cx={CENTER} cy={CENTER} r={radius} fill={`url(#${id}-night)`} />
        </g>
        {half(true)}
      </g>
      {moons.map((moon, index) => {
        const angle = seededUnit(seed, 400) * TAU + index * (TAU / moons.length) + seededUnit(seed, 410 + index) * 0.6;
        // Moons keep to the open sky above and below the tilted rings.
        const x = CENTER + Math.cos(angle) * 250;
        const y = CENTER + (Math.sin(angle) >= 0 ? 1 : -1) * (262 + Math.abs(Math.sin(angle)) * 80);
        return <circle key={moon.index} cx={round(x)} cy={round(y)} r={round(11 + Math.sqrt(moon.normalizedWeight) * 34)} fill={`url(#${id}-body-${moon.index})`} data-art-layer="moon" />;
      })}
    </g>
  );
}

const ART: Record<PaletteArtStyle, (props: ArtProps) => React.ReactElement> = {
  'chromatic-bloom': SucculentBloom,
  'palette-dna': CoverGenome,
  'chord-map': ChordLoom,
  'spectrum-code': CoverPulse,
  'orbital-weave': RecordAtlas,
};

/** Palette art as a transparent SVG. The card behind it supplies the ground. */
export const PaletteArtCanvas = React.memo(function PaletteArtCanvas({ colors, artStyle, seed, size = CANVAS_SIZE, visualFeatures }: PaletteArtCanvasProps) {
  return <PaletteArtSvg colors={colors} artStyle={artStyle} seed={seed} size={size} visualFeatures={visualFeatures} />;
});

export function PaletteArtSvg({ colors, artStyle, seed, size = CANVAS_SIZE, visualFeatures }: PaletteArtCanvasProps) {
  const model = buildPaletteArtModel(colors, seed, artStyle, visualFeatures);
  const Art = ART[artStyle];
  return (
    <svg width={size} height={size} viewBox={`0 0 ${CANVAS_SIZE} ${CANVAS_SIZE}`} xmlns="http://www.w3.org/2000/svg" role="img" aria-label={`${getPaletteArtStyleLabel(artStyle)}, generated from ${model.colors.length} album colors`}>
      <Art model={model} id={`${artStyle}-${model.seed}`} />
    </svg>
  );
}
