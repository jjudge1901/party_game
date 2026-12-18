'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const http = require('node:http');

const { createRoomManager } = require('../server/engine/roomManager');
const { createDemoSandbox, START_DEMO_EVENT } = require('../server/engine/demoSandbox');
const { ARCADE_EVENTS } = require('../public/shared/arcade-config');

const POISON_OBJ = { toString: null, valueOf: null };

function createFakeNamespace() {
  const sockets = new Map();
  function makeSocket(id) {
    const emitted = [];
    const sock = {
      id,
      emitted,
      emit(event, payload) {
        emitted.push({ event, payload });
      },
    };
    sockets.set(id, sock);
    return sock;
  }
  return { sockets, makeSocket };
}

test('C1: roomManager and demoSandbox reject object-to-primitive payloads without throwing', () => {
  const ns = createFakeNamespace();
  const rm = createRoomManager({ namespace: ns });
  const sandbox = createDemoSandbox({ roomManager: rm, namespace: ns });

  const hostSock = ns.makeSocket('c1-host');
  const playerSock = ns.makeSocket('c1-player');

  // Direct roomManager coercions must never throw TypeError
  const created = rm.createRoom({
    hostSocket: hostSock,
    hostUser: { id: null, username: 'Host' },
    topology: POISON_OBJ,
    tier: POISON_OBJ,
    modifier: POISON_OBJ,
    gameId: POISON_OBJ,
    totalRounds: POISON_OBJ,
  });
  assert.equal(created.ok, true);

  const joinPoisonCode = rm.joinRoom({ socket: playerSock, roomCode: POISON_OBJ, name: 'Alex' });
  assert.equal(joinPoisonCode.ok, false);
  assert.equal(joinPoisonCode.code, 'ROOM_NOT_FOUND');

  const joinPoisonName = rm.joinRoom({ socket: playerSock, roomCode: created.room.code, name: POISON_OBJ, tier: POISON_OBJ });
  assert.equal(joinPoisonName.ok, false);
  assert.equal(joinPoisonName.code, 'INVALID_NAME');

  const rejoinPoison = rm.rejoinRoom({ socket: playerSock, roomCode: POISON_OBJ, seatId: 's1', reconnectToken: 'tok' });
  assert.equal(rejoinPoison.ok, false);

  const updatePoison = rm.updateRoomConfig({ socketId: hostSock.id, roomCode: POISON_OBJ, totalRounds: POISON_OBJ });
  assert.equal(updatePoison.ok, false);

  const startPoison = rm.startGame({ socketId: hostSock.id, roomCode: POISON_OBJ });
  assert.equal(startPoison.ok, false);

  const actionPoison = rm.applyPlayerAction({ socketId: playerSock.id, roomCode: POISON_OBJ, action: { type: 'VOTE', choice: 'A' } });
  assert.equal(actionPoison.ok, false);

  const hostActionPoison = rm.applyHostAction({ socketId: hostSock.id, roomCode: POISON_OBJ, action: { type: 'END_GAME' } });
  assert.equal(hostActionPoison.ok, false);

  assert.equal(rm.getRoom(POISON_OBJ), null);

  // Direct demoSandbox coercions must never throw TypeError
  const demoSession = sandbox.createDemoSession({
    hostSocket: hostSock,
    totalRounds: POISON_OBJ,
  });
  assert.equal(demoSession.ok, true);
  assert.equal(sandbox.isDemoRoom(POISON_OBJ), false);
  assert.equal(sandbox.bindHumanSeat(POISON_OBJ, 'seat_1'), false);
});

test('C1: /arcade Socket.IO handlers catch synchronous throws and reply { ok: false } without crashing', () => {
  const indexPath = require.resolve('../server/index.js');
  const sioPath = require.resolve('socket.io');
  const origCreateServer = http.createServer;
  const origSioCache = require.cache[sioPath];
  const origIndexCache = require.cache[indexPath];
  const origDbPath = process.env.ARCADE_DB_PATH;

  let arcadeConnectionHandler = null;
  const arcadeSockets = new Map();

  class FakeNamespace {
    constructor() {
      this.sockets = arcadeSockets;
    }
    on(evt, fn) {
      if (evt === 'connection') arcadeConnectionHandler = fn;
    }
    emit() {}
  }

  class FakeServer {
    constructor() {
      this._arcade = new FakeNamespace();
    }
    on() {}
    of(name) {
      if (name === '/arcade') return this._arcade;
      return new FakeNamespace();
    }
    emit() {}
  }

  const fakeHttpServer = {
    listen(_port, _host, cb) { if (typeof cb === 'function') cb(); },
    address() { return { port: 3000 }; },
    close(cb) { if (cb) cb(); },
    on() {},
  };

  try {
    process.env.ARCADE_DB_PATH = ':memory:';
    http.createServer = () => fakeHttpServer;
    require.cache[sioPath] = { id: sioPath, filename: sioPath, loaded: true, exports: { Server: FakeServer } };
    delete require.cache[indexPath];

    require(indexPath);
    assert.ok(arcadeConnectionHandler, '/arcade namespace must register connection handler');

    const sock = new EventEmitter();
    sock.id = 'c1-unauth-sock';
    sock.handshake = { headers: {}, query: {}, address: '203.0.113.10' };
    sock.emitted = [];
    sock.emit = function (ev, data) {
      this.emitted.push({ ev, data });
      return EventEmitter.prototype.emit.call(this, ev, data);
    };
    arcadeSockets.set(sock.id, sock);
    arcadeConnectionHandler(sock);

    // 1. Malicious object-to-primitive payload on arcade:joinRoom
    let joinAck = null;
    assert.doesNotThrow(() => {
      EventEmitter.prototype.emit.call(sock, ARCADE_EVENTS.JOIN_ROOM, { roomCode: POISON_OBJ, name: POISON_OBJ }, (res) => {
        joinAck = res;
      });
    });
    assert.ok(joinAck && joinAck.ok === false, 'arcade:joinRoom must ack { ok: false }');

    // 2. Malicious object-to-primitive payload on arcade:startDemo
    let demoAck = null;
    assert.doesNotThrow(() => {
      EventEmitter.prototype.emit.call(sock, START_DEMO_EVENT, { totalRounds: POISON_OBJ }, (res) => {
        demoAck = res;
      });
    });
    assert.ok(demoAck && typeof demoAck.ok === 'boolean', 'arcade:startDemo must reply cleanly without throwing');

    // 3. Unexpected throwing getter on payload must be caught by safeOn wrapper and reply INVALID_PAYLOAD
    const throwingPayload = {};
    Object.defineProperty(throwingPayload, 'roomCode', {
      enumerable: true,
      get() { throw new TypeError('Simulated getter crash'); },
    });
    let crashAck = null;
    assert.doesNotThrow(() => {
      EventEmitter.prototype.emit.call(sock, ARCADE_EVENTS.JOIN_ROOM, throwingPayload, (res) => {
        crashAck = res;
      });
    });
    assert.equal(crashAck && crashAck.ok, false);
    assert.equal(crashAck && crashAck.code, 'INVALID_PAYLOAD');
  } finally {
    if (origDbPath === undefined) delete process.env.ARCADE_DB_PATH;
    else process.env.ARCADE_DB_PATH = origDbPath;
    http.createServer = origCreateServer;
    require.cache[sioPath] = origSioCache;
    if (origIndexCache) require.cache[indexPath] = origIndexCache;
    else delete require.cache[indexPath];
  }
});
