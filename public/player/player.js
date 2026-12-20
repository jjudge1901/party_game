/* ============================================================
   Double J's Arcade Wedge Wars — Player Phone JS
   Vanilla JS, no frameworks. Socket.io for server communication.
   ============================================================ */

(function () {
  'use strict';

  // ─── State ───
  var state = {
    playerId: null,
    reconnectToken: null,
    playerName: '',
    playerEmoji: '',
    score: 0,
    wedges: {},           // { geo: true, ent: false, … }
    currentScreen: 'join',
    hasAnswered: false,
    timerInterval: null,
    timerTimeout: null,
    timerEndTime: null,
    timerPausedRemaining: null,
    timerAutoSubmit: true,
    connected: false,
    joinPending: false,
    selectedGame: 'wedgeWars',
    grabBagEliminated: false,
    // Imposter private state
    impRole: null,
    impRoleVisible: false,
    impHasPeeked: false,
    impReadySent: false,
    impWhispers: [],
    impNotes: [],
    impUnreadWhispers: 0,
    impIntSubmitted: false,
    impIntMode: 'note',
    impVoteSent: false,
    impVoteOpen: false,
    impSelectedCandidate: null,
    impGuessSent: false,
    phoneToastTimer: null,
    // Final Wager state
    fwMaxWager: 200,
    fwMinWager: 0,
    fwCurrentWager: 0,
    fwWagerSubmitted: false,
    fwHasFinaleWedgeNote: false,
    fwAnswered: false,
    fwAwardedWedgeCat: null,
  };

  // ─── DOM cache ───
  var dom = {};

  // ─── Socket ───
  var socket = null;

  // ─── Category color map (from shared constants) ───
  var catColorMap = {};
  CATEGORIES.forEach(function (c) { catColorMap[c.id] = c.color; });

  var catEmojiMap = {};
  CATEGORIES.forEach(function (c) { catEmojiMap[c.id] = c.emoji; });

  var catNameMap = {};
  CATEGORIES.forEach(function (c) { catNameMap[c.id] = c.name; });

  function resolveCategoryId(raw) {
    if (!raw) return 'geo';
    var key = String(raw).trim().toLowerCase();
    for (var i = 0; i < CATEGORIES.length; i++) {
      if (CATEGORIES[i].id.toLowerCase() === key || CATEGORIES[i].name.toLowerCase() === key) {
        return CATEGORIES[i].id;
      }
    }
    return raw;
  }

  // ════════════════════════════════════════════════════════════
  // INIT
  // ════════════════════════════════════════════════════════════
  function init() {
    cacheDom();
    buildEmojiGrid();
    bindJoinEvents();
    connectSocket();
    preventMobileIssues();
  }

  function cacheDom() {
    dom.timerBar        = document.getElementById('timerBar');
    dom.timerBarFill    = document.getElementById('timerBarFill');
    dom.connectionStatus = document.getElementById('connectionStatus');
    dom.connectionText  = document.getElementById('connectionText');
    dom.reconnectOverlay = document.getElementById('reconnectOverlay');
    dom.phonePauseOverlay = document.getElementById('phonePauseOverlay');
    dom.scorePopup      = document.getElementById('scorePopup');
    dom.phoneToast      = document.getElementById('phoneToast');

    // Join
    dom.joinScreen      = document.getElementById('join');
    dom.joinTitleAccent = document.getElementById('joinTitleAccent');
    dom.usernameInput   = document.getElementById('usernameInput');
    dom.emojiGrid       = document.getElementById('emojiGrid');
    dom.emojiPreview    = document.getElementById('emojiPreview');
    dom.joinBtn         = document.getElementById('joinBtn');
    dom.joinError       = document.getElementById('joinError');

    // Waiting
    dom.waitingScreen   = document.getElementById('waiting');
    dom.waitingEmoji    = document.getElementById('waitingEmoji');
    dom.waitingName     = document.getElementById('waitingName');
    dom.waitingGameBadge = document.getElementById('waitingGameBadge');
    dom.waitingStatus   = document.getElementById('waitingStatus');
    dom.playerCount     = document.getElementById('playerCount');

    // Imposter DOM
    dom.impPhoneRoundPill = document.getElementById('impPhoneRoundPill');
    dom.impPhoneCluesPill = document.getElementById('impPhoneCluesPill');
    dom.impRoleCard       = document.getElementById('impRoleCard');
    dom.impRoleMasked     = document.getElementById('impRoleMasked');
    dom.impRoleRevealed   = document.getElementById('impRoleRevealed');
    dom.impRoleBadge      = document.getElementById('impRoleBadge');
    dom.impRoleWord       = document.getElementById('impRoleWord');
    dom.impRoleMeta       = document.getElementById('impRoleMeta');
    dom.impRolePartners   = document.getElementById('impRolePartners');
    dom.impReadyBtn       = document.getElementById('impReadyBtn');

    dom.impPhonePhasePill = document.getElementById('impPhonePhasePill');
    dom.impPhoneWordPill  = document.getElementById('impPhoneWordPill');
    dom.impTurnCard       = document.getElementById('impTurnCard');
    dom.impTurnEmoji      = document.getElementById('impTurnEmoji');
    dom.impTurnHeading    = document.getElementById('impTurnHeading');
    dom.impTurnSub        = document.getElementById('impTurnSub');
    dom.impGlobalPeek     = document.getElementById('impGlobalPeek');
    dom.impPeekToggleBtn  = document.getElementById('impPeekToggleBtn');
    dom.impPeekDrawer     = document.getElementById('impPeekDrawer');
    dom.impPeekRoleLine   = document.getElementById('impPeekRoleLine');
    dom.impPeekWordLine   = document.getElementById('impPeekWordLine');
    dom.impPeekMetaLine   = document.getElementById('impPeekMetaLine');
    dom.impPeekWhispers   = document.getElementById('impPeekWhispers');

    dom.impIntRoundPill   = document.getElementById('impIntRoundPill');
    dom.impIntNextPill    = document.getElementById('impIntNextPill');
    dom.impIntTitle       = document.getElementById('impIntTitle');
    dom.impIntSub         = document.getElementById('impIntSub');
    dom.impIntFeed        = document.getElementById('impIntFeed');
    dom.impIntInput       = document.getElementById('impIntInput');
    dom.impIntSubmitBtn   = document.getElementById('impIntSubmitBtn');
    dom.impIntSkipBtn     = document.getElementById('impIntSkipBtn');
    dom.impIntStatus      = document.getElementById('impIntStatus');

    dom.impVoteSub        = document.getElementById('impVoteSub');
    dom.impVoteGrid       = document.getElementById('impVoteGrid');
    dom.impVoteConfirmWrap = document.getElementById('impVoteConfirmWrap');
    dom.impVoteConfirmBtn = document.getElementById('impVoteConfirmBtn');
    dom.impVoteLocked     = document.getElementById('impVoteLocked');
    dom.impVoteLockedText = document.getElementById('impVoteLockedText');
    dom.impVoteLockedSub  = document.getElementById('impVoteLockedSub');
    dom.impVoteChangeBtn  = document.getElementById('impVoteChangeBtn');

    dom.impGuessActiveCard  = document.getElementById('impGuessActiveCard');
    dom.impGuessCatHint     = document.getElementById('impGuessCatHint');
    dom.impGuessInput       = document.getElementById('impGuessInput');
    dom.impGuessSubmitBtn   = document.getElementById('impGuessSubmitBtn');
    dom.impGuessWaitCard    = document.getElementById('impGuessWaitCard');
    dom.impGuessWaitHeading = document.getElementById('impGuessWaitHeading');
    dom.impGuessWaitSub     = document.getElementById('impGuessWaitSub');

    dom.impPhoneResIcon   = document.getElementById('impPhoneResIcon');
    dom.impPhoneResTitle  = document.getElementById('impPhoneResTitle');
    dom.impPhoneResWord   = document.getElementById('impPhoneResWord');
    dom.impPhoneResPoints = document.getElementById('impPhoneResPoints');
    dom.impPhoneResTotal  = document.getElementById('impPhoneResTotal');
    dom.impPhoneResRank   = document.getElementById('impPhoneResRank');
    dom.impPhoneResNext   = document.getElementById('impPhoneResNext');

    // Question
    dom.questionScreen  = document.getElementById('question');
    dom.categoryBadge   = document.getElementById('categoryBadge');
    dom.roundTypeBadge  = document.getElementById('roundTypeBadge');
    dom.questionCounter = document.getElementById('questionCounter');
    dom.questionPhoneBanner = document.getElementById('questionPhoneBanner');
    dom.questionText    = document.getElementById('questionText');
    dom.answerArea      = document.getElementById('answerArea');

    // Waiting Results
    dom.waitingResultsScreen  = document.getElementById('waitingResults');
    dom.waitingResultsIcon    = document.getElementById('waitingResultsIcon');
    dom.waitingResultsHeading = document.getElementById('waitingResultsHeading');
    dom.waitingResultsSub     = document.getElementById('waitingResultsSub');

    // Result
    dom.resultScreen      = document.getElementById('result');
    dom.resultIcon        = document.getElementById('resultIcon');
    dom.resultHeading     = document.getElementById('resultHeading');
    dom.resultAnswer      = document.getElementById('resultAnswer');
    dom.resultExplanation = document.getElementById('resultExplanation');
    dom.resultPoints      = document.getElementById('resultPoints');
    dom.resultTotal       = document.getElementById('resultTotal');

    // Round Results
    dom.roundResultsScreen = document.getElementById('roundResults');
    dom.roundRank       = document.getElementById('roundRank');
    dom.roundScore      = document.getElementById('roundScore');
    dom.wedgeEarned     = document.getElementById('wedgeEarned');
    dom.wedgeEarnedEmoji = document.getElementById('wedgeEarnedEmoji');
    dom.wedgeEarnedText = document.getElementById('wedgeEarnedText');

    // Endgame
    dom.phoneEndgameTypeName = document.getElementById('phoneEndgameTypeName');
    dom.phoneEndgameTypeDesc = document.getElementById('phoneEndgameTypeDesc');

    // Final Wager
    dom.fwStakeScreen        = document.getElementById('finalWagerStake');
    dom.fwPhoneCategory      = document.getElementById('fwPhoneCategory');
    dom.fwPhoneEndgameLabel  = document.getElementById('fwPhoneEndgameLabel');
    dom.fwPhoneWedgeNote     = document.getElementById('fwPhoneWedgeNote');
    dom.fwPhoneScoreSummary  = document.getElementById('fwPhoneScoreSummary');
    dom.fwWagerControls      = document.getElementById('fwWagerControls');
    dom.fwWagerAmountDisplay = document.getElementById('fwWagerAmountDisplay');
    dom.fwWedgeQualifyHint   = document.getElementById('fwWedgeQualifyHint');
    dom.fwWagerSlider        = document.getElementById('fwWagerSlider');
    dom.fwSliderMinLabel     = document.getElementById('fwSliderMinLabel');
    dom.fwSliderMaxLabel     = document.getElementById('fwSliderMaxLabel');
    dom.fwWagerNumberInput   = document.getElementById('fwWagerNumberInput');
    dom.fwLockWagerBtn       = document.getElementById('fwLockWagerBtn');
    dom.fwWagerLocked        = document.getElementById('fwWagerLocked');
    dom.fwWagerLockedAmount  = document.getElementById('fwWagerLockedAmount');

    dom.fwQuestionScreen     = document.getElementById('finalWagerQuestion');
    dom.fwPhoneQCategory     = document.getElementById('fwPhoneQCategory');
    dom.fwPhoneQBetBadge     = document.getElementById('fwPhoneQBetBadge');
    dom.fwPhoneQText         = document.getElementById('fwPhoneQText');
    dom.fwPhoneQAnswers      = document.getElementById('fwPhoneQAnswers');

    dom.fwRevealScreen          = document.getElementById('finalWagerReveal');
    dom.fwRevealOverrideBadge   = document.getElementById('fwRevealOverrideBadge');
    dom.fwRevealIcon            = document.getElementById('fwRevealIcon');
    dom.fwRevealHeading         = document.getElementById('fwRevealHeading');
    dom.fwRevealYourAnswer      = document.getElementById('fwRevealYourAnswer');
    dom.fwRevealCorrectAnswer   = document.getElementById('fwRevealCorrectAnswer');
    dom.fwRevealExplanation     = document.getElementById('fwRevealExplanation');
    dom.fwRevealDelta           = document.getElementById('fwRevealDelta');
    dom.fwRevealWagerMeta       = document.getElementById('fwRevealWagerMeta');
    dom.fwRevealScoreTransition = document.getElementById('fwRevealScoreTransition');
    dom.fwRevealWedgePill       = document.getElementById('fwRevealWedgePill');

    // Game Over
    dom.gameOverScreen  = document.getElementById('gameOver');
    dom.gameOverRank    = document.getElementById('gameOverRank');
    dom.gameOverScore   = document.getElementById('gameOverScore');
    dom.gameOverWedges  = document.getElementById('gameOverWedges');
    dom.gameOverAwards  = document.getElementById('gameOverAwards');
    dom.confettiContainer = document.getElementById('confettiContainer');
    dom.playAgainBtn    = document.getElementById('playAgainBtn');
  }

  // ════════════════════════════════════════════════════════════
  // SCREEN MANAGEMENT
  // ════════════════════════════════════════════════════════════
  function showScreen(id) {
    var screens = document.querySelectorAll('.screen');
    for (var i = 0; i < screens.length; i++) {
      screens[i].classList.remove('screen--active');
      if (screens[i].id !== id) {
        screens[i].classList.add('hidden');
      }
    }
    var target = document.getElementById(id);
    if (target) {
      target.classList.remove('hidden');
      // Force reflow so the transition fires
      void target.offsetWidth;
      target.classList.add('screen--active');
    }
    state.currentScreen = id;

    // Auto-dismiss Wedge Pick overlay if host advances into next round/final wager/endgame/lobby
    if (
      id === 'question' ||
      id === 'waiting' ||
      id === 'finalWagerStake' ||
      id === 'finalWagerQuestion' ||
      id === 'finalWagerReveal' ||
      id === 'endgame' ||
      id === 'gameOver' ||
      id === 'join'
    ) {
      var wedgeOverlay = document.getElementById('wedgePickOverlay');
      if (wedgeOverlay) wedgeOverlay.classList.remove('active');
    }

    // Show shared collapsible peek dock on Clues/Discussion, Intermission, and Voting
    var allowPeek = Boolean(state.impRole) && (
      id === 'imposterClues' ||
      id === 'imposterIntermission' ||
      id === 'imposterVote'
    );
    if (dom.impGlobalPeek) {
      dom.impGlobalPeek.classList.toggle('hidden', !allowPeek);
      document.body.classList.toggle('has-imp-peek', allowPeek);
      if (dom.impPeekDrawer) dom.impPeekDrawer.classList.add('hidden');
      updatePeekToggleButton();
    }
  }

  // ════════════════════════════════════════════════════════════
  // EMOJI GRID
  // ════════════════════════════════════════════════════════════
  function buildEmojiGrid() {
    var frag = document.createDocumentFragment();
    for (var i = 0; i < AVATAR_EMOJIS.length; i++) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'join__emoji-btn';
      btn.textContent = AVATAR_EMOJIS[i];
      btn.setAttribute('data-emoji', AVATAR_EMOJIS[i]);
      btn.setAttribute('aria-label', 'Select emoji ' + AVATAR_EMOJIS[i]);
      frag.appendChild(btn);
    }
    dom.emojiGrid.appendChild(frag);

    dom.emojiGrid.addEventListener('click', function (e) {
      var btn = e.target.closest('.join__emoji-btn');
      if (!btn) return;

      // Deselect all
      var allBtns = dom.emojiGrid.querySelectorAll('.join__emoji-btn');
      for (var j = 0; j < allBtns.length; j++) {
        allBtns[j].classList.remove('join__emoji-btn--selected');
      }

      // Select this one
      btn.classList.add('join__emoji-btn--selected');
      state.playerEmoji = btn.getAttribute('data-emoji');
      dom.emojiPreview.textContent = state.playerEmoji;
      dom.emojiPreview.classList.add('join__emoji-preview--selected');
      validateJoinForm();
    });
  }

  // ════════════════════════════════════════════════════════════
  // JOIN FLOW
  // ════════════════════════════════════════════════════════════
  function bindJoinEvents() {
    dom.usernameInput.addEventListener('input', function () {
      state.playerName = dom.usernameInput.value.trim();
      validateJoinForm();
    });

    dom.joinBtn.addEventListener('click', function () {
      submitJoin();
    });

    // Submit on Enter
    dom.usernameInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !dom.joinBtn.disabled) {
        e.preventDefault();
        submitJoin();
      }
    });

    // Play again
    dom.playAgainBtn.addEventListener('click', function () {
      state.score = 0;
      state.wedges = {};
      state.hasAnswered = false;
      state.fwWagerSubmitted = false;
      state.fwAnswered = false;
      state.fwAwardedWedgeCat = null;
      showScreen('waiting');
      if (socket && socket.connected) {
        socket.emit(EVENTS.RETURN_TO_LOBBY);
      }
    });

    bindImposterPhoneEvents();
    bindFinalWagerEvents();
  }

  function bindImposterPhoneEvents() {
    // Tap-to-peek role card (must peek once before Ready is enabled)
    if (dom.impRoleCard) {
      dom.impRoleCard.addEventListener('click', function () {
        state.impRoleVisible = !state.impRoleVisible;
        if (state.impRoleVisible && !state.impHasPeeked) {
          state.impHasPeeked = true;
          if (!state.impReadySent && dom.impReadyBtn) {
            dom.impReadyBtn.disabled = false;
            dom.impReadyBtn.textContent = "I'm Ready ✓";
          }
        }
        renderImpRoleCardVisibility();
      });
    }

    // Ready button
    if (dom.impReadyBtn) {
      dom.impReadyBtn.addEventListener('click', function () {
        if (state.impReadySent || !state.impHasPeeked) return;
        state.impReadySent = true;
        // Hide secret card automatically when tapping Ready to prevent leaks
        state.impRoleVisible = false;
        renderImpRoleCardVisibility();
        dom.impReadyBtn.disabled = true;
        dom.impReadyBtn.textContent = '✓ Ready — waiting for others…';
        if (socket) socket.emit(IMPOSTER_EVENTS.PLAYER_READY);
      });
    }

    // Collapsible Peek drawer across Clues, Discussion, Intermission & Voting
    if (dom.impPeekToggleBtn) {
      dom.impPeekToggleBtn.addEventListener('click', function () {
        var hidden = dom.impPeekDrawer.classList.toggle('hidden');
        if (!hidden && state.impUnreadWhispers > 0) {
          state.impUnreadWhispers = 0;
        }
        updatePeekToggleButton();
      });
    }

    // Confirm selected vote
    if (dom.impVoteConfirmBtn) {
      dom.impVoteConfirmBtn.addEventListener('click', function () {
        if (!state.impVoteOpen || !state.impSelectedCandidate) return;
        var candidate = state.impSelectedCandidate;
        state.impVoteSent = true;
        dom.impVoteGrid.classList.add('hidden');
        dom.impVoteConfirmWrap.classList.add('hidden');
        dom.impVoteLocked.classList.remove('hidden');
        dom.impVoteLockedText.textContent = 'Voted for ' + (candidate.emoji || '🎮') + ' ' + candidate.name;
        if (dom.impVoteLockedSub) dom.impVoteLockedSub.textContent = 'Waiting for everyone else to vote…';
        if (dom.impVoteChangeBtn) dom.impVoteChangeBtn.classList.remove('hidden');
        if (socket) {
          socket.emit(IMPOSTER_EVENTS.PLAYER_VOTE, { targetId: candidate.id });
        }
      });
    }

    // Allow changing vote before voting closes
    if (dom.impVoteChangeBtn) {
      dom.impVoteChangeBtn.addEventListener('click', function () {
        if (!state.impVoteOpen) return;
        state.impVoteSent = false;
        dom.impVoteLocked.classList.add('hidden');
        dom.impVoteGrid.classList.remove('hidden');
        if (state.impSelectedCandidate) {
          dom.impVoteConfirmWrap.classList.remove('hidden');
        }
      });
    }

    // Intermission submit / skip (identical UI for whisper & decoy note)
    if (dom.impIntSubmitBtn) {
      dom.impIntSubmitBtn.addEventListener('click', function () {
        submitIntermission(false);
      });
    }
    if (dom.impIntSkipBtn) {
      dom.impIntSkipBtn.addEventListener('click', function () {
        submitIntermission(true);
      });
    }
    if (dom.impIntInput) {
      dom.impIntInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' && !state.impIntSubmitted) {
          e.preventDefault();
          submitIntermission(false);
        }
      });
    }

    // Last-chance word guess
    if (dom.impGuessInput) {
      dom.impGuessInput.addEventListener('input', function () {
        dom.impGuessSubmitBtn.disabled = dom.impGuessInput.value.trim().length === 0 || state.impGuessSent;
      });
      dom.impGuessInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' && !dom.impGuessSubmitBtn.disabled) {
          e.preventDefault();
          submitImposterGuess();
        }
      });
    }
    if (dom.impGuessSubmitBtn) {
      dom.impGuessSubmitBtn.addEventListener('click', function () {
        submitImposterGuess();
      });
    }
  }

  function validateJoinForm() {
    var nameValid = state.playerName.length >= 2 && state.playerName.length <= 20 && /^[a-zA-Z0-9 ]+$/.test(state.playerName);
    var emojiValid = state.playerEmoji !== '';
    dom.joinBtn.disabled = !(nameValid && emojiValid);
  }

  function submitJoin() {
    if (state.joinPending) return;
    state.joinPending = true;
    dom.joinBtn.disabled = true;
    hideError();

    socket.emit(EVENTS.PLAYER_JOIN, {
      name: state.playerName,
      emoji: state.playerEmoji,
    });
  }

  function showError(msg) {
    dom.joinError.textContent = msg;
    dom.joinError.classList.remove('hidden');
    if (state.currentScreen !== 'join' && dom.phoneToast) {
      dom.phoneToast.textContent = msg;
      dom.phoneToast.classList.remove('hidden');
      if (state.phoneToastTimer) clearTimeout(state.phoneToastTimer);
      state.phoneToastTimer = setTimeout(function () {
        dom.phoneToast.classList.add('hidden');
      }, 4500);
    }
  }

  function hideError() {
    dom.joinError.classList.add('hidden');
    dom.joinError.textContent = '';
  }

  // ════════════════════════════════════════════════════════════
  // SOCKET CONNECTION
  // ════════════════════════════════════════════════════════════
  function connectSocket() {
    socket = io({ reconnection: true, reconnectionAttempts: Infinity, reconnectionDelay: 1000 });
    window.__wwPlayerSocket = socket;
    if (typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
      window.dispatchEvent(new CustomEvent('ww:player-socket-ready', { detail: { socket: socket } }));
    }

    socket.on('connect', function () {
      state.connected = true;
      dom.connectionStatus.classList.add('hidden');
      dom.reconnectOverlay.classList.add('hidden');

      // Re-identify if we had a player ID (reconnection scenario)
      if (state.playerId) {
        socket.emit(EVENTS.PLAYER_JOIN, {
          name: state.playerName,
          emoji: state.playerEmoji,
          reconnectId: state.playerId,
          reconnectToken: state.reconnectToken,
        });
      } else if (state.joinPending) {
        state.joinPending = false;
        validateJoinForm();
      }
    });

    socket.on('disconnect', function () {
      state.connected = false;
      dom.connectionText.textContent = 'Reconnecting…';
      dom.connectionStatus.classList.remove('hidden');
      if (state.playerId) {
        dom.reconnectOverlay.classList.remove('hidden');
      } else if (state.joinPending) {
        state.joinPending = false;
        validateJoinForm();
      }
    });

    socket.on('reconnect_attempt', function () {
      dom.connectionText.textContent = 'Reconnecting…';
    });

    // ─── Server → Player events ───

    socket.on(EVENTS.JOIN_SUCCESS, function (data) {
      state.joinPending = false;
      state.playerId = data.playerId || data.id;
      if (data.reconnectToken) state.reconnectToken = data.reconnectToken;
      state.score = data.score || 0;
      state.wedges = data.wedges || {};

      dom.waitingEmoji.textContent = state.playerEmoji;
      dom.waitingName.textContent = state.playerName;
      if (!data.reconnected || state.currentScreen === 'join') {
        showScreen('waiting');
      }
    });

    socket.on(EVENTS.JOIN_ERROR, function (data) {
      state.joinPending = false;
      dom.joinBtn.disabled = false;
      validateJoinForm();
      showError(data.message || 'Could not join. Try a different name.');
    });

    socket.on(EVENTS.LOBBY_UPDATE, function (data) {
      var count = data.playerCount || (data.players && data.players.length) || 0;
      dom.playerCount.textContent = count + ' player' + (count !== 1 ? 's' : '') + ' connected';
      if (data.selectedGame) {
        updateSelectedGameBadge(data.selectedGame);
      }
    });

    socket.on(EVENTS.LOBBY_GAME_SELECTED, function (data) {
      if (data && data.gameType) {
        updateSelectedGameBadge(data.gameType);
      }
    });

    // ─── Imposter Server → Player events ───
    if (typeof IMPOSTER_EVENTS !== 'undefined') {
      socket.on(IMPOSTER_EVENTS.LOADING, function () {
        updateSelectedGameBadge('imposter');
        if (dom.waitingStatus) dom.waitingStatus.textContent = 'Shuffling secret words…';
        showScreen('waiting');
      });

      socket.on(IMPOSTER_EVENTS.ROLE_REVEAL, function (data) {
        handleImpRoleReveal(data);
      });

      socket.on(IMPOSTER_EVENTS.CLUE_TURN, function (data) {
        handleImpClueTurn(data);
      });

      socket.on(IMPOSTER_EVENTS.INTERMISSION_START, function (data) {
        handleImpIntermissionStart(data);
      });

      socket.on(IMPOSTER_EVENTS.INTERMISSION_WHISPER, function (msg) {
        handleImpWhisperReceived(msg);
      });

      socket.on(IMPOSTER_EVENTS.DISCUSSION, function (data) {
        handleImpDiscussion(data);
      });

      socket.on(IMPOSTER_EVENTS.VOTING_START, function (data) {
        handleImpVotingStart(data);
      });

      socket.on(IMPOSTER_EVENTS.VOTE_REVEAL, function () {
        clearTimer();
        state.impVoteOpen = false;
        if (dom.impVoteGrid) dom.impVoteGrid.classList.add('hidden');
        if (dom.impVoteConfirmWrap) dom.impVoteConfirmWrap.classList.add('hidden');
        if (dom.impVoteChangeBtn) dom.impVoteChangeBtn.classList.add('hidden');
        if (dom.impVoteLocked) {
          dom.impVoteLocked.classList.remove('hidden');
          dom.impVoteLockedText.textContent = 'Votes are in — look at the TV!';
        }
        if (dom.impVoteLockedSub) dom.impVoteLockedSub.textContent = 'See who the room accused on the big screen.';
        showScreen('imposterVote');
      });

      socket.on(IMPOSTER_EVENTS.IMPOSTER_GUESS_START, function (data) {
        handleImpGuessStart(data);
      });

      socket.on(IMPOSTER_EVENTS.ROUND_RESULTS, function (data) {
        handleImpRoundResults(data);
      });

      socket.on(IMPOSTER_EVENTS.GAME_OVER, function (data) {
        handleImpGameOver(data);
      });
    }

    socket.on(EVENTS.GAME_STARTING, function () {
      showScreen('waiting');
    });

    socket.on(EVENTS.GAME_QUESTION_PLAYER, function (data) {
      handleQuestion(data);
    });

    socket.on(EVENTS.GAME_ANSWER_RESULT, function (data) {
      handleAnswerResult(data);
    });

    socket.on(EVENTS.GAME_ROUND_RESULTS_PLAYER, function (data) {
      handleRoundResults(data);
    });

    socket.on(EVENTS.GAME_OVER_PLAYER, function (data) {
      handleGameOver(data);
    });

    socket.on(EVENTS.GAME_CATEGORY_PICK, function (data) {
      handleCategoryPick(data);
    });

    socket.on(EVENTS.GAME_STEAL_OPPORTUNITY, function (data) {
      handleStealOpportunity(data);
    });

    socket.on(EVENTS.GAME_WAITING, function (data) {
      clearTimer();
      var msg = (data && data.message) ? data.message : 'Waiting for other players…';
      setWaitingResultsContent('👀', msg, 'Watch the TV — get ready!');
      showScreen('waitingResults');
    });

    socket.on(EVENTS.GAME_ENDGAME, function (data) {
      handleEndgame(data);
    });

    socket.on(EVENTS.GAME_FINAL_WAGER_STAKE, function (data) {
      handleFinalWagerStake(data);
    });

    socket.on(EVENTS.GAME_FINAL_WAGER_QUESTION, function (data) {
      handleFinalWagerQuestion(data);
    });

    socket.on(EVENTS.GAME_FINAL_WAGER_REVEAL, function (data) {
      handleFinalWagerReveal(data);
    });

    socket.on(EVENTS.GAME_WEDGE_PICK, function (data) {
      handleWedgePick(data);
    });

    socket.on(EVENTS.GAME_GRAB_BAG_TURN, function (data) {
      handleGrabBagTurn(data);
    });

    socket.on(EVENTS.GAME_GRAB_BAG_PICK, function (data) {
      handleGrabBagPick(data);
    });

    socket.on(EVENTS.GAME_ERROR, function (data) {
      showError(data.message || 'An error occurred.');
    });

    socket.on(EVENTS.GAME_PAUSED, function () {
      if (state.timerEndTime) {
        state.timerPausedRemaining = Math.max(1, Math.ceil((state.timerEndTime - Date.now()) / 1000));
      }
      clearTimer();
      if (dom.phonePauseOverlay) {
        dom.phonePauseOverlay.classList.remove('hidden');
      }
    });

    socket.on(EVENTS.GAME_RESUMED, function (data) {
      if (dom.phonePauseOverlay) {
        dom.phonePauseOverlay.classList.add('hidden');
      }
      var resumeSec = (data && data.remainingSeconds) || state.timerPausedRemaining;
      state.timerPausedRemaining = null;
      if (!resumeSec || resumeSec <= 0) return;
      if (state.currentScreen === 'question' && !state.hasAnswered) {
        startTimer(resumeSec, state.timerAutoSubmit);
      } else if (
        state.currentScreen === 'imposterIntermission' ||
        state.currentScreen === 'imposterClues' ||
        state.currentScreen === 'imposterVote' ||
        state.currentScreen === 'imposterGuess' ||
        state.currentScreen === 'finalWagerStake' ||
        state.currentScreen === 'finalWagerQuestion'
      ) {
        startVisualTimerOnly(resumeSec);
      }
    });

    socket.on(EVENTS.RETURN_TO_LOBBY, function (data) {
      clearTimer();
      if (dom.phonePauseOverlay) {
        dom.phonePauseOverlay.classList.add('hidden');
      }
      state.score = 0;
      state.wedges = {};
      state.hasAnswered = false;
      state.fwWagerSubmitted = false;
      state.fwAnswered = false;
      state.fwAwardedWedgeCat = null;
      if (data && data.selectedGame) {
        updateSelectedGameBadge(data.selectedGame);
      }
      if (state.playerId) {
        showScreen('waiting');
      } else {
        showScreen('join');
      }
    });
  }

  function setWaitingResultsContent(icon, heading, sub) {
    if (dom.waitingResultsIcon) dom.waitingResultsIcon.textContent = icon || '✅';
    if (dom.waitingResultsHeading) dom.waitingResultsHeading.textContent = heading || 'Answer submitted!';
    if (dom.waitingResultsSub) {
      dom.waitingResultsSub.innerHTML = escapeHtml(sub || 'Waiting for other players') + '<span class="dots"></span>';
    }
  }

  function setQuestionPhoneBanner(text, variant) {
    if (!dom.questionPhoneBanner) return;
    if (!text) {
      dom.questionPhoneBanner.className = 'question-phone-banner hidden';
      dom.questionPhoneBanner.textContent = '';
      return;
    }
    dom.questionPhoneBanner.className = 'question-phone-banner' + (variant ? ' question-phone-banner--' + variant : '');
    dom.questionPhoneBanner.textContent = text;
  }

  function handleEndgame(data) {
    clearTimer();
    if (dom.phoneEndgameTypeName) {
      dom.phoneEndgameTypeName.textContent = (data && data.typeName) || 'Final Verdict';
    }
    if (dom.phoneEndgameTypeDesc) {
      dom.phoneEndgameTypeDesc.textContent = (data && (data.description || data.message)) || 'Final rankings are being tallied on the TV!';
    }
    showScreen('endgame');
  }

  // ════════════════════════════════════════════════════════════
  // FINAL WAGER PHONE HANDLERS
  // ════════════════════════════════════════════════════════════

  function bindFinalWagerEvents() {
    // Quick-bet buttons (0, 25%, 50%, ALL IN)
    if (dom.fwStakeScreen) {
      var quickBtns = dom.fwStakeScreen.querySelectorAll('[data-fw-quick]');
      for (var i = 0; i < quickBtns.length; i++) {
        quickBtns[i].addEventListener('click', (function (btn) {
          return function () {
            if (state.fwWagerSubmitted) return;
            var pct = parseInt(btn.getAttribute('data-fw-quick'), 10);
            var target = 0;
            if (pct === 0) {
              target = 0;
            } else if (pct === 25) {
              target = Math.round(state.fwMaxWager * 0.25);
            } else if (pct === 50) {
              target = Math.ceil(state.fwMaxWager * 0.5);
            } else if (pct === 100) {
              target = state.fwMaxWager;
            }
            setFinalWagerAmount(target, 'quick');
          };
        })(quickBtns[i]));
      }
    }

    // Range slider -> display + number input
    if (dom.fwWagerSlider) {
      dom.fwWagerSlider.addEventListener('input', function () {
        if (state.fwWagerSubmitted) return;
        setFinalWagerAmount(dom.fwWagerSlider.value, 'slider');
      });
    }

    // Numeric input -> display + slider (clamped to [minWager, maxWager])
    if (dom.fwWagerNumberInput) {
      dom.fwWagerNumberInput.addEventListener('input', function () {
        if (state.fwWagerSubmitted) return;
        var raw = dom.fwWagerNumberInput.value.trim();
        if (raw === '') {
          setFinalWagerAmount(state.fwMinWager, 'input-empty');
          return;
        }
        var parsed = parseInt(raw, 10);
        if (isNaN(parsed)) {
          setFinalWagerAmount(state.fwMinWager, 'input-empty');
          return;
        }
        var clamped = Math.max(state.fwMinWager, Math.min(state.fwMaxWager, parsed));
        setFinalWagerAmount(clamped, 'input');
        if (parsed !== clamped) {
          dom.fwWagerNumberInput.value = String(clamped);
        }
      });

      dom.fwWagerNumberInput.addEventListener('blur', function () {
        dom.fwWagerNumberInput.value = String(state.fwCurrentWager);
      });

      dom.fwWagerNumberInput.addEventListener('change', function () {
        dom.fwWagerNumberInput.value = String(state.fwCurrentWager);
      });

      dom.fwWagerNumberInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' && !state.fwWagerSubmitted) {
          e.preventDefault();
          dom.fwWagerNumberInput.blur();
          lockFinalWager();
        }
      });
    }

    // Lock In Wager button
    if (dom.fwLockWagerBtn) {
      dom.fwLockWagerBtn.addEventListener('click', function () {
        lockFinalWager();
      });
    }
  }

  function setFinalWagerAmount(rawAmount, source) {
    var minW = state.fwMinWager || 0;
    var maxW = Math.max(minW, state.fwMaxWager || 0);
    var parsed = parseInt(rawAmount, 10);
    var amount = isNaN(parsed) ? minW : Math.floor(parsed);
    if (amount < minW) amount = minW;
    if (amount > maxW) amount = maxW;

    state.fwCurrentWager = amount;

    if (dom.fwWagerAmountDisplay) {
      dom.fwWagerAmountDisplay.textContent = amount + ' pts';
    }
    if (dom.fwWagerSlider && source !== 'slider') {
      dom.fwWagerSlider.value = String(amount);
    }
    if (dom.fwWagerSlider) {
      var pct = maxW > minW ? ((amount - minW) / (maxW - minW)) * 100 : 0;
      dom.fwWagerSlider.style.setProperty('--fw-slider-pct', pct + '%');
    }
    if (dom.fwWagerNumberInput && source !== 'input' && source !== 'input-empty') {
      dom.fwWagerNumberInput.value = String(amount);
    }

    // Highlight matching quick-bet button
    if (dom.fwStakeScreen) {
      var quickTargets = {
        '0': 0,
        '25': Math.round(maxW * 0.25),
        '50': Math.ceil(maxW * 0.5),
        '100': maxW,
      };
      var quickBtns = dom.fwStakeScreen.querySelectorAll('[data-fw-quick]');
      for (var i = 0; i < quickBtns.length; i++) {
        var key = quickBtns[i].getAttribute('data-fw-quick');
        quickBtns[i].classList.toggle('fw-quick-btn--active', quickTargets[key] === amount);
      }
    }

    // Live Finale Wedge qualification hint when Classic TP bonus note is active
    if (dom.fwWedgeQualifyHint) {
      if (state.fwHasFinaleWedgeNote && maxW > 0) {
        var threshold = Math.ceil(maxW * 0.5);
        var qualifies = amount >= threshold;
        dom.fwWedgeQualifyHint.textContent = qualifies
          ? '🥧 Qualifies for +1 Finale Wedge if correct!'
          : 'Bet ' + threshold + '+ pts to qualify for +1 Finale Wedge';
        dom.fwWedgeQualifyHint.className = 'fw-wedge-qualify-hint' + (qualifies ? ' fw-wedge-qualify-hint--active' : '');
      } else {
        dom.fwWedgeQualifyHint.className = 'fw-wedge-qualify-hint hidden';
      }
    }
  }

  function lockFinalWager() {
    if (state.fwWagerSubmitted) return;
    state.fwWagerSubmitted = true;

    var amount = Math.max(state.fwMinWager, Math.min(state.fwMaxWager, Math.floor(state.fwCurrentWager || 0)));
    state.fwCurrentWager = amount;

    if (dom.fwWagerControls) dom.fwWagerControls.classList.add('hidden');
    if (dom.fwWagerLocked) dom.fwWagerLocked.classList.remove('hidden');
    if (dom.fwWagerLockedAmount) {
      dom.fwWagerLockedAmount.textContent = 'Wager Locked: ' + amount + ' pts';
    }

    if (socket) {
      socket.emit(EVENTS.PLAYER_WAGER, { amount: amount });
    }
  }

  function handleFinalWagerStake(data) {
    if (!data) return;
    var catId = resolveCategoryId(data.category);
    var catEmoji = data.categoryEmoji || catEmojiMap[catId] || '💰';
    var catName = data.categoryName || catNameMap[catId] || 'Final Wager';

    if (dom.fwPhoneCategory) {
      dom.fwPhoneCategory.className = 'category-badge ' + catId;
      dom.fwPhoneCategory.textContent = catEmoji + ' ' + catName;
    }

    if (dom.fwPhoneEndgameLabel) {
      dom.fwPhoneEndgameLabel.textContent = data.endgameLabel || 'Highest Score Wins';
    }

    var hasWedgeNote = Boolean(data.finaleWedgeNote && String(data.finaleWedgeNote).trim());
    state.fwHasFinaleWedgeNote = hasWedgeNote;
    if (dom.fwPhoneWedgeNote) {
      if (hasWedgeNote) {
        dom.fwPhoneWedgeNote.textContent = data.finaleWedgeNote;
        dom.fwPhoneWedgeNote.classList.remove('hidden');
      } else {
        dom.fwPhoneWedgeNote.textContent = '';
        dom.fwPhoneWedgeNote.classList.add('hidden');
      }
    }

    var yourScore = Math.max(0, Math.floor(Number(data.yourScore) || 0));
    var minWager = Math.max(0, Math.floor(Number(data.minWager) || 0));
    var maxWager = Math.max(minWager, Math.floor(Number(data.maxWager) || 0));
    state.score = yourScore;
    state.fwMinWager = minWager;
    state.fwMaxWager = maxWager;

    if (dom.fwPhoneScoreSummary) {
      dom.fwPhoneScoreSummary.innerHTML = '';
      var baseText = document.createTextNode('Your Score: ' + yourScore + ' · Max Wager: ' + maxWager + ' pts');
      dom.fwPhoneScoreSummary.appendChild(baseText);
      if (yourScore < maxWager) {
        var floorBadge = document.createElement('span');
        floorBadge.className = 'fw-score-summary__floor';
        floorBadge.textContent = maxWager + ' pt comeback floor';
        dom.fwPhoneScoreSummary.appendChild(floorBadge);
      }
    }

    if (dom.fwWagerSlider) {
      dom.fwWagerSlider.min = String(minWager);
      dom.fwWagerSlider.max = String(maxWager);
      dom.fwWagerSlider.step = '1';
    }
    if (dom.fwSliderMinLabel) dom.fwSliderMinLabel.textContent = String(minWager);
    if (dom.fwSliderMaxLabel) dom.fwSliderMaxLabel.textContent = String(maxWager);
    if (dom.fwWagerNumberInput) {
      dom.fwWagerNumberInput.min = String(minWager);
      dom.fwWagerNumberInput.max = String(maxWager);
    }

    var isLocked = Boolean(data.alreadySubmitted || data.wagerLocked);
    if (isLocked) {
      state.fwWagerSubmitted = true;
      var lockedAmt = data.submittedWager != null
        ? Math.max(minWager, Math.min(maxWager, Math.floor(Number(data.submittedWager) || 0)))
        : state.fwCurrentWager;
      state.fwCurrentWager = lockedAmt;
      if (dom.fwWagerControls) dom.fwWagerControls.classList.add('hidden');
      if (dom.fwWagerLocked) dom.fwWagerLocked.classList.remove('hidden');
      if (dom.fwWagerLockedAmount) {
        dom.fwWagerLockedAmount.textContent = 'Wager Locked: ' + lockedAmt + ' pts';
      }
    } else {
      state.fwWagerSubmitted = false;
      state.fwAnswered = false;
      state.fwAwardedWedgeCat = null;
      if (dom.fwWagerControls) dom.fwWagerControls.classList.remove('hidden');
      if (dom.fwWagerLocked) dom.fwWagerLocked.classList.add('hidden');
      setFinalWagerAmount(Math.ceil(maxWager * 0.5), 'init');
    }

    // Start visual timer (avoid resetting bar to 100% if just confirming lock on the same screen)
    var shouldStartTimer = !(data.wagerLocked && state.currentScreen === 'finalWagerStake' && state.timerEndTime);
    if (shouldStartTimer && data.timerSeconds && data.timerSeconds > 0) {
      startVisualTimerOnly(data.timerSeconds);
    }

    showScreen('finalWagerStake');
  }

  function handleFinalWagerQuestion(data) {
    if (!data) return;
    state.fwAnswered = Boolean(data.alreadyAnswered);

    var catId = resolveCategoryId(data.category);
    var catColor = data.categoryColor || catColorMap[catId] || '#f59e0b';
    var catEmoji = data.categoryEmoji || catEmojiMap[catId] || '💰';
    var catName = data.categoryName || catNameMap[catId] || 'Final Wager';

    if (dom.fwPhoneQCategory) {
      dom.fwPhoneQCategory.className = 'category-badge ' + catId;
      dom.fwPhoneQCategory.textContent = catEmoji + ' ' + catName;
    }

    var wagerAmt = Math.max(0, Math.floor(Number(data.yourWager) || 0));
    state.fwCurrentWager = wagerAmt;
    if (dom.fwPhoneQBetBadge) {
      dom.fwPhoneQBetBadge.textContent = '💰 Bet: ' + wagerAmt + ' pts';
    }

    if (dom.fwPhoneQText) {
      dom.fwPhoneQText.textContent = data.question || '';
    }

    if (dom.fwPhoneQAnswers) {
      dom.fwPhoneQAnswers.innerHTML = '';
      if (state.fwAnswered) {
        dom.fwPhoneQAnswers.className = 'question__answers';
        renderFinalWagerWaitingCard();
      } else if (data.inputMode === 'freeText') {
        dom.fwPhoneQAnswers.className = 'question__answers';
        renderFinalWagerFreeText(data);
      } else {
        dom.fwPhoneQAnswers.className = 'question__answers stagger-children';
        renderFinalWagerMC(data, catColor);
      }
    }

    if (data.timerSeconds && data.timerSeconds > 0) {
      startVisualTimerOnly(data.timerSeconds);
    } else {
      clearTimer();
    }

    showScreen('finalWagerQuestion');
  }

  function renderFinalWagerWaitingCard() {
    if (!dom.fwPhoneQAnswers) return;
    dom.fwPhoneQAnswers.innerHTML = '';
    var card = document.createElement('div');
    card.className = 'fw-waiting-inline glass-panel';

    var icon = document.createElement('div');
    icon.className = 'fw-waiting-inline__icon';
    icon.textContent = '✅';

    var title = document.createElement('h3');
    title.className = 'fw-waiting-inline__title';
    title.textContent = 'Final answer locked in!';

    var sub = document.createElement('p');
    sub.className = 'text-muted waiting-results__dots';
    sub.appendChild(document.createTextNode('Waiting for other players'));
    var dots = document.createElement('span');
    dots.className = 'dots';
    sub.appendChild(dots);

    card.appendChild(icon);
    card.appendChild(title);
    card.appendChild(sub);
    dom.fwPhoneQAnswers.appendChild(card);
  }

  function renderFinalWagerMC(data, catColor) {
    var options = Array.isArray(data.options) ? data.options : [];
    var letters = ['A', 'B', 'C', 'D'];

    for (var i = 0; i < options.length; i++) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'answer-btn mc-btn';
      btn.style.setProperty('--answer-cat-color', catColor);
      btn.setAttribute('data-cat-color', '');
      btn.setAttribute('data-index', String(i));

      var letterEl = document.createElement('span');
      letterEl.className = 'answer-btn__letter';
      letterEl.textContent = letters[i] || String(i + 1);

      var textEl = document.createElement('span');
      textEl.className = 'answer-btn__text';
      textEl.textContent = typeof options[i] === 'string' ? options[i] : (options[i].text || String(options[i]));

      btn.appendChild(letterEl);
      btn.appendChild(textEl);

      btn.addEventListener('click', (function (idx) {
        return function () {
          submitFinalWagerAnswer(idx);
        };
      })(i));

      dom.fwPhoneQAnswers.appendChild(btn);
    }
  }

  function renderFinalWagerFreeText(data) {
    var wrap = document.createElement('div');
    wrap.className = 'free-text-wrap';

    if (data.hint && String(data.hint).trim()) {
      var hintEl = document.createElement('div');
      hintEl.className = 'fw-hint-banner';
      hintEl.textContent = '💡 Hint: ' + data.hint;
      wrap.appendChild(hintEl);
    }

    var input = document.createElement('input');
    input.type = 'text';
    input.className = 'free-text-input';
    input.placeholder = 'Type your final answer…';
    input.maxLength = 200;
    input.autocomplete = 'off';
    input.autocorrect = 'off';
    input.spellcheck = false;

    var meta = document.createElement('div');
    meta.className = 'free-text-meta';
    var charCount = document.createElement('span');
    charCount.className = 'free-text-char-count';
    charCount.textContent = '0/200';
    meta.appendChild(charCount);

    var submitBtn = document.createElement('button');
    submitBtn.type = 'button';
    submitBtn.className = 'btn btn-fw-gold free-text-submit';
    submitBtn.textContent = 'Lock In Final Answer';
    submitBtn.disabled = true;

    input.addEventListener('input', function () {
      var trimmedLen = input.value.trim().length;
      charCount.textContent = input.value.length + '/200';
      submitBtn.disabled = trimmedLen === 0 || state.fwAnswered;
    });

    submitBtn.addEventListener('click', function () {
      var trimmed = input.value.trim();
      if (!trimmed || state.fwAnswered) return;
      input.disabled = true;
      submitBtn.disabled = true;
      submitFinalWagerAnswer(trimmed);
    });

    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !submitBtn.disabled) {
        e.preventDefault();
        submitBtn.click();
      }
    });

    wrap.appendChild(input);
    wrap.appendChild(meta);
    wrap.appendChild(submitBtn);
    dom.fwPhoneQAnswers.appendChild(wrap);
  }

  function submitFinalWagerAnswer(answerValue) {
    if (state.fwAnswered) return;
    state.fwAnswered = true;

    // Immediately show visual lock-in feedback and prevent double-submit
    if (dom.fwPhoneQAnswers) {
      var btns = dom.fwPhoneQAnswers.querySelectorAll('.answer-btn');
      for (var i = 0; i < btns.length; i++) {
        if (parseInt(btns[i].getAttribute('data-index'), 10) === answerValue) {
          btns[i].classList.add('answer-btn--selected');
        } else {
          btns[i].classList.add('answer-btn--disabled');
        }
        btns[i].disabled = true;
      }
      renderFinalWagerWaitingCard();
    }

    if (socket) {
      socket.emit(EVENTS.PLAYER_FINAL_ANSWER, { answer: answerValue });
    }
  }

  function handleFinalWagerReveal(data) {
    if (!data) return;
    clearTimer();

    var correct = Boolean(data.correct);
    var wager = Math.max(0, Math.floor(Number(data.wager) || 0));
    var preScore = Math.max(0, Math.floor(Number(data.preScore) || 0));
    var newScore = Math.max(0, Math.floor(Number(data.newScore) || 0));
    var scoreDelta = data.scoreDelta != null ? Number(data.scoreDelta) : (newScore - preScore);
    var isOverride = Boolean(data.override);

    state.score = newScore;

    // Sync local wedges for Finale Wedge (including clean reversal on host override)
    if (data.finaleWedgeAwarded && data.finaleWedgeCategory) {
      if (!state.wedges[data.finaleWedgeCategory]) {
        state.fwAwardedWedgeCat = data.finaleWedgeCategory;
      }
      state.wedges[data.finaleWedgeCategory] = true;
    } else if (isOverride && !data.finaleWedgeAwarded && state.fwAwardedWedgeCat) {
      delete state.wedges[state.fwAwardedWedgeCat];
      state.fwAwardedWedgeCat = null;
    }

    // Override badge
    if (dom.fwRevealOverrideBadge) {
      dom.fwRevealOverrideBadge.classList.toggle('hidden', !isOverride);
    }

    // Icon & heading
    if (dom.fwRevealIcon) {
      dom.fwRevealIcon.textContent = correct ? '🎉' : '😬';
      dom.fwRevealIcon.className = 'fw-reveal-icon ' + (correct ? 'result__icon--correct' : 'result__icon--incorrect');
    }

    if (dom.fwRevealHeading) {
      if (wager === 0) {
        dom.fwRevealHeading.textContent = 'No Wager';
        dom.fwRevealHeading.className = 'fw-reveal-heading fw-reveal-heading--neutral';
      } else if (correct) {
        dom.fwRevealHeading.textContent = 'You Won Your Wager!';
        dom.fwRevealHeading.className = 'fw-reveal-heading fw-reveal-heading--won';
      } else {
        dom.fwRevealHeading.textContent = 'Wager Lost';
        dom.fwRevealHeading.className = 'fw-reveal-heading fw-reveal-heading--lost';
      }
    }

    // Player answer + correct answer + explanation
    if (dom.fwRevealYourAnswer) {
      if (data.answerText) {
        dom.fwRevealYourAnswer.textContent = 'Your Answer: ' + data.answerText;
        dom.fwRevealYourAnswer.classList.remove('hidden');
      } else {
        dom.fwRevealYourAnswer.classList.add('hidden');
      }
    }

    if (dom.fwRevealCorrectAnswer) {
      if (data.correctAnswerText) {
        dom.fwRevealCorrectAnswer.textContent = 'Correct Answer: ' + data.correctAnswerText;
        dom.fwRevealCorrectAnswer.classList.remove('hidden');
      } else {
        dom.fwRevealCorrectAnswer.classList.add('hidden');
      }
    }

    if (dom.fwRevealExplanation) {
      if (data.explanation) {
        dom.fwRevealExplanation.textContent = (isOverride ? '⚖️ ' : '') + data.explanation;
        dom.fwRevealExplanation.classList.remove('hidden');
      } else {
        dom.fwRevealExplanation.classList.add('hidden');
      }
    }

    // Delta & wager summary
    if (dom.fwRevealDelta) {
      var deltaPrefix = scoreDelta > 0 ? '+' : '';
      dom.fwRevealDelta.textContent = deltaPrefix + scoreDelta + ' pts';
      if (scoreDelta > 0) {
        dom.fwRevealDelta.className = 'fw-reveal-delta fw-reveal-delta--positive';
      } else if (scoreDelta < 0) {
        dom.fwRevealDelta.className = 'fw-reveal-delta fw-reveal-delta--negative';
      } else {
        dom.fwRevealDelta.className = 'fw-reveal-delta fw-reveal-delta--zero';
      }
    }

    if (dom.fwRevealWagerMeta) {
      dom.fwRevealWagerMeta.textContent = 'Wagered: ' + wager + ' pts';
    }

    if (dom.fwRevealScoreTransition) {
      dom.fwRevealScoreTransition.textContent = preScore + ' → ' + newScore + ' pts';
    }

    // Finale Wedge pill
    if (dom.fwRevealWedgePill) {
      if (data.finaleWedgeAwarded) {
        var wedgeLabel = '🥧 +1 Finale Wedge!';
        if (data.finaleWedgeCategoryName) {
          var wEmoji = data.finaleWedgeCategoryEmoji ? data.finaleWedgeCategoryEmoji + ' ' : '';
          wedgeLabel = '🥧 +1 Finale Wedge (' + wEmoji + data.finaleWedgeCategoryName + ')!';
        }
        dom.fwRevealWedgePill.textContent = wedgeLabel;
        dom.fwRevealWedgePill.classList.remove('hidden');
      } else {
        dom.fwRevealWedgePill.classList.add('hidden');
      }
    }

    if (scoreDelta > 0 && !isOverride) {
      showScorePopup('+' + scoreDelta);
    }
    if (!isOverride) {
      triggerVibration(correct);
    }

    if (state.currentScreen !== 'finalWagerReveal') {
      showScreen('finalWagerReveal');
    }
  }

  // ════════════════════════════════════════════════════════════
  // QUESTION HANDLING
  // ════════════════════════════════════════════════════════════
  function handleQuestion(data) {
    state.hasAnswered = false;
    state.grabBagEliminated = false;
    clearTimer();

    // Category badge
    var catId = resolveCategoryId(data.category);
    var catColor = catColorMap[catId] || '#6366f1';
    var catEmoji = catEmojiMap[catId] || '❓';
    var catName = catNameMap[catId] || 'Trivia';
    dom.categoryBadge.className = 'category-badge ' + catId;
    dom.categoryBadge.textContent = catEmoji + ' ' + catName;

    // Round type
    var roundType = data.roundType || 'standard';
    var roundObj = null;
    for (var i = 0; i < ROUND_TYPES.length; i++) {
      if (ROUND_TYPES[i].id === roundType) { roundObj = ROUND_TYPES[i]; break; }
    }
    dom.roundTypeBadge.textContent = roundObj ? roundObj.name : roundType;

    // Contextual round banner
    if (roundType === 'steal') {
      setQuestionPhoneBanner("🎯 IT'S YOUR SPOTLIGHT! Miss and others can STEAL!", 'yours');
    } else if (roundType === 'switchagories' && data.chosenCategory) {
      var pickedId = resolveCategoryId(data.chosenCategory);
      if (pickedId === catId) {
        setQuestionPhoneBanner('⚡ YOUR 2× BONUS CATEGORY!', 'bonus');
      } else {
        setQuestionPhoneBanner('Standard points (your pick: ' + (catEmojiMap[pickedId] || '') + ' ' + (catNameMap[pickedId] || pickedId) + ')');
      }
    } else if (roundType === 'grabBag') {
      setQuestionPhoneBanner('🎒 Grab Bag — Wait for your turn…');
    } else {
      setQuestionPhoneBanner('');
    }

    // Question counter
    var qNum = data.questionNumber != null ? data.questionNumber : (data.questionIndex != null ? data.questionIndex + 1 : null);
    if (qNum != null && data.totalQuestions != null) {
      dom.questionCounter.textContent = qNum + '/' + data.totalQuestions;
      dom.questionCounter.classList.remove('hidden');
    } else {
      dom.questionCounter.classList.add('hidden');
    }

    // Question text
    dom.questionText.textContent = data.question || '';

    // Clear answer area
    dom.answerArea.innerHTML = '';
    dom.answerArea.className = 'question__answers stagger-children';

    // Build input based on type
    var inputType = data.inputType || 'multipleChoice';

    if (inputType === 'multipleChoice' || inputType === 'blitz') {
      renderMCAnswers(data, catColor);
    } else if (inputType === 'freeText') {
      renderFreeText(data);
    } else if (inputType === 'buzz') {
      renderBuzzButton(data);
    } else if (inputType === 'categoryPick') {
      renderCategoryPick(data);
    } else if (inputType === 'grabBag') {
      renderGrabBag(data, catColor);
    } else if (inputType === 'closeCall') {
      renderCloseCall(data, catColor);
    } else {
      // Default: treat as MC
      renderMCAnswers(data, catColor);
    }

    // Start timer (Grab Bag per-pick turns manage timer without null auto-submit)
    if (data.timerSeconds && data.timerSeconds > 0 && inputType !== 'grabBag') {
      startTimer(data.timerSeconds);
    }

    showScreen('question');
  }

  // ─── Multiple Choice ───
  function renderMCAnswers(data, catColor) {
    var answers = data.answers || data.options || [];
    var letters = ['A', 'B', 'C', 'D', 'E', 'F'];

    for (var i = 0; i < answers.length; i++) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'answer-btn';
      btn.style.setProperty('--answer-cat-color', catColor);
      btn.setAttribute('data-cat-color', '');
      btn.setAttribute('data-index', i);

      var letterEl = document.createElement('span');
      letterEl.className = 'answer-btn__letter';
      letterEl.textContent = letters[i] || (i + 1);

      var textEl = document.createElement('span');
      textEl.className = 'answer-btn__text';
      textEl.textContent = typeof answers[i] === 'string' ? answers[i] : answers[i].text || answers[i];

      btn.appendChild(letterEl);
      btn.appendChild(textEl);

      btn.addEventListener('click', (function (index) {
        return function () { selectMCAnswer(index); };
      })(i));

      dom.answerArea.appendChild(btn);
    }
  }

  function selectMCAnswer(index) {
    if (state.hasAnswered) return;
    state.hasAnswered = true;

    var btns = dom.answerArea.querySelectorAll('.answer-btn');
    for (var i = 0; i < btns.length; i++) {
      if (parseInt(btns[i].getAttribute('data-index'), 10) === index) {
        btns[i].classList.add('answer-btn--selected');
      } else {
        btns[i].classList.add('answer-btn--disabled');
      }
    }

    socket.emit(EVENTS.PLAYER_ANSWER, {
      answer: index,
      timestamp: Date.now(),
    });

    setWaitingResultsContent('✅', 'Answer submitted!', 'Waiting for other players');
    showScreen('waitingResults');
  }

  // ─── Free Text ───
  function renderFreeText(data) {
    dom.answerArea.className = 'question__answers';
    var wrap = document.createElement('div');
    wrap.className = 'free-text-wrap';

    var input = document.createElement('input');
    input.type = 'text';
    input.className = 'free-text-input';
    input.placeholder = 'Type your answer…';
    input.maxLength = 200;
    input.autocomplete = 'off';
    input.autocorrect = 'off';
    input.spellcheck = false;

    var meta = document.createElement('div');
    meta.className = 'free-text-meta';

    var charCount = document.createElement('span');
    charCount.className = 'free-text-char-count';
    charCount.textContent = '0/200';

    meta.appendChild(charCount);

    var submitBtn = document.createElement('button');
    submitBtn.type = 'button';
    submitBtn.className = 'btn btn-primary free-text-submit';
    submitBtn.textContent = 'Submit';
    submitBtn.disabled = true;

    input.addEventListener('input', function () {
      var len = input.value.trim().length;
      charCount.textContent = len + '/200';
      submitBtn.disabled = len === 0;
    });

    submitBtn.addEventListener('click', function () {
      if (state.hasAnswered) return;
      state.hasAnswered = true;
      submitBtn.disabled = true;
      input.disabled = true;

      socket.emit(EVENTS.PLAYER_ANSWER, {
        answer: input.value.trim(),
        timestamp: Date.now(),
      });

      setWaitingResultsContent('✅', 'Answer submitted!', 'Waiting for other players');
      showScreen('waitingResults');
    });

    // Submit on Enter
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !submitBtn.disabled) {
        e.preventDefault();
        submitBtn.click();
      }
    });

    wrap.appendChild(input);
    wrap.appendChild(meta);
    wrap.appendChild(submitBtn);
    dom.answerArea.appendChild(wrap);
  }

  // ─── Buzz (Steal) ───
  function renderBuzzButton(data) {
    dom.answerArea.className = 'question__answers';
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'buzz-btn';
    btn.textContent = '🔔 BUZZ IN!';

    btn.addEventListener('click', function () {
      if (state.hasAnswered) return;
      state.hasAnswered = true;
      btn.disabled = true;
      btn.textContent = 'Buzzed! ⏳';

      socket.emit(EVENTS.PLAYER_BUZZ, {
        timestamp: Date.now(),
      });
    });

    dom.answerArea.appendChild(btn);
  }

  // ─── Category Pick (Switchagories) ───
  function renderCategoryPick(data) {
    dom.answerArea.className = 'question__answers';
    var grid = document.createElement('div');
    grid.className = 'category-pick-grid';

    var cats = data.categories || CATEGORIES;
    for (var i = 0; i < cats.length; i++) {
      var cat = cats[i];
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'category-pick-btn';
      btn.style.borderColor = cat.color || catColorMap[cat.id];
      btn.setAttribute('data-cat-id', cat.id);

      var emoji = document.createElement('span');
      emoji.className = 'category-pick-btn__emoji';
      emoji.textContent = cat.emoji || catEmojiMap[cat.id] || '❓';

      var name = document.createElement('span');
      name.className = 'category-pick-btn__name';
      name.style.color = cat.color || catColorMap[cat.id];
      name.textContent = cat.name || catNameMap[cat.id] || cat.id;

      btn.appendChild(emoji);
      btn.appendChild(name);

      btn.addEventListener('click', (function (catId) {
        return function () { pickCategory(catId); };
      })(cat.id));

      grid.appendChild(btn);
    }

    dom.answerArea.appendChild(grid);
  }

  function pickCategory(catId) {
    if (state.hasAnswered) return;
    state.hasAnswered = true;

    var btns = dom.answerArea.querySelectorAll('.category-pick-btn');
    for (var j = 0; j < btns.length; j++) {
      if (btns[j].getAttribute('data-cat-id') === catId) {
        btns[j].style.background = 'rgba(99, 102, 241, 0.2)';
      } else {
        btns[j].style.opacity = '0.3';
        btns[j].style.pointerEvents = 'none';
      }
    }

    socket.emit(EVENTS.PLAYER_CATEGORY_PICK, {
      categoryId: catId,
      timestamp: Date.now(),
    });

    var statusEl = document.createElement('p');
    statusEl.className = 'cat-pick-status';
    statusEl.textContent = '✓ Category locked — waiting for everyone else…';
    dom.answerArea.appendChild(statusEl);
  }

  // ─── Grab Bag ───
  function renderGrabBag(data, catColor) {
    dom.answerArea.className = 'question__answers';
    var grid = document.createElement('div');
    grid.className = 'grab-bag-grid';

    var options = data.allOptions || data.answers || data.options || [];
    for (var i = 0; i < options.length; i++) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'grab-bag-btn';
      btn.textContent = typeof options[i] === 'string' ? options[i] : options[i].text || options[i];
      btn.setAttribute('data-index', i);

      btn.addEventListener('click', (function (index) {
        return function (e) { selectGrabBag(e.currentTarget, index); };
      })(i));

      grid.appendChild(btn);
    }

    dom.answerArea.appendChild(grid);
  }

  function selectGrabBag(el, index) {
    if (el.classList.contains('grab-bag-btn--picked') || el.classList.contains('grab-bag-btn--disabled')) return;

    el.classList.add('grab-bag-btn--picked');

    socket.emit(EVENTS.PLAYER_ANSWER, {
      answer: index,
      timestamp: Date.now(),
      isGrabBag: true,
    });
  }

  function handleGrabBagTurn(data) {
    if (!data) return;
    var isMyTurn = data.currentPlayerId === state.playerId && !state.grabBagEliminated;
    var pickedSet = {};
    if (Array.isArray(data.pickedIndices)) {
      for (var k = 0; k < data.pickedIndices.length; k++) {
        pickedSet[data.pickedIndices[k]] = true;
      }
    }

    var btns = dom.answerArea.querySelectorAll('.grab-bag-btn');
    for (var i = 0; i < btns.length; i++) {
      var idx = parseInt(btns[i].getAttribute('data-index'), 10);
      var alreadyPicked = !!pickedSet[idx];
      if (alreadyPicked) {
        btns[i].classList.remove('grab-bag-btn--disabled');
        btns[i].classList.add('grab-bag-btn--picked');
      } else if (isMyTurn) {
        btns[i].classList.remove('grab-bag-btn--picked', 'grab-bag-btn--disabled');
      } else {
        btns[i].classList.remove('grab-bag-btn--picked');
        btns[i].classList.add('grab-bag-btn--disabled');
      }
    }

    if (state.grabBagEliminated) {
      setQuestionPhoneBanner("💀 You're eliminated — watching " + (data.currentPlayerName || 'next player') + '…', 'eliminated');
    } else if (isMyTurn) {
      setQuestionPhoneBanner("👉 IT'S YOUR TURN! Pick a correct tile!", 'yours');
      if (navigator.vibrate) navigator.vibrate([70, 35, 70]);
    } else {
      setQuestionPhoneBanner('⏳ ' + (data.currentPlayerName || 'Someone') + "'s turn…");
    }

    clearTimer();
    if (data.timerSeconds && data.timerSeconds > 0) {
      startTimer(data.timerSeconds, false);
    }
  }

  function handleGrabBagPick(data) {
    if (!data) return;
    clearTimer();

    if (data.boardComplete && Array.isArray(data.correctIndices)) {
      for (var c = 0; c < data.correctIndices.length; c++) {
        var revealBtn = dom.answerArea.querySelector('.grab-bag-btn[data-index="' + data.correctIndices[c] + '"]');
        if (revealBtn && !revealBtn.classList.contains('grab-bag-btn--correct')) {
          revealBtn.classList.remove('grab-bag-btn--disabled');
          revealBtn.classList.add('grab-bag-btn--revealed');
        }
      }
      setQuestionPhoneBanner('🏁 Board complete! Gold tiles show missed answers.');
      return;
    }

    var btn = Number.isInteger(data.optionIndex) ? dom.answerArea.querySelector('.grab-bag-btn[data-index="' + data.optionIndex + '"]') : null;
    if (btn) {
      btn.classList.remove('grab-bag-btn--disabled');
      btn.classList.add('grab-bag-btn--picked');
      btn.classList.add(data.correct ? 'grab-bag-btn--correct' : 'grab-bag-btn--wrong');
    }
    if (data.playerId === state.playerId) {
      if (data.correct && data.points > 0) {
        showScorePopup('+' + data.points);
        triggerVibration(true);
      } else if (data.eliminated) {
        state.grabBagEliminated = true;
        triggerVibration(false);
        setQuestionPhoneBanner(
          data.timedOut
            ? "⏰ Time's up — you're eliminated this board!"
            : "❌ Wrong pick — you're eliminated this board!",
          'eliminated'
        );
        var btns = dom.answerArea.querySelectorAll('.grab-bag-btn');
        for (var i = 0; i < btns.length; i++) {
          btns[i].classList.add('grab-bag-btn--disabled');
        }
      }
    }
  }

  // ─── Close Call ───
  function renderCloseCall(data, catColor) {
    var answers = data.answers || data.options || [];
    var letters = ['A', 'B', 'C', 'D', 'E'];

    for (var i = 0; i < answers.length; i++) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'answer-btn';
      btn.style.setProperty('--answer-cat-color', catColor);
      btn.setAttribute('data-cat-color', '');
      btn.setAttribute('data-index', i);

      var letterEl = document.createElement('span');
      letterEl.className = 'answer-btn__letter';
      letterEl.textContent = letters[i] || (i + 1);

      var textEl = document.createElement('span');
      textEl.className = 'answer-btn__text';
      textEl.textContent = typeof answers[i] === 'string' ? answers[i] : answers[i].text || answers[i];

      btn.appendChild(letterEl);
      btn.appendChild(textEl);

      btn.addEventListener('click', (function (index) {
        return function () { selectMCAnswer(index); };
      })(i));

      dom.answerArea.appendChild(btn);
    }
  }

  // ─── Steal Opportunity ───
  function handleStealOpportunity(data) {
    state.hasAnswered = false;
    clearTimer();

    var catId = resolveCategoryId(data.category);
    dom.categoryBadge.className = 'category-badge ' + catId;
    dom.categoryBadge.textContent = (catEmojiMap[catId] || '🏴‍☠️') + ' ' + (catNameMap[catId] || 'Steal');
    dom.roundTypeBadge.textContent = 'Steal';
    dom.questionCounter.classList.add('hidden');

    dom.questionText.textContent = data.question || 'Steal this question!';
    dom.answerArea.innerHTML = '';
    dom.answerArea.className = 'question__answers stagger-children';

    if (data.mode === 'answer' && Array.isArray(data.options)) {
      setQuestionPhoneBanner('⚡ YOU BUZZED IN! Pick the right answer to STEAL!', 'yours');
      renderStealMCAnswers(data);
    } else {
      setQuestionPhoneBanner('🚨 STEAL OPEN! First to buzz gets to answer!', 'bonus');
      renderBuzzButton(data);
    }

    if (data.timerSeconds && data.timerSeconds > 0) {
      startTimer(data.timerSeconds, false);
    }

    showScreen('question');
  }

  function renderStealMCAnswers(data) {
    var answers = data.options || [];
    var letters = ['A', 'B', 'C', 'D'];
    var catColor = catColorMap[resolveCategoryId(data.category)] || '#ef4444';

    for (var i = 0; i < answers.length; i++) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'answer-btn';
      btn.style.setProperty('--answer-cat-color', catColor);
      btn.setAttribute('data-cat-color', '');
      btn.setAttribute('data-index', i);

      var letterEl = document.createElement('span');
      letterEl.className = 'answer-btn__letter';
      letterEl.textContent = letters[i] || (i + 1);

      var textEl = document.createElement('span');
      textEl.className = 'answer-btn__text';
      textEl.textContent = typeof answers[i] === 'string' ? answers[i] : answers[i].text || answers[i];

      btn.appendChild(letterEl);
      btn.appendChild(textEl);

      btn.addEventListener('click', (function (index) {
        return function () {
          if (state.hasAnswered) return;
          state.hasAnswered = true;
          clearTimer();
          socket.emit(EVENTS.PLAYER_STEAL_ANSWER, { answer: index });
          setWaitingResultsContent('⚡', 'Steal answer locked!', 'Checking the verdict');
          showScreen('waitingResults');
        };
      })(i));

      dom.answerArea.appendChild(btn);
    }
  }

  // ─── Category Pick event (separate from question) ───
  function handleCategoryPick(data) {
    state.hasAnswered = false;
    clearTimer();

    dom.categoryBadge.className = 'category-badge';
    dom.categoryBadge.textContent = '🔄 Pick a Category';
    dom.roundTypeBadge.textContent = 'Switchagories';
    dom.questionCounter.classList.add('hidden');
    setQuestionPhoneBanner('Pick your favorite category for 2× bonus points!', 'bonus');
    dom.questionText.textContent = data.question || 'Choose a category for your question!';
    dom.answerArea.innerHTML = '';

    renderCategoryPick(data);

    // Never auto-submit PLAYER_ANSWER on category pick timeout (server assigns random category)
    if (data.timerSeconds && data.timerSeconds > 0) {
      startTimer(data.timerSeconds, false);
    }

    showScreen('question');
  }

  // ════════════════════════════════════════════════════════════
  // TIMER
  // ════════════════════════════════════════════════════════════
  function startTimer(totalSeconds, autoSubmit) {
    state.timerAutoSubmit = autoSubmit !== false;
    state.timerEndTime = Date.now() + (totalSeconds * 1000);
    dom.timerBar.classList.remove('hidden');
    dom.timerBarFill.style.transition = 'none';
    dom.timerBarFill.style.width = '100%';
    dom.timerBarFill.className = 'timer-bar__fill';

    // Force reflow then animate
    void dom.timerBarFill.offsetWidth;
    dom.timerBarFill.style.transition = 'width ' + totalSeconds + 's linear';
    dom.timerBarFill.style.width = '0%';

    var remaining = totalSeconds;

    state.timerInterval = setInterval(function () {
      remaining--;
      if (remaining <= 0) {
        clearInterval(state.timerInterval);
        state.timerInterval = null;
      }
      // Color changes
      if (remaining <= 5) {
        dom.timerBarFill.className = 'timer-bar__fill timer-bar__fill--urgent';
      } else if (remaining <= Math.ceil(totalSeconds * 0.33)) {
        dom.timerBarFill.className = 'timer-bar__fill timer-bar__fill--warning';
      }
    }, 1000);

    // Auto-submit when timer expires
    state.timerTimeout = setTimeout(function () {
      if (autoSubmit !== false && !state.hasAnswered) {
        state.hasAnswered = true;
        socket.emit(EVENTS.PLAYER_ANSWER, {
          answer: null,
          timestamp: Date.now(),
          timedOut: true,
        });
        setWaitingResultsContent('⏰', "Time's up!", 'Waiting for results');
        showScreen('waitingResults');
      }
      clearTimer();
    }, totalSeconds * 1000);
  }

  function clearTimer() {
    if (state.timerInterval) {
      clearInterval(state.timerInterval);
      state.timerInterval = null;
    }
    if (state.timerTimeout) {
      clearTimeout(state.timerTimeout);
      state.timerTimeout = null;
    }
    state.timerEndTime = null;
    dom.timerBar.classList.add('hidden');
  }

  // ════════════════════════════════════════════════════════════
  // ANSWER RESULT
  // ════════════════════════════════════════════════════════════
  function handleAnswerResult(data) {
    clearTimer();

    var correct = data.correct || data.isCorrect || false;
    var points = data.points || data.pointsEarned || 0;
    state.score = data.totalScore != null ? data.totalScore : (state.score + points);

    // Icon & heading (rank-aware for Close Call, override-aware for Free Text)
    var isCloseCall = data.roundType === 'closeCall' && data.rankPicked != null;
    if (isCloseCall) {
      var rankLabels = [
        { icon: '🥇', text: '#1 Best Answer!' },
        { icon: '🥈', text: '#2 Great Pick!' },
        { icon: '🥉', text: '#3 Good Pick' },
        { icon: '4️⃣', text: '#4 Decent Pick' },
        { icon: '5️⃣', text: '#5 Lowest Rank' },
      ];
      var rankInfo = rankLabels[data.rankPicked] || { icon: '✅', text: 'Rank #' + (data.rankPicked + 1) };
      dom.resultIcon.textContent = rankInfo.icon;
      dom.resultIcon.className = 'result__icon result__icon--correct';
      dom.resultHeading.textContent = rankInfo.text;
      dom.resultHeading.className = 'result__heading result__heading--correct';
    } else if (correct) {
      dom.resultIcon.textContent = '✅';
      dom.resultIcon.className = 'result__icon result__icon--correct';
      dom.resultHeading.textContent = data.override ? 'Override: Correct!' : 'Correct!';
      dom.resultHeading.className = 'result__heading result__heading--correct';
    } else {
      dom.resultIcon.textContent = '❌';
      dom.resultIcon.className = 'result__icon result__icon--incorrect';
      dom.resultHeading.textContent = data.override ? 'Override: Incorrect' : 'Incorrect';
      dom.resultHeading.className = 'result__heading result__heading--incorrect';
    }

    // Correct answer display — show for all results
    if (data.correctAnswer) {
      var answerText = typeof data.correctAnswer === 'string'
        ? data.correctAnswer
        : (data.correctAnswer.text || 'N/A');
      dom.resultAnswer.textContent = isCloseCall
        ? '#1 Answer: ' + answerText
        : (correct ? 'Answer: ' + answerText : 'The answer was: ' + answerText);
      dom.resultAnswer.classList.remove('hidden');
    } else {
      dom.resultAnswer.classList.add('hidden');
    }

    // AI / Host judgment explanation (Free Text)
    if (dom.resultExplanation) {
      if (data.llmExplanation) {
        dom.resultExplanation.textContent = data.override
          ? '⚖️ ' + data.llmExplanation
          : '🤖 ' + data.llmExplanation;
        dom.resultExplanation.classList.remove('hidden');
      } else {
        dom.resultExplanation.classList.add('hidden');
      }
    }

    // Points
    var sign = points > 0 ? '+' : '';
    dom.resultPoints.textContent = sign + points;
    if (points > 0) {
      dom.resultPoints.className = 'result__points result__points--positive';
    } else if (points < 0) {
      dom.resultPoints.className = 'result__points result__points--negative';
    } else {
      dom.resultPoints.className = 'result__points result__points--zero';
    }

    dom.resultTotal.textContent = state.score;

    // Score popup
    if (points > 0) {
      showScorePopup('+' + points);
    }

    // Vibration feedback
    triggerVibration(correct);

    showScreen('result');
  }

  function showScorePopup(text) {
    dom.scorePopup.textContent = text;
    dom.scorePopup.classList.remove('hidden', 'score-popup--animate');
    void dom.scorePopup.offsetWidth;
    dom.scorePopup.classList.add('score-popup--animate');

    setTimeout(function () {
      dom.scorePopup.classList.add('hidden');
      dom.scorePopup.classList.remove('score-popup--animate');
    }, 1300);
  }

  function triggerVibration(correct) {
    if (!navigator.vibrate) return;
    if (correct) {
      navigator.vibrate([100, 50, 100]);
    } else {
      navigator.vibrate(200);
    }
  }

  // ════════════════════════════════════════════════════════════
  // ROUND RESULTS
  // ════════════════════════════════════════════════════════════
  function handleRoundResults(data) {
    clearTimer();

    var rank = data.rank || data.position || 1;
    dom.roundRank.textContent = '#' + rank;

    var score = data.score != null ? data.score : state.score;
    state.score = score;
    animateCounter(dom.roundScore, score);

    // Wedges
    if (data.wedges) {
      state.wedges = data.wedges;
    }
    updateWedgePie();

    // Wedge earned
    if (data.wedgeEarned) {
      var wCat = data.wedgeEarned;
      dom.wedgeEarnedEmoji.textContent = catEmojiMap[wCat] || '🏆';
      dom.wedgeEarnedText.textContent = (catNameMap[wCat] || wCat) + ' wedge earned!';
      dom.wedgeEarned.classList.remove('hidden');
    } else {
      dom.wedgeEarned.classList.add('hidden');
    }

    showScreen('roundResults');
  }

  function updateWedgePie() {
    var catIds = ['geo', 'ent', 'hist', 'art', 'sci', 'sport'];
    for (var i = 0; i < catIds.length; i++) {
      var el = document.getElementById('wedge-' + catIds[i]);
      if (!el) continue;
      if (state.wedges[catIds[i]]) {
        el.setAttribute('fill', catColorMap[catIds[i]]);
        el.setAttribute('opacity', '0.7');
      } else {
        el.setAttribute('fill', 'transparent');
        el.setAttribute('opacity', '1');
      }
    }
  }

  function handleWedgePick(data) {
    // Show a category picker overlay
    var overlay = document.getElementById('wedgePickOverlay');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'wedgePickOverlay';
      overlay.className = 'wedge-pick-overlay';
      document.body.appendChild(overlay);
    }

    var cats = data.availableCategories || [];
    var html = '<div class="wedge-pick-content">' +
      '<div class="wedge-pick-title"><span class="wedge-pick-title-icon">🥧</span> <span class="wedge-pick-title-text">You earned a wedge!</span></div>' +
      '<div class="wedge-pick-subtitle">Pick a category (' + data.pendingWedges + ' to pick)</div>' +
      '<div class="wedge-pick-grid">';

    for (var i = 0; i < cats.length; i++) {
      html += '<button class="wedge-pick-btn" data-cat-id="' + cats[i].id + '" ' +
        'style="background: ' + cats[i].color + '22; border-color: ' + cats[i].color + '; color: ' + cats[i].color + '">' +
        '<span class="wedge-pick-emoji">' + cats[i].emoji + '</span>' +
        '<span class="wedge-pick-name">' + cats[i].name + '</span>' +
        '</button>';
    }

    html += '</div></div>';
    overlay.innerHTML = html;
    overlay.classList.add('active');

    // Bind click handlers
    var buttons = overlay.querySelectorAll('.wedge-pick-btn');
    for (var j = 0; j < buttons.length; j++) {
      buttons[j].addEventListener('click', function () {
        var catId = this.getAttribute('data-cat-id');
        if (socket) {
          socket.emit(EVENTS.PLAYER_WEDGE_PICK, { categoryId: catId });
        }
        // Mark it locally
        state.wedges[catId] = true;
        updateWedgePie();
        // Close overlay
        overlay.classList.remove('active');
      });
    }
  }

  function animateCounter(el, target) {
    var start = 0;
    var duration = 800;
    var startTime = null;

    function step(timestamp) {
      if (!startTime) startTime = timestamp;
      var progress = Math.min((timestamp - startTime) / duration, 1);
      // Ease out
      var eased = 1 - Math.pow(1 - progress, 3);
      el.textContent = Math.round(eased * target);
      if (progress < 1) {
        requestAnimationFrame(step);
      }
    }

    requestAnimationFrame(step);
  }

  // ════════════════════════════════════════════════════════════
  // GAME OVER
  // ════════════════════════════════════════════════════════════
  function handleGameOver(data) {
    clearTimer();

    var rank = data.rank || data.position || 1;
    dom.gameOverRank.textContent = ordinal(rank);

    var score = data.score != null ? data.score : state.score;
    animateCounter(dom.gameOverScore, score);

    // Wedges display (hidden in Imposter mode)
    if (data.hideWedges) {
      dom.gameOverWedges.innerHTML = '';
      dom.gameOverWedges.classList.add('hidden');
    } else {
      dom.gameOverWedges.classList.remove('hidden');
      var wedges = data.wedges || state.wedges;
      dom.gameOverWedges.innerHTML = '';
      var catIds = ['geo', 'ent', 'hist', 'art', 'sci', 'sport'];
      for (var i = 0; i < catIds.length; i++) {
        var dot = document.createElement('div');
        dot.className = 'game-over__wedge-dot';
        if (wedges[catIds[i]]) {
          dot.classList.add('game-over__wedge-dot--earned');
          dot.style.background = catColorMap[catIds[i]];
          dot.textContent = catEmojiMap[catIds[i]];
        }
        dom.gameOverWedges.appendChild(dot);
      }
    }

    // Awards
    dom.gameOverAwards.innerHTML = '';
    var awards = data.awards || [];
    for (var j = 0; j < awards.length; j++) {
      var awardEl = document.createElement('div');
      awardEl.className = 'game-over__award';
      awardEl.textContent = '🏅 ' + (typeof awards[j] === 'string' ? awards[j] : awards[j].award || awards[j].title || awards[j].name || '');
      dom.gameOverAwards.appendChild(awardEl);
    }

    // Confetti for winner
    if (rank === 1) {
      spawnConfetti();
    }

    showScreen('gameOver');
  }

  function ordinal(n) {
    var s = ['th', 'st', 'nd', 'rd'];
    var v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  }

  function spawnConfetti() {
    dom.confettiContainer.innerHTML = '';
    var colors = ['#ffd700', '#ef4444', '#22c55e', '#6366f1', '#ff4da6', '#00b4ff', '#ff8c00', '#a855f7'];

    for (var i = 0; i < 40; i++) {
      var piece = document.createElement('div');
      piece.className = 'confetti-piece';
      piece.style.left = (Math.random() * 100) + '%';
      piece.style.background = colors[Math.floor(Math.random() * colors.length)];
      piece.style.animationDelay = (Math.random() * 2) + 's';
      piece.style.animationDuration = (2 + Math.random() * 2) + 's';
      piece.style.transform = 'rotate(' + (Math.random() * 360) + 'deg)';
      dom.confettiContainer.appendChild(piece);
    }
  }

  // ════════════════════════════════════════════════════════════
  // IMPOSTER PHONE HANDLERS
  // ════════════════════════════════════════════════════════════

  function updateSelectedGameBadge(gameType) {
    state.selectedGame = gameType === 'imposter' ? 'imposter' : 'wedgeWars';
    var isImp = state.selectedGame === 'imposter';
    document.body.classList.toggle('theme-imposter', isImp);
    document.title = isImp ? 'Imposter — Player' : 'Wedge Wars — Player';
    if (dom.joinTitleAccent) {
      dom.joinTitleAccent.textContent = isImp ? 'Imposter' : 'Wedge Wars';
    }
    if (dom.waitingGameBadge) {
      dom.waitingGameBadge.textContent = isImp ? '🕵️ Imposter' : '🎯 Wedge Wars';
    }
    if (dom.waitingStatus) {
      dom.waitingStatus.textContent = isImp
        ? 'Waiting for host to start Imposter…'
        : 'Waiting for host to start Wedge Wars…';
    }
  }

  function updatePeekToggleButton() {
    if (!dom.impPeekToggleBtn || !dom.impPeekDrawer) return;
    var isHidden = dom.impPeekDrawer.classList.contains('hidden');
    var hasUnread = isHidden && state.impUnreadWhispers > 0;
    dom.impPeekToggleBtn.classList.toggle('imp-peek-toggle--unread', hasUnread);
    if (!isHidden) {
      dom.impPeekToggleBtn.textContent = '🙈 Tap to Hide My Role';
    } else if (hasUnread) {
      dom.impPeekToggleBtn.textContent = '👁️ Tap to Peek · 💬 New';
    } else {
      dom.impPeekToggleBtn.textContent = '👁️ Tap to Peek at My Role';
    }
  }

  function startVisualTimerOnly(totalSeconds) {
    clearTimer();
    if (!totalSeconds || totalSeconds <= 0) return;
    state.timerEndTime = Date.now() + (totalSeconds * 1000);
    dom.timerBar.classList.remove('hidden');
    dom.timerBarFill.style.transition = 'none';
    dom.timerBarFill.style.width = '100%';
    dom.timerBarFill.className = 'timer-bar__fill';
    void dom.timerBarFill.offsetWidth;
    dom.timerBarFill.style.transition = 'width ' + totalSeconds + 's linear';
    dom.timerBarFill.style.width = '0%';

    var remaining = totalSeconds;
    state.timerInterval = setInterval(function () {
      remaining--;
      if (remaining <= 0) {
        clearInterval(state.timerInterval);
        state.timerInterval = null;
      }
      if (remaining <= 5) {
        dom.timerBarFill.className = 'timer-bar__fill timer-bar__fill--urgent';
      } else if (remaining <= Math.ceil(totalSeconds * 0.33)) {
        dom.timerBarFill.className = 'timer-bar__fill timer-bar__fill--warning';
      }
    }, 1000);
  }

  function handleImpRoleReveal(data) {
    clearTimer();
    updateSelectedGameBadge('imposter');
    state.impRole = data;
    state.impRoleVisible = false;
    state.impHasPeeked = Boolean(data.alreadyReady);
    state.impReadySent = Boolean(data.alreadyReady);
    state.impWhispers = Array.isArray(data.whispers) ? data.whispers.slice() : [];
    state.impNotes = [];
    state.impUnreadWhispers = 0;

    dom.impPhoneRoundPill.textContent = 'WORD ' + data.roundNumber + ' OF ' + data.totalRounds;
    dom.impPhoneCluesPill.textContent = data.clueRoundsPerWord + ' Clue Round' + (data.clueRoundsPerWord !== 1 ? 's' : '');

    // Populate revealed side (kept hidden until player taps card)
    if (data.isImposter) {
      dom.impRoleBadge.textContent = '🕵️ IMPOSTER';
      dom.impRoleBadge.className = 'imp-role-badge imp-role-badge--imposter';
      dom.impRoleWord.textContent = 'YOU ARE THE IMPOSTER';
    } else {
      dom.impRoleBadge.textContent = '✅ CREW';
      dom.impRoleBadge.className = 'imp-role-badge';
      dom.impRoleWord.textContent = data.word || '';
    }

    // Category + Hint pills
    var metaHtml = '';
    if (data.category) {
      metaHtml += '<span class="imp-phone-pill">' + escapeHtml(data.categoryEmoji || '🕵️') + ' ' + escapeHtml(data.category) + '</span>';
    }
    if (data.isImposter && data.hint) {
      metaHtml += '<span class="imp-phone-pill">💡 Hint: ' + escapeHtml(data.hint) + '</span>';
    }
    dom.impRoleMeta.innerHTML = metaHtml;

    // Co-imposters (when Imposters know each other is enabled)
    if (data.isImposter && data.coImposters && data.coImposters.length > 0) {
      var names = data.coImposters.map(function (c) { return (c.emoji || '🕵️') + ' ' + c.name; }).join(', ');
      dom.impRolePartners.textContent = '👥 Partner(s): ' + names;
      dom.impRolePartners.classList.remove('hidden');
    } else {
      dom.impRolePartners.classList.add('hidden');
    }

    // Populate collapsible peek drawer
    syncPeekDrawer();

    if (data.alreadyReady) {
      dom.impReadyBtn.disabled = true;
      dom.impReadyBtn.textContent = '✓ Ready — waiting for others…';
    } else {
      dom.impReadyBtn.disabled = true;
      dom.impReadyBtn.textContent = 'Tap card above to view role';
    }
    renderImpRoleCardVisibility();
    showScreen('imposterRole');
  }

  function renderImpRoleCardVisibility() {
    if (!dom.impRoleCard) return;
    if (state.impRoleVisible && state.impRole) {
      dom.impRoleMasked.classList.add('hidden');
      dom.impRoleRevealed.classList.remove('hidden');
      dom.impRoleCard.className = 'imp-role-card ' + (state.impRole.isImposter ? 'imp-role-card--imposter' : 'imp-role-card--crew');
    } else {
      dom.impRoleMasked.classList.remove('hidden');
      dom.impRoleRevealed.classList.add('hidden');
      dom.impRoleCard.className = 'imp-role-card imp-role-card--hidden';
    }
  }

  function syncPeekDrawer() {
    if (!state.impRole) return;
    var r = state.impRole;
    dom.impPeekRoleLine.textContent = r.isImposter ? '🕵️ YOU ARE THE IMPOSTER' : '✅ SECRET WORD';
    dom.impPeekWordLine.textContent = r.isImposter ? 'Blend in!' : (r.word || '');
    var parts = [];
    if (r.category) parts.push((r.categoryEmoji || '') + ' ' + r.category);
    if (r.isImposter && r.hint) parts.push('💡 Hint: ' + r.hint);
    if (r.isImposter && r.coImposters && r.coImposters.length > 0) {
      parts.push('👥 ' + r.coImposters.map(function (c) { return c.name; }).join(', '));
    }
    dom.impPeekMetaLine.textContent = parts.join(' · ');

    if (r.isImposter && state.impWhispers.length > 0) {
      dom.impPeekWhispers.classList.remove('hidden');
      dom.impPeekWhispers.innerHTML = state.impWhispers.map(function (w) {
        return '<div class="imp-whisper-bubble"><strong>' + escapeHtml(w.fromEmoji || '🕵️') + ' ' + escapeHtml(w.fromName) + ':</strong> ' + escapeHtml(w.text) + '</div>';
      }).join('');
    } else if (state.impNotes.length > 0) {
      dom.impPeekWhispers.classList.remove('hidden');
      dom.impPeekWhispers.innerHTML = state.impNotes.map(function (note) {
        return '<div class="imp-whisper-bubble"><strong>📝 My Note:</strong> ' + escapeHtml(note) + '</div>';
      }).join('');
    } else {
      dom.impPeekWhispers.classList.add('hidden');
      dom.impPeekWhispers.innerHTML = '';
    }
  }

  function handleImpClueTurn(data) {
    clearTimer();
    dom.impPeekDrawer.classList.add('hidden');
    updatePeekToggleButton();

    dom.impPhonePhasePill.textContent = 'CLUE ROUND ' + data.clueCycle + ' OF ' + data.clueRoundsPerWord;
    dom.impPhoneWordPill.textContent = 'WORD ' + data.roundNumber + ' OF ' + data.totalRounds;

    var isMe = data.speaker && data.speaker.id === state.playerId;
    dom.impTurnCard.classList.toggle('imp-turn-card--yours', isMe);
    if (isMe) {
      dom.impTurnEmoji.textContent = '🎤';
      dom.impTurnHeading.textContent = "It's YOUR Turn!";
      dom.impTurnSub.textContent = 'Say your clue out loud now!';
      if (navigator.vibrate) navigator.vibrate([80, 40, 80]);
    } else {
      dom.impTurnEmoji.textContent = (data.speaker && data.speaker.emoji) || '👂';
      dom.impTurnHeading.textContent = ((data.speaker && data.speaker.name) || 'Player') + ' is speaking';
      dom.impTurnSub.textContent = 'Listen closely for clues — or a bluff!';
    }
    showScreen('imposterClues');
  }

  function handleImpIntermissionStart(data) {
    state.impIntSubmitted = Boolean(data.alreadySubmitted);
    state.impIntMode = data.mode || 'note';
    dom.impIntRoundPill.textContent = 'AFTER CLUE ROUND ' + data.completedClueRound;
    dom.impIntNextPill.textContent = 'Next: Clue Round ' + data.nextClueRound;

    dom.impIntInput.value = '';
    dom.impIntInput.disabled = state.impIntSubmitted;
    dom.impIntSubmitBtn.disabled = state.impIntSubmitted;
    dom.impIntSkipBtn.disabled = state.impIntSubmitted;
    if (state.impIntSubmitted) {
      dom.impIntStatus.textContent = '✓ Locked in — waiting for next clue round…';
      dom.impIntStatus.classList.remove('hidden');
    } else {
      dom.impIntStatus.classList.add('hidden');
      dom.impIntStatus.textContent = '';
    }

    if (data.mode === 'whisper') {
      var partners = (data.coImposters || []).map(function (c) { return (c.emoji || '🕵️') + ' ' + c.name; }).join(', ');
      dom.impIntTitle.textContent = '🕵️ Partner Whisper (1 text max)';
      dom.impIntSub.textContent = 'Private 1-text to: ' + (partners || 'your partner') + '. Crew sees a decoy screen!';
      dom.impIntInput.placeholder = 'Send 1 quick message to your partner…';
      dom.impIntSubmitBtn.textContent = 'Send (1/1)';
      state.impWhispers = (data.previousWhispers || []).slice();
      renderIntermissionFeed();
    } else {
      dom.impIntTitle.textContent = '📝 Private Suspicion Note';
      dom.impIntSub.textContent = 'Jot down who seems suspicious — saved privately in your Peek drawer.';
      dom.impIntInput.placeholder = 'Who is acting sus? (optional)…';
      dom.impIntSubmitBtn.textContent = 'Lock Note';
      renderIntermissionFeed();
    }

    startVisualTimerOnly(data.timerSeconds);
    showScreen('imposterIntermission');
  }

  function renderIntermissionFeed() {
    if (!dom.impIntFeed) return;
    if (state.impIntMode === 'whisper') {
      dom.impIntFeed.innerHTML = state.impWhispers.map(function (w) {
        return '<div class="imp-whisper-bubble"><strong>' + escapeHtml(w.fromEmoji || '🕵️') + ' ' + escapeHtml(w.fromName) + ':</strong> ' + escapeHtml(w.text) + '</div>';
      }).join('');
    } else {
      dom.impIntFeed.innerHTML = state.impNotes.map(function (note) {
        return '<div class="imp-whisper-bubble"><strong>📝 My Note:</strong> ' + escapeHtml(note) + '</div>';
      }).join('');
    }
    dom.impIntFeed.scrollTop = dom.impIntFeed.scrollHeight;
  }

  function handleImpWhisperReceived(msg) {
    state.impWhispers.push(msg);
    if (msg.fromId !== state.playerId) {
      state.impUnreadWhispers++;
    }
    renderIntermissionFeed();
    syncPeekDrawer();
    updatePeekToggleButton();
    if (navigator.vibrate) navigator.vibrate(60);
  }

  function submitIntermission(skip) {
    if (state.impIntSubmitted) return;
    var text = skip ? '' : dom.impIntInput.value.trim();
    state.impIntSubmitted = true;
    dom.impIntInput.disabled = true;
    dom.impIntSubmitBtn.disabled = true;
    dom.impIntSkipBtn.disabled = true;

    if (state.impIntMode === 'whisper') {
      dom.impIntStatus.textContent = (!skip && text)
        ? '✓ Whisper sent (1/1) — waiting for next clue round…'
        : '✓ Ready — waiting for next clue round…';
    } else {
      if (!skip && text) {
        state.impNotes.push(text);
        renderIntermissionFeed();
        syncPeekDrawer();
        dom.impIntStatus.textContent = '✓ Note saved to your Peek drawer — waiting…';
      } else {
        dom.impIntStatus.textContent = '✓ Locked in — waiting for next clue round…';
      }
    }
    dom.impIntStatus.classList.remove('hidden');

    if (socket) {
      socket.emit(IMPOSTER_EVENTS.INTERMISSION_SUBMIT, {
        text: state.impIntMode === 'whisper' ? text : '',
        skip: Boolean(skip),
      });
    }
  }

  function handleImpDiscussion(data) {
    clearTimer();
    dom.impPeekDrawer.classList.add('hidden');
    updatePeekToggleButton();
    dom.impPhonePhasePill.textContent = '💬 DISCUSSION';
    dom.impPhoneWordPill.textContent = 'WORD ' + data.roundNumber + ' OF ' + data.totalRounds;
    dom.impTurnCard.classList.remove('imp-turn-card--yours');
    dom.impTurnEmoji.textContent = '💬';
    dom.impTurnHeading.textContent = 'Discussion Time!';
    dom.impTurnSub.textContent = 'Debate out loud — voting opens soon!';
    startVisualTimerOnly(data.timerSeconds);
    showScreen('imposterClues');
  }

  function handleImpVotingStart(data) {
    state.impVoteSent = Boolean(data.votedTarget);
    state.impVoteOpen = true;
    state.impSelectedCandidate = data.votedTarget || null;
    dom.impVoteGrid.innerHTML = '';

    var candidates = data.candidates || [];
    for (var i = 0; i < candidates.length; i++) {
      var c = candidates[i];
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'imp-vote-card' + (state.impSelectedCandidate && state.impSelectedCandidate.id === c.id ? ' imp-vote-card--selected' : '');
      btn.setAttribute('data-target-id', c.id);
      btn.setAttribute('data-letter', (c.name || 'P').trim().charAt(0).toUpperCase());
      btn.innerHTML =
        '<span class="imp-vote-emoji">' + escapeHtml(c.emoji || '🎮') + '</span>' +
        '<span class="imp-vote-name">' + escapeHtml(c.name) + '</span>';

      btn.addEventListener('click', (function (candidate, buttonEl) {
        return function () {
          if (!state.impVoteOpen) return;
          state.impSelectedCandidate = candidate;
          var allCards = dom.impVoteGrid.querySelectorAll('.imp-vote-card');
          for (var k = 0; k < allCards.length; k++) {
            allCards[k].classList.remove('imp-vote-card--selected');
          }
          buttonEl.classList.add('imp-vote-card--selected');
          dom.impVoteConfirmBtn.textContent = 'Confirm Vote: ' + (candidate.emoji || '🎮') + ' ' + candidate.name;
          dom.impVoteConfirmWrap.classList.remove('hidden');
        };
      })(c, btn));

      dom.impVoteGrid.appendChild(btn);
    }

    if (data.votedTarget) {
      dom.impVoteGrid.classList.add('hidden');
      dom.impVoteConfirmWrap.classList.add('hidden');
      dom.impVoteLocked.classList.remove('hidden');
      dom.impVoteLockedText.textContent = 'Voted for ' + (data.votedTarget.emoji || '🎮') + ' ' + data.votedTarget.name;
      if (dom.impVoteLockedSub) dom.impVoteLockedSub.textContent = 'Waiting for everyone else to vote…';
      if (dom.impVoteChangeBtn) dom.impVoteChangeBtn.classList.remove('hidden');
    } else {
      dom.impVoteLocked.classList.add('hidden');
      dom.impVoteConfirmWrap.classList.add('hidden');
      dom.impVoteGrid.classList.remove('hidden');
    }

    startVisualTimerOnly(data.timerSeconds);
    showScreen('imposterVote');
  }

  function handleImpGuessStart(data) {
    state.impGuessSent = false;
    if (data.isGuesser) {
      dom.impGuessActiveCard.classList.remove('hidden');
      dom.impGuessWaitCard.classList.add('hidden');
      dom.impGuessCatHint.textContent = data.category
        ? 'Category: ' + data.category + ' — Nail the word to steal the round!'
        : 'Nail the secret word to steal the round!';
      dom.impGuessInput.value = '';
      dom.impGuessInput.disabled = false;
      dom.impGuessSubmitBtn.disabled = true;
      dom.impGuessSubmitBtn.textContent = 'Submit Final Guess';
    } else {
      dom.impGuessActiveCard.classList.add('hidden');
      dom.impGuessWaitCard.classList.remove('hidden');
      dom.impGuessWaitHeading.textContent = ((data.imposter && data.imposter.emoji) || '🕵️') + ' ' + ((data.imposter && data.imposter.name) || 'Imposter') + ' was caught!';
      dom.impGuessWaitSub.textContent = 'Waiting for their last-chance word guess…';
    }
    startVisualTimerOnly(data.timerSeconds);
    showScreen('imposterGuess');
  }

  function submitImposterGuess() {
    if (state.impGuessSent) return;
    var guess = dom.impGuessInput.value.trim();
    if (!guess) return;
    state.impGuessSent = true;
    dom.impGuessInput.disabled = true;
    dom.impGuessSubmitBtn.disabled = true;
    dom.impGuessSubmitBtn.textContent = 'Judging guess…';
    if (socket) {
      socket.emit(IMPOSTER_EVENTS.PLAYER_GUESS, { guess: guess });
    }
  }

  function handleImpRoundResults(data) {
    clearTimer();
    var myEntry = null;
    var myRank = 1;
    var board = data.scoreboard || [];
    for (var i = 0; i < board.length; i++) {
      if (board[i].id === state.playerId) {
        myEntry = board[i];
        myRank = i + 1;
        break;
      }
    }

    var pts = myEntry ? (myEntry.roundPoints || 0) : 0;
    state.score = myEntry ? myEntry.score : state.score;

    if (data.outcome === 'crewWin') {
      dom.impPhoneResIcon.textContent = '🎉';
      dom.impPhoneResTitle.textContent = 'Crew Wins!';
    } else if (data.outcome === 'imposterSteal') {
      dom.impPhoneResIcon.textContent = '🎯';
      dom.impPhoneResTitle.textContent = 'Imposter Stole the Win!';
    } else if (data.outcome === 'chaosNoImposters') {
      dom.impPhoneResIcon.textContent = '🤯';
      dom.impPhoneResTitle.textContent = 'Chaos: 0 Imposters!';
    } else if (data.outcome === 'chaosAllImposters') {
      dom.impPhoneResIcon.textContent = '🤯';
      dom.impPhoneResTitle.textContent = 'Chaos: All Imposters!';
    } else {
      dom.impPhoneResIcon.textContent = '🕵️';
      dom.impPhoneResTitle.textContent = 'Imposter Escaped!';
    }

    dom.impPhoneResWord.textContent = data.secretWord || '—';
    dom.impPhoneResPoints.textContent = (pts > 0 ? '+' : '') + pts;
    dom.impPhoneResPoints.style.color = pts > 0 ? '#4ade80' : '#8892a4';
    dom.impPhoneResTotal.textContent = state.score;
    dom.impPhoneResRank.textContent = '#' + myRank;
    dom.impPhoneResNext.textContent = data.isLastRound
      ? 'Final results coming up…'
      : 'Next word starting soon…';

    if (pts > 0 && !data.override) {
      showScorePopup('+' + pts);
      triggerVibration(true);
    }

    showScreen('imposterRoundResults');
  }

  function handleImpGameOver(data) {
    clearTimer();
    var scores = data.finalScores || [];
    var myRank = 1;
    var myScore = state.score;
    for (var i = 0; i < scores.length; i++) {
      if (scores[i].id === state.playerId) {
        myRank = i + 1;
        myScore = scores[i].score;
        break;
      }
    }
    handleGameOver({
      rank: myRank,
      score: myScore,
      wedges: {},
      hideWedges: true,
      awards: (data.awards || []).map(function (a) {
        return a.icon + ' ' + a.name + ': ' + a.winner;
      }),
    });
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // ════════════════════════════════════════════════════════════
  // MOBILE PREVENTION
  // ════════════════════════════════════════════════════════════
  function preventMobileIssues() {
    // Pull-to-refresh / overscroll is handled declaratively via CSS overscroll-behavior-y: none

    // Prevent text selection on buttons
    document.addEventListener('selectstart', function (e) {
      var el = e.target && typeof e.target.closest === 'function'
        ? e.target
        : (e.target && e.target.parentElement);
      if (el && typeof el.closest === 'function' && el.closest('button')) {
        e.preventDefault();
      }
    });

    // Handle iOS keyboard: adjust viewport when keyboard opens
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', function () {
        var screens = document.querySelectorAll('.screen');
        for (var i = 0; i < screens.length; i++) {
          screens[i].style.height = window.visualViewport.height + 'px';
        }
      });
    }
  }

  // ════════════════════════════════════════════════════════════
  // BOOT
  // ════════════════════════════════════════════════════════════
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();
