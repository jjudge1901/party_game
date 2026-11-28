const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const GameManager = require('../server/gameManager');
const { GAME_STATES } = require('../public/shared/socket-helpers');

function makeSocket(id) {
  return { id, emitted: [], emit(e, d) { this.emitted.push({ e, d }); } };
}

test('C11: GameManager.advance() ignores advances while paused and host.js clears autoAdvanceTimeout on GAME_PAUSED', async () => {
  const io = { emit() {} };
  const gm = new GameManager(io);
  gm.hostSocket = makeSocket('host');
  gm.addPlayer(makeSocket('p1'), 'Alice', '🦊');
  gm.addPlayer(makeSocket('p2'), 'Bob', '🚀');

  try {
    await gm.startGame({ totalRounds: 2, testMode: true, enabledRoundTypes: ['standard'] });
    gm.advance(GAME_STATES.ROUND_INTRO);
    gm.currentQuestionIndex = gm.questions.rounds[0].questions.length;
    gm.endRound();
    assert.equal(gm.state, GAME_STATES.ROUND_RESULTS);

    // Pause during ROUND_RESULTS
    gm.handlePause();
    assert.equal(gm.isPaused, true);

    // Stale HOST_ADVANCE arriving while paused MUST NOT advance the game
    gm.advance(GAME_STATES.ROUND_RESULTS);
    assert.equal(gm.state, GAME_STATES.ROUND_RESULTS, 'advance() must not transition state while game is paused');

    // After resume, advance works normally
    gm.handleResume();
    gm.advance(GAME_STATES.ROUND_RESULTS);
    assert.equal(gm.state, GAME_STATES.ROUND_INTRO);
  } finally {
    gm.returnToLobby();
  }

  // Verify host.js GAME_PAUSED handler clears autoAdvanceTimeout / autoAdvanceInterval
  const hostSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'host', 'host.js'), 'utf8');
  const pausedIdx = hostSrc.indexOf('socket.on(EVENTS.GAME_PAUSED');
  const resumedIdx = hostSrc.indexOf('socket.on(EVENTS.GAME_RESUMED', pausedIdx);
  const pausedBlock = hostSrc.slice(pausedIdx, resumedIdx);
  assert.ok(pausedBlock.includes('clearTimeout(autoAdvanceTimeout)'), 'GAME_PAUSED handler must clear autoAdvanceTimeout');
  assert.ok(pausedBlock.includes('clearInterval(autoAdvanceInterval)'), 'GAME_PAUSED handler must clear autoAdvanceInterval');
});
