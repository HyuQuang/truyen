/* ==========================================================================
   HYU MULTIVERSE — LONG-FORM DEEP SEARCH ENGINE & CHANNEL BATCH QUICK-ADD
   - Module A: Vietnamese Normalizer, Full-Story Detector, Duration Chips &
               Single-Write Batch Saver (with YouTube Bridge / Unsynced Sync)
   - Module B: window.HyuChannelBatch — Channel Batch Quick-Add Importer +
               Deep Channel Scanner (+250 / up to 1000 videos, cancellable)
   - Module C: window.HyuLongSearch — 3-Engine Long-Form Deep Search Hub:
               1) Global YouTube Long-Form (>20m) + Companion "full trọn bộ"
                  Expansion + 15-min In-Memory Cache + Quota Fallback Switcher
               2) Saved Channels Cross-Scan (1 Quota Unit / 50 videos!)
               3) Instant 0-Quota All-Repos Vault Search (with AI Story Titles)
   - Security: 100% escaped HTML/attributes, safeHttpUrl(), event delegation
               (zero inline untrusted JS interpolation), prefers-reduced-motion
   - Styling:  100% aligned with css/long-search.css (.ls-* Celestial Frosted
               Cinema shell, luminous duration tiers, mobile bottom-sheet)
   ========================================================================== */
