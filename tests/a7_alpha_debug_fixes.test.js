'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const EventEmitter = require('node:events');

const arcadeConfig = require('../public/shared/arcade-config');
const wouldYouRather = require('../public/shared/games/wouldYouRather');
const wyrRenderer = require('../public/arcade/wyrRenderer');
const dsiRenderer = require('../public/arcade/dontSayItRenderer');
const arcadeStage = require('../public/arcade/stageController');
const { createRoomManager } = require('../server/engine/roomManager');
const { createDemoSandbox } = require('../server/engine/demoSandbox');

const ROOT = path.join(__dirname, '..');

function makeMockElement(id) {
  const classes = new Set();
  const listeners = new Map();
  const attrs = new Map();
  return {
    id,
    value: '',
    checked: false,
    disabled: false,
    required: false,
    textContent: '',
    innerHTML: '',
    src: '',
    style: {},
    className: '',
    dataset: {},
    classList: {
      add(c) { classes.add(c); },
      remove(c) { classes.delete(c); },
      toggle(c, force) {
        const on = force === undefined ? !classes.has(c) : Boolean(force);
        if (on) classes.add(c); else classes.delete(c);
        return on;
      },
      contains(c) { return classes.has(c); },
    },
    querySelector() { return { disabled: false }; },
    querySelectorAll() { return []; },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.get(k); },
    focus() {},
    addEventListener(ev, fn) { listeners.set(ev, fn); },
    getListener(ev) { return listeners.get(ev); },
  };
}

test('A7 B01: live Split Decision keeps #hostGameStage visible (not re-hidden by out_of_context)', async () => {
  const elements = new Map();
  const getEl = (id) => {
    if (!elements.has(id)) elements.set(id, makeMockElement(id));
    return elements.get(id);
  };
  let sock = null;
  function fakeIo() {
    const s = new EventEmitter();
    s.emits = [];
    s.disconnect = () => {};
    const origEmit = s.emit.bind(s);
    s.emit = (ev, payload, ack) => { s.emits.push({ ev, payload, ack }); };
    s.fireServer = (ev, ...args) => origEmit(ev, ...args);
    sock = s;
    return s;
  }

  const src = fs.readFileSync(path.join(ROOT, 'public', 'arcade', 'arcade.js'), 'utf8');
  vm.runInNewContext(src, {
    window: { ArcadeConfig: arcadeConfig, WyrRenderer: wyrRenderer, io: fakeIo, crypto: {} },
    document: { getElementById: getEl },
    location: { pathname: '/arcade', origin: 'http://localhost:3000', hash: '' },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    navigator: { clipboard: { writeText: async () => {} } },
    fetch: async () => ({ ok: true, json: async () => ({ authenticated: false, cloudMode: false, inviteRequired: false, host: null, profiles: [] }) }),
    setTimeout: (fn) => ({ fn }),
    clearTimeout: () => {},
    encodeURIComponent,
    console, Date, Set, Map, Math, JSON, String, Number, Boolean, Array, Object,
  });

  getEl('launchGameSelect').value = 'would_you_rather';
  getEl('launchModeSelect').value = 'split_vote';
  getEl('launchTopologySelect').value = 'living_room';
  getEl('launchTierSelect').value = 'adult_standard';
  getEl('launchModifierSelect').value = 'classic';
  getEl('launchRoundsSelect').value = '3';
  getEl('createRoomForm').getListener('submit')({ preventDefault() {} });
  const createCall = sock.emits.find((e) => e.ev === arcadeConfig.ARCADE_EVENTS.CREATE_ROOM);
  createCall.ack({ ok: true, roomCode: 'WYR1', hostToken: 'tok1' });

  sock.fireServer(arcadeConfig.ARCADE_EVENTS.PUBLIC_STATE, {
    roomCode: 'WYR1',
    status: 'PLAYING',
    topology: 'living_room',
    tier: 'adult_standard',
    modifier: 'classic',
    gameId: 'would_you_rather',
    mode: 'split_vote',
    totalRounds: 3,
    seats: [
      { seatId: 's1', name: 'Alice', emoji: '🦊', tier: 'adult_standard', connected: true },
      { seatId: 's2', name: 'Bob', emoji: '🚀', tier: 'adult_standard', connected: true },
    ],
    game: {
      gameId: 'would_you_rather',
      phase: 'PROMPT_VOTE',
      roundNumber: 1,
      totalRounds: 3,
      lockedCount: 0,
      totalSeats: 2,
      prompt: { category: 'Life', optionA: 'Fly', optionB: 'Teleport' },
    },
  });
  await Promise.resolve();
  await Promise.resolve();

  assert.equal(getEl('hostGameStage').classList.contains('hidden'), false, '#hostGameStage must stay visible during Split Decision gameplay');
  assert.equal(getEl('wyrDilemmaStage').classList.contains('hidden'), false, '#wyrDilemmaStage must be visible for Split Decision');
  assert.equal(getEl('oocBoardStage').classList.contains('hidden'), true, '#oocBoardStage must stay hidden for Split Decision');
  assert.equal(getEl('hostLobbyStage').classList.contains('hidden'), true, '#hostLobbyStage must be hidden while playing');
});

