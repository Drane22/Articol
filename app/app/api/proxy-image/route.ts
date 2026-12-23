import { NextRequest, NextResponse } from 'next/server';

/** Covers come from Apple's and Deezer's image CDNs only. */
function isCoverHost(host: string): boolean {
  return host === 'mzstatic.com' || host.endsWith('.mzstatic.com')
    || host === 'cdn-images.dzcdn.net' || host === 'e-cdns-images.dzcdn.net';
}

// Raster types only: an SVG served from this origin could run scripts.
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif']);
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const TIMEOUT_MS = 10_000;

function failure(error: string, status: number): NextResponse {
  return NextResponse.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } });
}

export async function GET(request: NextRequest) {
  const imageUrl = request.nextUrl.searchParams.get('url');
  if (!imageUrl) return failure('Missing image URL', 400);

  let url: URL;
  try {
    url = new URL(imageUrl);
  } catch {
    return failure('Invalid image URL', 400);
  }
  if (url.protocol !== 'https:' || url.port || !isCoverHost(url.hostname)) return failure('Host not allowed', 403);

  try {
    const response = await fetch(url, {
      headers: { Accept: 'image/avif,image/webp,image/jpeg,image/png' },
      // A redirect could leave the allowed hosts; the CDNs never need one.
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) return failure(`Image host answered HTTP ${response.status}`, 502);

    const contentType = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!IMAGE_TYPES.has(contentType)) return failure('Not an image', 502);
    if (Number(response.headers.get('content-length')) > MAX_IMAGE_BYTES) return failure('Image too large', 502);
    const body = await response.arrayBuffer();
    if (body.byteLength > MAX_IMAGE_BYTES) return failure('Image too large', 502);

    return new NextResponse(body, {
      headers: {
        'Content-Type': contentType,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800',
      },
    });
  } catch (error) {
    console.warn(`Image proxy failed for ${url.hostname}:`, error);
    return failure('Image could not be fetched', 502);
  }
}
