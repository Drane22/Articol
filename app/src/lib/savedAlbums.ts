'use client';

import { useSyncExternalStore } from 'react';
import { createAlbumListStore, parseStoredAlbums, toStoredAlbum, type StoredAlbum } from './albumListStore';

export type SavedAlbum = StoredAlbum;
export const parseSavedAlbums = parseStoredAlbums;

const store = createAlbumListStore('articol_saved_albums');

export const subscribeSavedAlbums = store.subscribe;
export const getSavedAlbums = store.get;
export const clearSavedAlbums = store.clear;

export function useSavedAlbums(): SavedAlbum[] {
  return useSyncExternalStore(store.subscribe, store.get, store.getServer);
}

export function toggleSavedAlbum(album: SavedAlbum): boolean {
  const current = store.get();
  const exists = current.some((saved) => saved.itunesCollectionId === album.itunesCollectionId);
  return store.set(exists
    ? current.filter((saved) => saved.itunesCollectionId !== album.itunesCollectionId)
    : [...current, toStoredAlbum(album)]);
}

/** The saved list as the JSON file `importSavedAlbums` reads back. */
export function exportSavedAlbums(albums: SavedAlbum[]): string {
  return JSON.stringify(albums, null, 2);
}

/** Adds the albums of an exported file to the list, keeping what is already
 * saved. Returns how many were added, or null when the file has no valid
 * album or the browser cannot store the list. */
export function importSavedAlbums(raw: string): number | null {
  const incoming = parseStoredAlbums(raw);
  if (!incoming.length) return null;
  const current = store.get();
  const known = new Set(current.map((album) => album.itunesCollectionId));
  const added = incoming.filter((album) => !known.has(album.itunesCollectionId));
  if (!added.length) return 0;
  return store.set([...current, ...added]) ? added.length : null;
}

export type SavedSort = 'recent' | 'title' | 'artist' | 'year';

/** Filters by title or artist and sorts. 'recent' is newest saved first. */
export function arrangeSavedAlbums(albums: SavedAlbum[], query: string, sort: SavedSort): SavedAlbum[] {
  const fold = (value: string) => value.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase();
  const wanted = fold(query.trim());
  const matches = wanted
    ? albums.filter((album) => fold(`${album.title} ${album.artistName}`).includes(wanted))
    : [...albums];
  if (sort === 'recent') return matches.reverse();
  if (sort === 'year') return matches.sort((a, b) => b.releaseYear - a.releaseYear || a.title.localeCompare(b.title));
  const key = sort === 'title' ? 'title' : 'artistName';
  return matches.sort((a, b) => a[key].localeCompare(b[key]) || a.title.localeCompare(b.title));
}
