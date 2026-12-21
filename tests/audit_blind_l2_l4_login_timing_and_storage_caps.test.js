'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const express = require('express');

const auth = require('../server/auth');
const { createArcadeDb } = require('../server/db');
const { registerArcadeRoutes } = require('../server/routes/arcadeRoutes');

async function startTestApp({ db, authOverride = auth, writeRateLimiter } = {}) {
  const secret = 'l2_l4_test_session_secret_32_chars_ok';
  const app = express();
  app.use(express.json({ limit: '64kb' }));
  registerArcadeRoutes(app, {
    auth: authOverride,
    arcadeDb: db,
    roomManager: { roomCount: () => 0, listActiveRoomsForHost: () => [], getRoom: () => null },
    sessionSecret: secret,
    authRateLimiter: auth.createRateLimiter({ max: 50, windowMs: 60000 }),
    joinRateLimiter: auth.createRateLimiter({ max: 50, windowMs: 60000 }),
    writeRateLimiter: writeRateLimiter || auth.createRateLimiter({ max: 50, windowMs: 60000 }),
    getLocalOrigin: () => 'http://127.0.0.1:3000',
  });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    secret,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test('Blind L2: POST /api/auth/login runs verifyPasswordAsync with DUMMY_PASSWORD_HASH on unknown usernames', async () => {
  const db = createArcadeDb(':memory:');
  const validHash = await auth.hashPasswordAsync('correct-horse-99');
  db.createHost('knownhost', validHash);

  const verifyCalls = [];
  const authSpy = Object.assign({}, auth, {
    async verifyPasswordAsync(pw, storedHash) {
      verifyCalls.push({ pw, storedHash });
      return auth.verifyPasswordAsync(pw, storedHash);
    },
  });

  const srv = await startTestApp({ db, authOverride: authSpy });
  try {
    // 1. Unknown username still executes scrypt via DUMMY_PASSWORD_HASH
    const unknownRes = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'does-not-exist', password: 'wrong-password' }),
    });
    assert.equal(unknownRes.status, 401);
    const unknownBody = await unknownRes.json();
    assert.equal(unknownBody.error, 'Invalid username or password/PIN.');
    assert.equal(verifyCalls.length, 1);
    assert.equal(verifyCalls[0].storedHash, auth.DUMMY_PASSWORD_HASH);

    // 2. Object username/password payload does not throw and still executes dummy scrypt
    const objRes = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: { toString: 1 }, password: { bad: true } }),
    });
    assert.equal(objRes.status, 401);
    assert.equal(verifyCalls.length, 2);
    assert.equal(verifyCalls[1].storedHash, auth.DUMMY_PASSWORD_HASH);

    // 3. Known username with wrong password returns identical 401 error
    const wrongPwRes = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'knownhost', password: 'wrong-password' }),
    });
    assert.equal(wrongPwRes.status, 401);
    const wrongPwBody = await wrongPwRes.json();
    assert.equal(wrongPwBody.error, unknownBody.error);
    assert.equal(verifyCalls.length, 3);
    assert.equal(verifyCalls[2].storedHash, validHash);

    // 4. Valid login still succeeds
    const okRes = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'knownhost', password: 'correct-horse-99' }),
    });
    assert.equal(okRes.status, 200);
    const okBody = await okRes.json();
    assert.equal(okBody.authenticated, true);
    assert.equal(okBody.host.username, 'knownhost');
  } finally {
    await srv.close();
    db.close();
  }
});

