'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Bookmark, Disc, Download, Search, Trash2, Upload } from 'lucide-react';
import { AlbumCard } from '@/components/AlbumCard';
import { rememberBrowse } from '@/lib/browseReturn';
import { arrangeSavedAlbums, clearSavedAlbums, exportSavedAlbums, importSavedAlbums, useSavedAlbums, type SavedSort } from '@/lib/savedAlbums';

const SORTS: Array<{ value: SavedSort; label: string }> = [
  { value: 'recent', label: 'Recently saved' },
  { value: 'title', label: 'Title' },
  { value: 'artist', label: 'Artist' },
  { value: 'year', label: 'Release year' },
];

const toolButton = 'inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-[var(--border-color)] px-3 text-xs font-mono text-[var(--text-primary)] transition-colors hover:bg-[var(--accent-soft)]';

export default function SavedPage() {
  const savedAlbums = useSavedAlbums();
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SavedSort>('recent');
  const [message, setMessage] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const shown = useMemo(() => arrangeSavedAlbums(savedAlbums, query, sort), [savedAlbums, query, sort]);

  useEffect(() => rememberBrowse('/saved'), []);

  const handleExport = () => {
    const url = URL.createObjectURL(new Blob([exportSavedAlbums(savedAlbums)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'articol-saved-covers.json';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  };

  const handleImport = async (file: File | undefined) => {
    if (!file) return;
    let added: number | null = null;
    try {
      added = importSavedAlbums(await file.text());
    } catch {
      // Unreadable file: reported below.
    }
    setMessage(added === null
      ? 'That file has no saved covers Articol can read.'
      : added === 0 ? 'Every cover in that file is already saved.' : `${added} ${added === 1 ? 'cover' : 'covers'} imported.`);
  };

  const handleClearAll = () => {
    if (confirm('Clear all saved album covers?')) {
      clearSavedAlbums();
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[var(--border-color)] pb-6">
        <div className="space-y-2">
          <div className="flex items-center space-x-2 text-xs font-mono uppercase theme-success">
            <Bookmark className="w-4 h-4" />
            <span>Local Collections</span>
          </div>
          <h1 className="text-3xl sm:text-5xl font-serif font-normal text-[var(--text-primary)]">
            Saved Cover References
          </h1>
          <p className="text-sm text-[var(--text-muted)]">
            Kept in this browser only. Export the list to back it up or move it to another device.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" aria-label="Saved covers file" onChange={(event) => {
            void handleImport(event.target.files?.[0]);
            // Let the same file be chosen again.
            event.target.value = '';
          }} />
          <button type="button" onClick={() => fileRef.current?.click()} className={toolButton}>
            <Upload className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Import</span>
          </button>
          {savedAlbums.length > 0 && (
            <>
              <button type="button" onClick={handleExport} className={toolButton}>
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Export</span>
              </button>
              <button type="button" onClick={handleClearAll} className="inline-flex min-h-11 items-center gap-1.5 text-xs font-mono theme-danger-soft border px-3 rounded-lg transition-colors">
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Clear all</span>
              </button>
            </>
          )}
        </div>
      </div>

      <p role="status" className={message ? 'text-sm text-[var(--text-muted)]' : 'sr-only'}>{message}</p>

      {/* Content */}
      {savedAlbums.length === 0 ? (
        <div className="text-center py-24 space-y-4 border border-dashed border-[var(--border-color)] rounded-xl">
          <Disc className="w-12 h-12 text-[var(--text-muted)] mx-auto opacity-40" />
          <h2 className="text-lg font-serif text-[var(--text-primary)]">No saved covers yet</h2>
          <p className="text-xs text-[var(--text-muted)] max-w-sm mx-auto">
            Click the bookmark icon on any album card while searching or exploring to build your personal reference archive.
          </p>
          <Link
            href="/"
            className="inline-flex items-center space-x-1.5 text-xs font-mono border border-[var(--border-color)] px-4 py-2 rounded-lg hover:bg-[var(--accent-soft)] transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Explore records</span>
          </Link>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex min-h-11 min-w-0 flex-1 basis-56 items-center gap-2 rounded-lg border border-[var(--border-color)] bg-[var(--bg-card)] px-3 focus-within:border-[var(--text-primary)] sm:max-w-sm">
              <Search className="h-4 w-4 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Filter by title or artist"
                aria-label="Filter saved covers"
                className="min-w-0 flex-1 bg-transparent text-base sm:text-sm outline-none placeholder:text-[var(--text-muted)]"
              />
            </label>
            <label className="flex items-center gap-2 text-xs font-mono text-[var(--text-muted)]">
              Sort
              <select value={sort} onChange={(event) => setSort(event.target.value as SavedSort)} className="min-h-11 cursor-pointer rounded-lg border border-[var(--border-color)] bg-[var(--bg-card)] px-3 font-sans text-xs text-[var(--text-primary)]">
                {SORTS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </label>
            <span className="ml-auto text-xs font-mono text-[var(--text-muted)]" role="status">
              {query.trim() ? `${shown.length} of ${savedAlbums.length}` : `${savedAlbums.length} saved`}
            </span>
          </div>
          {shown.length ? (
            <div className="recommendation-grid">
              {shown.map((album) => <AlbumCard key={album.itunesCollectionId} album={album} />)}
            </div>
          ) : (
            <p className="py-16 text-center text-sm text-[var(--text-muted)]">No saved cover matches “{query.trim()}”.</p>
          )}
        </>
      )}

    </div>
  );
}
