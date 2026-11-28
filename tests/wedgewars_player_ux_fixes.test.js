'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const GameManager = require('../server/gameManager');
const geminiClient = require('../server/geminiClient');
const { EVENTS, GAME_STATES } = require('../public/shared/socket-helpers');

function makeSocket(id) {
  return { id, emitted: [], emit(event, data) { this.emitted.push({ event, data }); } };
}

function makeHarness(names = ['Alice', 'Bob']) {
  const broadcasts = [];
  const io = { emit(event, data) { broadcasts.push({ event, data }); } };
  const gm = new GameManager(io);
  gm.hostSocket = makeSocket('host');
  const sockets = new Map();
  for (const name of names) {
    const s = makeSocket('p-' + name);
    gm.addPlayer(s, name, '🎮');
    sockets.set(s.id, s);
  }
  return { io, broadcasts, gm, sockets };
}

test('Wedge Wars UX #1: Gemini generation failure returns TV & phones to lobby instead of stranding on Loading', async (t) => {
  const { broadcasts, gm } = makeHarness(['Alice', 'Bob']);
  const origGenerate = geminiClient.generateQuestions;
  geminiClient.generateQuestions = async () => { throw new Error('API credits depleted'); };
  t.after(() => {
    geminiClient.generateQuestions = origGenerate;
    gm.returnToLobby();
  });

  await gm.startGame({ totalRounds: 1, difficulty: 'Standard', testMode: false });

  assert.equal(gm.state, GAME_STATES.LOBBY, 'Server state must reset to LOBBY');
  assert.ok(broadcasts.some((b) => b.event === EVENTS.GAME_ERROR), 'Must emit GAME_ERROR');
  assert.ok(broadcasts.some((b) => b.event === EVENTS.RETURN_TO_LOBBY), 'Must emit RETURN_TO_LOBBY so TV exits Loading screen');
});

test('Wedge Wars UX #2: Steal window and buzz notify Host TV with live timer and buzzer identity', async (t) => {
  const { gm, sockets } = makeHarness(['Alice', 'Bob']);
  t.after(() => gm.returnToLobby());

  await gm.startGame({ totalRounds: 1, testMode: true });
  gm.questions = {
    rounds: [{
      roundType: 'steal',
      category: 'geo',
      questions: [{ question: 'Capital of France?', options: ['Paris', 'Rome', 'Berlin', 'Madrid'], correctIndex: 0, category: 'geo' }],
    }],
  };
  gm.currentRound = 0;
  gm.currentQuestionIndex = 0;
  gm.hostSocket.emitted.length = 0;

  gm.startQuestion();
  const spotlightId = gm.stealSpotlightPlayerId;
  const otherId = Array.from(sockets.keys()).find((id) => id !== spotlightId);

  // Spotlight player misses -> opens Steal window
  await gm.submitAnswer(spotlightId, 1, Date.now());
  const stealOpenHost = gm.hostSocket.emitted.find((e) => e.event === EVENTS.GAME_STEAL_OPPORTUNITY && e.data.phase === 'stealOpen');
  assert.ok(stealOpenHost, 'Host TV must receive stealOpen notification');
  assert.ok(stealOpenHost.data.timerSeconds > 0);

  // Other player buzzes in -> TV must show who buzzed in
  gm.handleBuzz(otherId);
  const stealBuzzedHost = gm.hostSocket.emitted.find((e) => e.event === EVENTS.GAME_STEAL_OPPORTUNITY && e.data.phase === 'stealBuzzed');
  assert.ok(stealBuzzedHost, 'Host TV must receive stealBuzzed notification');
  assert.equal(stealBuzzedHost.data.buzzerId, otherId);
});

