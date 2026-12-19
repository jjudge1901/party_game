const test = require('node:test');
const assert = require('node:assert/strict');

test('C2: Gemini callWithRetry passes AbortSignal to fetch and aborts immediately without retrying', async () => {
  const origProvider = process.env.LLM_PROVIDER;
  const origGeminiKey = process.env.GEMINI_API_KEY;
  const origOpenAIKey = process.env.OPENAI_API_KEY;
  const origFetch = globalThis.fetch;
  const clientPath = require.resolve('../server/geminiClient.js');
  const origCache = require.cache[clientPath];

  let calls = 0;
  let capturedOptions = null;

  try {
    process.env.LLM_PROVIDER = 'gemini';
    process.env.GEMINI_API_KEY = 'fake-gemini-key';
    delete process.env.OPENAI_API_KEY;

    globalThis.fetch = function (_url, reqOpts) {
      calls++;
      capturedOptions = reqOpts || null;
      return new Promise((_resolve, reject) => {
        if (reqOpts && reqOpts.signal) {
          if (reqOpts.signal.aborted) {
            const err = new Error('The operation was aborted');
            err.name = 'AbortError';
            return reject(err);
          }
          reqOpts.signal.addEventListener('abort', () => {
            const err = new Error('The operation was aborted');
            err.name = 'AbortError';
            reject(err);
          }, { once: true });
        } else {
          reject(new Error('missing fetch signal'));
        }
      });
    };

    delete require.cache[clientPath];
    const freshClient = require(clientPath);

    const ac = new AbortController();
    const p = freshClient.generateQuestions('Science', 'standard', 'standard', 1, { signal: ac.signal });
    setTimeout(() => ac.abort(), 15);

    await assert.rejects(p, /abort/i, 'Aborted Gemini request must reject with abort error');
    assert.ok(capturedOptions && capturedOptions.signal, 'fetch must receive AbortSignal');
    assert.equal(calls, 1, 'Aborted Gemini request must NOT retry');
  } finally {
    globalThis.fetch = origFetch;
    if (origProvider === undefined) delete process.env.LLM_PROVIDER; else process.env.LLM_PROVIDER = origProvider;
    if (origGeminiKey === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = origGeminiKey;
    if (origOpenAIKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = origOpenAIKey;
    if (origCache) require.cache[clientPath] = origCache;
    else delete require.cache[clientPath];
  }
});
