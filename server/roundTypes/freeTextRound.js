/* ============================================================
   Double J's Arcade: Wedge Wars — Free Text Round Type
   ============================================================ */

const path = require('path');
const { ROUND_CONFIGS } = require(path.join(__dirname, '..', '..', 'public', 'shared', 'socket-helpers.js'));
const { calculatePoints } = require('../scoring');

const config = ROUND_CONFIGS.freeText;

/**
 * Format question data for the host/TV display.
 */
function formatQuestionForHost(questionData) {
  return {
    question: questionData.question,
    answer: questionData.answer,
    acceptableAnswers: questionData.acceptableAnswers,
    hint: questionData.hint,
    category: questionData.category,
  };
}

/**
 * Format question data for the player's phone.
 * Players see question and hint, but not the answer.
 */
function formatQuestionForPlayer(questionData) {
  return {
    question: questionData.question,
    hint: questionData.hint,
    category: questionData.category,
  };
}

/**
 * Score a player's answer.
 * For free text, the actual LLM judging happens in gameManager.
 * This handles the points calculation after judgment.
 * @param {*} answer - not used directly here; LLM judges externally
 * @param {object} questionData
 * @param {number} answerOrder - not used for free text (no speed bonus)
 * @param {boolean} isCorrect - determined by LLM judge
 * @returns {{ correct: boolean, points: number }}
 */
function scoreAnswer(answer, questionData, answerOrder, isCorrect) {
  // For free text, isCorrect is determined externally by LLM
  const correct = isCorrect != null ? isCorrect : false;
  const points = calculatePoints('freeText', correct, answerOrder);
  return { correct, points };
}

module.exports = { config, formatQuestionForHost, formatQuestionForPlayer, scoreAnswer };
