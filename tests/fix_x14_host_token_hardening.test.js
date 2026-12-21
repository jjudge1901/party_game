'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('X14: server/index.js resolves HOST_TOKEN from handshake.auth.hostToken and uses constant-time compare on reconnect', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server', 'index.js'), 'utf8');
  assert.match(src, /handshake\.auth\s*&&\s*socket\.handshake\.auth\.hostToken/, 'Should accept HOST_TOKEN via socket.handshake.auth.hostToken');
  assert.doesNotMatch(src, /suppliedToken !== HOST_TOKEN/, 'Must not use non-constant-time !== on raw suppliedToken at reconnect check');
});
