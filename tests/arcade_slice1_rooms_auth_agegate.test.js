'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { createArcadeDb } = require('../server/db');
const auth = require('../server/auth');
const { createRoomManager } = require('../server/engine/roomManager');
const { ARCADE_EVENTS } = require('../public/shared/arcade-config');
const wouldYouRather = require('../public/shared/games/wouldYouRather');
const { runVerification, validateWouldYouRatherPack } = require('../scripts/verify_packs');

function createFakeNamespace() {
  const sockets = new Map();
  function makeSocket(id) {
    const emitted = [];
    const sock = {
      id,
      emitted,
      emit(event, payload) {
        emitted.push({ event, payload });
      },
      latest(event) {
        for (let i = emitted.length - 1; i >= 0; i -= 1) {
          if (emitted[i].event === event) return emitted[i].payload;
        }
        return null;
      },
    };
    sockets.set(id, sock);
    return sock;
  }
  return { sockets, makeSocket };
}

test('Slice 1 DB: SQLite hosts, profiles, idempotent synced_games, prompt dedup, and daily token cap', () => {
  const db = createArcadeDb(':memory:');
  try {
    const hash = auth.hashPassword('pin1234');
    const host = db.createHost('FamilyHost', hash);
    assert.equal(host.username, 'FamilyHost');

    const fetched = db.getHostByUsername('familyhost'); // COLLATE NOCASE
    assert.ok(fetched);
    assert.equal(auth.verifyPassword('pin1234', fetched.password_hash), true);
    assert.equal(auth.verifyPassword('wrong', fetched.password_hash), false);

    // Profiles CRUD
    const kid = db.createProfile(host.id, { displayName: 'Maya', emoji: '🦄', defaultTier: 'family_k5' });
    assert.equal(kid.default_tier, 'family_k5');
    assert.equal(db.listProfiles(host.id).length, 1);
    assert.equal(db.deleteProfile(host.id, kid.id), true);
    assert.equal(db.listProfiles(host.id).length, 0);

    // Idempotent offline Car Mode sync
    const firstSync = db.recordSyncedGame(host.id, {
      clientGameUuid: 'car-game-uuid-001',
      gameId: 'would_you_rather',
      summary: { rounds: 5 },
    });
    const secondSync = db.recordSyncedGame(host.id, {
      clientGameUuid: 'car-game-uuid-001',
      gameId: 'would_you_rather',
      summary: { rounds: 5 },
    });
    assert.equal(firstSync.duplicate, false);
    assert.equal(secondSync.duplicate, true);

    // Per-host used prompts dedup
    db.markPromptsUsed(host.id, 'would_you_rather', ['wyr_k5_001', 'wyr_k5_002']);
    const used = db.getUsedPromptIds(host.id, 'would_you_rather');
    assert.equal(used.has('wyr_k5_001'), true);
    assert.equal(used.has('wyr_k5_002'), true);

    // Daily token circuit breaker
    assert.equal(db.recordHostTokens(host.id, 400, 500).allowed, true);
    assert.equal(db.recordHostTokens(host.id, 200, 500).allowed, false);
  } finally {
    db.close();
  }
});

