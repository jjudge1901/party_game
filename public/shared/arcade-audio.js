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
  const DEFAULT_AMBIENCE_URL = '/assets/audio/arcade_ambience.mp3';
  let ctx = null;
  let enabled = false;
  let explicitlyMuted = false;

  // Entrance Floor ambience state (real CC0 stereo arcade loop with smooth fade + procedural fallback)
  let ambiencePlaying = false;
  let ambienceGain = null;
  let ambienceNoiseSource = null;
  let ambienceSchedulerTimer = null;
  let ambienceClipEl = null;
  let ambienceFadeTimer = null;
  let ambienceClipFadeInterval = null;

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

  // Internal procedural 1980s arcade floor event: retro cabinet jingles, skee-ball bells, coin-slot chimes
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
        g.gain.linearRampToValueAtTime(peakGain, now + offset + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0001, now + offset + dur);
        osc.connect(g);
        g.connect(destination);
        osc.start(now + offset);
        osc.stop(now + offset + dur + 0.02);
      } catch {
        // Ignore stopped context
      }
    };

    if (roll < 0.42) {
      // Classic 1980s arcade cabinet attract-mode chiptune riff
      const riffs = [
        [523.25, 659.25, 783.99, 880.0, 783.99, 1046.5],
        [392.0, 493.88, 587.33, 783.99, 659.25, 783.99],
        [440.0, 523.25, 659.25, 783.99, 659.25, 880.0],
      ];
      const riff = riffs[Math.floor(Math.random() * riffs.length)];
      riff.forEach((freq, idx) => {
        const step = idx * 0.11;
        const dur = idx === riff.length - 1 ? 0.24 : 0.095;
        emit('square', freq, null, step, dur, 0.038);
        emit('triangle', freq * 0.5, null, step, dur, 0.032);
      });
    } else if (roll < 0.68) {
      // Skee-ball woody roll + bright mechanical score bell ding-ding
      emit('triangle', 85, 118, 0, 0.28, 0.075);
      // Bell 1 (C6 + octave overtone)
      emit('triangle', 1046.5, null, 0.28, 0.26, 0.07);
      emit('sine', 2093.0, null, 0.28, 0.14, 0.028);
      // Bell 2 (E6 + octave overtone)
      emit('triangle', 1318.51, null, 0.50, 0.30, 0.075);
      emit('sine', 2637.02, null, 0.50, 0.16, 0.025);
    } else if (roll < 0.86) {
      // Classic arcade coin-slot drop chime (clean B5 -> E6, zero rapid chirp)
      emit('square', 987.77, null, 0, 0.075, 0.048);
      emit('square', 1318.51, null, 0.08, 0.28, 0.052);
      emit('triangle', 1318.51, null, 0.08, 0.30, 0.04);
    } else {
      // Distant 16-bit bonus / 1-UP arpeggio
      const arp = [659.25, 783.99, 1318.51, 1046.5, 1174.66, 1567.98];
      arp.forEach((freq, idx) => {
        emit('square', freq, null, idx * 0.09, 0.085, 0.032);
      });
    }
  }

  function startProceduralAmbience(audioCtx) {
    if (!audioCtx || !ambiencePlaying) return;
    try {
      ambienceGain = audioCtx.createGain();
      const now = audioCtx.currentTime;
      ambienceGain.gain.setValueAtTime(0.0001, now);
      ambienceGain.gain.linearRampToValueAtTime(0.32, now + 0.55);
      ambienceGain.connect(audioCtx.destination);

      if (typeof audioCtx.createBuffer === 'function' && typeof audioCtx.createBufferSource === 'function') {
        const rate = audioCtx.sampleRate || 44100;
        const len = Math.max(1, Math.floor(rate * 2.0));
        const buf = audioCtx.createBuffer(1, len, rate);
        const data = buf.getChannelData(0);
        let prev = 0;
        for (let i = 0; i < len; i += 1) {
          const white = Math.random() * 2 - 1;
          prev = (prev + 0.025 * white) / 1.025;
          data[i] = prev * 1.8;
        }
        const noise = audioCtx.createBufferSource();
        noise.buffer = buf;
        noise.loop = true;
        const bedGain = audioCtx.createGain();
        bedGain.gain.setValueAtTime(0.08, now);
        if (typeof audioCtx.createBiquadFilter === 'function') {
          const filter = audioCtx.createBiquadFilter();
          filter.type = 'lowpass';
          filter.frequency.setValueAtTime(220, now);
          filter.Q.value = 0.6;
          noise.connect(filter);
          filter.connect(bedGain);
        } else {
          noise.connect(bedGain);
        }
        bedGain.connect(ambienceGain);
        noise.start(now);
        ambienceNoiseSource = noise;
      }

      playAmbienceBurst(audioCtx, ambienceGain);
      const scheduleNext = () => {
        if (!ambiencePlaying) return;
        const delayMs = 950 + Math.floor(Math.random() * 900);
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
  }

  function startFloorAmbience(options = {}) {
    if (!enabled) return false;
    if (ambiencePlaying) return true;
    const audioCtx = getContext();
    if (!audioCtx && !(root && typeof root.Audio === 'function')) return false;

    ambiencePlaying = true;
    if (ambienceFadeTimer && typeof clearTimeout === 'function') {
      clearTimeout(ambienceFadeTimer);
      ambienceFadeTimer = null;
    }
    if (ambienceClipFadeInterval && typeof clearInterval === 'function') {
      clearInterval(ambienceClipFadeInterval);
      ambienceClipFadeInterval = null;
    }

    // Primary: bundled CC0 stereo arcade ambience loop (smooth fade-in on door open, zero robotic synth)
    const clipUrl = options.ambienceUrl !== undefined
      ? options.ambienceUrl
      : ((root && root.DJ_AMBIENCE_AUDIO_URL) || DEFAULT_AMBIENCE_URL);
    if (clipUrl && root && typeof root.Audio === 'function') {
      try {
        const clip = new root.Audio(clipUrl);
        clip.loop = true;
        const targetVol = typeof options.volume === 'number' ? options.volume : 0.82;
        clip.volume = 0.08;
        ambienceClipEl = clip;

        const p = typeof clip.play === 'function' ? clip.play() : null;
        if (p && typeof p.catch === 'function') {
          p.catch((err) => {
            console.warn('[ArcadeAudio] Ambience clip play failed, falling back to synth:', err && err.message ? err.message : err);
            if (ambiencePlaying && !ambienceGain && audioCtx) {
              startProceduralAmbience(audioCtx);
            }
          });
        }

        // Smooth ~550ms volume swell as sliding doors part
        if (typeof setInterval === 'function') {
          let step = 0;
          const totalSteps = 11;
          ambienceClipFadeInterval = setInterval(() => {
            step += 1;
            if (!ambiencePlaying || ambienceClipEl !== clip) {
              clearInterval(ambienceClipFadeInterval);
              ambienceClipFadeInterval = null;
              return;
            }
            clip.volume = Math.min(targetVol, 0.08 + ((targetVol - 0.08) * step) / totalSteps);
            if (step >= totalSteps) {
              clearInterval(ambienceClipFadeInterval);
              ambienceClipFadeInterval = null;
            }
          }, 50);
        } else {
          clip.volume = targetVol;
        }
        return true;
      } catch (err) {
        console.warn('[ArcadeAudio] Ambience clip init failed:', err && err.message ? err.message : err);
      }
    }

    // Fallback when HTMLAudio is unavailable or explicitly disabled
    startProceduralAmbience(audioCtx);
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
    if (ambienceClipFadeInterval && typeof clearInterval === 'function') {
      clearInterval(ambienceClipFadeInterval);
      ambienceClipFadeInterval = null;
    }

    const noiseRef = ambienceNoiseSource;
    const gainRef = ambienceGain;
    const clipRef = ambienceClipEl;
    ambienceNoiseSource = null;
    ambienceGain = null;
    ambienceClipEl = null;

    if (clipRef) {
      const pauseClip = () => {
        try {
          clipRef.volume = 0;
          if (typeof clipRef.pause === 'function') clipRef.pause();
          clipRef.currentTime = 0;
        } catch {
          // Ignore clip teardown errors
        }
      };
      if (fadeMs > 0 && typeof setInterval === 'function') {
        const startVol = typeof clipRef.volume === 'number' ? clipRef.volume : 0.8;
        const steps = Math.max(2, Math.round(fadeMs / 45));
        let i = 0;
        const fadeOutId = setInterval(() => {
          i += 1;
          try {
            clipRef.volume = Math.max(0, startVol * (1 - i / steps));
          } catch {
            // Ignore volume ramp errors
          }
          if (i >= steps) {
            clearInterval(fadeOutId);
            pauseClip();
          }
        }, Math.max(20, Math.round(fadeMs / steps)));
      } else {
        pauseClip();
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
