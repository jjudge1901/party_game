const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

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

function flushMicrotasks() {
  return new Promise((resolve) => setImmediate(resolve));
}

test('Slice 4 integration: GameManager transitions ROUND_RESULTS -> Final Wager -> ENDGAME -> GAME_OVER when finalWager is enabled', async () => {
  const broadcasts = [];
  const io = { emit(event, data) { broadcasts.push({ event, data }); } };
  const gm = new GameManager(io);
  const host = makeSocket('host-tv');
  const p1 = makeSocket('p1');
  const p2 = makeSocket('p2');
  gm.hostSocket = host;
  gm.addPlayer(p1, 'Alice', '🦊');
  gm.addPlayer(p2, 'Bob', '🚀');

  try {
    await gm.startGame({
      totalRounds: 1,
      difficulty: 'standard',
      testMode: true,
      enabledRoundTypes: ['standard'],
      finalWager: true,
    });
    gm.endgameType = 'classicTP';
    gm.advance(GAME_STATES.ROUND_INTRO);
    gm.currentQuestionIndex = gm.questions.rounds[0].questions.length;
    gm.endRound();
    assert.equal(gm.state, GAME_STATES.ROUND_RESULTS);

    // Set distinct pre-wager scores (Bob has 0 to verify 200-pt comeback floor)
    gm.players.get('p1').score = 300;
    gm.players.get('p2').score = 0;

    // Advance from final round results -> Final Wager Stake
    gm.advance(GAME_STATES.ROUND_RESULTS);
    await flushMicrotasks();
    assert.equal(gm.state, GAME_STATES.FINAL_WAGER_STAKE);
    assert.ok(host.emitted.some((e) => e.event === EVENTS.GAME_FINAL_WAGER_STAKE));
    assert.ok(p1.emitted.some((e) => e.event === EVENTS.GAME_FINAL_WAGER_STAKE && e.data.maxWager === 300));
    assert.ok(p2.emitted.some((e) => e.event === EVENTS.GAME_FINAL_WAGER_STAKE && e.data.maxWager === 200));

    // Lock wagers (Bob goes ALL IN on 200 comeback floor, Alice bets 200 >= 50% of 300)
    gm.submitFinalWager('p1', 200);
    gm.submitFinalWager('p2', 200);
    assert.equal(gm.state, GAME_STATES.FINAL_WAGER_QUESTION);

    const correctIdx = gm.finalWager.question.correctIndex;
    const wrongIdx = (correctIdx + 1) % 4;
    gm.submitFinalAnswer('p1', correctIdx);
    gm.submitFinalAnswer('p2', wrongIdx);
    await flushMicrotasks();
    assert.equal(gm.state, GAME_STATES.FINAL_WAGER_REVEAL);

    // Alice: 300 + 200 = 500 + 1 Finale Wedge; Bob: max(0, 0 - 200) = 0, 0 wedges
    assert.equal(gm.players.get('p1').score, 500);
    assert.equal(Object.keys(gm.players.get('p1').wedges).length, 1);
    assert.equal(gm.players.get('p2').score, 0);
    assert.equal(Object.keys(gm.players.get('p2').wedges).length, 0);

    // Idempotent Host Override on Bob across 0-pt floor: wrong -> right -> wrong -> right
    gm.overrideFinalVerdict('p2', true);
    assert.equal(gm.players.get('p2').score, 200);
    assert.equal(Object.keys(gm.players.get('p2').wedges).length, 1);
    gm.overrideFinalVerdict('p2', false);
    assert.equal(gm.players.get('p2').score, 0);
    assert.equal(Object.keys(gm.players.get('p2').wedges).length, 0);

    // Advance Final Wager Reveal -> Endgame -> Game Over
    gm.advance(GAME_STATES.FINAL_WAGER_REVEAL);
    assert.equal(gm.state, GAME_STATES.ENDGAME);
    gm.advance(GAME_STATES.ENDGAME);
    assert.equal(gm.state, GAME_STATES.GAME_OVER);
  } finally {
    gm.returnToLobby();
  }
});

test('Slice 4 integration: finalWager: false skips Final Wager and goes straight to ENDGAME', async () => {
  const io = { emit() {} };
  const gm = new GameManager(io);
  gm.hostSocket = makeSocket('host-tv');
  gm.addPlayer(makeSocket('p1'), 'Alice', '🦊');
  gm.addPlayer(makeSocket('p2'), 'Bob', '🚀');

  try {
    await gm.startGame({
      totalRounds: 1,
      difficulty: 'standard',
      testMode: true,
      enabledRoundTypes: ['standard'],
      finalWager: false,
    });
    gm.advance(GAME_STATES.ROUND_INTRO);
    gm.currentQuestionIndex = gm.questions.rounds[0].questions.length;
    gm.endRound();
    gm.advance(GAME_STATES.ROUND_RESULTS);
    assert.equal(gm.state, GAME_STATES.ENDGAME);
  } finally {
    gm.returnToLobby();
  }
});

