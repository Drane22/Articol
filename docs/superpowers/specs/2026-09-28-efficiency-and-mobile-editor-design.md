# Articol efficiency and mobile poster editor

Direction approved by the user's “continue” after the source review.

## Scope and decisions

Implement the focused optimization approach: read-only browsing, bounded display
responses, responsive artwork, and one coherent mobile editor. A CSS-only patch
would leave the request costs in place. Replacing the ranking pipeline or moving
every curated score into SQL would increase regression risk and is deferred.

### Discovery and database

- Remove writes and image analysis from discovery GETs. Catalog population and
  explicit indexing remain responsible for enrichment. Color filters show only
  already verified artwork, without claiming synthetic palettes are evidence.
- Retain server-side vector validation used by curated/color filters. Cache the
  catalog for five minutes, retaining invalidation on actual catalog writes.
- Return at most 48 covers by default, capped at 96, with offset and nextOffset.
  Strip embeddings, hashes and internal diagnostics from browser responses.
  Explore gets a Load more action, cancellation, explicit retry and empty states.
- Allow short shared/browser caching for discovery. Keep the featured sample
  bounded at six and cacheable for a short interval.
- Fetch cached recommendation albums with an explicit projection excluding the
  vector; preserve features needed for explanations. Ranking candidate reads
  keep their current contract and scoring behavior.
- Require INDEXING_SECRET for forced recommendation rebuilds. The population
  script already supplies that header. Forced rebuild responses must not enter
  shared HTTP caches.
- Supply read-only usage diagnostics and a manually invoked retention function
  for obsolete similarity versions. Preserve current/rollback versions chosen
  by the operator. Do not execute production SQL or delete stored data here.

### Artwork and poster assets

- Generate responsive Apple artwork URLs for thumbnails, with srcset and sizes,
  keeping the existing proxy/direct fallback and original-resolution export.
- Lazy-load the poster editor and explanation modal on the album page.
- Keep a bounded, session-local cache of completed poster Files keyed by exact
  request URL and filename. Recreate/revoke only the displayed object URL;
  cancellation must prevent stale selections from replacing the current one.
- Preserve the last completed poster during regeneration and on failure.

### Mobile editor

- Header and export footer remain visible outside a single vertical scroller.
- A viewport-relative compact 4:5 preview precedes format/style controls.
- Show all five styles in a two-column grid with no hidden horizontal scroller.
- Put Share and Download in the footer, with Copy link and feedback accessible.
- Preserve desktop side-by-side preview and tools, dialog focus/escape behavior,
  safe-area padding, native sharing, download fallback and error retries.

## Validation

Test discovery through its route: zero writes/analysis, bounded pages, stripped
vectors, stable traversal, invalid pagination, featured limits and honest color
filtering. Verify cached recommendations retain explanations without embeddings,
and unauthorized rebuilds cannot reach calculation. Test asset cache reuse and
eviction, responsive URL fallbacks, then run the existing regression suite,
TypeScript and production build. Inspect the editor at mobile and desktop sizes
if a browser is available. Keep pre-existing user changes intact.

## Practical limits

No claim of measured Supabase savings without account metrics. Cold discovery
still reads the bounded catalog to preserve the current JS scoring contract;
SQL-side curated scoring/projection is a later change. The local catalog cache
does not span server instances. Retention SQL requires operator-selected
versions and explicit execution. Real iOS share-sheet behavior requires a device.

## Verification outcome

- Existing plus new regression suite: 26 files, 154 tests passed.
- Final focused regression run: 6 files, 11 tests passed, including the added
  projection check preserving palette explanations without vector reads.
- TypeScript and Next.js production build passed.
- Browser inventory was empty, so mobile scrolling and native sharing have not
  been visually/device verified. Production database SQL was not executed.
