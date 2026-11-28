const test = require('node:test');
const assert = require('node:assert/strict');

const GameManager = require('../server/gameManager');
const geminiClient = require('../server/geminiClient');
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

test('C4: FinalWagerController.reveal() applies score/verdict and emits reveal to reconnected socket when player reconnects mid-judgeAnswer', async () => {
  const io = { emit() {} };
  const gm = new GameManager(io);
  gm.hostSocket = makeSocket('host-tv');
  const p1 = makeSocket('p1-old');
  const p2 = makeSocket('p2');
  gm.addPlayer(p1, 'Alice', '🦊');
  gm.addPlayer(p2, 'Bob', '🚀');
  gm.players.get('p1-old').score = 300;
  gm.players.get('p2').score = 200;
  gm.testMode = false;
  gm.offlineFallbackActive = false;
  gm.endgameType = 'classicTP';

  const origHasKey = geminiClient.hasApiKey;
  const origGen = geminiClient.generateQuestions;
  const origJudge = geminiClient.judgeAnswer;

  let resolveJudge;
  geminiClient.hasApiKey = () => true;
  geminiClient.generateQuestions = async () => [{
    question: 'Capital of France?',
    answer: 'Paris',
    acceptableAnswers: ['Paris'],
    hint: 'City of Light',
    category: 'geo',
  }];
  geminiClient.judgeAnswer = () => new Promise((res) => { resolveJudge = res; });

  try {
    await gm.finalWager.startStake();
    gm.submitFinalWager('p1-old', 200);
    gm.submitFinalWager('p2', 100);
    assert.equal(gm.state, GAME_STATES.FINAL_WAGER_QUESTION);

    // Submit non-exact free-text answer for Alice so judgeAnswer is awaited
    gm.submitFinalAnswer('p1-old', 'Paris France');
    gm.submitFinalAnswer('p2', 'Paris');

    // Reconnect Alice while judgeAnswer is in flight!
    gm.removePlayer('p1-old');
    const p1New = makeSocket('p1-new');
    gm.addPlayer(p1New, 'Alice', '🦊', 'p1-old');

    // Now resolve LLM judgment
    resolveJudge({ correct: true, explanation: 'Accepted!' });
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));

    assert.equal(gm.players.get('p1-new').score, 500, 'Reconnected player must receive Final Wager +200 score delta');
    assert.ok(gm.finalWager.verdicts.has('p1-new'), 'Verdict must be keyed by new socket ID');
    assert.ok(
      p1New.emitted.some((e) => e.event === EVENTS.GAME_FINAL_WAGER_REVEAL && e.data.newScore === 500),
      'Reconnected socket must receive GAME_FINAL_WAGER_REVEAL'
    );
  } finally {
    geminiClient.hasApiKey = origHasKey;
    geminiClient.generateQuestions = origGen;
    geminiClient.judgeAnswer = origJudge;
    gm.returnToLobby();
  }
});

test('C4: GameManager.revealAnswer() Free-Text uses live player.id after mid-judge reconnect so results and overrideVerdict work', async () => {
  const io = { emit() {} };
  const gm = new GameManager(io);
  gm.hostSocket = makeSocket('host-tv');
  const p1 = makeSocket('ft-old');
  const p2 = makeSocket('ft-p2');
  gm.addPlayer(p1, 'Alice', '🦊');
  gm.addPlayer(p2, 'Bob', '🚀');

  gm.totalRounds = 1;
  gm.questions = {
    rounds: [{
      roundType: 'freeText',
      category: 'sci',
      questions: [{
        question: 'Chemical symbol for gold?',
        answer: 'Au',
        acceptableAnswers: ['Au'],
        hint: 'Two letters',
        category: 'sci',
      }],
    }],
  };

  const origJudge = geminiClient.judgeAnswer;
  let resolveJudge;
  geminiClient.judgeAnswer = () => new Promise((res) => { resolveJudge = res; });

  try {
    gm.startRound();
    gm.advance(GAME_STATES.ROUND_INTRO);

    // Trigger reveal asynchronously with Alice needing LLM judge
    gm.submitAnswer('ft-old', 'A u element', Date.now());
    const revealPromise = gm.submitAnswer('ft-p2', 'Au', Date.now());

    // Reconnect Alice while judgeAnswer is awaiting
    gm.removePlayer('ft-old');
    const p1New = makeSocket('ft-new');
    gm.addPlayer(p1New, 'Alice', '🦊', 'ft-old');

    resolveJudge({ correct: false, confidence: 0.7, explanation: 'Extra words' });
    await revealPromise;

    assert.ok(
      p1New.emitted.some((e) => e.event === EVENTS.GAME_ANSWER_RESULT),
      'Reconnected socket must receive GAME_ANSWER_RESULT'
    );
    assert.ok(gm.lastRevealVerdicts.has('ft-new'), 'lastRevealVerdicts must use new socket ID');

    // Host overrides Alice to correct using her live ID
    gm.overrideVerdict('ft-new', true);
    assert.ok(gm.players.get('ft-new').score > 0, 'Host override on reconnected player must award points');
  } finally {
    geminiClient.judgeAnswer = origJudge;
    gm.returnToLobby();
  }
});
