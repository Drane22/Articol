import { hexToOklch, oklchToHex } from './colorUtils';
import { seededUnit, type PaletteArtColor, type PaletteArtModel, type PaletteArtStyle } from './paletteArtwork';

/**
 * The poster scenes, as SVG markup. Each one paints the whole sheet edge to
 * edge from the album's colors and recomposes itself for any shape of sheet:
 * `cx`, `cy` and `r` say where its subject belongs, clear of the title.
 */
export interface SceneFrame { w: number; h: number; cx: number; cy: number; r: number }
interface Scene extends SceneFrame { model: PaletteArtModel; colors: PaletteArtColor[]; seed: number; u: (index: number) => number }

const TAU = Math.PI * 2;
const NIGHT = '#04050a';

function n(value: number): string { return String(Math.round(value * 10) / 10); }
function clamp(value: number, low: number, high: number): number { return Math.max(low, Math.min(high, value)); }
function times(count: number, draw: (index: number) => string): string {
  let out = '';
  for (let index = 0; index < count; index += 1) out += draw(index);
  return out;
}

/** The same hue at a chosen lightness (0-1), with its chroma scaled. */
function tone(hex: string, lightness: number, chromaScale = 1): string {
  const [, chroma, hue] = hexToOklch(hex);
  return oklchToHex(lightness, Math.min(0.2, chroma * chromaScale), hue);
}
function shade(hex: string, amount: number): string {
  const [lightness, chroma, hue] = hexToOklch(hex);
  return oklchToHex(clamp(lightness + amount, 0.06, 0.985), amount > 0 ? chroma * (1 - amount * 0.7) : chroma, hue);
}
function lightnessOf(hex: string): number { return hexToOklch(hex)[0]; }

type Stop = [offset: number, color: string, opacity?: number];
function stops(list: Stop[]): string {
  return list.map(([offset, color, opacity]) => `<stop offset="${offset}" stop-color="${color}"${opacity === undefined ? '' : ` stop-opacity="${opacity}"`}/>`).join('');
}
function linear(id: string, list: Stop[], x1 = 0, y1 = 0, x2 = 0, y2 = 1, extra = ''): string {
  return `<linearGradient id="${id}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" ${extra}>${stops(list)}</linearGradient>`;
}
function radial(id: string, list: Stop[], extra = ''): string {
  return `<radialGradient id="${id}" ${extra}>${stops(list)}</radialGradient>`;
}
function sheet({ w, h }: SceneFrame, fill: string, opacity = 1): string {
  return `<rect width="${w}" height="${h}" fill="${fill}" fill-opacity="${opacity}"/>`;
}

/** Each color takes its share of the cover; a small accent still gets a turn. */
function colorAt(colors: PaletteArtColor[], position: number): PaletteArtColor {
  const shares = colors.map((color) => Math.max(0.09, color.normalizedWeight));
  const total = shares.reduce((sum, share) => sum + share, 0);
  let cumulative = 0;
  for (let index = 0; index < colors.length; index += 1) {
    cumulative += shares[index] / total;
    if (position < cumulative) return colors[index];
  }
  return colors[colors.length - 1];
}
function vividOf(colors: PaletteArtColor[]): PaletteArtColor {
  return [...colors].sort((a, b) => (b.chroma + b.normalizedWeight * 0.05) - (a.chroma + a.normalizedWeight * 0.05))[0];
}
/** The color furthest from `from`, to set a subject against its ground. */
function contrastOf(colors: PaletteArtColor[], from: PaletteArtColor): PaletteArtColor {
  const distance = (color: PaletteArtColor) => {
    const [l1, c1, h1] = hexToOklch(from.displayHex);
    const [l2, c2, h2] = hexToOklch(color.displayHex);
    const a = (h: number) => (h * Math.PI) / 180;
    return Math.hypot((l1 - l2) * 0.5, c1 * Math.cos(a(h1)) - c2 * Math.cos(a(h2)), c1 * Math.sin(a(h1)) - c2 * Math.sin(a(h2)));
  };
  return [...colors].sort((a, b) => distance(b) - distance(a))[0];
}
function byLightness(colors: PaletteArtColor[]): PaletteArtColor[] {
  return [...colors].sort((a, b) => lightnessOf(a.displayHex) - lightnessOf(b.displayHex));
}

/** Smooth noise between 0 and 1. */
function noise(seed: number, x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const at = (a: number, b: number) => seededUnit(seed, (a + 500) * 157 + (b + 500) * 7919);
  const ease = (t: number) => t * t * (3 - 2 * t);
  const u = ease(x - xi);
  const v = ease(y - yi);
  return (at(xi, yi) * (1 - u) + at(xi + 1, yi) * u) * (1 - v) + (at(xi, yi + 1) * (1 - u) + at(xi + 1, yi + 1) * u) * v;
}

function stars({ w, h, u, colors }: Scene, count: number, height = h): string {
  return times(count, (i) => {
    const size = 0.8 + u(7000 + i) ** 6 * 4.4;
    return `<circle cx="${n(u(7300 + i * 2) * w)}" cy="${n(u(7301 + i * 2) * height)}" r="${n(size)}" fill="${tone(colors[i % colors.length].displayHex, 0.93, 0.6)}" fill-opacity="${n(0.35 + u(8000 + i) * 0.65)}"/>`;
  });
}

/** Long clouds drawn out by the wind: mostly `light`, with a few in the color of the sky. */
function streaks({ w, u }: Scene, height: number, light: PaletteArtColor, sky: PaletteArtColor): string {
  return times(24, (i) => {
    const y = height * (0.08 + u(500 + i) * 0.86);
    const x = u(540 + i) * w;
    const length = 130 + u(580 + i) * 420;
    const thick = 5 + u(620 + i) ** 2 * 26;
    return `<path d="M${n(x - length)} ${n(y)}Q${n(x - length * 0.3)} ${n(y - thick)} ${n(x + length * 0.2)} ${n(y - thick * 0.7)}T${n(x + length)} ${n(y)}Q${n(x)} ${n(y + thick * 0.45)} ${n(x - length)} ${n(y)}Z" fill="${tone((i % 3 ? light : sky).displayHex, i % 3 ? 0.92 : 0.42)}" fill-opacity="${(0.16 + u(660 + i) * 0.34).toFixed(2)}"/>`;
  });
}

// ---------------------------------------------------------------- the scenes

