'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createRoomManager } = require('../server/engine/roomManager');

function makeMockNamespace() {
  const sockets = new Map();
  function createSocket(id) {
    const sock = {
      id,
      events: [],
      rooms: new Set(),
      join(r) { this.rooms.add(r); },
      leave(r) { this.rooms.delete(r); },
      emit(event, payload) { this.events.push({ event, payload }); },
    };
    sockets.set(id, sock);
    return sock;
  }
  return { sockets, createSocket };
}

test('X2: KICK_SEAT mid-game revokes reconnectToken so kicked player cannot rejoin', () => {
  const ns = makeMockNamespace();
  const rm = createRoomManager({ namespace: ns });
  const host = ns.createSocket('h1');
  const p1 = ns.createSocket('p1');
  const p2 = ns.createSocket('p2');
  const p1Reconnect = ns.createSocket('p1-new');

  const created = rm.createRoom({ hostSocket: host, hostUser: { id: 1, username: 'Host' } });
  const code = created.room.code;
  const j1 = rm.joinRoom({ socket: p1, roomCode: code, name: 'Alice', emoji: '🦊', tier: 'adult_standard' });
  const savedToken = j1.seat.reconnectToken;
  rm.joinRoom({ socket: p2, roomCode: code, name: 'Bob', emoji: '🚀', tier: 'adult_standard' });
  rm.startGame({ socketId: host.id, roomCode: code });

  const kick = rm.applyHostAction({
    socketId: host.id,
    roomCode: code,
    action: { type: 'KICK_SEAT', seatId: j1.seat.seatId },
  });
  assert.equal(kick.ok, true);

  const rejoin = rm.rejoinRoom({
    socket: p1Reconnect,
    roomCode: code,
    seatId: j1.seat.seatId,
    reconnectToken: savedToken,
  });
  assert.equal(rejoin.ok, false, 'Kicked player must not be allowed to rejoin with old reconnectToken');
});
