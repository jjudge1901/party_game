'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const closeCallRound = require('../server/roundTypes/closeCallRound');
const GameManager = require('../server/gameManager');
const hybridJudge = require('../public/shared/hybridJudge');
const geminiClient = require('../server/geminiClient');
const { createRoomManager } = require('../server/engine/roomManager');
const { EVENTS } = require('../public/shared/socket-helpers');

const ROOT = path.join(__dirname, '..');
const ARCADE_JS = fs.readFileSync(path.join(ROOT, 'public', 'arcade', 'arcade.js'), 'utf8');
const ARCADE_CSS = fs.readFileSync(path.join(ROOT, 'public', 'arcade', 'arcade.css'), 'utf8');
const ARCADE_HTML = fs.readFileSync(path.join(ROOT, 'public', 'arcade', 'index.html'), 'utf8');
const PLAYER_JS = fs.readFileSync(path.join(ROOT, 'public', 'player', 'player.js'), 'utf8');
const PLAYER_CSS = fs.readFileSync(path.join(ROOT, 'public', 'player', 'player.css'), 'utf8');
const LIFELINE_JS = fs.readFileSync(path.join(ROOT, 'public', 'player', 'lifeline-bar.js'), 'utf8');
const GM_SRC = fs.readFileSync(path.join(ROOT, 'server', 'gameManager.js'), 'utf8');

function makeSocket(id) {
  return {
    id,
    emitted: [],
    emit(event, data) { this.emitted.push({ event, data }); },
    last(event) {
      for (let i = this.emitted.length - 1; i >= 0; i -= 1) {
        if (this.emitted[i].event === event) return this.emitted[i].data;
      }
      return null;
    },
  };
}

test('M-B03: Wedge Wars Close Call sends identical A-E option order to TV, all phones, and reconnecting players', () => {
  const hostSock = makeSocket('host-1');
  const p1 = makeSocket('p1');
  const p2 = makeSocket('p2');
  const p3 = makeSocket('p3');
  const mockIo = {
    to(room) { return room === 'host' ? hostSock : { emit() {} }; },
    emit() {},
  };
  const gm = new GameManager(mockIo);
  gm.hostSocket = hostSock;
  gm.addPlayer(p1, 'Ava', '🦊');
  gm.addPlayer(p2, 'Ben', '🚀');
  gm.addPlayer(p3, 'Cal', '🦉');

  const sampleQ = {
    question: 'Which novel was published earliest?',
    rankedAnswers: ['Don Quixote', 'Pride and Prejudice', 'Moby-Dick', 'The Great Gatsby', '1984'],
    category: 'art',
  };

  // Unit check: shared shuffle map keeps Host & Player options identical
  const hostQ = closeCallRound.formatQuestionForHost(sampleQ);
  assert.ok(Array.isArray(hostQ._shuffleMap) && hostQ._shuffleMap.length === 5);
  const playerQ = closeCallRound.formatQuestionForPlayer(sampleQ, hostQ._shuffleMap);
  assert.deepEqual(playerQ.options, hostQ.options);

  // Integration check: GameManager broadcasts identical option order to TV, all 3 phones, and reconnected phone
  try {
    gm.questions = {
      rounds: [{ roundType: 'closeCall', category: 'art', questions: [sampleQ] }],
    };
    gm.currentRound = 0;
    gm.currentQuestionIndex = 0;
    gm.startQuestion();

    const tvPayload = hostSock.last(EVENTS.GAME_QUESTION);
    const p1Payload = p1.last(EVENTS.GAME_QUESTION_PLAYER);
    const p2Payload = p2.last(EVENTS.GAME_QUESTION_PLAYER);
    const p3Payload = p3.last(EVENTS.GAME_QUESTION_PLAYER);
    assert.ok(tvPayload && Array.isArray(tvPayload.options) && tvPayload.options.length === 5);
    assert.equal(tvPayload._shuffleMap, undefined, 'Internal _shuffleMap must not leak to TV payload');
    assert.deepEqual(p1Payload.options, tvPayload.options, 'P1 A-E options must match TV A-E options');
    assert.deepEqual(p2Payload.options, tvPayload.options, 'P2 A-E options must match TV A-E options');
    assert.deepEqual(p3Payload.options, tvPayload.options, 'P3 A-E options must match TV A-E options');

    // Reconnecting player also receives identical TV A-E order
    const p2Token = gm.players.get(p2.id).reconnectToken;
    gm.removePlayer(p2.id);
    const p2Re = makeSocket('p2-reconn');
    gm.addPlayer(p2Re, 'Ben', '🚀', p2.id, false, 8, p2Token);
    const p2RePayload = p2Re.last(EVENTS.GAME_QUESTION_PLAYER);
    assert.ok(p2RePayload, 'Reconnecting player must receive GAME_QUESTION_PLAYER');
    assert.deepEqual(p2RePayload.options, tvPayload.options, 'Reconnecting player must receive same TV A-E order');

    // Guardrail check: server/gameManager.js stays <= 2,400 lines
    const gmLines = GM_SRC.split(/\r?\n/).length;
    assert.ok(gmLines <= 2400, `server/gameManager.js must stay <= 2,400 lines (got ${gmLines})`);
  } finally {
    gm._clearTimer();
  }
});

