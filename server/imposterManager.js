/* ============================================================
   Imposter — Game Manager (State Machine)
   Supports:
   - 22 Standard + 4 Family Mode categories + Custom AI / Manual words
   - Fixed / Random / Chaos / Custom imposter count modes
   - Show category, Show hint, Imposters know each other,
     Imposter never goes first, Last-chance word guess
   - Multi-clue-round per secret word (1–3)
   - Synchronized Zero-Tell Between-Rounds Intermission (1 private
     text per Imposter; identical decoy note input for Crew)
   ============================================================ */

const path = require('path');
const crypto = require('crypto');
const {
  EVENTS,
  IMPOSTER_EVENTS,
  IMPOSTER_CATEGORIES,
  IMPOSTER_STATES,
} = require(path.join(__dirname, '..', 'public', 'shared', 'socket-helpers.js'));
const { pickBuiltInWords, IMPOSTER_WORD_PACKS } = require('./imposterWords');
const geminiClient = require('./geminiClient');

const VOTING_SECONDS = 45;
const GUESS_SECONDS = 25;
const DEFAULT_INTERMISSION_SECONDS = 20;
const MAX_USED_WORDS = 500;

// Scoring constants
const POINTS = {
  CREW_CORRECT_VOTE_WIN: 150,
  CREW_TEAM_WIN_BONUS: 50,
  CREW_LONE_DETECTIVE: 50,
  IMPOSTER_ESCAPE: 250,
  IMPOSTER_STEAL: 200,
  CHAOS_ALL_SURVIVE: 100,
  CHAOS_FALSELY_ACCUSED: 150,
  CHAOS_ALL_IMPOSTER_SURVIVE: 150,
};

function normalizeWord(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/^(the|a|an)\s+/i, '')
    .replace(/[^a-z0-9]/g, '')
    .trim();
}

function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

function fuzzyMatchWord(secretWord, guess) {
  const a = normalizeWord(secretWord);
  const b = normalizeWord(guess);
  if (!a || !b) return false;
  if (a === b) return true;
  if (a + 's' === b || b + 's' === a) return true;
  if (a + 'es' === b || b + 'es' === a) return true;
  const dist = levenshtein(a, b);
  if (a.length >= 10 && dist <= 2) return true;
  if (a.length >= 5 && dist <= 1) return true;
  return false;
}

class ImposterManager {
  constructor(io, gameManager) {
    this.io = io;
    this.gameManager = gameManager; // shared players Map & hostSocket
    this.state = IMPOSTER_STATES.IDLE;

    // Default settings matching the user's dark-purple UI
    this.settings = {
      wordsPerGame: 5,
      clueRoundsPerWord: 2,
      imposterMode: 'fixed', // 'fixed' | 'random' | 'chaos' | 'custom'
      imposterCount: 1,
      imposterMin: 1,
      imposterMax: 2,
      selectedCategories: [], // empty = all 22 non-family categories
      customTopic: '',
      customWords: [],
      showCategory: true,
      showHint: true,
      impostersKnowEachOther: true,
      imposterNeverGoesFirst: false,
      lastChanceGuess: true,
      discussionSeconds: 90,
      intermissionSeconds: DEFAULT_INTERMISSION_SECONDS,
      useAI: true,
    };

    // Match state
    this.currentRound = 0; // 0-indexed word number
    this.words = [];
    this.usedWords = new Set();
    this.scores = new Map();
    this.stats = new Map();
    this.lastImposterIds = new Set();

    // Per-word state
    this.roundWord = null;
    this.imposterIds = new Set();
    this.initialImposterCount = 0;
    this.turnOrder = [];
    this.currentSpeakerIndex = 0;
    this.clueCycle = 1;
    this.readyPlayers = new Set();

    // Between-clue-rounds intermission (zero-tell 1-text whisper)
    this.intermissionDone = new Set();
    this.intermissionWhisperSent = new Set();
    this.intermissionHadWhisper = false; // strictly max 1 whisper per imposter per intermission
    this.roundWhispers = []; // { fromId, fromName, fromEmoji, text, clueCycle }

    // Voting & guess state
    this.votes = new Map();
    this.accusedPlayerId = null;
    this.caughtImposterId = null;
    this.lastVoteOutcome = null;
    this.lastGuessData = null;
    this.lastVoteRevealPayload = null;
    this.lastRoundResultsPayload = null;
    this.lastGameOverPayload = null;
    this.roundPointDeltas = new Map();

    // Timers & async race guards
    this.timer = null;
    this.timerEndTime = null;
    this.timerRemaining = null;
    this.timerCallback = null;
    this.isPaused = false;
    this.sessionEpoch = 0;
    this.guessEpoch = 0;
    this.guessJudgingInFlight = false;
    this.disconnectTimers = new Map();
  }

  get players() {
    return this.gameManager.players;
  }

  get hostSocket() {
    return this.gameManager.hostSocket;
  }

  isActive() {
    return this.state !== IMPOSTER_STATES.IDLE;
  }

  // ───────────────────────────────────────────────────────────
  // Start Game
  // ───────────────────────────────────────────────────────────

  async startGame(rawSettings = {}) {
    if (this.state !== IMPOSTER_STATES.IDLE && this.state !== IMPOSTER_STATES.GAME_OVER) {
      return false;
    }

    // Clear stale disconnect grace timers & prune disconnected players before starting a new match (Play Again)
    for (const t of this.disconnectTimers.values()) {
      clearTimeout(t);
    }
    this.disconnectTimers.clear();
    for (const [id, p] of Array.from(this.players.entries())) {
      if (p && p.disconnected) {
        this.players.delete(id);
      }
    }

    const minPlayers = 3;
    if (this.players.size < minPlayers) {
      this._emitError(`Imposter needs at least ${minPlayers} players to start`);
      return false;
    }

    const wordsPerGame = Math.max(1, Math.min(12, parseInt(rawSettings.wordsPerGame || rawSettings.totalRounds || rawSettings.rounds || 5, 10) || 5));
    const clueRoundsPerWord = Math.max(1, Math.min(5, parseInt(rawSettings.clueRoundsPerWord || 2, 10) || 2));
    const imposterMode = ['fixed', 'random', 'chaos', 'custom'].includes(rawSettings.imposterMode)
      ? rawSettings.imposterMode
      : 'fixed';

    // Parse optional manual custom words (comma or newline separated)
    let customWords = [];
    if (Array.isArray(rawSettings.customWords)) {
      customWords = rawSettings.customWords.map((w) => String(w || '').trim()).filter(Boolean);
    } else if (typeof rawSettings.customWords === 'string' && rawSettings.customWords.trim()) {
      customWords = rawSettings.customWords.split(/[,\n]+/).map((w) => w.trim()).filter(Boolean);
    }

    const selectedCategories = Array.isArray(rawSettings.selectedCategories)
      ? rawSettings.selectedCategories.filter((id) => Boolean(IMPOSTER_WORD_PACKS[id]))
      : [];

    this.settings = {
      wordsPerGame,
      clueRoundsPerWord,
      imposterMode,
      imposterCount: Math.max(1, parseInt(rawSettings.imposterCount, 10) || 1),
      imposterMin: Math.max(0, parseInt(rawSettings.imposterMin, 10) || 1),
      imposterMax: Math.max(1, parseInt(rawSettings.imposterMax, 10) || 2),
      selectedCategories,
      customTopic: String(rawSettings.customTopic || '').trim(),
      customWords,
      showCategory: rawSettings.showCategory !== false,
      showHint: rawSettings.showHint !== false,
      impostersKnowEachOther: rawSettings.impostersKnowEachOther !== false,
      imposterNeverGoesFirst: Boolean(rawSettings.imposterNeverGoesFirst),
      lastChanceGuess: rawSettings.lastChanceGuess !== false,
      discussionSeconds: rawSettings.discussionSeconds != null ? parseInt(rawSettings.discussionSeconds, 10) : 90,
      intermissionSeconds: rawSettings.intermissionSeconds != null
        ? Math.max(5, parseInt(rawSettings.intermissionSeconds, 10) || DEFAULT_INTERMISSION_SECONDS)
        : DEFAULT_INTERMISSION_SECONDS,
      useAI: rawSettings.useAI !== false,
    };

    this.state = IMPOSTER_STATES.LOADING;
    const epoch = ++this.sessionEpoch;
    this.guessEpoch++;
    this.guessJudgingInFlight = false;
    this.currentRound = 0;
    this.lastImposterIds = new Set();
    this.scores = new Map();
    this.stats = new Map();
    this.isPaused = false;

    for (const [id] of this.players) {
      this.scores.set(id, 0);
      this.stats.set(id, {
        timesImposter: 0,
        imposterWins: 0,
        imposterSteals: 0,
        accurateVotes: 0,
        votesReceivedWhileInnocent: 0,
      });
    }

    const topicLabel = this._getTopicDisplayName();
    this.io.emit(IMPOSTER_EVENTS.LOADING, {
      message: this.settings.customTopic && geminiClient.hasApiKey()
        ? `Generating words for "${this.settings.customTopic}"...`
        : `Shuffling secret words for ${topicLabel}...`,
      topic: topicLabel,
    });

    try {
      const preparedWords = await this._prepareWords(this.settings.wordsPerGame);
      if (epoch !== this.sessionEpoch || this.state !== IMPOSTER_STATES.LOADING) {
        return false;
      }
      this.words = preparedWords;
      this.startRound();
      return true;
    } catch (err) {
      if (epoch !== this.sessionEpoch || this.state !== IMPOSTER_STATES.LOADING) {
        return false;
      }
      console.error('[Imposter] Failed to prepare words:', err.message);
      this.words = pickBuiltInWords(this.settings.selectedCategories, this.settings.wordsPerGame, this.usedWords);
      this.startRound();
      return true;
    }
  }

