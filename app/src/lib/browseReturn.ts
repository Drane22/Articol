/** Remembers the last search or Explore view of this tab, so an album page
 * can link back to it with its query and filters. */
const KEY = 'articol_browse_return';

export function rememberBrowse(path: string): void {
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
