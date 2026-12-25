/* ============================================================
   Double J's Arcade: Wedge Wars — Question Generator
   ============================================================ */

const path = require('path');
const fs = require('fs');
const geminiClient = require('./geminiClient');
const { CATEGORIES, ROUND_TYPES } = require(path.join(__dirname, '..', 'public', 'shared', 'socket-helpers.js'));

const TRIVIA_BANK_PATH = path.join(__dirname, '..', 'data', 'triviaBank.json');
let cachedTriviaBank = null;
let triviaBankLoadPromise = null;

function preloadTriviaBank() {
  if (cachedTriviaBank) return Promise.resolve(cachedTriviaBank);
  if (!triviaBankLoadPromise) {
    triviaBankLoadPromise = fs.promises
      .readFile(TRIVIA_BANK_PATH, 'utf8')
      .then((raw) => {
        cachedTriviaBank = JSON.parse(raw);
        return cachedTriviaBank;
      })
      .catch((err) => {
        triviaBankLoadPromise = null;
        throw err;
      });
  }
  return triviaBankLoadPromise;
}

preloadTriviaBank().catch((err) => {
  console.warn('[QuestionGen] Background trivia bank preload failed:', err && err.message ? err.message : err);
});

function loadTriviaBank() {
  if (!cachedTriviaBank) {
    cachedTriviaBank = JSON.parse(fs.readFileSync(TRIVIA_BANK_PATH, 'utf8'));
  }
  return cachedTriviaBank;
}

function isOfflineOnlyEnv(env = process.env) {
  const raw = env && typeof env.WEDGE_WARS_OFFLINE_ONLY === 'string'
    ? env.WEDGE_WARS_OFFLINE_ONLY.trim().toLowerCase()
    : '';
  return raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on';
}

function getBankTier(difficulty) {
  const key = typeof difficulty === 'string' ? difficulty.trim().toLowerCase() : 'standard';
  return (key === 'kids' || key === 'family') ? 'family' : 'standard';
}

