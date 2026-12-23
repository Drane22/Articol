import { notFound } from 'next/navigation';
import { AlbumView } from '@/components/AlbumView';
import { parseCatalogId, publicAlbum } from '@/lib/catalogApi';
import { getCatalogAlbum } from '@/lib/db';
import { normalizeStorefront } from '@/lib/storefronts';

/** Built on the first visit, then served from the cache: the catalog is fixed. */
export const revalidate = 86400;
export function generateStaticParams() {
  return [];
}

export default async function AlbumPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const albumId = parseCatalogId(id);
  if (albumId === null) notFound();

  // An unreachable catalog throws: error.tsx offers a retry and nothing is cached.
  const album = await getCatalogAlbum(albumId);
  if (!album) notFound();

  // The key resets the page's state when one album links to another.
  return <AlbumView key={id} id={id} initialAlbum={publicAlbum(album, normalizeStorefront(null))} />;
}
