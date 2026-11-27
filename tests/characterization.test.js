'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const scoring = require('../server/scoring');
const { generateAllQuestions, getCategoryName } = require('../server/questionGenerator');
const GameManager = require('../server/gameManager');
const { EVENTS, CATEGORIES, GAME_STATES } = require('../public/shared/socket-helpers');

const standardRound = require('../server/roundTypes/standardRound');
const freeTextRound = require('../server/roundTypes/freeTextRound');
const blitzRound = require('../server/roundTypes/blitzRound');
const closeCallRound = require('../server/roundTypes/closeCallRound');
const grabBagRound = require('../server/roundTypes/grabBagRound');
const switchagoriesRound = require('../server/roundTypes/switchagoriesRound');
const stealRound = require('../server/roundTypes/stealRound');

function createMockSocket(id) {
  const emitted = [];
  return {
    id,
    emitted,
    emit(event, data) {
      emitted.push({ event, data });
    },
  };
}

function createMockIo(sockets = []) {
  const emitted = [];
  return {
    emitted,
    sockets,
    register(socket) {
      sockets.push(socket);
    },
    emit(event, data) {
      emitted.push({ event, data });
      for (const s of sockets) {
        s.emit(event, data);
      }
    },
  };
}

// ─── Scoring characterization ────────────────────────────────

test('scoring: calculatePoints covers all 7 round types', () => {
  assert.equal(scoring.calculatePoints('standard', true, 0), 150);
  assert.equal(scoring.calculatePoints('standard', true, 1), 125);
  assert.equal(scoring.calculatePoints('standard', true, 2), 100);
  assert.equal(scoring.calculatePoints('standard', false, 0), 0);

  assert.equal(scoring.calculatePoints('freeText', true, 0), 150);
  assert.equal(scoring.calculatePoints('freeText', false, 0), 0);

  assert.equal(scoring.calculatePoints('blitz', true, 0), 50);
  assert.equal(scoring.calculatePoints('blitz', false, 0), 0);

  assert.equal(scoring.calculatePoints('closeCall', true, 0, { rankPicked: 0 }), 200);
  assert.equal(scoring.calculatePoints('closeCall', true, 0, { rankPicked: 1 }), 150);
  assert.equal(scoring.calculatePoints('closeCall', true, 0, { rankPicked: 2 }), 100);
  assert.equal(scoring.calculatePoints('closeCall', true, 0, { rankPicked: 3 }), 50);
  assert.equal(scoring.calculatePoints('closeCall', true, 0, { rankPicked: 4 }), 25);
  assert.equal(scoring.calculatePoints('closeCall', true, 0, { rankPicked: 9 }), 0);

  assert.equal(scoring.calculatePoints('grabBag', true, 0), 50);
  assert.equal(scoring.calculatePoints('grabBag', false, 0), 0);

  assert.equal(scoring.calculatePoints('switchagories', true, 0, { isOwnCategory: true }), 200);
  assert.equal(scoring.calculatePoints('switchagories', true, 0, { isOwnCategory: false }), 100);

  assert.equal(scoring.calculatePoints('steal', true, 0, { stealSuccess: true }), 150);
  assert.equal(scoring.calculatePoints('steal', true, 0, { stealSuccess: false }), 100);
});

test('scoring: wedge thresholds scale by totalRounds and cap at MAX_WEDGES', () => {
  scoring.setTotalRounds(7);
  assert.equal(scoring.getWedgeThreshold(), 500);
  assert.equal(scoring.getWedgeCount(0), 0);
  assert.equal(scoring.getWedgeCount(499), 0);
  assert.equal(scoring.getWedgeCount(500), 1);
  assert.equal(scoring.getWedgeCount(10000), scoring.MAX_WEDGES);

  scoring.setTotalRounds(3);
  assert.equal(scoring.getWedgeThreshold(), Math.round(500 * (3 / 7)));
  scoring.setTotalRounds(7);
});

test('scoring: updateStats tracks streaks, totals, and category accuracy', () => {
  const stats = scoring.createPlayerStats();
  scoring.updateStats(stats, { correct: true, points: 150, answerTimeMs: 1200, category: 'History' });
  scoring.updateStats(stats, { correct: true, points: 100, answerTimeMs: 800, category: 'History' });
  scoring.updateStats(stats, { correct: false, points: 0, answerTimeMs: 2500, category: 'History' });

  assert.equal(stats.totalCorrect, 2);
  assert.equal(stats.totalWrong, 1);
  assert.equal(stats.streak, 0);
  assert.equal(stats.bestStreak, 2);
  assert.equal(stats.fastestAnswer, 800);
  assert.equal(stats.totalPoints, 250);
  assert.deepEqual(stats.categoryAccuracy.History, { correct: 2, total: 3 });
});

