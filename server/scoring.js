/* ============================================================
   Double J's Arcade Wedge Wars — Scoring & Stats
   ============================================================ */

const path = require('path');
const { CATEGORIES } = require(path.join(__dirname, '..', 'public', 'shared', 'socket-helpers.js'));

const POINTS = {
  standard: { correct: 100, speedBonus1st: 50, speedBonus2nd: 25 },
  freeText: { correct: 150 },
  blitz: { perCorrect: 50 },
  closeCall: { rank1: 200, rank2: 150, rank3: 100, rank4: 50, rank5: 25 },
  grabBag: { perCorrect: 50 },
  switchagories: { ownCategory: 200, otherCategory: 100 },
  steal: { successful: 150 },
};

const BASE_WEDGE_THRESHOLD = 500; // for 7 rounds
const MAX_WEDGES = 6;
let activeTotalRounds = 7;

/**
 * Get the wedge threshold scaled to the given (or active default) number of rounds.
 * Ensures a full pie (6 wedges) is achievable in any round count.
 * @param {number} [totalRounds]
 */
function getWedgeThreshold(totalRounds) {
  const rounds = (typeof totalRounds === 'number' && totalRounds > 0) ? totalRounds : activeTotalRounds;
  return Math.round(BASE_WEDGE_THRESHOLD * (rounds / 7));
}

function setTotalRounds(rounds) {
  activeTotalRounds = rounds || 7;
}

/**
 * Calculate points earned for an action.
 * @param {string} roundType
 * @param {boolean} isCorrect
 * @param {number} speed - answer order (0 = first, 1 = second, etc.)
 * @param {object} extras - { rankPicked, isOwnCategory, stealSuccess }
 * @returns {number} points earned
 */
function calculatePoints(roundType, isCorrect, speed, extras = {}) {
  if (!isCorrect && roundType !== 'closeCall') return 0;

  switch (roundType) {
    case 'standard': {
      let pts = POINTS.standard.correct;
      if (speed === 0) pts += POINTS.standard.speedBonus1st;
      else if (speed === 1) pts += POINTS.standard.speedBonus2nd;
      return pts;
    }

    case 'freeText':
      return POINTS.freeText.correct;

    case 'blitz':
      return POINTS.blitz.perCorrect;

    case 'closeCall': {
      const rank = extras.rankPicked;
      if (rank === 0) return POINTS.closeCall.rank1;
      if (rank === 1) return POINTS.closeCall.rank2;
      if (rank === 2) return POINTS.closeCall.rank3;
      if (rank === 3) return POINTS.closeCall.rank4;
      if (rank === 4) return POINTS.closeCall.rank5;
      return 0;
    }

    case 'grabBag':
      return POINTS.grabBag.perCorrect;

    case 'switchagories':
      return extras.isOwnCategory ? POINTS.switchagories.ownCategory : POINTS.switchagories.otherCategory;

    case 'steal':
      return extras.stealSuccess ? POINTS.steal.successful : POINTS.standard.correct;

    default:
      return 0;
  }
}

/**
 * Calculate how many wedges a player has earned from their total score.
 * @param {number} totalScore
 * @param {number} [totalRounds]
 */
function getWedgeCount(totalScore, totalRounds) {
  return Math.min(Math.floor(totalScore / getWedgeThreshold(totalRounds)), MAX_WEDGES);
}

/**
 * Get wedge colors assigned round-robin from category colors.
 */
function getWedgeColors(wedgeCount) {
  const colors = [];
  for (let i = 0; i < wedgeCount; i++) {
    colors.push({
      color: CATEGORIES[i % CATEGORIES.length].color,
      categoryId: CATEGORIES[i % CATEGORIES.length].id,
      categoryName: CATEGORIES[i % CATEGORIES.length].name,
    });
  }
  return colors;
}

/**
 * Create a fresh player stats object.
 */
function createPlayerStats() {
  return {
    totalCorrect: 0,
    totalWrong: 0,
    streak: 0,
    bestStreak: 0,
    fastestAnswer: Infinity,
    categoryAccuracy: {},
    totalPoints: 0,
    roundPoints: [],
  };
}

/**
 * Update player stats with a new action.
 * @param {object} playerStats
 * @param {object} action - { correct, points, answerTimeMs, category }
 */
function updateStats(playerStats, action) {
  if (action.correct) {
    playerStats.totalCorrect++;
    playerStats.streak++;
    if (playerStats.streak > playerStats.bestStreak) {
      playerStats.bestStreak = playerStats.streak;
    }
  } else {
    playerStats.totalWrong++;
    playerStats.streak = 0;
  }

  if (action.answerTimeMs != null && action.answerTimeMs < playerStats.fastestAnswer) {
    playerStats.fastestAnswer = action.answerTimeMs;
  }

  playerStats.totalPoints += (action.points || 0);

  if (action.category) {
    if (!playerStats.categoryAccuracy[action.category]) {
      playerStats.categoryAccuracy[action.category] = { correct: 0, total: 0 };
    }
    playerStats.categoryAccuracy[action.category].total++;
    if (action.correct) {
      playerStats.categoryAccuracy[action.category].correct++;
    }
  }
}

