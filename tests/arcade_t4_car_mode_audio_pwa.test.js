'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const triviaCar = require('../public/shared/games/triviaCar');
const { createCarAudioEngine, DEFAULT_CONFIG } = require('../public/arcade/carAudioEngine');

test('T4 Car Mode Trivia reducer: scoring, hints, reveal, and radio-show audio cue pauses before options', () => {
  const pack = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'triviaPack.json'), 'utf8'));
  let st = triviaCar.createInitialState({
    seats: [{ seatId: 'front', name: 'Front Seat', emoji: '🚗' }],
    questions: pack.questions.slice(0, 2),
    tier: 'family_5_12',
    totalRounds: 2,
  });

  // Audio cue must include a stinger + clear pause (>= 600ms) after the question before Option A
  const cue = triviaCar.getAudioCue(st);
  assert.equal(cue.stinger, 'roundStart');
  assert.ok(cue.segments.length >= 6, 'Expected intro, question, and 4 options');
  assert.ok(cue.segments[1].pauseAfterMs >= 600, 'Question segment must pause clearly before options');
  assert.ok(cue.segments[2].text.startsWith('A:'));

  // Graduated hints work without changing phase
  st = triviaCar.applyAction(st, { type: 'SHOW_HINT' });
  assert.equal(triviaCar.projectPublic(st).hintLevel, 1);
  assert.ok(triviaCar.projectPublic(st).hintText);

  // Correct answer awards +100 and reveals
  const correctIdx = st.questions[0].correctIndex;
  st = triviaCar.applyAction(st, { type: 'ANSWER_OPTION', optionIndex: correctIdx, seatId: 'front' });
  assert.equal(st.phase, 'REVEAL');
  assert.equal(st.scores.front, 100);
  assert.equal(triviaCar.getAudioCue(st).stinger, 'correct');

  // Next round -> End game
  st = triviaCar.applyAction(st, { type: 'NEXT_ROUND' });
  assert.equal(st.phase, 'QUESTION');
  assert.equal(st.roundIndex, 1);
  st = triviaCar.applyAction(st, { type: 'END_GAME' });
  assert.equal(st.phase, 'GAME_OVER');
  assert.equal(triviaCar.getAudioCue(st).stinger, 'gameOver');
});

test('T4 CarAudioEngine: sequences stinger -> 150ms Bluetooth settle -> spoken options with pauses, cancellation, and WakeLock', async () => {
  const events = [];
  class FakeUtterance {
    constructor(text) {
      this.text = text;
    }
  }
  const fakeWindow = {
    SpeechSynthesisUtterance: FakeUtterance,
    speechSynthesis: {
      speak(utt) {
        events.push(`speak:${utt.text}`);
        setImmediate(() => { if (typeof utt.onend === 'function') utt.onend(); });
      },
      cancel() {
        events.push('cancel');
      },
    },
  };
  let wakeReleased = false;
  const fakeNav = {
    wakeLock: {
      async request() {
        return { async release() { wakeReleased = true; } };
      },
    },
  };

  const engine = createCarAudioEngine({
    windowObj: fakeWindow,
    navigatorObj: fakeNav,
    sleepFn: async (ms) => { events.push(`sleep:${ms}`); },
    customStingerFn: async (name) => { events.push(`stinger:${name}`); },
  });

  const wake = await engine.requestWakeLock();
  assert.equal(wake.active, true);

  const result = await engine.playRadioCue({
    stinger: 'roundStart',
    segments: [
      { text: 'Which planet is red?', pauseAfterMs: 700 },
      { text: 'A: Mars.', pauseAfterMs: 420 },
      { text: 'B: Venus.', pauseAfterMs: 0 },
    ],
  });

  assert.equal(result.played, true);
  assert.equal(result.segmentsSpoken, 3);
  assert.deepEqual(events, [
    'cancel',
    'stinger:roundStart',
    `sleep:${DEFAULT_CONFIG.bluetoothSettleMs}`,
    'speak:Which planet is red?',
    'sleep:700',
    'speak:A: Mars.',
    'sleep:420',
    'speak:B: Venus.',
  ]);

  // Diagnostics & graceful WakeLock release
  const diag = engine.getDiagnostics();
  assert.equal(diag.spokenCount, 3);
  assert.equal(diag.droppedCount, 0);
  assert.equal(diag.recommendVisualOnly, false);
  await engine.releaseWakeLock();
  assert.equal(wakeReleased, true);

  // Missing speechSynthesis / AudioContext must never throw
  const bareEngine = createCarAudioEngine({ windowObj: {}, navigatorObj: {}, sleepFn: async () => {} });
  const bareRes = await bareEngine.playRadioCue({ stinger: 'reveal', segments: [{ text: 'Hello', pauseAfterMs: 0 }] });
  assert.equal(bareRes.played, true);
  assert.equal(bareRes.segmentsSpoken, 0);
});

