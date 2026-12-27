/* ============================================================
   Double J's Arcade: Wedge Wars — Final Wager Controller
   ============================================================ */

const path = require('path');
const {
  EVENTS,
  CATEGORIES,
  GAME_STATES,
  FINAL_WAGER_CONFIG,
} = require(path.join(__dirname, '..', 'public', 'shared', 'socket-helpers.js'));
const questionGenerator = require('./questionGenerator');
const geminiClient = require('./geminiClient');

const LIVE_QUESTION_TIMEOUT_MS = 8000;

class FinalWagerController {
  constructor(gm) {
    this.gm = gm;
    this.epoch = 0;
    this.reset();
  }

  /**
   * Reset all internal Final Wager state and bump epoch to cancel any in-flight async work.
   */
  reset() {
    this.epoch += 1;
    if (this.liveGenTimeout) {
      clearTimeout(this.liveGenTimeout);
      this.liveGenTimeout = null;
    }
    if (this.liveGenController) {
      try { this.liveGenController.abort(); } catch (_) {}
      this.liveGenController = null;
    }
    this.active = false;
    this.question = null;
    this.inputMode = 'mc';
    this.wagers = new Map();
    this.maxWagers = new Map();
    this.answers = new Map();
    this.preWagerScores = new Map();
    this.preWagerWedges = new Map();
    this.verdicts = new Map();
    this.lastStakeHostPayload = null;
    this.lastQuestionHostPayload = null;
    this.lastRevealHostPayload = null;
    this.stakeDeadline = null;
    this.questionDeadline = null;
    this.revealAutoAdvanceMs = FINAL_WAGER_CONFIG.revealMs;
  }

  // ───────────────────────────────────────────────────────────
  // Phase 1: Stake / Wager Selection
  // ───────────────────────────────────────────────────────────

  async startStake() {
    this.reset();
    const stakeEpoch = this.epoch;
    this.active = true;
    if (typeof this.gm._clearTimer === 'function') {
      this.gm._clearTimer();
    }

    const liveLlmAvailable = Boolean(
      !this.gm.testMode &&
      !this.gm.offlineOnly &&
      !this.gm.offlineFallbackActive &&
      typeof geminiClient.hasApiKey === 'function' &&
      geminiClient.hasApiKey()
    );

    let selectedQuestion = null;
    let resolvedInputMode = 'mc';

    if (liveLlmAvailable && typeof geminiClient.generateQuestions === 'function') {
      this.gm.state = GAME_STATES.LOADING;
      this._emitToHost(EVENTS.GAME_LOADING, {
        message: 'Preparing Final Wager...',
        progress: 85,
      });
      for (const [, player] of this.gm.players) {
        if (!player.disconnected) {
          this._emitToPlayer(player, EVENTS.GAME_WAITING, {
            message: 'Preparing Final Wager...',
          });
        }
      }

      const randomCat = CATEGORIES[Math.floor(Math.random() * CATEGORIES.length)];
      const controller = new AbortController();
      this.liveGenController = controller;
      this.liveGenTimeout = setTimeout(() => controller.abort(), LIVE_QUESTION_TIMEOUT_MS);
      try {
        const generated = await geminiClient.generateQuestions(
          randomCat.name,
          'freeText',
          this.gm.difficulty || 'Standard',
          1,
          {
            customTopic: this.gm.customTopic || '',
            usedQuestionHints: Array.isArray(this.gm.usedQuestionHints) ? this.gm.usedQuestionHints : [],
            signal: controller.signal,
          }
        );
        if (this.liveGenTimeout) {
          clearTimeout(this.liveGenTimeout);
          this.liveGenTimeout = null;
        }
        this.liveGenController = null;

        if (stakeEpoch !== this.epoch || !this.active) {
          return;
        }

        if (Array.isArray(generated) && generated[0] && typeof generated[0].question === 'string' && typeof generated[0].answer === 'string') {
          selectedQuestion = this._normalizeQuestion({
            ...generated[0],
            category: generated[0].category || randomCat.id,
          }, randomCat.id);
          resolvedInputMode = 'freeText';
        }
      } catch (err) {
        if (this.liveGenTimeout) {
          clearTimeout(this.liveGenTimeout);
          this.liveGenTimeout = null;
        }
        this.liveGenController = null;
        if (stakeEpoch !== this.epoch || !this.active) {
          return;
        }
        console.warn(`[FinalWager] Live LLM question generation failed, using offline bank (MC): ${err.message}`);
        selectedQuestion = null;
        resolvedInputMode = 'mc';
      }
    }

    if (!selectedQuestion) {
      try {
        const offlineRaw = questionGenerator.pickOfflineFinalWagerQuestion(
          this.gm.difficulty || 'Standard',
          this.gm.usedQuestions
        );
        selectedQuestion = this._normalizeQuestion(offlineRaw);
      } catch (err) {
        console.warn(`[FinalWager] Offline bank lookup failed, using built-in fallback: ${err.message}`);
        selectedQuestion = this._normalizeQuestion({
          category: 'geo',
          question: 'What is the largest ocean on Earth?',
          answer: 'Pacific Ocean',
          acceptableAnswers: ['Pacific'],
          options: ['Atlantic Ocean', 'Indian Ocean', 'Pacific Ocean', 'Arctic Ocean'],
          correctIndex: 2,
        });
      }
      resolvedInputMode = 'mc';
    }

    if (stakeEpoch !== this.epoch || !this.active) {
      return;
    }

    this.question = selectedQuestion;
    this.inputMode = resolvedInputMode;
    this.gm.state = GAME_STATES.FINAL_WAGER_STAKE;

    if (typeof this.gm._recordUsedQuestions === 'function') {
      this.gm._recordUsedQuestions({ questions: [this.question] });
    }

    // Snapshot maxWagers for all players (with 200-pt comeback floor)
    for (const [playerId, player] of this.gm.players) {
      const score = Math.max(0, Number(player.score) || 0);
      const maxWager = Math.max(score, FINAL_WAGER_CONFIG.comebackFloor);
      this.maxWagers.set(playerId, maxWager);
    }

    const catMeta = this._resolveCategoryMeta(this.question.category);
    const endgameMeta = this._getEndgameMeta();
    this.stakeDeadline = Date.now() + FINAL_WAGER_CONFIG.stakeSeconds * 1000;

    const hostPayload = {
      category: catMeta.id,
      categoryName: catMeta.name,
      categoryEmoji: catMeta.emoji,
      categoryColor: catMeta.color,
      timerSeconds: FINAL_WAGER_CONFIG.stakeSeconds,
      endgameType: endgameMeta.endgameType,
      endgameLabel: endgameMeta.endgameLabel,
      finaleWedgeNote: endgameMeta.finaleWedgeNote,
      inputMode: this.inputMode,
      players: this._buildStakePlayersList(),
    };
    this.lastStakeHostPayload = hostPayload;
    this._emitToHost(EVENTS.GAME_FINAL_WAGER_STAKE, hostPayload);

    for (const [, player] of this.gm.players) {
      if (player.disconnected) continue;
      this._emitToPlayer(
        player,
        EVENTS.GAME_FINAL_WAGER_STAKE,
        this._buildPlayerStakePayload(player, FINAL_WAGER_CONFIG.stakeSeconds)
      );
    }

    this.gm._scheduleTimer(FINAL_WAGER_CONFIG.stakeSeconds * 1000, () => {
      this.startQuestion();
    });
  }

