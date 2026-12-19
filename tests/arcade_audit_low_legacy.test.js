'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function extractFunction(src, fnName) {
  const start = src.indexOf(`function ${fnName}(`);
  assert.ok(start >= 0, `Could not locate function ${fnName}`);
  const openBrace = src.indexOf('{', start);
  let depth = 0;
  let end = -1;
  for (let i = openBrace; i < src.length; i += 1) {
    if (src[i] === '{') depth += 1;
    else if (src[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        end = i + 1;
        break;
      }
    }
  }
  assert.ok(end > openBrace, `Could not find closing brace for ${fnName}`);
  return src.slice(start, end);
}

test('X8-L: Wedge Wars host escapeHTML and player escapeHtml escape quotes, apostrophes, and angle brackets without DOM allocation', () => {
  const hostSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'host', 'host.js'), 'utf8');
  const playerSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'player', 'player.js'), 'utf8');

  const hostFnSrc = extractFunction(hostSrc, 'escapeHTML');
  const playerFnSrc = extractFunction(playerSrc, 'escapeHtml');

  let domCalls = 0;
  const fakeDocument = {
    createElement() {
      domCalls += 1;
      return {
        _t: '',
        set textContent(v) { this._t = String(v); },
        get innerHTML() {
          // Real browser div.innerHTML escapes &, <, > only — leaves " and ' unescaped
          return this._t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        },
      };
    },
  };

  const escapeHTML = vm.runInNewContext(`(${hostFnSrc})`, { document: fakeDocument, String });
  const escapeHtml = vm.runInNewContext(`(${playerFnSrc})`, { document: fakeDocument, String });

  const payload = `a"b'c<d>e&f`;
  const hostOut = escapeHTML(payload);
  const playerOut = escapeHtml(payload);

  assert.equal(hostOut, 'a&quot;b&#39;c&lt;d&gt;e&amp;f', `host.js escapeHTML must escape quotes and apostrophes (got: ${hostOut})`);
  assert.equal(playerOut, 'a&quot;b&#39;c&lt;d&gt;e&amp;f', `player.js escapeHtml must escape quotes and apostrophes (got: ${playerOut})`);
  assert.equal(escapeHTML(null), '');
  assert.equal(escapeHtml(undefined), '');
  assert.equal(domCalls, 0, `escapeHTML/escapeHtml must not allocate detached DOM elements (got ${domCalls} createElement calls)`);
});

test('P6-L: questionGenerator preloads triviaBank.json asynchronously without blocking fs.readFileSync on first fallback', async () => {
  const qgPath = require.resolve('../server/questionGenerator');
  const gemPath = require.resolve('../server/geminiClient');
  const origQgCache = require.cache[qgPath];
  const origReadFileSync = fs.readFileSync;
  const geminiClient = require(gemPath);
  const origGen = geminiClient.generateQuestions;

  let syncBankReads = 0;
  fs.readFileSync = function (filePath, ...rest) {
    if (String(filePath).endsWith('triviaBank.json')) {
      syncBankReads += 1;
    }
    return origReadFileSync.call(fs, filePath, ...rest);
  };

  try {
    delete require.cache[qgPath];
    const qg = require(qgPath);
    if (typeof qg.preloadTriviaBank === 'function') {
      await qg.preloadTriviaBank();
    } else {
      await new Promise((r) => setTimeout(r, 40));
    }

    geminiClient.generateQuestions = async () => { throw new Error('Simulated offline'); };
    const round = await qg.generateSingleRound(
      { roundType: 'standard', category: 'geo' },
      'standard',
      { allowOfflineFallback: true }
    );

    assert.equal(round.fallbackUsed, true);
    assert.ok(Array.isArray(round.questions) && round.questions.length > 0);
    assert.equal(syncBankReads, 0, `First runtime fallback must not block on fs.readFileSync(triviaBank.json) (got ${syncBankReads})`);
  } finally {
    fs.readFileSync = origReadFileSync;
    geminiClient.generateQuestions = origGen;
    if (origQgCache) require.cache[qgPath] = origQgCache;
    else delete require.cache[qgPath];
  }
});

test('P10-L: pickFromPool partitions in a single pass and clones via structuredClone instead of JSON.parse/stringify', () => {
  const qg = require('../server/questionGenerator');
  const qgSrc = fs.readFileSync(path.join(__dirname, '..', 'server', 'questionGenerator.js'), 'utf8');

  // Verify 0 JSON.stringify calls during pickOfflineRoundQuestions
  const origStringify = JSON.stringify;
  let stringifyCalls = 0;
  JSON.stringify = (...args) => {
    stringifyCalls += 1;
    return origStringify.apply(JSON, args);
  };
  let picked;
  try {
    picked = qg.pickOfflineRoundQuestions('standard', 'geo', 'standard', 5, new Set());
  } finally {
    JSON.stringify = origStringify;
  }

  assert.equal(picked.length, 5);
  assert.equal(stringifyCalls, 0, `pickFromPool must use structuredClone instead of JSON.parse(JSON.stringify) (got ${stringifyCalls} JSON.stringify calls)`);

  // Verify deep clone safety (mutating returned option does not mutate cached bank)
  const originalFirst = picked[0].options[0];
  picked[0].options[0] = '__MUTATED__';
  const bank = qg.loadTriviaBank();
  const stillClean = bank.mc.standard.every((q) => !q.options.includes('__MUTATED__'));
  assert.equal(stillClean, true, 'Returned questions must be deep-cloned independently from cached trivia bank');
  assert.notEqual(originalFirst, '__MUTATED__');

  // Verify single-pass bucket partition (not 4x pool.filter scans)
  const fnSrc = extractFunction(qgSrc, 'pickFromPool');
  const filterMatches = fnSrc.match(/pool\.filter\(/g) || [];
  assert.equal(filterMatches.length, 0, `pickFromPool must partition in a single pass instead of ${filterMatches.length} pool.filter scans`);
});
