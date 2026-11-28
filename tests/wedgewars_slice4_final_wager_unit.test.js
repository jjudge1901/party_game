'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const shared = require('../public/shared/socket-helpers');
const { EVENTS, GAME_STATES, FINAL_WAGER_CONFIG, CATEGORIES } = shared;
const FinalWagerController = require('../server/finalWager');
const geminiClient = require('../server/geminiClient');

function createMockSocket(id) {
  const emitted = [];
  return {
    id,
    emitted,
    emit(event, data) {
      emitted.push({ event, data });
    },
    last(event) {
      for (let i = emitted.length - 1; i >= 0; i--) {
        if (emitted[i].event === event) return emitted[i].data;
      }
      return null;
    },
    all(event) {
      return emitted.filter((e) => e.event === event).map((e) => e.data);
    },
  };
}

function createMockGameManager(opts = {}) {
  const hostSocket = createMockSocket('host');
  const players = new Map();
  for (const spec of (opts.players || [])) {
    const sock = createMockSocket(spec.id);
    const wedges = { ...(spec.wedges || {}) };
    const wedgeColors = CATEGORIES.filter((c) => wedges[c.id]).map((c) => ({
      color: c.color,
      categoryId: c.id,
      categoryName: c.name,
    }));
    players.set(spec.id, {
      id: spec.id,
      name: spec.name,
      emoji: spec.emoji || '🎮',
      socket: sock,
      score: spec.score ?? 0,
      wedges,
      wedgeColors,
      disconnected: Boolean(spec.disconnected),
    });
  }

  const scheduledTimers = [];
  let endgameCalls = 0;

  const gm = {
    hostSocket,
    players,
    state: GAME_STATES.ROUND_RESULTS,
    difficulty: opts.difficulty || 'Standard',
    testMode: opts.testMode !== undefined ? opts.testMode : true,
    offlineFallbackActive: Boolean(opts.offlineFallbackActive),
    endgameType: opts.endgameType || 'highestScore',
    usedQuestions: new Set(),
    usedQuestionHints: [],
    customTopic: '',
    isPaused: false,
    timer: null,
    timerEndTime: null,
    timerCallback: null,
    finalWagerCompleted: false,
    scheduledTimers,
    get endgameCalls() {
      return endgameCalls;
    },
    _emitToHost(event, data) {
      if (this.hostSocket) this.hostSocket.emit(event, data);
    },
    _getScoreboard() {
      return Array.from(this.players.values())
        .map((p) => ({
          id: p.id,
          name: p.name,
          emoji: p.emoji,
          score: p.score,
          wedges: { ...p.wedges },
          wedgeColors: p.wedgeColors,
        }))
        .sort((a, b) => b.score - a.score);
    },
    _scheduleTimer(delayMs, cb) {
      this._clearTimer();
      this.timerEndTime = Date.now() + delayMs;
      this.timerCallback = cb;
      this.timer = { delayMs, cb, cleared: false };
      scheduledTimers.push(this.timer);
    },
    _clearTimer() {
      if (this.timer) {
        this.timer.cleared = true;
        this.timer = null;
      }
      this.timerEndTime = null;
      this.timerCallback = null;
    },
    _getRemainingTimerSeconds(fallback = 0) {
      if (this.timerEndTime) {
        return Math.max(1, Math.ceil((this.timerEndTime - Date.now()) / 1000));
      }
      return fallback;
    },
    startEndgame() {
      endgameCalls += 1;
      this.state = GAME_STATES.ENDGAME;
    },
  };

  return gm;
}

