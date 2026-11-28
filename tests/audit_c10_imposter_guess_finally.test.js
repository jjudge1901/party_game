const test = require('node:test');
const assert = require('node:assert/strict');

const GameManager = require('../server/gameManager');
const ImposterManager = require('../server/imposterManager');
const geminiClient = require('../server/geminiClient');
const { IMPOSTER_STATES } = require('../public/shared/socket-helpers');

function makeSocket(id) {
  return { id, emitted: [], emit(e, d) { this.emitted.push({ e, d }); } };
}

test('C10: stale handleImposterGuess finally block must not clear guessJudgingInFlight of a newer round', async () => {
  const io = { emit() {} };
  const gm = new GameManager(io);
  gm.hostSocket = makeSocket('host');
  gm.addPlayer(makeSocket('p1'), 'Alice', '🦊');
  gm.addPlayer(makeSocket('p2'), 'Bob', '🚀');
  gm.addPlayer(makeSocket('p3'), 'Cara', '🦉');

  const origHasKey = geminiClient.hasApiKey;
  const origJudge = geminiClient.judgeImposterGuess;
  const resolvers = [];
  geminiClient.hasApiKey = () => true;
  geminiClient.judgeImposterGuess = () => new Promise((res) => resolvers.push(res));

  const im = new ImposterManager(io, gm);
  try {
    await im.startGame({ wordsPerGame: 2, clueRoundsPerWord: 1, imposterMode: 'fixed', imposterCount: 1, useAI: false });
    const imp1 = Array.from(im.imposterIds)[0];
    im.caughtImposterId = imp1;
    im.startImposterGuess();

    // Round 1 guess enters async judging
    const pRound1 = im.handleImposterGuess(imp1, 'wrong guess one');
    assert.equal(im.guessJudgingInFlight, true);

    // Host skips IMPOSTER_GUESS -> advances to Round 2 -> enters Round 2 IMPOSTER_GUESS
    im.advance(IMPOSTER_STATES.IMPOSTER_GUESS);
    im.advance(IMPOSTER_STATES.ROUND_RESULTS);
    const imp2 = Array.from(im.imposterIds)[0];
    im.caughtImposterId = imp2;
    im.startImposterGuess();

    // Round 2 guess enters async judging
    const pRound2 = im.handleImposterGuess(imp2, 'wrong guess two');
    assert.equal(im.guessJudgingInFlight, true);

    // Now stale Round 1 judge promise resolves!
    resolvers[0]({ correct: false, explanation: 'stale' });
    await pRound1;

    // Round 2's in-flight guard MUST still be true!
    assert.equal(im.guessJudgingInFlight, true, 'Stale round finally block must NOT clear newer round guessJudgingInFlight');

    resolvers[1]({ correct: false, explanation: 'fresh' });
    await pRound2;
    assert.equal(im.guessJudgingInFlight, false);
  } finally {
    geminiClient.hasApiKey = origHasKey;
    geminiClient.judgeImposterGuess = origJudge;
    im.returnToLobby();
  }
});
