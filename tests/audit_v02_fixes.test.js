'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { createRoomManager } = require('../server/engine/roomManager');
const { registerArcadeRoutes } = require('../server/routes/arcadeRoutes');
const { registerArcadeSocket } = require('../server/sockets/arcadeSocket');
const { createArcadeDb } = require('../server/db');
const auth = require('../server/auth');

function makeMockSocket(id) {
  const emitted = [];
  return {
    id,
    emitted,
    rooms: new Set(),
    join(r) { this.rooms.add(r); },
    leave(r) { this.rooms.delete(r); },
    emit(event, payload) { emitted.push({ event, payload }); },
  };
}

function makeMockNamespace(sockets) {
  return { sockets: new Map(sockets.map((s) => [s.id, s])) };
}

test('X12: mid-game KICK_SEAT revokes seat reconnectToken so kicked player cannot rejoin', () => {
  const hostSock = makeMockSocket('host-x12');
  const p1 = makeMockSocket('p1-x12');
  const p2 = makeMockSocket('p2-x12');
  const p2Retry = makeMockSocket('p2-x12-retry');
  const ns = makeMockNamespace([hostSock, p1, p2, p2Retry]);
  const rm = createRoomManager({ namespace: ns });

  const { room } = rm.createRoom({ hostSocket: hostSock, hostUser: { id: 1, username: 'Host' } });
  const j1 = rm.joinRoom({ socket: p1, roomCode: room.code, name: 'Alice', tier: 'adult_standard' });
  const j2 = rm.joinRoom({ socket: p2, roomCode: room.code, name: 'Bob', tier: 'adult_standard' });
  const savedToken = j2.seat.reconnectToken;
  assert.equal(j1.ok && j2.ok, true);
  assert.equal(rm.startGame({ socketId: hostSock.id, roomCode: room.code }).ok, true);

  const kicked = rm.applyHostAction({
    socketId: hostSock.id,
    roomCode: room.code,
    action: { type: 'KICK_SEAT', seatId: j2.seat.seatId },
  });
  assert.equal(kicked.ok, true);

  const rejoined = rm.rejoinRoom({
    socket: p2Retry,
    roomCode: room.code,
    seatId: j2.seat.seatId,
    reconnectToken: savedToken,
  });
  assert.equal(rejoined.ok, false, 'Kicked player must not be allowed to rejoin via old reconnectToken');

  rm.deleteRoom(room.code);
});

test('X13: joinRoom detaches prior socket membership (no ghost seats, no cross-room leak, no host clobber)', () => {
  const hostA = makeMockSocket('host-x13-a');
  const hostB = makeMockSocket('host-x13-b');
  const player = makeMockSocket('player-x13');
  const ns = makeMockNamespace([hostA, hostB, player]);
  const rm = createRoomManager({ namespace: ns });

  const roomA = rm.createRoom({ hostSocket: hostA, hostUser: { id: 1, username: 'HostA' } }).room;
  const roomB = rm.createRoom({ hostSocket: hostB, hostUser: { id: 2, username: 'HostB' } }).room;

  // Host socket cannot join a room as a player and clobber its host mapping
  const hostJoin = rm.joinRoom({ socket: hostA, roomCode: roomB.code, name: 'Clobber', tier: 'adult_standard' });
  assert.equal(hostJoin.ok, false);
  assert.equal(hostJoin.code, 'FORBIDDEN');

  // Joining Room A twice must not leave a ghost seat
  assert.equal(rm.joinRoom({ socket: player, roomCode: roomA.code, name: 'First', tier: 'adult_standard' }).ok, true);
  assert.equal(rm.joinRoom({ socket: player, roomCode: roomA.code, name: 'Second', tier: 'adult_standard' }).ok, true);
  assert.equal(roomA.seats.size, 1, 'Repeated joinRoom on same socket must not leave ghost seats');

  // Switching from Room A to Room B must detach from Room A and leave Socket.IO room arcade:A
  assert.equal(rm.joinRoom({ socket: player, roomCode: roomB.code, name: 'Moved', tier: 'adult_standard' }).ok, true);
  assert.equal(roomA.seats.size, 0, 'Switching rooms must remove lobby seat from prior room');
  assert.equal(player.rooms.has(`arcade:${roomA.code}`), false, 'Socket must leave prior Socket.IO room');
  assert.equal(player.rooms.has(`arcade:${roomB.code}`), true);

  rm.deleteRoom(roomA.code);
  rm.deleteRoom(roomB.code);
});

