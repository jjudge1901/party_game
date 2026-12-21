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

test('C2: startGame rejects double-start with GAME_IN_PROGRESS without overwriting active game', () => {
  const ns = makeMockNamespace();
  const rm = createRoomManager({ namespace: ns });
  const host = ns.createSocket('h1');
  const p1 = ns.createSocket('p1');
  const p2 = ns.createSocket('p2');

  const created = rm.createRoom({ hostSocket: host, hostUser: { id: 1, username: 'Host' } });
  const code = created.room.code;
  rm.joinRoom({ socket: p1, roomCode: code, name: 'Alice', emoji: '🦊', tier: 'adult_standard' });
  rm.joinRoom({ socket: p2, roomCode: code, name: 'Bob', emoji: '🚀', tier: 'adult_standard' });

  const first = rm.startGame({ socketId: host.id, roomCode: code });
  assert.equal(first.ok, true);
  const originalState = first.room.gameState;

  const second = rm.startGame({ socketId: host.id, roomCode: code });
  assert.equal(second.ok, false);
  assert.equal(second.code, 'GAME_IN_PROGRESS');
  assert.strictEqual(first.room.gameState, originalState);
});
