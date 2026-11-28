const test = require('node:test');
const assert = require('node:assert/strict');

const GameManager = require('../server/gameManager');
const geminiClient = require('../server/geminiClient');
const { GAME_STATES } = require('../public/shared/socket-helpers');

function makeSocket(id) {
  return {
    id,
    emitted: [],
    emit(event, data) {
      this.emitted.push({ event, data });
    },
  };
}

test('C1: advance() and submitWager() while FinalWagerController.startStake() is awaiting LLM must not enter QUESTION with null question or throw in reveal()', async () => {
  const io = { emit() {} };
  const gm = new GameManager(io);
  gm.hostSocket = makeSocket('host-tv');
  const p1 = makeSocket('p1');
  const p2 = makeSocket('p2');
  gm.addPlayer(p1, 'Alice', '🦊');
  gm.addPlayer(p2, 'Bob', '🚀');
  gm.testMode = false;
  gm.offlineFallbackActive = false;

  const origHasKey = geminiClient.hasApiKey;
  const origGen = geminiClient.generateQuestions;

  let resolveGen;
  const genPromise = new Promise((res) => { resolveGen = res; });

  geminiClient.hasApiKey = () => true;
  geminiClient.generateQuestions = () => genPromise;

  try {
    const stakePromise = gm.finalWager.startStake();

    // While LLM is still generating (this.question is null), host force-skips (KeyN) or players wager
    gm.advance();
    gm.submitFinalWager('p1', 100);
    gm.submitFinalWager('p2', 100);

    // Must NOT have transitioned to FINAL_WAGER_QUESTION with null question!
    assert.notEqual(
      gm.state,
      GAME_STATES.FINAL_WAGER_QUESTION,
      'Must not enter FINAL_WAGER_QUESTION while Final Wager question is still null'
    );

    // Now resolve the LLM question — stake phase should cleanly initialize
    resolveGen([{
      question: 'Which planet has the most moons?',
      answer: 'Saturn',
      acceptableAnswers: ['Saturn'],
      hint: 'Ringed giant',
      category: 'sci',
    }]);
    await stakePromise;

    assert.equal(gm.state, GAME_STATES.FINAL_WAGER_STAKE);
    assert.ok(gm.finalWager.question, 'Final Wager question must be populated once startStake resolves');
  } finally {
    geminiClient.hasApiKey = origHasKey;
    geminiClient.generateQuestions = origGen;
    gm.returnToLobby();
  }
});
