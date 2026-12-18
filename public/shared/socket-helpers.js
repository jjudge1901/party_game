/* ============================================================
   Double J's Arcade Wedge Wars — Socket Event Constants & Helpers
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
  HOST_SELECT_GAME: 'host:selectGame',
  LOBBY_GAME_SELECTED: 'lobby:gameSelected',
};

const IMPOSTER_EVENTS = {
  // Player → Server
  PLAYER_READY: 'imposter:playerReady',
  INTERMISSION_SUBMIT: 'imposter:intermissionSubmit',
  PLAYER_VOTE: 'imposter:playerVote',
  PLAYER_GUESS: 'imposter:playerGuess',

  // Host → Server
  HOST_NEXT_SPEAKER: 'imposter:nextSpeaker',
  HOST_END_INTERMISSION: 'imposter:endIntermission',
  HOST_ANOTHER_CLUE_ROUND: 'imposter:anotherClueRound',
  HOST_START_VOTING: 'imposter:startVoting',
  HOST_END_VOTING: 'imposter:endVoting',
  HOST_OVERRIDE_GUESS: 'imposter:overrideGuess',
  HOST_NEXT_ROUND: 'imposter:nextRound',

  // Server → Clients
  LOADING: 'imposter:loading',
  ROLE_REVEAL: 'imposter:roleReveal',
  READY_UPDATE: 'imposter:readyUpdate',
  CLUE_TURN: 'imposter:clueTurn',
  INTERMISSION_START: 'imposter:intermissionStart',
  INTERMISSION_WHISPER: 'imposter:intermissionWhisper',
  INTERMISSION_UPDATE: 'imposter:intermissionUpdate',
  DISCUSSION: 'imposter:discussion',
  VOTING_START: 'imposter:votingStart',
  VOTE_UPDATE: 'imposter:voteUpdate',
  VOTE_REVEAL: 'imposter:voteReveal',
  IMPOSTER_GUESS_START: 'imposter:guessStart',
  ROUND_RESULTS: 'imposter:roundResults',
  GAME_OVER: 'imposter:gameOver',
};

// All 22 standard categories (6 Free + 16 Premium unlocked by default) + 4 Family Mode categories
const IMPOSTER_CATEGORIES = [
  // Standard (Free + Premium merged, all unlocked by default)
  { id: 'animals', name: 'Animals', letter: 'A', emoji: '🐾', group: 'standard' },
  { id: 'food', name: 'Food', letter: 'F', emoji: '🍔', group: 'standard' },
  { id: 'objects', name: 'Objects', letter: 'O', emoji: '🛠️', group: 'standard' },
  { id: 'movies', name: 'Movies', letter: 'M', emoji: '🎬', group: 'standard' },
  { id: 'locations', name: 'Locations', letter: 'L', emoji: '📍', group: 'standard' },
  { id: 'sports', name: 'Sports', letter: 'S', emoji: '⚽', group: 'standard' },
  { id: 'professions', name: 'Professions', letter: 'P', emoji: '👩‍🚀', group: 'standard' },
  { id: 'brands', name: 'Brands', letter: 'B', emoji: '🏷️', group: 'standard' },
  { id: 'tools', name: 'Tools', letter: 'T', emoji: '🔧', group: 'standard' },
  { id: 'vehicles', name: 'Vehicles', letter: 'V', emoji: '🚗', group: 'standard' },
  { id: 'superpowers', name: 'Superpowers', letter: 'S', emoji: '⚡', group: 'standard' },
  { id: 'fears', name: 'Fears', letter: 'F', emoji: '👻', group: 'standard' },
  { id: 'inventions', name: 'Inventions', letter: 'I', emoji: '💡', group: 'standard' },
  { id: 'celebrities', name: 'Celebrities', letter: 'C', emoji: '⭐', group: 'standard' },
  { id: 'games', name: 'Games', letter: 'G', emoji: '🎮', group: 'standard' },
  { id: 'anime', name: 'Anime', letter: 'A', emoji: '🌸', group: 'standard' },
  { id: 'bodyHealth', name: 'Body & Health', letter: 'B', emoji: '🫀', group: 'standard' },
  { id: 'schoolEducation', name: 'School & Education', letter: 'S', emoji: '🎓', group: 'standard' },
  { id: 'hobbiesActivities', name: 'Hobbies & Activities', letter: 'H', emoji: '🎨', group: 'standard' },
  { id: 'loveRomance', name: 'Love & Romance', letter: 'L', emoji: '💘', group: 'standard' },
  { id: 'countries', name: 'Countries', letter: 'C', emoji: '🗺️', group: 'standard' },
  { id: 'cities', name: 'Cities', letter: 'C', emoji: '🏙️', group: 'standard' },

  // Family Mode (excluded unless explicitly selected)
  { id: 'familyAnimals', name: 'Animals', letter: 'A', emoji: '🐶', group: 'family' },
  { id: 'familyFood', name: 'Food', letter: 'F', emoji: '🍕', group: 'family' },
  { id: 'familyPlaytime', name: 'Playtime', letter: 'P', emoji: '🧸', group: 'family' },
  { id: 'familyWorld', name: 'World', letter: 'W', emoji: '🌎', group: 'family' },
];

const IMPOSTER_STATES = {
  IDLE: 'idle',
  LOADING: 'loading',
  ROLE_REVEAL: 'roleReveal',
  CLUES: 'clues',
  INTERMISSION: 'intermission',
  DISCUSSION: 'discussion',
  VOTING: 'voting',
  VOTE_REVEAL: 'voteReveal',
  IMPOSTER_GUESS: 'imposterGuess',
  ROUND_RESULTS: 'roundResults',
  GAME_OVER: 'gameOver',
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
  { id: 'switchagories', name: 'Switchagories', description: 'Choose the category! Double points if you ace your own pick.' },
  { id: 'steal', name: 'Steal', description: 'Got it wrong? Others can buzz in and steal your points!' },
];

const AVATAR_EMOJIS = [
  '🎮', '🎯', '🧠', '🎪', '🚀', '🦊', '🐉', '🎸',
  '🌟', '🔥', '💎', '🎭', '🦁', '🐙', '🌈', '⚡',
  '🎲', '🏆', '🦄', '🐺', '🌸', '🎵', '🦅', '🍀',
  '🎩', '🦋', '🌊', '🦉', '🐧', '💫', '🦖', '🎃',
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
    IMPOSTER_EVENTS,
    IMPOSTER_CATEGORIES,
    IMPOSTER_STATES,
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
  window.IMPOSTER_EVENTS = IMPOSTER_EVENTS;
  window.IMPOSTER_CATEGORIES = IMPOSTER_CATEGORIES;
  window.IMPOSTER_STATES = IMPOSTER_STATES;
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
