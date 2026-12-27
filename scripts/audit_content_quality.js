#!/usr/bin/env node
'use strict';

/* ============================================================
   Double J's Arcade — Deterministic Content-Spoiler & Quality Auditor
   Does:    Scans all 6 offline JSON content packs for gameplay-breaking
            content bugs that click-runners miss: Close Call option value
            spoilers, answer words leaked inside questions/clues/hints,
            duplicate or out-of-bounds options, Grab Bag overlaps, Taboo
            target/forbidden root collisions, Out of Context blank count
            mismatches, and extreme option-length giveaways.
   Expects: Node.js >=24.0.0 and data/*.json content packs.
   Writes:  JSON report to scratch/content_audit_report.json and prints
            concise summary to stdout.
   ============================================================ */

const fs = require('node:fs');
const path = require('node:path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const OUT_PATH = path.join(__dirname, '..', 'scratch', 'content_audit_report.json');

function norm(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function leaksAnyAcceptable(hintText, answer, acceptableAnswers = []) {
  const all = [answer].concat(Array.isArray(acceptableAnswers) ? acceptableAnswers : []).filter(Boolean);
  for (const cand of all) {
    if (containsWholeAnswer(hintText, cand)) return cand;
  }
  return null;
}

function hasPlusSpellout(hintText, answer) {
  const m = String(hintText || '').match(/([A-Za-z]{2,})\s*\+\s*([A-Za-z]{2,})/);
  if (!m) return false;
  return norm(m[1] + m[2]) === norm(answer) || norm(answer).includes(norm(m[1] + m[2]));
}

function containsWholeAnswer(text, answer) {
  const nText = norm(text);
  const nAns = norm(answer).replace(/^(the|a|an)\s+/, '');
  if (!nText || !nAns || nAns.length < 4) return false;
  // Ignore common short words or pure numbers that might legitimately appear in phrasing
  if (/^\d+$/.test(nAns) && nAns.length < 4) return false;
  const re = new RegExp(`\\b${escapeRegExp(nAns)}\\b`, 'i');
  return re.test(nText);
}

const findings = [];
function addFinding(pack, severity, kind, loc, message, sample = null) {
  findings.push({ pack, severity, kind, loc, message, sample });
}

// ─── 1. data/triviaBank.json (Wedge Wars) ───
function auditTriviaBank() {
  const bank = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'triviaBank.json'), 'utf8'));

  // 1a. closeCall
  for (const [diff, list] of Object.entries(bank.closeCall || {})) {
    (list || []).forEach((q, i) => {
      const loc = `closeCall.${diff}[${i}]`;
      const arr = Array.isArray(q.rankedAnswers) ? q.rankedAnswers : [];
      if (arr.length !== 5) {
        addFinding('triviaBank.json', 'P0', 'bad_option_count', loc, `Expected 5 rankedAnswers, got ${arr.length}`, q.question);
      }
      const leaked = arr.filter((a) => /\([^)]*(\d|first|second|third|most|least|largest|smallest|longest|shortest|oldest|youngest|highest|lowest|fastest|slowest|rank|#)/i.test(String(a)));
      // Distinguish movie remake year disambiguator (only 1 item has a 4-digit year while others don't, e.g. "The Lion King (2019)" on a box office question)
      const isOnlySingleDisambiguator = leaked.length === 1 && /\(\d{4}\)/.test(leaked[0]) && !/earliest|oldest|released|year|when|first|came|published|hosted/i.test(q.question);
      if (leaked.length > 0 && !isOnlySingleDisambiguator) {
        addFinding('triviaBank.json', 'P0', 'closecall_option_spoiler', loc, `${leaked.length}/5 options embed the answer metric/rank in parentheses`, { question: q.question, rankedAnswers: arr });
      }
      const unique = new Set(arr.map(norm));
      if (unique.size !== arr.length) {
        addFinding('triviaBank.json', 'P0', 'duplicate_options', loc, 'Duplicate options in rankedAnswers', arr);
      }
    });
  }

  // 1b. mc, blitz, switchagories
  for (const rt of ['mc', 'blitz', 'switchagories']) {
    for (const [diff, list] of Object.entries(bank[rt] || {})) {
      (list || []).forEach((q, i) => {
        const loc = `${rt}.${diff}[${i}]`;
        const opts = Array.isArray(q.options) ? q.options : [];
        if (opts.length !== 4 || !Number.isInteger(q.correctIndex) || q.correctIndex < 0 || q.correctIndex >= opts.length) {
          addFinding('triviaBank.json', 'P0', 'invalid_mc_schema', loc, `Invalid options (${opts.length}) or correctIndex (${q.correctIndex})`, q.question);
          return;
        }
        const unique = new Set(opts.map(norm));
        if (unique.size !== opts.length) {
          addFinding('triviaBank.json', 'P0', 'duplicate_options', loc, 'Duplicate MC options', { question: q.question, options: opts });
        }
        const correctOpt = opts[q.correctIndex];
        if (containsWholeAnswer(q.question, correctOpt)) {
          addFinding('triviaBank.json', 'P1', 'answer_in_question', loc, `Correct option "${correctOpt}" appears verbatim in question text`, q.question);
        }
        // Extreme length giveaway check (correct answer > 2.3x average decoy length and > 25 chars)
        const decoys = opts.filter((_, idx) => idx !== q.correctIndex);
        const avgDecoyLen = decoys.reduce((s, d) => s + String(d).length, 0) / Math.max(1, decoys.length);
        if (String(correctOpt).length >= 26 && String(correctOpt).length > avgDecoyLen * 2.3) {
          addFinding('triviaBank.json', 'P2', 'length_giveaway', loc, `Correct option (${String(correctOpt).length} chars) is >2.3x average decoy length (${avgDecoyLen.toFixed(1)})`, { question: q.question, options: opts, correctIndex: q.correctIndex });
        }
      });
    }
  }

  // 1c. freeText & finalWager
  for (const rt of ['freeText', 'finalWager']) {
    for (const [diff, list] of Object.entries(bank[rt] || {})) {
      (list || []).forEach((q, i) => {
        const loc = `${rt}.${diff}[${i}]`;
        if (!q.answer || !String(q.answer).trim()) {
          addFinding('triviaBank.json', 'P0', 'missing_answer', loc, 'Missing canonical answer', q.question);
          return;
        }
        if (containsWholeAnswer(q.question, q.answer)) {
          addFinding('triviaBank.json', 'P1', 'answer_in_question', loc, `Answer "${q.answer}" appears verbatim in question text`, q.question);
        }
        if (q.hint) {
          const leaked = leaksAnyAcceptable(q.hint, q.answer, q.acceptableAnswers);
          if (leaked) {
            addFinding('triviaBank.json', 'P0', 'answer_in_hint', loc, `Hint leaks accepted answer "${leaked}"`, { question: q.question, hint: q.hint });
          } else if (hasPlusSpellout(q.hint, q.answer)) {
            addFinding('triviaBank.json', 'P0', 'hint_spellout_spoiler', loc, `Hint spells out answer with "+": "${q.hint}"`, { question: q.question, answer: q.answer });
          }
        }
        if (String(q.answer).length > 35) {
          addFinding('triviaBank.json', 'P2', 'long_freetext_answer', loc, `Free-text answer is ${String(q.answer).length} chars (hard to type on phone)`, { question: q.question, answer: q.answer });
        }
      });
    }
  }

  // 1d. grabBag
  for (const [diff, list] of Object.entries(bank.grabBag || {})) {
    (list || []).forEach((q, i) => {
      const loc = `grabBag.${diff}[${i}]`;
      const corr = Array.isArray(q.correctOptions) ? q.correctOptions : [];
      const dec = Array.isArray(q.decoyOptions) ? q.decoyOptions : [];
      const corrSet = new Set(corr.map(norm));
      const overlaps = dec.filter((d) => corrSet.has(norm(d)));
      if (overlaps.length > 0) {
        addFinding('triviaBank.json', 'P0', 'grabbag_overlap', loc, `Options appear in both correctOptions and decoyOptions: ${overlaps.join(', ')}`, q.question);
      }
      if (new Set(corr.map(norm)).size !== corr.length || new Set(dec.map(norm)).size !== dec.length) {
        addFinding('triviaBank.json', 'P0', 'grabbag_duplicate', loc, 'Duplicate entry inside correctOptions or decoyOptions', q.question);
      }
    });
  }
}

// ─── 2. data/jeopardyPack.json (Buzzer Blitz) ───
function auditJeopardyPack() {
  const pack = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'jeopardyPack.json'), 'utf8'));
  (pack.boards || []).forEach((board, bIdx) => {
    (board.categories || []).forEach((cat, cIdx) => {
      (cat.clues || []).forEach((clue, rIdx) => {
        const loc = `boards[${bIdx}](${board.id}).cat[${cIdx}].clue[${rIdx}](${clue.id})`;
        if (containsWholeAnswer(clue.clue, clue.answer)) {
          addFinding('jeopardyPack.json', 'P1', 'answer_in_clue', loc, `Answer "${clue.answer}" appears verbatim inside clue text`, clue.clue);
        }
        for (const hKey of ['hint1', 'hint2']) {
          if (!clue[hKey]) continue;
          const leaked = leaksAnyAcceptable(clue[hKey], clue.answer, clue.acceptableAnswers);
          if (leaked) {
            addFinding('jeopardyPack.json', 'P0', 'answer_in_hint', loc, `${hKey} leaks accepted answer "${leaked}"`, { clue: clue.clue, [hKey]: clue[hKey] });
          } else if (hasPlusSpellout(clue[hKey], clue.answer)) {
            addFinding('jeopardyPack.json', 'P0', 'hint_spellout_spoiler', loc, `${hKey} spells out answer with "+": "${clue[hKey]}"`, { clue: clue.clue, answer: clue.answer });
          }
        }
        if (String(clue.answer || '').length > 35) {
          addFinding('jeopardyPack.json', 'P2', 'long_answer', loc, `Buzzer Blitz answer is ${String(clue.answer).length} chars`, { clue: clue.clue, answer: clue.answer });
        }
      });
    });
  });
}

