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

function setupGame(t, roundType = 'blitz') {
  const host = createMockSocket('host');
  const p1 = createMockSocket('p1');
  const p2 = createMockSocket('p2');
  const io = {
    emit(event, data) {
      [host, p1, p2].forEach(s => s.emit(event, data));
    },
  };
  const gm = new GameManager(io);
  t.after(() => {
    gm._clearTimer();
    gm._clearStealWindow();
  });

  gm.hostSocket = host;
  gm.addPlayer(p1, 'Alice', '🎮');
  gm.addPlayer(p2, 'Bob', '🦊');

  gm.questions = {
    rounds: [{
      roundType,
      category: 'sci',
      questions: [
        { question: '2+2?', options: ['3', '4', '5', '6'], correctIndex: 1, category: 'Science & Nature' },
        { question: '3+3?', options: ['5', '6', '7', '8'], correctIndex: 1, category: 'Science & Nature' },
      ],
    }],
  };
  gm.totalRounds = 1;
  gm.currentRound = 0;
  gm.currentQuestionIndex = 0;

  host.emitted.length = p1.emitted.length = p2.emitted.length = 0;
  return { gm, host, p1, p2 };
}

test('G8: Blitz round emits perQuestionSeconds (6s) per question instead of 60s', (t) => {
  const { gm, host, p1 } = setupGame(t, 'blitz');

  gm.startQuestion();

  const hostQ = host.emitted.find(e => e.event === EVENTS.GAME_QUESTION);
  const p1Q = p1.emitted.find(e => e.event === EVENTS.GAME_QUESTION_PLAYER);
  assert.equal(hostQ.data.timerSeconds, 6, 'Blitz host question must use 6s perQuestionSeconds');
  assert.equal(p1Q.data.timerSeconds, 6, 'Blitz player question must use 6s perQuestionSeconds');
});

test('G8: Pause and Resume during ROUND_INTRO preserves ROUND_INTRO callback instead of calling revealAnswer', async (t) => {
  const { gm } = setupGame(t, 'standard');

  gm.startRound();
  assert.equal(gm.state, GAME_STATES.ROUND_INTRO);

  gm.handlePause();
  assert.equal(gm.timer, null);
  assert.ok(gm.timerRemaining > 0, 'pausing during ROUND_INTRO must record remaining time');

  // Shorten remaining time so test completes immediately after resume
  gm.timerRemaining = 25;
  gm.handleResume();

  await new Promise(resolve => setTimeout(resolve, 60));
  assert.equal(gm.state, GAME_STATES.QUESTION_ACTIVE, 'resuming ROUND_INTRO must transition to QUESTION_ACTIVE, not ANSWER_REVEAL');
});

test('G8: Pause and Resume during STEAL_ACTIVE preserves stealWindow timer', async (t) => {
  const { gm } = setupGame(t, 'steal');

  gm.startQuestion();
  await gm.submitAnswer('p1', 0, Date.now()); // miss -> STEAL_ACTIVE
  assert.equal(gm.state, GAME_STATES.STEAL_ACTIVE);
  assert.notEqual(gm.stealWindow, null);

  gm.handlePause();
  assert.equal(gm.stealWindow, null);
  assert.ok(gm.stealRemaining > 0, 'pausing during STEAL_ACTIVE must record stealRemaining');

  gm.stealRemaining = 25;
  gm.handleResume();
  assert.notEqual(gm.stealWindow, null, 'resuming must restart stealWindow');

  await new Promise(resolve => setTimeout(resolve, 60));
  assert.equal(gm.state, GAME_STATES.ANSWER_REVEAL, 'resumed stealWindow must expire into ANSWER_REVEAL');
});

test('G8: player.js listens for GAME_PAUSED and GAME_RESUMED to pause client countdown', () => {
  const playerSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'player', 'player.js'), 'utf8');
  assert.ok(playerSrc.includes('EVENTS.GAME_PAUSED'), 'player.js must handle EVENTS.GAME_PAUSED');
  assert.ok(playerSrc.includes('EVENTS.GAME_RESUMED'), 'player.js must handle EVENTS.GAME_RESUMED');
});
