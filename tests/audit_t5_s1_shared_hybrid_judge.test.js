'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('S1: hybridJudge lives in public/shared/hybridJudge.js, jeopardy.js does not require server/, and geminiClient delegates fuzzyMatchAnswer', () => {
  const sharedPath = path.join(__dirname, '..', 'public', 'shared', 'hybridJudge.js');
  assert.equal(fs.existsSync(sharedPath), true, 'public/shared/hybridJudge.js must exist');

  const jeopardySrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'shared', 'games', 'jeopardy.js'), 'utf8');
  assert.equal(jeopardySrc.includes('../../../server/engine/hybridJudge'), false, 'isomorphic reducer must not require server/');

  const geminiClient = require('../server/geminiClient');
  assert.equal(geminiClient.fuzzyMatchAnswer('Giant Panda', 'giant pandas', ['Panda']), true);
  assert.equal(geminiClient.fuzzyMatchAnswer('Cheetah', 'cheeta', []), true);
  assert.equal(geminiClient.fuzzyMatchAnswer('Saturn', 'Mars', []), false);
});
