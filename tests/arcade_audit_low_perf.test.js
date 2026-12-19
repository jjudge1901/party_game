'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const { createArcadeDb } = require('../server/db');

test('P6: db.markPromptsUsed batches inserts inside a single atomic SQLite transaction', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p6-db-'));
  const dbPath = path.join(tmpDir, 'arcade.sqlite');
  const arcadeDb = createArcadeDb(dbPath);
  const rawDb = new DatabaseSync(dbPath);

  try {
    const host = arcadeDb.createHost('p6host', 'scrypt$salt$hash');
    rawDb.exec(`
      CREATE TRIGGER fail_on_boom BEFORE INSERT ON used_prompts
      WHEN NEW.prompt_id = '__boom__'
      BEGIN
        SELECT RAISE(ABORT, 'simulated mid-batch failure');
      END;
    `);

    assert.throws(
      () => arcadeDb.markPromptsUsed(host.id, 'would_you_rather', ['prompt_ok_1', '__boom__', 'prompt_ok_2']),
      /simulated mid-batch failure/
    );

    const usedAfterAbort = arcadeDb.getUsedPromptIds(host.id, 'would_you_rather');
    assert.equal(
      usedAfterAbort.size,
      0,
      `markPromptsUsed must batch inside a transaction so mid-batch failure rolls back earlier inserts (found: ${[...usedAfterAbort].join(', ')})`
    );

    // Valid batch commits cleanly in one transaction
    arcadeDb.markPromptsUsed(host.id, 'would_you_rather', ['p1', 'p2', 'p3']);
    const usedAfterSuccess = arcadeDb.getUsedPromptIds(host.id, 'would_you_rather');
    assert.equal(usedAfterSuccess.size, 3);
  } finally {
    rawDb.close();
    arcadeDb.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('P7: /api/rooms/:code/qr caches QR PNG generation and /api/packs/:file uses non-blocking fs.promises', async () => {
  const http = require('node:http');
  const express = require('express');
  const QRCode = require('qrcode');
  const auth = require('../server/auth');
  const { registerArcadeRoutes } = require('../server/routes/arcadeRoutes');

  let qrCalls = 0;
  const origToDataURL = QRCode.toDataURL;
  QRCode.toDataURL = async (...args) => {
    qrCalls += 1;
    return origToDataURL.apply(QRCode, args);
  };

  let syncFsCalls = 0;
  const origExistsSync = fs.existsSync;
  const origReadFileSync = fs.readFileSync;

  const app = express();
  registerArcadeRoutes(app, {
    auth,
    arcadeDb: { getHostById: () => null },
    roomManager: {
      roomCount: () => 1,
      getRoom: (code) => (code === 'ABCD' ? { code: 'ABCD' } : null),
      listActiveRoomsForHost: () => [],
    },
    sessionSecret: 'p7_secret_at_least_32_characters_long',
    authRateLimiter: auth.createRateLimiter({ max: 50, windowMs: 60000 }),
    joinRateLimiter: auth.createRateLimiter({ max: 50, windowMs: 60000 }),
    getLocalOrigin: () => 'http://127.0.0.1:3000',
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address();

    // Call /api/rooms/ABCD/qr twice — should only generate QR once
    const qr1 = await (await fetch(`http://127.0.0.1:${port}/api/rooms/ABCD/qr`)).json();
    const qr2 = await (await fetch(`http://127.0.0.1:${port}/api/rooms/ABCD/qr`)).json();
    assert.equal(qr1.qrDataUrl, qr2.qrDataUrl);
    assert.equal(qrCalls, 1, `Expected QRCode.toDataURL to be cached after first call (got ${qrCalls} calls)`);

    // Call /api/packs/wouldYouRatherPack.json — must not invoke synchronous fs.existsSync / fs.readFileSync
    fs.existsSync = (...args) => { syncFsCalls += 1; return origExistsSync.apply(fs, args); };
    fs.readFileSync = (...args) => { syncFsCalls += 1; return origReadFileSync.apply(fs, args); };
    try {
      const packRes = await fetch(`http://127.0.0.1:${port}/api/packs/wouldYouRatherPack.json`);
      assert.equal(packRes.status, 200);
      const packBody = await packRes.json();
      assert.ok(Array.isArray(packBody.prompts) && packBody.prompts.length > 0);
      assert.equal(syncFsCalls, 0, `/api/packs/:file must use async fs.promises, not blocking sync fs calls (got ${syncFsCalls})`);
    } finally {
      fs.existsSync = origExistsSync;
      fs.readFileSync = origReadFileSync;
    }

    // Missing pack still returns 404
    const missingRes = await fetch(`http://127.0.0.1:${port}/api/packs/nonexistentPack.json`);
    assert.equal(missingRes.status, 404);
  } finally {
    QRCode.toDataURL = origToDataURL;
    await new Promise((resolve) => server.close(resolve));
  }
});

test('P8: carOfflineRunner.flushSyncQueue stops immediately after first 401 or network error and preserves remaining queue', async () => {
  const vm = require('node:vm');
  const arcadeConfig = require('../public/shared/arcade-config');

  const storage = new Map();
  const initialQueue = [
    { clientGameUuid: 'g1', gameId: 'trivia_car', summary: {} },
    { clientGameUuid: 'g2', gameId: 'trivia_car', summary: {} },
    { clientGameUuid: 'g3', gameId: 'trivia_car', summary: {} },
    { clientGameUuid: 'g4', gameId: 'trivia_car', summary: {} },
  ];
  storage.set('arcade_offline_sync_queue', JSON.stringify(initialQueue));

  let fetchCalls = 0;
  let fetchMode = '401';
  const fetchMock = async () => {
    fetchCalls += 1;
    if (fetchMode === '401') return { ok: false, status: 401 };
    throw new Error('Offline network error');
  };

  const windowListeners = new Map();
  const makeEl = () => ({
    value: 'trivia_car',
    innerHTML: '',
    textContent: '',
    className: '',
    classList: { toggle() {}, add() {}, remove() {} },
    querySelector() { return { disabled: false }; },
    addEventListener() {},
    appendChild() {},
  });
  const elCache = new Map();
  const getEl = (id) => {
    if (!elCache.has(id)) elCache.set(id, makeEl());
    return elCache.get(id);
  };

  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'arcade', 'carOfflineRunner.js'), 'utf8');
  const win = {
    ArcadeConfig: arcadeConfig,
    CarAudioEngine: {
      createCarAudioEngine: () => ({
        playRadioCue() {},
        requestWakeLock: async () => ({ active: false }),
        releaseWakeLock() {},
        cancel() {},
        isMuted: () => false,
        setMuted() {},
      }),
    },
    ArcadeGames: {},
    addEventListener(ev, fn) { windowListeners.set(ev, fn); },
    crypto: {},
  };

  vm.runInNewContext(src, {
    window: win,
    document: { getElementById: getEl, createElement: makeEl },
    navigator: {},
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => { storage.set(k, String(v)); },
    },
    fetch: fetchMock,
    setTimeout: () => 0,
    clearTimeout: () => {},
    console,
    Date,
    Math,
    JSON,
    Array,
    Object,
    String,
    Number,
    Boolean,
  });

  // Allow boot flushSyncQueue() microtasks to settle
  await new Promise((r) => setTimeout(r, 30));

  assert.equal(fetchCalls, 1, `Expected flushSyncQueue to stop after first 401 (got ${fetchCalls} fetch calls)`);
  assert.deepEqual(JSON.parse(storage.get('arcade_offline_sync_queue')), initialQueue);

  // Now simulate network failure on online retry
  fetchCalls = 0;
  fetchMode = 'offline';
  windowListeners.get('online')();
  await new Promise((r) => setTimeout(r, 30));

  assert.equal(fetchCalls, 1, `Expected flushSyncQueue to stop after first network error (got ${fetchCalls} fetch calls)`);
  assert.deepEqual(JSON.parse(storage.get('arcade_offline_sync_queue')), initialQueue);
});