test('Shared constants: Final Wager states, events, and FINAL_WAGER_CONFIG exported from socket-helpers.js', () => {
  assert.equal(GAME_STATES.FINAL_WAGER_STAKE, 'FINAL_WAGER_STAKE');
  assert.equal(GAME_STATES.FINAL_WAGER_QUESTION, 'FINAL_WAGER_QUESTION');
  assert.equal(GAME_STATES.FINAL_WAGER_REVEAL, 'FINAL_WAGER_REVEAL');

  assert.equal(EVENTS.GAME_FINAL_WAGER_STAKE, 'game:finalWagerStake');
  assert.equal(EVENTS.GAME_FINAL_WAGER_QUESTION, 'game:finalWagerQuestion');
  assert.equal(EVENTS.GAME_FINAL_WAGER_REVEAL, 'game:finalWagerReveal');
  assert.equal(EVENTS.PLAYER_WAGER, 'player:wager');
  assert.equal(EVENTS.PLAYER_FINAL_ANSWER, 'player:finalAnswer');
  assert.equal(EVENTS.HOST_FINAL_OVERRIDE, 'host:finalOverride');

  assert.deepEqual(FINAL_WAGER_CONFIG, {
    stakeSeconds: 20,
    questionSeconds: 30,
    revealMs: 10000,
    overrideExtendMs: 6000,
    comebackFloor: 200,
    finaleWedgeThresholdRatio: 0.5,
  });
});

test('Wager clamping (negative, above max, NaN, float) and 200-pt comeback floor for 0-pt and 50-pt players', async () => {
  const gm = createMockGameManager({
    players: [
      { id: 'p0', name: 'Zero', score: 0 },
      { id: 'p50', name: 'Fifty', score: 50 },
      { id: 'p500', name: 'FiveHundred', score: 500 },
      { id: 'pNeg', name: 'NegAttempt', score: 300 },
      { id: 'pNaN', name: 'BadInput', score: 400 },
    ],
  });
  const fw = new FinalWagerController(gm);
  await fw.startStake();

  assert.equal(gm.state, GAME_STATES.FINAL_WAGER_STAKE);
  assert.equal(fw.maxWagers.get('p0'), 200, '0-pt player gets 200-pt comeback floor');
  assert.equal(fw.maxWagers.get('p50'), 200, '50-pt player gets 200-pt comeback floor');
  assert.equal(fw.maxWagers.get('p500'), 500, '500-pt player can wager up to 500');

  // Verify per-player payloads include maxWager & minWager
  assert.equal(gm.players.get('p0').socket.last(EVENTS.GAME_FINAL_WAGER_STAKE).maxWager, 200);
  assert.equal(gm.players.get('p50').socket.last(EVENTS.GAME_FINAL_WAGER_STAKE).maxWager, 200);
  assert.equal(gm.players.get('p500').socket.last(EVENTS.GAME_FINAL_WAGER_STAKE).maxWager, 500);

  // Clamp above maxWager
  fw.submitWager('p0', 999);
  assert.equal(fw.wagers.get('p0'), 200);

  // Duplicate submission is ignored idempotently
  fw.submitWager('p0', 10);
  assert.equal(fw.wagers.get('p0'), 200);

  // Float floored cleanly
  fw.submitWager('p50', 150.9);
  assert.equal(fw.wagers.get('p50'), 150);

  // Negative clamped to 0
  fw.submitWager('pNeg', -250);
  assert.equal(fw.wagers.get('pNeg'), 0);

  // NaN / invalid -> 0
  fw.submitWager('pNaN', 'not-a-number');
  assert.equal(fw.wagers.get('pNaN'), 0);

  // Last player locks in -> auto-transitions to FINAL_WAGER_QUESTION
  fw.submitWager('p500', 500);
  assert.equal(fw.wagers.get('p500'), 500);
  assert.equal(gm.state, GAME_STATES.FINAL_WAGER_QUESTION);
});

