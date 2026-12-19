'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createRoomManager } = require('../server/engine/roomManager');

function createFakeNamespace() {
  const sockets = new Map();
  const roomMembers = new Map();
  function makeSocket(id) {
    const sock = {
      id,
      emitted: [],
      rooms: new Set(),
      join(room) {
        this.rooms.add(room);
        if (!roomMembers.has(room)) roomMembers.set(room, new Set());
        roomMembers.get(room).add(this);
      },
      leave(room) {
        this.rooms.delete(room);
        if (roomMembers.has(room)) roomMembers.get(room).delete(this);
      },
      emit(event, payload) { this.emitted.push({ event, payload }); },
    };
    sockets.set(id, sock);
    return sock;
  }
  return {
    sockets,
    to(room) {
      return {
        emit(event, payload) {
          const members = roomMembers.get(room);
          if (!members) return;
          for (const s of members) s.emit(event, payload);
        },
      };
    },
    makeSocket,
  };
}

test('Blind L1: applyHostAction whitelists MC actions and blocks Host from submitting VOTE for seats', () => {
  const ns = createFakeNamespace();
  const rm = createRoomManager({ namespace: ns });
  const host = ns.makeSocket('l1-host');
  const p1 = ns.makeSocket('l1-p1');
  const p2 = ns.makeSocket('l1-p2');

  const created = rm.createRoom({ hostSocket: host, topology: 'living_room', totalRounds: 2 });
  const code = created.room.code;
  const j1 = rm.joinRoom({ socket: p1, roomCode: code, name: 'Maya', tier: 'adult_standard' });
  rm.joinRoom({ socket: p2, roomCode: code, name: 'Leo', tier: 'adult_standard' });
  assert.equal(rm.startGame({ socketId: host.id, roomCode: code }).ok, true);

  // Host trying to inject a player VOTE via applyHostAction must be rejected
  const spoofVote = rm.applyHostAction({
    socketId: host.id,
    roomCode: code,
    action: { type: 'VOTE', seatId: j1.seat.seatId, choice: 'A' },
  });
  assert.equal(spoofVote.ok, false);
  assert.equal(spoofVote.code, 'FORBIDDEN');
  assert.deepEqual(rm.getRoom(code).gameState.votes, {});

  // Unknown or malformed actions are also rejected
  assert.equal(rm.applyHostAction({ socketId: host.id, roomCode: code, action: { type: 'UNKNOWN' } }).code, 'FORBIDDEN');
  assert.equal(rm.applyHostAction({ socketId: host.id, roomCode: code, action: null }).code, 'FORBIDDEN');

  // Legitimate MC controls still work
  assert.equal(rm.applyHostAction({ socketId: host.id, roomCode: code, action: { type: 'REVEAL_NOW' } }).ok, true);
  assert.equal(rm.getRoom(code).gameState.phase, 'REVEAL_DEBATE');
  assert.equal(rm.applyHostAction({ socketId: host.id, roomCode: code, action: { type: 'NEXT_ROUND' } }).ok, true);
  assert.equal(rm.getRoom(code).gameState.roundIndex, 1);
  assert.equal(rm.applyHostAction({ socketId: host.id, roomCode: code, action: { type: 'END_GAME' } }).ok, true);
  assert.equal(rm.getRoom(code).gameState.phase, 'GAME_OVER');
});

test('Blind L6: rejoinRoom evicts the stale socket from socketToRoom and the Socket.IO room', () => {
  const ns = createFakeNamespace();
  const rm = createRoomManager({ namespace: ns });
  const host = ns.makeSocket('l6-host');
  const p1Old = ns.makeSocket('l6-p1-old');
  const p1New = ns.makeSocket('l6-p1-new');
  const p2 = ns.makeSocket('l6-p2');

  const created = rm.createRoom({ hostSocket: host, topology: 'living_room', totalRounds: 2 });
  const code = created.room.code;
  const j1 = rm.joinRoom({ socket: p1Old, roomCode: code, name: 'Maya', tier: 'adult_standard' });
  rm.joinRoom({ socket: p2, roomCode: code, name: 'Leo', tier: 'adult_standard' });
  assert.equal(rm.startGame({ socketId: host.id, roomCode: code }).ok, true);
  assert.equal(p1Old.rooms.has(`arcade:${code}`), true);

  // Reconnect on a new socket while old socket is still alive
  const rejoin = rm.rejoinRoom({
    socket: p1New,
    roomCode: code,
    seatId: j1.seat.seatId,
    reconnectToken: j1.seat.reconnectToken,
  });
  assert.equal(rejoin.ok, true);
  assert.equal(p1Old.rooms.has(`arcade:${code}`), false, 'Old socket must be removed from Socket.IO room');
  assert.equal(p1New.rooms.has(`arcade:${code}`), true, 'New socket must join Socket.IO room');

  // Old socket can no longer vote for the seat
  const staleVote = rm.applyPlayerAction({
    socketId: p1Old.id,
    roomCode: code,
    action: { type: 'VOTE', choice: 'A' },
  });
  assert.equal(staleVote.ok, false);
  assert.equal(staleVote.code, 'FORBIDDEN');

  // New socket controls the seat cleanly
  const freshVote = rm.applyPlayerAction({
    socketId: p1New.id,
    roomCode: code,
    action: { type: 'VOTE', choice: 'B' },
  });
  assert.equal(freshVote.ok, true);
  assert.equal(rm.getRoom(code).gameState.votes[j1.seat.seatId], 'B');
});
