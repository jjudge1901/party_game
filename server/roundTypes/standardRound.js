/* ============================================================
   Double J's Arcade: Wedge Wars — Standard Round Type
   ============================================================ */

const path = require('path');
const { ROUND_CONFIGS } = require(path.join(__dirname, '..', '..', 'public', 'shared', 'socket-helpers.js'));
const { calculatePoints } = require('../scoring');

const config = ROUND_CONFIGS.standard;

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
 * Players see the question and options but not the correct answer.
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
 * @param {number} answer - the selected option index (0-3)
 * @param {object} questionData - the full question data
 * @param {number} answerOrder - 0 = first correct, 1 = second correct, etc.
 * @returns {{ correct: boolean, points: number }}
 */
function scoreAnswer(answer, questionData, answerOrder) {
  const correct = answer === questionData.correctIndex;
  const points = calculatePoints('standard', correct, answerOrder);
  return { correct, points };
}

module.exports = { config, formatQuestionForHost, formatQuestionForPlayer, scoreAnswer };
