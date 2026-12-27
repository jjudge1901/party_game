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
  let explicitlyMuted = false;

  // Entrance Floor hybrid ambience state (procedural Web Audio + optional drop-in clip)
  let ambiencePlaying = false;
  let ambienceGain = null;
  let ambienceNoiseSource = null;
  let ambienceSchedulerTimer = null;
  let ambienceClipEl = null;
  let ambienceFadeTimer = null;

  function readSavedPref() {
    try {
      if (root && root.localStorage && typeof root.localStorage.getItem === 'function') {
        return root.localStorage.getItem(STORAGE_KEY);
      }
    } catch {
      // Ignore storage access restrictions
    }
    return null;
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

  const initialPref = readSavedPref();
  enabled = initialPref === 'on';
  explicitlyMuted = initialPref === 'off';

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

  function isExplicitlyMuted() {
    return explicitlyMuted;
  }

  function isFloorAmbiencePlaying() {
    return ambiencePlaying;
  }

  function setEnabled(next) {
    enabled = Boolean(next);
    explicitlyMuted = !enabled;
    writeSavedPref(enabled);
    if (enabled) {
      getContext();
    } else {
      stopFloorAmbience({ fadeMs: 120 });
    }
    return enabled;
  }

  function toggle() {
    return setEnabled(!enabled);
  }

  // Sliding glass doors unlatch snap + bandpass white-noise glide + welcome chime
  function playDoorOpen() {
    const audioCtx = getContext();
    if (!audioCtx) return false;
    // Unlatch click
    playTone(audioCtx, { type: 'square', freq: 1180, endFreq: 420, startOffset: 0, duration: 0.045, gain: 0.065 });
    // Filtered noise glide representing sliding door track whoosh
    try {
      if (typeof audioCtx.createBuffer === 'function' && typeof audioCtx.createBufferSource === 'function') {
        const dur = 0.65;
        const rate = audioCtx.sampleRate || 44100;
        const len = Math.max(1, Math.floor(rate * dur));
        const buf = audioCtx.createBuffer(1, len, rate);
        const data = buf.getChannelData(0);
        for (let i = 0; i < len; i += 1) {
          data[i] = (Math.random() * 2 - 1) * 0.6;
        }
        const src = audioCtx.createBufferSource();
        src.buffer = buf;
        const filter = typeof audioCtx.createBiquadFilter === 'function' ? audioCtx.createBiquadFilter() : null;
        const amp = audioCtx.createGain();
        const now = audioCtx.currentTime;
        amp.gain.setValueAtTime(0.0001, now);
        amp.gain.linearRampToValueAtTime(0.09, now + 0.14);
        amp.gain.exponentialRampToValueAtTime(0.0001, now + dur);
        if (filter) {
          filter.type = 'bandpass';
          filter.frequency.setValueAtTime(340, now);
          filter.frequency.exponentialRampToValueAtTime(920, now + 0.3);
          filter.frequency.exponentialRampToValueAtTime(280, now + dur);
          filter.Q.value = 1.4;
          src.connect(filter);
          filter.connect(amp);
        } else {
          src.connect(amp);
        }
        amp.connect(audioCtx.destination);
        src.start(now);
        src.stop(now + dur + 0.02);
      }
    } catch {
      // Fallback safely if mock AudioContext lacks buffer APIs
    }
    // Warm two-note arcade entrance bell chime
    playTone(audioCtx, { type: 'triangle', freq: 523.25, startOffset: 0.12, duration: 0.18, gain: 0.08 });
    playTone(audioCtx, { type: 'triangle', freq: 783.99, startOffset: 0.24, duration: 0.3, gain: 0.09 });
    return true;
  }

  // Internal procedural arcade floor event: quarter clinks, skee-ball chimes, or distant cabinet bleeps
  function playAmbienceBurst(audioCtx, destination) {
    if (!audioCtx || !destination) return;
    const roll = Math.random();
    const now = audioCtx.currentTime;

    const emit = (type, freq, endFreq, offset, dur, peakGain) => {
      try {
        const osc = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, now + offset);
        if (endFreq && endFreq > 0) {
          osc.frequency.exponentialRampToValueAtTime(endFreq, now + offset + dur);
        }
        g.gain.setValueAtTime(0.0001, now + offset);
        g.gain.linearRampToValueAtTime(peakGain, now + offset + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, now + offset + dur);
        osc.connect(g);
        g.connect(destination);
        osc.start(now + offset);
        osc.stop(now + offset + dur + 0.02);
      } catch {
        // Ignore stopped context
      }
    };

    if (roll < 0.34) {
      // Quarter dispenser metallic cascade (2-4 coins)
      const coins = 2 + Math.floor(Math.random() * 3);
      for (let i = 0; i < coins; i += 1) {
        const base = 2250 + Math.random() * 650;
        emit('sine', base, base * 0.82, i * 0.065, 0.075, 0.07);
      }
    } else if (roll < 0.68) {
      // Skee-ball wooden roll + rising score bell chime
      emit('triangle', 95, 138, 0, 0.22, 0.09);
      emit('sine', 880, null, 0.24, 0.14, 0.075);
      emit('sine', 1174.66, null, 0.34, 0.16, 0.08);
      emit('sine', 1567.98, null, 0.44, 0.22, 0.085);
    } else {
      // Distant 16-bit cabinet power-up / laser bleeps
      const base = 340 + Math.random() * 280;
      emit('square', base, base * 1.45, 0, 0.07, 0.04);
      emit('square', base * 1.5, base * 2.0, 0.08, 0.09, 0.04);
      emit('square', base * 2.0, base * 1.2, 0.18, 0.1, 0.035);
    }
  }

  function startFloorAmbience(options = {}) {
    if (!enabled) return false;
    if (ambiencePlaying) return true;
    const audioCtx = getContext();
    if (!audioCtx) return false;

    ambiencePlaying = true;
    if (ambienceFadeTimer && typeof clearTimeout === 'function') {
      clearTimeout(ambienceFadeTimer);
      ambienceFadeTimer = null;
    }

    try {
      ambienceGain = audioCtx.createGain();
      const now = audioCtx.currentTime;
      ambienceGain.gain.setValueAtTime(0.0001, now);
      ambienceGain.gain.linearRampToValueAtTime(0.32, now + 0.55);
      ambienceGain.connect(audioCtx.destination);

      // Soft warm filtered room-tone murmur bed
      if (typeof audioCtx.createBuffer === 'function' && typeof audioCtx.createBufferSource === 'function') {
        const rate = audioCtx.sampleRate || 44100;
        const len = Math.max(1, Math.floor(rate * 2.0));
        const buf = audioCtx.createBuffer(1, len, rate);
        const data = buf.getChannelData(0);
        let prev = 0;
        for (let i = 0; i < len; i += 1) {
          const white = Math.random() * 2 - 1;
          prev = (prev + 0.04 * white) / 1.04;
          data[i] = prev * 2.4;
        }
        const noise = audioCtx.createBufferSource();
        noise.buffer = buf;
        noise.loop = true;
        const bedGain = audioCtx.createGain();
        bedGain.gain.setValueAtTime(0.16, now);
        if (typeof audioCtx.createBiquadFilter === 'function') {
          const filter = audioCtx.createBiquadFilter();
          filter.type = 'bandpass';
          filter.frequency.setValueAtTime(420, now);
          filter.Q.value = 0.7;
          noise.connect(filter);
          filter.connect(bedGain);
        } else {
          noise.connect(bedGain);
        }
        bedGain.connect(ambienceGain);
        noise.start(now);
        ambienceNoiseSource = noise;
      }

      // Kick off immediate welcoming arcade chime + recurring lively ambience scheduler
      playAmbienceBurst(audioCtx, ambienceGain);
      const scheduleNext = () => {
        if (!ambiencePlaying) return;
        const delayMs = 550 + Math.floor(Math.random() * 850);
        if (typeof setTimeout === 'function') {
          ambienceSchedulerTimer = setTimeout(() => {
            ambienceSchedulerTimer = null;
            if (!ambiencePlaying || !enabled) return;
            const activeCtx = getContext();
            if (activeCtx && ambienceGain) {
              playAmbienceBurst(activeCtx, ambienceGain);
            }
            scheduleNext();
          }, delayMs);
        }
      };
      scheduleNext();
    } catch {
      // Keep running safely if mock AudioContext lacks nodes
    }

    // Optional drop-in local ambience track (only loaded when explicitly configured to prevent 404 console spam)
    const clipUrl = options.ambienceUrl || (root && root.DJ_AMBIENCE_AUDIO_URL) || null;
    if (clipUrl && root && typeof root.Audio === 'function') {
      try {
        const clip = new root.Audio(clipUrl);
        clip.loop = true;
        clip.volume = 0.55;
        const p = typeof clip.play === 'function' ? clip.play() : null;
        if (p && typeof p.catch === 'function') p.catch(() => {});
        ambienceClipEl = clip;
      } catch {
        // Ignore missing/unsupported audio element
      }
    }

    return true;
  }

  function stopFloorAmbience({ fadeMs = 450 } = {}) {
    if (!ambiencePlaying && !ambienceSchedulerTimer && !ambienceNoiseSource && !ambienceClipEl) {
      return false;
    }
    ambiencePlaying = false;
    if (ambienceSchedulerTimer && typeof clearTimeout === 'function') {
      clearTimeout(ambienceSchedulerTimer);
      ambienceSchedulerTimer = null;
    }

    const noiseRef = ambienceNoiseSource;
    const gainRef = ambienceGain;
    const clipRef = ambienceClipEl;
    ambienceNoiseSource = null;
    ambienceGain = null;
    ambienceClipEl = null;

    if (clipRef) {
      try {
        if (typeof clipRef.pause === 'function') clipRef.pause();
        clipRef.currentTime = 0;
      } catch {
        // Ignore clip teardown errors
      }
    }

    if (gainRef && ctx) {
      try {
        const now = ctx.currentTime;
        const fadeSec = Math.max(0.05, fadeMs / 1000);
        if (typeof gainRef.gain.cancelScheduledValues === 'function') {
          gainRef.gain.cancelScheduledValues(now);
        }
        gainRef.gain.setValueAtTime(Math.max(0.0001, gainRef.gain.value || 0.25), now);
        gainRef.gain.exponentialRampToValueAtTime(0.0001, now + fadeSec);
      } catch {
        // Ignore gain ramp errors
      }
    }

    const stopNodes = () => {
      if (noiseRef) {
        try { noiseRef.stop(); } catch { /* already stopped */ }
      }
      if (gainRef) {
        try { gainRef.disconnect(); } catch { /* already disconnected */ }
      }
    };

    if (fadeMs > 0 && typeof setTimeout === 'function') {
      ambienceFadeTimer = setTimeout(() => {
        ambienceFadeTimer = null;
        stopNodes();
      }, fadeMs + 30);
    } else {
      stopNodes();
    }
    return true;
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
    isExplicitlyMuted,
    isFloorAmbiencePlaying,
    setEnabled,
    toggle,
    playDoorOpen,
    startFloorAmbience,
    stopFloorAmbience,
    playCoinDrop,
    playCabinetDegauss,
    playButtonClack,
    playJJStinger,
    playHighScoreArpeggio,
  };
}));
