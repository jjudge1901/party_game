'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { registerArcadeRoutes } = require('../server/routes/arcadeRoutes');

test('P2: GET /api/packs/:file caches raw and pre-stripped pack JSON in memory after first read', async () => {
  const routes = new Map();
  const app = {
    get: (p, ...h) => routes.set(`GET ${p}`, h[h.length - 1]),
    post: (p, ...h) => routes.set(`POST ${p}`, h[h.length - 1]),
    delete: (p, ...h) => routes.set(`DELETE ${p}`, h[h.length - 1]),
  };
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

  const handler = routes.get('GET /api/packs/:file');
  const origRead = fs.promises.readFile;
  let readCount = 0;
  fs.promises.readFile = async (...args) => {
    readCount += 1;
    return origRead.apply(fs.promises, args);
  };

  const makeRes = () => ({
    statusCode: 200,
    body: null,
    status(c) { this.statusCode = c; return this; },
    setHeader() {},
    type() {},
    json(b) { this.body = b; return this; },
    send(b) { this.body = b; return this; },
  });

  try {
    const r1 = makeRes();
    const r2 = makeRes();
    await handler({ params: { file: 'wouldYouRatherPack.json' }, query: {}, headers: {} }, r1);
    await handler({ params: { file: 'wouldYouRatherPack.json' }, query: {}, headers: {} }, r2);
    assert.equal(r1.statusCode, 200);
    assert.equal(r2.statusCode, 200);
    assert.equal(readCount, 1, 'Second /api/packs request should be served from in-memory cache');
  } finally {
    fs.promises.readFile = origRead;
  }
});
