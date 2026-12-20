# AI Story Scanner, Verification & Aggregated Story Hub Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Integrate Google Gemini 2.5 Flash (supporting both Text+Comments and direct YouTube Video scanning via `file_data` + `video_metadata`) with 2-layer real-story-title verification, a dedicated `📖 Kho Tổng Hợp Truyện` (`story_hub`) repository that groups videos sharing the same story title, Quick Aggregation mode, In-Repo "Gom Truyện" view, and Related Same-Story Videos inside Video Modal.

**Spec:** `docs/superpowers/specs/2026-12-20-ai-video-story-scanner-design.md`

---

### Task 1: Upgrade `js/story-extractor.js` with Clickbait Guard, Canonical Matching Key & AI Result Priority Tier
- **Files:** `js/story-extractor.js`
- Add `normalizeStoryMatchKey(name)` (accent-free lowercase alnum canonical key for accurate cross-repo grouping).
- Add `isPlausibleRealStoryTitle(name, opts)` (rejects long Vietnamese clickbait plot sentences like `"Xuyên không thành ... không ngờ ..."` unless verified by AniList or manually pinned).
- Update `extractStoryFromVideo(...)` to accept `aiResult` as **Tier 1** (right after Manual Override Tier 0, ahead of Description/Comments/Title) and carry `verified`, `confidence`, `evidence`, `scannedVideo`, `matchKey`.

### Task 2: Build `js/ai-story-scanner.js` (`window.HyuAiScanner`)
- **Files:** Create `js/ai-story-scanner.js`
- Private `localStorage` config: `hyu_gemini_api_key_v1`, `hyu_gemini_model_v1` (`gemini-2.5-flash` / `gemini-2.5-flash-lite`), `hyu_ai_auto_modal_v1`, `hyu_ai_video_clip_sec_v1` (`60`/`120`/`180`).
- Cloud-synced cache: `aiStoryCache` (`localStorage['hyu_ai_story_cache_v1']` + Firebase RTDB `aiStoryCache/{vidId}`).
- `scanVideoWithGemini({ vidId, title, channel, description, comments, ownerChannelId, seconds, mode })`:
  - Ranks top 45 comments (owner -> Q&A "xin tên" -> highest likes).
  - Supports `mode: 'text' | 'video' | 'smart'`:
    - `'text'`: sends Title + Description + Ranked Comments with `responseMimeType: 'application/json'`.
    - `'video'`: includes `{ file_data: { file_uri: 'https://www.youtube.com/watch?v=' + vidId }, video_metadata: { start_offset: '0s', end_offset: clipSec + 's' } }`.
    - `'smart'`: runs `'text'` first; if `!verified` or `confidence !== 'high'`, automatically escalates to `'video'`!
  - Runs 2-layer verification: requires `is_real_story_title === true` + `isPlausibleRealStoryTitle()` + optional AniList cross-check (`lookupAniList`), rejecting clickbait sentences cleanly instead of saving garbage.
- `runQuickStoryAggregation(allVideoEntries)`: instant 0ms pass aggregating Manual Overrides + Verified AI Cache + Cached YouTube Description explicit labels + High-confidence cleaned titles (filtered strictly by `isPlausibleRealStoryTitle`), grouping videos with identical canonical `matchKey` or overlapping `altNames` into clean Story Group objects!
- `buildAggregatedStoryCatalog(allVideoEntries, options)`: returns sorted, deduplicated list of Story Groups (`{ key, title, altNames, coverUrl, verified, verifiedSource, statusLabel, chapters, aniListUrl, directLinks, searchLinks, videos: [...], totalSeconds, repoKeys, hasAi, hasManual, updatedAt }`).

### Task 3: Add `📖 Kho Tổng Hợp Truyện` (`story_hub`), `📚 Gom Truyện` View & AI Scanner Modal to `index.html` + `css/discord-v2.css`
- **Files:** `index.html`, `css/discord-v2.css`
- Add `#guild-stories` in Zone 1 Guild Rail and `#nav-story_hub` (with `#badge-story_hub`) in Zone 2 Sidebar.
- Add `🤖 AI Quét Tên` button in `.hero-quick-actions`.
- Add `📚 Gom Truyện` (`#btnGroupedView`) in `.view-switcher`.
- Add `#aiScannerModalOverlay` (Gemini Key setup + Test, Repo selector, Mode selector `⚡ Thông minh` / `📝 Chữ & Cmt` / `🎬 Xem Video`, Batch limit, Live Progress bar + Pause/Stop + Live Log).
- Add `<script src="./js/ai-story-scanner.js?v=1"></script>` and cache-bust updated scripts/CSS.
- Add matte Discord CSS for `.story-hub-grid`, `.story-group-card`, `.story-group-videos-drawer`, `.ai-evidence-line`, `.ai-scanner-log`, `.modal-same-story-box`.

### Task 4: Wire Full App Integration in `js/app.js`
- **Files:** `js/app.js`
- Sync `cloudDb.ref('aiStoryCache')` on dedicated Firebase listener (no background repo re-render jitter!).
- Wire `switchRepo('story_hub')` & `renderStoryHubPage()` (with search, repo filter, chip filters `Tất cả / ✓ Xác thực / 🔥 Nhiều video / 🤖 Từ AI / 🔗 Có link`, sort, `⚡ Tổng Hợp Nhanh`, `🤖 AI Quét Kho`, expandable same-story video list where clicking any video opens `#modalVideoOverlay`!).
- Wire `switchView('grouped')` inside video repos (groups currently filtered videos by detected story title cleanly!).
- Upgrade Video Modal `#modalStoryCardSlot`:
  - Show AI verification badge + evidence line + **`✨ AI Quét Cmt`** & **`🎬 AI Xem Video`** buttons.
  - Auto-trigger lightweight AI scan when configured + enabled + description lacks explicit label.
  - Show **`📚 Video cùng bộ truyện này (N)`** chips inside `#modalStoryCardSlot` so user can jump straight between multiple videos covering the same comic!
- Wire `#aiScannerModalOverlay` controls (`openAiScannerModal`, `saveAndTestGeminiKey`, `startBatchAiScan`, `togglePauseBatchAiScan`, `stopBatchAiScan`, `triggerModalAiScan`).

### Task 5: E2E Verification (Check 16), Visual Audit & GitHub Pages Deploy
- **Files:** `test_e2e.py`
- Add **CHECK 16**:
  - Test 2-layer verification: AI rejects clickbait (`is_real_story_title: false`) and does NOT pollute `story_hub`; AI accepts real verified story (`Võ Luyện Đỉnh Phong`) and saves to `aiStoryCache`.
  - Test **Smart Escalation**: text-only returns low confidence -> automatically escalates to second Gemini request containing `file_data.file_uri` + `video_metadata.start_offset` ("0s") & `end_offset`!
  - Test **Batch AI Scanner Modal** (`openAiScannerModal`, save/test key, run batch scan on 2 videos, verify live progress/log & Cloud cache persistence).
  - Test **`📖 Kho Tổng Hợp Truyện` (`story_hub`)**: verifies 2 different videos with same story title (`Võ Luyện Đỉnh Phong` / `Martial Peak`) are grouped into 1 Story Group with `🎬 2 video`, filter chips work, and clicking opens its video list!
  - Test **In-Repo `📚 Gom Truyện` view** & **Same-Story Videos strip inside Video Modal** + **0 story cards on regular grid**.
  - Capture & visually audit `verify_story_hub.png` and `verify_ai_scanner_modal.png`.
- Run full 16/16 E2E suite, commit & push to `main`, verify HTTP 200 live on GitHub Pages.
