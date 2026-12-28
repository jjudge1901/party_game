'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const hybridJudge = require('../server/engine/hybridJudge');
const jeopardy = require('../public/shared/games/jeopardy');
const { createRoomManager } = require('../server/engine/roomManager');

const PACK_PATH = path.join(__dirname, '..', 'data', 'jeopardyPack.json');
const JEOPARDY_PACK = JSON.parse(fs.readFileSync(PACK_PATH, 'utf8'));

function makeSeats() {
  return [
    { seatId: 's1', name: 'Maya', emoji: '🦊', tier: 'family_k5' },
    { seatId: 's2', name: 'Leo', emoji: '🚀', tier: 'adult_standard' },
    { seatId: 's3', name: 'Sam', emoji: '🦉', tier: 'family_5_12' },
  ];
}

function makeMockNamespace() {
  const sockets = new Map();
  const emitted = [];
  function createSocket(id) {
    const sock = {
      id,
      events: [],
      rooms: new Set(),
      join(r) { this.rooms.add(r); },
      leave(r) { this.rooms.delete(r); },
      emit(event, payload) {
        this.events.push({ event, payload });
        emitted.push({ socketId: id, event, payload });
      },
    };
    sockets.set(id, sock);
    return sock;
  }
  return { sockets, emitted, createSocket };
}

test('T5 HybridJudge: Stage 1 normalization and Stage 2 phonetic + kid-typo Levenshtein resolve locally in 0 tokens', () => {
  // Stage 1: quiz prefix + leading article + number word
  const r1 = hybridJudge.judgeAnswerLocal({
    answer: 'The Great Red Spot',
    acceptableAnswers: ['Great Red Spot', 'Red Spot'],
    playerAnswer: 'What is the great red spot?',
    tier: 'adult_standard',
  });
  assert.equal(r1.correct, true);
  assert.equal(r1.stage, 1);

  // Stage 2: kid phonetic & typo tolerance
  const r2 = hybridJudge.judgeAnswerLocal({
    answer: 'Cheetah',
    acceptableAnswers: ['Cheetah'],
    playerAnswer: 'cheeta',
    tier: 'family_k5',
  });
  assert.equal(r2.correct, true);
  assert.equal(r2.stage, 2);

  const r3 = hybridJudge.judgeAnswerLocal({
    answer: 'Kangaroo',
    acceptableAnswers: ['Kangaroo'],
    playerAnswer: 'kangarou',
    tier: 'family_k5',
  });
  assert.equal(r3.correct, true);
  assert.equal(r3.stage, 2);

  // Clearly wrong answer rejected
  const r4 = hybridJudge.judgeAnswerLocal({
    answer: 'Saturn',
    acceptableAnswers: ['Saturn'],
    playerAnswer: 'Mars',
    tier: 'family_k5',
  });
  assert.equal(r4.correct, false);
});