  submitWager(playerId, rawAmount) {
    if (this.gm.state !== GAME_STATES.FINAL_WAGER_STAKE || !this.question) return;
    const player = this.gm.players.get(playerId);
    if (!player) return;
    if (this.wagers.has(playerId)) return; // idempotent ignore once locked in

    const maxWager = this.maxWagers.has(playerId)
      ? this.maxWagers.get(playerId)
      : Math.max(Math.max(0, Number(player.score) || 0), FINAL_WAGER_CONFIG.comebackFloor);

    const parsed = typeof rawAmount === 'number'
      ? rawAmount
      : (typeof rawAmount === 'string' && rawAmount.trim() !== '' ? Number(rawAmount) : NaN);
    let amount = Number.isFinite(parsed) ? Math.floor(parsed) : 0;
    if (amount < 0) amount = 0;
    if (amount > maxWager) amount = maxWager;

    this.wagers.set(playerId, amount);

    if (this.lastStakeHostPayload) {
      this.lastStakeHostPayload.players = this._buildStakePlayersList();
    }

    const remainingSec = this._getRemainingTimerSeconds(this.stakeDeadline, FINAL_WAGER_CONFIG.stakeSeconds);
    this._emitToPlayer(
      player,
      EVENTS.GAME_FINAL_WAGER_STAKE,
      {
        ...this._buildPlayerStakePayload(player, remainingSec),
        wagerLocked: true,
      }
    );

    this._emitToHost(EVENTS.GAME_PLAYER_ANSWERED, {
      playerId,
      playerName: player.name,
      wagerLocked: true,
      answered: this.wagers.size,
      total: this._getConnectedPlayerCount(),
    });

    if (this._allConnectedPlayersWagered()) {
      this.gm._clearTimer();
      this.startQuestion();
    }
  }

  // ───────────────────────────────────────────────────────────
  // Phase 2: Final Wager Question
  // ───────────────────────────────────────────────────────────

