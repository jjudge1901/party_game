'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const dontSayIt = require('../public/shared/games/dontSayIt');
const { createRoomManager } = require('../server/engine/roomManager');
const { validateTabooPack, runVerification } = require('../scripts/verify_packs');

const DATA_PATH = path.join(__dirname, '..', 'data', 'tabooPack.json');

function makeSeats(count = 4) {
  return Array.from({ length: count }, (_, idx) => ({
    seatId: `s${idx + 1}`,
    name: `Player ${idx + 1}`,
    emoji: ['🦊', '🚀', '🦉', '🦁'][idx % 4],
    tier: 'adult_standard',
  }));
}

function makeMockSocket(id) {
  const emitted = [];
  return {
    id,
    emitted,
    rooms: new Set(),
    join(r) { this.rooms.add(r); },
    leave(r) { this.rooms.delete(r); },
    emit(event, payload) { emitted.push({ event, payload }); },
  };
}

function makeMockNamespace(sockets) {
  const map = new Map(sockets.map((s) => [s.id, s]));
  return { sockets: map };
}

test('T8 Pack: data/tabooPack.json passes verify_packs with all 4 tiers, 4 modifiers, and zero youth spicy_18 leakage', () => {
  assert.ok(fs.existsSync(DATA_PATH), 'data/tabooPack.json must exist');
  const pack = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
  const errors = validateTabooPack(pack, 'tabooPack.json');
  assert.deepEqual(errors, []);
  assert.ok(pack.cards.length >= 30, 'Pack should have at least 30 curated cards');

  const tiers = new Set(pack.cards.flatMap((c) => c.tiers));
  const mods = new Set(pack.cards.flatMap((c) => c.modifiers));
  for (const t of ['family_k5', 'family_5_12', 'adult_standard', 'adult_hard']) {
    assert.ok(tiers.has(t), `Missing tier ${t}`);
  }
  for (const m of ['classic', 'weird_wild', 'action_twist', 'spicy_18']) {
    assert.ok(mods.has(m), `Missing modifier ${m}`);
  }

  const allPacks = runVerification();
  assert.equal(allPacks.ok, true, `verify_packs failed: ${allPacks.errors.join('; ')}`);
});

