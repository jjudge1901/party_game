'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const EventEmitter = require('node:events');

const GameManager = require('../server/gameManager');
const { EVENTS } = require('../public/shared/socket-helpers');

function createMockSocket(id) {
  const ee = new EventEmitter();
  ee.id = id;
  ee.handshake = { query: {} };
  ee.emitted = [];
  const origEmit = ee.emit.bind(ee);
  ee.emit = function (event, data) {
    ee.emitted.push({ event, data });
    return origEmit(event, data);
  };
  ee.triggerServerHandler = function (event, ...args) {
    // Invoke registered listeners directly without recording into emitted
    for (const fn of ee.listeners(event)) {
      fn(...args);
    }
  };
  return ee;
}

function loadServerConnectionHandler() {
  const indexPath = require.resolve('../server/index.js');
  const socketioPath = require.resolve('socket.io');
  const origSocketIoCache = require.cache[socketioPath];
  const origIndexCache = require.cache[indexPath];
  const origCreateServer = http.createServer;

  let connectionHandler = null;

  class FakeIoServer {
    on(event, handler) {
      if (event === 'connection') {
        connectionHandler = handler;
      }
    }
    emit() {}
  }

  require.cache[socketioPath] = {
    id: socketioPath,
    filename: socketioPath,
    loaded: true,
    exports: { Server: FakeIoServer },
  };
  delete require.cache[indexPath];

  http.createServer = () => ({
    listen(_port, _host, cb) {
      if (typeof cb === 'function') cb();
    },
  });

  try {
    require(indexPath);
  } finally {
    http.createServer = origCreateServer;
    if (origSocketIoCache) require.cache[socketioPath] = origSocketIoCache;
    else delete require.cache[socketioPath];
    if (origIndexCache) require.cache[indexPath] = origIndexCache;
    else delete require.cache[indexPath];
  }

  assert.equal(typeof connectionHandler, 'function', 'server/index.js must register io connection handler');
  return connectionHandler;
}

test('G2: server/index.js socket handlers do not throw on null, undefined, or primitive payloads', () => {
  const onConnection = loadServerConnectionHandler();

  const hostSocket = createMockSocket('host-1');
  hostSocket.handshake = { address: '127.0.0.1', query: { role: 'host' } };
  onConnection(hostSocket);

  const playerSocket = createMockSocket('player-1');
  onConnection(playerSocket);

  const playerEvents = [
    EVENTS.PLAYER_JOIN,
    EVENTS.PLAYER_ANSWER,
    EVENTS.PLAYER_CATEGORY_PICK,
    EVENTS.PLAYER_WEDGE_PICK,
    'player:stealAnswer',
  ];

  for (const ev of playerEvents) {
    for (const badPayload of [undefined, null, 'bad', 123]) {
      assert.doesNotThrow(
        () => playerSocket.triggerServerHandler(ev, badPayload),
        `Player event "${ev}" threw on payload ${String(badPayload)}`
      );
    }
  }

  for (const badPayload of [undefined, null, 'bad', 123]) {
    assert.doesNotThrow(
      () => hostSocket.triggerServerHandler(EVENTS.HOST_OVERRIDE, badPayload),
      `Host event "${EVENTS.HOST_OVERRIDE}" threw on payload ${String(badPayload)}`
    );
  }
});

test('G2: GameManager submitStealAnswer and overrideVerdict guard against null questions and invalid state', (t) => {
  const io = { emit() {} };
  const gm = new GameManager(io);
  t.after(() => {
    gm._clearTimer();
    gm._clearStealWindow();
  });

  const p1 = createMockSocket('p1');
  gm.addPlayer(p1, 'Alice', '🎮');

  // In LOBBY, gm.questions is null — neither method may throw TypeError
  assert.doesNotThrow(() => gm.submitStealAnswer('p1', 0));
  assert.doesNotThrow(() => gm.overrideVerdict('p1', true));

  // Even with questions populated, calling outside valid states must not crash or corrupt score
  gm.questions = {
    rounds: [{
      roundType: 'freeText',
      category: 'geo',
      questions: [{ question: 'Ocean?', answer: 'Pacific', acceptableAnswers: [], hint: '', category: 'Geography' }],
    }],
  };
  gm.currentRound = 99; // out of bounds
  assert.doesNotThrow(() => gm.submitStealAnswer('p1', 0));
  assert.doesNotThrow(() => gm.overrideVerdict('p1', true));
  assert.equal(gm.players.get('p1').score, 0);
});
