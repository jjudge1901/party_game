const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const http = require('node:http');

test('C13: server/index.js validates PORT range 0..65535 and attaches server.on("error") handler', () => {
  const indexPath = require.resolve('../server/index.js');
  const sioPath = require.resolve('socket.io');
  const origCreateServer = http.createServer;
  const origSioCache = require.cache[sioPath];
  const origIndexCache = require.cache[indexPath];
  const origPort = process.env.PORT;

  let listenedPort = null;
  let errorHandlerRegistered = false;
  const fakeHttpServer = new EventEmitter();
  fakeHttpServer.listen = (port, _host, cb) => {
    listenedPort = port;
    if (typeof cb === 'function') cb();
  };
  fakeHttpServer.address = () => ({ port: listenedPort });
  fakeHttpServer.close = (cb) => { if (cb) cb(); };
  const origOn = fakeHttpServer.on.bind(fakeHttpServer);
  fakeHttpServer.on = (ev, fn) => {
    if (ev === 'error') errorHandlerRegistered = true;
    return origOn(ev, fn);
  };

  class FakeServer {
    on() {}
    emit() {}
  }

  try {
    process.env.PORT = '-5';
    http.createServer = () => fakeHttpServer;
    require.cache[sioPath] = { id: sioPath, filename: sioPath, loaded: true, exports: { Server: FakeServer } };
    delete require.cache[indexPath];

    require(indexPath);

    assert.equal(listenedPort, 3000, 'Out-of-range negative PORT must fall back to default 3000');
    assert.equal(errorHandlerRegistered, true, 'http.Server must register an "error" listener');
  } finally {
    if (origPort === undefined) delete process.env.PORT; else process.env.PORT = origPort;
    http.createServer = origCreateServer;
    require.cache[sioPath] = origSioCache;
    if (origIndexCache) require.cache[indexPath] = origIndexCache;
    else delete require.cache[indexPath];
  }
});
