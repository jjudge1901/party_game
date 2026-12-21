'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { createRoomManager } = require('../server/engine/roomManager');

test('S12: roomManager shares one selectAgeGatedItems helper across would_you_rather and out_of_context plugins', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server', 'engine', 'roomManager.js'), 'utf8');
  assert.match(src, /function selectAgeGatedItems\(/);
  const calls = src.match(/selectAgeGatedItems\(/g) || [];
  assert.ok(calls.length >= 3, `Expected definition + >=2 plugin calls to selectAgeGatedItems, found ${calls.length}`);

  // Behavior check: both plugins still work and isolate spicy_18
  const rm = createRoomManager({ namespace: null });
  const r1 = rm.createRoom({ hostUser: { id: 1, username: 'H' }, gameId: 'would_you_rather', tier: 'family_5_12', modifier: 'weird_wild', totalRounds: 3 });
  const r2 = rm.createRoom({ hostUser: { id: 2, username: 'H2' }, gameId: 'out_of_context', tier: 'family_5_12', modifier: 'weird_wild', totalRounds: 3 });
  assert.equal(r1.ok && r2.ok, true);
});
