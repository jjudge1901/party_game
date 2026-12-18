'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const GameManager = require('../server/gameManager');
const geminiClient = require('../server/geminiClient');
const { EVENTS, GAME_STATES } = require('../public/shared/socket-helpers');

function makeFakeIo() {
  const emitted = [];
  return {
    emitted,
    emit(event, payload) {
      emitted.push({ event, payload });
    },
  };
}

function makeFakeSocket(id) {
  const emitted = [];
  return {
    id,
    emitted,
    emit(event, payload) {
      emitted.push({ event, payload });
    },
  };
}

test('C3: Host force-skip during async Free-Text revealAnswer on last question must cancel stale reveal and never crash timer', async () => {
  const origJudge = geminiClient.judgeAnswer;
  const pendingJudgments = [];

  geminiClient.judgeAnswer = () => new Promise((resolve) => {
    pendingJudgments.push(resolve);
  });

  const io = makeFakeIo();
  const gm = new GameManager(io);
  const hostSock = makeFakeSocket('c3-host');
  const p1 = makeFakeSocket('c3-p1');
  const p2 = makeFakeSocket('c3-p2');
  gm.hostSocket = hostSock;

  try {
    gm.addPlayer(p1, 'Alice', '🦊');
    gm.addPlayer(p2, 'Bob', '🚀');

    gm.totalRounds = 1;
    gm.currentRound = 0;
    gm.currentQuestionIndex = 0;
    gm.questions = {
      rounds: [{
        roundNumber: 1,
        roundType: 'freeText',
        category: 'science',
        fallbackUsed: false,
        questions: [{
          question: 'What planet is known as the Red Planet?',
          answer: 'Mars',
          acceptableAnswers: ['planet mars'],
          category: 'science',
        }],
      }],
    };

    gm.startQuestion();
    assert.equal(gm.state, GAME_STATES.QUESTION_ACTIVE);

    // Submit non-exact answers so both enter async geminiClient.judgeAnswer
    const p1Submit = gm.submitAnswer(p1.id, 'The rusty red planet');
    const p2Submit = gm.submitAnswer(p2.id, 'Fourth rock from the sun');

    // Wait a tick for judgeAnswer calls to queue
    await new Promise((r) => setImmediate(r));
    assert.equal(gm.state, GAME_STATES.ANSWER_REVEAL);
    assert.equal(pendingJudgments.length, 2);

    // Host force-skips (KeyN -> HOST_ADVANCE with undefined fromState) during LLM judging on the last question
    gm.advance();
    assert.equal(gm.state, GAME_STATES.ROUND_RESULTS);
    assert.equal(gm.currentRound, 1);

    const revealCountBeforeResolve = io.emitted.filter((e) => e.event === EVENTS.GAME_ANSWER_REVEAL).length;

    // Resolve stale LLM judgments
    for (const resolve of pendingJudgments) {
      resolve({ correct: true, confidence: 0.9, explanation: 'Late judge response' });
    }
    await Promise.all([p1Submit, p2Submit]);

    // Stale reveal must abort cleanly: no GAME_ANSWER_REVEAL emitted and no crash timer scheduled
    const revealCountAfterResolve = io.emitted.filter((e) => e.event === EVENTS.GAME_ANSWER_REVEAL).length;
    assert.equal(revealCountAfterResolve, revealCountBeforeResolve, 'Stale Free-Text reveal must not emit after endRound()');
    assert.equal(gm.timer, null, 'Stale Free-Text reveal must not schedule an auto-advance timer after endRound()');
    assert.equal(gm.state, GAME_STATES.ROUND_RESULTS);

    // Defensive check: invoking startQuestion() past final round must never throw TypeError
    assert.doesNotThrow(() => gm.startQuestion());
  } finally {
    gm._clearTimer();
    gm._clearStealWindow();
    geminiClient.judgeAnswer = origJudge;
  }
});
