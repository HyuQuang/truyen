/* ==========================================================================
   HYU MULTIVERSE v3 — COTTON CANDY NIGHT SKY & SPATIAL 3D FX ENGINE
   - Cotton Candy Starlight 4-Point Diamond Stars + Soft Glowing Orbs
   - 4 Atmospheric Particle Modes (Starlight / Snow / Sakura / Rain / Off)
   - Object-Pooled Click Ripple + Micro-Spark Burst (0 DOM allocations)
   - Optional Stardust Cursor Trail
   - Scroll-Driven Parallax Artwork, Ambient Backdrop & Progress Ribbon
   - Staggered Spring Card Entrance (zero lingering transform transition!)
   - True SpatialVideoCard 3D Spring Perspective Engine (live pointermove,
     hybrid-laptop safe, ±12deg, Z-depth, dynamic shadows & specular glare)
   - Auto Pause on Hidden Tab + Auto FPS Guard + FX Studio Controls
   ========================================================================== */
(function () {
  const PREFS_KEY = 'hyu_fx_prefs_v5';
  const VALID_THEMES = new Set(['cinema-light', 'cinema-dark', 'cotton-dark', 'cotton-light', 'midnight', 'light']);
  const DEFAULT_PREFS = {
    theme: 'cinema-light',  // 'cinema-light' | 'cinema-dark' | 'cotton-dark' | 'cotton-light' | 'midnight' | 'light'
    particles: 'snow',      // 'snow' | 'starlight' | 'sakura' | 'rain' | 'off'
    density: 'low',         // 'low' | 'medium' | 'high'
    loaderStyle: 'arc',     // 'arc' | 'orbit' | 'dual' | 'bounce' (css-loader-pm)
    scrollMotion: true,
    clickSparks: true,
    spotlight: true,
    spatialOverride: false, // Explicit user 3D button opt-in even if OS reduced-motion is enabled
    cursorTrail: false,
    fpsGuard: true
  };

  let prefs = { ...DEFAULT_PREFS };
  try {
    const saved = JSON.parse(localStorage.getItem(PREFS_KEY) || 'null');
    if (saved && typeof saved === 'object') {
      prefs = { ...DEFAULT_PREFS, ...saved };
      if (!VALID_THEMES.has(prefs.theme)) {
        prefs.theme = DEFAULT_PREFS.theme;
      }
    }
  } catch (e) {}

  const reducedMotion = Boolean(
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
  if (reducedMotion) {
    prefs.particles = 'off';
    prefs.scrollMotion = false;
    prefs.clickSparks = false;
    prefs.cursorTrail = false;
    if (!prefs.spatialOverride) {
      prefs.spotlight = false;
    }
  }

  function savePrefs() {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch (e) {}
  }

  function isLightTheme(theme) {
    return theme === 'cotton-light' || theme === 'cinema-light' || theme === 'light';
  }

  // ---- DOM & Canvas Setup ----
  let canvas = null;
  let ctx = null;
  let vw = window.innerWidth;
  let vh = window.innerHeight;
  let dpr = 1; // Cap ambient FX canvas at 1x DPR -> 4x lower GPU fillrate & VRAM with crisp soft stars!

  let rafId = null;
  let lastFrameTs = 0;
  let isTabHidden = document.hidden;

  // FPS rolling monitor
  let fpsFrameCount = 0;
  let fpsWindowStart = performance.now();
  let currentFps = 60;
  let lowFpsStreak = 0;
  let fpsScaleFactor = 1.0;

  // Pointer state (for wind breeze, trail & live mouse/touch detection)
  let mouseX = vw * 0.5;
  let mouseY = vh * 0.5;
  let mouseVx = 0;
  let lastMouseX = mouseX;
  let lastTrailTs = 0;

  // Live pointer mode: only start marked as touch on pure coarse-only devices;
  // the instant any real mouse/pen moves, touch mode is cleared immediately!
  let lastPointerWasTouch = Boolean(
    (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) &&
    !(window.matchMedia && window.matchMedia('(pointer: fine)').matches)
  );

  // Particle arrays (object pools!)
  let particles = [];
  const CLICK_SPARK_POOL_SIZE = 72;
  const clickSparks = Array.from({ length: CLICK_SPARK_POOL_SIZE }, () => ({ active: false }));
  const CLICK_RING_POOL_SIZE = 12;
  const clickRings = Array.from({ length: CLICK_RING_POOL_SIZE }, () => ({ active: false }));
  const TRAIL_POOL_SIZE = 36;
  const trailDots = Array.from({ length: TRAIL_POOL_SIZE }, () => ({ active: false }));

  // Cotton Candy Starlight palettes (Sky-Blue #A8D4FF, Pure White #FFFFFF, Pastel Rose #FFB6DC)
  const COTTON_STAR_DARK_TINTS = ['168, 212, 255', '255, 255, 255', '255, 182, 220'];
  const COTTON_STAR_LIGHT_TINTS = ['75, 158, 255', '128, 174, 248', '244, 114, 182'];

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
      p.r = 1.2 + p.depth * 2.1;
      p.vy = 16 + p.depth * 30;
      p.vx = (Math.random() - 0.5) * 12;
      p.alpha = 0.24 + p.depth * 0.44;
      p.crystal = Math.random() > 0.48;
    } else if (mode === 'sakura') {
      p.r = 3.0 + p.depth * 3.6;
      p.vy = 20 + p.depth * 28;
      p.vx = -11 - p.depth * 16;
      p.rot = Math.random() * Math.PI * 2;
      p.vRot = (Math.random() - 0.5) * 2.2;
      p.alpha = 0.36 + p.depth * 0.40;
      p.hue = 334 + Math.random() * 20;
    } else if (mode === 'starlight') {
      p.y = randomY ? Math.random() * vh : vh + 10 + Math.random() * 34;
      p.isDiamond = Math.random() > 0.42; // Crisp 4-point diamond stars (✦) + soft Cotton Candy orbs
      p.r = p.isDiamond ? (2.6 + p.depth * 3.6) : (1.2 + p.depth * 2.2);
      p.vy = -(7 + p.depth * 14);
      p.vx = (Math.random() - 0.5) * 10;
      p.alpha = 0.32 + p.depth * 0.54;
      p.twinkleSpeed = 1.6 + Math.random() * 1.4;
      const pick = Math.random();
      const idx = pick < 0.46 ? 0 : (pick < 0.78 ? 1 : 2);
      p.tint = COTTON_STAR_DARK_TINTS[idx];
      p.lightTint = COTTON_STAR_LIGHT_TINTS[idx];
    } else if (mode === 'rain') {
      p.r = 1.0;
      p.len = 12 + p.depth * 15;
      p.vy = 310 + p.depth * 240;
      p.vx = -50 - p.depth * 32;
      p.alpha = 0.14 + p.depth * 0.22;
    }
    return p;
  }

  function drawDiamondStar(c, x, y, outerR, innerR) {
    c.beginPath();
    c.moveTo(x, y - outerR);
    c.quadraticCurveTo(x + innerR, y - innerR, x + outerR, y);
    c.quadraticCurveTo(x + innerR, y + innerR, x, y + outerR);
    c.quadraticCurveTo(x - innerR, y + innerR, x - outerR, y);
    c.quadraticCurveTo(x - innerR, y - innerR, x, y - outerR);
    c.closePath();
    c.fill();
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

    // 2. 8 micro-sparks harmonized to active Cotton Candy / Cinema / Flexoki theme
    const palettes = {
      'cotton-dark': ['#A8D4FF', '#FFFFFF', '#FFB6DC', '#7CC4FF'],
      'cotton-light': ['#4B9EFF', '#8CC8FF', '#F472B6', '#38BDF8'],
      'cinema-light': ['#5B4CF0', '#8B5CF6', '#EC4899', '#10B981'],
      'cinema-dark': ['#818CF8', '#C084FC', '#F472B6', '#38BDF8'],
      midnight: ['#4385BE', '#3AA99F', '#DA702C', '#E1ECEB'],
      light: ['#205EA6', '#BC5215', '#24837B', '#AD8301']
    };
    const palette = palettes[prefs.theme] || palettes['cotton-dark'];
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
    vw = window.innerWidth;
    vh = window.innerHeight;
    if (vw <= 900 && activeSpatialCards.size > 0) {
      releaseAllSpatialCards(true);
    }
    cachedSpotlightCard = null;
    cachedSpotlightRect = null;
    if (!canvas || !ctx) return;
    dpr = 1;
    canvas.width = Math.floor(vw * dpr);
    canvas.height = Math.floor(vh * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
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

    const isCottonDark = prefs.theme === 'cotton-dark';
    const isCottonLight = prefs.theme === 'cotton-light';
    const isCinemaLight = prefs.theme === 'cinema-light';
    const isCinemaDark = prefs.theme === 'cinema-dark';
    const isLight = isLightTheme(prefs.theme);

    const fxRgb = isCottonDark
      ? '168, 212, 255'
      : (isCottonLight
        ? '75, 158, 255'
        : (isCinemaLight
          ? '91, 76, 240'
          : (isCinemaDark ? '167, 139, 250' : (prefs.theme === 'midnight' ? '67, 133, 190' : '32, 94, 166'))));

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
          if (isCottonDark) {
            ctx.fillStyle = p.crystal
              ? `rgba(255, 255, 255, ${(p.alpha * 0.80).toFixed(2)})`
              : `rgba(168, 212, 255, ${(p.alpha * 0.56).toFixed(2)})`;
          } else if (isCottonLight) {
            ctx.fillStyle = p.crystal
              ? `rgba(255, 255, 255, ${(p.alpha * 0.85).toFixed(2)})`
              : `rgba(104, 174, 255, ${(p.alpha * 0.42).toFixed(2)})`;
          } else if (isCinemaLight) {
            ctx.fillStyle = p.crystal
              ? `rgba(255, 255, 255, ${(p.alpha * 0.78).toFixed(2)})`
              : `rgba(116, 128, 224, ${(p.alpha * 0.34).toFixed(2)})`;
          } else if (isCinemaDark) {
            ctx.fillStyle = p.crystal
              ? `rgba(244, 244, 255, ${(p.alpha * 0.72).toFixed(2)})`
              : `rgba(196, 181, 253, ${(p.alpha * 0.46).toFixed(2)})`;
          } else if (isLight) {
            ctx.fillStyle = `rgba(32, 94, 166, ${(p.alpha * 0.38).toFixed(2)})`;
          } else {
            ctx.fillStyle = `rgba(255, 252, 240, ${(p.alpha * 0.78).toFixed(2)})`;
          }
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
            ? `hsla(${p.hue}, 78%, 72%, ${(p.alpha * 0.66).toFixed(2)})`
            : `hsla(${p.hue}, 86%, 82%, ${(p.alpha * 0.86).toFixed(2)})`;
          ctx.fill();
          ctx.restore();
        } else if (mode === 'starlight') {
          p.x += (p.vx + Math.sin(p.phase) * 12 + breeze * 0.22) * dt;
          p.y += p.vy * dt;
          if (p.y < -18 || p.x < -24 || p.x > vw + 24) {
            initParticle(p, false);
            continue;
          }
          const twinkle = 0.42 + 0.58 * (0.5 + 0.5 * Math.sin(p.phase * (p.twinkleSpeed || 2.1)));
          const rgb = isLight ? (p.lightTint || '75, 158, 255') : (p.tint || '168, 212, 255');
          const alphaScale = isLight ? 0.62 : 0.92;
          const a = Math.min(1, p.alpha * twinkle * alphaScale);

          if (p.isDiamond) {
            // Soft ambient halo behind 4-point diamond star
            const haloR = p.r * (1.2 + twinkle * 0.45);
            ctx.beginPath();
            ctx.arc(p.x, p.y, haloR, 0, Math.PI * 2);
            ctx.fillStyle = `rgba(${rgb}, ${(a * 0.18).toFixed(3)})`;
            ctx.fill();

            // Crisp 4-point Cotton Candy diamond sparkle (✦)
            const starR = p.r * (0.8 + twinkle * 0.35);
            ctx.fillStyle = `rgba(${rgb}, ${a.toFixed(3)})`;
            drawDiamondStar(ctx, p.x, p.y, starR, starR * 0.22);

            // Bright white center glint on dark skies
            if (!isLight && twinkle > 0.65) {
              ctx.beginPath();
              ctx.arc(p.x, p.y, Math.max(0.7, starR * 0.16), 0, Math.PI * 2);
              ctx.fillStyle = `rgba(255, 255, 255, ${(a * 0.95).toFixed(3)})`;
              ctx.fill();
            }
          } else {
            // Soft glowing Cotton Candy orb (halo + crisp core)
            ctx.beginPath();
            ctx.arc(p.x, p.y, p.r * 2.1, 0, Math.PI * 2);
            ctx.fillStyle = `rgba(${rgb}, ${(a * 0.16).toFixed(3)})`;
            ctx.fill();

            ctx.beginPath();
            ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
            ctx.fillStyle = `rgba(${rgb}, ${a.toFixed(3)})`;
            ctx.fill();
          }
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
          ctx.strokeStyle = isCottonDark
            ? `rgba(168, 212, 255, ${(p.alpha * 0.72).toFixed(2)})`
            : (isCottonLight
              ? `rgba(75, 158, 255, ${(p.alpha * 0.52).toFixed(2)})`
              : (isCinemaLight
                ? `rgba(99, 102, 241, ${(p.alpha * 0.48).toFixed(2)})`
                : (isCinemaDark
                  ? `rgba(167, 139, 250, ${(p.alpha * 0.72).toFixed(2)})`
                  : (isLight
                    ? `rgba(32, 94, 166, ${(p.alpha * 0.68).toFixed(2)})`
                    : `rgba(58, 169, 159, ${p.alpha.toFixed(2)})`))));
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

    // 1. Scroll Progress Ribbon (compositor-only scaleX!) + Floating Header elevation
    const ribbon = document.getElementById('scrollProgressRibbon');
    if (ribbon) {
      ribbon.style.transform = `scaleX(${pct.toFixed(4)})`;
    }
    const topbar = document.getElementById('dcTopbar');
    if (topbar) {
      topbar.classList.toggle('is-scrolled', y > 24);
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

  // ---- Staggered Spring Card Entrance Observer (clears .fx-revealing after settle so hover/3D stays instant!) ----
  let cardRevealObserver = null;
  function observeNewCards(rootEl) {
    if (!rootEl) return;
    const cards = rootEl.querySelectorAll(
      '.card:not([data-fx-bound]), .comic-card:not([data-fx-bound]), .portal-card:not([data-fx-bound]), .cinema-media-card:not([data-fx-bound]), .cinema-top-card:not([data-fx-bound]), .story-group-card:not([data-fx-bound]), .story-hub-card:not([data-fx-bound]), .cinema-topic-card:not([data-fx-bound])'
    );
    if (cards.length === 0) return;

    if (!prefs.scrollMotion || typeof IntersectionObserver === 'undefined') {
      cards.forEach(c => {
        c.dataset.fxBound = '1';
        c.classList.remove('fx-reveal-pending', 'fx-revealing');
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
          const delayMs = Math.min(idx * 28, 160);
          el.style.transitionDelay = `${delayMs}ms`;
          el.classList.add('fx-revealing');
          el.classList.remove('fx-reveal-pending');
          el.classList.add('fx-revealed');
          setTimeout(() => {
            el.style.transitionDelay = '';
            el.classList.remove('fx-revealing');
          }, 480 + delayMs);
          idx++;
        });
      }, { rootMargin: '60px 0px', threshold: 0.06 });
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

  // ---- SpatialVideoCard 3D Spring Perspective Engine (stiffness: 240, damping: 20, ±12deg, Z-depth + Cotton Glare) ----
  const SPATIAL_SELECTOR = '.card, .comic-card, .cinema-media-card, .cinema-top-card, .story-group-card, .story-hub-card, .cinema-topic-card, .portal-card';
  const SPRING_STIFFNESS = 240;
  const SPRING_DAMPING = 20;
  const MAX_TILT_DEG = 12;
  const HOVER_LIFT_PX = -6;
  const HOVER_SCALE = 1.028;

  const activeSpatialCards = new Map(); // stageEl -> SpringState
  let currentHoveredSpatialEl = null;
  let currentHoveredSpatialCard = null;
  let spatialRafId = null;
  let spatialLastTs = 0;
  let cachedSpotlightCard = null;
  let cachedSpotlightRect = null;
  let pendingPointerEvent = null;
  let pointerRafPending = false;

  function isSpatialPreferenceActive() {
    return Boolean(prefs.spotlight && (!reducedMotion || prefs.spatialOverride));
  }

  function canRunSpatialNow() {
    return Boolean(
      isSpatialPreferenceActive() &&
      !lastPointerWasTouch &&
      window.innerWidth > 900
    );
  }

  function resolveSpatialStage(card) {
    if (!card) return null;
    // Tilt the full .cinema-media-card so hovering the title area below never clamps py=+0.5!
    if (card.classList.contains('cinema-top-card')) {
      return card.querySelector('.cinema-top-frame') || card;
    }
    return card;
  }

  function getCardMaxTiltDeg(card) {
    if (card.classList.contains('cinema-topic-card')) return 9.5;
    if (card.classList.contains('story-group-card') || card.classList.contains('story-hub-card')) return 10.5;
    return MAX_TILT_DEG;
  }

  function measureUntransformedRect(el) {
    const prevTransform = el.style.transform;
    if (prevTransform) {
      el.style.transform = 'none';
    }
    const rect = el.getBoundingClientRect();
    if (prevTransform) {
      el.style.transform = prevTransform;
    }
    return rect;
  }

  function ensureSpatialState(stageEl, cardEl) {
    let st = activeSpatialCards.get(stageEl);
    if (!st) {
      st = {
        cardEl,
        rx: 0, ry: 0, vx: 0, vy: 0,
        tx: 0, ty: 0,
        lift: 0, vLift: 0, tLift: 0,
        sc: 1, vSc: 0, tSc: 1,
        gx: 50, gy: 50, tgx: 50, tgy: 50,
        go: 0, tgo: 0,
        hovered: false
      };
      activeSpatialCards.set(stageEl, st);
    } else {
      st.cardEl = cardEl;
    }
    return st;
  }

  function clearSpatialElementStyles(el, cardEl) {
    el.style.transform = '';
    el.style.removeProperty('--sx');
    el.style.removeProperty('--sy');
    el.style.removeProperty('--sgx');
    el.style.removeProperty('--sgy');
    el.style.removeProperty('--sgo');
    el.classList.remove('is-spatial-tilting', 'is-spatial-active');
    if (cardEl && cardEl !== el) {
      cardEl.classList.remove('is-spatial-active');
    }
  }

  function releaseSpatialCard(stageEl) {
    if (!stageEl) return;
    const st = activeSpatialCards.get(stageEl);
    if (!st) return;
    st.hovered = false;
    st.tx = 0;
    st.ty = 0;
    st.tLift = 0;
    st.tSc = 1;
    st.tgo = 0;
    stageEl.classList.remove('is-spatial-active');
    if (st.cardEl && st.cardEl !== stageEl) st.cardEl.classList.remove('is-spatial-active');
    startSpatialLoop();
  }

  function releaseAllSpatialCards(immediate = false) {
    currentHoveredSpatialEl = null;
    currentHoveredSpatialCard = null;
    cachedSpotlightCard = null;
    cachedSpotlightRect = null;
    if (immediate) {
      activeSpatialCards.forEach((st, el) => {
        clearSpatialElementStyles(el, st.cardEl);
      });
      activeSpatialCards.clear();
      if (spatialRafId) {
        cancelAnimationFrame(spatialRafId);
        spatialRafId = null;
      }
      spatialLastTs = 0;
      return;
    }
    activeSpatialCards.forEach((_, el) => releaseSpatialCard(el));
  }

  function tickSpatialSprings(ts) {
    if (isTabHidden || !canRunSpatialNow()) {
      releaseAllSpatialCards(true);
      return;
    }
    const rawDt = spatialLastTs
      ? Math.min(0.1, Math.max(0.008, (ts - spatialLastTs) / 1000))
      : 0.016;
    spatialLastTs = ts;
    const subSteps = Math.min(6, Math.max(1, Math.ceil(rawDt / 0.016)));
    const dt = rawDt / subSteps;

    let anyMoving = false;
    const toRemove = [];

    activeSpatialCards.forEach((st, el) => {
      if (!el.isConnected) {
        toRemove.push(el);
        return;
      }
      // Sub-stepped semi-implicit Euler damped spring (lively 240/20 on hover, crisp 240/28 on settle!)
      const damp = st.hovered ? SPRING_DAMPING : 28;
      for (let s = 0; s < subSteps; s++) {
        const ax = SPRING_STIFFNESS * (st.tx - st.rx) - damp * st.vx;
        const ay = SPRING_STIFFNESS * (st.ty - st.ry) - damp * st.vy;
        const al = SPRING_STIFFNESS * (st.tLift - st.lift) - damp * st.vLift;
        const as = SPRING_STIFFNESS * (st.tSc - st.sc) - damp * st.vSc;

        st.vx += ax * dt;
        st.vy += ay * dt;
        st.vLift += al * dt;
        st.vSc += as * dt;

        st.rx += st.vx * dt;
        st.ry += st.vy * dt;
        st.lift += st.vLift * dt;
        st.sc += st.vSc * dt;
      }

      // Smooth counter-moving optical glare tracking & opacity decay
      const gLerp = Math.min(1, rawDt * 15);
      st.gx += (st.tgx - st.gx) * gLerp;
      st.gy += (st.tgy - st.gy) * gLerp;
      st.go += (st.tgo - st.go) * Math.min(1, rawDt * (st.tgo === 0 ? 16 : 14));

      const scStr = st.sc.toFixed(4);
      el.classList.add('is-spatial-tilting');
      el.style.transform = `perspective(720px) rotateX(${st.rx.toFixed(3)}deg) rotateY(${st.ry.toFixed(3)}deg) translate3d(0, ${st.lift.toFixed(2)}px, 0) scale3d(${scStr}, ${scStr}, ${scStr})`;
      // Opposite dynamic tilt shadows + specular glare coordinates
      el.style.setProperty('--sx', `${(-st.ry * 1.4).toFixed(1)}px`);
      el.style.setProperty('--sy', `${(st.rx * 1.4 + 18).toFixed(1)}px`);
      el.style.setProperty('--sgx', `${st.gx.toFixed(1)}%`);
      el.style.setProperty('--sgy', `${st.gy.toFixed(1)}%`);
      el.style.setProperty('--sgo', st.go.toFixed(3));

      const settled = !st.hovered &&
        Math.abs(st.rx) < 0.04 && Math.abs(st.ry) < 0.04 &&
        Math.abs(st.vx) < 0.25 && Math.abs(st.vy) < 0.25 &&
        Math.abs(st.lift) < 0.08 && Math.abs(st.vLift) < 0.3 &&
        Math.abs(st.sc - 1) < 0.001 && Math.abs(st.vSc) < 0.01 &&
        st.go < 0.02;

      if (settled) {
        toRemove.push(el);
      } else {
        anyMoving = true;
      }
    });

    for (let i = 0; i < toRemove.length; i++) {
      const el = toRemove[i];
      const st = activeSpatialCards.get(el);
      clearSpatialElementStyles(el, st && st.cardEl);
      activeSpatialCards.delete(el);
    }

    if (anyMoving && activeSpatialCards.size > 0) {
      spatialRafId = requestAnimationFrame(tickSpatialSprings);
    } else {
      spatialRafId = null;
      spatialLastTs = 0;
    }
  }

  function startSpatialLoop() {
    if (spatialRafId || activeSpatialCards.size === 0) return;
    spatialLastTs = 0;
    spatialRafId = requestAnimationFrame(tickSpatialSprings);
  }

  function processPointerMoveFrame() {
    pointerRafPending = false;
    const e = pendingPointerEvent;
    if (!e) return;
    pendingPointerEvent = null;

    if (e.pointerType === 'touch') {
      if (!lastPointerWasTouch) {
        lastPointerWasTouch = true;
        document.body.classList.add('fx-touch-device');
        releaseAllSpatialCards(true);
      }
      return;
    }

    // Real mouse or pen moved -> immediately unlock hybrid touch laptops!
    if (lastPointerWasTouch || document.body.classList.contains('fx-touch-device')) {
      lastPointerWasTouch = false;
      document.body.classList.remove('fx-touch-device');
      syncQuickSpatialToggle();
    }

    mouseVx = e.clientX - lastMouseX;
    lastMouseX = e.clientX;
    mouseX = e.clientX;
    mouseY = e.clientY;
    if (prefs.cursorTrail) spawnTrailDot(e.clientX, e.clientY);

    if (!canRunSpatialNow()) return;

    const target = e.target;
    const card = target && target.closest ? target.closest(SPATIAL_SELECTOR) : null;
    if (card) {
      const stageEl = resolveSpatialStage(card);
      if (currentHoveredSpatialEl && currentHoveredSpatialEl !== stageEl) {
        releaseSpatialCard(currentHoveredSpatialEl);
      }
      if (card !== cachedSpotlightCard || !cachedSpotlightRect) {
        cachedSpotlightCard = card;
        cachedSpotlightRect = measureUntransformedRect(stageEl);
      }
      const rect = cachedSpotlightRect;
      const rxPx = e.clientX - rect.left;
      const ryPx = e.clientY - rect.top;
      card.style.setProperty('--mx', `${rxPx.toFixed(0)}px`);
      card.style.setProperty('--my', `${ryPx.toFixed(0)}px`);

      // Normalized offset in [-0.5, +0.5] relative to untransformed card center
      const px = Math.max(-0.5, Math.min(0.5, rxPx / Math.max(1, rect.width) - 0.5));
      const py = Math.max(-0.5, Math.min(0.5, ryPx / Math.max(1, rect.height) - 0.5));
      const maxDeg = getCardMaxTiltDeg(card);

      const st = ensureSpatialState(stageEl, card);
      st.hovered = true;
      st.tx = Math.max(-maxDeg, Math.min(maxDeg, -py * (maxDeg * 2)));
      st.ty = Math.max(-maxDeg, Math.min(maxDeg, px * (maxDeg * 2)));
      st.tLift = HOVER_LIFT_PX;
      st.tSc = HOVER_SCALE;
      // Counter-moving optical glare across card plane
      st.tgx = (0.5 - px) * 100;
      st.tgy = (0.5 - py) * 100;
      st.tgo = 1;

      stageEl.classList.add('is-spatial-tilting', 'is-spatial-active');
      if (card !== stageEl) card.classList.add('is-spatial-active');
      currentHoveredSpatialEl = stageEl;
      currentHoveredSpatialCard = card;
      startSpatialLoop();
    } else if (currentHoveredSpatialEl) {
      releaseSpatialCard(currentHoveredSpatialEl);
      currentHoveredSpatialEl = null;
      currentHoveredSpatialCard = null;
      cachedSpotlightCard = null;
      cachedSpotlightRect = null;
    }
  }

  function handleDelegatedPointerMove(e) {
    if (e.pointerType === 'touch') {
      if (!lastPointerWasTouch) {
        lastPointerWasTouch = true;
        document.body.classList.add('fx-touch-device');
        releaseAllSpatialCards(true);
      }
      return;
    }
    pendingPointerEvent = e;
    if (!pointerRafPending) {
      pointerRafPending = true;
      requestAnimationFrame(processPointerMoveFrame);
    }
  }

  function handleAnyScrollInvalidate() {
    cachedSpotlightCard = null;
    cachedSpotlightRect = null;
    if (currentHoveredSpatialEl) {
      const under = document.elementFromPoint(mouseX, mouseY);
      if (!under || !currentHoveredSpatialCard || !currentHoveredSpatialCard.contains(under)) {
        releaseAllSpatialCards(false);
      }
    }
  }

  // ---- Apply Preferences to DOM & FX Studio UI ----
  const THEME_META_COLORS = {
    'cotton-dark': '#0A162E',
    'cotton-light': '#ECF5FF',
    'cinema-light': '#EEF1FB',
    'cinema-dark': '#0F0F11',
    midnight: '#0A101D',
    light: '#FCF9F2'
  };

  function syncQuickThemeIcons(activeTheme) {
    const lightNow = isLightTheme(activeTheme);
    const glyph = lightNow ? '🌙' : '☀️';
    const label = lightNow ? 'Chuyển sang Điện Ảnh Tối' : 'Chuyển sang Thấu Kính Sáng (tutienhoi)';
    const deskIcon = document.getElementById('quickThemeIcon');
    if (deskIcon) deskIcon.textContent = glyph;
    const mobIcon = document.getElementById('mobileQuickThemeIcon');
    if (mobIcon) mobIcon.textContent = glyph;
    const deskBtn = document.getElementById('btnQuickThemeToggle');
    if (deskBtn) {
      deskBtn.title = label;
      deskBtn.setAttribute('aria-pressed', String(!lightNow));
    }
    const mobBtn = document.getElementById('btnMobileQuickTheme');
    if (mobBtn) {
      mobBtn.title = label;
      mobBtn.setAttribute('aria-pressed', String(!lightNow));
    }
  }

  function syncQuickSpatialToggle() {
    const btn = document.getElementById('btnQuickSpatialToggle');
    if (!btn) return;
    const isOn = Boolean(isSpatialPreferenceActive() && !lastPointerWasTouch);
    btn.classList.toggle('is-on', isOn);
    btn.setAttribute('aria-pressed', String(isOn));
    btn.title = isOn ? 'Spatial 3D Card đang BẬT (bấm để tắt)' : 'Spatial 3D Card đang TẮT (bấm để bật)';
  }

  function applyPrefsToDom() {
    const activeTheme = VALID_THEMES.has(prefs.theme) ? prefs.theme : DEFAULT_PREFS.theme;
    prefs.theme = activeTheme;
    const spatialActive = isSpatialPreferenceActive();

    document.body.dataset.theme = activeTheme;
    document.body.dataset.loader = prefs.loaderStyle || 'arc';
    document.body.classList.toggle('fx-no-scroll', !prefs.scrollMotion);
    document.body.classList.toggle('fx-no-spotlight', !spatialActive);
    document.body.classList.toggle('fx-spatial-override', Boolean(prefs.spatialOverride && prefs.spotlight));
    document.body.classList.toggle('fx-touch-device', lastPointerWasTouch);

    if (!spatialActive) {
      releaseAllSpatialCards(true);
    }

    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', THEME_META_COLORS[activeTheme] || '#EEF1FB');
    syncQuickThemeIcons(activeTheme);
    syncQuickSpatialToggle();

    if (window.HyuScrollCraft && typeof window.HyuScrollCraft.setEnabled === 'function') {
      window.HyuScrollCraft.setEnabled(Boolean(prefs.scrollMotion));
    }

    if (window.HyuAndroidBridge && typeof window.HyuAndroidBridge.setSystemTheme === 'function') {
      try { window.HyuAndroidBridge.setSystemTheme(activeTheme); } catch (e) {}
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

  function toggleSpatial3D() {
    const currentlyActive = isSpatialPreferenceActive();
    if (!currentlyActive) {
      prefs.spotlight = true;
      prefs.spatialOverride = true;
      lastPointerWasTouch = false;
      document.body.classList.remove('fx-touch-device');
    } else {
      prefs.spotlight = false;
      prefs.spatialOverride = false;
    }
    savePrefs();
    applyPrefsToDom();
    if (typeof window.showToast === 'function') {
      window.showToast(
        prefs.spotlight ? 'Đã bật hiệu ứng Spatial 3D Card' : 'Đã tắt hiệu ứng Spatial 3D Card',
        prefs.spotlight ? '🧊' : '⏹️'
      );
    }
    return prefs.spotlight;
  }

  function toggleCinemaMode() {
    const lightNow = isLightTheme(prefs.theme);
    prefs.theme = lightNow ? 'cinema-dark' : 'cinema-light';
    savePrefs();
    applyPrefsToDom();
    if (typeof window.showToast === 'function') {
      window.showToast(
        prefs.theme === 'cinema-light' ? 'Đã chuyển sang Thấu Kính Sáng (tutienhoi)' : 'Đã chuyển sang Điện Ảnh Tối',
        prefs.theme === 'cinema-light' ? '🌸' : '🌙'
      );
    }
    return prefs.theme;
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
          <div class="fx-sec-label">Bảng Màu Thấu Kính Sáng &amp; Điện Ảnh</div>
          <div class="fx-pill-grid cols-5">
            <button type="button" class="fx-opt-btn" data-fx-theme="cinema-light" onclick="HyuFX.setPref('theme','cinema-light')">🌸 Kính Sáng (tutienhoi)</button>
            <button type="button" class="fx-opt-btn" data-fx-theme="cinema-dark" onclick="HyuFX.setPref('theme','cinema-dark')">🌙 Điện Ảnh Tối</button>
            <button type="button" class="fx-opt-btn" data-fx-theme="cotton-dark" onclick="HyuFX.setPref('theme','cotton-dark')">☁️ Mây Đêm (Cotton)</button>
            <button type="button" class="fx-opt-btn" data-fx-theme="cotton-light" onclick="HyuFX.setPref('theme','cotton-light')">🌤️ Mây Sáng (Cotton)</button>
            <button type="button" class="fx-opt-btn" style="grid-column:1/-1;" data-fx-theme="light" onclick="HyuFX.setPref('theme','light')">📜 Giấy Kem</button>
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
          <div class="fx-sec-label">Hiệu Ứng Thời Tiết / Bầu Trời</div>
          <div class="fx-pill-grid cols-5">
            <button type="button" class="fx-opt-btn" data-fx-part="starlight" onclick="HyuFX.setPref('particles','starlight')">✦ Sao Bông Đường</button>
            <button type="button" class="fx-opt-btn" data-fx-part="snow" onclick="HyuFX.setPref('particles','snow')">❄️ Tuyết rơi</button>
            <button type="button" class="fx-opt-btn" data-fx-part="sakura" onclick="HyuFX.setPref('particles','sakura')">🌸 Anh đào</button>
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
            <span>Chuyển động cuộn ScrollCraft &amp; Parallax</span>
            <input type="checkbox" id="fxToggleScroll" onchange="HyuFX.setPref('scrollMotion', this.checked)">
          </label>
          <label class="fx-toggle-row">
            <span>Hiệu ứng tia sáng khi nhấp chuột</span>
            <input type="checkbox" id="fxToggleClick" onchange="HyuFX.setPref('clickSparks', this.checked)">
          </label>
          <label class="fx-toggle-row">
            <span>Thẻ Video 3D Tilt &amp; Phản Quang (Spatial Card)</span>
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
        <span>Cotton Candy 3D Engine v3</span>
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
      fxToggleSpotlight: isSpatialPreferenceActive(),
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
      if (isTabHidden) {
        releaseAllSpatialCards(true);
      } else if (prefs.particles !== 'off' || hasActiveTransientFx()) {
        ensureLoopRunning();
      }
    });

    // Always attach live pointer delegation (supports hybrid touch+mouse laptops & explicit 3D opt-in!)
    if ('PointerEvent' in window) {
      window.addEventListener('pointermove', handleDelegatedPointerMove, { passive: true });
      document.addEventListener('pointerleave', () => releaseAllSpatialCards(false), { passive: true });
    } else {
      window.addEventListener('mousemove', handleDelegatedPointerMove, { passive: true });
    }
    document.addEventListener('mouseleave', () => releaseAllSpatialCards(false), { passive: true });
    window.addEventListener('blur', () => releaseAllSpatialCards(false), { passive: true });

    window.addEventListener('mousedown', (e) => {
      if (e.button === 0) spawnClickBurst(e.clientX, e.clientY);
      const pop = document.getElementById('fxStudioPopout');
      if (pop && pop.classList.contains('active')) {
        if (!pop.contains(e.target) && !e.target.closest('#btnTopbarFxStudio') && !e.target.closest('#guild-fx') && !e.target.closest('#btnMobileFxStudio')) {
          toggleStudio(false);
        }
      }
    }, { passive: true });

    // Capture ALL scroll events (window + horizontal .cinema-track + inner scrollers) to invalidate cached rects!
    document.addEventListener('scroll', handleAnyScrollInvalidate, { capture: true, passive: true });
    window.addEventListener('scroll', () => {
      cachedSpotlightCard = null;
      cachedSpotlightRect = null;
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
      if (key === 'spotlight') {
        prefs.spatialOverride = Boolean(value);
        if (value) {
          lastPointerWasTouch = false;
          document.body.classList.remove('fx-touch-device');
        }
      }
      savePrefs();
      applyPrefsToDom();
    },
    setTheme(theme) {
      prefs.theme = VALID_THEMES.has(theme) ? theme : DEFAULT_PREFS.theme;
      savePrefs();
      applyPrefsToDom();
    },
    toggleCinemaMode,
    toggleSpatial3D,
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
