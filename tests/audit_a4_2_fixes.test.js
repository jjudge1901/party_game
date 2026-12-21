'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const http = require('node:http');
const express = require('express');

const auth = require('../server/auth');
const { createArcadeDb } = require('../server/db');
const { registerArcadeRoutes } = require('../server/routes/arcadeRoutes');

test('C3: ArcadeAudio.playTone catches AudioContext InvalidStateError without aborting callers', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'shared', 'arcade-audio.js'), 'utf8');
  const ctx = {
    globalThis: null,
    AudioContext: function BrokenAudioContext() {
      this.state = 'running';
      this.currentTime = 0;
      this.createOscillator = () => { throw new Error('InvalidStateError'); };
    },
  };
  ctx.globalThis = ctx;
  vm.runInNewContext(src, ctx);
  ctx.ArcadeAudio.setEnabled(true);
  assert.doesNotThrow(() => {
    ctx.ArcadeAudio.playButtonClack();
    ctx.ArcadeAudio.playCoinDrop();
    ctx.ArcadeAudio.playJJStinger();
  }, 'Interrupted AudioContext must never throw out of ArcadeAudio cue helpers');
});

test('C7 & X3: POST /api/auth/register maps UNIQUE race to 409, throttles duplicate probing, and does not reset login rate limit', async () => {
  const app = express();
  app.use(express.json());
  const authRateLimiter = auth.createRateLimiter({ max: 2, windowMs: 60000 });
  const existing = new Set();
  let forceUniqueRace = false;

  registerArcadeRoutes(app, {
    auth,
    arcadeDb: {
      getHostByUsername: (u) => (existing.has(u) ? { id: 1, username: u } : null),
      createHost: (u) => {
        if (forceUniqueRace) {
          const err = new Error('UNIQUE constraint failed: hosts.username');
          err.code = 'SQLITE_CONSTRAINT_UNIQUE';
          throw err;
        }
        existing.add(u);
        return { id: existing.size, username: u };
      },
    },
    roomManager: { roomCount: () => 0, getRoom: () => null, listActiveRoomsForHost: () => [] },
    sessionSecret: 'c7_x3_test_secret_at_least_32_characters_long',
    authRateLimiter,
    joinRateLimiter: auth.createRateLimiter({ max: 50, windowMs: 60000 }),
    getLocalOrigin: () => 'http://127.0.0.1:3000',
  });

  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const { port } = server.address();
    const url = `http://127.0.0.1:${port}/api/auth/register`;

    // Seed 1 failed auth attempt before registering a new account; register must NOT reset it.
    authRateLimiter.recordFailure('::ffff:127.0.0.1');
    authRateLimiter.recordFailure('127.0.0.1');

    const okRes = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'freshuser', password: 'password123' }),
    });
    assert.equal(okRes.status, 201);

    // Concurrent UNIQUE race maps to 409 and records a rate-limit failure (pushing count to max=2).
    forceUniqueRace = true;
    const raceRes = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'racer', password: 'password123' }),
    });
    assert.equal(raceRes.status, 409);

    // Next attempt from same IP is now rate-limited (429) because register did not reset prior failure.
    const blockedRes = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'freshuser', password: 'password123' }),
    });
    assert.equal(blockedRes.status, 429);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('X4: verifyPostOriginMiddleware validates Referer origin when Origin header is absent', () => {
  const mw = auth.verifyPostOriginMiddleware(new Set(['http://localhost:3000']), {});
  let blockedStatus = null;
  let nextCalled = false;
  mw(
    { method: 'POST', headers: { referer: 'https://evil.example/csrf' } },
    { status(s) { blockedStatus = s; return { json() {} }; } },
    () => { nextCalled = true; }
  );
  assert.equal(blockedStatus, 403);
  assert.equal(nextCalled, false);

  mw(
    { method: 'POST', headers: { referer: 'http://localhost:3000/arcade' } },
    { status() { return { json() {} }; } },
    () => { nextCalled = true; }
  );
  assert.equal(nextCalled, true);
});

test('X2 (SQLite half): revoked sessions persist in SQLite across store restarts', () => {
  const db = createArcadeDb(':memory:');
  try {
    const secret = 'x2_sqlite_test_secret_at_least_32_characters_long';
    const hostRow = db.createHost('x2persist', 'scrypt$salt$hash');
    const token = auth.signSessionToken({ hostId: hostRow.id, username: hostRow.username }, secret);

    const store1 = auth.createSessionRevocationStore({ db });
    store1.revoke(token, Date.now() + 60_000);

    const store2 = auth.createSessionRevocationStore({ db });
    assert.equal(store2.isRevoked(token), true, 'Revoked session must persist across store restarts via SQLite');
  } finally {
    db.close();
  }
});

test('P1 & P5 (backdrop orb half): opaque Double J panels disable backdrop-filter and hide legacy backdrop orbs', () => {
  const arcadeCss = fs.readFileSync(path.join(__dirname, '..', 'public', 'arcade', 'arcade.css'), 'utf8');
  const themeCss = fs.readFileSync(path.join(__dirname, '..', 'public', 'shared', 'doublejs-theme.css'), 'utf8');
  assert.equal(arcadeCss.includes('.dj-body .glass-panel'), true, 'arcade.css must reset backdrop-filter on .dj-body .glass-panel');
  assert.equal(arcadeCss.includes('backdrop-filter: none'), true, 'arcade.css must disable backdrop-filter on opaque Double J panels');
  assert.equal(themeCss.includes('[data-lite="true"] .glass-panel'), true, 'doublejs-theme.css must disable backdrop-filter in LITE MODE');
  assert.equal(themeCss.includes('.dj-body .arcade-backdrop'), true, 'doublejs-theme.css must hide legacy .arcade-backdrop orbs on Double J surfaces');
});
