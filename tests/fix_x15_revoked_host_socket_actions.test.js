'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const auth = require('../server/auth');
const { createRoomManager } = require('../server/engine/roomManager');
const { registerArcadeSocket } = require('../server/sockets/arcadeSocket');
const { ARCADE_EVENTS } = require('../public/shared/arcade-config');

test('X15: revoking host session cookie blocks UPDATE_ROOM_CONFIG, START_GAME, and HOST_ACTION on already-open socket', () => {
  const sessionSecret = 'test-secret-x15-32-chars-minimum-0000';
  const revocations = auth.createSessionRevocationStore();
  const token = auth.signSessionToken({ hostId: 7, username: 'Host7' }, sessionSecret);

  const handlers = new Map();
  let connectionCb = null;
  const ns = {
    sockets: new Map(),
    on(ev, cb) { if (ev === 'connection') connectionCb = cb; },
    to() { return { emit() {} }; },
  };
  const rm = createRoomManager({ namespace: ns });
  registerArcadeSocket(ns, {
    auth,
    arcadeDb: { getHostById: (id) => (id === 7 ? { id: 7, username: 'Host7' } : null) },
    roomManager: rm,
    demoSandbox: { handleHostDisconnect() {} },
    sessionSecret,
    sessionRevocations: revocations,
    joinRateLimiter: auth.createRateLimiter({ max: 10, windowMs: 60000 }),
    isLoopbackAddress: () => false,
  });

  const sock = {
    id: 'host-sock-1',
    handshake: { headers: { cookie: `${auth.SESSION_COOKIE_NAME}=${token}` }, address: '203.0.113.9' },
    join() {},
    leave() {},
    emit() {},
    on(ev, cb) { handlers.set(ev, cb); },
  };
  ns.sockets.set(sock.id, sock);
  connectionCb(sock);

  let roomCode = null;
  handlers.get(ARCADE_EVENTS.CREATE_ROOM)({ gameId: 'would_you_rather', totalRounds: 3 }, (ack) => {
    assert.equal(ack.ok, true);
    roomCode = ack.roomCode;
  });

  // Revoke session token (simulating POST /api/auth/logout)
  const verified = auth.verifySessionToken(token, sessionSecret);
  revocations.revoke(token, verified.exp);

  let updateAck;
  handlers.get(ARCADE_EVENTS.UPDATE_ROOM_CONFIG)({ roomCode, totalRounds: 5 }, (ack) => { updateAck = ack; });
  assert.equal(updateAck.ok, false);
  assert.equal(updateAck.code, 'HOST_AUTH_REQUIRED');

  let startAck;
  handlers.get(ARCADE_EVENTS.START_GAME)({ roomCode }, (ack) => { startAck = ack; });
  assert.equal(startAck.ok, false);
  assert.equal(startAck.code, 'HOST_AUTH_REQUIRED');

  let hostActAck;
  handlers.get(ARCADE_EVENTS.HOST_ACTION)({ roomCode, action: { type: 'RETURN_LOBBY' } }, (ack) => { hostActAck = ack; });
  assert.equal(hostActAck.ok, false);
  assert.equal(hostActAck.code, 'HOST_AUTH_REQUIRED');
});
