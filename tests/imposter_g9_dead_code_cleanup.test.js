'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { IMPOSTER_EVENTS } = require('../public/shared/socket-helpers');

test('Imposter G9: dead getLobbyPlayersPayload and unused HOST_START_DISCUSSION are removed and rejected joins do not get LOBBY_GAME_SELECTED', () => {
  const indexSrc = fs.readFileSync(path.join(__dirname, '..', 'server', 'index.js'), 'utf8');
  assert.equal(indexSrc.includes('getLobbyPlayersPayload'), false, 'Dead getLobbyPlayersPayload() should be removed');
  assert.equal(IMPOSTER_EVENTS.HOST_START_DISCUSSION, undefined, 'Unused IMPOSTER_EVENTS.HOST_START_DISCUSSION should be removed');
  assert.equal(indexSrc.includes('HOST_START_DISCUSSION'), false, 'Unused HOST_START_DISCUSSION listener should be removed');
  assert.ok(
    indexSrc.includes('if (gameManager.players.has(socket.id))'),
    'LOBBY_GAME_SELECTED should only emit when addPlayer succeeded'
  );
});
