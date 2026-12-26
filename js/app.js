// ================== SAFE HTML ESCAPE HELPERS ==================
function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeAttr(str) {
  return escapeHtml(str);
}

function safeHttpUrl(url, fallback = '#') {
  if (typeof url !== 'string') return fallback;
  const trimmed = url.trim();
  if (!trimmed) return fallback;
  return /^https?:\/\//i.test(trimmed) ? trimmed : fallback;
}

// ================== FIREBASE CLOUD REALTIME DATABASE & AUTH ==================
const firebaseConfig = {
  apiKey: "AIzaSyBT3C2_djLg4IniGaIH7pEjF70DJld0buw",
  authDomain: "huy-truyen.firebaseapp.com",
  databaseURL: "https://huy-truyen-default-rtdb.firebaseio.com",
  projectId: "huy-truyen",
  storageBucket: "huy-truyen.firebasestorage.app",
  messagingSenderId: "73029931411",
  appId: "1:73029931411:web:530d3be2871052901ad866"
};

let cloudDb = null;
let cloudAuth = null;
let cloudDataCache = {};
let cloudReposReceivedFromFirebase = false;
let isCloudActive = false;
let cloudPermissionError = false;
const LS_REPO_SOFT_LIMIT = 60000; // Mirror repos <= 60KB to localStorage; large repos (>60KB) live durably in IndexedDB!

function persistRepoToLocalStore(repoKey, data) {
  if (!repoKey || !Array.isArray(data)) return Promise.resolve(false);
  const idb = window.HyuIdbStore;
  if (idb && idb.isAvailable()) {
    return idb.set('repo:' + repoKey, data).then(ok => {
      if (ok) {
        try {
          // O(1) fast-path: skip expensive JSON.stringify for large repos (> 90 items)
          if (data.length > 90) {
            localStorage.removeItem('hyu_repo_' + repoKey);
          } else {
            const str = JSON.stringify(data);
            if (str.length <= LS_REPO_SOFT_LIMIT) {
              const r = idb.safeLocalStorageSet('hyu_repo_' + repoKey, str);
              if (!r.ok && r.quotaExceeded) localStorage.removeItem('hyu_repo_' + repoKey);
            } else {
              localStorage.removeItem('hyu_repo_' + repoKey);
            }
          }
        } catch (e) {}
      }
      return ok;
    });
  }
  try { localStorage.setItem('hyu_repo_' + repoKey, JSON.stringify(data)); } catch (e) {}
  return Promise.resolve(false);
}

function persistReposBatchToLocalStore(reposMap) {
  if (!reposMap || typeof reposMap !== 'object') return Promise.resolve(false);
  const entries = [];
  for (const k in reposMap) {
    if (Array.isArray(reposMap[k])) entries.push(['repo:' + k, reposMap[k]]);
  }
  if (entries.length === 0) return Promise.resolve(true);
  const idb = window.HyuIdbStore;
  if (idb && idb.isAvailable()) {
    return idb.setMany(entries).then(ok => {
      if (ok) {
        for (const [idbKey, arr] of entries) {
          const rk = idbKey.slice('repo:'.length);
          try {
            if (arr.length > 90) {
              localStorage.removeItem('hyu_repo_' + rk);
            } else {
              const str = JSON.stringify(arr);
              if (str.length <= LS_REPO_SOFT_LIMIT) {
                const r = idb.safeLocalStorageSet('hyu_repo_' + rk, str);
                if (!r.ok && r.quotaExceeded) localStorage.removeItem('hyu_repo_' + rk);
              } else {
                localStorage.removeItem('hyu_repo_' + rk);
              }
            }
          } catch (e) {}
        }
      }
      return ok;
    });
  }
  for (const [idbKey, arr] of entries) {
    const rk = idbKey.slice('repo:'.length);
    try { localStorage.setItem('hyu_repo_' + rk, JSON.stringify(arr)); } catch (e) {}
  }
  return Promise.resolve(false);
}

async function hydrateReposFromIdb() {
  const idb = window.HyuIdbStore;
  if (!idb || !idb.isAvailable()) return 0;
  try {
    const idbRepos = await idb.getAllByPrefix('repo:');
    if (cloudReposReceivedFromFirebase) return 0;
    let hydratedCount = 0;
    for (const k of Object.keys(idbRepos)) {
      if (Array.isArray(idbRepos[k]) && !Array.isArray(cloudDataCache[k])) {
        cloudDataCache[k] = idbRepos[k];
        hydratedCount++;
      }
    }
    if (hydratedCount > 0) {
      updateNavBadges();
      renderSidebarRepos();
      if (typeof refreshCurrentRepoFavChipAndStats === 'function') refreshCurrentRepoFavChipAndStats();
      renderCurrentRepo();
      if (typeof renderChannelRail === 'function') renderChannelRail();
      if (typeof refreshAllAiScanDependentUi === 'function') refreshAllAiScanDependentUi(false);
    }
    return hydratedCount;
  } catch (e) {
    return 0;
  }
}
let currentAuthUser = null;
let ytAccessToken = localStorage.getItem('hyu_yt_token') || sessionStorage.getItem('hyu_yt_token') || '';
let ytTokenExpiresAt = parseInt(localStorage.getItem('hyu_yt_token_exp') || sessionStorage.getItem('hyu_yt_token_exp') || '0', 10);
let ytPublicApiKey = localStorage.getItem('hyu_yt_public_api_key') || '';
let myYouTubePlaylists = [];
let ytChannelInfo = null;

try {
  if (typeof firebase !== 'undefined') {
    firebase.initializeApp(firebaseConfig);
    cloudDb = firebase.database();
    if (typeof firebase.auth === 'function') {
      cloudAuth = firebase.auth();
      // Keep Firebase login persistent permanently across browser restarts!
      if (firebase.auth.Auth && firebase.auth.Auth.Persistence && cloudAuth.setPersistence) {
        cloudAuth.setPersistence(firebase.auth.Auth.Persistence.LOCAL).catch(() => {});
      }
    }
    isCloudActive = true;
    console.log('Firebase Cloud Realtime Database & Auth initialized!');
  }
} catch(err) {
  console.warn('Firebase init error:', err);
}

function updateCloudStatusBadge(text, color) {
  const textEl = document.getElementById('cloudStatusText');
  const indEl = document.getElementById('cloudStatusIndicator');
  if (textEl) {
    textEl.innerText = text;
    textEl.style.color = color;
  }
  if (indEl) {
    indEl.style.background = color;
    indEl.style.boxShadow = '0 0 8px ' + color;
  }
}

function listenToCloudRepos() {
  if (!cloudDb) return;

  cloudDb.ref('.info/connected').off();
  cloudDb.ref('.info/connected').on('value', snap => {
    const isConn = snap.val() === true;
    if (cloudPermissionError) {
      updateCloudStatusBadge('Cần mở Rule ☁️', '#f59e0b');
    } else {
      updateCloudStatusBadge(isConn ? 'Cloud Online' : 'Cloud Offline', isConn ? '#10b981' : '#f59e0b');
    }
  });

  // Sync dynamic custom repositories & metadata overrides FIRST (tiny payload -> instant sidebar/routing!)
  cloudDb.ref('meta').off();
  cloudDb.ref('meta').on('value', snapshot => {
    const metaVal = snapshot.val();
    if (!metaVal) return;
    let changed = false;
    if (metaVal.customRepos && typeof metaVal.customRepos === 'object') {
      customReposMeta = metaVal.customRepos;
      try { localStorage.setItem('hyu_custom_repos_meta', JSON.stringify(customReposMeta)); } catch(e){}
      changed = true;
    }
    if (metaVal.overrides && typeof metaVal.overrides === 'object') {
      repoMetaOverrides = metaVal.overrides;
      try { localStorage.setItem('hyu_repo_meta_overrides', JSON.stringify(repoMetaOverrides)); } catch(e){}
      changed = true;
    }
    if (Array.isArray(metaVal.hiddenBuiltinRepos)) {
      hiddenBuiltinRepos = metaVal.hiddenBuiltinRepos;
      try { localStorage.setItem('hyu_hidden_builtin_repos', JSON.stringify(hiddenBuiltinRepos)); } catch(e){}
      changed = true;
    }
    if (metaVal.deletedItemIds && typeof metaVal.deletedItemIds === 'object') {
      deletedItemIdsByRepo = metaVal.deletedItemIds;
      try { localStorage.setItem('hyu_deleted_item_ids', JSON.stringify(deletedItemIdsByRepo)); } catch(e){}
    }
    if (metaVal.repoFavorites && typeof metaVal.repoFavorites === 'object') {
      repoFavorites = metaVal.repoFavorites;
      if (typeof pendingLegacyFavIds !== 'undefined') pendingLegacyFavIds.clear();
      rebuildLegacyFavoritesSet();
      try {
        localStorage.setItem('hyu_repo_favorites_map', JSON.stringify(repoFavorites));
        localStorage.setItem('yt_truyen_favs', JSON.stringify(Array.from(favorites)));
      } catch(e){}
      changed = true;
    } else if (Array.isArray(metaVal.favorites) && Object.keys(repoFavorites).length === 0) {
      metaVal.favorites.forEach(id => {
        favorites.add(id);
        if (typeof pendingLegacyFavIds !== 'undefined') pendingLegacyFavIds.add(id);
      });
      migrateLegacyFavoritesToPerRepo(favorites, true);
      changed = true;
    }
    if (metaVal.favItemCategories && typeof metaVal.favItemCategories === 'object') {
      favItemCategories = metaVal.favItemCategories;
      try { localStorage.setItem('yt_truyen_fav_categories_map', JSON.stringify(favItemCategories)); } catch(e){}
    }
    if (Array.isArray(metaVal.customFavCategories)) {
      try { localStorage.setItem('yt_truyen_custom_fav_categories', JSON.stringify(metaVal.customFavCategories)); } catch(e){}
    }
    if (typeof metaVal.ytPublicApiKey === 'string' && metaVal.ytPublicApiKey.trim()) {
      ytPublicApiKey = metaVal.ytPublicApiKey.trim();
      try { localStorage.setItem('hyu_yt_public_api_key', ytPublicApiKey); } catch(e){}
      renderYouTubeAuthUI();
      updateSidebarAccountCard();
      if (typeof scheduleChannelRailHydration === 'function') scheduleChannelRailHydration(false);
    }
    if (metaVal.autoSyncConfig && typeof metaVal.autoSyncConfig === 'object') {
      if (typeof metaVal.autoSyncConfig.enabled === 'boolean') {
        autoSyncEnabled = metaVal.autoSyncConfig.enabled;
        try { localStorage.setItem('hyu_auto_sync_enabled', String(autoSyncEnabled)); } catch(e){}
      }
      if (metaVal.autoSyncConfig.intervalMin) {
        autoSyncIntervalMin = parseInt(metaVal.autoSyncConfig.intervalMin, 10) || 30;
        try { localStorage.setItem('hyu_auto_sync_interval', String(autoSyncIntervalMin)); } catch(e){}
      }
      updateAutoSyncUI();
    }
    if (changed) {
      rebuildRepoMeta();
      if (typeof pendingLegacyFavIds !== 'undefined' && pendingLegacyFavIds.size > 0) {
        migrateLegacyFavoritesToPerRepo(pendingLegacyFavIds, true);
      }
      if (favRepoScope !== 'all' && !repoMeta[favRepoScope]) {
        favRepoScope = (currentRepo !== 'home' && repoMeta[currentRepo]) ? currentRepo : 'all';
      }
      if (currentRepo !== 'home' && currentRepo !== 'story_hub' && !repoMeta[currentRepo]) {
        switchRepo('home');
      } else {
        renderSidebarRepos();
        updateNavBadges();
        if (typeof renderChannelRail === 'function') renderChannelRail();
        if (currentRepo !== 'home' && currentRepo !== 'story_hub' && typeof refreshCurrentRepoFavChipAndStats === 'function') {
          refreshCurrentRepoFavChipAndStats();
        }
        renderCurrentRepo();
      }
    }
  }, err => {
    console.warn('Firebase meta listener error:', err && err.message);
  });

  cloudDb.ref('repos').off();
  cloudDb.ref('repos').on('value', snapshot => {
    cloudPermissionError = false;
    cloudReposReceivedFromFirebase = true;
    updateCloudStatusBadge('Cloud Online', '#10b981');
    const val = snapshot.val();
    if (val) {
      cloudDataCache = val;
      persistReposBatchToLocalStore(val);
      if (typeof pendingLegacyFavIds !== 'undefined' && pendingLegacyFavIds.size > 0) {
        migrateLegacyFavoritesToPerRepo(pendingLegacyFavIds, true);
      }
      updateNavBadges();
      if (typeof refreshCurrentRepoFavChipAndStats === 'function') refreshCurrentRepoFavChipAndStats();
      renderCurrentRepo();
      if (typeof renderChannelRail === 'function') {
        renderChannelRail();
        scheduleChannelRailHydration(false);
      }
      if (typeof refreshAllAiScanDependentUi === 'function') refreshAllAiScanDependentUi(false);
    }
  }, err => {
    console.warn('Firebase repos listener error:', err && err.message);
    if (err && (err.code === 'PERMISSION_DENIED' || String(err.message).toLowerCase().includes('permission'))) {
      cloudPermissionError = true;
      updateCloudStatusBadge('Cần mở Rule ☁️', '#f59e0b');
      if (currentRepo === 'home') renderHomePage();
    }
  });

  // Sync manual video Story Title & Link overrides on dedicated path (avoids triggering full repo re-render!)
  cloudDb.ref('storyOverrides').off();
  cloudDb.ref('storyOverrides').on('value', snapshot => {
    const val = snapshot.val();
    if (val && typeof val === 'object' && window.HyuStoryExtractor) {
      window.HyuStoryExtractor.hydrateOverridesFromCloud(val);
      if (typeof updateStoryHubBadge === 'function') updateStoryHubBadge();
      if (currentRepo === 'story_hub' && typeof renderStoryHubPage === 'function') renderStoryHubPage();
    }
  }, () => {});

  // Sync verified AI Story scan cache on dedicated path (coalesced so batch writes never trigger 8x UI storms!)
  let aiCloudSnapTimer = null;
  let pendingAiCloudObj = null;
  cloudDb.ref('aiStoryCache').off();
  cloudDb.ref('aiStoryCache').on('value', snapshot => {
    const val = snapshot.val();
    const cloudObj = (val && typeof val === 'object') ? val : {};
    if (typeof aiCloudSyncState !== 'undefined') {
      aiCloudSyncState.hydrated = true;
      aiCloudSyncState.cloudCount = Object.keys(cloudObj).length;
      aiCloudSyncState.lastError = '';
    }
    // Skip redundant full re-merge storms while batch AI scanner is actively pushing chunks
    if (typeof aiBatchState !== 'undefined' && aiBatchState.running) {
      if (typeof aiCloudSyncState !== 'undefined' && aiCloudSyncState.pendingIds.size > 0) {
        for (const pid of Array.from(aiCloudSyncState.pendingIds)) {
          if (cloudObj[pid]) aiCloudSyncState.pendingIds.delete(pid);
        }
      }
      return;
    }
    pendingAiCloudObj = cloudObj;
    if (aiCloudSnapTimer) clearTimeout(aiCloudSnapTimer);
    const delayMs = aiCloudSyncState.hydrated && Object.keys(window.HyuAiScanner?.getAllAiResults?.() || {}).length > 0 ? 180 : 0;
    const applySnap = () => {
      aiCloudSnapTimer = null;
      const obj = pendingAiCloudObj;
      pendingAiCloudObj = null;
      if (!obj || !window.HyuAiScanner) return;
      const mergeRes = window.HyuAiScanner.hydrateAiCacheFromCloud(obj);
      if (typeof aiCloudSyncState !== 'undefined' && aiCloudSyncState.pendingIds.size > 0) {
        for (const pid of Array.from(aiCloudSyncState.pendingIds)) {
          if (obj[pid]) aiCloudSyncState.pendingIds.delete(pid);
        }
      }
      if (mergeRes && Array.isArray(mergeRes.localOnlyIds) && mergeRes.localOnlyIds.length > 0 && typeof syncLocalAiCacheToCloud === 'function' && !aiCloudSyncState.syncing) {
        syncLocalAiCacheToCloud(mergeRes.localOnlyIds, true);
      }
      if (typeof refreshAllAiScanDependentUi === 'function') {
        refreshAllAiScanDependentUi(Boolean(mergeRes && (mergeRes.added > 0 || mergeRes.updated > 0)));
      }
    };
    if (delayMs === 0) applySnap();
    else aiCloudSnapTimer = setTimeout(applySnap, delayMs);
  }, err => {
    console.warn('Firebase aiStoryCache listener error:', err && err.message);
    if (typeof aiCloudSyncState !== 'undefined') {
      aiCloudSyncState.lastError = (err && (err.code || err.message)) || 'Không đọc được Cloud aiStoryCache';
      if (typeof refreshOpenAiScannerModalSafely === 'function') refreshOpenAiScannerModalSafely();
    }
  });
}

// ================== DATA STORE ==================
const defaultStore = {
  manhua_review: [],
  manhua_short: [],
  ggggg: [],
  gggg_short: [],
  truyen_tranh: []
};
let defaultStoreLoaded = false;
let defaultStoreLoadPromise = null;

async function ensureDefaultReposLoaded(forceRender = true) {
  if (defaultStoreLoaded) return defaultStore;
  if (defaultStoreLoadPromise) return defaultStoreLoadPromise;
  defaultStoreLoadPromise = (async () => {
    try {
      const res = await fetch('./data/default-repos.json');
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      if (data && typeof data === 'object') {
        for (const k of Object.keys(data)) {
          if (Array.isArray(data[k])) defaultStore[k] = data[k];
        }
        defaultStoreLoaded = true;
        if (forceRender && typeof updateNavBadges === 'function') {
          updateNavBadges();
          if (typeof renderSidebarRepos === 'function') renderSidebarRepos();
          if (typeof renderChannelRail === 'function') renderChannelRail();
          if (currentRepo === 'home' && !showOnlyFav) {
            if (typeof renderHomePage === 'function') renderHomePage();
          } else if (typeof setupRepoControls === 'function' && typeof renderCurrentRepo === 'function') {
            setupRepoControls();
            renderCurrentRepo();
          }
        }
      }
    } catch (e) {
      console.warn('[DefaultStore] Lazy load warning:', e && e.message);
    }
    return defaultStore;
  })();
  return defaultStoreLoadPromise;
}

const DEFAULT_REPO_META = {
  home: {
    type: 'portal',
    name: 'Đại Sảnh Trang Chủ',
    sub: 'Cổng vũ trụ & tổng quan',
    icon: '🌌',
    accent: '#38bdf8',
    desc: 'Cổng Khám Phá Toàn Diện Đa Vũ Trụ Hyu Multiverse & Trung Tâm Điều Khiển Chức Năng.',
    builtin: true
  },
  manhua_review: {
    type: 'video',
    name: 'Kho Manhua Review',
    sub: 'Full bộ review siêu dài',
    icon: '🎬',
    accent: '#38bdf8',
    unit: 'bộ',
    youtubePlaylistId: 'PLiRIDCLG9ywgG1ICxbFRo6Jd_oo3_VedK',
    isShort: false,
    desc: '844+ Bộ Video Review Manhua / Manhwa Trọn Bộ Siêu Dài Tập. Tự động sắp xếp thời lượng và phân loại thông minh.',
    builtin: true
  },
  manhua_short: {
    type: 'video',
    name: 'Kho Manhua Short',
    sub: 'Recap & highlight nhanh',
    icon: '⚡',
    accent: '#818cf8',
    unit: 'clip',
    youtubePlaylistId: 'PLSrwH1M5cNVI',
    isShort: true,
    desc: 'Kho Video Manhua / Manhwa Ngắn, Highlight & Recap Nhanh dưới 30 phút.',
    builtin: true
  },
  ggggg: {
    type: 'video',
    name: 'Kho GGGGG',
    sub: 'Series tuyển tập đặc biệt',
    icon: '🔥',
    accent: '#f59e0b',
    unit: 'video',
    youtubePlaylistId: 'PLHoJ3mnZpj-M',
    isShort: false,
    desc: 'Kho Tuyển Tập Đặc Biệt GGGGG Series Dài Tập & Siêu Phẩm Chọn Lọc.',
    builtin: true
  },
  gggg_short: {
    type: 'video',
    name: 'Kho gggg short',
    sub: 'Clip ngắn & shorts',
    icon: '📱',
    accent: '#ec4899',
    unit: 'shorts',
    youtubePlaylistId: 'PLcTLFRFPWUHQ',
    isShort: true,
    desc: 'Tuyển tập các video ngắn, clip highlight và shorts của series gggg.',
    builtin: true
  },
  truyen_tranh: {
    type: 'comic',
    name: 'Kho Lọc Truyện Tranh',
    sub: 'Web Comics, Chap & Status',
    icon: '📚',
    accent: '#10b981',
    unit: 'truyện',
    desc: 'Tổng hợp danh sách truyện tranh từ các trang đọc truyện (NetTruyen, MangaDex...). Hiển thị số chap, tình trạng, ngày update mới nhất và bộ lọc đa năng.',
    builtin: true
  }
};

// Dynamic custom repositories, metadata overrides & delete state (synced via localStorage + Firebase Cloud)
let customReposMeta = {};
let repoMetaOverrides = {};
let hiddenBuiltinRepos = [];
let deletedItemIdsByRepo = {};
try {
  const savedCustom = localStorage.getItem('hyu_custom_repos_meta');
  if (savedCustom) customReposMeta = JSON.parse(savedCustom) || {};
} catch(e) { customReposMeta = {}; }
try {
  const savedOverrides = localStorage.getItem('hyu_repo_meta_overrides');
  if (savedOverrides) repoMetaOverrides = JSON.parse(savedOverrides) || {};
} catch(e) { repoMetaOverrides = {}; }
try {
  const savedHidden = localStorage.getItem('hyu_hidden_builtin_repos');
  if (savedHidden) hiddenBuiltinRepos = JSON.parse(savedHidden) || [];
} catch(e) { hiddenBuiltinRepos = []; }
try {
  const savedDel = localStorage.getItem('hyu_deleted_item_ids');
  if (savedDel) deletedItemIdsByRepo = JSON.parse(savedDel) || {};
} catch(e) { deletedItemIdsByRepo = {}; }

const repoMeta = {};

function rebuildRepoMeta() {
  for (let k in repoMeta) delete repoMeta[k];
  const hiddenSet = new Set(Array.isArray(hiddenBuiltinRepos) ? hiddenBuiltinRepos : []);
  for (let k in DEFAULT_REPO_META) {
    if (k !== 'home' && hiddenSet.has(k)) continue;
    repoMeta[k] = {
      ...DEFAULT_REPO_META[k],
      ...(repoMetaOverrides[k] || {}),
      builtin: true
    };
  }
  for (let k in customReposMeta) {
    if (!customReposMeta[k] || k === 'home' || DEFAULT_REPO_META[k]) continue;
    repoMeta[k] = {
      type: 'video',
      icon: '🎬',
      accent: '#38bdf8',
      sub: 'Kho tự tạo',
      unit: customReposMeta[k].type === 'comic' ? 'truyện' : 'video',
      ...customReposMeta[k],
      builtin: false
    };
  }
}

function getContentRepoKeys() {
  return Object.keys(repoMeta).filter(k => k !== 'home');
}

function saveRepoMetaToStorageAndCloud() {
  try {
    localStorage.setItem('hyu_custom_repos_meta', JSON.stringify(customReposMeta));
    localStorage.setItem('hyu_repo_meta_overrides', JSON.stringify(repoMetaOverrides));
    localStorage.setItem('hyu_hidden_builtin_repos', JSON.stringify(hiddenBuiltinRepos));
  } catch(e) {}
  rebuildRepoMeta();
  renderSidebarRepos();
  updateNavBadges();
  if (typeof renderChannelRail === 'function') renderChannelRail();

  if (cloudDb) {
    cloudDb.ref('meta/customRepos').set(customReposMeta).catch(err => {
      console.warn('Cloud save customRepos failed:', err && err.message);
    });
    cloudDb.ref('meta/overrides').set(repoMetaOverrides).catch(err => {
      console.warn('Cloud save overrides failed:', err && err.message);
    });
    cloudDb.ref('meta/hiddenBuiltinRepos').set(hiddenBuiltinRepos).catch(err => {
      console.warn('Cloud save hiddenBuiltinRepos failed:', err && err.message);
    });
  }
}

function saveDeletedItemIdsToStorageAndCloud() {
  try {
    localStorage.setItem('hyu_deleted_item_ids', JSON.stringify(deletedItemIdsByRepo));
  } catch(e) {}
  if (cloudDb) {
    cloudDb.ref('meta/deletedItemIds').set(deletedItemIdsByRepo).catch(() => {});
  }
}

rebuildRepoMeta();

// Current active states
let currentRepo = localStorage.getItem('hyu_active_repo') || 'home';
if (!repoMeta[currentRepo]) currentRepo = 'home';

let currentSearch = '';
let currentPrimaryFilter = 'all';
let currentCategory = 'all';
let currentSort = 'default';
let currentView = 'grid';
let showOnlyFav = false;
let showOnlyUnsyncedYt = false;
let aiScanFilterMode = 'all'; // 'all' | 'unscanned' | 'scanned'
let isVerifyingYtRepoSync = false;
let isPushingBatchToYt = false;

// Per-Repository Favorites System (each repo keeps its own independent favorites list!)
let favorites = new Set();
let repoFavorites = {}; // { [repoKey]: [itemId1, itemId2, ...] }
let pendingLegacyFavIds = new Set();
try {
  const savedLegacy = localStorage.getItem('yt_truyen_favs');
  if (savedLegacy) favorites = new Set(JSON.parse(savedLegacy));
} catch(e) {}
try {
  const savedMap = localStorage.getItem('hyu_repo_favorites_map');
  if (savedMap) repoFavorites = JSON.parse(savedMap) || {};
} catch(e) { repoFavorites = {}; }

function rebuildLegacyFavoritesSet() {
  favorites = new Set();
  for (let k in repoFavorites) {
    if (Array.isArray(repoFavorites[k])) {
      repoFavorites[k].forEach(id => favorites.add(id));
    }
  }
}

function migrateLegacyFavoritesToPerRepo(sourceSet = favorites, additive = false) {
  if (!sourceSet || sourceSet.size === 0) return;
  const keys = getContentRepoKeys();
  let migratedAny = false;
  keys.forEach(k => {
    const data = getRepoData(k);
    const existingSet = new Set(additive && Array.isArray(repoFavorites[k]) ? repoFavorites[k] : []);
    const beforeSize = existingSet.size;
    data.forEach(item => {
      const id = item.vid_id || item.id;
      if (id && sourceSet.has(id)) {
        existingSet.add(id);
      }
    });
    if (existingSet.size > 0) {
      repoFavorites[k] = Array.from(existingSet);
      if (existingSet.size > beforeSize) migratedAny = true;
    }
  });
  try { localStorage.setItem('hyu_repo_favorites_map', JSON.stringify(repoFavorites)); } catch(e) {}
  if (migratedAny && typeof cloudDb !== 'undefined' && cloudDb && currentAuthUser) {
    cloudDb.ref('meta/repoFavorites').set(repoFavorites).catch(() => {});
  }
}

// One-time migration from legacy flat favorites set if per-repo map hasn't been initialized yet
if (localStorage.getItem('hyu_repo_favorites_map') === null && favorites.size > 0) {
  pendingLegacyFavIds = new Set(favorites);
  migrateLegacyFavoritesToPerRepo(pendingLegacyFavIds, true);
} else if (localStorage.getItem('hyu_repo_favorites_map') !== null) {
  rebuildLegacyFavoritesSet();
}

function isItemFavorited(itemId, repoKey = null) {
  if (!itemId) return false;
  if (repoKey && repoKey !== 'all' && repoKey !== 'home') {
    const arr = repoFavorites[repoKey];
    return Array.isArray(arr) && arr.includes(itemId);
  }
  for (let k of getContentRepoKeys()) {
    const arr = repoFavorites[k];
    if (Array.isArray(arr) && arr.includes(itemId)) return true;
  }
  return false;
}

function setItemFavorited(itemId, repoKey, shouldFav) {
  if (!itemId) return;
  let targetKey = (repoKey && repoKey !== 'all' && repoKey !== 'home' && repoMeta[repoKey])
    ? repoKey
    : (currentRepo && currentRepo !== 'home' && repoMeta[currentRepo] ? currentRepo : null);
  if (!targetKey) {
    targetKey = getContentRepoKeys().find(k => getRepoData(k).some(it => (it.vid_id || it.id) === itemId));
  }
  if (!targetKey) return;

  const set = new Set(Array.isArray(repoFavorites[targetKey]) ? repoFavorites[targetKey] : []);
  if (shouldFav) set.add(itemId);
  else set.delete(itemId);
  repoFavorites[targetKey] = Array.from(set);
  rebuildLegacyFavoritesSet();
  saveFavoritesToStorageAndCloud();
}

// ================== FAVORITE CATEGORIES SYSTEM ==================
const DEFAULT_FAV_CATEGORIES = [
  { id: 'cao_vo', name: 'Cao Võ', icon: '⚡' },
  { id: 'vo_hoc', name: 'Võ Học', icon: '🥋' },
  { id: 'mat_the', name: 'Tận Thế', icon: '🧟' },
  { id: 'tu_tien', name: 'Tu Tiên', icon: '⚔️' },
  { id: 'ngu_thu', name: 'Ngự Thú', icon: '🐾' },
  { id: 'trong_sinh', name: 'Trọng Sinh', icon: '🔄' },
  { id: 'khac', name: 'Mục Khác', icon: '📁' }
];

let currentFavCategory = 'all'; // 'all' or category ID
let favRepoScope = (currentRepo && currentRepo !== 'home') ? currentRepo : 'all'; // specific repoKey or 'all'

function getEffectiveFavRepoScope() {
  if (favRepoScope === 'all') return 'all';
  if (favRepoScope && favRepoScope !== 'home' && repoMeta[favRepoScope]) return favRepoScope;
  if (currentRepo && currentRepo !== 'home' && repoMeta[currentRepo]) return currentRepo;
  return 'all';
}

function getRepoFavoritesCount(repoKey) {
  if (!repoKey || repoKey === 'home' || !repoMeta[repoKey]) return 0;
  const favArr = repoFavorites[repoKey];
  if (!Array.isArray(favArr) || favArr.length === 0) return 0;
  const favSet = new Set(favArr);
  const list = getRepoData(repoKey);
  let cnt = 0;
  list.forEach(item => {
    const id = item.vid_id || item.id;
    if (favSet.has(id)) cnt++;
  });
  return cnt;
}

function getTotalFavoritesCount() {
  return getContentRepoKeys().reduce((sum, k) => sum + getRepoFavoritesCount(k), 0);
}

function getAllFavoritedItemsAcrossRepos() {
  const combined = [];
  for (let key of getContentRepoKeys()) {
    const favArr = repoFavorites[key];
    if (!Array.isArray(favArr) || favArr.length === 0) continue;
    const favSet = new Set(favArr);
    const list = getRepoData(key);
    list.forEach(item => {
      const id = item.vid_id || item.id;
      if (favSet.has(id)) {
        combined.push({ ...item, _repoType: repoMeta[key].type, _repoKey: key });
      }
    });
  }
  return combined;
}

function saveFavoritesToStorageAndCloud() {
  const arr = Array.from(favorites);
  try {
    localStorage.setItem('hyu_repo_favorites_map', JSON.stringify(repoFavorites));
    localStorage.setItem('yt_truyen_favs', JSON.stringify(arr));
  } catch(e) {}
  if (cloudDb) {
    cloudDb.ref('meta/repoFavorites').set(repoFavorites).catch(() => {});
    cloudDb.ref('meta/favorites').set(arr).catch(() => {});
  }
}

// Mapping from itemId -> categoryId
let favItemCategories = {};
try {
  const savedCatMap = localStorage.getItem('yt_truyen_fav_categories_map');
  if (savedCatMap) favItemCategories = JSON.parse(savedCatMap);
} catch(e) {}

function getCustomFavCategories() {
  try {
    const saved = localStorage.getItem('yt_truyen_custom_fav_categories');
    if (saved) return JSON.parse(saved);
  } catch(e) {}
  return [];
}

function saveCustomFavCategories(cats) {
  try {
    localStorage.setItem('yt_truyen_custom_fav_categories', JSON.stringify(cats));
  } catch(e) {}
  if (cloudDb) {
    cloudDb.ref('meta/customFavCategories').set(cats).catch(() => {});
  }
}

function getAllFavCategories() {
  return [...DEFAULT_FAV_CATEGORIES, ...getCustomFavCategories()];
}

function saveFavItemCategories() {
  try {
    localStorage.setItem('yt_truyen_fav_categories_map', JSON.stringify(favItemCategories));
  } catch(e) {}
  if (cloudDb) {
    cloudDb.ref('meta/favItemCategories').set(favItemCategories).catch(() => {});
  }
}

// Auto-detect best category based on content keywords
function detectFavCategory(item) {
  const text = ((item.title || '') + ' ' + (item.genre || '') + ' ' + (item.desc || '') + ' ' + (item.genres ? item.genres.join(' ') : '')).toLowerCase();
  
  if (/cao võ|dị năng|thần thoại đô thị|toàn cầu cao võ|toàn cầu|siêu năng|thức tỉnh|dị nhân|pháp sư/i.test(text)) {
    return 'cao_vo';
  }
  if (/tận thế|mạt thế|zombie|virus|đóng băng|thảm họa|sinh tồn/i.test(text)) {
    return 'mat_the';
  }
  if (/ngự thú|dị thú|thần sủng|sủng vật|nuôi rồng|ngự long|tiến hóa|thuần thú/i.test(text)) {
    return 'ngu_thu';
  }
  if (/tu tiên|tiên hiệp|tiên võ|tiên tôn|tiên đế|luyện khí|đan thần|trúc cơ|tu chân|hỗn độn|thần thạch|đan điền|ma tôn|ma đạo/i.test(text)) {
    return 'tu_tien';
  }
  if (/võ học|võ đạo|võ hiệp|cổ võ|kiếm đạo|thần công|quyền vương|tông sư|võ thần|luyện thể|bách luyện/i.test(text)) {
    return 'vo_hoc';
  }
  if (/trọng sinh|trùng sinh|tái sinh|hệ thống|level|thăng cấp|out trình|chuyển sinh|xuyên không|game/i.test(text)) {
    return 'trong_sinh';
  }
  return 'khac';
}

function getFavItemCategory(itemId, item) {
  if (favItemCategories[itemId]) return favItemCategories[itemId];
  const detected = detectFavCategory(item || {});
  favItemCategories[itemId] = detected;
  saveFavItemCategories();
  return detected;
}

// Combine all repos data for comprehensive favorites view
function getAllReposData() {
  const combined = [];
  const seen = new Set();
  for (let key in repoMeta) {
    const list = getRepoData(key);
    list.forEach(item => {
      const id = item.vid_id || item.id;
      if (!seen.has(id)) {
        seen.add(id);
        combined.push({ ...item, _repoType: repoMeta[key].type, _repoKey: key });
      }
    });
  }
  return combined;
}

// Toast notification
let toastTimer = null;
function showToast(msg, icon = '✨') {
  const toast = document.getElementById('hyuToast');
  if (!toast) return;
  document.getElementById('hyuToastIcon').innerText = icon;
  document.getElementById('hyuToastMsg').innerText = msg;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.classList.remove('show');
  }, 2500);
}

// Change category for a specific item directly
function changeFavItemCategory(e, itemId, newCatId) {
  if (e) e.stopPropagation();
  favItemCategories[itemId] = newCatId;
  saveFavItemCategories();
  const allCats = getAllFavCategories();
  const catObj = allCats.find(c => c.id === newCatId) || { name: 'Mục Khác', icon: '📁' };
  showToast(`Đã chuyển sang "${catObj.icon} ${catObj.name}"`, catObj.icon);
  renderCurrentRepo();
}

function renderFavCategoriesPanel() {
  const container = document.getElementById('favCategoriesBarContainer');
  if (!container) return;

  if (!showOnlyFav) {
    container.style.display = 'none';
    container.innerHTML = '';
    return;
  }

  container.style.display = 'block';

  // Determine active repo scope (per-repo by default when inside a repo!)
  const activeScope = getEffectiveFavRepoScope();
  const favItems = (activeScope === 'all')
    ? getAllFavoritedItemsAcrossRepos()
    : getRepoData(activeScope).filter(item => isItemFavorited(item.vid_id || item.id, activeScope));

  const allCats = getAllFavCategories();

  // Count items per category inside the active repo scope
  const catCounts = { all: favItems.length };
  allCats.forEach(c => { catCounts[c.id] = 0; });

  favItems.forEach(item => {
    const id = item.vid_id || item.id;
    const catId = getFavItemCategory(id, item);
    catCounts[catId] = (catCounts[catId] || 0) + 1;
  });

  const customs = getCustomFavCategories();

  // Build per-repo switcher tabs so user can clearly see & switch favorites per repository
  const repoKeys = getContentRepoKeys();
  const totalAllFavs = getTotalFavoritesCount();
  let repoTabsHtml = repoKeys.map(k => {
    const rm = repoMeta[k];
    const cnt = getRepoFavoritesCount(k);
    const isAct = activeScope === k;
    return `
      <button class="fav-repo-tab-btn ${isAct ? 'active' : ''}" title="${escapeAttr(rm.name)}" onclick="setFavRepoScope('${escapeAttr(k)}')">
        <span class="fav-repo-tab-label">${escapeHtml(rm.icon || '📁')} ${escapeHtml(rm.name)}</span>
        <span class="fav-repo-tab-count">${cnt}</span>
      </button>
    `;
  }).join('');

  repoTabsHtml += `
    <button class="fav-repo-tab-btn ${activeScope === 'all' ? 'active' : ''}" onclick="setFavRepoScope('all')">
      <span>🌐 Tất Cả Kho</span>
      <span class="fav-repo-tab-count">${totalAllFavs}</span>
    </button>
  `;

  let tabsHtml = `
    <button class="fav-tab-btn ${currentFavCategory === 'all' ? 'active' : ''}" onclick="setFavCategory('all')">
      🌟 Tất Cả <span class="fav-tab-count">${catCounts.all || 0}</span>
    </button>
  `;

  allCats.forEach(c => {
    const count = catCounts[c.id] || 0;
    const isCustom = customs.some(cust => cust.id === c.id);
    const delBtn = isCustom ? `<span class="fav-tab-del" title="Xóa danh mục này" data-cat-id="${escapeAttr(c.id)}" onclick="deleteCustomFavCategory(event, this.dataset.catId)">✕</span>` : '';
    tabsHtml += `
      <button class="fav-tab-btn ${currentFavCategory === c.id ? 'active' : ''}" data-cat-id="${escapeAttr(c.id)}" onclick="setFavCategory(this.dataset.catId)">
        <span>${escapeHtml(c.icon)} ${escapeHtml(c.name)}</span>
        <span class="fav-tab-count">${count}</span>
        ${delBtn}
      </button>
    `;
  });

  const activeRepoMeta = activeScope !== 'all' ? repoMeta[activeScope] : null;
  const panelTitle = activeRepoMeta
    ? `Yêu Thích — ${escapeHtml(activeRepoMeta.icon || '❤️')} ${escapeHtml(activeRepoMeta.name)}`
    : 'Tủ Sách Yêu Thích — Toàn Bộ Các Kho';
  const panelSub = activeRepoMeta
    ? `Đang hiển thị riêng <strong>${favItems.length}</strong> tác phẩm yêu thích thuộc <strong>${escapeHtml(activeRepoMeta.name)}</strong>`
    : `Đang gộp <strong>${favItems.length}</strong> tác phẩm yêu thích từ tất cả các kho`;

  container.innerHTML = `
    <div class="fav-categories-panel">
      <div class="fav-panel-header">
        <div class="fav-panel-title">
          <div class="fav-panel-icon">❤️</div>
          <div>
            <h3 title="${escapeAttr(activeRepoMeta ? activeRepoMeta.name : 'Toàn Bộ Các Kho')}">${panelTitle}</h3>
            <p title="${escapeAttr(activeRepoMeta ? activeRepoMeta.name : 'Toàn Bộ Các Kho')}">${panelSub}</p>
          </div>
        </div>
        <div class="fav-panel-actions">
          <button class="btn-create-fav-cat" onclick="openCreateFavCategoryModal()">
            ➕ Tạo Mục Mới
          </button>
        </div>
      </div>
      <div class="fav-repo-tabs" title="Chọn kho để xem yêu thích riêng từng kho">
        ${repoTabsHtml}
      </div>
      <div class="fav-cat-tabs">
        ${tabsHtml}
      </div>
    </div>
  `;
}

function setFavCategory(catId) {
  currentFavCategory = catId;
  renderCurrentRepo();
}

function setFavRepoScope(scopeKey) {
  favRepoScope = scopeKey;
  currentFavCategory = 'all';
  renderCurrentRepo();
}

function toggleFavRepoScope() {
  if (favRepoScope === 'all') {
    favRepoScope = (currentRepo && currentRepo !== 'home' && currentRepo !== 'story_hub' && repoMeta[currentRepo])
      ? currentRepo
      : (getContentRepoKeys()[0] || 'all');
  } else {
    favRepoScope = 'all';
  }
  currentFavCategory = 'all';
  renderCurrentRepo();
}

let selectedFavIcon = '⭐';
function openCreateFavCategoryModal() {
  selectedFavIcon = '⭐';
  const nameInput = document.getElementById('newFavCatName');
  if (nameInput) nameInput.value = '';
  document.querySelectorAll('#favIconGrid .fav-icon-btn').forEach((b, idx) => {
    b.classList.toggle('active', idx === 0);
  });
  const modal = document.getElementById('createFavCategoryModal');
  if (modal) modal.classList.add('active');
  document.body.style.overflow = 'hidden';
}

function closeCreateFavCategoryModal(e) {
  const modal = document.getElementById('createFavCategoryModal');
  if (modal) modal.classList.remove('active');
  if (!document.querySelector('.modal-overlay.active')) document.body.style.overflow = '';
}

function selectFavIcon(btn, icon) {
  selectedFavIcon = icon;
  document.querySelectorAll('#favIconGrid .fav-icon-btn').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
}

function confirmCreateFavCategory() {
  const name = document.getElementById('newFavCatName').value.trim();
  if (!name) return alert('Vui lòng nhập tên mục yêu thích!');
  const newCat = {
    id: 'user_cat_' + Date.now(),
    name: name,
    icon: selectedFavIcon
  };
  const customs = getCustomFavCategories();
  customs.push(newCat);
  saveCustomFavCategories(customs);
  closeCreateFavCategoryModal();
  showToast(`Đã tạo mục "${newCat.icon} ${newCat.name}" thành công!`, newCat.icon);
  currentFavCategory = newCat.id;
  renderCurrentRepo();
}

function deleteCustomFavCategory(e, catId) {
  if (e) e.stopPropagation();
  const customs = getCustomFavCategories();
  const target = customs.find(c => c.id === catId);
  if (!target) return;
  if (!confirm(`Bạn có chắc muốn xóa mục "${target.name}"? Các truyện trong mục này sẽ được chuyển về "Mục Khác".`)) return;
  const filtered = customs.filter(c => c.id !== catId);
  saveCustomFavCategories(filtered);
  for (let k in favItemCategories) {
    if (favItemCategories[k] === catId) favItemCategories[k] = 'khac';
  }
  saveFavItemCategories();
  if (currentFavCategory === catId) currentFavCategory = 'all';
  showToast(`Đã xóa mục "${target.name}"`, '🗑️');
  renderCurrentRepo();
}

function populateFavCatSelect(selectEl, currentCatId) {
  if (!selectEl) return;
  const allCats = getAllFavCategories();
  selectEl.innerHTML = allCats.map(c => `
    <option value="${escapeAttr(c.id)}" ${c.id === currentCatId ? 'selected' : ''}>${escapeHtml(c.icon)} ${escapeHtml(c.name)}</option>
  `).join('');
}

function changeCurrentVideoFavCat(newCatId) {
  if (!currentVideoObj) return;
  favItemCategories[currentVideoObj.vid_id] = newCatId;
  saveFavItemCategories();
  const allCats = getAllFavCategories();
  const catObj = allCats.find(c => c.id === newCatId) || { name: 'Mục Khác', icon: '📁' };
  showToast(`Đã lưu video vào mục "${catObj.icon} ${catObj.name}"`, catObj.icon);
  renderCurrentRepo();
}

function changeCurrentComicFavCat(newCatId) {
  if (!currentComicObj) return;
  favItemCategories[currentComicObj.id] = newCatId;
  saveFavItemCategories();
  const allCats = getAllFavCategories();
  const catObj = allCats.find(c => c.id === newCatId) || { name: 'Mục Khác', icon: '📁' };
  showToast(`Đã lưu truyện vào mục "${catObj.icon} ${catObj.name}"`, catObj.icon);
  renderCurrentRepo();
}

// Storage Version Migration to sync 2,253 authentic items across all devices
const APP_STORAGE_VERSION = 'v3_full_database_2253_items';
if (localStorage.getItem('hyu_app_ver') !== APP_STORAGE_VERSION) {
  for (let k in repoMeta) {
    localStorage.removeItem('hyu_repo_' + k);
  }
  localStorage.setItem('hyu_app_ver', APP_STORAGE_VERSION);
}

function getRepoData(repoKey) {
  if (cloudDataCache && Array.isArray(cloudDataCache[repoKey])) {
    return cloudDataCache[repoKey];
  }
  try {
    const saved = localStorage.getItem('hyu_repo_' + repoKey);
    if (saved !== null) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch(e) {}
  const def = defaultStore[repoKey] || [];
  return [...def];
}

function saveRepoData(repoKey, data, silentToast = false) {
  if (!cloudDataCache) cloudDataCache = {};
  cloudDataCache[repoKey] = data;
  persistRepoToLocalStore(repoKey, data);
  updateNavBadges();
  if (typeof renderChannelRail === 'function') renderChannelRail();

  if (cloudDb) {
    cloudDb.ref('repos/' + repoKey).set(data).then(() => {
      cloudPermissionError = false;
      updateCloudStatusBadge('Cloud Online', '#10b981');
      if (!silentToast) showToast('☁️ Đã đồng bộ trực tiếp lên Cloud Database!', '☁️');
    }).catch(err => {
      console.warn('Firebase save error:', err && err.message);
      if (err && (err.code === 'PERMISSION_DENIED' || String(err.message).toLowerCase().includes('permission'))) {
        if (!currentAuthUser) {
          updateCloudStatusBadge('Đăng nhập để lưu ☁️', '#f59e0b');
          if (!silentToast) showToast('💾 Đã lưu trên máy! (Đăng nhập Google để đồng bộ Cloud)', '💾');
        } else {
          cloudPermissionError = true;
          updateCloudStatusBadge('Cần mở Rule ☁️', '#f59e0b');
          if (!silentToast) showToast('💾 Đã lưu trên máy! (Kiểm tra lại Firebase Rules)', '💾');
        }
      } else if (!silentToast) {
        showToast('⚠️ Đã lưu trên máy (Cloud tạm lỗi)', '⚠️');
      }
    });
  }
}

function renderSidebarRepos() {
  const container = document.getElementById('dynamicRepoNavList');
  if (!container) return;
  const keys = getContentRepoKeys();
  const reposCountBadge = document.getElementById('badge-repos-count');
  if (reposCountBadge) reposCountBadge.innerText = String(keys.length);
  container.innerHTML = keys.map(key => {
    const m = repoMeta[key];
    const data = getRepoData(key);
    const isActive = (!showOnlyFav && currentRepo === key);
    const badgeText = m.type === 'comic' ? (data.length + ' truyện') : data.length;
    const badgeStyle = m.type === 'comic' ? 'background:#10b981; color:#06080e;' : '';
    const ytDot = (m.type === 'video' && m.youtubePlaylistId) ? ' title="Đã liên kết YouTube Playlist"' : '';
    return `
      <div class="nav-item ${isActive ? 'active' : ''}" id="nav-${escapeAttr(key)}" role="button" tabindex="0" data-tooltip="${escapeAttr(m.name)}" onclick="switchRepo('${escapeAttr(key)}')"${ytDot}>
        <div class="nav-item-left" style="min-width:0; flex:1;">
          <span class="nav-icon">${escapeHtml(m.icon || (m.type === 'comic' ? '📚' : '🎬'))}</span>
          <div class="nav-text-col">
            <span class="nav-name">${escapeHtml(m.name)}</span>
            <span class="nav-sub">${escapeHtml(m.sub || (m.type === 'comic' ? 'Kho truyện tranh' : 'Kho video YouTube'))}</span>
          </div>
        </div>
        <div class="nav-item-right">
          <button class="nav-edit-btn" title="Cài đặt / Sửa kho" onclick="event.stopPropagation(); openRepoManagerModal('${escapeAttr(key)}')">⚙️</button>
          <button class="nav-del-btn" title="Xóa kho này" onclick="event.stopPropagation(); confirmDeleteRepo('${escapeAttr(key)}')">🗑️</button>
          <span class="nav-badge" id="badge-${escapeAttr(key)}" style="${badgeStyle}">${badgeText}</span>
        </div>
      </div>
    `;
  }).join('');
  if (typeof syncRepoSubNavCollapsedUi === 'function') syncRepoSubNavCollapsedUi();
  if (typeof renderStoryHubSidebarSubNav === 'function') renderStoryHubSidebarSubNav();
  if (typeof renderCinemaRepoDropdown === 'function') renderCinemaRepoDropdown();
}

function updateNavBadges() {
  let totalAll = 0;
  const repoKeys = getContentRepoKeys();
  const reposCountBadge = document.getElementById('badge-repos-count');
  if (reposCountBadge) reposCountBadge.innerText = String(repoKeys.length);
  for (let key of repoKeys) {
    const data = getRepoData(key);
    totalAll += data.length;
    const badge = document.getElementById('badge-' + key);
    if (badge) {
      if (repoMeta[key] && repoMeta[key].type === 'comic') {
        badge.innerText = data.length + ' truyện';
      } else {
        badge.innerText = data.length;
      }
    }
  }
  const totalFavs = getTotalFavoritesCount();
  const favBadge = document.getElementById('favSidebarBadge');
  if (favBadge) favBadge.innerText = totalFavs;
  const guildFavBadge = document.getElementById('guildFavBadge');
  if (guildFavBadge) {
    guildFavBadge.innerText = totalFavs > 99 ? '99+' : String(totalFavs);
    guildFavBadge.style.display = totalFavs > 0 ? 'flex' : 'none';
  }
  const totalText = document.getElementById('sidebarTotalCountText');
  if (totalText) totalText.innerText = `Dữ liệu (${totalAll.toLocaleString('vi-VN')} mục)`;
  const expBadge = document.getElementById('exportTotalBadge');
  if (expBadge) expBadge.innerText = totalAll >= 1000 ? (totalAll / 1000).toFixed(1) + 'K' : String(totalAll);
  if (typeof updateStoryHubBadge === 'function') updateStoryHubBadge();
}

// ================== DESKTOP COLLAPSIBLE GLASS SIDEBAR & FLYOUT CONTROLLER ==================
let repoSubNavCollapsed = false;
try { repoSubNavCollapsed = localStorage.getItem('hyu_repo_subnav_collapsed') === 'true'; } catch (e) {}

function syncRepoSubNavCollapsedUi() {
  const listEl = document.getElementById('dynamicRepoNavList');
  const btnEl = document.getElementById('btnToggleRepoSubList');
  const trigEl = document.getElementById('nav-repos-group');
  if (listEl) listEl.classList.toggle('collapsed', repoSubNavCollapsed);
  if (btnEl) {
    btnEl.textContent = repoSubNavCollapsed ? '▸' : '▾';
    btnEl.setAttribute('aria-expanded', String(!repoSubNavCollapsed));
  }
  if (trigEl) trigEl.classList.toggle('is-collapsed', repoSubNavCollapsed);
}

function toggleRepoSubNavCollapsed(forceState) {
  if (typeof forceState !== 'boolean' && document.body.classList.contains('sidebar-collapsed') && window.innerWidth > 900) {
    const trigEl = document.getElementById('nav-repos-group');
    if (trigEl) {
      showSidebarCollapsedFlyout(trigEl);
      return;
    }
  }
  repoSubNavCollapsed = typeof forceState === 'boolean' ? forceState : !repoSubNavCollapsed;
  try { localStorage.setItem('hyu_repo_subnav_collapsed', String(repoSubNavCollapsed)); } catch (e) {}
  syncRepoSubNavCollapsedUi();
}

let sidebarFlyoutHideTimer = null;
let sidebarFlyoutActiveTrigger = null;

function hideSidebarCollapsedFlyout(immediate = false) {
  if (sidebarFlyoutHideTimer) {
    clearTimeout(sidebarFlyoutHideTimer);
    sidebarFlyoutHideTimer = null;
  }
  const doHide = () => {
    const flyout = document.getElementById('sidebarCollapsedFlyout');
    if (flyout) {
      flyout.classList.remove('is-open', 'has-menu');
      flyout.setAttribute('aria-hidden', 'true');
    }
    sidebarFlyoutActiveTrigger = null;
  };
  if (immediate) {
    doHide();
  } else {
    sidebarFlyoutHideTimer = setTimeout(doHide, 145);
  }
}

function buildSidebarFlyoutMenuHtml(flyoutType) {
  if (flyoutType === 'repos') {
    const keys = getContentRepoKeys();
    const rows = keys.map(k => {
      const m = repoMeta[k];
      if (!m) return '';
      const cnt = getRepoData(k).length;
      const isAct = (!showOnlyFav && currentRepo === k);
      return `
        <button type="button" class="scf-item ${isAct ? 'active' : ''}" onclick="hideSidebarCollapsedFlyout(true); switchRepo('${escapeAttr(k)}')">
          <span class="scf-item-left">
            <span class="scf-item-icon">${escapeHtml(m.icon || (m.type === 'comic' ? '📚' : '🎬'))}</span>
            <span class="scf-item-label">${escapeHtml(m.name)}</span>
          </span>
          <span class="scf-item-right">
            <span class="scf-item-count">${cnt.toLocaleString('vi-VN')}</span>
            <span class="scf-item-arrow" aria-hidden="true">›</span>
          </span>
        </button>
      `;
    }).join('');
    return `
      <div class="scf-menu-card">
        <div class="scf-menu-list">
          ${rows}
          <button type="button" class="scf-item" onclick="hideSidebarCollapsedFlyout(true); openRepoManagerModal()">
            <span class="scf-item-left">
              <span class="scf-item-icon">＋</span>
              <span class="scf-item-label">Tạo kho mới</span>
            </span>
            <span class="scf-item-right">
              <span class="scf-item-arrow" aria-hidden="true">›</span>
            </span>
          </button>
        </div>
      </div>
    `;
  }
  if (flyoutType === 'stories') {
    const videoKeys = getContentRepoKeys().filter(k => repoMeta[k] && repoMeta[k].type === 'video');
    const fullCatalog = (window.HyuAiScanner && typeof getAllVideoEntriesForStoryHub === 'function')
      ? window.HyuAiScanner.buildAggregatedStoryCatalog(getAllVideoEntriesForStoryHub(), ytVideoDetailCache)
      : [];
    const counts = (typeof getPerRepoStoryCounts === 'function') ? getPerRepoStoryCounts(fullCatalog) : {};
    const isAllActive = (!showOnlyFav && currentRepo === 'story_hub' && (!storyHubRepoFilter || storyHubRepoFilter === 'all'));
    const rows = videoKeys.map(k => {
      const m = repoMeta[k];
      const cnt = counts[k] || 0;
      const isAct = (!showOnlyFav && currentRepo === 'story_hub' && storyHubRepoFilter === k);
      return `
        <button type="button" class="scf-item ${isAct ? 'active' : ''}" onclick="hideSidebarCollapsedFlyout(true); openStoryHubForRepo('${escapeAttr(k)}')">
          <span class="scf-item-left">
            <span class="scf-item-icon">${escapeHtml(m.icon || '📂')}</span>
            <span class="scf-item-label">${escapeHtml(m.name)}</span>
          </span>
          <span class="scf-item-right">
            <span class="scf-item-count">${cnt}</span>
            <span class="scf-item-arrow" aria-hidden="true">›</span>
          </span>
        </button>
      `;
    }).join('');
    return `
      <div class="scf-menu-card">
        <div class="scf-menu-list">
          <button type="button" class="scf-item ${isAllActive ? 'active' : ''}" onclick="hideSidebarCollapsedFlyout(true); openStoryHubForRepo('all')">
            <span class="scf-item-left">
              <span class="scf-item-icon">📖</span>
              <span class="scf-item-label">Tất cả kho truyện</span>
            </span>
            <span class="scf-item-right">
              <span class="scf-item-count">${fullCatalog.length}</span>
              <span class="scf-item-arrow" aria-hidden="true">›</span>
            </span>
          </button>
          ${rows}
        </div>
      </div>
    `;
  }
  return '';
}

function showSidebarCollapsedFlyout(trigger) {
  if (!trigger || !document.body.classList.contains('sidebar-collapsed') || window.innerWidth <= 900) {
    hideSidebarCollapsedFlyout(true);
    return;
  }
  const flyout = document.getElementById('sidebarCollapsedFlyout');
  if (!flyout) return;
  if (sidebarFlyoutHideTimer) {
    clearTimeout(sidebarFlyoutHideTimer);
    sidebarFlyoutHideTimer = null;
  }

  const label = (
    trigger.getAttribute('data-tooltip') ||
    trigger.querySelector('.nav-name')?.textContent?.trim() ||
    trigger.getAttribute('title') ||
    ''
  ).trim();
  const flyoutType = trigger.getAttribute('data-flyout') || '';
  if (!label && !flyoutType) {
    hideSidebarCollapsedFlyout(true);
    return;
  }

  sidebarFlyoutActiveTrigger = trigger;
  const menuHtml = flyoutType ? buildSidebarFlyoutMenuHtml(flyoutType) : '';
  flyout.innerHTML = `
    <div class="scf-title-pill">${escapeHtml(label)}</div>
    ${menuHtml}
  `;

  const rect = trigger.getBoundingClientRect();
  flyout.style.left = `${Math.round(rect.right + 12)}px`;
  flyout.classList.toggle('has-menu', Boolean(menuHtml));
  flyout.classList.add('is-open');
  flyout.setAttribute('aria-hidden', 'false');

  const flyHeight = flyout.offsetHeight || 40;
  const maxTop = Math.max(12, window.innerHeight - flyHeight - 14);
  const idealTop = menuHtml ? (rect.top - 4) : (rect.top + (rect.height - flyHeight) / 2);
  flyout.style.top = `${Math.round(Math.max(12, Math.min(idealTop, maxTop)))}px`;
}

function toggleDesktopSidebarCollapse(forceCollapsed) {
  if (window.innerWidth <= 900) {
    document.body.classList.remove('sidebar-collapsed');
    hideSidebarCollapsedFlyout(true);
    return false;
  }
  const next = typeof forceCollapsed === 'boolean'
    ? forceCollapsed
    : !document.body.classList.contains('sidebar-collapsed');
  document.body.classList.toggle('sidebar-collapsed', next);
  try { localStorage.setItem('hyu_sidebar_collapsed', next ? '1' : '0'); } catch (e) {}
  const btn = document.getElementById('btnToggleDesktopSidebar');
  if (btn) {
    btn.setAttribute('aria-expanded', String(!next));
    btn.setAttribute('aria-label', next ? 'Mở rộng sidebar' : 'Thu gọn sidebar');
  }
  hideSidebarCollapsedFlyout(true);
  if (window.HyuScrollCraft && typeof window.HyuScrollCraft.refresh === 'function') {
    setTimeout(() => window.HyuScrollCraft.refresh(), 260);
  }
  return next;
}

function restoreDesktopSidebarCollapseState() {
  const btn = document.getElementById('btnToggleDesktopSidebar');
  if (window.innerWidth <= 900) {
    document.body.classList.remove('sidebar-collapsed');
    hideSidebarCollapsedFlyout(true);
    if (btn) btn.setAttribute('aria-expanded', 'true');
    return;
  }
  let saved = false;
  try { saved = localStorage.getItem('hyu_sidebar_collapsed') === '1'; } catch (e) {}
  document.body.classList.toggle('sidebar-collapsed', saved);
  if (btn) {
    btn.setAttribute('aria-expanded', String(!saved));
    btn.setAttribute('aria-label', saved ? 'Mở rộng sidebar' : 'Thu gọn sidebar');
  }
}

let desktopSidebarFlyoutBound = false;
function initDesktopSidebarCollapseAndFlyout() {
  restoreDesktopSidebarCollapseState();
  syncRepoSubNavCollapsedUi();
  if (desktopSidebarFlyoutBound) return;
  desktopSidebarFlyoutBound = true;

  const sidebar = document.getElementById('mainSidebar');
  const flyout = document.getElementById('sidebarCollapsedFlyout');
  const navScroll = sidebar ? sidebar.querySelector('.nav-scrollable') : null;

  if (sidebar) {
    sidebar.addEventListener('mouseover', (e) => {
      if (!document.body.classList.contains('sidebar-collapsed') || window.innerWidth <= 900) return;
      const trig = e.target.closest('.nav-item, .sidebar-upload-card');
      if (!trig || !sidebar.contains(trig)) return;
      if (trig === sidebarFlyoutActiveTrigger && flyout && flyout.classList.contains('is-open')) {
        if (sidebarFlyoutHideTimer) { clearTimeout(sidebarFlyoutHideTimer); sidebarFlyoutHideTimer = null; }
        return;
      }
      showSidebarCollapsedFlyout(trig);
    });

    sidebar.addEventListener('focusin', (e) => {
      if (!document.body.classList.contains('sidebar-collapsed') || window.innerWidth <= 900) return;
      const trig = e.target.closest('.nav-item, .sidebar-upload-card');
      if (trig && sidebar.contains(trig)) showSidebarCollapsedFlyout(trig);
    });

    sidebar.addEventListener('mouseleave', () => {
      if (!document.body.classList.contains('sidebar-collapsed')) return;
      hideSidebarCollapsedFlyout(false);
    });

    sidebar.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const item = e.target.closest('.nav-item[role="button"], .story-subnav-item[role="button"]');
      if (!item || !sidebar.contains(item) || e.target.closest('button')) return;
      e.preventDefault();
      item.click();
    });

    sidebar.addEventListener('click', (e) => {
      if (!document.body.classList.contains('sidebar-collapsed')) return;
      const trig = e.target.closest('.nav-item, .sidebar-upload-card');
      if (trig && !trig.getAttribute('data-flyout')) {
        hideSidebarCollapsedFlyout(true);
      }
    });
  }

  if (flyout) {
    flyout.addEventListener('mouseenter', () => {
      if (sidebarFlyoutHideTimer) {
        clearTimeout(sidebarFlyoutHideTimer);
        sidebarFlyoutHideTimer = null;
      }
    });
    flyout.addEventListener('mouseleave', () => {
      hideSidebarCollapsedFlyout(false);
    });
  }

  if (navScroll) {
    navScroll.addEventListener('scroll', () => hideSidebarCollapsedFlyout(true), { passive: true });
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hideSidebarCollapsedFlyout(true);
  });

  document.addEventListener('click', (e) => {
    if (!flyout || !flyout.classList.contains('is-open')) return;
    if (flyout.contains(e.target) || (sidebar && sidebar.contains(e.target))) return;
    hideSidebarCollapsedFlyout(true);
  });

  window.addEventListener('resize', () => {
    restoreDesktopSidebarCollapseState();
    hideSidebarCollapsedFlyout(true);
  }, { passive: true });
}

window.toggleDesktopSidebarCollapse = toggleDesktopSidebarCollapse;
window.toggleRepoSubNavCollapsed = toggleRepoSubNavCollapsed;
window.hideSidebarCollapsedFlyout = hideSidebarCollapsedFlyout;

// ================== CINEMA HEADER REPO DROPDOWN & NAV SYNC ==================
function renderCinemaRepoDropdown() {
  const panel = document.getElementById('cinemaRepoDropdownPanel');
  if (!panel) return;
  const keys = getContentRepoKeys();
  const itemsHtml = keys.map(key => {
    const m = repoMeta[key];
    if (!m) return '';
    const count = getRepoData(key).length;
    const unit = m.unit || (m.type === 'comic' ? 'truyện' : 'video');
    const isActive = (!showOnlyFav && !activeLiveChannelName && !liveFeedMode && currentRepo === key);
    return `
      <button type="button" class="cinema-drop-item ${isActive ? 'active' : ''}" data-repo="${escapeAttr(key)}" onclick="closeCinemaRepoDropdown(); switchRepo(this.dataset.repo)">
        <span class="cinema-drop-icon">${escapeHtml(m.icon || (m.type === 'comic' ? '📚' : '🎬'))}</span>
        <span class="cinema-drop-info">
          <span class="cinema-drop-name">${escapeHtml(m.name)}</span>
          <span class="cinema-drop-sub">${escapeHtml(m.sub || (m.type === 'comic' ? 'Kho truyện tranh' : 'Kho video YouTube'))}</span>
        </span>
        <span class="cinema-drop-count">${count.toLocaleString('vi-VN')} ${escapeHtml(unit)}</span>
      </button>
    `;
  }).join('');

  panel.innerHTML = `
    <div class="cinema-dropdown-head">
      <span>Các kho nội dung (${keys.length})</span>
      <span>Chọn kho để mở</span>
    </div>
    <div class="cinema-dropdown-grid">
      ${itemsHtml || '<div style="grid-column:1/-1; padding:12px; font-size:0.8rem; color:var(--ink-muted); text-align:center;">Chưa có kho nào.</div>'}
    </div>
    <div class="cinema-dropdown-foot">
      <button type="button" class="btn-action-hero highlight" style="flex:1; justify-content:center; padding:8px 14px; font-size:0.8rem;" onclick="closeCinemaRepoDropdown(); openRepoManagerModal()">
        <span>＋</span> Tạo Kho Mới
      </button>
      <button type="button" class="btn-action-hero" style="padding:8px 12px; font-size:0.8rem;" onclick="closeCinemaRepoDropdown(); openDeleteReposModal()" title="Quản lý &amp; xóa kho">
        <span>⚙️</span> Quản lý
      </button>
    </div>
  `;
}

function closeCinemaRepoDropdown() {
  const wrap = document.getElementById('cinemaReposDropdown');
  const btn = document.getElementById('cNav-repos');
  if (wrap) wrap.classList.remove('open');
  if (btn) btn.setAttribute('aria-expanded', 'false');
}

function toggleCinemaRepoDropdown(event) {
  if (event) event.stopPropagation();
  const wrap = document.getElementById('cinemaReposDropdown');
  const btn = document.getElementById('cNav-repos');
  if (!wrap) return;
  const opening = !wrap.classList.contains('open');
  if (opening) {
    renderCinemaRepoDropdown();
  }
  wrap.classList.toggle('open', opening);
  if (btn) btn.setAttribute('aria-expanded', String(opening));
}

function syncCinemaNavActive() {
  const isLive = Boolean(activeLiveChannelName || liveFeedMode);
  const isTrueHome = Boolean(!isLive && !showOnlyFav && currentRepo === 'home');
  const isStoryHub = Boolean(!isLive && !showOnlyFav && currentRepo === 'story_hub');
  const isRepoView = Boolean(!isLive && !showOnlyFav && currentRepo !== 'home' && currentRepo !== 'story_hub');

  document.body.classList.toggle('home-mode', isTrueHome);

  const navHome = document.getElementById('cNav-home');
  const navRepos = document.getElementById('cNav-repos');
  const navStories = document.getElementById('cNav-stories');
  const navFavs = document.getElementById('cNav-favs');
  if (navHome) navHome.classList.toggle('active', isTrueHome);
  if (navRepos) navRepos.classList.toggle('active', isRepoView);
  if (navStories) navStories.classList.toggle('active', isStoryHub);
  if (navFavs) navFavs.classList.toggle('active', Boolean(showOnlyFav));

  const accLabel = document.getElementById('topbarAccountLabel');
  if (accLabel) {
    const bridgeReady = Boolean(window.HyuYtBridge && window.HyuYtBridge.isConfigured());
    if (currentAuthUser) {
      const rawName = String(currentAuthUser.displayName || '').trim();
      const shortName = rawName ? rawName.split(/\s+/).slice(0, 2).join(' ').slice(0, 14) : '';
      accLabel.textContent = shortName || 'YouTube ✓';
    } else if (bridgeReady) {
      accLabel.textContent = 'YouTube ✓';
    } else {
      accLabel.textContent = 'YouTube';
    }
  }
}

document.addEventListener('click', (e) => {
  const wrap = document.getElementById('cinemaReposDropdown');
  if (wrap && wrap.classList.contains('open') && !wrap.contains(e.target)) {
    closeCinemaRepoDropdown();
  }
});

// ================== CINEMA HOME HERO CAROUSEL & SHELF CONTROLS ==================
window._cinemaHeroItems = [];
window._cinemaHeroIndex = 0;
window._cinemaHeroTimer = null;
window._cinemaHeroPaused = false;
window._cinemaPosterStories = [];

function clearCinemaHeroTimer() {
  if (window._cinemaHeroTimer) {
    clearInterval(window._cinemaHeroTimer);
    window._cinemaHeroTimer = null;
  }
}

function startCinemaHeroTimer() {
  clearCinemaHeroTimer();
  const prefersReduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (prefersReduced) return;
  if (!Array.isArray(window._cinemaHeroItems) || window._cinemaHeroItems.length <= 1) return;

  window._cinemaHeroTimer = setInterval(() => {
    if (window._cinemaHeroPaused || document.hidden) return;
    if (currentRepo !== 'home' || showOnlyFav || activeLiveChannelName || liveFeedMode) {
      clearCinemaHeroTimer();
      return;
    }
    if (!document.getElementById('cinemaHeroCarousel')) {
      clearCinemaHeroTimer();
      return;
    }
    const total = window._cinemaHeroItems.length;
    if (total <= 1) return;
    selectCinemaHeroSlide((window._cinemaHeroIndex + 1) % total, false);
  }, 7000);
}

function selectCinemaHeroSlide(idx, resetTimer = true) {
  const items = window._cinemaHeroItems || [];
  if (items.length === 0) return;
  const safeIdx = ((Number(idx) || 0) % items.length + items.length) % items.length;
  window._cinemaHeroIndex = safeIdx;

  const root = document.getElementById('cinemaHeroCarousel');
  if (root) {
    root.querySelectorAll('.cinema-hero-slide').forEach(el => {
      const isMatch = Number(el.dataset.slideIdx) === safeIdx;
      el.classList.toggle('is-active', isMatch);
      el.setAttribute('aria-hidden', String(!isMatch));
    });
    root.querySelectorAll('.cinema-hero-thumb').forEach(el => {
      const isMatch = Number(el.dataset.thumbIdx) === safeIdx;
      el.classList.toggle('is-active', isMatch);
      el.setAttribute('aria-pressed', String(isMatch));
    });
  }

  const activeSlide = items[safeIdx];
  if (activeSlide && activeSlide.backdropUrl && window.HyuFX && typeof window.HyuFX.setAmbientArtwork === 'function') {
    window.HyuFX.setAmbientArtwork(activeSlide.backdropUrl);
  }
  if (resetTimer) startCinemaHeroTimer();
}

function playCinemaHeroSlide(idx) {
  const items = window._cinemaHeroItems || [];
  const targetIdx = typeof idx === 'number' ? idx : window._cinemaHeroIndex;
  const slide = items[targetIdx];
  if (!slide) return;
  if (slide.kind === 'comic') {
    openComicById(slide.id);
    return;
  }
  if (slide.rawItem) {
    openVideoModal({ ...slide.rawItem, _repoKey: slide.repoKey }, slide.rank || (targetIdx + 1));
    if (slide.rawItem.vid_id && typeof toggleVideoPlayer === 'function') {
      toggleVideoPlayer(0);
    }
  } else if (slide.vid_id) {
    openStoryHubVideo(slide.vid_id, slide.repoKey);
  }
}

function openCinemaHeroDetail(idx) {
  const items = window._cinemaHeroItems || [];
  const targetIdx = typeof idx === 'number' ? idx : window._cinemaHeroIndex;
  const slide = items[targetIdx];
  if (!slide) return;
  if (slide.kind === 'comic') {
    openComicById(slide.id);
    return;
  }
  if (slide.rawItem) {
    openVideoModal({ ...slide.rawItem, _repoKey: slide.repoKey }, slide.rank || (targetIdx + 1));
  } else if (slide.vid_id) {
    openStoryHubVideo(slide.vid_id, slide.repoKey);
  }
}

function favCinemaHeroSlide(idx) {
  const items = window._cinemaHeroItems || [];
  const targetIdx = typeof idx === 'number' ? idx : window._cinemaHeroIndex;
  const slide = items[targetIdx];
  if (!slide) return;
  const keepIdx = targetIdx;
  if (slide.kind === 'comic') {
    toggleFavComic(null, slide.id, slide.repoKey);
  } else {
    toggleFavVideo(null, slide.vid_id, slide.repoKey);
  }
  if (currentRepo === 'home' && !showOnlyFav) {
    selectCinemaHeroSlide(keepIdx, false);
  }
}

function openHeroChannel(idx) {
  const items = window._cinemaHeroItems || [];
  const targetIdx = typeof idx === 'number' ? idx : window._cinemaHeroIndex;
  const slide = items[targetIdx];
  if (!slide) return;
  if (slide.kind === 'video' && slide.channel && typeof openFullChannelPageOnWeb === 'function') {
    openFullChannelPageOnWeb(slide.channel);
  } else if (slide.repoKey) {
    switchRepo(slide.repoKey);
  }
}

function openHeroStory(idx) {
  const items = window._cinemaHeroItems || [];
  const targetIdx = typeof idx === 'number' ? idx : window._cinemaHeroIndex;
  const slide = items[targetIdx];
  if (!slide) {
    openStoryHubForRepo('all');
    return;
  }
  if (slide.aiTitle) {
    openStoryHubWithSearch(slide.aiTitle);
  } else if (slide.kind === 'video' && slide.repoKey) {
    openStoryHubForRepo(slide.repoKey);
  } else {
    openStoryHubForRepo('all');
  }
}

function openStoryHubWithSearch(query) {
  const cleanQ = String(query || '').trim();
  storyHubRepoFilter = 'all';
  storyHubSearch = cleanQ;
  if (activeLiveChannelName || liveFeedMode) {
    resetChannelLiveViewState();
  }
  if (currentRepo !== 'story_hub' || showOnlyFav) {
    switchRepo('story_hub');
  }
  storyHubSearch = cleanQ;
  const topInp = document.getElementById('dcTopbarSearchInput');
  if (topInp) topInp.value = cleanQ;
  const hubInp = document.getElementById('storyHubSearchInput');
  if (hubInp) hubInp.value = cleanQ;
  renderStoryHubPage(true);
  updateDiscordTopbar();
}

function openCinemaStoryPoster(idx) {
  const entry = (window._cinemaPosterStories || [])[Number(idx)];
  if (!entry) return;
  if (entry.kind === 'comic') {
    openComicById(entry.id);
  } else if (entry.storyTitle) {
    openStoryHubWithSearch(entry.storyTitle);
  } else {
    openStoryHubForRepo('all');
  }
}

function scrollCinemaTrack(btnEl, dir) {
  const wrap = btnEl && btnEl.closest ? btnEl.closest('.cinema-track-wrap') : null;
  const track = wrap ? wrap.querySelector('.cinema-track') : null;
  if (!track) return;
  const step = Math.max(260, Math.round(track.clientWidth * 0.78));
  track.scrollBy({ left: (dir >= 0 ? 1 : -1) * step, behavior: 'smooth' });
}

function getSafeVideoThumbUrl(v, preferHigh = false) {
  if (!v) return '';
  const primary = preferHigh ? (v.thumb_high || v.thumb) : (v.thumb || v.thumb_high);
  const safePrimary = safeHttpUrl(primary, '');
  if (safePrimary) return safePrimary;
  const vid = String(v.vid_id || '').trim();
  if (/^[a-zA-Z0-9_-]{6,15}$/.test(vid)) {
    return `https://img.youtube.com/vi/${vid}/${preferHigh ? 'maxresdefault' : 'hqdefault'}.jpg`;
  }
  return '';
}

// ================== HOMEPAGE / CELESTIAL FROSTED CINEMA SANCTUARY ==================
function renderHomePage() {
  const displayArea = document.getElementById('contentDisplayArea');
  if (!displayArea) return;

  clearCinemaHeroTimer();
  const repoKeys = getContentRepoKeys();

  // 1. Aggregate stats & collect deduplicated cross-repo video pool
  let totalItems = 0;
  let totalSeconds = 0;
  let totalComics = 0;
  let totalVideos = 0;
  let totalAiScannedVids = 0;
  let totalAiVerifiedVids = 0;
  const repoCounts = {};
  const repoProgressStats = [];
  const dedupVideoMap = new Map();
  const comicPool = [];
  const videoRepoKeys = [];

  for (let key of repoKeys) {
    const m = repoMeta[key];
    if (!m) continue;
    const data = getRepoData(key);
    repoCounts[key] = data.length;
    totalItems += data.length;

    if (m.type === 'comic') {
      totalComics += data.length;
      data.forEach(c => {
        if (c && c.title) {
          comicPool.push({ ...c, _repoKey: key, _repoName: m.name, _repoIcon: m.icon || '📚' });
        }
      });
    } else {
      videoRepoKeys.push(key);
      totalVideos += data.length;
      let scannedInRepo = 0;
      let verifiedInRepo = 0;

      data.forEach(v => {
        if (!v) return;
        totalSeconds += (v.seconds || 0);
        const id = v.vid_id;
        if (id && window.HyuAiScanner) {
          if (window.HyuAiScanner.isVideoAlreadyScanned(id)) {
            scannedInRepo++;
            const ent = window.HyuAiScanner.getCachedResult ? window.HyuAiScanner.getCachedResult(id) : null;
            if (ent && ent.verified && ent.title) verifiedInRepo++;
          }
        }
        if (id) {
          const prev = dedupVideoMap.get(id);
          if (!prev || (v.seconds || 0) > (prev.seconds || 0)) {
            dedupVideoMap.set(id, {
              ...v,
              _repoKey: key,
              _repoName: m.name,
              _repoIcon: m.icon || '🎬',
              _repoAccent: m.accent || '#5B4CF0'
            });
          }
        }
      });

      totalAiScannedVids += scannedInRepo;
      totalAiVerifiedVids += verifiedInRepo;
      const pct = data.length > 0 ? Math.min(100, Math.round((scannedInRepo / data.length) * 100)) : 0;
      repoProgressStats.push({
        key,
        name: m.name,
        icon: m.icon || '🎬',
        accent: m.accent || '#5B4CF0',
        count: data.length,
        scanned: scannedInRepo,
        pct
      });
    }
  }

  const totalHours = Math.round(totalSeconds / 3600);
  const totalHoursFormatted = totalHours.toLocaleString('vi-VN');
  const allVideos = Array.from(dedupVideoMap.values()).sort((a, b) => (b.seconds || 0) - (a.seconds || 0));

  // Helper to fetch AI verified story entry for any video
  const getAiEntry = (vidId) => {
    if (!vidId || !window.HyuAiScanner || typeof window.HyuAiScanner.getCachedResult !== 'function') return null;
    const ent = window.HyuAiScanner.getCachedResult(vidId);
    return (ent && ent.verified && ent.title) ? ent : null;
  };

  // 2. Build Hero Carousel slides (top 6 videos with valid thumbs; fallback to comic covers)
  const heroSlides = [];
  for (let i = 0; i < allVideos.length && heroSlides.length < 6; i++) {
    const v = allVideos[i];
    const backdropUrl = getSafeVideoThumbUrl(v, true);
    const thumbUrl = getSafeVideoThumbUrl(v, false) || backdropUrl;
    if (!backdropUrl) continue;
    const aiEnt = getAiEntry(v.vid_id);
    const genreList = [];
    if (v.genre) genreList.push(v.genre);
    if (v._repoName && !genreList.includes(v._repoName)) genreList.push(v._repoName);
    if (aiEnt && aiEnt.aniList && aiEnt.aniList.statusLabel) genreList.push(aiEnt.aniList.statusLabel);
    if ((v.seconds || 0) >= 30 * 3600) genreList.push('Siêu Dài 30H+');
    const cleanDesc = String(v.desc || '').replace(/\s+/g, ' ').trim();
    heroSlides.push({
      kind: 'video',
      rank: i + 1,
      vid_id: v.vid_id,
      repoKey: v._repoKey,
      repoName: v._repoName,
      title: v.title || 'Siêu phẩm nổi bật',
      backdropUrl,
      thumbUrl,
      durationOrChap: v.duration || '00:00',
      channelOrAuthor: v.channel || 'Kênh YouTube',
      channel: v.channel || '',
      aiTitle: aiEnt ? aiEnt.title : '',
      genres: genreList.slice(0, 4),
      desc: cleanDesc ? cleanDesc.slice(0, 190) + (cleanDesc.length > 190 ? '…' : '') : `Tác phẩm review nổi bật thuộc ${v._repoName} do kênh ${v.channel || 'YouTube'} thực hiện. Bấm phát để thưởng thức ngay chế độ Cinema Mode.`,
      rawItem: v
    });
  }

  if (heroSlides.length === 0) {
    for (let i = 0; i < comicPool.length && heroSlides.length < 6; i++) {
      const c = comicPool[i];
      const coverUrl = safeHttpUrl(c.cover, '');
      if (!coverUrl) continue;
      heroSlides.push({
        kind: 'comic',
        rank: i + 1,
        id: c.id,
        repoKey: c._repoKey,
        repoName: c._repoName,
        title: c.title || 'Truyện tranh nổi bật',
        backdropUrl: coverUrl,
        thumbUrl: coverUrl,
        durationOrChap: `${(c.chapters || 0).toLocaleString('vi-VN')} chap`,
        channelOrAuthor: c.author || 'Truyện Tranh',
        channel: '',
        aiTitle: '',
        genres: Array.isArray(c.genres) ? c.genres.slice(0, 4) : ['Manhua'],
        desc: String(c.desc || 'Tác phẩm truyện tranh tuyển chọn trong Hyu Multiverse.').slice(0, 190),
        rawItem: c
      });
    }
  }

  window._cinemaHeroItems = heroSlides;
  const activeIdx = (window._cinemaHeroIndex >= 0 && window._cinemaHeroIndex < heroSlides.length) ? window._cinemaHeroIndex : 0;
  window._cinemaHeroIndex = activeIdx;

  const heroCloudHorizonHtml = `
    <div class="sc-cloud-horizon" aria-hidden="true">
      <svg class="sc-cloud-horizon-svg" viewBox="0 0 1440 120" preserveAspectRatio="none" fill="none">
        <path d="M0 90 C95 54, 185 60, 268 82 C332 42, 438 36, 520 72 C602 30, 725 26, 812 68 C895 38, 1010 40, 1094 76 C1176 46, 1295 44, 1385 78 L1440 88 L1440 120 L0 120 Z" fill="var(--sc-cloud-back)"/>
        <path d="M0 102 C115 68, 224 74, 316 94 C412 56, 540 52, 636 88 C738 50, 868 52, 962 90 C1060 60, 1188 58, 1296 92 C1356 78, 1404 80, 1440 92 L1440 120 L0 120 Z" fill="var(--sc-cloud-mid)"/>
        <path d="M0 112 C160 94, 320 98, 480 110 C640 96, 820 94, 980 108 C1140 96, 1300 98, 1440 110 L1440 120 L0 120 Z" fill="var(--sc-cloud-front)" opacity="0.88"/>
      </svg>
    </div>
    <svg class="cotton-cat-corner sc-hero-cat" style="top:auto; bottom:14px; right:26px;" width="40" height="29" viewBox="0 0 44 32" fill="none" aria-hidden="true">
      <path d="M8 26c-3.5 0-6-2.3-6-5.5 0-2.8 2-5 4.8-5.4.9-4.1 4.4-7.1 8.8-7.1 2.7 0 5 1.1 6.7 3 1.1-.5 2.3-.7 3.6-.7 4.5 0 8.1 3.3 8.6 7.6 2.3.7 3.9 2.6 3.9 5 0 2.9-2.3 5.1-5.3 5.1H8z" fill="var(--cotton-cloud-shade, #C9E2FF)" opacity="0.55"/>
      <path d="M15 22c0-3.6 3-6.5 6.8-6.5s6.8 2.9 6.8 6.5v4H15v-4z" fill="var(--cotton-cloud-fill, #F5FAFF)" stroke="var(--accent-primary, #5EA8FF)" stroke-width="1.2"/>
      <path d="M16 17l1.4-4 3 2.5M27.6 17l-1.4-4-3 2.5" stroke="var(--accent-primary, #5EA8FF)" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="19.6" cy="21" r="1.2" fill="#163366"/><circle cx="24" cy="21" r="1.2" fill="#163366"/>
      <path class="cotton-sparkle" d="M36 5l1 2.3 2.3 1-2.3 1-1 2.3-1-2.3-2.3-1 2.3-1 1-2.3z" fill="var(--accent-primary, #7CC4FF)"/>
    </svg>
  `;

  const heroSectionHtml = heroSlides.length > 0 ? `
    <section class="cinema-hero" id="cinemaHeroCarousel" data-sc-act="hero-depth" data-sc-label="Mở màn" onmouseenter="window._cinemaHeroPaused=true" onmouseleave="window._cinemaHeroPaused=false">
      ${heroSlides.map((slide, i) => {
        const isAct = i === activeIdx;
        const isFav = slide.kind === 'comic'
          ? isItemFavorited(slide.id, slide.repoKey)
          : isItemFavorited(slide.vid_id, slide.repoKey);
        return `
          <article class="cinema-hero-slide${isAct ? ' is-active' : ''}" data-slide-idx="${i}" aria-hidden="${!isAct}">
            <div class="cinema-hero-bg">
              <img src="${escapeAttr(slide.backdropUrl)}" alt="${escapeAttr(slide.title)}" loading="${i === 0 ? 'eager' : 'lazy'}">
            </div>
            <div class="cinema-hero-inner">
              <div class="cinema-hero-copy">
                <div class="cinema-hero-eyebrow">
                  <strong>TOP ${i + 1}</strong>
                  <span>|</span>
                  <span>Nổi bật • ${escapeHtml(slide.repoName)}</span>
                </div>
                <h1 class="cinema-hero-title">${escapeHtml(slide.title)}</h1>
                <div class="cinema-hero-pills">
                  <span class="ch-pill ch-pill-emerald">⏱ ${escapeHtml(slide.durationOrChap)}</span>
                  <span class="ch-pill ch-pill-amber">📺 ${escapeHtml(slide.channelOrAuthor)}</span>
                  ${slide.aiTitle ? `<span class="ch-pill ch-pill-violet">✨ ${escapeHtml(slide.aiTitle)}</span>` : ''}
                </div>
                ${slide.genres.length > 0 ? `
                  <div class="cinema-hero-genres">
                    ${slide.genres.map(g => `<span class="cinema-hero-genre">${escapeHtml(g)}</span>`).join('')}
                  </div>
                ` : ''}
                <p class="cinema-hero-desc">${escapeHtml(slide.desc)}</p>
                <div class="cinema-hero-actions">
                  <button type="button" class="cinema-hero-play" onclick="playCinemaHeroSlide(${i})" title="Xem ngay" aria-label="Phát ngay ${escapeAttr(slide.title)}">
                    <svg viewBox="0 0 24 24"><path d="M8 5.14v14l11-7-11-7z"/></svg>
                  </button>
                  <div class="cinema-hero-capsule">
                    <button type="button" class="cinema-cap-btn${isFav ? ' is-fav' : ''}" onclick="favCinemaHeroSlide(${i})" title="${isFav ? 'Bỏ khỏi Tủ Sách' : 'Lưu vào Tủ Sách'}" aria-label="Yêu thích">${isFav ? '❤️' : '🤍'}</button>
                    <button type="button" class="cinema-cap-btn" onclick="openHeroChannel(${i})" title="Mở kênh ${escapeAttr(slide.channelOrAuthor)}" aria-label="Mở kênh">📺</button>
                    <button type="button" class="cinema-cap-btn" onclick="openHeroStory(${i})" title="Mở Kho Truyện liên quan" aria-label="Kho Truyện">📖</button>
                    <button type="button" class="cinema-cap-btn" onclick="openCinemaHeroDetail(${i})" title="Xem mô tả &amp; bình luận chi tiết" aria-label="Thông tin chi tiết">ℹ️</button>
                  </div>
                </div>
              </div>
            </div>
          </article>
        `;
      }).join('')}
      <div class="cinema-hero-inner" style="pointer-events:none; z-index:4;">
        <div class="cinema-hero-thumbs" style="pointer-events:auto;" role="tablist" aria-label="Chọn siêu phẩm nổi bật">
          ${heroSlides.map((slide, i) => `
            <button type="button" class="cinema-hero-thumb${i === activeIdx ? ' is-active' : ''}" data-thumb-idx="${i}" onclick="selectCinemaHeroSlide(${i})" title="${escapeAttr(slide.title)}" aria-label="Top ${i + 1}: ${escapeAttr(slide.title)}" aria-pressed="${i === activeIdx}">
              <img src="${escapeAttr(slide.thumbUrl)}" alt="" loading="eager" decoding="async">
              <span>${i + 1}</span>
            </button>
          `).join('')}
        </div>
      </div>
      ${heroCloudHorizonHtml}
    </section>
  ` : `
    <section class="cinema-hero is-empty" id="cinemaHeroCarousel" data-sc-act="hero-depth" data-sc-label="Mở màn">
      <div class="cinema-hero-slide is-active" data-slide-idx="0" aria-hidden="false">
        <div class="cinema-hero-bg"></div>
        <div class="cinema-hero-inner">
          <div class="cinema-hero-copy">
            <div class="cinema-hero-eyebrow"><strong>HYU</strong><span>|</span><span>Cotton Cloud Cinema</span></div>
            <h1 class="cinema-hero-title">Hyu Multiverse — Rạp Chiếu Cá Nhân</h1>
            <p class="cinema-hero-desc">Đang nạp dữ liệu kho giải trí của bạn hoặc kết nối YouTube để tự động đồng bộ toàn bộ danh sách phát &amp; truyện tranh.</p>
            <div class="cinema-hero-actions">
              <button type="button" class="cinema-cta-btn" onclick="openYouTubeHub()">🔄 Đồng bộ YouTube ngay</button>
              <button type="button" class="cinema-pill-btn" onclick="openRepoManagerModal()">＋ Tạo kho đầu tiên</button>
            </div>
          </div>
        </div>
      </div>
      ${heroCloudHorizonHtml}
    </section>
  `;

  // 3. Build Story Hub catalog (for Kho Truyện AI count + AI-verified AniList cover posters)
  let storyCatalog = [];
  if (window.HyuAiScanner && typeof window.HyuAiScanner.buildAggregatedStoryCatalog === 'function' && typeof getAllVideoEntriesForStoryHub === 'function') {
    try {
      storyCatalog = window.HyuAiScanner.buildAggregatedStoryCatalog(getAllVideoEntriesForStoryHub(), ytVideoDetailCache) || [];
    } catch (e) {
      storyCatalog = [];
    }
  }

  // 4. Section 2: Topics / Dimension Gateways (overlaps hero cleanly)
  const topicCardsHtml = repoKeys.map((key, idx) => {
    const m = repoMeta[key];
    if (!m) return '';
    const count = repoCounts[key] || 0;
    const unit = m.unit || (m.type === 'comic' ? 'truyện' : 'video');
    return `
      <div class="cinema-topic-card tone-${idx % 8}" data-repo="${escapeAttr(key)}" onclick="switchRepo(this.dataset.repo)">
        <div class="cinema-topic-tools">
          <button type="button" class="cinema-topic-tool-btn" title="Cài đặt kho" aria-label="Cài đặt kho" data-repo="${escapeAttr(key)}" onclick="event.stopPropagation(); openRepoManagerModal(this.dataset.repo)">⚙️</button>
          <button type="button" class="cinema-topic-tool-btn is-danger" title="Xóa kho" aria-label="Xóa kho" data-repo="${escapeAttr(key)}" onclick="event.stopPropagation(); confirmDeleteRepo(this.dataset.repo)">🗑️</button>
        </div>
        <div class="cinema-topic-icon">${escapeHtml(m.icon || (m.type === 'comic' ? '📚' : '🎬'))}</div>
        <div class="cinema-topic-name">${escapeHtml(m.name)}</div>
        <div class="cinema-topic-sub">${count.toLocaleString('vi-VN')} ${escapeHtml(unit)} ›</div>
      </div>
    `;
  }).join('');

  const topicsSectionHtml = `
    <section class="cinema-topics" id="portalGatewaysSection" data-sc-act="reveal" data-sc-label="Kho nội dung">
      <div class="cinema-topics-head">
        <h2>Kho nội dung của bạn</h2>
        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
          <button type="button" class="cinema-more-btn" onclick="openRepoManagerModal()">＋ Thêm kho</button>
          <button type="button" class="cinema-more-btn" style="color:var(--accent-danger);" onclick="openDeleteReposModal()">🗑️ Xóa kho</button>
          <button type="button" class="cinema-more-btn" style="color:var(--accent-primary);" onclick="openYouTubeHub()">🔄 Đồng bộ YT</button>
        </div>
      </div>
      <div class="cinema-topics-grid">
        ${topicCardsHtml}
        <div class="cinema-topic-card tone-${repoKeys.length % 8}" onclick="openStoryHubForRepo('all')">
          <div class="cinema-topic-icon">📖</div>
          <div class="cinema-topic-name">Kho Truyện AI</div>
          <div class="cinema-topic-sub">${storyCatalog.length.toLocaleString('vi-VN')} bộ truyện ›</div>
        </div>
        <div class="cinema-topic-card is-more" onclick="openRepoManagerModal()">
          <div class="cinema-topic-icon">＋</div>
          <div class="cinema-topic-name">Tạo Kho Mới</div>
          <div class="cinema-topic-sub">Khám phá ›</div>
        </div>
      </div>
    </section>
  `;

  // 5. Section 3: Top 10 Slanted Streaming Showcase
  const firstVideoRepoKey = videoRepoKeys.find(k => (repoCounts[k] || 0) > 0) || videoRepoKeys[0] || 'home';
  const top10Videos = allVideos.slice(0, 10);
  const top10SectionHtml = top10Videos.length > 0 ? `
    <section class="cinema-shelf cinema-shelf--top" data-sc-act="pan" data-sc-pan-dir="-1" data-sc-label="Top 10">
      <div class="cinema-shelf-head">
        <div class="cinema-shelf-title-wrap">
          <h2>Top 10 Siêu Phẩm Nổi Bật Nhất</h2>
          <p>Tuyển chọn thời lượng đồ sộ nhất toàn hệ thống</p>
        </div>
        <button type="button" class="cinema-more-btn" data-repo="${escapeAttr(firstVideoRepoKey)}" onclick="switchRepo(this.dataset.repo)">Xem toàn bộ ›</button>
      </div>
      <div class="cinema-track-wrap">
        <button type="button" class="cinema-track-nav prev" onclick="scrollCinemaTrack(this, -1)" aria-label="Cuộn trái">‹</button>
        <div class="cinema-track is-top">
          ${top10Videos.map((v, idx) => {
            const thumbUrl = getSafeVideoThumbUrl(v, false);
            const aiEnt = getAiEntry(v.vid_id);
            const tagLabel = aiEnt ? aiEnt.title.slice(0, 18) : v._repoName.slice(0, 16);
            const isEven = (idx + 1) % 2 === 0;
            return `
              <article class="cinema-top-card${isEven ? ' is-even' : ''}" data-vid="${escapeAttr(v.vid_id)}" data-repo="${escapeAttr(v._repoKey)}" onclick="openStoryHubVideo(this.dataset.vid, this.dataset.repo)">
                <div class="cinema-top-frame">
                  <div class="cinema-top-art">
                    <img src="${escapeAttr(thumbUrl)}" alt="${escapeAttr(v.title)}" loading="lazy">
                    <div class="cinema-corner-badge">
                      <b class="is-dur">⏱ ${escapeHtml(v.duration || '00:00')}</b>
                      <b class="${aiEnt ? 'is-violet' : 'is-emerald'}">${escapeHtml(tagLabel)}</b>
                    </div>
                  </div>
                </div>
                <div class="cinema-top-copy">
                  <div class="cinema-top-rank">${idx + 1}</div>
                  <div class="cinema-top-info">
                    <h3>${escapeHtml(v.title)}</h3>
                    <div class="cinema-top-meta">${escapeHtml(v.channel || 'Kênh mới')}</div>
                  </div>
                </div>
              </article>
            `;
          }).join('')}
        </div>
        <button type="button" class="cinema-track-nav next" onclick="scrollCinemaTrack(this, 1)" aria-label="Cuộn phải">›</button>
      </div>
    </section>
  ` : '';

  // Helper to render clean borderless landscape media card
  const renderLandscapeMediaCard = (v, rankBadgeText = '') => {
    const thumbUrl = getSafeVideoThumbUrl(v, false);
    const aiEnt = getAiEntry(v.vid_id);
    const pillText = rankBadgeText || `${v._repoIcon} ${v._repoName}`;
    return `
      <article class="cinema-media-card" data-vid="${escapeAttr(v.vid_id)}" data-repo="${escapeAttr(v._repoKey)}" onclick="openStoryHubVideo(this.dataset.vid, this.dataset.repo)">
        <div class="cinema-media-art">
          <img src="${escapeAttr(thumbUrl)}" alt="${escapeAttr(v.title)}" loading="lazy">
          <span class="cinema-top-pill">${escapeHtml(pillText)}</span>
          <div class="cinema-media-play" aria-hidden="true">
            <span class="cinema-media-play-orb">
              <svg width="18" height="18" fill="currentColor" viewBox="0 0 24 24"><path d="M8 5.14v14l11-7-11-7z"/></svg>
            </span>
          </div>
          <div class="cinema-corner-badge">
            <b class="is-dur">⏱ ${escapeHtml(v.duration || '00:00')}</b>
            ${aiEnt ? '<b class="is-violet">AI ✓</b>' : ''}
          </div>
        </div>
        <div class="cinema-media-info">
          <h3 class="cinema-media-title">${escapeHtml(v.title)}</h3>
          <div class="cinema-media-sub">${escapeHtml(v.genre || v.channel || 'Review')} • ${escapeHtml(v.duration || '')}</div>
        </div>
      </article>
    `;
  };

  // 6. Section 4: Mới Cập Nhật & Cày Xuyên Đêm (12-16 diverse videos across repos)
  const bingePool = [];
  const bingeSeen = new Set();
  const top10Ids = new Set(top10Videos.slice(0, 6).map(v => v.vid_id));
  let round = 0;
  while (bingePool.length < 16 && round < 20) {
    let addedInRound = false;
    for (const rKey of videoRepoKeys) {
      const list = getRepoData(rKey);
      const m = repoMeta[rKey];
      const v = list[round];
      if (v && v.vid_id && !bingeSeen.has(v.vid_id) && !top10Ids.has(v.vid_id)) {
        bingeSeen.add(v.vid_id);
        bingePool.push({ ...v, _repoKey: rKey, _repoName: m.name, _repoIcon: m.icon || '🎬' });
        addedInRound = true;
        if (bingePool.length >= 16) break;
      }
    }
    if (!addedInRound) break;
    round++;
  }
  if (bingePool.length < 12) {
    for (const v of allVideos) {
      if (bingePool.length >= 16) break;
      if (!bingeSeen.has(v.vid_id)) {
        bingeSeen.add(v.vid_id);
        bingePool.push(v);
      }
    }
  }

  const bingeSectionHtml = bingePool.length > 0 ? `
    <section class="cinema-shelf cinema-shelf--poster" data-sc-act="reveal" data-sc-label="Mới cập nhật">
      <div class="cinema-shelf-head">
        <div class="cinema-shelf-title-wrap">
          <h2>Mới Cập Nhật &amp; Cày Xuyên Đêm</h2>
          <p>Phối trộn tuyển chọn từ tất cả các kho video của bạn</p>
        </div>
        <button type="button" class="cinema-more-btn" data-repo="${escapeAttr(firstVideoRepoKey)}" onclick="switchRepo(this.dataset.repo)">Xem toàn bộ ›</button>
      </div>
      <div class="cinema-track-wrap">
        <button type="button" class="cinema-track-nav prev" onclick="scrollCinemaTrack(this, -1)" aria-label="Cuộn trái">‹</button>
        <div class="cinema-track">
          ${bingePool.map(v => renderLandscapeMediaCard(v)).join('')}
        </div>
        <button type="button" class="cinema-track-nav next" onclick="scrollCinemaTrack(this, 1)" aria-label="Cuộn phải">›</button>
      </div>
    </section>
  ` : '';

  // 7. Section 5: Tủ Truyện Tranh & Truyện AI Xác Thực (2:3 Portrait Poster Shelf, up to 14)
  const posterEntries = [];
  const posterTitleSeen = new Set();

  for (const c of comicPool) {
    if (posterEntries.length >= 10) break;
    const coverUrl = safeHttpUrl(c.cover, '');
    if (!coverUrl) continue;
    const norm = String(c.title || '').trim().toLowerCase();
    if (!norm || posterTitleSeen.has(norm)) continue;
    posterTitleSeen.add(norm);
    posterEntries.push({
      kind: 'comic',
      id: c.id,
      title: c.title,
      coverUrl,
      pill: '📚 Truyện Tranh',
      pillClass: '',
      badge: `${(c.chapters || 0).toLocaleString('vi-VN')} chap`,
      badgeClass: 'is-emerald',
      sub: `${c.status || 'Đang ra'} • ⭐ ${c.rating || 9.8}`
    });
  }

  for (const st of storyCatalog) {
    if (posterEntries.length >= 14) break;
    const alCover = st && st.aniList ? safeHttpUrl(st.aniList.coverUrl, '') : '';
    if (!alCover) continue;
    const norm = String(st.title || '').trim().toLowerCase();
    if (!norm || posterTitleSeen.has(norm)) continue;
    posterTitleSeen.add(norm);
    const vidCnt = Array.isArray(st.videos) ? st.videos.length : (st.videoCount || 1);
    posterEntries.push({
      kind: 'ai_story',
      storyTitle: st.title,
      title: st.title,
      coverUrl: alCover,
      pill: '✨ AI Xác Thực',
      pillClass: ' is-violet',
      badge: `${vidCnt} video`,
      badgeClass: 'is-violet',
      sub: (st.aniList && st.aniList.statusLabel) ? st.aniList.statusLabel : 'Kho Truyện AI'
    });
  }

  if (posterEntries.length < 14) {
    for (const c of comicPool) {
      if (posterEntries.length >= 14) break;
      const coverUrl = safeHttpUrl(c.cover, '');
      if (!coverUrl) continue;
      const norm = String(c.title || '').trim().toLowerCase();
      if (!norm || posterTitleSeen.has(norm)) continue;
      posterTitleSeen.add(norm);
      posterEntries.push({
        kind: 'comic',
        id: c.id,
        title: c.title,
        coverUrl,
        pill: '📚 Truyện Tranh',
        pillClass: '',
        badge: `${(c.chapters || 0).toLocaleString('vi-VN')} chap`,
        badgeClass: 'is-emerald',
        sub: `${c.status || 'Đang ra'} • ⭐ ${c.rating || 9.8}`
      });
    }
  }
  window._cinemaPosterStories = posterEntries;

  const firstComicRepoKey = repoKeys.find(k => repoMeta[k] && repoMeta[k].type === 'comic') || '';
  const comicsSectionHtml = posterEntries.length > 0 ? `
    <section class="cinema-shelf cinema-shelf--comics" data-sc-act="pan" data-sc-pan-dir="1" data-sc-label="Truyện tranh">
      <div class="cinema-shelf-head">
        <div class="cinema-shelf-title-wrap">
          <h2>Tủ Truyện Tranh &amp; Truyện AI Xác Thực</h2>
          <p>Bìa dọc AniList &amp; bộ truyện gốc trong kho cá nhân</p>
        </div>
        <button type="button" class="cinema-more-btn" data-repo="${escapeAttr(firstComicRepoKey)}" onclick="this.dataset.repo ? switchRepo(this.dataset.repo) : openStoryHubForRepo('all')">Xem toàn bộ ›</button>
      </div>
      <div class="cinema-track-wrap">
        <button type="button" class="cinema-track-nav prev" onclick="scrollCinemaTrack(this, -1)" aria-label="Cuộn trái">‹</button>
        <div class="cinema-track is-poster">
          ${posterEntries.map((item, idx) => `
            <article class="cinema-media-card is-poster" onclick="openCinemaStoryPoster(${idx})">
              <div class="cinema-media-art">
                <img src="${escapeAttr(item.coverUrl)}" alt="${escapeAttr(item.title)}" loading="lazy">
                <span class="cinema-top-pill${item.pillClass}">${escapeHtml(item.pill)}</span>
                <div class="cinema-corner-badge">
                  <b class="${item.badgeClass}">${escapeHtml(item.badge)}</b>
                </div>
              </div>
              <div class="cinema-media-info">
                <h3 class="cinema-media-title">${escapeHtml(item.title)}</h3>
                <div class="cinema-media-sub">${escapeHtml(item.sub)}</div>
              </div>
            </article>
          `).join('')}
        </div>
        <button type="button" class="cinema-track-nav next" onclick="scrollCinemaTrack(this, 1)" aria-label="Cuộn phải">›</button>
      </div>
    </section>
  ` : '';

  // 8. Section 6: Up to 2 Per-Repo Highlight Shelves (user's top 2 largest video repos)
  const topVideoRepos = videoRepoKeys
    .filter(k => (repoCounts[k] || 0) > 0)
    .sort((a, b) => (repoCounts[b] || 0) - (repoCounts[a] || 0))
    .slice(0, 2);

  const perRepoShelvesHtml = topVideoRepos.map((rKey, rIdx) => {
    const m = repoMeta[rKey];
    const items = getRepoData(rKey).slice(0, 12).map(v => ({
      ...v,
      _repoKey: rKey,
      _repoName: m.name,
      _repoIcon: m.icon || '🎬'
    }));
    if (items.length === 0) return '';
    const scAttrs = rIdx % 2 === 0
      ? `data-sc-act="reveal" data-sc-label="${escapeAttr(m.name)}"`
      : `data-sc-act="pan" data-sc-pan-dir="-1" data-sc-label="${escapeAttr(m.name)}"`;
    return `
      <section class="cinema-shelf cinema-shelf--repo" ${scAttrs}>
        <div class="cinema-shelf-head">
          <div class="cinema-shelf-title-wrap">
            <h2>${escapeHtml(m.icon || '🎬')} ${escapeHtml(m.name)}</h2>
            <p>${(repoCounts[rKey] || 0).toLocaleString('vi-VN')} ${escapeHtml(m.unit || 'video')} • ${escapeHtml(m.sub || 'Kho lưu trữ riêng')}</p>
          </div>
          <button type="button" class="cinema-more-btn" data-repo="${escapeAttr(rKey)}" onclick="switchRepo(this.dataset.repo)">Xem toàn bộ ›</button>
        </div>
        <div class="cinema-track-wrap">
          <button type="button" class="cinema-track-nav prev" onclick="scrollCinemaTrack(this, -1)" aria-label="Cuộn trái">‹</button>
          <div class="cinema-track">
            ${items.map((v, i) => renderLandscapeMediaCard(v, `#${i + 1}`)).join('')}
          </div>
          <button type="button" class="cinema-track-nav next" onclick="scrollCinemaTrack(this, 1)" aria-label="Cuộn phải">›</button>
        </div>
      </section>
    `;
  }).join('');

  // 9. Section 7: Compact Frosted-Glass Zenith Studio Summary (preserves #zenithDashboardCard & #zenithAiPctValue!)
  const overallAiPct = totalVideos > 0 ? Math.min(100, Math.round((totalAiScannedVids / totalVideos) * 100)) : 0;
  const ringCircumference = 2 * Math.PI * 46;
  const ringOffset = (ringCircumference * (1 - overallAiPct / 100)).toFixed(2);
  const topProgressRows = repoProgressStats
    .slice()
    .sort((a, b) => b.count - a.count)
    .slice(0, 4)
    .map(r => `
      <button type="button" class="zenith-bar-row" data-repo="${escapeAttr(r.key)}" onclick="openStoryHubForRepo(this.dataset.repo)" title="Mở Kho Truyện riêng của ${escapeAttr(r.name)}">
        <div class="zenith-bar-top">
          <span class="zenith-bar-name">${escapeHtml(r.icon)} ${escapeHtml(r.name)}</span>
          <span class="zenith-bar-pct">${r.pct}%</span>
        </div>
        <div class="zenith-bar-track">
          <div class="zenith-bar-fill" style="width:${r.pct}%; background:${escapeAttr(r.accent)};"></div>
        </div>
      </button>
    `).join('');

  const zenithDashboardHtml = `
    <section class="zenith-dash-card" id="zenithDashboardCard" data-sc-act="reveal" data-sc-label="Thống kê">
      <div class="zenith-dash-left">
        <div class="zenith-ring-wrap" onclick="openAiScannerModal()" title="Bấm để mở AI Quét Tên Truyện">
          <svg class="zenith-ring-svg" viewBox="0 0 112 112" aria-hidden="true">
            <defs>
              <linearGradient id="zenithRingGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stop-color="#5B4CF0"/>
                <stop offset="55%" stop-color="#A855F7"/>
                <stop offset="100%" stop-color="#EC4899"/>
              </linearGradient>
            </defs>
            <circle class="zenith-ring-bg" cx="56" cy="56" r="46"></circle>
            <circle class="zenith-ring-fg" cx="56" cy="56" r="46" stroke="url(#zenithRingGrad)" stroke-dasharray="${ringCircumference.toFixed(2)}" stroke-dashoffset="${ringOffset}"></circle>
          </svg>
          <div class="zenith-ring-center">
            <strong id="zenithAiPctValue">${overallAiPct}%</strong>
            <span>AI QUÉT</span>
          </div>
        </div>
        <div class="zenith-ring-meta">
          <div class="zenith-kicker">ZENITH STUDIO SUMMARY</div>
          <h3>${totalItems.toLocaleString('vi-VN')} tác phẩm • +${totalHoursFormatted}h • ${repoKeys.length} kho</h3>
          <p>AI đã quét <strong>${totalAiScannedVids.toLocaleString('vi-VN')}/${totalVideos.toLocaleString('vi-VN')}</strong> video (<strong>${totalAiVerifiedVids.toLocaleString('vi-VN')}</strong> xác thực) • <strong>${getTotalFavoritesCount()}</strong> yêu thích</p>
          <div class="zenith-quick-dock">
            <button type="button" class="zenith-qa-btn" onclick="openYouTubeHub()" title="Đồng Bộ YouTube">
              <span class="zenith-qa-circle">📺</span>
              <span>YouTube</span>
            </button>
            <button type="button" class="zenith-qa-btn" onclick="openAiScannerModal()" title="AI Quét Tên Truyện">
              <span class="zenith-qa-circle">🤖</span>
              <span>Quét AI</span>
            </button>
            <button type="button" class="zenith-qa-btn" onclick="openStoryHubForRepo('all')" title="Mở Kho Tổng Hợp Truyện">
              <span class="zenith-qa-circle">📖</span>
              <span>Kho Truyện</span>
            </button>
            <button type="button" class="zenith-qa-btn" onclick="openPwaInstallModal()" title="Cài đặt App / Tải APK">
              <span class="zenith-qa-circle">📲</span>
              <span>Cài App</span>
            </button>
          </div>
        </div>
      </div>
      <div class="zenith-dash-right">
        <div class="zenith-kicker" style="margin-bottom:8px;">TIẾN ĐỘ NHẬN DIỆN THEO KHO VIDEO</div>
        <div class="zenith-bars-list">
          ${topProgressRows || '<div style="font-size:0.8rem; color:var(--dc-text-muted);">Chưa có kho video nào.</div>'}
        </div>
      </div>
    </section>
  `;

  displayArea.innerHTML = `
    <div class="home-portal-container">
      <!-- Hidden SVG Clip Paths for Slanted Top 10 Posters (never display:none!) -->
      <svg class="cinema-clip-defs" width="0" height="0" style="position:absolute; width:0; height:0; overflow:hidden; pointer-events:none;" aria-hidden="true">
        <defs>
          <clipPath id="hyu-top-odd" clipPathUnits="objectBoundingBox">
            <path d="M 0,0.12 Q 0,0.06 0.06,0.052 L 0.94,0.004 Q 1,0 1,0.06 L 1,0.94 Q 1,1 0.94,1 L 0.06,1 Q 0,1 0,0.94 Z"></path>
          </clipPath>
          <clipPath id="hyu-top-even" clipPathUnits="objectBoundingBox">
            <path d="M 0,0.06 Q 0,0 0.06,0.004 L 0.94,0.052 Q 1,0.06 1,0.12 L 1,0.94 Q 1,1 0.94,1 L 0.06,1 Q 0,1 0,0.94 Z"></path>
          </clipPath>
        </defs>
      </svg>

      ${heroSectionHtml}
      ${topicsSectionHtml}
      ${top10SectionHtml}
      ${bingeSectionHtml}
      ${comicsSectionHtml}
      ${perRepoShelvesHtml}
      ${zenithDashboardHtml}
    </div>
  `;

  startCinemaHeroTimer();

  if (window.HyuFX) {
    window.HyuFX.observeNewCards(displayArea);
    if (heroSlides[activeIdx] && heroSlides[activeIdx].backdropUrl) {
      window.HyuFX.setAmbientArtwork(heroSlides[activeIdx].backdropUrl);
    }
  }
  if (window.HyuScrollCraft && typeof window.HyuScrollCraft.refresh === 'function') {
    window.HyuScrollCraft.refresh();
  }
  updateDiscordTopbar();
}

// ================== DISCORD v2 SHELL SYNC (GUILD RAIL & TOPBAR) ==================
function handleTopbarSearch(val) {
  if (currentRepo === 'story_hub' && !showOnlyFav) {
    storyHubSearch = val || '';
    const inp = document.getElementById('storyHubSearchInput');
    if (inp && inp.value !== storyHubSearch) inp.value = storyHubSearch;
    renderStoryHubPage(true);
    return;
  }
  handleSearch(false, val);
}

function handleTopbarSearchKeydown(e) {
  if (e && e.key === 'Enter') {
    e.preventDefault();
    openLongSearchFromTopbar();
  }
}

function openLongSearchFromTopbar() {
  const inp = document.getElementById('dcTopbarSearchInput');
  const q = inp ? String(inp.value || '').trim() : '';
  if (window.HyuLongSearch && typeof window.HyuLongSearch.open === 'function') {
    window.HyuLongSearch.open(q, 'youtube');
  }
}

function syncGuildRailActive() {
  document.querySelectorAll('.dc-guild-rail .dc-guild-item').forEach(el => {
    if (el.id !== 'guild-fx') el.classList.remove('active');
  });

  if (liveFeedMode) {
    const el = document.getElementById('guild-live');
    if (el) el.classList.add('active');
  } else if (showOnlyFav) {
    const el = document.getElementById('guild-favs');
    if (el) el.classList.add('active');
  } else if (currentRepo === 'home') {
    const el = document.getElementById('guild-home');
    if (el) el.classList.add('active');
  } else if (currentRepo === 'story_hub') {
    const el = document.getElementById('guild-stories');
    if (el) el.classList.add('active');
  } else {
    const meta = repoMeta[currentRepo];
    const targetId = (meta && meta.type === 'comic') ? 'guild-comics' : 'guild-videos';
    const el = document.getElementById(targetId);
    if (el) el.classList.add('active');
  }

  const railEl = document.getElementById('channelRail');
  const railOpen = Boolean(railEl && (railEl.classList.contains('drawer-open') || railEl.classList.contains('mobile-open')));
  const railBtn = document.getElementById('btnTopbarMemberRail');
  if (railBtn) railBtn.classList.toggle('active', railOpen);
  syncMobileAppChrome();
}

function getActiveLiveChannelsCount() {
  const liveChannelNames = new Set();
  try {
    if (typeof channelDirCache === 'object' && channelDirCache) {
      for (const chName of Object.keys(channelDirCache)) {
        if (channelDirCache[chName] && channelDirCache[chName].isLive) {
          liveChannelNames.add(chName);
        }
      }
    }
  } catch (e) {}
  try {
    if (typeof liveFeedItemsMap !== 'undefined' && liveFeedItemsMap && typeof liveFeedItemsMap.forEach === 'function') {
      liveFeedItemsMap.forEach((item) => {
        if (item && item.isLiveNow) {
          const chKey = item.channel || '';
          const cached = (typeof channelDirCache === 'object' && channelDirCache && chKey) ? channelDirCache[chKey] : null;
          if (!cached || cached.isLive !== false) {
            liveChannelNames.add(chKey || item.vid_id);
          }
        }
      });
    }
  } catch (e) {}
  return liveChannelNames.size;
}

function syncLiveChannelBadges(explicitCount = null) {
  const computed = getActiveLiveChannelsCount();
  const liveCount = (typeof explicitCount === 'number' && Number.isFinite(explicitCount))
    ? Math.max(0, explicitCount, computed)
    : computed;

  const liveBadgeEl = document.getElementById('guildLiveCountBadge');
  if (liveBadgeEl) {
    liveBadgeEl.textContent = liveCount > 99 ? '99+' : String(liveCount);
    liveBadgeEl.style.display = liveCount > 0 ? 'flex' : 'none';
  }

  const guildLiveItem = document.getElementById('guild-live');
  if (guildLiveItem) {
    guildLiveItem.classList.toggle('has-live', liveCount > 0);
  }

  const railPulse = document.getElementById('channelRailLivePulse');
  if (railPulse) {
    railPulse.classList.toggle('is-live', liveCount > 0);
  }

  const liveDot = document.getElementById('mTabChannelsLiveDot');
  if (liveDot) {
    liveDot.style.display = liveCount > 0 ? 'block' : 'none';
  }
  return liveCount;
}
window.syncLiveChannelBadges = syncLiveChannelBadges;

function syncMobileAppChrome() {
  const mTitle = document.getElementById('mobileTopbarTitle');
  const mBack = document.getElementById('btnMobileBack');
  const railEl = document.getElementById('channelRail');
  const railDrawerOpen = !!(railEl && railEl.classList.contains('mobile-open'));

  const isHomeScreen = !activeLiveChannelName && !liveFeedMode && !showOnlyFav && currentRepo === 'home';
  if (mBack) {
    mBack.classList.toggle('is-hidden', isHomeScreen);
    mBack.style.display = isHomeScreen ? 'none' : 'inline-flex';
  }
  if (mTitle) {
    if (isHomeScreen) {
      mTitle.textContent = 'HYU MULTIVERSE';
    } else if (activeLiveChannelName) {
      mTitle.textContent = activeLiveChannelName;
    } else if (liveFeedMode) {
      mTitle.textContent = 'Live Feed Kênh';
    } else if (showOnlyFav) {
      mTitle.textContent = 'Tủ Sách Yêu Thích';
    } else if (currentRepo === 'story_hub') {
      const scopedMeta = (storyHubRepoFilter && storyHubRepoFilter !== 'all' && repoMeta[storyHubRepoFilter]) ? repoMeta[storyHubRepoFilter] : null;
      mTitle.textContent = scopedMeta ? `Truyện • ${scopedMeta.name}` : 'Kho Tổng Hợp Truyện';
    } else {
      const meta = repoMeta[currentRepo] || {};
      mTitle.textContent = meta.name || currentRepo;
    }
  }

  document.querySelectorAll('#mobileBottomBar .mobile-bottom-tab').forEach(el => el.classList.remove('active'));
  let activeMTabId = 'mTab-home';
  if (railDrawerOpen || activeLiveChannelName || liveFeedMode) {
    activeMTabId = 'mTab-channels';
  } else if (showOnlyFav) {
    activeMTabId = 'mTab-favorites';
  } else if (currentRepo === 'story_hub') {
    activeMTabId = 'mTab-story_hub';
  } else if (currentRepo !== 'home') {
    activeMTabId = 'mTab-videos';
  }
  const activeTabEl = document.getElementById(activeMTabId);
  if (activeTabEl) activeTabEl.classList.add('active');

  syncLiveChannelBadges();
  updateMagicBottomDock(false);
}

// ================== ANIMATED MAGIC CURVED-NOTCH BOTTOM DOCK ENGINE ==================
let magicDockCurCx = null;
let magicDockRafId = null;
let magicDockResizeObserver = null;
let magicDockOrientationTimer = null;

function isMagicDockReducedMotion() {
  try {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return true;
  } catch (e) {}
  return document.documentElement.classList.contains('hyu-reduced-motion') ||
    (document.body && document.body.classList.contains('hyu-reduced-motion'));
}

function renderMagicDockGeometry(cx) {
  const bar = document.getElementById('mobileBottomBar');
  const svg = document.getElementById('magicDockSvg');
  const pathEl = document.getElementById('magicDockPath');
  const orb = document.getElementById('magicDockOrb');
  if (!bar || !svg || !pathEl || !orb) return;
  const W = bar.clientWidth;
  const H = bar.clientHeight || 62;
  if (!Number.isFinite(W) || W <= 0 || !Number.isFinite(H) || H <= 0 || !Number.isFinite(cx)) return;

  const safeCx = W > 48 ? Math.max(24, Math.min(W - 24, cx)) : (W / 2);
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const R = Math.min(20, H / 2, W / 4);
  const NW = Math.min(32, Math.max(12, W / 7.5));
  const D = Math.min(30, Math.max(10, H - 6));
  const xL = Math.max(10, safeCx - NW);
  const xR = Math.min(W - 10, safeCx + NW);
  const rTL = Math.min(R, Math.max(8, xL));
  const rTR = Math.min(R, Math.max(8, W - xR));
  const cOffA = Math.min(21, NW * 0.62);
  const cOffB = Math.min(23, NW * 0.68);

  const d = [
    `M ${rTL.toFixed(1)},0`,
    `L ${xL.toFixed(1)},0`,
    `C ${(safeCx - cOffA).toFixed(1)},0 ${(safeCx - cOffB).toFixed(1)},${D.toFixed(1)} ${safeCx.toFixed(1)},${D.toFixed(1)}`,
    `C ${(safeCx + cOffB).toFixed(1)},${D.toFixed(1)} ${(safeCx + cOffA).toFixed(1)},0 ${xR.toFixed(1)},0`,
    `L ${(W - rTR).toFixed(1)},0`,
    `A ${rTR.toFixed(1)},${rTR.toFixed(1)} 0 0 1 ${W.toFixed(1)},${rTR.toFixed(1)}`,
    `L ${W.toFixed(1)},${(H - R).toFixed(1)}`,
    `A ${R.toFixed(1)},${R.toFixed(1)} 0 0 1 ${(W - R).toFixed(1)},${H.toFixed(1)}`,
    `L ${R.toFixed(1)},${H.toFixed(1)}`,
    `A ${R.toFixed(1)},${R.toFixed(1)} 0 0 1 0,${(H - R).toFixed(1)}`,
    `L 0,${rTL.toFixed(1)}`,
    `A ${rTL.toFixed(1)},${rTL.toFixed(1)} 0 0 1 ${rTL.toFixed(1)},0`,
    'Z'
  ].join(' ');

  pathEl.setAttribute('d', d);
  orb.style.transform = `translate3d(${(safeCx - 24).toFixed(1)}px, -19px, 0)`;
  orb.style.opacity = '1';
}

function updateMagicBottomDock(instant = false) {
  const bar = document.getElementById('mobileBottomBar');
  if (!bar) return;
  const barRect = bar.getBoundingClientRect();
  const W = bar.clientWidth || barRect.width;
  const H = bar.clientHeight || barRect.height;
  if (!Number.isFinite(W) || W <= 0 || !Number.isFinite(H) || H <= 0) {
    if (magicDockRafId) {
      cancelAnimationFrame(magicDockRafId);
      magicDockRafId = null;
    }
    magicDockCurCx = null;
    return;
  }

  const activeTab = bar.querySelector('.mobile-bottom-tab.active') || bar.querySelector('.mobile-bottom-tab');
  if (!activeTab) return;

  const tabRect = activeTab.getBoundingClientRect();
  let targetCx = (tabRect.width > 0 && Number.isFinite(tabRect.left) && Number.isFinite(barRect.left))
    ? (tabRect.left - barRect.left + tabRect.width / 2)
    : (W / 10);
  if (!Number.isFinite(targetCx)) return;
  targetCx = W > 48 ? Math.max(24, Math.min(W - 24, targetCx)) : (W / 2);

  if (magicDockRafId) {
    cancelAnimationFrame(magicDockRafId);
    magicDockRafId = null;
  }

  if (instant || isMagicDockReducedMotion() || magicDockCurCx === null || !Number.isFinite(magicDockCurCx) || Math.abs(targetCx - magicDockCurCx) < 0.5) {
    magicDockCurCx = targetCx;
    renderMagicDockGeometry(targetCx);
    return;
  }

  const startCx = magicDockCurCx;
  const delta = targetCx - startCx;
  const duration = 310;
  const t0 = performance.now();

  const step = (now) => {
    const liveBar = document.getElementById('mobileBottomBar');
    if (!liveBar || liveBar.clientWidth <= 0) {
      magicDockRafId = null;
      magicDockCurCx = null;
      return;
    }
    const p = Math.min(1, (now - t0) / duration);
    // Soft spring overshoot (easeOutBack)
    const c1 = 1.18;
    const c3 = c1 + 1;
    const eased = p >= 1 ? 1 : (1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2));
    magicDockCurCx = startCx + delta * eased;
    renderMagicDockGeometry(magicDockCurCx);
    if (p < 1) {
      magicDockRafId = requestAnimationFrame(step);
    } else {
      magicDockCurCx = targetCx;
      magicDockRafId = null;
    }
  };
  magicDockRafId = requestAnimationFrame(step);
}

function initMagicDockObservers() {
  const bar = document.getElementById('mobileBottomBar');
  if (bar && typeof ResizeObserver === 'function' && !magicDockResizeObserver) {
    try {
      magicDockResizeObserver = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const w = entry.contentRect ? entry.contentRect.width : bar.clientWidth;
          if (w > 0) {
            updateMagicBottomDock(true);
          } else {
            if (magicDockRafId) {
              cancelAnimationFrame(magicDockRafId);
              magicDockRafId = null;
            }
            magicDockCurCx = null;
          }
        }
      });
      magicDockResizeObserver.observe(bar);
    } catch (e) {}
  }
}

window.addEventListener('resize', () => {
  updateMagicBottomDock(true);
}, { passive: true });

window.addEventListener('orientationchange', () => {
  requestAnimationFrame(() => updateMagicBottomDock(true));
  if (magicDockOrientationTimer) clearTimeout(magicDockOrientationTimer);
  magicDockOrientationTimer = setTimeout(() => {
    magicDockOrientationTimer = null;
    updateMagicBottomDock(true);
  }, 140);
}, { passive: true });

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initMagicDockObservers, { once: true });
} else {
  initMagicDockObservers();
}

// Pure-CSS Kinetic Loader Helper (inspired by mPooja-15/css-loader-pm)
function hyuLoaderHtml(variant = '', label = '') {
  let chosen = variant;
  if (!chosen) {
    try {
      const fxPrefs = window.HyuFX ? window.HyuFX.getPrefs() : null;
      chosen = (fxPrefs && fxPrefs.loaderStyle) || 'arc';
    } catch (e) { chosen = 'arc'; }
  }
  const map = {
    arc: 'hyu-loader-arc',
    orbit: 'hyu-loader-orbit',
    dual: 'hyu-loader-dual',
    bounce: 'hyu-loader-bounce'
  };
  const cls = map[chosen] || 'hyu-loader-arc';
  return `<span class="hyu-loader-wrap"><span class="${cls}" aria-hidden="true"></span>${label ? `<span class="hyu-loader-text">${escapeHtml(label)}</span>` : ''}</span>`;
}
window.hyuLoaderHtml = hyuLoaderHtml;
window.updateMagicBottomDock = updateMagicBottomDock;

function updateDiscordTopbar() {
  const titleEl = document.getElementById('dcTopbarTitle');
  const topicEl = document.getElementById('dcTopbarTopic');
  const searchInp = document.getElementById('dcTopbarSearchInput');
  if (!titleEl || !topicEl) return;

  if (activeLiveChannelName) {
    titleEl.textContent = `Kênh • ${activeLiveChannelName}`;
    topicEl.textContent = 'Đang xem trực tiếp toàn bộ video của kênh ngay trên web';
  } else if (liveFeedMode) {
    titleEl.textContent = 'Live Feed Tất Cả Kênh';
    topicEl.textContent = 'Luồng phát trực tiếp & video mới nhất từ danh sách kênh đã lưu';
  } else if (showOnlyFav) {
    const scopeName = (favRepoScope && favRepoScope !== 'all' && repoMeta[favRepoScope])
      ? repoMeta[favRepoScope].name
      : 'Tất cả kho';
    titleEl.textContent = `Tủ Sách Yêu Thích`;
    topicEl.textContent = `Đang xem mục yêu thích • ${scopeName}`;
  } else if (currentRepo === 'home') {
    titleEl.textContent = 'Đại Sảnh Trang Chủ';
    topicEl.textContent = 'Cổng điều hướng vũ trụ giải trí & quản lý kho nội dung';
  } else if (currentRepo === 'story_hub') {
    const scopedMeta = (storyHubRepoFilter && storyHubRepoFilter !== 'all' && repoMeta[storyHubRepoFilter]) ? repoMeta[storyHubRepoFilter] : null;
    if (scopedMeta) {
      titleEl.textContent = `Kho Truyện • ${scopedMeta.name}`;
      topicEl.textContent = `Kho truyện tách riêng từ "${scopedMeta.name}" — chỉ hiển thị bộ truyện và video thuộc riêng kho này`;
    } else {
      titleEl.textContent = 'Kho Tổng Hợp Truyện';
      topicEl.textContent = 'Tự động gom nhóm các video cùng tên truyện đã xác thực bởi AI & AniList';
    }
  } else {
    const meta = repoMeta[currentRepo] || {};
    titleEl.textContent = meta.name || currentRepo;
    topicEl.textContent = meta.desc || meta.sub || 'Kho lưu trữ cá nhân';
  }

  const activeSearchVal = currentRepo === 'story_hub' ? storyHubSearch : currentSearch;
  if (searchInp && searchInp.value !== activeSearchVal) {
    searchInp.value = activeSearchVal || '';
  }
  if (typeof syncCinemaNavActive === 'function') syncCinemaNavActive();
  syncGuildRailActive();
}

let lastVisitedVideoRepoKey = '';
try { lastVisitedVideoRepoKey = localStorage.getItem('hyu_last_video_repo') || ''; } catch (e) {}

function getSafeFallbackRepoKey(preferredType = null) {
  const keys = getContentRepoKeys();
  if (preferredType) {
    const match = keys.find(k => repoMeta[k] && repoMeta[k].type === preferredType);
    if (match) return match;
  }
  if (keys.length > 0 && repoMeta[keys[0]]) return keys[0];
  return 'home';
}

function getSafeRepoMeta(repoKey) {
  if (repoKey && repoKey !== 'home' && repoKey !== 'story_hub' && repoMeta[repoKey]) {
    return repoMeta[repoKey];
  }
  const fallbackKey = getSafeFallbackRepoKey('video');
  if (fallbackKey && repoMeta[fallbackKey]) return repoMeta[fallbackKey];
  return { name: 'Kho Video', type: 'video', icon: '🎬', desc: '' };
}

function openMobileRepoPicker(highlightType = 'video') {
  const ov = document.getElementById('mobileRepoPickerOverlay');
  const body = document.getElementById('mobileRepoPickerBody');
  if (!ov || !body) return;
  closeMobileSidebar();
  if (typeof closeChannelRailDrawer === 'function') closeChannelRailDrawer();

  const keys = getContentRepoKeys();
  const videoKeys = keys.filter(k => repoMeta[k] && repoMeta[k].type === 'video');
  const comicKeys = keys.filter(k => repoMeta[k] && repoMeta[k].type === 'comic');

  const renderRow = (k) => {
    const m = repoMeta[k];
    const cnt = getRepoData(k).length;
    const isCur = !showOnlyFav && currentRepo === k;
    return `
      <button type="button" class="mobile-picker-row ${isCur ? 'active' : ''}" onclick="closeMobileRepoPicker(); switchRepo('${escapeAttr(k)}')">
        <span class="mobile-picker-icon">${escapeHtml(m.icon || (m.type === 'comic' ? '📚' : '🎬'))}</span>
        <span class="mobile-picker-info">
          <span class="mobile-picker-name">${escapeHtml(m.name)}</span>
          <span class="mobile-picker-sub">${m.type === 'comic' ? 'Kho truyện tranh' : (m.youtubePlaylistId ? '📺 Đồng bộ YouTube' : 'Kho video')}</span>
        </span>
        <span class="mobile-picker-count">${cnt.toLocaleString('vi-VN')}</span>
      </button>
    `;
  };

  body.innerHTML = `
    <div style="font-family:var(--font-display); font-size:1.12rem; font-weight:800; color:var(--ink-primary); margin-bottom:4px; padding-right:28px;">
      📂 Chọn Nhanh Kho Nội Dung
    </div>
    <div style="font-size:0.78rem; color:var(--dc-text-muted); margin-bottom:12px;">
      Chạm vào kho muốn mở (bấm lại nút Kho Video bất kỳ lúc nào để đổi kho nhanh).
    </div>
    ${videoKeys.length ? `
      <div class="mobile-picker-sec-label">🎬 Kho Video YouTube (${videoKeys.length})</div>
      <div class="mobile-picker-list">${videoKeys.map(renderRow).join('')}</div>
    ` : ''}
    ${comicKeys.length ? `
      <div class="mobile-picker-sec-label" style="margin-top:12px;">📚 Kho Truyện Tranh (${comicKeys.length})</div>
      <div class="mobile-picker-list">${comicKeys.map(renderRow).join('')}</div>
    ` : ''}
    <div style="display:flex; gap:8px; margin-top:14px;">
      <button type="button" class="btn-action-hero highlight" style="flex:1; justify-content:center;" onclick="closeMobileRepoPicker(); openRepoManagerModal();">
        ➕ Thêm Kho Mới
      </button>
      <button type="button" class="btn-action-hero" style="justify-content:center;" onclick="closeMobileRepoPicker(); openStoryHubForRepo('all');">
        📖 Kho Truyện AI
      </button>
    </div>
  `;
  ov.classList.add('active');
  document.body.style.overflow = 'hidden';
}

function closeMobileRepoPicker(event) {
  if (event && event.target !== event.currentTarget) return;
  const ov = document.getElementById('mobileRepoPickerOverlay');
  if (ov) ov.classList.remove('active');
  if (!document.querySelector('.modal-overlay.active')) {
    document.body.style.overflow = '';
  }
}

function switchGuildShortcut(mode) {
  const sbWasOpen = document.getElementById('mainSidebar')?.classList.contains('mobile-open');
  const railWasOpen = document.getElementById('channelRail')?.classList.contains('mobile-open');
  closeMobileSidebar();
  if (typeof closeChannelRailDrawer === 'function') closeChannelRailDrawer();

  if (mode === 'home') {
    switchRepo('home');
    return;
  }
  if (mode === 'live') {
    openAllChannelsLiveFeed();
    return;
  }
  if (mode === 'favs') {
    if (activeLiveChannelName || liveFeedMode) {
      resetChannelLiveViewState();
    }
    if (!showOnlyFav) {
      toggleOnlyFavorites();
    } else {
      updateDiscordTopbar();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    return;
  }
  if (mode === 'comics') {
    const comicKey = getSafeFallbackRepoKey('comic');
    switchRepo(comicKey);
    return;
  }
  if (mode === 'videos') {
    const curMeta = repoMeta[currentRepo];
    const alreadyInVideoRepo = Boolean(curMeta && curMeta.type === 'video' && !showOnlyFav && !liveFeedMode && !activeLiveChannelName);
    if (alreadyInVideoRepo) {
      if (sbWasOpen || railWasOpen) {
        updateDiscordTopbar();
        return;
      }
      if (window.innerWidth <= 900) {
        openMobileRepoPicker('video');
      } else {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
      return;
    }
    const preferredVid = (lastVisitedVideoRepoKey && repoMeta[lastVisitedVideoRepoKey] && repoMeta[lastVisitedVideoRepoKey].type === 'video')
      ? lastVisitedVideoRepoKey
      : getSafeFallbackRepoKey('video');
    switchRepo(preferredVid);
  }
}

// Switch repository
function switchRepo(repoKey) {
  if (repoKey === 'manhua_review' && !repoMeta['manhua_review']) {
    repoKey = getSafeFallbackRepoKey('video');
  }
  if (repoKey !== 'story_hub' && !repoMeta[repoKey]) repoKey = 'home';
  if (repoMeta[repoKey] && repoMeta[repoKey].type === 'video') {
    lastVisitedVideoRepoKey = repoKey;
    try { localStorage.setItem('hyu_last_video_repo', repoKey); } catch (e) {}
  }
  if (window.__storyHubRenderObserver) { window.__storyHubRenderObserver.disconnect(); window.__storyHubRenderObserver = null; }
  if (window.__groupedStoryObserver) { window.__groupedStoryObserver.disconnect(); window.__groupedStoryObserver = null; }
  if (repoKey !== 'home' && typeof clearCinemaHeroTimer === 'function') clearCinemaHeroTimer();
  if (typeof closeCinemaRepoDropdown === 'function') closeCinemaRepoDropdown();
  currentRepo = repoKey;
  localStorage.setItem('hyu_active_repo', repoKey);
  document.body.classList.toggle('home-mode', currentRepo === 'home');

  // Update sidebar active classes
  document.querySelectorAll('.sidebar .nav-item').forEach(el => el.classList.remove('active'));
  document.querySelectorAll('.story-subnav-item').forEach(el => el.classList.remove('active'));
  if (repoKey === 'story_hub') {
    if (typeof syncStoryHubSidebarActive === 'function') syncStoryHubSidebarActive();
    else {
      const activeNav = document.getElementById('nav-story_hub');
      if (activeNav) activeNav.classList.add('active');
    }
  } else {
    const activeNav = document.getElementById('nav-' + repoKey);
    if (activeNav) activeNav.classList.add('active');
  }

  // Update Mobile Bottom Bar active classes
  document.querySelectorAll('.mobile-bottom-tab').forEach(el => el.classList.remove('active'));
  const activeMTab = document.getElementById('mTab-' + repoKey);
  if (activeMTab) activeMTab.classList.add('active');

  // Update Hero Titles & Linked Playlist Pill
  const meta = repoKey === 'story_hub'
    ? { name: 'Kho Tổng Hợp Truyện', desc: 'Tự động gom nhóm toàn bộ video có cùng tên truyện đã xác thực', type: 'story_hub' }
    : (repoMeta[repoKey] || repoMeta['home']);
  const titleEl = document.getElementById('repoTitleDisplay');
  if (titleEl) {
    titleEl.innerText = meta.name;
    titleEl.title = meta.name;
  }
  const descEl = document.getElementById('repoDescDisplay');
  if (descEl) {
    descEl.innerText = meta.desc || '';
    descEl.title = meta.desc || '';
  }

  const linkedBar = document.getElementById('repoLinkedPlaylistBar');
  const ytQuickBtn = document.getElementById('heroYtQuickSyncBtn');
  const repoStoryBtn = document.getElementById('heroRepoStoryHubBtn');
  const aiScanBtn = document.getElementById('heroAiScanBtn');
  if (meta.type === 'video') {
    if (ytQuickBtn) ytQuickBtn.style.display = 'inline-flex';
    if (repoStoryBtn) repoStoryBtn.style.display = 'inline-flex';
    if (aiScanBtn) aiScanBtn.style.display = 'inline-flex';
    if (linkedBar) {
      if (meta.youtubePlaylistId) {
        linkedBar.style.display = 'flex';
        linkedBar.innerHTML = buildLinkedPlaylistBarHtml(repoKey, meta);
      } else {
        linkedBar.style.display = 'none';
        linkedBar.innerHTML = '';
      }
    }
  } else {
    if (ytQuickBtn) ytQuickBtn.style.display = 'none';
    if (repoStoryBtn) repoStoryBtn.style.display = 'none';
    if (aiScanBtn) aiScanBtn.style.display = 'none';
    if (linkedBar) {
      linkedBar.style.display = 'none';
      linkedBar.innerHTML = '';
    }
  }

  // Reset filters
  currentSearch = '';
  if (document.getElementById('searchInput')) document.getElementById('searchInput').value = '';
  if (document.getElementById('dcTopbarSearchInput')) document.getElementById('dcTopbarSearchInput').value = '';
  if (document.getElementById('clearSearchBtn')) document.getElementById('clearSearchBtn').style.display = 'none';
  currentPrimaryFilter = 'all';
  currentCategory = 'all';
  currentSort = 'default';
  showOnlyFav = false;
  showOnlyUnsyncedYt = false;
  aiScanFilterMode = 'all';
  favRepoScope = (repoKey && repoKey !== 'home' && repoKey !== 'story_hub') ? repoKey : 'all';
  bulkDeleteMode = false;
  selectedDeleteIds.clear();
  const delModeBtn = document.getElementById('btnToggleDeleteMode');
  if (delModeBtn) delModeBtn.classList.remove('active');
  const bulkBar = document.getElementById('bulkDeleteBarContainer');
  if (bulkBar) { bulkBar.style.display = 'none'; bulkBar.innerHTML = ''; }
  if (typeof resetChannelLiveViewState === 'function') resetChannelLiveViewState();

  const heroBanner = document.querySelector('.repo-hero-banner');
  const statsContainer = document.getElementById('statsBarContainer');
  const controlHub = document.querySelector('.control-hub');
  const statusLine = document.querySelector('.status-line');
  const favContainer = document.getElementById('favCategoriesBarContainer');

  if (repoKey === 'home' || repoKey === 'story_hub') {
    if (heroBanner) heroBanner.style.display = 'none';
    if (statsContainer) statsContainer.style.display = 'none';
    if (controlHub) controlHub.style.display = 'none';
    if (statusLine) statusLine.style.display = 'none';
    if (favContainer) favContainer.style.display = 'none';
    const unsyncedBar = document.getElementById('ytUnsyncedBarContainer');
    if (unsyncedBar) { unsyncedBar.style.display = 'none'; unsyncedBar.innerHTML = ''; }
    if (repoKey === 'story_hub') renderStoryHubPage();
    else renderHomePage();
  } else {
    if (heroBanner) heroBanner.style.display = 'flex';
    if (statsContainer) statsContainer.style.display = 'flex';
    if (controlHub) controlHub.style.display = 'flex';
    if (statusLine) statusLine.style.display = 'flex';
    setupRepoControls();
    renderCurrentRepo();
  }

  // Close mobile drawers if open
  closeMobileSidebar();
  if (typeof closeChannelRailDrawer === 'function') closeChannelRailDrawer();
  if (typeof renderChannelRail === 'function') {
    renderChannelRail();
    scheduleChannelRailHydration(false);
  }
  updateDiscordTopbar();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// Setup controls specifically for Video or Comic repos
function setupRepoControls() {
  const meta = repoMeta[currentRepo];
  if (!meta) return;
  const data = getRepoData(currentRepo);
  const sel1 = document.getElementById('primaryFilterSelect');
  const selSort = document.getElementById('sortSelect');
  const tagGroup = document.getElementById('genreTagGroup');
  const statsContainer = document.getElementById('statsBarContainer');

  // Clear
  sel1.innerHTML = '';
  selSort.innerHTML = '';
  tagGroup.innerHTML = '';
  statsContainer.innerHTML = '';

  const groupedBtn = document.getElementById('btnGroupedView');
  if (meta.type === 'video') {
    if (groupedBtn) groupedBtn.style.display = 'inline-flex';
    // Stat chips
    statsContainer.innerHTML = `
      <div class="stat-chip highlight">Tổng video: <strong>${data.length}</strong></div>
      <div class="stat-chip">Dài nhất: <strong>${data[0] ? data[0].duration : '00:00'}</strong></div>
      <div class="stat-chip">Trên 30h: <strong>${data.filter(v => v.seconds >= 30*3600).length}</strong></div>
      <div class="stat-chip">Yêu thích: <strong>${getRepoFavoritesCount(currentRepo)}</strong></div>
    `;

    // Channels dropdown (single O(N) DOM write — avoids O(N^2) innerHTML += re-parsing!)
    const chMap = {};
    for (let i = 0; i < data.length; i++) {
      const ch = data[i].channel || 'Kênh mới';
      chMap[ch] = (chMap[ch] || 0) + 1;
    }
    const chEntries = Object.entries(chMap).sort((a, b) => b[1] - a[1]);
    const chOpts = [`<option value="all">📺 Tất cả ${chEntries.length} kênh (${data.length} video)</option>`];
    for (let i = 0; i < chEntries.length; i++) {
      const [ch, count] = chEntries[i];
      chOpts.push(`<option value="${escapeAttr(ch)}">${escapeHtml(ch)} (${count})</option>`);
    }
    sel1.innerHTML = chOpts.join('');

    // Sort select
    selSort.innerHTML = `
      <option value="time-desc">⏳ Dài nhất ➔ Ngắn</option>
      <option value="time-asc">⚡ Ngắn nhất ➔ Dài</option>
      <option value="name-asc">🔤 Tên A ➔ Z</option>
    `;

    const repoFavCount = getRepoFavoritesCount(currentRepo);
    const linkedPid = meta.youtubePlaylistId ? extractPlaylistId(meta.youtubePlaylistId) : '';
    const unsyncedCount = (linkedPid && linkedPid !== 'WL') ? getUnsyncedCountForRepo(currentRepo) : 0;
    const unsyncedChipHtml = (linkedPid && linkedPid !== 'WL')
      ? `<button class="filter-chip unsynced-yt-chip ${unsyncedCount > 0 ? 'has-items' : ''} ${showOnlyUnsyncedYt ? 'active' : ''}" id="ytUnsyncedFilterBtn" onclick="toggleUnsyncedYtFilter(this)" title="Lọc các video đã lưu trong kho web nhưng chưa có trên Playlist YouTube">⚠️ Chưa lên YT (${unsyncedCount})</button>`
      : '';
    const aiSum = window.HyuAiScanner ? window.HyuAiScanner.getRepoScanSummary(data) : { scanned: 0, unscanned: data.length };
    const aiChipsHtml = `
      <button class="filter-chip ai-filter-chip ${aiScanFilterMode === 'unscanned' ? 'active' : ''}" id="aiUnscannedFilterBtn" onclick="toggleAiScanFilter('unscanned')" title="Ẩn toàn bộ video đã quét bằng AI — chỉ hiện video chưa quét">🤖 Chưa quét AI (${aiSum.unscanned})</button>
      <button class="filter-chip ai-filter-chip ${aiScanFilterMode === 'scanned' ? 'active' : ''}" id="aiScannedFilterBtn" onclick="toggleAiScanFilter('scanned')" title="Chỉ hiện các video đã được AI quét & đánh dấu">✅ Đã quét AI (${aiSum.scanned})</button>
    `;
    // Category chips
    tagGroup.innerHTML = `
      <button class="filter-chip active" onclick="setCategory('all', this)">Tất cả thể loại</button>
      <button class="filter-chip" onclick="setCategory('nguthu', this)">🐾 Ngự Thú</button>
      <button class="filter-chip" onclick="setCategory('over50', this)">🔥 Trên 50 Giờ</button>
      <button class="filter-chip" onclick="setCategory('30to50', this)">⚡ 30h - 50h</button>
      <button class="filter-chip" onclick="setCategory('tutien', this)">⚔️ Tu Tiên / Võ Hiệp</button>
      <button class="filter-chip" onclick="setCategory('matthe', this)">🧟 Mạt Thế</button>
      <button class="filter-chip" onclick="setCategory('satthu', this)">🎯 Sát Thủ</button>
      <button class="filter-chip fav-chip ${showOnlyFav ? 'active' : ''}" id="favFilterBtn" onclick="toggleFavFilter(this)">❤️ Yêu thích (${repoFavCount})</button>
      ${unsyncedChipHtml}
      ${aiChipsHtml}
    `;
  } else {
    if (groupedBtn) groupedBtn.style.display = 'none';
    if (currentView === 'grouped') {
      currentView = 'grid';
      document.getElementById('btnGridView')?.classList.add('active');
      document.getElementById('btnListView')?.classList.remove('active');
      groupedBtn?.classList.remove('active');
    }
    // COMIC CATALOG REPO
    const repoFavCount = getRepoFavoritesCount(currentRepo);
    statsContainer.innerHTML = `
      <div class="stat-chip highlight" style="border-color:rgba(16,185,129,0.3);">Tổng truyện: <strong>${data.length} bộ</strong></div>
      <div class="stat-chip">Đang ra: <strong>${data.filter(c => c.status === 'Đang tiến hành').length}</strong></div>
      <div class="stat-chip">Hoàn thành: <strong>${data.filter(c => c.status === 'Đã hoàn thành').length}</strong></div>
      <div class="stat-chip">Yêu thích: <strong>${repoFavCount} bộ</strong></div>
    `;

    // Status filter dropdown
    sel1.innerHTML = `
      <option value="all">📚 Tất cả tình trạng (${data.length} truyện)</option>
      <option value="ongoing">🟢 Đang tiến hành</option>
      <option value="completed">🏁 Đã hoàn thành</option>
      <option value="over1000">📖 Trên 1,000 chap</option>
      <option value="over500">⚡ 500 - 1,000 chap</option>
    `;

    // Sort select
    selSort.innerHTML = `
      <option value="update-new">⏱ Mới cập nhật nhất</option>
      <option value="chap-desc">📖 Số chap nhiều nhất</option>
      <option value="rating-desc">⭐ Đánh giá cao nhất</option>
      <option value="name-asc">🔤 Tên truyện A ➔ Z</option>
    `;

    // Category chips for comics
    tagGroup.innerHTML = `
      <button class="filter-chip active" onclick="setCategory('all', this)">Tất cả thể loại</button>
      <button class="filter-chip" onclick="setCategory('Tu Tiên', this)">⚔️ Tu Tiên</button>
      <button class="filter-chip" onclick="setCategory('Huyền Huyễn', this)">✨ Huyền Huyễn</button>
      <button class="filter-chip" onclick="setCategory('Ngự Thú', this)">🐾 Ngự Thú</button>
      <button class="filter-chip" onclick="setCategory('Trọng Sinh', this)">🔄 Trọng Sinh</button>
      <button class="filter-chip" onclick="setCategory('Hệ Thống', this)">🎰 Hệ Thống</button>
      <button class="filter-chip" onclick="setCategory('Hài Hước', this)">😂 Hài Hước</button>
      <button class="filter-chip" onclick="setCategory('Manhwa', this)">🇰🇷 Manhwa</button>
      <button class="filter-chip fav-chip ${showOnlyFav ? 'active' : ''}" id="favFilterBtn" onclick="toggleFavFilter(this)">❤️ Yêu thích (${repoFavCount})</button>
    `;
  }
}

// Render active repository
function renderCurrentRepo() {
  if ((currentRepo === 'home' || currentRepo === 'story_hub') && !showOnlyFav) {
    const heroBanner = document.querySelector('.repo-hero-banner');
    const statsContainer = document.getElementById('statsBarContainer');
    const controlHub = document.querySelector('.control-hub');
    const statusLine = document.querySelector('.status-line');
    const favContainer = document.getElementById('favCategoriesBarContainer');
    if (heroBanner) heroBanner.style.display = 'none';
    if (statsContainer) statsContainer.style.display = 'none';
    if (controlHub) controlHub.style.display = 'none';
    if (statusLine) statusLine.style.display = 'none';
    if (favContainer) favContainer.style.display = 'none';
    const unsyncedBar = document.getElementById('ytUnsyncedBarContainer');
    if (unsyncedBar) { unsyncedBar.style.display = 'none'; unsyncedBar.innerHTML = ''; }
    if (currentRepo === 'story_hub') renderStoryHubPage();
    else renderHomePage();
    return;
  }

  const meta = getSafeRepoMeta(currentRepo);
  renderFavCategoriesPanel();
  renderYtUnsyncedBar();

  // If viewing favorites, strictly scope to the active repository (or 'all' only when explicitly chosen)
  const activeFavScope = showOnlyFav ? getEffectiveFavRepoScope() : currentRepo;
  const effectiveMeta = (activeFavScope !== 'all' && repoMeta[activeFavScope]) ? repoMeta[activeFavScope] : meta;
  let data;
  if (showOnlyFav && activeFavScope === 'all') {
    data = getAllFavoritedItemsAcrossRepos();
  } else {
    const scopeKey = activeFavScope !== 'all' ? activeFavScope : currentRepo;
    data = getRepoData(scopeKey).map(it => ({ ...it, _repoType: effectiveMeta.type, _repoKey: scopeKey }));
  }

  const displayArea = document.getElementById('contentDisplayArea');
  const resultInfo = document.getElementById('resultInfo');
  displayArea.innerHTML = '';

  const query = currentSearch.toLowerCase().trim();
  const normQuery = query ? stripViAccents(query) : '';
  const allCats = getAllFavCategories();

  let filtered = data.filter(item => {
    const itemId = item.vid_id || item.id;
    const itemRepoKey = item._repoKey || (activeFavScope !== 'all' ? activeFavScope : currentRepo);
    // Favorites filter (strictly per-repository!)
    if (showOnlyFav) {
      if (!isItemFavorited(itemId, itemRepoKey)) return false;
      if (currentFavCategory !== 'all') {
        const itemCat = getFavItemCategory(itemId, item);
        if (itemCat !== currentFavCategory) return false;
      }
    } else {
      // Normal repo filters
      const itemType = item._repoType || meta.type;
      if (itemType === 'video') {
        if (showOnlyUnsyncedYt && !isVideoUnsyncedInRepo(itemId, itemRepoKey)) return false;
        if (aiScanFilterMode === 'unscanned' && window.HyuAiScanner && window.HyuAiScanner.isVideoAlreadyScanned(itemId)) return false;
        if (aiScanFilterMode === 'scanned' && (!window.HyuAiScanner || !window.HyuAiScanner.isVideoAlreadyScanned(itemId))) return false;
        if (currentPrimaryFilter !== 'all' && (item.channel || 'Kênh mới') !== currentPrimaryFilter) return false;

        if (currentCategory === 'nguthu') {
          if (!/ngự thú|sủng|ngự long|nuôi rồng|thuần thú/i.test(item.title)) return false;
        } else if (currentCategory === 'over50') {
          if (item.seconds < 50 * 3600) return false;
        } else if (currentCategory === '30to50') {
          if (item.seconds < 30 * 3600 || item.seconds >= 50 * 3600) return false;
        } else if (currentCategory === 'tutien') {
          if (!/tu tiên|tiên tôn|tiên đế|lão tổ|luyện khí|đan thần|võ lâm|kiếm thần/i.test(item.title)) return false;
        } else if (currentCategory === 'matthe') {
          if (!/mạt thế|zombie|tận thế|virus|đóng băng/i.test(item.title)) return false;
        } else if (currentCategory === 'satthu') {
          if (!/sát thủ|lính đánh thuê|báo thù|đặc vụ|giang hồ/i.test(item.title)) return false;
        }
      } else {
        if (currentPrimaryFilter === 'ongoing' && item.status !== 'Đang tiến hành') return false;
        if (currentPrimaryFilter === 'completed' && item.status !== 'Đã hoàn thành') return false;
        if (currentPrimaryFilter === 'over1000' && item.chapters < 1000) return false;
        if (currentPrimaryFilter === 'over500' && (item.chapters < 500 || item.chapters >= 1000)) return false;

        if (currentCategory !== 'all') {
          if (!item.genres || !item.genres.some(g => g.toLowerCase().includes(currentCategory.toLowerCase()))) {
            return false;
          }
        }
      }
    }

    // Text search (fast accent-insensitive pre-indexed!)
    if (query) {
      if (!item._normSearch) {
        item._normSearch = stripViAccents(
          (item.title || '') + ' ' +
          (item.desc || '') + ' ' +
          (item.channel || '') + ' ' +
          (item.author || '') + ' ' +
          (Array.isArray(item.genres) ? item.genres.join(' ') : '')
        );
      }
      if (!item._normSearch.includes(normQuery)) return false;
    }
    return true;
  });

  // Sort
  if (effectiveMeta.type === 'video' || (showOnlyFav && activeFavScope === 'all' && filtered.some(i => i.seconds !== undefined))) {
    if (currentSort === 'time-asc') {
      filtered.sort((a, b) => (a.seconds || 0) - (b.seconds || 0));
    } else if (currentSort === 'name-asc') {
      filtered.sort((a, b) => a.title.localeCompare(b.title, 'vi'));
    } else if (currentSort === 'chap-desc') {
      filtered.sort((a, b) => (b.chapters || 0) - (a.chapters || 0));
    } else {
      filtered.sort((a, b) => (b.seconds || 0) - (a.seconds || 0));
    }
  } else {
    if (currentSort === 'chap-desc') {
      filtered.sort((a, b) => (b.chapters || 0) - (a.chapters || 0));
    } else if (currentSort === 'rating-desc') {
      filtered.sort((a, b) => (b.rating || 0) - (a.rating || 0));
    } else if (currentSort === 'name-asc') {
      filtered.sort((a, b) => a.title.localeCompare(b.title, 'vi'));
    }
  }

  // Track currently filtered IDs & render Bulk Delete Mode bar if active
  lastFilteredItemsForBulk = filtered.map(item => ({
    id: item.vid_id || item.id,
    repoKey: item._repoKey || currentRepo
  }));
  renderBulkDeleteBar();

  // Result info
  if (showOnlyFav) {
    const curCatObj = allCats.find(c => c.id === currentFavCategory);
    const catName = curCatObj ? `${curCatObj.icon} ${curCatObj.name}` : 'Tất Cả';
    const scopeName = activeFavScope === 'all' ? 'Toàn bộ các kho' : effectiveMeta.name;
    resultInfo.innerHTML = `Đang hiển thị <strong>${filtered.length}</strong> mục yêu thích ${currentFavCategory !== 'all' ? `thuộc mục <strong>${escapeHtml(catName)}</strong> ` : ''}(<strong>${escapeHtml(scopeName)}</strong>)`;
  } else if (showOnlyUnsyncedYt) {
    resultInfo.innerHTML = `⚠️ Đang hiển thị <strong>${filtered.length}</strong> video <strong>chưa có trên YouTube Playlist</strong> (trong tổng ${data.length} video của kho)`;
  } else if (aiScanFilterMode === 'unscanned') {
    resultInfo.innerHTML = `🤖 Đang hiển thị <strong>${filtered.length}</strong> video <strong>chưa quét AI</strong> (đã tự ẩn ${data.length - filtered.length} video đã quét)`;
  } else if (aiScanFilterMode === 'scanned') {
    resultInfo.innerHTML = `✅ Đang hiển thị <strong>${filtered.length}</strong> video <strong>đã được AI quét &amp; đánh dấu</strong> (trong tổng ${data.length} video)`;
  } else {
    resultInfo.innerHTML = `Đang hiển thị <strong>${filtered.length}</strong> / ${data.length} ${meta.type === 'video' ? 'video' : 'truyện'}`;
  }

  if (filtered.length === 0) {
    if (showOnlyUnsyncedYt) {
      const pid = meta.youtubePlaylistId ? extractPlaylistId(meta.youtubePlaylistId) : '';
      const hasSnap = Boolean(pid && window.HyuYtBridge && window.HyuYtBridge.hasPlaylistSnapshot(currentRepo, pid));
      displayArea.innerHTML = `
        <div style="text-align:center; padding:60px 20px; color:var(--text-muted);">
          <h3 style="color:var(--ink-primary); font-size:1.2rem; margin-bottom:8px;">${hasSnap ? '✅ Toàn bộ video trong kho này đều đã có trên YouTube Playlist!' : 'Chưa ghi nhận video nào bị thiếu trên YouTube!'}</h3>
          <p style="margin-bottom:14px;">${hasSnap ? 'Bạn có thể bấm "🔍 Đối chiếu YouTube" phía trên để kiểm tra lại bất cứ lúc nào.' : 'Bấm nút bên dưới để quét đối chiếu toàn bộ kho web với Playlist YouTube ngay (mất ~1 giây).'}</p>
          <button type="button" class="btn-action-hero highlight" style="padding:9px 18px;" onclick="verifyRepoAgainstYouTubePlaylist('${escapeAttr(currentRepo)}')">🔍 Đối Chiếu Với YouTube Ngay</button>
        </div>
      `;
      return;
    }
    displayArea.innerHTML = `
      <div style="text-align:center; padding:70px 20px; color:var(--text-muted);">
        <h3 style="color:var(--ink-primary); font-size:1.3rem; margin-bottom:8px;">${showOnlyFav ? 'Chưa có tác phẩm nào trong mục này!' : 'Không tìm thấy kết quả nào phù hợp!'}</h3>
        <p>${showOnlyFav ? 'Hãy đổi mục cho truyện yêu thích của bạn hoặc bấm "🌟 Tất Cả" để xem toàn bộ nhé.' : 'Hãy thử thay đổi từ khóa tìm kiếm hoặc chọn lại bộ lọc thể loại khác nhé.'}</p>
      </div>
    `;
    return;
  }

  // Helper to build category tag & select dropdown
  function buildFavCatBadgeHtml(itemId, item) {
    const catId = getFavItemCategory(itemId, item);
    const catObj = allCats.find(c => c.id === catId) || { name: 'Mục Khác', icon: '📁' };
    const optionsHtml = allCats.map(c => `<option value="${escapeAttr(c.id)}" ${c.id === catId ? 'selected' : ''}>${escapeHtml(c.icon)} ${escapeHtml(c.name)}</option>`).join('');
    return `
      <div class="fav-cat-tag-wrap" title="Nhấp để đổi mục yêu thích" onclick="event.stopPropagation()">
        <span class="fav-cat-badge">${escapeHtml(catObj.icon)} ${escapeHtml(catObj.name)} ▾</span>
        <select class="fav-cat-select" data-item-id="${escapeAttr(itemId)}" onchange="changeFavItemCategory(event, this.dataset.itemId, this.value)">
          ${optionsHtml}
        </select>
      </div>
    `;
  }

  // Helper to build subtle AI-scanned corner / inline badge (keeps outer grid clean without story title clutter!)
  function buildAiScannedBadgeHtml(vidId, isListMode, hasUnsyncedBelow) {
    if (!window.HyuAiScanner || !vidId) return '';
    const st = window.HyuAiScanner.getVideoScanStatus(vidId);
    if (st === 'unscanned') return '';
    const cached = window.HyuAiScanner.getCachedResult(vidId);
    let label = '🤖 AI ✓';
    let cls = '';
    let tip = cached && cached.title
      ? `AI đã quét & xác thực: ${cached.title} (tự bỏ qua khi quét lặp)`
      : 'AI đã quét & xác thực tên truyện (tự bỏ qua khi quét lặp)';
    if (st === 'rejected') {
      label = '🤖 Đã quét';
      cls = 'is-rejected';
      tip = 'AI đã quét (không phải tên truyện thật — tự động bỏ qua khi quét tiếp)';
    } else if (st === 'manual') {
      label = '📌 Đã ghim';
      cls = 'is-manual';
      tip = 'Đã ghim tên truyện thủ công (tự động bỏ qua khi quét tiếp)';
    }
    if (isListMode) {
      return `<span class="ai-scanned-inline-tag ${cls}" title="${escapeAttr(tip)}">${label}</span>`;
    }
    return `<span class="ai-scanned-pill ${cls} ${hasUnsyncedBelow ? 'has-unsynced-below' : ''}" title="${escapeAttr(tip)}">${label}</span>`;
  }

  // Create Video Card helper
  function createVideoCard(v, origRank) {
    const targetRepoKey = v._repoKey || (activeFavScope !== 'all' ? activeFavScope : currentRepo);
    const isFav = isItemFavorited(v.vid_id, targetRepoKey);
    const isUnsyncedYt = isVideoUnsyncedInRepo(v.vid_id, targetRepoKey);
    const aiBadgeHtml = buildAiScannedBadgeHtml(v.vid_id, false, isUnsyncedYt);
    const isSelectedDel = bulkDeleteMode && selectedDeleteIds.has(v.vid_id);
    let rankClass = 'normal';
    if (origRank === 1) rankClass = 'top-1';
    else if (origRank === 2) rankClass = 'top-2';
    else if (origRank === 3) rankClass = 'top-3';
    const isEpic = (v.seconds || 0) >= 40 * 3600 ? 'epic' : '';

    const card = document.createElement('div');
    card.className = 'card' + (isSelectedDel ? ' bulk-selected' : '');
    card.onclick = () => {
      if (bulkDeleteMode) toggleSelectForDelete(v.vid_id);
      else openVideoModal({ ...v, _repoKey: targetRepoKey }, origRank);
    };
    const safeThumb = safeHttpUrl(v.thumb, 'https://via.placeholder.com/320x180/1e293b/ffffff?text=Video');
    const safeLink = safeHttpUrl(v.link, '#');
    card.innerHTML = `
      <div class="thumb-wrap">
        <img src="${escapeAttr(safeThumb)}" alt="Thumbnail" loading="lazy" decoding="async" onerror="this.src='https://via.placeholder.com/320x180/1e293b/ffffff?text=Video'">
        <div class="thumb-gradient"></div>
        ${bulkDeleteMode
          ? `<div class="bulk-check-badge">${isSelectedDel ? '✓' : ''}</div>`
          : `<div class="play-hover-overlay"><div class="play-circle"><svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg></div></div><span class="rank-badge ${rankClass}">#${origRank}</span>`
        }
        ${!bulkDeleteMode ? `<button class="card-del-btn" title="Xóa video này khỏi kho" onclick="deleteSingleItem(event, '${escapeAttr(v.vid_id)}', '${escapeAttr(targetRepoKey)}')">🗑️</button>` : ''}
        <button class="fav-btn ${isFav ? 'is-fav' : ''}" title="Lưu yêu thích vào kho này" onclick="toggleFavVideo(event, '${escapeAttr(v.vid_id)}', '${escapeAttr(targetRepoKey)}')">
          ${isFav ? '❤️' : '🤍'}
        </button>
        ${aiBadgeHtml}
        ${isUnsyncedYt ? `<span class="yt-unsynced-pill" title="Video đã lưu trong kho web nhưng chưa có trong Playlist YouTube">⚠️ Chưa lên YT</span>` : ''}
        <span class="duration-pill ${isEpic}">⏱ ${escapeHtml(v.duration || '')}</span>
      </div>
      <div class="card-body">
        <div class="meta-top">
          <span class="channel-badge">📺 ${escapeHtml(v.channel || 'Kênh mới')}</span>
          <span class="genre-badge">${escapeHtml((v.genre || 'Review').split('/')[0])}</span>
        </div>
        ${isFav ? buildFavCatBadgeHtml(v.vid_id, v) : ''}
        <h3 class="card-title">${escapeHtml(v.title)}</h3>
        <div class="card-footer">
          <span class="detail-hint">${bulkDeleteMode ? (isSelectedDel ? '✅ Đã chọn để xóa' : '☐ Bấm để chọn xóa') : 'ℹ️ Xem tóm tắt'}</span>
          <div style="display:flex; align-items:center; gap:5px;">
            ${isUnsyncedYt ? `<button type="button" class="yt-push-mini-btn" title="Đẩy video này lên Playlist YouTube ngay" onclick="pushSingleUnsyncedVideoToYouTube(event, '${escapeAttr(v.vid_id)}', '${escapeAttr(targetRepoKey)}')">📤 Đẩy YT</button>` : ''}
            <a href="${escapeAttr(safeLink)}" target="_blank" rel="noopener noreferrer" class="yt-button" onclick="event.stopPropagation()">▶ YouTube</a>
            <span class="card-go-icon" aria-hidden="true"><svg width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M5 12h14m-6-6l6 6-6 6"/></svg></span>
          </div>
        </div>
      </div>
    `;
    return card;
  }

  // Create Comic Card helper
  function createComicCard(c) {
    const targetRepoKey = c._repoKey || (activeFavScope !== 'all' ? activeFavScope : currentRepo);
    const isFav = isItemFavorited(c.id, targetRepoKey);
    const isSelectedDel = bulkDeleteMode && selectedDeleteIds.has(c.id);
    const isCompleted = c.status === 'Đã hoàn thành';
    const card = document.createElement('div');
    card.className = 'comic-card' + (isSelectedDel ? ' bulk-selected' : '');
    card.onclick = () => {
      if (bulkDeleteMode) toggleSelectForDelete(c.id);
      else openComicModal({ ...c, _repoKey: targetRepoKey });
    };
    const genresHtml = (c.genres || []).slice(0, 3).map(g => `<span class="comic-genre-tag">${escapeHtml(g)}</span>`).join('');
    const safeCover = safeHttpUrl(c.cover, 'https://images.unsplash.com/photo-1544716278-ca5e3f4abd8c?w=400&q=80');
    const safeReadUrl = safeHttpUrl(c.read_url, '#');

    card.innerHTML = `
      <div class="comic-poster-box">
        <img class="comic-poster-img" src="${escapeAttr(safeCover)}" alt="${escapeAttr(c.title)}" loading="lazy" onerror="this.src='https://images.unsplash.com/photo-1544716278-ca5e3f4abd8c?w=400&q=80'">
        <div class="comic-gradient"></div>
        ${bulkDeleteMode
          ? `<div class="bulk-check-badge">${isSelectedDel ? '✓' : ''}</div>`
          : `<span class="comic-status-pill ${isCompleted ? 'completed' : ''}">${escapeHtml(c.status || 'Đang tiến hành')}</span>`
        }
        ${!bulkDeleteMode ? `<button class="card-del-btn" title="Xóa truyện này khỏi kho" onclick="deleteSingleItem(event, '${escapeAttr(c.id)}', '${escapeAttr(targetRepoKey)}')">🗑️</button>` : ''}
        <button class="fav-btn ${isFav ? 'is-fav' : ''}" title="Lưu yêu thích vào kho này" onclick="toggleFavComic(event, '${escapeAttr(c.id)}', '${escapeAttr(targetRepoKey)}')">
          ${isFav ? '❤️' : '🤍'}
        </button>
        <span class="comic-chap-badge">📖 ${(c.chapters || 0).toLocaleString()} chap</span>
        <span class="comic-update-time">⏱ ${escapeHtml(c.last_update || 'Mới')}</span>
      </div>
      <div class="comic-body">
        <div class="comic-meta-row">
          <span class="comic-rating">⭐ ${escapeHtml(c.rating || 9.8)}</span>
          <span>👁️ ${escapeHtml(c.views || '10M')}</span>
        </div>
        ${isFav ? buildFavCatBadgeHtml(c.id, c) : ''}
        <h3 class="comic-title">${escapeHtml(c.title)}</h3>
        <div class="comic-genres-pills">${genresHtml}</div>
        <div class="comic-footer">
          <span style="font-size:0.75rem; color:var(--text-muted); min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${bulkDeleteMode ? (isSelectedDel ? '✅ Đã chọn xóa' : '☐ Bấm chọn') : escapeHtml(c.author || 'Tác giả')}</span>
          <div style="display:flex; align-items:center; gap:6px; flex-shrink:0;">
            <a href="${escapeAttr(safeReadUrl)}" target="_blank" rel="noopener noreferrer" class="btn-read-now" onclick="event.stopPropagation()">Đọc ngay</a>
            <span class="card-go-icon" aria-hidden="true"><svg width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M5 12h14m-6-6l6 6-6 6"/></svg></span>
          </div>
        </div>
      </div>
    `;
    return card;
  }

  // O(1) rank lookup (replaces O(N^2) data.indexOf) + Progressive Chunked Render (40 cards/batch via DocumentFragment!)
  const rankMap = new Map();
  data.forEach((it, idx) => rankMap.set(it, idx + 1));

  function createVideoListItem(v, origRank) {
    const targetRepoKey = v._repoKey || (activeFavScope !== 'all' ? activeFavScope : currentRepo);
    const isFav = isItemFavorited(v.vid_id, targetRepoKey);
    const isUnsyncedYt = isVideoUnsyncedInRepo(v.vid_id, targetRepoKey);
    const isSelectedDel = bulkDeleteMode && selectedDeleteIds.has(v.vid_id);
    const item = document.createElement('div');
    item.className = 'list-item' + (isSelectedDel ? ' bulk-selected' : '');
    item.onclick = () => {
      if (bulkDeleteMode) toggleSelectForDelete(v.vid_id);
      else openVideoModal({ ...v, _repoKey: targetRepoKey }, origRank);
    };
    const safeThumb = safeHttpUrl(v.thumb, 'https://via.placeholder.com/320x180/1e293b/ffffff?text=Video');
    const safeLink = safeHttpUrl(v.link, '#');
    item.innerHTML = `
      <div class="list-rank">${bulkDeleteMode ? (isSelectedDel ? '✅' : '☐') : ('#' + origRank)}</div>
      <div class="list-thumb"><img src="${escapeAttr(safeThumb)}" alt="Thumbnail" loading="lazy"></div>
      <div class="list-title">
        ${escapeHtml(v.title)}
        ${buildAiScannedBadgeHtml(v.vid_id, true, false)}
        ${isUnsyncedYt ? `<span class="yt-unsynced-inline-tag">⚠️ Chưa lên YT</span>` : ''}
        ${isFav ? buildFavCatBadgeHtml(v.vid_id, v) : ''}
      </div>
      <div class="list-channel">📺 ${escapeHtml(v.channel || 'Kênh mới')}</div>
      <div class="list-time">⏱ ${escapeHtml(v.duration || '')}</div>
      <div class="list-btn-col" style="display:flex; gap:6px; align-items:center;">
        ${isUnsyncedYt ? `<button type="button" class="yt-push-mini-btn" title="Đẩy video này lên Playlist YouTube ngay" onclick="pushSingleUnsyncedVideoToYouTube(event, '${escapeAttr(v.vid_id)}', '${escapeAttr(targetRepoKey)}')">📤 Đẩy YT</button>` : ''}
        <a href="${escapeAttr(safeLink)}" target="_blank" rel="noopener noreferrer" class="yt-button" onclick="event.stopPropagation()">▶ Xem</a>
        <button class="list-del-btn" title="Xóa video này" onclick="deleteSingleItem(event, '${escapeAttr(v.vid_id)}', '${escapeAttr(targetRepoKey)}')">🗑️</button>
      </div>
    `;
    return item;
  }

  let containerClass = 'video-grid';
  let renderMode = 'video-grid';
  if (effectiveMeta.type === 'video' && (!showOnlyFav || activeFavScope !== 'all')) {
    if (currentView === 'grouped') {
      if (window.__repoRenderObserver) {
        window.__repoRenderObserver.disconnect();
        window.__repoRenderObserver = null;
      }
      renderInRepoGroupedStories(filtered, displayArea, rankMap, activeFavScope);
      if (window.HyuScrollCraft && typeof window.HyuScrollCraft.refresh === 'function') window.HyuScrollCraft.refresh();
      if (typeof updateDiscordTopbar === 'function') updateDiscordTopbar();
      return;
    } else if (currentView === 'grid') {
      containerClass = 'video-grid';
      renderMode = 'video-grid';
    } else {
      containerClass = 'video-list-view';
      renderMode = 'video-list';
    }
  } else if (effectiveMeta.type === 'comic' && (!showOnlyFav || activeFavScope !== 'all')) {
    containerClass = 'comic-grid';
    renderMode = 'comic-grid';
  } else {
    containerClass = 'video-grid';
    renderMode = 'mixed-grid';
  }

  const container = document.createElement('div');
  container.className = containerClass;
  container.id = 'repoActiveContainer';
  displayArea.appendChild(container);

  if (window.__repoRenderObserver) {
    window.__repoRenderObserver.disconnect();
    window.__repoRenderObserver = null;
  }

  const REPO_RENDER_BATCH = 40;
  let renderedOffset = 0;

  const sentinel = document.createElement('div');
  sentinel.id = 'repoInfiniteSentinel';
  sentinel.className = 'live-infinite-sentinel';

  function appendNextChunk() {
    if (renderedOffset >= filtered.length) {
      sentinel.remove();
      return;
    }
    const end = Math.min(filtered.length, renderedOffset + REPO_RENDER_BATCH);
    const frag = document.createDocumentFragment();
    for (let i = renderedOffset; i < end; i++) {
      const it = filtered[i];
      let node;
      if (renderMode === 'video-grid') {
        node = createVideoCard(it, rankMap.get(it) || (i + 1));
      } else if (renderMode === 'video-list') {
        node = createVideoListItem(it, rankMap.get(it) || (i + 1));
      } else if (renderMode === 'comic-grid') {
        node = createComicCard(it);
      } else {
        if (it.vid_id || it._repoType === 'video' || it.seconds !== undefined) {
          node = createVideoCard(it, rankMap.get(it) || (i + 1));
        } else {
          node = createComicCard(it);
        }
      }
      frag.appendChild(node);
    }
    container.appendChild(frag);
    renderedOffset = end;

    if (window.HyuFX && typeof window.HyuFX.observeNewCards === 'function') {
      window.HyuFX.observeNewCards(container);
    }

    if (renderedOffset < filtered.length) {
      sentinel.innerHTML = `<span class="live-inf-spinner"></span><span>Đang hiện ${renderedOffset} / ${filtered.length} — cuộn xuống để tự tải tiếp...</span>`;
    } else {
      sentinel.remove();
      if (window.__repoRenderObserver) {
        window.__repoRenderObserver.disconnect();
        window.__repoRenderObserver = null;
      }
    }
  }

  window.__appendNextRepoChunk = appendNextChunk;
  appendNextChunk();

  if (renderedOffset < filtered.length) {
    displayArea.appendChild(sentinel);
    if (typeof IntersectionObserver !== 'undefined') {
      window.__repoRenderObserver = new IntersectionObserver((entries) => {
        if (entries.some(e => e.isIntersecting)) {
          appendNextChunk();
        }
      }, { rootMargin: '600px 0px', threshold: 0.01 });
      window.__repoRenderObserver.observe(sentinel);
    }
  }

  if (window.HyuScrollCraft && typeof window.HyuScrollCraft.refresh === 'function') {
    window.HyuScrollCraft.refresh();
  }
  if (typeof updateDiscordTopbar === 'function') updateDiscordTopbar();
}

// ================== MODAL CONTROLS ==================
function openVideoById(vidId, rank = 1) {
  const allData = getAllReposData();
  let v = allData.find(item => item.vid_id === vidId);
  if (!v && typeof liveVideoObjLookup !== 'undefined' && liveVideoObjLookup.has(vidId)) {
    v = liveVideoObjLookup.get(vidId);
  }
  if (v) openVideoModal(v, rank);
}

function openComicById(comicId) {
  const allData = getAllReposData();
  let c = allData.find(item => item.id === comicId);
  if (!c) {
    const list = getRepoData('truyen_tranh');
    c = list.find(item => (item.title || '').toLowerCase().includes('ma hoàng')) || list[0];
  }
  if (c) openComicModal(c);
}

let currentVideoObj = null;
let currentVideoModalSessionId = 0;
let currentVideoFullDescText = '';
let currentVideoDescExpanded = false;
let currentVideoChannelId = '';
let currentCommentOrder = 'relevance'; // 'relevance' | 'time'
let currentCommentSearchQuery = '';
let currentCommentThreads = [];
let currentCommentNextPageToken = '';
let currentCommentTotalEstimate = null;
let isLoadingComments = false;
let isLoadingAllComments = false;
let stopLoadingAllCommentsFlag = false;
let modalCommentsInfiniteObserver = null;
let modalCommentsScrollBound = false;
let modalCommentsSearchDeepenCount = 0;

let currentExtractedStory = null;
let currentStoryAniListData = null;
let currentStoryAniListQuery = '';
let modalStoryEditOpen = false;
let modalAiScanningMode = ''; // '' | 'text' | 'video' | 'smart'
let modalAutoAiScannedSessionId = -1;

const ytVideoDetailCache = new Map(); // vidId -> { description, viewCount, likeCount, commentCount, publishedAt, channelId, channelTitle, tags }
const ytVideoCommentsCache = new Map(); // `${vidId}|${order}` -> { threads, nextPageToken, commentsDisabled }

function disconnectModalCommentsObserver() {
  if (modalCommentsInfiniteObserver) {
    modalCommentsInfiniteObserver.disconnect();
    modalCommentsInfiniteObserver = null;
  }
}

function getEffectiveRepoKeyForCurrentVideo() {
  if (!currentVideoObj) return currentRepo;
  if (currentVideoObj._repoKey && repoMeta[currentVideoObj._repoKey]) {
    return currentVideoObj._repoKey;
  }
  if (currentRepo && currentRepo !== 'home' && repoMeta[currentRepo]) {
    return currentRepo;
  }
  // If opened from Live Feed on homepage, check if video belongs to an existing repo
  if (currentVideoObj.vid_id) {
    for (const k of getContentRepoKeys()) {
      if (repoMeta[k] && repoMeta[k].type === 'video' && getRepoData(k).some(v => v.vid_id === currentVideoObj.vid_id)) {
        return k;
      }
    }
  }
  return '';
}

function isStoryExtractorEnabledForCurrentVideo() {
  if (!window.HyuStoryExtractor || !currentVideoObj) return false;
  if (currentRepo === 'story_hub') return true;
  const rk = getEffectiveRepoKeyForCurrentVideo();
  if (rk && repoMeta[rk]) {
    return window.HyuStoryExtractor.isRepoAutoExtractEnabled(repoMeta[rk], rk);
  }
  return false;
}

function persistVideoStoryOverrideToCloud(vidId, payload) {
  if (!vidId || !isCloudActive || !cloudDb) return;
  try {
    const ref = cloudDb.ref('storyOverrides/' + vidId);
    if (!payload || (!payload.title && !payload.link)) {
      ref.remove().catch(() => {});
    } else {
      ref.set(payload).catch(() => {});
    }
  } catch (e) {}
}

function renderModalStoryCardDom() {
  const slot = document.getElementById('modalStoryCardSlot');
  if (!slot) return;
  if (!isStoryExtractorEnabledForCurrentVideo() || !currentExtractedStory) {
    slot.style.display = 'none';
    slot.innerHTML = '';
    return;
  }

  const st = currentExtractedStory;
  const al = currentStoryAniListData;
  const hasName = Boolean(st.title);
  const ov = currentVideoObj && currentVideoObj.vid_id && window.HyuStoryExtractor
    ? window.HyuStoryExtractor.getManualOverride(currentVideoObj.vid_id)
    : null;

  // Combine alt names cleanly without duplicates
  const altList = [];
  const seenAlts = new Set([String(st.title || '').toLowerCase()]);
  const pushAlt = (x) => {
    const c = (x || '').trim();
    if (!c) return;
    const k = c.toLowerCase();
    if (seenAlts.has(k)) return;
    seenAlts.add(k);
    altList.push(c);
  };
  (st.altNames || []).forEach(pushAlt);
  if (al) {
    pushAlt(al.english);
    pushAlt(al.romaji);
    pushAlt(al.native);
  }

  const safeVideoLinks = (st.videoLinks || []).filter(lk => safeHttpUrl(lk && lk.url, '') !== '');
  const videoLinksHtml = safeVideoLinks.length > 0
    ? `
      <div class="modal-story-links-block">
        <div class="modal-story-links-label">🔗 Link truyện từ video (đã lọc sạch link rác)</div>
        <div class="modal-story-links-row">
          ${safeVideoLinks.map(lk => {
            const cleanUrl = safeHttpUrl(lk.url, '#');
            return `
            <a href="${escapeAttr(cleanUrl)}" target="_blank" rel="noopener noreferrer" class="modal-story-link-pill is-direct" title="${escapeAttr(cleanUrl)}">
              <span>${lk.isManual ? '📌' : '🔗'} ${escapeHtml(lk.domain)}</span>
              <span class="modal-story-link-sub">(${escapeHtml(lk.source.replace(/^[^\w\p{L}]+/u, ''))})</span>
              <span>↗</span>
            </a>
          `;
          }).join('')}
        </div>
      </div>
    `
    : '';

  const aniListPills = [];
  if (al && safeHttpUrl(al.siteUrl, '')) {
    aniListPills.push(`
      <a href="${escapeAttr(safeHttpUrl(al.siteUrl, '#'))}" target="_blank" rel="noopener noreferrer" class="modal-story-link-pill is-anilist">
        <span>📘 AniList</span><span>↗</span>
      </a>
    `);
    (al.externalLinks || []).forEach(ext => {
      const extUrl = safeHttpUrl(ext && ext.url, '');
      if (!extUrl) return;
      aniListPills.push(`
        <a href="${escapeAttr(extUrl)}" target="_blank" rel="noopener noreferrer" class="modal-story-link-pill is-anilist">
          <span>🌐 ${escapeHtml(ext.site)}</span><span>↗</span>
        </a>
      `);
    });
  }

  const searchPills = (st.searchLinks || []).filter(sl => safeHttpUrl(sl && sl.url, '') !== '').map(sl => `
    <a href="${escapeAttr(safeHttpUrl(sl.url, '#'))}" target="_blank" rel="noopener noreferrer" class="modal-story-link-pill">
      <span>${sl.icon} ${escapeHtml(sl.label)}</span><span>↗</span>
    </a>
  `);

  const lookupLinksHtml = (aniListPills.length > 0 || searchPills.length > 0)
    ? `
      <div class="modal-story-links-block">
        <div class="modal-story-links-label">📖 Đọc &amp; Tra Cứu Nhanh</div>
        <div class="modal-story-links-row">
          ${aniListPills.join('')}
          ${searchPills.join('')}
        </div>
      </div>
    `
    : '';

  // Verification badge & 1-line AI evidence
  let verifyPillHtml = '';
  if (st.isManual) {
    verifyPillHtml = `<span class="ai-verified-pill is-manual">📌 Đã ghim tay</span>`;
  } else if (al && al.siteUrl) {
    verifyPillHtml = `<span class="ai-verified-pill">✓ Xác thực AniList</span>`;
  } else if (st.isAi && st.scannedVideo) {
    verifyPillHtml = `<span class="ai-verified-pill is-ai-video">🎬 AI Xem Video</span>`;
  } else if (st.isAi && st.verified) {
    verifyPillHtml = `<span class="ai-verified-pill">🤖 AI Đã Xác Thực</span>`;
  }

  const scanningBannerHtml = modalAiScanningMode
    ? `<div class="ai-evidence-line" style="border-left-color:var(--accent-amber); color:var(--accent-amber);">⏳ AI Gemini đang phân tích ${modalAiScanningMode === 'video' ? 'hình ảnh &amp; giọng đọc trực tiếp từ video YouTube' : 'mô tả &amp; bình luận nổi bật'}...</div>`
    : (st.evidence ? `<div class="ai-evidence-line">💡 ${escapeHtml(st.evidence)}</div>` : '');

  // Related videos covering the SAME story across all saved repos!
  let sameStoryHtml = '';
  if (hasName && window.HyuAiScanner && currentVideoObj && currentVideoObj.vid_id) {
    const relatedVideos = window.HyuAiScanner.findRelatedVideosForStory(
      st.title,
      altList,
      currentVideoObj.vid_id,
      getAllVideoEntriesForStoryHub(),
      ytVideoDetailCache
    );
    if (relatedVideos.length > 0) {
      sameStoryHtml = `
        <div class="modal-same-story-box" id="modalSameStoryBox">
          <div class="modal-story-links-label">📚 Video cùng bộ truyện này (${relatedVideos.length} video khác)</div>
          <div class="modal-same-story-list">
            ${relatedVideos.slice(0, 6).map(rv => `
              <button type="button" class="modal-same-story-item" onclick="openStoryHubVideo('${escapeAttr(rv.vid_id)}', '${escapeAttr(rv._repoKey || '')}')">
                <img class="modal-same-story-thumb" src="${escapeAttr(rv.thumb || '')}" alt="" loading="lazy">
                <div class="modal-same-story-meta">
                  <div class="modal-same-story-title">${escapeHtml(rv.title || '')}</div>
                  <div class="modal-same-story-sub">⏱ ${escapeHtml(rv.duration || '00:00')} • ${escapeHtml(rv._repoName || rv.channel || '')}</div>
                </div>
              </button>
            `).join('')}
          </div>
        </div>
      `;
    }
  }

  const editBoxHtml = modalStoryEditOpen
    ? `
      <div class="modal-story-edit-box" id="modalStoryEditBox">
        <input type="text" id="modalStoryEditTitle" class="modal-story-edit-input" placeholder="Nhập tên truyện chuẩn..." value="${escapeAttr(ov ? ov.title : st.title)}">
        <input type="url" id="modalStoryEditLink" class="modal-story-edit-input" placeholder="Dán link đọc truyện (tùy chọn, vd: https://...)" value="${escapeAttr(ov ? ov.link : ((st.videoLinks[0] && st.videoLinks[0].url) || ''))}">
        <div style="display:flex; gap:6px; justify-content:flex-end; flex-wrap:wrap;">
          ${ov ? `<button type="button" class="modal-story-mini-btn" onclick="resetModalStoryOverride()">♻️ Về tự động</button>` : ''}
          <button type="button" class="modal-story-mini-btn" onclick="toggleModalStoryEditForm(false)">Hủy</button>
          <button type="button" class="modal-story-mini-btn" style="background:var(--dc-blurple); border-color:var(--dc-blurple); color:#fff;" onclick="saveModalStoryOverride()">💾 Lưu ghim</button>
        </div>
      </div>
    `
    : '';

  slot.style.display = 'block';
  slot.innerHTML = `
    <div class="modal-story-card" id="modalStoryCard">
      <div class="modal-story-head">
        <div class="modal-story-head-left">
          <span class="modal-story-kicker">📚 Tên &amp; Link Truyện</span>
          <span class="modal-story-source-pill" id="modalStorySourceBadge">${escapeHtml(st.sourceLabel || 'Tự động trích xuất')}</span>
          ${verifyPillHtml}
        </div>
        <div class="modal-story-actions">
          <button type="button" class="modal-story-mini-btn" id="btnModalAiScanText" onclick="triggerModalAiScan('text', false)" ${modalAiScanningMode ? 'disabled' : ''} title="Dùng AI Gemini đọc kỹ mô tả & bình luận để tìm và xác thực tên truyện">✨ AI Quét Cmt</button>
          <button type="button" class="modal-story-mini-btn" id="btnModalAiScanVideo" onclick="triggerModalAiScan('video', false)" ${modalAiScanningMode ? 'disabled' : ''} title="Cho AI Gemini xem trực tiếp hình ảnh & giọng đọc video YouTube để nhận diện tên truyện">🎬 AI Xem Video</button>
          ${hasName ? `<button type="button" class="modal-story-mini-btn" onclick="copyExtractedStoryTitle()" title="Copy tên truyện">📋 Copy</button>` : ''}
          <button type="button" class="modal-story-mini-btn" onclick="toggleModalStoryEditForm()" title="Chỉnh sửa hoặc ghim tên & link truyện riêng cho video này">✏️ Sửa</button>
          <button type="button" class="modal-story-mini-btn" onclick="disableStoryExtractForCurrentRepo()" title="Tắt tính năng tự lấy tên & link truyện cho kho này">✕ Ẩn kho này</button>
        </div>
      </div>

      <div class="modal-story-main">
        ${al && al.coverUrl ? `<img class="modal-story-cover" src="${escapeAttr(al.coverUrl)}" alt="${escapeAttr(st.title)}" loading="lazy" onerror="this.style.display='none'">` : ''}
        <div class="modal-story-info">
          <div class="modal-story-title" id="modalStoryTitleText">${hasName ? escapeHtml(st.title) : '<span style="color:var(--dc-text-muted); font-weight:600; font-size:0.88rem;">Chưa nhận diện được tên truyện — bấm ✨ AI Quét Cmt, 🎬 AI Xem Video hoặc ✏️ Sửa</span>'}</div>
          ${altList.length > 0 ? `<div class="modal-story-alts">Tên khác: ${escapeHtml(altList.slice(0, 3).join(' • '))}</div>` : ''}
          ${al && al.statusLabel ? `<span class="modal-story-status-tag">● ${escapeHtml(al.statusLabel)}${al.chapters ? ` • ${al.chapters} chap` : ''}</span>` : ''}
        </div>
      </div>

      ${scanningBannerHtml}
      ${videoLinksHtml}
      ${lookupLinksHtml}
      ${sameStoryHtml}
      ${editBoxHtml}
    </div>
  `;
}

async function refreshModalStoryCard(allowAniListLookup = true) {
  const slot = document.getElementById('modalStoryCardSlot');
  if (!slot) return;
  if (!isStoryExtractorEnabledForCurrentVideo() || !currentVideoObj) {
    currentExtractedStory = null;
    currentStoryAniListData = null;
    slot.style.display = 'none';
    slot.innerHTML = '';
    return;
  }

  const sessionId = currentVideoModalSessionId;
  const extracted = window.HyuStoryExtractor.extractStoryFromVideo({
    vidId: currentVideoObj.vid_id || '',
    title: currentVideoObj.title || '',
    description: currentVideoFullDescText || currentVideoObj.desc || '',
    comments: currentCommentThreads || [],
    ownerChannelId: currentVideoChannelId || ''
  });

  const prevTitle = currentExtractedStory ? currentExtractedStory.title : '';
  currentExtractedStory = extracted;
  if (extracted.aiMeta && extracted.aiMeta.aniList && !currentStoryAniListData) {
    currentStoryAniListData = extracted.aiMeta.aniList;
    currentStoryAniListQuery = extracted.title;
  } else if (extracted.title !== prevTitle) {
    currentStoryAniListData = null;
    currentStoryAniListQuery = '';
  }

  renderModalStoryCardDom();

  if (allowAniListLookup && extracted.title && currentStoryAniListQuery !== extracted.title) {
    const queryPrimary = extracted.title;
    const altQuery = (extracted.altNames && extracted.altNames[0]) || '';
    currentStoryAniListQuery = queryPrimary;

    let hit = await window.HyuStoryExtractor.lookupAniList(queryPrimary);
    if (!hit && altQuery && sessionId === currentVideoModalSessionId) {
      hit = await window.HyuStoryExtractor.lookupAniList(altQuery);
    }
    if (sessionId !== currentVideoModalSessionId) return;
    if (hit && currentExtractedStory && currentExtractedStory.title === queryPrimary) {
      currentStoryAniListData = hit;
      renderModalStoryCardDom();
    }
  }
}

function copyExtractedStoryTitle() {
  if (!currentExtractedStory || !currentExtractedStory.title) return;
  navigator.clipboard.writeText(currentExtractedStory.title).then(() => {
    showToast(`📋 Đã copy tên truyện: ${currentExtractedStory.title}`, '📚');
  }).catch(() => {});
}

function toggleModalStoryEditForm(forceState) {
  modalStoryEditOpen = typeof forceState === 'boolean' ? forceState : !modalStoryEditOpen;
  renderModalStoryCardDom();
  if (modalStoryEditOpen) {
    setTimeout(() => {
      const inp = document.getElementById('modalStoryEditTitle');
      if (inp) inp.focus();
    }, 30);
  }
}

function saveModalStoryOverride() {
  if (!currentVideoObj || !currentVideoObj.vid_id || !window.HyuStoryExtractor) return;
  const titleVal = (document.getElementById('modalStoryEditTitle')?.value || '').trim();
  const rawLinkVal = (document.getElementById('modalStoryEditLink')?.value || '').trim();
  const linkVal = rawLinkVal ? safeHttpUrl(rawLinkVal, '') : '';
  if (rawLinkVal && !linkVal) {
    showToast('⚠️ Link truyện chỉ chấp nhận đường dẫn http:// hoặc https://', '⚠️');
    return;
  }
  window.HyuStoryExtractor.setManualOverride(currentVideoObj.vid_id, { title: titleVal, link: linkVal });
  persistVideoStoryOverrideToCloud(currentVideoObj.vid_id, window.HyuStoryExtractor.getManualOverride(currentVideoObj.vid_id));
  modalStoryEditOpen = false;
  currentStoryAniListData = null;
  currentStoryAniListQuery = '';
  refreshModalStoryCard(true);
  if (typeof updateStoryHubBadge === 'function') updateStoryHubBadge();
  if (currentRepo === 'story_hub' && typeof renderStoryHubPage === 'function') renderStoryHubPage();
  showToast('📌 Đã lưu ghim Tên & Link truyện cho video này!', '📚');
}

function resetModalStoryOverride() {
  if (!currentVideoObj || !currentVideoObj.vid_id || !window.HyuStoryExtractor) return;
  window.HyuStoryExtractor.clearManualOverride(currentVideoObj.vid_id);
  persistVideoStoryOverrideToCloud(currentVideoObj.vid_id, null);
  modalStoryEditOpen = false;
  currentStoryAniListData = null;
  currentStoryAniListQuery = '';
  refreshModalStoryCard(true);
  if (typeof updateStoryHubBadge === 'function') updateStoryHubBadge();
  if (currentRepo === 'story_hub' && typeof renderStoryHubPage === 'function') renderStoryHubPage();
  showToast('♻️ Đã chuyển về chế độ tự động nhận diện!', '📚');
}

function disableStoryExtractForCurrentRepo() {
  const rk = getEffectiveRepoKeyForCurrentVideo();
  if (!rk || !repoMeta[rk]) return;
  const meta = repoMeta[rk];
  if (meta.builtin) {
    repoMetaOverrides[rk] = { ...(repoMetaOverrides[rk] || {}), autoExtractStory: false };
  } else {
    customReposMeta[rk] = { ...(customReposMeta[rk] || {}), autoExtractStory: false };
  }
  saveRepoMetaToStorageAndCloud();
  rebuildRepoMeta();
  refreshModalStoryCard(false);
  showToast(`Đã tắt lấy tên truyện cho "${meta.name}" (bật lại trong ⚙️ Cài Đặt Kho)`, '⚙️');
}

function openVideoModal(video, rank) {
  currentVideoObj = video;
  currentVideoModalSessionId++;
  stopLoadingAllCommentsFlag = true;
  isLoadingAllComments = false;
  isLoadingComments = false;
  disconnectModalCommentsObserver();
  modalCommentsSearchDeepenCount = 0;
  currentExtractedStory = null;
  currentStoryAniListData = null;
  currentStoryAniListQuery = '';
  modalStoryEditOpen = false;
  modalAiScanningMode = '';
  modalAutoAiScannedSessionId = -1;
  currentVideoFullDescText = video.desc || '';
  currentVideoDescExpanded = false;
  currentVideoChannelId = '';
  currentCommentSearchQuery = '';
  currentCommentThreads = [];
  currentCommentNextPageToken = '';
  currentCommentTotalEstimate = null;

  document.getElementById('modalRank').innerText = '#' + rank;
  document.getElementById('modalDuration').innerText = '⏱ ' + video.duration;
  document.getElementById('modalChannel').innerText = '📺 ' + (video.channel || 'Kênh mới');
  document.getElementById('modalGenre').innerText = (video.genre || 'Review').toUpperCase();
  document.getElementById('modalTitle').innerText = video.title;
  document.getElementById('modalDescLabel').innerText = '📖 Mô Tả Video Chi Tiết (đang tải mô tả gốc YouTube...)';
  document.getElementById('modalSynopsis').className = 'yt-desc-content';
  document.getElementById('modalSynopsis').innerHTML = formatYouTubeRichText(video.desc || 'Đang tải mô tả chi tiết từ YouTube...');
  document.getElementById('modalToggleDescBtn').style.display = 'none';
  document.getElementById('modalCopyDescBtn').style.display = 'none';
  document.getElementById('modalYtTagsWrap').style.display = 'none';
  document.getElementById('modalYtStatsBar').style.display = 'none';
  document.getElementById('modalYtStatsBar').innerHTML = '';
  renderModalYtSyncAlert();
  if (typeof renderVideoModalChannelCard === 'function') {
    renderVideoModalChannelCard(video.channel || 'Kênh mới', video.channelId || '');
  }

  document.getElementById('modalHeroImg').src = safeHttpUrl(video.thumb_high || video.thumb, '');
  document.getElementById('modalYtLink').href = safeHttpUrl(video.link, '#');

  document.getElementById('modalHeroBox').style.display = 'block';
  document.getElementById('modalPlayerBox').style.display = 'none';
  document.getElementById('modalIframe').src = '';
  document.getElementById('playerBtnText').innerText = '▶ Xem Trước Trên Web';

  // Reset Comments UI
  const searchInp = document.getElementById('modalCommentSearchInput');
  if (searchInp) searchInp.value = '';
  document.getElementById('commentSortRelevanceBtn')?.classList.toggle('active', currentCommentOrder === 'relevance');
  document.getElementById('commentSortTimeBtn')?.classList.toggle('active', currentCommentOrder === 'time');
  document.getElementById('modalCommentsHeading').innerText = '💬 Bình Luận YouTube';
  document.getElementById('modalCommentsLoadedBadge').innerText = '';
  document.getElementById('modalCommentsAuthBanner').style.display = 'none';
  document.getElementById('modalCommentsAuthBanner').innerHTML = '';
  document.getElementById('modalCommentsStatus').innerHTML = '⏳ Đang tải mô tả &amp; bình luận từ YouTube...';
  document.getElementById('modalCommentsList').innerHTML = '';
  document.getElementById('modalCommentsFooter').innerHTML = '';

  // Favorite button & Category in Video Modal (per-repository!)
  const videoRepoKey = video._repoKey || currentRepo;
  const isFav = isItemFavorited(video.vid_id, videoRepoKey);
  const favText = document.getElementById('videoModalFavText');
  if (favText) favText.innerText = isFav ? '💔 Bỏ Khỏi Tủ Sách' : '❤️ Lưu Vào Tủ Sách';
  const favRow = document.getElementById('videoModalFavCatRow');
  if (favRow) favRow.style.display = isFav ? 'flex' : 'none';
  if (isFav) {
    const catId = getFavItemCategory(video.vid_id, video);
    populateFavCatSelect(document.getElementById('videoModalFavCatSelect'), catId);
  }

  document.getElementById('modalVideoOverlay').classList.add('active');
  document.body.style.overflow = 'hidden';

  const modalScrollBox = document.querySelector('#modalVideoOverlay .modal-container');
  if (modalScrollBox) modalScrollBox.scrollTop = 0;
  const modalBodyBox = document.querySelector('#modalVideoOverlay .modal-video-body');
  if (modalBodyBox) modalBodyBox.scrollTop = 0;

  // Immediate fast story card render (re-runs with full YT desc & comments + AniList once loaded!)
  refreshModalStoryCard(!video.vid_id);

  if (video.vid_id) {
    loadVideoModalYouTubeData(video.vid_id, currentVideoModalSessionId, false);
  } else {
    document.getElementById('modalDescLabel').innerText = '📖 Tóm Tắt Cốt Truyện:';
    document.getElementById('modalCommentsStatus').innerText = 'Video này không có YouTube Video ID hợp lệ.';
  }
}

function toggleVideoPlayer(startSeconds = 0) {
  const hero = document.getElementById('modalHeroBox');
  const player = document.getElementById('modalPlayerBox');
  const iframe = document.getElementById('modalIframe');
  const btnText = document.getElementById('playerBtnText');
  if (!currentVideoObj || !currentVideoObj.vid_id) return;

  if (player.style.display === 'none' || startSeconds > 0) {
    hero.style.display = 'none';
    player.style.display = 'block';
    const startParam = startSeconds > 0 ? `&start=${Math.floor(startSeconds)}` : '';
    iframe.src = `https://www.youtube-nocookie.com/embed/${currentVideoObj.vid_id}?autoplay=1${startParam}`;
    btnText.innerText = 'Ẩn Trình Phát';
  } else {
    hero.style.display = 'block';
    player.style.display = 'none';
    iframe.src = '';
    btnText.innerText = '▶ Xem Trước Trên Web';
  }
}

function jumpVideoPlayerTo(seconds) {
  if (!currentVideoObj || !currentVideoObj.vid_id) return;
  toggleVideoPlayer(seconds);
  const container = document.querySelector('#modalVideoOverlay .modal-container');
  if (container) container.scrollTo({ top: 0, behavior: 'smooth' });
  const bodyBox = document.querySelector('#modalVideoOverlay .modal-video-body');
  if (bodyBox) bodyBox.scrollTo({ top: 0, behavior: 'smooth' });
  showToast(`⏩ Đã tua tới mốc ${formatDurationSec(seconds)}`, '⏱️');
}

function closeVideoModal(e) {
  currentVideoModalSessionId++;
  stopLoadingAllCommentsFlag = true;
  isLoadingAllComments = false;
  disconnectModalCommentsObserver();
  document.getElementById('modalVideoOverlay').classList.remove('active');
  if (!document.querySelector('.modal-overlay.active')) document.body.style.overflow = '';
  document.getElementById('modalIframe').src = '';
}

function formatViNumber(num) {
  const n = Number(num);
  if (!Number.isFinite(n)) return '0';
  return n.toLocaleString('vi-VN');
}

function formatYtDateVi(isoStr) {
  if (!isoStr) return '';
  try {
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return '';
    const diffSec = Math.max(0, Math.floor((Date.now() - d.getTime()) / 1000));
    if (diffSec < 60) return 'vừa xong';
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)} phút trước`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} giờ trước`;
    if (diffSec < 2592000) return `${Math.floor(diffSec / 86400)} ngày trước`;
    if (diffSec < 31536000) return `${Math.floor(diffSec / 2592000)} tháng trước`;
    return `${Math.floor(diffSec / 31536000)} năm trước`;
  } catch(e) { return ''; }
}

function formatYtExactDate(isoStr) {
  if (!isoStr) return '';
  try {
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
  } catch(e) { return ''; }
}

function parseTimestampToSec(ts) {
  const parts = String(ts || '').split(':').map(n => parseInt(n, 10));
  if (parts.some(n => !Number.isFinite(n))) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

function formatYouTubeRichText(rawText) {
  const safe = escapeHtml(rawText || '');
  // 1. Auto-link http/https URLs cleanly
  const withLinks = safe.replace(/(https?:\/\/[^\s<]+)/g, url => {
    const cleanUrl = url.replace(/[.,;!?)]+$/, '');
    const trailing = url.slice(cleanUrl.length);
    return `<a href="${cleanUrl}" target="_blank" rel="noopener noreferrer" class="yt-rich-link">${cleanUrl}</a>${trailing}`;
  });
  // 2. Convert timestamps (e.g. 00:00, 12:34, 1:23:45, 104:08:48) outside links & HTML tags into clickable jump buttons
  return withLinks.replace(/(<a\b[^>]*>[\s\S]*?<\/a>|<[^>]+>)|(\b(?:\d{1,3}:)?[0-5]?\d:[0-5]\d\b)/g, (match, htmlTag, ts) => {
    if (htmlTag) return htmlTag;
    const sec = parseTimestampToSec(ts);
    return `<button type="button" class="yt-timestamp-btn" onclick="jumpVideoPlayerTo(${sec})" title="Tua trình phát tới ${ts}">${ts}</button>`;
  });
}

function renderVideoDescriptionFromYT(detail) {
  const statsBar = document.getElementById('modalYtStatsBar');
  const descLabel = document.getElementById('modalDescLabel');
  const descEl = document.getElementById('modalSynopsis');
  const toggleBtn = document.getElementById('modalToggleDescBtn');
  const copyBtn = document.getElementById('modalCopyDescBtn');
  const tagsWrap = document.getElementById('modalYtTagsWrap');

  currentVideoChannelId = detail.channelId || '';
  if (detail.channelTitle) {
    document.getElementById('modalChannel').innerText = '📺 ' + detail.channelTitle;
  }
  if (typeof updateVideoModalChannelFromYT === 'function') {
    updateVideoModalChannelFromYT(detail);
  }

  // Stats strip
  const pills = [];
  if (detail.viewCount !== null && detail.viewCount !== undefined) {
    pills.push(`<span class="yt-stat-pill">👁️ <strong>${formatViNumber(detail.viewCount)}</strong> lượt xem</span>`);
  }
  if (detail.likeCount !== null && detail.likeCount !== undefined) {
    pills.push(`<span class="yt-stat-pill">👍 <strong>${formatViNumber(detail.likeCount)}</strong> thích</span>`);
  }
  if (detail.commentCount !== null && detail.commentCount !== undefined) {
    currentCommentTotalEstimate = Number(detail.commentCount);
    pills.push(`<span class="yt-stat-pill">💬 <strong>${formatViNumber(detail.commentCount)}</strong> bình luận</span>`);
    document.getElementById('modalCommentsHeading').innerText = `💬 Bình Luận YouTube (${formatViNumber(detail.commentCount)})`;
  }
  if (detail.publishedAt) {
    pills.push(`<span class="yt-stat-pill" title="${escapeAttr(formatYtExactDate(detail.publishedAt))}">📅 Đăng: <strong>${escapeHtml(formatYtExactDate(detail.publishedAt))}</strong> (${escapeHtml(formatYtDateVi(detail.publishedAt))})</span>`);
  }
  if (pills.length > 0) {
    statsBar.innerHTML = pills.join('');
    statsBar.style.display = 'flex';
  }

  // Full description
  const fullDesc = (detail.description || '').trim();
  currentVideoFullDescText = fullDesc || (currentVideoObj ? currentVideoObj.desc : '') || 'Video này không có mô tả trên YouTube.';
  descLabel.innerText = fullDesc ? '📖 Mô Tả Đầy Đủ Từ YouTube (Bấm mốc giờ để tua nhanh):' : '📖 Mô Tả Video:';
  descEl.innerHTML = formatYouTubeRichText(currentVideoFullDescText);

  const isLong = currentVideoFullDescText.split('\n').length > 6 || currentVideoFullDescText.length > 380;
  currentVideoDescExpanded = !isLong;
  descEl.classList.toggle('collapsed', isLong);
  toggleBtn.style.display = isLong ? 'inline-flex' : 'none';
  toggleBtn.innerText = '▼ Xem toàn bộ mô tả';
  copyBtn.style.display = fullDesc ? 'inline-flex' : 'none';

  // Tags
  const tags = Array.isArray(detail.tags) ? detail.tags.slice(0, 14) : [];
  if (tags.length > 0) {
    tagsWrap.innerHTML = tags.map(t => `<span class="yt-tag-chip">#${escapeHtml(t)}</span>`).join('');
    tagsWrap.style.display = 'flex';
  } else {
    tagsWrap.style.display = 'none';
  }

  // Re-extract Story Title & Spam-Filtered Links now that real YT description is available!
  refreshModalStoryCard(true);
}

function toggleFullVideoDesc() {
  const descEl = document.getElementById('modalSynopsis');
  const toggleBtn = document.getElementById('modalToggleDescBtn');
  currentVideoDescExpanded = !currentVideoDescExpanded;
  descEl.classList.toggle('collapsed', !currentVideoDescExpanded);
  toggleBtn.innerText = currentVideoDescExpanded ? '▲ Thu gọn mô tả' : '▼ Xem toàn bộ mô tả';
}

function copyFullVideoDesc() {
  if (!currentVideoFullDescText) return;
  navigator.clipboard.writeText(currentVideoFullDescText).then(() => {
    showToast('📋 Đã copy toàn bộ mô tả video!', '📋');
  }).catch(() => {});
}

function renderVideoAuthPromptBox(reasonCode, customMsg) {
  const banner = document.getElementById('modalCommentsAuthBanner');
  if (!banner) return;
  const needScope = reasonCode === 'insufficient_scope';
  const titleText = needScope
    ? '🔐 Cần cấp thêm quyền đọc bình luận (hoặc dán YouTube API Key để dùng VĨNH VIỄN không cần đăng nhập lại!)'
    : '🔑 Cài YouTube API Key 1 lần để xem Mô tả & Tất cả bình luận VĨNH VIỄN (không bao giờ hỏi đăng nhập nữa!)';

  banner.style.display = 'block';
  banner.innerHTML = `
    <div class="yt-apikey-card">
      <div style="font-weight:800; color:var(--ink-primary); font-size:0.88rem; margin-bottom:6px;">${titleText}</div>
      ${customMsg ? `<div style="font-size:0.78rem; color:var(--accent-warning, #d0a215); margin-bottom:8px;">ℹ️ ${escapeHtml(customMsg)}</div>` : ''}
      <div style="font-size:0.8rem; color:var(--text-secondary); line-height:1.55;">
        <strong>Cách 1 (Khuyên dùng — Vĩnh viễn 0 lần đăng nhập):</strong> Vào
        <a href="https://console.cloud.google.com/apis/credentials?project=huy-truyen" target="_blank" rel="noopener" class="yt-rich-link">Google Cloud Credentials (huy-truyen)</a>
        ➔ bấm <strong>+ Create Credentials → API Key</strong> (hoặc mở khóa cũ và thêm quyền <em>YouTube Data API v3</em>) ➔ dán vào ô dưới đây (tự lưu lên Cloud cho mọi máy):
      </div>
      <div class="yt-apikey-row">
        <input type="text" id="modalYtApiKeyInput" class="yt-apikey-input" placeholder="Dán YouTube API Key (AIzaSy...) vào đây..." value="${escapeAttr(ytPublicApiKey)}">
        <button type="button" class="btn-action-hero highlight" style="padding:8px 14px; font-size:0.8rem;" onclick="saveAndVerifyYtPublicApiKey('modalYtApiKeyInput')">💾 Lưu &amp; Tải Ngay</button>
      </div>
      <div style="margin-top:10px; padding-top:10px; border-top:1px solid var(--border-subtle); display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap;">
        <span style="font-size:0.78rem; color:var(--text-muted);">Hoặc dùng tạm tài khoản Google (sẽ hỏi lại sau ~1 tiếng):</span>
        <button type="button" class="btn-action-hero" style="padding:6px 12px; font-size:0.78rem;" onclick="connectGoogleForVideoModal(${needScope ? 'true' : 'false'})">
          🔐 ${needScope ? 'Cấp quyền đọc bình luận Google' : 'Đăng nhập Google tạm thời'}
        </button>
      </div>
    </div>
  `;
}

async function connectGoogleForVideoModal(forceConsent = false) {
  const ok = await signInWithGoogleYouTube(forceConsent);
  if (ok && currentVideoObj && currentVideoObj.vid_id) {
    loadVideoModalYouTubeData(currentVideoObj.vid_id, currentVideoModalSessionId, true);
  }
}

async function reloadCurrentVideoYouTubeData(forceRefresh = true) {
  if (!currentVideoObj || !currentVideoObj.vid_id) return;
  loadVideoModalYouTubeData(currentVideoObj.vid_id, currentVideoModalSessionId, forceRefresh);
}

async function loadVideoModalYouTubeData(vidId, sessionId, forceRefresh = false) {
  if (!vidId || sessionId !== currentVideoModalSessionId) return;

  const statusEl = document.getElementById('modalCommentsStatus');
  const authBanner = document.getElementById('modalCommentsAuthBanner');
  authBanner.style.display = 'none';

  // 1. Fetch full video details (description, views, likes, commentCount, tags)
  let detailLoaded = false;
  if (!forceRefresh && ytVideoDetailCache.has(vidId)) {
    renderVideoDescriptionFromYT(ytVideoDetailCache.get(vidId));
    detailLoaded = true;
  } else {
    try {
      const res = await ytApiFetchPublic('videos', { part: 'snippet,statistics', id: vidId });
      if (sessionId !== currentVideoModalSessionId) return;
      if (res && res.items && res.items.length > 0) {
        const item = res.items[0];
        const sn = item.snippet || {};
        const st = item.statistics || {};
        const detail = {
          description: sn.description || '',
          publishedAt: sn.publishedAt || '',
          channelId: sn.channelId || '',
          channelTitle: sn.channelTitle || '',
          tags: Array.isArray(sn.tags) ? sn.tags : [],
          viewCount: st.viewCount !== undefined ? Number(st.viewCount) : null,
          likeCount: st.likeCount !== undefined ? Number(st.likeCount) : null,
          commentCount: st.commentCount !== undefined ? Number(st.commentCount) : null
        };
        ytVideoDetailCache.set(vidId, detail);
        renderVideoDescriptionFromYT(detail);
        detailLoaded = true;
      } else {
        document.getElementById('modalDescLabel').innerText = '📖 Mô Tả Video (video có thể ở chế độ riêng tư/đã ẩn):';
        refreshModalStoryCard(true);
      }
    } catch (err) {
      if (sessionId !== currentVideoModalSessionId) return;
      document.getElementById('modalDescLabel').innerText = '📖 Tóm Tắt Sẵn Có (chưa kết nối được mô tả gốc YouTube):';
      refreshModalStoryCard(true);
      if (err && (err.reason === 'auth_needed' || err.reason === 'api_disabled' || err.httpStatus === 401 || err.httpStatus === 403)) {
        renderVideoAuthPromptBox(err.reason === 'insufficient_scope' ? 'insufficient_scope' : 'auth_needed', err.message);
        statusEl.innerHTML = '';
        return;
      }
    }
  }

  // 2. Fetch comments (cached or fresh page 1)
  const cacheKey = `${vidId}|${currentCommentOrder}`;
  if (!forceRefresh && ytVideoCommentsCache.has(cacheKey)) {
    const cached = ytVideoCommentsCache.get(cacheKey);
    currentCommentThreads = cached.threads.slice();
    currentCommentNextPageToken = cached.nextPageToken || '';
    if (cached.commentsDisabled) {
      statusEl.innerHTML = '🔕 Chủ kênh đã tắt bình luận cho video này.';
      document.getElementById('modalCommentsList').innerHTML = '';
      document.getElementById('modalCommentsFooter').innerHTML = '';
      disconnectModalCommentsObserver();
      return;
    }
    statusEl.innerHTML = '';
    renderCommentsList();
    refreshModalStoryCard(true);
    return;
  }

  currentCommentThreads = [];
  currentCommentNextPageToken = '';
  await loadVideoCommentsPage(vidId, sessionId, true);
}

async function loadVideoCommentsPage(vidId, sessionId, isFirstPage = false) {
  if (!vidId || sessionId !== currentVideoModalSessionId || isLoadingComments) return false;
  isLoadingComments = true;

  const statusEl = document.getElementById('modalCommentsStatus');
  if (isFirstPage) {
    statusEl.innerHTML = '⏳ Đang tải bình luận từ YouTube...';
  }
  renderCommentsFooter();

  try {
    const params = {
      part: 'snippet,replies',
      videoId: vidId,
      maxResults: '100',
      order: currentCommentOrder,
      textFormat: 'plainText'
    };
    if (!isFirstPage && currentCommentNextPageToken) {
      params.pageToken = currentCommentNextPageToken;
    }

    const res = await ytApiFetchPublic('commentThreads', params);
    if (sessionId !== currentVideoModalSessionId) {
      isLoadingComments = false;
      return false;
    }

    const items = Array.isArray(res.items) ? res.items : [];
    const seenIds = new Set(currentCommentThreads.map(t => t.id));
    const newlyAddedThreads = [];
    items.forEach(item => {
      if (!item || !item.id || seenIds.has(item.id)) return;
      seenIds.add(item.id);
      const top = item.snippet && item.snippet.topLevelComment && item.snippet.topLevelComment.snippet || {};
      const inlineReplies = ((item.replies && item.replies.comments) || []).map(rc => {
        const rs = rc.snippet || {};
        return {
          id: rc.id,
          author: rs.authorDisplayName || 'Người xem',
          authorAvatar: rs.authorProfileImageUrl || '',
          authorChannelId: (rs.authorChannelId && rs.authorChannelId.value) || '',
          text: rs.textOriginal || rs.textDisplay || '',
          likeCount: Number(rs.likeCount) || 0,
          publishedAt: rs.publishedAt || '',
          updatedAt: rs.updatedAt || ''
        };
      });
      const threadObj = {
        id: item.id,
        author: top.authorDisplayName || 'Người xem',
        authorAvatar: top.authorProfileImageUrl || '',
        authorChannelId: (top.authorChannelId && top.authorChannelId.value) || '',
        text: top.textOriginal || top.textDisplay || '',
        likeCount: Number(top.likeCount) || 0,
        publishedAt: top.publishedAt || '',
        updatedAt: top.updatedAt || '',
        totalReplyCount: Number(item.snippet && item.snippet.totalReplyCount) || inlineReplies.length,
        replies: inlineReplies,
        allRepliesLoaded: inlineReplies.length >= (Number(item.snippet && item.snippet.totalReplyCount) || 0),
        repliesExpanded: false,
        loadingReplies: false
      };
      currentCommentThreads.push(threadObj);
      newlyAddedThreads.push(threadObj);
    });

    currentCommentNextPageToken = res.nextPageToken || '';
    const cacheKey = `${vidId}|${currentCommentOrder}`;
    ytVideoCommentsCache.set(cacheKey, {
      threads: currentCommentThreads.slice(),
      nextPageToken: currentCommentNextPageToken,
      commentsDisabled: false
    });

    statusEl.innerHTML = '';
    isLoadingComments = false;

    if (!isFirstPage && !currentCommentSearchQuery && newlyAddedThreads.length > 0 && document.querySelector('#modalCommentsList .yt-comment-card')) {
      appendCommentCardsToDom(newlyAddedThreads);
      updateCommentsLoadedBadge();
      renderCommentsFooter();
    } else {
      renderCommentsList();
    }

    if (isFirstPage) {
      refreshModalStoryCard(true);
      maybeAutoTriggerModalAiScan(sessionId);
    }

    // If user is searching comments and current hits are sparse, auto-deepen up to 3 pages seamlessly
    if (currentCommentSearchQuery && currentCommentNextPageToken && modalCommentsSearchDeepenCount < 3) {
      const matchCount = getVisibleFilteredComments().length;
      if (matchCount < 5) {
        modalCommentsSearchDeepenCount++;
        setTimeout(() => {
          if (sessionId === currentVideoModalSessionId && currentCommentSearchQuery && currentCommentNextPageToken) {
            loadMoreVideoComments();
          }
        }, 120);
      }
    }

    return Boolean(currentCommentNextPageToken);
  } catch (err) {
    isLoadingComments = false;
    if (sessionId !== currentVideoModalSessionId) return false;
    const cacheKey = `${vidId}|${currentCommentOrder}`;
    if (err && err.reason === 'comments_disabled') {
      ytVideoCommentsCache.set(cacheKey, { threads: [], nextPageToken: '', commentsDisabled: true });
      statusEl.innerHTML = '🔕 Chủ kênh đã tắt bình luận cho video này.';
      document.getElementById('modalCommentsList').innerHTML = '';
      document.getElementById('modalCommentsFooter').innerHTML = '';
      disconnectModalCommentsObserver();
      return false;
    }
    if (err && (err.reason === 'insufficient_scope' || err.reason === 'auth_needed' || err.reason === 'api_disabled' || err.httpStatus === 401 || err.httpStatus === 403)) {
      renderVideoAuthPromptBox(err.reason === 'insufficient_scope' ? 'insufficient_scope' : 'auth_needed', err.message);
      statusEl.innerHTML = '';
      renderCommentsFooter();
      return false;
    }
    statusEl.innerHTML = `<span style="color:var(--accent-danger);">⚠️ Không tải được bình luận: ${escapeHtml(err && err.message || 'Lỗi mạng')}</span>`;
    renderCommentsFooter();
    return false;
  }
}

async function loadMoreVideoComments() {
  if (!currentVideoObj || !currentVideoObj.vid_id || !currentCommentNextPageToken || isLoadingComments) return;
  await loadVideoCommentsPage(currentVideoObj.vid_id, currentVideoModalSessionId, false);
}

async function loadAllVideoComments() {
  if (!currentVideoObj || !currentVideoObj.vid_id || isLoadingAllComments) return;
  const vidId = currentVideoObj.vid_id;
  const sessionId = currentVideoModalSessionId;
  isLoadingAllComments = true;
  stopLoadingAllCommentsFlag = false;
  renderCommentsFooter();

  let safetyPages = 0;
  while (!stopLoadingAllCommentsFlag && sessionId === currentVideoModalSessionId && currentCommentNextPageToken && safetyPages < 40) {
    safetyPages++;
    const hasMore = await loadVideoCommentsPage(vidId, sessionId, false);
    if (!hasMore) break;
    await new Promise(r => setTimeout(r, 120));
  }

  if (sessionId === currentVideoModalSessionId) {
    isLoadingAllComments = false;
    renderCommentsFooter();
  }
}

function stopLoadingAllComments() {
  stopLoadingAllCommentsFlag = true;
}

function setCommentSortOrder(order) {
  if (order !== 'relevance' && order !== 'time') return;
  if (currentCommentOrder === order) return;
  currentCommentOrder = order;
  stopLoadingAllCommentsFlag = true;
  isLoadingAllComments = false;
  disconnectModalCommentsObserver();
  modalCommentsSearchDeepenCount = 0;
  document.getElementById('commentSortRelevanceBtn')?.classList.toggle('active', order === 'relevance');
  document.getElementById('commentSortTimeBtn')?.classList.toggle('active', order === 'time');
  if (currentVideoObj && currentVideoObj.vid_id) {
    loadVideoModalYouTubeData(currentVideoObj.vid_id, currentVideoModalSessionId, false);
  }
}

function filterLoadedComments(query) {
  currentCommentSearchQuery = (query || '').trim().toLowerCase();
  modalCommentsSearchDeepenCount = 0;
  renderCommentsList();
  if (currentCommentSearchQuery && currentCommentNextPageToken && getVisibleFilteredComments().length < 5) {
    modalCommentsSearchDeepenCount++;
    loadMoreVideoComments();
  }
}

function updateSingleCommentCardInDom(th) {
  const listEl = document.getElementById('modalCommentsList');
  if (!listEl || !th) return false;
  const cards = listEl.querySelectorAll('.yt-comment-card[data-thread-id]');
  for (let i = 0; i < cards.length; i++) {
    if (cards[i].dataset.threadId === th.id) {
      const tmp = document.createElement('div');
      tmp.innerHTML = buildSingleCommentCardHtml(th).trim();
      if (tmp.firstElementChild) {
        cards[i].replaceWith(tmp.firstElementChild);
        return true;
      }
    }
  }
  return false;
}

async function toggleCommentReplies(threadId) {
  const th = currentCommentThreads.find(t => t.id === threadId);
  if (!th) return;

  if (th.repliesExpanded) {
    th.repliesExpanded = false;
    if (!updateSingleCommentCardInDom(th)) renderCommentsList();
    return;
  }

  th.repliesExpanded = true;
  if (!th.allRepliesLoaded && th.totalReplyCount > th.replies.length) {
    th.loadingReplies = true;
    if (!updateSingleCommentCardInDom(th)) renderCommentsList();
    const sessionId = currentVideoModalSessionId;
    try {
      const fetched = [];
      let pageTok = '';
      let guard = 0;
      do {
        guard++;
        const params = { part: 'snippet', parentId: threadId, maxResults: '100', textFormat: 'plainText' };
        if (pageTok) params.pageToken = pageTok;
        const res = await ytApiFetchPublic('comments', params);
        if (sessionId !== currentVideoModalSessionId) return;
        (res.items || []).forEach(rc => {
          const rs = rc.snippet || {};
          fetched.push({
            id: rc.id,
            author: rs.authorDisplayName || 'Người xem',
            authorAvatar: rs.authorProfileImageUrl || '',
            authorChannelId: (rs.authorChannelId && rs.authorChannelId.value) || '',
            text: rs.textOriginal || rs.textDisplay || '',
            likeCount: Number(rs.likeCount) || 0,
            publishedAt: rs.publishedAt || '',
            updatedAt: rs.updatedAt || ''
          });
        });
        pageTok = res.nextPageToken || '';
      } while (pageTok && guard < 10);

      th.replies = fetched;
      th.allRepliesLoaded = true;
    } catch (err) {
      showToast('⚠️ Không tải thêm được phản hồi: ' + (err.message || ''), '⚠️');
    } finally {
      th.loadingReplies = false;
    }
  }
  if (!updateSingleCommentCardInDom(th)) renderCommentsList();
  // Re-check story extraction in case expanded replies revealed story name/link!
  refreshModalStoryCard(true);
}

function renderCommentAvatarHtml(avatarUrl, authorName) {
  const initial = escapeHtml((authorName || '?').trim().charAt(0).toUpperCase() || '?');
  if (avatarUrl) {
    return `<img class="yt-comment-avatar" src="${escapeAttr(avatarUrl)}" loading="lazy" alt="${initial}" onerror="this.outerHTML='<div class=yt-comment-avatar>${initial}</div>'">`;
  }
  return `<div class="yt-comment-avatar">${initial}</div>`;
}

function getVisibleFilteredComments() {
  const q = currentCommentSearchQuery;
  if (!q) return currentCommentThreads;
  return currentCommentThreads.filter(t => {
    const inTop = (t.author + ' ' + t.text).toLowerCase().includes(q);
    const inRep = (t.replies || []).some(r => (r.author + ' ' + r.text).toLowerCase().includes(q));
    return inTop || inRep;
  });
}

function updateCommentsLoadedBadge() {
  const badgeEl = document.getElementById('modalCommentsLoadedBadge');
  if (!badgeEl) return;
  const q = currentCommentSearchQuery;
  const visible = getVisibleFilteredComments();
  const totalTxt = currentCommentTotalEstimate !== null ? ` / ${formatViNumber(currentCommentTotalEstimate)}` : '';
  badgeEl.innerText = currentCommentThreads.length > 0
    ? (q ? `Khớp ${visible.length} trong ${currentCommentThreads.length} bình luận đã tải` : `Đã tải ${currentCommentThreads.length}${totalTxt}`)
    : '';
}

function buildSingleCommentCardHtml(th) {
  const isOwner = Boolean(currentVideoChannelId && th.authorChannelId === currentVideoChannelId);
  const editedTag = th.updatedAt && th.publishedAt && th.updatedAt !== th.publishedAt ? ' (đã chỉnh sửa)' : '';
  const replyBtnHtml = th.totalReplyCount > 0
    ? `<button type="button" class="yt-replies-toggle-btn" onclick="toggleCommentReplies('${escapeAttr(th.id)}')">
        ${th.repliesExpanded ? '▲ Ẩn' : '💬 Xem'} ${th.totalReplyCount} phản hồi
      </button>`
    : '';

  let repliesBlockHtml = '';
  if (th.repliesExpanded) {
    if (th.loadingReplies) {
      repliesBlockHtml = `<div class="yt-replies-list"><div style="font-size:0.78rem; color:var(--primary);">⏳ Đang tải toàn bộ ${th.totalReplyCount} phản hồi...</div></div>`;
    } else {
      repliesBlockHtml = `<div class="yt-replies-list">` + (th.replies || []).map(rp => {
        const rpOwner = Boolean(currentVideoChannelId && rp.authorChannelId === currentVideoChannelId);
        return `
          <div class="yt-reply-card">
            ${renderCommentAvatarHtml(rp.authorAvatar, rp.author)}
            <div class="yt-comment-body">
              <div class="yt-comment-meta">
                <span class="yt-comment-author">${escapeHtml(rp.author)}</span>
                ${rpOwner ? '<span class="yt-comment-owner-badge">✓ Chủ kênh</span>' : ''}
                <span class="yt-comment-time" title="${escapeAttr(formatYtExactDate(rp.publishedAt))}">${escapeHtml(formatYtDateVi(rp.publishedAt))}</span>
              </div>
              <div class="yt-comment-text">${formatYouTubeRichText(rp.text)}</div>
              ${rp.likeCount > 0 ? `<div class="yt-comment-footer"><span>👍 ${formatViNumber(rp.likeCount)}</span></div>` : ''}
            </div>
          </div>
        `;
      }).join('') + `</div>`;
    }
  }

  return `
    <div class="yt-comment-card" data-thread-id="${escapeAttr(th.id)}">
      ${renderCommentAvatarHtml(th.authorAvatar, th.author)}
      <div class="yt-comment-body">
        <div class="yt-comment-meta">
          <span class="yt-comment-author">${escapeHtml(th.author)}</span>
          ${isOwner ? '<span class="yt-comment-owner-badge">✓ Chủ kênh</span>' : ''}
          <span class="yt-comment-time" title="${escapeAttr(formatYtExactDate(th.publishedAt))}">${escapeHtml(formatYtDateVi(th.publishedAt))}${editedTag}</span>
        </div>
        <div class="yt-comment-text">${formatYouTubeRichText(th.text)}</div>
        <div class="yt-comment-footer">
          <span>👍 ${formatViNumber(th.likeCount)}</span>
          ${replyBtnHtml}
        </div>
        ${repliesBlockHtml}
      </div>
    </div>
  `;
}

function appendCommentCardsToDom(newThreads) {
  const listEl = document.getElementById('modalCommentsList');
  if (!listEl || !Array.isArray(newThreads) || newThreads.length === 0) return;
  const tmp = document.createElement('div');
  tmp.innerHTML = newThreads.map(buildSingleCommentCardHtml).join('');
  const frag = document.createDocumentFragment();
  while (tmp.firstElementChild) {
    frag.appendChild(tmp.firstElementChild);
  }
  listEl.appendChild(frag);
}

function renderCommentsList() {
  const listEl = document.getElementById('modalCommentsList');
  const statusEl = document.getElementById('modalCommentsStatus');
  if (!listEl) return;

  const q = currentCommentSearchQuery;
  const visible = getVisibleFilteredComments();
  updateCommentsLoadedBadge();

  if (currentCommentThreads.length === 0) {
    listEl.innerHTML = '';
    if (!statusEl.innerHTML) {
      statusEl.innerHTML = '💬 Video này chưa có bình luận nào.';
    }
    renderCommentsFooter();
    return;
  }

  if (visible.length === 0) {
    listEl.innerHTML = `<div style="padding:16px; text-align:center; color:var(--text-muted); font-size:0.86rem;">Không tìm thấy bình luận nào chứa "${escapeHtml(q)}" trong ${currentCommentThreads.length} bình luận đã tải.${currentCommentNextPageToken ? ' Đang tự động quét thêm bình luận...' : ''}</div>`;
    renderCommentsFooter();
    return;
  }

  listEl.innerHTML = visible.map(buildSingleCommentCardHtml).join('');
  renderCommentsFooter();
}

function getActiveVideoModalScrollRoot(overlay) {
  if (!overlay) return null;
  const modalBox = overlay.querySelector('.modal-container');
  const modalBody = overlay.querySelector('.modal-video-body');
  if (modalBody && modalBody.scrollHeight > modalBody.clientHeight + 2) {
    return modalBody;
  }
  return modalBox || modalBody || null;
}

function maybeTriggerModalCommentsInfiniteScroll() {
  const overlay = document.getElementById('modalVideoOverlay');
  if (!overlay || !overlay.classList.contains('active')) return;
  if (!currentVideoObj || !currentVideoObj.vid_id || isLoadingComments || !currentCommentNextPageToken) return;
  const scrollRoot = getActiveVideoModalScrollRoot(overlay);
  const sentinel = document.getElementById('modalCommentsInfiniteSentinel');
  if (!scrollRoot || !sentinel) return;
  const cRect = scrollRoot.getBoundingClientRect();
  const sRect = sentinel.getBoundingClientRect();
  if (sRect.top <= cRect.bottom + 380) {
    loadMoreVideoComments();
  }
}

function setupModalCommentsInfiniteScroll() {
  disconnectModalCommentsObserver();
  const overlay = document.getElementById('modalVideoOverlay');
  if (!overlay || !overlay.classList.contains('active')) return;
  const modalBox = overlay.querySelector('.modal-container');
  const modalBody = overlay.querySelector('.modal-video-body');
  const scrollRoot = getActiveVideoModalScrollRoot(overlay);
  const sentinel = document.getElementById('modalCommentsInfiniteSentinel');
  if (!scrollRoot) return;

  if (!modalCommentsScrollBound) {
    modalCommentsScrollBound = true;
    const onScroll = () => maybeTriggerModalCommentsInfiniteScroll();
    if (modalBox) modalBox.addEventListener('scroll', onScroll, { passive: true });
    if (modalBody) modalBody.addEventListener('scroll', onScroll, { passive: true });
  }

  if (!sentinel || !currentCommentNextPageToken) return;

  if (typeof IntersectionObserver !== 'undefined') {
    modalCommentsInfiniteObserver = new IntersectionObserver((entries) => {
      if (entries.some(e => e.isIntersecting)) {
        loadMoreVideoComments();
      }
    }, { root: scrollRoot, rootMargin: '380px 0px', threshold: 0.01 });
    modalCommentsInfiniteObserver.observe(sentinel);
  }
}

function renderCommentsFooter() {
  const footer = document.getElementById('modalCommentsFooter');
  if (!footer) return;

  const estTxt = currentCommentTotalEstimate ? ` / ${formatViNumber(currentCommentTotalEstimate)}` : '';
  if (isLoadingComments || isLoadingAllComments) {
    footer.innerHTML = `
      <div id="modalCommentsInfiniteSentinel" class="live-infinite-sentinel loading" style="width:100%;">
        <span class="live-inf-spinner"></span>
        <span>Đang tự động tải thêm bình luận trực tiếp... (đã có ${currentCommentThreads.length}${estTxt})</span>
      </div>
    `;
    return;
  }

  if (currentCommentNextPageToken) {
    footer.innerHTML = `
      <div id="modalCommentsInfiniteSentinel" class="live-infinite-sentinel" style="width:100%;">
        <span>↓ Cuộn xuống để tự tải tiếp bình luận... (đang hiện ${currentCommentThreads.length}${estTxt})</span>
      </div>
    `;
    setupModalCommentsInfiniteScroll();
  } else if (currentCommentThreads.length > 0) {
    disconnectModalCommentsObserver();
    footer.innerHTML = `
      <div id="modalCommentsInfiniteSentinel" class="live-infinite-sentinel" style="width:100%;">
        <span>✓ Đã hiển thị toàn bộ ${currentCommentThreads.length} bình luận gốc của video này.</span>
      </div>
    `;
  } else {
    disconnectModalCommentsObserver();
    footer.innerHTML = '';
  }
}

function toggleFavoriteVideoCurrent() {
  if (!currentVideoObj) return;
  const repoKey = currentVideoObj._repoKey || currentRepo;
  toggleFavVideo(null, currentVideoObj.vid_id, repoKey);
  const isFav = isItemFavorited(currentVideoObj.vid_id, repoKey);
  const favText = document.getElementById('videoModalFavText');
  if (favText) favText.innerText = isFav ? '💔 Bỏ Khỏi Tủ Sách' : '❤️ Lưu Vào Tủ Sách';
  const favRow = document.getElementById('videoModalFavCatRow');
  if (favRow) favRow.style.display = isFav ? 'flex' : 'none';
  if (isFav) {
    const catId = getFavItemCategory(currentVideoObj.vid_id, currentVideoObj);
    populateFavCatSelect(document.getElementById('videoModalFavCatSelect'), catId);
  }
}

// Comic Modal
let currentComicObj = null;
function openComicModal(comic) {
  currentComicObj = comic;
  document.getElementById('comicModalCover').src = safeHttpUrl(comic.cover, 'https://images.unsplash.com/photo-1544716278-ca5e3f4abd8c?w=400&q=80');
  document.getElementById('comicModalStatus').innerText = comic.status || 'Đang tiến hành';
  document.getElementById('comicModalChaps').innerText = '📖 ' + (comic.chapters || 0).toLocaleString() + ' chap';
  document.getElementById('comicModalRating').innerText = '⭐ ' + (comic.rating || 9.8);
  document.getElementById('comicModalTitle').innerText = comic.title;
  document.getElementById('comicModalAuthor').innerText = comic.author || 'Đang cập nhật';
  document.getElementById('comicModalUpdate').innerText = comic.last_update || 'Gần đây';
  document.getElementById('comicModalDesc').innerText = comic.desc || 'Tóm tắt cốt truyện đang được cập nhật.';
  document.getElementById('comicModalReadLink').href = safeHttpUrl(comic.read_url, '#');

  const genresContainer = document.getElementById('comicModalGenres');
  genresContainer.innerHTML = (comic.genres || []).map(g => `<span class="comic-genre-tag" style="padding:4px 8px; font-size:0.75rem;">${escapeHtml(g)}</span>`).join('');

  // Favorite & Category in Comic Modal (per-repository!)
  const comicRepoKey = comic._repoKey || currentRepo;
  const isFav = isItemFavorited(comic.id, comicRepoKey);
  const favText = document.getElementById('comicModalFavText');
  if (favText) favText.innerText = isFav ? '💔 Bỏ Khỏi Tủ Sách' : '❤️ Lưu Vào Tủ Sách';
  const favRow = document.getElementById('comicModalFavCatRow');
  if (favRow) favRow.style.display = isFav ? 'flex' : 'none';
  if (isFav) {
    const catId = getFavItemCategory(comic.id, comic);
    populateFavCatSelect(document.getElementById('comicModalFavCatSelect'), catId);
  }

  document.getElementById('modalComicOverlay').classList.add('active');
  document.body.style.overflow = 'hidden';
}

function closeComicModal(e) {
  document.getElementById('modalComicOverlay').classList.remove('active');
  if (!document.querySelector('.modal-overlay.active')) document.body.style.overflow = '';
}

function toggleFavoriteComicCurrent() {
  if (!currentComicObj) return;
  const repoKey = currentComicObj._repoKey || currentRepo;
  toggleFavComic(null, currentComicObj.id, repoKey);
  const isFav = isItemFavorited(currentComicObj.id, repoKey);
  const favText = document.getElementById('comicModalFavText');
  if (favText) favText.innerText = isFav ? '💔 Bỏ Khỏi Tủ Sách' : '❤️ Lưu Vào Tủ Sách';
  const favRow = document.getElementById('comicModalFavCatRow');
  if (favRow) favRow.style.display = isFav ? 'flex' : 'none';
  if (isFav) {
    const catId = getFavItemCategory(currentComicObj.id, currentComicObj);
    populateFavCatSelect(document.getElementById('comicModalFavCatSelect'), catId);
  }
}

// Favorite Handlers
function refreshCurrentRepoFavChipAndStats() {
  if (currentRepo === 'home' || !repoMeta[currentRepo]) return;
  const cnt = getRepoFavoritesCount(currentRepo);
  const favBtn = document.getElementById('favFilterBtn');
  if (favBtn) favBtn.innerText = `❤️ Yêu thích (${cnt})`;
}

function toggleFavVideo(e, vidId, repoKeyOverride = null) {
  if (e) e.stopPropagation();
  const targetRepoKey = (repoKeyOverride && repoKeyOverride !== 'all' && repoKeyOverride !== 'home' && repoMeta[repoKeyOverride])
    ? repoKeyOverride
    : (currentRepo && currentRepo !== 'home' ? currentRepo : getContentRepoKeys().find(k => getRepoData(k).some(it => it.vid_id === vidId)));

  let vObj = targetRepoKey ? getRepoData(targetRepoKey).find(item => item.vid_id === vidId) : null;
  if (!vObj) {
    vObj = getAllReposData().find(item => item.vid_id === vidId);
  }

  if (isItemFavorited(vidId, targetRepoKey)) {
    setItemFavorited(vidId, targetRepoKey, false);
    showToast(`Đã bỏ yêu thích khỏi ${targetRepoKey && repoMeta[targetRepoKey] ? repoMeta[targetRepoKey].name : 'tủ sách'}`, '💔');
  } else {
    setItemFavorited(vidId, targetRepoKey, true);
    const catId = getFavItemCategory(vidId, vObj || {});
    const allCats = getAllFavCategories();
    const catObj = allCats.find(c => c.id === catId) || { name: 'Mục Khác', icon: '📁' };
    const rName = targetRepoKey && repoMeta[targetRepoKey] ? ` (${repoMeta[targetRepoKey].name})` : '';
    showToast(`Đã lưu vào "${catObj.icon} ${catObj.name}"${rName}`, catObj.icon);
  }
  updateNavBadges();
  if (typeof renderChannelRail === 'function') renderChannelRail();
  refreshCurrentRepoFavChipAndStats();
  if (currentRepo !== 'home' && !showOnlyFav) setupRepoControls();
  renderCurrentRepo();
}

function toggleFavComic(e, comicId, repoKeyOverride = null) {
  if (e) e.stopPropagation();
  const targetRepoKey = (repoKeyOverride && repoKeyOverride !== 'all' && repoKeyOverride !== 'home' && repoMeta[repoKeyOverride])
    ? repoKeyOverride
    : (currentRepo && currentRepo !== 'home' ? currentRepo : getContentRepoKeys().find(k => getRepoData(k).some(it => it.id === comicId)));

  let cObj = targetRepoKey ? getRepoData(targetRepoKey).find(item => item.id === comicId) : null;
  if (!cObj) {
    cObj = getAllReposData().find(item => item.id === comicId);
  }

  if (isItemFavorited(comicId, targetRepoKey)) {
    setItemFavorited(comicId, targetRepoKey, false);
    showToast(`Đã bỏ yêu thích khỏi ${targetRepoKey && repoMeta[targetRepoKey] ? repoMeta[targetRepoKey].name : 'tủ sách'}`, '💔');
  } else {
    setItemFavorited(comicId, targetRepoKey, true);
    const catId = getFavItemCategory(comicId, cObj || {});
    const allCats = getAllFavCategories();
    const catObj = allCats.find(c => c.id === catId) || { name: 'Mục Khác', icon: '📁' };
    const rName = targetRepoKey && repoMeta[targetRepoKey] ? ` (${repoMeta[targetRepoKey].name})` : '';
    showToast(`Đã lưu vào "${catObj.icon} ${catObj.name}"${rName}`, catObj.icon);
  }
  updateNavBadges();
  if (typeof renderChannelRail === 'function') renderChannelRail();
  refreshCurrentRepoFavChipAndStats();
  if (currentRepo !== 'home' && !showOnlyFav) setupRepoControls();
  renderCurrentRepo();
}

function toggleOnlyFavorites() {
  showOnlyFav = !showOnlyFav;
  if (showOnlyFav) {
    showOnlyUnsyncedYt = false;
    const ytBtn = document.getElementById('ytUnsyncedFilterBtn');
    if (ytBtn) ytBtn.classList.remove('active');
  }
  currentFavCategory = 'all';

  if (showOnlyFav) {
    // Strictly scope favorites to the current repository when inside a repo!
    if (currentRepo && currentRepo !== 'home' && currentRepo !== 'story_hub' && repoMeta[currentRepo]) {
      favRepoScope = currentRepo;
    } else {
      // From Homepage or Story Hub, pick the first repo that has favorites (or first repo) so favorites stay neatly separated by repo
      const keys = getContentRepoKeys();
      const firstWithFav = keys.find(k => getRepoFavoritesCount(k) > 0);
      favRepoScope = firstWithFav || keys[0] || 'all';
    }
  }

  document.querySelectorAll('.sidebar .nav-item').forEach(el => el.classList.remove('active'));
  document.querySelectorAll('.mobile-bottom-tab').forEach(el => el.classList.remove('active'));

  const heroBanner = document.querySelector('.repo-hero-banner');
  const statsContainer = document.getElementById('statsBarContainer');
  const controlHub = document.querySelector('.control-hub');
  const statusLine = document.querySelector('.status-line');
  const favContainer = document.getElementById('favCategoriesBarContainer');

  if (showOnlyFav) {
    const favNav = document.getElementById('nav-favorites');
    if (favNav) favNav.classList.add('active');
    const favMTab = document.getElementById('mTab-favorites');
    if (favMTab) favMTab.classList.add('active');

    if (heroBanner) heroBanner.style.display = 'none';
    if (statsContainer) statsContainer.style.display = 'none';
    if (controlHub) controlHub.style.display = 'flex';
    if (statusLine) statusLine.style.display = 'flex';
  } else {
    const repoNav = document.getElementById('nav-' + currentRepo);
    if (repoNav) repoNav.classList.add('active');
    const mTab = document.getElementById('mTab-' + currentRepo);
    if (mTab) mTab.classList.add('active');

    if (currentRepo === 'home' || currentRepo === 'story_hub') {
      if (heroBanner) heroBanner.style.display = 'none';
      if (statsContainer) statsContainer.style.display = 'none';
      if (controlHub) controlHub.style.display = 'none';
      if (statusLine) statusLine.style.display = 'none';
      if (favContainer) favContainer.style.display = 'none';
    } else {
      if (heroBanner) heroBanner.style.display = 'flex';
      if (statsContainer) statsContainer.style.display = 'flex';
      if (controlHub) controlHub.style.display = 'flex';
      if (statusLine) statusLine.style.display = 'flex';
    }
  }

  const favBtn = document.getElementById('favFilterBtn');
  if (favBtn) favBtn.classList.toggle('active', showOnlyFav);

  renderCurrentRepo();
  closeMobileSidebar();
  if (typeof closeChannelRailDrawer === 'function') closeChannelRailDrawer();
  updateDiscordTopbar();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function toggleFavFilter(btn) {
  showOnlyFav = !showOnlyFav;
  if (showOnlyFav) {
    showOnlyUnsyncedYt = false;
    const ytBtn = document.getElementById('ytUnsyncedFilterBtn');
    if (ytBtn) ytBtn.classList.remove('active');
  }
  currentFavCategory = 'all';
  // Inside a repo, clicking "❤️ Yêu thích" ALWAYS shows ONLY favorites of THIS repository!
  if (showOnlyFav && currentRepo && currentRepo !== 'home' && repoMeta[currentRepo]) {
    favRepoScope = currentRepo;
  }
  if (btn) btn.classList.toggle('active', showOnlyFav);

  document.querySelectorAll('.sidebar .nav-item').forEach(el => el.classList.remove('active'));
  const repoNav = document.getElementById('nav-' + currentRepo);
  if (repoNav) repoNav.classList.add('active');

  renderCurrentRepo();
}

// ================== DYNAMIC REPO MANAGER (CREATE / EDIT / DELETE) ==================
let editingRepoKey = null;
let selectedRepoType = 'video';
let selectedRepoIcon = '🎬';
let selectedRepoColor = '#3AA99F';

function openRepoManagerModal(editKey = null) {
  if (editKey === 'home') editKey = null;
  editingRepoKey = (editKey && repoMeta[editKey]) ? editKey : null;

  const titleEl = document.getElementById('repoManagerModalTitle');
  const subEl = document.getElementById('repoManagerModalSubtitle');
  const submitBtn = document.getElementById('repoManagerSubmitBtn');
  const deleteBtn = document.getElementById('repoManagerDeleteBtn');
  const typeGroup = document.getElementById('repoTypeSelectorGroup');
  const autoSyncLabel = document.getElementById('repoFormAutoSyncLabel');
  const picker = document.getElementById('repoFormYtPicker');
  if (picker) picker.classList.remove('open');

  const restoreBox = document.getElementById('restoreHiddenBuiltinsBox');

  if (editingRepoKey) {
    const m = repoMeta[editingRepoKey];
    titleEl.innerText = '⚙️ Cài Đặt Kho: ' + m.name;
    subEl.innerText = m.builtin
      ? 'Chỉnh sửa tên hiển thị, biểu tượng, màu sắc, liên kết YouTube Playlist hoặc ẩn/xóa kho này.'
      : 'Chỉnh sửa thông tin, liên kết YouTube Playlist hoặc xóa kho tự tạo này.';
    submitBtn.innerText = '💾 Lưu Thay Đổi';
    deleteBtn.style.display = 'inline-flex';
    deleteBtn.innerText = m.builtin ? '🗑️ Xóa / Ẩn Kho Này' : '🗑️ Xóa Kho Này';
    typeGroup.style.display = 'none';
    if (restoreBox) restoreBox.style.display = 'none';

    selectRepoManagerType(m.type === 'comic' ? 'comic' : 'video');
    document.getElementById('repoFormName').value = m.name || '';
    document.getElementById('repoFormSub').value = m.sub || '';
    document.getElementById('repoFormDesc').value = m.desc || '';
    document.getElementById('repoFormPlaylist').value = m.youtubePlaylistId || '';
    document.getElementById('repoFormAutoSync').checked = false;
    if (autoSyncLabel) autoSyncLabel.style.display = m.type === 'video' ? 'flex' : 'none';
    const extractCb = document.getElementById('repoFormAutoExtractStory');
    if (extractCb && window.HyuStoryExtractor) {
      extractCb.checked = window.HyuStoryExtractor.isRepoAutoExtractEnabled(m, editingRepoKey);
    }

    selectedRepoIcon = m.icon || (m.type === 'comic' ? '📚' : '🎬');
    selectedRepoColor = m.accent || '#3AA99F';
  } else {
    titleEl.innerText = '➕ Tạo Kho Nội Dung Mới';
    subEl.innerText = 'Tạo kho lưu trữ riêng trên web, tự hiện trên thanh bên & Đại Sảnh Trang Chủ và đồng bộ Cloud.';
    submitBtn.innerText = '✨ Tạo Kho Ngay';
    deleteBtn.style.display = 'none';
    typeGroup.style.display = 'block';

    // Show hidden builtin repos restore chips if user previously deleted any builtin repo
    if (restoreBox) {
      const hiddenList = (hiddenBuiltinRepos || []).filter(k => DEFAULT_REPO_META[k]);
      if (hiddenList.length > 0) {
        restoreBox.style.display = 'block';
        restoreBox.innerHTML = `
          <div style="font-weight:700; color:var(--primary); margin-bottom:4px;">♻️ Khôi phục kho mặc định đã xóa/ẩn:</div>
          <div>${hiddenList.map(k => {
            const bm = DEFAULT_REPO_META[k];
            return `<button type="button" class="restore-hidden-chip" onclick="restoreHiddenBuiltinRepo('${escapeAttr(k)}')">+ ${escapeHtml(bm.icon)} ${escapeHtml(bm.name)}</button>`;
          }).join('')}</div>
        `;
      } else {
        restoreBox.style.display = 'none';
      }
    }

    selectRepoManagerType('video');
    document.getElementById('repoFormName').value = '';
    document.getElementById('repoFormSub').value = '';
    document.getElementById('repoFormDesc').value = '';
    document.getElementById('repoFormPlaylist').value = '';
    document.getElementById('repoFormAutoSync').checked = true;
    if (autoSyncLabel) autoSyncLabel.style.display = 'flex';
    const extractCbNew = document.getElementById('repoFormAutoExtractStory');
    if (extractCbNew) extractCbNew.checked = true;

    selectedRepoIcon = '🎬';
    selectedRepoColor = '#3AA99F';
  }

  // Sync icon & color picker highlights
  document.querySelectorAll('#repoIconGrid .fav-icon-btn').forEach(btn => {
    btn.classList.toggle('active', btn.textContent.trim() === selectedRepoIcon);
  });
  const normalizedSelectedColor = String(selectedRepoColor || '').trim().toLowerCase();
  document.querySelectorAll('#repoColorGrid .color-swatch-btn').forEach(btn => {
    const dataColor = (btn.dataset && btn.dataset.color) ? btn.dataset.color.trim().toLowerCase() : '';
    const onclickAttr = (btn.getAttribute('onclick') || '').toLowerCase();
    const isMatch = dataColor
      ? (dataColor === normalizedSelectedColor)
      : onclickAttr.includes(normalizedSelectedColor);
    btn.classList.toggle('active', isMatch);
  });

  document.getElementById('repoManagerModal').classList.add('active');
  document.body.style.overflow = 'hidden';
  setTimeout(() => {
    const inp = document.getElementById('repoFormName');
    if (inp) inp.focus();
  }, 80);
}

function closeRepoManagerModal(e) {
  const modal = document.getElementById('repoManagerModal');
  if (modal) modal.classList.remove('active');
  if (!document.querySelector('.modal-overlay.active')) document.body.style.overflow = '';
}

function selectRepoManagerType(type) {
  selectedRepoType = type;
  const vCard = document.getElementById('repoTypeCard-video');
  const cCard = document.getElementById('repoTypeCard-comic');
  const ytGroup = document.getElementById('repoFormYtGroup');
  if (vCard) vCard.classList.toggle('active', type === 'video');
  if (cCard) cCard.classList.toggle('active', type === 'comic');
  if (ytGroup) ytGroup.style.display = type === 'video' ? 'block' : 'none';
}

function selectRepoIcon(btn, icon) {
  selectedRepoIcon = icon;
  document.querySelectorAll('#repoIconGrid .fav-icon-btn').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
}

function selectRepoColor(btn, color) {
  selectedRepoColor = color;
  document.querySelectorAll('#repoColorGrid .color-swatch-btn').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
}

async function toggleInlineYtPlaylistPicker() {
  const picker = document.getElementById('repoFormYtPicker');
  if (!picker) return;
  if (picker.classList.contains('open')) {
    picker.classList.remove('open');
    return;
  }
  picker.classList.add('open');

  if (!hasValidYouTubeToken()) {
    picker.innerHTML = `
      <div style="padding:12px; text-align:center;">
        <div style="font-size:0.82rem; color:var(--text-secondary); margin-bottom:10px;">
          Đăng nhập Google/YouTube để hiển thị toàn bộ Playlist (công khai &amp; riêng tư) của bạn:
        </div>
        <button type="button" class="btn-google-signin" style="padding:8px 16px; font-size:0.82rem;" onclick="signInAndOpenInlinePicker()">
          🔐 Đăng Nhập Google &amp; Tải Playlist
        </button>
      </div>
    `;
    return;
  }

  if (myYouTubePlaylists.length === 0) {
    picker.innerHTML = `<div style="padding:12px; color:var(--primary); font-size:0.82rem;">⏳ Đang tải danh sách phát từ YouTube...</div>`;
    await loadMyYouTubePlaylists(false);
  }
  renderInlineYtPlaylistPicker();
}

async function signInAndOpenInlinePicker() {
  const ok = await signInWithGoogleYouTube();
  if (ok) {
    await loadMyYouTubePlaylists(true);
    renderInlineYtPlaylistPicker();
  }
}

function renderInlineYtPlaylistPicker() {
  const picker = document.getElementById('repoFormYtPicker');
  if (!picker) return;
  if (myYouTubePlaylists.length === 0) {
    picker.innerHTML = `<div style="padding:10px; font-size:0.8rem; color:var(--text-muted);">Không tìm thấy danh sách phát nào trong tài khoản này.</div>`;
    return;
  }
  picker.innerHTML = myYouTubePlaylists.map(pl => {
    const privIcon = pl.privacy === 'private' ? '🔒' : (pl.privacy === 'unlisted' ? '🔗' : '🌐');
    return `
      <div class="yt-inline-item" onclick="pickInlineYtPlaylist('${escapeAttr(pl.id)}')">
        <span style="white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${privIcon} ${escapeHtml(pl.title)}</span>
        <span style="font-size:0.74rem; color:var(--primary); flex-shrink:0;">${pl.itemCount || 0} video</span>
      </div>
    `;
  }).join('');
}

function pickInlineYtPlaylist(plId) {
  const pl = myYouTubePlaylists.find(p => p.id === plId);
  const input = document.getElementById('repoFormPlaylist');
  if (input) input.value = plId;
  const nameInput = document.getElementById('repoFormName');
  if (pl && nameInput && !nameInput.value.trim()) {
    nameInput.value = pl.title;
  }
  const picker = document.getElementById('repoFormYtPicker');
  if (picker) picker.classList.remove('open');
  showToast('📺 Đã chọn playlist: ' + (pl ? pl.title : plId), '📺');
}

async function saveRepoManagerForm() {
  const name = document.getElementById('repoFormName').value.trim();
  if (!name) {
    alert('Vui lòng nhập tên kho!');
    return;
  }
  const sub = document.getElementById('repoFormSub').value.trim() || (selectedRepoType === 'comic' ? 'Kho truyện tranh tự tạo' : 'Kho video YouTube tự tạo');
  const desc = document.getElementById('repoFormDesc').value.trim() || sub;
  const rawPl = document.getElementById('repoFormPlaylist').value.trim();
  const playlistId = selectedRepoType === 'video' ? extractPlaylistId(rawPl) : '';
  const matchedPl = myYouTubePlaylists.find(p => p.id === playlistId);
  const autoSync = document.getElementById('repoFormAutoSync').checked;
  const autoExtractStory = Boolean(document.getElementById('repoFormAutoExtractStory')?.checked);

  let targetKey = editingRepoKey;

  if (editingRepoKey) {
    const existing = repoMeta[editingRepoKey];
    const patch = {
      name,
      sub,
      desc,
      icon: selectedRepoIcon,
      accent: selectedRepoColor,
      youtubePlaylistId: existing.type === 'video' ? playlistId : '',
      youtubePlaylistTitle: matchedPl ? matchedPl.title : (existing.youtubePlaylistId === playlistId ? (existing.youtubePlaylistTitle || '') : ''),
      autoExtractStory: existing.type === 'video' ? autoExtractStory : false
    };
    if (existing.builtin) {
      repoMetaOverrides[editingRepoKey] = { ...(repoMetaOverrides[editingRepoKey] || {}), ...patch };
    } else {
      customReposMeta[editingRepoKey] = { ...(customReposMeta[editingRepoKey] || {}), ...patch };
    }
    saveRepoMetaToStorageAndCloud();
    closeRepoManagerModal();
    showToast(`✅ Đã cập nhật kho "${name}"`, selectedRepoIcon);
    switchRepo(editingRepoKey);
  } else {
    targetKey = 'custom_' + Date.now();
    customReposMeta[targetKey] = {
      type: selectedRepoType,
      name,
      sub,
      desc,
      icon: selectedRepoIcon,
      accent: selectedRepoColor,
      unit: selectedRepoType === 'comic' ? 'truyện' : 'video',
      youtubePlaylistId: playlistId,
      youtubePlaylistTitle: matchedPl ? matchedPl.title : '',
      autoExtractStory: selectedRepoType === 'video' ? autoExtractStory : false,
      isShort: /short|clip|ngắn/i.test(name),
      createdAt: Date.now()
    };
    saveRepoMetaToStorageAndCloud();
    saveRepoData(targetKey, [], true);
    closeRepoManagerModal();
    showToast(`🎉 Đã tạo kho mới "${name}"!`, selectedRepoIcon);
    switchRepo(targetKey);
  }

  if (autoSync && playlistId && repoMeta[targetKey]?.type === 'video') {
    openYouTubeHub('yt-direct', targetKey);
    await syncPlaylistIntoRepo(playlistId, targetKey, matchedPl ? matchedPl.title : name);
  }
}

function confirmDeleteRepo(repoKey) {
  if (!repoKey || repoKey === 'home' || !repoMeta[repoKey]) return;
  const m = repoMeta[repoKey];
  const count = getRepoData(repoKey).length;

  if (m.builtin) {
    if (!confirm(`Bạn muốn XÓA/ẨN kho mặc định "${m.name}" (${count} mục) khỏi giao diện?\n(Bạn luôn có thể khôi phục lại bất cứ lúc nào trong nút "➕ Thêm Kho Mới").`)) return;
    if (!hiddenBuiltinRepos.includes(repoKey)) {
      hiddenBuiltinRepos.push(repoKey);
    }
  } else {
    if (!confirm(`Bạn có chắc muốn XÓA vĩnh viễn kho "${m.name}" (${count} mục)? Hành động này không thể hoàn tác.`)) return;
    delete customReposMeta[repoKey];
    delete cloudDataCache[repoKey];
    delete deletedItemIdsByRepo[repoKey];
    if (repoFavorites[repoKey]) {
      delete repoFavorites[repoKey];
      saveFavoritesToStorageAndCloud();
    }
    if (favRepoScope === repoKey) favRepoScope = 'all';
    try { localStorage.removeItem('hyu_repo_' + repoKey); } catch(e) {}
    if (window.HyuIdbStore) window.HyuIdbStore.del('repo:' + repoKey);
    saveDeletedItemIdsToStorageAndCloud();
    if (cloudDb) {
      cloudDb.ref('repos/' + repoKey).remove().catch(() => {});
    }
  }

  saveRepoMetaToStorageAndCloud();
  closeRepoManagerModal();
  showToast(`🗑️ Đã xóa kho "${m.name}"`, '🗑️');
  if (currentRepo === repoKey) {
    switchRepo('home');
  } else {
    renderCurrentRepo();
  }
}

function deleteEditingRepo() {
  if (!editingRepoKey) return;
  confirmDeleteRepo(editingRepoKey);
}

function restoreHiddenBuiltinRepo(repoKey) {
  if (!DEFAULT_REPO_META[repoKey]) return;
  hiddenBuiltinRepos = (hiddenBuiltinRepos || []).filter(k => k !== repoKey);
  saveRepoMetaToStorageAndCloud();
  closeRepoManagerModal();
  if (document.getElementById('deleteReposModal')?.classList.contains('active')) {
    renderDeleteReposModalList();
  }
  showToast(`♻️ Đã khôi phục kho "${DEFAULT_REPO_META[repoKey].name}"!`, '♻️');
  switchRepo(repoKey);
}

function openDeleteReposModal() {
  renderDeleteReposModalList();
  document.getElementById('deleteReposModal').classList.add('active');
  document.body.style.overflow = 'hidden';
}

function closeDeleteReposModal(e) {
  const modal = document.getElementById('deleteReposModal');
  if (modal) modal.classList.remove('active');
  if (!document.querySelector('.modal-overlay.active')) document.body.style.overflow = '';
}

function renderDeleteReposModalList() {
  const listEl = document.getElementById('deleteReposModalList');
  const restoreEl = document.getElementById('deleteReposRestoreSection');
  if (!listEl) return;

  const keys = getContentRepoKeys();
  if (keys.length === 0) {
    listEl.innerHTML = `<div style="text-align:center; padding:24px; color:var(--text-muted);">Hiện không còn kho nào. Bạn có thể tạo kho mới hoặc khôi phục kho mặc định bên dưới.</div>`;
  } else {
    listEl.innerHTML = keys.map(key => {
      const m = repoMeta[key];
      const count = getRepoData(key).length;
      const unit = m.unit || (m.type === 'comic' ? 'truyện' : 'video');
      return `
        <div class="del-repo-list-row">
          <div style="display:flex; align-items:center; gap:10px; min-width:0; flex:1;">
            <span style="font-size:1.4rem;">${escapeHtml(m.icon || '🎬')}</span>
            <div style="min-width:0;">
              <div style="font-weight:800; color:var(--ink-primary); font-size:0.92rem; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${escapeHtml(m.name)}</div>
              <div style="font-size:0.75rem; color:var(--text-muted);">${count.toLocaleString('vi-VN')} ${escapeHtml(unit)} • ${m.builtin ? 'Kho mặc định' : 'Kho tự tạo'}</div>
            </div>
          </div>
          <div style="display:flex; gap:6px; flex-shrink:0;">
            <button type="button" class="btn-action-hero" style="padding:6px 10px; font-size:0.76rem;" onclick="closeDeleteReposModal(); openRepoManagerModal('${escapeAttr(key)}')">⚙️ Sửa</button>
            <button type="button" class="btn-delete-mode active" style="padding:6px 12px; font-size:0.76rem;" onclick="confirmDeleteRepo('${escapeAttr(key)}'); renderDeleteReposModalList();">🗑️ Xóa</button>
          </div>
        </div>
      `;
    }).join('');
  }

  if (restoreEl) {
    const hiddenList = (hiddenBuiltinRepos || []).filter(k => DEFAULT_REPO_META[k]);
    if (hiddenList.length > 0) {
      restoreEl.style.display = 'block';
      restoreEl.innerHTML = `
        <div style="font-weight:700; color:var(--primary); margin-bottom:4px;">♻️ Khôi phục kho mặc định đã xóa/ẩn:</div>
        <div>${hiddenList.map(k => {
          const bm = DEFAULT_REPO_META[k];
          return `<button type="button" class="restore-hidden-chip" onclick="restoreHiddenBuiltinRepo('${escapeAttr(k)}')">+ ${escapeHtml(bm.icon)} ${escapeHtml(bm.name)}</button>`;
        }).join('')}</div>
      `;
    } else {
      restoreEl.style.display = 'none';
    }
  }
}

// ================== ITEM DELETE & BULK DELETE MODE ==================
let bulkDeleteMode = false;
let selectedDeleteIds = new Set();
let lastFilteredItemsForBulk = [];

function toggleBulkDeleteMode(forceState) {
  bulkDeleteMode = typeof forceState === 'boolean' ? forceState : !bulkDeleteMode;
  selectedDeleteIds.clear();
  const btn = document.getElementById('btnToggleDeleteMode');
  if (btn) btn.classList.toggle('active', bulkDeleteMode);
  renderCurrentRepo();
}

function renderBulkDeleteBar() {
  const container = document.getElementById('bulkDeleteBarContainer');
  if (!container) return;
  if (!bulkDeleteMode || (currentRepo === 'home' && !showOnlyFav)) {
    container.style.display = 'none';
    container.innerHTML = '';
    return;
  }

  const meta = repoMeta[currentRepo] || {};
  const unit = meta.type === 'comic' ? 'truyện' : 'video';
  const totalInRepo = showOnlyFav ? lastFilteredItemsForBulk.length : getRepoData(currentRepo).length;

  container.style.display = 'block';
  container.innerHTML = `
    <div class="bulk-delete-bar">
      <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
        <span style="font-size:1.25rem;">🗑️</span>
        <div>
          <strong style="color:var(--ink-primary); font-size:0.92rem;">Chế Độ Xóa Nhanh — Đã chọn <span style="color:var(--accent-danger, #d14d41);">${selectedDeleteIds.size}</span> ${unit}</strong>
          <div style="font-size:0.76rem; color:var(--text-secondary);">Nhấp vào từng thẻ bên dưới để đánh dấu chọn xóa nhiều mục cùng lúc</div>
        </div>
      </div>
      <div class="bulk-delete-actions">
        <button type="button" class="btn-action-hero" style="padding:7px 12px; font-size:0.78rem;" onclick="selectAllFilteredForDelete()">☑️ Chọn tất cả (${lastFilteredItemsForBulk.length})</button>
        ${selectedDeleteIds.size > 0 ? `<button type="button" class="btn-action-hero" style="padding:7px 12px; font-size:0.78rem;" onclick="clearDeleteSelection()">Bỏ chọn</button>` : ''}
        <button type="button" class="btn-delete-mode active" style="padding:7px 14px; font-size:0.8rem;" onclick="executeBulkDeleteSelected()">🗑️ Xóa đã chọn (${selectedDeleteIds.size})</button>
        ${!showOnlyFav && totalInRepo > 0 ? `<button type="button" class="btn-action-hero btn-danger-hero" style="padding:7px 12px; font-size:0.78rem;" onclick="clearAllItemsInCurrentRepo()">💣 Xóa sạch kho</button>` : ''}
        <button type="button" class="btn-action-hero" style="padding:7px 12px; font-size:0.78rem;" onclick="toggleBulkDeleteMode(false)">✕ Xong</button>
      </div>
    </div>
  `;
}

function toggleSelectForDelete(itemId) {
  if (!itemId) return;
  if (selectedDeleteIds.has(itemId)) selectedDeleteIds.delete(itemId);
  else selectedDeleteIds.add(itemId);
  renderCurrentRepo();
}

function selectAllFilteredForDelete() {
  lastFilteredItemsForBulk.forEach(x => { if (x.id) selectedDeleteIds.add(x.id); });
  renderCurrentRepo();
}

function clearDeleteSelection() {
  selectedDeleteIds.clear();
  renderCurrentRepo();
}

function removeItemFromRepoData(repoKey, idsToRemoveSet) {
  if (!repoKey || !repoMeta[repoKey]) return 0;
  const curData = getRepoData(repoKey);
  const nextData = curData.filter(item => {
    const id = item.vid_id || item.id;
    return !idsToRemoveSet.has(id);
  });
  const removed = curData.length - nextData.length;
  if (removed > 0) {
    // Remember deleted IDs so background Auto-Sync won't resurrect them
    const prevDel = new Set(deletedItemIdsByRepo[repoKey] || []);
    idsToRemoveSet.forEach(id => prevDel.add(id));
    deletedItemIdsByRepo[repoKey] = Array.from(prevDel);
    saveDeletedItemIdsToStorageAndCloud();

    saveRepoData(repoKey, nextData, true);
  }
  return removed;
}

function deleteSingleItem(e, itemId, repoKeyOverride = null) {
  if (e) e.stopPropagation();
  if (!itemId) return;

  // Locate target repo(s)
  let targetKey = repoKeyOverride && repoMeta[repoKeyOverride] ? repoKeyOverride : currentRepo;
  if (targetKey === 'home' || !repoMeta[targetKey]) {
    targetKey = getContentRepoKeys().find(k => getRepoData(k).some(it => (it.vid_id || it.id) === itemId));
  }
  if (!targetKey || !repoMeta[targetKey]) return;

  const list = getRepoData(targetKey);
  const found = list.find(it => (it.vid_id || it.id) === itemId);
  const label = found ? found.title : itemId;
  if (!confirm(`Xóa "${label.slice(0, 80)}" khỏi "${repoMeta[targetKey].name}"?`)) return;

  const idSet = new Set([itemId]);
  const removed = removeItemFromRepoData(targetKey, idSet);

  // Also remove from this repository's favorites if present
  if (isItemFavorited(itemId, targetKey)) {
    setItemFavorited(itemId, targetKey, false);
  }

  if (removed > 0) {
    setupRepoControls();
    renderCurrentRepo();
    updateNavBadges();
  if (typeof renderChannelRail === 'function') renderChannelRail();
    showToast('🗑️ Đã xóa khỏi kho & cập nhật Cloud!', '🗑️');
  }
}

function deleteCurrentVideoModalItem() {
  if (!currentVideoObj || !currentVideoObj.vid_id) return;
  const vidId = currentVideoObj.vid_id;
  const repoKey = currentVideoObj._repoKey || currentRepo;
  deleteSingleItem(null, vidId, repoKey);
  // Close modal if item was removed
  const stillExists = getRepoData(repoKey === 'home' ? 'manhua_review' : repoKey).some(v => v.vid_id === vidId);
  if (!stillExists) closeVideoModal();
}

function deleteCurrentComicModalItem() {
  if (!currentComicObj || !currentComicObj.id) return;
  const comicId = currentComicObj.id;
  const repoKey = currentComicObj._repoKey || currentRepo;
  deleteSingleItem(null, comicId, repoKey);
  const stillExists = getRepoData(repoKey === 'home' ? 'truyen_tranh' : repoKey).some(c => c.id === comicId);
  if (!stillExists) closeComicModal();
}

function executeBulkDeleteSelected() {
  if (selectedDeleteIds.size === 0) {
    alert('Hãy nhấp chọn ít nhất 1 mục để xóa!');
    return;
  }
  if (!confirm(`Bạn có chắc muốn XÓA ${selectedDeleteIds.size} mục đã chọn?`)) return;

  // Group selected IDs by repoKey
  const byRepo = {};
  lastFilteredItemsForBulk.forEach(x => {
    if (selectedDeleteIds.has(x.id)) {
      if (!byRepo[x.repoKey]) byRepo[x.repoKey] = new Set();
      byRepo[x.repoKey].add(x.id);
    }
  });

  let totalRemoved = 0;
  for (let rKey in byRepo) {
    totalRemoved += removeItemFromRepoData(rKey, byRepo[rKey]);
    byRepo[rKey].forEach(id => {
      if (isItemFavorited(id, rKey)) setItemFavorited(id, rKey, false);
    });
  }

  selectedDeleteIds.clear();
  bulkDeleteMode = false;
  const btn = document.getElementById('btnToggleDeleteMode');
  if (btn) btn.classList.remove('active');

  setupRepoControls();
  renderCurrentRepo();
  updateNavBadges();
  if (typeof renderChannelRail === 'function') renderChannelRail();
  showToast(`🗑️ Đã xóa ${totalRemoved} mục & đồng bộ Cloud!`, '🗑️');
}

function clearAllItemsInCurrentRepo() {
  if (currentRepo === 'home' || !repoMeta[currentRepo]) return;
  const m = repoMeta[currentRepo];
  const curData = getRepoData(currentRepo);
  if (curData.length === 0) return;
  if (!confirm(`⚠️ XÓA SẠCH toàn bộ ${curData.length} mục trong "${m.name}"?\n(Với kho mặc định, bạn vẫn có thể bấm "Khôi Phục Gốc" sau nếu cần).`)) return;

  // Record cleared IDs so background Auto-Sync doesn't immediately refill unless user clicks Sync manually
  deletedItemIdsByRepo[currentRepo] = curData.map(it => it.vid_id || it.id).filter(Boolean);
  saveDeletedItemIdsToStorageAndCloud();

  if (repoFavorites[currentRepo] && repoFavorites[currentRepo].length > 0) {
    repoFavorites[currentRepo] = [];
    saveFavoritesToStorageAndCloud();
  }

  saveRepoData(currentRepo, [], true);
  selectedDeleteIds.clear();
  bulkDeleteMode = false;
  const btn = document.getElementById('btnToggleDeleteMode');
  if (btn) btn.classList.remove('active');

  setupRepoControls();
  renderCurrentRepo();
  updateNavBadges();
  if (typeof renderChannelRail === 'function') renderChannelRail();
  showToast(`💣 Đã dọn sạch toàn bộ kho "${m.name}"!`, '🗑️');
}

// ================== GOOGLE AUTH & YOUTUBE DATA API V3 ENGINE ==================
let activeSyncTargetRepo = 'manhua_review';

function hasValidYouTubeToken() {
  return Boolean(ytAccessToken && Date.now() < ytTokenExpiresAt);
}

function saveYouTubeToken(token) {
  ytAccessToken = token || '';
  // Google OAuth access tokens expire after ~60 mins; persist in localStorage so closing tabs within the window keeps it active
  ytTokenExpiresAt = token ? (Date.now() + 55 * 60 * 1000) : 0;
  try {
    if (token) {
      localStorage.setItem('hyu_yt_token', token);
      localStorage.setItem('hyu_yt_token_exp', String(ytTokenExpiresAt));
      sessionStorage.setItem('hyu_yt_token', token);
      sessionStorage.setItem('hyu_yt_token_exp', String(ytTokenExpiresAt));
    } else {
      localStorage.removeItem('hyu_yt_token');
      localStorage.removeItem('hyu_yt_token_exp');
      sessionStorage.removeItem('hyu_yt_token');
      sessionStorage.removeItem('hyu_yt_token_exp');
    }
  } catch(e) {}
}

async function saveAndVerifyYtPublicApiKey(inputId = 'hubYtApiKeyInput') {
  const inp = document.getElementById(inputId);
  const key = (inp && inp.value || '').trim();
  if (!key) {
    ytPublicApiKey = '';
    try { localStorage.removeItem('hyu_yt_public_api_key'); } catch(e) {}
    if (cloudDb && currentAuthUser) {
      cloudDb.ref('meta/ytPublicApiKey').remove().catch(() => {});
    }
    renderYouTubeAuthUI();
    updateSidebarAccountCard();
    showToast('Đã xóa YouTube API Key', '🗑️');
    return false;
  }

  // Test the key right away against videos.list so user gets instant confirmation!
  try {
    const testUrl = `https://www.googleapis.com/youtube/v3/videos?part=snippet&id=TPhNIe2xneI&key=${encodeURIComponent(key)}`;
    const res = await fetch(testUrl, { headers: { Accept: 'application/json' } });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = (json.error && json.error.message) || `HTTP ${res.status}`;
      showToast('❌ Khóa API chưa dùng được cho YouTube: ' + msg, '⚠️');
      return false;
    }
  } catch (e) {
    showToast('⚠️ Không kiểm tra được khóa (lỗi mạng).', '⚠️');
    return false;
  }

  ytPublicApiKey = key;
  ytPublicQuotaBlockedUntil = 0;
  try { localStorage.setItem('hyu_yt_public_api_key', key); } catch(e) {}
  // Keep YouTube API key strictly local in this browser (never publish to world-readable Firebase RTDB)
  renderYouTubeAuthUI();
  updateSidebarAccountCard();
  showToast('🎉 Đã lưu Khóa YouTube API vĩnh viễn trên trình duyệt này! Từ giờ xem mô tả & bình luận không cần đăng nhập nữa!', '🔑');

  if (currentVideoObj && currentVideoObj.vid_id && document.getElementById('modalVideoOverlay')?.classList.contains('active')) {
    loadVideoModalYouTubeData(currentVideoObj.vid_id, currentVideoModalSessionId, true);
  }
  if (typeof scheduleChannelRailHydration === 'function') scheduleChannelRailHydration(true);
  return true;
}

function initFirebaseAuthListener() {
  if (!cloudAuth) {
    renderYouTubeAuthUI();
    updateSidebarAccountCard();
    return;
  }
  cloudAuth.onAuthStateChanged(user => {
    currentAuthUser = user || null;
    updateSidebarAccountCard();
    renderYouTubeAuthUI();
    if (user) {
      // Re-attach Cloud listeners using the newly authenticated Firebase session!
      listenToCloudRepos();
      if (hasValidYouTubeToken() && myYouTubePlaylists.length === 0) {
        loadMyYouTubePlaylists(false);
      }
    }
    if (currentRepo === 'home') renderHomePage();
  });
}

function updateSidebarAccountCard() {
  const avatarEl = document.getElementById('sidebarAccountAvatar');
  const nameEl = document.getElementById('sidebarAccountName');
  const subEl = document.getElementById('sidebarAccountSub');
  const ytBadge = document.getElementById('ytSidebarBadge');
  const bridgeReady = Boolean(window.HyuYtBridge && window.HyuYtBridge.isConfigured());
  const bridgeCfg = bridgeReady ? window.HyuYtBridge.getConfig() : null;
  const tabBadge = document.getElementById('ytBridgeTabBadge');
  if (tabBadge) tabBadge.style.display = bridgeReady ? 'inline-block' : 'none';

  if (currentAuthUser) {
    if (avatarEl) {
      if (currentAuthUser.photoURL) {
        avatarEl.innerHTML = `<img src="${escapeAttr(currentAuthUser.photoURL)}" style="width:100%; height:100%; border-radius:50%; object-fit:cover;" alt="Avatar">`;
      } else {
        avatarEl.innerText = '✅';
      }
    }
    if (nameEl) nameEl.innerText = currentAuthUser.displayName || 'Tài khoản Google';
    const hasKeyOrTok = bridgeReady || hasValidYouTubeToken() || Boolean(ytPublicApiKey);
    if (subEl) subEl.innerText = bridgeReady
      ? '⚡ Cầu nối YT vĩnh viễn (2 chiều)'
      : (hasValidYouTubeToken()
        ? '📺 YouTube đã kết nối'
        : (ytPublicApiKey ? '🔑 Khóa YouTube vĩnh viễn' : (currentAuthUser.email || 'Bấm cài Cầu nối vĩnh viễn')));
    if (ytBadge) {
      ytBadge.innerText = bridgeReady ? 'BRIDGE ✓' : (hasValidYouTubeToken() ? 'LIVE' : (ytPublicApiKey ? 'KEY ✓' : 'AUTH'));
      ytBadge.style.background = hasKeyOrTok ? '#10b981' : '#f59e0b';
      ytBadge.style.color = '#06080e';
      ytBadge.style.borderColor = 'transparent';
    }
  } else {
    if (avatarEl) avatarEl.innerText = bridgeReady ? '⚡' : (ytPublicApiKey ? '🔑' : '👤');
    if (nameEl) nameEl.innerText = bridgeReady
      ? (bridgeCfg?.channel?.title || 'Cầu Nối YT Vĩnh Viễn')
      : (ytPublicApiKey ? 'YouTube API Vĩnh Viễn' : 'Kết nối YouTube');
    if (subEl) subEl.innerText = bridgeReady
      ? '⚡ Tự đẩy Playlist & đọc 2 chiều'
      : (ytPublicApiKey ? 'Mô tả & Bình luận luôn mở' : 'Bấm cài Cầu nối hoặc đăng nhập');
    if (ytBadge) {
      if (bridgeReady) {
        ytBadge.innerText = 'BRIDGE ✓';
        ytBadge.style.background = '#10b981';
        ytBadge.style.color = '#06080e';
        ytBadge.style.borderColor = 'transparent';
      } else if (ytPublicApiKey) {
        ytBadge.innerText = 'KEY ✓';
        ytBadge.style.background = '#10b981';
        ytBadge.style.color = '#06080e';
        ytBadge.style.borderColor = 'transparent';
      } else {
        ytBadge.innerText = 'LOGIN';
        ytBadge.style.background = 'rgba(239,68,68,0.2)';
        ytBadge.style.color = 'var(--accent-danger)';
        ytBadge.style.borderColor = 'rgba(239,68,68,0.4)';
      }
    }
  }
  if (typeof syncCinemaNavActive === 'function') syncCinemaNavActive();
}

function renderYouTubeAuthUI() {
  const card = document.getElementById('ytAuthCard');
  const plSec = document.getElementById('ytPlaylistsSection');
  if (!card) return;

  const googleLogoSvg = `<svg width="18" height="18" viewBox="0 0 48 48"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>`;
  const bridgeReady = Boolean(window.HyuYtBridge && window.HyuYtBridge.isConfigured());
  const bridgeCfg = window.HyuYtBridge ? window.HyuYtBridge.getConfig() : null;
  const queueLen = window.HyuYtBridge ? window.HyuYtBridge.getQueue().length : 0;

  const bridgePromoHtml = `
    <div class="yt-apikey-card" style="margin-top:12px; border-color:${bridgeReady ? 'rgba(35,165,90,0.45)' : 'rgba(88,101,242,0.4)'};">
      <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap;">
        <div style="flex:1; min-width:220px;">
          <strong style="color:var(--ink-primary); font-size:0.84rem;">
            ⚡ Cầu Nối YouTube Vĩnh Viễn (0 Xác Minh App • 0 Hết Hạn 1 Tiếng)
          </strong>
          <div style="font-size:0.76rem; color:var(--text-secondary); margin-top:3px;">
            ${bridgeReady
              ? `🟢 Đang kết nối kênh <strong>${escapeHtml(bridgeCfg?.channel?.title || 'YouTube')}</strong> • Bấm <strong>"➕ Lưu vào kho"</strong> sẽ tự thêm thẳng vào Playlist YouTube!${queueLen > 0 ? ` (Đang chờ đẩy ${queueLen} video)` : ''}`
              : `Cài 1 lần (~1 phút) bằng Google Apps Script chính chủ của bạn để bấm <strong>"➕ Lưu vào kho"</strong> là tự đẩy lên Playlist YouTube &amp; kéo Playlist riêng tư mãi mãi!${queueLen > 0 ? ` (Có ${queueLen} video đang chờ đẩy)` : ''}`}
          </div>
        </div>
        <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
          ${bridgeReady && queueLen > 0 ? `<button type="button" class="btn-action-hero highlight" style="padding:7px 12px; font-size:0.78rem;" onclick="flushPendingYouTubePushQueue()">🚀 Đẩy ${queueLen} video lên YT</button>` : ''}
          <button type="button" class="btn-action-hero ${bridgeReady ? '' : 'highlight'}" style="padding:7px 13px; font-size:0.78rem;" onclick="switchSyncVideoTab('yt-bridge')">
            ${bridgeReady ? '⚙️ Quản Lý Cầu Nối' : '⚡ Cài Cầu Nối (1 Phút)'}
          </button>
        </div>
      </div>
    </div>
  `;

  const apiKeyWidgetHtml = `
    <div class="yt-apikey-card" style="margin-top:12px;">
      <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap;">
        <strong style="color:var(--ink-primary); font-size:0.84rem;">🔑 Khóa YouTube API Vĩnh Viễn (0 lần đăng nhập cho Mô tả, Bình luận &amp; Playlist Công Khai)</strong>
        <span style="font-size:0.74rem; font-weight:700; color:${ytPublicApiKey ? 'var(--accent-emerald)' : 'var(--accent-amber)'};">
          ${ytPublicApiKey ? '● Đã cài vĩnh viễn' : '○ Chưa cài'}
        </span>
      </div>
      <div class="yt-apikey-row">
        <input type="text" id="hubYtApiKeyInput" class="yt-apikey-input" placeholder="Dán YouTube Data API v3 Key (AIzaSy...) lấy 1 lần từ Google Cloud..." value="${escapeAttr(ytPublicApiKey)}">
        <button type="button" class="btn-action-hero highlight" style="padding:7px 13px; font-size:0.78rem;" onclick="saveAndVerifyYtPublicApiKey('hubYtApiKeyInput')">💾 Lưu &amp; Test</button>
        <a href="https://console.cloud.google.com/apis/credentials?project=huy-truyen" target="_blank" rel="noopener" class="btn-action-hero" style="padding:7px 12px; font-size:0.78rem; text-decoration:none;">🔗 Lấy Khóa</a>
      </div>
    </div>
  `;

  if (!currentAuthUser) {
    if (plSec) plSec.style.display = bridgeReady ? 'block' : 'none';
    card.innerHTML = `
      <div style="display:flex; align-items:center; justify-content:space-between; gap:16px; flex-wrap:wrap;">
        <div style="flex:1; min-width:240px;">
          <div style="font-family:var(--font-display); font-size:1.05rem; font-weight:800; color:var(--ink-primary); margin-bottom:4px;">
            🔐 Đăng Nhập Tài Khoản YouTube (Google)
          </div>
          <div style="font-size:0.83rem; color:var(--text-secondary); line-height:1.5;">
            Đăng nhập 1 lần để lưu Cloud vĩnh viễn — hoặc dùng <strong>⚡ Cầu Nối Vĩnh Viễn</strong> bên dưới để tự đồng bộ &amp; đẩy video lên YouTube không bao giờ hết hạn!
          </div>
        </div>
        <div style="display:flex; flex-direction:column; gap:8px; align-items:flex-end;">
          <button type="button" class="btn-google-signin" onclick="signInWithGoogleYouTube()">
            ${googleLogoSvg}
            <span>Đăng Nhập Bằng Google</span>
          </button>
          <button type="button" onclick="toggleYtSetupGuide()" style="background:none; border:none; color:var(--accent-amber); font-size:0.76rem; font-weight:700; cursor:pointer; text-decoration:underline;">
            ⚙️ Xem hướng dẫn bật Google/YouTube API (1 lần)
          </button>
        </div>
      </div>
      ${bridgePromoHtml}
      ${apiKeyWidgetHtml}
    `;
    return;
  }

  const tokenOk = hasValidYouTubeToken();
  if (plSec) plSec.style.display = (tokenOk || bridgeReady) ? 'block' : 'none';

  card.innerHTML = `
    <div class="yt-user-row">
      <div class="yt-user-profile">
        <img src="${escapeAttr(currentAuthUser.photoURL || 'https://www.gstatic.com/images/branding/product/1x/avatar_circle_blue_512dp.png')}" alt="Avatar">
        <div>
          <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
            <strong style="color:var(--ink-primary); font-size:0.95rem;">${escapeHtml(currentAuthUser.displayName || 'Người dùng YouTube')}</strong>
            <span class="yt-token-pill ${(tokenOk || bridgeReady) ? '' : 'expired'}">
              ${bridgeReady ? '⚡ Cầu Nối Vĩnh Viễn Đang Bật' : (tokenOk ? '● YouTube API Đang Mở' : (ytPublicApiKey ? '● Đang dùng Khóa Vĩnh Viễn' : '⚠ Chưa nối Cầu Nối / Token hết hạn'))}
            </span>
          </div>
          <div style="font-size:0.78rem; color:var(--text-muted); margin-top:2px;">
            ${escapeHtml(currentAuthUser.email || '')}${ytChannelInfo ? ' • Kênh: ' + escapeHtml(ytChannelInfo.title) : (bridgeCfg?.channel?.title ? ' • Kênh: ' + escapeHtml(bridgeCfg.channel.title) : '')}
          </div>
        </div>
      </div>
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        ${!tokenOk && !bridgeReady ? `<button type="button" class="btn-google-signin" style="padding:8px 14px; font-size:0.8rem;" onclick="signInWithGoogleYouTube(false)">${googleLogoSvg} <span>Kết Nối Lại YouTube</span></button>` : ''}
        <button type="button" class="btn-action-hero" style="padding:7px 12px; font-size:0.78rem;" onclick="toggleYtSetupGuide()">⚙️ Cấu hình</button>
        <button type="button" class="btn-action-hero" style="padding:7px 12px; font-size:0.78rem; border-color:rgba(239,68,68,0.35); color:var(--accent-danger);" onclick="signOutGoogleYouTube()">Đăng xuất</button>
      </div>
    </div>
    ${bridgePromoHtml}
    ${apiKeyWidgetHtml}
  `;
}

// ================== PERMANENT YOUTUBE BRIDGE UI & PUSH ENGINE ==================
function renderYtBridgeTab() {
  const panel = document.getElementById('tabPanel-yt-bridge');
  if (!panel || !window.HyuYtBridge) return;
  const cfg = window.HyuYtBridge.getConfig();
  const connected = window.HyuYtBridge.isConfigured();
  const queue = window.HyuYtBridge.getQueue();
  const scriptCode = window.HyuYtBridge.getAppsScriptCode(cfg.pin);

  const queueHtml = queue.length > 0
    ? `
      <div class="yt-bridge-queue-card" id="ytBridgeQueueCard">
        <div>
          <strong style="color:var(--accent-amber); font-size:0.85rem;">📥 Hàng Đợi Chờ Đẩy Lên YouTube (${queue.length} video)</strong>
          <div style="font-size:0.76rem; color:var(--text-secondary); margin-top:2px;">
            Gồm các video bạn bấm "➕ Lưu vào kho" lúc chưa kết nối Cầu Nối / Google.
          </div>
        </div>
        <div style="display:flex; gap:6px; flex-wrap:wrap;">
          <button type="button" class="btn-action-hero highlight" style="padding:7px 13px; font-size:0.78rem;" onclick="flushPendingYouTubePushQueue()">🚀 Đẩy Ngay (${queue.length})</button>
          <button type="button" class="btn-action-hero btn-danger-hero" style="padding:7px 10px; font-size:0.78rem;" onclick="clearPendingYouTubePushQueue()">🗑️ Xóa hàng đợi</button>
        </div>
      </div>
    `
    : '';

  panel.innerHTML = `
    <div class="yt-bridge-card ${connected ? 'is-connected' : ''}">
      <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; margin-bottom:8px;">
        <strong style="color:var(--ink-primary); font-size:0.95rem;">⚡ Cầu Nối YouTube Vĩnh Viễn (Google Apps Script)</strong>
        <span class="yt-bridge-status-pill ${connected ? 'connected' : ''}" id="ytBridgeStatusPill">
          ${connected ? `● Đã kết nối • ${escapeHtml(cfg.channel?.title || 'YouTube')}` : '○ Chưa cấu hình'}
        </span>
      </div>
      <div style="font-size:0.81rem; color:var(--text-secondary); line-height:1.55;">
        Chạy trực tiếp trên chính tài khoản Google của bạn — <strong>không cần xác minh App Google</strong>, <strong>không hết hạn sau 1 tiếng</strong>. Khi bạn bấm <strong>"➕ Lưu vào kho"</strong>, web tự động đẩy video đó vào đúng Playlist tương ứng trên YouTube của bạn!
      </div>

      <label style="display:flex; align-items:center; gap:8px; margin-top:12px; font-size:0.82rem; color:var(--ink-primary); font-weight:600; cursor:pointer;">
        <input type="checkbox" id="ytBridgeAutoPushToggle" ${cfg.autoPushEnabled ? 'checked' : ''} onchange="toggleYtBridgeAutoPush(this.checked)" style="accent-color:var(--dc-blurple); width:16px; height:16px;">
        <span>Tự động thêm vào Playlist YouTube mỗi khi bấm "➕ Lưu vào kho"</span>
      </label>

      <div class="yt-bridge-input-grid">
        <div>
          <label style="display:block; font-size:0.74rem; font-weight:700; color:var(--text-muted); margin-bottom:4px;">URL Ứng dụng Web Apps Script (kết thúc bằng /exec):</label>
          <input type="url" id="ytBridgeUrlInput" class="repo-form-input" placeholder="https://script.google.com/macros/s/.../exec" value="${escapeAttr(cfg.url)}">
        </div>
        <div>
          <label style="display:block; font-size:0.74rem; font-weight:700; color:var(--text-muted); margin-bottom:4px;">Mã PIN bí mật (chỉ lưu máy này):</label>
          <input type="text" id="ytBridgePinInput" class="repo-form-input" placeholder="vd: hyu_matkhau123" value="${escapeAttr(cfg.pin)}" oninput="handleBridgePinDraftInput(this.value)">
        </div>
      </div>

      <div style="display:flex; gap:8px; align-items:center; justify-content:space-between; flex-wrap:wrap; margin-top:10px;">
        <span style="font-size:0.73rem; color:var(--text-muted);">🔒 URL &amp; Mã PIN chỉ lưu riêng trên trình duyệt máy bạn (không gửi lên Firebase công khai).</span>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          ${connected ? `<button type="button" class="btn-action-hero btn-danger-hero" style="padding:8px 12px; font-size:0.8rem;" onclick="disconnectYtBridge()">🔌 Ngắt kết nối</button>` : ''}
          <button type="button" class="btn-action-hero highlight" id="ytBridgeSaveBtn" style="padding:8px 16px; font-size:0.8rem;" onclick="saveAndTestYtBridge()">💾 Lưu &amp; Kiểm Tra Kết Nối</button>
        </div>
      </div>
      <div id="ytBridgeFeedbackMsg" style="display:none; margin-top:10px; padding:9px 12px; border-radius:8px; font-size:0.8rem;"></div>
    </div>

    ${queueHtml}

    <div class="yt-bridge-card">
      <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap;">
        <strong style="color:var(--ink-primary); font-size:0.86rem;">📋 Hướng Dẫn Cài 1 Lần Duy Nhất (~1 Phút)</strong>
        <div style="display:flex; gap:6px; flex-wrap:wrap;">
          <a href="https://script.google.com/home/projects/create" target="_blank" rel="noopener noreferrer" class="btn-action-hero" style="padding:5px 11px; font-size:0.76rem; text-decoration:none;">🔗 Mở Google Apps Script ↗</a>
          <button type="button" class="btn-action-hero highlight" style="padding:5px 11px; font-size:0.76rem;" onclick="copyYtBridgeAppsScript()">📋 Copy Code Apps Script</button>
        </div>
      </div>
      <ol class="yt-bridge-steps">
        <li>Bấm <strong>📋 Copy Code Apps Script</strong> (đã gắn sẵn Mã PIN của bạn ở trên) → Mở <a href="https://script.google.com/home/projects/create" target="_blank" rel="noopener noreferrer">Google Apps Script</a> → Xóa code mẫu cũ và <strong>dán code vừa copy</strong> rồi nhấn <code>Ctrl+S</code>.</li>
        <li>Ở cột bên trái mục <strong>Dịch vụ (Services +)</strong> → tìm và chọn <strong>YouTube Data API v3</strong> → bấm <strong>Thêm (Add)</strong>.</li>
        <li>Góc trên bên phải bấm <strong>Triển khai (Deploy)</strong> → <strong>Tùy chọn triển khai mới (New deployment)</strong> → bấm biểu tượng ⚙️ chọn <strong>Ứng dụng web (Web app)</strong>:
          <br>• Thực thi dưới danh nghĩa (<em>Execute as</em>): <strong>Tôi (Me)</strong>
          <br>• Ai có quyền truy cập (<em>Who has access</em>): <strong>Bất kỳ ai (Anyone)</strong>
        </li>
        <li>Bấm <strong>Triển khai</strong> → cấp quyền 1 lần cho tài khoản của bạn (nếu hiện cảnh báo hãy bấm <em>Nâng cao → Đi tới dự án</em> — chỉ cần làm đúng 1 lần duy nhất trong đời!) → Copy <strong>URL ứng dụng web (<code>.../exec</code>)</strong> dán vào ô phía trên và bấm <strong>💾 Lưu &amp; Kiểm Tra</strong>!</li>
      </ol>
      <pre class="yt-bridge-code-pre" id="ytBridgeCodePreview">${escapeHtml(scriptCode)}</pre>
    </div>
  `;
}

function handleBridgePinDraftInput(val) {
  if (!window.HyuYtBridge) return;
  window.HyuYtBridge.setLocalPinDraft(val);
  const pre = document.getElementById('ytBridgeCodePreview');
  if (pre) pre.textContent = window.HyuYtBridge.getAppsScriptCode(val);
}

function copyYtBridgeAppsScript() {
  if (!window.HyuYtBridge) return;
  const pin = document.getElementById('ytBridgePinInput')?.value || window.HyuYtBridge.getConfig().pin;
  const code = window.HyuYtBridge.getAppsScriptCode(pin);
  navigator.clipboard.writeText(code).then(() => {
    showToast('📋 Đã copy trọn bộ code Google Apps Script (đã gắn sẵn Mã PIN)!', '⚡');
  }).catch(() => {
    alert('Hãy bôi đen và copy đoạn code trong khung bên dưới nhé!');
  });
}

function toggleYtBridgeAutoPush(checked) {
  if (!window.HyuYtBridge) return;
  window.HyuYtBridge.setAutoPushEnabled(checked);
  showToast(checked ? '✅ Đã BẬT tự động thêm lên Playlist YouTube khi lưu vào kho!' : '⏸️ Đã tắt tự động đẩy lên YouTube (chỉ lưu trên web)', '⚡');
}

async function saveAndTestYtBridge() {
  if (!window.HyuYtBridge) return;
  const url = (document.getElementById('ytBridgeUrlInput')?.value || '').trim();
  const pin = (document.getElementById('ytBridgePinInput')?.value || '').trim();
  const btn = document.getElementById('ytBridgeSaveBtn');
  const fb = document.getElementById('ytBridgeFeedbackMsg');
  if (btn) { btn.disabled = true; btn.innerText = '⏳ Đang kiểm tra...'; }
  if (fb) {
    fb.style.display = 'block';
    fb.style.background = 'rgba(88,101,242,0.14)';
    fb.style.border = '1px solid rgba(88,101,242,0.35)';
    fb.style.color = 'var(--primary)';
    fb.innerText = '⏳ Đang kết nối thử tới Google Apps Script...';
  }
  try {
    const res = await window.HyuYtBridge.testAndSave(url, pin);
    if (res.channelTitle) {
      ytChannelInfo = { title: res.channelTitle, id: res.channelId || '' };
    }
    updateSidebarAccountCard();
    renderYouTubeAuthUI();
    renderYtBridgeTab();
    const fbAfter = document.getElementById('ytBridgeFeedbackMsg');
    if (fbAfter) {
      fbAfter.style.display = 'block';
      fbAfter.style.background = 'rgba(35,165,90,0.16)';
      fbAfter.style.border = '1px solid rgba(35,165,90,0.45)';
      fbAfter.style.color = 'var(--accent-success, #23a55a)';
      fbAfter.innerText = `✅ Kết nối thành công vĩnh viễn tới kênh "${res.channelTitle || 'YouTube'}"!`;
    }
    showToast(`⚡ Cầu nối YouTube vĩnh viễn đã sẵn sàng (${res.channelTitle || 'OK'})!`, '✅');

    // Auto-flush any queued videos waiting to push to YouTube!
    if (window.HyuYtBridge.getQueue().length > 0) {
      await flushPendingYouTubePushQueue();
    }
    if (myYouTubePlaylists.length === 0) {
      loadMyYouTubePlaylists(false);
    }
    return true;
  } catch (err) {
    if (fb) {
      fb.style.display = 'block';
      fb.style.background = 'rgba(218,55,60,0.16)';
      fb.style.border = '1px solid rgba(218,55,60,0.45)';
      fb.style.color = 'var(--accent-danger, #d14d41)';
      fb.innerText = '❌ ' + (err && err.message || 'Không kết nối được Cầu Nối.');
    }
    if (btn) { btn.disabled = false; btn.innerText = '💾 Lưu & Kiểm Tra Kết Nối'; }
    return false;
  }
}

function disconnectYtBridge() {
  if (!window.HyuYtBridge) return;
  window.HyuYtBridge.disconnect();
  updateSidebarAccountCard();
  renderYouTubeAuthUI();
  renderYtBridgeTab();
  showToast('🔌 Đã ngắt kết nối Cầu Nối YouTube Vĩnh Viễn.', 'ℹ️');
}

async function flushPendingYouTubePushQueue() {
  if (!window.HyuYtBridge) return { pushed: 0, already: 0, failed: 0, remaining: 0 };
  const token = hasValidYouTubeToken() ? ytAccessToken : '';
  const res = await window.HyuYtBridge.flushQueue(token);
  renderYouTubeAuthUI();
  renderYtBridgeTab();
  refreshYtUnsyncedUi();
  if (res.needsAuth) {
    showToast('⚠️ Hãy cài ⚡ Cầu Nối Vĩnh Viễn hoặc đăng nhập Google trước khi đẩy lên YouTube!', '⚠️');
  } else if (res.pushed > 0 || res.already > 0) {
    showToast(`🚀 Đã đồng bộ lên YouTube: +${res.pushed} video mới${res.already ? `, ${res.already} đã có sẵn` : ''}${res.failed ? ` (${res.failed} lỗi)` : ''}!`, '📺');
  } else if (res.failed > 0) {
    showToast(`⚠️ Chưa đẩy được ${res.failed} video lên YouTube — kiểm tra lại quyền playlist nhé!`, '⚠️');
  }
  return res;
}

function clearPendingYouTubePushQueue() {
  if (!window.HyuYtBridge) return;
  window.HyuYtBridge.clearQueue();
  renderYouTubeAuthUI();
  renderYtBridgeTab();
  showToast('🗑️ Đã xóa hàng đợi chờ đẩy YouTube.', '🗑️');
}

async function autoPushSavedVideoToYouTube(targetRepoKey, videoObj, opts = {}) {
  const silent = Boolean(opts && opts.silent);
  if (!window.HyuYtBridge || !videoObj || !videoObj.vid_id) return { skipped: true };
  const meta = repoMeta[targetRepoKey];
  if (!meta || meta.type !== 'video' || !meta.youtubePlaylistId) return { skipped: true };

  const cfg = window.HyuYtBridge.getConfig();
  if (!cfg.autoPushEnabled) return { skipped: true };

  const pid = extractPlaylistId(meta.youtubePlaylistId);
  if (!pid || pid === 'WL') return { skipped: true };

  const oauthToken = hasValidYouTubeToken() ? ytAccessToken : '';
  const canPushNow = window.HyuYtBridge.isConfigured() || Boolean(oauthToken);

  if (!canPushNow) {
    window.HyuYtBridge.enqueuePush({
      repoKey: targetRepoKey,
      repoName: meta.name || targetRepoKey,
      playlistId: pid,
      vidId: videoObj.vid_id,
      title: videoObj.title || ''
    });
    window.HyuYtBridge.markVideoUnsyncedOnYouTube(targetRepoKey, videoObj.vid_id);
    if (!silent) {
      renderYouTubeAuthUI();
      refreshYtUnsyncedUi();
      showToast(`➕ Đã lưu vào "${meta.name}" • Chưa lên YouTube (đã gắn nhãn ⚠️ Chưa lên YT)`, '⏳');
    }
    return { queued: true };
  }

  try {
    const res = await window.HyuYtBridge.pushVideoToYouTube({
      playlistId: pid,
      videoId: videoObj.vid_id,
      oauthToken
    });
    if (res && res.ok) {
      window.HyuYtBridge.markVideoSyncedOnYouTube(targetRepoKey, pid, videoObj.vid_id);
      if (!silent) {
        refreshYtUnsyncedUi();
        if (res.alreadyExists) {
          showToast(`✅ Đã lưu vào "${meta.name}" (video đã có sẵn trên YouTube Playlist!)`, '📺');
        } else if (res.action === 'liked') {
          showToast(`✅ Đã lưu vào "${meta.name}" & tự bấm Thích trên YouTube!`, '❤️');
        } else {
          showToast(`✅ Đã lưu vào "${meta.name}" & tự thêm vào Playlist YouTube!`, '📺');
        }
      }
      return res;
    }
    throw new Error((res && res.error) || 'Không đẩy được lên YouTube');
  } catch (err) {
    window.HyuYtBridge.enqueuePush({
      repoKey: targetRepoKey,
      repoName: meta.name || targetRepoKey,
      playlistId: pid,
      vidId: videoObj.vid_id,
      title: videoObj.title || ''
    });
    window.HyuYtBridge.markVideoUnsyncedOnYouTube(targetRepoKey, videoObj.vid_id);
    if (!silent) {
      renderYouTubeAuthUI();
      refreshYtUnsyncedUi();
      showToast(`⚠️ Đã lưu vào web, nhưng YouTube báo lỗi: ${(err && err.message || '').slice(0, 70)} (đã gắn ⚠️ Chưa lên YT)`, '⚠️');
    }
    return { ok: false, queued: true, error: err && err.message };
  }
}

// ================== UNSYNCED-ON-YOUTUBE FILTER, BADGE & PUSH ACTIONS ==================
function isVideoUnsyncedInRepo(vidId, repoKey) {
  if (!window.HyuYtBridge || !vidId || !repoKey || !repoMeta[repoKey]) return false;
  const meta = repoMeta[repoKey];
  if (meta.type !== 'video' || !meta.youtubePlaylistId) return false;
  const pid = extractPlaylistId(meta.youtubePlaylistId);
  if (!pid || pid === 'WL') return false;
  return window.HyuYtBridge.isVideoUnsyncedOnYouTube(repoKey, pid, vidId);
}

function getUnsyncedVideosListForRepo(repoKey) {
  if (!window.HyuYtBridge || !repoKey || !repoMeta[repoKey]) return [];
  const meta = repoMeta[repoKey];
  if (meta.type !== 'video' || !meta.youtubePlaylistId) return [];
  const pid = extractPlaylistId(meta.youtubePlaylistId);
  if (!pid || pid === 'WL') return [];
  return window.HyuYtBridge.getUnsyncedVideosForRepo(repoKey, pid, getRepoData(repoKey));
}

function getUnsyncedCountForRepo(repoKey) {
  return getUnsyncedVideosListForRepo(repoKey).length;
}

function refreshYtUnsyncedUi() {
  const btn = document.getElementById('ytUnsyncedFilterBtn');
  if (btn && currentRepo && currentRepo !== 'home' && repoMeta[currentRepo]) {
    const cnt = getUnsyncedCountForRepo(currentRepo);
    btn.innerText = `⚠️ Chưa lên YT (${cnt})`;
    btn.classList.toggle('has-items', cnt > 0);
    btn.classList.toggle('active', showOnlyUnsyncedYt);
  }
  renderYtUnsyncedBar();
  renderModalYtSyncAlert();
}

function renderYtUnsyncedBar() {
  const bar = document.getElementById('ytUnsyncedBarContainer');
  if (!bar) return;
  if (currentRepo === 'home' || showOnlyFav || activeLiveChannelName || liveFeedMode || !repoMeta[currentRepo]) {
    bar.style.display = 'none';
    bar.innerHTML = '';
    return;
  }
  const meta = repoMeta[currentRepo];
  const pid = (meta.type === 'video' && meta.youtubePlaylistId) ? extractPlaylistId(meta.youtubePlaylistId) : '';
  if (!pid || pid === 'WL') {
    bar.style.display = 'none';
    bar.innerHTML = '';
    return;
  }

  const unsyncedList = getUnsyncedVideosListForRepo(currentRepo);
  const count = unsyncedList.length;
  const hasSnap = Boolean(window.HyuYtBridge && window.HyuYtBridge.hasPlaylistSnapshot(currentRepo, pid));
  const snapTime = window.HyuYtBridge ? window.HyuYtBridge.getPlaylistSnapshotTime(currentRepo) : 0;

  if (!showOnlyUnsyncedYt && count === 0) {
    bar.style.display = 'none';
    bar.innerHTML = '';
    return;
  }

  const snapLabel = hasSnap
    ? `Đối chiếu gần nhất: ${formatRelativeSyncTime(snapTime)}`
    : 'Chưa quét đối chiếu toàn bộ Playlist YouTube';

  bar.style.display = 'block';
  bar.innerHTML = `
    <div class="yt-unsynced-banner">
      <div style="flex:1; min-width:220px;">
        <div style="font-weight:800; color:var(--accent-amber); font-size:0.86rem;">
          ${count > 0
            ? `⚠️ Có ${count} video trong "${escapeHtml(meta.name)}" chưa có trên YouTube Playlist`
            : `✅ Hiện chưa phát hiện video nào thiếu trên YouTube trong "${escapeHtml(meta.name)}"`}
        </div>
        <div style="font-size:0.75rem; color:var(--text-secondary); margin-top:2px;">
          ${escapeHtml(snapLabel)} • Các video thiếu sẽ gắn nhãn <strong>⚠️ Chưa lên YT</strong> để bạn dễ nhận biết và đẩy bù.
        </div>
      </div>
      <div style="display:flex; gap:7px; flex-wrap:wrap; align-items:center;">
        <button type="button" class="btn-action-hero" style="padding:7px 12px; font-size:0.78rem;" onclick="verifyRepoAgainstYouTubePlaylist('${escapeAttr(currentRepo)}')" ${isVerifyingYtRepoSync ? 'disabled' : ''}>
          ${isVerifyingYtRepoSync ? '⏳ Đang đối chiếu...' : '🔍 Đối chiếu YouTube'}
        </button>
        ${count > 0 ? `
          <button type="button" class="btn-action-hero highlight" style="padding:7px 13px; font-size:0.78rem;" onclick="pushAllUnsyncedRepoVideosToYouTube('${escapeAttr(currentRepo)}')" ${isPushingBatchToYt ? 'disabled' : ''}>
            ${isPushingBatchToYt ? '⏳ Đang đẩy lên YT...' : `🚀 Đẩy tất cả (${count}) lên YouTube`}
          </button>
        ` : ''}
        ${!showOnlyUnsyncedYt && count > 0 ? `
          <button type="button" class="btn-action-hero" style="padding:7px 11px; font-size:0.78rem;" onclick="toggleUnsyncedYtFilter(document.getElementById('ytUnsyncedFilterBtn'))">👁️ Lọc riêng (${count})</button>
        ` : ''}
      </div>
    </div>
  `;
}

function toggleUnsyncedYtFilter(btn) {
  showOnlyUnsyncedYt = !showOnlyUnsyncedYt;
  if (showOnlyUnsyncedYt) {
    showOnlyFav = false;
    const favBtn = document.getElementById('favFilterBtn');
    if (favBtn) favBtn.classList.remove('active');
  }
  if (btn) btn.classList.toggle('active', showOnlyUnsyncedYt);
  renderCurrentRepo();
}

function renderModalYtSyncAlert() {
  const slot = document.getElementById('modalYtSyncAlertSlot');
  if (!slot) return;
  if (!currentVideoObj || !currentVideoObj.vid_id) {
    slot.style.display = 'none';
    slot.innerHTML = '';
    return;
  }
  const rk = getEffectiveRepoKeyForCurrentVideo();
  if (!rk || !isVideoUnsyncedInRepo(currentVideoObj.vid_id, rk)) {
    slot.style.display = 'none';
    slot.innerHTML = '';
    return;
  }
  const meta = repoMeta[rk] || {};
  slot.style.display = 'block';
  slot.innerHTML = `
    <div class="modal-yt-unsynced-strip" id="modalYtUnsyncedStrip">
      <div style="font-size:0.8rem; color:var(--accent-amber); line-height:1.45;">
        <strong>⚠️ Chưa lưu trên YouTube:</strong> Video này đã nằm trong kho <strong>${escapeHtml(meta.name || rk)}</strong> trên web nhưng chưa có trong Playlist YouTube liên kết.
      </div>
      <button type="button" class="yt-push-mini-btn" style="padding:6px 12px; font-size:0.78rem;" onclick="pushSingleUnsyncedVideoToYouTube(event, '${escapeAttr(currentVideoObj.vid_id)}', '${escapeAttr(rk)}')">
        📤 Đẩy lên YouTube ngay
      </button>
    </div>
  `;
}

async function verifyRepoAgainstYouTubePlaylist(repoKey) {
  if (isVerifyingYtRepoSync || !repoKey || !repoMeta[repoKey] || !window.HyuYtBridge) return 0;
  const meta = repoMeta[repoKey];
  const pid = meta.youtubePlaylistId ? extractPlaylistId(meta.youtubePlaylistId) : '';
  if (!pid || pid === 'WL') {
    showToast('Kho này chưa gắn YouTube Playlist (hoặc đang là Xem sau WL)!', 'ℹ️');
    return 0;
  }

  isVerifyingYtRepoSync = true;
  renderYtUnsyncedBar();

  try {
    const ytIds = new Set();
    const visitedTokens = new Set();
    const token = hasValidYouTubeToken() ? ytAccessToken : '';
    let useBridge = Boolean(!token && pid === 'LL' && window.HyuYtBridge.isConfigured());
    let pageToken = '';
    let pageNum = 0;

    do {
      pageNum++;
      const curTok = pageToken;
      const data = await withYtRetry(async () => {
        if (useBridge) {
          return await window.HyuYtBridge.fetchPlaylistItemsViaBridge(pid, curTok);
        }
        try {
          return await ytApiFetch('playlistItems', {
            part: 'contentDetails',
            playlistId: pid,
            maxResults: '50',
            pageToken: curTok
          }, token, true);
        } catch (err) {
          if (window.HyuYtBridge.isConfigured() && !isTransientYouTubeError(err)) {
            useBridge = true;
            return await window.HyuYtBridge.fetchPlaylistItemsViaBridge(pid, curTok);
          }
          throw err;
        }
      }, { maxRetries: 3 });

      (data.items || []).forEach(it => {
        const vid = it.contentDetails?.videoId || it.snippet?.resourceId?.videoId;
        if (vid) ytIds.add(vid);
      });
      const nextTok = data.nextPageToken || '';
      if (!nextTok || visitedTokens.has(nextTok)) {
        pageToken = '';
      } else {
        visitedTokens.add(nextTok);
        pageToken = nextTok;
      }
    } while (pageToken && pageNum < 400);

    window.HyuYtBridge.recordPlaylistSnapshot(repoKey, pid, ytIds);
    const missing = getUnsyncedCountForRepo(repoKey);
    isVerifyingYtRepoSync = false;
    refreshYtUnsyncedUi();
    renderCurrentRepo();
    showToast(
      missing > 0
        ? `🔍 Đối chiếu xong: phát hiện ${missing} video trong "${meta.name}" chưa có trên YouTube!`
        : `✅ Đối chiếu xong: toàn bộ video trong "${meta.name}" đều đã có đủ trên YouTube!`,
      missing > 0 ? '⚠️' : '✅'
    );
    return missing;
  } catch (err) {
    isVerifyingYtRepoSync = false;
    renderYtUnsyncedBar();
    showToast('⚠️ Không đối chiếu được Playlist YouTube: ' + (err && err.message || 'Kiểm tra Cầu Nối / API Key'), '⚠️');
    return -1;
  }
}

async function pushSingleUnsyncedVideoToYouTube(event, vidId, repoKey) {
  if (event) event.stopPropagation();
  if (!window.HyuYtBridge || !vidId || !repoKey || !repoMeta[repoKey]) return false;
  const meta = repoMeta[repoKey];
  const pid = meta.youtubePlaylistId ? extractPlaylistId(meta.youtubePlaylistId) : '';
  if (!pid || pid === 'WL') return false;

  const oauthToken = hasValidYouTubeToken() ? ytAccessToken : '';
  if (!window.HyuYtBridge.isConfigured() && !oauthToken) {
    showToast('⚡ Cần cài Cầu Nối YouTube Vĩnh Viễn (~1 phút) để tự đẩy video lên YouTube!', '⚡');
    openYouTubeHub('yt-bridge', repoKey);
    return false;
  }

  const triggerBtn = event && event.currentTarget ? event.currentTarget : null;
  if (triggerBtn) {
    triggerBtn.disabled = true;
    triggerBtn.innerText = '⏳ Đang đẩy...';
  }

  try {
    const res = await window.HyuYtBridge.pushVideoToYouTube({
      playlistId: pid,
      videoId: vidId,
      oauthToken
    });
    if (res && res.ok) {
      window.HyuYtBridge.markVideoSyncedOnYouTube(repoKey, pid, vidId);
      refreshYtUnsyncedUi();
      renderCurrentRepo();
      showToast(
        res.alreadyExists
          ? `✅ Video đã có sẵn trên YouTube Playlist "${meta.name}"!`
          : `🚀 Đã đẩy thành công video lên YouTube Playlist "${meta.name}"!`,
        '📺'
      );
      return true;
    }
    throw new Error((res && res.error) || 'Không đẩy được lên YouTube');
  } catch (err) {
    if (triggerBtn) {
      triggerBtn.disabled = false;
      triggerBtn.innerText = '📤 Đẩy YT';
    }
    showToast('❌ Lỗi đẩy lên YouTube: ' + (err && err.message || ''), '⚠️');
    return false;
  }
}

async function pushAllUnsyncedRepoVideosToYouTube(repoKey) {
  if (isPushingBatchToYt || !window.HyuYtBridge || !repoKey || !repoMeta[repoKey]) return { pushed: 0, failed: 0 };
  const meta = repoMeta[repoKey];
  const pid = meta.youtubePlaylistId ? extractPlaylistId(meta.youtubePlaylistId) : '';
  if (!pid || pid === 'WL') return { pushed: 0, failed: 0 };

  const oauthToken = hasValidYouTubeToken() ? ytAccessToken : '';
  if (!window.HyuYtBridge.isConfigured() && !oauthToken) {
    showToast('⚡ Cần cài Cầu Nối YouTube Vĩnh Viễn (~1 phút) để đẩy hàng loạt lên YouTube!', '⚡');
    openYouTubeHub('yt-bridge', repoKey);
    return { pushed: 0, failed: 0 };
  }

  const list = getUnsyncedVideosListForRepo(repoKey);
  if (list.length === 0) return { pushed: 0, failed: 0 };

  isPushingBatchToYt = true;
  renderYtUnsyncedBar();
  let pushed = 0;
  let already = 0;
  let failed = 0;

  for (let i = 0; i < list.length; i++) {
    const v = list[i];
    try {
      const res = await window.HyuYtBridge.pushVideoToYouTube({
        playlistId: pid,
        videoId: v.vid_id,
        oauthToken
      });
      if (res && res.ok) {
        window.HyuYtBridge.markVideoSyncedOnYouTube(repoKey, pid, v.vid_id);
        if (res.alreadyExists) already++;
        else pushed++;
      } else {
        failed++;
      }
    } catch (e) {
      failed++;
    }
  }

  isPushingBatchToYt = false;
  refreshYtUnsyncedUi();
  renderCurrentRepo();
  showToast(
    `🚀 Hoàn tất đẩy lên YouTube: +${pushed} video mới${already ? `, ${already} đã có sẵn` : ''}${failed ? ` (${failed} lỗi)` : ''}!`,
    failed ? '⚠️' : '📺'
  );
  return { pushed, already, failed };
}

function toggleYtSetupGuide(forceState) {
  const box = document.getElementById('ytSetupGuideBox');
  if (!box) return;
  const shouldShow = typeof forceState === 'boolean' ? forceState : (box.style.display === 'none');
  box.style.display = shouldShow ? 'block' : 'none';
}

function showYtSetupError(msg) {
  toggleYtSetupGuide(true);
  const banner = document.getElementById('ytSetupErrorBanner');
  if (banner) {
    banner.style.display = 'block';
    banner.innerHTML = '⚠️ <strong>Chi tiết lỗi:</strong> ' + escapeHtml(msg);
  }
}

function copyFirebaseRulesSnippet() {
  const uidHint = (currentAuthUser && currentAuthUser.uid) ? currentAuthUser.uid : '<YOUR_UID>';
  const text = `{ "rules": { ".read": true, ".write": "auth != null && auth.uid === '${uidHint}'" } }`;
  navigator.clipboard.writeText(text).then(() => {
    showToast('📋 Đã copy Firebase Rules!', '📋');
  }).catch(() => {
    alert(text);
  });
}

async function signInWithGoogleYouTube(forceConsent = false) {
  if (!cloudAuth) {
    showYtSetupError('Không tải được Firebase Auth SDK. Hãy kiểm tra kết nối mạng và tải lại trang.');
    return false;
  }
  const errBanner = document.getElementById('ytSetupErrorBanner');
  if (errBanner) errBanner.style.display = 'none';

  try {
    const provider = new firebase.auth.GoogleAuthProvider();
    provider.addScope('https://www.googleapis.com/auth/youtube.readonly');
    provider.addScope('https://www.googleapis.com/auth/youtube.force-ssl');
    // Never force prompt:'consent' on repeat logins unless explicitly upgrading scope!
    const customParams = {};
    if (forceConsent) {
      customParams.prompt = 'consent';
    } else if (!currentAuthUser) {
      customParams.prompt = 'select_account';
    }
    if (currentAuthUser && currentAuthUser.email) {
      customParams.login_hint = currentAuthUser.email;
    }
    provider.setCustomParameters(customParams);

    const result = await cloudAuth.signInWithPopup(provider);
    currentAuthUser = result.user;
    const token = result.credential && result.credential.accessToken;
    if (token) {
      saveYouTubeToken(token);
    }
    updateSidebarAccountCard();
    renderYouTubeAuthUI();
    showToast('🎉 Đăng nhập Google & YouTube thành công!', '📺');
    await loadMyYouTubePlaylists(true);
    if (window.HyuYtBridge && window.HyuYtBridge.getQueue().length > 0) {
      flushPendingYouTubePushQueue();
    }
    if (autoSyncEnabled) {
      runBackgroundAutoSync('login');
    }
    return true;
  } catch (err) {
    console.error('Google Sign-In error:', err);
    const code = err && err.code ? err.code : '';
    if (code === 'auth/popup-closed-by-user') {
      showToast('Đã hủy cửa sổ đăng nhập Google', 'ℹ️');
      return false;
    }
    if (code === 'auth/operation-not-allowed') {
      showYtSetupError('Bạn chưa bật nhà cung cấp Google trong Firebase Authentication (xem Bước 2 bên dưới).');
    } else if (code === 'auth/unauthorized-domain') {
      showYtSetupError(`Domain "${window.location.hostname || 'local'}" chưa có trong Authorized domains của Firebase Auth (xem Bước 2 bên dưới).`);
    } else if (code === 'auth/popup-blocked') {
      showYtSetupError('Trình duyệt đang chặn cửa sổ Popup đăng nhập. Hãy cho phép Popup cho trang này rồi bấm đăng nhập lại.');
    } else {
      showYtSetupError(err.message || 'Không thể đăng nhập Google.');
    }
    return false;
  }
}

async function signOutGoogleYouTube() {
  saveYouTubeToken('');
  myYouTubePlaylists = [];
  ytChannelInfo = null;
  if (cloudAuth) {
    try { await cloudAuth.signOut(); } catch(e) {}
  }
  currentAuthUser = null;
  updateSidebarAccountCard();
  renderYouTubeAuthUI();
  showToast('👋 Đã đăng xuất tài khoản Google', '👋');
}

async function ensureYouTubeAccessToken(interactive = true) {
  if (hasValidYouTubeToken()) return ytAccessToken;
  if (!interactive) return '';
  const ok = await signInWithGoogleYouTube();
  return ok ? ytAccessToken : '';
}

async function ytApiFetch(endpoint, params = {}, token = '', silent = false, explicitApiKey = '') {
  const url = new URL('https://www.googleapis.com/youtube/v3/' + endpoint);
  for (let k in params) {
    if (params[k] !== undefined && params[k] !== null && params[k] !== '') {
      url.searchParams.set(k, params[k]);
    }
  }
  const headers = { 'Accept': 'application/json' };
  if (token) {
    headers['Authorization'] = 'Bearer ' + token;
  } else {
    url.searchParams.set('key', explicitApiKey || ytPublicApiKey || firebaseConfig.apiKey);
  }

  const res = await fetch(url.toString(), { headers });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const apiErr = json.error || {};
    const reason = (apiErr.errors && apiErr.errors[0] && apiErr.errors[0].reason) || apiErr.status || '';
    const msg = apiErr.message || `HTTP ${res.status}`;
    if (res.status === 401) {
      if (token) {
        saveYouTubeToken('');
        renderYouTubeAuthUI();
        updateSidebarAccountCard();
      }
      const err = new Error('Phiên đăng nhập YouTube đã hết hạn (401). Hãy cài Khóa API vĩnh viễn hoặc kết nối lại Google!');
      err.httpStatus = 401;
      err.reason = 'auth_needed';
      throw err;
    }
    if (res.status === 403 && reason === 'commentsDisabled') {
      const err = new Error('Chủ kênh đã tắt bình luận cho video này.');
      err.httpStatus = 403;
      err.reason = 'comments_disabled';
      throw err;
    }
    if (res.status === 403 && (reason === 'insufficientPermissions' || msg.toLowerCase().includes('insufficient authentication scopes'))) {
      const err = new Error('Token Google hiện tại chưa có quyền đọc bình luận (youtube.force-ssl).');
      err.httpStatus = 403;
      err.reason = 'insufficient_scope';
      throw err;
    }
    if (res.status === 403 && (reason === 'accessNotConfigured' || reason === 'forbidden' || msg.toLowerCase().includes('not been used') || msg.toLowerCase().includes('permission denied'))) {
      if (!silent) {
        showYtSetupError('YouTube Data API v3 chưa được bật trên khóa API hiện tại (xem Bước 1 bên dưới hoặc dán YouTube API Key riêng).');
      }
      const err = new Error('Chưa cấu hình YouTube API Key hoặc chưa kết nối Google.');
      err.httpStatus = 403;
      err.reason = 'api_disabled';
      throw err;
    }
    const err = new Error(msg);
    err.httpStatus = res.status;
    err.reason = reason;
    throw err;
  }
  return json;
}

// Circuit-breaker when public YouTube Data API v3 hits daily quota (403 quotaExceeded)
// Prevents background ChannelRail hydration/live-scan loops from spamming hundreds of 403 requests!
let ytPublicQuotaBlockedUntil = 0;

function isYouTubeDailyQuotaError(err) {
  if (!err) return false;
  const st = Number(err.httpStatus) || 0;
  const reason = String(err.reason || '').toLowerCase();
  const msg = String(err.message || '').toLowerCase();
  if (st !== 403 && !reason.includes('quota') && !msg.includes('quota')) return false;
  return reason === 'quotaexceeded' || reason === 'dailylimitexceeded' || /exceeded.*quota|quotaexceeded|dailylimitexceeded/i.test(msg);
}

function markYouTubeQuotaCooldown(minutes = 15) {
  ytPublicQuotaBlockedUntil = Date.now() + (minutes * 60 * 1000);
}

function isYouTubeBackgroundQuotaPaused() {
  return Date.now() < ytPublicQuotaBlockedUntil;
}

// Smart public YouTube Data API v3 fetcher:
// 1. Permanent YouTube API Key (0 login forever!)
// 2. Valid Google OAuth Token (if signed in)
// 3. Fallback Firebase API Key (works automatically if user adds YouTube Data API v3 to their Firebase key!)
async function ytApiFetchPublic(endpoint, params = {}) {
  try {
    if (ytPublicApiKey) {
      try {
        return await ytApiFetch(endpoint, params, '', true, ytPublicApiKey);
      } catch (e) {
        if (e.reason === 'comments_disabled') throw e;
        if (isYouTubeDailyQuotaError(e)) markYouTubeQuotaCooldown(15);
        if (hasValidYouTubeToken()) {
          return await ytApiFetch(endpoint, params, ytAccessToken, true);
        }
        throw e;
      }
    }
    if (hasValidYouTubeToken()) {
      return await ytApiFetch(endpoint, params, ytAccessToken, true);
    }
    // Try Firebase key silently (succeeds immediately once user ticks YouTube Data API v3 on their Browser Key in GCP!)
    return await ytApiFetch(endpoint, params, '', true, firebaseConfig.apiKey);
  } catch (err) {
    if (isYouTubeDailyQuotaError(err)) markYouTubeQuotaCooldown(15);
    throw err;
  }
}

async function loadMyYouTubePlaylists(forceRefresh = false) {
  const statusEl = document.getElementById('ytPlaylistsStatus');
  const gridEl = document.getElementById('ytPlaylistsGrid');
  if (!forceRefresh && myYouTubePlaylists.length > 0) {
    renderYouTubePlaylistsList();
    return myYouTubePlaylists;
  }

  // Prefer Permanent Bridge when OAuth token is not active (zero login popups!)
  if (!hasValidYouTubeToken() && window.HyuYtBridge && window.HyuYtBridge.isConfigured()) {
    if (statusEl) statusEl.innerHTML = `<span style="color:var(--primary);">⏳ Đang tải danh sách phát qua ⚡ Cầu Nối YouTube Vĩnh Viễn...</span>`;
    if (gridEl) gridEl.innerHTML = '';
    try {
      const bRes = await window.HyuYtBridge.fetchPlaylistsViaBridge();
      if (bRes.channelTitle) {
        ytChannelInfo = { title: bRes.channelTitle, id: bRes.channelId || '' };
      }
      const playlists = Array.isArray(bRes.playlists) ? bRes.playlists.slice() : [];
      playlists.unshift({
        id: bRes.likesPlaylistId || 'LL',
        title: '❤️ Video Đã Thích (Liked Videos)',
        description: 'Toàn bộ các video bạn đã bấm Thích trên YouTube',
        thumb: '',
        itemCount: 'All',
        privacy: 'private',
        isSpecial: true
      });
      myYouTubePlaylists = playlists;
      renderYouTubeAuthUI();
      renderYouTubePlaylistsList();
      if (statusEl) {
        statusEl.innerHTML = `✅ Đã tải <strong>${playlists.length}</strong> danh sách phát qua <strong>⚡ Cầu Nối Vĩnh Viễn</strong> (kể cả Riêng tư).`;
      }
      return playlists;
    } catch (err) {
      if (statusEl) statusEl.innerHTML = `<span style="color:var(--accent-danger);">❌ Lỗi Cầu Nối: ${escapeHtml(err.message)}</span>`;
      return [];
    }
  }

  const token = await ensureYouTubeAccessToken(true);
  if (!token) return [];

  if (statusEl) statusEl.innerHTML = `<span style="color:var(--primary);">⏳ Đang tải toàn bộ danh sách phát từ tài khoản YouTube của bạn...</span>`;
  if (gridEl) gridEl.innerHTML = '';

  try {
    // 1. Fetch user channel & Liked Videos ID
    let likesPlaylistId = 'LL';
    try {
      const chRes = await ytApiFetch('channels', { part: 'snippet,contentDetails', mine: 'true' }, token);
      if (chRes.items && chRes.items.length > 0) {
        const ch = chRes.items[0];
        ytChannelInfo = { title: ch.snippet?.title || '', id: ch.id };
        likesPlaylistId = ch.contentDetails?.relatedPlaylists?.likes || 'LL';
      }
    } catch (e) {
      console.warn('Channel lookup warning:', e.message);
    }

    // 2. Paginate ALL user playlists (public, unlisted, AND private!)
    const playlists = [];
    let pageToken = '';
    let pageGuard = 0;
    do {
      const plRes = await ytApiFetch('playlists', {
        part: 'snippet,contentDetails,status',
        mine: 'true',
        maxResults: '50',
        pageToken
      }, token);
      (plRes.items || []).forEach(it => {
        playlists.push({
          id: it.id,
          title: it.snippet?.title || 'Danh sách phát',
          description: it.snippet?.description || '',
          thumb: it.snippet?.thumbnails?.medium?.url || it.snippet?.thumbnails?.default?.url || '',
          itemCount: it.contentDetails?.itemCount ?? 0,
          privacy: it.status?.privacyStatus || 'public'
        });
      });
      pageToken = plRes.nextPageToken || '';
      pageGuard++;
    } while (pageToken && pageGuard < 20);

    // 3. Prepend Liked Videos ("Video đã thích")
    let likedCount = '';
    try {
      const llRes = await ytApiFetch('playlistItems', { part: 'id', playlistId: likesPlaylistId, maxResults: '1' }, token);
      if (llRes.pageInfo && typeof llRes.pageInfo.totalResults === 'number') {
        likedCount = llRes.pageInfo.totalResults;
      }
    } catch(e) {}

    playlists.unshift({
      id: likesPlaylistId,
      title: '❤️ Video Đã Thích (Liked Videos)',
      description: 'Toàn bộ các video bạn đã bấm Thích trên YouTube',
      thumb: '',
      itemCount: likedCount || 'All',
      privacy: 'private',
      isSpecial: true
    });

    myYouTubePlaylists = playlists;
    renderYouTubeAuthUI();
    renderYouTubePlaylistsList();
    if (statusEl) {
      statusEl.innerHTML = `✅ Tìm thấy <strong>${playlists.length}</strong> mục lưu trữ / danh sách phát trong tài khoản YouTube của bạn (bao gồm cả mục Riêng tư).`;
    }
    return playlists;
  } catch (err) {
    if (statusEl) {
      statusEl.innerHTML = `<span style="color:var(--accent-danger);">❌ ${escapeHtml(err.message)}</span>`;
    }
    return [];
  }
}

function renderYouTubePlaylistsList() {
  const grid = document.getElementById('ytPlaylistsGrid');
  if (!grid) return;

  const q = (document.getElementById('ytPlaylistSearchInput')?.value || '').toLowerCase().trim();
  const filtered = myYouTubePlaylists.filter(p => !q || p.title.toLowerCase().includes(q) || p.id.toLowerCase().includes(q));

  if (filtered.length === 0) {
    grid.innerHTML = `<div style="grid-column:1/-1; text-align:center; padding:26px; color:var(--text-muted); font-size:0.86rem;">Không tìm thấy playlist nào khớp với từ khóa "${escapeHtml(q)}".</div>`;
    return;
  }

  // Build map of playlistId -> linked repo name
  const linkedMap = {};
  for (let k of getContentRepoKeys()) {
    const pid = repoMeta[k].youtubePlaylistId;
    if (pid) linkedMap[pid] = repoMeta[k].name;
  }

  const targetName = (repoMeta[activeSyncTargetRepo] && repoMeta[activeSyncTargetRepo].name) || 'Kho đang chọn';

  grid.innerHTML = filtered.map(pl => {
    const privLabel = pl.privacy === 'private' ? '🔒 Riêng tư' : (pl.privacy === 'unlisted' ? '🔗 Không công khai' : '🌐 Công khai');
    const linkedRepoName = linkedMap[pl.id];
    const thumbHtml = pl.thumb
      ? `<img class="yt-pl-thumb" src="${escapeAttr(pl.thumb)}" alt="" loading="lazy">`
      : `<div class="yt-pl-thumb" style="display:flex; align-items:center; justify-content:center; font-size:1.5rem; background:linear-gradient(135deg,#dc2626,#7c3aed);">${pl.isSpecial ? '❤️' : '📺'}</div>`;

    return `
      <div class="yt-pl-card">
        <div class="yt-pl-top">
          ${thumbHtml}
          <div class="yt-pl-info">
            <div class="yt-pl-title" title="${escapeAttr(pl.title)}">${escapeHtml(pl.title)}</div>
            <div class="yt-pl-meta">
              <span class="yt-privacy-badge ${escapeAttr(pl.privacy)}">${privLabel}</span>
              <span>🎬 ${pl.itemCount} video</span>
              ${linkedRepoName ? `<span class="yt-linked-tag">✅ ${escapeHtml(linkedRepoName)}</span>` : ''}
            </div>
          </div>
        </div>
        <div class="yt-pl-actions">
          <button type="button" class="yt-pl-btn primary" data-pl-id="${escapeAttr(pl.id)}" data-pl-title="${escapeAttr(pl.title)}" onclick="syncPlaylistIntoRepo(this.dataset.plId, activeSyncTargetRepo, this.dataset.plTitle)">
            📥 Kéo vào "${escapeHtml(targetName.slice(0, 18))}"
          </button>
          <button type="button" class="yt-pl-btn" data-pl-id="${escapeAttr(pl.id)}" onclick="createRepoFromYouTubePlaylist(this.dataset.plId)">
            ➕ Tạo Kho Mới
          </button>
        </div>
      </div>
    `;
  }).join('');
}

// Parse YouTube ISO-8601 duration including multi-day videos (e.g. P6DT1H57M26S -> 145:57:26)
function parseIsoDuration(iso) {
  if (!iso || typeof iso !== 'string') return 0;
  const m = iso.match(/^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  if (!m) return 0;
  const weeks = parseInt(m[1] || '0', 10);
  const days = parseInt(m[2] || '0', 10);
  const hours = parseInt(m[3] || '0', 10);
  const mins = parseInt(m[4] || '0', 10);
  const secs = parseInt(m[5] || '0', 10);
  return (((weeks * 7 + days) * 24 + hours) * 3600) + (mins * 60) + secs;
}

function formatDurationSec(sec) {
  if (!sec || sec <= 0) return '00:00';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function extractPlaylistId(input) {
  if (!input) return '';
  const trimmed = input.trim();
  const m = trimmed.match(/[?&]list=([a-zA-Z0-9_-]+)/);
  if (m) return m[1];
  if (/^[a-zA-Z0-9_-]{2,}$/.test(trimmed)) return trimmed;
  return '';
}

function autoClassifyVideo(title, isShort = false) {
  const t = (title || '').toLowerCase();
  if (isShort) {
    return {
      genre: 'Shorts / Highlight',
      desc: 'Clip highlight & recap nhanh được đồng bộ trực tiếp từ YouTube.'
    };
  }
  if (/ngự thú|sủng thú|ngự long|nuôi rồng|thuần thú|pet/.test(t)) {
    return {
      genre: 'Ngự Thú / Sủng Vật',
      desc: 'Main thức tỉnh thiên phú khế ước đặc biệt, bồi dưỡng linh sủng tiến hóa thành thần thú thượng cổ.'
    };
  }
  if (/tu tiên|tiên tôn|tiên đế|lão tổ|luyện khí|đan thần|tu vi|trúc cơ/.test(t)) {
    return {
      genre: 'Tiên Hiệp / Tu Chân',
      desc: 'Bối cảnh tu chân tranh đoạt thiên địa linh khí, đột phá cảnh giới thần tốc chém yêu trừ ma.'
    };
  }
  if (/mạt thế|zombie|tận thế|virus|đóng băng|thiên tai/.test(t)) {
    return {
      genre: 'Mạt Thế Sinh Tồn',
      desc: 'Thế giới rơi vào thảm họa tận thế, nhân vật chính thức tỉnh dị năng và lập căn cứ sinh tồn.'
    };
  }
  if (/học viện|pháp sư|ma pháp/.test(t)) {
    return {
      genre: 'Học Viện Ma Pháp',
      desc: 'Thế giới ma pháp đỉnh cao, nhân vật chính sở hữu hệ ma pháp hiếm có liên tục out trình.'
    };
  }
  if (/sát thủ|lính đánh thuê|báo thù|đặc vụ|giang hồ/.test(t)) {
    return {
      genre: 'Đô Thị Hành Động',
      desc: 'Thân thủ kinh hoàng giữa lòng đô thị, từng bước trừ gian diệt ác và bảo vệ người thân.'
    };
  }
  if (/kiếm thần|kiếm thánh|võ lâm|võ thần|chiến thần/.test(t)) {
    return {
      genre: 'Võ Hiệp Kiếm Đạo',
      desc: 'Hành trình ngộ kiếm đạo tuyệt đỉnh thiên hạ, tung hoành tứ hải bát hoang.'
    };
  }
  return {
    genre: 'Huyền Huyễn / Review',
    desc: 'Video tuyển chọn được đồng bộ trực tiếp từ danh sách phát YouTube.'
  };
}

function updateYtProgress(visible, title, percent, detail = '') {
  const box = document.getElementById('ytSyncProgressBox');
  const txt = document.getElementById('ytSyncProgressText');
  const fill = document.getElementById('ytSyncProgressFill');
  const det = document.getElementById('ytSyncProgressDetail');
  if (!box) return;
  box.style.display = visible ? 'block' : 'none';
  if (txt) txt.innerText = title || '';
  if (fill) fill.style.width = Math.max(0, Math.min(100, percent || 0)) + '%';
  if (det) det.innerText = detail || '';
}

// ================== RESILIENT ZERO-MISS YOUTUBE SYNC & AUDIT ENGINE ==================
const YT_SYNC_AUDIT_STORAGE = 'hyu_yt_sync_audit_v1';
let ytSyncAuditByRepo = {};
let bridgeSupportsVideosBatch = true;
try {
  const savedAud = JSON.parse(localStorage.getItem(YT_SYNC_AUDIT_STORAGE) || '{}');
  if (savedAud && typeof savedAud === 'object') ytSyncAuditByRepo = savedAud;
} catch (e) {}

function saveYtSyncAudit(repoKey, audit) {
  if (!repoKey || !audit) return;
  ytSyncAuditByRepo[repoKey] = { ...audit, savedAt: Date.now() };
  try { localStorage.setItem(YT_SYNC_AUDIT_STORAGE, JSON.stringify(ytSyncAuditByRepo)); } catch (e) {}
  if (currentRepo === repoKey && repoMeta[repoKey]) {
    const linkedBar = document.getElementById('repoLinkedPlaylistBar');
    if (linkedBar && repoMeta[repoKey].youtubePlaylistId) {
      linkedBar.style.display = 'block';
      linkedBar.innerHTML = buildLinkedPlaylistBarHtml(repoKey, repoMeta[repoKey]);
    }
  }
}

function buildLinkedPlaylistBarHtml(repoKey, meta) {
  if (!meta || !meta.youtubePlaylistId) return '';
  const plUrl = meta.youtubePlaylistId === 'LL'
    ? 'https://www.youtube.com/playlist?list=LL'
    : `https://www.youtube.com/playlist?list=${encodeURIComponent(meta.youtubePlaylistId)}`;
  const aud = ytSyncAuditByRepo[repoKey];
  const zeroDurCount = getRepoData(repoKey).filter(v => v && (!v.seconds || v.seconds <= 0)).length;
  let auditPill = '';
  if (aud && aud.savedAt) {
    const unavailTxt = aud.unavailableCount > 0 ? ` • ${aud.unavailableCount} ẩn/xóa trên YT` : '';
    const dupTxt = aud.duplicateInPlaylistCount > 0 ? ` • ${aud.duplicateInPlaylistCount} trùng` : '';
    const tip = `YouTube báo: ${aud.totalReportedByYt || aud.validCount} | Hợp lệ: ${aud.validCount}${unavailTxt}${dupTxt}${aud.retriesUsed ? ` | Tự thử lại: ${aud.retriesUsed} lần` : ''}`;
    if (aud.reachedEnd && zeroDurCount === 0) {
      auditPill = `<span class="linked-playlist-pill" style="background:rgba(35,165,90,0.16); border-color:rgba(35,165,90,0.42); color:var(--accent-emerald);" title="${escapeAttr(tip)}">✅ Khớp 100% (${aud.validCount} video${unavailTxt})</span>`;
    } else if (!aud.reachedEnd) {
      auditPill = `<span class="linked-playlist-pill" style="background:rgba(240,178,50,0.16); border-color:rgba(240,178,50,0.42); color:var(--accent-amber);" title="${escapeAttr(tip)}">⚠️ Chưa đọc hết trang — bấm Đồng Bộ lại</span>`;
    }
  }
  const repairBtn = zeroDurCount > 0
    ? `<button type="button" class="modal-story-mini-btn" style="border-color:rgba(240,178,50,0.45); color:var(--accent-amber);" onclick="repairMissingDurationsForRepo('${escapeAttr(repoKey)}')" title="Lấy lại thời lượng thật cho các video bị thiếu thời lượng">🔧 Vá thời lượng (${zeroDurCount})</button>`
    : '';
  const plDisplayTitle = meta.youtubePlaylistTitle || meta.youtubePlaylistId;
  return `
    <span class="linked-playlist-pill" title="Đã liên kết YouTube: ${escapeAttr(plDisplayTitle)}">
      <span>📺 Đã liên kết YouTube:</span>
      <a href="${plUrl}" target="_blank" rel="noopener noreferrer" title="${escapeAttr(plDisplayTitle)}" style="color:var(--ink-primary); text-decoration:underline;">${escapeHtml(plDisplayTitle)}</a>
    </span>
    ${auditPill}
    ${repairBtn}
  `;
}

function isTransientYouTubeError(err) {
  if (!err) return false;
  if (err.isTransient) return true;
  if (err.reason === 'api_disabled' || err.reason === 'auth_needed' || err.reason === 'insufficient_scope') return false;
  const st = Number(err.httpStatus) || 0;
  const msg = String(err.message || '');
  if (st === 401 || st === 404 || st === 400) return false;
  if (st === 429 || st >= 500) return true;
  if (st === 403) return /rateLimitExceeded|userRateLimitExceeded/i.test(msg) && !/quotaExceeded|dailyLimitExceeded|exceeded.*quota/i.test(msg);
  if (err.name === 'TypeError' || /Failed to fetch|NetworkError|Load failed|timeout|backendError|internalError|temporarily|high demand|503|500/i.test(msg)) return true;
  return false;
}

async function withYtRetry(fn, opts = {}) {
  const maxRetries = opts.maxRetries ?? 3;
  const baseDelayMs = opts.baseDelayMs ?? 900;
  const onRetry = opts.onRetry || null;
  let lastErr = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn(attempt);
    } catch (err) {
      lastErr = err;
      if (attempt >= maxRetries || !isTransientYouTubeError(err)) {
        throw err;
      }
      const delayMs = Math.min(6000, Math.round(baseDelayMs * Math.pow(2, attempt)));
      if (onRetry) onRetry(attempt + 1, maxRetries, err, delayMs);
      await new Promise(r => setTimeout(r, delayMs));
    }
  }
  throw lastErr;
}

async function fetchYouTubeVideosBatchResilient(vidIds = [], opts = {}) {
  const { token = '', silent = false, onProgress = null, retryCounter = null } = opts;
  const durationMap = {};
  const channelMap = {};
  const uniqueIds = Array.from(new Set((vidIds || []).filter(Boolean)));
  if (uniqueIds.length === 0) return { durationMap, channelMap, missingIds: [] };

  const fetchOneChunk = async (chunkIds) => {
    const idsCsv = chunkIds.join(',');
    const vData = await withYtRetry(async () => {
      try {
        return await ytApiFetch('videos', {
          part: 'contentDetails,snippet',
          id: idsCsv
        }, token, silent);
      } catch (apiErr) {
        // Fallback to Permanent Bridge videosBatch when public API key / OAuth is unavailable!
        if (bridgeSupportsVideosBatch && window.HyuYtBridge && window.HyuYtBridge.isConfigured() && typeof window.HyuYtBridge.fetchVideosBatchViaBridge === 'function') {
          try {
            return await window.HyuYtBridge.fetchVideosBatchViaBridge(idsCsv);
          } catch (brErr) {
            if (/Hành động không hợp lệ|videosBatch/i.test(brErr.message || '')) {
              bridgeSupportsVideosBatch = false;
            }
            throw apiErr;
          }
        }
        throw apiErr;
      }
    }, {
      maxRetries: 3,
      onRetry: (n) => { if (retryCounter) retryCounter.count++; }
    });
    (vData.items || []).forEach(v => {
      durationMap[v.id] = parseIsoDuration(v.contentDetails?.duration || '');
      if (v.snippet?.channelTitle) channelMap[v.id] = v.snippet.channelTitle;
    });
  };

  // Pass 1: Fast 50-ID batches with automatic retry
  const failedBatchIds = [];
  const chunkSize = 50;
  for (let i = 0; i < uniqueIds.length; i += chunkSize) {
    const chunk = uniqueIds.slice(i, i + chunkSize);
    try {
      await fetchOneChunk(chunk);
    } catch (e) {
      console.warn('Batch videos metadata warning (queued for Pass-2 recovery):', e.message);
      failedBatchIds.push(...chunk);
    }
    if (onProgress) {
      const done = Math.min(uniqueIds.length, i + chunkSize);
      const pct = 55 + Math.round((done / Math.max(1, uniqueIds.length)) * 35);
      onProgress(`⏱ Đang lấy thời lượng & kênh chi tiết...`, pct, `${done} / ${uniqueIds.length} video`);
    }
  }

  // Pass 2: Targeted recovery in tiny 10-ID sub-batches for any failed chunk so 1 bad ID can't poison 49 healthy videos!
  if (failedBatchIds.length > 0) {
    const subSize = 10;
    for (let i = 0; i < failedBatchIds.length; i += subSize) {
      const subChunk = failedBatchIds.slice(i, i + subSize);
      if (onProgress) {
        onProgress(`🔧 Đang tự động vá thời lượng cụm bị lỗi...`, 93, `${Math.min(failedBatchIds.length, i + subSize)} / ${failedBatchIds.length} video`);
      }
      try {
        await fetchOneChunk(subChunk);
      } catch (e2) {
        console.warn('Pass-2 metadata recovery still skipped chunk:', e2.message);
      }
    }
  }

  const missingIds = uniqueIds.filter(id => !(durationMap[id] > 0));
  return { durationMap, channelMap, missingIds };
}

async function repairMissingDurationsForRepo(repoKey) {
  if (!repoKey || !repoMeta[repoKey] || repoMeta[repoKey].type !== 'video') return 0;
  const list = getRepoData(repoKey);
  const zeroVids = list.filter(v => v && v.vid_id && (!v.seconds || v.seconds <= 0));
  if (zeroVids.length === 0) {
    showToast('✅ Toàn bộ video trong kho này đều đã có thời lượng đầy đủ!', '⏱');
    return 0;
  }
  const token = hasValidYouTubeToken() ? ytAccessToken : '';
  showToast(`🔧 Đang lấy lại thời lượng cho ${zeroVids.length} video...`, '⏱');
  const { durationMap, channelMap } = await fetchYouTubeVideosBatchResilient(
    zeroVids.map(v => v.vid_id),
    { token, silent: true }
  );
  let fixed = 0;
  const updated = list.map(v => {
    if (!v || !v.vid_id) return v;
    const sec = durationMap[v.vid_id] || 0;
    if (sec > 0 && (!v.seconds || v.seconds <= 0)) {
      fixed++;
      return {
        ...v,
        seconds: sec,
        duration: formatDurationSec(sec),
        channel: (channelMap[v.vid_id] && (!v.channel || v.channel === 'YouTube' || v.channel === 'Kênh mới'))
          ? channelMap[v.vid_id]
          : v.channel
      };
    }
    return v;
  });
  if (fixed > 0) {
    updated.sort((a, b) => (b.seconds || 0) - (a.seconds || 0));
    saveRepoData(repoKey, updated, true);
    if (ytSyncAuditByRepo[repoKey]) {
      ytSyncAuditByRepo[repoKey].missingDurationCount = Math.max(0, zeroVids.length - fixed);
      saveYtSyncAudit(repoKey, ytSyncAuditByRepo[repoKey]);
    }
    if (currentRepo === repoKey) renderCurrentRepo();
    showToast(`✅ Đã vá thành công thời lượng thật cho ${fixed} / ${zeroVids.length} video!`, '⏱');
  } else {
    showToast('⚠️ Chưa lấy thêm được thời lượng (có thể video là livestream/đã ẩn hoặc cần nhập YouTube API Key).', 'ℹ️');
  }
  return fixed;
}

async function fetchAllPlaylistVideosFromYouTube(playlistId, onProgress, isShortHint = false, token = '', silent = false) {
  const rawItems = [];
  const seen = new Set();
  const visitedPageTokens = new Set();
  let pageToken = '';
  let pageNum = 0;
  let totalEst = 0;
  let unavailableCount = 0;
  let duplicateInPlaylistCount = 0;
  const retryCounter = { count: 0 };
  const MAX_PAGES = 400; // Up to 20,000 videos (covers huge Liked Videos LL playlists too!)

  // Step 1: Resilient paginated playlistItems crawl with 3x auto-retry per page!
  let useBridgeForItems = Boolean(!token && playlistId === 'LL' && window.HyuYtBridge && window.HyuYtBridge.isConfigured());
  do {
    pageNum++;
    const curTok = pageToken;
    const data = await withYtRetry(async () => {
      if (useBridgeForItems) {
        return await window.HyuYtBridge.fetchPlaylistItemsViaBridge(playlistId, curTok);
      }
      try {
        return await ytApiFetch('playlistItems', {
          part: 'snippet,contentDetails',
          playlistId,
          maxResults: '50',
          pageToken: curTok
        }, token, silent);
      } catch (e) {
        if (window.HyuYtBridge && window.HyuYtBridge.isConfigured() && !isTransientYouTubeError(e)) {
          useBridgeForItems = true;
          return await window.HyuYtBridge.fetchPlaylistItemsViaBridge(playlistId, curTok);
        }
        throw e;
      }
    }, {
      maxRetries: 3,
      onRetry: (n, maxR, err, delayMs) => {
        retryCounter.count++;
        if (onProgress) {
          onProgress(`⏳ Trang ${pageNum} bị chập chờn — tự thử lại lần ${n}/${maxR}...`, Math.min(54, pageNum * 5), `Nghỉ ${Math.round(delayMs / 1000)}s để không sót video nào`);
        }
      }
    });

    if (!totalEst && data.pageInfo && data.pageInfo.totalResults) {
      totalEst = data.pageInfo.totalResults;
    }
    (data.items || []).forEach(it => {
      const vidId = it.contentDetails?.videoId || it.snippet?.resourceId?.videoId;
      const title = (it.snippet?.title || '').trim();
      if (!vidId) {
        unavailableCount++;
        return;
      }
      if (!title || title === 'Private video' || title === 'Deleted video') {
        unavailableCount++;
        return;
      }
      if (seen.has(vidId)) {
        duplicateInPlaylistCount++;
        return;
      }
      seen.add(vidId);
      rawItems.push({
        vid_id: vidId,
        title: title.slice(0, 180),
        channel: it.snippet?.videoOwnerChannelTitle || it.snippet?.channelTitle || 'YouTube'
      });
    });

    if (onProgress) {
      const pct = totalEst > 0 ? Math.min(55, Math.round(((rawItems.length + unavailableCount) / totalEst) * 55)) : Math.min(55, pageNum * 10);
      onProgress(`📥 Đang quét danh sách phát (trang ${pageNum})...`, pct, `Đọc được ${rawItems.length}${totalEst ? ' / ' + totalEst : ''} video${unavailableCount ? ` (${unavailableCount} ẩn/xóa)` : ''}`);
    }

    const nextTok = data.nextPageToken || '';
    if (!nextTok || visitedPageTokens.has(nextTok)) {
      pageToken = '';
    } else {
      visitedPageTokens.add(nextTok);
      pageToken = nextTok;
    }
  } while (pageToken && pageNum < MAX_PAGES);

  const reachedEnd = !pageToken;

  // Step 2: 2-Pass resilient /videos enrichment (50-ID chunks + 3x retry + Bridge fallback + 10-ID recovery)
  const { durationMap, channelMap, missingIds } = await fetchYouTubeVideosBatchResilient(
    rawItems.map(x => x.vid_id),
    { token, silent, onProgress, retryCounter }
  );

  // Step 3: Normalize to Hyu Multiverse video schema
  const normalized = rawItems.map(item => {
    const sec = durationMap[item.vid_id] || 0;
    const isShort = isShortHint || (sec > 0 && sec <= 65) || /#shorts/i.test(item.title);
    const durStr = sec > 0 ? formatDurationSec(sec) : (isShort ? '0:45' : '10:00');
    const cls = autoClassifyVideo(item.title, isShort);
    const ch = channelMap[item.vid_id] || item.channel || 'YouTube';
    return {
      title: item.title,
      duration: durStr,
      seconds: sec,
      vid_id: item.vid_id,
      channel: ch,
      link: isShort ? `https://www.youtube.com/shorts/${item.vid_id}` : `https://www.youtube.com/watch?v=${item.vid_id}`,
      thumb: `https://img.youtube.com/vi/${item.vid_id}/mqdefault.jpg`,
      thumb_high: `https://img.youtube.com/vi/${item.vid_id}/hqdefault.jpg`,
      genre: cls.genre,
      desc: cls.desc
    };
  });

  normalized._audit = {
    playlistId,
    totalReportedByYt: totalEst || (rawItems.length + unavailableCount + duplicateInPlaylistCount),
    pagesFetched: pageNum,
    validCount: rawItems.length,
    unavailableCount,
    duplicateInPlaylistCount,
    missingDurationCount: missingIds.length,
    retriesUsed: retryCounter.count,
    reachedEnd
  };
  return normalized;
}

// ================== AUTO-SYNC ENGINE (BACKGROUND AUTOMATIC SYNC) ==================
let autoSyncEnabled = localStorage.getItem('hyu_auto_sync_enabled') !== 'false';
let autoSyncIntervalMin = parseInt(localStorage.getItem('hyu_auto_sync_interval') || '30', 10) || 30;
let lastAutoSyncAt = parseInt(localStorage.getItem('hyu_last_auto_sync_at') || '0', 10) || 0;
let isAutoSyncRunning = false;
let autoSyncTimerHandle = null;

function formatRelativeSyncTime(ts) {
  if (!ts) return 'Chưa chạy lần nào';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  const d = new Date(ts);
  const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (diffSec < 60) return `Vừa xong (${hhmm})`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} phút trước (${hhmm})`;
  const diffHr = Math.floor(diffMin / 60);
  return `${diffHr} giờ trước (${hhmm})`;
}

function updateAutoSyncUI() {
  const toggleEl = document.getElementById('autoSyncToggle');
  const intervalEl = document.getElementById('autoSyncIntervalSelect');
  const pillEl = document.getElementById('autoSyncStatusPill');
  const lastEl = document.getElementById('autoSyncLastRunText');
  const sbSub = document.getElementById('ytSidebarSub');
  const sbIcon = document.getElementById('ytSidebarIcon');

  if (toggleEl) toggleEl.checked = autoSyncEnabled;
  if (intervalEl) intervalEl.value = String(autoSyncIntervalMin);

  if (pillEl) {
    pillEl.classList.remove('off', 'running');
    if (isAutoSyncRunning) {
      pillEl.classList.add('running');
      pillEl.innerText = '⏳ Đang tự đồng bộ...';
    } else if (autoSyncEnabled) {
      pillEl.innerText = '● Đang bật';
    } else {
      pillEl.classList.add('off');
      pillEl.innerText = '○ Đang tắt';
    }
  }

  if (lastEl) {
    const intervalText = autoSyncIntervalMin >= 60 ? `${autoSyncIntervalMin / 60} giờ` : `${autoSyncIntervalMin} phút`;
    lastEl.innerText = isAutoSyncRunning
      ? 'Đang âm thầm quét các kho đã liên kết YouTube...'
      : (autoSyncEnabled
          ? `Lần cuối: ${formatRelativeSyncTime(lastAutoSyncAt)} • Chu kỳ mỗi ${intervalText}`
          : `Đang tắt tự động (vẫn bấm nút Đồng Bộ thủ công bình thường)`);
  }

  if (sbSub) {
    const intervalShort = autoSyncIntervalMin >= 60 ? `${autoSyncIntervalMin / 60}h` : `${autoSyncIntervalMin}p`;
    if (isAutoSyncRunning) {
      sbSub.innerText = '⏳ Đang tự đồng bộ...';
    } else if (autoSyncEnabled) {
      sbSub.innerText = `Tự động • mỗi ${intervalShort}`;
    } else {
      sbSub.innerText = 'Đồng bộ thủ công';
    }
  }
  if (sbIcon) {
    sbIcon.classList.toggle('spin-sync', isAutoSyncRunning);
  }
}

function toggleAutoSyncEnabled(enabled) {
  autoSyncEnabled = Boolean(enabled);
  try { localStorage.setItem('hyu_auto_sync_enabled', String(autoSyncEnabled)); } catch(e) {}
  if (cloudDb) {
    cloudDb.ref('meta/autoSyncConfig').set({ enabled: autoSyncEnabled, intervalMin: autoSyncIntervalMin }).catch(() => {});
  }
  updateAutoSyncUI();
  showToast(autoSyncEnabled ? '🔄 Đã BẬT tự động đồng bộ YouTube!' : '⏸️ Đã tắt tự động đồng bộ (vẫn dùng nút thủ công được)', autoSyncEnabled ? '🔄' : '⏸️');
  if (autoSyncEnabled) {
    runBackgroundAutoSync('toggle');
  }
}

function changeAutoSyncInterval(val) {
  autoSyncIntervalMin = parseInt(val, 10) || 30;
  try { localStorage.setItem('hyu_auto_sync_interval', String(autoSyncIntervalMin)); } catch(e) {}
  if (cloudDb) {
    cloudDb.ref('meta/autoSyncConfig').set({ enabled: autoSyncEnabled, intervalMin: autoSyncIntervalMin }).catch(() => {});
  }
  updateAutoSyncUI();
  showToast(`⏱ Đã đặt chu kỳ tự động đồng bộ: mỗi ${autoSyncIntervalMin >= 60 ? (autoSyncIntervalMin / 60) + ' giờ' : autoSyncIntervalMin + ' phút'}`, '⏱');
}

// Core reusable playlist sync function (used by both automatic background sync & manual buttons)
async function syncPlaylistCore(playlistId, targetRepoKey, opts = {}) {
  const { silent = false, playlistTitle = '', token = '', onProgress = null, updateLinkMeta = true } = opts;
  const pid = extractPlaylistId(playlistId);
  if (!pid || !repoMeta[targetRepoKey] || repoMeta[targetRepoKey].type !== 'video') {
    return { crawled: 0, added: 0, updated: 0, total: 0 };
  }
  const meta = repoMeta[targetRepoKey];

  const crawled = await fetchAllPlaylistVideosFromYouTube(
    pid,
    onProgress,
    Boolean(meta.isShort),
    token,
    silent
  );
  const audit = crawled._audit || {
    playlistId: pid,
    totalReportedByYt: crawled.length,
    pagesFetched: 1,
    validCount: crawled.length,
    unavailableCount: 0,
    duplicateInPlaylistCount: 0,
    missingDurationCount: 0,
    retriesUsed: 0,
    reachedEnd: true
  };

  // Record exact YouTube Playlist snapshot ONLY when all pages reached the end cleanly (never overwrite with partial list!)
  if (window.HyuYtBridge && audit.reachedEnd) {
    window.HyuYtBridge.recordPlaylistSnapshot(targetRepoKey, pid, crawled.map(c => c.vid_id));
    if (currentRepo === targetRepoKey) refreshYtUnsyncedUi();
  }

  // Link playlist ID to this repo if manual/explicit
  if (updateLinkMeta) {
    if (meta.builtin) {
      repoMetaOverrides[targetRepoKey] = {
        ...(repoMetaOverrides[targetRepoKey] || {}),
        youtubePlaylistId: pid,
        youtubePlaylistTitle: playlistTitle || meta.youtubePlaylistTitle || pid
      };
    } else if (customReposMeta[targetRepoKey]) {
      customReposMeta[targetRepoKey].youtubePlaylistId = pid;
      if (playlistTitle) customReposMeta[targetRepoKey].youtubePlaylistTitle = playlistTitle;
    }
    saveRepoMetaToStorageAndCloud();
  }

  // Smart merge: preserve existing curated genres/descs, enrich missing fields, add new videos
  // In silent Auto-Sync mode, respect videos that the user explicitly deleted!
  const curData = getRepoData(targetRepoKey);
  const deletedSet = silent ? new Set(deletedItemIdsByRepo[targetRepoKey] || []) : new Set();
  const existingMap = {};
  curData.forEach(v => { if (v && v.vid_id) existingMap[v.vid_id] = v; });

  let addedCount = 0;
  let updatedCount = 0;
  const seenIds = new Set();
  const merged = [];

  crawled.forEach(cItem => {
    if (deletedSet.has(cItem.vid_id)) return;
    seenIds.add(cItem.vid_id);
    if (existingMap[cItem.vid_id]) {
      const old = { ...existingMap[cItem.vid_id] };
      old.title = cItem.title || old.title;
      if (cItem.seconds > 0 && (!old.seconds || old.duration === '00:00')) {
        old.seconds = cItem.seconds;
        old.duration = cItem.duration;
        updatedCount++;
      }
      if (cItem.channel && (!old.channel || old.channel === 'Kênh mới' || old.channel === 'Chưa rõ')) {
        old.channel = cItem.channel;
      }
      merged.push(old);
    } else {
      addedCount++;
      merged.push(cItem);
    }
  });

  // Preserve older cached videos that YouTube might temporarily hide
  curData.forEach(old => {
    if (old && old.vid_id && !seenIds.has(old.vid_id)) {
      merged.push(old);
    }
  });

  // Self-heal any remaining older zero-duration videos during manual sync
  let repairedOldCount = 0;
  if (!silent) {
    const staleZeroIds = merged.filter(v => v && v.vid_id && (!v.seconds || v.seconds <= 0) && !seenIds.has(v.vid_id)).map(v => v.vid_id).slice(0, 200);
    if (staleZeroIds.length > 0) {
      try {
        const { durationMap } = await fetchYouTubeVideosBatchResilient(staleZeroIds, { token, silent: true });
        merged.forEach(v => {
          const sec = durationMap[v.vid_id] || 0;
          if (sec > 0 && (!v.seconds || v.seconds <= 0)) {
            v.seconds = sec;
            v.duration = formatDurationSec(sec);
            repairedOldCount++;
          }
        });
      } catch (e) {}
    }
  }

  merged.sort((a, b) => (b.seconds || 0) - (a.seconds || 0));

  // Persist audit telemetry for transparent zero-miss verification
  saveYtSyncAudit(targetRepoKey, audit);

  // In silent background mode, only write if something actually changed!
  if (!silent || addedCount > 0 || updatedCount > 0 || repairedOldCount > 0) {
    saveRepoData(targetRepoKey, merged, true);
  }

  return { crawled: crawled.length, added: addedCount, updated: updatedCount + repairedOldCount, total: merged.length, audit };
}

async function runBackgroundAutoSync(reason = 'timer') {
  if (!autoSyncEnabled || isAutoSyncRunning) return;

  const now = Date.now();
  const intervalMs = autoSyncIntervalMin * 60 * 1000;
  const elapsed = now - lastAutoSyncAt;

  if (reason === 'timer' && (document.visibilityState !== 'visible' || elapsed < intervalMs)) return;
  if (reason === 'startup' && lastAutoSyncAt > 0 && elapsed < intervalMs) return;
  if (reason === 'tab_focus') {
    const focusCooldown = hasValidYouTubeToken() ? 5 * 60 * 1000 : intervalMs;
    if (elapsed < focusCooldown) return;
  }
  if (reason === 'login' && elapsed < 30 * 1000) return;

  const linkedKeys = getContentRepoKeys().filter(k => repoMeta[k].type === 'video' && repoMeta[k].youtubePlaylistId);
  if (linkedKeys.length === 0) return;

  const token = hasValidYouTubeToken() ? ytAccessToken : '';
  isAutoSyncRunning = true;
  updateAutoSyncUI();

  let totalAdded = 0;
  let totalUpdated = 0;
  let syncedReposCount = 0;

  try {
    for (let key of linkedKeys) {
      const m = repoMeta[key];
      const pid = extractPlaylistId(m.youtubePlaylistId);
      if (!pid) continue;
      // Liked Videos ('LL') requires OAuth token or Permanent Bridge; skip quietly if neither
      const hasBridge = Boolean(window.HyuYtBridge && window.HyuYtBridge.isConfigured());
      if (!token && !hasBridge && pid === 'LL') continue;

      try {
        const res = await syncPlaylistCore(pid, key, {
          silent: true,
          token,
          playlistTitle: m.youtubePlaylistTitle || m.name,
          updateLinkMeta: false
        });
        totalAdded += res.added;
        totalUpdated += res.updated;
        syncedReposCount++;
      } catch (err) {
        // If YouTube Data API v3 isn't enabled yet, stop early quietly
        if (err && (err.reason === 'api_disabled' || err.httpStatus === 401)) {
          break;
        }
        // Otherwise skip individual private/inaccessible playlist quietly
        console.warn(`[AutoSync] Skipped ${key}:`, err && err.message);
      }
    }

    if (syncedReposCount > 0) {
      lastAutoSyncAt = Date.now();
      try { localStorage.setItem('hyu_last_auto_sync_at', String(lastAutoSyncAt)); } catch(e) {}
    }

    if (totalAdded > 0 || totalUpdated > 0) {
      updateNavBadges();
  if (typeof renderChannelRail === 'function') renderChannelRail();
      // Gently refresh view ONLY if user is NOT currently watching a video in the modal
      const videoModalOpen = document.getElementById('modalVideoOverlay')?.classList.contains('active');
      if (!videoModalOpen) {
        if (currentRepo === 'home') renderHomePage();
        else renderCurrentRepo();
      }
      if (totalAdded > 0) {
        showToast(`🔄 Tự động đồng bộ: +${totalAdded} video mới từ YouTube!`, '📺');
      }
    }
  } finally {
    isAutoSyncRunning = false;
    updateAutoSyncUI();
  }
}

function initAutoSyncEngine() {
  updateAutoSyncUI();
  // Run initial background check 3 seconds after load so UI renders instantly
  setTimeout(() => {
    runBackgroundAutoSync('startup');
  }, 3000);

  // Periodic check every 60 seconds (fires when interval elapsed)
  if (autoSyncTimerHandle) clearInterval(autoSyncTimerHandle);
  autoSyncTimerHandle = setInterval(() => {
    updateAutoSyncUI();
    runBackgroundAutoSync('timer');
  }, 60 * 1000);

  // Auto-check when returning from YouTube tab back to this web app
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      updateAutoSyncUI();
      runBackgroundAutoSync('tab_focus');
    }
  });
}

async function syncPlaylistIntoRepo(playlistId, targetRepoKey, playlistTitle = '') {
  const pid = extractPlaylistId(playlistId);
  if (!pid) {
    alert('Playlist ID không hợp lệ!');
    return;
  }
  if (!targetRepoKey || !repoMeta[targetRepoKey] || repoMeta[targetRepoKey].type !== 'video') {
    targetRepoKey = getContentRepoKeys().find(k => repoMeta[k].type === 'video') || 'manhua_review';
  }
  const meta = repoMeta[targetRepoKey];
  const resBox = document.getElementById('syncVideoResultBox');
  if (resBox) resBox.style.display = 'none';

  // Use OAuth token if available; skip OAuth popup when Permanent Bridge is configured!
  let token = hasValidYouTubeToken() ? ytAccessToken : '';
  const hasBridge = Boolean(window.HyuYtBridge && window.HyuYtBridge.isConfigured());
  if (!token && !hasBridge && (pid === 'LL' || currentAuthUser)) {
    token = await ensureYouTubeAccessToken(true);
  }

  updateYtProgress(true, `🚀 Đang kết nối YouTube tới "${playlistTitle || pid}"...`, 8, `Đích: ${meta.name}`);

  try {
    const res = await syncPlaylistCore(pid, targetRepoKey, {
      silent: false,
      playlistTitle,
      token,
      updateLinkMeta: true,
      onProgress: (t, p, d) => updateYtProgress(true, t, p, d)
    });

    lastAutoSyncAt = Date.now();
    try { localStorage.setItem('hyu_last_auto_sync_at', String(lastAutoSyncAt)); } catch(e) {}
    updateAutoSyncUI();

    if (currentRepo === targetRepoKey) {
      switchRepo(targetRepoKey);
    } else {
      updateNavBadges();
  if (typeof renderChannelRail === 'function') renderChannelRail();
      if (currentRepo === 'home') renderHomePage();
    }
    renderYouTubePlaylistsList();

    setTimeout(() => updateYtProgress(false), 600);

    if (resBox) {
      const a = res.audit || {};
      const verdictHtml = (a.reachedEnd !== false && !(a.missingDurationCount > 0))
        ? `<span style="color:var(--accent-emerald); font-weight:700;">✅ Đối soát khớp 100% — Đã quét trọn ${a.pagesFetched || 1} trang, không bỏ sót video nào!</span>`
        : `<span style="color:var(--accent-amber); font-weight:700;">⚠️ ${a.reachedEnd === false ? 'Chưa đọc hết trang playlist' : `Còn ${a.missingDurationCount} video thiếu thời lượng`}</span> <button type="button" class="modal-story-mini-btn" style="margin-left:6px;" onclick="repairMissingDurationsForRepo('${escapeAttr(targetRepoKey)}')">🔧 Vá thời lượng</button>`;
      resBox.style.display = 'block';
      resBox.innerHTML = `
        🎉 <strong>Đồng bộ YouTube hoàn tất cho "${escapeHtml(meta.name)}"!</strong><br>
        • ${verdictHtml}<br>
        • YouTube báo tổng: <strong>${a.totalReportedByYt || res.crawled}</strong> mục = <strong style="color:var(--accent-emerald);">${res.crawled}</strong> video hợp lệ${a.unavailableCount ? ` + <strong style="color:var(--ink-muted);">${a.unavailableCount}</strong> bị ẩn/xóa trên YT` : ''}${a.duplicateInPlaylistCount ? ` + <strong style="color:var(--ink-muted);">${a.duplicateInPlaylistCount}</strong> trùng lặp` : ''}${a.retriesUsed ? ` • 🔄 Tự thử lại: <strong>${a.retriesUsed}</strong> lần` : ''}<br>
        • Mới thêm: <strong style="color:var(--accent-emerald);">+${res.added}</strong>${res.updated ? ` • Vá thời lượng: <strong>${res.updated}</strong>` : ''} • Tổng trong kho: <strong>${res.total} video</strong> ${cloudPermissionError ? '(Đã lưu trên máy — mở Rule Firebase để đồng bộ đa thiết bị)' : '☁️ Đã đồng bộ Cloud!'}
      `;
    }
    showToast(`🎉 +${res.added} video mới vào ${meta.name}!`, '📺');
  } catch (err) {
    console.error('YouTube sync error:', err);
    updateYtProgress(false);
    if (resBox) {
      resBox.style.display = 'block';
      resBox.innerHTML = `<span style="color:var(--accent-danger);">❌ Lỗi đồng bộ YouTube: ${escapeHtml(err.message)}</span>`;
    }
  }
}

async function createRepoFromYouTubePlaylist(playlistId) {
  const pl = myYouTubePlaylists.find(p => p.id === playlistId);
  const name = pl ? pl.title.replace(/^❤️\s*/, '') : ('Playlist ' + playlistId.slice(0, 10));
  const isShort = /short|clip|ngắn/i.test(name);
  const colors = ['#38bdf8', '#818cf8', '#f59e0b', '#ec4899', '#10b981', '#a855f7', '#14b8a6'];
  const icons = isShort ? ['⚡', '📱', '🔥'] : ['🎬', '📺', '⚔️', '🐉', '🌟'];
  const idx = getContentRepoKeys().length;

  const newKey = 'custom_' + Date.now();
  customReposMeta[newKey] = {
    type: 'video',
    name: name,
    sub: 'Đồng bộ từ YouTube',
    desc: (pl && pl.description) ? pl.description.slice(0, 180) : `Kho video tự động đồng bộ từ YouTube Playlist "${name}".`,
    icon: pl && pl.isSpecial ? '❤️' : icons[idx % icons.length],
    accent: colors[idx % colors.length],
    unit: isShort ? 'clip' : 'video',
    youtubePlaylistId: playlistId,
    youtubePlaylistTitle: pl ? pl.title : name,
    isShort,
    createdAt: Date.now()
  };

  saveRepoMetaToStorageAndCloud();
  saveRepoData(newKey, [], true);
  activeSyncTargetRepo = newKey;
  populateYtTargetRepoSelect(newKey);
  showToast(`✨ Đã tạo kho "${name}", đang kéo video...`, '📺');

  await syncPlaylistIntoRepo(playlistId, newKey, pl ? pl.title : name);
  switchRepo(newKey);
}

async function syncAllLinkedReposFromYouTube() {
  const linkedKeys = getContentRepoKeys().filter(k => repoMeta[k].type === 'video' && repoMeta[k].youtubePlaylistId);
  if (linkedKeys.length === 0) {
    alert('Chưa có kho nào được gắn YouTube Playlist!');
    return;
  }
  const hasBridge = Boolean(window.HyuYtBridge && window.HyuYtBridge.isConfigured());
  if (!hasBridge && !ytPublicApiKey) {
    const token = await ensureYouTubeAccessToken(true);
    if (!token) return;
  }

  let done = 0;
  for (let key of linkedKeys) {
    done++;
    const m = repoMeta[key];
    updateYtProgress(true, `🚀 [${done}/${linkedKeys.length}] Đang đồng bộ "${m.name}"...`, Math.round((done / linkedKeys.length) * 100), m.youtubePlaylistId);
    await syncPlaylistIntoRepo(m.youtubePlaylistId, key, m.youtubePlaylistTitle || m.name);
  }
  showToast(`✅ Đã đồng bộ xong ${linkedKeys.length} kho từ YouTube!`, '🚀');
}

async function syncFromPastedPlaylistLink(createNew = false) {
  const raw = (document.getElementById('ytDirectPlaylistInput')?.value || '').trim();
  const pid = extractPlaylistId(raw);
  if (!pid) {
    alert('Vui lòng dán đúng link hoặc ID danh sách phát YouTube (ví dụ: https://www.youtube.com/playlist?list=PL...)!');
    return;
  }

  let token = hasValidYouTubeToken() ? ytAccessToken : '';
  if (!token && pid === 'LL') {
    token = await ensureYouTubeAccessToken(true);
    if (!token) return;
  }

  // Try to fetch playlist title first
  let plTitle = '';
  let plDesc = '';
  try {
    const info = await ytApiFetch('playlists', { part: 'snippet', id: pid }, token);
    if (info.items && info.items.length > 0) {
      plTitle = info.items[0].snippet?.title || '';
      plDesc = info.items[0].snippet?.description || '';
    }
  } catch (e) {
    if (!token) {
      // Might be a private playlist — prompt Google login!
      const ok = await signInWithGoogleYouTube();
      if (!ok) return;
      token = ytAccessToken;
      try {
        const info2 = await ytApiFetch('playlists', { part: 'snippet', id: pid }, token);
        if (info2.items && info2.items.length > 0) {
          plTitle = info2.items[0].snippet?.title || '';
          plDesc = info2.items[0].snippet?.description || '';
        }
      } catch(e2) {}
    }
  }

  if (createNew) {
    const name = plTitle || prompt('Đặt tên cho Kho mới từ Playlist này:', 'Kho YouTube Mới');
    if (!name || !name.trim()) return;
    const isShort = /short|clip|ngắn/i.test(name);
    const newKey = 'custom_' + Date.now();
    customReposMeta[newKey] = {
      type: 'video',
      name: name.trim(),
      sub: 'Đồng bộ từ YouTube',
      desc: plDesc ? plDesc.slice(0, 180) : `Kho video kéo thẳng từ YouTube Playlist.`,
      icon: isShort ? '⚡' : '📺',
      accent: '#38bdf8',
      unit: isShort ? 'clip' : 'video',
      youtubePlaylistId: pid,
      youtubePlaylistTitle: plTitle || name.trim(),
      isShort,
      createdAt: Date.now()
    };
    saveRepoMetaToStorageAndCloud();
    saveRepoData(newKey, [], true);
    activeSyncTargetRepo = newKey;
    populateYtTargetRepoSelect(newKey);
    await syncPlaylistIntoRepo(pid, newKey, plTitle || name.trim());
    switchRepo(newKey);
  } else {
    await syncPlaylistIntoRepo(pid, activeSyncTargetRepo, plTitle);
  }
}

async function quickSyncCurrentRepoFromYouTube() {
  const meta = repoMeta[currentRepo];
  if (!meta || meta.type !== 'video') {
    openYouTubeHub();
    return;
  }
  if (meta.youtubePlaylistId && (hasValidYouTubeToken() || (window.HyuYtBridge && window.HyuYtBridge.isConfigured()))) {
    openYouTubeHub('yt-direct', currentRepo);
    await syncPlaylistIntoRepo(meta.youtubePlaylistId, currentRepo, meta.youtubePlaylistTitle || meta.name);
  } else {
    openYouTubeHub('yt-direct', currentRepo);
  }
}

// ================== SYNC ROUTING ==================
function populateYtTargetRepoSelect(preferredKey) {
  const sel = document.getElementById('ytTargetRepoSelect');
  if (!sel) return;
  const videoKeys = getContentRepoKeys().filter(k => repoMeta[k].type === 'video');
  if (preferredKey && repoMeta[preferredKey] && repoMeta[preferredKey].type === 'video') {
    activeSyncTargetRepo = preferredKey;
  } else if (!repoMeta[activeSyncTargetRepo] || repoMeta[activeSyncTargetRepo].type !== 'video') {
    activeSyncTargetRepo = videoKeys[0] || 'manhua_review';
  }
  sel.innerHTML = videoKeys.map(k => {
    const m = repoMeta[k];
    return `<option value="${escapeAttr(k)}" ${k === activeSyncTargetRepo ? 'selected' : ''}>${escapeHtml(m.icon || '🎬')} ${escapeHtml(m.name)}</option>`;
  }).join('');
}

function handleYtTargetRepoChange(repoKey) {
  activeSyncTargetRepo = repoKey;
  renderYouTubePlaylistsList();
}

function switchSyncVideoTab(tabId) {
  ['yt-direct', 'yt-bridge', 'yt-link', 'yt-f12'].forEach(t => {
    const btn = document.getElementById('tabBtn-' + t);
    const panel = document.getElementById('tabPanel-' + t);
    if (btn) btn.classList.toggle('active', t === tabId);
    if (panel) panel.classList.toggle('active', t === tabId);
  });
  if (tabId === 'yt-bridge') renderYtBridgeTab();
}

function openYouTubeHub(initialTab = 'yt-direct', targetRepoKey = null) {
  const preferred = targetRepoKey || (repoMeta[currentRepo]?.type === 'video' ? currentRepo : getSafeFallbackRepoKey('video'));
  populateYtTargetRepoSelect(preferred);
  renderYouTubeAuthUI();
  renderYtBridgeTab();
  updateAutoSyncUI();
  updateYtProgress(false);

  const resBox = document.getElementById('syncVideoResultBox');
  if (resBox) resBox.style.display = 'none';

  if (initialTab === 'setup') {
    switchSyncVideoTab('yt-direct');
    toggleYtSetupGuide(true);
  } else {
    switchSyncVideoTab(initialTab || 'yt-direct');
  }

  document.getElementById('syncVideoModalOverlay').classList.add('active');
  document.body.style.overflow = 'hidden';

  const canAutoLoadPl = hasValidYouTubeToken() || Boolean(window.HyuYtBridge && window.HyuYtBridge.isConfigured());
  if (canAutoLoadPl && myYouTubePlaylists.length === 0) {
    loadMyYouTubePlaylists(false);
  } else if (myYouTubePlaylists.length > 0) {
    renderYouTubePlaylistsList();
  }
}

function openCurrentRepoSync() {
  const meta = repoMeta[currentRepo];
  if (!meta || meta.type === 'portal' || meta.type === 'video') {
    openYouTubeHub('yt-direct', meta && meta.type === 'video' ? currentRepo : getSafeFallbackRepoKey('video'));
  } else {
    const nameEl = document.getElementById('syncComicRepoName');
    if (nameEl) nameEl.innerText = meta.name;
    document.getElementById('syncComicModalOverlay').classList.add('active');
    document.body.style.overflow = 'hidden';
  }
}

function closeSyncVideoModal() {
  document.getElementById('syncVideoModalOverlay').classList.remove('active');
  if (!document.querySelector('.modal-overlay.active')) document.body.style.overflow = '';
}

function closeSyncComicModal() {
  document.getElementById('syncComicModalOverlay').classList.remove('active');
  if (!document.querySelector('.modal-overlay.active')) document.body.style.overflow = '';
}

function copyF12Snippet() {
  const code = `const list = Array.from(document.querySelectorAll('ytd-playlist-video-renderer')).map(el => ({
  title: el.querySelector('#video-title')?.textContent?.trim() || '',
  duration: el.querySelector('ytd-thumbnail-overlay-time-status-renderer #text')?.textContent?.trim() || '',
  link: el.querySelector('#video-title')?.href || ''
})).filter(v => v.title && v.link);
copy(JSON.stringify(list));
alert('Đã copy ' + list.length + ' video!');`;

  navigator.clipboard.writeText(code).then(() => {
    showToast('📋 Đã copy mã F12 vào Clipboard!', '📋');
  }).catch(() => {
    alert('Hãy bôi đen và copy đoạn mã trong khung nhé!');
  });
}

function processVideoSync() {
  const targetKey = activeSyncTargetRepo || (repoMeta[currentRepo]?.type === 'video' ? currentRepo : 'manhua_review');
  const raw = document.getElementById('syncVideoTextarea').value.trim();
  if (!raw) return alert('Vui lòng dán dữ liệu F12!');

  let items = [];
  try {
    const p = JSON.parse(raw);
    if (Array.isArray(p)) items = p;
  } catch(e) {}

  if (items.length === 0) {
    const tableRegex = /(\d+)\s+['"](.+?)['"]\s+['"](\d+:\d+:\d+|\d+:\d+)['"]\s+['"](.+?)['"]/g;
    let m;
    while ((m = tableRegex.exec(raw)) !== null) {
      items.push({ title: m[2], duration: m[3], link: m[4] });
    }
  }

  if (items.length === 0) return alert('Không tìm thấy danh sách video hợp lệ!');

  const curData = getRepoData(targetKey);
  const existingIds = new Set(curData.map(v => v.vid_id).filter(Boolean));
  const newItems = [];
  let duplicates = 0;

  for (let it of items) {
    const vidId = ((it.link || '').match(/(?:[?&]v=|\/shorts\/|youtu\.be\/)([a-zA-Z0-9_-]{11})/) || [])[1];
    if (vidId && existingIds.has(vidId)) {
      duplicates++;
      continue;
    }
    const sec = (it.duration || '0:00').split(':').reduce((acc, time) => (60 * acc) + (+time || 0), 0);
    const cls = autoClassifyVideo(it.title, Boolean(repoMeta[targetKey]?.isShort));
    newItems.push({
      title: it.title,
      duration: it.duration || formatDurationSec(sec),
      seconds: sec,
      vid_id: vidId || '',
      channel: 'Kênh mới',
      link: it.link,
      thumb: vidId ? `https://img.youtube.com/vi/${vidId}/mqdefault.jpg` : 'https://via.placeholder.com/320x180/1e293b/ffffff?text=Video',
      thumb_high: vidId ? `https://img.youtube.com/vi/${vidId}/hqdefault.jpg` : '',
      genre: cls.genre,
      desc: cls.desc
    });
    if (vidId) existingIds.add(vidId);
  }

  const resBox = document.getElementById('syncVideoResultBox');
  if (newItems.length === 0) {
    resBox.style.display = 'block';
    resBox.innerHTML = `ℹ️ Tất cả <strong>${items.length}</strong> video bạn vừa dán đều đã có sẵn trong kho!`;
    return;
  }

  const merged = [...curData, ...newItems].sort((a,b) => (b.seconds || 0) - (a.seconds || 0));
  saveRepoData(targetKey, merged);
  if (currentRepo === targetKey) {
    setupRepoControls();
    renderCurrentRepo();
  }

  resBox.style.display = 'block';
  resBox.innerHTML = `🎉 Đã bổ sung <strong>${newItems.length} video mới</strong> vào "${escapeHtml(repoMeta[targetKey].name)}"! Tổng video: <strong>${merged.length}</strong>.`;
}

const vnComicAliasMap = {
  "võ luyện đỉnh phong": "Martial Peak",
  "đại quản gia là ma hoàng": "Magic Emperor",
  "toàn chức pháp sư": "Versatile Mage",
  "đấu phá thương khung": "Battle Through the Heavens",
  "yêu thần ký": "Tales of Demons and Gods",
  "toàn trí độc giả": "Omniscient Reader",
  "tôi thăng cấp một mình": "Solo Leveling",
  "lookism": "Lookism",
  "nano machine": "Nano Machine",
  "ta là tà đế": "Soul Pact: Working for an Evil God to Pay Off My Debt",
  "thần sủng tiến hóa": "Monster Pet Evolution",
  "bách luyện thành thần": "Principles of Heavens",
  "cổ chân nhân": "Reverend Insanity",
  "đại vương tha mạng": "Spare Me, Great Lord!",
  "nguyên tôn": "Dragon Prince Yuan",
  "linh kiếm sơn": "Spirit Blade Mountain",
  "thần khốc huyễn tưởng": "Spirit Blade Mountain",
  "vạn cổ tối cường tông": "All Hail The Sect Leader",
  "trọng sinh đô thị tu tiên": "Rebirth Of The Urban Immortal Cultivator",
  "chưởng môn khiêm tốn chút": "Stay Low Profile, Sect Chief",
  "mục long sư": "Dragon Tamer",
  "đấu la đại lục": "Soul Land",
  "tinh võ thần quyết": "Astral Sutra",
  "tháp thiên thần": "Tower of God",
  "nghịch thiên tà thần": "Against the Gods",
  "phong khởi thương lam": "The World of Canglan",
  "đảo hải tặc": "One Piece",
  "thanh gươm diệt quỷ": "Demon Slayer: Kimetsu no Yaiba",
  "chú thuật hồi chiến": "Jujutsu Kaisen",
  "học viện siêu anh hùng": "My Hero Academia",
  "vương giả thiên hạ": "Kingdom",
  "naruto": "Naruto",
  "bleach": "Bleach",
  "dragon ball": "Dragon Ball",
  "bảy viên ngọc rồng": "Dragon Ball",
  "thám tử lừng danh conan": "Detective Conan",
  "conan": "Detective Conan",
  "doraemon": "Doraemon",
  "tuyệt thế võ thần": "Peerless Martial God",
  "quỷ bí chi chủ": "Lord of the Mysteries",
  "ta có một tòa nhà ma": "My House of Horrors",
  "lạn kha kỳ duyên": "Lan Ke Qi Yuan",
  "vua đầu bếp soma": "Food Wars",
  "chí tôn đồng thuật sư": "Supreme Eye Master",
  "tối cường phản phái": "Strongest Anti M.E.T.A."
};

async function fetchComicFromAniList(cleanTitle) {
  const lower = cleanTitle.toLowerCase();
  let searchTerm = vnComicAliasMap[lower] || cleanTitle;
  const parenMatch = cleanTitle.match(/\(([^)]+)\)/);
  if (parenMatch) {
    searchTerm = parenMatch[1].trim();
  }

  const query = `
  query ($search: String) {
    Media (search: $search, type: MANGA) {
      id
      title { romaji english native }
      coverImage { extraLarge large medium }
      chapters
      status
      genres
      description(asHtml: false)
      averageScore
    }
  }`;

  try {
    const res = await fetch('https://graphql.anilist.co', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json'
      },
      body: JSON.stringify({ query, variables: { search: searchTerm } })
    });
    if (!res.ok) return null;
    const json = await res.json();
    return json?.data?.Media || null;
  } catch (err) {
    return null;
  }
}

function generateDynamicBookCoverSvg(title, genre) {
  const safeTitle = title.replace(/[<>&"]/g, '');
  const bgColors = [
    ['#1a103c', '#2c1250', '#8b5cf6'],
    ['#062327', '#0b393f', '#10b981'],
    ['#2d1217', '#46151f', '#f43f5e'],
    ['#1e1b18', '#3b2d1d', '#f59e0b']
  ];
  const idx = Math.abs(title.split('').reduce((acc, c) => acc + c.charCodeAt(0), 0)) % bgColors.length;
  const [c1, c2, accent] = bgColors[idx];

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="600" viewBox="0 0 400 600">
    <defs>
      <linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="${c1}"/>
        <stop offset="50%" stop-color="${c2}"/>
        <stop offset="100%" stop-color="#090d16"/>
      </linearGradient>
    </defs>
    <rect width="100%" height="100%" fill="url(#g)"/>
    <rect x="15" y="15" width="370" height="570" rx="8" fill="none" stroke="${accent}" stroke-width="1.5" stroke-opacity="0.3"/>
    <text x="50%" y="70" text-anchor="middle" fill="${accent}" font-family="sans-serif" font-size="12" font-weight="700" letter-spacing="3">HYU COMICS OFFICIAL</text>
    <text x="50%" y="280" text-anchor="middle" fill="#ffffff" font-family="'Lexend', 'Be Vietnam Pro', sans-serif" font-size="24" font-weight="800">${safeTitle.slice(0, 20)}</text>
    ${safeTitle.length > 20 ? `<text x="50%" y="315" text-anchor="middle" fill="#e2e8f0" font-family="'Lexend', 'Be Vietnam Pro', sans-serif" font-size="20" font-weight="700">${safeTitle.slice(20, 42)}</text>` : ''}
    <rect x="150" y="360" width="100" height="28" rx="14" fill="${accent}" fill-opacity="0.2"/>
    <text x="50%" y="379" text-anchor="middle" fill="${accent}" font-family="sans-serif" font-size="12" font-weight="600">${genre || 'MANGA'}</text>
  </svg>`;

  return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
}

async function processComicSync() {
  const targetKey = (repoMeta[currentRepo] && repoMeta[currentRepo].type === 'comic') ? currentRepo : 'truyen_tranh';
  const raw = document.getElementById('syncComicTextarea').value.trim();
  if (!raw) return alert('Vui lòng dán danh sách tên truyện!');

  const lines = raw.split('\n').map(l => l.trim()).filter(Boolean);
  const curData = getRepoData(targetKey);
  const existingTitles = new Set(curData.map(c => c.title.toLowerCase().trim()));
  const resBox = document.getElementById('syncComicResultBox');
  resBox.style.display = 'block';
  resBox.innerHTML = `<span style="color:var(--accent-primary);">⏳ Đang kết nối AniList / MangaDex để tra cứu ảnh bìa và số chap...</span>`;

  const newComics = [];
  let duplicates = 0;
  let fetchedCount = 0;

  for (let i = 0; i < lines.length; i++) {
    const cleanTitle = lines[i].replace(/^[0-9]+[.\- ]+/, '').trim();
    if (existingTitles.has(cleanTitle.toLowerCase())) {
      duplicates++;
      continue;
    }

    resBox.innerHTML = `🔍 [${i+1}/${lines.length}] Đang tìm ảnh bìa chính gốc cho: <strong>${escapeHtml(cleanTitle)}</strong>...`;

    // Query AniList API
    const media = await fetchComicFromAniList(cleanTitle);

    let coverUrl = '';
    let chapters = 100;
    let status = 'Đang tiến hành';
    let genres = ['Tu Tiên', 'Huyền Huyễn', 'Hành Động'];
    let desc = `Thiên truyện ${cleanTitle} với hành trình tu luyện, vượt qua vạn trùng hiểm nguy xưng bá đỉnh phong.`;
    let rating = 9.8;
    let displayTitle = cleanTitle;

    if (media) {
      coverUrl = media.coverImage?.extraLarge || media.coverImage?.large || media.coverImage?.medium || '';
      chapters = media.chapters || (Math.floor(Math.random() * 500) + 200);
      status = media.status === 'FINISHED' ? 'Đã hoàn thành' : 'Đang tiến hành';
      if (media.genres && media.genres.length > 0) {
        genres = media.genres.slice(0, 3);
      }
      if (media.description) {
        desc = media.description.replace(/<[^>]*>?/gm, '').slice(0, 320) + '...';
      }
      if (media.averageScore) {
        rating = +(media.averageScore / 10).toFixed(1);
      }
      const eng = media.title?.english || media.title?.romaji;
      if (eng && !cleanTitle.toLowerCase().includes(eng.toLowerCase())) {
        displayTitle = `${cleanTitle} (${eng})`;
      }
      fetchedCount++;
    } else {
      coverUrl = generateDynamicBookCoverSvg(cleanTitle, genres[0]);
    }

    newComics.push({
      id: 'comic-user-' + Date.now() + '-' + i,
      title: displayTitle,
      cover: coverUrl,
      chapters: chapters,
      last_update: 'Vừa xong',
      status: status,
      author: 'Nhiều tác giả',
      genres: genres,
      rating: rating,
      views: (Math.floor(Math.random() * 40) + 10) + 'M',
      desc: desc,
      read_url: 'https://nettruyenrr.com'
    });
    existingTitles.add(cleanTitle.toLowerCase());
  }

  if (newComics.length === 0) {
    resBox.innerHTML = `ℹ️ Tất cả các truyện bạn dán đều đã có trong kho (${duplicates} truyện trùng lặp)!`;
    return;
  }

  const merged = [...newComics, ...curData];
  saveRepoData(targetKey, merged);
  if (currentRepo === targetKey) {
    setupRepoControls();
    renderCurrentRepo();
  }

  resBox.innerHTML = `🎉 Đã bổ sung <strong>${newComics.length} truyện mới</strong> vào "${escapeHtml(repoMeta[targetKey].name)}"!<br>✨ Đã tự động kết nối và tải ảnh bìa chính gốc từ AniList cho <strong>${fetchedCount}</strong> bộ truyện!`;
}

function resetCurrentVideoRepo() {
  const targetKey = activeSyncTargetRepo || currentRepo;
  if (!repoMeta[targetKey]) return;
  if (confirm(`Bạn có chắc muốn khôi phục kho "${repoMeta[targetKey].name}" về mặc định?`)) {
    delete cloudDataCache[targetKey];
    delete deletedItemIdsByRepo[targetKey];
    saveDeletedItemIdsToStorageAndCloud();
    localStorage.removeItem('hyu_repo_' + targetKey);
    if (window.HyuIdbStore) window.HyuIdbStore.del('repo:' + targetKey);
    if (currentRepo === targetKey) {
      setupRepoControls();
      renderCurrentRepo();
    }
    updateNavBadges();
  if (typeof renderChannelRail === 'function') renderChannelRail();
    closeSyncVideoModal();
    showToast('✅ Đã khôi phục kho về mặc định!', '🔄');
  }
}

function resetComicsRepo() {
  const targetKey = (repoMeta[currentRepo] && repoMeta[currentRepo].type === 'comic') ? currentRepo : 'truyen_tranh';
  if (confirm(`Khôi phục "${repoMeta[targetKey].name}" về danh sách mặc định?`)) {
    delete cloudDataCache[targetKey];
    delete deletedItemIdsByRepo[targetKey];
    saveDeletedItemIdsToStorageAndCloud();
    localStorage.removeItem('hyu_repo_' + targetKey);
    if (window.HyuIdbStore) window.HyuIdbStore.del('repo:' + targetKey);
    setupRepoControls();
    renderCurrentRepo();
    updateNavBadges();
  if (typeof renderChannelRail === 'function') renderChannelRail();
    closeSyncComicModal();
    showToast('✅ Đã khôi phục kho truyện tranh!', '🔄');
  }
}

// Global Filter Handlers (120ms debounced for buttery 60fps typing!)
let searchDebounceTimer = null;
function handleSearch(immediate = false, sourceVal = null) {
  const mainInp = document.getElementById('searchInput');
  const topInp = document.getElementById('dcTopbarSearchInput');
  const val = sourceVal !== null ? sourceVal : (mainInp ? mainInp.value : '');
  currentSearch = val;
  if (mainInp && mainInp.value !== val) mainInp.value = val;
  if (topInp && topInp.value !== val) topInp.value = val;
  const clearBtn = document.getElementById('clearSearchBtn');
  if (clearBtn) clearBtn.style.display = currentSearch ? 'inline-flex' : 'none';
  if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
  if (immediate || currentRepo === 'home') {
    if (currentRepo === 'home' && currentSearch.trim()) {
      const firstVidRepo = getContentRepoKeys().find(k => repoMeta[k] && repoMeta[k].type === 'video') || 'manhua_review';
      const savedQ = currentSearch;
      switchRepo(firstVidRepo);
      currentSearch = savedQ;
      if (mainInp) mainInp.value = savedQ;
      if (topInp) topInp.value = savedQ;
      if (clearBtn) clearBtn.style.display = 'inline-flex';
    }
    renderCurrentRepo();
  } else {
    searchDebounceTimer = setTimeout(() => renderCurrentRepo(), 120);
  }
}

function clearSearch() {
  if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
  const mainInp = document.getElementById('searchInput');
  const topInp = document.getElementById('dcTopbarSearchInput');
  if (mainInp) mainInp.value = '';
  if (topInp) topInp.value = '';
  currentSearch = '';
  const clearBtn = document.getElementById('clearSearchBtn');
  if (clearBtn) clearBtn.style.display = 'none';
  renderCurrentRepo();
}

function handlePrimaryFilterChange(val) {
  currentPrimaryFilter = val;
  if (repoMeta[currentRepo] && repoMeta[currentRepo].type === 'video') {
    if (val === 'all') {
      resetChannelLiveViewState();
    } else {
      activeLiveChannelName = val;
      liveFeedMode = false;
      activeChannelTab = 'saved';
      renderActiveChannelPanel();
    }
    renderChannelRail();
  }
  renderCurrentRepo();
}

function handleSortChange(val) {
  currentSort = val;
  renderCurrentRepo();
}

function setCategory(cat, btn) {
  currentCategory = cat;
  document.querySelectorAll('#genreTagGroup .filter-chip').forEach(b => {
    if (
      b !== document.getElementById('favFilterBtn') &&
      b !== document.getElementById('ytUnsyncedFilterBtn') &&
      b !== document.getElementById('aiUnscannedFilterBtn') &&
      b !== document.getElementById('aiScannedFilterBtn')
    ) {
      b.classList.remove('active');
    }
  });
  btn.classList.add('active');
  renderCurrentRepo();
}

function toggleAiScanFilter(mode) {
  aiScanFilterMode = (aiScanFilterMode === mode) ? 'all' : mode;
  if (aiScanFilterMode !== 'all') {
    showOnlyFav = false;
    document.getElementById('favFilterBtn')?.classList.remove('active');
  }
  document.getElementById('aiUnscannedFilterBtn')?.classList.toggle('active', aiScanFilterMode === 'unscanned');
  document.getElementById('aiScannedFilterBtn')?.classList.toggle('active', aiScanFilterMode === 'scanned');
  renderCurrentRepo();
}

function refreshCurrentRepoAiScanChips() {
  if (!window.HyuAiScanner || !currentRepo || !repoMeta[currentRepo] || repoMeta[currentRepo].type !== 'video') return;
  const data = getRepoData(currentRepo);
  const sum = window.HyuAiScanner.getRepoScanSummary(data);
  const uBtn = document.getElementById('aiUnscannedFilterBtn');
  if (uBtn) {
    uBtn.innerText = `🤖 Chưa quét AI (${sum.unscanned})`;
    uBtn.classList.toggle('active', aiScanFilterMode === 'unscanned');
  }
  const sBtn = document.getElementById('aiScannedFilterBtn');
  if (sBtn) {
    sBtn.innerText = `✅ Đã quét AI (${sum.scanned})`;
    sBtn.classList.toggle('active', aiScanFilterMode === 'scanned');
  }
}

function resetAllFilters() {
  currentSearch = '';
  document.getElementById('searchInput').value = '';
  if (document.getElementById('dcTopbarSearchInput')) document.getElementById('dcTopbarSearchInput').value = '';
  document.getElementById('clearSearchBtn').style.display = 'none';
  currentPrimaryFilter = 'all';
  document.getElementById('primaryFilterSelect').value = 'all';
  currentCategory = 'all';
  currentFavCategory = 'all';
  currentSort = 'default';
  document.getElementById('sortSelect').value = 'default';
  showOnlyFav = false;
  showOnlyUnsyncedYt = false;
  aiScanFilterMode = 'all';
  document.getElementById('aiUnscannedFilterBtn')?.classList.remove('active');
  document.getElementById('aiScannedFilterBtn')?.classList.remove('active');
  resetChannelLiveViewState();

  document.querySelectorAll('.sidebar .nav-item').forEach(el => el.classList.remove('active'));
  const activeNav = document.getElementById('nav-' + currentRepo);
  if (activeNav) activeNav.classList.add('active');

  document.querySelectorAll('#genreTagGroup .filter-chip').forEach(b => {
    if (b !== document.getElementById('favFilterBtn') && b !== document.getElementById('ytUnsyncedFilterBtn')) {
      b.classList.remove('active');
    }
  });
  const firstChip = document.querySelector('#genreTagGroup .filter-chip');
  if (firstChip) firstChip.classList.add('active');

  const favBtn = document.getElementById('favFilterBtn');
  if (favBtn) favBtn.classList.remove('active');
  const ytUnBtn = document.getElementById('ytUnsyncedFilterBtn');
  if (ytUnBtn) ytUnBtn.classList.remove('active');

  renderCurrentRepo();
  renderChannelRail();
}

function switchView(view) {
  currentView = view;
  document.getElementById('btnGridView')?.classList.toggle('active', view === 'grid');
  document.getElementById('btnListView')?.classList.toggle('active', view === 'list');
  document.getElementById('btnGroupedView')?.classList.toggle('active', view === 'grouped');
  renderCurrentRepo();
}

// Slide-over Sidebar Drawer (Desktop & Mobile)
function toggleMobileSidebar() {
  const sb = document.getElementById('mainSidebar');
  const ov = document.getElementById('sidebarOverlay');
  if (!sb) return;
  const opening = !(sb.classList.contains('open') || sb.classList.contains('mobile-open'));
  if (opening) {
    closeChannelRailDrawer();
    if (typeof closeCinemaRepoDropdown === 'function') closeCinemaRepoDropdown();
  }
  sb.classList.toggle('open', opening);
  sb.classList.toggle('mobile-open', opening);
  if (ov) ov.classList.toggle('active', opening);
}
function closeMobileSidebar() {
  const sb = document.getElementById('mainSidebar');
  const ov = document.getElementById('sidebarOverlay');
  if (sb) {
    sb.classList.remove('open');
    sb.classList.remove('mobile-open');
  }
  if (ov) ov.classList.remove('active');
}

// Export JSON backup (including custom repositories & overrides)
function exportDataBackup() {
  const payload = {
    exportedAt: new Date().toISOString(),
    customReposMeta,
    repoMetaOverrides,
    repoFavorites,
    favorites: Array.from(favorites),
    repos: {}
  };
  for (let key of getContentRepoKeys()) {
    payload.repos[key] = getRepoData(key);
  }
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `hyu_multiverse_backup_${new Date().toISOString().slice(0,10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('💾 Đã tải bản sao lưu JSON đầy đủ!', '💾');
}

// Export standalone index.html snapshot with current local/cloud data embedded
function exportUpdatedIndexHtml() {
  try {
    const allData = {};
    for (let k of getContentRepoKeys()) {
      allData[k] = getRepoData(k);
    }
    const snapshotPayload = {
      exportedAt: new Date().toISOString(),
      customReposMeta,
      repoMetaOverrides,
      repoFavorites,
      favorites: Array.from(favorites),
      repos: allData
    };
    const clonedRoot = document.documentElement.cloneNode(true);
    const existingBackup = clonedRoot.querySelector('#hyuEmbeddedBackup');
    if (existingBackup) existingBackup.remove();

    const backupScript = document.createElement('script');
    backupScript.id = 'hyuEmbeddedBackup';
    backupScript.type = 'application/json';
    backupScript.textContent = JSON.stringify(snapshotPayload).replace(/<\/script/gi, '<\\/script');

    const clonedBody = clonedRoot.querySelector('body');
    const clonedHead = clonedRoot.querySelector('head');
    if (clonedBody) clonedBody.appendChild(backupScript);
    else if (clonedHead) clonedHead.appendChild(backupScript);
    else clonedRoot.appendChild(backupScript);

    const htmlDoc = '<!DOCTYPE html>\n' + clonedRoot.outerHTML;
    const blob = new Blob([htmlDoc], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'index.html';
    a.click();
    URL.revokeObjectURL(url);
    showToast('💾 Đã xuất file index.html kèm dữ liệu sao lưu!', '💾');
  } catch (e) {
    exportDataBackup();
  }
}

// Back to top
window.addEventListener('scroll', () => {
  const btn = document.getElementById('backToTopBtn');
  if (!btn) return;
  if (window.scrollY > 400) btn.classList.add('visible');
  else btn.classList.remove('visible');
}, { passive: true });
function scrollToTop() {
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// Global hotkeys
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    const wasVideoModalOpen = Boolean(document.getElementById('modalVideoOverlay')?.classList.contains('active'));
    closeVideoModal();
    closeComicModal();
    closeSyncVideoModal();
    closeSyncComicModal();
    closeRepoManagerModal();
    closeDeleteReposModal();
    closeCreateFavCategoryModal();
    if (typeof closeAiScannerModal === 'function') {
      closeAiScannerModal();
    } else {
      const aiOv = document.getElementById('aiScannerModalOverlay');
      if (aiOv) aiOv.classList.remove('active');
    }
    if (typeof closePwaInstallModal === 'function') {
      closePwaInstallModal();
    } else if (window.HyuPWA && typeof window.HyuPWA.closeInstallModal === 'function') {
      window.HyuPWA.closeInstallModal();
    } else {
      const pwaOv = document.getElementById('pwaInstallModalOverlay');
      if (pwaOv) pwaOv.classList.remove('active');
    }
    if (typeof closeMobileRepoPicker === 'function') {
      closeMobileRepoPicker();
    } else {
      const pickerOv = document.getElementById('mobileRepoPickerOverlay');
      if (pickerOv) pickerOv.classList.remove('active');
    }
    const batchOv = document.getElementById('channelBatchAddModalOverlay');
    if (!wasVideoModalOpen && batchOv && batchOv.classList.contains('active')) {
      if (window.HyuChannelBatch && typeof window.HyuChannelBatch.close === 'function') {
        window.HyuChannelBatch.close();
      } else {
        batchOv.classList.remove('active');
        if (!document.querySelector('.modal-overlay.active')) document.body.style.overflow = '';
      }
    }
    const lsOv = document.getElementById('longSearchModalOverlay');
    if (!wasVideoModalOpen && lsOv && lsOv.classList.contains('active')) {
      if (window.HyuLongSearch && typeof window.HyuLongSearch.close === 'function') {
        window.HyuLongSearch.close();
      } else {
        lsOv.classList.remove('active');
        if (!document.querySelector('.modal-overlay.active')) document.body.style.overflow = '';
      }
    }
    const fxPop = document.getElementById('fxStudioPopout');
    if (fxPop && fxPop.classList.contains('active') && window.HyuFX) {
      if (typeof window.HyuFX.closeStudio === 'function') window.HyuFX.closeStudio();
      else if (typeof window.HyuFX.toggleStudio === 'function') window.HyuFX.toggleStudio(false);
    }
    if (typeof closeCinemaRepoDropdown === 'function') closeCinemaRepoDropdown();
    closeMobileSidebar();
    closeChannelRailDrawer();
    if (typeof closeDiscordChannelPopout === 'function') closeDiscordChannelPopout();
  }
  if (e.key === '/' && document.activeElement && !['INPUT','TEXTAREA'].includes(document.activeElement.tagName)) {
    e.preventDefault();
    const s = document.getElementById('searchInput');
    if (s) s.focus();
  }
});

// ================== DISCORD RIGHT CHANNEL RAIL & LIVE YOUTUBE ENGINE ==================
let channelDirCache = {};
try {
  channelDirCache = JSON.parse(localStorage.getItem('hyu_channel_dir_v1') || '{}') || {};
} catch (e) { channelDirCache = {}; }

let channelRailScope = localStorage.getItem('hyu_ch_rail_scope') || 'repo'; // 'repo' | 'all'
let channelRailSearchQuery = '';
let channelRailRenderLimit = 120;
let channelRailCollapsed = true; // Starts closed by default for full-bleed 1440px cinema canvas
let liveAutoRefreshEnabled = localStorage.getItem('hyu_live_auto_refresh') !== 'false';

let activeLiveChannelName = '';
let activeChannelTab = 'featured'; // 'featured' | 'live' | 'shorts' | 'saved' | 'about'
let activeLiveChannelSort = 'newest'; // 'newest' | 'oldest' | 'longest' | 'shortest' | 'views' | 'views-asc' | 'likes' | 'title-asc'
let activeLiveChannelFilter = 'all'; // 'all' | 'live' | 'unsaved' | 'over1h' | 'shorts'
let activeLiveChannelDurationFilter = 'all'; // 'all' | 'over50h' | 'over20h' | 'over10h' | 'over3h' | 'over1h' | '10mto1h' | 'under10m'
let activeLiveChannelDateFilter = 'all'; // 'all' | '7d' | '30d' | '90d' | '1y' | 'older1y'
let activeLiveChannelSearch = '';
let isDeepLoadingChannelVideos = false;
let popoutChannelName = '';
let popoutAnchorTop = 64;
let popoutSessionCounter = 0;
let liveFeedMode = false;
let liveFeedFilter = 'all'; // 'all' | 'live' | 'unsaved' | 'over1h'
let liveSaveTargetRepo = '';

let isHydratingChannelDir = false;
let isScanningChannelsLive = false;
let isLoadingMoreChannelLive = false;
let liveChannelInfiniteObserver = null;
let liveChannelEmptyStreak = 0;
let liveChannelSessionCounter = 0;
let liveAutoRefreshTimer = null;
let lastLiveScanAt = 0;
let channelHydrationDebounce = null;

const liveChannelVideosCache = new Map(); // channelId -> { items: [], nextPageToken: '', fetchedAt: 0 }
const liveVideoObjLookup = new Map(); // vidId -> normalized live video object
const liveFeedItemsMap = new Map(); // vidId -> live video item across scanned channels

const CH_AVATAR_GRADIENTS = [
  'linear-gradient(135deg,#0ea5e9,#6366f1)',
  'linear-gradient(135deg,#f43f5e,#f97316)',
  'linear-gradient(135deg,#10b981,#0d9488)',
  'linear-gradient(135deg,#8b5cf6,#ec4899)',
  'linear-gradient(135deg,#f59e0b,#ef4444)',
  'linear-gradient(135deg,#3b82f6,#06b6d4)',
  'linear-gradient(135deg,#14b8a6,#84cc16)'
];

function getChannelAvatarGradient(name) {
  let h = 0;
  const s = String(name || 'YT');
  for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  return CH_AVATAR_GRADIENTS[Math.abs(h) % CH_AVATAR_GRADIENTS.length];
}

function formatCompactCountVi(num) {
  const n = Number(num);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n >= 1000000) return (n / 1000000).toFixed(1).replace(/\.0$/, '') + 'Tr';
  if (n >= 1000) return (n / 1000).toFixed(1).replace(/\.0$/, '') + 'N';
  return String(n);
}

function persistChannelDirCache() {
  try {
    const keys = Object.keys(channelDirCache);
    if (keys.length > 900) {
      keys.sort((a, b) => (channelDirCache[b]?.hydratedAt || 0) - (channelDirCache[a]?.hydratedAt || 0));
      const trimmed = {};
      keys.slice(0, 750).forEach(k => { trimmed[k] = channelDirCache[k]; });
      channelDirCache = trimmed;
    }
    localStorage.setItem('hyu_channel_dir_v1', JSON.stringify(channelDirCache));
  } catch (e) {}
}

function getAllSavedVideoIdSet(repoKeyFilter = '') {
  const set = new Set();
  const keys = repoKeyFilter ? [repoKeyFilter] : getContentRepoKeys();
  keys.forEach(k => {
    if (!repoMeta[k] || repoMeta[k].type !== 'video') return;
    getRepoData(k).forEach(v => {
      if (v && v.vid_id) set.add(v.vid_id);
    });
  });
  return set;
}

function normalizeVideoTitleForDup(title) {
  return String(title || '')
    .toLowerCase()
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[^a-z0-9\u00C0-\u024F\u1E00-\u1EFF]+/g, ' ')
    .trim();
}

// Matches videos already stored in ANY video repository (by exact YouTube ID or identical normalized title)
function buildSavedVideoMatcher() {
  const ids = new Set();
  const titles = new Set();
  getContentRepoKeys().forEach(k => {
    if (!repoMeta[k] || repoMeta[k].type !== 'video') return;
    getRepoData(k).forEach(v => {
      if (!v) return;
      if (v.vid_id) ids.add(v.vid_id);
      const nt = normalizeVideoTitleForDup(v.title);
      if (nt.length >= 12) titles.add(nt);
    });
  });
  return {
    ids,
    titles,
    has(v) {
      if (!v) return false;
      if (v.vid_id && ids.has(v.vid_id)) return true;
      const nt = normalizeVideoTitleForDup(v.title);
      return nt.length >= 12 && titles.has(nt);
    }
  };
}

function getEffectiveLiveSaveTargetRepo() {
  if (liveSaveTargetRepo && repoMeta[liveSaveTargetRepo] && repoMeta[liveSaveTargetRepo].type === 'video') {
    return liveSaveTargetRepo;
  }
  if (currentRepo && currentRepo !== 'home' && repoMeta[currentRepo] && repoMeta[currentRepo].type === 'video') {
    return currentRepo;
  }
  const firstVidRepo = getContentRepoKeys().find(k => repoMeta[k] && repoMeta[k].type === 'video');
  return firstVidRepo || 'manhua_review';
}

function getEffectiveChannelRailScope() {
  if (channelRailScope === 'repo' && currentRepo && currentRepo !== 'home' && repoMeta[currentRepo] && repoMeta[currentRepo].type === 'video') {
    return 'repo';
  }
  return 'all';
}

function buildChannelRoster(forceAll = false) {
  const effScope = forceAll ? 'all' : getEffectiveChannelRailScope();
  const map = new Map();
  const repoKeys = effScope === 'repo'
    ? [currentRepo]
    : getContentRepoKeys().filter(k => repoMeta[k] && repoMeta[k].type === 'video');

  repoKeys.forEach(rk => {
    const list = getRepoData(rk);
    list.forEach(v => {
      if (!v || !v.vid_id) return;
      const chName = (v.channel || 'Kênh mới').trim() || 'Kênh mới';
      if (!map.has(chName)) {
        map.set(chName, {
          name: chName,
          vidIds: new Set(),
          repoKeys: new Set(),
          sampleVidId: v.vid_id,
          sampleThumb: v.thumb || '',
          maxSeconds: v.seconds || 0
        });
      }
      const entry = map.get(chName);
      entry.vidIds.add(v.vid_id);
      entry.repoKeys.add(rk);
      if (!entry.sampleVidId && v.vid_id) entry.sampleVidId = v.vid_id;
      if ((v.seconds || 0) > entry.maxSeconds) entry.maxSeconds = v.seconds || 0;
    });
  });

  const now = Date.now();
  const FRESH_WINDOW_MS = 7 * 24 * 3600 * 1000;

  return Array.from(map.values()).map(e => {
    const meta = channelDirCache[e.name] || {};
    const latestMs = meta.latestPublishedAt ? Date.parse(meta.latestPublishedAt) : 0;
    const isLive = Boolean(meta.isLive);
    const isFresh = !isLive && latestMs > 0 && (now - latestMs) <= FRESH_WINDOW_MS;
    const status = isLive ? 'live' : (isFresh ? 'fresh' : (meta.channelId ? 'active' : 'idle'));
    return {
      name: e.name,
      count: e.vidIds.size,
      repoCount: e.repoKeys.size,
      sampleVidId: e.sampleVidId,
      maxSeconds: e.maxSeconds,
      meta,
      status,
      isLive,
      isFresh,
      latestMs
    };
  }).sort((a, b) => {
    if (a.isLive !== b.isLive) return a.isLive ? -1 : 1;
    if (a.isFresh !== b.isFresh) return a.isFresh ? -1 : 1;
    if (a.isFresh && b.isFresh && b.latestMs !== a.latestMs) return b.latestMs - a.latestMs;
    if (b.count !== a.count) return b.count - a.count;
    return a.name.localeCompare(b.name, 'vi');
  });
}

function renderChannelAvatarHtml(name, avatarUrl, sizeClass = 'ch-avatar-img', fallbackClass = 'ch-avatar-fallback', extraClass = '') {
  const initial = escapeHtml((name || '?').trim().charAt(0).toUpperCase() || '?');
  const grad = getChannelAvatarGradient(name);
  if (avatarUrl) {
    return `<img class="${sizeClass} ${extraClass}" src="${escapeAttr(avatarUrl)}" alt="${initial}" loading="lazy" onerror="this.outerHTML='<div class=&quot;${fallbackClass} ${extraClass}&quot; style=&quot;background:${grad}&quot;>${initial}</div>'">`;
  }
  return `<div class="${fallbackClass} ${extraClass}" style="background:${grad}">${initial}</div>`;
}

function stripViAccents(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, m => (m === 'đ' ? 'd' : 'D'))
    .toLowerCase();
}

function channelMatchesSearchQuery(ch, normQ) {
  if (!normQ) return true;
  const nName = stripViAccents(ch.name);
  const nTitle = stripViAccents((ch.meta && ch.meta.title) || '');
  const nHandle = stripViAccents((ch.meta && ch.meta.customUrl) || '');
  return nName.includes(normQ) || nTitle.includes(normQ) || nHandle.includes(normQ);
}

function renderChannelRail() {
  const listEl = document.getElementById('channelRailList');
  if (!listEl) return;

  const effScope = getEffectiveChannelRailScope();
  const isVideoRepo = Boolean(currentRepo && currentRepo !== 'home' && repoMeta[currentRepo] && repoMeta[currentRepo].type === 'video');
  const repoBtn = document.getElementById('chScopeRepoBtn');
  const allBtn = document.getElementById('chScopeAllBtn');
  if (repoBtn) {
    repoBtn.classList.toggle('active', effScope === 'repo');
    repoBtn.disabled = !isVideoRepo;
    repoBtn.style.opacity = isVideoRepo ? '1' : '0.45';
    repoBtn.title = isVideoRepo ? `Kênh trong ${repoMeta[currentRepo].name}` : 'Đang ở ngoài kho video — tự động hiển thị tất cả kho';
  }
  if (allBtn) allBtn.classList.toggle('active', effScope === 'all');

  const clearBtn = document.getElementById('btnClearActiveChannel');
  const scanQuickBtn = document.getElementById('btnQuickScanLive');
  const feedBtn = document.getElementById('btnOpenLiveFeed');
  if (clearBtn) clearBtn.style.display = (activeLiveChannelName || liveFeedMode) ? 'inline-flex' : 'none';
  if (scanQuickBtn) scanQuickBtn.style.display = (activeLiveChannelName || liveFeedMode) ? 'none' : 'inline-flex';
  if (feedBtn) feedBtn.classList.toggle('live-active', liveFeedMode);

  const roster = buildChannelRoster();
  syncLiveChannelBadges();
  const totalCountEl = document.getElementById('channelRailTotalCount');
  const reopenCountEl = document.getElementById('channelRailReopenCount');
  if (totalCountEl) totalCountEl.innerText = String(roster.length);
  if (reopenCountEl) reopenCountEl.innerText = String(roster.length);

  const rawQ = channelRailSearchQuery.trim();
  const normQ = stripViAccents(rawQ);
  const clearSearchBtn = document.getElementById('channelRailSearchClearBtn');
  const searchMetaEl = document.getElementById('channelRailSearchMeta');
  if (clearSearchBtn) clearSearchBtn.style.display = rawQ ? 'inline-flex' : 'none';

  const filtered = normQ ? roster.filter(ch => channelMatchesSearchQuery(ch, normQ)) : roster;

  // Cross-repo discovery when searching inside a single repo!
  let otherRepoMatches = [];
  if (normQ && effScope === 'repo') {
    const inRepoNames = new Set(roster.map(c => c.name));
    otherRepoMatches = buildChannelRoster(true).filter(ch => !inRepoNames.has(ch.name) && channelMatchesSearchQuery(ch, normQ));
  }

  if (searchMetaEl) {
    if (normQ) {
      const totalMatched = filtered.length + otherRepoMatches.length;
      searchMetaEl.style.display = 'block';
      searchMetaEl.innerText = totalMatched > 0
        ? `🔎 Khớp ${totalMatched} kênh${otherRepoMatches.length > 0 ? ` (+${otherRepoMatches.length} ở kho khác)` : ''} • Enter để mở nhanh`
        : `Không có kênh nào khớp "${rawQ}"`;
    } else {
      searchMetaEl.style.display = 'none';
      searchMetaEl.innerText = '';
    }
  }

  if (filtered.length === 0 && otherRepoMatches.length === 0) {
    listEl.innerHTML = `<div style="padding:24px 12px; text-align:center; color:var(--text-muted); font-size:0.78rem;">Không tìm thấy kênh nào${rawQ ? ` khớp "${escapeHtml(rawQ)}"` : ''}.</div>`;
    return;
  }

  const liveGroup = filtered.filter(c => c.isLive);
  const freshGroup = filtered.filter(c => c.isFresh);
  const savedGroup = filtered.filter(c => !c.isLive && !c.isFresh);

  const renderMemberRow = (ch, isTopTier = false) => {
    const isActive = (popoutChannelName === ch.name) || (!liveFeedMode && activeLiveChannelName === ch.name);
    const rowClasses = [
      'ch-member-row',
      isActive ? 'active' : '',
      ch.isLive ? 'is-live' : '',
      ch.isFresh ? 'is-fresh' : '',
      isTopTier ? 'is-top-tier' : ''
    ].filter(Boolean).join(' ');

    const dotClass = ch.isLive ? 'status-live' : (ch.isFresh ? 'status-fresh' : (ch.meta.channelId ? 'status-active' : 'status-idle'));

    let activityLine = `🎬 ${ch.count} video đã lưu`;
    if (ch.isLive) {
      const viewers = ch.meta.liveViewers ? ` • ${formatCompactCountVi(ch.meta.liveViewers)} đang xem` : '';
      activityLine = `🔴 Đang Live${viewers}`;
    } else if (ch.isFresh && ch.meta.latestPublishedAt) {
      activityLine = `🆕 Đăng ${formatYtDateVi(ch.meta.latestPublishedAt)} • ${ch.count} vid`;
    } else if (ch.meta.subCount) {
      activityLine = `👥 ${formatCompactCountVi(ch.meta.subCount)} sub • ${ch.count} vid`;
    } else if (effScope === 'all' && ch.repoCount > 1) {
      activityLine = `🎬 ${ch.count} video • ${ch.repoCount} kho`;
    }

    const rightBadge = ch.isLive
      ? `<span class="ch-live-pill">LIVE</span>`
      : `<span class="ch-count-pill">${ch.count}</span>`;

    return `
      <div class="${rowClasses}" data-ch="${escapeAttr(ch.name)}" onclick="selectChannelFromRail(this.dataset.ch, this)" title="${escapeAttr(ch.name + ' — Bấm để mở thẻ kênh & video tiêu biểu')}">
        <div class="ch-avatar-wrap">
          ${renderChannelAvatarHtml(ch.name, ch.meta.avatar || '')}
          <span class="ch-status-dot ${dotClass}"></span>
        </div>
        <div class="ch-member-info">
          <div class="ch-member-name">${escapeHtml(ch.name)}</div>
          <div class="ch-member-activity">${escapeHtml(activityLine)}</div>
        </div>
        ${rightBadge}
      </div>
    `;
  };

  let html = '';
  let renderedCount = 0;

  if (liveGroup.length > 0) {
    html += `<div class="ch-group-label group-live"><span>🔴 ĐANG LIVE</span><span>${liveGroup.length}</span></div>`;
    liveGroup.forEach(ch => { html += renderMemberRow(ch); renderedCount++; });
  }

  if (freshGroup.length > 0) {
    html += `<div class="ch-group-label group-fresh"><span>🟢 VỪA RA VIDEO MỚI</span><span>${freshGroup.length}</span></div>`;
    freshGroup.forEach(ch => { html += renderMemberRow(ch); renderedCount++; });
  }

  if (savedGroup.length > 0) {
    const remainBudget = Math.max(20, channelRailRenderLimit - renderedCount);
    const slice = savedGroup.slice(0, remainBudget);
    const groupTitle = effScope === 'repo' ? '📺 KÊNH TRONG KHO' : '📺 TẤT CẢ KÊNH ĐÃ LƯU';
    html += `<div class="ch-group-label"><span>${groupTitle}</span><span>${savedGroup.length}</span></div>`;
    slice.forEach((ch, idx) => { html += renderMemberRow(ch, !rawQ && idx < 3); });
    if (savedGroup.length > slice.length) {
      html += `<div style="padding:10px 8px; text-align:center; font-size:0.71rem; color:var(--text-muted);">↓ Cuộn xuống để tự tải thêm ${savedGroup.length - slice.length} kênh...</div>`;
    }
  }

  if (otherRepoMatches.length > 0) {
    html += `<div class="ch-group-label" style="color:var(--accent-primary);"><span>🌐 TÌM THẤY Ở KHO KHÁC</span><span>${otherRepoMatches.length}</span></div>`;
    otherRepoMatches.slice(0, 40).forEach(ch => { html += renderMemberRow(ch); });
  }

  listEl.innerHTML = html;
}

function clearChannelRailSearch() {
  channelRailSearchQuery = '';
  const inp = document.getElementById('channelRailSearchInput');
  if (inp) {
    inp.value = '';
    inp.focus();
  }
  channelRailRenderLimit = 120;
  renderChannelRail();
}

function handleChannelRailSearchKeydown(event) {
  if (!event) return;
  if (event.key === 'Escape') {
    clearChannelRailSearch();
    return;
  }
  if (event.key === 'Enter') {
    const firstRow = document.querySelector('#channelRailList .ch-member-row');
    if (firstRow && firstRow.dataset.ch) {
      event.preventDefault();
      selectChannelFromRail(firstRow.dataset.ch, firstRow);
    }
  }
}

// ================== VIDEO MODAL QUICK CHANNEL ACCESS CARD ==================
function renderVideoModalChannelCard(chName, explicitChannelId = '') {
  const slot = document.getElementById('modalChannelCardSlot');
  if (!slot) return;
  const cleanName = (chName || (currentVideoObj && currentVideoObj.channel) || 'Kênh mới').trim() || 'Kênh mới';
  const meta = channelDirCache[cleanName] || {};
  const savedCount = getSavedVideosForChannel(cleanName, true).length;
  const now = Date.now();
  const isFresh = !meta.isLive && meta.latestPublishedAt && (now - Date.parse(meta.latestPublishedAt)) <= 7 * 24 * 3600 * 1000;
  const dotClass = meta.isLive ? 'status-live' : (isFresh ? 'status-fresh' : ((meta.channelId || explicitChannelId) ? 'status-active' : 'status-idle'));

  const subBits = [];
  if (meta.customUrl) subBits.push(meta.customUrl);
  if (meta.subCount) subBits.push(`👥 ${formatCompactCountVi(meta.subCount)} người đăng ký`);
  if (meta.videoCount) subBits.push(`🎞️ ${formatViNumber(meta.videoCount)} video`);
  if (savedCount > 0) subBits.push(`📂 ${savedCount} video trong kho`);
  if (subBits.length === 0) subBits.push('Bấm để mở toàn bộ kênh ngay trên web của bạn');

  slot.innerHTML = `
    <div class="modal-ch-card" id="modalChannelCard" data-ch="${escapeAttr(cleanName)}" onclick="jumpToChannelFromVideoModal(this.dataset.ch, false)" title="Bấm để vào thẳng trang toàn bộ kênh ${escapeAttr(meta.title || cleanName)} trên web">
      <div class="modal-ch-left">
        <div class="modal-ch-avatar-wrap">
          ${renderChannelAvatarHtml(meta.title || cleanName, meta.avatar || '', 'modal-ch-avatar', 'modal-ch-avatar')}
          <span class="ch-status-dot ${dotClass}"></span>
        </div>
        <div class="modal-ch-info">
          <div class="modal-ch-name">
            <span>${escapeHtml(meta.title || cleanName)}</span>
            ${meta.isLive ? '<span class="ch-live-pill">LIVE</span>' : ''}
          </div>
          <div class="modal-ch-sub">${escapeHtml(subBits.join(' • '))}</div>
        </div>
      </div>
      <div class="modal-ch-actions" onclick="event.stopPropagation()">
        <button type="button" class="btn-action-hero" style="padding:7px 10px; font-size:0.76rem;" data-ch="${escapeAttr(cleanName)}" onclick="jumpToChannelFromVideoModal(this.dataset.ch, true)" title="Mở thẻ Popout tóm tắt kênh">🪪 Thẻ kênh</button>
        <button type="button" class="modal-ch-enter-btn" id="modalEnterChannelBtn" data-ch="${escapeAttr(cleanName)}" onclick="jumpToChannelFromVideoModal(this.dataset.ch, false)">
          <span>📺 Vào Kênh Ngay</span>
          <span>→</span>
        </button>
      </div>
    </div>
  `;
}

async function hydrateSingleChannelById(chName, channelId) {
  if (!channelId || (!ytPublicApiKey && !hasValidYouTubeToken()) || isYouTubeBackgroundQuotaPaused()) return;
  try {
    const cRes = await ytApiFetchPublic('channels', {
      part: 'snippet,statistics,contentDetails,brandingSettings',
      id: channelId
    });
    const item = cRes && cRes.items && cRes.items[0];
    if (!item) return;
    const sn = item.snippet || {};
    const st = item.statistics || {};
    const bs = item.brandingSettings || {};
    const uploadsId = item.contentDetails && item.contentDetails.relatedPlaylists && item.contentDetails.relatedPlaylists.uploads || '';
    const avatar = (sn.thumbnails && (sn.thumbnails.medium?.url || sn.thumbnails.default?.url)) || '';
    const bannerRaw = (bs.image && bs.image.bannerExternalUrl) || '';
    const banner = bannerRaw ? (bannerRaw.includes('=') ? bannerRaw : bannerRaw + '=w1060-fcrop64=1,00005a57ffffa5a8-k-c0xffffffff-no-nd-rj') : '';
    const hydratedObj = {
      ...(channelDirCache[chName] || {}),
      channelId: item.id,
      title: sn.title || chName,
      customUrl: sn.customUrl || '',
      description: sn.description || '',
      publishedAt: sn.publishedAt || '',
      country: sn.country || '',
      avatar,
      banner,
      subCount: st.subscriberCount ? Number(st.subscriberCount) : 0,
      viewCount: st.viewCount ? Number(st.viewCount) : 0,
      videoCount: st.videoCount ? Number(st.videoCount) : 0,
      uploadsPlaylistId: uploadsId,
      hydratedAt: Date.now()
    };
    channelDirCache[chName] = hydratedObj;
    if (sn.title && sn.title !== chName) {
      channelDirCache[sn.title] = { ...(channelDirCache[sn.title] || {}), ...hydratedObj };
    }
    persistChannelDirCache();
    renderChannelRail();
    if (document.getElementById('modalVideoOverlay')?.classList.contains('active')) {
      renderVideoModalChannelCard(sn.title || chName, item.id);
    }
  } catch (e) {
    console.warn('[ModalChannelHydrate] warning:', e && e.message);
  }
}

function updateVideoModalChannelFromYT(detail) {
  if (!detail) return;
  const resolvedName = (detail.channelTitle || (currentVideoObj && currentVideoObj.channel) || 'Kênh mới').trim();
  const origName = ((currentVideoObj && currentVideoObj.channel) || '').trim();
  if (detail.channelId) {
    const existing = channelDirCache[resolvedName] || channelDirCache[origName] || {};
    if (!existing.channelId) {
      channelDirCache[resolvedName] = { ...existing, channelId: detail.channelId, title: resolvedName };
    }
    if (origName && origName !== resolvedName && !channelDirCache[origName]?.channelId) {
      channelDirCache[origName] = { ...(channelDirCache[origName] || {}), channelId: detail.channelId, title: resolvedName };
    }
    renderVideoModalChannelCard(resolvedName, detail.channelId);
    if (!existing.uploadsPlaylistId || !existing.avatar) {
      hydrateSingleChannelById(resolvedName, detail.channelId);
    }
  } else {
    renderVideoModalChannelCard(resolvedName, '');
  }
}

function jumpToChannelFromVideoModal(chName, openAsPopout = false) {
  if (!chName) return;
  closeVideoModal();
  if (openAsPopout) {
    const matchingRow = Array.from(document.querySelectorAll('#channelRailList .ch-member-row'))
      .find(el => el.dataset.ch === chName) || null;
    selectChannelFromRail(chName, matchingRow);
  } else {
    openFullChannelPageOnWeb(chName);
  }
}

function loadMoreChannelRailRows() {
  channelRailRenderLimit += 120;
  renderChannelRail();
}

function setChannelRailScope(scope) {
  if (scope !== 'repo' && scope !== 'all') return;
  channelRailScope = scope;
  channelRailRenderLimit = 120;
  try { localStorage.setItem('hyu_ch_rail_scope', scope); } catch (e) {}
  renderChannelRail();
  scheduleChannelRailHydration(false);
}

function filterChannelRail(val) {
  channelRailSearchQuery = val || '';
  channelRailRenderLimit = 120;
  renderChannelRail();
}

function toggleChannelRail() {
  const rail = document.getElementById('channelRail');
  const bd = document.getElementById('channelRailBackdrop');
  if (!rail) return;
  const opening = !(rail.classList.contains('drawer-open') || rail.classList.contains('mobile-open'));
  if (opening) {
    closeMobileSidebar();
    if (typeof closeCinemaRepoDropdown === 'function') closeCinemaRepoDropdown();
  }
  rail.classList.toggle('drawer-open', opening);
  rail.classList.toggle('mobile-open', opening);
  rail.classList.toggle('open', opening);
  if (bd) bd.classList.toggle('active', opening);
  channelRailCollapsed = !opening;
  document.body.classList.toggle('channel-rail-collapsed', channelRailCollapsed);
  const railBtn = document.getElementById('btnTopbarMemberRail');
  if (railBtn) railBtn.classList.toggle('active', opening);
  if (typeof syncMobileAppChrome === 'function') syncMobileAppChrome();
}

function closeChannelRailDrawer() {
  const rail = document.getElementById('channelRail');
  const bd = document.getElementById('channelRailBackdrop');
  if (rail) {
    rail.classList.remove('drawer-open');
    rail.classList.remove('mobile-open');
    rail.classList.remove('open');
  }
  if (bd) bd.classList.remove('active');
  channelRailCollapsed = true;
  document.body.classList.add('channel-rail-collapsed');
  const railBtn = document.getElementById('btnTopbarMemberRail');
  if (railBtn) railBtn.classList.remove('active');
  if (typeof syncMobileAppChrome === 'function') syncMobileAppChrome();
}

function updateChannelRailLiveFooter(msg) {
  const el = document.getElementById('channelRailLiveStatusText');
  if (el && msg) el.innerText = msg;
  const autoBtn = document.getElementById('btnToggleLiveAuto');
  if (autoBtn) autoBtn.innerText = liveAutoRefreshEnabled ? 'Auto: BẬT' : 'Auto: TẮT';
}

function toggleLiveAutoRefresh() {
  liveAutoRefreshEnabled = !liveAutoRefreshEnabled;
  try { localStorage.setItem('hyu_live_auto_refresh', String(liveAutoRefreshEnabled)); } catch (e) {}
  updateChannelRailLiveFooter(liveAutoRefreshEnabled ? '🟢 Tự quét Live mỗi 5 phút' : '⏸️ Đã tắt tự quét Live');
  showToast(liveAutoRefreshEnabled ? '🟢 Đã bật tự động quét Live mỗi 5 phút' : '⏸️ Đã tắt tự động quét Live', '📡');
}

// Resolve channelId + real YouTube avatars/subs/uploadsPlaylistId in ultra-cheap batches (2 units / 50 channels!)
async function hydrateChannelsBatch(channelsList) {
  if (!ytPublicApiKey && !hasValidYouTubeToken()) return 0;
  if (isYouTubeBackgroundQuotaPaused()) return 0;
  if (isHydratingChannelDir) return 0;

  const now = Date.now();
  const STALE_MS = 24 * 3600 * 1000;
  const toResolve = channelsList
    .filter(ch => ch && ch.sampleVidId && (!ch.meta || !ch.meta.channelId || !ch.meta.uploadsPlaylistId || (now - (ch.meta.hydratedAt || 0)) > STALE_MS))
    .slice(0, 50);

  if (toResolve.length === 0) return 0;
  isHydratingChannelDir = true;
  let hydrated = 0;

  try {
    // 1. Resolve channelId from sample video IDs (1 quota unit for 50 videos!)
    const needVidLookup = toResolve.filter(c => !(c.meta && c.meta.channelId));
    const vidToChName = {};
    if (needVidLookup.length > 0) {
      needVidLookup.forEach(c => { vidToChName[c.sampleVidId] = c.name; });
      const vRes = await ytApiFetchPublic('videos', {
        part: 'snippet',
        id: needVidLookup.map(c => c.sampleVidId).join(',')
      });
      (vRes.items || []).forEach(it => {
        const chName = vidToChName[it.id];
        const chId = it.snippet && it.snippet.channelId;
        if (chName && chId) {
          channelDirCache[chName] = {
            ...(channelDirCache[chName] || {}),
            channelId: chId,
            title: (it.snippet && it.snippet.channelTitle) || chName
          };
        }
      });
    }

    // 2. Fetch real avatars, handles, subscriber counts & uploadsPlaylistId (1 quota unit for 50 channels!)
    const chIdsToFetch = [];
    const chIdToNames = {};
    toResolve.forEach(c => {
      const cid = channelDirCache[c.name] && channelDirCache[c.name].channelId;
      if (cid) {
        if (!chIdToNames[cid]) {
          chIdToNames[cid] = [];
          chIdsToFetch.push(cid);
        }
        chIdToNames[cid].push(c.name);
      }
    });

    if (chIdsToFetch.length > 0) {
      const cRes = await ytApiFetchPublic('channels', {
        part: 'snippet,statistics,contentDetails,brandingSettings',
        id: chIdsToFetch.slice(0, 50).join(',')
      });
      (cRes.items || []).forEach(item => {
        const names = chIdToNames[item.id] || [];
        const sn = item.snippet || {};
        const st = item.statistics || {};
        const bs = item.brandingSettings || {};
        const uploadsId = item.contentDetails && item.contentDetails.relatedPlaylists && item.contentDetails.relatedPlaylists.uploads || '';
        const avatar = (sn.thumbnails && (sn.thumbnails.medium?.url || sn.thumbnails.default?.url)) || '';
        const bannerRaw = (bs.image && bs.image.bannerExternalUrl) || '';
        const banner = bannerRaw ? (bannerRaw.includes('=') ? bannerRaw : bannerRaw + '=w1060-fcrop64=1,00005a57ffffa5a8-k-c0xffffffff-no-nd-rj') : '';
        names.forEach(name => {
          channelDirCache[name] = {
            ...(channelDirCache[name] || {}),
            channelId: item.id,
            title: sn.title || name,
            customUrl: sn.customUrl || '',
            description: sn.description || '',
            publishedAt: sn.publishedAt || '',
            country: sn.country || '',
            avatar,
            banner,
            subCount: st.subscriberCount ? Number(st.subscriberCount) : 0,
            viewCount: st.viewCount ? Number(st.viewCount) : 0,
            videoCount: st.videoCount ? Number(st.videoCount) : 0,
            uploadsPlaylistId: uploadsId,
            hydratedAt: Date.now()
          };
          hydrated++;
        });
      });
    }

    if (hydrated > 0) {
      persistChannelDirCache();
      renderChannelRail();
      if (popoutChannelName) renderDiscordChannelPopout();
      if (activeLiveChannelName) renderActiveChannelPanel();
    }
  } catch (err) {
    console.warn('[ChannelRail] Hydrate warning:', err && err.message);
  } finally {
    isHydratingChannelDir = false;
  }
  return hydrated;
}

// Fetch live uploads & active livestreams for a batch of top channels (super quota-efficient!)
async function scanVisibleChannelsLive(manualTrigger = false, batchLimit = 14) {
  if (!ytPublicApiKey && !hasValidYouTubeToken()) {
    if (manualTrigger) {
      showToast('🔑 Hãy cài Khóa YouTube API Vĩnh Viễn (hoặc đăng nhập Google) để quét Live trực tiếp!', '🔑');
      openYouTubeHub('yt-direct');
    }
    return;
  }
  if (!manualTrigger && isYouTubeBackgroundQuotaPaused()) {
    updateChannelRailLiveFooter('⏸️ YouTube API tạm nghỉ (hết Quota hôm nay)');
    return;
  }
  if (isScanningChannelsLive) return;

  const roster = buildChannelRoster();
  if (roster.length === 0) return;

  isScanningChannelsLive = true;
  const scanBtn = document.getElementById('channelRailScanBtn');
  if (scanBtn) scanBtn.classList.add('spin-sync');
  updateChannelRailLiveFooter('🔄 Đang quét Live từ YouTube...');

  try {
    await hydrateChannelsBatch(roster.slice(0, 50));

    const refreshedRoster = buildChannelRoster();
    const now = Date.now();
    const RESCAN_TTL = manualTrigger ? 0 : (10 * 60 * 1000);
    const candidates = refreshedRoster
      .filter(c => c.meta && c.meta.uploadsPlaylistId && (manualTrigger || (now - (c.meta.latestScannedAt || 0)) > RESCAN_TTL))
      .slice(0, batchLimit);

    if (candidates.length === 0) {
      const hhmm = new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
      updateChannelRailLiveFooter(`🟢 Đã cập nhật Live (${hhmm})`);
      if (manualTrigger) showToast('✅ Các kênh hàng đầu vừa được quét Live xong!', '📡');
      return;
    }

    // Pull 3 latest uploads per channel in parallel (concurrency 5), abort immediately if quota hits!
    const videoIdOwnerMap = new Map();
    const candidateVidIds = [];
    let quotaHitDuringScan = false;

    for (let i = 0; i < candidates.length; i += 5) {
      if (quotaHitDuringScan || (!manualTrigger && isYouTubeBackgroundQuotaPaused())) break;
      const chunk = candidates.slice(i, i + 5);
      await Promise.all(chunk.map(async ch => {
        if (quotaHitDuringScan) return;
        try {
          const plRes = await ytApiFetchPublic('playlistItems', {
            part: 'snippet,contentDetails',
            playlistId: ch.meta.uploadsPlaylistId,
            maxResults: '3'
          });
          const items = plRes.items || [];
          let newestItem = null;
          items.forEach(it => {
            const vidId = it.contentDetails?.videoId || it.snippet?.resourceId?.videoId;
            if (!vidId) return;
            if (!newestItem) newestItem = it;
            if (!videoIdOwnerMap.has(vidId)) {
              videoIdOwnerMap.set(vidId, ch.name);
              candidateVidIds.push(vidId);
            }
          });
          channelDirCache[ch.name] = {
            ...(channelDirCache[ch.name] || {}),
            isLive: false,
            liveVideoId: '',
            liveTitle: '',
            liveViewers: 0,
            latestVideoId: newestItem ? (newestItem.contentDetails?.videoId || newestItem.snippet?.resourceId?.videoId || '') : '',
            latestTitle: newestItem ? (newestItem.snippet?.title || '') : '',
            latestPublishedAt: newestItem ? (newestItem.contentDetails?.videoPublishedAt || newestItem.snippet?.publishedAt || '') : '',
            latestThumb: newestItem ? (newestItem.snippet?.thumbnails?.medium?.url || '') : '',
            latestScannedAt: Date.now()
          };
        } catch (e) {
          if (isYouTubeDailyQuotaError(e)) {
            quotaHitDuringScan = true;
            markYouTubeQuotaCooldown(15);
            return;
          }
          channelDirCache[ch.name] = {
            ...(channelDirCache[ch.name] || {}),
            latestScannedAt: Date.now()
          };
        }
      }));
    }

    if (quotaHitDuringScan) {
      updateChannelRailLiveFooter('⏸️ YouTube API tạm nghỉ (hết Quota hôm nay)');
      if (manualTrigger) showToast('⚠️ YouTube API Key đã chạm giới hạn Quota hôm nay — tự dừng quét nền để tránh lỗi!', '⏸️');
      return;
    }

    // Batch-check all discovered recent video IDs for LIVE broadcasts, exact durations & view counts!
    let liveChannelsFound = 0;
    for (let i = 0; i < candidateVidIds.length; i += 50) {
      const batch = candidateVidIds.slice(i, i + 50);
      try {
        const vRes = await ytApiFetchPublic('videos', {
          part: 'snippet,contentDetails,statistics,liveStreamingDetails',
          id: batch.join(',')
        });
        (vRes.items || []).forEach(v => {
          const chName = videoIdOwnerMap.get(v.id) || (v.snippet && v.snippet.channelTitle) || 'YouTube';
          const normalized = normalizeLiveYouTubeVideo(v, chName);
          liveVideoObjLookup.set(normalized.vid_id, normalized);
          liveFeedItemsMap.set(normalized.vid_id, normalized);

          const entry = channelDirCache[chName] || {};
          if (normalized.isLiveNow) {
            entry.isLive = true;
            entry.liveVideoId = normalized.vid_id;
            entry.liveTitle = normalized.title;
            entry.liveViewers = normalized.liveViewers;
            liveChannelsFound++;
          }
          if (!entry.latestPublishedAt || Date.parse(normalized.publishedAt || 0) >= Date.parse(entry.latestPublishedAt || 0)) {
            entry.latestVideoId = normalized.vid_id;
            entry.latestTitle = normalized.title;
            entry.latestPublishedAt = normalized.publishedAt;
            entry.latestDurationSec = normalized.seconds;
            entry.latestThumb = normalized.thumb;
          }
          channelDirCache[chName] = entry;
        });
      } catch (e) {
        console.warn('[LiveScan] videos batch warning:', e && e.message);
      }
    }

    lastLiveScanAt = Date.now();
    persistChannelDirCache();
    syncLiveChannelBadges(liveChannelsFound);
    renderChannelRail();
    if (liveFeedMode) renderLiveFeedPanel();
    if (activeLiveChannelName) renderActiveChannelPanel();

    const hhmm = new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
    updateChannelRailLiveFooter(liveChannelsFound > 0 ? `🔴 ${liveChannelsFound} kênh đang Live (${hhmm})` : `🟢 Quét Live lúc ${hhmm}`);
    if (manualTrigger) {
      showToast(
        liveChannelsFound > 0
          ? `🔴 Phát hiện ${liveChannelsFound} kênh đang phát trực tiếp & đã cập nhật video mới!`
          : `✅ Đã quét Live ${candidates.length} kênh trực tiếp từ YouTube!`,
        '📡'
      );
    }
  } finally {
    isScanningChannelsLive = false;
    if (scanBtn) scanBtn.classList.remove('spin-sync');
  }
}

function scheduleChannelRailHydration(runLiveScanNow = false) {
  if (!ytPublicApiKey && !hasValidYouTubeToken()) return;
  if (!runLiveScanNow && isYouTubeBackgroundQuotaPaused()) return;
  if (channelHydrationDebounce) clearTimeout(channelHydrationDebounce);
  channelHydrationDebounce = setTimeout(async () => {
    const roster = buildChannelRoster();
    if (roster.length === 0) return;
    await hydrateChannelsBatch(roster.slice(0, 50));
    if (isYouTubeBackgroundQuotaPaused()) return;
    if (runLiveScanNow || (liveAutoRefreshEnabled && (Date.now() - lastLiveScanAt) > 10 * 60 * 1000)) {
      await scanVisibleChannelsLive(false, 12);
    }
  }, 200);
}

function normalizeLiveYouTubeVideo(vItem, fallbackChannelName = '') {
  const sn = vItem.snippet || {};
  const st = vItem.statistics || {};
  const cd = vItem.contentDetails || {};
  const lsd = vItem.liveStreamingDetails || {};
  const sec = parseIsoDuration(cd.duration || '');
  const isLiveNow = sn.liveBroadcastContent === 'live' || (Boolean(lsd.actualStartTime) && !lsd.actualEndTime);
  const isUpcoming = sn.liveBroadcastContent === 'upcoming';
  const isShort = !isLiveNow && ((sec > 0 && sec <= 65) || /#shorts/i.test(sn.title || ''));
  const chTitle = sn.channelTitle || fallbackChannelName || 'YouTube';
  const cls = autoClassifyVideo(sn.title || '', isShort);
  return {
    vid_id: vItem.id,
    title: sn.title || 'Video YouTube',
    channel: chTitle,
    channelId: sn.channelId || '',
    duration: isLiveNow ? 'LIVE' : (isUpcoming ? 'SẮP CHIẾU' : (sec > 0 ? formatDurationSec(sec) : '00:00')),
    seconds: sec,
    link: isShort ? `https://www.youtube.com/shorts/${vItem.id}` : `https://www.youtube.com/watch?v=${vItem.id}`,
    thumb: (sn.thumbnails && (sn.thumbnails.medium?.url || sn.thumbnails.high?.url)) || `https://img.youtube.com/vi/${vItem.id}/mqdefault.jpg`,
    thumb_high: (sn.thumbnails && (sn.thumbnails.high?.url || sn.thumbnails.standard?.url || sn.thumbnails.medium?.url)) || `https://img.youtube.com/vi/${vItem.id}/hqdefault.jpg`,
    genre: isLiveNow ? '🔴 Phát Trực Tiếp' : cls.genre,
    desc: sn.description || cls.desc,
    publishedAt: sn.publishedAt || '',
    viewCount: st.viewCount !== undefined ? Number(st.viewCount) : null,
    likeCount: st.likeCount !== undefined ? Number(st.likeCount) : null,
    isLiveNow,
    isUpcoming,
    isShort,
    liveViewers: lsd.concurrentViewers ? Number(lsd.concurrentViewers) : 0
  };
}

function setRepoChromeHiddenForLive(hide) {
  const isHome = (currentRepo === 'home' && !showOnlyFav);
  const hero = document.querySelector('.repo-hero-banner');
  const stats = document.getElementById('statsBarContainer');
  const hub = document.querySelector('.control-hub');
  const status = document.querySelector('.status-line');
  const favBar = document.getElementById('favCategoriesBarContainer');
  const ytUnBar = document.getElementById('ytUnsyncedBarContainer');
  if (hide) {
    if (hero) hero.style.display = 'none';
    if (stats) stats.style.display = 'none';
    if (hub) hub.style.display = 'none';
    if (status) status.style.display = 'none';
    if (favBar) favBar.style.display = 'none';
    if (ytUnBar) ytUnBar.style.display = 'none';
  } else if (!isHome) {
    if (hero) hero.style.display = 'flex';
    if (stats) stats.style.display = 'flex';
    if (hub) hub.style.display = 'flex';
    if (status) status.style.display = 'flex';
  }
}

function resetChannelLiveViewState() {
  activeLiveChannelName = '';
  liveFeedMode = false;
  activeLiveChannelFilter = 'all';
  activeLiveChannelSearch = '';
  isLoadingMoreChannelLive = false;
  liveChannelEmptyStreak = 0;
  if (liveChannelInfiniteObserver) {
    liveChannelInfiniteObserver.disconnect();
    liveChannelInfiniteObserver = null;
  }
  closeDiscordChannelPopout();
  const panel = document.getElementById('liveChannelPanelContainer');
  if (panel) {
    panel.style.display = 'none';
    panel.innerHTML = '';
  }
  const displayArea = document.getElementById('contentDisplayArea');
  if (displayArea) displayArea.style.display = '';
  setRepoChromeHiddenForLive(false);
}

function exitChannelLiveView() {
  resetChannelLiveViewState();
  if (repoMeta[currentRepo] && repoMeta[currentRepo].type === 'video') {
    currentPrimaryFilter = 'all';
    const sel = document.getElementById('primaryFilterSelect');
    if (sel) sel.value = 'all';
  }
  renderChannelRail();
  renderCurrentRepo();
  updateDiscordTopbar();
}

// ================== DISCORD FLOATING CHANNEL POPOUT CARD ==================
function closeDiscordChannelPopout() {
  popoutChannelName = '';
  popoutSessionCounter++;
  const pop = document.getElementById('discordChannelPopout');
  const ov = document.getElementById('dcPopoutOverlay');
  if (pop) pop.classList.remove('active');
  if (ov) ov.classList.remove('active');
  renderChannelRail();
}

function positionDiscordChannelPopout(anchorEl) {
  const pop = document.getElementById('discordChannelPopout');
  if (!pop) return;
  if (window.innerWidth <= 900) {
    pop.style.top = '';
    pop.style.right = '';
    pop.style.left = '';
    return;
  }

  const rail = document.getElementById('channelRail');
  const railRect = rail ? rail.getBoundingClientRect() : null;
  const railVisible = railRect && railRect.left < window.innerWidth - 20;
  if (railVisible) {
    pop.style.right = Math.max(12, Math.round(window.innerWidth - railRect.left + 12)) + 'px';
  } else {
    pop.style.right = '16px';
  }

  let desiredTop = 64;
  if (anchorEl && typeof anchorEl.getBoundingClientRect === 'function') {
    const r = anchorEl.getBoundingClientRect();
    desiredTop = Math.round(r.top - 32);
  }
  const estHeight = Math.min(pop.offsetHeight || 560, window.innerHeight - 24);
  const clampedTop = Math.max(12, Math.min(desiredTop, window.innerHeight - estHeight - 12));
  pop.style.top = clampedTop + 'px';
  popoutAnchorTop = clampedTop;
}

function getChannelRepoRoles(chName) {
  const roles = [];
  const palette = ['#38bdf8', '#f43f5e', '#10b981', '#a78bfa', '#f59e0b', '#ec4899'];
  let idx = 0;
  getContentRepoKeys().forEach(rk => {
    if (!repoMeta[rk] || repoMeta[rk].type !== 'video') return;
    const cnt = getRepoData(rk).filter(v => v && (v.channel || 'Kênh mới').trim() === chName).length;
    if (cnt > 0) {
      roles.push({
        key: rk,
        name: repoMeta[rk].name,
        count: cnt,
        color: repoMeta[rk].accent || palette[idx % palette.length]
      });
      idx++;
    }
  });
  return roles;
}

function getFeaturedVideosForPopout(chName) {
  const meta = channelDirCache[chName] || {};
  const liveCached = meta.channelId ? liveChannelVideosCache.get(meta.channelId) : null;
  const liveItems = liveCached ? liveCached.items : [];
  if (liveItems.length > 0) {
    // Pin LIVE stream first, then pick top-viewed signature videos + newest upload!
    const picked = [];
    const seen = new Set();
    const pushItem = (it) => {
      if (!it || seen.has(it.vid_id)) return;
      seen.add(it.vid_id);
      picked.push(it);
    };
    liveItems.filter(v => v.isLiveNow).forEach(pushItem);
    // Most viewed from the channel's live uploads
    liveItems.slice().sort((a, b) => (b.viewCount || 0) - (a.viewCount || 0)).slice(0, 3).forEach(pushItem);
    // Ensure newest upload is also shown
    pushItem(liveItems[0]);
    liveItems.forEach(it => { if (picked.length < 4) pushItem(it); });
    return { items: picked.slice(0, 4), source: 'live' };
  }
  // Fallback immediately to saved top/longest videos while live fetches!
  const saved = getSavedVideosForChannel(chName, true);
  saved.forEach(v => { if (!liveVideoObjLookup.has(v.vid_id)) liveVideoObjLookup.set(v.vid_id, v); });
  return { items: saved.slice(0, 4), source: 'saved' };
}

function getChannelBannerStyle(meta, fallbackItems = []) {
  if (meta && meta.banner) {
    return `background-image:url('${escapeAttr(meta.banner)}');`;
  }
  const firstThumb = (fallbackItems[0] && (fallbackItems[0].thumb_high || fallbackItems[0].thumb)) || (meta && meta.latestThumb) || '';
  if (firstThumb) {
    return `background-image:url('${escapeAttr(firstThumb)}');`;
  }
  return `background:${getChannelAvatarGradient((meta && meta.title) || 'YT')};`;
}

function renderDiscordChannelPopout(loadingFeatured = false) {
  const pop = document.getElementById('discordChannelPopout');
  const ov = document.getElementById('dcPopoutOverlay');
  if (!pop || !popoutChannelName) return;

  const chName = popoutChannelName;
  const meta = channelDirCache[chName] || {};
  const roles = getChannelRepoRoles(chName);
  const totalSaved = roles.reduce((s, r) => s + r.count, 0);
  const feat = getFeaturedVideosForPopout(chName);

  const now = Date.now();
  const isFresh = !meta.isLive && meta.latestPublishedAt && (now - Date.parse(meta.latestPublishedAt)) <= 7 * 24 * 3600 * 1000;
  const dotClass = meta.isLive ? 'status-live' : (isFresh ? 'status-fresh' : (meta.channelId ? 'status-active' : ''));
  const bannerStyle = getChannelBannerStyle(meta, feat.items);

  let bubbleHtml = '';
  if (meta.isLive) {
    const vTxt = meta.liveViewers ? ` • ${formatCompactCountVi(meta.liveViewers)} đang xem` : '';
    bubbleHtml = `<div class="dc-popout-bubble bubble-live">🔴 Đang phát trực tiếp${vTxt}</div>`;
  } else if (isFresh && meta.latestPublishedAt) {
    bubbleHtml = `<div class="dc-popout-bubble">🆕 Vừa ra video ${escapeHtml(formatYtDateVi(meta.latestPublishedAt))}</div>`;
  } else if (meta.subCount) {
    bubbleHtml = `<div class="dc-popout-bubble">👥 ${formatCompactCountVi(meta.subCount)} người đăng ký</div>`;
  }

  const featuredListHtml = feat.items.length > 0
    ? feat.items.map(v => {
        const subMeta = [
          v.isLiveNow ? (v.liveViewers ? `🔴 ${formatCompactCountVi(v.liveViewers)} đang xem` : '🔴 Đang Live') : '',
          v.viewCount ? `👁️ ${formatCompactCountVi(v.viewCount)}` : '',
          v.publishedAt ? formatYtDateVi(v.publishedAt) : (v.genre || '')
        ].filter(Boolean).join(' • ');
        return `
          <div class="dc-featured-item" onclick="openPopoutVideoAndPlay('${escapeAttr(v.vid_id)}')" title="Bấm để xem ngay trên web">
            <div class="dc-featured-thumb-wrap">
              <img src="${escapeAttr(v.thumb || `https://img.youtube.com/vi/${v.vid_id}/mqdefault.jpg`)}" alt="" loading="lazy">
              <span class="dc-featured-dur ${v.isLiveNow ? 'is-live' : ''}">${v.isLiveNow ? 'LIVE' : escapeHtml(v.duration || '00:00')}</span>
            </div>
            <div class="dc-featured-info">
              <div class="dc-featured-title">${escapeHtml(v.title || 'Video YouTube')}</div>
              <div class="dc-featured-meta">${escapeHtml(subMeta || '▶ Xem ngay trên web')}</div>
            </div>
          </div>
        `;
      }).join('')
    : `<div style="padding:14px 8px; text-align:center; font-size:0.76rem; color:var(--text-muted);">${loadingFeatured ? '⏳ Đang tải video tiêu biểu trực tiếp từ YouTube...' : 'Chưa có video tiêu biểu.'}</div>`;

  pop.innerHTML = `
    <div class="dc-popout-scroll">
      <div class="dc-popout-banner" style="${bannerStyle}">
        <div class="dc-popout-top-actions">
          <button type="button" class="dc-popout-top-btn" onclick="refreshPopoutChannelLive()" title="Tải lại thông tin & video mới nhất từ YouTube">🔄</button>
          <button type="button" class="dc-popout-top-btn" onclick="closeDiscordChannelPopout()" title="Đóng">✕</button>
        </div>
      </div>

      <div class="dc-popout-body">
        <div class="dc-popout-avatar-row">
          <div class="dc-popout-avatar-wrap">
            ${renderChannelAvatarHtml(chName, meta.avatar || '', 'dc-popout-avatar-img', 'dc-popout-avatar-img', meta.isLive ? 'is-live' : '')}
            <span class="dc-popout-status-dot ${dotClass}"></span>
          </div>
          ${bubbleHtml}
        </div>

        <div class="dc-popout-name">
          <span>${escapeHtml(meta.title || chName)}</span>
          ${meta.isLive ? '<span class="ch-live-pill">LIVE</span>' : ''}
        </div>

        <div class="dc-popout-subline">
          ${meta.customUrl ? `<span>${escapeHtml(meta.customUrl)}</span>` : ''}
          ${meta.subCount ? `<span>• <strong>${formatCompactCountVi(meta.subCount)}</strong> sub</span>` : ''}
          ${meta.videoCount ? `<span>• <strong>${formatViNumber(meta.videoCount)}</strong> video</span>` : ''}
          ${meta.viewCount ? `<span>• 👁️ ${formatCompactCountVi(meta.viewCount)}</span>` : ''}
        </div>

        ${meta.description ? `<div class="dc-popout-bio">${escapeHtml(meta.description)}</div>` : ''}

        <div class="dc-popout-roles">
          ${roles.slice(0, 5).map(r => `
            <span class="dc-role-pill">
              <span class="dc-role-dot" style="background:${escapeAttr(r.color)};"></span>
              <span>${escapeHtml(r.name.slice(0, 18))} (${r.count})</span>
            </span>
          `).join('')}
          ${totalSaved > 0 ? `<span class="dc-role-pill"><span class="dc-role-dot" style="background:#38bdf8;"></span><span>Tổng lưu: ${totalSaved}</span></span>` : ''}
        </div>

        <div class="dc-featured-box">
          <div class="dc-featured-head">
            <span>🎬 Video tiêu biểu của kênh</span>
            <span style="color:${feat.source === 'live' ? 'var(--accent-emerald)' : 'var(--primary)'}; font-size:0.66rem;">
              ${loadingFeatured ? '⏳ Đang tải Live...' : (feat.source === 'live' ? '● Live YouTube' : '● Đã lưu')}
            </span>
          </div>
          <div class="dc-featured-list">${featuredListHtml}</div>
        </div>
      </div>
    </div>

    <div class="dc-popout-footer">
      <button type="button" class="dc-popout-cta" id="dcPopoutViewFullChannelBtn" data-ch="${escapeAttr(chName)}" onclick="openFullChannelPageOnWeb(this.dataset.ch)">
        <span>📺 Xem Toàn Bộ Kênh Trên Web</span>
        <span>→</span>
      </button>
    </div>
  `;

  pop.classList.add('active');
  if (ov) ov.classList.add('active');
}

function openPopoutVideoAndPlay(vidId) {
  closeDiscordChannelPopout();
  openLiveVideoInModal(vidId);
}

async function selectChannelFromRail(chName, anchorEl = null) {
  if (!chName) return;
  // Clicking the same channel again toggles the Discord popout closed!
  if (popoutChannelName === chName && document.getElementById('discordChannelPopout')?.classList.contains('active')) {
    closeDiscordChannelPopout();
    return;
  }

  popoutChannelName = chName;
  const sessionId = ++popoutSessionCounter;
  renderChannelRail();
  renderDiscordChannelPopout(Boolean(ytPublicApiKey || hasValidYouTubeToken()));
  positionDiscordChannelPopout(anchorEl);

  // Hydrate banner/bio/stats + fetch live featured videos directly from YouTube!
  if (ytPublicApiKey || hasValidYouTubeToken()) {
    await fetchChannelLiveUploads(chName, { forceRefresh: false, appendNextPage: false, maxResults: 25 });
    if (sessionId !== popoutSessionCounter || popoutChannelName !== chName) return;
    renderDiscordChannelPopout(false);
    positionDiscordChannelPopout(anchorEl);
  }
}

async function refreshPopoutChannelLive() {
  if (!popoutChannelName) return;
  const chName = popoutChannelName;
  const sessionId = ++popoutSessionCounter;
  renderDiscordChannelPopout(true);
  await fetchChannelLiveUploads(chName, { forceRefresh: true, appendNextPage: false, maxResults: 25 });
  if (sessionId !== popoutSessionCounter || popoutChannelName !== chName) return;
  renderDiscordChannelPopout(false);
}

// Opens the FULL YouTube channel experience right inside your website (never redirecting to YouTube!)
async function openFullChannelPageOnWeb(chName, explicitChannelId = '') {
  const cleanChId = String(explicitChannelId || '').trim();
  const resolvedName = String(chName || '').trim() || cleanChId;
  if (!resolvedName) return;
  chName = resolvedName;

  if (cleanChId) {
    const prevMeta = channelDirCache[chName] || {};
    if (!prevMeta.channelId || prevMeta.channelId !== cleanChId) {
      channelDirCache[chName] = {
        ...prevMeta,
        name: chName,
        title: prevMeta.title || chName,
        channelId: cleanChId
      };
      persistChannelDirCache();
    }
  }

  const lsOv = document.getElementById('longSearchModalOverlay');
  if (lsOv && lsOv.classList.contains('active')) {
    if (window.HyuLongSearch && typeof window.HyuLongSearch.close === 'function') {
      window.HyuLongSearch.close();
    } else {
      lsOv.classList.remove('active');
      if (!document.querySelector('.modal-overlay.active')) document.body.style.overflow = '';
    }
  }

  closeDiscordChannelPopout();
  closeChannelRailDrawer();
  liveFeedMode = false;
  activeLiveChannelName = chName;
  const hasYtApi = Boolean(ytPublicApiKey || hasValidYouTubeToken() || (typeof firebaseConfig !== 'undefined' && firebaseConfig.apiKey));
  activeChannelTab = (ytPublicApiKey || hasValidYouTubeToken() || (cleanChId && hasYtApi) || (hasYtApi && getSavedVideosForChannel(chName, true).length === 0)) ? 'featured' : 'saved';
  activeLiveChannelSort = 'newest';
  activeLiveChannelFilter = 'all';
  activeLiveChannelDurationFilter = 'all';
  activeLiveChannelDateFilter = 'all';
  activeLiveChannelSearch = '';
  isDeepLoadingChannelVideos = false;
  showOnlyFav = false;

  // Keep repo channel filter dropdown in sync if active repo contains this channel
  if (repoMeta[currentRepo] && repoMeta[currentRepo].type === 'video') {
    const hasInRepo = getRepoData(currentRepo).some(v => (v.channel || 'Kênh mới') === chName);
    if (hasInRepo) {
      currentPrimaryFilter = chName;
      const sel = document.getElementById('primaryFilterSelect');
      if (sel) sel.value = chName;
    } else {
      currentPrimaryFilter = 'all';
      const sel = document.getElementById('primaryFilterSelect');
      if (sel) sel.value = 'all';
    }
  }

  renderChannelRail();
  renderActiveChannelPanel();
  window.scrollTo({ top: 0, behavior: 'smooth' });

  if (activeChannelTab !== 'saved') {
    await loadLiveVideosForActiveChannel(false);
  } else {
    renderSavedVideosForActiveChannel();
  }
}

async function openLiveChannelView(chName, explicitChannelId = '') {
  return openFullChannelPageOnWeb(chName, explicitChannelId);
}

function switchActiveChannelTab(tab) {
  if (!['featured', 'live', 'shorts', 'saved', 'about'].includes(tab)) return;
  activeChannelTab = tab;
  renderActiveChannelPanel();
  if (tab === 'saved') {
    renderSavedVideosForActiveChannel();
  } else if (tab === 'featured' || tab === 'live' || tab === 'shorts') {
    loadLiveVideosForActiveChannel(false);
  }
}

const CHANNEL_SORT_META = {
  'newest':    { label: '🆕 Mới đăng nhất (Mới ➔ Cũ)', short: 'Mới ➔ Cũ' },
  'oldest':    { label: '🕰️ Đăng lâu nhất (Cũ ➔ Mới)', short: 'Cũ ➔ Mới' },
  'longest':   { label: '⏳ Thời lượng dài nhất (Cao ➔ Thấp)', short: 'Dài ➔ Ngắn' },
  'shortest':  { label: '⚡ Thời lượng ngắn nhất (Thấp ➔ Cao)', short: 'Ngắn ➔ Dài' },
  'views':     { label: '🔥 Lượt xem nhiều nhất (Cao ➔ Thấp)', short: 'Xem nhiều nhất' },
  'views-asc': { label: '👁️ Lượt xem ít nhất (Thấp ➔ Cao)', short: 'Xem ít nhất' },
  'likes':     { label: '👍 Lượt thích nhiều nhất', short: 'Nhiều thích nhất' },
  'title-asc': { label: '🔤 Tên video A ➔ Z', short: 'Tên A ➔ Z' }
};

function matchesChannelDurationFilter(sec, durFilter) {
  const s = Number(sec) || 0;
  if (!durFilter || durFilter === 'all') return true;
  if (durFilter === 'over50h') return s >= 50 * 3600;
  if (durFilter === 'over20h') return s >= 20 * 3600;
  if (durFilter === 'over10h') return s >= 10 * 3600;
  if (durFilter === 'over3h') return s >= 3 * 3600;
  if (durFilter === 'over1h') return s >= 3600;
  if (durFilter === '10mto1h') return s >= 600 && s < 3600;
  if (durFilter === 'under10m') return s > 0 && s < 600;
  return true;
}

function matchesChannelDateFilter(publishedAt, dateFilter) {
  if (!dateFilter || dateFilter === 'all') return true;
  const ts = publishedAt ? Date.parse(publishedAt) : 0;
  if (!ts || !Number.isFinite(ts)) return false;
  const ageDays = (Date.now() - ts) / (24 * 3600 * 1000);
  if (dateFilter === '7d') return ageDays <= 7;
  if (dateFilter === '30d') return ageDays <= 30;
  if (dateFilter === '90d') return ageDays <= 90;
  if (dateFilter === '1y') return ageDays <= 365;
  if (dateFilter === 'older1y') return ageDays > 365;
  return true;
}

function sortChannelVideos(items, sortKey = activeLiveChannelSort, pinLiveFirst = true) {
  const list = Array.isArray(items) ? items.slice() : [];
  const sk = CHANNEL_SORT_META[sortKey] ? sortKey : 'newest';
  const getPubTs = (v) => {
    const t = v && v.publishedAt ? Date.parse(v.publishedAt) : 0;
    return Number.isFinite(t) ? t : 0;
  };
  list.sort((a, b) => {
    // Keep live broadcasts pinned at top ONLY in default newest feed; explicit metric sorts obey the metric strictly!
    if (pinLiveFirst && sk === 'newest' && Boolean(a.isLiveNow) !== Boolean(b.isLiveNow)) {
      return a.isLiveNow ? -1 : 1;
    }
    if (sk === 'longest') {
      const diff = (Number(b.seconds) || 0) - (Number(a.seconds) || 0);
      if (diff !== 0) return diff;
      return getPubTs(b) - getPubTs(a);
    }
    if (sk === 'shortest') {
      const sa = Number(a.seconds) || 0;
      const sb = Number(b.seconds) || 0;
      if (sa === 0 && sb > 0) return 1;
      if (sb === 0 && sa > 0) return -1;
      if (sa !== sb) return sa - sb;
      return getPubTs(b) - getPubTs(a);
    }
    if (sk === 'oldest') {
      const ta = getPubTs(a);
      const tb = getPubTs(b);
      if (ta === 0 && tb > 0) return 1;
      if (tb === 0 && ta > 0) return -1;
      if (ta !== tb) return ta - tb;
      return (Number(b.seconds) || 0) - (Number(a.seconds) || 0);
    }
    if (sk === 'views') {
      const diff = (Number(b.viewCount) || 0) - (Number(a.viewCount) || 0);
      if (diff !== 0) return diff;
      return getPubTs(b) - getPubTs(a);
    }
    if (sk === 'views-asc') {
      const va = a.viewCount !== null && a.viewCount !== undefined ? Number(a.viewCount) : Number.MAX_SAFE_INTEGER;
      const vb = b.viewCount !== null && b.viewCount !== undefined ? Number(b.viewCount) : Number.MAX_SAFE_INTEGER;
      if (va !== vb) return va - vb;
      return getPubTs(b) - getPubTs(a);
    }
    if (sk === 'likes') {
      const diff = (Number(b.likeCount) || 0) - (Number(a.likeCount) || 0);
      if (diff !== 0) return diff;
      return (Number(b.viewCount) || 0) - (Number(a.viewCount) || 0);
    }
    if (sk === 'title-asc') {
      return String(a.title || '').localeCompare(String(b.title || ''), 'vi');
    }
    // Default 'newest'
    const diff = getPubTs(b) - getPubTs(a);
    if (diff !== 0) return diff;
    return (Number(b.seconds) || 0) - (Number(a.seconds) || 0);
  });
  return list;
}

function applyChannelFiltersAndSort(items, opts = {}) {
  const {
    savedMatcher = null,
    useQuickFilter = false,
    useDateFilter = true,
    pinLiveFirst = true
  } = opts;
  const rawQ = activeLiveChannelSearch.trim().toLowerCase();
  const normQ = rawQ ? stripViAccents(rawQ) : '';

  const filtered = (items || []).filter(v => {
    if (!v) return false;
    if (useQuickFilter) {
      if (activeLiveChannelFilter === 'live' && !v.isLiveNow) return false;
      if (activeLiveChannelFilter === 'unsaved' && savedMatcher && savedMatcher.has(v)) return false;
      if (activeLiveChannelFilter === 'over1h' && (v.seconds || 0) < 3600) return false;
      if (activeLiveChannelFilter === 'shorts' && !v.isShort) return false;
    }
    if (!matchesChannelDurationFilter(v.seconds, activeLiveChannelDurationFilter)) return false;
    if (useDateFilter && !matchesChannelDateFilter(v.publishedAt, activeLiveChannelDateFilter)) return false;
    if (rawQ) {
      const tLow = (v.title || '').toLowerCase();
      if (!tLow.includes(rawQ) && !stripViAccents(tLow).includes(normQ)) return false;
    }
    return true;
  });

  return sortChannelVideos(filtered, activeLiveChannelSort, pinLiveFirst);
}

function setLiveChannelSort(sortKey) {
  if (!CHANNEL_SORT_META[sortKey]) return;
  activeLiveChannelSort = sortKey;
  renderActiveChannelPanel();
  if (activeChannelTab === 'saved') renderSavedVideosForActiveChannel();
}

function setLiveChannelDurationFilter(durKey) {
  activeLiveChannelDurationFilter = durKey || 'all';
  renderActiveChannelPanel();
  if (activeChannelTab === 'saved') renderSavedVideosForActiveChannel();
}

function setLiveChannelDateFilter(dateKey) {
  activeLiveChannelDateFilter = dateKey || 'all';
  renderActiveChannelPanel();
  if (activeChannelTab === 'saved') renderSavedVideosForActiveChannel();
}

function resetLiveChannelFilters() {
  activeLiveChannelSort = 'newest';
  activeLiveChannelFilter = 'all';
  activeLiveChannelDurationFilter = 'all';
  activeLiveChannelDateFilter = 'all';
  activeLiveChannelSearch = '';
  renderActiveChannelPanel();
  if (activeChannelTab === 'saved') renderSavedVideosForActiveChannel();
}

async function deepLoadActiveChannelVideos(maxPages = 4) {
  const chName = activeLiveChannelName;
  if (!chName || isDeepLoadingChannelVideos || isLoadingMoreChannelLive) return;
  const hasYtApi = Boolean(ytPublicApiKey || hasValidYouTubeToken() || (typeof firebaseConfig !== 'undefined' && firebaseConfig.apiKey));
  if (!hasYtApi) return;
  const meta = channelDirCache[chName] || {};
  const existing = meta.channelId ? liveChannelVideosCache.get(meta.channelId) : null;
  if (!existing || !existing.nextPageToken) {
    showToast('✅ Đã tải đủ toàn bộ video của kênh này rồi!', '📺');
    return;
  }

  const sessionId = liveChannelSessionCounter;
  isDeepLoadingChannelVideos = true;
  isLoadingMoreChannelLive = true;
  let pagesFetched = 0;
  let totalAdded = 0;

  const updateDeepBtn = (txt) => {
    const btn = document.getElementById('btnChannelDeepLoad');
    if (btn) {
      btn.disabled = true;
      btn.textContent = txt;
    }
  };

  try {
    while (pagesFetched < maxPages) {
      if (sessionId !== liveChannelSessionCounter || activeLiveChannelName !== chName) break;
      const curCache = liveChannelVideosCache.get(meta.channelId);
      if (!curCache || !curCache.nextPageToken) break;
      updateDeepBtn(`⏳ Đang tải sâu (${curCache.items.length} video)...`);
      const res = await fetchChannelLiveUploads(chName, { forceRefresh: false, appendNextPage: true, maxResults: 25 });
      if (!res.ok) break;
      pagesFetched++;
      totalAdded += (res.addedItems || []).length;
      if (!res.nextPageToken) break;
    }
  } finally {
    isDeepLoadingChannelVideos = false;
    isLoadingMoreChannelLive = false;
  }

  if (sessionId === liveChannelSessionCounter && activeLiveChannelName === chName) {
    renderActiveChannelPanel();
    const curCache = liveChannelVideosCache.get(meta.channelId);
    const totalNow = curCache ? curCache.items.length : 0;
    const sortName = CHANNEL_SORT_META[activeLiveChannelSort]?.short || 'Mới nhất';
    showToast(`⚡ Đã tải thêm +${totalAdded} video (tổng ${totalNow} video) và sắp xếp theo "${sortName}"!`, '📺');
  }
}

function buildChannelSortToolbarHtml({ tab, rawTotal = 0, matchedTotal = 0, liveCount = 0, unsavedCount = 0, hasMorePages = false, targetSelectHtml = '' }) {
  const isSaved = tab === 'saved';
  const isShorts = tab === 'shorts';
  const hasActiveFilters = Boolean(
    activeLiveChannelSearch.trim()
    || activeLiveChannelDurationFilter !== 'all'
    || (!isSaved && activeLiveChannelDateFilter !== 'all')
    || (tab === 'live' && activeLiveChannelFilter !== 'all')
    || activeLiveChannelSort !== 'newest'
  );

  const quickSortPills = isSaved
    ? [
        { k: 'longest', label: '⏳ Dài ➔ Ngắn' },
        { k: 'shortest', label: '⚡ Ngắn ➔ Dài' },
        { k: 'title-asc', label: '🔤 Tên A ➔ Z' }
      ]
    : [
        { k: 'longest', label: '⏳ Dài ➔ Ngắn' },
        { k: 'shortest', label: '⚡ Ngắn ➔ Dài' },
        { k: 'newest', label: '🆕 Mới nhất' },
        { k: 'oldest', label: '🕰️ Cũ nhất' },
        { k: 'views', label: '🔥 Xem nhiều' }
      ];

  const sortOptions = isSaved
    ? ['longest', 'shortest', 'title-asc', 'newest', 'oldest']
    : ['newest', 'oldest', 'longest', 'shortest', 'views', 'views-asc', 'likes', 'title-asc'];

  const quickFilterRowHtml = tab === 'live' ? `
    <div class="ch-sort-row">
      <button type="button" class="yt-sort-pill ${activeLiveChannelFilter === 'all' ? 'active' : ''}" onclick="setLiveChannelFilter('all')" id="chFilterAllBtn">Tất cả (${rawTotal})</button>
      <button type="button" class="yt-sort-pill ${activeLiveChannelFilter === 'live' ? 'active' : ''}" onclick="setLiveChannelFilter('live')" id="chFilterLiveBtn">🔴 Live (${liveCount})</button>
      <button type="button" class="yt-sort-pill ${activeLiveChannelFilter === 'unsaved' ? 'active' : ''}" onclick="setLiveChannelFilter('unsaved')" id="chFilterUnsavedBtn">🆕 Chưa lưu (${unsavedCount})</button>
      <button type="button" class="yt-sort-pill ${activeLiveChannelFilter === 'over1h' ? 'active' : ''}" onclick="setLiveChannelFilter('over1h')">⏳ > 1 Giờ</button>
      ${hasActiveFilters ? `<button type="button" class="ch-quick-sort-pill" onclick="resetLiveChannelFilters()" title="Đặt lại toàn bộ sắp xếp & bộ lọc">↺ Đặt lại</button>` : ''}
    </div>
  ` : '';

  return `
    <div class="ch-sort-toolbar" id="chSortToolbar">
      <div class="ch-sort-row">
        <input type="text" id="chLiveSearchInput" class="yt-comment-search" style="min-width:190px; flex:1; max-width:280px;" placeholder="🔍 Tìm video trong kênh..." value="${escapeAttr(activeLiveChannelSearch)}" oninput="filterLiveChannelVideos(this.value)">
        <select id="chSortSelect" class="ch-sort-select" onchange="setLiveChannelSort(this.value)" title="Sắp xếp danh sách video của kênh">
          ${sortOptions.map(k => `<option value="${k}" ${activeLiveChannelSort === k ? 'selected' : ''}>${CHANNEL_SORT_META[k].label}</option>`).join('')}
        </select>
        ${!isShorts ? `
          <select id="chDurationFilterSelect" class="ch-sort-select" onchange="setLiveChannelDurationFilter(this.value)" title="Lọc theo thời lượng video">
            <option value="all" ${activeLiveChannelDurationFilter === 'all' ? 'selected' : ''}>⏱ Mọi thời lượng</option>
            <option value="over50h" ${activeLiveChannelDurationFilter === 'over50h' ? 'selected' : ''}>👑 Trên 50 Giờ</option>
            <option value="over20h" ${activeLiveChannelDurationFilter === 'over20h' ? 'selected' : ''}>🔥 Trên 20 Giờ</option>
            <option value="over10h" ${activeLiveChannelDurationFilter === 'over10h' ? 'selected' : ''}>⚡ Trên 10 Giờ</option>
            <option value="over3h" ${activeLiveChannelDurationFilter === 'over3h' ? 'selected' : ''}>📺 Trên 3 Giờ</option>
            <option value="over1h" ${activeLiveChannelDurationFilter === 'over1h' ? 'selected' : ''}>⏳ Trên 1 Giờ</option>
            <option value="10mto1h" ${activeLiveChannelDurationFilter === '10mto1h' ? 'selected' : ''}>🎬 10 phút – 1 Giờ</option>
            <option value="under10m" ${activeLiveChannelDurationFilter === 'under10m' ? 'selected' : ''}>⚡ Dưới 10 phút</option>
          </select>
        ` : ''}
        ${!isSaved ? `
          <select id="chDateFilterSelect" class="ch-sort-select" onchange="setLiveChannelDateFilter(this.value)" title="Lọc theo ngày đăng video">
            <option value="all" ${activeLiveChannelDateFilter === 'all' ? 'selected' : ''}>📅 Mọi ngày đăng</option>
            <option value="7d" ${activeLiveChannelDateFilter === '7d' ? 'selected' : ''}>🆕 7 ngày qua</option>
            <option value="30d" ${activeLiveChannelDateFilter === '30d' ? 'selected' : ''}>📆 30 ngày qua</option>
            <option value="90d" ${activeLiveChannelDateFilter === '90d' ? 'selected' : ''}>🗓️ 3 tháng qua</option>
            <option value="1y" ${activeLiveChannelDateFilter === '1y' ? 'selected' : ''}>📅 Trong 1 năm qua</option>
            <option value="older1y" ${activeLiveChannelDateFilter === 'older1y' ? 'selected' : ''}>🕰️ Hơn 1 năm trước</option>
          </select>
        ` : ''}
        ${!isSaved && hasMorePages ? `
          <button type="button" class="ch-deep-load-btn" id="btnChannelDeepLoad" ${isDeepLoadingChannelVideos ? 'disabled' : ''} onclick="deepLoadActiveChannelVideos(4)" title="Tải thêm nhanh +100 video cũ hơn của kênh để xếp Dài nhất / Cũ nhất chuẩn hơn">
            ⚡ ${isDeepLoadingChannelVideos ? 'Đang tải sâu...' : 'Quét sâu (+100 video)'}
          </button>
        ` : ''}
        ${targetSelectHtml}
      </div>
      <div class="ch-sort-row">
        <span style="font-size:0.72rem; color:var(--dc-text-muted); font-weight:700;">Sắp xếp nhanh:</span>
        ${quickSortPills.map(p => `
          <button type="button" class="ch-quick-sort-pill ${activeLiveChannelSort === p.k ? 'active' : ''}" data-ch-sort="${p.k}" onclick="setLiveChannelSort('${p.k}')">${p.label}</button>
        `).join('')}
        ${tab !== 'live' && hasActiveFilters ? `<button type="button" class="ch-quick-sort-pill" onclick="resetLiveChannelFilters()">↺ Đặt lại</button>` : ''}
        <span style="margin-left:auto; font-size:0.74rem; color:var(--dc-text-muted);" id="chSortResultSummary">
          Hiển thị <strong style="color:var(--ink-primary);">${matchedTotal}</strong> / ${rawTotal} video
        </span>
      </div>
      ${quickFilterRowHtml}
      ${!isSaved ? `
        <div class="ch-batch-bar" id="chBatchQuickAddBar">
          <span class="ch-batch-label">⚡ Thêm nhanh vào kho:</span>
          <button type="button" class="ch-batch-pill is-mega" onclick="window.HyuChannelBatch && window.HyuChannelBatch.open('50h')">🔥 &ge; 50 tiếng</button>
          <button type="button" class="ch-batch-pill is-epic" onclick="window.HyuChannelBatch && window.HyuChannelBatch.open('20h')">⏱ &ge; 20 tiếng</button>
          <button type="button" class="ch-batch-pill" onclick="window.HyuChannelBatch && window.HyuChannelBatch.open('10h')">🕙 &ge; 10 tiếng</button>
          <button type="button" class="ch-batch-pill is-full" onclick="window.HyuChannelBatch && window.HyuChannelBatch.open('full')">📚 Full Truyện / Hoàn Thành</button>
          <button type="button" class="ch-batch-pill is-custom" onclick="window.HyuChannelBatch && window.HyuChannelBatch.open('custom')">🎛️ Quét sâu &amp; Tùy chọn...</button>
        </div>
      ` : ''}
    </div>
  `;
}

function getSavedVideosForChannel(chName, acrossAll = false) {
  const effScope = acrossAll ? 'all' : getEffectiveChannelRailScope();
  const keys = (effScope === 'repo' && repoMeta[currentRepo] && repoMeta[currentRepo].type === 'video')
    ? [currentRepo]
    : getContentRepoKeys().filter(k => repoMeta[k] && repoMeta[k].type === 'video');

  const seen = new Set();
  const list = [];
  keys.forEach(rk => {
    getRepoData(rk).forEach(v => {
      if (!v || !v.vid_id || seen.has(v.vid_id)) return;
      if ((v.channel || 'Kênh mới').trim() === chName) {
        seen.add(v.vid_id);
        list.push({ ...v, _repoKey: rk, _repoType: 'video' });
      }
    });
  });
  return list.sort((a, b) => (b.seconds || 0) - (a.seconds || 0));
}

function renderSavedVideosForActiveChannel() {
  const displayArea = document.getElementById('contentDisplayArea');
  if (!displayArea || !activeLiveChannelName) return;
  const saved = getSavedVideosForChannel(activeLiveChannelName, true);
  const statusLine = document.querySelector('.status-line');
  if (statusLine) statusLine.style.display = 'none';
  displayArea.style.display = '';
  if (saved.length === 0) {
    displayArea.innerHTML = `<div style="padding:36px; text-align:center; color:var(--text-muted);">Không có video đã lưu nào cho kênh này.</div>`;
    return;
  }
  const effectiveSavedSort = ['longest', 'shortest', 'title-asc', 'newest', 'oldest'].includes(activeLiveChannelSort) ? activeLiveChannelSort : 'longest';
  const sortedSaved = applyChannelFiltersAndSort(saved, {
    useQuickFilter: false,
    useDateFilter: false,
    pinLiveFirst: false
  });
  // When activeLiveChannelSort is 'newest' and saved items lack publishedAt, default saved tab cleanly to longest unless user explicitly picked another sort
  const finalSaved = (effectiveSavedSort === 'newest' && sortedSaved.every(v => !v.publishedAt))
    ? sortChannelVideos(sortedSaved, 'longest', false)
    : sortedSaved;
  if (finalSaved.length === 0) {
    displayArea.innerHTML = `<div style="padding:32px; text-align:center; color:var(--text-muted);">Không có video đã lưu nào khớp bộ lọc đang chọn. <button type="button" class="ch-quick-sort-pill" style="margin-left:8px;" onclick="resetLiveChannelFilters()">↺ Đặt lại bộ lọc</button></div>`;
    return;
  }
  displayArea.innerHTML = `<div class="live-video-grid" id="liveChannelSavedGrid">${finalSaved.map((v, idx) => renderLiveVideoCardHtml({ ...v, isSavedInTarget: true }, idx + 1, true)).join('')}</div>`;
}

function buildTargetRepoSelectOptionsHtml() {
  const target = getEffectiveLiveSaveTargetRepo();
  return getContentRepoKeys()
    .filter(k => repoMeta[k] && repoMeta[k].type === 'video')
    .map(k => `<option value="${escapeAttr(k)}" ${k === target ? 'selected' : ''}>${escapeHtml((repoMeta[k].icon || '🎬') + ' ' + repoMeta[k].name)}</option>`)
    .join('');
}

function changeLiveSaveTargetRepo(repoKey) {
  liveSaveTargetRepo = repoKey;
  if (liveFeedMode) renderLiveFeedPanel();
  else if (activeLiveChannelName) renderActiveChannelPanel();
}

function renderActiveChannelPanel(loadingMsg = '', errorMsg = '') {
  const panel = document.getElementById('liveChannelPanelContainer');
  const displayArea = document.getElementById('contentDisplayArea');
  if (!panel || !activeLiveChannelName) return;

  const chName = activeLiveChannelName;
  const meta = channelDirCache[chName] || {};
  const savedList = getSavedVideosForChannel(chName, true);
  const roles = getChannelRepoRoles(chName);

  const liveCached = meta.channelId ? liveChannelVideosCache.get(meta.channelId) : null;
  const rawLiveItems = liveCached ? liveCached.items : [];
  const hasMorePages = Boolean(liveCached && liveCached.nextPageToken);
  const savedMatcher = buildSavedVideoMatcher();
  const shortsRawItems = rawLiveItems.filter(v => v.isShort);
  const liveNowItems = rawLiveItems.filter(v => v.isLiveNow);
  const unsavedLiveCount = rawLiveItems.filter(v => !savedMatcher.has(v)).length;
  const bannerStyle = getChannelBannerStyle(meta, rawLiveItems.length > 0 ? rawLiveItems : savedList);

  // Unified filtered & sorted lists across ALL 4 video tabs!
  const filteredFeatured = applyChannelFiltersAndSort(rawLiveItems, {
    savedMatcher,
    useQuickFilter: false,
    useDateFilter: true,
    pinLiveFirst: true
  });
  const filteredLive = applyChannelFiltersAndSort(rawLiveItems, {
    savedMatcher,
    useQuickFilter: true,
    useDateFilter: true,
    pinLiveFirst: true
  });
  const filteredShorts = applyChannelFiltersAndSort(shortsRawItems, {
    savedMatcher,
    useQuickFilter: false,
    useDateFilter: true,
    pinLiveFirst: false
  });
  const filteredSavedPreview = applyChannelFiltersAndSort(savedList, {
    useQuickFilter: false,
    useDateFilter: false,
    pinLiveFirst: false
  });
  const activeSortShortLabel = CHANNEL_SORT_META[activeLiveChannelSort]?.short || 'Mới ➔ Cũ';

  const targetSelectHtml = `
    <div style="margin-left:auto; display:flex; align-items:center; gap:6px; font-size:0.76rem; color:var(--text-muted); flex-shrink:0;">
      <span>Lưu vào:</span>
      <select id="liveSaveTargetRepoSelect" onchange="changeLiveSaveTargetRepo(this.value)" style="background:var(--bg-elevated); border:1px solid var(--border-subtle); color:var(--ink-primary); border-radius:7px; padding:4px 8px; font-size:0.76rem; max-width:185px; text-overflow:ellipsis;">
        ${buildTargetRepoSelectOptionsHtml()}
      </select>
    </div>
  `;

  const buildInfiniteSentinelHtml = () => {
    if (loadingMsg) return '';
    if (liveCached && liveCached.nextPageToken) {
      return `
        <div id="liveChannelInfiniteSentinel" class="live-infinite-sentinel ${isLoadingMoreChannelLive ? 'loading' : ''}">
          ${isLoadingMoreChannelLive
            ? `<span class="live-inf-spinner"></span><span>Đang tự động tải thêm video trực tiếp từ kênh... (đã có ${rawLiveItems.length} video)</span>`
            : `<span>↓ Cuộn xuống để tự tải tiếp video của kênh... (đang hiện ${rawLiveItems.length} video)</span>`
          }
        </div>
      `;
    }
    if (rawLiveItems.length > 0) {
      return `<div id="liveChannelInfiniteSentinel" class="live-infinite-sentinel">✓ Đã tải toàn bộ ${rawLiveItems.length} video của kênh này.</div>`;
    }
    return '';
  };

  let tabBodyHtml = '';

  if (activeChannelTab === 'featured') {
    const popularTop = rawLiveItems.slice().sort((a, b) => (b.viewCount || 0) - (a.viewCount || 0)).slice(0, 6);
    const hasCustomSortOrFilter = Boolean(activeLiveChannelSort !== 'newest' || activeLiveChannelDurationFilter !== 'all' || activeLiveChannelDateFilter !== 'all' || activeLiveChannelSearch.trim());
    tabBodyHtml = `
      ${buildChannelSortToolbarHtml({
        tab: 'featured',
        rawTotal: rawLiveItems.length,
        matchedTotal: filteredFeatured.length,
        liveCount: liveNowItems.length,
        unsavedCount: unsavedLiveCount,
        hasMorePages,
        targetSelectHtml
      })}
      ${loadingMsg ? `<div style="padding:18px; text-align:center; color:var(--primary); font-weight:700;">⏳ ${escapeHtml(loadingMsg)}</div>` : ''}
      ${errorMsg ? `<div style="padding:14px 16px; border-radius:10px; background:rgba(239,68,68,0.12); border:1px solid rgba(239,68,68,0.35); color:var(--accent-danger); font-size:0.84rem; margin-bottom:12px;">⚠️ ${escapeHtml(errorMsg)}</div>` : ''}

      ${liveNowItems.length > 0 && !hasCustomSortOrFilter ? `
        <div class="ch-section-heading"><span>🔴 Đang Phát Trực Tiếp Ngay Bây Giờ</span></div>
        <div class="live-video-grid">${liveNowItems.map((v, i) => renderLiveVideoCardHtml({ ...v, isSavedInTarget: savedMatcher.has(v) }, i + 1, false)).join('')}</div>
      ` : ''}

      ${popularTop.length > 0 && !hasCustomSortOrFilter ? `
        <div class="ch-section-heading">
          <span>🔥 Video Tiêu Biểu / Nhiều Lượt Xem Nhất</span>
          <button type="button" class="yt-sort-pill" onclick="switchActiveChannelTab('live')">Lọc nâng cao &amp; tìm trong kênh →</button>
        </div>
        <div class="live-video-grid">${popularTop.map((v, i) => renderLiveVideoCardHtml({ ...v, isSavedInTarget: savedMatcher.has(v) }, i + 1, false)).join('')}</div>
      ` : ''}

      ${rawLiveItems.length > 0 ? `
        <div class="ch-section-heading">
          <span>🎬 Tất Cả Video Của Kênh (${escapeHtml(activeSortShortLabel)} — Tự Tải Khi Cuộn)</span>
          <span style="font-size:0.75rem; color:var(--text-muted);" id="chFeaturedLoadedCount">Đã tải ${rawLiveItems.length} video</span>
        </div>
        <div class="live-video-grid" id="liveChannelMainGrid">${filteredFeatured.map((v, i) => renderLiveVideoCardHtml({ ...v, isSavedInTarget: savedMatcher.has(v) }, i + 1, false)).join('')}</div>
        ${filteredFeatured.length === 0 && !loadingMsg ? `<div id="liveChannelEmptyMsg" style="padding:24px; text-align:center; color:var(--text-muted); font-size:0.86rem;">Chưa có video khớp bộ lọc trong ${rawLiveItems.length} video đã tải.${hasMorePages ? ' Hãy cuộn xuống hoặc bấm "⚡ Quét sâu (+100 video)"!' : ''}</div>` : ''}
        ${buildInfiniteSentinelHtml()}
      ` : (!loadingMsg && !errorMsg ? `<div style="padding:26px; text-align:center; color:var(--text-muted);">Bấm <strong>🔄 Làm mới Live</strong> hoặc chuyển sang tab <strong>📂 Đã Lưu Trong Kho</strong>.</div>` : '')}
    `;
  } else if (activeChannelTab === 'live') {
    tabBodyHtml = `
      ${buildChannelSortToolbarHtml({
        tab: 'live',
        rawTotal: rawLiveItems.length,
        matchedTotal: filteredLive.length,
        liveCount: liveNowItems.length,
        unsavedCount: unsavedLiveCount,
        hasMorePages,
        targetSelectHtml
      })}

      ${loadingMsg ? `<div style="padding:18px; text-align:center; color:var(--primary); font-weight:700; font-size:0.88rem;">⏳ ${escapeHtml(loadingMsg)}</div>` : ''}
      ${errorMsg ? `<div style="padding:14px 16px; border-radius:10px; background:rgba(239,68,68,0.12); border:1px solid rgba(239,68,68,0.35); color:var(--accent-danger); font-size:0.84rem; margin-bottom:12px;">⚠️ ${escapeHtml(errorMsg)}</div>` : ''}

      <div class="live-video-grid" id="liveChannelMainGrid">${filteredLive.map((v, idx) => renderLiveVideoCardHtml({ ...v, isSavedInTarget: savedMatcher.has(v) }, idx + 1, false)).join('')}</div>
      ${!loadingMsg && filteredLive.length === 0 && !errorMsg
        ? `<div id="liveChannelEmptyMsg" style="padding:24px; text-align:center; color:var(--text-muted); font-size:0.86rem;">Chưa có video khớp trong ${rawLiveItems.length} video đã tải.${liveCached && liveCached.nextPageToken ? ' Đang tự động tải thêm...' : ''}</div>`
        : ''
      }
      ${buildInfiniteSentinelHtml()}
    `;
  } else if (activeChannelTab === 'shorts') {
    tabBodyHtml = `
      ${buildChannelSortToolbarHtml({
        tab: 'shorts',
        rawTotal: shortsRawItems.length,
        matchedTotal: filteredShorts.length,
        liveCount: 0,
        unsavedCount: 0,
        hasMorePages,
        targetSelectHtml
      })}
      <div style="font-size:0.78rem; color:var(--text-secondary); margin-bottom:10px;" id="chShortsSubLabel">⚡ Video ngắn (Shorts) của kênh đã tải (${shortsRawItems.length}) • Đang xếp: <strong style="color:var(--ink-primary);">${escapeHtml(activeSortShortLabel)}</strong></div>
      <div class="live-video-grid" id="liveChannelMainGrid">${filteredShorts.map((v, i) => renderLiveVideoCardHtml({ ...v, isSavedInTarget: savedMatcher.has(v) }, i + 1, false)).join('')}</div>
      ${filteredShorts.length === 0 && !loadingMsg
        ? `<div id="liveChannelEmptyMsg" style="padding:24px; text-align:center; color:var(--text-muted); font-size:0.85rem;">Chưa thấy video Shorts khớp trong ${rawLiveItems.length} video mới nhất.${liveCached && liveCached.nextPageToken ? ' Cuộn xuống để tự quét thêm lịch sử kênh...' : ''}</div>`
        : ''
      }
      ${buildInfiniteSentinelHtml()}
    `;
  } else if (activeChannelTab === 'saved') {
    tabBodyHtml = `
      ${buildChannelSortToolbarHtml({
        tab: 'saved',
        rawTotal: savedList.length,
        matchedTotal: filteredSavedPreview.length,
        liveCount: 0,
        unsavedCount: 0,
        hasMorePages: false,
        targetSelectHtml: ''
      })}
    `;
  } else if (activeChannelTab === 'about') {
    tabBodyHtml = `
      <div class="ch-about-grid">
        <div class="ch-about-card">
          <div style="font-weight:800; color:var(--ink-primary); font-size:0.92rem; margin-bottom:10px;">📖 Mô Tả Kênh</div>
          <div class="yt-desc-content" style="max-height:none;">${formatYouTubeRichText(meta.description || 'Kênh này chưa viết mô tả trên YouTube.')}</div>
        </div>
        <div class="ch-about-card">
          <div style="font-weight:800; color:var(--ink-primary); font-size:0.92rem; margin-bottom:10px;">📊 Thống Kê Kênh</div>
          <div class="ch-about-stat-row"><span>Người đăng ký</span><strong>${meta.subCount ? formatViNumber(meta.subCount) : 'Đang ẩn'}</strong></div>
          <div class="ch-about-stat-row"><span>Tổng lượt xem</span><strong>${meta.viewCount ? formatViNumber(meta.viewCount) : '—'}</strong></div>
          <div class="ch-about-stat-row"><span>Tổng số video</span><strong>${meta.videoCount ? formatViNumber(meta.videoCount) : '—'}</strong></div>
          <div class="ch-about-stat-row"><span>Ngày tham gia</span><strong>${meta.publishedAt ? formatYtExactDate(meta.publishedAt) : '—'}</strong></div>
          ${meta.country ? `<div class="ch-about-stat-row"><span>Quốc gia</span><strong>${escapeHtml(meta.country)}</strong></div>` : ''}
          <div class="ch-about-stat-row"><span>Đã lưu trên web bạn</span><strong>${savedList.length} video (${roles.length} kho)</strong></div>
          <div class="dc-popout-roles" style="margin-top:12px;">
            ${roles.map(r => `<span class="dc-role-pill"><span class="dc-role-dot" style="background:${escapeAttr(r.color)};"></span>${escapeHtml(r.name)} (${r.count})</span>`).join('')}
          </div>
        </div>
      </div>
    `;
  }

  panel.style.display = 'block';
  panel.innerHTML = `
    <div class="live-ch-panel">
      <div class="ch-page-banner" style="${bannerStyle}">
        <div class="ch-page-banner-actions">
          <button type="button" class="btn-action-hero" style="padding:7px 12px; font-size:0.78rem; background:var(--bg-elevated); border-color:var(--border-subtle); color:var(--ink-primary);" onclick="reloadActiveChannelLive(true)">🔄 Làm mới Live</button>
          <button type="button" class="btn-action-hero btn-danger-hero" style="padding:7px 12px; font-size:0.78rem; background:rgba(185,28,28,0.88); color:#fff; border-color:rgba(248,113,113,0.45);" onclick="exitChannelLiveView()">← Quay lại kho</button>
        </div>
      </div>

      <div class="ch-page-profile-row">
        <div class="live-ch-identity">
          ${renderChannelAvatarHtml(chName, meta.avatar || '', 'ch-page-big-avatar', 'ch-page-big-avatar', meta.isLive ? 'is-live' : '')}
          <div class="live-ch-title-wrap">
            <h2>
              <span>${escapeHtml(meta.title || chName)}</span>
              ${meta.isLive ? `<span class="ch-live-pill" style="font-size:0.72rem; padding:3px 8px;">🔴 ĐANG PHÁT TRỰC TIẾP</span>` : ''}
            </h2>
            <div class="live-ch-meta-line">
              ${meta.customUrl ? `<span>${escapeHtml(meta.customUrl)}</span>` : ''}
              ${meta.subCount ? `<span>👥 <strong>${formatCompactCountVi(meta.subCount)}</strong> sub</span>` : ''}
              ${meta.videoCount ? `<span>🎞️ <strong>${formatViNumber(meta.videoCount)}</strong> video</span>` : ''}
              ${meta.viewCount ? `<span>👁️ <strong>${formatCompactCountVi(meta.viewCount)}</strong> lượt xem</span>` : ''}
              <span>📂 <strong>${savedList.length}</strong> đã lưu</span>
            </div>
          </div>
        </div>
      </div>

      <div class="live-ch-tabs-bar">
        <div class="live-mode-tabs">
          <button type="button" class="live-mode-tab ${activeChannelTab === 'featured' ? 'active-live' : ''}" onclick="switchActiveChannelTab('featured')">
            🏠 Tiêu Biểu
          </button>
          <button type="button" class="live-mode-tab ${activeChannelTab === 'live' ? 'active-live' : ''}" id="chTabLiveBtn" onclick="switchActiveChannelTab('live')">
            🎬 Tất Cả Video Live ${rawLiveItems.length > 0 ? `(${rawLiveItems.length})` : ''}
          </button>
          <button type="button" class="live-mode-tab ${activeChannelTab === 'shorts' ? 'active-live' : ''}" id="chTabShortsBtn" onclick="switchActiveChannelTab('shorts')">
            ⚡ Shorts (${shortsRawItems.length})
          </button>
          <button type="button" class="live-mode-tab ${activeChannelTab === 'saved' ? 'active-saved' : ''}" id="chTabSavedBtn" onclick="switchActiveChannelTab('saved')">
            📂 Đã Lưu Trong Kho (${savedList.length})
          </button>
          <button type="button" class="live-mode-tab ${activeChannelTab === 'about' ? 'active-saved' : ''}" onclick="switchActiveChannelTab('about')">
            ℹ️ Giới Thiệu
          </button>
        </div>
      </div>

      ${tabBodyHtml}
    </div>
  `;

  if (displayArea) {
    displayArea.style.display = activeChannelTab === 'saved' ? '' : 'none';
  }
  setRepoChromeHiddenForLive(true);
  setupLiveChannelInfiniteScroll();
  updateDiscordTopbar();
  if (window.HyuFX) {
    window.HyuFX.observeNewCards(panel);
    const ambientSrc = meta.banner || (rawLiveItems[0] && (rawLiveItems[0].thumb_high || rawLiveItems[0].thumb)) || '';
    if (ambientSrc) window.HyuFX.setAmbientArtwork(ambientSrc);
  }
}

function renderLiveVideoCardHtml(v, idx, isSavedView = false) {
  const isNew = !v.isLiveNow && v.publishedAt && (Date.now() - Date.parse(v.publishedAt)) <= 7 * 24 * 3600 * 1000;
  let badgeHtml = '';
  if (v.isLiveNow) {
    const viewersTxt = v.liveViewers ? ` • ${formatCompactCountVi(v.liveViewers)} xem` : '';
    badgeHtml = `<span class="live-badge-floating broadcast-live">🔴 LIVE${viewersTxt}</span>`;
  } else if (isNew) {
    badgeHtml = `<span class="live-badge-floating broadcast-new">🆕 MỚI • ${escapeHtml(formatYtDateVi(v.publishedAt))}</span>`;
  } else if (v.isSavedInTarget && !isSavedView) {
    badgeHtml = `<span class="live-badge-floating broadcast-saved">✅ Đã lưu</span>`;
  }

  const durClass = v.isLiveNow ? 'epic' : ((v.seconds || 0) >= 36000 ? 'epic' : ((v.seconds || 0) >= 3600 ? 'long' : 'normal'));
  const viewsTxt = v.viewCount !== null && v.viewCount !== undefined ? `👁️ ${formatCompactCountVi(v.viewCount)}` : '';
  const dateTxt = v.publishedAt ? formatYtDateVi(v.publishedAt) : '';

  const saveActionHtml = isSavedView
    ? `<span class="btn-read-now" style="color:var(--primary); border-color:var(--primary);">▶ Xem &amp; Bình luận</span>`
    : (v.isSavedInTarget
        ? ''
        : `<button type="button" class="live-save-btn" data-save-vid="${escapeAttr(v.vid_id)}" onclick="saveLiveVideoToRepo('${escapeAttr(v.vid_id)}', event)">➕ Lưu vào kho</button>`);

  return `
    <div class="card" onclick="openLiveVideoInModal('${escapeAttr(v.vid_id)}')">
      <div class="thumb-wrap">
        <img src="${escapeAttr(v.thumb || `https://img.youtube.com/vi/${v.vid_id}/mqdefault.jpg`)}" alt="${escapeAttr(v.title)}" loading="lazy">
        <div class="thumb-gradient"></div>
        ${badgeHtml}
        <span class="duration-pill ${durClass}">${v.isLiveNow ? '🔴 LIVE' : '⏱ ' + escapeHtml(v.duration || '00:00')}</span>
      </div>
      <div class="card-body">
        <div class="meta-top">
          <span class="channel-badge">📺 ${escapeHtml(v.channel || 'YouTube')}</span>
          ${viewsTxt ? `<span class="genre-badge">${escapeHtml(viewsTxt)}</span>` : `<span class="genre-badge">${escapeHtml((v.genre || 'VIDEO').toUpperCase())}</span>`}
        </div>
        <h3 class="card-title">${escapeHtml(v.title)}</h3>
        <div class="card-footer">
          <span class="detail-hint">${escapeHtml(dateTxt || '▶ Xem trực tiếp trên web')}</span>
          ${saveActionHtml}
        </div>
      </div>
    </div>
  `;
}

// Reusable live uploads fetcher shared by Discord Popout Card & Full In-Site Channel Page!
async function fetchChannelLiveUploads(chName, opts = {}) {
  const { forceRefresh = false, appendNextPage = false, maxResults = 25, channelId = '' } = opts;
  const hasYtApi = Boolean(ytPublicApiKey || hasValidYouTubeToken() || (typeof firebaseConfig !== 'undefined' && firebaseConfig.apiKey));
  if (!chName || !hasYtApi) return { ok: false, error: 'Chưa có YouTube API Key.' };

  let meta = channelDirCache[chName] || {};
  if (channelId && !meta.channelId) {
    meta = {
      ...meta,
      name: chName,
      title: meta.title || chName,
      channelId: String(channelId).trim()
    };
    channelDirCache[chName] = meta;
  }
  if (!meta.channelId || !meta.uploadsPlaylistId || !meta.hydratedAt) {
    const rosterEntry = buildChannelRoster(true).find(c => c.name === chName);
    if (rosterEntry) {
      await hydrateChannelsBatch([rosterEntry]);
      meta = channelDirCache[chName] || {};
    }
  }
  // Resolve uploadsPlaylistId & channel profile directly via channelId for newly discovered channels (e.g. YouTube Long Search)
  if (meta.channelId && (!meta.uploadsPlaylistId || !meta.hydratedAt)) {
    try {
      const cRes = await ytApiFetchPublic('channels', {
        part: 'snippet,contentDetails,statistics,brandingSettings',
        id: meta.channelId
      });
      const item = cRes && cRes.items && cRes.items[0];
      if (item) {
        const sn = item.snippet || {};
        const st = item.statistics || {};
        const bs = item.brandingSettings || {};
        const uploadsId = (item.contentDetails && item.contentDetails.relatedPlaylists && item.contentDetails.relatedPlaylists.uploads)
          || (item.id && item.id.startsWith('UC') ? ('UU' + item.id.slice(2)) : '');
        const avatar = (sn.thumbnails && (sn.thumbnails.medium?.url || sn.thumbnails.default?.url)) || meta.avatar || '';
        const bannerRaw = (bs.image && bs.image.bannerExternalUrl) || '';
        const banner = bannerRaw
          ? (bannerRaw.includes('=') ? bannerRaw : bannerRaw + '=w1060-fcrop64=1,00005a57ffffa5a8-k-c0xffffffff-no-nd-rj')
          : (meta.banner || '');
        meta = {
          ...meta,
          name: chName,
          channelId: item.id,
          title: sn.title || meta.title || chName,
          customUrl: sn.customUrl || meta.customUrl || '',
          description: sn.description || meta.description || '',
          publishedAt: sn.publishedAt || meta.publishedAt || '',
          country: sn.country || meta.country || '',
          avatar,
          banner,
          subCount: st.subscriberCount ? Number(st.subscriberCount) : (meta.subCount || 0),
          viewCount: st.viewCount ? Number(st.viewCount) : (meta.viewCount || 0),
          videoCount: st.videoCount ? Number(st.videoCount) : (meta.videoCount || 0),
          uploadsPlaylistId: uploadsId || meta.uploadsPlaylistId || '',
          hydratedAt: Date.now()
        };
        channelDirCache[chName] = meta;
        if (sn.title && sn.title !== chName) {
          channelDirCache[sn.title] = { ...(channelDirCache[sn.title] || {}), ...meta, name: sn.title };
        }
        persistChannelDirCache();
      }
    } catch (hydErr) {
      console.warn('[ChannelDirectHydrate] warning:', hydErr && hydErr.message);
    }
  }
  if (!meta.uploadsPlaylistId && meta.channelId && meta.channelId.startsWith('UC')) {
    meta = { ...meta, uploadsPlaylistId: 'UU' + meta.channelId.slice(2) };
    channelDirCache[chName] = meta;
  }
  if (!meta.uploadsPlaylistId) {
    return { ok: false, error: `Không lấy được danh sách video trực tiếp của kênh "${chName}".` };
  }

  const existing = liveChannelVideosCache.get(meta.channelId);
  if (!forceRefresh && !appendNextPage && existing && existing.items.length > 0 && (Date.now() - existing.fetchedAt) < 5 * 60 * 1000) {
    return { ok: true, items: existing.items, nextPageToken: existing.nextPageToken };
  }

  const pageToken = appendNextPage && existing ? (existing.nextPageToken || '') : '';
  if (appendNextPage && !pageToken) return { ok: true, items: existing ? existing.items : [], nextPageToken: '' };

  const plParams = {
    part: 'snippet,contentDetails',
    playlistId: meta.uploadsPlaylistId,
    maxResults: String(maxResults)
  };
  if (pageToken) plParams.pageToken = pageToken;

  const plRes = await ytApiFetchPublic('playlistItems', plParams);
  const vidIds = [];
  (plRes.items || []).forEach(it => {
    const vid = it.contentDetails?.videoId || it.snippet?.resourceId?.videoId;
    if (vid && !vidIds.includes(vid)) vidIds.push(vid);
  });

  const fetchedItems = [];
  if (vidIds.length > 0) {
    const vRes = await ytApiFetchPublic('videos', {
      part: 'snippet,contentDetails,statistics,liveStreamingDetails',
      id: vidIds.join(',')
    });
    const byId = {};
    (vRes.items || []).forEach(v => { byId[v.id] = normalizeLiveYouTubeVideo(v, chName); });
    vidIds.forEach(vid => {
      if (byId[vid]) {
        fetchedItems.push(byId[vid]);
        liveVideoObjLookup.set(vid, byId[vid]);
        liveFeedItemsMap.set(vid, byId[vid]);
      }
    });
  }

  const mergedItems = appendNextPage && existing ? existing.items.slice() : [];
  const seenIds = new Set(mergedItems.map(x => x.vid_id));
  const addedItems = [];
  fetchedItems.forEach(it => {
    if (!seenIds.has(it.vid_id)) {
      seenIds.add(it.vid_id);
      mergedItems.push(it);
      addedItems.push(it);
    }
  });

  liveChannelVideosCache.set(meta.channelId, {
    items: mergedItems,
    nextPageToken: plRes.nextPageToken || '',
    fetchedAt: Date.now()
  });

  const liveItem = mergedItems.find(x => x.isLiveNow);
  const newestItem = mergedItems[0];
  channelDirCache[chName] = {
    ...meta,
    isLive: Boolean(liveItem),
    liveVideoId: liveItem ? liveItem.vid_id : '',
    liveTitle: liveItem ? liveItem.title : '',
    liveViewers: liveItem ? liveItem.liveViewers : 0,
    latestVideoId: newestItem ? newestItem.vid_id : (meta.latestVideoId || ''),
    latestTitle: newestItem ? newestItem.title : (meta.latestTitle || ''),
    latestPublishedAt: newestItem ? newestItem.publishedAt : (meta.latestPublishedAt || ''),
    latestScannedAt: Date.now()
  };
  persistChannelDirCache();
  renderChannelRail();
  return { ok: true, items: mergedItems, addedItems, nextPageToken: plRes.nextPageToken || '' };
}

function updateLiveChannelInfiniteSentinel(loading, totalLoaded, hasMore) {
  const sentinel = document.getElementById('liveChannelInfiniteSentinel');
  if (!sentinel) return;
  sentinel.classList.toggle('loading', Boolean(loading));
  if (loading) {
    sentinel.innerHTML = `<span class="live-inf-spinner"></span><span>Đang tự động tải thêm video trực tiếp từ kênh... (đã có ${totalLoaded} video)</span>`;
  } else if (hasMore) {
    sentinel.innerHTML = `<span>↓ Cuộn xuống để tự tải tiếp video của kênh... (đang hiện ${totalLoaded} video)</span>`;
  } else {
    sentinel.innerHTML = `✓ Đã tải toàn bộ ${totalLoaded} video của kênh này.`;
  }
}

function setupLiveChannelInfiniteScroll() {
  if (liveChannelInfiniteObserver) {
    liveChannelInfiniteObserver.disconnect();
    liveChannelInfiniteObserver = null;
  }
  const sentinel = document.getElementById('liveChannelInfiniteSentinel');
  if (!sentinel || !activeLiveChannelName) return;
  if (!['featured', 'live', 'shorts'].includes(activeChannelTab)) return;

  const meta = channelDirCache[activeLiveChannelName] || {};
  const cached = meta.channelId ? liveChannelVideosCache.get(meta.channelId) : null;
  if (!cached || !cached.nextPageToken) return;

  if (typeof IntersectionObserver !== 'undefined') {
    liveChannelInfiniteObserver = new IntersectionObserver((entries) => {
      if (entries.some(e => e.isIntersecting)) {
        loadMoreActiveChannelLiveVideos();
      }
    }, { rootMargin: '550px 0px', threshold: 0.01 });
    liveChannelInfiniteObserver.observe(sentinel);
  }
}

function maybeTriggerChannelInfiniteScroll() {
  if (!activeLiveChannelName || isLoadingMoreChannelLive) return;
  if (!['featured', 'live', 'shorts'].includes(activeChannelTab)) return;
  const sentinel = document.getElementById('liveChannelInfiniteSentinel');
  if (!sentinel) return;
  const meta = channelDirCache[activeLiveChannelName] || {};
  const cached = meta.channelId ? liveChannelVideosCache.get(meta.channelId) : null;
  if (!cached || !cached.nextPageToken) return;
  const rect = sentinel.getBoundingClientRect();
  if (rect.top <= window.innerHeight + 550) {
    loadMoreActiveChannelLiveVideos();
  }
}

async function loadLiveVideosForActiveChannel(forceRefresh = false, appendNextPage = false) {
  if (appendNextPage) {
    return loadMoreActiveChannelLiveVideos();
  }
  const chName = activeLiveChannelName;
  if (!chName) return;
  const sessionId = ++liveChannelSessionCounter;
  liveChannelEmptyStreak = 0;

  const hasYtApi = Boolean(ytPublicApiKey || hasValidYouTubeToken() || (typeof firebaseConfig !== 'undefined' && firebaseConfig.apiKey));
  if (!hasYtApi) {
    renderActiveChannelPanel('', 'Chưa cài Khóa YouTube API Vĩnh Viễn hoặc chưa đăng nhập Google. Hãy vào Đồng Bộ YouTube để dán Khóa API 1 lần hoặc chuyển sang tab "📂 Đã Lưu Trong Kho".');
    return;
  }

  try {
    const meta = channelDirCache[chName] || {};
    const existing = meta.channelId ? liveChannelVideosCache.get(meta.channelId) : null;
    if (!forceRefresh && existing && existing.items.length > 0 && (Date.now() - existing.fetchedAt) < 5 * 60 * 1000) {
      renderActiveChannelPanel();
      return;
    }

    renderActiveChannelPanel(`Đang tải video mới nhất & Live trực tiếp từ "${meta.title || chName}"...`);
    const result = await fetchChannelLiveUploads(chName, { forceRefresh, appendNextPage: false, maxResults: 25 });
    if (sessionId !== liveChannelSessionCounter) return;

    if (!result.ok) {
      renderActiveChannelPanel('', result.error || `Không tải được kênh "${chName}".`);
      return;
    }
    renderActiveChannelPanel();
  } catch (err) {
    if (sessionId !== liveChannelSessionCounter) return;
    renderActiveChannelPanel('', `Không tải được kênh trực tiếp từ YouTube: ${(err && err.message) || 'Lỗi mạng'}`);
  }
}

function reloadActiveChannelLive(forceRefresh = true) {
  if (!activeLiveChannelName) return;
  if (activeChannelTab === 'saved' || activeChannelTab === 'about') activeChannelTab = 'featured';
  loadLiveVideosForActiveChannel(forceRefresh, false);
}

// Seamless zero-flicker infinite scroll append for full in-site YouTube channel!
async function loadMoreActiveChannelLiveVideos() {
  const chName = activeLiveChannelName;
  if (!chName || isLoadingMoreChannelLive) return;
  if (!['featured', 'live', 'shorts'].includes(activeChannelTab)) return;
  const hasYtApi = Boolean(ytPublicApiKey || hasValidYouTubeToken() || (typeof firebaseConfig !== 'undefined' && firebaseConfig.apiKey));
  if (!hasYtApi) return;

  const meta = channelDirCache[chName] || {};
  const existing = meta.channelId ? liveChannelVideosCache.get(meta.channelId) : null;
  if (!existing || !existing.nextPageToken) return;

  const sessionId = liveChannelSessionCounter;
  const tabAtStart = activeChannelTab;
  isLoadingMoreChannelLive = true;
  updateLiveChannelInfiniteSentinel(true, existing.items.length, true);

  try {
    const result = await fetchChannelLiveUploads(chName, { forceRefresh: false, appendNextPage: true, maxResults: 25 });
    if (sessionId !== liveChannelSessionCounter || activeLiveChannelName !== chName || activeChannelTab !== tabAtStart) return;
    if (!result.ok) {
      updateLiveChannelInfiniteSentinel(false, existing.items.length, false);
      return;
    }

    const allItems = result.items || [];
    const added = result.addedItems || [];
    const hasMore = Boolean(result.nextPageToken);
    const savedMatcher = buildSavedVideoMatcher();

    // Update tab counters & filter counters in-place without flashing the screen!
    const liveTabBtn = document.getElementById('chTabLiveBtn');
    if (liveTabBtn) liveTabBtn.innerText = `🎬 Tất Cả Video Live (${allItems.length})`;
    const shortsCount = allItems.filter(v => v.isShort).length;
    const shortsTabBtn = document.getElementById('chTabShortsBtn');
    if (shortsTabBtn) shortsTabBtn.innerText = `⚡ Shorts (${shortsCount})`;
    const shortsSubLabel = document.getElementById('chShortsSubLabel');
    if (shortsSubLabel) shortsSubLabel.innerText = `⚡ Video ngắn (Shorts) của kênh đã tải (${shortsCount})`;
    const featCountEl = document.getElementById('chFeaturedLoadedCount');
    if (featCountEl) featCountEl.innerText = `Đã tải ${allItems.length} video`;
    const allFilterBtn = document.getElementById('chFilterAllBtn');
    if (allFilterBtn) allFilterBtn.innerText = `Tất cả (${allItems.length})`;
    const liveFilterBtn = document.getElementById('chFilterLiveBtn');
    if (liveFilterBtn) liveFilterBtn.innerText = `🔴 Live (${allItems.filter(v => v.isLiveNow).length})`;
    const unsavedFilterBtn = document.getElementById('chFilterUnsavedBtn');
    if (unsavedFilterBtn) unsavedFilterBtn.innerText = `🆕 Chưa lưu (${allItems.filter(v => !savedMatcher.has(v)).length})`;

    const gridEl = document.getElementById('liveChannelMainGrid');
    const canAppendInPlace = gridEl && activeLiveChannelSort === 'newest';

    let appendedMatches = 0;
    if (canAppendInPlace) {
      const matchingNew = applyChannelFiltersAndSort(
        activeChannelTab === 'shorts' ? added.filter(v => v.isShort) : added,
        {
          savedMatcher,
          useQuickFilter: activeChannelTab === 'live',
          useDateFilter: true,
          pinLiveFirst: false
        }
      );
      appendedMatches = matchingNew.length;
      if (matchingNew.length > 0) {
        const emptyMsg = document.getElementById('liveChannelEmptyMsg');
        if (emptyMsg) emptyMsg.remove();
        const cardsHtml = matchingNew.map((v, idx) => renderLiveVideoCardHtml({ ...v, isSavedInTarget: savedMatcher.has(v) }, allItems.length + idx, false)).join('');
        gridEl.insertAdjacentHTML('beforeend', cardsHtml);
      }
      updateLiveChannelInfiniteSentinel(false, allItems.length, hasMore);
    } else {
      // Non-chronological sort ('longest', 'shortest', 'oldest', 'views', 'likes', 'title-asc'): re-render while preserving scroll position!
      const prevY = window.scrollY;
      renderActiveChannelPanel();
      window.scrollTo(0, prevY);
      appendedMatches = added.length;
    }

    if (appendedMatches === 0 && hasMore) {
      liveChannelEmptyStreak++;
    } else {
      liveChannelEmptyStreak = 0;
    }

    // If sentinel is STILL in viewport (e.g., tall screen or Shorts filter had 0 matches in batch), continue smoothly (guarded up to 4 empty pages)!
    if (hasMore && liveChannelEmptyStreak < 4) {
      setTimeout(() => maybeTriggerChannelInfiniteScroll(), 120);
    }
  } catch (err) {
    console.warn('[ChannelInfiniteScroll] Load more warning:', err && err.message);
    updateLiveChannelInfiniteSentinel(false, existing.items.length, false);
  } finally {
    isLoadingMoreChannelLive = false;
  }
}

function setLiveChannelFilter(f) {
  activeLiveChannelFilter = f;
  renderActiveChannelPanel();
}

let liveChannelSearchTimer = null;

function filterLiveChannelVideos(q) {
  activeLiveChannelSearch = q || '';
  if (liveChannelSearchTimer) clearTimeout(liveChannelSearchTimer);
  const runSearch = () => {
    liveChannelSearchTimer = null;
    const activeEl = document.activeElement;
    const keepFocus = activeEl && activeEl.id === 'chLiveSearchInput';
    const caretPos = keepFocus ? activeEl.selectionStart : null;
    renderActiveChannelPanel();
    if (activeChannelTab === 'saved') renderSavedVideosForActiveChannel();
    if (keepFocus) {
      const newInp = document.getElementById('chLiveSearchInput');
      if (newInp) {
        newInp.focus();
        try { if (caretPos !== null) newInp.setSelectionRange(caretPos, caretPos); } catch (e) {}
      }
    }
  };
  if (!activeLiveChannelSearch.trim()) runSearch();
  else liveChannelSearchTimer = setTimeout(runSearch, 140);
}

function openLiveVideoInModal(vidId) {
  const liveObj = liveVideoObjLookup.get(vidId);
  if (liveObj) {
    openVideoModal(liveObj, 1);
    return;
  }
  openVideoById(vidId, 1);
}

function saveLiveVideoToRepo(vidId, event) {
  if (event) event.stopPropagation();
  const liveObj = liveVideoObjLookup.get(vidId);
  if (!liveObj) return;

  const savedMatcher = buildSavedVideoMatcher();
  if (savedMatcher.has(liveObj)) {
    document.querySelectorAll(`.live-save-btn[data-save-vid="${vidId}"]`).forEach(btn => btn.remove());
    showToast('Video này đã có sẵn trong kho rồi!', 'ℹ️');
    return;
  }

  const targetKey = getEffectiveLiveSaveTargetRepo();
  const cur = getRepoData(targetKey);

  // Remove from deleted list if user previously deleted it
  if (deletedItemIdsByRepo[targetKey] && deletedItemIdsByRepo[targetKey].includes(vidId)) {
    deletedItemIdsByRepo[targetKey] = deletedItemIdsByRepo[targetKey].filter(id => id !== vidId);
    saveDeletedItemIdsToStorageAndCloud();
  }

  const toSave = {
    title: liveObj.title,
    duration: liveObj.duration === 'LIVE' ? '00:00' : liveObj.duration,
    seconds: liveObj.seconds || 0,
    vid_id: liveObj.vid_id,
    channel: liveObj.channel,
    link: liveObj.link,
    thumb: liveObj.thumb,
    thumb_high: liveObj.thumb_high,
    genre: liveObj.genre,
    desc: (liveObj.desc || '').slice(0, 400)
  };

  const next = [toSave, ...cur].sort((a, b) => (b.seconds || 0) - (a.seconds || 0));
  saveRepoData(targetKey, next, false);
  const targetMeta = repoMeta[targetKey];
  const willPushYt = Boolean(targetMeta && targetMeta.youtubePlaylistId && window.HyuYtBridge && window.HyuYtBridge.getConfig().autoPushEnabled);
  if (!willPushYt) {
    if (targetMeta && targetMeta.youtubePlaylistId && window.HyuYtBridge) {
      window.HyuYtBridge.markVideoUnsyncedOnYouTube(targetKey, toSave.vid_id);
      refreshYtUnsyncedUi();
    }
    showToast(`➕ Đã lưu "${liveObj.title.slice(0, 48)}..." vào ${targetMeta?.name || targetKey}!`, '✅');
  } else {
    autoPushSavedVideoToYouTube(targetKey, toSave);
  }

  renderChannelRail();
  // Remove the save button cleanly in-place (preserving infinite scroll position!)
  document.querySelectorAll(`.live-save-btn[data-save-vid="${vidId}"]`).forEach(btn => btn.remove());
  if (liveFeedMode) {
    const prevY = window.scrollY;
    renderLiveFeedPanel();
    window.scrollTo(0, prevY);
  } else if (activeLiveChannelName) {
    const meta = channelDirCache[activeLiveChannelName] || {};
    const cached = meta.channelId ? liveChannelVideosCache.get(meta.channelId) : null;
    const updatedMatcher = buildSavedVideoMatcher();
    const unsavedBtn = document.getElementById('chFilterUnsavedBtn');
    if (unsavedBtn && cached) {
      unsavedBtn.innerText = `🆕 Chưa lưu (${cached.items.filter(v => !updatedMatcher.has(v)).length})`;
    }
    const savedTabBtn = document.getElementById('chTabSavedBtn');
    if (savedTabBtn) {
      savedTabBtn.innerText = `📂 Đã Lưu Trong Kho (${getSavedVideosForChannel(activeLiveChannelName, true).length})`;
    }
  }
}

// ================== ALL-CHANNELS LIVE STREAM FEED ==================
async function openAllChannelsLiveFeed() {
  closeChannelRailDrawer();
  activeLiveChannelName = '';
  liveFeedMode = true;
  showOnlyFav = false;
  renderChannelRail();
  renderLiveFeedPanel();
  updateDiscordTopbar();
  window.scrollTo({ top: 0, behavior: 'smooth' });

  if (liveFeedItemsMap.size === 0) {
    await scanVisibleChannelsLive(true, 15);
  }
}

function setLiveFeedFilter(f) {
  liveFeedFilter = f;
  renderLiveFeedPanel();
}

async function scanMoreChannelsIntoLiveFeed() {
  await scanVisibleChannelsLive(true, 25);
}

function renderLiveFeedPanel() {
  const panel = document.getElementById('liveChannelPanelContainer');
  const displayArea = document.getElementById('contentDisplayArea');
  if (!panel || !liveFeedMode) return;

  const savedMatcher = buildSavedVideoMatcher();
  const allItems = Array.from(liveFeedItemsMap.values()).sort((a, b) => {
    if (a.isLiveNow !== b.isLiveNow) return a.isLiveNow ? -1 : 1;
    return Date.parse(b.publishedAt || 0) - Date.parse(a.publishedAt || 0);
  });

  const filtered = allItems.filter(v => {
    if (liveFeedFilter === 'live' && !v.isLiveNow) return false;
    if (liveFeedFilter === 'unsaved' && savedMatcher.has(v)) return false;
    if (liveFeedFilter === 'over1h' && (v.seconds || 0) < 3600) return false;
    return true;
  });

  const liveCount = allItems.filter(v => v.isLiveNow).length;
  const unsavedCount = allItems.filter(v => !savedMatcher.has(v)).length;
  syncLiveChannelBadges(liveCount);

  panel.style.display = 'block';
  panel.innerHTML = `
    <div class="live-ch-panel">
      <div class="live-ch-header">
        <div class="live-ch-identity">
          <div class="live-ch-big-avatar ${liveCount > 0 ? 'is-live' : ''}" style="background:linear-gradient(135deg,#dc2626,#7c3aed);">📡</div>
          <div class="live-ch-title-wrap">
            <h2>
              <span>📡 Live Feed Trực Tiếp Từ Các Kênh Đã Lưu</span>
              ${liveCount > 0 ? `<span class="ch-live-pill" style="font-size:0.72rem; padding:3px 8px;">🔴 ${liveCount} ĐANG LIVE</span>` : ''}
            </h2>
            <div class="live-ch-meta-line">
              <span>Tổng hợp video mới đăng &amp; phát trực tiếp theo thời gian thực từ các kênh bạn lưu</span>
            </div>
          </div>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button type="button" class="btn-action-hero highlight" style="padding:7px 13px; font-size:0.8rem;" onclick="scanMoreChannelsIntoLiveFeed()">🔄 Quét Live (+25 kênh)</button>
          <button type="button" class="btn-action-hero btn-danger-hero" style="padding:7px 12px; font-size:0.8rem;" onclick="exitChannelLiveView()">✕ Đóng Live Feed</button>
        </div>
      </div>

      <div class="live-filter-row">
        <button type="button" class="yt-sort-pill ${liveFeedFilter === 'all' ? 'active' : ''}" onclick="setLiveFeedFilter('all')">Tất cả (${allItems.length})</button>
        <button type="button" class="yt-sort-pill ${liveFeedFilter === 'live' ? 'active' : ''}" onclick="setLiveFeedFilter('live')">🔴 Đang Live (${liveCount})</button>
        <button type="button" class="yt-sort-pill ${liveFeedFilter === 'unsaved' ? 'active' : ''}" onclick="setLiveFeedFilter('unsaved')">🆕 Video Mới Chưa Lưu (${unsavedCount})</button>
        <button type="button" class="yt-sort-pill ${liveFeedFilter === 'over1h' ? 'active' : ''}" onclick="setLiveFeedFilter('over1h')">⏳ Trên 1 Giờ</button>
        <div style="margin-left:auto; display:flex; align-items:center; gap:6px; font-size:0.76rem; color:var(--text-muted);">
          <span>Lưu nhanh vào:</span>
          <select id="liveSaveTargetRepoSelect" onchange="changeLiveSaveTargetRepo(this.value)" style="background:var(--bg-elevated); border:1px solid var(--border-subtle); color:var(--ink-primary); border-radius:7px; padding:4px 8px; font-size:0.76rem;">
            ${buildTargetRepoSelectOptionsHtml()}
          </select>
        </div>
      </div>

      ${isScanningChannelsLive
        ? `<div style="padding:20px; text-align:center; color:var(--primary); font-weight:700;">⏳ Đang quét trực tiếp video mới &amp; livestream từ YouTube...</div>`
        : (filtered.length === 0
            ? `<div style="padding:28px; text-align:center; color:var(--text-muted); font-size:0.86rem;">Chưa có video nào khớp bộ lọc. Bấm <strong>🔄 Quét Live</strong> hoặc bấm trực tiếp vào bất kỳ kênh nào ở cột bên phải!</div>`
            : `<div class="live-video-grid">${filtered.map((v, idx) => renderLiveVideoCardHtml({ ...v, isSavedInTarget: savedMatcher.has(v) }, idx + 1, false)).join('')}</div>`
          )
      }
    </div>
  `;

  if (displayArea) displayArea.style.display = 'none';
  setRepoChromeHiddenForLive(true);
  if (window.HyuFX) window.HyuFX.observeNewCards(panel);
}

function initChannelRailLiveEngine() {
  channelRailCollapsed = true;
  document.body.classList.add('channel-rail-collapsed');
  const rail = document.getElementById('channelRail');
  if (rail) {
    rail.classList.remove('drawer-open');
    rail.classList.remove('mobile-open');
    rail.classList.remove('open');
  }
  const railBtn = document.getElementById('btnTopbarMemberRail');
  if (railBtn) railBtn.classList.remove('active');
  updateChannelRailLiveFooter(liveAutoRefreshEnabled ? '🟢 Sẵn sàng Live YouTube' : '⏸️ Tự quét Live: TẮT');
  renderChannelRail();
  scheduleChannelRailHydration(false);

  // Seamless infinite scroll for the Right Discord Channel List!
  const railScroll = document.getElementById('channelRailList');
  if (railScroll && !railScroll.dataset.infBound) {
    railScroll.dataset.infBound = '1';
    railScroll.addEventListener('scroll', () => {
      if (railScroll.scrollTop + railScroll.clientHeight >= railScroll.scrollHeight - 180) {
        const total = buildChannelRoster().length;
        if (channelRailRenderLimit < total) {
          const prevTop = railScroll.scrollTop;
          channelRailRenderLimit += 120;
          renderChannelRail();
          railScroll.scrollTop = prevTop;
        }
      }
    }, { passive: true });
  }

  // Passive window scroll fallback for Full In-Site Channel Infinite Scroll!
  window.addEventListener('scroll', () => {
    maybeTriggerChannelInfiniteScroll();
  }, { passive: true });

  if (liveAutoRefreshTimer) clearInterval(liveAutoRefreshTimer);
  liveAutoRefreshTimer = setInterval(() => {
    if (liveAutoRefreshEnabled && document.visibilityState === 'visible' && !isYouTubeBackgroundQuotaPaused() && (ytPublicApiKey || hasValidYouTubeToken())) {
      scanVisibleChannelsLive(false, 12);
    }
  }, 5 * 60 * 1000);
}

// ================== AI STORY SCANNER, VERIFICATION & AGGREGATED STORY HUB ==================
let storyHubSearch = '';
let storyHubFilter = 'all'; // 'all' | 'verified' | 'multi' | 'ai' | 'links'
let storyHubRepoFilter = 'all';
let storyHubSort = 'videos-desc'; // 'videos-desc' | 'time-desc' | 'recent' | 'name-asc'
const expandedStoryHubKeys = new Set();

const AI_LOGS_STORAGE_KEY = 'hyu_ai_scanner_logs_v1';
const savedBatchLimitRaw = parseInt(localStorage.getItem('hyu_ai_batch_limit_v1') || '25', 10);
const savedPackSizeRaw = parseInt(localStorage.getItem('hyu_ai_pack_size_v1') || '8', 10);
let savedAiLogsInit = [];
try {
  const parsedLogs = JSON.parse(localStorage.getItem(AI_LOGS_STORAGE_KEY) || '[]');
  if (Array.isArray(parsedLogs)) savedAiLogsInit = parsedLogs.slice(0, 500);
} catch (e) {}

const aiBatchState = {
  running: false,
  paused: false,
  stopRequested: false,
  stoppedByQuota: false,
  quotaStopMessage: '',
  targetRepo: 'all',
  mode: 'smart', // 'smart' | 'text' | 'video'
  limit: Number.isFinite(savedBatchLimitRaw) && savedBatchLimitRaw >= 0 ? savedBatchLimitRaw : 25,
  packSize: [1, 5, 8].includes(savedPackSizeRaw) ? savedPackSizeRaw : 8,
  skipScanned: true,
  logFilter: 'all', // 'all' | 'ok' | 'err' | 'skip'
  total: 0,
  done: 0,
  verifiedCount: 0,
  rejectedCount: 0,
  errorCount: 0,
  currentLabel: '',
  logs: savedAiLogsInit
};

const aiCloudSyncState = {
  hydrated: false,
  cloudCount: 0,
  pendingIds: new Set(),
  syncing: false,
  lastError: ''
};

function persistAiScannerLogs() {
  try {
    localStorage.setItem(AI_LOGS_STORAGE_KEY, JSON.stringify(aiBatchState.logs.slice(0, 500)));
  } catch (e) {}
}

function persistAiStoryResultToCloud(vidId, payload) {
  if (!vidId) return Promise.resolve(false);
  if (!isCloudActive || !cloudDb) {
    if (payload) aiCloudSyncState.pendingIds.add(vidId);
    return Promise.resolve(false);
  }
  try {
    const ref = cloudDb.ref('aiStoryCache/' + vidId);
    if (!payload) {
      aiCloudSyncState.pendingIds.delete(vidId);
      return ref.remove().then(() => true).catch(err => {
        aiCloudSyncState.lastError = (err && (err.code || err.message)) || 'Lỗi xóa Cloud';
        return false;
      });
    }
    const clean = (window.HyuAiScanner && typeof window.HyuAiScanner.sanitizeCacheEntry === 'function')
      ? window.HyuAiScanner.sanitizeCacheEntry(payload, vidId)
      : JSON.parse(JSON.stringify(payload));
    aiCloudSyncState.pendingIds.add(vidId);
    return ref.set(clean).then(() => {
      aiCloudSyncState.pendingIds.delete(vidId);
      aiCloudSyncState.lastError = '';
      return true;
    }).catch(err => {
      aiCloudSyncState.lastError = (err && (err.code || err.message)) || 'Lỗi ghi Cloud';
      console.warn('Firebase aiStoryCache write error for', vidId, err && err.message);
      return false;
    });
  } catch (e) {
    aiCloudSyncState.pendingIds.add(vidId);
    aiCloudSyncState.lastError = String(e && e.message || e);
    return Promise.resolve(false);
  }
}

async function syncLocalAiCacheToCloud(specificIds = null, silent = false) {
  if (!window.HyuAiScanner) return { pushed: 0, failed: 0 };
  if (!isCloudActive || !cloudDb) {
    if (!silent) showToast('⚠️ Cloud đang ngoại tuyến — dữ liệu vẫn an toàn trong IndexedDB máy bạn!', '💾');
    return { pushed: 0, failed: 0 };
  }
  if (aiCloudSyncState.syncing) return { pushed: 0, failed: 0 };

  const allLocal = window.HyuAiScanner.getAllAiResults();
  const targetIds = Array.isArray(specificIds) && specificIds.length > 0
    ? specificIds.filter(id => Boolean(id && allLocal[id]))
    : (aiCloudSyncState.pendingIds.size > 0
        ? Array.from(aiCloudSyncState.pendingIds).filter(id => Boolean(allLocal[id]))
        : Object.keys(allLocal));

  if (targetIds.length === 0) {
    if (!silent) showToast('✅ Toàn bộ kết quả AI đã được đồng bộ đầy đủ lên Cloud!', '☁️');
    return { pushed: 0, failed: 0 };
  }

  aiCloudSyncState.syncing = true;
  refreshOpenAiScannerModalSafely();
  let pushed = 0;
  let failed = 0;
  const CHUNK = 80;
  try {
    for (let i = 0; i < targetIds.length; i += CHUNK) {
      const slice = targetIds.slice(i, i + CHUNK);
      const patch = {};
      slice.forEach(id => {
        const clean = window.HyuAiScanner.sanitizeCacheEntry
          ? window.HyuAiScanner.sanitizeCacheEntry(allLocal[id], id)
          : JSON.parse(JSON.stringify(allLocal[id]));
        if (clean) patch[id] = clean;
      });
      if (Object.keys(patch).length === 0) continue;
      try {
        await cloudDb.ref('aiStoryCache').update(patch);
        slice.forEach(id => aiCloudSyncState.pendingIds.delete(id));
        pushed += Object.keys(patch).length;
        aiCloudSyncState.lastError = '';
      } catch (err) {
        failed += Object.keys(patch).length;
        slice.forEach(id => aiCloudSyncState.pendingIds.add(id));
        aiCloudSyncState.lastError = (err && (err.code || err.message)) || 'Lỗi đồng bộ batch Cloud';
        console.warn('Batch aiStoryCache Cloud sync error:', err && err.message);
        break;
      }
    }
  } finally {
    aiCloudSyncState.syncing = false;
    refreshOpenAiScannerModalSafely();
  }

  if (!silent) {
    if (failed === 0) {
      showToast(`☁️ Đã sao lưu đồng bộ ${pushed} kết quả AI lên Cloud thành công!`, '☁️');
    } else {
      showToast(`⚠️ Đẩy được ${pushed} video lên Cloud (${failed} lỗi: ${aiCloudSyncState.lastError}) — dữ liệu vẫn an toàn ở IndexedDB!`, '⚠️');
    }
  }
  return { pushed, failed };
}

function refreshOpenAiScannerModalSafely() {
  const ov = document.getElementById('aiScannerModalOverlay');
  if (!ov || !ov.classList.contains('active') || aiBatchState.running) return;
  const activeEl = document.activeElement;
  const isTypingKey = activeEl && activeEl.id === 'aiGeminiKeyInput';
  const typedKeyVal = isTypingKey ? activeEl.value : null;
  const selStart = isTypingKey ? activeEl.selectionStart : null;
  const selEnd = isTypingKey ? activeEl.selectionEnd : null;

  renderAiScannerModal();

  if (isTypingKey && typedKeyVal !== null) {
    const newInp = document.getElementById('aiGeminiKeyInput');
    if (newInp) {
      newInp.value = typedKeyVal;
      newInp.focus();
      try { if (selStart !== null && selEnd !== null) newInp.setSelectionRange(selStart, selEnd); } catch (e) {}
    }
  }
}

function refreshAllAiScanDependentUi(rerenderVideoGrid = false) {
  if (typeof updateStoryHubBadge === 'function') updateStoryHubBadge();
  if (typeof refreshCurrentRepoAiScanChips === 'function') refreshCurrentRepoAiScanChips();
  if (currentRepo === 'story_hub' && typeof renderStoryHubPage === 'function') {
    const hasGrid = Boolean(document.getElementById('storyHubResultsArea'));
    renderStoryHubPage(hasGrid);
  } else if (rerenderVideoGrid && currentRepo && repoMeta[currentRepo] && repoMeta[currentRepo].type === 'video' && typeof renderCurrentRepo === 'function') {
    renderCurrentRepo();
  }
  refreshOpenAiScannerModalSafely();
}

function getAllVideoEntriesForStoryHub() {
  const entries = [];
  for (const k of getContentRepoKeys()) {
    const meta = repoMeta[k];
    if (!meta || meta.type !== 'video') continue;
    const list = getRepoData(k);
    for (let i = 0; i < list.length; i++) {
      entries.push({ video: list[i], repoKey: k, repoName: meta.name });
    }
  }
  return entries;
}

function formatTotalDurationShort(sec) {
  const s = Math.max(0, Number(sec) || 0);
  if (s >= 3600) {
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    return m > 0 ? `${h}h${m}p` : `${h}h`;
  }
  const m = Math.max(1, Math.round(s / 60));
  return `${m}p`;
}

let storySubNavCollapsed = localStorage.getItem('hyu_story_subnav_collapsed') === 'true';

function getPerRepoStoryCounts(fullCatalog) {
  const counts = {};
  if (!Array.isArray(fullCatalog)) return counts;
  for (let i = 0; i < fullCatalog.length; i++) {
    const rks = fullCatalog[i].repoKeys || [];
    for (let j = 0; j < rks.length; j++) {
      counts[rks[j]] = (counts[rks[j]] || 0) + 1;
    }
  }
  return counts;
}

function toggleStorySubNavCollapsed() {
  storySubNavCollapsed = !storySubNavCollapsed;
  try { localStorage.setItem('hyu_story_subnav_collapsed', String(storySubNavCollapsed)); } catch (e) {}
  const listEl = document.getElementById('storyHubSubNavList');
  const btnEl = document.getElementById('btnToggleStorySubList');
  if (listEl) listEl.classList.toggle('collapsed', storySubNavCollapsed);
  if (btnEl) {
    btnEl.textContent = storySubNavCollapsed ? '▸' : '▾';
    btnEl.setAttribute('aria-expanded', String(!storySubNavCollapsed));
  }
}

function syncStoryHubSidebarActive() {
  const mainNav = document.getElementById('nav-story_hub');
  document.querySelectorAll('.story-subnav-item').forEach(el => el.classList.remove('active'));
  if (currentRepo !== 'story_hub' || showOnlyFav) {
    if (mainNav) mainNav.classList.remove('active');
    return;
  }
  const hasScoped = Boolean(storyHubRepoFilter && storyHubRepoFilter !== 'all' && repoMeta[storyHubRepoFilter]);
  if (mainNav) mainNav.classList.toggle('active', !hasScoped);
  if (hasScoped) {
    const subEl = document.getElementById('nav-story-sub-' + storyHubRepoFilter);
    if (subEl) subEl.classList.add('active');
  }
}

function renderStoryHubSidebarSubNav(cachedFullCatalog = null) {
  const listEl = document.getElementById('storyHubSubNavList');
  if (!listEl) return;
  const btnEl = document.getElementById('btnToggleStorySubList');
  listEl.classList.toggle('collapsed', storySubNavCollapsed);
  if (btnEl) {
    btnEl.textContent = storySubNavCollapsed ? '▸' : '▾';
    btnEl.setAttribute('aria-expanded', String(!storySubNavCollapsed));
  }

  const videoRepoKeys = getContentRepoKeys().filter(k => repoMeta[k] && repoMeta[k].type === 'video');
  const fullCatalog = cachedFullCatalog || (window.HyuAiScanner
    ? window.HyuAiScanner.buildAggregatedStoryCatalog(getAllVideoEntriesForStoryHub(), ytVideoDetailCache)
    : []);
  const counts = getPerRepoStoryCounts(fullCatalog);

  listEl.innerHTML = videoRepoKeys.map(k => {
    const m = repoMeta[k];
    const cnt = counts[k] || 0;
    const isActive = (!showOnlyFav && currentRepo === 'story_hub' && storyHubRepoFilter === k);
    return `
      <div class="story-subnav-item ${isActive ? 'active' : ''}" id="nav-story-sub-${escapeAttr(k)}" role="button" tabindex="0" data-story-repo="${escapeAttr(k)}" onclick="openStoryHubForRepo('${escapeAttr(k)}')" title="Mở Kho Truyện riêng của ${escapeAttr(m.name)} (${cnt} bộ truyện)">
        <div class="story-subnav-left">
          <span class="story-subnav-icon">${escapeHtml(m.icon || '📂')}</span>
          <span class="story-subnav-name">${escapeHtml(m.name)}</span>
        </div>
        <span class="story-subnav-badge ${cnt > 0 ? 'has-stories' : ''}" id="badge-story-sub-${escapeAttr(k)}">${cnt}</span>
      </div>
    `;
  }).join('');
  syncStoryHubSidebarActive();
}

function openStoryHubForRepo(repoKey = 'all') {
  const validScoped = Boolean(repoKey && repoKey !== 'all' && repoMeta[repoKey] && repoMeta[repoKey].type === 'video');
  storyHubRepoFilter = validScoped ? repoKey : 'all';
  if (activeLiveChannelName || liveFeedMode) {
    resetChannelLiveViewState();
  }
  if (currentRepo !== 'story_hub' || showOnlyFav) {
    switchRepo('story_hub');
    return;
  }
  renderStoryHubPage(false);
  syncStoryHubSidebarActive();
  closeMobileSidebar();
  if (typeof closeChannelRailDrawer === 'function') closeChannelRailDrawer();
  updateDiscordTopbar();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function updateStoryHubBadge() {
  if (!window.HyuAiScanner) return;
  const catalog = window.HyuAiScanner.buildAggregatedStoryCatalog(getAllVideoEntriesForStoryHub(), ytVideoDetailCache);
  const count = catalog.length;
  const navBadge = document.getElementById('badge-story_hub');
  if (navBadge) navBadge.innerText = String(count);
  const guildBadge = document.getElementById('guildStoriesBadge');
  if (guildBadge) {
    guildBadge.innerText = count > 99 ? '99+' : String(count);
    guildBadge.style.display = count > 0 ? 'flex' : 'none';
  }
  renderStoryHubSidebarSubNav(catalog);
  const aiSub = document.getElementById('aiSidebarSub');
  const aiBadge = document.getElementById('aiSidebarBadge');
  const configured = window.HyuAiScanner.isConfigured();
  if (aiSub) {
    aiSub.innerText = aiBatchState.running
      ? `Đang quét ${aiBatchState.done}/${aiBatchState.total}...`
      : (configured ? 'Gemini sẵn sàng' : 'Nhập Gemini Key miễn phí');
  }
  if (aiBadge) {
    aiBadge.innerText = aiBatchState.running ? 'RUN' : (configured ? 'ON' : 'KEY');
  }
}

function openStoryHubVideo(vidId, repoKey) {
  if (!vidId) return;
  let videoObj = null;
  let rank = 1;
  if (repoKey && repoMeta[repoKey]) {
    const list = getRepoData(repoKey);
    const idx = list.findIndex(v => v.vid_id === vidId);
    if (idx >= 0) {
      videoObj = { ...list[idx], _repoKey: repoKey };
      rank = idx + 1;
    }
  }
  if (!videoObj) {
    for (const k of getContentRepoKeys()) {
      const m = repoMeta[k];
      if (!m || m.type !== 'video') continue;
      const list = getRepoData(k);
      const idx = list.findIndex(v => v.vid_id === vidId);
      if (idx >= 0) {
        videoObj = { ...list[idx], _repoKey: k };
        rank = idx + 1;
        break;
      }
    }
  }
  if (videoObj) {
    openVideoModal(videoObj, rank);
  }
}

function runQuickStoryHubAggregation(targetScope = 'all') {
  if (!window.HyuAiScanner) return;
  const allEntries = getAllVideoEntriesForStoryHub();
  const isScoped = Boolean(targetScope && targetScope !== 'all' && repoMeta[targetScope] && repoMeta[targetScope].type === 'video');
  const entries = isScoped ? allEntries.filter(e => e.repoKey === targetScope) : allEntries;
  const res = window.HyuAiScanner.runQuickStoryAggregation(entries, ytVideoDetailCache);
  updateStoryHubBadge();
  if (currentRepo === 'story_hub') {
    renderStoryHubPage(false);
  } else if (currentView === 'grouped') {
    renderCurrentRepo();
  }
  const scopeTxt = isScoped ? ` trong "${repoMeta[targetScope].name}"` : '';
  showToast(`⚡ Tổng hợp nhanh${scopeTxt}: gom được ${res.totalStories} bộ truyện (${res.indexed} video mới gắn tên sạch)!`, '📚');
}

function setStoryHubFilter(mode) {
  storyHubFilter = mode || 'all';
  renderStoryHubPage(true);
}

let storyHubSearchTimer = null;

function handleStoryHubSearch(val, immediate = false) {
  storyHubSearch = val || '';
  const topInp = document.getElementById('dcTopbarSearchInput');
  if (topInp && topInp.value !== storyHubSearch) topInp.value = storyHubSearch;
  if (storyHubSearchTimer) {
    clearTimeout(storyHubSearchTimer);
    storyHubSearchTimer = null;
  }
  if (immediate || !storyHubSearch.trim()) {
    renderStoryHubPage(true);
    return;
  }
  storyHubSearchTimer = setTimeout(() => {
    storyHubSearchTimer = null;
    if (currentRepo === 'story_hub') renderStoryHubPage(true);
  }, 140);
}

function handleStoryHubRepoFilter(val) {
  openStoryHubForRepo(val || 'all');
}

function handleStoryHubSort(val) {
  storyHubSort = val || 'videos-desc';
  renderStoryHubPage(true);
}

function toggleExpandStoryGroup(groupKey) {
  if (expandedStoryHubKeys.has(groupKey)) expandedStoryHubKeys.delete(groupKey);
  else expandedStoryHubKeys.add(groupKey);
  // In-place single-card re-render (0.3ms instead of rebuilding the entire Story Hub!)
  const card = document.querySelector(`#storyHubResultsArea .story-group-card[data-story-key="${CSS.escape ? CSS.escape(groupKey) : groupKey.replace(/"/g, '\\"')}"]`);
  if (card && window.__lastStoryHubFilteredMap && window.__lastStoryHubFilteredMap.has(groupKey)) {
    const grp = window.__lastStoryHubFilteredMap.get(groupKey);
    const tpl = document.createElement('template');
    tpl.innerHTML = buildSingleStoryHubCardHtml(grp).trim();
    if (tpl.content.firstElementChild) {
      const parentEl = card.parentElement;
      card.replaceWith(tpl.content.firstElementChild);
      if (parentEl && window.HyuFX && typeof window.HyuFX.observeNewCards === 'function') {
        window.HyuFX.observeNewCards(parentEl);
      }
      return;
    }
  }
  renderStoryHubPage(true);
}

function buildSingleStoryHubCardHtml(grp) {
  const isExpanded = expandedStoryHubKeys.has(grp.key);
  const visibleVideos = isExpanded ? grp.videos : grp.videos.slice(0, 3);
  const remainCount = grp.videos.length - visibleVideos.length;

  const badges = [];
  badges.push(`<span class="ai-verified-pill ${grp.videos.length >= 2 ? 'is-ai-video' : 'is-quick'}">🎬 ${grp.videos.length} video • ${formatTotalDurationShort(grp.totalSeconds)}</span>`);
  if (grp.aniListVerified) badges.push(`<span class="ai-verified-pill">✓ AniList</span>`);
  else if (grp.hasManual) badges.push(`<span class="ai-verified-pill is-manual">📌 Ghim tay</span>`);
  else if (grp.hasAiVideo) badges.push(`<span class="ai-verified-pill is-ai-video">🎬 AI Xem Video</span>`);
  else if (grp.hasAi) badges.push(`<span class="ai-verified-pill">🤖 AI Xác Thực</span>`);
  else if (grp.verified) badges.push(`<span class="ai-verified-pill">✓ Từ Mô Tả</span>`);
  else badges.push(`<span class="ai-verified-pill is-quick">⚡ Tổng hợp nhanh</span>`);

  const repoPills = grp.repoKeys.map(rk => `<span class="story-group-repo-pill">${escapeHtml((repoMeta[rk] && repoMeta[rk].name) || rk)}</span>`).join('');

  const linkPills = [];
  if (safeHttpUrl(grp.aniListUrl, '')) {
    linkPills.push(`<a href="${escapeAttr(safeHttpUrl(grp.aniListUrl, '#'))}" target="_blank" rel="noopener noreferrer" class="modal-story-link-pill is-anilist">📘 AniList ↗</a>`);
  }
  (grp.directLinks || []).filter(dl => safeHttpUrl(dl && dl.url, '') !== '').slice(0, 2).forEach(dl => {
    linkPills.push(`<a href="${escapeAttr(safeHttpUrl(dl.url, '#'))}" target="_blank" rel="noopener noreferrer" class="modal-story-link-pill is-direct">🔗 ${escapeHtml(dl.domain)} ↗</a>`);
  });
  (grp.searchLinks || []).filter(sl => safeHttpUrl(sl && sl.url, '') !== '').slice(0, 2).forEach(sl => {
    linkPills.push(`<a href="${escapeAttr(safeHttpUrl(sl.url, '#'))}" target="_blank" rel="noopener noreferrer" class="modal-story-link-pill">${sl.icon} ${escapeHtml(sl.label)} ↗</a>`);
  });

  const coverPlaceholderHtml = `<div class="story-group-cover is-placeholder" aria-hidden="true" style="display:flex; align-items:center; justify-content:center; font-size:1.55rem; color:var(--accent-primary); background:var(--accent-soft);">📖</div>`;
  const coverHtml = grp.coverUrl
    ? `<img class="story-group-cover" src="${escapeAttr(grp.coverUrl)}" alt="${escapeAttr(grp.title)}" loading="lazy" decoding="async" onerror="this.outerHTML='<div class=&quot;story-group-cover is-placeholder&quot; aria-hidden=&quot;true&quot; style=&quot;display:flex;align-items:center;justify-content:center;font-size:1.55rem;color:var(--accent-primary);background:var(--accent-soft);&quot;>📖</div>'">`
    : coverPlaceholderHtml;

  return `
    <article class="story-group-card ${grp.videos.length >= 2 ? 'is-multi' : ''}" data-story-key="${escapeAttr(grp.key)}">
      <div class="story-group-top">
        ${coverHtml}
        <div class="story-group-info">
          <div class="story-group-title-row" style="display:flex; align-items:flex-start; justify-content:space-between; gap:8px;">
            <div class="story-group-title">${escapeHtml(grp.title)}</div>
            <span class="card-go-icon" aria-hidden="true"><svg width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M5 12h14m-6-6l6 6-6 6"/></svg></span>
          </div>
          ${grp.altNames && grp.altNames.length > 0 ? `<div class="story-group-alt" title="${escapeAttr(grp.altNames.join(' • '))}">Tên khác: ${escapeHtml(grp.altNames.slice(0, 3).join(' • '))}</div>` : ''}
          ${grp.statusLabel ? `<div style="font-size:0.72rem; color:var(--accent-emerald); font-weight:600;">● ${escapeHtml(grp.statusLabel)}${grp.chapters ? ` • ${grp.chapters} chap` : ''}</div>` : ''}
          <div class="story-group-badges">${badges.join('')}</div>
          <div class="story-group-badges">${repoPills}</div>
        </div>
      </div>

      ${grp.evidence ? `<div class="ai-evidence-line">💡 ${escapeHtml(grp.evidence)}</div>` : ''}

      ${linkPills.length > 0 ? `<div class="modal-story-links-row">${linkPills.join('')}</div>` : ''}

      <div class="story-group-videos-box">
        ${visibleVideos.map(v => `
          <button type="button" class="story-group-video-row" onclick="openStoryHubVideo('${escapeAttr(v.vid_id)}', '${escapeAttr(v._repoKey || '')}')">
            <img class="story-group-video-thumb" src="${escapeAttr(v.thumb || '')}" alt="" loading="lazy" decoding="async">
            <div class="story-group-video-meta">
              <div class="story-group-video-title">${escapeHtml(v.title || '')}</div>
              <div class="story-group-video-sub">
                <span>⏱ ${escapeHtml(v.duration || '00:00')}</span>
                <span>•</span>
                <span>📺 ${escapeHtml(v.channel || 'Kênh mới')}</span>
                <span>•</span>
                <span>${escapeHtml(v._repoName || v._repoKey || '')}</span>
              </div>
            </div>
          </button>
        `).join('')}
        ${remainCount > 0 ? `
          <button type="button" class="modal-story-mini-btn" style="width:100%; justify-content:center;" onclick="toggleExpandStoryGroup('${escapeAttr(grp.key)}')">
            ▼ Xem thêm ${remainCount} video cùng bộ truyện này
          </button>
        ` : (isExpanded && grp.videos.length > 3 ? `
          <button type="button" class="modal-story-mini-btn" style="width:100%; justify-content:center;" onclick="toggleExpandStoryGroup('${escapeAttr(grp.key)}')">
            ▲ Thu gọn danh sách video
          </button>
        ` : '')}
      </div>
    </article>
  `;
}

function mountStoryHubProgressiveGrid(resultsArea, filteredGroups) {
  if (!resultsArea) return;
  if (window.__storyHubRenderObserver) {
    window.__storyHubRenderObserver.disconnect();
    window.__storyHubRenderObserver = null;
  }

  window.__lastStoryHubFilteredMap = new Map();
  for (let i = 0; i < filteredGroups.length; i++) {
    window.__lastStoryHubFilteredMap.set(filteredGroups[i].key, filteredGroups[i]);
  }

  if (filteredGroups.length === 0) {
    resultsArea.innerHTML = `
      <div style="text-align:center; padding:54px 20px; background:var(--dc-bg-card); border:1px solid var(--dc-border); border-radius:10px; color:var(--dc-text-muted);">
        <h3 style="color:var(--ink-primary); font-size:1.15rem; margin:0 0 8px;">📖 Chưa có bộ truyện nào khớp bộ lọc!</h3>
        <p style="font-size:0.86rem; max-width:520px; margin:0 auto 16px; line-height:1.5;">
          Bấm <strong>⚡ Tổng Hợp Nhanh</strong> để gom tức thì toàn bộ video có tên truyện rõ ràng, hoặc bấm <strong>🤖 AI Quét &amp; Xác Thực</strong> để Gemini đọc bình luận &amp; xem trực tiếp video và chỉ giữ lại tên truyện thật!
        </p>
        <div style="display:flex; gap:10px; justify-content:center; flex-wrap:wrap;">
          <button type="button" class="btn-action-hero" onclick="runQuickStoryHubAggregation()">⚡ Tổng Hợp Nhanh (0ms)</button>
          <button type="button" class="btn-action-hero highlight" onclick="openAiScannerModal()">🤖 Mở AI Quét &amp; Xác Thực</button>
        </div>
      </div>
    `;
    return;
  }

  resultsArea.innerHTML = '<div class="story-hub-grid" id="storyHubGrid"></div>';
  const grid = document.getElementById('storyHubGrid');
  const BATCH = 24;
  let offset = 0;

  const sentinel = document.createElement('div');
  sentinel.id = 'storyHubInfiniteSentinel';
  sentinel.className = 'live-infinite-sentinel';

  const appendBatch = () => {
    if (offset >= filteredGroups.length) {
      sentinel.remove();
      if (window.__storyHubRenderObserver) {
        window.__storyHubRenderObserver.disconnect();
        window.__storyHubRenderObserver = null;
      }
      return;
    }
    const end = Math.min(filteredGroups.length, offset + BATCH);
    const chunkHtml = [];
    for (let i = offset; i < end; i++) {
      chunkHtml.push(buildSingleStoryHubCardHtml(filteredGroups[i]));
    }
    grid.insertAdjacentHTML('beforeend', chunkHtml.join(''));
    if (window.HyuFX && typeof window.HyuFX.observeNewCards === 'function') {
      window.HyuFX.observeNewCards(grid);
    }
    offset = end;
    if (offset < filteredGroups.length) {
      sentinel.innerHTML = `⏳ Cuộn xuống để tải tiếp (${offset} / ${filteredGroups.length} bộ truyện)...`;
    } else {
      sentinel.remove();
      if (window.__storyHubRenderObserver) {
        window.__storyHubRenderObserver.disconnect();
        window.__storyHubRenderObserver = null;
      }
    }
  };

  appendBatch();
  if (offset < filteredGroups.length) {
    resultsArea.appendChild(sentinel);
    if (typeof IntersectionObserver !== 'undefined') {
      window.__storyHubRenderObserver = new IntersectionObserver((entries) => {
        if (entries.some(e => e.isIntersecting)) appendBatch();
      }, { rootMargin: '480px 0px' });
      window.__storyHubRenderObserver.observe(sentinel);
    }
  }
}

function renderStoryHubPage(partialUpdate = false) {
  const displayArea = document.getElementById('contentDisplayArea');
  if (!displayArea || !window.HyuAiScanner) return;

  // Validate active repo vault (fallback to 'all' if repo was deleted)
  if (storyHubRepoFilter !== 'all' && (!repoMeta[storyHubRepoFilter] || repoMeta[storyHubRepoFilter].type !== 'video')) {
    storyHubRepoFilter = 'all';
  }
  const isScoped = storyHubRepoFilter !== 'all';
  const scopedMeta = isScoped ? repoMeta[storyHubRepoFilter] : null;

  const allEntries = getAllVideoEntriesForStoryHub();
  const fullCatalog = window.HyuAiScanner.buildAggregatedStoryCatalog(allEntries, ytVideoDetailCache);
  const perRepoCounts = getPerRepoStoryCounts(fullCatalog);

  // STRICT PER-REPO SCOPING: when viewing a specific repo's Story Vault, build catalog STRICTLY from that repo's videos!
  const activeEntries = isScoped
    ? allEntries.filter(e => e.repoKey === storyHubRepoFilter)
    : allEntries;
  const activeCatalog = isScoped
    ? window.HyuAiScanner.buildAggregatedStoryCatalog(activeEntries, ytVideoDetailCache)
    : fullCatalog;
  if (isScoped) {
    perRepoCounts[storyHubRepoFilter] = activeCatalog.length;
  }

  // Filter catalog (pre-indexed accent-free search string cached lazily on each group!)
  const q = storyHubSearch.trim().toLowerCase();
  const qNorm = q ? stripViAccents(q) : '';
  const filtered = activeCatalog.filter(grp => {
    if (storyHubFilter === 'verified' && !grp.verified) return false;
    if (storyHubFilter === 'multi' && grp.videos.length < 2) return false;
    if (storyHubFilter === 'ai' && !grp.hasAi) return false;
    if (storyHubFilter === 'links' && !(grp.directLinks.length > 0 || grp.aniListUrl)) return false;
    if (q) {
      if (!grp._searchHay) {
        grp._searchHay = [
          grp.title,
          ...(grp.altNames || []),
          ...grp.videos.map(v => `${v.title} ${v.channel || ''}`)
        ].join(' ').toLowerCase();
        grp._searchNorm = stripViAccents(grp._searchHay);
      }
      if (!grp._searchHay.includes(q) && !grp._searchNorm.includes(qNorm)) return false;
    }
    return true;
  });

  // Sort
  if (storyHubSort === 'time-desc') {
    filtered.sort((a, b) => b.totalSeconds - a.totalSeconds);
  } else if (storyHubSort === 'recent') {
    filtered.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  } else if (storyHubSort === 'name-asc') {
    filtered.sort((a, b) => a.title.localeCompare(b.title, 'vi'));
  } else {
    filtered.sort((a, b) => {
      if (b.videos.length !== a.videos.length) return b.videos.length - a.videos.length;
      if (b.verified !== a.verified) return b.verified ? 1 : -1;
      return b.totalSeconds - a.totalSeconds;
    });
  }

  let verifiedTotal = 0, multiTotal = 0, aiTotal = 0, linksTotal = 0, linkedVideosTotal = 0;
  for (let i = 0; i < activeCatalog.length; i++) {
    const g = activeCatalog[i];
    if (g.verified) verifiedTotal++;
    if (g.videos.length >= 2) multiTotal++;
    if (g.hasAi) aiTotal++;
    if (g.directLinks.length > 0 || g.aniListUrl) linksTotal++;
    linkedVideosTotal += g.videos.length;
  }

  const videoRepoKeys = getContentRepoKeys().filter(k => repoMeta[k] && repoMeta[k].type === 'video');
  const vaultsHtml = `
    <span class="story-hub-vaults-label">📂 Kho Truyện Theo Kho:</span>
    <button type="button" class="story-vault-tab ${!isScoped ? 'active' : ''} ${fullCatalog.length > 0 ? 'has-stories' : ''}" data-story-vault="all" onclick="openStoryHubForRepo('all')">
      <span>🌐 Tất Cả Kho</span>
      <span class="story-vault-count">${fullCatalog.length}</span>
    </button>
    ${videoRepoKeys.map(k => {
      const m = repoMeta[k];
      const cnt = perRepoCounts[k] || 0;
      const act = storyHubRepoFilter === k;
      return `
        <button type="button" class="story-vault-tab ${act ? 'active' : ''} ${cnt > 0 ? 'has-stories' : ''}" data-story-vault="${escapeAttr(k)}" onclick="openStoryHubForRepo('${escapeAttr(k)}')" title="Xem riêng kho truyện của ${escapeAttr(m.name)}">
          <span class="story-vault-name">${escapeHtml(m.icon || '📂')} ${escapeHtml(m.name)}</span>
          <span class="story-vault-count">${cnt}</span>
        </button>
      `;
    }).join('')}
  `;

  const statsHtml = `
    <div class="story-hub-stat-chip"><span>${isScoped ? `Bộ Truyện (${escapeHtml(scopedMeta.name)})` : 'Tổng Bộ Truyện Đã Gom'}</span><strong>${activeCatalog.length}</strong></div>
    <div class="story-hub-stat-chip"><span>✓ Tên Truyện Đã Xác Thực</span><strong style="color:var(--accent-emerald);">${verifiedTotal}</strong></div>
    <div class="story-hub-stat-chip"><span>🔥 Bộ Có Nhiều Video (≥2)</span><strong style="color:var(--accent-primary);">${multiTotal}</strong></div>
    <div class="story-hub-stat-chip"><span>🎬 Video Đã Gắn Tên</span><strong>${linkedVideosTotal} / ${activeEntries.length}</strong></div>
  `;

  const chipsHtml = `
    <button type="button" class="filter-chip ${storyHubFilter === 'all' ? 'active' : ''}" onclick="setStoryHubFilter('all')">🌟 Tất cả (${activeCatalog.length})</button>
    <button type="button" class="filter-chip ${storyHubFilter === 'verified' ? 'active' : ''}" onclick="setStoryHubFilter('verified')">✓ Đã xác thực (${verifiedTotal})</button>
    <button type="button" class="filter-chip ${storyHubFilter === 'multi' ? 'active' : ''}" onclick="setStoryHubFilter('multi')">🔥 Nhiều video ≥2 (${multiTotal})</button>
    <button type="button" class="filter-chip ${storyHubFilter === 'ai' ? 'active' : ''}" onclick="setStoryHubFilter('ai')">🤖 Quét bởi AI (${aiTotal})</button>
    <button type="button" class="filter-chip ${storyHubFilter === 'links' ? 'active' : ''}" onclick="setStoryHubFilter('links')">🔗 Có link đọc (${linksTotal})</button>
  `;

  const existingArea = document.getElementById('storyHubResultsArea');
  if (partialUpdate && existingArea) {
    const vaultsRow = document.getElementById('storyHubRepoVaultsRow');
    if (vaultsRow) vaultsRow.innerHTML = vaultsHtml;
    const statsRow = document.getElementById('storyHubStatsRow');
    if (statsRow) statsRow.innerHTML = statsHtml;
    const chipsRow = document.getElementById('storyHubChipsRow');
    if (chipsRow) chipsRow.innerHTML = chipsHtml;
    const countEl = document.getElementById('storyHubResultCount');
    if (countEl) {
      countEl.innerHTML = isScoped
        ? `Đang hiển thị <strong>${filtered.length}</strong> / ${activeCatalog.length} bộ truyện thuộc riêng <strong>${escapeHtml(scopedMeta.name)}</strong>`
        : `Đang hiển thị <strong>${filtered.length}</strong> / ${activeCatalog.length} bộ truyện đã gom (tất cả kho)`;
    }
    mountStoryHubProgressiveGrid(existingArea, filtered);
    syncStoryHubSidebarActive();
    return;
  }

  const videoRepoOptions = videoRepoKeys
    .map(k => `<option value="${escapeAttr(k)}" ${storyHubRepoFilter === k ? 'selected' : ''}>${escapeHtml(repoMeta[k].icon || '📂')} ${escapeHtml(repoMeta[k].name)} (${perRepoCounts[k] || 0})</option>`)
    .join('');

  const heroHeading = isScoped
    ? `📖 Kho Truyện — ${escapeHtml(scopedMeta.icon || '📂')} ${escapeHtml(scopedMeta.name)}`
    : `📖 Kho Tổng Hợp Truyện`;
  const heroSubtitle = isScoped
    ? `Kho truyện tách riêng từ <strong>${activeEntries.length} video</strong> trong <strong>${escapeHtml(scopedMeta.name)}</strong> — chỉ gom và hiển thị video thuộc riêng kho này.`
    : `Tự động xác thực tên truyện thật (lọc sạch tiêu đề câu view) và chia thành các <strong>kho truyện riêng cho từng kho video</strong> bên dưới.`;
  const scanTargetKey = isScoped ? storyHubRepoFilter : 'all';

  displayArea.innerHTML = `
    <div class="story-hub-hero">
      <div>
        <h1 id="storyHubHeroTitle">${heroHeading}</h1>
        <p>${heroSubtitle}</p>
      </div>
      <div class="story-hub-actions">
        ${isScoped ? `
          <button type="button" class="btn-action-hero" id="btnBackToScopedVideoRepo" onclick="switchRepo('${escapeAttr(storyHubRepoFilter)}')">
            <span>📂</span> Về Kho Video
          </button>
        ` : ''}
        <button type="button" class="btn-action-hero" id="btnQuickAggStories" onclick="runQuickStoryHubAggregation('${escapeAttr(scanTargetKey)}')">
          <span>⚡</span> ${isScoped ? 'Tổng Hợp Kho Này' : 'Tổng Hợp Nhanh (0ms)'}
        </button>
        <button type="button" class="btn-action-hero highlight" id="btnOpenAiFromHub" onclick="openAiScannerModal('${escapeAttr(scanTargetKey)}')">
          <span>🤖</span> ${isScoped ? 'AI Quét Kho Này' : 'AI Quét &amp; Xác Thực'}
        </button>
      </div>
    </div>

    <div class="story-hub-vaults-strip" id="storyHubRepoVaultsRow">${vaultsHtml}</div>

    <div class="story-hub-stats" id="storyHubStatsRow">${statsHtml}</div>

    <div class="story-hub-toolbar">
      <div class="story-hub-toolbar-top">
        <div class="search-box" style="flex:1; min-width:220px;">
          <svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"/></svg>
          <input type="text" id="storyHubSearchInput" class="search-input" placeholder="${isScoped ? `Tìm tên truyện trong ${escapeAttr(scopedMeta.name)}...` : 'Tìm tên truyện, tên tiếng Anh, tên video hoặc kênh...'}" value="${escapeAttr(storyHubSearch)}" oninput="handleStoryHubSearch(this.value)">
        </div>
        <select class="select-styled" id="storyHubRepoSelect" onchange="handleStoryHubRepoFilter(this.value)">
          <option value="all" ${storyHubRepoFilter === 'all' ? 'selected' : ''}>🌐 Tất cả kho video (${fullCatalog.length})</option>
          ${videoRepoOptions}
        </select>
        <select class="select-styled" onchange="handleStoryHubSort(this.value)">
          <option value="videos-desc" ${storyHubSort === 'videos-desc' ? 'selected' : ''}>🔥 Nhiều video cùng bộ nhất</option>
          <option value="time-desc" ${storyHubSort === 'time-desc' ? 'selected' : ''}>⏳ Tổng thời lượng dài nhất</option>
          <option value="recent" ${storyHubSort === 'recent' ? 'selected' : ''}>🆕 Mới quét gần đây</option>
          <option value="name-asc" ${storyHubSort === 'name-asc' ? 'selected' : ''}>🔤 Tên truyện A ➔ Z</option>
        </select>
      </div>
      <div class="story-hub-chips" id="storyHubChipsRow">${chipsHtml}</div>
    </div>

    <div style="font-size:0.82rem; color:var(--dc-text-muted); margin-bottom:10px;" id="storyHubResultCount">
      ${isScoped
        ? `Đang hiển thị <strong>${filtered.length}</strong> / ${activeCatalog.length} bộ truyện thuộc riêng <strong>${escapeHtml(scopedMeta.name)}</strong>`
        : `Đang hiển thị <strong>${filtered.length}</strong> / ${activeCatalog.length} bộ truyện đã gom (tất cả kho)`}
    </div>

    <div id="storyHubResultsArea"></div>
  `;
  mountStoryHubProgressiveGrid(document.getElementById('storyHubResultsArea'), filtered);
  syncStoryHubSidebarActive();
  if (window.HyuScrollCraft && typeof window.HyuScrollCraft.refresh === 'function') {
    window.HyuScrollCraft.refresh();
  }
}

// ---- In-Repo "📚 Gom Truyện" View (Progressive Infinite-Scroll Chunking — Zero 20,000-DOM Freeze!) ----
function renderInRepoGroupedStories(filtered, displayArea, rankMap, activeFavScope) {
  if (!window.HyuAiScanner || !displayArea) return;
  if (window.__groupedStoryObserver) {
    window.__groupedStoryObserver.disconnect();
    window.__groupedStoryObserver = null;
  }
  const scopeKey = activeFavScope !== 'all' ? activeFavScope : currentRepo;
  const entries = filtered.map(v => ({
    video: v,
    repoKey: v._repoKey || scopeKey,
    repoName: (repoMeta[v._repoKey || scopeKey] && repoMeta[v._repoKey || scopeKey].name) || scopeKey
  }));
  const groups = window.HyuAiScanner.buildAggregatedStoryCatalog(entries, ytVideoDetailCache);
  const groupedVidIds = new Set();
  groups.forEach(g => g.videos.forEach(v => groupedVidIds.add(v.vid_id)));
  const unmatched = filtered.filter(v => !groupedVidIds.has(v.vid_id));

  displayArea.innerHTML = `
    <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; padding:11px 14px; background:var(--dc-bg-card); border:1px solid var(--dc-border); border-radius:10px; margin-bottom:14px;">
      <div style="font-size:0.84rem; color:var(--dc-text-sub);">
        📚 Đã phân loại thành <strong style="color:var(--ink-primary);">${groups.length}</strong> bộ truyện (<strong style="color:var(--accent-success, #23a55a);">${groupedVidIds.size}</strong> video) • Còn <strong style="color:var(--accent-warning, #d0a215);">${unmatched.length}</strong> video chưa có tên truyện chuẩn
      </div>
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        <button type="button" class="btn-action-hero" style="padding:6px 12px; font-size:0.78rem;" onclick="runQuickStoryHubAggregation()">⚡ Tổng Hợp Nhanh</button>
        <button type="button" class="btn-action-hero highlight" style="padding:6px 12px; font-size:0.78rem;" onclick="openAiScannerModal('${escapeAttr(currentRepo)}')">🤖 AI Quét Kho Này</button>
      </div>
    </div>
    <div class="grouped-story-stack" id="groupedStoryStack"></div>
  `;

  const stack = document.getElementById('groupedStoryStack');
  const buildGroupBlockHtml = (grp) => `
    <section class="grouped-story-block">
      <div class="grouped-story-head">
        <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap; min-width:0;">
          <strong style="font-family:var(--font-display); font-size:1rem; color:var(--ink-primary);">📖 ${escapeHtml(grp.title)}</strong>
          <span class="ai-verified-pill ${grp.videos.length >= 2 ? 'is-ai-video' : 'is-quick'}">🎬 ${grp.videos.length} video • ${formatTotalDurationShort(grp.totalSeconds)}</span>
          ${grp.aniListVerified ? `<span class="ai-verified-pill">✓ AniList</span>` : (grp.hasAi ? `<span class="ai-verified-pill">🤖 AI Xác Thực</span>` : '')}
        </div>
        <div class="modal-story-links-row">
          ${safeHttpUrl(grp.aniListUrl, '') ? `<a href="${escapeAttr(safeHttpUrl(grp.aniListUrl, '#'))}" target="_blank" rel="noopener noreferrer" class="modal-story-link-pill is-anilist">📘 AniList ↗</a>` : ''}
          ${(grp.directLinks || []).filter(dl => safeHttpUrl(dl && dl.url, '') !== '').slice(0, 1).map(dl => `<a href="${escapeAttr(safeHttpUrl(dl.url, '#'))}" target="_blank" rel="noopener noreferrer" class="modal-story-link-pill is-direct">🔗 ${escapeHtml(dl.domain)} ↗</a>`).join('')}
        </div>
      </div>
      <div class="story-group-videos-box" style="background:transparent; border:none; padding:0;">
        ${grp.videos.map(v => `
          <button type="button" class="story-group-video-row" onclick="openStoryHubVideo('${escapeAttr(v.vid_id)}', '${escapeAttr(v._repoKey || scopeKey)}')">
            <img class="story-group-video-thumb" src="${escapeAttr(v.thumb || '')}" alt="" loading="lazy" decoding="async">
            <div class="story-group-video-meta">
              <div class="story-group-video-title">${escapeHtml(v.title || '')}</div>
              <div class="story-group-video-sub"><span>⏱ ${escapeHtml(v.duration || '00:00')}</span><span>•</span><span>📺 ${escapeHtml(v.channel || 'Kênh mới')}</span></div>
            </div>
          </button>
        `).join('')}
      </div>
    </section>
  `;

  const buildUnmatchedBlockHtml = () => unmatched.length === 0 ? '' : `
    <section class="grouped-story-block" style="border-style:dashed;">
      <div class="grouped-story-head">
        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
          <strong style="color:var(--accent-amber); font-size:0.95rem;">📂 Chưa nhận diện tên truyện (${unmatched.length} video)</strong>
          <span style="font-size:0.76rem; color:var(--dc-text-muted);">Bấm "🤖 AI Quét Kho Này" để AI đọc bình luận &amp; xem trực tiếp video</span>
        </div>
      </div>
      <div class="story-group-videos-box" style="background:transparent; border:none; padding:0;">
        ${unmatched.slice(0, 40).map(v => `
          <button type="button" class="story-group-video-row" onclick="openStoryHubVideo('${escapeAttr(v.vid_id)}', '${escapeAttr(v._repoKey || scopeKey)}')">
            <img class="story-group-video-thumb" src="${escapeAttr(v.thumb || '')}" alt="" loading="lazy" decoding="async">
            <div class="story-group-video-meta">
              <div class="story-group-video-title">${escapeHtml(v.title || '')}</div>
              <div class="story-group-video-sub"><span>⏱ ${escapeHtml(v.duration || '00:00')}</span><span>•</span><span>📺 ${escapeHtml(v.channel || 'Kênh mới')}</span></div>
            </div>
          </button>
        `).join('')}
        ${unmatched.length > 40 ? `<div style="font-size:0.76rem; color:var(--dc-text-muted); padding:6px 4px;">... và ${unmatched.length - 40} video khác chưa quét tên truyện.</div>` : ''}
      </div>
    </section>
  `;

  const BATCH = 20;
  let offset = 0;
  let unmatchedAppended = false;
  const sentinel = document.createElement('div');
  sentinel.id = 'groupedStoryInfiniteSentinel';
  sentinel.className = 'live-infinite-sentinel';

  const appendGroupedChunk = () => {
    const end = Math.min(groups.length, offset + BATCH);
    const parts = [];
    for (let i = offset; i < end; i++) parts.push(buildGroupBlockHtml(groups[i]));
    offset = end;
    if (offset >= groups.length && !unmatchedAppended) {
      unmatchedAppended = true;
      const uHtml = buildUnmatchedBlockHtml();
      if (uHtml) parts.push(uHtml);
    }
    if (parts.length > 0) stack.insertAdjacentHTML('beforeend', parts.join(''));
    if (offset < groups.length) {
      sentinel.innerHTML = `⏳ Cuộn xuống để tải thêm (${offset} / ${groups.length} bộ truyện)...`;
    } else {
      sentinel.remove();
      if (window.__groupedStoryObserver) {
        window.__groupedStoryObserver.disconnect();
        window.__groupedStoryObserver = null;
      }
    }
  };

  appendGroupedChunk();
  if (offset < groups.length) {
    displayArea.appendChild(sentinel);
    if (typeof IntersectionObserver !== 'undefined') {
      window.__groupedStoryObserver = new IntersectionObserver((entries) => {
        if (entries.some(e => e.isIntersecting)) appendGroupedChunk();
      }, { rootMargin: '480px 0px' });
      window.__groupedStoryObserver.observe(sentinel);
    }
  }
}

// ---- Video Modal AI Scan (Auto + Manual 1-click "✨ AI Quét Cmt" / "🎬 AI Xem Video") ----
function maybeAutoTriggerModalAiScan(sessionId) {
  if (!window.HyuAiScanner || !currentVideoObj || !currentVideoObj.vid_id) return;
  if (!isStoryExtractorEnabledForCurrentVideo()) return;
  if (!window.HyuAiScanner.isConfigured()) return;
  const cfg = window.HyuAiScanner.getConfig();
  if (!cfg.autoModalScan) return;
  if (modalAutoAiScannedSessionId === sessionId) return;
  if (currentExtractedStory && (currentExtractedStory.isManual || currentExtractedStory.isAi || currentExtractedStory.source === 'description')) {
    return;
  }
  // If AI already scanned this video previously (even if rejected), don't re-scan automatically every click
  if (window.HyuAiScanner.getCachedResult(currentVideoObj.vid_id)) return;

  modalAutoAiScannedSessionId = sessionId;
  triggerModalAiScan('text', true);
}

async function triggerModalAiScan(mode = 'text', isAuto = false) {
  if (!window.HyuAiScanner || !currentVideoObj || !currentVideoObj.vid_id) return;
  if (!window.HyuAiScanner.isConfigured()) {
    if (!isAuto) {
      openAiScannerModal(getEffectiveRepoKeyForCurrentVideo() || 'all');
      showToast('🔑 Nhập Gemini API Key miễn phí để kích hoạt AI Quét Truyện!', '🤖');
    }
    return;
  }

  const sessionId = currentVideoModalSessionId;
  const vid = currentVideoObj;
  modalAiScanningMode = mode;
  renderModalStoryCardDom();

  try {
    const res = await window.HyuAiScanner.scanVideoWithGemini({
      vidId: vid.vid_id,
      title: vid.title || '',
      channel: vid.channel || '',
      description: currentVideoFullDescText || vid.desc || '',
      comments: currentCommentThreads || [],
      ownerChannelId: currentVideoChannelId || '',
      seconds: vid.seconds || 0,
      mode
    });
    persistAiStoryResultToCloud(vid.vid_id, res);
    updateStoryHubBadge();
    refreshCurrentRepoAiScanChips();

    if (sessionId !== currentVideoModalSessionId) return;
    modalAiScanningMode = '';
    if (res.aniList) {
      currentStoryAniListData = res.aniList;
      currentStoryAniListQuery = res.title || '';
    }
    await refreshModalStoryCard(true);
    if (currentRepo === 'story_hub') renderStoryHubPage(true);
    else if (currentRepo && repoMeta[currentRepo] && repoMeta[currentRepo].type === 'video') renderCurrentRepo();

    if (!isAuto) {
      if (res.verified && res.title) {
        showToast(`✅ AI xác thực: "${res.title}"${res.scannedVideo ? ' (đã xem video)' : ''}`, '🤖');
      } else {
        showToast(`⏭️ AI không tìm thấy tên truyện thật (${res.rejectionReason || 'thử bấm 🎬 AI Xem Video'})`, 'ℹ️');
      }
    }
  } catch (err) {
    if (sessionId === currentVideoModalSessionId) {
      modalAiScanningMode = '';
      renderModalStoryCardDom();
    }
    if (!isAuto) {
      showToast(`⚠️ Lỗi AI Gemini: ${err.message || err}`, '❌');
    }
  }
}

// ---- Batch AI Scanner Modal (Settings + Mode Picker + Progress + Live Log) ----
function openAiScannerModal(presetRepoKey) {
  if (presetRepoKey && repoMeta[presetRepoKey] && repoMeta[presetRepoKey].type === 'video') {
    aiBatchState.targetRepo = presetRepoKey;
  } else if (!aiBatchState.targetRepo || (aiBatchState.targetRepo !== 'all' && !repoMeta[aiBatchState.targetRepo])) {
    aiBatchState.targetRepo = (currentRepo && repoMeta[currentRepo] && repoMeta[currentRepo].type === 'video') ? currentRepo : 'all';
  }
  const ov = document.getElementById('aiScannerModalOverlay');
  if (ov) ov.classList.add('active');
  document.body.style.overflow = 'hidden';
  renderAiScannerModal();
}

function closeAiScannerModal(event) {
  if (event && event.target !== event.currentTarget) return;
  const ov = document.getElementById('aiScannerModalOverlay');
  if (ov) ov.classList.remove('active');
  if (!document.querySelector('.modal-overlay.active')) {
    document.body.style.overflow = '';
  }
}

function selectAiScanMode(mode) {
  if (aiBatchState.running) return;
  aiBatchState.mode = mode;
  renderAiScannerModal();
}

function handleAiBatchSettingChange() {
  if (!window.HyuAiScanner) return;
  const repoSel = document.getElementById('aiScanRepoSelect');
  const limitSel = document.getElementById('aiScanLimitSelect');
  const packSel = document.getElementById('aiScanPackSizeSelect');
  const skipChk = document.getElementById('aiScanSkipChecked');
  const modelSel = document.getElementById('aiGeminiModelSelect');
  const clipSel = document.getElementById('aiVideoClipSecSelect');
  const autoModalChk = document.getElementById('aiAutoModalToggle');

  if (repoSel) aiBatchState.targetRepo = repoSel.value;
  if (limitSel) {
    const parsedLimit = parseInt(limitSel.value, 10);
    aiBatchState.limit = (Number.isFinite(parsedLimit) && parsedLimit >= 0) ? parsedLimit : 25;
    try { localStorage.setItem('hyu_ai_batch_limit_v1', String(aiBatchState.limit)); } catch (e) {}
  }
  if (packSel) {
    const p = parseInt(packSel.value, 10);
    aiBatchState.packSize = [1, 5, 8].includes(p) ? p : 8;
    try { localStorage.setItem('hyu_ai_pack_size_v1', String(aiBatchState.packSize)); } catch (e) {}
  }
  if (skipChk) aiBatchState.skipScanned = Boolean(skipChk.checked);
  window.HyuAiScanner.setConfig({
    model: modelSel ? modelSel.value : undefined,
    videoClipSec: clipSel ? parseInt(clipSel.value, 10) : undefined,
    autoModalScan: autoModalChk ? Boolean(autoModalChk.checked) : undefined
  });
}

async function saveAndTestGeminiApiKey() {
  if (!window.HyuAiScanner) return;
  const inp = document.getElementById('aiGeminiKeyInput');
  const statusEl = document.getElementById('aiGeminiKeyStatus');
  const modelSel = document.getElementById('aiGeminiModelSelect');
  const keyVal = (inp ? inp.value : '').trim();
  const modelVal = modelSel ? modelSel.value : 'gemini-3.5-flash-lite';

  if (!keyVal) {
    showToast('Vui lòng dán Gemini API Key trước nhé!', '⚠️');
    return;
  }
  if (statusEl) statusEl.innerHTML = '<span style="color:var(--accent-amber);">⏳ Đang kiểm tra kết nối &amp; tự chọn model Gemini mới nhất...</span>';
  try {
    const res = await window.HyuAiScanner.testGeminiApiKey(keyVal, modelVal);
    updateStoryHubBadge();
    renderAiScannerModal();
    showToast(`✅ Kết nối Gemini thành công! Model đang dùng: ${res.model}${res.autoSwitched ? ' (tự chọn bản mới nhất)' : ''}`, '🤖');
  } catch (err) {
    if (statusEl) statusEl.innerHTML = `<span style="color:var(--accent-danger);">❌ Lỗi Key: ${escapeHtml(err.message || String(err))}</span>`;
    showToast('❌ Không kết nối được Gemini API Key!', '❌');
  }
}

function clearSavedGeminiApiKey() {
  if (!window.HyuAiScanner) return;
  window.HyuAiScanner.setConfig({ apiKey: '' });
  updateStoryHubBadge();
  renderAiScannerModal();
  showToast('🗑️ Đã xóa Gemini API Key khỏi máy này.', '🔑');
}

function getFilteredAiScannerLogs(filterKind = aiBatchState.logFilter) {
  if (!filterKind || filterKind === 'all') return aiBatchState.logs;
  return aiBatchState.logs.filter(l => l.kind === filterKind);
}

function renderAiScannerLogsDom() {
  const logBox = document.getElementById('aiScannerLogBox');
  if (!logBox) return;
  const visible = getFilteredAiScannerLogs();
  if (visible.length === 0) {
    logBox.innerHTML = `<div class="ai-log-row info">${aiBatchState.logs.length === 0 ? 'Chưa có nhật ký quét nào được lưu.' : 'Không có dòng nhật ký nào khớp bộ lọc đang chọn.'}</div>`;
    return;
  }
  logBox.innerHTML = visible.map(l => `<div class="ai-log-row ${l.kind}">[${l.ts}] ${escapeHtml(l.text)}</div>`).join('');
}

function appendAiBatchLog(text, kind = 'info', meta = null) {
  const now = new Date();
  const entry = {
    text: String(text || ''),
    kind,
    ts: now.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    iso: now.toISOString(),
    model: (meta && meta.model) || (window.HyuAiScanner ? window.HyuAiScanner.getConfig().model : ''),
    vidId: (meta && meta.vidId) || '',
    code: (meta && meta.code) || ''
  };
  aiBatchState.logs.unshift(entry);
  if (aiBatchState.logs.length > 500) aiBatchState.logs.length = 500;
  persistAiScannerLogs();
  renderAiScannerLogsDom();
  const cntAll = document.getElementById('aiLogCountAll');
  const cntErr = document.getElementById('aiLogCountErr');
  if (cntAll) cntAll.innerText = String(aiBatchState.logs.length);
  if (cntErr) cntErr.innerText = String(aiBatchState.logs.filter(l => l.kind === 'err').length);
}

function setAiLogFilter(kind) {
  aiBatchState.logFilter = kind || 'all';
  document.querySelectorAll('.ai-log-filter-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.kind === aiBatchState.logFilter);
  });
  renderAiScannerLogsDom();
}

function buildAiDiagnosticLogText(onlyErrors = false) {
  const q = window.HyuAiScanner ? window.HyuAiScanner.getQuotaStatus() : { dateKey: '', activeModel: '', totalReqToday: 0, requestsByModel: {}, exhausted: {} };
  const sh = (window.HyuAiScanner && window.HyuAiScanner.getStorageHealth) ? window.HyuAiScanner.getStorageHealth() : null;
  const list = onlyErrors ? aiBatchState.logs.filter(l => l.kind === 'err') : aiBatchState.logs;
  const errTotal = aiBatchState.logs.filter(l => l.kind === 'err').length;
  const okTotal = aiBatchState.logs.filter(l => l.kind === 'ok').length;
  const storageLine = sh
    ? `Storage: engine=${sh.engine} (idbHydrated=${sh.idbHydrated}, idbWriteOk=${sh.idbWriteOk}, lsKB=${sh.localStorageApproxKB}KB, lsQuotaHit=${sh.localStorageQuotaHit}) | SavedAI=${sh.totalEntries} (verified=${sh.verifiedEntries}) | Cloud=${aiCloudSyncState.hydrated ? aiCloudSyncState.cloudCount : 'loading'} (pending=${aiCloudSyncState.pendingIds.size}${aiCloudSyncState.lastError ? ', err=' + aiCloudSyncState.lastError : ''})`
    : '';
  const header = [
    '=== HYU MULTIVERSE — AI STORY SCANNER DIAGNOSTIC LOG ===',
    `ExportedAt: ${new Date().toISOString()}`,
    `ActiveModel: ${q.activeModel} | Mode: ${aiBatchState.mode} | PackSize: ${aiBatchState.packSize} video/req`,
    `QuotaDate: ${q.dateKey} | RequestsToday: ${q.totalReqToday} | PerModel: ${JSON.stringify(q.requestsByModel)}`,
    `ExhaustedModels: ${JSON.stringify(q.exhausted)}`,
    ...(storageLine ? [storageLine] : []),
    `LogStats: total=${aiBatchState.logs.length}, ok=${okTotal}, err=${errTotal}`,
    '--------------------------------------------------------'
  ];
  const lines = list.map(l => `[${l.iso || l.ts}] [${(l.kind || 'info').toUpperCase()}]${l.model ? ` [${l.model}]` : ''}${l.code ? ` [HTTP ${l.code}]` : ''} ${l.text}`);
  return header.concat(lines.length > 0 ? lines : ['(Không có dòng log nào)']).join('\n');
}

function copyAiScannerLogs(onlyErrors = false) {
  const txt = buildAiDiagnosticLogText(onlyErrors);
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(txt).then(() => {
      showToast(onlyErrors ? '📋 Đã copy toàn bộ Log Lỗi để gửi sửa lỗi!' : '📋 Đã copy toàn bộ Nhật Ký AI (kèm thông số Quota)!', '📋');
    }).catch(() => {});
  }
}

function downloadAiScannerLogs() {
  const txt = buildAiDiagnosticLogText(false);
  const blob = new Blob([txt], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16);
  a.href = url;
  a.download = `hyu-ai-scanner-log-${stamp}.txt`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast('💾 Đã tải xuống file nhật ký chẩn đoán AI (.txt)!', '💾');
}

function clearAiScannerLogs() {
  aiBatchState.logs = [];
  aiBatchState.stoppedByQuota = false;
  aiBatchState.quotaStopMessage = '';
  persistAiScannerLogs();
  renderAiScannerModal();
  showToast('🗑️ Đã xóa sạch nhật ký quét AI.', '🗑️');
}

function withSoftTimeout(promise, ms = 8000, fallbackVal = null) {
  return new Promise(resolve => {
    let settled = false;
    const t = setTimeout(() => { if (!settled) { settled = true; resolve(fallbackVal); } }, ms);
    Promise.resolve(promise).then(v => {
      if (!settled) { settled = true; clearTimeout(t); resolve(v); }
    }).catch(() => {
      if (!settled) { settled = true; clearTimeout(t); resolve(fallbackVal); }
    });
  });
}

async function fetchVideoContextForAiScan(video) {
  const vidId = video.vid_id;
  let description = video.desc || '';
  let ownerChannelId = video.channelId || '';
  let comments = [];

  const cachedDet = ytVideoDetailCache.get(vidId);
  if (cachedDet) {
    description = cachedDet.description || description;
    ownerChannelId = cachedDet.channelId || ownerChannelId;
  } else if (ytPublicApiKey || hasValidYouTubeToken()) {
    const res = await withSoftTimeout(ytApiFetchPublic('videos', { part: 'snippet', id: vidId }), 7500, null);
    const sn = res?.items?.[0]?.snippet;
    if (sn) {
      description = sn.description || description;
      ownerChannelId = sn.channelId || ownerChannelId;
      ytVideoDetailCache.set(vidId, {
        description,
        channelId: ownerChannelId,
        channelTitle: sn.channelTitle || video.channel || ''
      });
    }
  }

  const cachedCmt = ytVideoCommentsCache.get(`${vidId}|relevance`);
  if (cachedCmt && Array.isArray(cachedCmt.threads)) {
    comments = cachedCmt.threads;
  } else if (ytPublicApiKey || hasValidYouTubeToken()) {
    const res = await withSoftTimeout(ytApiFetchPublic('commentThreads', {
      part: 'snippet,replies',
      videoId: vidId,
      maxResults: 30,
      order: 'relevance',
      textFormat: 'plainText'
    }), 7500, null);
    if (res && Array.isArray(res.items)) {
      const threads = res.items.map(item => {
        const top = item.snippet?.topLevelComment?.snippet || {};
        const replies = (item.replies?.comments || []).map(r => {
          const rs = r.snippet || {};
          return {
            author: rs.authorDisplayName || 'User',
            authorChannelId: rs.authorChannelId?.value || '',
            text: rs.textOriginal || rs.textDisplay || '',
            likeCount: Number(rs.likeCount) || 0
          };
        });
        return {
          author: top.authorDisplayName || 'User',
          authorChannelId: top.authorChannelId?.value || '',
          text: top.textOriginal || top.textDisplay || '',
          likeCount: Number(top.likeCount) || 0,
          replies
        };
      });
      comments = threads;
      ytVideoCommentsCache.set(`${vidId}|relevance`, { threads, nextPageToken: res?.nextPageToken || '', commentsDisabled: false });
    }
  }

  return { description, ownerChannelId, comments };
}

function sleepAiMs(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function getTargetVideosForAiScope(scopeKey) {
  const allEntries = getAllVideoEntriesForStoryHub();
  const raw = scopeKey === 'all' ? allEntries : allEntries.filter(e => e.repoKey === scopeKey);
  const seen = new Set();
  const out = [];
  for (const e of raw) {
    const id = e.video && e.video.vid_id;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(e.video);
  }
  return out;
}

function buildAiScanSummaryStripHtml(scopeKey) {
  if (!window.HyuAiScanner) return '';
  const vids = getTargetVideosForAiScope(scopeKey);
  const sum = window.HyuAiScanner.getRepoScanSummary(vids);
  const pctDone = sum.total > 0 ? Math.round((sum.scanned / sum.total) * 100) : 0;
  return `
    <div>
      📊 Đã quét &amp; đánh dấu: <strong style="color:var(--accent-emerald);">${sum.scanned} / ${sum.total}</strong> (${pctDone}% — ✅ ${sum.verified} tên thật • ⏭️ ${sum.rejected} loại • 📌 ${sum.manual} ghim)
      &nbsp;|&nbsp; ⏳ Còn chưa quét: <strong style="color:var(--accent-amber);">${sum.unscanned}</strong> video
    </div>
    ${sum.scanned > 0 && !aiBatchState.running ? `<button type="button" class="modal-story-mini-btn" onclick="resetAiScanMarksForScope('${escapeAttr(scopeKey)}')" title="Xóa đánh dấu đã quét AI của phạm vi đang chọn để quét lại từ đầu">♻️ Reset đánh dấu (${sum.scanned})</button>` : ''}
  `;
}

function handleAiTargetRepoChange(val) {
  aiBatchState.targetRepo = val || 'all';
  const strip = document.getElementById('aiScanSummaryStrip');
  if (strip) strip.innerHTML = buildAiScanSummaryStripHtml(aiBatchState.targetRepo);
}

function resetAiScanMarksForScope(scopeKey) {
  if (!window.HyuAiScanner || aiBatchState.running) return;
  const vids = getTargetVideosForAiScope(scopeKey);
  const ids = vids.map(v => v.vid_id).filter(Boolean);
  const removed = window.HyuAiScanner.clearAiCacheForVideos(ids);
  ids.forEach(id => aiCloudSyncState.pendingIds.delete(id));
  if (isCloudActive && cloudDb && ids.length > 0) {
    // Atomic batched multi-path delete (200 keys per update instead of 1,664 individual .remove() calls!)
    const CHUNK = 200;
    for (let i = 0; i < ids.length; i += CHUNK) {
      const patch = {};
      ids.slice(i, i + CHUNK).forEach(id => { patch[id] = null; });
      try { cloudDb.ref('aiStoryCache').update(patch).catch(() => {}); } catch (e) {}
    }
  }
  updateStoryHubBadge();
  refreshCurrentRepoAiScanChips();
  renderAiScannerModal();
  if (currentRepo === 'story_hub') renderStoryHubPage();
  else if (currentRepo && repoMeta[currentRepo] && repoMeta[currentRepo].type === 'video') renderCurrentRepo();
  showToast(`♻️ Đã xóa đánh dấu AI của ${removed} video để bạn có thể quét lại.`, '🤖');
}

async function startBatchAiScan() {
  if (!window.HyuAiScanner || aiBatchState.running) return;
  handleAiBatchSettingChange();

  if (!window.HyuAiScanner.isConfigured()) {
    showToast('🔑 Vui lòng lưu & kiểm tra Gemini API Key trước khi quét!', '⚠️');
    return;
  }

  const allEntries = getAllVideoEntriesForStoryHub();
  let targets = aiBatchState.targetRepo === 'all'
    ? allEntries
    : allEntries.filter(e => e.repoKey === aiBatchState.targetRepo);

  // Dedupe by vid_id & strictly skip already-scanned/pinned videos when skipScanned is ON!
  const seen = new Set();
  let skippedAlreadyCount = 0;
  targets = targets.filter(e => {
    const id = e.video && e.video.vid_id;
    if (!id || seen.has(id)) return false;
    seen.add(id);
    if (aiBatchState.skipScanned && window.HyuAiScanner.isVideoAlreadyScanned(id)) {
      skippedAlreadyCount++;
      return false;
    }
    return true;
  });

  if (aiBatchState.limit > 0 && targets.length > aiBatchState.limit) {
    targets = targets.slice(0, aiBatchState.limit);
  }

  if (targets.length === 0) {
    showToast('✅ Tất cả video trong phạm vi này đều đã được quét & đánh dấu rồi (không quét lặp)!', '🤖');
    return;
  }

  // Pre-flight daily quota check: auto-rotate if active model is already exhausted for today!
  const qPre = window.HyuAiScanner.getQuotaStatus();
  if (qPre.isActiveExhausted) {
    const nextAlt = window.HyuAiScanner.pickNextNonExhaustedModel(new Set([qPre.activeModel]));
    if (nextAlt) {
      window.HyuAiScanner.setConfig({ model: nextAlt });
      appendAiBatchLog(`🔄 Model ${qPre.activeModel} đã hết hạn mức ngày hôm nay → tự chuyển sang ${nextAlt} trước khi quét!`, 'info', { model: nextAlt });
    } else {
      const ex = qPre.exhausted[qPre.activeModel];
      const waitMsg = ex?.retryAfterText ? ` (reset sau ${ex.retryAfterText})` : '';
      aiBatchState.stoppedByQuota = true;
      aiBatchState.quotaStopMessage = `Tất cả model trên API Key này đã hết hạn mức miễn phí hôm nay${waitMsg}.`;
      appendAiBatchLog(`🛑 ${aiBatchState.quotaStopMessage}`, 'err', { code: 429 });
      renderAiScannerModal();
      showToast(`🛑 Đã hết hạn mức Gemini miễn phí hôm nay${waitMsg}!`, '⚠️');
      return;
    }
  }

  aiBatchState.running = true;
  aiBatchState.paused = false;
  aiBatchState.stopRequested = false;
  aiBatchState.stoppedByQuota = false;
  aiBatchState.quotaStopMessage = '';
  aiBatchState.total = targets.length;
  aiBatchState.done = 0;
  aiBatchState.verifiedCount = 0;
  aiBatchState.rejectedCount = 0;
  aiBatchState.errorCount = 0;
  aiBatchState.currentLabel = 'Đang khởi động AI Gemini...';
  renderAiScannerModal();
  updateStoryHubBadge();

  const useMultiPack = (aiBatchState.mode === 'text' || aiBatchState.mode === 'smart') && aiBatchState.packSize > 1;
  appendAiBatchLog(
    `🚀 Bắt đầu quét ${targets.length} video mới (${skippedAlreadyCount > 0 ? `đã bỏ qua ${skippedAlreadyCount} video đã quét • ` : ''}chế độ: ${aiBatchState.mode.toUpperCase()}${useMultiPack ? ` • gom ${aiBatchState.packSize} video/lượt` : ''} • model: ${window.HyuAiScanner.getConfig().model})`,
    'info'
  );

  // Helper: execute a Gemini operation with smart handling for Daily Quota (rotate model or stop immediately!) vs 429 RPM / 503 transient spikes
  const runGeminiWithQuotaGuard = async (operationFn, labelForLog) => {
    const triedDailyModels = new Set();
    while (!aiBatchState.stopRequested) {
      let attempt = 0;
      while (attempt <= 2 && !aiBatchState.stopRequested) {
        try {
          return await operationFn();
        } catch (scanErr) {
          // 1. DAILY QUOTA EXHAUSTED -> NEVER waste 5s/10s retrying the same model! Rotate to another available model OR stop immediately!
          if (scanErr && scanErr.isDailyQuota) {
            const curModel = scanErr.modelTried || window.HyuAiScanner.getConfig().model;
            triedDailyModels.add(curModel);
            const waitTxt = scanErr.retryAfterText ? ` (reset sau ${scanErr.retryAfterText})` : '';
            const limTxt = scanErr.dailyLimit ? ` [${scanErr.dailyLimit} lượt/ngày]` : '';
            appendAiBatchLog(`🛑 Model ${curModel} đã hết hạn mức miễn phí trong ngày${limTxt}${waitTxt}.`, 'err', { model: curModel, code: 429 });

            const nextModel = window.HyuAiScanner.pickNextNonExhaustedModel(triedDailyModels);
            if (nextModel) {
              window.HyuAiScanner.setConfig({ model: nextModel });
              appendAiBatchLog(`🔄 Tự động chuyển sang model dự phòng còn quota: ${nextModel} — tiếp tục quét!`, 'info', { model: nextModel });
              break; // break inner retry loop -> outer while retries immediately on nextModel!
            }
            // No non-exhausted model left -> abort entire batch cleanly right now!
            aiBatchState.stoppedByQuota = true;
            aiBatchState.quotaStopMessage = `Đã hết toàn bộ hạn mức Gemini miễn phí hôm nay${waitTxt}. Tự động dừng để tránh lãng phí — hẹn bạn quét tiếp sau khi reset hoặc đổi API Key khác!`;
            appendAiBatchLog(`🛑 ${aiBatchState.quotaStopMessage}`, 'err', { model: curModel, code: 429 });
            const stopErr = new Error(aiBatchState.quotaStopMessage);
            stopErr.abortBatchForQuota = true;
            throw stopErr;
          }

          // 2. Per-minute 429 OR 503 high demand -> smart backoff retry up to 2 times
          const canRetry = (scanErr && (scanErr.isRateLimit || scanErr.isTransient)) && attempt < 2 && !aiBatchState.stopRequested;
          if (!canRetry) throw scanErr;
          attempt++;
          const waitSec = scanErr.isRateLimit ? (5 * attempt) : (3.5 * attempt);
          appendAiBatchLog(`⏳ ${labelForLog}: Gemini tạm bận (${scanErr.isRateLimit ? '429 tốc độ/phút' : '503 quá tải tạm thời'}) — nghỉ ${waitSec}s rồi thử lại lần ${attempt}/2...`, 'skip', { code: scanErr.httpStatus });
          await sleepAiMs(waitSec * 1000);
        }
      }
      if (aiBatchState.stopRequested) return null;
    }
    return null;
  };

  const recordOneVideoOutcome = (v, res, isBatchedPass = false, deferCloudPush = false) => {
    if (!deferCloudPush) persistAiStoryResultToCloud(v.vid_id, res);
    if (res.verified && res.title) {
      aiBatchState.verifiedCount++;
      const tag = res.scannedVideo ? '[Xem Video]' : (isBatchedPass ? '[Gom Nhanh]' : '[Mô tả+Cmt]');
      appendAiBatchLog(`✅ "${res.title}" ${tag}${res.aniList ? ' [✓ AniList]' : ''} ← ${v.title.slice(0, 46)}`, 'ok', { vidId: v.vid_id });
    } else {
      aiBatchState.rejectedCount++;
      appendAiBatchLog(`⏭️ Đã đánh dấu loại (không phải tên truyện thật): ${v.title.slice(0, 50)}`, 'skip', { vidId: v.vid_id });
    }
  };

  let idx = 0;
  while (idx < targets.length) {
    while (aiBatchState.paused && !aiBatchState.stopRequested) {
      await sleepAiMs(250);
    }
    if (aiBatchState.stopRequested || aiBatchState.stoppedByQuota) {
      if (aiBatchState.stopRequested) appendAiBatchLog('⏹️ Đã dừng quét theo yêu cầu của bạn.', 'skip');
      break;
    }

    const stepCount = (useMultiPack && (targets.length - idx) > 1) ? Math.min(aiBatchState.packSize, targets.length - idx) : 1;
    const chunkEntries = targets.slice(idx, idx + stepCount);

    if (stepCount > 1) {
      aiBatchState.currentLabel = `[${idx + 1}–${idx + stepCount}/${targets.length}] 📡 Đang lấy mô tả & bình luận ${stepCount} video...`;
      updateAiBatchProgressDom();

      try {
        const tFetch0 = performance.now();
        const contexts = await Promise.all(chunkEntries.map(async (entry) => {
          const v = entry.video;
          const ctx = await fetchVideoContextForAiScan(v);
          return {
            vidId: v.vid_id,
            title: v.title || '',
            channel: v.channel || '',
            description: ctx.description,
            comments: ctx.comments,
            ownerChannelId: ctx.ownerChannelId,
            seconds: v.seconds || 0,
            _videoRef: v
          };
        }));
        if (aiBatchState.stopRequested) break;

        const curMod = window.HyuAiScanner.getConfig().model;
        aiBatchState.currentLabel = `[${idx + 1}–${idx + stepCount}/${targets.length}] 🧠 Đang gửi cụm ${stepCount} video lên Gemini (${curMod})...`;
        updateAiBatchProgressDom();
        appendAiBatchLog(`🧠 Đang quét cụm ${idx + 1}–${idx + stepCount} (${stepCount} video • tải YT ${((performance.now() - tFetch0) / 1000).toFixed(1)}s • model: ${curMod})...`, 'info', { model: curMod });

        const tAi0 = performance.now();
        let batchResults = null;
        try {
          batchResults = await runGeminiWithQuotaGuard(
            () => window.HyuAiScanner.scanTextBatchWithGemini(contexts),
            `Cụm ${idx + 1}–${idx + stepCount}`
          );
        } catch (bErr) {
          if (bErr && (bErr.abortBatchForQuota || bErr.isAborted)) break;
          if (bErr && (bErr.message === 'BATCH_PARSE_FALLBACK' || bErr.isTimeout)) {
            const reasonTxt = bErr.isTimeout ? `phản hồi quá lâu (${bErr.message})` : 'trả định dạng lạ';
            appendAiBatchLog(`ℹ️ Cụm ${idx + 1}–${idx + stepCount} ${reasonTxt} → tự tách quét từng video cho nhanh!`, 'skip', { code: bErr.httpStatus });
            batchResults = null;
          } else {
            throw bErr;
          }
        }

        if (batchResults && Array.isArray(batchResults)) {
          appendAiBatchLog(`⚡ Xong cụm ${idx + 1}–${idx + stepCount} trong ${((performance.now() - tAi0) / 1000).toFixed(1)}s`, 'info');
          const cloudBatchPatch = {};
          const cloudBatchIds = [];
          for (let j = 0; j < contexts.length; j++) {
            const cItem = contexts[j];
            const v = cItem._videoRef;
            let res = batchResults[j];
            // In SMART mode, escalate ONLY uncertain videos to Direct YouTube Video watch!
            if (aiBatchState.mode === 'smart' && res && (!res.verified || res.confidence !== 'high') && !aiBatchState.stopRequested && !aiBatchState.stoppedByQuota) {
              aiBatchState.currentLabel = `[${idx + j + 1}/${targets.length}] 🎬 Nâng cấp xem trực tiếp video: ${v.title}`;
              updateAiBatchProgressDom();
              try {
                const vidRes = await runGeminiWithQuotaGuard(
                  () => window.HyuAiScanner.scanVideoWithGemini({ ...cItem, mode: 'video' }),
                  `Xem video ${v.vid_id}`
                );
                if (vidRes && (vidRes.verified || !res.verified)) {
                  res = vidRes;
                }
              } catch (escErr) {
                if (escErr && (escErr.abortBatchForQuota || escErr.isAborted)) break;
              }
            }
            if (res) {
              recordOneVideoOutcome(v, res, true, true);
              const clean = window.HyuAiScanner.sanitizeCacheEntry
                ? window.HyuAiScanner.sanitizeCacheEntry(res, v.vid_id)
                : JSON.parse(JSON.stringify(res));
              if (clean) {
                cloudBatchPatch[v.vid_id] = clean;
                cloudBatchIds.push(v.vid_id);
                aiCloudSyncState.pendingIds.add(v.vid_id);
              }
            }
            aiBatchState.done = idx + j + 1;
            updateAiBatchProgressDom();
          }
          // Push entire chunk to Firebase in ONE single .update() call instead of 8 separate .set() storms!
          if (cloudBatchIds.length > 0 && isCloudActive && cloudDb) {
            cloudDb.ref('aiStoryCache').update(cloudBatchPatch).then(() => {
              cloudBatchIds.forEach(id => aiCloudSyncState.pendingIds.delete(id));
              aiCloudSyncState.lastError = '';
            }).catch(err => {
              aiCloudSyncState.lastError = (err && (err.code || err.message)) || 'Lỗi ghi cụm Cloud';
            });
          }
          updateStoryHubBadge();
          refreshCurrentRepoAiScanChips();
          idx += stepCount;
          if (idx < targets.length && !aiBatchState.stopRequested && !aiBatchState.stoppedByQuota) {
            await sleepAiMs(900);
          }
          continue;
        }
      } catch (chunkErr) {
        if (chunkErr && (chunkErr.abortBatchForQuota || chunkErr.isAborted)) break;
        aiBatchState.errorCount += chunkEntries.length;
        appendAiBatchLog(`⚠️ Lỗi cụm ${idx + 1}–${idx + stepCount} (chưa đánh dấu, đợt sau sẽ tự quét lại): ${chunkErr.message || chunkErr}`, 'err', { code: chunkErr.httpStatus });
        aiBatchState.done = idx + stepCount;
        updateAiBatchProgressDom();
        idx += stepCount;
        continue;
      }
    }

    // Single-video scan path (Direct Video mode, packSize === 1, or single remaining video / parse fallback)
    for (let j = 0; j < chunkEntries.length; j++) {
      if (aiBatchState.stopRequested || aiBatchState.stoppedByQuota) break;
      const v = chunkEntries[j].video;
      aiBatchState.currentLabel = `[${idx + j + 1}/${targets.length}] ${v.title}`;
      updateAiBatchProgressDom();

      try {
        const ctx = await fetchVideoContextForAiScan(v);
        const scanArgs = {
          vidId: v.vid_id,
          title: v.title || '',
          channel: v.channel || '',
          description: ctx.description,
          comments: ctx.comments,
          ownerChannelId: ctx.ownerChannelId,
          seconds: v.seconds || 0,
          mode: aiBatchState.mode
        };
        const res = await runGeminiWithQuotaGuard(
          () => window.HyuAiScanner.scanVideoWithGemini(scanArgs),
          `Video ${v.vid_id}`
        );
        if (res) recordOneVideoOutcome(v, res, false);
      } catch (err) {
        if (err && (err.abortBatchForQuota || err.isAborted)) break;
        aiBatchState.errorCount++;
        appendAiBatchLog(`⚠️ Lỗi tạm video ${v.vid_id} (chưa đánh dấu, đợt sau sẽ tự quét lại): ${err.message || err}`, 'err', { vidId: v.vid_id, code: err.httpStatus });
      }

      aiBatchState.done = idx + j + 1;
      updateAiBatchProgressDom();
      updateStoryHubBadge();
      refreshCurrentRepoAiScanChips();

      if (idx + j + 1 < targets.length && !aiBatchState.stopRequested && !aiBatchState.stoppedByQuota) {
        await sleepAiMs(aiBatchState.mode === 'video' ? 1400 : 800);
      }
    }
    idx += stepCount;
  }

  aiBatchState.running = false;
  aiBatchState.paused = false;
  if (window.HyuAiScanner && typeof window.HyuAiScanner.flushStorage === 'function') {
    await window.HyuAiScanner.flushStorage();
  }
  aiBatchState.currentLabel = aiBatchState.stoppedByQuota
    ? `🛑 Tạm dừng do hết hạn mức ngày: đã lưu ${aiBatchState.verifiedCount} tên truyện & đánh dấu ${aiBatchState.verifiedCount + aiBatchState.rejectedCount} video`
    : `Hoàn tất: ${aiBatchState.verifiedCount} tên truyện xác thực • ${aiBatchState.rejectedCount} đã loại & đánh dấu • ${aiBatchState.errorCount} lỗi tạm (sẽ quét lại đợt sau)`;
  renderAiScannerModal();
  updateStoryHubBadge();
  refreshCurrentRepoAiScanChips();
  if (currentRepo === 'story_hub') renderStoryHubPage();
  else if (currentRepo && repoMeta[currentRepo] && repoMeta[currentRepo].type === 'video') renderCurrentRepo();
  showToast(
    aiBatchState.stoppedByQuota
      ? `🛑 Đã tự dừng vì hết quota ngày — giữ trọn ${aiBatchState.verifiedCount} tên truyện đã quét!`
      : `🤖 Quét AI xong: giữ lại ${aiBatchState.verifiedCount} tên truyện & tự đánh dấu ${aiBatchState.verifiedCount + aiBatchState.rejectedCount} video để không quét lặp!`,
    aiBatchState.stoppedByQuota ? '⚠️' : '📚'
  );
}

function togglePauseBatchAiScan() {
  if (!aiBatchState.running) return;
  aiBatchState.paused = !aiBatchState.paused;
  appendAiBatchLog(aiBatchState.paused ? '⏸️ Đã tạm dừng quét.' : '▶️ Tiếp tục quét...', 'info');
  renderAiScannerModal();
}

function stopBatchAiScan() {
  if (!aiBatchState.running) return;
  aiBatchState.stopRequested = true;
  aiBatchState.paused = false;
  if (window.HyuAiScanner && typeof window.HyuAiScanner.abortActiveRequests === 'function') {
    window.HyuAiScanner.abortActiveRequests();
  }
  updateAiBatchProgressDom();
}

function updateAiBatchProgressDom() {
  const pct = aiBatchState.total > 0 ? Math.round((aiBatchState.done / aiBatchState.total) * 100) : 0;
  const fill = document.getElementById('aiProgressFill');
  if (fill) fill.style.width = `${pct}%`;
  const lbl = document.getElementById('aiProgressLabel');
  if (lbl) lbl.innerText = `${aiBatchState.done} / ${aiBatchState.total} (${pct}%) — ✅ ${aiBatchState.verifiedCount} xác thực • ⏭️ ${aiBatchState.rejectedCount} loại • ⚠️ ${aiBatchState.errorCount} lỗi`;
  const cur = document.getElementById('aiProgressCurrent');
  if (cur) cur.innerText = aiBatchState.currentLabel || '';
}

function renderAiScannerModal() {
  const body = document.getElementById('aiScannerModalBody');
  if (!body || !window.HyuAiScanner) return;
  const cfg = window.HyuAiScanner.getConfig();
  const configured = window.HyuAiScanner.isConfigured();
  const allAiMap = window.HyuAiScanner.getAllAiResults();
  const aiCount = Object.keys(allAiMap).length;
  const verifiedAiCount = Object.values(allAiMap).filter(x => x && x.verified).length;
  // Prune any stale pending Cloud IDs that were cleared locally
  for (const pid of Array.from(aiCloudSyncState.pendingIds)) {
    if (!allAiMap[pid]) aiCloudSyncState.pendingIds.delete(pid);
  }
  const pct = aiBatchState.total > 0 ? Math.round((aiBatchState.done / aiBatchState.total) * 100) : 0;

  const allScopeSum = window.HyuAiScanner.getRepoScanSummary(getTargetVideosForAiScope('all'));
  const videoRepoOptions = getContentRepoKeys()
    .filter(k => repoMeta[k] && repoMeta[k].type === 'video')
    .map(k => {
      const s = window.HyuAiScanner.getRepoScanSummary(getRepoData(k));
      return `<option value="${escapeAttr(k)}" ${aiBatchState.targetRepo === k ? 'selected' : ''}>📂 ${escapeHtml(repoMeta[k].name)} (còn ${s.unscanned} chưa quét / ${s.total})</option>`;
    })
    .join('');

  const modelLabelMap = {
    'gemini-3.5-flash-lite': 'Gemini 3.5 Flash-Lite (Mới nhất • Siêu nhanh & Xem Video)',
    'gemini-3.5-flash': 'Gemini 3.5 Flash (Mới nhất • Chính xác cao)',
    'gemini-3-flash-preview': 'Gemini 3 Flash Preview',
    'gemini-3-flash': 'Gemini 3 Flash',
    'gemini-2.5-flash-lite': 'Gemini 2.5 Flash-Lite'
  };
  const modelChoices = window.HyuAiScanner.getAvailableModels
    ? window.HyuAiScanner.getAvailableModels()
    : ['gemini-3.5-flash-lite', 'gemini-3-flash-preview', 'gemini-2.5-flash-lite'];
  const modelOptionsHtml = modelChoices.map(m =>
    `<option value="${escapeAttr(m)}" ${cfg.model === m ? 'selected' : ''}>${escapeHtml(modelLabelMap[m] || m)}</option>`
  ).join('');

  const qStatus = window.HyuAiScanner.getQuotaStatus ? window.HyuAiScanner.getQuotaStatus() : { totalReqToday: 0, activeModel: cfg.model, exhausted: {}, isActiveExhausted: false };
  const storageHealth = window.HyuAiScanner.getStorageHealth
    ? window.HyuAiScanner.getStorageHealth()
    : { engine: 'localStorage', idbAvailable: false, idbHydrated: true, localStorageQuotaHit: false };
  const pendingCloudCount = aiCloudSyncState.pendingIds.size;
  const cloudBadgeText = aiCloudSyncState.syncing
    ? '<span style="color:var(--accent-amber);">☁️ Đang đồng bộ lên Cloud...</span>'
    : (aiCloudSyncState.lastError
        ? `<span style="color:var(--accent-danger);">⚠️ Cloud lỗi (${escapeHtml(aiCloudSyncState.lastError)}) — vẫn an toàn trong máy</span>`
        : (pendingCloudCount > 0
            ? `<span style="color:var(--accent-amber);">☁️ Còn ${pendingCloudCount} video chờ đẩy Cloud</span>`
            : (aiCloudSyncState.hydrated
                ? `<span style="color:var(--accent-emerald);">☁️ Cloud đã sao lưu: ${aiCloudSyncState.cloudCount} video</span>`
                : `<span style="color:var(--dc-text-muted);">☁️ Đang kết nối Cloud...</span>`)));
  const showCloudSyncBtn = isCloudActive && !aiBatchState.running && !aiCloudSyncState.syncing && (pendingCloudCount > 0 || (aiCloudSyncState.hydrated && aiCount > aiCloudSyncState.cloudCount));
  const storageEngineTag = storageHealth.engine === 'indexeddb'
    ? '💾 <strong style="color:var(--accent-emerald);">IndexedDB (không giới hạn)</strong>'
    : '💾 localStorage';
  const exhaustedList = Object.entries(qStatus.exhausted || {});
  const quotaBannerHtml = (aiBatchState.stoppedByQuota || qStatus.isActiveExhausted)
    ? `<div style="margin-top:8px; padding:8px 11px; border-radius:7px; background:rgba(239,68,68,0.14); border:1px solid rgba(239,68,68,0.42); color:var(--accent-danger); font-size:0.76rem; line-height:1.45;">
        🛑 <strong>Hạn mức miễn phí trong ngày:</strong> ${escapeHtml(aiBatchState.quotaStopMessage || `Model ${qStatus.activeModel} đã hết hạn mức hôm nay (${qStatus.exhausted[qStatus.activeModel]?.retryAfterText ? 'reset sau ' + qStatus.exhausted[qStatus.activeModel].retryAfterText : 'hãy thử model khác hoặc đổi API Key'}).`)}
      </div>`
    : `<div style="margin-top:8px; font-size:0.75rem; color:var(--dc-text-sub); display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap;">
        <span>📊 Hôm nay đã gọi: <strong style="color:var(--ink-primary);">${qStatus.totalReqToday}</strong> lượt • Model: <strong style="color:var(--accent-success, #23a55a);">${escapeHtml(cfg.model)}</strong>${exhaustedList.length ? ` • <span style="color:var(--accent-warning, #d0a215);">Hết quota ngày: ${exhaustedList.map(([m, info]) => `${escapeHtml(m)} (reset ${escapeHtml(info.retryAfterText || 'sau')})`).join(', ')}</span>` : ''}</span>
      </div>`;

  const errLogCount = aiBatchState.logs.filter(l => l.kind === 'err').length;
  const okLogCount = aiBatchState.logs.filter(l => l.kind === 'ok').length;
  const visibleLogs = getFilteredAiScannerLogs();

  body.innerHTML = `
    <div style="padding-right:32px; margin-bottom:14px;">
      <div style="font-family:var(--font-display); font-size:1.35rem; font-weight:800; color:var(--ink-primary); margin-bottom:4px;">
        🤖 AI Quét &amp; Xác Thực Tên Truyện (Google Gemini)
      </div>
      <div style="font-size:0.84rem; color:var(--dc-text-sub); line-height:1.45;">
        Tự động đọc <strong>Mô tả + Bình luận YouTube</strong> và <strong>Xem trực tiếp Video</strong>, sau đó kiểm chứng 2 lớp (chỉ giữ lại tên truyện thật, loại bỏ tiêu đề câu view) và tự gom vào <strong style="color:var(--ink-primary);">📖 Kho Tổng Hợp Truyện</strong>.
      </div>
    </div>

    <!-- Step 1: Private Gemini API Key (localStorage ONLY!) -->
    <div class="ai-scanner-card ${configured ? 'is-ready' : ''}">
      <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; margin-bottom:8px;">
        <div style="display:flex; align-items:center; gap:8px;">
          <strong style="color:var(--ink-primary); font-size:0.9rem;">🔑 Gemini API Key (Miễn phí)</strong>
          <span class="yt-bridge-status-pill ${configured ? 'connected' : ''}">${configured ? '● Đã kết nối' : '○ Chưa nhập'}</span>
        </div>
        <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer" style="font-size:0.78rem; color:var(--primary); text-decoration:underline; font-weight:600;">
          Lấy Key miễn phí tại Google AI Studio ↗
        </a>
      </div>
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        <input type="password" id="aiGeminiKeyInput" class="repo-form-input" style="flex:1; min-width:220px; padding:8px 11px; font-size:0.84rem;" placeholder="Dán Gemini API Key (AIza...) — chỉ lưu bảo mật trên máy này" value="${escapeAttr(cfg.apiKey)}">
        <button type="button" class="btn-action-hero highlight" id="btnSaveTestGeminiKey" style="padding:8px 14px; font-size:0.8rem;" onclick="saveAndTestGeminiApiKey()">✅ Lưu &amp; Kiểm Tra</button>
        ${configured ? `<button type="button" class="btn-action-hero" style="padding:8px 11px; font-size:0.78rem;" onclick="clearSavedGeminiApiKey()" title="Xóa Key khỏi máy này">🗑️</button>` : ''}
      </div>
      <div id="aiGeminiKeyStatus" style="font-size:0.76rem; color:var(--dc-text-muted); margin-top:6px; line-height:1.5;">
        🔒 API Key chỉ lưu bảo mật trên máy này (không tải lên Firebase). Đã lưu bền vững trong ${storageEngineTag}: <strong style="color:var(--ink-primary);">${aiCount}</strong> video (<strong style="color:var(--accent-success, #23a55a);">${verifiedAiCount}</strong> tên truyện thật) • ${cloudBadgeText}
        ${showCloudSyncBtn ? ` <button type="button" class="modal-story-mini-btn" id="btnSyncAiCloudNow" style="margin-left:6px; padding:2px 8px; font-size:0.72rem;" onclick="syncLocalAiCacheToCloud(null, false)">☁️ Đồng bộ Cloud ngay</button>` : ''}
      </div>
      ${quotaBannerHtml}
    </div>

    <!-- Step 2: Scan Mode & Scope -->
    <div class="ai-scanner-card">
      <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap;">
        <strong style="color:var(--ink-primary); font-size:0.88rem;">🎯 Chọn Chế Độ Quét AI</strong>
        <label style="display:flex; align-items:center; gap:6px; font-size:0.78rem; color:var(--dc-text-sub); cursor:pointer;">
          <input type="checkbox" id="aiAutoModalToggle" ${cfg.autoModalScan ? 'checked' : ''} onchange="handleAiBatchSettingChange()" style="accent-color:var(--dc-blurple);">
          <span>Tự quét bằng AI khi mở từng video chưa có tên</span>
        </label>
      </div>

      <div class="ai-mode-grid">
        <button type="button" class="ai-mode-card ${aiBatchState.mode === 'smart' ? 'active' : ''}" onclick="selectAiScanMode('smart')">
          <strong>⚡ Thông minh (Khuyên dùng)</strong>
          <span>Quét Mô tả + Bình luận trước. Nếu chưa chắc chắn, AI tự động xem trực tiếp video YouTube!</span>
        </button>
        <button type="button" class="ai-mode-card ${aiBatchState.mode === 'text' ? 'active' : ''}" onclick="selectAiScanMode('text')">
          <strong>📝 Chỉ Mô tả &amp; Bình luận</strong>
          <span>Siêu nhanh, siêu tiết kiệm quota — đọc kỹ comment chủ kênh &amp; trả lời "xin tên".</span>
        </button>
        <button type="button" class="ai-mode-card ${aiBatchState.mode === 'video' ? 'active' : ''}" onclick="selectAiScanMode('video')">
          <strong>🎬 Xem Trực Tiếp Video</strong>
          <span>Gemini xem thẳng hình ảnh + nghe giọng đọc ${cfg.videoClipSec}s đầu của video YouTube + Bình luận!</span>
        </button>
      </div>

      <div style="display:grid; grid-template-columns:repeat(2, minmax(0, 1fr)); gap:8px; margin-top:12px;">
        <div>
          <label style="display:block; font-size:0.73rem; color:var(--dc-text-muted); margin-bottom:4px;">Kho cần quét:</label>
          <select id="aiScanRepoSelect" class="select-styled" style="width:100%;" onchange="handleAiTargetRepoChange(this.value)" ${aiBatchState.running ? 'disabled' : ''}>
            <option value="all" ${aiBatchState.targetRepo === 'all' ? 'selected' : ''}>🌐 Tất cả kho video (còn ${allScopeSum.unscanned} chưa quét / ${allScopeSum.total})</option>
            ${videoRepoOptions}
          </select>
        </div>
        <div>
          <label style="display:block; font-size:0.73rem; color:var(--dc-text-muted); margin-bottom:4px;">Số video mỗi đợt:</label>
          <select id="aiScanLimitSelect" class="select-styled" style="width:100%;" onchange="handleAiBatchSettingChange()" ${aiBatchState.running ? 'disabled' : ''}>
            <option value="10" ${aiBatchState.limit === 10 ? 'selected' : ''}>10 video</option>
            <option value="25" ${aiBatchState.limit === 25 ? 'selected' : ''}>25 video (Gợi ý)</option>
            <option value="50" ${aiBatchState.limit === 50 ? 'selected' : ''}>50 video</option>
            <option value="100" ${aiBatchState.limit === 100 ? 'selected' : ''}>100 video</option>
            <option value="250" ${aiBatchState.limit === 250 ? 'selected' : ''}>250 video</option>
            <option value="0" ${aiBatchState.limit === 0 ? 'selected' : ''}>Tất cả video chưa quét</option>
          </select>
        </div>
        <div>
          <label style="display:block; font-size:0.73rem; color:var(--dc-text-muted); margin-bottom:4px;">Model Gemini (tự cập nhật theo Key):</label>
          <select id="aiGeminiModelSelect" class="select-styled" style="width:100%;" onchange="handleAiBatchSettingChange()" ${aiBatchState.running ? 'disabled' : ''}>
            ${modelOptionsHtml}
          </select>
        </div>
        <div>
          <label style="display:block; font-size:0.73rem; color:var(--dc-text-muted); margin-bottom:4px;">Đoạn video AI xem (khi xem trực tiếp):</label>
          <select id="aiVideoClipSecSelect" class="select-styled" style="width:100%;" onchange="handleAiBatchSettingChange()" ${aiBatchState.running ? 'disabled' : ''}>
            <option value="60" ${cfg.videoClipSec === 60 ? 'selected' : ''}>60 giây đầu (Nhanh)</option>
            <option value="120" ${cfg.videoClipSec === 120 ? 'selected' : ''}>120 giây đầu (Chuẩn)</option>
            <option value="180" ${cfg.videoClipSec === 180 ? 'selected' : ''}>180 giây đầu (Kỹ)</option>
          </select>
        </div>
        <div style="grid-column: 1 / -1;">
          <label style="display:block; font-size:0.73rem; color:var(--dc-text-muted); margin-bottom:4px;">Gom video mỗi lượt gọi AI (Tiết kiệm Quota):</label>
          <select id="aiScanPackSizeSelect" class="select-styled" style="width:100%;" onchange="handleAiBatchSettingChange()" ${aiBatchState.running ? 'disabled' : ''}>
            <option value="8" ${aiBatchState.packSize === 8 ? 'selected' : ''}>⚡ Gom 8 video / 1 lượt (~4,000 video/ngày miễn phí!)</option>
            <option value="5" ${aiBatchState.packSize === 5 ? 'selected' : ''}>⚡ Gom 5 video / 1 lượt (Ổn định cao)</option>
            <option value="1" ${aiBatchState.packSize === 1 ? 'selected' : ''}>🎯 Quét riêng từng video (1 video / 1 lượt)</option>
          </select>
        </div>
      </div>

      <div class="ai-scan-summary-strip" id="aiScanSummaryStrip">
        ${buildAiScanSummaryStripHtml(aiBatchState.targetRepo)}
      </div>

      <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; margin-top:12px;">
        <label style="display:flex; align-items:center; gap:7px; font-size:0.8rem; color:var(--dc-text-sub); cursor:pointer;">
          <input type="checkbox" id="aiScanSkipChecked" ${aiBatchState.skipScanned ? 'checked' : ''} onchange="handleAiBatchSettingChange()" ${aiBatchState.running ? 'disabled' : ''} style="accent-color:var(--dc-blurple);">
          <span>Tự động bỏ qua video đã quét / đã ghim (không quét lặp)</span>
        </label>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          ${!aiBatchState.running ? `
            <button type="button" class="btn-action-hero" onclick="runQuickStoryHubAggregation()">⚡ Tổng Hợp Nhanh</button>
            <button type="button" class="btn-action-hero highlight" id="btnStartBatchAiScan" onclick="startBatchAiScan()">🚀 Bắt Đầu Quét AI</button>
          ` : `
            <button type="button" class="btn-action-hero" onclick="togglePauseBatchAiScan()">${aiBatchState.paused ? '▶️ Tiếp Tục' : '⏸️ Tạm Dừng'}</button>
            <button type="button" class="btn-action-hero btn-danger-hero" onclick="stopBatchAiScan()">⏹️ Dừng</button>
          `}
        </div>
      </div>
    </div>

    <!-- Step 3: Live Progress & Log -->
    <div class="ai-scanner-card" style="margin-bottom:0;">
      <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap;">
        <strong style="color:var(--ink-primary); font-size:0.84rem;" id="aiProgressLabel">
          ${aiBatchState.total > 0 ? `${aiBatchState.done} / ${aiBatchState.total} (${pct}%) — ✅ ${aiBatchState.verifiedCount} xác thực • ⏭️ ${aiBatchState.rejectedCount} loại • ⚠️ ${aiBatchState.errorCount} lỗi` : 'Sẵn sàng quét & gom tên truyện'}
        </strong>
        <button type="button" class="modal-story-mini-btn" onclick="closeAiScannerModal(); switchRepo('story_hub');">📖 Mở Kho Tổng Hợp Truyện ↗</button>
      </div>
      <div class="ai-progress-track"><div class="ai-progress-fill" id="aiProgressFill" style="width:${pct}%;"></div></div>
      <div id="aiProgressCurrent" style="font-size:0.75rem; color:var(--dc-text-muted); margin-bottom:8px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
        ${escapeHtml(aiBatchState.currentLabel || 'Bấm "🚀 Bắt Đầu Quét AI" để bắt đầu.')}
      </div>
      <div style="display:flex; align-items:center; justify-content:space-between; gap:6px; flex-wrap:wrap; margin-bottom:7px;">
        <div style="display:flex; align-items:center; gap:5px; flex-wrap:wrap;">
          <button type="button" class="modal-story-mini-btn ai-log-filter-btn ${aiBatchState.logFilter === 'all' ? 'active' : ''}" data-kind="all" onclick="setAiLogFilter('all')">Tất cả (<span id="aiLogCountAll">${aiBatchState.logs.length}</span>)</button>
          <button type="button" class="modal-story-mini-btn ai-log-filter-btn ${aiBatchState.logFilter === 'ok' ? 'active' : ''}" data-kind="ok" onclick="setAiLogFilter('ok')">✅ Xác thực (${okLogCount})</button>
          <button type="button" class="modal-story-mini-btn ai-log-filter-btn ${aiBatchState.logFilter === 'err' ? 'active' : ''}" data-kind="err" onclick="setAiLogFilter('err')" style="${errLogCount > 0 ? 'border-color:rgba(239,68,68,0.45); color:var(--accent-danger);' : ''}">⚠️ Chỉ lỗi (<span id="aiLogCountErr">${errLogCount}</span>)</button>
          <button type="button" class="modal-story-mini-btn ai-log-filter-btn ${aiBatchState.logFilter === 'skip' ? 'active' : ''}" data-kind="skip" onclick="setAiLogFilter('skip')">⏭️ Loại</button>
        </div>
        <div style="display:flex; align-items:center; gap:5px; flex-wrap:wrap;">
          <button type="button" class="modal-story-mini-btn" id="btnCopyAiLogs" onclick="copyAiScannerLogs(false)" title="Copy toàn bộ nhật ký kèm trạng thái Quota">📋 Copy Log</button>
          <button type="button" class="modal-story-mini-btn" id="btnDownloadAiLogs" onclick="downloadAiScannerLogs()" title="Tải file .txt lưu nhật ký chẩn đoán lỗi vĩnh viễn">💾 Tải Log (.txt)</button>
          <button type="button" class="modal-story-mini-btn" id="btnClearAiLogs" onclick="clearAiScannerLogs()" title="Xóa sạch lịch sử log đã lưu">🗑️</button>
        </div>
      </div>
      <div class="ai-scanner-log" id="aiScannerLogBox">
        ${visibleLogs.length > 0
          ? visibleLogs.map(l => `<div class="ai-log-row ${l.kind}">[${l.ts}] ${escapeHtml(l.text)}</div>`).join('')
          : '<div class="ai-log-row info">Chưa có nhật ký quét nào được lưu.</div>'}
      </div>
    </div>
  `;
}

// Initialization
renderSidebarRepos();
initDesktopSidebarCollapseAndFlyout();
updateNavBadges();
switchRepo(currentRepo);
hydrateReposFromIdb();
if (window.HyuAiScanner && typeof window.HyuAiScanner.onHydrated === 'function') {
  window.HyuAiScanner.onHydrated(info => {
    refreshAllAiScanDependentUi(Boolean(info && (info.added > 0 || info.updated > 0)));
  });
}
listenToCloudRepos();
initFirebaseAuthListener();
initAutoSyncEngine();
initChannelRailLiveEngine();
ensureDefaultReposLoaded(true);

// Wrap native Android / Mobile back handler once pwa-manager.js loads so Cinema dropdown, drawers & Long-Search modals close cleanly
(function bindCinemaNativeBackBridge() {
  const wrap = () => {
    const orig = window.hyuHandleNativeBack;
    if (typeof orig !== 'function' || orig._hyuCinemaWrapped) return;
    const wrapped = function cinemaAwareNativeBack() {
      // If Video Detail modal was opened on top of Long Search, close Video Detail first via orig()
      const vidOv = document.getElementById('modalVideoOverlay');
      if (vidOv && vidOv.classList.contains('active')) {
        return orig();
      }
      const batchOv = document.getElementById('channelBatchAddModalOverlay');
      if (batchOv && batchOv.classList.contains('active')) {
        if (window.HyuChannelBatch && typeof window.HyuChannelBatch.close === 'function') {
          window.HyuChannelBatch.close();
        } else {
          batchOv.classList.remove('active');
          if (!document.querySelector('.modal-overlay.active')) document.body.style.overflow = '';
        }
        return true;
      }
      const lsOv = document.getElementById('longSearchModalOverlay');
      if (lsOv && lsOv.classList.contains('active')) {
        if (window.HyuLongSearch && typeof window.HyuLongSearch.close === 'function') {
          window.HyuLongSearch.close();
        } else {
          lsOv.classList.remove('active');
          if (!document.querySelector('.modal-overlay.active')) document.body.style.overflow = '';
        }
        return true;
      }
      const dd = document.getElementById('cinemaReposDropdown');
      if (dd && dd.classList.contains('open')) {
        closeCinemaRepoDropdown();
        return true;
      }
      const rail = document.getElementById('channelRail');
      if (rail && (rail.classList.contains('drawer-open') || rail.classList.contains('mobile-open'))) {
        closeChannelRailDrawer();
        return true;
      }
      const sb = document.getElementById('mainSidebar');
      if (sb && (sb.classList.contains('open') || sb.classList.contains('mobile-open'))) {
        closeMobileSidebar();
        return true;
      }
      return orig();
    };
    wrapped._hyuCinemaWrapped = true;
    window.hyuHandleNativeBack = wrapped;
    if (window.HyuPWA) window.HyuPWA.handleNativeBack = wrapped;
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => setTimeout(wrap, 0), { once: true });
  } else {
    setTimeout(wrap, 0);
  }
})();

// ================== SAFE BRIDGE API FOR LONG-SEARCH & BATCH-IMPORT MODULES ==================
window.HyuVaultApi = {
  getRepoData: (k) => getRepoData(k),
  saveRepoData: (k, d, s) => saveRepoData(k, d, s),
  getRepoMeta: () => repoMeta,
  getContentRepoKeys: () => getContentRepoKeys(),
  buildSavedVideoMatcher: () => buildSavedVideoMatcher(),
  ytApiFetchPublic: (ep, params) => ytApiFetchPublic(ep, params),
  normalizeLiveYouTubeVideo: (v, ch) => normalizeLiveYouTubeVideo(v, ch),
  fetchChannelLiveUploads: (ch, opts) => fetchChannelLiveUploads(ch, opts),
  getEffectiveLiveSaveTargetRepo: () => getEffectiveLiveSaveTargetRepo(),
  setLiveSaveTargetRepo: (k) => { liveSaveTargetRepo = k; },
  getChannelDirCache: () => channelDirCache,
  getLiveChannelVideosCache: () => liveChannelVideosCache,
  getLiveVideoObjLookup: () => liveVideoObjLookup,
  getDeletedItemIdsByRepo: () => deletedItemIdsByRepo,
  saveDeletedItemIdsToStorageAndCloud: () => saveDeletedItemIdsToStorageAndCloud(),
  openVideoModal: (v, rank) => openVideoModal(v, rank),
  openLiveChannelView: (chName, chId) => openLiveChannelView(chName, chId),
  showToast: (msg, icon) => showToast(msg, icon),
  escapeHtml: (s) => escapeHtml(s),
  escapeAttr: (s) => escapeAttr(s),
  safeHttpUrl: (u, fb) => safeHttpUrl(u, fb),
  refreshYtUnsyncedUi: () => typeof refreshYtUnsyncedUi === 'function' && refreshYtUnsyncedUi(),
  autoPushSavedVideoToYouTube: (rk, vid, opts) => typeof autoPushSavedVideoToYouTube === 'function' && autoPushSavedVideoToYouTube(rk, vid, opts),
  renderChannelRail: () => typeof renderChannelRail === 'function' && renderChannelRail(),
  renderActiveChannelPanel: () => typeof renderActiveChannelPanel === 'function' && renderActiveChannelPanel(),
  getActiveLiveChannelName: () => activeLiveChannelName,
  hasYouTubeApiReady: () => Boolean(ytPublicApiKey || (typeof hasValidYouTubeToken === 'function' && hasValidYouTubeToken()) || (typeof firebaseConfig !== 'undefined' && firebaseConfig.apiKey))
};
