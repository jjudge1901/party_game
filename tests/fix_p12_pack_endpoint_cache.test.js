'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const { registerArcadeRoutes } = require('../server/routes/arcadeRoutes');
const auth = require('../server/auth');

function makeMiniApp() {
  const routes = new Map();
  return {
    get(pattern, handler) { routes.set(`GET ${pattern}`, handler); },
    post(pattern, ...handlers) { routes.set(`POST ${pattern}`, handlers[handlers.length - 1]); },
    delete(pattern, ...handlers) { routes.set(`DELETE ${pattern}`, handlers[handlers.length - 1]); },
    routes,
  };
}

function makeMockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    type(t) { this.headers['content-type'] = t; return this; },
    status(c) { this.statusCode = c; return this; },
    send(b) { this.body = b; return this; },
    json(b) { this.body = JSON.stringify(b); return this; },
  };
}

test('P12: GET /api/packs/:file caches pack reads and stripped JSON across repeated requests', async () => {
  const app = makeMiniApp();
  registerArcadeRoutes(app, {
    auth,
    arcadeDb: { getHostById: () => null },
    roomManager: { roomCount: () => 0 },
    sessionSecret: 'test-secret',
    authRateLimiter: auth.createRateLimiter({ max: 10, windowMs: 60000 }),
    joinRateLimiter: auth.createRateLimiter({ max: 10, windowMs: 60000 }),
    getLocalOrigin: () => 'http://localhost:3000',
  });

  const handler = app.routes.get('GET /api/packs/:file');
  let readCount = 0;
  const origReadFile = fs.promises.readFile;
  fs.promises.readFile = async (...args) => {
    readCount += 1;
    return origReadFile.apply(fs.promises, args);
  };
  try {
    const res1 = makeMockRes();
    const res2 = makeMockRes();
    await handler({ params: { file: 'wouldYouRatherPack.json' }, query: {}, headers: {} }, res1);
    await handler({ params: { file: 'wouldYouRatherPack.json' }, query: {}, headers: {} }, res2);
    assert.equal(res1.statusCode, 200);
    assert.equal(res2.statusCode, 200);
    assert.equal(readCount, 1, `Expected 1 disk read across 2 requests, got ${readCount}`);
    assert.equal(res1.body.includes('spicy_18'), false, 'Cached stripped response must never include spicy_18');
  } finally {
    fs.promises.readFile = origReadFile;
  }
});