test('T8 Reducer: team split, Clue Giver / Watchdog / Guesser 3-channel privacy, scoring, skip cap, and JJ 2x coin', () => {
  const pack = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
  const seats = makeSeats(4); // Team Gold: s1, s3; Team Cobalt: s2, s4
  let state = dontSayIt.createInitialState({
    seats,
    cards: pack.cards.slice(0, 12),
    totalRounds: 3,
    tier: 'adult_standard',
    topology: 'living_room',
    turnDurationMs: 60000,
    now: 1000,
  });

  assert.equal(state.phase, 'TURN_READY');
  assert.equal(state.totalRounds, 3);
  assert.equal(state.totalTurns, 6);
  assert.deepEqual(state.teams.team_a.seatIds, ['s1', 's3']);
  assert.deepEqual(state.teams.team_b.seatIds, ['s2', 's4']);

  // Non-giver cannot start turn
  const blockedStart = dontSayIt.applyAction(state, { type: 'START_TURN', seatId: 's2' }, 1500);
  assert.equal(blockedStart.phase, 'TURN_READY');

  // Clue Giver (s1) activates JJ 2x coin before starting turn
  state = dontSayIt.applyAction(state, { type: 'ACTIVATE_JJ', seatId: 's1' }, 1600);
  assert.equal(state.jjActive, true);
  assert.equal(state.teams.team_a.jjUsed, true);

  // Clue Giver starts turn
  state = dontSayIt.applyAction(state, { type: 'START_TURN', seatId: 's1' }, 2000);
  assert.equal(state.phase, 'TURN_ACTIVE');
  assert.equal(state.phaseEndsAt, 62000);

  // Channel 1 (Public): NEVER leaks targetWord or forbiddenWords during active turn
  const pub = dontSayIt.projectPublic(state);
  const pubJson = JSON.stringify(pub);
  const activeCard = pack.cards[0];
  assert.equal(pubJson.includes(activeCard.targetWord), false, 'publicBoardState must never leak targetWord');
  for (const fw of activeCard.forbiddenWords) {
    assert.equal(pubJson.includes(fw), false, `publicBoardState must never leak forbiddenWord "${fw}"`);
  }
  assert.equal(pub.jjActive, true);

  // Channel 2 (Private): Clue Giver (s1) and Watchdog (s2) see card; Guesser teammate (s3) gets LOOK_UP with zero word leak
  const privGiver = dontSayIt.projectPrivate(state, 's1');
  const privWatchdog = dontSayIt.projectPrivate(state, 's2');
  const privGuesser = dontSayIt.projectPrivate(state, 's3');

  assert.equal(privGiver.screenMode, 'CLUE_GIVER');
  assert.equal(privGiver.card.targetWord, activeCard.targetWord);
  assert.equal(privWatchdog.screenMode, 'BUZZER');
  assert.equal(privWatchdog.card.targetWord, activeCard.targetWord);
  assert.equal(privGuesser.screenMode, 'LOOK_UP');
  assert.equal(privGuesser.card, undefined);
  assert.equal(JSON.stringify(privGuesser).includes(activeCard.targetWord), false);

  // Clue Giver scores CORRECT with JJ 2x active -> +200 pts to Team Gold
  state = dontSayIt.applyAction(state, { type: 'CORRECT', seatId: 's1' }, 3000);
  assert.equal(state.teams.team_a.score, 200);
  assert.equal(state.scores.s1, 200);
  assert.equal(state.scores.s3, 200);

  // Opposing Watchdog (s2) hits BUZZ -> +50 pts to Team Cobalt
  state = dontSayIt.applyAction(state, { type: 'BUZZ', seatId: 's2' }, 4000);
  assert.equal(state.teams.team_b.score, 50);

  // Active teammate (s3) cannot BUZZ
  const badBuzz = dontSayIt.applyAction(state, { type: 'BUZZ', seatId: 's3' }, 4100);
  assert.equal(badBuzz.teams.team_b.score, 50);

  // Clue Giver skips up to 3 times; 4th skip is blocked in adult_standard
  state = dontSayIt.applyAction(state, { type: 'SKIP', seatId: 's1' }, 5000);
  state = dontSayIt.applyAction(state, { type: 'SKIP', seatId: 's1' }, 5100);
  state = dontSayIt.applyAction(state, { type: 'SKIP', seatId: 's1' }, 5200);
  assert.equal(state.skipsUsed, 3);
  const blockedSkip = dontSayIt.applyAction(state, { type: 'SKIP', seatId: 's1' }, 5300);
  assert.equal(blockedSkip.skipsUsed, 3);

  // Timer expires -> TURN_SUMMARY reveals played cards
  state = dontSayIt.applyAction(state, { type: 'TIMER_EXPIRED' }, 62000);
  assert.equal(state.phase, 'TURN_SUMMARY');
  const summaryPub = dontSayIt.projectPublic(state);
  assert.equal(summaryPub.turnSummary.gotItCount, 1);
  assert.equal(summaryPub.turnSummary.buzzCount, 1);
  assert.equal(summaryPub.turnSummary.skipCount, 3);
  assert.equal(summaryPub.turnSummary.turnPoints, 200);

  // Advance to Turn 2 (Team Cobalt) — JJ resets to false, Team Cobalt still has JJ available
  state = dontSayIt.applyAction(state, { type: 'NEXT_TURN', isHost: true }, 65000);
  assert.equal(state.phase, 'TURN_READY');
  assert.equal(state.turnIndex, 1);
  assert.equal(state.jjActive, false);
  const turn2Pub = dontSayIt.projectPublic(state);
  assert.equal(turn2Pub.activeTeamId, 'team_b');
  assert.equal(turn2Pub.teams[0].jjAvailable, false);
  assert.equal(turn2Pub.teams[1].jjAvailable, true);
});

