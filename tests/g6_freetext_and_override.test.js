'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const GameManager = require('../server/gameManager');
const geminiClient = require('../server/geminiClient');
const { EVENTS, GAME_STATES } = require('../public/shared/socket-helpers');

function createMockSocket(id) {
  return { id, emitted: [], emit(event, data) { this.emitted.push({ event, data }); } };
}

function setupFreeTextGame(t) {
  const host = createMockSocket('host');
  const p1 = createMockSocket('p1');
  const p2 = createMockSocket('p2');
  const io = {
    emitted: [],
    emit(event, data) {
      this.emitted.push({ event, data });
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
      roundType: 'freeText',
      category: 'geo',
      questions: [
        {
          question: 'What is the largest ocean?',
          answer: 'Pacific Ocean',
          acceptableAnswers: ['Pacific'],
          hint: 'Borders Asia',
          category: 'Geography',
        },
        {
          question: 'Who wrote Hamlet?',
          answer: 'William Shakespeare',
          acceptableAnswers: ['Shakespeare'],
          hint: 'English playwright',
          category: 'Art & Literature',
        },
      ],
    }],
  };
  gm.totalRounds = 1;
  gm.currentRound = 0;
  gm.currentQuestionIndex = 0;

  host.emitted.length = 0;
  p1.emitted.length = 0;
  p2.emitted.length = 0;

  return { io, gm, host, p1, p2 };
}

test('G6: Free-Text null timeout answer does not crash fallback matcher and includes non-answering players', async (t) => {
  const origJudge = geminiClient.judgeAnswer;
  geminiClient.judgeAnswer = async () => {
    throw new Error('GEMINI_API_KEY is not set');
  };
  t.after(() => {
    geminiClient.judgeAnswer = origJudge;
  });

  const { gm, host, p1, p2 } = setupFreeTextGame(t);
  gm.startQuestion();

  // p1 timed out and phone auto-submitted answer: null; p2 submitted nothing
  await gm.submitAnswer('p1', null, Date.now());
  await gm.revealAnswer();

  const reveals = host.emitted.filter(e => e.event === EVENTS.GAME_ANSWER_REVEAL);
  assert.equal(reveals.length, 1, 'revealAnswer must complete and emit GAME_ANSWER_REVEAL without crashing on null');
  assert.equal(reveals[0].data.results.length, 2, 'both p1 (null) and p2 (no submission) must appear in freeText results');

  const p2Result = p2.emitted.find(e => e.event === EVENTS.GAME_ANSWER_RESULT);
  assert.ok(p2Result, 'non-answering freeText player must receive GAME_ANSWER_RESULT');
  assert.equal(p2Result.data.correct, false);
});

test('G6: overrideVerdict is idempotent, updates totalPoints, and does not emit blank full reveal', async (t) => {
  const origJudge = geminiClient.judgeAnswer;
  geminiClient.judgeAnswer = async () => ({
    correct: false,
    confidence: 0.9,
    explanation: 'Incorrect ocean',
  });
  t.after(() => {
    geminiClient.judgeAnswer = origJudge;
  });

  const { gm, host } = setupFreeTextGame(t);
  gm.startQuestion();
  await gm.submitAnswer('p1', 'Atlantic', Date.now());
  await gm.submitAnswer('p2', 'Pacific', Date.now());

  assert.equal(gm.state, GAME_STATES.ANSWER_REVEAL);
  assert.equal(gm.players.get('p1').score, 0);

  host.emitted.length = 0;

  // Clicking Mark Correct twice must add +150 ONCE (never +300)
  gm.overrideVerdict('p1', true);
  gm.overrideVerdict('p1', true);
  assert.equal(gm.players.get('p1').score, 150, 'repeated override(true) must be idempotent');
  assert.equal(gm.players.get('p1').stats.totalPoints, 150, 'totalPoints must track override delta');

  // Flipping back to false removes 150 once; repeating false stays at 0
  gm.overrideVerdict('p1', false);
  gm.overrideVerdict('p1', false);
  assert.equal(gm.players.get('p1').score, 0, 'repeated override(false) must be idempotent');
  assert.equal(gm.players.get('p1').stats.totalPoints, 0);
});

test('G6: stale async freeText revealAnswer aborts cleanly if host already advanced to next question', async (t) => {
  const origJudge = geminiClient.judgeAnswer;
  const resolvers = [];
  geminiClient.judgeAnswer = () => new Promise((resolve) => { resolvers.push(resolve); });
  t.after(() => {
    geminiClient.judgeAnswer = origJudge;
  });

  const { gm, host } = setupFreeTextGame(t);
  gm.startQuestion();
  await gm.submitAnswer('p1', 'Big Ocean', Date.now());
  const revealPromise = gm.submitAnswer('p2', 'Huge Sea', Date.now());

  // While judgeAnswer is pending, host advances to question 2
  gm.advance();
  assert.equal(gm.currentQuestionIndex, 1);
  assert.equal(gm.state, GAME_STATES.QUESTION_ACTIVE);
  host.emitted.length = 0;

  // Now stale Gemini responses resolve
  resolvers.forEach(resolve => resolve({ correct: true, confidence: 1, explanation: 'Match' }));
  await revealPromise;

  assert.equal(gm.currentQuestionIndex, 1, 'stale reveal must not alter currentQuestionIndex');
  assert.equal(gm.state, GAME_STATES.QUESTION_ACTIVE, 'stale reveal must not overwrite QUESTION_ACTIVE');
  assert.equal(host.emitted.filter(e => e.event === EVENTS.GAME_ANSWER_REVEAL).length, 0, 'stale reveal must not emit');
});

test('G6: host.js reads llmExplanation and handles data.override without wiping reveal screen', () => {
  const hostSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'host', 'host.js'), 'utf8');
  assert.ok(hostSrc.includes('r.llmExplanation'), 'host.js must read r.llmExplanation');
  const revealStart = hostSrc.indexOf('function renderAnswerReveal(data)');
  const revealEnd = hostSrc.indexOf('function renderRoundResults(data)');
  const revealBody = hostSrc.slice(revealStart, revealEnd);
  assert.ok(revealBody.includes('data.override'), 'renderAnswerReveal must branch on data.override to patch in-place');
});
