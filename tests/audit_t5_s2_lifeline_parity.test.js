'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const jeopardy = require('../public/shared/games/jeopardy');

const PACK = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'jeopardyPack.json'), 'utf8'));

test('S2: Buzzer Blitz replenishes last-place seat with 0 Phone-a-Friend tokens immediately (matching lifelines.js)', () => {
  const seats = [
    { seatId: 's1', name: 'Maya', emoji: '🦊', tier: 'adult_standard' },
    { seatId: 's2', name: 'Leo', emoji: '🚀', tier: 'adult_standard' },
  ];
  let state = jeopardy.createInitialState({ seats, board: PACK.boards[0], readWindowMs: 0, now: 1000 });
  // Drain s2's phoneAFriend to 0
  state.lifelines.s2.phoneAFriend = 0;

  // Clue 1 (odd clue): s1 answers right (+100), leaving s2 in last place with 0 phoneAFriend
  state = jeopardy.applyAction(state, { type: 'SELECT_CLUE', seatId: 's1', categoryIndex: 0, clueIndex: 0 }, 1100);
  state = jeopardy.applyAction(state, { type: 'BUZZ', seatId: 's1', nonce: state.buzzNonce }, 1200);
  state = jeopardy.applyAction(state, { type: 'SUBMIT_ANSWER', seatId: 's1', text: 'Giant Panda' }, 1250);
  state = jeopardy.applyAction(state, { type: 'JUDGE_ANSWER', correct: true }, 1300);

  assert.equal(state.cluesPlayed, 1);
  assert.equal(state.lifelines.s2.phoneAFriend, 1, 'Last-place seat at 0 Phone-a-Friend tokens must get emergency refill on clue 1');
});