// ─── 3. data/triviaPack.json (Car Mode Trivia) ───
function auditTriviaPack() {
  const pack = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'triviaPack.json'), 'utf8'));
  const list = Array.isArray(pack.questions) ? pack.questions : (pack.items || []);
  list.forEach((item, idx) => {
    const loc = `questions[${idx}](${item.id})`;
    const opts = Array.isArray(item.options) ? item.options : [];
    const correctOpt = opts[item.correctIndex];
    if (opts.length !== 4 || correctOpt === undefined) {
      addFinding('triviaPack.json', 'P0', 'invalid_mc_schema', loc, `Invalid options (${opts.length}) or correctIndex (${item.correctIndex})`, item.question);
      return;
    }
    if (new Set(opts.map(norm)).size !== opts.length) {
      addFinding('triviaPack.json', 'P0', 'duplicate_options', loc, 'Duplicate options in Car Mode Trivia item', opts);
    }
    if (containsWholeAnswer(item.question, correctOpt)) {
      addFinding('triviaPack.json', 'P1', 'answer_in_question', loc, `Correct option "${correctOpt}" appears verbatim in question`, item.question);
    }
    for (const hKey of ['hint1', 'hint2', 'hint']) {
      if (!item[hKey]) continue;
      const leaked = leaksAnyAcceptable(item[hKey], correctOpt, item.acceptableAnswers);
      if (leaked) {
        addFinding('triviaPack.json', 'P0', 'answer_in_hint', loc, `${hKey} leaks accepted answer "${leaked}"`, { question: item.question, [hKey]: item[hKey] });
      } else if (hasPlusSpellout(item[hKey], correctOpt)) {
        addFinding('triviaPack.json', 'P0', 'hint_spellout_spoiler', loc, `${hKey} spells out answer with "+": "${item[hKey]}"`, { question: item.question, answer: correctOpt });
      }
      if (/___+|_/.test(String(item[hKey]))) {
        addFinding('triviaPack.json', 'P2', 'tts_underscore_blank', loc, `${hKey} contains visual underscore blank spoken aloud by Car Mode TTS`, item[hKey]);
      }
      if (/\b[A-Z]-[A-Z]-[A-Z]/.test(String(item[hKey]))) {
        addFinding('triviaPack.json', 'P2', 'tts_hyphen_spelling', loc, `${hKey} uses hyphenated ALL-CAPS spelling prefix spoken awkwardly by Car Mode TTS`, item[hKey]);
      }
    }
    // Check acceptableAnswers includes normalized correctOpt
    const acc = Array.isArray(item.acceptableAnswers) ? item.acceptableAnswers.map(norm) : [];
    if (acc.length > 0 && !acc.includes(norm(correctOpt))) {
      addFinding('triviaPack.json', 'P1', 'acceptable_mismatch', loc, `Correct option "${correctOpt}" missing from acceptableAnswers`, { correctOpt, acceptableAnswers: item.acceptableAnswers });
    }
  });
}

