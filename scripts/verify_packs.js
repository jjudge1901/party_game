#!/usr/bin/env node
'use strict';

/*
 * scripts/verify_packs.js
 * Does:    Validates all data/*Pack.json content libraries across all 7 GameArcade
 *          schemas (would_you_rather, trivia, jeopardy, fill_in_blank, taboo,
 *          werewolf, mystery_221b) for schema integrity, duplicate IDs/content,
 *          tier/modifier coverage, spicy_18 youth isolation, and deterministic
 *          unique solvability for 221B mysteries.
 * Expects: Node.js >=24.0.0; JSON files matching data/*Pack.json.
 * Writes:  Nothing (read-only verification; exits 0 on pass, 1 on failure).
 */

const fs = require('node:fs');
const path = require('node:path');
const { KNOWLEDGE_TIERS, CONTENT_MODIFIERS, isYouthTier } = require('../public/shared/arcade-config');

const DATA_DIR = path.join(__dirname, '..', 'data');
const VALID_TIERS = new Set(Object.keys(KNOWLEDGE_TIERS));
const VALID_MODIFIERS = new Set(Object.keys(CONTENT_MODIFIERS));
const TRIVIA_CATEGORIES = new Set([
  'Geography',
  'Entertainment',
  'History',
  'Art & Literature',
  'Science & Nature',
  'Sports & Leisure',
]);
const WEREWOLF_TEAMS = new Set(['village', 'werewolf', 'tanner']);

function validateTiersAndModifiers(item, label, errors, tierCounts, modifierCounts) {
  if (!Array.isArray(item.tiers) || item.tiers.length === 0) {
    errors.push(`${label}: tiers must be a non-empty array.`);
  } else {
    for (const tier of item.tiers) {
      if (!VALID_TIERS.has(tier)) {
        errors.push(`${label}: unknown tier "${tier}".`);
      } else if (tierCounts) {
        tierCounts[tier] = (tierCounts[tier] || 0) + 1;
      }
    }
  }

  if (!Array.isArray(item.modifiers) || item.modifiers.length === 0) {
    errors.push(`${label}: modifiers must be a non-empty array.`);
  } else {
    for (const mod of item.modifiers) {
      if (!VALID_MODIFIERS.has(mod)) {
        errors.push(`${label}: unknown modifier "${mod}".`);
      } else if (modifierCounts) {
        modifierCounts[mod] = (modifierCounts[mod] || 0) + 1;
      }
    }
    if (item.modifiers.includes('spicy_18') && Array.isArray(item.tiers) && item.tiers.some((t) => isYouthTier(t))) {
      errors.push(`${label}: spicy_18 item must NEVER include a Youth tier (${item.tiers.join(', ')}).`);
    }
  }
}

function validateWouldYouRatherPack(pack, fileName) {
  const errors = [];
  if (!Array.isArray(pack.prompts) || pack.prompts.length === 0) {
    errors.push(`${fileName}: prompts must be a non-empty array.`);
    return errors;
  }

  const seenIds = new Set();
  const seenPairs = new Set();
  const tierCounts = {};
  const modifierCounts = {};

  for (const [idx, item] of pack.prompts.entries()) {
    const label = `${fileName}#${idx} (${item && item.id ? item.id : 'missing-id'})`;
    if (!item || typeof item !== 'object') {
      errors.push(`${label}: prompt must be an object.`);
      continue;
    }
    if (typeof item.id !== 'string' || !item.id.trim()) {
      errors.push(`${label}: missing non-empty string id.`);
    } else if (seenIds.has(item.id)) {
      errors.push(`${label}: duplicate prompt id "${item.id}".`);
    } else {
      seenIds.add(item.id);
    }

    if (typeof item.optionA !== 'string' || item.optionA.trim().length < 5) {
      errors.push(`${label}: optionA must be at least 5 characters.`);
    }
    if (typeof item.optionB !== 'string' || item.optionB.trim().length < 5) {
      errors.push(`${label}: optionB must be at least 5 characters.`);
    }

    const pairKey = `${String(item.optionA || '').trim().toLowerCase()}||${String(item.optionB || '').trim().toLowerCase()}`;
    if (seenPairs.has(pairKey)) {
      errors.push(`${label}: duplicate optionA/optionB pair.`);
    } else {
      seenPairs.add(pairKey);
    }

    validateTiersAndModifiers(item, label, errors, tierCounts, modifierCounts);
  }

  for (const tier of VALID_TIERS) {
    if (!tierCounts[tier] || tierCounts[tier] < 4) {
      errors.push(`${fileName}: tier "${tier}" has only ${tierCounts[tier] || 0} prompts (need >= 4).`);
    }
  }
  for (const mod of VALID_MODIFIERS) {
    if (!modifierCounts[mod] || modifierCounts[mod] < 4) {
      errors.push(`${fileName}: modifier "${mod}" has only ${modifierCounts[mod] || 0} prompts (need >= 4).`);
    }
  }

  return errors;
}

