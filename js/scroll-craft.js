/* ==========================================================================
   HYU MULTIVERSE — MULTI-DEVICE SCROLLCRAFT ENGINE (60FPS, 0% IDLE GPU)
   - Device 1: Dimensional Layered Hero Depth + Cotton Candy Cloud Horizon
   - Device 2: Kinetic Section Reveal ([data-sc-act="reveal"])
   - Device 3: Scrubbed Horizontal Parallax Pan + Staggered Repo Grid Columns
   - Device 4: Floating Cotton Candy Chapter Scrubber Rail (#scChapterRail)
   - Exposes: window.HyuScrollCraft = { init, refresh, scrollToAct, setEnabled }
   ========================================================================== */
(function () {
  const reducedMotionQuery = window.matchMedia
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : null;

  let enabled = !(reducedMotionQuery && reducedMotionQuery.matches);
  let initialized = false;
  let acts = [];
  let activeGridEl = null;
  let railEl = null;
  let railFillEl = null;
  let railDotsWrap = null;
  let railDotButtons = [];

  let rafId = null;
  let lastScrollY = window.scrollY || 0;
  let gridShift = 0;
  let gridTargetShift = 0;
  let lastScrollTs = 0;
  let activeActIdx = 0;
  let refreshTimer = null;
  let contentObserver = null;
  let channelRailObserver = null;

  function clamp(val, min, max) {
    return val < min ? min : (val > max ? max : val);
  }

  function isMotionAllowed() {
    if (!enabled) return false;
    if (reducedMotionQuery && reducedMotionQuery.matches) return false;
    if (document.body && document.body.classList.contains('fx-no-scroll')) return false;
    return true;
  }

  function inferActLabel(el, idx) {
    if (el.dataset.scLabel) return el.dataset.scLabel;
    if (el.classList.contains('cinema-hero')) return 'Mở màn';
    if (el.classList.contains('cinema-topics')) return 'Kho';
    if (el.classList.contains('cinema-shelf--top')) return 'Top 10';
    if (el.classList.contains('cinema-shelf--poster')) return 'Mới nhất';
    if (el.classList.contains('cinema-shelf--comics')) return 'Truyện';
    if (el.classList.contains('cinema-shelf--repo')) return 'Kệ phim';
    if (el.classList.contains('zenith-dash-card')) return 'Thống kê';
    const heading = el.querySelector('h1, h2, h3');
    if (heading && heading.textContent) {
      const txt = heading.textContent.trim();
      return txt.length > 16 ? `${txt.slice(0, 15)}…` : txt;
    }
    return `Phần ${idx + 1}`;
  }

  function ensureCloudHorizon(heroEl) {
    if (!heroEl || heroEl.querySelector('.sc-cloud-horizon')) return;
    const horizon = document.createElement('div');
    horizon.className = 'sc-cloud-horizon';
    horizon.setAttribute('aria-hidden', 'true');
    horizon.innerHTML = `
      <svg viewBox="0 0 1440 120" preserveAspectRatio="none" focusable="false">
        <path fill="var(--sc-cloud-back)" d="M0,78 C90,42 180,46 270,70 C360,34 480,26 590,62 C680,22 810,20 910,58 C1010,24 1140,28 1240,66 C1320,44 1390,48 1440,68 L1440,120 L0,120 Z"></path>
        <path fill="var(--sc-cloud-mid)" d="M0,92 C110,60 220,66 330,86 C430,52 560,54 670,84 C770,48 900,52 1010,82 C1120,54 1250,58 1350,86 C1390,74 1420,76 1440,84 L1440,120 L0,120 Z"></path>
        <path fill="var(--sc-cloud-front)" d="M0,104 C130,82 260,86 390,102 C510,78 650,80 780,100 C910,78 1050,82 1180,102 C1280,86 1370,88 1440,98 L1440,120 L0,120 Z"></path>
      </svg>
    `;
    heroEl.appendChild(horizon);
  }

  function autoAnnotateSections() {
    const root = document.getElementById('contentDisplayArea') || document;

    // 1. Annotate Home sections with varied non-repeating ScrollCraft devices
    const hero = root.querySelector('.cinema-hero');
    if (hero) {
      if (!hero.hasAttribute('data-sc-act')) {
        hero.setAttribute('data-sc-act', 'hero-depth');
        hero.setAttribute('data-sc-label', 'Mở màn');
      }
      ensureCloudHorizon(hero);
    }

    const topics = root.querySelector('.cinema-topics');
    if (topics && !topics.hasAttribute('data-sc-act')) {
      topics.setAttribute('data-sc-act', 'reveal');
      topics.setAttribute('data-sc-label', 'Kho');
    }

    const shelves = root.querySelectorAll('.cinema-shelf');
    shelves.forEach((shelf, idx) => {
      if (shelf.hasAttribute('data-sc-act')) return;
      // Alternate pan / reveal so two identical scroll devices NEVER repeat back-to-back!
      const usePan = idx % 2 === 0;
      shelf.setAttribute('data-sc-act', usePan ? 'pan' : 'reveal');
      if (usePan) {
        shelf.setAttribute('data-sc-pan-dir', idx % 4 === 0 ? '-1' : '1');
      }
      shelf.setAttribute('data-sc-label', inferActLabel(shelf, idx + 2));
    });

    const zenith = root.querySelector('.zenith-dash-card');
    if (zenith && !zenith.hasAttribute('data-sc-act')) {
      zenith.setAttribute('data-sc-act', 'reveal');
      zenith.setAttribute('data-sc-label', 'Thống kê');
    }

    // 2. Annotate Repo Grids for desktop staggered middle-column parallax shift
    const grids = root.querySelectorAll('.video-grid, .comic-grid, .grid');
    grids.forEach(g => {
      if (!g.hasAttribute('data-sc-grid')) {
        g.setAttribute('data-sc-grid', '1');
      }
    });
  }

  function ensureChapterRailDom() {
    railEl = document.getElementById('scChapterRail');
    if (!railEl) {
      railEl = document.createElement('nav');
      railEl.id = 'scChapterRail';
      railEl.setAttribute('aria-label', 'Thanh điều hướng phân đoạn trang chủ');
      document.body.appendChild(railEl);
    }
    if (!railEl.querySelector('.sc-rail-track')) {
      railEl.innerHTML = `
        <div class="sc-rail-track" aria-hidden="true">
          <div class="sc-rail-fill" id="scRailFill"></div>
        </div>
        <div class="sc-rail-dots" id="scRailDots"></div>
      `;
    }
    railFillEl = railEl.querySelector('.sc-rail-fill');
    railDotsWrap = railEl.querySelector('.sc-rail-dots');
  }

  function rebuildChapterRailDots() {
    ensureChapterRailDom();
    if (!railDotsWrap) return;

    const isHomeMode = Boolean(
      document.body.classList.contains('home-mode') ||
      document.querySelector('#contentDisplayArea .cinema-hero, #contentDisplayArea .home-portal-container, #cinemaHeroCarousel')
    );
    const showRail = isHomeMode && acts.length >= 2 && isMotionAllowed() && window.innerWidth >= 1180;
    railEl.classList.toggle('is-visible', showRail);
    syncChannelRailObscured();

    railDotsWrap.innerHTML = '';
    railDotButtons = [];
    if (!showRail) return;

    const frag = document.createDocumentFragment();
    acts.forEach((act, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sc-rail-dot' + (idx === activeActIdx ? ' is-active' : '');
      btn.setAttribute('aria-label', `Đi tới ${act.label}`);
      btn.dataset.scIdx = String(idx);
      const tip = document.createElement('span');
      tip.className = 'sc-rail-tip';
      tip.textContent = act.label;
      btn.appendChild(tip);
      btn.addEventListener('click', () => scrollToAct(idx));
      frag.appendChild(btn);
      railDotButtons.push(btn);
    });
    railDotsWrap.appendChild(frag);
  }

  function syncChannelRailObscured() {
    if (!railEl) return;
    const chRail = document.getElementById('channelRail');
    const isObscured = Boolean(chRail && chRail.classList.contains('open'));
    railEl.classList.toggle('is-rail-obscured', isObscured);
  }

  function resetAllToRest() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    gridShift = 0;
    gridTargetShift = 0;
    document.documentElement.style.setProperty('--sc-page-p', '0');

    for (let i = 0; i < acts.length; i++) {
      const el = acts[i].el;
      if (!el || !el.isConnected) continue;
      if (acts[i].type === 'hero-depth') {
        el.style.setProperty('--sc-p', '0');
      } else if (acts[i].type === 'pan') {
        el.style.setProperty('--sc-p', '0.5');
      } else {
        el.style.setProperty('--sc-p', '1');
        el.style.setProperty('--sc-rev', '1');
        el.classList.add('is-sc-settled');
      }
    }
    if (activeGridEl && activeGridEl.isConnected) {
      activeGridEl.style.setProperty('--sc-grid-shift', '0px');
    }
    if (railEl) {
      railEl.classList.remove('is-visible');
    }
  }

  function evaluateScrollFrame(ts) {
    rafId = null;
    if (!isMotionAllowed()) {
      resetAllToRest();
      return;
    }

    const scrollY = window.scrollY || 0;
    const vh = Math.max(1, window.innerHeight);
    const maxScroll = Math.max(1, document.documentElement.scrollHeight - vh);
    const pageP = clamp(scrollY / maxScroll, 0, 1);

    document.documentElement.style.setProperty('--sc-page-p', pageP.toFixed(4));
    if (railFillEl) {
      railFillEl.style.setProperty('--sc-page-p', pageP.toFixed(4));
    }

    // 1. Update every [data-sc-act] section progress + determine active chapter dot
    let closestIdx = 0;
    let closestDist = Infinity;
    const focusLine = vh * 0.36;

    for (let i = 0; i < acts.length; i++) {
      const act = acts[i];
      const el = act.el;
      if (!el || !el.isConnected) continue;
      const rect = el.getBoundingClientRect();

      if (act.type === 'hero-depth') {
        const heroP = clamp(scrollY / Math.max(260, rect.height), 0, 1);
        el.style.setProperty('--sc-p', heroP.toFixed(4));
      } else {
        const span = vh + Math.max(1, rect.height);
        const p = clamp((vh - rect.top) / span, 0, 1);
        el.style.setProperty('--sc-p', p.toFixed(4));

        if (act.type === 'reveal') {
          const rev = rect.top <= vh * 0.62
            ? 1
            : clamp((vh * 0.98 - rect.top) / Math.max(150, vh * 0.36), 0, 1);
          el.style.setProperty('--sc-rev', rev.toFixed(4));
          el.classList.toggle('is-sc-settled', rev >= 0.992);
        }
      }

      const centerDist = Math.abs((rect.top + Math.min(rect.height * 0.35, 220)) - focusLine);
      if (centerDist < closestDist) {
        closestDist = centerDist;
        closestIdx = i;
      }
    }

    if (closestIdx !== activeActIdx && railDotButtons.length > 0) {
      activeActIdx = closestIdx;
      for (let i = 0; i < railDotButtons.length; i++) {
        railDotButtons[i].classList.toggle('is-active', i === activeActIdx);
      }
    }

    // 2. Smooth bounded staggered-column parallax inertia on desktop Repo Grid (settles cleanly to 0px -> 0% idle GPU!)
    const now = ts || performance.now();
    let keepTicking = false;
    if (activeGridEl && activeGridEl.isConnected && window.innerWidth >= 1120) {
      const idleMs = now - lastScrollTs;
      if (idleMs > 90) {
        gridTargetShift = 0;
      }
      gridShift += (gridTargetShift - gridShift) * 0.16;
      if (Math.abs(gridShift) < 0.08 && Math.abs(gridTargetShift) < 0.08) {
        gridShift = 0;
        activeGridEl.style.setProperty('--sc-grid-shift', '0px');
      } else {
        activeGridEl.style.setProperty('--sc-grid-shift', `${gridShift.toFixed(2)}px`);
        keepTicking = true;
      }
    } else if (activeGridEl && activeGridEl.isConnected) {
      gridShift = 0;
      gridTargetShift = 0;
      activeGridEl.style.setProperty('--sc-grid-shift', '0px');
    }

    if (keepTicking) {
      rafId = requestAnimationFrame(evaluateScrollFrame);
    }
  }

  function scheduleTick() {
    if (!rafId) {
      rafId = requestAnimationFrame(evaluateScrollFrame);
    }
  }

  function onScroll() {
    if (!isMotionAllowed()) return;
    const nowY = window.scrollY || 0;
    const dy = nowY - lastScrollY;
    lastScrollY = nowY;
    lastScrollTs = performance.now();

    if (activeGridEl && window.innerWidth >= 1120 && dy !== 0) {
      // Map scroll inertia cleanly into bounded ±16px staggered column depth
      gridTargetShift = clamp(gridTargetShift - dy * 0.18, -16, 16);
    }
    scheduleTick();
  }

  function refresh() {
    autoAnnotateSections();

    const actEls = Array.from(document.querySelectorAll('[data-sc-act]'));
    acts = actEls.map((el, idx) => ({
      el,
      type: el.getAttribute('data-sc-act') || 'reveal',
      label: inferActLabel(el, idx)
    }));
    activeActIdx = 0;

    activeGridEl = document.querySelector('#contentDisplayArea [data-sc-grid]') ||
      document.querySelector('[data-sc-grid]');

    if (!isMotionAllowed()) {
      resetAllToRest();
      return;
    }

    rebuildChapterRailDots();
    scheduleTick();
  }

  function scheduleDebouncedRefresh() {
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      refresh();
    }, 60);
  }

  function scrollToAct(indexOrSelector) {
    let targetEl = null;
    if (typeof indexOrSelector === 'number') {
      const act = acts[indexOrSelector];
      targetEl = act && act.el;
    } else if (typeof indexOrSelector === 'string') {
      targetEl = document.querySelector(indexOrSelector);
    } else if (indexOrSelector && indexOrSelector.nodeType === 1) {
      targetEl = indexOrSelector;
    }
    if (!targetEl) return;

    const isHero = targetEl.classList.contains('cinema-hero');
    const top = isHero ? 0 : Math.max(0, targetEl.getBoundingClientRect().top + (window.scrollY || 0) - 92);
    window.scrollTo({
      top,
      behavior: (reducedMotionQuery && reducedMotionQuery.matches) ? 'auto' : 'smooth'
    });
  }

  function setEnabled(nextState) {
    enabled = Boolean(nextState);
    if (!isMotionAllowed()) {
      resetAllToRest();
    } else {
      refresh();
    }
  }

  function init() {
    if (initialized) {
      refresh();
      return;
    }
    initialized = true;

    // Sync initial enabled state with HyuFX if already loaded
    if (window.HyuFX && typeof window.HyuFX.getPrefs === 'function') {
      const fxPrefs = window.HyuFX.getPrefs();
      if (fxPrefs && typeof fxPrefs.scrollMotion === 'boolean') {
        enabled = fxPrefs.scrollMotion;
      }
    }

    ensureChapterRailDom();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', scheduleDebouncedRefresh, { passive: true });

    if (reducedMotionQuery && typeof reducedMotionQuery.addEventListener === 'function') {
      reducedMotionQuery.addEventListener('change', () => {
        if (reducedMotionQuery.matches) {
          resetAllToRest();
        } else {
          refresh();
        }
      });
    }

    // Watch #contentDisplayArea so view/repo transitions auto-update ScrollCraft acts & scrubber rail
    const displayArea = document.getElementById('contentDisplayArea');
    if (displayArea && typeof MutationObserver !== 'undefined') {
      contentObserver = new MutationObserver(() => {
        scheduleDebouncedRefresh();
      });
      contentObserver.observe(displayArea, { childList: true });
    }

    // Watch #channelRail open/close state so scrubber rail yields smoothly without overlapping drawer
    const chRail = document.getElementById('channelRail');
    if (chRail && typeof MutationObserver !== 'undefined') {
      channelRailObserver = new MutationObserver(syncChannelRailObscured);
      channelRailObserver.observe(chRail, { attributes: true, attributeFilter: ['class'] });
    }

    refresh();
  }

  window.HyuScrollCraft = {
    init,
    refresh,
    scrollToAct,
    setEnabled
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
