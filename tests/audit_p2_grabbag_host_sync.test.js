const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const GameManager = require('../server/gameManager');
const { EVENTS, GAME_STATES } = require('../public/shared/socket-helpers');

function makeSocket(id) {
  return { id, emitted: [], emit(event, data) { this.emitted.push({ event, data }); } };
}

test('P2: syncHostState mid-Grab Bag emits a single bulk boardSync GAME_GRAB_BAG_PICK instead of N+1 per-tile emissions', async () => {
  const io = { emit() {} };
  const gm = new GameManager(io);
  gm.hostSocket = makeSocket('host-1');
  gm.addPlayer(makeSocket('p1'), 'Alice', '🦊');
  gm.addPlayer(makeSocket('p2'), 'Bob', '🚀');

  try {
    await gm.startGame({ totalRounds: 1, testMode: true, enabledRoundTypes: ['grabBag'] });
    gm.advance(GAME_STATES.ROUND_INTRO);
    const q = gm.questions.rounds[0].questions[0];

    // Pick 4 valid tiles
    for (let i = 0; i < 4; i++) {
      const turnPlayer = gm.grabBagState.turnOrder[gm.grabBagState.currentTurn];
      gm.submitGrabBagPick(turnPlayer, q.correctIndices[i]);
    }
    assert.equal(gm.grabBagState.pickedIndices.size, 4);

    // Refresh host TV -> syncHostState
    const refreshedHost = makeSocket('host-2');
    gm.hostSocket = refreshedHost;
    gm.syncHostState(refreshedHost);

    const pickEvents = refreshedHost.emitted.filter((e) => e.event === EVENTS.GAME_GRAB_BAG_PICK);
    assert.equal(pickEvents.length, 1, 'syncHostState must emit 1 bulk GAME_GRAB_BAG_PICK instead of N separate emissions');
    assert.equal(pickEvents[0].data.boardSync, true);
    assert.equal(pickEvents[0].data.pickedTiles.length, 4);

    // Host client handles boardSync silently without playing N audio bursts
    const hostSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'host', 'host.js'), 'utf8');
    assert.ok(hostSrc.includes('data.boardSync'), 'host.js must handle bulk boardSync Grab Bag payload');
  } finally {
    gm.returnToLobby();
  }
});