  startQuestion() {
    if (this.gm.state !== GAME_STATES.FINAL_WAGER_STAKE || !this.question) return;

    // Default unsubmitted wagers to 0 and snapshot pre-wager scores & wedges for EVERY player
    for (const [playerId, player] of this.gm.players) {
      if (!this.wagers.has(playerId)) {
        this.wagers.set(playerId, 0);
      }
      this.preWagerScores.set(playerId, Number(player.score) || 0);
      this.preWagerWedges.set(playerId, {
        wedges: { ...(player.wedges || {}) },
        wedgeColors: Array.isArray(player.wedgeColors)
          ? player.wedgeColors.map((wc) => (wc && typeof wc === 'object' ? { ...wc } : wc))
          : [],
      });
    }

    this.gm.state = GAME_STATES.FINAL_WAGER_QUESTION;
    this.questionDeadline = Date.now() + FINAL_WAGER_CONFIG.questionSeconds * 1000;

    const catMeta = this._resolveCategoryMeta(this.question && this.question.category);
    const hostPayload = {
      category: catMeta.id,
      categoryName: catMeta.name,
      categoryEmoji: catMeta.emoji,
      categoryColor: catMeta.color,
      question: this.question ? this.question.question : '',
      inputMode: this.inputMode,
      ...(this.inputMode === 'mc' && this.question ? { options: this.question.options } : {}),
      timerSeconds: FINAL_WAGER_CONFIG.questionSeconds,
      players: this._buildQuestionPlayersList(),
    };
    this.lastQuestionHostPayload = hostPayload;
    this._emitToHost(EVENTS.GAME_FINAL_WAGER_QUESTION, hostPayload);

    for (const [, player] of this.gm.players) {
      if (player.disconnected) continue;
      this._emitToPlayer(
        player,
        EVENTS.GAME_FINAL_WAGER_QUESTION,
        this._buildPlayerQuestionPayload(player, FINAL_WAGER_CONFIG.questionSeconds)
      );
    }

    this.gm._scheduleTimer(FINAL_WAGER_CONFIG.questionSeconds * 1000, () => {
      this.reveal();
    });
  }

  submitAnswer(playerId, rawAnswer) {
    if (this.gm.state !== GAME_STATES.FINAL_WAGER_QUESTION) return;
    const player = this.gm.players.get(playerId);
    if (!player) return;
    if (this.answers.has(playerId)) return; // ignore duplicates

    let sanitizedAnswer = rawAnswer;
    if (this.inputMode === 'mc') {
      if (rawAnswer === null || rawAnswer === undefined) {
        sanitizedAnswer = null;
      } else if (typeof rawAnswer === 'number' || (typeof rawAnswer === 'string' && rawAnswer.trim() !== '')) {
        const idx = Number(rawAnswer);
        const optionCount = (this.question && Array.isArray(this.question.options))
          ? this.question.options.length
          : 4;
        if (!Number.isInteger(idx) || idx < 0 || idx >= optionCount) {
          return;
        }
        sanitizedAnswer = idx;
      } else {
        return;
      }
    } else {
      if (rawAnswer === null || rawAnswer === undefined) {
        sanitizedAnswer = '';
      } else if (typeof rawAnswer === 'string' || typeof rawAnswer === 'number' || typeof rawAnswer === 'boolean') {
        sanitizedAnswer = String(rawAnswer).trim().slice(0, 200);
      } else {
        return;
      }
    }

    this.answers.set(playerId, {
      answer: sanitizedAnswer,
      timestamp: Date.now(),
    });

    if (this.lastQuestionHostPayload) {
      this.lastQuestionHostPayload.players = this._buildQuestionPlayersList();
    }

    this._emitToPlayer(player, EVENTS.GAME_WAITING, {
      message: 'Final answer locked in! Waiting for other players...',
      received: true,
      finalWager: true,
    });

    this._emitToHost(EVENTS.GAME_PLAYER_ANSWERED, {
      playerId,
      playerName: player.name,
      answered: this.answers.size,
      total: this._getConnectedPlayerCount(),
    });

    if (this._allConnectedPlayersAnswered()) {
      this.gm._clearTimer();
      this.reveal();
    }
  }

  // ───────────────────────────────────────────────────────────
  // Phase 3: Reveal & Idempotent Host Override
  // ───────────────────────────────────────────────────────────

