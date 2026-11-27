'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const GameManager = require('../server/gameManager');
const geminiClient = require('../server/geminiClient');
const { getTestQuestions } = require('../server/testQuestions');
const { GAME_STATES } = require('../public/shared/socket-helpers');

function createMockSocket(id) {
  return { id, emitted: [], emit(event, data) { this.emitted.push({ event, data }); } };
}

test('G14: startGame ignores concurrent calls while LOADING or mid-game', async (t) => {
  const origGenerate = geminiClient.generateQuestions;
  let calls = 0;
  const resolvers = [];
  geminiClient.generateQuestions = async (_category, roundType) => {
    calls++;
    await new Promise(resolve => { resolvers.push(resolve); });
    return getTestQuestions(roundType, 1);
  };
  t.after(() => {
    resolvers.forEach(r => r());
    geminiClient.generateQuestions = origGenerate;
  });

  const gm = new GameManager({ emit() {} });
  t.after(() => { gm._clearTimer(); gm._clearStealWindow(); });

  gm.addPlayer(createMockSocket('p1'), 'Alice', '🎮');
  gm.addPlayer(createMockSocket('p2'), 'Bob', '🦊');

  const p1 = gm.startGame({ totalRounds: 1, difficulty: 'standard', testMode: false });
  assert.equal(gm.state, GAME_STATES.LOADING);

  // Second concurrent startGame while LOADING must be ignored
  const p2 = gm.startGame({ totalRounds: 1, difficulty: 'standard', testMode: false });
  assert.equal(calls, 1, 'second concurrent startGame must not launch a second Gemini call');

  resolvers.forEach(r => r());
  await Promise.all([p1, p2]);
  assert.equal(gm.state, GAME_STATES.ROUND_INTRO);

  // Calling startGame mid-game (ROUND_INTRO) must also be ignored
  const p3 = gm.startGame({ totalRounds: 1, difficulty: 'standard', testMode: false });
  assert.equal(calls, 1, 'startGame during active game must be ignored');
  resolvers.forEach(r => r());
  await p3;
});
