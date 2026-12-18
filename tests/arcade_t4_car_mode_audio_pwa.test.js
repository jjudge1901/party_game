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
