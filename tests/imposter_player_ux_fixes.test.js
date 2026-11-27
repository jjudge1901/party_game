'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const GameManager = require('../server/gameManager');
const ImposterManager = require('../server/imposterManager');
const { EVENTS, IMPOSTER_EVENTS, IMPOSTER_STATES } = require('../public/shared/socket-helpers');

function makeSocket(id) {
  return { id, emitted: [], emit(event, data) { this.emitted.push({ event, data }); } };
}

function makeHarness(names = ['Alice', 'Bob', 'Cara', 'Dan']) {
  const broadcasts = [];
  const io = { emit(event, data) { broadcasts.push({ event, data }); } };
  const gm = new GameManager(io);
  gm.hostSocket = makeSocket('host');
  const sockets = new Map();
  for (const name of names) {
    const s = makeSocket('p-' + name);
    gm.addPlayer(s, name, '🎮');
    sockets.set(s.id, s);
  }
  const im = new ImposterManager(io, gm);
  return { io, broadcasts, gm, im, sockets };
}

test('Imposter UX #1: brief phone sleep disconnect preserves sole Imposter and restores full state on reconnect', async (t) => {
  const { gm, im } = makeHarness(['Alice', 'Bob', 'Cara', 'Dan']);
  t.after(() => im.returnToLobby());

  await im.startGame({ wordsPerGame: 2, clueRoundsPerWord: 1, imposterMode: 'fixed', imposterCount: 1, useAI: false });
  im.startClues(false);

  const soleImpId = Array.from(im.imposterIds)[0];
  const impName = gm.players.get(soleImpId).name;

  // Simulate phone screen sleep with grace window
  gm.removePlayer(soleImpId, true);
  im.handlePlayerDisconnect(soleImpId, { graceMs: 10000 });

  assert.equal(im.state, IMPOSTER_STATES.CLUES, 'Round must NOT abort during reconnect grace window');
  assert.equal(gm.players.has(soleImpId), true, 'Soft-disconnected player must remain in players map');

  // Phone wakes up with a brand-new socket id
  const newSock = makeSocket('p-reconnected-imp');
  const ok = im.reconnectPlayer(newSock, impName, soleImpId);
  assert.equal(ok, true, 'reconnectPlayer must succeed');
  assert.equal(im.imposterIds.has('p-reconnected-imp'), true, 'Imposter ID must rebind to new socket');
  assert.equal(im.imposterIds.has(soleImpId), false, 'Old socket ID must be removed from imposterIds');
  assert.equal(im.turnOrder.includes('p-reconnected-imp'), true, 'turnOrder must rebind to new socket');

  const events = newSock.emitted.map((e) => e.event);
  assert.ok(events.includes(EVENTS.JOIN_SUCCESS), 'Must emit JOIN_SUCCESS');
  assert.ok(events.includes(IMPOSTER_EVENTS.ROLE_REVEAL), 'Must restore private role for Peek drawer');
  assert.ok(events.includes(IMPOSTER_EVENTS.CLUE_TURN), 'Must restore active CLUE_TURN screen');
});

test('Imposter UX #2: host TV refresh mid-game recovers active screen via syncHostState', async (t) => {
  const { gm, im } = makeHarness(['Alice', 'Bob', 'Cara', 'Dan']);
  t.after(() => im.returnToLobby());

  await im.startGame({ wordsPerGame: 2, clueRoundsPerWord: 1, imposterMode: 'fixed', imposterCount: 1, useAI: false });
  im.startClues(false);
  im.startDiscussion();

  const refreshedHost = makeSocket('host-refreshed');
  gm.hostSocket = refreshedHost;
  im.syncHostState(refreshedHost);

  const discEvent = refreshedHost.emitted.find((e) => e.event === IMPOSTER_EVENTS.DISCUSSION);
  assert.ok(discEvent, 'Refreshed host socket must receive active DISCUSSION payload');
  assert.equal(discEvent.data.players.length, 4);
});

