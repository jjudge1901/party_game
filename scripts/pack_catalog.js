'use strict';

/*
 * scripts/pack_catalog.js
 * Does:    Single-source metadata catalog for all 7 GameArcade content packs
 *          plus Wedge Wars triviaBank.json round schemas (filenames, collection
 *          keys, normalized dedupe keys, avoid-list extractors, schema hints,
 *          and item counting) shared by verify_packs.js and generate_packs.js.
 * Expects: Node.js >=24.0.0.
 * Writes:  Nothing (pure constant & helper module).
 */

function normalizeDedupeText(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const PACK_CATALOG = Object.freeze({
  would_you_rather: {
    fileName: 'wouldYouRatherPack.json',
    collectionKey: 'prompts',
    factualReasoning: false,
    dedupeKey: (item) => {
      const a = normalizeDedupeText(item && item.optionA);
      const b = normalizeDedupeText(item && item.optionB);
      if (!a && !b) return '';
      return a <= b ? `${a}||${b}` : `${b}||${a}`;
    },
    avoidLabel: (item) => (item && item.optionA && item.optionB ? `${item.optionA} OR ${item.optionB}` : ''),
    schemaHint: '{ "prompts": [{ "id": "wyr_...", "tiers": ["<tier>"], "modifiers": ["<mod>"], "category": "Topic", "optionA": "...", "optionB": "...", "debateTip": "..." }] }',
  },
  trivia: {
    fileName: 'triviaPack.json',
    collectionKey: 'questions',
    factualReasoning: true,
    dedupeKey: (item) => normalizeDedupeText(item && item.question),
    avoidLabel: (item) => String((item && item.question) || '').trim(),
    schemaHint: '{ "questions": [{ "id": "trv_...", "tiers": ["<tier>"], "modifiers": ["<mod>"], "category": "Geography|Entertainment|History|Art & Literature|Science & Nature|Sports & Leisure", "question": "...", "options": ["A","B","C","D"], "correctIndex": 0, "acceptableAnswers": ["..."], "hint1": "...", "hint2": "..." }] }',
  },
  jeopardy: {
    fileName: 'jeopardyPack.json',
    collectionKey: 'boards',
    factualReasoning: true,
    dedupeKey: (item) => normalizeDedupeText(item && item.title),
    avoidLabel: (item) => {
      if (!item || !item.title) return '';
      const cats = Array.isArray(item.categories)
        ? item.categories.map((c) => c && c.name).filter(Boolean).join(', ')
        : '';
      return cats ? `${item.title} (${cats})` : String(item.title).trim();
    },
    schemaHint: '{ "boards": [{ "id": "jep_<unique_board_slug>", "title": "...", "tiers": ["<tier>"], "modifiers": ["<mod>"], "categories": [{ "name": "...", "clues": [{ "id": "jep_<unique_board_slug>_c1_r1", "value": 100, "clue": "...", "answer": "...", "acceptableAnswers": ["..."], "hint1": "...", "hint2": "...", "isDailyDouble": false }] }] }] } (IMPORTANT: Every clue id MUST be globally unique across ALL boards using the board slug + column/row, e.g. jep_space_c1_r1..jep_space_c5_r4; never reuse generic IDs like c1.)',
  },
  fill_in_blank: {
    fileName: 'fillInBlankPack.json',
    collectionKey: 'prompts',
    secondaryKey: 'responses',
    factualReasoning: false,
    dedupeKey: (item) => normalizeDedupeText(item && item.text),
    secondaryDedupeKey: (item) => normalizeDedupeText(item && item.text),
    avoidLabel: (item) => String((item && item.text) || '').trim(),
    secondaryAvoidLabel: (item) => String((item && item.text) || '').trim(),
    schemaHint: '{ "prompts": [{ "id": "fib_p_...", "tiers": ["<tier>"], "modifiers": ["<mod>"], "text": "The secret ingredient was ___.", "pickCount": 1 }], "responses": [{ "id": "fib_r_...", "tiers": ["<tier>"], "modifiers": ["<mod>"], "text": "an overly confident raccoon" }] }',
  },
  taboo: {
    fileName: 'tabooPack.json',
    collectionKey: 'cards',
    factualReasoning: false,
    dedupeKey: (item) => normalizeDedupeText(item && item.targetWord),
    avoidLabel: (item) => String((item && item.targetWord) || '').trim(),
    schemaHint: '{ "cards": [{ "id": "tab_...", "tiers": ["<tier>"], "modifiers": ["<mod>"], "targetWord": "Volcano", "forbiddenWords": ["Lava", "Erupt", "Mountain", "Ash", "Magma"] }] }',
  },
  werewolf: {
    fileName: 'werewolfPack.json',
    collectionKey: 'roles',
    secondaryKey: 'presets',
    factualReasoning: false,
    dedupeKey: (item) => normalizeDedupeText((item && item.id) || (item && item.name)),
    secondaryDedupeKey: (item) => normalizeDedupeText(item && item.id),
    avoidLabel: (item) => String((item && item.name) || (item && item.id) || '').trim(),
    schemaHint: '{ "roles": [{ "id": "seer", "name": "Seer", "team": "village", "wakeOrder": 2, "narrationScript": "Seer, wake up and inspect one player or two center cards.", "tiers": ["family_5_12","adult_standard"], "modifiers": ["classic"] }], "presets": [{ "id": "p3", "playerCount": 3, "roleIds": ["werewolf","werewolf","seer","robber","troublemaker","villager"] }] }',
  },
  mystery_221b: {
    fileName: 'mystery221bPack.json',
    collectionKey: 'cases',
    factualReasoning: true,
    dedupeKey: (item) => normalizeDedupeText(item && item.title),
    avoidLabel: (item) => String((item && item.title) || '').trim(),
    schemaHint: '{ "cases": [{ "id": "case_...", "title": "...", "tiers": ["<tier>"], "modifiers": ["<mod>"], "suspects": ["A","B","C"], "locations": ["L1","L2","L3"], "motives": ["M1","M2","M3"], "solution": { "suspect": "A", "location": "L1", "motive": "M1" }, "clues": [{ "id": "cl1", "location": "L2", "text": "...", "eliminates": { "suspect": "B" } }] }] }',
  },
});

const TRIVIA_BANK_TIERS = Object.freeze(['family', 'standard']);

const TRIVIA_BANK_ROUNDS = Object.freeze({
  mc: {
    label: 'Multiple Choice (Standard / Steal)',
    requiresCategory: true,
    dedupeKey: (item) => normalizeDedupeText(item && item.question),
    avoidLabel: (item) => String((item && item.question) || '').trim(),
    schemaHint: '{ "questions": [{ "question": "...", "options": ["A","B","C","D"], "correctIndex": 0, "category": "Geography|Entertainment|History|Art & Literature|Science & Nature|Sports & Leisure" }] }',
  },
  blitz: {
    label: 'Rapid Blitz',
    requiresCategory: false,
    dedupeKey: (item) => normalizeDedupeText(item && item.question),
    avoidLabel: (item) => String((item && item.question) || '').trim(),
    schemaHint: '{ "questions": [{ "question": "...", "options": ["A","B","C","D"], "correctIndex": 0 }] }',
  },
  freeText: {
    label: 'Free Text',
    requiresCategory: true,
    dedupeKey: (item) => normalizeDedupeText(item && item.question),
    avoidLabel: (item) => String((item && item.question) || '').trim(),
    schemaHint: '{ "questions": [{ "question": "...", "answer": "Iron", "acceptableAnswers": ["Iron", "Fe"], "hint": "Short clue without giving away the word", "category": "Geography|Entertainment|History|Art & Literature|Science & Nature|Sports & Leisure" }] }',
  },
  switchagories: {
    label: 'Double J Pick (Switchagories)',
    requiresCategory: true,
    dedupeKey: (item) => normalizeDedupeText(item && item.question),
    avoidLabel: (item) => String((item && item.question) || '').trim(),
    schemaHint: '{ "questions": [{ "question": "...", "options": ["A","B","C","D"], "correctIndex": 0, "category": "Geography|Entertainment|History|Art & Literature|Science & Nature|Sports & Leisure" }] }',
  },
});

function countPackItems(pack, gameId, { includeSecondary = false } = {}) {
  const spec = typeof gameId === 'string' && Object.prototype.hasOwnProperty.call(PACK_CATALOG, gameId)
    ? PACK_CATALOG[gameId]
    : null;
  if (!spec || !pack || typeof pack !== 'object') return 0;
  const primary = Array.isArray(pack[spec.collectionKey]) ? pack[spec.collectionKey].length : 0;
  if (!includeSecondary || !spec.secondaryKey) return primary;
  const secondary = Array.isArray(pack[spec.secondaryKey]) ? pack[spec.secondaryKey].length : 0;
  return primary + secondary;
}

module.exports = {
  normalizeDedupeText,
  PACK_CATALOG,
  TRIVIA_BANK_TIERS,
  TRIVIA_BANK_ROUNDS,
  countPackItems,
};
