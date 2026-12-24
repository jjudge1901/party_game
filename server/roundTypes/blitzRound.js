/* ============================================================
   Double J's Arcade: Wedge Wars — Blitz Round Type
   ============================================================ */

const path = require('path');
const { ROUND_CONFIGS } = require(path.join(__dirname, '..', '..', 'public', 'shared', 'socket-helpers.js'));
const { calculatePoints } = require('../scoring');

const config = ROUND_CONFIGS.blitz;

/**
 * Format question data for the host/TV display.
 */
function formatQuestionForHost(questionData) {
  return {
    question: questionData.question,
    options: questionData.options,
    correctIndex: questionData.correctIndex,
  };
}

/**
 * Format question data for the player's phone.
 */
function formatQuestionForPlayer(questionData) {
  return {
    question: questionData.question,
    options: questionData.options,
  };
}

/**
 * Score a player's answer.
 * @param {number} answer - selected option index
 * @param {object} questionData
 * @param {number} answerOrder - not used for blitz (no speed bonus)
 * @returns {{ correct: boolean, points: number }}
 */
function scoreAnswer(answer, questionData, answerOrder) {
  const correct = answer === questionData.correctIndex;
  const points = calculatePoints('blitz', correct, 0);
  return { correct, points };
}

module.exports = { config, formatQuestionForHost, formatQuestionForPlayer, scoreAnswer };
