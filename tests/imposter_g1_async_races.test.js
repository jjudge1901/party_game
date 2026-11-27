'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const GameManager = require('../server/gameManager');
const ImposterManager = require('../server/imposterManager');
const geminiClient = require('../server/geminiClient');
const { IMPOSTER_EVENTS, IMPOSTER_STATES } = require('../public/shared/socket-helpers');

function makeSocket(id) {
  return { id, emitted: [], emit(event, data) { this.emitted.push({ event, data }); } };
}

function makeHarness() {
  const broadcasts = [];
  const io = { emit(event, data) { broadcasts.push({ event, data }); } };
  const gm = new GameManager(io);
  gm.hostSocket = makeSocket('host');
  for (const name of ['Alice', 'Bob', 'Cara', 'Dan']) {
    gm.addPlayer(makeSocket('p-' + name), name, '🎮');
  }
  const im = new ImposterManager(io, gm);
  return { io, broadcasts, gm, im };
}

test('Imposter G1: duplicate handleImposterGuess during async Gemini await does not double-finish or double-score', async (t) => {
  const { broadcasts, im } = makeHarness();
  const origJudge = geminiClient.judgeImposterGuess;
  const origKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'fake-test-key';

  geminiClient.judgeImposterGuess = async () => {
    await new Promise((r) => setTimeout(r, 40));
    return { correct: true, explanation: 'Accepted' };
  };

  t.after(() => {
    geminiClient.judgeImposterGuess = origJudge;
    if (origKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = origKey;
    im.returnToLobby();
  });

  await im.startGame({ wordsPerGame: 3, clueRoundsPerWord: 1, imposterMode: 'fixed', imposterCount: 1, useAI: false });
  const impId = Array.from(im.imposterIds)[0];
  im.caughtImposterId = impId;
  im.startImposterGuess();

  // Fire two concurrent guesses while Gemini is awaiting
  await Promise.all([
    im.handleImposterGuess(impId, 'close guess 1'),
    im.handleImposterGuess(impId, 'close guess 2'),
  ]);

  const roundResults = broadcasts.filter((b) => b.event === IMPOSTER_EVENTS.ROUND_RESULTS);
  assert.equal(roundResults.length, 1, 'ROUND_RESULTS must emit exactly once');
  assert.equal(im.currentRound, 1, 'currentRound must increment once, not twice');
  assert.equal(im.scores.get(impId), 200, 'Imposter steal points must only be awarded once');
});

test('Imposter G1: returnToLobby during async Gemini await aborts stale finishRound and startGame', async (t) => {
  const { broadcasts, im } = makeHarness();
  const origJudge = geminiClient.judgeImposterGuess;
  const origGen = geminiClient.generateImposterWords;
  const origKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'fake-test-key';

  geminiClient.judgeImposterGuess = async () => {
    await new Promise((r) => setTimeout(r, 40));
    return { correct: true, explanation: 'Late verdict' };
  };
  geminiClient.generateImposterWords = async () => {
    await new Promise((r) => setTimeout(r, 40));
    return [{ word: 'Pizza', category: 'Food', hint: 'Slice' }];
  };

  t.after(() => {
    geminiClient.judgeImposterGuess = origJudge;
    geminiClient.generateImposterWords = origGen;
    if (origKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = origKey;
    im.returnToLobby();
  });

  // Case A: returnToLobby while startGame is awaiting Gemini words
  const startP = im.startGame({ wordsPerGame: 1, clueRoundsPerWord: 1, customTopic: 'Pizza', useAI: true });
  await new Promise((r) => setTimeout(r, 10));
  im.returnToLobby();
  await startP;
  assert.equal(im.state, IMPOSTER_STATES.IDLE, 'State must stay IDLE after returnToLobby during startGame');

  // Case B: returnToLobby while handleImposterGuess is awaiting Gemini judge
  await im.startGame({ wordsPerGame: 2, clueRoundsPerWord: 1, imposterMode: 'fixed', imposterCount: 1, useAI: false });
  const impId = Array.from(im.imposterIds)[0];
  im.caughtImposterId = impId;
  im.startImposterGuess();
  broadcasts.length = 0;

  const guessP = im.handleImposterGuess(impId, 'something');
  await new Promise((r) => setTimeout(r, 10));
  im.returnToLobby();
  await guessP;
  assert.equal(im.state, IMPOSTER_STATES.IDLE, 'State must stay IDLE after returnToLobby during guess judging');
  assert.equal(
    broadcasts.filter((b) => b.event === IMPOSTER_EVENTS.ROUND_RESULTS).length,
    0,
    'Stale guess resolution must not broadcast ROUND_RESULTS after returning to lobby'
  );
});
