const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const GameManager = require('../server/gameManager');
const { EVENTS, GAME_STATES, ENDGAME_TYPES } = require('../public/shared/socket-helpers');

function createMockSocket(id) {
  const emitted = [];
  return {
    id,
    emitted,
    emit(event, payload) {
      emitted.push({ event, payload });
    },
  };
}

function createMockIo() {
  const emitted = [];
  return {
    emitted,
    emit(event, payload) {
      emitted.push({ event, payload });
    },
  };
}

test('G17: startEndgame emits typeName, description, spotlightPlayers with object-map wedgeCount and owns 5s server timer', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const io = createMockIo();
  const gm = new GameManager(io);
  const host = createMockSocket('host-1');
  const p1 = createMockSocket('p1');
  const p2 = createMockSocket('p2');
  gm.hostSocket = host;
  gm.addPlayer(p1, 'Alice', '🦊');
  gm.addPlayer(p2, 'Bob', '🚀');
  gm.players.get('p1').score = 300;
  gm.players.get('p1').wedges = { geo: true, ent: true, hist: true };
  gm.players.get('p2').score = 500;
  gm.players.get('p2').wedges = { geo: true };
  gm.endgameType = 'classicTP';

  gm.startEndgame();

  const endgameEmit = io.emitted.find(e => e.event === EVENTS.GAME_ENDGAME);
  assert.ok(endgameEmit, 'GAME_ENDGAME must be emitted');
  assert.equal(endgameEmit.payload.type, 'classicTP');
  assert.equal(endgameEmit.payload.typeName, 'Classic Trivial Pursuit');
  assert.ok(endgameEmit.payload.description.length > 0, 'description must be non-empty');
  assert.ok(Array.isArray(endgameEmit.payload.spotlightPlayers), 'spotlightPlayers must be an array');
  assert.equal(endgameEmit.payload.spotlightPlayers.length, 2);
  assert.equal(endgameEmit.payload.spotlightPlayers[0].name, 'Alice');
  assert.equal(endgameEmit.payload.spotlightPlayers[0].wedgeCount, 3);
  assert.equal(endgameEmit.payload.spotlightPlayers[1].name, 'Bob');
  assert.equal(endgameEmit.payload.spotlightPlayers[1].wedgeCount, 1);

  // Pause halfway through ENDGAME and confirm timer is preserved on resume
  t.mock.timers.tick(2500);
  gm.handlePause();
  t.mock.timers.tick(10000);
  assert.equal(gm.state, GAME_STATES.ENDGAME, 'must remain in ENDGAME while paused');
  gm.handleResume();
  t.mock.timers.tick(2600);

  assert.equal(gm.state, GAME_STATES.GAME_OVER);
  const gameOver = host.emitted.find(e => e.event === EVENTS.GAME_OVER);
  assert.ok(gameOver, 'Server timer must transition ENDGAME to GAME_OVER after resume');
  assert.equal(gameOver.payload.winner.name, 'Alice');
  assert.equal(gameOver.payload.endgameType, 'classicTP');
});

