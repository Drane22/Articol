import { NextResponse } from 'next/server';
import { getLenses } from '@/lib/db';
import { catalogErrorResponse, CATALOG_CACHE_HEADERS } from '@/lib/catalogApi';

/** The visible Explore lenses with member counts and preview covers. */
export async function GET() {
  try {
    return NextResponse.json({ lenses: await getLenses() }, { headers: CATALOG_CACHE_HEADERS });
  } catch (error) {
    return catalogErrorResponse('/api/lenses', error);
  }
}
