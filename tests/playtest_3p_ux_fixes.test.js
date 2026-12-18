const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('3-player playtest fixes: scoped N skip, phone pause overlay, compact 1280x800 Game Over, Grab Bag turn cleanup, and full-color wedge emoji', () => {
  const hostJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'host', 'host.js'), 'utf8');
  const hostCss = fs.readFileSync(path.join(__dirname, '..', 'public', 'host', 'host.css'), 'utf8');
  const playerHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'player', 'index.html'), 'utf8');
  const playerJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'player', 'player.js'), 'utf8');
  const playerCss = fs.readFileSync(path.join(__dirname, '..', 'public', 'player', 'player.css'), 'utf8');

  // Bug #1: Compact Game Over media query so awards + Play Again / Back to Lobby fit 1280x800
  assert.ok(hostCss.includes('@media (max-height: 920px)'), 'host.css must include compact Game Over rules for 1280x800');
  assert.ok(/\.gameover-actions\s*\{\r?\n\s*margin-top:\s*4px;/.test(hostCss), 'Compact Game Over must tighten gameover-actions margin');

  // Bug #2: handleForceSkip scopes advanceFromServer to current screen state to prevent skipping Q1
  const skipStart = hostJs.indexOf('function handleForceSkip()');
  const skipEnd = hostJs.indexOf('function handleSpacePress()', skipStart);
  const skipBlock = hostJs.slice(skipStart, skipEnd);
  assert.ok(skipBlock.includes('roundIntro: GAME_STATES.ROUND_INTRO'), 'handleForceSkip must scope roundIntro');
  assert.ok(skipBlock.includes('advanceFromServer(scopedFromState)'), 'handleForceSkip must pass scopedFromState');

  // Bug #3: Phone Pause overlay shown on GAME_PAUSED and hidden on GAME_RESUMED / RETURN_TO_LOBBY
  assert.ok(playerHtml.includes('id="phonePauseOverlay"'), 'player index.html must include #phonePauseOverlay');
  assert.ok(playerJs.includes("dom.phonePauseOverlay.classList.remove('hidden')"), 'GAME_PAUSED must show #phonePauseOverlay');
  assert.ok(playerJs.includes("dom.phonePauseOverlay.classList.add('hidden')"), 'GAME_RESUMED/RETURN_TO_LOBBY must hide #phonePauseOverlay');

  // Bug #4: Grab Bag boardComplete clears active-turn ring; Wedge Pick emoji sits outside gradient text clip
  const gbStart = hostJs.indexOf('if (data.boardComplete && Array.isArray(data.correctIndices))');
  const gbBlock = hostJs.slice(gbStart, gbStart + 450);
  assert.ok(gbBlock.includes("el.classList.remove('answered')"), 'Grab Bag boardComplete must clear active-turn .answered ring');
  assert.ok(playerJs.includes('wedge-pick-title-icon') && playerJs.includes('wedge-pick-title-text'), 'Wedge Pick emoji must be isolated from gradient text clip');
  assert.ok(playerCss.includes('.wedge-pick-title-text'), 'player.css must apply gradient clip only to .wedge-pick-title-text');

  // Bug #5: Override explanation wraps instead of truncating with ellipsis
  assert.ok(/\.override-explanation\s*\{[^}]*white-space:\s*normal/.test(hostCss), 'Free-Text override explanation must wrap cleanly');
});
