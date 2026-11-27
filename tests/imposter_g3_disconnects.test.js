'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const GameManager = require('../server/gameManager');
const ImposterManager = require('../server/imposterManager');
const { IMPOSTER_EVENTS, IMPOSTER_STATES } = require('../public/shared/socket-helpers');

function makeSocket(id) {
  return { id, emitted: [], emit(event, data) { this.emitted.push({ event, data }); } };
}

function makeHarness(names = ['Alice', 'Bob', 'Cara', 'Dan']) {
  const broadcasts = [];
  const io = { emit(event, data) { broadcasts.push({ event, data }); } };
  const gm = new GameManager(io);
  gm.hostSocket = makeSocket('host');
  const sockets = new Map();
  for (const name of names) {
    const s = makeSocket('p-' + name);
    gm.addPlayer(s, name, '🎮');
    sockets.set(s.id, s);
  }
  const im = new ImposterManager(io, gm);
  return { io, broadcasts, gm, im, sockets };
}

test('Imposter G3: disconnecting an already-finished speaker does not skip the next speaker', async (t) => {
  const { broadcasts, gm, im } = makeHarness(['Alice', 'Bob', 'Cara', 'Dan']);
  t.after(() => im.returnToLobby());

  await im.startGame({ wordsPerGame: 1, clueRoundsPerWord: 1, imposterMode: 'fixed', imposterCount: 1, imposterNeverGoesFirst: true, useAI: false });
  im.startClues(false);
  const [firstId, secondId, thirdId] = im.turnOrder.slice();

  // Move to second speaker (index 1)
  im.nextSpeaker();
  assert.equal(im.turnOrder[im.currentSpeakerIndex], secondId);

  // First speaker (index 0) disconnects while index 1 is speaking
  gm.removePlayer(firstId);
  im.handlePlayerDisconnect(firstId);

  // Current speaker must still be secondId (not skipped to thirdId!)
  assert.equal(im.turnOrder[im.currentSpeakerIndex], secondId, 'Current speaker must remain secondId');
  broadcasts.length = 0;
  im.nextSpeaker();
  const nextTurn = broadcasts.find((b) => b.event === IMPOSTER_EVENTS.CLUE_TURN);
  assert.equal(nextTurn.data.speaker.id, thirdId, 'Next speaker after secondId must be thirdId');
});

test('Imposter G3: sole Imposter disconnecting in Fixed mode ends round as crewWin instead of Chaos 0-Imposters', async (t) => {
  const { broadcasts, gm, im } = makeHarness(['Alice', 'Bob', 'Cara', 'Dan']);
  t.after(() => im.returnToLobby());

  await im.startGame({ wordsPerGame: 1, clueRoundsPerWord: 1, imposterMode: 'fixed', imposterCount: 1, imposterNeverGoesFirst: true, useAI: false });
  const soleImposterId = Array.from(im.imposterIds)[0];
  im.startClues(false);

  broadcasts.length = 0;
  gm.removePlayer(soleImposterId);
  im.handlePlayerDisconnect(soleImposterId);

  assert.equal(im.state, IMPOSTER_STATES.ROUND_RESULTS, 'Round should end immediately when sole Imposter leaves');
  const res = broadcasts.find((b) => b.event === IMPOSTER_EVENTS.ROUND_RESULTS);
  assert.ok(res, 'ROUND_RESULTS must emit');
  assert.equal(res.data.outcome, 'crewWin', 'Outcome must be crewWin, not chaosNoImposters');
});

test('Imposter G3: disconnecting a voted-for candidate clears orphaned votes targeting them', async (t) => {
  const { gm, im, sockets } = makeHarness(['Alice', 'Bob', 'Cara', 'Dan']);
  t.after(() => im.returnToLobby());

  await im.startGame({ wordsPerGame: 1, clueRoundsPerWord: 1, imposterMode: 'fixed', imposterCount: 1, imposterNeverGoesFirst: true, useAI: false });
  const impId = Array.from(im.imposterIds)[0];
  const crewIds = Array.from(sockets.keys()).filter((id) => id !== impId);
  const leaverId = crewIds[0];
  const voterId = crewIds[1];

  im.startVoting();
  im.handlePlayerVote(voterId, leaverId);
  assert.equal(im.votes.get(voterId), leaverId);

  gm.removePlayer(leaverId);
  im.handlePlayerDisconnect(leaverId);

  assert.equal(im.votes.has(voterId), false, 'Vote targeting disconnected player must be cleared so voter can re-vote');
});
