/* ============================================================
   Double J's Arcade: Wedge Wars — Server Entry Point
   ============================================================ */

require('dotenv/config');

// Prevent server crash on unhandled rejections
process.on('unhandledRejection', (err) => {
  const msg = err && typeof err === 'object' && 'message' in err ? err.message : String(err);
  console.error('[Server] Unhandled rejection (server stays running):', msg);
});

const express = require('express');
const http = require('http');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { Server } = require('socket.io');
const QRCode = require('qrcode');

const { EVENTS, GAME_STATES } = require(path.join(__dirname, '..', 'public', 'shared', 'socket-helpers.js'));
const { createArcadeDb } = require('./db');
const auth = require('./auth');
const { createRoomManager } = require('./engine/roomManager');
const { createDemoSandbox } = require('./engine/demoSandbox');
const { registerArcadeRoutes } = require('./routes/arcadeRoutes');
const { registerArcadeSocket } = require('./sockets/arcadeSocket');
const GameManager = require('./gameManager');
const { isOfflineOnlyEnv } = require('./questionGenerator');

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
  app.set('trust proxy', auth.getTrustedProxyHops() || 1);
}
const server = http.createServer(app);

app.use(auth.securityHeadersMiddleware());
app.use(express.json({ limit: '64kb' }));

function sendLegacyPage(res, ...relParts) {
  if (auth.isCloudMode()) {
    return res.status(503).type('text/plain').send('Legacy Wedge Wars is LAN-only in cloud mode. Play live rooms at /arcade or try /demo.');
  }
  return res.sendFile(path.join(__dirname, '..', 'public', ...relParts));
}

// Block legacy /host and /player static trees in cloud mode before express.static
app.use((req, res, next) => {
  if (!auth.isCloudMode()) return next();
  let normalizedPath;
  try {
    normalizedPath = decodeURIComponent(req.path).toLowerCase();
  } catch (err) {
    console.warn('[HTTP] Malformed request path rejected:', err && err.message ? err.message : err);
    return res.status(400).type('text/plain').send('Bad request path.');
  }
  if (normalizedPath === '/host' || normalizedPath === '/host/') return res.redirect('/arcade');
  if (/^\/(host|player)(\/|$)/.test(normalizedPath)) return sendLegacyPage(res);
  return next();
});

// Serve static files from /public (short cache on assets; no-cache on HTML & sw.js)
app.use(express.static(path.join(__dirname, '..', 'public'), {
  maxAge: '5m',
  setHeaders(res, filePath) {
    if (filePath.endsWith('.html') || filePath.endsWith(`${path.sep}sw.js`)) {
      res.setHeader('Cache-Control', 'no-cache');
    }
  },
}));

// Inline JJ coin SVG favicon so browsers never log HTTP 404 on /favicon.ico
const FAVICON_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="30" fill="#181412" stroke="#f2b632" stroke-width="4"/><text x="32" y="42" text-anchor="middle" font-family="sans-serif" font-weight="900" font-size="28" fill="#f2b632">JJ</text></svg>';
app.get('/favicon.ico', (_req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=86400');
  return res.type('image/svg+xml').send(FAVICON_SVG);
});