test('Wedge Wars UX #3 & #9: host refresh syncHostState and mid-game player reconnect restore active Steal/Switchagories state', async (t) => {
  const { gm } = makeHarness(['Alice', 'Bob']);
  t.after(() => gm.returnToLobby());

  await gm.startGame({ totalRounds: 1, testMode: true });
  gm.questions = {
    rounds: [{
      roundType: 'switchagories',
      category: 'geo',
      questions: [{ question: 'Test Q?', options: ['A', 'B', 'C', 'D'], correctIndex: 0, category: 'geo' }],
    }],
  };
  gm.currentRound = 0;
  gm.currentQuestionIndex = 0;
  gm.startQuestion();

  // Host TV refreshes during category pick
  const refreshedHost = makeSocket('host-2');
  gm.hostSocket = refreshedHost;
  gm.syncHostState(refreshedHost);
  const hostQ = refreshedHost.emitted.find((e) => e.event === EVENTS.GAME_QUESTION && e.data.phase === 'categoryPick');
  assert.ok(hostQ, 'Refreshed TV must receive active Switchagories categoryPick phase');
  assert.equal(hostQ.data.timerSeconds, 10, 'Switchagories categoryPick must send 10s timer (not 30s fallback)');

  // Player disconnects and reconnects during category pick
  gm.removePlayer('p-Alice');
  const aliceReconn = makeSocket('p-Alice-2');
  gm.addPlayer(aliceReconn, 'Alice', '🎮', 'p-Alice');
  assert.ok(
    aliceReconn.emitted.some((e) => e.event === EVENTS.GAME_CATEGORY_PICK),
    'Reconnecting player during Switchagories pick must re-receive GAME_CATEGORY_PICK'
  );
});

test('Wedge Wars UX #5 & #6 & #7 & #8: Grab Bag reveals missed answers, Close Call sends rankPicked, Free Text gives 10s reveal & extends on override, Wedge Pick lists pending players', async (t) => {
  const { broadcasts, gm, sockets } = makeHarness(['Alice', 'Bob']);
  t.after(() => gm.returnToLobby());

  await gm.startGame({ totalRounds: 1, testMode: true });

  // Close Call rankPicked in GAME_ANSWER_RESULT
  gm.questions = {
    rounds: [{
      roundType: 'closeCall',
      category: 'geo',
      questions: [{ question: 'Best?', rankedAnswers: ['Best', 'Good', 'Okay', 'Meh', 'Low'], category: 'geo' }],
    }],
  };
  gm.currentRound = 0;
  gm.currentQuestionIndex = 0;
  gm.startQuestion();
  sockets.get('p-Alice').emitted.length = 0;
  await gm.submitAnswer('p-Alice', 0, Date.now());
  await gm.submitAnswer('p-Bob', 0, Date.now());
  const aliceRes = sockets.get('p-Alice').emitted.find((e) => e.event === EVENTS.GAME_ANSWER_RESULT);
  assert.ok(aliceRes && aliceRes.data.roundType === 'closeCall' && typeof aliceRes.data.rankPicked === 'number', 'Close Call must send rankPicked & roundType to player');

  // Free Text 10s reveal + override extends timer & sends explanation + correctAnswer
  gm.questions = {
    rounds: [{
      roundType: 'freeText',
      category: 'sci',
      questions: [{ question: 'H2O?', answer: 'Water', acceptableAnswers: ['water'], category: 'sci' }],
    }],
  };
  gm.currentRound = 0;
  gm.currentQuestionIndex = 0;
  gm.startQuestion();
  broadcasts.length = 0;
  await gm.submitAnswer('p-Alice', 'Water', Date.now());
  await gm.submitAnswer('p-Bob', '', Date.now());
  const revealEv = broadcasts.find((b) => b.event === EVENTS.GAME_ANSWER_REVEAL);
  assert.equal(revealEv.data.autoAdvanceMs, 10000, 'Free Text reveal should grant 10s for review & overrides');

  sockets.get('p-Bob').emitted.length = 0;
  gm.overrideVerdict('p-Bob', true);
  const bobOverride = sockets.get('p-Bob').emitted.find((e) => e.event === EVENTS.GAME_ANSWER_RESULT && e.data.override);
  assert.ok(bobOverride && bobOverride.data.correctAnswer && bobOverride.data.llmExplanation, 'Override result must include correctAnswer and explanation');

  // Grab Bag boardComplete reveals missed correct indices
  gm.questions = {
    rounds: [{
      roundType: 'grabBag',
      category: 'ent',
      questions: [{ question: 'Pick evens', allOptions: ['0', '1', '2', '3'], correctIndices: [0, 2], category: 'ent' }],
    }],
  };
  gm.currentRound = 0;
  gm.currentQuestionIndex = 0;
  gm.startQuestion();
  broadcasts.length = 0;
  const firstTurnId = gm.grabBagState.turnOrder[0];
  const secondTurnId = gm.grabBagState.turnOrder[1];
  gm.submitGrabBagPick(firstTurnId, 1); // wrong -> eliminated
  gm.submitGrabBagPick(secondTurnId, 3); // wrong -> all eliminated -> boardComplete
  const boardCompleteEv = broadcasts.find((b) => b.event === EVENTS.GAME_GRAB_BAG_PICK && b.data.boardComplete);
  assert.ok(boardCompleteEv && Array.isArray(boardCompleteEv.data.correctIndices), 'Grab Bag must emit boardComplete with correctIndices');

  // Round results pendingWedgePlayers
  gm.players.get('p-Alice').score = 1000;
  gm.hostSocket.emitted.length = 0;
  gm.endRound();
  const rr = gm.hostSocket.emitted.find((e) => e.event === EVENTS.GAME_ROUND_RESULTS);
  assert.ok(rr && Array.isArray(rr.data.pendingWedgePlayers) && rr.data.pendingWedgePlayers.length > 0, 'Round results must list pendingWedgePlayers for TV banner');
});

