'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const auth = require('../server/auth');

test('X8: securityHeadersMiddleware enforces hardened CSP without wildcard ws:/wss: and with base-uri/form-action/object-src', () => {
  const headers = {};
  const mw = auth.securityHeadersMiddleware({});
  let nextCalled = false;
  mw(
    {},
    {
      setHeader(k, v) {
        headers[k.toLowerCase()] = v;
      },
    },
    () => {
      nextCalled = true;
    }
  );
  assert.equal(nextCalled, true);
  const csp = headers['content-security-policy'] || '';
  assert.equal(/\bconnect-src[^;]*\bws:/.test(csp), false, `CSP must not allow wildcard ws: in connect-src (got: ${csp})`);
  assert.equal(/\bconnect-src[^;]*\bwss:/.test(csp), false, `CSP must not allow wildcard wss: in connect-src (got: ${csp})`);
  assert.ok(/\bconnect-src\s+'self'(?:;|$)/.test(csp), `CSP must scope connect-src to 'self' (got: ${csp})`);
  assert.ok(/\bbase-uri\s+'none'(?:;|$)/.test(csp), `CSP must include base-uri 'none' (got: ${csp})`);
  assert.ok(/\bform-action\s+'self'(?:;|$)/.test(csp), `CSP must include form-action 'self' (got: ${csp})`);
  assert.ok(/\bobject-src\s+'none'(?:;|$)/.test(csp), `CSP must include object-src 'none' (got: ${csp})`);
});

