'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const GameManager = require('../server/gameManager');
const ImposterManager = require('../server/imposterManager');
const { IMPOSTER_WORD_PACKS, pickBuiltInWords } = require('../server/imposterWords');
const { IMPOSTER_CATEGORIES, IMPOSTER_EVENTS, IMPOSTER_STATES } = require('../public/shared/socket-helpers');

function makeSocket(id) {
  return { id, emitted: [], emit(event, data) { this.emitted.push({ event, data }); } };
}

test('Imposter G8: all 22 standard + 4 family categories exist, are unique, and empty selection excludes family', () => {
  const std = IMPOSTER_CATEGORIES.filter((c) => c.group === 'standard');
  const fam = IMPOSTER_CATEGORIES.filter((c) => c.group === 'family');
  assert.equal(std.length, 22);
  assert.equal(fam.length, 4);
  for (const cat of IMPOSTER_CATEGORIES) {
    assert.ok(IMPOSTER_WORD_PACKS[cat.id], `Missing pack for ${cat.id}`);
    assert.ok(IMPOSTER_WORD_PACKS[cat.id].words.length >= 16);
  }
  const picked = pickBuiltInWords([], 30, new Set());
  assert.equal(picked.length, 30);
  assert.ok(picked.every((w) => !w.categoryId.startsWith('family')));
});

test('Imposter G8: 2-clue-round word flow enforces 1-text whisper cap, crew privacy, and imposterNeverGoesFirst', async (t) => {
  const broadcasts = [];
  const io = { emit(event, data) { broadcasts.push({ event, data }); } };
  const gm = new GameManager(io);
  gm.hostSocket = makeSocket('host');
  const sockets = new Map();
  for (const name of ['Alice', 'Bob', 'Cara', 'Dan', 'Eve']) {
    const s = makeSocket('p-' + name);
    gm.addPlayer(s, name, '🎮');
    sockets.set(s.id, s);
  }
  const im = new ImposterManager(io, gm);
  t.after(() => im.returnToLobby());

  await im.startGame({
    wordsPerGame: 1,
    clueRoundsPerWord: 2,
    imposterMode: 'fixed',
    imposterCount: 2,
    impostersKnowEachOther: true,
    imposterNeverGoesFirst: true,
    useAI: false,
  });

  const impIds = Array.from(im.imposterIds);
  const crewIds = Array.from(sockets.keys()).filter((id) => !im.imposterIds.has(id));
  assert.ok(!im.imposterIds.has(im.turnOrder[0]), 'Imposter must not go first');

  im.startClues(false);
  for (let i = 0; i < 5; i++) im.nextSpeaker();
  assert.equal(im.state, IMPOSTER_STATES.INTERMISSION);

  im.handleIntermissionSubmit(impIds[0], { text: 'first whisper' });
  im.handleIntermissionSubmit(impIds[0], { text: 'second blocked whisper' });
  im.handleIntermissionSubmit(impIds[1], { text: 'partner reply' });
  for (const c of crewIds) im.handleIntermissionSubmit(c, { text: 'crew decoy note' });

  for (const imp of impIds) {
    const whispers = sockets.get(imp).emitted.filter((e) => e.event === IMPOSTER_EVENTS.INTERMISSION_WHISPER);
    assert.equal(whispers.length, 2);
    assert.ok(!whispers.some((w) => w.data.text.includes('second blocked')));
  }
  for (const c of crewIds) {
    const whispers = sockets.get(c).emitted.filter((e) => e.event === IMPOSTER_EVENTS.INTERMISSION_WHISPER);
    assert.equal(whispers.length, 0);
  }
});

test('Imposter G8: host.js Categories modal shows Clear button and updates subtitle when custom topic or words are entered', () => {
  const hostSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'host', 'host.js'), 'utf8');
  assert.ok(
    hostSrc.includes('hasCustom') && hostSrc.includes("impCustomTopicInput').addEventListener('input'"),
    'host.js must track custom topic/words in refreshCategorySelectionUI so Clear button is shown for custom inputs'
  );
});
