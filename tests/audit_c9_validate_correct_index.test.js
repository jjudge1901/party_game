const test = require('node:test');
const assert = require('node:assert/strict');

const { validateQuestions } = require('../server/questionGenerator');

test('C9: validateQuestions clamps NaN and non-integer float correctIndex to valid integer 0..3', () => {
  const std = validateQuestions([
    { question: 'Q1?', options: ['A', 'B', 'C', 'D'], correctIndex: NaN },
    { question: 'Q2?', options: ['A', 'B', 'C', 'D'], correctIndex: 1.5 },
  ], 'standard');
  assert.equal(Number.isInteger(std[0].correctIndex) && std[0].correctIndex >= 0 && std[0].correctIndex <= 3, true);
  assert.equal(Number.isInteger(std[1].correctIndex) && std[1].correctIndex >= 0 && std[1].correctIndex <= 3, true);

  const blitz = validateQuestions([
    { question: 'B1?', options: ['A', 'B', 'C', 'D'], correctIndex: NaN },
  ], 'blitz');
  assert.equal(blitz[0].correctIndex, 0);

  const sw = validateQuestions([
    { question: 'S1?', options: ['A', 'B', 'C', 'D'], correctIndex: 2.7, category: 'geo' },
  ], 'switchagories');
  assert.equal(sw[0].correctIndex, 0);
});
