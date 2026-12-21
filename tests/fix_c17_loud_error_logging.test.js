'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('C17: arcadeRoutes, questionGenerator, and finalWager log caught errors instead of swallowing silently', () => {
  const routesSrc = fs.readFileSync(path.join(__dirname, '..', 'server', 'routes', 'arcadeRoutes.js'), 'utf8');
  const qgSrc = fs.readFileSync(path.join(__dirname, '..', 'server', 'questionGenerator.js'), 'utf8');
  const fwSrc = fs.readFileSync(path.join(__dirname, '..', 'server', 'finalWager.js'), 'utf8');

  assert.doesNotMatch(routesSrc, /catch\s*\{\s*return res\.status\(500\)/, 'arcadeRoutes must log caught errors before returning 500');
  assert.doesNotMatch(qgSrc, /writeFile\(HISTORY_PATH[\s\S]{0,60}\.catch\(\(\)\s*=>\s*\{\}\)/, 'savePersistedHistory must log write errors');
  assert.match(qgSrc, /catch\s*\(err\)\s*\{\s*console\.warn\('\[QuestionGen\] Failed to load persisted history:/);
  assert.match(fwSrc, /catch\s*\(err\)\s*\{\s*console\.warn\('\[FinalWager\] LLM judge fallback:/);
});
