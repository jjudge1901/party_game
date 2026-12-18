'use strict';

/* ============================================================
   GameArcade — Mario-Kart Rubber-Band Lifelines & Co-op Engine
   Shared by Wedge Wars (GameManager) and Jeopardy (Slice 3).
   Implements Graduated Hints + Co-op Phone-a-Friend (+50%
   helper bonus, zero point tax on trailing/youth seats).
   ============================================================ */

const {
  KNOWLEDGE_TIERS,
  LIFELINE_CONFIG,
  isYouthTier,
} = require('../../public/shared/arcade-config');
const { EVENTS, GAME_STATES } = require('../../public/shared/socket-helpers');

function resolveTier(tierOrDifficulty) {
  const raw = String(tierOrDifficulty || '').trim().toLowerCase();
  if (Object.prototype.hasOwnProperty.call(KNOWLEDGE_TIERS, raw)) return raw;
  if (raw === 'very_easy' || raw === 'kids' || raw === 'k5') return 'family_k5';
  if (raw === 'family' || raw === 'easy' || raw === '5_12') return 'family_5_12';
  if (raw === 'hard' || raw === 'expert' || raw === 'very_hard') return 'adult_hard';
  return 'adult_standard';
}

function buildFallbackHint(questionData, step) {
  if (!questionData || typeof questionData !== 'object') {
    return { hintText: 'Think carefully about the category clues!', eliminatedOptionIndex: null };
  }

  // Multiple-choice fallback: eliminate a wrong option on each step
  if (Array.isArray(questionData.options) && Number.isInteger(questionData.correctIndex)) {
    const wrongIndices = [];
    for (let i = 0; i < questionData.options.length; i += 1) {
      if (i !== questionData.correctIndex) wrongIndices.push(i);
    }
    const elimIdx = wrongIndices[step - 1] !== undefined ? wrongIndices[step - 1] : null;
    if (elimIdx !== null) {
      const letter = String.fromCharCode(65 + elimIdx);
      return {
        hintText: step === 1
          ? `Eliminated Option ${letter} ("${questionData.options[elimIdx]}").`
          : `Narrowed down! Option ${letter} ("${questionData.options[elimIdx]}") is also wrong.`,
        eliminatedOptionIndex: elimIdx,
      };
    }
  }

  // Free-text / open-answer fallback: letter + word-length clue
  const rawAns = String(
    questionData.answer ||
    (Array.isArray(questionData.acceptableAnswers) ? questionData.acceptableAnswers[0] : '') ||
    ''
  ).trim();
  if (rawAns.length >= 2) {
    if (step === 1) {
      return {
        hintText: `Starts with "${rawAns[0].toUpperCase()}" (${rawAns.length} characters).`,
        eliminatedOptionIndex: null,
      };
    }
    return {
      hintText: `Starts with "${rawAns.slice(0, 2).toUpperCase()}..." (${rawAns.split(/\s+/).length} word${rawAns.includes(' ') ? 's' : ''}).`,
      eliminatedOptionIndex: null,
    };
  }

  return {
    hintText: questionData.category ? `Focus on the ${questionData.category} theme.` : 'Trust your first instinct!',
    eliminatedOptionIndex: null,
  };
}

class LifelineManager {
  constructor() {
    this.wallets = new Map();       // playerId -> { hints, phoneAFriend, tier, isYouth, usedHintsTotal, usedPhoneTotal, helperBonusEarned }
    this.hintStepsUsed = new Map(); // playerId -> 0 | 1 | 2 for current question
    this.activeConsults = new Map(); // callerId -> { callerId, helperId, startedAt, expiresAt }
  }

