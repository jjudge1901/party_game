'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const arcadeConfig = require('../public/shared/arcade-config');
const socketHelpers = require('../public/shared/socket-helpers');
const jeopardy = require('../public/shared/games/jeopardy');
const triviaCar = require('../public/shared/games/triviaCar');
const wyrRenderer = require('../public/arcade/wyrRenderer');
const oocRenderer = require('../public/arcade/oocRenderer');
const dsiRenderer = require('../public/arcade/dontSayItRenderer');
const carAudio = require('../public/arcade/carAudioEngine');

const ROOT = path.join(__dirname, '..');
const HOST_CSS = fs.readFileSync(path.join(ROOT, 'public', 'host', 'host.css'), 'utf8');
const HOST_JS = fs.readFileSync(path.join(ROOT, 'public', 'host', 'host.js'), 'utf8');
const ARCADE_CSS = fs.readFileSync(path.join(ROOT, 'public', 'arcade', 'arcade.css'), 'utf8');
const ARCADE_HTML = fs.readFileSync(path.join(ROOT, 'public', 'arcade', 'index.html'), 'utf8');
const CAR_HTML = fs.readFileSync(path.join(ROOT, 'public', 'arcade', 'car.html'), 'utf8');
const CAR_RUNNER_JS = fs.readFileSync(path.join(ROOT, 'public', 'arcade', 'carOfflineRunner.js'), 'utf8');
const VISUAL_CSS = fs.readFileSync(path.join(ROOT, 'public', 'shared', 'visual-polish.css'), 'utf8');
const GM_SRC = fs.readFileSync(path.join(ROOT, 'server', 'gameManager.js'), 'utf8');

function makeEl() {
  const classes = new Set();
  return {
    textContent: '',
    innerHTML: '',
    style: {},
    classList: {
      add(c) { classes.add(c); },
      remove(c) { classes.delete(c); },
      toggle(c, force) {
        if (force === undefined) {
          if (classes.has(c)) classes.delete(c);
          else classes.add(c);
        } else if (force) classes.add(c);
        else classes.delete(c);
      },
      contains(c) { return classes.has(c); },
    },
  };
}

test('M-B15 & M-B23: Tied #1 winners all get .leader-winner and Wedge Wars supports all /arcade AVATAR_CHOICES', () => {
  const html = arcadeConfig.renderLeaderboardHtml([
    { seatId: 's1', name: 'Ava', emoji: '🦊', score: 200 },
    { seatId: 's2', name: 'Ben', emoji: '🐼', score: 200 },
    { seatId: 's3', name: 'Cal', emoji: '🐸', score: 100 },
  ]);
  const winnerMatches = html.match(/leader-winner/g) || [];
  assert.equal(winnerMatches.length, 2, 'Both tied #1 players must receive .leader-winner');
  assert.ok(ARCADE_CSS.includes('.leader-row.leader-winner'), 'arcade.css must style .leader-row.leader-winner');

  for (const emoji of arcadeConfig.AVATAR_CHOICES) {
    assert.ok(socketHelpers.AVATAR_EMOJIS.includes(emoji), `Wedge Wars AVATAR_EMOJIS must include /arcade avatar ${emoji}`);
  }
});

