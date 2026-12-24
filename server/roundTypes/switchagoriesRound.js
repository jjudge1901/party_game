/* ============================================================
   Double J's Arcade: Wedge Wars — Double J Pick Round Type
   ============================================================ */

const path = require('path');
const { ROUND_CONFIGS } = require(path.join(__dirname, '..', '..', 'public', 'shared', 'socket-helpers.js'));
const { calculatePoints } = require('../scoring');

const config = ROUND_CONFIGS.switchagories;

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
 * @param {number} answerOrder - not used for switchagories
 * @param {*} _isCorrect - not used
 * @param {*} _shuffleMap - not used
 * @param {boolean} isOwnCategory - whether this was the player's chosen category
 * @returns {{ correct: boolean, points: number }}
 */
function scoreAnswer(answer, questionData, answerOrder, _isCorrect, _shuffleMap, isOwnCategory) {
  const correct = answer === questionData.correctIndex;
  const points = calculatePoints('switchagories', correct, 0, { isOwnCategory: !!isOwnCategory });
  return { correct, points };
}

module.exports = { config, formatQuestionForHost, formatQuestionForPlayer, scoreAnswer };
