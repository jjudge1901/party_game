'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const GameManager = require('../server/gameManager');
const scoring = require('../server/scoring');

test('C15: GameManager.startGame clamps invalid, negative, non-numeric, and huge/Infinity totalRounds safely', async () => {
  const io = { emit() {}, to() { return { emit() {} }; }, sockets: { sockets: new Map() } };
  const gm = new GameManager(io);
  gm.hostSocket = { emit() {} };
  gm.players.set('p1', { id: 'p1', name: 'A', emoji: '🦊', score: 0, connected: true, socket: { emit() {} }, stats: scoring.createPlayerStats() });
  gm.players.set('p2', { id: 'p2', name: 'B', emoji: '🚀', score: 0, connected: true, socket: { emit() {} }, stats: scoring.createPlayerStats() });

  for (const [bad, expected] of [[-5, 1], ['abc', 7], [Infinity, 7], [1e9, 12]]) {
    gm.returnToLobby();
    await gm.startGame({ totalRounds: bad, testMode: true });
    assert.equal(gm.totalRounds, expected, `Expected totalRounds=${bad} to clamp to ${expected}, got ${gm.totalRounds}`);
    gm._clearTimer();
  }
});
