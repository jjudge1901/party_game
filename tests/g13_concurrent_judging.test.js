'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const GameManager = require('../server/gameManager');
const geminiClient = require('../server/geminiClient');

function createMockSocket(id) {
  return { id, emitted: [], emit(event, data) { this.emitted.push({ event, data }); } };
}

test('G13: Free-Text revealAnswer judges multiple players concurrently instead of serially', async (t) => {
  const origJudge = geminiClient.judgeAnswer;
  let inFlight = 0;
  let maxInFlight = 0;

  geminiClient.judgeAnswer = async () => {
    inFlight++;
    if (inFlight > maxInFlight) maxInFlight = inFlight;
    await new Promise(resolve => setTimeout(resolve, 25));
    inFlight--;
    return { correct: true, confidence: 0.9, explanation: 'Close enough' };
  };
  t.after(() => { geminiClient.judgeAnswer = origJudge; });

  const gm = new GameManager({ emit() {} });
  t.after(() => { gm._clearTimer(); gm._clearStealWindow(); });

  for (let i = 1; i <= 4; i++) {
    gm.addPlayer(createMockSocket(`p${i}`), `Player${i}`, '🎮');
  }
  gm.questions = {
    rounds: [{
      roundType: 'freeText',
      category: 'geo',
      questions: [{ question: 'Largest ocean?', answer: 'Pacific Ocean', acceptableAnswers: [], hint: '', category: 'Geography' }],
    }],
  };
  gm.totalRounds = 1;
  gm.currentRound = 0;
  gm.currentQuestionIndex = 0;
  gm.startQuestion();

  await gm.submitAnswer('p1', 'Pacfic', Date.now());
  await gm.submitAnswer('p2', 'Pascific', Date.now());
  await gm.submitAnswer('p3', 'The big pacific', Date.now());
  await gm.submitAnswer('p4', 'Pacifik', Date.now());

  assert.equal(maxInFlight, 4, `expected 4 concurrent judgeAnswer calls, got ${maxInFlight}`);
});
