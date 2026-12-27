/* ============================================================
   Double J's Arcade: Wedge Wars — Close Call Round Type
   ============================================================ */

const path = require('path');
const { ROUND_CONFIGS } = require(path.join(__dirname, '..', '..', 'public', 'shared', 'socket-helpers.js'));
const { calculatePoints } = require('../scoring');

const config = ROUND_CONFIGS.closeCall;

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
  const ranked = Array.isArray(questionData.rankedAnswers) ? questionData.rankedAnswers : [];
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
  const ranked = Array.isArray(questionData.rankedAnswers) ? questionData.rankedAnswers : [];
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

module.exports = { config, formatQuestionForHost, formatQuestionForPlayer, scoreAnswer };
