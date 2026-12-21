'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const GameManager = require('../server/gameManager');
const scoring = require('../server/scoring');
const { GAME_STATES } = require('../public/shared/socket-helpers');

test('X13: submitStealAnswer rejects non-integer, negative, and out-of-range answers without revealing', async () => {
  const io = { emit() {}, to() { return { emit() {} }; }, sockets: { sockets: new Map() } };
  const gm = new GameManager(io);
  gm.hostSocket = { emit() {} };
  gm.players.set('p2', { id: 'p2', name: 'Bob', emoji: '🚀', score: 0, connected: true, socket: { emit() {} }, stats: scoring.createPlayerStats() });
  gm.state = GAME_STATES.STEAL_ACTIVE;
  gm.stealBuzzWinnerId = 'p2';
  gm.currentRound = 0;
  gm.currentQuestionIndex = 0;
  gm.questions = {
    rounds: [{
      roundType: 'steal',
      category: 'science',
      questions: [{ question: 'H2O?', options: ['Water', 'Gold', 'Iron', 'Neon'], correctIndex: 0 }],
    }],
  };

  for (const bad of ['0', -1, 4, 1.5, null, undefined, { evil: true }]) {
    await gm.submitStealAnswer('p2', bad);
  }
  assert.equal(gm.state, GAME_STATES.STEAL_ACTIVE, 'Invalid steal answers must not trigger revealAnswer');
  assert.equal(gm.answers.has('p2'), false);
});
