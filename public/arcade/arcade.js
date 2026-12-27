/* ============================================================
   GameArcade — Zero-Build Client Controller (/arcade & /join/:code)
   Connects to isolated /arcade Socket.IO namespace and renders
   publicBoardState, privatePlayerState ("LOOK UP!" lock), and
   mcControlState without inline scripts.
   ============================================================ */
(function () {
  'use strict';

  const cfg = window.ArcadeConfig;
  const renderer = window.WyrRenderer;
  const oocRenderer = window.OocRenderer;
  const audio = window.ArcadeAudio || null;
  const stageMod = window.ArcadeStage || null;
  const bbRenderer = window.BuzzerBlitzRenderer;
  const dsiRenderer = window.DontSayItRenderer || null;
  const {
    BRAND_LABELS,
    sanitizeRounds,
    KNOWLEDGE_TIERS,
    CONTENT_MODIFIERS,
    TOPOLOGIES,
    ARCADE_EVENTS,
    AVATAR_CHOICES,
    canEnableSpicy,
    escapeHtml,
  } = cfg;

  const $ = (id) => document.getElementById(id);
  let stageCtrl = null;

  const state = {
    socket: null,
    role: null, // 'host' | 'player'
    roomCode: null,
    seatId: null,
    reconnectToken: null,
    selectedAvatar: AVATAR_CHOICES[0],
    authMode: 'login', // 'login' | 'register'
    authInfo: { authenticated: false, cloudMode: false, inviteRequired: false, host: null, profiles: [] },
    publicState: null,
    privateState: null,
    mcState: null,
    passAroundSelectedSeatId: null,
    oocSelectedCardIds: [],
    lastHostPhase: null,
    lastJjActive: false,
    activeRooms: [],
  };

  function showToast(message, isOk = false) {
    cfg.showToastBanner($('toastBanner'), message, { isOk, durationMs: 4500 });
  }

  function clearToast() {
    const banner = $('toastBanner');
    if (banner && banner.classList) banner.classList.add('hidden');
  }

  function populateSelects() {
    const tierOptions = Object.values(KNOWLEDGE_TIERS)
      .map((t) => `<option value="${t.id}">${escapeHtml(t.label)} (${escapeHtml(t.ageHint)})</option>`)
      .join('');
    $('joinTierSelect').innerHTML = `<option value="" selected disabled>Choose your age &amp; knowledge tier…</option>${tierOptions}`;
    $('launchTierSelect').innerHTML = tierOptions;
    $('profileTierSelect').innerHTML = tierOptions;
    $('joinTierSelect').value = '';
    $('launchTierSelect').value = 'family_5_12';
    $('profileTierSelect').value = 'family_5_12';

    $('launchTopologySelect').innerHTML = Object.values(TOPOLOGIES)
      .filter((t) => t.id !== 'car_mode') // Car Mode ships in Slice 4
      .map((t) => `<option value="${t.id}">${escapeHtml(t.label)}</option>`)
      .join('');

    $('launchModifierSelect').innerHTML = Object.values(CONTENT_MODIFIERS)
      .map((m) => `<option value="${m.id}">${escapeHtml(m.label)}</option>`)
      .join('');

    const avatarGrid = $('joinAvatarGrid');
    const initialAvatarIdx = Math.floor(Math.random() * AVATAR_CHOICES.length);
    state.selectedAvatar = AVATAR_CHOICES[initialAvatarIdx] || AVATAR_CHOICES[0];
    avatarGrid.innerHTML = AVATAR_CHOICES.map((emoji, idx) => (
      `<button type="button" class="avatar-btn${idx === initialAvatarIdx ? ' selected' : ''}" data-emoji="${emoji}" aria-label="Avatar ${emoji}">${emoji}</button>`
    )).join('');

    avatarGrid.addEventListener('click', (ev) => {
      const btn = ev.target.closest('.avatar-btn');
      if (!btn) return;
      state.selectedAvatar = btn.dataset.emoji;
      avatarGrid.querySelectorAll('.avatar-btn').forEach((b) => b.classList.toggle('selected', b === btn));
    });

    updateSpicyOptionAvailability();
    updateLaunchModeOptions();
  }

  function updateLaunchModeOptions() {
    $('launchModeSelect').innerHTML = getGameAdapter($('launchGameSelect').value).modeOptionsHtml;
  }

  function updateSpicyOptionAvailability() {
    const tier = $('launchTierSelect').value;
    const modSelect = $('launchModifierSelect');
    const spicyOpt = modSelect.querySelector('option[value="spicy_18"]');
    const allowed = canEnableSpicy(tier, []);
    if (spicyOpt) spicyOpt.disabled = !allowed;
    if (!allowed && modSelect.value === 'spicy_18') {
      modSelect.value = 'classic';
    }
    $('spicyLockHint').classList.toggle('hidden', allowed);
  }

  function switchEntryTab(tab) {
    const isJoin = tab === 'join';
    clearToast();
    $('tabJoinBtn').classList.toggle('active', isJoin);
    $('tabHostBtn').classList.toggle('active', !isJoin);
    $('tabJoinBtn').setAttribute('aria-selected', String(isJoin));
    $('tabHostBtn').setAttribute('aria-selected', String(!isJoin));
    $('joinPanel').classList.toggle('hidden', !isJoin);
    $('hostPanel').classList.toggle('hidden', isJoin);
    if (!isJoin) refreshActiveRooms();
  }

  function showMainScreen(name) {
    $('entryScreen').classList.toggle('hidden', name !== 'entry');
    $('hostRoomScreen').classList.toggle('hidden', name !== 'host');
    $('playerRoomScreen').classList.toggle('hidden', name !== 'player');
    if (document.body) {
      document.body.classList.toggle('arcade-player-active', name === 'player');
    }
    if (name !== 'entry' && stageCtrl && typeof stageCtrl.enterTakeover === 'function') {
      stageCtrl.enterTakeover();
    }
  }

  function setAuthMode(mode) {
    state.authMode = mode;
    const isReg = mode === 'register';
    $('authModeLoginBtn').classList.toggle('active', !isReg);
    $('authModeRegisterBtn').classList.toggle('active', isReg);
    $('authCardTitle').textContent = isReg ? 'Register Family Host' : 'Host Sign In';
    $('authSubmitBtn').textContent = isReg ? 'Create Host Account' : 'Sign In';
    $('authInviteField').classList.toggle('hidden', !(isReg && state.authInfo.inviteRequired));
    $('authInviteInput').required = isReg && state.authInfo.inviteRequired;
  }

  function renderAuthState() {
    const info = state.authInfo;
    const signedIn = Boolean(info.authenticated && info.host);
    $('hostAccountBtn').classList.toggle('hidden', !signedIn);
    $('logoutBtn').classList.toggle('hidden', !signedIn);
    const wwLink = $('wedgeWarsTvLink');
    if (wwLink) wwLink.classList.toggle('hidden', Boolean(info.cloudMode));
    if (signedIn) {
      $('hostAccountBtn').textContent = `👤 ${info.host.username}`;
    }

    $('hostAuthCard').classList.toggle('hidden', signedIn);
    if ($('hostPanel')) $('hostPanel').classList.toggle('host-grid-single', signedIn);
    $('profilesSection').classList.toggle('hidden', !signedIn);
    setAuthMode(state.authMode);

    if (signedIn) {
      const list = $('profilesList');
      if (!info.profiles || info.profiles.length === 0) {
        list.innerHTML = '<span class="muted small">No saved family profiles yet.</span>';
      } else {
        list.innerHTML = info.profiles.map((p) => (
          `<span class="profile-chip">${escapeHtml(p.emoji)} <strong>${escapeHtml(p.display_name)}</strong> <span class="muted">(${escapeHtml((KNOWLEDGE_TIERS[p.default_tier] || {}).shortLabel || p.default_tier)})</span><button type="button" data-delete-profile="${p.id}" title="Remove">×</button></span>`
        )).join('');
      }
    }
  }

  async function refreshAuthStatus() {
    try {
      const res = await fetch('/api/auth/me', { credentials: 'same-origin' });
      if (!res.ok) return;
      state.authInfo = await res.json();
      renderAuthState();
    } catch (err) {
      console.warn('[Arcade] Auth status refresh failed:', err && err.message ? err.message : err);
    }
  }

  const GAME_UI_ADAPTERS = Object.freeze({
    would_you_rather: {
      hostStageId: 'hostGameStage',
      hostTimerId: 'boardTimerBadge',
      playerTimerId: 'playerTimerBadge',
      startLabel: 'Start Split Decision ▶',
      supportsRounds: true,
      modeButtons: [
        { value: 'split_vote', label: 'SPLIT VOTE' },
        { value: 'predict_spotlight', label: 'SPOTLIGHT' },
      ],
      modeOptionsHtml: '<option value="split_vote">Room Split Vote</option><option value="predict_spotlight">Predict the Spotlight</option>',
    },
    jeopardy: {
      hostStageId: 'bbHostStage',
      hostTimerId: 'bbTimerBadge',
      playerTimerId: 'bbPhoneTimer',
      startLabel: 'Start Buzzer Blitz ▶',
      supportsRounds: false,
      modeButtons: [
        { value: 'reveal_judge', label: 'GROUP JUDGE' },
        { value: 'auto_judge', label: 'AUTO-JUDGE' },
      ],
      modeOptionsHtml: '<option value="reveal_judge">Reveal &amp; Group Judge</option><option value="auto_judge">Auto-Judge (Instant)</option>',
    },
    out_of_context: {
      hostStageId: 'hostGameStage',
      hostTimerId: 'boardTimerBadge',
      playerTimerId: 'oocPlayerTimerBadge',
      startLabel: 'Start Out of Context ▶',
      supportsRounds: true,
      modeButtons: [
        { value: 'judge_pick', label: 'CARD JUDGE' },
        { value: 'crowd_vote', label: 'CROWD VOTE' },
      ],
      modeOptionsHtml: '<option value="judge_pick">Rotating Card Judge</option><option value="crowd_vote">Crowd Vote (All Vote)</option>',
    },
    dont_say_it: {
      hostStageId: 'hostDontSayItStage',
      hostTimerId: 'dsiTimerBadge',
      playerTimerId: 'dsiPlayerTimerBadge',
      startLabel: "Start Don't Say It! ▶",
      supportsRounds: true,
      modeButtons: [
        { value: 'classic_team', label: 'CLASSIC 60S' },
        { value: 'lightning_45', label: 'LIGHTNING 45S' },
      ],
      modeOptionsHtml: '<option value="classic_team">Classic Team (60s Turns)</option><option value="lightning_45">Lightning (45s Turns)</option>',
    },
  });

  const ARCADE_GAME_UI = Object.freeze(GAME_UI_ADAPTERS);

  function getGameAdapter(gameId) {
    return Object.prototype.hasOwnProperty.call(GAME_UI_ADAPTERS, gameId)
      ? GAME_UI_ADAPTERS[gameId]
      : GAME_UI_ADAPTERS.would_you_rather;
  }

  function getGameUiMeta(gameId) {
    return getGameAdapter(gameId);
  }

  let renderScheduled = false;
  let countdownInterval = null;

  function syncCountdownLoop() {
    const endsAt = state.role === 'host'
      ? (state.publicState && state.publicState.game && state.publicState.game.phaseEndsAt)
      : (state.privateState && (state.privateState.screenMode === 'INPUT' || state.privateState.screenMode === 'JUDGE' || state.privateState.screenMode === 'BUZZER' || state.privateState.screenMode === 'ANSWER_INPUT' || state.privateState.screenMode === 'CLUE_GIVER') ? state.privateState.phaseEndsAt : null);
    if (typeof endsAt !== 'number') {
      if (countdownInterval && typeof clearInterval === 'function') {
        clearInterval(countdownInterval);
        countdownInterval = null;
      }
      return;
    }
    if (!countdownInterval && typeof setInterval === 'function') {
      countdownInterval = setInterval(() => {
        const activeGameId = state.publicState && state.publicState.game && state.publicState.game.gameId;
        const adapter = getGameAdapter(activeGameId);
        const activeEndsAt = state.role === 'host'
          ? (state.publicState && state.publicState.game && state.publicState.game.phaseEndsAt)
          : (state.privateState && (state.privateState.screenMode === 'INPUT' || state.privateState.screenMode === 'JUDGE' || state.privateState.screenMode === 'BUZZER' || state.privateState.screenMode === 'ANSWER_INPUT' || state.privateState.screenMode === 'CLUE_GIVER') ? state.privateState.phaseEndsAt : null);
        if (typeof activeEndsAt !== 'number') {
          clearInterval(countdownInterval);
          countdownInterval = null;
          return;
        }
        const el = $(state.role === 'host' ? adapter.hostTimerId : adapter.playerTimerId);
        if (typeof renderer.renderCountdownBadge === 'function') {
          renderer.renderCountdownBadge(el, activeEndsAt);
        }
      }, 250);
    }
  }

  function scheduleRender() {
    if (renderScheduled) return;
    renderScheduled = true;
    Promise.resolve().then(() => {
      renderScheduled = false;
      if (state.role === 'host') {
        renderHostRoom();
      } else if (state.role === 'player') {
        renderPlayerRoom();
      }
      syncCountdownLoop();
    });
  }

  function connectSocket() {
    if (state.socket) {
      if (typeof state.socket.removeAllListeners === 'function') state.socket.removeAllListeners();
      state.socket.disconnect();
    }
    const socket = window.io('/arcade', { transports: ['websocket', 'polling'] });
    state.socket = socket;

    socket.on('connect', () => {
      const pill = $('connectionPill');
      pill.textContent = 'Connected';
      pill.className = 'status-pill status-online';

      // Auto-reclaim host room or rejoin player seat after reconnect/reload
      const joinRouteMatch = location.pathname.match(/^\/join\/([a-zA-Z]{4})\/?$/);
      const isJoinRoute = Boolean(joinRouteMatch);
      const joinRouteCode = joinRouteMatch ? joinRouteMatch[1].toUpperCase() : null;
      const savedHost = loadSavedHost();
      const savedSeat = loadSavedSeat();
      if (savedHost && (state.role === 'host' || (!state.role && !isJoinRoute))) {
        socket.emit(ARCADE_EVENTS.RECLAIM_HOST, savedHost, (ack) => {
          if (!ack || !ack.ok) {
            clearSavedHost();
            if (state.role === 'host') {
              state.role = null;
              state.roomCode = null;
              showMainScreen('entry');
              showToast('Your room has closed. Create a new room to keep playing.');
            }
            return;
          }
          state.role = 'host';
          state.roomCode = ack.roomCode;
          showMainScreen('host');
          if (state.publicState) scheduleRender();
          loadRoomQr(ack.roomCode);
        });
      } else if (
        savedSeat &&
        (state.role === 'player' || (!state.role && (!joinRouteCode || joinRouteCode === savedSeat.roomCode)))
      ) {
        socket.emit(ARCADE_EVENTS.REJOIN_ROOM, savedSeat, (ack) => {
          if (ack && !ack.ok) {
            clearSavedSeat();
            if (state.role === 'player') {
              state.role = null;
              state.roomCode = null;
              state.seatId = null;
              state.reconnectToken = null;
              showMainScreen('entry');
            }
          }
        });
      }
      refreshActiveRooms();
    });

    socket.on('disconnect', () => {
      const pill = $('connectionPill');
      pill.textContent = 'Reconnecting...';
      pill.className = 'status-pill status-offline';
    });

    socket.on(ARCADE_EVENTS.ERROR, (err) => {
      if (!err) return;
      if (err.code === 'AGE_GATE_18_REQUIRED') {
        $('ageGateBox').classList.remove('hidden');
      }
      if ((err.code === 'KICKED' || err.code === 'ROOM_CLOSED') && state.role === 'player') {
        state.role = null;
        state.roomCode = null;
        state.seatId = null;
        state.reconnectToken = null;
        state.privateState = null;
        state.publicState = null;
        clearSavedSeat();
        syncCountdownLoop();
        showMainScreen('entry');
      }
      showToast(err.error || 'Action failed.');
    });

    socket.on(ARCADE_EVENTS.ROOM_JOINED, (payload) => {
      state.role = 'player';
      state.roomCode = payload.roomCode;
      state.seatId = payload.seatId;
      state.reconnectToken = payload.reconnectToken;
      saveSeat({
        roomCode: payload.roomCode,
        seatId: payload.seatId,
        reconnectToken: payload.reconnectToken,
      });
      $('playerAvatarBadge').textContent = payload.emoji || '🎮';
      $('playerNameBadge').textContent = payload.name || 'Player';
      $('playerRoomCodeBadge').textContent = payload.roomCode;
      if (audio && typeof audio.playCoinDrop === 'function') audio.playCoinDrop();
      showMainScreen('player');
    });

    socket.on(ARCADE_EVENTS.PUBLIC_STATE, (pub) => {
      state.publicState = pub;
      if (state.role === 'host' || state.role === 'player') {
        scheduleRender();
      }
    });

    socket.on(ARCADE_EVENTS.PRIVATE_STATE, (priv) => {
      state.privateState = priv;
      if (state.role === 'player') {
        scheduleRender();
      }
    });

    socket.on(ARCADE_EVENTS.MC_STATE, (mc) => {
      state.mcState = mc;
      if (state.role === 'host') {
        scheduleRender();
      }
    });
  }

  function createSessionStore(key, label, validator) {
    return {
      save(value) {
        try {
          sessionStorage.setItem(key, JSON.stringify(value));
        } catch (err) {
          console.warn(`[Arcade] Could not persist ${label}:`, err && err.message ? err.message : err);
        }
      },
      load() {
        try {
          const raw = sessionStorage.getItem(key);
          if (!raw) return null;
          const parsed = JSON.parse(raw);
          return validator ? (validator(parsed) ? parsed : null) : parsed;
        } catch (err) {
          console.warn(`[Arcade] Could not read saved ${label}:`, err && err.message ? err.message : err);
          return null;
        }
      },
      clear() {
        try {
          if (typeof sessionStorage.removeItem === 'function') sessionStorage.removeItem(key);
          else sessionStorage.setItem(key, '');
        } catch (err) {
          console.warn(`[Arcade] Could not clear saved ${label}:`, err && err.message ? err.message : err);
        }
      },
    };
  }

  const seatStore = createSessionStore('arcade_seat', 'seat token');
  const hostStore = createSessionStore('arcade_host', 'host reclaim token', (p) => Boolean(p && p.roomCode && p.hostToken));
  const saveSeat = seatStore.save;
  const loadSavedSeat = seatStore.load;
  const clearSavedSeat = seatStore.clear;
  const saveHost = hostStore.save;
  const loadSavedHost = hostStore.load;
  const clearSavedHost = hostStore.clear;

  async function loadRoomQr(roomCode) {
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(roomCode)}/qr`, { credentials: 'same-origin' });
      if (!res.ok) return;
      const data = await res.json();
      const img = $('hostQrImg');
      img.src = data.qrDataUrl;
      img.classList.remove('hidden');
      $('hostJoinUrlText').textContent = data.joinUrl;
    } catch (err) {
      console.warn('[Arcade] Could not load room QR code:', err && err.message ? err.message : err);
    }
  }

  function renderHostRoom() {
    const pub = state.publicState;
    const mc = state.mcState;
    if (!pub) return;

    $('hostRoomCode').textContent = pub.roomCode;

    const topoLabel = (TOPOLOGIES[pub.topology] || {}).shortLabel || pub.topology;
    const tierLabel = (KNOWLEDGE_TIERS[pub.tier] || {}).shortLabel || pub.tier;
    const modLabel = (CONTENT_MODIFIERS[pub.modifier] || {}).label || pub.modifier;
    const isSpicy = pub.modifier === 'spicy_18';

    $('hostMetaPills').innerHTML = [
      `<span class="meta-pill">📺 ${escapeHtml(topoLabel)}</span>`,
      `<span class="meta-pill">🎯 ${escapeHtml(tierLabel)}</span>`,
      `<span class="meta-pill${isSpicy ? ' meta-pill-spicy' : ''}">${isSpicy ? '🔞 ' : '✨ '}${escapeHtml(modLabel)}</span>`,
    ].join('');

    const inLobby = pub.status === 'LOBBY';
    const isGameOver = Boolean(pub.game && pub.game.phase === 'GAME_OVER');
    const inGame = !inLobby && !isGameOver;
    const currentPhase = inLobby ? 'LOBBY' : (pub.game ? pub.game.phase : null);
    const prevPhase = state.lastHostPhase;
    state.lastHostPhase = currentPhase;
    const activeGameId = (pub.game && pub.game.gameId) || pub.gameId;
    const adapter = getGameAdapter(activeGameId);
    const isJeopardy = activeGameId === 'jeopardy';

    $('hostLobbyStage').classList.toggle('hidden', !inLobby);
    const seenStages = new Set();
    for (const ad of Object.values(GAME_UI_ADAPTERS)) {
      if (seenStages.has(ad.hostStageId)) continue;
      seenStages.add(ad.hostStageId);
      const stageEl = $(ad.hostStageId);
      if (stageEl) stageEl.classList.toggle('hidden', !(inGame && ad.hostStageId === adapter.hostStageId));
    }
    $('hostGameOverStage').classList.toggle('hidden', !isGameOver);
    $('hostReturnLobbyBtn').classList.toggle('hidden', inLobby);

    if (inLobby) {
      const lobbyCodeEl = $('hostLobbyCodeDisplay');
      if (lobbyCodeEl) lobbyCodeEl.textContent = pub.roomCode;
      const lobbyGameEl = $('hostLobbyGameLabel');
      if (lobbyGameEl) {
        const gameName = (BRAND_LABELS && BRAND_LABELS.games && BRAND_LABELS.games[pub.gameId]) || 'Split Decision';
        lobbyGameEl.textContent = gameName.toUpperCase();
      }
      const lobbyRoundsEl = $('hostLobbyRoundsLabel');
      const activeRounds = sanitizeRounds ? sanitizeRounds(pub.totalRounds, 5) : (pub.totalRounds || 5);
      if (lobbyRoundsEl) {
        lobbyRoundsEl.textContent = adapter.supportsRounds === false ? '5×4 BOARD' : `${activeRounds} ROUNDS`;
      }

      syncOperatorSidebar(pub, activeRounds, adapter);

      const startBtn = $('hostStartGameBtn');
      startBtn.textContent = adapter.startLabel;
      $('hostSeatCount').textContent = String(pub.seats.length);
      const needHint = $('hostNeedPlayersHint');
      if (needHint) {
        needHint.textContent = pub.seats.length >= 2 ? 'Ready to start!' : 'Need 2+ players';
      }
      startBtn.disabled = !(mc && mc.canStart);
      if (pub.seats.length === 0) {
        $('hostSeatsGrid').innerHTML = '<div class="muted">Waiting for players to join with code <strong>' + escapeHtml(pub.roomCode) + '</strong>...</div>';
      } else {
        $('hostSeatsGrid').innerHTML = pub.seats.map((s) => (
          `<div class="seat-card">
            ${s.isBot ? '' : `<button type="button" class="seat-kick-btn" data-kick-seat="${escapeHtml(s.seatId)}" title="Remove player" aria-label="Remove ${escapeHtml(s.name)}">×</button>`}
            <div class="seat-emoji">${escapeHtml(s.emoji)}</div>
            <div class="seat-name">${escapeHtml(s.name)}</div>
            <div class="seat-tier dj-seat-status-row"><span class="dj-led-dot${s.connected ? '' : ' offline'}" aria-hidden="true"></span>${escapeHtml((KNOWLEDGE_TIERS[s.tier] || {}).shortLabel || s.tier)}${s.connected ? ' · READY' : ' · offline'}</div>
          </div>`
        )).join('');
      }
      return;
    }

    if (isGameOver && pub.game) {
      if (activeGameId === 'dont_say_it' && Array.isArray(pub.game.teams) && pub.game.teams.length > 0) {
        const seatLookup = new Map((pub.seats || []).map((s) => [s.seatId, s]));
        const teamBoard = pub.game.teams
          .map((t) => {
            const members = (t.seatIds || [])
              .map((sid) => { const s = seatLookup.get(sid); return s ? `${s.emoji} ${s.name}` : ''; })
              .filter(Boolean)
              .join(', ');
            return {
              emoji: t.id === 'team_a' ? '🥇' : '🛡️',
              name: members ? `${t.name} (${members})` : t.name,
              score: Number(t.score) || 0,
            };
          })
          .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
        $('hostLeaderboardList').innerHTML = renderer.renderLeaderboardHtml(teamBoard, escapeHtml);
      } else {
        $('hostLeaderboardList').innerHTML = renderer.renderLeaderboardHtml(pub.game.leaderboard, escapeHtml);
      }
      if (prevPhase !== 'GAME_OVER' && audio && typeof audio.playHighScoreArpeggio === 'function') {
        audio.playHighScoreArpeggio();
      }
      return;
    }

    if (inGame && pub.game) {
      const g = pub.game;
      const isDsi = activeGameId === 'dont_say_it';
      if (isDsi && dsiRenderer) {
        const nowJj = Boolean(g.jjActive);
        if (nowJj && !state.lastJjActive && audio && typeof audio.playJJStinger === 'function') {
          audio.playJJStinger();
        }
        state.lastJjActive = nowJj;
        dsiRenderer.renderHostBoard({
          pub,
          mc,
          escapeHtml,
          els: {
            roundBadge: $('dsiRoundBadge'),
            turnBadge: $('dsiTurnBadge'),
            timerBadge: $('dsiTimerBadge'),
            jjBanner: $('dsiJjBanner'),
            teamsRow: $('dsiTeamsRow'),
            statusHeadline: $('dsiStatusHeadline'),
            statusSub: $('dsiStatusSub'),
            tallyRow: $('dsiTallyRow'),
            summaryCards: $('dsiSummaryCards'),
            mcStartBtn: $('dsiMcStartBtn'),
            mcJjBtn: $('dsiMcJjBtn'),
            mcCorrectBtn: $('dsiMcCorrectBtn'),
            mcBuzzBtn: $('dsiMcBuzzBtn'),
            mcSkipBtn: $('dsiMcSkipBtn'),
            mcEndTurnBtn: $('dsiMcEndTurnBtn'),
            mcNextTurnBtn: $('dsiMcNextTurnBtn'),
          },
        });
        return;
      }

      const isOoc = ((g && g.gameId) || pub.gameId) === 'out_of_context';
      const wyrStage = $('wyrDilemmaStage');
      const oocStage = $('oocBoardStage');
      if (wyrStage) wyrStage.classList.toggle('hidden', isOoc);
      if (oocStage) oocStage.classList.toggle('hidden', !isOoc);

      if (isJeopardy && bbRenderer) {
        bbRenderer.renderHostBoard({
          pub,
          mc,
          escapeHtml,
          els: {
            titleBadge: $('bbBoardTitle'),
            controlBadge: $('bbControlBadge'),
            timerBadge: $('bbTimerBadge'),
            progressBadge: $('bbProgressBadge'),
            scoreboard: $('bbScoreboardStrip'),
            gridWrap: $('bbGridWrap'),
            clueStage: $('bbClueStage'),
            doubleJBanner: $('bbDoubleJBanner'),
            clueMeta: $('bbClueMeta'),
            clueText: $('bbClueText'),
            hintsBox: $('bbHintsBox'),
            clueStatus: $('bbClueStatus'),
            submittedAnswerBox: $('bbSubmittedAnswerBox'),
            revealAnswerBox: $('bbRevealAnswerBox'),
            mcBar: $('bbMcBar'),
            mcOpenBuzzBtn: $('bbMcOpenBuzzBtn'),
            mcJudgeCorrectBtn: $('bbMcJudgeCorrectBtn'),
            mcJudgeWrongBtn: $('bbMcJudgeWrongBtn'),
            mcRevealBtn: $('bbMcRevealBtn'),
            mcBackBoardBtn: $('bbMcBackBoardBtn'),
          },
        });
        return;
      }

      if (isOoc && oocRenderer) {
        $('passAroundTray').classList.add('hidden');
        oocRenderer.renderOocBoard({
          pub,
          mc,
          escapeHtml,
          renderCountdownBadge: renderer.renderCountdownBadge,
          els: {
            categoryBadge: $('boardCategoryBadge'),
            roundBadge: $('boardRoundBadge'),
            timerBadge: $('boardTimerBadge'),
            progressBadge: $('boardProgressBadge'),
            spotlightBanner: $('boardSpotlightBanner'),
            promptCard: $('oocPromptCard'),
            pickCountPill: $('oocPickCountPill'),
            entriesGrid: $('oocEntriesGrid'),
            revealCallout: $('boardRevealCallout'),
            revealHeadline: $('revealHeadline'),
            revealTip: $('revealDebateTip'),
            revealBtn: $('mcRevealNowBtn'),
            nextBtn: $('mcNextRoundBtn'),
          },
        });
        return;
      }

      if ($('boardCategoryBadge')) $('boardCategoryBadge').classList.remove('ooc-jj-badge');
      renderer.renderWyrBoard({
        pub,
        mc,
        escapeHtml,
        els: {
          categoryBadge: $('boardCategoryBadge'),
          roundBadge: $('boardRoundBadge'),
          timerBadge: $('boardTimerBadge'),
          progressBadge: $('boardProgressBadge'),
          progressSuffix: 'Locked In',
          spotlightBanner: $('boardSpotlightBanner'),
          optionA: $('boardOptionA'),
          optionB: $('boardOptionB'),
          revealBarA: $('boardRevealBarA'),
          revealBarB: $('boardRevealBarB'),
          revealCallout: $('boardRevealCallout'),
          meterFillA: $('meterFillA'),
          meterFillB: $('meterFillB'),
          meterPctA: $('meterPctA'),
          meterPctB: $('meterPctB'),
          votersA: $('votersA'),
          votersB: $('votersB'),
          revealHeadline: $('revealHeadline'),
          revealTip: $('revealDebateTip'),
          revealBtn: $('mcRevealNowBtn'),
          nextBtn: $('mcNextRoundBtn'),
        },
      });

      // Pass-around single-device voting tray
      const showPassAround = pub.topology === 'pass_around' && g.phase === 'PROMPT_VOTE';
      $('passAroundTray').classList.toggle('hidden', !showPassAround);
      if (showPassAround) {
        const lockedSet = new Set(g.lockedSeatIds || []);
        $('passAroundSeats').innerHTML = pub.seats.map((s) => {
          const done = lockedSet.has(s.seatId);
          const active = state.passAroundSelectedSeatId === s.seatId;
          return `<button type="button" class="pass-seat-btn${active ? ' active' : ''}${done ? ' done' : ''}" data-pass-seat="${s.seatId}" ${done ? 'disabled' : ''}>${escapeHtml(s.emoji)} ${escapeHtml(s.name)}${done ? ' ✓' : ''}</button>`;
        }).join('');
        $('passAroundButtons').classList.toggle('hidden', !state.passAroundSelectedSeatId || lockedSet.has(state.passAroundSelectedSeatId));
      }
    }
  }

  function syncOperatorSidebar(pub, activeRounds, adapter) {
    const syncGroup = (groupId, attr, currentVal, disabledCheck) => {
      const group = $(groupId);
      if (!group || typeof group.querySelectorAll !== 'function') return;
      group.querySelectorAll('button').forEach((btn) => {
        const val = btn.dataset ? btn.dataset[attr] : null;
        btn.classList.toggle('active', String(val) === String(currentVal));
        if (typeof disabledCheck === 'function') {
          btn.disabled = Boolean(disabledCheck(val));
        }
      });
    };
    const activeAdapter = adapter || getGameAdapter(pub.gameId);
    const roundsSection = $('opRoundsSection');
    if (roundsSection) roundsSection.classList.toggle('hidden', activeAdapter.supportsRounds === false);

    const modeGroup = $('opModeGroup');
    if (modeGroup && Array.isArray(activeAdapter.modeButtons)) {
      const key = activeAdapter.modeButtons.map((b) => b.value).join('|');
      if (!modeGroup.dataset || modeGroup.dataset.renderedKey !== key) {
        modeGroup.innerHTML = activeAdapter.modeButtons.map((b) => (
          `<button type="button" class="dj-rocker-btn" data-op-mode="${escapeHtml(b.value)}">${escapeHtml(b.label)}</button>`
        )).join('');
        if (modeGroup.dataset) modeGroup.dataset.renderedKey = key;
      }
    }
    syncGroup('opGameGroup', 'opGame', pub.gameId);
    syncGroup('opRoundsGroup', 'opRounds', activeRounds);
    syncGroup('opTierGroup', 'opTier', pub.tier);
    syncGroup('opModifierGroup', 'opModifier', pub.modifier, (val) => val === 'spicy_18' && !pub.spicyAllowed);
    syncGroup('opModeGroup', 'opMode', pub.mode);
  }

  function renderActiveRooms() {
    const section = $('activeRoomsSection');
    const list = $('activeRoomsList');
    if (!section || !list) return;
    const rooms = Array.isArray(state.activeRooms) ? state.activeRooms : [];
    section.classList.toggle('hidden', rooms.length === 0);
    if (rooms.length === 0) {
      list.innerHTML = '';
      return;
    }
    list.innerHTML = rooms.map((r) => {
      const gameLabel = (BRAND_LABELS && BRAND_LABELS.games && BRAND_LABELS.games[r.gameId]) || r.gameId;
      const statusText = r.status === 'PLAYING' ? 'Live' : 'Lobby';
      return (
        `<div class="active-room-row">` +
        `<div class="active-room-meta"><strong>${escapeHtml(r.roomCode)}</strong> · ${escapeHtml(gameLabel)} <span class="muted small">(${statusText}, ${Number(r.seatCount) || 0} seated)</span></div>` +
        `<div class="active-room-actions">` +
        `<button type="button" class="btn-secondary btn-xs" data-rejoin-room="${escapeHtml(r.roomCode)}" data-rejoin-token="${escapeHtml(r.hostToken || '')}">Rejoin</button>` +
        `<button type="button" class="btn-ghost btn-xs btn-danger-ghost" data-close-room="${escapeHtml(r.roomCode)}" data-close-token="${escapeHtml(r.hostToken || '')}">Close</button>` +
        `</div></div>`
      );
    }).join('');
  }

  function refreshActiveRooms() {
    if (!state.socket || !ARCADE_EVENTS.LIST_MY_ROOMS) return;
    state.socket.emit(ARCADE_EVENTS.LIST_MY_ROOMS, {}, (ack) => {
      if (ack && ack.ok && Array.isArray(ack.rooms)) {
        state.activeRooms = ack.rooms;
        renderActiveRooms();
      }
    });
  }

  function closeHostRoom(roomCode, hostToken) {
    if (!state.socket || !roomCode) return;
    state.socket.emit(ARCADE_EVENTS.CLOSE_ROOM, { roomCode, hostToken }, (ack) => {
      if (!ack || !ack.ok) {
        showToast((ack && ack.error) || 'Could not close room.');
        return;
      }
      if (state.roomCode === roomCode) {
        state.role = null;
        state.roomCode = null;
        state.publicState = null;
        state.mcState = null;
        clearSavedHost();
        syncCountdownLoop();
        showMainScreen('entry');
        switchEntryTab('host');
      }
      refreshActiveRooms();
      showToast(`Closed room ${roomCode}.`, true);
    });
  }

  async function checkRoomMetaForJoin(rawCode) {
    const code = String(rawCode || '').trim().toUpperCase();
    const box = $('ageGateBox');
    if (!box) return;
    if (!/^[A-Z]{4}$/.test(code)) {
      box.classList.add('hidden');
      return;
    }
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(code)}/meta`, { credentials: 'same-origin' });
      if (!res.ok) {
        box.classList.add('hidden');
        return;
      }
      const data = await res.json();
      box.classList.toggle('hidden', !Boolean(data && data.requires18Plus));
    } catch (err) {
      console.warn('[Arcade] Room metadata lookup failed:', err && err.message ? err.message : err);
    }
  }

  function sendOperatorConfigUpdate(patch) {
    if (!state.socket || !state.roomCode) return;
    if (audio && typeof audio.playButtonClack === 'function') audio.playButtonClack();
    state.socket.emit(
      ARCADE_EVENTS.UPDATE_ROOM_CONFIG,
      Object.assign({ roomCode: state.roomCode }, patch),
      (ack) => {
        if (ack && !ack.ok) {
          showToast(ack.error || 'Could not update cabinet setting.');
        }
      }
    );
  }

  function renderPlayerRoom() {
    const activeGameId = (state.privateState && state.privateState.gameId) || (state.publicState && state.publicState.gameId);
    if (activeGameId === 'dont_say_it' && dsiRenderer) {
      if ($('oocPhonePanel')) $('oocPhonePanel').classList.add('hidden');
      if ($('bbPhoneCard')) $('bbPhoneCard').classList.add('hidden');
      dsiRenderer.renderPlayerPhone({
        pub: state.publicState,
        priv: state.privateState,
        seatId: state.seatId,
        escapeHtml,
        els: {
          scorePill: $('playerScorePill'),
          airportStrip: $('airportTopStrip'),
          airportRound: $('airportRoundPill'),
          airportStatus: $('airportStatusText'),
          airportSummary: $('airportBoardSummary'),
          wyrInputWrap: $('playerInputCard'),
          dsiWrap: $('playerDontSayItCard'),
          lookUpWrap: $('lookUpScreen'),
          statusWrap: $('playerStatusCard'),
          roleBadge: $('dsiPlayerRoleBadge'),
          timerBadge: $('dsiPlayerTimerBadge'),
          instruction: $('dsiPlayerInstruction'),
          jjActiveBadge: $('dsiPlayerJjActive'),
          cardBox: $('dsiPlayerCardBox'),
          wordLabel: $('dsiWordLabel'),
          targetWord: $('dsiTargetWord'),
          forbiddenList: $('dsiForbiddenList'),
          startTurnBtn: $('dsiPlayerStartBtn'),
          jjBtn: $('dsiPlayerJjBtn'),
          correctBtn: $('dsiPlayerCorrectBtn'),
          skipBtn: $('dsiPlayerSkipBtn'),
          buzzBtn: $('dsiPlayerBuzzBtn'),
          lookUpMsg: $('lookUpMessage'),
          lookUpBadge: $('lookUpBadge'),
          statusHead: $('playerStatusHeading'),
          statusBody: $('playerStatusBody'),
        },
      });
      return;
    }

    if ($('playerDontSayItCard')) $('playerDontSayItCard').classList.add('hidden');
    if (activeGameId === 'jeopardy' && bbRenderer) {
      if ($('oocPhonePanel')) $('oocPhonePanel').classList.add('hidden');
      bbRenderer.renderPlayerPhone({
        pub: state.publicState,
        priv: state.privateState,
        seatId: state.seatId,
        escapeHtml,
        els: {
          scorePill: $('playerScorePill'),
          airportStrip: $('airportTopStrip'),
          airportRound: $('airportRoundPill'),
          airportStatus: $('airportStatusText'),
          airportSummary: $('airportBoardSummary'),
          wyrInputWrap: $('playerInputCard'),
          bbPhoneCard: $('bbPhoneCard'),
          lookUpWrap: $('lookUpScreen'),
          statusWrap: $('playerStatusCard'),
          lookUpMsg: $('lookUpMessage'),
          lookUpBadge: $('lookUpBadge'),
          statusHead: $('playerStatusHeading'),
          statusBody: $('playerStatusBody'),
          bbPhoneInstruction: $('bbPhoneInstruction'),
          bbPhoneTimer: $('bbPhoneTimer'),
          bbPhonePickWrap: $('bbPhonePickWrap'),
          bbPhoneWagerWrap: $('bbPhoneWagerWrap'),
          bbWagerInput: $('bbWagerInput'),
          bbWagerRangeHint: $('bbWagerRangeHint'),
          bbPhoneBuzzerWrap: $('bbPhoneBuzzerWrap'),
          bbBuzzBtn: $('bbBuzzBtn'),
          bbPhoneAnswerWrap: $('bbPhoneAnswerWrap'),
          bbAnswerClue: $('bbAnswerClue'),
          bbPhoneHintsList: $('bbPhoneHintsList'),
          bbHintBtn: $('bbHintBtn'),
          bbPhoneFriendBtn: $('bbPhoneFriendBtn'),
        },
      });
      return;
    }

    if (activeGameId === 'out_of_context' && oocRenderer) {
      if ($('bbPhoneCard')) $('bbPhoneCard').classList.add('hidden');
      const priv = state.privateState;
      if (!priv || priv.screenMode !== 'INPUT') {
        state.oocSelectedCardIds = [];
      } else if (Array.isArray(priv.hand)) {
        const handIds = new Set(priv.hand.map((c) => c.id));
        state.oocSelectedCardIds = state.oocSelectedCardIds.filter((id) => handIds.has(id));
      }
      oocRenderer.renderOocPhone({
        pub: state.publicState,
        priv,
        seatId: state.seatId,
        selectedCardIds: state.oocSelectedCardIds,
        escapeHtml,
        renderCountdownBadge: renderer.renderCountdownBadge,
        els: {
          scorePill: $('playerScorePill'),
          airportStrip: $('airportTopStrip'),
          airportRound: $('airportRoundPill'),
          airportStatus: $('airportStatusText'),
          airportSummary: $('airportBoardSummary'),
          wyrInputWrap: $('playerInputCard'),
          oocInputWrap: $('oocPhonePanel'),
          lookUpWrap: $('lookUpScreen'),
          statusWrap: $('playerStatusCard'),
          oocInstruction: $('oocPlayerInstruction'),
          oocTimerBadge: $('oocPlayerTimerBadge'),
          oocPromptPreview: $('oocPlayerPromptPreview'),
          oocCardList: $('oocPlayerCardList'),
          oocSubmitBtn: $('oocSubmitCardsBtn'),
          lookUpMsg: $('lookUpMessage'),
          lookUpBadge: $('lookUpBadge'),
          statusHead: $('playerStatusHeading'),
          statusBody: $('playerStatusBody'),
        },
      });
      return;
    }

    if ($('oocPhonePanel')) $('oocPhonePanel').classList.add('hidden');
    if ($('bbPhoneCard')) $('bbPhoneCard').classList.add('hidden');
    renderer.renderWyrPhone({
      pub: state.publicState,
      priv: state.privateState,
      seatId: state.seatId,
      els: {
        scorePill: $('playerScorePill'),
        airportStrip: $('airportTopStrip'),
        airportRound: $('airportRoundPill'),
        airportStatus: $('airportStatusText'),
        airportSummary: $('airportBoardSummary'),
        inputWrap: $('playerInputCard'),
        lookUpWrap: $('lookUpScreen'),
        statusWrap: $('playerStatusCard'),
        instruction: $('playerInstruction'),
        timerBadge: $('playerTimerBadge'),
        optA: $('playerOptionAText'),
        optB: $('playerOptionBText'),
        lookUpMsg: $('lookUpMessage'),
        lookUpBadge: $('lookUpBadge'),
        statusHead: $('playerStatusHeading'),
        statusBody: $('playerStatusBody'),
      },
    });
  }

  function wireEvents() {
    $('tabJoinBtn').addEventListener('click', () => switchEntryTab('join'));
    $('tabHostBtn').addEventListener('click', () => switchEntryTab('host'));
    $('launchTierSelect').addEventListener('change', updateSpicyOptionAvailability);
    $('launchGameSelect').addEventListener('change', updateLaunchModeOptions);
    $('authModeLoginBtn').addEventListener('click', () => setAuthMode('login'));
    $('authModeRegisterBtn').addEventListener('click', () => setAuthMode('register'));

    $('hostAuthForm').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const endpoint = state.authMode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const body = {
        username: $('authUsernameInput').value.trim(),
        password: $('authPasswordInput').value,
      };
      if (state.authMode === 'register') {
        body.inviteCode = $('authInviteInput').value.trim();
      }
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify(body),
        });
        let data = {};
        try { data = await res.json(); } catch { data = {}; }
        if (!res.ok) {
          showToast(data.error || 'Authentication failed.');
          return;
        }
        $('authPasswordInput').value = '';
        await refreshAuthStatus();
        connectSocket(); // Reconnect so socket handshake sends the new HttpOnly cookie
        showToast(`Signed in as ${data.host.username}.`, true);
      } catch {
        showToast('Network error during sign-in.');
      }
    });

    $('logoutBtn').addEventListener('click', async () => {
      try {
        const res = await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
        if (!res.ok) {
          showToast('Could not sign out. Please try again.');
          return;
        }
        clearSavedHost();
        if ($('authUsernameInput')) $('authUsernameInput').value = '';
        if ($('authPasswordInput')) $('authPasswordInput').value = '';
        if ($('authInviteInput')) $('authInviteInput').value = '';
        setAuthMode('login');
        await refreshAuthStatus();
        connectSocket();
        showToast('Signed out.', true);
      } catch {
        showToast('Network error during sign-out.');
      }
    });

    $('addProfileForm').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const displayName = $('profileNameInput').value.trim();
      const defaultTier = $('profileTierSelect').value;
      const emoji = AVATAR_CHOICES[Math.floor(Math.random() * AVATAR_CHOICES.length)];
      try {
        const res = await fetch('/api/profiles', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ displayName, emoji, defaultTier }),
        });
        let data = {};
        try { data = await res.json(); } catch { data = {}; }
        if (!res.ok) {
          showToast(data.error || 'Could not add profile.');
          return;
        }
        $('profileNameInput').value = '';
        await refreshAuthStatus();
      } catch {
        showToast('Network error while adding profile.');
      }
    });

    $('profilesList').addEventListener('click', async (ev) => {
      const btn = ev.target.closest('[data-delete-profile]');
      if (!btn) return;
      const id = btn.dataset.deleteProfile;
      try {
        const res = await fetch(`/api/profiles/${encodeURIComponent(id)}`, { method: 'DELETE', credentials: 'same-origin' });
        if (!res.ok) {
          showToast('Could not remove profile.');
          return;
        }
        await refreshAuthStatus();
      } catch {
        showToast('Network error while removing profile.');
      }
    });

    $('createRoomForm').addEventListener('submit', (ev) => {
      ev.preventDefault();
      if (!state.socket) return;
      state.socket.emit(ARCADE_EVENTS.CREATE_ROOM, {
        gameId: $('launchGameSelect').value,
        mode: $('launchModeSelect').value,
        topology: $('launchTopologySelect').value,
        tier: $('launchTierSelect').value,
        modifier: $('launchModifierSelect').value,
        totalRounds: sanitizeRounds ? sanitizeRounds($('launchRoundsSelect').value, 5) : Number($('launchRoundsSelect').value),
      }, (ack) => {
        if (!ack || !ack.ok) {
          if (ack && ack.code === 'HOST_ROOM_LIMIT_REACHED') refreshActiveRooms();
          showToast((ack && ack.error) || 'Could not create room.');
          return;
        }
        state.role = 'host';
        state.roomCode = ack.roomCode;
        if (ack.hostToken) {
          saveHost({ roomCode: ack.roomCode, hostToken: ack.hostToken });
        }
        if (audio && typeof audio.playCoinDrop === 'function') audio.playCoinDrop();
        showMainScreen('host');
        if (state.publicState) scheduleRender();
        loadRoomQr(ack.roomCode);
      });
    });

    $('joinRoomForm').addEventListener('submit', (ev) => {
      ev.preventDefault();
      if (!state.socket) return;
      const roomCode = $('joinCodeInput').value.trim().toUpperCase();
      const name = $('joinNameInput').value.trim();
      const tier = $('joinTierSelect').value;
      const confirmed18Plus = $('confirm18Checkbox').checked;
      if (!tier) {
        showToast('Please choose your Knowledge & Age Tier.');
        return;
      }

      state.socket.emit(ARCADE_EVENTS.JOIN_ROOM, {
        roomCode,
        name,
        emoji: state.selectedAvatar,
        tier,
        confirmed18Plus,
      }, (ack) => {
        if (!ack || !ack.ok) {
          if (ack && ack.code === 'AGE_GATE_18_REQUIRED') {
            $('ageGateBox').classList.remove('hidden');
          }
          showToast((ack && ack.error) || 'Could not join room.');
        }
      });
    });

    if ($('joinCodeInput')) {
      $('joinCodeInput').addEventListener('input', () => {
        const val = $('joinCodeInput').value.trim().toUpperCase();
        if (/^[A-Z]{4}$/.test(val)) checkRoomMetaForJoin(val);
        else if ($('ageGateBox')) $('ageGateBox').classList.add('hidden');
      });
    }

    if ($('activeRoomsList')) {
      $('activeRoomsList').addEventListener('click', (ev) => {
        const rejoinBtn = ev.target && typeof ev.target.closest === 'function' ? ev.target.closest('[data-rejoin-room]') : null;
        if (rejoinBtn && state.socket) {
          const roomCode = rejoinBtn.dataset.rejoinRoom;
          const hostToken = rejoinBtn.dataset.rejoinToken || undefined;
          state.socket.emit(ARCADE_EVENTS.RECLAIM_HOST, { roomCode, hostToken }, (ack) => {
            if (!ack || !ack.ok) {
              showToast((ack && ack.error) || 'Could not rejoin room.');
              refreshActiveRooms();
              return;
            }
            state.role = 'host';
            state.roomCode = ack.roomCode;
            if (hostToken) saveHost({ roomCode: ack.roomCode, hostToken });
            showMainScreen('host');
            if (state.publicState) scheduleRender();
            loadRoomQr(ack.roomCode);
          });
          return;
        }
        const closeBtn = ev.target && typeof ev.target.closest === 'function' ? ev.target.closest('[data-close-room]') : null;
        if (closeBtn) {
          closeHostRoom(closeBtn.dataset.closeRoom, closeBtn.dataset.closeToken || undefined);
        }
      });
    }

    const handleCloseCurrentRoom = () => {
      if (!state.roomCode) return;
      const saved = loadSavedHost();
      closeHostRoom(state.roomCode, saved && saved.roomCode === state.roomCode ? saved.hostToken : undefined);
    };
    if ($('hostCloseRoomBtn')) $('hostCloseRoomBtn').addEventListener('click', handleCloseCurrentRoom);
    if ($('opCloseRoomBtn')) $('opCloseRoomBtn').addEventListener('click', handleCloseCurrentRoom);

    $('copyJoinLinkBtn').addEventListener('click', async () => {
      const url = $('hostJoinUrlText').textContent || `${location.origin}/join/${state.roomCode}`;
      try {
        await navigator.clipboard.writeText(url);
        showToast('Join link copied!', true);
      } catch {
        showToast(`Share: ${url}`, true);
      }
    });

    $('hostStartGameBtn').addEventListener('click', () => {
      if (audio && typeof audio.playButtonClack === 'function') audio.playButtonClack();
      state.socket.emit(ARCADE_EVENTS.START_GAME, { roomCode: state.roomCode });
    });

    const opSidebar = $('hostOperatorSidebar');
    if (opSidebar && typeof opSidebar.addEventListener === 'function') {
      opSidebar.addEventListener('click', (ev) => {
        const btn = ev.target && typeof ev.target.closest === 'function' ? ev.target.closest('button') : null;
        if (!btn || btn.disabled || !btn.dataset) return;
        if (btn.dataset.opGame) {
          sendOperatorConfigUpdate({ gameId: btn.dataset.opGame });
        } else if (btn.dataset.opRounds) {
          sendOperatorConfigUpdate({ totalRounds: sanitizeRounds ? sanitizeRounds(btn.dataset.opRounds, 5) : Number(btn.dataset.opRounds) });
        } else if (btn.dataset.opTier) {
          sendOperatorConfigUpdate({ tier: btn.dataset.opTier });
        } else if (btn.dataset.opModifier) {
          sendOperatorConfigUpdate({ modifier: btn.dataset.opModifier });
        } else if (btn.dataset.opMode) {
          sendOperatorConfigUpdate({ mode: btn.dataset.opMode });
        }
      });
    }

    $('hostSeatsGrid').addEventListener('click', (ev) => {
      const btn = ev.target && typeof ev.target.closest === 'function' ? ev.target.closest('[data-kick-seat]') : null;
      if (!btn || !state.socket || !state.roomCode) return;
      state.socket.emit(ARCADE_EVENTS.HOST_ACTION, {
        roomCode: state.roomCode,
        action: { type: 'KICK_SEAT', seatId: btn.dataset.kickSeat },
      });
    });

    $('mcRevealNowBtn').addEventListener('click', () => {
      state.socket.emit(ARCADE_EVENTS.HOST_ACTION, { roomCode: state.roomCode, action: { type: 'REVEAL_NOW' } });
    });

    $('mcNextRoundBtn').addEventListener('click', () => {
      state.passAroundSelectedSeatId = null;
      state.socket.emit(ARCADE_EVENTS.HOST_ACTION, { roomCode: state.roomCode, action: { type: 'NEXT_ROUND' } });
    });

    $('mcEndGameBtn').addEventListener('click', () => {
      state.socket.emit(ARCADE_EVENTS.HOST_ACTION, { roomCode: state.roomCode, action: { type: 'END_GAME' } });
    });

    const returnToLobby = () => {
      state.passAroundSelectedSeatId = null;
      state.socket.emit(ARCADE_EVENTS.HOST_ACTION, { roomCode: state.roomCode, action: { type: 'RETURN_LOBBY' } });
    };
    $('hostReturnLobbyBtn').addEventListener('click', returnToLobby);
    $('playAgainLobbyBtn').addEventListener('click', returnToLobby);

    $('passAroundSeats').addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-pass-seat]');
      if (!btn || btn.disabled) return;
      state.passAroundSelectedSeatId = btn.dataset.passSeat;
      renderHostRoom();
    });

    const submitPassAroundVote = (choice) => {
      if (!state.passAroundSelectedSeatId) return;
      const seatId = state.passAroundSelectedSeatId;
      state.passAroundSelectedSeatId = null;
      state.socket.emit(ARCADE_EVENTS.PLAYER_ACTION, {
        roomCode: state.roomCode,
        seatId,
        action: { type: 'VOTE', choice },
      });
    };
    $('passVoteABtn').addEventListener('click', () => submitPassAroundVote('A'));
    $('passVoteBBtn').addEventListener('click', () => submitPassAroundVote('B'));

    $('playerVoteABtn').addEventListener('click', () => {
      state.socket.emit(ARCADE_EVENTS.PLAYER_ACTION, { roomCode: state.roomCode, action: { type: 'VOTE', choice: 'A' } });
    });
    $('playerVoteBBtn').addEventListener('click', () => {
      state.socket.emit(ARCADE_EVENTS.PLAYER_ACTION, { roomCode: state.roomCode, action: { type: 'VOTE', choice: 'B' } });
    });

    const oocList = $('oocPlayerCardList');
    if (oocList) {
      oocList.addEventListener('click', (ev) => {
        const cardBtn = ev.target && typeof ev.target.closest === 'function' ? ev.target.closest('[data-ooc-card]') : null;
        if (cardBtn && state.privateState && state.privateState.screenMode === 'INPUT') {
          const cardId = cardBtn.dataset.oocCard;
          const pickCount = state.privateState.pickCount === 2 ? 2 : 1;
          const existingIdx = state.oocSelectedCardIds.indexOf(cardId);
          if (existingIdx !== -1) {
            state.oocSelectedCardIds.splice(existingIdx, 1);
          } else if (pickCount === 1) {
            state.oocSelectedCardIds = [cardId];
          } else if (state.oocSelectedCardIds.length < pickCount) {
            state.oocSelectedCardIds.push(cardId);
          }
          renderPlayerRoom();
          return;
        }
        const entryBtn = ev.target && typeof ev.target.closest === 'function' ? ev.target.closest('[data-ooc-entry]') : null;
        if (entryBtn && !entryBtn.disabled && state.privateState && state.privateState.screenMode === 'JUDGE') {
          const entryId = entryBtn.dataset.oocEntry;
          const actionType = state.privateState.mode === 'crowd_vote' ? 'VOTE_ENTRY' : 'PICK_WINNER';
          state.socket.emit(ARCADE_EVENTS.PLAYER_ACTION, {
            roomCode: state.roomCode,
            action: { type: actionType, entryId },
          });
        }
      });
    }

    const oocSubmitBtn = $('oocSubmitCardsBtn');
    if (oocSubmitBtn) {
      oocSubmitBtn.addEventListener('click', () => {
        if (!state.privateState || state.privateState.screenMode !== 'INPUT') return;
        const pickCount = state.privateState.pickCount === 2 ? 2 : 1;
        if (state.oocSelectedCardIds.length !== pickCount) return;
        const cardIds = state.oocSelectedCardIds.slice();
        state.oocSelectedCardIds = [];
        state.socket.emit(ARCADE_EVENTS.PLAYER_ACTION, {
          roomCode: state.roomCode,
          action: { type: 'SUBMIT_CARDS', cardIds },
        });
      });
    }

    wireBuzzerBlitzEvents();
  }

  function wireBuzzerBlitzEvents() {

    if ($('bbGridWrap')) {
      $('bbGridWrap').addEventListener('click', (ev) => {
        const cell = ev.target && typeof ev.target.closest === 'function' ? ev.target.closest('[data-bb-cat]') : null;
        if (!cell || !state.socket || !state.roomCode) return;
        state.socket.emit(ARCADE_EVENTS.HOST_ACTION, {
          roomCode: state.roomCode,
          action: {
            type: 'SELECT_CLUE',
            categoryIndex: Number(cell.dataset.bbCat),
            clueIndex: Number(cell.dataset.bbClue),
          },
        });
      });
    }
    if ($('bbMcOpenBuzzBtn')) {
      $('bbMcOpenBuzzBtn').addEventListener('click', () => {
        if (!state.socket || !state.roomCode) return;
        state.socket.emit(ARCADE_EVENTS.HOST_ACTION, { roomCode: state.roomCode, action: { type: 'OPEN_BUZZ' } });
      });
    }
    if ($('bbMcJudgeCorrectBtn')) {
      $('bbMcJudgeCorrectBtn').addEventListener('click', () => {
        if (!state.socket || !state.roomCode) return;
        state.socket.emit(ARCADE_EVENTS.HOST_ACTION, { roomCode: state.roomCode, action: { type: 'JUDGE_ANSWER', correct: true } });
      });
    }
    if ($('bbMcJudgeWrongBtn')) {
      $('bbMcJudgeWrongBtn').addEventListener('click', () => {
        if (!state.socket || !state.roomCode) return;
        state.socket.emit(ARCADE_EVENTS.HOST_ACTION, { roomCode: state.roomCode, action: { type: 'JUDGE_ANSWER', correct: false } });
      });
    }
    if ($('bbMcRevealBtn')) {
      $('bbMcRevealBtn').addEventListener('click', () => {
        if (!state.socket || !state.roomCode) return;
        state.socket.emit(ARCADE_EVENTS.HOST_ACTION, { roomCode: state.roomCode, action: { type: 'REVEAL_CLUE' } });
      });
    }
    if ($('bbMcBackBoardBtn')) {
      $('bbMcBackBoardBtn').addEventListener('click', () => {
        if (!state.socket || !state.roomCode) return;
        state.socket.emit(ARCADE_EVENTS.HOST_ACTION, { roomCode: state.roomCode, action: { type: 'RETURN_TO_BOARD' } });
      });
    }
    if ($('bbMcEndGameBtn')) {
      $('bbMcEndGameBtn').addEventListener('click', () => {
        if (!state.socket || !state.roomCode) return;
        state.socket.emit(ARCADE_EVENTS.HOST_ACTION, { roomCode: state.roomCode, action: { type: 'END_GAME' } });
      });
    }
    if ($('bbPhonePickWrap')) {
      $('bbPhonePickWrap').addEventListener('click', (ev) => {
        const btn = ev.target && typeof ev.target.closest === 'function' ? ev.target.closest('[data-bb-pick-cat]') : null;
        if (!btn || !state.socket || !state.roomCode) return;
        state.socket.emit(ARCADE_EVENTS.PLAYER_ACTION, {
          roomCode: state.roomCode,
          action: {
            type: 'SELECT_CLUE',
            categoryIndex: Number(btn.dataset.bbPickCat),
            clueIndex: Number(btn.dataset.bbPickClue),
          },
        });
      });
    }
    if ($('bbPhoneWagerWrap')) {
      $('bbPhoneWagerWrap').addEventListener('submit', (ev) => {
        ev.preventDefault();
        if (!state.socket || !state.roomCode) return;
        state.socket.emit(ARCADE_EVENTS.PLAYER_ACTION, {
          roomCode: state.roomCode,
          action: { type: 'SUBMIT_WAGER', amount: Number($('bbWagerInput').value) },
        });
      });
    }
    if ($('bbBuzzBtn')) {
      $('bbBuzzBtn').addEventListener('click', () => {
        if (!state.socket || !state.roomCode) return;
        const nonce = $('bbBuzzBtn').dataset.buzzNonce || undefined;
        state.socket.emit(ARCADE_EVENTS.PLAYER_ACTION, {
          roomCode: state.roomCode,
          action: { type: 'BUZZ', nonce },
        });
      });
    }
    if ($('bbHintBtn')) {
      $('bbHintBtn').addEventListener('click', () => {
        if (!state.socket || !state.roomCode) return;
        state.socket.emit(ARCADE_EVENTS.PLAYER_ACTION, {
          roomCode: state.roomCode,
          action: { type: 'USE_HINT' },
        });
      });
    }
    if ($('bbPhoneFriendBtn')) {
      $('bbPhoneFriendBtn').addEventListener('click', () => {
        if (!state.socket || !state.roomCode || !state.privateState) return;
        const helpers = state.privateState.helperChoices || [];
        if (helpers.length === 0) return;
        state.socket.emit(ARCADE_EVENTS.PLAYER_ACTION, {
          roomCode: state.roomCode,
          action: { type: 'PHONE_A_FRIEND', helperSeatId: helpers[0].seatId },
        });
      });
    }
    if ($('bbPhoneAnswerWrap')) {
      $('bbPhoneAnswerWrap').addEventListener('submit', (ev) => {
        ev.preventDefault();
        if (!state.socket || !state.roomCode) return;
        const text = $('bbAnswerInput').value.trim();
        if (!text) return;
        $('bbAnswerInput').value = '';
        state.socket.emit(ARCADE_EVENTS.PLAYER_ACTION, {
          roomCode: state.roomCode,
          action: { type: 'SUBMIT_ANSWER', text },
        });
      });
    }

    // Don't Say It! Host MC & Player controls
    const emitHostDsi = (type) => {
      if (!state.socket || !state.roomCode) return;
      if (audio && typeof audio.playButtonClack === 'function') audio.playButtonClack();
      state.socket.emit(ARCADE_EVENTS.HOST_ACTION, { roomCode: state.roomCode, action: { type } });
    };
    const emitPlayerDsi = (type) => {
      if (!state.socket || !state.roomCode) return;
      if (type === 'ACTIVATE_JJ' && audio && typeof audio.playJJStinger === 'function') audio.playJJStinger();
      else if (audio && typeof audio.playButtonClack === 'function') audio.playButtonClack();
      state.socket.emit(ARCADE_EVENTS.PLAYER_ACTION, { roomCode: state.roomCode, action: { type } });
    };
    const bindDsiActions = (entries, fn) => {
      entries.forEach(([id, actionType]) => {
        const el = $(id);
        if (el) el.addEventListener('click', () => fn(actionType));
      });
    };
    bindDsiActions([
      ['dsiMcStartBtn', 'START_TURN'],
      ['dsiMcJjBtn', 'ACTIVATE_JJ'],
      ['dsiMcCorrectBtn', 'CORRECT'],
      ['dsiMcBuzzBtn', 'BUZZ'],
      ['dsiMcSkipBtn', 'SKIP'],
      ['dsiMcEndTurnBtn', 'END_TURN'],
      ['dsiMcNextTurnBtn', 'NEXT_TURN'],
      ['dsiMcEndGameBtn', 'END_GAME'],
    ], emitHostDsi);
    bindDsiActions([
      ['dsiPlayerStartBtn', 'START_TURN'],
      ['dsiPlayerJjBtn', 'ACTIVATE_JJ'],
      ['dsiPlayerCorrectBtn', 'CORRECT'],
      ['dsiPlayerSkipBtn', 'SKIP'],
      ['dsiPlayerBuzzBtn', 'BUZZ'],
    ], emitPlayerDsi);
  }

  function initFromRoute() {
    const match = location.pathname.match(/^\/join\/([a-zA-Z]{4})\/?$/);
    if (match) {
      const code = match[1].toUpperCase();
      $('joinCodeInput').value = code;
      switchEntryTab('join');
      $('joinNameInput').focus();
      checkRoomMetaForJoin(code);
    } else if (location.hash === '#join') {
      switchEntryTab('join');
    } else {
      switchEntryTab('host');
    }

    if (stageMod && typeof stageMod.createStageController === 'function') {
      stageCtrl = stageMod.createStageController({
        document,
        audio,
        canReturnToFloor: () => state.role === null || (state.role === 'host' && (!state.publicState || state.publicState.status === 'LOBBY')),
        onNavigateNav: (tab) => {
          if (state.role === 'host' && (!state.publicState || state.publicState.status === 'LOBBY')) {
            showMainScreen('entry');
          }
          switchEntryTab(tab === 'join' ? 'join' : 'host');
        },
        onEnterCabinet: (cabinetId) => {
          if (cabinetId === 'wedge_wars') {
            if (state.authInfo && state.authInfo.cloudMode) {
              showToast('Wedge Wars TV is LAN-only in cloud mode — launch Split Decision or try /demo!');
              showMainScreen('entry');
              switchEntryTab('host');
              return;
            }
            if (typeof location !== 'undefined' && location.assign) {
              location.assign('/wedge-wars/tv');
            }
            return;
          }
          const gameMap = {
            would_you_rather: 'would_you_rather',
            buzzer_blitz: 'jeopardy',
            out_of_context: 'out_of_context',
            dont_say_it: 'dont_say_it',
          };
          const mappedGame = gameMap[cabinetId] || 'would_you_rather';
          if (state.role === 'host' && (!state.publicState || state.publicState.status === 'LOBBY')) {
            showMainScreen('entry');
          }
          $('launchGameSelect').value = mappedGame;
          updateLaunchModeOptions();
          switchEntryTab('host');
        },
      });
      stageCtrl.init({
        pathname: location.pathname || '',
        hash: location.hash || '',
        hasSavedHost: Boolean(loadSavedHost()),
        hasSavedSeat: Boolean(loadSavedSeat()),
      });
    }
  }

  populateSelects();
  wireEvents();
  initFromRoute();
  refreshAuthStatus();
  connectSocket();
})();
