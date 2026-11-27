'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const GameManager = require('../server/gameManager');
const { EVENTS } = require('../public/shared/socket-helpers');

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

function createFanoutIo(sockets = []) {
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

function setupTwoPlayerGame(t, roundConfig) {
  const io = createFanoutIo();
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

  gm.questions = { rounds: [roundConfig] };
  gm.totalRounds = 1;
  gm.currentRound = 0;
  gm.currentQuestionIndex = 0;

  host.emitted.length = 0;
  p1.emitted.length = 0;
  p2.emitted.length = 0;

  return { io, gm, host, p1, p2 };
}

test('G1: host-only and player-only socket event constants are distinct', () => {
  assert.notEqual(EVENTS.GAME_QUESTION, EVENTS.GAME_QUESTION_PLAYER);
  assert.notEqual(EVENTS.GAME_ROUND_RESULTS, EVENTS.GAME_ROUND_RESULTS_PLAYER);
  assert.notEqual(EVENTS.GAME_OVER, EVENTS.GAME_OVER_PLAYER);
});

test('G1: startQuestion sends host payload only to hostSocket and leaks zero answers to players', (t) => {
  const roundConfigs = [
    {
      roundType: 'standard',
      category: 'sci',
      questions: [{ question: 'Red planet?', options: ['Venus', 'Mars', 'Jupiter', 'Saturn'], correctIndex: 1, category: 'Science & Nature' }],
    },
    {
      roundType: 'freeText',
      category: 'geo',
      questions: [{ question: 'Largest ocean?', answer: 'Pacific Ocean', acceptableAnswers: ['Pacific'], hint: 'Big', category: 'Geography' }],
    },
    {
      roundType: 'closeCall',
      category: 'geo',
      questions: [{ question: 'Most populous?', rankedAnswers: ['India', 'China', 'USA', 'Indonesia', 'Pakistan'], category: 'Geography' }],
    },
    {
      roundType: 'grabBag',
      category: 'sci',
      questions: [{
        question: 'Which are fruits?',
        allOptions: Array.from({ length: 16 }, (_, i) => `Item${i}`),
        correctIndices: [0, 2, 4, 6, 8, 10, 12, 14],
        category: 'Science & Nature',
      }],
    },
  ];

  for (const cfg of roundConfigs) {
    const { gm, host, p1 } = setupTwoPlayerGame(t, cfg);
    gm.startQuestion();

    const hostQuestionEvents = host.emitted.filter(e => e.event === EVENTS.GAME_QUESTION);
    const playerQuestionEvents = p1.emitted.filter(e => e.event === EVENTS.GAME_QUESTION_PLAYER);
    const playerHostLeakEvents = p1.emitted.filter(e => e.event === EVENTS.GAME_QUESTION);

    assert.equal(hostQuestionEvents.length, 1, `${cfg.roundType}: host should receive exactly 1 GAME_QUESTION`);
    assert.equal(playerQuestionEvents.length, 1, `${cfg.roundType}: player should receive exactly 1 GAME_QUESTION_PLAYER`);
    if (EVENTS.GAME_QUESTION !== EVENTS.GAME_QUESTION_PLAYER) {
      assert.equal(playerHostLeakEvents.length, 0, `${cfg.roundType}: player must never receive host GAME_QUESTION`);
    }

    for (const ev of p1.emitted) {
      assert.equal(ev.data && ev.data.correctIndex, undefined, `${cfg.roundType}: leaked correctIndex to player`);
      assert.equal(ev.data && ev.data.answer, undefined, `${cfg.roundType}: leaked answer to player`);
      assert.equal(ev.data && ev.data.acceptableAnswers, undefined, `${cfg.roundType}: leaked acceptableAnswers to player`);
      assert.equal(ev.data && ev.data.rankedAnswers, undefined, `${cfg.roundType}: leaked rankedAnswers to player`);
      assert.equal(ev.data && ev.data.correctIndices, undefined, `${cfg.roundType}: leaked correctIndices to player`);
    }
  }
});

test('G1: Switchagories delivers question once to host and once to each player without answer leakage', (t) => {
  const { gm, host, p1 } = setupTwoPlayerGame(t, {
    roundType: 'switchagories',
    category: 'geo',
    questions: [{ question: 'Longest river?', options: ['Amazon', 'Nile', 'Mississippi', 'Yangtze'], correctIndex: 1, category: 'Geography' }],
  });

  gm.startQuestion(); // enters category pick phase
  host.emitted.length = 0;
  p1.emitted.length = 0;

  gm.handleCategoryPick('p1', 'geo');
  gm.handleCategoryPick('p2', 'hist');

  const hostQ = host.emitted.filter(e => e.event === EVENTS.GAME_QUESTION);
  const p1Q = p1.emitted.filter(e => e.event === EVENTS.GAME_QUESTION_PLAYER);
  assert.equal(hostQ.length, 1, 'host should receive 1 question event');
  assert.equal(p1Q.length, 1, 'player should receive 1 question event');
  assert.equal(p1Q[0].data.correctIndex, undefined, 'player must not receive correctIndex');
});

test('G1: Grab Bag turn updates and picks do not overwrite question or hide active player UI', (t) => {
  const { gm, host, p1, p2 } = setupTwoPlayerGame(t, {
    roundType: 'grabBag',
    category: 'sci',
    questions: [{
      question: 'Which are fruits?',
      allOptions: Array.from({ length: 16 }, (_, i) => `Item${i}`),
      correctIndices: [0, 2, 4, 6, 8, 10, 12, 14],
      category: 'Science & Nature',
    }],
  });

  gm.startQuestion();

  // Grab Bag turn event must arrive AFTER the initial question grid
  const hostQIdx = host.emitted.findIndex(e => e.event === EVENTS.GAME_QUESTION);
  const hostTurnIdx = host.emitted.findIndex(e => e.event === EVENTS.GAME_GRAB_BAG_TURN);
  assert.ok(hostQIdx >= 0 && hostTurnIdx > hostQIdx, 'GAME_GRAB_BAG_TURN must follow GAME_QUESTION on host');

  const p1QIdx = p1.emitted.findIndex(e => e.event === EVENTS.GAME_QUESTION_PLAYER);
  const p1TurnIdx = p1.emitted.findIndex(e => e.event === EVENTS.GAME_GRAB_BAG_TURN);
  assert.ok(p1QIdx >= 0 && p1TurnIdx > p1QIdx, 'GAME_GRAB_BAG_TURN must follow GAME_QUESTION_PLAYER on players');

  // Active player must NOT be sent GAME_WAITING (which hides their grid on player.js)
  const activeId = gm.grabBagState.turnOrder[gm.grabBagState.currentTurn];
  const activeSocket = activeId === 'p1' ? p1 : p2;
  assert.equal(
    activeSocket.emitted.filter(e => e.event === EVENTS.GAME_WAITING).length,
    0,
    'active Grab Bag player must not receive GAME_WAITING'
  );

  // Clear initial question emissions and make one valid pick
  host.emitted.length = 0;
  p1.emitted.length = 0;
  p2.emitted.length = 0;

  gm.submitGrabBagPick(activeId, 0);

  // Turn advancement must NOT re-emit GAME_QUESTION / GAME_QUESTION_PLAYER without question data
  assert.equal(
    host.emitted.filter(e => e.event === EVENTS.GAME_QUESTION).length,
    0,
    'Grab Bag turn update must not emit GAME_QUESTION to host (wipes grid)'
  );
  assert.equal(
    p1.emitted.filter(e => e.event === EVENTS.GAME_QUESTION_PLAYER).length,
    0,
    'Grab Bag turn update must not emit GAME_QUESTION_PLAYER to players (wipes grid)'
  );
  // Pick update must emit GAME_GRAB_BAG_PICK and NOT trigger full GAME_ANSWER_REVEAL screen on host
  assert.equal(
    host.emitted.filter(e => e.event === EVENTS.GAME_GRAB_BAG_PICK).length,
    1,
    'Grab Bag pick must emit GAME_GRAB_BAG_PICK'
  );
  assert.equal(
    host.emitted.filter(e => e.event === EVENTS.GAME_ANSWER_REVEAL).length,
    0,
    'Grab Bag pick must not emit GAME_ANSWER_REVEAL (switches host off Grab Bag grid)'
  );
  // Next active player must NOT receive GAME_WAITING
  const nextActiveId = gm.grabBagState.turnOrder[gm.grabBagState.currentTurn];
  const nextActiveSocket = nextActiveId === 'p1' ? p1 : p2;
  assert.equal(
    nextActiveSocket.emitted.filter(e => e.event === EVENTS.GAME_WAITING).length,
    0,
    'next active Grab Bag player must not receive GAME_WAITING'
  );
});

test('G1: endRound and endGame emit exactly once to host and once to each player', (t) => {
  const { gm, host, p1 } = setupTwoPlayerGame(t, {
    roundType: 'standard',
    category: 'geo',
    questions: [{ question: 'Q?', options: ['A', 'B', 'C', 'D'], correctIndex: 0, category: 'Geography' }],
  });

  gm.endRound();
  assert.equal(host.emitted.filter(e => e.event === EVENTS.GAME_ROUND_RESULTS).length, 1);
  assert.equal(p1.emitted.filter(e => e.event === EVENTS.GAME_ROUND_RESULTS_PLAYER).length, 1);

  gm.endGame();
  assert.equal(host.emitted.filter(e => e.event === EVENTS.GAME_OVER).length, 1);
  assert.equal(p1.emitted.filter(e => e.event === EVENTS.GAME_OVER_PLAYER).length, 1);
});
