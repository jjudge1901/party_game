/* ============================================================
   Double J's Arcade: Wedge Wars — Game Manager (State Machine)
   ============================================================ */

const path = require('path');
const crypto = require('crypto');
const { EVENTS, CATEGORIES, ROUND_TYPES, AVATAR_EMOJIS, GAME_STATES, ENDGAME_TYPES } = require(
  path.join(__dirname, '..', 'public', 'shared', 'socket-helpers.js')
);
const {
  generateAllQuestions,
  createRoundStream,
  recordQuestionsIntoHistory,
  loadPersistedHistory,
  savePersistedHistory,
  isOfflineOnlyEnv,
} = require('./questionGenerator');
const geminiClient = require('./geminiClient');
const scoring = require('./scoring');
const FinalWagerController = require('./finalWager');
const { LifelineManager } = require('./engine/lifelines');
const lifelineBridge = require('./engine/wedgeWarsLifelineBridge');

// Round type modules
const roundTypeModules = {
  standard: require('./roundTypes/standardRound'),
  freeText: require('./roundTypes/freeTextRound'),
  blitz: require('./roundTypes/blitzRound'),
  closeCall: require('./roundTypes/closeCallRound'),
  grabBag: require('./roundTypes/grabBagRound'),
  switchagories: require('./roundTypes/switchagoriesRound'),
  steal: require('./roundTypes/stealRound'),
};

class GameManager {
  constructor(io) {
    this.io = io;
    this.hostSocket = null;
    this.players = new Map();          // socketId → { id, name, emoji, socket, score, stats, wedges }
    this.state = GAME_STATES.LOBBY;
    this.currentRound = 0;
    this.totalRounds = 7;
    this.difficulty = 'Standard';
    this.questions = null;             // { rounds: [...] }
    this.currentQuestionIndex = 0;
    this.answers = new Map();          // playerId → { answer, timestamp }
    this.roundOrder = [];              // shuffled array of round type IDs
    this.categoryOrder = [];           // order of categories for rounds
    this.timer = null;
    this.timerEndTime = null;
    this.timerRemaining = null;
    this.timerCallback = null;
    this.isPaused = false;
    this.endgameType = null;
    this.stealWindow = null;           // timer for steal phase
    this.stealEndTime = null;
    this.stealRemaining = null;
    this.stealCallback = null;
    this.stealSpotlightPlayerId = null; // active spotlight player for steal question
    this.stealBuzzWinnerId = null;      // first non-spotlight player who buzzed in
    this.stealAttempted = false;        // whether steal window already ran for current question
    this.correctAnswerOrder = [];      // track order of correct answers for speed bonuses
    this.playerCategoryPicks = new Map(); // playerId → categoryId (for switchagories)
    this.switchagoriesSubPhase = null;    // 'categoryPick' | 'question' | null
    this.closeCallShuffleMaps = new Map(); // playerId → shuffleMap (for close call)
    this.grabBagState = null;          // { pickedIndices, eliminatedPlayers, turnOrder, currentTurn }
    this.roundPointsThisRound = new Map(); // playerId → points earned this round
    this.questionEpoch = 0;            // monotonic counter to cancel stale async reveals
    this.questionStartTime = null;     // server-side timestamp when current question started
    this.lastRevealVerdicts = new Map(); // playerId → boolean verdict for idempotent overrides
    // Cached host payloads for TV refresh recovery
    this.lastRoundIntroPayload = null;
    this.lastHostQuestionPayload = null;
    this.lastStealHostPayload = null;
    this.lastAnswerRevealPayload = null;
    this.lastRoundResultsPayload = null;
    this.lastEndgamePayload = null;
    this.lastGameOverPayload = null;
    this.lastGrabBagTurnPayload = null;
    // Streaming generation, cross-game dedup, and lobby customizer state
    this.sessionEpoch = 0;
    this.roundStream = null;
    this.usedQuestions = new Set();
    this.usedAnswerKeys = new Set();
    this.usedQuestionHints = [];
    this.persistHistory = false;
    this.customTopic = '';
    this.offlineFallbackActive = false;
    this.allowOfflineFallback = false;
    this.offlineOnly = false;
    // Dedicated Final Wager finale controller
    this.finalWager = new FinalWagerController(this);
    this.finalWagerEnabled = false;
    this.finalWagerCompleted = false;
    this.lifelines = new LifelineManager();
  }

  // ───────────────────────────────────────────────────────────
  // Player Management
  // ───────────────────────────────────────────────────────────

  _matchesReconnectToken(expected, provided) {
    if (typeof expected !== 'string' || typeof provided !== 'string' || !expected || expected.length !== provided.length) {
      return false;
    }
    try {
      return crypto.timingSafeEqual(Buffer.from(expected, 'utf8'), Buffer.from(provided, 'utf8'));
    } catch (_) {
      return false;
    }
  }

  addPlayer(socket, name, emoji, reconnectId, isExternalGameActive = false, maxPlayers = 8, reconnectToken = null) {
    if (isExternalGameActive) {
      socket.emit(EVENTS.JOIN_ERROR, { message: 'Game is already in progress' });
      return;
    }

    if (this.state !== GAME_STATES.LOBBY) {
      // Attempt mid-game reconnection:
      // 1) Valid private reconnectToken authorizes rebinding active or disconnected player.
      // 2) Without a token, ONLY disconnected players matching exact name (+ optional old socketId) may reconnect.
      let existingEntry = null;
      const hasToken = typeof reconnectToken === 'string' && reconnectToken.length > 0;
      if (hasToken) {
        for (const [oldId, candidate] of this.players) {
          if (this._matchesReconnectToken(candidate.reconnectToken, reconnectToken)) {
            existingEntry = [oldId, candidate];
            break;
          }
        }
      } else {
        const lowerName = typeof name === 'string' ? name.toLowerCase() : '';
        if (reconnectId && this.players.has(reconnectId)) {
          const candidate = this.players.get(reconnectId);
          if (candidate && candidate.disconnected && candidate.name.toLowerCase() === lowerName) {
            existingEntry = [reconnectId, candidate];
          }
        }
        if (!existingEntry && lowerName) {
          for (const [oldId, candidate] of this.players) {
            if (candidate.disconnected && candidate.name.toLowerCase() === lowerName) {
              existingEntry = [oldId, candidate];
              break;
            }
          }
        }
      }

      if (existingEntry) {
        const [oldId, player] = existingEntry;
        this.players.delete(oldId);
        player.id = socket.id;
        player.socket = socket;
        player.disconnected = false;
        delete player.disconnectedAt;
        if (!player.reconnectToken) {
          player.reconnectToken = crypto.randomBytes(16).toString('hex');
        }
        this.players.set(socket.id, player);

        this._rebindPlayerId(oldId, socket.id);

        socket.emit(EVENTS.JOIN_SUCCESS, {
          id: socket.id,
          playerId: socket.id,
          reconnectToken: player.reconnectToken,
          name: player.name,
          emoji: player.emoji,
          score: player.score,
          wedges: player.wedges,
          reconnected: true,
        });

        // Re-deliver pending wedge pick if any
        if (player.pendingWedges > 0) {
          const availableCategories = CATEGORIES.filter(c => !player.wedges[c.id]);
          socket.emit(EVENTS.GAME_WEDGE_PICK, {
            pendingWedges: player.pendingWedges,
            availableCategories: availableCategories.map(c => ({ id: c.id, name: c.name, color: c.color, emoji: c.emoji })),
          });
        }

        // Re-deliver active phase state cleanly on mid-game reconnection
        this._syncReconnectedPlayer(socket, player);
        lifelineBridge.emitWalletToPlayer(this.lifelines, player);

        this._emitLobbyUpdate();
        console.log(`Player reconnected: ${player.name} (${oldId} -> ${socket.id})`);
        return;
      }

      socket.emit(EVENTS.JOIN_ERROR, { message: 'Game is already in progress' });
      return;
    }

    if (this.players.size >= maxPlayers) {
      socket.emit(EVENTS.JOIN_ERROR, { message: `Game is full (max ${maxPlayers} players)` });
      return;
    }

    // Validate name (matches player.js client rules) and allowlist avatar emoji
    if (typeof name !== 'string' || name.length < 2 || name.length > 20 || !/^[a-zA-Z0-9 ]+$/.test(name)) {
      socket.emit(EVENTS.JOIN_ERROR, { message: 'Name must be 2–20 letters, numbers, or spaces' });
      return;
    }
    const safeEmoji = (typeof emoji === 'string' && AVATAR_EMOJIS.includes(emoji)) ? emoji : '🎮';

    // Check for duplicate names
    for (const [, player] of this.players) {
      if (player.name.toLowerCase() === name.toLowerCase()) {
        socket.emit(EVENTS.JOIN_ERROR, { message: 'That name is already taken' });
        return;
      }
    }

    const newReconnectToken = crypto.randomBytes(16).toString('hex');
    const player = {
      id: socket.id,
      reconnectToken: newReconnectToken,
      name,
      emoji: safeEmoji,
      socket,
      score: 0,
      stats: scoring.createPlayerStats(),
      wedges: {},
      wedgeColors: [],
      pendingWedges: 0,
      disconnected: false,
    };

    this.players.set(socket.id, player);
    socket.emit(EVENTS.JOIN_SUCCESS, {
      id: socket.id,
      playerId: socket.id,
      reconnectToken: newReconnectToken,
      name,
      emoji: safeEmoji,
      score: 0,
      wedges: {},
    });
    this._emitLobbyUpdate();
    console.log(`Player joined: ${name} (${safeEmoji})`);
  }

  removePlayer(socketId, isExternalGameActive = false) {
    const player = this.players.get(socketId);
    if (!player) return;

    if (isExternalGameActive) {
      // Preserve player entry during external game so brief phone sleep can reconnect
      player.disconnected = true;
      player.disconnectedAt = Date.now();
      this.io.emit(EVENTS.PLAYER_LEFT, { id: socketId, playerId: socketId, name: player.name, disconnected: true });
      console.log(`Player disconnected mid-game (external): ${player.name}`);
      return;
    }

    if (this.state === GAME_STATES.LOBBY) {
      this.players.delete(socketId);
      this.io.emit(EVENTS.PLAYER_LEFT, { id: socketId, playerId: socketId, name: player.name });
      this._emitLobbyUpdate();
      console.log(`Player left: ${player.name}`);
      return;
    }

    // Mid-game disconnect: preserve score/wedges/stats for reconnection
    player.disconnected = true;
    player.disconnectedAt = Date.now();
    this.io.emit(EVENTS.PLAYER_LEFT, { id: socketId, playerId: socketId, name: player.name, disconnected: true });
    console.log(`Player disconnected mid-game: ${player.name}`);

    // Auto-reset to lobby if all players disconnected during a game
    const connectedCount = this._getConnectedPlayerCount();
    if (connectedCount === 0) {
      console.log('All players disconnected — resetting to lobby');
      this.returnToLobby();
      return;
    }

    // If disconnecting leaves all remaining connected players already answered, reveal now
    if (this.state === GAME_STATES.FINAL_WAGER_STAKE || this.state === GAME_STATES.FINAL_WAGER_QUESTION) {
      this.finalWager.handleDisconnect(socketId);
    } else if (this.state === GAME_STATES.QUESTION_ACTIVE) {
      const roundData = this.questions && this.questions.rounds ? this.questions.rounds[this.currentRound] : null;
      if (roundData && roundData.roundType === 'grabBag' && this.grabBagState) {
        if (this.grabBagState.turnOrder[this.grabBagState.currentTurn] === socketId) {
          this._advanceGrabBagTurn();
        }
      } else if (roundData && roundData.roundType !== 'grabBag' && roundData.roundType !== 'steal' && this._allConnectedPlayersAnswered()) {
        this._clearTimer();
        this.revealAnswer();
      }
    }
  }

