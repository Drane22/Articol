'use client';

import { useEffect } from 'react';
import Link from 'next/link';

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error('Page error:', error);
  }, [error]);

  return (
    <div className="mx-auto max-w-xl px-4 py-24 text-center space-y-5" role="alert">
      <h1 className="text-3xl font-serif text-[var(--text-primary)]">The needle skipped</h1>
      <p className="text-sm text-[var(--text-muted)]">Something went wrong on this page. Your saved covers are not affected.</p>
      <div className="flex flex-wrap justify-center gap-3">
        <button type="button" onClick={reset} className="premium-button premium-button--primary">Try again</button>
        <Link href="/" className="premium-button premium-button--secondary">Go home</Link>
      </div>
    </div>
  );
}
