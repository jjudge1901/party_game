'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createRoomManager } = require('../server/engine/roomManager');

function makeSock(id) {
  return {
    id,
    rooms: new Set(),
    join(r) { this.rooms.add(r); },
    leave(r) { this.rooms.delete(r); },
    emit() {},
  };
}

test('C19: joinRoom detaches socket from its previous room before rebinding socketToRoom', () => {
  const ns = { sockets: new Map(), to() { return { emit() {} }; } };
  const rm = createRoomManager({ namespace: ns });

  const h1 = makeSock('h1'); ns.sockets.set(h1.id, h1);
  const h2 = makeSock('h2'); ns.sockets.set(h2.id, h2);
  const p = makeSock('p1'); ns.sockets.set(p.id, p);

  const r1 = rm.createRoom({ hostSocket: h1, hostUser: { id: 1, username: 'H1' } });
  const r2 = rm.createRoom({ hostSocket: h2, hostUser: { id: 2, username: 'H2' } });

  const j1 = rm.joinRoom({ socket: p, roomCode: r1.room.code, name: 'Alice', tier: 'adult_standard' });
  assert.equal(j1.ok, true);
  assert.equal(r1.room.seats.size, 1);

  // Same socket joins room 2 without disconnecting first
  const j2 = rm.joinRoom({ socket: p, roomCode: r2.room.code, name: 'Alice', tier: 'adult_standard' });
  assert.equal(j2.ok, true);
  assert.equal(r1.room.seats.size, 0, 'Previous lobby seat in room 1 must be detached when socket joins room 2');
  assert.equal(p.rooms.has(`arcade:${r1.room.code}`), false, 'Socket must leave previous Socket.IO room');
});
