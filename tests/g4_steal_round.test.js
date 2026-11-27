'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const GameManager = require('../server/gameManager');
const { EVENTS, GAME_STATES } = require('../public/shared/socket-helpers');

function createMockSocket(id) {
  return { id, emitted: [], emit(event, data) { this.emitted.push({ event, data }); } };
}

function createFanoutIo(sockets = []) {
  const emitted = [];
  return {
    emitted,
    register(s) { sockets.push(s); },
    emit(event, data) {
      emitted.push({ event, data });
      for (const s of sockets) s.emit(event, data);
    },
  };
}

function setupStealGame(t, playerCount = 2) {
  const io = createFanoutIo();
  const gm = new GameManager(io);
  t.after(() => {
    gm._clearTimer();
    gm._clearStealWindow();
  });

  const host = createMockSocket('host');
  io.register(host);
  gm.hostSocket = host;

  const players = [];
  for (let i = 1; i <= playerCount; i++) {
    const sock = createMockSocket(`p${i}`);
    io.register(sock);
    gm.addPlayer(sock, `Player${i}`, '🎮');
    players.push(sock);
  }

  gm.questions = {
    rounds: [{
      roundType: 'steal',
      category: 'sci',
      questions: [
        { question: 'Smallest planet?', options: ['Mars', 'Mercury', 'Venus', 'Pluto'], correctIndex: 1, category: 'Science & Nature' },
        { question: 'Hardest substance?', options: ['Gold', 'Iron', 'Diamond', 'Titanium'], correctIndex: 2, category: 'Science & Nature' },
      ],
    }],
  };
  gm.totalRounds = 1;
  gm.currentRound = 0;
  gm.currentQuestionIndex = 0;

  host.emitted.length = 0;
  players.forEach(p => { p.emitted.length = 0; });

  return { io, gm, host, players };
}

test('G4: Steal spotlight miss opens STEAL_ACTIVE window without revealing answer, buzz + stealAnswer awards 150 pts', async (t) => {
  const { gm, host, players: [p1, p2] } = setupStealGame(t, 2);

  gm.startQuestion();
  assert.equal(gm.state, GAME_STATES.QUESTION_ACTIVE);

  // Only spotlight player (p1 on Q0) gets the MC question; p2 waits
  assert.equal(p1.emitted.filter(e => e.event === EVENTS.GAME_QUESTION_PLAYER).length, 1);
  assert.equal(p2.emitted.filter(e => e.event === EVENTS.GAME_QUESTION_PLAYER).length, 0);

  // p1 answers WRONG (index 0 instead of 1)
  await gm.submitAnswer('p1', 0, Date.now());

  // Answer must NOT be revealed yet; server enters STEAL_ACTIVE and notifies p2 to buzz
  assert.equal(gm.state, GAME_STATES.STEAL_ACTIVE);
  assert.equal(host.emitted.filter(e => e.event === EVENTS.GAME_ANSWER_REVEAL).length, 0, 'answer must stay hidden until steal resolves');

  const p2StealBuzz = p2.emitted.filter(e => e.event === EVENTS.GAME_STEAL_OPPORTUNITY);
  assert.equal(p2StealBuzz.length, 1, 'non-spotlight player should receive buzz opportunity');
  assert.equal(p2StealBuzz[0].data.mode, 'buzz');

  // Spotlight player (p1) cannot buzz to steal their own miss
  gm.handleBuzz('p1');
  assert.equal(p1.emitted.filter(e => e.event === EVENTS.GAME_STEAL_OPPORTUNITY).length, 0);

  // p2 buzzes in and receives steal answer MC options
  gm.handleBuzz('p2');
  const p2StealOpts = p2.emitted.filter(e => e.event === EVENTS.GAME_STEAL_OPPORTUNITY);
  assert.equal(p2StealOpts.length, 2, 'buzz winner should receive MC options payload');
  assert.equal(p2StealOpts[1].data.mode, 'answer');
  assert.deepEqual(p2StealOpts[1].data.options, ['Mars', 'Mercury', 'Venus', 'Pluto']);

  // Non-winner (p1) cannot submit stealAnswer
  await gm.submitStealAnswer('p1', 1);
  assert.equal(gm.players.get('p1').score, 0);

  // p2 submits correct steal answer (index 1) -> 150 pts + full reveal emitted
  await gm.submitStealAnswer('p2', 1);
  assert.equal(gm.state, GAME_STATES.ANSWER_REVEAL);
  assert.equal(gm.players.get('p2').score, 150, 'successful steal awards 150 points');
  assert.equal(gm.players.get('p1').score, 0);

  const reveals = host.emitted.filter(e => e.event === EVENTS.GAME_ANSWER_REVEAL);
  assert.equal(reveals.length, 1);
  assert.ok(Array.isArray(reveals[0].data.results), 'reveal must contain full results array');
  assert.equal(reveals[0].data.correctAnswer.text, 'Mercury');
});

