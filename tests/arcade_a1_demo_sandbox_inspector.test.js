'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { createRoomManager } = require('../server/engine/roomManager');
const { createDemoSandbox, INSPECTOR_EVENT } = require('../server/engine/demoSandbox');
const auth = require('../server/auth');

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
      eventsOf(event) {
        return emitted.filter((e) => e.event === event).map((e) => e.payload);
      },
    };
    sockets.set(id, sock);
    return sock;
  }
  return { sockets, makeSocket };
}

test('A1 DemoSandbox: spawns 3 bots, runs automated votes, streams 3-channel inspector with zero vote leaks', async () => {
  const ns = createFakeNamespace();
  let sandbox = null;
  const rm = createRoomManager({
    namespace: ns,
    onChannelEmit: (snap) => { if (sandbox) sandbox.onChannelEmit(snap); },
  });
  sandbox = createDemoSandbox({ roomManager: rm, namespace: ns, botDelayScale: 0.02 });

  const tvSock = ns.makeSocket('demo-tv');
  const phoneSock = ns.makeSocket('demo-phone');

  const session = sandbox.createDemoSession({
    hostSocket: tvSock,
    topology: 'living_room',
    mode: 'split_vote',
    totalRounds: 3,
  });
  assert.equal(session.ok, true);
  assert.equal(session.botSeatIds.length, 3);

  const room = rm.getRoom(session.roomCode);
  assert.equal(room.isDemo, true);
  assert.equal(room.modifier, 'weird_wild', 'Public /demo must never enable spicy_18');

  // Human reviewer joins and binds to inspector
  const join = rm.joinRoom({ socket: phoneSock, roomCode: session.roomCode, name: 'You', emoji: '⚡', tier: 'adult_standard' });
  assert.equal(join.ok, true);
  sandbox.bindHumanSeat(session.roomCode, join.seat.seatId);

  // Start game -> bots auto-schedule and lock in votes
  assert.equal(rm.startGame({ socketId: tvSock.id, roomCode: session.roomCode }).ok, true);

  // Wait briefly for accelerated bots (delayScale=0.02 -> ~40ms) to lock in their 3 votes
  await new Promise((r) => setTimeout(r, 90));

  const midRoom = rm.getRoom(session.roomCode);
  assert.equal(midRoom.gameState.phase, 'PROMPT_VOTE', 'Game waits for human reviewer vote after 3 bots lock in');
  assert.equal(Object.keys(midRoom.gameState.votes).length, 3);

  // Verify inspector emitted security assertions with 0 leaked votes in publicBoardState
  const inspectorEventsMid = tvSock.eventsOf(INSPECTOR_EVENT);
  assert.ok(inspectorEventsMid.length > 0);
  const latestMid = inspectorEventsMid[inspectorEventsMid.length - 1];
  assert.equal(latestMid.securityAssertions.zeroUnrevealedVotesInPublic, true);
  assert.equal(latestMid.privatePlayerState.screenMode, 'INPUT');

  // Human reviewer submits vote -> phone locks to LOOK_UP and room auto-reveals!
  rm.applyPlayerAction({ socketId: phoneSock.id, roomCode: session.roomCode, action: { type: 'VOTE', choice: 'A' } });
  const inspectorEventsReveal = tvSock.eventsOf(INSPECTOR_EVENT);
  const latestReveal = inspectorEventsReveal[inspectorEventsReveal.length - 1];

  assert.equal(latestReveal.phase, 'REVEAL_DEBATE');
  assert.equal(latestReveal.securityAssertions.lookUpLockActive, true);
  assert.equal(latestReveal.publicBoardState.game.reveal.pctA + latestReveal.publicBoardState.game.reveal.pctB, 100);
  assert.equal(latestReveal.mcControlState.game.canAdvance, true);

  sandbox.handleHostDisconnect(tvSock.id);
  assert.equal(sandbox.isDemoRoom(session.roomCode), false);
});

