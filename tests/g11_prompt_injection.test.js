'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const GameManager = require('../server/gameManager');
const geminiClient = require('../server/geminiClient');

function createMockSocket(id) {
  return { id, emitted: [], emit(event, data) { this.emitted.push({ event, data }); } };
}

test('G11: submitAnswer enforces server-side length cap (200 chars) for freeText and bounds for MC answers', async (t) => {
  const gm = new GameManager({ emit() {} });
  t.after(() => { gm._clearTimer(); gm._clearStealWindow(); });

  const p1 = createMockSocket('p1');
  const p2 = createMockSocket('p2');
  gm.addPlayer(p1, 'Alice', '🎮');
  gm.addPlayer(p2, 'Bob', '🦊');

  gm.questions = {
    rounds: [{
      roundType: 'freeText',
      category: 'geo',
      questions: [{ question: 'Ocean?', answer: 'Pacific Ocean', acceptableAnswers: ['Pacific'], hint: '', category: 'Geography' }],
    }],
  };
  gm.totalRounds = 1;
  gm.currentRound = 0;
  gm.currentQuestionIndex = 0;
  gm.startQuestion();

  const huge = 'A'.repeat(5000);
  await gm.submitAnswer('p1', huge, Date.now());
  const stored = gm.answers.get('p1');
  assert.ok(stored, 'p1 answer should be stored');
  assert.equal(stored.answer.length, 200, 'server must cap freeText answer length to 200 chars');

  // Non-string object must be coerced safely or rejected
  await gm.submitAnswer('p2', { evil: true }, Date.now());
  assert.equal(gm.answers.has('p2'), false, 'non-string/non-null freeText payload must be rejected');
});

test('G11: exact/acceptable freeText match short-circuits locally without calling Gemini', async (t) => {
  const origJudge = geminiClient.judgeAnswer;
  let judgeCalls = 0;
  geminiClient.judgeAnswer = async () => {
    judgeCalls++;
    return { correct: false, confidence: 1, explanation: 'Should not be called' };
  };
  t.after(() => { geminiClient.judgeAnswer = origJudge; });

  const gm = new GameManager({ emit() {} });
  t.after(() => { gm._clearTimer(); gm._clearStealWindow(); });

  const p1 = createMockSocket('p1');
  gm.addPlayer(p1, 'Alice', '🎮');
  gm.questions = {
    rounds: [{
      roundType: 'freeText',
      category: 'geo',
      questions: [{ question: 'Ocean?', answer: 'Pacific Ocean', acceptableAnswers: ['Pacific'], hint: '', category: 'Geography' }],
    }],
  };
  gm.totalRounds = 1;
  gm.currentRound = 0;
  gm.currentQuestionIndex = 0;
  gm.startQuestion();

  await gm.submitAnswer('p1', '  pacific  ', Date.now());
  assert.equal(judgeCalls, 0, 'exact/acceptable answer match must not waste a Gemini call');
  assert.equal(gm.players.get('p1').score, 150);
});

test('G11: geminiClient.judgeAnswer separates instructions from untrusted JSON-encoded player_answer', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server', 'geminiClient.js'), 'utf8');
  assert.equal(
    src.includes('Player\'s answer: "${playerAnswer}"'),
    false,
    'geminiClient.js must not interpolate raw playerAnswer inside unescaped quotes'
  );
  assert.ok(src.includes('systemInstruction'), 'geminiClient.js must use systemInstruction for judging rules');
  assert.ok(src.includes('<player_answer>'), 'geminiClient.js must wrap untrusted player answer in explicit delimiters');
  assert.ok(src.includes('JSON.stringify('), 'geminiClient.js must JSON-encode untrusted player answer');
});
