# Story Extractor & Infinite Comments Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add per-repository automatic Story Title & Spam-Filtered Link extraction (shown strictly inside Video Modal) plus channel-style Infinite Scroll Comments inside Video Modal.

**Architecture:** Create a dedicated zero-dependency client module `js/story-extractor.js` (`window.HyuStoryExtractor`) for spam URL filtering, 4-tier story title extraction (manual override -> description -> comments -> title cleanup), AniList GraphQL lookup (CORS `*`), and smart Vietnamese reading search links. Wire per-repo `autoExtractStory` toggles into `repoMeta` / `#repoManagerModal` / Firebase `meta`, mount `#modalStoryCardSlot` strictly inside `#modalVideoOverlay`, and replace manual comment pagination buttons with append-only `IntersectionObserver` + scroll-fallback infinite scrolling inside `#modalVideoOverlay .modal-container`.

**Tech Stack:** Vanilla ES6+, HTML5, CSS3 (Discord v2 matte tokens), YouTube Data API v3, AniList GraphQL API (CORS `*`), Firebase RTDB.

**Spec:** `docs/superpowers/specs/2026-12-18-story-extractor-infinite-comments-design.md`

## Global Constraints
- Must remain 100% static GitHub Pages (zero build step, zero backend).
- Story Title & Link card MUST appear ONLY inside `#modalVideoOverlay` and ONLY when the active video's repository has `autoExtractStory` enabled; NEVER rendered on outer grid/list cards.
- Spam/social/donate/affiliate/YouTube URLs MUST be stripped from extracted video links.
- Infinite comments MUST append new pages via `DocumentFragment` without resetting `.modal-container.scrollTop` or collapsing open reply threads, and MUST honor `currentVideoModalSessionId` to prevent race conditions.

## Review Focus
- Video opened from All-Channels Live Feed or Cross-Repo Favorites: resolve `repoKey = video._repoKey || currentRepo` and gracefully fall back when opening a live channel video not yet saved in a repo.
- Video description contains ONLY spam links (Facebook, TikTok, Shopee, Donate, YouTube playlist) alongside a real story name: extracted video links array must be empty (`[]`), while AniList + smart reading links still render cleanly.
- AniList returns a false-positive fuzzy match for a Vietnamese clickbait title: enforce token-overlap similarity check so unrelated manga are rejected instead of showing a wrong cover/link.
- Comments modal switched rapidly between `relevance` and `time` sort or closed mid-fetch: disconnect `modalCommentsInfiniteObserver` immediately and discard stale pages via `sessionId !== currentVideoModalSessionId`.
- Comment search query returns 0–4 hits on page 1 while `nextPageToken` exists: auto-fetch up to 3 extra pages safely without infinite loop and show accurate status text.

---

### Task 1: Build `js/story-extractor.js` Core Extraction, Spam Filter & AniList Lookup Module

**Files:**
- Create: `js/story-extractor.js`

**Interfaces:**
- Produces `window.HyuStoryExtractor`:
  - `isRepoAutoExtractEnabled(repoMetaObj, repoKey): boolean`
  - `isSpamOrNonStoryUrl(url, lineContext): boolean`
  - `extractCleanLinks(text, sourceLabel): Array<{ url, domain, source, isPriorityStorySite }>`
  - `extractStoryFromVideo({ vidId, title, description, comments, ownerChannelId, manualOverride }): { title, altNames, source, sourceLabel, videoLinks, searchLinks, isManual }`
  - `lookupAniList(query): Promise<{ title, altNames, siteUrl, coverUrl, statusLabel, externalLinks } | null>`
  - `buildSmartSearchLinks(storyName): Array<{ label, url, icon }>`
  - `getManualOverride(vidId)` / `setManualOverride(vidId, payload)` / `clearManualOverride(vidId)` / `hydrateOverridesFromCloud(obj)`

- [ ] **Step 1:** Implement `js/story-extractor.js` with strict spam URL filtering (blocking FB, TikTok, IG, X/Twitter, YouTube, Discord, Zalo, Telegram, Shopee/Lazada/Tiki/Affiliate, Donate/Momo/PayPal/Patreon, music credits, policies, email), 4-tier title extractor (override -> labeled description -> owner/Q&A comments -> cleaned title), token-similarity-guarded AniList GraphQL client with 7-day `localStorage` + RAM cache, and smart VN/EN reading search links (`Đọc Tiếng Việt`, `MangaDex`, `TruyenQQ`, `NetTruyen`).
- [ ] **Step 2:** Verify JS syntax & unit test all edge cases (Vietnamese descriptions, English/Japanese `Name Manga:`, `Tên Truyện:`, spam URL rejection, real comic URL preservation, Q&A comment extraction, title cleanup, similarity guard) via real headless Chrome.

---

### Task 2: Wire `#modalStoryCardSlot`, Per-Repo Toggle in `#repoManagerModal`, and Discord Matte CSS

