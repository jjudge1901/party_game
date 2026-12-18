/* ============================================================
   GameArcade — Zero-Build Client Controller (/arcade & /join/:code)
   Connects to isolated /arcade Socket.IO namespace and renders
   publicBoardState, privatePlayerState ("LOOK UP!" lock), and
   mcControlState without inline scripts.
   ============================================================ */
(function () {
  'use strict';

  const cfg = window.ArcadeConfig;
  const {
    KNOWLEDGE_TIERS,
    CONTENT_MODIFIERS,
    TOPOLOGIES,
    ARCADE_EVENTS,
    AVATAR_CHOICES,
    canEnableSpicy,
    escapeHtml,
  } = cfg;

  const $ = (id) => document.getElementById(id);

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
  };

  function showToast(message, isOk = false) {
    const el = $('toastBanner');
    el.textContent = message;
    el.classList.toggle('toast-ok', isOk);
    el.classList.remove('hidden');
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => el.classList.add('hidden'), 4500);
  }

  function populateSelects() {
    const tierOptions = Object.values(KNOWLEDGE_TIERS)
      .map((t) => `<option value="${t.id}">${escapeHtml(t.label)} (${escapeHtml(t.ageHint)})</option>`)
      .join('');
    $('joinTierSelect').innerHTML = tierOptions;
    $('launchTierSelect').innerHTML = tierOptions;
    $('profileTierSelect').innerHTML = tierOptions;
    $('joinTierSelect').value = 'adult_standard';
    $('launchTierSelect').value = 'adult_standard';
    $('profileTierSelect').value = 'family_5_12';

    $('launchTopologySelect').innerHTML = Object.values(TOPOLOGIES)
      .filter((t) => t.id !== 'car_mode') // Car Mode ships in Slice 4
      .map((t) => `<option value="${t.id}">${escapeHtml(t.label)}</option>`)
      .join('');

    $('launchModifierSelect').innerHTML = Object.values(CONTENT_MODIFIERS)
      .map((m) => `<option value="${m.id}">${escapeHtml(m.label)}</option>`)
      .join('');

    const avatarGrid = $('joinAvatarGrid');
    avatarGrid.innerHTML = AVATAR_CHOICES.map((emoji, idx) => (
      `<button type="button" class="avatar-btn${idx === 0 ? ' selected' : ''}" data-emoji="${emoji}" aria-label="Avatar ${emoji}">${emoji}</button>`
    )).join('');

    avatarGrid.addEventListener('click', (ev) => {
      const btn = ev.target.closest('.avatar-btn');
      if (!btn) return;
      state.selectedAvatar = btn.dataset.emoji;
      avatarGrid.querySelectorAll('.avatar-btn').forEach((b) => b.classList.toggle('selected', b === btn));
    });

    updateSpicyOptionAvailability();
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
    $('tabJoinBtn').classList.toggle('active', isJoin);
    $('tabHostBtn').classList.toggle('active', !isJoin);
    $('tabJoinBtn').setAttribute('aria-selected', String(isJoin));
    $('tabHostBtn').setAttribute('aria-selected', String(!isJoin));
    $('joinPanel').classList.toggle('hidden', !isJoin);
    $('hostPanel').classList.toggle('hidden', isJoin);
  }

  function showMainScreen(name) {
    $('entryScreen').classList.toggle('hidden', name !== 'entry');
    $('hostRoomScreen').classList.toggle('hidden', name !== 'host');
    $('playerRoomScreen').classList.toggle('hidden', name !== 'player');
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
    if (signedIn) {
      $('hostAccountBtn').textContent = `👤 ${info.host.username}`;
    }

    $('hostAuthCard').classList.toggle('hidden', signedIn);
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
    } catch {
      // Offline or startup race
    }
  }

  let renderScheduled = false;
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
    });
  }

  function connectSocket() {
    if (state.socket) {
      state.socket.disconnect();
    }
    const socket = window.io('/arcade', { transports: ['websocket', 'polling'] });
    state.socket = socket;

    socket.on('connect', () => {
      const pill = $('connectionPill');
      pill.textContent = 'Connected';
      pill.className = 'status-pill status-online';

      // Auto-rejoin if this player tab has an active seat token
      const saved = loadSavedSeat();
      if (state.role === 'player' && saved) {
        socket.emit(ARCADE_EVENTS.REJOIN_ROOM, saved);
      }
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

  function saveSeat(seat) {
    try {
      sessionStorage.setItem('arcade_seat', JSON.stringify(seat));
    } catch { /* ignore */ }
  }

  function loadSavedSeat() {
    try {
      const raw = sessionStorage.getItem('arcade_seat');
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  async function loadRoomQr(roomCode) {
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(roomCode)}/qr`);
      if (!res.ok) return;
      const data = await res.json();
      const img = $('hostQrImg');
      img.src = data.qrDataUrl;
      img.classList.remove('hidden');
      $('hostJoinUrlText').textContent = data.joinUrl;
    } catch { /* ignore */ }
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

    $('hostLobbyStage').classList.toggle('hidden', !inLobby);
    $('hostGameStage').classList.toggle('hidden', !inGame);
    $('hostGameOverStage').classList.toggle('hidden', !isGameOver);
    $('hostReturnLobbyBtn').classList.toggle('hidden', inLobby);

    if (inLobby) {
      $('hostSeatCount').textContent = String(pub.seats.length);
      $('hostStartGameBtn').disabled = !(mc && mc.canStart);
      if (pub.seats.length === 0) {
        $('hostSeatsGrid').innerHTML = '<div class="muted">Waiting for players to join with code <strong>' + escapeHtml(pub.roomCode) + '</strong>...</div>';
      } else {
        $('hostSeatsGrid').innerHTML = pub.seats.map((s) => (
          `<div class="seat-card">
            <div class="seat-emoji">${escapeHtml(s.emoji)}</div>
            <div class="seat-name">${escapeHtml(s.name)}</div>
            <div class="seat-tier">${escapeHtml((KNOWLEDGE_TIERS[s.tier] || {}).shortLabel || s.tier)}${s.connected ? '' : ' · offline'}</div>
          </div>`
        )).join('');
      }
      return;
    }

    if (isGameOver && pub.game) {
      $('hostLeaderboardList').innerHTML = pub.game.leaderboard.map((row, idx) => (
        `<div class="leader-row">
          <span><strong>#${idx + 1}</strong> ${escapeHtml(row.emoji)} ${escapeHtml(row.name)}</span>
          <strong>${row.score} pts</strong>
        </div>`
      )).join('');
      return;
    }

    if (inGame && pub.game) {
      const g = pub.game;
      $('boardCategoryBadge').textContent = g.prompt ? g.prompt.category : 'Dilemma';
      $('boardRoundBadge').textContent = `Round ${g.roundNumber} / ${g.totalRounds}`;
      $('boardProgressBadge').textContent = `${g.lockedCount} / ${g.totalSeats} Locked In`;

      const spotBanner = $('boardSpotlightBanner');
      if (g.mode === 'predict_spotlight' && g.spotlightSeat) {
        spotBanner.textContent = `🌟 SPOTLIGHT: Predict what ${g.spotlightSeat.emoji} ${g.spotlightSeat.name} will choose!`;
        spotBanner.classList.remove('hidden');
      } else {
        spotBanner.classList.add('hidden');
      }

      $('boardOptionA').textContent = g.prompt ? g.prompt.optionA : '';
      $('boardOptionB').textContent = g.prompt ? g.prompt.optionB : '';

      const isReveal = g.phase === 'REVEAL_DEBATE' && g.reveal;
      $('boardRevealBarA').classList.toggle('hidden', !isReveal);
      $('boardRevealBarB').classList.toggle('hidden', !isReveal);
      $('boardRevealCallout').classList.toggle('hidden', !isReveal);

      if (isReveal) {
        const seatLookup = new Map(pub.seats.map((s) => [s.seatId, s]));
        $('meterFillA').style.width = `${g.reveal.pctA}%`;
        $('meterFillB').style.width = `${g.reveal.pctB}%`;
        $('meterPctA').textContent = `${g.reveal.pctA}%`;
        $('meterPctB').textContent = `${g.reveal.pctB}%`;

        const renderChips = (ids) => ids.map((id) => {
          const s = seatLookup.get(id);
          return s ? `<span class="voter-chip">${escapeHtml(s.emoji)} ${escapeHtml(s.name)}</span>` : '';
        }).join('');
        $('votersA').innerHTML = renderChips(g.reveal.votesA);
        $('votersB').innerHTML = renderChips(g.reveal.votesB);

        $('revealHeadline').textContent = g.reveal.headline;
        $('revealDebateTip').textContent = g.reveal.debatePrompt;
      }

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

      // MC Controls
      if (mc && mc.game) {
        $('mcRevealNowBtn').classList.toggle('hidden', !mc.game.canRevealNow);
        $('mcNextRoundBtn').classList.toggle('hidden', !mc.game.canAdvance);
        $('mcNextRoundBtn').textContent = `${mc.game.nextLabel} →`;
      }
    }
  }

  function renderPlayerRoom() {
    const pub = state.publicState;
    const priv = state.privateState;
    if (!priv) return;

    // Update score badge from public leaderboard if present
    if (pub && pub.game && Array.isArray(pub.game.leaderboard)) {
      const me = pub.game.leaderboard.find((entry) => entry.seatId === state.seatId);
      if (me) $('playerScorePill').textContent = `${me.score} pts`;
    }

    // Airport topology compact shared top strip
    const isAirport = pub && pub.topology === 'airport';
    $('airportTopStrip').classList.toggle('hidden', !isAirport);
    if (isAirport && pub) {
      if (pub.game) {
        $('airportRoundPill').textContent = `Round ${pub.game.roundNumber}/${pub.game.totalRounds}`;
        $('airportStatusText').textContent = `${pub.game.lockedCount}/${pub.game.totalSeats} voted`;
        if (pub.game.reveal) {
          $('airportBoardSummary').textContent = `${pub.game.reveal.headline} — A: ${pub.game.reveal.pctA}% vs B: ${pub.game.reveal.pctB}%`;
        } else if (pub.game.prompt) {
          $('airportBoardSummary').textContent = `${pub.game.prompt.category}: Pick A or B below.`;
        }
      } else {
        $('airportRoundPill').textContent = `Lobby (${pub.seats.length} seated)`;
        $('airportStatusText').textContent = 'Phones-Only Airport Mode';
        $('airportBoardSummary').textContent = 'Waiting for Host to launch the game.';
      }
    }

    const isLookUp = priv.screenMode === 'LOOK_UP';
    const isInput = priv.screenMode === 'INPUT';

    $('lookUpScreen').classList.toggle('hidden', !isLookUp);
    $('playerInputCard').classList.toggle('hidden', !isInput);
    $('playerStatusCard').classList.toggle('hidden', isLookUp || isInput);

    if (isLookUp) {
      $('lookUpMessage').textContent = priv.message || 'Watch the shared screen!';
      const badge = $('lookUpBadge');
      if (priv.myVote) {
        badge.textContent = `Locked in Option ${priv.myVote}${priv.myPointsEarned ? ` · +${priv.myPointsEarned} pts!` : ''}`;
        badge.classList.remove('hidden');
      } else {
        badge.classList.add('hidden');
      }
      return;
    }

    if (isInput) {
      $('playerInstruction').textContent = priv.instruction || 'Tap your choice!';
      $('playerOptionAText').textContent = priv.optionA || '';
      $('playerOptionBText').textContent = priv.optionB || '';
      return;
    }

    // Non-Living-Room status / reveal summary
    if (priv.phase === 'GAME_OVER') {
      $('playerStatusHeading').textContent = `Game Over — #${priv.myRank || '-'} Place!`;
      $('playerStatusBody').textContent = `Final score: ${priv.myScore || 0} pts.`;
    } else if (priv.phase === 'REVEAL_DEBATE') {
      $('playerStatusHeading').textContent = priv.myVote ? `You picked Option ${priv.myVote}` : 'Round Revealed!';
      $('playerStatusBody').textContent = priv.myPointsEarned
        ? `You earned +${priv.myPointsEarned} pts this round!`
        : 'Debate your pick before the next dilemma.';
    } else {
      $('playerStatusHeading').textContent = priv.myVote ? `Option ${priv.myVote} Locked In ✓` : 'Seated in Lobby ✓';
      $('playerStatusBody').textContent = priv.message || 'Waiting for the room...';
    }
  }

  function wireEvents() {
    $('tabJoinBtn').addEventListener('click', () => switchEntryTab('join'));
    $('tabHostBtn').addEventListener('click', () => switchEntryTab('host'));
    $('launchTierSelect').addEventListener('change', updateSpicyOptionAvailability);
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
        const data = await res.json();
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
        totalRounds: Number($('launchRoundsSelect').value),
      }, (ack) => {
        if (!ack || !ack.ok) {
          showToast((ack && ack.error) || 'Could not create room.');
          return;
        }
        state.role = 'host';
        state.roomCode = ack.roomCode;
        showMainScreen('host');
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
      state.socket.emit(ARCADE_EVENTS.START_GAME, { roomCode: state.roomCode });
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
  }

  function initFromRoute() {
    const match = location.pathname.match(/^\/join\/([a-zA-Z]{4})\/?$/);
    if (match) {
      $('joinCodeInput').value = match[1].toUpperCase();
      switchEntryTab('join');
      $('joinNameInput').focus();
    } else {
      switchEntryTab('host');
    }
  }

  populateSelects();
  wireEvents();
  initFromRoute();
  refreshAuthStatus();
  connectSocket();
})();
