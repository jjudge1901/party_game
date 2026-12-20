'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const EventEmitter = require('node:events');
const GameManager = require('../server/gameManager');
const { EVENTS } = require('../public/shared/socket-helpers');

test('C3: safeSocketOn catches rejected Promises from async handlers and emits GAME_ERROR', async () => {
  const indexPath = require.resolve('../server/index.js');
  const socketioPath = require.resolve('socket.io');
  const origSocketIoCache = require.cache[socketioPath];
  const origIndexCache = require.cache[indexPath];
  const origCreateServer = http.createServer;
  const origStartGame = GameManager.prototype.startGame;

  let connectionHandler = null;
  class FakeIoServer {
    on(event, handler) { if (event === 'connection') connectionHandler = handler; }
    of() { return { on() {}, use() {}, to() { return { emit() {} }; }, sockets: new Map() }; }
    use() {}
    emit() {}
    close() {}
  }

  let serverInstance = null;
  try {
    delete require.cache[indexPath];
    require.cache[socketioPath] = { id: socketioPath, filename: socketioPath, loaded: true, exports: { Server: FakeIoServer } };
    http.createServer = () => {
      serverInstance = { listen(_p, _h, cb) { if (cb) cb(); return this; }, on() { return this; }, close(cb) { if (cb) cb(); } };
      return serverInstance;
    };
    GameManager.prototype.startGame = async () => { throw new Error('Simulated async startGame boom'); };

    require(indexPath);
    assert.ok(connectionHandler);

    const sock = new EventEmitter();
    sock.id = 'host-async-test';
    sock.handshake = { query: { role: 'host' }, address: '127.0.0.1' };
    sock.emitted = [];
    const origEmit = sock.emit.bind(sock);
    sock.emit = (ev, data) => { sock.emitted.push({ ev, data }); return origEmit(ev, data); };

    connectionHandler(sock);
    for (const fn of sock.listeners(EVENTS.HOST_START_GAME)) {
      fn({ totalRounds: 3 });
    }
    await new Promise((r) => setImmediate(r));

    const errEvents = sock.emitted.filter((e) => e.ev === EVENTS.GAME_ERROR);
    assert.ok(errEvents.length >= 1, 'Rejected async socket handler must emit GAME_ERROR to the client');
  } finally {
    GameManager.prototype.startGame = origStartGame;
    http.createServer = origCreateServer;
    if (origSocketIoCache) require.cache[socketioPath] = origSocketIoCache; else delete require.cache[socketioPath];
    if (origIndexCache) require.cache[indexPath] = origIndexCache; else delete require.cache[indexPath];
  }
});