test('T8 Reducer: family_k5 allows unlimited skips and 2-player mode hides card from opposing guesser', () => {
  const pack = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
  let state = dontSayIt.createInitialState({
    seats: makeSeats(2),
    cards: pack.cards.slice(0, 10),
    tier: 'family_k5',
    totalRounds: 3,
    now: 1000,
  });
  state = dontSayIt.applyAction(state, { type: 'START_TURN', seatId: 's1' }, 2000);

  // In 2-player mode, s2 is guessing and must NOT see the card
  const privS2 = dontSayIt.projectPrivate(state, 's2');
  assert.equal(privS2.card, undefined);
  assert.equal(privS2.screenMode, 'LOOK_UP');

  // Unlimited skips in family_k5
  for (let i = 0; i < 5; i += 1) {
    state = dontSayIt.applyAction(state, { type: 'SKIP', seatId: 's1' }, 2500 + i * 100);
  }
  assert.equal(state.skipsUsed, 5);
});

test('T8 RoomManager Integration: creates dont_say_it room, runs full turn with 3-channel isolation & odd rounds', () => {
  const hostSock = makeMockSocket('host-1');
  const p1 = makeMockSocket('p-1');
  const p2 = makeMockSocket('p-2');
  const p3 = makeMockSocket('p-3');
  const ns = makeMockNamespace([hostSock, p1, p2, p3]);
  const rm = createRoomManager({ namespace: ns });

  const created = rm.createRoom({
    hostSocket: hostSock,
    hostUser: { id: 1, username: 'Host' },
    gameId: 'dont_say_it',
    tier: 'adult_standard',
    modifier: 'classic',
    totalRounds: 4, // Should normalize to odd 5
  });
  assert.equal(created.ok, true);
  assert.equal(created.room.gameId, 'dont_say_it');
  assert.equal(created.room.totalRounds, 5);

  const code = created.room.code;
  const j1 = rm.joinRoom({ socket: p1, roomCode: code, name: 'Alice', tier: 'adult_standard' });
  const j2 = rm.joinRoom({ socket: p2, roomCode: code, name: 'Bob', tier: 'adult_standard' });
  const j3 = rm.joinRoom({ socket: p3, roomCode: code, name: 'Cara', tier: 'adult_standard' });
  assert.equal(j1.ok && j2.ok && j3.ok, true);

  const started = rm.startGame({ socketId: hostSock.id, roomCode: code });
  assert.equal(started.ok, true);
  assert.equal(started.room.gameState.gameId, 'dont_say_it');
  assert.ok(started.room.gameState.cards.length >= 20, 'Deck should contain enough cards for multi-turn play');

  // Clue Giver (Alice = s1) starts turn & activates JJ 2x
  assert.equal(rm.applyPlayerAction({ socketId: p1.id, roomCode: code, action: { type: 'ACTIVATE_JJ' } }).ok, true);
  assert.equal(rm.applyPlayerAction({ socketId: p1.id, roomCode: code, action: { type: 'START_TURN' } }).ok, true);
  assert.equal(rm.applyPlayerAction({ socketId: p1.id, roomCode: code, action: { type: 'CORRECT' } }).ok, true);
  assert.equal(rm.applyPlayerAction({ socketId: p2.id, roomCode: code, action: { type: 'BUZZ' } }).ok, true);

  const pub = rm.buildPublicState(started.room);
  assert.equal(pub.game.teams[0].score, 200);
  assert.equal(pub.game.teams[1].score, 50);

  // Host ends turn and advances
  assert.equal(rm.applyHostAction({ socketId: hostSock.id, roomCode: code, action: { type: 'END_TURN' } }).ok, true);
  assert.equal(started.room.gameState.phase, 'TURN_SUMMARY');
  assert.equal(rm.applyHostAction({ socketId: hostSock.id, roomCode: code, action: { type: 'NEXT_TURN' } }).ok, true);
  assert.equal(started.room.gameState.phase, 'TURN_READY');
  assert.equal(started.room.gameState.turnIndex, 1);

  rm.deleteRoom(code);
});

