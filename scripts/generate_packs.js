#!/usr/bin/env node
'use strict';

/*
 * scripts/generate_packs.js
 * Does:    Offline & LLM-assisted content-pack generator, merger, status auditor,
 *          and pre-write validator CLI for all 7 GameArcade pack libraries
 *          (would_you_rather, trivia, jeopardy, fill_in_blank, taboo, werewolf,
 *          mystery_221b) so live gameplay runs with 0 default LLM calls.
 * Expects: Node.js >=24.0.0; optional GEMINI_API_KEY or OPENAI_API_KEY in .env
 *          only when running --mode llm without --dry-run.
 * Writes:  Atomically creates/updates validated data/*Pack.json files (or --out-dir)
 *          only after passing scripts/verify_packs.js in memory.
 */

require('dotenv/config');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const { KNOWLEDGE_TIERS, CONTENT_MODIFIERS, isYouthTier } = require('../public/shared/arcade-config');
const { validatePackObject } = require('./verify_packs');

const DEFAULT_DATA_DIR = path.join(__dirname, '..', 'data');

const PACK_CATALOG = Object.freeze({
  would_you_rather: {
    fileName: 'wouldYouRatherPack.json',
    collectionKey: 'prompts',
    dedupeKey: (item) => `${String(item.optionA || '').trim().toLowerCase()}||${String(item.optionB || '').trim().toLowerCase()}`,
    schemaHint: '{ "prompts": [{ "id": "wyr_...", "tiers": ["<tier>"], "modifiers": ["<mod>"], "category": "Topic", "optionA": "...", "optionB": "...", "debateTip": "..." }] }',
  },
  trivia: {
    fileName: 'triviaPack.json',
    collectionKey: 'questions',
    dedupeKey: (item) => String(item.question || '').trim().toLowerCase(),
    schemaHint: '{ "questions": [{ "id": "trv_...", "tiers": ["<tier>"], "modifiers": ["<mod>"], "category": "Geography|Entertainment|History|Art & Literature|Science & Nature|Sports & Leisure", "question": "...", "options": ["A","B","C","D"], "correctIndex": 0, "acceptableAnswers": ["..."], "hint1": "...", "hint2": "..." }] }',
  },
  jeopardy: {
    fileName: 'jeopardyPack.json',
    collectionKey: 'boards',
    dedupeKey: (item) => String(item.title || '').trim().toLowerCase(),
    schemaHint: '{ "boards": [{ "id": "jep_...", "title": "...", "tiers": ["<tier>"], "modifiers": ["<mod>"], "categories": [{ "name": "...", "clues": [{ "id": "c1", "value": 100, "clue": "...", "answer": "...", "acceptableAnswers": ["..."], "hint1": "...", "hint2": "...", "isDailyDouble": false }] }] }] }',
  },
  fill_in_blank: {
    fileName: 'fillInBlankPack.json',
    collectionKey: 'prompts',
    secondaryKey: 'responses',
    dedupeKey: (item) => String(item.text || '').trim().toLowerCase(),
    schemaHint: '{ "prompts": [{ "id": "fib_p_...", "tiers": ["<tier>"], "modifiers": ["<mod>"], "text": "The secret ingredient was ___.", "pickCount": 1 }], "responses": [{ "id": "fib_r_...", "tiers": ["<tier>"], "modifiers": ["<mod>"], "text": "an overly confident raccoon" }] }',
  },
  taboo: {
    fileName: 'tabooPack.json',
    collectionKey: 'cards',
    dedupeKey: (item) => String(item.targetWord || '').trim().toLowerCase(),
    schemaHint: '{ "cards": [{ "id": "tab_...", "tiers": ["<tier>"], "modifiers": ["<mod>"], "targetWord": "Volcano", "forbiddenWords": ["Lava", "Erupt", "Mountain", "Ash", "Magma"] }] }',
  },
  werewolf: {
    fileName: 'werewolfPack.json',
    collectionKey: 'roles',
    secondaryKey: 'presets',
    dedupeKey: (item) => String(item.id || item.name || '').trim().toLowerCase(),
    schemaHint: '{ "roles": [{ "id": "seer", "name": "Seer", "team": "village", "wakeOrder": 2, "narrationScript": "Seer, wake up and inspect one player or two center cards.", "tiers": ["family_5_12","adult_standard"], "modifiers": ["classic"] }], "presets": [{ "id": "p3", "playerCount": 3, "roleIds": ["werewolf","werewolf","seer","robber","troublemaker","villager"] }] }',
  },
  mystery_221b: {
    fileName: 'mystery221bPack.json',
    collectionKey: 'cases',
    dedupeKey: (item) => String(item.title || '').trim().toLowerCase(),
    schemaHint: '{ "cases": [{ "id": "case_...", "title": "...", "tiers": ["<tier>"], "modifiers": ["<mod>"], "suspects": ["A","B","C"], "locations": ["L1","L2","L3"], "motives": ["M1","M2","M3"], "solution": { "suspect": "A", "location": "L1", "motive": "M1" }, "clues": [{ "id": "cl1", "location": "L2", "text": "...", "eliminates": { "suspect": "B" } }] }] }',
  },
});

