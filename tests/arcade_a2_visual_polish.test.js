'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

test('A2 Visual Polish: visual-polish.css defines prominent clock, couch avatars, OKLCH banners, tabular-nums, and reduced-motion guard', () => {
  const css = fs.readFileSync(path.join(ROOT, 'public', 'shared', 'visual-polish.css'), 'utf8');
  assert.equal(css.includes('font-variant-numeric: tabular-nums'), true);
  assert.equal(css.includes('.timer-circle'), true);
  assert.equal(css.includes('.player-indicator .indicator-avatar'), true);
  assert.equal(css.includes('.round-intro-container'), true);
  assert.equal(css.includes('in oklch'), true);
  assert.equal(css.includes('min-height: 44px'), true);
  assert.equal(css.includes('prefers-reduced-motion: reduce'), true);
  assert.equal(css.includes('@media (max-height: 920px)'), true, 'Must preserve 1280x800 compact TV height');
});

test('A2 Visual Polish: loaded across all 5 HTML surfaces and cached by Service Worker', () => {
  const htmlFiles = [
    path.join(ROOT, 'public', 'host', 'index.html'),
    path.join(ROOT, 'public', 'player', 'index.html'),
    path.join(ROOT, 'public', 'arcade', 'index.html'),
    path.join(ROOT, 'public', 'arcade', 'car.html'),
    path.join(ROOT, 'public', 'arcade', 'demo.html'),
  ];
  for (const file of htmlFiles) {
    const src = fs.readFileSync(file, 'utf8');
    assert.equal(src.includes('/shared/visual-polish.css'), true, `${path.basename(file)} must link /shared/visual-polish.css`);
  }

  const sw = fs.readFileSync(path.join(ROOT, 'public', 'sw.js'), 'utf8');
  assert.equal(sw.includes('/shared/visual-polish.css'), true, 'sw.js must precache /shared/visual-polish.css');
});

test('S5: visual-polish.css urgent countdown selector matches .timer-urgent toggled by host.js', () => {
  const css = fs.readFileSync(path.join(ROOT, 'public', 'shared', 'visual-polish.css'), 'utf8');
  assert.equal(css.includes('.timer-circle.timer-urgent'), true, 'Must style .timer-circle.timer-urgent');
  assert.equal(css.includes('.timer-circle.urgent'), false, 'Remove dead .timer-circle.urgent selector');
  assert.equal(css.includes('.timer-circle.warning'), false, 'Remove dead .timer-circle.warning selector');
});