  _getConnectedPlayerCount() {
    let count = 0;
    for (const [, player] of this.players) {
      if (!player.disconnected) count++;
    }
    return count;
  }

  _allConnectedPlayersAnswered() {
    let connected = 0;
    for (const [id, player] of this.players) {
      if (player.disconnected) continue;
      connected++;
      if (!this.answers.has(id)) return false;
    }
    return connected > 0;
  }

  _allConnectedPlayersPickedCategory() {
    let connected = 0;
    for (const [id, player] of this.players) {
      if (player.disconnected) continue;
      connected++;
      if (!this.playerCategoryPicks.has(id)) return false;
    }
    return connected > 0;
  }

  _rebindPlayerId(oldId, newId) {
    if (oldId === newId) return;
    const remapMap = (m) => {
      if (m && m.has(oldId)) {
        const val = m.get(oldId);
        m.delete(oldId);
        m.set(newId, val);
      }
    };
    remapMap(this.answers);
    remapMap(this.roundPointsThisRound);
    remapMap(this.playerCategoryPicks);
    remapMap(this.closeCallShuffleMaps);
    remapMap(this.lastRevealVerdicts);
    this.lifelines.rebindPlayerId(oldId, newId);
    this.correctAnswerOrder = this.correctAnswerOrder.map(id => (id === oldId ? newId : id));
    if (this.stealSpotlightPlayerId === oldId) this.stealSpotlightPlayerId = newId;
    if (this.stealBuzzWinnerId === oldId) this.stealBuzzWinnerId = newId;
    if (this.grabBagState) {
      this.grabBagState.turnOrder = this.grabBagState.turnOrder.map(id => (id === oldId ? newId : id));
      if (this.grabBagState.eliminatedPlayers.has(oldId)) {
        this.grabBagState.eliminatedPlayers.delete(oldId);
        this.grabBagState.eliminatedPlayers.add(newId);
      }
    }
    if (this.lastGrabBagTurnPayload && this.lastGrabBagTurnPayload.currentPlayerId === oldId) {
      this.lastGrabBagTurnPayload.currentPlayerId = newId;
    }
    if (this.lastAnswerRevealPayload && Array.isArray(this.lastAnswerRevealPayload.results)) {
      for (const r of this.lastAnswerRevealPayload.results) {
        if (r && r.playerId === oldId) r.playerId = newId;
      }
    }
    if (this.lastGameOverPayload) {
      if (Array.isArray(this.lastGameOverPayload.finalScores)) {
        for (const s of this.lastGameOverPayload.finalScores) {
          if (s && s.id === oldId) s.id = newId;
        }
      }
      if (Array.isArray(this.lastGameOverPayload.awards)) {
        for (const a of this.lastGameOverPayload.awards) {
          if (a && a.playerId === oldId) a.playerId = newId;
        }
      }
      if (this.lastGameOverPayload.winner && this.lastGameOverPayload.winner.id === oldId) {
        this.lastGameOverPayload.winner.id = newId;
      }
    }
    this.finalWager.rebindPlayerId(oldId, newId);
  }

  // ───────────────────────────────────────────────────────────
  // Game Flow
  // ───────────────────────────────────────────────────────────

  async startGame(settings = {}) {
    if (this.state !== GAME_STATES.LOBBY && this.state !== GAME_STATES.GAME_OVER) {
      return;
    }

    // Prune disconnected players before starting a new game (e.g. direct Play Again from GAME_OVER)
    for (const [id, player] of Array.from(this.players.entries())) {
      if (player && player.disconnected) {
        this.players.delete(id);
      }
    }

    const testMode = settings.testMode || false;
    const minPlayers = testMode ? 1 : 2;

    if (this.players.size < minPlayers) {
      this._emitError(`Need at least ${minPlayers} player${minPlayers > 1 ? 's' : ''} to start`);
      return;
    }

    this.difficulty = settings.difficulty || 'Standard';
    const parsedRounds = Number(settings.totalRounds);
    this.totalRounds = (settings.totalRounds !== undefined && settings.totalRounds !== '' && Number.isFinite(parsedRounds)) ? Math.max(1, Math.min(12, Math.trunc(parsedRounds))) : 7;
    this.testMode = testMode;
    this.customTopic = typeof settings.customTopic === 'string' ? settings.customTopic.trim().slice(0, 80) : '';
    this.allowOfflineFallback = Boolean(settings.allowOfflineFallback);
    this.offlineOnly = Boolean(settings.offlineOnly) || isOfflineOnlyEnv();
    this.offlineFallbackActive = this.offlineOnly;
    this.finalWagerEnabled = Boolean(settings.finalWager);
    this.finalWagerCompleted = false;
    this.finalWager.reset();
    this.state = GAME_STATES.LOADING;
    const epoch = ++this.sessionEpoch;
    if (this.roundStream) {
      this.roundStream.cancel();
      this.roundStream = null;
    }

    // Pick endgame type
    this.endgameType = ENDGAME_TYPES[Math.floor(Math.random() * ENDGAME_TYPES.length)];

    // Shuffle round types (respecting optional enabledRoundTypes filter)
    const allowedTypes = Array.isArray(settings.enabledRoundTypes) && settings.enabledRoundTypes.length > 0
      ? settings.enabledRoundTypes.filter((t) => Object.prototype.hasOwnProperty.call(roundTypeModules, t))
      : null;
    this.roundOrder = this._shuffleRoundTypes(this.totalRounds, allowedTypes);
    this.categoryOrder = this._shuffleCategoryOrder();

    const loadingMsg = testMode
      ? 'Loading test questions...'
      : (this.offlineOnly ? 'Loading offline trivia bank...' : (this.customTopic ? `Generating "${this.customTopic}" Round 1...` : 'Generating Round 1...'));
    this.io.emit(EVENTS.GAME_LOADING, {
      message: loadingMsg,
      progress: 25,
    });
    this._emitToPlayers(EVENTS.GAME_STARTING, { message: loadingMsg });

    try {
      // Build round definitions
      const roundDefs = this.roundOrder.map((roundType, i) => ({
        roundType,
        category: this.categoryOrder[i % this.categoryOrder.length],
      }));

      // Reset player scores before launching Round 1
      for (const [, player] of this.players) {
        player.score = 0;
        player.stats = scoring.createPlayerStats();
        player.wedges = {};
        player.wedgeColors = [];
        player.pendingWedges = 0;
      }

      this.currentRound = 0;
      this.currentQuestionIndex = 0;

      if (testMode) {
        this.questions = await generateAllQuestions(roundDefs, this.difficulty, true);
      } else {
        // Fast Start: stream Round 1 immediately while Rounds 2..N generate in background
        this.questions = { rounds: new Array(roundDefs.length).fill(null) };
        this.roundStream = createRoundStream(roundDefs, this.difficulty, {
          customTopic: this.customTopic,
          usedQuestions: this.usedQuestions,
          usedAnswerKeys: this.usedAnswerKeys,
          usedQuestionHints: this.usedQuestionHints,
          allowOfflineFallback: this.allowOfflineFallback,
          offlineOnly: this.offlineOnly,
          onRoundReady: (idx, roundResult) => {
            if (epoch !== this.sessionEpoch || !this.questions) return;
            this.questions.rounds[idx] = roundResult;
            this._recordUsedQuestions(roundResult);
            if (roundResult.fallbackUsed) this.offlineFallbackActive = true;
          },
        });

        const firstRound = await this.roundStream.getRound(0);
        if (epoch !== this.sessionEpoch || this.state !== GAME_STATES.LOADING) {
          return;
        }
        this.questions.rounds[0] = firstRound;
        this._recordUsedQuestions(firstRound);
        if (firstRound.fallbackUsed) this.offlineFallbackActive = true;
      }

      if (epoch !== this.sessionEpoch || this.state !== GAME_STATES.LOADING) {
        return;
      }

      console.log(`Game started: ${this.totalRounds} rounds, ${this.difficulty} difficulty${this.offlineFallbackActive ? ' (offline bank fallback)' : ''}`);
      this.lifelines.initForGame(this.players, this.difficulty);
      lifelineBridge.emitWalletsToPlayers(this);
      this.startRound();
    } catch (err) {
      if (epoch !== this.sessionEpoch) return;
      console.error('Failed to generate questions:', err);
      if (this.roundStream) {
        this.roundStream.cancel();
        this.roundStream = null;
      }
      this.state = GAME_STATES.LOBBY;
      this._emitError('Failed to generate questions. Check server logs or enable offline fallback.');
      const lobbyPlayers = Array.from(this.players.values())
        .filter(p => !p.disconnected)
        .map(p => ({
          id: p.id, name: p.name, emoji: p.emoji,
          score: p.score, wedges: p.wedges, wedgeColors: p.wedgeColors,
        }));
      this.io.emit(EVENTS.RETURN_TO_LOBBY, { players: lobbyPlayers });
    }
  }

  startRound() {
    if (this.currentRound >= this.totalRounds) {
      if (this.finalWagerEnabled && !this.finalWagerCompleted) {
        Promise.resolve(this.finalWager.startStake()).catch((err) => {
          console.error('[FinalWager] Failed to start:', err && err.message ? err.message : err);
          if (this.state !== GAME_STATES.LOBBY) {
            this.startEndgame();
          }
        });
        return;
      }
      this.startEndgame();
      return;
    }

    // Stay 100% synchronous if round data is already populated; only wait async if background stream is still loading
    const readyRound = this.questions && this.questions.rounds ? this.questions.rounds[this.currentRound] : null;
    if (!readyRound && this.roundStream) {
      const epoch = this.sessionEpoch;
      const targetIdx = this.currentRound;
      this.state = GAME_STATES.LOADING;
      this._emitToHost(EVENTS.GAME_LOADING, {
        message: `Preparing Round ${targetIdx + 1}...`,
        progress: 75,
      });
      this._emitToPlayers(EVENTS.GAME_WAITING, {
        message: `Preparing Round ${targetIdx + 1}...`,
      });
      this.roundStream.getRound(targetIdx).then((loadedRound) => {
        if (epoch !== this.sessionEpoch || this.state !== GAME_STATES.LOADING) return;
        this.questions.rounds[targetIdx] = loadedRound;
        this._recordUsedQuestions(loadedRound);
        if (loadedRound.fallbackUsed) this.offlineFallbackActive = true;
        this.startRound();
      }).catch((err) => {
        if (epoch !== this.sessionEpoch) return;
        console.error(`Failed to load Round ${targetIdx + 1}:`, err.message);
        this.returnToLobby();
        this._emitError(`Failed to load Round ${targetIdx + 1}. Please try again.`);
      });
      return;
    }
    if (!readyRound) { this.returnToLobby(); this._emitError(`Missing round data for Round ${this.currentRound + 1}`); return; }

    this.state = GAME_STATES.ROUND_INTRO;
    this.currentQuestionIndex = 0;
    this.roundPointsThisRound = new Map();
    for (const [id] of this.players) {
      this.roundPointsThisRound.set(id, 0);
    }

    const roundData = this.questions.rounds[this.currentRound];
    const roundTypeDef = ROUND_TYPES.find(rt => rt.id === roundData.roundType);
    const categoryDef = CATEGORIES.find(c => c.id === roundData.category);

    const introPayload = {
      roundNumber: this.currentRound + 1,
      totalRounds: this.totalRounds,
      roundType: roundData.roundType,
      roundName: roundTypeDef ? roundTypeDef.name : roundData.roundType,
      roundDescription: roundTypeDef ? roundTypeDef.description : '',
      category: roundData.category,
      categoryName: categoryDef ? categoryDef.name : roundData.category,
      categoryColor: categoryDef ? categoryDef.color : '#ffffff',
      categoryEmoji: categoryDef ? categoryDef.emoji : '❓',
      fallbackUsed: Boolean(roundData.fallbackUsed || this.offlineFallbackActive),
      customTopicUnavailableOffline: Boolean((roundData.fallbackUsed || this.offlineFallbackActive) && this.customTopic),
    };

    this.lastRoundIntroPayload = introPayload;
    this.io.emit(EVENTS.GAME_ROUND_INTRO, introPayload);

    // Auto-advance after 4 seconds
    this._scheduleTimer(4000, () => {
      this.startQuestion();
    });
  }

