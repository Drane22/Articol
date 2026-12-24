import { notFound, permanentRedirect } from 'next/navigation';
import { AlbumView } from '@/components/AlbumView';
import { parseCatalogId, publicAlbum } from '@/lib/catalogApi';
import { findAlbum } from '@/lib/liveAlbums';
import { normalizeStorefront } from '@/lib/storefronts';

/** Built on the first visit, then served from the cache. */
export const revalidate = 86400;
export function generateStaticParams() {
  return [];
}

export default async function AlbumPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const albumId = parseCatalogId(id);
  if (albumId === null) notFound();

  // An unreachable catalog throws: error.tsx offers a retry and nothing is cached.
  const album = await findAlbum(albumId);
  if (!album) notFound();
  // A Deezer id whose album the catalog holds under its Apple id.
  if (album.itunesCollectionId !== albumId) permanentRedirect(`/album/${album.itunesCollectionId}`);

  // The key resets the page's state when one album links to another.
  return <AlbumView key={id} id={id} initialAlbum={publicAlbum(album, normalizeStorefront(null))} />;
}
