#!/usr/bin/env node
'use strict';

/*
 * scripts/generate_packs.js
 * Does:    Offline & LLM-assisted content-pack generator, merger, status auditor,
 *          and pre-write validator CLI for all 7 GameArcade pack libraries
 *          (would_you_rather, trivia, jeopardy, fill_in_blank, taboo, werewolf,
 *          mystery_221b) plus Wedge Wars data/triviaBank.json so live gameplay
 *          runs with 0 default LLM calls.
 * Expects: Node.js >=24.0.0; optional GEMINI_API_KEY or OPENAI_API_KEY in .env
 *          only when running --mode llm without --dry-run.
 * Writes:  Atomically creates/updates validated data/*Pack.json or
 *          data/triviaBank.json files (or --out-dir) after per-item validation.
 */

require('dotenv/config');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const { KNOWLEDGE_TIERS, CONTENT_MODIFIERS, isYouthTier } = require('../public/shared/arcade-config');
const {
  PACK_CATALOG,
  TRIVIA_BANK_ROUNDS,
  TRIVIA_BANK_TIERS,
  normalizeDedupeText,
} = require('./pack_catalog');
const {
  TRIVIA_CATEGORIES,
  validatePackObject,
  validateTriviaBankItem,
  validateTriviaBankObject,
} = require('./verify_packs');

const DEFAULT_DATA_DIR = path.join(__dirname, '..', 'data');
const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
const DEFAULT_OPENAI_MODEL = 'gpt-4o-mini';

