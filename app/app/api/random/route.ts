import { NextResponse } from 'next/server';
import { getRandomAlbumId } from '@/lib/db';
import { catalogErrorResponse } from '@/lib/catalogApi';

export const dynamic = 'force-dynamic';

/** One random catalog album id, for "Surprise me". Never cached. */
export async function GET() {
  try {
    const id = await getRandomAlbumId();
    if (id === null) return NextResponse.json({ error: 'The catalog is empty.' }, { status: 404 });
    return NextResponse.json({ id }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return catalogErrorResponse('/api/random', error);
  }
}
