# Articol fixed-catalog rebuild on Neon

Decisions confirmed by the user on 2026-12-16:

- Catalog: **fixed**. About 15,000 albums, built offline once and refreshed by
  rerunning the pipeline. Browsing performs no writes.
- Database: **Neon** (Postgres + pgvector), replacing Supabase.
- Selection: **well-known albums**, ranked by **Deezer** fan counts and
  cross-checked with ListenBrainz listen counts. About **1,500 OPM / Filipino**
  albums (10%); the rest are global. Every source is free and needs no key.
  (Last.fm was dropped: since 2026-12-01 its API keys need a Pro subscription.)
- AI-generated artwork: **no automatic filter**, because none is reliable. The
  popularity ranking keeps the risk low. A hand-edited `excluded_ids.txt`
  removes any cover found later.
- Embeddings: **real CLIP**, computed offline on the user's PC.
- Focus: the **curated lenses on Explore**.

## Why

The current runtime reads a 2,000-row `select('*')` snapshot (about 15 MB of
vectors) to compute lenses and colour filters in JavaScript. It writes album
metadata and similarity caches on page views, and those writes reorder that
snapshot. At 15k albums the lenses would be incomplete, and the free-tier
storage and egress would run out. With a fixed catalog, all of this can be
precomputed.

## 1. Offline pipeline (`app/pipeline/`)

Every stage is resumable and writes to a local staging store
(`pipeline/.work/catalog.sqlite`). Image files are cached in
`pipeline/.work/artwork/`. Nothing touches Neon until the final load step.

| Stage | Tool | What it does |
|---|---|---|
| 1. discover | Node | **Global:** seeds with Deezer `/genre` → `/genre/{id}/artists` and `/chart/0/artists`, plus the ListenBrainz sitewide top 1,000 artists. It then walks Deezer `/artist/{id}/related` breadth-first, keeping the artists with the most fans (`nb_fan`). **OPM:** seeds with MusicBrainz artists whose area is the Philippines (1 request/second) and Deezer searches (`opm`, `pinoy`, `tagalog`, `p-pop`, `manila sound`), then walks related artists, keeping only Filipino artists. Deezer allows about 50 requests per 5 seconds. |
| 1b. enrich | Node | For each candidate artist (35% more than needed), finds the exact MusicBrainz artist through its link to the Deezer artist page. Without that link, it uses a name search, trusted only when the name is unambiguous. **Nationality from MusicBrainz decides OPM vs global**, so same-name acts such as the US band Cinderella are not mislabelled. Then reads ListenBrainz `top-release-groups-for-artist` for album listen counts, **original release dates** and release types. Repeats until the candidate set is stable. |
| 2. popularity | Node | Calls Deezer `/artist/{id}/albums` and `/album/{id}`, which return `fans`, `upc`, `record_type`, release date and genre. Keeps `record_type = album` only. Drops greatest-hits compilations (by title pattern and by ListenBrainz release type). Matches each album to a ListenBrainz release group by title. Score = 0.5·log(Deezer album fans) + 0.25·log(Deezer artist fans) + 0.5·log(LB album listens) + 0.25·log(LB artist listens). Deezer and ListenBrainz weigh equally, which offsets Deezer's French audience skew. Release year = ListenBrainz first-release date, otherwise the earliest of the Deezer and iTunes dates (those are often reissue dates). It picks the top ~13,500 global and ~1,500 OPM albums, with about 10% spare, and caps albums per artist (about 8) so big catalogs don't dominate. |
| 3. resolve | Node | Matches each album to iTunes, exactly by `lookup?upc=<upc>`. If that fails, it searches iTunes by artist and title and fuzzy-matches. It prefers the standard edition and removes deluxe and remaster duplicates. Apple allows about 20 calls per minute, so this runs overnight (≤ ~12 h) with checkpoints. Albums that can't be matched keep Deezer artwork and a Deezer link. |
| 4. artwork | Node | Downloads 600×600 artwork from mzstatic (8 at a time) into the cache. |
| 5. features | Node | Reuses the **existing** TypeScript extractor for palette, colour profile, layout and typography features, so `isReliableVisualAnalysis` and the explanations keep working. It also precomputes `color_families`: which of the 10 Explore slider colours each cover matches, using the existing `matchesColorFilter`. |
| 6. clip | Python (`open_clip`, ViT-B/32) | 512-d image embedding for each cover, plus lens prompt scores (section 3). |
| 7. rank | Node | Takes the top ~300 nearest albums by CLIP for each album (exact, in memory: 15k × 15k is trivial) plus palette-family candidates, then runs the **existing** `rankDistinctRecommendationTiers`. Keeps the top 18 for each mode. |
| 8. load | Node (`pg`) | Builds every table in a fresh `catalog_next` schema (batched `jsonb_to_recordset` inserts, then indexes and `ANALYZE`), checks row counts, then one transaction renames `catalog` → `catalog_previous` and `catalog_next` → `catalog` and grants the reader role. The previous copy is then dropped (`--keep-previous` keeps it). Runs only when named: `--stages=load`, with `--db=pglite` for a local rehearsal. |

