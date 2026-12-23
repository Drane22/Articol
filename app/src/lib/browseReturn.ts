'use client';

import { useEffect, useLayoutEffect } from 'react';

/** Remembers the last search, Explore or Saved view of this tab, so an album
 * page can link back to it with its query and filters, at the same place. */
const KEY = 'articol_browse_return';

let currentPath: string | null = null;
let leftAt: { path: string; y: number } | null = null;
let isReturning = false;
let isListening = false;

export function rememberBrowse(path: string): void {
  currentPath = path;
  if (!isListening) {
    isListening = true;
    // The browser's back and forward buttons. The URL is already the new one.
    window.addEventListener('popstate', () => {
      isReturning = leftAt?.path === window.location.pathname + window.location.search;
    });
  }
  try {
    window.sessionStorage.setItem(KEY, path);
  } catch {
    // The back link falls back to the home page.
  }
}

/** The remembered in-app path, or the home page. */
export function readBrowseReturn(): { href: string; label: string } {
  let path = '/';
  try {
    const stored = window.sessionStorage.getItem(KEY) || '';
    if (/^\/(?:$|\?|explore(?:$|\?)|saved$)/.test(stored)) path = stored;
  } catch {
    // Storage unavailable: use the home page.
  }
  const label = path.startsWith('/explore') ? 'Back to Explore' : path === '/saved' ? 'Back to saved covers' : 'Back to search';
  return { href: path, label };
}

/** Call when the visitor follows a link back to the remembered view. */
export function returnToBrowse(): void {
  isReturning = leftAt !== null;
}

/** Notes where the visitor leaves the view. */
export function leaveBrowse(y: number): void {
  if (currentPath !== null) leftAt = { path: currentPath, y };
}

/** Where to scroll to, once per return; null for an ordinary visit. */
export function takeReturnPosition(path: string | null = currentPath): number | null {
  if (!isReturning) return null;
  isReturning = false;
  return leftAt && leftAt.path === path ? leftAt.y : null;
}

/** Puts a returning visitor back where they were, once `ready` says that the
 * covers are on the page. */
export function useScrollReturn(ready: boolean): void {
  // A layout effect's cleanup runs before the page is taken out of the document.
  useLayoutEffect(() => () => leaveBrowse(window.scrollY), []);
  useEffect(() => {
    if (!ready) return;
    const y = takeReturnPosition();
    if (y !== null) window.scrollTo(0, y);
  }, [ready]);
}
