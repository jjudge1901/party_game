'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const EventEmitter = require('node:events');

const { EVENTS } = require('../public/shared/socket-helpers');

function createMockSocket(id, handshake = {}) {
  const ee = new EventEmitter();
  ee.id = id;
  ee.handshake = handshake;
  ee.emitted = [];
  ee.emit = function (event, data) {
    ee.emitted.push({ event, data });
    return true;
  };
  ee.triggerServerHandler = function (event, ...args) {
    for (const fn of ee.listeners(event)) fn(...args);
  };
  return ee;
}

function loadServerHarness() {
  const indexPath = require.resolve('../server/index.js');
  const socketioPath = require.resolve('socket.io');
  const origSocketIoCache = require.cache[socketioPath];
  const origIndexCache = require.cache[indexPath];
  const origCreateServer = http.createServer;
  let connectionHandler = null;
  let capturedIoOptions = null;

  class FakeIoServer {
    constructor(_srv, opts) {
      capturedIoOptions = opts;
    }
    on(event, handler) {
      if (event === 'connection') connectionHandler = handler;
    }
    emit() {}
  }

  require.cache[socketioPath] = {
    id: socketioPath,
    filename: socketioPath,
    loaded: true,
    exports: { Server: FakeIoServer },
  };
  delete require.cache[indexPath];
  http.createServer = () => ({ listen(_p, _h, cb) { if (typeof cb === 'function') cb(); } });

  try {
    require(indexPath);
  } finally {
    http.createServer = origCreateServer;
    if (origSocketIoCache) require.cache[socketioPath] = origSocketIoCache;
    else delete require.cache[socketioPath];
    if (origIndexCache) require.cache[indexPath] = origIndexCache;
    else delete require.cache[indexPath];
  }

  return { connectionHandler, capturedIoOptions };
}

test('G10: Socket.IO CORS does not allow wildcard origin "*"', () => {
  const indexSrc = fs.readFileSync(path.join(__dirname, '..', 'server', 'index.js'), 'utf8');
  assert.equal(indexSrc.includes("origin: '*'"), false, 'server/index.js must not configure wildcard CORS origin "*"');

  const { capturedIoOptions } = loadServerHarness();
  assert.ok(capturedIoOptions && capturedIoOptions.cors);
  assert.notEqual(capturedIoOptions.cors.origin, '*');
});

test('G10: remote LAN socket cannot claim or hijack host role via ?role=host or register:host', () => {
  const { connectionHandler } = loadServerHarness();

  // Legitimate loopback host connects first
  const localHost = createMockSocket('host-local', {
    address: '127.0.0.1',
    query: { role: 'host' },
  });
  connectionHandler(localHost);
  assert.ok(
    localHost.emitted.some(e => e.event === EVENTS.LOBBY_UPDATE),
    'loopback host should register and receive LOBBY_UPDATE'
  );

  // Remote LAN attacker attempts ?role=host and register:host
  const attacker = createMockSocket('attacker-lan', {
    address: '192.168.1.99',
    query: { role: 'host' },
  });
  connectionHandler(attacker);
  attacker.triggerServerHandler('register:host');

  assert.equal(
    attacker.emitted.some(e => e.event === EVENTS.LOBBY_UPDATE),
    false,
    'unauthenticated remote LAN socket must be rejected from host registration'
  );
});
