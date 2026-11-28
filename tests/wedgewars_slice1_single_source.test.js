'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const shared = require('../public/shared/socket-helpers');
const scoring = require('../server/scoring');
const geminiClient = require('../server/geminiClient');

const roundModules = {
  standard: require('../server/roundTypes/standardRound'),
  freeText: require('../server/roundTypes/freeTextRound'),
  blitz: require('../server/roundTypes/blitzRound'),
  closeCall: require('../server/roundTypes/closeCallRound'),
  grabBag: require('../server/roundTypes/grabBagRound'),
  switchagories: require('../server/roundTypes/switchagoriesRound'),
  steal: require('../server/roundTypes/stealRound'),
};

test('Slice 1: WEDGE_WARS_POINTS, DIFFICULTY_LEVELS, and ROUND_CONFIGS are single-sourced in socket-helpers.js', () => {
  assert.ok(shared.WEDGE_WARS_POINTS, 'WEDGE_WARS_POINTS must be exported from socket-helpers.js');
  assert.strictEqual(scoring.POINTS, shared.WEDGE_WARS_POINTS, 'server/scoring.js POINTS must reference shared WEDGE_WARS_POINTS');

  assert.ok(Array.isArray(shared.DIFFICULTY_LEVELS) && shared.DIFFICULTY_LEVELS.length === 5, '5 DIFFICULTY_LEVELS must be exported');
  for (const level of shared.DIFFICULTY_LEVELS) {
    assert.equal(
      geminiClient.getDifficultyDescription(level.id),
      level.promptDescription,
      `geminiClient promptDescription for ${level.id} must come from DIFFICULTY_LEVELS`
    );
  }

  for (const [roundId, mod] of Object.entries(roundModules)) {
    assert.strictEqual(
      mod.config,
      shared.ROUND_CONFIGS[roundId],
      `roundTypes/${roundId}Round.js config must reference shared ROUND_CONFIGS.${roundId}`
    );
  }

  const hostJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'host', 'host.js'), 'utf8');
  assert.ok(hostJs.includes('WEDGE_WARS_POINTS.closeCall'), 'host.js Close Call ladder must read WEDGE_WARS_POINTS.closeCall');
  assert.ok(hostJs.includes('DIFFICULTY_LEVELS'), 'host.js difficulty hints must read shared DIFFICULTY_LEVELS');
});