test('A1 DemoSandbox: rate limits excessive demo session creation per IP', () => {
  const ns = createFakeNamespace();
  const rm = createRoomManager({ namespace: ns });
  const limiter = auth.createRateLimiter({ max: 2, windowMs: 60_000 });
  const sandbox = createDemoSandbox({ roomManager: rm, namespace: ns, rateLimiter: limiter });

  const s1 = ns.makeSocket('s1');
  const s2 = ns.makeSocket('s2');
  const s3 = ns.makeSocket('s3');

  assert.equal(sandbox.createDemoSession({ hostSocket: s1, clientIp: '9.9.9.9' }).ok, true);
  assert.equal(sandbox.createDemoSession({ hostSocket: s2, clientIp: '9.9.9.9' }).ok, true);
  const blocked = sandbox.createDemoSession({ hostSocket: s3, clientIp: '9.9.9.9' });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, 'RATE_LIMITED');
});

test('A1 Demo UI: demo.html has TV bezel, Phone bezel, LOOK UP screen, and 3-channel inspector with zero inline scripts', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'arcade', 'demo.html'), 'utf8');
  assert.equal(html.includes('id="inspectorDrawer"'), true);
  assert.equal(html.includes('id="jsonPublic"'), true);
  assert.equal(html.includes('id="jsonPrivate"'), true);
  assert.equal(html.includes('id="jsonMc"'), true);
  assert.equal(html.includes('id="demoPhoneLookUp"'), true);
  assert.equal(/onclick=|onchange=|onsubmit=/i.test(html), false, 'demo.html must stay 100% CSP script-src self compliant');
});

test('C2: disconnecting a /demo host frees the roomManager slot, caps demo rooms, and blocks extra external joiners', () => {
  const ns = createFakeNamespace();
  const rm = createRoomManager({ namespace: ns });
  const sandbox = createDemoSandbox({ roomManager: rm, namespace: ns, maxDemoRooms: 2 });

  const tv1 = ns.makeSocket('c2-tv-1');
  const phone1 = ns.makeSocket('c2-phone-1');
  const intruder = ns.makeSocket('c2-intruder');

  const s1 = sandbox.createDemoSession({ hostSocket: tv1 });
  assert.equal(s1.ok, true);
  assert.equal(rm.roomCount(), 1);

  // First human seat binds cleanly
  const firstJoin = rm.joinRoom({ socket: phone1, roomCode: s1.roomCode, name: 'You' });
  assert.equal(firstJoin.ok, true);
  assert.equal(sandbox.bindHumanSeat(s1.roomCode, firstJoin.seat.seatId), true);

  // Second external joiner on the same demo room must be rejected & cannot overwrite humanSeatId
  const secondJoin = rm.joinRoom({ socket: intruder, roomCode: s1.roomCode, name: 'Intruder' });
  assert.equal(secondJoin.ok, false);
  assert.equal(secondJoin.code, 'DEMO_ROOM_LOCKED');
  assert.equal(sandbox.bindHumanSeat(s1.roomCode, 'seat_hijack'), false);

  // Disconnecting the demo host must immediately delete the room from roomManager
  sandbox.handleHostDisconnect(tv1.id);
  assert.equal(sandbox.isDemoRoom(s1.roomCode), false);
  assert.equal(rm.getRoom(s1.roomCode), null);
  assert.equal(rm.roomCount(), 0);

  // Separate demo room cap prevents demo traffic from exhausting MAX_ROOMS = 25 for real Hosts
  const tv2 = ns.makeSocket('c2-tv-2');
  const tv3 = ns.makeSocket('c2-tv-3');
  const tv4 = ns.makeSocket('c2-tv-4');
  assert.equal(sandbox.createDemoSession({ hostSocket: tv2 }).ok, true);
  assert.equal(sandbox.createDemoSession({ hostSocket: tv3 }).ok, true);
  const capped = sandbox.createDemoSession({ hostSocket: tv4 });
  assert.equal(capped.ok, false);
  assert.equal(capped.code, 'MAX_DEMO_ROOMS_REACHED');

  // Authenticated Host can still create a real room even when demo cap is full
  const realHost = ns.makeSocket('c2-real-host');
  const realRoom = rm.createRoom({ hostSocket: realHost, hostUser: { id: 1, username: 'Host' } });
  assert.equal(realRoom.ok, true);

  // Idle demo rooms expire after 10 minutes while real Host rooms stay alive for 2 hours
  const s2 = sandbox.createDemoSession({ hostSocket: ns.makeSocket('c2-tv-ttl') });
  assert.equal(s2.ok, false, 'Still capped until idle demo rooms expire');
  rm.pruneExpiredRooms(Date.now() + 11 * 60 * 1000);
  assert.equal(rm.roomCount(), 1, 'Expired demo rooms pruned after 11m; real Host room stays alive');
  assert.ok(rm.getRoom(realRoom.room.code), 'Real Host room survives 11m idle');
  const sAfterPrune = sandbox.createDemoSession({ hostSocket: ns.makeSocket('c2-tv-after') });
  assert.equal(sAfterPrune.ok, true, 'Demo slots reopen once expired demo rooms are pruned');
});

