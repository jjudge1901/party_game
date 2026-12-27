'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { ROUND_TYPES } = require('../public/shared/socket-helpers');

const rootDir = path.join(__dirname, '..');
const hostHtml = fs.readFileSync(path.join(rootDir, 'public', 'host', 'index.html'), 'utf8');
const hostCss = fs.readFileSync(path.join(rootDir, 'public', 'host', 'host.css'), 'utf8');
const hostJs = fs.readFileSync(path.join(rootDir, 'public', 'host', 'host.js'), 'utf8');
const playerHtml = fs.readFileSync(path.join(rootDir, 'public', 'player', 'index.html'), 'utf8');
const playerCss = fs.readFileSync(path.join(rootDir, 'public', 'player', 'player.css'), 'utf8');
const playerJs = fs.readFileSync(path.join(rootDir, 'public', 'player', 'player.js'), 'utf8');

test('A4.3: Wedge Wars TV & Phone load Style B (16-Bit Pixel) tokens and persist LITE preference', () => {
  assert.ok(hostHtml.includes('/shared/doublejs-theme.css'), 'host/index.html must load doublejs-theme.css');
  assert.ok(playerHtml.includes('/shared/doublejs-theme.css'), 'player/index.html must load doublejs-theme.css');
  assert.match(hostHtml, /<body[^>]*class="[^"]*\bdj-body\b[^"]*"[^>]*data-theme="pixel"/, 'host body must lock to Double J Style B pixel theme');
  assert.match(playerHtml, /<body[^>]*class="[^"]*\bdj-body\b[^"]*"[^>]*data-theme="pixel"/, 'player body must lock to Double J Style B pixel theme');
  assert.ok(!hostHtml.includes('id="wwThemeAnalogBtn"') && !hostHtml.includes('id="wwThemePixelBtn"') && hostHtml.includes('id="wwLiteModeBtn"'), 'host lobby must remove Style A/B toggle and keep LITE MODE control');
  assert.ok(hostHtml.includes('dj-hud-pill dj-ww-theme-btn'), 'host display control must use defined .dj-hud-pill class from doublejs-theme.css');
  assert.ok(hostCss.includes('.dj-body') && hostCss.includes('--dj-'), 'host.css must skin Wedge Wars TV with Double J tokens');
  assert.ok(playerCss.includes('.dj-body') && playerCss.includes('--dj-'), 'player.css must skin Wedge Wars Phone with Double J tokens');
  assert.ok(hostJs.includes('dj_theme') && hostJs.includes('dj_lite'), 'host.js must persist Style B dj_theme and dj_lite');
  assert.ok(playerJs.includes('dj_lite'), 'player.js must hydrate dj_lite and lock Style B pixel theme');
  // Offline & perf guardrails
  assert.ok(!hostCss.includes('fonts.googleapis.com') && !playerCss.includes('fonts.googleapis.com'), 'Wedge Wars CSS must not import external Google Fonts');
});

test('A4.3: Double J Pick display copy replaces Switchagories while keeping internal switchagories key intact', () => {
  const swRound = ROUND_TYPES.find((r) => r.id === 'switchagories');
  assert.ok(swRound, 'ROUND_TYPES must preserve internal id "switchagories"');
  assert.equal(swRound.name, 'Double J Pick', 'ROUND_TYPES switchagories display name must be "Double J Pick"');

  assert.ok(hostJs.includes('Double J Pick'), 'host.js must display "Double J Pick"');
  assert.ok(!hostJs.includes("'🔀 Switchagories'") && !hostJs.includes('🔄 Switchagories'), 'host.js must not show "Switchagories" user copy');
  assert.ok(playerJs.includes("dom.roundTypeBadge.textContent = 'Double J Pick'"), 'player.js must display "Double J Pick" badge');
  assert.ok(!playerJs.includes("= 'Switchagories'"), 'player.js must not show "Switchagories" user copy');
});

test('A4.3: Wedge Wars enforces odd [3, 5, 7] rounds in UI and host settings handler', () => {
  const roundSectionMatch = hostHtml.match(/id="roundCountButtons"[\s\S]*?<\/div>/);
  assert.ok(roundSectionMatch, '#roundCountButtons must exist in host/index.html');
  const values = Array.from(roundSectionMatch[0].matchAll(/data-value="(\d+)"/g)).map((m) => Number(m[1]));
  assert.deepEqual(values, [3, 5, 7], 'Wedge Wars round buttons must offer only odd [3, 5, 7] rounds');
  assert.ok(hostJs.includes('[3, 5, 7]'), 'host.js must enforce odd [3, 5, 7] rounds when setting state.settings.rounds');
});

test('A4.3: Earned wedges render only as 6-slice circular SVG pies (no linear dots/bars)', () => {
  assert.ok(hostJs.includes('function createWedgePie('), 'host.js must keep and reuse createWedgePie()');
  assert.ok(!playerJs.includes('game-over__wedge-dot'), 'player.js must not render linear .game-over__wedge-dot circles');
  assert.ok(playerJs.includes('game-over__wedge-pie'), 'player.js must render a 6-slice circular SVG pie on Game Over');
  assert.ok(playerJs.includes('http://www.w3.org/2000/svg'), 'player.js Game Over wedge pie must use SVG 6-slice geometry');
});
