'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const EventEmitter = require('node:events');

const arcadeConfig = require('../public/shared/arcade-config');
const wyrRenderer = require('../public/arcade/wyrRenderer');

const ROOT = path.join(__dirname, '..');

test('A4.2: demo.html and demo.css use Double J theme, 4:3 CRT + 25% Player Sidebar, handheld phone, JJ cue, and corner inspector pill', () => {
  const html = fs.readFileSync(path.join(ROOT, 'public', 'arcade', 'demo.html'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'public', 'arcade', 'demo.css'), 'utf8');

  assert.equal(html.includes('fonts.googleapis.com'), false, 'demo.html must not load external Google Fonts');
  assert.equal(/onclick=|onchange=|onsubmit=/i.test(html), false, 'demo.html must stay 100% CSP compliant');
  assert.equal(html.includes('/shared/doublejs-theme.css'), true, 'demo.html must load doublejs-theme.css');
  assert.equal(html.includes('/shared/arcade-audio.js'), true, 'demo.html must load arcade-audio.js');
  assert.equal(html.includes('/shared/visual-polish.css'), true, 'demo.html must keep visual-polish.css');

  // 4:3 CRT + 25% Player Sidebar + JJ 2x reveal cue
  assert.equal(html.includes('dj-takeover-shell'), true, 'demo.html must use .dj-takeover-shell');
  assert.equal(html.includes('dj-crt-bezel'), true, 'demo.html must frame TV in .dj-crt-bezel');
  assert.equal(html.includes('dj-crt-screen'), true, 'demo.html must render TV inside .dj-crt-screen');
  assert.equal(html.includes('id="demoPlayerSidebar"'), true, 'demo.html must include 25% Player Info Sidebar');
  assert.equal(html.includes('id="tvJjRevealCue"'), true, 'demo.html must include JJ 2x reveal cue banner');

  // Handheld phone controller + corner inspector pill + Style B primary + lite/sound HUD controls
  assert.equal(html.includes('data-theme="pixel"'), true, 'demo.html must lock to Style B pixel theme');
  assert.equal(html.includes('PRESS A OR B!'), true, 'demo.html must show PRESS A OR B! prompt copy');
  assert.equal(html.includes('id="demoPhoneLookUp"'), true, 'demo.html must include LOOK UP! blackout screen');
  assert.equal(html.includes('id="toggleInspectorBtn"'), true, 'demo.html must include corner INSPECTOR pill');
  assert.equal(html.includes('id="demoThemeToggleBtn"'), false, 'demo.html must not expose retired Style A/B toggle');
  assert.equal(html.includes('id="demoLiteToggleBtn"'), true, 'demo.html must include LITE MODE toggle');
  assert.equal(html.includes('id="demoSoundToggleBtn"'), true, 'demo.html must include SOUND toggle');

  // Perf & responsive guardrails in demo.css
  assert.equal(/blur\((?:[5-9]\d|\d{3,})px\)/.test(css), false, 'demo.css must not use heavy blur(>=50px)');
  assert.equal(css.includes('.demo-stage-grid > *'), true);
  assert.equal(css.includes('grid-template-columns: minmax(0, 1fr);'), true);
  assert.equal(css.includes('.demo-inspector-dock'), true, 'demo.css must style corner inspector pill dock');
});