test('Slice 1 Auth: invite gate, HMAC session cookie tamper rejection, rate limits, and cloud mode', () => {
  assert.equal(auth.verifyInviteCode('family2026', 'family2026'), true);
  assert.equal(auth.verifyInviteCode('wrong', 'family2026'), false);
  assert.equal(auth.verifyInviteCode('', 'family2026'), false);
  assert.equal(auth.verifyInviteCode('', ''), true);

  const secret = 'test-secret-key-at-least-32-chars-long';
  const token = auth.signSessionToken({ hostId: 7, username: 'Coach' }, secret);
  const verified = auth.verifySessionToken(token, secret);
  assert.equal(verified.hostId, 7);
  assert.equal(verified.username, 'Coach');
  assert.equal(auth.verifySessionToken(token + 'x', secret), null);
  assert.equal(auth.verifySessionToken(token, 'different-secret'), null);

  const limiter = auth.createRateLimiter({ max: 2, windowMs: 60_000 });
  assert.equal(limiter.isBlocked('1.2.3.4'), false);
  limiter.recordFailure('1.2.3.4');
  assert.equal(limiter.isBlocked('1.2.3.4'), false);
  limiter.recordFailure('1.2.3.4');
  assert.equal(limiter.isBlocked('1.2.3.4'), true);

  // Cloud mode & strict origin
  assert.equal(auth.isCloudMode({ PUBLIC_ORIGIN: 'https://arcade.onrender.com' }), true);
  assert.equal(auth.isCloudMode({ TRUST_PROXY: '1' }), true);
  assert.equal(auth.isCloudMode({}), false);

  const localAllowed = new Set(['http://localhost:3000']);
  assert.equal(
    auth.isAllowedOrigin('https://arcade.onrender.com', localAllowed, { PUBLIC_ORIGIN: 'https://arcade.onrender.com' }),
    true
  );
  assert.equal(
    auth.isAllowedOrigin('https://evil.example', localAllowed, { PUBLIC_ORIGIN: 'https://arcade.onrender.com' }),
    false
  );
});

test('Slice 1 RoomManager: multi-room isolation, 3 channels, LOOK UP lock, and zero unrevealed vote leaks', () => {
  const ns = createFakeNamespace();
  const db = createArcadeDb(':memory:');
  try {
    const rm = createRoomManager({ namespace: ns, db });

    const host1 = ns.makeSocket('host-1');
    const host2 = ns.makeSocket('host-2');
    const p1 = ns.makeSocket('p-1');
    const p2 = ns.makeSocket('p-2');
    const p3 = ns.makeSocket('p-3');

    const r1 = rm.createRoom({ hostSocket: host1, hostUser: { id: null, username: 'Host1' }, topology: 'living_room', tier: 'family_k5', modifier: 'classic', totalRounds: 2 });
    const r2 = rm.createRoom({ hostSocket: host2, hostUser: { id: null, username: 'Host2' }, topology: 'airport', tier: 'adult_standard', modifier: 'weird_wild', totalRounds: 2 });
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    assert.notEqual(r1.room.code, r2.room.code);

    const j1 = rm.joinRoom({ socket: p1, roomCode: r1.room.code, name: 'Maya', emoji: '🦄', tier: 'family_k5' });
    const j2 = rm.joinRoom({ socket: p2, roomCode: r1.room.code, name: 'Leo', emoji: '🦖', tier: 'family_k5' });
    const j3 = rm.joinRoom({ socket: p3, roomCode: r2.room.code, name: 'Sam', emoji: '🚀', tier: 'adult_standard' });
    assert.equal(j1.ok && j2.ok && j3.ok, true);

    // Room 1 starts — Room 2 must stay in LOBBY (strict multi-room isolation)
    assert.equal(rm.startGame({ socketId: host1.id, roomCode: r1.room.code }).ok, true);
    assert.equal(host1.latest(ARCADE_EVENTS.PUBLIC_STATE).status, 'PLAYING');
    assert.equal(host2.latest(ARCADE_EVENTS.PUBLIC_STATE).status, 'LOBBY');

    // Before voting: Player 1 gets INPUT screen
    assert.equal(p1.latest(ARCADE_EVENTS.PRIVATE_STATE).screenMode, 'INPUT');

    // Player 1 votes A: publicBoardState must NOT expose choice 'A', and Player 1 enters LOOK_UP lock
    rm.applyPlayerAction({ socketId: p1.id, roomCode: r1.room.code, action: { type: 'VOTE', choice: 'A' } });
    const pubMid = host1.latest(ARCADE_EVENTS.PUBLIC_STATE);
    assert.equal(pubMid.game.lockedCount, 1);
    assert.equal(pubMid.game.reveal, null);
    assert.equal(JSON.stringify(pubMid).includes('"votes"'), false, 'publicBoardState must never leak raw votes before reveal');

    const p1AfterVote = p1.latest(ARCADE_EVENTS.PRIVATE_STATE);
    assert.equal(p1AfterVote.screenMode, 'LOOK_UP');
    assert.equal(p1AfterVote.myVote, 'A');

    // Player 2 votes B: auto-reveals 50/50 deadlock
    rm.applyPlayerAction({ socketId: p2.id, roomCode: r1.room.code, action: { type: 'VOTE', choice: 'B' } });
    const pubReveal = host1.latest(ARCADE_EVENTS.PUBLIC_STATE);
    assert.equal(pubReveal.game.phase, 'REVEAL_DEBATE');
    assert.equal(pubReveal.game.reveal.pctA, 50);
    assert.equal(pubReveal.game.reveal.pctB, 50);

    // Reconnect token validation
    const p1Re = ns.makeSocket('p-1-reconnected');
    const badRejoin = rm.rejoinRoom({ socket: p1Re, roomCode: r1.room.code, seatId: j1.seat.seatId, reconnectToken: 'bad-token' });
    assert.equal(badRejoin.ok, false);
    const goodRejoin = rm.rejoinRoom({ socket: p1Re, roomCode: r1.room.code, seatId: j1.seat.seatId, reconnectToken: j1.seat.reconnectToken });
    assert.equal(goodRejoin.ok, true);
  } finally {
    db.close();
  }
});

