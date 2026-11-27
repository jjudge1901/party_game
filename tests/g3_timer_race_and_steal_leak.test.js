'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const GameManager = require('../server/gameManager');
const { GAME_STATES } = require('../public/shared/socket-helpers');

function createMockSocket(id) {
  return { id, emitted: [], emit(event, data) { this.emitted.push({ event, data }); } };
}

function setupGame(t, roundType = 'standard') {
  const io = { emit() {} };
  const gm = new GameManager(io);
  t.after(() => {
    gm._clearTimer();
    gm._clearStealWindow();
  });

  const host = createMockSocket('host');
  const p1 = createMockSocket('p1');
  const p2 = createMockSocket('p2');
  gm.hostSocket = host;
  gm.addPlayer(p1, 'Alice', '🎮');
  gm.addPlayer(p2, 'Bob', '🦊');

  gm.questions = {
    rounds: [{
      roundType,
      category: 'geo',
      questions: [
        { question: 'Q1?', options: ['A', 'B', 'C', 'D'], correctIndex: 0, category: 'Geography' },
        { question: 'Q2?', options: ['A', 'B', 'C', 'D'], correctIndex: 1, category: 'Geography' },
      ],
    }],
  };
  gm.totalRounds = 1;
  gm.currentRound = 0;
  gm.currentQuestionIndex = 0;

  return { gm, host, p1, p2 };
}

test('G3: stale advance from roundIntro or answerReveal arriving in questionActive must not skip question', (t) => {
  const { gm } = setupGame(t, 'standard');

  gm.startRound();
  assert.equal(gm.state, GAME_STATES.ROUND_INTRO);

  // Server advances to Q1 first
  gm._clearTimer();
  gm.startQuestion();
  assert.equal(gm.state, GAME_STATES.QUESTION_ACTIVE);
  assert.equal(gm.currentQuestionIndex, 0);

  // Late advance meant for ROUND_INTRO arrives after server already entered QUESTION_ACTIVE
  gm.advance(GAME_STATES.ROUND_INTRO);
  assert.equal(gm.currentQuestionIndex, 0, 'stale ROUND_INTRO advance must not force-skip Q1');
  assert.equal(gm.state, GAME_STATES.QUESTION_ACTIVE);

  // Late advance meant for ANSWER_REVEAL arriving in QUESTION_ACTIVE must also not skip
  gm.advance(GAME_STATES.ANSWER_REVEAL);
  assert.equal(gm.currentQuestionIndex, 0, 'stale ANSWER_REVEAL advance must not force-skip Q1');

  // Explicit force-skip (no expectedState or expectedState === QUESTION_ACTIVE) still skips
  gm.advance();
  assert.equal(gm.currentQuestionIndex, 1, 'explicit force-skip must advance to Q2');
});

test('G3: advance during ANSWER_REVEAL and returnToLobby must clear active stealWindow timer', (t) => {
  const { gm } = setupGame(t, 'steal');

  gm.startQuestion();
  gm._clearTimer();
  gm.state = GAME_STATES.ANSWER_REVEAL;
  gm._startStealWindow(gm.questions.rounds[0].questions[0]);
  assert.notEqual(gm.stealWindow, null, 'stealWindow should be active');

  gm.advance();
  assert.equal(gm.stealWindow, null, 'advance() in ANSWER_REVEAL must clear stealWindow');

  // Also verify returnToLobby clears stealWindow
  gm._startStealWindow(gm.questions.rounds[0].questions[0]);
  assert.notEqual(gm.stealWindow, null);
  gm.returnToLobby();
  assert.equal(gm.stealWindow, null, 'returnToLobby() must clear stealWindow');
});

test('G3: host.js roundIntro and answerReveal progress bars must not emit competing HOST_ADVANCE', () => {
  const hostSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'host', 'host.js'), 'utf8');

  // Extract renderRoundIntro body up to renderQuestion
  const introStart = hostSrc.indexOf('function renderRoundIntro(data)');
  const introEnd = hostSrc.indexOf('function renderQuestion(data)');
  const introBody = hostSrc.slice(introStart, introEnd);
  assert.equal(
    introBody.includes('advanceFromServer('),
    false,
    'renderRoundIntro must not call advanceFromServer() (server owns 4s timer)'
  );

  // Extract renderAnswerReveal body up to renderRoundResults
  const revealStart = hostSrc.indexOf('function renderAnswerReveal(data)');
  const revealEnd = hostSrc.indexOf('function renderRoundResults(data)');
  const revealBody = hostSrc.slice(revealStart, revealEnd);
  assert.equal(
    revealBody.includes('startAutoAdvance(5000)'),
    false,
    'renderAnswerReveal must not call startAutoAdvance(5000) that emits advanceFromServer() (server owns 5s timer)'
  );
});
