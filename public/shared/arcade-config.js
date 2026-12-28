/* ============================================================
   GameArcade — Single-Source 2-Axis Config, Events & Helpers
   UMD module shared by Node server and zero-build browser UI
   ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ArcadeConfig = factory();
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const KNOWLEDGE_TIERS = Object.freeze({
    family_k5: Object.freeze({
      id: 'family_k5',
      label: 'Kids K–5',
      shortLabel: 'K–5',
      ageHint: 'Ages 5–10',
      isYouth: true,
      legacyDifficulty: 'very_easy',
      startingHints: 3,
      startingPhoneAFriend: 2,
    }),
    family_5_12: Object.freeze({
      id: 'family_5_12',
      label: 'Family & Tweens',
      shortLabel: '5–12',
      ageHint: 'Ages 10–17',
      isYouth: true,
      legacyDifficulty: 'family',
      startingHints: 2,
      startingPhoneAFriend: 1,
    }),
    adult_standard: Object.freeze({
      id: 'adult_standard',
      label: 'Adult Standard',
      shortLabel: 'Adult',
      ageHint: '18+ General',
      isYouth: false,
      legacyDifficulty: 'standard',
      startingHints: 1,
      startingPhoneAFriend: 1,
    }),
    adult_hard: Object.freeze({
      id: 'adult_hard',
      label: 'Adult Hard',
      shortLabel: 'Hard',
      ageHint: '18+ Challenge',
      isYouth: false,
      legacyDifficulty: 'hard',
      startingHints: 0,
      startingPhoneAFriend: 1,
    }),
  });

  const CONTENT_MODIFIERS = Object.freeze({
    classic: Object.freeze({
      id: 'classic',
      label: 'Classic',
      description: 'Clean, crowd-pleasing prompts for every group.',
      isAdultOnly: false,
    }),
    weird_wild: Object.freeze({
      id: 'weird_wild',
      label: 'Weird & Wild',
      description: 'Quirky hypotheticals, funny debates, and unexpected twists.',
      isAdultOnly: false,
    }),
    action_twist: Object.freeze({
      id: 'action_twist',
      label: 'Action & Twist',
      description: 'High-energy stakes, rapid picks, and surprise shifts.',
      isAdultOnly: false,
    }),
    spicy_18: Object.freeze({
      id: 'spicy_18',
      label: 'Spicy 18+',
      description: 'Adults-only party prompts. Server-locked when youth seats are present.',
      isAdultOnly: true,
    }),
  });

  const TOPOLOGIES = Object.freeze({
    living_room: Object.freeze({
      id: 'living_room',
      label: 'Living Room (TV + Phones)',
      shortLabel: 'Living Room',
      description: 'Shared TV board on screen; phones lock to "LOOK UP!" when idle.',
      usesLookUpLock: true,
    }),
    airport: Object.freeze({
      id: 'airport',
      label: 'Airport (Phones-Only)',
      shortLabel: 'Airport',
      description: 'No TV needed — compact shared board on every phone + slide-out Host bar.',
      usesLookUpLock: false,
    }),
    pass_around: Object.freeze({
      id: 'pass_around',
      label: 'Pass-Around (Single Device)',
      shortLabel: 'Pass-Around',
      description: 'One phone passed around the table with privacy handoff cards.',
      usesLookUpLock: false,
    }),
    car_mode: Object.freeze({
      id: 'car_mode',
      label: 'Car Mode (Audio + Offline)',
      shortLabel: 'Car Mode',
      description: 'Hands-free radio pacing with Passenger MC buttons (Slice 4).',
      usesLookUpLock: false,
    }),
  });

  const LIFELINE_CONFIG = Object.freeze({
    helperBonusRatio: 0.5,
    trailingPercentileThreshold: 0.5,
    maxHintTokens: 3,
    maxPhoneAFriendTokens: 2,
    phoneAFriendSeconds: 20,
    replenishEveryNRounds: 2,
  });

  const ARCADE_EVENTS = Object.freeze({
    CREATE_ROOM: 'arcade:createRoom',
    JOIN_ROOM: 'arcade:joinRoom',
    REJOIN_ROOM: 'arcade:rejoinRoom',
    RECLAIM_HOST: 'arcade:reclaimHost',
    LIST_MY_ROOMS: 'arcade:listMyRooms',
    CLOSE_ROOM: 'arcade:closeRoom',
    UPDATE_ROOM_CONFIG: 'arcade:updateRoomConfig',
    START_GAME: 'arcade:startGame',
    PLAYER_ACTION: 'arcade:playerAction',
    HOST_ACTION: 'arcade:hostAction',
    PUBLIC_STATE: 'arcade:publicState',
    PRIVATE_STATE: 'arcade:privateState',
    MC_STATE: 'arcade:mcState',
    ROOM_JOINED: 'arcade:roomJoined',
    START_DEMO: 'arcade:startDemo',
    INSPECTOR_EVENT: 'arcade:inspectorEvent',
    ERROR: 'arcade:error',
  });

  const BRAND_LABELS = Object.freeze({
    platform: "Double J's Arcade",
    tagline: 'Retro 1980s Multiplayer Party Arcade',
    games: Object.freeze({
      would_you_rather: 'Split Decision',
      wedge_wars: 'Wedge Wars',
      jeopardy: 'Buzzer Blitz',
      buzzer_blitz: 'Buzzer Blitz',
      sherlock_file: 'The Sherlock File',
      out_of_context: 'Out of Context',
      dont_say_it: "Don't Say It!",
      midnight_howl: 'Midnight Howl',
    }),
    mechanics: Object.freeze({
      switchagories: 'Double J Pick',
      daily_double: 'Double J',
      bonus_stamp: 'JJ',
    }),
  });

  const ALLOWED_ROUNDS = Object.freeze([3, 5, 7]);
  const JOIN_ROUTE_REGEX = /^\/join\/([a-zA-Z]{4})\/?$/;

  function sanitizeRounds(value, fallback = 5) {
    const safeFallback = ALLOWED_ROUNDS.includes(fallback) ? fallback : 5;
    if (typeof value !== 'number' && typeof value !== 'string') return safeFallback;
    if (typeof value === 'string' && value.trim() === '') return safeFallback;
    const n = Number(value);
    if (!Number.isFinite(n)) return safeFallback;
    if (n <= 3) return 3;
    if (n >= 7) return 7;
    return 5;
  }

  const AVATAR_CHOICES = Object.freeze([
    '🦊', '🚀', '🦉', '🦁', '🐙', '🦄', '🐼', '🐸', '🦖', '🐝', '🎸', '⚡',
  ]);

  function isYouthTier(tierId) {
    if (typeof tierId !== 'string') return false;
    const tier = Object.prototype.hasOwnProperty.call(KNOWLEDGE_TIERS, tierId) ? KNOWLEDGE_TIERS[tierId] : null;
    return Boolean(tier && tier.isYouth);
  }

  function sanitizeTier(tierId) {
    return typeof tierId === 'string' && Object.prototype.hasOwnProperty.call(KNOWLEDGE_TIERS, tierId)
      ? tierId
      : 'family_5_12';
  }

  function sanitizeTopology(topologyId) {
    return typeof topologyId === 'string' && Object.prototype.hasOwnProperty.call(TOPOLOGIES, topologyId)
      ? topologyId
      : 'living_room';
  }

  function hasYouthSeat(seats) {
    if (!Array.isArray(seats)) return false;
    return seats.some((seat) => seat && (seat.isYouth || isYouthTier(seat.tier)));
  }

  function canEnableSpicy(tierId, seats) {
    if (isYouthTier(tierId)) return false;
    if (hasYouthSeat(seats)) return false;
    return true;
  }

  function sanitizeModifier(modifierId, tierId, seats) {
    const valid = typeof modifierId === 'string' && Object.prototype.hasOwnProperty.call(CONTENT_MODIFIERS, modifierId)
      ? modifierId
      : 'classic';
    if (valid === 'spicy_18' && !canEnableSpicy(tierId, seats)) {
      return 'classic';
    }
    return valid;
  }

  function stripSpicyFromPack(pack) {
    if (!pack || typeof pack !== 'object') return pack;
    const clean = Object.assign({}, pack);
    const collectionKeys = ['prompts', 'questions', 'boards', 'responses', 'cards', 'roles', 'cases'];
    for (const key of collectionKeys) {
      if (Array.isArray(clean[key])) {
        clean[key] = clean[key].filter((item) => !(item && Array.isArray(item.modifiers) && item.modifiers.includes('spicy_18')));
      }
    }
    return clean;
  }

  function shuffleArray(items) {
    const copy = Array.isArray(items) ? items.slice() : [];
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }

  const DJ_PREF_KEYS = Object.freeze({
    theme: 'dj_theme',
    lite: 'dj_lite',
    sound: 'dj_sound',
  });

  function readLocalPref(win, key, fallback = null) {
    try {
      if (win && win.localStorage && typeof win.localStorage.getItem === 'function') {
        const val = win.localStorage.getItem(key);
        return val === null ? fallback : val;
      }
    } catch {
      // Ignore storage restrictions
    }
    return fallback;
  }

  function writeLocalPref(win, key, value) {
    try {
      if (win && win.localStorage && typeof win.localStorage.setItem === 'function') {
        win.localStorage.setItem(key, String(value));
      }
    } catch {
      // Ignore storage restrictions
    }
  }

  function showToastBanner(el, message, { isOk = false, durationMs = 4500 } = {}) {
    if (!el) return;
    el.textContent = message;
    if (el.classList) {
      el.classList.toggle('toast-ok', Boolean(isOk));
      el.classList.remove('hidden');
    }
    if (typeof clearTimeout === 'function' && el._djToastTimer) clearTimeout(el._djToastTimer);
    if (typeof setTimeout === 'function') {
      el._djToastTimer = setTimeout(() => {
        if (el.classList) el.classList.add('hidden');
      }, durationMs);
    }
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function renderLeaderboardHtml(leaderboard, esc = escapeHtml) {
    const rows = Array.isArray(leaderboard) ? leaderboard : [];
    let lastScore = null;
    let currentRank = 0;
    return rows.map((row, idx) => {
      const score = Number(row.score) || 0;
      if (lastScore === null || score !== lastScore) {
        currentRank = idx + 1;
        lastScore = score;
      }
      const winnerCls = currentRank === 1 ? ' leader-winner' : '';
      return `<div class="leader-row${winnerCls}"><span class="leader-name"><strong>#${currentRank}</strong> ${esc(row.emoji)} ${esc(row.name)}</span> <strong class="leader-score">${score} pts</strong></div>`;
    }).join('');
  }

  function renderCountdownBadge(el, phaseEndsAt, now = Date.now()) {
    if (!el) return;
    if (typeof phaseEndsAt !== 'number' || !Number.isFinite(phaseEndsAt)) {
      if (!el.classList.contains('hidden')) el.classList.add('hidden');
      if (el.classList.contains('timer-urgent')) el.classList.remove('timer-urgent');
      if (el.textContent !== '') el.textContent = '';
      return;
    }
    const sec = Math.max(0, Math.ceil((phaseEndsAt - now) / 1000));
    const nextLabel = `⏱ ${sec}s`;
    const isUrgent = sec <= 5;
    if (el.textContent === nextLabel && !el.classList.contains('hidden') && el.classList.contains('timer-urgent') === isUrgent) {
      return;
    }
    if (el.textContent !== nextLabel) el.textContent = nextLabel;
    if (el.classList.contains('hidden')) el.classList.remove('hidden');
    if (el.classList.contains('timer-urgent') !== isUrgent) el.classList.toggle('timer-urgent', isUrgent);
  }

  function computePhaseDeadline(topology, durationMs, now = Date.now()) {
    if (topology === 'car_mode' || topology === 'pass_around') return null;
    return now + durationMs;
  }

  function buildLeaderboard(seats, scores) {
    const scoreMap = scores && typeof scores === 'object' ? scores : {};
    return (Array.isArray(seats) ? seats : [])
      .map((s) => ({
        seatId: s.seatId,
        name: s.name,
        emoji: s.emoji,
        score: scoreMap[s.seatId] || 0,
      }))
      .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  }

  return {
    BRAND_LABELS,
    ALLOWED_ROUNDS,
    JOIN_ROUTE_REGEX,
    sanitizeRounds,
    KNOWLEDGE_TIERS,
    CONTENT_MODIFIERS,
    TOPOLOGIES,
    LIFELINE_CONFIG,
    ARCADE_EVENTS,
    AVATAR_CHOICES,
    isYouthTier,
    sanitizeTier,
    sanitizeTopology,
    hasYouthSeat,
    canEnableSpicy,
    sanitizeModifier,
    stripSpicyFromPack,
    shuffleArray,
    DJ_PREF_KEYS,
    readLocalPref,
    writeLocalPref,
    showToastBanner,
    escapeHtml,
    renderLeaderboardHtml,
    renderCountdownBadge,
    computePhaseDeadline,
    buildLeaderboard,
  };
}));
