/* ============================================================
   Double J's Arcade Wedge Wars — Player Phone JS
   Vanilla JS, no frameworks. Socket.io for server communication.
   ============================================================ */

(function () {
  'use strict';

  // ─── State ───
  var state = {
    playerId: null,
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
    dom.scorePopup      = document.getElementById('scorePopup');

    // Join
    dom.joinScreen      = document.getElementById('join');
    dom.usernameInput   = document.getElementById('usernameInput');
    dom.emojiGrid       = document.getElementById('emojiGrid');
    dom.emojiPreview    = document.getElementById('emojiPreview');
    dom.joinBtn         = document.getElementById('joinBtn');
    dom.joinError       = document.getElementById('joinError');

    // Waiting
    dom.waitingScreen   = document.getElementById('waiting');
    dom.waitingEmoji    = document.getElementById('waitingEmoji');
    dom.waitingName     = document.getElementById('waitingName');
    dom.playerCount     = document.getElementById('playerCount');

    // Question
    dom.questionScreen  = document.getElementById('question');
    dom.categoryBadge   = document.getElementById('categoryBadge');
    dom.roundTypeBadge  = document.getElementById('roundTypeBadge');
    dom.questionCounter = document.getElementById('questionCounter');
    dom.questionText    = document.getElementById('questionText');
    dom.answerArea      = document.getElementById('answerArea');

    // Waiting Results
    dom.waitingResultsScreen = document.getElementById('waitingResults');

    // Result
    dom.resultScreen    = document.getElementById('result');
    dom.resultIcon      = document.getElementById('resultIcon');
    dom.resultHeading   = document.getElementById('resultHeading');
    dom.resultAnswer    = document.getElementById('resultAnswer');
    dom.resultPoints    = document.getElementById('resultPoints');
    dom.resultTotal     = document.getElementById('resultTotal');

    // Round Results
    dom.roundResultsScreen = document.getElementById('roundResults');
    dom.roundRank       = document.getElementById('roundRank');
    dom.roundScore      = document.getElementById('roundScore');
    dom.wedgeEarned     = document.getElementById('wedgeEarned');
    dom.wedgeEarnedEmoji = document.getElementById('wedgeEarnedEmoji');
    dom.wedgeEarnedText = document.getElementById('wedgeEarnedText');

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
    }
    var target = document.getElementById(id);
    if (target) {
      target.classList.remove('hidden');
      // Force reflow so the transition fires
      void target.offsetWidth;
      target.classList.add('screen--active');
    }
    state.currentScreen = id;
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
      showScreen('waiting');
      // Tell server we want to return to lobby
      if (socket && socket.connected) {
        socket.emit(EVENTS.RETURN_TO_LOBBY);
      }
    });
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
        });
      }
    });

    socket.on('disconnect', function () {
      state.connected = false;
      dom.connectionText.textContent = 'Reconnecting…';
      dom.connectionStatus.classList.remove('hidden');
      if (state.playerId) {
        dom.reconnectOverlay.classList.remove('hidden');
      }
    });

    socket.on('reconnect_attempt', function () {
      dom.connectionText.textContent = 'Reconnecting…';
    });

    // ─── Server → Player events ───

    socket.on(EVENTS.JOIN_SUCCESS, function (data) {
      state.joinPending = false;
      state.playerId = data.playerId || data.id;
      state.score = data.score || 0;
      state.wedges = data.wedges || {};

      dom.waitingEmoji.textContent = state.playerEmoji;
      dom.waitingName.textContent = state.playerName;
      showScreen('waiting');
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
    });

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

    socket.on(EVENTS.GAME_WAITING, function () {
      clearTimer();
      showScreen('waitingResults');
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
    });

    socket.on(EVENTS.GAME_RESUMED, function (data) {
      var resumeSec = (data && data.remainingSeconds) || state.timerPausedRemaining;
      state.timerPausedRemaining = null;
      if (state.currentScreen === 'question' && !state.hasAnswered && resumeSec && resumeSec > 0) {
        startTimer(resumeSec, state.timerAutoSubmit);
      }
    });

    socket.on(EVENTS.RETURN_TO_LOBBY, function () {
      clearTimer();
      state.score = 0;
      state.wedges = {};
      state.hasAnswered = false;
      if (state.playerId) {
        showScreen('waiting');
      } else {
        showScreen('join');
      }
    });
  }

  // ════════════════════════════════════════════════════════════
  // QUESTION HANDLING
  // ════════════════════════════════════════════════════════════
  function handleQuestion(data) {
    state.hasAnswered = false;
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
    var isMyTurn = data.currentPlayerId === state.playerId;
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

    clearTimer();
    if (data.timerSeconds && data.timerSeconds > 0) {
      startTimer(data.timerSeconds, false);
    }
  }

  function handleGrabBagPick(data) {
    if (!data) return;
    clearTimer();
    var btn = dom.answerArea.querySelector('.grab-bag-btn[data-index="' + data.optionIndex + '"]');
    if (btn) {
      btn.classList.remove('grab-bag-btn--disabled');
      btn.classList.add('grab-bag-btn--picked');
      btn.classList.add(data.correct ? 'grab-bag-btn--correct' : 'grab-bag-btn--wrong');
    }
    if (data.playerId === state.playerId && data.eliminated) {
      var btns = dom.answerArea.querySelectorAll('.grab-bag-btn');
      for (var i = 0; i < btns.length; i++) {
        btns[i].classList.add('grab-bag-btn--disabled');
      }
    }
  }

  // ─── Close Call ───
  function renderCloseCall(data, catColor) {
    var answers = data.answers || data.options || [];
    var letters = ['1', '2', '3', '4', '5'];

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
      renderStealMCAnswers(data);
    } else {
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
    dom.questionText.textContent = data.question || 'Choose a category for your question!';
    dom.answerArea.innerHTML = '';

    renderCategoryPick(data);

    if (data.timerSeconds && data.timerSeconds > 0) {
      startTimer(data.timerSeconds);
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

    // Icon
    if (correct) {
      dom.resultIcon.textContent = '✅';
      dom.resultIcon.className = 'result__icon result__icon--correct';
      dom.resultHeading.textContent = 'Correct!';
      dom.resultHeading.className = 'result__heading result__heading--correct';
    } else {
      dom.resultIcon.textContent = '❌';
      dom.resultIcon.className = 'result__icon result__icon--incorrect';
      dom.resultHeading.textContent = 'Incorrect';
      dom.resultHeading.className = 'result__heading result__heading--incorrect';
    }

    // Correct answer display — show for all results
    if (data.correctAnswer) {
      var answerText = typeof data.correctAnswer === 'string'
        ? data.correctAnswer
        : (data.correctAnswer.text || 'N/A');
      dom.resultAnswer.textContent = correct
        ? 'Answer: ' + answerText
        : 'The answer was: ' + answerText;
      dom.resultAnswer.classList.remove('hidden');
    } else {
      dom.resultAnswer.classList.add('hidden');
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
      '<div class="wedge-pick-title">🥧 You earned a wedge!</div>' +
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

    // Wedges display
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
  // MOBILE PREVENTION
  // ════════════════════════════════════════════════════════════
  function preventMobileIssues() {
    // Prevent pull-to-refresh / overscroll
    document.body.addEventListener('touchmove', function (e) {
      // Allow scrolling within scrollable containers
      var el = e.target;
      while (el && el !== document.body) {
        if (el.scrollHeight > el.clientHeight) {
          var style = window.getComputedStyle(el);
          var overflow = style.overflowY;
          if (overflow === 'auto' || overflow === 'scroll') {
            return; // allow natural scroll
          }
        }
        el = el.parentElement;
      }
      // Prevent default overscroll on body
      if (document.body.scrollTop === 0) {
        e.preventDefault();
      }
    }, { passive: false });

    // Prevent text selection on buttons
    document.addEventListener('selectstart', function (e) {
      if (e.target.closest('button')) {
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
