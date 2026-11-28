/* ============================================================
   Double J's Arcade Wedge Wars — Question Generator
   ============================================================ */

const path = require('path');
const geminiClient = require('./geminiClient');
const { CATEGORIES, ROUND_TYPES } = require(path.join(__dirname, '..', 'public', 'shared', 'socket-helpers.js'));

const standardRound = require('./roundTypes/standardRound');
const freeTextRound = require('./roundTypes/freeTextRound');
const blitzRound = require('./roundTypes/blitzRound');
const closeCallRound = require('./roundTypes/closeCallRound');
const grabBagRound = require('./roundTypes/grabBagRound');
const switchagoriesRound = require('./roundTypes/switchagoriesRound');
const stealRound = require('./roundTypes/stealRound');

// Derive round question counts directly from each round module's config (single source of truth)
const ROUND_QUESTION_COUNTS = {
  standard: standardRound.config.questionsCount,
  freeText: freeTextRound.config.questionsCount,
  blitz: blitzRound.config.questionsCount,
  closeCall: closeCallRound.config.questionsCount,
  grabBag: grabBagRound.config.questionsCount,
  switchagories: switchagoriesRound.config.questionsCount,
  steal: stealRound.config.questionsCount,
};

/**
 * Generate all questions for every round in the game.
 * @param {Array<{ roundType: string, category: string }>} rounds
 * @param {string} difficulty
 * @param {boolean} testMode - if true, use hardcoded questions (no API calls)
 */
async function generateAllQuestions(rounds, difficulty, testMode = false, onProgress = null) {
  if (testMode) {
    if (typeof onProgress === 'function') onProgress(1, 1);
    return generateTestQuestions(rounds);
  }

  // Build lazy generation thunks so each batch actually starts only when awaited
  const generationTasks = rounds.map((round) => {
    const count = ROUND_QUESTION_COUNTS[round.roundType] || 5;

    // For switchagories, we pass a special category hint but the prompt handles all 6
    const categoryName = round.roundType === 'switchagories'
      ? 'all categories'
      : getCategoryName(round.category);

    return {
      roundType: round.roundType,
      category: round.category,
      run: () => geminiClient.generateQuestions(categoryName, round.roundType, difficulty, count),
    };
  });

  // Execute in batches of 3 to avoid rate limiting
  const BATCH_SIZE = 3;
  const totalBatches = Math.max(1, Math.ceil(generationTasks.length / BATCH_SIZE));
  const results = [];

  for (let i = 0; i < generationTasks.length; i += BATCH_SIZE) {
    const batch = generationTasks.slice(i, i + BATCH_SIZE);
    const batchResults = await Promise.all(batch.map(task => task.run()));

    for (let j = 0; j < batch.length; j++) {
      results.push({
        roundType: batch[j].roundType,
        category: batch[j].category,
        questions: validateQuestions(batchResults[j], batch[j].roundType),
      });
    }

    if (typeof onProgress === 'function') {
      const completedBatches = Math.min(totalBatches, Math.floor(i / BATCH_SIZE) + 1);
      onProgress(completedBatches, totalBatches);
    }
  }

  return { rounds: results };
}

/**
 * Generate questions from the hardcoded test bank (zero API calls).
 */
function generateTestQuestions(rounds) {
  const { getTestQuestions } = require('./testQuestions');
  const results = rounds.map((round) => {
    const count = ROUND_QUESTION_COUNTS[round.roundType] || 5;
    const questions = getTestQuestions(round.roundType, count);
    console.log(`[Test Mode] Loaded ${questions.length} ${round.roundType} questions`);
    return {
      roundType: round.roundType,
      category: round.category,
      questions,
    };
  });
  return { rounds: results };
}

/**
 * Get the human-readable category name from a category ID.
 */
function getCategoryName(categoryId) {
  const cat = CATEGORIES.find(c => c.id === categoryId);
  return cat ? cat.name : categoryId;
}

/**
 * Validate and sanitize the question response structure.
 * Returns a cleaned array of questions or throws on fatal issues.
 */
