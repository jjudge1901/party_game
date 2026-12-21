/* ============================================================
   Double J's Arcade — Spatial Stage & CSS Camera Rig
   Manages ENTRANCE -> CABINET_WALKUP -> TV_TAKEOVER states,
   per-theme 16:9 SVG hitboxes, Style A/B/LITE persistence,
   direct-entry (/join/:code & reconnect) bypass, and hotkey safety.
   ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(root);
  } else {
    root.ArcadeStage = factory(root);
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  const cfg = (root && root.ArcadeConfig) || null;
  const THEME_KEY = (cfg && cfg.DJ_PREF_KEYS && cfg.DJ_PREF_KEYS.theme) || 'dj_theme';
  const LITE_KEY = (cfg && cfg.DJ_PREF_KEYS && cfg.DJ_PREF_KEYS.lite) || 'dj_lite';
  const STATES = Object.freeze({
    ENTRANCE: 'ENTRANCE',
    CABINET_WALKUP: 'CABINET_WALKUP',
    TV_TAKEOVER: 'TV_TAKEOVER',
  });

  // Per-theme cabinet camera zoom origins matching entrance_style_{a,b}.webp (1600x900)
  const CABINET_TARGETS = Object.freeze({
    analog: Object.freeze({
      wedge_wars: Object.freeze({ origin: '28% 52%', scale: 2.15 }),
      would_you_rather: Object.freeze({ origin: '49% 50%', scale: 2.2 }),
      buzzer_blitz: Object.freeze({ origin: '67% 52%', scale: 2.15 }),
    }),
    pixel: Object.freeze({
      would_you_rather: Object.freeze({ origin: '24% 56%', scale: 2.2 }),
      wedge_wars: Object.freeze({ origin: '44% 55%', scale: 2.3 }),
      buzzer_blitz: Object.freeze({ origin: '80% 56%', scale: 2.2 }),
    }),
  });

  function isEditableTarget(el) {
    if (!el) return false;
    const tag = (el.tagName || '').toUpperCase();
    return tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || Boolean(el.isContentEditable);
  }

  function readStorage(key, fallback) {
    if (cfg && typeof cfg.readLocalPref === 'function') return cfg.readLocalPref(root, key, fallback);
    try {
      if (root && root.localStorage && typeof root.localStorage.getItem === 'function') {
        const val = root.localStorage.getItem(key);
        return val === null ? fallback : val;
      }
    } catch {
      // Ignore storage access restrictions
    }
    return fallback;
  }

  function writeStorage(key, value) {
    if (cfg && typeof cfg.writeLocalPref === 'function') {
      cfg.writeLocalPref(root, key, value);
      return;
    }
    try {
      if (root && root.localStorage && typeof root.localStorage.setItem === 'function') {
        root.localStorage.setItem(key, value);
      }
    } catch {
      // Ignore storage access restrictions
    }
  }

  function prefersReducedMotion() {
    try {
      return Boolean(root && typeof root.matchMedia === 'function' && root.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch {
      return false;
    }
  }

  function shouldBypassEntrance({ pathname = '', hash = '', hasSavedHost = false, hasSavedSeat = false } = {}) {
    if (/^\/join\/[a-zA-Z]{4}\/?$/.test(pathname)) return true;
    if (hasSavedHost || hasSavedSeat) return true;
    if (hash === '#host' || hash === '#join') return true;
    return false;
  }

  function createStageController(options = {}) {
    const doc = options.document || (root && root.document);
    const audio = options.audio || (root && root.ArcadeAudio) || null;
    const onEnterCabinet = typeof options.onEnterCabinet === 'function' ? options.onEnterCabinet : () => {};
    const onNavigateNav = typeof options.onNavigateNav === 'function' ? options.onNavigateNav : () => {};

    let currentState = STATES.ENTRANCE;
    let theme = readStorage(THEME_KEY, 'analog') === 'pixel' ? 'pixel' : 'analog';
    let lite = readStorage(LITE_KEY, 'false') === 'true';
    let walkupTimer = null;

    const $ = (id) => (doc && typeof doc.getElementById === 'function' ? doc.getElementById(id) : null);

    function applyThemeDom() {
      if (!doc || !doc.documentElement) return;
      doc.documentElement.setAttribute('data-theme', theme);
      doc.documentElement.setAttribute('data-lite', lite ? 'true' : 'false');

      const backdropImg = $('djEntranceBackdrop');
      if (backdropImg) {
        backdropImg.src = theme === 'pixel'
          ? '/assets/arcade/entrance_style_b.webp'
          : '/assets/arcade/entrance_style_a.webp';
      }

      const analogHitboxes = $('djHitboxesAnalog');
      const pixelHitboxes = $('djHitboxesPixel');
      if (analogHitboxes) analogHitboxes.classList.toggle('hidden', theme !== 'analog');
      if (pixelHitboxes) pixelHitboxes.classList.toggle('hidden', theme !== 'pixel');

      // Sync toggle buttons across Entrance HUD and Topbar
      const syncBtn = (id, label, pressed) => {
        const el = $(id);
        if (!el) return;
        if (label !== null) el.textContent = label;
        el.classList.toggle('active', Boolean(pressed));
        el.setAttribute('aria-pressed', String(Boolean(pressed)));
      };

      const styleLabel = theme === 'pixel' ? 'STYLE B · PIXEL' : 'STYLE A · ANALOG';
      syncBtn('djThemeToggleBtn', styleLabel, theme === 'pixel');
      syncBtn('djTopThemeBtn', styleLabel, theme === 'pixel');
      syncBtn('djLiteToggleBtn', lite ? 'LITE: ON' : 'LITE MODE', lite);
      syncBtn('djTopLiteBtn', lite ? 'LITE: ON' : 'LITE', lite);

      const soundOn = Boolean(audio && typeof audio.isEnabled === 'function' && audio.isEnabled());
      syncBtn('djSoundToggleBtn', soundOn ? 'SOUND: ON' : 'SOUND: OFF', soundOn);
      syncBtn('djTopSoundBtn', soundOn ? '🔊 ON' : '🔇 OFF', soundOn);
    }

    function applyStateDom() {
      const entranceEl = $('djEntranceStage');
      const shellEl = $('arcadeAppShell');
      const backBtn = $('djBackToFloorBtn');
      const cameraEl = $('djStageCamera');
      const flashEl = $('djCrtFlash');

      const showEntrance = currentState === STATES.ENTRANCE || currentState === STATES.CABINET_WALKUP;
      if (entranceEl) entranceEl.classList.toggle('hidden', !showEntrance);
      if (shellEl) shellEl.classList.toggle('hidden', showEntrance);
      if (backBtn) backBtn.classList.toggle('hidden', showEntrance);

      if (cameraEl && currentState === STATES.ENTRANCE) {
        cameraEl.style.transformOrigin = '50% 50%';
        cameraEl.style.transform = 'translate3d(0, 0, 0) scale(1)';
      }
      if (flashEl && currentState !== STATES.CABINET_WALKUP) {
        flashEl.classList.remove('active');
      }
    }

    function setTheme(nextTheme) {
      theme = nextTheme === 'pixel' ? 'pixel' : 'analog';
      writeStorage(THEME_KEY, theme);
      applyThemeDom();
      if (audio && typeof audio.playButtonClack === 'function') audio.playButtonClack();
      return theme;
    }

    function toggleTheme() {
      return setTheme(theme === 'analog' ? 'pixel' : 'analog');
    }

    function setLite(nextLite) {
      lite = Boolean(nextLite);
      writeStorage(LITE_KEY, lite ? 'true' : 'false');
      applyThemeDom();
      if (audio && typeof audio.playButtonClack === 'function') audio.playButtonClack();
      return lite;
    }

    function toggleLite() {
      return setLite(!lite);
    }

    function toggleSound() {
      if (!audio || typeof audio.toggle !== 'function') return false;
      const nowOn = audio.toggle();
      applyThemeDom();
      if (nowOn && typeof audio.playCoinDrop === 'function') {
        audio.playCoinDrop();
      }
      return nowOn;
    }

    function enterTakeover(targetTab = null) {
      if (walkupTimer) {
        clearTimeout(walkupTimer);
        walkupTimer = null;
      }
      currentState = STATES.TV_TAKEOVER;
      applyStateDom();
      if (targetTab) {
        onNavigateNav(targetTab);
      }
    }

    function returnToEntrance() {
      if (walkupTimer) {
        clearTimeout(walkupTimer);
        walkupTimer = null;
      }
      currentState = STATES.ENTRANCE;
      applyStateDom();
      if (audio && typeof audio.playButtonClack === 'function') audio.playButtonClack();
    }

    function walkUpToCabinet(cabinetId) {
      if (currentState === STATES.CABINET_WALKUP) return;

      if (audio && typeof audio.playCabinetDegauss === 'function') {
        audio.playCabinetDegauss();
      }

      const instant = lite || prefersReducedMotion();
      if (instant) {
        currentState = STATES.TV_TAKEOVER;
        applyStateDom();
        onEnterCabinet(cabinetId);
        return;
      }

      currentState = STATES.CABINET_WALKUP;
      const cameraEl = $('djStageCamera');
      const flashEl = $('djCrtFlash');
      const targets = CABINET_TARGETS[theme] || CABINET_TARGETS.analog;
      const target = targets[cabinetId] || { origin: '50% 50%', scale: 2.1 };

      if (cameraEl) {
        cameraEl.style.transformOrigin = target.origin;
        cameraEl.style.transform = `translate3d(0, 0, 0) scale(${target.scale})`;
      }

      walkupTimer = setTimeout(() => {
        if (flashEl) flashEl.classList.add('active');
        walkupTimer = setTimeout(() => {
          walkupTimer = null;
          currentState = STATES.TV_TAKEOVER;
          applyStateDom();
          onEnterCabinet(cabinetId);
        }, 120);
      }, 480);
    }

    function wireDomEvents() {
      const bindClick = (id, fn) => {
        const el = $(id);
        if (el && typeof el.addEventListener === 'function') {
          el.addEventListener('click', fn);
        }
      };

      bindClick('djThemeToggleBtn', toggleTheme);
      bindClick('djTopThemeBtn', toggleTheme);
      bindClick('djLiteToggleBtn', toggleLite);
      bindClick('djTopLiteBtn', toggleLite);
      bindClick('djSoundToggleBtn', toggleSound);
      bindClick('djTopSoundBtn', toggleSound);
      bindClick('djBackToFloorBtn', returnToEntrance);
      bindClick('djNavHostBtn', () => enterTakeover('host'));
      bindClick('djNavJoinBtn', () => enterTakeover('join'));

      // Delegate SVG hitbox & mobile cabinet card clicks
      const stageEl = $('djEntranceStage');
      if (stageEl && typeof stageEl.addEventListener === 'function') {
        stageEl.addEventListener('click', (ev) => {
          const hit = ev.target && typeof ev.target.closest === 'function'
            ? ev.target.closest('[data-cabinet]')
            : null;
          if (!hit) return;
          walkUpToCabinet(hit.dataset.cabinet);
        });

        stageEl.addEventListener('keydown', (ev) => {
          if (!ev || (ev.key !== 'Enter' && ev.key !== ' ')) return;
          const hit = ev.target && typeof ev.target.closest === 'function'
            ? ev.target.closest('[data-cabinet]')
            : null;
          if (!hit || (hit.tagName || '').toUpperCase() === 'BUTTON') return;
          ev.preventDefault();
          walkUpToCabinet(hit.dataset.cabinet);
        });

        // Subtle pointer parallax (+/- 1.5%) when in ENTRANCE and motion allowed
        let parallaxRaf = null;
        let pendingPointer = null;
        const flushParallax = () => {
          parallaxRaf = null;
          if (currentState !== STATES.ENTRANCE || !pendingPointer) return;
          if (typeof stageEl.getBoundingClientRect !== 'function') return;
          const rect = stageEl.getBoundingClientRect();
          if (!rect.width || !rect.height) return;
          const nx = ((pendingPointer.x - rect.left) / rect.width - 0.5) * -2;
          const ny = ((pendingPointer.y - rect.top) / rect.height - 0.5) * -2;
          const tx = (nx * 1.5).toFixed(2);
          const ty = (ny * 1.5).toFixed(2);
          const cameraEl = $('djStageCamera');
          if (cameraEl) cameraEl.style.transform = `translate3d(${tx}%, ${ty}%, 0) scale(1.03)`;
        };

        stageEl.addEventListener('pointermove', (ev) => {
          if (currentState !== STATES.ENTRANCE || lite || prefersReducedMotion()) return;
          pendingPointer = { x: ev.clientX, y: ev.clientY };
          if (root && typeof root.requestAnimationFrame === 'function') {
            if (!parallaxRaf) parallaxRaf = root.requestAnimationFrame(flushParallax);
          } else {
            flushParallax();
          }
        });

        stageEl.addEventListener('pointerleave', () => {
          if (parallaxRaf && root && typeof root.cancelAnimationFrame === 'function') {
            root.cancelAnimationFrame(parallaxRaf);
          }
          parallaxRaf = null;
          pendingPointer = null;
          if (currentState !== STATES.ENTRANCE) return;
          const cameraEl = $('djStageCamera');
          if (cameraEl) cameraEl.style.transform = 'translate3d(0, 0, 0) scale(1)';
        });
      }

      // Keyboard hotkeys: 1/2/3 quick-jump in ENTRANCE, ESC to pull back to floor
      if (doc && typeof doc.addEventListener === 'function') {
        doc.addEventListener('keydown', (ev) => {
          if (!ev || ev.altKey || ev.ctrlKey || ev.metaKey) return;
          if (isEditableTarget(ev.target) || isEditableTarget(doc.activeElement)) return;

          if (currentState === STATES.ENTRANCE) {
            if (ev.key === '1') {
              ev.preventDefault();
              walkUpToCabinet('wedge_wars');
            } else if (ev.key === '2') {
              ev.preventDefault();
              walkUpToCabinet('would_you_rather');
            } else if (ev.key === '3') {
              ev.preventDefault();
              walkUpToCabinet('buzzer_blitz');
            } else if (ev.key === '4') {
              ev.preventDefault();
              walkUpToCabinet('out_of_context');
            } else if (ev.key === '5') {
              ev.preventDefault();
              walkUpToCabinet('dont_say_it');
            }
          } else if (ev.key === 'Escape' && currentState === STATES.TV_TAKEOVER) {
            if (typeof options.canReturnToFloor === 'function' && !options.canReturnToFloor()) {
              return;
            }
            ev.preventDefault();
            returnToEntrance();
          }
        });
      }
    }

    function init(initOpts = {}) {
      applyThemeDom();
      const bypass = shouldBypassEntrance(initOpts);
      currentState = bypass ? STATES.TV_TAKEOVER : STATES.ENTRANCE;
      applyStateDom();
      wireDomEvents();
      return currentState;
    }

    return {
      STATES,
      init,
      getState: () => currentState,
      getTheme: () => theme,
      isLite: () => lite,
      setTheme,
      toggleTheme,
      setLite,
      toggleLite,
      toggleSound,
      walkUpToCabinet,
      enterTakeover,
      returnToEntrance,
    };
  }

  return {
    STATES,
    CABINET_TARGETS,
    isEditableTarget,
    shouldBypassEntrance,
    createStageController,
  };
}));
