'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadServiceWorker({ fetchImpl, initialCache = {}, existingCacheNames = [] } = {}) {
  const swSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
  const listeners = new Map();
  const cacheStore = new Map(Object.entries(initialCache));
  const deletedCaches = [];
  const putKeys = [];

  const fakeCache = {
    async put(key, val) {
      const k = typeof key === 'string' ? key : String(key);
      putKeys.push(k);
      cacheStore.set(k, val);
    },
    async addAll() {},
  };

  const fakeCaches = {
    async match(key) { return cacheStore.get(key); },
    async open() { return fakeCache; },
    async keys() { return existingCacheNames.slice(); },
    async delete(name) { deletedCaches.push(name); return true; },
  };

  const selfObj = {
    location: { origin: 'https://arcade.example.com' },
    addEventListener(ev, fn) { listeners.set(ev, fn); },
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
  };

  vm.runInNewContext(swSrc, {
    self: selfObj,
    caches: fakeCaches,
    URL,
    fetch: fetchImpl,
  });

  return { listeners, cacheStore, deletedCaches, putKeys, swSrc };
}

test('Blind M7: sw.js bumps cache version, evicts legacy caches on activate, and bypasses /arcade & /demo', async () => {
  const { listeners, deletedCaches, swSrc } = loadServiceWorker({
    existingCacheNames: ['game-arcade-car-v1', 'game-arcade-car-v3', 'game-arcade-car-v4', 'game-arcade-car-v5'],
    fetchImpl: async () => ({ status: 200, type: 'basic', redirected: false, headers: { get: () => '' }, clone() { return this; } }),
  });

  assert.equal(swSrc.includes("CACHE_NAME = 'game-arcade-car-v1'"), false, 'Cache name must be bumped past v1');

  // Activate evicts legacy caches while keeping current v5 cache
  let activatePromise = null;
  listeners.get('activate')({ waitUntil(p) { activatePromise = p; } });
  await activatePromise;
  assert.deepEqual(deletedCaches, ['game-arcade-car-v1', 'game-arcade-car-v3', 'game-arcade-car-v4']);

  // Live WebSocket & auth paths bypass SW completely
  const onFetch = listeners.get('fetch');
  for (const bypassUrl of [
    'https://arcade.example.com/arcade',
    'https://arcade.example.com/arcade/arcade.js',
    'https://arcade.example.com/demo',
    'https://arcade.example.com/join/ABCD',
    'https://arcade.example.com/api/auth/me',
    'https://arcade.example.com/api/packs/wouldYouRatherPack.json?includeSpicy=1',
  ]) {
    let intercepted = false;
    onFetch({
      request: { method: 'GET', url: bypassUrl },
      respondWith() { intercepted = true; },
    });
    assert.equal(intercepted, false, `SW must bypass ${bypassUrl} so deploys reach phones immediately`);
  }
});

test('Blind M7: Car Mode assets use network-first when online, fall back to cache offline, and never cache redirects or no-store', async () => {
  const staleResp = { body: 'OLD_V1_CODE' };
  const freshResp = {
    body: 'NEW_DEPLOY_CODE',
    status: 200,
    type: 'basic',
    redirected: false,
    headers: { get: () => 'public, max-age=300' },
    clone() { return { body: this.body }; },
  };

  let failNetwork = false;
  let nextResp = freshResp;

  const { listeners, cacheStore, putKeys } = loadServiceWorker({
    initialCache: { '/arcade/car': staleResp },
    fetchImpl: async () => {
      if (failNetwork) throw new Error('Network offline');
      return nextResp;
    },
  });

  const onFetch = listeners.get('fetch');
  const runFetch = async (url) => {
    let respPromise = null;
    onFetch({
      request: { method: 'GET', url },
      respondWith(p) { respPromise = p; },
    });
    assert.ok(respPromise, `Expected SW to handle Car Mode asset ${url}`);
    const out = await respPromise;
    await new Promise((r) => setTimeout(r, 10));
    return out;
  };

  // 1. Online: returns FRESH network response even when an old copy is in Cache Storage, and updates cache
  const onlineOut = await runFetch('https://arcade.example.com/arcade/car');
  assert.equal(onlineOut.body, 'NEW_DEPLOY_CODE', 'Online Car Mode load must prefer fresh network bytes over stale cache');
  assert.equal(cacheStore.get('/arcade/car').body, 'NEW_DEPLOY_CODE', 'Cache must refresh with latest network bytes');

  // 2. Offline: falls back cleanly to the cached Car Mode copy
  failNetwork = true;
  const offlineOut = await runFetch('https://arcade.example.com/arcade/car');
  assert.equal(offlineOut.body, 'NEW_DEPLOY_CODE', 'Offline Car Mode load must fall back to cached bytes');

  // 3. Redirected and no-store responses are NEVER written to cache
  failNetwork = false;
  putKeys.length = 0;
  nextResp = {
    body: 'REDIRECTED',
    status: 200,
    type: 'basic',
    redirected: true,
    headers: { get: () => '' },
    clone() { return { body: this.body }; },
  };
  await runFetch('https://arcade.example.com/arcade/carOfflineRunner.js');
  assert.equal(putKeys.length, 0, 'Redirected responses must never be cached');

  nextResp = {
    body: 'NO_STORE',
    status: 200,
    type: 'basic',
    redirected: false,
    headers: { get: () => 'private, no-store' },
    clone() { return { body: this.body }; },
  };
  await runFetch('https://arcade.example.com/api/packs/triviaPack.json');
  assert.equal(putKeys.length, 0, 'no-store responses must never be cached');
});
