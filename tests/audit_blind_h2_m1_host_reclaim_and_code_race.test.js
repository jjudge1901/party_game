'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const auth = require('../server/auth');
const { createArcadeDb } = require('../server/db');
const { createRoomManager } = require('../server/engine/roomManager');
const { createDemoSandbox } = require('../server/engine/demoSandbox');
const { registerArcadeSocket } = require('../server/sockets/arcadeSocket');
const arcadeConfig = require('../public/shared/arcade-config');
const wyrRenderer = require('../public/arcade/wyrRenderer');

const { ARCADE_EVENTS } = arcadeConfig;

function createMockNamespace() {
  const sockets = new Map();
  const roomMembers = new Map();
  let connectionHandler = null;

  function makeSocket(id, { cookie = '', address = '203.0.113.10' } = {}) {
    const ee = new EventEmitter();
    ee.id = id;
    ee.handshake = { headers: cookie ? { cookie } : {}, query: {}, address };
    ee.emitted = [];
    ee.rooms = new Set();
    ee.join = (room) => {
      ee.rooms.add(room);
      if (!roomMembers.has(room)) roomMembers.set(room, new Set());
      roomMembers.get(room).add(ee);
    };
    ee.leave = (room) => {
      ee.rooms.delete(room);
      if (roomMembers.has(room)) roomMembers.get(room).delete(ee);
    };
    ee.emit = (event, payload) => {
      ee.emitted.push({ event, payload });
      return true;
    };
    ee.trigger = (event, payload, ack) => {
      for (const fn of ee.listeners(event)) fn(payload, ack);
    };
    ee.latest = (event) => {
      for (let i = ee.emitted.length - 1; i >= 0; i -= 1) {
        if (ee.emitted[i].event === event) return ee.emitted[i].payload;
      }
      return null;
    };
    sockets.set(id, ee);
    if (connectionHandler) connectionHandler(ee);
    return ee;
  }

  return {
    sockets,
    on(event, fn) {
      if (event === 'connection') connectionHandler = fn;
    },
    to(room) {
      return {
        emit(event, payload) {
          const members = roomMembers.get(room);
          if (!members) return;
          for (const sock of members) sock.emit(event, payload);
        },
      };
    },
    makeSocket,
  };
}

function createArcadeClientHarness({ pathname = '/arcade', initialStorage = {} } = {}) {
  const elements = new Map();
  function getEl(id) {
    if (!elements.has(id)) {
      const classes = new Set();
      const listeners = new Map();
      elements.set(id, {
        id,
        value: '',
        checked: false,
        disabled: false,
        required: false,
        textContent: id === 'hostRoomCode' ? '----' : '',
        innerHTML: '',
        src: '',
        style: {},
        className: '',
        dataset: {},
        classList: {
          add(c) { classes.add(c); },
          remove(c) { classes.delete(c); },
          toggle(c, force) {
            const on = force === undefined ? !classes.has(c) : Boolean(force);
            if (on) classes.add(c);
            else classes.delete(c);
            return on;
          },
          contains(c) { return classes.has(c); },
        },
        querySelector() { return { disabled: false }; },
        querySelectorAll() { return []; },
        setAttribute() {},
        focus() {},
        addEventListener(ev, fn) { listeners.set(ev, fn); },
        getListener(ev) { return listeners.get(ev); },
      });
    }
    return elements.get(id);
  }

  const storage = new Map(Object.entries(initialStorage));
  const sockets = [];
  function fakeIo() {
    const sock = new EventEmitter();
    sock.emits = [];
    sock.disconnect = () => {};
    const origEmit = sock.emit.bind(sock);
    sock.emit = (ev, payload, ack) => { sock.emits.push({ ev, payload, ack }); };
    sock.fireServer = (ev, ...args) => origEmit(ev, ...args);
    sockets.push(sock);
    return sock;
  }

  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'arcade', 'arcade.js'), 'utf8');
  const ctx = {
    window: { ArcadeConfig: arcadeConfig, WyrRenderer: wyrRenderer, io: fakeIo, crypto: {} },
    document: { getElementById: getEl },
    location: { pathname, origin: 'http://localhost:3000' },
    sessionStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => { storage.set(k, String(v)); },
      removeItem: (k) => { storage.delete(k); },
    },
    navigator: { clipboard: { writeText: async () => {} } },
    fetch: async (url) => {
      if (url === '/api/auth/me') {
        return { ok: true, json: async () => ({ authenticated: true, cloudMode: false, inviteRequired: false, host: { id: 1, username: 'Coach' }, profiles: [] }) };
      }
      if (url === '/api/auth/logout') return { ok: true, json: async () => ({ ok: true }) };
      if (url.endsWith('/qr')) return { ok: true, json: async () => ({ qrDataUrl: 'data:image/png;base64,AAA', joinUrl: 'http://localhost:3000/join/LFKM' }) };
      return { ok: true, json: async () => ({}) };
    },
    setTimeout: (fn) => ({ fn }),
    clearTimeout: () => {},
    encodeURIComponent,
    console,
    Date,
    Set,
    Map,
    Math,
    JSON,
    String,
    Number,
    Boolean,
    Array,
    Object,
  };
  vm.runInNewContext(src, ctx);
  return { getEl, sockets, storage };
}