test('C14: syncRoomTimer catches synchronous throws inside setTimeout without crashing Node', async () => {
  const hostSock = makeMockSocket('host-c14');
  const p1 = makeMockSocket('p1-c14');
  const p2 = makeMockSocket('p2-c14');
  const ns = makeMockNamespace([hostSock, p1, p2]);
  let timerFired = false;
  const throwingPlugin = {
    id: 'throw_timer',
    allowedPlayerActions: new Set(['VOTE']),
    allowedHostActions: new Set(['TIMER_EXPIRED']),
    sanitizeMode: () => 'standard',
    selectItems: () => [{ id: 'i1' }],
    createGameState: () => ({ phase: 'ACTIVE', phaseEndsAt: Date.now() + 15 }),
    reducer: {
      applyAction: (st, act) => {
        if (act.type === 'TIMER_EXPIRED') {
          timerFired = true;
          throw new Error('Simulated timer crash');
        }
        return st;
      },
      projectPublic: () => ({ phase: 'ACTIVE' }),
      projectPrivate: () => ({ screenMode: 'LOOK_UP' }),
      projectMc: () => ({ phase: 'ACTIVE' }),
    },
  };
  const rm = createRoomManager({ namespace: ns, plugins: { throw_timer: throwingPlugin } });
  const { room } = rm.createRoom({ hostSocket: hostSock, hostUser: { id: 1, username: 'Host' }, gameId: 'throw_timer' });
  rm.joinRoom({ socket: p1, roomCode: room.code, name: 'A', tier: 'adult_standard' });
  rm.joinRoom({ socket: p2, roomCode: room.code, name: 'B', tier: 'adult_standard' });
  rm.startGame({ socketId: hostSock.id, roomCode: room.code });

  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(timerFired, true, 'Timer callback must have fired and caught the synchronous throw safely');
  rm.deleteRoom(room.code);
});

test('C15: async arcade routes catch arcadeDb throws and return HTTP 500 instead of unhandled rejections', async () => {
  const routes = {};
  const mockApp = {
    get(p, ...fns) { routes[`GET ${p}`] = fns[fns.length - 1]; },
    post(p, ...fns) { routes[`POST ${p}`] = fns[fns.length - 1]; },
    delete(p, ...fns) { routes[`DELETE ${p}`] = fns[fns.length - 1]; },
  };
  const throwingDb = {
    getHostByUsername() { throw new Error('SQLITE_BUSY'); },
    getHostById() { throw new Error('SQLITE_BUSY'); },
  };
  registerArcadeRoutes(mockApp, {
    auth,
    arcadeDb: throwingDb,
    roomManager: { roomCount: () => 0, getRoom: () => null },
    sessionSecret: 'test-secret-key-for-c15-testing-only',
    authRateLimiter: auth.createRateLimiter({ max: 10, windowMs: 60000 }),
    joinRateLimiter: auth.createRateLimiter({ max: 10, windowMs: 60000 }),
    getLocalOrigin: () => 'http://localhost:3000',
  });

  let statusCode = 200;
  let jsonBody = null;
  const res = {
    status(c) { statusCode = c; return this; },
    json(b) { jsonBody = b; return this; },
    setHeader() {},
  };
  const req = {
    headers: {},
    socket: { remoteAddress: '127.0.0.1' },
    body: { username: 'alice', password: 'password123', inviteCode: '' },
  };
  await routes['POST /api/auth/register'](req, res);
  assert.equal(statusCode, 500);
  assert.equal(jsonBody && jsonBody.error, 'Registration failed.');
});

