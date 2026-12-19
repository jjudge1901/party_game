'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function extractFunction(src, fnName) {
  const start = src.indexOf(`function ${fnName}(`);
  assert.ok(start >= 0, `Could not locate function ${fnName}`);
  const openBrace = src.indexOf('{', start);
  let depth = 0;
  let end = -1;
  for (let i = openBrace; i < src.length; i += 1) {
    if (src[i] === '{') depth += 1;
    else if (src[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        end = i + 1;
        break;
      }
    }
  }
  assert.ok(end > openBrace, `Could not find closing brace for ${fnName}`);
  return src.slice(start, end);
}

test('X8-L: Wedge Wars host escapeHTML and player escapeHtml escape quotes, apostrophes, and angle brackets without DOM allocation', () => {
  const hostSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'host', 'host.js'), 'utf8');
  const playerSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'player', 'player.js'), 'utf8');

  const hostFnSrc = extractFunction(hostSrc, 'escapeHTML');
  const playerFnSrc = extractFunction(playerSrc, 'escapeHtml');

  let domCalls = 0;
  const fakeDocument = {
    createElement() {
      domCalls += 1;
      return {
        _t: '',
        set textContent(v) { this._t = String(v); },
        get innerHTML() {
          // Real browser div.innerHTML escapes &, <, > only — leaves " and ' unescaped
          return this._t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        },
      };
    },
  };

  const escapeHTML = vm.runInNewContext(`(${hostFnSrc})`, { document: fakeDocument, String });
  const escapeHtml = vm.runInNewContext(`(${playerFnSrc})`, { document: fakeDocument, String });

  const payload = `a"b'c<d>e&f`;
  const hostOut = escapeHTML(payload);
  const playerOut = escapeHtml(payload);

  assert.equal(hostOut, 'a&quot;b&#39;c&lt;d&gt;e&amp;f', `host.js escapeHTML must escape quotes and apostrophes (got: ${hostOut})`);
  assert.equal(playerOut, 'a&quot;b&#39;c&lt;d&gt;e&amp;f', `player.js escapeHtml must escape quotes and apostrophes (got: ${playerOut})`);
  assert.equal(escapeHTML(null), '');
  assert.equal(escapeHtml(undefined), '');
  assert.equal(domCalls, 0, `escapeHTML/escapeHtml must not allocate detached DOM elements (got ${domCalls} createElement calls)`);
});
