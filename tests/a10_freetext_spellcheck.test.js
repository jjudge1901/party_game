'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const hybridJudge = require('../public/shared/hybridJudge');
const geminiClient = require('../server/geminiClient');

const PLAYER_JS = fs.readFileSync(path.join(__dirname, '..', 'public', 'player', 'player.js'), 'utf8');
const PLAYER_HTML = fs.readFileSync(path.join(__dirname, '..', 'public', 'player', 'index.html'), 'utf8');
const ARCADE_HTML = fs.readFileSync(path.join(__dirname, '..', 'public', 'arcade', 'index.html'), 'utf8');

test('A10: Free-text answer inputs enable phone spellcheck and autocorrect while keeping autocomplete off', () => {
  // Wedge Wars Final Wager & Free-Text inputs in public/player/player.js
  const spellcheckTrueCount = (PLAYER_JS.match(/input\.spellcheck = true;/g) || []).length;
  const autocorrectOnCount = (PLAYER_JS.match(/input\.autocorrect = 'on';/g) || []).length;
  const spellcheckAttrCount = (PLAYER_JS.match(/input\.setAttribute\('spellcheck', 'true'\);/g) || []).length;
  const autocorrectAttrCount = (PLAYER_JS.match(/input\.setAttribute\('autocorrect', 'on'\);/g) || []).length;

  assert.equal(spellcheckTrueCount, 2, 'Both Wedge Wars free-text inputs must set input.spellcheck = true');
  assert.equal(autocorrectOnCount, 2, 'Both Wedge Wars free-text inputs must set input.autocorrect = "on"');
  assert.equal(spellcheckAttrCount, 2, 'Both Wedge Wars free-text inputs must set spellcheck="true" attribute');
  assert.equal(autocorrectAttrCount, 2, 'Both Wedge Wars free-text inputs must set autocorrect="on" attribute');
  assert.equal(PLAYER_JS.includes('input.spellcheck = false'), false, 'player.js must not disable spellcheck on free-text answers');
  assert.equal(PLAYER_JS.includes("input.autocorrect = 'off'"), false, 'player.js must not disable autocorrect on free-text answers');

  // Player nickname input intentionally keeps spellcheck="false" so names are not mangled
  assert.ok(PLAYER_HTML.includes('spellcheck="false"'), 'Player nickname input should keep spellcheck="false"');

  // Buzzer Blitz free-text input in public/arcade/index.html
  const bbInputMatch = ARCADE_HTML.match(/<input\s+id="bbAnswerInput"[^>]*>/);
  assert.ok(bbInputMatch, 'Expected #bbAnswerInput in public/arcade/index.html');
  assert.ok(bbInputMatch[0].includes('spellcheck="true"'), '#bbAnswerInput must enable spellcheck="true"');
  assert.ok(bbInputMatch[0].includes('autocorrect="on"'), '#bbAnswerInput must enable autocorrect="on"');
  assert.ok(bbInputMatch[0].includes('autocomplete="off"'), '#bbAnswerInput must keep autocomplete="off"');
});

test('A10: HybridJudge accepts fair typos, phonetic misspellings, accents, number words, and mixed text+number typos', () => {
  const acceptedCases = [
    { answer: 'William Shakespeare', acceptableAnswers: ['Shakespeare'], guess: 'Shakespear', tier: 'adult_standard' },
    { answer: 'Phoenix', acceptableAnswers: [], guess: 'Fenix', tier: 'adult_standard' },
    { answer: 'Philadelphia', acceptableAnswers: [], guess: 'Filadelfia', tier: 'adult_standard' },
    { answer: 'Cheetah', acceptableAnswers: [], guess: 'cheeta', tier: 'family_k5' },
    { answer: 'Kangaroo', acceptableAnswers: [], guess: 'kangarou', tier: 'family_k5' },
    { answer: 'Apollo 11', acceptableAnswers: [], guess: 'Apolo 11', tier: 'adult_standard' },
    { answer: '12', acceptableAnswers: [], guess: 'twelve', tier: 'adult_standard' },
    { answer: '1969', acceptableAnswers: [], guess: '1969', tier: 'adult_standard' },
    { answer: 'Café', acceptableAnswers: [], guess: 'cafe', tier: 'adult_standard' },
    { answer: 'The Great Red Spot', acceptableAnswers: ['Great Red Spot'], guess: "What's the gret red spot?", tier: 'adult_standard' },
  ];

  for (const tc of acceptedCases) {
    const res = hybridJudge.judgeAnswerLocal({
      answer: tc.answer,
      acceptableAnswers: tc.acceptableAnswers,
      playerAnswer: tc.guess,
      tier: tc.tier,
    });
    assert.equal(res.correct, true, `Expected "${tc.guess}" to be accepted for "${tc.answer}" (${tc.tier}), got ${JSON.stringify(res)}`);
  }
});