(function () {
  'use strict';

  // ========================================================================
  // 0. SAFE FALLBACKS & SHARED VAULT API RESOLVER
  // ========================================================================
  function fallbackEscapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fallbackEscapeAttr(str) {
    return fallbackEscapeHtml(str)
      .replace(/`/g, '&#96;')
      .replace(/\r/g, '&#13;')
      .replace(/\n/g, '&#10;');
  }

  function fallbackSafeHttpUrl(url, fallback) {
    const fb = fallback === undefined ? '#' : fallback;
    if (!url || typeof url !== 'string') return fb;
    const trimmed = url.trim();
    if (!trimmed) return fb;
    try {
      const parsed = new URL(trimmed, window.location.origin);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.href;
      }
    } catch (e) {}
    return fb;
  }

  function getVaultApi() {
    return (window.HyuVaultApi && typeof window.HyuVaultApi === 'object')
      ? window.HyuVaultApi
      : {};
  }

  function escHtml(str) {
    const a = getVaultApi();
    if (typeof a.escapeHtml === 'function') return a.escapeHtml(str);
    if (typeof window.escapeHtml === 'function') return window.escapeHtml(str);
    return fallbackEscapeHtml(str);
  }

  function escAttr(str) {
    const a = getVaultApi();
    if (typeof a.escapeAttr === 'function') return a.escapeAttr(str);
    if (typeof window.escapeAttr === 'function') return window.escapeAttr(str);
    return fallbackEscapeAttr(str);
  }

  function safeUrl(url, fallback) {
    const a = getVaultApi();
    if (typeof a.safeHttpUrl === 'function') return a.safeHttpUrl(url, fallback);
    if (typeof window.safeHttpUrl === 'function') return window.safeHttpUrl(url, fallback);
    return fallbackSafeHttpUrl(url, fallback);
  }

  function notifyToast(msg, icon) {
    const a = getVaultApi();
    if (typeof a.showToast === 'function') return a.showToast(msg, icon || '✨');
    if (typeof window.showToast === 'function') return window.showToast(msg, icon || '✨');
  }

  function apiGetContentRepoKeys() {
    const a = getVaultApi();
    if (typeof a.getContentRepoKeys === 'function') return a.getContentRepoKeys() || [];
    if (typeof window.getContentRepoKeys === 'function') return window.getContentRepoKeys() || [];
    return [];
  }

  function apiGetRepoMeta(key) {
    if (!key) return null;
    const a = getVaultApi();
    if (typeof a.getRepoMeta === 'function') {
      try {
        const direct = a.getRepoMeta(key);
        if (direct && typeof direct === 'object') {
          if (direct.type || direct.name) return direct;
          if (direct[key]) return direct[key];
        }
      } catch (e) {}
      try {
        const all = a.getRepoMeta();
        if (all && typeof all === 'object' && all[key]) return all[key];
      } catch (e) {}
    }
    if (window.repoMeta && window.repoMeta[key]) return window.repoMeta[key];
    return null;
  }

  function apiGetRepoData(repoKey) {
    const a = getVaultApi();
    if (typeof a.getRepoData === 'function') return a.getRepoData(repoKey) || [];
    if (typeof window.getRepoData === 'function') return window.getRepoData(repoKey) || [];
    return [];
  }

  function apiSaveRepoData(repoKey, data, silentToast) {
    const a = getVaultApi();
    if (typeof a.saveRepoData === 'function') return a.saveRepoData(repoKey, data, silentToast);
    if (typeof window.saveRepoData === 'function') return window.saveRepoData(repoKey, data, silentToast);
  }

  function apiBuildSavedVideoMatcher() {
    const a = getVaultApi();
    if (typeof a.buildSavedVideoMatcher === 'function') return a.buildSavedVideoMatcher();
    if (typeof window.buildSavedVideoMatcher === 'function') return window.buildSavedVideoMatcher();
    const ids = new Set();
    const titles = new Set();
    apiGetContentRepoKeys().forEach((k) => {
      const m = apiGetRepoMeta(k);
      if (!m || m.type !== 'video') return;
      apiGetRepoData(k).forEach((v) => {
        if (!v) return;
        if (v.vid_id) ids.add(v.vid_id);
        const nt = normalizeVietnameseText(v.title);
        if (nt.length >= 12) titles.add(nt);
      });
    });
    return {
      ids,
      titles,
      has(v) {
        if (!v) return false;
        if (v.vid_id && ids.has(v.vid_id)) return true;
        const nt = normalizeVietnameseText(v.title);
        return nt.length >= 12 && titles.has(nt);
      }
    };
  }

  function apiYtFetchPublic(endpoint, params) {
    const a = getVaultApi();
    if (typeof a.ytApiFetchPublic === 'function') return a.ytApiFetchPublic(endpoint, params);
    if (typeof window.ytApiFetchPublic === 'function') return window.ytApiFetchPublic(endpoint, params);
    return Promise.reject(new Error('YouTube Data API chưa sẵn sàng.'));
  }

  function apiNormalizeLiveVideo(vItem, fallbackChannelName) {
    const a = getVaultApi();
    if (typeof a.normalizeLiveYouTubeVideo === 'function') {
      return a.normalizeLiveYouTubeVideo(vItem, fallbackChannelName);
    }
    if (typeof window.normalizeLiveYouTubeVideo === 'function') {
      return window.normalizeLiveYouTubeVideo(vItem, fallbackChannelName);
    }
    const sn = (vItem && vItem.snippet) || {};
    const st = (vItem && vItem.statistics) || {};
    const cd = (vItem && vItem.contentDetails) || {};
    const sec = parseIsoDurationFallback(cd.duration || '');
    const vid = (vItem && vItem.id) || '';
    return {
      vid_id: vid,
      title: sn.title || 'Video YouTube',
      channel: sn.channelTitle || fallbackChannelName || 'YouTube',
      channelId: sn.channelId || '',
      duration: sec > 0 ? formatDurationHms(sec) : '00:00',
      seconds: sec,
      link: `https://www.youtube.com/watch?v=${encodeURIComponent(vid)}`,
      thumb: (sn.thumbnails && (sn.thumbnails.medium?.url || sn.thumbnails.high?.url)) || `https://img.youtube.com/vi/${encodeURIComponent(vid)}/mqdefault.jpg`,
      thumb_high: (sn.thumbnails && (sn.thumbnails.high?.url || sn.thumbnails.medium?.url)) || `https://img.youtube.com/vi/${encodeURIComponent(vid)}/hqdefault.jpg`,
      genre: 'Review Truyện',
      desc: sn.description || '',
      publishedAt: sn.publishedAt || '',
      viewCount: st.viewCount !== undefined ? Number(st.viewCount) : null,
      likeCount: st.likeCount !== undefined ? Number(st.likeCount) : null,
      isLiveNow: sn.liveBroadcastContent === 'live',
      isUpcoming: sn.liveBroadcastContent === 'upcoming',
      isShort: sec > 0 && sec <= 65
    };
  }

  function apiFetchChannelLiveUploads(chName, opts) {
    const a = getVaultApi();
    if (typeof a.fetchChannelLiveUploads === 'function') return a.fetchChannelLiveUploads(chName, opts);
    if (typeof window.fetchChannelLiveUploads === 'function') return window.fetchChannelLiveUploads(chName, opts);
    return Promise.resolve({ ok: false, error: 'Chưa kết nối hàm tải video của kênh.' });
  }

  function apiGetEffectiveSaveTargetRepo() {
    const a = getVaultApi();
    if (typeof a.getEffectiveLiveSaveTargetRepo === 'function') return a.getEffectiveLiveSaveTargetRepo();
    if (typeof window.getEffectiveLiveSaveTargetRepo === 'function') return window.getEffectiveLiveSaveTargetRepo();
    const first = getVideoRepos()[0];
    return first ? first.key : 'manhua_review';
  }

  function apiSetLiveSaveTargetRepo(key) {
    const a = getVaultApi();
    if (typeof a.setLiveSaveTargetRepo === 'function') {
      try { a.setLiveSaveTargetRepo(key); } catch (e) {}
    }
  }

  function apiGetChannelDirCache() {
    const a = getVaultApi();
    if (typeof a.getChannelDirCache === 'function') return a.getChannelDirCache() || {};
    if (window.channelDirCache && typeof window.channelDirCache === 'object') return window.channelDirCache;
    return {};
  }

  function apiGetLiveChannelVideosCache() {
    const a = getVaultApi();
    if (typeof a.getLiveChannelVideosCache === 'function') return a.getLiveChannelVideosCache();
    if (window.liveChannelVideosCache instanceof Map) return window.liveChannelVideosCache;
    return new Map();
  }

  function apiGetLiveVideoObjLookup() {
    const a = getVaultApi();
    if (typeof a.getLiveVideoObjLookup === 'function') return a.getLiveVideoObjLookup();
    if (window.liveVideoObjLookup instanceof Map) return window.liveVideoObjLookup;
    return new Map();
  }

  function apiGetDeletedItemIdsByRepo() {
    const a = getVaultApi();
    if (typeof a.getDeletedItemIdsByRepo === 'function') return a.getDeletedItemIdsByRepo() || {};
    if (window.deletedItemIdsByRepo && typeof window.deletedItemIdsByRepo === 'object') return window.deletedItemIdsByRepo;
    return {};
  }

  function apiSaveDeletedItemIds() {
    const a = getVaultApi();
    if (typeof a.saveDeletedItemIdsToStorageAndCloud === 'function') return a.saveDeletedItemIdsToStorageAndCloud();
    if (typeof window.saveDeletedItemIdsToStorageAndCloud === 'function') return window.saveDeletedItemIdsToStorageAndCloud();
  }

  function apiOpenVideoModal(video, rank) {
    if (!video) return;
    const lookup = apiGetLiveVideoObjLookup();
    if (lookup && typeof lookup.set === 'function' && video.vid_id) {
      lookup.set(video.vid_id, video);
    }
    const a = getVaultApi();
    if (typeof a.openVideoModal === 'function') {
      a.openVideoModal(video, rank);
    } else if (typeof window.openVideoModal === 'function') {
      window.openVideoModal(video, rank);
    }
    // Ensure Video Preview Modal always stacks above Long Search / Channel Batch modals
    const vOv = document.getElementById('modalVideoOverlay');
    if (vOv) vOv.style.zIndex = '185';
  }

  function apiOpenLiveChannelView(chName, channelId) {
    const a = getVaultApi();
    if (typeof a.openLiveChannelView === 'function') return a.openLiveChannelView(chName, channelId);
    if (typeof window.openFullChannelPageOnWeb === 'function') return window.openFullChannelPageOnWeb(chName, channelId);
  }

  function apiRefreshYtUnsyncedUi() {
    const a = getVaultApi();
    if (typeof a.refreshYtUnsyncedUi === 'function') return a.refreshYtUnsyncedUi();
    if (typeof window.refreshYtUnsyncedUi === 'function') return window.refreshYtUnsyncedUi();
  }

  function apiAutoPushSavedVideo(targetRepoKey, videoObj, opts) {
    const a = getVaultApi();
    if (typeof a.autoPushSavedVideoToYouTube === 'function') return a.autoPushSavedVideoToYouTube(targetRepoKey, videoObj, opts);
    if (typeof window.autoPushSavedVideoToYouTube === 'function') return window.autoPushSavedVideoToYouTube(targetRepoKey, videoObj, opts);
    return Promise.resolve({ skipped: true });
  }

  function apiRenderChannelRail() {
    const a = getVaultApi();
    if (typeof a.renderChannelRail === 'function') return a.renderChannelRail();
    if (typeof window.renderChannelRail === 'function') return window.renderChannelRail();
  }

  function apiRenderActiveChannelPanel() {
    const a = getVaultApi();
    if (typeof a.renderActiveChannelPanel === 'function') return a.renderActiveChannelPanel();
    if (typeof window.renderActiveChannelPanel === 'function') return window.renderActiveChannelPanel();
  }

  function apiGetActiveLiveChannelName() {
    const a = getVaultApi();
    if (typeof a.getActiveLiveChannelName === 'function') return a.getActiveLiveChannelName() || '';
    if (typeof window.activeLiveChannelName === 'string') return window.activeLiveChannelName;
    return '';
  }

  function apiHasYouTubeApiReady() {
    const a = getVaultApi();
    if (typeof a.hasYouTubeApiReady === 'function') return Boolean(a.hasYouTubeApiReady());
    return typeof a.ytApiFetchPublic === 'function' || typeof window.ytApiFetchPublic === 'function';
  }

  function getVideoRepos() {
    const keys = apiGetContentRepoKeys();
    const out = [];
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      const meta = apiGetRepoMeta(key);
      if (meta && meta.type === 'video') {
        const list = apiGetRepoData(key);
        out.push({
          key,
          name: meta.name || key,
          icon: meta.icon || '🎬',
          youtubePlaylistId: meta.youtubePlaylistId || '',
          count: Array.isArray(list) ? list.length : 0
        });
      }
    }
    return out;
  }

  function getTotalVaultVideoCount() {
    return getVideoRepos().reduce((acc, r) => acc + r.count, 0);
  }

  // ========================================================================
  // 1. MODULE A — SMART DURATION, FULL-STORY MATCHER & BATCH SAVE HELPER
  // ========================================================================
  function normalizeVietnameseText(str) {
    if (str == null) return '';
    return String(str)
      .toLowerCase()
      .replace(/đ/g, 'd')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  const FULL_STORY_PATTERNS = [
    /\bfull\b/,
    /tron\s*bo/,
    /hoan\s*thanh/,
    /full\s*bo/,
    /full\s*tap/,
    /full\s*end/,
    /full\s*truyen/,
    /ket\s*thuc/,
    /tong\s*hop/,
    /tron\s*tap/,
    /tu\s*dau\s*den\s*cuoi/,
    /den\s*het/,
    /\bcomplete\b/,
    /all\s*episodes?/,
    /all\s*parts?/,
    /full\s*story/,
    /100%/,
    /end\s*[\]\)\}]/,
    /[\[\(\{]\s*full/,
    /review\s*full/,
    /tom\s*tat\s*full/,
    /chap\s*cuoi/,
    /het\s*truyen/
  ];

  function isFullStoryVideo(video) {
    if (!video) return false;
    const rawTitle = typeof video === 'string' ? video : String(video.title || '');
    const rawDesc = typeof video === 'string'
      ? ''
      : String(video.desc || video.description || '').slice(0, 220);
    const combined = normalizeVietnameseText(rawTitle + ' ' + rawDesc);
    if (!combined) return false;
    // Exclude resolution tags ("full hd", "full 4k", "full screen") before matching \bfull\b
    const sanitized = combined.replace(/\bfull\s*(?:hd|4k|8k|2k|screen|mh|vietsub\s*hd)\b/g, ' ');
    for (let i = 0; i < FULL_STORY_PATTERNS.length; i++) {
      if (FULL_STORY_PATTERNS[i].test(sanitized)) return true;
    }
    return false;
  }

  function formatHoursChip(seconds) {
    const sec = Math.max(0, Math.floor(Number(seconds) || 0));
    if (sec <= 0) return '0p';
    if (sec < 60) return sec + 's';
    const totalMins = Math.floor(sec / 60);
    const hrs = Math.floor(totalMins / 60);
    const mins = totalMins % 60;
    if (hrs <= 0) return mins + 'p';
    if (mins === 0) return hrs + 'h';
    return hrs + 'h' + String(mins).padStart(2, '0') + 'p';
  }

  function formatDurationHms(seconds) {
    const sec = Math.max(0, Math.floor(Number(seconds) || 0));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    if (h > 0) {
      return h + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
    }
    return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  }

  function parseIsoDurationFallback(iso) {
    if (!iso || typeof iso !== 'string') return 0;
    const m = iso.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
    if (!m) return 0;
    return (Number(m[1] || 0) * 3600) + (Number(m[2] || 0) * 60) + Number(m[3] || 0);
  }

  function formatCompactViews(num) {
    if (num === null || num === undefined || !Number.isFinite(Number(num))) return '';
    const n = Number(num);
    if (n >= 1000000) return (n / 1000000).toFixed(n >= 10000000 ? 0 : 1).replace(/\.0$/, '') + 'Tr lượt xem';
    if (n >= 1000) return (n / 1000).toFixed(n >= 10000 ? 0 : 1).replace(/\.0$/, '') + 'N lượt xem';
    return n + ' lượt xem';
  }

  function formatRelativeDateVi(isoStr) {
    if (!isoStr) return '';
    try {
      const d = new Date(isoStr);
      if (isNaN(d.getTime())) return '';
      const diffSec = Math.max(0, Math.floor((Date.now() - d.getTime()) / 1000));
      if (diffSec < 60) return 'vừa xong';
      if (diffSec < 3600) return Math.floor(diffSec / 60) + ' phút trước';
      if (diffSec < 86400) return Math.floor(diffSec / 3600) + ' giờ trước';
      const days = Math.floor(diffSec / 86400);
      if (days < 30) return days + ' ngày trước';
      const months = Math.floor(days / 30);
      if (months < 12) return months + ' tháng trước';
      return Math.floor(months / 12) + ' năm trước';
    } catch (e) {
      return '';
    }
  }

  function getSafeThumbUrl(video) {
    const vid = String((video && video.vid_id) || '');
    const validId = /^[A-Za-z0-9_-]{6,20}$/.test(vid);
    const fb = validId ? `https://img.youtube.com/vi/${vid}/mqdefault.jpg` : '';
    return safeUrl(video && (video.thumb || video.thumb_high), fb);
  }

  // Matches css/long-search.css luminous tiers: >=50h is-mega (gold-amber-rose), >=20h is-epic (violet-pink)
  function getDurationTierClass(seconds) {
    const sec = Number(seconds) || 0;
    if (sec >= 50 * 3600) return 'is-mega';
    if (sec >= 20 * 3600) return 'is-epic';
    return '';
  }

  function formatTotalHoursLabel(totalSeconds) {
    const hrs = (Number(totalSeconds) || 0) / 3600;
    if (hrs <= 0) return '0 giờ';
    if (hrs < 1) return formatHoursChip(totalSeconds);
    if (hrs < 10) return Number(hrs.toFixed(1)) + ' giờ';
    return Math.round(hrs).toLocaleString('vi-VN') + ' giờ';
  }

  function batchSaveVideosToRepo(videos, targetRepoKey, opts) {
    const options = opts && typeof opts === 'object' ? opts : {};
    const list = Array.isArray(videos) ? videos : [];
    const repoKey = (targetRepoKey && apiGetRepoMeta(targetRepoKey))
      ? targetRepoKey
      : apiGetEffectiveSaveTargetRepo();

    if (!repoKey || list.length === 0) {
      return { addedCount: 0, skippedCount: 0, totalHours: 0 };
    }

    const targetMeta = apiGetRepoMeta(repoKey);
    const repoName = (targetMeta && targetMeta.name) ? targetMeta.name : repoKey;
    const existingRepoVideos = apiGetRepoData(repoKey);
    const existingRepoIds = new Set(
      existingRepoVideos.map((v) => v && v.vid_id).filter(Boolean)
    );
    const globalMatcher = apiBuildSavedVideoMatcher();
    const skipGlobalDup = options.allowCrossRepoDuplicate === true;

    const batchSeenIds = new Set();
    const toAdd = [];
    let skippedCount = 0;

    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      if (!v || !v.vid_id) continue;
      if (batchSeenIds.has(v.vid_id)) continue;
      batchSeenIds.add(v.vid_id);

      const alreadyInTarget = existingRepoIds.has(v.vid_id);
      const alreadyGlobal = !skipGlobalDup && globalMatcher && typeof globalMatcher.has === 'function' && globalMatcher.has(v);
      if (alreadyInTarget || alreadyGlobal) {
        skippedCount++;
        continue;
      }

      const sec = Math.max(0, Math.floor(Number(v.seconds) || 0));
      const cleanId = String(v.vid_id).trim();
      const validId = /^[A-Za-z0-9_-]{6,20}$/.test(cleanId);
      const fallbackLink = validId ? `https://www.youtube.com/watch?v=${cleanId}` : '#';
      const fallbackThumb = validId ? `https://img.youtube.com/vi/${cleanId}/mqdefault.jpg` : '';
      const fallbackThumbHi = validId ? `https://img.youtube.com/vi/${cleanId}/hqdefault.jpg` : fallbackThumb;

      toAdd.push({
        title: String(v.title || 'Video YouTube').trim(),
        duration: (v.duration && v.duration !== 'LIVE' && v.duration !== 'SẮP CHIẾU')
          ? String(v.duration)
          : formatDurationHms(sec),
        seconds: sec,
        vid_id: cleanId,
        channel: String(v.channel || 'YouTube').trim() || 'YouTube',
        channelId: String(v.channelId || '').trim(),
        link: safeUrl(v.link, fallbackLink),
        thumb: safeUrl(v.thumb, fallbackThumb),
        thumb_high: safeUrl(v.thumb_high || v.thumb, fallbackThumbHi),
        genre: String(v.genre || 'Review Truyện'),
        desc: String(v.desc || v.description || '').slice(0, 400)
      });
    }

    if (toAdd.length === 0) {
      if (!options.silentToast && skippedCount > 0) {
        notifyToast(`Tất cả ${skippedCount} video đã chọn đều đã có trong kho!`, 'ℹ️');
      }
      return { addedCount: 0, skippedCount, totalHours: 0 };
    }

    // Remove newly added IDs from deletedItemIdsByRepo[repoKey] once
    const deletedMap = apiGetDeletedItemIdsByRepo();
    if (deletedMap && Array.isArray(deletedMap[repoKey]) && deletedMap[repoKey].length > 0) {
      const addedIdSet = new Set(toAdd.map((x) => x.vid_id));
      const beforeLen = deletedMap[repoKey].length;
      const filteredDel = deletedMap[repoKey].filter((id) => !addedIdSet.has(id));
      if (filteredDel.length !== beforeLen) {
        deletedMap[repoKey] = filteredDel;
        apiSaveDeletedItemIds();
      }
    }

    // Merge & sort longest-first, write ONCE to IDB + Firebase
    const merged = [...toAdd, ...existingRepoVideos]
      .sort((a, b) => (Number(b && b.seconds) || 0) - (Number(a && a.seconds) || 0));
    apiSaveRepoData(repoKey, merged, false);

    // Handle YouTube Playlist Bridge sync or unsynced tagging
    const hasYtPlaylist = Boolean(targetMeta && targetMeta.youtubePlaylistId && window.HyuYtBridge);
    let ytPushPromise = null;
    if (hasYtPlaylist) {
      const bridgeCfg = typeof window.HyuYtBridge.getConfig === 'function'
        ? window.HyuYtBridge.getConfig()
        : { autoPushEnabled: false };

      if (options.pushToYouTube && bridgeCfg.autoPushEnabled) {
        ytPushPromise = (async () => {
          for (let i = 0; i < toAdd.length; i++) {
            try {
              await apiAutoPushSavedVideo(repoKey, toAdd[i], { silent: true });
            } catch (e) {}
            if (i < toAdd.length - 1) {
              await new Promise((r) => setTimeout(r, 120));
            }
          }
          if (typeof window.renderYouTubeAuthUI === 'function') {
            try { window.renderYouTubeAuthUI(); } catch (e) {}
          }
          apiRefreshYtUnsyncedUi();
        })();
        ytPushPromise.catch(() => {});
      } else {
        if (typeof window.HyuYtBridge.markVideoUnsyncedOnYouTube === 'function') {
          for (let i = 0; i < toAdd.length; i++) {
            window.HyuYtBridge.markVideoUnsyncedOnYouTube(repoKey, toAdd[i].vid_id);
          }
        }
        apiRefreshYtUnsyncedUi();
      }
    }

    apiRenderChannelRail();
    if (apiGetActiveLiveChannelName()) {
      apiRenderActiveChannelPanel();
    } else if (typeof window.renderCurrentRepo === 'function') {
      try { window.renderCurrentRepo(); } catch (e) {}
    }

    const totalSec = toAdd.reduce((acc, item) => acc + (item.seconds || 0), 0);
    const totalHours = totalSec >= 3600
      ? (totalSec >= 36000 ? Math.round(totalSec / 3600) : Number((totalSec / 3600).toFixed(1)))
      : Number((totalSec / 3600).toFixed(2));

    if (!options.silentToast) {
      const hoursStr = formatTotalHoursLabel(totalSec);
      const skipSuffix = skippedCount > 0 ? ` (bỏ qua ${skippedCount} trùng)` : '';
      notifyToast(`✅ Đã thêm nhanh ${toAdd.length} video (tổng ${hoursStr}) vào ${repoName}!${skipSuffix}`, '⚡');
    }

    return {
      addedCount: toAdd.length,
      skippedCount,
      totalHours,
      ytPushPromise
    };
  }

  // ========================================================================
  // 2. MINIMAL STRUCTURAL CSS SUPPLEMENT (@layer components)
  //    Complements css/long-search.css without overriding any Builder 1 rules
  // ========================================================================
  function ensureBaseStyles() {
    if (document.getElementById('hyuLongSearchBaseStyles')) return;
    const style = document.createElement('style');
    style.id = 'hyuLongSearchBaseStyles';
    style.textContent = `
@layer components {
  #modalVideoOverlay.active {
    z-index: calc(var(--z-modal, 165) + 12);
  }
  .ls-modal-body-root {
    display: flex;
    flex-direction: column;
    flex: 1 1 auto;
    min-height: 0;
    overflow: hidden;
    height: 100%;
  }
  .ls-ai-pill {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    border-radius: var(--radius-pill, 999px);
    background: var(--accent-soft);
    border: 1px solid var(--accent-primary-border, var(--border-subtle));
    color: var(--accent-primary);
    font-size: 0.7rem;
    font-weight: 800;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    align-self: flex-start;
  }
  .ls-success-banner {
    margin-bottom: 12px;
    padding: 11px 14px;
    border-radius: 14px;
    background: var(--accent-success-soft, rgba(20, 163, 104, 0.14));
    border: 1px solid var(--accent-emerald, #14a368);
    color: var(--ink-strong);
    font-size: 0.82rem;
    font-weight: 700;
  }
  .ls-error-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 8px;
  }
  .ls-load-more-wrap {
    display: flex;
    justify-content: center;
    flex-wrap: wrap;
    gap: 10px;
    padding: 16px 0 4px;
  }
  .ls-kw-input {
    flex: 1 1 200px;
    min-width: 0;
    height: 34px;
    padding: 0 11px;
    border-radius: var(--radius-pill, 999px);
    background: var(--bg-surface);
    border: 1px solid var(--border-strong);
    color: var(--ink-strong);
    font-size: 0.78rem;
    font-weight: 600;
    outline: none;
  }
  .ls-kw-input:focus {
    border-color: var(--accent-primary);
  }
}
`;
    document.head.appendChild(style);
  }

  // ========================================================================
  // 3. HELPERS FOR CHANNEL SEEDING & YOUTUBE ERROR CLASSIFICATION
  // ========================================================================
  function seedChannelDirAndOpen(chName, channelId) {
    const cleanName = String(chName || '').trim();
    if (!cleanName) return;
    const cleanId = String(channelId || '').trim();
    const dir = apiGetChannelDirCache();
    if (dir && cleanId) {
      const prev = dir[cleanName] || {};
      const derivedUploads = /^UC[A-Za-z0-9_-]{18,}$/.test(cleanId)
        ? ('UU' + cleanId.slice(2))
        : '';
      dir[cleanName] = {
        ...prev,
        title: prev.title || cleanName,
        channelId: prev.channelId || cleanId,
        uploadsPlaylistId: prev.uploadsPlaylistId || derivedUploads
      };
    }
    apiOpenLiveChannelView(cleanName, cleanId);
  }

  function classifyYouTubeApiError(err) {
    const status = err && (err.httpStatus || err.status);
    const reason = String((err && err.reason) || '').toLowerCase();
    const msg = String((err && err.message) || err || 'Lỗi kết nối Cầu Nối YouTube');
    const lowerMsg = msg.toLowerCase();

    const isBridgeUpgrade =
      reason === 'bridge_upgrade_needed' ||
      status === 426 ||
      lowerMsg.includes('hành động không hợp lệ: ytapi');

    const isBridgeMissing =
      reason === 'bridge_not_configured' ||
      lowerMsg.includes('chưa kết nối cầu nối') ||
      lowerMsg.includes('chưa cấu hình cầu nối');

    const isQuota =
      reason.includes('quota') ||
      reason.includes('dailylimit') ||
      reason.includes('ratelimit') ||
      lowerMsg.includes('quota') ||
      lowerMsg.includes('exceeded');

    const isApiDisabled =
      isBridgeUpgrade ||
      isBridgeMissing ||
      status === 403 ||
      reason === 'api_disabled' ||
      reason === 'forbidden' ||
      reason === 'keyinvalid' ||
      reason === 'auth_needed' ||
      lowerMsg.includes('api key') ||
      lowerMsg.includes('chưa cấu hình') ||
      lowerMsg.includes('not been used');

    return { isQuota, isApiDisabled, isBridgeUpgrade, isBridgeMissing, status, reason, message: msg };
  }

  function buildTargetRepoOptionsHtml(selectedKey) {
    const repos = getVideoRepos();
    if (repos.length === 0) {
      return '<option value="">(Chưa có kho video nào)</option>';
    }
    return repos.map((r) => {
      const sel = r.key === selectedKey ? ' selected' : '';
      const ytTag = r.youtubePlaylistId ? ' [YT]' : '';
      return `<option value="${escAttr(r.key)}"${sel}>${escHtml(r.icon)} ${escHtml(r.name)} (${r.count})${ytTag}</option>`;
    }).join('');
  }

  function getSelectedRepoDisplayName(repoKey) {
    const meta = apiGetRepoMeta(repoKey);
    return (meta && meta.name) ? meta.name : (repoKey || 'Kho Video');
  }

  function repoHasYouTubeLink(repoKey) {
    const meta = apiGetRepoMeta(repoKey);
    return Boolean(meta && meta.youtubePlaylistId);
  }

  // ========================================================================
  // 4. MODULE B — CHANNEL BATCH QUICK-ADD IMPORTER (window.HyuChannelBatch)
  // ========================================================================
  const BATCH_PRESETS = [
    { key: '50h', label: '🔥 >= 50 tiếng', minHours: 50, maxHours: 0, fullOnly: false },
    { key: '30h', label: '⚡ >= 30 tiếng', minHours: 30, maxHours: 0, fullOnly: false },
    { key: '20h', label: '⏱ >= 20 tiếng', minHours: 20, maxHours: 0, fullOnly: false },
    { key: '10h', label: '🕙 >= 10 tiếng', minHours: 10, maxHours: 0, fullOnly: false },
    { key: 'full', label: '📚 Full / Trọn Bộ', minHours: 0, maxHours: 0, fullOnly: true },
    { key: 'full20h', label: '💎 Full + >= 20h', minHours: 20, maxHours: 0, fullOnly: true },
    { key: 'all_unsaved', label: '🎬 Dài >= 1h chưa lưu', minHours: 1, maxHours: 0, fullOnly: false },
    { key: 'custom', label: '🎯 Tùy chỉnh', minHours: 0, maxHours: 0, fullOnly: false, isCustom: true }
  ];

  const cbState = {
    channelName: '',
    presetKey: '20h',
    customMinHours: 5,
    customMaxHours: '',
    customKeywords: '',
    customFullOnly: false,
    targetRepo: '',
    pushToYouTube: true,
    selectedIds: new Set(),
    userUncheckedIds: new Set(),
    scanning: false,
    scanCancelled: false,
    scanRunId: 0,
    scanPagesDone: 0,
    scanPagesTarget: 0,
    scanStatusText: '',
    scanError: '',
    lastResultBanner: '',
    matchedUnsaved: [],
    alreadySavedCount: 0,
    totalChannelLoaded: 0,
    hasNextPage: false,
    visibleLimit: 120,
    delegatedBound: false
  };

  function isChannelBatchOpen() {
    const ov = document.getElementById('channelBatchAddModalOverlay');
    return Boolean(ov && ov.classList.contains('active'));
  }

  function getLoadedChannelEntry(chName) {
    const dir = apiGetChannelDirCache();
    const meta = (dir && dir[chName]) || {};
    const cache = apiGetLiveChannelVideosCache();
    const cached = (meta.channelId && cache && typeof cache.get === 'function')
      ? cache.get(meta.channelId)
      : null;
    return {
      meta,
      items: (cached && Array.isArray(cached.items)) ? cached.items : [],
      nextPageToken: (cached && cached.nextPageToken) || ''
    };
  }

  function videoMatchesBatchPreset(video, presetKey) {
    if (!video || !video.vid_id) return false;
    if (video.isLiveNow || video.isUpcoming) return false;
    const sec = Number(video.seconds) || 0;

    if (presetKey === 'custom') {
      const minH = Number(cbState.customMinHours);
      const maxH = Number(cbState.customMaxHours);
      if (Number.isFinite(minH) && minH > 0 && sec < minH * 3600) return false;
      if (Number.isFinite(maxH) && maxH > 0 && sec > maxH * 3600) return false;
      if (cbState.customFullOnly && !isFullStoryVideo(video)) return false;
      const kwRaw = String(cbState.customKeywords || '').trim();
      if (kwRaw) {
        const terms = kwRaw.split(/[,;]+/).map((t) => normalizeVietnameseText(t)).filter(Boolean);
        if (terms.length > 0) {
          const hay = normalizeVietnameseText((video.title || '') + ' ' + String(video.desc || '').slice(0, 220));
          if (!terms.some((term) => hay.includes(term))) return false;
        }
      }
      return true;
    }

    const preset = BATCH_PRESETS.find((p) => p.key === presetKey) || BATCH_PRESETS[2];
    if (preset.minHours > 0 && sec < preset.minHours * 3600) return false;
    if (preset.maxHours > 0 && sec > preset.maxHours * 3600) return false;
    if (preset.fullOnly && !isFullStoryVideo(video)) return false;
    return true;
  }

  function recomputeChannelBatchMatches(resetUserUnchecks) {
    if (resetUserUnchecks) {
      cbState.userUncheckedIds.clear();
      cbState.selectedIds.clear();
    }
    const { items, nextPageToken } = getLoadedChannelEntry(cbState.channelName);
    const savedMatcher = apiBuildSavedVideoMatcher();

    cbState.totalChannelLoaded = items.length;
    cbState.hasNextPage = Boolean(nextPageToken);

    const unsaved = [];
    let alreadySaved = 0;

    for (let i = 0; i < items.length; i++) {
      const v = items[i];
      if (!videoMatchesBatchPreset(v, cbState.presetKey)) continue;
      if (savedMatcher && typeof savedMatcher.has === 'function' && savedMatcher.has(v)) {
        alreadySaved++;
      } else {
        unsaved.push(v);
      }
    }

    unsaved.sort((a, b) => (Number(b.seconds) || 0) - (Number(a.seconds) || 0));
    cbState.matchedUnsaved = unsaved;
    cbState.alreadySavedCount = alreadySaved;

    const validIds = new Set(unsaved.map((v) => v.vid_id));
    Array.from(cbState.selectedIds).forEach((id) => {
      if (!validIds.has(id)) cbState.selectedIds.delete(id);
    });
    for (let i = 0; i < unsaved.length; i++) {
      const id = unsaved[i].vid_id;
      if (!cbState.userUncheckedIds.has(id)) {
        cbState.selectedIds.add(id);
      }
    }
  }

  function countUnsavedForPreset(items, savedMatcher, presetKey) {
    let count = 0;
    for (let i = 0; i < items.length; i++) {
      const v = items[i];
      if (!videoMatchesBatchPreset(v, presetKey)) continue;
      if (!savedMatcher || !savedMatcher.has(v)) count++;
    }
    return count;
  }

  function renderChannelBatchPresetBarHtml() {
    const { items } = getLoadedChannelEntry(cbState.channelName);
    const savedMatcher = apiBuildSavedVideoMatcher();
    return BATCH_PRESETS.map((p) => {
      const active = p.key === cbState.presetKey ? ' active' : '';
      const cnt = p.isCustom ? null : countUnsavedForPreset(items, savedMatcher, p.key);
      const badge = cnt !== null ? ` <span class="ch-batch-count">(${cnt})</span>` : '';
      return `<button type="button" class="ls-chip${active}" data-action="cb-preset" data-preset="${escAttr(p.key)}" aria-pressed="${p.key === cbState.presetKey ? 'true' : 'false'}">${escHtml(p.label)}${badge}</button>`;
    }).join('');
  }

  function renderChannelBatchScanProgressHtml() {
    if (!cbState.scanning) return '';
    const pct = cbState.scanPagesTarget > 0
      ? Math.min(100, Math.max(8, Math.round((cbState.scanPagesDone / cbState.scanPagesTarget) * 100)))
      : 15;
    return `
      <div class="ls-progress-head">
        <div class="ls-progress-status">
          <span class="ls-progress-dot"></span>
          <span>${escHtml(cbState.scanStatusText || `Đang quét ${cbState.totalChannelLoaded} video của kênh...`)}</span>
        </div>
        <div class="ls-progress-meta">
          <span class="ls-progress-pct">${pct}%</span>
          <button type="button" class="ls-cancel-btn" data-action="cb-stop-scan">⏹ Dừng quét</button>
        </div>
      </div>
      <div class="ls-progress-track">
        <div class="ls-progress-fill" style="--ls-progress:${(pct / 100).toFixed(3)};"></div>
      </div>
    `;
  }

  function renderChannelBatchPreviewHtml() {
    const matched = cbState.matchedUnsaved;
    const totalLoaded = cbState.totalChannelLoaded;
    const banners = [];

    if (cbState.lastResultBanner) {
      banners.push(`<div class="ls-success-banner">${escHtml(cbState.lastResultBanner)}</div>`);
    }
    if (cbState.scanError) {
      banners.push(`<div class="ls-error-banner" style="margin-bottom:12px;"><strong>⚠️ Cảnh báo quét kênh:</strong> ${escHtml(cbState.scanError)}</div>`);
    }

    if (totalLoaded === 0 && cbState.scanning) {
      return banners.join('') + `
        <div class="ls-empty-state">
          <div class="ls-empty-icon">🚀</div>
          <div class="ls-empty-title">Đang kéo danh sách video của kênh...</div>
          <div class="ls-empty-desc">Đang đọc Uploads Playlist trực tiếp từ YouTube (chỉ tốn 1 quota cho 50 video).</div>
        </div>
      `;
    }

    if (matched.length === 0) {
      const canScanDeeper = cbState.hasNextPage && apiHasYouTubeApiReady();
      return banners.join('') + `
        <div class="ls-empty-state">
          <div class="ls-empty-icon">📭</div>
          <div class="ls-empty-title">Chưa có video mới nào khớp bộ lọc trong ${totalLoaded} video đã tải</div>
          <div class="ls-empty-desc">
            ${cbState.alreadySavedCount > 0 ? `Đã có sẵn <strong>${cbState.alreadySavedCount}</strong> video khớp lọc trong kho (tự động bỏ qua). ` : ''}
            ${canScanDeeper
              ? 'Bấm <strong>🚀 Quét sâu kênh (+250 video)</strong> ở thanh trên để lục sâu hơn vào kho lưu trữ cũ của kênh!'
              : 'Hãy thử chọn mốc thời lượng thấp hơn hoặc chuyển sang bộ lọc Tùy chỉnh.'}
          </div>
        </div>
      `;
    }

    const slice = matched.slice(0, cbState.visibleLimit);
    const cardsHtml = slice.map((v, idx) => {
      const checked = cbState.selectedIds.has(v.vid_id);
      const isFull = isFullStoryVideo(v);
      const tier = getDurationTierClass(v.seconds);
      const thumb = getSafeThumbUrl(v);
      const viewsStr = formatCompactViews(v.viewCount);
      const dateStr = formatRelativeDateVi(v.publishedAt);
      const hms = v.duration || formatDurationHms(v.seconds);

      return `
        <article class="ls-card${checked ? ' is-selected' : ''}" data-vid="${escAttr(v.vid_id)}">
          <div class="ls-thumb-wrap" data-action="cb-preview-video" data-idx="${idx}" title="Bấm để xem chi tiết">
            ${thumb ? `<img class="ls-thumb" src="${escAttr(thumb)}" alt="" loading="lazy">` : ''}
            <button type="button" class="ls-check-btn${checked ? ' is-checked' : ''}" data-action="cb-toggle-item" data-vid="${escAttr(v.vid_id)}" aria-label="${checked ? 'Bỏ chọn' : 'Chọn video'}" aria-pressed="${checked ? 'true' : 'false'}">${checked ? '✓' : ''}</button>
            ${isFull ? '<span class="ls-full-badge">📚 FULL</span>' : ''}
            <span class="ls-dur-badge ${tier}">${escHtml(formatHoursChip(v.seconds))}</span>
          </div>
          <div class="ls-card-body">
            <h4 class="ls-card-title" data-action="cb-preview-video" data-idx="${idx}">${escHtml(v.title)}</h4>
            <div class="ls-card-meta">
              <div class="ls-card-stats">
                <span>⏱ ${escHtml(hms)}</span>
                ${viewsStr ? `<span>👁️ ${escHtml(viewsStr)}</span>` : ''}
                ${dateStr ? `<span>📅 ${escHtml(dateStr)}</span>` : ''}
              </div>
            </div>
            <div class="ls-card-actions">
              <button type="button" class="ls-act-btn is-play" data-action="cb-preview-video" data-idx="${idx}">▶ Xem chi tiết</button>
              <button type="button" class="ls-act-btn${checked ? ' is-saved' : ' is-save'}" data-action="cb-toggle-item" data-vid="${escAttr(v.vid_id)}">${checked ? '✓ Đã chọn' : '☐ Chọn'}</button>
            </div>
          </div>
        </article>
      `;
    }).join('');

    const moreHtml = matched.length > cbState.visibleLimit
      ? `<div class="ls-load-more-wrap"><button type="button" class="ls-batch-sub-btn" data-action="cb-show-more">⬇ Hiện thêm ${Math.min(120, matched.length - cbState.visibleLimit)} video (còn ${matched.length - cbState.visibleLimit})</button></div>`
      : '';

    return banners.join('') + `<div class="ls-results-grid">${cardsHtml}</div>${moreHtml}`;
  }

  function renderChannelBatchFooterHtml() {
    let selectedCount = 0;
    let selectedSeconds = 0;
    for (let i = 0; i < cbState.matchedUnsaved.length; i++) {
      const v = cbState.matchedUnsaved[i];
      if (cbState.selectedIds.has(v.vid_id)) {
        selectedCount++;
        selectedSeconds += (Number(v.seconds) || 0);
      }
    }
    const repoName = getSelectedRepoDisplayName(cbState.targetRepo);
    const hasYt = repoHasYouTubeLink(cbState.targetRepo);
    const hrsLabel = formatTotalHoursLabel(selectedSeconds);

    return `
      <div class="ls-batch-summary">
        <div class="ls-batch-summary-main">Đã chọn ${selectedCount} / ${cbState.matchedUnsaved.length} video mới</div>
        <div class="ls-batch-summary-sub">Tổng thời lượng: ${escHtml(hrsLabel)}${cbState.alreadySavedCount > 0 ? ` • Bỏ qua ${cbState.alreadySavedCount} đã lưu` : ''}</div>
      </div>
      <div class="ls-batch-controls">
        <div class="ls-batch-sel-btns">
          <button type="button" class="ls-batch-sub-btn" data-action="cb-select-all">☑ Chọn tất cả</button>
          <button type="button" class="ls-batch-sub-btn" data-action="cb-deselect-all">☐ Bỏ chọn</button>
        </div>
        <select class="ls-repo-select" id="cbTargetRepoSelect" aria-label="Kho đích">
          ${buildTargetRepoOptionsHtml(cbState.targetRepo)}
        </select>
        <label class="ls-yt-push-toggle" title="${hasYt ? 'Tự đẩy video mới lên YouTube Playlist gắn với kho này' : 'Kho này chưa liên kết YouTube Playlist'}">
          <input type="checkbox" id="cbPushYtToggle"${cbState.pushToYouTube ? ' checked' : ''}${hasYt ? '' : ' disabled'}>
          <span>📺 Tự đẩy YT${hasYt ? '' : ' (chưa gắn)'}</span>
        </label>
        <button type="button" class="ls-batch-import-btn" data-action="cb-commit"${selectedCount === 0 ? ' disabled' : ''}>
          ⚡ Thêm ngay ${selectedCount} video mới vào ${escHtml(repoName)}
        </button>
      </div>
    `;
  }

  function updateChannelBatchDynamicRegions() {
    const chStats = document.getElementById('cbChannelStatsLine');
    if (chStats) {
      const endTxt = (cbState.totalChannelLoaded > 0 && !cbState.hasNextPage)
        ? ' • ✓ Đã quét toàn bộ kênh'
        : ' • Còn video cũ hơn trên YouTube';
      chStats.textContent = `Đã tải ${cbState.totalChannelLoaded} video${endTxt}`;
    }

    const scanBtns = document.getElementById('cbChannelScanBtns');
    if (scanBtns) {
      const canScan = apiHasYouTubeApiReady();
      const reachedEnd = cbState.totalChannelLoaded > 0 && !cbState.hasNextPage;
      if (cbState.scanning) {
        scanBtns.innerHTML = `<button type="button" class="ls-cancel-btn" data-action="cb-stop-scan">⏹ Dừng quét</button>`;
      } else if (canScan && !reachedEnd) {
        scanBtns.innerHTML = `
          <button type="button" class="ch-batch-pill is-primary" data-action="cb-scan-250">🚀 Quét sâu kênh (+250 video)</button>
          <button type="button" class="ch-batch-pill" data-action="cb-scan-all">🚀 Quét toàn bộ (tối đa 1000 video)</button>
        `;
      } else if (reachedEnd) {
        scanBtns.innerHTML = `<span class="ls-stat-pill is-emerald">✓ Đã quét hết kênh (${cbState.totalChannelLoaded} video)</span>`;
      } else {
        scanBtns.innerHTML = `<button type="button" class="ch-batch-pill is-primary" data-action="cb-open-bridge">⚡ Kết nối Cầu Nối v2 để Quét sâu kênh</button>`;
      }
    }

    const presetBar = document.getElementById('cbPresetBar');
    if (presetBar) presetBar.innerHTML = renderChannelBatchPresetBarHtml();

    const customWrap = document.getElementById('cbCustomFilters');
    if (customWrap) customWrap.style.display = cbState.presetKey === 'custom' ? 'flex' : 'none';

    const progWrap = document.getElementById('cbProgressWrap');
    if (progWrap) {
      if (cbState.scanning) {
        progWrap.innerHTML = renderChannelBatchScanProgressHtml();
        progWrap.classList.remove('is-hidden');
      } else {
        progWrap.innerHTML = '';
        progWrap.classList.add('is-hidden');
      }
    }

    const summaryBar = document.getElementById('cbSummaryBar');
    if (summaryBar) {
      summaryBar.innerHTML = `
        <div class="ls-summary-stats">
          <span class="ls-stat-pill is-accent">🆕 ${cbState.matchedUnsaved.length} video mới khớp lọc</span>
          <span class="ls-stat-pill is-emerald">✓ ${cbState.alreadySavedCount} đã có trong kho — tự động bỏ qua</span>
          <span class="ls-stat-pill">☑ Đang chọn: ${cbState.selectedIds.size}</span>
        </div>
        <span style="font-size:0.74rem; color:var(--ink-muted);">⏱ Sắp xếp: Dài nhất → Ngắn nhất</span>
      `;
    }

    const previewArea = document.getElementById('cbPreviewArea');
    if (previewArea) previewArea.innerHTML = renderChannelBatchPreviewHtml();

    const footerBar = document.getElementById('cbFooterBar');
    if (footerBar) footerBar.innerHTML = renderChannelBatchFooterHtml();
  }

  function renderChannelBatchFullModal() {
    const body = document.getElementById('channelBatchAddModalBody');
    if (!body) return;
    ensureBaseStyles();

    const { meta } = getLoadedChannelEntry(cbState.channelName);
    const avatarUrl = safeUrl(meta && meta.avatar, '');
    const initialChar = String(cbState.channelName || 'K').trim().charAt(0).toUpperCase() || 'K';

    body.innerHTML = `
      <div class="ls-header">
        <div class="ls-header-top">
          <div class="ls-title-group">
            <h3 class="ls-title">
              ⚡ Thêm Hàng Loạt Từ Kênh
              <span class="ls-title-badge">CHANNEL BATCH</span>
            </h3>
            <p class="ls-subtitle">Lọc siêu tốc theo mốc thời lượng / Full Truyện, tự loại trừ video đã lưu và gộp vào kho chỉ với 1 lần bấm.</p>
          </div>
          <button type="button" class="ls-close-btn" data-action="cb-close" aria-label="Đóng">✕</button>
        </div>

        <div class="ls-ch-banner">
          <div class="ls-ch-identity">
            ${avatarUrl
              ? `<img class="ls-ch-avatar" src="${escAttr(avatarUrl)}" alt="">`
              : `<div class="ls-ch-avatar">${escHtml(initialChar)}</div>`
            }
            <div class="ls-ch-meta">
              <div class="ls-ch-name">${escHtml(cbState.channelName)}</div>
              <div class="ls-ch-stats" id="cbChannelStatsLine"></div>
            </div>
          </div>
          <div class="ls-filter-row" id="cbChannelScanBtns"></div>
        </div>
      </div>

      <div class="ls-controls-bar">
        <div class="ls-filter-panel">
          <div class="ls-filter-row">
            <span class="ls-filter-label">Bộ lọc:</span>
            <div class="ls-filter-group" id="cbPresetBar"></div>
          </div>

          <div class="ls-filter-row" id="cbCustomFilters" style="display:${cbState.presetKey === 'custom' ? 'flex' : 'none'};">
            <div class="ls-hour-range">
              <span>Từ</span>
              <input type="number" min="0" step="1" class="ls-hour-input" id="cbCustomMinInput" value="${escAttr(cbState.customMinHours)}">
              <span>h – Đến</span>
              <input type="number" min="0" step="1" class="ls-hour-input" id="cbCustomMaxInput" value="${escAttr(cbState.customMaxHours)}" placeholder="∞">
              <span>h</span>
            </div>
            <input type="text" class="ls-kw-input" id="cbCustomKeywordsInput" value="${escAttr(cbState.customKeywords)}" placeholder="Từ khóa (VD: tu tiên, trọng sinh, hệ thống)...">
            <label class="ls-toggle-chip is-emerald">
              <input type="checkbox" id="cbCustomFullToggle"${cbState.customFullOnly ? ' checked' : ''}>
              <span>📚 Chỉ Full/Trọn bộ</span>
            </label>
          </div>
        </div>
      </div>

      <div class="ls-progress-wrap is-hidden" id="cbProgressWrap"></div>
      <div class="ls-summary-bar" id="cbSummaryBar"></div>
      <div class="ls-results-scroll" id="cbPreviewArea"></div>
      <div class="ls-batch-footer" id="cbFooterBar"></div>
    `;

    bindChannelBatchEvents(body);
    updateChannelBatchDynamicRegions();
  }

  function toggleChannelBatchItem(vid) {
    if (!vid) return;
    const isNowSelected = !cbState.selectedIds.has(vid);
    if (isNowSelected) {
      cbState.selectedIds.add(vid);
      cbState.userUncheckedIds.delete(vid);
    } else {
      cbState.selectedIds.delete(vid);
      cbState.userUncheckedIds.add(vid);
    }
    // Update single card in-place without resetting scroll!
    const preview = document.getElementById('cbPreviewArea');
    if (preview) {
      const cards = preview.querySelectorAll('.ls-card');
      for (let i = 0; i < cards.length; i++) {
        if (cards[i].dataset.vid === vid) {
          cards[i].classList.toggle('is-selected', isNowSelected);
          const chkBtn = cards[i].querySelector('.ls-check-btn');
          if (chkBtn) {
            chkBtn.classList.toggle('is-checked', isNowSelected);
            chkBtn.textContent = isNowSelected ? '✓' : '';
            chkBtn.setAttribute('aria-pressed', String(isNowSelected));
          }
          const actBtns = cards[i].querySelectorAll('.ls-act-btn[data-action="cb-toggle-item"]');
          actBtns.forEach((b) => {
            b.classList.toggle('is-saved', isNowSelected);
            b.classList.toggle('is-save', !isNowSelected);
            b.textContent = isNowSelected ? '✓ Đã chọn' : '☐ Chọn';
          });
          break;
        }
      }
    }
    const footerBar = document.getElementById('cbFooterBar');
    if (footerBar) footerBar.innerHTML = renderChannelBatchFooterHtml();
    const summaryBar = document.getElementById('cbSummaryBar');
    if (summaryBar) {
      const pills = summaryBar.querySelectorAll('.ls-stat-pill');
      if (pills[2]) pills[2].textContent = `☑ Đang chọn: ${cbState.selectedIds.size}`;
    }
  }

  function bindChannelBatchEvents(body) {
    if (cbState.delegatedBound && body.dataset.cbBound === '1') return;
    body.dataset.cbBound = '1';
    cbState.delegatedBound = true;

    body.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.dataset.action;

      if (action === 'cb-close') {
        HyuChannelBatch.close();
      } else if (action === 'cb-open-bridge') {
        HyuChannelBatch.close();
        if (window.HyuVaultApi && typeof window.HyuVaultApi.openYouTubeBridgeModal === 'function') {
          window.HyuVaultApi.openYouTubeBridgeModal();
        } else if (typeof window.openYouTubeHub === 'function') {
          window.openYouTubeHub('yt-bridge');
        }
      } else if (action === 'cb-preset') {
        HyuChannelBatch.selectPreset(btn.dataset.preset || '20h');
      } else if (action === 'cb-scan-250') {
        HyuChannelBatch.scanMore(5);
      } else if (action === 'cb-scan-all') {
        HyuChannelBatch.scanMore(20);
      } else if (action === 'cb-stop-scan') {
        HyuChannelBatch.stopScan();
      } else if (action === 'cb-select-all') {
        cbState.userUncheckedIds.clear();
        cbState.matchedUnsaved.forEach((v) => cbState.selectedIds.add(v.vid_id));
        updateChannelBatchDynamicRegions();
      } else if (action === 'cb-deselect-all') {
        cbState.matchedUnsaved.forEach((v) => cbState.userUncheckedIds.add(v.vid_id));
        cbState.selectedIds.clear();
        updateChannelBatchDynamicRegions();
      } else if (action === 'cb-toggle-item') {
        e.stopPropagation();
        toggleChannelBatchItem(btn.dataset.vid);
      } else if (action === 'cb-show-more') {
        cbState.visibleLimit += 120;
        updateChannelBatchDynamicRegions();
      } else if (action === 'cb-preview-video') {
        const idx = parseInt(btn.dataset.idx, 10);
        const v = Number.isFinite(idx) ? cbState.matchedUnsaved[idx] : null;
        if (v) apiOpenVideoModal(v, idx + 1);
      } else if (action === 'cb-commit') {
        HyuChannelBatch.commitSelected();
      }
    });

    body.addEventListener('change', (e) => {
      const target = e.target;
      if (!target) return;
      if (target.id === 'cbTargetRepoSelect') {
        cbState.targetRepo = target.value;
        apiSetLiveSaveTargetRepo(cbState.targetRepo);
        const footerBar = document.getElementById('cbFooterBar');
        if (footerBar) footerBar.innerHTML = renderChannelBatchFooterHtml();
      } else if (target.id === 'cbPushYtToggle') {
        cbState.pushToYouTube = Boolean(target.checked);
      } else if (target.id === 'cbCustomFullToggle') {
        cbState.customFullOnly = Boolean(target.checked);
        recomputeChannelBatchMatches(false);
        updateChannelBatchDynamicRegions();
      }
    });

    body.addEventListener('input', (e) => {
      const target = e.target;
      if (!target) return;
      if (target.id === 'cbCustomMinInput') {
        cbState.customMinHours = target.value;
        recomputeChannelBatchMatches(false);
        updateChannelBatchDynamicRegions();
      } else if (target.id === 'cbCustomMaxInput') {
        cbState.customMaxHours = target.value;
        recomputeChannelBatchMatches(false);
        updateChannelBatchDynamicRegions();
      } else if (target.id === 'cbCustomKeywordsInput') {
        cbState.customKeywords = target.value;
        recomputeChannelBatchMatches(false);
        updateChannelBatchDynamicRegions();
      }
    });
  }

  const HyuChannelBatch = {
    open(presetKey) {
      const chName = apiGetActiveLiveChannelName();
      if (!chName) {
        notifyToast('Hãy mở một Kênh YouTube trước khi thêm hàng loạt!', '📺');
        return;
      }

      const ov = document.getElementById('channelBatchAddModalOverlay');
      if (!ov) {
        notifyToast('Chưa tìm thấy khung modal Thêm Hàng Loạt (#channelBatchAddModalOverlay).', '⚠️');
        return;
      }

      cbState.channelName = chName;
      cbState.presetKey = BATCH_PRESETS.some((p) => p.key === presetKey) ? presetKey : '20h';
      cbState.targetRepo = apiGetEffectiveSaveTargetRepo();
      cbState.pushToYouTube = Boolean(
        window.HyuYtBridge && typeof window.HyuYtBridge.getConfig === 'function'
          ? window.HyuYtBridge.getConfig().autoPushEnabled
          : true
      );
      cbState.scanning = false;
      cbState.scanCancelled = false;
      cbState.scanRunId++;
      cbState.scanError = '';
      cbState.lastResultBanner = '';
      cbState.visibleLimit = 120;

      recomputeChannelBatchMatches(true);

      ov.classList.add('active');
      document.body.style.overflow = 'hidden';
      renderChannelBatchFullModal();

      if (cbState.totalChannelLoaded === 0 && apiHasYouTubeApiReady()) {
        this.scanMore(1);
      }
    },

    close(event) {
      if (event && event.target !== event.currentTarget) return;
      cbState.scanCancelled = true;
      cbState.scanRunId++;
      cbState.scanning = false;
      const ov = document.getElementById('channelBatchAddModalOverlay');
      if (ov) ov.classList.remove('active');
      if (!document.querySelector('.modal-overlay.active')) {
        document.body.style.overflow = '';
      }
    },

    selectPreset(presetKey) {
      if (!BATCH_PRESETS.some((p) => p.key === presetKey)) return;
      cbState.presetKey = presetKey;
      cbState.visibleLimit = 120;
      cbState.lastResultBanner = '';
      recomputeChannelBatchMatches(true);
      updateChannelBatchDynamicRegions();
    },

    stopScan() {
      cbState.scanCancelled = true;
      cbState.scanRunId++;
      cbState.scanning = false;
      cbState.scanStatusText = 'Đã dừng quét theo yêu cầu.';
      updateChannelBatchDynamicRegions();
    },

    async scanMore(pages) {
      const maxPages = Math.max(1, Math.min(20, parseInt(pages, 10) || 10));
      if (cbState.scanning || !cbState.channelName) return;
      if (!apiHasYouTubeApiReady()) {
        notifyToast('⚡ Hãy kết nối Cầu Nối YouTube Vĩnh Viễn v2 để quét sâu kênh!', '⚡');
        if (window.HyuVaultApi && typeof window.HyuVaultApi.openYouTubeBridgeModal === 'function') {
          HyuChannelBatch.close();
          window.HyuVaultApi.openYouTubeBridgeModal();
        }
        return;
      }

      const chName = cbState.channelName;
      const runId = ++cbState.scanRunId;
      cbState.scanning = true;
      cbState.scanCancelled = false;
      cbState.scanError = '';
      cbState.scanPagesDone = 0;
      cbState.scanPagesTarget = maxPages;

      const presetObj = BATCH_PRESETS.find((p) => p.key === cbState.presetKey) || BATCH_PRESETS[2];
      const presetHint = presetObj.label.replace(/^[^\s]+\s*/, '');

      const updateProgressLabel = () => {
        cbState.scanStatusText = `Đang quét ${cbState.totalChannelLoaded} video của kênh • Đã thấy ${cbState.matchedUnsaved.length} video (${presetHint}) mới...`;
      };
      updateProgressLabel();
      updateChannelBatchDynamicRegions();

      try {
        for (let p = 0; p < maxPages; p++) {
          if (runId !== cbState.scanRunId || cbState.scanCancelled || !isChannelBatchOpen() || cbState.channelName !== chName) break;
          const entryBefore = getLoadedChannelEntry(chName);
          if (entryBefore.items.length >= 1000) break;
          const shouldAppend = entryBefore.items.length > 0;
          if (shouldAppend && !entryBefore.nextPageToken) break;

          const res = await apiFetchChannelLiveUploads(chName, {
            appendNextPage: shouldAppend,
            maxResults: 50
          });
          if (runId !== cbState.scanRunId || cbState.scanCancelled || !isChannelBatchOpen() || cbState.channelName !== chName) break;

          cbState.scanPagesDone = p + 1;
          if (!res || !res.ok) {
            cbState.scanError = (res && res.error) || 'Không tải thêm được trang video từ YouTube.';
            break;
          }

          recomputeChannelBatchMatches(false);
          updateProgressLabel();
          updateChannelBatchDynamicRegions();

          if (!res.nextPageToken) break;
        }
      } catch (err) {
        if (runId === cbState.scanRunId) {
          const info = classifyYouTubeApiError(err);
          cbState.scanError = info.isQuota
            ? 'Hết hạn mức YouTube API hôm nay. Các video đã quét phía dưới vẫn có thể thêm ngay!'
            : info.message;
        }
      } finally {
        if (runId === cbState.scanRunId) {
          cbState.scanning = false;
          recomputeChannelBatchMatches(false);
          updateChannelBatchDynamicRegions();
        }
      }
    },

    commitSelected() {
      const picked = cbState.matchedUnsaved.filter((v) => cbState.selectedIds.has(v.vid_id));
      if (picked.length === 0) {
        notifyToast('Hãy chọn ít nhất 1 video mới để thêm vào kho!', 'ℹ️');
        return;
      }

      const targetRepo = cbState.targetRepo || apiGetEffectiveSaveTargetRepo();
      const res = batchSaveVideosToRepo(picked, targetRepo, {
        pushToYouTube: cbState.pushToYouTube && repoHasYouTubeLink(targetRepo)
      });

      const repoName = getSelectedRepoDisplayName(targetRepo);
      if (res.addedCount > 0) {
        cbState.lastResultBanner = `✅ Đã thêm thành công ${res.addedCount} video (tổng ${res.totalHours} giờ) vào ${repoName}!`;
      }
      recomputeChannelBatchMatches(true);
      updateChannelBatchDynamicRegions();
    },

    isOpen: isChannelBatchOpen
  };

  // ========================================================================
  // 5. MODULE C — LONG-FORM DEEP SEARCH ENGINE (window.HyuLongSearch)
  // ========================================================================
  const YT_CACHE_TTL_MS = 15 * 60 * 1000;
  const ytSearchCache = new Map();

  const STARTER_SUGGESTIONS = [
    'review truyện tranh full',
    'tu tiên trọng sinh full bộ',
    'hệ thống xuyên không trọn bộ',
    'audio tiên hiệp hoàn thành',
    'manhwa full bộ',
    'mạt thế trùng sinh full'
  ];

  const DURATION_CHIPS = [
    { key: 'all', label: 'Tất cả (>20p)', minHours: 0 },
    { key: '5', label: '>= 5h', minHours: 5 },
    { key: '10', label: '>= 10h', minHours: 10 },
    { key: '20', label: '>= 20h', minHours: 20 },
    { key: '30', label: '>= 30h', minHours: 30 },
    { key: '50', label: '>= 50h', minHours: 50 },
    { key: '100', label: '>= 100h', minHours: 100 }
  ];

  const lsState = {
    engine: 'youtube', // 'youtube' | 'saved_channels' | 'vault'
    query: '',
    ytDepth: 3, // 1 | 3 | 5
    ytOrder: 'relevance', // 'relevance' | 'viewCount' | 'date'
    expandFull: true,
    dateFilter: 'all', // 'all' | 'week' | 'month' | '3months' | 'year'
    channelScope: 25, // 10 | 25 | 50
    durationMinChip: 'all',
    customMinHours: '',
    customMaxHours: '',
    onlyFull: false,
    hideSaved: false,
    strictTitleMatch: false,
    sortBy: 'longest', // DEFAULT: 'longest' | 'full_longest' | 'newest' | 'views'
    targetRepo: '',
    pushToYouTube: true,
    rawResults: [],
    filteredResults: [],
    selectedIds: new Set(),
    loading: false,
    loadingMore: false,
    progressText: '',
    progressPct: 0,
    scanCancelled: false,
    searchRunId: 0,
    ytNextPageToken: '',
    ytCacheHit: false,
    errorInfo: null,
    lastBatchBanner: '',
    visibleLimit: 100,
    hasSearched: false,
    delegatedBound: false
  };

  function isLongSearchOpen() {
    const ov = document.getElementById('longSearchModalOverlay');
    return Boolean(ov && ov.classList.contains('active'));
  }

  function computePublishedAfterIso(dateFilter) {
    if (!dateFilter || dateFilter === 'all') return '';
    const now = Date.now();
    const dayMs = 86400 * 1000;
    const offsets = {
      week: 7 * dayMs,
      month: 30 * dayMs,
      '3months': 90 * dayMs,
      year: 365 * dayMs
    };
    const delta = offsets[dateFilter];
    if (!delta) return '';
    return new Date(now - delta).toISOString();
  }

  function queryAlreadyContainsFullHint(q) {
    const norm = normalizeVietnameseText(q);
    return /\bfull\b|tron\s*bo|hoan\s*thanh|\bcomplete\b|full\s*story/.test(norm);
  }

  function getAiStoryTitleForVideo(vidId) {
    if (!vidId) return '';
    try {
      if (window.HyuStoryExtractor && typeof window.HyuStoryExtractor.getManualOverride === 'function') {
        const ov = window.HyuStoryExtractor.getManualOverride(vidId);
        if (ov && ov.title) return String(ov.title).trim();
      }
      if (window.HyuAiScanner && typeof window.HyuAiScanner.getCachedResult === 'function') {
        const ai = window.HyuAiScanner.getCachedResult(vidId);
        if (ai && ai.verified && ai.title) return String(ai.title).trim();
      }
    } catch (e) {}
    return '';
  }

  function getYtSearchCacheKey(q, depth, expandFull, dateFilter, order) {
    return [
      normalizeVietnameseText(q),
      String(depth),
      expandFull ? '1' : '0',
      String(dateFilter || 'all'),
      String(order || 'relevance')
    ].join('|');
  }

  function readYtSearchCache(key) {
    const entry = ytSearchCache.get(key);
    if (!entry) return null;
    if ((Date.now() - entry.cachedAt) > YT_CACHE_TTL_MS) {
      ytSearchCache.delete(key);
      return null;
    }
    return entry;
  }

  function writeYtSearchCache(key, items, nextPageToken) {
    if (ytSearchCache.size >= 40) {
      const oldestKey = ytSearchCache.keys().next().value;
      if (oldestKey) ytSearchCache.delete(oldestKey);
    }
    ytSearchCache.set(key, {
      items: items.slice(),
      nextPageToken: nextPageToken || '',
      cachedAt: Date.now()
    });
  }

  async function hydrateVideoDetailsBatch(videoIds) {
    const normalized = [];
    const lookup = apiGetLiveVideoObjLookup();
    for (let i = 0; i < videoIds.length; i += 50) {
      const chunk = videoIds.slice(i, i + 50);
      if (chunk.length === 0) continue;
      const vRes = await apiYtFetchPublic('videos', {
        part: 'snippet,contentDetails,statistics,liveStreamingDetails',
        id: chunk.join(',')
      });
      const items = (vRes && Array.isArray(vRes.items)) ? vRes.items : [];
      for (let j = 0; j < items.length; j++) {
        const vObj = apiNormalizeLiveVideo(items[j]);
        if (vObj && vObj.vid_id) {
          normalized.push(vObj);
          if (lookup && typeof lookup.set === 'function') {
            lookup.set(vObj.vid_id, vObj);
          }
        }
      }
    }
    return normalized;
  }

  function getEffectiveMinMaxHours() {
    const customMin = lsState.customMinHours !== '' ? Number(lsState.customMinHours) : NaN;
    const customMax = lsState.customMaxHours !== '' ? Number(lsState.customMaxHours) : NaN;
    const chipObj = DURATION_CHIPS.find((c) => c.key === lsState.durationMinChip);
    const chipMin = chipObj ? chipObj.minHours : 0;
    const minH = Number.isFinite(customMin) && customMin > 0 ? customMin : chipMin;
    const maxH = Number.isFinite(customMax) && customMax > 0 ? customMax : 0;
    return { minH, maxH };
  }

  function matchesQueryTokens(video, queryTokens, strictTitleOnly) {
    if (!queryTokens || queryTokens.length === 0) return true;
    const titleHay = normalizeVietnameseText(
      (video.title || '') + ' ' + (video._aiStoryTitle || '')
    );
    if (strictTitleOnly) {
      return queryTokens.every((t) => titleHay.includes(t));
    }
    const fullHay = normalizeVietnameseText(
      (video.title || '') + ' ' +
      (video._aiStoryTitle || '') + ' ' +
      (video.channel || '') + ' ' +
      (video.genre || '') + ' ' +
      String(video.desc || '').slice(0, 260)
    );
    return queryTokens.every((t) => fullHay.includes(t));
  }

  function recomputeLongSearchFiltered() {
    const savedMatcher = apiBuildSavedVideoMatcher();
    const { minH, maxH } = getEffectiveMinMaxHours();
    const minSec = minH * 3600;
    const maxSec = maxH * 3600;

    const normQuery = normalizeVietnameseText(lsState.query);
    const queryTokens = normQuery ? normQuery.split(/\s+/).filter(Boolean) : [];
    const needClientQueryFilter = lsState.engine !== 'youtube' || lsState.strictTitleMatch;

    const pubCutoffMs = (lsState.engine === 'saved_channels' && lsState.dateFilter !== 'all')
      ? Date.parse(computePublishedAfterIso(lsState.dateFilter))
      : 0;

    const out = [];
    for (let i = 0; i < lsState.rawResults.length; i++) {
      const v = lsState.rawResults[i];
      if (!v || !v.vid_id) continue;
      const sec = Number(v.seconds) || 0;

      if (minSec > 0 && sec < minSec) continue;
      if (maxSec > 0 && sec > maxSec) continue;
      if (lsState.onlyFull && !isFullStoryVideo(v)) continue;
      if (lsState.hideSaved && lsState.engine !== 'vault') {
        if (savedMatcher && typeof savedMatcher.has === 'function' && savedMatcher.has(v)) continue;
      }
      if (pubCutoffMs > 0 && v.publishedAt) {
        const ts = Date.parse(v.publishedAt);
        if (Number.isFinite(ts) && ts < pubCutoffMs) continue;
      }
      if (needClientQueryFilter && queryTokens.length > 0) {
        if (!matchesQueryTokens(v, queryTokens, lsState.strictTitleMatch)) continue;
      }
      out.push(v);
    }

    // Sort results (DEFAULT = 'longest' — Dài nhất → Ngắn nhất!)
    out.sort((a, b) => {
      const secA = Number(a.seconds) || 0;
      const secB = Number(b.seconds) || 0;
      if (lsState.sortBy === 'full_longest') {
        const fa = isFullStoryVideo(a) ? 1 : 0;
        const fb = isFullStoryVideo(b) ? 1 : 0;
        if (fb !== fa) return fb - fa;
        return secB - secA;
      }
      if (lsState.sortBy === 'newest') {
        const ta = a.publishedAt ? (Date.parse(a.publishedAt) || 0) : 0;
        const tb = b.publishedAt ? (Date.parse(b.publishedAt) || 0) : 0;
        if (tb !== ta) return tb - ta;
        return secB - secA;
      }
      if (lsState.sortBy === 'views') {
        const va = Number(a.viewCount) || 0;
        const vb = Number(b.viewCount) || 0;
        if (vb !== va) return vb - va;
        return secB - secA;
      }
      return secB - secA;
    });

    lsState.filteredResults = out;
    const visibleIdSet = new Set(out.map((v) => v.vid_id));
    Array.from(lsState.selectedIds).forEach((id) => {
      if (!visibleIdSet.has(id)) lsState.selectedIds.delete(id);
    });
  }

  function buildRankedSavedChannels(limit) {
    const countByName = new Map();
    const repos = getVideoRepos();
    for (let r = 0; r < repos.length; r++) {
      const list = apiGetRepoData(repos[r].key);
      for (let i = 0; i < list.length; i++) {
        const v = list[i];
        if (!v || !v.channel) continue;
        const ch = String(v.channel).trim();
        if (!ch || ch === 'Kênh mới') continue;
        countByName.set(ch, (countByName.get(ch) || 0) + 1);
      }
    }
    const dir = apiGetChannelDirCache();
    Object.keys(dir).forEach((chName) => {
      const meta = dir[chName];
      if (meta && (meta.uploadsPlaylistId || meta.channelId) && !countByName.has(chName)) {
        countByName.set(chName, 0);
      }
    });

    return Array.from(countByName.entries())
      .map(([name, savedCount]) => ({ name, savedCount }))
      .sort((a, b) => b.savedCount - a.savedCount)
      .slice(0, limit);
  }

  async function runYouTubeSearch(appendMore) {
    const q = String(lsState.query || '').trim();
    if (!q) {
      lsState.rawResults = [];
      lsState.filteredResults = [];
      lsState.hasSearched = false;
      lsState.errorInfo = null;
      updateLongSearchDynamicRegions();
      return;
    }

    if (!apiHasYouTubeApiReady()) {
      lsState.errorInfo = {
        isQuota: false,
        isApiDisabled: true,
        isBridgeMissing: true,
        isBridgeUpgrade: false,
        message: 'Chưa kết nối Cầu Nối YouTube Vĩnh Viễn v2. Hãy bấm nút bên dưới để nối 1 lần dùng trọn đời, hoặc tìm ngay trong Kho Đã Lưu (0 Quota)!'
      };
      lsState.loading = false;
      lsState.loadingMore = false;
      updateLongSearchDynamicRegions();
      return;
    }

    const runId = ++lsState.searchRunId;
    lsState.scanCancelled = false;
    lsState.errorInfo = null;
    lsState.lastBatchBanner = '';
    lsState.hasSearched = true;

    const cacheKey = getYtSearchCacheKey(
      q, lsState.ytDepth, lsState.expandFull, lsState.dateFilter, lsState.ytOrder
    );

    if (!appendMore) {
      lsState.ytCacheHit = false;
      const cached = readYtSearchCache(cacheKey);
      if (cached) {
        lsState.rawResults = cached.items.slice();
        lsState.ytNextPageToken = cached.nextPageToken || '';
        lsState.ytCacheHit = true;
        lsState.loading = false;
        lsState.visibleLimit = 100;
        recomputeLongSearchFiltered();
        updateLongSearchDynamicRegions();
        return;
      }
      lsState.loading = true;
      lsState.rawResults = [];
      lsState.filteredResults = [];
      lsState.selectedIds.clear();
      lsState.ytNextPageToken = '';
      lsState.visibleLimit = 100;
    } else {
      if (!lsState.ytNextPageToken || lsState.loadingMore) return;
      lsState.loadingMore = true;
    }

    lsState.progressPct = 10;
    lsState.progressText = appendMore
      ? 'Đang quét thêm 50 video dài từ YouTube...'
      : `Đang săn video siêu dài trên YouTube cho "${q}"...`;
    updateLongSearchDynamicRegions();

    try {
      const publishedAfter = computePublishedAfterIso(lsState.dateFilter);
      const collectedIds = [];
      const preHydratedItems = [];
      let usedWebFallback = false;
      const seenIds = new Set(appendMore ? lsState.rawResults.map((x) => x.vid_id) : []);

      const pushSearchItems = (items, fromWebFallback) => {
        if (fromWebFallback) usedWebFallback = true;
        for (let i = 0; i < items.length; i++) {
          const it = items[i];
          const vid = it && it.id && it.id.videoId;
          if (!vid || seenIds.has(vid)) continue;
          seenIds.add(vid);
          if (fromWebFallback && Number(it._durationSeconds) > 0) {
            const sn = it.snippet || {};
            const sec = Number(it._durationSeconds) || 0;
            const thumb = (sn.thumbnails && (sn.thumbnails.high?.url || sn.thumbnails.medium?.url)) || `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;
            preHydratedItems.push({
              vid_id: vid,
              title: sn.title || 'Video YouTube',
              channel: sn.channelTitle || 'YouTube',
              channelId: sn.channelId || '',
              desc: sn.description || '',
              publishedAt: sn.publishedAt || '',
              thumb,
              seconds: sec,
              duration: formatDurationHms(sec),
              viewCount: Number(it._viewCount) || 0,
              likeCount: 0,
              commentCount: 0,
              isShort: sec > 0 && sec <= 65,
              genre: 'Review Truyện'
            });
          } else {
            collectedIds.push(vid);
          }
        }
      };

      const baseParams = {
        part: 'snippet',
        type: 'video',
        videoDuration: 'long',
        maxResults: '50',
        order: lsState.ytOrder || 'relevance'
      };
      if (publishedAfter) baseParams.publishedAfter = publishedAfter;

      if (appendMore) {
        const res = await apiYtFetchPublic('search', {
          ...baseParams,
          q,
          pageToken: lsState.ytNextPageToken
        });
        if (runId !== lsState.searchRunId || lsState.scanCancelled) return;
        pushSearchItems((res && res.items) || [], Boolean(res && res._fromWebFallback));
        lsState.ytNextPageToken = (res && res.nextPageToken) || '';
      } else {
        const pagesToFetch = Math.max(1, Math.min(5, Number(lsState.ytDepth) || 3));
        const shouldExpandFull = Boolean(lsState.expandFull && !queryAlreadyContainsFullHint(q));
        const totalSteps = pagesToFetch + (shouldExpandFull ? 1 : 0) + 1;
        let stepDone = 0;

        let pageToken = '';
        for (let p = 0; p < pagesToFetch; p++) {
          if (runId !== lsState.searchRunId || lsState.scanCancelled) return;
          lsState.progressText = `Đang tìm trang ${p + 1}/${pagesToFetch} trên YouTube (đã gom ${collectedIds.length + preHydratedItems.length} ứng viên)...`;
          lsState.progressPct = Math.round((++stepDone / totalSteps) * 75);
          updateLongSearchProgressDom();

          const params = { ...baseParams, q };
          if (pageToken) params.pageToken = pageToken;
          const res = await apiYtFetchPublic('search', params);
          if (runId !== lsState.searchRunId || lsState.scanCancelled) return;
          pushSearchItems((res && res.items) || [], Boolean(res && res._fromWebFallback));
          pageToken = (res && res.nextPageToken) || '';
          lsState.ytNextPageToken = pageToken;
          if (!pageToken) break;
        }

        // Companion "full trọn bộ" search expansion to unearth 30h-150h marathons
        if (shouldExpandFull && !lsState.scanCancelled && runId === lsState.searchRunId) {
          lsState.progressText = `⚡ Đang mở rộng tìm "${q} full trọn bộ" (đã gom ${collectedIds.length + preHydratedItems.length} ứng viên)...`;
          lsState.progressPct = Math.round((++stepDone / totalSteps) * 80);
          updateLongSearchProgressDom();
          try {
            const compRes = await apiYtFetchPublic('search', {
              ...baseParams,
              q: `${q} full trọn bộ`
            });
            if (runId !== lsState.searchRunId || lsState.scanCancelled) return;
            pushSearchItems((compRes && compRes.items) || [], Boolean(compRes && compRes._fromWebFallback));
          } catch (compErr) {
            if (collectedIds.length === 0 && preHydratedItems.length === 0) throw compErr;
          }
        }
      }

      if (runId !== lsState.searchRunId || lsState.scanCancelled) return;

      let detailed = preHydratedItems.slice();
      if (collectedIds.length > 0) {
        lsState.progressText = `⏱ Đang lấy thời lượng chính xác & thống kê cho ${collectedIds.length} video...`;
        lsState.progressPct = 88;
        updateLongSearchProgressDom();
        const hydrated = await hydrateVideoDetailsBatch(collectedIds);
        if (runId !== lsState.searchRunId || lsState.scanCancelled) return;
        detailed = detailed.concat(hydrated);
      }
      lsState.usedWebFallback = usedWebFallback;

      if (appendMore) {
        const existingMap = new Set(lsState.rawResults.map((x) => x.vid_id));
        detailed.forEach((v) => {
          if (!existingMap.has(v.vid_id)) {
            existingMap.add(v.vid_id);
            lsState.rawResults.push(v);
          }
        });
      } else {
        lsState.rawResults = detailed;
      }

      writeYtSearchCache(cacheKey, lsState.rawResults, lsState.ytNextPageToken);
      recomputeLongSearchFiltered();
    } catch (err) {
      if (runId !== lsState.searchRunId) return;
      lsState.errorInfo = classifyYouTubeApiError(err);
    } finally {
      if (runId === lsState.searchRunId) {
        lsState.loading = false;
        lsState.loadingMore = false;
        lsState.progressPct = 100;
        updateLongSearchDynamicRegions();
      }
    }
  }

  async function runSavedChannelsSearch() {
    if (!apiHasYouTubeApiReady()) {
      lsState.errorInfo = {
        isQuota: false,
        isApiDisabled: true,
        isBridgeMissing: true,
        isBridgeUpgrade: false,
        message: 'Cần kết nối Cầu Nối YouTube Vĩnh Viễn v2 để quét các kênh đã lưu. Hãy bấm mở Cầu Nối hoặc tìm ngay trong Kho Đã Lưu (0 Quota)!'
      };
      lsState.loading = false;
      updateLongSearchDynamicRegions();
      return;
    }

    const runId = ++lsState.searchRunId;
    lsState.scanCancelled = false;
    lsState.errorInfo = null;
    lsState.lastBatchBanner = '';
    lsState.hasSearched = true;
    lsState.loading = true;
    lsState.rawResults = [];
    lsState.filteredResults = [];
    lsState.selectedIds.clear();
    lsState.ytNextPageToken = '';
    lsState.visibleLimit = 100;

    const topChannels = buildRankedSavedChannels(Number(lsState.channelScope) || 25);
    if (topChannels.length === 0) {
      lsState.loading = false;
      lsState.errorInfo = {
        isQuota: false,
        isApiDisabled: false,
        message: 'Chưa có kênh YouTube nào trong các kho của bạn để quét chéo.'
      };
      updateLongSearchDynamicRegions();
      return;
    }

    lsState.progressPct = 5;
    lsState.progressText = `📡 Chuẩn bị quét chéo ${topChannels.length} kênh đã lưu (chỉ 1 quota/50 video)...`;
    updateLongSearchDynamicRegions();

    const seenIds = new Set();
    const gathered = [];
    const CONCURRENCY = 3;
    let completed = 0;
    let firstError = null;

    try {
      for (let i = 0; i < topChannels.length; i += CONCURRENCY) {
        if (runId !== lsState.searchRunId || lsState.scanCancelled) break;
        const batch = topChannels.slice(i, i + CONCURRENCY);
        const batchNames = batch.map((c) => c.name).join(', ');
        lsState.progressText = `📡 Đang quét kênh ${Math.min(topChannels.length, i + 1)}–${Math.min(topChannels.length, i + batch.length)}/${topChannels.length}: ${batchNames} • Đã gom ${gathered.length} video`;
        lsState.progressPct = Math.max(6, Math.round((completed / topChannels.length) * 100));
        updateLongSearchProgressDom();

        let hitFatal = null;
        await Promise.all(batch.map(async (ch) => {
          try {
            const res = await apiFetchChannelLiveUploads(ch.name, { maxResults: 50 });
            if (res && res.ok && Array.isArray(res.items)) {
              for (let k = 0; k < res.items.length; k++) {
                const v = res.items[k];
                if (v && v.vid_id && !seenIds.has(v.vid_id)) {
                  seenIds.add(v.vid_id);
                  gathered.push(v);
                }
              }
            } else if (res && res.error && !firstError) {
              firstError = classifyYouTubeApiError(new Error(res.error));
            }
          } catch (err) {
            const info = classifyYouTubeApiError(err);
            if (!firstError) firstError = info;
            if (info.isQuota || info.isApiDisabled) hitFatal = info;
          } finally {
            completed++;
          }
        }));

        if (runId !== lsState.searchRunId) return;
        lsState.rawResults = gathered.slice();
        recomputeLongSearchFiltered();
        updateLongSearchDynamicRegions();

        if (hitFatal) {
          lsState.errorInfo = hitFatal;
          break;
        }
      }
      if (runId === lsState.searchRunId && !lsState.errorInfo && gathered.length === 0 && firstError) {
        lsState.errorInfo = firstError;
      }
    } finally {
      if (runId === lsState.searchRunId) {
        lsState.loading = false;
        lsState.progressPct = 100;
        recomputeLongSearchFiltered();
        updateLongSearchDynamicRegions();
      }
    }
  }

  function runVaultSearch() {
    lsState.searchRunId++;
    lsState.loading = false;
    lsState.loadingMore = false;
    lsState.errorInfo = null;
    lsState.lastBatchBanner = '';
    lsState.hasSearched = true;
    lsState.ytNextPageToken = '';
    lsState.visibleLimit = 100;

    const repos = getVideoRepos();
    const byVid = new Map();
    for (let r = 0; r < repos.length; r++) {
      const repo = repos[r];
      const list = apiGetRepoData(repo.key);
      for (let i = 0; i < list.length; i++) {
        const v = list[i];
        if (!v || !v.vid_id) continue;
        if (byVid.has(v.vid_id)) {
          const existing = byVid.get(v.vid_id);
          if (!existing._repos.some((x) => x.key === repo.key)) {
            existing._repos.push({ key: repo.key, name: repo.name, icon: repo.icon });
          }
        } else {
          byVid.set(v.vid_id, {
            ...v,
            _repoKey: repo.key,
            _repoName: repo.name,
            _repoIcon: repo.icon,
            _repos: [{ key: repo.key, name: repo.name, icon: repo.icon }],
            _aiStoryTitle: getAiStoryTitleForVideo(v.vid_id)
          });
        }
      }
    }

    lsState.rawResults = Array.from(byVid.values());
    recomputeLongSearchFiltered();
    updateLongSearchDynamicRegions();
  }

  function executeActiveEngineSearch() {
    if (lsState.engine === 'vault') {
      runVaultSearch();
    } else if (lsState.engine === 'saved_channels') {
      runSavedChannelsSearch();
    } else {
      runYouTubeSearch(false);
    }
  }

  // ---- Long Search Rendering Helpers ----
  function updateLongSearchProgressDom() {
    const slot = document.getElementById('lsProgressSlot');
    if (!slot) return;
    if (!lsState.loading && !lsState.loadingMore) {
      slot.innerHTML = '';
      slot.classList.add('is-hidden');
      return;
    }
    slot.classList.remove('is-hidden');
    const pct = Math.max(8, Math.min(100, Math.round(lsState.progressPct || 12)));
    slot.innerHTML = `
      <div class="ls-progress-head">
        <div class="ls-progress-status">
          <span class="ls-progress-dot"></span>
          <span>${escHtml(lsState.progressText || 'Đang tìm kiếm...')}</span>
        </div>
        <div class="ls-progress-meta">
          <span class="ls-progress-pct">${pct}%</span>
          <button type="button" class="ls-cancel-btn" data-action="ls-stop-scan">⏹ Dừng</button>
        </div>
      </div>
      <div class="ls-progress-track">
        <div class="ls-progress-fill" style="--ls-progress:${(pct / 100).toFixed(3)};"></div>
      </div>
    `;
  }

  function renderLongSearchErrorHtml() {
    if (!lsState.errorInfo) return '';
    const vaultCount = getTotalVaultVideoCount();
    const isUpgrade = Boolean(lsState.errorInfo.isBridgeUpgrade);
    const isMissing = Boolean(lsState.errorInfo.isBridgeMissing);
    const title = isUpgrade
      ? '⬆️ Cần cập nhật Script Cầu Nối Vĩnh Viễn lên bản v2 (20 giây)'
      : (isMissing
        ? '⚡ Chưa kết nối Cầu Nối YouTube Vĩnh Viễn v2'
        : (lsState.errorInfo.isQuota
          ? '⚠️ Cầu Nối YouTube đã chạm giới hạn Quota hôm nay'
          : (lsState.errorInfo.isApiDisabled
            ? '⚡ Cầu Nối YouTube chưa sẵn sàng'
            : '⚠️ Không thể tìm kiếm trên YouTube lúc này')));
    const cleanRawMsg = String(lsState.errorInfo.message || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    const displayMsg = isUpgrade
      ? 'Cầu Nối Apps Script của bạn đang ở bản v1 cũ. Hãy bấm "⚡ Mở Cầu Nối → Copy Code v2" dán đè vào dự án cũ → chọn Triển khai phiên bản mới (giữ nguyên URL cũ, mất đúng 20 giây) để chạy Săn Video Siêu Dài & Quét Kênh!'
      : (lsState.errorInfo.isQuota
        ? 'Hạn mức YouTube Data API trên Apps Script đã chạm trần hôm nay (tự reset 14:00 giờ VN). Bạn có thể chuyển ngay sang "Quét chéo Kênh Đã Lưu" (tiết kiệm 100×) hoặc "Tất Cả Kho Đã Lưu" (0 Quota) bên dưới!'
        : (cleanRawMsg || 'Vui lòng thử lại sau hoặc chuyển sang chế độ Quét chéo Kênh / Kho Đã Lưu.'));

    return `
      <div class="ls-error-banner" style="margin-bottom:14px;">
        <strong>${escHtml(title)}</strong>
        <div>${escHtml(displayMsg)}</div>
        <div class="ls-error-actions">
          ${(isUpgrade || isMissing || lsState.errorInfo.isApiDisabled) ? `
            <button type="button" class="ch-batch-pill is-primary" data-action="ls-open-bridge">
              ${isUpgrade ? '⬆️ Mở Cầu Nối & Copy Code v2 (20s)' : '⚡ Kết Nối Cầu Nối Vĩnh Viễn v2'}
            </button>
          ` : ''}
          ${lsState.engine !== 'saved_channels' ? `
            <button type="button" class="ch-batch-pill is-primary" data-action="ls-switch-engine" data-engine="saved_channels">
              📡 Quét chéo Kênh Đã Lưu (tiết kiệm 100× Quota)
            </button>
          ` : ''}
          ${lsState.engine !== 'vault' ? `
            <button type="button" class="ch-batch-pill is-full" data-action="ls-switch-engine" data-engine="vault">
              🗂️ Tìm trong ${vaultCount.toLocaleString('vi-VN')}+ Video Đã Lưu (0 Quota)
            </button>
          ` : ''}
        </div>
      </div>
    `;
  }

  function renderLongSearchStatsHtml() {
    if (!lsState.hasSearched && lsState.rawResults.length === 0) return '';
    const totalRaw = lsState.rawResults.length;
    const totalFiltered = lsState.filteredResults.length;
    const fullCount = lsState.filteredResults.filter((v) => isFullStoryVideo(v)).length;
    const ultraCount = lsState.filteredResults.filter((v) => (Number(v.seconds) || 0) >= 20 * 3600).length;
    const cacheTag = (lsState.engine === 'youtube' && lsState.ytCacheHit)
      ? '<span class="ls-stat-pill is-emerald">⚡ Cache 15p (0 Quota)</span>'
      : ((lsState.engine === 'youtube' && lsState.usedWebFallback)
        ? '<span class="ls-stat-pill is-emerald">🌐 Web Fallback (0 Quota)</span>'
        : '');

    return `
      <div class="ls-summary-stats">
        <span class="ls-stat-pill is-accent">🎯 ${totalFiltered.toLocaleString('vi-VN')} / ${totalRaw.toLocaleString('vi-VN')} video</span>
        <span class="ls-stat-pill">⏱ >= 20h: ${ultraCount}</span>
        <span class="ls-stat-pill is-emerald">📚 Full: ${fullCount}</span>
        ${cacheTag}
      </div>
      <select class="ls-sort-select" id="lsSortSelect" aria-label="Sắp xếp kết quả">
        <option value="longest"${lsState.sortBy === 'longest' ? ' selected' : ''}>⏱ Dài nhất → Ngắn nhất</option>
        <option value="full_longest"${lsState.sortBy === 'full_longest' ? ' selected' : ''}>🔥 Ưu tiên Full + Dài nhất</option>
        <option value="newest"${lsState.sortBy === 'newest' ? ' selected' : ''}>🆕 Mới đăng nhất</option>
        <option value="views"${lsState.sortBy === 'views' ? ' selected' : ''}>👁️ Nhiều lượt xem nhất</option>
      </select>
    `;
  }

  function renderLongSearchResultsHtml() {
    const banners = [];
    if (lsState.errorInfo) banners.push(renderLongSearchErrorHtml());
    if (lsState.lastBatchBanner) {
      banners.push(`<div class="ls-success-banner">${escHtml(lsState.lastBatchBanner)}</div>`);
    }

    if (!lsState.hasSearched && lsState.engine === 'youtube' && !lsState.loading) {
      const chips = STARTER_SUGGESTIONS.map((s) =>
        `<button type="button" class="ls-suggestion-chip" data-action="ls-starter" data-query="${escAttr(s)}">🔎 ${escHtml(s)}</button>`
      ).join('');
      return banners.join('') + `
        <div class="ls-empty-state">
          <div class="ls-empty-icon">🔭</div>
          <div class="ls-empty-title">Săn Video Review / Audio Siêu Dài (20h – 150h+)</div>
          <div class="ls-empty-desc">
            Nhập thể loại hoặc tên truyện bất kỳ. Hệ thống săn video dài (&gt;20p), tự mở rộng truy vấn <strong>"full trọn bộ"</strong>, lấy thời lượng chính xác từng giây và xếp <strong>Dài nhất lên đầu</strong>!
          </div>
          <div class="ls-suggestions-row" style="justify-content:center; margin-top:6px;">${chips}</div>
        </div>
      `;
    }

    if (lsState.loading && lsState.filteredResults.length === 0) {
      return banners.join('') + `
        <div class="ls-results-grid">
          ${Array.from({ length: 6 }, () => `
            <div class="ls-skeleton-card">
              <div class="ls-skeleton-thumb"></div>
              <div class="ls-skeleton-body">
                <div class="ls-skeleton-line"></div>
                <div class="ls-skeleton-line is-short"></div>
              </div>
            </div>
          `).join('')}
        </div>
      `;
    }

    if (lsState.filteredResults.length === 0) {
      if (lsState.errorInfo && lsState.rawResults.length === 0) return banners.join('');
      return banners.join('') + `
        <div class="ls-empty-state">
          <div class="ls-empty-icon">📭</div>
          <div class="ls-empty-title">Không tìm thấy video khớp bộ lọc hiện tại</div>
          <div class="ls-empty-desc">
            ${lsState.rawResults.length > 0
              ? `Đang có ${lsState.rawResults.length} video nhưng bị bộ lọc thời lượng / Full / tiêu đề ẩn đi. Hãy nới mốc giờ hoặc tắt bớt bộ lọc!`
              : 'Thử từ khóa ngắn hơn, chọn độ sâu 5 trang (250 video) hoặc chuyển sang tab Quét Chéo Kênh / Kho Đã Lưu.'}
          </div>
          ${lsState.rawResults.length > 0 ? '<button type="button" class="ch-batch-pill is-primary" data-action="ls-reset-filters">🔄 Xóa bộ lọc thời lượng &amp; Full</button>' : ''}
        </div>
      `;
    }

    const savedMatcher = apiBuildSavedVideoMatcher();
    const slice = lsState.filteredResults.slice(0, lsState.visibleLimit);
    const cardsHtml = slice.map((v, idx) => {
      const isSelected = lsState.selectedIds.has(v.vid_id);
      const isFull = isFullStoryVideo(v);
      const isSaved = lsState.engine === 'vault' || (savedMatcher && typeof savedMatcher.has === 'function' && savedMatcher.has(v));
      const tier = getDurationTierClass(v.seconds);
      const thumb = getSafeThumbUrl(v);
      const viewsStr = formatCompactViews(v.viewCount);
      const dateStr = formatRelativeDateVi(v.publishedAt);
      const hms = v.duration || formatDurationHms(v.seconds);

      const topRightPill = lsState.engine === 'vault' && Array.isArray(v._repos) && v._repos.length > 0
        ? `<span class="ls-source-pill" title="${escAttr(v._repos.map((r) => r.name).join(', '))}">${escHtml(v._repos[0].icon)} ${escHtml(v._repos[0].name)}</span>`
        : (isSaved && lsState.engine !== 'vault' ? '<span class="ls-saved-pill">✓ Đã có</span>' : '');

      const aiStoryBadge = v._aiStoryTitle
        ? `<div class="ls-ai-pill" title="${escAttr('Tên truyện AI: ' + v._aiStoryTitle)}">📖 ${escHtml(v._aiStoryTitle)}</div>`
        : '';

      return `
        <article class="ls-card${isSelected ? ' is-selected' : ''}${isSaved && lsState.engine !== 'vault' ? ' is-saved' : ''}" data-vid="${escAttr(v.vid_id)}">
          <div class="ls-thumb-wrap" data-action="ls-preview-video" data-idx="${idx}" title="Mở Video Modal đầy đủ">
            ${thumb ? `<img class="ls-thumb" src="${escAttr(thumb)}" alt="" loading="lazy">` : ''}
            <button type="button" class="ls-check-btn${isSelected ? ' is-checked' : ''}" data-action="ls-toggle-item" data-vid="${escAttr(v.vid_id)}" aria-label="${isSelected ? 'Bỏ chọn' : 'Chọn video'}" aria-pressed="${isSelected ? 'true' : 'false'}">${isSelected ? '✓' : ''}</button>
            ${topRightPill}
            ${isFull ? '<span class="ls-full-badge">📚 FULL</span>' : ''}
            <span class="ls-dur-badge ${tier}">${escHtml(formatHoursChip(v.seconds))}</span>
          </div>
          <div class="ls-card-body">
            <h4 class="ls-card-title" data-action="ls-preview-video" data-idx="${idx}">${escHtml(v.title)}</h4>
            ${aiStoryBadge}
            <div class="ls-card-meta">
              <div class="ls-card-channel" title="${escAttr(v.channel || '')}">📺 ${escHtml(v.channel || 'YouTube')}</div>
              <div class="ls-card-stats">
                <span>⏱ ${escHtml(hms)}</span>
                ${viewsStr ? `<span>👁️ ${escHtml(viewsStr)}</span>` : ''}
                ${dateStr ? `<span>📅 ${escHtml(dateStr)}</span>` : ''}
              </div>
            </div>
            <div class="ls-card-actions">
              <button type="button" class="ls-act-btn is-play" data-action="ls-preview-video" data-idx="${idx}">▶ Xem</button>
              <button type="button" class="ls-act-btn" data-action="ls-open-channel" data-idx="${idx}" title="Mở trang kênh trực tiếp trên web">📺 Vào Kênh</button>
              ${isSaved && lsState.engine !== 'vault'
                ? '<button type="button" class="ls-act-btn is-saved" disabled>✓ Đã có</button>'
                : `<button type="button" class="ls-act-btn is-save" data-action="ls-save-one" data-idx="${idx}" data-vid="${escAttr(v.vid_id)}">${lsState.engine === 'vault' ? '➕ Copy' : '➕ Lưu'}</button>`
              }
            </div>
          </div>
        </article>
      `;
    }).join('');

    const bottomActions = [];
    if (lsState.filteredResults.length > lsState.visibleLimit) {
      const rem = lsState.filteredResults.length - lsState.visibleLimit;
      bottomActions.push(
        `<button type="button" class="ls-batch-sub-btn" data-action="ls-show-more-local">⬇ Xem thêm ${Math.min(100, rem)} kết quả (còn ${rem})</button>`
      );
    }
    if (lsState.engine === 'youtube' && lsState.ytNextPageToken && !lsState.loading) {
      bottomActions.push(
        `<button type="button" class="ls-batch-import-btn" data-action="ls-yt-load-more"${lsState.loadingMore ? ' disabled' : ''}>${lsState.loadingMore ? '⏳ Đang tải thêm...' : '+ Quét thêm 50 video nữa'}</button>`
      );
    }

    const bottomHtml = bottomActions.length > 0
      ? `<div class="ls-load-more-wrap">${bottomActions.join('')}</div>`
      : '';

    return banners.join('') + `<div class="ls-results-grid">${cardsHtml}</div>${bottomHtml}`;
  }

  function renderLongSearchFooterHtml() {
    let selectedCount = 0;
    let selectedSeconds = 0;
    for (let i = 0; i < lsState.filteredResults.length; i++) {
      const v = lsState.filteredResults[i];
      if (lsState.selectedIds.has(v.vid_id)) {
        selectedCount++;
        selectedSeconds += (Number(v.seconds) || 0);
      }
    }
    const repoName = getSelectedRepoDisplayName(lsState.targetRepo);
    const hasYt = repoHasYouTubeLink(lsState.targetRepo);
    const hrsStr = formatTotalHoursLabel(selectedSeconds);

    return `
      <div class="ls-batch-summary">
        <div class="ls-batch-summary-main">Đã chọn ${selectedCount} video${selectedCount > 0 ? ` (${escHtml(hrsStr)})` : ''}</div>
        <div class="ls-batch-summary-sub">
          <div class="ls-filter-row" style="gap:5px;">
            <button type="button" class="ls-chip" data-action="ls-sel-all">☑ Tất cả</button>
            <button type="button" class="ls-chip" data-action="ls-sel-20h">⏱ >= 20h</button>
            <button type="button" class="ls-chip" data-action="ls-sel-50h">🔥 >= 50h</button>
            <button type="button" class="ls-chip" data-action="ls-sel-full">📚 Full</button>
            <button type="button" class="ls-chip" data-action="ls-sel-none">☐ Bỏ chọn</button>
          </div>
        </div>
      </div>
      <div class="ls-batch-controls">
        <select class="ls-repo-select" id="lsTargetRepoSelect" aria-label="Kho đích">
          ${buildTargetRepoOptionsHtml(lsState.targetRepo)}
        </select>
        <label class="ls-yt-push-toggle" title="${hasYt ? 'Tự đẩy video đã lưu lên Playlist YouTube gắn với kho này' : 'Kho này chưa liên kết Playlist YouTube'}">
          <input type="checkbox" id="lsPushYtToggle"${lsState.pushToYouTube ? ' checked' : ''}${hasYt ? '' : ' disabled'}>
          <span>📺 Tự đẩy YT${hasYt ? '' : ' (chưa gắn)'}</span>
        </label>
        <button type="button" class="ls-batch-import-btn" data-action="ls-commit-batch"${selectedCount === 0 ? ' disabled' : ''}>
          ⚡ Thêm ${selectedCount} video vào ${escHtml(repoName)}
        </button>
      </div>
    `;
  }

  function renderEngineDepthControlsHtml() {
    if (lsState.engine === 'youtube') {
      return `
        <select class="ls-depth-select" id="lsYtDepthSelect" aria-label="Độ sâu quét">
          <option value="1"${lsState.ytDepth === 1 ? ' selected' : ''}>50 video (1 trang)</option>
          <option value="3"${lsState.ytDepth === 3 ? ' selected' : ''}>150 video (3 trang)</option>
          <option value="5"${lsState.ytDepth === 5 ? ' selected' : ''}>250 video (5 trang)</option>
        </select>
      `;
    }
    if (lsState.engine === 'saved_channels') {
      return `
        <select class="ls-depth-select" id="lsChannelScopeSelect" aria-label="Số kênh quét">
          <option value="10"${lsState.channelScope === 10 ? ' selected' : ''}>Top 10 kênh</option>
          <option value="25"${lsState.channelScope === 25 ? ' selected' : ''}>Top 25 kênh</option>
          <option value="50"${lsState.channelScope === 50 ? ' selected' : ''}>Top 50 kênh</option>
        </select>
      `;
    }
    return '';
  }

  function renderEngineFilterExtrasHtml() {
    if (lsState.engine === 'youtube') {
      return `
        <select class="ls-sort-select" id="lsYtOrderSelect" style="margin-left:0;" aria-label="Thứ tự API">
          <option value="relevance"${lsState.ytOrder === 'relevance' ? ' selected' : ''}>API: Liên quan</option>
          <option value="viewCount"${lsState.ytOrder === 'viewCount' ? ' selected' : ''}>API: Nhiều xem</option>
          <option value="date"${lsState.ytOrder === 'date' ? ' selected' : ''}>API: Mới nhất</option>
        </select>
        <select class="ls-sort-select" id="lsDateFilterSelect" style="margin-left:0;" aria-label="Ngày đăng">
          <option value="all"${lsState.dateFilter === 'all' ? ' selected' : ''}>📅 Mọi lúc</option>
          <option value="week"${lsState.dateFilter === 'week' ? ' selected' : ''}>📅 1 tuần</option>
          <option value="month"${lsState.dateFilter === 'month' ? ' selected' : ''}>📅 1 tháng</option>
          <option value="3months"${lsState.dateFilter === '3months' ? ' selected' : ''}>📅 3 tháng</option>
          <option value="year"${lsState.dateFilter === 'year' ? ' selected' : ''}>📅 1 năm</option>
        </select>
        <label class="ls-toggle-chip" title="Tự chạy thêm 1 truy vấn kèm 'full trọn bộ' để săn bộ 30h-150h">
          <input type="checkbox" id="lsExpandFullToggle"${lsState.expandFull ? ' checked' : ''}>
          <span>⚡ Mở rộng tìm Full / Trọn bộ</span>
        </label>
      `;
    }
    if (lsState.engine === 'saved_channels') {
      return `
        <select class="ls-sort-select" id="lsDateFilterSelect" style="margin-left:0;" aria-label="Ngày đăng">
          <option value="all"${lsState.dateFilter === 'all' ? ' selected' : ''}>📅 Mọi lúc</option>
          <option value="week"${lsState.dateFilter === 'week' ? ' selected' : ''}>📅 1 tuần</option>
          <option value="month"${lsState.dateFilter === 'month' ? ' selected' : ''}>📅 1 tháng</option>
          <option value="3months"${lsState.dateFilter === '3months' ? ' selected' : ''}>📅 3 tháng</option>
          <option value="year"${lsState.dateFilter === 'year' ? ' selected' : ''}>📅 1 năm</option>
        </select>
      `;
    }
    return '';
  }

  function updateLongSearchDynamicRegions() {
    document.querySelectorAll('#longSearchModalBody .ls-engine-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.engine === lsState.engine);
    });

    document.querySelectorAll('#lsDurationChips .ls-chip').forEach((btn) => {
      const isAct = btn.dataset.dur === lsState.durationMinChip;
      btn.classList.toggle('active', isAct);
      btn.setAttribute('aria-pressed', String(isAct));
    });

    const hideSavedLabel = document.getElementById('lsHideSavedLabel');
    if (hideSavedLabel) {
      hideSavedLabel.style.display = lsState.engine === 'vault' ? 'none' : 'inline-flex';
    }

    updateLongSearchProgressDom();

    const statsBar = document.getElementById('lsStatsBar');
    if (statsBar) {
      const html = renderLongSearchStatsHtml();
      statsBar.innerHTML = html;
      statsBar.style.display = html ? '' : 'none';
    }

    const resultsArea = document.getElementById('lsResultsArea');
    if (resultsArea) resultsArea.innerHTML = renderLongSearchResultsHtml();

    const footerBar = document.getElementById('lsFooterBar');
    if (footerBar) {
      if (lsState.filteredResults.length > 0) {
        footerBar.innerHTML = renderLongSearchFooterHtml();
        footerBar.style.display = '';
      } else {
        footerBar.innerHTML = '';
        footerBar.style.display = 'none';
      }
    }
  }

  function renderLongSearchFullModal() {
    const body = document.getElementById('longSearchModalBody');
    if (!body) return;
    ensureBaseStyles();

    const vaultTotal = getTotalVaultVideoCount();
    const durChipsHtml = DURATION_CHIPS.map((c) => {
      const label = (c.key === 'all' && lsState.engine !== 'youtube') ? 'Tất cả' : c.label;
      const active = c.key === lsState.durationMinChip ? ' active' : '';
      return `<button type="button" class="ls-chip${active}" data-action="ls-dur-chip" data-dur="${escAttr(c.key)}" aria-pressed="${c.key === lsState.durationMinChip ? 'true' : 'false'}">${escHtml(label)}</button>`;
    }).join('');

    const searchBtnLabel = lsState.engine === 'saved_channels'
      ? '📡 Quét Kênh'
      : (lsState.engine === 'vault' ? '🔎 Lọc Kho' : '🔭 Săn Video');

    const placeholderText = lsState.engine === 'vault'
      ? 'Tìm tên truyện, tên truyện AI, kênh, thể loại... (gõ là lọc tức thì, 0 Quota)'
      : (lsState.engine === 'saved_channels'
        ? 'Lọc theo từ khóa (để trống để gom tất cả video siêu dài từ các kênh đã lưu)...'
        : 'Nhập từ khóa săn video siêu dài (VD: tu tiên trọng sinh full bộ, review manhwa)...');

    body.innerHTML = `
      <div class="ls-header">
        <div class="ls-header-top">
          <div class="ls-title-group">
            <h3 class="ls-title">
              🔭 Săn Video Siêu Dài &amp; Trọn Bộ
              <span class="ls-title-badge">20h • 50h • 100h+</span>
            </h3>
            <p class="ls-subtitle">Tìm kiếm chuyên sâu video review/audio thời lượng khủng, ưu tiên Full Bộ &amp; mặc định xếp <strong>Dài nhất → Ngắn nhất</strong>.</p>
          </div>
          <button type="button" class="ls-close-btn" data-action="ls-close" aria-label="Đóng">✕</button>
        </div>

        <div class="ls-engine-tabs" role="tablist">
          <button type="button" class="ls-engine-tab${lsState.engine === 'youtube' ? ' active' : ''}" data-action="ls-switch-engine" data-engine="youtube">
            🌐 Toàn YouTube <span class="ls-engine-count">&gt;20p</span>
          </button>
          <button type="button" class="ls-engine-tab${lsState.engine === 'saved_channels' ? ' active' : ''}" data-action="ls-switch-engine" data-engine="saved_channels">
            📡 Quét Chéo Kênh Đã Lưu <span class="ls-engine-count">1Q/50</span>
          </button>
          <button type="button" class="ls-engine-tab${lsState.engine === 'vault' ? ' active' : ''}" data-action="ls-switch-engine" data-engine="vault">
            🗂️ Tất Cả Kho Đã Lưu <span class="ls-engine-count">${vaultTotal.toLocaleString('vi-VN')}</span>
          </button>
        </div>
      </div>

      <div class="ls-controls-bar">
        <form class="ls-search-row" id="lsSearchForm">
          <div class="ls-search-input-wrap">
            <span class="ls-search-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="11" cy="11" r="7"/><path stroke-linecap="round" d="M21 21l-4.35-4.35"/></svg>
            </span>
            <input type="text" class="ls-search-input" id="lsQueryInput" value="${escAttr(lsState.query)}" placeholder="${escAttr(placeholderText)}" autocomplete="off">
            <button type="button" class="ls-search-clear" data-action="ls-clear-query" title="Xóa từ khóa">✕</button>
          </div>
          ${renderEngineDepthControlsHtml()}
          <button type="submit" class="ls-scan-btn" id="lsSearchSubmitBtn">${escHtml(searchBtnLabel)}</button>
        </form>

        <div class="ls-filter-panel">
          <div class="ls-filter-row" id="lsDurationChips">
            <span class="ls-filter-label">⏱ Thời lượng:</span>
            <div class="ls-filter-group">
              ${durChipsHtml}
              <div class="ls-hour-range">
                <span>Min</span>
                <input type="number" min="0" step="1" class="ls-hour-input" id="lsMinHoursInput" value="${escAttr(lsState.customMinHours)}" placeholder="0">
                <span>– Max</span>
                <input type="number" min="0" step="1" class="ls-hour-input" id="lsMaxHoursInput" value="${escAttr(lsState.customMaxHours)}" placeholder="∞">
                <span>h</span>
              </div>
            </div>
          </div>

          <div class="ls-filter-row">
            <div class="ls-filter-group">
              <label class="ls-toggle-chip is-emerald">
                <input type="checkbox" id="lsOnlyFullToggle"${lsState.onlyFull ? ' checked' : ''}>
                <span>📚 Chỉ Full / Trọn bộ</span>
              </label>
              <label class="ls-toggle-chip" id="lsHideSavedLabel" style="display:${lsState.engine === 'vault' ? 'none' : 'inline-flex'};">
                <input type="checkbox" id="lsHideSavedToggle"${lsState.hideSaved ? ' checked' : ''}>
                <span>🆕 Ẩn đã có trong kho</span>
              </label>
              <label class="ls-toggle-chip">
                <input type="checkbox" id="lsStrictTitleToggle"${lsState.strictTitleMatch ? ' checked' : ''}>
                <span>🔤 Bắt buộc khớp tiêu đề</span>
              </label>
              ${renderEngineFilterExtrasHtml()}
            </div>
          </div>
        </div>
      </div>

      <div class="ls-progress-wrap is-hidden" id="lsProgressSlot"></div>
      <div class="ls-summary-bar" id="lsStatsBar" style="display:none;"></div>
      <div class="ls-results-scroll" id="lsResultsArea"></div>
      <div class="ls-batch-footer" id="lsFooterBar" style="display:none;"></div>
    `;

    bindLongSearchEvents(body);
    updateLongSearchDynamicRegions();
  }

  function toggleLongSearchItem(vid) {
    if (!vid) return;
    const isNowSelected = !lsState.selectedIds.has(vid);
    if (isNowSelected) lsState.selectedIds.add(vid);
    else lsState.selectedIds.delete(vid);

    const resultsArea = document.getElementById('lsResultsArea');
    if (resultsArea) {
      const cards = resultsArea.querySelectorAll('.ls-card');
      for (let i = 0; i < cards.length; i++) {
        if (cards[i].dataset.vid === vid) {
          cards[i].classList.toggle('is-selected', isNowSelected);
          const chkBtn = cards[i].querySelector('.ls-check-btn');
          if (chkBtn) {
            chkBtn.classList.toggle('is-checked', isNowSelected);
            chkBtn.textContent = isNowSelected ? '✓' : '';
            chkBtn.setAttribute('aria-pressed', String(isNowSelected));
          }
          break;
        }
      }
    }
    const footerBar = document.getElementById('lsFooterBar');
    if (footerBar && lsState.filteredResults.length > 0) {
      footerBar.innerHTML = renderLongSearchFooterHtml();
    }
  }

  function handleQuickSelectLongSearch(mode) {
    const savedMatcher = apiBuildSavedVideoMatcher();
    const isSelectable = (v) => {
      if (lsState.engine === 'vault') return true;
      return !(savedMatcher && typeof savedMatcher.has === 'function' && savedMatcher.has(v));
    };

    lsState.selectedIds.clear();
    if (mode !== 'none') {
      for (let i = 0; i < lsState.filteredResults.length; i++) {
        const v = lsState.filteredResults[i];
        if (!isSelectable(v)) continue;
        const sec = Number(v.seconds) || 0;
        if (mode === 'all') lsState.selectedIds.add(v.vid_id);
        else if (mode === '20h' && sec >= 20 * 3600) lsState.selectedIds.add(v.vid_id);
        else if (mode === '50h' && sec >= 50 * 3600) lsState.selectedIds.add(v.vid_id);
        else if (mode === 'full' && isFullStoryVideo(v)) lsState.selectedIds.add(v.vid_id);
      }
    }
    updateLongSearchDynamicRegions();
  }

  function handleSaveSingleResult(idx, btnEl) {
    const v = lsState.filteredResults[idx];
    if (!v) return;
    const targetRepo = lsState.targetRepo || apiGetEffectiveSaveTargetRepo();
    const res = batchSaveVideosToRepo([v], targetRepo, {
      pushToYouTube: lsState.pushToYouTube && repoHasYouTubeLink(targetRepo),
      allowCrossRepoDuplicate: lsState.engine === 'vault'
    });

    if (res.addedCount > 0 || res.skippedCount > 0) {
      lsState.selectedIds.delete(v.vid_id);
      if (btnEl && lsState.engine !== 'vault') {
        btnEl.textContent = '✓ Đã có';
        btnEl.classList.remove('is-save');
        btnEl.classList.add('is-saved');
        btnEl.disabled = true;
        const card = btnEl.closest('.ls-card');
        if (card) {
          card.classList.remove('is-selected');
          card.classList.add('is-saved');
          const chkBtn = card.querySelector('.ls-check-btn');
          if (chkBtn) {
            chkBtn.classList.remove('is-checked');
            chkBtn.textContent = '';
          }
          const thumbWrap = card.querySelector('.ls-thumb-wrap');
          if (thumbWrap && !thumbWrap.querySelector('.ls-saved-pill')) {
            const badge = document.createElement('span');
            badge.className = 'ls-saved-pill';
            badge.textContent = '✓ Đã có';
            thumbWrap.appendChild(badge);
          }
        }
      }
      const footerBar = document.getElementById('lsFooterBar');
      if (footerBar && lsState.filteredResults.length > 0) {
        footerBar.innerHTML = renderLongSearchFooterHtml();
      }
    }
  }

  function handleCommitLongSearchBatch() {
    const picked = lsState.filteredResults.filter((v) => lsState.selectedIds.has(v.vid_id));
    if (picked.length === 0) {
      notifyToast('Hãy chọn ít nhất 1 video để thêm vào kho!', 'ℹ️');
      return;
    }
    const targetRepo = lsState.targetRepo || apiGetEffectiveSaveTargetRepo();
    const res = batchSaveVideosToRepo(picked, targetRepo, {
      pushToYouTube: lsState.pushToYouTube && repoHasYouTubeLink(targetRepo),
      allowCrossRepoDuplicate: lsState.engine === 'vault'
    });
    const repoName = getSelectedRepoDisplayName(targetRepo);
    if (res.addedCount > 0) {
      lsState.lastBatchBanner = `✅ Đã thêm ${res.addedCount} video (tổng ${res.totalHours} giờ) vào ${repoName}!`;
    }
    lsState.selectedIds.clear();
    recomputeLongSearchFiltered();
    updateLongSearchDynamicRegions();
  }

  function bindLongSearchEvents(body) {
    if (lsState.delegatedBound && body.dataset.lsBound === '1') return;
    body.dataset.lsBound = '1';
    lsState.delegatedBound = true;

    body.addEventListener('submit', (e) => {
      if (e.target && e.target.id === 'lsSearchForm') {
        e.preventDefault();
        const input = document.getElementById('lsQueryInput');
        if (input) lsState.query = input.value.trim();
        executeActiveEngineSearch();
      }
    });

    body.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.dataset.action;

      if (action === 'ls-close') {
        HyuLongSearch.close();
      } else if (action === 'ls-open-bridge') {
        HyuLongSearch.close();
        if (window.HyuVaultApi && typeof window.HyuVaultApi.openYouTubeBridgeModal === 'function') {
          window.HyuVaultApi.openYouTubeBridgeModal();
        } else if (typeof window.openYouTubeHub === 'function') {
          window.openYouTubeHub('yt-bridge');
        }
      } else if (action === 'ls-switch-engine') {
        HyuLongSearch.setEngine(btn.dataset.engine || 'youtube');
      } else if (action === 'ls-clear-query') {
        lsState.query = '';
        const input = document.getElementById('lsQueryInput');
        if (input) {
          input.value = '';
          input.focus();
        }
        if (lsState.engine === 'vault' || lsState.engine === 'saved_channels') {
          recomputeLongSearchFiltered();
          updateLongSearchDynamicRegions();
        }
      } else if (action === 'ls-starter') {
        const q = btn.dataset.query || '';
        lsState.query = q;
        const input = document.getElementById('lsQueryInput');
        if (input) input.value = q;
        executeActiveEngineSearch();
      } else if (action === 'ls-dur-chip') {
        lsState.durationMinChip = btn.dataset.dur || 'all';
        lsState.customMinHours = '';
        const minIn = document.getElementById('lsMinHoursInput');
        if (minIn) minIn.value = '';
        recomputeLongSearchFiltered();
        updateLongSearchDynamicRegions();
      } else if (action === 'ls-reset-filters') {
        lsState.durationMinChip = 'all';
        lsState.customMinHours = '';
        lsState.customMaxHours = '';
        lsState.onlyFull = false;
        lsState.hideSaved = false;
        lsState.strictTitleMatch = false;
        recomputeLongSearchFiltered();
        renderLongSearchFullModal();
      } else if (action === 'ls-stop-scan') {
        HyuLongSearch.stopScan();
      } else if (action === 'ls-toggle-item') {
        e.stopPropagation();
        toggleLongSearchItem(btn.dataset.vid);
      } else if (action === 'ls-preview-video') {
        const idx = parseInt(btn.dataset.idx, 10);
        const v = Number.isFinite(idx) ? lsState.filteredResults[idx] : null;
        if (v) apiOpenVideoModal(v, idx + 1);
      } else if (action === 'ls-open-channel') {
        const idx = parseInt(btn.dataset.idx, 10);
        const v = Number.isFinite(idx) ? lsState.filteredResults[idx] : null;
        if (v && v.channel) {
          HyuLongSearch.close();
          seedChannelDirAndOpen(v.channel, v.channelId);
        }
      } else if (action === 'ls-save-one') {
        const idx = parseInt(btn.dataset.idx, 10);
        if (Number.isFinite(idx)) handleSaveSingleResult(idx, btn);
      } else if (action === 'ls-show-more-local') {
        lsState.visibleLimit += 100;
        updateLongSearchDynamicRegions();
      } else if (action === 'ls-yt-load-more') {
        HyuLongSearch.loadMoreYouTube();
      } else if (action === 'ls-sel-all') {
        handleQuickSelectLongSearch('all');
      } else if (action === 'ls-sel-20h') {
        handleQuickSelectLongSearch('20h');
      } else if (action === 'ls-sel-50h') {
        handleQuickSelectLongSearch('50h');
      } else if (action === 'ls-sel-full') {
        handleQuickSelectLongSearch('full');
      } else if (action === 'ls-sel-none') {
        handleQuickSelectLongSearch('none');
      } else if (action === 'ls-commit-batch') {
        handleCommitLongSearchBatch();
      }
    });

    body.addEventListener('change', (e) => {
      const target = e.target;
      if (!target) return;

      if (target.id === 'lsSortSelect') {
        lsState.sortBy = target.value || 'longest';
        recomputeLongSearchFiltered();
        updateLongSearchDynamicRegions();
      } else if (target.id === 'lsYtDepthSelect') {
        lsState.ytDepth = parseInt(target.value, 10) || 3;
      } else if (target.id === 'lsYtOrderSelect') {
        lsState.ytOrder = target.value || 'relevance';
        if (lsState.engine === 'youtube' && lsState.query.trim()) {
          runYouTubeSearch(false);
        }
      } else if (target.id === 'lsDateFilterSelect') {
        lsState.dateFilter = target.value || 'all';
        if (lsState.engine === 'youtube' && lsState.query.trim()) {
          runYouTubeSearch(false);
        } else {
          recomputeLongSearchFiltered();
          updateLongSearchDynamicRegions();
        }
      } else if (target.id === 'lsExpandFullToggle') {
        lsState.expandFull = Boolean(target.checked);
      } else if (target.id === 'lsChannelScopeSelect') {
        lsState.channelScope = parseInt(target.value, 10) || 25;
        if (lsState.engine === 'saved_channels') {
          runSavedChannelsSearch();
        }
      } else if (target.id === 'lsOnlyFullToggle') {
        lsState.onlyFull = Boolean(target.checked);
        recomputeLongSearchFiltered();
        updateLongSearchDynamicRegions();
      } else if (target.id === 'lsHideSavedToggle') {
        lsState.hideSaved = Boolean(target.checked);
        recomputeLongSearchFiltered();
        updateLongSearchDynamicRegions();
      } else if (target.id === 'lsStrictTitleToggle') {
        lsState.strictTitleMatch = Boolean(target.checked);
        recomputeLongSearchFiltered();
        updateLongSearchDynamicRegions();
      } else if (target.id === 'lsTargetRepoSelect') {
        lsState.targetRepo = target.value;
        apiSetLiveSaveTargetRepo(lsState.targetRepo);
        const footerBar = document.getElementById('lsFooterBar');
        if (footerBar) footerBar.innerHTML = renderLongSearchFooterHtml();
      } else if (target.id === 'lsPushYtToggle') {
        lsState.pushToYouTube = Boolean(target.checked);
      }
    });

    body.addEventListener('input', (e) => {
      const target = e.target;
      if (!target) return;
      if (target.id === 'lsQueryInput') {
        lsState.query = target.value;
        if (lsState.engine === 'vault' || (lsState.engine === 'saved_channels' && lsState.rawResults.length > 0)) {
          recomputeLongSearchFiltered();
          updateLongSearchDynamicRegions();
        }
      } else if (target.id === 'lsMinHoursInput') {
        lsState.customMinHours = target.value;
        if (target.value !== '') lsState.durationMinChip = 'all';
        recomputeLongSearchFiltered();
        updateLongSearchDynamicRegions();
      } else if (target.id === 'lsMaxHoursInput') {
        lsState.customMaxHours = target.value;
        recomputeLongSearchFiltered();
        updateLongSearchDynamicRegions();
      }
    });
  }

  const HyuLongSearch = {
    open(initialQuery, initialEngine) {
      const ov = document.getElementById('longSearchModalOverlay');
      if (!ov) {
        notifyToast('Chưa tìm thấy khung modal Tìm Kiếm Video Dài (#longSearchModalOverlay).', '⚠️');
        return;
      }

      const validEngines = ['youtube', 'saved_channels', 'vault'];
      if (initialEngine && validEngines.includes(initialEngine)) {
        lsState.engine = initialEngine;
      } else if (!validEngines.includes(lsState.engine)) {
        lsState.engine = 'youtube';
      }

      if (typeof initialQuery === 'string' && initialQuery.trim()) {
        lsState.query = initialQuery.trim();
      }

      lsState.targetRepo = apiGetEffectiveSaveTargetRepo();
      lsState.pushToYouTube = Boolean(
        window.HyuYtBridge && typeof window.HyuYtBridge.getConfig === 'function'
          ? window.HyuYtBridge.getConfig().autoPushEnabled
          : true
      );
      lsState.lastBatchBanner = '';
      lsState.errorInfo = null;

      ov.classList.add('active');
      document.body.style.overflow = 'hidden';
      renderLongSearchFullModal();

      if (lsState.engine === 'vault') {
        runVaultSearch();
      } else if (lsState.engine === 'saved_channels') {
        runSavedChannelsSearch();
      } else if (typeof initialQuery === 'string' && initialQuery.trim()) {
        runYouTubeSearch(false);
      } else {
        setTimeout(() => {
          const inp = document.getElementById('lsQueryInput');
          if (inp) inp.focus();
        }, 60);
      }
    },

    close(event) {
      if (event && event.target !== event.currentTarget) return;
      lsState.scanCancelled = true;
      lsState.searchRunId++;
      lsState.loading = false;
      lsState.loadingMore = false;
      const ov = document.getElementById('longSearchModalOverlay');
      if (ov) ov.classList.remove('active');
      if (!document.querySelector('.modal-overlay.active')) {
        document.body.style.overflow = '';
      }
    },

    setEngine(engine) {
      if (!['youtube', 'saved_channels', 'vault'].includes(engine)) return;
      lsState.scanCancelled = true;
      lsState.searchRunId++;
      lsState.loading = false;
      lsState.loadingMore = false;
      lsState.engine = engine;
      lsState.errorInfo = null;
      lsState.lastBatchBanner = '';
      lsState.rawResults = [];
      lsState.filteredResults = [];
      lsState.selectedIds.clear();
      lsState.ytNextPageToken = '';
      lsState.hasSearched = false;

      renderLongSearchFullModal();

      if (engine === 'vault') {
        runVaultSearch();
      } else if (engine === 'saved_channels') {
        runSavedChannelsSearch();
      } else if (lsState.query.trim()) {
        runYouTubeSearch(false);
      }
    },

    search(query) {
      if (typeof query === 'string') {
        lsState.query = query.trim();
        const inp = document.getElementById('lsQueryInput');
        if (inp) inp.value = lsState.query;
      }
      executeActiveEngineSearch();
    },

    loadMoreYouTube() {
      if (lsState.engine === 'youtube' && lsState.ytNextPageToken && !lsState.loading && !lsState.loadingMore) {
        runYouTubeSearch(true);
      }
    },

    stopScan() {
      lsState.scanCancelled = true;
      lsState.loading = false;
      lsState.loadingMore = false;
      updateLongSearchDynamicRegions();
      notifyToast('Đã dừng quét tìm kiếm.', '⏹️');
    },

    isOpen: isLongSearchOpen,

    // Exported pure helpers & batch saver
    normalizeVietnameseText,
    isFullStoryVideo,
    formatHoursChip,
    batchSaveVideosToRepo
  };

  // Escape key is centrally coordinated by js/app.js so Video Preview Modal stacked on top closes first cleanly!
  window.HyuLongSearch = HyuLongSearch;
  window.HyuChannelBatch = HyuChannelBatch;
})();
