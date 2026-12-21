'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const arcadeConfig = require('../public/shared/arcade-config');

test('S6: arcade-config exports shared buildLeaderboard used by all isomorphic reducers', () => {
  assert.equal(typeof arcadeConfig.buildLeaderboard, 'function', 'arcadeConfig.buildLeaderboard must be exported');
  const board = arcadeConfig.buildLeaderboard(
    [
      { seatId: 's1', name: 'Zoe', emoji: '🦊' },
      { seatId: 's2', name: 'Ava', emoji: '🚀' },
      { seatId: 's3', name: 'Leo', emoji: '🦉' },
    ],
    { s1: 100, s2: 100, s3: 250 }
  );
  assert.deepEqual(board.map((r) => r.seatId), ['s3', 's2', 's1']);
  assert.equal(board[0].score, 250);
});
