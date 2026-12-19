'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const auth = require('../server/auth');
const { createRoomManager } = require('../server/engine/roomManager');
const { createDemoSandbox, DEFAULT_MAX_DEMO_ROOMS_PER_IP } = require('../server/engine/demoSandbox');
const arcadeConfig = require('../public/shared/arcade-config');
const wyrRenderer = require('../public/arcade/wyrRenderer');

function createFakeNamespace() {
  const sockets = new Map();
  function makeSocket(id) {
    const sock = { id, emitted: [], emit(event, payload) { this.emitted.push({ event, payload }); } };
    sockets.set(id, sock);
    return sock;
  }
  return { sockets, makeSocket };
}

test('Blind M2: one IP cannot exhaust global /demo capacity (capped per IP while other visitors still succeed)', () => {
  const ns = createFakeNamespace();
  const rm = createRoomManager({ namespace: ns });
  const sandbox = createDemoSandbox({ roomManager: rm, namespace: ns, maxDemoRooms: 10 });

  assert.equal(DEFAULT_MAX_DEMO_ROOMS_PER_IP, 2);

  // Attacker opens multiple sockets from one IP: capped at 2 active demo rooms
  const s1 = sandbox.createDemoSession({ hostSocket: ns.makeSocket('a1'), clientIp: '198.51.100.1' });
  const s2 = sandbox.createDemoSession({ hostSocket: ns.makeSocket('a2'), clientIp: '198.51.100.1' });
  const s3 = sandbox.createDemoSession({ hostSocket: ns.makeSocket('a3'), clientIp: '198.51.100.1' });

  assert.equal(s1.ok, true);
  assert.equal(s2.ok, true);
  assert.equal(s3.ok, false);
  assert.equal(s3.code, 'DEMO_IP_LIMIT_REACHED');

  // Legitimate visitor from a different IP launches without issue
  const visitor = sandbox.createDemoSession({ hostSocket: ns.makeSocket('v1'), clientIp: '203.0.113.50' });
  assert.equal(visitor.ok, true);

  // Closing one attacker tab frees their per-IP slot again
  sandbox.handleHostDisconnect('a1');
  const s4 = sandbox.createDemoSession({ hostSocket: ns.makeSocket('a4'), clientIp: '198.51.100.1' });
  assert.equal(s4.ok, true);
});

test('Blind M2: reconfiguring an open /demo socket replaces its room without consuming rate-limit tokens', () => {
  const ns = createFakeNamespace();
  const rm = createRoomManager({ namespace: ns });
  const limiter = auth.createRateLimiter({ max: 2, windowMs: 60_000 });
  const sandbox = createDemoSandbox({ roomManager: rm, namespace: ns, rateLimiter: limiter });

  const tv = ns.makeSocket('tv-reviewer');
  const initial = sandbox.createDemoSession({ hostSocket: tv, topology: 'living_room', mode: 'split_vote', clientIp: '203.0.113.7' });
  assert.equal(initial.ok, true);
  let prevCode = initial.roomCode;

  // Switching mode/topology 6 times on the same socket never hits the max:2 rate limit and never leaks rooms
  for (let i = 0; i < 6; i += 1) {
    const next = sandbox.createDemoSession({
      hostSocket: tv,
      topology: i % 2 === 0 ? 'airport' : 'living_room',
      mode: i % 2 === 0 ? 'predict_spotlight' : 'split_vote',
      clientIp: '203.0.113.7',
    });
    assert.equal(next.ok, true, `Reconfigure #${i + 1} should succeed without rate-limiting`);
    assert.equal(sandbox.isDemoRoom(prevCode), false, 'Old demo room must be cleaned up on reconfigure');
    assert.equal(rm.roomCount(), 1);
    prevCode = next.roomCode;
  }
});

test('Blind M2 client: mode/topology dropdown changes reuse the connected TV socket and keep rendering state', async () => {
  const elements = new Map();
  function getEl(id) {
    if (!elements.has(id)) {
      const classes = new Set();
      const listeners = new Map();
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

  const demoSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'arcade', 'demo.js'), 'utf8');
  vm.runInNewContext(demoSrc, {
    window: { ArcadeConfig: arcadeConfig, WyrRenderer: wyrRenderer, io: fakeIo },
    document: { getElementById: getEl },
    console, Date, Set, Map, JSON, String,
  });

  // Initial connect creates tv1 and phone1
  const tv1 = createdSockets[0];
  tv1.fireServer('connect');
  tv1.emits[0].ack({ ok: true, roomCode: 'RM01' });
  const phone1 = createdSockets[1];
  assert.equal(createdSockets.length, 2);

  // Switch topology dropdown while tv1 is connected -> reuses tv1, disconnects phone1, emits new START_DEMO on tv1
  getEl('demoTopologySelect').value = 'airport';
  getEl('demoTopologySelect').trigger('change');
  assert.equal(tv1.disconnected, false, 'Dropdown change must reuse open tvSocket instead of disconnecting');
  assert.equal(phone1.disconnected, true, 'Old phoneSocket must be disconnected on reconfigure');
  assert.equal(tv1.emits.filter((e) => e.ev === arcadeConfig.ARCADE_EVENTS.START_DEMO).length, 2);
  assert.equal(tv1.emits[1].payload.topology, 'airport');

  // Ack the reconfigured session and verify PUBLIC_STATE still renders on reused tv1
  tv1.emits[1].ack({ ok: true, roomCode: 'RM02' });
  tv1.fireServer(arcadeConfig.ARCADE_EVENTS.PUBLIC_STATE, {
    roomCode: 'RM02',
    status: 'LOBBY',
    topology: 'airport',
    tier: 'adult_standard',
    modifier: 'weird_wild',
    seats: [],
    game: null,
  });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(getEl('demoRoomCode').textContent, 'RM02', 'Reused tvSocket must keep rendering PUBLIC_STATE');
});
