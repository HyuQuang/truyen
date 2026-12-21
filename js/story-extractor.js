/* ==========================================================================
   HYU MULTIVERSE — SMART STORY TITLE & SPAM-FILTERED LINK EXTRACTOR
   - Per-repo autoExtractStory policy
   - Strict spam/social/affiliate/donate/YouTube URL filter
   - 4-tier Story Title extraction (Manual Override -> Description -> Comments -> Title)
   - AniList GraphQL lookup (CORS *) with token-similarity guard & 7-day cache
   - Smart Vietnamese & global 1-click reading search links
   ========================================================================== */
(function () {
  const OVERRIDES_KEY = 'hyu_video_story_overrides_v1';
  const ANILIST_CACHE_KEY = 'hyu_anilist_lookup_cache_v1';
  const ANILIST_TTL_MS = 7 * 24 * 3600 * 1000;

  let manualOverrides = {};
  try {
    const raw = JSON.parse(localStorage.getItem(OVERRIDES_KEY) || '{}');
    if (raw && typeof raw === 'object') manualOverrides = raw;
  } catch (e) {}

  let aniListCache = {};
  try {
    const raw = JSON.parse(localStorage.getItem(ANILIST_CACHE_KEY) || '{}');
    if (raw && typeof raw === 'object') aniListCache = raw;
  } catch (e) {}

  const aniListInflight = new Map();

  function persistOverrides() {
    try { localStorage.setItem(OVERRIDES_KEY, JSON.stringify(manualOverrides)); } catch (e) {}
  }

  function persistAniListCache() {
    try {
      const entries = Object.entries(aniListCache);
      if (entries.length > 250) {
        entries.sort((a, b) => (b[1]?.ts || 0) - (a[1]?.ts || 0));
        aniListCache = Object.fromEntries(entries.slice(0, 200));
      }
      localStorage.setItem(ANILIST_CACHE_KEY, JSON.stringify(aniListCache));
    } catch (e) {}
  }

  function stripViAccents(str) {
    return String(str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .toLowerCase();
  }

  // ---- Per-Repo Enablement Policy ----
  const DEFAULT_ENABLED_BUILTINS = new Set(['manhua_review', 'manhua_short', 'ggggg', 'gggg_short']);
  const STORY_REPO_NAME_RE = /manhua|manhwa|manga|truyen|anime|gggg|review|audio|recap|hoat hinh|comic|novel/i;

  function isRepoAutoExtractEnabled(metaObj, repoKey) {
    if (!metaObj || metaObj.type === 'comic') return false;
    if (typeof metaObj.autoExtractStory === 'boolean') return metaObj.autoExtractStory;
    if (repoKey && DEFAULT_ENABLED_BUILTINS.has(repoKey)) return true;
    const normName = stripViAccents((metaObj.name || '') + ' ' + (metaObj.sub || ''));
    return STORY_REPO_NAME_RE.test(normName);
  }

  // ---- Strict Spam / Social / Donate / Affiliate / YouTube URL Filter ----
  const BLOCKED_DOMAINS = [
    // Social & messaging
    'facebook.com', 'fb.com', 'fb.watch', 'm.me', 'messenger.com',
    'tiktok.com', 'vt.tiktok.com', 'vm.tiktok.com',
    'instagram.com', 'instagr.am', 'threads.net',
    'twitter.com', 'x.com', 't.co',
    'discord.gg', 'discord.com', 'discordapp.com',
    't.me', 'telegram.me', 'telegram.org',
    'zalo.me', 'chat.zalo.me', 'wa.me', 'whatsapp.com',
    'pinterest.com', 'pin.it', 'linkedin.com', 'snapchat.com',
    // Video platforms & music credits
    'youtube.com', 'youtu.be', 'm.youtube.com', 'music.youtube.com', 'studio.youtube.com',
    'twitch.tv', 'dailymotion.com', 'vimeo.com', 'rumble.com',
    'soundcloud.com', 'spotify.com', 'open.spotify.com', 'music.apple.com',
    'ncs.io', 'epidemicsound.com', 'bensound.com', 'incompetech.com', 'audiolibrary.com.co',
    // E-commerce / Affiliate / Ads
    'shopee.vn', 'shope.ee', 's.shopee.vn', 'shp.ee', 'shopee.com',
    'lazada.vn', 's.lazada.vn', 'c.lazada.vn', 'tiki.vn', 'ti.ki', 'sendo.vn',
    'amazon.com', 'amzn.to', 'aliexpress.com', 'temu.com',
    'accesstrade.vn', 'go.isclix.com', 'fast.accesstrade.com.vn', 'shorten.asia', 'rutgon.me',
    'link1s.com', 'link1s.net', 'yeumoney.com', 'laymangay.com', 'ouo.io', 'ouo.press', 'adf.ly', 'shrinkme.io', 'megaurl.in', '123link.co', 'sub4unlock.com', 'sub2unlock.com',
    // Donate / Payment / Banking
    'wescan.vn', 'playerduo.net', 'playerduo.com', 'unghotoi.com', 'qr.sepay.vn',
    'buymeacoffee.com', 'patreon.com', 'ko-fi.com', 'paypal.me', 'paypal.com',
    'me.momo.vn', 'momo.vn', 'vnpay.vn', 'vpbank.com.vn', 'tpbank.vn', 'mbbank.com.vn', 'vietcombank.com.vn', 'techcombank.com',
    // Boilerplate / Docs / Policies / App Stores
    'creativecommons.org', 'policies.google.com', 'support.google.com', 'accounts.google.com',
    'play.google.com', 'apps.apple.com', 'forms.gle', 'mail.google.com', 'gmail.com',
    'hyuquang.github.io'
  ];

  const CONDITIONAL_SHORTENERS = [
    'bit.ly', 'tinyurl.com', 'goo.gl', 'bom.so', 'bom.to', 'rb.gy', 'is.gd', 'rebrand.ly', 'linktr.ee', 'beacons.ai', 'bio.link', 'carrd.co'
  ];

  const PRIORITY_STORY_HINTS = [
    'truyen', 'manga', 'manhua', 'manhwa', 'comic', 'novel', 'webtoon', 'doc-truyen', 'doctruyen',
    'mangadex', 'anilist', 'myanimelist', 'cuutruyen', 'nettruyen', 'truyenqq', 'cmanga', 'blogtruyen',
    'metruyencv', 'metruyenchu', 'truyenfull', 'wikidich', 'tangthuvien', 'sangtacviet', 'novelupdates',
    'mangaplus', 'webtoons.com', 'comicride', 'shonenjumpplus', 'kakaopage', 'comic.naver', 'manga.bilibili',
    'ac.qq.com', 'comick.io', 'comick.cc', 'bato.to', 'asurascans', 'asuracomic', 'reaperscans', 'flamecomics',
    'otruyen', 'vlogtruyen', 'saytruyen', 'toptruyen', 'nhattruyen', 'baotangtruyen', 'hangtruyen', 'dtruyen', 'sstruyen', 'truyentopone'
  ];

  const SPAM_CONTEXT_RE = /donate|ung\s*ho|quang\s*cao|booking|ban\s*quyen|copyright|fanpage|nhom\s*fb|group|kenh\s*phu|sub\s*kenh|dang\s*ky|tiktok|facebook|instagram|discord|zalo|telegram|shopee|lazada|voucher|giam\s*gia|mua\s*hang|tra\s*sua|stk|ngan\s*hang|momo|paypal|nhac\s*nen|\bbgm\b|music\s*by|soundtrack|contact|lien\s*he|hop\s*tac|gmail/i;
  const STORY_CONTEXT_RE = /truyen|manga|manhua|manhwa|comic|novel|webtoon|doc\s*truyen|nghe\s*(?:tron\s*bo|truyen)|chap|chuong|raw|nguon|ban\s*goc|read\s*(?:here|manga|online)/i;

  function hostMatchesList(hostname, list) {
    const h = (hostname || '').toLowerCase().replace(/^www\./, '');
    return list.some(d => h === d || h.endsWith('.' + d));
  }

  function isPriorityStoryUrl(url) {
    const lower = String(url || '').toLowerCase();
    return PRIORITY_STORY_HINTS.some(k => lower.includes(k));
  }

  function isSpamOrNonStoryUrl(url, lineContext = '') {
    let parsed;
    try {
      parsed = new URL(url);
    } catch (e) {
      return true;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return true;

    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (!host || !host.includes('.')) return true;

    // 1. Hard-blocked domains (social, YT, shopping, donate, ad-shorteners)
    if (hostMatchesList(host, BLOCKED_DOMAINS)) return true;

    const normLine = stripViAccents(lineContext);
    const hasStoryCtx = STORY_CONTEXT_RE.test(normLine);
    const hasSpamCtx = SPAM_CONTEXT_RE.test(normLine);

    // 2. Generic shorteners / bio-link hubs: reject unless explicitly labeled as a story link without spam context
    if (hostMatchesList(host, CONDITIONAL_SHORTENERS)) {
      return !(hasStoryCtx && !hasSpamCtx);
    }

    // 3. Priority comic/novel sites pass even if description line has mixed wording
    if (isPriorityStoryUrl(url)) return false;

    // 4. Unknown domain on a line mentioning donate/shop/social/music/copyright -> reject
    if (hasSpamCtx && !hasStoryCtx) return true;

    // 5. Reject image/media/asset direct files
    if (/\.(?:png|jpe?g|gif|webp|svg|mp3|mp4|wav|ico|pdf|zip|rar)$/i.test(parsed.pathname)) return true;

    return false;
  }

  function cleanExtractedUrl(raw) {
    return String(raw || '').trim().replace(/[.,;!?)\]"'<>…]+$/g, '');
  }

  function extractCleanLinks(text, sourceLabel = 'Mô tả') {
    if (!text) return [];
    const lines = String(text).split(/\r?\n/);
    const seen = new Set();
    const out = [];

    for (const line of lines) {
      const matches = line.match(/https?:\/\/[^\s<>"'`]+/gi);
      if (!matches) continue;
      for (const rawUrl of matches) {
        const url = cleanExtractedUrl(rawUrl);
        if (!url) continue;
        const normKey = url.replace(/\/+$/, '').toLowerCase();
        if (seen.has(normKey)) continue;
        if (isSpamOrNonStoryUrl(url, line)) continue;
        seen.add(normKey);
        let domain = url;
        try {
          domain = new URL(url).hostname.replace(/^www\./, '');
        } catch (e) {}
        out.push({
          url,
          domain,
          source: sourceLabel,
          isPriorityStorySite: isPriorityStoryUrl(url)
        });
      }
    }

    out.sort((a, b) => (b.isPriorityStorySite ? 1 : 0) - (a.isPriorityStorySite ? 1 : 0));
    return out;
  }

  // ---- Story Name Cleaning & Validation ----
  const STOP_NEXT_LINE_RE = /^(?:tac\s*gia|author|artist|cre|credit|nguon|source|chuong|chap|chapter|tap|ep|episode|link|email|mail|contact|lien\s*he|hay\s*like|cam\s*on|neu\s*thay|dang\s*ky|subscribe|follow|many\s*thanks|tag|tags|hashtag|donate|ung\s*ho|fanpage|group|#|http|===|---|\*\*\*)/i;

  function cleanStoryCandidate(raw) {
    let s = String(raw || '').trim();
    if (!s) return '';
    // Remove URLs & hashtags inside candidate
    s = s.replace(/https?:\/\/\S+/gi, '').replace(/#[\p{L}\p{N}_-]+/gu, '');
    // Strip wrapping decorative quotes/brackets
    s = s.replace(/^[\s"'“”‘’«»《》【】\[\]<>★☆🔥⚡🎬📖📚👉▶️•\-–—:|]+/, '')
         .replace(/[\s"'“”‘’«»《》【】\[\]<>★☆🔥⚡🎬📖📚👉▶️•\-–—:|]+$/, '');
    // Strip trailing chapter/duration/review tags
    s = s.replace(/\s*[\(\[]?\s*(?:full\s*(?:bộ|bo|end|truyện|truyen|chap)?|chap(?:ter)?\s*[\d.,~\-\s]+|chương\s*[\d.,~\-\s]+|tập\s*[\d.,~\-\s]+|\d+\s*(?:giờ|h|tiếng|phút))\s*[\)\]]?$/i, '');
    s = s.replace(/\s*[\|\/]\s*(?:review|recap|tóm tắt|tom tat|manhua|manhwa|manga|truyện tranh|truyen tranh|full).*$/i, '');
    s = s.replace(/\s{2,}/g, ' ').trim();
    return s;
  }

  function isValidStoryName(name) {
    if (!name) return false;
    if (name.length < 2 || name.length > 130) return false;
    if (/^https?:\/\//i.test(name)) return false;
    if (/^[\d\s\-–—~.:/()]+$/.test(name)) return false; // pure numbers/chapters like "1 - 70"
    const norm = stripViAccents(name);
    if (/^(?:video\s*youtube|review\s*truyen(?:\s*tranh)?|tom\s*tat\s*truyen|truyen\s*tranh|truyen\s*hay|full\s*bo|khong\s*ro|unknown|updating|dang\s*cap\s*nhat|hay\s*qua|xin\s*ten)$/.test(norm)) {
      return false;
    }
    return true;
  }

  // ---- Tier 1: Extract Story Name(s) from YouTube Description ----
  const EXPLICIT_DESC_LABEL_RE = /^(?:[\s👉📌📖📚🎬🔥⚡⭐✨•\-–—*]*)(?:tên\s*(?:bộ\s*)?(?:truyện|manga|manhua|manhwa|anime|gốc|tiếng\s*anh|tiếng\s*việt|khác|chữ)|name\s*(?:manga|manhua|manhwa|anime|story|truyện)?|manga\s*(?:name|title|recap)|manhua\s*(?:name|title|recap)|manhwa\s*(?:name|title|recap)|title|tác\s*phẩm|bộ\s*truyện|tóm\s*tắt\s*truyện|review\s*truyện(?:\s*tranh)?|truyện\s*tranh|truyện|raw\s*name|raw)\s*[:：\-–—]\s*(.+)$/i;

  function extractNameFromDescription(description) {
    if (!description) return null;
    const lines = String(description).split(/\r?\n/);

    // Pass 1A: Explicit label line (e.g. "Name Manga: Deretai...", "Tên Truyện : Reality Quest", "Manga Recap: ...", "Tóm Tắt Truyện : ...")
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line || line.length > 260) continue;
      const m = line.match(EXPLICIT_DESC_LABEL_RE);
      if (m && m[1]) {
        const primary = cleanStoryCandidate(m[1]);
        if (isValidStoryName(primary)) {
          const altNames = [];
          // Capture immediate 1-2 continuation lines if they look like English/Japanese/Korean alt titles
          for (let j = i + 1; j <= Math.min(lines.length - 1, i + 2); j++) {
            const nxt = lines[j].trim();
            if (!nxt) break;
            if (STOP_NEXT_LINE_RE.test(stripViAccents(nxt))) break;
            if (nxt.includes(':') && !/^[A-Za-z0-9\s]+:\s/.test(nxt)) break;
            if (nxt.length >= 3 && nxt.length <= 115 && !/[.!?]\s+[A-ZĐÀ-Ỹ]/.test(nxt)) {
              const cleanedAlt = cleanStoryCandidate(nxt);
              if (isValidStoryName(cleanedAlt) && stripViAccents(cleanedAlt) !== stripViAccents(primary)) {
                altNames.push(cleanedAlt);
              }
            } else {
              break;
            }
          }
          return { title: primary, altNames, source: 'description', sourceLabel: '📄 Lấy từ mô tả YouTube' };
        }
      }
    }

    // Pass 1B: Quoted story title inside description prose (e.g. 'Thế giới trong "Võ Luyện Đỉnh Phong"' or '《Võ Luyện Đỉnh Phong》')
    const quotedPatterns = [
      /(?:truyện|bộ|tác\s*phẩm|trong)\s*[""«《「【]([^""»》」】]{3,90})[""»》」】]/i,
      /^[\s"“]*([^"”\n]{3,75})["”]\s+của\s+tác\s+giả\b/im
    ];
    for (const re of quotedPatterns) {
      const qm = String(description).match(re);
      if (qm && qm[1]) {
        const cand = cleanStoryCandidate(qm[1]);
        if (isValidStoryName(cand)) {
          return { title: cand, altNames: [], source: 'description', sourceLabel: '📄 Lấy từ mô tả YouTube' };
        }
      }
    }

    return null;
  }

  // ---- Tier 2: Extract Story Name & Clean Links from YouTube Comments ----
  const ASK_NAME_RE = /xin\s*ten|ten\s*(?:truyen|bo|phim|manga|manhua|manhwa)|bo\s*nay\s*ten|truyen\s*(?:ten\s*)?gi|cho\s*(?:xin|hoi)\s*ten|\bsauce\b|\bname\s*\?|what(?:'s|\s+is)\s+(?:the\s+)?(?:name|manga|manhwa|manhua)/i;

  function extractFromComments(comments, ownerChannelId) {
    if (!Array.isArray(comments) || comments.length === 0) {
      return { nameHit: null, links: [] };
    }

    let nameHit = null;
    const links = [];
    const seenUrls = new Set();

    const addLinksFrom = (text, label) => {
      extractCleanLinks(text, label).forEach(lk => {
        const key = lk.url.replace(/\/+$/, '').toLowerCase();
        if (!seenUrls.has(key)) {
          seenUrls.add(key);
          links.push(lk);
        }
      });
    };

    // 1. Owner comments first (highest trust, equivalent to pinned/creator note!)
    for (const th of comments) {
      const isOwner = Boolean(ownerChannelId && th.authorChannelId === ownerChannelId);
      if (isOwner) {
        addLinksFrom(th.text, '💬 Bình luận chủ kênh');
        if (!nameHit) {
          const descStyle = extractNameFromDescription(th.text);
          if (descStyle) {
            nameHit = { ...descStyle, source: 'comment_owner', sourceLabel: '💬 Lấy từ bình luận chủ kênh' };
          }
        }
      }
    }

    // 2. All comments & replies: labeled names + Q&A ("xin tên" -> reply) + clean story links
    for (const th of comments) {
      const topNorm = stripViAccents(th.text);
      const isAskingName = ASK_NAME_RE.test(topNorm);
      const isTopOwner = Boolean(ownerChannelId && th.authorChannelId === ownerChannelId);

      // Clean links in non-owner comments only if priority story site or paired with story context
      if (!isTopOwner) {
        extractCleanLinks(th.text, '💬 Bình luận').forEach(lk => {
          if (lk.isPriorityStorySite || STORY_CONTEXT_RE.test(topNorm)) {
            const key = lk.url.replace(/\/+$/, '').toLowerCase();
            if (!seenUrls.has(key)) {
              seenUrls.add(key);
              links.push(lk);
            }
          }
        });
      }

      if (!nameHit && !isAskingName) {
        const labeled = extractNameFromDescription(th.text);
        if (labeled) {
          nameHit = { ...labeled, source: 'comment', sourceLabel: '💬 Lấy từ bình luận' };
        }
      }

      // Check replies (especially replies to "xin tên" questions!)
      if (Array.isArray(th.replies) && th.replies.length > 0) {
        for (const rp of th.replies) {
          const rpIsOwner = Boolean(ownerChannelId && rp.authorChannelId === ownerChannelId);
          const rpLabel = rpIsOwner ? '💬 Phản hồi chủ kênh' : '💬 Phản hồi bình luận';
          const rpNorm = stripViAccents(rp.text);
          extractCleanLinks(rp.text, rpLabel).forEach(lk => {
            if (rpIsOwner || isAskingName || lk.isPriorityStorySite || STORY_CONTEXT_RE.test(rpNorm)) {
              const key = lk.url.replace(/\/+$/, '').toLowerCase();
              if (!seenUrls.has(key)) {
                seenUrls.add(key);
                links.push(lk);
              }
            }
          });

          if (!nameHit && isAskingName) {
            const labeledRp = extractNameFromDescription(rp.text);
            if (labeledRp) {
              nameHit = {
                ...labeledRp,
                source: rpIsOwner ? 'comment_owner' : 'comment',
                sourceLabel: rpIsOwner ? '💬 Chủ kênh trả lời tên truyện' : '💬 Trả lời hỏi tên trong bình luận'
              };
            } else {
              // Short direct answer like "@user Võ Luyện Đỉnh Phong nha bạn"
              let stripped = String(rp.text || '')
                .replace(/^@\S+\s*/g, '')
                .replace(/\b(?:nha|nhé|nhe|bạn|ban|bro|ông|ong|ạ|a|đó|do|nhỉ|nhi|nha bạn|nhé bạn)\b[.!?\s]*$/i, '')
                .trim();
              // Must be single-line concise answer and not another question
              if (stripped && !stripped.includes('\n') && !stripped.includes('?') && !ASK_NAME_RE.test(stripViAccents(stripped))) {
                const cand = cleanStoryCandidate(stripped);
                if (isValidStoryName(cand) && cand.length >= 3 && cand.length <= 75) {
                  nameHit = {
                    title: cand,
                    altNames: [],
                    source: rpIsOwner ? 'comment_owner' : 'comment',
                    sourceLabel: rpIsOwner ? '💬 Chủ kênh trả lời tên truyện' : '💬 Trả lời hỏi tên trong bình luận'
                  };
                }
              }
            }
          }
        }
      }
    }

    return { nameHit, links };
  }

  // ---- Tier 3: Clean Video Title Fallback ----
  function extractNameFromVideoTitle(rawTitle) {
    if (!rawTitle) return null;
    let t = String(rawTitle).trim();
    // Remove hashtags
    t = t.replace(/#[\p{L}\p{N}_-]+/gu, ' ');
    // Remove leading bracket tags like [FULL BỘ], [ĐÃ FULL BỘ], [ FULL END 110H ], [ 1 - 38.5], ( Tập 1 - 606 )
    t = t.replace(/^\s*(?:[\[\(【《][^\]\)】》]{1,36}[\]\)】》]\s*[-–—|:]?\s*)+/g, '');
    // Split on pipes and pick best content segment (filtering out duration, channel review name, episode ranges)
    const segments = t.split(/\s*\|\s*/).map(s => s.trim()).filter(Boolean);
    const nonMetaSegments = segments.filter(seg => {
      const n = stripViAccents(seg);
      if (!n) return false;
      if (/^(?:full(?:\s*(?:bo|end|truyen|chap))?|da\s*full(?:\s*bo)?|\d+\s*(?:gio|h|tieng|phut|tap)|(?:\d+\s*[-~]\s*\d+)|tap\s*\d+|chap\s*\d+|review\s*(?:truyen|manga|manhua|manhwa|phim)|manhua\s*recap|dich\s*boi\s*:.*|[\w\s]{1,28}\s*(?:review|recap|chanel|channel|comic|studio))$/.test(n)) {
        return false;
      }
      return true;
    });

    let chosen = nonMetaSegments[0] || segments[0] || t;
    // Strip common leading prefixes
    chosen = chosen.replace(/^(?:(?:đã\s*)?full\s*(?:bộ|end|truyện)?|truyện\s*full|review\s*truyện(?:\s*tranh)?|tóm\s*tắt\s*truyện|phế\s*vật\s*[-–—])\s*[:\-–—]?\s*/i, '');
    // Strip trailing " - Manhua Recap" or " Chap 11~15"
    chosen = chosen.replace(/\s*[-–—]\s*(?:manhua|manhwa|manga|review|recap|full).*$/i, '');
    chosen = chosen.replace(/\s*(?:chap(?:ter)?|chương|tập)\s*[\d.,~\-\s]+$/i, '');
    chosen = cleanStoryCandidate(chosen);

    if (!isValidStoryName(chosen)) return null;
    return { title: chosen, altNames: [], source: 'title', sourceLabel: '✨ Gợi ý từ tiêu đề video' };
  }

  // ---- Smart Reading Search Links (Always Alive Even When VN Sites Rotate Domains!) ----
  function buildSmartSearchLinks(storyName) {
    const clean = (storyName || '').trim();
    if (!clean) return [];
    const q = encodeURIComponent(clean);
    const qDoc = encodeURIComponent(`đọc truyện "${clean}"`);
    const qQQ = encodeURIComponent(`${clean} truyenqq`);
    const qNet = encodeURIComponent(`${clean} nettruyen`);
    return [
      { label: 'Tìm Đọc Tiếng Việt', icon: '🔎', url: `https://www.google.com/search?q=${qDoc}`, kind: 'search-vn' },
      { label: 'MangaDex', icon: '📖', url: `https://mangadex.org/search?q=${q}`, kind: 'mangadex' },
      { label: 'TruyenQQ', icon: '⚡', url: `https://www.google.com/search?q=${qQQ}`, kind: 'truyenqq' },
      { label: 'NetTruyen', icon: '🌐', url: `https://www.google.com/search?q=${qNet}`, kind: 'nettruyen' }
    ];
  }

  // ---- AniList GraphQL Lookup (CORS *, Zero API Key, Similarity Guarded!) ----
  function tokenizeForMatch(str) {
    return stripViAccents(str)
      .replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9faf\uac00-\ud7af\s]/g, ' ')
      .split(/\s+/)
      .filter(w => w.length >= 2);
  }

  function isAniListMatchAcceptable(query, media) {
    if (!query || !media) return false;
    const qNorm = stripViAccents(query).replace(/[^a-z0-9]/g, '');
    const qTokens = tokenizeForMatch(query);
    if (qTokens.length === 0 && qNorm.length < 3) return false;

    const candidateStrings = [
      media.title?.romaji,
      media.title?.english,
      media.title?.native,
      ...(Array.isArray(media.synonyms) ? media.synonyms : [])
    ].filter(Boolean);

    for (const cand of candidateStrings) {
      const cNorm = stripViAccents(cand).replace(/[^a-z0-9]/g, '');
      if (qNorm.length >= 5 && cNorm.length >= 5 && (cNorm.includes(qNorm) || qNorm.includes(cNorm))) {
        return true;
      }
      const cTokens = tokenizeForMatch(cand);
      if (cTokens.length === 0 || qTokens.length === 0) continue;
      const cSet = new Set(cTokens);
      let hits = 0;
      for (const tk of qTokens) if (cSet.has(tk)) hits++;
      const minLen = Math.min(qTokens.length, cTokens.length);
      const maxLen = Math.max(qTokens.length, cTokens.length);
      const ratioMin = hits / Math.max(1, minLen);
      const ratioMax = hits / Math.max(1, maxLen);
      if (hits >= 2 && (ratioMin >= 0.6 || ratioMax >= 0.5)) return true;
      if (minLen === 1 && hits === 1 && qNorm === cNorm) return true;
    }
    return false;
  }

  const STATUS_VI_MAP = {
    RELEASING: 'Đang ra',
    FINISHED: 'Hoàn thành',
    HIATUS: 'Tạm ngưng',
    NOT_YET_RELEASED: 'Sắp ra mắt',
    CANCELLED: 'Đã hủy'
  };

  let aniListBackoffUntil = 0;

  async function lookupAniList(query) {
    const cleanQ = (query || '').trim();
    if (!cleanQ || cleanQ.length < 3) return null;
    const cacheKey = stripViAccents(cleanQ);

    const cached = aniListCache[cacheKey];
    if (cached && (Date.now() - cached.ts) < ANILIST_TTL_MS) {
      return cached.data || null;
    }
    if (Date.now() < aniListBackoffUntil) {
      return null;
    }
    if (aniListInflight.has(cacheKey)) {
      return aniListInflight.get(cacheKey);
    }

    const promise = (async () => {
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), 5500) : null;
      try {
        const res = await fetch('https://graphql.anilist.co', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
          signal: ctrl ? ctrl.signal : undefined,
          body: JSON.stringify({
            query: `query ($s: String) {
              Media(search: $s, type: MANGA) {
                id
                siteUrl
                status
                chapters
                synonyms
                title { romaji english native }
                coverImage { medium }
                externalLinks { site url }
              }
            }`,
            variables: { s: cleanQ }
          })
        });
        if (res.status === 429) {
          aniListBackoffUntil = Date.now() + 45 * 1000;
          return null;
        }
        if (!res.ok) return null;
        const json = await res.json();
        const media = json && json.data && json.data.Media;
        if (!media || !isAniListMatchAcceptable(cleanQ, media)) {
          aniListCache[cacheKey] = { ts: Date.now(), data: null };
          persistAniListCache();
          return null;
        }

        const extLinks = (Array.isArray(media.externalLinks) ? media.externalLinks : [])
          .filter(el => el && el.url && !isSpamOrNonStoryUrl(el.url, 'manga'))
          .slice(0, 3)
          .map(el => ({ site: el.site || 'Trang gốc', url: el.url }));

        const result = {
          id: media.id,
          siteUrl: media.siteUrl || '',
          title: media.title?.english || media.title?.romaji || media.title?.native || cleanQ,
          romaji: media.title?.romaji || '',
          english: media.title?.english || '',
          native: media.title?.native || '',
          coverUrl: media.coverImage?.medium || '',
          statusLabel: STATUS_VI_MAP[media.status] || '',
          chapters: media.chapters || null,
          externalLinks: extLinks
        };

        aniListCache[cacheKey] = { ts: Date.now(), data: result };
        persistAniListCache();
        return result;
      } catch (e) {
        return null;
      } finally {
        if (timer) clearTimeout(timer);
        aniListInflight.delete(cacheKey);
      }
    })();

    aniListInflight.set(cacheKey, promise);
    return promise;
  }

  // ---- Canonical Matching Key & Clickbait-vs-Real-Title Verification ----
  function normalizeStoryMatchKey(name) {
    return stripViAccents(name || '')
      .replace(/['"`“”‘’.,:;!?()\[\]{}【】《》\-–—_\/\\|+~*]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  const CLICKBAIT_RECAP_PHRASES_RE = /\b(?:khong\s*ngo|ai\s*ngo|cai\s*ket|khien\s*ca\s*thien\s*ha|ca\s*the\s*gioi\s*khiep\s*so|bi\s*cam\s*sung|bi\s*ban\s*gai|bi\s*duoi\s*khoi\s*gia\s*toc|thanh\s*nien\s*bi|chang\s*trai\s*bi|co\s*gai\s*.*?\s*bong\s*doi|nam\s*chinh|nu\s*chinh|main\s*(?:gia\s*heo|giau\s*nghe|phe\s*vat)|review\s*(?:manga|manhua|manhwa|truyen|phim|anime)|tom\s*tat\s*(?:truyen|manga|manhua)|xem\s*ma\s*cuon|sieu\s*pham\s*cuoi\s*nam)\b/i;

  function isPlausibleRealStoryTitle(rawName, opts = {}) {
    const { verifiedByAniList = false, isManual = false, fromExplicitLabel = false } = opts || {};
    const name = cleanStoryCandidate(rawName);
    if (!isValidStoryName(name)) return false;
    if (isManual || verifiedByAniList) return true;

    const norm = normalizeStoryMatchKey(name);
    if (!norm || norm.length < 2) return false;
    const wordCount = norm.split(' ').filter(Boolean).length;

    // Explicit "Name Manga:" / "Tên Truyện:" labels from descriptions can be longer Japanese/VN light novel titles
    if (fromExplicitLabel) {
      if (name.length > 115) return false;
      if (/[!?]{2,}/.test(name)) return false;
      if (CLICKBAIT_RECAP_PHRASES_RE.test(norm) && wordCount >= 11) return false;
      return true;
    }

    // Strict check for unverified title/AI/comment candidates -> reject YouTube clickbait plot sentences!
    if (name.length > 82 || wordCount > 13) return false;
    if (/[!?]/.test(name) && wordCount >= 8) return false;
    if (name.includes(',') && wordCount >= 9) return false;
    if (CLICKBAIT_RECAP_PHRASES_RE.test(norm)) return false;
    return true;
  }

  // ---- Main Extraction Orchestrator ----
  function extractStoryFromVideo({ vidId, title = '', description = '', comments = [], ownerChannelId = '', manualOverride = null, aiResult = null }) {
    const ov = manualOverride || (vidId ? manualOverrides[vidId] : null);
    const ai = aiResult || (vidId && window.HyuAiScanner && typeof window.HyuAiScanner.getCachedResult === 'function'
      ? window.HyuAiScanner.getCachedResult(vidId)
      : null);

    // Always extract spam-filtered links from description + comments + AI/manual
    const descLinks = extractCleanLinks(description, '📄 Mô tả video');
    const cmtRes = extractFromComments(comments, ownerChannelId);

    // Deduplicate links across manual, AI, description & comments
    const mergedLinks = [];
    const seen = new Set();
    const pushLink = (lk) => {
      if (!lk || !lk.url) return;
      const key = lk.url.replace(/\/+$/, '').toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      mergedLinks.push(lk);
    };

    if (ov && ov.link) {
      let dom = ov.link;
      try { dom = new URL(ov.link).hostname.replace(/^www\./, ''); } catch (e) {}
      pushLink({ url: ov.link, domain: dom, source: '📌 Link đã ghim', isPriorityStorySite: true, isManual: true });
    }
    if (ai && Array.isArray(ai.directLinks)) {
      ai.directLinks.forEach(u => {
        const cleanU = cleanExtractedUrl(u);
        if (cleanU && !isSpamOrNonStoryUrl(cleanU, 'truyen manga')) {
          let dom = cleanU;
          try { dom = new URL(cleanU).hostname.replace(/^www\./, ''); } catch (e) {}
          pushLink({ url: cleanU, domain: dom, source: '🤖 AI tìm thấy', isPriorityStorySite: isPriorityStoryUrl(cleanU) });
        }
      });
    }
    descLinks.forEach(pushLink);
    cmtRes.links.forEach(pushLink);

    // 5-Tier Story Title selection: Manual -> Verified AI -> Explicit Description -> Comments -> Cleaned Title
    let picked = null;
    if (ov && ov.title) {
      picked = {
        title: ov.title.trim(),
        altNames: [],
        source: 'manual',
        sourceLabel: '📌 Đã ghim thủ công',
        isManual: true,
        verified: true,
        confidence: 'high',
        evidence: ''
      };
    } else if (ai && ai.verified && ai.title) {
      const confVi = ai.confidence === 'high' ? 'Cao' : (ai.confidence === 'medium' ? 'Khá' : 'Gợi ý');
      const modeTag = ai.scannedVideo ? 'AI Xem Video' : 'AI Quét';
      picked = {
        title: ai.title.trim(),
        altNames: Array.isArray(ai.altNames) ? ai.altNames.slice() : [],
        source: ai.scannedVideo ? 'ai_video' : 'ai_text',
        sourceLabel: `🤖 ${modeTag} • Xác thực (${confVi})`,
        isManual: false,
        isAi: true,
        verified: true,
        confidence: ai.confidence || 'high',
        evidence: ai.evidence || '',
        scannedVideo: Boolean(ai.scannedVideo),
        aniListVerified: Boolean(ai.aniList && ai.aniList.siteUrl)
      };
    } else {
      const descHit = extractNameFromDescription(description);
      picked = descHit
        || cmtRes.nameHit
        || extractNameFromVideoTitle(title)
        || { title: '', altNames: [], source: 'none', sourceLabel: 'Chưa nhận diện được tên truyện' };
      picked.verified = Boolean(descHit && isPlausibleRealStoryTitle(descHit.title, { fromExplicitLabel: true }));
    }

    return {
      title: picked.title || '',
      altNames: picked.altNames || [],
      matchKey: normalizeStoryMatchKey(picked.title || ''),
      source: picked.source || 'none',
      sourceLabel: picked.sourceLabel || '',
      isManual: Boolean(picked.isManual),
      isAi: Boolean(picked.isAi),
      verified: Boolean(picked.verified),
      confidence: picked.confidence || '',
      evidence: picked.evidence || '',
      scannedVideo: Boolean(picked.scannedVideo),
      aniListVerified: Boolean(picked.aniListVerified),
      aiMeta: ai || null,
      videoLinks: mergedLinks,
      searchLinks: buildSmartSearchLinks(picked.title || '')
    };
  }

  // ---- Manual Override Storage Helpers ----
  function getManualOverride(vidId) {
    return vidId && manualOverrides[vidId] ? { ...manualOverrides[vidId] } : null;
  }

  function setManualOverride(vidId, payload) {
    if (!vidId) return;
    const cleanTitle = (payload && payload.title || '').trim();
    const cleanLink = (payload && payload.link || '').trim();
    if (!cleanTitle && !cleanLink) {
      delete manualOverrides[vidId];
    } else {
      manualOverrides[vidId] = { title: cleanTitle, link: cleanLink, updatedAt: Date.now() };
    }
    persistOverrides();
  }

  function clearManualOverride(vidId) {
    if (!vidId) return;
    delete manualOverrides[vidId];
    persistOverrides();
  }

  function getAllOverrides() {
    return { ...manualOverrides };
  }

  function hydrateOverridesFromCloud(cloudObj) {
    if (!cloudObj || typeof cloudObj !== 'object') return;
    manualOverrides = { ...manualOverrides, ...cloudObj };
    persistOverrides();
  }

  window.HyuStoryExtractor = {
    isRepoAutoExtractEnabled,
    isSpamOrNonStoryUrl,
    extractCleanLinks,
    extractStoryFromVideo,
    normalizeStoryMatchKey,
    isPlausibleRealStoryTitle,
    lookupAniList,
    buildSmartSearchLinks,
    getManualOverride,
    setManualOverride,
    clearManualOverride,
    getAllOverrides,
    hydrateOverridesFromCloud
  };
})();
