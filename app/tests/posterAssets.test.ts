import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('completed poster cache', () => {
  beforeEach(() => { vi.resetModules(); });
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

  it('reuses completed selections and expires them after five minutes', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async () => new Response('png', { headers: { 'Content-Type': 'image/png' } }));
    vi.stubGlobal('fetch', fetchMock);
    const { fetchPosterFile } = await import('../src/lib/posterAssets');
    const first = await fetchPosterFile('/poster?a', 'a.png');
    await fetchPosterFile('/poster?b', 'b.png');
    expect(await fetchPosterFile('/poster?a', 'a.png')).toBe(first);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(300001);
    await fetchPosterFile('/poster?a', 'a.png');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('bounds retained selections and does not cache failures', async () => {
    const fetchMock = vi.fn(async () => new Response('png', { headers: { 'Content-Type': 'image/png' } }));
    vi.stubGlobal('fetch', fetchMock);
    const { fetchPosterFile } = await import('../src/lib/posterAssets');
    for (let i = 0; i < 7; i++) await fetchPosterFile(`/poster?${i}`, `${i}.png`);
    await fetchPosterFile('/poster?0', '0.png');
    expect(fetchMock).toHaveBeenCalledTimes(8);
    fetchMock.mockResolvedValueOnce(new Response('error', { status: 500 }));
    await expect(fetchPosterFile('/failed', 'failed.png')).rejects.toThrow('500');
    await fetchPosterFile('/failed', 'failed.png');
    expect(fetchMock).toHaveBeenCalledTimes(10);
  });

  it('shares one request between a prefetch and the dialog', async () => {
    const fetchMock = vi.fn(async () => new Response('jpg', { headers: { 'Content-Type': 'image/jpeg' } }));
    vi.stubGlobal('fetch', fetchMock);
    const { fetchPosterFile, prefetchPoster } = await import('../src/lib/posterAssets');
    prefetchPoster('/poster', 'a.jpg');
    await fetchPosterFile('/poster', 'a.jpg');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
