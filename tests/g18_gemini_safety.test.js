const test = require('node:test');
const assert = require('node:assert/strict');
const { HarmBlockThreshold } = require('@google/generative-ai');

test('G18: geminiClient safetySettings never uses BLOCK_NONE and tightens threshold for Family mode', async (t) => {
  const sdkPath = require.resolve('@google/generative-ai');
  const clientPath = require.resolve('../server/geminiClient');
  const origSdkExports = require.cache[sdkPath]?.exports;

  const capturedRequests = [];
  const FakeGoogleGenerativeAI = class {
    getGenerativeModel() {
      return {
        async generateContent(req) {
          capturedRequests.push(req);
          return {
            response: {
              text: () => JSON.stringify([
                { question: 'Q?', options: ['A', 'B', 'C', 'D'], correctIndex: 0, category: 'History' },
              ]),
            },
          };
        },
      };
    }
  };

  const prevKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  require.cache[sdkPath] = {
    id: sdkPath,
    filename: sdkPath,
    loaded: true,
    exports: {
      ...origSdkExports,
      GoogleGenerativeAI: FakeGoogleGenerativeAI,
    },
  };
  delete require.cache[clientPath];

  t.after(() => {
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
    if (origSdkExports) require.cache[sdkPath].exports = origSdkExports;
    delete require.cache[clientPath];
  });

  const geminiClient = require('../server/geminiClient');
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