/** A bed of echeveria, one of them in full bloom. */
function succulentBloom(scene: Scene): string {
  const { w, h, cx, cy, r, u, colors } = scene;
  const ordered = [...colors].sort((a, b) => a.normalizedWeight - b.normalizedWeight);
  const levels = [0, -0.13, -0.24];
  let defs = '';
  colors.forEach((color, index) => levels.forEach((level, depth) => {
    const base = color.displayHex;
    defs += linear(`p${depth}-${index}`, [[0, shade(base, level - 0.4)], [0.42, shade(base, level - 0.14)], [0.84, shade(base, level + 0.02)], [1, shade(base, level + 0.17)]], 0, 1, 0, 0);
  }));
  const rosette = (count: number, depth: number, salt: number, order: PaletteArtColor[]) => times(count, (step) => {
    const index = count - 1 - step;
    const ratio = index / (count - 1);
    const reach = Math.sqrt(ratio);
    const jitter = u(salt + index) - 0.5;
    const color = colorAt(order, clamp(ratio + jitter * 0.14, 0, 0.999));
    const length = 52 + reach * 214 + jitter * 18;
    const width = length * (0.5 - reach * 0.05);
    const right = `C${n(width)} ${n(-length * 0.3)} ${n(width * 0.86)} ${n(-length * 0.82)} 0 ${n(-length)}`;
    const petal = `M0 0${right}C${n(-width * 0.86)} ${n(-length * 0.82)} ${n(-width)} ${n(-length * 0.3)} 0 0Z`;
    return `<g transform="rotate(${n(index * 137.508 + salt)})translate(0 ${n(-(reach ** 1.25) * 150)})">${depth < 2 ? `<path d="${petal}" fill="none" stroke="${NIGHT}" stroke-opacity=".17" stroke-width="13" stroke-linejoin="round"/>` : ''}<path d="${petal}" fill="url(#p${depth}-${colors.indexOf(color)})" stroke="${shade(color.displayHex, levels[depth] + 0.2)}" stroke-opacity=".55" stroke-width="1.6"/>${depth < 2 ? `<path d="M0 0${right}Q${n(width * 0.1)} ${n(-length * 0.5)} 0 0Z" fill="${NIGHT}" fill-opacity=".1"/>` : ''}</g>`;
  });
  const kinds = 3;
  defs += times(kinds, (kind) => `<g id="far${kind}">${rosette(34, 2, 40 + kind * 97, [...ordered.slice(kind % ordered.length), ...ordered.slice(0, kind % ordered.length)])}</g>`);
  defs += times(kinds, (kind) => `<g id="near${kind}">${rosette(46, 1, 400 + kind * 97, [...ordered.slice((kind + 1) % ordered.length), ...ordered.slice(0, (kind + 1) % ordered.length)])}</g>`);
  defs += radial('dusk', [[0.4, NIGHT, 0], [1, NIGHT, 0.4]], `gradientUnits="userSpaceOnUse" cx="${n(cx)}" cy="${n(cy)}" r="${n(Math.max(w, h) * 0.72)}"`);
  defs += radial('under', [[0.55, NIGHT, 0.75], [1, NIGHT, 0]]);
  const spacing = 270;
  let bed = '';
  let front = '';
  for (let y = -60, row = 0; y < h + 200; y += spacing * 0.8, row += 1) {
    for (let x = -80 + (row % 2) * spacing * 0.5, column = 0; x < w + 200; x += spacing, column += 1) {
      const key = row * 31 + column;
      const px = x + (u(900 + key) - 0.5) * 110;
      const py = y + (u(1400 + key) - 0.5) * 110;
      const size = 0.42 + u(1900 + key) * 0.34;
      const place = `transform="translate(${n(px)} ${n(py)})rotate(${n(u(2400 + key) * 360)})scale(${size.toFixed(2)})"`;
      bed += `<use href="#far${key % kinds}" ${place}/>`;
      if (Math.hypot(px - cx, py - cy) > r * 0.92 && u(2900 + key) > 0.42) front += `<circle cx="${n(px)}" cy="${n(py + 14)}" r="${n(size * 470)}" fill="url(#under)" fill-opacity=".7"/><use href="#near${key % kinds}" ${place}/>`;
    }
  }
  return `<defs>${defs}</defs>${sheet(scene, tone(colors[0].displayHex, 0.13))}${bed}${sheet(scene, NIGHT, 0.08)}${front}${sheet(scene, 'url(#dusk)')}
<circle cx="${n(cx)}" cy="${n(cy + 26)}" r="${n(r * 1.22)}" fill="url(#under)"/><g transform="translate(${n(cx)} ${n(cy)})scale(${(r / 410).toFixed(3)})">${rosette(96, 0, 3, ordered)}</g>`;
}

/** A length of twill in the album's tartan, falling in folds. */
function chordLoom(scene: Scene): string {
  const { w, h, u, colors } = scene;
  const cell = 41;
  const size = Math.hypot(w, h) + cell * 4;
  const count = Math.ceil(size / cell);
  const sett = 26;
  // A mirrored sett, with a fine line of the rarest color at its heart.
  const accent = [...colors].sort((a, b) => a.normalizedWeight - b.normalizedWeight)[0];
  const thread = (line: number) => {
    const place = ((line % sett) + sett) % sett;
    if (place === 0) return accent;
    return colorAt(colors, Math.min(0.999, Math.abs((place / sett) * 2 - 1)));
  };
  let defs = linear('dx', [[0, NIGHT, 0.55], [0.26, NIGHT, 0], [0.74, NIGHT, 0], [1, NIGHT, 0.55]], 0, 0, 1, 0)
    + linear('dy', [[0, NIGHT, 0.55], [0.26, NIGHT, 0], [0.74, NIGHT, 0], [1, NIGHT, 0.55]]);
  colors.forEach((color, index) => {
    const face = (lift: number): Stop[] => [[0, shade(color.displayHex, lift - 0.15)], [0.36, shade(color.displayHex, lift + 0.05)], [1, shade(color.displayHex, lift - 0.25)]];
    defs += linear(`x${index}`, face(0)) + linear(`y${index}`, face(-0.09), 0, 0, 1, 0);
  });
  let cloth = '';
  for (let line = 0; line < count; line += 1) {
    const index = colors.indexOf(thread(line));
    for (let step = -4 + (((-line) % 4) + 4) % 4; step < count; step += 4) {
      const long = n(cell * 2 - 3);
      const short = n(cell - 3);
      cloth += `<rect x="${n(step * cell + 1.5)}" y="${n(line * cell + 1.5)}" width="${long}" height="${short}" rx="13" fill="url(#x${index})"/><rect x="${n(step * cell + 1.5)}" y="${n(line * cell + 1.5)}" width="${long}" height="${short}" rx="13" fill="url(#dx)"/>`;
      cloth += `<rect x="${n(line * cell + 1.5)}" y="${n((step + 2) * cell + 1.5)}" width="${short}" height="${long}" rx="13" fill="url(#y${index})"/><rect x="${n(line * cell + 1.5)}" y="${n((step + 2) * cell + 1.5)}" width="${short}" height="${long}" rx="13" fill="url(#dy)"/>`;
    }
  }
  // Light rolling over the folds: soft bands that wander down the cloth.
  const folds = 9;
  const span = (w + h * 0.5) / folds;
  const band = (index: number, from: number, to: number) => {
    const edge = (offset: number) => Array.from({ length: 13 }, (_, k) => {
      const y = (k / 12) * (h + 80) - 40;
      const x = (index + offset) * span - y * 0.42 + Math.sin(y / 330 + index * 1.7 + u(9) * 6) * span * 0.2;
      return `${n(x)} ${n(y)}`;
    });
    return `M${edge(from).join('L')}L${edge(to).reverse().join('L')}Z`;
  };
  // Bands stacked from wide to narrow: a soft edge without a costly blur.
  const soft = (index: number, middle: number, half: number, fill: string, opacity: number) => times(9, (k) => {
    const reach = half * (1.35 - k * 0.12);
    return `<path d="${band(index, middle - reach, middle + reach)}" fill="${fill}" fill-opacity="${(opacity / 6.5).toFixed(3)}"/>`;
  });
  const folding = times(folds + 6, (index) => {
    const depth = 0.4 + u(30 + index) * 0.3;
    return soft(index, 0.18, 0.2, NIGHT, depth) + soft(index, 0.55, 0.13, '#fff', 0.12 + u(60 + index) * 0.14);
  });
  return `<defs>${defs}</defs>${sheet(scene, NIGHT)}<g transform="translate(${n(w / 2)} ${n(h / 2)})rotate(-24)translate(${n(-size / 2)} ${n(-size / 2)})">${cloth}</g>${folding}`;
}

