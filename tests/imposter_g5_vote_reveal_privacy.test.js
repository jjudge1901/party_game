'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const GameManager = require('../server/gameManager');
const ImposterManager = require('../server/imposterManager');
const { IMPOSTER_EVENTS } = require('../public/shared/socket-helpers');

function makeSocket(id) {
  return { id, emitted: [], emit(event, data) { this.emitted.push({ event, data }); } };
}

test('Imposter G5: VOTE_REVEAL does not expose votedForImposter flags for uncaught co-imposters', async (t) => {
  const broadcasts = [];
  const io = { emit(event, data) { broadcasts.push({ event, data }); } };
  const gm = new GameManager(io);
  gm.hostSocket = makeSocket('host');
  const sockets = new Map();
  for (const name of ['Alice', 'Bob', 'Cara', 'Dan', 'Eve']) {
    const s = makeSocket('p-' + name);
    gm.addPlayer(s, name, '🎮');
    sockets.set(s.id, s);
  }
  const im = new ImposterManager(io, gm);
  t.after(() => im.returnToLobby());

  await im.startGame({
    wordsPerGame: 1,
    clueRoundsPerWord: 1,
    imposterMode: 'fixed',
    imposterCount: 2,
    lastChanceGuess: true,
    useAI: false,
  });

  const [imp1, imp2] = Array.from(im.imposterIds);
  const crew = Array.from(sockets.keys()).filter((id) => !im.imposterIds.has(id));

  im.startVoting();
  // Catch imp1 (3 votes), while 1 player votes for uncaught imp2
  im.handlePlayerVote(crew[0], imp1);
  im.handlePlayerVote(crew[1], imp1);
  im.handlePlayerVote(imp2, imp1);
  im.handlePlayerVote(crew[2], imp2);
  im.handlePlayerVote(imp1, crew[0]);

  broadcasts.length = 0;
  im.resolveVotes();

  const reveal = broadcasts.find((b) => b.event === IMPOSTER_EVENTS.VOTE_REVEAL);
  assert.ok(reveal, 'VOTE_REVEAL must emit');
  for (const row of reveal.data.voteBreakdown) {
    assert.equal(
      Object.prototype.hasOwnProperty.call(row, 'votedForImposter'),
      false,
      'VOTE_REVEAL must not leak votedForImposter before round ends'
    );
  }
});