function validateTriviaPack(pack, fileName) {
  const errors = [];
  if (!Array.isArray(pack.questions) || pack.questions.length === 0) {
    errors.push(`${fileName}: questions must be a non-empty array.`);
    return errors;
  }

  const seenIds = new Set();
  const seenQuestions = new Set();

  for (const [idx, item] of pack.questions.entries()) {
    const label = `${fileName}#${idx} (${item && item.id ? item.id : 'missing-id'})`;
    if (!item || typeof item !== 'object') {
      errors.push(`${label}: question must be an object.`);
      continue;
    }
    if (typeof item.id !== 'string' || !item.id.trim()) {
      errors.push(`${label}: missing non-empty string id.`);
    } else if (seenIds.has(item.id)) {
      errors.push(`${label}: duplicate id "${item.id}".`);
    } else {
      seenIds.add(item.id);
    }

    if (!TRIVIA_CATEGORIES.has(item.category)) {
      errors.push(`${label}: invalid category "${item.category}".`);
    }
    if (typeof item.question !== 'string' || item.question.trim().length < 8) {
      errors.push(`${label}: question must be at least 8 characters.`);
    } else {
      const qKey = item.question.trim().toLowerCase();
      if (seenQuestions.has(qKey)) errors.push(`${label}: duplicate question text.`);
      seenQuestions.add(qKey);
    }

    if (!Array.isArray(item.options) || item.options.length !== 4) {
      errors.push(`${label}: options must be an array of 4 strings.`);
    } else {
      const optSet = new Set();
      for (const opt of item.options) {
        if (typeof opt !== 'string' || !opt.trim()) {
          errors.push(`${label}: each option must be a non-empty string.`);
        } else {
          optSet.add(opt.trim().toLowerCase());
        }
      }
      if (optSet.size !== 4) errors.push(`${label}: options must be 4 distinct values.`);
    }

    if (!Number.isInteger(item.correctIndex) || item.correctIndex < 0 || item.correctIndex > 3) {
      errors.push(`${label}: correctIndex must be an integer 0..3.`);
    }
    if (!Array.isArray(item.acceptableAnswers) || item.acceptableAnswers.length === 0) {
      errors.push(`${label}: acceptableAnswers must be a non-empty array.`);
    }
    if (typeof item.hint1 !== 'string' || item.hint1.trim().length < 4) {
      errors.push(`${label}: hint1 must be at least 4 characters.`);
    }
    if (typeof item.hint2 !== 'string' || item.hint2.trim().length < 4) {
      errors.push(`${label}: hint2 must be at least 4 characters.`);
    }

    validateTiersAndModifiers(item, label, errors);
  }

  return errors;
}

