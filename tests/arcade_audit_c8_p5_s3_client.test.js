'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const EventEmitter = require('node:events');

const arcadeConfig = require('../public/shared/arcade-config');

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
    window: { ArcadeConfig: arcadeConfig, io: fakeIo, crypto: {} },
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
