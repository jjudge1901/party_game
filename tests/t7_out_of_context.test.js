'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const outOfContext = require('../public/shared/games/outOfContext');
const { createRoomManager } = require('../server/engine/roomManager');
const { runVerification } = require('../scripts/verify_packs');
const oocRenderer = require('../public/arcade/oocRenderer');
const { escapeHtml } = require('../public/shared/arcade-config');

const SAMPLE_SEATS = [
  { seatId: 's1', name: 'Alice', emoji: '🦊', tier: 'adult_standard' },
  { seatId: 's2', name: 'Bob', emoji: '🚀', tier: 'adult_standard' },
  { seatId: 's3', name: 'Cara', emoji: '🦉', tier: 'adult_standard' },
];

const SAMPLE_PROMPTS = [
  { id: 'p1', text: 'The secret ingredient was ___.', pickCount: 1 },
  { id: 'p2', text: 'Step 1: ___. Step 2: ___.', pickCount: 2 },
  { id: 'p3', text: 'Never bring ___ to brunch.', pickCount: 1 },
];

const SAMPLE_RESPONSES = Array.from({ length: 24 }, (_, idx) => ({
  id: `r_${idx + 1}`,
  text: `funny card ${idx + 1}`,
}));

function makeMockSocket(id) {
  const emitted = [];
  return {
    id,
    emitted,
    rooms: new Set(),
    join(roomName) { this.rooms.add(roomName); },
    leave(roomName) { this.rooms.delete(roomName); },
    emit(event, payload) { emitted.push({ event, payload }); },
  };
}

function makeMockNamespace() {
  const sockets = new Map();
  const roomEmits = [];
  return {
    sockets,
    roomEmits,
    add(sock) { sockets.set(sock.id, sock); return sock; },
    to(roomName) {
      return {
        emit(event, payload) {
          roomEmits.push({ roomName, event, payload });
          for (const sock of sockets.values()) {
            if (sock.rooms.has(roomName)) sock.emit(event, payload);
          }
        },
      };
    },
  };
}

test('T7 Pack: data/fillInBlankPack.json passes verify_packs with zero errors and isolates spicy_18 from youth tiers', () => {
  const result = runVerification(path.join(__dirname, '..', 'data'));
  assert.equal(result.ok, true, `Expected pack verification to pass, got: ${result.errors.join('; ')}`);

  const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'fillInBlankPack.json'), 'utf8'));
  assert.equal(raw.gameId, 'fill_in_blank');
  assert.ok(raw.prompts.length >= 20, 'Should have >= 20 curated prompts');
  assert.ok(raw.responses.length >= 60, 'Should have >= 60 curated responses');

  const spicyPrompts = raw.prompts.filter((p) => p.modifiers.includes('spicy_18'));
  const spicyResponses = raw.responses.filter((r) => r.modifiers.includes('spicy_18'));
  assert.ok(spicyPrompts.length >= 6, 'Should include adult spicy_18 prompts');
  assert.ok(spicyResponses.length >= 20, 'Should include adult spicy_18 responses');

  for (const item of spicyPrompts.concat(spicyResponses)) {
    assert.equal(item.tiers.includes('family_k5'), false, `${item.id} must not allow family_k5`);
    assert.equal(item.tiers.includes('family_5_12'), false, `${item.id} must not allow family_5_12`);
  }
});

