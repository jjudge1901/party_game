'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { registerArcadeRoutes } = require('../server/routes/arcadeRoutes');

test('C4: arcadeRoutes /api/auth/login catch logs server-side diagnostics', async () => {
  const logged = [];
  const origErr = console.error;
  console.error = (...args) => logged.push(args.join(' '));

  try {
    const routes = new Map();
    const app = {
      get: (p, ...h) => routes.set(`GET ${p}`, h[h.length - 1]),
      post: (p, ...h) => routes.set(`POST ${p}`, h[h.length - 1]),
      delete: (p, ...h) => routes.set(`DELETE ${p}`, h[h.length - 1]),
    };
    registerArcadeRoutes(app, {
      auth: {
        parseCookies: () => ({}),
        SESSION_COOKIE_NAME: 'arcade_session',
        verifySessionToken: () => null,
        isCloudMode: () => false,
        getClientIp: () => '127.0.0.1',
        verifyPasswordAsync: async () => { throw new Error('Simulated scrypt error'); },
      },
      arcadeDb: { getHostByUsername: () => { throw new Error('Simulated DB login error'); } },
      roomManager: { getRoom: () => null },
      sessionSecret: 'test-secret',
      sessionRevocations: { isRevoked: () => false },
      authRateLimiter: { isBlocked: () => false, recordFailure: () => ({ blocked: false }), reset: () => {} },
      writeRateLimiter: { isBlocked: () => false, recordFailure: () => ({ blocked: false }) },
      isLoopbackAddress: () => true,
      getLocalIP: () => '127.0.0.1',
      port: 3000,
    });

    const loginHandler = routes.get('POST /api/auth/login');
    let statusCode = 200;
    const res = { status(c) { statusCode = c; return this; }, json() { return this; } };
    await loginHandler({ body: { username: 'host', password: 'secret' }, headers: {} }, res);
    assert.equal(statusCode, 500);
    assert.ok(logged.some((m) => m.includes('Simulated DB login error')), 'login catch must log server-side error');
  } finally {
    console.error = origErr;
  }
});
