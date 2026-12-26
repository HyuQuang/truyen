/* ==========================================================================
   HYU MULTIVERSE — PERMANENT YOUTUBE BRIDGE (GOOGLE APPS SCRIPT CLIENT)
   - Zero Google App Verification required; zero 1-hour OAuth expiry!
   - Pushes videos directly to user's own YouTube Playlists (PL... & LL)
   - Pulls Private/Unlisted Playlists & Liked Videos permanently
   - Stores Bridge URL & Secret PIN strictly in localStorage (NEVER public RTDB)
   - Includes offline Pending Push Queue + OAuth fallback
   ========================================================================== */
(function () {
  const URL_KEY = 'hyu_yt_bridge_url_v1';
  const PIN_KEY = 'hyu_yt_bridge_pin_v1';
  const AUTOPUSH_KEY = 'hyu_yt_bridge_autopush_v1';
  const CHANNEL_KEY = 'hyu_yt_bridge_channel_v1';
  const VERSION_KEY = 'hyu_yt_bridge_version_v2';
  const QUEUE_KEY = 'hyu_yt_push_queue_v1';
  const SYNCED_IDS_KEY = 'hyu_yt_synced_ids_v1';
  const EXPLICIT_UNSYNCED_KEY = 'hyu_yt_explicit_unsynced_v1';

  let bridgeUrl = '';
  let bridgePin = '';
  let autoPushEnabled = true;
  let bridgeChannel = null;
  let bridgeVersion = 0; // 0 = unknown, 1 = legacy v1 (playlists only), 2 = v2 Toàn Năng (ytApi + web search fallback)
  let pushQueue = [];
  let syncedIdsByRepo = {}; // repoKey -> { playlistId, syncedAt, ids: [] }
  let explicitUnsyncedByRepo = {}; // repoKey -> string[]

  function generateDefaultPin() {
    const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
    let out = 'hyu_';
    for (let i = 0; i < 10; i++) {
      out += chars[Math.floor(Math.random() * chars.length)];
    }
    return out;
  }

  try {
    bridgeUrl = (localStorage.getItem(URL_KEY) || '').trim();
    bridgePin = (localStorage.getItem(PIN_KEY) || '').trim();
    const ap = localStorage.getItem(AUTOPUSH_KEY);
    autoPushEnabled = ap === null ? true : ap === 'true';
    const ch = JSON.parse(localStorage.getItem(CHANNEL_KEY) || 'null');
    if (ch && typeof ch === 'object') bridgeChannel = ch;
    const bv = Number(localStorage.getItem(VERSION_KEY) || 0);
    if (Number.isFinite(bv) && bv > 0) bridgeVersion = bv;
    const q = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]');
    if (Array.isArray(q)) pushQueue = q;
    const sn = JSON.parse(localStorage.getItem(SYNCED_IDS_KEY) || '{}');
    if (sn && typeof sn === 'object') syncedIdsByRepo = sn;
    const ex = JSON.parse(localStorage.getItem(EXPLICIT_UNSYNCED_KEY) || '{}');
    if (ex && typeof ex === 'object') explicitUnsyncedByRepo = ex;
  } catch (e) {}

  if (!bridgePin) {
    bridgePin = generateDefaultPin();
    try { localStorage.setItem(PIN_KEY, bridgePin); } catch (e) {}
  }

  function saveConfigLocal() {
    try {
      if (bridgeUrl) localStorage.setItem(URL_KEY, bridgeUrl);
      else localStorage.removeItem(URL_KEY);
      if (bridgePin) localStorage.setItem(PIN_KEY, bridgePin);
      localStorage.setItem(AUTOPUSH_KEY, String(autoPushEnabled));
      if (bridgeChannel) localStorage.setItem(CHANNEL_KEY, JSON.stringify(bridgeChannel));
      else localStorage.removeItem(CHANNEL_KEY);
      if (bridgeVersion > 0) localStorage.setItem(VERSION_KEY, String(bridgeVersion));
      else localStorage.removeItem(VERSION_KEY);
    } catch (e) {}
  }

  function saveQueueLocal() {
    try { localStorage.setItem(QUEUE_KEY, JSON.stringify(pushQueue.slice(0, 200))); } catch (e) {}
  }

  function saveSyncTrackersLocal() {
    try {
      localStorage.setItem(SYNCED_IDS_KEY, JSON.stringify(syncedIdsByRepo));
      localStorage.setItem(EXPLICIT_UNSYNCED_KEY, JSON.stringify(explicitUnsyncedByRepo));
    } catch (e) {}
  }

  // ---- YouTube Playlist Sync Diff Trackers ----
  const syncedSetCache = new Map(); // repoKey -> Set<string>

  function getSyncedSetForRepo(repoKey, playlistId) {
    const entry = repoKey && syncedIdsByRepo[repoKey];
    if (!entry || !Array.isArray(entry.ids)) return null;
    if (playlistId && entry.playlistId && entry.playlistId !== playlistId) return null;
    let cached = syncedSetCache.get(repoKey);
    if (!cached || cached.size !== entry.ids.length) {
      cached = new Set(entry.ids);
      syncedSetCache.set(repoKey, cached);
    }
    return cached;
  }

  function recordPlaylistSnapshot(repoKey, playlistId, vidIdsIterable) {
    if (!repoKey || !playlistId) return;
    const unique = Array.from(new Set(Array.from(vidIdsIterable || []).filter(Boolean)));
    syncedIdsByRepo[repoKey] = {
      playlistId,
      syncedAt: Date.now(),
      ids: unique
    };
    const set = new Set(unique);
    syncedSetCache.set(repoKey, set);

    // Clear any IDs that are now confirmed present on YouTube from explicitUnsynced & pushQueue
    if (Array.isArray(explicitUnsyncedByRepo[repoKey])) {
      explicitUnsyncedByRepo[repoKey] = explicitUnsyncedByRepo[repoKey].filter(id => !set.has(id));
    }
    const beforeQ = pushQueue.length;
    pushQueue = pushQueue.filter(q => !(q.playlistId === playlistId && set.has(q.vidId)));
    if (pushQueue.length !== beforeQ) saveQueueLocal();
    saveSyncTrackersLocal();
  }

  function markVideoSyncedOnYouTube(repoKey, playlistId, vidId) {
    if (!vidId) return;
    if (repoKey && syncedIdsByRepo[repoKey] && Array.isArray(syncedIdsByRepo[repoKey].ids)) {
      if (!syncedIdsByRepo[repoKey].ids.includes(vidId)) {
        syncedIdsByRepo[repoKey].ids.push(vidId);
        syncedSetCache.delete(repoKey);
      }
    }
    if (repoKey && Array.isArray(explicitUnsyncedByRepo[repoKey])) {
      explicitUnsyncedByRepo[repoKey] = explicitUnsyncedByRepo[repoKey].filter(id => id !== vidId);
    }
    if (playlistId) removeFromQueue(playlistId, vidId);
    saveSyncTrackersLocal();
  }

  function markVideoUnsyncedOnYouTube(repoKey, vidId) {
    if (!repoKey || !vidId) return;
    if (!Array.isArray(explicitUnsyncedByRepo[repoKey])) explicitUnsyncedByRepo[repoKey] = [];
    if (!explicitUnsyncedByRepo[repoKey].includes(vidId)) {
      explicitUnsyncedByRepo[repoKey].push(vidId);
    }
    if (syncedIdsByRepo[repoKey] && Array.isArray(syncedIdsByRepo[repoKey].ids)) {
      const idx = syncedIdsByRepo[repoKey].ids.indexOf(vidId);
      if (idx !== -1) {
        syncedIdsByRepo[repoKey].ids.splice(idx, 1);
        syncedSetCache.delete(repoKey);
      }
    }
    saveSyncTrackersLocal();
  }

  function hasPlaylistSnapshot(repoKey, playlistId) {
    return getSyncedSetForRepo(repoKey, playlistId) !== null;
  }

  function getPlaylistSnapshotTime(repoKey) {
    return (repoKey && syncedIdsByRepo[repoKey] && syncedIdsByRepo[repoKey].syncedAt) || 0;
  }

  function isVideoUnsyncedOnYouTube(repoKey, playlistId, vidId) {
    if (!repoKey || !playlistId || playlistId === 'WL' || !vidId) return false;
    if (pushQueue.some(q => q.playlistId === playlistId && q.vidId === vidId)) return true;
    const exp = explicitUnsyncedByRepo[repoKey];
    if (Array.isArray(exp) && exp.includes(vidId)) return true;
    const syncedSet = getSyncedSetForRepo(repoKey, playlistId);
    if (syncedSet) {
      return !syncedSet.has(vidId);
    }
    return false;
  }

  function getUnsyncedVideosForRepo(repoKey, playlistId, itemsArray) {
    if (!repoKey || !playlistId || playlistId === 'WL' || !Array.isArray(itemsArray)) return [];
    const expSet = new Set(explicitUnsyncedByRepo[repoKey] || []);
    const qSet = new Set(pushQueue.filter(q => q.playlistId === playlistId).map(q => q.vidId));
    const syncedSet = getSyncedSetForRepo(repoKey, playlistId);
    return itemsArray.filter(v => {
      if (!v || !v.vid_id) return false;
      if (qSet.has(v.vid_id) || expSet.has(v.vid_id)) return true;
      if (syncedSet) return !syncedSet.has(v.vid_id);
      return false;
    });
  }

  function clearSyncTrackersForRepo(repoKey) {
    if (repoKey) {
      delete syncedIdsByRepo[repoKey];
      delete explicitUnsyncedByRepo[repoKey];
      syncedSetCache.delete(repoKey);
    } else {
      syncedIdsByRepo = {};
      explicitUnsyncedByRepo = {};
      syncedSetCache.clear();
    }
    saveSyncTrackersLocal();
  }

  function isConfigured() {
    return Boolean(bridgeUrl && /^https:\/\/script\.google(?:usercontent)?\.com\//i.test(bridgeUrl) && bridgePin);
  }

  function getAppsScriptCode(customPin) {
    const pin = (customPin || bridgePin || 'hyu_secret_pin_123').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    return `/**
 * HYU MULTIVERSE — CẦU NỐI YOUTUBE VĨNH VIỄN v2 (TOÀN NĂNG • GOOGLE APPS SCRIPT)
 * Chạy 100% bằng tài khoản Google của chính bạn — KHÔNG cần API Key lẻ, KHÔNG xác minh App, KHÔNG hết hạn 1 tiếng!
 * Hỗ trợ trọn bộ: Săn Video Siêu Dài (có tự động fallback YouTube Web 0 Quota), Kênh Live, Quét Kênh Hàng Loạt,
 * Mô tả & Bình luận, Đồng bộ Playlist Riêng tư/Liked & Tự đẩy video từ web lên Playlist YouTube!
 *
 * HƯỚNG DẪN CÀI / NÂNG CẤP (~20 GIÂY):
 * - Nếu đã có bản v1: Dán đè toàn bộ code này -> Ctrl+S -> Triển khai -> Quản lý triển khai -> ✏️ -> Phiên bản mới -> Triển khai (giữ nguyên URL /exec cũ!).
 * - Nếu cài mới: Vào https://script.google.com -> Dự án mới -> Dán code -> Dịch vụ (+) thêm "YouTube Data API v3" -> Triển khai Ứng dụng web (Me / Anyone) -> Copy URL /exec.
 */

const SECRET_PIN = '${pin}';
const BRIDGE_VERSION = 2;

function doPost(e) {
  try {
    const raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    const body = JSON.parse(raw);

    if (!body || body.secret !== SECRET_PIN) {
      return jsonOut({ ok: false, error: 'Sai Mã PIN bí mật (Unauthorized).', httpStatus: 401, reason: 'unauthorized' });
    }

    const action = body.action || '';

    // 1. Kiểm tra kết nối & lấy thông tin kênh + phiên bản Cầu Nối v2
    if (action === 'ping') {
      const chRes = YouTube.Channels.list('snippet,contentDetails', { mine: true });
      const ch = (chRes.items && chRes.items[0]) || null;
      return jsonOut({
        ok: true,
        bridgeVersion: BRIDGE_VERSION,
        capabilities: ['playlists', 'push', 'ytApi', 'searchWebFallback'],
        channelTitle: ch && ch.snippet ? ch.snippet.title : 'Tài khoản YouTube',
        channelId: ch ? ch.id : '',
        likesPlaylistId: (ch && ch.contentDetails && ch.contentDetails.relatedPlaylists && ch.contentDetails.relatedPlaylists.likes) || 'LL'
      });
    }

    // 2. Tự động thêm video vào Playlist YouTube (PL... hoặc LL Video đã thích)
    if (action === 'addToPlaylist') {
      const playlistId = String(body.playlistId || '').trim();
      const videoId = String(body.videoId || '').trim();
      if (!playlistId || !videoId) {
        return jsonOut({ ok: false, error: 'Thiếu playlistId hoặc videoId.' });
      }
      if (playlistId === 'WL') {
        return jsonOut({ ok: false, error: 'YouTube API không cho phép thêm vào danh sách Xem sau (WL).' });
      }
      if (playlistId === 'LL') {
        YouTube.Videos.rate(videoId, 'like');
        return jsonOut({ ok: true, action: 'liked', videoId: videoId });
      }

      try {
        const dup = YouTube.PlaylistItems.list('id', {
          playlistId: playlistId,
          videoId: videoId,
          maxResults: 1
        });
        if (dup.items && dup.items.length > 0) {
          return jsonOut({ ok: true, alreadyExists: true, itemId: dup.items[0].id });
        }
      } catch (dupErr) {}

      const inserted = YouTube.PlaylistItems.insert({
        snippet: {
          playlistId: playlistId,
          resourceId: { kind: 'youtube#video', videoId: videoId }
        }
      }, 'snippet');

      return jsonOut({ ok: true, alreadyExists: false, itemId: inserted && inserted.id ? inserted.id : '' });
    }

    // 3. Lấy toàn bộ danh sách Playlist của bạn (kể cả Riêng tư & Video đã thích)
    if (action === 'listPlaylists') {
      let channelTitle = '';
      let channelId = '';
      let likesPlaylistId = 'LL';
      try {
        const chRes = YouTube.Channels.list('snippet,contentDetails', { mine: true });
        if (chRes.items && chRes.items.length > 0) {
          channelTitle = chRes.items[0].snippet.title || '';
          channelId = chRes.items[0].id || '';
          likesPlaylistId = (chRes.items[0].contentDetails && chRes.items[0].contentDetails.relatedPlaylists && chRes.items[0].contentDetails.relatedPlaylists.likes) || 'LL';
        }
      } catch (ce) {}

      const items = [];
      let pageToken = '';
      let guard = 0;
      do {
        const opts = { mine: true, maxResults: 50 };
        if (pageToken) opts.pageToken = pageToken;
        const res = YouTube.Playlists.list('snippet,contentDetails,status', opts);
        (res.items || []).forEach(function (it) {
          items.push({
            id: it.id,
            title: (it.snippet && it.snippet.title) || 'Danh sách phát',
            description: (it.snippet && it.snippet.description) || '',
            thumb: (it.snippet && it.snippet.thumbnails && ((it.snippet.thumbnails.medium && it.snippet.thumbnails.medium.url) || (it.snippet.thumbnails.default && it.snippet.thumbnails.default.url))) || '',
            itemCount: (it.contentDetails && it.contentDetails.itemCount) || 0,
            privacy: (it.status && it.status.privacyStatus) || 'public'
          });
        });
        pageToken = res.nextPageToken || '';
        guard++;
      } while (pageToken && guard < 20);

      return jsonOut({
        ok: true,
        bridgeVersion: BRIDGE_VERSION,
        channelTitle: channelTitle,
        channelId: channelId,
        likesPlaylistId: likesPlaylistId,
        playlists: items
      });
    }

    // 4. Đọc video trong 1 Playlist (hỗ trợ cả Playlist Riêng tư & LL)
    if (action === 'listPlaylistItems') {
      const playlistId = String(body.playlistId || '').trim();
      const pageToken = String(body.pageToken || '').trim();
      const opts = { playlistId: playlistId, maxResults: 50 };
      if (pageToken) opts.pageToken = pageToken;
      const res = YouTube.PlaylistItems.list('snippet,contentDetails', opts);
      return jsonOut({
        ok: true,
        items: res.items || [],
        nextPageToken: res.nextPageToken || '',
        pageInfo: res.pageInfo || {}
      });
    }

    // 5. Lấy chi tiết thời lượng & tên kênh hàng loạt (tối đa 50 video/lượt)
    if (action === 'videosBatch') {
      const ids = String(body.ids || '').trim();
      if (!ids) return jsonOut({ ok: true, items: [] });
      const res = YouTube.Videos.list('contentDetails,snippet', { id: ids });
      return jsonOut({
        ok: true,
        items: res.items || []
      });
    }

    // 6. [v2 TOÀN NĂNG] Proxy đa năng cho Săn Video Dài, Kênh Live, Mô tả & Bình luận (0 API Key ngoài!)
    if (action === 'ytApi') {
      return handleUniversalYtApi_(body.endpoint, body.params || {});
    }

    return jsonOut({ ok: false, error: 'Hành động không hợp lệ: ' + action, reason: 'invalid_action' });
  } catch (err) {
    return jsonOut(formatBridgeError_(err));
  }
}

function handleUniversalYtApi_(endpoint, rawParams) {
  const ep = String(endpoint || '').trim();
  const params = rawParams && typeof rawParams === 'object' ? rawParams : {};
  const part = String(params.part || 'snippet').trim();
  const opts = {};
  Object.keys(params).forEach(function (k) {
    if (k === 'part' || k === 'key') return;
    const v = params[k];
    if (v === undefined || v === null || v === '') return;
    if (k === 'maxResults') {
      const n = Number(v);
      if (!isNaN(n) && n > 0) opts[k] = n;
    } else {
      opts[k] = v;
    }
  });

  try {
    let res = null;
    if (ep === 'videos') {
      res = YouTube.Videos.list(part, opts);
    } else if (ep === 'channels') {
      res = YouTube.Channels.list(part, opts);
    } else if (ep === 'playlistItems') {
      res = YouTube.PlaylistItems.list(part, opts);
    } else if (ep === 'playlists') {
      res = YouTube.Playlists.list(part, opts);
    } else if (ep === 'commentThreads') {
      res = YouTube.CommentThreads.list(part, opts);
    } else if (ep === 'comments') {
      res = YouTube.Comments.list(part, opts);
    } else if (ep === 'search') {
      try {
        res = YouTube.Search.list(part, opts);
      } catch (searchErr) {
        const se = formatBridgeError_(searchErr);
        if (se.reason === 'quotaExceeded' || se.reason === 'dailyLimitExceeded') {
          const webItems = searchYouTubeWebFallback_(opts.q || '', opts.videoDuration || 'long');
          if (webItems.length > 0) {
            return jsonOut({
              ok: true,
              bridgeVersion: BRIDGE_VERSION,
              items: webItems,
              nextPageToken: '',
              _fromWebFallback: true
            });
          }
        }
        throw searchErr;
      }
    } else {
      return jsonOut({ ok: false, error: 'Endpoint không được hỗ trợ: ' + ep, reason: 'invalid_endpoint' });
    }

    return jsonOut({
      ok: true,
      bridgeVersion: BRIDGE_VERSION,
      items: (res && res.items) || [],
      nextPageToken: (res && res.nextPageToken) || '',
      pageInfo: (res && res.pageInfo) || {}
    });
  } catch (err) {
    return jsonOut(formatBridgeError_(err));
  }
}

// Tự động tìm kiếm YouTube Web (>20 phút) bằng UrlFetchApp nếu YouTube.Search chạm Quota (0 Quota!)
function searchYouTubeWebFallback_(query, videoDuration) {
  const q = String(query || '').trim();
  if (!q) return [];
  try {
    const sp = videoDuration === 'long' ? '&sp=EgIYAg%3D%3D' : '';
    const url = 'https://www.youtube.com/results?hl=vi&gl=VN&search_query=' + encodeURIComponent(q) + sp;
    const resp = UrlFetchApp.fetch(url, {
      muteHttpExceptions: true,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept-Language': 'vi-VN,vi;q=0.9,en;q=0.8'
      }
    });
    if (resp.getResponseCode() !== 200) return [];
    const html = resp.getContentText() || '';
    const m = html.match(/var ytInitialData\\s*=\\s*(\\{[\\s\\S]*?\\});\\s*<\\/script>/);
    if (!m || !m[1]) return [];
    const data = JSON.parse(m[1]);
    const out = [];
    const seen = {};
    collectVideoRenderers_(data, out, seen, 45);
    return out;
  } catch (e) {
    return [];
  }
}

function collectVideoRenderers_(node, out, seen, maxCount) {
  if (!node || typeof node !== 'object' || out.length >= maxCount) return;
  if (node.videoRenderer && node.videoRenderer.videoId) {
    const vr = node.videoRenderer;
    const vid = String(vr.videoId);
    if (!seen[vid]) {
      seen[vid] = true;
      const title = (vr.title && (vr.title.simpleText || (vr.title.runs && vr.title.runs.map(function (r) { return r.text; }).join('')))) || 'Video YouTube';
      const chRun = vr.ownerText && vr.ownerText.runs && vr.ownerText.runs[0];
      const chTitle = (chRun && chRun.text) || (vr.longBylineText && vr.longBylineText.runs && vr.longBylineText.runs[0] && vr.longBylineText.runs[0].text) || 'YouTube';
      const chId = (chRun && chRun.navigationEndpoint && chRun.navigationEndpoint.browseEndpoint && chRun.navigationEndpoint.browseEndpoint.browseId) || '';
      const lenStr = (vr.lengthText && vr.lengthText.simpleText) || '';
      const sec = parseClockDuration_(lenStr);
      const thumbArr = (vr.thumbnail && vr.thumbnail.thumbnails) || [];
      const thumbUrl = (thumbArr.length > 0 ? thumbArr[thumbArr.length - 1].url : '') || ('https://i.ytimg.com/vi/' + vid + '/hqdefault.jpg');
      const viewsRaw = (vr.viewCountText && (vr.viewCountText.simpleText || (vr.viewCountText.runs && vr.viewCountText.runs.map(function (r) { return r.text; }).join('')))) || '';
      const viewDigits = viewsRaw.replace(/[^0-9]/g, '');
      out.push({
        id: { videoId: vid },
        snippet: {
          title: title,
          channelTitle: chTitle,
          channelId: chId,
          description: '',
          publishedAt: '',
          thumbnails: { high: { url: thumbUrl }, medium: { url: thumbUrl } }
        },
        _durationSeconds: sec,
        _viewCount: viewDigits ? Number(viewDigits) : 0
      });
    }
    return;
  }
  if (Array.isArray(node)) {
    for (var i = 0; i < node.length; i++) {
      if (out.length >= maxCount) break;
      collectVideoRenderers_(node[i], out, seen, maxCount);
    }
  } else {
    var keys = Object.keys(node);
    for (var j = 0; j < keys.length; j++) {
      if (out.length >= maxCount) break;
      var val = node[keys[j]];
      if (val && typeof val === 'object') collectVideoRenderers_(val, out, seen, maxCount);
    }
  }
}

function parseClockDuration_(str) {
  if (!str) return 0;
  var parts = String(str).trim().split(':').map(function (x) { return parseInt(x, 10); });
  if (parts.some(function (n) { return isNaN(n); })) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] || 0;
}

function formatBridgeError_(err) {
  const rawMsg = (err && err.message) ? String(err.message) : String(err || 'Lỗi không xác định');
  const cleanMsg = rawMsg.replace(/<[^>]+>/g, '').replace(/\\s+/g, ' ').trim();
  const lower = cleanMsg.toLowerCase();
  let reason = '';
  let httpStatus = 500;
  if (lower.indexOf('commentsdisabled') !== -1 || lower.indexOf('disabled comments') !== -1) {
    reason = 'comments_disabled';
    httpStatus = 403;
  } else if (lower.indexOf('quotaexceeded') !== -1 || lower.indexOf('exceeded your quota') !== -1 || lower.indexOf('dailylimitexceeded') !== -1) {
    reason = 'quotaExceeded';
    httpStatus = 403;
  } else if (lower.indexOf('forbidden') !== -1 || lower.indexOf('not configured') !== -1) {
    reason = 'forbidden';
    httpStatus = 403;
  } else if (lower.indexOf('not found') !== -1 || lower.indexOf('404') !== -1) {
    reason = 'notFound';
    httpStatus = 404;
  }
  return { ok: false, error: cleanMsg, reason: reason, httpStatus: httpStatus };
}

function doGet() {
  return jsonOut({ ok: true, service: 'Hyu Multiverse YouTube Bridge', version: BRIDGE_VERSION, status: 'ready' });
}

function jsonOut(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
`;
  }

  async function callBridge(action, payload = {}, explicitUrl = '', explicitPin = '') {
    const targetUrl = (explicitUrl || bridgeUrl || '').trim();
    const targetPin = (explicitPin || bridgePin || '').trim();
    if (!targetUrl || !targetPin) {
      throw new Error('Chưa cấu hình Cầu Nối YouTube Vĩnh Viễn.');
    }

    let lastErr = null;
    for (let attempt = 0; attempt <= 2; attempt++) {
      try {
        const res = await fetch(targetUrl, {
          method: 'POST',
          redirect: 'follow',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ secret: targetPin, action, ...payload })
        });

        if (res.status >= 500 || res.status === 429) {
          const tErr = new Error(`Cầu Nối tạm bận (HTTP ${res.status})`);
          tErr.httpStatus = res.status;
          tErr.isTransient = true;
          throw tErr;
        }

        const text = await res.text();
        let json = null;
        try {
          json = JSON.parse(text);
        } catch (e) {
          if (text.includes('ServiceLogin') || text.includes('accounts.google.com')) {
            throw new Error('Apps Script chưa chọn "Ai có quyền truy cập: Bất kỳ ai (Anyone)". Hãy vào Deploy → Manage deployments chỉnh lại nhé!');
          }
          const pErr = new Error(`Phản hồi không hợp lệ từ Cầu Nối (HTTP ${res.status}). Hãy kiểm tra đúng URL kết thúc bằng /exec.`);
          pErr.isTransient = res.status >= 500;
          throw pErr;
        }

        if (!json || json.ok === false) {
          const msg = (json && json.error) || 'Cầu nối trả về lỗi không xác định.';
          const jErr = new Error(msg);
          if (json && json.httpStatus) jErr.httpStatus = Number(json.httpStatus);
          if (json && json.reason) jErr.reason = String(json.reason);
          if (!jErr.reason && /commentsdisabled|disabled comments/i.test(msg)) {
            jErr.reason = 'comments_disabled';
            jErr.httpStatus = 403;
          } else if (!jErr.reason && /quotaexceeded|exceeded.*quota|dailylimitexceeded/i.test(msg)) {
            jErr.reason = 'quotaExceeded';
            jErr.httpStatus = 403;
          }
          const nonRetryable = Boolean(
            jErr.reason === 'comments_disabled' ||
            jErr.reason === 'quotaExceeded' ||
            jErr.reason === 'unauthorized' ||
            jErr.reason === 'invalid_action' ||
            jErr.reason === 'invalid_endpoint' ||
            /Hành động không hợp lệ|Sai Mã PIN|commentsDisabled|quotaExceeded|exceeded.*quota/i.test(msg)
          );
          jErr.isTransient = !nonRetryable && /service invoked too many times|backend|temporarily|rateLimit|timeout|503|500/i.test(msg);
          throw jErr;
        }
        if (json.bridgeVersion && Number(json.bridgeVersion) > bridgeVersion) {
          bridgeVersion = Number(json.bridgeVersion);
          saveConfigLocal();
        }
        return json;
      } catch (err) {
        lastErr = err;
        const transient = Boolean(err && (err.isTransient || err.name === 'TypeError' || /Failed to fetch|NetworkError|Load failed/i.test(err.message || '')));
        if (!transient || attempt >= 2) throw err;
        await new Promise(r => setTimeout(r, (attempt + 1) * 1200));
      }
    }
    throw lastErr;
  }

  async function testAndSave(url, pin) {
    const cleanUrl = (url || '').trim();
    const cleanPin = (pin || '').trim();
    if (!cleanUrl || !/^https:\/\/script\.google(?:usercontent)?\.com\//i.test(cleanUrl)) {
      throw new Error('URL Cầu Nối phải bắt đầu bằng https://script.google.com/macros/s/.../exec');
    }
    if (!cleanPin || cleanPin.length < 4) {
      throw new Error('Mã PIN bí mật cần tối thiểu 4 ký tự.');
    }

    const pingRes = await callBridge('ping', {}, cleanUrl, cleanPin);
    bridgeUrl = cleanUrl;
    bridgePin = cleanPin;
    bridgeVersion = Number(pingRes.bridgeVersion) >= 2 ? Number(pingRes.bridgeVersion) : 1;
    bridgeChannel = {
      title: pingRes.channelTitle || 'Tài khoản YouTube',
      id: pingRes.channelId || '',
      likesPlaylistId: pingRes.likesPlaylistId || 'LL'
    };
    saveConfigLocal();
    return { ...pingRes, bridgeVersion, channel: bridgeChannel };
  }

  function disconnect() {
    bridgeUrl = '';
    bridgeChannel = null;
    bridgeVersion = 0;
    saveConfigLocal();
  }

  function setAutoPushEnabled(val) {
    autoPushEnabled = Boolean(val);
    saveConfigLocal();
  }

  function setLocalPinDraft(pin) {
    const c = (pin || '').trim();
    if (c) {
      bridgePin = c;
      saveConfigLocal();
    }
  }

  // Push via Google OAuth Token directly (fallback when user is signed in without Bridge)
  async function pushVideoViaOAuth(playlistId, videoId, oauthToken) {
    if (!oauthToken) throw new Error('Thiếu OAuth token.');
    if (playlistId === 'WL') {
      throw new Error('YouTube API không cho phép thêm vào Xem sau (WL).');
    }
    if (playlistId === 'LL') {
      const rateUrl = `https://www.googleapis.com/youtube/v3/videos/rate?id=${encodeURIComponent(videoId)}&rating=like`;
      const res = await fetch(rateUrl, {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + oauthToken }
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error((j.error && j.error.message) || `HTTP ${res.status}`);
      }
      return { ok: true, action: 'liked', via: 'oauth' };
    }

    // Duplicate check (1 unit)
    try {
      const checkUrl = `https://www.googleapis.com/youtube/v3/playlistItems?part=id&playlistId=${encodeURIComponent(playlistId)}&videoId=${encodeURIComponent(videoId)}&maxResults=1`;
      const cRes = await fetch(checkUrl, { headers: { 'Authorization': 'Bearer ' + oauthToken } });
      if (cRes.ok) {
        const cj = await cRes.json().catch(() => ({}));
        if (cj.items && cj.items.length > 0) {
          return { ok: true, alreadyExists: true, itemId: cj.items[0].id, via: 'oauth' };
        }
      }
    } catch (e) {}

    const res = await fetch('https://www.googleapis.com/youtube/v3/playlistItems?part=snippet', {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + oauthToken,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        snippet: {
          playlistId,
          resourceId: { kind: 'youtube#video', videoId }
        }
      })
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error((j.error && j.error.message) || `HTTP ${res.status}`);
    }
    return { ok: true, alreadyExists: false, itemId: j.id || '', via: 'oauth' };
  }

  async function pushVideoToYouTube({ playlistId, videoId, oauthToken = '' }) {
    if (!playlistId || !videoId) {
      return { ok: false, skipped: true, reason: 'missing_params' };
    }
    if (playlistId === 'WL') {
      return { ok: false, skipped: true, reason: 'wl_unsupported', error: 'YouTube API không hỗ trợ ghi vào Xem sau (WL).' };
    }

    // 1. Prefer Permanent Apps Script Bridge (zero expiry, zero verification!)
    if (isConfigured()) {
      const res = await callBridge('addToPlaylist', { playlistId, videoId });
      return { ...res, via: 'bridge' };
    }

    // 2. Fallback to active Google OAuth Token
    if (oauthToken) {
      return await pushVideoViaOAuth(playlistId, videoId, oauthToken);
    }

    return { ok: false, needsAuth: true, reason: 'no_bridge_or_oauth' };
  }

  async function fetchPlaylistsViaBridge() {
    return await callBridge('listPlaylists', {});
  }

  async function fetchPlaylistItemsViaBridge(playlistId, pageToken = '') {
    return await callBridge('listPlaylistItems', { playlistId, pageToken });
  }

  async function fetchVideosBatchViaBridge(idsCsv = '') {
    return await callBridge('videosBatch', { ids: idsCsv });
  }

  // [v2 Toàn Năng] Universal YouTube Data API proxy via Permanent Apps Script Bridge
  async function ytApiViaBridge(endpoint, params = {}) {
    const ep = String(endpoint || '').trim();
    const safeParams = params && typeof params === 'object' ? params : {};

    try {
      const res = await callBridge('ytApi', { endpoint: ep, params: safeParams });
      if (bridgeVersion < 2) {
        bridgeVersion = 2;
        saveConfigLocal();
      }
      return res;
    } catch (err) {
      const msg = String(err && err.message || '');
      const isLegacyV1 = err.reason === 'invalid_action' || /Hành động không hợp lệ:\s*ytApi/i.test(msg);
      if (!isLegacyV1) throw err;

      // Mark legacy v1 so UI shows a crisp 20-second upgrade guide instead of repeating broken calls!
      if (bridgeVersion !== 1) {
        bridgeVersion = 1;
        saveConfigLocal();
      }

      // Graceful legacy v1 fallback for playlistItems & simple videos metadata!
      if (ep === 'playlistItems' && safeParams.playlistId) {
        return await fetchPlaylistItemsViaBridge(safeParams.playlistId, safeParams.pageToken || '');
      }
      if (ep === 'videos' && safeParams.id && !/statistics|liveStreamingDetails/i.test(String(safeParams.part || ''))) {
        return await fetchVideosBatchViaBridge(safeParams.id);
      }

      const upErr = new Error('Cầu Nối Vĩnh Viễn trên Google Apps Script của bạn đang ở bản v1 cũ. Hãy bấm "⚡ Mở Cầu Nối → Copy Code v2" dán đè và Triển khai phiên bản mới (~20 giây, giữ nguyên URL cũ) để chạy Săn Video Siêu Dài, Kênh Live & Bình luận không cần API Key!');
      upErr.reason = 'bridge_upgrade_needed';
      upErr.httpStatus = 426;
      upErr.isTransient = false;
      throw upErr;
    }
  }

  function getBridgeVersion() {
    return bridgeVersion;
  }

  function isV2Ready() {
    return isConfigured() && bridgeVersion !== 1;
  }

  // ---- Offline Pending Push Queue ----
  function enqueuePush(item) {
    if (!item || !item.playlistId || !item.vidId) return;
    if (item.playlistId === 'WL') return;
    const exists = pushQueue.some(q => q.playlistId === item.playlistId && q.vidId === item.vidId);
    if (exists) return;
    pushQueue.push({
      repoKey: item.repoKey || '',
      repoName: item.repoName || item.repoKey || '',
      playlistId: item.playlistId,
      vidId: item.vidId,
      title: (item.title || '').slice(0, 120),
      addedAt: Date.now()
    });
    saveQueueLocal();
  }

  function removeFromQueue(playlistId, vidId) {
    pushQueue = pushQueue.filter(q => !(q.playlistId === playlistId && q.vidId === vidId));
    saveQueueLocal();
  }

  function clearQueue() {
    pushQueue = [];
    saveQueueLocal();
  }

  async function flushQueue(oauthToken = '', onProgress = null) {
    if (pushQueue.length === 0) return { pushed: 0, already: 0, failed: 0, remaining: 0 };
    if (!isConfigured() && !oauthToken) {
      return { pushed: 0, already: 0, failed: pushQueue.length, remaining: pushQueue.length, needsAuth: true };
    }

    const snapshot = pushQueue.slice();
    let pushed = 0;
    let already = 0;
    let failed = 0;

    for (let i = 0; i < snapshot.length; i++) {
      const item = snapshot[i];
      if (onProgress) onProgress(i + 1, snapshot.length, item);
      try {
        const res = await pushVideoToYouTube({
          playlistId: item.playlistId,
          videoId: item.vidId,
          oauthToken
        });
        if (res && res.ok) {
          markVideoSyncedOnYouTube(item.repoKey, item.playlistId, item.vidId);
          if (res.alreadyExists) already++;
          else pushed++;
        } else {
          failed++;
        }
      } catch (e) {
        failed++;
      }
    }

    return { pushed, already, failed, remaining: pushQueue.length };
  }

  window.HyuYtBridge = {
    isConfigured,
    getBridgeVersion,
    isV2Ready,
    getConfig: () => ({
      url: bridgeUrl,
      pin: bridgePin,
      autoPushEnabled,
      channel: bridgeChannel,
      bridgeVersion
    }),
    setAutoPushEnabled,
    setLocalPinDraft,
    getAppsScriptCode,
    callBridge,
    ytApiViaBridge,
    testAndSave,
    disconnect,
    pushVideoToYouTube,
    fetchPlaylistsViaBridge,
    fetchPlaylistItemsViaBridge,
    fetchVideosBatchViaBridge,
    enqueuePush,
    removeFromQueue,
    clearQueue,
    getQueue: () => pushQueue.slice(),
    flushQueue,
    recordPlaylistSnapshot,
    markVideoSyncedOnYouTube,
    markVideoUnsyncedOnYouTube,
    hasPlaylistSnapshot,
    getPlaylistSnapshotTime,
    isVideoUnsyncedOnYouTube,
    getUnsyncedVideosForRepo,
    clearSyncTrackersForRepo
  };
})();