  async _prepareWords(count) {
    // 1. Manual custom words entered directly by host
    if (this.settings.customWords.length > 0) {
      const shuffled = this._shuffleArray(this.settings.customWords);
      const manualEntries = shuffled.slice(0, count).map((w) => ({
        word: w,
        category: this.settings.customTopic || 'Custom',
        categoryId: 'custom',
        categoryEmoji: '✨',
        hint: 'Custom',
      }));
      if (manualEntries.length >= count) return manualEntries;
      const extra = pickBuiltInWords(this.settings.selectedCategories, count - manualEntries.length, this.usedWords);
      return [...manualEntries, ...extra];
    }

    // 2. AI generation (OpenAI or Gemini) when custom topic is requested or AI is enabled with API key
    const wantsCustomTopic = this.settings.customTopic.length > 0;
    const canUseAI = geminiClient.hasApiKey() && (wantsCustomTopic || this.settings.useAI);

    if (canUseAI) {
      try {
        const topic = wantsCustomTopic ? this.settings.customTopic : this._getAITopicList();
        const difficulty = this._getGeminiDifficulty();
        const aiWords = await geminiClient.generateImposterWords(
          topic,
          count,
          Array.from(this.usedWords),
          difficulty
        );
        if (Array.isArray(aiWords) && aiWords.length >= count) {
          const emoji = wantsCustomTopic ? '✨' : '🕵️';
          const formatted = aiWords.slice(0, count).map((w) => ({
            word: String(w.word || '').trim(),
            category: String(w.category || topic).trim(),
            categoryId: wantsCustomTopic ? 'custom' : 'ai',
            categoryEmoji: emoji,
            hint: String(w.hint || '').trim(),
          })).filter((w) => w.word.length > 0);

          if (formatted.length >= count) {
            console.log(`[Imposter] Generated ${formatted.length} AI words for "${topic}"`);
            return formatted;
          }
        }
      } catch (err) {
        console.warn('[Imposter] AI word generation failed, falling back to built-in packs:', err.message);
      }
    }

    // 3. Built-in 22-standard / 4-family curated word library (100% offline-capable)
    return pickBuiltInWords(this.settings.selectedCategories, count, this.usedWords);
  }

  _getAITopicList() {
    if (this.settings.customTopic) return this.settings.customTopic;
    if (this.settings.selectedCategories.length === 0) return 'All Categories';
    return this.settings.selectedCategories
      .map((id) => (IMPOSTER_WORD_PACKS[id] ? IMPOSTER_WORD_PACKS[id].name : null))
      .filter(Boolean)
      .join(', ') || 'All Categories';
  }

  _getGeminiDifficulty() {
    const selected = this.settings.selectedCategories;
    if (selected.length > 0 && selected.every((id) => IMPOSTER_WORD_PACKS[id] && IMPOSTER_WORD_PACKS[id].group === 'family')) {
      return 'Family';
    }
    return 'Standard';
  }

  _getTopicDisplayName() {
    if (this.settings.customTopic) return this.settings.customTopic;
    if (this.settings.selectedCategories.length === 0) return 'All Categories';
    if (this.settings.selectedCategories.length === 1) {
      const c = IMPOSTER_CATEGORIES.find((cat) => cat.id === this.settings.selectedCategories[0]);
      return c ? c.name : 'Selected Category';
    }
    return `${this.settings.selectedCategories.length} Categories`;
  }

  // ───────────────────────────────────────────────────────────
  // Phase 1: Role Reveal
  // ───────────────────────────────────────────────────────────

  startRound() {
    if (this.currentRound >= this.settings.wordsPerGame) {
      this.endGame();
      return;
    }

    this._clearTimer();
    this.state = IMPOSTER_STATES.ROLE_REVEAL;
    this.readyPlayers = new Set();
    this.intermissionDone = new Set();
    this.intermissionWhisperSent = new Set();
    this.intermissionHadWhisper = false;
    this.roundWhispers = [];
    this.votes = new Map();
    this.accusedPlayerId = null;
    this.caughtImposterId = null;
    this.lastVoteOutcome = null;
    this.lastGuessData = null;
    this.lastVoteRevealPayload = null;
    this.lastRoundResultsPayload = null;
    this.lastGameOverPayload = null;
    this.roundPointDeltas = new Map();
    this.clueCycle = 1;
    this.clueRoundsThisWord = this.settings.clueRoundsPerWord;
    this.currentSpeakerIndex = 0;

    this.roundWord = this.words[this.currentRound] || pickBuiltInWords(this.settings.selectedCategories, 1, this.usedWords)[0];
    this._recordUsedWord(this.roundWord.word);

    const playerIds = Array.from(this.players.keys());
    const numImposters = this._computeImposterCount(playerIds.length);

    this.imposterIds = this._pickImposters(playerIds, numImposters);
    this.initialImposterCount = this.imposterIds.size;
    this.lastImposterIds = new Set(this.imposterIds);

    for (const impId of this.imposterIds) {
      const st = this.stats.get(impId);
      if (st) st.timesImposter++;
    }

    // Speaking order respecting "Imposter never goes first"
    this.turnOrder = this._buildTurnOrder(playerIds);

    const imposterList = Array.from(this.imposterIds).map((id) => {
      const p = this.players.get(id);
      return p ? { id: p.id, name: p.name, emoji: p.emoji } : null;
    }).filter(Boolean);

    const isMysteryCount = this.settings.imposterMode !== 'fixed';

    // Send private role payload to each player's phone
    for (const [playerId, player] of this.players) {
      const isImposter = this.imposterIds.has(playerId);
      const coImposters = (isImposter && this.settings.impostersKnowEachOther)
        ? imposterList.filter((imp) => imp.id !== playerId)
        : [];

      player.socket.emit(IMPOSTER_EVENTS.ROLE_REVEAL, {
        roundNumber: this.currentRound + 1,
        totalRounds: this.settings.wordsPerGame,
        clueRoundsPerWord: this.settings.clueRoundsPerWord,
        isImposter,
        word: isImposter ? null : this.roundWord.word,
        category: this.settings.showCategory ? this.roundWord.category : null,
        categoryEmoji: this.settings.showCategory ? (this.roundWord.categoryEmoji || '🕵️') : '🤫',
        hint: (isImposter && this.settings.showHint) ? this.roundWord.hint : null,
        showCategory: this.settings.showCategory,
        showHint: this.settings.showHint,
        impostersKnowEachOther: this.settings.impostersKnowEachOther,
        imposterCountDisplay: isMysteryCount ? '?' : this.imposterIds.size,
        coImposters,
      });
    }

    // Send public TV payload (never leak secret word; hide category if showCategory is false; hide count in mystery modes)
    if (this.hostSocket) {
      this.hostSocket.emit(IMPOSTER_EVENTS.ROLE_REVEAL, {
        roundNumber: this.currentRound + 1,
        totalRounds: this.settings.wordsPerGame,
        clueRoundsPerWord: this.settings.clueRoundsPerWord,
        category: this.settings.showCategory ? this.roundWord.category : null,
        categoryEmoji: this.settings.showCategory ? (this.roundWord.categoryEmoji || '🕵️') : '🤫',
        imposterMode: this.settings.imposterMode,
        imposterCountDisplay: isMysteryCount ? '?' : this.imposterIds.size,
        players: this._getPlayerSummaryList(),
        readyIds: [],
      });
    }

    console.log(
      `[Imposter] Word ${this.currentRound + 1}/${this.settings.wordsPerGame} (${this.settings.clueRoundsPerWord} clue rounds, ${playerIds.length} players) started`
    );
  }

  _computeImposterCount(playerCount) {
    const mode = this.settings.imposterMode;
    if (mode === 'chaos') {
      // Truly unpredictable: 0 to playerCount (inclusive)
      return Math.floor(Math.random() * (playerCount + 1));
    }
    if (mode === 'random') {
      const maxRand = Math.max(1, Math.floor((playerCount - 1) / 2));
      return 1 + Math.floor(Math.random() * maxRand);
    }
    if (mode === 'custom') {
      const minC = Math.max(0, Math.min(this.settings.imposterMin, playerCount));
      const maxC = Math.max(minC, Math.min(this.settings.imposterMax, playerCount));
      return minC + Math.floor(Math.random() * (maxC - minC + 1));
    }
    // Fixed
    return Math.max(1, Math.min(this.settings.imposterCount, Math.max(1, playerCount - 1)));
  }