  startQuestion() {
    const roundData = this.questions && Array.isArray(this.questions.rounds) ? this.questions.rounds[this.currentRound] : null;
    if (!roundData) return;
    const roundModule = roundTypeModules[roundData.roundType];
    const questions = roundData.questions;

    if (this.currentQuestionIndex >= questions.length) {
      this.endRound();
      return;
    }

    this.state = GAME_STATES.QUESTION_ACTIVE;
    this.questionEpoch++;
    this.answers = new Map();
    this.lastRevealVerdicts = new Map();
    this.correctAnswerOrder = [];
    this.closeCallShuffleMaps = new Map();
    this.playerCategoryPicks = new Map();
    this.switchagoriesSubPhase = null;
    this.stealSpotlightPlayerId = null;
    this.stealBuzzWinnerId = null;
    this.stealAttempted = false;
    this.lifelines.resetQuestion();

    const questionData = questions[this.currentQuestionIndex];

    // For switchagories, do category pick phase first
    if (roundData.roundType === 'switchagories' && !this._switchagoriesCategoryPicked()) {
      this._startCategoryPick(questionData);
      return;
    }

    // For steal, assign rotating spotlight player among connected players
    let spotlightPlayer = null;
    if (roundData.roundType === 'steal') {
      const playerIds = Array.from(this.players.values())
        .filter(p => !p.disconnected)
        .map(p => p.id);
      if (playerIds.length > 0) {
        this.stealSpotlightPlayerId = playerIds[this.currentQuestionIndex % playerIds.length];
        spotlightPlayer = this.players.get(this.stealSpotlightPlayerId) || null;
      }
    }

    // Blitz uses perQuestionSeconds (6s) per question instead of 60s total per question
    const questionTimerSeconds = (roundData.roundType === 'blitz' && roundModule.config.perQuestionSeconds)
      ? roundModule.config.perQuestionSeconds
      : roundModule.config.timerSeconds;

    // Format for host (host-only — never broadcast answers to players)
    const hostQuestion = roundModule.formatQuestionForHost(questionData);
    this.currentCloseCallShuffleMap = (roundData.roundType === 'closeCall' && Array.isArray(hostQuestion._shuffleMap)) ? hostQuestion._shuffleMap.slice() : null;
    if (hostQuestion._shuffleMap) delete hostQuestion._shuffleMap;
    const resolvedCategory = this._normalizeCategoryId(hostQuestion.category || questionData.category) || roundData.category;
    const hostQuestionPayload = {
      ...hostQuestion,
      category: resolvedCategory,
      questionNumber: this.currentQuestionIndex + 1,
      totalQuestions: questions.length,
      roundType: roundData.roundType,
      timerSeconds: questionTimerSeconds,
      offlineBankActive: Boolean(this.offlineOnly || this.offlineFallbackActive), hasExplicitCategory: Boolean(hostQuestion.category || questionData.category),
      ...(spotlightPlayer ? { spotlightPlayerId: spotlightPlayer.id, spotlightPlayerName: spotlightPlayer.name, spotlightPlayerEmoji: spotlightPlayer.emoji } : {}),
    };
    this.lastHostQuestionPayload = hostQuestionPayload;
    this.lastStealHostPayload = null;
    this._emitToHost(EVENTS.GAME_QUESTION, hostQuestionPayload);

    // Format for each player
    for (const [, player] of this.players) {
      if (roundData.roundType === 'steal' && player.id !== this.stealSpotlightPlayerId) {
        player.socket.emit(EVENTS.GAME_WAITING, {
          message: spotlightPlayer ? `Waiting for ${spotlightPlayer.name} to answer...` : 'Waiting for active player...',
        });
        continue;
      }

      const playerQuestion = roundModule.formatQuestionForPlayer(questionData, roundData.roundType === 'closeCall' ? this.currentCloseCallShuffleMap : undefined);

      // Store shuffleMap for close call
      if (roundData.roundType === 'closeCall' && playerQuestion._shuffleMap) {
        this.closeCallShuffleMaps.set(player.id, playerQuestion._shuffleMap);
        delete playerQuestion._shuffleMap;
      }

      player.socket.emit(EVENTS.GAME_QUESTION_PLAYER, {
        ...playerQuestion,
        category: this._normalizeCategoryId(playerQuestion.category || questionData.category) || roundData.category,
        questionNumber: this.currentQuestionIndex + 1,
        totalQuestions: questions.length,
        roundType: roundData.roundType,
        timerSeconds: questionTimerSeconds,
        inputType: roundModule.config.inputType,
      });
    }

    // For grab bag, initialize turn-based state AFTER sending the question grid
    this.questionStartTime = Date.now();
    if (roundData.roundType === 'grabBag') {
      this._setupGrabBag(questionData);
    } else {
      // Start timer (grab bag uses per-pick timer managed separately)
      this._startQuestionTimer(questionTimerSeconds);
    }
  }

  async submitAnswer(playerId, answer, timestamp) {
    if (this.state !== GAME_STATES.QUESTION_ACTIVE) return;

    const player = this.players.get(playerId);
    if (!player) return;

    // Check if player already answered (except grab bag which allows multiple picks)
    const roundData = this.questions && this.questions.rounds ? this.questions.rounds[this.currentRound] : null;
    if (!roundData) return;
    if (roundData.roundType === 'switchagories' && this.switchagoriesSubPhase === 'categoryPick') return;
    if (roundData.roundType === 'steal' && playerId !== this.stealSpotlightPlayerId) return;
    if (roundData.roundType !== 'grabBag' && this.answers.has(playerId)) return;

    // Validate and sanitize answer payload server-side
    let sanitizedAnswer = answer;
    if (roundData.roundType === 'freeText') {
      if (answer !== null && typeof answer !== 'string') return;
      sanitizedAnswer = typeof answer === 'string' ? answer.trim().slice(0, 200) : null;
    } else if (answer !== null) {
      const maxOptions = roundData.roundType === 'closeCall' ? 5 : 4;
      if (typeof answer !== 'number' || !Number.isInteger(answer) || answer < 0 || answer >= maxOptions) {
        return;
      }
    }

    const answerTime = timestamp || Date.now();
    this.answers.set(playerId, { answer: sanitizedAnswer, timestamp: answerTime, receivedAt: Date.now() });

    // Notify host that player answered
    if (this.hostSocket) {
      this.hostSocket.emit(EVENTS.GAME_PLAYER_ANSWERED, {
        playerId,
        playerName: player.name,
        answered: this.answers.size,
        total: roundData.roundType === 'steal' ? 1 : this._getConnectedPlayerCount(),
      });
    }

    // For standard/steal rounds, track correct answer order for speed bonuses
    if (roundData.roundType === 'standard' || roundData.roundType === 'steal') {
      const questionData = roundData.questions[this.currentQuestionIndex];
      if (answer === questionData.correctIndex) {
        this.correctAnswerOrder.push(playerId);
      }
    }

    // For steal rounds, spotlight miss triggers steal window (without revealing answer yet)
    if (roundData.roundType === 'steal') {
      this._clearTimer();
      const questionData = roundData.questions[this.currentQuestionIndex];
      if (answer !== questionData.correctIndex && this._getConnectedPlayerCount() > 1) {
        this._startStealWindow(questionData);
      } else {
        await this.revealAnswer();
      }
      return;
    }

    // Check if all connected players have answered
    if (roundData.roundType !== 'grabBag' && this._allConnectedPlayersAnswered()) {
      this._clearTimer();
      await this.revealAnswer();
    }
  }

