/* ============================================================
   Double J's Arcade Wedge Wars — Server Entry Point
   ============================================================ */

require('dotenv/config');

// Prevent server crash on unhandled rejections
process.on('unhandledRejection', (err) => {
  const msg = err && typeof err === 'object' && 'message' in err ? err.message : String(err);
  console.error('[Server] Unhandled rejection (server stays running):', msg);
});

const express = require('express');
const fs = require('fs');
const http = require('http');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { Server } = require('socket.io');
const QRCode = require('qrcode');

const { EVENTS, IMPOSTER_EVENTS, GAME_STATES, IMPOSTER_STATES } = require(path.join(__dirname, '..', 'public', 'shared', 'socket-helpers.js'));
const { ARCADE_EVENTS, KNOWLEDGE_TIERS, AVATAR_CHOICES, sanitizeTier, stripSpicyFromPack } = require(path.join(__dirname, '..', 'public', 'shared', 'arcade-config.js'));
const { createArcadeDb } = require('./db');
const auth = require('./auth');
const { createRoomManager } = require('./engine/roomManager');
const { createDemoSandbox, START_DEMO_EVENT } = require('./engine/demoSandbox');
const GameManager = require('./gameManager');
const ImposterManager = require('./imposterManager');

const PORT = process.env.PORT !== undefined && process.env.PORT !== '' ? Number(process.env.PORT) : 3000;
let activePort = (Number.isInteger(PORT) && PORT >= 0 && PORT <= 65535) ? PORT : 3000;
const SESSION_SECRET = auth.getSessionSecret(process.env, crypto.randomBytes(32).toString('hex'));
const authRateLimiter = auth.createRateLimiter({ max: 5, windowMs: 15 * 60 * 1000 });
const joinRateLimiter = auth.createRateLimiter({ max: 8, windowMs: 60 * 1000 });
const arcadeDb = createArcadeDb(process.env.ARCADE_DB_PATH || undefined);

// ─── Express Setup ──────────────────────────────────────────

const app = express();
app.disable('x-powered-by');
if (auth.isCloudMode()) {
  app.set('trust proxy', 1);
}
const server = http.createServer(app);

app.use(auth.securityHeadersMiddleware());
app.use(express.json({ limit: '64kb' }));

// Serve static files from /public
app.use(express.static(path.join(__dirname, '..', 'public')));

// Route "/" → player join page
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'player', 'index.html'));
});

// Branded player routes
app.get('/wedge-wars/play', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'player', 'index.html'));
});
app.get('/wedge-wars/play/', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'player', 'index.html'));
});

// Branded TV display route
app.get('/wedge-wars/tv', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'host', 'index.html'));
});

// Legacy & Imposter alias routes
app.get('/host', (req, res) => res.redirect('/wedge-wars/tv'));
app.get('/imposter/tv', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'host', 'index.html')));
app.get('/imposter/play', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'player', 'index.html')));
app.get('/player', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'player', 'index.html'));
});

// GameArcade routes (/arcade Host/Lobby + /join/:code 1-tap Guest join)
app.get('/arcade', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'arcade', 'index.html'));
});
app.get('/arcade/', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'arcade', 'index.html'));
});
app.get('/arcade/car', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'arcade', 'car.html'));
});
app.get('/demo', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'arcade', 'demo.html'));
});
app.get('/demo/', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'arcade', 'demo.html'));
});
app.get('/join/:code', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'arcade', 'index.html'));
});

// ─── Local IP Detection ────────────────────────────────────

function getLocalIP() {
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        return iface.address;
      }
    }
  }
  return '127.0.0.1';
}

const localIP = getLocalIP();
let qrDataUrl = null;

// Generate QR code at startup (high-res for TV scanning)
async function generateQR(port = activePort) {
  const url = `http://${localIP}:${port}/wedge-wars/play/`;
  try {
    qrDataUrl = await QRCode.toDataURL(url, {
      width: 600,
      margin: 2,
      color: { dark: '#000000', light: '#ffffff' },
    });
    console.log(`QR code generated for: ${url}`);
  } catch (err) {
    console.error('Failed to generate QR code:', err.message);
    qrDataUrl = null;
  }
}

// API endpoint for server info (IP + QR)
app.get('/api/server-info', (req, res) => {
  res.json({
    localIP,
    port: activePort,
    playerUrl: `http://${localIP}:${activePort}/wedge-wars/play/`,
    hostUrl: `http://${localIP}:${activePort}/wedge-wars/tv`,
    qrDataUrl,
  });
});