test('G17: classicTP and highestScore rank and tie-break correctly with object-map wedges', () => {
  const io = createMockIo();
  const gm = new GameManager(io);
  const host = createMockSocket('host-1');
  const p1 = createMockSocket('p1');
  const p2 = createMockSocket('p2');
  const p3 = createMockSocket('p3');
  gm.hostSocket = host;
  gm.addPlayer(p1, 'Alice', '🦊');
  gm.addPlayer(p2, 'Bob', '🚀');
  gm.addPlayer(p3, 'Cara', '🦁');

  // Alice: 3 wedges, 400 pts; Bob: 1 wedge, 600 pts; Cara: 3 wedges, 500 pts
  gm.players.get('p1').score = 400;
  gm.players.get('p1').wedges = { geo: true, ent: true, hist: true };
  gm.players.get('p2').score = 600;
  gm.players.get('p2').wedges = { geo: true };
  gm.players.get('p3').score = 500;
  gm.players.get('p3').wedges = { geo: true, sci: true, art: true };

  // classicTP: Cara (3 wedges, 500) > Alice (3 wedges, 400) > Bob (1 wedge, 600)
  gm.endgameType = 'classicTP';
  gm.endGame();
  const classicOver = host.emitted.filter(e => e.event === EVENTS.GAME_OVER).pop();
  assert.deepEqual(classicOver.payload.finalScores.map(s => s.name), ['Cara', 'Alice', 'Bob']);
  assert.equal(classicOver.payload.winner.name, 'Cara');

  const caraRank = p3.emitted.filter(e => e.event === EVENTS.GAME_OVER_PLAYER).pop().payload.rank;
  const aliceRank = p1.emitted.filter(e => e.event === EVENTS.GAME_OVER_PLAYER).pop().payload.rank;
  const bobRank = p2.emitted.filter(e => e.event === EVENTS.GAME_OVER_PLAYER).pop().payload.rank;
  assert.deepEqual([caraRank, aliceRank, bobRank], [1, 2, 3]);

  // highestScore tie-breaker: equal 600 pts -> more wedges wins
  gm.players.get('p1').score = 600; // Alice: 600 pts, 3 wedges vs Bob: 600 pts, 1 wedge
  gm.endgameType = 'highestScore';
  gm.endGame();
  const scoreOver = host.emitted.filter(e => e.event === EVENTS.GAME_OVER).pop();
  assert.deepEqual(scoreOver.payload.finalScores.map(s => s.name), ['Alice', 'Bob', 'Cara']);
  assert.equal(scoreOver.payload.winner.name, 'Alice');
});

test('G17: early advance and returnToLobby during ENDGAME cancel 5s timer cleanly', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const io = createMockIo();
  const gm = new GameManager(io);
  const host = createMockSocket('host-1');
  const p1 = createMockSocket('p1');
  gm.hostSocket = host;
  gm.addPlayer(p1, 'Alice', '🦊');
  gm.endgameType = 'highestScore';

  gm.startEndgame();
  gm.advance(GAME_STATES.ENDGAME);
  assert.equal(gm.state, GAME_STATES.GAME_OVER);
  const countAfterAdvance = host.emitted.filter(e => e.event === EVENTS.GAME_OVER).length;
  assert.equal(countAfterAdvance, 1);

  t.mock.timers.tick(6000);
  assert.equal(host.emitted.filter(e => e.event === EVENTS.GAME_OVER).length, 1, 'no duplicate GAME_OVER after early advance');

  // Also test returnToLobby cancels pending ENDGAME timer
  gm.startEndgame();
  gm.returnToLobby();
  assert.equal(gm.state, GAME_STATES.LOBBY);
  t.mock.timers.tick(6000);
  assert.equal(gm.state, GAME_STATES.LOBBY, 'returnToLobby must cancel ENDGAME timer');
});

test('G17: ENDGAME_TYPES and host.js renderEndgame / renderGameOver align with server ranking', () => {
  assert.deepEqual([...ENDGAME_TYPES].sort(), ['classicTP', 'highestScore']);

  const hostSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'host', 'host.js'), 'utf8');
  const endgameFn = hostSrc.match(/function renderEndgame\(data\) \{[\s\S]*?\n  \}/);
  assert.ok(endgameFn, 'renderEndgame must exist in host.js');
  assert.ok(!endgameFn[0].includes('advanceFromServer'), 'renderEndgame must not schedule competing client auto-advance');
  assert.ok(!endgameFn[0].includes('clearAutoAdvance'), 'renderEndgame must not call undefined clearAutoAdvance');

  const gameOverFn = hostSrc.match(/function renderGameOver\(data\) \{[\s\S]*?\n  \}/);
  assert.ok(gameOverFn, 'renderGameOver must exist in host.js');
  assert.ok(!gameOverFn[0].includes('.sort('), 'renderGameOver must preserve server-ranked finalScores order');
});