Rough runtime: discovery and popularity ~1 h (Deezer); resolve ≤ ~12 h (iTunes limit); CLIP ~1–2 h on CPU; everything
else takes minutes.

**Risk:** the ranking thresholds (`MIN_ART_STYLE_SCORE` and the others) were
tuned for the old descriptor. CLIP cosine values have a different
distribution. Stage 7 prints score histograms so the thresholds can be
recalibrated. `RECOMMENDATION_ALGORITHM_VERSION` is bumped to `articol-v9-clip`.

## 2. Neon schema (fits the 0.5–1 GB free tier)

All tables live in the `catalog` schema; pages query `catalog.*`. The
exact DDL is `schemaSql()` in `pipeline/stages/load.mjs`.

```sql
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE catalog.albums (
  id BIGINT PRIMARY KEY,                  -- iTunes collection id; −Deezer id for Deezer-only albums
  deezer_id BIGINT NOT NULL UNIQUE,
  itunes_artist_id BIGINT, release_group_mbid TEXT, upc TEXT,
  title TEXT NOT NULL, artist_name TEXT NOT NULL,
  search_text TEXT NOT NULL,              -- accent-folded "artist title", trigram-indexed
  genre TEXT, label TEXT,
  release_date TEXT,                      -- original date; may be partial ("1997")
  release_year INT, country TEXT, is_opm BOOLEAN NOT NULL,
  track_count INT, explicitness TEXT, store_url TEXT,
  artwork_url TEXT NOT NULL, artwork_source TEXT NOT NULL,  -- itunes | deezer
  popularity REAL NOT NULL,
  dominant_palette JSONB NOT NULL, visual_features JSONB NOT NULL, perceptual_hash TEXT,
  color_families TEXT[] NOT NULL,         -- precomputed slider matches
  feature_version TEXT NOT NULL,
  descriptor HALFVEC(512) NOT NULL,       -- app descriptor; kept for future runtime ranking
  clip_embedding HALFVEC(512) NOT NULL    -- CLIP; neither vector is read by pages
);
-- indexes: gin(color_families), gin(search_text gin_trgm_ops), release_year, popularity DESC

CREATE TABLE catalog.lenses (id TEXT PRIMARY KEY, title TEXT, position INT, member_count INT, visible BOOLEAN);
CREATE TABLE catalog.album_lenses (
  lens_id TEXT REFERENCES catalog.lenses, album_id BIGINT REFERENCES catalog.albums,
  score REAL NOT NULL, rank INT NOT NULL, PRIMARY KEY (lens_id, album_id)
);  -- indexes: (lens_id, rank), (album_id)

CREATE TABLE catalog.album_recommendations (
  album_id BIGINT PRIMARY KEY REFERENCES catalog.albums,
  art_style JSONB NOT NULL,               -- [{id, s, c, v, vc, m, mc, k}, …] ≤ 18, best first
  balanced JSONB NOT NULL,
  music_relation JSONB NOT NULL,
  algorithm_version TEXT NOT NULL
);

CREATE TABLE catalog.catalog_info (key TEXT PRIMARY KEY, value TEXT NOT NULL);  -- versions, counts, loaded_at
```

Measured on the 2,000-album rehearsal: 16.4 MB in total (albums 9.2 MB, recommendations 6.7 MB, lenses 0.4 MB), so about 125 MB at 15k, and about twice that for a moment during a swap.
There is no ANN index, because pages never run a vector search.

The app connects with a **read-only role** (`GRANT SELECT` only). The
pipeline uses a separate owner connection string that is never deployed.

## 3. Curated lenses

Lens membership is computed offline. For each lens, CLIP scores the cover
against positive and negative text prompts. Score = mean(positive similarity)
− mean(negative similarity), sometimes combined with a palette condition. An
album joins a lens when its score is in that lens's top band and above a
floor. Lenses with fewer than 24 members are hidden.

Proposed set. Lenses that were really colour filters move to the colour
slider, which already covers them.