// ─── 4. data/tabooPack.json (Don't Say It!) ───
function auditTabooPack() {
  const pack = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'tabooPack.json'), 'utf8'));
  const list = Array.isArray(pack.cards) ? pack.cards : (pack.items || []);
  list.forEach((item, idx) => {
    const loc = `items[${idx}](${item.id})`;
    const target = norm(item.targetWord);
    const forbidden = Array.isArray(item.forbiddenWords) ? item.forbiddenWords : [];
    if (forbidden.length < 4 || forbidden.length > 6) {
      addFinding('tabooPack.json', 'P1', 'bad_forbidden_count', loc, `Expected 4-6 forbidden words, got ${forbidden.length}`, item);
    }
    const fNorm = forbidden.map(norm);
    if (new Set(fNorm).size !== fNorm.length) {
      addFinding('tabooPack.json', 'P1', 'duplicate_forbidden', loc, 'Duplicate forbidden words on same card', item);
    }
    const targetTokens = target.split(' ').filter((w) => w.length >= 3);
    for (const fw of fNorm) {
      if (
        fw === target ||
        (fw.length >= 3 && target.includes(fw)) ||
        targetTokens.some((tok) => fw === tok || fw.includes(tok))
      ) {
        addFinding('tabooPack.json', 'P1', 'target_in_forbidden', loc, `Forbidden word "${fw}" overlaps target word "${item.targetWord}"`, item);
      }
    }
  });
}

