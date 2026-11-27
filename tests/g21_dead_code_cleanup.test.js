const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const scoring = require('../server/scoring');
const { EVENTS } = require('../public/shared/socket-helpers');

test('G21: dead exports, event constants, and unused host handlers are removed', () => {
  assert.equal(scoring.getWedgeColors, undefined, 'getWedgeColors dead export should be removed');
  assert.equal(EVENTS.PLAYER_JOINED, undefined, 'unused EVENTS.PLAYER_JOINED should be removed');
  assert.equal(EVENTS.GAME_ENDGAME_QUESTION, undefined, 'unused EVENTS.GAME_ENDGAME_QUESTION should be removed');

  const hostSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'host', 'host.js'), 'utf8');
  assert.ok(!hostSrc.includes('getCategoryBadgeHTML'), 'dead getCategoryBadgeHTML should be removed from host.js');
  assert.ok(!hostSrc.includes('EVENTS.PLAYER_JOINED'), 'dead PLAYER_JOINED listener should be removed from host.js');
  assert.ok(!hostSrc.includes('EVENTS.GAME_ENDGAME_QUESTION'), 'dead GAME_ENDGAME_QUESTION listener should be removed from host.js');
});
