'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const bbRenderer = require('../public/arcade/buzzerBlitzRenderer');

function makeEl() {
  let html = '';
  let writes = 0;
  return {
    dataset: {},
    style: { setProperty() {} },
    classList: { toggle() {}, add() {}, remove() {} },
    textContent: '',
    get innerHTML() { return html; },
    set innerHTML(val) { writes += 1; html = val; },
    getWrites: () => writes,
  };
}

test('P4: BuzzerBlitzRenderer skips redundant gridWrap and scoreboard innerHTML rebuilds on unchanged state', () => {
  const gridWrap = makeEl();
  const scoreboard = makeEl();
  const pub = {
    game: {
      gameId: 'jeopardy',
      phase: 'BOARD_SELECT',
      boardTitle: 'Test Board',
      cluesPlayed: 0,
      clueLimit: 4,
      categories: [
        { index: 0, name: 'Animals', clues: [{ id: 'c1', categoryIndex: 0, clueIndex: 0, value: 100, used: false }] },
      ],
      leaderboard: [{ seatId: 's1', name: 'Maya', emoji: '🦊', score: 0 }],
      controlSeat: { seatId: 's1', name: 'Maya', emoji: '🦊' },
      buzzedSeat: null,
    },
  };
  const els = { gridWrap, scoreboard, clueStage: makeEl() };
  const escapeHtml = (s) => String(s);

  bbRenderer.renderHostBoard({ pub, mc: null, els, escapeHtml });
  bbRenderer.renderHostBoard({ pub, mc: { game: {} }, els, escapeHtml });

  assert.equal(gridWrap.getWrites(), 1, 'gridWrap.innerHTML must not be rebuilt when grid state is unchanged');
  assert.equal(scoreboard.getWrites(), 1, 'scoreboard.innerHTML must not be rebuilt when scores are unchanged');
});