test('Blind H2: disconnected Host reclaims live room via arcade:reclaimHost, regains MC control and TV broadcasts, and never leaks hostToken', async () => {
  const origTrustProxy = process.env.TRUST_PROXY;
  process.env.TRUST_PROXY = '1';
  const db = createArcadeDb(':memory:');
  try {
    const secret = 'test_reclaim_secret_value_1234567890';
    const hostA = db.createHost('coach', await auth.hashPasswordAsync('pass1234'));
    const hostB = db.createHost('other', await auth.hashPasswordAsync('pass5678'));
    const tokenA = auth.signSessionToken({ hostId: hostA.id, username: hostA.username }, secret);
    const tokenB = auth.signSessionToken({ hostId: hostB.id, username: hostB.username }, secret);
    const cookieA = `${auth.SESSION_COOKIE_NAME}=${encodeURIComponent(tokenA)}`;
    const cookieB = `${auth.SESSION_COOKIE_NAME}=${encodeURIComponent(tokenB)}`;

    const ns = createMockNamespace();
    const joinRateLimiter = auth.createRateLimiter({ max: 3, windowMs: 60 * 1000 });
    const sessionRevocations = auth.createSessionRevocationStore();
    const rm = createRoomManager({ namespace: ns, db, joinRateLimiter });
    const demoSandbox = createDemoSandbox({ roomManager: rm, namespace: ns });
    registerArcadeSocket(ns, {
      auth,
      arcadeDb: db,
      roomManager: rm,
      demoSandbox,
      sessionSecret: secret,
      sessionRevocations,
      joinRateLimiter,
      isLoopbackAddress: () => false,
    });

    // 1. Signed-in Host creates room and starts game with 2 players
    const hostSock1 = ns.makeSocket('host-1', { cookie: cookieA });
    let createAck = null;
    hostSock1.trigger(ARCADE_EVENTS.CREATE_ROOM, { topology: 'living_room', tier: 'adult_standard' }, (res) => { createAck = res; });
    assert.equal(createAck.ok, true);
    assert.ok(typeof createAck.hostToken === 'string' && createAck.hostToken.length === 32);
    const roomCode = createAck.roomCode;

    const p1 = ns.makeSocket('p1');
    const p2 = ns.makeSocket('p2');
    p1.trigger(ARCADE_EVENTS.JOIN_ROOM, { roomCode, name: 'Maya', tier: 'adult_standard' });
    p2.trigger(ARCADE_EVENTS.JOIN_ROOM, { roomCode, name: 'Leo', tier: 'adult_standard' });
    hostSock1.trigger(ARCADE_EVENTS.START_GAME, { roomCode });

    // Confirm hostReconnectToken NEVER leaks in public, private, or mc state
    const pubJson = JSON.stringify(hostSock1.latest(ARCADE_EVENTS.PUBLIC_STATE));
    const mcJson = JSON.stringify(hostSock1.latest(ARCADE_EVENTS.MC_STATE));
    const privJson = JSON.stringify(p1.latest(ARCADE_EVENTS.PRIVATE_STATE));
    assert.equal(pubJson.includes(createAck.hostToken), false);
    assert.equal(mcJson.includes(createAck.hostToken), false);
    assert.equal(privJson.includes(createAck.hostToken), false);

    // 2. Host disconnects (Wi-Fi blip / TV reload)
    hostSock1.trigger('disconnect');
    assert.equal(rm.getRoom(roomCode).hostSocketId, null);

    // 3. Unauthorized attackers fail: wrong host session even with leaked token, signed-out client, poison object
    const otherHostSock = ns.makeSocket('host-b', { cookie: cookieB, address: '198.51.100.1' });
    let hijackAck = null;
    otherHostSock.trigger(ARCADE_EVENTS.RECLAIM_HOST, { roomCode, hostToken: createAck.hostToken }, (res) => { hijackAck = res; });
    assert.equal(hijackAck.ok, false);
    assert.equal(hijackAck.code, 'FORBIDDEN');

    const anonSock = ns.makeSocket('anon-1', { address: '198.51.100.2' });
    let anonAck = null;
    anonSock.trigger(ARCADE_EVENTS.RECLAIM_HOST, { roomCode, hostToken: createAck.hostToken }, (res) => { anonAck = res; });
    assert.equal(anonAck.ok, false);
    assert.equal(anonAck.code, 'FORBIDDEN');

    // Poison non-primitive payload does not throw and increments rate limiter
    let poisonAck = null;
    assert.doesNotThrow(() => {
      anonSock.trigger(ARCADE_EVENTS.RECLAIM_HOST, { roomCode: { toString: 1 }, hostToken: { toString: 1 } }, (res) => { poisonAck = res; });
    });
    assert.equal(poisonAck.ok, false);

    // 3rd bad probe from same IP triggers RATE_LIMITED
    let limitAck = null;
    anonSock.trigger(ARCADE_EVENTS.RECLAIM_HOST, { roomCode: 'ZZZZ', hostToken: 'bad' }, (res) => { limitAck = res; });
    assert.equal(limitAck.code, 'RATE_LIMITED');

    // 4. Legitimate Host reconnects on new socket and reclaims the active room
    const hostSock2 = ns.makeSocket('host-2', { cookie: cookieA });
    let reclaimAck = null;
    hostSock2.trigger(ARCADE_EVENTS.RECLAIM_HOST, { roomCode, hostToken: createAck.hostToken }, (res) => { reclaimAck = res; });
    assert.equal(reclaimAck.ok, true);
    assert.equal(reclaimAck.roomCode, roomCode);
    assert.equal(hostSock2.rooms.has(`arcade:${roomCode}`), true);
    assert.equal(hostSock2.latest(ARCADE_EVENTS.PUBLIC_STATE).status, 'PLAYING');
    assert.equal(hostSock2.latest(ARCADE_EVENTS.MC_STATE).roomCode, roomCode);

    // 5. Reclaimed host can execute MC controls (REVEAL_NOW) and receives subsequent broadcasts
    let revealAck = null;
    hostSock2.trigger(ARCADE_EVENTS.HOST_ACTION, { roomCode, action: { type: 'REVEAL_NOW' } }, (res) => { revealAck = res; });
    assert.equal(revealAck.ok, true);
    assert.equal(hostSock2.latest(ARCADE_EVENTS.PUBLIC_STATE).game.phase, 'REVEAL_DEBATE');

    // Old socket can no longer run MC actions
    let staleAck = null;
    hostSock1.trigger(ARCADE_EVENTS.HOST_ACTION, { roomCode, action: { type: 'NEXT_ROUND' } }, (res) => { staleAck = res; });
    assert.equal(staleAck.ok, false);
    assert.equal(staleAck.code, 'FORBIDDEN');

    // 6. Demo room cannot be reclaimed
    const demoHost = ns.makeSocket('demo-host', { address: '198.51.100.9' });
    let demoAck = null;
    demoHost.trigger(ARCADE_EVENTS.START_DEMO, { topology: 'living_room' }, (res) => { demoAck = res; });
    const demoRoom = rm.getRoom(demoAck.roomCode);
    const thief = ns.makeSocket('demo-thief', { address: '198.51.100.10' });
    let demoReclaim = null;
    thief.trigger(ARCADE_EVENTS.RECLAIM_HOST, { roomCode: demoAck.roomCode, hostToken: demoRoom.hostReconnectToken }, (res) => { demoReclaim = res; });
    assert.equal(demoReclaim.ok, false);
  } finally {
    db.close();
    if (origTrustProxy === undefined) delete process.env.TRUST_PROXY;
    else process.env.TRUST_PROXY = origTrustProxy;
  }
});

