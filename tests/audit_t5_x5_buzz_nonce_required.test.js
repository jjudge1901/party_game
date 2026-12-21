'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const jeopardy = require('../public/shared/games/jeopardy');

const PACK = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'jeopardyPack.json'), 'utf8'));

test('X5: BUZZ in BUZZ_OPEN rejects omitted or mismatched buzzNonce', () => {
  const seats = [
    { seatId: 's1', name: 'Maya', emoji: '🦊', tier: 'adult_standard' },
    { seatId: 's2', name: 'Leo', emoji: '🚀', tier: 'adult_standard' },
  ];
  let state = jeopardy.createInitialState({ seats, board: PACK.boards[0], readWindowMs: 0, now: 1000 });
  state = jeopardy.applyAction(state, { type: 'SELECT_CLUE', seatId: 's1', categoryIndex: 0, clueIndex: 0 }, 1100);
  assert.equal(state.phase, jeopardy.PHASES.BUZZ_OPEN);
  assert.ok(state.buzzNonce);

  // Omitted nonce must be rejected
  const omitted = jeopardy.applyAction(state, { type: 'BUZZ', seatId: 's1' }, 1200);
  assert.equal(omitted.phase, jeopardy.PHASES.BUZZ_OPEN, 'BUZZ without nonce must not win buzzer');

  // Matching nonce succeeds
  const valid = jeopardy.applyAction(state, { type: 'BUZZ', seatId: 's1', nonce: state.buzzNonce }, 1250);
  assert.equal(valid.phase, jeopardy.PHASES.ANSWER_PENDING);
  assert.equal(valid.buzzedSeatId, 's1');
});
