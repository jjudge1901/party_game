'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const closeCallRound = require('../server/roundTypes/closeCallRound');
const verifyPacks = require('../scripts/verify_packs');

test('A12.3b: Close Call runtime guard strips numeric/ranking spoilers while preserving single remake-year disambiguator', () => {
  const dirty = {
    question: 'Which of these countries has won the most FIFA Men\'s World Cup titles?',
    rankedAnswers: ['Brazil (5)', 'Germany (4)', 'Argentina (3)', 'France (2)', 'England (1)'],
    category: 'Sports & Leisure',
  };

  assert.equal(closeCallRound.findCloseCallOptionSpoilers(dirty.rankedAnswers, dirty.question).length, 5);
  const cleaned = closeCallRound.sanitizeCloseCallOptions(dirty.rankedAnswers, dirty.question);
  assert.deepEqual(cleaned, ['Brazil', 'Germany', 'Argentina', 'France', 'England']);

  const hostQ = closeCallRound.formatQuestionForHost(dirty);
  const playerQ = closeCallRound.formatQuestionForPlayer(dirty, hostQ._shuffleMap);
  assert.deepEqual(hostQ.options, playerQ.options, 'Host TV and phone must keep identical sanitized A-E order');
  for (const opt of hostQ.options) {
    assert.equal(/\(\d+\)/.test(opt), false, `Sanitized option leaked spoiler: ${opt}`);
  }

  // Single movie remake year disambiguator on a non-chronological question must remain intact
  const remake = {
    question: 'Which of these movies earned the most at the worldwide box office?',
    rankedAnswers: ['Avatar', 'Avengers: Endgame', 'Titanic', 'The Lion King (2019)', 'Frozen II'],
    category: 'Entertainment',
  };
  assert.equal(closeCallRound.findCloseCallOptionSpoilers(remake.rankedAnswers, remake.question).length, 0);
  assert.deepEqual(
    closeCallRound.sanitizeCloseCallOptions(remake.rankedAnswers, remake.question),
    remake.rankedAnswers
  );
});

test('A12.3b: geminiClient closeCall prompt explicitly forbids parenthesized metrics in rankedAnswers', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server', 'geminiClient.js'), 'utf8');
  assert.ok(
    src.includes('NEVER embed parenthesized numbers, years, counts, ranks, or measurements'),
    'geminiClient.js closeCall prompt must prohibit parenthesized spoilers'
  );
});

test('A12.3b: verify_packs rejects Close Call numeric spoilers in triviaBank.json and accepts checked-in bank', () => {
  const bankPath = path.join(__dirname, '..', 'data', 'triviaBank.json');
  const bank = JSON.parse(fs.readFileSync(bankPath, 'utf8'));
  const cleanErrors = verifyPacks.validateTriviaBankObject(bank, 'triviaBank.json');
  assert.deepEqual(cleanErrors, [], `Checked-in triviaBank.json failed validation: ${cleanErrors.join(' | ')}`);

  const poisoned = JSON.parse(JSON.stringify(bank));
  poisoned.closeCall.family[0].rankedAnswers = ['Cheetah (~70 mph)', 'Lion (~50 mph)', 'Horse (~44 mph)', 'Grizzly Bear (~35 mph)', 'Elephant (~25 mph)'];
  const badErrors = verifyPacks.validateTriviaBankObject(poisoned, 'triviaBank.json');
  assert.equal(
    badErrors.some((e) => e.includes('Close Call rankedAnswers must not embed numeric/ranking spoilers')),
    true,
    `Expected Close Call spoiler error, got: ${badErrors.join(' | ')}`
  );
});
