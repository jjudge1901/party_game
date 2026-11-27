const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('G24: README.md documents Gemini 2.5 Flash and the N force-skip host keyboard shortcut', () => {
  const readme = fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8');
  assert.ok(readme.includes('Gemini 2.5 Flash'), 'README.md must match gemini-2.5-flash in server/geminiClient.js');
  assert.ok(!readme.includes('Gemini 2.0 Flash'), 'README.md must not reference stale Gemini 2.0 Flash');
  assert.ok(/\|\s*`N`\s*\|/.test(readme), 'README.md must document the N host keyboard shortcut');
});
