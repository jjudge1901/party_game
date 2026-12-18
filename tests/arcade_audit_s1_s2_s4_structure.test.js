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