test('T7 Reducer: judge_pick lifecycle, 1-blank & 2-blank submissions, anonymized judging, JJ 2x doubling, and zero private leaks', () => {
  let state = outOfContext.createInitialState({
    seats: SAMPLE_SEATS,
    prompts: SAMPLE_PROMPTS,
    responses: SAMPLE_RESPONSES,
    mode: 'judge_pick',
    topology: 'living_room',
    totalRounds: 3,
    doubleJRounds: [2], // Final round (index 2) is JJ 2x
    now: 1000,
  });

  // Round 1: s1 is Judge (LOOK_UP), s2 and s3 submit 1 card each
  assert.equal(state.phase, outOfContext.PHASES.SUBMIT_CARDS);
  assert.equal(outOfContext.projectPrivate(state, 's1').screenMode, 'LOOK_UP');
  const s2Priv = outOfContext.projectPrivate(state, 's2');
  const s3Priv = outOfContext.projectPrivate(state, 's3');
  assert.equal(s2Priv.screenMode, 'INPUT');
  assert.equal(s2Priv.hand.length, outOfContext.HAND_SIZE);
  assert.equal(s3Priv.hand.length, outOfContext.HAND_SIZE);

  // Public state must NEVER leak hands or card texts during SUBMIT_CARDS
  const pubBefore = outOfContext.projectPublic(state);
  assert.equal(pubBefore.entries, null);
  assert.equal(pubBefore.hands, undefined);
  assert.equal(pubBefore.isDoubleJ, false);

  // Judge cannot submit cards; invalid cardId rejected
  const judgeAttempt = outOfContext.applyAction(state, { type: 'SUBMIT_CARDS', seatId: 's1', cardIds: [s2Priv.hand[0].id] }, 1100);
  assert.equal(Object.keys(judgeAttempt.submissions).length, 0);
  const badCardAttempt = outOfContext.applyAction(state, { type: 'SUBMIT_CARDS', seatId: 's2', cardIds: ['nonexistent'] }, 1100);
  assert.equal(Object.keys(badCardAttempt.submissions).length, 0);

  // Valid submissions auto-advance to JUDGE_PICK
  state = outOfContext.applyAction(state, { type: 'SUBMIT_CARDS', seatId: 's2', cardIds: [s2Priv.hand[0].id] }, 1200);
  assert.equal(state.phase, outOfContext.PHASES.SUBMIT_CARDS);
  assert.equal(outOfContext.projectPrivate(state, 's2').screenMode, 'LOOK_UP');

  state = outOfContext.applyAction(state, { type: 'SUBMIT_CARDS', seatId: 's3', cardIds: [s3Priv.hand[0].id] }, 1300);
  assert.equal(state.phase, outOfContext.PHASES.JUDGE_PICK);

  // Anonymized entries in publicBoardState must NOT expose seatId
  const pubJudge = outOfContext.projectPublic(state);
  assert.equal(pubJudge.entries.length, 2);
  for (const entry of pubJudge.entries) {
    assert.equal(entry.seatId, undefined, 'Anonymized entry must never expose author seatId');
    assert.ok(entry.filledText.includes('funny card'), 'Filled text should contain response text');
  }

  // Only Judge (s1) can pick winner
  const nonJudgePick = outOfContext.applyAction(state, { type: 'PICK_WINNER', seatId: 's2', entryId: pubJudge.entries[0].entryId }, 1400);
  assert.equal(nonJudgePick.phase, outOfContext.PHASES.JUDGE_PICK);

  const chosenEntryId = pubJudge.entries[0].entryId;
  const expectedWinnerSeatId = state.shuffledEntries.find((e) => e.entryId === chosenEntryId).seatId;
  state = outOfContext.applyAction(state, { type: 'PICK_WINNER', seatId: 's1', entryId: chosenEntryId }, 1500);
  assert.equal(state.phase, outOfContext.PHASES.ROUND_REVEAL);
  assert.equal(state.scores[expectedWinnerSeatId], outOfContext.BASE_WIN_POINTS);
  assert.equal(state.roundSummary.isDoubleJ, false);
  assert.equal(state.roundSummary.multiplier, 1);

  // Advance to Round 2 (2-blank prompt, Judge rotates to s2, hands replenish to 6)
  state = outOfContext.applyAction(state, { type: 'NEXT_ROUND' }, 2000);
  assert.equal(state.roundIndex, 1);
  assert.equal(state.hands.s2.length, outOfContext.HAND_SIZE);
  assert.equal(state.hands.s3.length, outOfContext.HAND_SIZE);
  assert.equal(outOfContext.projectPrivate(state, 's2').screenMode, 'LOOK_UP');

  // 2-blank prompt rejects 1 card or duplicate card IDs
  const r2s1Hand = outOfContext.projectPrivate(state, 's1').hand;
  const r2s3Hand = outOfContext.projectPrivate(state, 's3').hand;
  assert.equal(outOfContext.applyAction(state, { type: 'SUBMIT_CARDS', seatId: 's1', cardIds: [r2s1Hand[0].id] }, 2100).submissions.s1, undefined);
  assert.equal(outOfContext.applyAction(state, { type: 'SUBMIT_CARDS', seatId: 's1', cardIds: [r2s1Hand[0].id, r2s1Hand[0].id] }, 2100).submissions.s1, undefined);

  state = outOfContext.applyAction(state, { type: 'SUBMIT_CARDS', seatId: 's1', cardIds: [r2s1Hand[0].id, r2s1Hand[1].id] }, 2200);
  state = outOfContext.applyAction(state, { type: 'SUBMIT_CARDS', seatId: 's3', cardIds: [r2s3Hand[0].id, r2s3Hand[1].id] }, 2300);
  assert.equal(state.phase, outOfContext.PHASES.JUDGE_PICK);
  state = outOfContext.applyAction(state, { type: 'PICK_WINNER', seatId: 's2', entryId: state.shuffledEntries[0].entryId }, 2400);
  assert.equal(state.phase, outOfContext.PHASES.ROUND_REVEAL);

  // Advance to Round 3 (JJ 2x bonus round! Judge rotates to s3)
  state = outOfContext.applyAction(state, { type: 'NEXT_ROUND' }, 3000);
  const pubJJ = outOfContext.projectPublic(state);
  assert.equal(pubJJ.isDoubleJ, true);
  assert.match(pubJJ.jjBanner, /JJ 2×/);

  const r3s1Hand = outOfContext.projectPrivate(state, 's1').hand;
  const r3s2Hand = outOfContext.projectPrivate(state, 's2').hand;
  state = outOfContext.applyAction(state, { type: 'SUBMIT_CARDS', seatId: 's1', cardIds: [r3s1Hand[0].id] }, 3100);
  state = outOfContext.applyAction(state, { type: 'SUBMIT_CARDS', seatId: 's2', cardIds: [r3s2Hand[0].id] }, 3200);

  const jjWinnerEntry = state.shuffledEntries[0];
  const scoreBeforeJJ = state.scores[jjWinnerEntry.seatId];
  state = outOfContext.applyAction(state, { type: 'PICK_WINNER', seatId: 's3', entryId: jjWinnerEntry.entryId }, 3300);
  assert.equal(state.roundSummary.isDoubleJ, true);
  assert.equal(state.roundSummary.multiplier, 2);
  assert.equal(state.scores[jjWinnerEntry.seatId], scoreBeforeJJ + (outOfContext.BASE_WIN_POINTS * 2));

  // Final NEXT_ROUND transitions to GAME_OVER
  state = outOfContext.applyAction(state, { type: 'NEXT_ROUND' }, 4000);
  assert.equal(state.phase, outOfContext.PHASES.GAME_OVER);
});