test('Unsubmitted wager defaults to 0, endgameType is revealed at STAKE, and secret wagers are hidden on TV during QUESTION', async () => {
  const gm = createMockGameManager({
    endgameType: 'classicTP',
    players: [
      { id: 'p1', name: 'Alice', score: 400 },
      { id: 'p2', name: 'Bob', score: 150 },
    ],
  });
  const fw = new FinalWagerController(gm);
  await fw.startStake();

  const hostStake = gm.hostSocket.last(EVENTS.GAME_FINAL_WAGER_STAKE);
  assert.equal(hostStake.endgameType, 'classicTP');
  assert.match(hostStake.endgameLabel, /Classic Trivial Pursuit/i);
  assert.ok(hostStake.finaleWedgeNote.length > 0, 'classicTP reveals Finale Wedge note during STAKE');

  const p1Stake = gm.players.get('p1').socket.last(EVENTS.GAME_FINAL_WAGER_STAKE);
  assert.equal(p1Stake.endgameType, 'classicTP');
  assert.equal(p1Stake.yourScore, 400);
  assert.equal(p1Stake.maxWager, 400);

  // Only p1 submits a wager; p2 times out
  fw.submitWager('p1', 350);
  assert.equal(gm.state, GAME_STATES.FINAL_WAGER_STAKE);

  // Trigger stake timer callback
  gm.timerCallback();
  assert.equal(gm.state, GAME_STATES.FINAL_WAGER_QUESTION);
  assert.equal(fw.wagers.get('p1'), 350);
  assert.equal(fw.wagers.get('p2'), 0, 'unsubmitted player defaults to 0');

  // Host question payload must NOT leak individual wager amounts
  const hostQ = gm.hostSocket.last(EVENTS.GAME_FINAL_WAGER_QUESTION);
  assert.equal(hostQ.inputMode, 'mc');
  assert.ok(Array.isArray(hostQ.options) && hostQ.options.length === 4);
  for (const p of hostQ.players) {
    assert.equal(p.wager, undefined, 'host question payload must not leak secret wager');
  }

  // Player question payload includes their own wager
  const p1Q = gm.players.get('p1').socket.last(EVENTS.GAME_FINAL_WAGER_QUESTION);
  const p2Q = gm.players.get('p2').socket.last(EVENTS.GAME_FINAL_WAGER_QUESTION);
  assert.equal(p1Q.yourWager, 350);
  assert.equal(p2Q.yourWager, 0);
});

test('Idempotent Host Override across 0-point floor preserves exact score with zero drift', async () => {
  const gm = createMockGameManager({
    endgameType: 'highestScore',
    players: [
      { id: 'p1', name: 'Alice', score: 100 },
      { id: 'p2', name: 'Bob', score: 500 },
    ],
  });
  const fw = new FinalWagerController(gm);
  await fw.startStake();

  // Force freeText question so override flow mirrors live Free Text
  fw.inputMode = 'freeText';
  fw.question = {
    category: 'geo',
    categoryName: 'Geography',
    categoryEmoji: '🌍',
    categoryColor: '#00b4ff',
    question: 'What is the capital of New Zealand?',
    answer: 'Wellington',
    acceptableAnswers: ['Wellington'],
    hint: '',
    options: [],
    correctIndex: -1,
  };

  // Alice has 100 pts, maxWager = 200 (comeback floor), bets all 200!
  fw.submitWager('p1', 200);
  fw.submitWager('p2', 100);
  assert.equal(gm.state, GAME_STATES.FINAL_WAGER_QUESTION);

  // Stub judgeAnswer to mark Alice wrong
  const origJudge = geminiClient.judgeAnswer;
  geminiClient.judgeAnswer = async () => ({ correct: false, confidence: 0.9, explanation: 'Wrong city' });
  try {
    fw.submitAnswer('p1', 'Auckland');
    fw.submitAnswer('p2', 'Wellington'); // exact match -> correct
    await new Promise((r) => setImmediate(r));
  } finally {
    geminiClient.judgeAnswer = origJudge;
  }

  assert.equal(gm.state, GAME_STATES.FINAL_WAGER_REVEAL);
  // Wrong on 200 bet from 100 preScore -> clamped at 0 floor
  assert.equal(gm.players.get('p1').score, 0);
  assert.equal(gm.players.get('p2').score, 600);

  // Override to CORRECT -> preScore (100) + wager (200) = 300
  fw.overrideVerdict('p1', true);
  assert.equal(gm.players.get('p1').score, 300);
  assert.equal(gm.timer.delayMs, FINAL_WAGER_CONFIG.overrideExtendMs);
  assert.equal(gm.hostSocket.last(EVENTS.GAME_FINAL_WAGER_REVEAL).override, true);
  assert.equal(gm.players.get('p1').socket.last(EVENTS.GAME_FINAL_WAGER_REVEAL).newScore, 300);

  // Override back to WRONG -> Math.max(0, 100 - 200) = 0
  fw.overrideVerdict('p1', false);
  assert.equal(gm.players.get('p1').score, 0);

  // Override back to CORRECT -> still 300 (zero drift!)
  fw.overrideVerdict('p1', true);
  assert.equal(gm.players.get('p1').score, 300);
});

