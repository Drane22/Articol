import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { GET } from '../app/api/proxy-image/route';

const COVER = 'https://is1-ssl.mzstatic.com/image/thumb/cover/600x600bb.jpg';
const request = (url?: string) => new NextRequest(`https://articol.test/api/proxy-image${url === undefined ? '' : `?url=${encodeURIComponent(url)}`}`);
const image = (type: string, headers: Record<string, string> = {}) =>
  new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': type, ...headers } });

afterEach(() => vi.unstubAllGlobals());

describe('image proxy', () => {
  it('serves covers from the allowed CDNs and never follows redirects', async () => {
    const fetchMock = vi.fn(async (_url: URL, _init?: RequestInit) => image('image/jpeg; charset=binary'));
    vi.stubGlobal('fetch', fetchMock);
    const response = await GET(request(COVER));
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/jpeg');
    expect(response.headers.get('cache-control')).toContain('s-maxage=86400');
    expect(fetchMock.mock.calls[0][1]?.redirect).toBe('error');
    expect((await GET(request('https://cdn-images.dzcdn.net/images/cover/x/600x600.jpg'))).status).toBe(200);
  });

  it('refuses other hosts, schemes and ports without fetching', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    for (const url of ['http://is1-ssl.mzstatic.com/a.jpg', 'https://mzstatic.com.evil.test/a.jpg', 'https://evilmzstatic.com/a.jpg', 'https://is1-ssl.mzstatic.com:8443/a.jpg', 'http://169.254.169.254/latest']) {
      expect((await GET(request(url))).status, url).toBe(403);
    }
    expect((await GET(request('not a url'))).status).toBe(400);
    expect((await GET(request())).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects non-raster, oversized and failed responses without caching them', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const upstream = [
      async () => image('image/svg+xml'),
      async () => image('text/html'),
      async () => image('image/png', { 'content-length': String(50 * 1024 * 1024) }),
      async () => new Response('', { status: 404 }),
      async () => { throw new TypeError('redirect'); },
    ];
    for (const answer of upstream) {
      vi.stubGlobal('fetch', vi.fn(answer));
      const response = await GET(request(COVER));
      expect(response.status).toBe(502);
      expect(response.headers.get('cache-control')).toBe('no-store');
    }
  });
});
