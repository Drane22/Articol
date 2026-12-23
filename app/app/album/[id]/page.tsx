import { notFound } from 'next/navigation';
import { AlbumView } from '@/components/AlbumView';
import { parseCatalogId, publicAlbum } from '@/lib/catalogApi';
import { getCatalogAlbum } from '@/lib/db';
import { normalizeStorefront } from '@/lib/storefronts';
import type { Album } from '@/lib/types';

export default async function AlbumPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const albumId = parseCatalogId(id);
  if (albumId === null) notFound();

  let album: Album | null = null;
  let unavailable = false;
  try {
    album = await getCatalogAlbum(albumId);
  } catch (error) {
    // Not a missing album: the page renders and offers a retry.
    console.error(`Album page ${id}:`, error);
    unavailable = true;
  }
  if (!album && !unavailable) notFound();

  // The key resets the page's state when one album links to another.
  return <AlbumView key={id} id={id} initialAlbum={album && publicAlbum(album, normalizeStorefront(null))} />;
}