test('Slice 1 Two-Way Spicy 18+ Age Gate & Join Rate Limiting', () => {
  const ns = createFakeNamespace();
  const joinLimiter = auth.createRateLimiter({ max: 2, windowMs: 60_000 });
  const rm = createRoomManager({ namespace: ns, joinRateLimiter: joinLimiter });

  // 1. Youth room strips spicy_18 automatically on create
  const hostKids = ns.makeSocket('host-kids');
  const kidsRoom = rm.createRoom({ hostSocket: hostKids, topology: 'living_room', tier: 'family_5_12', modifier: 'spicy_18' });
  assert.equal(kidsRoom.room.modifier, 'classic');

  // 2. Adult room with spicy_18 enforces explicit 18+ confirmation AND blocks Youth joins
  const hostAdult = ns.makeSocket('host-adult');
  const adultRoom = rm.createRoom({ hostSocket: hostAdult, topology: 'living_room', tier: 'adult_standard', modifier: 'spicy_18' });
  assert.equal(adultRoom.room.modifier, 'spicy_18');

  const kidSocket = ns.makeSocket('kid-join');
  const kidAttempt = rm.joinRoom({ socket: kidSocket, roomCode: adultRoom.room.code, name: 'Timmy', tier: 'family_k5', confirmed18Plus: true });
  assert.equal(kidAttempt.ok, false);
  assert.equal(kidAttempt.code, 'YOUTH_BLOCKED_FROM_SPICY');

  const unconfirmedAdult = ns.makeSocket('adult-no-confirm');
  const unconfirmedAttempt = rm.joinRoom({ socket: unconfirmedAdult, roomCode: adultRoom.room.code, name: 'Jordan', tier: 'adult_standard', confirmed18Plus: false });
  assert.equal(unconfirmedAttempt.ok, false);
  assert.equal(unconfirmedAttempt.code, 'AGE_GATE_18_REQUIRED');

  const confirmedAdult = ns.makeSocket('adult-ok');
  const confirmedAttempt = rm.joinRoom({ socket: confirmedAdult, roomCode: adultRoom.room.code, name: 'Jordan', tier: 'adult_standard', confirmed18Plus: true });
  assert.equal(confirmedAttempt.ok, true);

  // 3. Invalid room code rate-limiting
  const brute = ns.makeSocket('brute');
  const miss1 = rm.joinRoom({ socket: brute, roomCode: 'ZZZZ', name: 'Bot', clientIp: '10.0.0.5' });
  const miss2 = rm.joinRoom({ socket: brute, roomCode: 'YYYY', name: 'Bot', clientIp: '10.0.0.5' });
  assert.equal(miss1.code, 'ROOM_NOT_FOUND');
  assert.equal(miss2.code, 'RATE_LIMITED');
});

