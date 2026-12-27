/* ============================================================
   GameArcade — Isomorphic Car Mode Audio Trivia Reducer (T4)
   Pure state reducer shared by Node tests and browser offline
   Car Mode runner. Produces structured radio-show audio cues
   with explicit pause beats before options and answers.
   ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('../arcade-config'));
  } else {
    root.ArcadeGames = root.ArcadeGames || {};
    root.ArcadeGames.trivia_car = factory(root.ArcadeConfig || null);
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (arcadeConfig) {
  'use strict';

  const PHASES = Object.freeze({
    QUESTION: 'QUESTION',
    REVEAL: 'REVEAL',
    GAME_OVER: 'GAME_OVER',
  });

  function createInitialState({
    seats = [],
    questions = [],
    tier = 'family_5_12',
    modifier = 'classic',
    totalRounds = 8,
    now = Date.now(),
  }) {
    if (!Array.isArray(questions) || questions.length === 0) {
      throw new Error('Car Mode Trivia requires at least 1 question.');
    }
    const cleanSeats = (Array.isArray(seats) && seats.length > 0)
      ? seats.map((s, idx) => ({
          seatId: s.seatId || `car_seat_${idx + 1}`,
          name: s.name || `Player ${idx + 1}`,
          emoji: s.emoji || '🚗',
        }))
      : [{ seatId: 'car_team', name: 'Car Crew', emoji: '🚗' }];

    const scores = {};
    for (const s of cleanSeats) scores[s.seatId] = 0;

    const selected = questions.slice(0, Math.max(1, Math.min(Number(totalRounds) || 8, questions.length)));
    return {
      gameId: 'trivia_car',
      phase: PHASES.QUESTION,
      topology: 'car_mode',
      tier,
      modifier,
      seats: cleanSeats,
      questions: selected,
      roundIndex: 0,
      totalRounds: selected.length,
      scores,
      hintLevel: 0,
      lastPickedIndex: null,
      lastAwardedSeatId: null,
      lastCorrect: null,
      startedAt: now,
    };
  }

  function currentQuestion(state) {
    return state.questions[state.roundIndex] || null;
  }

  function applyAction(state, action) {
    if (!state || !action || typeof action !== 'object') return state;
    const q = currentQuestion(state);

    if (action.type === 'SHOW_HINT') {
      if (state.phase !== PHASES.QUESTION) return state;
      return Object.assign({}, state, {
        hintLevel: Math.min(2, (state.hintLevel || 0) + 1),
      });
    }

    if (action.type === 'ANSWER_OPTION') {
      if (state.phase !== PHASES.QUESTION || !q) return state;
      const idx = Number(action.optionIndex);
      const isCorrect = idx === q.correctIndex;
      const scores = Object.assign({}, state.scores);
      const targetSeatId = action.seatId || (state.seats[0] && state.seats[0].seatId);
      if (isCorrect && targetSeatId && Object.prototype.hasOwnProperty.call(scores, targetSeatId)) {
        scores[targetSeatId] += 100;
      }
      return Object.assign({}, state, {
        phase: PHASES.REVEAL,
        scores,
        lastPickedIndex: idx,
        lastAwardedSeatId: isCorrect ? targetSeatId : null,
        lastCorrect: isCorrect,
      });
    }

    if (action.type === 'REVEAL_NOW') {
      if (state.phase !== PHASES.QUESTION) return state;
      const scores = Object.assign({}, state.scores);
      const winnerSeat = action.winnerSeatId || null;
      if (winnerSeat && Object.prototype.hasOwnProperty.call(scores, winnerSeat)) {
        scores[winnerSeat] += 100;
      }
      return Object.assign({}, state, {
        phase: PHASES.REVEAL,
        scores,
        lastPickedIndex: null,
        lastAwardedSeatId: winnerSeat,
        lastCorrect: Boolean(winnerSeat),
      });
    }

    if (action.type === 'NEXT_ROUND') {
      if (state.phase !== PHASES.REVEAL) return state;
      const nextIdx = state.roundIndex + 1;
      if (nextIdx >= state.totalRounds) {
        return Object.assign({}, state, { phase: PHASES.GAME_OVER });
      }
      return Object.assign({}, state, {
        phase: PHASES.QUESTION,
        roundIndex: nextIdx,
        hintLevel: 0,
        lastPickedIndex: null,
        lastAwardedSeatId: null,
        lastCorrect: null,
      });
    }

    if (action.type === 'END_GAME') {
      return Object.assign({}, state, { phase: PHASES.GAME_OVER });
    }

    return state;
  }

  function buildLeaderboard(state) {
    if (arcadeConfig && typeof arcadeConfig.buildLeaderboard === 'function') {
      return arcadeConfig.buildLeaderboard(state.seats, state.scores);
    }
    return state.seats
      .map((s) => ({ seatId: s.seatId, name: s.name, emoji: s.emoji, score: state.scores[s.seatId] || 0 }))
      .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  }

  function projectPublic(state) {
    const q = currentQuestion(state);
    const revealedHints = [];
    if (q && state.hintLevel >= 1 && q.hint1) revealedHints.push({ step: 1, text: q.hint1 });
    if (q && state.hintLevel >= 2 && q.hint2) revealedHints.push({ step: 2, text: q.hint2 });
    return {
      gameId: state.gameId,
      phase: state.phase,
      roundNumber: state.roundIndex + 1,
      totalRounds: state.totalRounds,
      category: q ? q.category : '',
      question: q ? q.question : '',
      options: q ? q.options : [],
      hintText: q && state.hintLevel >= 2 ? q.hint2 : (q && state.hintLevel === 1 ? q.hint1 : null),
      revealedHints,
      hintLevel: state.hintLevel || 0,
      correctIndex: state.phase === PHASES.REVEAL && q ? q.correctIndex : null,
      correctAnswer: state.phase === PHASES.REVEAL && q ? q.options[q.correctIndex] : null,
      lastPickedIndex: state.lastPickedIndex,
      lastCorrect: state.lastCorrect,
      leaderboard: buildLeaderboard(state),
    };
  }

  function projectPrivate(state, seatId) {
    return Object.assign({ seatId }, projectPublic(state));
  }

  function projectMc(state) {
    return {
      phase: state.phase,
      canHint: state.phase === PHASES.QUESTION && (state.hintLevel || 0) < 2,
      canReveal: state.phase === PHASES.QUESTION,
      canAdvance: state.phase === PHASES.REVEAL,
      nextLabel: state.roundIndex + 1 >= state.totalRounds ? 'Finish Road Trip Game' : 'Next Question',
    };
  }

  // Radio-show structured audio cue with explicit pause beats before options
  function getAudioCue(state) {
    const q = currentQuestion(state);
    if (state.phase === PHASES.GAME_OVER) {
      const top = buildLeaderboard(state)[0];
      return {
        stinger: 'gameOver',
        segments: [
          { text: 'Road trip round complete!', pauseAfterMs: 500 },
          { text: top ? `${top.name} finishes on top with ${top.score} points.` : 'Great game everyone!', pauseAfterMs: 0 },
        ],
      };
    }
    if (!q) return null;

    if (state.phase === PHASES.QUESTION) {
      const letters = ['A', 'B', 'C', 'D'];
      const segments = [
        { text: `Question ${state.roundIndex + 1}. Category: ${q.category}.`, pauseAfterMs: 450 },
        { text: q.question, pauseAfterMs: 700 }, // Clear pause before options!
      ];
      if (Array.isArray(q.options)) {
        q.options.forEach((opt, i) => {
          segments.push({
            text: `${letters[i] || (i + 1)}: ${opt}.`,
            pauseAfterMs: i === q.options.length - 1 ? 0 : 420,
          });
        });
      }
      return {
        stinger: 'roundStart',
        segments,
      };
    }

    const answerText = Array.isArray(q.options) ? q.options[q.correctIndex] : '';
    const verdictLead = state.lastCorrect === true
      ? 'Nice job! You got it right.'
      : (state.lastCorrect === false ? 'Good try!' : 'Time is up!');
    return {
      stinger: state.lastCorrect ? 'correct' : 'reveal',
      segments: [
        { text: verdictLead, pauseAfterMs: 450 },
        { text: `The correct answer is ${answerText}.`, pauseAfterMs: 0 },
      ],
    };
  }

  return {
    id: 'trivia_car',
    name: 'Road Trip Trivia',
    PHASES,
    createInitialState,
    applyAction,
    projectPublic,
    projectPrivate,
    projectMc,
    getAudioCue,
  };
}));
