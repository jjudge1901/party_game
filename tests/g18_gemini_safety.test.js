const test = require('node:test');
const assert = require('node:assert/strict');

test('G18: geminiClient safetySettings never uses BLOCK_NONE and tightens threshold for Family mode', async (t) => {
  const clientPath = require.resolve('../server/geminiClient');
  const origFetch = globalThis.fetch;
  const capturedRequests = [];

  const prevKey = process.env.GEMINI_API_KEY;
  const prevProvider = process.env.LLM_PROVIDER;
  process.env.GEMINI_API_KEY = 'test-key';
  process.env.LLM_PROVIDER = 'gemini';

  globalThis.fetch = async (_url, opts) => {
    capturedRequests.push(JSON.parse(opts.body));
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          candidates: [{
            content: {
              parts: [{
                text: JSON.stringify([
                  { question: 'Q?', options: ['A', 'B', 'C', 'D'], correctIndex: 0, category: 'History' },
                ]),
              }],
            },
          }],
        };
      },
    };
  };
  delete require.cache[clientPath];

  t.after(() => {
    globalThis.fetch = origFetch;
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
    if (prevProvider === undefined) delete process.env.LLM_PROVIDER;
    else process.env.LLM_PROVIDER = prevProvider;
    delete require.cache[clientPath];
  });

  const geminiClient = require('../server/geminiClient');
  const { HarmBlockThreshold } = geminiClient;
  assert.equal(typeof geminiClient.getSafetySettings, 'function', 'getSafetySettings should be exported');

  const familySettings = geminiClient.getSafetySettings('family');
  const standardSettings = geminiClient.getSafetySettings('Standard');

  assert.equal(familySettings.length, 4);
  assert.ok(familySettings.every(s => s.threshold === HarmBlockThreshold.BLOCK_LOW_AND_ABOVE));
  assert.ok(standardSettings.every(s => s.threshold === HarmBlockThreshold.BLOCK_MEDIUM_AND_ABOVE));
  assert.ok(standardSettings.every(s => s.threshold !== HarmBlockThreshold.BLOCK_NONE));

  await geminiClient.generateQuestions('History', 'standard', 'family', 1);
  assert.equal(capturedRequests.length, 1);
  assert.ok(
    capturedRequests[0].safetySettings.every(s => s.threshold === HarmBlockThreshold.BLOCK_LOW_AND_ABOVE),
    'Family mode generateQuestions must pass BLOCK_LOW_AND_ABOVE'
  );

  await geminiClient.generateQuestions('History', 'standard', 'Standard', 1);
  assert.equal(capturedRequests.length, 2);
  assert.ok(
    capturedRequests[1].safetySettings.every(s => s.threshold === HarmBlockThreshold.BLOCK_MEDIUM_AND_ABOVE),
    'Standard mode generateQuestions must pass BLOCK_MEDIUM_AND_ABOVE'
  );
});
