const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const qg = require('../server/questionGenerator');

test('G20: validateQuestions rejects empty question array and empty filtered Grab Bag correctIndices', () => {
  assert.equal(typeof qg.validateQuestions, 'function', 'validateQuestions must be exported');

  assert.throws(
    () => qg.validateQuestions([], 'standard'),
    /No questions|empty/i,
    'Empty question array must be rejected'
  );

  assert.throws(
    () => qg.validateQuestions([
      { question: 'Pick all', allOptions: Array(16).fill('opt'), correctIndices: [99, -1] },
    ], 'grabBag'),
    /correctIndices/i,
    'Grab Bag question with zero valid correctIndices must be rejected'
  );

  // Deduplicates valid indices
  const valid = qg.validateQuestions([
    { question: 'Pick all', allOptions: Array(16).fill('opt'), correctIndices: [0, 0, 3, 20] },
  ], 'grabBag');
  assert.deepEqual(valid[0].correctIndices, [0, 3]);
});

test('G20: server/index.js unhandledRejection handler guards non-Error rejection values', () => {
  const indexSrc = fs.readFileSync(path.join(__dirname, '..', 'server', 'index.js'), 'utf8');
  const match = indexSrc.match(/process\.on\('unhandledRejection',\s*\(err\)\s*=>\s*\{[\s\S]*?\}\);/);
  assert.ok(match, 'unhandledRejection handler must exist');
  assert.ok(!match[0].includes('err.message);'), 'Must not access err.message without null/Error guard');
});
