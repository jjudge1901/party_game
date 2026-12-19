'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const arcadeConfig = require('../public/shared/arcade-config');
const wouldYouRather = require('../public/shared/games/wouldYouRather');
const { createRoomManager } = require('../server/engine/roomManager');
const { createArcadeDb } = require('../server/db');

test('S8: dead Arcade exports, fields, imports, and unused profile stat columns are removed without breaking room/game/profile flows', () => {
  // Dead exports removed from arcade-config.js
  assert.equal('ARCADE_GAMES' in arcadeConfig, false, 'Dead ARCADE_GAMES export must be removed');
  assert.equal('RETURN_LOBBY' in arcadeConfig.ARCADE_EVENTS, false, 'Unused ARCADE_EVENTS.RETURN_LOBBY must be removed');
  assert.equal('LEAVE_ROOM' in arcadeConfig.ARCADE_EVENTS, false, 'Unused ARCADE_EVENTS.LEAVE_ROOM must be removed');

  // Unused imports and dead fields removed from roomManager.js
  const rmSrc = fs.readFileSync(path.join(__dirname, '..', 'server', 'engine', 'roomManager.js'), 'utf8');
  assert.equal(rmSrc.includes('KNOWLEDGE_TIERS'), false, 'Unused KNOWLEDGE_TIERS import must be removed from roomManager.js');
  assert.equal(rmSrc.includes('CONTENT_MODIFIERS'), false, 'Unused CONTENT_MODIFIERS import must be removed from roomManager.js');
  assert.equal(rmSrc.includes('TOPOLOGIES'), false, 'Unused TOPOLOGIES import must be removed from roomManager.js');
  assert.equal(rmSrc.includes('isHostController'), false, 'Never-set seat.isHostController must be removed from roomManager.js');
  assert.equal(rmSrc.includes('room.timer'), false, 'Never-set room.timer must be removed from roomManager.js');

  // Characterization: roomManager create/join/start/vote still works cleanly
  const sockets = new Map();
  const makeSock = (id) => {
    const s = { id, emitted: [], emit(ev, p) { this.emitted.push({ ev, p }); } };
    sockets.set(id, s);
    return s;
  };
  const rm = createRoomManager({ namespace: { sockets } });
  assert.equal('listActiveRoomsForHost' in rm, false, 'Zero-caller listActiveRoomsForHost must be removed');

  const host = makeSock('s8-host');
  const p1 = makeSock('s8-p1');
  const p2 = makeSock('s8-p2');
  const created = rm.createRoom({ hostSocket: host, hostUser: { id: 1, username: 'Host' } });
  assert.equal(created.ok, true);
  assert.equal('timer' in created.room, false);

  const j1 = rm.joinRoom({ socket: p1, roomCode: created.room.code, name: 'Alice' });
  const j2 = rm.joinRoom({ socket: p2, roomCode: created.room.code, name: 'Bob' });
  assert.equal(j1.ok && j2.ok, true);
  assert.equal('isHostController' in j1.seat, false);

  assert.equal(rm.startGame({ socketId: host.id, roomCode: created.room.code }).ok, true);
  const pub = rm.buildPublicState(created.room);
  assert.equal('phaseEndsAt' in pub.game, false, 'Dead unenforced phaseEndsAt must be removed from wouldYouRather');

  // Characterization: WYR vote -> reveal -> next works cleanly
  const wyrState = wouldYouRather.createInitialState({
    seats: [{ seatId: 'a', name: 'Alice' }, { seatId: 'b', name: 'Bob' }],
    prompts: [{ id: 'p1', optionA: 'Cat', optionB: 'Dog' }],
    totalRounds: 1,
  });
  const afterA = wouldYouRather.applyAction(wyrState, { type: 'VOTE', seatId: 'a', choice: 'A' });
  const afterB = wouldYouRather.applyAction(afterA, { type: 'VOTE', seatId: 'b', choice: 'B' });
  assert.equal(afterB.phase, 'REVEAL_DEBATE');
  const ended = wouldYouRather.applyAction(afterB, { type: 'NEXT_ROUND' });
  assert.equal(ended.phase, 'GAME_OVER');

  // Profiles table drops unused stat columns from schema & queries
  const db = createArcadeDb(':memory:');
  try {
    const h = db.createHost('s8host', 'scrypt$salt$hash');
    const prof = db.createProfile(h.id, { displayName: 'Maya', emoji: '🦊', defaultTier: 'family_k5' });
    assert.equal(prof.display_name, 'Maya');
    assert.equal('games_played' in prof, false, 'Unused games_played column must be removed from profile queries');
    assert.equal('wins' in prof, false, 'Unused wins column must be removed from profile queries');
    assert.equal('total_points' in prof, false, 'Unused total_points column must be removed from profile queries');
  } finally {
    db.close();
  }
});