  initForGame(playersCollection, defaultTierOrDifficulty = 'adult_standard') {
    this.wallets.clear();
    this.resetQuestion();
    const fallbackTier = resolveTier(defaultTierOrDifficulty);
    const list = playersCollection instanceof Map ? Array.from(playersCollection.values()) : (playersCollection || []);

    for (const p of list) {
      const tier = resolveTier(p.tier || fallbackTier);
      const tierCfg = KNOWLEDGE_TIERS[tier] || KNOWLEDGE_TIERS.adult_standard;
      this.wallets.set(p.id, {
        hints: tierCfg.startingHints,
        phoneAFriend: tierCfg.startingPhoneAFriend,
        tier,
        isYouth: isYouthTier(tier),
        usedHintsTotal: 0,
        usedPhoneTotal: 0,
        helperBonusEarned: 0,
      });
    }
  }

  resetQuestion() {
    this.hintStepsUsed.clear();
    this.activeConsults.clear();
  }

  getWallet(playerId) {
    const w = this.wallets.get(playerId);
    return w ? Object.assign({}, w) : null;
  }

  getAllWallets() {
    const out = {};
    for (const [id, wallet] of this.wallets.entries()) {
      out[id] = Object.assign({}, wallet);
    }
    return out;
  }

  useHint({ playerId, questionData }) {
    const wallet = this.wallets.get(playerId);
    if (!wallet) return { ok: false, code: 'NO_WALLET', error: 'Player lifeline wallet not initialized.' };
    if (wallet.hints <= 0) return { ok: false, code: 'NO_HINTS_LEFT', error: 'No Hint tokens left right now.' };

    const prevStep = this.hintStepsUsed.get(playerId) || 0;
    if (prevStep >= 2) {
      return { ok: false, code: 'MAX_HINTS_PER_QUESTION', error: 'Both hints were already used on this question.' };
    }

    const step = prevStep + 1;
    let hintText = step === 1 ? questionData && questionData.hint1 : questionData && questionData.hint2;
    let eliminatedOptionIndex = null;

    if (typeof hintText !== 'string' || !hintText.trim()) {
      const fallback = buildFallbackHint(questionData, step);
      hintText = fallback.hintText;
      eliminatedOptionIndex = fallback.eliminatedOptionIndex;
    }

    wallet.hints -= 1;
    wallet.usedHintsTotal += 1;
    this.hintStepsUsed.set(playerId, step);

    return {
      ok: true,
      step,
      hintText,
      eliminatedOptionIndex,
      pointTax: 0, // Guaranteed zero point tax
      wallet: Object.assign({}, wallet),
    };
  }

  requestPhoneAFriend({ callerId, helperId, players, now = Date.now() }) {
    const wallet = this.wallets.get(callerId);
    if (!wallet) return { ok: false, code: 'NO_WALLET', error: 'Player lifeline wallet not initialized.' };
    if (wallet.phoneAFriend <= 0) {
      return { ok: false, code: 'NO_PHONE_TOKENS', error: 'No Co-op Phone-a-Friend tokens left right now.' };
    }
    if (!helperId || helperId === callerId) {
      return { ok: false, code: 'INVALID_HELPER', error: 'Choose another player in the room as your helper.' };
    }
    if (this.activeConsults.has(callerId)) {
      return { ok: false, code: 'ALREADY_ACTIVE', error: 'Phone-a-Friend is already active for this question.' };
    }

    const helper = players instanceof Map ? players.get(helperId) : (players || []).find((p) => p.id === helperId);
    if (!helper || helper.disconnected) {
      return { ok: false, code: 'HELPER_UNAVAILABLE', error: 'Selected helper is not connected.' };
    }

    wallet.phoneAFriend -= 1;
    wallet.usedPhoneTotal += 1;
    const consult = {
      callerId,
      helperId,
      startedAt: now,
      expiresAt: now + LIFELINE_CONFIG.phoneAFriendSeconds * 1000,
      durationSeconds: LIFELINE_CONFIG.phoneAFriendSeconds,
    };
    this.activeConsults.set(callerId, consult);

    return {
      ok: true,
      consult,
      pointTax: 0, // Guaranteed zero point tax on caller
      wallet: Object.assign({}, wallet),
    };
  }

