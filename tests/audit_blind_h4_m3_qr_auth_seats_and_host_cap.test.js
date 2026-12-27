'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const vm = require('node:vm');
const express = require('express');

const auth = require('../server/auth');
const { createArcadeDb } = require('../server/db');
const { createRoomManager, MAX_ROOMS_PER_HOST } = require('../server/engine/roomManager');
const { registerArcadeRoutes } = require('../server/routes/arcadeRoutes');
const arcadeConfig = require('../public/shared/arcade-config');
const wyrRenderer = require('../public/arcade/wyrRenderer');

const { ARCADE_EVENTS } = arcadeConfig;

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
      emit(event, payload) {
        this.emitted.push({ event, payload });
      },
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

test('Blind H4: /api/rooms/:code/qr requires Host ownership in cloud mode and blocks anonymous room enumeration', async () => {
  const origTrustProxy = process.env.TRUST_PROXY;
  const origPublicOrigin = process.env.PUBLIC_ORIGIN;
  process.env.TRUST_PROXY = '1';
  process.env.PUBLIC_ORIGIN = 'https://arcade.example.com';

  const db = createArcadeDb(':memory:');
  const secret = 'qr_auth_test_secret_at_least_32_chars';
  const hostA = db.createHost('hostA', await auth.hashPasswordAsync('pass1234'));
  const hostB = db.createHost('hostB', await auth.hashPasswordAsync('pass5678'));
  const cookieA = `${auth.SESSION_COOKIE_NAME}=${encodeURIComponent(auth.signSessionToken({ hostId: hostA.id, username: hostA.username }, secret))}`;
  const cookieB = `${auth.SESSION_COOKIE_NAME}=${encodeURIComponent(auth.signSessionToken({ hostId: hostB.id, username: hostB.username }, secret))}`;

  const ns = createFakeNamespace();
  const joinRateLimiter = auth.createRateLimiter({ max: 3, windowMs: 60 * 1000 });
  const rm = createRoomManager({ namespace: ns, db, joinRateLimiter });
  const created = rm.createRoom({ hostSocket: ns.makeSocket('hA'), hostUser: hostA });
  const code = created.room.code;

  const app = express();
  app.set('trust proxy', 1);
  registerArcadeRoutes(app, {
    auth,
    arcadeDb: db,
    roomManager: rm,
    sessionSecret: secret,
    authRateLimiter: auth.createRateLimiter({ max: 10, windowMs: 60 * 1000 }),
    joinRateLimiter,
    getLocalOrigin: () => 'http://127.0.0.1:3000',
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;

    // 1. Anonymous visitor probing existing AND missing codes gets identical 401 (no existence oracle) and hits 429
    const anonHeaders = { 'x-forwarded-for': '198.51.100.11' };
    const r1 = await fetch(`${base}/api/rooms/${code}/qr`, { headers: anonHeaders });
    const r2 = await fetch(`${base}/api/rooms/ZZZZ/qr`, { headers: anonHeaders });
    const r3 = await fetch(`${base}/api/rooms/YYYY/qr`, { headers: anonHeaders });
    const r4 = await fetch(`${base}/api/rooms/${code}/qr`, { headers: anonHeaders });
    assert.equal(r1.status, 401);
    assert.equal(r2.status, 401);
    assert.equal(r3.status, 401);
    assert.equal(r4.status, 429, 'Repeated anonymous QR probes must be rate-limited');

    // 2. Signed-in Host B cannot probe Host A's room
    const crossHostRes = await fetch(`${base}/api/rooms/${code}/qr`, {
      headers: { cookie: cookieB, 'x-forwarded-for': '198.51.100.22' },
    });
    assert.equal(crossHostRes.status, 404);

    // 3. Owning Host A succeeds with 200 and gets QR data URL
    const ownerRes = await fetch(`${base}/api/rooms/${code}/qr`, {
      headers: { cookie: cookieA, 'x-forwarded-for': '198.51.100.33' },
    });
    assert.equal(ownerRes.status, 200);
    const body = await ownerRes.json();
    assert.equal(body.roomCode, code);
    assert.ok(body.qrDataUrl.startsWith('data:image/png;base64,'));
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
    if (origTrustProxy === undefined) delete process.env.TRUST_PROXY;
    else process.env.TRUST_PROXY = origTrustProxy;
    if (origPublicOrigin === undefined) delete process.env.PUBLIC_ORIGIN;
    else process.env.PUBLIC_ORIGIN = origPublicOrigin;
  }
});

test('Blind H4: disconnected lobby seats are pruned, per-IP join burst is capped, and Host KICK_SEAT removes players', () => {
  const ns = createFakeNamespace();
  const rm = createRoomManager({ namespace: ns });
  const host = ns.makeSocket('h4-host');
  const created = rm.createRoom({ hostSocket: host, hostUser: { id: 1, username: 'Coach' }, clientIp: '203.0.113.1' });
  const code = created.room.code;

  // 1. Per-IP burst cap: 12 human joins from one IP fill a full home Wi-Fi room cleanly; 25th rapid join across rooms hits RATE_LIMITED
  const floodSockets = [];
  for (let i = 1; i <= 8; i += 1) {
    const s = ns.makeSocket(`ip1-p${i}`);
    floodSockets.push(s);
    const j = rm.joinRoom({ socket: s, roomCode: code, name: `Guest${i}`, clientIp: '198.51.100.5' });
    assert.equal(j.ok, true, `Join #${i} from same IP should succeed`);
  }

  // Fill remaining 4 seats from a second IP to reach 12/12 capacity
  const ip2Sockets = [];
  for (let i = 1; i <= 4; i += 1) {
    const s = ns.makeSocket(`ip2-p${i}`);
    ip2Sockets.push(s);
    const j = rm.joinRoom({ socket: s, roomCode: code, name: `Other${i}`, clientIp: '198.51.100.6' });
    assert.equal(j.ok, true);
  }
  assert.equal(rm.getRoom(code).seats.size, 12);

  // Separate room verifies 12-player home Wi-Fi room works while >24 joins/min from one IP is still blocked
  const host2 = ns.makeSocket('h4-host-2');
  const code2 = rm.createRoom({ hostSocket: host2, hostUser: { id: 2, username: 'Coach2' }, clientIp: '203.0.113.2' }).room.code;
  for (let i = 9; i <= 20; i += 1) {
    const s = ns.makeSocket(`ip1-p${i}`);
    const j = rm.joinRoom({ socket: s, roomCode: code2, name: `Guest${i}`, clientIp: '198.51.100.5' });
    assert.equal(j.ok, true, `Home Wi-Fi join #${i} (<=24/min) should succeed`);
  }
  const host3 = ns.makeSocket('h4-host-3');
  const code3 = rm.createRoom({ hostSocket: host3, hostUser: { id: 3, username: 'Coach3' }, clientIp: '203.0.113.3' }).room.code;
  for (let i = 21; i <= 24; i += 1) {
    const s = ns.makeSocket(`ip1-p${i}`);
    const j = rm.joinRoom({ socket: s, roomCode: code3, name: `Guest${i}`, clientIp: '198.51.100.5' });
    assert.equal(j.ok, true, `Join #${i} (<=24/min) should succeed`);
  }
  const twentyFifth = rm.joinRoom({ socket: ns.makeSocket('ip1-p25'), roomCode: code3, name: 'Flood25', clientIp: '198.51.100.5' });
  assert.equal(twentyFifth.ok, false);
  assert.equal(twentyFifth.code, 'RATE_LIMITED');
  rm.closeRoom({ socketId: host2.id, roomCode: code2 });
  rm.closeRoom({ socketId: host3.id, roomCode: code3 });

  // 2. Disconnecting lobby seats immediately frees room capacity for a legitimate guest
  rm.handleDisconnect(floodSockets[0].id);
  rm.handleDisconnect(floodSockets[1].id);
  assert.equal(rm.getRoom(code).seats.size, 10, 'Disconnected lobby seats must be removed immediately');

  const realGuest = ns.makeSocket('real-guest');
  const realJoin = rm.joinRoom({ socket: realGuest, roomCode: code, name: 'Maya', clientIp: '203.0.113.99' });
  assert.equal(realJoin.ok, true, 'Legitimate guest must be able to join after flooders disconnect');

  // 3. Host KICK_SEAT removes seat in lobby, leaves Socket.IO room, and emits KICKED error
  const targetSock = ip2Sockets[0];
  const targetSeat = Array.from(rm.getRoom(code).seats.values()).find((s) => s.socketId === targetSock.id);
  assert.ok(targetSeat);

  // Non-host cannot kick
  const nonHostKick = rm.applyHostAction({
    socketId: realGuest.id,
    roomCode: code,
    action: { type: 'KICK_SEAT', seatId: targetSeat.seatId },
  });
  assert.equal(nonHostKick.ok, false);
  assert.equal(nonHostKick.code, 'FORBIDDEN');

  const hostKick = rm.applyHostAction({
    socketId: host.id,
    roomCode: code,
    action: { type: 'KICK_SEAT', seatId: targetSeat.seatId },
  });
  assert.equal(hostKick.ok, true);
  assert.equal(rm.getRoom(code).seats.has(targetSeat.seatId), false);
  assert.equal(targetSock.rooms.has(`arcade:${code}`), false);
  assert.equal(targetSock.emitted.some((e) => e.event === ARCADE_EVENTS.ERROR && e.payload.code === 'KICKED'), true);

  // 4. Mid-game disconnect preserves seat for rejoin, then RETURN_LOBBY prunes offline seats
  assert.equal(rm.startGame({ socketId: host.id, roomCode: code }).ok, true);
  rm.handleDisconnect(realGuest.id);
  assert.equal(rm.getRoom(code).seats.has(realJoin.seat.seatId), true, 'Mid-game disconnect must retain seat for rejoin');
  assert.equal(rm.getRoom(code).seats.get(realJoin.seat.seatId).connected, false);

  assert.equal(rm.applyHostAction({ socketId: host.id, roomCode: code, action: { type: 'RETURN_LOBBY' } }).ok, true);
  assert.equal(rm.getRoom(code).seats.has(realJoin.seat.seatId), false, 'RETURN_LOBBY must prune disconnected seats');
});

test('Blind M3: single host socket replaces its old room and per-host/device active rooms cap at MAX_ROOMS_PER_HOST', () => {
  const ns = createFakeNamespace();
  const rm = createRoomManager({ namespace: ns });

  // 1. One signed-in socket creating 5 rooms sequentially only keeps 1 active room (never leaks toward 25)
  const sameSock = ns.makeSocket('host-same');
  let lastCode = null;
  for (let i = 0; i < 5; i += 1) {
    const res = rm.createRoom({ hostSocket: sameSock, hostUser: { id: 42, username: 'Coach' }, clientIp: '203.0.113.42' });
    assert.equal(res.ok, true);
    lastCode = res.room.code;
  }
  assert.equal(rm.roomCount(), 1, 'Creating a new room on the same host socket must close the previous room');

  // Verify hostIp never leaks into public/mc state
  assert.equal(JSON.stringify(rm.buildPublicState(rm.getRoom(lastCode))).includes('203.0.113.42'), false);
  assert.equal(JSON.stringify(rm.buildMcState(rm.getRoom(lastCode))).includes('203.0.113.42'), false);

  // 2. Multiple sockets for same hostId cap at MAX_ROOMS_PER_HOST (2)
  const secondSock = ns.makeSocket('host-second');
  const thirdSock = ns.makeSocket('host-third');
  assert.equal(rm.createRoom({ hostSocket: secondSock, hostUser: { id: 42, username: 'Coach' }, clientIp: '203.0.113.42' }).ok, true);
  const blocked = rm.createRoom({ hostSocket: thirdSock, hostUser: { id: 42, username: 'Coach' }, clientIp: '203.0.113.42' });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, 'HOST_ROOM_LIMIT_REACHED');
  assert.equal(rm.roomCount(), MAX_ROOMS_PER_HOST);

  // 3. Anonymous LAN sockets from same IP also cap at MAX_ROOMS_PER_HOST (2)
  assert.equal(rm.createRoom({ hostSocket: ns.makeSocket('lan-1'), hostUser: { id: null, username: 'Local' }, clientIp: '127.0.0.1' }).ok, true);
  assert.equal(rm.createRoom({ hostSocket: ns.makeSocket('lan-2'), hostUser: { id: null, username: 'Local' }, clientIp: '127.0.0.1' }).ok, true);
  const lanBlocked = rm.createRoom({ hostSocket: ns.makeSocket('lan-3'), hostUser: { id: null, username: 'Local' }, clientIp: '127.0.0.1' });
  assert.equal(lanBlocked.ok, false);
  assert.equal(lanBlocked.code, 'HOST_ROOM_LIMIT_REACHED');
});

