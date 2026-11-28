const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('C8: player.js selectstart listener handles Text node targets without throwing TypeError', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'player', 'player.js'), 'utf8');
  const startIdx = src.indexOf('function preventMobileIssues()');
  assert.ok(startIdx > 0, 'preventMobileIssues must exist in player.js');
  const endIdx = src.indexOf('// BOOT', startIdx);
  const snippet = src.slice(startIdx, endIdx) + '\n;preventMobileIssues();';

  const listeners = {};
  const sandbox = {
    document: {
      body: { addEventListener() {}, scrollTop: 0 },
      addEventListener(evt, fn) { listeners[evt] = fn; },
      querySelectorAll() { return []; },
    },
    window: { visualViewport: null },
  };

  vm.runInNewContext(snippet, sandbox);
  assert.equal(typeof listeners.selectstart, 'function', 'selectstart listener must be registered');

  // Simulate browser firing selectstart on a Text node (no .closest method, has parentElement)
  let prevented = false;
  const textNodeTarget = {
    nodeType: 3,
    parentElement: { closest: (sel) => sel === 'button' },
  };
  assert.doesNotThrow(() => {
    listeners.selectstart({ target: textNodeTarget, preventDefault() { prevented = true; } });
  }, 'selectstart on a Text node must not throw TypeError');
  assert.equal(prevented, true, 'Text node inside button should still prevent selection');

  // Also test null target
  assert.doesNotThrow(() => {
    listeners.selectstart({ target: null, preventDefault() {} });
  });
});