  async reveal() {
    if (this.gm.state !== GAME_STATES.FINAL_WAGER_QUESTION || !this.question) return;
    if (typeof this.gm._clearTimer === 'function') {
      this.gm._clearTimer();
    }
    this.gm.state = GAME_STATES.FINAL_WAGER_REVEAL;
    const revealEpoch = this.epoch;

    const playerEntries = Array.from(this.gm.players.entries());
    const options = (this.question && Array.isArray(this.question.options)) ? this.question.options : [];
    const canonical = this.question && typeof this.question.answer === 'string'
      ? this.question.answer.toLowerCase().trim()
      : '';
    const acceptable = (this.question && Array.isArray(this.question.acceptableAnswers))
      ? this.question.acceptableAnswers
      : [];

    const judgedEntries = await Promise.all(playerEntries.map(async ([playerId, player]) => {
      const ansObj = this.answers.get(playerId);

      if (this.inputMode === 'mc') {
        if (!ansObj || ansObj.answer === null || ansObj.answer === undefined) {
          return {
            player,
            playerId,
            correct: false,
            answerText: 'No answer',
            explanation: 'No answer submitted',
          };
        }
        const idx = Number(ansObj.answer);
        const correct = Number.isInteger(idx) && idx === this.question.correctIndex;
        const answerText = options[idx] != null ? options[idx] : 'No answer';
        return {
          player,
          playerId,
          correct,
          answerText,
          explanation: correct ? 'Correct!' : 'Incorrect',
        };
      }

      // Free-Text judging
      const rawText = ansObj && (typeof ansObj.answer === 'string' || typeof ansObj.answer === 'number')
        ? String(ansObj.answer).trim()
        : '';
      if (!rawText) {
        return {
          player,
          playerId,
          correct: false,
          answerText: 'No answer',
          explanation: 'No answer submitted',
        };
      }

      const normalized = rawText.toLowerCase();
      if (normalized === canonical || acceptable.some((a) => typeof a === 'string' && a.toLowerCase().trim() === normalized)) {
        return {
          player,
          playerId,
          correct: true,
          answerText: rawText,
          explanation: 'Exact match',
        };
      }

      if (this.gm.offlineOnly || this.gm.offlineFallbackActive) {
        const fuzzyOk = Boolean(geminiClient.fuzzyMatchAnswer(this.question.answer, rawText, acceptable, this.gm.difficulty));
        return {
          player,
          playerId,
          correct: fuzzyOk,
          answerText: rawText,
          explanation: fuzzyOk ? 'Close match (offline check)' : 'Did not match answer (offline check)',
        };
      }

      try {
        const judgment = await geminiClient.judgeAnswer(
          this.question.question,
          this.question.answer,
          rawText,
          this.gm.difficulty || 'Standard'
        );
        const correct = Boolean(judgment && judgment.correct);
        return {
          player,
          playerId,
          correct,
          answerText: rawText,
          explanation: (judgment && judgment.explanation) || (correct ? 'Correct!' : 'Incorrect'),
        };
      } catch (err) {
        console.warn('[FinalWager] LLM judge fallback:', err && err.message ? err.message : err);
        const fuzzyOk = Boolean(geminiClient.fuzzyMatchAnswer(this.question.answer, rawText, acceptable, this.gm.difficulty));
        return {
          player,
          playerId,
          correct: fuzzyOk,
          answerText: rawText,
          explanation: fuzzyOk ? 'Close match (fallback check)' : 'Did not match answer (fallback check)',
        };
      }
    }));

    if (revealEpoch !== this.epoch || this.gm.state !== GAME_STATES.FINAL_WAGER_REVEAL) {
      return;
    }

    for (const entry of judgedEntries) {
      const liveId = (entry.player && this.gm.players.get(entry.player.id) === entry.player)
        ? entry.player.id
        : entry.playerId;
      this._applyVerdictToPlayer(liveId, entry.correct, entry.explanation, entry.answerText);
    }

    const catMeta = this._resolveCategoryMeta(this.question && this.question.category);
    const results = this._buildRevealResults();
    this.revealAutoAdvanceMs = FINAL_WAGER_CONFIG.revealMs;

    const hostPayload = {
      question: this.question ? this.question.question : '',
      category: catMeta.id,
      categoryName: catMeta.name,
      categoryEmoji: catMeta.emoji,
      categoryColor: catMeta.color,
      correctAnswerText: this._getCorrectAnswerText(),
      inputMode: this.inputMode,
      canOverride: this.inputMode === 'freeText',
      endgameType: this.gm.endgameType || 'highestScore',
      results,
      scores: typeof this.gm._getScoreboard === 'function' ? this.gm._getScoreboard() : [],
      autoAdvanceMs: FINAL_WAGER_CONFIG.revealMs,
    };
    this.lastRevealHostPayload = hostPayload;
    this._emitToHost(EVENTS.GAME_FINAL_WAGER_REVEAL, hostPayload);

    for (const [playerId, player] of this.gm.players) {
      if (player.disconnected) continue;
      const playerPayload = this._buildPlayerRevealPayload(playerId);
      if (playerPayload) {
        this._emitToPlayer(player, EVENTS.GAME_FINAL_WAGER_REVEAL, playerPayload);
      }
    }

    this.gm._scheduleTimer(FINAL_WAGER_CONFIG.revealMs, () => {
      this.finish();
    });
  }

