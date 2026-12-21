'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const { EVENTS } = require('../public/shared/socket-helpers');

function createMockSocket(id) {
  const ee = new EventEmitter();
  ee.id = id;
  ee.handshake = { address: '203.0.113.50', headers: {}, query: {} };
  ee.emitted = [];
  ee.disconnected = false;
  ee.emit = function (event, data) {
    ee.emitted.push({ event, data });
    return true;
  };
  ee.disconnect = function () {
    ee.disconnected = true;
  };
  return ee;
}

async function withServerInstance({ cloudMode }, fn) {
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
  let defaultUseMiddleware = null;
  let defaultConnectionHandler = null;
  let arcadeConnectionHandler = null;

  class FakeNamespace {
    constructor() { this.sockets = new Map(); }
    on(event, handler) {
      if (event === 'connection') arcadeConnectionHandler = handler;
    }
    emit() {}
  }

  class FakeIoServer {
    use(mw) { defaultUseMiddleware = mw; }
    on(event, handler) {
      if (event === 'connection') defaultConnectionHandler = handler;
    }
    of(name) {
      return name === '/arcade' ? new FakeNamespace() : new FakeNamespace();
    }
    emit() {}
    close(cb) { if (cb) cb(); }
  }

  try {
    process.env.PORT = '0';
    process.env.ARCADE_DB_PATH = ':memory:';
    if (cloudMode) {
      process.env.TRUST_PROXY = '1';
      process.env.PUBLIC_ORIGIN = 'https://arcade.example.com';
      process.env.SESSION_SECRET = 'cloud_test_secret_long_enough_12345';
    } else {
      delete process.env.TRUST_PROXY;
      delete process.env.PUBLIC_ORIGIN;
      delete process.env.SESSION_SECRET;
    }

    let listenReady;
    const readyPromise = new Promise((resolve) => { listenReady = resolve; });

    http.createServer = (app) => {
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

    const port = createdHttpServer.address().port;
    await fn({
      baseUrl: `http://127.0.0.1:${port}`,
      defaultUseMiddleware,
      defaultConnectionHandler,
      arcadeConnectionHandler,
    });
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
}

test('Blind H5: cloud mode disables legacy Wedge Wars socket namespace and HTTP routes while keeping /arcade live', async () => {
  await withServerInstance({ cloudMode: true }, async ({
    baseUrl,
    defaultUseMiddleware,
    defaultConnectionHandler,
    arcadeConnectionHandler,
  }) => {
    // 1. Default namespace handshake middleware rejects cloud clients
    assert.equal(typeof defaultUseMiddleware, 'function');
    let middlewareErr = null;
    defaultUseMiddleware(createMockSocket('mw-sock'), (err) => { middlewareErr = err; });
    assert.ok(middlewareErr instanceof Error);
    assert.match(middlewareErr.message, /disabled in cloud mode/i);

    // 2. Direct connection handler also disconnects immediately with zero legacy listeners attached
    const sock = createMockSocket('cloud-legacy-sock');
    defaultConnectionHandler(sock);
    assert.equal(sock.disconnected, true);
    assert.equal(sock.emitted.some((e) => e.event === EVENTS.GAME_ERROR), true);
    assert.equal(sock.listenerCount(EVENTS.PLAYER_JOIN), 0);
    assert.equal(sock.listenerCount(EVENTS.PLAYER_WAGER), 0);
    assert.equal(sock.listenerCount(EVENTS.HOST_START_GAME), 0);

    // 3. /arcade namespace remains registered and active in cloud mode
    assert.equal(typeof arcadeConnectionHandler, 'function');

    // 4. HTTP routes: / and /host redirect to /arcade, /wedge-wars/* return 503, /arcade returns 200
    const rootRes = await fetch(`${baseUrl}/`, { redirect: 'manual' });
    assert.equal(rootRes.status, 302);
    assert.equal(rootRes.headers.get('location'), '/arcade');

    const hostRes = await fetch(`${baseUrl}/host`, { redirect: 'manual' });
    assert.equal(hostRes.status, 302);
    assert.equal(hostRes.headers.get('location'), '/arcade');

    const tvRes = await fetch(`${baseUrl}/wedge-wars/tv`);
    assert.equal(tvRes.status, 503);
    assert.match(await tvRes.text(), /LAN-only/i);

    const playRes = await fetch(`${baseUrl}/wedge-wars/play/`);
    assert.equal(playRes.status, 503);

    const staticHostRes = await fetch(`${baseUrl}/host/index.html`);
    assert.equal(staticHostRes.status, 503);

    const staticPlayerRes = await fetch(`${baseUrl}/player/`);
    assert.equal(staticPlayerRes.status, 503);

    const arcadeRes = await fetch(`${baseUrl}/arcade`);
    assert.equal(arcadeRes.status, 200);
  });
});

test('Blind H5: LAN mode keeps legacy Wedge Wars routes and default namespace active', async () => {
  await withServerInstance({ cloudMode: false }, async ({
    baseUrl,
    defaultUseMiddleware,
    defaultConnectionHandler,
  }) => {
    let middlewareErr = 'unset';
    defaultUseMiddleware(createMockSocket('lan-mw-sock'), (err) => { middlewareErr = err; });
    assert.equal(middlewareErr, undefined);

    const sock = createMockSocket('lan-legacy-sock');
    defaultConnectionHandler(sock);
    assert.equal(sock.disconnected, false);
    assert.equal(sock.listenerCount(EVENTS.PLAYER_JOIN), 1);

    const rootRes = await fetch(`${baseUrl}/`, { redirect: 'manual' });
    assert.equal(rootRes.status, 200);

    const tvRes = await fetch(`${baseUrl}/wedge-wars/tv`);
    assert.equal(tvRes.status, 200);
  });
});

test('Blind H5: /arcade header hides Wedge Wars TV link when authInfo.cloudMode is true', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'arcade', 'index.html'), 'utf8');
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'arcade', 'arcade.js'), 'utf8');
  assert.ok(html.includes('id="wedgeWarsTvLink"'), 'index.html must tag Wedge Wars TV header link with id="wedgeWarsTvLink"');
  assert.ok(
    js.includes("$('wedgeWarsTvLink')") && js.includes('Boolean(info.cloudMode)'),
    'arcade.js must hide #wedgeWarsTvLink in cloudMode'
  );
});

test('X1: cloud-mode legacy /host and /player static gate blocks percent-encoded and mixed-case paths', async () => {
  await withServerInstance({ cloudMode: true }, async ({ baseUrl }) => {
    const encHost = await fetch(`${baseUrl}/%68ost/index.html`, { redirect: 'manual' });
    assert.equal(encHost.status, 503, '/%68ost/index.html must be blocked with 503 in cloud mode');

    const encPlayer = await fetch(`${baseUrl}/%70layer/index.html`, { redirect: 'manual' });
    assert.equal(encPlayer.status, 503, '/%70layer/index.html must be blocked with 503 in cloud mode');

    const upperHost = await fetch(`${baseUrl}/Host/index.html`, { redirect: 'manual' });
    assert.equal(upperHost.status, 503, '/Host/index.html must be blocked with 503 in cloud mode');

    const badEnc = await fetch(`${baseUrl}/%ZZost/index.html`, { redirect: 'manual' });
    assert.equal(badEnc.status, 400, 'Malformed percent-encoding must return 400');
  });
});
