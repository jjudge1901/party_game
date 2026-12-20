'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('C5: questionGenerator logs warnings instead of silently swallowing history I/O errors', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server', 'questionGenerator.js'), 'utf8');
  assert.equal(src.includes('catch (_) {'), false, 'loadPersistedHistory must not silently swallow errors');
  assert.equal(src.includes('writeFile(HISTORY_PATH, payload, \'utf8\').catch(() => {})'), false, 'savePersistedHistory must not silently swallow writeFile errors');
});
