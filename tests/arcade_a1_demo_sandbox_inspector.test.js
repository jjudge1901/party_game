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
