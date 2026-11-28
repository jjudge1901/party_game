const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const http = require('node:http');

const { EVENTS, GAME_STATES } = require('../public/shared/socket-helpers');

test('C15: PLAYER_ANSWER arriving while streaming round slot is null must not throw TypeError', () => {
  // Load server/index.js with mocked http.createServer & socket.io Server (same pattern as g10)
  const indexPath = require.resolve('../server/index.js');
  const sioPath = require.resolve('socket.io');
  const origCreateServer = http.createServer;
  const origSioCache = require.cache[sioPath];
  const origIndexCache = require.cache[indexPath];

  let connectionHandler = null;
  class FakeServer {
    constructor() {}
    on(evt, fn) {
      if (evt === 'connection') connectionHandler = fn;
    }
    emit() {}
  }

  const fakeHttpServer = {
    listen(_port, _host, cb) {
      if (typeof cb === 'function') cb();
    },
    address() { return { port: 3000 }; },
    close(cb) { if (cb) cb(); },
    on() {},
  };

  let capturedGM = null;
  const gmPath = require.resolve('../server/gameManager.js');
  const OrigGM = require(gmPath);
  class SpyGM extends OrigGM {
    constructor(io) {
      super(io);
      capturedGM = this;
    }
  }

  try {
    http.createServer = () => fakeHttpServer;
    require.cache[sioPath] = { id: sioPath, filename: sioPath, loaded: true, exports: { Server: FakeServer } };
    require.cache[gmPath] = { id: gmPath, filename: gmPath, loaded: true, exports: SpyGM };
    delete require.cache[indexPath];

    require(indexPath);
    assert.ok(connectionHandler, 'Server must register socket.io connection handler');
    assert.ok(capturedGM, 'GameManager must be instantiated');

    const playerSock = new EventEmitter();
    playerSock.id = 'p-late-answer';
    playerSock.handshake = { query: {}, address: '192.168.1.50' };
    playerSock.emitted = [];
    playerSock.emit = function (ev, data) {
      this.emitted.push({ ev, data });
      return EventEmitter.prototype.emit.call(this, ev, data);
    };

    connectionHandler(playerSock);

    // Simulate streaming state where rounds[0] is still null while loading
    capturedGM.state = GAME_STATES.LOADING;
    capturedGM.currentRound = 0;
    capturedGM.questions = { rounds: [null, null, null] };

    assert.doesNotThrow(() => {
      EventEmitter.prototype.emit.call(playerSock, EVENTS.PLAYER_ANSWER, { answer: 1, timestamp: Date.now() });
    }, 'PLAYER_ANSWER during null streaming round slot must not throw TypeError');
  } finally {
    if (capturedGM) capturedGM.returnToLobby();
    http.createServer = origCreateServer;
    require.cache[sioPath] = origSioCache;
    require.cache[gmPath] = { id: gmPath, filename: gmPath, loaded: true, exports: OrigGM };
    if (origIndexCache) require.cache[indexPath] = origIndexCache;
    else delete require.cache[indexPath];
  }
});
