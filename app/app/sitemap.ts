import type { MetadataRoute } from 'next';
import { getCatalogAlbumIds } from '@/lib/db';
import { SITE_URL } from '@/lib/site';

// The catalog changes only on a reload, which ends with a deploy.
export const revalidate = 86400;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const pages: MetadataRoute.Sitemap = [{ url: SITE_URL }, { url: `${SITE_URL}/explore` }];
  try {
    const ids = await getCatalogAlbumIds();
    return [...pages, ...ids.map((id) => ({ url: `${SITE_URL}/album/${id}` }))];
  } catch (error) {
    // Do not fail the build when the catalog is unreachable. Once live, an
    // error keeps the previous sitemap instead of caching a short one.
    if (process.env.NEXT_PHASE !== 'phase-production-build') throw error;
    console.warn('Sitemap built without albums:', error);
    return pages;
  }
}
