'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { LifelineManager, resolveTier } = require('../server/engine/lifelines');
const GameManager = require('../server/gameManager');
const { EVENTS } = require('../public/shared/socket-helpers');

function makeMockSocket(id) {
  const emitted = [];
  return {
    id,
    emitted,
    emit(event, payload) {
      emitted.push({ event, payload });
    },
    latest(event) {
      for (let i = emitted.length - 1; i >= 0; i -= 1) {
        if (emitted[i].event === event) return emitted[i].payload;
      }
      return null;
    },
  };
}

test('T3 Lifelines: tier-seeded starting wallets, 2-step Graduated Hints, and zero point tax', () => {
  const lm = new LifelineManager();
  const players = [
    { id: 'kid1', name: 'Maya', emoji: '🦄', tier: 'family_k5', score: 0 },
    { id: 'tween1', name: 'Leo', emoji: '🦖', tier: 'family_5_12', score: 0 },
    { id: 'adult1', name: 'Sam', emoji: '🚀', tier: 'adult_standard', score: 0 },
    { id: 'hard1', name: 'Alex', emoji: '🦉', tier: 'adult_hard', score: 0 },
  ];
  lm.initForGame(players);

  assert.equal(lm.getWallet('kid1').hints, 3);
  assert.equal(lm.getWallet('kid1').phoneAFriend, 2);
  assert.equal(lm.getWallet('tween1').hints, 2);
  assert.equal(lm.getWallet('adult1').hints, 1);
  assert.equal(lm.getWallet('hard1').hints, 0);
  assert.equal(resolveTier('family'), 'family_5_12');
  assert.equal(resolveTier('very_easy'), 'family_k5');

  const q = {
    question: 'Which ocean is on the west coast of California?',
    options: ['Atlantic', 'Pacific', 'Indian', 'Arctic'],
    correctIndex: 1,
    hint1: 'Starts with P.',
    hint2: 'Largest ocean on Earth.',
  };

  // Step 1 + Step 2 graduated hints with zero point tax
  const h1 = lm.useHint({ playerId: 'kid1', questionData: q });
  assert.equal(h1.ok, true);
  assert.equal(h1.step, 1);
  assert.equal(h1.hintText, 'Starts with P.');
  assert.equal(h1.pointTax, 0);
  assert.equal(h1.wallet.hints, 2);

  const h2 = lm.useHint({ playerId: 'kid1', questionData: q });
  assert.equal(h2.ok, true);
  assert.equal(h2.step, 2);
  assert.equal(h2.hintText, 'Largest ocean on Earth.');
  assert.equal(h2.pointTax, 0);

  // Max 2 hints per question
  const h3 = lm.useHint({ playerId: 'kid1', questionData: q });
  assert.equal(h3.ok, false);
  assert.equal(h3.code, 'MAX_HINTS_PER_QUESTION');

  // Fallback MC elimination when question lacks hint1/hint2 (randomized wrong option per M9)
  lm.resetQuestion();
  const legacyQ = { question: 'Test?', options: ['WrongA', 'Right', 'WrongC', 'WrongD'], correctIndex: 1 };
  const fb = lm.useHint({ playerId: 'adult1', questionData: legacyQ });
  assert.equal(fb.ok, true);
  assert.notEqual(fb.eliminatedOptionIndex, legacyQ.correctIndex);
  assert.equal([0, 2, 3].includes(fb.eliminatedOptionIndex), true);
});

test('T3 Co-op Phone-a-Friend: awards +50% helper bonus with zero tax on caller', () => {
  const lm = new LifelineManager();
  const players = new Map([
    ['p1', { id: 'p1', name: 'Maya', emoji: '🦄', tier: 'family_k5', score: 100, disconnected: false }],
    ['p2', { id: 'p2', name: 'Dad', emoji: '🦁', tier: 'adult_standard', score: 300, disconnected: false }],
  ]);
  lm.initForGame(players);

  // Cannot phone yourself
  const selfCall = lm.requestPhoneAFriend({ callerId: 'p1', helperId: 'p1', players });
  assert.equal(selfCall.ok, false);
  assert.equal(selfCall.code, 'INVALID_HELPER');

  // Valid co-op call
  const call = lm.requestPhoneAFriend({ callerId: 'p1', helperId: 'p2', players });
  assert.equal(call.ok, true);
  assert.equal(call.pointTax, 0);
  assert.equal(call.wallet.phoneAFriend, 1);

  // Caller answers right for +200 pts -> Caller keeps full 200 (0 tax), Helper gets +100 (+50%)
  players.get('p1').score += 200;
  const bonuses = lm.computeHelperBonuses({
    results: [{ playerId: 'p1', correct: true, points: 200 }],
    players,
  });
  for (const b of bonuses) players.get(b.helperId).score += b.bonusPoints;

  assert.equal(bonuses.length, 1);
  assert.equal(bonuses[0].helperId, 'p2');
  assert.equal(bonuses[0].bonusPoints, 100);
  assert.equal(players.get('p1').score, 300, 'Caller keeps 100% of earned points (zero tax)');
  assert.equal(players.get('p2').score, 400, 'Helper receives +50% shared co-op bonus');
});

