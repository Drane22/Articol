import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PaletteArtCanvas } from '../src/components/PaletteArtCanvas';
import { PALETTE_ART_STYLES, type PaletteArtStyle } from '../src/lib/paletteArtwork';

const TEST_PALETTE = [
  { hex: '#071e22', weight: 0.35 },
  { hex: '#1d7874', weight: 0.25 },
  { hex: '#679289', weight: 0.18 },
  { hex: '#f4c095', weight: 0.13 },
  { hex: '#ee2e31', weight: 0.09 },
  { hex: '#433e49', weight: 0.05 },
];

const render = (artStyle: PaletteArtStyle, seed = 'album-123', colors: typeof TEST_PALETTE = TEST_PALETTE) =>
  renderToStaticMarkup(<PaletteArtCanvas colors={colors} artStyle={artStyle} seed={seed} />);

describe('PaletteArtCanvas', () => {
  it.each(PALETTE_ART_STYLES)('draws $id the same way each time, with valid geometry', ({ id }) => {
    const markup = render(id);
    expect(render(id)).toBe(markup);
    expect(markup).toContain('<svg');
    expect(markup).not.toMatch(/NaN|Infinity|undefined/);
    // The card supplies the ground, so the art must stay transparent.
    expect(markup).not.toMatch(/<rect[^>]+width="900"[^>]+height="900"/);
  });

  it.each([
    ['chromatic-bloom', 'succulent-bloom', ['petal']],
    ['palette-dna', 'cover-genome', ['front-bead', 'rear-bead', 'rung']],
    ['chord-map', 'chord-loom', ['warp', 'weft', 'fringe']],
    ['spectrum-code', 'cover-pulse', ['ridge']],
    ['orbital-weave', 'record-atlas', ['rear-ring', 'planet', 'front-ring', 'moon']],
  ] as const)('maps the stable %s id to the %s art', (id, system, layers) => {
    const markup = render(id);
    expect(markup).toContain(`data-art-system="${system}"`);
    for (const layer of layers) expect(markup).toContain(`data-art-layer="${layer}"`);
  });

  it.each(PALETTE_ART_STYLES)('gives $id a different form for another album', ({ id }) => {
    expect(render(id, 'seed-A')).not.toBe(render(id, 'seed-B'));
  });

  it('keeps a very small accent visible in the weave', () => {
    const palette = [{ hex: '#2b2d42', weight: 0.985 }, { hex: '#ff0054', weight: 0.015 }];
    expect(render('chord-map', 'accent', palette)).toMatch(/data-art-layer="weft"><rect[^>]+-weft-1\)/);
  });

  it('points every gradient reference at a definition', () => {
    for (const { id } of PALETTE_ART_STYLES) {
      const markup = render(id);
      const defined = new Set([...markup.matchAll(/ id="([^"]+)"/g)].map((match) => match[1]));
      for (const [, reference] of markup.matchAll(/url\(#([^)]+)\)/g)) expect(defined).toContain(reference);
    }
  });

  it('falls back to a neutral palette when the album has none', () => {
    const markup = render('chromatic-bloom', 'fallback', []);
    expect(markup).toContain('data-art-layer="petal"');
    expect(markup).not.toMatch(/NaN|Infinity|undefined/);
  });
});
