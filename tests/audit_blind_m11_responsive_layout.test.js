'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');

test('Blind M11: arcade.css prevents 360px horizontal overflow on host-grid, form-row-2, selects, and avatar-grid', () => {
  const css = fs.readFileSync(path.join(root, 'public', 'arcade', 'arcade.css'), 'utf8');
  assert.ok(css.includes('.host-grid > *'), 'arcade.css must apply min-width: 0 to .host-grid children');
  assert.ok(css.includes('repeat(2, minmax(0, 1fr))'), '.form-row-2 must use minmax(0, 1fr) tracks');
  assert.ok(css.includes('repeat(6, minmax(0, 1fr))'), '.avatar-grid must use minmax(0, 1fr) tracks');
  assert.ok(css.includes('grid-template-columns: minmax(0, 1fr);'), '860px mobile stack must use minmax(0, 1fr)');
  assert.ok(css.includes('max-width: 100%;'), 'inputs/selects must constrain max-width: 100%');
});

test('Blind M11: player.css replaces rigid 8-column narrow emoji grid with auto-fill minmax(42px, 1fr)', () => {
  const css = fs.readFileSync(path.join(root, 'public', 'player', 'player.css'), 'utf8');
  assert.equal(css.includes('grid-template-columns: repeat(8, 1fr);'), false, 'Base emoji grid must not hardcode repeat(8, 1fr)');
  assert.ok(css.includes('repeat(auto-fill, minmax(42px, 1fr))'), 'Base emoji grid must auto-fill >=42px targets for 360px phones');
  assert.ok(css.includes('repeat(8, minmax(0, 1fr))'), 'Larger screens (>=480px) can use 8 minmax(0, 1fr) columns');
});

test('Blind M11: host.css keeps TV lobby settings and difficulty labels unclipped at 1440x900', () => {
  const css = fs.readFileSync(path.join(root, 'public', 'host', 'host.css'), 'utf8');
  assert.ok(css.includes('grid-template-columns: repeat(3, minmax(0, 1fr));'), '.difficulty-grid must use minmax(0, 1fr)');
  assert.ok(css.includes('.difficulty-grid .setting-btn'), 'host.css must constrain difficulty setting buttons');
  assert.ok(css.includes('text-overflow: ellipsis;'), 'difficulty buttons must not clip text outside borders');
  assert.ok(css.includes('@media (max-height: 1100px)'), 'host.css must compact lobby height for 900px TVs');
});

test('Blind M11: /demo mobile callout avoids hardcoded "on the right" and constrains narrow grids', () => {
  const html = fs.readFileSync(path.join(root, 'public', 'arcade', 'demo.html'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'public', 'arcade', 'demo.css'), 'utf8');
  assert.equal(html.includes('simulated phone on the right'), false, 'demo.html must not say "on the right" since phone stacks below on mobile');
  assert.ok(css.includes('.demo-stage-grid > *'), 'demo.css must apply min-width: 0 to split-screen grid children');
  assert.ok(css.includes('grid-template-columns: minmax(0, 1fr);'), 'demo.css mobile stack must use minmax(0, 1fr)');
});