test('Slice 1 Would You Rather Predict-the-Spotlight scoring & Pack Verifier', () => {
  const verify = runVerification();
  assert.equal(verify.ok, true, `verify_packs errors: ${verify.errors.join('; ')}`);

  // Confirm pack verifier catches spicy_18 tagged with Youth tier
  const badErrors = validateWouldYouRatherPack({
    gameId: 'would_you_rather',
    prompts: [{
      id: 'bad_1',
      tiers: ['family_k5'],
      modifiers: ['spicy_18'],
      optionA: 'Option A sample text',
      optionB: 'Option B sample text',
    }],
  }, 'badPack.json');
  assert.equal(badErrors.some((e) => e.includes('Youth tier')), true);

  // Predict-the-Spotlight reducer scoring
  let st = wouldYouRather.createInitialState({
    seats: [
      { seatId: 's1', name: 'Alice', emoji: '🦊' },
      { seatId: 's2', name: 'Bob', emoji: '🚀' },
      { seatId: 's3', name: 'Cara', emoji: '🦉' },
    ],
    prompts: [{ id: 'p1', category: 'Fun', optionA: 'Fly', optionB: 'Teleport' }],
    mode: 'predict_spotlight',
    topology: 'airport',
    totalRounds: 1,
  });

  // s1 is spotlight (picks A); s2 predicts A (+100); s3 predicts B (0); s1 gets +50
  st = wouldYouRather.applyAction(st, { type: 'VOTE', seatId: 's1', choice: 'A' });
  st = wouldYouRather.applyAction(st, { type: 'VOTE', seatId: 's2', choice: 'A' });
  st = wouldYouRather.applyAction(st, { type: 'VOTE', seatId: 's3', choice: 'B' });

  assert.equal(st.phase, 'REVEAL_DEBATE');
  assert.equal(st.scores.s2, 100);
  assert.equal(st.scores.s1, 50);
  assert.equal(st.scores.s3, 0);

  st = wouldYouRather.applyAction(st, { type: 'NEXT_ROUND' });
  assert.equal(st.phase, 'GAME_OVER');
});

test('Slice 1 Deploy Blueprints & Guardrails', () => {
  const root = path.join(__dirname, '..');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal(pkg.engines && pkg.engines.node, '>=24.0.0');
  assert.equal(fs.existsSync(path.join(root, 'Dockerfile')), true);
  assert.equal(fs.existsSync(path.join(root, 'render.yaml')), true);
  assert.equal(fs.existsSync(path.join(root, 'fly.toml')), true);
});

