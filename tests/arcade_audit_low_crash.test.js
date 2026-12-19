'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const http = require('node:http');

test('C11: gracefulShutdown drains server/sockets before closing SQLite database', () => {
  const indexPath = require.resolve('../server/index.js');
  const sioPath = require.resolve('socket.io');
  const dbPath = require.resolve('../server/db.js');

  const origCreateServer = http.createServer;
  const origSioCache = require.cache[sioPath];
  const origDbCache = require.cache[dbPath];
  const origIndexCache = require.cache[indexPath];
  const origExit = process.exit;
  const origPort = process.env.PORT;
  const beforeSigterm = process.listeners('SIGTERM');
  const beforeSigint = process.listeners('SIGINT');

  const events = [];
  let pendingCloseCb = null;

  const fakeHttpServer = new EventEmitter();
  fakeHttpServer.listen = (_port, _host, cb) => {
    if (typeof cb === 'function') cb();
  };
  fakeHttpServer.address = () => ({ port: 0 });
  fakeHttpServer.close = (cb) => {
    events.push('server.close:start');
    pendingCloseCb = cb;
  };

  class FakeServer {
    on() {}
    emit() {}
    of() {
      return {
        sockets: new Map(),
        on() {},
        to() { return { emit() {} }; },
        emit() {},
      };
    }
    close(cb) {
      events.push('io.close:start');
      fakeHttpServer.close(cb);
    }
  }

  const fakeDb = {
    close() {
      events.push('db.close');
    },
    getHostByUsername() { return null; },
    getHostById() { return null; },
  };

  try {
    process.env.PORT = '0';
    http.createServer = () => fakeHttpServer;
    require.cache[sioPath] = { id: sioPath, filename: sioPath, loaded: true, exports: { Server: FakeServer } };
    require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { createArcadeDb: () => fakeDb } };
    delete require.cache[indexPath];

    process.exit = (code) => {
      events.push(`exit:${code}`);
    };

    require(indexPath);

    const addedSigterm = process.listeners('SIGTERM').filter((fn) => !beforeSigterm.includes(fn));
    assert.equal(addedSigterm.length, 1, 'server/index.js must register a SIGTERM handler');

    // Trigger graceful shutdown
    addedSigterm[0]();

    assert.equal(
      events.includes('db.close'),
      false,
      `SQLite must NOT close before server drains in-flight requests (got: ${JSON.stringify(events)})`
    );
    assert.equal(typeof pendingCloseCb, 'function', 'Shutdown must wait on close callback');

    // Finish draining
    pendingCloseCb();

    const dbIdx = events.indexOf('db.close');
    const closeStartIdx = events.indexOf('server.close:start');
    const exitIdx = events.indexOf('exit:0');
    assert.ok(closeStartIdx >= 0, 'server.close must be initiated');
    assert.ok(dbIdx > closeStartIdx, `db.close must run after server.close drains (events: ${JSON.stringify(events)})`);
    assert.ok(exitIdx > dbIdx, `process.exit(0) must run after db.close (events: ${JSON.stringify(events)})`);
  } finally {
    process.listeners('SIGTERM')
      .filter((fn) => !beforeSigterm.includes(fn))
      .forEach((fn) => process.removeListener('SIGTERM', fn));
    process.listeners('SIGINT')
      .filter((fn) => !beforeSigint.includes(fn))
      .forEach((fn) => process.removeListener('SIGINT', fn));
    process.exit = origExit;
    if (origPort === undefined) delete process.env.PORT; else process.env.PORT = origPort;
    http.createServer = origCreateServer;
    require.cache[sioPath] = origSioCache;
    require.cache[dbPath] = origDbCache;
    if (origIndexCache) require.cache[indexPath] = origIndexCache;
    else delete require.cache[indexPath];
  }
});

test('C12: handleResume still fires phase and steal callbacks when paused at 0ms remaining', async () => {
  const GameManager = require('../server/gameManager');
  const io = { emit() {} };
  const gm = new GameManager(io);

  let mainFired = 0;
  let stealFired = 0;
  try {
    gm._scheduleTimer(5000, () => { mainFired++; });
    gm._scheduleStealTimer(5000, () => { stealFired++; });
    // Simulate pause occurring right at or past deadline before callback executes
    gm.timerEndTime = Date.now() - 5;
    gm.stealEndTime = Date.now() - 5;

    gm.handlePause();
    assert.equal(gm.timerRemaining, 0, 'Main timerRemaining should clamp to 0 at boundary');
    assert.equal(gm.stealRemaining, 0, 'Steal stealRemaining should clamp to 0 at boundary');

    gm.handleResume();
    await new Promise((r) => setTimeout(r, 40));

    assert.equal(mainFired, 1, 'Main phase timer callback must fire after resume when paused at 0ms remaining');
    assert.equal(stealFired, 1, 'Steal timer callback must fire after resume when paused at 0ms remaining');
  } finally {
    gm._clearTimer();
    gm._clearStealWindow();
  }
});