function parseArgs(argv) {
  const opts = {
    mode: 'status',
    game: 'all',
    tier: 'adult_standard',
    modifier: 'classic',
    count: 6,
    provider: 'auto',
    dryRun: false,
    outDir: DEFAULT_DATA_DIR,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--mode' && argv[i + 1]) {
      opts.mode = argv[++i];
    } else if (arg === '--game' && argv[i + 1]) {
      opts.game = argv[++i];
    } else if (arg === '--tier' && argv[i + 1]) {
      opts.tier = argv[++i];
    } else if (arg === '--modifier' && argv[i + 1]) {
      opts.modifier = argv[++i];
    } else if (arg === '--count' && argv[i + 1]) {
      opts.count = Math.max(1, Math.min(50, Number(argv[++i]) || 6));
    } else if (arg === '--provider' && argv[i + 1]) {
      opts.provider = argv[++i];
    } else if (arg === '--out-dir' && argv[i + 1]) {
      opts.outDir = path.resolve(argv[++i]);
    }
  }
  return opts;
}

function assertValidGenerationTarget({ game, tier, modifier }) {
  if (!Object.prototype.hasOwnProperty.call(PACK_CATALOG, game)) {
    throw new Error(`Unknown game "${game}". Valid: ${Object.keys(PACK_CATALOG).join(', ')}`);
  }
  if (!Object.prototype.hasOwnProperty.call(KNOWLEDGE_TIERS, tier)) {
    throw new Error(`Unknown tier "${tier}". Valid: ${Object.keys(KNOWLEDGE_TIERS).join(', ')}`);
  }
  if (!Object.prototype.hasOwnProperty.call(CONTENT_MODIFIERS, modifier)) {
    throw new Error(`Unknown modifier "${modifier}". Valid: ${Object.keys(CONTENT_MODIFIERS).join(', ')}`);
  }
  if (modifier === 'spicy_18' && isYouthTier(tier)) {
    throw new Error(`Refusing to generate spicy_18 content for Youth tier "${tier}".`);
  }
}

function buildLlmPrompt({ game, tier, modifier, count = 6 }) {
  assertValidGenerationTarget({ game, tier, modifier });
  const spec = PACK_CATALOG[game];
  const tierMeta = KNOWLEDGE_TIERS[tier];
  const modMeta = CONTENT_MODIFIERS[modifier];

  const safetyRule = isYouthTier(tier)
    ? 'STRICT YOUTH SAFETY: Keep vocabulary, humor, and topics 100% G-rated, joyful, and age-appropriate for children/families. Zero profanity, violence, alcohol, or adult innuendo.'
    : (modifier === 'spicy_18'
        ? 'ADULT 18+ PARTY TONE: Cheeky, funny, bold adult party humor (PG-13/R social comedy). Keep respectful — zero hate speech, slurs, or illegal acts.'
        : 'CLEAN GENERAL AUDIENCE: Clever, engaging, accurate prompts suitable for mixed adult/teen party groups.');

  return [
    `Generate ${count} brand-new, original items for the party game "${game}".`,
    `Target Knowledge Tier: ${tier} (${tierMeta.label} — ${tierMeta.ageHint}).`,
    `Target Content Modifier: ${modifier} (${modMeta.label} — ${modMeta.description}).`,
    safetyRule,
    'Return ONLY valid JSON matching this exact schema (no markdown fences, no commentary):',
    spec.schemaHint.replace(/<tier>/g, tier).replace(/<mod>/g, modifier),
    'Every item must have a unique id and non-empty fields. Do not repeat examples.',
  ].join('\n');
}

function atomicWriteJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2) + '\n', 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function mergeArrayUnique(existing, incoming, dedupeKeyFn) {
  const result = Array.isArray(existing) ? existing.slice() : [];
  const seenIds = new Set(result.map((x) => x && x.id).filter(Boolean));
  const seenKeys = new Set(result.map((x) => dedupeKeyFn(x)).filter(Boolean));
  let added = 0;

  for (const item of Array.isArray(incoming) ? incoming : []) {
    if (!item || typeof item !== 'object') continue;
    const key = dedupeKeyFn(item);
    if ((item.id && seenIds.has(item.id)) || (key && seenKeys.has(key))) {
      continue;
    }
    result.push(item);
    if (item.id) seenIds.add(item.id);
    if (key) seenKeys.add(key);
    added += 1;
  }
  return { merged: result, added };
}

function mergeItemsIntoPack(game, existingPack, incomingPayload) {
  const spec = typeof game === 'string' && Object.prototype.hasOwnProperty.call(PACK_CATALOG, game) ? PACK_CATALOG[game] : null;
  if (!spec) throw new Error(`Unsupported game "${game}"`);
  if (!incomingPayload || typeof incomingPayload !== 'object' || Array.isArray(incomingPayload)) {
    throw new Error('Incoming payload must be a JSON object.');
  }

  const base = existingPack && typeof existingPack === 'object'
    ? Object.assign({}, existingPack, { gameId: game, version: existingPack.version || '1.0.0' })
    : { gameId: game, version: '1.0.0' };

  const primary = mergeArrayUnique(base[spec.collectionKey], incomingPayload[spec.collectionKey], spec.dedupeKey);
  base[spec.collectionKey] = primary.merged;
  let addedTotal = primary.added;

  if (spec.secondaryKey) {
    const secKeyFn = (item) => String(item.id || item.text || '').trim().toLowerCase();
    const secondary = mergeArrayUnique(base[spec.secondaryKey], incomingPayload[spec.secondaryKey], secKeyFn);
    base[spec.secondaryKey] = secondary.merged;
    addedTotal += secondary.added;
  }

  return { pack: base, added: addedTotal };
}