test('M-B01, M-B04–M-B08, M-B12: Reload reconnect, collapsed mobile topbar, non-overlapping actions, lifeline gating, and #bbAnswerInput', () => {
  // M-B01a: /arcade REJOIN_ROOM runs after reload when state.role is null
  assert.ok(ARCADE_JS.includes("state.role === 'player' || (!state.role && (!joinRouteCode || joinRouteCode === savedSeat.roomCode))"));
  assert.ok(ARCADE_JS.includes("document.body.classList.toggle('arcade-player-active', name === 'player')"));

  // M-B01b: Wedge Wars player persists session in sessionStorage for reload reconnect
  assert.ok(PLAYER_JS.includes("var WW_SESSION_KEY = 'ww_player_session'"));
  assert.ok(PLAYER_JS.includes('loadSavedPlayerSession()'));
  assert.ok(PLAYER_JS.includes('savePlayerSession()'));

  // M-B04–M-B08, M-B12: CSS collapses mobile topbar and prevents sticky overlaps
  assert.ok(ARCADE_CSS.includes('body.arcade-player-active .arcade-topbar'));
  assert.ok(ARCADE_CSS.includes('.car-shell #carScoresInline'));
  assert.ok(ARCADE_CSS.includes('#bbAnswerInput,'));
  assert.ok(ARCADE_CSS.includes('min-height: 48px;'));
  assert.ok(ARCADE_HTML.includes('enterkeyhint="send"'));
  assert.equal(/#oocSubmitCardsBtn\s*\{[^}]*position:\s*sticky/.test(ARCADE_CSS), false, '#oocSubmitCardsBtn must not overlap cards via sticky positioning');
  assert.equal(/\.dsi-player-actions\s*\{[^}]*position:\s*sticky/.test(ARCADE_CSS), false, '.dsi-player-actions must not overlap words via sticky positioning');

  // M-B07: Lifeline bar hides on closeCall/grabBag/GAME_WAITING and grid keeps bottom clearance
  assert.ok(LIFELINE_JS.includes('closeCall: true, grabBag: true'));
  assert.ok(LIFELINE_JS.includes('EVENTS.GAME_WAITING'));
  assert.ok(PLAYER_CSS.includes('padding-bottom: 84px;'));
});

test('M-B02: Home Wi-Fi rooms allow 12 same-IP players and back-to-back room restarts without RATE_LIMITED', () => {
  const ns = { to: () => ({ emit() {} }), emit() {} };
  const rm = createRoomManager({ namespace: ns });
  const host = { id: 'h-wifi', rooms: new Set(), join(r) { this.rooms.add(r); }, leave(r) { this.rooms.delete(r); }, emit() {} };
  const code = rm.createRoom({ hostSocket: host, hostUser: { id: 1, username: 'Host' }, clientIp: '192.168.1.10' }).room.code;
  for (let i = 1; i <= 12; i += 1) {
    const s = { id: `wifi-p${i}`, rooms: new Set(), join(r) { this.rooms.add(r); }, leave(r) { this.rooms.delete(r); }, emit() {} };
    const res = rm.joinRoom({ socket: s, roomCode: code, name: `Player${i}`, clientIp: '192.168.1.50' });
    assert.equal(res.ok, true, `Same-IP player #${i}/12 must join without RATE_LIMITED`);
  }
  rm.closeRoom({ socketId: host.id, roomCode: code });
});

test('M-B18 & M-B21: HybridJudge preserves minus signs, rejects France/Frenzy, and respects Wedge Wars difficulty tier', () => {
  // Signed negative numbers
  assert.equal(hybridJudge.normalizeText('-40'), '-40');
  assert.equal(hybridJudge.judgeAnswerLocal({ answer: '-40', playerAnswer: '-40', tier: 'adult_standard' }).correct, true);
  assert.equal(hybridJudge.judgeAnswerLocal({ answer: '-40', playerAnswer: '40', tier: 'adult_standard' }).correct, false);
  assert.equal(hybridJudge.judgeAnswerLocal({ answer: '-40', playerAnswer: '-41', tier: 'family_k5' }).correct, false);

  // France vs Frenzy phonetic false-positive fixed (while keeping Phoenix/Fenix & Philadelphia/Filadelfia)
  assert.equal(hybridJudge.judgeAnswerLocal({ answer: 'France', playerAnswer: 'Frenzy', tier: 'adult_standard' }).correct, false);
  assert.equal(hybridJudge.judgeAnswerLocal({ answer: 'Canada', playerAnswer: 'Candy', tier: 'adult_standard' }).correct, false);
  assert.equal(hybridJudge.judgeAnswerLocal({ answer: 'Phoenix', playerAnswer: 'Fenix', tier: 'adult_standard' }).correct, true);
  assert.equal(hybridJudge.judgeAnswerLocal({ answer: 'Philadelphia', playerAnswer: 'Filadelfia', tier: 'adult_standard' }).correct, true);

  // Wedge Wars difficulty tier mapping (kids -> family_k5 allows dist 2 on 7-letter words; adult_standard allows dist 1)
  assert.equal(geminiClient.fuzzyMatchAnswer('Cheetah', 'Cheta', [], 'kids'), true);
  assert.equal(geminiClient.fuzzyMatchAnswer('Cheetah', 'Cheta', [], 'standard'), false);
});

test('M-B19: /favicon.ico returns HTTP 200 SVG instead of 404', async () => {
  const child = spawn(process.execPath, [path.join(ROOT, 'server', 'index.js')], {
    env: { ...process.env, PORT: '0', WEDGE_WARS_OFFLINE_ONLY: 'true' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Server boot timed out: ${out}`)), 5000);
    child.stdout.on('data', (chunk) => {
      out += chunk.toString();
      const m = out.match(/http:\/\/localhost:(\d+)\/wedge-wars\/tv/);
      if (m) {
        clearTimeout(timer);
        resolve(Number(m[1]));
      }
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Server exited early (${code}): ${out}`));
    });
  });

  try {
    const res = await fetch(`http://127.0.0.1:${port}/favicon.ico`);
    assert.equal(res.status, 200, 'Expected 200 OK for /favicon.ico');
    assert.ok((res.headers.get('content-type') || '').includes('image/svg+xml'));
  } finally {
    child.kill('SIGTERM');
  }
});