  overrideVerdict(playerId, isCorrect) {
    if (this.gm.state !== GAME_STATES.FINAL_WAGER_REVEAL) return;
    const player = this.gm.players.get(playerId);
    if (!player || !this.verdicts.has(playerId)) return;

    const newCorrect = Boolean(isCorrect);
    const explanation = newCorrect ? 'Host marked correct' : 'Host marked incorrect';
    this._applyVerdictToPlayer(playerId, newCorrect, explanation);

    this.revealAutoAdvanceMs = FINAL_WAGER_CONFIG.overrideExtendMs;
    if (!this.gm.isPaused) {
      this.gm._scheduleTimer(FINAL_WAGER_CONFIG.overrideExtendMs, () => {
        this.finish();
      });
    }

    const results = this._buildRevealResults();
    const catMeta = this._resolveCategoryMeta(this.question && this.question.category);
    const updatedHostPayload = {
      ...(this.lastRevealHostPayload || {
        question: this.question ? this.question.question : '',
        category: catMeta.id,
        categoryName: catMeta.name,
        categoryEmoji: catMeta.emoji,
        categoryColor: catMeta.color,
        correctAnswerText: this._getCorrectAnswerText(),
        inputMode: this.inputMode,
        canOverride: this.inputMode === 'freeText',
        endgameType: this.gm.endgameType || 'highestScore',
      }),
      override: true,
      playerId,
      correct: newCorrect,
      results,
      scores: typeof this.gm._getScoreboard === 'function' ? this.gm._getScoreboard() : [],
      autoAdvanceMs: FINAL_WAGER_CONFIG.overrideExtendMs,
    };
    this.lastRevealHostPayload = updatedHostPayload;
    this._emitToHost(EVENTS.GAME_FINAL_WAGER_REVEAL, updatedHostPayload);

    const playerPayload = this._buildPlayerRevealPayload(playerId, { override: true });
    if (playerPayload) {
      this._emitToPlayer(player, EVENTS.GAME_FINAL_WAGER_REVEAL, playerPayload);
    }
  }

  // ───────────────────────────────────────────────────────────
  // Finish, Advance, Disconnect, Reconnect & State Sync
  // ───────────────────────────────────────────────────────────

  finish() {
    if (!this.active && this.gm.state !== GAME_STATES.FINAL_WAGER_REVEAL) return;
    if (typeof this.gm._clearTimer === 'function') {
      this.gm._clearTimer();
    }
    this.active = false;
    this.gm.finalWagerCompleted = true;
    this.gm.startEndgame();
  }

  advance(expectedState) {
    if (expectedState && expectedState !== this.gm.state) return;
    switch (this.gm.state) {
      case GAME_STATES.FINAL_WAGER_STAKE:
        this.gm._clearTimer();
        this.startQuestion();
        break;
      case GAME_STATES.FINAL_WAGER_QUESTION:
        this.gm._clearTimer();
        this.reveal();
        break;
      case GAME_STATES.FINAL_WAGER_REVEAL:
        this.gm._clearTimer();
        this.finish();
        break;
      default:
        break;
    }
  }

  handleDisconnect(playerId) {
    if (this.gm.state === GAME_STATES.FINAL_WAGER_STAKE) {
      if (this.lastStakeHostPayload) {
        this.lastStakeHostPayload.players = this._buildStakePlayersList();
      }
      if (this._allConnectedPlayersWagered()) {
        this.gm._clearTimer();
        this.startQuestion();
      }
    } else if (this.gm.state === GAME_STATES.FINAL_WAGER_QUESTION) {
      if (this.lastQuestionHostPayload) {
        this.lastQuestionHostPayload.players = this._buildQuestionPlayersList();
      }
      if (this._allConnectedPlayersAnswered()) {
        this.gm._clearTimer();
        this.reveal();
      }
    }
  }

  rebindPlayerId(oldId, newId) {
    if (!oldId || !newId || oldId === newId) return;
    const remapMap = (m) => {
      if (m && m.has(oldId)) {
        const val = m.get(oldId);
        m.delete(oldId);
        m.set(newId, val);
      }
    };
    remapMap(this.wagers);
    remapMap(this.maxWagers);
    remapMap(this.answers);
    remapMap(this.preWagerScores);
    remapMap(this.preWagerWedges);
    remapMap(this.verdicts);

    if (this.lastStakeHostPayload && Array.isArray(this.lastStakeHostPayload.players)) {
      for (const p of this.lastStakeHostPayload.players) {
        if (p.id === oldId) p.id = newId;
      }
    }
    if (this.lastQuestionHostPayload && Array.isArray(this.lastQuestionHostPayload.players)) {
      for (const p of this.lastQuestionHostPayload.players) {
        if (p.playerId === oldId) p.playerId = newId;
        if (p.id === oldId) p.id = newId;
      }
    }
    if (this.lastRevealHostPayload && Array.isArray(this.lastRevealHostPayload.results)) {
      for (const r of this.lastRevealHostPayload.results) {
        if (r.playerId === oldId) r.playerId = newId;
      }
    }
  }

