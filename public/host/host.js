/* ============================================================
   Double J's Arcade Wedge Wars — Host Display Logic
   ============================================================ */

(function () {
  'use strict';

  // ════════════════════════════════════════════════════════════
  // DOM REFERENCES
  // ════════════════════════════════════════════════════════════

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => document.querySelectorAll(sel);

  const screens = {
    lobby: $('#lobby'),
    loading: $('#loading'),
    roundIntro: $('#roundIntro'),
    question: $('#question'),
    answerReveal: $('#answerReveal'),
    roundResults: $('#roundResults'),
    finalWagerStake: $('#finalWagerStake'),
    finalWagerQuestion: $('#finalWagerQuestion'),
    finalWagerReveal: $('#finalWagerReveal'),
    endgame: $('#endgame'),
    gameOver: $('#gameOver'),
    imposterRoleReveal: $('#imposterRoleReveal'),
    imposterClues: $('#imposterClues'),
    imposterIntermission: $('#imposterIntermission'),
    imposterDiscussion: $('#imposterDiscussion'),
    imposterVoting: $('#imposterVoting'),
    imposterVoteReveal: $('#imposterVoteReveal'),
    imposterGuess: $('#imposterGuess'),
    imposterRoundResults: $('#imposterRoundResults'),
  };

  // ════════════════════════════════════════════════════════════
  // STATE
  // ════════════════════════════════════════════════════════════

  let currentScreen = 'lobby';
  let socket = null;
  let isPaused = false;
  let timerInterval = null;
  let impTimerInterval = null;
  let fwTimerInterval = null;
  let fwTimerRemainingSec = 0;
  let fwTimerTotalSec = 0;
  let fwTimerTarget = null;
  let timerRemainingSec = 0;
  let timerTotalSec = 0;
  let timerOnComplete = null;
  let autoAdvanceTimeout = null;
  let autoAdvanceInterval = null;
  let roundIntroTimeout = null;
  let roundIntroInterval = null;

  const state = {
    selectedGame: 'wedgeWars', // 'wedgeWars' | 'imposter'
    players: [],
    settings: {
      rounds: 5,
      difficulty: 'standard',
      testMode: false,
      customTopic: '',
      enabledRoundTypes: (typeof ROUND_TYPES !== 'undefined' && Array.isArray(ROUND_TYPES))
        ? ROUND_TYPES.map((r) => r.id)
        : ['standard', 'freeText', 'blitz', 'closeCall', 'grabBag', 'switchagories', 'steal'],
      finalWager: true,
    },
    imposterSettings: {
      wordsPerGame: 5,
      clueRoundsPerWord: 2,
      imposterMode: 'fixed', // 'fixed' | 'random' | 'chaos' | 'custom'
      imposterCount: 1,
      imposterMin: 1,
      imposterMax: 2,
      selectedCategories: [], // empty = all 22 non-family categories
      customTopic: '',
      customWords: '',
      showCategory: true,
      showHint: true,
      impostersKnowEachOther: true,
      imposterNeverGoesFirst: false,
      lastChanceGuess: true,
      discussionSeconds: 90,
      useAI: true,
    },
    currentRound: 0,
    currentQuestion: null,
    currentCategory: null,
    scores: {},
    wedges: {},
    answeredPlayers: new Set(),
    isEndgame: false,
  };

  // ════════════════════════════════════════════════════════════
  // AUDIO MANAGER (Web Audio API — procedural sounds + AirPlay keep-alive)
  // ════════════════════════════════════════════════════════════

  const AudioManager = {
    ctx: null,
    masterGain: null,
    keepAliveStarted: false,
    muted: false,
    airplayAudioEl: null,

    _init() {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return false;
      if (!this.ctx) {
        try {
          this.ctx = new AudioCtx();
          this.masterGain = this.ctx.createGain();
          this.masterGain.gain.setValueAtTime(this.muted ? 0 : 0.9, this.ctx.currentTime);
        } catch (err) {
          this.ctx = null;
          this.masterGain = null;
          return false;
        }

        // Route via MediaStreamAudioDestination + HTMLAudioElement when supported so
        // macOS Safari AirPlay reliably forwards Web Audio output and keeps the channel warm.
        let routedViaMediaEl = false;
        try {
          if (typeof this.ctx.createMediaStreamDestination === 'function' && typeof Audio === 'function') {
            const dest = this.ctx.createMediaStreamDestination();
            this.masterGain.connect(dest);
            const audioEl = new Audio();
            audioEl.srcObject = dest.stream;
            audioEl.autoplay = true;
            audioEl.playsInline = true;
            audioEl.volume = 1.0;
            this.airplayAudioEl = audioEl;
            routedViaMediaEl = true;
          }
        } catch (err) {
          routedViaMediaEl = false;
        }
        if (!routedViaMediaEl) {
          this.masterGain.connect(this.ctx.destination);
        }

        this.ctx.onstatechange = () => {
          if (this.ctx && this.ctx.state === 'suspended' && !this.muted) {
            this.ctx.resume().catch(() => {});
          }
        };
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      if (this.airplayAudioEl && this.airplayAudioEl.paused && !this.muted) {
        this.airplayAudioEl.play().catch(() => {
          // Fallback to direct Web Audio destination if HTMLAudio autoplay is blocked
          try {
            this.masterGain.connect(this.ctx.destination);
          } catch (_) {}
        });
      }
      this._startKeepAlive();
      return true;
    },

    _startKeepAlive() {
      if (this.keepAliveStarted || !this.ctx || !this.masterGain) return;
      try {
        // Silent looping buffer keeps AirPlay receiver awake so short SFX aren't clipped
        const silentBuf = this.ctx.createBuffer(1, this.ctx.sampleRate, this.ctx.sampleRate);
        const src = this.ctx.createBufferSource();
        src.buffer = silentBuf;
        src.loop = true;
        const silentGain = this.ctx.createGain();
        silentGain.gain.value = 0.0001;
        src.connect(silentGain);
        silentGain.connect(this.masterGain);
        src.start();
        this.keepAliveStarted = true;
      } catch (_) {}
    },

    unlock() {
      this._init();
      if (this.airplayAudioEl && !this.muted) {
        this.airplayAudioEl.play().catch(() => {});
      }
    },

    toggleMute() {
      this.muted = !this.muted;
      this._init();
      if (this.masterGain && this.ctx) {
        this.masterGain.gain.setValueAtTime(this.muted ? 0 : 0.9, this.ctx.currentTime);
      }
      const btn = $('#soundToggleBtn');
      if (btn) {
        btn.classList.toggle('muted', this.muted);
        btn.textContent = this.muted ? '🔇 Sound Off' : '🔊 Sound On';
      }
      if (!this.muted) {
        this.playCorrect();
      }
    },

    _osc(freq, type, startTime, duration, gain) {
      if (this.muted) return;
      if (!this._init() || !this.ctx || !this.masterGain) return;
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = type || 'sine';
      o.frequency.setValueAtTime(freq, startTime);
      g.gain.setValueAtTime(gain || 0.22, startTime);
      g.gain.exponentialRampToValueAtTime(0.001, startTime + duration);
      o.connect(g);
      g.connect(this.masterGain);
      o.start(startTime);
      o.stop(startTime + duration);
    },

    playCorrect() {
      if (!this._init() || !this.ctx) return;
      const t = this.ctx.currentTime;
      this._osc(523.25, 'sine', t, 0.15, 0.18);       // C5
      this._osc(659.25, 'sine', t + 0.1, 0.15, 0.18);  // E5
      this._osc(783.99, 'sine', t + 0.2, 0.3, 0.2);    // G5
    },

    playIncorrect() {
      if (!this._init() || !this.ctx) return;
      const t = this.ctx.currentTime;
      this._osc(311.13, 'sawtooth', t, 0.2, 0.1);      // Eb4
      this._osc(277.18, 'sawtooth', t + 0.15, 0.3, 0.1); // Db4
    },

    playTick() {
      if (!this._init() || !this.ctx) return;
      const t = this.ctx.currentTime;
      this._osc(800, 'sine', t, 0.05, 0.08);
    },

    playUrgentTick() {
      if (!this._init() || !this.ctx) return;
      const t = this.ctx.currentTime;
      this._osc(1200, 'square', t, 0.06, 0.12);
    },

    playDramaticReveal() {
      if (!this._init() || !this.ctx) return;
      const t = this.ctx.currentTime;
      this._osc(220, 'sine', t, 0.4, 0.12);
      this._osc(277, 'sine', t + 0.2, 0.4, 0.12);
      this._osc(330, 'sine', t + 0.4, 0.4, 0.15);
      this._osc(440, 'sine', t + 0.6, 0.6, 0.18);
    },

    playRoundStart() {
      if (!this._init() || !this.ctx) return;
      const t = this.ctx.currentTime;
      this._osc(392, 'sine', t, 0.15, 0.15);        // G4
      this._osc(440, 'sine', t + 0.12, 0.15, 0.15);  // A4
      this._osc(523.25, 'sine', t + 0.24, 0.15, 0.18); // C5
      this._osc(659.25, 'sine', t + 0.36, 0.3, 0.2);   // E5
    },

    playWedgeEarned() {
      if (!this._init() || !this.ctx) return;
      const t = this.ctx.currentTime;
      const notes = [523.25, 587.33, 659.25, 783.99, 1046.5]; // C5 D5 E5 G5 C6
      notes.forEach((f, i) => {
        this._osc(f, 'sine', t + i * 0.08, 0.2, 0.15);
      });
    },

    playGameOver() {
      if (!this._init() || !this.ctx) return;
      const t = this.ctx.currentTime;
      // Triumphant chord sequence
      [523.25, 659.25, 783.99].forEach((f) => {
        this._osc(f, 'sine', t, 0.5, 0.12);
      });
      [587.33, 739.99, 880].forEach((f) => {
        this._osc(f, 'sine', t + 0.4, 0.5, 0.12);
      });
      [659.25, 830.61, 1046.5].forEach((f) => {
        this._osc(f, 'sine', t + 0.8, 0.8, 0.15);
      });
    },

    playCountdownFinal() {
      if (!this._init() || !this.ctx) return;
      const t = this.ctx.currentTime;
      this._osc(110, 'sine', t, 0.4, 0.2);
      this._osc(110, 'square', t, 0.4, 0.05);
    },
  };

  // ════════════════════════════════════════════════════════════
  // CONFETTI EFFECT (Canvas-based)
  // ════════════════════════════════════════════════════════════

  const Confetti = {
    canvas: null,
    ctx: null,
    particles: [],
    animId: null,

    init() {
      this.canvas = $('#confettiCanvas');
      this.ctx = this.canvas.getContext('2d');
      this._resize();
      window.addEventListener('resize', () => this._resize());
    },

    _resize() {
      this.canvas.width = window.innerWidth;
      this.canvas.height = window.innerHeight;
    },

    fire(count) {
      count = count || 120;
      const colors = CATEGORIES.map((c) => c.color);
      for (let i = 0; i < count; i++) {
        this.particles.push({
          x: Math.random() * this.canvas.width,
          y: Math.random() * -this.canvas.height,
          w: Math.random() * 10 + 4,
          h: Math.random() * 6 + 3,
          color: colors[Math.floor(Math.random() * colors.length)],
          vy: Math.random() * 3 + 2,
          vx: (Math.random() - 0.5) * 2,
          rotation: Math.random() * 360,
          rotationSpeed: (Math.random() - 0.5) * 10,
          opacity: 1,
        });
      }
      if (!this.animId) this._loop();
    },

    _loop() {
      this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.x += p.vx;
        p.y += p.vy;
        p.rotation += p.rotationSpeed;
        p.opacity -= 0.003;

        if (p.opacity <= 0 || p.y > this.canvas.height + 20) {
          this.particles.splice(i, 1);
          continue;
        }

        this.ctx.save();
        this.ctx.translate(p.x, p.y);
        this.ctx.rotate((p.rotation * Math.PI) / 180);
        this.ctx.globalAlpha = p.opacity;
        this.ctx.fillStyle = p.color;
        this.ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        this.ctx.restore();
      }

      if (this.particles.length > 0) {
        this.animId = requestAnimationFrame(() => this._loop());
      } else {
        this.animId = null;
      }
    },

    clear() {
      if (this.animId) {
        cancelAnimationFrame(this.animId);
        this.animId = null;
      }
      this.particles = [];
      if (this.ctx && this.canvas) {
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      }
    },
  };

  // ════════════════════════════════════════════════════════════
  // WEDGE PIE RENDERER (SVG)
  // ════════════════════════════════════════════════════════════

  function ensureWedgeGlowFilter() {
    if (document.getElementById('wedgeGlow')) return;
    const ns = 'http://www.w3.org/2000/svg';
    const sharedSvg = document.createElementNS(ns, 'svg');
    sharedSvg.setAttribute('aria-hidden', 'true');
    sharedSvg.setAttribute('width', '0');
    sharedSvg.setAttribute('height', '0');
    sharedSvg.style.position = 'absolute';
    sharedSvg.style.pointerEvents = 'none';

    const defs = document.createElementNS(ns, 'defs');
    const filter = document.createElementNS(ns, 'filter');
    filter.setAttribute('id', 'wedgeGlow');
    filter.setAttribute('x', '-50%');
    filter.setAttribute('y', '-50%');
    filter.setAttribute('width', '200%');
    filter.setAttribute('height', '200%');
    const blur = document.createElementNS(ns, 'feGaussianBlur');
    blur.setAttribute('stdDeviation', '2');
    blur.setAttribute('result', 'coloredBlur');
    const merge = document.createElementNS(ns, 'feMerge');
    const mn1 = document.createElementNS(ns, 'feMergeNode');
    mn1.setAttribute('in', 'coloredBlur');
    const mn2 = document.createElementNS(ns, 'feMergeNode');
    mn2.setAttribute('in', 'SourceGraphic');
    merge.appendChild(mn1);
    merge.appendChild(mn2);
    filter.appendChild(blur);
    filter.appendChild(merge);
    defs.appendChild(filter);
    sharedSvg.appendChild(defs);
    document.body.appendChild(sharedSvg);
  }

  function createWedgePie(wedges, size) {
    // wedges = { geo: true, ent: false, hist: true, art: false, sci: false, sport: false }
    ensureWedgeGlowFilter();
    size = size || 80;
    const r = size / 2 - 4;
    const cx = size / 2;
    const cy = size / 2;
    const sliceAngle = 60; // degrees per slice

    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 ' + size + ' ' + size);
    svg.setAttribute('width', size);
    svg.setAttribute('height', size);
    svg.classList.add('wedge-pie-svg');

    CATEGORIES.forEach((cat, i) => {
      const startAngle = i * sliceAngle - 90; // start from top
      const endAngle = startAngle + sliceAngle;
      const startRad = (startAngle * Math.PI) / 180;
      const endRad = (endAngle * Math.PI) / 180;

      const x1 = cx + r * Math.cos(startRad);
      const y1 = cy + r * Math.sin(startRad);
      const x2 = cx + r * Math.cos(endRad);
      const y2 = cy + r * Math.sin(endRad);

      const path = document.createElementNS(ns, 'path');
      const d = 'M' + cx + ',' + cy + ' L' + x1 + ',' + y1 + ' A' + r + ',' + r + ' 0 0,1 ' + x2 + ',' + y2 + ' Z';
      path.setAttribute('d', d);
      path.setAttribute('fill', cat.color);
      path.setAttribute('stroke', 'rgba(10,14,26,0.8)');
      path.setAttribute('stroke-width', '1.5');

      const filled = wedges && wedges[cat.id];
      path.classList.add(filled ? 'wedge-slice-filled' : 'wedge-slice-empty');
      path.setAttribute('data-category', cat.id);

      svg.appendChild(path);
    });

    const container = document.createElement('div');
    container.classList.add('wedge-pie-container');
    container.appendChild(svg);
    return container;
  }

  // Animate a new wedge being earned on an existing pie
  function animateWedgeEarn(pieContainer, categoryId) {
    const slice = pieContainer.querySelector('[data-category="' + categoryId + '"]');
    if (!slice) return;
    slice.classList.remove('wedge-slice-empty');
    slice.classList.add('wedge-slice-filled', 'wedge-slice-earned');
    AudioManager.playWedgeEarned();
    Confetti.fire(40);
  }

  // ════════════════════════════════════════════════════════════
  // SCREEN MANAGEMENT
  // ════════════════════════════════════════════════════════════

  function showScreen(screenId) {
    // Clear any pending auto-advances and Final Wager timers
    clearTimeout(autoAdvanceTimeout);
    clearInterval(autoAdvanceInterval);
    clearTimeout(roundIntroTimeout);
    clearInterval(roundIntroInterval);
    stopFinalWagerTimer();

    Object.keys(screens).forEach((id) => {
      screens[id].classList.remove('active');
      screens[id].classList.add('hidden');
    });

    if (screens[screenId]) {
      screens[screenId].classList.remove('hidden');
      // Force reflow to restart CSS animations
      void screens[screenId].offsetWidth;
      screens[screenId].classList.add('active');
    }
    currentScreen = screenId;
    if (screenId !== 'gameOver') {
      Confetti.clear();
    }
    const offlinePill = $('#offlineBankPill');
    if (offlinePill && screenId === 'lobby') {
      offlinePill.classList.add('hidden');
    }

    const exitBtn = $('#exitGameBtn');
    if (exitBtn) {
      exitBtn.classList.toggle('hidden', screenId === 'lobby');
    }
  }

  // ════════════════════════════════════════════════════════════
  // TIMER
  // ════════════════════════════════════════════════════════════

  function startTimer(seconds, onComplete) {
    clearInterval(timerInterval);
    const timerCircle = $('#timerCircle');
    const timerProgress = $('#timerProgress');
    const timerText = $('#timerText');

    if (!timerCircle || !timerProgress || !timerText) return;

    const circumference = 2 * Math.PI * 45; // r=45
    let remaining = seconds;
    timerRemainingSec = remaining;
    timerTotalSec = seconds;
    timerOnComplete = onComplete || null;

    timerText.textContent = remaining;
    timerProgress.style.strokeDasharray = circumference;
    timerProgress.style.strokeDashoffset = '0';
    timerCircle.classList.remove('timer-urgent');

    timerInterval = setInterval(() => {
      remaining--;
      if (remaining < 0) remaining = 0;
      timerRemainingSec = remaining;

      const fraction = 1 - remaining / timerTotalSec;
      timerProgress.style.strokeDashoffset = (fraction * circumference).toString();
      timerText.textContent = remaining;

      if (remaining <= 5 && remaining > 0) {
        timerCircle.classList.add('timer-urgent');
        AudioManager.playUrgentTick();
      } else if (remaining > 5) {
        AudioManager.playTick();
      }

      if (remaining <= 0) {
        clearInterval(timerInterval);
        timerInterval = null;
        AudioManager.playCountdownFinal();
        if (onComplete) onComplete();
      }
    }, 1000);
  }

  function stopTimer() {
    clearInterval(timerInterval);
    timerInterval = null;
    timerRemainingSec = 0;
    stopFinalWagerTimer();
  }

  function stopFinalWagerTimer(preserveState) {
    clearInterval(fwTimerInterval);
    fwTimerInterval = null;
    if (!preserveState) {
      fwTimerRemainingSec = 0;
      fwTimerTotalSec = 0;
      fwTimerTarget = null;
    }
  }

  function startFinalWagerTimer(circleSel, progressSel, textSel, seconds, totalSeconds) {
    stopFinalWagerTimer();
    const circle = $(circleSel);
    const progress = $(progressSel);
    const text = $(textSel);
    if (!circle || !progress || !text) return;

    const circumference = 2 * Math.PI * 45;
    let remaining = Math.max(0, Number(seconds) || 0);
    const total = Math.max(1, Number(totalSeconds) || remaining || 1);

    fwTimerRemainingSec = remaining;
    fwTimerTotalSec = total;
    fwTimerTarget = { circleSel: circleSel, progressSel: progressSel, textSel: textSel };

    const initFraction = Math.min(1, Math.max(0, 1 - remaining / total));
    text.textContent = remaining;
    progress.style.strokeDasharray = circumference;
    progress.style.strokeDashoffset = (initFraction * circumference).toString();
    circle.classList.toggle('timer-urgent', remaining <= 5 && remaining > 0);

    if (remaining <= 0) return;

    fwTimerInterval = setInterval(() => {
      if (isPaused) return;
      remaining = Math.max(0, remaining - 1);
      fwTimerRemainingSec = remaining;

      const fraction = Math.min(1, Math.max(0, 1 - remaining / fwTimerTotalSec));
      progress.style.strokeDashoffset = (fraction * circumference).toString();
      text.textContent = remaining;

      if (remaining <= 5 && remaining > 0) {
        circle.classList.add('timer-urgent');
        AudioManager.playUrgentTick();
      } else if (remaining > 5) {
        AudioManager.playTick();
      }

      if (remaining <= 0) {
        stopFinalWagerTimer();
        AudioManager.playCountdownFinal();
      }
    }, 1000);
  }

  // ════════════════════════════════════════════════════════════
  // HELPER: Category Lookup
  // ════════════════════════════════════════════════════════════

  function getCategoryById(id) {
    if (!id) return CATEGORIES[0];
    const key = String(id).trim().toLowerCase();
    return CATEGORIES.find((c) => c.id.toLowerCase() === key || c.name.toLowerCase() === key) || CATEGORIES[0];
  }

  function getRoundTypeById(id) {
    return ROUND_TYPES.find((r) => r.id === id) || ROUND_TYPES[0];
  }

  const ROUND_TYPE_ICONS = {
    standard: '📝',
    freeText: '⌨️',
    blitz: '⚡',
    closeCall: '🎯',
    grabBag: '🎒',
    switchagories: '🔀',
    steal: '🏴‍☠️',
  };

  // ════════════════════════════════════════════════════════════
  // HELPER: Point Popup
  // ════════════════════════════════════════════════════════════

  function showPointPopup(targetEl, points) {
    if (!targetEl || !points) return;
    const rect = targetEl.getBoundingClientRect();
    const popup = document.createElement('div');
    popup.className = 'point-popup';
    popup.textContent = '+' + points;
    popup.style.left = Math.min(window.innerWidth - 40, rect.right - 28) + 'px';
    popup.style.top = Math.max(16, rect.top + 6) + 'px';
    document.body.appendChild(popup);
    setTimeout(() => popup.remove(), 1200);
  }

  // ════════════════════════════════════════════════════════════
  // RENDER: LOBBY
  // ════════════════════════════════════════════════════════════

  function renderLobbyPlayers(players) {
    const grid = $('#playerList');
    const countBadge = $('#playerCount');
    state.players = players || [];

    countBadge.textContent = state.players.length;

    if (state.players.length === 0) {
      grid.innerHTML = '<div class="player-empty-state"><span class="empty-icon">📱</span><p>Waiting for players to join...</p></div>';
    } else {
      grid.innerHTML = state.players
        .map(
          (p) => {
            const firstLetter = (p.name || 'P').trim().charAt(0).toUpperCase();
            return '<div class="player-card" data-letter="' + escapeHTML(firstLetter) + '">' +
              '<span class="player-avatar">' + escapeHTML(p.emoji || p.avatar || '🎮') + '</span>' +
              '<span class="player-name">' + escapeHTML(p.name) + '</span>' +
              '</div>';
          }
        )
        .join('');
    }

    updateStartButton();
  }

  function updateStartButton() {
    const btn = $('#startGameBtn');
    const hint = $('#startHint');
    const minPlayers = state.selectedGame === 'imposter'
      ? 3
      : (state.settings.testMode ? 1 : 2);
    const canStart = state.players.length >= minPlayers;
    btn.disabled = !canStart;
    hint.textContent = canStart ? 'Ready to start!' : `Need at least ${minPlayers} player${minPlayers > 1 ? 's' : ''}`;
    hint.style.color = canStart ? 'var(--color-correct)' : '';
  }

  function escapeHTML(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // ════════════════════════════════════════════════════════════
  // RENDER: LOADING
  // ════════════════════════════════════════════════════════════

  const LOADING_TIPS = [
    'Did you know? The first modern trivia game was invented in 1979.',
    'Tip: Speed matters! The fastest correct answer earns bonus points.',
    'Fun fact: "Trivia" comes from the Latin "trivium" — the three-way intersection.',
    'Pro tip: In Close Call rounds, all answers are correct — pick the BEST one!',
    'Did you know? The average person knows about 100,000 words.',
    'Tip: In Grab Bag rounds, wrong picks eliminate you — choose wisely!',
    'Fun fact: Jeopardy! has aired over 9,000 episodes since 1984.',
    'Pro tip: Free Text answers are judged by AI — close counts!',
  ];

  function renderLoading(progress, message) {
    showScreen('loading');
    const fill = $('#loadingProgress');
    const tip = $('#loadingTip');
    const txt = $('.loading-text');
    if (txt && message) txt.textContent = message;
    fill.style.width = (progress || 15) + '%';
    tip.textContent = LOADING_TIPS[Math.floor(Math.random() * LOADING_TIPS.length)];
  }

  // ════════════════════════════════════════════════════════════
  // RENDER: ROUND INTRO
  // ════════════════════════════════════════════════════════════

  function renderRoundIntro(data) {
    // data: { roundNum, roundType, category }
    showScreen('roundIntro');
    AudioManager.playRoundStart();

    const offlinePill = $('#offlineBankPill');
    if (offlinePill) {
      if (data.fallbackUsed) {
        offlinePill.textContent = data.customTopicUnavailableOffline
          ? '📚 Offline Bank Active — custom theme unavailable'
          : '📚 Offline Trivia Bank Active';
        offlinePill.classList.remove('hidden');
      } else {
        offlinePill.classList.add('hidden');
      }
    }

    const roundNumber = data.roundNumber || data.roundNum || 1;
    state.currentRound = roundNumber;
    state.currentCategory = data.category || null;

    const roundType = getRoundTypeById(data.roundType);

    $('#roundNumber').textContent = roundNumber;
    $('#roundTypeName').textContent = roundType.name;
    $('#roundTypeDesc').textContent = roundType.description;
    $('#roundTypeIcon').textContent = ROUND_TYPE_ICONS[data.roundType] || '📝';

    const catBadge = $('#roundCategory');
    if (data.category) {
      const cat = getCategoryById(data.category);
      catBadge.className = 'category-badge round-intro-category ' + cat.id;
      catBadge.innerHTML = cat.emoji + ' ' + cat.name;
      catBadge.classList.remove('hidden');
    } else {
      catBadge.classList.add('hidden');
    }

    // Visual progress bar (4 seconds — server owns the auto-advance timer)
    const progressFill = $('#roundIntroProgress');
    const totalMs = 4000;
    progressFill.style.transition = 'none';
    progressFill.style.width = '0%';
    void progressFill.offsetWidth;
    progressFill.style.transition = 'width ' + totalMs + 'ms linear';
    progressFill.style.width = '100%';
  }

  // ════════════════════════════════════════════════════════════
  // RENDER: QUESTION
  // ════════════════════════════════════════════════════════════

  function setQuestionStatusBanner(text, variant) {
    const el = $('#questionStatusBanner');
    if (!el) return;
    if (!text) {
      el.className = 'question-status-banner hidden';
      el.textContent = '';
      return;
    }
    el.className = 'question-status-banner' + (variant ? ' question-status-banner--' + variant : '');
    el.textContent = text;
  }

  function renderQuestion(data) {
    // Normalize field names: server sends roundType/questionNumber/timerSeconds/category
    // but older code used type/questionNum/timeLimit/categoryId
    const type = data.roundType || data.type || 'standard';
    const questionNum = data.questionNumber || data.questionNum || 1;
    const totalQuestions = data.totalQuestions || 5;
    const timeLimit = data.timerSeconds || data.timeLimit || 30;
    const categoryId = data.category || data.categoryId || '';

    showScreen('question');
    state.currentQuestion = data;
    state.answeredPlayers = new Set();

    // Contextual round banner (Steal spotlight, Switchagories 2x bonus, Grab Bag)
    if (type === 'steal' && data.spotlightPlayerName) {
      setQuestionStatusBanner(
        '🎯 SPOTLIGHT: ' + (data.spotlightPlayerEmoji || '🎮') + ' ' + data.spotlightPlayerName + ' — Everyone else get ready to STEAL!',
        'bonus'
      );
    } else if (type === 'switchagories' && data.phase === 'question' && data.categoryPicks) {
      const cat = categoryId ? getCategoryById(categoryId) : null;
      const bonusNames = Object.values(data.categoryPicks)
        .filter((pick) => pick && cat && pick.categoryId === cat.id)
        .map((pick) => pick.playerName);
      setQuestionStatusBanner(
        bonusNames.length > 0
          ? '⚡ 2× Bonus Category for: ' + bonusNames.join(', ')
          : '🔄 Switchagories — Standard points for everyone this question!',
        bonusNames.length > 0 ? 'bonus' : ''
      );
    } else if (type === 'switchagories' && data.phase === 'categoryPick') {
      setQuestionStatusBanner('🔄 Pick your favorite category on your phone for 2× bonus points!', 'bonus');
    } else if (type === 'grabBag') {
      setQuestionStatusBanner('🎒 Grab Bag — Take turns picking correct answers without hitting a trap!');
    } else {
      setQuestionStatusBanner('');
    }

    // Category badge
    const catBadge = $('#questionCategory');
    if (data.phase === 'categoryPick') {
      catBadge.className = 'category-badge';
      catBadge.textContent = '🔀 Switchagories';
    } else if (categoryId) {
      const cat = getCategoryById(categoryId);
      catBadge.className = 'category-badge ' + cat.id;
      catBadge.innerHTML = cat.emoji + ' ' + cat.name;
    }

    // Question number
    $('#questionNumber').textContent = 'Question ' + questionNum + ' of ' + totalQuestions;

    // Question text
    $('#questionText').textContent = data.phase === 'categoryPick'
      ? 'Pick Your Category!'
      : (data.question || 'Loading question...');

    // Blitz header
    const blitzHeader = $('#blitzHeader');
    if (type === 'blitz') {
      blitzHeader.classList.remove('hidden');
      $('#blitzCount').textContent = (data.blitzNum || questionNum) + ' / ' + (data.blitzTotal || totalQuestions);
    } else {
      blitzHeader.classList.add('hidden');
    }

    // Answer area
    const answerArea = $('#answerArea');
    answerArea.innerHTML = '';

    if (data.phase === 'categoryPick') {
      const div = document.createElement('div');
      div.className = 'free-text-waiting';
      div.innerHTML =
        '<p class="free-text-waiting-text">' + escapeHTML(data.message || 'Players are choosing categories') +
        '<span class="typing-dots"><span></span><span></span><span></span></span></p>';
      answerArea.appendChild(div);
    } else if (type === 'standard' || type === 'blitz' || type === 'switchagories' || type === 'steal') {
      renderMCOptions(answerArea, data.options, categoryId);
    } else if (type === 'freeText') {
      renderFreeTextWaiting(answerArea);
    } else if (type === 'grabBag') {
      renderGrabBagGrid(answerArea, data.options || data.allOptions);
    } else if (type === 'closeCall') {
      renderCloseCallOptions(answerArea, data.options || data.rankedAnswers);
    } else {
      // Fallback: MC
      renderMCOptions(answerArea, data.options, categoryId);
    }

    // Player answer indicators
    renderPlayerIndicators();

    // Start timer
    startTimer(timeLimit, () => {
      // Time's up — server will handle, we just wait
    });

    // Set category-colored border on MC options
    if (categoryId) {
      const cat = getCategoryById(categoryId);
      const optionEls = answerArea.querySelectorAll('.mc-option');
      optionEls.forEach((el) => {
        el.style.borderLeftColor = cat.color;
        el.style.borderLeftWidth = '4px';
      });
      const letterEls = answerArea.querySelectorAll('.mc-option-letter');
      letterEls.forEach((el) => {
        el.style.background = cat.color + '22';
        el.style.color = cat.color;
      });
    }
  }

  function renderMCOptions(container, options, categoryId) {
    if (!options || options.length === 0) return;
    const letters = ['A', 'B', 'C', 'D'];
    const grid = document.createElement('div');
    grid.className = 'mc-options';

    options.forEach((opt, i) => {
      const div = document.createElement('div');
      div.className = 'mc-option';
      div.setAttribute('data-index', i);
      div.innerHTML =
        '<span class="mc-option-letter">' + letters[i] + '</span>' +
        '<span class="mc-option-text">' + escapeHTML(typeof opt === 'string' ? opt : opt.text || '') + '</span>';
      grid.appendChild(div);
    });

    container.appendChild(grid);
  }

  function renderFreeTextWaiting(container) {
    const div = document.createElement('div');
    div.className = 'free-text-waiting';
    div.innerHTML =
      '<p class="free-text-waiting-text">Players are typing' +
      '<span class="typing-dots"><span></span><span></span><span></span></span></p>';
    container.appendChild(div);
  }

  function renderGrabBagGrid(container, options) {
    if (!options) return;
    const grid = document.createElement('div');
    grid.className = 'grab-bag-grid';

    options.forEach((opt, i) => {
      const tile = document.createElement('div');
      tile.className = 'grab-bag-tile';
      tile.style.animationDelay = (i * 0.04) + 's';
      tile.setAttribute('data-index', i);
      tile.textContent = typeof opt === 'string' ? opt : opt.text || '';
      grid.appendChild(tile);
    });

    container.appendChild(grid);
  }

  function renderCloseCallOptions(container, options) {
    if (!options) return;
    const labels = ['A', 'B', 'C', 'D', 'E'];
    const list = document.createElement('div');
    list.className = 'close-call-options';

    options.forEach((opt, i) => {
      const div = document.createElement('div');
      div.className = 'close-call-option';
      div.style.animationDelay = (i * 0.08) + 's';
      div.setAttribute('data-index', i);
      div.innerHTML =
        '<span class="close-call-rank">' + (labels[i] || (i + 1)) + '</span>' +
        '<span class="close-call-text">' + escapeHTML(typeof opt === 'string' ? opt : opt.text || '') + '</span>';
      list.appendChild(div);
    });

    container.appendChild(list);
  }

  function renderPlayerIndicators() {
    const row = $('#playerAnswerRow');
    // Sort by score descending to match scoreboard order
    const sorted = state.players.slice().sort((a, b) => (state.scores[b.id] || 0) - (state.scores[a.id] || 0));

    row.innerHTML = '';
    sorted.forEach((p) => {
      const div = document.createElement('div');
      div.className = 'player-indicator';
      div.setAttribute('data-player-id', p.id);

      // Mini pie
      const wedgeData = state.wedges[p.id] || {};
      const miniPie = createWedgePie(wedgeData, 28);

      div.innerHTML =
        '<span class="indicator-avatar">' + escapeHTML(p.emoji || p.avatar || '🎮') + '</span>' +
        '<span class="indicator-name">' + escapeHTML(p.name) + '</span>' +
        '<span class="indicator-pie"></span>';

      const pieSlot = div.querySelector('.indicator-pie');
      pieSlot.appendChild(miniPie);
      row.appendChild(div);
    });
  }

  function markPlayerAnswered(playerId) {
    state.answeredPlayers.add(playerId);
    const indicator = document.querySelector('.player-indicator[data-player-id="' + playerId + '"]');
    if (indicator) {
      indicator.classList.add('answered');
    }
  }

  // ════════════════════════════════════════════════════════════
  // RENDER: ANSWER REVEAL
  // ════════════════════════════════════════════════════════════

  function renderAnswerReveal(data) {
    // Handle in-place host override updates without wiping the reveal screen
    if (data && data.override) {
      const card = document.querySelector('.reveal-player-card[data-player-id="' + data.playerId + '"]');
      if (card) {
        card.classList.toggle('is-correct', !!data.correct);
        card.classList.toggle('is-incorrect', !data.correct);
        const verdictEl = card.querySelector('.reveal-verdict');
        if (verdictEl) verdictEl.textContent = data.correct ? '✅' : '❌';
        const ptsEl = card.querySelector('.reveal-points');
        if (ptsEl) {
          ptsEl.textContent = '+' + (data.points || 0);
          ptsEl.classList.toggle('zero', !(data.points > 0));
        }
      }
      if (data.scores) {
        data.scores.forEach((s) => {
          state.scores[s.id] = s.score;
        });
      }
      if (data.autoAdvanceMs) {
        startAutoAdvance(data.autoAdvanceMs, false);
      }
      return;
    }

    // data: { correctAnswer, correctIndex, results: [{ playerId, playerName, avatar, answer, correct, points, speedBonus, llmExplanation }], categoryId, roundType }
    showScreen('answerReveal');
    stopTimer();
    AudioManager.playDramaticReveal();

    // Category badge
    const catBadge = $('#revealCategory');
    const revealCat = data.category || data.categoryId;
    if (revealCat) {
      const cat = getCategoryById(revealCat);
      catBadge.className = 'category-badge ' + cat.id;
      catBadge.innerHTML = cat.emoji + ' ' + cat.name;
    }

    // Correct answer — server sends an object { text, index } or { text, acceptableAnswers } etc.
    const correctText = typeof data.correctAnswer === 'string'
      ? data.correctAnswer
      : (data.correctAnswer && data.correctAnswer.text) || 'N/A';
    $('#correctAnswerText').textContent = data.roundType === 'closeCall'
      ? '#1 Best: ' + correctText
      : correctText;

    // Close Call full #1–#5 ranking ladder
    const ladderEl = $('#closeCallRankLadder');
    if (ladderEl) {
      if (data.roundType === 'closeCall' && data.correctAnswer && Array.isArray(data.correctAnswer.rankedAnswers)) {
        const cc = (typeof WEDGE_WARS_POINTS !== 'undefined' && WEDGE_WARS_POINTS.closeCall) || null;
        const rankPts = cc
          ? [cc.rank1, cc.rank2, cc.rank3, cc.rank4, cc.rank5]
          : [200, 150, 100, 50, 25];
        ladderEl.innerHTML = data.correctAnswer.rankedAnswers.map((ans, idx) =>
          '<span class="close-call-ladder-item' + (idx === 0 ? ' rank-1' : '') + '">' +
          '#' + (idx + 1) + ' ' + escapeHTML(ans) + ' (' + (rankPts[idx] || 25) + ' pts)</span>'
        ).join('');
        ladderEl.classList.remove('hidden');
      } else {
        ladderEl.classList.add('hidden');
        ladderEl.innerHTML = '';
      }
    }

    // Highlight correct MC option in previous screen (for visual memory)
    // Not needed since we switched screens

    // Player results
    const resultsContainer = $('#revealPlayerResults');
    resultsContainer.innerHTML = '';

    const results = data.results || [];
    const anyCorrect = results.some(r => r.correct);
    const anyIncorrect = results.some(r => !r.correct);

    // Play a single result sound instead of per-player sounds
    setTimeout(() => {
      if (anyCorrect && !anyIncorrect) {
        AudioManager.playCorrect();
      } else if (!anyCorrect && anyIncorrect) {
        AudioManager.playIncorrect();
      }
      // Mixed results: dramatic reveal is enough
    }, 400);

    results.forEach((r, i) => {
      const card = document.createElement('div');
      card.className = 'reveal-player-card ' + (r.correct ? 'is-correct' : 'is-incorrect');
      card.setAttribute('data-player-id', r.playerId || '');
      card.style.animationDelay = (i * 0.1) + 's';

      let speedHTML = '';
      if (r.speedBonus && r.speedBonus > 0) {
        speedHTML = '<span class="speed-bonus-badge">⚡+' + r.speedBonus + '</span>';
      }

      const pointsClass = r.points > 0 ? 'reveal-points' : 'reveal-points zero';
      const verdictIcon = r.correct ? '✅' : '❌';

      const answerDisplay = r.answerText != null
        ? r.answerText
        : (r.answer != null && r.answer !== '' ? String(r.answer) : 'No answer');

      card.innerHTML =
        '<span class="reveal-player-avatar">' + escapeHTML(r.playerEmoji || r.avatar || '🎮') + '</span>' +
        '<div class="reveal-player-info">' +
        '<div class="reveal-player-name">' + escapeHTML(r.playerName || '') + '</div>' +
        '<div class="reveal-player-answer">' + escapeHTML(answerDisplay) + '</div>' +
        '</div>' +
        '<span class="reveal-verdict">' + verdictIcon + '</span>' +
        '<span class="' + pointsClass + '">+' + (r.points || 0) + '</span>' +
        speedHTML;

      resultsContainer.appendChild(card);

      // Point popup animation for correct answers
      if (r.correct && r.points > 0) {
        setTimeout(() => {
          showPointPopup(card, r.points);
        }, 300 + i * 200);
      }
    });

    // Override section (for freeText rounds)
    const overrideSection = $('#overrideSection');
    if (data.roundType === 'freeText' && results.length > 0) {
      overrideSection.classList.remove('hidden');
      overrideSection.innerHTML = '<h3 style="margin-bottom:8px; font-family:var(--font-display); font-size:var(--font-size-md);">Host Overrides (press <kbd>O</kbd>)</h3>';

      results.forEach((r) => {
        const row = document.createElement('div');
        row.className = 'override-row';

        const currentlyCorrect = r.correct;
        const correctBtnClass = currentlyCorrect ? 'override-btn correct-override' : 'override-btn';
        const incorrectBtnClass = !currentlyCorrect ? 'override-btn incorrect-override' : 'override-btn';

        row.innerHTML =
          '<span class="override-player-name">' + escapeHTML(r.playerName || '') + '</span>' +
          '<span class="override-answer-text">' + escapeHTML(r.answer || '') + '</span>' +
          '<span class="override-explanation">' + escapeHTML(r.llmExplanation || r.explanation || '') + '</span>' +
          '<button class="' + correctBtnClass + '" data-player-id="' + escapeHTML(r.playerId || '') + '" data-verdict="correct" title="Mark correct">✓</button>' +
          '<button class="' + incorrectBtnClass + '" data-player-id="' + escapeHTML(r.playerId || '') + '" data-verdict="incorrect" title="Mark incorrect">✗</button>';

        overrideSection.appendChild(row);
      });

      // Override button click handlers
      overrideSection.querySelectorAll('.override-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const playerId = btn.getAttribute('data-player-id');
          const verdict = btn.getAttribute('data-verdict');
          const isCorrect = verdict === 'correct';

          // Update button states in the same row
          const row = btn.closest('.override-row');
          const buttons = row.querySelectorAll('.override-btn');
          buttons.forEach((b) => {
            b.classList.remove('correct-override', 'incorrect-override');
          });
          btn.classList.add(isCorrect ? 'correct-override' : 'incorrect-override');

          // Send override to server
          if (socket) {
            socket.emit(EVENTS.HOST_OVERRIDE, { playerId: playerId, correct: isCorrect });
          }
        });
      });
    } else {
      overrideSection.classList.add('hidden');
      overrideSection.innerHTML = '';
    }

    // Visual progress bar (server owns the auto-advance timer; 10s for Free Text, 5s otherwise)
    startAutoAdvance((data && data.autoAdvanceMs) || 5000, false);
  }

  // ════════════════════════════════════════════════════════════
  // RENDER: ROUND RESULTS
  // ════════════════════════════════════════════════════════════

  function updateWedgePickBanner(pendingPlayers) {
    const banner = $('#wedgePickBanner');
    if (!banner) return;
    if (Array.isArray(pendingPlayers) && pendingPlayers.length > 0) {
      const names = pendingPlayers.map((p) => (p.emoji || '🎮') + ' ' + p.name).join(', ');
      banner.textContent = '🥧 Waiting for ' + names + ' to pick a wedge on their phone…';
      banner.classList.remove('hidden');
    } else {
      banner.classList.add('hidden');
      banner.textContent = '';
    }
  }

  function renderRoundResults(data) {
    // data: { roundNum, scores: [{ playerId, name, avatar, score, roundPoints, wedges: {} }], mvp: { name, avatar, points }, wedgeUpdates: [{ playerId, categoryId }] }
    showScreen('roundResults');

    $('#roundResultsTitle').textContent = 'ROUND ' + (data.roundNumber || data.roundNum || state.currentRound) + ' RESULTS';
    updateWedgePickBanner(data.pendingWedgePlayers || []);

    // MVP
    const mvpEl = $('#roundMvp');
    if (data.mvp) {
      mvpEl.innerHTML =
        '<span style="font-size:2rem">' + escapeHTML(data.mvp.emoji || data.mvp.avatar || '🌟') + '</span>' +
        '<div>' +
        '<div class="mvp-label">⭐ Round MVP</div>' +
        '<div class="mvp-name">' + escapeHTML(data.mvp.name || '') + '</div>' +
        '<div class="mvp-points">+' + (data.mvp.points || 0) + ' pts this round</div>' +
        '</div>';
      mvpEl.classList.remove('hidden');
    } else {
      mvpEl.classList.add('hidden');
    }

    // Scoreboard
    const scoreboard = $('#roundScoreboard');
    scoreboard.innerHTML = '';

    const scores = (data.scores || []).slice().sort((a, b) => b.score - a.score);

    scores.forEach((s, i) => {
      const pid = s.id || s.playerId;
      const card = document.createElement('div');
      card.className = 'score-card' + (i === 0 ? ' first-place' : '');
      card.setAttribute('data-player-id', pid || '');
      card.style.animationDelay = (i * 0.12) + 's';

      const wedgePie = createWedgePie(s.wedges || {}, 64);

      card.innerHTML =
        '<span class="score-card-rank">#' + (i + 1) + '</span>' +
        '<span class="score-card-avatar">' + escapeHTML(s.emoji || s.avatar || '🎮') + '</span>' +
        '<span class="score-card-name">' + escapeHTML(s.name || '') + '</span>' +
        '<div class="score-card-pie"></div>' +
        '<span class="score-card-score">' + (s.score || 0) + '</span>';

      const pieSlot = card.querySelector('.score-card-pie');
      pieSlot.appendChild(wedgePie);

      scoreboard.appendChild(card);

      // Update local state
      state.scores[pid] = s.score;
      state.wedges[pid] = s.wedges || {};
    });

    // Animate wedge earns
    if (data.wedgeUpdates && data.wedgeUpdates.length > 0) {
      data.wedgeUpdates.forEach((wu, i) => {
        setTimeout(() => {
          const cards = scoreboard.querySelectorAll('.score-card');
          // Find the card for this player
          const playerScore = scores.findIndex((s) => (s.id || s.playerId) === wu.playerId);
          if (playerScore >= 0 && cards[playerScore]) {
            const pie = cards[playerScore].querySelector('.wedge-pie-container');
            if (pie) animateWedgeEarn(pie, wu.categoryId);
          }
        }, 1500 + i * 800);
      });
    }

    // Auto-advance after 6 seconds only if no players are actively picking wedges
    if (!data.hasPendingWedges) {
      startAutoAdvance(6000, true, GAME_STATES.ROUND_RESULTS);
    }
  }

  // ════════════════════════════════════════════════════════════
  // RENDER: FINAL WAGER (STAKE, QUESTION, REVEAL)
  // ════════════════════════════════════════════════════════════

  function setFinalWagerCategoryBadge(badgeEl, data) {
    if (!badgeEl) return;
    const cat = getCategoryById(data && (data.category || data.categoryId));
    const catEmoji = (data && data.categoryEmoji) || cat.emoji;
    const catName = (data && data.categoryName) || cat.name;
    badgeEl.className = 'category-badge ' + cat.id;
    badgeEl.textContent = catEmoji + ' ' + catName;
  }

  function renderFinalWagerStake(data) {
    showScreen('finalWagerStake');
    stopTimer();
    AudioManager.playDramaticReveal();

    setFinalWagerCategoryBadge($('#fwStakeCategory'), data);

    const endgameLabel = $('#fwEndgameLabel');
    if (endgameLabel) {
      endgameLabel.textContent = (data && data.endgameLabel) || (
        data && data.endgameType === 'classicTP'
          ? 'Classic Trivial Pursuit (Most Wedges Wins)'
          : 'Highest Score Wins'
      );
    }

    const wedgeNote = $('#fwFinaleWedgeNote');
    if (wedgeNote) {
      const noteText = data && data.finaleWedgeNote ? String(data.finaleWedgeNote).trim() : '';
      if (noteText) {
        wedgeNote.textContent = noteText.startsWith('🥧') ? noteText : ('🥧 ' + noteText);
        wedgeNote.classList.remove('hidden');
      } else {
        wedgeNote.textContent = '';
        wedgeNote.classList.add('hidden');
      }
    }

    const grid = $('#fwStakePlayerGrid');
    if (grid) {
      const players = (data && Array.isArray(data.players)) ? data.players : [];
      grid.innerHTML = players.map((p, idx) => {
        const pid = p.id || p.playerId || '';
        const locked = Boolean(p.lockedIn);
        const scoreVal = Number(p.score) || 0;
        const maxWagerVal = Number(p.maxWager) || 0;
        return (
          '<div class="fw-stake-card' + (locked ? ' locked-in' : '') + '" data-player-id="' + escapeHTML(String(pid)) + '" style="animation-delay:' + (idx * 0.06) + 's">' +
          '<div class="fw-stake-card-header">' +
          '<span class="fw-stake-emoji">' + escapeHTML(p.emoji || p.avatar || '🎮') + '</span>' +
          '<span class="fw-stake-name">' + escapeHTML(p.name || '') + '</span>' +
          '</div>' +
          '<div class="fw-stake-meta">' +
          '<span class="fw-stake-score">' + scoreVal + ' pts</span>' +
          '<span>·</span>' +
          '<span class="fw-stake-max">Max: ' + maxWagerVal + ' pts</span>' +
          '</div>' +
          '<span class="fw-stake-status">' + (locked ? '🔒 Locked In' : '⏳ Betting…') + '</span>' +
          '</div>'
        );
      }).join('');
    }

    const seconds = (data && Number(data.timerSeconds)) || (typeof FINAL_WAGER_CONFIG !== 'undefined' ? FINAL_WAGER_CONFIG.stakeSeconds : 20);
    startFinalWagerTimer('#fwStakeTimerCircle', '#fwStakeTimerProgress', '#fwStakeTimerText', seconds);
  }

  function markFinalWagerLockedIn(playerId) {
    if (!playerId) return;
    const grid = $('#fwStakePlayerGrid');
    if (!grid) return;
    const targetId = String(playerId);
    grid.querySelectorAll('.fw-stake-card').forEach((card) => {
      if (card.getAttribute('data-player-id') === targetId) {
        if (!card.classList.contains('locked-in')) {
          AudioManager.playTick();
        }
        card.classList.add('locked-in');
        const status = card.querySelector('.fw-stake-status');
        if (status) status.textContent = '🔒 Locked In';
      }
    });
  }

  function renderFinalWagerQuestion(data) {
    showScreen('finalWagerQuestion');
    stopTimer();
    AudioManager.playRoundStart();

    const cat = getCategoryById(data && (data.category || data.categoryId));
    setFinalWagerCategoryBadge($('#fwQuestionCategory'), data);

    const qText = $('#fwQuestionText');
    if (qText) {
      qText.textContent = (data && data.question) || 'Loading final question...';
    }

    const answerArea = $('#fwQuestionAnswerArea');
    if (answerArea) {
      answerArea.innerHTML = '';
      if (data && data.inputMode === 'mc' && Array.isArray(data.options) && data.options.length > 0) {
        renderMCOptions(answerArea, data.options, cat.id);
        const catColor = (data && data.categoryColor) || cat.color;
        answerArea.querySelectorAll('.mc-option').forEach((el) => {
          el.style.borderLeftColor = catColor;
          el.style.borderLeftWidth = '4px';
        });
        answerArea.querySelectorAll('.mc-option-letter').forEach((el) => {
          el.style.background = catColor + '22';
          el.style.color = catColor;
        });
      } else {
        const div = document.createElement('div');
        div.className = 'free-text-waiting fw-freetext-indicator';
        div.innerHTML =
          '<p class="free-text-waiting-text">Players are typing their final answers' +
          '<span class="typing-dots"><span></span><span></span><span></span></span></p>' +
          '<p class="fw-freetext-sub">Secret wagers stay hidden until the big reveal!</p>';
        answerArea.appendChild(div);
      }
    }

    const row = $('#fwQuestionPlayerRow');
    if (row) {
      const players = (data && Array.isArray(data.players)) ? data.players : [];
      row.innerHTML = players.map((p) => {
        const pid = p.playerId || p.id || '';
        const answered = Boolean(p.answered);
        return (
          '<div class="fw-q-chip' + (answered ? ' answered' : '') + '" data-player-id="' + escapeHTML(String(pid)) + '">' +
          '<span class="fw-q-chip-emoji">' + escapeHTML(p.emoji || p.avatar || '🎮') + '</span>' +
          '<span class="fw-q-chip-name">' + escapeHTML(p.name || '') + '</span>' +
          '<span class="fw-q-chip-status">' + (answered ? '✅ Answered' : '⏳ Thinking…') + '</span>' +
          '</div>'
        );
      }).join('');
    }

    const seconds = (data && Number(data.timerSeconds)) || (typeof FINAL_WAGER_CONFIG !== 'undefined' ? FINAL_WAGER_CONFIG.questionSeconds : 30);
    startFinalWagerTimer('#fwQuestionTimerCircle', '#fwQuestionTimerProgress', '#fwQuestionTimerText', seconds);
  }

  function markFinalWagerAnswered(playerId) {
    if (!playerId) return;
    const row = $('#fwQuestionPlayerRow');
    if (!row) return;
    const targetId = String(playerId);
    row.querySelectorAll('.fw-q-chip').forEach((chip) => {
      if (chip.getAttribute('data-player-id') === targetId) {
        if (!chip.classList.contains('answered')) {
          AudioManager.playTick();
        }
        chip.classList.add('answered');
        const status = chip.querySelector('.fw-q-chip-status');
        if (status) status.textContent = '✅ Answered';
      }
    });
  }

  function syncFinalWagerScores(scores) {
    if (!Array.isArray(scores)) return;
    scores.forEach((s) => {
      const pid = s && (s.id || s.playerId);
      if (!pid) return;
      state.scores[pid] = s.score;
      if (s.wedges) {
        state.wedges[pid] = s.wedges;
      }
    });
  }

  function renderFinalWagerRevealCards(results, animateStagger) {
    const container = $('#fwRevealResults');
    if (!container) return;
    const list = Array.isArray(results) ? results : [];

    container.innerHTML = list.map((r, i) => {
      const pid = r.playerId || r.id || '';
      const isCorrect = Boolean(r.correct);
      const answerDisplay = r.answerText != null && r.answerText !== ''
        ? String(r.answerText)
        : 'No answer';
      const wagerVal = Number(r.wager) || 0;
      const preScore = Number(r.preScore) || 0;
      const newScore = Number(r.newScore) || 0;
      const delta = typeof r.scoreDelta === 'number' ? r.scoreDelta : (newScore - preScore);
      const deltaClass = delta > 0
        ? 'fw-reveal-delta fw-delta-positive'
        : (delta < 0 ? 'fw-reveal-delta fw-delta-negative' : 'fw-reveal-delta fw-delta-zero');
      const deltaText = delta > 0 ? ('+' + delta) : (delta < 0 ? String(delta) : '±0');
      const verdictIcon = isCorrect ? '✅' : '❌';

      let wedgeBadgeHTML = '';
      if (r.finaleWedgeAwarded) {
        const catDetail = (r.finaleWedgeCategoryEmoji || r.finaleWedgeCategoryName)
          ? (' (' + escapeHTML((r.finaleWedgeCategoryEmoji ? r.finaleWedgeCategoryEmoji + ' ' : '') + (r.finaleWedgeCategoryName || '')) + ')')
          : '';
        wedgeBadgeHTML = '<div class="fw-finale-wedge-badge">🥧 +1 Finale Wedge!' + catDetail + '</div>';
      }

      return (
        '<div class="fw-reveal-card ' + (isCorrect ? 'is-correct' : 'is-incorrect') + '" data-player-id="' + escapeHTML(String(pid)) + '"' +
        (animateStagger ? ' style="animation-delay:' + (i * 0.08) + 's"' : '') + '>' +
        '<div class="fw-reveal-card-top">' +
        '<span class="fw-reveal-avatar">' + escapeHTML(r.playerEmoji || r.avatar || '🎮') + '</span>' +
        '<div class="fw-reveal-identity">' +
        '<div class="fw-reveal-name">' + escapeHTML(r.playerName || '') + '</div>' +
        '<div class="fw-reveal-answer">' + escapeHTML(answerDisplay) + '</div>' +
        '</div>' +
        '<span class="fw-reveal-verdict">' + verdictIcon + '</span>' +
        '</div>' +
        '<div class="fw-reveal-card-stats">' +
        '<span class="fw-reveal-wager">Wagered ' + wagerVal + ' pts</span>' +
        '<div class="fw-reveal-score-block">' +
        '<span class="' + deltaClass + '">' + deltaText + '</span>' +
        '<span class="fw-reveal-transition">' + preScore + ' → ' + newScore + ' pts</span>' +
        '</div>' +
        '</div>' +
        wedgeBadgeHTML +
        '</div>'
      );
    }).join('');
  }

  function renderFinalWagerOverrides(results) {
    const overrideSection = $('#fwOverrideSection');
    if (!overrideSection) return;
    const list = Array.isArray(results) ? results : [];

    overrideSection.classList.remove('hidden');
    overrideSection.innerHTML = '<h3 style="margin-bottom:8px; font-family:var(--font-display); font-size:var(--font-size-md);">Host Overrides (press <kbd>O</kbd>)</h3>';

    list.forEach((r) => {
      const pid = r.playerId || r.id || '';
      const row = document.createElement('div');
      row.className = 'override-row';
      row.setAttribute('data-player-id', String(pid));

      const currentlyCorrect = Boolean(r.correct);
      const correctBtnClass = currentlyCorrect ? 'override-btn correct-override' : 'override-btn';
      const incorrectBtnClass = !currentlyCorrect ? 'override-btn incorrect-override' : 'override-btn';

      row.innerHTML =
        '<span class="override-player-name">' + escapeHTML(r.playerName || '') + '</span>' +
        '<span class="override-answer-text">' + escapeHTML(r.answerText != null ? String(r.answerText) : 'No answer') + '</span>' +
        '<span class="override-explanation">' + escapeHTML(r.explanation || '') + '</span>' +
        '<button type="button" class="' + correctBtnClass + '" data-player-id="' + escapeHTML(String(pid)) + '" data-verdict="correct" title="Mark correct">✓</button>' +
        '<button type="button" class="' + incorrectBtnClass + '" data-player-id="' + escapeHTML(String(pid)) + '" data-verdict="incorrect" title="Mark incorrect">✗</button>';

      overrideSection.appendChild(row);
    });

    overrideSection.querySelectorAll('.override-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const playerId = btn.getAttribute('data-player-id');
        const verdict = btn.getAttribute('data-verdict');
        const isCorrect = verdict === 'correct';

        const row = btn.closest('.override-row');
        if (row) {
          row.querySelectorAll('.override-btn').forEach((b) => {
            b.classList.remove('correct-override', 'incorrect-override');
          });
          btn.classList.add(isCorrect ? 'correct-override' : 'incorrect-override');
        }

        if (socket) {
          socket.emit(EVENTS.HOST_FINAL_OVERRIDE, { playerId: playerId, correct: isCorrect });
        }
      });
    });
  }

  function updateFinalWagerOverrideHighlights(results) {
    const overrideSection = $('#fwOverrideSection');
    if (!overrideSection) return;
    const list = Array.isArray(results) ? results : [];
    const byId = new Map(list.map((r) => [String(r.playerId || r.id || ''), r]));

    overrideSection.querySelectorAll('.override-row').forEach((row) => {
      const pid = row.getAttribute('data-player-id');
      const r = byId.get(pid);
      if (!r) return;
      const isCorrect = Boolean(r.correct);
      const explainEl = row.querySelector('.override-explanation');
      if (explainEl) explainEl.textContent = r.explanation || '';
      const correctBtn = row.querySelector('.override-btn[data-verdict="correct"]');
      const incorrectBtn = row.querySelector('.override-btn[data-verdict="incorrect"]');
      if (correctBtn) correctBtn.classList.toggle('correct-override', isCorrect);
      if (incorrectBtn) incorrectBtn.classList.toggle('incorrect-override', !isCorrect);
    });
  }

  function renderFinalWagerReveal(data) {
    if (!data) return;
    const results = Array.isArray(data.results) ? data.results : [];
    syncFinalWagerScores(data.scores);

    // Handle live Host Override in-place without replaying full reveal SFX
    if (data.override && currentScreen === 'finalWagerReveal') {
      renderFinalWagerRevealCards(results, false);
      if (data.canOverride) {
        const overrideSection = $('#fwOverrideSection');
        if (overrideSection && overrideSection.querySelectorAll('.override-row').length > 0) {
          updateFinalWagerOverrideHighlights(results);
        } else {
          renderFinalWagerOverrides(results);
        }
      }
      const overrideMs = Number(data.autoAdvanceMs) || (typeof FINAL_WAGER_CONFIG !== 'undefined' ? FINAL_WAGER_CONFIG.overrideExtendMs : 6000);
      startAutoAdvance(overrideMs, false, GAME_STATES.FINAL_WAGER_REVEAL, '#fwRevealAdvanceBar');
      return;
    }

    showScreen('finalWagerReveal');
    stopTimer();
    AudioManager.playDramaticReveal();

    setFinalWagerCategoryBadge($('#fwRevealCategory'), data);

    const correctEl = $('#fwCorrectAnswerText');
    if (correctEl) {
      correctEl.textContent = data.correctAnswerText || 'N/A';
    }

    renderFinalWagerRevealCards(results, true);

    const anyCorrect = results.some((r) => r.correct);
    const anyIncorrect = results.some((r) => !r.correct);
    const anyFinaleWedge = results.some((r) => r.finaleWedgeAwarded);

    setTimeout(() => {
      if (currentScreen !== 'finalWagerReveal') return;
      if (anyFinaleWedge) {
        AudioManager.playWedgeEarned();
        Confetti.fire(40);
      } else if (anyCorrect && !anyIncorrect) {
        AudioManager.playCorrect();
      } else if (!anyCorrect && anyIncorrect) {
        AudioManager.playIncorrect();
      }
    }, 400);

    const overrideSection = $('#fwOverrideSection');
    if (data.canOverride && results.length > 0) {
      renderFinalWagerOverrides(results);
    } else if (overrideSection) {
      overrideSection.classList.add('hidden');
      overrideSection.innerHTML = '';
    }

    const revealMs = Number(data.autoAdvanceMs) || (typeof FINAL_WAGER_CONFIG !== 'undefined' ? FINAL_WAGER_CONFIG.revealMs : 10000);
    startAutoAdvance(revealMs, false, GAME_STATES.FINAL_WAGER_REVEAL, '#fwRevealAdvanceBar');
  }

  // ════════════════════════════════════════════════════════════
  // RENDER: ENDGAME
  // ════════════════════════════════════════════════════════════

  function renderEndgame(data) {
    // data: { type, typeName, description, spotlightPlayers: [{ id, name, emoji, avatar, score, wedges, wedgeCount }] }
    stopTimer();
    showScreen('endgame');
    state.isEndgame = true;

    $('#endgameTypeName').textContent = data.typeName || 'Final Round';
    $('#endgameTypeDesc').textContent = data.description || data.message || '';

    const spotlight = $('#endgameSpotlight');
    spotlight.innerHTML = '';

    if (data.spotlightPlayers && data.spotlightPlayers.length > 0) {
      data.spotlightPlayers.forEach((p, i) => {
        const card = document.createElement('div');
        card.className = 'spotlight-card';
        card.style.animationDelay = (0.3 + i * 0.15) + 's';
        const wedgeCount = typeof p.wedgeCount === 'number'
          ? p.wedgeCount
          : (Array.isArray(p.wedges)
            ? p.wedges.length
            : (p.wedges && typeof p.wedges === 'object'
              ? Object.keys(p.wedges).filter((k) => Boolean(p.wedges[k])).length
              : 0));
        const statText = data.type === 'classicTP'
          ? (wedgeCount + '/6 wedges · ' + (p.score || 0) + ' pts')
          : ((p.score || 0) + ' pts');
        card.innerHTML =
          '<span class="spotlight-avatar">' + escapeHTML(p.emoji || p.avatar || '🎮') + '</span>' +
          '<span class="spotlight-name">' + escapeHTML(p.name || '') + '</span>' +
          '<span class="spotlight-score">' + statText + '</span>';
        spotlight.appendChild(card);
      });
    }

    AudioManager.playDramaticReveal();
  }

  // ════════════════════════════════════════════════════════════
  // RENDER: GAME OVER
  // ════════════════════════════════════════════════════════════

  function renderGameOver(data) {
    // data: { winner: { name, avatar, score }, finalScores: [...], awards: [{ icon, name, winner, stat }] }
    showScreen('gameOver');
    AudioManager.playGameOver();
    Confetti.fire(200);
    state.isEndgame = false;

    // Winner
    const subtitle = $('.winner-subtitle');
    if (subtitle) subtitle.textContent = data.subtitle || 'Wedge Wars Champion';
    const winner = data.winner || {};
    $('#winnerName').textContent = (winner.emoji || winner.avatar || '🏆') + ' ' + (winner.name || 'Winner');

    // Final scoreboard (preserve server-ranked order so classicTP/tie-breakers match winner)
    const scoreboard = $('#finalScoreboard');
    scoreboard.innerHTML = '';

    const finalScores = (data.finalScores || []).slice();

    finalScores.forEach((s, i) => {
      const row = document.createElement('div');
      row.className = 'final-score-row' + (i === 0 ? ' winner-row' : '');
      row.style.animationDelay = (0.3 + i * 0.12) + 's';

      row.innerHTML =
        '<span class="final-rank">' + (i === 0 ? '👑' : '#' + (i + 1)) + '</span>' +
        '<span class="final-avatar">' + escapeHTML(s.emoji || s.avatar || '🎮') + '</span>' +
        '<span class="final-name">' + escapeHTML(s.name || '') + '</span>' +
        (data.hideWedges ? '' : '<span class="final-pie"></span>') +
        '<span class="final-score-value">' + (s.score || 0) + '</span>';

      if (!data.hideWedges) {
        const pieSlot = row.querySelector('.final-pie');
        pieSlot.appendChild(createWedgePie(s.wedges || {}, 48));
      }

      scoreboard.appendChild(row);
    });

    // Awards
    const awardsGrid = $('#awardsGrid');
    awardsGrid.innerHTML = '';

    const awards = data.awards || [];
    awards.forEach((a) => {
      const card = document.createElement('div');
      card.className = 'award-card';
      card.innerHTML =
        '<span class="award-icon">' + (a.icon || '🎖️') + '</span>' +
        '<span class="award-name">' + escapeHTML(a.award || a.name || '') + '</span>' +
        '<span class="award-winner">' + escapeHTML(a.playerName || a.winner || '') + '</span>' +
        '<span class="award-stat">' + escapeHTML(a.value || a.stat || '') + '</span>';
      awardsGrid.appendChild(card);
    });

    // Second burst of confetti (only if still on Game Over)
    setTimeout(() => {
      if (currentScreen === 'gameOver') Confetti.fire(80);
    }, 2000);
  }

  // ════════════════════════════════════════════════════════════
  // AUTO-ADVANCE HELPER
  // ════════════════════════════════════════════════════════════

  function startAutoAdvance(durationMs, emitOnComplete, fromState, barSelector) {
    clearTimeout(autoAdvanceTimeout);
    clearInterval(autoAdvanceInterval);

    const fill = $(barSelector || '#revealAdvanceBar');
    if (fill) {
      fill.style.transition = 'none';
      fill.style.width = '0%';
      void fill.offsetWidth;
      fill.style.transition = 'width ' + durationMs + 'ms linear';
      fill.style.width = '100%';
    }

    autoAdvanceTimeout = setTimeout(() => {
      if (emitOnComplete !== false) {
        advanceFromServer(fromState);
      }
    }, durationMs);
  }

  function advanceFromServer(fromState) {
    if (socket) {
      socket.emit(EVENTS.HOST_ADVANCE, fromState ? { fromState: fromState } : {});
    }
  }

  // ════════════════════════════════════════════════════════════
  // SOCKET CONNECTION & EVENT HANDLERS
  // ════════════════════════════════════════════════════════════

  function connectSocket() {
    socket = io({ query: { role: 'host' } });

    socket.on('connect', () => {
      console.log('[Host] Connected to server');
    });

    socket.on('disconnect', () => {
      console.log('[Host] Disconnected from server');
    });

    socket.on('reconnect', () => {
      console.log('[Host] Reconnected to server');
    });

    // ── Player Events ──

    socket.on(EVENTS.PLAYER_LEFT, (data) => {
      if (data.players) {
        renderLobbyPlayers(data.players);
      } else if (data.playerId) {
        state.players = state.players.filter((p) => p.id !== data.playerId);
        renderLobbyPlayers(state.players);
      }
    });

    socket.on(EVENTS.LOBBY_UPDATE, (data) => {
      if (data.players) {
        renderLobbyPlayers(data.players);
      }
      if (data.selectedGame) {
        applySelectedGameUI(data.selectedGame, false);
      }
    });

    socket.on(EVENTS.LOBBY_GAME_SELECTED, (data) => {
      if (data && data.gameType) {
        applySelectedGameUI(data.gameType, false);
      }
    });

    // ── Imposter Flow Events ──
    if (typeof IMPOSTER_EVENTS !== 'undefined') {
      socket.on(IMPOSTER_EVENTS.LOADING, (data) => {
        showScreen('loading');
        const txt = $('.loading-text');
        if (txt) txt.textContent = (data && data.message) || 'Preparing Imposter...';
        const fill = $('#loadingProgress');
        if (fill) fill.style.width = '70%';
        const tip = $('#loadingTip');
        if (tip) tip.textContent = 'Tip: Give a clue specific enough to prove you know the word, but vague enough to fool the Imposter!';
      });

      socket.on(IMPOSTER_EVENTS.ROLE_REVEAL, (data) => {
        renderImposterRoleReveal(data);
      });

      socket.on(IMPOSTER_EVENTS.READY_UPDATE, (data) => {
        updateImposterStatusGrid('#impReadyGrid', data.readyIds || [], '✅');
      });

      socket.on(IMPOSTER_EVENTS.CLUE_TURN, (data) => {
        renderImposterClueTurn(data);
      });

      socket.on(IMPOSTER_EVENTS.INTERMISSION_START, (data) => {
        renderImposterIntermission(data);
      });

      socket.on(IMPOSTER_EVENTS.INTERMISSION_UPDATE, (data) => {
        updateImposterStatusGrid('#impIntermissionGrid', data.doneIds || [], '✓');
      });

      socket.on(IMPOSTER_EVENTS.DISCUSSION, (data) => {
        renderImposterDiscussion(data);
      });

      socket.on(IMPOSTER_EVENTS.VOTING_START, (data) => {
        renderImposterVoting(data);
      });

      socket.on(IMPOSTER_EVENTS.VOTE_UPDATE, (data) => {
        updateImposterStatusGrid('#impVoteStatusGrid', data.votedIds || [], '🗳️');
      });

      socket.on(IMPOSTER_EVENTS.VOTE_REVEAL, (data) => {
        renderImposterVoteReveal(data);
      });

      socket.on(IMPOSTER_EVENTS.IMPOSTER_GUESS_START, (data) => {
        renderImposterGuess(data);
      });

      socket.on(IMPOSTER_EVENTS.ROUND_RESULTS, (data) => {
        renderImposterRoundResults(data);
      });

      socket.on(IMPOSTER_EVENTS.GAME_OVER, (data) => {
        renderImposterGameOver(data);
      });
    }

    // ── Game Flow Events ──

    socket.on(EVENTS.GAME_LOADING, (data) => {
      renderLoading((data && data.progress) || 15, data && data.message);
    });

    socket.on(EVENTS.GAME_ROUND_INTRO, (data) => {
      renderRoundIntro(data);
    });

    socket.on(EVENTS.GAME_QUESTION, (data) => {
      renderQuestion(data);
    });

    socket.on(EVENTS.GAME_STEAL_OPPORTUNITY, (data) => {
      if (!data) return;
      if (data.phase === 'stealBuzzed') {
        setQuestionStatusBanner(
          '🔔 ' + (data.buzzerEmoji || '⚡') + ' ' + (data.buzzerName || 'Player') + ' BUZZED IN TO STEAL!',
          'steal'
        );
      } else {
        setQuestionStatusBanner('🚨 STEAL OPEN — BUZZ IN ON YOUR PHONES NOW!', 'steal');
      }
      AudioManager.playDramaticReveal();
      if (data.timerSeconds && data.timerSeconds > 0) {
        startTimer(data.timerSeconds, () => {});
      }
    });

    socket.on(EVENTS.GAME_PLAYER_ANSWERED, (data) => {
      if (!data) return;
      if (currentScreen === 'finalWagerStake' && (data.wagerLocked || data.playerId)) {
        markFinalWagerLockedIn(data.playerId);
      } else if (currentScreen === 'finalWagerQuestion' && data.playerId) {
        markFinalWagerAnswered(data.playerId);
      } else if (data.playerId) {
        markPlayerAnswered(data.playerId);
      }
    });

    socket.on(EVENTS.GAME_ANSWER_REVEAL, (data) => {
      renderAnswerReveal(data);
    });

    socket.on(EVENTS.GAME_GRAB_BAG_TURN, (data) => {
      if (!data) return;
      document.querySelectorAll('.player-indicator').forEach((el) => {
        el.classList.toggle('answered', el.getAttribute('data-player-id') === data.currentPlayerId);
      });
      if (data.currentPlayerName) {
        setQuestionStatusBanner('🎒 Grab Bag — 👉 ' + data.currentPlayerName + "'s Turn!", 'bonus');
      }
      if (data.timerSeconds && data.timerSeconds > 0) {
        startTimer(data.timerSeconds, () => {});
      }
    });

    socket.on(EVENTS.GAME_GRAB_BAG_PICK, (data) => {
      if (!data) return;
      if (data.boardSync && Array.isArray(data.pickedTiles)) {
        data.pickedTiles.forEach((entry) => {
          if (!Number.isInteger(entry.optionIndex)) return;
          const tile = document.querySelector('.grab-bag-tile[data-index="' + entry.optionIndex + '"]');
          if (tile) {
            tile.classList.add(entry.correct ? 'selected-correct' : 'selected-incorrect');
          }
        });
        if (data.scores) {
          data.scores.forEach((s) => {
            state.scores[s.id] = s.score;
          });
        }
        return;
      }
      stopTimer();
      if (data.boardComplete && Array.isArray(data.correctIndices)) {
        document.querySelectorAll('.player-indicator').forEach((el) => {
          el.classList.remove('answered');
        });
        data.correctIndices.forEach((idx) => {
          const tile = document.querySelector('.grab-bag-tile[data-index="' + idx + '"]');
          if (tile && !tile.classList.contains('selected-correct')) {
            tile.classList.add('revealed-missed');
          }
        });
        setQuestionStatusBanner('🏁 Board complete! Gold tiles show missed correct answers.');
        return;
      }
      const tile = Number.isInteger(data.optionIndex) ? document.querySelector('.grab-bag-tile[data-index="' + data.optionIndex + '"]') : null;
      if (tile) {
        tile.classList.add(data.correct ? 'selected-correct' : 'selected-incorrect');
      }
      if (data.correct) {
        AudioManager.playCorrect();
      } else {
        AudioManager.playIncorrect();
      }
      if (data.scores) {
        data.scores.forEach((s) => {
          state.scores[s.id] = s.score;
        });
      }
    });

    socket.on(EVENTS.GAME_ROUND_RESULTS, (data) => {
      renderRoundResults(data);
    });

    socket.on(EVENTS.GAME_WEDGE_AWARDED, (data) => {
      // Update local wedge state
      if (data.playerId && data.categoryId) {
        if (!state.wedges[data.playerId]) state.wedges[data.playerId] = {};
        state.wedges[data.playerId][data.categoryId] = true;
      }
      // Play wedge earned sound
      AudioManager.playWedgeEarned();
      // Update scoreboard state & live-update the player's pie on screen
      if (data.scores) {
        data.scores.forEach((s) => {
          state.scores[s.id] = s.score;
          state.wedges[s.id] = s.wedges || {};
        });
      }
      if (currentScreen === 'roundResults' && data.playerId) {
        const card = document.querySelector('#roundScoreboard .score-card[data-player-id="' + data.playerId + '"]');
        if (card) {
          const pieSlot = card.querySelector('.score-card-pie');
          if (pieSlot) {
            pieSlot.innerHTML = '';
            const freshPie = createWedgePie(state.wedges[data.playerId] || {}, 64);
            pieSlot.appendChild(freshPie);
            if (data.categoryId) animateWedgeEarn(freshPie, data.categoryId);
          }
        }
        updateWedgePickBanner(data.pendingWedgePlayers || []);
      }
      // Once all pending wedges are picked on roundResults, start auto-advance
      if (currentScreen === 'roundResults' && !data.hasPendingWedges) {
        startAutoAdvance(3000, true, GAME_STATES.ROUND_RESULTS);
      }
    });

    socket.on(EVENTS.GAME_FINAL_WAGER_STAKE, (data) => {
      renderFinalWagerStake(data);
    });

    socket.on(EVENTS.GAME_FINAL_WAGER_QUESTION, (data) => {
      renderFinalWagerQuestion(data);
    });

    socket.on(EVENTS.GAME_FINAL_WAGER_REVEAL, (data) => {
      renderFinalWagerReveal(data);
    });

    socket.on(EVENTS.GAME_ENDGAME, (data) => {
      renderEndgame(data);
    });

    socket.on(EVENTS.GAME_OVER, (data) => {
      renderGameOver(data);
    });

    socket.on(EVENTS.GAME_PAUSED, () => {
      isPaused = true;
      clearInterval(timerInterval);
      timerInterval = null;
      clearTimeout(autoAdvanceTimeout);
      clearInterval(autoAdvanceInterval);
      clearTimeout(roundIntroTimeout);
      clearInterval(roundIntroInterval);
      stopFinalWagerTimer(true);
      $('#pauseOverlay').classList.remove('hidden');
    });

    socket.on(EVENTS.GAME_RESUMED, (data) => {
      isPaused = false;
      $('#pauseOverlay').classList.add('hidden');
      const resumeSec = (data && data.remainingSeconds) || timerRemainingSec;
      if (currentScreen === 'question' && resumeSec > 0) {
        startTimer(resumeSec, timerOnComplete);
      } else if ((currentScreen === 'finalWagerStake' || currentScreen === 'finalWagerQuestion') && fwTimerTarget) {
        const fwResumeSec = (data && data.remainingSeconds) || fwTimerRemainingSec;
        if (fwResumeSec > 0) {
          startFinalWagerTimer(
            fwTimerTarget.circleSel,
            fwTimerTarget.progressSel,
            fwTimerTarget.textSel,
            fwResumeSec,
            fwTimerTotalSec || fwResumeSec
          );
        }
      }
    });

    let hostToastTimer = null;
    function showHostToast(message) {
      const toast = $('#hostToast');
      if (!toast) return;
      toast.textContent = message || 'Something went wrong.';
      toast.classList.remove('hidden');
      clearTimeout(hostToastTimer);
      hostToastTimer = setTimeout(() => {
        toast.classList.add('hidden');
      }, 4500);
    }

    socket.on(EVENTS.GAME_ERROR, (data) => {
      console.error('[Host] Game error:', data);
      showHostToast((data && data.message) || 'Game error occurred.');
    });

    socket.on(EVENTS.RETURN_TO_LOBBY, (data) => {
      stopImposterTimer();
      stopTimer();
      isPaused = false;
      state.isEndgame = false;
      $('#pauseOverlay').classList.add('hidden');
      state.scores = {};
      state.wedges = {};
      showScreen('lobby');
      if (data && data.players) {
        renderLobbyPlayers(data.players);
      }
      if (data && data.selectedGame) {
        applySelectedGameUI(data.selectedGame, false);
      }
    });
  }

  // ════════════════════════════════════════════════════════════
  // IMPOSTER TIMER & RENDERERS
  // ════════════════════════════════════════════════════════════

  function stopImposterTimer() {
    clearInterval(impTimerInterval);
    impTimerInterval = null;
  }

  function startImposterCircleTimer(circleSel, progressSel, textSel, seconds) {
    stopImposterTimer();
    const circle = $(circleSel);
    const progress = $(progressSel);
    const text = $(textSel);
    if (!circle || !progress || !text) return;

    if (!seconds || seconds <= 0) {
      text.textContent = '∞';
      progress.style.strokeDashoffset = '0';
      circle.classList.remove('timer-urgent');
      return;
    }

    const circumference = 2 * Math.PI * 45;
    let remaining = seconds;
    text.textContent = remaining;
    progress.style.strokeDasharray = circumference;
    progress.style.strokeDashoffset = '0';
    circle.classList.remove('timer-urgent');

    impTimerInterval = setInterval(() => {
      if (isPaused) return;
      remaining = Math.max(0, remaining - 1);
      const frac = 1 - remaining / seconds;
      progress.style.strokeDashoffset = (frac * circumference).toString();
      text.textContent = remaining;

      if (remaining <= 5 && remaining > 0) {
        circle.classList.add('timer-urgent');
        AudioManager.playUrgentTick();
      } else if (remaining > 5) {
        AudioManager.playTick();
      }

      if (remaining <= 0) {
        stopImposterTimer();
        AudioManager.playCountdownFinal();
      }
    }, 1000);
  }

  function renderImposterStatusGrid(containerSel, players, doneIds, doneIcon) {
    const grid = $(containerSel);
    if (!grid) return;
    const doneSet = new Set(doneIds || []);
    grid.innerHTML = (players || []).map((p) => {
      const isDone = doneSet.has(p.id);
      const letter = (p.name || 'P').trim().charAt(0).toUpperCase();
      return (
        '<div class="imp-status-card' + (isDone ? ' done' : '') + '" data-player-id="' + escapeHTML(p.id) + '" data-letter="' + escapeHTML(letter) + '">' +
        '<span class="imp-status-emoji">' + escapeHTML(p.emoji || '🎮') + '</span>' +
        '<span class="imp-status-name">' + escapeHTML(p.name) + '</span>' +
        '<span class="imp-status-badge">' + (isDone ? doneIcon : '⏳') + '</span>' +
        '</div>'
      );
    }).join('');
  }

  function updateImposterStatusGrid(containerSel, doneIds, doneIcon) {
    const grid = $(containerSel);
    if (!grid) return;
    const doneSet = new Set(doneIds || []);
    grid.querySelectorAll('.imp-status-card').forEach((card) => {
      const pid = card.getAttribute('data-player-id');
      const isDone = doneSet.has(pid);
      card.classList.toggle('done', isDone);
      const badge = card.querySelector('.imp-status-badge');
      if (badge) badge.textContent = isDone ? doneIcon : '⏳';
    });
  }

  function renderImposterRoleReveal(data) {
    stopImposterTimer();
    showScreen('imposterRoleReveal');
    AudioManager.playRoundStart();

    $('#impRoleRoundPill').textContent = 'WORD ' + data.roundNumber + ' OF ' + data.totalRounds;
    $('#impRoleCategoryPill').textContent = data.category
      ? (data.categoryEmoji || '🕵️') + ' ' + data.category
      : '🤫 Category Hidden';
    $('#impRoleCountPill').textContent = '🕵️ Imposters Hidden';

    renderImposterStatusGrid('#impReadyGrid', data.players, data.readyIds, '✅');
  }

  function renderImposterClueTurn(data) {
    stopImposterTimer();
    showScreen('imposterClues');
    AudioManager.playTick();

    $('#impClueRoundPill').textContent = 'WORD ' + data.roundNumber + ' OF ' + data.totalRounds;
    $('#impClueCyclePill').textContent = 'CLUE ROUND ' + data.clueCycle + ' OF ' + data.clueRoundsPerWord;
    $('#impClueCategoryPill').textContent = data.category
      ? (data.categoryEmoji || '🕵️') + ' ' + data.category
      : '🤫 Category Hidden';

    const tagEl = $('#impSpeakerTag');
    if (tagEl) {
      tagEl.textContent = '🎤 CLUE SPEAKER ' + ((data.speakerIndex || 0) + 1) + ' OF ' + (data.totalSpeakers || 1);
    }
    $('#impSpeakerEmoji').textContent = (data.speaker && data.speaker.emoji) || '🎤';
    $('#impSpeakerName').textContent = (data.speaker && data.speaker.name) || 'Player';

    const strip = $('#impTurnStrip');
    strip.innerHTML = (data.turnOrder || []).map((p) =>
      '<span class="imp-turn-chip ' + escapeHTML(p.status) + '">' + escapeHTML(p.emoji || '🎮') + ' ' + escapeHTML(p.name) + '</span>'
    ).join('');

    const isLastSpeaker = data.speakerIndex >= data.totalSpeakers - 1;
    const moreCluesLeft = data.clueCycle < data.clueRoundsPerWord;
    $('#impNextSpeakerBtn').textContent = isLastSpeaker
      ? (moreCluesLeft ? 'Finish Clue Round →' : 'Go to Discussion →')
      : 'Next Speaker →';
  }

  function renderImposterIntermission(data) {
    showScreen('imposterIntermission');
    AudioManager.playDramaticReveal();

    $('#impIntermissionPill').textContent = 'AFTER CLUE ROUND ' + data.completedClueRound + ' OF ' + data.clueRoundsPerWord;
    $('#impIntermissionSub').textContent = 'Everyone check your phones and lock in your private notes before Clue Round ' + data.nextClueRound + '!';
    renderImposterStatusGrid('#impIntermissionGrid', data.players, data.doneIds, '✓');
    startImposterCircleTimer('#impIntermissionTimerCircle', '#impIntermissionTimerProgress', '#impIntermissionTimerText', data.timerSeconds);
  }

  function renderImposterDiscussion(data) {
    showScreen('imposterDiscussion');
    AudioManager.playRoundStart();

    $('#impDiscRoundPill').textContent = 'WORD ' + data.roundNumber + ' OF ' + data.totalRounds;
    $('#impDiscCategoryPill').textContent = data.category
      ? (data.categoryEmoji || '🕵️') + ' ' + data.category
      : '🤫 Category Hidden';

    renderImposterStatusGrid('#impDiscRoster', data.players, [], '');
    $('#impDiscRoster').querySelectorAll('.imp-status-badge').forEach((b) => { b.textContent = '💬'; });

    startImposterCircleTimer('#impDiscTimerCircle', '#impDiscTimerProgress', '#impDiscTimerText', data.timerSeconds);
  }

  function renderImposterVoting(data) {
    showScreen('imposterVoting');
    AudioManager.playDramaticReveal();

    $('#impVoteRoundPill').textContent = 'WORD ' + data.roundNumber + ' OF ' + data.totalRounds;
    renderImposterStatusGrid('#impVoteStatusGrid', data.players, data.votedIds, '🗳️');
    startImposterCircleTimer('#impVoteTimerCircle', '#impVoteTimerProgress', '#impVoteTimerText', data.timerSeconds);
  }

  function renderImposterVoteReveal(data) {
    stopImposterTimer();
    showScreen('imposterVoteReveal');
    AudioManager.playDramaticReveal();

    const title = $('#impVoteVerdictTitle');
    const sub = $('#impVoteVerdictSub');

    if (data.isZeroImposterChaos) {
      title.textContent = '🤯 CHAOS TWIST!';
      sub.textContent = data.isTie
        ? 'It was a tie — and there were ZERO Imposters!'
        : 'You voted out ' + data.accused.emoji + ' ' + data.accused.name + '… but there were ZERO Imposters!';
    } else if (data.isAllImposterChaos) {
      title.textContent = '🤯 CHAOS TWIST!';
      sub.textContent = 'Plot twist: EVERYONE was an Imposter!';
    } else if (data.isTie) {
      title.textContent = '🤝 IT\'S A TIE!';
      sub.textContent = 'Nobody was voted out — the Imposter slips away!';
    } else if (data.accusedIsImposter) {
      title.textContent = '🚨 IMPOSTER CAUGHT!';
      sub.textContent = data.accused.emoji + ' ' + data.accused.name + (data.willTriggerGuess
        ? ' was the Imposter! Preparing their last-chance word guess…'
        : ' was the Imposter!');
      AudioManager.playCorrect();
    } else {
      title.textContent = '😱 WRONG PERSON!';
      sub.textContent = data.accused.emoji + ' ' + data.accused.name + ' was INNOCENT!';
      AudioManager.playIncorrect();
    }

    const list = $('#impTallyList');
    list.innerHTML = (data.tallies || []).filter((t) => t.voteCount > 0).map((t) => {
      const isAccused = data.accused && data.accused.id === t.playerId;
      const votersHTML = (t.voters || []).map((v) =>
        '<span class="imp-voter-pill">' + escapeHTML(v.emoji || '🎮') + ' ' + escapeHTML(v.name) + '</span>'
      ).join('');
      return (
        '<div class="imp-tally-row' + (isAccused ? ' accused' : '') + '">' +
        '<div class="imp-tally-target">' + escapeHTML(t.emoji || '🎮') + ' ' + escapeHTML(t.name) + '</div>' +
        '<div class="imp-tally-voters">' + votersHTML + '</div>' +
        '<div class="imp-tally-count">' + t.voteCount + '</div>' +
        '</div>'
      );
    }).join('') || '<p class="imp-screen-subtitle">No votes were cast.</p>';

    // Animate visual countdown bar matching server auto-advance (4.8s)
    const revealBar = $('#impVoteRevealBar');
    if (revealBar) {
      const durationMs = (data && data.autoAdvanceMs) || 4800;
      revealBar.style.transition = 'none';
      revealBar.style.width = '0%';
      void revealBar.offsetWidth;
      revealBar.style.transition = 'width ' + durationMs + 'ms linear';
      revealBar.style.width = '100%';
    }
  }

  function renderImposterGuess(data) {
    showScreen('imposterGuess');
    AudioManager.playDramaticReveal();
    $('#impGuesserEmoji').textContent = (data.imposter && data.imposter.emoji) || '🕵️';
    $('#impGuesserName').textContent = (data.imposter && data.imposter.name) || 'Imposter';
    startImposterCircleTimer('#impGuessTimerCircle', '#impGuessTimerProgress', '#impGuessTimerText', data.timerSeconds);
  }

  function renderImposterRoundResults(data) {
    stopImposterTimer();
    showScreen('imposterRoundResults');

    const banner = $('#impResultsBanner');
    banner.className = 'imp-results-banner';
    const headline = $('#impResultsHeadline');
    const subhead = $('#impResultsSubhead');

    if (data.outcome === 'crewWin') {
      banner.classList.add('crew-win');
      headline.textContent = '🎉 Crew Wins the Round!';
      subhead.textContent = 'You caught the Imposter and protected the secret word.';
      if (!data.override) AudioManager.playCorrect();
    } else if (data.outcome === 'imposterSteal') {
      banner.classList.add('imposter-win');
      headline.textContent = '🎯 Imposter Stole the Win!';
      subhead.textContent = 'Caught — but nailed the secret word on the final guess!';
      if (!data.override) AudioManager.playDramaticReveal();
    } else if (data.outcome === 'chaosNoImposters') {
      headline.textContent = '🤯 Chaos: Zero Imposters!';
      subhead.textContent = 'Nobody was the Imposter this round!';
    } else if (data.outcome === 'chaosAllImposters') {
      headline.textContent = '🤯 Chaos: Everyone Was an Imposter!';
      subhead.textContent = 'Pure paranoia — every single player was faking it!';
    } else {
      banner.classList.add('imposter-win');
      headline.textContent = '🕵️ Imposter Escaped!';
      subhead.textContent = 'The Imposter blended in and fooled the room.';
      if (!data.override) AudioManager.playIncorrect();
    }

    $('#impRevealSecretWord').textContent = data.secretWord || '—';
    $('#impRevealCategory').textContent = (data.categoryEmoji || '🕵️') + ' ' + (data.category || '');

    const impWrap = $('#impRevealImposters');
    if (data.imposters && data.imposters.length > 0) {
      impWrap.innerHTML = data.imposters.map((imp) =>
        '<span class="imp-imposter-chip">' + escapeHTML(imp.emoji || '🕵️') + ' ' + escapeHTML(imp.name) + '</span>'
      ).join('');
    } else {
      impWrap.innerHTML = '<span class="imp-pill">None (Chaos Round)</span>';
    }

    // Last-chance guess summary + host override controls
    const guessCard = $('#impGuessSummaryCard');
    if (data.guessData) {
      guessCard.classList.remove('hidden');
      const guessStr = data.guessData.guess ? '"' + data.guessData.guess + '"' : '(No guess submitted)';
      $('#impGuessSummaryValue').textContent = guessStr + ' — ' + (data.guessData.correct ? '✅ Accepted' : '❌ Rejected');
      $('#impGuessSummaryExplain').textContent = data.guessData.explanation || '';
      const acceptBtn = $('#impOverrideAcceptBtn');
      const rejectBtn = $('#impOverrideRejectBtn');
      if (acceptBtn) acceptBtn.classList.toggle('imp-override-btn--active', Boolean(data.guessData.correct));
      if (rejectBtn) rejectBtn.classList.toggle('imp-override-btn--active', !data.guessData.correct);
    } else {
      guessCard.classList.add('hidden');
    }

    // Cumulative scoreboard
    const board = $('#impRoundScoreboard');
    board.innerHTML = (data.scoreboard || []).map((s, idx) =>
      '<div class="imp-score-row' + (idx === 0 ? ' leader' : '') + '">' +
      '<span class="imp-score-rank">#' + (idx + 1) + '</span>' +
      '<span class="imp-score-name">' + escapeHTML(s.emoji || '🎮') + ' ' + escapeHTML(s.name) + (s.wasImposter ? ' 🕵️' : '') + '</span>' +
      (s.roundPoints > 0 ? '<span class="imp-score-delta">+' + s.roundPoints + '</span>' : '') +
      '<span class="imp-score-total">' + s.score + '</span>' +
      '</div>'
    ).join('');

    $('#impNextRoundBtn').textContent = data.isLastRound ? 'Final Results 🏆' : 'Next Word →';
  }

  function renderImposterGameOver(data) {
    stopImposterTimer();
    renderGameOver({
      subtitle: 'Imposter Champion',
      hideWedges: true,
      winner: data.winner,
      finalScores: (data.finalScores || []).map((s) => ({ ...s, wedges: {} })),
      awards: data.awards || [],
    });
  }

  // ════════════════════════════════════════════════════════════
  // KEYBOARD SHORTCUTS
  // ════════════════════════════════════════════════════════════

  document.addEventListener('keydown', (e) => {
    // Do not hijack Space/N/P while typing inside an input field (e.g. Custom Topic)
    const tag = document.activeElement && document.activeElement.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') {
      if (e.code === 'Escape') {
        $('#imposterRulesModal').classList.add('hidden');
        $('#imposterCategoriesModal').classList.add('hidden');
        closeWedgeWarsCustomizeModal();
      }
      return;
    }

    // Resume audio context on any key press
    AudioManager.unlock();

    switch (e.code) {
      case 'Space':
        e.preventDefault();
        handleSpacePress();
        break;
      case 'KeyN':
        e.preventDefault();
        handleForceSkip();
        break;
      case 'KeyP':
        handlePauseToggle();
        break;
      case 'KeyO':
        handleOverrideToggle();
        break;
      case 'Escape':
        handleEscape();
        break;
    }
  });

  function handleForceSkip() {
    if (currentScreen === 'lobby' || currentScreen === 'gameOver') return;
    // Scope force-skip to the current screen's server state so pressing N near an
    // auto-transition (e.g. ROUND_INTRO -> QUESTION_ACTIVE) never double-skips Question 1.
    const skipStateMap = {
      roundIntro: GAME_STATES.ROUND_INTRO,
      answerReveal: GAME_STATES.ANSWER_REVEAL,
      roundResults: GAME_STATES.ROUND_RESULTS,
      finalWagerStake: GAME_STATES.FINAL_WAGER_STAKE,
      finalWagerQuestion: GAME_STATES.FINAL_WAGER_QUESTION,
      finalWagerReveal: GAME_STATES.FINAL_WAGER_REVEAL,
      endgame: GAME_STATES.ENDGAME,
    };
    if (typeof IMPOSTER_STATES !== 'undefined') {
      skipStateMap.imposterRoleReveal = IMPOSTER_STATES.ROLE_REVEAL;
      skipStateMap.imposterClues = IMPOSTER_STATES.CLUES;
      skipStateMap.imposterIntermission = IMPOSTER_STATES.INTERMISSION;
      skipStateMap.imposterDiscussion = IMPOSTER_STATES.DISCUSSION;
      skipStateMap.imposterVoting = IMPOSTER_STATES.VOTING;
      skipStateMap.imposterVoteReveal = IMPOSTER_STATES.VOTE_REVEAL;
      skipStateMap.imposterGuess = IMPOSTER_STATES.IMPOSTER_GUESS;
      skipStateMap.imposterRoundResults = IMPOSTER_STATES.ROUND_RESULTS;
    }
    const scopedFromState = skipStateMap[currentScreen];

    clearTimeout(autoAdvanceTimeout);
    clearInterval(autoAdvanceInterval);
    clearTimeout(roundIntroTimeout);
    clearInterval(roundIntroInterval);
    stopTimer();
    stopImposterTimer();
    advanceFromServer(scopedFromState);
    console.log('[Host] Force-skipped via N key' + (scopedFromState ? ' (' + scopedFromState + ')' : ''));
  }

  function handleSpacePress() {
    if (currentScreen === 'lobby') {
      const btn = $('#startGameBtn');
      if (!btn.disabled) {
        startGame();
      }
    } else if (
      currentScreen === 'answerReveal' ||
      currentScreen === 'roundResults' ||
      currentScreen === 'endgame' ||
      currentScreen === 'finalWagerStake' ||
      currentScreen === 'finalWagerReveal'
    ) {
      // Advance early (scoped to current screen state to prevent skipping next question)
      const screenToState = {
        answerReveal: GAME_STATES.ANSWER_REVEAL,
        roundResults: GAME_STATES.ROUND_RESULTS,
        endgame: GAME_STATES.ENDGAME,
        finalWagerStake: GAME_STATES.FINAL_WAGER_STAKE,
        finalWagerReveal: GAME_STATES.FINAL_WAGER_REVEAL,
      };
      clearTimeout(autoAdvanceTimeout);
      clearInterval(autoAdvanceInterval);
      if (currentScreen === 'finalWagerStake') {
        stopFinalWagerTimer();
      }
      advanceFromServer(screenToState[currentScreen]);
    } else if (currentScreen.startsWith('imposter')) {
      // Scope SPACE to the active Imposter screen state, and never accidentally skip Voting or Last-Chance Guess
      const impScreenToState = typeof IMPOSTER_STATES !== 'undefined' ? {
        imposterRoleReveal: IMPOSTER_STATES.ROLE_REVEAL,
        imposterClues: IMPOSTER_STATES.CLUES,
        imposterIntermission: IMPOSTER_STATES.INTERMISSION,
        imposterDiscussion: IMPOSTER_STATES.DISCUSSION,
        imposterVoteReveal: IMPOSTER_STATES.VOTE_REVEAL,
        imposterRoundResults: IMPOSTER_STATES.ROUND_RESULTS,
      } : {};
      const scopedState = impScreenToState[currentScreen];
      if (!scopedState) return;
      clearTimeout(autoAdvanceTimeout);
      clearInterval(autoAdvanceInterval);
      advanceFromServer(scopedState);
    } else if (currentScreen === 'roundIntro') {
      clearTimeout(roundIntroTimeout);
      clearInterval(roundIntroInterval);
      advanceFromServer(GAME_STATES.ROUND_INTRO);
    } else if (currentScreen === 'gameOver') {
      if (socket) socket.emit(EVENTS.RETURN_TO_LOBBY);
      showScreen('lobby');
    }
  }

  function handlePauseToggle() {
    if (!socket) return;
    if (isPaused) {
      socket.emit(EVENTS.HOST_RESUME);
    } else {
      socket.emit(EVENTS.HOST_PAUSE);
    }
  }

  function handleOverrideToggle() {
    if (currentScreen === 'answerReveal') {
      const section = $('#overrideSection');
      if (section) {
        section.classList.toggle('hidden');
      }
    } else if (currentScreen === 'finalWagerReveal') {
      const section = $('#fwOverrideSection');
      if (section) {
        section.classList.toggle('hidden');
      }
    }
  }

  function handleEscape() {
    const qrModal = $('#qrLightbox');
    if (qrModal && !qrModal.classList.contains('hidden')) {
      qrModal.classList.add('hidden');
      return;
    }
    const wwModal = $('#wwCustomizeModal');
    if (wwModal && !wwModal.classList.contains('hidden')) {
      closeWedgeWarsCustomizeModal();
      return;
    }
    const rulesModal = $('#imposterRulesModal');
    if (rulesModal && !rulesModal.classList.contains('hidden')) {
      rulesModal.classList.add('hidden');
      updateImposterTiles();
      return;
    }
    const catsModal = $('#imposterCategoriesModal');
    if (catsModal && !catsModal.classList.contains('hidden')) {
      catsModal.classList.add('hidden');
      updateImposterTiles();
      return;
    }
    if (currentScreen !== 'lobby') {
      if (confirm('Exit current game and return to the lobby?')) {
        if (socket) {
          socket.emit(EVENTS.RETURN_TO_LOBBY);
        }
        showScreen('lobby');
      }
    }
  }

  // ════════════════════════════════════════════════════════════
  // LOBBY CONTROLS
  // ════════════════════════════════════════════════════════════

  function initLobbyControls() {
    // Round count buttons
    const roundBtns = $$('#roundCountButtons .setting-btn');
    roundBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        roundBtns.forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        state.settings.rounds = parseInt(btn.getAttribute('data-value'), 10);
        updateEstimatedDuration();
      });
    });

    // Sound toggle & AirPlay unlock on any user click/tap
    document.addEventListener('pointerdown', () => AudioManager.unlock(), { passive: true });
    const soundBtn = $('#soundToggleBtn');
    if (soundBtn) {
      soundBtn.addEventListener('click', () => AudioManager.toggleMute());
    }

    // Difficulty buttons (sourced from shared DIFFICULTY_LEVELS)
    const DIFFICULTY_HINTS = {};
    if (typeof DIFFICULTY_LEVELS !== 'undefined' && Array.isArray(DIFFICULTY_LEVELS)) {
      DIFFICULTY_LEVELS.forEach((d) => { DIFFICULTY_HINTS[d.id] = d.hint; });
    }
    const diffBtns = $$('#difficultyButtons .setting-btn');
    const diffHintEl = $('#difficultyHint');
    diffBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        diffBtns.forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        state.settings.difficulty = btn.getAttribute('data-value');
        if (diffHintEl) {
          diffHintEl.textContent = DIFFICULTY_HINTS[state.settings.difficulty] || '';
        }
        updateEstimatedDuration();
      });
    });

    // Mode buttons (Live / Test)
    const modeBtns = $$('#modeButtons .setting-btn');
    modeBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        modeBtns.forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        state.settings.testMode = btn.getAttribute('data-value') === 'test';
        const hint = document.getElementById('modeHint');
        if (hint) {
          hint.textContent = state.settings.testMode
            ? '1 player OK · No API calls · Hardcoded questions'
            : '';
        }
        updateStartButton();
      });
    });

    // Game Selector (Wedge Wars vs Imposter)
    $$('#gameSelector .game-selector-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const gameType = btn.getAttribute('data-game');
        applySelectedGameUI(gameType, true);
      });
    });

    // Wedge Wars Customizer Modal (Custom Topic, 7-Round Mixer, Final Wager)
    initWedgeWarsCustomizeModal();

    // Imposter Settings Controls & Modals
    initImposterLobbyControls();

    // Global Exit Game button & Pause overlay buttons
    const exitBtn = $('#exitGameBtn');
    if (exitBtn) {
      exitBtn.addEventListener('click', () => handleEscape());
    }
    const pauseResumeBtn = $('#pauseResumeBtn');
    if (pauseResumeBtn) {
      pauseResumeBtn.addEventListener('click', () => {
        if (socket) socket.emit(EVENTS.HOST_RESUME);
      });
    }
    const pauseExitBtn = $('#pauseExitBtn');
    if (pauseExitBtn) {
      pauseExitBtn.addEventListener('click', () => {
        if (confirm('Exit current game and return to the lobby?')) {
          if (socket) socket.emit(EVENTS.RETURN_TO_LOBBY);
          showScreen('lobby');
        }
      });
    }

    // QR Code Zoom Lightbox
    const qrZoomBtn = $('#qrZoomBtn');
    const qrLightbox = $('#qrLightbox');
    const qrLightboxCloseBtn = $('#qrLightboxCloseBtn');
    if (qrZoomBtn && qrLightbox) {
      qrZoomBtn.addEventListener('click', () => qrLightbox.classList.remove('hidden'));
      qrLightbox.addEventListener('click', (e) => {
        if (e.target.id === 'qrLightbox') qrLightbox.classList.add('hidden');
      });
    }
    if (qrLightboxCloseBtn && qrLightbox) {
      qrLightboxCloseBtn.addEventListener('click', () => qrLightbox.classList.add('hidden'));
    }

    // Start game button
    $('#startGameBtn').addEventListener('click', startGame);

    // Play Again / Back to Lobby
    $('#playAgainBtn').addEventListener('click', () => {
      startGame();
    });

    $('#backToLobbyBtn').addEventListener('click', () => {
      if (socket) {
        socket.emit(EVENTS.RETURN_TO_LOBBY);
      }
      showScreen('lobby');
    });

    // Initial duration estimate
    updateEstimatedDuration();
  }

  function applySelectedGameUI(gameType, emitToServer) {
    state.selectedGame = gameType === 'imposter' ? 'imposter' : 'wedgeWars';
    const isImp = state.selectedGame === 'imposter';

    document.body.classList.toggle('theme-imposter', isImp);

    $$('#gameSelector .game-selector-btn').forEach((btn) => {
      const active = btn.getAttribute('data-game') === state.selectedGame;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });

    $('#wedgeWarsSettings').classList.toggle('hidden', isImp);
    $('#imposterSettings').classList.toggle('hidden', !isImp);

    $('#lobbyTitleAccent').textContent = isImp ? 'Imposter' : 'Wedge Wars';
    $('#lobbySubtitle').textContent = isImp
      ? '🕵️ Blend In · Catch the Faker'
      : '🎯 The Ultimate Trivia Showdown';
    $('#settingsHeading').textContent = isImp ? 'Imposter Setup' : 'Game Settings';

    const winnerSub = $('.winner-subtitle');
    if (winnerSub) winnerSub.textContent = isImp ? 'Imposter Champion' : 'Trivia Champion';

    updateStartButton();
    updateEstimatedDuration();

    if (emitToServer && socket) {
      socket.emit(EVENTS.HOST_SELECT_GAME, { gameType: state.selectedGame });
    }
  }

  function initImposterLobbyControls() {
    const cfg = state.imposterSettings;

    // Clue rounds per word
    const clueBtns = $$('#impClueRoundsButtons .setting-btn');
    clueBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        clueBtns.forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        cfg.clueRoundsPerWord = parseInt(btn.getAttribute('data-value'), 10);
        updateEstimatedDuration();
      });
    });

    // Words per game
    const wordsBtns = $$('#impWordsButtons .setting-btn');
    wordsBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        wordsBtns.forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        cfg.wordsPerGame = parseInt(btn.getAttribute('data-value'), 10);
        updateEstimatedDuration();
      });
    });

    // Open Modals from 3-Tile Summary Bar
    $('#impTileImpostersBtn').addEventListener('click', () => $('#imposterRulesModal').classList.remove('hidden'));
    $('#impTileRulesBtn').addEventListener('click', () => $('#imposterRulesModal').classList.remove('hidden'));
    $('#impTileCategoriesBtn').addEventListener('click', () => $('#imposterCategoriesModal').classList.remove('hidden'));

    // Close Modals
    $('#impRulesDoneBtn').addEventListener('click', () => {
      $('#imposterRulesModal').classList.add('hidden');
      updateImposterTiles();
    });
    $('#impCatDoneBtn').addEventListener('click', () => {
      cfg.customTopic = ($('#impCustomTopicInput').value || '').trim();
      cfg.customWords = ($('#impCustomWordsInput').value || '').trim();
      $('#imposterCategoriesModal').classList.add('hidden');
      updateImposterTiles();
    });

    // Click backdrop to close
    $('#imposterRulesModal').addEventListener('click', (e) => {
      if (e.target.id === 'imposterRulesModal') {
        $('#imposterRulesModal').classList.add('hidden');
        updateImposterTiles();
      }
    });
    $('#imposterCategoriesModal').addEventListener('click', (e) => {
      if (e.target.id === 'imposterCategoriesModal') {
        cfg.customTopic = ($('#impCustomTopicInput').value || '').trim();
        cfg.customWords = ($('#impCustomWordsInput').value || '').trim();
        $('#imposterCategoriesModal').classList.add('hidden');
        updateImposterTiles();
      }
    });

    // Mode Pills: Fixed / Random / Chaos / Custom
    const modePills = $$('#impModePills .imp-mode-pill');
    modePills.forEach((pill) => {
      pill.addEventListener('click', () => {
        modePills.forEach((p) => p.classList.remove('active'));
        pill.classList.add('active');
        cfg.imposterMode = pill.getAttribute('data-mode');
        refreshImposterModeUI();
        updateImposterTiles();
      });
    });

    // Steppers
    $('#impCountDec').addEventListener('click', () => {
      cfg.imposterCount = Math.max(1, cfg.imposterCount - 1);
      $('#impCountVal').textContent = cfg.imposterCount;
      updateImposterTiles();
    });
    $('#impCountInc').addEventListener('click', () => {
      cfg.imposterCount = Math.min(5, cfg.imposterCount + 1);
      $('#impCountVal').textContent = cfg.imposterCount;
      updateImposterTiles();
    });
    $('#impMinDec').addEventListener('click', () => {
      cfg.imposterMin = Math.max(0, cfg.imposterMin - 1);
      $('#impMinVal').textContent = cfg.imposterMin;
      updateImposterTiles();
    });
    $('#impMinInc').addEventListener('click', () => {
      cfg.imposterMin = Math.min(cfg.imposterMax, cfg.imposterMin + 1);
      $('#impMinVal').textContent = cfg.imposterMin;
      updateImposterTiles();
    });
    $('#impMaxDec').addEventListener('click', () => {
      cfg.imposterMax = Math.max(cfg.imposterMin, cfg.imposterMax - 1);
      $('#impMaxVal').textContent = cfg.imposterMax;
      updateImposterTiles();
    });
    $('#impMaxInc').addEventListener('click', () => {
      cfg.imposterMax = Math.min(6, cfg.imposterMax + 1);
      $('#impMaxVal').textContent = cfg.imposterMax;
      updateImposterTiles();
    });

    // Toggle switches
    $('#impToggleCategory').addEventListener('change', (e) => { cfg.showCategory = e.target.checked; updateImposterTiles(); });
    $('#impToggleHint').addEventListener('change', (e) => { cfg.showHint = e.target.checked; updateImposterTiles(); });
    $('#impToggleKnowEachOther').addEventListener('change', (e) => { cfg.impostersKnowEachOther = e.target.checked; updateImposterTiles(); });
    $('#impToggleNeverFirst').addEventListener('change', (e) => { cfg.imposterNeverGoesFirst = e.target.checked; updateImposterTiles(); });
    $('#impToggleLastChance').addEventListener('change', (e) => { cfg.lastChanceGuess = e.target.checked; updateImposterTiles(); });

    // Discussion timer pills
    const discPills = $$('#impDiscTimerPills .imp-disc-pill');
    discPills.forEach((pill) => {
      pill.addEventListener('click', () => {
        discPills.forEach((p) => p.classList.remove('active'));
        pill.classList.add('active');
        cfg.discussionSeconds = parseInt(pill.getAttribute('data-seconds'), 10);
      });
    });

    // Build all 22 Standard + 4 Family Mode Category Cards (all unlocked!)
    buildImposterCategoryGrids();

    $('#impCustomTopicInput').addEventListener('input', () => {
      cfg.customTopic = ($('#impCustomTopicInput').value || '').trim();
      refreshCategorySelectionUI();
      updateImposterTiles();
    });
    $('#impCustomWordsInput').addEventListener('input', () => {
      cfg.customWords = ($('#impCustomWordsInput').value || '').trim();
      refreshCategorySelectionUI();
      updateImposterTiles();
    });

    $('#impCatClearBtn').addEventListener('click', () => {
      cfg.selectedCategories = [];
      cfg.customTopic = '';
      cfg.customWords = '';
      $('#impCustomTopicInput').value = '';
      $('#impCustomWordsInput').value = '';
      refreshCategorySelectionUI();
      updateImposterTiles();
    });

    // Gameplay Action Buttons
    $('#impForceStartCluesBtn').addEventListener('click', () => advanceFromServer());
    $('#impNextSpeakerBtn').addEventListener('click', () => {
      if (socket) socket.emit(IMPOSTER_EVENTS.HOST_NEXT_SPEAKER);
    });
    $('#impEndIntermissionBtn').addEventListener('click', () => {
      if (socket) socket.emit(IMPOSTER_EVENTS.HOST_END_INTERMISSION);
    });
    $('#impExtraClueBtn').addEventListener('click', () => {
      if (socket) socket.emit(IMPOSTER_EVENTS.HOST_ANOTHER_CLUE_ROUND);
    });
    $('#impStartVotingBtn').addEventListener('click', () => {
      if (socket) socket.emit(IMPOSTER_EVENTS.HOST_START_VOTING);
    });
    $('#impEndVotingBtn').addEventListener('click', () => {
      if (socket) socket.emit(IMPOSTER_EVENTS.HOST_END_VOTING);
    });
    $('#impOverrideAcceptBtn').addEventListener('click', () => {
      if (socket) socket.emit(IMPOSTER_EVENTS.HOST_OVERRIDE_GUESS, { correct: true });
    });
    $('#impOverrideRejectBtn').addEventListener('click', () => {
      if (socket) socket.emit(IMPOSTER_EVENTS.HOST_OVERRIDE_GUESS, { correct: false });
    });
    $('#impNextRoundBtn').addEventListener('click', () => {
      if (socket) socket.emit(IMPOSTER_EVENTS.HOST_NEXT_ROUND);
    });

    refreshImposterModeUI();
    updateImposterTiles();
  }

  function refreshImposterModeUI() {
    const mode = state.imposterSettings.imposterMode;
    $('#impFixedRow').classList.toggle('hidden', mode !== 'fixed');
    $('#impCustomRow').classList.toggle('hidden', mode !== 'custom');
    const note = $('#impModeNote');
    if (mode === 'random') {
      note.textContent = 'Randomly chooses between 1 and half the players each word.';
      note.classList.remove('hidden');
    } else if (mode === 'chaos') {
      note.textContent = 'Pure chaos: anywhere from 0 Imposters to EVERYONE being an Imposter!';
      note.classList.remove('hidden');
    } else {
      note.classList.add('hidden');
    }
  }

  function buildImposterCategoryGrids() {
    if (typeof IMPOSTER_CATEGORIES === 'undefined') return;
    const stdGrid = $('#impStandardCatGrid');
    const famGrid = $('#impFamilyCatGrid');
    stdGrid.innerHTML = '';
    famGrid.innerHTML = '';

    IMPOSTER_CATEGORIES.forEach((cat) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'imp-cat-card';
      btn.setAttribute('data-cat-id', cat.id);
      btn.setAttribute('data-letter', cat.letter || cat.name.charAt(0).toUpperCase());
      btn.innerHTML =
        '<span class="imp-cat-card-emoji">' + cat.emoji + '</span>' +
        '<span class="imp-cat-card-name">' + escapeHTML(cat.name) + '</span>';

      btn.addEventListener('click', () => {
        const list = state.imposterSettings.selectedCategories;
        const idx = list.indexOf(cat.id);
        if (idx >= 0) {
          list.splice(idx, 1);
        } else {
          list.push(cat.id);
        }
        refreshCategorySelectionUI();
        updateImposterTiles();
      });

      if (cat.group === 'family') {
        famGrid.appendChild(btn);
      } else {
        stdGrid.appendChild(btn);
      }
    });
  }

  function refreshCategorySelectionUI() {
    const selected = new Set(state.imposterSettings.selectedCategories);
    $$('.imp-cat-card').forEach((card) => {
      card.classList.toggle('selected', selected.has(card.getAttribute('data-cat-id')));
    });

    const count = selected.size;
    const hasCustom = Boolean(state.imposterSettings.customTopic || state.imposterSettings.customWords);
    const sub = $('#impCatSubtitle');
    const clearBtn = $('#impCatClearBtn');
    if (count === 0 && !hasCustom) {
      sub.textContent = 'None selected · any of the 22 standard categories (except Family) can come up';
      clearBtn.classList.add('hidden');
    } else if (hasCustom && count === 0) {
      sub.textContent = 'Custom topic/words active';
      clearBtn.classList.remove('hidden');
    } else {
      sub.textContent = count + ' categor' + (count === 1 ? 'y' : 'ies') + ' selected' + (hasCustom ? ' + Custom' : '');
      clearBtn.classList.remove('hidden');
    }
  }

  function updateImposterTiles() {
    const cfg = state.imposterSettings;

    // Tile 1: Imposters
    if (cfg.imposterMode === 'fixed') {
      $('#impTileCount').textContent = String(cfg.imposterCount);
    } else if (cfg.imposterMode === 'random') {
      $('#impTileCount').textContent = 'Rnd';
    } else if (cfg.imposterMode === 'chaos') {
      $('#impTileCount').textContent = 'Chaos';
    } else {
      $('#impTileCount').textContent = cfg.imposterMin + '–' + cfg.imposterMax;
    }

    // Tile 2: Categories
    if (cfg.customTopic || cfg.customWords) {
      $('#impTileCategories').textContent = 'Custom';
    } else if (cfg.selectedCategories.length === 0) {
      $('#impTileCategories').textContent = 'All';
    } else {
      $('#impTileCategories').textContent = String(cfg.selectedCategories.length);
    }

    // Tile 3: Active Rules Count
    const rulesOn = [
      cfg.showCategory,
      cfg.showHint,
      cfg.impostersKnowEachOther,
      cfg.imposterNeverGoesFirst,
      cfg.lastChanceGuess,
    ].filter(Boolean).length;
    $('#impTileRules').textContent = String(rulesOn);
  }

  let wwRoundHintTimer = null;

  function getDefaultWedgeWarsRoundTypeIds() {
    return (typeof ROUND_TYPES !== 'undefined' && Array.isArray(ROUND_TYPES))
      ? ROUND_TYPES.map((r) => r.id)
      : ['standard', 'freeText', 'blitz', 'closeCall', 'grabBag', 'switchagories', 'steal'];
  }

  function updateWedgeWarsCustomizeBadge() {
    const badge = $('#wwCustomizeBadge');
    if (!badge) return;
    const totalTypes = getDefaultWedgeWarsRoundTypeIds().length;
    const enabledCount = state.settings.enabledRoundTypes.length;
    const roundPart = enabledCount >= totalTypes
      ? 'All ' + totalTypes + ' rounds'
      : enabledCount + '/' + totalTypes + ' rounds';
    const topic = (state.settings.customTopic || '').trim();
    if (topic) {
      const shortTopic = topic.length > 18 ? topic.slice(0, 17) + '…' : topic;
      badge.textContent = '✨ ' + shortTopic + ' · ' + roundPart + ' · ' + (state.settings.finalWager ? 'Wager ON' : 'Wager OFF');
    } else {
      badge.textContent = roundPart + ' · ' + (state.settings.finalWager ? 'Final Wager ON' : 'Final Wager OFF');
    }
  }

  function syncWedgeWarsRoundChips() {
    const enabledSet = new Set(state.settings.enabledRoundTypes);
    $$('#wwRoundTypeGrid .ww-round-chip').forEach((chip) => {
      const id = chip.getAttribute('data-round-type');
      const isSelected = enabledSet.has(id);
      chip.classList.toggle('selected', isSelected);
      chip.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
    });
  }

  function clearWedgeWarsRoundHint() {
    clearTimeout(wwRoundHintTimer);
    wwRoundHintTimer = null;
    const hint = $('#wwRoundTypeHint');
    if (hint) hint.textContent = '';
  }

  function closeWedgeWarsCustomizeModal() {
    const modal = $('#wwCustomizeModal');
    const topicInput = $('#wwCustomTopicInput');
    if (topicInput) {
      const cleaned = (topicInput.value || '').trim().slice(0, 80);
      state.settings.customTopic = cleaned;
      topicInput.value = cleaned;
      if (document.activeElement === topicInput) {
        topicInput.blur();
      }
    }
    if (modal) {
      modal.classList.add('hidden');
    }
    clearWedgeWarsRoundHint();
    updateWedgeWarsCustomizeBadge();
    updateEstimatedDuration();
  }

  function initWedgeWarsCustomizeModal() {
    const openBtn = $('#wwCustomizeBtn');
    const modal = $('#wwCustomizeModal');
    const doneBtn = $('#wwCustomizeDoneBtn');
    const resetBtn = $('#wwCustomizeResetBtn');
    const topicInput = $('#wwCustomTopicInput');
    const roundGrid = $('#wwRoundTypeGrid');
    const roundHint = $('#wwRoundTypeHint');
    const finalWagerToggle = $('#wwFinalWagerToggle');

    if (roundGrid) {
      const roundDefs = (typeof ROUND_TYPES !== 'undefined' && Array.isArray(ROUND_TYPES))
        ? ROUND_TYPES
        : getDefaultWedgeWarsRoundTypeIds().map((id) => ({ id: id, name: id }));

      roundGrid.innerHTML = '';
      roundDefs.forEach((rt) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'ww-round-chip';
        chip.setAttribute('data-round-type', rt.id);
        const icon = ROUND_TYPE_ICONS[rt.id] || '📝';
        chip.innerHTML =
          '<span class="ww-round-chip-icon">' + escapeHTML(icon) + '</span>' +
          '<span class="ww-round-chip-name">' + escapeHTML(rt.name) + '</span>';

        chip.addEventListener('click', () => {
          const list = state.settings.enabledRoundTypes;
          const idx = list.indexOf(rt.id);
          if (idx >= 0) {
            if (list.length <= 1) {
              if (roundHint) {
                roundHint.textContent = 'Keep at least 1 round type enabled';
                clearTimeout(wwRoundHintTimer);
                wwRoundHintTimer = setTimeout(() => {
                  if (roundHint) roundHint.textContent = '';
                }, 2500);
              }
              return;
            }
            list.splice(idx, 1);
          } else {
            list.push(rt.id);
          }
          clearWedgeWarsRoundHint();
          syncWedgeWarsRoundChips();
          updateWedgeWarsCustomizeBadge();
        });

        roundGrid.appendChild(chip);
      });
      syncWedgeWarsRoundChips();
    }

    if (openBtn && modal) {
      openBtn.addEventListener('click', () => {
        if (topicInput) topicInput.value = state.settings.customTopic || '';
        if (finalWagerToggle) finalWagerToggle.checked = Boolean(state.settings.finalWager);
        syncWedgeWarsRoundChips();
        clearWedgeWarsRoundHint();
        modal.classList.remove('hidden');
      });
    }

    if (doneBtn) {
      doneBtn.addEventListener('click', () => closeWedgeWarsCustomizeModal());
    }

    if (modal) {
      modal.addEventListener('click', (e) => {
        if (e.target.id === 'wwCustomizeModal') {
          closeWedgeWarsCustomizeModal();
        }
      });
    }

    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        state.settings.customTopic = '';
        state.settings.enabledRoundTypes = getDefaultWedgeWarsRoundTypeIds();
        state.settings.finalWager = true;
        if (topicInput) topicInput.value = '';
        if (finalWagerToggle) finalWagerToggle.checked = true;
        clearWedgeWarsRoundHint();
        syncWedgeWarsRoundChips();
        updateWedgeWarsCustomizeBadge();
        updateEstimatedDuration();
      });
    }

    if (topicInput) {
      topicInput.addEventListener('input', () => {
        state.settings.customTopic = (topicInput.value || '').trim().slice(0, 80);
        updateWedgeWarsCustomizeBadge();
      });
    }

    if (finalWagerToggle) {
      finalWagerToggle.checked = Boolean(state.settings.finalWager);
      finalWagerToggle.addEventListener('change', (e) => {
        state.settings.finalWager = Boolean(e.target.checked);
        updateWedgeWarsCustomizeBadge();
        updateEstimatedDuration();
      });
    }

    updateWedgeWarsCustomizeBadge();
  }

  /**
   * Estimate game duration based on settings.
   */
  function updateEstimatedDuration() {
    const el = document.getElementById('durationText');
    if (!el) return;
    if (state.selectedGame === 'imposter') {
      const words = state.imposterSettings.wordsPerGame || 5;
      const clueRounds = state.imposterSettings.clueRoundsPerWord || 2;
      const minsPerWord = 1.5 + clueRounds * 1.0;
      const total = Math.round(words * minsPerWord);
      el.textContent = 'Est. ~' + Math.max(4, total - 3) + '–' + (total + 3) + ' min';
      return;
    }
    const rounds = state.settings.rounds || 5;
    const avgMinPerRound = 2.5;
    const overhead = 1.5;
    const finalWagerMin = state.settings.finalWager ? 2 : 0;
    const totalMin = Math.round(rounds * avgMinPerRound + overhead + finalWagerMin);
    const low = Math.max(totalMin - 2, rounds);
    const high = totalMin + 3;
    el.textContent = 'Est. ~' + low + '–' + high + ' min';
  }

  function startGame() {
    if (state.selectedGame === 'imposter') {
      if (state.players.length < 3) return;
      const cfg = state.imposterSettings;
      if (socket) {
        socket.emit(EVENTS.HOST_START_GAME, {
          gameType: 'imposter',
          wordsPerGame: cfg.wordsPerGame,
          clueRoundsPerWord: cfg.clueRoundsPerWord,
          imposterMode: cfg.imposterMode,
          imposterCount: cfg.imposterCount,
          imposterMin: cfg.imposterMin,
          imposterMax: cfg.imposterMax,
          selectedCategories: cfg.selectedCategories,
          customTopic: cfg.customTopic,
          customWords: cfg.customWords,
          showCategory: cfg.showCategory,
          showHint: cfg.showHint,
          impostersKnowEachOther: cfg.impostersKnowEachOther,
          imposterNeverGoesFirst: cfg.imposterNeverGoesFirst,
          lastChanceGuess: cfg.lastChanceGuess,
          discussionSeconds: cfg.discussionSeconds,
          useAI: Boolean(cfg.customTopic),
        });
      }
      return;
    }

    const minPlayers = state.settings.testMode ? 1 : 2;
    if (state.players.length < minPlayers) return;
    if (socket) {
      socket.emit(EVENTS.HOST_START_GAME, {
        gameType: 'wedgeWars',
        rounds: state.settings.rounds,
        difficulty: state.settings.difficulty,
        testMode: state.settings.testMode,
        totalRounds: state.settings.rounds,
        customTopic: state.settings.customTopic,
        enabledRoundTypes: state.settings.enabledRoundTypes.slice(),
        finalWager: Boolean(state.settings.finalWager),
        allowOfflineFallback: true,
      });
    }
  }

  // ════════════════════════════════════════════════════════════
  // SERVER INFO / QR CODE
  // ════════════════════════════════════════════════════════════

  function fetchServerInfo() {
    fetch('/api/server-info')
      .then((res) => res.json())
      .then((data) => {
        if (data.qrDataUrl) {
          $('#qrCode').src = data.qrDataUrl;
          const largeQr = $('#qrCodeLarge');
          if (largeQr) largeQr.src = data.qrDataUrl;
        }
        if (data.playerUrl) {
          $('#joinUrl').textContent = data.playerUrl;
          const largeUrl = $('#joinUrlLarge');
          if (largeUrl) largeUrl.textContent = data.playerUrl;
        }
      })
      .catch((err) => {
        console.warn('[Host] Could not fetch server info:', err);
        $('#joinUrl').textContent = 'Server info unavailable';
      });
  }

  // ════════════════════════════════════════════════════════════
  // INIT
  // ════════════════════════════════════════════════════════════

  function init() {
    Confetti.init();
    connectSocket();
    initLobbyControls();
    fetchServerInfo();
    showScreen('lobby');

    // Resume AudioContext on first user interaction
    document.addEventListener(
      'click',
      () => {
        AudioManager._init();
      },
      { once: true }
    );
  }

  // Wait for DOM
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