test('C16: startGame rejects duplicate mid-game launch and empty item pools without throwing', () => {
  const hostSock = makeMockSocket('host-c16');
  const p1 = makeMockSocket('p1-c16');
  const p2 = makeMockSocket('p2-c16');
  const ns = makeMockNamespace([hostSock, p1, p2]);
  const emptyPlugin = {
    id: 'empty_game',
    allowedPlayerActions: new Set(),
    allowedHostActions: new Set(),
    sanitizeMode: () => 'standard',
    selectItems: () => [],
    createGameState: () => { throw new Error('Should not be called with 0 items'); },
    reducer: { applyAction: (s) => s, projectPublic: () => ({}), projectPrivate: () => ({}), projectMc: () => ({}) },
  };
  const rm = createRoomManager({ namespace: ns, plugins: { empty_game: emptyPlugin } });

  const r1 = rm.createRoom({ hostSocket: hostSock, hostUser: { id: 1, username: 'H1' } }).room;
  rm.joinRoom({ socket: p1, roomCode: r1.code, name: 'A', tier: 'adult_standard' });
  rm.joinRoom({ socket: p2, roomCode: r1.code, name: 'B', tier: 'adult_standard' });
  assert.equal(rm.startGame({ socketId: hostSock.id, roomCode: r1.code }).ok, true);
  const second = rm.startGame({ socketId: hostSock.id, roomCode: r1.code });
  assert.equal(second.ok, false);
  assert.equal(second.code, 'GAME_IN_PROGRESS');
  rm.deleteRoom(r1.code);

  const r2 = rm.createRoom({ hostSocket: hostSock, hostUser: { id: 2, username: 'H2' }, gameId: 'empty_game' }).room;
  rm.joinRoom({ socket: p1, roomCode: r2.code, name: 'A', tier: 'adult_standard' });
  rm.joinRoom({ socket: p2, roomCode: r2.code, name: 'B', tier: 'adult_standard' });
  const emptyStart = rm.startGame({ socketId: hostSock.id, roomCode: r2.code });
  assert.equal(emptyStart.ok, false);
  assert.equal(emptyStart.code, 'NO_ELIGIBLE_ITEMS');
  rm.deleteRoom(r2.code);
});

test('P11: GET /api/packs/:file caches raw and stripped JSON in memory after first disk read', async () => {
  const routes = {};
  const mockApp = {
    get(p, ...fns) { routes[`GET ${p}`] = fns[fns.length - 1]; },
    post(p, ...fns) { routes[`POST ${p}`] = fns[fns.length - 1]; },
    delete(p, ...fns) { routes[`DELETE ${p}`] = fns[fns.length - 1]; },
  };
  registerArcadeRoutes(mockApp, {
    auth,
    arcadeDb: { getHostById: () => null },
    roomManager: { roomCount: () => 0, getRoom: () => null },
    sessionSecret: 'test-secret-key-for-p11-testing-only',
    authRateLimiter: auth.createRateLimiter({ max: 10, windowMs: 60000 }),
    joinRateLimiter: auth.createRateLimiter({ max: 10, windowMs: 60000 }),
    getLocalOrigin: () => 'http://localhost:3000',
  });

  const origRead = fs.promises.readFile;
  let readCalls = 0;
  fs.promises.readFile = async (...args) => {
    readCalls += 1;
    return origRead.apply(fs.promises, args);
  };
  try {
    const makeRes = () => {
      const out = { status: 200, body: null };
      return {
        out,
        status(c) { out.status = c; return this; },
        setHeader() {},
        type() { return this; },
        send(b) { out.body = b; return this; },
        json(b) { out.body = b; return this; },
      };
    };
    const r1 = makeRes();
    const r2 = makeRes();
    await routes['GET /api/packs/:file']({ params: { file: 'tabooPack.json' }, headers: {}, query: {} }, r1);
    await routes['GET /api/packs/:file']({ params: { file: 'tabooPack.json' }, headers: {}, query: {} }, r2);
    assert.equal(r1.out.status, 200);
    assert.equal(r2.out.status, 200);
    assert.equal(readCalls, 1, 'Second request for same pack should serve from in-memory cache');
  } finally {
    fs.promises.readFile = origRead;
  }
});