  syncHostState(targetSocket = this.gm.hostSocket) {
    if (!targetSocket) return false;
    const state = this.gm.state;

    if (state === GAME_STATES.FINAL_WAGER_STAKE && this.lastStakeHostPayload) {
      const remainingSec = this._getRemainingTimerSeconds(this.stakeDeadline, FINAL_WAGER_CONFIG.stakeSeconds);
      targetSocket.emit(EVENTS.GAME_FINAL_WAGER_STAKE, {
        ...this.lastStakeHostPayload,
        timerSeconds: remainingSec,
        players: this._buildStakePlayersList(),
      });
      return true;
    }

    if (state === GAME_STATES.FINAL_WAGER_QUESTION && this.lastQuestionHostPayload) {
      const remainingSec = this._getRemainingTimerSeconds(this.questionDeadline, FINAL_WAGER_CONFIG.questionSeconds);
      targetSocket.emit(EVENTS.GAME_FINAL_WAGER_QUESTION, {
        ...this.lastQuestionHostPayload,
        timerSeconds: remainingSec,
        players: this._buildQuestionPlayersList(),
      });
      return true;
    }

    if (state === GAME_STATES.FINAL_WAGER_REVEAL && this.lastRevealHostPayload) {
      const remainingMs = this.gm.timerEndTime
        ? Math.max(1000, this.gm.timerEndTime - Date.now())
        : this.revealAutoAdvanceMs;
      targetSocket.emit(EVENTS.GAME_FINAL_WAGER_REVEAL, {
        ...this.lastRevealHostPayload,
        results: this._buildRevealResults(),
        scores: typeof this.gm._getScoreboard === 'function' ? this.gm._getScoreboard() : [],
        autoAdvanceMs: remainingMs,
      });
      return true;
    }

    return false;
  }

  syncPlayerState(player) {
    if (!player || !player.socket) return false;
    const state = this.gm.state;

    if (state === GAME_STATES.FINAL_WAGER_STAKE && this.question) {
      const remainingSec = this._getRemainingTimerSeconds(this.stakeDeadline, FINAL_WAGER_CONFIG.stakeSeconds);
      player.socket.emit(
        EVENTS.GAME_FINAL_WAGER_STAKE,
        this._buildPlayerStakePayload(player, remainingSec)
      );
      return true;
    }

    if (state === GAME_STATES.FINAL_WAGER_QUESTION && this.question) {
      const remainingSec = this._getRemainingTimerSeconds(this.questionDeadline, FINAL_WAGER_CONFIG.questionSeconds);
      player.socket.emit(
        EVENTS.GAME_FINAL_WAGER_QUESTION,
        this._buildPlayerQuestionPayload(player, remainingSec)
      );
      return true;
    }

    if (state === GAME_STATES.FINAL_WAGER_REVEAL && this.verdicts.has(player.id)) {
      const payload = this._buildPlayerRevealPayload(player.id);
      if (payload) {
        player.socket.emit(EVENTS.GAME_FINAL_WAGER_REVEAL, payload);
        return true;
      }
    }

    return false;
  }

  // ───────────────────────────────────────────────────────────
  // Internal Helpers
  // ───────────────────────────────────────────────────────────

  _applyVerdictToPlayer(playerId, isCorrect, explanation, answerText) {
    const player = this.gm.players.get(playerId);
    if (!player) return null;

    const correct = Boolean(isCorrect);
    const preScore = this.preWagerScores.has(playerId)
      ? this.preWagerScores.get(playerId)
      : (Number(player.score) || 0);
    const wager = this.wagers.get(playerId) ?? 0;
    const maxWager = this.maxWagers.has(playerId)
      ? this.maxWagers.get(playerId)
      : Math.max(Math.max(0, preScore), FINAL_WAGER_CONFIG.comebackFloor);

    // Idempotent score calculation from preWagerScores snapshot (safe across 0-point floor)
    const newScore = correct ? (preScore + wager) : Math.max(0, preScore - wager);
    player.score = newScore;
    const scoreDelta = newScore - preScore;

    // Restore wedges from preWagerWedges snapshot first so Host Override is cleanly reversible
    const snap = this.preWagerWedges.get(playerId);
    if (snap) {
      player.wedges = { ...snap.wedges };
      player.wedgeColors = Array.isArray(snap.wedgeColors)
        ? snap.wedgeColors.map((wc) => (wc && typeof wc === 'object' ? { ...wc } : wc))
        : [];
    } else {
      player.wedges = player.wedges || {};
      player.wedgeColors = Array.isArray(player.wedgeColors) ? player.wedgeColors : [];
    }

    let finaleWedgeAwarded = false;
    let finaleWedgeCategory = null;
    let finaleWedgeCategoryName = null;
    let finaleWedgeCategoryEmoji = null;
    let finaleWedgeCategoryColor = null;

    const threshold = Math.ceil(maxWager * FINAL_WAGER_CONFIG.finaleWedgeThresholdRatio);
    if (this.gm.endgameType === 'classicTP' && correct && wager >= threshold) {
      const preferredCatId = this.question ? this._resolveCategoryMeta(this.question.category).id : null;
      let targetCat = null;
      if (preferredCatId && !player.wedges[preferredCatId]) {
        targetCat = CATEGORIES.find((c) => c.id === preferredCatId) || null;
      }
      if (!targetCat) {
        targetCat = CATEGORIES.find((c) => !player.wedges[c.id]) || null;
      }
      if (targetCat) {
        player.wedges[targetCat.id] = true;
        player.wedgeColors = CATEGORIES.filter((c) => player.wedges[c.id]).map((c) => ({
          color: c.color,
          categoryId: c.id,
          categoryName: c.name,
        }));
        finaleWedgeAwarded = true;
        finaleWedgeCategory = targetCat.id;
        finaleWedgeCategoryName = targetCat.name;
        finaleWedgeCategoryEmoji = targetCat.emoji;
        finaleWedgeCategoryColor = targetCat.color;
      }
    }

    const prevVerdict = this.verdicts.get(playerId);
    const resolvedAnswerText = answerText !== undefined
      ? answerText
      : (prevVerdict ? prevVerdict.answerText : 'No answer');
    const resolvedExplanation = explanation !== undefined
      ? explanation
      : (prevVerdict ? prevVerdict.explanation : (correct ? 'Correct!' : 'Incorrect'));

    const verdict = {
      correct,
      explanation: resolvedExplanation,
      answerText: resolvedAnswerText,
      preScore,
      wager,
      maxWager,
      newScore,
      scoreDelta,
      finaleWedgeAwarded,
      finaleWedgeCategory,
      finaleWedgeCategoryName,
      finaleWedgeCategoryEmoji,
      finaleWedgeCategoryColor,
    };
    this.verdicts.set(playerId, verdict);
    return verdict;
  }

