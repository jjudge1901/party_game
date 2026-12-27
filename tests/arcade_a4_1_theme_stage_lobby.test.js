'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const EventEmitter = require('node:events');

const arcadeConfig = require('../public/shared/arcade-config');
const wyrRenderer = require('../public/arcade/wyrRenderer');
const wouldYouRather = require('../public/shared/games/wouldYouRather');
const arcadeAudio = require('../public/shared/arcade-audio');
const arcadeStage = require('../public/arcade/stageController');
const { createRoomManager } = require('../server/engine/roomManager');

const ROOT = path.join(__dirname, '..');

test('A4.1: Brand labels, odd rounds [3, 5, 7], and internal wire keys stay intact', () => {
  assert.equal(arcadeConfig.BRAND_LABELS.platform, "Double J's Arcade");
  assert.equal(arcadeConfig.BRAND_LABELS.games.would_you_rather, 'Split Decision');
  assert.equal(arcadeConfig.BRAND_LABELS.mechanics.switchagories, 'Double J Pick');
  assert.equal(arcadeConfig.BRAND_LABELS.mechanics.daily_double, 'Double J');
  assert.deepEqual(arcadeConfig.ALLOWED_ROUNDS, [3, 5, 7]);
  assert.deepEqual(wouldYouRather.ALLOWED_ROUNDS, [3, 5, 7]);

  assert.equal(arcadeConfig.sanitizeRounds(3), 3);
  assert.equal(arcadeConfig.sanitizeRounds(4), 5);
  assert.equal(arcadeConfig.sanitizeRounds(5), 5);
  assert.equal(arcadeConfig.sanitizeRounds(6), 5);
  assert.equal(arcadeConfig.sanitizeRounds(7), 7);
  assert.equal(arcadeConfig.sanitizeRounds(8), 7);
  assert.equal(arcadeConfig.sanitizeRounds('bad'), 5);

  const prompts = Array.from({ length: 10 }, (_, i) => ({
    id: `p${i + 1}`,
    optionA: `A${i + 1}`,
    optionB: `B${i + 1}`,
  }));
  const st8 = wouldYouRather.createInitialState({
    seats: [{ seatId: 's1', name: 'A' }, { seatId: 's2', name: 'B' }],
    prompts,
    totalRounds: 8,
  });
  assert.equal(st8.totalRounds, 7, 'Even round count 8 must normalize to odd 7');
  assert.equal(st8.gameId, 'would_you_rather', 'Internal wire key must stay would_you_rather');
});