function parseCsvList(raw) {
  return String(raw || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseArgs(argv) {
  const opts = {
    mode: 'status',
    game: 'all',
    tier: 'adult_standard',
    modifier: 'classic',
    roundType: 'mc',
    category: '',
    count: 6,
    provider: 'auto',
    model: '',
    thinkingBudget: undefined,
    batch: false,
    tiers: null,
    modifiers: null,
    maxAvoid: 120,
    dryRun: false,
    outDir: DEFAULT_DATA_DIR,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--batch') {
      opts.batch = true;
    } else if (arg === '--mode' && argv[i + 1]) {
      opts.mode = argv[++i];
    } else if (arg === '--game' && argv[i + 1]) {
      opts.game = argv[++i];
    } else if (arg === '--tier' && argv[i + 1]) {
      opts.tier = argv[++i];
    } else if (arg === '--modifier' && argv[i + 1]) {
      opts.modifier = argv[++i];
    } else if (arg === '--round-type' && argv[i + 1]) {
      opts.roundType = argv[++i];
    } else if (arg === '--category' && argv[i + 1]) {
      opts.category = argv[++i];
    } else if (arg === '--count' && argv[i + 1]) {
      opts.count = Math.max(1, Math.min(50, Number(argv[++i]) || 6));
    } else if (arg === '--provider' && argv[i + 1]) {
      opts.provider = argv[++i];
    } else if (arg === '--model' && argv[i + 1]) {
      opts.model = argv[++i];
    } else if (arg === '--thinking-budget' && argv[i + 1]) {
      opts.thinkingBudget = argv[++i];
    } else if (arg === '--tiers' && argv[i + 1]) {
      opts.tiers = parseCsvList(argv[++i]);
    } else if (arg === '--modifiers' && argv[i + 1]) {
      opts.modifiers = parseCsvList(argv[++i]);
    } else if (arg === '--max-avoid' && argv[i + 1]) {
      opts.maxAvoid = Math.max(0, Math.min(500, Number(argv[++i]) || 120));
    } else if (arg === '--out-dir' && argv[i + 1]) {
      opts.outDir = path.resolve(argv[++i]);
    }
  }
  return opts;
}

function resolveTriviaBankTier(tier) {
  const norm = String(tier || 'standard').trim().toLowerCase();
  if (norm === 'family' || norm === 'family_k5' || norm === 'family_5_12' || norm === 'kids') {
    return 'family';
  }
  if (norm === 'standard' || norm === 'adult_standard' || norm === 'adult_hard' || norm === 'hard' || norm === 'expert') {
    return 'standard';
  }
  throw new Error(`Unknown trivia_bank tier "${tier}". Valid: ${TRIVIA_BANK_TIERS.join(', ')}`);
}

function isFactualGame(game) {
  if (game === 'trivia_bank') return true;
  const spec = Object.prototype.hasOwnProperty.call(PACK_CATALOG, game) ? PACK_CATALOG[game] : null;
  return Boolean(spec && spec.factualReasoning);
}

function resolveThinkingBudget({ game, thinkingBudget } = {}) {
  if (thinkingBudget !== undefined && thinkingBudget !== null && thinkingBudget !== '') {
    const raw = String(thinkingBudget).trim().toLowerCase();
    if (raw === 'auto' || raw === 'default' || raw === 'on') return null;
    if (raw === 'off' || raw === 'none') return 0;
    const parsed = Number(raw);
    if (!Number.isInteger(parsed) || parsed < 0) {
      throw new Error(`Invalid --thinking-budget "${thinkingBudget}". Use a non-negative integer, "auto", or "off".`);
    }
    return parsed;
  }
  return isFactualGame(game) ? null : 0;
}

function assertValidGenerationTarget({ game, tier, modifier, roundType = 'mc', category = '' }) {
  if (game === 'trivia_bank') {
    if (!Object.prototype.hasOwnProperty.call(TRIVIA_BANK_ROUNDS, roundType)) {
      throw new Error(`Unknown trivia_bank roundType "${roundType}". Valid: ${Object.keys(TRIVIA_BANK_ROUNDS).join(', ')}`);
    }
    resolveTriviaBankTier(tier);
    if (category && !TRIVIA_CATEGORIES.has(category)) {
      throw new Error(`Unknown category "${category}". Valid: ${Array.from(TRIVIA_CATEGORIES).join(', ')}`);
    }
    return;
  }
  if (!Object.prototype.hasOwnProperty.call(PACK_CATALOG, game)) {
    throw new Error(`Unknown game "${game}". Valid: ${Object.keys(PACK_CATALOG).concat(['trivia_bank']).join(', ')}`);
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
  if (category && !TRIVIA_CATEGORIES.has(category)) {
    throw new Error(`Unknown category "${category}". Valid: ${Array.from(TRIVIA_CATEGORIES).join(', ')}`);
  }
}

function extractAvoidLabels(game, existingData, { tier = null, roundType = 'mc', maxAvoid = 120 } = {}) {
  if (!existingData || typeof existingData !== 'object' || maxAvoid <= 0) return [];
  const prioritized = [];
  const rest = [];
  const seen = new Set();

  const pushLabel = (raw, isPriority) => {
    const clean = String(raw || '').replace(/\s+/g, ' ').trim();
    if (!clean) return;
    const key = normalizeDedupeText(clean);
    if (!key || seen.has(key)) return;
    seen.add(key);
    const trimmed = clean.length > 140 ? `${clean.slice(0, 137)}...` : clean;
    if (isPriority) prioritized.push(trimmed);
    else rest.push(trimmed);
  };

  if (game === 'trivia_bank') {
    const bankTier = tier ? resolveTriviaBankTier(tier) : 'standard';
    const roundGroup = existingData[roundType] && typeof existingData[roundType] === 'object' ? existingData[roundType] : {};
    for (const t of TRIVIA_BANK_TIERS) {
      const arr = Array.isArray(roundGroup[t]) ? roundGroup[t] : [];
      for (const item of arr) {
        pushLabel(TRIVIA_BANK_ROUNDS[roundType].avoidLabel(item), t === bankTier);
      }
    }
    return prioritized.concat(rest).slice(0, maxAvoid);
  }

  const spec = Object.prototype.hasOwnProperty.call(PACK_CATALOG, game) ? PACK_CATALOG[game] : null;
  if (!spec) return [];

  const primary = Array.isArray(existingData[spec.collectionKey]) ? existingData[spec.collectionKey] : [];
  for (const item of primary) {
    const isPriority = Boolean(tier && item && Array.isArray(item.tiers) && item.tiers.includes(tier));
    const label = typeof spec.avoidLabel === 'function' ? spec.avoidLabel(item) : '';
    pushLabel(label, isPriority);
  }

  if (spec.secondaryKey && typeof spec.secondaryAvoidLabel === 'function') {
    const secondary = Array.isArray(existingData[spec.secondaryKey]) ? existingData[spec.secondaryKey] : [];
    for (const item of secondary) {
      const isPriority = Boolean(tier && item && Array.isArray(item.tiers) && item.tiers.includes(tier));
      pushLabel(spec.secondaryAvoidLabel(item), isPriority);
    }
  }

  return prioritized.concat(rest).slice(0, maxAvoid);
}

function buildLlmPrompt({ game, tier, modifier = 'classic', count = 6, roundType = 'mc', category = '', avoidItems = [] }) {
  assertValidGenerationTarget({ game, tier, modifier, roundType, category });

  const avoidBlock = Array.isArray(avoidItems) && avoidItems.length > 0
    ? [
        'DO NOT repeat, rephrase, or closely overlap with any of these existing items:',
        ...avoidItems.map((entry) => `- ${entry}`),
      ].join('\n')
    : '';

  if (game === 'trivia_bank') {
    const bankTier = resolveTriviaBankTier(tier);
    const roundSpec = TRIVIA_BANK_ROUNDS[roundType];
    const audienceRule = bankTier === 'family'
      ? 'STRICT FAMILY/KIDS AUDIENCE (ages 7-13 + parents): Fun, clear, 100% G-rated factual trivia. Zero profanity, violence, alcohol, or obscure adult references.'
      : 'ADULT STANDARD PUB TRIVIA: Engaging, verifiable, crisp factual questions with unambiguous single correct answers and plausible distractors.';
    const categoryRule = category
      ? `Focus all ${count} questions on category "${category}".`
      : (roundSpec.requiresCategory
          ? `Spread questions evenly across these exact categories: ${Array.from(TRIVIA_CATEGORIES).join(', ')}.`
          : 'Cover a lively variety of general knowledge subjects.');

    return [
      `Generate ${count} brand-new, factually verified Wedge Wars trivia bank questions for round type "${roundType}" (${roundSpec.label}).`,
      `Target Bank Tier: ${bankTier}.`,
      audienceRule,
      categoryRule,
      'Double-check every fact, date, name, and correctIndex (0-based) before returning JSON. Options must be 4 distinct, plausible choices.',
      'Return ONLY valid JSON matching this exact schema (no markdown fences, no commentary):',
      roundSpec.schemaHint,
      avoidBlock,
    ].filter(Boolean).join('\n');
  }

  const spec = PACK_CATALOG[game];
  const tierMeta = KNOWLEDGE_TIERS[tier];
  const modMeta = CONTENT_MODIFIERS[modifier];

  const safetyRule = isYouthTier(tier)
    ? 'STRICT YOUTH SAFETY: Keep vocabulary, humor, and topics 100% G-rated, joyful, and age-appropriate for children/families. Zero profanity, violence, alcohol, or adult innuendo.'
    : (modifier === 'spicy_18'
        ? 'ADULT 18+ PARTY TONE: Cheeky, funny, bold adult party humor (PG-13/R social comedy). Keep respectful — zero hate speech, slurs, or illegal acts.'
        : 'CLEAN GENERAL AUDIENCE: Clever, engaging, accurate prompts suitable for mixed adult/teen party groups.');

  const factualRule = isFactualGame(game)
    ? 'FACTUAL ACCURACY: Double-check every answer, spelling, and correctIndex before returning JSON. Avoid ambiguous or outdated trivia.'
    : '';
  const categoryRule = category
    ? `Focus all ${count} items on category "${category}".`
    : '';

  return [
    `Generate ${count} brand-new, original items for the party game "${game}".`,
    `Target Knowledge Tier: ${tier} (${tierMeta.label} — ${tierMeta.ageHint}).`,
    `Target Content Modifier: ${modifier} (${modMeta.label} — ${modMeta.description}).`,
    safetyRule,
    factualRule,
    categoryRule,
    'Return ONLY valid JSON matching this exact schema (no markdown fences, no commentary):',
    spec.schemaHint.replace(/<tier>/g, tier).replace(/<mod>/g, modifier),
    'Every item must have a unique id and non-empty fields. Do not repeat examples.',
    avoidBlock,
  ].filter(Boolean).join('\n');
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
  let duplicatesSkipped = 0;

  for (const item of Array.isArray(incoming) ? incoming : []) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const key = dedupeKeyFn(item);
    if ((item.id && seenIds.has(item.id)) || (key && seenKeys.has(key))) {
      duplicatesSkipped += 1;
      continue;
    }
    result.push(item);
    if (item.id) seenIds.add(item.id);
    if (key) seenKeys.add(key);
    added += 1;
  }
  return { merged: result, added, duplicatesSkipped };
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
  let duplicatesSkipped = primary.duplicatesSkipped;

  if (spec.secondaryKey) {
    const secKeyFn = typeof spec.secondaryDedupeKey === 'function'
      ? spec.secondaryDedupeKey
      : (item) => normalizeDedupeText((item && item.text) || (item && item.id));
    const secondary = mergeArrayUnique(base[spec.secondaryKey], incomingPayload[spec.secondaryKey], secKeyFn);
    base[spec.secondaryKey] = secondary.merged;
    addedTotal += secondary.added;
    duplicatesSkipped += secondary.duplicatesSkipped;
  }

  return { pack: base, added: addedTotal, duplicatesSkipped };
}

function isCoverageCountOnlyError(errMsg) {
  return /has only \d+ prompts \(need >= \d+\)/i.test(String(errMsg || ''));
}

function validateCandidateAddition(game, workingPack, collectionKey, candidate, fileName) {
  const spec = PACK_CATALOG[game];
  const trial = Object.assign({}, workingPack, {
    gameId: game,
    version: workingPack.version || '1.0.0',
  });
  const currentArr = Array.isArray(workingPack[collectionKey]) ? workingPack[collectionKey] : [];
  trial[collectionKey] = currentArr.concat([candidate]);

  // For dual-collection packs starting from empty, supply a minimal valid sibling
  // while testing an individual item so sibling emptiness doesn't mask item errors.
  if (game === 'fill_in_blank') {
    if (collectionKey === 'prompts' && (!Array.isArray(trial.responses) || trial.responses.length === 0)) {
      trial.responses = [{ id: '__probe_resp__', tiers: ['adult_standard'], modifiers: ['classic'], text: 'probe response' }];
    } else if (collectionKey === 'responses' && (!Array.isArray(trial.prompts) || trial.prompts.length === 0)) {
      trial.prompts = [{ id: '__probe_prompt__', tiers: ['adult_standard'], modifiers: ['classic'], text: 'Probe ___ prompt.' , pickCount: 1 }];
    }
  } else if (game === 'werewolf') {
    if (collectionKey === 'roles') {
      while (trial.roles.length < 3) {
        const padIdx = trial.roles.length;
        trial.roles = trial.roles.concat([{
          id: `__probe_role_${padIdx}__`,
          name: `Probe ${padIdx}`,
          team: 'village',
          wakeOrder: 0,
          narrationScript: 'Probe narration script.',
          tiers: ['adult_standard'],
          modifiers: ['classic'],
        }]);
      }
      if (!Array.isArray(trial.presets) || trial.presets.length === 0) {
        const probeId = trial.roles[0].id;
        trial.presets = [{ id: '__probe_preset__', playerCount: 3, roleIds: [probeId, probeId, probeId, probeId, probeId, probeId] }];
      }
    }
  }

  const rawErrors = validatePackObject(trial, fileName);
  const existingWasEmpty = !Array.isArray(workingPack[spec.collectionKey]) || workingPack[spec.collectionKey].length === 0;
  return existingWasEmpty ? rawErrors.filter((e) => !isCoverageCountOnlyError(e)) : rawErrors;
}

function mergeValidatedIncoming(game, existingPack, incomingPayload, fileName) {
  const spec = typeof game === 'string' && Object.prototype.hasOwnProperty.call(PACK_CATALOG, game) ? PACK_CATALOG[game] : null;
  if (!spec) throw new Error(`Unsupported game "${game}"`);
  if (!incomingPayload || typeof incomingPayload !== 'object' || Array.isArray(incomingPayload)) {
    throw new Error('Incoming payload must be a JSON object.');
  }

  const working = existingPack && typeof existingPack === 'object'
    ? JSON.parse(JSON.stringify(Object.assign({}, existingPack, { gameId: game, version: existingPack.version || '1.0.0' })))
    : { gameId: game, version: '1.0.0' };

  if (!Array.isArray(working[spec.collectionKey])) working[spec.collectionKey] = [];
  if (spec.secondaryKey && !Array.isArray(working[spec.secondaryKey])) working[spec.secondaryKey] = [];

  const rejected = [];
  let added = 0;
  let duplicatesSkipped = 0;

  const processCollection = (collectionKey, dedupeKeyFn, incomingArr) => {
    if (!Array.isArray(incomingArr)) return;
    const seenIds = new Set(working[collectionKey].map((x) => x && x.id).filter(Boolean));
    const seenKeys = new Set(working[collectionKey].map((x) => dedupeKeyFn(x)).filter(Boolean));

    for (const [idx, item] of incomingArr.entries()) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        rejected.push({ collection: collectionKey, index: idx, errors: [`${collectionKey}#${idx}: item must be an object.`] });
        continue;
      }
      const key = dedupeKeyFn(item);
      if ((item.id && seenIds.has(item.id)) || (key && seenKeys.has(key))) {
        duplicatesSkipped += 1;
        continue;
      }
      const itemErrors = validateCandidateAddition(game, working, collectionKey, item, fileName);
      if (itemErrors.length > 0) {
        rejected.push({ collection: collectionKey, index: idx, id: item.id || null, errors: itemErrors });
        continue;
      }
      working[collectionKey].push(item);
      if (item.id) seenIds.add(item.id);
      if (key) seenKeys.add(key);
      added += 1;
    }
  };

  processCollection(spec.collectionKey, spec.dedupeKey, incomingPayload[spec.collectionKey]);
  if (spec.secondaryKey) {
    const secKeyFn = typeof spec.secondaryDedupeKey === 'function'
      ? spec.secondaryDedupeKey
      : (item) => normalizeDedupeText((item && item.text) || (item && item.id));
    processCollection(spec.secondaryKey, secKeyFn, incomingPayload[spec.secondaryKey]);
  }

  return { pack: working, added, duplicatesSkipped, rejected };
}

