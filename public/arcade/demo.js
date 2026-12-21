/* ============================================================
   GameArcade — Portfolio /demo Split-Screen Client (A1)
   Opens TWO real Socket.IO clients to io('/arcade') — one TV
   Host display and one simulated Player Phone — plus a live
   3-channel "Under the Hood" state inspector.
   ============================================================ */
(function () {
  'use strict';

  const { ARCADE_EVENTS, escapeHtml, DJ_PREF_KEYS, readLocalPref, writeLocalPref } = window.ArcadeConfig;
  const renderer = window.WyrRenderer;
  const audio = window.ArcadeAudio || null;
  const $ = (id) => document.getElementById(id);

  const THEME_KEY = (DJ_PREF_KEYS && DJ_PREF_KEYS.theme) || 'dj_theme';
  const LITE_KEY = (DJ_PREF_KEYS && DJ_PREF_KEYS.lite) || 'dj_lite';

  const state = {
    sessionSeq: 0,
    tvSocket: null,
    phoneSocket: null,
    roomCode: null,
    humanSeatId: null,
    publicState: null,
    privateState: null,
    mcState: null,
    latestInspectorEvent: null,
    packetCount: 0,
    eventLog: [],
    theme: 'analog',
    lite: false,
    lastRevealKey: null,
    lastPhase: null,
  };

  function applyTheme(nextTheme) {
    state.theme = nextTheme === 'pixel' ? 'pixel' : 'analog';
    if (document.documentElement && typeof document.documentElement.setAttribute === 'function') {
      document.documentElement.setAttribute('data-theme', state.theme);
    }
    writeLocalPref(window, THEME_KEY, state.theme);
    const btn = $('demoThemeToggleBtn');
    if (btn) {
      btn.textContent = state.theme === 'pixel' ? 'STYLE B' : 'STYLE A';
      btn.setAttribute('aria-pressed', String(state.theme === 'pixel'));
      btn.classList.toggle('active', state.theme === 'pixel');
    }
  }

  function applyLite(nextLite) {
    state.lite = Boolean(nextLite);
    if (document.documentElement && typeof document.documentElement.setAttribute === 'function') {
      document.documentElement.setAttribute('data-lite', String(state.lite));
    }
    writeLocalPref(window, LITE_KEY, String(state.lite));
    const btn = $('demoLiteToggleBtn');
    if (btn) {
      btn.textContent = state.lite ? 'LITE ON' : 'LITE';
      btn.setAttribute('aria-pressed', String(state.lite));
      btn.classList.toggle('active', state.lite);
    }
  }

  function syncSoundButton() {
    const btn = $('demoSoundToggleBtn');
    if (!btn) return;
    const on = Boolean(audio && typeof audio.isEnabled === 'function' && audio.isEnabled());
    btn.textContent = on ? 'SOUND ON' : 'SOUND OFF';
    btn.setAttribute('aria-pressed', String(on));
    btn.classList.toggle('active', on);
  }

  function initThemeAndAudioControls() {
    const savedTheme = readLocalPref(window, THEME_KEY, 'analog');
    const savedLite = readLocalPref(window, LITE_KEY, 'false');
    applyTheme(savedTheme === 'pixel' ? 'pixel' : 'analog');
    applyLite(savedLite === 'true');
    syncSoundButton();
  }

  let pendingTvRender = false;
  let pendingPhoneRender = false;
  let demoRenderQueued = false;
  let demoCountdownInterval = null;

  function syncDemoCountdownLoop() {
    const endsAt = state.publicState && state.publicState.game && state.publicState.game.phaseEndsAt;
    if (typeof endsAt !== 'number') {
      if (demoCountdownInterval && typeof clearInterval === 'function') {
        clearInterval(demoCountdownInterval);
        demoCountdownInterval = null;
      }
      return;
    }
    if (!demoCountdownInterval && typeof setInterval === 'function') {
      demoCountdownInterval = setInterval(() => {
        const activeEndsAt = state.publicState && state.publicState.game && state.publicState.game.phaseEndsAt;
        if (typeof activeEndsAt !== 'number') {
          clearInterval(demoCountdownInterval);
          demoCountdownInterval = null;
          return;
        }
        if (typeof renderer.renderCountdownBadge === 'function') {
          renderer.renderCountdownBadge($('demoTimerPill'), activeEndsAt);
          const phoneEndsAt = state.privateState && state.privateState.screenMode === 'INPUT' ? state.privateState.phaseEndsAt : null;
          renderer.renderCountdownBadge($('demoPhoneTimer'), phoneEndsAt);
        }
      }, 250);
    }
  }

  function scheduleDemoRender(tvDirty, phoneDirty) {
    if (tvDirty) pendingTvRender = true;
    if (phoneDirty) pendingPhoneRender = true;
    if (demoRenderQueued) return;
    demoRenderQueued = true;
    Promise.resolve().then(() => {
      demoRenderQueued = false;
      const runTv = pendingTvRender;
      const runPhone = pendingPhoneRender;
      pendingTvRender = false;
      pendingPhoneRender = false;
      if (runTv) renderTv();
      if (runPhone) renderPhone();
      syncDemoCountdownLoop();
    });
  }

  function disconnectBoth() {
    if (state.phoneSocket) {
      if (typeof state.phoneSocket.removeAllListeners === 'function') state.phoneSocket.removeAllListeners();
      state.phoneSocket.disconnect();
      state.phoneSocket = null;
    }
    if (state.tvSocket) {
      if (typeof state.tvSocket.removeAllListeners === 'function') state.tvSocket.removeAllListeners();
      state.tvSocket.disconnect();
      state.tvSocket = null;
    }
  }

  function showDemoError(message) {
    const msg = message || 'Unable to launch demo sandbox. Click New Room to retry.';
    if (demoCountdownInterval && typeof clearInterval === 'function') {
      clearInterval(demoCountdownInterval);
      demoCountdownInterval = null;
    }
    state.roomCode = null;
    state.humanSeatId = null;
    state.publicState = null;
    state.privateState = null;
    state.mcState = null;
    if ($('tvPlayArea')) $('tvPlayArea').classList.remove('hidden');
    if ($('tvGameOverArea')) $('tvGameOverArea').classList.add('hidden');
    if ($('demoRoomCode')) $('demoRoomCode').textContent = '----';
    if ($('demoRoundPill')) $('demoRoundPill').textContent = 'Sandbox Paused';
    if ($('demoLockPill')) $('demoLockPill').textContent = 'Offline';
    if ($('demoTimerPill')) $('demoTimerPill').classList.add('hidden');
    if ($('demoPhoneTimer')) $('demoPhoneTimer').classList.add('hidden');
    if ($('tvSpotlightBanner')) $('tvSpotlightBanner').classList.add('hidden');
    if ($('tvJjRevealCue')) $('tvJjRevealCue').classList.add('hidden');
    if ($('tvRevealBarA')) $('tvRevealBarA').classList.add('hidden');
    if ($('tvRevealBarB')) $('tvRevealBarB').classList.add('hidden');
    if ($('tvRevealCallout')) $('tvRevealCallout').classList.add('hidden');
    if ($('tvVotersA')) $('tvVotersA').innerHTML = '';
    if ($('tvVotersB')) $('tvVotersB').innerHTML = '';
    if ($('tvRosterRow')) $('tvRosterRow').innerHTML = '';
    if ($('demoRevealBtn')) $('demoRevealBtn').classList.add('hidden');
    if ($('demoNextBtn')) $('demoNextBtn').classList.add('hidden');
    if ($('demoAirportStrip')) $('demoAirportStrip').classList.add('hidden');
    $('tvOptionA').textContent = msg;
    $('tvOptionB').textContent = 'Click ↻ New Room to retry.';
    $('demoPhoneInput').classList.add('hidden');
    $('demoPhoneLookUp').classList.add('hidden');
    $('demoPhoneStatus').classList.remove('hidden');
    $('demoPhoneStatusHead').textContent = 'Sandbox Unavailable';
    $('demoPhoneStatusBody').textContent = msg;
  }

  function renderTv() {
    const pub = state.publicState;
    const mc = state.mcState;
    if (!pub) return;

    $('demoRoomCode').textContent = pub.roomCode || '----';
    const g = pub.game;
    const isGameOver = Boolean(g && g.phase === 'GAME_OVER');

    $('tvPlayArea').classList.toggle('hidden', isGameOver);
    $('tvGameOverArea').classList.toggle('hidden', !isGameOver);

    const prevPhase = state.lastPhase;
    state.lastPhase = g ? g.phase : null;

    if (isGameOver) {
      if (prevPhase !== 'GAME_OVER' && audio && typeof audio.playHighScoreArpeggio === 'function') {
        audio.playHighScoreArpeggio();
      }
      if ($('tvSpotlightBanner')) $('tvSpotlightBanner').classList.add('hidden');
      if ($('tvJjRevealCue')) $('tvJjRevealCue').classList.add('hidden');
      if (typeof renderer.renderPlayerSidebarHtml === 'function') {
        $('tvRosterRow').innerHTML = renderer.renderPlayerSidebarHtml(pub.seats, [], g.leaderboard, escapeHtml, 'FINAL');
      }
      $('tvFinalBoard').innerHTML = renderer.renderLeaderboardHtml(g.leaderboard, escapeHtml);
      $('demoRevealBtn').classList.add('hidden');
      $('demoNextBtn').classList.add('hidden');
      return;
    }

    if (!g) return;

    if (g.phase === 'REVEAL_DEBATE' && g.reveal) {
      const revealKey = `${g.roundNumber}:${g.phase}`;
      if (state.lastRevealKey !== revealKey) {
        state.lastRevealKey = revealKey;
        if (audio && typeof audio.playJJStinger === 'function') {
          audio.playJJStinger();
        }
      }
    }

    if (typeof renderer.renderPlayerSidebarHtml === 'function') {
      $('tvRosterRow').innerHTML = renderer.renderPlayerSidebarHtml(
        pub.seats,
        g.lockedSeatIds,
        g.leaderboard,
        escapeHtml
      );
    } else {
      const lockedSet = new Set(g.lockedSeatIds || []);
      $('tvRosterRow').innerHTML = (pub.seats || []).map((s) => {
        const isLocked = lockedSet.has(s.seatId);
        return `<span class="roster-pill${isLocked ? ' locked' : ''}">${escapeHtml(s.emoji)} ${escapeHtml(s.name)}${isLocked ? ' ✓' : ''}</span>`;
      }).join('');
    }

    renderer.renderWyrBoard({
      pub,
      mc,
      escapeHtml,
      els: {
        categoryBadge: $('tvCategoryBadge'),
        roundBadge: $('demoRoundPill'),
        timerBadge: $('demoTimerPill'),
        progressBadge: $('demoLockPill'),
        progressSuffix: 'Locked',
        spotlightBanner: $('tvSpotlightBanner'),
        jjRevealCue: $('tvJjRevealCue'),
        optionA: $('tvOptionA'),
        optionB: $('tvOptionB'),
        revealBarA: $('tvRevealBarA'),
        revealBarB: $('tvRevealBarB'),
        revealCallout: $('tvRevealCallout'),
        meterFillA: $('tvMeterFillA'),
        meterFillB: $('tvMeterFillB'),
        meterPctA: $('tvMeterPctA'),
        meterPctB: $('tvMeterPctB'),
        votersA: $('tvVotersA'),
        votersB: $('tvVotersB'),
        revealHeadline: $('tvRevealHeadline'),
        revealTip: $('tvRevealTip'),
        revealBtn: $('demoRevealBtn'),
        nextBtn: $('demoNextBtn'),
      },
    });
  }

  function renderPhone() {
    renderer.renderWyrPhone({
      pub: state.publicState,
      priv: state.privateState,
      seatId: state.humanSeatId,
      els: {
        scorePill: $('demoPhoneScore'),
        airportStrip: $('demoAirportStrip'),
        airportRound: $('demoAirportRound'),
        airportStatus: $('demoAirportStatus'),
        airportSummary: $('demoAirportSummary'),
        inputWrap: $('demoPhoneInput'),
        lookUpWrap: $('demoPhoneLookUp'),
        statusWrap: $('demoPhoneStatus'),
        instruction: $('demoPhonePrompt'),
        timerBadge: $('demoPhoneTimer'),
        optA: $('demoPhoneOptA'),
        optB: $('demoPhoneOptB'),
        lookUpMsg: $('demoLookUpMsg'),
        lookUpBadge: $('demoLookUpBadge'),
        statusHead: $('demoPhoneStatusHead'),
        statusBody: $('demoPhoneStatusBody'),
      },
    });
  }

  function renderInspectorJson(ev) {
    if (!ev) return;
    $('jsonPublic').textContent = JSON.stringify(ev.publicBoardState, null, 2);
    $('jsonPrivate').textContent = JSON.stringify(ev.privatePlayerState, null, 2);
    $('jsonMc').textContent = JSON.stringify(ev.mcControlState, null, 2);

    const assertions = ev.securityAssertions || {};
    const leakPill = $('assertNoLeakPill');
    leakPill.textContent = assertions.zeroUnrevealedVotesInPublic
      ? '✓ 0 unrevealed votes in publicBoardState'
      : '⚠ Unexpected vote field in publicBoardState';
    leakPill.className = `assert-pill ${assertions.zeroUnrevealedVotesInPublic ? 'assert-pass' : ''}`;

    const lookUpPill = $('assertLookUpPill');
    lookUpPill.textContent = assertions.lookUpLockActive ? '👀 LOOK UP Lock: ACTIVE' : '📱 Phone Input: ACTIVE';
    lookUpPill.className = `assert-pill ${assertions.lookUpLockActive ? 'assert-active' : ''}`;

    $('inspectorEventLog').innerHTML = state.eventLog
      .map((entry) => `<span class="event-chip">${escapeHtml(entry)}</span>`)
      .join('');
  }

  function renderInspector(ev) {
    state.packetCount += 1;
    state.latestInspectorEvent = ev;
    $('packetCounterBadge').textContent = String(state.packetCount);

    const timeStr = new Date(ev.timestamp || Date.now()).toTimeString().slice(0, 8);
    state.eventLog.unshift(`[${timeStr}] ${ev.phase}`);
    state.eventLog = state.eventLog.slice(0, 8);

    const drawer = $('inspectorDrawer');
    if (!drawer || !drawer.classList.contains('hidden')) {
      renderInspectorJson(ev);
    }
  }

  function resetSessionViewState() {
    state.roomCode = null;
    state.humanSeatId = null;
    state.publicState = null;
    state.privateState = null;
    state.mcState = null;
    state.latestInspectorEvent = null;
    state.packetCount = 0;
    state.eventLog = [];
    state.lastRevealKey = null;
    state.lastPhase = null;
    $('packetCounterBadge').textContent = '0';
  }

  function syncDemoCalloutCopy() {
    const callout = $('demoCalloutText');
    const topo = $('demoTopologySelect') ? $('demoTopologySelect').value : 'living_room';
    if (!callout) return;
    if (topo === 'airport') {
      callout.innerHTML = '<strong>Airport Mode:</strong> Tap <strong>A</strong> or <strong>B</strong> on your phone — the compact shared strip updates right on screen (no TV needed). Final Round triggers <strong>JJ 2×</strong> double points!';
    } else {
      callout.innerHTML = '<strong>Try it in 10 seconds:</strong> Tap <strong>A</strong> or <strong>B</strong> on the handheld controller. Watch it lock to <code>LOOK UP!</code> while the bots vote — Final Round triggers <strong>JJ 2×</strong> double points!';
    }
  }

  function startDemoOnTvSocket(tvSocket, seq) {
    const topology = $('demoTopologySelect').value;
    const mode = $('demoModeSelect').value;
    const totalRounds = $('demoRoundsSelect') ? Number($('demoRoundsSelect').value) || 5 : 5;
    syncDemoCalloutCopy();
    tvSocket.emit(ARCADE_EVENTS.START_DEMO, { topology, mode, tier: 'adult_standard', totalRounds }, (ack) => {
      if (seq !== state.sessionSeq) return;
      if (!ack || !ack.ok) {
        showDemoError((ack && ack.error) || 'Could not start demo room.');
        disconnectBoth();
        return;
      }
      state.roomCode = ack.roomCode;

      // Open real second Socket.IO connection for the simulated reviewer phone
      const phoneSocket = window.io('/arcade', { transports: ['websocket', 'polling'], forceNew: true });
      state.phoneSocket = phoneSocket;

      phoneSocket.on(ARCADE_EVENTS.PRIVATE_STATE, (priv) => {
        if (seq !== state.sessionSeq) return;
        state.privateState = priv;
        scheduleDemoRender(false, true);
      });

      phoneSocket.on(ARCADE_EVENTS.ERROR, (err) => {
        if (seq !== state.sessionSeq) return;
        showDemoError((err && err.error) || 'Phone sandbox error.');
      });

      phoneSocket.on('connect_error', () => {
        if (seq !== state.sessionSeq) return;
        showDemoError('Phone socket connection failed.');
      });

      phoneSocket.once('connect', () => {
        if (seq !== state.sessionSeq) return;
        phoneSocket.emit(ARCADE_EVENTS.JOIN_ROOM, {
          roomCode: state.roomCode,
          name: 'You',
          emoji: '⚡',
          tier: 'adult_standard',
        }, (joinAck) => {
          if (seq !== state.sessionSeq) return;
          if (!joinAck || !joinAck.ok) {
            showDemoError((joinAck && joinAck.error) || 'Could not join demo room.');
            disconnectBoth();
            return;
          }
          state.humanSeatId = joinAck.seatId;
          // Immediately start Round 1 for 1-click zero-friction evaluation
          tvSocket.emit(ARCADE_EVENTS.START_GAME, { roomCode: state.roomCode });
        });
      });
    });
  }

  function launchDemoSession() {
    const seq = ++state.sessionSeq;
    disconnectBoth();
    resetSessionViewState();

    const tvSocket = window.io('/arcade', { transports: ['websocket', 'polling'], forceNew: true });
    state.tvSocket = tvSocket;

    tvSocket.on(ARCADE_EVENTS.PUBLIC_STATE, (pub) => {
      if (tvSocket !== state.tvSocket) return;
      state.publicState = pub;
      scheduleDemoRender(true, true);
    });

    tvSocket.on(ARCADE_EVENTS.MC_STATE, (mc) => {
      if (tvSocket !== state.tvSocket) return;
      state.mcState = mc;
      scheduleDemoRender(true, false);
    });

    tvSocket.on(ARCADE_EVENTS.INSPECTOR_EVENT, (ev) => {
      if (tvSocket !== state.tvSocket) return;
      renderInspector(ev);
    });

    tvSocket.on(ARCADE_EVENTS.ERROR, (err) => {
      if (tvSocket !== state.tvSocket) return;
      showDemoError((err && err.error) || 'Demo room error.');
    });

    tvSocket.on('connect_error', () => {
      if (tvSocket !== state.tvSocket) return;
      showDemoError('Connection to GameArcade server failed.');
    });

    tvSocket.once('connect', () => {
      if (seq !== state.sessionSeq) return;
      startDemoOnTvSocket(tvSocket, seq);
    });
  }

  function reconfigureDemoSession() {
    if (state.tvSocket && state.tvSocket.connected) {
      const seq = ++state.sessionSeq;
      if (state.phoneSocket) {
        state.phoneSocket.disconnect();
        state.phoneSocket = null;
      }
      resetSessionViewState();
      startDemoOnTvSocket(state.tvSocket, seq);
      return;
    }
    launchDemoSession();
  }

  function wireUi() {
    $('demoRestartBtn').addEventListener('click', reconfigureDemoSession);
    $('tvPlayAgainBtn').addEventListener('click', reconfigureDemoSession);
    $('demoModeSelect').addEventListener('change', reconfigureDemoSession);
    $('demoTopologySelect').addEventListener('change', reconfigureDemoSession);
    if ($('demoRoundsSelect')) $('demoRoundsSelect').addEventListener('change', reconfigureDemoSession);

    const themeBtn = $('demoThemeToggleBtn');
    if (themeBtn) {
      themeBtn.addEventListener('click', () => {
        applyTheme(state.theme === 'pixel' ? 'analog' : 'pixel');
      });
    }

    const liteBtn = $('demoLiteToggleBtn');
    if (liteBtn) {
      liteBtn.addEventListener('click', () => {
        applyLite(!state.lite);
      });
    }

    const soundBtn = $('demoSoundToggleBtn');
    if (soundBtn) {
      soundBtn.addEventListener('click', () => {
        if (audio && typeof audio.toggle === 'function') {
          audio.toggle();
          syncSoundButton();
        }
      });
    }

    $('toggleInspectorBtn').addEventListener('click', () => {
      const drawer = $('inspectorDrawer');
      const nowHidden = drawer.classList.toggle('hidden');
      $('toggleInspectorBtn').setAttribute('aria-expanded', String(!nowHidden));
      if (!nowHidden) {
        if (state.latestInspectorEvent) renderInspectorJson(state.latestInspectorEvent);
        if (typeof drawer.scrollIntoView === 'function') {
          drawer.scrollIntoView({ behavior: state.lite ? 'auto' : 'smooth', block: 'nearest' });
        }
      } else if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
        window.scrollTo({ top: 0, behavior: state.lite ? 'auto' : 'smooth' });
      }
    });

    $('demoVoteABtn').addEventListener('click', () => {
      if (audio && typeof audio.playButtonClack === 'function') audio.playButtonClack();
      if (!state.phoneSocket || !state.roomCode) return;
      state.phoneSocket.emit(ARCADE_EVENTS.PLAYER_ACTION, {
        roomCode: state.roomCode,
        action: { type: 'VOTE', choice: 'A' },
      });
    });

    $('demoVoteBBtn').addEventListener('click', () => {
      if (audio && typeof audio.playButtonClack === 'function') audio.playButtonClack();
      if (!state.phoneSocket || !state.roomCode) return;
      state.phoneSocket.emit(ARCADE_EVENTS.PLAYER_ACTION, {
        roomCode: state.roomCode,
        action: { type: 'VOTE', choice: 'B' },
      });
    });

    $('demoRevealBtn').addEventListener('click', () => {
      if (!state.tvSocket || !state.roomCode) return;
      state.tvSocket.emit(ARCADE_EVENTS.HOST_ACTION, {
        roomCode: state.roomCode,
        action: { type: 'REVEAL_NOW' },
      });
    });

    $('demoNextBtn').addEventListener('click', () => {
      if (!state.tvSocket || !state.roomCode) return;
      state.tvSocket.emit(ARCADE_EVENTS.HOST_ACTION, {
        roomCode: state.roomCode,
        action: { type: 'NEXT_ROUND' },
      });
    });
  }

  initThemeAndAudioControls();
  wireUi();
  launchDemoSession();
})();
