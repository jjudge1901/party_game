'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const GameManager = require('../server/gameManager');

test('C14: _scheduleTimer catches rejected async timer callbacks without unhandledRejection', async () => {
  const io = { emit() {}, to() { return { emit() {} }; }, sockets: { sockets: new Map() } };
  const gm = new GameManager(io);

  let unhandled = null;
  const onUnhandled = (err) => { unhandled = err; };
  process.once('unhandledRejection', onUnhandled);
  try {
    gm._scheduleTimer(5, async () => {
      throw new Error('Simulated async timer failure');
    });
    await new Promise((r) => setTimeout(r, 40));
  } finally {
    process.removeListener('unhandledRejection', onUnhandled);
    gm._clearTimer();
  }

  assert.equal(unhandled, null, 'Async timer callback rejection must be caught inside _scheduleTimer');
});

test('C14: safeSocketOn in server/index.js attaches .catch() to returned Promises', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server', 'index.js'), 'utf8');
  assert.match(src, /function safeSocketOn[\s\S]{0,600}\.then === 'function'[\s\S]{0,120}\.catch\(/);
});