function mergeTriviaBankValidated(existingBank, incomingPayload, { roundType, bankTier, fileName = 'triviaBank.json' }) {
  if (!Object.prototype.hasOwnProperty.call(TRIVIA_BANK_ROUNDS, roundType)) {
    throw new Error(`Unsupported trivia_bank roundType "${roundType}".`);
  }
  if (!incomingPayload || typeof incomingPayload !== 'object' || Array.isArray(incomingPayload)) {
    throw new Error('Incoming trivia_bank payload must be a JSON object.');
  }

  const working = existingBank && typeof existingBank === 'object'
    ? JSON.parse(JSON.stringify(existingBank))
    : { version: 1 };
  if (!working[roundType] || typeof working[roundType] !== 'object') {
    working[roundType] = { family: [], standard: [] };
  }
  for (const t of TRIVIA_BANK_TIERS) {
    if (!Array.isArray(working[roundType][t])) working[roundType][t] = [];
  }

  const seenQuestions = new Set();
  for (const t of TRIVIA_BANK_TIERS) {
    for (const q of working[roundType][t]) {
      const key = normalizeDedupeText(q && q.question);
      if (key) seenQuestions.add(key);
    }
  }

  const incoming = Array.isArray(incomingPayload.questions) ? incomingPayload.questions : [];
  const rejected = [];
  let added = 0;
  let duplicatesSkipped = 0;

  for (const [idx, item] of incoming.entries()) {
    const label = `${fileName}#${roundType}.${bankTier}[incoming:${idx}]`;
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      rejected.push({ index: idx, errors: [`${label}: question must be an object.`] });
      continue;
    }
    const qKey = normalizeDedupeText(item.question);
    if (qKey && seenQuestions.has(qKey)) {
      duplicatesSkipped += 1;
      continue;
    }
    const errs = validateTriviaBankItem(roundType, item, label);
    if (errs.length > 0) {
      rejected.push({ index: idx, errors: errs });
      continue;
    }
    working[roundType][bankTier].push(item);
    if (qKey) seenQuestions.add(qKey);
    added += 1;
  }

  return { bank: working, added, duplicatesSkipped, rejected };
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