  async revealAnswer() {
    this._clearTimer();

    const roundData = this.questions && this.questions.rounds ? this.questions.rounds[this.currentRound] : null;
    if (!roundData) return;
    const roundModule = roundTypeModules[roundData.roundType];
    const questionData = roundData.questions && roundData.questions[this.currentQuestionIndex];
    if (!questionData) return;

    // If spotlight player timed out in a multi-player Steal round, open steal window before revealing
    if (
      roundData.roundType === 'steal' &&
      this.state === GAME_STATES.QUESTION_ACTIVE &&
      !this.stealAttempted &&
      !this.answers.has(this.stealSpotlightPlayerId) &&
      this._getConnectedPlayerCount() > 1
    ) {
      this._startStealWindow(questionData);
      return;
    }

    this._clearStealWindow();
    const revealEpoch = this.questionEpoch;
    this.state = GAME_STATES.ANSWER_REVEAL;
    this.lastRevealVerdicts = new Map();
    const categoryDef = CATEGORIES.find(c => c.id === roundData.category);
    const categoryName = categoryDef ? categoryDef.name : roundData.category;

    const results = [];

    if (roundData.roundType === 'freeText') {
      // Judge all non-empty non-exact answers concurrently
      const entries = Array.from(this.answers.entries());
      const canonical = typeof questionData.answer === 'string' ? questionData.answer.toLowerCase().trim() : '';
      const acceptable = Array.isArray(questionData.acceptableAnswers) ? questionData.acceptableAnswers : [];

      const judgedEntries = await Promise.all(entries.map(async ([playerId, answerData]) => {
        const player = this.players.get(playerId);
        if (!player) return null;

        const rawAnswer = typeof answerData.answer === 'string' ? answerData.answer.trim().slice(0, 200) : '';
        if (rawAnswer.length === 0) {
          return {
            playerId,
            player,
            answerData,
            judgment: { correct: false, confidence: 1, explanation: 'No answer submitted' },
          };
        }

        // Short-circuit exact or listed acceptable answers locally without calling LLM
        const normalized = rawAnswer.toLowerCase();
        if (normalized === canonical || acceptable.some(a => typeof a === 'string' && a.toLowerCase().trim() === normalized)) {
          return {
            playerId,
            player,
            answerData,
            judgment: { correct: true, confidence: 1, explanation: 'Exact match' },
          };
        }

        // Offline / fallback Free Text: use local fuzzy matcher (avoid slow LLM retries)
        if (roundData.fallbackUsed || this.offlineOnly) {
          const fuzzyOk = geminiClient.fuzzyMatchAnswer(questionData.answer, rawAnswer, acceptable, this.difficulty);
          return {
            playerId,
            player,
            answerData,
            judgment: {
              correct: fuzzyOk,
              confidence: fuzzyOk ? 0.9 : 0.85,
              explanation: fuzzyOk ? 'Close match (offline check)' : 'Did not match answer (offline check)',
            },
          };
        }

        try {
          const judgment = await geminiClient.judgeAnswer(
            questionData.question,
            questionData.answer,
            rawAnswer,
            this.difficulty
          );
          return { playerId, player, answerData, judgment };
        } catch (err) {
          console.error(`Failed to judge answer for ${player.name}:`, err.message);
          const fuzzyOk = geminiClient.fuzzyMatchAnswer(questionData.answer, rawAnswer, acceptable, this.difficulty);
          return {
            playerId,
            player,
            answerData,
            judgment: {
              correct: fuzzyOk,
              confidence: 0.75,
              explanation: fuzzyOk ? 'Fallback: fuzzy match' : 'Fallback: exact/fuzzy check',
            },
          };
        }
      }));

      // Abort if host advanced or returned to lobby while awaiting LLM judgments
      if (this.questionEpoch !== revealEpoch || this.state !== GAME_STATES.ANSWER_REVEAL) return;

      const judgments = judgedEntries.filter(Boolean);

      for (const { playerId, player, answerData, judgment } of judgments) {
        const liveId = (player && this.players.get(player.id) === player) ? player.id : playerId;
        const { correct, points } = roundModule.scoreAnswer(
          answerData.answer, questionData, 0, judgment.correct
        );
        player.score += points;
        this.roundPointsThisRound.set(liveId,
          (this.roundPointsThisRound.get(liveId) || 0) + points);
        this.lastRevealVerdicts.set(liveId, Boolean(judgment.correct));
        scoring.updateStats(player.stats, {
          correct: judgment.correct,
          points,
          answerTimeMs: (this.questionStartTime != null && answerData.receivedAt != null)
            ? Math.max(0, answerData.receivedAt - this.questionStartTime)
            : null,
          category: categoryName,
        });

        results.push({
          playerId: liveId,
          playerName: player.name,
          playerEmoji: player.emoji,
          answer: answerData.answer,
          correct: judgment.correct,
          points,
          totalScore: player.score,
          llmExplanation: judgment.explanation,
          llmConfidence: judgment.confidence,
        });
      }
    } else {
      // Non-freeText rounds
      for (const [playerId, answerData] of this.answers) {
        const player = this.players.get(playerId);
        if (!player) continue;

        let scoreResult;
        const answerOrder = this.correctAnswerOrder.indexOf(playerId);

        switch (roundData.roundType) {
          case 'closeCall': {
            const shuffleMap = this.closeCallShuffleMaps.get(playerId);
            scoreResult = roundModule.scoreAnswer(
              answerData.answer, questionData, answerOrder, null, shuffleMap
            );
            break;
          }
          case 'switchagories': {
            const playerCategoryPick = this._normalizeCategoryId(this.playerCategoryPicks.get(playerId));
            const questionCategoryId = this._normalizeCategoryId(questionData.category);
            const isOwnCategory = Boolean(playerCategoryPick && questionCategoryId && playerCategoryPick === questionCategoryId);
            scoreResult = roundModule.scoreAnswer(
              answerData.answer, questionData, answerOrder, null, null, isOwnCategory
            );
            break;
          }
          case 'steal': {
            const isSteal = answerData.isSteal || false;
            scoreResult = roundModule.scoreAnswer(
              answerData.answer, questionData, answerOrder, null, null, null, isSteal
            );
            break;
          }
          default:
            scoreResult = roundModule.scoreAnswer(
              answerData.answer, questionData, answerOrder >= 0 ? answerOrder : 999
            );
        }

        player.score += scoreResult.points;
        this.roundPointsThisRound.set(playerId,
          (this.roundPointsThisRound.get(playerId) || 0) + scoreResult.points);

        scoring.updateStats(player.stats, {
          correct: scoreResult.correct,
          points: scoreResult.points,
          answerTimeMs: (this.questionStartTime != null && answerData.receivedAt != null)
            ? Math.max(0, answerData.receivedAt - this.questionStartTime)
            : null,
          category: categoryName,
        });

        let answerText = null;
        if (roundData.roundType === 'closeCall' && Array.isArray(questionData.rankedAnswers) && scoreResult.rankPicked != null) {
          answerText = questionData.rankedAnswers[scoreResult.rankPicked] ?? null;
        } else if (Array.isArray(questionData.options) && typeof answerData.answer === 'number') {
          answerText = questionData.options[answerData.answer] ?? null;
        }

        results.push({
          playerId,
          playerName: player.name,
          playerEmoji: player.emoji,
          answer: answerData.answer,
          answerText,
          correct: scoreResult.correct,
          points: scoreResult.points,
          totalScore: player.score,
          rankPicked: scoreResult.rankPicked,
        });
      }
    }

    // Handle players who didn't answer (timed out) across all round types including freeText
    for (const [playerId, player] of this.players) {
      if (roundData.roundType === 'steal' && playerId !== this.stealSpotlightPlayerId) continue;
      if (!this.answers.has(playerId)) {
        if (roundData.roundType === 'freeText') {
          this.lastRevealVerdicts.set(playerId, false);
        }
        scoring.updateStats(player.stats, {
          correct: false,
          points: 0,
          category: categoryName,
        });
        results.push({
          playerId,
          playerName: player.name,
          playerEmoji: player.emoji,
          answer: null,
          correct: false,
          points: 0,
          totalScore: player.score,
          timedOut: true,
        });
      }
    }

    const helperBonuses = lifelineBridge.resolveAndApplyHelperBonuses(this, results);
    // Build reveal payload (give Free Text 10s for host to review & override)
    const revealMs = roundData.roundType === 'freeText' ? 10000 : 5000;
    const revealPayload = {
      roundType: roundData.roundType,
      category: this._normalizeCategoryId(questionData.category) || roundData.category,
      questionNumber: this.currentQuestionIndex + 1,
      results,
      helperBonuses,
      correctAnswer: this._getCorrectAnswerDisplay(questionData, roundData.roundType),
      scores: this._getScoreboard(),
      autoAdvanceMs: revealMs,
    };
    this.lastAnswerRevealPayload = revealPayload;

    this.io.emit(EVENTS.GAME_ANSWER_REVEAL, revealPayload);

    // Send individual results to each player (and dismiss buzz screen for non-participating Steal players)
    const resultPlayerIds = new Set(results.map(r => r.playerId));
    for (const result of results) {
      const player = this.players.get(result.playerId);
      if (player) {
        player.socket.emit(EVENTS.GAME_ANSWER_RESULT, {
          roundType: roundData.roundType,
          correct: result.correct,
          points: result.points,
          totalScore: result.totalScore,
          correctAnswer: revealPayload.correctAnswer,
          llmExplanation: result.llmExplanation,
          rankPicked: result.rankPicked,
        });
      }
    }
    if (roundData.roundType === 'steal') {
      for (const [playerId, player] of this.players) {
        if (!resultPlayerIds.has(playerId)) {
          player.socket.emit(EVENTS.GAME_WAITING, {
            message: 'Check the TV for the answer!',
          });
        }
      }
    }

    // Auto-advance to next question
    this._scheduleTimer(revealMs, () => {
      this.currentQuestionIndex++;
      this.startQuestion();
    });
  }

  overrideVerdict(playerId, correct) {
    if (this.state !== GAME_STATES.ANSWER_REVEAL) return;
    const player = this.players.get(playerId);
    if (!player) return;

    // Recalculate points based on override
    const roundData = this.questions && this.questions.rounds ? this.questions.rounds[this.currentRound] : null;
    if (!roundData) return;
    const roundModule = roundTypeModules[roundData.roundType];

    if (roundData.roundType === 'freeText') {
      const prevCorrect = this.lastRevealVerdicts.get(playerId);
      const newCorrect = Boolean(correct);
      if (prevCorrect === undefined || prevCorrect === newCorrect) return;

      const questionData = roundData.questions && roundData.questions[this.currentQuestionIndex];
      if (!questionData) return;

      const answerData = this.answers.get(playerId);
      const rawAnswer = answerData ? answerData.answer : null;
      const oldResult = roundModule.scoreAnswer(rawAnswer, questionData, 0, prevCorrect);
      const newResult = roundModule.scoreAnswer(rawAnswer, questionData, 0, newCorrect);
      const pointDiff = newResult.points - oldResult.points;

      player.score += pointDiff;
      this.roundPointsThisRound.set(playerId,
        (this.roundPointsThisRound.get(playerId) || 0) + pointDiff);
      this.lastRevealVerdicts.set(playerId, newCorrect);

      // Update stats accurately
      player.stats.totalPoints += pointDiff;
      const categoryDef = CATEGORIES.find(c => c.id === roundData.category);
      const categoryName = categoryDef ? categoryDef.name : roundData.category;
      const catAcc = player.stats.categoryAccuracy[categoryName];
      if (newCorrect) {
        player.stats.totalCorrect++;
        player.stats.totalWrong = Math.max(0, player.stats.totalWrong - 1);
        if (catAcc) catAcc.correct = Math.min(catAcc.total, catAcc.correct + 1);
      } else {
        player.stats.totalWrong++;
        player.stats.totalCorrect = Math.max(0, player.stats.totalCorrect - 1);
        if (catAcc) catAcc.correct = Math.max(0, catAcc.correct - 1);
      }

      // Extend reveal timer by 6s so host isn't cut off mid-override
      const overrideExtendMs = 6000;
      if (!this.isPaused) {
        this._scheduleTimer(overrideExtendMs, () => {
          this.currentQuestionIndex++;
          this.startQuestion();
        });
      }

      const correctDisplay = this._getCorrectAnswerDisplay(questionData, roundData.roundType);
      const overrideExplain = newCorrect ? 'Host marked correct' : 'Host marked incorrect';

      // Emit update
      this.io.emit(EVENTS.GAME_ANSWER_REVEAL, {
        override: true,
        playerId,
        playerName: player.name,
        correct: newCorrect,
        points: newResult.points,
        totalScore: player.score,
        scores: this._getScoreboard(),
        autoAdvanceMs: overrideExtendMs,
      });

      player.socket.emit(EVENTS.GAME_ANSWER_RESULT, {
        override: true,
        roundType: roundData.roundType,
        correct: newCorrect,
        points: newResult.points,
        totalScore: player.score,
        correctAnswer: correctDisplay,
        llmExplanation: overrideExplain,
      });
    }
  }

  handleUseHint(playerId) { return lifelineBridge.handleHint(this, playerId); }
  handlePhoneAFriend(callerId, helperId) { return lifelineBridge.handlePhoneFriend(this, callerId, helperId); }

