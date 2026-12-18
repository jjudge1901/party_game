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
      label: 'Family & Tweens (5–12)',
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

  const ARCADE_GAMES = Object.freeze({
    would_you_rather: Object.freeze({
      id: 'would_you_rather',
      name: 'Would You Rather',
      tagline: 'Vote in secret, spark a 30-second debate, or predict the Spotlight player.',
      minPlayers: 2,
      maxPlayers: 12,
      status: 'ready',
      wave: 1,
      modes: Object.freeze([
        { id: 'split_vote', label: 'Room Split Vote', description: 'Pick A or B, reveal the room split, and defend your choice.' },
        { id: 'predict_spotlight', label: 'Predict the Spotlight', description: 'Guess what the Spotlight player will pick to earn +100 pts.' },
      ]),
    }),
    wedge_wars: Object.freeze({
      id: 'wedge_wars',
      name: 'Wedge Wars Trivia',
      tagline: '6 categories, 7 round types, and Final Wager on the TV + Phone engine.',
      minPlayers: 2,
      maxPlayers: 8,
      status: 'lan_route',
      lanUrl: '/wedge-wars/tv',
      wave: 1,
    }),
    jeopardy: Object.freeze({
      id: 'jeopardy',
      name: 'Jeopardy Buzz-In Board',
      tagline: '5x5 category grid, Daily Doubles, eyes-up buzzer gating, and Co-op Lifelines.',
      minPlayers: 2,
      maxPlayers: 10,
      status: 'coming_soon',
      wave: 1,
    }),
  });

  const ARCADE_EVENTS = Object.freeze({
    CREATE_ROOM: 'arcade:createRoom',
    JOIN_ROOM: 'arcade:joinRoom',
    REJOIN_ROOM: 'arcade:rejoinRoom',
    UPDATE_ROOM_CONFIG: 'arcade:updateRoomConfig',
    START_GAME: 'arcade:startGame',
    PLAYER_ACTION: 'arcade:playerAction',
    HOST_ACTION: 'arcade:hostAction',
    RETURN_LOBBY: 'arcade:returnLobby',
    LEAVE_ROOM: 'arcade:leaveRoom',
    PUBLIC_STATE: 'arcade:publicState',
    PRIVATE_STATE: 'arcade:privateState',
    MC_STATE: 'arcade:mcState',
    ROOM_JOINED: 'arcade:roomJoined',
    ERROR: 'arcade:error',
  });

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
      : 'adult_standard';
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

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  return {
    KNOWLEDGE_TIERS,
    CONTENT_MODIFIERS,
    TOPOLOGIES,
    LIFELINE_CONFIG,
    ARCADE_GAMES,
    ARCADE_EVENTS,
    AVATAR_CHOICES,
    isYouthTier,
    sanitizeTier,
    sanitizeTopology,
    hasYouthSeat,
    canEnableSpicy,
    sanitizeModifier,
    stripSpicyFromPack,
    escapeHtml,
  };
}));
