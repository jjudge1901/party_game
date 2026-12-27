/* ============================================================
   Double J's Arcade — Isomorphic Buzzer Blitz Reducer (Slice 3 / T5)
   Shared by Node server (RoomManager) and browser clients.
   5x4 / 5x5 trivia grid, Double J ("Wager up!"), eyes-up buzzer
   gating (buzzOpenAt + 400ms early-tap lockout), 2-step Hints,
   Co-op Phone-a-Friend (+50% helper bonus), reveal-then-judge
   group scoring, and optional hybridJudge auto-judge mode.
   ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    const arcadeConfig = require('../arcade-config');
    const hybridJudge = require('../hybridJudge');
    module.exports = factory(arcadeConfig, hybridJudge);
  } else {
    root.ArcadeGames = root.ArcadeGames || {};
    root.ArcadeGames.jeopardy = factory(root.ArcadeConfig || null, root.HybridJudge || null);
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (arcadeConfig, hybridJudge) {
  'use strict';

  const PHASES = Object.freeze({
    BOARD_SELECT: 'BOARD_SELECT',
    DOUBLE_J_WAGER: 'DOUBLE_J_WAGER',
    CLUE_READING: 'CLUE_READING',
    BUZZ_OPEN: 'BUZZ_OPEN',
    ANSWER_PENDING: 'ANSWER_PENDING',
    ANSWER_JUDGE: 'ANSWER_JUDGE',
    CLUE_REVEAL: 'CLUE_REVEAL',
    GAME_OVER: 'GAME_OVER',
  });

  const DEFAULT_READ_WINDOW_MS = 2500;
  const DEFAULT_BUZZ_WINDOW_MS = 10000;
  const DEFAULT_ANSWER_WINDOW_MS = 15000;
  const EARLY_BUZZ_LOCKOUT_MS = 400;
  const MIN_WAGER = 100;
  const HELPER_BONUS_RATIO = (arcadeConfig && arcadeConfig.LIFELINE_CONFIG && arcadeConfig.LIFELINE_CONFIG.helperBonusRatio) || 0.5;
  const TRAILING_PERCENTILE = (arcadeConfig && arcadeConfig.LIFELINE_CONFIG && arcadeConfig.LIFELINE_CONFIG.trailingPercentileThreshold) || 0.5;
  const MAX_HINT_TOKENS = (arcadeConfig && arcadeConfig.LIFELINE_CONFIG && arcadeConfig.LIFELINE_CONFIG.maxHintTokens) || 3;
  const MAX_PHONE_TOKENS = (arcadeConfig && arcadeConfig.LIFELINE_CONFIG && arcadeConfig.LIFELINE_CONFIG.maxPhoneAFriendTokens) || 2;
  const REPLENISH_EVERY_N = (arcadeConfig && arcadeConfig.LIFELINE_CONFIG && arcadeConfig.LIFELINE_CONFIG.replenishEveryNRounds) || 2;

  function fallbackJudgeLocal({ answer, acceptableAnswers = [], playerAnswer }) {
    const norm = (s) => String(s || '').toLowerCase().replace(/^(what|who|where)\s+(is|are|was)\s+/i, '').replace(/^(the|a|an)\s+/i, '').replace(/[^a-z0-9]/g, '');
    const guess = norm(playerAnswer);
    if (!guess) return { correct: false, stage: 0, method: 'empty' };
    const targets = [answer].concat(Array.isArray(acceptableAnswers) ? acceptableAnswers : []).map(norm).filter(Boolean);
    const hit = targets.some((t) => t === guess || `${t}s` === guess || `${guess}s` === t);
    return { correct: hit, stage: 1, method: hit ? 'exact_normalized' : 'no_local_match' };
  }

  function runLocalJudge(params) {
    if (hybridJudge && typeof hybridJudge.judgeAnswerLocal === 'function') {
      return hybridJudge.judgeAnswerLocal(params);
    }
    return fallbackJudgeLocal(params);
  }

  function getTierStartingLifelines(tier) {
    const tiers = arcadeConfig && arcadeConfig.KNOWLEDGE_TIERS;
    const cfg = tiers && Object.prototype.hasOwnProperty.call(tiers, tier) ? tiers[tier] : null;
    return {
      hints: cfg ? cfg.startingHints : 1,
      phoneAFriend: cfg ? cfg.startingPhoneAFriend : 1,
      isYouth: Boolean(cfg && cfg.isYouth),
    };
  }

  function cloneBoard(board) {
    const categories = (board.categories || []).map((cat, cIdx) => ({
      index: cIdx,
      name: String(cat.name || `Category ${cIdx + 1}`),
      clues: (cat.clues || []).map((clue, rIdx) => ({
        id: clue.id || `clue_${cIdx}_${rIdx}`,
        categoryIndex: cIdx,
        clueIndex: rIdx,
        value: Number(clue.value) || ((rIdx + 1) * 100),
        isDoubleJ: Boolean(clue.isDailyDouble || clue.isDoubleJ),
        clue: String(clue.clue || ''),
        answer: String(clue.answer || ''),
        acceptableAnswers: Array.isArray(clue.acceptableAnswers) ? clue.acceptableAnswers.slice() : [String(clue.answer || '')],
        hint1: typeof clue.hint1 === 'string' ? clue.hint1 : '',
        hint2: typeof clue.hint2 === 'string' ? clue.hint2 : '',
        used: false,
      })),
    }));
    let totalClues = 0;
    let maxClueValue = 400;
    for (const cat of categories) {
      for (const c of cat.clues) {
        totalClues += 1;
        if (c.value > maxClueValue) maxClueValue = c.value;
      }
    }
    return {
      id: board.id || 'board_default',
      title: String(board.title || 'Buzzer Blitz'),
      categories,
      totalClues,
      maxClueValue,
    };
  }

  function createInitialState({
    seats = [],
    board = null,
    boards = null,
    mode = 'reveal_judge',
    topology = 'living_room',
    tier = 'adult_standard',
    modifier = 'classic',
    clueLimit = null,
    readWindowMs = DEFAULT_READ_WINDOW_MS,
    buzzWindowMs = DEFAULT_BUZZ_WINDOW_MS,
    answerWindowMs = DEFAULT_ANSWER_WINDOW_MS,
    now = Date.now(),
  }) {
    const chosenBoard = board || (Array.isArray(boards) && boards[0]) || null;
    if (!chosenBoard || !Array.isArray(chosenBoard.categories) || chosenBoard.categories.length === 0) {
      throw new Error('Buzzer Blitz requires a valid board with at least 1 category.');
    }

    const activeSeats = seats.map((s) => ({
      seatId: s.seatId,
      name: s.name,
      emoji: s.emoji || '🎮',
      tier: s.tier || tier,
    }));

    const scores = {};
    const lifelines = {};
    for (const seat of activeSeats) {
      scores[seat.seatId] = 0;
      const start = getTierStartingLifelines(seat.tier);
      lifelines[seat.seatId] = {
        hints: start.hints,
        phoneAFriend: start.phoneAFriend,
        isYouth: start.isYouth,
      };
    }

    const clonedBoard = cloneBoard(chosenBoard);
    const maxPlayable = Number.isInteger(clueLimit) && clueLimit > 0
      ? Math.min(clueLimit, clonedBoard.totalClues)
      : clonedBoard.totalClues;

    return {
      gameId: 'jeopardy',
      phase: PHASES.BOARD_SELECT,
      mode: mode === 'auto_judge' ? 'auto_judge' : 'reveal_judge',
      topology,
      tier,
      modifier,
      seats: activeSeats,
      board: clonedBoard,
      cluesPlayed: 0,
      clueLimit: maxPlayable,
      scores,
      lifelines,
      controlSeatId: activeSeats[0] ? activeSeats[0].seatId : null,
      activeClueRef: null, // { categoryIndex, clueIndex }
      activeWager: 0,
      buzzedSeatId: null,
      buzzOpenAt: null,
      buzzNonce: null,
      buzzNonceSeq: 0,
      buzzLockouts: {}, // { [seatId]: expiresAtMs }
      attemptedSeatIds: [],
      revealedHints: [], // [{ step, text }]
      activeConsult: null, // { callerSeatId, helperSeatId }
      submittedAnswer: null, // { seatId, text, localVerdict }
      lastOutcome: null,
      readWindowMs: (typeof readWindowMs === 'number' && readWindowMs >= 0) ? readWindowMs : DEFAULT_READ_WINDOW_MS,
      buzzWindowMs: (typeof buzzWindowMs === 'number' && buzzWindowMs > 0) ? buzzWindowMs : DEFAULT_BUZZ_WINDOW_MS,
      answerWindowMs: (typeof answerWindowMs === 'number' && answerWindowMs > 0) ? answerWindowMs : DEFAULT_ANSWER_WINDOW_MS,
      phaseStartedAt: now,
      phaseEndsAt: null,
    };
  }

  function getActiveClue(state) {
    if (!state || !state.activeClueRef || !state.board) return null;
    const cat = state.board.categories[state.activeClueRef.categoryIndex];
    if (!cat) return null;
    const clue = cat.clues[state.activeClueRef.clueIndex];
    if (!clue) return null;
    return { categoryName: cat.name, clue };
  }

  function getSeat(state, seatId) {
    return state.seats.find((s) => s.seatId === seatId) || null;
  }

  function getWagerBounds(state, seatId) {
    const currentScore = (state.scores && state.scores[seatId]) || 0;
    const maxVal = (state.board && state.board.maxClueValue) || 400;
    return {
      min: MIN_WAGER,
      max: Math.max(currentScore, maxVal),
    };
  }

  function markActiveClueUsed(state) {
    if (!state.activeClueRef) return state.board;
    const { categoryIndex, clueIndex } = state.activeClueRef;
    const nextCategories = state.board.categories.map((cat, cIdx) => {
      if (cIdx !== categoryIndex) return cat;
      return Object.assign({}, cat, {
        clues: cat.clues.map((clue, rIdx) => (
          rIdx === clueIndex ? Object.assign({}, clue, { used: true }) : clue
        )),
      });
    });
    return Object.assign({}, state.board, { categories: nextCategories });
  }

  function replenishLifelines(state, cluesPlayed) {
    if (state.seats.length === 0) return state.lifelines;
    const sortedAsc = state.seats.slice().sort((a, b) => (state.scores[a.seatId] || 0) - (state.scores[b.seatId] || 0));
    const leaderScore = state.scores[sortedAsc[sortedAsc.length - 1].seatId] || 0;
    const trailingSlots = Math.max(1, Math.ceil(sortedAsc.length * TRAILING_PERCENTILE));
    const trailingSet = new Set(
      sortedAsc
        .slice(0, trailingSlots)
        .filter((s) => (state.scores[s.seatId] || 0) < leaderScore)
        .map((s) => s.seatId)
    );
    const lastPlaceId = sortedAsc[0] && (state.scores[sortedAsc[0].seatId] || 0) < leaderScore ? sortedAsc[0].seatId : null;
    const isPhoneRefill = cluesPlayed % REPLENISH_EVERY_N === 0;
    const nextLifelines = {};
    for (const seat of state.seats) {
      const cur = state.lifelines[seat.seatId] || { hints: 0, phoneAFriend: 0, isYouth: false };
      let hints = cur.hints;
      let phoneAFriend = cur.phoneAFriend;
      if (trailingSet.has(seat.seatId)) {
        if (hints < MAX_HINT_TOKENS) hints += 1;
        if (
          phoneAFriend < MAX_PHONE_TOKENS &&
          (isPhoneRefill || (seat.seatId === lastPlaceId && phoneAFriend === 0))
        ) {
          phoneAFriend += 1;
        }
      } else if (cur.isYouth && hints === 0) {
        hints = 1;
      }
      nextLifelines[seat.seatId] = Object.assign({}, cur, { hints, phoneAFriend });
    }
    return nextLifelines;
  }

  function openBuzzers(state, now) {
    const nextSeq = (state.buzzNonceSeq || 0) + 1;
    const nonce = `bz_${nextSeq}_${now}`;
    const endsAt = state.topology === 'pass_around' ? null : now + state.buzzWindowMs;
    return Object.assign({}, state, {
      phase: PHASES.BUZZ_OPEN,
      buzzedSeatId: null,
      buzzNonceSeq: nextSeq,
      buzzNonce: nonce,
      activeConsult: null,
      submittedAnswer: null,
      phaseStartedAt: now,
      phaseEndsAt: endsAt,
    });
  }

  function finalizeClueReveal(state, outcome, now, nextScores, nextControlSeatId) {
    const nextBoard = markActiveClueUsed(state);
    const nextCluesPlayed = state.cluesPlayed + 1;
    const nextLifelines = replenishLifelines(
      Object.assign({}, state, { scores: nextScores || state.scores }),
      nextCluesPlayed
    );
    return Object.assign({}, state, {
      phase: PHASES.CLUE_REVEAL,
      board: nextBoard,
      cluesPlayed: nextCluesPlayed,
      scores: nextScores || state.scores,
      lifelines: nextLifelines,
      controlSeatId: nextControlSeatId || state.controlSeatId,
      buzzedSeatId: null,
      buzzNonce: null,
      activeConsult: null,
      lastOutcome: outcome,
      phaseStartedAt: now,
      phaseEndsAt: null,
    });
  }

  function resolveAnswerVerdict(state, { correct, judgedBy, answerText = null }, now) {
    const active = getActiveClue(state);
    if (!active) return state;
    const answeringSeatId = state.buzzedSeatId || state.controlSeatId;
    const seat = getSeat(state, answeringSeatId);
    if (!seat) return state;

    const wager = state.activeWager || active.clue.value;
    const nextScores = Object.assign({}, state.scores);

    if (correct) {
      nextScores[answeringSeatId] = (nextScores[answeringSeatId] || 0) + wager;
      let helperBonus = null;
      if (state.activeConsult && state.activeConsult.callerSeatId === answeringSeatId) {
        const helper = getSeat(state, state.activeConsult.helperSeatId);
        if (helper) {
          const bonusPoints = Math.max(25, Math.round(wager * HELPER_BONUS_RATIO));
          nextScores[helper.seatId] = (nextScores[helper.seatId] || 0) + bonusPoints;
          helperBonus = {
            helperSeatId: helper.seatId,
            helperName: helper.name,
            helperEmoji: helper.emoji,
            bonusPoints,
          };
        }
      }
      return finalizeClueReveal(
        state,
        {
          correct: true,
          seatId: seat.seatId,
          seatName: seat.name,
          seatEmoji: seat.emoji,
          pointsDelta: wager,
          judgedBy,
          answerText,
          helperBonus,
          headline: `${seat.emoji} ${seat.name} nailed it for +${wager} pts!`,
        },
        now,
        nextScores,
        seat.seatId
      );
    }

    // Incorrect answer
    nextScores[answeringSeatId] = (nextScores[answeringSeatId] || 0) - wager;
    const nextAttempted = state.attemptedSeatIds.includes(answeringSeatId)
      ? state.attemptedSeatIds.slice()
      : state.attemptedSeatIds.concat([answeringSeatId]);

    const remainingEligible = state.seats.filter((s) => !nextAttempted.includes(s.seatId));
    if (active.clue.isDoubleJ || remainingEligible.length === 0) {
      return finalizeClueReveal(
        state,
        {
          correct: false,
          seatId: seat.seatId,
          seatName: seat.name,
          seatEmoji: seat.emoji,
          pointsDelta: -wager,
          judgedBy,
          answerText,
          helperBonus: null,
          headline: `${seat.emoji} ${seat.name} missed (-${wager} pts).`,
        },
        now,
        nextScores,
        state.controlSeatId
      );
    }

    // Reopen buzzers for remaining players who haven't attempted this clue
    const reopened = openBuzzers(
      Object.assign({}, state, {
        scores: nextScores,
        attemptedSeatIds: nextAttempted,
        lastOutcome: {
          correct: false,
          seatId: seat.seatId,
          seatName: seat.name,
          seatEmoji: seat.emoji,
          pointsDelta: -wager,
          judgedBy,
          answerText,
          reboundOpen: true,
          headline: `${seat.emoji} ${seat.name} missed (-${wager} pts) — Buzzers REOPENED!`,
        },
      }),
      now
    );
    return reopened;
  }

  function handleEndGame(state, _action, now) {
    return Object.assign({}, state, { phase: PHASES.GAME_OVER, phaseStartedAt: now, phaseEndsAt: null });
  }

  function handleSelectClue(state, action, now) {
    if (state.phase !== PHASES.BOARD_SELECT) return state;
    if (action.seatId && state.controlSeatId && action.seatId !== state.controlSeatId) return state;
    const cIdx = Number(action.categoryIndex);
    const rIdx = Number(action.clueIndex);
    if (!Number.isInteger(cIdx) || !Number.isInteger(rIdx)) return state;
    const cat = state.board.categories[cIdx];
    const clue = cat && cat.clues[rIdx];
    if (!clue || clue.used) return state;

    const base = Object.assign({}, state, {
      activeClueRef: { categoryIndex: cIdx, clueIndex: rIdx },
      activeWager: clue.value,
      buzzedSeatId: null,
      buzzLockouts: {},
      attemptedSeatIds: [],
      revealedHints: [],
      activeConsult: null,
      submittedAnswer: null,
      lastOutcome: null,
      phaseStartedAt: now,
    });

    if (clue.isDoubleJ) {
      return Object.assign(base, { phase: PHASES.DOUBLE_J_WAGER, buzzOpenAt: null, buzzNonce: null, phaseEndsAt: null });
    }
    const buzzOpenAt = now + state.readWindowMs;
    if (state.readWindowMs <= 0) return openBuzzers(Object.assign(base, { buzzOpenAt: now }), now);
    return Object.assign(base, { phase: PHASES.CLUE_READING, buzzOpenAt, buzzNonce: null, phaseEndsAt: buzzOpenAt });
  }

  function handleSubmitWager(state, action, now) {
    if (state.phase !== PHASES.DOUBLE_J_WAGER) return state;
    if (action.seatId && state.controlSeatId && action.seatId !== state.controlSeatId) return state;
    const seatId = state.controlSeatId || action.seatId;
    const bounds = getWagerBounds(state, seatId);
    const rawAmount = Number(action.amount);
    if (!Number.isFinite(rawAmount)) return state;
    const clamped = Math.max(bounds.min, Math.min(bounds.max, Math.round(rawAmount)));
    const endsAt = state.topology === 'pass_around' ? null : now + state.answerWindowMs;
    return Object.assign({}, state, {
      phase: PHASES.ANSWER_PENDING,
      activeWager: clamped,
      buzzedSeatId: seatId,
      phaseStartedAt: now,
      phaseEndsAt: endsAt,
    });
  }

  function handleOpenBuzz(state, _action, now) {
    return state.phase === PHASES.CLUE_READING ? openBuzzers(state, now) : state;
  }

  function handleBuzz(state, action, now) {
    const seat = getSeat(state, action.seatId);
    if (!seat || state.attemptedSeatIds.includes(seat.seatId)) return state;

    if (state.phase === PHASES.CLUE_READING) {
      if (typeof state.buzzOpenAt === 'number' && now < state.buzzOpenAt) {
        return Object.assign({}, state, {
          buzzLockouts: Object.assign({}, state.buzzLockouts, { [seat.seatId]: now + EARLY_BUZZ_LOCKOUT_MS }),
        });
      }
      const opened = openBuzzers(state, now);
      if (now < (opened.buzzLockouts[seat.seatId] || 0)) return opened;
      const endsAt = opened.topology === 'pass_around' ? null : now + opened.answerWindowMs;
      return Object.assign({}, opened, { phase: PHASES.ANSWER_PENDING, buzzedSeatId: seat.seatId, phaseStartedAt: now, phaseEndsAt: endsAt });
    }

    if (state.phase !== PHASES.BUZZ_OPEN) return state;
    if (state.buzzNonce && action.nonce !== state.buzzNonce) return state;
    if (now < (state.buzzLockouts[seat.seatId] || 0)) return state;

    const endsAt = state.topology === 'pass_around' ? null : now + state.answerWindowMs;
    return Object.assign({}, state, { phase: PHASES.ANSWER_PENDING, buzzedSeatId: seat.seatId, phaseStartedAt: now, phaseEndsAt: endsAt });
  }

  function handleUseHint(state, action) {
    if (state.phase !== PHASES.ANSWER_PENDING || !action.seatId || action.seatId !== state.buzzedSeatId) return state;
    const wallet = state.lifelines[action.seatId];
    if (!wallet || wallet.hints <= 0 || state.revealedHints.length >= 2) return state;
    const active = getActiveClue(state);
    if (!active) return state;

    const step = state.revealedHints.length + 1;
    const rawAns = String(active.clue.answer || '').trim();
    const hintText = step === 1
      ? (active.clue.hint1 || `Starts with "${rawAns.slice(0, 1).toUpperCase()}" (${rawAns.length} characters).`)
      : (active.clue.hint2 || `Starts with "${rawAns.slice(0, 2).toUpperCase()}..." (${rawAns.split(/\s+/).length} word${rawAns.includes(' ') ? 's' : ''}).`);

    return Object.assign({}, state, {
      lifelines: Object.assign({}, state.lifelines, { [action.seatId]: Object.assign({}, wallet, { hints: wallet.hints - 1 }) }),
      revealedHints: state.revealedHints.concat([{ step, text: hintText }]),
    });
  }

  function handlePhoneAFriend(state, action, now) {
    if (state.phase !== PHASES.ANSWER_PENDING || !action.seatId || action.seatId !== state.buzzedSeatId || state.activeConsult) return state;
    const wallet = state.lifelines[action.seatId];
    if (!wallet || wallet.phoneAFriend <= 0) return state;
    const helper = getSeat(state, action.helperSeatId);
    if (!helper || helper.seatId === action.seatId) return state;

    const extendedEndsAt = typeof state.phaseEndsAt === 'number' ? Math.max(state.phaseEndsAt, now + 20000) : null;
    return Object.assign({}, state, {
      lifelines: Object.assign({}, state.lifelines, { [action.seatId]: Object.assign({}, wallet, { phoneAFriend: wallet.phoneAFriend - 1 }) }),
      activeConsult: { callerSeatId: action.seatId, helperSeatId: helper.seatId },
      phaseEndsAt: extendedEndsAt,
    });
  }

  function handleSubmitAnswer(state, action, now) {
    if (state.phase !== PHASES.ANSWER_PENDING || !action.seatId || action.seatId !== state.buzzedSeatId) return state;
    const active = getActiveClue(state);
    if (!active) return state;
    const text = typeof action.text === 'string' ? action.text.trim().slice(0, 200) : '';
    if (!text) return state;

    const seat = getSeat(state, action.seatId);
    const localVerdict = runLocalJudge({
      answer: active.clue.answer,
      acceptableAnswers: active.clue.acceptableAnswers,
      playerAnswer: text,
      tier: (seat && seat.tier) || state.tier,
    });
    const submitted = { seatId: action.seatId, text, timedOut: false, localVerdict };
    if (state.mode === 'auto_judge') {
      return resolveAnswerVerdict(
        Object.assign({}, state, { submittedAnswer: submitted }),
        { correct: Boolean(localVerdict.correct), judgedBy: `hybridJudge:${localVerdict.method}`, answerText: text },
        now
      );
    }
    return Object.assign({}, state, {
      phase: PHASES.ANSWER_JUDGE,
      submittedAnswer: submitted,
      phaseStartedAt: now,
      phaseEndsAt: null,
    });
  }

  function handleJudgeAnswer(state, action, now) {
    if (state.phase !== PHASES.ANSWER_JUDGE || typeof action.correct !== 'boolean') return state;
    const answerText = state.submittedAnswer && state.submittedAnswer.text ? state.submittedAnswer.text : null;
    return resolveAnswerVerdict(state, { correct: action.correct, judgedBy: 'group_judge', answerText }, now);
  }

  function handleRevealClue(state, _action, now) {
    if (
      state.phase !== PHASES.CLUE_READING &&
      state.phase !== PHASES.BUZZ_OPEN &&
      state.phase !== PHASES.ANSWER_PENDING &&
      state.phase !== PHASES.ANSWER_JUDGE
    ) return state;
    return finalizeClueReveal(
      state,
      { correct: false, seatId: null, pointsDelta: 0, judgedBy: 'host_reveal', headline: 'Time up — answer revealed!' },
      now
    );
  }

  function handleTimerExpired(state, _action, now) {
    if (state.phase === PHASES.CLUE_READING) return openBuzzers(state, now);
    if (state.phase === PHASES.BUZZ_OPEN) {
      const hadWrongBuzz = Array.isArray(state.attemptedSeatIds) && state.attemptedSeatIds.length > 0;
      return finalizeClueReveal(
        state,
        {
          correct: false,
          seatId: null,
          pointsDelta: 0,
          judgedBy: 'timer',
          headline: hadWrongBuzz ? "No other player buzzed in — time's up!" : 'Nobody buzzed in!',
        },
        now
      );
    }
    if (state.phase === PHASES.ANSWER_PENDING) {
      return Object.assign({}, state, {
        phase: PHASES.ANSWER_JUDGE,
        submittedAnswer: {
          seatId: state.buzzedSeatId,
          text: '',
          timedOut: true,
          localVerdict: null,
        },
        phaseStartedAt: now,
        phaseEndsAt: null,
      });
    }
    return state;
  }

  function handleReturnToBoard(state, _action, now) {
    if (state.phase !== PHASES.CLUE_REVEAL) return state;
    if (state.cluesPlayed >= state.clueLimit) {
      return Object.assign({}, state, { phase: PHASES.GAME_OVER, activeClueRef: null, phaseStartedAt: now, phaseEndsAt: null });
    }
    return Object.assign({}, state, {
      phase: PHASES.BOARD_SELECT,
      activeClueRef: null,
      activeWager: 0,
      buzzedSeatId: null,
      buzzOpenAt: null,
      buzzNonce: null,
      buzzLockouts: {},
      attemptedSeatIds: [],
      revealedHints: [],
      activeConsult: null,
      submittedAnswer: null,
      phaseStartedAt: now,
      phaseEndsAt: null,
    });
  }

  const ACTION_HANDLERS = Object.freeze({
    END_GAME: handleEndGame,
    SELECT_CLUE: handleSelectClue,
    SUBMIT_WAGER: handleSubmitWager,
    OPEN_BUZZ: handleOpenBuzz,
    BUZZ: handleBuzz,
    USE_HINT: handleUseHint,
    PHONE_A_FRIEND: handlePhoneAFriend,
    SUBMIT_ANSWER: handleSubmitAnswer,
    JUDGE_ANSWER: handleJudgeAnswer,
    REVEAL_CLUE: handleRevealClue,
    REVEAL_NOW: handleRevealClue,
    TIMER_EXPIRED: handleTimerExpired,
    RETURN_TO_BOARD: handleReturnToBoard,
    NEXT_ROUND: handleReturnToBoard,
  });

  function applyAction(state, action, now = Date.now()) {
    if (!state || !action || typeof action !== 'object') return state;
    const handler = Object.prototype.hasOwnProperty.call(ACTION_HANDLERS, action.type) ? ACTION_HANDLERS[action.type] : null;
    return handler ? handler(state, action, now) : state;
  }

  function buildLeaderboard(state) {
    if (arcadeConfig && typeof arcadeConfig.buildLeaderboard === 'function') {
      return arcadeConfig.buildLeaderboard(state.seats, state.scores);
    }
    return state.seats
      .map((s) => ({ seatId: s.seatId, name: s.name, emoji: s.emoji, score: state.scores[s.seatId] || 0 }))
      .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  }

  // Channel 1: Shared TV / Airport board — NEVER exposes unrevealed answers or hidden Double J cells!
  function projectPublic(state) {
    const active = getActiveClue(state);
    const controlSeat = getSeat(state, state.controlSeatId);
    const buzzedSeat = getSeat(state, state.buzzedSeatId);
    const helperSeat = state.activeConsult ? getSeat(state, state.activeConsult.helperSeatId) : null;
    const hideClueText = state.phase === PHASES.DOUBLE_J_WAGER;
    const answerRevealed = state.phase === PHASES.ANSWER_JUDGE || state.phase === PHASES.CLUE_REVEAL;
    const submittedSeat = state.submittedAnswer ? getSeat(state, state.submittedAnswer.seatId) : null;

    return {
      gameId: state.gameId,
      gameName: 'Buzzer Blitz',
      phase: state.phase,
      mode: state.mode,
      topology: state.topology,
      tier: state.tier,
      modifier: state.modifier,
      boardTitle: state.board.title,
      cluesPlayed: state.cluesPlayed,
      clueLimit: state.clueLimit,
      categories: state.board.categories.map((cat) => ({
        index: cat.index,
        name: cat.name,
        clues: cat.clues.map((c) => ({
          id: c.id,
          categoryIndex: c.categoryIndex,
          clueIndex: c.clueIndex,
          value: c.value,
          used: c.used,
        })),
      })),
      controlSeat: controlSeat ? { seatId: controlSeat.seatId, name: controlSeat.name, emoji: controlSeat.emoji } : null,
      buzzedSeat: buzzedSeat ? { seatId: buzzedSeat.seatId, name: buzzedSeat.name, emoji: buzzedSeat.emoji } : null,
      activeClue: active
        ? {
            id: active.clue.id,
            categoryName: active.categoryName,
            value: active.clue.value,
            wager: state.activeWager || active.clue.value,
            isDoubleJ: active.clue.isDoubleJ,
            doubleJCallout: active.clue.isDoubleJ ? 'Wager up!' : null,
            clue: hideClueText ? null : active.clue.clue,
            revealedAnswer: answerRevealed ? active.clue.answer : null,
          }
        : null,
      submittedAnswer: answerRevealed && state.submittedAnswer
        ? {
            seatId: state.submittedAnswer.seatId,
            seatName: submittedSeat ? submittedSeat.name : '',
            seatEmoji: submittedSeat ? submittedSeat.emoji : '',
            text: state.submittedAnswer.text || '',
            timedOut: Boolean(state.submittedAnswer.timedOut),
            localCorrect: state.submittedAnswer.localVerdict
              ? Boolean(state.submittedAnswer.localVerdict.correct)
              : null,
          }
        : null,
      revealedHints: state.revealedHints.slice(),
      activeConsult: state.activeConsult && helperSeat
        ? {
            callerSeatId: state.activeConsult.callerSeatId,
            helperSeatId: helperSeat.seatId,
            helperName: helperSeat.name,
            helperEmoji: helperSeat.emoji,
          }
        : null,
      buzzOpenAt: state.buzzOpenAt,
      buzzReady: state.phase === PHASES.BUZZ_OPEN,
      phaseEndsAt: state.phaseEndsAt || null,
      lastOutcome: state.lastOutcome,
      leaderboard: buildLeaderboard(state),
    };
  }

  // Channel 2: Per-player phone state — enforces "LOOK UP!" blackout & never leaks answers
  function projectPrivate(state, seatId, precomputedBoard = null) {
    const active = getActiveClue(state);
    const isLivingRoom = state.topology === 'living_room';
    const wallet = state.lifelines[seatId] || { hints: 0, phoneAFriend: 0 };
    const isController = state.controlSeatId === seatId;
    const isBuzzed = state.buzzedSeatId === seatId;
    const alreadyAttempted = state.attemptedSeatIds.includes(seatId);
    const lockedOutUntil = state.buzzLockouts[seatId] || null;

    if (state.phase === PHASES.GAME_OVER) {
      const board = Array.isArray(precomputedBoard) ? precomputedBoard : buildLeaderboard(state);
      const rank = board.findIndex((e) => e.seatId === seatId) + 1;
      return {
        gameId: state.gameId,
        phase: state.phase,
        seatId,
        screenMode: isLivingRoom ? 'LOOK_UP' : 'SUMMARY',
        message: isLivingRoom ? 'LOOK UP! Final standings are on the big screen!' : 'Game Over!',
        myScore: state.scores[seatId] || 0,
        myRank: rank || null,
        lifelines: Object.assign({}, wallet),
      };
    }

    if (state.phase === PHASES.BOARD_SELECT) {
      if (isController) {
        return {
          gameId: state.gameId,
          phase: state.phase,
          seatId,
          screenMode: 'BOARD_PICK',
          instruction: 'Your pick! Choose a category and point value.',
          canSelectClue: true,
          categories: state.board.categories.map((cat) => ({
            index: cat.index,
            name: cat.name,
            clues: cat.clues.map((c) => ({
              categoryIndex: c.categoryIndex,
              clueIndex: c.clueIndex,
              value: c.value,
              used: c.used,
            })),
          })),
          lifelines: Object.assign({}, wallet),
        };
      }
      const controller = getSeat(state, state.controlSeatId);
      return {
        gameId: state.gameId,
        phase: state.phase,
        seatId,
        screenMode: isLivingRoom ? 'LOOK_UP' : 'WAITING',
        message: `LOOK UP! ${controller ? controller.name : 'Player'} is picking the next clue.`,
        lifelines: Object.assign({}, wallet),
      };
    }

    if (state.phase === PHASES.DOUBLE_J_WAGER) {
      if (isController) {
        const bounds = getWagerBounds(state, seatId);
        return {
          gameId: state.gameId,
          phase: state.phase,
          seatId,
          screenMode: 'DOUBLE_J_WAGER',
          instruction: 'DOUBLE J! Wager up!',
          categoryName: active ? active.categoryName : '',
          wagerBounds: bounds,
          lifelines: Object.assign({}, wallet),
        };
      }
      const controller = getSeat(state, state.controlSeatId);
      return {
        gameId: state.gameId,
        phase: state.phase,
        seatId,
        screenMode: isLivingRoom ? 'LOOK_UP' : 'WAITING',
        message: `LOOK UP! DOUBLE J — ${controller ? controller.name : 'Player'} is wagering!`,
        lifelines: Object.assign({}, wallet),
      };
    }

    if (state.phase === PHASES.CLUE_READING || state.phase === PHASES.BUZZ_OPEN) {
      if (alreadyAttempted) {
        return {
          gameId: state.gameId,
          phase: state.phase,
          seatId,
          screenMode: isLivingRoom ? 'LOOK_UP' : 'WAITING',
          message: 'LOOK UP! Waiting for other players to buzz in.',
          lifelines: Object.assign({}, wallet),
        };
      }
      return {
        gameId: state.gameId,
        phase: state.phase,
        seatId,
        screenMode: 'BUZZER',
        buzzReady: state.phase === PHASES.BUZZ_OPEN,
        buzzOpenAt: state.buzzOpenAt,
        buzzNonce: state.buzzNonce,
        lockedOutUntil,
        clueText: state.topology === 'living_room' ? null : (active ? active.clue.clue : ''),
        categoryName: active ? active.categoryName : '',
        value: active ? active.clue.value : 0,
        instruction: state.phase === PHASES.BUZZ_OPEN
          ? 'BUZZ IN NOW!'
          : 'LOOK UP! Wait for the buzzer to light up (early tap = 400ms lockout)!',
        phaseEndsAt: state.phaseEndsAt || null,
        lifelines: Object.assign({}, wallet),
      };
    }

    if (state.phase === PHASES.ANSWER_PENDING) {
      if (isBuzzed) {
        const helperChoices = state.seats
          .filter((s) => s.seatId !== seatId)
          .map((s) => ({ seatId: s.seatId, name: s.name, emoji: s.emoji }));
        return {
          gameId: state.gameId,
          phase: state.phase,
          seatId,
          screenMode: 'ANSWER_INPUT',
          instruction: 'Type your answer before time runs out!',
          categoryName: active ? active.categoryName : '',
          value: state.activeWager || (active ? active.clue.value : 0),
          clueText: active ? active.clue.clue : '',
          revealedHints: state.revealedHints.slice(),
          canUseHint: wallet.hints > 0 && state.revealedHints.length < 2,
          canPhoneAFriend: wallet.phoneAFriend > 0 && !state.activeConsult && helperChoices.length > 0,
          activeConsult: state.activeConsult,
          helperChoices,
          phaseEndsAt: state.phaseEndsAt || null,
          lifelines: Object.assign({}, wallet),
        };
      }
      const buzzed = getSeat(state, state.buzzedSeatId);
      const isHelper = Boolean(state.activeConsult && state.activeConsult.helperSeatId === seatId);
      return {
        gameId: state.gameId,
        phase: state.phase,
        seatId,
        screenMode: isLivingRoom ? 'LOOK_UP' : 'WAITING',
        message: isHelper
          ? `PHONE-A-FRIEND! Help ${buzzed ? buzzed.name : 'your teammate'} answer for a +50% bonus!`
          : `LOOK UP! ${buzzed ? buzzed.name : 'Player'} buzzed in!`,
        isHelper,
        lifelines: Object.assign({}, wallet),
      };
    }

    if (state.phase === PHASES.ANSWER_JUDGE) {
      return {
        gameId: state.gameId,
        phase: state.phase,
        seatId,
        screenMode: isLivingRoom ? 'LOOK_UP' : 'WAITING',
        message: isBuzzed
          ? 'LOOK UP! Answer revealed on the big screen — waiting for the group verdict!'
          : 'LOOK UP! Check the answer on the big screen — Host/group is judging!',
        lifelines: Object.assign({}, wallet),
      };
    }

    // CLUE_REVEAL
    return {
      gameId: state.gameId,
      phase: state.phase,
      seatId,
      screenMode: isLivingRoom ? 'LOOK_UP' : 'REVEAL',
      message: state.lastOutcome && state.lastOutcome.headline
        ? `LOOK UP! ${state.lastOutcome.headline}`
        : 'LOOK UP! Answer revealed on the big screen.',
      revealedAnswer: active ? active.clue.answer : null,
      lifelines: Object.assign({}, wallet),
    };
  }

  // Channel 3: Host controls — NEVER exposes unrevealed answers in living-room play!
  function projectMc(state) {
    const active = getActiveClue(state);
    const buzzedSeat = getSeat(state, state.buzzedSeatId);
    const answerRevealed = state.phase === PHASES.ANSWER_JUDGE || state.phase === PHASES.CLUE_REVEAL;

    return {
      gameId: state.gameId,
      phase: state.phase,
      cluesPlayed: state.cluesPlayed,
      clueLimit: state.clueLimit,
      activeClueAnswer: active && answerRevealed
        ? {
            categoryName: active.categoryName,
            value: state.activeWager || active.clue.value,
            isDoubleJ: active.clue.isDoubleJ,
            answer: active.clue.answer,
            acceptableAnswers: active.clue.acceptableAnswers.slice(),
          }
        : null,
      buzzedSeat: buzzedSeat ? { seatId: buzzedSeat.seatId, name: buzzedSeat.name, emoji: buzzedSeat.emoji } : null,
      submittedAnswer: answerRevealed ? state.submittedAnswer : null,
      canOpenBuzz: state.phase === PHASES.CLUE_READING,
      canJudge: state.phase === PHASES.ANSWER_JUDGE,
      canRevealClue: state.phase === PHASES.CLUE_READING || state.phase === PHASES.BUZZ_OPEN || state.phase === PHASES.ANSWER_PENDING,
      canReturnToBoard: state.phase === PHASES.CLUE_REVEAL,
      canEndGame: state.phase !== PHASES.GAME_OVER,
      phaseEndsAt: state.phaseEndsAt || null,
      nextLabel: state.cluesPlayed >= state.clueLimit ? 'Show Final Standings' : 'Back to Board',
    };
  }

  return {
    id: 'jeopardy',
    name: 'Buzzer Blitz',
    PHASES,
    DEFAULT_READ_WINDOW_MS,
    DEFAULT_BUZZ_WINDOW_MS,
    DEFAULT_ANSWER_WINDOW_MS,
    EARLY_BUZZ_LOCKOUT_MS,
    createInitialState,
    applyAction,
    projectPublic,
    projectPrivate,
    projectMc,
  };
}));
