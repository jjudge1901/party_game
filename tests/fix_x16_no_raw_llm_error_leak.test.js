'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const GameManager = require('../server/gameManager');
const geminiClient = require('../server/geminiClient');
const scoring = require('../server/scoring');

test('X16: GameManager.startGame does not broadcast raw upstream LLM HTTP error bodies to clients', async () => {
  const errors = [];
  const io = {
    emit(ev, payload) { if (ev === 'game:error') errors.push(payload); },
    to() { return { emit() {} }; },
    sockets: { sockets: new Map() },
  };
  const gm = new GameManager(io);
  gm.hostSocket = { emit() {} };
  gm.players.set('p1', { id: 'p1', name: 'A', emoji: '🦊', score: 0, connected: true, socket: { emit() {} }, stats: scoring.createPlayerStats() });
  gm.players.set('p2', { id: 'p2', name: 'B', emoji: '🚀', score: 0, connected: true, socket: { emit() {} }, stats: scoring.createPlayerStats() });

  const origGen = geminiClient.generateQuestions;
  geminiClient.generateQuestions = async () => {
    throw new Error('[429] org-secret-123 quota exceeded on billing account');
  };
  try {
    await gm.startGame({ totalRounds: 3, allowOfflineFallback: false });
  } finally {
    geminiClient.generateQuestions = origGen;
  }

  assert.ok(errors.length > 0, 'Should emit a generic GAME_ERROR');
  const emittedMsg = String(errors[0] && errors[0].message ? errors[0].message : '');
  assert.equal(emittedMsg.includes('org-secret-123'), false, 'GAME_ERROR must never leak raw upstream LLM HTTP error text');
});