test('classicTP automatic reversible Finale Wedge: >=50% awards +1 wedge, override removes only Finale Wedge, <50% and highestScore do not', async () => {
  const gm = createMockGameManager({
    endgameType: 'classicTP',
    players: [
      { id: 'pHigh', name: 'Bold', score: 200, wedges: { ent: true } },
      { id: 'pLow', name: 'Cautious', score: 200, wedges: { ent: true } },
      { id: 'pFloor', name: 'Comeback', score: 0, wedges: { geo: true } },
    ],
  });
  const fw = new FinalWagerController(gm);
  await fw.startStake();

  // Deterministic MC question in 'geo'
  fw.inputMode = 'mc';
  fw.question = {
    category: 'geo',
    categoryName: 'Geography',
    categoryEmoji: '🌍',
    categoryColor: '#00b4ff',
    question: 'Largest ocean?',
    answer: 'Pacific',
    acceptableAnswers: ['Pacific'],
    hint: '',
    options: ['Atlantic', 'Indian', 'Pacific', 'Arctic'],
    correctIndex: 2,
  };

  // pHigh bets 100/200 (exactly 50%) -> eligible!
  fw.submitWager('pHigh', 100);
  // pLow bets 99/200 (< 50%) -> NOT eligible!
  fw.submitWager('pLow', 99);
  // pFloor has 0 score -> maxWager = 200, bets 100 (>= 50%), already has 'geo' -> should get next unearned ('ent')!
  fw.submitWager('pFloor', 100);

  assert.equal(gm.state, GAME_STATES.FINAL_WAGER_QUESTION);

  // All 3 answer correctly
  fw.submitAnswer('pHigh', 2);
  fw.submitAnswer('pLow', 2);
  fw.submitAnswer('pFloor', 2);
  await new Promise((r) => setImmediate(r));

  assert.equal(gm.state, GAME_STATES.FINAL_WAGER_REVEAL);

  const pHigh = gm.players.get('pHigh');
  const pLow = gm.players.get('pLow');
  const pFloor = gm.players.get('pFloor');

  // pHigh gets 'geo' (question category) in addition to pre-existing 'ent'
  assert.equal(pHigh.wedges.ent, true);
  assert.equal(pHigh.wedges.geo, true);
  assert.equal(fw.verdicts.get('pHigh').finaleWedgeAwarded, true);
  assert.equal(fw.verdicts.get('pHigh').finaleWedgeCategory, 'geo');
  assert.equal(pHigh.wedgeColors.length, 2);

  // pLow bet < 50% -> NO Finale Wedge
  assert.equal(pLow.wedges.ent, true);
  assert.equal(pLow.wedges.geo, undefined);
  assert.equal(fw.verdicts.get('pLow').finaleWedgeAwarded, false);

  // pFloor already had 'geo' -> gets first unearned category ('ent')
  assert.equal(pFloor.wedges.geo, true);
  assert.equal(pFloor.wedges.ent, true);
  assert.equal(fw.verdicts.get('pFloor').finaleWedgeAwarded, true);
  assert.equal(fw.verdicts.get('pFloor').finaleWedgeCategory, 'ent');

  // Host overrides pHigh to WRONG -> removes ONLY 'geo', preserves 'ent'!
  fw.overrideVerdict('pHigh', false);
  assert.equal(pHigh.wedges.ent, true, 'pre-existing wedge must remain intact');
  assert.equal(pHigh.wedges.geo, undefined, 'Finale Wedge must be cleanly removed');
  assert.equal(pHigh.wedgeColors.length, 1);
  assert.equal(fw.verdicts.get('pHigh').finaleWedgeAwarded, false);

  // Override pHigh back to CORRECT -> restores 'geo' cleanly!
  fw.overrideVerdict('pHigh', true);
  assert.equal(pHigh.wedges.ent, true);
  assert.equal(pHigh.wedges.geo, true);
  assert.equal(fw.verdicts.get('pHigh').finaleWedgeAwarded, true);

  // Verify highestScore does NOT award a Finale Wedge even on 100% bet
  const gmHigh = createMockGameManager({
    endgameType: 'highestScore',
    players: [{ id: 'a', name: 'Alice', score: 300, wedges: {} }],
  });
  const fwHigh = new FinalWagerController(gmHigh);
  await fwHigh.startStake();
  fwHigh.inputMode = 'mc';
  fwHigh.question.correctIndex = 1;
  fwHigh.submitWager('a', 300);
  fwHigh.submitAnswer('a', 1);
  await new Promise((r) => setImmediate(r));
  assert.equal(Object.keys(gmHigh.players.get('a').wedges).length, 0);
  assert.equal(fwHigh.verdicts.get('a').finaleWedgeAwarded, false);
});

