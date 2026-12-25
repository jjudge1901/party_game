'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const gen = require('../scripts/generate_packs');
const verify = require('../scripts/verify_packs');
const catalog = require('../scripts/pack_catalog');

test('A8.2: Jeopardy schemaHint removes "c1" collision trap and requires globally unique clue IDs', () => {
  const hint = catalog.PACK_CATALOG.jeopardy.schemaHint;
  assert.equal(hint.includes('"id": "c1"'), false, 'Jeopardy schemaHint must not model generic "c1" clue ID');
  assert.ok(hint.includes('globally unique'), 'Jeopardy schemaHint must instruct globally unique clue IDs');
});

test('A8.2: Normalized dedupe catches punctuation/case/swapped WYR and fill_in_blank response text duplicates', () => {
  assert.equal(catalog.normalizeDedupeText('  Café — Volcano?! '), 'cafe volcano');

  // Swapped Would You Rather optionA/optionB with punctuation differences
  const wyrMerged = gen.mergeItemsIntoPack(
    'would_you_rather',
    {
      gameId: 'would_you_rather',
      version: '1.0.0',
      prompts: [
        { id: 'wyr_1', tiers: ['adult_standard'], modifiers: ['classic'], optionA: 'Fly at 10 mph', optionB: 'Teleport once a day' },
      ],
    },
    {
      prompts: [
        { id: 'wyr_2', tiers: ['adult_standard'], modifiers: ['classic'], optionA: 'Teleport once a day!', optionB: 'fly at 10 mph?' },
      ],
    }
  );
  assert.equal(wyrMerged.added, 0, 'Swapped/punctuated WYR duplicate must be skipped');
  assert.equal(wyrMerged.duplicatesSkipped, 1);

  // fill_in_blank secondary response text dedup across distinct IDs
  const fibMerged = gen.mergeItemsIntoPack(
    'fill_in_blank',
    gen.STARTER_SEEDS.fill_in_blank,
    {
      prompts: [],
      responses: [
        { id: 'fib_r_999', tiers: ['adult_standard'], modifiers: ['classic'], text: 'Fourteen emergency tubs of guacamole!' },
        { id: 'fib_r_1000', tiers: ['adult_standard'], modifiers: ['classic'], text: 'a suspiciously polite pigeon' },
      ],
    }
  );
  assert.equal(fibMerged.added, 1, 'Duplicate response text with new ID must be skipped');
  assert.equal(fibMerged.duplicatesSkipped, 1);
});

