'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const EventEmitter = require('node:events');

const GameManager = require('../server/gameManager');
const closeCallRound = require('../server/roundTypes/closeCallRound');
const { EVENTS, GAME_STATES } = require('../public/shared/socket-helpers');

function createMockSocket(id) {
  const ee = new EventEmitter();
  ee.id = id;
  ee.handshake = { query: {} };
  ee.emitted = [];
  ee.emit = function (event, data) {
    ee.emitted.push({ event, data });
    return true;
  };
  ee.triggerServerHandler = function (event, ...args) {
    for (const fn of ee.listeners(event)) fn(...args);
  };
  return ee;
}

function loadServerHarness() {
  const indexPath = require.resolve('../server/index.js');
  const socketioPath = require.resolve('socket.io');
  const origSocketIoCache = require.cache[socketioPath];
  const origIndexCache = require.cache[indexPath];
  const origCreateServer = http.createServer;
  let connectionHandler = null;

  class FakeIoServer {
    on(event, handler) {
      if (event === 'connection') connectionHandler = handler;
    }
    emit() {}
  }

  require.cache[socketioPath] = {
    id: socketioPath,
    filename: socketioPath,
    loaded: true,
    exports: { Server: FakeIoServer },
  };
  delete require.cache[indexPath];
  http.createServer = () => ({ listen(_p, _h, cb) { if (typeof cb === 'function') cb(); } });

  try {
    require(indexPath);
  } finally {
    http.createServer = origCreateServer;
    if (origSocketIoCache) require.cache[socketioPath] = origSocketIoCache;
    else delete require.cache[socketioPath];
    if (origIndexCache) require.cache[indexPath] = origIndexCache;
    else delete require.cache[indexPath];
  }

  return connectionHandler;
}

test('G7: server/index.js handles EVENTS.RETURN_TO_LOBBY from host and returnToLobby broadcasts RETURN_TO_LOBBY', (t) => {
  const onConnection = loadServerHarness();
  const hostSocket = createMockSocket('host-1');
  hostSocket.handshake = { address: '127.0.0.1', query: { role: 'host' } };
  onConnection(hostSocket);

  assert.ok(
    hostSocket.listeners(EVENTS.RETURN_TO_LOBBY).length > 0,
    'server/index.js must register a listener for EVENTS.RETURN_TO_LOBBY'
  );

  const emitted = [];
  const gm = new GameManager({ emit(event, data) { emitted.push({ event, data }); } });
  t.after(() => { gm._clearTimer(); gm._clearStealWindow(); });
  gm.state = GAME_STATES.GAME_OVER;
  gm.returnToLobby();
  assert.equal(gm.state, GAME_STATES.LOBBY);
  assert.ok(
    emitted.some(e => e.event === EVENTS.RETURN_TO_LOBBY),
    'returnToLobby() must broadcast EVENTS.RETURN_TO_LOBBY'
  );
});

test('G7: mid-game player disconnect preserves state and reconnectId rebinds player cleanly', async (t) => {
  const io = { emit() {} };
  const gm = new GameManager(io);
  t.after(() => { gm._clearTimer(); gm._clearStealWindow(); });

  const host = createMockSocket('host');
  const p1 = createMockSocket('p1-old');
  const p2 = createMockSocket('p2');
  gm.hostSocket = host;
  gm.addPlayer(p1, 'Alice', '🎮');
  gm.addPlayer(p2, 'Bob', '🦊');

  await gm.startGame({ totalRounds: 3, difficulty: 'family', testMode: true });
  gm._clearTimer();
  gm.players.get('p1-old').score = 350;
  gm.players.get('p1-old').wedges = { geo: true };

  // Mid-game disconnect must keep player record (while Bob is still connected)
  gm.removePlayer('p1-old');
  assert.equal(gm.state, GAME_STATES.ROUND_INTRO, 'game must continue while another player stays connected');

  // Reconnect with new socket ID and reconnectId
  const p1New = createMockSocket('p1-new');
  gm.addPlayer(p1New, 'Alice', '🎮', 'p1-old');

  const joinSuccess = p1New.emitted.find(e => e.event === EVENTS.JOIN_SUCCESS);
  assert.ok(joinSuccess, 'disconnected player must be allowed to reconnect mid-game');
  assert.equal(joinSuccess.data.score, 350, 'reconnected player must keep score');
  assert.deepEqual(joinSuccess.data.wedges, { geo: true }, 'reconnected player must keep wedges');
  assert.ok(gm.players.has('p1-new'), 'player map must rebind to new socket ID');
  assert.equal(gm.players.has('p1-old'), false, 'old socket ID must be removed on rebind');
});

test('G7: Family difficulty comparison in geminiClient.js is case-insensitive', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server', 'geminiClient.js'), 'utf8');
  assert.equal(
    src.includes("difficulty === 'Family'"),
    false,
    'geminiClient.js must not compare difficulty strictly against capitalized "Family"'
  );
});

test('G7: Close Call formatQuestionForHost sends shuffled options instead of unshuffled rankedAnswers', () => {
  const q = {
    question: 'Most populous?',
    rankedAnswers: ['China', 'India', 'USA', 'Indonesia', 'Brazil'],
    category: 'Geography',
  };
  const hostQ = closeCallRound.formatQuestionForHost(q);
  assert.equal(hostQ.rankedAnswers, undefined, 'host question must not expose unshuffled rankedAnswers before reveal');
  assert.ok(Array.isArray(hostQ.options) && hostQ.options.length === 5, 'host question must expose shuffled options array');
  assert.deepEqual(hostQ.options.slice().sort(), q.rankedAnswers.slice().sort());
});

