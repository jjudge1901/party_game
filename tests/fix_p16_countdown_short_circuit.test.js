'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const wyrRenderer = require('../public/arcade/wyrRenderer');

test('P16: renderCountdownBadge short-circuits redundant DOM writes when displayed second is unchanged', () => {
  let textWrites = 0;
  let classOps = 0;
  const classes = new Set(['hidden']);
  const el = {
    _text: '',
    get textContent() { return this._text; },
    set textContent(v) { textWrites += 1; this._text = v; },
    classList: {
      add(c) { classOps += 1; classes.add(c); },
      remove(c) { classOps += 1; classes.delete(c); },
      toggle(c, force) { classOps += 1; if (force) classes.add(c); else classes.delete(c); },
      contains(c) { return classes.has(c); },
    },
  };

  const endsAt = 20_000;
  // 4 ticks within the same second (remaining 9.9s -> 9.2s all display "⏱ 10s")
  wyrRenderer.renderCountdownBadge(el, endsAt, 10_100);
  wyrRenderer.renderCountdownBadge(el, endsAt, 10_350);
  wyrRenderer.renderCountdownBadge(el, endsAt, 10_600);
  wyrRenderer.renderCountdownBadge(el, endsAt, 10_850);

  assert.equal(el.textContent, '⏱ 10s');
  assert.equal(textWrites, 1, `Expected 1 textContent write for 4 same-second ticks, got ${textWrites}`);
  assert.ok(classOps <= 2, `Expected <= 2 classList ops for 4 same-second ticks, got ${classOps}`);
});
