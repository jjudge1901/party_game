const test = require('node:test');
const assert = require('node:assert/strict');

const geminiClient = require('../server/geminiClient');
const questionGenerator = require('../server/questionGenerator');
const GameManager = require('../server/gameManager');

test('Freshness: pickFreshSubtopics rotates through distinct sub-topic angles without repeating', () => {
  const first = geminiClient.pickFreshSubtopics('Science & Nature', 3);
  const second = geminiClient.pickFreshSubtopics('Science & Nature', 3);
  const third = geminiClient.pickFreshSubtopics('Science & Nature', 3);
  const all9 = [...first, ...second, ...third];
  assert.equal(new Set(all9).size, 9, '3 consecutive picks (9 angles) must be all distinct');
});

test('Freshness: generateQuestions sends up to 120 hints, fresh sub-topics, anti-cliche rules, and sampling temperature to OpenAI', async () => {
  const origKey = process.env.OPENAI_API_KEY;
  const origProvider = process.env.LLM_PROVIDER;
  const origFetch = global.fetch;

  let capturedBody = null;
  process.env.OPENAI_API_KEY = 'sk-test-freshness';
  process.env.LLM_PROVIDER = 'openai';
  global.fetch = async (_url, opts) => {
    capturedBody = JSON.parse(opts.body);
    return {
      ok: true,
      json: async () => ({
        choices: [{
          message: {
            content: JSON.stringify({
              items: [{
                question: 'Which ocean trench is the deepest?',
                options: ['Mariana', 'Tonga', 'Java', 'Puerto Rico'],
                correctIndex: 0,
                category: 'Geography',
              }],
            }),
          },
        }],
      }),
    };
  };

  try {
    const hints = Array.from({ length: 85 }, (_, i) => `PastAnswer${i + 1}`);
    await geminiClient.generateQuestions('Geography', 'standard', 'family', 1, {
      usedQuestionHints: hints,
    });

    assert.ok(capturedBody, 'OpenAI request must be captured');
    assert.ok(capturedBody.temperature > 1, 'Question generation should use elevated temperature for variety');
    assert.ok(capturedBody.frequency_penalty > 0, 'Question generation should set frequency_penalty');
    const userPrompt = capturedBody.messages.find((m) => m.role === 'user').content;
    assert.ok(userPrompt.includes('PastAnswer1') && userPrompt.includes('PastAnswer85'),
      'Prompt must retain >30 hints (all 85 recent hints included up to 120)');
    assert.ok(userPrompt.includes('Fresh sub-topic focus'), 'Prompt must include rotated sub-topic angles');
    assert.ok(userPrompt.includes('Avoid overused textbook trivia'), 'Prompt must include anti-cliche guidance');
  } finally {
    global.fetch = origFetch;
    if (origKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = origKey;
    if (origProvider === undefined) delete process.env.LLM_PROVIDER; else process.env.LLM_PROVIDER = origProvider;
  }
});

test('Dedup: generateSingleRound filters live duplicate questions/answers and runs a 1-shot top-up replacement', async () => {
  const origGen = geminiClient.generateQuestions;
  const usedQuestions = new Set();
  const usedAnswerKeys = new Set();
  const usedQuestionHints = [];

  // Seed Game 1 history (already saw "What is the capital of Japan?" -> Tokyo, and "Red planet" -> Mars)
  questionGenerator.recordQuestionsIntoHistory(
    [
      { question: 'What is the capital of Japan?', options: ['Tokyo', 'Kyoto', 'Osaka', 'Seoul'], correctIndex: 0 },
      { question: 'Which planet is the Red Planet?', options: ['Venus', 'Mars', 'Saturn', 'Neptune'], correctIndex: 1 },
    ],
    'standard',
    usedQuestions,
    usedAnswerKeys,
    usedQuestionHints
  );

  let callCount = 0;
  geminiClient.generateQuestions = async (_cat, _type, _diff, count) => {
    callCount++;
    if (callCount === 1) {
      // Simulate LLM returning 2 repeats (1 exact question, 1 reworded same answer "Mars") + 3 fresh questions
      return [
        { question: 'What is the capital of Japan?', options: ['Tokyo', 'Kyoto', 'Osaka', 'Seoul'], correctIndex: 0, category: 'Geography' },
        { question: 'Which rusty red world orbits beyond Earth?', options: ['Venus', 'Mars', 'Jupiter', 'Mercury'], correctIndex: 1, category: 'Geography' },
        { question: 'Which river flows through Cairo?', options: ['Congo', 'Zambezi', 'Nile', 'Niger'], correctIndex: 2, category: 'Geography' },
        { question: 'What country is home to Banff National Park?', options: ['Norway', 'Canada', 'Chile', 'Iceland'], correctIndex: 1, category: 'Geography' },
        { question: 'Which island nation lies southeast of India?', options: ['Sri Lanka', 'Fiji', 'Cuba', 'Cyprus'], correctIndex: 0, category: 'Geography' },
      ];
    }
    // Top-up call should ask for exactly the 2 dropped duplicates
    assert.equal(count, 2, 'Top-up call must request only the missing 2 questions');
    return [
      { question: 'Which sea separates Italy and Croatia?', options: ['Adriatic', 'Baltic', 'Caspian', 'Tasman'], correctIndex: 0, category: 'Geography' },
      { question: 'What is the capital of Portugal?', options: ['Porto', 'Lisbon', 'Madrid', 'Valletta'], correctIndex: 1, category: 'Geography' },
    ];
  };

  try {
    const result = await questionGenerator.generateSingleRound(
      { roundType: 'standard', category: 'geo' },
      'family',
      { usedQuestions, usedAnswerKeys, usedQuestionHints, allowOfflineFallback: false }
    );

    assert.equal(callCount, 2, 'Must trigger 1 top-up call when live LLM returns duplicates');
    assert.equal(result.questions.length, 5);
    const answers = result.questions.map((q) => q.options[q.correctIndex]);
    assert.equal(answers.includes('Tokyo'), false, 'Duplicate question answer Tokyo must be replaced');
    assert.equal(answers.includes('Mars'), false, 'Reworded duplicate answer Mars must be replaced');
    assert.ok(answers.includes('Adriatic') && answers.includes('Lisbon'), 'Fresh top-up questions must fill the slots');
  } finally {
    geminiClient.generateQuestions = origGen;
  }
});

test('Dedup: Grab Bag and Close Call hints are extracted and recorded into GameManager cross-game history', () => {
  const gm = new GameManager({ emit() {} });
  gm._recordUsedQuestions({
    roundType: 'grabBag',
    questions: [{
      question: 'Which of these are European countries?',
      allOptions: ['France', 'Brazil'],
      correctIndices: [0],
    }],
  });
  gm._recordUsedQuestions({
    roundType: 'closeCall',
    questions: [{
      question: 'Which city has the highest population?',
      rankedAnswers: ['Tokyo', 'Delhi', 'Shanghai', 'Sao Paulo', 'Cairo'],
    }],
  });

  assert.ok(
    gm.usedQuestionHints.some((h) => h.includes('GrabBag: European countries')),
    'Grab Bag prompt subject must be recorded in usedQuestionHints'
  );
  assert.ok(
    gm.usedQuestionHints.some((h) => h.includes('Tokyo')),
    'Close Call topic/top answer must be recorded in usedQuestionHints'
  );
  assert.ok(gm.usedAnswerKeys.size >= 2, 'usedAnswerKeys must record Grab Bag & Close Call keys');
});