test('G7: endRound and endGame emit per-player rank/score/wedges and reveal includes category + answerText for option 0', async (t) => {
  const ioEmitted = [];
  const io = { emit(event, data) { ioEmitted.push({ event, data }); } };
  const gm = new GameManager(io);
  t.after(() => { gm._clearTimer(); gm._clearStealWindow(); });

  const host = createMockSocket('host');
  const p1 = createMockSocket('p1');
  const p2 = createMockSocket('p2');
  gm.hostSocket = host;
  gm.addPlayer(p1, 'Alice', '🎮');
  gm.addPlayer(p2, 'Bob', '🦊');

  gm.questions = {
    rounds: [{
      roundType: 'standard',
      category: 'hist',
      questions: [{ question: 'Q?', options: ['Alpha', 'Beta', 'Gamma', 'Delta'], correctIndex: 0, category: 'History' }],
    }],
  };
  gm.totalRounds = 1;
  gm.currentRound = 0;
  gm.currentQuestionIndex = 0;

  host.emitted.length = p1.emitted.length = p2.emitted.length = 0;
  ioEmitted.length = 0;

  gm.startQuestion();
  await gm.submitAnswer('p1', 0, Date.now()); // Option A (index 0)
  await gm.submitAnswer('p2', 1, Date.now()); // Wrong

  const revealEvent = ioEmitted.find(e => e.event === EVENTS.GAME_ANSWER_REVEAL);
  assert.ok(revealEvent, 'revealAnswer must emit GAME_ANSWER_REVEAL');
  assert.equal(revealEvent.data.category, 'hist', 'reveal payload must include category');
  const aliceResult = revealEvent.data.results.find(r => r.playerId === 'p1');
  assert.equal(aliceResult.answer, 0);
  assert.equal(aliceResult.answerText, 'Alpha', 'reveal must resolve option 0 text');

  gm.endRound();
  const p1RR = p1.emitted.find(e => e.event === EVENTS.GAME_ROUND_RESULTS_PLAYER);
  const p2RR = p2.emitted.find(e => e.event === EVENTS.GAME_ROUND_RESULTS_PLAYER);
  assert.equal(p1RR.data.rank, 1, 'Alice (150 pts) should receive rank 1');
  assert.equal(p2RR.data.rank, 2, 'Bob (0 pts) should receive rank 2');
  assert.equal(p1RR.data.score, 150);
  assert.equal(p2RR.data.score, 0);

  gm.endGame();
  const p1GO = p1.emitted.find(e => e.event === EVENTS.GAME_OVER_PLAYER);
  const p2GO = p2.emitted.find(e => e.event === EVENTS.GAME_OVER_PLAYER);
  assert.equal(p1GO.data.rank, 1);
  assert.equal(p2GO.data.rank, 2);
  assert.equal(p2GO.data.score, 0);
});

test('G7: earlier responder disconnecting does not cut off remaining connected players before they answer', async (t) => {
  const io = { emit() {} };
  const gm = new GameManager(io);
  t.after(() => { gm._clearTimer(); gm._clearStealWindow(); });

  const host = createMockSocket('host');
  const p1 = createMockSocket('p1');
  const p2 = createMockSocket('p2');
  const p3 = createMockSocket('p3');
  gm.hostSocket = host;
  gm.addPlayer(p1, 'Alice', '🎮');
  gm.addPlayer(p2, 'Bob', '🦊');
  gm.addPlayer(p3, 'Charlie', '🚀');

  gm.questions = {
    rounds: [{
      roundType: 'standard',
      category: 'geo',
      questions: [{ question: 'Q?', options: ['A', 'B', 'C', 'D'], correctIndex: 0, category: 'Geography' }],
    }],
  };
  gm.totalRounds = 1;
  gm.currentRound = 0;
  gm.currentQuestionIndex = 0;

  gm.startQuestion();
  await gm.submitAnswer('p1', 0, Date.now()); // Alice answers
  gm.removePlayer('p1');                       // Alice disconnects
  await gm.submitAnswer('p2', 0, Date.now()); // Bob answers

  // Charlie is still connected and has NOT answered yet — must stay QUESTION_ACTIVE!
  assert.equal(gm.state, GAME_STATES.QUESTION_ACTIVE, 'connected Charlie must not be cut off');

  await gm.submitAnswer('p3', 0, Date.now()); // Charlie answers -> now reveal
  assert.equal(gm.state, GAME_STATES.ANSWER_REVEAL);
});

test('G7: host.js and player.js align roundNumber, s.id, award keys, option 0 display, and category name lookup', () => {
  const hostSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'host', 'host.js'), 'utf8');
  const playerSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'player', 'player.js'), 'utf8');

  assert.ok(hostSrc.includes('data.roundNumber'), 'host.js must read data.roundNumber');
  assert.ok(hostSrc.includes('s.id || s.playerId'), 'host.js must read s.id in renderRoundResults');
  assert.ok(hostSrc.includes('a.award || a.name'), 'host.js must read a.award in renderGameOver');
  assert.ok(hostSrc.includes('a.playerName || a.winner'), 'host.js must read a.playerName in renderGameOver');
  assert.ok(hostSrc.includes('a.value || a.stat'), 'host.js must read a.value in renderGameOver');
  assert.equal(hostSrc.includes("escapeHTML(r.answer || 'No answer')"), false, 'host.js must not treat MC index 0 as falsy "No answer"');
  assert.ok(playerSrc.includes('awards[j].award'), 'player.js must read awards[j].award');
  assert.ok(playerSrc.includes('EVENTS.RETURN_TO_LOBBY'), 'player.js must listen for EVENTS.RETURN_TO_LOBBY');
});