test('S9: single-sources shuffleArray, getSocketById, demo event constants, and removes redundant sanitizeTier check', () => {
  const demoSandbox = require('../server/engine/demoSandbox');
  const roomManagerMod = require('../server/engine/roomManager');

  // 1. Single-source shuffleArray in arcade-config.js, reused by roomManager & carOfflineRunner
  assert.equal(typeof arcadeConfig.shuffleArray, 'function', 'arcade-config.js must export shared shuffleArray');
  const input = [1, 2, 3, 4, 5];
  const shuffled = arcadeConfig.shuffleArray(input);
  assert.deepEqual(input, [1, 2, 3, 4, 5], 'shuffleArray must not mutate input');
  assert.deepEqual(shuffled.slice().sort((a, b) => a - b), input, 'shuffleArray must preserve elements');

  const rmSrc = fs.readFileSync(path.join(__dirname, '..', 'server', 'engine', 'roomManager.js'), 'utf8');
  const carSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'arcade', 'carOfflineRunner.js'), 'utf8');
  assert.equal(rmSrc.includes('function shuffleArray'), false, 'roomManager.js must reuse shared shuffleArray');
  assert.equal(carSrc.includes('function shuffle('), false, 'carOfflineRunner.js must reuse shared shuffleArray');

  // 2. Single-source getSocketById shared between roomManager and demoSandbox
  assert.equal(typeof roomManagerMod.getSocketById, 'function', 'roomManager must export shared getSocketById');
  const demoSandboxSrc = fs.readFileSync(path.join(__dirname, '..', 'server', 'engine', 'demoSandbox.js'), 'utf8');
  assert.equal(demoSandboxSrc.includes('function getSocketById'), false, 'demoSandbox.js must not duplicate getSocketById');

  // 3. Single-source demo events in ARCADE_EVENTS, used by demo.js and demoSandbox.js
  assert.equal(arcadeConfig.ARCADE_EVENTS.START_DEMO, 'arcade:startDemo');
  assert.equal(arcadeConfig.ARCADE_EVENTS.INSPECTOR_EVENT, 'arcade:inspectorEvent');
  assert.equal(demoSandbox.START_DEMO_EVENT, arcadeConfig.ARCADE_EVENTS.START_DEMO);
  assert.equal(demoSandbox.INSPECTOR_EVENT, arcadeConfig.ARCADE_EVENTS.INSPECTOR_EVENT);
  const demoJsSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'arcade', 'demo.js'), 'utf8');
  assert.equal(demoJsSrc.includes("'arcade:startDemo'"), false, 'demo.js must use ARCADE_EVENTS.START_DEMO');
  assert.equal(demoJsSrc.includes("'arcade:inspectorEvent'"), false, 'demo.js must use ARCADE_EVENTS.INSPECTOR_EVENT');

  // 4. No redundant KNOWLEDGE_TIERS check around sanitizeTier in arcadeRoutes.js
  const routesSrc = fs.readFileSync(path.join(__dirname, '..', 'server', 'routes', 'arcadeRoutes.js'), 'utf8');
  assert.equal(routesSrc.includes('KNOWLEDGE_TIERS'), false, 'arcadeRoutes.js must not duplicate sanitizeTier check with KNOWLEDGE_TIERS');
});
