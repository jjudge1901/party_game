'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const GameManager = require('../server/gameManager');
const ImposterManager = require('../server/imposterManager');
const { EVENTS } = require('../public/shared/socket-helpers');

function makeSocket(id) {
  return { id, emitted: [], emit(event, data) { this.emitted.push({ event, data }); } };
}

test('Imposter G6: handleResume emits remainingSeconds and player.js resumes Imposter countdown timers', async (t) => {
  const broadcasts = [];
  const io = { emit(event, data) { broadcasts.push({ event, data }); } };
  const gm = new GameManager(io);
  gm.hostSocket = makeSocket('host');
  for (const name of ['Alice', 'Bob', 'Cara']) {
    gm.addPlayer(makeSocket('p-' + name), name, '🎮');
  }
  const im = new ImposterManager(io, gm);
  t.after(() => im.returnToLobby());

  await im.startGame({ wordsPerGame: 1, clueRoundsPerWord: 1, discussionSeconds: 60, useAI: false });
  im.startDiscussion();
  im.handlePause();
  broadcasts.length = 0;
  im.handleResume();

  const resumed = broadcasts.find((b) => b.event === EVENTS.GAME_RESUMED);
  assert.ok(resumed, 'GAME_RESUMED must emit');
  assert.ok(
    typeof resumed.data.remainingSeconds === 'number' && resumed.data.remainingSeconds > 0,
    `GAME_RESUMED must include positive remainingSeconds (got ${JSON.stringify(resumed.data)})`
  );

  const playerSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'player', 'player.js'), 'utf8');
  assert.ok(
    playerSrc.includes('startVisualTimerOnly(resumeSec)'),
    'player.js GAME_RESUMED must resume Imposter visual timer bars'
  );
});
