const test = require('node:test');
const assert = require('node:assert/strict');

const GameManager = require('../server/gameManager');
const { GAME_STATES } = require('../public/shared/socket-helpers');

function makeSocket(id) {
  return { id, emitted: [], emit(e, d) { this.emitted.push({ e, d }); } };
}

test('P5: GameManager.startGame() from GAME_OVER prunes disconnected players before starting next match', async () => {
  const io = { emit() {} };
  const gm = new GameManager(io);
  gm.hostSocket = makeSocket('host');
  gm.addPlayer(makeSocket('p1'), 'Alice', '🦊');
  gm.addPlayer(makeSocket('p2'), 'Bob', '🚀');
  gm.addPlayer(makeSocket('p3'), 'Cara', '🦉');

  try {
    await gm.startGame({ totalRounds: 1, testMode: true, enabledRoundTypes: ['standard'] });
    gm.removePlayer('p3'); // Cara disconnects mid-game
    gm.endGame();
    assert.equal(gm.state, GAME_STATES.GAME_OVER);
    assert.equal(gm.players.has('p3'), true);

    // Direct Play Again via GameManager.startGame()
    await gm.startGame({ totalRounds: 1, testMode: true, enabledRoundTypes: ['standard'] });
    assert.equal(gm.players.has('p3'), false, 'Disconnected player must be pruned on GameManager.startGame()');
    assert.equal(gm.players.size, 2);
  } finally {
    gm.returnToLobby();
  }
});