// ─── Round formatters & scorers characterization ─────────────

test('roundTypes: player formatters omit answer secrets and scorers grade accurately', () => {
  const mcQ = { question: 'Q?', options: ['A', 'B', 'C', 'D'], correctIndex: 2, category: 'History' };
  const stdPlayer = standardRound.formatQuestionForPlayer(mcQ);
  assert.equal(stdPlayer.correctIndex, undefined);
  assert.deepEqual(standardRound.scoreAnswer(2, mcQ, 0), { correct: true, points: 150 });
  assert.deepEqual(standardRound.scoreAnswer(1, mcQ, 0), { correct: false, points: 0 });

  const ftQ = { question: 'Ocean?', answer: 'Pacific', acceptableAnswers: ['Pacific Ocean'], hint: 'Big', category: 'Geography' };
  const ftPlayer = freeTextRound.formatQuestionForPlayer(ftQ);
  assert.equal(ftPlayer.answer, undefined);
  assert.equal(ftPlayer.acceptableAnswers, undefined);
  assert.deepEqual(freeTextRound.scoreAnswer('Pacific', ftQ, 0, true), { correct: true, points: 150 });

  const blitzPlayer = blitzRound.formatQuestionForPlayer(mcQ);
  assert.equal(blitzPlayer.correctIndex, undefined);
  assert.deepEqual(blitzRound.scoreAnswer(2, mcQ, 0), { correct: true, points: 50 });

  const ccQ = { question: 'Pop?', rankedAnswers: ['1st', '2nd', '3rd', '4th', '5th'], category: 'Geography' };
  const ccPlayer = closeCallRound.formatQuestionForPlayer(ccQ);
  assert.equal(ccPlayer.rankedAnswers, undefined);
  assert.equal(ccPlayer.options.length, 5);
  assert.equal(ccPlayer._shuffleMap.length, 5);
  const idxOfBest = ccPlayer._shuffleMap.indexOf(0);
  assert.equal(ccPlayer.options[idxOfBest], '1st');
  assert.deepEqual(closeCallRound.scoreAnswer(idxOfBest, ccQ, 0, null, ccPlayer._shuffleMap), {
    correct: true,
    points: 200,
    rankPicked: 0,
  });

  const gbQ = {
    question: 'Fruits?',
    allOptions: Array.from({ length: 16 }, (_, i) => `Opt${i}`),
    correctIndices: [0, 2, 4, 6, 8, 10, 12, 14],
    category: 'Science & Nature',
  };
  const gbPlayer = grabBagRound.formatQuestionForPlayer(gbQ);
  assert.equal(gbPlayer.correctIndices, undefined);
  assert.deepEqual(grabBagRound.scoreAnswer(2, gbQ, 0), { correct: true, points: 50, eliminated: false });
  assert.deepEqual(grabBagRound.scoreAnswer(1, gbQ, 0), { correct: false, points: 0, eliminated: true });

  const swPlayer = switchagoriesRound.formatQuestionForPlayer(mcQ);
  assert.equal(swPlayer.correctIndex, undefined);
  assert.deepEqual(switchagoriesRound.scoreAnswer(2, mcQ, 0, null, null, true), { correct: true, points: 200 });

  const stPlayer = stealRound.formatQuestionForPlayer(mcQ);
  assert.equal(stPlayer.correctIndex, undefined);
  assert.deepEqual(stealRound.scoreAnswer(2, mcQ, 0, null, null, null, true), { correct: true, points: 150 });
});

// ─── Question generator (test mode) characterization ─────────

test('questionGenerator: testMode returns expected question counts per round type', async () => {
  const defs = [
    { roundType: 'standard', category: 'geo' },
    { roundType: 'freeText', category: 'hist' },
    { roundType: 'blitz', category: 'sci' },
    { roundType: 'closeCall', category: 'ent' },
    { roundType: 'grabBag', category: 'art' },
    { roundType: 'switchagories', category: 'sport' },
    { roundType: 'steal', category: 'geo' },
  ];
  const generated = await generateAllQuestions(defs, 'Standard', true);
  assert.equal(generated.rounds.length, 7);
  assert.deepEqual(
    generated.rounds.map(r => r.questions.length),
    [5, 3, 10, 3, 3, 6, 5]
  );
  assert.equal(getCategoryName('geo'), 'Geography');
  assert.equal(getCategoryName('unknown'), 'unknown');
});

