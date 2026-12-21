'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const GameManager = require('../server/gameManager');
const { GAME_STATES } = require('../public/shared/socket-helpers');

test('C16: startRound recovers to LOBBY without throwing when roundData is missing and roundStream is null', () => {
  const errors = [];
  const io = {
    emit(ev, payload) { if (ev === 'game:error') errors.push(payload); },
    to() { return { emit() {} }; },
    sockets: { sockets: new Map() },
  };
  const gm = new GameManager(io);
  gm.totalRounds = 3;
  gm.currentRound = 1;
  gm.roundStream = null;
  gm.questions = { rounds: [null, undefined, null] };

  assert.doesNotThrow(() => gm.startRound());
  assert.equal(gm.state, GAME_STATES.LOBBY);
  assert.ok(errors.length > 0, 'Should emit a clear game error when roundData is missing');
});
