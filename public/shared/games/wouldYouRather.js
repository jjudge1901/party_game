/* ============================================================
   GameArcade — Isomorphic Would You Rather Reducer
   Shared identically by Node server (RoomManager) and browser
   offline Car Mode runner (Slice 4). Pure state transitions!
   ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('../arcade-config'));
  } else {
    root.ArcadeGames = root.ArcadeGames || {};
    root.ArcadeGames.would_you_rather = factory(root.ArcadeConfig || null);
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (arcadeConfig) {
  'use strict';

  const PHASES = Object.freeze({
    PROMPT_VOTE: 'PROMPT_VOTE',
    REVEAL_DEBATE: 'REVEAL_DEBATE',
    GAME_OVER: 'GAME_OVER',
  });

  const VOTE_DURATION_MS = 30 * 1000;
  const ALLOWED_ROUNDS = (arcadeConfig && arcadeConfig.ALLOWED_ROUNDS) || Object.freeze([3, 5, 7]);

  function normalizeTotalRounds(totalRounds) {
    if (arcadeConfig && typeof arcadeConfig.sanitizeRounds === 'function') {
      return arcadeConfig.sanitizeRounds(totalRounds, 5);
    }
    const n = Number(totalRounds);
    if (!Number.isFinite(n)) return 5;
    if (n <= 3) return 3;
    if (n >= 7) return 7;
    return 5;
  }

  const computeVoteDeadline = (arcadeConfig && arcadeConfig.computePhaseDeadline) || function (topology, voteDurationMs, now) {
    if (topology === 'car_mode' || topology === 'pass_around') return null;
    return now + voteDurationMs;
  };

  function cloneScores(seats) {
    const scores = {};
    for (const seat of seats) {
      scores[seat.seatId] = 0;
    }
    return scores;
  }

  function createInitialState({
    seats = [],
    prompts = [],
    mode = 'split_vote',
    topology = 'living_room',
    tier = 'adult_standard',
    modifier = 'classic',
    totalRounds = 5,
    voteDurationMs = VOTE_DURATION_MS,
    now = Date.now(),
  }) {
    if (!Array.isArray(prompts) || prompts.length === 0) {
      throw new Error('Would You Rather requires at least 1 prompt.');
    }
    const cleanMode = mode === 'predict_spotlight' ? 'predict_spotlight' : 'split_vote';
    const cleanVoteMs = (typeof voteDurationMs === 'number' && Number.isFinite(voteDurationMs) && voteDurationMs > 0)
      ? voteDurationMs
      : VOTE_DURATION_MS;
    const roundLimit = Math.max(1, Math.min(normalizeTotalRounds(totalRounds), prompts.length));
    const selectedPrompts = prompts.slice(0, roundLimit);
    const activeSeats = seats.map((s) => ({
      seatId: s.seatId,
      name: s.name,
      emoji: s.emoji || '🎮',
      tier: s.tier || tier,
    }));

    return {
      gameId: 'would_you_rather',
      phase: PHASES.PROMPT_VOTE,
      mode: cleanMode,
      topology,
      tier,
      modifier,
      seats: activeSeats,
      prompts: selectedPrompts,
      roundIndex: 0,
      totalRounds: selectedPrompts.length,
      spotlightIndex: 0,
      votes: {}, // { [seatId]: 'A' | 'B' }
      scores: cloneScores(activeSeats),
      roundSummary: null,
      voteDurationMs: cleanVoteMs,
      phaseStartedAt: now,
      phaseEndsAt: computeVoteDeadline(topology, cleanVoteMs, now),
      history: [],
    };
  }

  function currentPrompt(state) {
    return state.prompts[state.roundIndex] || null;
  }

  function currentSpotlightSeat(state) {
    if (state.mode !== 'predict_spotlight' || state.seats.length === 0) return null;
    return state.seats[state.spotlightIndex % state.seats.length];
  }

  function isJjBonusRound(state) {
    if (!state) return false;
    const prompt = currentPrompt(state);
    if (prompt && prompt.isJjBonus) return true;
    return state.totalRounds >= 3 && state.roundIndex === state.totalRounds - 1;
  }

  function computeReveal(state, now) {
    const prompt = currentPrompt(state);
    const votesA = [];
    const votesB = [];
    const scores = Object.assign({}, state.scores);
    const jjBonus = isJjBonusRound(state);
    const mult = jjBonus ? 2 : 1;

    for (const seat of state.seats) {
      const choice = state.votes[seat.seatId];
      if (choice === 'A') votesA.push(seat.seatId);
      else if (choice === 'B') votesB.push(seat.seatId);
    }

    const totalVotes = votesA.length + votesB.length;
    const pctA = totalVotes > 0 ? Math.round((votesA.length / totalVotes) * 100) : 0;
    const pctB = totalVotes > 0 ? 100 - pctA : 0;
    const roundPoints = {};

    const spotlightSeat = currentSpotlightSeat(state);
    let headline = 'Room Split!';

    if (state.mode === 'predict_spotlight' && spotlightSeat) {
      const spotlightPick = state.votes[spotlightSeat.seatId] || null;
      if (!spotlightPick) {
        headline = `${spotlightSeat.name} skipped — no prediction points!`;
      } else {
        let correctCount = 0;
        for (const seat of state.seats) {
          if (seat.seatId === spotlightSeat.seatId) continue;
          if (state.votes[seat.seatId] === spotlightPick) {
            const pts = 100 * mult;
            scores[seat.seatId] = (scores[seat.seatId] || 0) + pts;
            roundPoints[seat.seatId] = pts;
            correctCount += 1;
          }
        }
        if (correctCount > 0) {
          const pts = 50 * mult;
          scores[spotlightSeat.seatId] = (scores[spotlightSeat.seatId] || 0) + pts;
          roundPoints[spotlightSeat.seatId] = pts;
        }
        headline = `${spotlightSeat.name} picked Option ${spotlightPick}! (${correctCount} guessed right)`;
      }
    } else {
      if (votesA.length === votesB.length && totalVotes > 0) {
        headline = '50 / 50 Deadlock — Debate Time!';
        for (const seat of state.seats) {
          if (state.votes[seat.seatId]) {
            const pts = 50 * mult;
            scores[seat.seatId] = (scores[seat.seatId] || 0) + pts;
            roundPoints[seat.seatId] = pts;
          }
        }
      } else if (totalVotes > 0) {
        const majority = votesA.length > votesB.length ? 'A' : 'B';
        const minority = majority === 'A' ? 'B' : 'A';
        const minorityCount = minority === 'A' ? votesA.length : votesB.length;
        headline = minorityCount === 0
          ? `Unanimous Option ${majority}!`
          : `Option ${majority} wins the room (${majority === 'A' ? pctA : pctB}%)!`;
        for (const seat of state.seats) {
          if (state.votes[seat.seatId] === majority) {
            const pts = 50 * mult;
            scores[seat.seatId] = (scores[seat.seatId] || 0) + pts;
            roundPoints[seat.seatId] = pts;
          } else if (state.votes[seat.seatId] === minority) {
            const pts = 25 * mult;
            scores[seat.seatId] = (scores[seat.seatId] || 0) + pts;
            roundPoints[seat.seatId] = pts;
          }
        }
      } else {
        headline = 'No votes locked in!';
      }
    }

    const summary = {
      promptId: prompt.id,
      headline,
      votesA,
      votesB,
      pctA,
      pctB,
      spotlightSeatId: spotlightSeat ? spotlightSeat.seatId : null,
      spotlightPick: spotlightSeat ? (state.votes[spotlightSeat.seatId] || null) : null,
      isJjBonusRound: jjBonus,
      multiplier: mult,
      roundPoints,
      debatePrompt: prompt.debateTip || 'Defend your pick! You have 30 seconds.',
    };

    return Object.assign({}, state, {
      phase: PHASES.REVEAL_DEBATE,
      scores,
      roundSummary: summary,
      phaseStartedAt: now,
      phaseEndsAt: null,
      history: state.history.concat([summary]),
    });
  }

  function applyAction(state, action, now = Date.now()) {
    if (!state || !action || typeof action !== 'object') return state;

    if (action.type === 'VOTE') {
      if (state.phase !== PHASES.PROMPT_VOTE) return state;
      const choice = action.choice === 'A' ? 'A' : (action.choice === 'B' ? 'B' : null);
      if (!choice) return state;
      const isValidSeat = state.seats.some((s) => s.seatId === action.seatId);
      if (!isValidSeat) return state;

      const nextVotes = Object.assign({}, state.votes, { [action.seatId]: choice });
      const updated = Object.assign({}, state, { votes: nextVotes });

      const allVoted = updated.seats.length > 0 && updated.seats.every((s) => Boolean(nextVotes[s.seatId]));
      if (allVoted) {
        return computeReveal(updated, now);
      }
      return updated;
    }

    if (action.type === 'REVEAL_NOW' || action.type === 'TIMER_EXPIRED') {
      if (state.phase === PHASES.PROMPT_VOTE) {
        return computeReveal(state, now);
      }
      return state;
    }

    if (action.type === 'NEXT_ROUND') {
      if (state.phase !== PHASES.REVEAL_DEBATE) return state;
      const nextIdx = state.roundIndex + 1;
      if (nextIdx >= state.totalRounds) {
        return Object.assign({}, state, {
          phase: PHASES.GAME_OVER,
          phaseStartedAt: now,
          phaseEndsAt: null,
        });
      }
      const voteMs = state.voteDurationMs || VOTE_DURATION_MS;
      return Object.assign({}, state, {
        phase: PHASES.PROMPT_VOTE,
        roundIndex: nextIdx,
        spotlightIndex: (state.spotlightIndex + 1) % Math.max(1, state.seats.length),
        votes: {},
        roundSummary: null,
        phaseStartedAt: now,
        phaseEndsAt: computeVoteDeadline(state.topology, voteMs, now),
      });
    }

    if (action.type === 'END_GAME') {
      return Object.assign({}, state, {
        phase: PHASES.GAME_OVER,
        phaseStartedAt: now,
        phaseEndsAt: null,
      });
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

  // Channel 1: Shared TV / Airport board — NEVER exposes unrevealed votes!
  function projectPublic(state) {
    const prompt = currentPrompt(state);
    const spotlight = currentSpotlightSeat(state);
    const lockedSeatIds = Object.keys(state.votes);

    return {
      gameId: state.gameId,
      phase: state.phase,
      mode: state.mode,
      topology: state.topology,
      tier: state.tier,
      modifier: state.modifier,
      roundNumber: state.roundIndex + 1,
      totalRounds: state.totalRounds,
      isJjBonusRound: isJjBonusRound(state),
      spotlightSeat: spotlight ? { seatId: spotlight.seatId, name: spotlight.name, emoji: spotlight.emoji } : null,
      prompt: prompt
        ? {
            id: prompt.id,
            category: prompt.category || 'Dilemma',
            optionA: prompt.optionA,
            optionB: prompt.optionB,
          }
        : null,
      lockedCount: lockedSeatIds.length,
      totalSeats: state.seats.length,
      lockedSeatIds,
      phaseEndsAt: state.phaseEndsAt || null,
      reveal: state.phase === PHASES.REVEAL_DEBATE ? state.roundSummary : null,
      leaderboard: buildLeaderboard(state),
    };
  }

  // Channel 2: Per-player phone state — enforces "LOOK UP!" blackout in Living Room mode
  function projectPrivate(state, seatId, precomputedBoard = null) {
    const prompt = currentPrompt(state);
    const spotlight = currentSpotlightSeat(state);
    const myVote = state.votes[seatId] || null;
    const isLivingRoom = state.topology === 'living_room';

    if (state.phase === PHASES.GAME_OVER) {
      const board = Array.isArray(precomputedBoard) ? precomputedBoard : buildLeaderboard(state);
      const rank = board.findIndex((entry) => entry.seatId === seatId) + 1;
      return {
        gameId: state.gameId,
        phase: state.phase,
        seatId,
        screenMode: isLivingRoom ? 'LOOK_UP' : 'SUMMARY',
        message: isLivingRoom ? 'LOOK UP! Final standings are on the big screen!' : 'Game Over!',
        myScore: state.scores[seatId] || 0,
        myRank: rank || null,
      };
    }

    if (state.phase === PHASES.REVEAL_DEBATE) {
      return {
        gameId: state.gameId,
        phase: state.phase,
        seatId,
        screenMode: isLivingRoom ? 'LOOK_UP' : 'REVEAL',
        message: 'LOOK UP! Debate the room split!',
        myVote,
        myPointsEarned: (state.roundSummary && state.roundSummary.roundPoints && state.roundSummary.roundPoints[seatId]) || 0,
      };
    }

    // PROMPT_VOTE phase
    if (myVote) {
      return {
        gameId: state.gameId,
        phase: state.phase,
        seatId,
        screenMode: isLivingRoom ? 'LOOK_UP' : 'WAITING',
        message: 'LOOK UP! Vote locked in — waiting for the rest of the room.',
        myVote,
        phaseEndsAt: state.phaseEndsAt || null,
      };
    }

    const isSpotlight = Boolean(spotlight && spotlight.seatId === seatId);
    let instruction = 'Tap your choice!';
    if (state.mode === 'predict_spotlight' && spotlight) {
      instruction = isSpotlight
        ? 'You are in the SPOTLIGHT! Pick honestly.'
        : `Predict what ${spotlight.name} will pick!`;
    }

    return {
      gameId: state.gameId,
      phase: state.phase,
      seatId,
      screenMode: 'INPUT',
      instruction,
      isSpotlight,
      optionA: prompt ? prompt.optionA : '',
      optionB: prompt ? prompt.optionB : '',
      myVote: null,
      phaseEndsAt: state.phaseEndsAt || null,
    };
  }

  // Channel 3: Host / MC controls only
  function projectMc(state) {
    const canRevealNow = state.phase === PHASES.PROMPT_VOTE;
    const canAdvance = state.phase === PHASES.REVEAL_DEBATE;
    const lockedCount = Object.keys(state.votes).length;

    return {
      gameId: state.gameId,
      phase: state.phase,
      roundNumber: state.roundIndex + 1,
      totalRounds: state.totalRounds,
      isJjBonusRound: isJjBonusRound(state),
      lockedCount,
      totalSeats: state.seats.length,
      canRevealNow,
      canAdvance,
      canEndGame: state.phase !== PHASES.GAME_OVER,
      phaseEndsAt: state.phaseEndsAt || null,
      nextLabel: state.roundIndex + 1 >= state.totalRounds ? 'Show Final Results' : 'Next Dilemma',
    };
  }

  // Audio cue helper for Slice 4 Car Mode speechSynthesis pacing
  function getAudioCue(state) {
    const prompt = currentPrompt(state);
    if (!prompt) return null;
    if (state.phase === PHASES.PROMPT_VOTE) {
      return {
        stinger: 'roundStart',
        spokenText: `Round ${state.roundIndex + 1}. Would you rather: Option A, ${prompt.optionA}. Or Option B, ${prompt.optionB}?`,
      };
    }
    if (state.phase === PHASES.REVEAL_DEBATE && state.roundSummary) {
      return {
        stinger: 'reveal',
        spokenText: `${state.roundSummary.headline} ${state.roundSummary.debatePrompt}`,
      };
    }
    return { stinger: 'gameOver', spokenText: 'Game over! Check the leaderboard.' };
  }

  return {
    id: 'would_you_rather',
    name: 'Split Decision',
    ALLOWED_ROUNDS,
    normalizeTotalRounds,
    PHASES,
    VOTE_DURATION_MS,
    createInitialState,
    applyAction,
    projectPublic,
    projectPrivate,
    projectMc,
    getAudioCue,
  };
}));
