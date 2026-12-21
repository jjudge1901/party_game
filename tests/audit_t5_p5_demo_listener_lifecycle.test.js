'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createRoomManager } = require('../server/engine/roomManager');
const { createDemoSandbox } = require('../server/engine/demoSandbox');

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

test('P5: demoSandbox attaches channel listener only while demo rooms exist and unsubscribes when last demo closes', () => {
  const ns = makeMockNamespace();
  let addCalls = 0;
  let removeCalls = 0;
  const rm = createRoomManager({ namespace: ns });
  const origAdd = rm.addChannelListener;
  rm.addChannelListener = (fn) => {
    addCalls += 1;
    const unsub = origAdd(fn);
    return () => {
      removeCalls += 1;
      unsub();
    };
  };

  const sandbox = createDemoSandbox({ roomManager: rm, namespace: ns, botDelayScale: 0.01 });
  assert.equal(addCalls, 0, 'Should not register channel listener before any demo room exists');

  const hostSock = ns.createSocket('demo-host');
  const created = sandbox.createDemoSession({ hostSocket: hostSock, clientIp: '127.0.0.1' });
  assert.equal(created.ok, true);
  assert.equal(addCalls, 1, 'Should attach channel listener when first demo room starts');

  sandbox.cleanupDemoRoom(created.roomCode);
  assert.equal(removeCalls, 1, 'Should unsubscribe channel listener when last demo room closes');
});
