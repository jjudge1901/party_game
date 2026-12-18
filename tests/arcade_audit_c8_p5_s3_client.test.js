'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const EventEmitter = require('node:events');

const arcadeConfig = require('../public/shared/arcade-config');
const wyrRenderer = require('../public/arcade/wyrRenderer');

function createArcadeHarness({ fetchImpl } = {}) {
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
            if (on) classes.add(c);
            else classes.delete(c);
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

  const sockets = [];
  function fakeIo() {
    const sock = new EventEmitter();
    sock.emits = [];
    sock.disconnect = () => {};
    const origEmit = sock.emit.bind(sock);
    sock.emit = (ev, payload, ack) => { sock.emits.push({ ev, payload, ack }); };
    sock.fireServer = (ev, ...args) => origEmit(ev, ...args);
    sockets.push(sock);
    return sock;
  }

  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'arcade', 'arcade.js'), 'utf8');
  const ctx = {
    window: { ArcadeConfig: arcadeConfig, WyrRenderer: wyrRenderer, io: fakeIo, crypto: {} },
    document: { getElementById: getEl },
    location: { pathname: '/arcade', origin: 'http://localhost:3000' },
    sessionStorage: { getItem: () => null, setItem: () => {} },
    navigator: { clipboard: { writeText: async () => {} } },
    fetch: fetchImpl || (async () => ({ ok: true, json: async () => ({ authenticated: false, cloudMode: false, inviteRequired: false, host: null, profiles: [] }) })),
    setTimeout: (fn) => { return { fn }; },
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
  };
  vm.runInNewContext(src, ctx);
  return { getEl, sockets };
}

test('C8: /arcade logout and profile fetch handlers catch network errors without unhandled rejections', async () => {
  const { getEl } = createArcadeHarness({
    fetchImpl: async (url) => {
      if (url === '/api/auth/me') {
        return { ok: true, json: async () => ({ authenticated: true, cloudMode: false, inviteRequired: false, host: { id: 1, username: 'Coach' }, profiles: [] }) };
      }
      throw new Error('Network offline');
    },
  });

  // 1. Logout handler must not reject when fetch fails
  const logoutHandler = getEl('logoutBtn').getListener('click');
  await assert.doesNotReject(() => logoutHandler());
  assert.ok(getEl('toastBanner').textContent.length > 0, 'Logout error must show user toast');

  // 2. Add profile handler must not reject when fetch fails
  getEl('profileNameInput').value = 'Maya';
  getEl('profileTierSelect').value = 'family_k5';
  const addProfileHandler = getEl('addProfileForm').getListener('submit');
  await assert.doesNotReject(() => addProfileHandler({ preventDefault() {} }));
  assert.ok(getEl('toastBanner').textContent.length > 0, 'Add profile error must show user toast');

  // 3. Delete profile handler must not reject when fetch fails
  const deleteHandler = getEl('profilesList').getListener('click');
  const fakeEvent = {
    target: {
      closest: () => ({ dataset: { deleteProfile: '42' } }),
    },
  };
  await assert.doesNotReject(() => deleteHandler(fakeEvent));
  assert.ok(getEl('toastBanner').textContent.length > 0, 'Delete profile error must show user toast');
});