test('P9: arcade.css avoids heavy blur(95px) orbs and width-animating .meter-fill; wyrRenderer animates via scaleX transform', () => {
  const arcadeCss = fs.readFileSync(path.join(__dirname, '..', 'public', 'arcade', 'arcade.css'), 'utf8');
  const commonCss = fs.readFileSync(path.join(__dirname, '..', 'public', 'shared', 'common.css'), 'utf8');
  const wyrRenderer = require('../public/arcade/wyrRenderer');

  assert.equal(/filter\s*:\s*blur\((?:[5-9]\d|\d{3,})px\)/.test(arcadeCss), false, 'arcade.css must not use massive Gaussian filter: blur(95px) on background orbs');
  assert.equal(/backdrop-filter\s*:\s*blur\(2[0-9]px\)/.test(commonCss), false, 'common.css must not stack heavy >=20px backdrop-filter blurs');

  const meterMatch = arcadeCss.match(/\.meter-fill\s*\{[^}]*\}/);
  assert.ok(meterMatch, 'arcade.css must define .meter-fill');
  assert.equal(/transition\s*:[^;]*\bwidth\b/.test(meterMatch[0]), false, '.meter-fill must not animate layout-triggering width');
  assert.ok(/transition\s*:[^;]*\btransform\b/.test(meterMatch[0]), '.meter-fill must animate compositor-friendly transform');

  // Behavioral check: wyrRenderer.renderWyrBoard updates scaleX transform instead of width
  const meterFillA = { style: {} };
  const meterFillB = { style: {} };
  wyrRenderer.renderWyrBoard({
    pub: {
      seats: [],
      game: {
        phase: 'REVEAL_DEBATE',
        roundNumber: 1,
        totalRounds: 5,
        lockedCount: 2,
        totalSeats: 2,
        prompt: { category: 'Fun', optionA: 'A', optionB: 'B' },
        reveal: { pctA: 75, pctB: 25, votesA: [], votesB: [], headline: 'Done', debatePrompt: 'Talk' },
      },
    },
    mc: null,
    els: { meterFillA, meterFillB },
    escapeHtml: (s) => String(s),
  });
  assert.equal(meterFillA.style.transform, 'scaleX(0.75)');
  assert.equal(meterFillB.style.transform, 'scaleX(0.25)');
  assert.equal(meterFillA.style.width, undefined);
});