// Route "/" → /arcade in cloud mode, or player join page on LAN
app.get('/', (_req, res) => (auth.isCloudMode() ? res.redirect('/arcade') : sendLegacyPage(res, 'player', 'index.html')));
app.get(['/wedge-wars/play', '/wedge-wars/play/', '/player'], (_req, res) => sendLegacyPage(res, 'player', 'index.html'));
app.get('/wedge-wars/tv', (_req, res) => sendLegacyPage(res, 'host', 'index.html'));
app.get('/host', (_req, res) => res.redirect(auth.isCloudMode() ? '/arcade' : '/wedge-wars/tv'));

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
  const baseUrl = auth.isCloudMode() ? auth.getPublicOrigin() : `http://${localIP}:${port}`;
  if (!baseUrl) { qrDataUrl = null; return; }
  const url = `${baseUrl}/wedge-wars/play/`;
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
  const cloud = auth.isCloudMode();
  const origin = cloud ? auth.getPublicOrigin() : `http://${localIP}:${activePort}`;
  res.json({
    localIP: cloud ? null : localIP,
    port: cloud ? null : activePort,
    playerUrl: `${origin}/wedge-wars/play/`,
    hostUrl: `${origin}/wedge-wars/tv`,
    qrDataUrl,
    wedgeWarsOfflineOnly: isOfflineOnlyEnv(),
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

function resolveHostToken(socket, suppliedToken) {
  if (suppliedToken !== undefined) return suppliedToken;
  if (socket && socket.handshake && socket.handshake.auth && socket.handshake.auth.hostToken) {
    return socket.handshake.auth.hostToken;
  }
  return socket && socket.handshake && socket.handshake.query ? socket.handshake.query.hostToken : undefined;
}

function hasValidHostToken(socket, suppliedToken) {
  const token = resolveHostToken(socket, suppliedToken);
  return typeof token === 'string' && token.length > 0 && auth.constantTimeEquals(token, HOST_TOKEN);
}

function isAuthorizedHostSocket(socket, suppliedToken) {
  if (hasValidHostToken(socket, suppliedToken)) return true;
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

// ─── GameArcade REST API & Isolated /arcade Namespace ────────

const arcadeNamespace = typeof io.of === 'function' ? io.of('/arcade') : null;
const demoRateLimiter = auth.createRateLimiter({ max: 20, windowMs: 10 * 60 * 1000 });
const roomManager = createRoomManager({
  namespace: arcadeNamespace,
  db: arcadeDb,
  joinRateLimiter,
});
const demoSandbox = createDemoSandbox({
  roomManager,
  namespace: arcadeNamespace,
  rateLimiter: demoRateLimiter,
});

const arcadeDeps = {
  auth, arcadeDb, roomManager, demoSandbox,
  sessionSecret: SESSION_SECRET,
  sessionRevocations: auth.createSessionRevocationStore({ db: arcadeDb }),
  authRateLimiter, joinRateLimiter, isLoopbackAddress,
  getLocalOrigin: () => `http://${localIP}:${activePort}`,
};
registerArcadeRoutes(app, arcadeDeps);
registerArcadeSocket(arcadeNamespace, arcadeDeps);

const gameManager = new GameManager(io);
gameManager.enablePersistentHistory();

function registerHostSocket(socket, mode, suppliedToken) {
  if (!isAuthorizedHostSocket(socket, suppliedToken)) {
    console.warn(`Rejected unauthorized host registration (${mode}): ${socket.id}`);
    socket.emit(EVENTS.GAME_ERROR, { message: 'Host access requires localhost or valid host token' });
    return;
  }
  if (gameManager.hostSocket && gameManager.hostSocket !== socket && !hasValidHostToken(socket, suppliedToken) && !isLoopbackAddress(socket.handshake && socket.handshake.address)) {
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
  });

  // Restore active TV screen if host refreshed mid-game
  if (gameManager.state !== GAME_STATES.LOBBY) {
    gameManager.syncHostState(socket);
  }
}

function safeSocketOn(socket, event, handler) {
  const onError = (err) => {
    const msg = err && typeof err === 'object' && typeof err.message === 'string' ? err.message : 'Unexpected error';
    console.error(`[Server] Socket handler error on ${event}:`, msg);
    if (event !== 'disconnect') socket.emit(EVENTS.GAME_ERROR, { message: 'Invalid request payload' });
  };
  socket.on(event, (...args) => {
    try {
      const result = handler(...args);
      if (result && typeof result.then === 'function') result.catch(onError);
      return result;
    } catch (err) {
      onError(err);
      return undefined;
    }
  });
}

if (typeof io.use === 'function') {
  io.use((_socket, next) => (auth.isCloudMode() ? next(new Error('Legacy namespace disabled in cloud mode')) : next()));
}

io.on('connection', (socket) => {
  if (auth.isCloudMode()) {
    socket.emit(EVENTS.GAME_ERROR, { message: 'Legacy Wedge Wars is LAN-only in cloud mode. Use /arcade.' });
    if (typeof socket.disconnect === 'function') socket.disconnect(true);
    return;
  }
  console.log(`Socket connected: ${socket.id}`);

  // ── Auto-identify host from query param (authorized localhost or token only) ──
  if (socket.handshake && socket.handshake.query && socket.handshake.query.role === 'host') {
    try {
      registerHostSocket(socket, 'auto');
    } catch (err) {
      console.error('[Server] Auto host registration error:', err && typeof err === 'object' && typeof err.message === 'string' ? err.message : 'Unexpected error');
    }
  }

  // ── Player Events ──
  safeSocketOn(socket, EVENTS.PLAYER_JOIN, (payload) => {
    const { name, emoji, reconnectId, reconnectToken } = (payload && typeof payload === 'object') ? payload : {};
    if (!name || typeof name !== 'string' || name.trim().length === 0) {
      socket.emit(EVENTS.JOIN_ERROR, { message: 'Please enter a valid name' });
      return;
    }
    const safeEmoji = typeof emoji === 'string' && emoji.trim() ? emoji : '🎮';
    gameManager.addPlayer(socket, name.trim(), safeEmoji, reconnectId, false, 8, reconnectToken);
  });

  safeSocketOn(socket, EVENTS.PLAYER_ANSWER, (payload) => {
    const { answer, timestamp } = (payload && typeof payload === 'object') ? payload : {};
    // Route to appropriate handler based on round type
    if (gameManager.questions && Array.isArray(gameManager.questions.rounds) && gameManager.currentRound < gameManager.questions.rounds.length) {
      const roundData = gameManager.questions.rounds[gameManager.currentRound];
      if (roundData && roundData.roundType === 'grabBag') {
        return gameManager.submitGrabBagPick(socket.id, answer);
      } else {
        return gameManager.submitAnswer(socket.id, answer, timestamp);
      }
    } else {
      return gameManager.submitAnswer(socket.id, answer, timestamp);
    }
  });

  safeSocketOn(socket, EVENTS.PLAYER_BUZZ, () => {
    gameManager.handleBuzz(socket.id);
  });

  safeSocketOn(socket, EVENTS.PLAYER_CATEGORY_PICK, (payload) => {
    const { categoryId } = (payload && typeof payload === 'object') ? payload : {};
    gameManager.handleCategoryPick(socket.id, categoryId);
  });

  safeSocketOn(socket, EVENTS.PLAYER_WEDGE_PICK, (payload) => {
    const { categoryId } = (payload && typeof payload === 'object') ? payload : {};
    gameManager.handleWedgePick(socket.id, categoryId);
  });

  // Steal answer (player submits after buzzing)
  safeSocketOn(socket, EVENTS.PLAYER_STEAL_ANSWER, (payload) => {
    const { answer } = (payload && typeof payload === 'object') ? payload : {};
    return gameManager.submitStealAnswer(socket.id, answer);
  });

  // Final Wager player actions
  safeSocketOn(socket, EVENTS.PLAYER_WAGER, (payload) => {
    const amount = (payload && typeof payload === 'object') ? payload.amount : payload;
    gameManager.submitFinalWager(socket.id, amount);
  });

  safeSocketOn(socket, EVENTS.PLAYER_FINAL_ANSWER, (payload) => {
    const answer = (payload && typeof payload === 'object') ? payload.answer : payload;
    gameManager.submitFinalAnswer(socket.id, answer);
  });

  // Rubber-band Lifelines (Hint & Co-op Phone-a-Friend)
  safeSocketOn(socket, EVENTS.PLAYER_USE_HINT, () => {
    gameManager.handleUseHint(socket.id);
  });

  safeSocketOn(socket, EVENTS.PLAYER_PHONE_FRIEND, (payload) => {
    const helperId = (payload && typeof payload === 'object') ? payload.helperId : payload;
    gameManager.handlePhoneAFriend(socket.id, helperId);
  });

  // ── Host Events ──
  safeSocketOn(socket, EVENTS.HOST_START_GAME, (settings) => {
    if (socket !== gameManager.hostSocket) return;
    const cfg = (settings && typeof settings === 'object') ? settings : {};
    const connectedCount = Array.from(gameManager.players.values()).filter(p => !p.disconnected).length;
    if (connectedCount > 8) {
      socket.emit(EVENTS.GAME_ERROR, { message: 'Wedge Wars supports up to 8 players' });
      return;
    }
    return gameManager.startGame(cfg);
  });

  safeSocketOn(socket, EVENTS.HOST_OVERRIDE, (payload) => {
    if (socket !== gameManager.hostSocket) return;
    const { playerId, correct } = (payload && typeof payload === 'object') ? payload : {};
    gameManager.overrideVerdict(playerId, correct);
  });

  safeSocketOn(socket, EVENTS.HOST_FINAL_OVERRIDE, (payload) => {
    if (socket !== gameManager.hostSocket) return;
    const { playerId, correct } = (payload && typeof payload === 'object') ? payload : {};
    gameManager.overrideFinalVerdict(playerId, correct);
  });

  safeSocketOn(socket, EVENTS.HOST_PAUSE, () => {
    if (socket !== gameManager.hostSocket) return;
    gameManager.handlePause();
  });

  safeSocketOn(socket, EVENTS.HOST_RESUME, () => {
    if (socket !== gameManager.hostSocket) return;
    gameManager.handleResume();
  });

  safeSocketOn(socket, EVENTS.HOST_ADVANCE, (payload) => {
    if (socket !== gameManager.hostSocket) return;
    const fromState = (payload && typeof payload === 'object') ? payload.fromState : undefined;
    gameManager.advance(fromState);
  });

  safeSocketOn(socket, EVENTS.RETURN_TO_LOBBY, () => {
    if (socket !== gameManager.hostSocket) return;
    gameManager.returnToLobby();
  });

  // ── Disconnect ──
  safeSocketOn(socket, 'disconnect', () => {
    console.log(`Socket disconnected: ${socket.id}`);
    if (socket === gameManager.hostSocket) {
      gameManager.hostSocket = null;
      console.log('Host disconnected');
    }
    gameManager.removePlayer(socket.id);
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
    console.log('║      Double J\'s Arcade: Wedge Wars Server      ║');
    console.log('╠════════════════════════════════════════════════╣');
    console.log(`║  TV Display:  http://${localIP}:${activePort}/wedge-wars/tv`);
    console.log(`║  Player URL:  http://${localIP}:${activePort}/wedge-wars/play/`);
    console.log(`║  Local:       http://localhost:${activePort}/wedge-wars/tv`);
    console.log('╚════════════════════════════════════════════════╝');
    console.log('');
  });
}

let shuttingDown = false;
function gracefulShutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  let dbClosed = false;
  const finalize = () => {
    if (!dbClosed) {
      dbClosed = true;
      try { arcadeDb.close(); } catch (err) { console.error('[Server] DB close error on shutdown:', err && err.message ? err.message : err); }
    }
    process.exit(0);
  };
  const closeTarget = typeof io.close === 'function' ? io : (typeof server.close === 'function' ? server : null);
  if (closeTarget) {
    setTimeout(finalize, 1500).unref();
    closeTarget.close(finalize);
  } else {
    finalize();
  }
}

process.once('SIGTERM', gracefulShutdown);
process.once('SIGINT', gracefulShutdown);

start();
