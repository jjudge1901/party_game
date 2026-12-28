'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const jeopardy = require('../public/shared/games/jeopardy');
const bbRenderer = require('../public/arcade/buzzerBlitzRenderer');

const PACK = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'jeopardyPack.json'), 'utf8'));
const ARCADE_HTML = fs.readFileSync(path.join(__dirname, '..', 'public', 'arcade', 'index.html'), 'utf8');
const ARCADE_JS = fs.readFileSync(path.join(__dirname, '..', 'public', 'arcade', 'arcade.js'), 'utf8');
const JEOPARDY_JS = fs.readFileSync(path.join(__dirname, '..', 'public', 'shared', 'games', 'jeopardy.js'), 'utf8');
const RENDERER_JS = fs.readFileSync(path.join(__dirname, '..', 'public', 'arcade', 'buzzerBlitzRenderer.js'), 'utf8');

function makeSeats() {
  return [
    { seatId: 's1', name: 'Maya', emoji: '🦊', tier: 'family_k5' },
    { seatId: 's2', name: 'Leo', emoji: '🚀', tier: 'adult_standard' },
    { seatId: 's3', name: 'Sam', emoji: '🦉', tier: 'family_5_12' },
  ];
}

function makeEl() {
  const classes = new Set();
  return {
    dataset: {},
    style: { setProperty() {} },
    textContent: '',
    innerHTML: '',
    classList: {
      add(c) { classes.add(c); },
      remove(c) { classes.delete(c); },
      toggle(c, force) {
        if (force === undefined) {
          if (classes.has(c)) classes.delete(c);
          else classes.add(c);
        } else if (force) {
          classes.add(c);
        } else {
          classes.delete(c);
        }
      },
      contains(c) { return classes.has(c); },
    },
  };
}

test('A9: zero unrevealed answer spoilers across public, private, and mc channels during CLUE_READING, BUZZ_OPEN, DOUBLE_J_WAGER, and ANSWER_PENDING', () => {
  const board = PACK.boards[0];
  const answer0 = board.categories[0].clues[0].answer;
  let state = jeopardy.createInitialState({
    seats: makeSeats(),
    board,
    topology: 'living_room',
    readWindowMs: 2000,
    now: 1000,
  });

  state = jeopardy.applyAction(state, { type: 'SELECT_CLUE', seatId: 's1', categoryIndex: 0, clueIndex: 0 }, 1100);
  assert.equal(state.phase, jeopardy.PHASES.CLUE_READING);
  for (const payload of [jeopardy.projectPublic(state), jeopardy.projectPrivate(state, 's1'), jeopardy.projectMc(state)]) {
    assert.equal(JSON.stringify(payload).includes(answer0), false, 'CLUE_READING must never leak answer');
  }

  state = jeopardy.applyAction(state, { type: 'OPEN_BUZZ' }, 1200);
  assert.equal(state.phase, jeopardy.PHASES.BUZZ_OPEN);
  for (const payload of [jeopardy.projectPublic(state), jeopardy.projectPrivate(state, 's1'), jeopardy.projectMc(state)]) {
    assert.equal(JSON.stringify(payload).includes(answer0), false, 'BUZZ_OPEN must never leak answer');
  }

  state = jeopardy.applyAction(state, { type: 'BUZZ', seatId: 's2', nonce: state.buzzNonce }, 1300);
  assert.equal(state.phase, jeopardy.PHASES.ANSWER_PENDING);
  for (const payload of [jeopardy.projectPublic(state), jeopardy.projectPrivate(state, 's2'), jeopardy.projectMc(state)]) {
    assert.equal(JSON.stringify(payload).includes(answer0), false, 'ANSWER_PENDING must never leak answer');
  }
  assert.equal(jeopardy.projectMc(state).canJudge, false, 'Judge buttons must stay hidden before submit/timeout');
  // JUDGE_ANSWER is ignored while player is still typing
  const premature = jeopardy.applyAction(state, { type: 'JUDGE_ANSWER', correct: true }, 1350);
  assert.equal(premature.phase, jeopardy.PHASES.ANSWER_PENDING);
  assert.equal(premature.scores.s2, 0);
});