test('Imposter UX #3: scoped advance(fromState) refuses to skip mismatched next screen', async (t) => {
  const { im } = makeHarness(['Alice', 'Bob', 'Cara', 'Dan']);
  t.after(() => im.returnToLobby());

  await im.startGame({ wordsPerGame: 1, clueRoundsPerWord: 1, imposterMode: 'fixed', imposterCount: 1, lastChanceGuess: true, useAI: false });
  const impId = Array.from(im.imposterIds)[0];
  const crewIds = Array.from(im.players.keys()).filter((id) => id !== impId);

  im.startVoting();
  for (const cid of crewIds) im.handlePlayerVote(cid, impId);
  im.resolveVotes();
  assert.equal(im.state, IMPOSTER_STATES.VOTE_REVEAL);

  // Transition into IMPOSTER_GUESS
  im.advance(IMPOSTER_STATES.VOTE_REVEAL);
  assert.equal(im.state, IMPOSTER_STATES.IMPOSTER_GUESS);

  // Stale SPACE press from VOTE_REVEAL arriving right after transition must NOT skip IMPOSTER_GUESS
  im.advance(IMPOSTER_STATES.VOTE_REVEAL);
  assert.equal(im.state, IMPOSTER_STATES.IMPOSTER_GUESS, 'Stale fromState must be ignored');
});

test('Imposter UX #5: player can change their vote while voting is still open', async (t) => {
  const { im } = makeHarness(['Alice', 'Bob', 'Cara', 'Dan']);
  t.after(() => im.returnToLobby());

  await im.startGame({ wordsPerGame: 1, clueRoundsPerWord: 1, imposterMode: 'fixed', imposterCount: 1, useAI: false });
  const ids = Array.from(im.players.keys());
  im.startVoting();

  im.handlePlayerVote(ids[0], ids[1]);
  assert.equal(im.votes.get(ids[0]), ids[1]);

  // Change vote to ids[2] before everyone has voted
  im.handlePlayerVote(ids[0], ids[2]);
  assert.equal(im.votes.get(ids[0]), ids[2], 'Player must be able to update their vote before voting closes');
});

test('Imposter UX #4/#6/#7/#8/#9/#10/#11: player and host UI include peek-before-ready, vote confirm, shared peek dock, local notes, and TV error toast', () => {
  const playerHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'player', 'index.html'), 'utf8');
  const playerJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'player', 'player.js'), 'utf8');
  const hostHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'host', 'index.html'), 'utf8');
  const hostJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'host', 'host.js'), 'utf8');

  assert.ok(playerHtml.includes('id="phoneToast"'), 'Player HTML must have floating phoneToast');
  assert.ok(playerHtml.includes('id="impGlobalPeek"'), 'Player HTML must have shared impGlobalPeek dock');
  assert.ok(playerHtml.includes('id="impVoteConfirmBtn"'), 'Player HTML must have vote confirmation button');
  assert.ok(playerHtml.includes('id="impVoteChangeBtn"'), 'Player HTML must have change vote button');
  assert.ok(playerHtml.includes('id="joinTitleAccent"'), 'Player join title must be dynamically brandable');

  assert.ok(playerJs.includes('impHasPeeked'), 'player.js must enforce peeking before Ready');
  assert.ok(playerJs.includes('impNotes'), 'player.js must persist Crew suspicion notes locally');
  assert.ok(playerJs.includes('impUnreadWhispers'), 'player.js must track unread whispers badge');
  assert.ok(playerJs.includes('hideWedges: true'), 'Imposter game over must hide Wedge Wars dots');

  assert.ok(hostHtml.includes('id="hostToast"'), 'Host HTML must have visible TV error toast');
  assert.ok(hostHtml.includes('id="impVoteRevealBar"'), 'Host HTML must have Vote Reveal countdown bar');
  assert.ok(hostJs.includes('imp-override-btn--active'), 'host.js must highlight active override verdict');
  assert.ok(hostJs.includes("data.subtitle || 'Wedge Wars Champion'"), 'host.js must reset winner subtitle for Wedge Wars');
});
