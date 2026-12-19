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
    packs: {
      trivia_car: null,
      would_you_rather: null,
    },
  };

  function showToast(msg, ok = false) {
    const el = $('carToast');
    el.textContent = msg;
    el.classList.toggle('toast-ok', ok);
    el.classList.remove('hidden');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.add('hidden'), 4200);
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

  const CAR_GAMES = {
    trivia_car: {
      packUrl: '/api/packs/triviaPack.json',
      getReducer: () => window.ArcadeGames.trivia_car,
      buildInitialState({ pack, seats, tier, modifier, totalRounds }) {
        const pool = (pack.questions || []).filter((q) => {
          const isSpicy = Array.isArray(q.modifiers) && q.modifiers.includes('spicy_18');
          if (isSpicy && modifier !== 'spicy_18') return false;
          return Array.isArray(q.tiers) && q.tiers.includes(tier);
        });
        const safeFallback = (pack.questions || []).filter((q) => !(Array.isArray(q.modifiers) && q.modifiers.includes('spicy_18')));
        const chosen = cfg.shuffleArray(pool.length > 0 ? pool : safeFallback);
        return window.ArcadeGames.trivia_car.createInitialState({ seats, questions: chosen, tier, modifier, totalRounds });
      },
      renderGame({ pub, mc, stack }) {
        $('carCategoryBadge').textContent = pub.category || 'Road Trip Trivia';
        $('carPromptHeading').textContent = pub.question || '';
        $('carHintBox').classList.toggle('hidden', !pub.hintText);
        if (pub.hintText) $('carHintBox').textContent = `💡 Hint ${pub.hintLevel}: ${pub.hintText}`;

        const letters = ['A', 'B', 'C', 'D'];
        const activeSeat = appState.gameState.seats[appState.activeSeatIndex % appState.gameState.seats.length];
        (pub.options || []).forEach((opt, idx) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `choice-tile ${idx % 2 === 0 ? 'choice-tile-a' : 'choice-tile-b'}`;
          btn.disabled = pub.phase !== 'QUESTION';
          btn.innerHTML = `<span class="choice-letter">${letters[idx] || (idx + 1)}</span><span class="choice-copy">${cfg.escapeHtml(opt)}</span>`;
          btn.addEventListener('click', () => {
            appState.gameState = appState.reducer.applyAction(appState.gameState, {
              type: 'ANSWER_OPTION',
              optionIndex: idx,
              seatId: activeSeat.seatId,
            });
            appState.activeSeatIndex += 1;
            renderPlayScreen();
            speakCurrentState();
          });
          stack.appendChild(btn);
        });

        const isReveal = pub.phase === 'REVEAL';
        $('carRevealBox').classList.toggle('hidden', !isReveal);
        if (isReveal) {
          $('carRevealTitle').textContent = pub.lastCorrect ? '✅ Correct! (+100 pts)' : `Answer: ${pub.correctAnswer}`;
          $('carRevealSub').textContent = `Correct Answer: ${pub.correctAnswer}`;
        }

        $('carHintBtn').classList.toggle('hidden', !mc.canHint);
        $('carRevealBtn').classList.toggle('hidden', !mc.canReveal);
        $('carNextBtn').classList.toggle('hidden', !mc.canAdvance);
        $('carNextBtn').textContent = `${mc.nextLabel} →`;
      },
    },
    would_you_rather: {
      packUrl: '/api/packs/wouldYouRatherPack.json',
      getReducer: () => window.ArcadeGames.would_you_rather,
      buildInitialState({ pack, seats, tier, modifier, totalRounds }) {
        const pool = (pack.prompts || []).filter((p) => {
          const isSpicy = Array.isArray(p.modifiers) && p.modifiers.includes('spicy_18');
          if (isSpicy && modifier !== 'spicy_18') return false;
          if (modifier === 'spicy_18') return isSpicy;
          return Array.isArray(p.tiers) && p.tiers.includes(tier);
        });
        const chosen = cfg.shuffleArray(pool.length > 0 ? pool : (pack.prompts || []).filter((p) => !(Array.isArray(p.modifiers) && p.modifiers.includes('spicy_18'))));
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
        $('carPromptHeading').textContent = 'Would You Rather…';
        $('carHintBox').classList.add('hidden');

        const seat = appState.gameState.seats[0];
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

  async function flushSyncQueue() {
    let queue = [];
    try {
      queue = JSON.parse(localStorage.getItem(SYNC_QUEUE_KEY) || '[]');
    } catch (err) {
      console.warn('[CarMode] Failed to parse offline sync queue:', err && err.message ? err.message : err);
      queue = [];
    }
    if (!Array.isArray(queue) || queue.length === 0) return { synced: 0, remaining: 0 };

    const remaining = [];
    let synced = 0;
    for (let i = 0; i < queue.length; i += 1) {
      const entry = queue[i];
      try {
        const res = await fetch('/api/arcade/sync-stats', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify(entry),
        });
        if (res.ok) {
          synced += 1;
        } else if (res.status === 400) {
          console.warn('[CarMode] Dropped invalid offline sync record (HTTP 400):', entry && entry.clientGameUuid);
        } else {
          console.warn(`[CarMode] Deferring offline sync queue (HTTP ${res.status})`);
          remaining.push(...queue.slice(i));
          break;
        }
      } catch (err) {
        console.warn('[CarMode] Offline sync deferred (network error):', err && err.message ? err.message : err);
        remaining.push(...queue.slice(i));
        break;
      }
    }
    try {
      localStorage.setItem(SYNC_QUEUE_KEY, JSON.stringify(remaining));
    } catch (err) {
      console.warn('[CarMode] Failed to persist offline sync queue:', err && err.message ? err.message : err);
    }
    return { synced, remaining: remaining.length };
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
    try {
      const existing = JSON.parse(localStorage.getItem(SYNC_QUEUE_KEY) || '[]');
      existing.push(record);
      localStorage.setItem(SYNC_QUEUE_KEY, JSON.stringify(existing));
    } catch (err) {
      console.warn('[CarMode] Failed to queue completed game locally:', err && err.message ? err.message : err);
    }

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
      showScreen('done');
      $('carFinalBoard').innerHTML = (pub.leaderboard || []).map((row, idx) => (
        `<div class="leader-row"><span><strong>#${idx + 1}</strong> ${cfg.escapeHtml(row.emoji)} ${cfg.escapeHtml(row.name)}</span><strong>${row.score} pts</strong></div>`
      )).join('');
      queueFinishedGame(pub);
      return;
    }

    showScreen('play');
    $('carRoundBadge').textContent = `Round ${pub.roundNumber} / ${pub.totalRounds}`;
    $('carScoresInline').innerHTML = (pub.leaderboard || []).map((row) => (
      `<span class="meta-pill">${cfg.escapeHtml(row.emoji)} ${cfg.escapeHtml(row.name)}: ${row.score}</span>`
    )).join('');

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
      const pack = await loadPack(gameId);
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
      appState.gameState = appState.reducer.applyAction(appState.gameState, { type: 'SHOW_HINT' });
      renderPlayScreen();
      const pub = appState.reducer.projectPublic(appState.gameState);
      if (pub.hintText) {
        audio.playRadioCue({ stinger: 'hint', segments: [{ text: `Hint ${pub.hintLevel}: ${pub.hintText}`, pauseAfterMs: 0 }] });
      }
    });

    $('carRevealBtn').addEventListener('click', () => {
      appState.gameState = appState.reducer.applyAction(appState.gameState, { type: 'REVEAL_NOW' });
      renderPlayScreen();
      speakCurrentState();
    });

    $('carNextBtn').addEventListener('click', () => {
      appState.gameState = appState.reducer.applyAction(appState.gameState, { type: 'NEXT_ROUND' });
      renderPlayScreen();
      speakCurrentState();
    });

    $('carEndBtn').addEventListener('click', () => {
      audio.cancel();
      audio.releaseWakeLock();
      appState.gameState = appState.reducer.applyAction(appState.gameState, { type: 'END_GAME' });
      renderPlayScreen();
    });

    $('carPlayAgainBtn').addEventListener('click', () => {
      audio.cancel();
      audio.releaseWakeLock();
      showScreen('setup');
    });

    window.addEventListener('online', () => { flushSyncQueue(); });
  }

  populateSetupSelects();
  wireControls();
  registerServiceWorker();
  flushSyncQueue();
})();
