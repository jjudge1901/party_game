const test = require('node:test');
const assert = require('node:assert/strict');

const GameManager = require('../server/gameManager');
const ImposterManager = require('../server/imposterManager');
const { IMPOSTER_STATES } = require('../public/shared/socket-helpers');

function makeSocket(id) {
  return {
    id,
    emitted: [],
    emit(event, data) {
      this.emitted.push({ event, data });
    },
  };
}

test('C3: Imposter Play Again prunes disconnected players so zombies cannot block ROLE_REVEAL auto-advance', async () => {
  const io = { emit() {} };
  const gm = new GameManager(io);
  gm.hostSocket = makeSocket('host');
  const p1 = makeSocket('p1');
  const p2 = makeSocket('p2');
  const p3 = makeSocket('p3');
  const p4 = makeSocket('p4');
  gm.addPlayer(p1, 'Alice', '🦊');
  gm.addPlayer(p2, 'Bob', '🚀');
  gm.addPlayer(p3, 'Cara', '🦉');
  gm.addPlayer(p4, 'Dan', '🦁');

  const im = new ImposterManager(io, gm);
  try {
    await im.startGame({ wordsPerGame: 1, clueRoundsPerWord: 1, useAI: false });
    assert.equal(im.state, IMPOSTER_STATES.ROLE_REVEAL);

    // Dan disconnects during game with a 45s grace window
    gm.removePlayer('p4', true);
    im.handlePlayerDisconnect('p4', { graceMs: 45000 });

    // Game finishes and reaches GAME_OVER before 45s elapse
    im.finishRound('crewWin');
    im.endGame();
    assert.equal(im.state, IMPOSTER_STATES.GAME_OVER);

    // Host clicks Play Again directly from GAME_OVER (3 connected players remain)
    await im.startGame({ wordsPerGame: 1, clueRoundsPerWord: 1, useAI: false });
    assert.equal(im.state, IMPOSTER_STATES.ROLE_REVEAL);
    assert.equal(gm.players.has('p4'), false, 'Disconnected player must be pruned on Imposter Play Again');

    // All 3 connected players mark ready -> must schedule ROLE_REVEAL auto-advance timer to CLUES
    im.handlePlayerReady('p1');
    im.handlePlayerReady('p2');
    im.handlePlayerReady('p3');
    assert.ok(im.timer !== null && typeof im.timerCallback === 'function', 'ROLE_REVEAL must schedule auto-advance timer once all connected players are ready');
    im.timerCallback();
    assert.equal(im.state, IMPOSTER_STATES.CLUES, 'ROLE_REVEAL auto-advance callback must transition to CLUES');
  } finally {
    im.returnToLobby();
  }
});

test('C3: Skipping IMPOSTER_GUESS must not neuter pending disconnect grace timer for another player', async () => {
  const io = { emit() {} };
  const gm = new GameManager(io);
  gm.hostSocket = makeSocket('host');
  const p1 = makeSocket('p1');
  const p2 = makeSocket('p2');
  const p3 = makeSocket('p3');
  const p4 = makeSocket('p4');
  gm.addPlayer(p1, 'Alice', '🦊');
  gm.addPlayer(p2, 'Bob', '🚀');
  gm.addPlayer(p3, 'Cara', '🦉');
  gm.addPlayer(p4, 'Dan', '🦁');

  const im = new ImposterManager(io, gm);
  try {
    await im.startGame({ wordsPerGame: 2, clueRoundsPerWord: 1, imposterMode: 'fixed', imposterCount: 1, useAI: false });
    const impId = Array.from(im.imposterIds)[0];
    const nonImpId = ['p1', 'p2', 'p3', 'p4'].find((id) => id !== impId);

    // Enter IMPOSTER_GUESS for caught imposter
    im.caughtImposterId = impId;
    im.startImposterGuess();
    assert.equal(im.state, IMPOSTER_STATES.IMPOSTER_GUESS);

    // Another player disconnects with a short grace window (30ms)
    gm.removePlayer(nonImpId, true);
    im.handlePlayerDisconnect(nonImpId, { graceMs: 30 });

    // Host skips IMPOSTER_GUESS before grace timer fires
    im.advance(IMPOSTER_STATES.IMPOSTER_GUESS);
    assert.equal(im.state, IMPOSTER_STATES.ROUND_RESULTS);

    // Wait past grace window -> disconnected player must STILL be finalized & removed!
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(gm.players.has(nonImpId), false, 'Grace timer must still prune disconnected player after IMPOSTER_GUESS skip');
  } finally {
    im.returnToLobby();
  }
});
