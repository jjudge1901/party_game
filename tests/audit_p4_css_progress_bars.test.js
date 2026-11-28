const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('P4: renderRoundIntro and startAutoAdvance animate progress bars with a single CSS transition instead of 20Hz setInterval', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'host', 'host.js'), 'utf8');

  const introStart = src.indexOf('function renderRoundIntro(');
  const introEnd = src.indexOf('function setQuestionStatusBanner(', introStart);
  const introBlock = src.slice(introStart, introEnd);
  assert.equal(introBlock.includes('setInterval('), false, 'renderRoundIntro must not poll with 20Hz setInterval');
  assert.ok(introBlock.includes("transition = 'width '"), 'renderRoundIntro must use single CSS width transition');

  const advStart = src.indexOf('function startAutoAdvance(');
  const advEnd = src.indexOf('function advanceFromServer(', advStart);
  const advBlock = src.slice(advStart, advEnd);
  assert.equal(advBlock.includes('setInterval('), false, 'startAutoAdvance must not poll with 20Hz setInterval');
  assert.ok(advBlock.includes("transition = 'width '"), 'startAutoAdvance must use single CSS width transition');
});