  resolveHelperBonuses({ results, players }) {
    const bonuses = [];
    if (!Array.isArray(results) || this.activeConsults.size === 0) return bonuses;

    const resultByPlayer = new Map(results.map((r) => [r.playerId, r]));
    const getPlayer = (id) => (players instanceof Map ? players.get(id) : (players || []).find((p) => p.id === id));

    for (const consult of this.activeConsults.values()) {
      const callerResult = resultByPlayer.get(consult.callerId);
      if (!callerResult || !callerResult.correct || !(callerResult.points > 0)) continue;

      const caller = getPlayer(consult.callerId);
      const helper = getPlayer(consult.helperId);
      if (!caller || !helper) continue;

      const bonusPoints = Math.max(25, Math.round(callerResult.points * LIFELINE_CONFIG.helperBonusRatio));
      helper.score = (helper.score || 0) + bonusPoints;

      const helperWallet = this.wallets.get(consult.helperId);
      if (helperWallet) helperWallet.helperBonusEarned += bonusPoints;

      bonuses.push({
        callerId: caller.id,
        callerName: caller.name,
        callerEmoji: caller.emoji,
        helperId: helper.id,
        helperName: helper.name,
        helperEmoji: helper.emoji,
        bonusPoints,
        helperNewScore: helper.score,
      });
    }

    return bonuses;
  }

  replenishAfterRound({ players, roundNumber = 1 }) {
    const list = (players instanceof Map ? Array.from(players.values()) : (players || []))
      .filter((p) => p && !p.disconnected);
    if (list.length === 0) return [];

    const sortedAsc = list.slice().sort((a, b) => (a.score || 0) - (b.score || 0));
    const leaderScore = sortedAsc[sortedAsc.length - 1].score || 0;
    const trailingSlots = Math.max(1, Math.ceil(sortedAsc.length * LIFELINE_CONFIG.trailingPercentileThreshold));
    const trailingSet = new Set(
      sortedAsc
        .slice(0, trailingSlots)
        .filter((p) => (p.score || 0) < leaderScore)
        .map((p) => p.id)
    );
    const lastPlaceId = sortedAsc[0] && (sortedAsc[0].score || 0) < leaderScore ? sortedAsc[0].id : null;
    const isPhoneRefillRound = roundNumber % LIFELINE_CONFIG.replenishEveryNRounds === 0;

    const replenished = [];
    for (const player of list) {
      const wallet = this.wallets.get(player.id);
      if (!wallet) continue;

      const isTrailing = trailingSet.has(player.id);
      let hintsAdded = 0;
      let phoneAFriendAdded = 0;
      let reason = null;

      if (isTrailing) {
        if (wallet.hints < LIFELINE_CONFIG.maxHintTokens) {
          wallet.hints += 1;
          hintsAdded += 1;
        }
        if (
          wallet.phoneAFriend < LIFELINE_CONFIG.maxPhoneAFriendTokens &&
          (isPhoneRefillRound || (player.id === lastPlaceId && wallet.phoneAFriend === 0))
        ) {
          wallet.phoneAFriend += 1;
          phoneAFriendAdded += 1;
        }
        if (hintsAdded > 0 || phoneAFriendAdded > 0) reason = 'trailing_rubber_band';
      } else if (wallet.isYouth && wallet.hints === 0) {
        wallet.hints = Math.min(LIFELINE_CONFIG.maxHintTokens, wallet.hints + 1);
        hintsAdded = 1;
        reason = 'youth_support';
      }

      if (hintsAdded > 0 || phoneAFriendAdded > 0) {
        replenished.push({
          playerId: player.id,
          playerName: player.name,
          playerEmoji: player.emoji,
          hintsAdded,
          phoneAFriendAdded,
          reason,
          hints: wallet.hints,
          phoneAFriend: wallet.phoneAFriend,
        });
      }
    }

    return replenished;
  }