test('G4: Correct spotlight answer reveals immediately without entering STEAL_ACTIVE', async (t) => {
  const { gm, host, players: [p1, p2] } = setupStealGame(t, 2);

  gm.startQuestion();
  await gm.submitAnswer('p1', 1, Date.now()); // correct index = 1 (Mercury)

  assert.equal(gm.state, GAME_STATES.ANSWER_REVEAL, 'correct spotlight answer must go straight to ANSWER_REVEAL');
  assert.equal(gm.stealWindow, null, 'no steal window should open on correct answer');
  assert.equal(gm.players.get('p1').score, 100);
  assert.equal(gm.players.get('p2').score, 0);
  assert.equal(p2.emitted.filter(e => e.event === EVENTS.GAME_STEAL_OPPORTUNITY).length, 0);
  assert.equal(host.emitted.filter(e => e.event === EVENTS.GAME_ANSWER_REVEAL).length, 1);
});

test('G4: Spotlight timeout opens STEAL_ACTIVE and no-buzz timeout dismisses buzz screen on reveal', async (t) => {
  const { gm, players: [p1, p2] } = setupStealGame(t, 2);

  gm.startQuestion();
  p1.emitted.length = 0;
  p2.emitted.length = 0;

  // Simulate spotlight question timer expiry
  await gm.revealAnswer();
  assert.equal(gm.state, GAME_STATES.STEAL_ACTIVE, 'spotlight timeout must open STEAL_ACTIVE');
  assert.equal(p2.emitted.filter(e => e.event === EVENTS.GAME_STEAL_OPPORTUNITY).length, 1);

  p2.emitted.length = 0;
  // Simulate steal window timeout (nobody buzzed)
  await gm.revealAnswer();
  assert.equal(gm.state, GAME_STATES.ANSWER_REVEAL);
  assert.equal(
    p2.emitted.filter(e => e.event === EVENTS.GAME_WAITING).length,
    1,
    'non-buzzing player must receive GAME_WAITING to clear BUZZ IN screen on reveal'
  );
});

test('G4: 1-player test mode skips steal window cleanly on wrong answer', async (t) => {
  const { gm, host, players: [p1] } = setupStealGame(t, 1);

  gm.startQuestion();
  await gm.submitAnswer('p1', 0, Date.now());
  assert.equal(gm.state, GAME_STATES.ANSWER_REVEAL);
  assert.equal(gm.stealWindow, null, '1-player test mode must not start a stealWindow timer');
  assert.equal(host.emitted.filter(e => e.event === EVENTS.GAME_ANSWER_REVEAL).length, 1);
});

test('G4: player.js handles steal answer mode and emits player:stealAnswer', () => {
  const playerSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'player', 'player.js'), 'utf8');
  assert.ok(
    playerSrc.includes('PLAYER_STEAL_ANSWER') || playerSrc.includes('player:stealAnswer'),
    'player.js must emit player:stealAnswer when answering a steal'
  );
});