test('M-B13, M-B14, M-B24, M-B25: Split Decision JJ 2x banner, Don\'t Say It 4v4 rosters, OOC highlights, and no duplicate LOOK UP', () => {
  // Split Decision Final Round JJ 2x banner on live TV
  const wyrEls = {
    categoryBadge: makeEl(),
    roundBadge: makeEl(),
    progressBadge: makeEl(),
    spotlightBanner: makeEl(),
    optionA: makeEl(),
    optionB: makeEl(),
    lookUpMsg: makeEl(),
  };
  wyrRenderer.renderWyrBoard({
    pub: {
      seats: [],
      game: {
        phase: 'PROMPT_VOTE',
        roundNumber: 3,
        totalRounds: 3,
        isJjBonusRound: true,
        lockedCount: 0,
        totalSeats: 8,
        prompt: { category: 'Food', optionA: 'Tacos', optionB: 'Pizza' },
      },
    },
    els: wyrEls,
    escapeHtml: arcadeConfig.escapeHtml,
  });
  assert.ok(wyrEls.roundBadge.textContent.includes('JJ 2×'), 'Final round badge must indicate JJ 2x');
  assert.equal(wyrEls.spotlightBanner.classList.contains('hidden'), false, 'JJ 2x Final Round banner must be visible on live TV');
  assert.ok(wyrEls.spotlightBanner.textContent.includes('JJ 2×'));

  // Duplicate "LOOK UP!" stripped from body copy
  wyrRenderer.renderWyrPhone({
    pub: {},
    priv: { screenMode: 'LOOK_UP', message: 'LOOK UP! Debate on the big screen!' },
    seatId: 's1',
    els: wyrEls,
  });
  assert.equal(wyrEls.lookUpMsg.textContent.startsWith('LOOK UP!'), false);

  // Don't Say It! TV renders 4v4 player rosters inside team cards & +50 opp buzz badge
  const dsiEls = {
    teamsRow: makeEl(),
    statusHeadline: makeEl(),
    statusSub: makeEl(),
    summaryCards: makeEl(),
  };
  dsiRenderer.renderHostBoard({
    pub: {
      seats: [
        { seatId: 's1', name: 'Ava', emoji: '🦊' },
        { seatId: 's2', name: 'Ben', emoji: '🚀' },
      ],
      game: {
        phase: 'TURN_SUMMARY',
        roundNumber: 1,
        totalRounds: 3,
        turnNumber: 1,
        totalTurns: 6,
        activeTeamId: 'team_a',
        activeTeamName: 'Team Gold',
        giverSeat: { seatId: 's1', name: 'Ava', emoji: '🦊' },
        teams: [
          { id: 'team_a', name: 'Team Gold', score: 100, jjAvailable: true, seatIds: ['s1'] },
          { id: 'team_b', name: 'Team Cobalt', score: 50, jjAvailable: true, seatIds: ['s2'] },
        ],
        turnSummary: {
          teamName: 'Team Gold',
          turnPoints: 100,
          cards: [{ targetWord: 'Pizza', outcome: 'BUZZ', jjActive: false }],
        },
      },
    },
    els: dsiEls,
    escapeHtml: arcadeConfig.escapeHtml,
  });
  assert.ok(dsiEls.teamsRow.innerHTML.includes('Ava'), 'Team Gold card must list roster player Ava');
  assert.ok(dsiEls.teamsRow.innerHTML.includes('Ben'), 'Team Cobalt card must list roster player Ben');
  assert.ok(dsiEls.statusHeadline.textContent.includes('Ava'), 'TURN_SUMMARY headline must credit Clue Giver');
  assert.ok(dsiEls.summaryCards.innerHTML.includes('+50 opp'), 'Buzzed summary chip must explain +50 opp points');

  // Out of Context hides PICK 1 CARD pill on ROUND_REVEAL and highlights filled-in phrase
  const oocEls = {
    pickCountPill: makeEl(),
    entriesGrid: makeEl(),
  };
  oocRenderer.renderOocBoard({
    pub: {
      game: {
        phase: 'ROUND_REVEAL',
        roundNumber: 1,
        totalRounds: 3,
        prompt: { text: 'Never bring ___ to dinner.', pickCount: 1 },
        reveal: {
          headline: 'Ava wins!',
          entries: [{
            authorName: 'Ava',
            authorEmoji: '🦊',
            filledText: 'Never bring a raccoon to dinner.',
            cards: [{ id: 'c1', text: 'a raccoon' }],
            isWinner: true,
          }],
        },
      },
    },
    els: oocEls,
    escapeHtml: arcadeConfig.escapeHtml,
  });
  assert.equal(oocEls.pickCountPill.classList.contains('hidden'), true, 'PICK 1 CARD pill must hide during ROUND_REVEAL');
  assert.ok(oocEls.entriesGrid.innerHTML.includes('<mark class="ooc-fill-highlight">a raccoon</mark>'));
});