test('X2: applyPlayerAction blocks Host actions (END_GAME/REVEAL_NOW/NEXT_ROUND) and external bot impersonation', () => {
  const ns = createFakeNamespace();
  const rm = createRoomManager({ namespace: ns });

  const host = ns.makeSocket('x2-host');
  const player = ns.makeSocket('x2-player');
  const attacker = ns.makeSocket('x2-attacker');

  const created = rm.createRoom({
    hostSocket: host,
    hostUser: { id: null, username: 'Host' },
    topology: 'living_room',
    tier: 'adult_standard',
    modifier: 'classic',
    totalRounds: 3,
  });
  assert.equal(created.ok, true);

  const botSeat = rm.joinRoom({ socket: null, roomCode: created.room.code, name: 'Nova (Bot)', isBot: true });
  const humanSeat = rm.joinRoom({ socket: player, roomCode: created.room.code, name: 'Guest' });
  assert.equal(botSeat.ok && humanSeat.ok, true);
  assert.equal(rm.startGame({ socketId: host.id, roomCode: created.room.code }).ok, true);

  // (a) Seated player must NOT be able to execute Host actions via applyPlayerAction
  for (const hostAction of [{ type: 'END_GAME' }, { type: 'REVEAL_NOW' }, { type: 'NEXT_ROUND' }, { type: 'TIMER_EXPIRED' }]) {
    const res = rm.applyPlayerAction({
      socketId: player.id,
      roomCode: created.room.code,
      action: hostAction,
    });
    assert.equal(res.ok, false, `Player must be blocked from ${hostAction.type}`);
    assert.equal(res.code, 'FORBIDDEN');
  }
  assert.equal(rm.getRoom(created.room.code).gameState.phase, 'PROMPT_VOTE');

  // (b) External socket must NOT be able to impersonate a bot seat
  const impersonate = rm.applyPlayerAction({
    socketId: attacker.id,
    roomCode: created.room.code,
    seatIdOverride: botSeat.seat.seatId,
    action: { type: 'VOTE', choice: 'B' },
  });
  assert.equal(impersonate.ok, false);
  assert.equal(impersonate.code, 'FORBIDDEN');
  assert.equal(rm.getRoom(created.room.code).gameState.votes[botSeat.seat.seatId], undefined);

  // (c) Seated player legitimate VOTE still works, and Host applyHostAction still works
  const legitVote = rm.applyPlayerAction({
    socketId: player.id,
    roomCode: created.room.code,
    action: { type: 'VOTE', choice: 'A' },
  });
  assert.equal(legitVote.ok, true);
  assert.equal(rm.getRoom(created.room.code).gameState.votes[humanSeat.seat.seatId], 'A');

  const hostReveal = rm.applyHostAction({
    socketId: host.id,
    roomCode: created.room.code,
    action: { type: 'REVEAL_NOW' },
  });
  assert.equal(hostReveal.ok, true);
  assert.equal(rm.getRoom(created.room.code).gameState.phase, 'REVEAL_DEBATE');
});

test('X4: getClientIp uses rightmost trusted proxy hop / fly-client-ip and rate limiter bounds & sweeps hits Map', () => {
  // Cloud mode with TRUST_PROXY=1 must ignore attacker-spoofed leftmost X-Forwarded-For entry
  const spoofedSocket = {
    handshake: {
      headers: { 'x-forwarded-for': '1.1.1.1, 203.0.113.9' },
      address: '10.0.0.1',
    },
  };
  const origTrustProxy = process.env.TRUST_PROXY;
  try {
    process.env.TRUST_PROXY = '1';
    assert.equal(auth.getClientIp(spoofedSocket), '203.0.113.9');
  } finally {
    if (origTrustProxy === undefined) delete process.env.TRUST_PROXY;
    else process.env.TRUST_PROXY = origTrustProxy;
  }
  assert.equal(auth.getClientIp(spoofedSocket, { TRUST_PROXY: '1' }), '203.0.113.9');

  // Prefers trusted Fly platform header ONLY when running on Fly (FLY_APP_NAME set)
  const flySocket = {
    handshake: {
      headers: { 'fly-client-ip': '198.51.100.42', 'x-forwarded-for': '1.1.1.1, 203.0.113.9' },
      address: '10.0.0.1',
    },
  };
  assert.equal(auth.getClientIp(flySocket, { TRUST_PROXY: '1', FLY_APP_NAME: 'arcade' }), '198.51.100.42');
  assert.equal(auth.getClientIp(flySocket, { TRUST_PROXY: '1' }), '203.0.113.9');

  // LAN mode ignores X-Forwarded-For completely
  const lanSocket = {
    handshake: {
      headers: { 'x-forwarded-for': '1.1.1.1, 203.0.113.9' },
      address: '192.168.1.50',
    },
  };
  assert.equal(auth.getClientIp(lanSocket, {}), '192.168.1.50');

  // Rate limiter evicts expired entries and strictly caps Map size to maxKeys
  const limiter = auth.createRateLimiter({ max: 2, windowMs: 1000, maxKeys: 3 });
  const t0 = 10_000;
  limiter.recordFailure('ip-1', t0);
  limiter.recordFailure('ip-2', t0);
  limiter.recordFailure('ip-3', t0);
  limiter.recordFailure('ip-4', t0);
  assert.ok(limiter.size() <= 3, `Expected bounded hits Map <= 3, got ${limiter.size()}`);

  // After window elapses, recording a new key sweeps stale unqueried keys
  limiter.recordFailure('ip-fresh', t0 + 2000);
  assert.equal(limiter.size(), 1, 'Expired unqueried keys must be swept after windowMs');
});