test('A7 B02 & B08: roomManager listHostRooms, closeRoom frees 2-room cap, and updateRoomConfig switches cabinet game in lobby', () => {
  const emitted = [];
  const makeSock = (id) => ({
    id,
    join() {},
    leave() {},
    emit(ev, payload) { emitted.push({ id, ev, payload }); },
  });
  const sockets = new Map();
  const h1 = makeSock('host-1');
  const h2 = makeSock('host-2');
  const h3 = makeSock('host-3');
  const p1 = makeSock('player-1');
  [h1, h2, h3, p1].forEach((s) => sockets.set(s.id, s));

  const rm = createRoomManager({ namespace: { sockets }, db: null });
  const r1 = rm.createRoom({ hostSocket: h1, hostUser: { id: 42, username: 'Alpha' }, gameId: 'would_you_rather' });
  const r2 = rm.createRoom({ hostSocket: h2, hostUser: { id: 42, username: 'Alpha' }, gameId: 'jeopardy' });
  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);

  // Switch cabinet game in lobby (B08)
  const switched = rm.updateRoomConfig({ socketId: h1.id, roomCode: r1.room.code, gameId: 'dont_say_it' });
  assert.equal(switched.ok, true);
  assert.equal(switched.room.gameId, 'dont_say_it');
  assert.equal(switched.room.mode, 'classic_team');

  // 3rd room blocked by 2-room cap
  const r3Blocked = rm.createRoom({ hostSocket: h3, hostUser: { id: 42, username: 'Alpha' } });
  assert.equal(r3Blocked.ok, false);
  assert.equal(r3Blocked.code, 'HOST_ROOM_LIMIT_REACHED');

  // listHostRooms returns both active rooms
  const listed = rm.listHostRooms({ hostUser: { id: 42 } });
  assert.equal(listed.length, 2);

  // Join player then close room -> player gets ROOM_CLOSED and slot frees up
  rm.joinRoom({ socket: p1, roomCode: r1.room.code, name: 'Alice', tier: 'adult_standard' });
  const closed = rm.closeRoom({ socketId: h1.id, roomCode: r1.room.code, hostUser: { id: 42 } });
  assert.equal(closed.ok, true);
  assert.ok(emitted.some((e) => e.id === p1.id && e.payload && e.payload.code === 'ROOM_CLOSED'), 'Seated player must receive ROOM_CLOSED');

  const r3Ok = rm.createRoom({ hostSocket: h3, hostUser: { id: 42, username: 'Alpha' } });
  assert.equal(r3Ok.ok, true, 'Closing a room must free the 2-room cap slot');
});

test('A7 B03 & B05: Buzzer Blitz cabinet walks up cleanly (not dead SOON), toast floats outside shell, Style B WebP < 200KB', () => {
  const html = fs.readFileSync(path.join(ROOT, 'public', 'arcade', 'index.html'), 'utf8');
  assert.equal(html.includes('BUZZER BLITZ (SOON)'), false, 'Buzzer Blitz pill must not say (SOON)');
  assert.equal(html.includes('dj-hitbox-soon'), false, 'Buzzer Blitz SVG hitbox must not have soon class');
  assert.ok(html.indexOf('id="toastBanner"') < html.indexOf('id="djEntranceStage"'), '#toastBanner must sit outside #arcadeAppShell for Entrance Floor visibility');

  // StageController walks up to buzzer_blitz (enters TV_TAKEOVER in lite mode)
  const els = new Map();
  const getEl = (id) => { if (!els.has(id)) els.set(id, makeMockElement(id)); return els.get(id); };
  ['djEntranceStage', 'arcadeAppShell', 'djStageCamera'].forEach(getEl);
  const entered = [];
  const ctrl = arcadeStage.createStageController({
    document: { documentElement: { setAttribute() {} }, getElementById: getEl, addEventListener() {} },
    onEnterCabinet: (id) => entered.push(id),
  });
  ctrl.setLite(true);
  ctrl.init({ pathname: '/arcade' });
  ctrl.walkUpToCabinet('buzzer_blitz');
  assert.deepEqual(entered, ['buzzer_blitz']);
  assert.equal(ctrl.getState(), arcadeStage.STATES.TV_TAKEOVER);

  // Style B clean-plated backdrop under 200 KB
  const styleBPath = path.join(ROOT, 'public', 'assets', 'arcade', 'entrance_style_b.webp');
  assert.ok(fs.statSync(styleBPath).size < 200 * 1024, 'Clean-plated entrance_style_b.webp must remain < 200 KB');
});