  rebindPlayerId(oldId, newId) {
    if (!oldId || oldId === newId) return;
    if (this.wallets.has(oldId)) {
      const w = this.wallets.get(oldId);
      this.wallets.delete(oldId);
      this.wallets.set(newId, w);
    }
    if (this.hintStepsUsed.has(oldId)) {
      const step = this.hintStepsUsed.get(oldId);
      this.hintStepsUsed.delete(oldId);
      this.hintStepsUsed.set(newId, step);
    }
    if (this.activeConsults.has(oldId)) {
      const consult = this.activeConsults.get(oldId);
      this.activeConsults.delete(oldId);
      consult.callerId = newId;
      this.activeConsults.set(newId, consult);
    }
    for (const consult of this.activeConsults.values()) {
      if (consult.helperId === oldId) consult.helperId = newId;
    }
  }

  // Thin GameManager bridge helpers so server/gameManager.js stays < 2,400 lines
  handleGameManagerHint(gm, playerId) {
    if (gm.state !== GAME_STATES.QUESTION_ACTIVE || !gm.questions) return null;
    if (gm.answers && gm.answers.has(playerId)) {
      return { ok: false, code: 'ALREADY_ANSWERED', error: 'Cannot use a lifeline after submitting your answer.' };
    }
    const roundData = gm.questions.rounds && gm.questions.rounds[gm.currentRound];
    const questionData = roundData && roundData.questions && roundData.questions[gm.currentQuestionIndex];
    const player = gm.players.get(playerId);
    if (!player || !questionData) return null;

    const res = this.useHint({ playerId, questionData });
    if (res.ok && player.socket) {
      player.socket.emit(EVENTS.GAME_HINT_GRANTED, {
        step: res.step,
        hintText: res.hintText,
        eliminatedOptionIndex: res.eliminatedOptionIndex,
        wallet: res.wallet,
      });
    }
    return res;
  }

  handleGameManagerPhoneFriend(gm, callerId, helperId) {
    if (gm.state !== GAME_STATES.QUESTION_ACTIVE) return null;
    if (gm.answers && gm.answers.has(callerId)) {
      return { ok: false, code: 'ALREADY_ANSWERED', error: 'Cannot use a lifeline after submitting your answer.' };
    }
    const caller = gm.players.get(callerId);
    const helper = gm.players.get(helperId);
    if (!caller) return null;

    const res = this.requestPhoneAFriend({ callerId, helperId, players: gm.players });
    if (res.ok) {
      const payload = {
        callerId: caller.id,
        callerName: caller.name,
        callerEmoji: caller.emoji,
        helperId: helper.id,
        helperName: helper.name,
        helperEmoji: helper.emoji,
        durationSeconds: res.consult.durationSeconds,
        helperBonusRatio: LIFELINE_CONFIG.helperBonusRatio,
      };
      if (gm.io) gm.io.emit(EVENTS.GAME_PHONE_FRIEND_ACTIVE, payload);
      if (caller.socket) {
        caller.socket.emit(EVENTS.GAME_LIFELINE_UPDATE, { wallet: res.wallet });
      }
    }
    return res;
  }

  emitWalletToPlayer(player, replenished = null) {
    if (!player || player.disconnected || !player.socket) return;
    const wallet = this.getWallet(player.id);
    if (wallet) {
      player.socket.emit(EVENTS.GAME_LIFELINE_UPDATE, { wallet, replenished });
    }
  }

  emitWalletsToPlayers(gm, replenished = []) {
    const refillMap = new Map(replenished.map((r) => [r.playerId, r]));
    for (const [playerId, player] of gm.players) {
      this.emitWalletToPlayer(player, refillMap.get(playerId) || null);
    }
  }
}

module.exports = {
  LifelineManager,
  resolveTier,
  buildFallbackHint,
};