  _buildTurnOrder(playerIds) {
    const order = this._shuffleArray(playerIds);
    if (this.settings.imposterNeverGoesFirst && order.length > 0 && this.imposterIds.has(order[0])) {
      const crewIdx = order.findIndex((id) => !this.imposterIds.has(id));
      if (crewIdx > 0) {
        [order[0], order[crewIdx]] = [order[crewIdx], order[0]];
      }
    }
    return order;
  }

  handlePlayerReady(playerId) {
    if (this.state !== IMPOSTER_STATES.ROLE_REVEAL) return;
    if (!this.players.has(playerId)) return;

    this.readyPlayers.add(playerId);
    const readyIds = Array.from(this.readyPlayers);

    this.io.emit(IMPOSTER_EVENTS.READY_UPDATE, {
      readyIds,
      readyCount: readyIds.length,
      totalPlayers: this.players.size,
    });

    if (readyIds.length >= this.players.size) {
      this._clearTimer();
      this._setTimer(1200, () => {
        this.startClues(false);
      });
    }
  }

  // ───────────────────────────────────────────────────────────
  // Phase 2: Spoken Clues (supports 1–3+ rounds on the SAME word)
  // ───────────────────────────────────────────────────────────

  startClues(isNextCycle = false) {
    if (!this.isActive() || !this.roundWord) return;
    if (isNextCycle && this.state !== IMPOSTER_STATES.INTERMISSION && this.state !== IMPOSTER_STATES.DISCUSSION) {
      return;
    }
    this._clearTimer();
    this.state = IMPOSTER_STATES.CLUES;
    if (isNextCycle) {
      this.clueCycle++;
      this.clueRoundsThisWord = Math.max(this.clueRoundsThisWord || this.settings.clueRoundsPerWord, this.clueCycle);
    }
    this.currentSpeakerIndex = 0;
    this.turnOrder = this.turnOrder.filter((id) => this.players.has(id));
    if (this.turnOrder.length === 0) {
      this.returnToLobby();
      return;
    }
    // Re-enforce imposterNeverGoesFirst if the original first speaker disconnected
    if (this.settings.imposterNeverGoesFirst && this.imposterIds.has(this.turnOrder[0])) {
      const crewIdx = this.turnOrder.findIndex((id) => !this.imposterIds.has(id));
      if (crewIdx > 0) {
        [this.turnOrder[0], this.turnOrder[crewIdx]] = [this.turnOrder[crewIdx], this.turnOrder[0]];
      }
    }
    this._emitClueTurn();
  }

  nextSpeaker() {
    if (this.state !== IMPOSTER_STATES.CLUES) return;
    this.currentSpeakerIndex++;
    if (this.currentSpeakerIndex >= this.turnOrder.length) {
      // If more clue rounds remain on this SAME word, enter synchronized Between-Rounds Intermission!
      if (this.clueCycle < this.settings.clueRoundsPerWord) {
        this.startIntermission();
      } else {
        this.startDiscussion();
      }
      return;
    }
    this._emitClueTurn();
  }

  _emitClueTurn() {
    const speakerId = this.turnOrder[this.currentSpeakerIndex];
    const speaker = this.players.get(speakerId);
    if (!speaker) {
      this.nextSpeaker();
      return;
    }

    const orderList = this.turnOrder.map((id, idx) => {
      const p = this.players.get(id);
      return p ? {
        id: p.id,
        name: p.name,
        emoji: p.emoji,
        status: idx < this.currentSpeakerIndex ? 'done' : idx === this.currentSpeakerIndex ? 'active' : 'upcoming',
      } : null;
    }).filter(Boolean);

    const payload = {
      roundNumber: this.currentRound + 1,
      totalRounds: this.settings.wordsPerGame,
      clueCycle: this.clueCycle,
      clueRoundsPerWord: this.clueRoundsThisWord || this.settings.clueRoundsPerWord,
      speakerIndex: this.currentSpeakerIndex,
      totalSpeakers: this.turnOrder.length,
      speaker: { id: speaker.id, name: speaker.name, emoji: speaker.emoji },
      turnOrder: orderList,
      category: this.settings.showCategory ? this.roundWord.category : null,
      categoryEmoji: this.settings.showCategory ? (this.roundWord.categoryEmoji || '🕵️') : '🤫',
    };

    this.io.emit(IMPOSTER_EVENTS.CLUE_TURN, payload);
  }

  // ───────────────────────────────────────────────────────────
  // Phase 2.5: Synchronized Zero-Tell Intermission
  // Every phone opens the same input box:
  // - Co-imposters can send strictly 1 private text to each other
  // - Crew (or solo imposter) gets an identical local suspicion note box
  // ───────────────────────────────────────────────────────────

  startIntermission() {
    this._clearTimer();
    this.state = IMPOSTER_STATES.INTERMISSION;
    this.intermissionDone = new Set();
    this.intermissionWhisperSent = new Set();
    this.intermissionHadWhisper = false;

    const duration = this.settings.intermissionSeconds;
    const imposterList = Array.from(this.imposterIds).map((id) => {
      const p = this.players.get(id);
      return p ? { id: p.id, name: p.name, emoji: p.emoji } : null;
    }).filter(Boolean);

    const canImpostersWhisper = this.settings.impostersKnowEachOther && this.imposterIds.size >= 2;

    // TV display (strictly neutral — never mentions whispers!)
    if (this.hostSocket) {
      this.hostSocket.emit(IMPOSTER_EVENTS.INTERMISSION_START, {
        roundNumber: this.currentRound + 1,
        totalRounds: this.settings.wordsPerGame,
        completedClueRound: this.clueCycle,
        nextClueRound: this.clueCycle + 1,
        clueRoundsPerWord: this.settings.clueRoundsPerWord,
        timerSeconds: duration,
        players: this._getPlayerSummaryList(),
        doneIds: [],
      });
    }

    // Send synchronized input payload to EVERY phone
    for (const [playerId, player] of this.players) {
      const isWhisperEligible = canImpostersWhisper && this.imposterIds.has(playerId);
      const coImposters = isWhisperEligible
        ? imposterList.filter((imp) => imp.id !== playerId)
        : [];

      player.socket.emit(IMPOSTER_EVENTS.INTERMISSION_START, {
        roundNumber: this.currentRound + 1,
        totalRounds: this.settings.wordsPerGame,
        completedClueRound: this.clueCycle,
        nextClueRound: this.clueCycle + 1,
        clueRoundsPerWord: this.settings.clueRoundsPerWord,
        timerSeconds: duration,
        mode: isWhisperEligible ? 'whisper' : 'note',
        coImposters,
        previousWhispers: isWhisperEligible ? this.roundWhispers : [],
      });
    }

    this._setTimer(duration * 1000, () => {
      this.endIntermission();
    });
  }

  handleIntermissionSubmit(playerId, data = {}) {
    if (this.state !== IMPOSTER_STATES.INTERMISSION) return;
    const player = this.players.get(playerId);
    if (!player) return;

    const canImpostersWhisper = this.settings.impostersKnowEachOther && this.imposterIds.size >= 2;
    const isWhisperEligible = canImpostersWhisper && this.imposterIds.has(playerId);
    const text = String(data.text || '').trim().slice(0, 140);

    // Server-enforced 1-text-per-imposter-per-intermission private delivery
    if (isWhisperEligible && text.length > 0 && !data.skip) {
      if (this.intermissionWhisperSent.has(playerId)) {
        // Strictly reject 2nd message in same intermission
        return;
      }
      this.intermissionWhisperSent.add(playerId);
      this.intermissionHadWhisper = true;

      const whisperMsg = {
        fromId: player.id,
        fromName: player.name,
        fromEmoji: player.emoji,
        text,
        clueCycle: this.clueCycle,
        timestamp: Date.now(),
      };
      this.roundWhispers.push(whisperMsg);

      // Deliver ONLY to imposter sockets (never Crew, never Host TV)
      for (const impId of this.imposterIds) {
        const impPlayer = this.players.get(impId);
        if (impPlayer) {
          impPlayer.socket.emit(IMPOSTER_EVENTS.INTERMISSION_WHISPER, whisperMsg);
        }
      }
    }

    // Mark player as done (identical public signal for Crew and Imposters!)
    this.intermissionDone.add(playerId);
    const doneIds = Array.from(this.intermissionDone);
    this.io.emit(IMPOSTER_EVENTS.INTERMISSION_UPDATE, {
      doneIds,
      doneCount: doneIds.length,
      totalPlayers: this.players.size,
    });

    // Give co-imposters a full 5s read beat when a whisper was sent (1.5s otherwise)
    if (doneIds.length >= this.players.size) {
      const readBeatMs = this.intermissionHadWhisper ? 5000 : 1500;
      this._clearTimer();
      this._setTimer(readBeatMs, () => {
        this.endIntermission();
      });
    }
  }

  endIntermission() {
    if (this.state !== IMPOSTER_STATES.INTERMISSION) return;
    this._clearTimer();
    this.startClues(true);
  }

  // ───────────────────────────────────────────────────────────
  // Phase 3: Discussion
  // ───────────────────────────────────────────────────────────

