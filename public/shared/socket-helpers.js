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

  // Host → Server
  HOST_START_GAME: 'host:startGame',
  HOST_OVERRIDE: 'host:override',
  HOST_PAUSE: 'host:pause',
  HOST_RESUME: 'host:resume',
  HOST_ADVANCE: 'host:advance',

  // Server → Host (TV)
  PLAYER_JOINED: 'player:joined',
  PLAYER_LEFT: 'player:left',
  GAME_LOADING: 'game:loading',
  GAME_ROUND_INTRO: 'game:roundIntro',
  GAME_QUESTION: 'game:question',
  GAME_PLAYER_ANSWERED: 'game:playerAnswered',
  GAME_ANSWER_REVEAL: 'game:answerReveal',
  GAME_ROUND_RESULTS: 'game:roundResults',
  GAME_ENDGAME: 'game:endgame',
  GAME_ENDGAME_QUESTION: 'game:endgameQuestion',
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
  { id: 'switchagories', name: 'Switchagories', description: 'Choose the category! Double points if you ace your own pick.' },
  { id: 'steal', name: 'Steal', description: 'Got it wrong? Others can buzz in and steal your points!' },
];

const AVATAR_EMOJIS = [
  '🎮', '🎯', '🧠', '🎪', '🚀', '🦊', '🐉', '🎸',
  '🌟', '🔥', '💎', '🎭', '🦁', '🐙', '🌈', '⚡',
  '🎲', '🏆', '🦄', '🐺', '🌸', '🎵', '🦅', '🍀',
  '🎩', '🦋', '🌊', '🎪', '🐧', '💫', '🦖', '🎃',
];

const GAME_STATES = {
  LOBBY: 'lobby',
  LOADING: 'loading',
  ROUND_INTRO: 'roundIntro',
  QUESTION_ACTIVE: 'questionActive',
  STEAL_ACTIVE: 'stealActive',
  ANSWER_REVEAL: 'answerReveal',
  ROUND_RESULTS: 'roundResults',
  ENDGAME: 'endgame',
  GAME_OVER: 'gameOver',
};

const ENDGAME_TYPES = [
  'finalShowdown',
  'highestScore',
  'classicTP',
  'suddenDeath',
];

// Export for Node.js (server) or expose globally (browser)
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { EVENTS, CATEGORIES, ROUND_TYPES, AVATAR_EMOJIS, GAME_STATES, ENDGAME_TYPES };
} else {
  window.EVENTS = EVENTS;
  window.CATEGORIES = CATEGORIES;
  window.ROUND_TYPES = ROUND_TYPES;
  window.AVATAR_EMOJIS = AVATAR_EMOJIS;
  window.GAME_STATES = GAME_STATES;
  window.ENDGAME_TYPES = ENDGAME_TYPES;
}
