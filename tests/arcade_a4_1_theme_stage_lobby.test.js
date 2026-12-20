'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const arcadeConfig = require('../public/shared/arcade-config');
const wouldYouRather = require('../public/shared/games/wouldYouRather');
const arcadeAudio = require('../public/shared/arcade-audio');
const arcadeStage = require('../public/arcade/stageController');

const ROOT = path.join(__dirname, '..');

test('A4.1: Brand labels, odd rounds [3, 5, 7], and internal wire keys stay intact', () => {
  assert.equal(arcadeConfig.BRAND_LABELS.platform, "Double J's Arcade");
  assert.equal(arcadeConfig.BRAND_LABELS.games.would_you_rather, 'Split Decision');
  assert.equal(arcadeConfig.BRAND_LABELS.mechanics.switchagories, 'Double J Pick');
  assert.equal(arcadeConfig.BRAND_LABELS.mechanics.daily_double, 'Double J');
  assert.deepEqual(arcadeConfig.ALLOWED_ROUNDS, [3, 5, 7]);
  assert.deepEqual(wouldYouRather.ALLOWED_ROUNDS, [3, 5, 7]);

  assert.equal(arcadeConfig.sanitizeRounds(3), 3);
  assert.equal(arcadeConfig.sanitizeRounds(4), 5);
  assert.equal(arcadeConfig.sanitizeRounds(5), 5);
  assert.equal(arcadeConfig.sanitizeRounds(6), 5);
  assert.equal(arcadeConfig.sanitizeRounds(7), 7);
  assert.equal(arcadeConfig.sanitizeRounds(8), 7);
  assert.equal(arcadeConfig.sanitizeRounds('bad'), 5);

  const prompts = Array.from({ length: 10 }, (_, i) => ({
    id: `p${i + 1}`,
    optionA: `A${i + 1}`,
    optionB: `B${i + 1}`,
  }));
  const st8 = wouldYouRather.createInitialState({
    seats: [{ seatId: 's1', name: 'A' }, { seatId: 's2', name: 'B' }],
    prompts,
    totalRounds: 8,
  });
  assert.equal(st8.totalRounds, 7, 'Even round count 8 must normalize to odd 7');
  assert.equal(st8.gameId, 'would_you_rather', 'Internal wire key must stay would_you_rather');
});

test('A4.1: Entrance WebP backdrops exist under 200 KB and CSS/HTML obey offline & perf guardrails', () => {
  const styleAPath = path.join(ROOT, 'public', 'assets', 'arcade', 'entrance_style_a.webp');
  const styleBPath = path.join(ROOT, 'public', 'assets', 'arcade', 'entrance_style_b.webp');
  assert.equal(fs.existsSync(styleAPath), true, 'entrance_style_a.webp must exist');
  assert.equal(fs.existsSync(styleBPath), true, 'entrance_style_b.webp must exist');
  assert.ok(fs.statSync(styleAPath).size < 200 * 1024, 'entrance_style_a.webp must be < 200 KB');
  assert.ok(fs.statSync(styleBPath).size < 200 * 1024, 'entrance_style_b.webp must be < 200 KB');

  const themeCss = fs.readFileSync(path.join(ROOT, 'public', 'shared', 'doublejs-theme.css'), 'utf8');
  assert.equal(themeCss.includes('fonts.googleapis.com'), false, 'No external Google Fonts in doublejs-theme.css');
  assert.equal(/blur\((?:[5-9]\d|\d{3,})px\)/.test(themeCss), false, 'No heavy blur(>=50px) in doublejs-theme.css');
  assert.equal(themeCss.includes('[data-theme="analog"]'), true);
  assert.equal(themeCss.includes('[data-theme="pixel"]'), true);
  assert.equal(themeCss.includes('[data-lite="true"]'), true);
  assert.equal(themeCss.includes('.dj-takeover-shell'), true);

  const arcadeHtml = fs.readFileSync(path.join(ROOT, 'public', 'arcade', 'index.html'), 'utf8');
  assert.equal(arcadeHtml.includes('fonts.googleapis.com'), false, 'No external Google Fonts in /arcade/index.html');
  assert.equal(arcadeHtml.includes('id="djHitboxesAnalog"'), true, 'Style A SVG hitbox polygon layer required');
  assert.equal(arcadeHtml.includes('id="djHitboxesPixel"'), true, 'Style B SVG hitbox polygon layer required');
  assert.equal(arcadeHtml.includes('id="hostOperatorSidebar"'), true, '2.1 Host Lobby Operator Settings Sidebar required');
  assert.equal(arcadeHtml.includes('<option value="8">'), false, 'Even round option 8 must be removed from #launchRoundsSelect');
  assert.equal(arcadeHtml.includes('<option value="7">'), true, 'Odd round option 7 must be present in #launchRoundsSelect');

  const swSrc = fs.readFileSync(path.join(ROOT, 'public', 'sw.js'), 'utf8');
  assert.equal(swSrc.includes("CACHE_VERSION = 'v4'"), true, 'sw.js cache version must be bumped to v4');
  assert.equal(swSrc.includes('/shared/doublejs-theme.css'), true, 'sw.js must precache doublejs-theme.css');
  assert.equal(swSrc.includes('/shared/arcade-audio.js'), true, 'sw.js must precache arcade-audio.js');
});

test('A4.1: StageController bypasses ENTRANCE on /join/:code & saved sessions, and guards editable hotkeys', () => {
  assert.equal(arcadeStage.shouldBypassEntrance({ pathname: '/join/CHET' }), true);
  assert.equal(arcadeStage.shouldBypassEntrance({ pathname: '/arcade', hasSavedHost: true }), true);
  assert.equal(arcadeStage.shouldBypassEntrance({ pathname: '/arcade', hasSavedSeat: true }), true);
  assert.equal(arcadeStage.shouldBypassEntrance({ pathname: '/arcade', hash: '#host' }), true);
  assert.equal(arcadeStage.shouldBypassEntrance({ pathname: '/arcade' }), false);

  assert.equal(arcadeStage.isEditableTarget({ tagName: 'INPUT' }), true);
  assert.equal(arcadeStage.isEditableTarget({ tagName: 'SELECT' }), true);
  assert.equal(arcadeStage.isEditableTarget({ tagName: 'TEXTAREA' }), true);
  assert.equal(arcadeStage.isEditableTarget({ tagName: 'DIV', isContentEditable: true }), true);
  assert.equal(arcadeStage.isEditableTarget({ tagName: 'BODY' }), false);

  // Web Audio synth starts muted by default and exposes all 5 arcade cue methods
  assert.equal(arcadeAudio.isEnabled(), false, 'ArcadeAudio must default to muted until SOUND ON');
  assert.equal(typeof arcadeAudio.playCoinDrop, 'function');
  assert.equal(typeof arcadeAudio.playCabinetDegauss, 'function');
  assert.equal(typeof arcadeAudio.playButtonClack, 'function');
  assert.equal(typeof arcadeAudio.playJJStinger, 'function');
  assert.equal(typeof arcadeAudio.playHighScoreArpeggio, 'function');
  assert.equal(arcadeAudio.playCoinDrop(), false, 'Muted audio must return false without creating AudioContext');
});
