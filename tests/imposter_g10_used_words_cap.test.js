'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const GameManager = require('../server/gameManager');
const ImposterManager = require('../server/imposterManager');

function makeSocket(id) {
  return { id, emitted: [], emit(event, data) { this.emitted.push({ event, data }); } };
}

test('Imposter G10: usedWords Set is bounded and does not grow past cap across many rounds', () => {
  const io = { emit() {} };
  const gm = new GameManager(io);
  gm.hostSocket = makeSocket('host');
  for (const name of ['Alice', 'Bob', 'Cara']) {
    gm.addPlayer(makeSocket('p-' + name), name, '🎮');
  }
  const im = new ImposterManager(io, gm);

  for (let i = 0; i < 650; i++) {
    im._recordUsedWord('word-' + i);
  }
  assert.ok(im.usedWords.size <= 500, `usedWords should be capped at <=500 (got ${im.usedWords.size})`);
  assert.ok(im.usedWords.has('word-649'), 'Most recent words should remain in usedWords');
});