test('Free-text reveal falls back to fuzzyMatchAnswer when LLM judge throws, and respects epoch cancellation', async () => {
  const gm = createMockGameManager({
    endgameType: 'highestScore',
    players: [{ id: 'p1', name: 'Alice', score: 200 }],
  });
  const fw = new FinalWagerController(gm);
  await fw.startStake();

  fw.inputMode = 'freeText';
  fw.question = {
    category: 'hist',
    categoryName: 'History',
    categoryEmoji: '📜',
    categoryColor: '#ffd700',
    question: 'Famous tower in Paris?',
    answer: 'Eiffel Tower',
    acceptableAnswers: ['Eiffel Tower'],
    hint: '',
    options: [],
    correctIndex: -1,
  };

  fw.submitWager('p1', 200);

  const origJudge = geminiClient.judgeAnswer;
  geminiClient.judgeAnswer = async () => {
    throw new Error('Simulated LLM outage');
  };
  try {
    // Minor typo ("Eifel Tower") should still pass via fuzzyMatchAnswer fallback
    fw.submitAnswer('p1', 'Eifel Tower');
    await new Promise((r) => setImmediate(r));
  } finally {
    geminiClient.judgeAnswer = origJudge;
  }

  assert.equal(gm.state, GAME_STATES.FINAL_WAGER_REVEAL);
  assert.equal(fw.verdicts.get('p1').correct, true);
  assert.equal(gm.players.get('p1').score, 400);

  // Test stale epoch guard: if reset() runs mid-judge, reveal must abort cleanly
  const gm2 = createMockGameManager({
    players: [{ id: 'p1', name: 'Alice', score: 200 }],
  });
  const fw2 = new FinalWagerController(gm2);
  await fw2.startStake();
  fw2.inputMode = 'freeText';
  fw2.question = {
    category: 'hist',
    categoryName: 'History',
    categoryEmoji: '📜',
    categoryColor: '#ffd700',
    question: 'Capital of France?',
    answer: 'Paris',
    acceptableAnswers: [],
    hint: '',
    options: [],
    correctIndex: -1,
  };
  fw2.submitWager('p1', 100);

  let resolveJudge;
  geminiClient.judgeAnswer = () => new Promise((resolve) => { resolveJudge = resolve; });
  try {
    fw2.submitAnswer('p1', 'Paree');
    // Simulate returnToLobby() cancelling the game before LLM replies
    fw2.reset();
    gm2.state = GAME_STATES.LOBBY;
    resolveJudge({ correct: true, explanation: 'Late response' });
    await new Promise((r) => setImmediate(r));
  } finally {
    geminiClient.judgeAnswer = origJudge;
  }

  assert.equal(gm2.state, GAME_STATES.LOBBY);
  assert.equal(gm2.players.get('p1').score, 200, 'stale reveal must not mutate score after reset');
  assert.equal(gm2.hostSocket.last(EVENTS.GAME_FINAL_WAGER_REVEAL), null);
});