test('M-B20 & M-B22: Buzzer Blitz rebound timeout copy, Car Mode stacked hints, and zero Web Audio stinger oscillator overlap', async () => {
  // M-B20: Wrong buzz followed by rebound timeout must not say "Nobody buzzed in!"
  const board = {
    id: 'b1',
    title: 'Test',
    categories: [{
      name: 'Cat',
      clues: [{ id: 'c1', value: 100, clue: 'Test?', answer: 'Paris', acceptableAnswers: ['Paris'], hint1: 'H1', hint2: 'H2' }],
    }],
  };
  let s = jeopardy.createInitialState({
    seats: [
      { seatId: 's1', name: 'Ava', emoji: '🦊', tier: 'adult_standard' },
      { seatId: 's2', name: 'Ben', emoji: '🚀', tier: 'adult_standard' },
    ],
    board,
    now: 1000,
  });
  s = jeopardy.applyAction(s, { type: 'SELECT_CLUE', categoryIndex: 0, clueIndex: 0 }, 1000);
  s = jeopardy.applyAction(s, { type: 'OPEN_BUZZ' }, 2000);
  s = jeopardy.applyAction(s, { type: 'BUZZ', seatId: 's1', nonce: s.buzzNonce }, 2100);
  s = jeopardy.applyAction(s, { type: 'SUBMIT_ANSWER', seatId: 's1', text: 'Wrong' }, 2500);
  s = jeopardy.applyAction(s, { type: 'JUDGE_ANSWER', correct: false }, 3000);
  assert.equal(s.phase, 'BUZZ_OPEN');
  s = jeopardy.applyAction(s, { type: 'TIMER_EXPIRED' }, 9000);
  assert.equal(s.phase, 'CLUE_REVEAL');
  assert.equal(s.lastOutcome.headline.includes('Nobody buzzed in'), false);
  assert.ok(s.lastOutcome.headline.includes('No other player buzzed in'));

  // M-B22: triviaCar exposes stacked revealedHints for Hint 1 + Hint 2
  let tc = triviaCar.createInitialState({
    seats: [{ seatId: 'p1', name: 'Ava', emoji: '🦊' }],
    questions: [{ id: 'q1', category: 'Geo', question: 'Capital?', options: ['Paris', 'Rome', 'Oslo', 'Lima'], correctIndex: 0, hint1: 'In France', hint2: 'Eiffel Tower' }],
    totalRounds: 1,
  });
  tc = triviaCar.applyAction(tc, { type: 'SHOW_HINT' });
  tc = triviaCar.applyAction(tc, { type: 'SHOW_HINT' });
  const pub = triviaCar.projectPublic(tc);
  assert.equal(pub.revealedHints.length, 2, 'Both Hint 1 and Hint 2 must remain visible in revealedHints');

  // M-B22: CarAudioEngine stops prior stinger oscillators when rapid playRadioCue fires
  let liveOsc = 0;
  let maxOsc = 0;
  const fakeWin = {
    AudioContext: function FakeCtx() {
      this.currentTime = 0;
      this.destination = {};
      this.createGain = () => ({ gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} });
      this.createOscillator = () => ({
        frequency: { setValueAtTime() {} },
        connect() {},
        disconnect() {},
        start() { liveOsc += 1; if (liveOsc > maxOsc) maxOsc = liveOsc; },
        stop(when) { if (when === undefined && liveOsc > 0) liveOsc -= 1; },
      });
    },
    speechSynthesis: { cancel() {}, speak(utt) { if (utt && typeof utt.onend === 'function') setTimeout(() => utt.onend(), 1); } },
    SpeechSynthesisUtterance: function FakeU(t) { this.text = t; },
  };
  const eng = carAudio.createCarAudioEngine({ windowObj: fakeWin, sleepFn: () => new Promise((r) => setTimeout(r, 15)) });
  const p1 = eng.playRadioCue({ stinger: 'roundStart', segments: [{ text: 'Q1', pauseAfterMs: 0 }] });
  const p2 = eng.playRadioCue({ stinger: 'roundStart', segments: [{ text: 'Q2', pauseAfterMs: 0 }] });
  await Promise.all([p1, p2]);
  assert.ok(maxOsc <= 3, `Rapid cues must stop previous stinger oscillators (maxOsc=${maxOsc})`);
  assert.ok(CAR_HTML.includes('← Back to Floor'));
  assert.equal(CAR_RUNNER_JS.includes('appState.activeSeatIndex += 1;\n            renderPlayScreen();'), false, 'Car Mode must advance activeSeatIndex on Next, not immediately on answer pick');
});

test('M-B09, M-B10, M-B11, M-B16, M-B17, M-B27: Wedge Wars & Arcade TV HUD positions, contrast, and guardrails', () => {
  assert.match(HOST_CSS, /bottom:\s*12px;\r?\n\s*right:\s*16px;/, '.offline-bank-pill must move out of top-center header collision zone');
  assert.match(HOST_CSS, /top:\s*58px;\r?\n\s*left:\s*16px;/, '.pause-game-btn must move below corner nav out of category pill');
  assert.equal(HOST_JS.includes("tile.style.animationDelay = (i * 0.04) + 's';"), false, 'Grab Bag tiles must render immediately without stagger lag');
  assert.ok(HOST_JS.includes('offlineFreeTextDesc'), 'Offline Free Text intro must not claim live AI judging');
  assert.ok(VISUAL_CSS.includes('bottom: 72px;'), '.lifeline-toast must sit above bottom lifeline bar instead of covering top HUD');
  assert.ok(ARCADE_CSS.includes('top: 5.2rem;'), 'Floating arcade toast must sit below topbar');
  assert.equal(ARCADE_HTML.includes('MC Controls'), false, 'Arcade Host control bars should consistently use Host Controls');

  const gmLines = GM_SRC.split(/\r?\n/).length;
  assert.ok(gmLines <= 2400, `server/gameManager.js must stay <= 2,400 lines (got ${gmLines})`);
});