test('A4.1: Entrance WebP backdrops exist under 200 KB and CSS/HTML obey offline & perf guardrails', () => {
  const styleAPath = path.join(ROOT, 'public', 'assets', 'arcade', 'entrance_style_a.webp');
  const styleBPath = path.join(ROOT, 'public', 'assets', 'arcade', 'entrance_style_b.webp');
  assert.equal(fs.existsSync(styleAPath), true, 'entrance_style_a.webp must exist');
  assert.equal(fs.existsSync(styleBPath), true, 'entrance_style_b.webp must exist');
  assert.ok(fs.statSync(styleAPath).size < 200 * 1024, 'entrance_style_a.webp must be < 200 KB');
  assert.ok(fs.statSync(styleBPath).size < 200 * 1024, 'entrance_style_b.webp must be < 200 KB');

  const themeCss = fs.readFileSync(path.join(ROOT, 'public', 'shared', 'doublejs-theme.css'), 'utf8');
  assert.equal(themeCss.includes('fonts.googleapis.com'), false, 'No external Google Fonts in doublejs-theme.css');
  assert.equal(/blur\((?:[5-9]\d|\d{3,})px\)/.test(themeCss), false, 'No heavy blur(>=50px) in doublejs-theme.css');
  assert.equal(themeCss.includes('[data-theme="analog"]'), false, 'Style A analog overrides must be removed after Style B primary lock');
  assert.equal(themeCss.includes('[data-theme="pixel"]'), true, 'Style B pixel theme tokens must be active');
  assert.equal(themeCss.includes('[data-lite="true"]'), true);
  assert.equal(themeCss.includes('.dj-takeover-shell'), true);

  const arcadeHtml = fs.readFileSync(path.join(ROOT, 'public', 'arcade', 'index.html'), 'utf8');
  assert.equal(arcadeHtml.includes('fonts.googleapis.com'), false, 'No external Google Fonts in /arcade/index.html');
  assert.equal(arcadeHtml.includes('data-theme="pixel"'), true, '/arcade/index.html must default to Style B pixel theme');
  assert.equal(arcadeHtml.includes('entrance_style_b.webp'), true, '/arcade/index.html must load Style B entrance backdrop');
  assert.equal(arcadeHtml.includes('id="djHitboxesAnalog"'), false, 'Style A SVG hitbox layer must be removed');
  assert.equal(arcadeHtml.includes('id="djHitboxesPixel"'), true, 'Style B SVG hitbox polygon layer required');
  assert.equal(arcadeHtml.includes('id="djThemeToggleBtn"'), false, 'Style A/B entrance toggle must be removed');
  assert.equal(arcadeHtml.includes('id="djTopThemeBtn"'), false, 'Style A/B topbar toggle must be removed');
  assert.equal(arcadeHtml.includes('id="hostOperatorSidebar"'), true, '2.1 Host Lobby Operator Settings Sidebar required');
  assert.equal(arcadeHtml.includes('<option value="8">'), false, 'Even round option 8 must be removed from #launchRoundsSelect');
  assert.equal(arcadeHtml.includes('<option value="7">'), true, 'Odd round option 7 must be present in #launchRoundsSelect');

  const swSrc = fs.readFileSync(path.join(ROOT, 'public', 'sw.js'), 'utf8');
  assert.equal(swSrc.includes("CACHE_VERSION = 'v5'"), true, 'sw.js cache version must be bumped to v5');
  assert.equal(swSrc.includes('/shared/doublejs-theme.css'), true, 'sw.js must precache doublejs-theme.css');
  assert.equal(swSrc.includes('/shared/arcade-audio.js'), true, 'sw.js must precache arcade-audio.js');
});

test('A4.1: StageController bypasses ENTRANCE on /join/:code & saved sessions, and guards editable hotkeys', () => {
  assert.equal(arcadeStage.shouldBypassEntrance({ pathname: '/join/CHET' }), true);
  assert.equal(arcadeStage.shouldBypassEntrance({ pathname: '/arcade', hasSavedHost: true }), true);
  assert.equal(arcadeStage.shouldBypassEntrance({ pathname: '/arcade', hasSavedSeat: true }), true);
  assert.equal(arcadeStage.shouldBypassEntrance({ pathname: '/arcade', hash: '#host' }), true);
  assert.equal(arcadeStage.shouldBypassEntrance({ pathname: '/arcade' }), false);

  assert.equal(arcadeStage.isEditableTarget({ tagName: 'INPUT' }), true);
  assert.equal(arcadeStage.isEditableTarget({ tagName: 'SELECT' }), true);
  assert.equal(arcadeStage.isEditableTarget({ tagName: 'TEXTAREA' }), true);
  assert.equal(arcadeStage.isEditableTarget({ tagName: 'DIV', isContentEditable: true }), true);
  assert.equal(arcadeStage.isEditableTarget({ tagName: 'BODY' }), false);

  // Web Audio synth starts muted by default and exposes all 5 arcade cue methods
  assert.equal(arcadeAudio.isEnabled(), false, 'ArcadeAudio must default to muted until SOUND ON');
  assert.equal(typeof arcadeAudio.playCoinDrop, 'function');
  assert.equal(typeof arcadeAudio.playCabinetDegauss, 'function');
  assert.equal(typeof arcadeAudio.playButtonClack, 'function');
  assert.equal(typeof arcadeAudio.playJJStinger, 'function');
  assert.equal(typeof arcadeAudio.playHighScoreArpeggio, 'function');
  assert.equal(arcadeAudio.playCoinDrop(), false, 'Muted audio must return false without creating AudioContext');
});