/** Ridgelines like a pulse at night, with the moon behind the highest one. */
function coverPulse(scene: Scene): string {
  const { w, h, cx, u, colors, seed, model } = scene;
  const vivid = vividOf(colors);
  const moon = contrastOf(colors, colors[0]);
  const lines = 46;
  const top = h * 0.36;
  const spacing = (h * 1.03 - top) / (lines - 1);
  const height = Math.min(h * 0.29, 420) * (0.82 + model.traits.contrast * 0.36);
  const moonX = cx - w * 0.07;
  const peak = cx + w * 0.02 + (u(5) - 0.5) * w * 0.12;
  const moonY = top - height * 0.62;
  let defs = linear('sky', [[0, tone(colors[0].displayHex, 0.13)], [0.5, tone(vivid.displayHex, 0.33)], [0.8, tone(moon.displayHex, 0.56)]], 0, 0, 0, 0.62)
    + radial('halo', [[0, tone(moon.displayHex, 0.92), 0.85], [0.35, tone(moon.displayHex, 0.75), 0.32], [1, tone(moon.displayHex, 0.6), 0]])
    + linear('moon', [[0, tone(moon.displayHex, 0.97, 0.5)], [1, tone(moon.displayHex, 0.8)]]);
  colors.forEach((color, index) => {
    defs += linear(`r${index}`, [[0, shade(color.displayHex, 0.02)], [0.3, shade(color.displayHex, -0.2)], [1, shade(color.displayHex, -0.42)]]);
  });
  const samples = Math.round(w / 9);
  const ridges = times(lines, (line) => {
    const progress = line / (lines - 1);
    const color = colorAt(colors, clamp(progress * 1.02, 0, 0.999));
    const base = top + line * spacing;
    const swell = height * (0.4 + 0.6 * Math.sin(clamp(progress * 1.25 + 0.16, 0, 1) * Math.PI));
    const points = Array.from({ length: samples + 1 }, (_, k) => {
      const x = -20 + (k / samples) * (w + 40);
      const main = Math.exp(-(((x - peak - Math.sin(progress * 5) * 60) / 215) ** 2));
      const side = Math.exp(-(((x - peak + 400) / 150) ** 2)) * 0.42 + Math.exp(-(((x - peak - 390) / 170) ** 2)) * 0.5;
      const jag = noise(seed + 3, x / 62 + line * 0.31, line * 0.42) * 0.62 + noise(seed + 8, x / 22 + line, line * 0.8) * 0.38;
      // Lower hills carry the range out to both edges.
      const hills = 0.2 * noise(seed + 12, x / 260, line * 0.12);
      return `${n(x)} ${n(base - (main + side + hills) * (0.28 + jag * 1.02) * swell - jag * 15)}`;
    });
    return `<path d="M${points.join('L')}L${n(w + 20)} ${n(base + spacing * 3)}L-20 ${n(base + spacing * 3)}Z" fill="url(#r${colors.indexOf(color)})"/><path d="M${points.join('L')}" fill="none" stroke="${shade(color.displayHex, 0.2)}" stroke-width="2.6" stroke-linejoin="round"/>`;
  });
  return `<defs>${defs}</defs>${sheet(scene, 'url(#sky)')}${stars(scene, 150, top)}<circle cx="${n(moonX)}" cy="${n(moonY)}" r="520" fill="url(#halo)"/><circle cx="${n(moonX)}" cy="${n(moonY)}" r="172" fill="url(#moon)"/>${ridges}`;
}

