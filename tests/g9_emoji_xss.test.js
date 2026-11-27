'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const GameManager = require('../server/gameManager');
const { EVENTS, AVATAR_EMOJIS } = require('../public/shared/socket-helpers');

function createMockSocket(id) {
  return { id, emitted: [], emit(event, data) { this.emitted.push({ event, data }); } };
}

test('G9: addPlayer allowlists emoji against AVATAR_EMOJIS and validates name length/chars', (t) => {
  const gm = new GameManager({ emit() {} });
  t.after(() => { gm._clearTimer(); gm._clearStealWindow(); });

  const s1 = createMockSocket('p1');
  gm.addPlayer(s1, 'Bob', '<img src=x onerror=alert(1)>');
  const bob = gm.players.get('p1');
  assert.ok(bob, 'valid name with bad emoji should still join with default safe emoji');
  assert.equal(bob.emoji, '🎮', 'unlisted/HTML emoji must fall back to safe default 🎮');
  assert.ok(AVATAR_EMOJIS.includes(bob.emoji));

  const s2 = createMockSocket('p2');
  gm.addPlayer(s2, '<script>alert(1)</script>', '🦊');
  assert.equal(gm.players.has('p2'), false, 'HTML/special-char name must be rejected');
  assert.equal(s2.emitted[0].event, EVENTS.JOIN_ERROR);
});

test('G9: host.js escapes all emoji/avatar and playerId interpolations into innerHTML', () => {
  const hostSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'host', 'host.js'), 'utf8');
  const unsafeEmojiPattern = /'\s*\+\s*\([a-zA-Z0-9_.]+\.(?:emoji|playerEmoji)\s*\|\|/;
  assert.equal(
    unsafeEmojiPattern.test(hostSrc),
    false,
    'host.js must wrap all emoji/playerEmoji interpolations in escapeHTML(...)'
  );
  assert.equal(
    hostSrc.includes('data-player-id="\' + r.playerId + \'"'),
    false,
    'host.js must escape r.playerId in data-player-id attribute'
  );
});
