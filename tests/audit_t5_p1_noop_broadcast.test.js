'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createRoomManager } = require('../server/engine/roomManager');

function makeMockNamespace() {
  const sockets = new Map();
  let totalEmits = 0;
  function createSocket(id) {
    const sock = {
      id,
      events: [],
      rooms: new Set(),
      join(r) { this.rooms.add(r); },
      leave(r) { this.rooms.delete(r); },
      emit(event, payload) {
        totalEmits += 1;
        this.events.push({ event, payload });
      },
    };
    sockets.set(id, sock);
    return sock;
  }
  return { sockets, createSocket, getTotalEmits: () => totalEmits };
}

test('P1: reducer no-op action skips emitChannels broadcast', () => {
  const ns = makeMockNamespace();
  const rm = createRoomManager({ namespace: ns });
  const host = ns.createSocket('h1');
  const p1 = ns.createSocket('p1');
  const p2 = ns.createSocket('p2');

  const created = rm.createRoom({ hostSocket: host, hostUser: { id: 1, username: 'Host' }, gameId: 'jeopardy' });
  const code = created.room.code;
  rm.joinRoom({ socket: p1, roomCode: code, name: 'Alice', emoji: '🦊', tier: 'adult_standard' });
  rm.joinRoom({ socket: p2, roomCode: code, name: 'Bob', emoji: '🚀', tier: 'adult_standard' });
  rm.startGame({ socketId: host.id, roomCode: code });

  const emitsBefore = ns.getTotalEmits();
  // BUZZ during BOARD_SELECT is a pure reducer no-op
  const res = rm.applyPlayerAction({ socketId: p1.id, roomCode: code, action: { type: 'BUZZ' } });
  assert.equal(res.ok, true);
  assert.equal(ns.getTotalEmits(), emitsBefore, 'No-op reducer action must not broadcast channels');
});
