/* ============================================================
   Double J's Arcade — Procedural Web Audio Arcade Synth
   Zero external audio files; muted by default until user enables
   SOUND ON (persisted in localStorage as 'dj_sound').
   ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(root);
  } else {
    root.ArcadeAudio = factory(root);
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  const STORAGE_KEY = 'dj_sound';
  let ctx = null;
  let enabled = false;

  function readSavedPref() {
    try {
      if (root && root.localStorage && typeof root.localStorage.getItem === 'function') {
        return root.localStorage.getItem(STORAGE_KEY) === 'on';
      }
    } catch {
      // Ignore storage access restrictions
    }
    return false;
  }

  function writeSavedPref(on) {
    try {
      if (root && root.localStorage && typeof root.localStorage.setItem === 'function') {
        root.localStorage.setItem(STORAGE_KEY, on ? 'on' : 'off');
      }
    } catch {
      // Ignore storage access restrictions
    }
  }

  enabled = readSavedPref();

  function getContext() {
    if (!enabled) return null;
    if (ctx) {
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        ctx.resume().catch((err) => {
          console.warn('[ArcadeAudio] AudioContext resume failed:', err && err.message ? err.message : err);
        });
      }
      return ctx;
    }
    const AudioCtx = (root && (root.AudioContext || root.webkitAudioContext)) || null;
    if (!AudioCtx) return null;
    try {
      ctx = new AudioCtx();
      return ctx;
    } catch (err) {
      console.warn('[ArcadeAudio] AudioContext init failed:', err && err.message ? err.message : err);
      return null;
    }
  }

  function playTone(audioCtx, { type = 'square', freq = 440, endFreq = null, startOffset = 0, duration = 0.1, gain = 0.08 }) {
    try {
      const now = audioCtx.currentTime + startOffset;
      const osc = audioCtx.createOscillator();
      const amp = audioCtx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      if (typeof endFreq === 'number' && endFreq > 0) {
        osc.frequency.exponentialRampToValueAtTime(endFreq, now + duration);
      }
      amp.gain.setValueAtTime(0.0001, now);
      amp.gain.linearRampToValueAtTime(gain, now + 0.01);
      amp.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      osc.connect(amp);
      amp.connect(audioCtx.destination);
      osc.start(now);
      osc.stop(now + duration + 0.02);
      return true;
    } catch {
      if (audioCtx && audioCtx.state === 'closed') ctx = null;
      return false;
    }
  }

  function isEnabled() {
    return enabled;
  }

  function setEnabled(next) {
    enabled = Boolean(next);
    writeSavedPref(enabled);
    if (enabled) {
      getContext();
    }
    return enabled;
  }

  function toggle() {
    return setEnabled(!enabled);
  }

  // Crisp metallic coin-drop clink (2.4 kHz -> 1.8 kHz dual-tone ping)
  function playCoinDrop() {
    const audioCtx = getContext();
    if (!audioCtx) return false;
    playTone(audioCtx, { type: 'sine', freq: 2400, startOffset: 0, duration: 0.07, gain: 0.09 });
    playTone(audioCtx, { type: 'triangle', freq: 1800, startOffset: 0.06, duration: 0.16, gain: 0.09 });
    return true;
  }

  // Low CRT degauss thump + subtle relay click
  function playCabinetDegauss() {
    const audioCtx = getContext();
    if (!audioCtx) return false;
    playTone(audioCtx, { type: 'sine', freq: 110, endFreq: 42, startOffset: 0, duration: 0.24, gain: 0.12 });
    playTone(audioCtx, { type: 'square', freq: 920, startOffset: 0.02, duration: 0.03, gain: 0.04 });
    return true;
  }

  // Tactile mechanical micro-switch clack + short arcade blip
  function playButtonClack() {
    const audioCtx = getContext();
    if (!audioCtx) return false;
    playTone(audioCtx, { type: 'triangle', freq: 520, endFreq: 260, startOffset: 0, duration: 0.045, gain: 0.07 });
    playTone(audioCtx, { type: 'square', freq: 880, startOffset: 0.02, duration: 0.04, gain: 0.04 });
    return true;
  }

  // Universal JJ 2x Stinger: C5 -> E5 -> G5 -> C6 brass fanfare with octave shimmer
  function playJJStinger() {
    const audioCtx = getContext();
    if (!audioCtx) return false;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, idx) => {
      const offset = idx * 0.085;
      const dur = idx === notes.length - 1 ? 0.34 : 0.11;
      playTone(audioCtx, { type: 'sawtooth', freq, startOffset: offset, duration: dur, gain: 0.065 });
      playTone(audioCtx, { type: 'square', freq: freq * 0.5, startOffset: offset, duration: dur, gain: 0.04 });
    });
    return true;
  }

  // Match Complete: celebratory retro arpeggio + coin tally tick
  function playHighScoreArpeggio() {
    const audioCtx = getContext();
    if (!audioCtx) return false;
    const notes = [392.0, 523.25, 659.25, 783.99, 1046.5, 1318.5];
    notes.forEach((freq, idx) => {
      playTone(audioCtx, {
        type: 'square',
        freq,
        startOffset: idx * 0.075,
        duration: idx === notes.length - 1 ? 0.3 : 0.09,
        gain: 0.06,
      });
    });
    return true;
  }

  return {
    STORAGE_KEY,
    isEnabled,
    setEnabled,
    toggle,
    playCoinDrop,
    playCabinetDegauss,
    playButtonClack,
    playJJStinger,
    playHighScoreArpeggio,
  };
}));