test('T3 Mario-Kart Rubber-Band Replenishment: refills trailing & empty Youth seats without feeding adult leaders', () => {
  const lm = new LifelineManager();
  const players = new Map([
    ['leader', { id: 'leader', name: 'Leader', emoji: '👑', tier: 'adult_standard', score: 500, disconnected: false }],
    ['mid', { id: 'mid', name: 'Mid', emoji: '🚀', tier: 'adult_standard', score: 400, disconnected: false }],
    ['trail', { id: 'trail', name: 'Trailing', emoji: '🦊', tier: 'adult_standard', score: 100, disconnected: false }],
    ['kidLead', { id: 'kidLead', name: 'KidChamp', emoji: '🦄', tier: 'family_k5', score: 500, disconnected: false }],
  ]);
  lm.initForGame(players);

  // Drain all wallets to 0 to test selective refill
  for (const id of players.keys()) {
    lm.wallets.get(id).hints = 0;
    lm.wallets.get(id).phoneAFriend = 0;
  }

  // After Round 2: trailing player gets +1 Hint AND +1 Phone-a-Friend; kidLead gets +1 Hint (youth support); adult leader gets 0
  const refills = lm.replenishAfterRound({ players, roundNumber: 2 });
  const byId = new Map(refills.map((r) => [r.playerId, r]));

  assert.equal(byId.has('leader'), false, 'Adult leader must not receive rubber-band refill');
  assert.equal(byId.get('trail').hintsAdded, 1);
  assert.equal(byId.get('trail').phoneAFriendAdded, 1);
  assert.equal(byId.get('trail').reason, 'trailing_rubber_band');
  assert.equal(byId.get('kidLead').hintsAdded, 1);
  assert.equal(byId.get('kidLead').reason, 'youth_support');

  // Reconnect rebinding preserves wallet & active consult
  lm.requestPhoneAFriend({ callerId: 'trail', helperId: 'leader', players });
  lm.rebindPlayerId('trail', 'trail-reconn');
  assert.equal(lm.getWallet('trail'), null);
  assert.ok(lm.getWallet('trail-reconn'));
  assert.equal(lm.activeConsults.has('trail-reconn'), true);
});

test('T3 GameManager Integration & < 2,400-line Guardrail', async () => {
  const gmPath = path.join(__dirname, '..', 'server', 'gameManager.js');
  const gmLines = fs.readFileSync(gmPath, 'utf8').split(/\r?\n/).length;
  assert.ok(gmLines < 2400, `server/gameManager.js must stay < 2,400 lines (currently ${gmLines})`);

  const emittedAll = [];
  const fakeIo = { emit(event, payload) { emittedAll.push({ event, payload }); } };
  const gm = new GameManager(fakeIo);
  const s1 = makeMockSocket('p1');
  const s2 = makeMockSocket('p2');
  gm.addPlayer(s1, 'Maya', '🦄');
  gm.addPlayer(s2, 'Sam', '🚀');

  await gm.startGame({ totalRounds: 1, difficulty: 'family', testMode: true, enabledRoundTypes: ['standard'], finalWager: false });
  gm.startQuestion();

  // Player 1 receives wallet and uses Hint + Phone-a-Friend
  assert.ok(s1.latest(EVENTS.GAME_LIFELINE_UPDATE));
  const hintRes = gm.handleUseHint('p1');
  assert.equal(hintRes.ok, true);
  assert.ok(s1.latest(EVENTS.GAME_HINT_GRANTED));

  const phoneRes = gm.handlePhoneAFriend('p1', 'p2');
  assert.equal(phoneRes.ok, true);
  assert.equal(emittedAll.some((e) => e.event === EVENTS.GAME_PHONE_FRIEND_ACTIVE), true);

  // Player 1 submits the right answer -> reveal awards helper bonus to p2
  const q = gm.questions.rounds[0].questions[0];
  gm.submitAnswer('p1', q.correctIndex);
  gm.submitAnswer('p2', (q.correctIndex + 1) % 4);
  await gm.revealAnswer();

  const reveal = emittedAll.filter((e) => e.event === EVENTS.GAME_ANSWER_REVEAL).pop();
  assert.ok(reveal && Array.isArray(reveal.payload.helperBonuses));
  assert.equal(reveal.payload.helperBonuses.length, 1);
  assert.equal(reveal.payload.helperBonuses[0].helperId, 'p2');
  assert.ok(gm.players.get('p2').score >= 25, 'Helper must receive shared co-op bonus on reveal');

  gm._clearTimer();
});