  startDiscussion() {
    if (!this.isActive() || !this.roundWord) return;
    if (
      this.state !== IMPOSTER_STATES.CLUES &&
      this.state !== IMPOSTER_STATES.INTERMISSION &&
      this.state !== IMPOSTER_STATES.ROLE_REVEAL
    ) {
      return;
    }
    this._clearTimer();
    this.state = IMPOSTER_STATES.DISCUSSION;

    const duration = this.settings.discussionSeconds;
    const payload = {
      roundNumber: this.currentRound + 1,
      totalRounds: this.settings.wordsPerGame,
      clueCycle: this.clueCycle,
      clueRoundsPerWord: this.clueRoundsThisWord || this.settings.clueRoundsPerWord,
      timerSeconds: duration,
      players: this._getPlayerSummaryList(),
      category: this.settings.showCategory ? this.roundWord.category : null,
      categoryEmoji: this.settings.showCategory ? (this.roundWord.categoryEmoji || '🕵️') : '🤫',
    };

    this.io.emit(IMPOSTER_EVENTS.DISCUSSION, payload);

    if (duration > 0) {
      this._setTimer(duration * 1000, () => {
        this.startVoting();
      });
    }
  }

  // ───────────────────────────────────────────────────────────
  // Phase 4: Voting
  // ───────────────────────────────────────────────────────────

  startVoting() {
    if (!this.isActive() || !this.roundWord) return;
    if (
      this.state !== IMPOSTER_STATES.DISCUSSION &&
      this.state !== IMPOSTER_STATES.CLUES &&
      this.state !== IMPOSTER_STATES.INTERMISSION &&
      this.state !== IMPOSTER_STATES.ROLE_REVEAL
    ) {
      return;
    }
    this._clearTimer();
    this.state = IMPOSTER_STATES.VOTING;
    this.votes = new Map();

    const playerList = this._getPlayerSummaryList();

    if (this.hostSocket) {
      this.hostSocket.emit(IMPOSTER_EVENTS.VOTING_START, {
        roundNumber: this.currentRound + 1,
        totalRounds: this.settings.wordsPerGame,
        timerSeconds: VOTING_SECONDS,
        players: playerList,
        votedIds: [],
      });
    }

    for (const [playerId, player] of this.players) {
      player.socket.emit(IMPOSTER_EVENTS.VOTING_START, {
        roundNumber: this.currentRound + 1,
        totalRounds: this.settings.wordsPerGame,
        timerSeconds: VOTING_SECONDS,
        candidates: playerList.filter((p) => p.id !== playerId),
      });
    }

    this._setTimer(VOTING_SECONDS * 1000, () => {
      this.resolveVotes();
    });
  }

  handlePlayerVote(voterId, targetId) {
    if (this.state !== IMPOSTER_STATES.VOTING) return;
    if (!this.players.has(voterId)) return;
    if (!this.players.has(targetId) || voterId === targetId) return;

    this.votes.set(voterId, targetId);

    const votedIds = Array.from(this.votes.keys());
    this.io.emit(IMPOSTER_EVENTS.VOTE_UPDATE, {
      votedIds,
      votedCount: votedIds.length,
      totalPlayers: this.players.size,
    });

    if (votedIds.length >= this.players.size) {
      this._clearTimer();
      this._setTimer(900, () => {
        this.resolveVotes();
      });
    }
  }

  resolveVotes() {
    if (this.state !== IMPOSTER_STATES.VOTING) return;
    this._clearTimer();
    this.state = IMPOSTER_STATES.VOTE_REVEAL;

    const tallyMap = new Map();
    for (const [id] of this.players) {
      tallyMap.set(id, []);
    }

    const voteBreakdown = [];
    for (const [voterId, targetId] of this.votes) {
      const voter = this.players.get(voterId);
      const target = this.players.get(targetId);
      if (!voter || !target) continue;
      tallyMap.get(targetId).push({ id: voter.id, name: voter.name, emoji: voter.emoji });
      voteBreakdown.push({
        voterId: voter.id,
        voterName: voter.name,
        voterEmoji: voter.emoji,
        targetId: target.id,
        targetName: target.name,
        targetEmoji: target.emoji,
        votedForImposter: this.imposterIds.has(target.id),
      });

      const voterStats = this.stats.get(voterId);
      if (voterStats && !this.imposterIds.has(voterId) && this.imposterIds.has(targetId)) {
        voterStats.accurateVotes++;
      }
      const targetStats = this.stats.get(targetId);
      if (targetStats && !this.imposterIds.has(targetId)) {
        targetStats.votesReceivedWhileInnocent++;
      }
    }

    const tallies = Array.from(tallyMap.entries())
      .map(([targetId, voters]) => {
        const p = this.players.get(targetId);
        return p ? {
          playerId: p.id,
          name: p.name,
          emoji: p.emoji,
          voteCount: voters.length,
          voters,
        } : null;
      })
      .filter(Boolean)
      .sort((a, b) => b.voteCount - a.voteCount);

    const topCount = tallies.length > 0 ? tallies[0].voteCount : 0;
    const topCandidates = tallies.filter((t) => t.voteCount === topCount && topCount > 0);
    const isTie = topCandidates.length !== 1;
    const accused = isTie ? null : topCandidates[0];
    const accusedIsImposter = accused ? this.imposterIds.has(accused.playerId) : false;

    const isZeroImposterChaos = this.initialImposterCount === 0;
    const isAllImposterChaos = this.imposterIds.size > 0 && this.imposterIds.size >= this.players.size;

    this.accusedPlayerId = accused ? accused.playerId : null;
    this.caughtImposterId = (accusedIsImposter && !isAllImposterChaos) ? accused.playerId : null;
    this.lastVoteOutcome = {
      isTie,
      accused,
      accusedIsImposter,
      isZeroImposterChaos,
      isAllImposterChaos,
      tallies,
      voteBreakdown,
    };

    const willTriggerGuess = Boolean(
      this.caughtImposterId && this.settings.lastChanceGuess && !isZeroImposterChaos && !isAllImposterChaos
    );

    const publicVoteBreakdown = voteBreakdown.map(({ votedForImposter, ...rest }) => rest);

    const voteRevealPayload = {
      isTie,
      accused: accused ? { id: accused.playerId, name: accused.name, emoji: accused.emoji, voteCount: accused.voteCount } : null,
      accusedIsImposter,
      isZeroImposterChaos,
      isAllImposterChaos,
      willTriggerGuess,
      tallies,
      voteBreakdown: publicVoteBreakdown,
      autoAdvanceMs: 4800,
    };
    this.lastVoteRevealPayload = voteRevealPayload;
    this.io.emit(IMPOSTER_EVENTS.VOTE_REVEAL, voteRevealPayload);

    this._setTimer(4800, () => {
      if (willTriggerGuess) {
        this.startImposterGuess();
      } else {
        this.finishRound(this._determineOutcomeWithoutGuess());
      }
    });
  }

  _determineOutcomeWithoutGuess() {
    if (this.initialImposterCount === 0) return 'chaosNoImposters';
    if (this.imposterIds.size > 0 && this.imposterIds.size >= this.players.size) return 'chaosAllImposters';
    if (this.lastVoteOutcome && this.lastVoteOutcome.accusedIsImposter) return 'crewWin';
    return 'imposterEscape';
  }

  // ───────────────────────────────────────────────────────────
  // Phase 5: Caught Imposter's Last-Chance Guess
  // ───────────────────────────────────────────────────────────

  startImposterGuess() {
    if (!this.caughtImposterId || !this.players.has(this.caughtImposterId)) {
      this.finishRound('crewWin');
      return;
    }

    this._clearTimer();
    this.state = IMPOSTER_STATES.IMPOSTER_GUESS;
    const imposter = this.players.get(this.caughtImposterId);

    if (this.hostSocket) {
      this.hostSocket.emit(IMPOSTER_EVENTS.IMPOSTER_GUESS_START, {
        imposter: { id: imposter.id, name: imposter.name, emoji: imposter.emoji },
        category: this.settings.showCategory ? this.roundWord.category : null,
        categoryEmoji: this.settings.showCategory ? (this.roundWord.categoryEmoji || '🕵️') : '🤫',
        timerSeconds: GUESS_SECONDS,
      });
    }

    for (const [playerId, player] of this.players) {
      player.socket.emit(IMPOSTER_EVENTS.IMPOSTER_GUESS_START, {
        isGuesser: playerId === this.caughtImposterId,
        imposter: { id: imposter.id, name: imposter.name, emoji: imposter.emoji },
        category: this.settings.showCategory ? this.roundWord.category : null,
        timerSeconds: GUESS_SECONDS,
      });
    }

    this._setTimer(GUESS_SECONDS * 1000, () => {
      this.lastGuessData = {
        playerId: this.caughtImposterId,
        guess: '',
        correct: false,
        timedOut: true,
        explanation: 'Ran out of time!',
      };
      this.finishRound('crewWin');
    });
  }

