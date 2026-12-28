'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');

function makeMockEl(id) {
  const classes = new Set();
  const listeners = new Map();
  const attrs = new Map();
  return {
    id,
    textContent: '',
    src: '',
    style: {},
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
    trigger(ev, payload) { const fn = listeners.get(ev); if (fn) fn(payload); },
  };
}

function loadStageInContext({ sessionStore = new Map(), localStore = new Map(), reducedMotion = false } = {}) {
  const src = fs.readFileSync(path.join(ROOT, 'public', 'arcade', 'stageController.js'), 'utf8');
  const timers = [];
  const cleared = new Set();
  let nextTimerId = 0;
  const sandbox = {
    globalThis: null,
    localStorage: {
      getItem: (k) => (localStore.has(k) ? localStore.get(k) : null),
      setItem: (k, v) => { localStore.set(k, String(v)); },
    },
    sessionStorage: {
      getItem: (k) => (sessionStore.has(k) ? sessionStore.get(k) : null),
      setItem: (k, v) => { sessionStore.set(k, String(v)); },
    },
    matchMedia: () => ({ matches: reducedMotion }),
    setTimeout: (fn, ms) => {
      nextTimerId += 1;
      const id = nextTimerId;
      timers.push({ id, fn, ms });
      return id;
    },
    clearTimeout: (id) => { cleared.add(id); },
    Object,
    Boolean,
    String,
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(src, sandbox);
  return {
    ArcadeStage: sandbox.ArcadeStage,
    runTimers() {
      let guard = 0;
      while (timers.length > 0 && guard < 20) {
        guard += 1;
        const pending = timers.splice(0, timers.length);
        for (const t of pending) {
          if (!cleared.has(t.id)) t.fn();
        }
      }
    },
  };
}

function loadAudioInContext({ localStore = new Map(), ambienceUrl = null } = {}) {
  const src = fs.readFileSync(path.join(ROOT, 'public', 'shared', 'arcade-audio.js'), 'utf8');
  const audioInstances = [];
  let oscCount = 0;
  let bufferSrcCount = 0;

  class FakeAudioContext {
    constructor() {
      this.state = 'running';
      this.currentTime = 0;
      this.sampleRate = 8000;
      this.destination = {};
    }
    createOscillator() {
      oscCount += 1;
      return {
        type: 'sine',
        frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
        connect() {},
        start() {},
        stop() {},
      };
    }
    createGain() {
      return {
        gain: {
          value: 0.25,
          setValueAtTime() {},
          linearRampToValueAtTime() {},
          exponentialRampToValueAtTime() {},
          cancelScheduledValues() {},
        },
        connect() {},
        disconnect() {},
      };
    }
    createBuffer(_ch, len) {
      return { getChannelData: () => new Float32Array(len) };
    }
    createBufferSource() {
      bufferSrcCount += 1;
      return { buffer: null, loop: false, connect() {}, start() {}, stop() {} };
    }
    createBiquadFilter() {
      return {
        type: 'bandpass',
        frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
        Q: { value: 1 },
        connect() {},
      };
    }
  }

  class FakeHtmlAudio {
    constructor(url) {
      this.url = url;
      this.loop = false;
      this.volume = 1;
      this.currentTime = 0;
      this.played = false;
      this.paused = false;
      audioInstances.push(this);
    }
    play() { this.played = true; return Promise.resolve(); }
    pause() { this.paused = true; }
  }

  const sandbox = {
    globalThis: null,
    AudioContext: FakeAudioContext,
    Audio: FakeHtmlAudio,
    DJ_AMBIENCE_AUDIO_URL: ambienceUrl,
    localStorage: {
      getItem: (k) => (localStore.has(k) ? localStore.get(k) : null),
      setItem: (k, v) => { localStore.set(k, String(v)); },
    },
    setTimeout: () => 1,
    clearTimeout: () => {},
    Math,
    Float32Array,
    console,
    Boolean,
    String,
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(src, sandbox);
  return {
    ArcadeAudio: sandbox.ArcadeAudio,
    audioInstances,
    getCounts: () => ({ oscCount, bufferSrcCount }),
  };
}

test('A10.2: Option 1 + 3 Hybrid Style B pixel-art sliding doors HTML, WebP assets (<120 KB total), replay pill, and perf/a11y CSS guardrails', () => {
  const html = fs.readFileSync(path.join(ROOT, 'public', 'arcade', 'index.html'), 'utf8');
  const arcadeCss = fs.readFileSync(path.join(ROOT, 'public', 'arcade', 'arcade.css'), 'utf8');
  const themeCss = fs.readFileSync(path.join(ROOT, 'public', 'shared', 'doublejs-theme.css'), 'utf8');
  const demoCss = fs.readFileSync(path.join(ROOT, 'public', 'arcade', 'demo.css'), 'utf8');

  // Option 1 + 3 hybrid pixel-art WebP door panels exist and stay lightweight (<120 KB combined)
  const doorFiles = ['door_transom_style_b.webp', 'door_left_style_b.webp', 'door_right_style_b.webp'];
  let totalBytes = 0;
  for (const fname of doorFiles) {
    const fpath = path.join(ROOT, 'public', 'assets', 'arcade', fname);
    assert.equal(fs.existsSync(fpath), true, `${fname} must exist in public/assets/arcade/`);
    totalBytes += fs.statSync(fpath).size;
  }
  assert.ok(totalBytes < 120 * 1024, `Combined pixel-art door WebPs must be < 120 KB (got ${totalBytes} bytes)`);

  // Option 1 + 3 hybrid DOM elements wired to pixel-art WebP slices inside camera stage
  assert.equal(html.includes('id="djDoorsOverlay"'), true, 'Sliding doors overlay required');
  assert.equal(html.includes('/assets/arcade/door_transom_style_b.webp'), true, 'Rainbow transom pixel-art WebP required');
  assert.equal(html.includes('/assets/arcade/door_left_style_b.webp'), true, 'Left sliding door pixel-art WebP required');
  assert.equal(html.includes('/assets/arcade/door_right_style_b.webp'), true, 'Right sliding door pixel-art WebP required');
  assert.equal(html.includes('ENTER ARCADE'), true, 'ENTER ARCADE prompt badge required');
  assert.equal(html.includes('id="djReplayDoorsBtn"'), true, 'Temporary removable DOOR replay pill required');

  // Style B 16-bit animations + zero heavy blur(>=50px) / zero Google Fonts
  assert.equal(arcadeCss.includes('@keyframes djPixelCabinetPulse'), true, 'Cabinet hover pixel pulse animation required');
  assert.equal(arcadeCss.includes('@keyframes djCursorBlink'), true, 'CTA cursor blink keyframe required');
  assert.equal(themeCss.includes('@keyframes djCoinSpin'), true, 'JJ coin spin keyframe required');
  assert.equal(themeCss.includes('@keyframes djPixelPop'), true, 'Stepped pixel pop keyframe required');
  for (const [name, css] of [['arcade.css', arcadeCss], ['doublejs-theme.css', themeCss], ['demo.css', demoCss]]) {
    assert.equal(css.includes('fonts.googleapis.com'), false, `${name} must not import external fonts`);
    assert.equal(/blur\((?:[5-9]\d|\d{3,})px\)/.test(css), false, `${name} must not use blur(>=50px)`);
  }
});

test('A10.2: StageController doors start quiet/closed once per session, unlock audio on tap, skip on 2nd tap, fade audio at cabinet, and support replay', () => {
  const sessionStore = new Map();
  const { ArcadeStage, runTimers } = loadStageInContext({ sessionStore });

  const els = new Map();
  const getEl = (id) => { if (!els.has(id)) els.set(id, makeMockEl(id)); return els.get(id); };
  ['djEntranceStage', 'arcadeAppShell', 'djStageCamera', 'djDoorsOverlay', 'djDoorsSeamFlash', 'djReplayDoorsBtn', 'djSoundToggleBtn'].forEach(getEl);

  const docListeners = new Map();
  const fakeDoc = {
    documentElement: { setAttribute() {} },
    getElementById: getEl,
    addEventListener(ev, fn) { docListeners.set(ev, fn); },
  };

  let soundEnabled = false;
  const calls = [];
  const fakeAudio = {
    isEnabled: () => soundEnabled,
    isExplicitlyMuted: () => false,
    setEnabled: (v) => { soundEnabled = Boolean(v); calls.push(`setEnabled:${soundEnabled}`); return soundEnabled; },
    playDoorOpen: () => { calls.push('playDoorOpen'); return true; },
    startFloorAmbience: () => { calls.push('startFloorAmbience'); return true; },
    stopFloorAmbience: () => { calls.push('stopFloorAmbience'); return true; },
    playCabinetDegauss: () => { calls.push('playCabinetDegauss'); return true; },
    playButtonClack: () => { calls.push('playButtonClack'); return true; },
  };

  const entered = [];
  const ctrl = ArcadeStage.createStageController({
    document: fakeDoc,
    audio: fakeAudio,
    onEnterCabinet: (id) => entered.push(id),
  });

  // 1. Fresh session starts DOORS_CLOSED and completely quiet (zero audio calls)
  assert.equal(ctrl.init({ pathname: '/arcade' }), ArcadeStage.STATES.DOORS_CLOSED);
  assert.deepEqual(calls, []);
  assert.equal(getEl('djDoorsOverlay').classList.contains('hidden'), false);
  assert.equal(getEl('djEntranceStage').classList.contains('dj-doors-closed'), true);

  // 2. Clicking doors unlocks audio, plays door open + lively ambience, slides open
  getEl('djDoorsOverlay').trigger('click', { stopPropagation() {} });
  assert.equal(ctrl.getState(), ArcadeStage.STATES.DOORS_OPENING);
  assert.equal(sessionStore.get('dj_doors_opened'), '1');
  assert.equal(soundEnabled, true);
  assert.deepEqual(calls, ['setEnabled:true', 'playDoorOpen', 'startFloorAmbience']);

  // 3. Second tap mid-slide skips straight to ENTRANCE
  getEl('djDoorsOverlay').trigger('click', { stopPropagation() {} });
  assert.equal(ctrl.getState(), ArcadeStage.STATES.ENTRANCE);
  assert.equal(getEl('djDoorsOverlay').classList.contains('hidden'), true);

  // 4. Walking up to a cabinet fades out floor ambience cleanly
  ctrl.walkUpToCabinet('would_you_rather');
  assert.equal(calls.includes('stopFloorAmbience'), true, 'Approaching a cabinet must stop floor ambience');
  runTimers();
  assert.deepEqual(entered, ['would_you_rather']);

  // 5. Returning to floor via ESC does NOT re-close doors
  ctrl.returnToEntrance();
  assert.equal(ctrl.getState(), ArcadeStage.STATES.ENTRANCE);

  // 6. Temporary DOOR replay pill re-closes doors quietly so guests can watch again
  getEl('djReplayDoorsBtn').trigger('click');
  assert.equal(ctrl.getState(), ArcadeStage.STATES.DOORS_CLOSED);

  // 7. New StageController in same session skips doors (sessionStorage guard)
  const ctrl2 = ArcadeStage.createStageController({ document: fakeDoc, audio: fakeAudio });
  assert.equal(ctrl2.init({ pathname: '/arcade' }), ArcadeStage.STATES.ENTRANCE);
});

test('A10.2: Doors bypass automatically on /join/:code, LITE MODE, and prefers-reduced-motion', () => {
  const els = new Map();
  const getEl = (id) => { if (!els.has(id)) els.set(id, makeMockEl(id)); return els.get(id); };
  ['djEntranceStage', 'arcadeAppShell', 'djStageCamera', 'djDoorsOverlay'].forEach(getEl);
  const fakeDoc = { documentElement: { setAttribute() {} }, getElementById: getEl, addEventListener() {} };

  // /join/:code bypasses straight to TV_TAKEOVER
  const ctx1 = loadStageInContext();
  const cJoin = ctx1.ArcadeStage.createStageController({ document: fakeDoc });
  assert.equal(cJoin.init({ pathname: '/join/CHET' }), ctx1.ArcadeStage.STATES.TV_TAKEOVER);

  // LITE MODE skips doors straight to ENTRANCE
  const ctx2 = loadStageInContext({ localStore: new Map([['dj_lite', 'true']]) });
  const cLite = ctx2.ArcadeStage.createStageController({ document: fakeDoc });
  assert.equal(cLite.init({ pathname: '/arcade' }), ctx2.ArcadeStage.STATES.ENTRANCE);

  // prefers-reduced-motion skips doors straight to ENTRANCE
  const ctx3 = loadStageInContext({ reducedMotion: true });
  const cReduced = ctx3.ArcadeStage.createStageController({ document: fakeDoc });
  assert.equal(cReduced.init({ pathname: '/arcade' }), ctx3.ArcadeStage.STATES.ENTRANCE);
});

test('A10.2: Bundled CC0 arcade_ambience.mp3 exists (<600 KB), plays on floor open, stops cleanly on mute, and falls back to synth when clip disabled', () => {
  // Verify bundled CC0 MP3 exists and stays lightweight (< 600 KB)
  const mp3Path = path.join(ROOT, 'public', 'assets', 'audio', 'arcade_ambience.mp3');
  assert.equal(fs.existsSync(mp3Path), true, 'Bundled CC0 arcade_ambience.mp3 must exist');
  assert.ok(fs.statSync(mp3Path).size < 600 * 1024, 'arcade_ambience.mp3 must stay under 600 KB');

  // Default: plays bundled CC0 /assets/audio/arcade_ambience.mp3 cleanly with loop=true
  const { ArcadeAudio, audioInstances, getCounts } = loadAudioInContext();
  assert.equal(ArcadeAudio.isEnabled(), false);
  assert.equal(ArcadeAudio.isExplicitlyMuted(), false);
  assert.equal(ArcadeAudio.startFloorAmbience(), false);

  ArcadeAudio.setEnabled(true);
  assert.equal(ArcadeAudio.playDoorOpen(), true);
  assert.equal(ArcadeAudio.startFloorAmbience(), true);
  assert.equal(ArcadeAudio.isFloorAmbiencePlaying(), true);
  assert.equal(audioInstances.length, 1);
  assert.equal(audioInstances[0].url, '/assets/audio/arcade_ambience.mp3');
  assert.equal(audioInstances[0].loop, true);
  assert.equal(audioInstances[0].played, true);
  assert.ok(getCounts().oscCount > 0, 'Procedural door-open UI cues must still fire');

  // Stopping immediately pauses clip and resets ambience state
  ArcadeAudio.stopFloorAmbience({ fadeMs: 0 });
  assert.equal(ArcadeAudio.isFloorAmbiencePlaying(), false);
  assert.equal(audioInstances[0].paused, true);

  // Turning sound off flags explicit mute
  ArcadeAudio.setEnabled(false);
  assert.equal(ArcadeAudio.isExplicitlyMuted(), true);

  // Explicit null ambienceUrl cleanly uses procedural Web Audio fallback
  const synthOnly = loadAudioInContext();
  synthOnly.ArcadeAudio.setEnabled(true);
  synthOnly.ArcadeAudio.startFloorAmbience({ ambienceUrl: null });
  assert.equal(synthOnly.audioInstances.length, 0);
  assert.ok(synthOnly.getCounts().oscCount > 0 && synthOnly.getCounts().bufferSrcCount > 0);
});