test('C5: demo.js guards reconnects/restarts against duplicate sockets or joins and surfaces { ok: false } errors', () => {
  const vm = require('node:vm');
  const EventEmitter = require('node:events');
  const arcadeConfig = require('../public/shared/arcade-config');
  const wyrRenderer = require('../public/arcade/wyrRenderer');
  const demoSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'arcade', 'demo.js'), 'utf8');

  const elements = new Map();
  function getEl(id) {
    if (!elements.has(id)) {
      const classes = new Set();
      const listeners = new Map();
      elements.set(id, {
        id,
        value: id === 'demoTopologySelect' ? 'living_room' : 'split_vote',
        textContent: '',
        innerHTML: '',
        style: {},
        className: '',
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
        setAttribute() {},
        addEventListener(ev, fn) { listeners.set(ev, fn); },
        trigger(ev) { const fn = listeners.get(ev); if (fn) fn(); },
      });
    }
    return elements.get(id);
  }

  const createdSockets = [];
  function fakeIo() {
    const sock = new EventEmitter();
    sock.disconnected = false;
    sock.emits = [];
    sock.disconnect = () => { sock.disconnected = true; };
    const origEmit = sock.emit.bind(sock);
    sock.emit = (ev, payload, ack) => {
      sock.emits.push({ ev, payload, ack });
    };
    sock.fireServer = (ev, ...args) => origEmit(ev, ...args);
    createdSockets.push(sock);
    return sock;
  }

  const sandboxCtx = {
    window: { ArcadeConfig: arcadeConfig, WyrRenderer: wyrRenderer, io: fakeIo },
    document: { getElementById: getEl },
    console,
    Date,
    Set,
    Map,
    JSON,
    String,
  };
  vm.runInNewContext(demoSrc, sandboxCtx);

  // Initial launch creates 1 tvSocket
  assert.equal(createdSockets.length, 1);
  const tv1 = createdSockets[0];
  tv1.fireServer('connect');
  const startEmit1 = tv1.emits.find((e) => e.ev === 'arcade:startDemo');
  assert.ok(startEmit1);

  // 1. Reconnect blip on tv1 must NOT emit a second startDemo or open a second phoneSocket
  tv1.fireServer('connect');
  assert.equal(
    tv1.emits.filter((e) => e.ev === 'arcade:startDemo').length,
    1,
    'Reconnect on tvSocket must not re-emit arcade:startDemo'
  );

  // 2. Restarting before startDemo ack arrives invalidates stale callback (no leaked phoneSocket)
  getEl('demoRestartBtn').trigger('click');
  assert.equal(tv1.disconnected, true);
  assert.equal(createdSockets.length, 2);
  startEmit1.ack({ ok: true, roomCode: 'STAL' });
  assert.equal(createdSockets.length, 2, 'Stale startDemo ack must not open a leaked phoneSocket');

  // 3. Reconnect blip on phoneSocket must NOT emit duplicate arcade:joinRoom
  const tv2 = createdSockets[1];
  tv2.fireServer('connect');
  const startEmit2 = tv2.emits.find((e) => e.ev === 'arcade:startDemo');
  startEmit2.ack({ ok: true, roomCode: 'LIVE' });
  assert.equal(createdSockets.length, 3);
  const phone2 = createdSockets[2];
  phone2.fireServer('connect');
  phone2.fireServer('connect');
  assert.equal(
    phone2.emits.filter((e) => e.ev === arcadeConfig.ARCADE_EVENTS.JOIN_ROOM).length,
    1,
    'Reconnect on phoneSocket must not emit duplicate arcade:joinRoom'
  );

  // 4. { ok: false } from startDemo must surface an error message instead of hanging silently
  getEl('demoRestartBtn').trigger('click');
  const tv3 = createdSockets[3];
  tv3.fireServer('connect');
  const startEmit3 = tv3.emits.find((e) => e.ev === 'arcade:startDemo');
  startEmit3.ack({ ok: false, code: 'RATE_LIMITED', error: 'Demo sandbox rate limit reached.' });
  assert.equal(getEl('demoPhoneStatus').classList.contains('hidden'), false, 'Status card must become visible on error');
  assert.equal(getEl('demoPhoneStatusBody').textContent.includes('rate limit'), true, 'Error text must be surfaced to user');
});

