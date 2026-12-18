#!/usr/bin/env node
'use strict';

/*
 * scripts/verify_packs.js
 * Does:    Validates all data/*Pack.json content libraries for schema integrity,
 *          duplicate IDs/text, tier/modifier coverage, and strict spicy_18 youth isolation.
 * Expects: Node.js >=24.0.0; JSON files matching data/*Pack.json.
 * Writes:  Nothing (read-only verification; exits 0 on pass, 1 on failure).
 */

const fs = require('node:fs');
const path = require('node:path');
const { KNOWLEDGE_TIERS, CONTENT_MODIFIERS, isYouthTier } = require('../public/shared/arcade-config');

const DATA_DIR = path.join(__dirname, '..', 'data');
const VALID_TIERS = new Set(Object.keys(KNOWLEDGE_TIERS));
const VALID_MODIFIERS = new Set(Object.keys(CONTENT_MODIFIERS));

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

    if (!Array.isArray(item.tiers) || item.tiers.length === 0) {
      errors.push(`${label}: tiers must be a non-empty array.`);
    } else {
      for (const tier of item.tiers) {
        if (!VALID_TIERS.has(tier)) {
          errors.push(`${label}: unknown tier "${tier}".`);
        } else {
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
        } else {
          modifierCounts[mod] = (modifierCounts[mod] || 0) + 1;
        }
      }
      if (item.modifiers.includes('spicy_18') && Array.isArray(item.tiers) && item.tiers.some((t) => isYouthTier(t))) {
        errors.push(`${label}: spicy_18 prompt must NEVER include a Youth tier (${item.tiers.join(', ')}).`);
      }
    }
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

function runVerification(dataDir = DATA_DIR) {
  const files = fs.readdirSync(dataDir).filter((f) => f.endsWith('Pack.json')).sort();
  if (files.length === 0) {
    throw new Error(`No *Pack.json files found in ${dataDir}`);
  }

  const allErrors = [];
  const summary = [];

  for (const fileName of files) {
    const fullPath = path.join(dataDir, fileName);
    const raw = fs.readFileSync(fullPath, 'utf8');
    const pack = JSON.parse(raw);

    let errors = [];
    if (pack.gameId === 'would_you_rather') {
      errors = validateWouldYouRatherPack(pack, fileName);
      summary.push({ fileName, gameId: pack.gameId, count: Array.isArray(pack.prompts) ? pack.prompts.length : 0, errors: errors.length });
    } else {
      errors.push(`${fileName}: unsupported gameId "${pack.gameId}".`);
      summary.push({ fileName, gameId: pack.gameId || 'unknown', count: 0, errors: errors.length });
    }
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

module.exports = { runVerification, validateWouldYouRatherPack };
