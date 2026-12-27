/* ============================================================
   Double J's Arcade: Wedge Wars — Socket Event Constants & Helpers
   ============================================================ */

const EVENTS = {
  // Player → Server
  PLAYER_JOIN: 'player:join',
  PLAYER_ANSWER: 'player:answer',
  PLAYER_BUZZ: 'player:buzz',
  PLAYER_STEAL_ANSWER: 'player:stealAnswer',
  PLAYER_CATEGORY_PICK: 'player:categoryPick',
  PLAYER_WEDGE_PICK: 'player:wedgePick',
  PLAYER_WAGER: 'player:wager',
  PLAYER_FINAL_ANSWER: 'player:finalAnswer',
  PLAYER_USE_HINT: 'player:useHint',
  PLAYER_PHONE_FRIEND: 'player:phoneFriend',

  // Host → Server
  HOST_START_GAME: 'host:startGame',
  HOST_OVERRIDE: 'host:override',
  HOST_FINAL_OVERRIDE: 'host:finalOverride',
  HOST_PAUSE: 'host:pause',
  HOST_RESUME: 'host:resume',
  HOST_ADVANCE: 'host:advance',

  // Server → Host (TV)
  PLAYER_LEFT: 'player:left',
  GAME_LOADING: 'game:loading',
  GAME_ROUND_INTRO: 'game:roundIntro',
  GAME_QUESTION: 'game:question',
  GAME_PLAYER_ANSWERED: 'game:playerAnswered',
  GAME_ANSWER_REVEAL: 'game:answerReveal',
  GAME_ROUND_RESULTS: 'game:roundResults',
  GAME_FINAL_WAGER_STAKE: 'game:finalWagerStake',
  GAME_FINAL_WAGER_QUESTION: 'game:finalWagerQuestion',
  GAME_FINAL_WAGER_REVEAL: 'game:finalWagerReveal',
  GAME_ENDGAME: 'game:endgame',
  GAME_OVER: 'game:gameOver',
  GAME_PAUSED: 'game:paused',
  GAME_RESUMED: 'game:resumed',
  GAME_ERROR: 'game:error',

  // Server → Player (Phone)
  JOIN_SUCCESS: 'join:success',
  JOIN_ERROR: 'join:error',
  GAME_STARTING: 'game:starting',
  GAME_QUESTION_PLAYER: 'game:questionPlayer',
  GAME_ANSWER_RESULT: 'game:answerResult',
  GAME_ROUND_RESULTS_PLAYER: 'game:roundResultsPlayer',
  GAME_OVER_PLAYER: 'game:gameOverPlayer',
  GAME_CATEGORY_PICK: 'game:categoryPick',
  GAME_STEAL_OPPORTUNITY: 'game:stealOpportunity',
  GAME_WAITING: 'game:waiting',
  GAME_WEDGE_PICK: 'game:wedgePick',
  GAME_WEDGE_AWARDED: 'game:wedgeAwarded',
  GAME_GRAB_BAG_TURN: 'game:grabBagTurn',
  GAME_GRAB_BAG_PICK: 'game:grabBagPick',
  GAME_HINT_GRANTED: 'game:hintGranted',
  GAME_PHONE_FRIEND_ACTIVE: 'game:phoneFriendActive',
  GAME_LIFELINE_UPDATE: 'game:lifelineUpdate',

  // Lobby
  LOBBY_UPDATE: 'lobby:update',
  RETURN_TO_LOBBY: 'lobby:return',
};

const CATEGORIES = [
  { id: 'geo', name: 'Geography', color: '#00b4ff', emoji: '🌍' },
  { id: 'ent', name: 'Entertainment', color: '#ff4da6', emoji: '🎬' },
  { id: 'hist', name: 'History', color: '#ffd700', emoji: '📜' },
  { id: 'art', name: 'Art & Literature', color: '#a855f7', emoji: '🎨' },
  { id: 'sci', name: 'Science & Nature', color: '#22c55e', emoji: '🔬' },
  { id: 'sport', name: 'Sports & Leisure', color: '#ff8c00', emoji: '⚽' },
];

const ROUND_TYPES = [
  { id: 'standard', name: 'Standard', description: 'Multiple choice — everyone answers at once. Fastest correct answer gets bonus points!' },
  { id: 'freeText', name: 'Free Text', description: 'Type your answer! AI judges your response. More points for the harder format.' },
  { id: 'blitz', name: 'Blitz', description: 'Speed round! 10 rapid-fire questions in 60 seconds. Most correct answers wins!' },
  { id: 'closeCall', name: 'Close Call', description: 'All 5 answers are correct — but pick the BEST one for maximum points!' },
  { id: 'grabBag', name: 'Grab Bag', description: '16 answers shown, only 8 are correct. Pick carefully — wrong picks eliminate you!' },
  { id: 'switchagories', name: 'Double J Pick', description: 'Choose the category! Double points if you ace your own pick.' },
  { id: 'steal', name: 'Steal', description: 'Got it wrong? Others can buzz in and steal your points!' },
];

const AVATAR_EMOJIS = [
  '🎮', '🎯', '🧠', '🎪', '🚀', '🦊', '🐉', '🎸',
  '🌟', '🔥', '💎', '🎭', '🦁', '🐙', '🌈', '⚡',
  '🎲', '🏆', '🦄', '🐺', '🌸', '🎵', '🦅', '🍀',
  '🎩', '🦋', '🌊', '🦉', '🐧', '💫', '🦖', '🎃',
  '🐼', '🐸', '🐝',
];

