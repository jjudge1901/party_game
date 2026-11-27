const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('G23: createWedgePie defines #wedgeGlow once instead of duplicating SVG IDs per pie, and common.css avoids external font @import', () => {
  const hostSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'host', 'host.js'), 'utf8');
  const pieFn = hostSrc.match(/function createWedgePie\([\s\S]*?\n  \}/);
  assert.ok(pieFn, 'createWedgePie must exist in host.js');
  assert.ok(!pieFn[0].includes("filter.setAttribute('id', 'wedgeGlow')"), 'createWedgePie must not inject duplicate id="wedgeGlow" per pie');
  assert.ok(hostSrc.includes("document.getElementById('wedgeGlow')"), 'host.js must guard #wedgeGlow injection so only one filter exists in DOM');

  const commonCss = fs.readFileSync(path.join(__dirname, '..', 'public', 'shared', 'common.css'), 'utf8');
  assert.ok(!commonCss.includes('fonts.googleapis.com'), 'common.css must not block LAN rendering with external Google Fonts @import');
});