  endRound() {
    this.questionEpoch++;
    this.state = GAME_STATES.ROUND_RESULTS;
    this._clearTimer();

    // Record round points for stats
    for (const [playerId, player] of this.players) {
      const rp = this.roundPointsThisRound.get(playerId) || 0;
      player.stats.roundPoints.push(rp);

      // Check for new wedges earned (account for already-pending unpicked wedges)
      const oldWedgeCount = Object.keys(player.wedges).filter(k => player.wedges[k]).length;
      const newWedgeCount = scoring.getWedgeCount(player.score, this.totalRounds);
      const newWedgesEarned = newWedgeCount - (oldWedgeCount + (player.pendingWedges || 0));

      if (newWedgesEarned > 0) {
        player.pendingWedges = (player.pendingWedges || 0) + newWedgesEarned;
      }
      if ((player.pendingWedges || 0) > 0 && !player.disconnected) {
        // Send (or re-deliver) pick UI to player's phone whenever wedges are pending
        const availableCategories = CATEGORIES.filter(c => !player.wedges[c.id]);
        if (availableCategories.length > 0) {
          player.socket.emit(EVENTS.GAME_WEDGE_PICK, {
            pendingWedges: player.pendingWedges,
            availableCategories: availableCategories.map(c => ({ id: c.id, name: c.name, color: c.color, emoji: c.emoji })),
          });
        } else {
          player.pendingWedges = 0;
        }
      }

      // Build wedgeColors from picked categories for display
      player.wedgeColors = CATEGORIES.filter(c => player.wedges[c.id]).map(c => ({
        color: c.color,
        categoryId: c.id,
        categoryName: c.name,
      }));
    }

    const roundData = this.questions.rounds[this.currentRound];
    const lifelineRefills = this.lifelines.replenishAfterRound({ players: this.players, roundNumber: this.currentRound + 1 });
    lifelineBridge.emitWalletsToPlayers(this, lifelineRefills);
    const roundTypeDef = ROUND_TYPES.find(rt => rt.id === roundData.roundType);
    const scoreboard = this._getScoreboard();

    // Compute round MVP (highest points earned this round)
    let mvp = null;
    let bestRoundPts = 0;
    for (const [playerId, player] of this.players) {
      const rp = this.roundPointsThisRound.get(playerId) || 0;
      if (rp > bestRoundPts) {
        bestRoundPts = rp;
        mvp = { id: player.id, name: player.name, emoji: player.emoji, points: rp };
      }
    }

    const pendingWedgePlayers = Array.from(this.players.values())
      .filter(p => !p.disconnected && (p.pendingWedges || 0) > 0)
      .map(p => ({ id: p.id, name: p.name, emoji: p.emoji, pendingWedges: p.pendingWedges }));
    const hasPendingWedges = pendingWedgePlayers.length > 0;

    const payload = {
      roundNumber: this.currentRound + 1,
      roundType: roundData.roundType,
      roundName: roundTypeDef ? roundTypeDef.name : roundData.roundType,
      scores: scoreboard,
      mvp,
      hasPendingWedges,
      pendingWedgePlayers,
      roundComplete: true,
    };
    this.lastRoundResultsPayload = payload;

    this._emitToHost(EVENTS.GAME_ROUND_RESULTS, payload);
    for (const [, player] of this.players) {
      if (player.disconnected) continue;
      const rank = scoreboard.findIndex(s => s.id === player.id) + 1;
      player.socket.emit(EVENTS.GAME_ROUND_RESULTS_PLAYER, {
        ...payload,
        rank: rank > 0 ? rank : 1,
        score: player.score,
        wedges: player.wedges,
      });
    }

    this.currentRound++;
  }

  /**
   * Host triggers advancement to next round/question.
   * @param {string} [expectedState] - if provided, ignore stale advance if state already changed
   */
  advance(expectedState) {
    if (this.isPaused) return;
    if (expectedState && this.state !== expectedState) return;
    switch (this.state) {
      case GAME_STATES.ROUND_INTRO:
        this._clearTimer();
        this.startQuestion();
        break;
      case GAME_STATES.QUESTION_ACTIVE:
      case GAME_STATES.STEAL_ACTIVE:
        // Force-skip current question
        this._clearTimer();
        this._clearStealWindow();
        this.currentQuestionIndex++;
        const roundData = this.questions ? this.questions.rounds[this.currentRound] : null;
        if (roundData && this.currentQuestionIndex >= roundData.questions.length) {
          this.endRound();
        } else {
          this.startQuestion();
        }
        break;
      case GAME_STATES.ROUND_RESULTS:
        this.startRound();
        break;
      case GAME_STATES.ANSWER_REVEAL:
        this._clearTimer();
        this._clearStealWindow();
        this.currentQuestionIndex++;
        this.startQuestion();
        break;
      case GAME_STATES.FINAL_WAGER_STAKE:
      case GAME_STATES.FINAL_WAGER_QUESTION:
      case GAME_STATES.FINAL_WAGER_REVEAL:
        this.finalWager.advance(expectedState);
        break;
      case GAME_STATES.ENDGAME:
        this.endGame();
        break;
      case GAME_STATES.GAME_OVER:
        this.returnToLobby();
        break;
      default:
        // ignore advance in other states
        break;
    }
  }

  _countWedges(wedges) {
    if (!wedges) return 0;
    if (Array.isArray(wedges)) return wedges.length;
    if (typeof wedges === 'object') {
      return Object.keys(wedges).filter((k) => Boolean(wedges[k])).length;
    }
    return 0;
  }

  _rankFinalScores(scores) {
    const ranked = [...scores];
    if (this.endgameType === 'classicTP') {
      ranked.sort((a, b) => {
        const wedgeDiff = this._countWedges(b.wedges) - this._countWedges(a.wedges);
        return wedgeDiff !== 0 ? wedgeDiff : (b.score - a.score);
      });
    } else {
      ranked.sort((a, b) => {
        const scoreDiff = b.score - a.score;
        if (scoreDiff !== 0) return scoreDiff;
        return this._countWedges(b.wedges) - this._countWedges(a.wedges);
      });
    }
    return ranked;
  }

  startEndgame() {
    this._clearTimer();
    this.state = GAME_STATES.ENDGAME;

    const info = this._getEndgameInfo();
    const rankedScores = this._rankFinalScores(this._getScoreboard());
    const spotlightPlayers = rankedScores.slice(0, 3).map((p) => ({
      id: p.id,
      name: p.name,
      emoji: p.emoji,
      avatar: p.emoji,
      score: p.score,
      wedges: p.wedges,
      wedgeCount: this._countWedges(p.wedges),
    }));

    const payload = {
      type: info.type,
      endgameType: info.type,
      typeName: info.typeName,
      description: info.description,
      message: info.description,
      scores: rankedScores,
      spotlightPlayers,
    };

    this.lastEndgamePayload = payload;
    this.io.emit(EVENTS.GAME_ENDGAME, payload);

    // Server owns the 5s transition to Game Over (respects Pause/Resume and Space early advance)
    this._scheduleTimer(5000, () => {
      this.endGame();
    });
  }

  endGame() {
    this.state = GAME_STATES.GAME_OVER;
    this._clearTimer();

    // Build stats map for awards
    const statsMap = new Map();
    for (const [id, player] of this.players) {
      statsMap.set(id, { name: player.name, stats: player.stats });
    }

    const awards = scoring.generateAwards(statsMap);
    const finalScores = this._rankFinalScores(this._getScoreboard());

    const payload = {
      finalScores,
      awards,
      winner: finalScores.length > 0 ? finalScores[0] : null,
      endgameType: this._getEndgameInfo().type,
    };

    this.lastGameOverPayload = payload;
    this._emitToHost(EVENTS.GAME_OVER, payload);
    for (const [, player] of this.players) {
      if (player.disconnected) continue;
      const rank = finalScores.findIndex(s => s.id === player.id) + 1;
      const playerAwards = awards.filter(a => a.playerId === player.id);
      player.socket.emit(EVENTS.GAME_OVER_PLAYER, {
        ...payload,
        rank: rank > 0 ? rank : 1,
        score: player.score,
        wedges: player.wedges,
        awards: playerAwards,
      });
    }
  }

  submitFinalWager(playerId, amount) {
    this.finalWager.submitWager(playerId, amount);
  }

  submitFinalAnswer(playerId, answer) {
    this.finalWager.submitAnswer(playerId, answer);
  }

  overrideFinalVerdict(playerId, isCorrect) {
    this.finalWager.overrideVerdict(playerId, isCorrect);
  }

  returnToLobby() {
    this._clearTimer();
    this._clearStealWindow();
    this.questionEpoch++;
    this.sessionEpoch++;
    if (this.roundStream) {
      this.roundStream.cancel();
      this.roundStream = null;
    }
    this.finalWager.reset();
    this.finalWagerEnabled = false;
    this.finalWagerCompleted = false;
    this.offlineFallbackActive = false;
    this.state = GAME_STATES.LOBBY;
    this.lastRevealVerdicts = new Map();
    this.currentRound = 0;
    this.currentQuestionIndex = 0;
    this.questions = null;
    this.answers = new Map();
    this.roundOrder = [];
    this.categoryOrder = [];
    this.endgameType = null;
    this.grabBagState = null;
    this.roundPointsThisRound = new Map();
    this.correctAnswerOrder = [];
    this.playerCategoryPicks = new Map();
    this.switchagoriesSubPhase = null;
    this.closeCallShuffleMaps = new Map();
    this.stealSpotlightPlayerId = null;
    this.stealBuzzWinnerId = null;
    this.stealAttempted = false;
    this.lifelines.resetQuestion();
    this.isPaused = false;
    this.lastRoundIntroPayload = null;
    this.lastHostQuestionPayload = null;
    this.lastStealHostPayload = null;
    this.lastAnswerRevealPayload = null;
    this.lastRoundResultsPayload = null;
    this.lastEndgamePayload = null;
    this.lastGameOverPayload = null;
    this.lastGrabBagTurnPayload = null;

    // Remove any players who disconnected during the ended game
    for (const [id, player] of Array.from(this.players.entries())) {
      if (player.disconnected) {
        this.players.delete(id);
      }
    }

    const players = Array.from(this.players.values()).map(p => ({
      id: p.id,
      name: p.name,
      emoji: p.emoji,
      score: p.score,
      wedges: p.wedges,
      wedgeColors: p.wedgeColors,
    }));
    this.io.emit(EVENTS.RETURN_TO_LOBBY, { players });
    this._emitLobbyUpdate();
  }

  handleWedgePick(socketId, categoryId) {
    const player = this.players.get(socketId);
    if (!player) return;
    if (!player.pendingWedges || player.pendingWedges <= 0) return;

    // Validate category exists and not already picked
    const cat = CATEGORIES.find(c => c.id === categoryId);
    if (!cat || player.wedges[categoryId]) return;

    // Award the wedge
    player.wedges[categoryId] = true;
    player.pendingWedges--;

    // Rebuild wedgeColors
    player.wedgeColors = CATEGORIES.filter(c => player.wedges[c.id]).map(c => ({
      color: c.color,
      categoryId: c.id,
      categoryName: c.name,
    }));

    console.log(`${player.name} picked wedge: ${cat.emoji} ${cat.name} (${Object.keys(player.wedges).filter(k => player.wedges[k]).length}/6)`);

    // Broadcast update to TV
    const pendingWedgePlayers = Array.from(this.players.values())
      .filter(p => !p.disconnected && (p.pendingWedges || 0) > 0)
      .map(p => ({ id: p.id, name: p.name, emoji: p.emoji, pendingWedges: p.pendingWedges }));
    const hasPendingWedges = pendingWedgePlayers.length > 0;
    this.io.emit(EVENTS.GAME_WEDGE_AWARDED, {
      playerId: player.id,
      playerName: player.name,
      playerEmoji: player.emoji,
      categoryId: cat.id,
      categoryName: cat.name,
      categoryEmoji: cat.emoji,
      categoryColor: cat.color,
      totalWedges: Object.keys(player.wedges).filter(k => player.wedges[k]).length,
      hasPendingWedges,
      pendingWedgePlayers,
      scores: this._getScoreboard(),
    });

    // If they have more pending, send another pick
    if (player.pendingWedges > 0) {
      const availableCategories = CATEGORIES.filter(c => !player.wedges[c.id]);
      player.socket.emit(EVENTS.GAME_WEDGE_PICK, {
        pendingWedges: player.pendingWedges,
        availableCategories: availableCategories.map(c => ({ id: c.id, name: c.name, color: c.color, emoji: c.emoji })),
      });
    }
  }


  // ───────────────────────────────────────────────────────────
  // Pause / Resume
  // ───────────────────────────────────────────────────────────