test('T7 Reducer: crowd_vote prevents self-voting and doubles both vote and winner payouts on JJ 2x rounds', () => {
  let state = outOfContext.createInitialState({
    seats: SAMPLE_SEATS,
    prompts: [SAMPLE_PROMPTS[0]],
    responses: SAMPLE_RESPONSES,
    mode: 'crowd_vote',
    topology: 'airport',
    totalRounds: 1,
    doubleJRounds: [0],
    now: 1000,
  });

  // All 3 players submit
  for (const seat of SAMPLE_SEATS) {
    const hand = outOfContext.projectPrivate(state, seat.seatId).hand;
    state = outOfContext.applyAction(state, { type: 'SUBMIT_CARDS', seatId: seat.seatId, cardIds: [hand[0].id] }, 1100);
  }
  assert.equal(state.phase, outOfContext.PHASES.JUDGE_PICK);

  const s1Own = state.shuffledEntries.find((e) => e.seatId === 's1');
  const s2Entry = state.shuffledEntries.find((e) => e.seatId === 's2');
  const s3Entry = state.shuffledEntries.find((e) => e.seatId === 's3');

  // Self-vote is blocked
  const selfVoteAttempt = outOfContext.applyAction(state, { type: 'VOTE_ENTRY', seatId: 's1', entryId: s1Own.entryId }, 1200);
  assert.equal(selfVoteAttempt.crowdVotes.s1, undefined);

  // s1 and s3 vote for s2; s2 votes for s3 -> s2 wins with 2 votes on JJ 2x round
  state = outOfContext.applyAction(state, { type: 'VOTE_ENTRY', seatId: 's1', entryId: s2Entry.entryId }, 1210);
  state = outOfContext.applyAction(state, { type: 'VOTE_ENTRY', seatId: 's2', entryId: s3Entry.entryId }, 1220);
  state = outOfContext.applyAction(state, { type: 'VOTE_ENTRY', seatId: 's3', entryId: s2Entry.entryId }, 1230);

  assert.equal(state.phase, outOfContext.PHASES.ROUND_REVEAL);
  // s2 gets 2 votes * (50 * 2) + win bonus (100 * 2) = 400 pts
  assert.equal(state.scores.s2, 400);
  // s3 gets 1 vote * (50 * 2) = 100 pts
  assert.equal(state.scores.s3, 100);
  assert.equal(state.scores.s1, 0);
});

