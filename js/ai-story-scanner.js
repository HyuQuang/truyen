/* ==========================================================================
   HYU MULTIVERSE — AI STORY SCANNER, VERIFIER & AGGREGATED STORY CATALOG
   - Google Gemini 2.5 Flash REST API (Direct Browser CORS OK, Free Tier)
   - Scans Title + Description + Ranked Comments AND directly watches YouTube
     Videos via file_data.file_uri + video_metadata (start_offset / end_offset)
   - 2-Layer Real Story Title Verification (AI strict flag + Clickbait filter + AniList)
   - Builds Aggregated Story Catalog (groups videos sharing the same story!)
   - Private Gemini API Key strictly in localStorage (NEVER public Firebase!)
   ========================================================================== */
(function () {
  const GEMINI_KEY_STORAGE = 'hyu_gemini_api_key_v1';
  const GEMINI_MODEL_STORAGE = 'hyu_gemini_model_v1';
  const GEMINI_MODELS_LIST_STORAGE = 'hyu_gemini_models_list_v1';
  const AUTO_MODAL_STORAGE = 'hyu_ai_auto_modal_v1';
  const CLIP_SEC_STORAGE = 'hyu_ai_video_clip_sec_v1';
  const AI_CACHE_STORAGE = 'hyu_ai_story_cache_v1';
  const QUICK_CACHE_STORAGE = 'hyu_quick_story_index_v1';
  const QUOTA_TRACKER_STORAGE = 'hyu_ai_quota_tracker_v1';

  const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
  const FALLBACK_GEMINI_MODELS = [
    'gemini-3.5-flash-lite',
    'gemini-3.5-flash',
    'gemini-3-flash-preview',
    'gemini-3-flash',
    'gemini-2.5-flash-lite'
  ];

  const AI_IDB_KEY = 'aiStoryCache';
  const QUICK_IDB_KEY = 'quickStoryIndex';
  const LS_AI_CACHE_SOFT_LIMIT = 150000; // Mirror to localStorage only when compact (<= 150KB); IndexedDB holds unlimited!

  let geminiApiKey = '';
  let geminiModel = DEFAULT_GEMINI_MODEL;
  let availableModels = [];
  let autoModalScan = true;
  let videoClipSec = 120;
  let aiStoryCache = {};     // vidId -> { title, altNames, verified, confidence, evidence, scannedVideo, directLinks, aniList, rejectionReason, model, updatedAt }
  let quickStoryIndex = {};  // vidId -> { title, altNames, verified, source, directLinks, updatedAt } (0ms local quick aggregation!)
  let quotaTracker = { dateKey: '', requestsByModel: {}, exhausted: {} };
  const activeControllers = new Set();
  const modelsWithoutThinkingConfig = new Set();
  const unavailableModelsSession = new Set();
  const recentlyClearedAiIds = new Set();
  const hydratedCallbacks = [];
  let clearedAllAt = 0;

  const storageState = {
    idbHydrated: false,
    idbWriteOk: false,
    localStorageQuotaHit: false
  };

  // Coalescing async IndexedDB writer (writes immediately without overlapping transactions!)
  const idbWriteTrackers = {
    [AI_IDB_KEY]: { inflight: null, dirty: false },
    [QUICK_IDB_KEY]: { inflight: null, dirty: false }
  };

  function sanitizeAniListEntry(al) {
    if (!al || typeof al !== 'object') return null;
    const extLinks = Array.isArray(al.externalLinks)
      ? al.externalLinks
          .filter(el => el && el.url)
          .slice(0, 2)
          .map(el => ({ site: String(el.site || 'Trang gốc').slice(0, 40), url: String(el.url).slice(0, 300) }))
      : [];
    return {
      id: Number.isFinite(Number(al.id)) ? Number(al.id) : null,
      siteUrl: String(al.siteUrl || '').slice(0, 300),
      title: String(al.title || '').slice(0, 140),
      romaji: String(al.romaji || '').slice(0, 140),
      english: String(al.english || '').slice(0, 140),
      native: String(al.native || '').slice(0, 140),
      coverUrl: String(al.coverUrl || '').slice(0, 300),
      statusLabel: String(al.statusLabel || '').slice(0, 40),
      chapters: (al.chapters !== null && al.chapters !== undefined && Number.isFinite(Number(al.chapters))) ? Number(al.chapters) : null,
      externalLinks: extLinks
    };
  }

  function sanitizeCacheEntry(payload, fallbackVidId = '') {
    if (!payload || typeof payload !== 'object') return null;
    const vidId = String(payload.vidId || fallbackVidId || '').trim();
    const verified = Boolean(payload.verified);
    const title = verified ? String(payload.title || '').trim().slice(0, 180) : '';
    const rawCandidateRaw = String(payload.rawCandidate || '').trim().slice(0, 180);
    const altNames = Array.isArray(payload.altNames)
      ? Array.from(new Set(payload.altNames.map(x => String(x || '').trim()).filter(Boolean))).slice(0, 4)
      : [];
    const directLinks = Array.isArray(payload.directLinks)
      ? Array.from(new Set(payload.directLinks.map(x => String(x || '').trim()).filter(Boolean))).slice(0, 4)
      : [];
    const conf = ['high', 'medium', 'low'].includes(payload.confidence) ? payload.confidence : (verified ? 'medium' : 'low');
    const clean = {
      vidId,
      title,
      verified,
      confidence: conf,
      evidence: String(payload.evidence || '').trim().slice(0, 160),
      rejectionReason: verified ? '' : String(payload.rejectionReason || '').trim().slice(0, 140),
      scannedVideo: Boolean(payload.scannedVideo),
      model: String(payload.model || geminiModel || DEFAULT_GEMINI_MODEL).slice(0, 64),
      updatedAt: Number(payload.updatedAt) || Date.now()
    };
    if (rawCandidateRaw && rawCandidateRaw !== title) clean.rawCandidate = rawCandidateRaw;
    if (altNames.length > 0) clean.altNames = altNames;
    if (directLinks.length > 0) clean.directLinks = directLinks;
    const cleanAl = sanitizeAniListEntry(payload.aniList);
    if (cleanAl) clean.aniList = cleanAl;
    return clean;
  }

  function triggerIdbWrite(idbKey, getSnapshotFn, legacyLsKey) {
    const idb = window.HyuIdbStore;
    if (!idb || !idb.isAvailable()) {
      // Fallback when IndexedDB is unavailable (e.g. restricted private browser)
      try {
        const str = JSON.stringify(getSnapshotFn());
        const r = idb ? idb.safeLocalStorageSet(legacyLsKey, str) : (() => { localStorage.setItem(legacyLsKey, str); return { ok: true, quotaExceeded: false }; })();
        if (!r.ok && r.quotaExceeded) storageState.localStorageQuotaHit = true;
      } catch (e) {
        storageState.localStorageQuotaHit = true;
      }
      return Promise.resolve(false);
    }

    const tracker = idbWriteTrackers[idbKey];
    if (tracker.inflight) {
      tracker.dirty = true;
      return tracker.inflight;
    }

    const runLoop = async () => {
      let lastOk = false;
      do {
        tracker.dirty = false;
        const snap = getSnapshotFn();
        lastOk = await idb.set(idbKey, snap);
        if (lastOk) {
          storageState.idbWriteOk = true;
          // Reclaim localStorage once IndexedDB safely persists larger payloads!
          // O(1) fast-path: skip expensive JSON.stringify when entry count obviously exceeds 150KB!
          try {
            const keyCount = snap && typeof snap === 'object' ? Object.keys(snap).length : 0;
            if (keyCount > 180) {
              try { localStorage.removeItem(legacyLsKey); } catch (e2) {}
            } else {
              const str = JSON.stringify(snap);
              if (str.length <= LS_AI_CACHE_SOFT_LIMIT) {
                const r = idb.safeLocalStorageSet(legacyLsKey, str);
                if (!r.ok && r.quotaExceeded) {
                  storageState.localStorageQuotaHit = true;
                  try { localStorage.removeItem(legacyLsKey); } catch (e2) {}
                }
              } else {
                try { localStorage.removeItem(legacyLsKey); } catch (e2) {}
              }
            }
          } catch (e) {}
        }
      } while (tracker.dirty);
      tracker.inflight = null;
      return lastOk;
    };

    tracker.inflight = runLoop();
    return tracker.inflight;
  }

  function flushStorage() {
    const pending = [];
    for (const k of Object.keys(idbWriteTrackers)) {
      if (idbWriteTrackers[k].inflight) pending.push(idbWriteTrackers[k].inflight);
    }
    return Promise.all(pending);
  }

  function notifyHydratedListeners(info) {
    hydratedCallbacks.forEach(cb => {
      try { cb(info); } catch (e) {}
    });
  }

  function onHydrated(cb) {
    if (typeof cb !== 'function') return;
    hydratedCallbacks.push(cb);
    if (storageState.idbHydrated) {
      try { cb({ source: 'idb', total: Object.keys(aiStoryCache).length }); } catch (e) {}
    }
  }

  function abortActiveRequests() {
    activeControllers.forEach(c => { try { c.abort(); } catch (e) {} });
    activeControllers.clear();
  }

  function getTodayKey() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function normalizeQuotaTracker() {
    const today = getTodayKey();
    const now = Date.now();
    if (!quotaTracker || quotaTracker.dateKey !== today) {
      quotaTracker = { dateKey: today, requestsByModel: {}, exhausted: {} };
    }
    if (!quotaTracker.requestsByModel) quotaTracker.requestsByModel = {};
    if (!quotaTracker.exhausted) quotaTracker.exhausted = {};
    // Auto-clear any exhausted flag whose retryUntil timer has already passed!
    for (const m of Object.keys(quotaTracker.exhausted)) {
      const info = quotaTracker.exhausted[m];
      if (!info || (info.retryUntil && now >= info.retryUntil)) {
        delete quotaTracker.exhausted[m];
      }
    }
  }

  function persistQuotaTracker() {
    try { localStorage.setItem(QUOTA_TRACKER_STORAGE, JSON.stringify(quotaTracker)); } catch (e) {}
  }

  try {
    geminiApiKey = (localStorage.getItem(GEMINI_KEY_STORAGE) || '').trim();
    const m = (localStorage.getItem(GEMINI_MODEL_STORAGE) || '').trim();
    if (m && m !== 'gemini-2.5-flash') geminiModel = m;
    else if (m === 'gemini-2.5-flash') {
      geminiModel = DEFAULT_GEMINI_MODEL;
      localStorage.setItem(GEMINI_MODEL_STORAGE, DEFAULT_GEMINI_MODEL);
    }
    const ml = JSON.parse(localStorage.getItem(GEMINI_MODELS_LIST_STORAGE) || '[]');
    if (Array.isArray(ml)) availableModels = ml.filter(x => typeof x === 'string' && x.trim());
    const am = localStorage.getItem(AUTO_MODAL_STORAGE);
    autoModalScan = am === null ? true : am === 'true';
    const cs = parseInt(localStorage.getItem(CLIP_SEC_STORAGE) || '120', 10);
    if (cs >= 30 && cs <= 300) videoClipSec = cs;
    const c = JSON.parse(localStorage.getItem(AI_CACHE_STORAGE) || '{}');
    if (c && typeof c === 'object') aiStoryCache = c;
    const q = JSON.parse(localStorage.getItem(QUICK_CACHE_STORAGE) || '{}');
    if (q && typeof q === 'object') quickStoryIndex = q;
    const qt = JSON.parse(localStorage.getItem(QUOTA_TRACKER_STORAGE) || '{}');
    if (qt && typeof qt === 'object') quotaTracker = qt;
  } catch (e) {}
  normalizeQuotaTracker();
  // Auto-heal if previous quota rotation left browser stuck on slow/unverified gemini-3.5-flash after daily reset!
  if (geminiModel === 'gemini-3.5-flash' && !quotaTracker.exhausted[DEFAULT_GEMINI_MODEL]) {
    geminiModel = DEFAULT_GEMINI_MODEL;
    try { localStorage.setItem(GEMINI_MODEL_STORAGE, DEFAULT_GEMINI_MODEL); } catch (e) {}
  }

  function persistConfig() {
    try {
      if (geminiApiKey) localStorage.setItem(GEMINI_KEY_STORAGE, geminiApiKey);
      else localStorage.removeItem(GEMINI_KEY_STORAGE);
      localStorage.setItem(GEMINI_MODEL_STORAGE, geminiModel);
      localStorage.setItem(GEMINI_MODELS_LIST_STORAGE, JSON.stringify(availableModels));
      localStorage.setItem(AUTO_MODAL_STORAGE, String(autoModalScan));
      localStorage.setItem(CLIP_SEC_STORAGE, String(videoClipSec));
    } catch (e) {}
  }

  let catalogCacheVersion = 0;
  const memoCatalogMap = new Map(); // Up to 16 scoped catalogs (all + per-repo vaults) hot in cache!

  function invalidateStoryCatalogMemo() {
    catalogCacheVersion++;
    memoCatalogMap.clear();
  }

  function persistAiCache() {
    invalidateStoryCatalogMemo();
    return triggerIdbWrite(AI_IDB_KEY, () => ({ ...aiStoryCache }), AI_CACHE_STORAGE);
  }

  function persistQuickIndex() {
    invalidateStoryCatalogMemo();
    return triggerIdbWrite(QUICK_IDB_KEY, () => ({ ...quickStoryIndex }), QUICK_CACHE_STORAGE);
  }

  // Timestamp-safe merge: newer updatedAt wins; tie-breaker favors verified entries; never resurrects cleared IDs!
  function mergeAiCacheObject(incomingObj, opts = {}) {
    const { respectCleared = true } = opts || {};
    let added = 0;
    let updated = 0;
    if (!incomingObj || typeof incomingObj !== 'object') {
      return { added: 0, updated: 0, total: Object.keys(aiStoryCache).length };
    }
    for (const vidId of Object.keys(incomingObj)) {
      if (!vidId) continue;
      if (respectCleared && recentlyClearedAiIds.has(vidId)) continue;
      const rawIn = incomingObj[vidId];
      if (!rawIn || typeof rawIn !== 'object') continue;
      const incoming = sanitizeCacheEntry(rawIn, vidId);
      if (!incoming) continue;
      const existing = aiStoryCache[vidId];
      if (!existing) {
        aiStoryCache[vidId] = incoming;
        added++;
      } else {
        const inTs = Number(incoming.updatedAt) || 0;
        const exTs = Number(existing.updatedAt) || 0;
        if (inTs > exTs || (inTs === exTs && incoming.verified && !existing.verified)) {
          aiStoryCache[vidId] = incoming;
          updated++;
        }
      }
    }
    return { added, updated, total: Object.keys(aiStoryCache).length };
  }

  // Immediately hydrate unlimited IndexedDB cache on startup (~10ms local load even offline!)
  async function hydrateFromIdb() {
    const idb = window.HyuIdbStore;
    if (!idb || !idb.isAvailable()) {
      storageState.idbHydrated = true;
      notifyHydratedListeners({ source: 'localStorage', added: 0, updated: 0, total: Object.keys(aiStoryCache).length });
      return { added: 0, updated: 0, total: Object.keys(aiStoryCache).length };
    }
    const readStartedAt = Date.now();
    const hadLegacyLocalAi = Object.keys(aiStoryCache).length > 0;
    const hadLegacyLocalQuick = Object.keys(quickStoryIndex).length > 0;
    const [idbAi, idbQuick] = await Promise.all([
      idb.get(AI_IDB_KEY),
      idb.get(QUICK_IDB_KEY)
    ]);

    let res = { added: 0, updated: 0, total: Object.keys(aiStoryCache).length };
    if (clearedAllAt < readStartedAt && idbAi && typeof idbAi === 'object') {
      res = mergeAiCacheObject(idbAi, { respectCleared: true });
      if (res.added > 0 || res.updated > 0) invalidateStoryCatalogMemo();
    }
    if (clearedAllAt < readStartedAt && idbQuick && typeof idbQuick === 'object') {
      let qChanged = false;
      for (const k of Object.keys(idbQuick)) {
        if (!quickStoryIndex[k] || ((idbQuick[k]?.updatedAt || 0) > (quickStoryIndex[k]?.updatedAt || 0))) {
          quickStoryIndex[k] = idbQuick[k];
          qChanged = true;
        }
      }
      if (qChanged) invalidateStoryCatalogMemo();
    }

    // If legacy localStorage held items not yet in IndexedDB (first migration!), persist them to IndexedDB & free localStorage!
    const idbAiCount = (idbAi && typeof idbAi === 'object') ? Object.keys(idbAi).length : 0;
    if (hadLegacyLocalAi && Object.keys(aiStoryCache).length > idbAiCount) {
      await persistAiCache();
    } else if (idbAiCount > 0) {
      storageState.idbWriteOk = true;
      // If IndexedDB already holds large cache, clear redundant bloated localStorage copy!
      try {
        const lsRaw = localStorage.getItem(AI_CACHE_STORAGE);
        if (lsRaw && lsRaw.length > LS_AI_CACHE_SOFT_LIMIT) {
          localStorage.removeItem(AI_CACHE_STORAGE);
        }
      } catch (e) {}
    }
    const idbQuickCount = (idbQuick && typeof idbQuick === 'object') ? Object.keys(idbQuick).length : 0;
    if (hadLegacyLocalQuick && Object.keys(quickStoryIndex).length > idbQuickCount) {
      await persistQuickIndex();
    }

    storageState.idbHydrated = true;
    notifyHydratedListeners({ source: 'idb', ...res });
    return res;
  }

  hydrateFromIdb();

  // Flush any queued IndexedDB writes when user switches tab or closes page
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', () => { flushStorage(); });
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') flushStorage();
      });
    }
  }

  function getStorageHealth() {
    const idbAvail = Boolean(window.HyuIdbStore && window.HyuIdbStore.isAvailable());
    const allEntries = Object.values(aiStoryCache);
    const verifiedEntries = allEntries.filter(x => x && x.verified && x.title).length;
    const lsBytes = window.HyuIdbStore ? window.HyuIdbStore.getLocalStorageApproxBytes() : 0;
    return {
      engine: idbAvail ? 'indexeddb' : 'localStorage',
      idbAvailable: idbAvail,
      idbHydrated: storageState.idbHydrated,
      idbWriteOk: storageState.idbWriteOk,
      localStorageQuotaHit: storageState.localStorageQuotaHit,
      totalEntries: allEntries.length,
      verifiedEntries,
      localStorageApproxKB: Math.round(lsBytes / 1024)
    };
  }

  function isConfigured() {
    return Boolean(geminiApiKey && geminiApiKey.length >= 10);
  }

  function getConfig() {
    return {
      apiKey: geminiApiKey,
      model: geminiModel,
      autoModalScan,
      videoClipSec
    };
  }

  function setConfig(patch = {}) {
    if (typeof patch.apiKey === 'string') geminiApiKey = patch.apiKey.trim();
    if (typeof patch.model === 'string' && patch.model.trim()) geminiModel = patch.model.trim();
    if (typeof patch.autoModalScan === 'boolean') autoModalScan = patch.autoModalScan;
    if (patch.videoClipSec !== undefined) {
      const n = parseInt(patch.videoClipSec, 10);
      if (n >= 30 && n <= 300) videoClipSec = n;
    }
    persistConfig();
  }

  function getCachedResult(vidId) {
    return vidId && aiStoryCache[vidId] ? { ...aiStoryCache[vidId] } : null;
  }

  function setCachedResult(vidId, payload) {
    if (!vidId) return;
    if (!payload) {
      delete aiStoryCache[vidId];
      recentlyClearedAiIds.add(vidId);
    } else {
      recentlyClearedAiIds.delete(vidId);
      const clean = sanitizeCacheEntry({ ...payload, updatedAt: payload.updatedAt || Date.now() }, vidId);
      if (clean) aiStoryCache[vidId] = clean;
    }
    persistAiCache();
  }

  function hydrateAiCacheFromCloud(cloudObj) {
    if (!cloudObj || typeof cloudObj !== 'object') {
      return { added: 0, updated: 0, total: Object.keys(aiStoryCache).length, localOnlyIds: Object.keys(aiStoryCache) };
    }
    const res = mergeAiCacheObject(cloudObj, { respectCleared: true });
    // Identify any local/IndexedDB scanned entries that are missing from Cloud (or newer locally!) so app can auto-push them
    const localOnlyIds = [];
    for (const vidId of Object.keys(aiStoryCache)) {
      const loc = aiStoryCache[vidId];
      const cl = cloudObj[vidId];
      if (!cl || typeof cl !== 'object' || ((Number(loc?.updatedAt) || 0) > (Number(cl?.updatedAt) || 0) + 1000)) {
        localOnlyIds.push(vidId);
      }
    }
    if (res.added > 0 || res.updated > 0) {
      persistAiCache();
    }
    return { ...res, localOnlyIds };
  }

  function getAllAiResults() {
    return { ...aiStoryCache };
  }

  function clearAiCache(vidId) {
    if (vidId) {
      delete aiStoryCache[vidId];
      recentlyClearedAiIds.add(vidId);
    } else {
      clearedAllAt = Date.now();
      Object.keys(aiStoryCache).forEach(k => recentlyClearedAiIds.add(k));
      aiStoryCache = {};
    }
    persistAiCache();
  }

  function clearAiCacheForVideos(vidIds = []) {
    let removed = 0;
    for (const id of vidIds) {
      if (id) {
        recentlyClearedAiIds.add(id);
        if (aiStoryCache[id]) {
          delete aiStoryCache[id];
          removed++;
        }
      }
    }
    if (removed > 0) persistAiCache();
    return removed;
  }

  function getVideoScanStatus(vidId) {
    if (!vidId) return 'unscanned';
    if (window.HyuStoryExtractor?.getManualOverride(vidId)?.title) return 'manual';
    const c = aiStoryCache[vidId];
    if (!c) return 'unscanned';
    return c.verified && c.title ? 'verified' : 'rejected';
  }

  function isVideoAlreadyScanned(vidId) {
    return getVideoScanStatus(vidId) !== 'unscanned';
  }

  function getRepoScanSummary(videoList = []) {
    const seen = new Set();
    let total = 0, verified = 0, rejected = 0, manual = 0, unscanned = 0;
    for (const v of videoList) {
      const id = v && v.vid_id;
      if (!id || seen.has(id)) continue;
      seen.add(id);
      total++;
      const st = getVideoScanStatus(id);
      if (st === 'manual') manual++;
      else if (st === 'verified') verified++;
      else if (st === 'rejected') rejected++;
      else unscanned++;
    }
    return {
      total,
      scanned: verified + rejected + manual,
      verified,
      rejected,
      manual,
      unscanned
    };
  }

  // ---- Rank Comments for Highest Signal (Owner -> Q&A "xin tên" -> Most Liked) ----
  const ASK_NAME_SIGNAL_RE = /xin\s*t[eê]n|t[eê]n\s*(?:truy[eệ]n|b[oộ]|manga|manhua|manhwa|g[iì])|b[oộ]\s*n[aà]y|sauce|name\?|what\s*manga|t[eê]n\s*g[oố]c/i;

  function buildRankedCommentsDigest(comments = [], ownerChannelId = '', maxThreads = 42) {
    if (!Array.isArray(comments) || comments.length === 0) return '(Không có bình luận)';
    const scored = comments.map(th => {
      const isOwner = Boolean(ownerChannelId && th.authorChannelId === ownerChannelId);
      const hasAsk = ASK_NAME_SIGNAL_RE.test(th.text || '');
      const hasReply = Array.isArray(th.replies) && th.replies.length > 0;
      const score = (isOwner ? 10000 : 0)
        + (hasAsk && hasReply ? 5000 : 0)
        + (hasAsk ? 1200 : 0)
        + Math.min(800, Number(th.likeCount) || 0);
      return { th, isOwner, score };
    });
    scored.sort((a, b) => b.score - a.score);

    return scored.slice(0, maxThreads).map(({ th, isOwner }, idx) => {
      const tag = isOwner ? '[CHỦ KÊNH]' : '';
      const likes = th.likeCount ? ` (${th.likeCount} like)` : '';
      let line = `#${idx + 1} ${tag}${th.author || 'User'}${likes}: ${String(th.text || '').replace(/\s+/g, ' ').slice(0, 260)}`;
      if (Array.isArray(th.replies) && th.replies.length > 0) {
        const repLines = th.replies.slice(0, 4).map(rp => {
          const rTag = (ownerChannelId && rp.authorChannelId === ownerChannelId) ? '[CHỦ KÊNH]' : '';
          return `   ↳ ${rTag}${rp.author || 'User'}: ${String(rp.text || '').replace(/\s+/g, ' ').slice(0, 220)}`;
        });
        line += '\n' + repLines.join('\n');
      }
      return line;
    }).join('\n');
  }

  // ---- Build Strict Verification Prompt ----
  function buildGeminiStoryPrompt({ title, channel, description, commentsDigest, includeVideo, clipSec }) {
    const videoHint = includeVideo
      ? `Bạn ĐANG ĐƯỢC XEM TRỰC TIẾP đoạn video YouTube (${clipSec} giây đầu: cả HÌNH ẢNH trang truyện/chữ trên màn hình lẫn GIỌNG ĐỌC giới thiệu). Hãy kết hợp những gì nghe/thấy trong video với tiêu đề, mô tả và bình luận bên dưới.`
      : `Hãy phân tích kỹ tiêu đề, mô tả và danh sách bình luận/phản hồi bên dưới (đặc biệt chú ý bình luận của [CHỦ KÊNH] và các phản hồi trả lời câu hỏi "xin tên truyện / bộ gì / sauce").`;

    return `Bạn là chuyên gia nhận diện và XÁC THỰC tên truyện tranh (Manga / Manhua / Manhwa / Tiểu thuyết / Anime) từ video review YouTube.

${videoHint}

QUY TẮC XÁC THỰC NGHIÊM NGẶT (BẮT BUỘC TUÂN THỦ):
1. CHỈ trả về is_real_story_title = true nếu bạn xác định được ĐÚNG TÊN TÁC PHẨM CÓ THẬT (ví dụ: "Võ Luyện Đỉnh Phong", "Đại Quản Gia Là Ma Hoàng", "Toàn Chức Pháp Sư", "Deretai Kanojo no Uraomote", "Reality Quest", "Solo Leveling"...).
2. TUYỆT ĐỐI KHÔNG lấy câu tiêu đề câu view/tóm tắt nội dung làm tên truyện (ví dụ: "Thanh niên bị bạn gái cắm sừng liền thức tỉnh hệ thống", "Main giả heo ăn thịt hổ", "Phế vật bị đuổi khỏi gia tộc", "Full bộ 100 giờ siêu cuốn" -> PHẢI đặt is_real_story_title = false và story_name = "").
3. Không lấy tên kênh YouTube, không kèm "Review", "Full Bộ", "Chap 1-50", "120 Giờ".
4. Nếu tìm được tên truyện: ưu tiên tên tiếng Việt phổ biến (với Manhua/Manhwa/tiên hiệp) hoặc tên Romaji/Anh chuẩn (với Manga Nhật), và liệt kê thêm các tên khác (Anh/Nhật/Hàn/Trung/Việt) vào alt_names.
5. Chỉ nhặt link đọc truyện THẬT vào direct_links (bỏ sạch link Facebook, TikTok, Shopee, Donate, YouTube, Discord).

DỮ LIỆU VIDEO:
- Kênh: ${channel || 'Không rõ'}
- Tiêu đề video: ${title || ''}
- Mô tả YouTube:
${String(description || '(Trống)').slice(0, 2600)}

- Bình luận & Phản hồi nổi bật:
${commentsDigest}

Trả về DUY NHẤT 1 JSON hợp lệ theo schema:
{
  "is_real_story_title": true hoặc false,
  "story_name": "Tên truyện chuẩn (để chuỗi rỗng \"\" nếu không chắc là tên truyện thật)",
  "alt_names": ["Tên tiếng Anh / Romaji / Trung / Nhật nếu biết"],
  "confidence": "high" | "medium" | "low",
  "evidence": "Giải thích ngắn gọn tối đa 1 câu bạn tìm thấy tên này từ đâu (mô tả / bình luận ai / giây nào trong video)",
  "rejection_reason": "Lý do nếu is_real_story_title = false (để \"\" nếu true)",
  "direct_links": ["URL web đọc truyện thật nếu có trong mô tả/bình luận"]
}`;
  }

  function parseJsonLoose(rawText) {
    const cleaned = String(rawText || '')
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    try {
      return JSON.parse(cleaned);
    } catch (e) {
      const m = cleaned.match(/\{[\s\S]*\}/);
      if (m) {
        try { return JSON.parse(m[0]); } catch (e2) {}
      }
      return null;
    }
  }

  function isModelUnavailableError(status, msg) {
    const m = String(msg || '');
    return status === 404 || /no longer available|not found|deprecated|not supported for generateContent|is not available/i.test(m);
  }

  function extractSuggestedModelFromError(msg) {
    const m = String(msg || '').match(/models\/([a-z0-9._-]+)\s+for the latest/i);
    return m && m[1] ? m[1].trim() : '';
  }

  function getAvailableModels() {
    const merged = [];
    const seen = new Set();
    const add = (id) => {
      const clean = String(id || '').replace(/^models\//, '').trim();
      if (!clean || seen.has(clean)) return;
      seen.add(clean);
      merged.push(clean);
    };
    add(geminiModel);
    availableModels.forEach(add);
    FALLBACK_GEMINI_MODELS.forEach(add);
    return merged;
  }

  async function fetchAvailableModels(key) {
    const cleanKey = (key || geminiApiKey || '').trim();
    if (!cleanKey) return [];
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(cleanKey)}`);
      if (!res.ok) return [];
      const json = await res.json().catch(() => ({}));
      const list = Array.isArray(json.models) ? json.models : [];
      const usable = list
        .filter(m => {
          const id = String(m.name || '').replace(/^models\//, '');
          const methods = Array.isArray(m.supportedGenerationMethods) ? m.supportedGenerationMethods : [];
          if (!methods.includes('generateContent')) return false;
          if (!/^gemini-/i.test(id)) return false;
          if (/embedding|imagen|veo|tts|aqa|robotics|computer-use|live/i.test(id)) return false;
          return true;
        })
        .map(m => String(m.name || '').replace(/^models\//, ''));

      // Rank newest Flash models first (3.5-flash-lite -> 3.5-flash -> 3-flash -> 2.5-flash-lite -> rest)
      const rankModel = (id) => {
        const idx = FALLBACK_GEMINI_MODELS.indexOf(id);
        if (idx >= 0) return idx;
        if (/gemini-3\.5.*flash/i.test(id)) return 10;
        if (/gemini-3.*flash/i.test(id)) return 20;
        if (/flash-lite/i.test(id)) return 30;
        if (/flash/i.test(id)) return 40;
        return 100;
      };
      usable.sort((a, b) => rankModel(a) - rankModel(b));
      if (usable.length > 0) {
        availableModels = usable.slice(0, 12);
        persistConfig();
      }
      return availableModels;
    } catch (e) {
      return [];
    }
  }

  function parseRetryDurationFromMessage(msg) {
    const m = String(msg || '').match(/retry in\s+(?:(\d+)h)?(?:(\d+)m)?(?:([\d.]+)s)?/i);
    if (!m || (!m[1] && !m[2] && !m[3])) return { text: '', ms: 0 };
    const h = parseInt(m[1] || '0', 10) || 0;
    const min = parseInt(m[2] || '0', 10) || 0;
    const sec = Math.ceil(parseFloat(m[3] || '0') || 0);
    const ms = ((h * 3600) + (min * 60) + sec) * 1000;
    const parts = [];
    if (h > 0) parts.push(`${h} giờ`);
    if (min > 0) parts.push(`${min} phút`);
    if (h === 0 && sec > 0) parts.push(`${sec} giây`);
    return { text: parts.join(' ') || `${sec}s`, ms };
  }

  function recordGeminiRequestUsage(model) {
    normalizeQuotaTracker();
    const m = String(model || geminiModel || DEFAULT_GEMINI_MODEL).replace(/^models\//, '').trim();
    quotaTracker.requestsByModel[m] = (quotaTracker.requestsByModel[m] || 0) + 1;
    persistQuotaTracker();
  }

  function markModelDailyQuotaExhausted(model, retryAfterText = '', retryAfterMs = 0, dailyLimit = 0) {
    normalizeQuotaTracker();
    const m = String(model || geminiModel || DEFAULT_GEMINI_MODEL).replace(/^models\//, '').trim();
    const until = retryAfterMs > 0 ? (Date.now() + retryAfterMs) : (Date.now() + 4 * 3600 * 1000);
    quotaTracker.exhausted[m] = {
      retryAfterText: retryAfterText || 'vài giờ tới',
      retryUntil: until,
      dailyLimit: dailyLimit || 0,
      markedAt: Date.now()
    };
    persistQuotaTracker();
  }

  function clearQuotaTracker() {
    quotaTracker = { dateKey: getTodayKey(), requestsByModel: {}, exhausted: {} };
    persistQuotaTracker();
  }

  function getQuotaStatus() {
    normalizeQuotaTracker();
    const totalReqToday = Object.values(quotaTracker.requestsByModel).reduce((a, b) => a + (Number(b) || 0), 0);
    return {
      dateKey: quotaTracker.dateKey,
      activeModel: geminiModel,
      totalReqToday,
      requestsByModel: { ...quotaTracker.requestsByModel },
      exhausted: { ...quotaTracker.exhausted },
      isActiveExhausted: Boolean(quotaTracker.exhausted[geminiModel])
    };
  }

  function pickNextNonExhaustedModel(excludeSet = new Set()) {
    normalizeQuotaTracker();
    const pool = [];
    const add = (m) => {
      const c = String(m || '').replace(/^models\//, '').trim();
      if (c && !pool.includes(c)) pool.push(c);
    };
    availableModels.forEach(add);
    FALLBACK_GEMINI_MODELS.forEach(add);

    for (const m of pool) {
      if (!m || excludeSet.has(m)) continue;
      if (quotaTracker.exhausted[m] || unavailableModelsSession.has(m)) continue;
      if (m === 'gemini-2.5-flash' && !availableModels.includes(m)) continue;
      return m;
    }
    return '';
  }

  async function sendGeminiGenerateContent({ key, model, parts, maxOutputTokens = 0, timeoutMs = 28000, skipThinkingConfig = false }) {
    const cleanModel = String(model || DEFAULT_GEMINI_MODEL).replace(/^models\//, '').trim();
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent?key=${encodeURIComponent(key)}`;
    const genCfg = { responseMimeType: 'application/json' };
    if (maxOutputTokens > 0) genCfg.maxOutputTokens = maxOutputTokens;

    // Gemini 3.x models default to slow deep reasoning; setting thinkingLevel:'LOW' makes JSON extraction 5x-10x faster!
    const useThinkingLow = !skipThinkingConfig && /^gemini-3/i.test(cleanModel) && !modelsWithoutThinkingConfig.has(cleanModel);
    if (useThinkingLow) {
      genCfg.thinkingConfig = { thinkingLevel: 'LOW' };
    }

    recordGeminiRequestUsage(cleanModel);
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    if (ctrl) activeControllers.add(ctrl);
    let timedOut = false;
    const timer = ctrl ? setTimeout(() => { timedOut = true; ctrl.abort(); }, timeoutMs) : null;

    let res;
    try {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: ctrl ? ctrl.signal : undefined,
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: genCfg
        })
      });
    } catch (netErr) {
      if (timer) clearTimeout(timer);
      if (ctrl) activeControllers.delete(ctrl);
      if (timedOut) {
        const tErr = new Error(`Quá thời gian chờ (${Math.round(timeoutMs / 1000)}s) khi gọi model ${cleanModel}.`);
        tErr.isTimeout = true;
        tErr.isTransient = true;
        tErr.modelTried = cleanModel;
        tErr.httpStatus = 408;
        throw tErr;
      }
      if (netErr && netErr.name === 'AbortError') {
        const aErr = new Error('Đã hủy lượt gọi AI theo yêu cầu.');
        aErr.isAborted = true;
        throw aErr;
      }
      throw netErr;
    }
    if (timer) clearTimeout(timer);
    if (ctrl) activeControllers.delete(ctrl);

    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = (json.error && json.error.message) || `HTTP ${res.status}`;
      // Auto-retry once without thinkingConfig if a model variant rejects it
      if (useThinkingLow && res.status === 400 && /thinking|unknown name/i.test(msg)) {
        modelsWithoutThinkingConfig.add(cleanModel);
        return await sendGeminiGenerateContent({ key, model: cleanModel, parts, maxOutputTokens, timeoutMs, skipThinkingConfig: true });
      }
      const err = new Error(msg);
      err.httpStatus = res.status;
      err.modelTried = cleanModel;
      const retryInfo = parseRetryDurationFromMessage(msg);
      err.retryAfterText = retryInfo.text;
      err.retryAfterMs = retryInfo.ms;
      const limitMatch = msg.match(/limit:\s*(\d+)/i);
      err.dailyLimit = limitMatch ? parseInt(limitMatch[1], 10) : 0;
      err.isRateLimit = (res.status === 429 || /quota|rate|resource_exhausted/i.test(msg));
      err.isDailyQuota = Boolean(
        err.isRateLimit && (
          /per day|per_day|GenerateRequestsPerDay|free_tier_requests.*limit:|daily/i.test(msg)
          || retryInfo.ms >= 10 * 60 * 1000
        )
      );
      if (err.isDailyQuota) {
        markModelDailyQuotaExhausted(cleanModel, retryInfo.text, retryInfo.ms, err.dailyLimit);
      }
      err.isTransient = (!err.isDailyQuota && (res.status === 503 || res.status === 500 || res.status === 502 || res.status === 504 || /high demand|overloaded|temporarily unavailable|try again later|internal error/i.test(msg)));
      err.isModelUnavailable = isModelUnavailableError(res.status, msg);
      if (err.isModelUnavailable) unavailableModelsSession.add(cleanModel);
      err.suggestedModel = extractSuggestedModelFromError(msg);
      throw err;
    }
    return { json, modelUsed: cleanModel };
  }

  async function callGeminiApi({ promptText, youtubeVidId = '', clipSec = 120, explicitKey = '', explicitModel = '' }) {
    const key = (explicitKey || geminiApiKey || '').trim();
    const initialModel = (explicitModel || geminiModel || DEFAULT_GEMINI_MODEL).trim();
    if (!key) throw new Error('Chưa nhập Gemini API Key.');

    const parts = [{ text: promptText }];
    if (youtubeVidId) {
      parts.push({
        file_data: {
          file_uri: `https://www.youtube.com/watch?v=${encodeURIComponent(youtubeVidId)}`
        },
        video_metadata: {
          start_offset: '0s',
          end_offset: `${Math.max(20, Math.min(300, Math.round(clipSec || 120)))}s`
        }
      });
    }

    const reqTimeout = youtubeVidId ? 65000 : 28000;
    let result;
    try {
      result = await sendGeminiGenerateContent({ key, model: initialModel, parts, timeoutMs: reqTimeout });
    } catch (firstErr) {
      if (!firstErr.isModelUnavailable) throw firstErr;
      // Auto-recover if Google deprecated/removed this model for the user's account!
      const liveModels = await fetchAvailableModels(key);
      const candidates = [];
      const addCand = (id) => {
        const c = String(id || '').replace(/^models\//, '').trim();
        if (c && c !== initialModel && !unavailableModelsSession.has(c) && !quotaTracker.exhausted[c] && !candidates.includes(c)) {
          candidates.push(c);
        }
      };
      if (firstErr.suggestedModel) addCand(firstErr.suggestedModel);
      liveModels.forEach(addCand);
      FALLBACK_GEMINI_MODELS.forEach(addCand);

      let lastErr = firstErr;
      for (const cand of candidates.slice(0, 4)) {
        try {
          result = await sendGeminiGenerateContent({ key, model: cand, parts, timeoutMs: reqTimeout });
          geminiModel = result.modelUsed;
          persistConfig();
          break;
        } catch (e2) {
          lastErr = e2;
          if (!e2.isModelUnavailable) throw e2;
        }
      }
      if (!result) throw lastErr;
    }

    const textOut = result.json?.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('\n') || '';
    const parsed = parseJsonLoose(textOut);
    if (!parsed) {
      throw new Error('AI trả về định dạng không đọc được JSON.');
    }
    return parsed;
  }

  async function testGeminiApiKey(key, model = geminiModel) {
    const cleanKey = (key || '').trim();
    if (!cleanKey) throw new Error('Vui lòng dán Gemini API Key trước.');

    // Discover the live models actually available on this API key first (best-effort)
    const discovered = await fetchAvailableModels(cleanKey);
    const requested = (model || geminiModel || DEFAULT_GEMINI_MODEL).replace(/^models\//, '').trim();

    const tryQueue = [];
    const addTry = (id) => {
      const c = String(id || '').replace(/^models\//, '').trim();
      if (c && !tryQueue.includes(c)) tryQueue.push(c);
    };
    addTry(requested);
    discovered.forEach(addTry);
    FALLBACK_GEMINI_MODELS.forEach(addTry);

    const pingParts = [{ text: 'Trả lời JSON: {"ok":true}' }];
    let lastErr = null;
    for (let i = 0; i < Math.min(tryQueue.length, 5); i++) {
      const cand = tryQueue[i];
      try {
        const { modelUsed } = await sendGeminiGenerateContent({
          key: cleanKey,
          model: cand,
          parts: pingParts,
          maxOutputTokens: 32
        });
        setConfig({ apiKey: cleanKey, model: modelUsed });
        return {
          ok: true,
          model: modelUsed,
          autoSwitched: modelUsed !== requested,
          availableModels: getAvailableModels()
        };
      } catch (err) {
        lastErr = err;
        if (err && err.isModelUnavailable) {
          if (err.suggestedModel && !tryQueue.includes(err.suggestedModel)) {
            tryQueue.splice(i + 1, 0, err.suggestedModel);
          }
          continue;
        }
        throw err;
      }
    }
    throw lastErr || new Error('Không tìm được model Gemini khả dụng cho API Key này.');
  }

  // ---- 2-Layer Verification & Single-Video AI Scan (Text / Direct Video / Smart Escalation) ----
  async function verifyAndNormalizeAiOutput(parsed, { scannedVideo, vidId, model }) {
    const extractor = window.HyuStoryExtractor;
    const rawName = (parsed && parsed.story_name ? String(parsed.story_name) : '').trim();
    const altNames = Array.isArray(parsed?.alt_names)
      ? parsed.alt_names.map(x => String(x || '').trim()).filter(Boolean).slice(0, 5)
      : [];
    const confidence = ['high', 'medium', 'low'].includes(parsed?.confidence) ? parsed.confidence : 'low';
    const evidence = String(parsed?.evidence || '').trim().slice(0, 220);
    const rejectionReason = String(parsed?.rejection_reason || '').trim().slice(0, 180);
    const directLinks = Array.isArray(parsed?.direct_links)
      ? parsed.direct_links.map(u => String(u || '').trim()).filter(u => u && (!extractor || !extractor.isSpamOrNonStoryUrl(u, 'truyen manga')))
      : [];

    // Layer 1: AI explicit real-title verification flag
    const aiSaysReal = Boolean(parsed && parsed.is_real_story_title === true && rawName);

    // Layer 2: Cross-check with AniList + Anti-Clickbait Filter
    let aniListHit = null;
    if (aiSaysReal && extractor && typeof extractor.lookupAniList === 'function') {
      aniListHit = await extractor.lookupAniList(rawName);
      if (!aniListHit && altNames[0]) {
        aniListHit = await extractor.lookupAniList(altNames[0]);
      }
    }

    const plausible = aiSaysReal && (!extractor || extractor.isPlausibleRealStoryTitle(rawName, {
      verifiedByAniList: Boolean(aniListHit),
      fromExplicitLabel: false
    }));

    // Keep ONLY if verified as a genuine story title (confidence high/medium OR AniList matched!)
    const verified = Boolean(plausible && (confidence === 'high' || confidence === 'medium' || Boolean(aniListHit)));

    return sanitizeCacheEntry({
      vidId,
      title: verified ? rawName : '',
      rawCandidate: rawName,
      altNames: verified ? altNames : [],
      verified,
      confidence: verified ? (aniListHit ? 'high' : confidence) : 'low',
      evidence: evidence || (verified ? (scannedVideo ? 'AI nhận diện từ nội dung video' : 'AI nhận diện từ mô tả & bình luận') : ''),
      rejectionReason: verified ? '' : (rejectionReason || (!aiSaysReal ? 'AI xác nhận không phải tên truyện thật (câu tiêu đề/tóm tắt)' : 'Chưa đủ độ tin cậy để giữ lại')),
      scannedVideo: Boolean(scannedVideo),
      directLinks,
      aniList: aniListHit || null,
      model: model || geminiModel,
      updatedAt: Date.now()
    }, vidId);
  }

  async function scanVideoWithGemini({
    vidId,
    title = '',
    channel = '',
    description = '',
    comments = [],
    ownerChannelId = '',
    seconds = 0,
    mode = 'smart' // 'smart' | 'text' | 'video'
  }) {
    if (!isConfigured()) {
      throw new Error('Chưa cài đặt Gemini API Key.');
    }

    const clipLen = seconds > 0 ? Math.min(seconds, videoClipSec) : videoClipSec;
    const commentsDigest = buildRankedCommentsDigest(comments, ownerChannelId, 42);

    const runPass = async (includeVideo) => {
      const promptText = buildGeminiStoryPrompt({
        title,
        channel,
        description,
        commentsDigest,
        includeVideo,
        clipSec: clipLen
      });
      const parsed = await callGeminiApi({
        promptText,
        youtubeVidId: includeVideo ? vidId : '',
        clipSec: clipLen
      });
      return await verifyAndNormalizeAiOutput(parsed, {
        scannedVideo: includeVideo,
        vidId,
        model: geminiModel
      });
    };

    let finalRes;
    if (mode === 'video') {
      try {
        finalRes = await runPass(true);
      } catch (vidErr) {
        // If private/unlisted video rejected by Gemini YouTube loader, gracefully fall back to text+comments!
        if (!vidErr.isRateLimit && /private|unavailable|video|file_uri|not found|access/i.test(vidErr.message || '')) {
          finalRes = await runPass(false);
          finalRes.evidence = (finalRes.evidence ? finalRes.evidence + ' • ' : '') + '(Video không công khai nên quét qua mô tả & bình luận)';
        } else {
          throw vidErr;
        }
      }
    } else if (mode === 'text') {
      finalRes = await runPass(false);
    } else {
      // SMART ESCALATION: Step 1 cheap text+comments; if not verified high-confidence -> Step 2 watch video!
      finalRes = await runPass(false);
      if (!finalRes.verified || finalRes.confidence !== 'high') {
        try {
          const videoRes = await runPass(true);
          if (videoRes.verified || !finalRes.verified) {
            finalRes = videoRes;
          }
        } catch (escErr) {
          // Keep text result gracefully if video escalation hits private video or temporary error
          if (escErr.isRateLimit || escErr.isDailyQuota) throw escErr;
        }
      }
    }

    setCachedResult(vidId, finalRes);
    return finalRes;
  }

  // ---- Multi-Video Batch Text Scanner (Pack up to 8 videos in 1 Gemini request -> 8x Free Tier Quota!) ----
  function buildGeminiMultiVideoPrompt(videoItems = []) {
    const payloadBlocks = videoItems.map((it, idx) => {
      const digest = buildRankedCommentsDigest(it.comments || [], it.ownerChannelId || '', 8);
      return `=== VIDEO #${idx + 1} | vid_id: "${it.vidId}" ===
- Kênh: ${it.channel || 'Không rõ'}
- Tiêu đề: ${it.title || ''}
- Mô tả: ${String(it.description || '(Trống)').slice(0, 450)}
- Bình luận:
${digest.slice(0, 750)}`;
    }).join('\n\n');

    return `Bạn là chuyên gia nhận diện và XÁC THỰC tên truyện tranh (Manga / Manhua / Manhwa / Tiểu thuyết / Anime) từ nhiều video review YouTube cùng lúc.

QUY TẮC XÁC THỰC NGHIÊM NGẶT:
1. CHỈ đặt "is_real_story_title": true nếu xác định được ĐÚNG TÊN TÁC PHẨM CÓ THẬT (ví dụ: "Võ Luyện Đỉnh Phong", "Toàn Trí Độc Giả", "Solo Leveling", "Bắc Kiếm Giang Hồ"...).
2. TUYỆT ĐỐI KHÔNG lấy câu tiêu đề câu view/tóm tắt nội dung (ví dụ: "Thanh niên bị bạn gái phản bội...", "MC revenge mode on") -> PHẢI đặt "is_real_story_title": false và "story_name": "".
3. Không lấy tên kênh YouTube, không kèm "Review", "Full Bộ", "Chap 1-50".
4. Liệt kê tên khác (Anh/Nhật/Hàn/Việt) vào "alt_names". Chỉ nhặt link đọc truyện THẬT vào "direct_links" (bỏ Facebook/TikTok/YouTube/Shopee/Discord).
5. Trả về đúng đủ ${videoItems.length} phần tử khớp chính xác từng "vid_id" đã cho!

DANH SÁCH ${videoItems.length} VIDEO:
${payloadBlocks}

Trả về DUY NHẤT 1 JSON hợp lệ dạng:
{
  "results": [
    {
      "vid_id": "ID video khớp chính xác",
      "is_real_story_title": true hoặc false,
      "story_name": "Tên truyện chuẩn (hoặc \"\" nếu không chắc)",
      "alt_names": ["Tên khác nếu biết"],
      "confidence": "high" | "medium" | "low",
      "evidence": "Giải thích ngắn gọn tối đa 1 câu nguồn tìm thấy tên",
      "rejection_reason": "Lý do nếu false",
      "direct_links": ["URL web đọc truyện thật nếu có"]
    }
  ]
}`;
  }

  async function scanTextBatchWithGemini(videoItems = []) {
    if (!isConfigured()) throw new Error('Chưa cài đặt Gemini API Key.');
    if (!Array.isArray(videoItems) || videoItems.length === 0) return [];
    if (videoItems.length === 1) {
      const single = await scanVideoWithGemini({ ...videoItems[0], mode: 'text' });
      return [single];
    }

    const promptText = buildGeminiMultiVideoPrompt(videoItems);
    const parsed = await callGeminiApi({ promptText });
    const rawList = Array.isArray(parsed)
      ? parsed
      : (Array.isArray(parsed?.results) ? parsed.results : (Array.isArray(parsed?.items) ? parsed.items : null));

    if (!rawList || rawList.length === 0) {
      throw new Error('BATCH_PARSE_FALLBACK');
    }

    const byVidId = new Map();
    rawList.forEach((row, idx) => {
      if (!row || typeof row !== 'object') return;
      const id = String(row.vid_id || row.vidId || '').trim();
      if (id) byVidId.set(id, row);
      else if (videoItems[idx]) byVidId.set(videoItems[idx].vidId, row);
    });

    // Verify all batch items in PARALLEL (cuts 8x AniList round-trips from ~16s down to <1s!)
    const out = await Promise.all(videoItems.map(async (item, i) => {
      const rawRow = byVidId.get(item.vidId) || rawList[i] || { is_real_story_title: false, story_name: '', confidence: 'low' };
      const normalized = await verifyAndNormalizeAiOutput(rawRow, {
        scannedVideo: false,
        vidId: item.vidId,
        model: geminiModel
      });
      setCachedResult(item.vidId, normalized);
      return normalized;
    }));
    return out;
  }

  // ---- Instant Quick Aggregation (0ms, Zero AI Quota) ----
  // Extracts verified/high-confidence story titles from manual overrides + AI cache + cached YT descriptions + clean real titles
  function runQuickStoryAggregation(allVideoEntries = [], ytDetailCacheMap = null) {
    const extractor = window.HyuStoryExtractor;
    if (!extractor) return { indexed: 0, totalStories: 0 };
    let newlyIndexed = 0;

    for (const entry of allVideoEntries) {
      const v = entry.video;
      if (!v || !v.vid_id) continue;
      const vidId = v.vid_id;

      // Skip if already pinned manually or verified by AI
      if (extractor.getManualOverride(vidId)?.title) continue;
      if (aiStoryCache[vidId]?.verified) continue;

      const ytDet = ytDetailCacheMap && ytDetailCacheMap.get ? ytDetailCacheMap.get(vidId) : null;
      const desc = (ytDet && ytDet.description) || v.desc || '';
      const ext = extractor.extractStoryFromVideo({
        vidId,
        title: v.title || '',
        description: desc,
        comments: []
      });

      // Strict verification for Quick Aggregation: ONLY accept explicit description labels OR clean plausible titles (NO clickbait!)
      let accepted = false;
      if (ext.source === 'description' && extractor.isPlausibleRealStoryTitle(ext.title, { fromExplicitLabel: true })) {
        accepted = true;
      } else if (ext.source === 'title' && ext.title && extractor.isPlausibleRealStoryTitle(ext.title, { fromExplicitLabel: false })) {
        // Extra safety for raw titles: must be concise (<= 55 chars, <= 8 words) so clickbait summaries stay out!
        const words = extractor.normalizeStoryMatchKey(ext.title).split(' ').filter(Boolean).length;
        if (ext.title.length <= 55 && words >= 2 && words <= 8) {
          accepted = true;
        }
      }

      if (accepted && ext.title) {
        quickStoryIndex[vidId] = {
          title: ext.title,
          altNames: ext.altNames || [],
          verified: ext.source === 'description',
          source: ext.source,
          directLinks: (ext.videoLinks || []).map(l => l.url),
          updatedAt: Date.now()
        };
        newlyIndexed++;
      }
    }

    persistQuickIndex();
    const catalog = buildAggregatedStoryCatalog(allVideoEntries, ytDetailCacheMap);
    return { indexed: newlyIndexed, totalStories: catalog.length };
  }

  // ---- Build Unified Aggregated Story Catalog (Memoized! Groups ALL Videos Sharing the Same Story!) ----
  function buildAggregatedStoryCatalog(allVideoEntries = [], ytDetailCacheMap = null) {
    const extractor = window.HyuStoryExtractor;
    if (!extractor) return [];

    // Fast O(1) memoization key so repeated badge/filter/search/expand calls cost 0.01ms instead of 25-50ms!
    const nEntries = Array.isArray(allVideoEntries) ? allVideoEntries.length : 0;
    const allOv = typeof extractor.getAllOverrides === 'function' ? extractor.getAllOverrides() : {};
    let ovMaxTs = 0;
    const ovKeys = Object.keys(allOv);
    for (let i = 0; i < ovKeys.length; i++) {
      const ts = Number(allOv[ovKeys[i]]?.updatedAt) || 0;
      if (ts > ovMaxTs) ovMaxTs = ts;
    }
    const firstId = nEntries > 0 ? (allVideoEntries[0]?.video?.vid_id || '') : '';
    const midId = nEntries > 2 ? (allVideoEntries[nEntries >> 1]?.video?.vid_id || '') : '';
    const lastId = nEntries > 1 ? (allVideoEntries[nEntries - 1]?.video?.vid_id || '') : '';
    const firstRepo = nEntries > 0 ? (allVideoEntries[0]?.repoKey || '') : '';
    const lastRepo = nEntries > 1 ? (allVideoEntries[nEntries - 1]?.repoKey || '') : '';
    const ytSize = ytDetailCacheMap && typeof ytDetailCacheMap.size === 'number' ? ytDetailCacheMap.size : 0;
    const sig = `${catalogCacheVersion}|${nEntries}|${firstRepo}:${firstId}|${midId}|${lastRepo}:${lastId}|${ovKeys.length}:${ovMaxTs}|${ytSize}`;
    if (memoCatalogMap.has(sig)) {
      return memoCatalogMap.get(sig);
    }

    // Group map + alias -> groupKey lookup so "Võ Luyện Đỉnh Phong" and "Martial Peak" merge into 1 Story Group!
    const groups = new Map();
    const aliasToGroupKey = new Map();

    const findExistingGroupKey = (keys) => {
      for (const k of keys) {
        if (k && aliasToGroupKey.has(k)) return aliasToGroupKey.get(k);
      }
      return '';
    };

    for (const entry of allVideoEntries) {
      const v = entry.video;
      const repoKey = entry.repoKey;
      const repoName = entry.repoName || repoKey;
      if (!v || !v.vid_id) continue;
      const vidId = v.vid_id;

      const ov = extractor.getManualOverride(vidId);
      const ai = aiStoryCache[vidId];
      const qx = quickStoryIndex[vidId];
      const ytDet = ytDetailCacheMap && ytDetailCacheMap.get ? ytDetailCacheMap.get(vidId) : null;

      let storyTitle = '';
      let altNames = [];
      let verified = false;
      let sourceKind = '';
      let evidence = '';
      let aniList = null;
      let directLinks = [];
      let updatedAt = 0;

      if (ov && ov.title) {
        storyTitle = ov.title.trim();
        verified = true;
        sourceKind = 'manual';
        evidence = 'Bạn đã ghim thủ công';
        if (ov.link) directLinks.push(ov.link);
        updatedAt = ov.updatedAt || 0;
      } else if (ai && ai.verified && ai.title) {
        storyTitle = ai.title.trim();
        altNames = Array.isArray(ai.altNames) ? ai.altNames.slice() : [];
        verified = true;
        sourceKind = ai.scannedVideo ? 'ai_video' : 'ai_text';
        evidence = ai.evidence || '';
        aniList = ai.aniList || null;
        if (Array.isArray(ai.directLinks)) directLinks.push(...ai.directLinks);
        updatedAt = ai.updatedAt || 0;
      } else if (qx && qx.title) {
        storyTitle = qx.title.trim();
        altNames = Array.isArray(qx.altNames) ? qx.altNames.slice() : [];
        verified = Boolean(qx.verified);
        sourceKind = qx.source === 'description' ? 'description' : 'quick';
        if (Array.isArray(qx.directLinks)) directLinks.push(...qx.directLinks);
        updatedAt = qx.updatedAt || 0;
      } else if (ytDet && ytDet.description) {
        const ext = extractor.extractStoryFromVideo({ vidId, title: v.title, description: ytDet.description });
        if (ext.source === 'description' && ext.title && extractor.isPlausibleRealStoryTitle(ext.title, { fromExplicitLabel: true })) {
          storyTitle = ext.title;
          altNames = ext.altNames || [];
          verified = true;
          sourceKind = 'description';
          directLinks.push(...(ext.videoLinks || []).map(l => l.url));
        }
      }

      if (!storyTitle) continue;

      const primaryKey = extractor.normalizeStoryMatchKey(storyTitle);
      if (!primaryKey) continue;

      const allAliasKeys = [
        primaryKey,
        ...altNames.map(a => extractor.normalizeStoryMatchKey(a)),
        aniList?.romaji ? extractor.normalizeStoryMatchKey(aniList.romaji) : '',
        aniList?.english ? extractor.normalizeStoryMatchKey(aniList.english) : ''
      ].filter(k => k && k.length >= 3);

      let gKey = findExistingGroupKey(allAliasKeys) || primaryKey;
      let grp = groups.get(gKey);
      if (!grp) {
        grp = {
          key: gKey,
          title: storyTitle,
          altNames: [],
          altKeySet: new Set([primaryKey]),
          coverUrl: '',
          fallbackThumb: v.thumb_high || v.thumb || '',
          verified: false,
          aniListVerified: false,
          aniListUrl: '',
          statusLabel: '',
          chapters: null,
          externalLinks: [],
          directLinks: [],
          directLinkSet: new Set(),
          hasAi: false,
          hasAiVideo: false,
          hasManual: false,
          evidences: [],
          videos: [],
          videoIdSet: new Set(),
          repoKeys: [],
          repoKeySet: new Set(),
          totalSeconds: 0,
          updatedAt: 0
        };
        groups.set(gKey, grp);
      }

      allAliasKeys.forEach(ak => aliasToGroupKey.set(ak, gKey));

      // Prefer manual or verified AI Vietnamese title as display title
      if (sourceKind === 'manual' || (verified && !grp.verified)) {
        grp.title = storyTitle;
      }
      if (verified) grp.verified = true;
      if (sourceKind === 'manual') grp.hasManual = true;
      if (sourceKind === 'ai_text' || sourceKind === 'ai_video') grp.hasAi = true;
      if (sourceKind === 'ai_video') grp.hasAiVideo = true;
      if (evidence && grp.evidences.length < 2 && !grp.evidences.includes(evidence)) {
        grp.evidences.push(evidence);
      }
      if (updatedAt > grp.updatedAt) grp.updatedAt = updatedAt;

      const addAlt = (a) => {
        const clean = (a || '').trim();
        if (!clean) return;
        const ak = extractor.normalizeStoryMatchKey(clean);
        if (!ak || grp.altKeySet.has(ak)) return;
        grp.altKeySet.add(ak);
        grp.altNames.push(clean);
      };
      addAlt(storyTitle);
      altNames.forEach(addAlt);

      if (aniList) {
        if (aniList.siteUrl) {
          grp.aniListVerified = true;
          grp.verified = true;
          grp.aniListUrl = aniList.siteUrl;
        }
        if (aniList.coverUrl && !grp.coverUrl) grp.coverUrl = aniList.coverUrl;
        if (aniList.statusLabel && !grp.statusLabel) grp.statusLabel = aniList.statusLabel;
        if (aniList.chapters && !grp.chapters) grp.chapters = aniList.chapters;
        addAlt(aniList.english);
        addAlt(aniList.romaji);
        addAlt(aniList.native);
        (aniList.externalLinks || []).forEach(el => {
          if (el && el.url && !grp.externalLinks.some(x => x.url === el.url)) {
            grp.externalLinks.push(el);
          }
        });
      }

      directLinks.forEach(u => {
        const norm = String(u || '').replace(/\/+$/, '').toLowerCase();
        if (norm && !grp.directLinkSet.has(norm)) {
          grp.directLinkSet.add(norm);
          let dom = u;
          try { dom = new URL(u).hostname.replace(/^www\./, ''); } catch (e) {}
          grp.directLinks.push({ url: u, domain: dom });
        }
      });

      if (!grp.videoIdSet.has(vidId)) {
        grp.videoIdSet.add(vidId);
        grp.videos.push({
          ...v,
          _repoKey: repoKey,
          _repoName: repoName,
          _storySource: sourceKind
        });
        grp.totalSeconds += (v.seconds || 0);
      }
      if (repoKey && !grp.repoKeySet.has(repoKey)) {
        grp.repoKeySet.add(repoKey);
        grp.repoKeys.push(repoKey);
      }
    }

    const list = Array.from(groups.values()).map(g => {
      g.videos.sort((a, b) => (b.seconds || 0) - (a.seconds || 0));
      return {
        key: g.key,
        title: g.title,
        altNames: g.altNames.filter(a => extractor.normalizeStoryMatchKey(a) !== extractor.normalizeStoryMatchKey(g.title)),
        coverUrl: g.coverUrl || g.fallbackThumb,
        verified: g.verified,
        aniListVerified: g.aniListVerified,
        aniListUrl: g.aniListUrl,
        statusLabel: g.statusLabel,
        chapters: g.chapters,
        externalLinks: g.externalLinks,
        directLinks: g.directLinks,
        searchLinks: extractor.buildSmartSearchLinks(g.title),
        hasAi: g.hasAi,
        hasAiVideo: g.hasAiVideo,
        hasManual: g.hasManual,
        evidence: g.evidences[0] || '',
        videos: g.videos,
        repoKeys: g.repoKeys,
        totalSeconds: g.totalSeconds,
        updatedAt: g.updatedAt
      };
    });

    list.sort((a, b) => {
      if (b.videos.length !== a.videos.length) return b.videos.length - a.videos.length;
      if (b.verified !== a.verified) return b.verified ? 1 : -1;
      return b.totalSeconds - a.totalSeconds;
    });
    if (memoCatalogMap.size >= 16) {
      const oldestKey = memoCatalogMap.keys().next().value;
      if (oldestKey !== undefined) memoCatalogMap.delete(oldestKey);
    }
    memoCatalogMap.set(sig, list);
    return list;
  }

  function findRelatedVideosForStory(storyTitle, altNames = [], excludeVidId = '', allVideoEntries = [], ytDetailCacheMap = null) {
    const extractor = window.HyuStoryExtractor;
    if (!extractor || !storyTitle) return [];
    const targetKeys = new Set([
      extractor.normalizeStoryMatchKey(storyTitle),
      ...(altNames || []).map(a => extractor.normalizeStoryMatchKey(a))
    ].filter(k => k && k.length >= 3));
    if (targetKeys.size === 0) return [];

    const catalog = buildAggregatedStoryCatalog(allVideoEntries, ytDetailCacheMap);
    for (const grp of catalog) {
      const grpKeys = [
        extractor.normalizeStoryMatchKey(grp.title),
        ...(grp.altNames || []).map(a => extractor.normalizeStoryMatchKey(a))
      ];
      if (grpKeys.some(k => targetKeys.has(k))) {
        return grp.videos.filter(v => v.vid_id !== excludeVidId);
      }
    }
    return [];
  }

  function getQuickIndexCount() {
    return Object.keys(quickStoryIndex).length;
  }

  function clearQuickIndex() {
    quickStoryIndex = {};
    persistQuickIndex();
  }

  window.HyuAiScanner = {
    isConfigured,
    getConfig,
    setConfig,
    getAvailableModels,
    fetchAvailableModels,
    getQuotaStatus,
    markModelDailyQuotaExhausted,
    pickNextNonExhaustedModel,
    clearQuotaTracker,
    abortActiveRequests,
    testGeminiApiKey,
    scanVideoWithGemini,
    scanTextBatchWithGemini,
    sanitizeCacheEntry,
    getCachedResult,
    setCachedResult,
    hydrateAiCacheFromCloud,
    hydrateFromIdb,
    flushStorage,
    onHydrated,
    getStorageHealth,
    getAllAiResults,
    clearAiCache,
    clearAiCacheForVideos,
    getVideoScanStatus,
    isVideoAlreadyScanned,
    getRepoScanSummary,
    runQuickStoryAggregation,
    buildAggregatedStoryCatalog,
    findRelatedVideosForStory,
    getQuickIndexCount,
    clearQuickIndex
  };
})();