// ─── GameManager lifecycle characterization ──────────────────

test('GameManager: lobby player limits, duplicate names, and removal', (t) => {
  const io = createMockIo();
  const gm = new GameManager(io);
  t.after(() => {
    gm._clearTimer();
    gm._clearStealWindow();
  });

  const s1 = createMockSocket('p1');
  const s2 = createMockSocket('p2');
  gm.addPlayer(s1, 'Alice', '🎮');
  assert.equal(gm.players.size, 1);
  assert.equal(s1.emitted[0].event, EVENTS.JOIN_SUCCESS);

  // Case-insensitive duplicate name rejected
  gm.addPlayer(s2, 'alice', '🦊');
  assert.equal(gm.players.size, 1);
  assert.equal(s2.emitted[0].event, EVENTS.JOIN_ERROR);

  // Fill up to 8 players
  for (let i = 2; i <= 8; i++) {
    gm.addPlayer(createMockSocket(`p${i}`), `Player${i}`, '🎮');
  }
  assert.equal(gm.players.size, 8);

  const s9 = createMockSocket('p9');
  gm.addPlayer(s9, 'Player9', '🎮');
  assert.equal(gm.players.size, 8);
  assert.equal(s9.emitted[0].event, EVENTS.JOIN_ERROR);

  gm.removePlayer('p1');
  assert.equal(gm.players.size, 7);
  assert.ok(io.emitted.some(e => e.event === EVENTS.PLAYER_LEFT && e.data.id === 'p1'));
});

test('GameManager: standard question answer, speed bonus, wedge award, and game over', async (t) => {
  const io = createMockIo();
  const gm = new GameManager(io);
  t.after(() => {
    gm._clearTimer();
    gm._clearStealWindow();
  });

  const host = createMockSocket('host');
  const p1 = createMockSocket('p1');
  const p2 = createMockSocket('p2');
  io.register(host);
  io.register(p1);
  io.register(p2);
  gm.hostSocket = host;
  gm.addPlayer(p1, 'Alice', '🎮');
  gm.addPlayer(p2, 'Bob', '🦊');

  await gm.startGame({ totalRounds: 3, difficulty: 'Standard', testMode: true });
  assert.equal(gm.state, GAME_STATES.ROUND_INTRO);

  // Force round 0 to standard for deterministic characterization
  gm.questions.rounds[0] = {
    roundType: 'standard',
    category: 'geo',
    questions: [
      { question: 'Red planet?', options: ['Venus', 'Mars', 'Jupiter', 'Saturn'], correctIndex: 1, category: 'Science & Nature' },
    ],
  };

  gm._clearTimer();
  gm.startQuestion();
  assert.equal(gm.state, GAME_STATES.QUESTION_ACTIVE);

  await gm.submitAnswer('p1', 1, Date.now());
  await gm.submitAnswer('p2', 1, Date.now());

  assert.equal(gm.state, GAME_STATES.ANSWER_REVEAL);
  assert.equal(gm.players.get('p1').score, 150);
  assert.equal(gm.players.get('p2').score, 125);

  const p1Result = p1.emitted.find(e => e.event === EVENTS.GAME_ANSWER_RESULT);
  assert.ok(p1Result);
  assert.equal(p1Result.data.correct, true);
  assert.equal(p1Result.data.points, 150);

  // Cross wedge threshold for 3-round game (214 pts)
  gm.players.get('p1').score = 250;
  gm.endRound();
  assert.equal(gm.state, GAME_STATES.ROUND_RESULTS);
  assert.equal(gm.players.get('p1').pendingWedges, 1);

  gm.handleWedgePick('p1', 'geo');
  assert.equal(gm.players.get('p1').wedges.geo, true);
  assert.equal(gm.players.get('p1').pendingWedges, 0);

  // Duplicate wedge pick is ignored
  gm.players.get('p1').pendingWedges = 1;
  gm.handleWedgePick('p1', 'geo');
  assert.equal(gm.players.get('p1').pendingWedges, 1);

  gm.endGame();
  assert.equal(gm.state, GAME_STATES.GAME_OVER);
  const gameOver = host.emitted.find(e => e.event === EVENTS.GAME_OVER);
  assert.ok(gameOver);
  assert.equal(gameOver.data.winner.id, 'p1');
});