test('X9: /api/server-info omits internal container IP in cloud mode and Arcade routes do not leak raw SQLite err.message', async () => {
  const http = require('node:http');
  const EventEmitter = require('node:events');
  const express = require('express');
  const { registerArcadeRoutes } = require('../server/routes/arcadeRoutes');

  // Part 1: Verify /api/server-info in cloud mode does not disclose localIP or internal port
  const indexPath = require.resolve('../server/index.js');
  const sioPath = require.resolve('socket.io');
  const dbPath = require.resolve('../server/db.js');
  const origCreateServer = http.createServer;
  const origSioCache = require.cache[sioPath];
  const origDbCache = require.cache[dbPath];
  const origIndexCache = require.cache[indexPath];
  const origTrustProxy = process.env.TRUST_PROXY;
  const origPublicOrigin = process.env.PUBLIC_ORIGIN;
  const origSessionSecret = process.env.SESSION_SECRET;
  const origPort = process.env.PORT;
  const beforeSigterm = process.listeners('SIGTERM');
  const beforeSigint = process.listeners('SIGINT');

  let capturedApp = null;
  const fakeHttpServer = new EventEmitter();
  fakeHttpServer.listen = (_p, _h, cb) => { if (typeof cb === 'function') cb(); };
  fakeHttpServer.address = () => ({ port: 3000 });
  fakeHttpServer.close = (cb) => { if (cb) cb(); };
  class FakeServer {
    on() {}
    emit() {}
    of() { return { sockets: new Map(), on() {}, to() { return { emit() {} }; }, emit() {} }; }
  }
  const fakeDb = { close() {}, getHostByUsername() { return null; }, getHostById() { return null; } };

  try {
    process.env.PORT = '0';
    process.env.TRUST_PROXY = '1';
    process.env.PUBLIC_ORIGIN = 'https://arcade.example.com';
    process.env.SESSION_SECRET = 'x9_test_secret_at_least_32_characters_long';
    http.createServer = (app) => { capturedApp = app; return fakeHttpServer; };
    require.cache[sioPath] = { id: sioPath, filename: sioPath, loaded: true, exports: { Server: FakeServer } };
    require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { createArcadeDb: () => fakeDb } };
    delete require.cache[indexPath];
    require(indexPath);

    assert.ok(capturedApp, 'Express app must be passed to http.createServer');
    const probeServer = origCreateServer(capturedApp);
    await new Promise((resolve) => probeServer.listen(0, '127.0.0.1', resolve));
    try {
      const { port } = probeServer.address();
      const res = await fetch(`http://127.0.0.1:${port}/api/server-info`);
      const body = await res.json();
      assert.equal(body.localIP, null, `Cloud /api/server-info must not disclose internal localIP (got: ${body.localIP})`);
      assert.equal(body.port, null, `Cloud /api/server-info must not disclose internal container port (got: ${body.port})`);
      assert.equal(body.playerUrl, 'https://arcade.example.com/wedge-wars/play/');
      assert.equal(body.hostUrl, 'https://arcade.example.com/wedge-wars/tv');
    } finally {
      await new Promise((resolve) => probeServer.close(resolve));
    }
  } finally {
    process.listeners('SIGTERM').filter((fn) => !beforeSigterm.includes(fn)).forEach((fn) => process.removeListener('SIGTERM', fn));
    process.listeners('SIGINT').filter((fn) => !beforeSigint.includes(fn)).forEach((fn) => process.removeListener('SIGINT', fn));
    if (origTrustProxy === undefined) delete process.env.TRUST_PROXY; else process.env.TRUST_PROXY = origTrustProxy;
    if (origPublicOrigin === undefined) delete process.env.PUBLIC_ORIGIN; else process.env.PUBLIC_ORIGIN = origPublicOrigin;
    if (origSessionSecret === undefined) delete process.env.SESSION_SECRET; else process.env.SESSION_SECRET = origSessionSecret;
    if (origPort === undefined) delete process.env.PORT; else process.env.PORT = origPort;
    http.createServer = origCreateServer;
    require.cache[sioPath] = origSioCache;
    require.cache[dbPath] = origDbCache;
    if (origIndexCache) require.cache[indexPath] = origIndexCache;
    else delete require.cache[indexPath];
  }

  // Part 2: Verify Arcade routes never leak raw SQLite err.message on DB failure
  const secret = 'x9_route_test_secret_32_characters_long';
  const token = auth.signSessionToken({ hostId: 1, username: 'alice' }, secret);
  const cookie = `${auth.SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`;

  const failingDb = {
    getHostById: () => ({ id: 1, username: 'alice', daily_tokens: 0 }),
    getHostByUsername: () => null,
    createHost: () => { throw new Error('SQLITE_CONSTRAINT_UNIQUE: UNIQUE constraint failed: hosts.username'); },
    createProfile: () => { throw new Error('SQLITE_ERROR: table profiles has internal schema detail'); },
    recordSyncedGame: () => { throw new Error('SQLITE_BUSY: database is locked at /data/arcade.sqlite'); },
    listProfiles: () => [],
  };

  const app = express();
  app.use(express.json());
  registerArcadeRoutes(app, {
    auth,
    arcadeDb: failingDb,
    roomManager: { roomCount: () => 0, listActiveRoomsForHost: () => [], getRoom: () => null },
    sessionSecret: secret,
    authRateLimiter: auth.createRateLimiter({ max: 50, windowMs: 60000 }),
    joinRateLimiter: auth.createRateLimiter({ max: 50, windowMs: 60000 }),
    getLocalOrigin: () => 'http://127.0.0.1:3000',
  });

  const routeServer = origCreateServer(app);
  await new Promise((resolve) => routeServer.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = routeServer.address();
    const regRes = await fetch(`http://127.0.0.1:${port}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'newuser', password: 'password123' }),
    });
    const regBody = await regRes.json();
    assert.equal(String(regBody.error || '').includes('SQLITE_'), false, `Register leaked SQLite error: ${regBody.error}`);

    const profRes = await fetch(`http://127.0.0.1:${port}/api/profiles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ displayName: 'Maya', emoji: '🦊', defaultTier: 'family_k5' }),
    });
    const profBody = await profRes.json();
    assert.equal(String(profBody.error || '').includes('SQLITE_'), false, `Profiles leaked SQLite error: ${profBody.error}`);

    const syncRes = await fetch(`http://127.0.0.1:${port}/api/arcade/sync-stats`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ clientGameUuid: 'uuid-1234', gameId: 'trivia_car', summary: { score: 10 } }),
    });
    const syncBody = await syncRes.json();
    assert.equal(String(syncBody.error || '').includes('SQLITE_'), false, `Sync-stats leaked SQLite error: ${syncBody.error}`);
  } finally {
    await new Promise((resolve) => routeServer.close(resolve));
  }
});

