'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const arcadeConfig = require('../public/shared/arcade-config');
const triviaCar = require('../public/shared/games/triviaCar');
const wouldYouRather = require('../public/shared/games/wouldYouRather');
const { EVENTS } = require('../public/shared/socket-helpers');

function createClassList(initial = []) {
  const set = new Set(initial);
  return {
    add: (...cls) => cls.forEach((c) => set.add(c)),
    remove: (...cls) => cls.forEach((c) => set.delete(c)),
    toggle: (c, force) => {
      if (force === undefined) {
        if (set.has(c)) { set.delete(c); return false; }
        set.add(c); return true;
      }
      if (force) set.add(c);
      else set.delete(c);
      return Boolean(force);
    },
    contains: (c) => set.has(c),
  };
}

function createFakeEl(id = '') {
  const listeners = new Map();
  const attrs = new Map();
  const children = [];
  return {
    id,
    value: '',
    textContent: '',
    innerHTML: '',
    className: '',
    disabled: false,
    classList: createClassList(),
    children,
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    appendChild(child) { children.push(child); return child; },
    querySelector() { return null; },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    async trigger(type, ev = {}) {
      const fns = listeners.get(type) || [];
      for (const fn of fns) await fn(ev);
    },
  };
}

function bootCarRunner({ initialQueue = [], fetchImpl }) {
  const storage = new Map();
  storage.set('arcade_offline_sync_queue', JSON.stringify(initialQueue));
  const elements = new Map();
  const getEl = (id) => {
    if (!elements.has(id)) elements.set(id, createFakeEl(id));
    return elements.get(id);
  };
  const winListeners = new Map();
  const windowObj = {
    ArcadeConfig: arcadeConfig,
    ArcadeGames: { trivia_car: triviaCar, would_you_rather: wouldYouRather },
    CarAudioEngine: {
      createCarAudioEngine: () => ({
        isMuted: () => false,
        setMuted: () => {},
        playRadioCue: () => {},
        cancel: () => {},
        requestWakeLock: async () => ({ active: false }),
        releaseWakeLock: () => {},
      }),
    },
    crypto: { randomUUID: () => `uuid-${Math.random().toString(16).slice(2, 10)}` },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    dispatchWindowEvent(type) {
      for (const fn of (winListeners.get(type) || [])) fn();
    },
  };
  const ctx = {
    window: windowObj,
    document: {
      getElementById: getEl,
      createElement: () => createFakeEl(),
    },
    navigator: {},
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => { storage.set(k, String(v)); },
    },
    fetch: fetchImpl,
    console: { warn: () => {}, log: () => {}, error: () => {} },
    setTimeout: (fn, ms) => { const id = setTimeout(fn, ms); if (id && id.unref) id.unref(); return id; },
    clearTimeout,
  };
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'arcade', 'carOfflineRunner.js'), 'utf8');
  vm.runInNewContext(src, ctx);
  return { elements, getEl, storage, windowObj };
}

test('Blind L5: carOfflineRunner.flushSyncQueue serializes concurrent flushes and preserves mid-flight queued games', async () => {
  const postedUuids = [];
  const resolvers = [];
  let inFlightNow = 0;
  let maxConcurrentFetches = 0;

  const fetchImpl = async (_url, opts) => {
    inFlightNow += 1;
    if (inFlightNow > maxConcurrentFetches) maxConcurrentFetches = inFlightNow;
    const body = JSON.parse(opts.body);
    postedUuids.push(body.clientGameUuid);
    return new Promise((resolve) => {
      resolvers.push(() => {
        inFlightNow -= 1;
        resolve({ ok: true, status: 201, json: async () => ({ ok: true }) });
      });
    });
  };

  const harness = bootCarRunner({
    initialQueue: [{ clientGameUuid: 'game-1', gameId: 'trivia_car', summary: { score: 100 } }],
    fetchImpl,
  });

  // Wait a tick for boot flushSyncQueue() to start fetching game-1
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(postedUuids, ['game-1']);
  assert.equal(resolvers.length, 1);

  // While game-1 POST is still in flight, append game-2 to localStorage and fire 'online'
  const current = JSON.parse(harness.storage.get('arcade_offline_sync_queue'));
  current.push({ clientGameUuid: 'game-2', gameId: 'trivia_car', summary: { score: 200 } });
  harness.storage.set('arcade_offline_sync_queue', JSON.stringify(current));
  harness.windowObj.dispatchWindowEvent('online');

  await new Promise((r) => setImmediate(r));
  // Mutex must prevent a duplicate overlapping POST while game-1 is in flight
  assert.equal(maxConcurrentFetches, 1, 'flushSyncQueue must never run two concurrent fetch passes');
  assert.deepEqual(postedUuids, ['game-1']);

  // Resolve game-1 -> re-read merge keeps game-2 and triggers pass 2 automatically
  resolvers.shift()();
  await new Promise((r) => setTimeout(r, 15));
  assert.deepEqual(postedUuids, ['game-1', 'game-2'], 'game-2 queued mid-flight must not be lost');
  assert.equal(resolvers.length, 1);

  // Resolve game-2 -> queue drains completely
  resolvers.shift()();
  await new Promise((r) => setTimeout(r, 15));
  assert.deepEqual(JSON.parse(harness.storage.get('arcade_offline_sync_queue')), []);
  assert.equal(maxConcurrentFetches, 1);
});