/** A ringed giant, its rings cut like a record, adrift in a nebula. */
function recordAtlas(scene: Scene): string {
  const { w, h, cx, cy, r, u, colors } = scene;
  const planet = vividOf(colors);
  const cloud = contrastOf(colors, planet);
  const body = r * 0.55;
  const inner = body * 1.32;
  const outer = body * 2.75;
  const grooves = 84;
  const pitch = (outer - inner) / grooves;
  const tilt = 0.27;
  const lean = -24;
  let defs = linear('space', [[0, tone(planet.displayHex, 0.1)], [0.5, tone(cloud.displayHex, 0.17)], [1, tone(planet.displayHex, 0.09)]], 0, 0, 1, 1)
    + radial('sphere', [[0, shade(planet.displayHex, 0.26)], [0.34, shade(planet.displayHex, 0.06)], [0.72, shade(planet.displayHex, -0.18)], [1, shade(planet.displayHex, -0.44)]], 'cx="34%" cy="28%" r="78%"')
    + radial('night', [[0.42, NIGHT, 0], [0.98, NIGHT, 0.9]], 'cx="28%" cy="22%" r="92%"')
    + radial('air', [[0.62, shade(planet.displayHex, 0.2), 0.5], [1, shade(planet.displayHex, 0.1), 0]])
    + `<clipPath id="disc"><circle cx="${n(cx)}" cy="${n(cy)}" r="${n(body)}"/></clipPath>`;
  colors.forEach((color, index) => {
    defs += radial(`n${index}`, [[0, tone(color.displayHex, 0.6, 1.2), 0.62], [0.45, tone(color.displayHex, 0.42, 1.2), 0.22], [1, tone(color.displayHex, 0.3), 0]])
      + radial(`m${index}`, [[0, shade(color.displayHex, 0.24)], [0.36, shade(color.displayHex, 0.03)], [1, shade(color.displayHex, -0.44)]], 'cx="32%" cy="27%" r="80%"');
  });
  const nebula = times(15, (i) => {
    const t = i / 14;
    const x = t * w * 1.1 - w * 0.05 + (u(20 + i) - 0.5) * w * 0.34;
    const y = h * (0.98 - t * 0.92) + (u(40 + i) - 0.5) * h * 0.3;
    return `<ellipse cx="${n(x)}" cy="${n(y)}" rx="${n(190 + u(60 + i) * 330)}" ry="${n(130 + u(80 + i) * 210)}" transform="rotate(${n(-46 + u(100 + i) * 40)} ${n(x)} ${n(y)})" fill="url(#n${i % colors.length})"/>`;
  });
  const arcs = (front: boolean) => times(grooves, (i) => {
    const position = i / grooves;
    const color = colorAt(colors, position);
    const grain = u(200 + i);
    const isGap = i > 0 && colorAt(colors, (i - 1) / grooves) !== color;
    const rx = inner + i * pitch;
    const from = front ? cx + rx : cx - rx;
    const to = front ? cx - rx : cx + rx;
    return `<path d="M${n(from)} ${n(cy)}A${n(rx)} ${n(rx * tilt)} 0 0 1 ${n(to)} ${n(cy)}" fill="none" stroke="${shade(color.displayHex, (grain - 0.6) * 0.26)}" stroke-opacity="${isGap ? 0.06 : (0.7 + grain * 0.3).toFixed(2)}" stroke-width="${(pitch * 0.88).toFixed(2)}"/>`;
  });
  const bands = times(13, (i) => {
    const y = cy - body + ((i + 0.5) / 13) * body * 2;
    return `<path d="M${n(cx - body)} ${n(y)}Q${n(cx)} ${n(y + body * 0.24)} ${n(cx + body)} ${n(y)}" fill="none" stroke="${colorAt(colors, u(300 + i)).displayHex}" stroke-opacity="${(0.12 + u(320 + i) * 0.3).toFixed(2)}" stroke-width="${n(body * (0.05 + u(340 + i) * 0.12))}"/>`;
  });
  const moons = [[-0.72, -0.78, 0.2], [0.82, 0.74, 0.13], [0.5, -0.98, 0.07], [-0.93, 0.62, 0.05]] as const;
  return `<defs>${defs}</defs>${sheet(scene, 'url(#space)')}${nebula}${stars(scene, Math.round((w * h) / 4200))}
<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(body * 1.6)}" fill="url(#air)"/>
<g transform="rotate(${lean} ${n(cx)} ${n(cy)})">${arcs(false)}<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(body)}" fill="url(#sphere)"/><g clip-path="url(#disc)">${bands}<path d="M${n(cx + inner)} ${n(cy)}A${n(inner)} ${n(inner * tilt * 1.7)} 0 0 1 ${n(cx - inner)} ${n(cy)}" fill="none" stroke="${NIGHT}" stroke-opacity=".34" stroke-width="${n(body * 0.2)}"/><circle cx="${n(cx)}" cy="${n(cy)}" r="${n(body)}" fill="url(#night)"/></g>${arcs(true)}</g>
${moons.map(([x, y, size], i) => `<circle cx="${n(cx + x * r * 0.92)}" cy="${n(cy + y * r * 0.92)}" r="${n(size * r * 0.62)}" fill="url(#m${(colors.indexOf(planet) + 1 + i) % colors.length})"/>`).join('')}`;
}

/** A splattered pressing filling the sheet, light raking across its grooves. */
function colorPressing(scene: Scene): string {
  const { cx, cy, r, u, colors } = scene;
  const base = colors[0];
  const label = contrastOf(colors, base);
  const splash = colors.length > 1 ? colors.slice(1) : colors;
  const R = r * 1.27;
  const L = R * 0.34;
  let defs = `<clipPath id="disc"><circle cx="${n(cx)}" cy="${n(cy)}" r="${n(R)}"/></clipPath>`
    + linear('table', [[0, tone(label.displayHex, 0.5)], [1, tone(label.displayHex, 0.2)]], 0, 0, 1, 1)
    + radial('vinyl', [[0.3, shade(base.displayHex, 0)], [0.75, shade(base.displayHex, -0.13)], [1, shade(base.displayHex, -0.26)]])
    + radial('drop', [[0.8, NIGHT, 0.7], [1, NIGHT, 0]])
    + radial('paper', [[0, shade(label.displayHex, 0.1)], [1, shade(label.displayHex, -0.04)]], 'cx="40%" cy="34%" r="80%"');
  const splatter = times(300, (i) => {
    const angle = u(1000 + i * 7) * 360;
    const distance = L * 1.02 + Math.sqrt(u(1001 + i * 7)) * (R - L);
    const length = 18 + u(1002 + i * 7) ** 2.4 * 300;
    const width = 3 + u(1003 + i * 7) ** 2.2 * 34;
    const color = colorAt(splash, u(1004 + i * 7));
    return `<path transform="rotate(${n(angle)} ${n(cx)} ${n(cy)})" d="M${n(cx + distance)} ${n(cy - width / 4)}Q${n(cx + distance + length * 0.72)} ${n(cy - width)} ${n(cx + distance + length)} ${n(cy)}Q${n(cx + distance + length * 0.72)} ${n(cy + width)} ${n(cx + distance)} ${n(cy + width / 4)}Z" fill="${shade(color.displayHex, (u(1005 + i * 7) - 0.5) * 0.16)}" fill-opacity=".94"/>`;
  });
  const grooveCount = Math.round((R - L) / 4.4);
  const grooves = times(grooveCount, (i) => {
    const isTrack = i % 19 === 18;
    return `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(L + 14 + i * 4.4)}" fill="none" stroke="${i % 2 && !isTrack ? '#fff' : NIGHT}" stroke-opacity="${isTrack ? 0.5 : i % 2 ? 0.1 : 0.27}" stroke-width="${isTrack ? 5 : 1.6}"/>`;
  });
  // Thin wedges stacked on one another: a soft edge without a costly blur.
  const beam = (angle: number, spread: number, opacity: number) => times(14, (i) => {
    const x = Math.tan((spread * ((i + 1) / 14) * Math.PI) / 180) * R * 1.1;
    return `<path transform="rotate(${angle} ${n(cx)} ${n(cy)})" d="M${n(cx)} ${n(cy)}L${n(cx - x)} ${n(cy - R * 1.1)}L${n(cx + x)} ${n(cy - R * 1.1)}Z" fill="#fff" fill-opacity="${(opacity / 14).toFixed(3)}"/>`;
  });
  const rings = colors.map((color, i) => `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(L * (0.86 - i * 0.075))}" fill="none" stroke="${color === label ? shade(label.displayHex, -0.26) : color.displayHex}" stroke-width="${n(L * 0.05)}"/>`).join('');
  return `<defs>${defs}</defs>${sheet(scene, 'url(#table)')}${times(7, (i) => `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(R * (1.12 + i * 0.13))}" fill="none" stroke="${tone(colors[i % colors.length].displayHex, 0.6)}" stroke-opacity=".5" stroke-width="${n(R * 0.055)}"/>`)}