test('Wedge Wars UX #4/#6/#10/#11: UI includes phone Endgame screen, Close Call A-E & ladder, Switchagories non-autosubmit, and TV banners', () => {
  const playerHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'player', 'index.html'), 'utf8');
  const playerJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'player', 'player.js'), 'utf8');
  const hostHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'host', 'index.html'), 'utf8');
  const hostJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'host', 'host.js'), 'utf8');

  assert.ok(playerHtml.includes('id="endgame"'), 'Player HTML must have Endgame screen');
  assert.ok(playerHtml.includes('id="questionPhoneBanner"'), 'Player HTML must have contextual question banner');
  assert.ok(playerHtml.includes('id="resultExplanation"'), 'Player HTML must have Free Text AI explanation element');
  assert.ok(playerJs.includes('socket.on(EVENTS.GAME_ENDGAME'), 'player.js must listen for GAME_ENDGAME');
  assert.ok(playerJs.includes('startTimer(data.timerSeconds, false)'), 'Switchagories category pick must disable auto-submit');

  assert.ok(hostHtml.includes('id="questionStatusBanner"'), 'Host HTML must have contextual questionStatusBanner');
  assert.ok(hostHtml.includes('id="closeCallRankLadder"'), 'Host HTML must have Close Call rank ladder');
  assert.ok(hostHtml.includes('id="wedgePickBanner"'), 'Host HTML must have Wedge Pick waiting banner');
  assert.ok(hostJs.includes('socket.on(EVENTS.GAME_STEAL_OPPORTUNITY'), 'host.js must listen for GAME_STEAL_OPPORTUNITY');
  assert.ok(hostJs.includes('animateWedgeEarn(freshPie'), 'host.js must live-update Wedge Pie when GAME_WEDGE_AWARDED fires');
});