test('Blind L4: synced_games client_game_uuid is host-scoped and auto-migrates legacy global UNIQUE tables', async () => {
  // Part A: Fresh DB isolates identical UUIDs across hosts
  const memDb = createArcadeDb(':memory:');
  try {
    const hash = await auth.hashPasswordAsync('test1234');
    const hostA = memDb.createHost('hostA', hash);
    const hostB = memDb.createHost('hostB', hash);

    const a1 = memDb.recordSyncedGame(hostA.id, {
      clientGameUuid: 'car-uuid-shared-1',
      gameId: 'trivia_car',
      summary: { score: 100 },
    });
    assert.equal(a1.duplicate, false);
    assert.equal(a1.record.host_id, hostA.id);

    const b1 = memDb.recordSyncedGame(hostB.id, {
      clientGameUuid: 'car-uuid-shared-1',
      gameId: 'trivia_car',
      summary: { score: 250 },
    });
    assert.equal(b1.duplicate, false, 'Host B must not collide with Host A client_game_uuid');
    assert.equal(b1.record.host_id, hostB.id);

    const aRetry = memDb.recordSyncedGame(hostA.id, {
      clientGameUuid: 'car-uuid-shared-1',
      gameId: 'trivia_car',
      summary: { score: 100 },
    });
    assert.equal(aRetry.duplicate, true, 'Same host retrying same UUID must stay idempotent');
  } finally {
    memDb.close();
  }

  // Part B: Legacy DB with global client_game_uuid TEXT NOT NULL UNIQUE migrates safely in place
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'l4-migrate-'));
  const dbFile = path.join(tmpDir, 'legacy.sqlite');
  try {
    const raw = new DatabaseSync(dbFile);
    raw.exec(`
      CREATE TABLE hosts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE COLLATE NOCASE,
        password_hash TEXT NOT NULL,
        daily_tokens INTEGER NOT NULL DEFAULT 0,
        token_day TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );
      CREATE TABLE synced_games (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        host_id INTEGER NOT NULL REFERENCES hosts(id) ON DELETE CASCADE,
        client_game_uuid TEXT NOT NULL UNIQUE,
        game_id TEXT NOT NULL,
        summary_json TEXT NOT NULL,
        synced_at TEXT NOT NULL
      );
    `);
    const now = new Date().toISOString();
    raw.prepare('INSERT INTO hosts (username, password_hash, token_day, created_at) VALUES (?, ?, ?, ?)').run('legacyA', 'h', '2026-12-18', now);
    raw.prepare('INSERT INTO hosts (username, password_hash, token_day, created_at) VALUES (?, ?, ?, ?)').run('legacyB', 'h', '2026-12-18', now);
    raw.prepare('INSERT INTO synced_games (host_id, client_game_uuid, game_id, summary_json, synced_at) VALUES (?, ?, ?, ?, ?)').run(1, 'legacy-uuid-1', 'trivia_car', '{"score":50}', now);
    raw.close();

    const migrated = createArcadeDb(dbFile);
    try {
      const aRetry = migrated.recordSyncedGame(1, { clientGameUuid: 'legacy-uuid-1', gameId: 'trivia_car', summary: { score: 50 } });
      assert.equal(aRetry.duplicate, true, 'Existing Host 1 row must be preserved across migration');

      const bNew = migrated.recordSyncedGame(2, { clientGameUuid: 'legacy-uuid-1', gameId: 'trivia_car', summary: { score: 90 } });
      assert.equal(bNew.duplicate, false, 'Host 2 must succeed with same UUID after migration');
      assert.equal(bNew.record.host_id, 2);
    } finally {
      migrated.close();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Blind L4: per-host profile/sync caps, summary byte cap, and write rate limiting are enforced', async () => {
  const db = createArcadeDb(':memory:', {
    maxProfilesPerHost: 2,
    maxSyncedGamesPerHost: 2,
    maxSyncSummaryBytes: 256,
  });
  const hash = await auth.hashPasswordAsync('pin1234');
  const host1 = db.createHost('capHost1', hash);
  const host2 = db.createHost('capHost2', hash);

  const srv = await startTestApp({
    db,
    writeRateLimiter: auth.createRateLimiter({ max: 8, windowMs: 60000 }),
  });
  const cookie1 = `${auth.SESSION_COOKIE_NAME}=${encodeURIComponent(auth.signSessionToken({ hostId: host1.id, username: host1.username }, srv.secret))}`;
  const cookie2 = `${auth.SESSION_COOKIE_NAME}=${encodeURIComponent(auth.signSessionToken({ hostId: host2.id, username: host2.username }, srv.secret))}`;

  try {
    // Profile cap = 2 (requests 1, 2 -> 201; request 3 -> 409)
    const p1 = await fetch(`${srv.baseUrl}/api/profiles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie1 },
      body: JSON.stringify({ displayName: 'Kid1', emoji: '🦊', defaultTier: 'family_k5' }),
    });
    assert.equal(p1.status, 201);

    const p2 = await fetch(`${srv.baseUrl}/api/profiles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie1 },
      body: JSON.stringify({ displayName: 'Kid2', emoji: '🦄', defaultTier: 'family_5_12' }),
    });
    assert.equal(p2.status, 201);

    const p3 = await fetch(`${srv.baseUrl}/api/profiles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie1 },
      body: JSON.stringify({ displayName: 'Kid3', emoji: '🚀', defaultTier: 'family_5_12' }),
    });
    assert.equal(p3.status, 409);

    // Oversized summary (> 256 bytes) -> 413 (request 4)
    const bigRes = await fetch(`${srv.baseUrl}/api/arcade/sync-stats`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie1 },
      body: JSON.stringify({ clientGameUuid: 'big-1', gameId: 'trivia_car', summary: { blob: 'x'.repeat(400) } }),
    });
    assert.equal(bigRes.status, 413);

    // Synced games cap = 2 (requests 5, 6 -> 201; duplicate retry 7 -> 200; 3rd new UUID 8 -> 409)
    const s1 = await fetch(`${srv.baseUrl}/api/arcade/sync-stats`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie1 },
      body: JSON.stringify({ clientGameUuid: 'g-1', gameId: 'trivia_car', summary: { score: 10 } }),
    });
    assert.equal(s1.status, 201);

    const s2 = await fetch(`${srv.baseUrl}/api/arcade/sync-stats`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie1 },
      body: JSON.stringify({ clientGameUuid: 'g-2', gameId: 'trivia_car', summary: { score: 20 } }),
    });
    assert.equal(s2.status, 201);

    const sDup = await fetch(`${srv.baseUrl}/api/arcade/sync-stats`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie1 },
      body: JSON.stringify({ clientGameUuid: 'g-1', gameId: 'trivia_car', summary: { score: 10 } }),
    });
    assert.equal(sDup.status, 200);
    assert.equal((await sDup.json()).duplicate, true);

    const s3 = await fetch(`${srv.baseUrl}/api/arcade/sync-stats`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie1 },
      body: JSON.stringify({ clientGameUuid: 'g-3', gameId: 'trivia_car', summary: { score: 30 } }),
    });
    assert.equal(s3.status, 409);

    // Request 9 for host1 exceeds writeRateLimiter (max: 8) -> 429
    const rateLimited = await fetch(`${srv.baseUrl}/api/profiles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie1 },
      body: JSON.stringify({ displayName: 'Blocked', emoji: '🦊', defaultTier: 'family_k5' }),
    });
    assert.equal(rateLimited.status, 429);

    // Host 2 has an independent write rate-limit bucket and profile cap -> 201
    const host2Res = await fetch(`${srv.baseUrl}/api/profiles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie2 },
      body: JSON.stringify({ displayName: 'OtherHostKid', emoji: '🦖', defaultTier: 'family_k5' }),
    });
    assert.equal(host2Res.status, 201);
  } finally {
    await srv.close();
    db.close();
  }
});
