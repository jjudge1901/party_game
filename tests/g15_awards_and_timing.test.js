'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const GameManager = require('../server/gameManager');
const scoring = require('../server/scoring');

function createMockSocket(id) {
  return { id, emitted: [], emit(event, data) { this.emitted.push({ event, data }); } };
}

test('G15: Speed Demon awards the faster responder using server-side questionStartTime (immune to phone clock skew)', async (t) => {
  const gm = new GameManager({ emit() {} });
  t.after(() => { gm._clearTimer(); gm._clearStealWindow(); });

  const p1 = createMockSocket('p1');
  const p2 = createMockSocket('p2');
  gm.addPlayer(p1, 'FastAlice', '🎮');
  gm.addPlayer(p2, 'SlowBob', '🦊');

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

  // Alice answers quickly (even with skewed client clock)
  await gm.submitAnswer('p1', 0, Date.now() - 60000);
  await new Promise(resolve => setTimeout(resolve, 40));
  // Bob answers 40ms later
  await gm.submitAnswer('p2', 0, Date.now() + 60000);

  const aliceFast = gm.players.get('p1').stats.fastestAnswer;
  const bobFast = gm.players.get('p2').stats.fastestAnswer;
  assert.ok(aliceFast >= 0 && bobFast >= 0, 'answerTimeMs must be non-negative');
  assert.ok(aliceFast < bobFast, `FastAlice (${aliceFast}ms) must be faster than SlowBob (${bobFast}ms)`);
});

test('G15: Category Royalty tie-breaker prefers more questions answered (5/5 beats 1/1)', () => {
  const statsMap = new Map([
    ['p1', { name: 'Alice', stats: { totalCorrect: 5, fastestAnswer: Infinity, roundPoints: [], bestStreak: 5, categoryAccuracy: { History: { correct: 5, total: 5 } } } }],
    ['p2', { name: 'Bob', stats: { totalCorrect: 1, fastestAnswer: Infinity, roundPoints: [], bestStreak: 1, categoryAccuracy: { Geography: { correct: 1, total: 1 } } } }],
  ]);

  const awards = scoring.generateAwards(statsMap);
  const royalty = awards.find(a => a.award === 'Category Royalty');
  assert.ok(royalty);
  assert.equal(royalty.playerName, 'Alice', '5/5 (100%) must beat 1/1 (100%) on tie');
});