test('A10: HybridJudge rejects wrong numbers/years, wrong mixed digits, short phonetic collisions, blank, emoji, and gibberish', () => {
  const rejectedCases = [
    // Wrong numbers & years (must NEVER fuzzy-match)
    { answer: '1969', acceptableAnswers: [], guess: '1968', tier: 'family_k5' },
    { answer: '1969', acceptableAnswers: [], guess: '1969s', tier: 'adult_standard' },
    { answer: '10000', acceptableAnswers: [], guess: '20000', tier: 'adult_standard' },
    { answer: '10000', acceptableAnswers: [], guess: '10001', tier: 'family_k5' },
    // Wrong digits inside mixed text+number answers
    { answer: 'Apollo 11', acceptableAnswers: [], guess: 'Apollo 13', tier: 'adult_standard' },
    { answer: 'Apollo 11', acceptableAnswers: [], guess: 'Apollo 12', tier: 'family_k5' },
    { answer: 'World War 2', acceptableAnswers: ['WW2'], guess: 'World War 1', tier: 'adult_standard' },
    // Short phonetic false-positive collisions
    { answer: 'Paris', acceptableAnswers: [], guess: 'Pears', tier: 'adult_standard' },
    { answer: 'Brain', acceptableAnswers: [], guess: 'Barn', tier: 'adult_standard' },
    { answer: 'Mars', acceptableAnswers: [], guess: 'Morris', tier: 'adult_standard' },
    // Empty, punctuation, emoji, gibberish, and wrong trivia answers
    { answer: 'Pacific Ocean', acceptableAnswers: ['Pacific'], guess: '   ', tier: 'adult_standard' },
    { answer: 'Pacific Ocean', acceptableAnswers: ['Pacific'], guess: '???!!!', tier: 'adult_standard' },
    { answer: 'Pacific Ocean', acceptableAnswers: ['Pacific'], guess: '🌊🌊🌊', tier: 'adult_standard' },
    { answer: 'Pacific Ocean', acceptableAnswers: ['Pacific'], guess: 'Atlantic Ocean', tier: 'adult_standard' },
    { answer: 'Saturn', acceptableAnswers: [], guess: 'asdfghjkl', tier: 'family_k5' },
  ];

  for (const tc of rejectedCases) {
    const res = hybridJudge.judgeAnswerLocal({
      answer: tc.answer,
      acceptableAnswers: tc.acceptableAnswers,
      playerAnswer: tc.guess,
      tier: tc.tier,
    });
    assert.equal(res.correct, false, `Expected "${tc.guess}" to be REJECTED for "${tc.answer}" (${tc.tier}), got ${JSON.stringify(res)}`);
  }

  // Verify geminiClient.fuzzyMatchAnswer inherits the tightened HybridJudge behavior
  assert.equal(geminiClient.fuzzyMatchAnswer('Apollo 11', 'Apolo 11', []), true);
  assert.equal(geminiClient.fuzzyMatchAnswer('Apollo 11', 'Apollo 13', []), false);
  assert.equal(geminiClient.fuzzyMatchAnswer('1969', '1968', []), false);
});