// ─── 5. data/fillInBlankPack.json (Out of Context) ───
function auditFillInBlankPack() {
  const pack = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'fillInBlankPack.json'), 'utf8'));
  (pack.prompts || []).forEach((p, idx) => {
    const loc = `prompts[${idx}](${p.id})`;
    const blanks = (String(p.text || '').match(/___+/g) || []).length;
    const pick = Number(p.pickCount || p.pick) || 1;
    if (blanks !== pick) {
      addFinding('fillInBlankPack.json', 'P0', 'blank_pick_mismatch', loc, `Prompt has ${blanks} blank(s) but pickCount=${pick}`, p.text);
    }
  });
  (pack.responses || []).forEach((r, idx) => {
    const loc = `responses[${idx}](${r.id})`;
    if (!r.text || String(r.text).trim().length < 2) {
      addFinding('fillInBlankPack.json', 'P0', 'empty_response', loc, 'Empty or 1-char response card', r);
    }
  });
}

// ─── 6. data/wouldYouRatherPack.json (Split Decision) ───
function auditWyrPack() {
  const pack = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'wouldYouRatherPack.json'), 'utf8'));
  const list = Array.isArray(pack.prompts) ? pack.prompts : (pack.items || []);
  list.forEach((item, idx) => {
    const loc = `items[${idx}](${item.id})`;
    if (norm(item.optionA) === norm(item.optionB)) {
      addFinding('wouldYouRatherPack.json', 'P0', 'identical_options', loc, 'Option A and Option B are identical', item);
    }
    if (!item.debateTip || String(item.debateTip).trim().length < 8) {
      addFinding('wouldYouRatherPack.json', 'P2', 'missing_debate_tip', loc, 'Missing or tiny debateTip', item.id);
    }
  });
}

auditTriviaBank();
auditJeopardyPack();
auditTriviaPack();
auditTabooPack();
auditFillInBlankPack();
auditWyrPack();

fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
const byPackAndKind = {};
for (const f of findings) {
  const key = `${f.pack} :: ${f.severity} :: ${f.kind}`;
  byPackAndKind[key] = (byPackAndKind[key] || 0) + 1;
}

fs.writeFileSync(OUT_PATH, JSON.stringify({
  generatedAt: new Date().toISOString(),
  totalFindings: findings.length,
  summary: byPackAndKind,
  findings,
}, null, 2), 'utf8');

console.log(`=== Content-Spoiler & Quality Audit ===`);
console.log(`Total findings: ${findings.length} (full report: ${OUT_PATH})`);
for (const [k, count] of Object.entries(byPackAndKind)) {
  console.log(`  - ${k}: ${count}`);
}
for (const f of findings.filter((x) => x.severity === 'P0' && x.kind !== 'closecall_option_spoiler').slice(0, 25)) {
  console.log(`  [P0] ${f.pack} ${f.loc} (${f.kind}): ${f.message}`);
}
for (const f of findings.filter((x) => x.severity === 'P1').slice(0, 25)) {
  console.log(`  [P1] ${f.pack} ${f.loc} (${f.kind}): ${f.message}`);
}
