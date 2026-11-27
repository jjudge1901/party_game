const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const scoring = require('../server/scoring');
const GameManager = require('../server/gameManager');

test('G19: scoring.getWedgeThreshold and getWedgeCount accept explicit totalRounds without shared global clobbering', () => {
  scoring.setTotalRounds(7);
  assert.equal(scoring.getWedgeThreshold(3), Math.round(500 * (3 / 7)));
  assert.equal(scoring.getWedgeThreshold(7), 500);
  // Passing explicit totalRounds must not mutate default 7-round threshold
  assert.equal(scoring.getWedgeThreshold(), 500);

  // 250 pts earns 1 wedge in a 3-round game (threshold 214) but 0 wedges in a 7-round game (threshold 500)
  assert.equal(scoring.getWedgeCount(250, 3), 1);
  assert.equal(scoring.getWedgeCount(250, 7), 0);

  // Two GameManager instances with different totalRounds must not interfere
  const gm3 = new GameManager({ emit() {} });
  const gm7 = new GameManager({ emit() {} });
  const p3 = { id: 'p3', emitted: [], emit(e, p) { this.emitted.push({ e, p }); } };
  const p7 = { id: 'p7', emitted: [], emit(e, p) { this.emitted.push({ e, p }); } };
  gm3.addPlayer(p3, 'Alice', '🦊');
  gm7.addPlayer(p7, 'Bob', '🚀');
  gm3.totalRounds = 3;
  gm7.totalRounds = 7;
  gm3.players.get('p3').score = 250;
  gm7.players.get('p7').score = 250;

  // Simulate gm7 having mutated any legacy global to 7 before gm3 ends its round
  scoring.setTotalRounds(7);
  gm3.questions = { rounds: [{ roundType: 'standard', category: 'geo', questions: [] }] };
  gm3.currentRound = 0;
  gm3.endRound();
  assert.equal(gm3.players.get('p3').pendingWedges, 1, '3-round GameManager must award wedge using its own totalRounds');
});

test('G19: questionGenerator derives question counts from roundTypes configs instead of duplicating literals', () => {
  const qgSrc = fs.readFileSync(path.join(__dirname, '..', 'server', 'questionGenerator.js'), 'utf8');
  assert.ok(qgSrc.includes('./roundTypes/'), 'questionGenerator.js should import roundTypes configs as single source of truth');
  assert.ok(!qgSrc.includes('blitz: 10'), 'questionGenerator.js should not hardcode duplicated round counts');
});