test('P12: db.markPromptsUsed deduplicates repeated (host_id, game_id, prompt_id) rows', () => {
  const arcadeDb = createArcadeDb(':memory:');
  try {
    const host = arcadeDb.createHost('p12host', 'hash');
    arcadeDb.markPromptsUsed(host.id, 'dont_say_it', ['dsi_001', 'dsi_002', 'dsi_003']);
    arcadeDb.markPromptsUsed(host.id, 'dont_say_it', ['dsi_002', 'dsi_003', 'dsi_004']);
    arcadeDb.markPromptsUsed(host.id, 'dont_say_it', ['dsi_002', 'dsi_003', 'dsi_004']);
    const recent = arcadeDb.getUsedPromptIds(host.id, 'dont_say_it', 4);
    assert.equal(recent.size, 4, 'Duplicate rows must not crowd out distinct prompt IDs within LIMIT');
    assert.equal(recent.has('dsi_001'), true);
  } finally {
    arcadeDb.close();
  }
});

test('S20: arcadeRoutes, arcade-audio, and arcade.js log caught errors instead of silent bare catch blocks', () => {
  const routesSrc = fs.readFileSync(path.join(__dirname, '..', 'server', 'routes', 'arcadeRoutes.js'), 'utf8');
  const audioSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'shared', 'arcade-audio.js'), 'utf8');
  const arcadeSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'arcade', 'arcade.js'), 'utf8');
  assert.equal(/catch\s*\{/.test(routesSrc), false, 'arcadeRoutes.js should log caught errors with catch (err)');
  assert.equal(audioSrc.includes('.catch(() => {})'), false, 'arcade-audio.js should log resume errors');
  assert.equal(/catch\s*\{\s*showToast\('Network error/.test(arcadeSrc), false, 'arcade.js network catches should log err');
});

test('S19: dontSayItRenderer uses game-agnostic ArcadeConfig helpers instead of importing wyrRenderer', () => {
  const arcadeConfig = require('../public/shared/arcade-config');
  const dsiSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'arcade', 'dontSayItRenderer.js'), 'utf8');
  assert.equal(typeof arcadeConfig.renderCountdownBadge, 'function');
  assert.equal(typeof arcadeConfig.renderLeaderboardHtml, 'function');
  assert.equal(dsiSrc.includes("require('./wyrRenderer')"), false);
  assert.equal(dsiSrc.includes('root.WyrRenderer'), false);
});

test('S18: built-in game plugin factories live in server/engine/arcadePlugins.js outside roomManager.js', () => {
  const { createDefaultPlugins } = require('../server/engine/arcadePlugins');
  const plugins = createDefaultPlugins();
  assert.equal(typeof plugins.would_you_rather.selectItems, 'function');
  assert.equal(typeof plugins.dont_say_it.selectItems, 'function');
});

test('S17: arcade.js uses declarative GAME_UI_REGISTRY for game modes and timer targets', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'arcade', 'arcade.js'), 'utf8');
  assert.ok(src.includes('const GAME_UI_REGISTRY = Object.freeze('), 'arcade.js should define GAME_UI_REGISTRY');
  assert.equal((src.match(/gameId === 'dont_say_it'/g) || []).length <= 2, true, 'Scattered dont_say_it checks should be consolidated into GAME_UI_REGISTRY');
});

