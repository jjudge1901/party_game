/* ============================================================
   GameArcade — 3-Stage Hybrid Free-Text Answer Judge
   UMD module shared by Node server and browser reducers:
     Stage 1: Canonical/article/quiz-prefix/number normalization (0 tokens, < 1 ms)
     Stage 2: Phonetic skeleton + tier-scaled Levenshtein (0 tokens, < 2 ms)
     Stage 3: Optional async LLM tie-breaker hook (Node only)
   ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.HybridJudge = factory();
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const NUMBER_WORDS = Object.freeze({
    zero: '0',
    one: '1',
    two: '2',
    three: '3',
    four: '4',
    five: '5',
    six: '6',
    seven: '7',
    eight: '8',
    nine: '9',
    ten: '10',
    eleven: '11',
    twelve: '12',
    thirteen: '13',
    fourteen: '14',
    fifteen: '15',
    sixteen: '16',
    seventeen: '17',
    eighteen: '18',
    nineteen: '19',
    twenty: '20',
  });

  function stripDiacritics(str) {
    return String(str || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }

  function normalizeText(str) {
    let text = stripDiacritics(str).toLowerCase().trim();
    // Strip classic quiz-show phrasing ("what is ...", "what's ...", "who was ...")
    text = text.replace(/^(?:what|who|where|when)(?:'s|\s+(?:is|are|was|were))\s+/i, '');
    // Strip leading articles
    text = text.replace(/^(the|a|an)\s+/i, '');
    // Preserve leading minus sign before digits ("-40" must never collapse into "40")
    text = text.replace(/(^|[\s(])[-−]\s*(?=\d)/g, '$1negnum');
    // Replace standalone basic number words with digits
    text = text.replace(/\b([a-z]+)\b/g, (word) => (
      Object.prototype.hasOwnProperty.call(NUMBER_WORDS, word) ? NUMBER_WORDS[word] : word
    ));
    // Collapse punctuation to spaces, then normalize spacing and restore signed numbers
    text = text.replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
    text = text.replace(/\bnegnum(\d+)/g, '-$1');
    return text;
  }

  function compactText(normalized) {
    return String(normalized || '').replace(/\s+/g, '');
  }

  function extractDigits(normalized) {
    const matches = String(normalized || '').match(/-?\d+/g);
    return matches ? matches.join(',') : '';
  }

  function phoneticFromCompact(compact) {
    if (!compact) return '';
    if (/^-?\d+$/.test(compact)) return compact;

    let code = compact
      .replace(/^kn/, 'n')
      .replace(/^wr/, 'r')
      .replace(/^wh/, 'w')
      .replace(/^ps/, 's')
      .replace(/ph/g, 'f')
      .replace(/ck/g, 'k')
      .replace(/qu/g, 'kw')
      .replace(/x/g, 'ks')
      .replace(/c(?=[eiy])/g, 's')
      .replace(/c/g, 'k')
      .replace(/z/g, 's')
      .replace(/dg(?=[eiy])/g, 'j')
      .replace(/gh/g, '')
      .replace(/([a-z0-9])\1+/g, '$1');

    if (code.length > 2) {
      // Preserve a trailing "y" sound (e.g., "frenzy" vs "france", "candy" vs "canada")
      const tail = code[code.length - 1] === 'y' ? 'y' : '';
      const body = tail ? code.slice(1, -1) : code.slice(1);
      code = code[0] + body.replace(/[aeiouy]/g, '') + tail;
    }
    return code;
  }

  function phoneticKey(str) {
    return phoneticFromCompact(compactText(normalizeText(str)));
  }

  function levenshtein(a, b) {
    const m = a.length;
    const n = b.length;
    if (m === 0) return n;
    if (n === 0) return m;
    let prev = new Array(n + 1);
    let curr = new Array(n + 1);
    for (let j = 0; j <= n; j += 1) prev[j] = j;
    for (let i = 1; i <= m; i += 1) {
      curr[0] = i;
      for (let j = 1; j <= n; j += 1) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      }
      const tmp = prev;
      prev = curr;
      curr = tmp;
    }
    return prev[n];
  }

  function maxDistanceForTier(targetLen, tier) {
    if (tier === 'family_k5') {
      if (targetLen >= 11) return 3;
      if (targetLen >= 7) return 2;
      if (targetLen >= 4) return 1;
      return 0;
    }
    if (tier === 'family_5_12') {
      if (targetLen >= 8) return 2;
      if (targetLen >= 5) return 1;
      return 0;
    }
    if (targetLen >= 10) return 2;
    if (targetLen >= 5) return 1;
    return 0;
  }

  function buildCandidates(canonicalAnswer, acceptableAnswers) {
    const list = [];
    const seen = new Set();
    const rawItems = [canonicalAnswer].concat(Array.isArray(acceptableAnswers) ? acceptableAnswers : []);
    for (const raw of rawItems) {
      if (typeof raw !== 'string') continue;
      const norm = normalizeText(raw);
      const compact = compactText(norm);
      if (!compact || seen.has(compact)) continue;
      seen.add(compact);
      list.push({
        raw: raw.trim(),
        norm,
        compact,
      });
    }
    return list;
  }

  function judgeAnswerLocal({ answer, acceptableAnswers = [], playerAnswer, tier = 'adult_standard' }) {
    const rawGuess = typeof playerAnswer === 'string' ? playerAnswer.trim().slice(0, 200) : '';
    const normGuess = normalizeText(rawGuess);
    const compactGuess = compactText(normGuess);

    if (!compactGuess) {
      return {
        correct: false,
        stage: 0,
        confidence: 1,
        method: 'empty',
        matchedCandidate: null,
      };
    }

    const candidates = buildCandidates(answer, acceptableAnswers);
    if (candidates.length === 0) {
      return {
        correct: false,
        stage: 0,
        confidence: 0,
        method: 'no_candidates',
        matchedCandidate: null,
      };
    }

    // Stage 1: Canonical normalization & simple plural match (0 tokens)
    for (const cand of candidates) {
      const isPureDigits = /^-?\d+$/.test(cand.compact);
      if (
        compactGuess === cand.compact ||
        (!isPureDigits && (
          `${cand.compact}s` === compactGuess ||
          `${compactGuess}s` === cand.compact ||
          `${cand.compact}es` === compactGuess ||
          `${compactGuess}es` === cand.compact
        ))
      ) {
        return {
          correct: true,
          stage: 1,
          confidence: 1,
          method: 'exact_normalized',
          matchedCandidate: cand.raw,
        };
      }
    }

    // Stage 2: Phonetic skeleton & tier-scaled Levenshtein (0 tokens)
    const guessIsPureDigits = /^-?\d+$/.test(compactGuess);
    const guessDigits = extractDigits(normGuess);
    const guessPhonetic = phoneticFromCompact(compactGuess);
    for (const cand of candidates) {
      // Never fuzzy-match pure numeric answers (years/quantities/signed temps) or mismatched digit tokens ("Apollo 11" vs "Apollo 13")
      if (guessIsPureDigits || /^-?\d+$/.test(cand.compact)) continue;
      if (extractDigits(cand.norm) !== guessDigits) continue;

      const dist = levenshtein(cand.compact, compactGuess);
      const allowed = maxDistanceForTier(cand.compact.length, tier);
      if (allowed > 0 && dist <= allowed) {
        return {
          correct: true,
          stage: 2,
          confidence: 0.9,
          method: 'levenshtein',
          matchedCandidate: cand.raw,
        };
      }
      const candPhonetic = phoneticFromCompact(cand.compact);
      if (
        cand.compact.length >= 6 &&
        compactGuess.length >= 5 &&
        guessPhonetic.length >= 4 &&
        candPhonetic.length >= 4 &&
        guessPhonetic === candPhonetic &&
        Math.abs(cand.compact.length - compactGuess.length) <= 3 &&
        dist <= Math.max(3, allowed + 2)
      ) {
        return {
          correct: true,
          stage: 2,
          confidence: 0.85,
          method: 'phonetic',
          matchedCandidate: cand.raw,
        };
      }
    }

    return {
      correct: false,
      stage: 2,
      confidence: 0.8,
      method: 'no_local_match',
      matchedCandidate: null,
    };
  }

  return {
    normalizeText,
    phoneticKey,
    levenshtein,
    judgeAnswerLocal,
  };
}));
