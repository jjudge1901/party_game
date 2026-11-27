'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const GameManager = require('../server/gameManager');
const { EVENTS, GAME_STATES } = require('../public/shared/socket-helpers');

function createMockSocket(id) {
  return { id, emitted: [], emit(event, data) { this.emitted.push({ event, data }); } };
}

test('G5: Switchagories awards 200 pts for own chosen category and 100 pts for other category', async (t) => {
  const io = { emit() {} };
  const gm = new GameManager(io);
  t.after(() => {
    gm._clearTimer();
    gm._clearStealWindow();
  });

  const host = createMockSocket('host');
  const p1 = createMockSocket('p1');
  const p2 = createMockSocket('p2');
  gm.hostSocket = host;
  gm.addPlayer(p1, 'Alice', '🎮');
  gm.addPlayer(p2, 'Bob', '🦊');

  gm.questions = {
    rounds: [{
      roundType: 'switchagories',
      category: 'geo',
      questions: [
        { question: 'Longest river?', options: ['Amazon', 'Nile', 'Mississippi', 'Yangtze'], correctIndex: 1, category: 'Geography' },
      ],
    }],
  };
  gm.totalRounds = 1;
  gm.currentRound = 0;
  gm.currentQuestionIndex = 0;

  gm.startQuestion();
  assert.equal(gm.state, GAME_STATES.QUESTION_ACTIVE);

  // p1 picks Geography ('geo'), p2 picks History ('hist')
  gm.handleCategoryPick('p1', 'geo');
  gm.handleCategoryPick('p2', 'hist');

  // Both answer correctly (index 1 = Nile)
  await gm.submitAnswer('p1', 1, Date.now());
  await gm.submitAnswer('p2', 1, Date.now());

  assert.equal(gm.players.get('p1').score, 200, 'picking matching category ID "geo" for "Geography" question must award 200 pts');
  assert.equal(gm.players.get('p2').score, 100, 'picking non-matching category "hist" must award 100 pts');
});

test('G5: handleCategoryPick ignores invalid category IDs', (t) => {
  const io = { emit() {} };
  const gm = new GameManager(io);
  t.after(() => {
    gm._clearTimer();
    gm._clearStealWindow();
  });

  const p1 = createMockSocket('p1');
  gm.addPlayer(p1, 'Alice', '🎮');
  gm.questions = {
    rounds: [{
      roundType: 'switchagories',
      category: 'geo',
      questions: [{ question: 'Q?', options: ['A', 'B', 'C', 'D'], correctIndex: 0, category: 'Geography' }],
    }],
  };
  gm.state = GAME_STATES.QUESTION_ACTIVE;

  gm.handleCategoryPick('p1', undefined);
  gm.handleCategoryPick('p1', 'not-a-category');
  assert.equal(gm.playerCategoryPicks.size, 0, 'invalid categoryId must be ignored');
});

test('G5: player.js emits PLAYER_CATEGORY_PICK with categoryId key matching server/index.js', () => {
  const playerSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'player', 'player.js'), 'utf8');
  const start = playerSrc.indexOf('function pickCategory(');
  const end = playerSrc.indexOf('// ─── Grab Bag');
  const body = playerSrc.slice(start, end);
  assert.ok(body.includes('categoryId:'), 'pickCategory must send categoryId key');
});
