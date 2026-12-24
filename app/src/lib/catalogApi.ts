import { NextResponse } from 'next/server';
import { CatalogUnavailableError } from './db';
import { storeUrlForStorefront } from './storefronts';
import type { Album } from './types';

/** Catalog responses change only when the catalog is reloaded (with a deploy
 * or a CDN purge), so the CDN keeps them for a day. */
export const CATALOG_CACHE_HEADERS = {
  'Cache-Control': 'public, max-age=300, s-maxage=86400, stale-while-revalidate=604800',
};

/** Search also covers new releases, so it is refreshed more often. */
export const SEARCH_CACHE_HEADERS = {
  'Cache-Control': 'public, max-age=300, s-maxage=21600, stale-while-revalidate=86400',
};

/** Featured covers rotate, so they are cached briefly. */
export const ROTATING_CACHE_HEADERS = {
  'Cache-Control': 'public, max-age=60, s-maxage=300, stale-while-revalidate=600',
};

/** Catalog ids are iTunes collection ids, or negative Deezer ids for albums
 * iTunes does not carry. Returns null for anything else. */
export function parseCatalogId(value: string): number | null {
  if (!/^-?\d{1,16}$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id !== 0 ? id : null;
}

/** An album as the album page receives it. `country` is the selected
 * storefront, which the page shows beside the store link. */
export function publicAlbum(album: Album, storefront: string): Album {
  return {
    ...album,
    country: storefront,
    storeUrl: storeUrlForStorefront(album.storeUrl, storefront),
    perceptualHash: undefined,
    embedding: undefined,
  };
}

/** 503 when the catalog database is not configured or unreachable, else 500. */
export function catalogErrorResponse(route: string, error: unknown): NextResponse {
  console.error(`API ${route} error:`, error);
  const unavailable = error instanceof CatalogUnavailableError;
  return NextResponse.json(
    { error: unavailable ? 'The catalog is temporarily unavailable.' : 'The catalog request failed.' },
    { status: unavailable ? 503 : 500, headers: { 'Cache-Control': 'no-store' } },
  );
}