test('T5 Buzzer Blitz reducer: eyes-up buzzOpenAt gating, 400ms early-tap lockout, and zero answer leaks on public/private channels', () => {
  const board = JEOPARDY_PACK.boards[0];
  let state = jeopardy.createInitialState({
    seats: makeSeats(),
    board,
    topology: 'living_room',
    tier: 'family_5_12',
    readWindowMs: 2000,
    now: 10000,
  });

  // Controller picks Wild Animals $100 (non-Double-J)
  state = jeopardy.applyAction(state, { type: 'SELECT_CLUE', seatId: 's1', categoryIndex: 0, clueIndex: 0 }, 10100);
  assert.equal(state.phase, jeopardy.PHASES.CLUE_READING);
  assert.equal(state.buzzOpenAt, 12100);

  // Security check: publicBoardState, privatePlayerState, and mcControlState NEVER leak the unrevealed answer before ANSWER_JUDGE/CLUE_REVEAL
  const pubReading = jeopardy.projectPublic(state);
  const privReading = jeopardy.projectPrivate(state, 's1');
  const mcReading = jeopardy.projectMc(state);
  assert.equal(pubReading.activeClue.revealedAnswer, null);
  assert.equal(mcReading.activeClueAnswer, null);
  assert.equal(JSON.stringify(pubReading).includes('Giant Panda'), false);
  assert.equal(JSON.stringify(privReading).includes('Giant Panda'), false);
  assert.equal(JSON.stringify(mcReading).includes('Giant Panda'), false);

  // Early tap at 11900 triggers 400ms lockout until 12300
  state = jeopardy.applyAction(state, { type: 'BUZZ', seatId: 's1' }, 11900);
  assert.equal(state.phase, jeopardy.PHASES.CLUE_READING);
  assert.equal(state.buzzLockouts.s1, 12300);

  // Timer expires at 12100 -> BUZZ_OPEN
  state = jeopardy.applyAction(state, { type: 'TIMER_EXPIRED' }, 12100);
  assert.equal(state.phase, jeopardy.PHASES.BUZZ_OPEN);
  assert.ok(state.buzzNonce);

  // s1 is still locked out at 12200 -> ignored
  state = jeopardy.applyAction(state, { type: 'BUZZ', seatId: 's1', nonce: state.buzzNonce }, 12200);
  assert.equal(state.phase, jeopardy.PHASES.BUZZ_OPEN);

  // s2 buzzes cleanly at 12250 -> wins buzz
  state = jeopardy.applyAction(state, { type: 'BUZZ', seatId: 's2', nonce: state.buzzNonce }, 12250);
  assert.equal(state.phase, jeopardy.PHASES.ANSWER_PENDING);
  assert.equal(state.buzzedSeatId, 's2');

  // Non-answering players in living_room see LOOK_UP
  assert.equal(jeopardy.projectPrivate(state, 's1').screenMode, 'LOOK_UP');
  assert.equal(jeopardy.projectPrivate(state, 's2').screenMode, 'ANSWER_INPUT');
  assert.equal(jeopardy.projectMc(state).canJudge, false);

  // s2 submits answer -> ANSWER_JUDGE reveals answer on TV and enables Host/group judge controls
  state = jeopardy.applyAction(state, { type: 'SUBMIT_ANSWER', seatId: 's2', text: 'Giant Panda' }, 12800);
  assert.equal(state.phase, jeopardy.PHASES.ANSWER_JUDGE);
  assert.equal(jeopardy.projectPublic(state).activeClue.revealedAnswer, 'Giant Panda');
  assert.equal(jeopardy.projectMc(state).canJudge, true);

  // Host/group judges Correct -> s2 gets +100 and takes board control
  state = jeopardy.applyAction(state, { type: 'JUDGE_ANSWER', correct: true }, 13000);
  assert.equal(state.phase, jeopardy.PHASES.CLUE_REVEAL);
  assert.equal(state.scores.s2, 100);
  assert.equal(state.controlSeatId, 's2');
  assert.equal(jeopardy.projectPublic(state).activeClue.revealedAnswer, 'Giant Panda');
});

test('T5 Buzzer Blitz reducer: Double J wager ("Wager up!"), lifelines (Hints + Phone-a-Friend +50% helper bonus), and hybridJudge auto-judge', () => {
  const board = JEOPARDY_PACK.boards[0];
  let state = jeopardy.createInitialState({
    seats: makeSeats(),
    board,
    mode: 'auto_judge',
    topology: 'living_room',
    tier: 'family_k5',
    now: 20000,
  });

  // Space Explorers clue index 3 is isDailyDouble: true (value 400, answer: The Great Red Spot)
  state = jeopardy.applyAction(state, { type: 'SELECT_CLUE', seatId: 's1', categoryIndex: 1, clueIndex: 3 }, 20100);
  assert.equal(state.phase, jeopardy.PHASES.DOUBLE_J_WAGER);

  const pubWager = jeopardy.projectPublic(state);
  assert.equal(pubWager.activeClue.isDoubleJ, true);
  assert.equal(pubWager.activeClue.doubleJCallout, 'Wager up!');
  assert.equal(pubWager.activeClue.clue, null); // Clue hidden until wager locked

  // Controller submits wager of 350
  state = jeopardy.applyAction(state, { type: 'SUBMIT_WAGER', seatId: 's1', amount: 350 }, 20200);
  assert.equal(state.phase, jeopardy.PHASES.ANSWER_PENDING);
  assert.equal(state.activeWager, 350);
  assert.equal(state.buzzedSeatId, 's1');

  // Use Hint 1 (zero point tax) + Phone-a-Friend with s3
  const hintsBefore = state.lifelines.s1.hints;
  state = jeopardy.applyAction(state, { type: 'USE_HINT', seatId: 's1' }, 20300);
  assert.equal(state.revealedHints.length, 1);
  assert.equal(state.lifelines.s1.hints, hintsBefore - 1);

  state = jeopardy.applyAction(state, { type: 'PHONE_A_FRIEND', seatId: 's1', helperSeatId: 's3' }, 20400);
  assert.equal(state.activeConsult.helperSeatId, 's3');

  // Submit kid-typed answer -> hybridJudge auto-judges correct and awards +350 to s1 and +175 (+50%) to helper s3
  state = jeopardy.applyAction(state, { type: 'SUBMIT_ANSWER', seatId: 's1', text: 'red spot' }, 20500);
  assert.equal(state.phase, jeopardy.PHASES.CLUE_REVEAL);
  assert.equal(state.scores.s1, 350);
  assert.equal(state.scores.s3, 175);
});