test('X5: cloud mode fails closed when HOST_INVITE_CODE is unset and rejects placeholder SESSION_SECRET', () => {
  // Cloud mode fails closed on unset HOST_INVITE_CODE; LAN mode keeps convenience default
  assert.equal(auth.verifyInviteCode('', '', { cloudMode: true }), false);
  assert.equal(auth.verifyInviteCode('anything', '', { cloudMode: true }), false);
  assert.equal(auth.verifyInviteCode('secret2026', 'secret2026', { cloudMode: true }), true);
  assert.equal(auth.verifyInviteCode('', '', { cloudMode: false }), true);

  // Placeholder SESSION_SECRET from .env.example is rejected in LAN (falls back) and throws in cloud mode
  assert.equal(
    auth.getSessionSecret({ SESSION_SECRET: 'change_me_in_production_32_chars' }, 'fallback'),
    'fallback'
  );
  assert.throws(
    () => auth.getSessionSecret({ TRUST_PROXY: '1', SESSION_SECRET: 'change_me_in_production_32_chars' }, 'fallback'),
    /SESSION_SECRET/
  );
  assert.throws(
    () => auth.getSessionSecret({ TRUST_PROXY: '1' }, 'fallback'),
    /SESSION_SECRET/
  );
  assert.equal(
    auth.getSessionSecret({ TRUST_PROXY: '1', SESSION_SECRET: 'real-production-secret-9876543210' }, 'fallback'),
    'real-production-secret-9876543210'
  );
});

test('X1: .dockerignore excludes secrets/SQLite/dev artifacts and Dockerfile runs as non-root USER node', () => {
  const root = path.join(__dirname, '..');
  const dockerignorePath = path.join(root, '.dockerignore');
  assert.equal(fs.existsSync(dockerignorePath), true, '.dockerignore must exist in repo root');

  const ignoreLines = fs.readFileSync(dockerignorePath, 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));

  for (const required of ['.env', '.env.*', '*.env', '*.sqlite*', 'data/.recent-questions.json', 'node_modules', '.git', 'scratch', 'docs', 'tests']) {
    assert.equal(ignoreLines.includes(required), true, `.dockerignore must exclude "${required}"`);
  }

  const dockerfile = fs.readFileSync(path.join(root, 'Dockerfile'), 'utf8');
  assert.equal(dockerfile.includes('docker-entrypoint.sh'), true, 'Dockerfile must use privilege-dropping docker-entrypoint.sh');
  const entrypoint = fs.readFileSync(path.join(root, 'docker-entrypoint.sh'), 'utf8');
  assert.match(entrypoint, /setpriv --reuid=node --regid=node/, 'entrypoint must drop to non-root node user');
  assert.match(entrypoint, /chown -R node:node "\$DATA_PATH"/, 'entrypoint must hand DATA_DIR volume to node');
  assert.equal(dockerfile.includes('/data'), true, 'Dockerfile must prepare /data volume directory');
  assert.equal(dockerfile.includes('chown'), true, 'Dockerfile must set node:node ownership on /data');
});