  async handleImposterGuess(playerId, rawGuess) {
    if (this.state !== IMPOSTER_STATES.IMPOSTER_GUESS) return;
    if (playerId !== this.caughtImposterId) return;
    if (this.guessJudgingInFlight) return;

    this.guessJudgingInFlight = true;
    const epoch = this.sessionEpoch;
    const gEpoch = ++this.guessEpoch;
    this._clearTimer();

    try {
      const guess = String(rawGuess || '').trim();
      let correct = fuzzyMatchWord(this.roundWord.word, guess);
      let explanation = correct ? 'Spot on!' : 'Not the secret word.';

      if (!correct && guess.length > 0 && geminiClient.hasApiKey()) {
        let judgeTimeout = null;
        try {
          const verdict = await Promise.race([
            geminiClient.judgeImposterGuess(this.roundWord.word, guess, this._getGeminiDifficulty()),
            new Promise((_, reject) => {
              judgeTimeout = setTimeout(() => reject(new Error('Judge timeout')), 4500);
            }),
          ]);
          if (verdict && typeof verdict.correct === 'boolean') {
            correct = verdict.correct;
            explanation = verdict.explanation || explanation;
          }
        } catch (err) {
          console.warn('[Imposter] Gemini guess judge skipped:', err.message);
        } finally {
          if (judgeTimeout) clearTimeout(judgeTimeout);
        }
      }

      if (epoch !== this.sessionEpoch || gEpoch !== this.guessEpoch || this.state !== IMPOSTER_STATES.IMPOSTER_GUESS) {
        return;
      }

      this.lastGuessData = {
        playerId,
        guess,
        correct,
        timedOut: false,
        explanation,
      };

      this.finishRound(correct ? 'imposterSteal' : 'crewWin');
    } finally {
      if (epoch === this.sessionEpoch && gEpoch === this.guessEpoch) {
        this.guessJudgingInFlight = false;
      }
    }
  }

  // ───────────────────────────────────────────────────────────
  // Phase 6: Round Results & Scoring
  // ───────────────────────────────────────────────────────────

  finishRound(outcome) {
    this._clearTimer();
    this.state = IMPOSTER_STATES.ROUND_RESULTS;

    this._applyRoundScoring(outcome);
    const payload = this._buildRoundResultsPayload(outcome);
    this.lastRoundResultsPayload = payload;
    this.io.emit(IMPOSTER_EVENTS.ROUND_RESULTS, payload);

    this.currentRound++;
  }

  overrideGuessVerdict(correct) {
    if (this.state !== IMPOSTER_STATES.ROUND_RESULTS) return;
    if (!this.lastGuessData) return;

    const newCorrect = Boolean(correct);
    if (this.lastGuessData.correct === newCorrect) return;

    // Revert previously applied round deltas & imposter steal stats
    for (const [playerId, delta] of this.roundPointDeltas) {
      this.scores.set(playerId, Math.max(0, (this.scores.get(playerId) || 0) - delta));
    }
    const oldWasSteal = this.lastGuessData.correct;
    for (const impId of this.imposterIds) {
      const st = this.stats.get(impId);
      if (st && oldWasSteal) {
        st.imposterWins = Math.max(0, st.imposterWins - 1);
        st.imposterSteals = Math.max(0, st.imposterSteals - 1);
      }
    }

    this.lastGuessData.correct = newCorrect;
    this.lastGuessData.explanation = newCorrect ? 'Host accepted guess' : 'Host rejected guess';
    const newOutcome = newCorrect ? 'imposterSteal' : 'crewWin';

    this._applyRoundScoring(newOutcome);
    const payload = this._buildRoundResultsPayload(newOutcome, true);
    payload.override = true;
    this.lastRoundResultsPayload = payload;
    this.io.emit(IMPOSTER_EVENTS.ROUND_RESULTS, payload);
  }

  _applyRoundScoring(outcome) {
    this.roundPointDeltas = new Map();

    for (const [playerId] of this.players) {
      const isImposter = this.imposterIds.has(playerId);
      const votedTarget = this.votes.get(playerId);
      const votedForImposter = Boolean(votedTarget && this.imposterIds.has(votedTarget));
      let pts = 0;

      if (outcome === 'chaosNoImposters') {
        if (this.lastVoteOutcome && this.lastVoteOutcome.isTie) {
          pts = POINTS.CHAOS_ALL_SURVIVE;
        } else if (this.accusedPlayerId === playerId) {
          pts = POINTS.CHAOS_FALSELY_ACCUSED;
        } else if (votedTarget && votedTarget !== this.accusedPlayerId) {
          pts = POINTS.CREW_TEAM_WIN_BONUS;
        }
      } else if (outcome === 'chaosAllImposters') {
        if (this.accusedPlayerId !== playerId) {
          pts = POINTS.CHAOS_ALL_IMPOSTER_SURVIVE;
        }
      } else if (outcome === 'crewWin') {
        if (!isImposter) {
          pts = votedForImposter ? POINTS.CREW_CORRECT_VOTE_WIN : POINTS.CREW_TEAM_WIN_BONUS;
        }
      } else if (outcome === 'imposterSteal') {
        if (isImposter) {
          pts = POINTS.IMPOSTER_STEAL;
          const st = this.stats.get(playerId);
          if (st) {
            st.imposterWins++;
            st.imposterSteals++;
          }
        } else if (votedForImposter) {
          pts = POINTS.CREW_LONE_DETECTIVE;
        }
      } else {
        // imposterEscape
        if (isImposter) {
          pts = POINTS.IMPOSTER_ESCAPE;
          const st = this.stats.get(playerId);
          if (st) st.imposterWins++;
        } else if (votedForImposter) {
          pts = POINTS.CREW_LONE_DETECTIVE;
        }
      }

      this.roundPointDeltas.set(playerId, pts);
      this.scores.set(playerId, (this.scores.get(playerId) || 0) + pts);
    }
  }

  _buildRoundResultsPayload(outcome, alreadyIncremented = false) {
    const completedNumber = alreadyIncremented ? this.currentRound : this.currentRound + 1;
    const imposters = Array.from(this.imposterIds).map((id) => {
      const p = this.players.get(id);
      return p ? { id: p.id, name: p.name, emoji: p.emoji } : null;
    }).filter(Boolean);

    const scoreboard = this._getScoreboard().map((entry) => ({
      ...entry,
      roundPoints: this.roundPointDeltas.get(entry.id) || 0,
      wasImposter: this.imposterIds.has(entry.id),
    }));

    return {
      roundNumber: completedNumber,
      totalRounds: this.settings.wordsPerGame,
      isLastRound: completedNumber >= this.settings.wordsPerGame,
      outcome, // 'crewWin' | 'imposterSteal' | 'imposterEscape' | 'chaosNoImposters' | 'chaosAllImposters'
      secretWord: this.roundWord ? this.roundWord.word : '',
      category: this.roundWord ? this.roundWord.category : '',
      categoryEmoji: this.roundWord ? (this.roundWord.categoryEmoji || '🕵️') : '🕵️',
      imposters,
      voteOutcome: this.lastVoteOutcome,
      guessData: this.lastGuessData,
      scoreboard,
    };
  }

  // ───────────────────────────────────────────────────────────
  // Phase 7: Game Over & Awards
  // ───────────────────────────────────────────────────────────

  endGame() {
    this._clearTimer();
    this.state = IMPOSTER_STATES.GAME_OVER;

    const finalScores = this._getScoreboard();
    const winner = finalScores.length > 0 ? finalScores[0] : null;
    const awards = this._generateAwards();

    const payload = {
      winner,
      finalScores,
      awards,
      totalRounds: this.settings.wordsPerGame,
    };
    this.lastGameOverPayload = payload;
    this.io.emit(IMPOSTER_EVENTS.GAME_OVER, payload);
  }

  _generateAwards() {
    const awards = [];
    const entries = Array.from(this.players.values()).map((p) => ({
      player: p,
      stats: this.stats.get(p.id) || {},
    }));

    const topDeceiver = entries
      .filter((e) => (e.stats.imposterWins || 0) > 0)
      .sort((a, b) => b.stats.imposterWins - a.stats.imposterWins)[0];
    if (topDeceiver) {
      awards.push({
        icon: '🕵️',
        name: 'Master of Deception',
        winner: `${topDeceiver.player.emoji} ${topDeceiver.player.name}`,
        stat: `${topDeceiver.stats.imposterWins} Imposter win${topDeceiver.stats.imposterWins !== 1 ? 's' : ''}`,
      });
    }

    const topDetective = entries
      .filter((e) => (e.stats.accurateVotes || 0) > 0)
      .sort((a, b) => b.stats.accurateVotes - a.stats.accurateVotes)[0];
    if (topDetective) {
      awards.push({
        icon: '🔎',
        name: 'Sherlock',
        winner: `${topDetective.player.emoji} ${topDetective.player.name}`,
        stat: `${topDetective.stats.accurateVotes} Imposter${topDetective.stats.accurateVotes !== 1 ? 's' : ''} spotted`,
      });
    }

    const topStealer = entries
      .filter((e) => (e.stats.imposterSteals || 0) > 0)
      .sort((a, b) => b.stats.imposterSteals - a.stats.imposterSteals)[0];
    if (topStealer) {
      awards.push({
        icon: '🎯',
        name: 'Mind Reader',
        winner: `${topStealer.player.emoji} ${topStealer.player.name}`,
        stat: `Stole ${topStealer.stats.imposterSteals} round${topStealer.stats.imposterSteals !== 1 ? 's' : ''} with a final guess`,
      });
    }

    const mostSus = entries
      .filter((e) => (e.stats.votesReceivedWhileInnocent || 0) > 0)
      .sort((a, b) => b.stats.votesReceivedWhileInnocent - a.stats.votesReceivedWhileInnocent)[0];
    if (mostSus) {
      awards.push({
        icon: '😅',
        name: 'Most Suspicious',
        winner: `${mostSus.player.emoji} ${mostSus.player.name}`,
        stat: `${mostSus.stats.votesReceivedWhileInnocent} vote${mostSus.stats.votesReceivedWhileInnocent !== 1 ? 's' : ''} while innocent`,
      });
    }

    return awards;
  }