test('Disconnect auto-completion during FINAL_WAGER_STAKE and FINAL_WAGER_QUESTION', async () => {
  // 1) Disconnect during STAKE
  const gm1 = createMockGameManager({
    players: [
      { id: 'p1', name: 'Alice', score: 300 },
      { id: 'p2', name: 'Bob', score: 300 },
    ],
  });
  const fw1 = new FinalWagerController(gm1);
  await fw1.startStake();
  fw1.submitWager('p1', 150);
  assert.equal(gm1.state, GAME_STATES.FINAL_WAGER_STAKE);

  gm1.players.get('p2').disconnected = true;
  fw1.handleDisconnect('p2');
  assert.equal(gm1.state, GAME_STATES.FINAL_WAGER_QUESTION, 'disconnecting un-wagered player advances STAKE -> QUESTION');
  assert.equal(fw1.wagers.get('p2'), 0);

  // 2) Disconnect during QUESTION
  const gm2 = createMockGameManager({
    players: [
      { id: 'p1', name: 'Alice', score: 300 },
      { id: 'p2', name: 'Bob', score: 300 },
    ],
  });
  const fw2 = new FinalWagerController(gm2);
  await fw2.startStake();
  fw2.submitWager('p1', 100);
  fw2.submitWager('p2', 100);
  assert.equal(gm2.state, GAME_STATES.FINAL_WAGER_QUESTION);

  fw2.submitAnswer('p1', 0);
  assert.equal(gm2.state, GAME_STATES.FINAL_WAGER_QUESTION);

  gm2.players.get('p2').disconnected = true;
  fw2.handleDisconnect('p2');
  await new Promise((r) => setImmediate(r));
  assert.equal(gm2.state, GAME_STATES.FINAL_WAGER_REVEAL, 'disconnecting unanswered player advances QUESTION -> REVEAL');
});