test('T7 RoomManager: enforces server-gated spicy_18 isolation on both prompts and responses and runs end-to-end game', () => {
  const ns = makeMockNamespace();
  const rm = createRoomManager({ namespace: ns });

  // 1. Youth / family_5_12 weird_wild room must NEVER deal spicy_18 prompts or responses
  const hostFam = ns.add(makeMockSocket('h_fam'));
  const famRes = rm.createRoom({
    hostSocket: hostFam,
    hostUser: { id: 1, username: 'Mom' },
    gameId: 'out_of_context',
    mode: 'judge_pick',
    topology: 'living_room',
    tier: 'family_5_12',
    modifier: 'spicy_18', // Should be sanitized down by roomManager
    totalRounds: 3,
  });
  assert.equal(famRes.ok, true);
  assert.notEqual(famRes.room.modifier, 'spicy_18');

  const p1 = ns.add(makeMockSocket('p1'));
  const p2 = ns.add(makeMockSocket('p2'));
  const p3 = ns.add(makeMockSocket('p3'));
  rm.joinRoom({ socket: p1, roomCode: famRes.room.code, name: 'Kid1', tier: 'family_5_12' });
  rm.joinRoom({ socket: p2, roomCode: famRes.room.code, name: 'Kid2', tier: 'family_k5' });
  rm.joinRoom({ socket: p3, roomCode: famRes.room.code, name: 'Dad', tier: 'adult_standard' });

  const startedFam = rm.startGame({ socketId: hostFam.id, roomCode: famRes.room.code });
  assert.equal(startedFam.ok, true);
  const famPack = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'fillInBlankPack.json'), 'utf8'));
  const spicyIds = new Set(
    famPack.prompts.concat(famPack.responses)
      .filter((item) => item.modifiers.includes('spicy_18'))
      .map((item) => item.id)
  );
  for (const p of famRes.room.gameState.prompts) {
    assert.equal(spicyIds.has(p.id), false, `Youth room leaked spicy prompt ${p.id}`);
  }
  for (const r of famRes.room.gameState.responseDeck) {
    assert.equal(spicyIds.has(r.id), false, `Youth room leaked spicy response ${r.id}`);
  }

  // 2. Adult spicy_18 room blocks youth joiners and deals spicy_18 prompts & responses to confirmed 18+ adults
  const hostAdult = ns.add(makeMockSocket('h_adult'));
  const adultRes = rm.createRoom({
    hostSocket: hostAdult,
    hostUser: { id: 2, username: 'PartyHost' },
    gameId: 'out_of_context',
    mode: 'judge_pick',
    topology: 'living_room',
    tier: 'adult_standard',
    modifier: 'spicy_18',
    totalRounds: 3,
  });
  assert.equal(adultRes.ok, true);
  assert.equal(adultRes.room.modifier, 'spicy_18');

  const youthBlocked = rm.joinRoom({
    socket: ns.add(makeMockSocket('kid_try')),
    roomCode: adultRes.room.code,
    name: 'Kid',
    tier: 'family_5_12',
    confirmed18Plus: true,
  });
  assert.equal(youthBlocked.ok, false);
  assert.equal(youthBlocked.code, 'YOUTH_BLOCKED_FROM_SPICY');

  const a1 = ns.add(makeMockSocket('a1'));
  const a2 = ns.add(makeMockSocket('a2'));
  const a3 = ns.add(makeMockSocket('a3'));
  const j1 = rm.joinRoom({ socket: a1, roomCode: adultRes.room.code, name: 'Alex', tier: 'adult_standard', confirmed18Plus: true });
  const j2 = rm.joinRoom({ socket: a2, roomCode: adultRes.room.code, name: 'Blair', tier: 'adult_standard', confirmed18Plus: true });
  const j3 = rm.joinRoom({ socket: a3, roomCode: adultRes.room.code, name: 'Casey', tier: 'adult_hard', confirmed18Plus: true });
  assert.equal(j1.ok && j2.ok && j3.ok, true);

  const startedAdult = rm.startGame({ socketId: hostAdult.id, roomCode: adultRes.room.code });
  assert.equal(startedAdult.ok, true);
  assert.ok(adultRes.room.gameState.prompts.every((p) => spicyIds.has(p.id)), 'Adult spicy_18 room should select spicy prompts');
  assert.ok(adultRes.room.gameState.responseDeck.every((r) => spicyIds.has(r.id)), 'Adult spicy_18 room should select spicy responses');

  // Play through Round 1 via applyPlayerAction + applyHostAction
  const s2Hand = adultRes.room.gameState.hands[j2.seat.seatId];
  const s3Hand = adultRes.room.gameState.hands[j3.seat.seatId];
  const pickCount = adultRes.room.gameState.prompts[0].pickCount;
  assert.equal(rm.applyPlayerAction({ socketId: a2.id, roomCode: adultRes.room.code, action: { type: 'SUBMIT_CARDS', cardIds: s2Hand.slice(0, pickCount).map((c) => c.id) } }).ok, true);
  assert.equal(rm.applyPlayerAction({ socketId: a3.id, roomCode: adultRes.room.code, action: { type: 'SUBMIT_CARDS', cardIds: s3Hand.slice(0, pickCount).map((c) => c.id) } }).ok, true);
  assert.equal(adultRes.room.gameState.phase, outOfContext.PHASES.JUDGE_PICK);

  const firstEntryId = adultRes.room.gameState.shuffledEntries[0].entryId;
  assert.equal(rm.applyPlayerAction({ socketId: a1.id, roomCode: adultRes.room.code, action: { type: 'PICK_WINNER', entryId: firstEntryId } }).ok, true);
  assert.equal(adultRes.room.gameState.phase, outOfContext.PHASES.ROUND_REVEAL);

  assert.equal(rm.applyHostAction({ socketId: hostAdult.id, roomCode: adultRes.room.code, action: { type: 'NEXT_ROUND' } }).ok, true);
  assert.equal(adultRes.room.gameState.roundIndex, 1);
});

