# Hyu Multiverse v2 — Discord Authentic + Motion Studio Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Transform Hyu Multiverse from a 1.71 MB single-file neon-glass monolith (26,526 DOM nodes) into an authentic 4-zone Discord Desktop web app with modular static architecture (`css/`, `js/`, `data/`), 20x lighter chunked 60fps rendering, and a toggleable 60fps Motion & FX Studio (scroll parallax visuals, Snow/Sakura/Fireflies/Rain GPU Canvas, click spark ripples, cursor spotlight borders, 3D micro-tilt, FPS guard).

**Architecture:** Zero-build modular static architecture deployed directly to GitHub Pages (`index.html` ~42 KB, `css/base.css`, `css/discord-v2.css`, `css/motion-fx.css`, `js/app.js`, `js/fx-engine.js`, `data/default-repos.json`). All existing Firebase RTDB, Firebase Auth, YouTube Data API v3 permanent key, Discord Popout, 5-tab Full In-Site Channel Page, Per-Repo Favorites, and Bulk Delete capabilities stay 100% backward-compatible.

**Tech Stack:** Vanilla HTML5, CSS3 Custom Properties (`[data-theme="onyx"|"ash"|"midnight"]`), Vanilla JS (ES2022), HTML5 2D Canvas (`requestAnimationFrame` + object pooling), `IntersectionObserver`, Firebase v9 compat SDK, YouTube Data API v3.

**Spec:** `docs/superpowers/specs/2026-12-18-discord-v2-redesign-draft.md`

## Global Constraints
- 100% static GitHub Pages deployment on `https://hyuquang.github.io/truyen/` (no build step required, works via `git push main`).
- Preserve ALL 5 built-in datasets (`manhua_review`, `manhua_short`, `ggggg`, `gggg_short`, `truyen_tranh`) intact in `data/default-repos.json`.
- Zero regressions across all 10 existing E2E checks in `test_e2e.py` (IDs, function names, favorites, bulk delete, video modal comments, permanent API key, Discord popout, 5-tab channel page, infinite scroll, hide-saved-button, rail search).
- Eliminate neon AI-slop styling: replace heavy gradients/glows/per-card blurs with matte Discord elevation tokens and crisp inline SVG icons.
- Respect `prefers-reduced-motion` and auto-pause FX Canvas on `document.hidden === true`.

## Review Focus
1. **Offline/Cold-start Fallback Hydration:** Clearing `localStorage` with Firebase offline must still load all 5 built-in datasets from `data/default-repos.json` cleanly before interactive use.
2. **Large-Repo Chunked Render (`1,241–1,633` videos):** Initial render must mount `<= 40` cards (`< 2,500` total DOM nodes), then seamlessly append batches of 40 on scroll without breaking Favorites view, Bulk Delete checkboxes, or List view.
3. **4-Zone Responsive Collapse (`1440px`, `1100px`, `390px`):** Server Rail (`72px`) + Channel Sidebar (`240px`) + Topbar (`48px`) + Stage + Right Member Rail (`248px`) must never overlap or trigger horizontal overflow (`scrollWidth <= innerWidth`).
4. **Canvas FX Pointer Safety & Zero DOM Leaks:** `#hyuFxCanvas` must strictly use `pointer-events: none` so every click/hover reaches underlying controls; click burst particles must reuse a fixed object pool.
5. **Search Debounce + Instant Filter Sync:** Debounced typing in Topbar or Control Hub search must sync both inputs and filter accent-insensitively without losing focus or lagging on 1,600+ items.

---

### Task 1: Modular Extraction & Performance Foundation (`data/`, `css/`, `js/`)
**Files:**
- Create: `data/default-repos.json`
- Create: `css/base.css`
- Create: `js/app.js`
- Modify: `index.html`