**Files:**
- Modify: `index.html` (add `#modalStoryCardSlot` between `#modalChannelCardSlot` and `.yt-desc-box`, add `autoExtractStory` checkbox in `#repoManagerModal`, include `<script src="./js/story-extractor.js?v=1"></script>`)
- Modify: `css/discord-v2.css` (matte Discord styles for `.modal-story-card`, link pills, AniList mini cover, inline edit drawer)
- Modify: `js/app.js` (wire `autoExtractStory` in `openRepoManagerModal` / `saveRepoManagerForm`, sync `meta.videoStoryOverrides` in `listenToCloudRepos`, render & refresh story card in `openVideoModal`, `renderVideoDescriptionFromYT`, and after comments page 1 loads, plus inline manual edit/save/reset handlers)

**Interfaces:**
- Consumes `window.HyuStoryExtractor`
- Produces global handlers: `refreshModalStoryCard()`, `copyExtractedStoryTitle()`, `toggleModalStoryEditForm()`, `saveModalStoryOverride()`, `resetModalStoryOverride()`, `disableStoryExtractForCurrentRepo()`

- [ ] **Step 1:** Add `#modalStoryCardSlot`, `#repoFormAutoExtractStory` checkbox, and `<script src="./js/story-extractor.js?v=1">` to `index.html`.
- [ ] **Step 2:** Add Discord matte styling for `.modal-story-card` and its compact edit form to `css/discord-v2.css`.
- [ ] **Step 3:** Wire repo toggle persistence (`autoExtractStory`) and `videoStoryOverrides` Firebase sync + Video Modal story card rendering/re-extraction in `js/app.js`.

---

### Task 3: Upgrade Video Modal Comments to Channel-Style Infinite Scroll (Append-Only)

**Files:**
- Modify: `js/app.js` (`openVideoModal`, `closeVideoModal`, `loadVideoModalYouTubeData`, `loadVideoCommentsPage`, `renderCommentsList`, `renderCommentsFooter`, `filterLoadedComments`, `setCommentSortOrder`)

**Interfaces:**
- Produces: `setupModalCommentsInfiniteScroll()`, `maybeTriggerModalCommentsInfiniteScroll()`, `appendCommentCardsToDom(threads)`, `buildSingleCommentCardHtml(th)`
- Preserves `loadMoreVideoComments` / `loadAllVideoComments` as safe internal/programmatic aliases while removing manual `+100` / `Tải TẤT CẢ` buttons from the UI footer in favor of `.live-infinite-sentinel`.

- [ ] **Step 1:** Extract `buildSingleCommentCardHtml(th)` and implement append-only `appendCommentCardsToDom(newThreads)` using `DocumentFragment` so loading page 2+ never wipes existing DOM nodes or scroll position.
- [ ] **Step 2:** Replace manual pagination buttons in `renderCommentsFooter()` with `#modalCommentsInfiniteSentinel` matching `.live-infinite-sentinel`, attach `IntersectionObserver` with `root: document.querySelector('#modalVideoOverlay .modal-container')` (`rootMargin: '380px 0px'`) + throttled `.modal-container` scroll listener fallback.
- [ ] **Step 3:** Wire auto-deepening search (when `currentCommentSearchQuery` has `< 5` matches and `currentCommentNextPageToken` exists, auto-load up to 3 extra pages) and re-run `refreshModalStoryCard(true)` after comments page 1 finishes loading.
- [ ] **Step 4:** Disconnect observer cleanly in `closeVideoModal()` and `setCommentSortOrder()`.

---

### Task 4: E2E Verification, Visual Screenshot Audit & GitHub Pages Deploy

**Files:**
- Modify: `/home/huyquang/.gemini/antigravity/brain/2d63e56b-ca5c-4f3f-a42c-1da081ad256a/scratch/test_e2e.py`

- [ ] **Step 1:** Update Check 9 in `test_e2e.py` to test infinite-scroll comments (zero manual `+100` / `Tải TẤT CẢ` buttons, auto-load page 2 via scroll/observer while preserving scroll & open replies!).
- [ ] **Step 2:** Add **CHECK 13** to `test_e2e.py` testing:
  - Story card hidden on grid cards (`0` on grid), visible inside Video Modal on enabled repo (`manhua_review`, `ggggg`).
  - Per-repo toggle in `#repoManagerModal` disables story card completely when unchecked, re-enables when checked.
  - Strict spam filter drops FB, TikTok, Shopee, Donate, YouTube playlist links while keeping real comic links (`truyentopone.com`).
  - Extracts `Name Manga:` from description, falls back to owner/Q&A comment, falls back to cleaned title.
  - Mocked AniList GraphQL response populates cover, status, AniList link & publisher external link; unrelated AniList response rejected by similarity check.
  - Manual edit & save persists override across reopen; reset restores auto extraction.
  - Capture `verify_story_modal_inf_comments.png` and visually audit via `read_file`.
- [ ] **Step 3:** Run full 13-check E2E suite (100% pass), commit and push to `main`, wait for GitHub Pages deploy, verify HTTP 200 on all live URLs including `js/story-extractor.js?v=1`.