test('P4: demoSandbox avoids JSON.stringify on channel emits and roomManager broadcasts PUBLIC_STATE once via Socket.IO room when supported', () => {
  const broadcastEmits = [];
  const joinedRooms = new Map();
  const sockets = new Map();
  const ns = {
    sockets,
    to(roomChannel) {
      return {
        emit(event, payload) {
          broadcastEmits.push({ roomChannel, event, payload });
        },
      };
    },
    makeSocket(id) {
      const emitted = [];
      const sock = {
        id,
        emitted,
        join(roomChannel) {
          if (!joinedRooms.has(id)) joinedRooms.set(id, new Set());
          joinedRooms.get(id).add(roomChannel);
        },
        leave(roomChannel) {
          if (joinedRooms.has(id)) joinedRooms.get(id).delete(roomChannel);
        },
        emit(event, payload) { emitted.push({ event, payload }); },
      };
      sockets.set(id, sock);
      return sock;
    },
  };

  let sandbox = null;
  const rm = createRoomManager({
    namespace: ns,
    onChannelEmit: (snap) => { if (sandbox) sandbox.onChannelEmit(snap); },
  });
  sandbox = createDemoSandbox({ roomManager: rm, namespace: ns, botDelayScale: 50 });

  const tv = ns.makeSocket('p4-tv');
  const p1 = ns.makeSocket('p4-p1');
  const origStringify = JSON.stringify;
  let stringifyCalls = 0;
  JSON.stringify = function (...args) {
    stringifyCalls += 1;
    return origStringify.apply(this, args);
  };
  try {
    const sess = sandbox.createDemoSession({ hostSocket: tv });
    assert.equal(sess.ok, true);
    const join = rm.joinRoom({ socket: p1, roomCode: sess.roomCode, name: 'You' });
    assert.equal(join.ok, true);
    sandbox.bindHumanSeat(sess.roomCode, join.seat.seatId);
    rm.startGame({ socketId: tv.id, roomCode: sess.roomCode });
    assert.equal(stringifyCalls, 0, 'Channel emit path must not call JSON.stringify');
  } finally {
    JSON.stringify = origStringify;
    sandbox.handleHostDisconnect(tv.id);
  }

  assert.ok(broadcastEmits.length > 0, 'PUBLIC_STATE must broadcast via namespace.to(roomChannel) when available');
  assert.equal(
    p1.emitted.filter((e) => e.event === 'arcade:publicState').length,
    0,
    'Player socket must not receive duplicate per-socket PUBLIC_STATE emit when room broadcast is active'
  );
});