// Built-in offline starter seeds for Wave 2–3 schemas (Wave 1 packs live directly in data/)
const STARTER_SEEDS = {
  fill_in_blank: {
    gameId: 'fill_in_blank',
    version: '1.0.0',
    prompts: [
      { id: 'fib_p_001', tiers: ['family_k5', 'family_5_12', 'adult_standard'], modifiers: ['classic', 'weird_wild'], text: 'Our family road trip officially went off the rails when we stopped for ___.', pickCount: 1 },
      { id: 'fib_p_002', tiers: ['family_5_12', 'adult_standard'], modifiers: ['weird_wild'], text: 'Scientists just discovered that the real reason dinosaurs disappeared was ___.', pickCount: 1 },
      { id: 'fib_p_003', tiers: ['adult_standard', 'adult_hard'], modifiers: ['spicy_18'], text: 'My therapist said I need to stop bringing up ___ on first dates.', pickCount: 1 },
    ],
    responses: [
      { id: 'fib_r_001', tiers: ['family_k5', 'family_5_12', 'adult_standard'], modifiers: ['classic', 'weird_wild'], text: 'an overly dramatic raccoon in a tiny vest' },
      { id: 'fib_r_002', tiers: ['family_k5', 'family_5_12', 'adult_standard'], modifiers: ['classic'], text: 'fourteen emergency tubs of guacamole' },
      { id: 'fib_r_003', tiers: ['family_5_12', 'adult_standard'], modifiers: ['weird_wild'], text: 'accidentally challenging the mayor to a dance-off' },
      { id: 'fib_r_004', tiers: ['adult_standard', 'adult_hard'], modifiers: ['spicy_18'], text: 'texting my ex at 2:17 AM to ask about their Netflix password' },
    ],
  },
  taboo: {
    gameId: 'taboo',
    version: '1.0.0',
    cards: [
      { id: 'tab_001', tiers: ['family_k5', 'family_5_12', 'adult_standard'], modifiers: ['classic'], targetWord: 'Volcano', forbiddenWords: ['Lava', 'Erupt', 'Mountain', 'Ash', 'Hot'] },
      { id: 'tab_002', tiers: ['family_5_12', 'adult_standard'], modifiers: ['classic', 'action_twist'], targetWord: 'Astronaut', forbiddenWords: ['Space', 'Moon', 'Rocket', 'NASA', 'Helmet'] },
      { id: 'tab_003', tiers: ['adult_standard', 'adult_hard'], modifiers: ['weird_wild'], targetWord: 'Algorithm', forbiddenWords: ['Code', 'Computer', 'Math', 'Social', 'Feed'] },
    ],
  },
  werewolf: {
    gameId: 'werewolf',
    version: '1.0.0',
    roles: [
      { id: 'werewolf', name: 'Werewolf', team: 'werewolf', wakeOrder: 1, narrationScript: 'Werewolves, wake up and look for other werewolves. If you are alone, peek at one center card.', tiers: ['family_5_12', 'adult_standard', 'adult_hard'], modifiers: ['classic'] },
      { id: 'seer', name: 'Seer', team: 'village', wakeOrder: 2, narrationScript: 'Seer, wake up. You may look at one other player card OR two cards in the center.', tiers: ['family_5_12', 'adult_standard', 'adult_hard'], modifiers: ['classic'] },
      { id: 'robber', name: 'Robber', team: 'village', wakeOrder: 3, narrationScript: 'Robber, wake up. You may swap your card with another player and view your new role.', tiers: ['family_5_12', 'adult_standard', 'adult_hard'], modifiers: ['classic'] },
      { id: 'troublemaker', name: 'Troublemaker', team: 'village', wakeOrder: 4, narrationScript: 'Troublemaker, wake up. Swap the cards of two other players without looking at them.', tiers: ['family_5_12', 'adult_standard', 'adult_hard'], modifiers: ['classic'] },
      { id: 'villager', name: 'Villager', team: 'village', wakeOrder: 0, narrationScript: 'Villagers sleep peacefully through the night and use daylight deduction to spot the bluff.', tiers: ['family_5_12', 'adult_standard', 'adult_hard'], modifiers: ['classic'] },
    ],
    presets: [
      { id: 'onw_3p', playerCount: 3, roleIds: ['werewolf', 'werewolf', 'seer', 'robber', 'troublemaker', 'villager'] },
      { id: 'onw_4p', playerCount: 4, roleIds: ['werewolf', 'werewolf', 'seer', 'robber', 'troublemaker', 'villager', 'villager'] },
    ],
  },
  mystery_221b: {
    gameId: 'mystery_221b',
    version: '1.0.0',
    cases: [
      {
        id: 'case_001',
        title: 'The Missing Emerald Compass',
        tiers: ['family_5_12', 'adult_standard', 'adult_hard'],
        modifiers: ['classic'],
        suspects: ['Inspector Sterling', 'Lady Ashworth', 'Professor Vance'],
        locations: ['Clocktower Study', 'Foggy Pier', 'Botanical Conservatory'],
        motives: ['Hidden Map', 'Auction Debt', 'Rival Expedition'],
        solution: {
          suspect: 'Lady Ashworth',
          location: 'Botanical Conservatory',
          motive: 'Hidden Map',
        },
        clues: [
          { id: 'c1', location: 'Clocktower Study', text: 'The brass pendulum stopped at 9:00 PM while Inspector Sterling was dining at the Yard.', eliminates: { suspect: 'Inspector Sterling' }, jigsawHalf: 'A', jigsawPairId: 'pair_1' },
          { id: 'c2', location: 'Foggy Pier', text: 'Professor Vance boarded the Dover steamer two hours before the theft occurred.', eliminates: { suspect: 'Professor Vance' }, jigsawHalf: 'B', jigsawPairId: 'pair_1' },
          { id: 'c3', location: 'Clocktower Study', text: 'The Clocktower door was locked from the inside with unbroken dust along the sill.', eliminates: { location: 'Clocktower Study' } },
          { id: 'c4', location: 'Foggy Pier', text: 'Zero salt water or harbor mud appeared anywhere on the velvet compass case.', eliminates: { location: 'Foggy Pier' } },
          { id: 'c5', location: 'Botanical Conservatory', text: 'Every London auction ledger shows all debts were settled in full last Tuesday.', eliminates: { motive: 'Auction Debt' } },
          { id: 'c6', location: 'Botanical Conservatory', text: 'The rival expedition was cancelled a month ago; only the secret chart inside the bezel mattered.', eliminates: { motive: 'Rival Expedition' } },
        ],
      },
    ],
  },
};

