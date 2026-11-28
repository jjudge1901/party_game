const test = require('node:test');
const assert = require('node:assert/strict');

const GameManager = require('../server/gameManager');
const { EVENTS, GAME_STATES } = require('../public/shared/socket-helpers');

function makeSocket(id) {
  return {
    id,
    emitted: [],
    emit(event, data) {
      this.emitted.push({ event, data });
    },
  };
}

test('C6: handleCategoryPick ignores non-Switchagories rounds and post-pick re-submissions; submitAnswer rejects during categoryPick', async () => {
  const io = { emit() {} };
  const gm = new GameManager(io);
  const host = makeSocket('host-tv');
  const p1 = makeSocket('p1');
  const p2 = makeSocket('p2');
  gm.hostSocket = host;
  gm.addPlayer(p1, 'Alice', '🦊');
  gm.addPlayer(p2, 'Bob', '🚀');

  try {
    // 1. Non-Switchagories round: handleCategoryPick must be ignored completely
    await gm.startGame({ totalRounds: 1, testMode: true, enabledRoundTypes: ['standard'] });
    gm.advance(GAME_STATES.ROUND_INTRO);
    const hostCountBefore = host.emitted.length;
    gm.handleCategoryPick('p1', 'geo');
    gm.handleCategoryPick('p2', 'hist');
    assert.equal(gm.playerCategoryPicks.size, 0, 'handleCategoryPick must ignore non-Switchagories rounds');
    assert.equal(host.emitted.length, hostCountBefore, 'handleCategoryPick must not re-emit GAME_QUESTION in non-Switchagories round');

    // 2. Switchagories round: submitAnswer during categoryPick must be ignored; post-pick handleCategoryPick must be ignored
    gm.returnToLobby();
    await gm.startGame({ totalRounds: 1, testMode: true, enabledRoundTypes: ['switchagories'] });
    gm.advance(GAME_STATES.ROUND_INTRO);
    assert.equal(gm.state, GAME_STATES.QUESTION_ACTIVE);

    // Try submitting answers BEFORE category pick completes
    await gm.submitAnswer('p1', 0, Date.now());
    await gm.submitAnswer('p2', 0, Date.now());
    assert.equal(gm.state, GAME_STATES.QUESTION_ACTIVE, 'submitAnswer during categoryPick must not reveal early');
    assert.equal(gm.answers.size, 0, 'submitAnswer during categoryPick must not record answers');

    // Complete category pick
    gm.handleCategoryPick('p1', 'geo');
    gm.handleCategoryPick('p2', 'hist');
    const hostEmissionsAfterQuestion = host.emitted.length;

    // Attempt to cheat by re-picking category after question is delivered
    gm.handleCategoryPick('p1', 'sci');
    assert.equal(gm.playerCategoryPicks.get('p1'), 'geo', 'Post-pick handleCategoryPick must not overwrite locked category');
    assert.equal(host.emitted.length, hostEmissionsAfterQuestion, 'Post-pick handleCategoryPick must not re-deliver question or reset timer');
  } finally {
    gm.returnToLobby();
  }
});
