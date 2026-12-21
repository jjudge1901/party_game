'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createRoomManager } = require('../server/engine/roomManager');

test('P14: demoOnly channel listeners are skipped for non-demo rooms', () => {
  const rm = createRoomManager({ namespace: null });
  const received = [];
  rm.addChannelListener((snap) => received.push(snap.roomCode), { demoOnly: true });

  const regular = rm.createRoom({ hostUser: { id: 1, username: 'H' }, isDemo: false });
  assert.equal(regular.ok, true);
  assert.equal(received.length, 0, 'demoOnly listener must not fire for non-demo rooms');

  const demo = rm.createRoom({ hostUser: { id: 2, username: 'D' }, isDemo: true });
  assert.equal(demo.ok, true);
  assert.deepEqual(received, [demo.room.code]);
});