function getPackStatus(dataDir = DEFAULT_DATA_DIR) {
  const rows = [];
  for (const [gameId, spec] of Object.entries(PACK_CATALOG)) {
    const filePath = path.join(dataDir, spec.fileName);
    if (!fs.existsSync(filePath)) {
      rows.push({ gameId, fileName: spec.fileName, exists: false, count: 0, valid: false, errors: ['File not created yet'] });
      continue;
    }
    let pack;
    try {
      pack = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch (err) {
      rows.push({
        gameId,
        fileName: spec.fileName,
        exists: true,
        count: 0,
        valid: false,
        errors: [`Invalid JSON: ${err && err.message ? err.message : 'parse error'}`],
      });
      continue;
    }
    const errors = validatePackObject(pack, spec.fileName);
    const primaryLen = Array.isArray(pack[spec.collectionKey]) ? pack[spec.collectionKey].length : 0;
    const secondaryLen = spec.secondaryKey && Array.isArray(pack[spec.secondaryKey]) ? pack[spec.secondaryKey].length : 0;
    rows.push({
      gameId,
      fileName: spec.fileName,
      exists: true,
      count: primaryLen + secondaryLen,
      valid: errors.length === 0,
      errors,
    });
  }
  return rows;
}

function seedPack(game, outDir = DEFAULT_DATA_DIR) {
  const seed = STARTER_SEEDS[game];
  if (!seed) {
    throw new Error(`No built-in seed template for "${game}". Available seeds: ${Object.keys(STARTER_SEEDS).join(', ')}`);
  }
  const spec = PACK_CATALOG[game];
  const filePath = path.join(outDir, spec.fileName);
  const existing = fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, 'utf8')) : null;
  const { pack, added } = mergeItemsIntoPack(game, existing, seed);
  const errors = validatePackObject(pack, spec.fileName);
  if (errors.length > 0) {
    throw new Error(`Seed validation failed for ${spec.fileName}: ${errors.join(' | ')}`);
  }
  atomicWriteJson(filePath, pack);
  return { filePath, added, total: Array.isArray(pack[spec.collectionKey]) ? pack[spec.collectionKey].length : 0 };
}

function parseJsonFromLlmText(rawText) {
  const trimmed = String(rawText || '').trim();
  const stripped = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return JSON.parse(stripped);
}

