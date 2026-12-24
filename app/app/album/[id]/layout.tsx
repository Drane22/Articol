import type { Metadata } from 'next';
import { normalizeStorefront } from '@/lib/storefronts';
import { findAlbum, isLiveAlbum } from '@/lib/liveAlbums';
import { parseCatalogId } from '@/lib/catalogApi';
import { SITE_URL } from '@/lib/site';
import { getAbsoluteUrl, getAlbumShareImagePath, getAlbumSharePath } from '@/lib/share';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  // Layout metadata cannot receive page searchParams in Next.js. The page
  // keeps the selected country in its share URL; metadata uses PH as the
  // crawler-safe default for the artwork preview.
  const country = normalizeStorefront('PH');
  let title = 'Album artwork';
  let artist = 'Articol';
  let isLive = false;

  try {
    const albumId = parseCatalogId(id);
    const album = albumId === null ? null : await findAlbum(albumId);
    if (album) {
      title = album.title || title;
      artist = album.artistName || artist;
      isLive = isLiveAlbum(album);
    }
  } catch {
    // Keep the page metadata valid when the catalog is unavailable.
  }

  const pageTitle = `${title} — ${artist}`;
  const imageUrl = getAbsoluteUrl(getAlbumShareImagePath(id, country), SITE_URL);
  const pageUrl = getAbsoluteUrl(getAlbumSharePath(id, country), SITE_URL);

  return {
    title: pageTitle,
    // Only the catalog is indexed: crawlers would otherwise wander Deezer's.
    ...(isLive ? { robots: { index: false, follow: false } } : {}),
    // Shared links carry ?country=, so name one canonical address.
    alternates: { canonical: `/album/${encodeURIComponent(id)}` },
    description: `Study the artwork for ${pageTitle} on Articol.`,
    openGraph: {
      title: pageTitle,
      description: `Study the artwork for ${pageTitle} on Articol.`,
      type: 'article',
      url: pageUrl,
      images: [{ url: imageUrl, width: 1200, height: 630, alt: `${pageTitle} share card` }],
    },
    twitter: {
      card: 'summary_large_image',
      title: pageTitle,
      description: `Study the artwork for ${pageTitle} on Articol.`,
      images: [imageUrl],
    },
  };
}

export default function AlbumLayout({ children }: { children: React.ReactNode }) {
  return children;
}