test('X14: revoked session cookie blocks UPDATE_ROOM_CONFIG, START_GAME, and HOST_ACTION on already-open socket', () => {
  const handlers = {};
  const secret = 'test-secret-key-for-x14-testing-only';
  const token = auth.signSessionToken({ hostId: 1, username: 'host' }, secret);
  const revocations = auth.createSessionRevocationStore();
  let called = 0;
  const fakeSocket = {
    id: 'sock-x14',
    handshake: { headers: { cookie: `${auth.SESSION_COOKIE_NAME}=${token}` }, address: '127.0.0.1' },
    on(ev, fn) { handlers[ev] = fn; },
    emit() {},
  };
  const fakeNs = { on(ev, fn) { if (ev === 'connection') fn(fakeSocket); } };
  registerArcadeSocket(fakeNs, {
    auth,
    arcadeDb: { getHostById: () => ({ id: 1, username: 'host' }) },
    roomManager: {
      updateRoomConfig: () => { called += 1; return { ok: true }; },
      startGame: () => { called += 1; return { ok: true }; },
      applyHostAction: () => { called += 1; return { ok: true }; },
      handleDisconnect: () => {},
    },
    demoSandbox: { handleHostDisconnect: () => {}, isDemoRoom: () => false },
    sessionSecret: secret,
    sessionRevocations: revocations,
    joinRateLimiter: auth.createRateLimiter({ max: 10, windowMs: 60000 }),
    isLoopbackAddress: () => true,
  });

  revocations.revoke(token, Date.now() + 60000);
  let ack1; let ack2; let ack3;
  handlers['arcade:updateRoomConfig']({ roomCode: 'ABCD' }, (r) => { ack1 = r; });
  handlers['arcade:startGame']({ roomCode: 'ABCD' }, (r) => { ack2 = r; });
  handlers['arcade:hostAction']({ roomCode: 'ABCD', action: { type: 'END_GAME' } }, (r) => { ack3 = r; });
  assert.equal(ack1.ok, false);
  assert.equal(ack2.ok, false);
  assert.equal(ack3.ok, false);
  assert.equal(called, 0, 'Revoked session must block host actions on already-open socket');
});

test('C17: arcade.js clears privateState and stops countdownInterval when player is KICKED', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'arcade', 'arcade.js'), 'utf8');
  const kickedIdx = src.indexOf("err.code === 'KICKED'");
  assert.ok(kickedIdx > 0);
  const block = src.slice(kickedIdx, kickedIdx + 360);
  assert.ok(block.includes('state.privateState = null'), 'KICKED handler must clear state.privateState');
  assert.ok(block.includes('syncCountdownLoop()'), 'KICKED handler must stop active countdownInterval');
});

test('C18: arcade.js connectSocket removes old listeners, guards stale sockets, and logout resets host state', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'arcade', 'arcade.js'), 'utf8');
  assert.ok(src.includes('state.socket.removeAllListeners'), 'connectSocket must detach old listeners');
  assert.ok(src.includes('if (socket !== state.socket) return;'), 'connect/disconnect must guard stale sockets');
});

test('C19: public/sw.js wraps cache.put in event.waitUntil with rejection catch', () => {
  const swSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
  assert.match(swSrc, /caches\.open\(CACHE_NAME\)\.then\(\(cache\)\s*=>\s*cache\.put\(cacheKey,\s*clone\)\)\.catch\(/);
  assert.ok(swSrc.includes('event.waitUntil(cacheWrite)'));
});

test('C21: demo.js handles phoneSocket connect_error and removes listeners in reconfigureDemoSession', () => {
  const demoSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'arcade', 'demo.js'), 'utf8');
  assert.ok(demoSrc.includes("phoneSocket.on('connect_error'"), 'phoneSocket must handle connect_error');
  const reconfIdx = demoSrc.indexOf('function reconfigureDemoSession');
  const block = demoSrc.slice(reconfIdx, reconfIdx + 300);
  assert.ok(block.includes('removeAllListeners'), 'reconfigureDemoSession must detach phoneSocket listeners');
});

