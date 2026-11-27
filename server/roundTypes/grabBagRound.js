/* ============================================================
   Double J's Arcade Wedge Wars — Grab Bag Round Type
   ============================================================ */

const { calculatePoints } = require('../scoring');

const config = {
  questionsCount: 3,
  timerSeconds: 15,
  inputType: 'grabBag',
  isTurnBased: true,
  perPickSeconds: 10,
};

/**
 * Format question data for the host/TV display.
 */
function formatQuestionForHost(questionData) {
  return {
    question: questionData.question,
    allOptions: questionData.allOptions,
    correctIndices: questionData.correctIndices,
    category: questionData.category,
  };
}

/**
 * Format question data for the player's phone.
 * Players see all 16 options but not which are correct.
 */
function formatQuestionForPlayer(questionData) {
  return {
    question: questionData.question,
    allOptions: questionData.allOptions,
    category: questionData.category,
  };
}

/**
 * Score a single pick in the grab bag.
 * @param {number} answer - the index of the picked option (0-15)
 * @param {object} questionData
 * @param {number} answerOrder - not used
 * @returns {{ correct: boolean, points: number, eliminated: boolean }}
 */
function scoreAnswer(answer, questionData, answerOrder) {
  const correct = questionData.correctIndices.includes(answer);
  const points = calculatePoints('grabBag', correct, 0);
  return { correct, points, eliminated: !correct };
}

module.exports = { config, formatQuestionForHost, formatQuestionForPlayer, scoreAnswer };
