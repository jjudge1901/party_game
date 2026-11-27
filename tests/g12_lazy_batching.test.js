'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const geminiClient = require('../server/geminiClient');
const { generateAllQuestions } = require('../server/questionGenerator');

test('G12: generateAllQuestions limits concurrent Gemini calls to BATCH_SIZE (3)', async (t) => {
  const origGenerate = geminiClient.generateQuestions;
  let inFlight = 0;
  let maxInFlight = 0;

  geminiClient.generateQuestions = async (category, roundType) => {
    inFlight++;
    if (inFlight > maxInFlight) maxInFlight = inFlight;
    await new Promise(resolve => setTimeout(resolve, 15));
    inFlight--;
    return [{ question: `Q for ${roundType}?`, options: ['A', 'B', 'C', 'D'], correctIndex: 0, category }];
  };
  t.after(() => { geminiClient.generateQuestions = origGenerate; });

  const rounds = Array.from({ length: 7 }, (_, i) => ({ roundType: 'standard', category: `cat${i}` }));
  const result = await generateAllQuestions(rounds, 'standard', false);

  assert.equal(result.rounds.length, 7);
  assert.ok(maxInFlight <= 3, `max concurrent Gemini calls must be <= 3, got ${maxInFlight}`);
});