test('C6: joinRoom rejects mid-game late joiners with GAME_IN_PROGRESS while rejoinRoom still works', () => {
  const ns = createFakeNamespace();
  const rm = createRoomManager({ namespace: ns });
  const host = ns.makeSocket('c6-host');
  const p1 = ns.makeSocket('c6-p1');
  const p2 = ns.makeSocket('c6-p2');
  const late = ns.makeSocket('c6-late');

  const created = rm.createRoom({ hostSocket: host, hostUser: { id: null, username: 'Host' } });
  const j1 = rm.joinRoom({ socket: p1, roomCode: created.room.code, name: 'Alice' });
  rm.joinRoom({ socket: p2, roomCode: created.room.code, name: 'Bob' });
  assert.equal(rm.startGame({ socketId: host.id, roomCode: created.room.code }).ok, true);

  // Late joiner while game is active must be rejected cleanly
  const lateRes = rm.joinRoom({ socket: late, roomCode: created.room.code, name: 'Latecomer' });
  assert.equal(lateRes.ok, false);
  assert.equal(lateRes.code, 'GAME_IN_PROGRESS');
  assert.equal(rm.getRoom(created.room.code).seats.size, 2);

  // Existing player reconnecting mid-game via rejoinRoom still succeeds
  const p1Re = ns.makeSocket('c6-p1-re');
  const rejoinRes = rm.rejoinRoom({
    socket: p1Re,
    roomCode: created.room.code,
    seatId: j1.seat.seatId,
    reconnectToken: j1.seat.reconnectToken,
  });
  assert.equal(rejoinRes.ok, true);
});

test('X6: rejoinRoom uses constant-time token compare & rate limits enumeration, and /api/rooms/:code/qr enforces joinRateLimiter', () => {
  const ns = createFakeNamespace();
  const limiter = auth.createRateLimiter({ max: 2, windowMs: 60_000 });
  const rm = createRoomManager({ namespace: ns, joinRateLimiter: limiter });
  const host = ns.makeSocket('x6-host');
  const p1 = ns.makeSocket('x6-p1');
  const attacker = ns.makeSocket('x6-attacker');

  const created = rm.createRoom({ hostSocket: host, hostUser: { id: null, username: 'Host' } });
  const j1 = rm.joinRoom({ socket: p1, roomCode: created.room.code, name: 'Alice' });

  // Failed rejoin attempts must trigger joinRateLimiter
  const bad1 = rm.rejoinRoom({ socket: attacker, roomCode: 'ZZZZ', seatId: 's1', reconnectToken: 'bad', clientIp: '198.51.100.7' });
  const bad2 = rm.rejoinRoom({ socket: attacker, roomCode: created.room.code, seatId: j1.seat.seatId, reconnectToken: 'wrong', clientIp: '198.51.100.7' });
  assert.equal(bad1.ok, false);
  assert.equal(bad2.ok, false);
  assert.equal(bad2.code, 'RATE_LIMITED');

  // Verify roomManager.js uses constantTimeEquals for reconnectToken & server/index.js rate-limits /api/rooms/:code/qr
  const rmSrc = fs.readFileSync(path.join(__dirname, '..', 'server', 'engine', 'roomManager.js'), 'utf8');
  assert.equal(rmSrc.includes('constantTimeEquals'), true, 'rejoinRoom must use constantTimeEquals');
  const routesSrc = fs.readFileSync(path.join(__dirname, '..', 'server', 'routes', 'arcadeRoutes.js'), 'utf8');
  const qrBlock = routesSrc.slice(routesSrc.indexOf("app.get('/api/rooms/:code/qr'"), routesSrc.indexOf("app.get('/api/rooms/:code/qr'") + 900);
  assert.equal(qrBlock.includes('joinRateLimiter'), true, '/api/rooms/:code/qr must enforce joinRateLimiter');
});