test('A4.2: wyrRenderer supports PRESS A OR B! default, JJ reveal cue toggle, and player sidebar cards', () => {
  // 1. Default phone instruction normalizes to PRESS A OR B! while keeping custom spotlight instructions
  const instructionEl = { textContent: '' };
  const makeClassEl = () => {
    const set = new Set();
    return {
      textContent: '',
      classList: {
        add: (c) => set.add(c),
        remove: (c) => set.delete(c),
        toggle: (c, f) => { const on = f === undefined ? !set.has(c) : Boolean(f); if (on) set.add(c); else set.delete(c); return on; },
        contains: (c) => set.has(c),
      },
    };
  };

  wyrRenderer.renderWyrPhone({
    pub: { topology: 'living_room' },
    priv: { screenMode: 'INPUT', instruction: 'Tap your choice!', optionA: 'Fly', optionB: 'Invisibility' },
    seatId: 's1',
    els: {
      inputWrap: makeClassEl(),
      lookUpWrap: makeClassEl(),
      statusWrap: makeClassEl(),
      instruction: instructionEl,
      optA: { textContent: '' },
      optB: { textContent: '' },
    },
  });
  assert.equal(instructionEl.textContent, 'PRESS A OR B!');

  wyrRenderer.renderWyrPhone({
    pub: { topology: 'living_room' },
    priv: { screenMode: 'INPUT', instruction: 'Predict what Bot will pick!', optionA: 'Fly', optionB: 'Invisibility' },
    seatId: 's1',
    els: {
      inputWrap: makeClassEl(),
      lookUpWrap: makeClassEl(),
      statusWrap: makeClassEl(),
      instruction: instructionEl,
      optA: { textContent: '' },
      optB: { textContent: '' },
    },
  });
  assert.equal(instructionEl.textContent, 'Predict what Bot will pick!');

  // 2. renderWyrBoard toggles jjRevealCue ONLY on JJ 2x bonus REVEAL_DEBATE rounds
  const jjCueEl = makeClassEl();
  jjCueEl.classList.add('hidden');
  wyrRenderer.renderWyrBoard({
    pub: {
      seats: [{ seatId: 's1', name: 'You', emoji: '⚡' }],
      game: {
        phase: 'REVEAL_DEBATE',
        roundNumber: 1,
        totalRounds: 5,
        isJjBonusRound: false,
        lockedCount: 1,
        totalSeats: 1,
        prompt: { category: 'Weird', optionA: 'A', optionB: 'B' },
        reveal: { pctA: 100, pctB: 0, votesA: ['s1'], votesB: [], isJjBonusRound: false, headline: 'Unanimous!', debatePrompt: 'Talk!' },
      },
    },
    mc: null,
    els: { jjRevealCue: jjCueEl },
    escapeHtml: arcadeConfig.escapeHtml,
  });
  assert.equal(jjCueEl.classList.contains('hidden'), true, 'JJ reveal cue must stay hidden on standard 1x rounds');

  wyrRenderer.renderWyrBoard({
    pub: {
      seats: [{ seatId: 's1', name: 'You', emoji: '⚡' }],
      game: {
        phase: 'REVEAL_DEBATE',
        roundNumber: 5,
        totalRounds: 5,
        isJjBonusRound: true,
        lockedCount: 1,
        totalSeats: 1,
        prompt: { category: 'Weird', optionA: 'A', optionB: 'B' },
        reveal: { pctA: 100, pctB: 0, votesA: ['s1'], votesB: [], isJjBonusRound: true, headline: 'Unanimous!', debatePrompt: 'Talk!' },
      },
    },
    mc: null,
    els: { jjRevealCue: jjCueEl },
    escapeHtml: arcadeConfig.escapeHtml,
  });
  assert.equal(jjCueEl.classList.contains('hidden'), false, 'JJ reveal cue must be visible during JJ 2x bonus REVEAL_DEBATE');

  // 3. renderPlayerSidebarHtml renders recessed cards with live scores and LED lock indicators
  assert.equal(typeof wyrRenderer.renderPlayerSidebarHtml, 'function');
  const sidebarHtml = wyrRenderer.renderPlayerSidebarHtml(
    [
      { seatId: 's1', name: 'You', emoji: '⚡' },
      { seatId: 'b1', name: 'Bot', emoji: '🤖' },
    ],
    ['s1'],
    [
      { seatId: 's1', score: 150 },
      { seatId: 'b1', score: 75 },
    ],
    arcadeConfig.escapeHtml
  );
  assert.equal(sidebarHtml.includes('You'), true);
  assert.equal(sidebarHtml.includes('150'), true);
  assert.equal(sidebarHtml.includes('dj-led-dot'), true);
  assert.equal(sidebarHtml.includes('LOCKED'), true);
});