function getTriviaBankStatus(dataDir = DEFAULT_DATA_DIR) {
  const filePath = path.join(dataDir, 'triviaBank.json');
  if (!fs.existsSync(filePath)) {
    return { exists: false, valid: false, total: 0, counts: {}, errors: ['File not created yet'] };
  }
  let bank;
  try {
    bank = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    return {
      exists: true,
      valid: false,
      total: 0,
      counts: {},
      errors: [`Invalid JSON: ${err && err.message ? err.message : 'parse error'}`],
    };
  }
  const errors = validateTriviaBankObject(bank, 'triviaBank.json');
  const counts = {};
  let total = 0;
  for (const [key, group] of Object.entries(bank)) {
    if (!group || typeof group !== 'object' || Array.isArray(group)) continue;
    let roundTotal = 0;
    for (const arr of Object.values(group)) {
      if (Array.isArray(arr)) roundTotal += arr.length;
    }
    counts[key] = roundTotal;
    total += roundTotal;
  }
  return { exists: true, valid: errors.length === 0, total, counts, errors };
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

async function postProviderJson({ url, headers, payload, fetchFn, timeoutMs, label }) {
  const signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
    ? AbortSignal.timeout(timeoutMs)
    : undefined;
  const res = await fetchFn(url, {
    method: 'POST',
    headers: Object.assign({ 'Content-Type': 'application/json' }, headers),
    signal,
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`${label} HTTP ${res.status}`);
  return res.json();
}

function resolveProviderSelection({ provider = 'auto', env = process.env, fetchFn = globalThis.fetch }) {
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
  return { useGemini, useOpenAi };
}

function readJsonIfValid(filePath) {
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

async function callProviderJson({
  prompt,
  game = '',
  provider = 'auto',
  model = '',
  thinkingBudget = undefined,
  env = process.env,
  fetchFn = globalThis.fetch,
  timeoutMs = undefined,
}) {
  const { useGemini } = resolveProviderSelection({ provider, env, fetchFn });

  const configuredModel = String(model || (env && env.PACK_GEN_MODEL) || '').trim();
  const resolvedBudget = resolveThinkingBudget({ game, thinkingBudget });
  const effectiveTimeout = timeoutMs || (resolvedBudget === 0 ? 30000 : 60000);

  if (useGemini) {
    const geminiModel = configuredModel || DEFAULT_GEMINI_MODEL;
    const generationConfig = { responseMimeType: 'application/json' };
    if (resolvedBudget !== null) {
      generationConfig.thinkingConfig = { thinkingBudget: resolvedBudget };
    }
    const body = await postProviderJson({
      url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(geminiModel)}:generateContent`,
      headers: { 'x-goog-api-key': env.GEMINI_API_KEY },
      payload: {
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig,
      },
      fetchFn,
      timeoutMs: effectiveTimeout,
      label: 'Gemini',
    });
    const text = body && body.candidates && body.candidates[0] && body.candidates[0].content && body.candidates[0].content.parts && body.candidates[0].content.parts[0] && body.candidates[0].content.parts[0].text;
    return parseJsonFromLlmText(text);
  }

  const openAiModel = configuredModel || DEFAULT_OPENAI_MODEL;
  const body = await postProviderJson({
    url: 'https://api.openai.com/v1/chat/completions',
    headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}` },
    payload: {
      model: openAiModel,
      response_format: { type: 'json_object' },
      messages: [{ role: 'user', content: prompt }],
    },
    fetchFn,
    timeoutMs: effectiveTimeout,
    label: 'OpenAI',
  });
  const text = body && body.choices && body.choices[0] && body.choices[0].message && body.choices[0].message.content;
  return parseJsonFromLlmText(text);
}

async function generateWithLlm({
  game,
  tier = 'adult_standard',
  modifier = 'classic',
  roundType = 'mc',
  category = '',
  count = 6,
  provider = 'auto',
  model = '',
  thinkingBudget = undefined,
  maxAvoid = 120,
  dryRun = false,
  outDir = DEFAULT_DATA_DIR,
  env = process.env,
  fetchFn = globalThis.fetch,
}) {
  assertValidGenerationTarget({ game, tier, modifier, roundType, category });
  if (!dryRun) {
    resolveProviderSelection({ provider, env, fetchFn });
  }

  if (game === 'trivia_bank') {
    const bankTier = resolveTriviaBankTier(tier);
    const filePath = path.join(outDir, 'triviaBank.json');
    const existingForAvoid = readJsonIfValid(filePath);
    const avoidItems = extractAvoidLabels('trivia_bank', existingForAvoid, { tier: bankTier, roundType, maxAvoid });
    const prompt = buildLlmPrompt({ game: 'trivia_bank', tier: bankTier, roundType, category, count, avoidItems });

    if (dryRun) {
      return { dryRun: true, filePath, prompt, avoidCount: avoidItems.length };
    }

    const generatedPayload = await callProviderJson({
      prompt,
      game: 'trivia_bank',
      provider,
      model,
      thinkingBudget,
      env,
      fetchFn,
    });

    const existing = fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, 'utf8')) : null;
    const { bank, added, duplicatesSkipped, rejected } = mergeTriviaBankValidated(existing, generatedPayload, {
      roundType,
      bankTier,
      fileName: 'triviaBank.json',
    });

    if (added === 0 && rejected.length > 0) {
      const sampleErrs = rejected.slice(0, 3).map((r) => r.errors.join('; ')).join(' | ');
      throw new Error(`Generated triviaBank items failed verify_packs validation (existing bank untouched): ${sampleErrs}`);
    }

    if (added > 0) {
      const fullErrors = validateTriviaBankObject(bank, 'triviaBank.json');
      if (fullErrors.length > 0) {
        throw new Error(`Merged triviaBank failed verify_packs validation (existing bank untouched): ${fullErrors.slice(0, 5).join(' | ')}`);
      }
      atomicWriteJson(filePath, bank);
    }

    return {
      dryRun: false,
      filePath,
      added,
      duplicatesSkipped,
      rejectedCount: rejected.length,
      rejected,
      total: bank[roundType][bankTier].length,
    };
  }

  const spec = PACK_CATALOG[game];
  const filePath = path.join(outDir, spec.fileName);
  const existingForAvoid = readJsonIfValid(filePath);
  const avoidItems = extractAvoidLabels(game, existingForAvoid, { tier, maxAvoid });
  const prompt = buildLlmPrompt({ game, tier, modifier, count, category, avoidItems });

  if (dryRun) {
    return { dryRun: true, filePath, prompt, avoidCount: avoidItems.length };
  }

  const generatedPayload = await callProviderJson({
    prompt,
    game,
    provider,
    model,
    thinkingBudget,
    env,
    fetchFn,
  });

  const existing = fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, 'utf8')) : null;
  const { pack, added, duplicatesSkipped, rejected } = mergeValidatedIncoming(
    game,
    existing,
    generatedPayload,
    spec.fileName
  );

  if (added === 0 && rejected.length > 0) {
    const sampleErrs = rejected.slice(0, 3).map((r) => r.errors.join('; ')).join(' | ');
    throw new Error(`Generated items failed verify_packs validation (existing pack untouched): ${sampleErrs}`);
  }

  if (added > 0) {
    const errors = validatePackObject(pack, spec.fileName);
    if (errors.length > 0) {
      throw new Error(`Generated items failed verify_packs validation (existing pack untouched): ${errors.join(' | ')}`);
    }
    atomicWriteJson(filePath, pack);
  }

  return {
    dryRun: false,
    filePath,
    added,
    duplicatesSkipped,
    rejectedCount: rejected.length,
    rejected,
    total: Array.isArray(pack[spec.collectionKey]) ? pack[spec.collectionKey].length : 0,
  };
}