  // ───────────────────────────────────────────────────────────
  // Host Controls: Advance / Pause / Resume / Reset
  // ───────────────────────────────────────────────────────────

  advance(fromState) {
    if (fromState && fromState !== this.state) return;
    switch (this.state) {
      case IMPOSTER_STATES.ROLE_REVEAL:
        this.startClues(false);
        break;
      case IMPOSTER_STATES.CLUES:
        this.nextSpeaker();
        break;
      case IMPOSTER_STATES.INTERMISSION:
        this.endIntermission();
        break;
      case IMPOSTER_STATES.DISCUSSION:
        this.startVoting();
        break;
      case IMPOSTER_STATES.VOTING:
        this.resolveVotes();
        break;
      case IMPOSTER_STATES.VOTE_REVEAL:
        this._clearTimer();
        if (this.caughtImposterId && this.settings.lastChanceGuess && this.imposterIds.size > 0 && this.imposterIds.size < this.players.size) {
          this.startImposterGuess();
        } else {
          this.finishRound(this._determineOutcomeWithoutGuess());
        }
        break;
      case IMPOSTER_STATES.IMPOSTER_GUESS:
        this.guessEpoch++;
        this.guessJudgingInFlight = false;
        this._clearTimer();
        this.lastGuessData = {
          playerId: this.caughtImposterId,
          guess: '',
          correct: false,
          timedOut: true,
          explanation: 'Skipped by host.',
        };
        this.finishRound('crewWin');
        break;
      case IMPOSTER_STATES.ROUND_RESULTS:
        if (this.currentRound >= this.settings.wordsPerGame) {
          this.endGame();
        } else {
          this.startRound();
        }
        break;
      case IMPOSTER_STATES.GAME_OVER:
        this.returnToLobby();
        break;
      default:
        break;
    }
  }