test('X10: generate_packs sends GEMINI_API_KEY via x-goog-api-key header instead of URL query string', async () => {
  const os = require('node:os');
  const fs = require('node:fs');
  const path = require('node:path');
  const { generateWithLlm } = require('../scripts/generate_packs');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'x10-pack-'));
  fs.copyFileSync(
    path.join(__dirname, '..', 'data', 'wouldYouRatherPack.json'),
    path.join(tmpDir, 'wouldYouRatherPack.json')
  );
  let capturedUrl = null;
  let capturedHeaders = null;
  const fakeKey = 'AIza_FAKE_TEST_KEY_12345';

  const mockFetch = async (url, opts) => {
    capturedUrl = url;
    capturedHeaders = opts && opts.headers ? opts.headers : {};
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      prompts: [
                        {
                          id: 'wyr_x10_1',
                          tiers: ['adult_standard'],
                          modifiers: ['classic'],
                          optionA: 'Speak every language fluently',
                          optionB: 'Play every musical instrument fluently',
                        },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        };
      },
    };
  };

  try {
    await generateWithLlm({
      game: 'would_you_rather',
      tier: 'adult_standard',
      modifier: 'classic',
      count: 1,
      provider: 'gemini',
      outDir: tmpDir,
      env: { GEMINI_API_KEY: fakeKey },
      fetchFn: mockFetch,
    });

    assert.ok(capturedUrl, 'fetchFn must have been called');
    assert.equal(capturedUrl.includes('key='), false, `Gemini URL must not expose API key in query string (got: ${capturedUrl})`);
    assert.equal(capturedUrl.includes(fakeKey), false, 'Gemini URL must not contain raw API key');
    assert.equal(capturedHeaders['x-goog-api-key'], fakeKey, 'Gemini request must send API key in x-goog-api-key header');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('X11: logout revokes arcade_session cookie and invalidates already-open /arcade sockets', async () => {
  const http = require('node:http');
  const EventEmitter = require('node:events');
  const express = require('express');
  const { registerArcadeRoutes } = require('../server/routes/arcadeRoutes');
  const { registerArcadeSocket } = require('../server/sockets/arcadeSocket');
  const { ARCADE_EVENTS } = require('../public/shared/arcade-config');

  const secret = 'x11_session_secret_at_least_32_characters_long';
  const sessionRevocations = typeof auth.createSessionRevocationStore === 'function'
    ? auth.createSessionRevocationStore()
    : undefined;
  const fakeDb = {
    getHostById: (id) => (id === 1 ? { id: 1, username: 'alice', daily_tokens: 0 } : null),
    listProfiles: () => [],
  };
  let roomsCreated = 0;
  const fakeRoomManager = {
    roomCount: () => roomsCreated,
    listActiveRoomsForHost: () => [],
    createRoom: () => {
      roomsCreated += 1;
      return { ok: true, room: { code: 'ABCD' } };
    },
    handleDisconnect: () => {},
  };

  const app = express();
  app.use(express.json());
  registerArcadeRoutes(app, {
    auth,
    arcadeDb: fakeDb,
    roomManager: fakeRoomManager,
    sessionSecret: secret,
    sessionRevocations,
    authRateLimiter: auth.createRateLimiter({ max: 50, windowMs: 60000 }),
    joinRateLimiter: auth.createRateLimiter({ max: 50, windowMs: 60000 }),
    getLocalOrigin: () => 'http://127.0.0.1:3000',
  });

  const fakeNamespace = new EventEmitter();
  registerArcadeSocket(fakeNamespace, {
    auth,
    arcadeDb: fakeDb,
    roomManager: fakeRoomManager,
    demoSandbox: { isDemoRoom: () => false, handleHostDisconnect: () => {} },
    sessionSecret: secret,
    sessionRevocations,
    joinRateLimiter: auth.createRateLimiter({ max: 50, windowMs: 60000 }),
    isLoopbackAddress: () => false,
  });

  const token = auth.signSessionToken({ hostId: 1, username: 'alice' }, secret);
  const cookie = `${auth.SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`;

  // Open an /arcade socket while session is valid
  const sock = new EventEmitter();
  sock.id = 'x11-sock-1';
  sock.handshake = { address: '203.0.113.10', headers: { cookie } };
  fakeNamespace.emit('connection', sock);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address();

    // Before logout: cookie authenticates
    const meBefore = await (await fetch(`http://127.0.0.1:${port}/api/auth/me`, { headers: { Cookie: cookie } })).json();
    assert.equal(meBefore.authenticated, true);

    // Logout with the cookie
    const logoutRes = await fetch(`http://127.0.0.1:${port}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    assert.equal(logoutRes.status, 200);

    // Replaying the same cookie after logout MUST be rejected
    const meAfter = await (await fetch(`http://127.0.0.1:${port}/api/auth/me`, { headers: { Cookie: cookie } })).json();
    assert.equal(meAfter.authenticated, false, 'Revoked session cookie must not authenticate after logout');

    // Already-open /arcade socket MUST NOT retain cached hostUser after logout
    let ackResult = null;
    sock.emit(ARCADE_EVENTS.CREATE_ROOM, { topology: 'living_room' }, (res) => { ackResult = res; });
    assert.equal(ackResult && ackResult.ok, false, 'Already-open /arcade socket must reject CREATE_ROOM after logout');
    assert.equal(ackResult && ackResult.code, 'HOST_AUTH_REQUIRED');
    assert.equal(roomsCreated, 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