<circle cx="${n(cx + 14)}" cy="${n(cy + 34)}" r="${n(R * 1.13)}" fill="url(#drop)"/><circle cx="${n(cx)}" cy="${n(cy)}" r="${n(R)}" fill="url(#vinyl)"/>
<g clip-path="url(#disc)">${splatter}${grooves}${beam(-40, 11, 0.42)}${beam(140, 11, 0.34)}${beam(62, 7, 0.14)}${beam(242, 7, 0.14)}</g>
<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(R - 2)}" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width="3"/>
<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(L)}" fill="url(#paper)" stroke="${NIGHT}" stroke-opacity=".4" stroke-width="4"/>${rings}<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(L * 0.36)}" fill="${shade(label.displayHex, 0.06)}"/><circle cx="${n(cx)}" cy="${n(cy)}" r="15" fill="${NIGHT}"/>`;
}

/** Inks dropped on water, combed by one current. */
function inkMarble(scene: Scene): string {
  const { w, h, cx, cy, u, colors, seed } = scene;
  const paper = tone(byLightness(colors)[colors.length - 1].displayHex, 0.95, 0.5);
  // One current moves every ring, so they bend together and never cross.
  const drift = (x: number, y: number): [number, number] => {
    const slowX = noise(seed + 1, x / 420, y / 420) - 0.5;
    const slowY = noise(seed + 2, x / 420, y / 420) - 0.5;
    const quickX = noise(seed + 3, x / 130, y / 130) - 0.5;
    const quickY = noise(seed + 4, x / 130, y / 130) - 0.5;
    return [x + slowX * 430 + quickX * 62, y + slowY * 430 + quickY * 62];
  };
  const ring = (x: number, y: number, radius: number) => {
    const count = clamp(Math.round(radius / 5), 30, 170);
    const points = Array.from({ length: count }, (_, i) => drift(x + Math.cos((i / count) * TAU) * radius, y + Math.sin((i / count) * TAU) * radius));
    const middle = (a: [number, number], b: [number, number]) => `${n((a[0] + b[0]) / 2)} ${n((a[1] + b[1]) / 2)}`;
    return `M${middle(points[count - 1], points[0])}${points.map((point, i) => `Q${n(point[0])} ${n(point[1])} ${middle(point, points[(i + 1) % count])}`).join('')}Z`;
  };
  const drop = (x: number, y: number, radius: number, salt: number) => {
    let out = '';
    let at = radius;
    for (let i = 0; at > 5; i += 1) {
      const isPaper = i % 2 === 1;
      const color = colorAt(colors, u(salt + i));
      out += `<path d="${ring(x, y, at)}" fill="${isPaper ? paper : shade(color.displayHex, (u(salt + 90 + i) - 0.62) * 0.2)}"/>`;
      at -= isPaper ? 4 + u(salt + 180 + i) * 6 : 12 + u(salt + 180 + i) ** 2 * 54;
    }
    return out;
  };
  const drops = [[-0.36, -0.3, 250], [0.4, 0.2, 290], [0.34, -0.42, 190], [-0.42, 0.24, 210], [0.02, 0.5, 260], [-0.1, -0.02, 150]] as const;
  return `<defs>${radial('sheen', [[0, '#fff', 0.2], [0.6, '#fff', 0], [1, NIGHT, 0.34]], `gradientUnits="userSpaceOnUse" cx="${n(cx * 0.7)}" cy="${n(cy * 0.5)}" r="${n(Math.max(w, h) * 0.95)}"`)}</defs>${sheet(scene, tone(colors[0].displayHex, 0.4))}
${drop(cx + w * 0.06, cy, Math.hypot(w, h) * 0.86, 2000)}${drops.map(([x, y, radius], i) => drop(cx + x * w, cy + y * h, radius * (0.8 + u(70 + i) * 0.5), 3000 + i * 400)).join('')}${sheet(scene, 'url(#sheen)')}`;
}

