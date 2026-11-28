const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('C12: player.js disconnect/connect resets state.joinPending and re-validates join form when not yet joined', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'player', 'player.js'), 'utf8');
  const connectIdx = src.indexOf("socket.on('connect'");
  const disconnectIdx = src.indexOf("socket.on('disconnect'", connectIdx);
  const reconnectIdx = src.indexOf("socket.on('reconnect_attempt'", disconnectIdx);
  const connectBlock = src.slice(connectIdx, disconnectIdx);
  const disconnectBlock = src.slice(disconnectIdx, reconnectIdx);

  assert.ok(
    connectBlock.includes('state.joinPending = false') || disconnectBlock.includes('state.joinPending = false'),
    'connect or disconnect handler must reset state.joinPending = false so #joinBtn is not permanently stuck disabled'
  );
  assert.ok(
    connectBlock.includes('validateJoinForm()') || disconnectBlock.includes('validateJoinForm()'),
    'connect or disconnect handler must re-enable #joinBtn via validateJoinForm() when joinPending was stuck'
  );
});