/**
 * Generate fun post-game awards from all player stats.
 * @param {Map<string, { name: string, stats: object }>} allPlayerStats
 * @returns {Array<{ award: string, playerId: string, playerName: string, value: string }>}
 */
function generateAwards(allPlayerStats) {
  const awards = [];
  const entries = Array.from(allPlayerStats.entries());

  if (entries.length === 0) return awards;

  // Trivia Master — most correct answers
  let triviaMaster = null;
  let maxCorrect = -1;
  for (const [id, data] of entries) {
    if (data.stats.totalCorrect > maxCorrect) {
      maxCorrect = data.stats.totalCorrect;
      triviaMaster = { id, name: data.name };
    }
  }
  if (triviaMaster && maxCorrect > 0) {
    awards.push({
      award: 'Trivia Master',
      description: 'Most correct answers',
      playerId: triviaMaster.id,
      playerName: triviaMaster.name,
      value: `${maxCorrect} correct`,
    });
  }

  // Speed Demon — fastest single answer
  let speedDemon = null;
  let fastestTime = Infinity;
  for (const [id, data] of entries) {
    if (data.stats.fastestAnswer < fastestTime) {
      fastestTime = data.stats.fastestAnswer;
      speedDemon = { id, name: data.name };
    }
  }
  if (speedDemon && fastestTime < Infinity) {
    awards.push({
      award: 'Speed Demon',
      description: 'Fastest single answer',
      playerId: speedDemon.id,
      playerName: speedDemon.name,
      value: `${(fastestTime / 1000).toFixed(2)}s`,
    });
  }

  // Category King/Queen — best accuracy in any single category
  let categoryChamp = null;
  let bestCatAccuracy = -1;
  let bestCatTotal = 0;
  let bestCatName = '';
  for (const [id, data] of entries) {
    for (const [cat, acc] of Object.entries(data.stats.categoryAccuracy)) {
      if (acc.total >= 1) {
        const ratio = acc.correct / acc.total;
        if (ratio > bestCatAccuracy || (ratio === bestCatAccuracy && acc.total > bestCatTotal)) {
          bestCatAccuracy = ratio;
          bestCatTotal = acc.total;
          bestCatName = cat;
          categoryChamp = { id, name: data.name };
        }
      }
    }
  }
  if (categoryChamp && bestCatAccuracy > 0) {
    awards.push({
      award: 'Category Royalty',
      description: `Best in ${bestCatName}`,
      playerId: categoryChamp.id,
      playerName: categoryChamp.name,
      value: `${Math.round(bestCatAccuracy * 100)}% accuracy`,
    });
  }

  // Comeback Kid — biggest point gain in last round
  let comebackKid = null;
  let biggestGain = -1;
  for (const [id, data] of entries) {
    const rp = data.stats.roundPoints;
    if (rp.length > 0) {
      const lastRoundPts = rp[rp.length - 1];
      if (lastRoundPts > biggestGain) {
        biggestGain = lastRoundPts;
        comebackKid = { id, name: data.name };
      }
    }
  }
  if (comebackKid && biggestGain > 0) {
    awards.push({
      award: 'Comeback Kid',
      description: 'Biggest point gain in final round',
      playerId: comebackKid.id,
      playerName: comebackKid.name,
      value: `+${biggestGain} pts`,
    });
  }

  // Consistent — smallest variance in round scores (min 2 rounds)
  let consistent = null;
  let smallestVariance = Infinity;
  for (const [id, data] of entries) {
    const rp = data.stats.roundPoints;
    if (rp.length >= 2) {
      const mean = rp.reduce((a, b) => a + b, 0) / rp.length;
      const variance = rp.reduce((sum, val) => sum + Math.pow(val - mean, 2), 0) / rp.length;
      if (variance < smallestVariance) {
        smallestVariance = variance;
        consistent = { id, name: data.name };
      }
    }
  }
  if (consistent && smallestVariance < Infinity) {
    awards.push({
      award: 'Consistent',
      description: 'Smallest score variance across rounds',
      playerId: consistent.id,
      playerName: consistent.name,
      value: `σ²=${Math.round(smallestVariance)}`,
    });
  }

  // Brainiac — longest answer streak
  let brainiac = null;
  let longestStreak = 0;
  for (const [id, data] of entries) {
    if (data.stats.bestStreak > longestStreak) {
      longestStreak = data.stats.bestStreak;
      brainiac = { id, name: data.name };
    }
  }
  if (brainiac && longestStreak > 1) {
    awards.push({
      award: 'Brainiac',
      description: 'Longest correct answer streak',
      playerId: brainiac.id,
      playerName: brainiac.name,
      value: `${longestStreak} in a row`,
    });
  }

  return awards;
}

module.exports = {
  POINTS,
  BASE_WEDGE_THRESHOLD,
  MAX_WEDGES,
  getWedgeThreshold,
  setTotalRounds,
  calculatePoints,
  getWedgeCount,
  getWedgeColors,
  createPlayerStats,
  updateStats,
  generateAwards,
};
