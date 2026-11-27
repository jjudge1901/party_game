'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const GameManager = require('../server/gameManager');
const { EVENTS, GAME_STATES } = require('../public/shared/socket-helpers');

function createMockSocket(id) {
  return { id, emitted: [], emit(event, data) { this.emitted.push({ event, data }); } };
}

test('G16: disconnecting the active Grab Bag player immediately advances turn to next connected player', (t) => {
  const host = createMockSocket('host');
  const p1 = createMockSocket('p1');
  const p2 = createMockSocket('p2');
  const io = {
    emit(event, data) {
      [host, p1, p2].forEach(s => s.emit(event, data));
    },
  };
  const gm = new GameManager(io);
  t.after(() => { gm._clearTimer(); gm._clearStealWindow(); });

  gm.hostSocket = host;
  gm.addPlayer(p1, 'Alice', '🎮');
  gm.addPlayer(p2, 'Bob', '🦊');
  gm.questions = {
    rounds: [{
      roundType: 'grabBag',
      category: 'sci',
      questions: [{
        question: 'Fruits?',
        allOptions: Array.from({ length: 16 }, (_, i) => `Opt${i}`),
        correctIndices: [0, 2, 4, 6, 8, 10, 12, 14],
        category: 'Science & Nature',
      }],
    }],
  };
  gm.totalRounds = 1;
  gm.currentRound = 0;
  gm.currentQuestionIndex = 0;

  gm.startQuestion();
  const activeId = gm.grabBagState.turnOrder[gm.grabBagState.currentTurn];
  const otherId = activeId === 'p1' ? 'p2' : 'p1';

  // Active player disconnects mid-turn
  gm.removePlayer(activeId);

  assert.ok(gm.grabBagState, 'Grab Bag should continue for remaining connected player');
  assert.equal(
    gm.grabBagState.turnOrder[gm.grabBagState.currentTurn],
    otherId,
    'turn must immediately advance away from disconnected player'
  );
});

test('G16: endRound and GAME_WEDGE_AWARDED report hasPendingWedges so host waits for wedge picks', (t) => {
  const host = createMockSocket('host');
  const p1 = createMockSocket('p1');
  const io = { emit(event, data) { host.emit(event, data); p1.emit(event, data); } };
  const gm = new GameManager(io);
  t.after(() => { gm._clearTimer(); gm._clearStealWindow(); });

  gm.hostSocket = host;
  gm.addPlayer(p1, 'Alice', '🎮');
  gm.questions = {
    rounds: [{
      roundType: 'standard',
      category: 'geo',
      questions: [{ question: 'Q?', options: ['A', 'B', 'C', 'D'], correctIndex: 0, category: 'Geography' }],
    }],
  };
  gm.totalRounds = 3;
  gm.currentRound = 0;
  gm.players.get('p1').score = 600; // earns wedge(s)

  host.emitted.length = 0;
  gm.endRound();

  const rr = host.emitted.find(e => e.event === EVENTS.GAME_ROUND_RESULTS);
  assert.equal(rr.data.hasPendingWedges, true, 'endRound payload must indicate hasPendingWedges=true');

  const hostSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'host', 'host.js'), 'utf8');
  assert.ok(hostSrc.includes('hasPendingWedges'), 'host.js must check hasPendingWedges before auto-advancing roundResults');
});
