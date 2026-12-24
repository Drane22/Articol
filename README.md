# Articol — Visual Album-Search and Discovery Platform

> **Find records by the way they look.**  
> *Search an album, study its artwork, and discover records with a similar visual language.*

Articol is a visual album discovery platform that treats album artwork as a first-class aesthetic object. Rather than relying solely on artist genre tags or textual metadata, Articol analyzes composition, color palettes, spatial layouts, illustration styles, textures, and visual complexity to surface records that share an artistic sensibility.

The catalog is fixed: an offline pipeline selects well-known albums (about 10% OPM), analyzes every cover, precomputes recommendations and lenses, and loads the result into Neon Postgres. The site only reads it. Albums outside the catalog are found through Deezer and matched against it on request, without being stored.

---

## Features

### 🎨 Multimodal Visual Similarity Engine
- **CLIP cover similarity**: Each cover gets a 512-dimension OpenCLIP `ViT-B-32` (`laion2b_s34b_b79k`) embedding, computed locally by the pipeline and calibrated against the catalog's own similarity range.
- **CIELAB Color Palette Math**: Extracts up to 10 dominant colors per artwork and compares palettes with CIEDE2000 perceptual color difference.
- **Spatial Layout & Composition**: Evaluates subject centroid (X/Y coordinates), symmetry, negative space, and foreground/background ratios.
- **Typography & Complexity**: Measures typographic coverage, edge density, image entropy, and analog grain.

### 🎚️ 3 User-Selectable Ranking Modes
- **Art Style**: Visual resemblance only. Palette (0.40), CLIP (0.20), visual descriptor (0.12), medium (0.12), layout (0.08), and typography (0.08).
- **Balanced**: Visual resemblance with musical context, under a lower visual weighting.
- **Music Relation**: Artist, genre, and release-era evidence, with artwork shown for context.
- **MMR Reranking**: Maximum Marginal Relevance (λ = 0.82, 0.80, and 0.85 by mode) keeps near-identical covers and reissues out of the same list.

Recommendations are precomputed for every catalog album, 18 per mode.

### 🖼️ Generative Palette Art & Share Studio
- **Poster designs**: The album cover edge to edge, or one of ten scenes drawn from its colors:
  - **Succulent Bloom**: A garden of rosettes, one of them in full bloom.
  - **Color Pressing**: A splattered record with light across its grooves.
  - **Record Atlas**: A ringed planet adrift in a nebula.
  - **Golden Hour**: Dunes to the horizon under a low sun.
  - **Wave Scales**: A woodblock sea below a snow-capped peak.
  - **Ink Marble**: Inks dropped on water and pulled by the current.
  - **Cover Pulse**: Ridgelines at night with the moon behind them.
  - **Halftone Moon**: A cratered moon and its halos, printed in dots.
  - **Modern Tiles**: A wall of mid-century printed tiles.
  - **Chord Loom**: The album woven as a tartan, falling in folds.
- **Four sizes to keep**: Post (1080 × 1350), phone wallpaper or story (1080 × 1920), print (2400 × 3000, 8 × 10 inches at 300 dpi) and desktop wallpaper (2560 × 1440). Each scene recomposes itself for the shape.
- **Your own words**: Change the title, or take the title, the artist and year, or the articol mark off. With all three off, the art moves to the middle.
- **Social link preview** (1200 × 630): The cover beside its title.
- **How it works**: `src/lib/posterScenes.ts` draws the scenes as SVG, `src/lib/posterLayout.ts` fits the type, and `src/lib/poster.tsx` rasterises them with `sharp`; `next/og` sets only the text. The CDN keeps each finished poster for a week.

