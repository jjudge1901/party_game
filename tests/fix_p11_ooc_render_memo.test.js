'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const oocRenderer = require('../public/arcade/oocRenderer');
const { escapeHtml } = require('../public/shared/arcade-config');

test('P11: OocRenderer.renderOocPhone avoids rebuilding oocCardList.innerHTML when hand IDs are unchanged', () => {
  let innerHtmlWrites = 0;
  const mockButtons = [
    { dataset: { oocCard: 'c1' }, classes: new Set(), classList: { toggle(c, f) { f ? mockButtons[0].classes.add(c) : mockButtons[0].classes.delete(c); } }, badgeEl: { textContent: '', classes: new Set(), classList: { toggle(c, f) { f ? mockButtons[0].badgeEl.classes.add(c) : mockButtons[0].badgeEl.classes.delete(c); } } }, querySelector() { return mockButtons[0].badgeEl; } },
    { dataset: { oocCard: 'c2' }, classes: new Set(), classList: { toggle(c, f) { f ? mockButtons[1].classes.add(c) : mockButtons[1].classes.delete(c); } }, badgeEl: { textContent: '', classes: new Set(), classList: { toggle(c, f) { f ? mockButtons[1].badgeEl.classes.add(c) : mockButtons[1].badgeEl.classes.delete(c); } } }, querySelector() { return mockButtons[1].badgeEl; } },
  ];

  const cardList = {
    dataset: {},
    _html: '',
    get innerHTML() { return this._html; },
    set innerHTML(v) { innerHtmlWrites += 1; this._html = v; },
    querySelectorAll() { return mockButtons; },
  };
  const submitBtn = { textContent: '', disabled: true, classList: { remove() {}, add() {}, toggle() {} } };

  const priv = {
    screenMode: 'INPUT',
    pickCount: 1,
    instruction: 'Pick 1 card',
    promptText: 'Prompt ___',
    hand: [{ id: 'c1', text: 'Card 1' }, { id: 'c2', text: 'Card 2' }],
  };

  // First render builds HTML once
  oocRenderer.renderOocPhone({ pub: { topology: 'living_room' }, priv, seatId: 's1', selectedCardIds: [], escapeHtml, els: { oocCardList: cardList, oocSubmitBtn: submitBtn } });
  assert.equal(innerHtmlWrites, 1);

  // Second render with same hand + card selected must NOT rewrite innerHTML
  oocRenderer.renderOocPhone({ pub: { topology: 'living_room' }, priv, seatId: 's1', selectedCardIds: ['c1'], escapeHtml, els: { oocCardList: cardList, oocSubmitBtn: submitBtn } });
  assert.equal(innerHtmlWrites, 1, 'Card tap with unchanged hand must update selection in place without rewriting innerHTML');
  assert.equal(mockButtons[0].classes.has('selected'), true);
  assert.equal(mockButtons[0].badgeEl.textContent, '#1');
  assert.equal(mockButtons[1].classes.has('selected'), false);
});