function validateQuestions(questions, roundType) {
  if (!Array.isArray(questions) || questions.length === 0) {
    console.error(`Expected non-empty array of questions for ${roundType}, got:`, Array.isArray(questions) ? 'empty array' : typeof questions);
    throw new Error(`No questions returned for ${roundType}`);
  }

  return questions.map((q, i) => {
    if (!q || typeof q !== 'object') {
      throw new Error(`Invalid question ${i} for ${roundType}: expected object`);
    }
    switch (roundType) {
      case 'standard':
      case 'steal':
        validateField(q, 'question', 'string', roundType, i);
        validateField(q, 'options', 'array', roundType, i);
        validateField(q, 'correctIndex', 'number', roundType, i);
        if (q.options.length !== 4) {
          console.warn(`Question ${i} in ${roundType}: expected 4 options, got ${q.options.length}`);
          // Pad or trim to 4
          while (q.options.length < 4) q.options.push('(no option)');
          if (q.options.length > 4) q.options = q.options.slice(0, 4);
        }
        if (q.correctIndex < 0 || q.correctIndex > 3) {
          console.warn(`Question ${i} in ${roundType}: correctIndex ${q.correctIndex} out of range, setting to 0`);
          q.correctIndex = 0;
        }
        break;

      case 'freeText':
        validateField(q, 'question', 'string', roundType, i);
        validateField(q, 'answer', 'string', roundType, i);
        if (!Array.isArray(q.acceptableAnswers)) q.acceptableAnswers = [];
        if (!q.hint) q.hint = '';
        break;

      case 'blitz':
        validateField(q, 'question', 'string', roundType, i);
        validateField(q, 'options', 'array', roundType, i);
        validateField(q, 'correctIndex', 'number', roundType, i);
        if (q.options.length !== 4) {
          while (q.options.length < 4) q.options.push('(no option)');
          if (q.options.length > 4) q.options = q.options.slice(0, 4);
        }
        if (q.correctIndex < 0 || q.correctIndex > 3) q.correctIndex = 0;
        break;

      case 'closeCall':
        validateField(q, 'question', 'string', roundType, i);
        validateField(q, 'rankedAnswers', 'array', roundType, i);
        if (q.rankedAnswers.length !== 5) {
          console.warn(`Question ${i} in ${roundType}: expected 5 ranked answers, got ${q.rankedAnswers.length}`);
          while (q.rankedAnswers.length < 5) q.rankedAnswers.push('(no answer)');
          if (q.rankedAnswers.length > 5) q.rankedAnswers = q.rankedAnswers.slice(0, 5);
        }
        break;

      case 'grabBag':
        if (Array.isArray(q.correctOptions) && Array.isArray(q.decoyOptions) && !Array.isArray(q.allOptions)) {
          q = geminiClient.assembleGrabBagQuestion(q);
        }
        validateField(q, 'question', 'string', roundType, i);
        validateField(q, 'allOptions', 'array', roundType, i);
        validateField(q, 'correctIndices', 'array', roundType, i);
        if (q.allOptions.length !== 16) {
          console.warn(`Question ${i} in ${roundType}: expected 16 options, got ${q.allOptions.length}`);
          while (q.allOptions.length < 16) q.allOptions.push('(no option)');
          if (q.allOptions.length > 16) q.allOptions = q.allOptions.slice(0, 16);
        }
        // Ensure correctIndices are valid, unique, and non-empty
        q.correctIndices = Array.from(new Set(
          q.correctIndices.filter(idx => Number.isInteger(idx) && idx >= 0 && idx < 16)
        ));
        if (q.correctIndices.length === 0) {
          throw new Error(`Grab Bag question ${i} has no valid correctIndices`);
        }
        break;

      case 'switchagories':
        validateField(q, 'question', 'string', roundType, i);
        validateField(q, 'options', 'array', roundType, i);
        validateField(q, 'correctIndex', 'number', roundType, i);
        validateField(q, 'category', 'string', roundType, i);
        if (q.options.length !== 4) {
          while (q.options.length < 4) q.options.push('(no option)');
          if (q.options.length > 4) q.options = q.options.slice(0, 4);
        }
        if (q.correctIndex < 0 || q.correctIndex > 3) q.correctIndex = 0;
        break;
    }

    return q;
  });
}

/**
 * Validate a single field exists and has the expected type.
 */
function validateField(obj, field, expectedType, roundType, questionIndex) {
  const val = obj[field];
  if (val == null) {
    throw new Error(`Missing field "${field}" in question ${questionIndex} for ${roundType}`);
  }
  if (expectedType === 'array' && !Array.isArray(val)) {
    throw new Error(`Field "${field}" should be an array in question ${questionIndex} for ${roundType}`);
  }
  if (expectedType !== 'array' && typeof val !== expectedType) {
    throw new Error(`Field "${field}" should be ${expectedType} in question ${questionIndex} for ${roundType}, got ${typeof val}`);
  }
}

module.exports = { generateAllQuestions, getCategoryName, validateQuestions };
