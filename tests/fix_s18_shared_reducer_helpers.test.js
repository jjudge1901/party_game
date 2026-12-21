'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const arcadeConfig = require('../public/shared/arcade-config');

test('S18: arcade-config exports shared buildLeaderboard and computePhaseDeadline helpers', () => {
  assert.equal(typeof arcadeConfig.buildLeaderboard, 'function');
  assert.equal(typeof arcadeConfig.computePhaseDeadline, 'function');

  const board = arcadeConfig.buildLeaderboard(
    [{ seatId: 's1', name: 'Bob', emoji: '🚀' }, { seatId: 's2', name: 'Alice', emoji: '🦊' }],
    { s1: 100, s2: 100 }
  );
  assert.deepEqual(board.map((r) => r.seatId), ['s2', 's1'], 'Ties should sort alphabetically by name');
  assert.equal(arcadeConfig.computePhaseDeadline('car_mode', 30000, 1000), null);
  assert.equal(arcadeConfig.computePhaseDeadline('pass_around', 30000, 1000), null);
  assert.equal(arcadeConfig.computePhaseDeadline('living_room', 30000, 1000), 31000);
});
