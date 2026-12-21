/* ============================================================
   Double J's Arcade — Isomorphic "Don't Say It!" Reducer (T8)
   Team forbidden-word party game plugin with Watchdog Buzzer,
   Skip controls, strict 3-channel privacy isolation, and the
   universal JJ 2x Coin bonus mechanic. Pure state transitions!
   ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('../arcade-config'));
  } else {
    root.ArcadeGames = root.ArcadeGames || {};
    root.ArcadeGames.dont_say_it = factory(root.ArcadeConfig);
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (arcadeConfig) {
  'use strict';

  const PHASES = Object.freeze({
    TURN_READY: 'TURN_READY',
    TURN_ACTIVE: 'TURN_ACTIVE',
    TURN_SUMMARY: 'TURN_SUMMARY',
    GAME_OVER: 'GAME_OVER',
  });

  const DEFAULT_TURN_MS = 60 * 1000;
  const LIGHTNING_TURN_MS = 45 * 1000;
  const BASE_CORRECT_POINTS = 100;
  const BUZZ_OPPONENT_POINTS = 50;
  const DEFAULT_MAX_SKIPS = 3;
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

  function sanitizeMode(mode) {
    return mode === 'lightning_45' ? 'lightning_45' : 'classic_team';
  }

  function buildTeams(seats) {
    const teamA = { id: 'team_a', name: 'Team Gold', seatIds: [], score: 0, jjUsed: false };
    const teamB = { id: 'team_b', name: 'Team Cobalt', seatIds: [], score: 0, jjUsed: false };
    seats.forEach((seat, idx) => {
      if (idx % 2 === 0) teamA.seatIds.push(seat.seatId);
      else teamB.seatIds.push(seat.seatId);
    });
    return { team_a: teamA, team_b: teamB };
  }

  function createInitialState({
    seats = [],
    cards = [],
    mode = 'classic_team',
    topology = 'living_room',
    tier = 'adult_standard',
    modifier = 'classic',
    totalRounds = 5,
    turnDurationMs = undefined,
    now = Date.now(),
  }) {
    if (!Array.isArray(cards) || cards.length === 0) {
      throw new Error("Don't Say It! requires at least 1 card.");
    }
    if (!Array.isArray(seats) || seats.length < 2) {
      throw new Error("Don't Say It! requires at least 2 players.");
    }

    const cleanMode = sanitizeMode(mode);
    const defaultMs = cleanMode === 'lightning_45' ? LIGHTNING_TURN_MS : DEFAULT_TURN_MS;
    const cleanTurnMs = (typeof turnDurationMs === 'number' && Number.isFinite(turnDurationMs) && turnDurationMs > 0)
      ? turnDurationMs
      : defaultMs;
    const cleanRounds = normalizeTotalRounds(totalRounds);
    const totalTurns = cleanRounds * 2; // Equal turns for Team Gold and Team Cobalt

    const activeSeats = seats.map((s) => ({
      seatId: s.seatId,
      name: s.name,
      emoji: s.emoji || '🎮',
      tier: s.tier || tier,
    }));

    const teams = buildTeams(activeSeats);
    const scores = {};
    for (const s of activeSeats) scores[s.seatId] = 0;

    const maxSkips = tier === 'family_k5' ? null : DEFAULT_MAX_SKIPS;

    return {
      gameId: 'dont_say_it',
      phase: PHASES.TURN_READY,
      mode: cleanMode,
      topology,
      tier,
      modifier,
      seats: activeSeats,
      teams,
      scores,
      cards: cards.slice(),
      cardIndex: 0,
      turnIndex: 0,
      totalTurns,
      totalRounds: cleanRounds,
      teamTurnCounts: { team_a: 0, team_b: 0 },
      turnDurationMs: cleanTurnMs,
      maxSkips,
      skipsUsed: 0,
      jjActive: false,
      turnLog: [],
      lastEvent: null,
      phaseStartedAt: now,
      phaseEndsAt: null,
      history: [],
    };
  }

  function activeTeamId(state) {
    return state.turnIndex % 2 === 0 ? 'team_a' : 'team_b';
  }

  function opposingTeamId(state) {
    return activeTeamId(state) === 'team_a' ? 'team_b' : 'team_a';
  }

  function currentGiverSeat(state) {
    const teamId = activeTeamId(state);
    const team = state.teams[teamId];
    if (!team || team.seatIds.length === 0) return null;
    const turnNum = state.teamTurnCounts[teamId] || 0;
    const giverId = team.seatIds[turnNum % team.seatIds.length];
    return state.seats.find((s) => s.seatId === giverId) || null;
  }

  function currentCard(state) {
    if (!Array.isArray(state.cards) || state.cards.length === 0) return null;
    return state.cards[state.cardIndex % state.cards.length];
  }

  function isSeatOnTeam(state, seatId, teamId) {
    const team = state.teams[teamId];
    return Boolean(team && team.seatIds.includes(seatId));
  }

  function canSeatBuzz(state, seatId) {
    if (!seatId) return false;
    // In 3+ player games, any opposing team member is a Watchdog Buzzer.
    // In 2-player games, the opposing seat is guessing, so only the Clue Giver (self-buzz) or Host MC buzzes.
    if (state.seats.length >= 3) {
      return isSeatOnTeam(state, seatId, opposingTeamId(state));
    }
    const giver = currentGiverSeat(state);
    return Boolean(giver && giver.seatId === seatId);
  }

  function cloneTeams(teams) {
    return {
      team_a: Object.assign({}, teams.team_a, { seatIds: teams.team_a.seatIds.slice() }),
      team_b: Object.assign({}, teams.team_b, { seatIds: teams.team_b.seatIds.slice() }),
    };
  }

  function advanceCardAndRecord(state, outcome, now) {
    const card = currentCard(state);
    if (!card) return state;

    const aId = activeTeamId(state);
    const oId = opposingTeamId(state);
    const teams = cloneTeams(state.teams);
    const scores = Object.assign({}, state.scores);
    const giver = currentGiverSeat(state);

    let pointsDelta = 0;
    let skipsUsed = state.skipsUsed;
    let label = '';

    if (outcome === 'CORRECT') {
      pointsDelta = state.jjActive ? BASE_CORRECT_POINTS * 2 : BASE_CORRECT_POINTS;
      teams[aId].score += pointsDelta;
      // Credit Clue Giver & teammates on individual leaderboard
      for (const sid of teams[aId].seatIds) {
        scores[sid] = (scores[sid] || 0) + pointsDelta;
      }
      label = state.jjActive
        ? `JJ 2× GOT IT! +${pointsDelta} pts (${teams[aId].name})`
        : `GOT IT! +${pointsDelta} pts (${teams[aId].name})`;
    } else if (outcome === 'BUZZ') {
      pointsDelta = BUZZ_OPPONENT_POINTS;
      teams[oId].score += pointsDelta;
      for (const sid of teams[oId].seatIds) {
        scores[sid] = (scores[sid] || 0) + pointsDelta;
      }
      label = `BUZZED! +${pointsDelta} pts to ${teams[oId].name}`;
    } else if (outcome === 'SKIP') {
      skipsUsed += 1;
      label = 'SKIPPED';
    }

    const logEntry = {
      cardId: card.id,
      targetWord: card.targetWord,
      forbiddenWords: card.forbiddenWords.slice(),
      outcome,
      points: pointsDelta,
      jjActive: Boolean(state.jjActive && outcome === 'CORRECT'),
      giverSeatId: giver ? giver.seatId : null,
      at: now,
    };

    return Object.assign({}, state, {
      teams,
      scores,
      skipsUsed,
      cardIndex: (state.cardIndex + 1) % state.cards.length,
      turnLog: state.turnLog.concat([logEntry]),
      lastEvent: { type: outcome, label, at: now },
    });
  }

  function finishTurn(state, now) {
    const aId = activeTeamId(state);
    const giver = currentGiverSeat(state);
    const gotItCount = state.turnLog.filter((e) => e.outcome === 'CORRECT').length;
    const buzzCount = state.turnLog.filter((e) => e.outcome === 'BUZZ').length;
    const skipCount = state.turnLog.filter((e) => e.outcome === 'SKIP').length;
    const turnPoints = state.turnLog
      .filter((e) => e.outcome === 'CORRECT')
      .reduce((sum, e) => sum + e.points, 0);

    const summary = {
      turnIndex: state.turnIndex,
      roundNumber: Math.floor(state.turnIndex / 2) + 1,
      teamId: aId,
      teamName: state.teams[aId].name,
      giverSeatId: giver ? giver.seatId : null,
      giverName: giver ? giver.name : 'Player',
      jjActive: state.jjActive,
      gotItCount,
      buzzCount,
      skipCount,
      turnPoints,
      cards: state.turnLog.slice(),
    };

    return Object.assign({}, state, {
      phase: PHASES.TURN_SUMMARY,
      cardIndex: state.cards.length > 0 ? (state.cardIndex + 1) % state.cards.length : state.cardIndex,
      phaseStartedAt: now,
      phaseEndsAt: null,
      history: state.history.concat([summary]),
    });
  }

  function applyAction(state, action, now = Date.now()) {
    if (!state || !action || typeof action !== 'object') return state;

    const isHost = Boolean(action.isHost);
    const giver = currentGiverSeat(state);
    const isGiver = Boolean(giver && action.seatId && giver.seatId === action.seatId);

    if (action.type === 'ACTIVATE_JJ') {
      if (state.phase !== PHASES.TURN_READY && state.phase !== PHASES.TURN_ACTIVE) return state;
      if (!isHost && !isGiver) return state;
      const aId = activeTeamId(state);
      if (state.jjActive || state.teams[aId].jjUsed) return state;
      const teams = cloneTeams(state.teams);
      teams[aId].jjUsed = true;
      return Object.assign({}, state, {
        teams,
        jjActive: true,
        lastEvent: {
          type: 'ACTIVATE_JJ',
          label: `JJ 2× ACTIVATED! ${teams[aId].name} scores DOUBLE this turn!`,
          at: now,
        },
      });
    }

    if (action.type === 'START_TURN') {
      if (state.phase !== PHASES.TURN_READY) return state;
      if (!isHost && !isGiver) return state;
      const endsAt = state.topology === 'car_mode' ? null : now + state.turnDurationMs;
      return Object.assign({}, state, {
        phase: PHASES.TURN_ACTIVE,
        phaseStartedAt: now,
        phaseEndsAt: endsAt,
        lastEvent: null,
      });
    }

    if (action.type === 'CORRECT') {
      if (state.phase !== PHASES.TURN_ACTIVE) return state;
      if (!isHost && !isGiver) return state;
      return advanceCardAndRecord(state, 'CORRECT', now);
    }

    if (action.type === 'SKIP') {
      if (state.phase !== PHASES.TURN_ACTIVE) return state;
      if (!isHost && !isGiver) return state;
      if (state.maxSkips !== null && state.skipsUsed >= state.maxSkips) return state;
      return advanceCardAndRecord(state, 'SKIP', now);
    }

    if (action.type === 'BUZZ') {
      if (state.phase !== PHASES.TURN_ACTIVE) return state;
      if (!isHost && !canSeatBuzz(state, action.seatId)) return state;
      return advanceCardAndRecord(state, 'BUZZ', now);
    }

    if (action.type === 'END_TURN' || action.type === 'TIMER_EXPIRED') {
      if (state.phase !== PHASES.TURN_ACTIVE) return state;
      return finishTurn(state, now);
    }

    if (action.type === 'NEXT_TURN') {
      if (state.phase !== PHASES.TURN_SUMMARY) return state;
      const nextTurn = state.turnIndex + 1;
      if (nextTurn >= state.totalTurns) {
        return Object.assign({}, state, {
          phase: PHASES.GAME_OVER,
          phaseStartedAt: now,
          phaseEndsAt: null,
        });
      }
      const prevTeamId = activeTeamId(state);
      const nextCounts = Object.assign({}, state.teamTurnCounts, {
        [prevTeamId]: (state.teamTurnCounts[prevTeamId] || 0) + 1,
      });
      return Object.assign({}, state, {
        phase: PHASES.TURN_READY,
        turnIndex: nextTurn,
        teamTurnCounts: nextCounts,
        skipsUsed: 0,
        jjActive: false,
        turnLog: [],
        lastEvent: null,
        phaseStartedAt: now,
        phaseEndsAt: null,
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
    return state.seats
      .map((s) => ({
        seatId: s.seatId,
        name: s.name,
        emoji: s.emoji,
        teamId: isSeatOnTeam(state, s.seatId, 'team_a') ? 'team_a' : 'team_b',
        score: state.scores[s.seatId] || 0,
      }))
      .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  }

  function buildTeamSummary(state) {
    return [state.teams.team_a, state.teams.team_b].map((t) => ({
      id: t.id,
      name: t.name,
      score: t.score,
      jjAvailable: !t.jjUsed,
      seatIds: t.seatIds.slice(),
    }));
  }

  // Channel 1: Shared TV / Airport board — NEVER exposes active targetWord or forbiddenWords!
  function projectPublic(state) {
    const aId = activeTeamId(state);
    const giver = currentGiverSeat(state);
    const roundNumber = Math.min(state.totalRounds, Math.floor(state.turnIndex / 2) + 1);
    const gotItCount = state.turnLog.filter((e) => e.outcome === 'CORRECT').length;
    const buzzCount = state.turnLog.filter((e) => e.outcome === 'BUZZ').length;
    const skipCount = state.turnLog.filter((e) => e.outcome === 'SKIP').length;
    const lastSummary = state.phase === PHASES.TURN_SUMMARY && state.history.length > 0
      ? state.history[state.history.length - 1]
      : null;

    let winnerTeam = null;
    if (state.phase === PHASES.GAME_OVER) {
      if (state.teams.team_a.score > state.teams.team_b.score) winnerTeam = state.teams.team_a.name;
      else if (state.teams.team_b.score > state.teams.team_a.score) winnerTeam = state.teams.team_b.name;
      else winnerTeam = 'Tie Game!';
    }

    return {
      gameId: state.gameId,
      phase: state.phase,
      mode: state.mode,
      topology: state.topology,
      tier: state.tier,
      modifier: state.modifier,
      roundNumber,
      totalRounds: state.totalRounds,
      turnNumber: state.turnIndex + 1,
      totalTurns: state.totalTurns,
      activeTeamId: aId,
      activeTeamName: state.teams[aId].name,
      giverSeat: giver ? { seatId: giver.seatId, name: giver.name, emoji: giver.emoji } : null,
      teams: buildTeamSummary(state),
      jjActive: state.jjActive,
      skipsRemaining: state.maxSkips === null ? null : Math.max(0, state.maxSkips - state.skipsUsed),
      tally: { gotItCount, buzzCount, skipCount },
      lastEvent: state.lastEvent,
      phaseEndsAt: state.phaseEndsAt || null,
      turnSummary: lastSummary,
      winnerTeam,
      leaderboard: buildLeaderboard(state),
    };
  }

  // Channel 2: Per-player phone state — isolates Clue Giver & Watchdog card from Guessers!
  function projectPrivate(state, seatId, precomputedBoard = null) {
    const aId = activeTeamId(state);
    const myTeamId = isSeatOnTeam(state, seatId, 'team_a') ? 'team_a' : 'team_b';
    const myTeamName = state.teams[myTeamId].name;
    const giver = currentGiverSeat(state);
    const isGiver = Boolean(giver && giver.seatId === seatId);
    const isWatchdog = canSeatBuzz(state, seatId) && !isGiver;
    const isLivingRoom = state.topology === 'living_room';
    const card = currentCard(state);
    const skipsRemaining = state.maxSkips === null ? null : Math.max(0, state.maxSkips - state.skipsUsed);
    const canActivateJJ = Boolean(isGiver && !state.jjActive && !state.teams[aId].jjUsed);

    if (state.phase === PHASES.GAME_OVER) {
      const board = Array.isArray(precomputedBoard) ? precomputedBoard : buildLeaderboard(state);
      const rank = board.findIndex((entry) => entry.seatId === seatId) + 1;
      return {
        gameId: state.gameId,
        phase: state.phase,
        seatId,
        teamId: myTeamId,
        teamName: myTeamName,
        screenMode: isLivingRoom ? 'LOOK_UP' : 'SUMMARY',
        message: isLivingRoom ? 'LOOK UP! Final team standings are on the big screen!' : 'Game Over!',
        myScore: state.scores[seatId] || 0,
        myRank: rank || null,
      };
    }

    if (state.phase === PHASES.TURN_SUMMARY) {
      return {
        gameId: state.gameId,
        phase: state.phase,
        seatId,
        teamId: myTeamId,
        teamName: myTeamName,
        screenMode: isLivingRoom ? 'LOOK_UP' : 'SUMMARY',
        message: 'LOOK UP! Check the turn recap on the big screen!',
        myScore: state.scores[seatId] || 0,
      };
    }

    if (state.phase === PHASES.TURN_READY) {
      if (isGiver) {
        return {
          gameId: state.gameId,
          phase: state.phase,
          seatId,
          teamId: myTeamId,
          teamName: myTeamName,
          role: 'CLUE_GIVER',
          screenMode: 'CLUE_GIVER',
          instruction: `You're up for ${myTeamName}! Tap START TURN when your team is ready.`,
          canStartTurn: true,
          canActivateJJ,
          jjActive: state.jjActive,
          card: null, // Card stays hidden until timer starts
          skipsRemaining,
          phaseEndsAt: null,
        };
      }
      return {
        gameId: state.gameId,
        phase: state.phase,
        seatId,
        teamId: myTeamId,
        teamName: myTeamName,
        role: isWatchdog ? 'WATCHDOG' : 'GUESSER',
        screenMode: isLivingRoom ? 'LOOK_UP' : 'WAITING',
        message: isWatchdog
          ? `WATCHDOG READY! You will monitor ${giver ? giver.name : 'the Clue Giver'} for forbidden words.`
          : `LOOK UP! Get ready to guess clues from ${giver ? giver.name : 'your teammate'}!`,
        phaseEndsAt: null,
      };
    }

    // TURN_ACTIVE
    if (isGiver) {
      return {
        gameId: state.gameId,
        phase: state.phase,
        seatId,
        teamId: myTeamId,
        teamName: myTeamName,
        role: 'CLUE_GIVER',
        screenMode: 'CLUE_GIVER',
        instruction: "Describe the word — DON'T say any forbidden words!",
        canStartTurn: false,
        canCorrect: true,
        canSkip: skipsRemaining === null || skipsRemaining > 0,
        canSelfBuzz: state.seats.length === 2,
        canActivateJJ,
        jjActive: state.jjActive,
        skipsRemaining,
        card: card ? { id: card.id, targetWord: card.targetWord, forbiddenWords: card.forbiddenWords.slice() } : null,
        phaseEndsAt: state.phaseEndsAt || null,
      };
    }

    if (isWatchdog) {
      return {
        gameId: state.gameId,
        phase: state.phase,
        seatId,
        teamId: myTeamId,
        teamName: myTeamName,
        role: 'WATCHDOG',
        screenMode: 'BUZZER',
        instruction: `WATCHDOG! Tap BUZZ if ${giver ? giver.name : 'the Clue Giver'} says a forbidden word!`,
        canBuzz: true,
        jjActive: state.jjActive,
        card: card ? { id: card.id, targetWord: card.targetWord, forbiddenWords: card.forbiddenWords.slice() } : null,
        phaseEndsAt: state.phaseEndsAt || null,
      };
    }

    // Active-team Guesser — NEVER receives targetWord or forbiddenWords
    return {
      gameId: state.gameId,
      phase: state.phase,
      seatId,
      teamId: myTeamId,
      teamName: myTeamName,
      role: 'GUESSER',
      screenMode: isLivingRoom ? 'LOOK_UP' : 'GUESSER',
      message: `LOOK UP! Shout your guesses to ${giver ? giver.name : 'your teammate'}!`,
      jjActive: state.jjActive,
      phaseEndsAt: state.phaseEndsAt || null,
    };
  }

  // Channel 3: Host / MC controls only
  function projectMc(state) {
    const aId = activeTeamId(state);
    const card = state.phase === PHASES.TURN_ACTIVE ? currentCard(state) : null;
    const skipsRemaining = state.maxSkips === null ? null : Math.max(0, state.maxSkips - state.skipsUsed);

    return {
      gameId: state.gameId,
      phase: state.phase,
      roundNumber: Math.min(state.totalRounds, Math.floor(state.turnIndex / 2) + 1),
      totalRounds: state.totalRounds,
      turnNumber: state.turnIndex + 1,
      totalTurns: state.totalTurns,
      activeTeamName: state.teams[aId].name,
      jjActive: state.jjActive,
      canActivateJJ: (state.phase === PHASES.TURN_READY || state.phase === PHASES.TURN_ACTIVE) && !state.jjActive && !state.teams[aId].jjUsed,
      canStartTurn: state.phase === PHASES.TURN_READY,
      canCorrect: state.phase === PHASES.TURN_ACTIVE,
      canBuzz: state.phase === PHASES.TURN_ACTIVE,
      canSkip: state.phase === PHASES.TURN_ACTIVE && (skipsRemaining === null || skipsRemaining > 0),
      canEndTurn: state.phase === PHASES.TURN_ACTIVE,
      canAdvance: state.phase === PHASES.TURN_SUMMARY,
      canEndGame: state.phase !== PHASES.GAME_OVER,
      phaseEndsAt: state.phaseEndsAt || null,
      currentCard: card ? { id: card.id, targetWord: card.targetWord, forbiddenWords: card.forbiddenWords.slice() } : null,
      nextLabel: state.turnIndex + 1 >= state.totalTurns ? 'Show Final Results' : 'Next Team Turn',
    };
  }

  function getAudioCue(state) {
    const giver = currentGiverSeat(state);
    const team = state.teams[activeTeamId(state)];
    if (state.phase === PHASES.TURN_READY) {
      return {
        stinger: 'roundStart',
        spokenText: `${team.name} is up! ${giver ? giver.name : 'Clue Giver'}, check your phone and start the clock.`,
      };
    }
    if (state.phase === PHASES.TURN_SUMMARY && state.history.length > 0) {
      const last = state.history[state.history.length - 1];
      return {
        stinger: 'reveal',
        spokenText: `Time's up! ${last.teamName} scored ${last.gotItCount} cards for ${last.turnPoints} points.`,
      };
    }
    if (state.phase === PHASES.GAME_OVER) {
      return { stinger: 'gameOver', spokenText: "Don't Say It is over! Check the final team scores." };
    }
    return null;
  }

  return {
    id: 'dont_say_it',
    name: "Don't Say It!",
    ALLOWED_ROUNDS,
    normalizeTotalRounds,
    sanitizeMode,
    PHASES,
    DEFAULT_TURN_MS,
    LIGHTNING_TURN_MS,
    BASE_CORRECT_POINTS,
    BUZZ_OPPONENT_POINTS,
    DEFAULT_MAX_SKIPS,
    createInitialState,
    applyAction,
    projectPublic,
    projectPrivate,
    projectMc,
    getAudioCue,
  };
}));
