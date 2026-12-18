'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { createRoomManager } = require('../server/engine/roomManager');

test('S1: Arcade HTTP routes and /arcade Socket.IO namespace are extracted from server/index.js with zero circular demoSandbox closure', () => {
  const root = path.join(__dirname, '..');
  const routesPath = path.join(root, 'server', 'routes', 'arcadeRoutes.js');
  const socketPath = path.join(root, 'server', 'sockets', 'arcadeSocket.js');
  assert.equal(fs.existsSync(routesPath), true, 'server/routes/arcadeRoutes.js must exist');
  assert.equal(fs.existsSync(socketPath), true, 'server/sockets/arcadeSocket.js must exist');

  const { registerArcadeRoutes } = require(routesPath);
  const { registerArcadeSocket } = require(socketPath);
  assert.equal(typeof registerArcadeRoutes, 'function');
  assert.equal(typeof registerArcadeSocket, 'function');

  // roomManager supports clean post-construction channel listener subscription (no circular closure)
  const rm = createRoomManager({ namespace: { sockets: new Map() } });
  assert.equal(typeof rm.addChannelListener, 'function');
  const seen = [];
  const off = rm.addChannelListener((snap) => seen.push(snap.roomCode));
  const created = rm.createRoom({ hostSocket: null, hostUser: { id: null, username: 'Host' } });
  assert.deepEqual(seen, [created.room.code]);
  off();
  rm.createRoom({ hostSocket: null, hostUser: { id: null, username: 'Host2' } });
  assert.equal(seen.length, 1, 'Unsubscribing listener must stop notifications');

  // server/index.js stays lean and removes `let demoSandbox = null` circular late-binding
  const idxSrc = fs.readFileSync(path.join(root, 'server', 'index.js'), 'utf8');
  assert.equal(idxSrc.includes('let demoSandbox = null'), false, 'Circular late-binding demoSandbox closure must be removed');
  const idxLines = idxSrc.split(/\r?\n/).length;
  assert.ok(idxLines < 550, `server/index.js should stay lean (< 550 lines), currently ${idxLines}`);
});

test('S2: LifelineManager is decoupled from Wedge Wars socket-helpers and computes helper bonuses purely without mutating player scores', () => {
  const root = path.join(__dirname, '..');
  const lifelinesSrc = fs.readFileSync(path.join(root, 'server', 'engine', 'lifelines.js'), 'utf8');
  assert.equal(lifelinesSrc.includes('socket-helpers'), false, 'LifelineManager must not depend on Wedge Wars socket-helpers');
  assert.equal(lifelinesSrc.includes('socket.emit'), false, 'LifelineManager must not emit sockets directly');

  const bridgePath = path.join(root, 'server', 'engine', 'wedgeWarsLifelineBridge.js');
  assert.equal(fs.existsSync(bridgePath), true, 'Wedge Wars lifeline bridge module must exist');

  const { LifelineManager } = require('../server/engine/lifelines');
  const lm = new LifelineManager();
  const players = new Map([
    ['p1', { id: 'p1', name: 'Maya', emoji: '🦄', tier: 'family_k5', score: 100, disconnected: false }],
    ['p2', { id: 'p2', name: 'Dad', emoji: '🦁', tier: 'adult_standard', score: 300, disconnected: false }],
  ]);
  lm.initForGame(players);
  lm.requestPhoneAFriend({ callerId: 'p1', helperId: 'p2', players });

  const bonuses = lm.computeHelperBonuses({
    results: [{ playerId: 'p1', correct: true, points: 200 }],
    players,
  });
  assert.equal(bonuses.length, 1);
  assert.equal(bonuses[0].bonusPoints, 100);
  assert.equal(players.get('p2').score, 300, 'computeHelperBonuses must be pure and not mutate helper.score');
});

test('S4: roomManager executes pluggable GamePlugin descriptors without hardcoded WYR logic and carOfflineRunner uses CAR_GAMES table', () => {
  const customPlugin = {
    id: 'mock_buzz',
    allowedPlayerActions: new Set(['BUZZ']),
    sanitizeMode: (mode) => (mode === 'blitz' ? 'blitz' : 'standard'),
    selectItems: ({ count }) => Array.from({ length: count }, (_, i) => ({ id: `m_${i}` })),
    createGameState: ({ seats, items, room }) => ({
      phase: 'LIVE',
      mode: room.mode,
      seats,
      items,
      buzzedBy: null,
    }),
    reducer: {
      applyAction: (st, act) => (act.type === 'BUZZ' ? Object.assign({}, st, { buzzedBy: act.seatId }) : st),
      projectPublic: (st) => ({ phase: st.phase, buzzedBy: st.buzzedBy }),
      projectPrivate: (st, seatId) => ({ screenMode: 'INPUT', seatId, wonBuzz: st.buzzedBy === seatId }),
      projectMc: (st) => ({ phase: st.phase }),
    },
  };

  const sockets = new Map();
  const makeSock = (id) => {
    const s = { id, emitted: [], emit(ev, payload) { this.emitted.push({ ev, payload }); } };
    sockets.set(id, s);
    return s;
  };
  const rm = createRoomManager({ namespace: { sockets }, plugins: { mock_buzz: customPlugin } });
  const host = makeSock('s4-host');
  const p1 = makeSock('s4-p1');
  const p2 = makeSock('s4-p2');

  const created = rm.createRoom({ hostSocket: host, gameId: 'mock_buzz', mode: 'blitz', totalRounds: 2 });
  assert.equal(created.ok, true);
  assert.equal(created.room.gameId, 'mock_buzz');
  assert.equal(created.room.mode, 'blitz');

  const j1 = rm.joinRoom({ socket: p1, roomCode: created.room.code, name: 'Alice' });
  rm.joinRoom({ socket: p2, roomCode: created.room.code, name: 'Bob' });
  assert.equal(rm.startGame({ socketId: host.id, roomCode: created.room.code }).ok, true);

  const buzzRes = rm.applyPlayerAction({ socketId: p1.id, roomCode: created.room.code, action: { type: 'BUZZ' } });
  assert.equal(buzzRes.ok, true, 'Custom plugin allowedPlayerActions must be honored by roomManager');
  assert.equal(rm.getRoom(created.room.code).gameState.buzzedBy, j1.seat.seatId);

  const runnerSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'arcade', 'carOfflineRunner.js'), 'utf8');
  assert.equal(runnerSrc.includes('const CAR_GAMES'), true, 'carOfflineRunner.js must dispatch via CAR_GAMES descriptor map');
});