test('A7 B04: /demo mode/topology switches never trip human seat joinRateLimiter', () => {
  const sockets = new Map();
  const hostSock = { id: 'demo-host', join() {}, leave() {}, emit() {} };
  sockets.set(hostSock.id, hostSock);
  const rm = createRoomManager({ namespace: { sockets }, db: null });
  const demo = createDemoSandbox({ roomManager: rm, namespace: { sockets }, botDelayScale: 0.01 });

  for (let i = 0; i < 12; i += 1) {
    const sess = demo.createDemoSession({
      hostSocket: hostSock,
      mode: i % 2 === 0 ? 'split_vote' : 'predict_spotlight',
      topology: i % 2 === 0 ? 'living_room' : 'airport',
      totalRounds: 3,
      clientIp: '127.0.0.1',
    });
    assert.equal(sess.ok, true, `Demo reconfigure #${i + 1} must succeed`);
    const pSock = { id: `demo-phone-${i}`, join() {}, leave() {}, emit() {} };
    sockets.set(pSock.id, pSock);
    const joined = rm.joinRoom({
      socket: pSock,
      roomCode: sess.roomCode,
      name: 'You',
      emoji: '⚡',
      tier: 'adult_standard',
      clientIp: '127.0.0.1',
    });
    assert.equal(joined.ok, true, `Demo phone join #${i + 1} must not trip 8/min human seat rate limit`);
  }
});

