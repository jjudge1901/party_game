/* ============================================================
   Double J's Arcade: Wedge Wars — Close Call Round Type
   ============================================================ */

const path = require('path');
const { ROUND_CONFIGS } = require(path.join(__dirname, '..', '..', 'public', 'shared', 'socket-helpers.js'));
const { calculatePoints } = require('../scoring');

const config = ROUND_CONFIGS.closeCall;

/**
 * Format question data for the host/TV display.
 * Shuffles options so the TV does not spoil the #1 best answer before reveal.
 */
function formatQuestionForHost(questionData) {
  const options = Array.isArray(questionData.rankedAnswers)
    ? questionData.rankedAnswers.slice()
    : [];
  for (let i = options.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [options[i], options[j]] = [options[j], options[i]];
  }
  return {
    question: questionData.question,
    options,
    category: questionData.category,
  };
}

/**
 * Format question data for the player's phone.
 * Players see the options shuffled — they must pick the best one.
 * We attach shuffleMap so we can map back to the original rank.
 */
function formatQuestionForPlayer(questionData) {
  // Create a shuffled version of the ranked answers
  const indices = [0, 1, 2, 3, 4];
  for (let i = indices.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [indices[i], indices[j]] = [indices[j], indices[i]];
  }
  const shuffledOptions = indices.map(i => questionData.rankedAnswers[i]);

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