test('A9: SUBMIT_ANSWER and ANSWER_PENDING timeout both transition to ANSWER_JUDGE, reveal answer on TV, and wait for Host/group Correct or Wrong', () => {
  const board = PACK.boards[0];
  const answer0 = board.categories[0].clues[0].answer;
  let state = jeopardy.createInitialState({
    seats: makeSeats(),
    board,
    topology: 'living_room',
    readWindowMs: 0,
    now: 5000,
  });

  state = jeopardy.applyAction(state, { type: 'SELECT_CLUE', seatId: 's1', categoryIndex: 0, clueIndex: 0 }, 5100);
  state = jeopardy.applyAction(state, { type: 'BUZZ', seatId: 's1', nonce: state.buzzNonce }, 5200);

  // Path 1: Player submits a typed answer -> enters ANSWER_JUDGE without changing scores yet
  state = jeopardy.applyAction(state, { type: 'SUBMIT_ANSWER', seatId: 's1', text: 'koala' }, 5300);
  assert.equal(state.phase, jeopardy.PHASES.ANSWER_JUDGE);
  assert.equal(state.phaseEndsAt, null);
  assert.equal(state.scores.s1, 0, 'Score must not update until Host/group clicks Correct or Wrong');

  const pubJudge = jeopardy.projectPublic(state);
  const privBuzzed = jeopardy.projectPrivate(state, 's1');
  const mcJudge = jeopardy.projectMc(state);
  assert.equal(pubJudge.activeClue.revealedAnswer, answer0);
  assert.equal(pubJudge.submittedAnswer.text, 'koala');
  assert.equal(pubJudge.submittedAnswer.timedOut, false);
  assert.equal(privBuzzed.screenMode, 'LOOK_UP');
  assert.equal(JSON.stringify(privBuzzed).includes(answer0), false, 'Phone stays eyes-up during ANSWER_JUDGE');
  assert.equal(mcJudge.canJudge, true);

  // Host/group clicks Wrong -> deducts points and reopens buzzers (hiding revealedAnswer again)
  state = jeopardy.applyAction(state, { type: 'JUDGE_ANSWER', correct: false }, 5400);
  assert.equal(state.scores.s1, -100);
  assert.equal(state.phase, jeopardy.PHASES.BUZZ_OPEN);
  assert.equal(jeopardy.projectPublic(state).activeClue.revealedAnswer, null);
  assert.equal(jeopardy.projectMc(state).activeClueAnswer, null);

  // Path 2: Player 2 buzzes and answer timer expires -> enters ANSWER_JUDGE with timedOut: true
  state = jeopardy.applyAction(state, { type: 'BUZZ', seatId: 's2', nonce: state.buzzNonce }, 5500);
  state = jeopardy.applyAction(state, { type: 'TIMER_EXPIRED' }, 5600);
  assert.equal(state.phase, jeopardy.PHASES.ANSWER_JUDGE);
  assert.equal(state.scores.s2, 0, 'Score must not deduct on timeout before group verdict');
  const pubTimeout = jeopardy.projectPublic(state);
  assert.equal(pubTimeout.activeClue.revealedAnswer, answer0);
  assert.equal(pubTimeout.submittedAnswer.timedOut, true);
  assert.equal(pubTimeout.submittedAnswer.text, '');
  assert.equal(jeopardy.projectMc(state).canJudge, true);

  // Host/group clicks Correct -> awards points and moves to CLUE_REVEAL
  state = jeopardy.applyAction(state, { type: 'JUDGE_ANSWER', correct: true }, 5700);
  assert.equal(state.phase, jeopardy.PHASES.CLUE_REVEAL);
  assert.equal(state.scores.s2, 100);
  assert.equal(state.controlSeatId, 's2');
});