const GAME_STATES = {
  LOBBY: 'lobby',
  LOADING: 'loading',
  ROUND_INTRO: 'roundIntro',
  QUESTION_ACTIVE: 'questionActive',
  STEAL_ACTIVE: 'stealActive',
  ANSWER_REVEAL: 'answerReveal',
  ROUND_RESULTS: 'roundResults',
  FINAL_WAGER_STAKE: 'FINAL_WAGER_STAKE',
  FINAL_WAGER_QUESTION: 'FINAL_WAGER_QUESTION',
  FINAL_WAGER_REVEAL: 'FINAL_WAGER_REVEAL',
  ENDGAME: 'endgame',
  GAME_OVER: 'gameOver',
};

const FINAL_WAGER_CONFIG = {
  stakeSeconds: 20,
  questionSeconds: 30,
  revealMs: 10000,
  overrideExtendMs: 6000,
  comebackFloor: 200,
  finaleWedgeThresholdRatio: 0.5,
};

const ENDGAME_TYPES = [
  'highestScore',
  'classicTP',
];

// Single source of truth for Wedge Wars scoring payouts (consumed by server/scoring.js, host TV, and tests)
const WEDGE_WARS_POINTS = {
  standard: { correct: 100, speedBonus1st: 50, speedBonus2nd: 25 },
  freeText: { correct: 150 },
  blitz: { perCorrect: 50 },
  closeCall: { rank1: 200, rank2: 150, rank3: 100, rank4: 50, rank5: 25 },
  grabBag: { perCorrect: 50 },
  switchagories: { ownCategory: 200, otherCategory: 100 },
  steal: { successful: 150 },
};

// Single source of truth for Wedge Wars 5 difficulty levels (consumed by host UI & LLM prompts/safety)
const DIFFICULTY_LEVELS = [
  {
    id: 'kids',
    label: 'Kids',
    emoji: '🧒',
    hint: 'Elementary & kid-friendly facts (ages 6–11)',
    strictFamilySafety: true,
    promptDescription: 'kids-level (ages 6–11): simple, fun, approachable questions about animals, cartoons, Disney, basic science, space, geography, and everyday facts. Use clear language and strictly kid-safe topics.',
  },
  {
    id: 'family',
    label: 'Family',
    emoji: '👨‍👩‍👧',
    hint: 'Fun all-ages trivia everyone can enjoy',
    strictFamilySafety: true,
    promptDescription: 'family-friendly, suitable for kids and adults. Crowd-pleasing pop culture, general knowledge, and classics everyone knows. Avoid overly obscure or adult-only topics.',
  },
  {
    id: 'standard',
    label: 'Standard',
    emoji: '🎯',
    hint: 'Classic pub-trivia mix for teens & adults',
    strictFamilySafety: false,
    promptDescription: 'adult-level trivia, challenging but fair. Can include pop culture, current events, and niche knowledge.',
  },
  {
    id: 'hard',
    label: 'Hard',
    emoji: '🔥',
    hint: 'Challenging trivia-night depth & trickier choices',
    strictFamilySafety: false,
    promptDescription: 'challenging trivia-night difficulty for experienced adults: deeper history, science, world geography, literature, and sports with plausible distractors that require solid knowledge.',
  },
  {
    id: 'expert',
    label: 'Expert',
    emoji: '🧠',
    hint: 'Jeopardy! Champions level — deep & obscure facts',
    strictFamilySafety: false,
    promptDescription: 'expert / Jeopardy! Tournament of Champions difficulty: obscure historical facts, nuanced science, classical literature, fine arts, advanced geography, and very close distractors designed to stump trivia buffs.',
  },
];

// Single source of truth for per-round timers, question counts, and input types
const ROUND_CONFIGS = {
  standard: {
    questionsCount: 5,
    timerSeconds: 20,
    inputType: 'multipleChoice',
  },
  freeText: {
    questionsCount: 3,
    timerSeconds: 30,
    inputType: 'freeText',
  },
  blitz: {
    questionsCount: 10,
    timerSeconds: 60,
    inputType: 'multipleChoice',
    isRapidFire: true,
    perQuestionSeconds: 6,
  },
  closeCall: {
    questionsCount: 3,
    timerSeconds: 20,
    inputType: 'closeCall',
  },
  grabBag: {
    questionsCount: 3,
    timerSeconds: 15,
    inputType: 'grabBag',
    isTurnBased: true,
    perPickSeconds: 10,
  },
  switchagories: {
    questionsCount: 6,
    timerSeconds: 20,
    categoryPickSeconds: 10,
    inputType: 'multipleChoice',
    hasCategoryPick: true,
  },
  steal: {
    questionsCount: 5,
    timerSeconds: 20,
    stealWindowSeconds: 5,
    inputType: 'multipleChoice',
    hasStealPhase: true,
  },
};

// Export for Node.js (server) or expose globally (browser)
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    EVENTS,
    CATEGORIES,
    ROUND_TYPES,
    AVATAR_EMOJIS,
    GAME_STATES,
    FINAL_WAGER_CONFIG,
    ENDGAME_TYPES,
    WEDGE_WARS_POINTS,
    DIFFICULTY_LEVELS,
    ROUND_CONFIGS,
  };
} else {
  window.EVENTS = EVENTS;
  window.CATEGORIES = CATEGORIES;
  window.ROUND_TYPES = ROUND_TYPES;
  window.AVATAR_EMOJIS = AVATAR_EMOJIS;
  window.GAME_STATES = GAME_STATES;
  window.FINAL_WAGER_CONFIG = FINAL_WAGER_CONFIG;
  window.ENDGAME_TYPES = ENDGAME_TYPES;
  window.WEDGE_WARS_POINTS = WEDGE_WARS_POINTS;
  window.DIFFICULTY_LEVELS = DIFFICULTY_LEVELS;
  window.ROUND_CONFIGS = ROUND_CONFIGS;
}
