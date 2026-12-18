'use strict';

/* ============================================================
   Wedge Wars — Lifeline Transport & Score Adapter (S2)
   Keeps LifelineManager (server/engine/lifelines.js) pure and
   free of Wedge Wars socket events or direct score mutations.
   ============================================================ */

const { LIFELINE_CONFIG } = require('../../public/shared/arcade-config');
const { EVENTS, GAME_STATES } = require('../../public/shared/socket-helpers');

function emitWalletToPlayer(lifelines, player, replenished = null) {
  if (!player || player.disconnected || !player.socket) return;
  const wallet = lifelines.getWallet(player.id);
  if (wallet) {
    player.socket.emit(EVENTS.GAME_LIFELINE_UPDATE, { wallet, replenished });
  }
}

function emitWalletsToPlayers(gm, replenished = []) {
  const refillMap = new Map(replenished.map((r) => [r.playerId, r]));
  for (const [playerId, player] of gm.players) {
    emitWalletToPlayer(gm.lifelines, player, refillMap.get(playerId) || null);
  }
}

function handleHint(gm, playerId) {
  if (gm.state !== GAME_STATES.QUESTION_ACTIVE || !gm.questions) return null;
  if (gm.answers && gm.answers.has(playerId)) {
    return { ok: false, code: 'ALREADY_ANSWERED', error: 'Cannot use a lifeline after submitting your answer.' };
  }
  const roundData = gm.questions.rounds && gm.questions.rounds[gm.currentRound];
  const questionData = roundData && roundData.questions && roundData.questions[gm.currentQuestionIndex];
  const player = gm.players.get(playerId);
  if (!player || !questionData) return null;

  const res = gm.lifelines.useHint({ playerId, questionData });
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

function handlePhoneFriend(gm, callerId, helperId) {
  if (gm.state !== GAME_STATES.QUESTION_ACTIVE) return null;
  if (gm.answers && gm.answers.has(callerId)) {
    return { ok: false, code: 'ALREADY_ANSWERED', error: 'Cannot use a lifeline after submitting your answer.' };
  }
  const caller = gm.players.get(callerId);
  const helper = gm.players.get(helperId);
  if (!caller) return null;

  const res = gm.lifelines.requestPhoneAFriend({ callerId, helperId, players: gm.players });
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

function resolveAndApplyHelperBonuses(gm, results) {
  const bonuses = gm.lifelines.computeHelperBonuses({ results, players: gm.players });
  for (const bonus of bonuses) {
    const helper = gm.players.get(bonus.helperId);
    if (!helper) continue;
    helper.score = (helper.score || 0) + bonus.bonusPoints;
    if (gm.roundPointsThisRound) {
      gm.roundPointsThisRound.set(
        bonus.helperId,
        (gm.roundPointsThisRound.get(bonus.helperId) || 0) + bonus.bonusPoints
      );
    }
    bonus.helperNewScore = helper.score;
  }
  return bonuses;
}

module.exports = {
  emitWalletToPlayer,
  emitWalletsToPlayers,
  handleHint,
  handlePhoneFriend,
  resolveAndApplyHelperBonuses,
};