  _normalizeQuestion(raw, fallbackCategoryId = null) {
    const q = raw && typeof raw === 'object' ? raw : {};
    const catMeta = this._resolveCategoryMeta(q.category || fallbackCategoryId);
    const hasOptions = Array.isArray(q.options) && q.options.length > 0;
    const options = hasOptions ? q.options.slice(0, 4) : [];
    while (hasOptions && options.length < 4) {
      options.push('(no option)');
    }
    const correctIndex = hasOptions && Number.isInteger(q.correctIndex) && q.correctIndex >= 0 && q.correctIndex < options.length
      ? q.correctIndex
      : (hasOptions ? 0 : -1);
    const answer = typeof q.answer === 'string' && q.answer.trim()
      ? q.answer.trim()
      : (hasOptions ? String(options[correctIndex] || '') : '');
    const acceptableAnswers = Array.isArray(q.acceptableAnswers)
      ? q.acceptableAnswers.filter((a) => typeof a === 'string' && a.trim())
      : [];

    return {
      category: catMeta.id,
      categoryName: catMeta.name,
      categoryEmoji: catMeta.emoji,
      categoryColor: catMeta.color,
      question: typeof q.question === 'string' ? q.question : 'What is the largest ocean on Earth?',
      answer,
      acceptableAnswers,
      hint: typeof q.hint === 'string' ? q.hint : '',
      options,
      correctIndex,
    };
  }

  _resolveCategoryMeta(value) {
    if (typeof value === 'string' && value.trim()) {
      const lower = value.trim().toLowerCase();
      const match = CATEGORIES.find(
        (c) => c.id.toLowerCase() === lower || c.name.toLowerCase() === lower
      );
      if (match) return match;
    }
    return CATEGORIES[0];
  }

  _getEndgameMeta() {
    const endgameType = this.gm.endgameType || 'highestScore';
    const isClassicTP = endgameType === 'classicTP';
    return {
      endgameType,
      endgameLabel: isClassicTP
        ? 'Classic Trivial Pursuit (Most Wedges Wins)'
        : 'Highest Score Wins',
      finaleWedgeNote: isClassicTP
        ? 'Bet 50%+ of your max wager and answer right to earn +1 Finale Wedge!'
        : '',
    };
  }

  _getCorrectAnswerText() {
    if (!this.question) return '';
    if (this.inputMode === 'mc' && Array.isArray(this.question.options) && this.question.options[this.question.correctIndex] != null) {
      return this.question.options[this.question.correctIndex];
    }
    return this.question.answer || (Array.isArray(this.question.options) ? (this.question.options[this.question.correctIndex] || '') : '');
  }

  _buildStakePlayersList() {
    const list = [];
    for (const [id, player] of this.gm.players) {
      if (player.disconnected) continue;
      list.push({
        id,
        name: player.name,
        emoji: player.emoji,
        score: player.score || 0,
        maxWager: this.maxWagers.get(id) ?? Math.max(Math.max(0, Number(player.score) || 0), FINAL_WAGER_CONFIG.comebackFloor),
        lockedIn: this.wagers.has(id),
      });
    }
    return list;
  }

  _buildQuestionPlayersList() {
    const list = [];
    for (const [id, player] of this.gm.players) {
      if (player.disconnected) continue;
      list.push({
        playerId: id,
        id,
        name: player.name,
        emoji: player.emoji,
        answered: this.answers.has(id),
      });
    }
    return list;
  }