// ─── Socket.io Setup ───────────────────────────────────────

const HOST_TOKEN = process.env.HOST_TOKEN || crypto.randomBytes(16).toString('hex');
const allowedOrigins = new Set();

function syncAllowedOrigins(port) {
  allowedOrigins.clear();
  allowedOrigins.add(`http://localhost:${port}`);
  allowedOrigins.add(`http://127.0.0.1:${port}`);
  allowedOrigins.add(`http://${localIP}:${port}`);
}
syncAllowedOrigins(activePort);

function isLoopbackAddress(addr) {
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

function isAuthorizedHostSocket(socket, suppliedToken) {
  const token = suppliedToken || (socket.handshake && socket.handshake.query && socket.handshake.query.hostToken);
  if (token && auth.constantTimeEquals(token, HOST_TOKEN)) return true;
  // Layer 4: Cloud Loopback Kill-Switch disables auto-host elevation behind reverse proxies
  if (auth.isCloudMode()) return false;
  const addr = socket.handshake && socket.handshake.address;
  return isLoopbackAddress(addr);
}

const io = new Server(server, {
  maxHttpBufferSize: 64 * 1024,
  cors: {
    origin: (origin, cb) => {
      if (auth.isAllowedOrigin(origin, allowedOrigins)) {
        return cb(null, true);
      }
      return cb(new Error('Origin not allowed'));
    },
  },
});

app.use(auth.verifyPostOriginMiddleware(allowedOrigins));

// ─── GameArcade REST API (/api/health, /api/auth/*, /api/profiles, /api/rooms) ──

function getAuthenticatedHost(req) {
  const cookies = auth.parseCookies(req.headers && req.headers.cookie);
  const token = cookies[auth.SESSION_COOKIE_NAME];
  const session = auth.verifySessionToken(token, SESSION_SECRET);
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

const arcadeNamespace = typeof io.of === 'function' ? io.of('/arcade') : null;
const demoRateLimiter = auth.createRateLimiter({ max: 20, windowMs: 10 * 60 * 1000 });
let demoSandbox = null;
const roomManager = createRoomManager({
  namespace: arcadeNamespace,
  db: arcadeDb,
  joinRateLimiter,
  onChannelEmit: (snapshot) => {
    if (demoSandbox) demoSandbox.onChannelEmit(snapshot);
  },
});
demoSandbox = createDemoSandbox({
  roomManager,
  namespace: arcadeNamespace,
  rateLimiter: demoRateLimiter,
});

app.get('/api/health', (_req, res) => {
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

  const cleanUser = String(username || '').trim();
  if (cleanUser.length < 2 || cleanUser.length > 32) {
    return res.status(400).json({ error: 'Username must be 2–32 characters.' });
  }
  if (arcadeDb.getHostByUsername(cleanUser)) {
    return res.status(409).json({ error: 'Username is already registered.' });
  }

  try {
    const hash = await auth.hashPasswordAsync(password);
    const host = arcadeDb.createHost(cleanUser, hash);
    authRateLimiter.reset(ip);
    const token = auth.signSessionToken({ hostId: host.id, username: host.username }, SESSION_SECRET);
    res.setHeader('Set-Cookie', auth.buildSessionCookieHeader(token, { secure: auth.isCloudMode() }));
    return res.status(201).json({
      authenticated: true,
      host: { id: host.id, username: host.username },
      profiles: [],
    });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

app.post('/api/auth/login', async (req, res) => {
  const ip = auth.getClientIp(req);
  if (authRateLimiter.isBlocked(ip)) {
    return res.status(429).json({ error: 'Too many failed login attempts. Wait 15 minutes and try again.' });
  }
  const { username, password } = (req.body && typeof req.body === 'object') ? req.body : {};
  try {
    const host = arcadeDb.getHostByUsername(username);
    if (!host || !(await auth.verifyPasswordAsync(password, host.password_hash))) {
      authRateLimiter.recordFailure(ip);
      return res.status(401).json({ error: 'Invalid username or password/PIN.' });
    }
    authRateLimiter.reset(ip);
    const token = auth.signSessionToken({ hostId: host.id, username: host.username }, SESSION_SECRET);
    res.setHeader('Set-Cookie', auth.buildSessionCookieHeader(token, { secure: auth.isCloudMode() }));
    return res.json({
      authenticated: true,
      host: { id: host.id, username: host.username },
      profiles: arcadeDb.listProfiles(host.id),
    });
  } catch {
    return res.status(500).json({ error: 'Login failed.' });
  }
});

app.post('/api/auth/logout', (_req, res) => {
  res.setHeader('Set-Cookie', auth.buildSessionCookieHeader('', { secure: auth.isCloudMode(), clear: true }));
  return res.json({ ok: true });
});

app.get('/api/profiles', requireHostApi, (req, res) => {
  res.json({ profiles: arcadeDb.listProfiles(req.arcadeHost.id) });
});

app.post('/api/profiles', requireHostApi, (req, res) => {
  const { displayName, emoji, defaultTier } = (req.body && typeof req.body === 'object') ? req.body : {};
  const safeTier = Object.prototype.hasOwnProperty.call(KNOWLEDGE_TIERS, defaultTier)
    ? defaultTier
    : sanitizeTier(defaultTier);
  const safeEmoji = AVATAR_CHOICES.includes(emoji) ? emoji : '🎮';
  try {
    const profile = arcadeDb.createProfile(req.arcadeHost.id, {
      displayName,
      emoji: safeEmoji,
      defaultTier: safeTier,
    });
    return res.status(201).json({ profile });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

app.delete('/api/profiles/:id', requireHostApi, (req, res) => {
  const deleted = arcadeDb.deleteProfile(req.arcadeHost.id, req.params.id);
  if (!deleted) return res.status(404).json({ error: 'Profile not found.' });
  return res.json({ ok: true });
});

app.get('/api/rooms', requireHostApi, (req, res) => {
  res.json({ rooms: roomManager.listActiveRoomsForHost(req.arcadeHost.id) });
});

// Strict allowlisted read-only pack endpoint for Offline Car Mode PWA caching (never exposes *.sqlite* or unauthenticated spicy_18)
app.get('/api/packs/:file', (req, res) => {
  const fileName = String(req.params.file || '');
  if (!/^[a-zA-Z0-9]+Pack\.json$/.test(fileName)) {
    return res.status(400).json({ error: 'Invalid pack filename.' });
  }
  const fullPath = path.join(__dirname, '..', 'data', fileName);
  if (!fs.existsSync(fullPath)) {
    return res.status(404).json({ error: 'Pack not found.' });
  }
  const wantSpicy = req.query && req.query.includeSpicy === '1';
  const allowSpicy = wantSpicy && Boolean(getAuthenticatedHost(req));
  if (allowSpicy) {
    res.setHeader('Cache-Control', 'private, no-store');
    return res.sendFile(fullPath);
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.json(stripSpicyFromPack(parsed));
  } catch {
    return res.status(500).json({ error: 'Failed to load content pack.' });
  }
});

// Idempotent offline Car Mode stats sync (keyed by clientGameUuid UNIQUE)
app.post('/api/arcade/sync-stats', requireHostApi, (req, res) => {
  const { clientGameUuid, gameId, summary } = (req.body && typeof req.body === 'object') ? req.body : {};
  try {
    const result = arcadeDb.recordSyncedGame(req.arcadeHost.id, {
      clientGameUuid,
      gameId,
      summary,
    });
    return res.status(result.duplicate ? 200 : 201).json({
      ok: true,
      duplicate: result.duplicate,
      clientGameUuid: result.record.client_game_uuid,
    });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

app.get('/api/rooms/:code/qr', async (req, res) => {
  const ip = auth.getClientIp(req);
  if (joinRateLimiter.isBlocked(ip)) {
    return res.status(429).json({ error: 'Too many invalid room code lookups. Wait 1 minute and try again.' });
  }
  const code = String(req.params.code || '').trim().toUpperCase();
  const room = roomManager.getRoom(code);
  if (!room) {
    joinRateLimiter.recordFailure(ip);
    return res.status(404).json({ error: 'Room not found.' });
  }
  const baseOrigin = auth.getPublicOrigin() || `http://${localIP}:${activePort}`;
  const joinUrl = `${baseOrigin}/join/${code}`;
  try {
    const dataUrl = await QRCode.toDataURL(joinUrl, {
      width: 360,
      margin: 2,
      color: { dark: '#0a0e1a', light: '#ffffff' },
    });
    return res.json({ roomCode: code, joinUrl, qrDataUrl: dataUrl });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to generate room QR code.' });
  }
});

// ─── Isolated /arcade Socket.IO Namespace ────────────────────

function safeArcadeOn(socket, event, handler) {
  socket.on(event, (...args) => {
    try {
      return handler(...args);
    } catch (err) {
      const msg = err && typeof err === 'object' && typeof err.message === 'string' ? err.message : 'Unexpected error';
      console.error(`[Arcade] Handler error on ${event}:`, msg);
      const replyErr = { ok: false, code: 'INVALID_PAYLOAD', error: 'Invalid request payload.' };
      if (event !== 'disconnect') {
        socket.emit(ARCADE_EVENTS.ERROR, replyErr);
      }
      const maybeAck = args.length > 0 && typeof args[args.length - 1] === 'function' ? args[args.length - 1] : null;
      if (maybeAck) maybeAck(replyErr);
      return undefined;
    }
  });
}

if (arcadeNamespace) {
  arcadeNamespace.on('connection', (socket) => {
    const cookies = auth.parseCookies(socket.handshake && socket.handshake.headers && socket.handshake.headers.cookie);
    const session = auth.verifySessionToken(cookies[auth.SESSION_COOKIE_NAME], SESSION_SECRET);
    const hostUser = session ? arcadeDb.getHostById(session.hostId) : null;
    const isLocalLanHost = !auth.isCloudMode() && isLoopbackAddress(socket.handshake && socket.handshake.address);

    safeArcadeOn(socket, ARCADE_EVENTS.CREATE_ROOM, (payload, ack) => {
      const reply = (obj) => { if (typeof ack === 'function') ack(obj); };
      if (!hostUser && !isLocalLanHost) {
        const err = { ok: false, code: 'HOST_AUTH_REQUIRED', error: 'Sign in as a Host to create a room.' };
        socket.emit(ARCADE_EVENTS.ERROR, err);
        return reply(err);
      }
      const cfg = (payload && typeof payload === 'object') ? payload : {};
      const result = roomManager.createRoom({
        hostSocket: socket,
        hostUser: hostUser || { id: null, username: 'Local Host' },
        topology: cfg.topology,
        tier: cfg.tier,
        modifier: cfg.modifier,
        gameId: cfg.gameId,
        mode: cfg.mode,
        totalRounds: cfg.totalRounds,
      });
      if (!result.ok) {
        socket.emit(ARCADE_EVENTS.ERROR, result);
        return reply(result);
      }
      return reply({ ok: true, roomCode: result.room.code });
    });

    safeArcadeOn(socket, ARCADE_EVENTS.UPDATE_ROOM_CONFIG, (payload, ack) => {
      const reply = (obj) => { if (typeof ack === 'function') ack(obj); };
      const cfg = (payload && typeof payload === 'object') ? payload : {};
      const result = roomManager.updateRoomConfig({
        socketId: socket.id,
        roomCode: cfg.roomCode,
        topology: cfg.topology,
        tier: cfg.tier,
        modifier: cfg.modifier,
        mode: cfg.mode,
        totalRounds: cfg.totalRounds,
      });
      if (!result.ok) socket.emit(ARCADE_EVENTS.ERROR, result);
      return reply(result.ok ? { ok: true } : result);
    });

    safeArcadeOn(socket, START_DEMO_EVENT, (payload, ack) => {
      const reply = (obj) => { if (typeof ack === 'function') ack(obj); };
      const cfg = (payload && typeof payload === 'object') ? payload : {};
      const result = demoSandbox.createDemoSession({
        hostSocket: socket,
        topology: cfg.topology,
        mode: cfg.mode,
        tier: cfg.tier,
        totalRounds: cfg.totalRounds,
        clientIp: auth.getClientIp(socket),
      });
      if (!result.ok) {
        socket.emit(ARCADE_EVENTS.ERROR, result);
        return reply(result);
      }
      return reply({ ok: true, roomCode: result.roomCode, botCount: result.botSeatIds.length });
    });

    safeArcadeOn(socket, ARCADE_EVENTS.JOIN_ROOM, (payload, ack) => {
      const reply = (obj) => { if (typeof ack === 'function') ack(obj); };
      const ip = auth.getClientIp(socket);
      if (joinRateLimiter.isBlocked(ip)) {
        const err = { ok: false, code: 'RATE_LIMITED', error: 'Too many invalid room codes. Wait 1 minute and try again.' };
        socket.emit(ARCADE_EVENTS.ERROR, err);
        return reply(err);
      }
      const data = (payload && typeof payload === 'object') ? payload : {};
      const result = roomManager.joinRoom({
        socket,
        roomCode: data.roomCode,
        name: data.name,
        emoji: data.emoji,
        tier: data.tier,
        confirmed18Plus: Boolean(data.confirmed18Plus),
        clientIp: ip,
      });
      if (!result.ok) {
        socket.emit(ARCADE_EVENTS.ERROR, result);
        return reply(result);
      }
      if (demoSandbox.isDemoRoom(result.room.code)) {
        demoSandbox.bindHumanSeat(result.room.code, result.seat.seatId);
      }
      return reply({ ok: true, roomCode: result.room.code, seatId: result.seat.seatId, reconnectToken: result.seat.reconnectToken });
    });

    safeArcadeOn(socket, ARCADE_EVENTS.REJOIN_ROOM, (payload, ack) => {
      const reply = (obj) => { if (typeof ack === 'function') ack(obj); };
      const ip = auth.getClientIp(socket);
      if (joinRateLimiter.isBlocked(ip)) {
        const err = { ok: false, code: 'RATE_LIMITED', error: 'Too many invalid reconnect attempts. Wait 1 minute and try again.' };
        socket.emit(ARCADE_EVENTS.ERROR, err);
        return reply(err);
      }
      const data = (payload && typeof payload === 'object') ? payload : {};
      const result = roomManager.rejoinRoom({
        socket,
        roomCode: data.roomCode,
        seatId: data.seatId,
        reconnectToken: data.reconnectToken,
        clientIp: ip,
      });
      if (!result.ok) socket.emit(ARCADE_EVENTS.ERROR, result);
      return reply(result.ok ? { ok: true, roomCode: result.room.code, seatId: result.seat.seatId } : result);
    });

    safeArcadeOn(socket, ARCADE_EVENTS.START_GAME, (payload, ack) => {
      const reply = (obj) => { if (typeof ack === 'function') ack(obj); };
      const data = (payload && typeof payload === 'object') ? payload : {};
      const result = roomManager.startGame({ socketId: socket.id, roomCode: data.roomCode });
      if (!result.ok) socket.emit(ARCADE_EVENTS.ERROR, result);
      return reply(result.ok ? { ok: true } : result);
    });

    safeArcadeOn(socket, ARCADE_EVENTS.PLAYER_ACTION, (payload, ack) => {
      const reply = (obj) => { if (typeof ack === 'function') ack(obj); };
      const data = (payload && typeof payload === 'object') ? payload : {};
      const result = roomManager.applyPlayerAction({
        socketId: socket.id,
        roomCode: data.roomCode,
        seatIdOverride: data.seatId,
        action: data.action,
      });
      if (!result.ok) socket.emit(ARCADE_EVENTS.ERROR, result);
      return reply(result.ok ? { ok: true } : result);
    });

    safeArcadeOn(socket, ARCADE_EVENTS.HOST_ACTION, (payload, ack) => {
      const reply = (obj) => { if (typeof ack === 'function') ack(obj); };
      const data = (payload && typeof payload === 'object') ? payload : {};
      const result = roomManager.applyHostAction({
        socketId: socket.id,
        roomCode: data.roomCode,
        action: data.action,
      });
      if (!result.ok) socket.emit(ARCADE_EVENTS.ERROR, result);
      return reply(result.ok ? { ok: true } : result);
    });

    safeArcadeOn(socket, 'disconnect', () => {
      demoSandbox.handleHostDisconnect(socket.id);
      roomManager.handleDisconnect(socket.id);
    });
  });
}

const gameManager = new GameManager(io);
gameManager.enablePersistentHistory();
const imposterManager = new ImposterManager(io, gameManager);

let selectedGame = 'wedgeWars'; // 'wedgeWars' | 'imposter'

function registerHostSocket(socket, mode, suppliedToken) {
  if (!isAuthorizedHostSocket(socket, suppliedToken)) {
    console.warn(`Rejected unauthorized host registration (${mode}): ${socket.id}`);
    socket.emit(EVENTS.GAME_ERROR, { message: 'Host access requires localhost or valid host token' });
    return;
  }
  if (gameManager.hostSocket && gameManager.hostSocket !== socket && suppliedToken !== HOST_TOKEN && !isLoopbackAddress(socket.handshake && socket.handshake.address)) {
    socket.emit(EVENTS.GAME_ERROR, { message: 'Host already connected' });
    return;
  }
  gameManager.hostSocket = socket;
  console.log(`Host registered (${mode}): ${socket.id}`);

  // Send current lobby state to newly connected host
  socket.emit(EVENTS.LOBBY_UPDATE, {
    players: Array.from(gameManager.players.values())
      .filter(p => !p.disconnected)
      .map(p => ({
        id: p.id, name: p.name, emoji: p.emoji,
        score: p.score, wedges: p.wedges, wedgeColors: p.wedgeColors,
      })),
    selectedGame,
  });

  // Restore active TV screen if host refreshed mid-game
  if (imposterManager.isActive()) {
    imposterManager.syncHostState(socket);
  } else if (gameManager.state !== GAME_STATES.LOBBY) {
    gameManager.syncHostState(socket);
  }
}

io.on('connection', (socket) => {
  console.log(`Socket connected: ${socket.id}`);

  // Immediately inform newly connected clients which lobby game is active
  socket.emit(EVENTS.LOBBY_GAME_SELECTED, { gameType: selectedGame });

  // ── Auto-identify host from query param (authorized localhost or token only) ──
  if (socket.handshake.query && socket.handshake.query.role === 'host') {
    registerHostSocket(socket, 'auto');
  }

  // ── Also support manual registration as fallback ──
  socket.on('register:host', (payload) => {
    const token = (payload && typeof payload === 'object') ? payload.hostToken : undefined;
    registerHostSocket(socket, 'manual', token);
  });

  // ── Player Events ──
  socket.on(EVENTS.PLAYER_JOIN, (payload) => {
    const { name, emoji, reconnectId, reconnectToken } = (payload && typeof payload === 'object') ? payload : {};
    if (!name || typeof name !== 'string' || name.trim().length === 0) {
      socket.emit(EVENTS.JOIN_ERROR, { message: 'Please enter a valid name' });
      return;
    }
    if (imposterManager.isActive()) {
      if (imposterManager.reconnectPlayer(socket, name.trim(), reconnectId, reconnectToken)) {
        return;
      }
      socket.emit(EVENTS.JOIN_ERROR, { message: 'Game is already in progress' });
      return;
    }
    // Allow up to 12 players in lobby so large Imposter groups can scan before host switches tabs
    const maxPlayers = 12;
    gameManager.addPlayer(socket, name.trim(), emoji || '🎮', reconnectId, false, maxPlayers, reconnectToken);
    if (gameManager.players.has(socket.id)) {
      socket.emit(EVENTS.LOBBY_GAME_SELECTED, { gameType: selectedGame });
    }
  });

  socket.on(EVENTS.PLAYER_ANSWER, (payload) => {
    if (imposterManager.isActive()) return;
    const { answer, timestamp } = (payload && typeof payload === 'object') ? payload : {};
    // Route to appropriate handler based on round type
    if (gameManager.questions && Array.isArray(gameManager.questions.rounds) && gameManager.currentRound < gameManager.questions.rounds.length) {
      const roundData = gameManager.questions.rounds[gameManager.currentRound];
      if (roundData && roundData.roundType === 'grabBag') {
        gameManager.submitGrabBagPick(socket.id, answer);
      } else {
        gameManager.submitAnswer(socket.id, answer, timestamp);
      }
    } else {
      gameManager.submitAnswer(socket.id, answer, timestamp);
    }
  });

  socket.on(EVENTS.PLAYER_BUZZ, () => {
    if (imposterManager.isActive()) return;
    gameManager.handleBuzz(socket.id);
  });

  socket.on(EVENTS.PLAYER_CATEGORY_PICK, (payload) => {
    if (imposterManager.isActive()) return;
    const { categoryId } = (payload && typeof payload === 'object') ? payload : {};
    gameManager.handleCategoryPick(socket.id, categoryId);
  });

  socket.on(EVENTS.PLAYER_WEDGE_PICK, (payload) => {
    if (imposterManager.isActive()) return;
    const { categoryId } = (payload && typeof payload === 'object') ? payload : {};
    gameManager.handleWedgePick(socket.id, categoryId);
  });

  // Steal answer (player submits after buzzing)
  socket.on(EVENTS.PLAYER_STEAL_ANSWER, (payload) => {
    if (imposterManager.isActive()) return;
    const { answer } = (payload && typeof payload === 'object') ? payload : {};
    gameManager.submitStealAnswer(socket.id, answer);
  });

  // Final Wager player actions
  socket.on(EVENTS.PLAYER_WAGER, (payload) => {
    if (imposterManager.isActive()) return;
    const amount = (payload && typeof payload === 'object') ? payload.amount : payload;
    gameManager.submitFinalWager(socket.id, amount);
  });

  socket.on(EVENTS.PLAYER_FINAL_ANSWER, (payload) => {
    if (imposterManager.isActive()) return;
    const answer = (payload && typeof payload === 'object') ? payload.answer : payload;
    gameManager.submitFinalAnswer(socket.id, answer);
  });

  // Rubber-band Lifelines (Hint & Co-op Phone-a-Friend)
  socket.on(EVENTS.PLAYER_USE_HINT, () => {
    if (imposterManager.isActive()) return;
    gameManager.handleUseHint(socket.id);
  });

  socket.on(EVENTS.PLAYER_PHONE_FRIEND, (payload) => {
    if (imposterManager.isActive()) return;
    const helperId = (payload && typeof payload === 'object') ? payload.helperId : payload;
    gameManager.handlePhoneAFriend(socket.id, helperId);
  });

  // ── Imposter Player Events ──
  socket.on(IMPOSTER_EVENTS.PLAYER_READY, () => {
    imposterManager.handlePlayerReady(socket.id);
  });

  socket.on(IMPOSTER_EVENTS.INTERMISSION_SUBMIT, (payload) => {
    const data = (payload && typeof payload === 'object') ? payload : {};
    imposterManager.handleIntermissionSubmit(socket.id, data);
  });

  socket.on(IMPOSTER_EVENTS.PLAYER_VOTE, (payload) => {
    const { targetId } = (payload && typeof payload === 'object') ? payload : {};
    imposterManager.handlePlayerVote(socket.id, targetId);
  });

  socket.on(IMPOSTER_EVENTS.PLAYER_GUESS, (payload) => {
    const { guess } = (payload && typeof payload === 'object') ? payload : {};
    imposterManager.handleImposterGuess(socket.id, guess);
  });

  // ── Host Events ──
  socket.on(EVENTS.HOST_SELECT_GAME, (payload) => {
    if (socket !== gameManager.hostSocket) return;
    const { gameType } = (payload && typeof payload === 'object') ? payload : {};
    if (gameType !== 'wedgeWars' && gameType !== 'imposter') return;
    selectedGame = gameType;
    io.emit(EVENTS.LOBBY_GAME_SELECTED, { gameType: selectedGame });
    console.log(`Lobby game selected: ${selectedGame}`);
  });

  socket.on(EVENTS.HOST_START_GAME, (settings) => {
    if (socket !== gameManager.hostSocket) return;
    const cfg = (settings && typeof settings === 'object') ? settings : {};
    const gameType = cfg.gameType || selectedGame;
    selectedGame = gameType;
    if (gameType === 'imposter') {
      if (gameManager.state !== GAME_STATES.LOBBY && gameManager.state !== GAME_STATES.GAME_OVER) return;
      imposterManager.startGame(cfg);
    } else {
      if (imposterManager.isActive() && imposterManager.state !== IMPOSTER_STATES.GAME_OVER) return;
      const connectedCount = Array.from(gameManager.players.values()).filter(p => !p.disconnected).length;
      if (connectedCount > 8) {
        socket.emit(EVENTS.GAME_ERROR, { message: 'Wedge Wars supports up to 8 players (Imposter supports up to 12)' });
        return;
      }
      imposterManager.returnToLobby();
      gameManager.startGame(cfg);
    }
  });

  socket.on(EVENTS.HOST_OVERRIDE, (payload) => {
    if (socket !== gameManager.hostSocket) return;
    const { playerId, correct } = (payload && typeof payload === 'object') ? payload : {};
    gameManager.overrideVerdict(playerId, correct);
  });

  socket.on(EVENTS.HOST_FINAL_OVERRIDE, (payload) => {
    if (socket !== gameManager.hostSocket) return;
    const { playerId, correct } = (payload && typeof payload === 'object') ? payload : {};
    gameManager.overrideFinalVerdict(playerId, correct);
  });

  socket.on(EVENTS.HOST_PAUSE, () => {
    if (socket !== gameManager.hostSocket) return;
    if (imposterManager.isActive()) {
      imposterManager.handlePause();
    } else {
      gameManager.handlePause();
    }
  });

  socket.on(EVENTS.HOST_RESUME, () => {
    if (socket !== gameManager.hostSocket) return;
    if (imposterManager.isActive()) {
      imposterManager.handleResume();
    } else {
      gameManager.handleResume();
    }
  });

  socket.on(EVENTS.HOST_ADVANCE, (payload) => {
    if (socket !== gameManager.hostSocket) return;
    const fromState = (payload && typeof payload === 'object') ? payload.fromState : undefined;
    if (imposterManager.isActive()) {
      imposterManager.advance(fromState);
    } else {
      gameManager.advance(fromState);
    }
  });

  socket.on(EVENTS.RETURN_TO_LOBBY, () => {
    if (socket !== gameManager.hostSocket) return;
    imposterManager.returnToLobby();
    gameManager.returnToLobby();
  });

  // ── Imposter Host Events ──
  socket.on(IMPOSTER_EVENTS.HOST_NEXT_SPEAKER, () => {
    if (socket !== gameManager.hostSocket) return;
    imposterManager.nextSpeaker();
  });

  socket.on(IMPOSTER_EVENTS.HOST_END_INTERMISSION, () => {
    if (socket !== gameManager.hostSocket) return;
    imposterManager.endIntermission();
  });

  socket.on(IMPOSTER_EVENTS.HOST_ANOTHER_CLUE_ROUND, () => {
    if (socket !== gameManager.hostSocket) return;
    imposterManager.startClues(true);
  });

  socket.on(IMPOSTER_EVENTS.HOST_START_VOTING, () => {
    if (socket !== gameManager.hostSocket) return;
    imposterManager.startVoting();
  });

  socket.on(IMPOSTER_EVENTS.HOST_END_VOTING, () => {
    if (socket !== gameManager.hostSocket) return;
    imposterManager.resolveVotes();
  });

  socket.on(IMPOSTER_EVENTS.HOST_OVERRIDE_GUESS, (payload) => {
    if (socket !== gameManager.hostSocket) return;
    const { correct } = (payload && typeof payload === 'object') ? payload : {};
    imposterManager.overrideGuessVerdict(correct);
  });

  socket.on(IMPOSTER_EVENTS.HOST_NEXT_ROUND, () => {
    if (socket !== gameManager.hostSocket) return;
    imposterManager.advance();
  });

  // ── Disconnect ──
  socket.on('disconnect', () => {
    console.log(`Socket disconnected: ${socket.id}`);
    if (socket === gameManager.hostSocket) {
      gameManager.hostSocket = null;
      console.log('Host disconnected');
    }
    const impActive = imposterManager.isActive();
    gameManager.removePlayer(socket.id, impActive);
    if (impActive) {
      imposterManager.handlePlayerDisconnect(socket.id, { graceMs: 45000 });
    }
  });
});

// ─── Start Server ──────────────────────────────────────────

async function start() {
  if (typeof server.on === 'function') {
    server.on('error', (err) => {
      console.error(`[Server] Failed to listen on port ${activePort}:`, err && err.message ? err.message : err);
      process.exitCode = 1;
    });
  }
  server.listen(activePort, '0.0.0.0', async () => {
    const addr = typeof server.address === 'function' ? server.address() : null;
    if (addr && typeof addr.port === 'number') {
      activePort = addr.port;
    }
    syncAllowedOrigins(activePort);
    await generateQR(activePort);

    console.log('');
    console.log('╔════════════════════════════════════════════════╗');
    console.log('║       Double J\'s Arcade Wedge Wars Server            ║');
    console.log('╠════════════════════════════════════════════════╣');
    console.log(`║  TV Display:  http://${localIP}:${activePort}/wedge-wars/tv`);
    console.log(`║  Player URL:  http://${localIP}:${activePort}/wedge-wars/play/`);
    console.log(`║  Local:       http://localhost:${activePort}/wedge-wars/tv`);
    console.log('╚════════════════════════════════════════════════╝');
    console.log('');
  });
}

function gracefulShutdown() {
  try { arcadeDb.close(); } catch { /* ignore on shutdown */ }
  if (typeof server.close === 'function') {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1500).unref();
  } else {
    process.exit(0);
  }
}

process.once('SIGTERM', gracefulShutdown);
process.once('SIGINT', gracefulShutdown);

start();