test('Blind H4 client: Host lobby renders kick button and emits KICK_SEAT, and kicked player returns to entry screen', async () => {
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
        textContent: '',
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

  const storage = new Map();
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
  vm.runInNewContext(src, {
    window: { ArcadeConfig: arcadeConfig, WyrRenderer: wyrRenderer, io: fakeIo, crypto: {} },
    document: { getElementById: getEl },
    location: { pathname: '/arcade', origin: 'http://localhost:3000' },
    sessionStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => { storage.set(k, String(v)); },
      removeItem: (k) => { storage.delete(k); },
    },
    navigator: { clipboard: { writeText: async () => {} } },
    fetch: async () => ({ ok: true, json: async () => ({ authenticated: false, cloudMode: false, inviteRequired: false, host: null, profiles: [] }) }),
    setTimeout: (fn) => ({ fn }),
    clearTimeout: () => {},
    encodeURIComponent,
    console,
    Date, Set, Map, Math, JSON, String, Number, Boolean, Array, Object,
  });

  const sock = sockets[0];
  getEl('createRoomForm').getListener('submit')({ preventDefault() {} });
  sock.emits[0].ack({ ok: true, roomCode: 'KICK', hostToken: 'tok1' });
  sock.fireServer(ARCADE_EVENTS.PUBLIC_STATE, {
    roomCode: 'KICK',
    status: 'LOBBY',
    topology: 'living_room',
    tier: 'adult_standard',
    modifier: 'classic',
    seats: [{ seatId: 'seat_bad', name: 'Spammer', emoji: '🦖', tier: 'adult_standard', connected: true, isBot: false }],
    game: null,
  });
  await Promise.resolve();
  await Promise.resolve();

  assert.ok(getEl('hostSeatsGrid').innerHTML.includes('data-kick-seat="seat_bad"'));

  sock.emits.length = 0;
  getEl('hostSeatsGrid').getListener('click')({
    target: { closest: () => ({ dataset: { kickSeat: 'seat_bad' } }) },
  });
  const kickEmit = sock.emits.find((e) => e.ev === ARCADE_EVENTS.HOST_ACTION);
  assert.equal(kickEmit.payload.roomCode, 'KICK');
  assert.equal(kickEmit.payload.action.type, 'KICK_SEAT');
  assert.equal(kickEmit.payload.action.seatId, 'seat_bad');

  // Player receiving KICKED error returns to entry screen and clears saved seat
  sock.fireServer(ARCADE_EVENTS.ROOM_JOINED, { roomCode: 'KICK', seatId: 'seat_bad', reconnectToken: 'r1', name: 'Spammer', emoji: '🦖', tier: 'adult_standard' });
  assert.equal(storage.has('arcade_seat'), true);
  sock.fireServer(ARCADE_EVENTS.ERROR, { code: 'KICKED', error: 'You were removed from the room by the Host.' });
  assert.equal(storage.has('arcade_seat'), false);
  assert.equal(getEl('entryScreen').classList.contains('hidden'), false);
});