test('T8 Review Regressions: spoofed isHost blocked, turn-end burns exposed card, and youth rooms never receive adult-only cards', () => {
  const hostSock = makeMockSocket('host-reg');
  const p1 = makeMockSocket('p-reg-1');
  const p2 = makeMockSocket('p-reg-2');
  const p3 = makeMockSocket('p-reg-3');
  const ns = makeMockNamespace([hostSock, p1, p2, p3]);
  const rm = createRoomManager({ namespace: ns });

  const created = rm.createRoom({
    hostSocket: hostSock,
    hostUser: { id: 2, username: 'YouthHost' },
    gameId: 'dont_say_it',
    tier: 'family_k5',
    modifier: 'classic',
    totalRounds: 3,
  });
  const code = created.room.code;
  rm.joinRoom({ socket: p1, roomCode: code, name: 'Kid1', tier: 'family_k5' });
  rm.joinRoom({ socket: p2, roomCode: code, name: 'Kid2', tier: 'family_k5' });
  rm.joinRoom({ socket: p3, roomCode: code, name: 'Kid3', tier: 'family_k5' });

  const started = rm.startGame({ socketId: hostSock.id, roomCode: code });
  assert.equal(started.ok, true);

  // Finding #3: Youth room must ONLY contain youth-tagged cards (never adult_hard / adult-only)
  for (const card of started.room.gameState.cards) {
    assert.ok(
      card.tiers.includes('family_k5') || card.tiers.includes('family_5_12'),
      `Adult-only card "${card.targetWord}" leaked into family_k5 room`
    );
  }

  // Start Turn 1 (p1 is Clue Giver; p2 is Watchdog; p3 is Guesser)
  rm.applyPlayerAction({ socketId: p1.id, roomCode: code, action: { type: 'START_TURN' } });
  const exposedCardId = started.room.gameState.cards[started.room.gameState.cardIndex].id;

  // Finding #1: Non-giver spoofing isHost: true cannot score CORRECT
  rm.applyPlayerAction({ socketId: p2.id, roomCode: code, action: { type: 'CORRECT', isHost: true } });
  assert.equal(started.room.gameState.teams.team_a.score, 0, 'Spoofed isHost: true on playerAction must be ignored');

  // Finding #2: Ending turn burns the exposed card so Turn 2 starts on a fresh card
  rm.applyHostAction({ socketId: hostSock.id, roomCode: code, action: { type: 'END_TURN' } });
  rm.applyHostAction({ socketId: hostSock.id, roomCode: code, action: { type: 'NEXT_TURN' } });
  rm.applyPlayerAction({ socketId: p2.id, roomCode: code, action: { type: 'START_TURN' } });
  const nextTurnCardId = started.room.gameState.cards[started.room.gameState.cardIndex].id;
  assert.notEqual(nextTurnCardId, exposedCardId, 'Next turn must not reuse the card exposed to Watchdogs at turn end');

  rm.deleteRoom(code);
});

test('T8 Brand & UI Contract: arcade HTML loads dontSayItRenderer with trademark-safe labels and zero inline scripts', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'arcade', 'index.html'), 'utf8');
  assert.ok(html.includes('value="dont_say_it"'), 'launchGameSelect must include dont_say_it option');
  assert.ok(html.includes("Don't Say It!"), 'UI must use trademark-safe title Don\'t Say It!');
  assert.ok(html.includes('/arcade/dontSayItRenderer.js'), 'index.html must load dontSayItRenderer.js');
  assert.equal(/\btaboo\b/i.test(html), false, 'User-facing HTML must never contain trademarked term Taboo');
  const scriptTags = html.match(/<script\b[^>]*>[\s\S]*?<\/script>/gi) || [];
  assert.ok(scriptTags.length >= 6, 'Expected external arcade script tags');
  for (const tag of scriptTags) {
    assert.ok(/\bsrc="/i.test(tag), `Inline script detected: ${tag}`);
    assert.equal(tag.replace(/<script\b[^>]*>|<\/script>/gi, '').trim(), '', `Non-empty script body detected: ${tag}`);
  }
});
