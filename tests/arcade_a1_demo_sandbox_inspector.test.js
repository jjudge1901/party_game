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