  handlePause() {
    if (this.isPaused) return;
    this.isPaused = true;

    if (this.timer) {
      this.timerRemaining = this.timerEndTime ? Math.max(0, this.timerEndTime - Date.now()) : null;
      clearTimeout(this.timer);
      this.timer = null;
    }

    if (this.stealWindow) {
      this.stealRemaining = this.stealEndTime ? Math.max(0, this.stealEndTime - Date.now()) : null;
      clearTimeout(this.stealWindow);
      this.stealWindow = null;
    }

    this.io.emit(EVENTS.GAME_PAUSED, {});
    console.log('Game paused');
  }

  handleResume() {
    if (!this.isPaused) return;
    this.isPaused = false;

    let remainingSeconds = null;

    // Resume main phase timer preserving its original callback
    if (this.timerRemaining != null && this.timerRemaining >= 0 && typeof this.timerCallback === 'function') {
      const cb = this.timerCallback;
      const delay = this.timerRemaining;
      remainingSeconds = Math.max(1, Math.ceil(delay / 1000));
      this.timerEndTime = Date.now() + delay;
      if (this.state === GAME_STATES.FINAL_WAGER_STAKE) {
        this.finalWager.stakeDeadline = this.timerEndTime;
      } else if (this.state === GAME_STATES.FINAL_WAGER_QUESTION) {
        this.finalWager.questionDeadline = this.timerEndTime;
      }
      this.timerRemaining = null;
      this.timer = setTimeout(() => {
        this.timer = null;
        this.timerEndTime = null;
        this.timerCallback = null;
        cb();
      }, delay);
    }

    // Resume steal window timer preserving its original callback
    if (this.stealRemaining != null && this.stealRemaining >= 0 && typeof this.stealCallback === 'function') {
      const cb = this.stealCallback;
      const delay = this.stealRemaining;
      if (remainingSeconds == null) remainingSeconds = Math.max(1, Math.ceil(delay / 1000));
      this.stealEndTime = Date.now() + delay;
      this.stealRemaining = null;
      this.stealWindow = setTimeout(() => {
        this.stealWindow = null;
        this.stealEndTime = null;
        this.stealCallback = null;
        cb();
      }, delay);
    }

    this.io.emit(EVENTS.GAME_RESUMED, remainingSeconds != null ? { remainingSeconds } : {});
    console.log('Game resumed');
  }

  // ───────────────────────────────────────────────────────────
  // Category Pick (Switchagories)
  // ───────────────────────────────────────────────────────────

  handleCategoryPick(playerId, categoryId) {
    if (this.state !== GAME_STATES.QUESTION_ACTIVE) return;
    if (!this.players.has(playerId)) return;

    const roundData = this.questions && this.questions.rounds ? this.questions.rounds[this.currentRound] : null;
    if (!roundData || roundData.roundType !== 'switchagories') return;
    if (this.switchagoriesSubPhase !== 'categoryPick') return;
    if (this.playerCategoryPicks.has(playerId)) return;

    const normalizedId = this._normalizeCategoryId(categoryId);
    if (!normalizedId) return;

    this.playerCategoryPicks.set(playerId, normalizedId);

    // Check if all connected players have picked
    if (this._allConnectedPlayersPickedCategory()) {
      this._clearTimer();
      // Now start the actual question
      const questionData = roundData.questions ? roundData.questions[this.currentQuestionIndex] : null;
      if (!questionData) return;
      this._deliverSwitchagoriesQuestion(questionData);
    }
  }

  // ───────────────────────────────────────────────────────────
  // Steal Phase
  // ───────────────────────────────────────────────────────────

  handleBuzz(playerId) {
    if (this.state !== GAME_STATES.STEAL_ACTIVE) return;
    if (this.stealBuzzWinnerId) return;
    if (playerId === this.stealSpotlightPlayerId) return;

    const roundData = this.questions && this.questions.rounds ? this.questions.rounds[this.currentRound] : null;
    if (!roundData || roundData.roundType !== 'steal') return;
    const questionData = roundData.questions && roundData.questions[this.currentQuestionIndex];
    if (!questionData) return;

    const player = this.players.get(playerId);
    if (!player) return;

    // First buzzer wins — they now answer the steal MC options
    this.stealBuzzWinnerId = playerId;
    this._clearStealWindow();

    player.socket.emit(EVENTS.GAME_STEAL_OPPORTUNITY, {
      mode: 'answer',
      question: questionData.question,
      options: questionData.options,
      category: questionData.category,
      timerSeconds: 5,
    });

    // Notify Host TV who buzzed in to steal
    const hostStealPayload = {
      mode: 'answer',
      phase: 'stealBuzzed',
      buzzerId: player.id,
      buzzerName: player.name,
      buzzerEmoji: player.emoji,
      timerSeconds: 5,
    };
    this.lastStealHostPayload = hostStealPayload;
    this._emitToHost(EVENTS.GAME_STEAL_OPPORTUNITY, hostStealPayload);

    // Notify all other players that someone buzzed in
    for (const [otherId, otherPlayer] of this.players) {
      if (otherId !== playerId) {
        otherPlayer.socket.emit(EVENTS.GAME_WAITING, {
          message: `${player.name} buzzed in to steal!`,
        });
      }
    }

    // Start steal answer timer
    this._scheduleStealTimer(5000, async () => {
      // Time's up for steal attempt — record miss under live rebound buzzer ID and reveal answer
      const activeBuzzerId = this.stealBuzzWinnerId || playerId;
      this.answers.set(activeBuzzerId, { answer: null, timestamp: Date.now(), isSteal: true });
      await this.revealAnswer();
    });
  }

  async submitStealAnswer(playerId, answer) {
    if (this.state !== GAME_STATES.STEAL_ACTIVE) return;
    if (playerId !== this.stealBuzzWinnerId) return;

    const roundData = this.questions && this.questions.rounds ? this.questions.rounds[this.currentRound] : null;
    if (!roundData || roundData.roundType !== 'steal') return;
    const questionData = roundData.questions && roundData.questions[this.currentQuestionIndex];
    if (!questionData) return;
    if (!Number.isInteger(answer) || !Array.isArray(questionData.options) || answer < 0 || answer >= questionData.options.length) return;

    this._clearStealWindow();
    this.answers.set(playerId, { answer, timestamp: Date.now(), isSteal: true });
    await this.revealAnswer();
  }

  // ───────────────────────────────────────────────────────────
  // Grab Bag Turn Management
  // ───────────────────────────────────────────────────────────

  submitGrabBagPick(playerId, optionIndex) {
    if (this.state !== GAME_STATES.QUESTION_ACTIVE) return;
    if (!this.grabBagState) return;

    const { turnOrder, currentTurn, pickedIndices, eliminatedPlayers } = this.grabBagState;
    if (turnOrder[currentTurn] !== playerId) return; // not this player's turn
    if (eliminatedPlayers.has(playerId)) return;
    if (pickedIndices.has(optionIndex)) return; // already picked

    const roundData = this.questions && this.questions.rounds ? this.questions.rounds[this.currentRound] : null;
    if (!roundData) return;
    const roundModule = roundTypeModules[roundData.roundType];
    const questionData = roundData.questions && roundData.questions[this.currentQuestionIndex];
    if (!questionData) return;
    if (!Number.isInteger(optionIndex) || !Array.isArray(questionData.allOptions) || optionIndex < 0 || optionIndex >= questionData.allOptions.length) return;

    const scoreResult = roundModule.scoreAnswer(optionIndex, questionData, 0);
    pickedIndices.add(optionIndex);

    const player = this.players.get(playerId);
    if (!player) return;

    if (scoreResult.correct) {
      player.score += scoreResult.points;
      this.roundPointsThisRound.set(playerId,
        (this.roundPointsThisRound.get(playerId) || 0) + scoreResult.points);

      const categoryDef = CATEGORIES.find(c => c.id === roundData.category);
      scoring.updateStats(player.stats, {
        correct: true,
        points: scoreResult.points,
        category: categoryDef ? categoryDef.name : roundData.category,
      });
    } else {
      eliminatedPlayers.add(playerId);
      const categoryDef = CATEGORIES.find(c => c.id === roundData.category);
      scoring.updateStats(player.stats, {
        correct: false,
        points: 0,
        category: categoryDef ? categoryDef.name : roundData.category,
      });
    }

    // Notify everyone with dedicated Grab Bag pick event
    this.io.emit(EVENTS.GAME_GRAB_BAG_PICK, {
      grabBagPick: true,
      playerId,
      playerName: player.name,
      optionIndex,
      correct: scoreResult.correct,
      points: scoreResult.points,
      eliminated: scoreResult.eliminated,
      pickedIndices: Array.from(pickedIndices),
      scores: this._getScoreboard(),
    });

    // Advance turn
    this._advanceGrabBagTurn();
  }

  // ───────────────────────────────────────────────────────────
  // Private Helpers
  // ───────────────────────────────────────────────────────────

  enablePersistentHistory() {
    this.persistHistory = true;
    const saved = loadPersistedHistory();
    saved.usedQuestions.forEach((k) => this.usedQuestions.add(k));
    saved.usedAnswerKeys.forEach((k) => this.usedAnswerKeys.add(k));
    this.usedQuestionHints = saved.usedQuestionHints.slice();
  }

  _recordUsedQuestions(roundResult) {
    if (!roundResult || !Array.isArray(roundResult.questions)) return;
    recordQuestionsIntoHistory(
      roundResult.questions,
      roundResult.roundType,
      this.usedQuestions,
      this.usedAnswerKeys,
      this.usedQuestionHints
    );
    if (this.persistHistory && !this.testMode) {
      savePersistedHistory(this.usedQuestions, this.usedAnswerKeys, this.usedQuestionHints);
    }
  }

  _shuffleRoundTypes(count, allowedTypes = null) {
    const types = (Array.isArray(allowedTypes) && allowedTypes.length > 0)
      ? allowedTypes.slice()
      : ROUND_TYPES.map(rt => rt.id);
    // Shuffle using Fisher-Yates
    for (let i = types.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [types[i], types[j]] = [types[j], types[i]];
    }
    // If we need more rounds than types, repeat the shuffled list
    const result = [];
    while (result.length < count) {
      for (const t of types) {
        if (result.length < count) result.push(t);
      }
    }
    return result;
  }

  _shuffleCategoryOrder() {
    const cats = CATEGORIES.map(c => c.id);
    for (let i = cats.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [cats[i], cats[j]] = [cats[j], cats[i]];
    }
    return cats;
  }

  _emitLobbyUpdate() {
    const playerList = [];
    for (const [, player] of this.players) {
      if (player.disconnected) continue;
      playerList.push({
        id: player.id,
        name: player.name,
        emoji: player.emoji,
        score: player.score,
        wedges: player.wedges,
        wedgeColors: player.wedgeColors,
      });
    }
    this.io.emit(EVENTS.LOBBY_UPDATE, { players: playerList });
  }

  _emitToHost(event, data) {
    if (this.hostSocket) {
      this.hostSocket.emit(event, data);
    }
  }

  _emitToPlayers(event, data) {
    for (const [, player] of this.players) {
      player.socket.emit(event, data);
    }
  }

  _emitError(message) {
    console.error('Game error:', message);
    this.io.emit(EVENTS.GAME_ERROR, { message });
  }

  _getScoreboard() {
    const scores = [];
    for (const [, player] of this.players) {
      scores.push({
        id: player.id,
        name: player.name,
        emoji: player.emoji,
        score: player.score,
        wedges: player.wedges,
        wedgeColors: player.wedgeColors,
      });
    }
    return scores.sort((a, b) => b.score - a.score);
  }