function validateJeopardyPack(pack, fileName) {
  const errors = [];
  if (!Array.isArray(pack.boards) || pack.boards.length === 0) {
    errors.push(`${fileName}: boards must be a non-empty array.`);
    return errors;
  }

  const seenBoardIds = new Set();
  const seenClueIds = new Set();

  for (const [bIdx, board] of pack.boards.entries()) {
    const bLabel = `${fileName}#board${bIdx} (${board && board.id ? board.id : 'missing-id'})`;
    if (!board || typeof board !== 'object') {
      errors.push(`${bLabel}: board must be an object.`);
      continue;
    }
    if (typeof board.id !== 'string' || !board.id.trim()) {
      errors.push(`${bLabel}: missing board id.`);
    } else if (seenBoardIds.has(board.id)) {
      errors.push(`${bLabel}: duplicate board id "${board.id}".`);
    } else {
      seenBoardIds.add(board.id);
    }

    if (typeof board.title !== 'string' || board.title.trim().length < 3) {
      errors.push(`${bLabel}: board title must be at least 3 characters.`);
    }

    validateTiersAndModifiers(board, bLabel, errors);

    if (!Array.isArray(board.categories) || (board.categories.length !== 4 && board.categories.length !== 5)) {
      errors.push(`${bLabel}: categories must have 4 or 5 columns.`);
      continue;
    }

    for (const [cIdx, cat] of board.categories.entries()) {
      const cLabel = `${bLabel}.cat${cIdx}`;
      if (!cat || typeof cat.name !== 'string' || !cat.name.trim()) {
        errors.push(`${cLabel}: category name required.`);
        continue;
      }
      if (!Array.isArray(cat.clues) || cat.clues.length < 4 || cat.clues.length > 5) {
        errors.push(`${cLabel}: clues must have 4 or 5 rows.`);
        continue;
      }

      let prevValue = 0;
      for (const [rIdx, clue] of cat.clues.entries()) {
        const rLabel = `${cLabel}.clue${rIdx} (${clue && clue.id ? clue.id : 'missing-id'})`;
        if (!clue || typeof clue !== 'object') {
          errors.push(`${rLabel}: clue must be an object.`);
          continue;
        }
        if (typeof clue.id !== 'string' || !clue.id.trim()) {
          errors.push(`${rLabel}: missing clue id.`);
        } else if (seenClueIds.has(clue.id)) {
          errors.push(`${rLabel}: duplicate clue id "${clue.id}".`);
        } else {
          seenClueIds.add(clue.id);
        }

        if (!Number.isInteger(clue.value) || clue.value <= prevValue) {
          errors.push(`${rLabel}: clue value must strictly increase (${clue.value} after ${prevValue}).`);
        }
        prevValue = Number(clue.value) || prevValue;

        if (typeof clue.clue !== 'string' || clue.clue.trim().length < 8) {
          errors.push(`${rLabel}: clue text must be at least 8 characters.`);
        }
        if (typeof clue.answer !== 'string' || clue.answer.trim().length < 1) {
          errors.push(`${rLabel}: answer required.`);
        }
        if (!Array.isArray(clue.acceptableAnswers) || clue.acceptableAnswers.length === 0) {
          errors.push(`${rLabel}: acceptableAnswers must be a non-empty array.`);
        }
        if (typeof clue.hint1 !== 'string' || clue.hint1.trim().length < 4) {
          errors.push(`${rLabel}: hint1 required.`);
        }
        if (typeof clue.hint2 !== 'string' || clue.hint2.trim().length < 4) {
          errors.push(`${rLabel}: hint2 required.`);
        }
      }
    }
  }

  return errors;
}

function validateFillInBlankPack(pack, fileName) {
  const errors = [];
  if (!Array.isArray(pack.prompts) || pack.prompts.length === 0) {
    errors.push(`${fileName}: prompts must be a non-empty array.`);
  }
  if (!Array.isArray(pack.responses) || pack.responses.length === 0) {
    errors.push(`${fileName}: responses must be a non-empty array.`);
  }
  if (errors.length > 0) return errors;

  const seenIds = new Set();
  for (const [idx, item] of pack.prompts.entries()) {
    const label = `${fileName}#prompt${idx} (${item && item.id ? item.id : 'missing-id'})`;
    if (!item || typeof item !== 'object') {
      errors.push(`${label}: prompt must be an object.`);
      continue;
    }
    if (typeof item.id !== 'string' || !item.id.trim()) {
      errors.push(`${label}: missing prompt id.`);
    } else if (seenIds.has(item.id)) {
      errors.push(`${label}: duplicate id "${item.id}".`);
    } else {
      seenIds.add(item.id);
    }
    if (typeof item.text !== 'string' || !item.text.includes('___')) {
      errors.push(`${label}: prompt text must include "___" blank placeholder.`);
    }
    if (!Number.isInteger(item.pickCount) || item.pickCount < 1 || item.pickCount > 2) {
      errors.push(`${label}: pickCount must be 1 or 2.`);
    }
    validateTiersAndModifiers(item, label, errors);
  }

  for (const [idx, item] of pack.responses.entries()) {
    const label = `${fileName}#resp${idx} (${item && item.id ? item.id : 'missing-id'})`;
    if (!item || typeof item !== 'object') {
      errors.push(`${label}: response must be an object.`);
      continue;
    }
    if (typeof item.id !== 'string' || !item.id.trim()) {
      errors.push(`${label}: missing response id.`);
    } else if (seenIds.has(item.id)) {
      errors.push(`${label}: duplicate id "${item.id}".`);
    } else {
      seenIds.add(item.id);
    }
    if (typeof item.text !== 'string' || item.text.trim().length < 2) {
      errors.push(`${label}: response text required.`);
    }
    validateTiersAndModifiers(item, label, errors);
  }

  return errors;
}

