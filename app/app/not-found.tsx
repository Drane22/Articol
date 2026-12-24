import type { Metadata } from 'next';
import Link from 'next/link';
import { Disc } from 'lucide-react';

export const metadata: Metadata = { title: 'Not found — articol' };

export default function NotFound() {
  return (
    <div className="mx-auto max-w-xl px-4 py-24 text-center space-y-5">
      <Disc className="mx-auto h-12 w-12 text-[var(--text-muted)] opacity-40" aria-hidden="true" />
      <h1 className="text-3xl font-serif text-[var(--text-primary)]">This sleeve is empty</h1>
      <p className="text-sm text-balance text-[var(--text-muted)]">There is no page here, or the album could not be found.</p>
      <div className="flex flex-wrap justify-center gap-3">
        <Link href="/" className="premium-button premium-button--primary">Search albums</Link>
        <Link href="/explore" className="premium-button premium-button--secondary">Explore covers</Link>
      </div>
    </div>
  );
}
