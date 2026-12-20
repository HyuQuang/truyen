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
  const AUTO_MODAL_STORAGE = 'hyu_ai_auto_modal_v1';
  const CLIP_SEC_STORAGE = 'hyu_ai_video_clip_sec_v1';
  const AI_CACHE_STORAGE = 'hyu_ai_story_cache_v1';
  const QUICK_CACHE_STORAGE = 'hyu_quick_story_index_v1';

  let geminiApiKey = '';
  let geminiModel = 'gemini-2.5-flash';
  let autoModalScan = true;
  let videoClipSec = 120;
  let aiStoryCache = {};     // vidId -> { title, altNames, verified, confidence, evidence, scannedVideo, directLinks, aniList, rejectionReason, model, updatedAt }
  let quickStoryIndex = {};  // vidId -> { title, altNames, verified, source, directLinks, updatedAt } (0ms local quick aggregation!)

  try {
    geminiApiKey = (localStorage.getItem(GEMINI_KEY_STORAGE) || '').trim();
    const m = (localStorage.getItem(GEMINI_MODEL_STORAGE) || '').trim();
    if (m) geminiModel = m;
    const am = localStorage.getItem(AUTO_MODAL_STORAGE);
    autoModalScan = am === null ? true : am === 'true';
    const cs = parseInt(localStorage.getItem(CLIP_SEC_STORAGE) || '120', 10);
    if (cs >= 30 && cs <= 300) videoClipSec = cs;
    const c = JSON.parse(localStorage.getItem(AI_CACHE_STORAGE) || '{}');
    if (c && typeof c === 'object') aiStoryCache = c;
    const q = JSON.parse(localStorage.getItem(QUICK_CACHE_STORAGE) || '{}');
    if (q && typeof q === 'object') quickStoryIndex = q;
  } catch (e) {}

  function persistConfig() {
    try {
      if (geminiApiKey) localStorage.setItem(GEMINI_KEY_STORAGE, geminiApiKey);
      else localStorage.removeItem(GEMINI_KEY_STORAGE);
      localStorage.setItem(GEMINI_MODEL_STORAGE, geminiModel);
      localStorage.setItem(AUTO_MODAL_STORAGE, String(autoModalScan));
      localStorage.setItem(CLIP_SEC_STORAGE, String(videoClipSec));
    } catch (e) {}
  }

  function persistAiCache() {
    try { localStorage.setItem(AI_CACHE_STORAGE, JSON.stringify(aiStoryCache)); } catch (e) {}
  }

  function persistQuickIndex() {
    try { localStorage.setItem(QUICK_CACHE_STORAGE, JSON.stringify(quickStoryIndex)); } catch (e) {}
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
    } else {
      aiStoryCache[vidId] = { ...payload, updatedAt: payload.updatedAt || Date.now() };
    }
    persistAiCache();
  }

  function hydrateAiCacheFromCloud(cloudObj) {
    if (!cloudObj || typeof cloudObj !== 'object') return;
    aiStoryCache = { ...aiStoryCache, ...cloudObj };
    persistAiCache();
  }

  function getAllAiResults() {
    return { ...aiStoryCache };
  }

  function clearAiCache(vidId) {
    if (vidId) delete aiStoryCache[vidId];
    else aiStoryCache = {};
    persistAiCache();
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

  async function callGeminiApi({ promptText, youtubeVidId = '', clipSec = 120, explicitKey = '', explicitModel = '' }) {
    const key = (explicitKey || geminiApiKey || '').trim();
    const model = (explicitModel || geminiModel || 'gemini-2.5-flash').trim();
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

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts }],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json'
        }
      })
    });

    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = (json.error && json.error.message) || `HTTP ${res.status}`;
      const err = new Error(msg);
      err.httpStatus = res.status;
      err.isRateLimit = (res.status === 429 || /quota|rate|resource_exhausted/i.test(msg));
      throw err;
    }

    const textOut = json?.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('\n') || '';
    const parsed = parseJsonLoose(textOut);
    if (!parsed) {
      throw new Error('AI trả về định dạng không đọc được JSON.');
    }
    return parsed;
  }

  async function testGeminiApiKey(key, model = geminiModel) {
    const cleanKey = (key || '').trim();
    if (!cleanKey) throw new Error('Vui lòng dán Gemini API Key trước.');
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model || 'gemini-2.5-flash')}:generateContent?key=${encodeURIComponent(cleanKey)}`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: 'Trả lời JSON: {"ok":true}' }] }],
        generationConfig: { temperature: 0, maxOutputTokens: 32, responseMimeType: 'application/json' }
      })
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error((json.error && json.error.message) || `HTTP ${res.status}`);
    }
    setConfig({ apiKey: cleanKey, model: model || geminiModel });
    return { ok: true, model: model || geminiModel };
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

    return {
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
    };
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
          if (escErr.isRateLimit) throw escErr;
        }
      }
    }

    setCachedResult(vidId, finalRes);
    return finalRes;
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

  // ---- Build Unified Aggregated Story Catalog (Groups ALL Videos Sharing the Same Story!) ----
  function buildAggregatedStoryCatalog(allVideoEntries = [], ytDetailCacheMap = null) {
    const extractor = window.HyuStoryExtractor;
    if (!extractor) return [];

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
    testGeminiApiKey,
    scanVideoWithGemini,
    getCachedResult,
    setCachedResult,
    hydrateAiCacheFromCloud,
    getAllAiResults,
    clearAiCache,
    runQuickStoryAggregation,
    buildAggregatedStoryCatalog,
    findRelatedVideosForStory,
    getQuickIndexCount,
    clearQuickIndex
  };
})();
