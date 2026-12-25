'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const GameManager = require('../server/gameManager');
const questionGenerator = require('../server/questionGenerator');
const geminiClient = require('../server/geminiClient');

function createMockIo() {
  const events = [];
  const io = {
    events,
    emit(event, payload) {
      events.push({ target: 'broadcast', event, payload });
    },
    to(socketId) {
      return {
        emit(event, payload) {
          events.push({ target: socketId, event, payload });
        },
      };
    },
  };
  return io;
}

test('Slice 1: isOfflineOnlyEnv recognizes truthy WEDGE_WARS_OFFLINE_ONLY values', () => {
  assert.equal(questionGenerator.isOfflineOnlyEnv({}), false);
  assert.equal(questionGenerator.isOfflineOnlyEnv({ WEDGE_WARS_OFFLINE_ONLY: '' }), false);
  assert.equal(questionGenerator.isOfflineOnlyEnv({ WEDGE_WARS_OFFLINE_ONLY: 'false' }), false);
  assert.equal(questionGenerator.isOfflineOnlyEnv({ WEDGE_WARS_OFFLINE_ONLY: '0' }), false);
  assert.equal(questionGenerator.isOfflineOnlyEnv({ WEDGE_WARS_OFFLINE_ONLY: 'true' }), true);
  assert.equal(questionGenerator.isOfflineOnlyEnv({ WEDGE_WARS_OFFLINE_ONLY: 'TRUE' }), true);
  assert.equal(questionGenerator.isOfflineOnlyEnv({ WEDGE_WARS_OFFLINE_ONLY: '1' }), true);
  assert.equal(questionGenerator.isOfflineOnlyEnv({ WEDGE_WARS_OFFLINE_ONLY: 'yes' }), true);
});

test('Slice 1: offlineOnly skips live LLM completely even when an API key is configured and allowOfflineFallback is false', async (t) => {
  const origGenerate = geminiClient.generateQuestions;
  const origJudge = geminiClient.judgeAnswer;
  const origHasKey = geminiClient.hasApiKey;
  let generateCalls = 0;
  let judgeCalls = 0;

  geminiClient.hasApiKey = () => true;
  geminiClient.generateQuestions = async () => {
    generateCalls += 1;
    throw new Error('Live LLM should never be called in offlineOnly mode');
  };
  geminiClient.judgeAnswer = async () => {
    judgeCalls += 1;
    throw new Error('Live LLM judge should never be called in offlineOnly mode');
  };
  t.after(() => {
    geminiClient.generateQuestions = origGenerate;
    geminiClient.judgeAnswer = origJudge;
    geminiClient.hasApiKey = origHasKey;
  });

  const round = await questionGenerator.generateSingleRound(
    { roundType: 'standard', category: 'sci' },
    'standard',
    { offlineOnly: true, allowOfflineFallback: false }
  );

  assert.equal(generateCalls, 0);
  assert.equal(round.fallbackUsed, true);
  assert.equal(round.fallbackReason, 'offline_only');
  assert.ok(Array.isArray(round.questions) && round.questions.length > 0);

  // Full GameManager + Free-Text judging + Final Wager start with offlineOnly: true
  const io = createMockIo();
  const gm = new GameManager(io);
  t.after(() => gm.returnToLobby());

  gm.addPlayer({ id: 'p1', emit() {} }, 'Alice', '🦊');
  gm.addPlayer({ id: 'p2', emit() {} }, 'Bob', '🐼');

  await gm.startGame({
    totalRounds: 3,
    difficulty: 'standard',
    enabledRoundTypes: ['freeText'],
    finalWager: true,
    allowOfflineFallback: false,
    offlineOnly: true,
  });

  assert.equal(generateCalls, 0, 'startGame must not call live LLM in offlineOnly mode');
  assert.equal(gm.offlineOnly, true);
  assert.equal(gm.offlineFallbackActive, true);

  // Trigger Final Wager start and Free-Text reveal judging directly
  await gm.finalWager.startStake();
  assert.equal(generateCalls, 0, 'Final Wager startStake must not call live LLM in offlineOnly mode');
  assert.equal(gm.finalWager.inputMode, 'mc', 'Final Wager uses offline MC mode when offlineOnly is true');

  gm.finalWager.inputMode = 'freeText';
  gm.finalWager.question = {
    category: 'geo',
    question: 'What is the largest ocean on Earth?',
    answer: 'Pacific Ocean',
    acceptableAnswers: ['Pacific'],
    options: ['Atlantic Ocean', 'Indian Ocean', 'Pacific Ocean', 'Arctic Ocean'],
    correctIndex: 2,
  };
  gm.finalWager.answers.set('p1', 'Pacific');
  gm.finalWager.answers.set('p2', 'Mars');
  await gm.finalWager.reveal();

  assert.equal(judgeCalls, 0, 'Final Wager reveal must not call live LLM judge in offlineOnly mode');
});

test('Slice 1: WEDGE_WARS_OFFLINE_ONLY=true forces 0 LLM calls even when settings.offlineOnly is false', async (t) => {
  const prevEnv = process.env.WEDGE_WARS_OFFLINE_ONLY;
  const origGenerate = geminiClient.generateQuestions;
  let generateCalls = 0;

  process.env.WEDGE_WARS_OFFLINE_ONLY = 'true';
  geminiClient.generateQuestions = async () => {
    generateCalls += 1;
    throw new Error('Live LLM should be blocked by WEDGE_WARS_OFFLINE_ONLY=true');
  };
  t.after(() => {
    if (prevEnv === undefined) delete process.env.WEDGE_WARS_OFFLINE_ONLY;
    else process.env.WEDGE_WARS_OFFLINE_ONLY = prevEnv;
    geminiClient.generateQuestions = origGenerate;
  });

  const round = await questionGenerator.generateSingleRound(
    { roundType: 'blitz', category: 'hist' },
    'family',
    { offlineOnly: false, allowOfflineFallback: false }
  );

  assert.equal(generateCalls, 0);
  assert.equal(round.fallbackUsed, true);
  assert.equal(round.fallbackReason, 'offline_only');
  assert.ok(round.questions.length > 0);
});

test('Slice 1: Host UI defaults to Offline Bank mode and emits offlineOnly in HOST_START_GAME', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'host', 'index.html'), 'utf8');
  const hostJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'host', 'host.js'), 'utf8');
  const gmLines = fs.readFileSync(path.join(__dirname, '..', 'server', 'gameManager.js'), 'utf8').split(/\r?\n/).length;

  assert.ok(html.includes('data-value="offline"'), 'Host Lobby must include Offline mode button');
  assert.ok(html.includes('setting-btn active" data-value="offline"'), 'Host Lobby must default to Offline mode');
  assert.ok(hostJs.includes('offlineOnly: true,'), 'host.js state.settings must default offlineOnly to true');
  assert.ok(hostJs.includes('offlineOnly: Boolean(state.settings.offlineOnly),'), 'HOST_START_GAME must emit offlineOnly');
  assert.ok(hostJs.includes('wedgeWarsOfflineOnly'), 'host.js must handle wedgeWarsOfflineOnly server lock');
  assert.ok(gmLines < 2400, `server/gameManager.js must stay below 2,400 lines (got ${gmLines})`);
});
