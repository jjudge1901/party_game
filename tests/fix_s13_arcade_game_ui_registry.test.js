'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('S13: public/arcade/arcade.js uses a central ARCADE_GAME_UI registry instead of scattered gameId branches', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'arcade', 'arcade.js'), 'utf8');
  assert.match(src, /const ARCADE_GAME_UI = Object\.freeze\(/);
  assert.match(src, /function getGameUiMeta\(/);
  const directBranches = src.match(/gameId === 'out_of_context'/g) || [];
  assert.ok(directBranches.length <= 2, `Expected <= 2 direct gameId === 'out_of_context' checks (board/phone dispatch), found ${directBranches.length}`);
});
