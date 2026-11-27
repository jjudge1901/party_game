'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const GameManager = require('../server/gameManager');
const ImposterManager = require('../server/imposterManager');
const { IMPOSTER_EVENTS, IMPOSTER_STATES } = require('../public/shared/socket-helpers');

function makeSocket(id) {
  return { id, emitted: [], emit(event, data) { this.emitted.push({ event, data }); } };
}

function makeHarness() {
  const broadcasts = [];
  const io = { emit(event, data) { broadcasts.push({ event, data }); } };
  const gm = new GameManager(io);
  gm.hostSocket = makeSocket('host');
  for (const name of ['Alice', 'Bob', 'Cara', 'Dan']) {
    gm.addPlayer(makeSocket('p-' + name), name, '🎮');
  }
  const im = new ImposterManager(io, gm);
  return { io, broadcasts, gm, im };
}

test('Imposter G2: host transition methods called while IDLE do not throw or leave IDLE', () => {
  const { im } = makeHarness();
  assert.doesNotThrow(() => im.startDiscussion());
  assert.equal(im.state, IMPOSTER_STATES.IDLE);

  assert.doesNotThrow(() => im.startVoting());
  assert.equal(im.state, IMPOSTER_STATES.IDLE);

  assert.doesNotThrow(() => im.startClues(true));
  assert.equal(im.state, IMPOSTER_STATES.IDLE);
});

test('Imposter G2: extra clue round from DISCUSSION keeps clueCycle <= clueRoundsPerWord', async (t) => {
  const { broadcasts, im } = makeHarness();
  t.after(() => im.returnToLobby());

  await im.startGame({ wordsPerGame: 1, clueRoundsPerWord: 2, imposterMode: 'fixed', imposterCount: 1, useAI: false });
  im.startClues(false);
  for (let i = 0; i < 4; i++) im.nextSpeaker(); // -> INTERMISSION
  im.endIntermission(); // -> CLUES cycle 2
  for (let i = 0; i < 4; i++) im.nextSpeaker(); // -> DISCUSSION
  assert.equal(im.state, IMPOSTER_STATES.DISCUSSION);

  broadcasts.length = 0;
  im.startClues(true); // +1 extra clue round from DISCUSSION
  const turn = broadcasts.find((b) => b.event === IMPOSTER_EVENTS.CLUE_TURN);
  assert.ok(turn, 'CLUE_TURN should emit for extra clue round');
  assert.equal(turn.data.clueCycle, 3);
  assert.ok(
    turn.data.clueCycle <= turn.data.clueRoundsPerWord,
    `clueCycle (${turn.data.clueCycle}) must not exceed clueRoundsPerWord (${turn.data.clueRoundsPerWord})`
  );
});