  handlePause() {
    if (this.isPaused || !this.isActive()) return;
    this.isPaused = true;
    if (this.timer) {
      this.timerRemaining = this.timerEndTime ? Math.max(0, this.timerEndTime - Date.now()) : null;
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.io.emit(EVENTS.GAME_PAUSED, {});
  }

  handleResume() {
    if (!this.isPaused) return;
    this.isPaused = false;
    let remainingSeconds = null;
    if (this.timerRemaining != null && this.timerRemaining > 0 && this.timerCallback) {
      const cb = this.timerCallback;
      const ms = this.timerRemaining;
      remainingSeconds = Math.max(1, Math.ceil(ms / 1000));
      this.timerRemaining = null;
      this._setTimer(ms, cb);
    }
    this.io.emit(EVENTS.GAME_RESUMED, remainingSeconds != null ? { remainingSeconds } : {});
  }

  returnToLobby() {
    this.sessionEpoch++;
    this.guessEpoch++;
    this.guessJudgingInFlight = false;
    this._clearTimer();
    for (const t of this.disconnectTimers.values()) {
      clearTimeout(t);
    }
    this.disconnectTimers.clear();
    // Prune any soft-disconnected players when returning to lobby
    for (const [id, p] of this.players) {
      if (p.disconnected) {
        this.players.delete(id);
      }
    }
    this.state = IMPOSTER_STATES.IDLE;
    this.isPaused = false;
    this.currentRound = 0;
    this.words = [];
    this.roundWord = null;
    this.imposterIds = new Set();
    this.initialImposterCount = 0;
    this.turnOrder = [];
    this.readyPlayers = new Set();
    this.intermissionDone = new Set();
    this.intermissionWhisperSent = new Set();
    this.intermissionHadWhisper = false;
    this.roundWhispers = [];
    this.votes = new Map();
    this.accusedPlayerId = null;
    this.caughtImposterId = null;
    this.lastVoteOutcome = null;
    this.lastGuessData = null;
    this.lastVoteRevealPayload = null;
    this.lastRoundResultsPayload = null;
    this.lastGameOverPayload = null;
    this.roundPointDeltas = new Map();
  }

  handlePlayerDisconnect(playerId, options = {}) {
    if (!this.isActive()) return;

    if (this.disconnectTimers.has(playerId)) {
      clearTimeout(this.disconnectTimers.get(playerId));
      this.disconnectTimers.delete(playerId);
    }

    const graceMs = options && options.graceMs > 0 ? options.graceMs : 0;
    if (graceMs > 0 && this.players.has(playerId)) {
      const epoch = this.sessionEpoch;
      const timer = setTimeout(() => {
        this.disconnectTimers.delete(playerId);
        if (epoch !== this.sessionEpoch || !this.isActive()) return;
        const p = this.players.get(playerId);
        if (!p || !p.disconnected) return;
        this.players.delete(playerId);
        this._finalizePlayerDisconnect(playerId);
      }, graceMs);
      this.disconnectTimers.set(playerId, timer);
      return;
    }

    this._finalizePlayerDisconnect(playerId);
  }

  _finalizePlayerDisconnect(playerId) {
    if (!this.isActive()) return;

    const wasImposter = this.imposterIds.has(playerId);
    const removedTurnIdx = this.turnOrder.indexOf(playerId);

    this.readyPlayers.delete(playerId);
    this.intermissionDone.delete(playerId);
    this.intermissionWhisperSent.delete(playerId);
    this.votes.delete(playerId);
    this.imposterIds.delete(playerId);
    this.turnOrder = this.turnOrder.filter((id) => id !== playerId);

    if (removedTurnIdx >= 0 && removedTurnIdx < this.currentSpeakerIndex) {
      this.currentSpeakerIndex = Math.max(0, this.currentSpeakerIndex - 1);
    }

    // Clear any votes cast FOR the disconnected player so affected voters can re-vote
    const affectedVoters = [];
    for (const [voterId, targetId] of this.votes) {
      if (targetId === playerId) {
        this.votes.delete(voterId);
        affectedVoters.push(voterId);
      }
    }

    if (this.players.size < 2) {
      console.log('[Imposter] Too few players remaining — returning to lobby');
      this.returnToLobby();
      this.io.emit(EVENTS.RETURN_TO_LOBBY, {
        players: this._getPlayerSummaryList(),
      });
      return;
    }

    // If the sole remaining Imposter disconnected during an active non-zero-imposter round, Crew wins immediately
    const activePlayStates = [
      IMPOSTER_STATES.ROLE_REVEAL,
      IMPOSTER_STATES.CLUES,
      IMPOSTER_STATES.INTERMISSION,
      IMPOSTER_STATES.DISCUSSION,
      IMPOSTER_STATES.VOTING,
      IMPOSTER_STATES.VOTE_REVEAL,
      IMPOSTER_STATES.IMPOSTER_GUESS,
    ];
    if (wasImposter && this.initialImposterCount > 0 && this.imposterIds.size === 0 && activePlayStates.includes(this.state)) {
      this.finishRound('crewWin');
      return;
    }

    if (this.state === IMPOSTER_STATES.ROLE_REVEAL && this.readyPlayers.size >= this.players.size) {
      this.startClues(false);
    } else if (this.state === IMPOSTER_STATES.CLUES) {
      if (this.currentSpeakerIndex >= this.turnOrder.length) {
        if (this.clueCycle < this.settings.clueRoundsPerWord) {
          this.startIntermission();
        } else {
          this.startDiscussion();
        }
      } else {
        this._emitClueTurn();
      }
    } else if (this.state === IMPOSTER_STATES.INTERMISSION && this.intermissionDone.size >= this.players.size) {
      this.endIntermission();
    } else if (this.state === IMPOSTER_STATES.VOTING) {
      if (affectedVoters.length > 0) {
        const remainingPlayers = this._getPlayerSummaryList();
        const remainingSec = this.timerEndTime
          ? Math.max(5, Math.ceil((this.timerEndTime - Date.now()) / 1000))
          : VOTING_SECONDS;
        for (const voterId of affectedVoters) {
          const voter = this.players.get(voterId);
          if (voter) {
            voter.socket.emit(IMPOSTER_EVENTS.VOTING_START, {
              roundNumber: this.currentRound + 1,
              totalRounds: this.settings.wordsPerGame,
              timerSeconds: remainingSec,
              candidates: remainingPlayers.filter((p) => p.id !== voterId),
            });
          }
        }
        const votedIds = Array.from(this.votes.keys());
        this.io.emit(IMPOSTER_EVENTS.VOTE_UPDATE, {
          votedIds,
          votedCount: votedIds.length,
          totalPlayers: this.players.size,
        });
      }
      if (this.votes.size >= this.players.size) {
        this.resolveVotes();
      }
    } else if (this.state === IMPOSTER_STATES.IMPOSTER_GUESS && playerId === this.caughtImposterId) {
      this.finishRound('crewWin');
    }
  }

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

  reconnectPlayer(socket, name, reconnectId, reconnectToken = null) {
    if (!this.isActive()) return false;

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
      const lower = typeof name === 'string' ? name.toLowerCase() : '';
      if (reconnectId && this.players.has(reconnectId)) {
        const candidate = this.players.get(reconnectId);
        if (candidate && candidate.disconnected && candidate.name.toLowerCase() === lower) {
          existingEntry = [reconnectId, candidate];
        }
      }
      if (!existingEntry && lower) {
        for (const [oldId, candidate] of this.players) {
          if (candidate.disconnected && candidate.name.toLowerCase() === lower) {
            existingEntry = [oldId, candidate];
            break;
          }
        }
      }
    }

    if (!existingEntry) return false;

    const [oldId, player] = existingEntry;
    if (this.disconnectTimers.has(oldId)) {
      clearTimeout(this.disconnectTimers.get(oldId));
      this.disconnectTimers.delete(oldId);
    }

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
      score: this.scores.get(socket.id) || 0,
      wedges: player.wedges || {},
      reconnected: true,
    });
    socket.emit(EVENTS.LOBBY_GAME_SELECTED, { gameType: 'imposter' });

    this.syncPlayerState(socket.id);
    this.syncHostState();
    console.log(`[Imposter] Player reconnected: ${player.name} (${oldId} -> ${socket.id})`);
    return true;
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
    const remapSet = (s) => {
      if (s && s.has(oldId)) {
        s.delete(oldId);
        s.add(newId);
      }
    };

    remapMap(this.scores);
    remapMap(this.stats);
    remapMap(this.roundPointDeltas);
    remapSet(this.imposterIds);
    remapSet(this.lastImposterIds);
    remapSet(this.readyPlayers);
    remapSet(this.intermissionDone);
    remapSet(this.intermissionWhisperSent);

    this.turnOrder = this.turnOrder.map((id) => (id === oldId ? newId : id));

    // Rebind both voter keys and target values in votes
    const nextVotes = new Map();
    for (const [voterId, targetId] of this.votes) {
      nextVotes.set(voterId === oldId ? newId : voterId, targetId === oldId ? newId : targetId);
    }
    this.votes = nextVotes;

    if (this.accusedPlayerId === oldId) this.accusedPlayerId = newId;
    if (this.caughtImposterId === oldId) this.caughtImposterId = newId;
    if (this.lastGuessData && this.lastGuessData.playerId === oldId) {
      this.lastGuessData.playerId = newId;
    }
    this.roundWhispers.forEach((w) => {
      if (w.fromId === oldId) w.fromId = newId;
    });
    if (this.lastRoundResultsPayload && Array.isArray(this.lastRoundResultsPayload.scoreboard)) {
      this.lastRoundResultsPayload.scoreboard.forEach((s) => {
        if (s.id === oldId) s.id = newId;
      });
    }
    if (this.lastGameOverPayload && Array.isArray(this.lastGameOverPayload.finalScores)) {
      this.lastGameOverPayload.finalScores.forEach((s) => {
        if (s.id === oldId) s.id = newId;
      });
    }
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

  _buildPrivateRolePayload(playerId) {
    const isImposter = this.imposterIds.has(playerId);
    const imposterList = Array.from(this.imposterIds).map((id) => {
      const p = this.players.get(id);
      return p ? { id: p.id, name: p.name, emoji: p.emoji } : null;
    }).filter(Boolean);
    const coImposters = (isImposter && this.settings.impostersKnowEachOther)
      ? imposterList.filter((imp) => imp.id !== playerId)
      : [];
    const isMysteryCount = this.settings.imposterMode !== 'fixed';

    return {
      roundNumber: this.currentRound + 1,
      totalRounds: this.settings.wordsPerGame,
      clueRoundsPerWord: this.clueRoundsThisWord || this.settings.clueRoundsPerWord,
      isImposter,
      word: isImposter ? null : (this.roundWord ? this.roundWord.word : null),
      category: (this.settings.showCategory && this.roundWord) ? this.roundWord.category : null,
      categoryEmoji: (this.settings.showCategory && this.roundWord) ? (this.roundWord.categoryEmoji || '🕵️') : '🤫',
      hint: (isImposter && this.settings.showHint && this.roundWord) ? this.roundWord.hint : null,
      showCategory: this.settings.showCategory,
      showHint: this.settings.showHint,
      impostersKnowEachOther: this.settings.impostersKnowEachOther,
      imposterCountDisplay: isMysteryCount ? '?' : this.imposterIds.size,
      coImposters,
      alreadyReady: this.readyPlayers.has(playerId),
      whispers: (isImposter && this.settings.impostersKnowEachOther) ? this.roundWhispers : [],
    };
  }

  syncPlayerState(playerId) {
    const player = this.players.get(playerId);
    if (!player || !player.socket || !this.isActive()) return;
    const sock = player.socket;

    if (this.state === IMPOSTER_STATES.LOADING) {
      sock.emit(IMPOSTER_EVENTS.LOADING, { message: 'Shuffling secret words…' });
      return;
    }

    // Restore private role card data so Peek drawer works after reconnect
    if (this.roundWord && this.state !== IMPOSTER_STATES.GAME_OVER) {
      sock.emit(IMPOSTER_EVENTS.ROLE_REVEAL, this._buildPrivateRolePayload(playerId));
    }

    if (this.state === IMPOSTER_STATES.ROLE_REVEAL) {
      return;
    }

    if (this.state === IMPOSTER_STATES.CLUES) {
      const speakerId = this.turnOrder[this.currentSpeakerIndex];
      const speaker = this.players.get(speakerId);
      if (speaker) {
        sock.emit(IMPOSTER_EVENTS.CLUE_TURN, {
          roundNumber: this.currentRound + 1,
          totalRounds: this.settings.wordsPerGame,
          clueCycle: this.clueCycle,
          clueRoundsPerWord: this.clueRoundsThisWord || this.settings.clueRoundsPerWord,
          speakerIndex: this.currentSpeakerIndex,
          totalSpeakers: this.turnOrder.length,
          speaker: { id: speaker.id, name: speaker.name, emoji: speaker.emoji },
          category: this.settings.showCategory && this.roundWord ? this.roundWord.category : null,
          categoryEmoji: this.settings.showCategory && this.roundWord ? (this.roundWord.categoryEmoji || '🕵️') : '🤫',
        });
      }
    } else if (this.state === IMPOSTER_STATES.INTERMISSION) {
      const canImpostersWhisper = this.settings.impostersKnowEachOther && this.imposterIds.size >= 2;
      const isWhisperEligible = canImpostersWhisper && this.imposterIds.has(playerId);
      const coImposters = isWhisperEligible
        ? Array.from(this.imposterIds)
            .filter((id) => id !== playerId)
            .map((id) => this.players.get(id))
            .filter(Boolean)
            .map((p) => ({ id: p.id, name: p.name, emoji: p.emoji }))
        : [];
      sock.emit(IMPOSTER_EVENTS.INTERMISSION_START, {
        roundNumber: this.currentRound + 1,
        totalRounds: this.settings.wordsPerGame,
        completedClueRound: this.clueCycle,
        nextClueRound: this.clueCycle + 1,
        clueRoundsPerWord: this.clueRoundsThisWord || this.settings.clueRoundsPerWord,
        timerSeconds: this._getRemainingTimerSeconds(this.settings.intermissionSeconds),
        mode: isWhisperEligible ? 'whisper' : 'note',
        coImposters,
        previousWhispers: isWhisperEligible ? this.roundWhispers : [],
        alreadySubmitted: this.intermissionDone.has(playerId),
      });
    } else if (this.state === IMPOSTER_STATES.DISCUSSION) {
      sock.emit(IMPOSTER_EVENTS.DISCUSSION, {
        roundNumber: this.currentRound + 1,
        totalRounds: this.settings.wordsPerGame,
        clueCycle: this.clueCycle,
        clueRoundsPerWord: this.clueRoundsThisWord || this.settings.clueRoundsPerWord,
        timerSeconds: this.settings.discussionSeconds > 0 ? this._getRemainingTimerSeconds(this.settings.discussionSeconds) : 0,
        players: this._getPlayerSummaryList(),
        category: this.settings.showCategory && this.roundWord ? this.roundWord.category : null,
        categoryEmoji: this.settings.showCategory && this.roundWord ? (this.roundWord.categoryEmoji || '🕵️') : '🤫',
      });
    } else if (this.state === IMPOSTER_STATES.VOTING) {
      const votedTargetId = this.votes.get(playerId);
      const targetPlayer = votedTargetId ? this.players.get(votedTargetId) : null;
      sock.emit(IMPOSTER_EVENTS.VOTING_START, {
        roundNumber: this.currentRound + 1,
        totalRounds: this.settings.wordsPerGame,
        timerSeconds: this._getRemainingTimerSeconds(VOTING_SECONDS),
        candidates: this._getPlayerSummaryList().filter((p) => p.id !== playerId),
        votedTarget: targetPlayer ? { id: targetPlayer.id, name: targetPlayer.name, emoji: targetPlayer.emoji } : null,
      });
    } else if (this.state === IMPOSTER_STATES.VOTE_REVEAL && this.lastVoteRevealPayload) {
      sock.emit(IMPOSTER_EVENTS.VOTE_REVEAL, this.lastVoteRevealPayload);
    } else if (this.state === IMPOSTER_STATES.IMPOSTER_GUESS) {
      const imposter = this.players.get(this.caughtImposterId);
      if (imposter) {
        sock.emit(IMPOSTER_EVENTS.IMPOSTER_GUESS_START, {
          isGuesser: playerId === this.caughtImposterId,
          imposter: { id: imposter.id, name: imposter.name, emoji: imposter.emoji },
          category: this.settings.showCategory && this.roundWord ? this.roundWord.category : null,
          timerSeconds: this._getRemainingTimerSeconds(GUESS_SECONDS),
        });
      }
    } else if (this.state === IMPOSTER_STATES.ROUND_RESULTS && this.lastRoundResultsPayload) {
      sock.emit(IMPOSTER_EVENTS.ROUND_RESULTS, this.lastRoundResultsPayload);
    } else if (this.state === IMPOSTER_STATES.GAME_OVER && this.lastGameOverPayload) {
      sock.emit(IMPOSTER_EVENTS.GAME_OVER, this.lastGameOverPayload);
    }

    if (this.isPaused) {
      sock.emit(EVENTS.GAME_PAUSED, {});
    }
  }

  syncHostState(targetSocket = this.hostSocket) {
    if (!targetSocket || !this.isActive()) return;

    if (this.state === IMPOSTER_STATES.LOADING) {
      targetSocket.emit(IMPOSTER_EVENTS.LOADING, { message: 'Shuffling secret words…' });
    } else if (this.state === IMPOSTER_STATES.ROLE_REVEAL && this.roundWord) {
      const isMysteryCount = this.settings.imposterMode !== 'fixed';
      targetSocket.emit(IMPOSTER_EVENTS.ROLE_REVEAL, {
        roundNumber: this.currentRound + 1,
        totalRounds: this.settings.wordsPerGame,
        clueRoundsPerWord: this.clueRoundsThisWord || this.settings.clueRoundsPerWord,
        category: this.settings.showCategory ? this.roundWord.category : null,
        categoryEmoji: this.settings.showCategory ? (this.roundWord.categoryEmoji || '🕵️') : '🤫',
        imposterMode: this.settings.imposterMode,
        imposterCountDisplay: isMysteryCount ? '?' : this.imposterIds.size,
        players: this._getPlayerSummaryList(),
        readyIds: Array.from(this.readyPlayers),
      });
    } else if (this.state === IMPOSTER_STATES.CLUES && this.roundWord) {
      const speakerId = this.turnOrder[this.currentSpeakerIndex];
      const speaker = this.players.get(speakerId);
      if (speaker) {
        const orderList = this.turnOrder.map((id, idx) => {
          const p = this.players.get(id);
          return p ? {
            id: p.id,
            name: p.name,
            emoji: p.emoji,
            status: idx < this.currentSpeakerIndex ? 'done' : idx === this.currentSpeakerIndex ? 'active' : 'upcoming',
          } : null;
        }).filter(Boolean);
        targetSocket.emit(IMPOSTER_EVENTS.CLUE_TURN, {
          roundNumber: this.currentRound + 1,
          totalRounds: this.settings.wordsPerGame,
          clueCycle: this.clueCycle,
          clueRoundsPerWord: this.clueRoundsThisWord || this.settings.clueRoundsPerWord,
          speakerIndex: this.currentSpeakerIndex,
          totalSpeakers: this.turnOrder.length,
          speaker: { id: speaker.id, name: speaker.name, emoji: speaker.emoji },
          turnOrder: orderList,
          category: this.settings.showCategory ? this.roundWord.category : null,
          categoryEmoji: this.settings.showCategory ? (this.roundWord.categoryEmoji || '🕵️') : '🤫',
        });
      }
    } else if (this.state === IMPOSTER_STATES.INTERMISSION) {
      targetSocket.emit(IMPOSTER_EVENTS.INTERMISSION_START, {
        roundNumber: this.currentRound + 1,
        totalRounds: this.settings.wordsPerGame,
        completedClueRound: this.clueCycle,
        nextClueRound: this.clueCycle + 1,
        clueRoundsPerWord: this.clueRoundsThisWord || this.settings.clueRoundsPerWord,
        timerSeconds: this._getRemainingTimerSeconds(this.settings.intermissionSeconds),
        players: this._getPlayerSummaryList(),
        doneIds: Array.from(this.intermissionDone),
      });
    } else if (this.state === IMPOSTER_STATES.DISCUSSION && this.roundWord) {
      targetSocket.emit(IMPOSTER_EVENTS.DISCUSSION, {
        roundNumber: this.currentRound + 1,
        totalRounds: this.settings.wordsPerGame,
        clueCycle: this.clueCycle,
        clueRoundsPerWord: this.clueRoundsThisWord || this.settings.clueRoundsPerWord,
        timerSeconds: this.settings.discussionSeconds > 0 ? this._getRemainingTimerSeconds(this.settings.discussionSeconds) : 0,
        players: this._getPlayerSummaryList(),
        category: this.settings.showCategory ? this.roundWord.category : null,
        categoryEmoji: this.settings.showCategory ? (this.roundWord.categoryEmoji || '🕵️') : '🤫',
      });
    } else if (this.state === IMPOSTER_STATES.VOTING) {
      targetSocket.emit(IMPOSTER_EVENTS.VOTING_START, {
        roundNumber: this.currentRound + 1,
        totalRounds: this.settings.wordsPerGame,
        timerSeconds: this._getRemainingTimerSeconds(VOTING_SECONDS),
        players: this._getPlayerSummaryList(),
        votedIds: Array.from(this.votes.keys()),
      });
    } else if (this.state === IMPOSTER_STATES.VOTE_REVEAL && this.lastVoteRevealPayload) {
      const remainingMs = this.timerEndTime ? Math.max(500, this.timerEndTime - Date.now()) : 4800;
      targetSocket.emit(IMPOSTER_EVENTS.VOTE_REVEAL, {
        ...this.lastVoteRevealPayload,
        autoAdvanceMs: remainingMs,
      });
    } else if (this.state === IMPOSTER_STATES.IMPOSTER_GUESS) {
      const imposter = this.players.get(this.caughtImposterId);
      if (imposter) {
        targetSocket.emit(IMPOSTER_EVENTS.IMPOSTER_GUESS_START, {
          imposter: { id: imposter.id, name: imposter.name, emoji: imposter.emoji },
          category: this.settings.showCategory && this.roundWord ? this.roundWord.category : null,
          categoryEmoji: this.settings.showCategory && this.roundWord ? (this.roundWord.categoryEmoji || '🕵️') : '🤫',
          timerSeconds: this._getRemainingTimerSeconds(GUESS_SECONDS),
        });
      }
    } else if (this.state === IMPOSTER_STATES.ROUND_RESULTS && this.lastRoundResultsPayload) {
      targetSocket.emit(IMPOSTER_EVENTS.ROUND_RESULTS, this.lastRoundResultsPayload);
    } else if (this.state === IMPOSTER_STATES.GAME_OVER && this.lastGameOverPayload) {
      targetSocket.emit(IMPOSTER_EVENTS.GAME_OVER, this.lastGameOverPayload);
    }

    if (this.isPaused) {
      targetSocket.emit(EVENTS.GAME_PAUSED, {});
    }
  }

  // ───────────────────────────────────────────────────────────
  // Helpers
  // ───────────────────────────────────────────────────────────

  _recordUsedWord(word) {
    const normalized = String(word || '').toLowerCase().trim();
    if (!normalized) return;
    if (this.usedWords.has(normalized)) {
      this.usedWords.delete(normalized);
    }
    this.usedWords.add(normalized);
    while (this.usedWords.size > MAX_USED_WORDS) {
      const oldest = this.usedWords.values().next().value;
      this.usedWords.delete(oldest);
    }
  }

  _pickImposters(playerIds, count) {
    if (count <= 0) return new Set();
    if (count >= playerIds.length) return new Set(playerIds);
    const freshPool = this._shuffleArray(playerIds.filter((id) => !this.lastImposterIds.has(id)));
    const repeatPool = this._shuffleArray(playerIds.filter((id) => this.lastImposterIds.has(id)));
    const combined = [...freshPool, ...repeatPool];
    return new Set(combined.slice(0, count));
  }

  _shuffleArray(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  _getPlayerSummaryList() {
    return Array.from(this.players.values()).map((p) => ({
      id: p.id,
      name: p.name,
      emoji: p.emoji,
      score: this.scores.get(p.id) || 0,
    }));
  }

  _getScoreboard() {
    return this._getPlayerSummaryList().sort((a, b) => b.score - a.score);
  }

  _setTimer(ms, callback) {
    this._clearTimer();
    this.timerCallback = callback;
    this.timerEndTime = Date.now() + ms;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.timerEndTime = null;
      const cb = this.timerCallback;
      this.timerCallback = null;
      if (cb) cb();
    }, ms);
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

  _emitError(message) {
    console.error('[Imposter] Error:', message);
    this.io.emit(EVENTS.GAME_ERROR, { message });
  }
}

module.exports = ImposterManager;