test('rebindPlayerId, syncHostState, and syncPlayerState across all 3 Final Wager phases', async () => {
  const gm = createMockGameManager({
    endgameType: 'classicTP',
    players: [
      { id: 'p1', name: 'Alice', score: 300 },
      { id: 'p2', name: 'Bob', score: 250 },
    ],
  });
  const fw = new FinalWagerController(gm);
  await fw.startStake();
  fw.question.correctIndex = 1;

  // Phase 1: STAKE — p1 submits wager, then reconnects as p1-new
  fw.submitWager('p1', 200);
  const alice = gm.players.get('p1');
  gm.players.delete('p1');
  alice.id = 'p1-new';
  alice.socket = createMockSocket('p1-new');
  gm.players.set('p1-new', alice);
  fw.rebindPlayerId('p1', 'p1-new');

  assert.equal(fw.wagers.get('p1-new'), 200);
  assert.equal(fw.maxWagers.get('p1-new'), 300);
  assert.equal(fw.wagers.has('p1'), false);

  assert.equal(fw.syncPlayerState(alice), true);
  const syncedStake = alice.socket.last(EVENTS.GAME_FINAL_WAGER_STAKE);
  assert.equal(syncedStake.alreadySubmitted, true);
  assert.equal(syncedStake.submittedWager, 200);

  const freshHost = createMockSocket('host-refresh');
  assert.equal(fw.syncHostState(freshHost), true);
  const hostStakeSync = freshHost.last(EVENTS.GAME_FINAL_WAGER_STAKE);
  const syncedAliceHost = hostStakeSync.players.find((p) => p.id === 'p1-new');
  assert.equal(syncedAliceHost.lockedIn, true);

  // Phase 2: QUESTION — Bob locks wager, Alice answers, then reconnects as p1-v2
  fw.submitWager('p2', 100);
  assert.equal(gm.state, GAME_STATES.FINAL_WAGER_QUESTION);

  fw.submitAnswer('p1-new', 1);
  gm.players.delete('p1-new');
  alice.id = 'p1-v2';
  alice.socket = createMockSocket('p1-v2');
  gm.players.set('p1-v2', alice);
  fw.rebindPlayerId('p1-new', 'p1-v2');

  assert.equal(fw.syncPlayerState(alice), true);
  const syncedQ = alice.socket.last(EVENTS.GAME_FINAL_WAGER_QUESTION);
  assert.equal(syncedQ.yourWager, 200);
  assert.equal(syncedQ.alreadyAnswered, true);

  assert.equal(fw.syncHostState(freshHost), true);
  const hostQSync = freshHost.last(EVENTS.GAME_FINAL_WAGER_QUESTION);
  assert.equal(hostQSync.players.find((p) => p.id === 'p1-v2').answered, true);

  // Phase 3: REVEAL — Bob answers, then Alice reconnects as p1-v3
  fw.submitAnswer('p2', 0);
  await new Promise((r) => setImmediate(r));
  assert.equal(gm.state, GAME_STATES.FINAL_WAGER_REVEAL);

  gm.players.delete('p1-v2');
  alice.id = 'p1-v3';
  alice.socket = createMockSocket('p1-v3');
  gm.players.set('p1-v3', alice);
  fw.rebindPlayerId('p1-v2', 'p1-v3');

  assert.equal(fw.syncPlayerState(alice), true);
  const syncedReveal = alice.socket.last(EVENTS.GAME_FINAL_WAGER_REVEAL);
  assert.equal(syncedReveal.correct, true);
  assert.equal(syncedReveal.newScore, 500);
  assert.equal(syncedReveal.finaleWedgeAwarded, true);

  assert.equal(fw.syncHostState(freshHost), true);
  const hostRevealSync = freshHost.last(EVENTS.GAME_FINAL_WAGER_REVEAL);
  assert.ok(hostRevealSync.results.some((r) => r.playerId === 'p1-v3'));

  // Host override still works using rebound playerId!
  fw.overrideVerdict('p1-v3', false);
  assert.equal(alice.score, 100);
});

test('advance(expectedState) scoped protection and finish() invokes gm.startEndgame() cleanly', async () => {
  const gm = createMockGameManager({
    players: [
      { id: 'p1', name: 'Alice', score: 200 },
      { id: 'p2', name: 'Bob', score: 200 },
    ],
  });
  const fw = new FinalWagerController(gm);
  await fw.startStake();

  // Mismatched expectedState is ignored
  fw.advance(GAME_STATES.FINAL_WAGER_QUESTION);
  assert.equal(gm.state, GAME_STATES.FINAL_WAGER_STAKE);

  // Matching expectedState advances STAKE -> QUESTION
  fw.advance(GAME_STATES.FINAL_WAGER_STAKE);
  assert.equal(gm.state, GAME_STATES.FINAL_WAGER_QUESTION);

  // Matching expectedState advances QUESTION -> REVEAL
  fw.advance(GAME_STATES.FINAL_WAGER_QUESTION);
  await new Promise((r) => setImmediate(r));
  assert.equal(gm.state, GAME_STATES.FINAL_WAGER_REVEAL);

  // Matching expectedState advances REVEAL -> finish() -> startEndgame()
  fw.advance(GAME_STATES.FINAL_WAGER_REVEAL);
  assert.equal(fw.active, false);
  assert.equal(gm.finalWagerCompleted, true);
  assert.equal(gm.endgameCalls, 1);
  assert.equal(gm.state, GAME_STATES.ENDGAME);

  // Calling finish() again is a safe no-op
  fw.finish();
  assert.equal(gm.endgameCalls, 1);
});