test('T7 Reducer: TIMER_EXPIRED handles 0 submissions, 0 crowd votes, and blocks self-vote even with 1 entry', () => {
  // 0 submissions -> ROUND_REVEAL with "No cards submitted this round!"
  let state = outOfContext.createInitialState({
    seats: SAMPLE_SEATS,
    prompts: [SAMPLE_PROMPTS[0]],
    responses: SAMPLE_RESPONSES,
    mode: 'crowd_vote',
    topology: 'living_room',
    totalRounds: 1,
    now: 1000,
  });
  state = outOfContext.applyAction(state, { type: 'TIMER_EXPIRED' }, 2000);
  assert.equal(state.phase, outOfContext.PHASES.ROUND_REVEAL);
  assert.equal(state.roundSummary.headline, 'No cards submitted this round!');

  // 1 partial submission in crowd_vote -> author cannot self-vote, and 0-vote expiry shows "No votes cast this round!"
  let partial = outOfContext.createInitialState({
    seats: SAMPLE_SEATS,
    prompts: [SAMPLE_PROMPTS[0]],
    responses: SAMPLE_RESPONSES,
    mode: 'crowd_vote',
    topology: 'living_room',
    totalRounds: 1,
    now: 1000,
  });
  const s1Card = outOfContext.projectPrivate(partial, 's1').hand[0];
  partial = outOfContext.applyAction(partial, { type: 'SUBMIT_CARDS', seatId: 's1', cardIds: [s1Card.id] }, 1100);
  partial = outOfContext.applyAction(partial, { type: 'REVEAL_NOW' }, 1200);
  assert.equal(partial.phase, outOfContext.PHASES.JUDGE_PICK);
  const onlyEntry = partial.shuffledEntries[0];
  const selfVote = outOfContext.applyAction(partial, { type: 'VOTE_ENTRY', seatId: 's1', entryId: onlyEntry.entryId }, 1300);
  assert.equal(selfVote.crowdVotes.s1, undefined, 'Author must never self-vote even when only 1 entry exists');

  partial = outOfContext.applyAction(partial, { type: 'TIMER_EXPIRED' }, 2000);
  assert.equal(partial.phase, outOfContext.PHASES.ROUND_REVEAL);
  assert.equal(partial.roundSummary.headline, 'No votes cast this round!');
});

