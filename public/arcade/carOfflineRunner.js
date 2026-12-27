/* ============================================================
   GameArcade — Offline Car Mode Runner & Passenger MC UI (T4)
   Executes isomorphic reducers locally with zero WebSockets,
   drives CarAudioEngine radio cadence, and syncs completed
   games idempotently via clientGameUuid when back online.
   ============================================================ */
(function () {
  'use strict';

  const cfg = window.ArcadeConfig;
  const audio = window.CarAudioEngine.createCarAudioEngine();
  const $ = (id) => document.getElementById(id);

  const SYNC_QUEUE_KEY = 'arcade_offline_sync_queue';

  const appState = {
    gameId: 'trivia_car',
    reducer: null,
    gameState: null,
    activeSeatIndex: 0,
    theme: 'analog',
    lite: false,
    syncAuthState: 'unknown', // 'unknown' | 'authenticated' | 'unauthenticated'
    packs: {
      trivia_car: null,
      would_you_rather: null,
    },
  };

  function applyCarTheme(nextTheme, nextLite) {
    appState.theme = nextTheme === 'pixel' ? 'pixel' : 'analog';
    appState.lite = Boolean(nextLite);
    if (document.documentElement && typeof document.documentElement.setAttribute === 'function') {
      document.documentElement.setAttribute('data-theme', appState.theme);
      document.documentElement.setAttribute('data-lite', String(appState.lite));
    }
    const themeKey = (cfg.DJ_PREF_KEYS && cfg.DJ_PREF_KEYS.theme) || 'dj_theme';
    const liteKey = (cfg.DJ_PREF_KEYS && cfg.DJ_PREF_KEYS.lite) || 'dj_lite';
    if (typeof cfg.writeLocalPref === 'function') {
      cfg.writeLocalPref(window, themeKey, appState.theme);
      cfg.writeLocalPref(window, liteKey, String(appState.lite));
    }
    const tBtn = $('carThemeToggleBtn');
    if (tBtn) {
      tBtn.textContent = appState.theme === 'pixel' ? 'STYLE B' : 'STYLE A';
      if (tBtn.classList) tBtn.classList.toggle('active', appState.theme === 'pixel');
      if (typeof tBtn.setAttribute === 'function') tBtn.setAttribute('aria-pressed', String(appState.theme === 'pixel'));
    }
    const lBtn = $('carLiteToggleBtn');
    if (lBtn) {
      lBtn.textContent = appState.lite ? 'LITE ON' : 'LITE';
      if (lBtn.classList) lBtn.classList.toggle('active', appState.lite);
      if (typeof lBtn.setAttribute === 'function') lBtn.setAttribute('aria-pressed', String(appState.lite));
    }
  }

  function initCarTheme() {
    const themeKey = (cfg.DJ_PREF_KEYS && cfg.DJ_PREF_KEYS.theme) || 'dj_theme';
    const liteKey = (cfg.DJ_PREF_KEYS && cfg.DJ_PREF_KEYS.lite) || 'dj_lite';
    const savedTheme = typeof cfg.readLocalPref === 'function' ? cfg.readLocalPref(window, themeKey, 'analog') : 'analog';
    const savedLite = typeof cfg.readLocalPref === 'function' ? cfg.readLocalPref(window, liteKey, 'false') : 'false';
    applyCarTheme(savedTheme, savedLite === 'true');
  }

  function resetWakeLockBadge() {
    const pill = $('carWakePill');
    if (pill) {
      pill.textContent = 'WakeLock: Off';
      pill.className = 'status-pill status-connecting';
    }
  }

  function showToast(msg, ok = false) {
    cfg.showToastBanner($('carToast'), msg, { isOk: ok, durationMs: 4200 });
  }

  function showScreen(name) {
    $('carSetupScreen').classList.toggle('hidden', name !== 'setup');
    $('carPlayScreen').classList.toggle('hidden', name !== 'play');
    $('carDoneScreen').classList.toggle('hidden', name !== 'done');
  }

  function populateSetupSelects() {
    $('carTierSelect').innerHTML = Object.values(cfg.KNOWLEDGE_TIERS)
      .map((t) => `<option value="${t.id}">${cfg.escapeHtml(t.label)}</option>`)
      .join('');
    $('carTierSelect').value = 'family_5_12';

    $('carModifierSelect').innerHTML = Object.values(cfg.CONTENT_MODIFIERS)
      .map((m) => `<option value="${m.id}">${cfg.escapeHtml(m.label)}</option>`)
      .join('');

    const syncSpicy = () => {
      const allowed = cfg.canEnableSpicy($('carTierSelect').value, []);
      const opt = $('carModifierSelect').querySelector('option[value="spicy_18"]');
      if (opt) opt.disabled = !allowed;
      if (!allowed && $('carModifierSelect').value === 'spicy_18') {
        $('carModifierSelect').value = 'classic';
      }
    };
    $('carTierSelect').addEventListener('change', syncSpicy);
    syncSpicy();
  }

  async function registerServiceWorker() {
    const pill = $('carPwaPill');
    if (!('serviceWorker' in navigator)) {
      pill.textContent = 'Offline SW Unavailable';
      pill.className = 'status-pill status-offline';
      return;
    }
    try {
      await navigator.serviceWorker.register('/sw.js');
      pill.textContent = 'Offline Ready (PWA)';
      pill.className = 'status-pill status-online';
    } catch (err) {
      console.warn('[CarMode] Service Worker registration failed:', err && err.message ? err.message : err);
      pill.textContent = 'Online Only';
      pill.className = 'status-pill status-connecting';
    }
  }

  const TIER_FALLBACK_ORDER = Object.freeze({
    family_k5: ['family_k5', 'family_5_12'],
    family_5_12: ['family_5_12', 'family_k5'],
    adult_standard: ['adult_standard', 'family_5_12', 'adult_hard', 'family_k5'],
    adult_hard: ['adult_hard', 'adult_standard', 'family_5_12', 'family_k5'],
  });

  // L12: Preserve age-band safety when a tier has zero exact matches (youth tiers never fall back to adult-only items).
  function selectTierSafePool(items, { tier, modifier, requireSpicyMatch = false }) {
    const safeItems = (Array.isArray(items) ? items : []).filter((item) => {
      const isSpicy = Array.isArray(item && item.modifiers) && item.modifiers.includes('spicy_18');
      if (isSpicy && modifier !== 'spicy_18') return false;
      return true;
    });
    if (requireSpicyMatch && modifier === 'spicy_18') {
      const spicyOnly = safeItems.filter((item) => Array.isArray(item.modifiers) && item.modifiers.includes('spicy_18'));
      if (spicyOnly.length > 0) return spicyOnly;
    }
    const order = TIER_FALLBACK_ORDER[tier] || TIER_FALLBACK_ORDER.family_5_12;
    for (let i = 0; i < order.length; i += 1) {
      const candidateTier = order[i];
      const matches = safeItems.filter((item) => Array.isArray(item && item.tiers) && item.tiers.includes(candidateTier));
      if (matches.length > 0) return matches;
    }
    const isYouthTier = tier === 'family_k5' || tier === 'family_5_12';
    if (isYouthTier) {
      return safeItems.filter((item) => !Array.isArray(item && item.tiers) || item.tiers.length === 0);
    }
    return safeItems;
  }

  const CAR_GAMES = {
    trivia_car: {
      packUrl: '/api/packs/triviaPack.json',
      getReducer: () => window.ArcadeGames.trivia_car,
      buildInitialState({ pack, seats, tier, modifier, totalRounds }) {
        const pool = selectTierSafePool(pack && pack.questions, { tier, modifier });
        const chosen = cfg.shuffleArray(pool);
        return window.ArcadeGames.trivia_car.createInitialState({ seats, questions: chosen, tier, modifier, totalRounds });
      },
      renderGame({ pub, mc, stack }) {
        $('carCategoryBadge').textContent = pub.category || 'Road Trip Trivia';
        $('carPromptHeading').textContent = pub.question || '';
        const hints = Array.isArray(pub.revealedHints) && pub.revealedHints.length > 0
          ? pub.revealedHints
          : (pub.hintText ? [{ step: pub.hintLevel, text: pub.hintText }] : []);
        $('carHintBox').classList.toggle('hidden', hints.length === 0);
        if (hints.length > 0) {
          $('carHintBox').innerHTML = hints.map((h) => `<div>💡 Hint ${h.step}: ${cfg.escapeHtml(h.text)}</div>`).join('');
        }

        const letters = ['A', 'B', 'C', 'D'];
        const seats = appState.gameState.seats || [];
        const activeSeat = seats[appState.activeSeatIndex % Math.max(1, seats.length)];
        const turnBadge = $('carTurnBadge');
        if (turnBadge && activeSeat) {
          turnBadge.textContent = `Up: ${activeSeat.emoji} ${activeSeat.name}`;
          turnBadge.classList.remove('hidden');
        }
        const isReveal = pub.phase === 'REVEAL';
        (pub.options || []).forEach((opt, idx) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          let stateCls = idx % 2 === 0 ? 'choice-tile-a' : 'choice-tile-b';
          if (isReveal) {
            if (idx === pub.correctIndex) stateCls += ' choice-tile-correct';
            else if (idx === pub.lastPickedIndex && idx !== pub.correctIndex) stateCls += ' choice-tile-wrong';
          }
          btn.className = `choice-tile ${stateCls}`;
          btn.disabled = pub.phase !== 'QUESTION';
          btn.innerHTML = `<span class="choice-letter">${letters[idx] || (idx + 1)}</span><span class="choice-copy">${cfg.escapeHtml(opt)}</span>`;
          btn.addEventListener('click', () => {
            appState.gameState = appState.reducer.applyAction(appState.gameState, {
              type: 'ANSWER_OPTION',
              optionIndex: idx,
              seatId: activeSeat.seatId,
            });
            renderPlayScreen();
            speakCurrentState();
          });
          stack.appendChild(btn);
        });

        $('carRevealBox').classList.toggle('hidden', !isReveal);
        if (isReveal) {
          $('carRevealTitle').textContent = pub.lastCorrect
            ? '✅ Correct! (+100 pts)'
            : (pub.lastPickedIndex != null ? '❌ Not quite!' : '⏱ Answer Revealed');
          $('carRevealSub').textContent = `Correct Answer: ${pub.correctAnswer}`;
        }

        const hintBtn = $('carHintBtn');
        const showHintBtn = pub.phase === 'QUESTION';
        hintBtn.classList.toggle('hidden', !showHintBtn);
        hintBtn.disabled = !mc.canHint;
        hintBtn.textContent = mc.canHint ? `💡 Hint (${2 - (pub.hintLevel || 0)} left)` : '💡 All Hints Used';
        $('carRevealBtn').classList.toggle('hidden', !mc.canReveal);
        $('carNextBtn').classList.toggle('hidden', !mc.canAdvance);
        $('carNextBtn').textContent = `${mc.nextLabel} →`;
      },
    },
    would_you_rather: {
      packUrl: '/api/packs/wouldYouRatherPack.json',
      getReducer: () => window.ArcadeGames.would_you_rather,
      buildInitialState({ pack, seats, tier, modifier, totalRounds }) {
        const pool = selectTierSafePool(pack && pack.prompts, { tier, modifier, requireSpicyMatch: true });
        const chosen = cfg.shuffleArray(pool);
        return window.ArcadeGames.would_you_rather.createInitialState({
          seats,
          prompts: chosen,
          mode: 'split_vote',
          topology: 'car_mode',
          tier,
          modifier,
          totalRounds,
        });
      },
      renderGame({ pub, mc, stack }) {
        $('carCategoryBadge').textContent = (pub.prompt && pub.prompt.category) || 'Car Dilemma';
        $('carPromptHeading').textContent = 'Split Decision…';
        $('carHintBox').classList.add('hidden');
        const seats = (appState.gameState && appState.gameState.seats) || [];
        const seat = seats[appState.activeSeatIndex % Math.max(1, seats.length)];
        const turnBadge = $('carTurnBadge');
        if (turnBadge && seat) {
          turnBadge.textContent = `Speaker: ${seat.emoji} ${seat.name}`;
          turnBadge.classList.remove('hidden');
        }
        if (!pub.prompt || !seat) return;
        ['A', 'B'].forEach((letter) => {
          const text = letter === 'A' ? pub.prompt.optionA : pub.prompt.optionB;
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `choice-tile ${letter === 'A' ? 'choice-tile-a' : 'choice-tile-b'}`;
          btn.disabled = pub.phase !== 'PROMPT_VOTE';
          btn.innerHTML = `<span class="choice-letter">${letter}</span><span class="choice-copy">${cfg.escapeHtml(text)}</span>`;
          btn.addEventListener('click', () => {
            appState.gameState = appState.reducer.applyAction(appState.gameState, {
              type: 'VOTE',
              seatId: seat.seatId,
              choice: letter,
            });
            appState.gameState = appState.reducer.applyAction(appState.gameState, { type: 'REVEAL_NOW' });
            renderPlayScreen();
            speakCurrentState();
          });
          stack.appendChild(btn);
        });

        const isReveal = pub.phase === 'REVEAL_DEBATE' && pub.reveal;
        $('carRevealBox').classList.toggle('hidden', !isReveal);
        if (isReveal) {
          $('carRevealTitle').textContent = pub.reveal.headline;
          $('carRevealSub').textContent = pub.reveal.debatePrompt;
        }
        $('carHintBtn').classList.add('hidden');
        $('carRevealBtn').classList.toggle('hidden', pub.phase !== 'PROMPT_VOTE');
        $('carNextBtn').classList.toggle('hidden', pub.phase !== 'REVEAL_DEBATE');
        $('carNextBtn').textContent = `${mc.nextLabel} →`;
      },
    },
  };

  function getCarGamePlugin(gameId) {
    return Object.prototype.hasOwnProperty.call(CAR_GAMES, gameId) ? CAR_GAMES[gameId] : CAR_GAMES.trivia_car;
  }

  async function loadPack(gameId) {
    if (appState.packs[gameId]) return appState.packs[gameId];
    const url = getCarGamePlugin(gameId).packUrl;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Could not load cached pack (${url})`);
    const data = await res.json();
    appState.packs[gameId] = data;
    return data;
  }

  function makeUuid() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    return `car-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
  }

  let syncInFlight = null;
  let syncRequestedAgain = false;

  function readSyncQueue() {
    try {
      const parsed = JSON.parse(localStorage.getItem(SYNC_QUEUE_KEY) || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch (err) {
      console.warn('[CarMode] Failed to parse offline sync queue:', err && err.message ? err.message : err);
      return [];
    }
  }

  function writeSyncQueue(items) {
    try {
      localStorage.setItem(SYNC_QUEUE_KEY, JSON.stringify(items));
    } catch (err) {
      console.warn('[CarMode] Failed to persist offline sync queue:', err && err.message ? err.message : err);
    }
  }

  async function refreshCarAuthState() {
    try {
      const res = await fetch('/api/auth/me', { credentials: 'same-origin' });
      if (!res || !res.ok || typeof res.json !== 'function') return;
      const data = await res.json();
      if (data && typeof data.authenticated === 'boolean') {
        appState.syncAuthState = data.authenticated ? 'authenticated' : 'unauthenticated';
      }
    } catch (err) {
      console.warn('[CarMode] Auth check before sync failed:', err && err.message ? err.message : err);
    }
  }

  async function runFlushSyncQueuePass() {
    const batch = readSyncQueue();
    if (batch.length === 0) return { synced: 0, remaining: 0, stoppedEarly: false };

    if (appState.syncAuthState === 'unauthenticated') {
      return { synced: 0, remaining: batch.length, stoppedEarly: true };
    }

    const processedUuids = new Set();
    let droppedMissingUuidCount = 0;
    let synced = 0;
    let stoppedEarly = false;

    for (let i = 0; i < batch.length; i += 1) {
      const entry = batch[i];
      try {
        const res = await fetch('/api/arcade/sync-stats', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify(entry),
        });
        if (res.ok) {
          synced += 1;
          if (entry && entry.clientGameUuid) processedUuids.add(entry.clientGameUuid);
          else droppedMissingUuidCount += 1;
        } else if (res.status === 400) {
          console.warn('[CarMode] Dropped invalid offline sync record (HTTP 400):', entry && entry.clientGameUuid);
          if (entry && entry.clientGameUuid) processedUuids.add(entry.clientGameUuid);
          else droppedMissingUuidCount += 1;
        } else {
          console.warn(`[CarMode] Deferring offline sync queue (HTTP ${res.status})`);
          stoppedEarly = true;
          break;
        }
      } catch (err) {
        console.warn('[CarMode] Offline sync deferred (network error):', err && err.message ? err.message : err);
        stoppedEarly = true;
        break;
      }
    }

    // L5: Re-read localStorage before writing back so games queued while fetch was in flight are never overwritten.
    const latest = readSyncQueue();
    let missingSkipped = 0;
    const remaining = latest.filter((item) => {
      if (item && item.clientGameUuid) {
        return !processedUuids.has(item.clientGameUuid);
      }
      if (missingSkipped < droppedMissingUuidCount) {
        missingSkipped += 1;
        return false;
      }
      return true;
    });
    writeSyncQueue(remaining);
    return { synced, remaining: remaining.length, stoppedEarly };
  }

  async function flushSyncQueue() {
    if (syncInFlight) {
      syncRequestedAgain = true;
      return syncInFlight;
    }
    syncInFlight = (async () => {
      let totalSynced = 0;
      let lastRemaining = 0;
      try {
        do {
          syncRequestedAgain = false;
          const res = await runFlushSyncQueuePass();
          totalSynced += res.synced;
          lastRemaining = res.remaining;
          if (res.stoppedEarly) break;
        } while (syncRequestedAgain && lastRemaining > 0);
        return { synced: totalSynced, remaining: lastRemaining };
      } finally {
        syncInFlight = null;
      }
    })();
    return syncInFlight;
  }

  async function queueFinishedGame(pub) {
    const record = {
      clientGameUuid: makeUuid(),
      gameId: appState.gameId,
      summary: {
        totalRounds: pub.totalRounds,
        leaderboard: pub.leaderboard,
        completedAt: new Date().toISOString(),
      },
    };
    const existing = readSyncQueue();
    existing.push(record);
    writeSyncQueue(existing);

    const status = await flushSyncQueue();
    $('carSyncStatus').textContent = status.synced > 0
      ? 'Stats synced to your Host account.'
      : 'Saved locally — will sync automatically when online & signed in.';
  }

  function speakCurrentState() {
    if (!appState.reducer || !appState.gameState) return;
    const cue = appState.reducer.getAudioCue(appState.gameState);
    if (cue) audio.playRadioCue(cue);
  }

  function renderPlayScreen() {
    const pub = appState.reducer.projectPublic(appState.gameState);
    const mc = appState.reducer.projectMc(appState.gameState);

    if (pub.phase === 'GAME_OVER') {
      audio.releaseWakeLock();
      resetWakeLockBadge();
      showScreen('done');
      $('carFinalBoard').innerHTML = typeof cfg.renderLeaderboardHtml === 'function'
        ? cfg.renderLeaderboardHtml(pub.leaderboard, cfg.escapeHtml)
        : (pub.leaderboard || []).map((row, idx) => (
          `<div class="leader-row"><span><strong>#${idx + 1}</strong> ${cfg.escapeHtml(row.emoji)} ${cfg.escapeHtml(row.name)}</span> <strong>${row.score} pts</strong></div>`
        )).join('');
      queueFinishedGame(pub);
      return;
    }

    showScreen('play');
    $('carRoundBadge').textContent = `Round ${pub.roundNumber} / ${pub.totalRounds}`;
    const seats = (appState.gameState && appState.gameState.seats) || [];
    const activeSeat = seats.length > 0
      ? seats[appState.activeSeatIndex % seats.length]
      : null;
    $('carScoresInline').innerHTML = (pub.leaderboard || []).map((row) => {
      const isUp = activeSeat && row.seatId === activeSeat.seatId;
      return `<span class="meta-pill${isUp ? ' meta-pill-active' : ''}">${isUp ? '▶ ' : ''}${cfg.escapeHtml(row.emoji)} ${cfg.escapeHtml(row.name)}: ${row.score}</span>`;
    }).join('');

    const stack = $('carOptionsStack');
    stack.innerHTML = '';

    getCarGamePlugin(appState.gameId).renderGame({ pub, mc, stack });
  }

  async function startCarGame(ev) {
    ev.preventDefault();
    const gameId = $('carGameSelect').value;
    const tier = $('carTierSelect').value;
    const modifier = cfg.sanitizeModifier($('carModifierSelect').value, tier, []);
    const totalRounds = Number($('carRoundsSelect').value) || 8;
    const names = $('carPlayersInput').value
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 8);
    const seats = (names.length > 0 ? names : ['Car Crew']).map((name, idx) => ({
      seatId: `car_${idx + 1}`,
      name,
      emoji: cfg.AVATAR_CHOICES[idx % cfg.AVATAR_CHOICES.length],
      tier,
    }));

    try {
      const plugin = getCarGamePlugin(gameId);
      const [pack] = await Promise.all([loadPack(gameId), refreshCarAuthState()]);
      appState.gameId = gameId;
      appState.activeSeatIndex = 0;
      appState.reducer = plugin.getReducer();
      appState.gameState = plugin.buildInitialState({ pack, seats, tier, modifier, totalRounds });

      const wake = await audio.requestWakeLock();
      $('carWakePill').textContent = wake.active ? 'WakeLock: Active' : 'WakeLock: Standard';
      $('carWakePill').className = `status-pill ${wake.active ? 'status-online' : 'status-connecting'}`;

      renderPlayScreen();
      speakCurrentState();
    } catch (err) {
      showToast(err.message || 'Unable to launch Car Mode.');
    }
  }

  function wireControls() {
    $('carSetupForm').addEventListener('submit', startCarGame);
    $('carReplayVoiceBtn').addEventListener('click', speakCurrentState);
    $('carMuteBtn').addEventListener('click', () => {
      const next = !audio.isMuted();
      audio.setMuted(next);
      $('carMuteBtn').textContent = next ? '🔇 Voice Muted' : '🔊 Voice On';
    });

    $('carHintBtn').addEventListener('click', () => {
      if (!appState.reducer || !appState.gameState) return;
      appState.gameState = appState.reducer.applyAction(appState.gameState, { type: 'SHOW_HINT' });
      renderPlayScreen();
      const pub = appState.reducer.projectPublic(appState.gameState);
      if (pub.hintText) {
        audio.playRadioCue({ stinger: 'hint', segments: [{ text: `Hint ${pub.hintLevel}: ${pub.hintText}`, pauseAfterMs: 0 }] });
      }
    });

    $('carRevealBtn').addEventListener('click', () => {
      if (!appState.reducer || !appState.gameState) return;
      appState.gameState = appState.reducer.applyAction(appState.gameState, { type: 'REVEAL_NOW' });
      renderPlayScreen();
      speakCurrentState();
    });

    $('carNextBtn').addEventListener('click', () => {
      if (!appState.reducer || !appState.gameState) return;
      appState.activeSeatIndex += 1;
      appState.gameState = appState.reducer.applyAction(appState.gameState, { type: 'NEXT_ROUND' });
      renderPlayScreen();
      speakCurrentState();
    });

    $('carEndBtn').addEventListener('click', () => {
      audio.cancel();
      audio.releaseWakeLock();
      resetWakeLockBadge();
      if (!appState.reducer || !appState.gameState) return;
      appState.gameState = appState.reducer.applyAction(appState.gameState, { type: 'END_GAME' });
      renderPlayScreen();
    });

    $('carPlayAgainBtn').addEventListener('click', () => {
      audio.cancel();
      audio.releaseWakeLock();
      resetWakeLockBadge();
      showScreen('setup');
    });

    if ($('carThemeToggleBtn')) {
      $('carThemeToggleBtn').addEventListener('click', () => {
        applyCarTheme(appState.theme === 'pixel' ? 'analog' : 'pixel', appState.lite);
      });
    }
    if ($('carLiteToggleBtn')) {
      $('carLiteToggleBtn').addEventListener('click', () => {
        applyCarTheme(appState.theme, !appState.lite);
      });
    }

    window.addEventListener('online', () => { flushSyncQueue(); });
  }

  initCarTheme();
  populateSetupSelects();
  wireControls();
  registerServiceWorker();
  flushSyncQueue();
})();
