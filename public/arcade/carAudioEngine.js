/* ============================================================
   GameArcade — Radio-Show CarPlay/Bluetooth Audio Engine (T4)
   UMD module: sequences procedural Web Audio stingers BEFORE
   speechSynthesis with a 150ms Bluetooth settle buffer and
   clear pause beats before options, plus WakeLock + fallback.
   ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.CarAudioEngine = factory();
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DEFAULT_CONFIG = Object.freeze({
    bluetoothSettleMs: 150,
    defaultPauseAfterMs: 450,
    utteranceTimeoutMs: 15000,
    rate: 0.96,
    pitch: 1.0,
    volume: 1.0,
    maxDropRateBeforeFallback: 0.05, // Kill criterion: > 1 in 20 dropped -> Passenger MC card mode
  });

  const STINGER_NOTES = Object.freeze({
    roundStart: [523.25, 659.25, 783.99], // C5 E5 G5 bright game-show chime
    reveal: [440, 554.37],                // A4 C#5 reveal ding
    correct: [587.33, 739.99, 880],       // D5 F#5 A5 celebratory triad
    hint: [493.88, 659.25],               // B4 E5 gentle hint chime
    gameOver: [523.25, 659.25, 783.99, 1046.5],
  });

  function createCarAudioEngine(options = {}) {
    const cfg = Object.assign({}, DEFAULT_CONFIG, options);
    const win = options.windowObj || (typeof window !== 'undefined' ? window : {});
    const nav = options.navigatorObj || (typeof navigator !== 'undefined' ? navigator : {});
    const sleepFn = options.sleepFn || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));

    let audioCtx = null;
    let wakeLockSentinel = null;
    let muted = false;
    let playEpoch = 0;
    let cancelActiveUtterance = null;
    let spokenCount = 0;
    let droppedCount = 0;
    const activeOscillators = new Set();

    function stopActiveStingers() {
      for (const osc of activeOscillators) {
        try { if (typeof osc.stop === 'function') osc.stop(); } catch (_err) { /* already stopped */ }
        try { if (typeof osc.disconnect === 'function') osc.disconnect(); } catch (_err) { /* ignore */ }
      }
      activeOscillators.clear();
    }

    function warnAudio(context, err) {
      const msg = err && typeof err === 'object' && 'message' in err ? err.message : String(err);
      if (typeof console !== 'undefined' && typeof console.warn === 'function') {
        console.warn(`[CarAudio] ${context}:`, msg);
      }
    }

    function getAudioContext() {
      if (audioCtx) return audioCtx;
      const Ctor = win.AudioContext || win.webkitAudioContext;
      if (!Ctor) return null;
      try {
        audioCtx = new Ctor();
        return audioCtx;
      } catch (err) {
        warnAudio('AudioContext init failed', err);
        return null;
      }
    }

    async function playStinger(name) {
      if (muted || !name) return false;
      if (typeof options.customStingerFn === 'function') {
        await options.customStingerFn(name);
        return true;
      }
      const notes = STINGER_NOTES[name];
      const ctx = getAudioContext();
      if (!notes || !ctx) return false;

      try {
        if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
          await ctx.resume();
        }
        const now = ctx.currentTime || 0;
        const stepSec = 0.095;
        notes.forEach((freq, idx) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(freq, now + idx * stepSec);
          gain.gain.setValueAtTime(0.001, now + idx * stepSec);
          gain.gain.exponentialRampToValueAtTime(0.18, now + idx * stepSec + 0.02);
          gain.gain.exponentialRampToValueAtTime(0.001, now + idx * stepSec + stepSec + 0.06);
          osc.connect(gain);
          gain.connect(ctx.destination);
          activeOscillators.add(osc);
          if ('onended' in osc || typeof osc.addEventListener !== 'function') {
            osc.onended = () => { activeOscillators.delete(osc); };
          }
          osc.start(now + idx * stepSec);
          osc.stop(now + idx * stepSec + stepSec + 0.08);
        });
        const totalMs = Math.round((notes.length * stepSec + 0.1) * 1000);
        await sleepFn(totalMs);
        return true;
      } catch (err) {
        warnAudio(`Stinger "${name}" failed`, err);
        return false;
      }
    }

    function speakOneSegment(text, epoch) {
      const synth = win.speechSynthesis;
      const UtteranceCtor = win.SpeechSynthesisUtterance;
      if (muted || !synth || !UtteranceCtor || !text) {
        return Promise.resolve({ spoken: false, skipped: true });
      }

      return new Promise((resolve) => {
        let settled = false;
        let timeoutId = null;
        const cleanup = () => {
          if (timeoutId !== null) {
            clearTimeout(timeoutId);
            timeoutId = null;
          }
          if (cancelActiveUtterance === cancelPending) {
            cancelActiveUtterance = null;
          }
        };
        const finish = (ok) => {
          if (settled) return;
          settled = true;
          cleanup();
          if (ok) spokenCount += 1;
          else droppedCount += 1;
          resolve({ spoken: ok, skipped: false });
        };
        const cancelPending = () => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve({ spoken: false, skipped: true });
        };

        try {
          if (epoch !== playEpoch) {
            resolve({ spoken: false, skipped: true });
            return;
          }
          const utt = new UtteranceCtor(String(text));
          utt.rate = cfg.rate;
          utt.pitch = cfg.pitch;
          utt.volume = cfg.volume;
          utt.onend = () => finish(true);
          utt.onerror = () => finish(false);
          cancelActiveUtterance = cancelPending;
          if (cfg.utteranceTimeoutMs > 0) {
            timeoutId = setTimeout(() => finish(false), cfg.utteranceTimeoutMs);
            if (timeoutId && typeof timeoutId.unref === 'function') timeoutId.unref();
          }
          synth.speak(utt);
        } catch (err) {
          warnAudio('Speech synthesis failed', err);
          if (!settled) {
            settled = true;
            cleanup();
            droppedCount += 1;
            resolve({ spoken: false, skipped: false });
          }
        }
      });
    }

    function normalizeSegments(cue) {
      if (!cue) return [];
      if (Array.isArray(cue.segments)) {
        return cue.segments
          .filter((s) => s && typeof s.text === 'string' && s.text.trim())
          .map((s) => ({
            text: s.text.trim(),
            pauseAfterMs: typeof s.pauseAfterMs === 'number' ? Math.max(0, s.pauseAfterMs) : cfg.defaultPauseAfterMs,
          }));
      }
      if (typeof cue.spokenText === 'string' && cue.spokenText.trim()) {
        return [{ text: cue.spokenText.trim(), pauseAfterMs: 0 }];
      }
      return [];
    }

    function cancel() {
      playEpoch += 1;
      stopActiveStingers();
      if (typeof cancelActiveUtterance === 'function') {
        const stopFn = cancelActiveUtterance;
        cancelActiveUtterance = null;
        stopFn();
      }
      const synth = win.speechSynthesis;
      if (synth && typeof synth.cancel === 'function') {
        try { synth.cancel(); } catch (err) { warnAudio('Speech cancel failed', err); }
      }
    }

    async function playRadioCue(cue) {
      cancel();
      const myEpoch = playEpoch;
      if (!cue || muted) return { played: false, epoch: myEpoch, segmentsSpoken: 0 };

      const timeline = [];
      if (cue.stinger) {
        const ran = await playStinger(cue.stinger);
        if (myEpoch !== playEpoch) return { played: false, cancelled: true, timeline };
        if (ran) {
          timeline.push({ type: 'stinger', name: cue.stinger });
          if (cfg.bluetoothSettleMs > 0) {
            await sleepFn(cfg.bluetoothSettleMs);
            timeline.push({ type: 'settle', ms: cfg.bluetoothSettleMs });
          }
        }
      }

      if (myEpoch !== playEpoch) return { played: false, cancelled: true, timeline };

      const segments = normalizeSegments(cue);
      let segmentsSpoken = 0;
      for (const seg of segments) {
        if (myEpoch !== playEpoch) return { played: false, cancelled: true, segmentsSpoken, timeline };
        const res = await speakOneSegment(seg.text, myEpoch);
        if (myEpoch !== playEpoch) return { played: false, cancelled: true, segmentsSpoken, timeline };
        if (res.spoken) segmentsSpoken += 1;
        timeline.push({ type: 'speech', text: seg.text, spoken: res.spoken });
        if (seg.pauseAfterMs > 0) {
          await sleepFn(seg.pauseAfterMs);
          timeline.push({ type: 'pause', ms: seg.pauseAfterMs });
        }
      }

      return { played: true, cancelled: false, segmentsSpoken, timeline };
    }

    async function requestWakeLock() {
      if (!nav.wakeLock || typeof nav.wakeLock.request !== 'function') {
        return { active: false, supported: false };
      }
      await releaseWakeLock();
      try {
        const sentinel = await nav.wakeLock.request('screen');
        wakeLockSentinel = sentinel;
        if (sentinel && typeof sentinel.addEventListener === 'function') {
          sentinel.addEventListener('release', () => {
            if (wakeLockSentinel === sentinel) wakeLockSentinel = null;
          });
        }
        return { active: true, supported: true };
      } catch (err) {
        warnAudio('WakeLock request failed', err);
        return { active: false, supported: true };
      }
    }

    async function releaseWakeLock() {
      if (wakeLockSentinel && typeof wakeLockSentinel.release === 'function') {
        try { await wakeLockSentinel.release(); } catch (err) { warnAudio('WakeLock release failed', err); }
      }
      wakeLockSentinel = null;
    }

    function setMuted(val) {
      muted = Boolean(val);
      if (muted) cancel();
    }

    function getDiagnostics() {
      const total = spokenCount + droppedCount;
      const dropRate = total > 0 ? droppedCount / total : 0;
      return {
        muted,
        spokenCount,
        droppedCount,
        dropRate,
        recommendVisualOnly: total >= 20 && dropRate > cfg.maxDropRateBeforeFallback,
        speechSupported: Boolean(win.speechSynthesis && win.SpeechSynthesisUtterance),
        wakeLockActive: Boolean(wakeLockSentinel),
      };
    }

    return {
      playRadioCue,
      playStinger,
      cancel,
      setMuted,
      isMuted: () => muted,
      requestWakeLock,
      releaseWakeLock,
      getDiagnostics,
    };
  }

  return {
    DEFAULT_CONFIG,
    STINGER_NOTES,
    createCarAudioEngine,
  };
}));