  _getCorrectAnswerDisplay(questionData, roundType) {
    switch (roundType) {
      case 'standard':
      case 'steal':
      case 'blitz':
      case 'switchagories':
        return {
          text: questionData.options[questionData.correctIndex],
          index: questionData.correctIndex,
        };
      case 'freeText':
        return {
          text: questionData.answer,
          acceptableAnswers: questionData.acceptableAnswers,
        };
      case 'closeCall':
        return {
          text: questionData.rankedAnswers[0],
          rankedAnswers: questionData.rankedAnswers,
        };
      case 'grabBag':
        return {
          correctIndices: questionData.correctIndices,
          correctOptions: questionData.correctIndices.map(i => questionData.allOptions[i]),
        };
      default:
        return { text: 'Unknown' };
    }
  }

  _scheduleTimer(delayMs, callback) {
    this._clearTimer();
    this.timerCallback = callback;
    this.timerEndTime = Date.now() + delayMs;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.timerEndTime = null;
      this.timerCallback = null;
      Promise.resolve().then(callback).catch((err) => console.error('[GameManager] Timer callback error:', err && err.message ? err.message : err));
    }, delayMs);
  }

  _scheduleStealTimer(delayMs, callback) {
    this._clearStealWindow();
    this.stealCallback = callback;
    this.stealEndTime = Date.now() + delayMs;
    this.stealWindow = setTimeout(() => {
      this.stealWindow = null;
      this.stealEndTime = null;
      this.stealCallback = null;
      Promise.resolve().then(callback).catch((err) => console.error('[GameManager] Steal timer callback error:', err && err.message ? err.message : err));
    }, delayMs);
  }

  _startQuestionTimer(seconds) {
    this._scheduleTimer(seconds * 1000, async () => {
      await this.revealAnswer();
    });
  }

  _clearTimer() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.timerEndTime = null;
    this.timerRemaining = null;
    this.timerCallback = null;
  }

  _clearStealWindow() {
    if (this.stealWindow) {
      clearTimeout(this.stealWindow);
      this.stealWindow = null;
    }
    this.stealEndTime = null;
    this.stealRemaining = null;
    this.stealCallback = null;
  }

  _startStealWindow(questionData) {
    const stealConfig = roundTypeModules.steal.config;
    this.state = GAME_STATES.STEAL_ACTIVE;
    this.stealAttempted = true;
    this.stealBuzzWinnerId = null;

    // Notify Host TV that Steal buzz window is open
    const spotlightPlayer = this.players.get(this.stealSpotlightPlayerId);
    const hostStealOpenPayload = {
      mode: 'buzz',
      phase: 'stealOpen',
      question: questionData.question,
      category: questionData.category,
      spotlightPlayerName: spotlightPlayer ? spotlightPlayer.name : null,
      timerSeconds: stealConfig.stealWindowSeconds,
    };
    this.lastStealHostPayload = hostStealOpenPayload;
    this._emitToHost(EVENTS.GAME_STEAL_OPPORTUNITY, hostStealOpenPayload);

    // Notify all non-spotlight players that they can buzz in to steal
    for (const [playerId, player] of this.players) {
      if (playerId !== this.stealSpotlightPlayerId) {
        player.socket.emit(EVENTS.GAME_STEAL_OPPORTUNITY, {
          mode: 'buzz',
          question: questionData.question,
          category: questionData.category,
          timerSeconds: stealConfig.stealWindowSeconds,
        });
      } else {
        player.socket.emit(EVENTS.GAME_WAITING, {
          message: 'Others can buzz in to steal!',
        });
      }
    }

    // Set steal buzz window timer — if nobody buzzes, reveal answer cleanly
    this._scheduleStealTimer(stealConfig.stealWindowSeconds * 1000, async () => {
      await this.revealAnswer();
    });
  }

  _normalizeCategoryId(value) {
    if (!value || typeof value !== 'string') return null;
    const trimmed = value.trim().toLowerCase();
    const match = CATEGORIES.find(
      c => c.id.toLowerCase() === trimmed || c.name.toLowerCase() === trimmed
    );
    return match ? match.id : null;
  }

  _switchagoriesCategoryPicked() {
    return this._allConnectedPlayersPickedCategory();
  }

  _startCategoryPick(questionData) {
    this.switchagoriesSubPhase = 'categoryPick';
    const roundModule = roundTypeModules.switchagories;
    const availableCategories = CATEGORIES.map(c => ({
      id: c.id,
      name: c.name,
      color: c.color,
      emoji: c.emoji,
    }));

    for (const [, player] of this.players) {
      player.socket.emit(EVENTS.GAME_CATEGORY_PICK, {
        categories: availableCategories,
        timerSeconds: roundModule.config.categoryPickSeconds,
      });
    }

    const catPickHostPayload = {
      phase: 'categoryPick',
      message: 'Players are choosing categories...',
      roundType: 'switchagories',
      timerSeconds: roundModule.config.categoryPickSeconds,
      questionNumber: this.currentQuestionIndex + 1,
      totalQuestions: this.questions.rounds[this.currentRound].questions.length,
    };
    this.lastHostQuestionPayload = catPickHostPayload;
    this._emitToHost(EVENTS.GAME_QUESTION, catPickHostPayload);

    this._scheduleTimer(roundModule.config.categoryPickSeconds * 1000, () => {
      // Assign random categories to players who didn't pick
      for (const [playerId] of this.players) {
        if (!this.playerCategoryPicks.has(playerId)) {
          const randomCat = CATEGORIES[Math.floor(Math.random() * CATEGORIES.length)];
          this.playerCategoryPicks.set(playerId, randomCat.id);
        }
      }
      this._deliverSwitchagoriesQuestion(questionData);
    });
  }

  _deliverSwitchagoriesQuestion(questionData) {
    this.switchagoriesSubPhase = 'question';
    const roundModule = roundTypeModules.switchagories;
    const roundData = this.questions.rounds[this.currentRound];

    // Format for host (host-only — never broadcast answers to players)
    const hostQuestion = roundModule.formatQuestionForHost(questionData);
    const hostSwitchPayload = {
      ...hostQuestion,
      phase: 'question',
      questionNumber: this.currentQuestionIndex + 1,
      totalQuestions: roundData.questions.length,
      roundType: 'switchagories',
      timerSeconds: roundModule.config.timerSeconds,
      categoryPicks: Object.fromEntries(
        Array.from(this.playerCategoryPicks.entries()).map(([pid, cid]) => {
          const p = this.players.get(pid);
          return [pid, { playerName: p ? p.name : 'Unknown', categoryId: cid }];
        })
      ),
    };
    this.lastHostQuestionPayload = hostSwitchPayload;
    this._emitToHost(EVENTS.GAME_QUESTION, hostSwitchPayload);

    // Format for each player
    for (const [, player] of this.players) {
      const playerQuestion = roundModule.formatQuestionForPlayer(questionData, roundData.roundType === 'closeCall' ? this.currentCloseCallShuffleMap : undefined);
      player.socket.emit(EVENTS.GAME_QUESTION_PLAYER, {
        ...playerQuestion,
        questionNumber: this.currentQuestionIndex + 1,
        totalQuestions: roundData.questions.length,
        roundType: 'switchagories',
        timerSeconds: roundModule.config.timerSeconds,
        inputType: roundModule.config.inputType,
        chosenCategory: this.playerCategoryPicks.get(player.id),
      });
    }

    this.questionStartTime = Date.now();
    this._startQuestionTimer(roundModule.config.timerSeconds);
  }

  _setupGrabBag(questionData) {
    const playerIds = Array.from(this.players.values())
      .filter(p => !p.disconnected)
      .map(p => p.id);
    // Shuffle turn order
    for (let i = playerIds.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [playerIds[i], playerIds[j]] = [playerIds[j], playerIds[i]];
    }

    this.grabBagState = {
      pickedIndices: new Set(),
      eliminatedPlayers: new Set(),
      turnOrder: playerIds,
      currentTurn: 0,
    };

    this._emitGrabBagTurn();
  }

  _advanceGrabBagTurn() {
    if (!this.grabBagState) return;

    const { turnOrder, eliminatedPlayers, pickedIndices } = this.grabBagState;
    const roundData = this.questions.rounds[this.currentRound];
    const questionData = roundData.questions[this.currentQuestionIndex];

    // Check if all correct options are picked or no connected active players remain
    const allCorrectPicked = questionData.correctIndices.every(i => pickedIndices.has(i));
    const isActivePlayer = (id) => {
      const p = this.players.get(id);
      return Boolean(p && !p.disconnected && !eliminatedPlayers.has(id));
    };
    const activePlayers = turnOrder.filter(isActivePlayer);

    if (allCorrectPicked || activePlayers.length === 0) {
      // Reveal all remaining unpicked correct tiles before advancing
      this.io.emit(EVENTS.GAME_GRAB_BAG_PICK, {
        grabBagPick: true,
        boardComplete: true,
        correctIndices: questionData.correctIndices,
        pickedIndices: Array.from(pickedIndices),
        scores: this._getScoreboard(),
      });
      // End this grab bag question
      this.grabBagState = null;
      this.lastGrabBagTurnPayload = null;
      this._scheduleTimer(3000, () => {
        this.currentQuestionIndex++;
        this.startQuestion();
      });
      return;
    }

    // Find next connected, non-eliminated player
    let nextTurn = (this.grabBagState.currentTurn + 1) % turnOrder.length;
    let attempts = 0;
    while (!isActivePlayer(turnOrder[nextTurn]) && attempts < turnOrder.length) {
      nextTurn = (nextTurn + 1) % turnOrder.length;
      attempts++;
    }
    this.grabBagState.currentTurn = nextTurn;
    this._emitGrabBagTurn();
  }

  _emitGrabBagTurn() {
    if (!this.grabBagState) return;

    const { turnOrder, currentTurn, pickedIndices } = this.grabBagState;
    const currentPlayerId = turnOrder[currentTurn];
    const currentPlayer = this.players.get(currentPlayerId);

    const roundModule = roundTypeModules.grabBag;

    // Notify everyone whose turn it is via dedicated Grab Bag turn event
    const turnPayload = {
      grabBagTurn: true,
      currentPlayerId,
      currentPlayerName: currentPlayer ? currentPlayer.name : 'Unknown',
      pickedIndices: Array.from(pickedIndices),
      timerSeconds: roundModule.config.perPickSeconds,
    };
    this.lastGrabBagTurnPayload = turnPayload;
    this.io.emit(EVENTS.GAME_GRAB_BAG_TURN, turnPayload);

    // Start per-pick timer — timing out eliminates the active player so a solo survivor cannot loop forever
    this._scheduleTimer(roundModule.config.perPickSeconds * 1000, () => {
      if (!this.grabBagState) return;
      const liveTurnId = this.grabBagState.turnOrder[this.grabBagState.currentTurn] || currentPlayerId;
      const livePlayer = this.players.get(liveTurnId);
      this.grabBagState.eliminatedPlayers.add(liveTurnId);
      this.io.emit(EVENTS.GAME_GRAB_BAG_PICK, {
        grabBagPick: true,
        playerId: liveTurnId,
        playerName: livePlayer ? livePlayer.name : (currentPlayer ? currentPlayer.name : 'Unknown'),
        optionIndex: null,
        correct: false,
        points: 0,
        eliminated: true,
        timedOut: true,
        pickedIndices: Array.from(this.grabBagState.pickedIndices),
        scores: this._getScoreboard(),
      });
      this._advanceGrabBagTurn();
    });
  }

  _getEndgameInfo() {
    switch (this.endgameType) {
      case 'classicTP':
        return {
          type: 'classicTP',
          typeName: 'Classic Trivial Pursuit',
          description: 'Most wedges wins! Ties are broken by total points.',
        };
      case 'highestScore':
      default:
        return {
          type: 'highestScore',
          typeName: 'Highest Score Wins',
          description: 'Highest Score wins! Ties are broken by wedges earned.',
        };
    }
  }

  _getEndgameMessage() {
    return this._getEndgameInfo().description;
  }

  _getRemainingTimerSeconds(fallback = 0) {
    if (this.isPaused && this.timerRemaining != null) {
      return Math.max(1, Math.ceil(this.timerRemaining / 1000));
    }
    if (this.timerEndTime) {
      return Math.max(1, Math.ceil((this.timerEndTime - Date.now()) / 1000));
    }
    return fallback;
  }

  _syncReconnectedPlayer(socket, player) {
    if (this.finalWager && this.finalWager.syncPlayerState(player)) {
      return;
    }
    const roundData = this.questions && this.questions.rounds ? this.questions.rounds[this.currentRound] : null;
    const questionData = roundData && roundData.questions ? roundData.questions[this.currentQuestionIndex] : null;
    const roundModule = roundData ? roundTypeModules[roundData.roundType] : null;

    if (this.state === GAME_STATES.QUESTION_ACTIVE && roundData && questionData && roundModule) {
      const remainingSec = this._getRemainingTimerSeconds(roundModule.config.timerSeconds);

      // Switchagories category pick phase
      if (roundData.roundType === 'switchagories' && !this._switchagoriesCategoryPicked()) {
        if (this.playerCategoryPicks.has(socket.id)) {
          socket.emit(EVENTS.GAME_WAITING, { message: 'Category locked — waiting for other players...' });
        } else {
          socket.emit(EVENTS.GAME_CATEGORY_PICK, {
            categories: CATEGORIES.map(c => ({ id: c.id, name: c.name, color: c.color, emoji: c.emoji })),
            timerSeconds: remainingSec,
          });
        }
        return;
      }

      // Steal non-spotlight player
      if (roundData.roundType === 'steal' && socket.id !== this.stealSpotlightPlayerId) {
        const spotlight = this.players.get(this.stealSpotlightPlayerId);
        socket.emit(EVENTS.GAME_WAITING, {
          message: spotlight ? `Waiting for ${spotlight.name} to answer...` : 'Waiting for active player...',
        });
        return;
      }

      // Grab Bag: re-deliver board + active turn state
      if (roundData.roundType === 'grabBag') {
        const playerQuestion = roundModule.formatQuestionForPlayer(questionData, roundData.roundType === 'closeCall' ? this.currentCloseCallShuffleMap : undefined);
        socket.emit(EVENTS.GAME_QUESTION_PLAYER, {
          ...playerQuestion,
          questionNumber: this.currentQuestionIndex + 1,
          totalQuestions: roundData.questions.length,
          roundType: roundData.roundType,
          timerSeconds: remainingSec,
          inputType: roundModule.config.inputType,
        });
        if (this.lastGrabBagTurnPayload) {
          socket.emit(EVENTS.GAME_GRAB_BAG_TURN, {
            ...this.lastGrabBagTurnPayload,
            timerSeconds: this._getRemainingTimerSeconds(roundModule.config.perPickSeconds),
          });
        }
        return;
      }

      // Standard / FreeText / Blitz / CloseCall / Switchagories question / Steal spotlight
      if (!this.answers.has(socket.id)) {
        const playerQuestion = roundModule.formatQuestionForPlayer(questionData, roundData.roundType === 'closeCall' ? this.currentCloseCallShuffleMap : undefined);
        if (roundData.roundType === 'closeCall' && playerQuestion._shuffleMap) {
          this.closeCallShuffleMaps.set(socket.id, playerQuestion._shuffleMap);
          delete playerQuestion._shuffleMap;
        }
        socket.emit(EVENTS.GAME_QUESTION_PLAYER, {
          ...playerQuestion,
          questionNumber: this.currentQuestionIndex + 1,
          totalQuestions: roundData.questions.length,
          roundType: roundData.roundType,
          timerSeconds: remainingSec,
          inputType: roundModule.config.inputType,
          chosenCategory: this.playerCategoryPicks.get(socket.id),
        });
      } else {
        socket.emit(EVENTS.GAME_WAITING, { message: 'Answer submitted — waiting for others...' });
      }
      return;
    }

    if (this.state === GAME_STATES.STEAL_ACTIVE && questionData) {
      const stealRemaining = this.stealEndTime
        ? Math.max(1, Math.ceil((this.stealEndTime - Date.now()) / 1000))
        : roundTypeModules.steal.config.stealWindowSeconds;
      if (this.stealBuzzWinnerId === socket.id) {
        socket.emit(EVENTS.GAME_STEAL_OPPORTUNITY, {
          mode: 'answer',
          question: questionData.question,
          options: questionData.options,
          category: questionData.category,
          timerSeconds: stealRemaining,
        });
      } else if (!this.stealBuzzWinnerId && socket.id !== this.stealSpotlightPlayerId) {
        socket.emit(EVENTS.GAME_STEAL_OPPORTUNITY, {
          mode: 'buzz',
          question: questionData.question,
          category: questionData.category,
          timerSeconds: stealRemaining,
        });
      } else {
        const buzzer = this.stealBuzzWinnerId ? this.players.get(this.stealBuzzWinnerId) : null;
        socket.emit(EVENTS.GAME_WAITING, {
          message: buzzer ? `${buzzer.name} buzzed in to steal!` : 'Others can buzz in to steal!',
        });
      }
      return;
    }

    if (this.state === GAME_STATES.ROUND_RESULTS && this.lastRoundResultsPayload) {
      const scoreboard = this._getScoreboard();
      const rank = scoreboard.findIndex(s => s.id === socket.id) + 1;
      socket.emit(EVENTS.GAME_ROUND_RESULTS_PLAYER, {
        ...this.lastRoundResultsPayload,
        rank: rank > 0 ? rank : 1,
        score: player.score,
        wedges: player.wedges,
      });
      return;
    }

    if (this.state === GAME_STATES.ENDGAME && this.lastEndgamePayload) {
      socket.emit(EVENTS.GAME_ENDGAME, this.lastEndgamePayload);
      return;
    }

    if (this.state === GAME_STATES.GAME_OVER && this.lastGameOverPayload) {
      const finalScores = this.lastGameOverPayload.finalScores || [];
      const rank = finalScores.findIndex(s => s.id === socket.id) + 1;
      const awards = (this.lastGameOverPayload.awards || []).filter(a => a.playerId === socket.id);
      socket.emit(EVENTS.GAME_OVER_PLAYER, {
        ...this.lastGameOverPayload,
        rank: rank > 0 ? rank : 1,
        score: player.score,
        wedges: player.wedges,
        awards,
      });
    }
  }

  syncHostState(targetSocket = this.hostSocket) {
    if (!targetSocket || this.state === GAME_STATES.LOBBY) return;

    if (this.finalWager && this.finalWager.syncHostState(targetSocket)) {
      if (this.isPaused) {
        targetSocket.emit(EVENTS.GAME_PAUSED, {});
      }
      return;
    }

    if (this.state === GAME_STATES.LOADING) {
      targetSocket.emit(EVENTS.GAME_LOADING, { message: 'Generating questions...', progress: 50 });
    } else if (this.state === GAME_STATES.ROUND_INTRO && this.lastRoundIntroPayload) {
      targetSocket.emit(EVENTS.GAME_ROUND_INTRO, this.lastRoundIntroPayload);
    } else if ((this.state === GAME_STATES.QUESTION_ACTIVE || this.state === GAME_STATES.STEAL_ACTIVE) && this.lastHostQuestionPayload) {
      targetSocket.emit(EVENTS.GAME_QUESTION, {
        ...this.lastHostQuestionPayload,
        timerSeconds: this._getRemainingTimerSeconds(this.lastHostQuestionPayload.timerSeconds || 20),
      });
      for (const pid of this.answers.keys()) {
        const p = this.players.get(pid);
        if (p) {
          targetSocket.emit(EVENTS.GAME_PLAYER_ANSWERED, { playerId: pid, playerName: p.name });
        }
      }
      if (this.grabBagState && this.lastGrabBagTurnPayload) {
        const roundData = this.questions && this.questions.rounds ? this.questions.rounds[this.currentRound] : null;
        const questionData = roundData && roundData.questions ? roundData.questions[this.currentQuestionIndex] : null;
        if (questionData && this.grabBagState.pickedIndices.size > 0) {
          const pickedIndices = Array.from(this.grabBagState.pickedIndices);
          const scores = this._getScoreboard();
          targetSocket.emit(EVENTS.GAME_GRAB_BAG_PICK, {
            grabBagPick: true,
            boardSync: true,
            pickedTiles: pickedIndices.map((idx) => ({
              optionIndex: idx,
              correct: questionData.correctIndices.includes(idx),
            })),
            pickedIndices,
            scores,
          });
        }
        targetSocket.emit(EVENTS.GAME_GRAB_BAG_TURN, {
          ...this.lastGrabBagTurnPayload,
          timerSeconds: this._getRemainingTimerSeconds(roundTypeModules.grabBag.config.perPickSeconds),
        });
      }
      if (this.state === GAME_STATES.STEAL_ACTIVE && this.lastStealHostPayload) {
        const stealRemaining = this.stealEndTime
          ? Math.max(1, Math.ceil((this.stealEndTime - Date.now()) / 1000))
          : 5;
        targetSocket.emit(EVENTS.GAME_STEAL_OPPORTUNITY, {
          ...this.lastStealHostPayload,
          timerSeconds: stealRemaining,
        });
      }
    } else if (this.state === GAME_STATES.ANSWER_REVEAL && this.lastAnswerRevealPayload) {
      const remainingMs = this.timerEndTime ? Math.max(1000, this.timerEndTime - Date.now()) : 5000;
      targetSocket.emit(EVENTS.GAME_ANSWER_REVEAL, {
        ...this.lastAnswerRevealPayload,
        autoAdvanceMs: remainingMs,
      });
    } else if (this.state === GAME_STATES.ROUND_RESULTS && this.lastRoundResultsPayload) {
      const pendingWedgePlayers = Array.from(this.players.values())
        .filter(p => !p.disconnected && (p.pendingWedges || 0) > 0)
        .map(p => ({ id: p.id, name: p.name, emoji: p.emoji, pendingWedges: p.pendingWedges }));
      targetSocket.emit(EVENTS.GAME_ROUND_RESULTS, {
        ...this.lastRoundResultsPayload,
        scores: this._getScoreboard(),
        hasPendingWedges: pendingWedgePlayers.length > 0,
        pendingWedgePlayers,
      });
    } else if (this.state === GAME_STATES.ENDGAME && this.lastEndgamePayload) {
      targetSocket.emit(EVENTS.GAME_ENDGAME, this.lastEndgamePayload);
    } else if (this.state === GAME_STATES.GAME_OVER && this.lastGameOverPayload) {
      targetSocket.emit(EVENTS.GAME_OVER, this.lastGameOverPayload);
    }

    if (this.isPaused) {
      targetSocket.emit(EVENTS.GAME_PAUSED, {});
    }
  }
}

module.exports = GameManager;