function validateTabooPack(pack, fileName) {
  const errors = [];
  if (!Array.isArray(pack.cards) || pack.cards.length === 0) {
    errors.push(`${fileName}: cards must be a non-empty array.`);
    return errors;
  }

  const seenIds = new Set();
  const seenTargets = new Set();

  for (const [idx, card] of pack.cards.entries()) {
    const label = `${fileName}#card${idx} (${card && card.id ? card.id : 'missing-id'})`;
    if (!card || typeof card !== 'object') {
      errors.push(`${label}: card must be an object.`);
      continue;
    }
    if (typeof card.id !== 'string' || !card.id.trim()) {
      errors.push(`${label}: missing card id.`);
    } else if (seenIds.has(card.id)) {
      errors.push(`${label}: duplicate id "${card.id}".`);
    } else {
      seenIds.add(card.id);
    }

    const targetNorm = typeof card.targetWord === 'string' ? card.targetWord.trim().toLowerCase() : '';
    if (!targetNorm) {
      errors.push(`${label}: targetWord required.`);
    } else if (seenTargets.has(targetNorm)) {
      errors.push(`${label}: duplicate targetWord "${card.targetWord}".`);
    } else {
      seenTargets.add(targetNorm);
    }

    if (!Array.isArray(card.forbiddenWords) || card.forbiddenWords.length !== 5) {
      errors.push(`${label}: forbiddenWords must have exactly 5 words.`);
    } else {
      const forbSet = new Set();
      for (const word of card.forbiddenWords) {
        const norm = typeof word === 'string' ? word.trim().toLowerCase() : '';
        if (!norm) errors.push(`${label}: forbidden word must be non-empty.`);
        else if (norm === targetNorm) errors.push(`${label}: forbidden word cannot duplicate targetWord.`);
        else forbSet.add(norm);
      }
      if (forbSet.size !== 5) errors.push(`${label}: forbiddenWords must be 5 unique words.`);
    }

    validateTiersAndModifiers(card, label, errors);
  }

  return errors;
}

function validateWerewolfPack(pack, fileName) {
  const errors = [];
  if (!Array.isArray(pack.roles) || pack.roles.length < 3) {
    errors.push(`${fileName}: roles must contain at least 3 roles.`);
    return errors;
  }
  if (!Array.isArray(pack.presets) || pack.presets.length === 0) {
    errors.push(`${fileName}: presets must be a non-empty array.`);
    return errors;
  }

  const roleIds = new Set();
  for (const [idx, role] of pack.roles.entries()) {
    const label = `${fileName}#role${idx} (${role && role.id ? role.id : 'missing-id'})`;
    if (!role || typeof role !== 'object') {
      errors.push(`${label}: role must be an object.`);
      continue;
    }
    if (typeof role.id !== 'string' || !role.id.trim()) {
      errors.push(`${label}: missing role id.`);
    } else if (roleIds.has(role.id)) {
      errors.push(`${label}: duplicate role id "${role.id}".`);
    } else {
      roleIds.add(role.id);
    }
    if (typeof role.name !== 'string' || !role.name.trim()) {
      errors.push(`${label}: role name required.`);
    }
    if (!WEREWOLF_TEAMS.has(role.team)) {
      errors.push(`${label}: team must be village, werewolf, or tanner.`);
    }
    if (!Number.isInteger(role.wakeOrder) || role.wakeOrder < 0) {
      errors.push(`${label}: wakeOrder must be a non-negative integer.`);
    }
    if (typeof role.narrationScript !== 'string' || role.narrationScript.trim().length < 5) {
      errors.push(`${label}: narrationScript must be at least 5 characters.`);
    }
    validateTiersAndModifiers(role, label, errors);
  }

  for (const [idx, preset] of pack.presets.entries()) {
    const label = `${fileName}#preset${idx}`;
    if (!preset || !Number.isInteger(preset.playerCount) || preset.playerCount < 3) {
      errors.push(`${label}: playerCount must be an integer >= 3.`);
      continue;
    }
    if (!Array.isArray(preset.roleIds) || preset.roleIds.length !== preset.playerCount + 3) {
      errors.push(`${label}: roleIds must have length playerCount + 3 (${preset.playerCount + 3}).`);
      continue;
    }
    for (const rid of preset.roleIds) {
      if (!roleIds.has(rid)) {
        errors.push(`${label}: unknown roleId "${rid}".`);
      }
    }
  }

  return errors;
}