/** A wall of printed tiles, each lit a little differently. */
function modernTiles(scene: Scene): string {
  const { w, h, u, colors } = scene;
  const size = w > h ? h / 6 : w / 6;
  const columns = Math.ceil(w / size);
  const rows = Math.ceil(h / size);
  const taken = new Set<string>();
  let out = '';
  // A cream and a deep ink, both tinted by the liveliest color, keep a quiet
  // palette from running together.
  const vivid = vividOf(colors).displayHex;
  const paints = [...colors.map((color) => color.displayHex), vivid, tone(vivid, 0.93, 0.45), tone(vivid, 0.27, 0.9)];
  const contrast = (first: string, second: string) => {
    const [l1, c1, h1] = hexToOklch(first);
    const [l2, c2, h2] = hexToOklch(second);
    return Math.abs(l1 - l2) + Math.hypot(c1 - c2, 2 * Math.sqrt(c1 * c2) * Math.sin(((h1 - h2) * Math.PI) / 360)) * 1.6;
  };
  const tile = (x: number, y: number, s: number, key: number) => {
    const pick = (salt: number) => u(4000 + key * 13 + salt);
    /** One of the paints that stand out from all of `others`. */
    const against = (others: string[], salt: number) => {
      const clear = paints.map((paint) => ({ paint, gap: Math.min(...others.map((other) => contrast(paint, other))) }))
        .sort((first, second) => second.gap - first.gap);
      const strong = clear.filter(({ gap }) => gap > 0.2);
      return (strong.length ? strong : clear.slice(0, 1))[Math.floor(pick(salt) * Math.max(1, strong.length))].paint;
    };
    const ground = pick(0) < 0.24 ? paints[colors.length + Math.floor(pick(6) * 3)] : colorAt(colors, pick(7)).displayHex;
    const a = shade(ground, (pick(5) - 0.5) * 0.07);
    const b = against([a], 1);
    const c = against([a, b], 2);
    const half = s / 2;
    const quarter = (radius: number, fill: string) => `<path d="M0 0H${n(radius)}A${n(radius)} ${n(radius)} 0 0 1 0 ${n(radius)}Z" fill="${fill}"/>`;
    const disc = (x0: number, y0: number, radius: number, fill: string) => `<circle cx="${n(x0)}" cy="${n(y0)}" r="${n(radius)}" fill="${fill}"/>`;
    const designs = [
      () => quarter(s, b) + quarter(s * 0.5, c),
      () => [1, 0.8, 0.6, 0.4, 0.2].map((k, i) => quarter(s * k, i % 2 ? a : i === 2 ? c : b)).join(''),
      () => `<path d="M0 0A${n(half)} ${n(half)} 0 0 0 ${n(s)} 0Z" fill="${b}"/><path d="M0 ${n(s)}A${n(half)} ${n(half)} 0 0 1 ${n(s)} ${n(s)}Z" fill="${c}"/>`,
      () => disc(half, half, s * 0.42, b) + disc(half, half, s * 0.28, a) + disc(half, half, s * 0.14, c),
      () => `<path d="M0 0A${n(s)} ${n(s)} 0 0 1 ${n(s)} ${n(s)}A${n(s)} ${n(s)} 0 0 1 0 0Z" fill="${b}"/><path d="M${n(s * 0.2)} ${n(s * 0.2)}L${n(s * 0.8)} ${n(s * 0.8)}" stroke="${c}" stroke-width="${n(s * 0.045)}" stroke-linecap="round"/>`,
      () => [0, 1, 2, 3].map((i) => `<path transform="rotate(${i * 90} ${n(half)} ${n(half)})" d="M${n(half)} ${n(half)}C${n(half * 0.3)} ${n(half * 0.9)} ${n(half * 0.1)} ${n(half * 0.3)} 0 0C${n(half * 0.3)} ${n(half * 0.1)} ${n(half * 0.9)} ${n(half * 0.3)} ${n(half)} ${n(half)}Z" fill="${b}"/>`).join('') + disc(half, half, s * 0.09, c),
      () => [0, 1, 2, 3, 4].map((i) => `<rect y="${n(i * s * 0.2)}" width="${n(s * (1 - i * 0.2))}" height="${n(s * 0.2 + 0.4)}" fill="${i % 2 ? c : b}"/>`).join(''),
      () => `<path d="M0 0L${n(s)} 0L0 ${n(s)}Z" fill="${b}"/>${disc(s * 0.68, s * 0.68, s * 0.17, c)}`,
    ];
    return `<g transform="translate(${n(x)} ${n(y)})rotate(${Math.floor(pick(4) * 4) * 90} ${n(half)} ${n(half)})"><rect width="${n(s + 0.8)}" height="${n(s + 0.8)}" fill="${a}"/>${designs[Math.floor(pick(3) * designs.length)]()}</g><path d="M${n(x)} ${n(y + s)}V${n(y)}H${n(x + s)}" fill="none" stroke="#fff" stroke-opacity=".16" stroke-width="2.4"/><path d="M${n(x + s)} ${n(y)}V${n(y + s)}H${n(x)}" fill="none" stroke="${NIGHT}" stroke-opacity=".3" stroke-width="2.4"/>`;
  };
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      if (taken.has(`${column},${row}`)) continue;
      const key = row * 40 + column;
      const isBig = u(5000 + key) > 0.8 && column + 1 < columns && !taken.has(`${column + 1},${row}`);
      if (isBig) [[1, 0], [0, 1], [1, 1]].forEach(([x, y]) => taken.add(`${column + x},${row + y}`));
      out += tile(column * size, row * size, isBig ? size * 2 : size, key);
    }
  }
  return `<defs>${linear('sun', [[0, '#fff', 0.2], [0.45, '#fff', 0], [1, NIGHT, 0.42]], 0, 0, 0.8, 1)}</defs>${sheet(scene, shade(colors[0].displayHex, -0.1))}${out}${sheet(scene, 'url(#sun)')}`;
}

/** Dunes to the horizon, with a low sun and long clouds. */
function goldenHour(scene: Scene): string {
  const { w, h, cx, u, colors, seed } = scene;
  const ordered = byLightness(colors);
  // The warmer of the pair is the sun: a dark yellow sky would look muddy.
  const vivid = vividOf(colors);
  const other = contrastOf(colors, vivid);
  const warmth = (color: PaletteArtColor) => color.chroma * Math.cos(((hexToOklch(color.displayHex)[2] - 70) * Math.PI) / 180);
  const [sun, sky] = warmth(vivid) >= warmth(other) ? [vivid, other] : [other, vivid];
  const horizon = h * 0.47;
  const sunX = cx + (u(3) - 0.5) * w * 0.2;
  const sunY = horizon - Math.min(w, h) * 0.13;
  const sunR = Math.min(w, h) * 0.185;
  const layers = 10;
  let defs = linear('sky', [[0, tone(sky.displayHex, 0.3, 1.2)], [0.45, tone(sky.displayHex, 0.55, 1.1)], [0.8, tone(sun.displayHex, 0.76)], [1, tone(sun.displayHex, 0.9, 0.8)]], 0, 0, 0, 1, '')
    + radial('glow', [[0.12, tone(sun.displayHex, 0.96), 0.95], [0.35, tone(sun.displayHex, 0.86), 0.4], [1, tone(sun.displayHex, 0.75), 0]])
    + linear('sun', [[0, tone(sun.displayHex, 0.98, 0.4)], [1, tone(sun.displayHex, 0.86)]]);
  const clouds = streaks(scene, horizon, sun, sky);
  const dunes = times(layers, (i) => {
    const depth = i / (layers - 1);
    const color = ordered[Math.round((1 - depth) * (ordered.length - 1))];
    const lightness = 0.8 - depth * 0.62;
    const base = horizon + depth ** 1.25 * (h * 0.62);
    const rise = 60 + depth * 200;
    const points = Array.from({ length: 121 }, (_, k) => {
      const x = (k / 120) * w;
      const swell = noise(seed + i * 31, x / (250 + depth * 330) + i * 7.3, i * 3.1);
      const crest = 1 - Math.abs(swell * 2 - 1);
      return [x, base - crest ** 1.7 * rise] as const;
    });
    const line = points.map(([x, y]) => `${n(x)} ${n(y)}`).join('L');
    defs += linear(`d${i}`, [[0, tone(color.displayHex, lightness + 0.07)], [0.35, tone(color.displayHex, lightness - 0.07)], [1, tone(color.displayHex, Math.max(0.09, lightness - 0.24))]], 0, 0, 0.25, 1);
    // Wind ripples follow the crest and fade down the slope.
    const ripples = i < 3 ? '' : times(7, (k) => `<path d="M${points.filter((_, p) => p % 3 === 0).map(([x, y]) => `${n(x)} ${n(y + (k + 1) * (9 + depth * 15) + Math.sin(x / (34 + depth * 30) + k) * (2 + depth * 4))}`).join('L')}" fill="none" stroke="${tone(color.displayHex, lightness + 0.16)}" stroke-opacity="${(0.34 - k * 0.042).toFixed(2)}" stroke-width="${n(1.4 + depth * 1.8)}"/>`);
    return `<path d="M${line}L${w} ${h + 40}L0 ${h + 40}Z" fill="url(#d${i})"/>${ripples}<path d="M${line}" fill="none" stroke="${tone(sun.displayHex, 0.95, 0.7)}" stroke-opacity="${(0.75 - depth * 0.4).toFixed(2)}" stroke-width="${n(2 + depth * 2)}"/>`;
  });
  const birds = times(9, (i) => {
    const x = sunX - sunR * 2.1 + i * 34 + u(700 + i) * 60;
    const y = sunY - sunR * 1.5 - Math.abs(i - 4) * 20 + u(720 + i) * 40;
    const s = 9 + u(740 + i) * 9;
    return `<path d="M${n(x - s * 1.6)} ${n(y - s * 0.4)}Q${n(x - s * 0.5)} ${n(y - s)} ${n(x)} ${n(y)}Q${n(x + s * 0.5)} ${n(y - s)} ${n(x + s * 1.6)} ${n(y - s * 0.4)}" fill="none" stroke="${tone(sky.displayHex, 0.18)}" stroke-width="3.4" stroke-linecap="round"/>`;
  });
  return `<defs>${defs}</defs><rect width="${w}" height="${n(horizon + 60)}" fill="url(#sky)"/><circle cx="${n(sunX)}" cy="${n(sunY)}" r="${n(sunR * 3.9)}" fill="url(#glow)"/>${clouds}<circle cx="${n(sunX)}" cy="${n(sunY)}" r="${n(sunR)}" fill="url(#sun)"/>${birds}${dunes}`;
}

