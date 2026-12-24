/* ============================================================
   Double J's Arcade: Wedge Wars — Steal Round Type
   ============================================================ */

const path = require('path');
const { ROUND_CONFIGS } = require(path.join(__dirname, '..', '..', 'public', 'shared', 'socket-helpers.js'));
const { calculatePoints } = require('../scoring');

const config = ROUND_CONFIGS.steal;

/**
 * Format question data for the host/TV display.
 */
function formatQuestionForHost(questionData) {
  return {
    question: questionData.question,
    options: questionData.options,
    correctIndex: questionData.correctIndex,
    category: questionData.category,
  };
}

/**
 * Format question data for the player's phone.
 */
function formatQuestionForPlayer(questionData) {
  return {
    question: questionData.question,
    options: questionData.options,
    category: questionData.category,
  };
}

/**
 * Score a player's answer.
 * @param {number} answer - selected option index
 * @param {object} questionData
 * @param {number} answerOrder - not used for steal
 * @param {*} _isCorrect - not used
 * @param {*} _shuffleMap - not used
 * @param {*} _isOwnCategory - not used
 * @param {boolean} isSteal - whether this is a steal attempt
 * @returns {{ correct: boolean, points: number }}
 */
function scoreAnswer(answer, questionData, answerOrder, _isCorrect, _shuffleMap, _isOwnCategory, isSteal) {
  const correct = answer === questionData.correctIndex;
  const points = calculatePoints('steal', correct, 0, { stealSuccess: !!isSteal });
  return { correct, points };
}

module.exports = { config, formatQuestionForHost, formatQuestionForPlayer, scoreAnswer };
