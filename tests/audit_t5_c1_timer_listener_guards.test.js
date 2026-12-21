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

test('C1: throwing channelListener does not abort emitChannels or crash subsequent listeners', () => {
  const ns = makeMockNamespace();
  let secondCalled = false;
  const rm = createRoomManager({
    namespace: ns,
    onChannelEmit: () => { throw new Error('Simulated observer boom'); },
  });
  rm.addChannelListener(() => { secondCalled = true; });

  const host = ns.createSocket('h1');
  const res = rm.createRoom({ hostSocket: host, hostUser: { id: 1, username: 'Host' } });
  assert.equal(res.ok, true);
  assert.equal(secondCalled, true, 'Second listener must still run when an earlier listener throws');
});
