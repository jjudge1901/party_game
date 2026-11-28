'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const GameManager = require('../server/gameManager');
const geminiClient = require('../server/geminiClient');
const {
  loadTriviaBank,
  pickOfflineRoundQuestions,
  pickOfflineFinalWagerQuestion,
  validateQuestions,
} = require('../server/questionGenerator');
const { EVENTS, GAME_STATES, ROUND_TYPES } = require('../public/shared/socket-helpers');

function makeSocket(id) {
  return { id, emitted: [], emit(event, data) { this.emitted.push({ event, data }); } };
}

function makeHarness() {
  const broadcasts = [];
  const io = { emit(event, data) { broadcasts.push({ event, data }); } };
  const gm = new GameManager(io);
  gm.hostSocket = makeSocket('host');
  const p1 = makeSocket('p1');
  const p2 = makeSocket('p2');
  gm.addPlayer(p1, 'Alice', '🦊');
  gm.addPlayer(p2, 'Bob', '🚀');
  return { io, broadcasts, gm, p1, p2 };
}

test('Slice 2: data/triviaBank.json has 220+ entries and every entry passes validateQuestions()', () => {
  const bank = loadTriviaBank();
  let total = 0;

  for (const tier of ['family', 'standard']) {
    const mc = validateQuestions(bank.mc[tier], 'standard');
    const blitz = validateQuestions(bank.blitz[tier], 'blitz');
    const freeText = validateQuestions(bank.freeText[tier], 'freeText');
    const closeCall = validateQuestions(bank.closeCall[tier], 'closeCall');
    const grabBag = validateQuestions(bank.grabBag[tier].map((q) => geminiClient.assembleGrabBagQuestion(q)), 'grabBag');
    const sw = validateQuestions(bank.switchagories[tier], 'switchagories');
    const fw = bank.finalWager[tier];
    assert.ok(Array.isArray(fw) && fw.length >= 8, `finalWager.${tier} must have >= 8 entries`);
    for (const f of fw) {
      assert.ok(typeof f.question === 'string' && f.question.length > 0);
      assert.ok(typeof f.answer === 'string' && f.answer.length > 0);
      assert.ok(Array.isArray(f.options) && f.options.length === 4);
      assert.ok(Number.isInteger(f.correctIndex) && f.correctIndex >= 0 && f.correctIndex < 4);
    }
    total += mc.length + blitz.length + freeText.length + closeCall.length + grabBag.length + sw.length + fw.length;
  }

  assert.ok(total >= 220, `Expected >= 220 curated offline questions, found ${total}`);

  // Confirm pickOfflineRoundQuestions works for every round type
  for (const rt of ROUND_TYPES) {
    const qs = pickOfflineRoundQuestions(rt.id, 'geo', 'family');
    assert.ok(qs.length >= 3, `Offline picker must return questions for ${rt.id}`);
  }
  const fwQ = pickOfflineFinalWagerQuestion('standard');
  assert.ok(fwQ && fwQ.question && fwQ.answer && fwQ.options.length === 4);
});