test('T7 Renderer: OocRenderer escapes prompt & card HTML safely and disables isOwn crowd-vote entries', () => {
  const html = oocRenderer.formatPromptHtml('Watch out for <script>___</script>!', escapeHtml);
  assert.equal(html.includes('<script>'), false);
  assert.ok(html.includes('<span class="ooc-blank">______</span>'));

  const makeEl = () => ({
    textContent: '',
    innerHTML: '',
    disabled: false,
    _classes: new Set(),
    classList: {
      add(c) { this._parent._classes.add(c); },
      remove(c) { this._parent._classes.delete(c); },
      toggle(c, force) {
        if (force) this._parent._classes.add(c);
        else this._parent._classes.delete(c);
      },
    },
  });
  const mk = () => { const e = makeEl(); e.classList._parent = e; return e; };

  const cardList = mk();
  const submitBtn = mk();
  oocRenderer.renderOocPhone({
    pub: { topology: 'living_room', game: { leaderboard: [] } },
    priv: {
      screenMode: 'JUDGE',
      mode: 'crowd_vote',
      instruction: 'Vote!',
      promptText: 'Prompt ___',
      entries: [
        { entryId: 'e"1', filledText: '<b>Own</b>', isOwn: true },
        { entryId: 'e2', filledText: 'Other card', isOwn: false },
      ],
    },
    seatId: 's1',
    escapeHtml,
    els: { oocCardList: cardList, oocSubmitBtn: submitBtn },
  });
  assert.equal(cardList.innerHTML.includes('<b>Own</b>'), false);
  assert.ok(cardList.innerHTML.includes('data-ooc-entry="e&quot;1"'));
  assert.ok(cardList.innerHTML.includes('disabled'));
});