test('A7 B09 & B33: Split Decision doubles points on Final Round JJ 2x and renderLeaderboardHtml computes tied ranks with spacing', () => {
  const prompts = [
    { id: 'p1', optionA: 'A1', optionB: 'B1' },
    { id: 'p2', optionA: 'A2', optionB: 'B2' },
    { id: 'p3', optionA: 'A3', optionB: 'B3' },
  ];
  let st = wouldYouRather.createInitialState({
    seats: [
      { seatId: 's1', name: 'Alice', emoji: '🦊' },
      { seatId: 's2', name: 'Bob', emoji: '🚀' },
      { seatId: 's3', name: 'Charlie', emoji: '🦉' },
    ],
    prompts,
    totalRounds: 3,
  });

  // Round 1 (standard 1x): s1 & s2 vote A (+50), s3 votes B (+25)
  assert.equal(wouldYouRather.projectPublic(st).isJjBonusRound, false);
  st = wouldYouRather.applyAction(st, { type: 'VOTE', seatId: 's1', choice: 'A' });
  st = wouldYouRather.applyAction(st, { type: 'VOTE', seatId: 's2', choice: 'A' });
  st = wouldYouRather.applyAction(st, { type: 'VOTE', seatId: 's3', choice: 'B' });
  assert.equal(st.roundSummary.isJjBonusRound, false);
  assert.equal(st.roundSummary.roundPoints.s1, 50);
  assert.equal(st.roundSummary.roundPoints.s3, 25);

  // Advance to Round 2 (1x) -> Round 3 (Final Round = JJ 2x)
  st = wouldYouRather.applyAction(st, { type: 'NEXT_ROUND' });
  st = wouldYouRather.applyAction(st, { type: 'REVEAL_NOW' });
  st = wouldYouRather.applyAction(st, { type: 'NEXT_ROUND' });
  assert.equal(wouldYouRather.projectPublic(st).isJjBonusRound, true, 'Final round of 3-round game must be JJ 2x');

  st = wouldYouRather.applyAction(st, { type: 'VOTE', seatId: 's1', choice: 'A' });
  st = wouldYouRather.applyAction(st, { type: 'VOTE', seatId: 's2', choice: 'A' });
  st = wouldYouRather.applyAction(st, { type: 'VOTE', seatId: 's3', choice: 'B' });
  assert.equal(st.roundSummary.isJjBonusRound, true);
  assert.equal(st.roundSummary.multiplier, 2);
  assert.equal(st.roundSummary.roundPoints.s1, 100, 'JJ 2x round must double majority points (50 -> 100)');
  assert.equal(st.roundSummary.roundPoints.s3, 50, 'JJ 2x round must double minority points (25 -> 50)');

  // Tied ranks + spacing (B33)
  const lbHtml = arcadeConfig.renderLeaderboardHtml([
    { emoji: '🦊', name: 'Kai (Bot)', score: 250 },
    { emoji: '⚡', name: 'You', score: 250 },
    { emoji: '🦉', name: 'Nova (Bot)', score: 150 },
  ]);
  assert.equal((lbHtml.match(/#1<\/strong>/g) || []).length, 2, 'Tied top players must both display #1');
  assert.equal(lbHtml.includes('#3</strong>'), true, 'Player after 2-way tie must display #3');
  assert.equal(lbHtml.includes('</span> <strong class="leader-score">'), true, 'Name and score must have spacing');
});

test('A7 B07, B11, B12, B13, B15, B16, B23, B36: Branding, Don\'t Say It! Watchdog/JJ fixes, Car Mode, Wedge Wars nav, single <main>', () => {
  // B07 & B16
  assert.equal(arcadeConfig.BRAND_LABELS.games.jeopardy, 'Buzzer Blitz');
  assert.equal(arcadeConfig.KNOWLEDGE_TIERS.family_5_12.label.includes('5–12'), false, 'Avoid duplicate/contradictory age range in label');

  // B13 & B23: Don't Say It! renderer
  const jjEl = makeMockElement('dsiJjBanner');
  dsiRenderer.renderHostBoard({
    pub: { game: { phase: 'TURN_SUMMARY', roundNumber: 1, totalRounds: 3, turnNumber: 1, totalTurns: 6, jjActive: true, teams: [], turnSummary: { teamName: 'Team Gold', turnPoints: 200, cards: [] } } },
    mc: null,
    els: { jjBanner: jjEl },
    escapeHtml: arcadeConfig.escapeHtml,
  });
  assert.equal(jjEl.classList.contains('hidden'), true, 'JJ 2x banner must hide on TURN_SUMMARY');

  const wordLabel = makeMockElement('dsiWordLabel');
  dsiRenderer.renderPlayerPhone({
    pub: { topology: 'living_room', game: { leaderboard: [] } },
    priv: { screenMode: 'BUZZER', teamName: 'Team Cobalt', card: { targetWord: 'Piano', forbiddenWords: ['Keys'] }, canBuzz: true },
    seatId: 's2',
    els: { wordLabel },
    escapeHtml: arcadeConfig.escapeHtml,
  });
  assert.equal(wordLabel.textContent.includes('WATCHDOG'), true, 'Watchdog card must show Watchdog label instead of Clue Giver copy');

  // B11, B12, B26: Wedge Wars TV & Player HTML/JS
  const wwHostHtml = fs.readFileSync(path.join(ROOT, 'public', 'host', 'index.html'), 'utf8');
  const wwHostJs = fs.readFileSync(path.join(ROOT, 'public', 'host', 'host.js'), 'utf8');
  const wwPlayerHtml = fs.readFileSync(path.join(ROOT, 'public', 'player', 'index.html'), 'utf8');
  assert.equal(wwHostHtml.includes('id="wwBackToArcadeLink"'), true, 'Wedge Wars TV must have Back to Arcade Floor link');
  assert.equal(wwHostHtml.includes('id="pauseGameBtn"'), true, 'Wedge Wars TV must have visible Pause button');
  assert.equal(wwHostJs.includes('document.documentElement.dataset.theme'), true, 'Wedge Wars TV must sync html[data-theme]');
  assert.equal(wwPlayerHtml.includes('href="/arcade"'), true, 'Wedge Wars Player landing must link to Double J\'s Arcade Floor');

  // B15 & B36: Car Mode rebrand & single <main> on /arcade and /arcade/car
  const carHtml = fs.readFileSync(path.join(ROOT, 'public', 'arcade', 'car.html'), 'utf8');
  const arcadeHtml = fs.readFileSync(path.join(ROOT, 'public', 'arcade', 'index.html'), 'utf8');
  assert.equal(carHtml.includes("Double J's Arcade"), true, 'Car Mode must use Double J\'s Arcade brand');
  assert.equal(carHtml.includes('Split Decision (Car Debate)'), true, 'Car Mode must rename Would You Rather to Split Decision');
  assert.equal(carHtml.includes('data-theme="pixel"'), true, 'Car Mode must lock to Style B pixel theme');
  assert.equal(carHtml.includes('id="carThemeToggleBtn"'), false, 'Car Mode must remove retired Style A/B toggle');
  assert.equal(carHtml.includes('id="carLiteToggleBtn"'), true, 'Car Mode must keep LITE toggle');
  assert.equal((carHtml.match(/<main\b/g) || []).length, 1, 'car.html must have exactly 1 <main> landmark');
  assert.equal((arcadeHtml.match(/<main\b/g) || []).length, 1, 'arcade/index.html must have exactly 1 <main> landmark');
});