### 🌐 Catalog Search & Explore
- **Search**: Typo-tolerant search over the catalog (trigram matching), by artist, title, or both, joined by albums and EPs from Deezer that the catalog lacks, without karaoke, tributes and cover versions of another result. Their pages analyze the cover and rank catalog matches on request (without CLIP) and are not indexed by search engines. Store links follow the selected country storefront (`PH` default).
- **Curated Visual Lenses**: 15 lenses scored offline by CLIP, such as *Quiet Minimalism*, *Analog Grain*, *Stage & Spotlight*, *Open Landscapes*, and *Flora & Fauna*. Each card previews its first covers and member count.
- **Explore Filters**: A lens combines with the color spectrum slider, a genre family (including OPM), a tone (warm, cool, dark, light) and a decade. The selection lives in the URL (`/explore?lens=analog-grain&decade=1970`), so it can be shared. Home searches do too (`/?q=radiohead`).
- **Surprise Me**: Opens a random album from the catalog.
- **Saved References**: Saved albums live in `localStorage`, with search, sorting, and JSON export and import. The home page also lists the albums last viewed in the browser.
- **Palette Copy**: An album's palette copies as HEX, CSS custom properties, or JSON.
- **Keyboard**: `/` opens search from any page; the arrow keys and Enter pick a result.

---

## Tech Stack

| Layer | Technologies |
|---|---|
| **Framework** | Next.js 15+ (App Router, TypeScript) |
| **Styling** | Tailwind CSS v4 + Vanilla CSS Custom Properties |
| **Database** | Neon Postgres with `pgvector` and `pg_trgm`, read through `@neondatabase/serverless` |
| **Catalog Pipeline** | Node.js stages with a SQLite work store, `sharp`, and OpenCLIP (Python, CPU) |
| **Sources** | Deezer, MusicBrainz, ListenBrainz, and iTunes (offline only) |
| **Icons & UI** | `lucide-react`, Focus/Scroll management |
| **Testing** | `vitest`, with PGlite for database tests |

---

## Repository Structure

```text
Articol/
├── app/
│   ├── app/                    # Next.js App Router (pages, layouts, API routes)
│   │   ├── album/[id]/         # Album detail page & dynamic share routes
│   │   ├── api/                # Album, similar, discover, lenses, search & proxy APIs
│   │   ├── explore/            # Explore lenses, color and decade filters
│   │   └── saved/              # Saved records archive
│   ├── pipeline/               # Offline catalog pipeline (see below)
│   │   ├── stages/             # discover → … → rank, and load
│   │   ├── clip/embed.py       # Local OpenCLIP encoder
│   │   └── lenses.json         # Curated lens prompts and conditions
│   ├── public/                 # Static assets & icons
│   ├── scripts/
│   │   └── cleanup-artwork.mjs # Local cache cleanup utility
│   ├── src/
│   │   ├── components/         # React UI components & dialogs
│   │   ├── lib/                # Catalog reads (db.ts), visual engine, palette math
│   │   └── styles/             # Global stylesheets & design tokens
│   └── tests/                  # Vitest unit & integration test suite
├── docs/superpowers/specs/     # Design specs
├── .gitignore
└── README.md
```

The Supabase files (`app/db/`, `scripts/populate-catalog.mjs`, `scripts/index_catalog.py`) belong to the previous catalog and are removed after the switch to Neon.

---

## Getting Started

### Prerequisites
- Node.js 22.13+ (the pipeline uses the built-in `node:sqlite`)
- npm
- For the pipeline's CLIP stage only: Python 3.12

### 1. Install Dependencies
```bash
cd app
npm install
```

### 2. Configure Environment Variables
Create `.env.local` inside the `app` directory by copying the example:

```bash
cp .env.example .env.local
```

*(On Windows PowerShell: `Copy-Item .env.example .env.local`)*

Set the catalog connection in `app/.env.local`:
```env
# Read-only role the site uses (also set this one in Vercel)
CATALOG_DATABASE_URL=postgresql://articol_reader:<password>@<host>/neondb?sslmode=require

# Pipeline loader only: owner role. Never deploy it.
NEON_OWNER_DATABASE_URL=postgresql://neondb_owner:<password>@<host>/neondb?sslmode=verify-full
NEON_READER_ROLE=articol_reader
```

For local work without Neon, `CATALOG_DATABASE_URL=pglite:<dir>` serves a PGlite copy made by `--stages=load --db=pglite` (development only).

