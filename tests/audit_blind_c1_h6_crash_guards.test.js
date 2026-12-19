'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const http = require('node:http');

const auth = require('../server/auth');
const FinalWagerController = require('../server/finalWager');
const { EVENTS, GAME_STATES } = require('../public/shared/socket-helpers');

const POISON_TO_STRING = { toString: 1 };
const POISON_NULL_PROTO = { toString: null, valueOf: null };

function createMockSocket(id, handshake = {}) {
  const ee = new EventEmitter();
  ee.id = id;
  ee.handshake = handshake;
  ee.emitted = [];
  ee.emit = function (event, data) {
    ee.emitted.push({ event, data });
    return true;
  };
  ee.trigger = function (event, ...args) {
    for (const fn of ee.listeners(event)) fn(...args);
  };
  return ee;
}

function loadDefaultNamespaceHarness() {
  const indexPath = require.resolve('../server/index.js');
  const sioPath = require.resolve('socket.io');
  const origCreateServer = http.createServer;
  const origSioCache = require.cache[sioPath];
  const origIndexCache = require.cache[indexPath];
  const origDbPath = process.env.ARCADE_DB_PATH;
  const origTrustProxy = process.env.TRUST_PROXY;
  const origPublicOrigin = process.env.PUBLIC_ORIGIN;
  const origSessionSecret = process.env.SESSION_SECRET;

  let connectionHandler = null;

  class FakeNamespace {
    constructor() { this.sockets = new Map(); }
    on() {}
    emit() {}
  }

  class FakeServer {
    on(event, fn) {
      if (event === 'connection') connectionHandler = fn;
    }
    of() { return new FakeNamespace(); }
    emit() {}
  }

  const fakeHttpServer = {
    listen(_p, _h, cb) { if (typeof cb === 'function') cb(); },
    address() { return { port: 3000 }; },
    close(cb) { if (cb) cb(); },
    on() {},
  };

  try {
    process.env.ARCADE_DB_PATH = ':memory:';
    delete process.env.TRUST_PROXY;
    delete process.env.PUBLIC_ORIGIN;
    process.env.SESSION_SECRET = 'test_secret_value_long_enough_12345';
    http.createServer = () => fakeHttpServer;
    require.cache[sioPath] = { id: sioPath, filename: sioPath, loaded: true, exports: { Server: FakeServer } };
    delete require.cache[indexPath];
    require(indexPath);
  } finally {
    if (origDbPath === undefined) delete process.env.ARCADE_DB_PATH;
    else process.env.ARCADE_DB_PATH = origDbPath;
    if (origTrustProxy === undefined) delete process.env.TRUST_PROXY;
    else process.env.TRUST_PROXY = origTrustProxy;
    if (origPublicOrigin === undefined) delete process.env.PUBLIC_ORIGIN;
    else process.env.PUBLIC_ORIGIN = origPublicOrigin;
    if (origSessionSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = origSessionSecret;
    http.createServer = origCreateServer;
    require.cache[sioPath] = origSioCache;
    if (origIndexCache) require.cache[indexPath] = origIndexCache;
    else delete require.cache[indexPath];
  }

  return { connectionHandler };
}

test('Blind C1: auth helpers reject non-string poison objects without throwing', async () => {
  assert.equal(auth.constantTimeEquals(POISON_TO_STRING, 'secret'), false);
  assert.equal(auth.constantTimeEquals('secret', POISON_NULL_PROTO), false);
  assert.equal(auth.constantTimeEquals(null, ''), false);
  assert.equal(auth.constantTimeEquals('match', 'match'), true);

  assert.equal(auth.getSessionSecret({ SESSION_SECRET: POISON_TO_STRING }, 'fallback_secret_123456'), 'fallback_secret_123456');
  assert.equal(auth.getSessionSecret({ SESSION_SECRET: POISON_NULL_PROTO }, 'fallback_secret_123456'), 'fallback_secret_123456');

  const validHash = auth.hashPassword('goodpass123');
  assert.equal(auth.verifyPassword(POISON_TO_STRING, validHash), false);
  assert.equal(auth.verifyPassword('goodpass123', POISON_NULL_PROTO), false);
  assert.equal(auth.verifyPassword('goodpass123', validHash), true);

  assert.equal(await auth.verifyPasswordAsync(POISON_TO_STRING, validHash), false);
  assert.equal(await auth.verifyPasswordAsync('goodpass123', POISON_NULL_PROTO), false);
  assert.equal(await auth.verifyPasswordAsync('goodpass123', validHash), true);

  assert.throws(() => auth.hashPassword(POISON_TO_STRING), /between 4 and 128/);
  await assert.rejects(() => auth.hashPasswordAsync(POISON_NULL_PROTO), /between 4 and 128/);
});

test('Blind C1: default-namespace socket handlers catch malformed and throwing payloads without crashing', () => {
  const { connectionHandler } = loadDefaultNamespaceHarness();
  assert.equal(typeof connectionHandler, 'function');

  // Handshake with non-string hostToken must not throw and must not grant host access
  const badHost = createMockSocket('bad-host', {
    address: '203.0.113.20',
    query: { role: 'host', hostToken: POISON_TO_STRING },
  });
  assert.doesNotThrow(() => connectionHandler(badHost));
  assert.equal(badHost.emitted.some((e) => e.event === EVENTS.LOBBY_UPDATE), false);
  assert.equal(badHost.emitted.some((e) => e.event === EVENTS.GAME_ERROR), true);

  // Player join with non-string emoji falls back safely without throwing
  const player = createMockSocket('p-safe', { address: '203.0.113.21', query: {} });
  connectionHandler(player);
  assert.doesNotThrow(() => player.trigger(EVENTS.PLAYER_JOIN, { name: 'Alex', emoji: POISON_TO_STRING }));

  // Throwing-getter payload on any default-namespace event is caught by safeSocketOn
  const throwingPayload = {};
  Object.defineProperty(throwingPayload, 'amount', {
    enumerable: true,
    get() { throw new TypeError('Poison getter crash'); },
  });
  Object.defineProperty(throwingPayload, 'answer', {
    enumerable: true,
    get() { throw new TypeError('Poison getter crash'); },
  });
  Object.defineProperty(throwingPayload, 'name', {
    enumerable: true,
    get() { throw new TypeError('Poison getter crash'); },
  });

  for (const ev of [EVENTS.PLAYER_JOIN, EVENTS.PLAYER_ANSWER, EVENTS.PLAYER_WAGER, EVENTS.PLAYER_FINAL_ANSWER]) {
    player.emitted.length = 0;
    assert.doesNotThrow(() => player.trigger(ev, throwingPayload), `${ev} must not throw`);
    assert.equal(
      player.emitted.some((e) => e.event === EVENTS.GAME_ERROR),
      true,
      `${ev} catch wrapper must emit GAME_ERROR`
    );
  }
});

test('Blind H6: FinalWagerController guards non-primitive wagers and answers without throwing', () => {
  const makeFakeGm = (state) => {
    const p1 = { id: 'p1', name: 'Alice', emoji: '🦊', score: 300, disconnected: false, socket: createMockSocket('p1'), wedges: {}, wedgeColors: [] };
    const p2 = { id: 'p2', name: 'Bob', emoji: '🚀', score: 200, disconnected: false, socket: createMockSocket('p2'), wedges: {}, wedgeColors: [] };
    return {
      state,
      players: new Map([['p1', p1], ['p2', p2]]),
      hostSocket: createMockSocket('host'),
      endgameType: 'highestScore',
      _clearTimer() {},
      _scheduleTimer() {},
      _emitToHost() {},
      _getScoreboard() { return []; },
      startEndgame() {},
    };
  };

  // 1. Stake phase: object payloads clamp to 0 without throwing; valid numeric strings work
  const gmStake = makeFakeGm(GAME_STATES.FINAL_WAGER_STAKE);
  const fwStake = new FinalWagerController(gmStake);
  fwStake.active = true;
  fwStake.question = { category: 'geo', question: 'Q?', options: ['A', 'B', 'C', 'D'], correctIndex: 2, answer: 'C' };
  fwStake.maxWagers.set('p1', 300);
  fwStake.maxWagers.set('p2', 200);

  assert.doesNotThrow(() => fwStake.submitWager('p1', POISON_TO_STRING));
  assert.equal(fwStake.wagers.get('p1'), 0);

  assert.doesNotThrow(() => fwStake.submitWager('p2', '150'));
  assert.equal(fwStake.wagers.get('p2'), 150);

  // 2. MC answer phase: object payloads ignored without throwing; valid index accepted
  const gmMc = makeFakeGm(GAME_STATES.FINAL_WAGER_QUESTION);
  const fwMc = new FinalWagerController(gmMc);
  fwMc.active = true;
  fwMc.inputMode = 'mc';
  fwMc.question = { category: 'geo', question: 'Q?', options: ['A', 'B', 'C', 'D'], correctIndex: 2, answer: 'C' };

  assert.doesNotThrow(() => fwMc.submitAnswer('p1', POISON_TO_STRING));
  assert.equal(fwMc.answers.has('p1'), false);
  assert.doesNotThrow(() => fwMc.submitAnswer('p1', POISON_NULL_PROTO));
  assert.equal(fwMc.answers.has('p1'), false);
  assert.doesNotThrow(() => fwMc.submitAnswer('p1', 2));
  assert.equal(fwMc.answers.get('p1').answer, 2);

  // 3. Free-text answer phase: object payloads ignored without throwing; valid strings accepted
  const gmFt = makeFakeGm(GAME_STATES.FINAL_WAGER_QUESTION);
  const fwFt = new FinalWagerController(gmFt);
  fwFt.active = true;
  fwFt.inputMode = 'freeText';
  fwFt.question = { category: 'geo', question: 'Largest ocean?', answer: 'Pacific Ocean', acceptableAnswers: ['Pacific'] };

  assert.doesNotThrow(() => fwFt.submitAnswer('p1', POISON_TO_STRING));
  assert.equal(fwFt.answers.has('p1'), false);
  assert.doesNotThrow(() => fwFt.submitAnswer('p1', POISON_NULL_PROTO));
  assert.equal(fwFt.answers.has('p1'), false);
  assert.doesNotThrow(() => fwFt.submitAnswer('p1', '  Pacific Ocean  '));
  assert.equal(fwFt.answers.get('p1').answer, 'Pacific Ocean');
});
