/* ==========================================================================
   HYU MULTIVERSE v2 — 60FPS GPU CANVAS FX ENGINE & MOTION CONTROLLER
   - 4 Atmospheric Particle Modes (Snow / Sakura / Starlight / Rain / Off)
   - Object-Pooled Click Ripple + Micro-Spark Burst (0 DOM allocations)
   - Optional Stardust Cursor Trail
   - Scroll-Driven Parallax Artwork, Ambient Backdrop & Progress Ribbon
   - Staggered Spring Card Entrance + Cursor Spotlight + Micro 3D Tilt
   - Auto Pause on Hidden Tab + Auto FPS Guard + FX Studio Controls
   ========================================================================== */
(function () {
  const PREFS_KEY = 'hyu_fx_prefs_v2';
  const DEFAULT_PREFS = {
    theme: 'onyx',         // 'onyx' | 'ash' | 'midnight' | 'light'
    particles: 'snow',     // 'snow' | 'sakura' | 'starlight' | 'rain' | 'off'
    density: 'low',        // 'low' | 'medium' | 'high'
    loaderStyle: 'arc',    // 'arc' | 'orbit' | 'dual' | 'bounce' (css-loader-pm)
    scrollMotion: true,
    clickSparks: true,
    spotlight: true,
    cursorTrail: false,
    fpsGuard: true
  };

  let prefs = { ...DEFAULT_PREFS };
  try {
    const saved = JSON.parse(localStorage.getItem(PREFS_KEY) || 'null');
    if (saved && typeof saved === 'object') {
      prefs = { ...DEFAULT_PREFS, ...saved };
    }
  } catch (e) {}

  const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reducedMotion) {
    prefs.particles = 'off';
    prefs.scrollMotion = false;
    prefs.clickSparks = false;
    prefs.cursorTrail = false;
  }

  function savePrefs() {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch (e) {}
  }

  // ---- DOM & Canvas Setup ----
  let canvas = null;
  let ctx = null;
  let vw = window.innerWidth;
  let vh = window.innerHeight;
  let dpr = 1; // Cap ambient FX canvas at 1x DPR -> 4x lower GPU fillrate & VRAM with identical soft particles!

  let rafId = null;
  let lastFrameTs = 0;
  let isTabHidden = document.hidden;

  // FPS rolling monitor
  let fpsFrameCount = 0;
  let fpsWindowStart = performance.now();
  let currentFps = 60;
  let lowFpsStreak = 0;
  let fpsScaleFactor = 1.0;

  // Pointer state (for wind breeze & trail)
  let mouseX = vw * 0.5;
  let mouseY = vh * 0.5;
  let mouseVx = 0;
  let lastMouseX = mouseX;
  let lastTrailTs = 0;

  // Particle arrays (object pools!)
  let particles = [];
  const CLICK_SPARK_POOL_SIZE = 72;
  const clickSparks = Array.from({ length: CLICK_SPARK_POOL_SIZE }, () => ({ active: false }));
  const CLICK_RING_POOL_SIZE = 12;
  const clickRings = Array.from({ length: CLICK_RING_POOL_SIZE }, () => ({ active: false }));
  const TRAIL_POOL_SIZE = 36;
  const trailDots = Array.from({ length: TRAIL_POOL_SIZE }, () => ({ active: false }));

  function getTargetParticleCount() {
    if (prefs.particles === 'off') return 0;
    const base = prefs.density === 'high' ? 115 : (prefs.density === 'medium' ? 70 : 38);
    const mobileFactor = vw < 768 ? 0.38 : 1;
    return Math.max(10, Math.round(base * mobileFactor * fpsScaleFactor));
  }

  function initParticle(p, randomY = false) {
    const mode = prefs.particles;
    p.x = Math.random() * vw;
    p.y = randomY ? Math.random() * vh : -18 - Math.random() * 40;
    p.depth = 0.4 + Math.random() * 0.9; // 3-layer depth
    p.phase = Math.random() * Math.PI * 2;

    if (mode === 'snow') {
      p.r = 1.3 + p.depth * 2.4;
      p.vy = 18 + p.depth * 34;
      p.vx = (Math.random() - 0.5) * 14;
      p.alpha = 0.25 + p.depth * 0.45;
    } else if (mode === 'sakura') {
      p.r = 3.2 + p.depth * 3.8;
      p.vy = 22 + p.depth * 30;
      p.vx = -12 - p.depth * 18;
      p.rot = Math.random() * Math.PI * 2;
      p.vRot = (Math.random() - 0.5) * 2.4;
      p.alpha = 0.4 + p.depth * 0.42;
      p.hue = 338 + Math.random() * 18;
    } else if (mode === 'starlight') {
      p.y = randomY ? Math.random() * vh : vh + 10 + Math.random() * 30;
      p.r = 1.2 + p.depth * 2.1;
      p.vy = -(10 + p.depth * 18);
      p.vx = (Math.random() - 0.5) * 12;
      p.alpha = 0.2 + p.depth * 0.55;
      p.tint = Math.random() > 0.45 ? '121, 131, 245' : '240, 178, 50';
    } else if (mode === 'rain') {
      p.r = 1.0;
      p.len = 12 + p.depth * 16;
      p.vy = 320 + p.depth * 260;
      p.vx = -55 - p.depth * 35;
      p.alpha = 0.14 + p.depth * 0.22;
    }
    return p;
  }

  function rebuildParticles() {
    const count = getTargetParticleCount();
    particles = [];
    for (let i = 0; i < count; i++) {
      particles.push(initParticle({}, true));
    }
  }

  function spawnClickBurst(x, y) {
    if (!prefs.clickSparks) return;
    // 1. Ring ripple
    const ring = clickRings.find(r => !r.active) || clickRings[0];
    ring.active = true;
    ring.x = x;
    ring.y = y;
    ring.r = 4;
    ring.maxR = 30;
    ring.life = 0;
    ring.maxLife = 0.38;

    // 2. 8 micro-sparks harmonized to active Flexoki Studio theme
    const palettes = {
      onyx: ['#3AA99F', '#DA702C', '#FFFCF0', '#4385BE'],
      light: ['#205EA6', '#BC5215', '#24837B', '#AD8301'],
      ash: ['#D0A215', '#3AA99F', '#FFFCF0', '#DA702C'],
      midnight: ['#4385BE', '#3AA99F', '#DA702C', '#E1ECEB']
    };
    const palette = palettes[prefs.theme] || palettes.onyx;
    const count = 8;
    let spawned = 0;
    for (let i = 0; i < CLICK_SPARK_POOL_SIZE && spawned < count; i++) {
      const s = clickSparks[i];
      if (s.active) continue;
      const angle = (Math.PI * 2 * spawned) / count + (Math.random() - 0.5) * 0.45;
      const speed = 55 + Math.random() * 85;
      s.active = true;
      s.x = x;
      s.y = y;
      s.vx = Math.cos(angle) * speed;
      s.vy = Math.sin(angle) * speed;
      s.r = 1.6 + Math.random() * 1.4;
      s.color = palette[spawned % palette.length];
      s.life = 0;
      s.maxLife = 0.34 + Math.random() * 0.14;
      spawned++;
    }
    ensureLoopRunning();
  }

  function spawnTrailDot(x, y) {
    if (!prefs.cursorTrail) return;
    const now = performance.now();
    if (now - lastTrailTs < 24) return;
    lastTrailTs = now;
    const d = trailDots.find(t => !t.active);
    if (!d) return;
    d.active = true;
    d.x = x + (Math.random() - 0.5) * 4;
    d.y = y + (Math.random() - 0.5) * 4;
    d.r = 1.8 + Math.random() * 1.5;
    d.life = 0;
    d.maxLife = 0.42;
    ensureLoopRunning();
  }

  function hasActiveTransientFx() {
    for (let i = 0; i < CLICK_SPARK_POOL_SIZE; i++) if (clickSparks[i].active) return true;
    for (let i = 0; i < CLICK_RING_POOL_SIZE; i++) if (clickRings[i].active) return true;
    for (let i = 0; i < TRAIL_POOL_SIZE; i++) if (trailDots[i].active) return true;
    return false;
  }

  function resizeCanvas() {
    if (!canvas) return;
    vw = window.innerWidth;
    vh = window.innerHeight;
    dpr = 1;
    canvas.width = Math.floor(vw * dpr);
    canvas.height = Math.floor(vh * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    cachedSpotlightCard = null;
    cachedSpotlightRect = null;
    rebuildParticles();
  }

  function tickCanvas(ts) {
    if (isTabHidden) {
      rafId = null;
      return;
    }

    if (!lastFrameTs) lastFrameTs = ts;
    const dt = Math.min(0.05, Math.max(0.004, (ts - lastFrameTs) / 1000));
    lastFrameTs = ts;

    // FPS tracking & auto-throttle guard
    fpsFrameCount++;
    const elapsed = ts - fpsWindowStart;
    if (elapsed >= 1000) {
      currentFps = Math.round((fpsFrameCount * 1000) / elapsed);
      fpsFrameCount = 0;
      fpsWindowStart = ts;
      const pop = document.getElementById('fxStudioPopout');
      if (pop && pop.classList.contains('active')) {
        const fpsEl = document.getElementById('fxStudioFpsBadge');
        if (fpsEl) fpsEl.textContent = `● ${Math.min(120, currentFps)} FPS`;
      }
      if (prefs.fpsGuard && prefs.particles !== 'off') {
        if (currentFps < 38) {
          lowFpsStreak++;
          if (lowFpsStreak >= 2 && fpsScaleFactor > 0.45) {
            fpsScaleFactor = 0.45;
            rebuildParticles();
          }
        } else {
          lowFpsStreak = 0;
        }
      }
    }

    ctx.clearRect(0, 0, vw, vh);

    // Smooth mouse breeze decay
    mouseVx *= 0.92;
    const breeze = Math.max(-45, Math.min(45, mouseVx * 1.4));

    const isLight = prefs.theme === 'light';
    const fxRgb = isLight
      ? '32, 94, 166'
      : (prefs.theme === 'ash' ? '208, 162, 21' : (prefs.theme === 'midnight' ? '67, 133, 190' : '58, 169, 159'));

    // 1. Draw atmospheric background particles
    const mode = prefs.particles;
    if (mode !== 'off' && particles.length > 0) {
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        p.phase += dt * (1.2 + p.depth * 0.6);

        if (mode === 'snow') {
          p.x += (p.vx + Math.sin(p.phase) * 18 + breeze * p.depth * 0.45) * dt;
          p.y += p.vy * dt;
          if (p.y > vh + 12 || p.x < -30 || p.x > vw + 30) {
            initParticle(p, false);
            continue;
          }
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
          ctx.fillStyle = isLight
            ? `rgba(32, 94, 166, ${(p.alpha * 0.42).toFixed(2)})`
            : `rgba(255, 252, 240, ${(p.alpha * 0.82).toFixed(2)})`;
          ctx.fill();
        } else if (mode === 'sakura') {
          p.x += (p.vx + Math.sin(p.phase) * 22 + breeze * p.depth * 0.6) * dt;
          p.y += p.vy * dt;
          p.rot += p.vRot * dt;
          if (p.y > vh + 16 || p.x < -40 || p.x > vw + 40) {
            initParticle(p, false);
            p.x = Math.random() * (vw + 160);
            continue;
          }
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.scale(1, 0.55 + Math.abs(Math.cos(p.phase)) * 0.45);
          ctx.beginPath();
          ctx.ellipse(0, 0, p.r, p.r * 0.58, 0, 0, Math.PI * 2);
          ctx.fillStyle = isLight
            ? `hsla(${p.hue}, 72%, 62%, ${(p.alpha * 0.72).toFixed(2)})`
            : `hsla(${p.hue}, 82%, 78%, ${p.alpha.toFixed(2)})`;
          ctx.fill();
          ctx.restore();
        } else if (mode === 'starlight') {
          p.x += (p.vx + Math.sin(p.phase) * 14 + breeze * 0.25) * dt;
          p.y += p.vy * dt;
          if (p.y < -15 || p.x < -20 || p.x > vw + 20) {
            initParticle(p, false);
            continue;
          }
          const twinkle = 0.55 + 0.45 * Math.sin(p.phase * 2.2);
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(${isLight ? '188, 82, 21' : p.tint}, ${(p.alpha * twinkle).toFixed(2)})`;
          ctx.fill();
        } else if (mode === 'rain') {
          p.x += (p.vx + breeze * 0.4) * dt;
          p.y += p.vy * dt;
          if (p.y > vh + 20 || p.x < -40) {
            initParticle(p, false);
            p.x = Math.random() * (vw + 220);
            continue;
          }
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x + p.vx * 0.032, p.y + p.len);
          ctx.strokeStyle = isLight
            ? `rgba(32, 94, 166, ${(p.alpha * 0.8).toFixed(2)})`
            : `rgba(58, 169, 159, ${p.alpha.toFixed(2)})`;
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      }
    }

    // 2. Draw cursor trail dots
    for (let i = 0; i < TRAIL_POOL_SIZE; i++) {
      const d = trailDots[i];
      if (!d.active) continue;
      d.life += dt;
      if (d.life >= d.maxLife) { d.active = false; continue; }
      const prog = 1 - d.life / d.maxLife;
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.r * prog, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(${fxRgb}, ${(prog * 0.55).toFixed(2)})`;
      ctx.fill();
    }

    // 3. Draw click ripples
    for (let i = 0; i < CLICK_RING_POOL_SIZE; i++) {
      const r = clickRings[i];
      if (!r.active) continue;
      r.life += dt;
      if (r.life >= r.maxLife) { r.active = false; continue; }
      const t = r.life / r.maxLife;
      const eased = 1 - Math.pow(1 - t, 3);
      ctx.beginPath();
      ctx.arc(r.x, r.y, 4 + (r.maxR - 4) * eased, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(${fxRgb}, ${((1 - t) * 0.68).toFixed(2)})`;
      ctx.lineWidth = 1.6 * (1 - t * 0.5);
      ctx.stroke();
    }

    // 4. Draw click micro-sparks
    for (let i = 0; i < CLICK_SPARK_POOL_SIZE; i++) {
      const s = clickSparks[i];
      if (!s.active) continue;
      s.life += dt;
      if (s.life >= s.maxLife) { s.active = false; continue; }
      const t = s.life / s.maxLife;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vx *= 0.93;
      s.vy = s.vy * 0.93 + 95 * dt; // subtle gravity arc
      ctx.globalAlpha = Math.max(0, 1 - t);
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r * (1 - t * 0.45), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Keep animating only while needed (0% idle GPU when particles=off & no bursts!)
    if (prefs.particles !== 'off' || hasActiveTransientFx()) {
      rafId = requestAnimationFrame(tickCanvas);
    } else {
      rafId = null;
      lastFrameTs = 0;
    }
  }

  function ensureLoopRunning() {
    if (isTabHidden || !ctx) return;
    if (!rafId) {
      lastFrameTs = 0;
      rafId = requestAnimationFrame(tickCanvas);
    }
  }

  // ---- Scroll-Driven Motion: Progress Ribbon + Parallax Artwork + Ambient Backdrop ----
  let ambientActiveIdx = 0;
  let lastAmbientUrl = '';
  let scrollRafPending = false;

  function setAmbientArtwork(imgUrl) {
    if (!prefs.scrollMotion || !imgUrl || imgUrl === lastAmbientUrl) return;
    lastAmbientUrl = imgUrl;
    const layerA = document.getElementById('ambientArtLayerA');
    const layerB = document.getElementById('ambientArtLayerB');
    if (!layerA || !layerB) return;
    const incoming = ambientActiveIdx === 0 ? layerA : layerB;
    const outgoing = ambientActiveIdx === 0 ? layerB : layerA;
    incoming.style.backgroundImage = `url("${imgUrl.replace(/"/g, '')}")`;
    incoming.classList.add('visible');
    outgoing.classList.remove('visible');
    ambientActiveIdx = 1 - ambientActiveIdx;
  }

  let lastAmbientScanTs = 0;

  function updateScrollDrivenMotion() {
    scrollRafPending = false;
    cachedSpotlightCard = null;
    cachedSpotlightRect = null;
    const y = window.scrollY || 0;
    const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    const pct = Math.max(0, Math.min(1, y / maxScroll));

    // 1. Scroll Progress Ribbon (compositor-only scaleX!)
    const ribbon = document.getElementById('scrollProgressRibbon');
    if (ribbon) {
      ribbon.style.transform = `scaleX(${pct.toFixed(4)})`;
    }

    if (!prefs.scrollMotion) return;

    // 2. Multi-depth GPU Parallax elements (ONLY active near top Home hero!)
    if (y < 950) {
      const parallaxEls = document.querySelectorAll('[data-parallax-speed]');
      for (let i = 0; i < parallaxEls.length; i++) {
        const el = parallaxEls[i];
        const speed = parseFloat(el.dataset.parallaxSpeed || '0.2');
        const baseRot = el.dataset.parallaxRot || '0deg';
        const offset = Math.round(y * speed * 10) / 10;
        el.style.transform = `translate3d(0, ${offset}px, 0) rotate(${baseRot})`;
      }
    }

    // 3. Throttled Ambient Backdrop crossfade (max once per 550ms — avoids per-frame getBoundingClientRect reflows!)
    const now = performance.now();
    if (now - lastAmbientScanTs >= 550) {
      lastAmbientScanTs = now;
      const activeImgs = document.querySelectorAll('#contentDisplayArea .card img, #contentDisplayArea .comic-poster-img, #liveChannelPanelContainer .card img');
      const maxProbe = Math.min(activeImgs.length, 32);
      const halfVh = window.innerHeight * 0.55;
      for (let i = 0; i < maxProbe; i++) {
        const img = activeImgs[i];
        const r = img.getBoundingClientRect();
        if (r.top >= 40 && r.top <= halfVh && img.src && img.src.startsWith('http')) {
          setAmbientArtwork(img.src);
          break;
        }
      }
    }
  }

  // ---- Staggered Spring Card Entrance Observer ----
  let cardRevealObserver = null;
  function observeNewCards(rootEl) {
    if (!rootEl) return;
    const cards = rootEl.querySelectorAll('.card:not([data-fx-bound]), .comic-card:not([data-fx-bound]), .portal-card:not([data-fx-bound])');
    if (cards.length === 0) return;

    if (!prefs.scrollMotion || typeof IntersectionObserver === 'undefined') {
      cards.forEach(c => {
        c.dataset.fxBound = '1';
        c.classList.remove('fx-reveal-pending');
        c.classList.add('fx-revealed');
      });
      return;
    }

    if (!cardRevealObserver) {
      cardRevealObserver = new IntersectionObserver((entries) => {
        let idx = 0;
        entries.forEach(entry => {
          if (!entry.isIntersecting) return;
          const el = entry.target;
          cardRevealObserver.unobserve(el);
          el.style.transitionDelay = `${Math.min(idx * 28, 160)}ms`;
          el.classList.remove('fx-reveal-pending');
          el.classList.add('fx-revealed');
          setTimeout(() => { el.style.transitionDelay = ''; }, 500);
          idx++;
        });
      }, { rootMargin: '60px 0px', threshold: 0.04 });
    }

    cards.forEach((c, i) => {
      c.dataset.fxBound = '1';
      // First 12 cards above-the-fold reveal immediately without waiting
      if (i < 12) {
        c.classList.add('fx-revealed');
      } else {
        c.classList.add('fx-reveal-pending');
        cardRevealObserver.observe(c);
      }
    });
  }

  // ---- Cursor Spotlight & Micro 3D Tilt (rAF-throttled + cached rect — zero mousemove layout thrashing!) ----
  let activeTiltCard = null;
  let cachedSpotlightCard = null;
  let cachedSpotlightRect = null;
  let pendingMouseEvent = null;
  let mouseRafPending = false;

  function processMouseMoveFrame() {
    mouseRafPending = false;
    const e = pendingMouseEvent;
    if (!e) return;
    pendingMouseEvent = null;

    mouseVx = e.clientX - lastMouseX;
    lastMouseX = e.clientX;
    mouseX = e.clientX;
    mouseY = e.clientY;
    if (prefs.cursorTrail) spawnTrailDot(e.clientX, e.clientY);

    if (!prefs.spotlight) return;
    const card = e.target && e.target.closest && e.target.closest('.card, .comic-card, .portal-card');
    if (card) {
      if (card !== cachedSpotlightCard || !cachedSpotlightRect) {
        cachedSpotlightCard = card;
        cachedSpotlightRect = card.getBoundingClientRect();
      }
      const rect = cachedSpotlightRect;
      const rx = e.clientX - rect.left;
      const ry = e.clientY - rect.top;
      card.style.setProperty('--mx', `${rx.toFixed(0)}px`);
      card.style.setProperty('--my', `${ry.toFixed(0)}px`);

      // Subtle 2.2° 3D tilt ONLY on Portal cards for tactile luxury without dizzy scrolling
      if (card.classList.contains('portal-card') && prefs.scrollMotion) {
        const nx = (rx / Math.max(1, rect.width) - 0.5) * 2;
        const ny = (ry / Math.max(1, rect.height) - 0.5) * 2;
        card.style.transform = `perspective(700px) rotateX(${(-ny * 2.4).toFixed(2)}deg) rotateY(${(nx * 2.4).toFixed(2)}deg) translateY(-3px)`;
        activeTiltCard = card;
      }
    } else {
      cachedSpotlightCard = null;
      cachedSpotlightRect = null;
      if (activeTiltCard) {
        activeTiltCard.style.transform = '';
        activeTiltCard = null;
      }
    }
  }

  function handleDelegatedMouseMove(e) {
    pendingMouseEvent = e;
    if (!mouseRafPending) {
      mouseRafPending = true;
      requestAnimationFrame(processMouseMoveFrame);
    }
  }

  // ---- Apply Preferences to DOM & FX Studio UI ----
  function applyPrefsToDom() {
    document.body.dataset.theme = prefs.theme || 'onyx';
    document.body.dataset.loader = prefs.loaderStyle || 'arc';
    document.body.classList.toggle('fx-no-scroll', !prefs.scrollMotion);
    document.body.classList.toggle('fx-no-spotlight', !prefs.spotlight);

    const themeColors = { onyx: '#100F0F', ash: '#1C1B1A', midnight: '#0A1018', light: '#FFFCF0' };
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', themeColors[prefs.theme] || '#100F0F');
    if (window.HyuAndroidBridge && typeof window.HyuAndroidBridge.setSystemTheme === 'function') {
      try { window.HyuAndroidBridge.setSystemTheme(prefs.theme || 'onyx'); } catch (e) {}
    }
    if (typeof window.updateMagicBottomDock === 'function') {
      requestAnimationFrame(() => window.updateMagicBottomDock(true));
    }

    fpsScaleFactor = 1.0;
    rebuildParticles();
    if (prefs.particles === 'off' && ctx && !hasActiveTransientFx()) {
      ctx.clearRect(0, 0, vw, vh);
    } else if (prefs.particles !== 'off') {
      ensureLoopRunning();
    }
    syncFxStudioUi();
  }

  function renderFxStudioPanel() {
    const pop = document.getElementById('fxStudioPopout');
    if (!pop) return;
    pop.innerHTML = `
      <div class="fx-studio-head">
        <strong>✨ Studio Giao Diện &amp; Hiệu Ứng</strong>
        <button type="button" class="ch-rail-icon-btn" onclick="HyuFX.toggleStudio(false)" title="Đóng">✕</button>
      </div>
      <div class="fx-studio-body">
        <div>
          <div class="fx-sec-label">Bảng Màu Flexoki Studio (Tối &amp; Giấy Kem)</div>
          <div class="fx-pill-grid cols-5">
            <button type="button" class="fx-opt-btn" data-fx-theme="onyx" onclick="HyuFX.setPref('theme','onyx')">🌑 Obsidian</button>
            <button type="button" class="fx-opt-btn" data-fx-theme="light" onclick="HyuFX.setPref('theme','light')">📜 Paper Light</button>
            <button type="button" class="fx-opt-btn" data-fx-theme="ash" onclick="HyuFX.setPref('theme','ash')">🕯️ Warm Ash</button>
            <button type="button" class="fx-opt-btn" data-fx-theme="midnight" onclick="HyuFX.setPref('theme','midnight')">🌌 Midnight</button>
          </div>
        </div>

        <div>
          <div class="fx-sec-label">Hiệu Ứng Tải Kinetic (css-loader-pm)</div>
          <div class="fx-pill-grid cols-5">
            <button type="button" class="fx-opt-btn" data-fx-loader="arc" onclick="HyuFX.setPref('loaderStyle','arc')"><span class="hyu-loader-arc is-mini"></span> Orbital</button>
            <button type="button" class="fx-opt-btn" data-fx-loader="orbit" onclick="HyuFX.setPref('loaderStyle','orbit')"><span class="hyu-loader-orbit is-mini"></span> Comet</button>
            <button type="button" class="fx-opt-btn" data-fx-loader="dual" onclick="HyuFX.setPref('loaderStyle','dual')"><span class="hyu-loader-dual is-mini"></span> Dual Sync</button>
            <button type="button" class="fx-opt-btn" data-fx-loader="bounce" onclick="HyuFX.setPref('loaderStyle','bounce')"><span class="hyu-loader-bounce is-mini"></span> Kinetic</button>
          </div>
        </div>

        <div>
          <div class="fx-sec-label">Hiệu Ứng Thời Tiết / Hạt Rơi</div>
          <div class="fx-pill-grid cols-5">
            <button type="button" class="fx-opt-btn" data-fx-part="snow" onclick="HyuFX.setPref('particles','snow')">❄️ Tuyết rơi</button>
            <button type="button" class="fx-opt-btn" data-fx-part="sakura" onclick="HyuFX.setPref('particles','sakura')">🌸 Anh đào</button>
            <button type="button" class="fx-opt-btn" data-fx-part="starlight" onclick="HyuFX.setPref('particles','starlight')">✨ Đom đóm</button>
            <button type="button" class="fx-opt-btn" data-fx-part="rain" onclick="HyuFX.setPref('particles','rain')">🌧️ Mưa đêm</button>
            <button type="button" class="fx-opt-btn" style="grid-column:1/-1;" data-fx-part="off" onclick="HyuFX.setPref('particles','off')">🚫 Tắt hạt rơi (0% GPU)</button>
          </div>
        </div>

        <div>
          <div class="fx-sec-label">Mật Độ Hạt</div>
          <div class="fx-pill-grid">
            <button type="button" class="fx-opt-btn" data-fx-den="low" onclick="HyuFX.setPref('density','low')">Nhẹ</button>
            <button type="button" class="fx-opt-btn" data-fx-den="medium" onclick="HyuFX.setPref('density','medium')">Vừa</button>
            <button type="button" class="fx-opt-btn" data-fx-den="high" onclick="HyuFX.setPref('density','high')">Dày</button>
          </div>
        </div>

        <div style="border-top:1px solid var(--dc-border); padding-top:8px;">
          <label class="fx-toggle-row">
            <span>Chuyển động ảnh khi cuộn (Parallax)</span>
            <input type="checkbox" id="fxToggleScroll" onchange="HyuFX.setPref('scrollMotion', this.checked)">
          </label>
          <label class="fx-toggle-row">
            <span>Hiệu ứng tia sáng khi nhấp chuột</span>
            <input type="checkbox" id="fxToggleClick" onchange="HyuFX.setPref('clickSparks', this.checked)">
          </label>
          <label class="fx-toggle-row">
            <span>Viền sáng theo chuột &amp; 3D Tilt</span>
            <input type="checkbox" id="fxToggleSpotlight" onchange="HyuFX.setPref('spotlight', this.checked)">
          </label>
          <label class="fx-toggle-row">
            <span>Vệt bụi sao theo con trỏ chuột</span>
            <input type="checkbox" id="fxToggleTrail" onchange="HyuFX.setPref('cursorTrail', this.checked)">
          </label>
          <label class="fx-toggle-row">
            <span>Tự giảm hạt khi máy dưới 40fps</span>
            <input type="checkbox" id="fxToggleFpsGuard" onchange="HyuFX.setPref('fpsGuard', this.checked)">
          </label>
        </div>
      </div>
      <div class="fx-studio-foot">
        <span>GPU Canvas Engine v2</span>
        <span class="fx-fps-pill" id="fxStudioFpsBadge">● 60 FPS</span>
      </div>
    `;
    syncFxStudioUi();
  }

  function syncFxStudioUi() {
    document.querySelectorAll('[data-fx-theme]').forEach(b => b.classList.toggle('active', b.dataset.fxTheme === prefs.theme));
    document.querySelectorAll('[data-fx-loader]').forEach(b => b.classList.toggle('active', b.dataset.fxLoader === (prefs.loaderStyle || 'arc')));
    document.querySelectorAll('[data-fx-part]').forEach(b => b.classList.toggle('active', b.dataset.fxPart === prefs.particles));
    document.querySelectorAll('[data-fx-den]').forEach(b => b.classList.toggle('active', b.dataset.fxDen === prefs.density));
    const map = {
      fxToggleScroll: prefs.scrollMotion,
      fxToggleClick: prefs.clickSparks,
      fxToggleSpotlight: prefs.spotlight,
      fxToggleTrail: prefs.cursorTrail,
      fxToggleFpsGuard: prefs.fpsGuard
    };
    for (const [id, val] of Object.entries(map)) {
      const el = document.getElementById(id);
      if (el) el.checked = Boolean(val);
    }
  }

  function toggleStudio(forceState) {
    const pop = document.getElementById('fxStudioPopout');
    const btn = document.getElementById('btnTopbarFxStudio');
    if (!pop) return;
    if (!pop.innerHTML.trim()) renderFxStudioPanel();
    const next = typeof forceState === 'boolean' ? forceState : !pop.classList.contains('active');
    pop.classList.toggle('active', next);
    if (btn) btn.classList.toggle('active', next);
    const guildFx = document.getElementById('guild-fx');
    if (guildFx) guildFx.classList.toggle('active', next);
  }

  function init() {
    canvas = document.getElementById('hyuFxCanvas');
    if (canvas) {
      ctx = canvas.getContext('2d', { alpha: true });
      resizeCanvas();
    }
    renderFxStudioPanel();
    applyPrefsToDom();

    window.addEventListener('resize', resizeCanvas, { passive: true });
    document.addEventListener('visibilitychange', () => {
      isTabHidden = document.hidden;
      if (!isTabHidden && (prefs.particles !== 'off' || hasActiveTransientFx())) {
        ensureLoopRunning();
      }
    });

    const isCoarsePointer = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    if (!isCoarsePointer) {
      window.addEventListener('mousemove', handleDelegatedMouseMove, { passive: true });
    }
    window.addEventListener('mousedown', (e) => {
      if (e.button === 0) spawnClickBurst(e.clientX, e.clientY);
      const pop = document.getElementById('fxStudioPopout');
      if (pop && pop.classList.contains('active')) {
        if (!pop.contains(e.target) && !e.target.closest('#btnTopbarFxStudio') && !e.target.closest('#guild-fx') && !e.target.closest('#btnMobileFxStudio')) {
          toggleStudio(false);
        }
      }
    }, { passive: true });

    window.addEventListener('scroll', () => {
      if (!scrollRafPending) {
        scrollRafPending = true;
        requestAnimationFrame(updateScrollDrivenMotion);
      }
    }, { passive: true });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') toggleStudio(false);
    });

    // Initial ambient art + cards reveal hook
    setTimeout(() => {
      observeNewCards(document.getElementById('contentDisplayArea'));
      updateScrollDrivenMotion();
    }, 150);
  }

  window.HyuFX = {
    getPrefs: () => ({ ...prefs }),
    setPref(key, value) {
      prefs[key] = value;
      savePrefs();
      applyPrefsToDom();
    },
    setTheme(theme) {
      prefs.theme = theme;
      savePrefs();
      applyPrefsToDom();
    },
    setLoaderStyle(style) {
      prefs.loaderStyle = style;
      savePrefs();
      applyPrefsToDom();
    },
    getLoaderStyle: () => prefs.loaderStyle || 'arc',
    setParticles(mode) {
      prefs.particles = mode;
      savePrefs();
      applyPrefsToDom();
    },
    setDensity(density) {
      prefs.density = density;
      savePrefs();
      applyPrefsToDom();
    },
    openStudio: () => toggleStudio(true),
    closeStudio: () => toggleStudio(false),
    refresh: () => applyPrefsToDom(),
    toggleStudio,
    observeNewCards,
    setAmbientArtwork,
    spawnClickBurst,
    getParticleCount: () => particles.length
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