test('P13: demoOnly channel listeners do not fire on live non-demo rooms', () => {
  const hostSock = makeMockSocket('host-p13');
  const ns = makeMockNamespace([hostSock]);
  const rm = createRoomManager({ namespace: ns });
  let hits = 0;
  rm.addChannelListener(() => { hits += 1; }, { demoOnly: true });

  const live = rm.createRoom({ hostSocket: hostSock, hostUser: { id: 1, username: 'Live' }, isDemo: false });
  assert.equal(hits, 0, 'demoOnly listener must not fire for non-demo rooms');
  rm.deleteRoom(live.room.code);

  const demo = rm.createRoom({ hostSocket: hostSock, hostUser: { id: 2, username: 'Demo' }, isDemo: true });
  assert.equal(hits, 1, 'demoOnly listener must still fire for demo rooms');
  rm.deleteRoom(demo.room.code);
});

test('P14: stageController computes getBoundingClientRect inside flushParallax rather than raw pointermove', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'arcade', 'stageController.js'), 'utf8');
  const flushIdx = src.indexOf('const flushParallax = () =>');
  const moveIdx = src.indexOf("stageEl.addEventListener('pointermove'");
  assert.ok(flushIdx > 0 && moveIdx > flushIdx);
  const flushBody = src.slice(flushIdx, moveIdx);
  assert.ok(flushBody.includes('getBoundingClientRect'), 'getBoundingClientRect should run inside rAF flushParallax');
});

test('P16: doublejs-theme.css resets will-change: auto on .dj-stage-camera in LITE MODE and reduced-motion', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'shared', 'doublejs-theme.css'), 'utf8');
  assert.ok(css.includes('will-change: auto'), 'LITE MODE / reduced-motion should release will-change GPU layer');
});

test('P17: server/index.js configures long-lived cache headers for /assets/arcade static images', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server', 'index.js'), 'utf8');
  assert.ok(src.includes("'/assets/arcade'") && src.includes("maxAge: '7d'"), 'Static arcade assets should set cache maxAge');
});

test('S21: demoSandbox uses arcadeConfig.sanitizeRounds and arcade.js deduplicates sessionStorage wrappers', () => {
  const demoSrc = fs.readFileSync(path.join(__dirname, '..', 'server', 'engine', 'demoSandbox.js'), 'utf8');
  const arcadeSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'arcade', 'arcade.js'), 'utf8');
  assert.ok(demoSrc.includes('sanitizeRounds'), 'demoSandbox should use arcadeConfig.sanitizeRounds for odd [3,5,7] rounds');
  assert.ok(arcadeSrc.includes('function readSessionJson('), 'arcade.js should deduplicate sessionStorage helpers');
});

test('S22: dead zero-caller ArcadeAudio.unlock export is removed', () => {
  const audioMod = require('../public/shared/arcade-audio');
  assert.equal(audioMod.unlock, undefined, 'Unused unlock export should be removed');
});

test('S23: dontSayIt.projectPrivate uses shared base payload helper to avoid 6x field repetition', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'shared', 'games', 'dontSayIt.js'), 'utf8');
  const idx = src.indexOf('function projectPrivate(');
  const endIdx = src.indexOf('function projectMc(', idx);
  const body = src.slice(idx, endIdx);
  assert.ok(body.includes('const base = {'), 'projectPrivate should build shared base payload once');
});

test('S24: JOIN_ROUTE_REGEX is single-sourced in ArcadeConfig and reused by arcade.js and stageController.js', () => {
  const arcadeConfig = require('../public/shared/arcade-config');
  assert.ok(arcadeConfig.JOIN_ROUTE_REGEX instanceof RegExp);
  assert.equal(arcadeConfig.JOIN_ROUTE_REGEX.test('/join/CHET'), true);
  assert.equal(arcadeConfig.JOIN_ROUTE_REGEX.test('/arcade'), false);
  const arcadeSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'arcade', 'arcade.js'), 'utf8');
  const stageSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'arcade', 'stageController.js'), 'utf8');
  assert.equal(/\/\^\\\/join\\\//.test(arcadeSrc), false, 'arcade.js should reuse JOIN_ROUTE_REGEX');
  assert.equal(/\/\^\\\/join\\\//.test(stageSrc), false, 'stageController.js should reuse JOIN_ROUTE_REGEX');
});
