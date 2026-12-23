import { beforeEach, describe, expect, it, vi } from 'vitest';

type Module = typeof import('../src/lib/browseReturn');

describe('returning to a browse view', () => {
  let module: Module;
  let popstate: () => void;
  const location = { pathname: '/', search: '' };

  beforeEach(async () => {
    vi.resetModules();
    const store = new Map<string, string>();
    vi.stubGlobal('window', {
      location,
      addEventListener: (_: string, listener: () => void) => { popstate = listener; },
      sessionStorage: { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value) },
    });
    module = await import('../src/lib/browseReturn');
    module.rememberBrowse('/explore?tone=warm');
    module.leaveBrowse(4968);
  });

  it('gives the position once after following the back link', () => {
    module.returnToBrowse();
    expect(module.takeReturnPosition('/explore?tone=warm')).toBe(4968);
    expect(module.takeReturnPosition('/explore?tone=warm')).toBeNull();
  });

  it('gives the position after the browser back button', () => {
    Object.assign(location, { pathname: '/explore', search: '?tone=warm' });
    popstate();
    expect(module.takeReturnPosition('/explore?tone=warm')).toBe(4968);
  });

  it('leaves an ordinary visit at the top', () => {
    expect(module.takeReturnPosition('/explore?tone=warm')).toBeNull();
    // Back to another album, then a click on Explore in the header.
    Object.assign(location, { pathname: '/album/1', search: '' });
    popstate();
    expect(module.takeReturnPosition('/explore?tone=warm')).toBeNull();
  });

  it('does not use the position for a different view', () => {
    module.returnToBrowse();
    expect(module.takeReturnPosition('/explore?tone=cool')).toBeNull();
  });
});