test('G1: playHighScoreArpeggio fires once per GAME_OVER transition, not on repeated podium renders', async () => {
  const elements = new Map();
  function getEl(id) {
    if (!elements.has(id)) {
      const classes = new Set();
      const listeners = new Map();
      elements.set(id, {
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
        setAttribute() {},
        focus() {},
        addEventListener(ev, fn) { listeners.set(ev, fn); },
        getListener(ev) { return listeners.get(ev); },
      });
    }
    return elements.get(id);
  }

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

  let arpeggioCalls = 0;
  const fakeAudio = {
    playCoinDrop() {},
    playButtonClack() {},
    playHighScoreArpeggio() { arpeggioCalls += 1; },
  };

  const src = fs.readFileSync(path.join(ROOT, 'public', 'arcade', 'arcade.js'), 'utf8');
  vm.runInNewContext(src, {
    window: { ArcadeConfig: arcadeConfig, WyrRenderer: wyrRenderer, ArcadeAudio: fakeAudio, io: fakeIo, crypto: {} },
    document: { getElementById: getEl },
    location: { pathname: '/arcade', origin: 'http://localhost:3000', hash: '' },
    sessionStorage: { getItem: () => null, setItem: () => {} },
    navigator: { clipboard: { writeText: async () => {} } },
    fetch: async () => ({ ok: true, json: async () => ({ authenticated: false, cloudMode: false, inviteRequired: false, host: null, profiles: [] }) }),
    setTimeout: (fn) => ({ fn }),
    clearTimeout: () => {},
    encodeURIComponent,
    console,
    Date,
    Set,
    Map,
    Math,
    JSON,
    String,
    Number,
    Boolean,
    Array,
    Object,
  });

  getEl('launchGameSelect').value = 'would_you_rather';
  getEl('launchModeSelect').value = 'split_vote';
  getEl('launchTopologySelect').value = 'living_room';
  getEl('launchTierSelect').value = 'adult_standard';
  getEl('launchModifierSelect').value = 'classic';
  getEl('launchRoundsSelect').value = '5';
  getEl('createRoomForm').getListener('submit')({ preventDefault() {} });
  sock.emits[0].ack({ ok: true, roomCode: 'CHET' });

  const gameOverPub = {
    roomCode: 'CHET',
    status: 'PLAYING',
    topology: 'living_room',
    tier: 'adult_standard',
    modifier: 'classic',
    seats: [{ seatId: 's1', name: 'Alice', emoji: '🦊', tier: 'adult_standard', connected: true }],
    game: { phase: 'GAME_OVER', leaderboard: [{ seatId: 's1', name: 'Alice', emoji: '🦊', score: 150 }] },
  };

  sock.fireServer(arcadeConfig.ARCADE_EVENTS.PUBLIC_STATE, gameOverPub);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(arpeggioCalls, 1, 'First transition into GAME_OVER must play arpeggio once');

  // Second broadcast while still on GAME_OVER (e.g., player disconnect on podium)
  sock.fireServer(arcadeConfig.ARCADE_EVENTS.PUBLIC_STATE, Object.assign({}, gameOverPub));
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(arpeggioCalls, 1, 'Repeated GAME_OVER renders must NOT replay high-score arpeggio');
});

