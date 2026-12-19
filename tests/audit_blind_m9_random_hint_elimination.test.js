'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { LifelineManager, buildFallbackHint } = require('../server/engine/lifelines');

test('Blind M9: buildFallbackHint eliminates a random wrong option rather than deterministically leaking correctIndex', () => {
  const qCorrectB = { options: ['A', 'B', 'C', 'D'], correctIndex: 1 };
  const seen = new Set();
  for (let i = 0; i < 120; i += 1) {
    const res = buildFallbackHint(qCorrectB, 1);
    assert.notEqual(res.eliminatedOptionIndex, 1, 'Correct option must never be eliminated');
    assert.equal([0, 2, 3].includes(res.eliminatedOptionIndex), true);
    seen.add(res.eliminatedOptionIndex);
  }
  assert.equal(seen.size, 3, `Expected all 3 wrong indices to appear randomly across 120 trials (saw: ${Array.from(seen)})`);

  // Injected randomInt determinism check
  const pickedLast = buildFallbackHint(qCorrectB, 1, { randomInt: (len) => len - 1 });
  assert.equal(pickedLast.eliminatedOptionIndex, 3);
});

test('Blind M9: Hint 1 and Hint 2 eliminate two distinct wrong options even across a mid-question reconnect', () => {
  const lm = new LifelineManager();
  lm.initForGame([{ id: 'kid1', name: 'Maya', emoji: '🦄', tier: 'family_k5', score: 0 }]);

  const q = { options: ['Wrong0', 'Wrong1', 'Right2', 'Wrong3'], correctIndex: 2 };

  for (let round = 0; round < 15; round += 1) {
    lm.resetQuestion();
    lm.wallets.get('kid1').hints = 3;

    const h1 = lm.useHint({ playerId: 'kid1', questionData: q });
    assert.equal(h1.ok, true);
    assert.notEqual(h1.eliminatedOptionIndex, q.correctIndex);

    // Rebind player mid-question between Hint 1 and Hint 2
    lm.rebindPlayerId('kid1', 'kid1-re');
    const h2 = lm.useHint({ playerId: 'kid1-re', questionData: q });
    assert.equal(h2.ok, true);
    assert.notEqual(h2.eliminatedOptionIndex, q.correctIndex);
    assert.notEqual(h2.eliminatedOptionIndex, h1.eliminatedOptionIndex, 'Hint 2 must eliminate a different wrong option than Hint 1');

    // Rebind back for next loop iteration
    lm.rebindPlayerId('kid1-re', 'kid1');
  }
});
