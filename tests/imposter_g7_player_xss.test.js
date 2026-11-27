'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('Imposter G7: player.js escapes all emoji/categoryEmoji interpolations into innerHTML', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'player', 'player.js'), 'utf8');
  const unsafeHtmlPattern = /<[^>]+>'\s*\+\s*\([a-zA-Z0-9_.]+\.(?:emoji|fromEmoji|categoryEmoji)\s*\|\|/;
  assert.equal(
    unsafeHtmlPattern.test(src),
    false,
    'player.js must wrap emoji, fromEmoji, and categoryEmoji interpolations inside HTML strings in escapeHtml(...)'
  );
});
