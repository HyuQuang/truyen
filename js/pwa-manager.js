/* ==========================================================================
   HYU MULTIVERSE — PWA APP INSTALLER, APK DOWNLOAD HUB & NATIVE BACK BRIDGE
   - Registers Service Worker (./sw.js) for installability & offline support
   - Captures beforeinstallprompt for 1-click native App install (Android/PC)
   - Detects iOS Safari, Android, Desktop, Standalone PWA & Native Android APK
   - Provides 📲 Cài Đặt App & Tải APK modal + Android hardware back bridge
   ========================================================================== */
(function () {
  const APK_LATEST_URL = 'https://github.com/HyuQuang/truyen/releases/latest/download/HyuMultiverse.apk';
  const APK_RELEASES_URL = 'https://github.com/HyuQuang/truyen/releases';

  let deferredInstallPrompt = null;
  let swRegistration = null;
  let swState = 'checking'; // 'checking' | 'ready' | 'unsupported' | 'error'
  let updateAvailable = false;

  function isNativeAndroidApk() {
    return /HyuMultiverseAndroid/i.test(navigator.userAgent || '');
  }

  function isStandaloneApp() {
    if (isNativeAndroidApk()) return true;
    const mql = window.matchMedia && window.matchMedia('(display-mode: standalone)').matches;
    const iosStandalone = Boolean(window.navigator && window.navigator.standalone);
    return Boolean(mql || iosStandalone);
  }

  function getPlatformInfo() {
    const ua = navigator.userAgent || '';
    const isIOS = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isAndroid = /Android/i.test(ua);
    const isMobile = isIOS || isAndroid || window.innerWidth <= 900;
    return {
      isIOS,
      isAndroid,
      isMobile,
      isNativeApk: isNativeAndroidApk(),
      isStandalone: isStandaloneApp(),
      canOneTapInstall: Boolean(deferredInstallPrompt),
      swState,
      updateAvailable
    };
  }

  function updateInstallUiBadges() {
    const info = getPlatformInfo();
    const sidebarSub = document.getElementById('pwaSidebarSub');
    const sidebarBadge = document.getElementById('pwaSidebarBadge');
    const mobileBtn = document.getElementById('btnMobileInstallApp');
    const topbarBtn = document.getElementById('btnTopbarInstallApp');

    if (info.isNativeApk) {
      if (sidebarSub) sidebarSub.textContent = 'Đang chạy App Android APK';
      if (sidebarBadge) sidebarBadge.textContent = 'APK ✓';
      if (mobileBtn) mobileBtn.style.display = 'none';
      if (topbarBtn) topbarBtn.style.display = 'none';
    } else if (info.isStandalone) {
      if (sidebarSub) sidebarSub.textContent = 'Đang chạy chế độ App';
      if (sidebarBadge) sidebarBadge.textContent = 'APP ✓';
      if (mobileBtn) mobileBtn.style.display = 'none';
      if (topbarBtn) topbarBtn.style.display = 'none';
    } else if (info.canOneTapInstall) {
      if (sidebarSub) sidebarSub.textContent = 'Sẵn sàng cài 1 chạm!';
      if (sidebarBadge) sidebarBadge.textContent = 'CÀI';
      if (mobileBtn) mobileBtn.style.display = 'inline-flex';
      if (topbarBtn) topbarBtn.style.display = 'inline-flex';
    } else {
      if (sidebarSub) sidebarSub.textContent = 'PWA 1 chạm & File .APK';
      if (sidebarBadge) sidebarBadge.textContent = 'APP';
      if (mobileBtn) mobileBtn.style.display = 'inline-flex';
      if (topbarBtn) topbarBtn.style.display = 'inline-flex';
    }

    if (document.getElementById('pwaInstallModalOverlay')?.classList.contains('active')) {
      renderPwaInstallModal();
    }
  }

  async function triggerOneTapInstall() {
    if (!deferredInstallPrompt) {
      openPwaInstallModal();
      return { outcome: 'manual' };
    }
    try {
      deferredInstallPrompt.prompt();
      const choice = await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
      updateInstallUiBadges();
      if (choice && choice.outcome === 'accepted') {
        if (typeof showToast === 'function') {
          showToast('🎉 Đang cài đặt App Hyu Multiverse lên thiết bị của bạn!', '📲');
        }
      }
      return choice || { outcome: 'dismissed' };
    } catch (e) {
      return { outcome: 'error' };
    }
  }

  async function checkForAppUpdate() {
    if (!swRegistration) {
      if (typeof showToast === 'function') showToast('ℹ️ Bạn đang dùng phiên bản web mới nhất!', '✅');
      return false;
    }
    try {
      await swRegistration.update();
      if (swRegistration.waiting) {
        swRegistration.waiting.postMessage({ type: 'SKIP_WAITING' });
        if (typeof showToast === 'function') showToast('🔄 Đã có bản mới — đang tải lại App...', '✨');
        setTimeout(() => window.location.reload(), 650);
        return true;
      }
      if (typeof showToast === 'function') showToast('✅ App Hyu Multiverse đã ở phiên bản mới nhất!', '📲');
      return false;
    } catch (e) {
      if (typeof showToast === 'function') showToast('⚠️ Không thể kiểm tra cập nhật lúc này (kiểm tra mạng).', '⚠️');
      return false;
    }
  }

  function renderPwaInstallModal() {
    const body = document.getElementById('pwaInstallModalBody');
    if (!body) return;
    const info = getPlatformInfo();
    const idbOk = Boolean(window.HyuIdbStore && window.HyuIdbStore.isAvailable());
    const aiSavedCount = window.HyuAiScanner ? Object.keys(window.HyuAiScanner.getAllAiResults()).length : 0;

    let pwaActionHtml = '';
    if (info.isNativeApk) {
      pwaActionHtml = `<div class="pwa-status-pill is-ok">✅ Bạn đang sử dụng App Android APK gốc — mọi bản cập nhật web tự động đồng bộ!</div>`;
    } else if (info.isStandalone) {
      pwaActionHtml = `<div class="pwa-status-pill is-ok">✅ Đã cài &amp; đang chạy ở chế độ App độc lập (không thanh địa chỉ)!</div>`;
    } else if (info.canOneTapInstall) {
      pwaActionHtml = `
        <button type="button" class="btn-action-hero highlight" id="btnPwaInstallNow" style="width:100%; justify-content:center; padding:11px 16px; font-size:0.9rem;" onclick="HyuPWA.triggerOneTapInstall()">
          📲 Cài Đặt App Ngay (1 Chạm — Miễn Phí)
        </button>
      `;
    } else if (info.isIOS) {
      pwaActionHtml = `
        <div class="pwa-step-box">
          <strong>📱 Hướng dẫn cài trên iPhone / iPad (Safari):</strong>
          <ol>
            <li>Bấm nút <strong>Chia sẻ (⬆️)</strong> ở thanh dưới cùng Safari.</li>
            <li>Cuộn xuống chọn <strong>"Thêm vào Màn hình chính" (Add to Home Screen)</strong> → bấm <strong>Thêm</strong>.</li>
          </ol>
        </div>
      `;
    } else {
      pwaActionHtml = `
        <div class="pwa-step-box">
          <strong>💻 / 📱 Cách cài App 1 chạm từ trình duyệt:</strong>
          <ol>
            <li><strong>Trên PC (Chrome / Edge):</strong> Bấm biểu tượng <strong>⊕ Cài đặt</strong> ngay bên phải thanh địa chỉ URL (hoặc menu <code>⋮</code> → <em>Lưu và chia sẻ → Cài đặt trang dưới dạng ứng dụng</em>).</li>
            <li><strong>Trên Android (Chrome):</strong> Bấm menu <code>⋮</code> góc phải trên → chọn <strong>"Cài đặt ứng dụng"</strong> hoặc <strong>"Thêm vào Màn hình chính"</strong>.</li>
          </ol>
        </div>
      `;
    }

    const swBadge = info.swState === 'ready'
      ? '<span style="color:var(--accent-success, #23a55a); font-weight:700;">● Sẵn sàng mở Offline</span>'
      : (info.swState === 'checking'
          ? '<span style="color:var(--accent-warning, #d0a215); font-weight:700;">● Đang kích hoạt...</span>'
          : '<span style="color:var(--dc-text-muted);">○ Chỉ chạy qua HTTPS</span>');

    body.innerHTML = `
      <div style="display:flex; align-items:center; gap:14px; padding-right:32px; margin-bottom:14px;">
        <img src="./icon-192.png" alt="Hyu Multiverse" style="width:56px; height:56px; border-radius:14px; border:1px solid var(--border-subtle); flex-shrink:0;">
        <div>
          <div style="font-family:var(--font-display); font-size:1.3rem; font-weight:800; color:var(--ink-primary);">
            📲 Cài Đặt App Hyu Multiverse
          </div>
          <div style="font-size:0.82rem; color:var(--dc-text-sub); line-height:1.45;">
            Dùng như ứng dụng thật (cửa sổ riêng, icon ngoài màn hình chính, mở được khi mất mạng &amp; tự đồng bộ Cloud).
          </div>
        </div>
      </div>

      <!-- Option 1: 1-Tap PWA Install (All Platforms) -->
      <div class="pwa-card is-primary">
        <div class="pwa-card-head">
          <div>
            <strong>⚡ Cách 1: Cài App 1 Chạm (PWA — Khuyên dùng)</strong>
            <div class="pwa-card-sub">Hoạt động trên Android, iPhone, Windows, Mac, Linux • Luôn tự động cập nhật bản mới nhất</div>
          </div>
          <span class="pwa-tag">MỌI THIẾT BỊ</span>
        </div>
        ${pwaActionHtml}
      </div>

      <!-- Option 2: Native Android APK -->
      <div class="pwa-card">
        <div class="pwa-card-head">
          <div>
            <strong>🤖 Cách 2: Tải File .APK Gốc Cho Điện Thoại Android</strong>
            <div class="pwa-card-sub">File <code>HyuMultiverse.apk</code> tự động build từ GitHub Actions — có màn hình xoay ngang full YouTube, nút Back thông minh &amp; giao diện Cotton Candy Clouds &amp; đồng bộ sáng/tối Android 15</div>
          </div>
          <span class="pwa-tag is-green">ANDROID .APK</span>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:10px;">
          <a href="${APK_LATEST_URL}" target="_blank" rel="noopener noreferrer" class="btn-action-hero highlight" id="btnDownloadAndroidApk" style="flex:1; min-width:0; white-space:normal; text-align:center; justify-content:center; text-decoration:none;">
            📦 Tải HyuMultiverse.apk (Bản Mới Nhất) ↗
          </a>
          <a href="${APK_RELEASES_URL}" target="_blank" rel="noopener noreferrer" class="btn-action-hero" style="justify-content:center; text-decoration:none;">
            📋 Xem Tất Cả Bản Phát Hành ↗
          </a>
        </div>
        <div id="apkReleaseStatusRow" style="font-size:0.74rem; color:var(--dc-text-sub); margin-top:8px; line-height:1.45;"></div>
        <div style="font-size:0.74rem; color:var(--dc-text-muted); margin-top:6px; line-height:1.45;">
          💡 Cài trên Android: mở file <code>HyuMultiverse.apk</code> vừa tải → cho phép <em>"Cài đặt từ nguồn này"</em> nếu máy hỏi → bấm <strong>Cài đặt</strong>. Vì App kết nối trực tiếp web của bạn, mọi tính năng mới sau này sẽ <strong>tự cập nhật mà không cần cài lại APK</strong>!
        </div>
      </div>

      <!-- App Runtime & Offline Diagnostics -->
      <div class="pwa-card" style="margin-bottom:0;">
        <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap;">
          <div style="font-size:0.78rem; color:var(--dc-text-sub); line-height:1.5;">
            <div>🛰️ Service Worker Offline: ${swBadge}</div>
            <div>💾 Bộ nhớ IndexedDB: <strong style="color:var(--ink-primary);">${idbOk ? 'Đã kích hoạt (không giới hạn)' : 'localStorage'}</strong> • Đã lưu <strong style="color:var(--accent-success, #23a55a);">${aiSavedCount}</strong> kết quả AI</div>
          </div>
          <button type="button" class="modal-story-mini-btn" id="btnPwaCheckUpdate" onclick="HyuPWA.checkForAppUpdate()">
            🔄 Kiểm Tra Cập Nhật App
          </button>
        </div>
      </div>
    `;
  }

  let cachedApkReleaseInfo = null;

  async function checkApkReleaseStatus() {
    const row = document.getElementById('apkReleaseStatusRow');
    if (!row) return;
    const renderStatus = (st) => {
      const target = document.getElementById('apkReleaseStatusRow');
      if (!target) return;
      if (!st) return;
      if (st.ready) {
        const sizeMb = st.size ? ` • ${(st.size / (1024 * 1024)).toFixed(1)} MB` : '';
        target.innerHTML = `<span style="color:var(--accent-success, #23a55a); font-weight:700;">● Đã sẵn sàng tải:</span> ${st.tag}${sizeMb}`;
      } else if (st.notBuiltYet) {
        target.innerHTML = `<span style="color:var(--accent-warning, #d0a215); font-weight:700;">⚙️ Chưa kích hoạt build APK trên GitHub Actions:</span> tạo file <code>.github/workflows/build-android-apk.yml</code> (1 lần duy nhất) để GitHub tự đóng gói file <code>HyuMultiverse.apk</code> → <a href="https://github.com/HyuQuang/truyen/blob/main/android-app/README.md" target="_blank" rel="noopener noreferrer" style="color:var(--primary); text-decoration:underline;">Xem hướng dẫn 15 giây ↗</a>`;
      }
    };
    if (cachedApkReleaseInfo) {
      renderStatus(cachedApkReleaseInfo);
      return;
    }
    try {
      const res = await fetch('https://api.github.com/repos/HyuQuang/truyen/releases/latest', {
        headers: { Accept: 'application/vnd.github+json' }
      });
      if (res.ok) {
        const data = await res.json();
        const apkAsset = (data.assets || []).find((a) => String(a.name || '').toLowerCase().endsWith('.apk'));
        if (apkAsset) {
          cachedApkReleaseInfo = {
            ready: true,
            tag: data.tag_name || 'v1.0.0',
            size: apkAsset.size || 0
          };
          renderStatus(cachedApkReleaseInfo);
          return;
        }
      }
      if (res.status === 404) {
        cachedApkReleaseInfo = { ready: false, notBuiltYet: true };
        renderStatus(cachedApkReleaseInfo);
      }
    } catch (e) {
      // Offline or rate-limited — leave clean default instructions
    }
  }

  function openPwaInstallModal() {
    const ov = document.getElementById('pwaInstallModalOverlay');
    if (!ov) return;
    ov.classList.add('active');
    document.body.style.overflow = 'hidden';
    renderPwaInstallModal();
    checkApkReleaseStatus();
  }

  function closePwaInstallModal(event) {
    if (event && event.target !== event.currentTarget) return;
    const ov = document.getElementById('pwaInstallModalOverlay');
    if (ov) ov.classList.remove('active');
    if (!document.querySelector('.modal-overlay.active')) {
      document.body.style.overflow = '';
    }
  }

  // Native Android Hardware Back Button Bridge (closes open modals -> channel view -> returns home before exiting!)
  function handleNativeBack() {
    const modalClosers = [
      ['mobileRepoPickerOverlay', () => typeof closeMobileRepoPicker === 'function' && closeMobileRepoPicker()],
      ['pwaInstallModalOverlay', () => closePwaInstallModal()],
      ['aiScannerModalOverlay', () => typeof closeAiScannerModal === 'function' && closeAiScannerModal()],
      ['modalVideoOverlay', () => typeof closeVideoModal === 'function' && closeVideoModal()],
      ['modalComicOverlay', () => typeof closeComicModal === 'function' && closeComicModal()],
      ['syncVideoModalOverlay', () => typeof closeSyncVideoModal === 'function' && closeSyncVideoModal()],
      ['repoManagerModal', () => typeof closeRepoManagerModal === 'function' && closeRepoManagerModal()],
      ['deleteReposModal', () => typeof closeDeleteReposModal === 'function' && closeDeleteReposModal()],
      ['syncComicModalOverlay', () => typeof closeSyncComicModal === 'function' && closeSyncComicModal()],
      ['createFavCategoryModal', () => typeof closeCreateFavCategoryModal === 'function' && closeCreateFavCategoryModal()]
    ];
    for (const [id, closeFn] of modalClosers) {
      const el = document.getElementById(id);
      if (el && el.classList.contains('active')) {
        try { closeFn(); } catch (e) {}
        return true;
      }
    }
    const fxPop = document.getElementById('fxStudioPopout');
    if (fxPop && fxPop.classList.contains('active') && window.HyuFX) {
      if (typeof window.HyuFX.closeStudio === 'function') window.HyuFX.closeStudio();
      else if (typeof window.HyuFX.toggleStudio === 'function') window.HyuFX.toggleStudio(false);
      return true;
    }
    const chPop = document.getElementById('discordChannelPopout');
    if (chPop && chPop.classList.contains('active') && typeof closeDiscordChannelPopout === 'function') {
      closeDiscordChannelPopout();
      return true;
    }
    const mobileSb = document.getElementById('mainSidebar');
    if (mobileSb && mobileSb.classList.contains('mobile-open') && typeof closeMobileSidebar === 'function') {
      closeMobileSidebar();
      return true;
    }
    const mobileRail = document.getElementById('channelRail');
    if (mobileRail && mobileRail.classList.contains('mobile-open') && typeof closeChannelRailDrawer === 'function') {
      closeChannelRailDrawer();
      return true;
    }
    if ((typeof activeLiveChannelName !== 'undefined' && activeLiveChannelName) || (typeof liveFeedMode !== 'undefined' && liveFeedMode)) {
      if (typeof exitChannelLiveView === 'function') {
        exitChannelLiveView();
        return true;
      }
    }
    if (typeof showOnlyFav !== 'undefined' && showOnlyFav && typeof toggleOnlyFavorites === 'function') {
      toggleOnlyFavorites();
      return true;
    }
    if (typeof currentRepo !== 'undefined' && currentRepo && currentRepo !== 'home' && typeof switchRepo === 'function') {
      switchRepo('home');
      return true;
    }
    return false;
  }

  function handleShortcutQueryParams() {
    try {
      const params = new URLSearchParams(window.location.search || '');
      const target = (params.get('open') || '').trim();
      if (!target) return;
      setTimeout(() => {
        if (target === 'story_hub' && typeof openStoryHubForRepo === 'function') {
          openStoryHubForRepo('all');
        } else if (target === 'favs' && typeof toggleOnlyFavorites === 'function') {
          if (typeof showOnlyFav !== 'undefined' && !showOnlyFav) toggleOnlyFavorites();
        }
      }, 120);
    } catch (e) {}
  }

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) {
      swState = 'unsupported';
      updateInstallUiBadges();
      return;
    }
    const proto = window.location.protocol;
    if (proto !== 'https:' && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
      swState = 'unsupported';
      updateInstallUiBadges();
      return;
    }
    navigator.serviceWorker.register('./sw.js', { scope: './' })
      .then((reg) => {
        swRegistration = reg;
        swState = 'ready';
        if (reg.waiting) updateAvailable = true;
        reg.addEventListener('updatefound', () => {
          const nw = reg.installing;
          if (!nw) return;
          nw.addEventListener('statechange', () => {
            if (nw.state === 'installed' && navigator.serviceWorker.controller) {
              updateAvailable = true;
              updateInstallUiBadges();
            }
          });
        });
        updateInstallUiBadges();
      })
      .catch(() => {
        swState = 'error';
        updateInstallUiBadges();
      });
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    updateInstallUiBadges();
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    updateInstallUiBadges();
    if (typeof showToast === 'function') {
      showToast('🎉 Đã cài đặt thành công App Hyu Multiverse!', '📲');
    }
  });

  window.hyuHandleNativeBack = handleNativeBack;
  window.openPwaInstallModal = openPwaInstallModal;
  window.closePwaInstallModal = closePwaInstallModal;

  window.HyuPWA = {
    getPlatformInfo,
    openInstallModal: openPwaInstallModal,
    closeInstallModal: closePwaInstallModal,
    triggerOneTapInstall,
    checkForAppUpdate,
    handleNativeBack,
    updateInstallUiBadges,
    APK_LATEST_URL,
    APK_RELEASES_URL
  };

  function initMobileEdgeSwipes() {
    let startX = 0;
    let startY = 0;
    let tracking = false;
    let swipeMode = null; // 'open-left' | 'close-left' | 'close-right'

    document.addEventListener('touchstart', (e) => {
      if (window.innerWidth > 900 || !e.touches || e.touches.length !== 1) {
        tracking = false;
        return;
      }
      if (document.querySelector('.modal-overlay.active, .dc-popout.active')) {
        tracking = false;
        return;
      }
      const t = e.touches[0];
      startX = t.clientX;
      startY = t.clientY;
      const sbOpen = document.getElementById('mainSidebar')?.classList.contains('mobile-open');
      const railOpen = document.getElementById('channelRail')?.classList.contains('mobile-open');

      if (sbOpen) {
        swipeMode = 'close-left';
        tracking = true;
      } else if (railOpen) {
        swipeMode = 'close-right';
        tracking = true;
      } else if (startX <= 26) {
        swipeMode = 'open-left';
        tracking = true;
      } else {
        tracking = false;
      }
    }, { passive: true });

    document.addEventListener('touchend', (e) => {
      if (!tracking || !e.changedTouches || !e.changedTouches.length) return;
      tracking = false;
      const t = e.changedTouches[0];
      const dx = t.clientX - startX;
      const dy = Math.abs(t.clientY - startY);
      if (dy > 56) return;

      if (swipeMode === 'open-left' && dx > 64 && typeof toggleMobileSidebar === 'function') {
        const sb = document.getElementById('mainSidebar');
        if (sb && !sb.classList.contains('mobile-open')) toggleMobileSidebar();
      } else if (swipeMode === 'close-left' && dx < -54 && typeof closeMobileSidebar === 'function') {
        closeMobileSidebar();
      } else if (swipeMode === 'close-right' && dx > 54 && typeof closeChannelRailDrawer === 'function') {
        closeChannelRailDrawer();
      }
    }, { passive: true });
  }

  function initPwa() {
    if (isNativeAndroidApk()) {
      document.body.classList.add('is-native-android-app');
    }
    if (isStandaloneApp()) {
      document.body.classList.add('is-pwa-standalone');
    }
    updateInstallUiBadges();
    registerServiceWorker();
    handleShortcutQueryParams();
    initMobileEdgeSwipes();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initPwa);
  } else {
    initPwa();
  }
})();