test('X7: blocks post-join spicy_18 lobby upgrade without 18+ confirmation, strips spicy_18 from public packs, and filters Car Mode fallback', () => {
  const ns = createFakeNamespace();
  const rm = createRoomManager({ namespace: ns });
  const host = ns.makeSocket('x7-host');
  const guestUnconfirmed = ns.makeSocket('x7-guest');

  // 1. Classic adult room -> unconfirmed guest joins -> Host tries to upgrade lobby to spicy_18 -> MUST BLOCK
  const created = rm.createRoom({ hostSocket: host, tier: 'adult_standard', modifier: 'classic' });
  const joined = rm.joinRoom({ socket: guestUnconfirmed, roomCode: created.room.code, name: 'Jordan', tier: 'adult_standard', confirmed18Plus: false });
  assert.equal(joined.ok, true);

  const upgradeBlocked = rm.updateRoomConfig({ socketId: host.id, roomCode: created.room.code, modifier: 'spicy_18' });
  assert.equal(upgradeBlocked.ok, false, 'Cannot upgrade lobby to spicy_18 while seated player has not confirmed 18+');
  assert.equal(upgradeBlocked.code, 'AGE_GATE_18_REQUIRED');
  assert.equal(rm.getRoom(created.room.code).modifier, 'classic');

  // 2. Confirmed adult room allows upgrade cleanly
  const host2 = ns.makeSocket('x7-host-2');
  const guestConfirmed = ns.makeSocket('x7-guest-2');
  const r2 = rm.createRoom({ hostSocket: host2, tier: 'adult_standard', modifier: 'classic' });
  rm.joinRoom({ socket: guestConfirmed, roomCode: r2.room.code, name: 'Sam', tier: 'adult_standard', confirmed18Plus: true });
  const upgradeOk = rm.updateRoomConfig({ socketId: host2.id, roomCode: r2.room.code, modifier: 'spicy_18' });
  assert.equal(upgradeOk.ok, true);
  assert.equal(rm.getRoom(r2.room.code).modifier, 'spicy_18');

  // 3. /api/packs/:file strips spicy_18 via stripSpicyFromPack for unauthenticated requests; Car Mode fallback & sw.js stay clean
  const { stripSpicyFromPack } = require('../public/shared/arcade-config');
  const rawWyr = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'wouldYouRatherPack.json'), 'utf8'));
  const strippedWyr = stripSpicyFromPack(rawWyr);
  assert.ok(strippedWyr.prompts.length > 0 && strippedWyr.prompts.length < rawWyr.prompts.length);
  assert.equal(strippedWyr.prompts.some((p) => p.modifiers.includes('spicy_18')), false);

  const routesSrc = fs.readFileSync(path.join(__dirname, '..', 'server', 'routes', 'arcadeRoutes.js'), 'utf8');
  const packBlock = routesSrc.slice(routesSrc.indexOf("app.get('/api/packs/:file'"), routesSrc.indexOf("app.get('/api/packs/:file'") + 1200);
  assert.equal(packBlock.includes('stripSpicyFromPack'), true, '/api/packs/:file must filter spicy_18 items by default');

  const runnerSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'arcade', 'carOfflineRunner.js'), 'utf8');
  assert.equal(runnerSrc.includes('pool.length > 0 ? pool : pack.questions'), false, 'carOfflineRunner trivia fallback must filter out spicy_18');

  const swSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
  assert.equal(swSrc.includes('includeSpicy'), true, 'sw.js must never cache includeSpicy responses');
});

test('P2: auth provides async scrypt hashing/verification and Express auth routes use non-blocking async calls', async () => {
  assert.equal(typeof auth.hashPasswordAsync, 'function');
  assert.equal(typeof auth.verifyPasswordAsync, 'function');

  const hash = await auth.hashPasswordAsync('secret-pin-42');
  assert.equal(await auth.verifyPasswordAsync('secret-pin-42', hash), true);
  assert.equal(await auth.verifyPasswordAsync('wrong-pin', hash), false);
  // Cross-compatible with sync verifyPassword
  assert.equal(auth.verifyPassword('secret-pin-42', hash), true);

  const routesSrc = fs.readFileSync(path.join(__dirname, '..', 'server', 'routes', 'arcadeRoutes.js'), 'utf8');
  assert.equal(routesSrc.includes('hashPasswordAsync'), true, '/api/auth/register must use hashPasswordAsync');
  assert.equal(routesSrc.includes('verifyPasswordAsync'), true, '/api/auth/login must use verifyPasswordAsync');
});