test('Blind L8: HTML viewports allow pinch-zoom, lifeline bar sits below pause overlay, and Hint button locks against double-tap', () => {
  const root = path.join(__dirname, '..');
  for (const rel of [
    'public/player/index.html',
    'public/arcade/index.html',
    'public/arcade/car.html',
    'public/arcade/demo.html',
    'public/host/index.html',
  ]) {
    const html = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.equal(/user-scalable\s*=\s*no/i.test(html), false, `${rel} must not set user-scalable=no`);
    assert.equal(/maximum-scale\s*=\s*1(\.0)?/i.test(html), false, `${rel} must not set maximum-scale=1.0`);
  }

  const playerHtml = fs.readFileSync(path.join(root, 'public', 'player', 'index.html'), 'utf8');
  assert.equal(playerHtml.includes('id="phonePauseOverlay"') && playerHtml.includes('role="dialog"'), true);
  assert.equal(playerHtml.includes('id="phoneToast"') && playerHtml.includes('role="alert"'), true);

  const polishCss = fs.readFileSync(path.join(root, 'public', 'shared', 'visual-polish.css'), 'utf8');
  const playerCss = fs.readFileSync(path.join(root, 'public', 'player', 'player.css'), 'utf8');
  const barZMatch = polishCss.match(/\.lifeline-bar\s*\{[\s\S]*?z-index:\s*(\d+)/);
  const pauseZMatch = playerCss.match(/\.reconnect-overlay\s*\{[\s\S]*?z-index:\s*(\d+)/);
  assert.ok(barZMatch && pauseZMatch, 'Both .lifeline-bar and .reconnect-overlay z-index rules must exist');
  assert.ok(
    Number(barZMatch[1]) < Number(pauseZMatch[1]),
    `Expected .lifeline-bar z-index (${barZMatch[1]}) < .reconnect-overlay z-index (${pauseZMatch[1]})`
  );

  // Runtime double-tap lock test on lifeline-bar.js
  const created = new Map();
  const bodyChildren = [];
  const socketHandlers = new Map();
  const emitted = [];
  const fakeSocket = {
    id: 'p1',
    on(ev, fn) { socketHandlers.set(ev, fn); },
    emit(ev, payload) { emitted.push({ ev, payload }); },
  };
  const ctx = {
    EVENTS,
    window: {
      __wwPlayerSocket: fakeSocket,
      addEventListener: () => {},
    },
    document: {
      readyState: 'complete',
      body: {
        appendChild(el) {
          bodyChildren.push(el);
          if (el.id) created.set(el.id, el);
          for (const ch of (el.children || [])) {
            if (ch.id) created.set(ch.id, ch);
            for (const g of (ch.children || [])) {
              if (g.id) created.set(g.id, g);
            }
          }
          return el;
        },
      },
      createElement: () => createFakeEl(),
      getElementById: () => null,
      addEventListener: () => {},
    },
    setTimeout: (fn, ms) => { const id = setTimeout(fn, ms); if (id && id.unref) id.unref(); return id; },
    clearTimeout,
  };
  const barSrc = fs.readFileSync(path.join(root, 'public', 'player', 'lifeline-bar.js'), 'utf8');
  vm.runInNewContext(barSrc, ctx);

  // Give player 2 hints and start a question
  socketHandlers.get(EVENTS.GAME_LIFELINE_UPDATE)({ wallet: { hints: 2, phoneAFriend: 1 } });
  socketHandlers.get(EVENTS.GAME_QUESTION_PLAYER)({});

  const hintBtn = created.get('lifelineHintBtn');
  assert.ok(hintBtn, 'lifelineHintBtn must be mounted');
  assert.equal(hintBtn.disabled, false);

  // Rapid double-tap before server replies -> only 1 PLAYER_USE_HINT emitted
  hintBtn.trigger('click');
  hintBtn.trigger('click');
  assert.equal(emitted.filter((e) => e.ev === EVENTS.PLAYER_USE_HINT).length, 1);
  assert.equal(hintBtn.disabled, true);
  assert.equal(hintBtn.getAttribute('aria-busy'), 'true');

  // Server grants Hint 1 -> unlocks for Hint 2
  socketHandlers.get(EVENTS.GAME_HINT_GRANTED)({ step: 1, hintText: 'Clue 1', wallet: { hints: 1, phoneAFriend: 1 } });
  assert.equal(hintBtn.disabled, false);
  assert.equal(hintBtn.getAttribute('aria-busy'), 'false');

  // Click again -> emits 2nd hint, and GAME_ERROR clears pending state if rejected
  hintBtn.trigger('click');
  assert.equal(emitted.filter((e) => e.ev === EVENTS.PLAYER_USE_HINT).length, 2);
  assert.equal(hintBtn.disabled, true);
  socketHandlers.get(EVENTS.GAME_ERROR)({ message: 'Not available' });
  assert.equal(hintBtn.disabled, false);
});

test('Blind L12: Car trivia fallback stays inside youth tiers and refuses adult-only questions for family_k5', async () => {
  // Case 1: family_k5 with 0 exact matches falls back to sibling youth tier family_5_12, never adult_hard
  const capturedQuestions = [];
  const origCreate = triviaCar.createInitialState;
  const wrappedTrivia = Object.assign({}, triviaCar, {
    createInitialState(opts) {
      capturedQuestions.push(opts.questions);
      return origCreate(opts);
    },
  });

  const packWithSiblingYouth = {
    questions: [
      { id: 'q-adult', tiers: ['adult_hard'], modifiers: ['classic'], category: 'Hard', question: 'Adult Q?', options: ['A', 'B', 'C', 'D'], correctIndex: 0 },
      { id: 'q-kid', tiers: ['family_5_12'], modifiers: ['classic'], category: 'Kids', question: 'Kid Q?', options: ['A', 'B', 'C', 'D'], correctIndex: 1 },
    ],
  };

  const harness1 = bootCarRunner({
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => packWithSiblingYouth }),
  });
  harness1.windowObj.ArcadeGames.trivia_car = wrappedTrivia;
  harness1.getEl('carGameSelect').value = 'trivia_car';
  harness1.getEl('carTierSelect').value = 'family_k5';
  harness1.getEl('carModifierSelect').value = 'classic';
  harness1.getEl('carRoundsSelect').value = '4';
  harness1.getEl('carPlayersInput').value = 'Maya';

  await harness1.getEl('carSetupForm').trigger('submit', { preventDefault: () => {} });
  assert.equal(capturedQuestions.length, 1);
  assert.deepEqual(capturedQuestions[0].map((q) => q.id), ['q-kid'], 'family_k5 must prefer family_5_12 and never include adult_hard');

  // Case 2: pack with ONLY adult_hard questions must NOT serve adult questions to family_k5
  const adultOnlyPack = {
    questions: [
      { id: 'q-adult-only', tiers: ['adult_hard'], modifiers: ['classic'], category: 'Hard', question: 'Adult Only?', options: ['A', 'B', 'C', 'D'], correctIndex: 0 },
    ],
  };
  const harness2 = bootCarRunner({
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => adultOnlyPack }),
  });
  harness2.getEl('carGameSelect').value = 'trivia_car';
  harness2.getEl('carTierSelect').value = 'family_k5';
  harness2.getEl('carModifierSelect').value = 'classic';
  harness2.getEl('carRoundsSelect').value = '4';
  harness2.getEl('carPlayersInput').value = 'Maya';

  await harness2.getEl('carSetupForm').trigger('submit', { preventDefault: () => {} });
  assert.equal(
    harness2.getEl('carToast').classList.contains('hidden'),
    false,
    'Starting family_k5 on an adult-only pack must fail closed and display a toast instead of serving adult trivia'
  );
});