/** A cratered moon and its halos, printed in dots. */
function halftoneMoon(scene: Scene): string {
  const { w, h, cx, cy, r, colors, seed, u } = scene;
  const moon = byLightness(colors)[colors.length - 1];
  const R = r * 0.72;
  const far = Math.max(Math.hypot(cx, cy), Math.hypot(w - cx, h - cy));
  // Craters keep clear of one another, so each one reads as a ring.
  const craters: { x: number; y: number; size: number }[] = [];
  for (let i = 0; i < 160 && craters.length < 22; i += 1) {
    const angle = u(800 + i * 3) * TAU;
    const distance = Math.sqrt(u(801 + i * 3)) * 0.88;
    const size = craters.length < 3 ? 0.17 - craters.length * 0.025 : 0.045 + u(802 + i * 3) * 0.05;
    const crater = { x: Math.cos(angle) * distance, y: Math.sin(angle) * distance, size };
    // The largest belong on the lit side.
    if (craters.length < 3 && crater.x + crater.y > 0.1) continue;
    if (craters.every((other) => Math.hypot(other.x - crater.x, other.y - crater.y) > (other.size + size) * 1.35)) craters.push(crater);
  }
  const paths = new Map<string, string>();
  const dot = (color: string, x: number, y: number, radius: number) => {
    if (radius < 0.7) return;
    const d = n(radius);
    paths.set(color, `${paths.get(color) ?? ''}M${n(x - radius)} ${n(y)}a${d} ${d} 0 1 0 ${n(radius * 2)} 0a${d} ${d} 0 1 0 ${n(-radius * 2)} 0`);
  };
  // Screens are printed at an angle, which hides the grid.
  const screen = (step: number, reach: number, print: (dx: number, dy: number) => void) => {
    const angle = (18 * Math.PI) / 180;
    const count = Math.ceil(reach / (step * 0.87)) + 1;
    for (let row = -count; row <= count; row += 1) {
      for (let column = -count; column <= count; column += 1) {
        const gx = (column + (row % 2 ? 0.5 : 0)) * step;
        const gy = row * step * 0.87;
        const dx = gx * Math.cos(angle) - gy * Math.sin(angle);
        const dy = gx * Math.sin(angle) + gy * Math.cos(angle);
        if (cx + dx > -step && cy + dy > -step && cx + dx < w + step && cy + dy < h + step) print(dx, dy);
      }
    }
  };
  const halo = colors.map((color) => [shade(color.displayHex, 0.02), shade(color.displayHex, -0.12)]);
  const wide = 19;
  screen(wide, far, (dx, dy) => {
    const distance = Math.hypot(dx, dy);
    if (distance < R + wide * 0.7) return;
    const wobble = (noise(seed + 5, dx / 240 + 9, dy / 240 + 9) - 0.5) * 0.12;
    const color = colorAt(colors, clamp(((distance - R) / (far - R)) * 1.05 + wobble, 0, 0.999));
    // Each halo swells and thins, like rings in still water.
    const pulse = 0.5 + 0.5 * Math.cos((distance - R) / 27);
    dot(halo[colors.indexOf(color)][pulse > 0.5 ? 0 : 1], cx + dx, cy + dy, (0.2 + pulse * 0.36) * wide * (distance < R + 26 ? 0.5 : 1));
  });
  // A finer screen for the moon. Its dots never quite touch, so light falls
  // off smoothly instead of breaking into patches like land on a globe.
  const fine = 12.5;
  const bright = tone(moon.displayHex, 0.95, 0.6);
  const dim = tone(moon.displayHex, 0.78, 0.8);
  screen(fine, R, (dx, dy) => {
    const x = dx / R;
    const y = dy / R;
    const depth = 1 - x * x - y * y;
    if (depth <= 0) return;
    let light = clamp(-x * 0.56 - y * 0.5 + Math.sqrt(depth) * 0.6 + 0.04, 0, 1) ** 0.8;
    light *= 0.86 + noise(seed, x * 1.5 + 9, y * 1.5 + 9) * 0.2;
    let isFloor = false;
    for (const crater of craters) {
      const inside = Math.hypot(x - crater.x, y - crater.y) / crater.size;
      // The far wall of each bowl catches the light; the near wall is in shade.
      const facing = (x - crater.x + y - crater.y) / (crater.size * 1.42);
      if (inside < 1) { light *= 0.5 + facing * 0.3; isFloor = true; }
      else if (inside < 1.28) light = Math.min(1, light * (1.3 - facing * 0.2));
    }
    dot(isFloor ? dim : bright, cx + dx, cy + dy, (0.09 + light * 0.4) * fine);
  });
  return `${sheet(scene, tone(colors[0].displayHex, 0.17))}<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(R + 3)}" fill="${tone(moon.displayHex, 0.24, 0.7)}"/>${[...paths].map(([color, d]) => `<path d="${d}" fill="${color}"/>`).join('')}`;
}

