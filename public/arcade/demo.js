/* ============================================================
   GameArcade — Portfolio /demo Split-Screen Client (A1)
   Opens TWO real Socket.IO clients to io('/arcade') — one TV
   Host display and one simulated Player Phone — plus a live
   3-channel "Under the Hood" state inspector.
   ============================================================ */
(function () {
  'use strict';

  const { ARCADE_EVENTS, escapeHtml } = window.ArcadeConfig;
  const $ = (id) => document.getElementById(id);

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
  };

  let pendingTvRender = false;
  let pendingPhoneRender = false;
  let demoRenderQueued = false;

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

    if (isGameOver) {
      $('tvFinalBoard').innerHTML = (g.leaderboard || []).map((row, idx) => (
        `<div class="leader-row"><span><strong>#${idx + 1}</strong> ${escapeHtml(row.emoji)} ${escapeHtml(row.name)}</span><strong>${row.score} pts</strong></div>`
      )).join('');
      $('demoRevealBtn').classList.add('hidden');
      $('demoNextBtn').classList.add('hidden');
      return;
    }

    if (!g) return;

    $('demoRoundPill').textContent = `Round ${g.roundNumber} / ${g.totalRounds}`;
    $('demoLockPill').textContent = `${g.lockedCount} / ${g.totalSeats} Locked`;
    $('tvCategoryBadge').textContent = (g.prompt && g.prompt.category) || 'Dilemma';

    const lockedSet = new Set(g.lockedSeatIds || []);
    $('tvRosterRow').innerHTML = (pub.seats || []).map((s) => {
      const isLocked = lockedSet.has(s.seatId);
      return `<span class="roster-pill${isLocked ? ' locked' : ''}">${escapeHtml(s.emoji)} ${escapeHtml(s.name)}${isLocked ? ' ✓' : ''}</span>`;
    }).join('');

    const spot = $('tvSpotlightBanner');
    if (g.mode === 'predict_spotlight' && g.spotlightSeat) {
      spot.textContent = `🌟 SPOTLIGHT: Predict what ${g.spotlightSeat.emoji} ${g.spotlightSeat.name} will pick!`;
      spot.classList.remove('hidden');
    } else {
      spot.classList.add('hidden');
    }

    $('tvOptionA').textContent = g.prompt ? g.prompt.optionA : '';
    $('tvOptionB').textContent = g.prompt ? g.prompt.optionB : '';

    const isReveal = g.phase === 'REVEAL_DEBATE' && g.reveal;
    $('tvRevealBarA').classList.toggle('hidden', !isReveal);
    $('tvRevealBarB').classList.toggle('hidden', !isReveal);
    $('tvRevealCallout').classList.toggle('hidden', !isReveal);

    if (isReveal) {
      const seatMap = new Map((pub.seats || []).map((s) => [s.seatId, s]));
      $('tvMeterFillA').style.width = `${g.reveal.pctA}%`;
      $('tvMeterFillB').style.width = `${g.reveal.pctB}%`;
      $('tvMeterPctA').textContent = `${g.reveal.pctA}%`;
      $('tvMeterPctB').textContent = `${g.reveal.pctB}%`;

      const renderChips = (ids) => ids.map((id) => {
        const s = seatMap.get(id);
        return s ? `<span class="voter-chip">${escapeHtml(s.emoji)} ${escapeHtml(s.name)}</span>` : '';
      }).join('');
      $('tvVotersA').innerHTML = renderChips(g.reveal.votesA);
      $('tvVotersB').innerHTML = renderChips(g.reveal.votesB);
      $('tvRevealHeadline').textContent = g.reveal.headline;
      $('tvRevealTip').textContent = g.reveal.debatePrompt;
    }

    if (mc && mc.game) {
      $('demoRevealBtn').classList.toggle('hidden', !mc.game.canRevealNow);
      $('demoNextBtn').classList.toggle('hidden', !mc.game.canAdvance);
      $('demoNextBtn').textContent = `${mc.game.nextLabel} →`;
    }
  }

  function renderPhone() {
    const pub = state.publicState;
    const priv = state.privateState;
    if (!priv) return;

    if (pub && pub.game && Array.isArray(pub.game.leaderboard)) {
      const me = pub.game.leaderboard.find((e) => e.seatId === state.humanSeatId);
      if (me) $('demoPhoneScore').textContent = `${me.score} pts`;
    }

    const isAirport = pub && pub.topology === 'airport';
    $('demoAirportStrip').classList.toggle('hidden', !isAirport);
    if (isAirport && pub && pub.game) {
      $('demoAirportRound').textContent = `Round ${pub.game.roundNumber}/${pub.game.totalRounds}`;
      $('demoAirportStatus').textContent = `${pub.game.lockedCount}/${pub.game.totalSeats} locked`;
      $('demoAirportSummary').textContent = pub.game.reveal
        ? `${pub.game.reveal.headline} (A ${pub.game.reveal.pctA}% / B ${pub.game.reveal.pctB}%)`
        : `${pub.game.prompt ? pub.game.prompt.category : 'Dilemma'} — pick A or B below.`;
    }

    const isInput = priv.screenMode === 'INPUT';
    const isLookUp = priv.screenMode === 'LOOK_UP';

    $('demoPhoneInput').classList.toggle('hidden', !isInput);
    $('demoPhoneLookUp').classList.toggle('hidden', !isLookUp);
    $('demoPhoneStatus').classList.toggle('hidden', isInput || isLookUp);

    if (isInput) {
      $('demoPhonePrompt').textContent = priv.instruction || 'Tap your choice!';
      $('demoPhoneOptA').textContent = priv.optionA || '';
      $('demoPhoneOptB').textContent = priv.optionB || '';
      return;
    }

    if (isLookUp) {
      $('demoLookUpMsg').textContent = priv.message || 'Watch the shared TV board!';
      const badge = $('demoLookUpBadge');
      if (priv.myVote) {
        badge.textContent = `Locked Option ${priv.myVote}${priv.myPointsEarned ? ` · +${priv.myPointsEarned} pts!` : ''}`;
        badge.classList.remove('hidden');
      } else {
        badge.classList.add('hidden');
      }
      return;
    }

    if (priv.phase === 'GAME_OVER') {
      $('demoPhoneStatusHead').textContent = `Finished #${priv.myRank || '-'}!`;
      $('demoPhoneStatusBody').textContent = `Final score: ${priv.myScore || 0} pts.`;
    } else if (priv.phase === 'REVEAL_DEBATE') {
      $('demoPhoneStatusHead').textContent = priv.myVote ? `You picked Option ${priv.myVote}` : 'Room Revealed!';
      $('demoPhoneStatusBody').textContent = priv.myPointsEarned ? `+${priv.myPointsEarned} pts this round!` : 'Debate time!';
    } else {
      $('demoPhoneStatusHead').textContent = priv.myVote ? `Option ${priv.myVote} Locked ✓` : 'Connected ✓';
      $('demoPhoneStatusBody').textContent = priv.message || 'Waiting for bots...';
    }
  }

  function renderInspectorJson(ev) {
    if (!ev) return;
    $('jsonPublic').textContent = JSON.stringify(ev.publicBoardState, null, 2);
    $('jsonPrivate').textContent = JSON.stringify(ev.privatePlayerState, null, 2);
    $('jsonMc').textContent = JSON.stringify(ev.mcControlState, null, 2);
  }

  function renderInspector(ev) {
    state.packetCount += 1;
    state.latestInspectorEvent = ev;
    $('packetCounterBadge').textContent = String(state.packetCount);

    const drawer = $('inspectorDrawer');
    if (!drawer || !drawer.classList.contains('hidden')) {
      renderInspectorJson(ev);
    }

    const assertions = ev.securityAssertions || {};
    const leakPill = $('assertNoLeakPill');
    leakPill.textContent = assertions.zeroUnrevealedVotesInPublic
      ? '✓ 0 unrevealed votes in publicBoardState'
      : '⚠ Unexpected vote field in publicBoardState';
    leakPill.className = `assert-pill ${assertions.zeroUnrevealedVotesInPublic ? 'assert-pass' : ''}`;

    const lookUpPill = $('assertLookUpPill');
    lookUpPill.textContent = assertions.lookUpLockActive ? '👀 LOOK UP Lock: ACTIVE' : '📱 Phone Input: ACTIVE';
    lookUpPill.className = `assert-pill ${assertions.lookUpLockActive ? 'assert-active' : ''}`;

    const timeStr = new Date(ev.timestamp || Date.now()).toTimeString().slice(0, 8);
    state.eventLog.unshift(`[${timeStr}] ${ev.phase}`);
    state.eventLog = state.eventLog.slice(0, 8);
    $('inspectorEventLog').innerHTML = state.eventLog
      .map((entry) => `<span class="event-chip">${escapeHtml(entry)}</span>`)
      .join('');
  }

  function launchDemoSession() {
    const seq = ++state.sessionSeq;
    disconnectBoth();
    state.roomCode = null;
    state.humanSeatId = null;
    state.publicState = null;
    state.privateState = null;
    state.mcState = null;
    state.latestInspectorEvent = null;
    state.packetCount = 0;
    state.eventLog = [];
    $('packetCounterBadge').textContent = '0';

    const topology = $('demoTopologySelect').value;
    const mode = $('demoModeSelect').value;

    const tvSocket = window.io('/arcade', { transports: ['websocket', 'polling'], forceNew: true });
    state.tvSocket = tvSocket;

    tvSocket.on(ARCADE_EVENTS.PUBLIC_STATE, (pub) => {
      if (seq !== state.sessionSeq) return;
      state.publicState = pub;
      scheduleDemoRender(true, true);
    });

    tvSocket.on(ARCADE_EVENTS.MC_STATE, (mc) => {
      if (seq !== state.sessionSeq) return;
      state.mcState = mc;
      scheduleDemoRender(true, false);
    });

    tvSocket.on('arcade:inspectorEvent', (ev) => {
      if (seq !== state.sessionSeq) return;
      renderInspector(ev);
    });

    tvSocket.on('connect_error', () => {
      if (seq !== state.sessionSeq) return;
      showDemoError('Connection to GameArcade server failed.');
    });

    tvSocket.once('connect', () => {
      if (seq !== state.sessionSeq) return;
      tvSocket.emit('arcade:startDemo', { topology, mode, tier: 'adult_standard', totalRounds: 5 }, (ack) => {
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
    });
  }

  function wireUi() {
    $('demoRestartBtn').addEventListener('click', launchDemoSession);
    $('tvPlayAgainBtn').addEventListener('click', launchDemoSession);
    $('demoModeSelect').addEventListener('change', launchDemoSession);
    $('demoTopologySelect').addEventListener('change', launchDemoSession);

    $('toggleInspectorBtn').addEventListener('click', () => {
      const drawer = $('inspectorDrawer');
      const nowHidden = drawer.classList.toggle('hidden');
      $('toggleInspectorBtn').setAttribute('aria-expanded', String(!nowHidden));
      if (!nowHidden && state.latestInspectorEvent) {
        renderInspectorJson(state.latestInspectorEvent);
      }
    });

    $('demoVoteABtn').addEventListener('click', () => {
      if (!state.phoneSocket || !state.roomCode) return;
      state.phoneSocket.emit(ARCADE_EVENTS.PLAYER_ACTION, {
        roomCode: state.roomCode,
        action: { type: 'VOTE', choice: 'A' },
      });
    });

    $('demoVoteBBtn').addEventListener('click', () => {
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

  wireUi();
  launchDemoSession();
})();
