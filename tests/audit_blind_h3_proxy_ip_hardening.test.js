'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const auth = require('../server/auth');

test('Blind H3: positive integer TRUST_PROXY activates cloud mode and shares exact hop count', () => {
  assert.equal(auth.getTrustedProxyHops({}), 0);
  assert.equal(auth.isCloudMode({}), false);

  assert.equal(auth.getTrustedProxyHops({ TRUST_PROXY: '0' }), 0);
  assert.equal(auth.isCloudMode({ TRUST_PROXY: '0' }), false);

  assert.equal(auth.getTrustedProxyHops({ TRUST_PROXY: 'false' }), 0);
  assert.equal(auth.isCloudMode({ TRUST_PROXY: 'false' }), false);

  assert.equal(auth.getTrustedProxyHops({ TRUST_PROXY: '-2' }), 0);
  assert.equal(auth.isCloudMode({ TRUST_PROXY: '-2' }), false);

  assert.equal(auth.getTrustedProxyHops({ TRUST_PROXY: '2abc' }), 0);
  assert.equal(auth.isCloudMode({ TRUST_PROXY: '2abc' }), false);

  assert.equal(auth.getTrustedProxyHops({ TRUST_PROXY: { toString: 1 } }), 0);
  assert.equal(auth.isCloudMode({ TRUST_PROXY: { toString: 1 } }), false);

  assert.equal(auth.getTrustedProxyHops({ TRUST_PROXY: 'true' }), 1);
  assert.equal(auth.isCloudMode({ TRUST_PROXY: 'true' }), true);

  assert.equal(auth.getTrustedProxyHops({ TRUST_PROXY: '1' }), 1);
  assert.equal(auth.isCloudMode({ TRUST_PROXY: '1' }), true);

  // Critical H3 trap: TRUST_PROXY=2 with no PUBLIC_ORIGIN must STILL be cloud mode with 2 hops
  assert.equal(auth.getTrustedProxyHops({ TRUST_PROXY: '2' }), 2);
  assert.equal(auth.isCloudMode({ TRUST_PROXY: '2' }), true);

  assert.equal(auth.getTrustedProxyHops({ TRUST_PROXY: '3' }), 3);
  assert.equal(auth.isCloudMode({ TRUST_PROXY: '3' }), true);

  assert.equal(auth.isCloudMode({ PUBLIC_ORIGIN: 'https://arcade.example.com' }), true);
});

test('Blind H3: forged Fly-Client-IP cannot bypass rate limits on non-Fly deploys, while multi-hop XFF uses TRUST_PROXY count', () => {
  const limiter = auth.createRateLimiter({ max: 3, windowMs: 60 * 1000 });
  const renderEnv = { TRUST_PROXY: '1' }; // Non-Fly cloud (e.g. Render)

  // Rotating forged Fly-Client-IP headers from same client IP must still hit the same bucket and block
  for (let i = 1; i <= 3; i += 1) {
    const sock = {
      handshake: {
        headers: {
          'fly-client-ip': `198.51.100.${i}`,
          'x-forwarded-for': '9.9.9.9, 203.0.113.7',
        },
        address: '10.0.0.1',
      },
    };
    const ip = auth.getClientIp(sock, renderEnv);
    assert.equal(ip, '203.0.113.7');
    limiter.recordFailure(ip);
  }
  assert.equal(limiter.isBlocked('203.0.113.7'), true, 'Forged Fly-Client-IP must not bypass rate limiter off Fly');

  // On Fly (FLY_APP_NAME set), Fly-Client-IP IS trusted
  const flySock = {
    handshake: {
      headers: {
        'fly-client-ip': '198.51.100.42',
        'x-forwarded-for': '9.9.9.9, 203.0.113.7',
      },
      address: '10.0.0.1',
    },
  };
  assert.equal(auth.getClientIp(flySock, { TRUST_PROXY: '1', FLY_APP_NAME: 'game-arcade' }), '198.51.100.42');

  // 2-hop proxy (e.g. Cloudflare -> Render) picks 2nd rightmost XFF entry
  const twoHopSock = {
    handshake: {
      headers: { 'x-forwarded-for': '1.2.3.4, 198.51.100.77, 172.16.0.5' },
      address: '10.0.0.1',
    },
  };
  assert.equal(auth.getClientIp(twoHopSock, { TRUST_PROXY: '2' }), '198.51.100.77');
});

test('Blind H3: server/index.js with TRUST_PROXY=2 runs in cloud mode and configures Express trust proxy to 2', async () => {
  const indexPath = require.resolve('../server/index.js');
  const sioPath = require.resolve('socket.io');
  const origCreateServer = http.createServer;
  const origSioCache = require.cache[sioPath];
  const origIndexCache = require.cache[indexPath];
  const origEnv = {
    PORT: process.env.PORT,
    ARCADE_DB_PATH: process.env.ARCADE_DB_PATH,
    TRUST_PROXY: process.env.TRUST_PROXY,
    PUBLIC_ORIGIN: process.env.PUBLIC_ORIGIN,
    SESSION_SECRET: process.env.SESSION_SECRET,
  };

  let createdHttpServer = null;
  let capturedApp = null;

  class FakeNamespace {
    constructor() { this.sockets = new Map(); }
    on() {}
    emit() {}
  }
  class FakeIoServer {
    use() {}
    on() {}
    of() { return new FakeNamespace(); }
    emit() {}
    close(cb) { if (cb) cb(); }
  }

  try {
    process.env.PORT = '0';
    process.env.ARCADE_DB_PATH = ':memory:';
    process.env.TRUST_PROXY = '2';
    delete process.env.PUBLIC_ORIGIN;
    process.env.SESSION_SECRET = 'trust_proxy_2_test_secret_123456';

    let listenReady;
    const readyPromise = new Promise((resolve) => { listenReady = resolve; });

    http.createServer = (app) => {
      capturedApp = app;
      createdHttpServer = origCreateServer.call(http, app);
      const origListen = createdHttpServer.listen.bind(createdHttpServer);
      createdHttpServer.listen = (...args) => {
        const cb = typeof args[args.length - 1] === 'function' ? args.pop() : null;
        return origListen(...args, () => {
          if (cb) cb();
          listenReady();
        });
      };
      return createdHttpServer;
    };

    require.cache[sioPath] = { id: sioPath, filename: sioPath, loaded: true, exports: { Server: FakeIoServer } };
    delete require.cache[indexPath];
    require(indexPath);
    await readyPromise;

    assert.equal(capturedApp.get('trust proxy'), 2, 'Express trust proxy must match TRUST_PROXY=2');

    const port = createdHttpServer.address().port;
    const healthRes = await fetch(`http://127.0.0.1:${port}/api/health`);
    const health = await healthRes.json();
    assert.equal(health.mode, 'cloud', 'TRUST_PROXY=2 must keep server in cloud mode, never LAN mode');
  } finally {
    if (createdHttpServer) {
      await new Promise((resolve) => createdHttpServer.close(() => resolve()));
    }
    for (const [k, v] of Object.entries(origEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    http.createServer = origCreateServer;
    require.cache[sioPath] = origSioCache;
    if (origIndexCache) require.cache[indexPath] = origIndexCache;
    else delete require.cache[indexPath];
  }
});