test('Slice 2: Round 1 starts immediately while Round 2 streams in background, and returnToLobby cancels stream', async (t) => {
  const { gm } = makeHarness();
  const origGenerate = geminiClient.generateQuestions;
  let callCount = 0;
  let round2Started = false;
  let round2Aborted = false;

  geminiClient.generateQuestions = async (category, roundType, difficulty, count, opts) => {
    callCount++;
    const idx = callCount;
    if (idx === 1) {
      await new Promise((r) => setTimeout(r, 10));
      if (roundType === 'freeText') {
        return Array.from({ length: count }, (_, i) => ({ question: `R1 Q${i}?`, answer: 'Yes', acceptableAnswers: ['yes'], hint: '', category }));
      }
      if (roundType === 'closeCall') {
        return Array.from({ length: count }, (_, i) => ({ question: `R1 CC${i}?`, rankedAnswers: ['1', '2', '3', '4', '5'], category }));
      }
      if (roundType === 'grabBag') {
        return Array.from({ length: count }, (_, i) => ({
          question: `R1 GB${i}?`,
          allOptions: Array.from({ length: 16 }, (_, k) => `Opt${k}`),
          correctIndices: [0, 1, 2, 3, 4, 5, 6, 7],
          category,
        }));
      }
      return Array.from({ length: count }, (_, i) => ({ question: `R1 Q${i}?`, options: ['A', 'B', 'C', 'D'], correctIndex: 0, category }));
    }
    // Round 2+ takes much longer
    round2Started = true;
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, 400);
      if (opts && opts.signal) {
        opts.signal.addEventListener('abort', () => {
          round2Aborted = true;
          clearTimeout(timer);
          reject(new Error('Aborted'));
        }, { once: true });
      }
    });
    return Array.from({ length: count }, (_, i) => ({ question: `R2 Q${i}?`, options: ['A', 'B', 'C', 'D'], correctIndex: 0, category }));
  };

  t.after(() => {
    geminiClient.generateQuestions = origGenerate;
    gm.returnToLobby();
  });

  const t0 = Date.now();
  await gm.startGame({ totalRounds: 2, difficulty: 'standard', testMode: false, enabledRoundTypes: ['standard'] });
  const elapsed = Date.now() - t0;

  assert.equal(gm.state, GAME_STATES.ROUND_INTRO, 'Round 1 must launch without waiting 400ms for Round 2');
  assert.ok(elapsed < 250, `Expected fast Round-1 start (<250ms), took ${elapsed}ms`);

  await new Promise((r) => setTimeout(r, 25));
  assert.equal(round2Started, true, 'Round 2 should begin streaming in background');

  gm.returnToLobby();
  assert.equal(round2Aborted, true, 'returnToLobby must abort background stream via AbortController');
});

test('Slice 2: allowOfflineFallback serves offline trivia bank on LLM error and judges Free Text with local fuzzy matching', async (t) => {
  const { gm, p1, p2 } = makeHarness();
  const origGenerate = geminiClient.generateQuestions;
  const origJudge = geminiClient.judgeAnswer;
  let judgeCalled = 0;

  geminiClient.generateQuestions = async () => { throw new Error('Simulated 402 billing failure'); };
  geminiClient.judgeAnswer = async () => {
    judgeCalled++;
    return { correct: false, confidence: 1, explanation: 'Should not be called offline' };
  };

  t.after(() => {
    geminiClient.generateQuestions = origGenerate;
    geminiClient.judgeAnswer = origJudge;
    gm.returnToLobby();
  });

  await gm.startGame({
    totalRounds: 1,
    difficulty: 'family',
    testMode: false,
    enabledRoundTypes: ['freeText'],
    allowOfflineFallback: true,
  });

  assert.equal(gm.state, GAME_STATES.ROUND_INTRO, 'Game must start using offline bank instead of dropping to Lobby');
  assert.equal(gm.offlineFallbackActive, true);
  assert.equal(gm.questions.rounds[0].fallbackUsed, true);

  gm.advance(GAME_STATES.ROUND_INTRO);
  const q = gm.questions.rounds[0].questions[0];
  // Minor typo on canonical answer should pass via local fuzzy matcher without calling LLM judgeAnswer
  const typoAnswer = q.answer.length >= 6 ? q.answer.slice(0, -1) + 'z' : q.answer;
  await gm.submitAnswer(p1.id, typoAnswer, Date.now());
  await gm.submitAnswer(p2.id, 'completely wrong answer xyz', Date.now());

  assert.equal(judgeCalled, 0, 'Offline fallback Free Text must not call remote judgeAnswer');
  assert.ok(gm.players.get(p1.id).score > 0, 'Fuzzy close match should score points offline');
  assert.equal(gm.players.get(p2.id).score, 0);
});