test('A4.2: demo.js triggers JJ stinger once per reveal, button clack on vote, arpeggio once on game over, and theme/lite/sound persistence', async () => {
  const demoSrc = fs.readFileSync(path.join(ROOT, 'public', 'arcade', 'demo.js'), 'utf8');
  const elements = new Map();
  function getEl(id) {
    if (!elements.has(id)) {
      const classes = new Set();
      const listeners = new Map();
      const attrs = new Map();
      elements.set(id, {
        id,
        value: id === 'demoTopologySelect' ? 'living_room' : 'split_vote',
        textContent: '',
        innerHTML: '',
        style: {},
        className: '',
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
        setAttribute(k, v) { attrs.set(k, String(v)); },
        getAttribute(k) { return attrs.get(k); },
        addEventListener(ev, fn) { listeners.set(ev, fn); },
        trigger(ev) { const fn = listeners.get(ev); if (fn) fn(); },
      });
    }
    return elements.get(id);
  }

  const createdSockets = [];
  function fakeIo() {
    const sock = new EventEmitter();
    sock.connected = false;
    sock.disconnected = false;
    sock.emits = [];
    sock.disconnect = () => { sock.disconnected = true; sock.connected = false; };
    const origEmit = sock.emit.bind(sock);
    sock.emit = (ev, payload, ack) => { sock.emits.push({ ev, payload, ack }); };
    sock.fireServer = (ev, ...args) => {
      if (ev === 'connect') sock.connected = true;
      return origEmit(ev, ...args);
    };
    createdSockets.push(sock);
    return sock;
  }

  const storage = new Map();
  const rootAttrs = new Map();
  let soundOn = false;
  let jjCalls = 0;
  let clackCalls = 0;
  let arpeggioCalls = 0;

  const fakeAudio = {
    isEnabled: () => soundOn,
    toggle: () => { soundOn = !soundOn; return soundOn; },
    playJJStinger: () => { jjCalls += 1; return true; },
    playButtonClack: () => { clackCalls += 1; return true; },
    playHighScoreArpeggio: () => { arpeggioCalls += 1; return true; },
  };

  vm.runInNewContext(demoSrc, {
    window: {
      ArcadeConfig: arcadeConfig,
      WyrRenderer: wyrRenderer,
      ArcadeAudio: fakeAudio,
      io: fakeIo,
      localStorage: {
        getItem: (k) => (storage.has(k) ? storage.get(k) : null),
        setItem: (k, v) => { storage.set(k, String(v)); },
      },
    },
    document: {
      documentElement: {
        setAttribute: (k, v) => rootAttrs.set(k, String(v)),
        getAttribute: (k) => rootAttrs.get(k),
      },
      getElementById: getEl,
    },
    console, Date, Set, Map, JSON, String,
  });

  // Style B is locked primary; LITE and SOUND toggles persist properly
  assert.equal(rootAttrs.get('data-theme'), 'pixel');
  assert.equal(storage.get('dj_theme'), 'pixel');

  getEl('demoLiteToggleBtn').trigger('click');
  assert.equal(rootAttrs.get('data-lite'), 'true');
  assert.equal(storage.get('dj_lite'), 'true');

  getEl('demoSoundToggleBtn').trigger('click');
  assert.equal(soundOn, true);

  // Connect TV + phone sockets
  const tv = createdSockets[0];
  tv.fireServer('connect');
  tv.emits[0].ack({ ok: true, roomCode: 'CHET' });
  const phone = createdSockets[1];
  phone.fireServer('connect');

  // Vote A triggers button clack
  getEl('demoVoteABtn').trigger('click');
  assert.equal(clackCalls, 1);

  // Reveal transition triggers JJ stinger once per round
  const revealPub = {
    roomCode: 'CHET',
    topology: 'living_room',
    seats: [{ seatId: 's1', name: 'You', emoji: '⚡' }],
    game: {
      phase: 'REVEAL_DEBATE',
      roundNumber: 1,
      totalRounds: 5,
      lockedCount: 1,
      totalSeats: 1,
      lockedSeatIds: ['s1'],
      prompt: { category: 'Weird', optionA: 'A', optionB: 'B' },
      reveal: { pctA: 100, pctB: 0, votesA: ['s1'], votesB: [], headline: 'Unanimous!', debatePrompt: 'Debate!' },
      leaderboard: [{ seatId: 's1', name: 'You', emoji: '⚡', score: 50 }],
    },
  };
  tv.fireServer(arcadeConfig.ARCADE_EVENTS.PUBLIC_STATE, revealPub);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(jjCalls, 1, 'First REVEAL_DEBATE render must fire playJJStinger once');

  // Repeated broadcast on same round must not re-fire stinger
  tv.fireServer(arcadeConfig.ARCADE_EVENTS.PUBLIC_STATE, Object.assign({}, revealPub));
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(jjCalls, 1, 'Repeated REVEAL_DEBATE broadcast must not replay JJ stinger');

  // GAME_OVER transition fires high-score arpeggio once
  const gameOverPub = {
    roomCode: 'CHET',
    topology: 'living_room',
    seats: [{ seatId: 's1', name: 'You', emoji: '⚡' }],
    game: {
      phase: 'GAME_OVER',
      roundNumber: 5,
      totalRounds: 5,
      leaderboard: [{ seatId: 's1', name: 'You', emoji: '⚡', score: 250 }],
    },
  };
  tv.fireServer(arcadeConfig.ARCADE_EVENTS.PUBLIC_STATE, gameOverPub);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(arpeggioCalls, 1);

  tv.fireServer(arcadeConfig.ARCADE_EVENTS.PUBLIC_STATE, Object.assign({}, gameOverPub));
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(arpeggioCalls, 1, 'Repeated GAME_OVER broadcast must not replay arpeggio');
});
