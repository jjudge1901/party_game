/* ============================================================
   Double J's Arcade — Isomorphic Out of Context Reducer (T7)
   Fill-in-the-blank party game plugin with rotating Judge or
   Crowd Vote modes, private hands, anonymized judging, and
   the universal JJ 2x bonus round mechanic. Pure state transitions!
   ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ArcadeGames = root.ArcadeGames || {};
    root.ArcadeGames.out_of_context = factory();
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const PHASES = Object.freeze({
    SUBMIT_CARDS: 'SUBMIT_CARDS',
    JUDGE_PICK: 'JUDGE_PICK',
    ROUND_REVEAL: 'ROUND_REVEAL',
    GAME_OVER: 'GAME_OVER',
  });

  const HAND_SIZE = 6;
  const SUBMIT_DURATION_MS = 45 * 1000;
  const JUDGE_DURATION_MS = 35 * 1000;
  const BASE_WIN_POINTS = 100;
  const BASE_VOTE_POINTS = 50;

  function computeDeadline(topology, durationMs, now) {
    if (topology === 'car_mode' || topology === 'pass_around') return null;
    return now + durationMs;
  }

  function cloneScores(seats) {
    const scores = {};
    for (const seat of seats) {
      scores[seat.seatId] = 0;
    }
    return scores;
  }

  function computeDoubleJRounds(totalRounds, explicitIndices) {
    if (Array.isArray(explicitIndices)) {
      return explicitIndices.filter((idx) => Number.isInteger(idx) && idx >= 0 && idx < totalRounds);
    }
    const rounds = [];
    if (totalRounds >= 5) {
      rounds.push(Math.floor(totalRounds / 2));
    }
    if (totalRounds >= 1) {
      const lastIdx = totalRounds - 1;
      if (!rounds.includes(lastIdx)) rounds.push(lastIdx);
    }
    return rounds;
  }

  // Deterministic FNV-1a hash used to shuffle anonymized submissions cleanly without Math.random in pure reducers
  function hashSeed(text) {
    let hash = 2166136261;
    const str = String(text || '');
    for (let i = 0; i < str.length; i += 1) {
      hash ^= str.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  }

  function fillPromptText(promptText, cardTexts) {
    const raw = String(promptText || '');
    const fills = Array.isArray(cardTexts) ? cardTexts : [];
    let idx = 0;
    let out = raw.replace(/___/g, () => {
      const val = fills[idx] != null ? String(fills[idx]) : '___';
      idx += 1;
      return val;
    });
    while (idx < fills.length) {
      out += ` ${String(fills[idx])}`;
      idx += 1;
    }
    return out;
  }

  function dealCards(deck, cursor, count) {
    if (!Array.isArray(deck) || deck.length === 0 || count <= 0) {
      return { cards: [], nextCursor: cursor };
    }
    const cards = [];
    let nextCursor = cursor;
    for (let i = 0; i < count; i += 1) {
      const card = deck[nextCursor % deck.length];
      cards.push({ id: card.id, text: card.text });
      nextCursor += 1;
    }
    return { cards, nextCursor };
  }

  function buildInitialHands(seats, deck) {
    const hands = {};
    let cursor = 0;
    for (const seat of seats) {
      const dealt = dealCards(deck, cursor, HAND_SIZE);
      hands[seat.seatId] = dealt.cards;
      cursor = dealt.nextCursor;
    }
    return { hands, deckCursor: cursor };
  }

  function replenishHands(state) {
    const nextHands = {};
    let cursor = state.deckCursor || 0;
    for (const seat of state.seats) {
      const existing = Array.isArray(state.hands[seat.seatId]) ? state.hands[seat.seatId].slice() : [];
      const needed = Math.max(0, HAND_SIZE - existing.length);
      const existingIds = new Set(existing.map((c) => c.id));
      let attempts = 0;
      const maxAttempts = Math.max(state.responseDeck.length * 2, needed + 1);
      while (existing.length < HAND_SIZE && attempts < maxAttempts && state.responseDeck.length > 0) {
        const candidate = state.responseDeck[cursor % state.responseDeck.length];
        cursor += 1;
        attempts += 1;
        if (existingIds.has(candidate.id) && state.responseDeck.length >= HAND_SIZE) {
          continue;
        }
        existing.push({ id: candidate.id, text: candidate.text });
        existingIds.add(candidate.id);
      }
      nextHands[seat.seatId] = existing;
    }
    return { hands: nextHands, deckCursor: cursor };
  }

  function currentPrompt(state) {
    return state.prompts[state.roundIndex] || null;
  }

  function currentJudgeSeat(state) {
    if (state.mode !== 'judge_pick' || state.seats.length === 0) return null;
    return state.seats[state.judgeIndex % state.seats.length];
  }

  function isDoubleJRound(state, roundIndex = state.roundIndex) {
    return Array.isArray(state.doubleJRounds) && state.doubleJRounds.includes(roundIndex);
  }

  function getSubmitterSeats(state) {
    if (state.mode === 'crowd_vote') return state.seats;
    const judge = currentJudgeSeat(state);
    if (!judge) return state.seats;
    return state.seats.filter((s) => s.seatId !== judge.seatId);
  }

  function createInitialState({
    seats = [],
    prompts = [],
    responses = [],
    mode = 'judge_pick',
    topology = 'living_room',
    tier = 'adult_standard',
    modifier = 'weird_wild',
    totalRounds = 5,
    doubleJRounds = null,
    submitDurationMs = SUBMIT_DURATION_MS,
    judgeDurationMs = JUDGE_DURATION_MS,
    now = Date.now(),
  }) {
    if (!Array.isArray(prompts) || prompts.length === 0) {
      throw new Error('Out of Context requires at least 1 prompt.');
    }
    if (!Array.isArray(responses) || responses.length < HAND_SIZE) {
      throw new Error(`Out of Context requires at least ${HAND_SIZE} response cards.`);
    }

    const cleanMode = mode === 'crowd_vote' ? 'crowd_vote' : 'judge_pick';
    const cleanSubmitMs = (typeof submitDurationMs === 'number' && Number.isFinite(submitDurationMs) && submitDurationMs > 0)
      ? submitDurationMs
      : SUBMIT_DURATION_MS;
    const cleanJudgeMs = (typeof judgeDurationMs === 'number' && Number.isFinite(judgeDurationMs) && judgeDurationMs > 0)
      ? judgeDurationMs
      : JUDGE_DURATION_MS;

    const roundLimit = Math.max(1, Math.min(Number(totalRounds) || 5, prompts.length));
    const selectedPrompts = prompts.slice(0, roundLimit).map((p) => ({
      id: p.id,
      text: p.text,
      pickCount: p.pickCount === 2 ? 2 : 1,
    }));
    const responseDeck = responses.map((r) => ({ id: r.id, text: r.text }));
    const activeSeats = seats.map((s) => ({
      seatId: s.seatId,
      name: s.name,
      emoji: s.emoji || '🃏',
      tier: s.tier || tier,
    }));

    const { hands, deckCursor } = buildInitialHands(activeSeats, responseDeck);
    const jjRounds = computeDoubleJRounds(selectedPrompts.length, doubleJRounds);

    return {
      gameId: 'out_of_context',
      phase: PHASES.SUBMIT_CARDS,
      mode: cleanMode,
      topology,
      tier,
      modifier,
      seats: activeSeats,
      prompts: selectedPrompts,
      responseDeck,
      deckCursor,
      hands,
      roundIndex: 0,
      totalRounds: selectedPrompts.length,
      doubleJRounds: jjRounds,
      judgeIndex: 0,
      submissions: {}, // { [seatId]: [{ id, text }, ...] }
      shuffledEntries: [], // [{ entryId, seatId, cards, filledText }] (seatId NEVER exposed until ROUND_REVEAL)
      crowdVotes: {}, // { [voterSeatId]: entryId }
      scores: cloneScores(activeSeats),
      roundSummary: null,
      submitDurationMs: cleanSubmitMs,
      judgeDurationMs: cleanJudgeMs,
      phaseStartedAt: now,
      phaseEndsAt: computeDeadline(topology, cleanSubmitMs, now),
      history: [],
    };
  }

  function transitionToJudgePick(state, now) {
    const prompt = currentPrompt(state);
    const seatIds = Object.keys(state.submissions);
    if (seatIds.length === 0) {
      return computeRoundReveal(state, null, now);
    }

    const rawEntries = seatIds.map((seatId) => {
      const cards = state.submissions[seatId] || [];
      const cardTexts = cards.map((c) => c.text);
      const sortKey = hashSeed(`${prompt ? prompt.id : 'r'}:${state.roundIndex}:${seatId}:${cardTexts.join('|')}`);
      return {
        seatId,
        cards,
        filledText: fillPromptText(prompt ? prompt.text : '', cardTexts),
        sortKey,
      };
    });

    rawEntries.sort((a, b) => a.sortKey - b.sortKey || a.seatId.localeCompare(b.seatId));

    const shuffledEntries = rawEntries.map((entry, idx) => ({
      entryId: `entry_${idx + 1}`,
      seatId: entry.seatId,
      cards: entry.cards,
      filledText: entry.filledText,
    }));

    return Object.assign({}, state, {
      phase: PHASES.JUDGE_PICK,
      shuffledEntries,
      crowdVotes: {},
      phaseStartedAt: now,
      phaseEndsAt: computeDeadline(state.topology, state.judgeDurationMs || JUDGE_DURATION_MS, now),
    });
  }

  function computeRoundReveal(state, winningEntryId, now) {
    const prompt = currentPrompt(state);
    const doubleJ = isDoubleJRound(state);
    const multiplier = doubleJ ? 2 : 1;
    const scores = Object.assign({}, state.scores);
    const roundPoints = {};
    const seatLookup = new Map(state.seats.map((s) => [s.seatId, s]));
    const judge = currentJudgeSeat(state);

    let winnerEntryIds = [];
    const voteCounts = {};

    if (state.shuffledEntries.length === 0) {
      winnerEntryIds = [];
    } else if (state.mode === 'crowd_vote') {
      for (const entry of state.shuffledEntries) {
        voteCounts[entry.entryId] = 0;
      }
      for (const votedId of Object.values(state.crowdVotes)) {
        if (Object.prototype.hasOwnProperty.call(voteCounts, votedId)) {
          voteCounts[votedId] += 1;
        }
      }
      let maxVotes = 0;
      for (const entry of state.shuffledEntries) {
        const v = voteCounts[entry.entryId] || 0;
        if (v > 0) {
          const votePts = v * BASE_VOTE_POINTS * multiplier;
          scores[entry.seatId] = (scores[entry.seatId] || 0) + votePts;
          roundPoints[entry.seatId] = (roundPoints[entry.seatId] || 0) + votePts;
        }
        if (v > maxVotes) {
          maxVotes = v;
          winnerEntryIds = [entry.entryId];
        } else if (v > 0 && v === maxVotes) {
          winnerEntryIds.push(entry.entryId);
        }
      }
      for (const winId of winnerEntryIds) {
        const winEntry = state.shuffledEntries.find((e) => e.entryId === winId);
        if (winEntry) {
          const winPts = BASE_WIN_POINTS * multiplier;
          scores[winEntry.seatId] = (scores[winEntry.seatId] || 0) + winPts;
          roundPoints[winEntry.seatId] = (roundPoints[winEntry.seatId] || 0) + winPts;
        }
      }
    } else {
      const picked = winningEntryId
        ? state.shuffledEntries.find((e) => e.entryId === winningEntryId)
        : state.shuffledEntries[0];
      if (picked) {
        winnerEntryIds = [picked.entryId];
        const winPts = BASE_WIN_POINTS * multiplier;
        scores[picked.seatId] = (scores[picked.seatId] || 0) + winPts;
        roundPoints[picked.seatId] = (roundPoints[picked.seatId] || 0) + winPts;
      }
    }

    const revealedEntries = state.shuffledEntries.map((e) => {
      const author = seatLookup.get(e.seatId);
      return {
        entryId: e.entryId,
        seatId: e.seatId,
        authorName: author ? author.name : 'Player',
        authorEmoji: author ? author.emoji : '🃏',
        cards: e.cards.map((c) => c.text),
        filledText: e.filledText,
        votes: voteCounts[e.entryId] || 0,
        isWinner: winnerEntryIds.includes(e.entryId),
      };
    });

    const winners = revealedEntries.filter((e) => e.isWinner);
    let headline = revealedEntries.length > 0
      ? 'No votes cast this round!'
      : 'No cards submitted this round!';
    if (winners.length === 1) {
      headline = doubleJ
        ? `JJ 2× WINNER: ${winners[0].authorName} (+${roundPoints[winners[0].seatId] || 0} pts)!`
        : `${winners[0].authorName} wins the round (+${roundPoints[winners[0].seatId] || 0} pts)!`;
    } else if (winners.length > 1) {
      const names = winners.map((w) => w.authorName).join(' & ');
      headline = doubleJ
        ? `JJ 2× TIE: ${names} split the bonus!`
        : `Crowd Tie: ${names} share the win!`;
    }

    const summary = {
      promptId: prompt ? prompt.id : null,
      promptText: prompt ? prompt.text : '',
      isDoubleJ: doubleJ,
      multiplier,
      judgeSeatId: judge ? judge.seatId : null,
      headline,
      winnerEntryIds,
      entries: revealedEntries,
      roundPoints,
    };

    return Object.assign({}, state, {
      phase: PHASES.ROUND_REVEAL,
      scores,
      roundSummary: summary,
      phaseStartedAt: now,
      phaseEndsAt: null,
      history: state.history.concat([summary]),
    });
  }

  function applyAction(state, action, now = Date.now()) {
    if (!state || !action || typeof action !== 'object') return state;

    if (action.type === 'SUBMIT_CARDS') {
      if (state.phase !== PHASES.SUBMIT_CARDS) return state;
      const seatId = action.seatId;
      const submitters = getSubmitterSeats(state);
      if (!submitters.some((s) => s.seatId === seatId)) return state;
      if (state.submissions[seatId]) return state; // Already submitted

      const prompt = currentPrompt(state);
      const requiredCount = prompt && prompt.pickCount === 2 ? 2 : 1;
      const rawCardIds = Array.isArray(action.cardIds)
        ? action.cardIds
        : (typeof action.cardId === 'string' ? [action.cardId] : []);
      if (rawCardIds.length !== requiredCount) return state;

      const uniqueIds = new Set(rawCardIds.filter((id) => typeof id === 'string' && id.length > 0));
      if (uniqueIds.size !== requiredCount) return state;

      const hand = Array.isArray(state.hands[seatId]) ? state.hands[seatId] : [];
      const chosenCards = [];
      for (const cid of rawCardIds) {
        const card = hand.find((c) => c.id === cid);
        if (!card) return state;
        chosenCards.push(card);
      }

      const remainingHand = hand.filter((c) => !uniqueIds.has(c.id));
      const nextHands = Object.assign({}, state.hands, { [seatId]: remainingHand });
      const nextSubmissions = Object.assign({}, state.submissions, { [seatId]: chosenCards });
      const updated = Object.assign({}, state, {
        hands: nextHands,
        submissions: nextSubmissions,
      });

      const allSubmitted = submitters.length > 0 && submitters.every((s) => Boolean(nextSubmissions[s.seatId]));
      if (allSubmitted) {
        return transitionToJudgePick(updated, now);
      }
      return updated;
    }

    if (action.type === 'PICK_WINNER') {
      if (state.phase !== PHASES.JUDGE_PICK || state.mode !== 'judge_pick') return state;
      const judge = currentJudgeSeat(state);
      if (!judge || action.seatId !== judge.seatId) return state;
      const entryId = typeof action.entryId === 'string' ? action.entryId : '';
      const valid = state.shuffledEntries.some((e) => e.entryId === entryId);
      if (!valid) return state;
      return computeRoundReveal(state, entryId, now);
    }

    if (action.type === 'VOTE_ENTRY') {
      if (state.phase !== PHASES.JUDGE_PICK || state.mode !== 'crowd_vote') return state;
      const voterId = action.seatId;
      if (!state.seats.some((s) => s.seatId === voterId)) return state;
      const entryId = typeof action.entryId === 'string' ? action.entryId : '';
      const entry = state.shuffledEntries.find((e) => e.entryId === entryId);
      if (!entry) return state;
      // Prevent self-voting in crowd_vote
      if (entry.seatId === voterId) return state;

      const nextVotes = Object.assign({}, state.crowdVotes, { [voterId]: entryId });
      const updated = Object.assign({}, state, { crowdVotes: nextVotes });
      const eligibleVoters = state.seats.filter((s) => (
        state.shuffledEntries.length > 1 || !state.shuffledEntries.some((e) => e.seatId === s.seatId)
      ));
      const allVoted = eligibleVoters.length > 0 && eligibleVoters.every((s) => Boolean(nextVotes[s.seatId]));
      if (allVoted) {
        return computeRoundReveal(updated, null, now);
      }
      return updated;
    }

    if (action.type === 'REVEAL_NOW' || action.type === 'TIMER_EXPIRED') {
      if (state.phase === PHASES.SUBMIT_CARDS) {
        return transitionToJudgePick(state, now);
      }
      if (state.phase === PHASES.JUDGE_PICK) {
        return computeRoundReveal(state, null, now);
      }
      return state;
    }

    if (action.type === 'NEXT_ROUND') {
      if (state.phase !== PHASES.ROUND_REVEAL) return state;
      const nextIdx = state.roundIndex + 1;
      if (nextIdx >= state.totalRounds) {
        return Object.assign({}, state, {
          phase: PHASES.GAME_OVER,
          phaseStartedAt: now,
          phaseEndsAt: null,
        });
      }
      const { hands, deckCursor } = replenishHands(state);
      return Object.assign({}, state, {
        phase: PHASES.SUBMIT_CARDS,
        roundIndex: nextIdx,
        judgeIndex: (state.judgeIndex + 1) % Math.max(1, state.seats.length),
        hands,
        deckCursor,
        submissions: {},
        shuffledEntries: [],
        crowdVotes: {},
        roundSummary: null,
        phaseStartedAt: now,
        phaseEndsAt: computeDeadline(state.topology, state.submitDurationMs || SUBMIT_DURATION_MS, now),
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
        score: state.scores[s.seatId] || 0,
      }))
      .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  }

  // Channel 1: Shared TV / Airport board — NEVER leaks hands or unrevealed submission authors!
  function projectPublic(state) {
    const prompt = currentPrompt(state);
    const judge = currentJudgeSeat(state);
    const submitters = getSubmitterSeats(state);
    const lockedSeatIds = Object.keys(state.submissions);
    const doubleJ = isDoubleJRound(state);

    const anonymizedEntries = state.phase === PHASES.JUDGE_PICK
      ? state.shuffledEntries.map((e) => ({
          entryId: e.entryId,
          cards: e.cards.map((c) => c.text),
          filledText: e.filledText,
        }))
      : null;

    return {
      gameId: state.gameId,
      phase: state.phase,
      mode: state.mode,
      topology: state.topology,
      tier: state.tier,
      modifier: state.modifier,
      roundNumber: state.roundIndex + 1,
      totalRounds: state.totalRounds,
      isDoubleJ: doubleJ,
      jjBanner: doubleJ ? 'JJ 2× BONUS ROUND!' : null,
      judgeSeat: judge ? { seatId: judge.seatId, name: judge.name, emoji: judge.emoji } : null,
      prompt: prompt
        ? { id: prompt.id, text: prompt.text, pickCount: prompt.pickCount }
        : null,
      lockedCount: lockedSeatIds.length,
      totalSubmitters: submitters.length,
      totalSeats: state.seats.length,
      lockedSeatIds,
      crowdVoteCount: Object.keys(state.crowdVotes).length,
      entries: anonymizedEntries,
      phaseEndsAt: state.phaseEndsAt || null,
      reveal: state.phase === PHASES.ROUND_REVEAL ? state.roundSummary : null,
      leaderboard: buildLeaderboard(state),
    };
  }

  // Channel 2: Per-player private phone state — sends ONLY this player's hand & enforces LOOK_UP lock
  function projectPrivate(state, seatId, precomputedBoard = null) {
    const prompt = currentPrompt(state);
    const judge = currentJudgeSeat(state);
    const isLivingRoom = state.topology === 'living_room';
    const doubleJ = isDoubleJRound(state);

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

    if (state.phase === PHASES.ROUND_REVEAL) {
      return {
        gameId: state.gameId,
        phase: state.phase,
        seatId,
        isDoubleJ: doubleJ,
        screenMode: isLivingRoom ? 'LOOK_UP' : 'REVEAL',
        message: isLivingRoom ? 'LOOK UP! See who won the round!' : (state.roundSummary ? state.roundSummary.headline : 'Round complete!'),
        myPointsEarned: (state.roundSummary && state.roundSummary.roundPoints && state.roundSummary.roundPoints[seatId]) || 0,
      };
    }

    if (state.phase === PHASES.JUDGE_PICK) {
      const isJudge = state.mode === 'judge_pick' && judge && judge.seatId === seatId;
      const hasVoted = Boolean(state.crowdVotes[seatId]);

      if (isJudge) {
        return {
          gameId: state.gameId,
          phase: state.phase,
          seatId,
          mode: state.mode,
          isDoubleJ: doubleJ,
          screenMode: 'JUDGE',
          instruction: doubleJ ? 'JJ 2× JUDGE! Pick the funniest fill-in!' : 'You are the Judge! Pick the funniest fill-in!',
          promptText: prompt ? prompt.text : '',
          entries: state.shuffledEntries.map((e) => ({
            entryId: e.entryId,
            cards: e.cards.map((c) => c.text),
            filledText: e.filledText,
            isOwn: false,
          })),
          phaseEndsAt: state.phaseEndsAt || null,
        };
      }

      if (state.mode === 'crowd_vote' && !hasVoted) {
        return {
          gameId: state.gameId,
          phase: state.phase,
          seatId,
          mode: state.mode,
          isDoubleJ: doubleJ,
          screenMode: 'JUDGE',
          instruction: doubleJ ? 'JJ 2× CROWD VOTE! Pick your favorite (not your own)!' : 'Vote for the funniest entry!',
          promptText: prompt ? prompt.text : '',
          entries: state.shuffledEntries.map((e) => ({
            entryId: e.entryId,
            cards: e.cards.map((c) => c.text),
            filledText: e.filledText,
            isOwn: e.seatId === seatId,
          })),
          phaseEndsAt: state.phaseEndsAt || null,
        };
      }

      return {
        gameId: state.gameId,
        phase: state.phase,
        seatId,
        isDoubleJ: doubleJ,
        screenMode: isLivingRoom ? 'LOOK_UP' : 'WAITING',
        message: state.mode === 'judge_pick' && judge
          ? `LOOK UP! ${judge.name} is judging the submissions.`
          : 'LOOK UP! Vote locked — waiting for the room.',
        phaseEndsAt: state.phaseEndsAt || null,
      };
    }

    // SUBMIT_CARDS phase
    const isJudge = state.mode === 'judge_pick' && judge && judge.seatId === seatId;
    if (isJudge) {
      return {
        gameId: state.gameId,
        phase: state.phase,
        seatId,
        isDoubleJ: doubleJ,
        isJudge: true,
        screenMode: isLivingRoom ? 'LOOK_UP' : 'WAITING',
        message: 'LOOK UP! You are the Judge this round — wait for players to submit.',
        phaseEndsAt: state.phaseEndsAt || null,
      };
    }

    const mySubmission = state.submissions[seatId] || null;
    if (mySubmission) {
      return {
        gameId: state.gameId,
        phase: state.phase,
        seatId,
        isDoubleJ: doubleJ,
        screenMode: isLivingRoom ? 'LOOK_UP' : 'WAITING',
        message: 'LOOK UP! Cards locked in — waiting for the room.',
        mySubmittedCards: mySubmission.map((c) => c.text),
        phaseEndsAt: state.phaseEndsAt || null,
      };
    }

    const pickCount = prompt && prompt.pickCount === 2 ? 2 : 1;
    const hand = Array.isArray(state.hands[seatId]) ? state.hands[seatId] : [];
    return {
      gameId: state.gameId,
      phase: state.phase,
      seatId,
      isDoubleJ: doubleJ,
      screenMode: 'INPUT',
      instruction: pickCount === 2
        ? (doubleJ ? 'JJ 2× ROUND! Pick 2 cards in order!' : 'Pick 2 cards in order to fill both blanks!')
        : (doubleJ ? 'JJ 2× ROUND! Pick your funniest card!' : 'Pick 1 card to complete the prompt!'),
      promptText: prompt ? prompt.text : '',
      pickCount,
      hand: hand.map((c) => ({ id: c.id, text: c.text })),
      phaseEndsAt: state.phaseEndsAt || null,
    };
  }

  // Channel 3: Host / MC controls only
  function projectMc(state) {
    const judge = currentJudgeSeat(state);
    const submitters = getSubmitterSeats(state);
    const canRevealNow = state.phase === PHASES.SUBMIT_CARDS || state.phase === PHASES.JUDGE_PICK;
    const canAdvance = state.phase === PHASES.ROUND_REVEAL;

    return {
      gameId: state.gameId,
      phase: state.phase,
      roundNumber: state.roundIndex + 1,
      totalRounds: state.totalRounds,
      isDoubleJ: isDoubleJRound(state),
      judgeSeat: judge ? { seatId: judge.seatId, name: judge.name, emoji: judge.emoji } : null,
      lockedCount: Object.keys(state.submissions).length,
      totalSubmitters: submitters.length,
      totalSeats: state.seats.length,
      canRevealNow,
      revealLabel: state.phase === PHASES.SUBMIT_CARDS ? 'Close Submissions' : 'Reveal Winner',
      canAdvance,
      canEndGame: state.phase !== PHASES.GAME_OVER,
      phaseEndsAt: state.phaseEndsAt || null,
      nextLabel: state.roundIndex + 1 >= state.totalRounds ? 'Show Final Results' : 'Next Prompt',
    };
  }

  function getAudioCue(state) {
    const prompt = currentPrompt(state);
    if (!prompt) return null;
    const doubleJ = isDoubleJRound(state);
    if (state.phase === PHASES.SUBMIT_CARDS) {
      const spokenPrompt = prompt.text.replace(/___/g, 'blank');
      return {
        stinger: doubleJ ? 'jjBonus' : 'roundStart',
        spokenText: `${doubleJ ? 'Double J two times bonus round! ' : ''}Round ${state.roundIndex + 1}. ${spokenPrompt}`,
      };
    }
    if (state.phase === PHASES.JUDGE_PICK) {
      return {
        stinger: 'reveal',
        spokenText: 'All cards are in! Time to judge the funniest Out of Context fill-in.',
      };
    }
    if (state.phase === PHASES.ROUND_REVEAL && state.roundSummary) {
      return {
        stinger: doubleJ ? 'jjBonus' : 'reveal',
        spokenText: state.roundSummary.headline,
      };
    }
    return { stinger: 'gameOver', spokenText: 'Game over! Check the leaderboard.' };
  }

  return {
    id: 'out_of_context',
    name: 'Out of Context',
    PHASES,
    HAND_SIZE,
    SUBMIT_DURATION_MS,
    JUDGE_DURATION_MS,
    BASE_WIN_POINTS,
    BASE_VOTE_POINTS,
    fillPromptText,
    createInitialState,
    applyAction,
    projectPublic,
    projectPrivate,
    projectMc,
    getAudioCue,
  };
}));
