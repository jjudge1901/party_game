'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createRoomManager } = require('../server/engine/roomManager');
const { registerArcadeRoutes } = require('../server/routes/arcadeRoutes');
const auth = require('../server/auth');

test('P13: GET /api/health prunes expired rooms before reporting active room count', () => {
  const rm = createRoomManager({ namespace: null });
  const created = rm.createRoom({ hostUser: { id: 1, username: 'H' }, isDemo: true });
  assert.equal(created.ok, true);
  created.room.lastActivityAt = Date.now() - (rm.DEMO_ROOM_TTL_MS + 5000);

  const routes = new Map();
  const app = {
    get(p, h) { routes.set(`GET ${p}`, h); },
    post() {},
    delete() {},
  };
  registerArcadeRoutes(app, {
    auth,
    arcadeDb: {},
    roomManager: rm,
    sessionSecret: 'test',
    authRateLimiter: auth.createRateLimiter({ max: 10, windowMs: 60000 }),
    joinRateLimiter: auth.createRateLimiter({ max: 10, windowMs: 60000 }),
    getLocalOrigin: () => 'http://localhost:3000',
  });

  let payload = null;
  routes.get('GET /api/health')({}, { json(b) { payload = b; } });
  assert.equal(payload.rooms, 0, 'Expired demo room should be pruned on /api/health');
});
