const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('C5: AudioManager.play*() methods do not throw when AudioContext is unavailable or constructor throws', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'host', 'host.js'), 'utf8').replace(/\r\n/g, '\n');
  const startIdx = src.indexOf('const AudioManager = {');
  const endIdx = src.indexOf('// ════════════════════════════════════════════════════════════\n  // CONFETTI EFFECT');
  assert.ok(startIdx > 0 && endIdx > startIdx, 'AudioManager block must be located in host.js');

  const snippet = src.slice(startIdx, endIdx) + '\n;AudioManager;';

  // Case 1: AudioContext completely unavailable
  const ctxNoAudio = { window: {}, document: {}, $: () => null };
  const amNoAudio = vm.runInNewContext(snippet, ctxNoAudio);
  const methods = [
    'playCorrect', 'playIncorrect', 'playTick', 'playUrgentTick',
    'playDramaticReveal', 'playRoundStart', 'playWedgeEarned',
    'playGameOver', 'playCountdownFinal',
  ];
  for (const fn of methods) {
    assert.doesNotThrow(() => amNoAudio[fn](), `AudioManager.${fn}() must not throw when AudioContext is unavailable`);
  }

  // Case 2: AudioContext constructor throws
  const ctxThrow = {
    window: { AudioContext: function () { throw new Error('Audio blocked'); } },
    document: {},
    $: () => null,
  };
  const amThrow = vm.runInNewContext(snippet, ctxThrow);
  for (const fn of methods) {
    assert.doesNotThrow(() => amThrow[fn](), `AudioManager.${fn}() must not throw when new AudioContext() throws`);
  }
});
