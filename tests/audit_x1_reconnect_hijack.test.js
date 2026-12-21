const test = require('node:test');
const assert = require('node:assert/strict');

const GameManager = require('../server/gameManager');
const { EVENTS } = require('../public/shared/socket-helpers');

function makeSocket(id) {
  return {
    id,
    emitted: [],
    emit(event, data) {
      this.emitted.push({ event, data });
    },
  };
}

test('X1: attacker with public socket.id cannot hijack an active Wedge Wars player or steal session', async () => {
  const broadcasts = [];
  const io = { emit(event, data) { broadcasts.push({ event, data }); } };
  const gm = new GameManager(io);
  gm.hostSocket = makeSocket('host-tv');
  const victim = makeSocket('victim-sock');
  const p2 = makeSocket('p2-sock');
  gm.addPlayer(victim, 'Alice', '🦊');
  gm.addPlayer(p2, 'Bob', '🚀');

  try {
    // Public LOBBY_UPDATE must never expose reconnectToken
    const lobby = broadcasts.find((b) => b.event === EVENTS.LOBBY_UPDATE);
    assert.ok(lobby);
    assert.equal(lobby.data.players[0].reconnectToken, undefined, 'LOBBY_UPDATE must not expose reconnectToken');

    await gm.startGame({ totalRounds: 1, testMode: true, enabledRoundTypes: ['standard'] });

    // Attacker tries to hijack ACTIVE Alice using her publicly broadcast socket.id
    const attacker = makeSocket('attacker-sock');
    gm.addPlayer(attacker, 'Evil', '👻', 'victim-sock');

    assert.ok(gm.players.has('victim-sock'), 'Active victim must remain in players map');
    assert.equal(gm.players.has('attacker-sock'), false, 'Attacker must not hijack active player via public socket.id');
    assert.ok(
      attacker.emitted.some((e) => e.event === EVENTS.JOIN_ERROR),
      'Attacker hijack attempt must receive JOIN_ERROR'
    );

    // Legitimate owner with private reconnectToken from JOIN_SUCCESS CAN reconnect even if rebinding
    const joinSuccess = victim.emitted.find((e) => e.event === EVENTS.JOIN_SUCCESS);
    assert.ok(joinSuccess && typeof joinSuccess.data.reconnectToken === 'string' && joinSuccess.data.reconnectToken.length >= 16,
      'JOIN_SUCCESS must issue private reconnectToken');

    const legitimateNew = makeSocket('victim-new-sock');
    gm.addPlayer(legitimateNew, 'Alice', '🦊', 'victim-sock', false, 8, joinSuccess.data.reconnectToken);
    assert.ok(gm.players.has('victim-new-sock'), 'Player with valid private reconnectToken must reconnect cleanly');
  } finally {
    gm.returnToLobby();
  }
});
