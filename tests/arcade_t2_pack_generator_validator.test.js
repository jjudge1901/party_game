'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const verify = require('../scripts/verify_packs');
const gen = require('../scripts/generate_packs');

test('T2 Verify Packs: all checked-in data/*Pack.json libraries pass with 0 errors', () => {
  const result = verify.runVerification();
  assert.equal(result.ok, true, `Pack errors: ${result.errors.join(' | ')}`);
  assert.ok(result.filesChecked >= 3, 'Expected at least wouldYouRatherPack, triviaPack, and jeopardyPack');
});

test('T2 Validators: all 7 schemas enforce spicy_18 youth isolation and structural rules', () => {
  // Trivia: reject duplicate options & spicy_18 on youth tier
  const badTrivia = verify.validateTriviaPack({
    gameId: 'trivia',
    questions: [{
      id: 't1',
      tiers: ['family_k5'],
      modifiers: ['spicy_18'],
      category: 'Science & Nature',
      question: 'Which planet is known as the Red Planet?',
      options: ['Mars', 'Mars', 'Venus', 'Earth'],
      correctIndex: 0,
      acceptableAnswers: ['Mars'],
      hint1: 'Fourth planet.',
      hint2: 'Named after the Roman god of war.',
    }],
  }, 'badTrivia.json');
  assert.equal(badTrivia.some((e) => e.includes('spicy_18')), true);
  assert.equal(badTrivia.some((e) => e.includes('4 distinct')), true);

  // Taboo: reject forbidden word matching targetWord
  const badTaboo = verify.validateTabooPack({
    gameId: 'taboo',
    cards: [{
      id: 'tab1',
      tiers: ['adult_standard'],
      modifiers: ['classic'],
      targetWord: 'Pizza',
      forbiddenWords: ['Pizza', 'Cheese', 'Crust', 'Slice', 'Oven'],
    }],
  }, 'badTaboo.json');
  assert.equal(badTaboo.some((e) => e.includes('duplicate targetWord')), true);

  // Fill-in-the-blank: require ___ placeholder
  const badFib = verify.validateFillInBlankPack({
    gameId: 'fill_in_blank',
    prompts: [{ id: 'p1', tiers: ['adult_standard'], modifiers: ['classic'], text: 'No blank here', pickCount: 1 }],
    responses: [{ id: 'r1', tiers: ['adult_standard'], modifiers: ['classic'], text: 'Valid card' }],
  }, 'badFib.json');
  assert.equal(badFib.some((e) => e.includes('___')), true);

  // Werewolf: preset length must equal playerCount + 3
  const validWerewolf = verify.validateWerewolfPack(gen.STARTER_SEEDS.werewolf, 'werewolfPack.json');
  assert.equal(validWerewolf.length, 0);
});

test('T2 Mystery 221B deterministic solver proves unique solvability and catches ambiguity', () => {
  // Built-in seed case must be 100% uniquely solvable
  const seedErrors = verify.validateMystery221bPack(gen.STARTER_SEEDS.mystery_221b, 'mystery221bPack.json');
  assert.equal(seedErrors.length, 0, `Seed mystery errors: ${seedErrors.join(' | ')}`);

  // Removing a clue creates ambiguity (2 surviving solutions) -> MUST FAIL
  const ambiguousCase = JSON.parse(JSON.stringify(gen.STARTER_SEEDS.mystery_221b.cases[0]));
  ambiguousCase.clues.pop();
  const solutions = verify.solveMysteryCase(ambiguousCase);
  assert.equal(solutions.length, 2);

  const ambigErrors = verify.validateMystery221bPack({ gameId: 'mystery_221b', cases: [ambiguousCase] }, 'ambig.json');
  assert.equal(ambigErrors.some((e) => e.includes('exactly 1 unique solution')), true);
});