- [ ] **Step 1:** Extract the 5 embedded `defaultStore` arrays verbatim into `data/default-repos.json` and verify exact record counts match (`manhua_review`, `manhua_short`, `ggggg`, `gggg_short`, `truyen_tranh`).
- [ ] **Step 2:** Extract inline CSS into `css/base.css` and inline JS into `js/app.js`; replace inline blocks in `index.html` with `<link rel="stylesheet">` and `<script defer/sync>`.
- [ ] **Step 3:** Implement lazy-loading `ensureDefaultReposLoaded()` in `js/app.js` (fetches `./data/default-repos.json` once on cold start, re-renders badges/repo/channel rail once resolved).
- [ ] **Step 4:** Upgrade `renderCurrentRepo()` in `js/app.js` to **Chunked Progressive Rendering** (`REPO_RENDER_BATCH = 40`, `DocumentFragment`, `#repoInfiniteSentinel` + `IntersectionObserver`) + **120ms Debounced Search** + **Pre-indexed accent-free `_normSearch` cache**.
- [ ] **Step 5:** Run `test_e2e.py` (all 10 checks) and Chrome DOM benchmark — verify `index.html < 60 KB`, `totalDomNodesInRepo < 3,000` (down from `26,526`!), and 10/10 checks green.

### Task 2: Authentic 4-Zone Discord Desktop Redesign (`css/discord-v2.css` + HTML Shell + SVG Icons)
**Files:**
- Create: `css/discord-v2.css`
- Modify: `index.html`
- Modify: `js/app.js`

- [ ] **Step 1:** Upgrade `index.html` layout shell into the 4-zone Discord Desktop structure:
  - Far-left **Server Guild Rail** (`#dcGuildRail`, `72px` wide, circular/squircle 48px icons with animated left white pill indicator: Home `H▶`, Video Repos, Comics, Favorites, Live Feed, Quick Sync, `+` Add Repo).
  - Inner **Channel/Repo Sidebar** (`#mainSidebar`, `240px` wide) with collapsible groups + compact **Discord User Panel Dock** (`52px` bottom dock with avatar, `KEY ✓` status, quick sync/FX/cloud SVG icon buttons).
  - Fixed **Discord Topbar** (`#dcTopbar`, `48px` height) with `# active-repo-name`, divider, live stats summary, quick search input, Sync button, **✨ FX Studio** button, and **👥 Member Rail** toggle.
  - Matte **Main Stage** + **Right Discord Member Rail** (`248px`) with subtle colored Nameplates on LIVE & Top-3 channels.
- [ ] **Step 2:** Author `css/discord-v2.css` implementing 3 authentic matte Discord themes (`[data-theme="onyx"]`, `[data-theme="ash"]`, `[data-theme="midnight"]`), zero AI neon glow shadows, crisp `1px` hairlines, flat Blurple `#5865F2` / Green `#23A55A` / Red `#DA373C` tokens, and refined Popout / Modal / Card geometry.
- [ ] **Step 3:** Replace noisy sidebar/topbar/hero emoji clutter with crisp unified monochrome inline SVG icons (`DC_ICONS` helper in `js/app.js`) while keeping user-selected custom repo icons clean.
- [ ] **Step 4:** Run `test_e2e.py` and visually inspect desktop (`1440x950`) screenshots (`verify_home.png`, `verify_fav_live_cloud.png`, `verify_discord_popout_card.png`, `verify_full_channel_on_web.png`, `verify_video_modal_comments.png`).

### Task 3: Scroll-Driven Parallax Artwork, Ambient Backdrop & Motion CSS (`css/motion-fx.css`)
**Files:**
- Create: `css/motion-fx.css`
- Modify: `index.html`
- Modify: `js/app.js`