| Lens | Positive prompts (examples) | Notes |
|---|---|---|
| Quiet Minimalism | minimalist album cover with lots of empty space | + low entropy feature |
| Dreamlike Portraits | soft hazy portrait photograph of a person | |
| Hand-Drawn Worlds | hand-drawn illustration, painted artwork | − photograph |
| Brutalist Type | bold typographic poster, cover made only of large text | |
| Analog Grain | grainy film photograph, 35mm analog photo | |
| Maximalist Collage | dense collage of many images | |
| Geometric Order | abstract geometric shapes and grids | |
| Black & White Photography | black and white photograph | replaces Dark Monochrome |
| Neon Nocturne | neon lights at night, glowing colour in darkness | kept as a mood |
| **Live on Stage** (new) | musician performing on stage, concert photo | |
| **Open Landscapes** (new) | wide landscape, sky, ocean, desert | |
| **Surreal Composites** (new) | surreal dreamlike impossible scene | |
| **Retro Print** (new) | vintage 1970s print design, retro graphic | |
| **Cities & Architecture** (new) | buildings, city streets, architecture | |
| **Flora & Fauna** (new) | flowers, plants, animals | |

These move to the colour slider: Red and Black, Cool Spectrum, Saturated Pop,
Soft Pastels, Sun-Bleached. Archival Grid is dropped, because its description
did not match its rule.

**QA:** stage 6 writes `pipeline/.work/lenses.html`, a contact sheet with the
top 48 and the 48 at the cutoff for each lens. Prompts are tuned by eye
before loading.

### Lens UI changes (Explore)

- The selected lens lives in the URL (`/explore?lens=analog-grain&decade=1970`),
  so it can be shared and reloaded.
- Each card shows its member count and a 4-cover preview (from
  `album_lenses`, cached with the page).
- The rail scrolls the selected card into view. Lenses below the minimum size
  are not rendered.
- Attribute tags that duplicate lenses (Minimal and Monochrome) are removed.
  The remaining tags are precomputed into `color_families`-style arrays, or
  dropped.
- A lens combines with the decade filter and the colour slider, and all
  combinations are resolved in SQL.

## 4. Runtime changes

- `src/lib/db.ts` is rewritten on `@neondatabase/serverless` (the HTTP
  driver, which suits Vercel functions). It always selects listed columns,
  never the embedding.
- **Explore** (`/api/discover`) runs one indexed query per page with
  filters on `album_lenses`, `color_families` and `release_year`. Results are
  ordered by lens score or popularity, and paging is offset-based with a
  total count.
- **Album page** (`/api/albums/[id]`) runs one primary-key read. An ID outside
  the catalog returns 404. The iTunes background refresh and `after()` writes
  are removed.
- **Recommendations** (`/api/albums/[id]/similar`) read one
  `album_recommendations` row, then fetch the ≤ 54 candidate albums by ID.
  Explanations are still generated from features. The `not_indexed` and
  related-fallback paths are removed, because every album is analysed.
- **Search** runs over the catalog only, using a trigram index on
  `search_text`. Live iTunes search is removed. Assumed from the fixed-catalog
  decision; confirm.
- Removed: `/api/albums/[id]/index`, `/api/albums/[id]/related`, runtime
  `featureExtractor` use, `saveAlbumsToDb`, the similarity-cache writes,
  the seed catalog fallback, `populate-catalog.mjs`, `index_catalog.py`, the
  Supabase SQL files, and the unused dependencies (`@xenova/transformers`,
  `colorthief`, `@supabase/supabase-js`).
- Unchanged: saved albums (localStorage), share cards, OG images, poster
  editor, storefront selector (it only changes store links and currency).
- Responses are cached with `s-maxage=86400, stale-while-revalidate`.
  Because the catalog changes only on reload, a reload ends with a deploy or
  a cache purge.

## 5. Testing

- Unit tests for the new db layer, using a mocked Neon `sql` tag: column
  projection, lens, colour and decade query building, and pagination bounds.
- The existing ranking and explanation tests keep running. New fixtures use
  CLIP-scale scores.
- The pipeline is validated on a 300-album dry run, checked for: match
  rate, duplicate editions, lens contact sheets, and score histograms.
- After the load, `usage-diagnostics`-style queries confirm table sizes stay
  under 200 MB.

## Build order

1. Pipeline stages 1–4 (discover → artwork) with a 300-album dry run.
2. Stages 5–7, plus contact-sheet QA and threshold recalibration.
3. Neon schema and load; runtime db layer and route rewrite.
4. Explore lens UI changes.
5. Full 15k run, load, deploy, then remove the Supabase project.

## Open points

- Approve the lens list and prompts (section 3).
- Search limited to the catalog (assumed).
- No API keys are needed. MusicBrainz asks for a descriptive User-Agent
  naming the app; use a generic one ("Articol-Pipeline/1.0"), without
  personal contact details unless the user chooses to add them.
- Deezer's rate limit (about 50 requests per 5 seconds) and its `fans` field
  come from third-party docs. The 300-album dry run checks both.