/** A sea of seigaiha waves below a snow-capped peak, as in a woodblock print. */
function waveScales(scene: Scene): string {
  const { w, h, cx, u, colors, seed } = scene;
  // The livelier color fills the sky, so a gray never becomes the subject.
  const sky = vividOf(colors);
  const rock = contrastOf(colors, sky);
  const sea = [...colors].sort((a, b) => b.normalizedWeight - a.normalizedWeight);
  const horizon = h * 0.43;
  const summit = h * (w > h ? 0.1 : 0.115);
  const rise = horizon - summit;
  const foot = horizon + 60;
  let defs = linear('sky', [[0, tone(sky.displayHex, 0.42, 1.15)], [0.55, tone(sky.displayHex, 0.68, 1.1)], [1, tone(sky.displayHex, 0.93, 0.6)]])
    + linear('rock', [[0, tone(rock.displayHex, 0.36)], [0.7, tone(rock.displayHex, 0.5)], [1, tone(sky.displayHex, 0.8, 0.7)]])
    + linear('snow', [[0, '#fff'], [1, tone(sky.displayHex, 0.94, 0.4)]])
    + linear('haze', [[0, tone(sky.displayHex, 0.95, 0.5), 0], [1, tone(sky.displayHex, 0.95, 0.5), 0.9]])
    + linear('deep', [[0, NIGHT, 0], [1, NIGHT, 0.5]]);
  // The slopes ease outward from a small, uneven crater rim.
  const spread = Math.min(w * 0.66, rise * 1.75);
  const slope = (side: number, t: number): [number, number] => [
    cx + side * (rise * 0.085 + spread * (t * 0.42 + t ** 2.3 * 0.58)),
    summit + t * (foot - summit) + (noise(seed + side + 5, t * 26, 2) - 0.5) * 7,
  ];
  const line = (points: [number, number][]) => points.map(([x, y]) => `${n(x)} ${n(y)}`).join('L');
  const along = (side: number, to: number) => Array.from({ length: 41 }, (_, i) => slope(side, (i / 40) * to));
  const rim = `L${n(cx - rise * 0.03)} ${n(summit + 9)}L${n(cx + rise * 0.02)} ${n(summit - 3)}L`;
  const peak = `M${line(along(-1, 1).reverse())}${rim}${line(along(1, 1))}Z`;
  // Snow reaches down the gullies, further in some than in others, and the
  // gullies fan out with the slopes.
  const samples = 90;
  const hem = Array.from({ length: samples + 1 }, (_, i): [number, number] => {
    const across = 1 - (i / samples) * 2;
    const ridge = (scale: number, salt: number) => 1 - Math.abs(noise(seed + salt, across * scale + 40, 3) * 2 - 1);
    const reach = 0.24 + ridge(4.2, 21) ** 1.6 * 0.2 + ridge(11, 22) ** 2 * 0.1;
    const [edge, y] = slope(Math.sign(across) || 1, reach);
    return [cx + (edge - cx) * Math.abs(across), y];
  });
  defs += `<clipPath id="peak"><path d="${peak}"/></clipPath>`;
  const snow = `M${line(along(-1, 0.2).reverse())}${rim}${line(along(1, 0.2))}L${line(hem)}Z`;
  // One shaded flank gives the cone its weight.
  const shadow = `M${n(cx + rise * 0.02)} ${n(summit - 3)}L${line(along(1, 1))}L${n(cx + rise * 0.34)} ${n(foot)}Q${n(cx + rise * 0.02)} ${n(summit + rise * 0.6)} ${n(cx + rise * 0.05)} ${n(summit + rise * 0.3)}Z`;
  let waves = '';
  let y = horizon;
  for (let row = 0; y < h + 150; row += 1) {
    const depth = clamp((y - horizon) / (h - horizon), 0, 1);
    const radius = 46 + depth * 96;
    const count = Math.ceil(w / (radius * 2)) + 2;
    for (let i = -1; i < count; i += 1) {
      const x = cx + (i - Math.floor(count / 2)) * radius * 2 + (row % 2 ? radius : 0);
      const lift = Math.sin(x / 210 + row * 0.5 + u(8) * 6) * (12 + depth * 24);
      const field = noise(seed, x / 330 + 4, y / 210 + 4) * 0.86 + u(6000 + row * 40 + i) * 0.14;
      const color = colorAt(sea, clamp((field - 0.2) / 0.6, 0, 0.999));
      const at = `cx="${n(x)}" cy="${n(y + radius * 0.55 + lift)}"`;
      waves += [1, 0.82, 0.64, 0.46, 0.28].map((k, ring) => `<circle ${at} r="${n(radius * k)}" fill="${ring % 2 ? tone(color.displayHex, 0.95, 0.45) : shade(color.displayHex, 0.03 - ring * 0.05 - depth * 0.05)}"${ring ? '' : ` stroke="${tone(color.displayHex, 0.2)}" stroke-width="${n(3 + depth * 3)}"`}/>${ring % 2 ? `<circle ${at} r="${n(radius * (k - 0.045))}" fill="${shade(color.displayHex, -0.02 - ring * 0.05 - depth * 0.05)}"/>` : ''}`).join('');
    }
    y += radius * 0.56;
  }
  return `<defs>${defs}</defs><rect width="${w}" height="${n(horizon + 80)}" fill="url(#sky)"/>${streaks(scene, horizon * 0.8, sky, rock)}<path d="${peak}" fill="url(#rock)"/><path d="${snow}" fill="url(#snow)" clip-path="url(#peak)"/><path d="${shadow}" fill="${NIGHT}" fill-opacity=".15"/><rect y="${n(horizon - rise * 0.34)}" width="${w}" height="${n(rise * 0.34 + 60)}" fill="url(#haze)"/>${waves}<rect y="${n(horizon)}" width="${w}" height="${n(h - horizon)}" fill="url(#deep)"/>`;
}

const SCENES: Record<PaletteArtStyle, (scene: Scene) => string> = {
  'chromatic-bloom': succulentBloom,
  'chord-map': chordLoom,
  'spectrum-code': coverPulse,
  'orbital-weave': recordAtlas,
  'color-pressing': colorPressing,
  'ink-marble': inkMarble,
  'modern-tiles': modernTiles,
  'golden-hour': goldenHour,
  'halftone-moon': halftoneMoon,
  'wave-scales': waveScales,
};

/** The scene's markup, without the enclosing `<svg>`. */
export function drawPosterScene(style: PaletteArtStyle, model: PaletteArtModel, frame: SceneFrame): string {
  return SCENES[style]({ ...frame, model, colors: model.colors, seed: model.seed, u: (index) => seededUnit(model.seed, index) });
}
