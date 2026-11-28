const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('P3: player UI uses CSS overscroll-behavior-y: none instead of non-passive touchmove + getComputedStyle ancestor loop', () => {
  const jsSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'player', 'player.js'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'player', 'player.css'), 'utf8');

  assert.equal(
    jsSrc.includes("{ passive: false }"),
    false,
    'player.js must not register a non-passive document.body touchmove listener'
  );
  assert.ok(
    /overscroll-behavior-y\s*:\s*none/.test(cssSrc),
    'player.css must declare overscroll-behavior-y: none'
  );
});