test('T4 Offline PWA assets: sw.js precaches Car Mode + packs and manifest.json is valid', () => {
  const swSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
  assert.equal(swSrc.includes('/arcade/car'), true);
  assert.equal(swSrc.includes('/arcade/carAudioEngine.js'), true);
  assert.equal(swSrc.includes('/shared/games/triviaCar.js'), true);
  assert.equal(swSrc.includes('/api/packs/triviaPack.json'), true);
  assert.equal(swSrc.includes('/api/packs/wouldYouRatherPack.json'), true);

  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public', 'manifest.json'), 'utf8'));
  assert.equal(manifest.start_url, '/arcade/car');
  assert.equal(manifest.display, 'standalone');
});

test('C4: speakOneSegment settles on cancel() and watchdog timeout, and WakeLock releases prior sentinel & on GAME_OVER', async () => {
  class SilentUtterance {
    constructor(text) { this.text = text; }
  }
  const silentWindow = {
    SpeechSynthesisUtterance: SilentUtterance,
    speechSynthesis: {
      speak() { /* simulates browser never firing onend/onerror */ },
      cancel() { /* simulates browser not firing onerror on cancel */ },
    },
  };

  const releaseCalls = [];
  let lockSeq = 0;
  const fakeNav = {
    wakeLock: {
      async request() {
        const id = ++lockSeq;
        return { async release() { releaseCalls.push(id); } };
      },
    },
  };

  const engine = createCarAudioEngine({
    windowObj: silentWindow,
    navigatorObj: fakeNav,
    sleepFn: async () => {},
    utteranceTimeoutMs: 40,
  });

  // 1. Cancelling mid-utterance resolves playRadioCue promptly instead of hanging forever
  const cancelledCue = engine.playRadioCue({
    segments: [{ text: 'Long radio question', pauseAfterMs: 0 }],
  });
  setTimeout(() => engine.cancel(), 10);
  const cancelRes = await Promise.race([
    cancelledCue,
    new Promise((_, reject) => setTimeout(() => reject(new Error('playRadioCue hung after cancel()')), 150)),
  ]);
  assert.equal(cancelRes.cancelled, true);

  // 2. Dropped utterance with no onend/onerror settles via watchdog timeout and increments droppedCount
  const dropRes = await Promise.race([
    engine.playRadioCue({ segments: [{ text: 'Dropped Bluetooth utterance', pauseAfterMs: 0 }] }),
    new Promise((_, reject) => setTimeout(() => reject(new Error('playRadioCue hung on silent drop')), 200)),
  ]);
  assert.equal(dropRes.played, true);
  assert.equal(dropRes.segmentsSpoken, 0);
  assert.equal(engine.getDiagnostics().droppedCount, 1);

  // 3. Re-requesting WakeLock releases previous sentinel first (no leaked sentinel)
  await engine.requestWakeLock();
  await engine.requestWakeLock();
  assert.deepEqual(releaseCalls, [1], 'First WakeLock sentinel must be released before acquiring a second');
  await engine.releaseWakeLock();
  assert.deepEqual(releaseCalls, [1, 2]);

  // 4. carOfflineRunner releases WakeLock on natural GAME_OVER transition
  const runnerSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'arcade', 'carOfflineRunner.js'), 'utf8');
  const gameOverBlock = runnerSrc.slice(runnerSrc.indexOf("if (pub.phase === 'GAME_OVER')"), runnerSrc.indexOf("showScreen('play');"));
  assert.equal(gameOverBlock.includes('audio.releaseWakeLock()'), true, 'GAME_OVER branch must release WakeLock sentinel');
});