test('Blind M1 + H2 client: #hostRoomCode renders immediately when state arrives before ack, and Host auto-reclaims on reconnect/reload', async () => {
  // 1. M1 race: server emits PUBLIC_STATE + MC_STATE BEFORE CREATE_ROOM ack callback fires
  const { getEl, sockets, storage } = createArcadeClientHarness();
  const sock = sockets[0];

  getEl('launchGameSelect').value = 'would_you_rather';
  getEl('launchModeSelect').value = 'split_vote';
  getEl('launchTopologySelect').value = 'living_room';
  getEl('launchTierSelect').value = 'adult_standard';
  getEl('launchModifierSelect').value = 'classic';
  getEl('launchRoundsSelect').value = '5';
  getEl('createRoomForm').getListener('submit')({ preventDefault() {} });

  const pub = { roomCode: 'LFKM', status: 'LOBBY', topology: 'living_room', tier: 'adult_standard', modifier: 'classic', seats: [], game: null };
  const mc = { roomCode: 'LFKM', status: 'LOBBY', canStart: false, game: null };
  // State arrives BEFORE ack (state.role is still null)
  sock.fireServer(ARCADE_EVENTS.PUBLIC_STATE, pub);
  sock.fireServer(ARCADE_EVENTS.MC_STATE, mc);
  await Promise.resolve();
  assert.equal(getEl('hostRoomCode').textContent, '----', 'Before ack, role is unset');

  // Now CREATE_ROOM ack arrives with zero players joined
  const createEmit = sock.emits.find((e) => e.ev === ARCADE_EVENTS.CREATE_ROOM);
  createEmit.ack({ ok: true, roomCode: 'LFKM', hostToken: 'tok_abc123' });
  await Promise.resolve();
  await Promise.resolve();

  assert.equal(getEl('hostRoomCode').textContent, 'LFKM', 'M1: #hostRoomCode must display room code immediately, not ----');
  assert.ok(storage.get('arcade_host').includes('LFKM'), 'Host reclaim session must be saved to sessionStorage');

  // 2. Socket reconnect triggers RECLAIM_HOST automatically
  sock.emits.length = 0;
  sock.fireServer('connect');
  const reclaimEmit = sock.emits.find((e) => e.ev === ARCADE_EVENTS.RECLAIM_HOST);
  assert.ok(reclaimEmit, 'Host socket reconnect must emit arcade:reclaimHost');
  assert.deepEqual(reclaimEmit.payload, { roomCode: 'LFKM', hostToken: 'tok_abc123' });

  // 3. Logout clears saved host reclaim session
  await getEl('logoutBtn').getListener('click')();
  assert.equal(storage.has('arcade_host'), false, 'Logout must clear saved host session');

  // 4. Saved host session in /join/WXYZ does NOT hijack a guest QR join link
  const joinTab = createArcadeClientHarness({
    pathname: '/join/WXYZ',
    initialStorage: { arcade_host: JSON.stringify({ roomCode: 'LFKM', hostToken: 'tok_abc123' }) },
  });
  joinTab.sockets[0].fireServer('connect');
  assert.equal(
    joinTab.sockets[0].emits.some((e) => e.ev === ARCADE_EVENTS.RECLAIM_HOST),
    false,
    'Opening /join/CODE must not reclaim a previous host room'
  );
});
