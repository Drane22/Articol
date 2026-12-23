export interface StorefrontOption {
  code: string;
  label: string;
  currency: string;
  locale: string;
}

export const STOREFRONTS: StorefrontOption[] = [
  { code: 'PH', label: 'Philippines', currency: 'PHP', locale: 'en-PH' },
  { code: 'US', label: 'United States', currency: 'USD', locale: 'en-US' },
  { code: 'GB', label: 'United Kingdom', currency: 'GBP', locale: 'en-GB' },
  { code: 'JP', label: 'Japan', currency: 'JPY', locale: 'ja-JP' },
  { code: 'DE', label: 'Germany', currency: 'EUR', locale: 'de-DE' },
  { code: 'FR', label: 'France', currency: 'EUR', locale: 'fr-FR' },
];

const storefrontMap = new Map(STOREFRONTS.map((storefront) => [storefront.code, storefront]));

export function normalizeStorefront(value: string | null | undefined): string {
  const code = (value || 'PH').toUpperCase();
  return storefrontMap.has(code) ? code : 'PH';
}

/**
 * Points an Apple Music album link at the selected storefront. The catalog
 * stores one link per album; the storefront is its first path segment
 * (`https://music.apple.com/ph/album/...`). Other links are returned as is.
 */
export function storeUrlForStorefront(storeUrl: string | undefined, storefront: string): string | undefined {
  if (!storeUrl) return undefined;
  return storeUrl.replace(
    /^(https:\/\/(?:music|itunes)\.apple\.com\/)[a-z]{2}(?=\/)/i,
    `$1${normalizeStorefront(storefront).toLowerCase()}`,
  );
}

export function getStorefront(value: string | null | undefined): StorefrontOption {
  return storefrontMap.get(normalizeStorefront(value)) || STOREFRONTS[0];
}

/** The Deezer page of an album iTunes does not carry: its catalog id is the
 * negative Deezer id. Undefined for every other album. */
export function deezerAlbumUrl(catalogId: number): string | undefined {
  return Number.isSafeInteger(catalogId) && catalogId < 0 ? `https://www.deezer.com/album/${-catalogId}` : undefined;
}