  _buildPlayerStakePayload(player, timerSeconds) {
    const catMeta = this._resolveCategoryMeta(this.question && this.question.category);
    const endgameMeta = this._getEndgameMeta();
    const maxWager = this.maxWagers.has(player.id)
      ? this.maxWagers.get(player.id)
      : Math.max(Math.max(0, Number(player.score) || 0), FINAL_WAGER_CONFIG.comebackFloor);
    const alreadySubmitted = this.wagers.has(player.id);
    return {
      category: catMeta.id,
      categoryName: catMeta.name,
      categoryEmoji: catMeta.emoji,
      categoryColor: catMeta.color,
      timerSeconds,
      endgameType: endgameMeta.endgameType,
      endgameLabel: endgameMeta.endgameLabel,
      finaleWedgeNote: endgameMeta.finaleWedgeNote,
      inputMode: this.inputMode,
      yourScore: player.score || 0,
      maxWager,
      minWager: 0,
      alreadySubmitted,
      submittedWager: alreadySubmitted ? this.wagers.get(player.id) : null,
    };
  }

  _buildPlayerQuestionPayload(player, timerSeconds) {
    const catMeta = this._resolveCategoryMeta(this.question && this.question.category);
    return {
      question: this.question ? this.question.question : '',
      category: catMeta.id,
      categoryName: catMeta.name,
      categoryEmoji: catMeta.emoji,
      categoryColor: catMeta.color,
      inputMode: this.inputMode,
      ...(this.inputMode === 'mc' && this.question ? { options: this.question.options } : {}),
      ...(this.inputMode === 'freeText' && this.question ? { hint: this.question.hint || '' } : {}),
      yourWager: this.wagers.get(player.id) ?? 0,
      maxWager: this.maxWagers.get(player.id) ?? Math.max(Math.max(0, Number(player.score) || 0), FINAL_WAGER_CONFIG.comebackFloor),
      timerSeconds,
      alreadyAnswered: this.answers.has(player.id),
    };
  }

  _buildRevealResults() {
    const results = [];
    for (const [playerId, player] of this.gm.players) {
      const v = this.verdicts.get(playerId);
      if (!v) continue;
      results.push({
        playerId,
        playerName: player.name,
        playerEmoji: player.emoji,
        answerText: v.answerText,
        correct: v.correct,
        explanation: v.explanation,
        preScore: v.preScore,
        wager: v.wager,
        maxWager: v.maxWager,
        scoreDelta: v.scoreDelta,
        newScore: v.newScore,
        totalScore: player.score,
        wedges: { ...(player.wedges || {}) },
        wedgeColors: Array.isArray(player.wedgeColors) ? player.wedgeColors : [],
        finaleWedgeAwarded: v.finaleWedgeAwarded,
        finaleWedgeCategory: v.finaleWedgeCategory,
        finaleWedgeCategoryName: v.finaleWedgeCategoryName,
        finaleWedgeCategoryEmoji: v.finaleWedgeCategoryEmoji,
        finaleWedgeCategoryColor: v.finaleWedgeCategoryColor,
      });
    }
    return results.sort((a, b) => b.newScore - a.newScore);
  }

  _buildPlayerRevealPayload(playerId, extra = {}) {
    const v = this.verdicts.get(playerId);
    if (!v) return null;
    return {
      correct: v.correct,
      wager: v.wager,
      scoreDelta: v.scoreDelta,
      newScore: v.newScore,
      preScore: v.preScore,
      correctAnswerText: this._getCorrectAnswerText(),
      answerText: v.answerText,
      finaleWedgeAwarded: v.finaleWedgeAwarded,
      finaleWedgeCategory: v.finaleWedgeCategory,
      finaleWedgeCategoryName: v.finaleWedgeCategoryName,
      finaleWedgeCategoryEmoji: v.finaleWedgeCategoryEmoji,
      explanation: v.explanation,
      endgameType: this.gm.endgameType || 'highestScore',
      ...extra,
    };
  }

  _getConnectedPlayerCount() {
    let count = 0;
    for (const [, player] of this.gm.players) {
      if (!player.disconnected) count++;
    }
    return count;
  }

  _allConnectedPlayersWagered() {
    let connected = 0;
    for (const [id, player] of this.gm.players) {
      if (player.disconnected) continue;
      connected++;
      if (!this.wagers.has(id)) return false;
    }
    return connected > 0;
  }

  _allConnectedPlayersAnswered() {
    let connected = 0;
    for (const [id, player] of this.gm.players) {
      if (player.disconnected) continue;
      connected++;
      if (!this.answers.has(id)) return false;
    }
    return connected > 0;
  }

  _getRemainingTimerSeconds(deadline, fallbackSeconds) {
    if (typeof this.gm._getRemainingTimerSeconds === 'function') {
      return this.gm._getRemainingTimerSeconds(fallbackSeconds);
    }
    if (deadline) {
      return Math.max(1, Math.ceil((deadline - Date.now()) / 1000));
    }
    return fallbackSeconds;
  }

  _emitToHost(event, payload) {
    if (typeof this.gm._emitToHost === 'function') {
      this.gm._emitToHost(event, payload);
    } else if (this.gm.hostSocket) {
      this.gm.hostSocket.emit(event, payload);
    }
  }

  _emitToPlayer(player, event, payload) {
    if (player && !player.disconnected && player.socket) {
      player.socket.emit(event, payload);
    }
  }
}

module.exports = FinalWagerController;