test('A8.2: Per-item validation keeps valid items from a mixed batch while rejecting only invalid ones', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'partygame-a82-peritem-'));
  try {
    gen.seedPack('taboo', tmpDir);

    const mixedFetch = async () => ({
      ok: true,
      json: async () => ({
        candidates: [{
          content: {
            parts: [{
              text: JSON.stringify({
                cards: [
                  { id: 'tab_good_1', tiers: ['adult_standard'], modifiers: ['classic'], targetWord: 'Compass', forbiddenWords: ['North', 'Direction', 'Map', 'Needle', 'Magnet'] },
                  // Invalid: forbiddenWords has only 2 entries and leaks spicy_18 onto youth tier
                  { id: 'tab_bad_1', tiers: ['family_k5'], modifiers: ['spicy_18'], targetWord: 'Broken', forbiddenWords: ['A', 'B'] },
                  { id: 'tab_good_2', tiers: ['adult_standard'], modifiers: ['classic'], targetWord: 'Glacier', forbiddenWords: ['Ice', 'Cold', 'Mountain', 'Melt', 'Snow'] },
                ],
              }),
            }],
          },
        }],
      }),
    });

    const res = await gen.generateWithLlm({
      game: 'taboo',
      tier: 'adult_standard',
      modifier: 'classic',
      count: 3,
      provider: 'gemini',
      outDir: tmpDir,
      env: { GEMINI_API_KEY: 'fake-key' },
      fetchFn: mixedFetch,
    });

    assert.equal(res.added, 2, 'Both valid items must survive despite 1 bad item in the batch');
    assert.equal(res.rejectedCount, 1, 'Only the 1 bad item should be rejected');
    assert.equal(res.total, 5, 'Existing 3 seed cards + 2 valid new cards = 5');

    const check = verify.runVerification(tmpDir);
    assert.equal(check.ok, true, `Merged pack must pass verify_packs: ${check.errors.join(' | ')}`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('A8.2: Avoid-list injection and thinking/model config vary cleanly between factual and creative games', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'partygame-a82-config-'));
  try {
    // Copy checked-in triviaPack.json so avoid list is populated
    fs.copyFileSync(path.join(__dirname, '..', 'data', 'triviaPack.json'), path.join(tmpDir, 'triviaPack.json'));

    // 1. Dry-run injects existing trivia questions into prompt avoid list
    const dry = await gen.generateWithLlm({
      game: 'trivia',
      tier: 'adult_standard',
      modifier: 'classic',
      count: 4,
      dryRun: true,
      outDir: tmpDir,
    });
    assert.equal(dry.dryRun, true);
    assert.ok(dry.avoidCount >= 20, `Expected existing trivia questions in avoid list (got ${dry.avoidCount})`);
    assert.ok(dry.prompt.includes('DO NOT repeat, rephrase, or closely overlap'));

    // 2. Factual games (trivia, jeopardy, trivia_bank) do NOT force thinkingBudget: 0
    assert.equal(gen.resolveThinkingBudget({ game: 'trivia' }), null);
    assert.equal(gen.resolveThinkingBudget({ game: 'jeopardy' }), null);
    assert.equal(gen.resolveThinkingBudget({ game: 'trivia_bank' }), null);
    // Creative games default to thinkingBudget: 0
    assert.equal(gen.resolveThinkingBudget({ game: 'taboo' }), 0);
    assert.equal(gen.resolveThinkingBudget({ game: 'would_you_rather' }), 0);
    // Explicit overrides work
    assert.equal(gen.resolveThinkingBudget({ game: 'trivia', thinkingBudget: '2048' }), 2048);
    assert.equal(gen.resolveThinkingBudget({ game: 'trivia', thinkingBudget: 'off' }), 0);
    assert.equal(gen.resolveThinkingBudget({ game: 'taboo', thinkingBudget: 'auto' }), null);

    // 3. Verify actual Gemini HTTP payload for factual trivia omits thinkingConfig and uses custom --model
    let capturedUrl = '';
    let capturedBody = null;
    const captureFetch = async (url, opts) => {
      capturedUrl = url;
      capturedBody = JSON.parse(opts.body);
      return {
        ok: true,
        json: async () => ({
          candidates: [{
            content: {
              parts: [{
                text: JSON.stringify({
                  questions: [{
                    id: 'trv_a82_test_1',
                    tiers: ['adult_standard'],
                    modifiers: ['classic'],
                    category: 'Science & Nature',
                    question: 'What is the only planet in our solar system that rotates clockwise on its axis?',
                    options: ['Venus', 'Mercury', 'Mars', 'Jupiter'],
                    correctIndex: 0,
                    acceptableAnswers: ['Venus'],
                    hint1: 'Second planet from the Sun.',
                    hint2: 'Named after the Roman goddess of love.',
                  }],
                }),
              }],
            },
          }],
        }),
      };
    };

    const res = await gen.generateWithLlm({
      game: 'trivia',
      tier: 'adult_standard',
      modifier: 'classic',
      count: 1,
      provider: 'gemini',
      model: 'gemini-2.5-pro',
      outDir: tmpDir,
      env: { GEMINI_API_KEY: 'fake-key' },
      fetchFn: captureFetch,
    });
    assert.equal(res.added, 1);
    assert.ok(capturedUrl.includes('/models/gemini-2.5-pro:generateContent'), `Unexpected URL: ${capturedUrl}`);
    assert.equal(capturedBody.generationConfig.thinkingConfig, undefined, 'Factual trivia must not force thinkingBudget: 0');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('A8.2: Batch mode skips Youth+spicy_18 combos and feeds newly added items into subsequent avoid lists', async () => {
  const targets = gen.buildBatchTargets({ game: 'taboo' });
  // 4 tiers x 4 modifiers = 16, minus 2 youth tiers x spicy_18 = 14
  assert.equal(targets.length, 14);
  assert.equal(targets.some((t) => (t.tier === 'family_k5' || t.tier === 'family_5_12') && t.modifier === 'spicy_18'), false);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'partygame-a82-batch-'));
  try {
    gen.seedPack('taboo', tmpDir);
    const seenPrompts = [];
    let callNum = 0;

    const batchFetch = async (_url, opts) => {
      callNum += 1;
      const body = JSON.parse(opts.body);
      const promptText = body.candidates ? '' : body.contents[0].parts[0].text;
      seenPrompts.push(promptText);
      const word = callNum === 1 ? 'Telescope' : 'Lighthouse';
      return {
        ok: true,
        json: async () => ({
          candidates: [{
            content: {
              parts: [{
                text: JSON.stringify({
                  cards: [{
                    id: `tab_batch_${callNum}`,
                    tiers: ['adult_standard'],
                    modifiers: [callNum === 1 ? 'classic' : 'weird_wild'],
                    targetWord: word,
                    forbiddenWords: ['One', 'Two', 'Three', 'Four', 'Five'],
                  }],
                }),
              }],
            },
          }],
        }),
      };
    };

    const summary = await gen.runBatchLlm({
      game: 'taboo',
      tiers: ['adult_standard'],
      modifiers: ['classic', 'weird_wild'],
      count: 1,
      provider: 'gemini',
      outDir: tmpDir,
      env: { GEMINI_API_KEY: 'fake-key' },
      fetchFn: batchFetch,
    });

    assert.equal(summary.targetsCount, 2);
    assert.equal(summary.totalAdded, 2);
    assert.equal(summary.failures.length, 0);
    assert.ok(seenPrompts[1].includes('Telescope'), 'Second batch call must include first batch item in avoid list');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('A8.2: trivia_bank mode validates, deduplicates across family/standard, and supports batch runs', async () => {
  const bankTargets = gen.buildBatchTargets({ game: 'trivia_bank', roundType: 'all' });
  assert.equal(bankTargets.length, 8, '4 roundTypes x 2 bank tiers = 8 targets');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'partygame-a82-bank-'));
  try {
    fs.copyFileSync(path.join(__dirname, '..', 'data', 'triviaBank.json'), path.join(tmpDir, 'triviaBank.json'));
    const before = gen.getTriviaBankStatus(tmpDir);
    assert.equal(before.valid, true);
    assert.ok(before.total >= 220);

    const bankFetch = async () => ({
      ok: true,
      json: async () => ({
        candidates: [{
          content: {
            parts: [{
              text: JSON.stringify({
                questions: [
                  // Valid new mc question
                  {
                    question: 'Which African river is the longest in the world according to most geographers?',
                    options: ['Congo River', 'Nile River', 'Zambezi River', 'Niger River'],
                    correctIndex: 1,
                    category: 'Geography',
                  },
                  // Duplicate of existing standard mc question ("What is the capital city of Australia?")
                  {
                    question: 'What is the capital city of Australia',
                    options: ['Sydney', 'Melbourne', 'Canberra', 'Perth'],
                    correctIndex: 2,
                    category: 'Geography',
                  },
                  // Invalid: only 2 options
                  {
                    question: 'Broken trivia bank item with too few options?',
                    options: ['A', 'B'],
                    correctIndex: 0,
                    category: 'History',
                  },
                ],
              }),
            }],
          },
        }],
      }),
    });

    const res = await gen.generateWithLlm({
      game: 'trivia_bank',
      roundType: 'mc',
      tier: 'standard',
      count: 3,
      provider: 'gemini',
      outDir: tmpDir,
      env: { GEMINI_API_KEY: 'fake-key' },
      fetchFn: bankFetch,
    });

    assert.equal(res.added, 1, 'Valid novel question must be added');
    assert.equal(res.duplicatesSkipped, 1, 'Normalized duplicate question must be skipped');
    assert.equal(res.rejectedCount, 1, 'Invalid item must be rejected individually');

    const after = gen.getTriviaBankStatus(tmpDir);
    assert.equal(after.valid, true);
    assert.equal(after.total, before.total + 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