test('T5 Buzzer Blitz reducer: wrong answer deducts points and reopens buzzers for other players until exhausted', () => {
  const board = JEOPARDY_PACK.boards[0];
  let state = jeopardy.createInitialState({
    seats: makeSeats().slice(0, 2),
    board,
    readWindowMs: 0,
    now: 30000,
  });

  state = jeopardy.applyAction(state, { type: 'SELECT_CLUE', seatId: 's1', categoryIndex: 0, clueIndex: 1 }, 30100);
  assert.equal(state.phase, jeopardy.PHASES.BUZZ_OPEN);

  state = jeopardy.applyAction(state, { type: 'BUZZ', seatId: 's1', nonce: state.buzzNonce }, 30200);
  state = jeopardy.applyAction(state, { type: 'SUBMIT_ANSWER', seatId: 's1', text: 'wrong guess' }, 30250);
  assert.equal(state.phase, jeopardy.PHASES.ANSWER_JUDGE);
  state = jeopardy.applyAction(state, { type: 'JUDGE_ANSWER', correct: false }, 30300);
  assert.equal(state.scores.s1, -200);
  assert.equal(state.phase, jeopardy.PHASES.BUZZ_OPEN);

  // s1 cannot buzz again on same clue
  state = jeopardy.applyAction(state, { type: 'BUZZ', seatId: 's1' }, 30400);
  assert.equal(state.phase, jeopardy.PHASES.BUZZ_OPEN);

  // s2 buzzes and misses -> all seats attempted -> CLUE_REVEAL
  state = jeopardy.applyAction(state, { type: 'BUZZ', seatId: 's2', nonce: state.buzzNonce }, 30500);
  state = jeopardy.applyAction(state, { type: 'TIMER_EXPIRED' }, 30550);
  assert.equal(state.phase, jeopardy.PHASES.ANSWER_JUDGE);
  state = jeopardy.applyAction(state, { type: 'JUDGE_ANSWER', correct: false }, 30600);
  assert.equal(state.scores.s2, -200);
  assert.equal(state.phase, jeopardy.PHASES.CLUE_REVEAL);
});

test('T5 RoomManager integration: creates Buzzer Blitz room, enforces 3-channel separation, and supports Host MC Judge + player buzz', () => {
  const ns = makeMockNamespace();
  const rm = createRoomManager({ namespace: ns });
  const hostSock = ns.createSocket('host-1');
  const p1Sock = ns.createSocket('p1');
  const p2Sock = ns.createSocket('p2');

  const created = rm.createRoom({
    hostSocket: hostSock,
    hostUser: { id: 1, username: 'Dad' },
    gameId: 'jeopardy',
    topology: 'living_room',
    tier: 'family_5_12',
    modifier: 'classic',
    totalRounds: 3,
  });
  assert.equal(created.ok, true);
  const code = created.room.code;

  const j1 = rm.joinRoom({ socket: p1Sock, roomCode: code, name: 'Maya', emoji: '🦊', tier: 'family_k5' });
  const j2 = rm.joinRoom({ socket: p2Sock, roomCode: code, name: 'Leo', emoji: '🚀', tier: 'adult_standard' });
  assert.equal(j1.ok, true);
  assert.equal(j2.ok, true);

  const started = rm.startGame({ socketId: hostSock.id, roomCode: code });
  assert.equal(started.ok, true);
  assert.equal(started.room.gameState.gameId, 'jeopardy');
  assert.equal(started.room.gameState.phase, jeopardy.PHASES.BOARD_SELECT);

  // Host selects clue 0,0 -> CLUE_READING -> Host opens buzzers -> p1 buzzes & submits -> Host/group judges Correct
  assert.equal(rm.applyHostAction({ socketId: hostSock.id, roomCode: code, action: { type: 'SELECT_CLUE', categoryIndex: 0, clueIndex: 0 } }).ok, true);
  assert.equal(rm.applyHostAction({ socketId: hostSock.id, roomCode: code, action: { type: 'OPEN_BUZZ' } }).ok, true);

  const mcBeforeJudge = rm.buildMcState(started.room);
  const pubBeforeJudge = rm.buildPublicState(started.room);
  assert.equal(mcBeforeJudge.game.activeClueAnswer, null);
  assert.equal(pubBeforeJudge.game.activeClue.revealedAnswer, null);

  assert.equal(rm.applyPlayerAction({ socketId: p1Sock.id, roomCode: code, action: { type: 'BUZZ', nonce: started.room.gameState.buzzNonce } }).ok, true);
  assert.equal(rm.applyPlayerAction({ socketId: p1Sock.id, roomCode: code, action: { type: 'SUBMIT_ANSWER', text: 'Giant Panda' } }).ok, true);
  assert.equal(started.room.gameState.phase, jeopardy.PHASES.ANSWER_JUDGE);
  assert.equal(rm.buildPublicState(started.room).game.activeClue.revealedAnswer, started.room.gameState.board.categories[0].clues[0].answer);
  assert.equal(rm.applyHostAction({ socketId: hostSock.id, roomCode: code, action: { type: 'JUDGE_ANSWER', correct: true } }).ok, true);

  assert.equal(started.room.gameState.phase, jeopardy.PHASES.CLUE_REVEAL);
  assert.equal(started.room.gameState.scores[j1.seat.seatId], 100);
});