test('P5: /arcade coalesces back-to-back channel renders and /demo skips JSON.stringify while inspector is hidden', async () => {
  // 1. /arcade coalesces back-to-back PUBLIC_STATE + MC_STATE into a single host render pass
  const { getEl, sockets } = createArcadeHarness();
  const sock = sockets[0];
  let roomCodeWrites = 0;
  let roomCodeVal = '';
  Object.defineProperty(getEl('hostRoomCode'), 'textContent', {
    get() { return roomCodeVal; },
    set(v) { roomCodeWrites += 1; roomCodeVal = v; },
  });

  // Switch role to host via createRoomForm submit
  getEl('launchGameSelect').value = 'would_you_rather';
  getEl('launchModeSelect').value = 'split_vote';
  getEl('launchTopologySelect').value = 'living_room';
  getEl('launchTierSelect').value = 'adult_standard';
  getEl('launchModifierSelect').value = 'classic';
  getEl('launchRoundsSelect').value = '5';
  getEl('createRoomForm').getListener('submit')({ preventDefault() {} });
  sock.emits[0].ack({ ok: true, roomCode: 'ABCD' });

  const pub = { roomCode: 'ABCD', status: 'LOBBY', topology: 'living_room', tier: 'adult_standard', modifier: 'classic', seats: [], game: null };
  const mc = { roomCode: 'ABCD', status: 'LOBBY', canStart: false, game: null };
  sock.fireServer(arcadeConfig.ARCADE_EVENTS.PUBLIC_STATE, pub);
  sock.fireServer(arcadeConfig.ARCADE_EVENTS.MC_STATE, mc);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(roomCodeWrites, 1, 'Back-to-back PUBLIC_STATE + MC_STATE must coalesce into 1 DOM render');

  // 2. /demo skips JSON.stringify while #inspectorDrawer is hidden, then populates when toggled open
  const demoSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'arcade', 'demo.js'), 'utf8');
  const demoEls = new Map();
  function getDemoEl(id) {
    if (!demoEls.has(id)) {
      const classes = new Set(id === 'inspectorDrawer' ? ['hidden'] : []);
      const listeners = new Map();
      demoEls.set(id, {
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
            if (on) classes.add(c);
            else classes.delete(c);
            return on;
          },
          contains(c) { return classes.has(c); },
        },
        setAttribute() {},
        addEventListener(ev, fn) { listeners.set(ev, fn); },
        trigger(ev) { const fn = listeners.get(ev); if (fn) fn(); },
      });
    }
    return demoEls.get(id);
  }
  const demoSocks = [];
  let stringifyCalls = 0;
  const countedJson = {
    stringify(...args) { stringifyCalls += 1; return JSON.stringify(...args); },
    parse: JSON.parse,
  };
  vm.runInNewContext(demoSrc, {
    window: {
      ArcadeConfig: arcadeConfig,
      WyrRenderer: wyrRenderer,
      io() {
        const s = new EventEmitter();
        s.disconnect = () => {};
        const orig = s.emit.bind(s);
        s.emit = () => {};
        s.fireServer = (ev, ...args) => orig(ev, ...args);
        demoSocks.push(s);
        return s;
      },
    },
    document: { getElementById: getDemoEl },
    console,
    Date,
    Set,
    Map,
    JSON: countedJson,
    String,
    Promise,
    queueMicrotask,
  });

  demoSocks[0].fireServer('arcade:inspectorEvent', {
    timestamp: Date.now(),
    phase: 'PROMPT_VOTE',
    publicBoardState: { roomCode: 'DEMO' },
    privatePlayerState: { screenMode: 'INPUT' },
    mcControlState: { canStart: false },
    securityAssertions: { zeroUnrevealedVotesInPublic: true, lookUpLockActive: false },
  });
  assert.equal(stringifyCalls, 0, 'Hidden inspector drawer must not run JSON.stringify on incoming packets');

  // Toggling inspector open flushes the latest snapshot once
  getDemoEl('toggleInspectorBtn').trigger('click');
  assert.equal(stringifyCalls, 3, 'Opening inspector drawer must render the 3 channel JSON panes');
  assert.equal(getDemoEl('jsonPublic').textContent.includes('"DEMO"'), true);
});

test('S3: shared WyrRenderer eliminates duplicated TV/Phone rendering between arcade.js and demo.js', () => {
  const root = path.join(__dirname, '..');
  const rendererPath = path.join(root, 'public', 'arcade', 'wyrRenderer.js');
  assert.equal(fs.existsSync(rendererPath), true, 'public/arcade/wyrRenderer.js must exist');

  const renderer = require(rendererPath);
  assert.equal(typeof renderer.renderLeaderboardHtml, 'function');
  assert.equal(typeof renderer.renderWyrBoard, 'function');
  assert.equal(typeof renderer.renderWyrPhone, 'function');

  // Leaderboard rendering escapes HTML safely
  const html = renderer.renderLeaderboardHtml(
    [{ emoji: '🦊', name: '<Alice>', score: 150 }],
    arcadeConfig.escapeHtml
  );
  assert.equal(html.includes('&lt;Alice&gt;'), true);
  assert.equal(html.includes('150 pts'), true);

  // Both arcade.js and demo.js delegate to WyrRenderer, and both HTML pages load it
  const arcadeJs = fs.readFileSync(path.join(root, 'public', 'arcade', 'arcade.js'), 'utf8');
  const demoJs = fs.readFileSync(path.join(root, 'public', 'arcade', 'demo.js'), 'utf8');
  const arcadeHtml = fs.readFileSync(path.join(root, 'public', 'arcade', 'index.html'), 'utf8');
  const demoHtml = fs.readFileSync(path.join(root, 'public', 'arcade', 'demo.html'), 'utf8');
  assert.equal(arcadeJs.includes('WyrRenderer'), true, 'arcade.js must use shared WyrRenderer');
  assert.equal(demoJs.includes('WyrRenderer'), true, 'demo.js must use shared WyrRenderer');
  assert.equal(arcadeHtml.includes('/arcade/wyrRenderer.js'), true);
  assert.equal(demoHtml.includes('/arcade/wyrRenderer.js'), true);
});
