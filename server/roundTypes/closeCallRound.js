/* ============================================================
   Double J's Arcade: Wedge Wars — Close Call Round Type
   ============================================================ */

const path = require('path');
const { ROUND_CONFIGS } = require(path.join(__dirname, '..', '..', 'public', 'shared', 'socket-helpers.js'));
const { calculatePoints } = require('../scoring');

const config = ROUND_CONFIGS.closeCall;

const CLOSE_CALL_SPOILER_PAREN_RE = /\([^)]*(?:\d|first|second|third|fourth|fifth|most|least|largest|smallest|longest|shortest|oldest|youngest|highest|lowest|fastest|slowest|rank|#)[^)]*\)/i;
const CLOSE_CALL_SPOILER_STRIP_RE = /\s*\([^)]*(?:\d|first|second|third|fourth|fifth|most|least|largest|smallest|longest|shortest|oldest|youngest|highest|lowest|fastest|slowest|rank|#)[^)]*\)\s*/gi;
const CLOSE_CALL_TIME_QUESTION_RE = /earliest|oldest|released|year|when|first|came|published|hosted/i;

/**
 * Identify Close Call options that leak numeric/ranking metrics in parentheses,
 * while preserving a single 4-digit remake year disambiguator (e.g., "The Lion King (2019)")
 * on non-chronological questions.
 */
function findCloseCallOptionSpoilers(rankedAnswers, questionText = '') {
  const arr = Array.isArray(rankedAnswers) ? rankedAnswers : [];
  const leaked = arr.filter((opt) => CLOSE_CALL_SPOILER_PAREN_RE.test(String(opt || '')));
  if (leaked.length === 0) return [];
  const isSingleRemakeDisambiguator = (
    leaked.length === 1 &&
    /\(\d{4}\)/.test(String(leaked[0])) &&
    !CLOSE_CALL_TIME_QUESTION_RE.test(String(questionText || ''))
  );
  return isSingleRemakeDisambiguator ? [] : leaked;
}

/**
 * Strip parenthesized numeric/ranking spoilers from Close Call options at runtime
 * so neither offline packs nor live LLM responses ever display ranking numbers on buttons.
 */
function sanitizeCloseCallOptions(rankedAnswers, questionText = '') {
  const arr = Array.isArray(rankedAnswers) ? rankedAnswers.map((opt) => String(opt || '').trim()) : [];
  if (findCloseCallOptionSpoilers(arr, questionText).length === 0) {
    return arr;
  }
  const cleaned = arr.map((opt) => opt.replace(CLOSE_CALL_SPOILER_STRIP_RE, ' ').replace(/\s+/g, ' ').trim());
  const nonEmpty = cleaned.every((opt) => opt.length > 0);
  const unique = new Set(cleaned.map((opt) => opt.toLowerCase())).size === cleaned.length;
  return nonEmpty && unique ? cleaned : arr;
}

/**
 * Build a deterministic-length Fisher-Yates index permutation for Close Call.
 */
function createShuffleMap(count) {
  const indices = [];
  for (let i = 0; i < count; i += 1) indices.push(i);
  for (let i = indices.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [indices[i], indices[j]] = [indices[j], indices[i]];
  }
  return indices;
}

/**
 * Format question data for the host/TV display.
 * Shuffles options once and attaches _shuffleMap so TV and all player phones share identical A-E letters.
 */
function formatQuestionForHost(questionData) {
  const ranked = sanitizeCloseCallOptions(questionData.rankedAnswers, questionData.question);
  const indices = createShuffleMap(ranked.length);
  const options = indices.map((i) => ranked[i]);
  return {
    question: questionData.question,
    options,
    category: questionData.category,
    _shuffleMap: indices,
  };
}

/**
 * Format question data for the player's phone.
 * Reuses sharedShuffleMap when provided — phone A-E buttons match the TV display verbatim.
 */
function formatQuestionForPlayer(questionData, sharedShuffleMap) {
  const ranked = sanitizeCloseCallOptions(questionData.rankedAnswers, questionData.question);
  const indices = Array.isArray(sharedShuffleMap) && sharedShuffleMap.length === ranked.length
    ? sharedShuffleMap.slice()
    : createShuffleMap(ranked.length);
  const shuffledOptions = indices.map((i) => ranked[i]);

  return {
    question: questionData.question,
    options: shuffledOptions,
    category: questionData.category,
    _shuffleMap: indices, // internal: maps shuffled index → original rank
  };
}

/**
 * Score a player's answer.
 * @param {number} answer - selected index in the shuffled list
 * @param {object} questionData - original question data
 * @param {number} answerOrder - not used for closeCall
 * @param {*} _isCorrect - not used
 * @param {number[]} shuffleMap - maps shuffled index → original rank
 * @returns {{ correct: boolean, points: number, rankPicked: number }}
 */
function scoreAnswer(answer, questionData, answerOrder, _isCorrect, shuffleMap) {
  if (answer === null || answer === undefined || !Number.isInteger(answer)) {
    return { correct: false, points: 0, rankPicked: null };
  }
  const rankPicked = shuffleMap ? shuffleMap[answer] : answer;
  if (!Number.isInteger(rankPicked) || rankPicked < 0) {
    return { correct: false, points: 0, rankPicked: null };
  }
  // All valid answers are "correct" in close call, but points vary by rank
  const points = calculatePoints('closeCall', true, 0, { rankPicked });
  return { correct: true, points, rankPicked };
}

module.exports = {
  config,
  formatQuestionForHost,
  formatQuestionForPlayer,
  scoreAnswer,
  findCloseCallOptionSpoilers,
  sanitizeCloseCallOptions,
};
