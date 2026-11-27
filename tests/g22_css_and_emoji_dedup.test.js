const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { AVATAR_EMOJIS } = require('../public/shared/socket-helpers');

test('G22: AVATAR_EMOJIS has no duplicates and player.css has no invalid composes rule', () => {
  assert.equal(new Set(AVATAR_EMOJIS).size, AVATAR_EMOJIS.length, 'AVATAR_EMOJIS must not contain duplicates');

  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'player', 'player.css'), 'utf8');
  assert.ok(!css.includes('composes:'), 'vanilla CSS must not contain CSS Modules composes: syntax');
});
