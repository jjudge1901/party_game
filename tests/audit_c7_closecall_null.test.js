const test = require('node:test');
const assert = require('node:assert/strict');

const closeCallRound = require('../server/roundTypes/closeCallRound');

test('C7: closeCallRound.scoreAnswer(null) returns correct: false, points: 0, rankPicked: null on timeout', () => {
  const q = {
    question: 'Largest ocean?',
    rankedAnswers: ['Pacific', 'Atlantic', 'Indian', 'Southern', 'Arctic'],
  };
  const shuffleMap = [2, 0, 4, 1, 3];

  const timedOut = closeCallRound.scoreAnswer(null, q, 0, null, shuffleMap);
  assert.equal(timedOut.correct, false, 'Timeout answer (null) must NOT be marked correct');
  assert.equal(timedOut.points, 0, 'Timeout answer must score 0 points');
  assert.equal(timedOut.rankPicked, null, 'Timeout answer must have rankPicked: null');

  // Valid selection still works as expected
  const valid = closeCallRound.scoreAnswer(1, q, 0, null, shuffleMap);
  assert.equal(valid.correct, true);
  assert.equal(valid.rankPicked, 0);
  assert.equal(valid.points, 200);
});
