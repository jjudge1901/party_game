'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createRoomManager } = require('../server/engine/roomManager');

function makeMockSocket(id) {
  const emitted = [];
  return {
    id,
    emitted,
    rooms: new Set(),
    join(r) { this.rooms.add(r); },
    leave(r) { this.rooms.delete(r); },
    emit(event, payload) { emitted.push({ event, payload }); },
  };
}

function makeMockNamespace(sockets) {
  return { sockets: new Map(sockets.map((s) => [s.id, s])) };
}

test('X12: mid-game KICK_SEAT revokes seat reconnectToken so kicked player cannot rejoin', () => {
  const hostSock = makeMockSocket('host-x12');
  const p1 = makeMockSocket('p1-x12');
  const p2 = makeMockSocket('p2-x12');
  const p2Retry = makeMockSocket('p2-x12-retry');
  const ns = makeMockNamespace([hostSock, p1, p2, p2Retry]);
  const rm = createRoomManager({ namespace: ns });

  const { room } = rm.createRoom({ hostSocket: hostSock, hostUser: { id: 1, username: 'Host' } });
  const j1 = rm.joinRoom({ socket: p1, roomCode: room.code, name: 'Alice', tier: 'adult_standard' });
  const j2 = rm.joinRoom({ socket: p2, roomCode: room.code, name: 'Bob', tier: 'adult_standard' });
  const savedToken = j2.seat.reconnectToken;
  assert.equal(j1.ok && j2.ok, true);
  assert.equal(rm.startGame({ socketId: hostSock.id, roomCode: room.code }).ok, true);

  const kicked = rm.applyHostAction({
    socketId: hostSock.id,
    roomCode: room.code,
    action: { type: 'KICK_SEAT', seatId: j2.seat.seatId },
  });
  assert.equal(kicked.ok, true);

  const rejoined = rm.rejoinRoom({
    socket: p2Retry,
    roomCode: room.code,
    seatId: j2.seat.seatId,
    reconnectToken: savedToken,
  });
  assert.equal(rejoined.ok, false, 'Kicked player must not be allowed to rejoin via old reconnectToken');

  rm.deleteRoom(room.code);
});