- [ ] **Step 1:** Add `#scrollProgressRibbon` (`2px` top Blurple progress bar), `#ambientVisualBackdrop` (subtle GPU-composited scroll-linked ambient artwork layer crossfading smoothly to visible spotlight/repo artwork), and multi-depth **Parallax Showcase Hero** on Home & Channel Cover Banners (`data-parallax-speed`).
- [ ] **Step 2:** Add **Staggered Spring Card Entrance** (`IntersectionObserver` toggling `.fx-revealed` with GPU `transform`/`opacity` `cubic-bezier(0.22, 1, 0.36, 1)`) and **Cursor Spotlight Border** (`--mx`, `--my`) + **Micro 3D Tilt (`±2.5°`)** on Home Portal & Spotlight cards.
- [ ] **Step 3:** Remove any residual per-card `backdrop-filter: blur()` from scrollable grids and enforce `contain: layout style paint`.

### Task 4: 60fps GPU Canvas FX Engine & Interactive FX Studio (`js/fx-engine.js`)
**Files:**
- Create: `js/fx-engine.js`
- Modify: `index.html`

- [ ] **Step 1:** Add `<canvas id="hyuFxCanvas" aria-hidden="true"></canvas>` (`position: fixed; inset: 0; pointer-events: none; z-index: 45;`) and `#fxStudioPopout` interactive floating control panel anchored to the Topbar `✨` button.
- [ ] **Step 2:** Implement `HyuFxEngine` in `js/fx-engine.js`:
  - **4 Atmospheric Particle Presets + Off:** `snow` (default — 3-layer bokeh snowflakes with sine drift & mouse breeze), `sakura` (3D-tumbling cherry blossom petals), `starlight` (floating warm/blurple embers & fireflies), `rain` (crisp diagonal night rain + bottom splash), `off`.
  - **Object-Pooled Click Ripple + Micro-Spark Burst** (zero DOM allocations, crisp ring + 8 micro-sparks on every click).
  - **Optional Cursor Stardust Trail** + **Scroll Parallax / Ambient Artwork Sync** + **Cursor Spotlight & Micro-Tilt Controller**.
  - **Smart Lifecycle & FPS Guard:** Pauses automatically when `document.hidden === true`, respects `prefers-reduced-motion`, monitors rolling FPS and steps density down automatically if FPS drops below 40 for 2s.
  - **Interactive FX Studio Popout:** Switch Discord Theme (`Onyx / Ash / Midnight`), Particle Mode (`Snow / Sakura / Starlight / Rain / Off`), Density (`Low / Medium / High`), and individual toggles (`Scroll Parallax`, `Click Sparks`, `Spotlight Hover`, `Cursor Trail`, `FPS Guard`) — all persisted in `localStorage['hyu_fx_prefs_v2']`.

### Task 5: Comprehensive Verification, Before/After Benchmark, Visual Audit & GitHub Pages Deploy
**Files:**
- Modify: `/home/huyquang/.gemini/antigravity/brain/2d63e56b-ca5c-4f3f-a42c-1da081ad256a/scratch/test_e2e.py`

- [ ] **Step 1:** Add **CHECK 11** (Discord v2 4-zone geometry, Theme switch Onyx/Ash/Midnight, FX Studio popout & Canvas particle/click engine, zero horizontal overflow) and **CHECK 12** (Chunked 40-card render `< 3,000` DOM nodes + scroll auto-append + benchmark comparison) to `test_e2e.py`.
- [ ] **Step 2:** Run full 12-check E2E suite (plus mobile `390x844` layout check) and visually inspect all key screenshots (`verify_v2_home.png`, `verify_v2_repo_fx.png`, `verify_v2_discord_popout.png`, `verify_v2_full_channel.png`, `verify_v2_video_modal.png`, `verify_v2_mobile.png`). Fix any visual flaw immediately.
- [ ] **Step 3:** Commit all new modular files (`index.html`, `css/`, `js/`, `data/`, `docs/`) and push to `https://github.com/HyuQuang/truyen.git` (`main`).
- [ ] **Step 4:** Verify HTTP 200 live on GitHub Pages for `index.html`, `css/base.css`, `css/discord-v2.css`, `css/motion-fx.css`, `js/app.js`, `js/fx-engine.js`, and `data/default-repos.json`.