function shuffleCopy(arr) {
  const copy = arr.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

const HISTORY_PATH = path.join(__dirname, '..', 'data', '.recent-questions.json');
const MAX_USED_QUESTIONS = 600;
const MAX_USED_ANSWERS = 600;
const MAX_USED_HINTS = 180;

function normalizeQuestionKey(q) {
  return String((q && q.question) || '').toLowerCase().replace(/[^a-z0-9]/g, '').trim();
}

function extractAnswerKey(q, roundType) {
  if (!q || typeof q !== 'object') return '';
  let raw = '';
  if (roundType === 'grabBag') {
    raw = String(q.question || '')
      .toLowerCase()
      .replace(/^which of these (are|is|were|belong to|come from)\s+/i, '')
      .replace(/[^a-z0-9]/g, '');
  } else if (roundType === 'closeCall' && Array.isArray(q.rankedAnswers) && q.rankedAnswers[0]) {
    raw = String(q.rankedAnswers[0]).toLowerCase().replace(/[^a-z0-9]/g, '');
  } else if (typeof q.answer === 'string' && q.answer.trim()) {
    raw = q.answer.toLowerCase().replace(/^(the|a|an)\s+/i, '').replace(/[^a-z0-9]/g, '');
  } else if (Array.isArray(q.options) && Number.isInteger(q.correctIndex) && q.options[q.correctIndex] != null) {
    raw = String(q.options[q.correctIndex]).toLowerCase().replace(/^(the|a|an)\s+/i, '').replace(/[^a-z0-9]/g, '');
  }
  if (!raw || raw.length < 3 || /^\d+$/.test(raw)) return '';
  return `${roundType || 'any'}:${raw}`;
}

function extractQuestionHint(q, roundType) {
  if (!q || typeof q !== 'object') return '';
  if (roundType === 'grabBag') {
    const subj = String(q.question || '')
      .replace(/^which of these (are|is|were|belong to)\s+/i, '')
      .replace(/[?.!]+$/, '')
      .trim()
      .slice(0, 42);
    return subj ? `GrabBag: ${subj}` : '';
  }
  if (roundType === 'closeCall') {
    const top = Array.isArray(q.rankedAnswers) && q.rankedAnswers[0] ? String(q.rankedAnswers[0]).trim() : '';
    const promptShort = String(q.question || '').replace(/[?.!]+$/, '').trim().slice(0, 32);
    if (promptShort && top) return `${promptShort} (${top})`.slice(0, 48);
    return top.slice(0, 40);
  }
  const ans = q.answer
    || (Array.isArray(q.options) && Number.isInteger(q.correctIndex) && q.options[q.correctIndex])
    || '';
  return String(ans).trim().slice(0, 40);
}

function addBoundedToSet(set, value, maxSize) {
  if (!set || !value) return;
  if (set.has(value)) set.delete(value);
  set.add(value);
  while (set.size > maxSize) {
    const oldest = set.values().next().value;
    set.delete(oldest);
  }
}

function recordQuestionsIntoHistory(questions, roundType, usedQuestions, usedAnswerKeys, usedQuestionHints) {
  if (!Array.isArray(questions)) return;
  for (const q of questions) {
    const qKey = normalizeQuestionKey(q);
    addBoundedToSet(usedQuestions, qKey, MAX_USED_QUESTIONS);
    const aKey = extractAnswerKey(q, roundType);
    addBoundedToSet(usedAnswerKeys, aKey, MAX_USED_ANSWERS);
    const hint = extractQuestionHint(q, roundType);
    if (hint && Array.isArray(usedQuestionHints)) {
      const lower = hint.toLowerCase();
      if (!usedQuestionHints.some((h) => String(h).toLowerCase() === lower)) {
        usedQuestionHints.push(hint);
        while (usedQuestionHints.length > MAX_USED_HINTS) {
          usedQuestionHints.shift();
        }
      }
    }
  }
}

function loadPersistedHistory() {
  try {
    if (!fs.existsSync(HISTORY_PATH)) {
      return { usedQuestions: [], usedAnswerKeys: [], usedQuestionHints: [] };
    }
    const parsed = JSON.parse(fs.readFileSync(HISTORY_PATH, 'utf8'));
    return {
      usedQuestions: Array.isArray(parsed.usedQuestions) ? parsed.usedQuestions.slice(-MAX_USED_QUESTIONS) : [],
      usedAnswerKeys: Array.isArray(parsed.usedAnswerKeys) ? parsed.usedAnswerKeys.slice(-MAX_USED_ANSWERS) : [],
      usedQuestionHints: Array.isArray(parsed.usedQuestionHints) ? parsed.usedQuestionHints.slice(-MAX_USED_HINTS) : [],
    };
  } catch (err) {
    console.warn('[QuestionGen] Failed to load persisted history:', err && err.message ? err.message : err);
    return { usedQuestions: [], usedAnswerKeys: [], usedQuestionHints: [] };
  }
}

let saveHistoryTimer = null;
function savePersistedHistory(usedQuestions, usedAnswerKeys, usedQuestionHints) {
  if (saveHistoryTimer) clearTimeout(saveHistoryTimer);
  saveHistoryTimer = setTimeout(() => {
    saveHistoryTimer = null;
    const payload = JSON.stringify({
      usedQuestions: Array.from(usedQuestions || []).slice(-MAX_USED_QUESTIONS),
      usedAnswerKeys: Array.from(usedAnswerKeys || []).slice(-MAX_USED_ANSWERS),
      usedQuestionHints: (Array.isArray(usedQuestionHints) ? usedQuestionHints : []).slice(-MAX_USED_HINTS),
      updatedAt: new Date().toISOString(),
    });
    fs.promises.writeFile(HISTORY_PATH, payload, 'utf8').catch((err) => {
      console.warn('[QuestionGen] Failed to save persisted history:', err && err.message ? err.message : err);
    });
  }, 250);
  if (typeof saveHistoryTimer.unref === 'function') saveHistoryTimer.unref();
}

function pickFromPool(pool, count, usedQuestions, preferredCategoryName = null) {
  const used = usedQuestions instanceof Set ? usedQuestions : new Set();
  const preferredLower = typeof preferredCategoryName === 'string' && preferredCategoryName
    ? preferredCategoryName.toLowerCase()
    : null;

  // Single-pass priority partition: 1) unused + matching cat, 2) unused any, 3) used matching, 4) used any
  const tier1 = [];
  const tier2 = [];
  const tier3 = [];
  const tier4 = [];
  for (const q of pool) {
    const isUsed = used.has(normalizeQuestionKey(q));
    const isCatMatch = Boolean(preferredLower && q.category && q.category.toLowerCase() === preferredLower);
    if (!isUsed && isCatMatch) tier1.push(q);
    else if (!isUsed) tier2.push(q);
    else if (isCatMatch) tier3.push(q);
    else tier4.push(q);
  }

  const ordered = [
    ...shuffleCopy(tier1),
    ...shuffleCopy(tier2),
    ...shuffleCopy(tier3),
    ...shuffleCopy(tier4),
  ];
  const picked = [];
  for (let i = 0; i < count && ordered.length > 0; i++) {
    const item = ordered[i % ordered.length];
    picked.push(structuredClone(item));
  }
  return picked;
}

/**
 * Pick verified offline questions from data/triviaBank.json for a given round type.
 */
function pickOfflineRoundQuestions(roundType, categoryId, difficulty, count, usedQuestions = new Set()) {
  const bank = loadTriviaBank();
  const tier = getBankTier(difficulty);
  const categoryName = getCategoryName(categoryId);
  const needed = count || ROUND_QUESTION_COUNTS[roundType] || 5;

  if (roundType === 'switchagories') {
    const pool = (bank.switchagories && bank.switchagories[tier]) || [];
    const perCat = [];
    for (const cat of CATEGORIES) {
      const catPool = pool.filter((q) => q.category && q.category.toLowerCase() === cat.name.toLowerCase());
      const one = pickFromPool(catPool.length > 0 ? catPool : pool, 1, usedQuestions, cat.name);
      if (one[0]) perCat.push(one[0]);
    }
    return validateQuestions(perCat.slice(0, needed), 'switchagories');
  }

  let poolKey = roundType;
  if (roundType === 'standard' || roundType === 'steal') poolKey = 'mc';
  const primaryPool = (bank[poolKey] && bank[poolKey][tier]) || [];
  const secondaryPool = (bank[poolKey] && bank[poolKey][tier === 'family' ? 'standard' : 'family']) || [];
  const combinedPool = primaryPool.length >= needed ? primaryPool : [...primaryPool, ...secondaryPool];

  let picked = pickFromPool(combinedPool, needed, usedQuestions, categoryName);
  if (roundType === 'grabBag') {
    picked = picked.map((q) => geminiClient.assembleGrabBagQuestion(q));
  }
  return validateQuestions(picked, roundType);
}

/**
 * Pick an offline Final Wager question (has both Free-Text canonical answer & MC options).
 */
function pickOfflineFinalWagerQuestion(difficulty, usedQuestions = new Set()) {
  const bank = loadTriviaBank();
  const tier = getBankTier(difficulty);
  const pool = (bank.finalWager && bank.finalWager[tier]) || [];
  const picked = pickFromPool(pool, 1, usedQuestions);
  return picked[0] || {
    question: 'What is the largest ocean on Earth?',
    answer: 'Pacific Ocean',
    acceptableAnswers: ['Pacific', 'the Pacific'],
    options: ['Atlantic Ocean', 'Indian Ocean', 'Pacific Ocean', 'Arctic Ocean'],
    correctIndex: 2,
    category: 'Geography',
  };
}

/**
 * Generate a single round's questions with optional offline fallback and live post-generation dedup.
 */
async function generateSingleRound(roundDef, difficulty, options = {}) {
  const count = ROUND_QUESTION_COUNTS[roundDef.roundType] || 5;
  const categoryName = roundDef.roundType === 'switchagories'
    ? 'all categories'
    : getCategoryName(roundDef.category);
  const usedQ = options.usedQuestions instanceof Set ? options.usedQuestions : null;
  const usedA = options.usedAnswerKeys instanceof Set ? options.usedAnswerKeys : null;
  const usedHints = Array.isArray(options.usedQuestionHints) ? options.usedQuestionHints : null;

  const isDuplicate = (q, batchQKeys, batchAKeys) => {
    const qKey = normalizeQuestionKey(q);
    if (qKey && ((usedQ && usedQ.has(qKey)) || batchQKeys.has(qKey))) return true;
    const aKey = extractAnswerKey(q, roundDef.roundType);
    if (aKey && ((usedA && usedA.has(aKey)) || batchAKeys.has(aKey))) return true;
    return false;
  };

  if (options.offlineOnly || isOfflineOnlyEnv()) {
    await preloadTriviaBank();
    const offlineQs = pickOfflineRoundQuestions(
      roundDef.roundType,
      roundDef.category,
      difficulty,
      count,
      options.usedQuestions
    );
    recordQuestionsIntoHistory(offlineQs, roundDef.roundType, usedQ, usedA, usedHints);
    return {
      roundType: roundDef.roundType,
      category: roundDef.category,
      questions: offlineQs,
      fallbackUsed: true,
      fallbackReason: 'offline_only',
    };
  }

  try {
    const raw = await geminiClient.generateQuestions(categoryName, roundDef.roundType, difficulty, count, {
      customTopic: options.customTopic || '',
      usedQuestionHints: usedHints || [],
      signal: options.signal || null,
    });
    const validated = validateQuestions(raw, roundDef.roundType);

    // Post-generation deduplication against cross-game history + intra-batch repeats
    const batchQKeys = new Set();
    const batchAKeys = new Set();
    const fresh = [];
    const rejectedHints = [];

    for (const q of validated) {
      if (isDuplicate(q, batchQKeys, batchAKeys)) {
        const rh = extractQuestionHint(q, roundDef.roundType);
        if (rh) rejectedHints.push(rh);
      } else {
        const qKey = normalizeQuestionKey(q);
        const aKey = extractAnswerKey(q, roundDef.roundType);
        if (qKey) batchQKeys.add(qKey);
        if (aKey) batchAKeys.add(aKey);
        fresh.push(q);
      }
    }

    // If duplicates were filtered out (for non-switchagories rounds), do 1 fast targeted top-up call
    const rejectedCount = validated.length - fresh.length;
    const needed = rejectedCount > 0 ? Math.min(rejectedCount, Math.max(0, count - fresh.length)) : 0;
    if (needed > 0 && roundDef.roundType !== 'switchagories' && !(options.signal && options.signal.aborted)) {
      try {
        const extraAvoid = (usedHints || []).concat(
          rejectedHints,
          fresh.map((q) => extractQuestionHint(q, roundDef.roundType)).filter(Boolean)
        );
        const topUpRaw = await geminiClient.generateQuestions(categoryName, roundDef.roundType, difficulty, needed, {
          customTopic: options.customTopic || '',
          usedQuestionHints: extraAvoid,
          signal: options.signal || null,
        });
        const topUpValidated = validateQuestions(topUpRaw, roundDef.roundType);
        for (const q of topUpValidated) {
          if (fresh.length >= count) break;
          if (!isDuplicate(q, batchQKeys, batchAKeys)) {
            const qKey = normalizeQuestionKey(q);
            const aKey = extractAnswerKey(q, roundDef.roundType);
            if (qKey) batchQKeys.add(qKey);
            if (aKey) batchAKeys.add(aKey);
            fresh.push(q);
          }
        }
      } catch (topUpErr) {
        console.warn(`[QuestionGen] Dedup top-up skipped for ${roundDef.roundType}: ${topUpErr.message}`);
      }
    }

    // Backfill any still-missing slots (e.g. if top-up still collided) so round always has full question count
    if (fresh.length < count) {
      for (const q of validated) {
        if (fresh.length >= count) break;
        if (!fresh.includes(q)) fresh.push(q);
      }
    }

    // Immediately record accepted questions so subsequent parallel/future rounds won't repeat them
    recordQuestionsIntoHistory(fresh, roundDef.roundType, usedQ, usedA, usedHints);

    return {
      roundType: roundDef.roundType,
      category: roundDef.category,
      questions: fresh,
      fallbackUsed: false,
    };
  } catch (err) {
    if (!options.allowOfflineFallback || (options.signal && options.signal.aborted)) {
      throw err;
    }
    console.warn(`[QuestionGen] Falling back to offline trivia bank for ${roundDef.roundType}: ${err.message}`);
    await preloadTriviaBank();
    const offlineQs = pickOfflineRoundQuestions(
      roundDef.roundType,
      roundDef.category,
      difficulty,
      count,
      options.usedQuestions
    );
    recordQuestionsIntoHistory(offlineQs, roundDef.roundType, usedQ, usedA, usedHints);
    return {
      roundType: roundDef.roundType,
      category: roundDef.category,
      questions: offlineQs,
      fallbackUsed: true,
      fallbackReason: err.message,
    };
  }
}

/**
 * Stream rounds lazily: Round 0 starts immediately so gameplay begins in ~2-3s,
 * while Rounds 1..N-1 generate in the background (concurrency capped at 3) and
 * can be cancelled cleanly on returnToLobby().
 */
function createRoundStream(roundDefs, difficulty, options = {}) {
  const controller = new AbortController();
  const streamOpts = { ...options, signal: controller.signal };
  const promises = new Array(roundDefs.length).fill(null);
  const resolved = new Array(roundDefs.length).fill(null);
  let cancelled = false;

  const fetchIndex = (idx) => {
    if (promises[idx]) return promises[idx];
    const p = generateSingleRound(roundDefs[idx], difficulty, streamOpts).then((roundResult) => {
      if (!cancelled) {
        resolved[idx] = roundResult;
        if (typeof options.onRoundReady === 'function') {
          options.onRoundReady(idx, roundResult);
        }
      }
      return roundResult;
    });
    promises[idx] = p;
    return p;
  };

  // Start Round 0 right away; once Round 0 settles, stream remaining rounds in batches of 3
  const firstPromise = fetchIndex(0);
  firstPromise.then(() => {
    if (cancelled || roundDefs.length <= 1) return;
    (async () => {
      const BATCH_SIZE = 3;
      for (let i = 1; i < roundDefs.length; i += BATCH_SIZE) {
        if (cancelled) return;
        const batchIndices = [];
        for (let j = i; j < Math.min(i + BATCH_SIZE, roundDefs.length); j++) {
          batchIndices.push(j);
        }
        await Promise.allSettled(batchIndices.map((idx) => fetchIndex(idx)));
      }
    })();
  }).catch(() => {});

  return {
    getRound(idx) {
      if (resolved[idx]) return Promise.resolve(resolved[idx]);
      return fetchIndex(idx);
    },
    getSync(idx) {
      return resolved[idx];
    },
    cancel() {
      cancelled = true;
      controller.abort();
    },
  };
}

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
        if (!Number.isInteger(q.correctIndex) || q.correctIndex < 0 || q.correctIndex > 3) {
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
        if (!Number.isInteger(q.correctIndex) || q.correctIndex < 0 || q.correctIndex > 3) q.correctIndex = 0;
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
        if (!Number.isInteger(q.correctIndex) || q.correctIndex < 0 || q.correctIndex > 3) q.correctIndex = 0;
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

module.exports = {
  generateAllQuestions,
  generateTestQuestions,
  generateSingleRound,
  createRoundStream,
  pickOfflineRoundQuestions,
  pickOfflineFinalWagerQuestion,
  loadTriviaBank,
  preloadTriviaBank,
  getCategoryName,
  validateQuestions,
  ROUND_QUESTION_COUNTS,
  extractAnswerKey,
  extractQuestionHint,
  recordQuestionsIntoHistory,
  loadPersistedHistory,
  savePersistedHistory,
  isOfflineOnlyEnv,
};