test('Slice 4 integration: Pause/Resume, TV refresh syncHostState, and mid-phase phone reconnect work during Final Wager', async () => {
  const io = { emit() {} };
  const gm = new GameManager(io);
  const host = makeSocket('host-1');
  const p1 = makeSocket('p1');
  const p2 = makeSocket('p2');
  gm.hostSocket = host;
  gm.addPlayer(p1, 'Alice', '🦊');
  gm.addPlayer(p2, 'Bob', '🚀');

  try {
    await gm.startGame({
      totalRounds: 1,
      difficulty: 'standard',
      testMode: true,
      enabledRoundTypes: ['standard'],
      finalWager: true,
    });
    gm.advance(GAME_STATES.ROUND_INTRO);
    gm.currentQuestionIndex = gm.questions.rounds[0].questions.length;
    gm.endRound();
    gm.advance(GAME_STATES.ROUND_RESULTS);
    await flushMicrotasks();
    assert.equal(gm.state, GAME_STATES.FINAL_WAGER_STAKE);

    // Pause & Resume during FINAL_WAGER_STAKE
    gm.handlePause();
    assert.equal(gm.isPaused, true);
    assert.equal(gm.timer, null);
    assert.ok(gm.timerRemaining > 0);
    gm.handleResume();
    assert.equal(gm.isPaused, false);
    assert.ok(gm.timer !== null);

    // TV refresh during FINAL_WAGER_STAKE
    const refreshedHost = makeSocket('host-2');
    gm.hostSocket = refreshedHost;
    gm.syncHostState(refreshedHost);
    assert.ok(
      refreshedHost.emitted.some((e) => e.event === EVENTS.GAME_FINAL_WAGER_STAKE),
      'Refreshed TV must receive GAME_FINAL_WAGER_STAKE'
    );

    // Player 1 locks wager, then disconnects & reconnects mid-phase
    gm.submitFinalWager('p1', 150);
    gm.removePlayer('p1');
    const p1Reconn = makeSocket('p1-new');
    gm.addPlayer(p1Reconn, 'Alice', '🦊', 'p1');
    const stakeSync = p1Reconn.emitted.find((e) => e.event === EVENTS.GAME_FINAL_WAGER_STAKE);
    assert.ok(stakeSync, 'Reconnected phone must receive GAME_FINAL_WAGER_STAKE');
    assert.equal(stakeSync.data.alreadySubmitted, true);
    assert.equal(stakeSync.data.submittedWager, 150);

    // Bob locks wager -> moves to QUESTION, then Alice reconnects again during QUESTION
    gm.submitFinalWager('p2', 50);
    assert.equal(gm.state, GAME_STATES.FINAL_WAGER_QUESTION);
    gm.removePlayer('p1-new');
    const p1ReconnQ = makeSocket('p1-q');
    gm.addPlayer(p1ReconnQ, 'Alice', '🦊', 'p1-new');
    const qSync = p1ReconnQ.emitted.find((e) => e.event === EVENTS.GAME_FINAL_WAGER_QUESTION);
    assert.ok(qSync, 'Reconnected phone must receive GAME_FINAL_WAGER_QUESTION');
    assert.equal(qSync.data.yourWager, 150);
  } finally {
    gm.returnToLobby();
  }
});

test('Slice 4 guardrails: server/gameManager.js stays under 2,400 lines and server/index.js wires Final Wager events', () => {
  const gmLines = fs.readFileSync(path.join(__dirname, '..', 'server', 'gameManager.js'), 'utf8').split('\n').length;
  assert.ok(gmLines < 2400, `server/gameManager.js has ${gmLines} lines (must stay < 2400)`);

  const indexSrc = fs.readFileSync(path.join(__dirname, '..', 'server', 'index.js'), 'utf8');
  assert.ok(indexSrc.includes('EVENTS.PLAYER_WAGER'), 'server/index.js must handle EVENTS.PLAYER_WAGER');
  assert.ok(indexSrc.includes('EVENTS.PLAYER_FINAL_ANSWER'), 'server/index.js must handle EVENTS.PLAYER_FINAL_ANSWER');
  assert.ok(indexSrc.includes('EVENTS.HOST_FINAL_OVERRIDE'), 'server/index.js must handle EVENTS.HOST_FINAL_OVERRIDE');
});