function buildBatchTargets({ game, tiers = null, modifiers = null, roundType = 'all' }) {
  if (game === 'trivia_bank') {
    const targetRounds = (!roundType || roundType === 'all')
      ? Object.keys(TRIVIA_BANK_ROUNDS)
      : [roundType];
    const targetTiers = Array.isArray(tiers) && tiers.length > 0
      ? tiers.map((t) => resolveTriviaBankTier(t))
      : TRIVIA_BANK_TIERS.slice();
    const uniqueTiers = Array.from(new Set(targetTiers));
    const targets = [];
    for (const r of targetRounds) {
      for (const t of uniqueTiers) {
        targets.push({ game: 'trivia_bank', roundType: r, tier: t, modifier: 'classic' });
      }
    }
    return targets;
  }

  const targetTiers = Array.isArray(tiers) && tiers.length > 0 ? tiers : Object.keys(KNOWLEDGE_TIERS);
  const targetMods = Array.isArray(modifiers) && modifiers.length > 0 ? modifiers : Object.keys(CONTENT_MODIFIERS);
  const targets = [];
  for (const t of targetTiers) {
    for (const m of targetMods) {
      if (m === 'spicy_18' && isYouthTier(t)) continue;
      targets.push({ game, tier: t, modifier: m });
    }
  }
  return targets;
}

