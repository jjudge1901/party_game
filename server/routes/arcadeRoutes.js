'use strict';

/* ============================================================
   GameArcade — REST API Routes (/api/health, /api/auth/*,
   /api/profiles, /api/rooms, /api/packs, /api/arcade/sync-stats)
   ============================================================ */

const fs = require('node:fs');
const path = require('node:path');
const QRCode = require('qrcode');

const {
  AVATAR_CHOICES,
  sanitizeTier,
  stripSpicyFromPack,
} = require('../../public/shared/arcade-config');

function registerArcadeRoutes(app, {
  auth,
  arcadeDb,
  roomManager,
  sessionSecret,
  sessionRevocations = auth.createSessionRevocationStore(),
  authRateLimiter,
  joinRateLimiter,
  writeRateLimiter = auth.createRateLimiter({ max: 30, windowMs: 60 * 1000 }),
  isLoopbackAddress = (addr) => addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1',
  getLocalOrigin,
}) {
  const arcadePublicDir = path.join(__dirname, '..', '..', 'public', 'arcade');
  const qrCache = new Map();
  const MAX_QR_CACHE = 64;

  // GameArcade HTML page routes
  app.get('/arcade', (_req, res) => res.sendFile(path.join(arcadePublicDir, 'index.html')));
  app.get('/arcade/', (_req, res) => res.sendFile(path.join(arcadePublicDir, 'index.html')));
  app.get('/arcade/car', (_req, res) => res.sendFile(path.join(arcadePublicDir, 'car.html')));
  app.get('/demo', (_req, res) => res.sendFile(path.join(arcadePublicDir, 'demo.html')));
  app.get('/demo/', (_req, res) => res.sendFile(path.join(arcadePublicDir, 'demo.html')));
  app.get('/join/:code', (_req, res) => res.sendFile(path.join(arcadePublicDir, 'index.html')));

  function getAuthenticatedHost(req) {
    const cookies = auth.parseCookies(req.headers && req.headers.cookie);
    const token = cookies[auth.SESSION_COOKIE_NAME];
    if (sessionRevocations && sessionRevocations.isRevoked(token)) return null;
    const session = auth.verifySessionToken(token, sessionSecret);
    if (!session) return null;
    return arcadeDb.getHostById(session.hostId);
  }

  function requireHostApi(req, res, next) {
    const host = getAuthenticatedHost(req);
    if (!host) {
      return res.status(401).json({ error: 'Host sign-in required.' });
    }
    req.arcadeHost = host;
    return next();
  }

  app.get('/api/health', (_req, res) => {
    if (typeof roomManager.pruneExpiredRooms === 'function') {
      roomManager.pruneExpiredRooms();
    }
    res.json({
      ok: true,
      mode: auth.isCloudMode() ? 'cloud' : 'lan',
      rooms: roomManager.roomCount(),
      uptimeSec: Math.round(process.uptime()),
    });
  });

  app.get('/api/auth/me', (req, res) => {
    const host = getAuthenticatedHost(req);
    res.json({
      authenticated: Boolean(host),
      cloudMode: auth.isCloudMode(),
      inviteRequired: auth.isCloudMode() || Boolean(process.env.HOST_INVITE_CODE && String(process.env.HOST_INVITE_CODE).trim()),
      host: host ? { id: host.id, username: host.username, dailyTokens: host.daily_tokens } : null,
      profiles: host ? arcadeDb.listProfiles(host.id) : [],
    });
  });

  app.post('/api/auth/register', async (req, res) => {
    const ip = auth.getClientIp(req);
    if (authRateLimiter.isBlocked(ip)) {
      return res.status(429).json({ error: 'Too many failed auth attempts. Wait 15 minutes and try again.' });
    }
    const { username, password, inviteCode } = (req.body && typeof req.body === 'object') ? req.body : {};
    const cloudMode = auth.isCloudMode();
    const expectedInvite = typeof process.env.HOST_INVITE_CODE === 'string' ? process.env.HOST_INVITE_CODE.trim() : '';
    if (cloudMode && !expectedInvite) {
      return res.status(503).json({ error: 'Host registration is disabled until HOST_INVITE_CODE is configured.' });
    }
    if (!auth.verifyInviteCode(inviteCode, expectedInvite, { cloudMode })) {
      authRateLimiter.recordFailure(ip);
      return res.status(403).json({ error: 'Invalid Host invite code.' });
    }

    const cleanUser = typeof username === 'string' ? username.trim() : '';
    if (cleanUser.length < 2 || cleanUser.length > 32) {
      return res.status(400).json({ error: 'Username must be 2–32 characters.' });
    }
    const rawPassword = typeof password === 'string' ? password : '';
    if (rawPassword.length < 4 || rawPassword.length > 128) {
      return res.status(400).json({ error: 'Password or PIN must be between 4 and 128 characters.' });
    }
    try {
      if (arcadeDb.getHostByUsername(cleanUser)) {
        authRateLimiter.recordFailure(ip);
        return res.status(409).json({ error: 'Username is already registered.' });
      }
      const hash = await auth.hashPasswordAsync(rawPassword);
      const host = arcadeDb.createHost(cleanUser, hash);
      const token = auth.signSessionToken({ hostId: host.id, username: host.username }, sessionSecret);
      res.setHeader('Set-Cookie', auth.buildSessionCookieHeader(token, { secure: auth.isCloudMode() }));
      return res.status(201).json({
        authenticated: true,
        host: { id: host.id, username: host.username },
        profiles: [],
      });
    } catch (err) {
      const msg = err && err.message ? err.message : String(err);
      if (/UNIQUE/i.test(msg) || (err && err.code === 'SQLITE_CONSTRAINT_UNIQUE')) {
        authRateLimiter.recordFailure(ip);
        return res.status(409).json({ error: 'Username is already registered.' });
      }
      console.error('[Arcade] Register error:', msg);
      return res.status(500).json({ error: 'Registration failed.' });
    }
  });

  app.post('/api/auth/login', async (req, res) => {
    const ip = auth.getClientIp(req);
    if (authRateLimiter.isBlocked(ip)) {
      return res.status(429).json({ error: 'Too many failed login attempts. Wait 15 minutes and try again.' });
    }
    const { username, password } = (req.body && typeof req.body === 'object') ? req.body : {};
    try {
      const cleanUser = typeof username === 'string' ? username.trim() : '';
      const rawPassword = typeof password === 'string' ? password : '';
      const host = cleanUser ? arcadeDb.getHostByUsername(cleanUser) : null;
      // L2: Always run scrypt verification (even on unknown usernames) to prevent timing-based account enumeration.
      const dummyHash = auth.DUMMY_PASSWORD_HASH || `scrypt$00000000000000000000000000000000$${'0'.repeat(128)}`;
      const passwordOk = await auth.verifyPasswordAsync(rawPassword, host ? host.password_hash : dummyHash);
      if (!host || !passwordOk) {
        authRateLimiter.recordFailure(ip);
        return res.status(401).json({ error: 'Invalid username or password/PIN.' });
      }
      authRateLimiter.reset(ip);
      const token = auth.signSessionToken({ hostId: host.id, username: host.username }, sessionSecret);
      res.setHeader('Set-Cookie', auth.buildSessionCookieHeader(token, { secure: auth.isCloudMode() }));
      return res.json({
        authenticated: true,
        host: { id: host.id, username: host.username },
        profiles: arcadeDb.listProfiles(host.id),
      });
    } catch (err) {
      console.error('[ArcadeRoutes] Login failed:', err && err.message ? err.message : err);
      return res.status(500).json({ error: 'Login failed.' });
    }
  });

  app.post('/api/auth/logout', (req, res) => {
    const cookies = auth.parseCookies(req.headers && req.headers.cookie);
    const token = cookies[auth.SESSION_COOKIE_NAME];
    if (token && sessionRevocations) {
      const session = auth.verifySessionToken(token, sessionSecret);
      if (session) sessionRevocations.revoke(token, session.exp);
    }
    res.setHeader('Set-Cookie', auth.buildSessionCookieHeader('', { secure: auth.isCloudMode(), clear: true }));
    return res.json({ ok: true });
  });

  app.get('/api/profiles', requireHostApi, (req, res) => {
    res.json({ profiles: arcadeDb.listProfiles(req.arcadeHost.id) });
  });

  app.post('/api/profiles', requireHostApi, (req, res) => {
    const rateKey = `host:${req.arcadeHost.id}`;
    if (writeRateLimiter.isBlocked(rateKey)) {
      return res.status(429).json({ error: 'Too many write requests. Wait 1 minute and try again.' });
    }
    writeRateLimiter.recordFailure(rateKey);
    const { displayName, emoji, defaultTier } = (req.body && typeof req.body === 'object') ? req.body : {};
    const safeTier = sanitizeTier(defaultTier);
    const safeEmoji = AVATAR_CHOICES.includes(emoji) ? emoji : '🎮';
    const cleanName = typeof displayName === 'string' ? displayName.trim() : '';
    if (cleanName.length < 1 || cleanName.length > 24) {
      return res.status(400).json({ error: 'Profile name must be 1–24 characters.' });
    }
    try {
      const profile = arcadeDb.createProfile(req.arcadeHost.id, {
        displayName: cleanName,
        emoji: safeEmoji,
        defaultTier: safeTier,
      });
      return res.status(201).json({ profile });
    } catch (err) {
      if (err && err.code === 'PROFILE_LIMIT_EXCEEDED') {
        return res.status(409).json({ error: err.message });
      }
      console.error('[Arcade] Create profile error:', err && err.message ? err.message : err);
      return res.status(500).json({ error: 'Failed to create profile.' });
    }
  });

  app.delete('/api/profiles/:id', requireHostApi, (req, res) => {
    const deleted = arcadeDb.deleteProfile(req.arcadeHost.id, req.params.id);
    if (!deleted) return res.status(404).json({ error: 'Profile not found.' });
    return res.json({ ok: true });
  });

  // Strict allowlisted read-only pack endpoint for Offline Car Mode PWA caching (never exposes server-only packs like jeopardyPack.json, *.sqlite*, or unauthenticated spicy_18)
  const CAR_MODE_PUBLIC_PACKS = new Set(['wouldYouRatherPack.json', 'triviaPack.json']);
  const packCache = new Map();
  app.get('/api/packs/:file', async (req, res) => {
    const fileName = String(req.params.file || '');
    if (!/^[a-zA-Z0-9]+Pack\.json$/.test(fileName)) {
      return res.status(400).json({ error: 'Invalid pack filename.' });
    }
    if (!CAR_MODE_PUBLIC_PACKS.has(fileName)) {
      return res.status(404).json({ error: 'Pack not found.' });
    }
    let entry = packCache.get(fileName);
    if (!entry) {
      const fullPath = path.join(__dirname, '..', '..', 'data', fileName);
      let raw;
      try {
        raw = await fs.promises.readFile(fullPath, 'utf8');
      } catch (err) {
        if (err && err.code === 'ENOENT') {
          return res.status(404).json({ error: 'Pack not found.' });
        }
        return res.status(500).json({ error: 'Failed to load content pack.' });
      }
      try {
        const parsed = JSON.parse(raw);
        entry = { raw, stripped: stripSpicyFromPack(parsed) };
        packCache.set(fileName, entry);
      } catch (err) {
        console.error(`[ArcadeRoutes] Failed to parse pack ${fileName}:`, err && err.message ? err.message : err);
        return res.status(500).json({ error: 'Failed to load content pack.' });
      }
    }
    const wantSpicy = req.query && req.query.includeSpicy === '1';
    const allowSpicy = wantSpicy && Boolean(getAuthenticatedHost(req));
    if (allowSpicy) {
      res.setHeader('Cache-Control', 'private, no-store');
      res.type('application/json');
      return res.send(entry.raw);
    }
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.json(entry.stripped);
  });

  // Idempotent offline Car Mode stats sync (keyed per host by (host_id, client_game_uuid))
  app.post('/api/arcade/sync-stats', requireHostApi, (req, res) => {
    const rateKey = `host:${req.arcadeHost.id}`;
    if (writeRateLimiter.isBlocked(rateKey)) {
      return res.status(429).json({ error: 'Too many write requests. Wait 1 minute and try again.' });
    }
    writeRateLimiter.recordFailure(rateKey);
    const { clientGameUuid, gameId, summary } = (req.body && typeof req.body === 'object') ? req.body : {};
    const cleanUuid = typeof clientGameUuid === 'string' ? clientGameUuid.trim() : '';
    if (!cleanUuid || cleanUuid.length > 80) {
      return res.status(400).json({ error: 'clientGameUuid is required.' });
    }
    try {
      const result = arcadeDb.recordSyncedGame(req.arcadeHost.id, {
        clientGameUuid: cleanUuid,
        gameId,
        summary,
      });
      return res.status(result.duplicate ? 200 : 201).json({
        ok: true,
        duplicate: result.duplicate,
        clientGameUuid: result.record.client_game_uuid,
      });
    } catch (err) {
      if (err && err.code === 'SYNC_SUMMARY_TOO_LARGE') {
        return res.status(413).json({ error: err.message });
      }
      if (err && err.code === 'SYNCED_GAME_LIMIT_EXCEEDED') {
        return res.status(409).json({ error: err.message });
      }
      console.error('[Arcade] Sync stats error:', err && err.message ? err.message : err);
      return res.status(500).json({ error: 'Failed to sync game stats.' });
    }
  });

  // Lightweight room metadata check so /join/:code proactively displays 18+ confirmation on Spicy 18+ rooms
  app.get('/api/rooms/:code/meta', (req, res) => {
    const ip = auth.getClientIp(req);
    if (joinRateLimiter.isBlocked(ip)) {
      return res.status(429).json({ error: 'Too many invalid room code lookups. Wait 1 minute and try again.' });
    }
    const code = String(req.params.code || '').trim().toUpperCase();
    if (!/^[A-Z]{4}$/.test(code)) {
      return res.status(400).json({ exists: false, error: 'Room code must be 4 letters.' });
    }
    const room = roomManager.getRoom(code);
    if (!room || room.isDemo) {
      joinRateLimiter.recordFailure(ip);
      return res.status(404).json({ exists: false, error: `Room "${code}" not found.` });
    }
    return res.json({
      exists: true,
      roomCode: room.code,
      gameId: room.gameId,
      requires18Plus: room.modifier === 'spicy_18',
    });
  });

  app.get('/api/rooms/:code/qr', async (req, res) => {
    const ip = auth.getClientIp(req);
    if (joinRateLimiter.isBlocked(ip)) {
      return res.status(429).json({ error: 'Too many invalid room code lookups. Wait 1 minute and try again.' });
    }
    const host = getAuthenticatedHost(req);
    const isLocalLanHost = !auth.isCloudMode() && isLoopbackAddress(req.socket && req.socket.remoteAddress);
    if (!host && !isLocalLanHost) {
      joinRateLimiter.recordFailure(ip);
      return res.status(401).json({ error: 'Host sign-in required.' });
    }
    const code = String(req.params.code || '').trim().toUpperCase();
    const room = roomManager.getRoom(code);
    const ownsRoom = Boolean(
      room && (
        (host && room.hostId != null && room.hostId === host.id) ||
        (isLocalLanHost && room.hostId == null)
      )
    );
    if (!ownsRoom) {
      joinRateLimiter.recordFailure(ip);
      return res.status(404).json({ error: 'Room not found.' });
    }
    const baseOrigin = auth.getPublicOrigin() || getLocalOrigin();
    const joinUrl = `${baseOrigin}/join/${code}`;
    if (qrCache.has(joinUrl)) {
      return res.json({ roomCode: code, joinUrl, qrDataUrl: qrCache.get(joinUrl) });
    }
    try {
      const dataUrl = await QRCode.toDataURL(joinUrl, {
        width: 360,
        margin: 2,
        color: { dark: '#0a0e1a', light: '#ffffff' },
      });
      if (qrCache.size >= MAX_QR_CACHE) {
        const oldestKey = qrCache.keys().next().value;
        if (oldestKey !== undefined) qrCache.delete(oldestKey);
      }
      qrCache.set(joinUrl, dataUrl);
      return res.json({ roomCode: code, joinUrl, qrDataUrl: dataUrl });
    } catch (err) {
      console.error(`[ArcadeRoutes] QR generation failed for room ${code}:`, err && err.message ? err.message : err);
      return res.status(500).json({ error: 'Failed to generate room QR code.' });
    }
  });
}

module.exports = { registerArcadeRoutes };