test('Wedge Wars difficulty levels & 2x2 MC layout: 5 distinct levels with kid/family safety and non-overlapping MC grid', () => {
  const hostHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'host', 'index.html'), 'utf8');
  const hostCss = fs.readFileSync(path.join(__dirname, '..', 'public', 'host', 'host.css'), 'utf8');

  for (const lvl of ['kids', 'family', 'standard', 'hard', 'expert']) {
    assert.ok(hostHtml.includes(`data-value="${lvl}"`), `Host UI must offer ${lvl} difficulty`);
  }
  const descs = ['kids', 'family', 'standard', 'hard', 'expert'].map((l) => geminiClient.getDifficultyDescription(l));
  assert.equal(new Set(descs).size, 5, 'All 5 difficulty levels must have distinct LLM prompt descriptions');

  const kidsSafety = geminiClient.getSafetySettings('kids');
  const familySafety = geminiClient.getSafetySettings('family');
  assert.deepEqual(kidsSafety, familySafety, 'Kids difficulty must apply strict family-level safety settings');

  assert.ok(
    hostCss.includes('grid-template-columns: repeat(2, minmax(0, 1fr))'),
    'TV MC options must use a 2x2 grid to prevent vertical overlap with question text and player row'
  );
  assert.ok(hostHtml.includes('id="soundToggleBtn"'), 'Host TV must include Sound toggle/test button for AirPlay');

  // Grab Bag deterministic assembly from separate correctOptions + decoyOptions
  const correctList = ['France', 'Italy', 'Spain', 'Germany', 'Poland', 'Greece', 'Sweden', 'Norway'];
  const decoyList = ['Brazil', 'Japan', 'Egypt', 'Canada', 'India', 'Peru', 'Kenya', 'Chile'];
  const assembled = geminiClient.assembleGrabBagQuestion({
    question: 'Which of these are European countries?',
    correctOptions: correctList,
    decoyOptions: decoyList,
    category: 'Geography',
  });
  assert.equal(assembled.allOptions.length, 16);
  assert.equal(assembled.correctIndices.length, 8);
  const pickedCorrect = assembled.correctIndices.map((idx) => assembled.allOptions[idx]).sort();
  assert.deepEqual(pickedCorrect, correctList.slice().sort(), 'Server-computed correctIndices must match exact correctOptions 100%');
});

test('Wedge Wars 2-player playtest fixes: Answer Reveal uses question category, pendingWedges re-delivers on next endRound, and Close Call ladder matches scoring.js', async (t) => {
  const { broadcasts, gm, sockets } = makeHarness(['Alice', 'Bob']);
  t.after(() => gm.returnToLobby());

  await gm.startGame({ totalRounds: 2, testMode: true });
  gm.questions = {
    rounds: [
      {
        roundType: 'standard',
        category: 'ent', // deliberately different from questionData.category
        questions: [{ question: 'Red planet?', options: ['Venus', 'Mars', 'Jupiter', 'Saturn'], correctIndex: 1, category: 'Science & Nature' }],
      },
      {
        roundType: 'standard',
        category: 'hist',
        questions: [{ question: '2+2?', options: ['3', '4', '5', '6'], correctIndex: 1, category: 'Science & Nature' }],
      },
    ],
  };
  gm.currentRound = 0;
  gm.currentQuestionIndex = 0;
  broadcasts.length = 0;
  gm.startQuestion();
  await gm.submitAnswer('p-Alice', 1, Date.now());
  await gm.submitAnswer('p-Bob', 0, Date.now());
  const reveal = broadcasts.find((b) => b.event === EVENTS.GAME_ANSWER_REVEAL);
  assert.equal(reveal.data.category, 'sci', 'Answer Reveal must use normalized questionData.category over mismatched roundData.category');

  // Pending wedge re-delivery across rounds if player did not pick earlier
  gm.players.get('p-Alice').score = 1000;
  sockets.get('p-Alice').emitted.length = 0;
  gm.endRound();
  assert.equal(
    sockets.get('p-Alice').emitted.filter((e) => e.event === EVENTS.GAME_WEDGE_PICK).length,
    1,
    'Round 1 endRound emits GAME_WEDGE_PICK'
  );
  // Simulate skipping to Round 2 without Alice picking, then ending Round 2
  sockets.get('p-Alice').emitted.length = 0;
  gm.endRound();
  assert.equal(
    sockets.get('p-Alice').emitted.filter((e) => e.event === EVENTS.GAME_WEDGE_PICK).length,
    1,
    'Subsequent endRound must re-emit GAME_WEDGE_PICK while pendingWedges > 0'
  );

  const hostJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'host', 'host.js'), 'utf8');
  assert.ok(hostJs.includes('[200, 150, 100, 50, 25]'), 'Close Call TV ladder must match scoring.js point tiers');
  assert.ok(hostJs.includes('Confetti.clear()'), 'Host must clear leftover confetti when leaving Game Over');
});