test('G2: keyboard Enter and Space activate focused SVG [data-cabinet] hitboxes', () => {
  const els = new Map();
  function makeEl(id) {
    const classes = new Set();
    const listeners = new Map();
    const el = {
      id,
      style: {},
      classList: {
        toggle(c, force) { const on = force === undefined ? !classes.has(c) : Boolean(force); if (on) classes.add(c); else classes.delete(c); },
        remove(c) { classes.delete(c); },
        add(c) { classes.add(c); },
      },
      setAttribute() {},
      addEventListener(ev, fn) { listeners.set(ev, fn); },
      trigger(ev, payload) { const fn = listeners.get(ev); if (fn) fn(payload); },
    };
    els.set(id, el);
    return el;
  }
  const stageEl = makeEl('djEntranceStage');
  makeEl('arcadeAppShell');
  makeEl('djStageCamera');
  const fakeDoc = {
    documentElement: { setAttribute() {} },
    getElementById: (id) => els.get(id) || null,
    addEventListener() {},
  };

  const entered = [];
  const ctrl = arcadeStage.createStageController({
    document: fakeDoc,
    onEnterCabinet: (id) => entered.push(id),
  });
  ctrl.setLite(true);
  ctrl.init({ pathname: '/arcade' });

  let prevented = 0;
  const fakeHitbox = {
    tagName: 'g',
    dataset: { cabinet: 'would_you_rather' },
    closest(sel) { return sel === '[data-cabinet]' ? this : null; },
  };

  stageEl.trigger('keydown', { key: 'Enter', target: fakeHitbox, preventDefault() { prevented += 1; } });
  assert.deepEqual(entered, ['would_you_rather'], 'Enter on focused SVG hitbox must trigger walkUpToCabinet');
  assert.equal(prevented, 1, 'Enter on SVG hitbox must call preventDefault');

  ctrl.returnToEntrance();
  stageEl.trigger('keydown', { key: ' ', target: fakeHitbox, preventDefault() { prevented += 1; } });
  assert.deepEqual(entered, ['would_you_rather', 'would_you_rather'], 'Space on focused SVG hitbox must trigger walkUpToCabinet');
  assert.equal(prevented, 2, 'Space on SVG hitbox must call preventDefault');
});

test('G3: roomManager createRoom and updateRoomConfig normalize totalRounds to odd [3, 5, 7]', () => {
  const rm = createRoomManager({ ioNamespace: null, db: null });
  const hostSock = { id: 'host-g3', join() {}, emit() {} };

  const created = rm.createRoom({ hostSocket: hostSock, totalRounds: 8 });
  assert.equal(created.ok, true);
  assert.equal(created.room.totalRounds, 7, 'createRoom must normalize even 8 to odd 7');

  const updated = rm.updateRoomConfig({ socketId: hostSock.id, roomCode: created.room.code, totalRounds: 4 });
  assert.equal(updated.ok, true);
  assert.equal(updated.room.totalRounds, 5, 'updateRoomConfig must normalize even 4 to odd 5');

  const updatedLow = rm.updateRoomConfig({ socketId: hostSock.id, roomCode: created.room.code, totalRounds: 2 });
  assert.equal(updatedLow.ok, true);
  assert.equal(updatedLow.room.totalRounds, 3, 'updateRoomConfig must normalize 2 to odd 3');
});

test('G4: Entrance Floor parallax resets cleanly on pointerleave', () => {
  const els = new Map();
  function makeEl(id) {
    const classes = new Set();
    const listeners = new Map();
    const el = {
      id,
      style: {},
      getBoundingClientRect() { return { left: 0, top: 0, width: 1000, height: 500 }; },
      classList: {
        toggle(c, force) { const on = force === undefined ? !classes.has(c) : Boolean(force); if (on) classes.add(c); else classes.delete(c); },
        remove(c) { classes.delete(c); },
        add(c) { classes.add(c); },
      },
      setAttribute() {},
      addEventListener(ev, fn) { listeners.set(ev, fn); },
      trigger(ev, payload) { const fn = listeners.get(ev); if (fn) fn(payload); },
    };
    els.set(id, el);
    return el;
  }
  const stageEl = makeEl('djEntranceStage');
  const camEl = makeEl('djStageCamera');
  makeEl('arcadeAppShell');
  const fakeDoc = {
    documentElement: { setAttribute() {} },
    getElementById: (id) => els.get(id) || null,
    addEventListener() {},
  };

  const ctrl = arcadeStage.createStageController({ document: fakeDoc });
  ctrl.setLite(false);
  ctrl.init({ pathname: '/arcade' });

  stageEl.trigger('pointermove', { clientX: 900, clientY: 100 });
  assert.notEqual(camEl.style.transform, 'translate3d(0, 0, 0) scale(1)', 'pointermove should shift camera parallax');

  stageEl.trigger('pointerleave', {});
  assert.equal(camEl.style.transform, 'translate3d(0, 0, 0) scale(1)', 'pointerleave must recenter camera parallax');
});
