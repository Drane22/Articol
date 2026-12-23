'use client';

import { useSyncExternalStore } from 'react';
import { createAlbumListStore, toStoredAlbum, type StoredAlbum } from './albumListStore';

export const MAX_RECENT_ALBUMS = 12;

const store = createAlbumListStore('articol_recent_albums');

export const getRecentAlbums = store.get;
export const clearRecentAlbums = store.clear;

/** Albums opened on this device, newest first. */
export function useRecentAlbums(): StoredAlbum[] {
  return useSyncExternalStore(store.subscribe, store.get, store.getServer);
}

export function recordRecentAlbum(album: StoredAlbum): void {
  const current = store.get();
  if (current[0]?.itunesCollectionId === album.itunesCollectionId) return;
  const others = current.filter((recent) => recent.itunesCollectionId !== album.itunesCollectionId);
  store.set([toStoredAlbum(album), ...others].slice(0, MAX_RECENT_ALBUMS));
}