async function callProviderJson({ prompt, provider = 'auto', env = process.env, fetchFn = globalThis.fetch, timeoutMs = 30000 }) {
  const hasGeminiKey = typeof env.GEMINI_API_KEY === 'string' && env.GEMINI_API_KEY.trim().length > 0;
  const hasOpenAiKey = typeof env.OPENAI_API_KEY === 'string' && env.OPENAI_API_KEY.trim().length > 0;

  if (provider === 'gemini' && !hasGeminiKey) {
    throw new Error('GEMINI_API_KEY is required when using --provider gemini.');
  }
  if (provider === 'openai' && !hasOpenAiKey) {
    throw new Error('OPENAI_API_KEY is required when using --provider openai.');
  }
  if (provider !== 'auto' && provider !== 'gemini' && provider !== 'openai') {
    throw new Error(`Unknown provider "${provider}". Use auto, gemini, or openai.`);
  }

  const useGemini = provider === 'gemini' || (provider === 'auto' && hasGeminiKey);
  const useOpenAi = !useGemini && (provider === 'openai' || (provider === 'auto' && hasOpenAiKey));

  if (!useGemini && !useOpenAi) {
    throw new Error('No LLM API key configured. Set GEMINI_API_KEY or OPENAI_API_KEY in .env (or pass --dry-run).');
  }
  if (typeof fetchFn !== 'function') {
    throw new Error('Global fetch is unavailable; Node.js >=24.0.0 required.');
  }

  const signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
    ? AbortSignal.timeout(timeoutMs)
    : undefined;

  if (useGemini) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`;
    const res = await fetchFn(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          thinkingConfig: { thinkingBudget: 0 },
        },
      }),
    });
    if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
    const body = await res.json();
    const text = body && body.candidates && body.candidates[0] && body.candidates[0].content && body.candidates[0].content.parts && body.candidates[0].content.parts[0] && body.candidates[0].content.parts[0].text;
    return parseJsonFromLlmText(text);
  }

  const res = await fetchFn('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${env.OPENAI_API_KEY}`,
    },
    signal,
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      response_format: { type: 'json_object' },
      messages: [{ role: 'user', content: prompt }],
    }),
  });
  if (!res.ok) throw new Error(`OpenAI HTTP ${res.status}`);
  const body = await res.json();
  const text = body && body.choices && body.choices[0] && body.choices[0].message && body.choices[0].message.content;
  return parseJsonFromLlmText(text);
}

async function generateWithLlm({ game, tier, modifier, count = 6, provider = 'auto', dryRun = false, outDir = DEFAULT_DATA_DIR, env = process.env, fetchFn = globalThis.fetch }) {
  assertValidGenerationTarget({ game, tier, modifier });
  const prompt = buildLlmPrompt({ game, tier, modifier, count });
  const spec = PACK_CATALOG[game];
  const filePath = path.join(outDir, spec.fileName);

  if (dryRun) {
    return { dryRun: true, filePath, prompt };
  }

  const generatedPayload = await callProviderJson({ prompt, provider, env, fetchFn });
  const existing = fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, 'utf8')) : null;
  const { pack, added } = mergeItemsIntoPack(game, existing, generatedPayload);
  const errors = validatePackObject(pack, spec.fileName);
  if (errors.length > 0) {
    throw new Error(`Generated items failed verify_packs validation (existing pack untouched): ${errors.join(' | ')}`);
  }

  atomicWriteJson(filePath, pack);
  return { dryRun: false, filePath, added, total: Array.isArray(pack[spec.collectionKey]) ? pack[spec.collectionKey].length : 0 };
}

async function main(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);

  if (opts.mode === 'status') {
    const rows = getPackStatus(opts.outDir);
    console.log('GameArcade Content-Pack Status:');
    for (const row of rows) {
      const badge = !row.exists ? 'MISSING' : (row.valid ? 'VALID  ' : 'INVALID');
      console.log(`  [${badge}] ${row.fileName.padEnd(26)} (${row.gameId.padEnd(17)}) items=${row.count}`);
      if (row.exists && !row.valid) {
        for (const err of row.errors) console.error(`           - ${err}`);
      }
    }
    return;
  }

  if (opts.mode === 'seed') {
    const targets = opts.game === 'all' ? Object.keys(STARTER_SEEDS) : [opts.game];
    for (const g of targets) {
      const res = seedPack(g, opts.outDir);
      console.log(`[generate_packs] Seeded ${g} -> ${res.filePath} (+${res.added}, total=${res.total})`);
    }
    return;
  }

  if (opts.mode === 'llm') {
    const res = await generateWithLlm(opts);
    if (res.dryRun) {
      console.log(`[generate_packs] DRY RUN -> target ${res.filePath}\n---\n${res.prompt}\n---`);
    } else {
      console.log(`[generate_packs] Generated & verified ${opts.game} -> ${res.filePath} (+${res.added}, total=${res.total})`);
    }
    return;
  }

  throw new Error(`Unknown --mode "${opts.mode}". Use status, seed, or llm.`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`[generate_packs] ERROR: ${err.message}`);
    process.exit(1);
  });
}

module.exports = {
  PACK_CATALOG,
  STARTER_SEEDS,
  parseArgs,
  assertValidGenerationTarget,
  buildLlmPrompt,
  mergeItemsIntoPack,
  getPackStatus,
  seedPack,
  generateWithLlm,
  atomicWriteJson,
};