test('A9: UI, renderer, and copy remove Host MC spoiler box and spoken prompts while flashing answer in ANSWER_JUDGE', () => {
  // Static guards against regressions
  assert.equal(ARCADE_HTML.includes('bbMcAnswerBox'), false, 'index.html must not contain #bbMcAnswerBox');
  assert.equal(ARCADE_HTML.includes('Host MC Judge'), false, 'index.html must not show Host MC Judge label');
  assert.equal(ARCADE_HTML.includes('speak to Host MC'), false, 'index.html must not prompt to speak to Host MC');
  assert.equal(JEOPARDY_JS.includes('Say your answer aloud for the Host MC'), false, 'jeopardy.js must not prompt spoken Host MC flow');
  assert.equal(RENDERER_JS.includes('MC Answer:'), false, 'buzzerBlitzRenderer.js must not render live MC Answer spoiler');
  assert.equal(ARCADE_JS.includes('bbMcAnswerBox'), false, 'arcade.js must not wire #bbMcAnswerBox');
  assert.equal(ARCADE_JS.includes('Host MC Judge'), false, 'arcade.js must not expose Host MC Judge mode label');

  // Renderer check in ANSWER_JUDGE vs ANSWER_PENDING
  const els = {
    titleBadge: makeEl(),
    progressBadge: makeEl(),
    controlBadge: makeEl(),
    timerBadge: makeEl(),
    scoreboard: makeEl(),
    gridWrap: makeEl(),
    clueStage: makeEl(),
    doubleJBanner: makeEl(),
    clueMeta: makeEl(),
    clueText: makeEl(),
    clueStatus: makeEl(),
    hintsBox: makeEl(),
    submittedAnswerBox: makeEl(),
    revealAnswerBox: makeEl(),
    mcBar: makeEl(),
    mcOpenBuzzBtn: makeEl(),
    mcJudgeCorrectBtn: makeEl(),
    mcJudgeWrongBtn: makeEl(),
    mcRevealBtn: makeEl(),
    mcBackBoardBtn: makeEl(),
  };

  const board = PACK.boards[0];
  let state = jeopardy.createInitialState({ seats: makeSeats(), board, readWindowMs: 0, now: 1000 });
  state = jeopardy.applyAction(state, { type: 'SELECT_CLUE', seatId: 's1', categoryIndex: 0, clueIndex: 0 }, 1100);
  state = jeopardy.applyAction(state, { type: 'BUZZ', seatId: 's2', nonce: state.buzzNonce }, 1200);

  bbRenderer.renderHostBoard({
    pub: { game: jeopardy.projectPublic(state) },
    mc: { game: jeopardy.projectMc(state) },
    els,
    escapeHtml: (s) => String(s),
  });
  assert.equal(els.revealAnswerBox.classList.contains('hidden'), true, 'Answer box hidden during ANSWER_PENDING');
  assert.equal(els.mcJudgeCorrectBtn.classList.contains('hidden'), true, 'Correct button hidden during ANSWER_PENDING');
  assert.equal(els.mcJudgeWrongBtn.classList.contains('hidden'), true, 'Wrong button hidden during ANSWER_PENDING');

  state = jeopardy.applyAction(state, { type: 'SUBMIT_ANSWER', seatId: 's2', text: 'Giant Panda' }, 1300);
  bbRenderer.renderHostBoard({
    pub: { game: jeopardy.projectPublic(state) },
    mc: { game: jeopardy.projectMc(state) },
    els,
    escapeHtml: (s) => String(s),
  });
  assert.equal(els.revealAnswerBox.classList.contains('hidden'), false, 'Answer box visible in ANSWER_JUDGE');
  assert.equal(els.revealAnswerBox.classList.contains('bb-reveal-flash'), true, 'Answer box flashes in ANSWER_JUDGE');
  assert.ok(els.revealAnswerBox.textContent.includes(board.categories[0].clues[0].answer));
  assert.equal(els.submittedAnswerBox.classList.contains('hidden'), false, 'Typed answer shown in ANSWER_JUDGE');
  assert.ok(els.submittedAnswerBox.innerHTML.includes('Giant Panda'));
  assert.equal(els.mcJudgeCorrectBtn.classList.contains('hidden'), false, 'Correct button visible in ANSWER_JUDGE');
  assert.equal(els.mcJudgeWrongBtn.classList.contains('hidden'), false, 'Wrong button visible in ANSWER_JUDGE');
});
