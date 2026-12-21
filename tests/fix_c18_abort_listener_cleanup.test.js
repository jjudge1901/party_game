'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('C18: geminiClient uses sleepWithAbort with removeEventListener cleanup in both OpenAI and Gemini retry loops', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server', 'geminiClient.js'), 'utf8');
  assert.match(src, /function sleepWithAbort\(/);
  assert.match(src, /signal\.removeEventListener\('abort', onAbort\)/);
  const calls = src.match(/sleepWithAbort\(/g) || [];
  assert.ok(calls.length >= 3, `Expected definition + 2 retry-loop calls to sleepWithAbort, found ${calls.length}`);
});
