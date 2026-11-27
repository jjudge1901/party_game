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
const http = require('http');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { Server } = require('socket.io');
const QRCode = require('qrcode');

const { EVENTS } = require(path.join(__dirname, '..', 'public', 'shared', 'socket-helpers.js'));
const GameManager = require('./gameManager');

const PORT = process.env.PORT || 3000;

// ─── Express Setup ──────────────────────────────────────────

const app = express();
const server = http.createServer(app);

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

// Legacy routes
app.get('/host', (req, res) => res.redirect('/wedge-wars/tv'));
app.get('/player', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'player', 'index.html'));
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

// Generate QR code at startup
async function generateQR() {
  const url = `http://${localIP}:${PORT}/wedge-wars/play/`;
  try {
    qrDataUrl = await QRCode.toDataURL(url, {
      width: 300,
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
    port: PORT,
    playerUrl: `http://${localIP}:${PORT}/wedge-wars/play/`,
    hostUrl: `http://${localIP}:${PORT}/wedge-wars/tv`,
    qrDataUrl,
  });
});

// ─── Socket.io Setup ───────────────────────────────────────

const HOST_TOKEN = process.env.HOST_TOKEN || crypto.randomBytes(16).toString('hex');
const allowedOrigins = new Set([
  `http://localhost:${PORT}`,
  `http://127.0.0.1:${PORT}`,
  `http://${localIP}:${PORT}`,
]);

function isLoopbackAddress(addr) {
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

function isAuthorizedHostSocket(socket, suppliedToken) {
  const token = suppliedToken || (socket.handshake && socket.handshake.query && socket.handshake.query.hostToken);
  if (token && token === HOST_TOKEN) return true;
  const addr = socket.handshake && socket.handshake.address;
  return isLoopbackAddress(addr);
}

const io = new Server(server, {
  cors: {
    origin: (origin, cb) => {
      if (!origin || allowedOrigins.has(origin)) {
        return cb(null, true);
      }
      return cb(new Error('Origin not allowed'));
    },
  },
});

const gameManager = new GameManager(io);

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
  });
}

io.on('connection', (socket) => {
  console.log(`Socket connected: ${socket.id}`);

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
    const { name, emoji, reconnectId } = (payload && typeof payload === 'object') ? payload : {};
    if (!name || typeof name !== 'string' || name.trim().length === 0) {
      socket.emit(EVENTS.JOIN_ERROR, { message: 'Please enter a valid name' });
      return;
    }
    gameManager.addPlayer(socket, name.trim(), emoji || '🎮', reconnectId);
  });

  socket.on(EVENTS.PLAYER_ANSWER, (payload) => {
    const { answer, timestamp } = (payload && typeof payload === 'object') ? payload : {};
    // Route to appropriate handler based on round type
    if (gameManager.questions && gameManager.currentRound < gameManager.questions.rounds.length) {
      const roundData = gameManager.questions.rounds[gameManager.currentRound];
      if (roundData.roundType === 'grabBag') {
        gameManager.submitGrabBagPick(socket.id, answer);
      } else {
        gameManager.submitAnswer(socket.id, answer, timestamp);
      }
    } else {
      gameManager.submitAnswer(socket.id, answer, timestamp);
    }
  });

  socket.on(EVENTS.PLAYER_BUZZ, () => {
    gameManager.handleBuzz(socket.id);
  });

  socket.on(EVENTS.PLAYER_CATEGORY_PICK, (payload) => {
    const { categoryId } = (payload && typeof payload === 'object') ? payload : {};
    gameManager.handleCategoryPick(socket.id, categoryId);
  });

  socket.on(EVENTS.PLAYER_WEDGE_PICK, (payload) => {
    const { categoryId } = (payload && typeof payload === 'object') ? payload : {};
    gameManager.handleWedgePick(socket.id, categoryId);
  });

  // Steal answer (player submits after buzzing)
  socket.on(EVENTS.PLAYER_STEAL_ANSWER, (payload) => {
    const { answer } = (payload && typeof payload === 'object') ? payload : {};
    gameManager.submitStealAnswer(socket.id, answer);
  });

  // ── Host Events ──
  socket.on(EVENTS.HOST_START_GAME, (settings) => {
    if (socket !== gameManager.hostSocket) return;
    gameManager.startGame((settings && typeof settings === 'object') ? settings : {});
  });

  socket.on(EVENTS.HOST_OVERRIDE, (payload) => {
    if (socket !== gameManager.hostSocket) return;
    const { playerId, correct } = (payload && typeof payload === 'object') ? payload : {};
    gameManager.overrideVerdict(playerId, correct);
  });

  socket.on(EVENTS.HOST_PAUSE, () => {
    if (socket !== gameManager.hostSocket) return;
    gameManager.handlePause();
  });

  socket.on(EVENTS.HOST_RESUME, () => {
    if (socket !== gameManager.hostSocket) return;
    gameManager.handleResume();
  });

  socket.on(EVENTS.HOST_ADVANCE, (payload) => {
    if (socket !== gameManager.hostSocket) return;
    const fromState = (payload && typeof payload === 'object') ? payload.fromState : undefined;
    gameManager.advance(fromState);
  });

  socket.on(EVENTS.RETURN_TO_LOBBY, () => {
    if (socket !== gameManager.hostSocket) return;
    gameManager.returnToLobby();
  });

  // ── Disconnect ──
  socket.on('disconnect', () => {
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
  await generateQR();

  server.listen(PORT, '0.0.0.0', () => {
    console.log('');
    console.log('╔════════════════════════════════════════════════╗');
    console.log('║       Double J\'s Arcade Wedge Wars Server            ║');
    console.log('╠════════════════════════════════════════════════╣');
    console.log(`║  TV Display:  http://${localIP}:${PORT}/wedge-wars/tv`);
    console.log(`║  Player URL:  http://${localIP}:${PORT}/wedge-wars/play/`);
    console.log(`║  Local:       http://localhost:${PORT}/wedge-wars/tv`);
    console.log('╚════════════════════════════════════════════════╝');
    console.log('');
  });
}

start();
