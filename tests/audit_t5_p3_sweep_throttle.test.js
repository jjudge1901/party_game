'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createRateLimiter } = require('../server/httpSecurity');
const { createSessionRevocationStore } = require('../server/auth');

test('P3: rateLimiter and sessionRevocationStore throttle full-map sweeps at capacity and stay O(1) via LRU', () => {
  const maxKeys = 2000;
  const limiter = createRateLimiter({ max: 5, windowMs: 60000, maxKeys });
  const now = 1_000_000;

  // Fill to capacity
  for (let i = 0; i < maxKeys; i += 1) {
    limiter.recordFailure(`ip_${i}`, now);
  }
  assert.equal(limiter.size(), maxKeys);

  // Measure 400 overflow inserts at the same timestamp — unthrottled O(N) sweep scans 800,000 entries
  const start = performance.now();
  for (let i = 0; i < 400; i += 1) {
    limiter.recordFailure(`overflow_${i}`, now);
  }
  const elapsedMs = performance.now() - start;
  assert.equal(limiter.size(), maxKeys);
  assert.ok(elapsedMs < 40, `Expected throttled O(1) LRU overflow under 40ms, took ${elapsedMs.toFixed(1)}ms`);

  // Also verify sessionRevocationStore stays bounded and fast at capacity
  const store = createSessionRevocationStore({ maxEntries: 1000 });
  for (let i = 0; i < 1200; i += 1) {
    store.revoke(`tok_${i}`, Date.now() + 60000);
  }
  assert.equal(store.size(), 1000);
  assert.equal(store.isRevoked('tok_1199'), true);
});
