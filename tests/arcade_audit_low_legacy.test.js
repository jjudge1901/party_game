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

test('S16-L: legacy register:host socket listener is removed while ?role=host auto-registration still works', () => {
  const http = require('node:http');
  const EventEmitter = require('node:events');
  const indexPath = require.resolve('../server/index.js');
  const sioPath = require.resolve('socket.io');
  const dbPath = require.resolve('../server/db.js');

  const origCreateServer = http.createServer;
  const origSioCache = require.cache[sioPath];
  const origDbCache = require.cache[dbPath];
  const origIndexCache = require.cache[indexPath];
  const origPort = process.env.PORT;
  const beforeSigterm = process.listeners('SIGTERM');
  const beforeSigint = process.listeners('SIGINT');

  let onConnect = null;
  const fakeHttpServer = new EventEmitter();
  fakeHttpServer.listen = (_p, _h, cb) => { if (typeof cb === 'function') cb(); };
  fakeHttpServer.address = () => ({ port: 0 });
  fakeHttpServer.close = (cb) => { if (cb) cb(); };

  class FakeServer {
    on(ev, fn) { if (ev === 'connection') onConnect = fn; }
    emit() {}
    of() { return { sockets: new Map(), on() {}, to() { return { emit() {} }; }, emit() {} }; }
  }
  const fakeDb = { close() {}, getHostByUsername() { return null; }, getHostById() { return null; } };

  try {
    process.env.PORT = '0';
    http.createServer = () => fakeHttpServer;
    require.cache[sioPath] = { id: sioPath, filename: sioPath, loaded: true, exports: { Server: FakeServer } };
    require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { createArcadeDb: () => fakeDb } };
    delete require.cache[indexPath];
    require(indexPath);

    assert.equal(typeof onConnect, 'function');
    const sock = new EventEmitter();
    sock.id = 's16-host';
    sock.handshake = { address: '127.0.0.1', query: { role: 'host' } };
    sock.emitted = [];
    sock.emit = (ev, data) => { sock.emitted.push({ ev, data }); };
    onConnect(sock);

    assert.equal(sock.listenerCount('register:host'), 0, 'Legacy register:host socket listener must be removed');
    assert.ok(sock.emitted.some((e) => e.ev === 'lobby:update'), 'Auto-registration via ?role=host must still work');
  } finally {
    process.listeners('SIGTERM').filter((fn) => !beforeSigterm.includes(fn)).forEach((fn) => process.removeListener('SIGTERM', fn));
    process.listeners('SIGINT').filter((fn) => !beforeSigint.includes(fn)).forEach((fn) => process.removeListener('SIGINT', fn));
    if (origPort === undefined) delete process.env.PORT; else process.env.PORT = origPort;
    http.createServer = origCreateServer;
    require.cache[sioPath] = origSioCache;
    require.cache[dbPath] = origDbCache;
    if (origIndexCache) require.cache[indexPath] = origIndexCache;
    else delete require.cache[indexPath];
  }
});

test('G18-L: deprecated @google/generative-ai SDK is removed and geminiClient calls Gemini REST API via native fetch + x-goog-api-key', async () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  assert.equal(
    Boolean(pkg.dependencies && pkg.dependencies['@google/generative-ai']),
    false,
    'package.json must not depend on deprecated @google/generative-ai'
  );

  const clientSrc = fs.readFileSync(path.join(__dirname, '..', 'server', 'geminiClient.js'), 'utf8');
  assert.equal(
    clientSrc.includes('@google/generative-ai'),
    false,
    'server/geminiClient.js must not import deprecated @google/generative-ai'
  );

  const origFetch = globalThis.fetch;
  const origProvider = process.env.LLM_PROVIDER;
  const origGeminiKey = process.env.GEMINI_API_KEY;
  const origOpenAIKey = process.env.OPENAI_API_KEY;
  const clientPath = require.resolve('../server/geminiClient.js');
  const origCache = require.cache[clientPath];

  let capturedUrl = null;
  let capturedHeaders = null;
  let capturedBody = null;

  try {
    process.env.LLM_PROVIDER = 'gemini';
    process.env.GEMINI_API_KEY = 'g18_fake_gemini_key';
    delete process.env.OPENAI_API_KEY;

    globalThis.fetch = async (url, opts) => {
      capturedUrl = url;
      capturedHeaders = opts && opts.headers ? opts.headers : {};
      capturedBody = opts && opts.body ? JSON.parse(opts.body) : null;
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify([
                        { question: 'Capital of France?', options: ['Paris', 'Rome', 'Berlin', 'Madrid'], correctIndex: 0, category: 'Geography' },
                      ]),
                    },
                  ],
                },
              },
            ],
          };
        },
      };
    };

    delete require.cache[clientPath];
    const geminiClient = require(clientPath);
    const qs = await geminiClient.generateQuestions('Geography', 'standard', 'family', 1);

    assert.equal(Array.isArray(qs) && qs.length, 1);
    assert.ok(String(capturedUrl).includes('generativelanguage.googleapis.com'), `Expected Gemini REST URL (got: ${capturedUrl})`);
    assert.equal(String(capturedUrl).includes('key='), false, 'Gemini URL must not expose API key in query string');
    assert.equal(capturedHeaders['x-goog-api-key'], 'g18_fake_gemini_key');
    assert.ok(capturedBody && Array.isArray(capturedBody.safetySettings) && capturedBody.safetySettings.length === 4);
    assert.ok(capturedBody.safetySettings.every((s) => s.threshold === 'BLOCK_LOW_AND_ABOVE'));
  } finally {
    globalThis.fetch = origFetch;
    if (origProvider === undefined) delete process.env.LLM_PROVIDER; else process.env.LLM_PROVIDER = origProvider;
    if (origGeminiKey === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = origGeminiKey;
    if (origOpenAIKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = origOpenAIKey;
    if (origCache) require.cache[clientPath] = origCache;
    else delete require.cache[clientPath];
  }
});