test('C9: reconnect re-emits lifeline wallet, post-answer lifelines are blocked, and lifeline-bar avoids locking Phone-a-Friend before confirmation', async () => {
  const emittedAll = [];
  const fakeIo = { emit(event, payload) { emittedAll.push({ event, payload }); } };
  const gm = new GameManager(fakeIo);
  try {
    const s1 = makeMockSocket('c9-p1');
    const s2 = makeMockSocket('c9-p2');
    gm.addPlayer(s1, 'Maya', '🦄');
    gm.addPlayer(s2, 'Sam', '🚀');
    const token1 = s1.latest(EVENTS.JOIN_SUCCESS).reconnectToken;

    await gm.startGame({ totalRounds: 1, difficulty: 'family', testMode: true, enabledRoundTypes: ['standard'], finalWager: false });
    gm.startQuestion();

    // 1. Mid-game disconnect + reconnect must re-emit GAME_LIFELINE_UPDATE to the new socket
    gm.removePlayer('c9-p1');
    const s1Re = makeMockSocket('c9-p1-re');
    gm.addPlayer(s1Re, 'Maya', '🦄', 'c9-p1', false, 12, token1);
    assert.ok(s1Re.latest(EVENTS.GAME_LIFELINE_UPDATE), 'Reconnected player must receive their lifeline wallet immediately');

    // 2. Submitting an answer blocks subsequent Hint and Phone-a-Friend requests on the same question
    gm.submitAnswer('c9-p1-re', 0);
    const lateHint = gm.handleUseHint('c9-p1-re');
    assert.equal(lateHint.ok, false);
    assert.equal(lateHint.code, 'ALREADY_ANSWERED');
    const latePhone = gm.handlePhoneAFriend('c9-p1-re', 'c9-p2');
    assert.equal(latePhone.ok, false);
    assert.equal(latePhone.code, 'ALREADY_ANSWERED');

    // 3. lifeline-bar.js must not lock phoneUsedThisQuestion optimistically before GAME_PHONE_FRIEND_ACTIVE, and must prune PLAYER_LEFT
    const barSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'player', 'lifeline-bar.js'), 'utf8');
    assert.equal(barSrc.includes('EVENTS.PLAYER_LEFT'), true, 'lifeline-bar.js must prune disconnected players on PLAYER_LEFT');
    const clickIdx = barSrc.indexOf('EVENTS.PLAYER_PHONE_FRIEND');
    const beforeClickSnippet = barSrc.slice(Math.max(0, clickIdx - 180), clickIdx);
    assert.equal(beforeClickSnippet.includes('phoneUsedThisQuestion = true'), false, 'Must not lock phoneUsedThisQuestion before server confirmation');
  } finally {
    gm._clearTimer();
  }
});

test('S6: lifeline-bar avoids inline style.cssText & unbounded polling, and wires eliminatedOptionIndex + helperBonuses', () => {
  const root = path.join(__dirname, '..');
  const barSrc = fs.readFileSync(path.join(root, 'public', 'player', 'lifeline-bar.js'), 'utf8');
  const playerSrc = fs.readFileSync(path.join(root, 'public', 'player', 'player.js'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(root, 'public', 'shared', 'visual-polish.css'), 'utf8');

  assert.equal(barSrc.includes('style.cssText'), false, 'lifeline-bar.js must use CSS classes instead of inline style.cssText');
  assert.equal(barSrc.includes('ww:player-socket-ready'), true, 'lifeline-bar.js must subscribe to ww:player-socket-ready event');
  assert.equal(playerSrc.includes('ww:player-socket-ready'), true, 'player.js must dispatch ww:player-socket-ready');
  assert.equal(barSrc.includes('eliminatedOptionIndex'), true, 'lifeline-bar.js must wire eliminatedOptionIndex to disable eliminated option');
  assert.equal(barSrc.includes('helperBonuses'), true, 'lifeline-bar.js must wire helperBonuses on GAME_ANSWER_REVEAL');
  assert.equal(cssSrc.includes('.lifeline-bar'), true, 'visual-polish.css must define .lifeline-bar styles');
  assert.equal(cssSrc.includes('.lifeline-eliminated'), true, 'visual-polish.css must define .lifeline-eliminated styles');
});