test('T5 edge cases: lockout holds during CLUE_READING jitter, contraction judging, 2-hint cap, and GAME_OVER at clueLimit', () => {
  // Contraction quiz prefix ("What's ...")
  const contraction = hybridJudge.judgeAnswerLocal({
    answer: 'The Great Red Spot',
    acceptableAnswers: ['Great Red Spot'],
    playerAnswer: "What's the Great Red Spot?",
    tier: 'adult_standard',
  });
  assert.equal(contraction.correct, true);
  assert.equal(contraction.stage, 1);

  const board = JEOPARDY_PACK.boards[0];
  let state = jeopardy.createInitialState({
    seats: makeSeats().slice(0, 2),
    board,
    clueLimit: 1,
    readWindowMs: 1000,
    now: 50000,
  });

  state = jeopardy.applyAction(state, { type: 'SELECT_CLUE', seatId: 's1', categoryIndex: 0, clueIndex: 0 }, 50000);
  // s1 taps early at 50900 -> locked out until 51300
  state = jeopardy.applyAction(state, { type: 'BUZZ', seatId: 's1' }, 50900);
  assert.equal(state.buzzLockouts.s1, 51300);

  // s1 taps again at 51050 (past buzzOpenAt=51000, before TIMER_EXPIRED, STILL locked out!) -> opens buzzers, does NOT award buzz to s1
  state = jeopardy.applyAction(state, { type: 'BUZZ', seatId: 's1' }, 51050);
  assert.equal(state.phase, jeopardy.PHASES.BUZZ_OPEN);
  assert.equal(state.buzzedSeatId, null);

  // s2 buzzes cleanly at 51060 -> wins buzz
  state = jeopardy.applyAction(state, { type: 'BUZZ', seatId: 's2', nonce: state.buzzNonce }, 51060);
  assert.equal(state.phase, jeopardy.PHASES.ANSWER_PENDING);
  assert.equal(state.buzzedSeatId, 's2');

  // Give s2 3 hints to verify 2-hint cap per clue
  state.lifelines.s2.hints = 3;
  state = jeopardy.applyAction(state, { type: 'USE_HINT', seatId: 's2' }, 51100);
  state = jeopardy.applyAction(state, { type: 'USE_HINT', seatId: 's2' }, 51110);
  state = jeopardy.applyAction(state, { type: 'USE_HINT', seatId: 's2' }, 51120);
  assert.equal(state.revealedHints.length, 2);
  assert.equal(state.lifelines.s2.hints, 1);

  // Submit answer -> ANSWER_JUDGE -> Judge correct -> CLUE_REVEAL -> RETURN_TO_BOARD hits clueLimit=1 -> GAME_OVER
  state = jeopardy.applyAction(state, { type: 'SUBMIT_ANSWER', seatId: 's2', text: 'Giant Panda' }, 51150);
  assert.equal(state.phase, jeopardy.PHASES.ANSWER_JUDGE);
  state = jeopardy.applyAction(state, { type: 'JUDGE_ANSWER', correct: true }, 51200);
  assert.equal(state.phase, jeopardy.PHASES.CLUE_REVEAL);
  state = jeopardy.applyAction(state, { type: 'RETURN_TO_BOARD' }, 51300);
  assert.equal(state.phase, jeopardy.PHASES.GAME_OVER);
});
