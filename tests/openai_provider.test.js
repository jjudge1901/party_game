'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const geminiClient = require('../server/geminiClient');

test('OpenAI provider: routes generateQuestions and judgeAnswer via OpenAI Structured Outputs when OPENAI_API_KEY is set', async (t) => {
  const prevOpenAIKey = process.env.OPENAI_API_KEY;
  const prevOpenAIModel = process.env.OPENAI_MODEL;
  const prevProvider = process.env.LLM_PROVIDER;
  const origFetch = global.fetch;

  const captured = [];
  global.fetch = async (url, opts) => {
    const body = JSON.parse(opts.body);
    captured.push({ url, auth: opts.headers.Authorization, body });

    const isArrayWrapped = Boolean(body.response_format.json_schema.schema.properties.items);
    const payload = isArrayWrapped
      ? { items: [{ question: 'Capital of Japan?', options: ['Tokyo', 'Seoul', 'Beijing', 'Bangkok'], correctIndex: 0, category: 'Geography' }] }
      : { correct: true, confidence: 0.98, explanation: 'Exact match' };

    return {
      ok: true,
      status: 200,
      async json() {
        return { choices: [{ message: { content: JSON.stringify(payload) } }] };
      },
    };
  };

  process.env.OPENAI_API_KEY = 'sk-test-openai';
  process.env.OPENAI_MODEL = 'gpt-4o-mini';
  delete process.env.LLM_PROVIDER;

  t.after(() => {
    global.fetch = origFetch;
    if (prevOpenAIKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = prevOpenAIKey;
    if (prevOpenAIModel === undefined) delete process.env.OPENAI_MODEL;
    else process.env.OPENAI_MODEL = prevOpenAIModel;
    if (prevProvider === undefined) delete process.env.LLM_PROVIDER;
    else process.env.LLM_PROVIDER = prevProvider;
  });

  assert.equal(geminiClient.getActiveProvider(), 'openai');
  assert.equal(geminiClient.hasApiKey(), true);

  const qs = await geminiClient.generateQuestions('Geography', 'standard', 'Standard', 1);
  assert.equal(Array.isArray(qs), true, 'Array root schema must be unwrapped cleanly');
  assert.equal(qs[0].question, 'Capital of Japan?');

  const verdict = await geminiClient.judgeAnswer('Capital of Japan?', 'Tokyo', 'tokyo');
  assert.equal(verdict.correct, true);
  assert.equal(captured.length, 2);
  assert.equal(captured[0].auth, 'Bearer sk-test-openai');
  assert.equal(captured[0].body.model, 'gpt-4o-mini');
  assert.equal(captured[0].body.response_format.json_schema.strict, true);
});
