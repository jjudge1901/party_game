'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { registerArcadeRoutes } = require('../server/routes/arcadeRoutes');

function createMockApp() {
  const routes = new Map();
  const makeRegistrar = (method) => (routePath, ...handlers) => {
    routes.set(`${method} ${routePath}`, handlers[handlers.length - 1]);
  };
  return {
    routes,
    get: makeRegistrar('GET'),
    post: makeRegistrar('POST'),
    delete: makeRegistrar('DELETE'),
  };
}

function makeRes() {
  const headers = {};
  return {
    statusCode: 200,
    headers,
    body: null,
    status(code) { this.statusCode = code; return this; },
    setHeader(k, v) { headers[k.toLowerCase()] = v; },
    type(v) { headers['content-type'] = v; return this; },
    json(payload) { this.body = payload; return this; },
    send(payload) { this.body = payload; return this; },
  };
}

test('X1: /api/packs/:file rejects jeopardyPack.json and only serves Car Mode allowlisted packs', async () => {
  const app = createMockApp();
  registerArcadeRoutes(app, {
    auth: { parseCookies: () => ({}), SESSION_COOKIE_NAME: 'arcade_session', verifySessionToken: () => null, isCloudMode: () => false, getClientIp: () => '127.0.0.1' },
    arcadeDb: { getHostById: () => null },
    roomManager: { getRoom: () => null },
    sessionSecret: 'test-secret',
    sessionRevocations: { isRevoked: () => false },
    authRateLimiter: { isBlocked: () => false, recordFailure: () => ({ blocked: false }) },
    writeRateLimiter: { isBlocked: () => false, recordFailure: () => ({ blocked: false }) },
    isLoopbackAddress: () => true,
    getLocalIP: () => '127.0.0.1',
    port: 3000,
  });

  const handler = app.routes.get('GET /api/packs/:file');
  assert.ok(handler, 'GET /api/packs/:file route should be registered');

  const jepRes = makeRes();
  await handler({ params: { file: 'jeopardyPack.json' }, query: {}, headers: {} }, jepRes);
  assert.equal(jepRes.statusCode, 404, 'jeopardyPack.json must not be exposed via /api/packs/:file');

  const wyrRes = makeRes();
  await handler({ params: { file: 'wouldYouRatherPack.json' }, query: {}, headers: {} }, wyrRes);
  assert.equal(wyrRes.statusCode, 200);
  assert.ok(Array.isArray(wyrRes.body.prompts));

  const triviaRes = makeRes();
  await handler({ params: { file: 'triviaPack.json' }, query: {}, headers: {} }, triviaRes);
  assert.equal(triviaRes.statusCode, 200);
  assert.ok(Array.isArray(triviaRes.body.questions));
});