// Deterministic solver for 221B mystery cases: proves unique (suspect, location, motive) solution
function solveMysteryCase(caseObj) {
  const suspects = Array.isArray(caseObj.suspects) ? caseObj.suspects : [];
  const locations = Array.isArray(caseObj.locations) ? caseObj.locations : [];
  const motives = Array.isArray(caseObj.motives) ? caseObj.motives : [];
  const clues = Array.isArray(caseObj.clues) ? caseObj.clues : [];

  const eliminatedSuspects = new Set();
  const eliminatedLocations = new Set();
  const eliminatedMotives = new Set();
  const eliminatedTuples = [];

  for (const clue of clues) {
    const elim = clue && clue.eliminates;
    if (!elim || typeof elim !== 'object') continue;
    const keys = ['suspect', 'location', 'motive'].filter((k) => typeof elim[k] === 'string' && elim[k].trim());
    if (keys.length === 1) {
      if (elim.suspect) eliminatedSuspects.add(elim.suspect);
      if (elim.location) eliminatedLocations.add(elim.location);
      if (elim.motive) eliminatedMotives.add(elim.motive);
    } else if (keys.length > 1) {
      eliminatedTuples.push(elim);
    }
  }

  const surviving = [];
  for (const suspect of suspects) {
    if (eliminatedSuspects.has(suspect)) continue;
    for (const location of locations) {
      if (eliminatedLocations.has(location)) continue;
      for (const motive of motives) {
        if (eliminatedMotives.has(motive)) continue;
        const blockedByTuple = eliminatedTuples.some((rule) => (
          (!rule.suspect || rule.suspect === suspect) &&
          (!rule.location || rule.location === location) &&
          (!rule.motive || rule.motive === motive)
        ));
        if (!blockedByTuple) {
          surviving.push({ suspect, location, motive });
        }
      }
    }
  }
  return surviving;
}

function validateMystery221bPack(pack, fileName) {
  const errors = [];
  if (!Array.isArray(pack.cases) || pack.cases.length === 0) {
    errors.push(`${fileName}: cases must be a non-empty array.`);
    return errors;
  }

  const seenIds = new Set();
  for (const [idx, c] of pack.cases.entries()) {
    const label = `${fileName}#case${idx} (${c && c.id ? c.id : 'missing-id'})`;
    if (!c || typeof c !== 'object') {
      errors.push(`${label}: case must be an object.`);
      continue;
    }
    if (typeof c.id !== 'string' || !c.id.trim()) {
      errors.push(`${label}: missing case id.`);
    } else if (seenIds.has(c.id)) {
      errors.push(`${label}: duplicate case id "${c.id}".`);
    } else {
      seenIds.add(c.id);
    }

    if (typeof c.title !== 'string' || c.title.trim().length < 3) {
      errors.push(`${label}: case title required.`);
    }
    if (!Array.isArray(c.suspects) || c.suspects.length < 3) {
      errors.push(`${label}: at least 3 suspects required.`);
    }
    if (!Array.isArray(c.locations) || c.locations.length < 3) {
      errors.push(`${label}: at least 3 locations required.`);
    }
    if (!Array.isArray(c.motives) || c.motives.length < 3) {
      errors.push(`${label}: at least 3 motives required.`);
    }
    if (!c.solution || !c.solution.suspect || !c.solution.location || !c.solution.motive) {
      errors.push(`${label}: solution { suspect, location, motive } required.`);
    }
    validateTiersAndModifiers(c, label, errors);

    if (Array.isArray(c.suspects) && Array.isArray(c.locations) && Array.isArray(c.motives) && c.solution) {
      const solutions = solveMysteryCase(c);
      if (solutions.length !== 1) {
        errors.push(`${label}: mystery must have exactly 1 unique solution (solver found ${solutions.length}).`);
      } else {
        const only = solutions[0];
        if (only.suspect !== c.solution.suspect || only.location !== c.solution.location || only.motive !== c.solution.motive) {
          errors.push(`${label}: solver solution (${only.suspect}/${only.location}/${only.motive}) does not match declared solution.`);
        }
      }
    }
  }

  return errors;
}