### 3. Run the Development Server
```bash
npm run dev
```
Open [http://localhost:3000](http://localhost:3000) in your browser.

### 4. Run Tests
```bash
npm test           # Vitest
npm run typecheck  # TypeScript
npm run lint       # oxlint
```

---

## Catalog Pipeline & Neon

The catalog is built offline by `app/pipeline/run.mjs`. Every stage checkpoints into `pipeline/.work/run-<target>/catalog.sqlite`, so rerunning the same command resumes where it stopped.

| Stage | What it does |
|---|---|
| `discover` | Finds well-known artists: seeds from Deezer charts and genres and ListenBrainz top artists, then Deezer's related-artist graph; OPM artists from MusicBrainz (country `PH`), Deezer OPM playlists, and every MusicBrainz artist of the Philippines that links to a Deezer page |
| `enrich` | Confirms artist identity and nationality on MusicBrainz, and collects ListenBrainz album popularity with original release dates |
| `popularity` | Keeps studio albums, collapses deluxe and remaster editions, scores them (French and Belgian Deezer fans are divided by 6), keeps one album per MusicBrainz release, and selects the catalog with a per-artist cap. Each OPM album needs its own evidence (MusicBrainz discography, Philippine barcode, Tagalog title, or a label shared by confirmed OPM artists), because Deezer merges same-named artists; global albums fill any OPM places left empty |
| `resolve` | Matches each album to iTunes by UPC, then by search; the rest stay Deezer-only |
| `artwork` | Downloads 600×600 covers (iTunes first, Deezer as fallback) |
| `features` | Extracts palettes, visual features, and color families |
| `clip` | Encodes covers and lens prompts with OpenCLIP (needs the Python venv) |
| `lenses` | Scores lens membership from `lenses.json` |
| `rank` | Precomputes 18 recommendations per mode for every album |
| `report` | Writes `report.json` and HTML contact sheets for review |
| `load` | Loads the catalog into Postgres; runs only when named |

```bash
cd app
node pipeline/run.mjs --target=300                          # dry run
node pipeline/run.mjs --target=15000                        # full catalog (about 12–14 hours)
node pipeline/run.mjs --target=15000 --stages=load --db=pglite   # local load rehearsal
node pipeline/run.mjs --target=15000 --stages=load          # load into Neon
```

**CLIP setup** (once): `python -m venv pipeline/.venv`, then install `torch` from the CPU wheel index plus `open_clip_torch`, `pillow`, and `numpy` into that venv.

**Loading.** The loader builds a `catalog_next` schema, then swaps it in as `catalog` in one transaction and grants read access to `articol_reader`. A failed load leaves the live catalog untouched. The schema holds `albums`, `lenses`, `album_lenses`, `album_recommendations`, and `catalog_info`. The 15,000-album catalog is about 125 MB, within Neon's free tier.

Because the catalog only changes on a reload, API responses are cached by the CDN for a day. Redeploy (or purge the cache) after a reload.

---

## API Reference

| Endpoint | Method | Description |
|---|---|---|
| `/api/search` | `GET` | Catalog and Deezer search (`?q={query}&scope=all\|title\|artist&limit={limit}`) |
| `/api/albums/{id}` | `GET` | One catalog album (`?country={storefront}`); 404 outside the catalog |
| `/api/albums/{id}/similar` | `GET` | Precomputed recommendations in all three modes (`?mode=art_style\|balanced\|music_relation&limit={≤18}`) |
| `/api/discover` | `GET` | Explore page (`?lens=&color=&genre=&filter=&decade=&limit=&offset=`), or `?featured=true` for six random popular covers |
| `/api/lenses` | `GET` | Visible lenses with member counts and preview covers |
| `/api/random` | `GET` | The id of one random catalog album (never cached) |
| `/api/proxy-image` | `GET` | Image proxy for CORS-safe canvas work (Apple and Deezer CDNs) |
| `/album/{id}/share-image` | `GET` | Poster (JPEG) with the cover, or a scene with `?variant=palette&style=`. `?size=` takes `post` (default), `story`, `print`, `desktop` or `thumb`; `?heading=` replaces the title; `?hide=` takes any of `title,artist,brand` |
| `/album/{id}/opengraph-image` | `GET` | Link preview card (1200x630 JPEG) |
| `/sitemap.xml`, `/robots.txt` | `GET` | Every album page for search engines, rebuilt daily |

Album ids are iTunes collection ids, or negative Deezer ids for albums iTunes does not carry.

---

## License

MIT License.