test('P10: Service Worker bypasses Cache Storage for dynamic /api/* GETs and avoids caching /arcade?* query permutations', async () => {
  const vm = require('node:vm');
  const swSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');

  const listeners = new Map();
  let matchCalls = 0;
  const cacheStore = new Map();
  const putKeys = [];

  const fakeCache = {
    async put(key, val) {
      const k = typeof key === 'string' ? key : (key && key.url ? key.url : String(key));
      putKeys.push(k);
      cacheStore.set(k, val);
    },
    async addAll() {},
  };

  const fakeCaches = {
    async match(key) {
      matchCalls += 1;
      const k = typeof key === 'string' ? key : (key && key.url ? key.url : String(key));
      return cacheStore.get(k);
    },
    async open() { return fakeCache; },
    async keys() { return []; },
    async delete() { return true; },
  };

  const selfObj = {
    location: { origin: 'http://localhost:3000' },
    addEventListener(ev, fn) { listeners.set(ev, fn); },
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
  };

  vm.runInNewContext(swSrc, {
    self: selfObj,
    caches: fakeCaches,
    URL,
    fetch: async () => ({
      status: 200,
      headers: { get: () => 'public, max-age=300' },
      clone() { return { cloned: true }; },
    }),
  });

  const onFetch = listeners.get('fetch');
  assert.equal(typeof onFetch, 'function');

  // 1. Dynamic /api/auth/me GET must bypass SW / Cache Storage completely
  let apiResponded = false;
  onFetch({
    request: { method: 'GET', url: 'http://localhost:3000/api/auth/me' },
    respondWith() { apiResponded = true; },
  });
  assert.equal(apiResponded, false, 'SW must not intercept dynamic /api/auth/me GETs');
  assert.equal(matchCalls, 0, 'SW must not run caches.match on dynamic /api/* GETs');

  // 2. /arcade?room=ABCD and /arcade?room=WXYZ must not store separate query-string cache entries
  const dispatchFetch = async (url) => {
    let responsePromise = null;
    onFetch({
      request: { method: 'GET', url },
      respondWith(p) { responsePromise = p; },
    });
    if (responsePromise) await responsePromise;
    await new Promise((r) => setTimeout(r, 10));
  };

  await dispatchFetch('http://localhost:3000/arcade?room=ABCD');
  await dispatchFetch('http://localhost:3000/arcade?room=WXYZ');

  const queryKeys = putKeys.filter((k) => k.includes('?'));
  assert.equal(queryKeys.length, 0, `SW must not cache /arcade?* query permutations (cached keys: ${JSON.stringify(putKeys)})`);
  assert.equal(cacheStore.size <= 1, true, `Expected at most 1 canonical /arcade cache entry (got ${cacheStore.size})`);
});
