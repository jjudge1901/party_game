'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { createRoomManager } = require('../server/engine/roomManager');
const arcadeConfig = require('../public/shared/arcade-config');
const wyrRenderer = require('../public/arcade/wyrRenderer');

const { ARCADE_EVENTS, sanitizeTier, isYouthTier } = arcadeConfig;

function createFakeNamespace() {
  const sockets = new Map();
  function makeSocket(id) {
    const sock = { id, emitted: [], emit(event, payload) { this.emitted.push({ event, payload }); } };
    sockets.set(id, sock);
    return sock;
  }
  return { sockets, makeSocket };
}

test('Blind M6: sanitizeTier and joinRoom default missing/invalid tiers to fail-safe Youth (family_5_12)', () => {
  for (const bad of [undefined, null, '', 'invalid_tier', { toString: 1 }]) {
    const res = sanitizeTier(bad);
    assert.equal(res, 'family_5_12');
    assert.equal(isYouthTier(res), true);
  }
  assert.equal(sanitizeTier('adult_standard'), 'adult_standard');

  const ns = createFakeNamespace();
  const rm = createRoomManager({ namespace: ns });
  const host = ns.makeSocket('m6-host');
  const spicyRoom = rm.createRoom({ hostSocket: host, tier: 'adult_standard', modifier: 'spicy_18' });
  assert.equal(spicyRoom.room.modifier, 'spicy_18');

  // Guest omitting tier is treated as Youth and blocked from Spicy 18+
  const guest = ns.makeSocket('m6-guest');
  const blocked = rm.joinRoom({ socket: guest, roomCode: spicyRoom.room.code, name: 'Kid', confirmed18Plus: true });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, 'YOUTH_BLOCKED_FROM_SPICY');

  // Guest omitting tier in a classic room prevents upgrading to Spicy 18+
  const host2 = ns.makeSocket('m6-host-2');
  const classicRoom = rm.createRoom({ hostSocket: host2, tier: 'adult_standard', modifier: 'classic' });
  const joined = rm.joinRoom({ socket: ns.makeSocket('m6-guest-2'), roomCode: classicRoom.room.code, name: 'Kid2', confirmed18Plus: true });
  assert.equal(joined.ok, true);
  assert.equal(joined.seat.isYouth, true);
  const upg = rm.updateRoomConfig({ socketId: host2.id, roomCode: classicRoom.room.code, modifier: 'spicy_18' });
  assert.equal(upg.ok, false);
  assert.equal(upg.code, 'SPICY_BLOCKED_BY_YOUTH');
});

test('Blind M6: room.isDemo explicitly refuses spicy_18 even with all-adult confirmed seats (independent of bot roster)', () => {
  const ns = createFakeNamespace();
  const rm = createRoomManager({ namespace: ns });
  const host = ns.makeSocket('demo-host');

  // Creating a demo room with spicy_18 forces weird_wild
  const created = rm.createRoom({
    hostSocket: host,
    tier: 'adult_standard',
    modifier: 'spicy_18',
    isDemo: true,
  });
  assert.equal(created.ok, true);
  assert.equal(created.room.modifier, 'weird_wild');
  assert.equal(rm.buildPublicState(created.room).spicyAllowed, false);

  // Even with ONLY confirmed adult seats (zero youth bots), demo room still rejects spicy_18
  rm.joinRoom({ socket: ns.makeSocket('adult-1'), roomCode: created.room.code, name: 'Adult1', tier: 'adult_standard', confirmed18Plus: true });
  const res = rm.updateRoomConfig({ socketId: host.id, roomCode: created.room.code, modifier: 'spicy_18' });
  assert.equal(res.ok, false);
  assert.equal(res.code, 'DEMO_SPICY_FORBIDDEN');
  assert.equal(created.room.modifier, 'weird_wild');
});

test('Blind M6: updateRoomConfig validates atomically without leaving partial room.tier mutations on rejection', () => {
  const ns = createFakeNamespace();
  const rm = createRoomManager({ namespace: ns });
  const host = ns.makeSocket('atomic-host');

  const created = rm.createRoom({ hostSocket: host, tier: 'adult_standard', modifier: 'spicy_18' });
  assert.equal(created.room.tier, 'adult_standard');
  assert.equal(created.room.modifier, 'spicy_18');

  // Contradictory update { tier: 'family_k5', modifier: 'spicy_18' } must reject AND leave room.tier untouched
  const bad = rm.updateRoomConfig({
    socketId: host.id,
    roomCode: created.room.code,
    tier: 'family_k5',
    modifier: 'spicy_18',
  });
  assert.equal(bad.ok, false);
  assert.equal(bad.code, 'SPICY_BLOCKED_BY_YOUTH');
  assert.equal(created.room.tier, 'adult_standard', 'Rejected update must not partially mutate room.tier');
  assert.equal(created.room.modifier, 'spicy_18', 'Rejected update must not partially mutate room.modifier');

  // Explicit downgrade of tier alone atomically clears spicy_18 -> classic
  const downgraded = rm.updateRoomConfig({
    socketId: host.id,
    roomCode: created.room.code,
    tier: 'family_k5',
  });
  assert.equal(downgraded.ok, true);
  assert.equal(created.room.tier, 'family_k5');
  assert.equal(created.room.modifier, 'classic');
});

test('Blind M6 client: /arcade guest join tier starts unselected/required and blocks submit until chosen', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'arcade', 'index.html'), 'utf8');
  assert.ok(html.includes('<select id="joinTierSelect" required></select>'));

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
    sock.emit = (ev, payload, ack) => { sock.emits.push({ ev, payload, ack }); };
    sockets.push(sock);
    return sock;
  }

  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'arcade', 'arcade.js'), 'utf8');
  vm.runInNewContext(src, {
    window: { ArcadeConfig: arcadeConfig, WyrRenderer: wyrRenderer, io: fakeIo, crypto: {} },
    document: { getElementById: getEl },
    location: { pathname: '/join/ABCD', origin: 'http://localhost:3000' },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    navigator: { clipboard: { writeText: async () => {} } },
    fetch: async () => ({ ok: true, json: async () => ({ authenticated: false, cloudMode: false, inviteRequired: false, host: null, profiles: [] }) }),
    setTimeout: (fn) => ({ fn }),
    clearTimeout: () => {},
    encodeURIComponent,
    console,
    Date, Set, Map, Math, JSON, String, Number, Boolean, Array, Object,
  });

  // Guest tier select starts empty (never defaults to adult_standard)
  assert.equal(getEl('joinTierSelect').value, '');
  assert.ok(getEl('joinTierSelect').innerHTML.includes('value="" selected disabled'));

  // Submitting without choosing a tier blocks JOIN_ROOM and shows a toast
  getEl('joinCodeInput').value = 'ABCD';
  getEl('joinNameInput').value = 'Alex';
  getEl('joinRoomForm').getListener('submit')({ preventDefault() {} });
  assert.equal(sockets[0].emits.some((e) => e.ev === ARCADE_EVENTS.JOIN_ROOM), false);
  assert.match(getEl('toastBanner').textContent, /Tier/i);
});