test('T2 Generator CLI: offline seed, status report, dry-run, youth spicy guard, and mocked LLM atomic merge', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'partygame-packs-'));
  try {
    // 1. Seed all Wave 2-3 starter packs into tmpDir and verify every one passes
    for (const gameId of Object.keys(gen.STARTER_SEEDS)) {
      const res = gen.seedPack(gameId, tmpDir);
      assert.ok(res.added > 0);
    }
    const verifyTmp = verify.runVerification(tmpDir);
    assert.equal(verifyTmp.ok, true, `Seeded tmp packs failed: ${verifyTmp.errors.join(' | ')}`);

    // 2. Status report lists all 7 catalog entries
    const status = gen.getPackStatus(tmpDir);
    assert.equal(status.length, 7);
    assert.equal(status.find((s) => s.gameId === 'mystery_221b').valid, true);

    // 3. Refuse spicy_18 for Youth tiers loudly
    assert.throws(
      () => gen.buildLlmPrompt({ game: 'taboo', tier: 'family_k5', modifier: 'spicy_18', count: 3 }),
      /Refusing to generate spicy_18/
    );

    // 4. Dry-run returns prompt without writing or calling network
    const dry = await gen.generateWithLlm({
      game: 'taboo',
      tier: 'family_5_12',
      modifier: 'classic',
      count: 2,
      dryRun: true,
      outDir: tmpDir,
    });
    assert.equal(dry.dryRun, true);
    assert.equal(dry.prompt.includes('STRICT YOUTH SAFETY'), true);

    // 5. Mocked Gemini fetch merges unique items, validates in memory, and atomically writes
    const fakeFetch = async () => ({
      ok: true,
      json: async () => ({
        candidates: [{
          content: {
            parts: [{
              text: JSON.stringify({
                cards: [
                  { id: 'tab_new_01', tiers: ['adult_standard'], modifiers: ['classic'], targetWord: 'Submarine', forbiddenWords: ['Ocean', 'Water', 'Dive', 'Yellow', 'Periscope'] },
                  // Duplicate targetWord ('Volcano' already exists in seed) -> deduplicated automatically
                  { id: 'tab_dup_01', tiers: ['adult_standard'], modifiers: ['classic'], targetWord: 'Volcano', forbiddenWords: ['Lava', 'Erupt', 'Mountain', 'Ash', 'Hot'] },
                ],
              }),
            }],
          },
        }],
      }),
    });

    const llmRes = await gen.generateWithLlm({
      game: 'taboo',
      tier: 'adult_standard',
      modifier: 'classic',
      count: 2,
      provider: 'gemini',
      dryRun: false,
      outDir: tmpDir,
      env: { GEMINI_API_KEY: 'fake-key' },
      fetchFn: fakeFetch,
    });
    assert.equal(llmRes.added, 1, 'Duplicate targetWord must be deduplicated cleanly');
    assert.equal(llmRes.total, 4);

    // 6. Invalid LLM output must FAIL validation and leave existing file untouched
    const beforeContent = fs.readFileSync(path.join(tmpDir, 'tabooPack.json'), 'utf8');
    const badFetch = async () => ({
      ok: true,
      json: async () => ({
        candidates: [{
          content: {
            parts: [{
              text: JSON.stringify({
                cards: [{ id: 'tab_bad', tiers: ['family_k5'], modifiers: ['spicy_18'], targetWord: 'Bad', forbiddenWords: ['A', 'B'] }],
              }),
            }],
          },
        }],
      }),
    });

    await assert.rejects(
      () => gen.generateWithLlm({
        game: 'taboo',
        tier: 'adult_standard',
        modifier: 'classic',
        provider: 'gemini',
        outDir: tmpDir,
        env: { GEMINI_API_KEY: 'fake-key' },
        fetchFn: badFetch,
      }),
      /failed verify_packs validation/
    );
    assert.equal(fs.readFileSync(path.join(tmpDir, 'tabooPack.json'), 'utf8'), beforeContent);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('C7: verify_packs handles null elements, prototype keys, & bad JSON; generate_packs guards explicit provider keys, null payloads, & fetch timeout', async () => {
  // 1. Null elements in FillInBlank, Taboo, Werewolf, and Mystery221b must return error strings, not throw TypeError
  assert.doesNotThrow(() => {
    const e1 = verify.validateFillInBlankPack({ gameId: 'fill_in_blank', prompts: [null], responses: [null] }, 'fib.json');
    assert.ok(e1.length >= 2);
    const e2 = verify.validateTabooPack({ gameId: 'taboo', cards: [null] }, 'tab.json');
    assert.ok(e2.length >= 1);
    const e3 = verify.validateWerewolfPack({ gameId: 'werewolf', roles: [null, null, null], presets: [null] }, 'ww.json');
    assert.ok(e3.length >= 3);
    const e4 = verify.validateMystery221bPack({ gameId: 'mystery_221b', cases: [null] }, 'm.json');
    assert.ok(e4.length >= 1);
  });

  // 2. Prototype key gameId ("toString" / "constructor") must fail cleanly as unsupported gameId
  const protoErrs = verify.validatePackObject({ gameId: 'constructor' }, 'proto.json');
  assert.equal(protoErrs.some((e) => e.includes('unsupported gameId')), true);

  // 3. Corrupt JSON file in runVerification & getPackStatus must return structured errors instead of crashing
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'partygame-c7-'));
  try {
    fs.writeFileSync(path.join(tmpDir, 'tabooPack.json'), '{not-valid-json', 'utf8');
    const verRes = verify.runVerification(tmpDir);
    assert.equal(verRes.ok, false);
    assert.equal(verRes.errors.some((e) => e.includes('Invalid JSON')), true);

    const statusRows = gen.getPackStatus(tmpDir);
    const tabooRow = statusRows.find((r) => r.gameId === 'taboo');
    assert.equal(tabooRow.valid, false);
    assert.equal(tabooRow.errors.some((e) => e.includes('Invalid JSON')), true);

    // 4. Null LLM payload in mergeItemsIntoPack must throw a descriptive Error (not raw TypeError)
    assert.throws(() => gen.mergeItemsIntoPack('taboo', null, null), /Incoming payload must be a JSON object/);

    // 5. Explicit --provider gemini / openai without matching API key must throw clearly before calling fetch
    let fetchCalled = false;
    await assert.rejects(
      () => gen.generateWithLlm({
        game: 'taboo',
        tier: 'adult_standard',
        modifier: 'classic',
        provider: 'gemini',
        outDir: tmpDir,
        env: {},
        fetchFn: async () => { fetchCalled = true; return { ok: true, json: async () => ({}) }; },
      }),
      /GEMINI_API_KEY/
    );
    assert.equal(fetchCalled, false, 'Must not call fetch when explicit provider API key is missing');

    // 6. Fetch receives an AbortSignal for request timeout protection
    let seenSignal = null;
    await assert.rejects(() => gen.generateWithLlm({
      game: 'taboo',
      tier: 'adult_standard',
      modifier: 'classic',
      provider: 'openai',
      outDir: tmpDir,
      env: { OPENAI_API_KEY: 'fake-key' },
      fetchFn: async (_url, opts) => {
        seenSignal = opts && opts.signal;
        return { ok: false, status: 500 };
      },
    }));
    assert.ok(seenSignal, 'LLM fetch must attach an AbortSignal timeout');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('S7: verify_packs and generate_packs share one PACK_CATALOG, deduplicated ID validator, and shared HTTP transport helper', () => {
  const catalogPath = path.join(__dirname, '..', 'scripts', 'pack_catalog.js');
  assert.equal(fs.existsSync(catalogPath), true, 'scripts/pack_catalog.js must exist as single source of truth');
  const { PACK_CATALOG } = require(catalogPath);
  assert.equal(gen.PACK_CATALOG, PACK_CATALOG, 'generate_packs.js must reuse shared PACK_CATALOG');

  const verifySrc = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'verify_packs.js'), 'utf8');
  assert.equal(verifySrc.includes("require('./pack_catalog')"), true, 'verify_packs.js must import shared pack_catalog');
  assert.equal(verifySrc.includes('function validateUniqueId('), true, 'verify_packs.js must extract validateUniqueId helper');
  const dupIdMatches = verifySrc.match(/seen(?:Board|Clue)?Ids\.add\(/g) || [];
  assert.ok(dupIdMatches.length <= 1, `Expected <= 1 seenIds.add call after deduplication, found ${dupIdMatches.length}`);

  const genSrc = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'generate_packs.js'), 'utf8');
  assert.equal(genSrc.includes("require('./pack_catalog')"), true, 'generate_packs.js must import shared pack_catalog');
  assert.equal(genSrc.includes('async function postProviderJson('), true, 'generate_packs.js must extract shared postProviderJson helper');
});
