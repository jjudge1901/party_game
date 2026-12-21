'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const GameManager = require('../server/gameManager');
const scoring = require('../server/scoring');
const { GAME_STATES, EVENTS } = require('../public/shared/socket-helpers');

function makeMockIo() {
  const emitted = [];
  return {
    emitted,
    emit(event, payload) { emitted.push({ event, payload }); },
    to() { return { emit() {} }; },
    sockets: { sockets: new Map() },
  };
}

test('C13: submitGrabBagPick rejects non-integer, negative, and out-of-bounds optionIndex values without broadcasting', () => {
  const io = makeMockIo();
  const gm = new GameManager(io);
  gm.players.set('p1', { id: 'p1', name: 'Alice', emoji: '🦊', score: 0, connected: true, stats: scoring.createPlayerStats() });
  gm.state = GAME_STATES.QUESTION_ACTIVE;
  gm.currentRound = 0;
  gm.currentQuestionIndex = 0;
  gm.questions = {
    rounds: [{
      roundType: 'grabBag',
      category: 'geography',
      questions: [{
        question: 'Pick capitals',
        allOptions: ['Paris', 'Rome', 'Mars', 'Venus'],
        correctIndices: [0, 1],
      }],
    }],
  };
  gm.grabBagState = {
    turnOrder: ['p1'],
    currentTurn: 0,
    pickedIndices: new Set(),
    eliminatedPlayers: new Set(),
  };

  for (const bad of ['"]', '-1', -1, 4, 1.5, null, undefined, {}]) {
    gm.submitGrabBagPick('p1', bad);
  }

  const pickEmits = io.emitted.filter((e) => e.event === EVENTS.GAME_GRAB_BAG_PICK);
  assert.equal(pickEmits.length, 0, 'Invalid optionIndex values must never emit GAME_GRAB_BAG_PICK');
  assert.equal(gm.grabBagState.pickedIndices.size, 0);
  assert.equal(gm.grabBagState.eliminatedPlayers.size, 0);
});

test('C13: host.js and player.js guard data.optionIndex with Number.isInteger before querySelector', () => {
  const hostSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'host', 'host.js'), 'utf8');
  const playerSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'player', 'player.js'), 'utf8');
  assert.match(hostSrc, /Number\.isInteger\(data\.optionIndex\)[\s\S]{0,120}\.grab-bag-tile\[data-index="/);
  assert.match(playerSrc, /Number\.isInteger\(data\.optionIndex\)[\s\S]{0,120}\.grab-bag-btn\[data-index="/);
});