const VALIDATORS = {
  would_you_rather: { fn: validateWouldYouRatherPack, count: (p) => (Array.isArray(p.prompts) ? p.prompts.length : 0) },
  trivia: { fn: validateTriviaPack, count: (p) => (Array.isArray(p.questions) ? p.questions.length : 0) },
  jeopardy: { fn: validateJeopardyPack, count: (p) => (Array.isArray(p.boards) ? p.boards.length : 0) },
  fill_in_blank: { fn: validateFillInBlankPack, count: (p) => ((Array.isArray(p.prompts) ? p.prompts.length : 0) + (Array.isArray(p.responses) ? p.responses.length : 0)) },
  taboo: { fn: validateTabooPack, count: (p) => (Array.isArray(p.cards) ? p.cards.length : 0) },
  werewolf: { fn: validateWerewolfPack, count: (p) => (Array.isArray(p.roles) ? p.roles.length : 0) },
  mystery_221b: { fn: validateMystery221bPack, count: (p) => (Array.isArray(p.cases) ? p.cases.length : 0) },
};

function getValidatorSpec(gameId) {
  return typeof gameId === 'string' && Object.prototype.hasOwnProperty.call(VALIDATORS, gameId)
    ? VALIDATORS[gameId]
    : null;
}

function validatePackObject(pack, fileName = 'memoryPack.json') {
  const spec = pack && typeof pack === 'object' ? getValidatorSpec(pack.gameId) : null;
  if (!spec) {
    return [`${fileName}: unsupported gameId "${pack && typeof pack === 'object' ? pack.gameId : 'missing'}".`];
  }
  return spec.fn(pack, fileName);
}

function runVerification(dataDir = DATA_DIR) {
  const files = fs.readdirSync(dataDir).filter((f) => f.endsWith('Pack.json')).sort();
  if (files.length === 0) {
    throw new Error(`No *Pack.json files found in ${dataDir}`);
  }

  const allErrors = [];
  const summary = [];

  for (const fileName of files) {
    const fullPath = path.join(dataDir, fileName);
    let pack;
    try {
      const raw = fs.readFileSync(fullPath, 'utf8');
      pack = JSON.parse(raw);
    } catch (err) {
      const msg = `${fileName}: Invalid JSON (${err && err.message ? err.message : 'parse error'}).`;
      summary.push({ fileName, gameId: 'invalid', count: 0, errors: 1 });
      allErrors.push(msg);
      continue;
    }

    const spec = pack && typeof pack === 'object' ? getValidatorSpec(pack.gameId) : null;
    const errors = spec
      ? spec.fn(pack, fileName)
      : [`${fileName}: unsupported gameId "${pack && typeof pack === 'object' ? pack.gameId : 'missing'}".`];
    summary.push({
      fileName,
      gameId: (pack && typeof pack === 'object' && pack.gameId) || 'unknown',
      count: spec ? spec.count(pack) : 0,
      errors: errors.length,
    });
    allErrors.push(...errors);
  }

  return { ok: allErrors.length === 0, filesChecked: files.length, summary, errors: allErrors };
}

if (require.main === module) {
  const result = runVerification();
  for (const row of result.summary) {
    console.log(`[verify_packs] ${row.fileName} (${row.gameId}): ${row.count} items, ${row.errors} errors`);
  }
  if (!result.ok) {
    for (const err of result.errors) {
      console.error(`  FAIL: ${err}`);
    }
    process.exit(1);
  }
  console.log(`[verify_packs] PASS — ${result.filesChecked} pack(s) verified with 0 errors.`);
}

module.exports = {
  TRIVIA_CATEGORIES,
  VALIDATORS,
  validatePackObject,
  validateWouldYouRatherPack,
  validateTriviaPack,
  validateJeopardyPack,
  validateFillInBlankPack,
  validateTabooPack,
  validateWerewolfPack,
  validateMystery221bPack,
  solveMysteryCase,
  runVerification,
};
