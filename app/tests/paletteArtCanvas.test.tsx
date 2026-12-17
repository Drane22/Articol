import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ImageResponse } from 'next/og';
import { describe, expect, it } from 'vitest';
import { PaletteArtCanvas } from '../src/components/PaletteArtCanvas';
import { PALETTE_ART_STYLES } from '../src/lib/paletteArtwork';
import { renderPaletteArtworkDataUrl } from '../src/lib/renderPaletteArt';

const TEST_PALETTE = [
  { hex: '#071e22', weight: 0.35 },
  { hex: '#1d7874', weight: 0.25 },
  { hex: '#679289', weight: 0.18 },
  { hex: '#f4c095', weight: 0.13 },
  { hex: '#ee2e31', weight: 0.09 },
  { hex: '#433e49', weight: 0.05 },
  { hex: '#92817a', weight: 0.04 },
  { hex: '#f1dabb', weight: 0.03 },
  { hex: '#c9cba3', weight: 0.02 },
  { hex: '#ffe1a8', weight: 0.01 },
];

describe('PaletteArtCanvas', () => {
  it.each(PALETTE_ART_STYLES)('renders $id deterministically from authentic palette data', ({ id }) => {
    const markup1 = renderToStaticMarkup(
      <PaletteArtCanvas colors={TEST_PALETTE} artStyle={id} seed="album-123" />,
    );
    const markup2 = renderToStaticMarkup(
      <PaletteArtCanvas colors={TEST_PALETTE} artStyle={id} seed="album-123" />,
    );

    expect(markup1).toBe(markup2);
    expect(markup1).toContain('<svg');
    expect(markup1).not.toMatch(/NaN|Infinity|undefined/);
    expect(markup1).not.toContain('data-art-layer="technical-frame"');
    expect(markup1).not.toMatch(/<rect[^>]+width="900"[^>]+height="900"[^>]+fill=/);
  });

  it.each([
    ['chromatic-bloom', 'succulent-bloom'],
    ['palette-dna', 'cover-genome'],
    ['chord-map', 'chord-loom'],
    ['spectrum-code', 'cover-pulse'],
    ['orbital-weave', 'record-atlas'],
  ] as const)('maps the stable %s id to the redesigned %s system', (id, system) => {
    const markup = renderToStaticMarkup(
      <PaletteArtCanvas colors={TEST_PALETTE} artStyle={id} seed="album-123" />,
    );
    expect(markup).toContain(`data-art-system="${system}"`);
    expect(markup).toContain('data-render-mode="material-2.5d"');
  });

  it('uses physical depth structures instead of the rejected flat primitives', () => {
    const genome = renderToStaticMarkup(<PaletteArtCanvas colors={TEST_PALETTE} artStyle="palette-dna" seed="album-123" />);
    const loom = renderToStaticMarkup(<PaletteArtCanvas colors={TEST_PALETTE} artStyle="chord-map" seed="album-123" />);
    const pulse = renderToStaticMarkup(<PaletteArtCanvas colors={TEST_PALETTE} artStyle="spectrum-code" seed="album-123" />);
    const atlas = renderToStaticMarkup(<PaletteArtCanvas colors={TEST_PALETTE} artStyle="orbital-weave" seed="album-123" />);

    expect(genome).toContain('data-art-layer="front-ribbon-facet"');
    expect(genome).toContain('data-art-layer="rear-ribbon-facet"');
    expect(genome).not.toContain('<rect');
    expect(loom).toContain('data-art-layer="over-under-crossing"');
    expect(loom).toContain('data-art-layer="textile-edge"');
    expect(pulse).toContain('data-art-layer="extruded-terrain-plate"');
    expect(pulse).toContain('data-art-layer="relief-basin"');
    expect(atlas).toContain('data-art-layer="volumetric-sun"');
    expect(atlas).toContain('data-art-layer="front-orbit"');
    expect(atlas).toMatch(/data-art-layer="(front|rear)-planet"/);
  });

  it('renders varied, controlled structural geometry for different seeds', () => {
    const markupA = renderToStaticMarkup(
      <PaletteArtCanvas colors={TEST_PALETTE} artStyle="chromatic-bloom" seed="seed-A" />,
    );
    const markupB = renderToStaticMarkup(
      <PaletteArtCanvas colors={TEST_PALETTE} artStyle="chromatic-bloom" seed="seed-B" />,
    );
    expect(markupA).not.toBe(markupB);
  });

  it('renders valid geometry from missing palette data via the fallback palette', () => {
    const markup = renderToStaticMarkup(
      <PaletteArtCanvas colors={[]} artStyle="chromatic-bloom" seed="fallback" />,
    );
    expect(markup).toContain('<svg');
    expect(markup).not.toMatch(/NaN|Infinity|undefined/);
  });

  it.each(PALETTE_ART_STYLES)('survives server image rasterization for $id', async ({ id }) => {
    const artworkUrl = await renderPaletteArtworkDataUrl({
      colors: TEST_PALETTE,
      artStyle: id,
      seed: 'album-123',
      size: 300,
    });
    const response = new ImageResponse(
      <img src={artworkUrl} width="300" height="300" alt="" />,
      { width: 300, height: 300 },
    );
    const image = await response.arrayBuffer();

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('image/png');
    expect(image.byteLength).toBeGreaterThan(1_000);
  }, 15000);
});
