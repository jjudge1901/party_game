const test = require('node:test');
const assert = require('node:assert/strict');

const GameManager = require('../server/gameManager');
const { EVENTS, GAME_STATES } = require('../public/shared/socket-helpers');

function makeSocket(id) {
  return { id, emitted: [], emit(event, data) { this.emitted.push({ event, data }); } };
}

test('C14: Grab Bag timeout closure uses live rebound playerId and _rebindPlayerId remaps lastAnswerRevealPayload / lastGameOverPayload', async () => {
  const io = { emit() {} };
  const gm = new GameManager(io);
  gm.hostSocket = makeSocket('host-tv');
  const p1 = makeSocket('gb-p1-old');
  const p2 = makeSocket('gb-p2');
  gm.addPlayer(p1, 'Alice', '🦊');
  gm.addPlayer(p2, 'Bob', '🚀');

  try {
    // 1. Grab Bag timeout after active player reconnects
    await gm.startGame({ totalRounds: 1, testMode: true, enabledRoundTypes: ['grabBag'] });
    gm.advance(GAME_STATES.ROUND_INTRO);
    assert.ok(gm.grabBagState);

    const activeOldId = gm.grabBagState.turnOrder[gm.grabBagState.currentTurn];
    const activePlayer = gm.players.get(activeOldId);
    const activeName = activePlayer.name;
    const activeToken = activePlayer.reconnectToken;

    // Active player reconnects directly via private reconnectToken mid-pick-timer (e.g. Wi-Fi roam before old TCP timeout)
    const activeNewSock = makeSocket('gb-active-new');
    gm.addPlayer(activeNewSock, activeName, '🦊', activeOldId, false, 8, activeToken);
    assert.equal(gm.grabBagState.turnOrder[gm.grabBagState.currentTurn], 'gb-active-new');

    // Fire the Grab Bag pick timeout callback
    assert.equal(typeof gm.timerCallback, 'function');
    gm.timerCallback();
    assert.equal(
      gm.grabBagState.eliminatedPlayers.has('gb-active-new'),
      true,
      'Grab Bag timeout must eliminate the rebound live player ID, not stale oldId'
    );

    // 2. Reconnect during GAME_OVER preserves rank and awards via remapped lastGameOverPayload
    gm.players.get('gb-active-new').score = 50;
    const otherId = Array.from(gm.players.keys()).find((id) => id !== 'gb-active-new');
    gm.players.get(otherId).score = 500;
    gm.endGame();
    assert.equal(gm.state, GAME_STATES.GAME_OVER);

    gm.removePlayer('gb-active-new');
    const finalReconn = makeSocket('gb-final-new');
    gm.addPlayer(finalReconn, activeName, '🦊', 'gb-active-new', false, 8, activeToken);
    const goEvt = finalReconn.emitted.find((e) => e.event === EVENTS.GAME_OVER_PLAYER);
    assert.ok(goEvt, 'Reconnected player must receive GAME_OVER_PLAYER');
    assert.equal(goEvt.data.rank, 2, 'Reconnected 2nd-place player must receive rank #2, not default #1');
  } finally {
    gm.returnToLobby();
  }
});
