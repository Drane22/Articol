'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { LoaderCircle, Shuffle } from 'lucide-react';

/** Opens a random album from the catalog. */
export function SurpriseButton({ className = '' }: { className?: string }) {
  const router = useRouter();
  const [state, setState] = useState<'idle' | 'loading' | 'failed'>('idle');
  const controllerRef = useRef<AbortController | null>(null);
  useEffect(() => () => controllerRef.current?.abort(), []);

  const open = async () => {
    if (state === 'loading') return;
    const controller = new AbortController();
    controllerRef.current = controller;
    setState('loading');
    try {
      const response = await fetch('/api/random', { signal: controller.signal, cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const { id } = await response.json();
      router.push(`/album/${id}`);
    } catch (error) {
      if (controller.signal.aborted) return;
      console.error('Random album error:', error);
      setState('failed');
    }
  };

  return (
    <button type="button" onClick={() => void open()} disabled={state === 'loading'} className={`premium-button premium-button--secondary ${className}`.trim()}>
      {state === 'loading'
        ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
        : <Shuffle className="h-4 w-4" aria-hidden="true" />}
      <span aria-live="polite">{state === 'failed' ? 'Try again' : 'Surprise me'}</span>
    </button>
  );
}
