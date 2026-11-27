'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const GameManager = require('../server/gameManager');
const ImposterManager = require('../server/imposterManager');
const geminiClient = require('../server/geminiClient');

function makeSocket(id) {
  return { id, emitted: [], emit(event, data) { this.emitted.push({ event, data }); } };
}

test('Imposter G4: multi-category Gemini call passes actual category names and Family difficulty when Family packs selected', async (t) => {
  const io = { emit() {} };
  const gm = new GameManager(io);
  gm.hostSocket = makeSocket('host');
  for (const name of ['Alice', 'Bob', 'Cara', 'Dan']) {
    gm.addPlayer(makeSocket('p-' + name), name, '🎮');
  }
  const im = new ImposterManager(io, gm);

  const origGen = geminiClient.generateImposterWords;
  const origKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'fake-test-key';

  let capturedArgs = null;
  geminiClient.generateImposterWords = async (topic, count, usedWords, difficulty) => {
    capturedArgs = { topic, count, usedWords, difficulty };
    return [{ word: 'Puppy', category: 'Animals (Family)', hint: 'Wag' }];
  };

  t.after(() => {
    geminiClient.generateImposterWords = origGen;
    if (origKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = origKey;
    im.returnToLobby();
  });

  await im.startGame({
    wordsPerGame: 1,
    clueRoundsPerWord: 1,
    selectedCategories: ['familyAnimals', 'familyFood'],
    useAI: true,
  });

  assert.ok(capturedArgs, 'generateImposterWords should have been invoked');
  assert.ok(
    !capturedArgs.topic.includes('2 Categories'),
    `Topic must not be literal "2 Categories" (got "${capturedArgs.topic}")`
  );
  assert.ok(capturedArgs.topic.includes('Animals (Family)'), 'Topic must include Animals (Family)');
  assert.ok(capturedArgs.topic.includes('Food (Family)'), 'Topic must include Food (Family)');
  assert.equal(capturedArgs.difficulty, 'Family', 'Family-only selection must pass Family difficulty for strict safety thresholds');
});