async function runBatchLlm(opts) {
  const targets = buildBatchTargets({
    game: opts.game,
    tiers: opts.tiers,
    modifiers: opts.modifiers,
    roundType: opts.roundType === 'mc' && opts.batch && !opts.explicitRoundType ? 'all' : opts.roundType,
  });

  const steps = [];
  let totalAdded = 0;
  let totalDuplicates = 0;
  let totalRejected = 0;
  const failures = [];

  for (const target of targets) {
    try {
      const res = await generateWithLlm(Object.assign({}, opts, target));
      steps.push({ target, ok: true, result: res });
      if (!res.dryRun) {
        totalAdded += res.added || 0;
        totalDuplicates += res.duplicatesSkipped || 0;
        totalRejected += res.rejectedCount || 0;
      }
    } catch (err) {
      const msg = err && err.message ? err.message : String(err);
      steps.push({ target, ok: false, error: msg });
      failures.push({ target, error: msg });
    }
  }

  return { targetsCount: targets.length, steps, totalAdded, totalDuplicates, totalRejected, failures };
}

async function main(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  opts.explicitRoundType = argv.includes('--round-type');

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
    const bankStatus = getTriviaBankStatus(opts.outDir);
    if (bankStatus.exists) {
      const badge = bankStatus.valid ? 'VALID  ' : 'INVALID';
      const breakdown = Object.entries(bankStatus.counts).map(([k, v]) => `${k}:${v}`).join(' ');
      console.log(`  [${badge}] ${'triviaBank.json'.padEnd(26)} (${'trivia_bank'.padEnd(17)}) items=${bankStatus.total} (${breakdown})`);
      if (!bankStatus.valid) {
        for (const err of bankStatus.errors.slice(0, 10)) console.error(`           - ${err}`);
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
    if (opts.batch) {
      const summary = await runBatchLlm(opts);
      for (const step of summary.steps) {
        const label = step.target.game === 'trivia_bank'
          ? `trivia_bank/${step.target.roundType}/${step.target.tier}`
          : `${step.target.game}/${step.target.tier}/${step.target.modifier}`;
        if (!step.ok) {
          console.error(`[generate_packs] BATCH FAIL ${label}: ${step.error}`);
        } else if (step.result.dryRun) {
          console.log(`[generate_packs] BATCH DRY RUN ${label} (avoid=${step.result.avoidCount})`);
        } else {
          console.log(`[generate_packs] BATCH OK ${label}: +${step.result.added} added, ${step.result.duplicatesSkipped} dupes, ${step.result.rejectedCount} rejected (total=${step.result.total})`);
        }
      }
      console.log(`[generate_packs] Batch complete: ${summary.targetsCount} targets, +${summary.totalAdded} added, ${summary.totalDuplicates} dupes, ${summary.totalRejected} rejected, ${summary.failures.length} failures.`);
      if (summary.failures.length > 0 && summary.totalAdded === 0 && !opts.dryRun) {
        process.exitCode = 1;
      }
      return;
    }

    const res = await generateWithLlm(opts);
    if (res.dryRun) {
      console.log(`[generate_packs] DRY RUN -> target ${res.filePath} (avoid=${res.avoidCount})\n---\n${res.prompt}\n---`);
    } else {
      console.log(`[generate_packs] Generated & verified ${opts.game} -> ${res.filePath} (+${res.added}, dupes=${res.duplicatesSkipped}, rejected=${res.rejectedCount}, total=${res.total})`);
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
  TRIVIA_BANK_ROUNDS,
  TRIVIA_BANK_TIERS,
  STARTER_SEEDS,
  parseArgs,
  isFactualGame,
  resolveThinkingBudget,
  resolveTriviaBankTier,
  assertValidGenerationTarget,
  extractAvoidLabels,
  buildLlmPrompt,
  mergeItemsIntoPack,
  mergeValidatedIncoming,
  mergeTriviaBankValidated,
  buildBatchTargets,
  runBatchLlm,
  getPackStatus,
  getTriviaBankStatus,
  seedPack,
  generateWithLlm,
  atomicWriteJson,
};
