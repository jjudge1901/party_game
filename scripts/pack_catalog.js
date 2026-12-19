'use strict';

/*
 * scripts/pack_catalog.js
 * Does:    Single-source metadata catalog for all 7 GameArcade content packs
 *          (filenames, collection keys, dedupe key functions, schema hints, and
 *          item counting) shared by verify_packs.js and generate_packs.js.
 * Expects: Node.js >=24.0.0.
 * Writes:  Nothing (pure constant & helper module).
 */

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
  PACK_CATALOG,
  countPackItems,
};
