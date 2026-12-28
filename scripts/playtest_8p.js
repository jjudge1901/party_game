#!/usr/bin/env node
'use strict';

/* ============================================================
   Double J's Arcade — Reusable 8-Player Persona Soak Harness
   Does:    Drives 8 realistic player personas through every live
            game, section, round type, and play mode (5+ passes
            each), testing timer edges, wrong answers, typos,
            disconnects/reconnects, double-taps, spicy_18 gating,
            IP join rate-limits, and free-text judging accuracy.
   Expects: Node.js >=24.0.0 and local repo files (0 external deps,
            0 live API tokens via WEDGE_WARS_OFFLINE_ONLY=true).
   Writes:  Structured pass/finding report to stdout (and optional
            JSON via --json <path>; zero game-file edits).
   ============================================================ */

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const GameManager = require('../server/gameManager');
const geminiClient = require('../server/geminiClient');
const { createRoomManager } = require('../server/engine/roomManager');
const auth = require('../server/auth');
const hybridJudge = require('../public/shared/hybridJudge');
const arcadeConfig = require('../public/shared/arcade-config');
const triviaCar = require('../public/shared/games/triviaCar');
const wouldYouRather = require('../public/shared/games/wouldYouRather');
const { EVENTS, GAME_STATES, ROUND_TYPES } = require('../public/shared/socket-helpers');

const ROOT = path.join(__dirname, '..');
const ITERATIONS_PER_SECTION = 5;

const PERSONAS = Object.freeze([
  { id: 'p1', name: 'Ava Fast', emoji: '🦊', tier: 'adult_standard', role: 'fast_correct' },
  { id: 'p2', name: 'Ben Typo', emoji: '🚀', tier: 'adult_standard', role: 'minor_typo' },
  { id: 'p3', name: 'Cal Wrong', emoji: '🦉', tier: 'adult_standard', role: 'deliberately_wrong' },
  { id: 'p4', name: 'Dee LastSec', emoji: '🦁', tier: 'adult_standard', role: 'last_second' },
  { id: 'p5', name: 'Eli Dropper', emoji: '🐙', tier: 'adult_standard', role: 'disconnect_reconnect' },
  { id: 'p6', name: 'Fay Spammer', emoji: '🦄', tier: 'adult_standard', role: 'double_tap_spammer' },
  { id: 'p7', name: 'Gus Youth', emoji: '🐼', tier: 'family_k5', role: 'youth_tier' },
  { id: 'p8', name: 'Hal Idle', emoji: '🐸', tier: 'adult_hard', role: 'idle_timeout' },
]);

const findings = [];
const suiteStats = [];

function recordFinding({ id, severity, game, area, summary, detail }) {
  const existing = findings.find((f) => f.id === id);
  if (existing) {
    existing.occurrences += 1;
    return;
  }
  findings.push({
    id,
    severity,
    game,
    area,
    summary,
    detail,
    occurrences: 1,
  });
}

function recordSuite(name, passed, checks, notes = '') {
  suiteStats.push({ name, passed, checks, notes });
}

function makeMockSocket(id) {
  const rooms = new Set();
  return {
    id,
    emitted: [],
    rooms,
    join(room) { rooms.add(room); },
    leave(room) { rooms.delete(room); },
    emit(event, data) {
      this.emitted.push({ event, data, at: Date.now() });
    },
    lastEvent(event) {
      for (let i = this.emitted.length - 1; i >= 0; i -= 1) {
        if (this.emitted[i].event === event) return this.emitted[i].data;
      }
      return null;
    },
  };
}

function makeMockArcadeNamespace() {
  const sockets = new Map();
  const roomLog = [];
  return {
    sockets,
    roomLog,
    register(sock) {
      sockets.set(sock.id, sock);
      return sock;
    },
    unregister(sockId) {
      sockets.delete(sockId);
    },
    to(roomName) {
      return {
        emit(event, data) {
          roomLog.push({ roomName, event, data, at: Date.now() });
          for (const sock of sockets.values()) {
            if (sock.rooms.has(roomName)) {
              sock.emit(event, data);
            }
          }
        },
      };
    },
  };
}

function makeTypo(answer) {
  const str = String(answer || '').trim();
  if (str.length < 5) return str.toUpperCase();
  // Introduce a single realistic transposition/substitution near the middle
  const mid = Math.floor(str.length / 2);
  const ch = str[mid];
  if (/[a-zA-Z]/.test(ch)) {
    const replacement = ch.toLowerCase() === 'a' ? 'e' : 'a';
    return `${str.slice(0, mid)}${replacement}${str.slice(mid + 1)}`;
  }
  return `the ${str}`;
}

function containsAnswerText(obj, secretAnswer) {
  if (!secretAnswer || typeof secretAnswer !== 'string') return false;
  const target = secretAnswer.trim().toLowerCase();
  if (target.length < 4) return false;
  const json = JSON.stringify(obj || {}).toLowerCase();
  return json.includes(target);
}

// ─── Suite 0: Ephemeral HTTP Route & Static Spellcheck Audit ──

async function runHttpAndStaticSuite() {
  let checks = 0;
  const serverPath = path.join(ROOT, 'server', 'index.js');
  const child = spawn(process.execPath, [serverPath], {
    env: { ...process.env, PORT: '0', WEDGE_WARS_OFFLINE_ONLY: 'true' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stdout = '';
  let stderr = '';
  const boundPort = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Server failed to start in 7s.\nSTDOUT:\n${stdout}\nSTDERR:\n${stderr}`));
    }, 7000);
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
      const m = stdout.match(/http:\/\/localhost:(\d+)\/wedge-wars\/tv/);
      if (m) {
        clearTimeout(timer);
        resolve(parseInt(m[1], 10));
      }
    });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Server exited early (${code}).\nSTDERR:\n${stderr}`));
    });
  });

  try {
    const base = `http://127.0.0.1:${boundPort}`;
    const routes = [
      '/wedge-wars/tv',
      '/wedge-wars/play/',
      '/arcade',
      '/arcade/car',
      '/demo',
      '/join/ABCD',
      '/api/server-info',
      '/api/health',
      '/api/auth/me',
      '/api/packs/triviaPack.json?tier=adult_standard&modifier=classic',
      '/api/packs/wouldYouRatherPack.json?tier=adult_standard&modifier=classic',
    ];
    for (const route of routes) {
      const res = await fetch(`${base}${route}`);
      assert.equal(res.status, 200, `Route ${route} returned ${res.status}`);
      checks += 1;
    }

    const info = await (await fetch(`${base}/api/server-info`)).json();
    assert.equal(info.wedgeWarsOfflineOnly, true, 'WEDGE_WARS_OFFLINE_ONLY must be true');
    checks += 1;

    // Static check on free-text spellcheck attributes across mobile player UIs
    const playerJs = fs.readFileSync(path.join(ROOT, 'public', 'player', 'player.js'), 'utf8');
    const arcadeHtml = fs.readFileSync(path.join(ROOT, 'public', 'arcade', 'index.html'), 'utf8');
    const disabledSpellcheckCount = (playerJs.match(/input\.spellcheck\s*=\s*false/g) || []).length;
    const disabledAutocorrectCount = (playerJs.match(/input\.autocorrect\s*=\s*['"]off['"]/g) || []).length;
    checks += 2;
    if (disabledSpellcheckCount > 0 || disabledAutocorrectCount > 0) {
      recordFinding({
        id: 'F-SPELLCHECK-WW',
        severity: 'P1',
        game: 'Wedge Wars',
        area: 'Free-Text UX',
        summary: 'Wedge Wars mobile free-text and Final Wager inputs explicitly disable spellcheck and autocorrect.',
        detail: `public/player/player.js sets input.spellcheck = false (${disabledSpellcheckCount}x) and input.autocorrect = 'off' (${disabledAutocorrectCount}x) in renderFreeText() and renderFinalWagerFreeText().`,
      });
    }
    const bbInputMatch = arcadeHtml.match(/<input[^>]*id="bbAnswerInput"[^>]*>/);
    checks += 1;
    if (bbInputMatch && !/spellcheck\s*=\s*["']true["']/i.test(bbInputMatch[0])) {
      recordFinding({
        id: 'F-SPELLCHECK-BB',
        severity: 'P2',
        game: 'Buzzer Blitz',
        area: 'Free-Text UX',
        summary: 'Buzzer Blitz #bbAnswerInput omits explicit spellcheck="true" / autocorrect="on" and still mentions "speak to Host MC".',
        detail: `public/arcade/index.html: ${bbInputMatch[0]}`,
      });
    }
  } finally {
    await new Promise((resolve) => {
      const killTimer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 2000);
      child.once('exit', () => { clearTimeout(killTimer); resolve(); });
      child.kill('SIGTERM');
    });
  }

  recordSuite('HTTP Routes & Free-Text Spellcheck Static Audit', true, checks, `PORT=${boundPort}`);
}

// ─── Suite 1: Wedge Wars (8 Players × 5 Full 7-Round + Final Wager Matches) ──

async function runWedgeWars8PlayerSuite() {
  let checks = 0;
  const roundTypeIds = ROUND_TYPES.map((rt) => (typeof rt === 'string' ? rt : rt.id));
  const roundTypeCounts = {};
  for (const rt of roundTypeIds) roundTypeCounts[rt] = 0;
  let finalWagerRuns = 0;

  // Force offline mode so zero API calls occur
  const prevOffline = process.env.WEDGE_WARS_OFFLINE_ONLY;
  process.env.WEDGE_WARS_OFFLINE_ONLY = 'true';

  try {
    const broadcasts = [];
    const io = { emit(event, data) { broadcasts.push({ event, data }); } };
    const gm = new GameManager(io);
    const host = makeMockSocket('ww-host');
    gm.hostSocket = host;

    const sockets = PERSONAS.map((p) => {
      const sock = makeMockSocket(`ww-${p.id}`);
      gm.addPlayer(sock, p.name, p.emoji);
      return { persona: p, sock, reconnectToken: null };
    });

    // Capture reconnect tokens emitted in JOIN_SUCCESS & check avatar parity
    for (const entry of sockets) {
      const joined = entry.sock.lastEvent(EVENTS.JOIN_SUCCESS);
      assert.ok(joined && joined.playerId, `${entry.persona.name} must join Wedge Wars`);
      entry.reconnectToken = joined.reconnectToken || null;
      if (joined.emoji !== entry.persona.emoji) {
        recordFinding({
          id: 'F-WW-AVATAR-PARITY',
          severity: 'P2',
          game: 'Wedge Wars',
          area: 'Lobby / Avatar Parity',
          summary: 'Wedge Wars silently downgrades valid /arcade avatar emojis (e.g. 🐼, 🐸) to 🎮.',
          detail: `${entry.persona.name} requested ${entry.persona.emoji} (from arcade-config AVATAR_CHOICES) and got ${joined.emoji}.`,
        });
      }
      checks += 1;
    }
    assert.equal(gm.players.size, 8, 'Must seat all 8 players in Wedge Wars');

    // Verify 9th player is cleanly rejected at maxPlayers = 8
    const p9 = makeMockSocket('ww-p9-extra');
    gm.addPlayer(p9, 'Ninth Extra', '⚡');
    const p9Err = p9.lastEvent(EVENTS.JOIN_ERROR);
    assert.ok(p9Err && /max 8/i.test(p9Err.message), '9th player must receive max 8 JOIN_ERROR');
    checks += 1;

    for (let matchIdx = 0; matchIdx < ITERATIONS_PER_SECTION; matchIdx += 1) {
      const difficulty = matchIdx % 2 === 0 ? 'standard' : 'family';
      await gm.startGame({
        totalRounds: 7,
        difficulty,
        offlineOnly: true,
        finalWager: true,
        enabledRoundTypes: roundTypeIds.slice(),
      });
      assert.equal(gm.state, GAME_STATES.ROUND_INTRO, `Match ${matchIdx + 1}: expected ROUND_INTRO`);
      checks += 1;

      for (let r = 0; r < gm.questions.rounds.length; r += 1) {
        const roundData = gm.questions.rounds[r];
        const rt = roundData.roundType;
        roundTypeCounts[rt] = (roundTypeCounts[rt] || 0) + 1;

        gm.advance(GAME_STATES.ROUND_INTRO);
        assert.equal(gm.state, GAME_STATES.QUESTION_ACTIVE, `Match ${matchIdx + 1} R${r + 1} (${rt}): expected QUESTION_ACTIVE`);

        // Play EVERY question in the round (or at least 2 questions when round has >2)
        const totalQs = roundData.questions.length;
        for (let qIdx = 0; qIdx < totalQs; qIdx += 1) {
          if (gm.state === GAME_STATES.ROUND_RESULTS) break;
          assert.equal(gm.state, GAME_STATES.QUESTION_ACTIVE, `Match ${matchIdx + 1} R${r + 1} Q${qIdx + 1} (${rt}) expected QUESTION_ACTIVE, got ${gm.state}`);
          const q = roundData.questions[gm.currentQuestionIndex];
          const p3Entry = sockets[2]; // Deliberately Wrong
          const p3ScoreBefore = gm.players.get(p3Entry.sock.id).score;

          if (rt === 'switchagories') {
            const cats = ['geo', 'ent', 'hist', 'art', 'sci', 'sport'];
            for (let i = 0; i < sockets.length; i += 1) {
              gm.handleCategoryPick(sockets[i].sock.id, cats[(i + matchIdx) % cats.length]);
            }
            // P6 spam second category pick after picking
            gm.handleCategoryPick(sockets[5].sock.id, 'sci');

            // Each player answers their assigned category question
            for (let i = 0; i < sockets.length; i += 1) {
              const s = sockets[i];
              const role = s.persona.role;
              if (role === 'idle_timeout') continue; // P8 never answers
              const pObj = gm.players.get(s.sock.id);
              const assignedCat = gm.playerCategoryPicks ? gm.playerCategoryPicks.get(s.sock.id) : null;
              const catQ = (q && q.categories && assignedCat && q.categories[assignedCat]) || q;
              const correctIdx = typeof catQ.correctIndex === 'number' ? catQ.correctIndex : 0;
              const wrongIdx = (correctIdx + 1) % 4;
              const choice = role === 'deliberately_wrong' ? wrongIdx : correctIdx;
              const ts = role === 'last_second' ? (gm.timerEndTime ? gm.timerEndTime - 250 : Date.now()) : Date.now();
              await gm.submitAnswer(s.sock.id, choice, ts);
              if (role === 'double_tap_spammer') {
                await gm.submitAnswer(s.sock.id, wrongIdx, Date.now());
              }
              assert.ok(pObj, 'Player must exist');
            }
            // Trigger timer expiry for P8 idle timeout
            if (gm.state === GAME_STATES.QUESTION_ACTIVE) {
              await gm.revealAnswer();
            }
            assert.equal(gm.state, GAME_STATES.ANSWER_REVEAL, `Switchagories must reach ANSWER_REVEAL after timeout`);
          } else if (rt === 'steal') {
            const spotId = gm.stealSpotlightPlayerId;
            const spotEntry = sockets.find((s) => s.sock.id === spotId);
            const otherEntries = sockets.filter((s) => s.sock.id !== spotId);
            const wrongIdx = (q.correctIndex + 1) % 4;

            // Test disconnect/reconnect on spotlight player in match 1, q 0!
            if (matchIdx === 1 && qIdx === 0 && spotEntry) {
              const oldId = spotEntry.sock.id;
              gm.removePlayer(oldId);
              const stillActive = gm.state === GAME_STATES.QUESTION_ACTIVE && gm.stealSpotlightPlayerId === oldId;
              // Reconnect spotlight player right away
              const newSock = makeMockSocket(`${oldId}-reconn-steal-${matchIdx}`);
              gm.addPlayer(newSock, spotEntry.persona.name, spotEntry.persona.emoji, oldId, false, 8, spotEntry.reconnectToken);
              if (gm.players.has(newSock.id)) {
                spotEntry.sock = newSock;
                if (stillActive && gm.stealSpotlightPlayerId === oldId) {
                  recordFinding({
                    id: 'F-WW-STEAL-RECONN-ID',
                    severity: 'P1',
                    game: 'Wedge Wars',
                    area: 'Steal Reconnect',
                    summary: 'Reconnecting the Steal spotlight player leaves stealSpotlightPlayerId pointing at their old disconnected socket ID.',
                    detail: `After reconnect, new socket=${newSock.id}, stealSpotlightPlayerId=${gm.stealSpotlightPlayerId}. Spotlight player cannot submit their answer until timeout.`,
                  });
                }
              }
            }

            // Force spotlight miss on even questions so STEAL_ACTIVE + simultaneous 7-player buzz race runs
            if (qIdx % 2 === 0) {
              await gm.submitAnswer(gm.stealSpotlightPlayerId, wrongIdx, Date.now());
              if (gm.state === GAME_STATES.STEAL_ACTIVE) {
                // Simultaneous buzz race across remaining players!
                for (const oe of otherEntries) {
                  gm.handleBuzz(oe.sock.id);
                }
                // Double-tap buzz spam
                gm.handleBuzz(otherEntries[0].sock.id);
                const buzzerId = gm.stealBuzzWinnerId;
                assert.ok(buzzerId, 'One player must win the Steal buzz race');
                const buzzerEntry = sockets.find((s) => s.sock.id === buzzerId);
                const stealChoice = buzzerEntry && buzzerEntry.persona.role === 'deliberately_wrong'
                  ? wrongIdx
                  : q.correctIndex;
                await gm.submitStealAnswer(buzzerId, stealChoice);
              }
            } else {
              await gm.submitAnswer(gm.stealSpotlightPlayerId, q.correctIndex, Date.now());
            }
            if (gm.state !== GAME_STATES.ANSWER_REVEAL) {
              await gm.revealAnswer();
            }
            assert.equal(gm.state, GAME_STATES.ANSWER_REVEAL, `Steal must reach ANSWER_REVEAL`);
          } else if (rt === 'grabBag') {
            // 8 players take turns picking from 16 options (8 correct, 8 decoy)
            let guard = 0;
            while (gm.state === GAME_STATES.QUESTION_ACTIVE && gm.grabBagState && guard < 32) {
              guard += 1;
              const currentTurnId = gm.grabBagState.turnOrder[gm.grabBagState.currentTurnIndex];
              if (!currentTurnId) break;
              const turnEntry = sockets.find((s) => s.sock.id === currentTurnId);

              // Test mid-turn disconnect of active Grab Bag player on match 0, guard === 2
              if (matchIdx === 0 && guard === 2 && turnEntry) {
                const oldId = turnEntry.sock.id;
                gm.removePlayer(oldId);
                // Check if turnOrder still points at disconnected player
                const stuckId = gm.grabBagState && gm.grabBagState.turnOrder[gm.grabBagState.currentTurnIndex];
                if (stuckId === oldId && gm.players.get(oldId) && gm.players.get(oldId).disconnected) {
                  recordFinding({
                    id: 'F-WW-GRABBAG-DISCONNECT-STUCK',
                    severity: 'P1',
                    game: 'Wedge Wars',
                    area: 'Grab Bag Disconnect',
                    summary: 'Disconnecting the active Grab Bag turn player does not skip or advance their turn.',
                    detail: `Player ${turnEntry.persona.name} (${oldId}) disconnected on their Grab Bag turn and remained currentTurnIndex=${gm.grabBagState.currentTurnIndex}.`,
                  });
                }
                const reconnSock = makeMockSocket(`${oldId}-gb-reconn`);
                gm.addPlayer(reconnSock, turnEntry.persona.name, turnEntry.persona.emoji, oldId, false, 8, turnEntry.reconnectToken);
                if (gm.players.has(reconnSock.id)) {
                  turnEntry.sock = reconnSock;
                  if (gm.grabBagState && gm.grabBagState.turnOrder.includes(oldId) && !gm.grabBagState.turnOrder.includes(reconnSock.id)) {
                    recordFinding({
                      id: 'F-WW-GRABBAG-RECONN-ID',
                      severity: 'P1',
                      game: 'Wedge Wars',
                      area: 'Grab Bag Reconnect',
                      summary: 'Reconnecting during Grab Bag leaves old socket ID in grabBagState.turnOrder so the reconnected player cannot pick.',
                      detail: `Old ID ${oldId} remained in turnOrder after reconnect to ${reconnSock.id}.`,
                    });
                  }
                }
              }

              const activeId = gm.grabBagState.turnOrder[gm.grabBagState.currentTurnIndex];
              const activeEntry = sockets.find((s) => s.sock.id === activeId);
              const picked = gm.grabBagState.pickedIndices;
              const openGood = q.correctIndices.find((idx) => !picked.has(idx));
              const openBad = q.allOptions.findIndex((_, idx) => !q.correctIndices.includes(idx) && !picked.has(idx));
              const pickIdx = (activeEntry && activeEntry.persona.role === 'deliberately_wrong' && openBad >= 0)
                ? openBad
                : (openGood !== undefined ? openGood : openBad);
              if (pickIdx < 0) break;
              gm.submitGrabBagPick(activeId, pickIdx);
              // Test double-tap same tile by P6
              if (activeEntry && activeEntry.persona.role === 'double_tap_spammer') {
                gm.submitGrabBagPick(activeId, pickIdx);
              }
            }
            if (gm.state === GAME_STATES.QUESTION_ACTIVE) {
              await gm.revealAnswer();
            }
            assert.equal(gm.state, GAME_STATES.ANSWER_REVEAL, `Grab Bag must reach ANSWER_REVEAL`);
          } else if (rt === 'freeText') {
            for (const s of sockets) {
              const role = s.persona.role;
              if (role === 'idle_timeout') continue;
              let text = q.answer;
              if (role === 'minor_typo') text = makeTypo(q.answer);
              else if (role === 'deliberately_wrong') text = 'totally wrong banana unicorn';
              const ts = role === 'last_second' ? (gm.timerEndTime ? gm.timerEndTime - 200 : Date.now()) : Date.now();
              await gm.submitAnswer(s.sock.id, text, ts);
              if (role === 'double_tap_spammer') {
                await gm.submitAnswer(s.sock.id, 'spam second answer', Date.now());
              }
            }
            if (gm.state === GAME_STATES.QUESTION_ACTIVE) {
              await gm.revealAnswer();
            }
            assert.equal(gm.state, GAME_STATES.ANSWER_REVEAL, `FreeText must reach ANSWER_REVEAL`);

            // Verify P3 (deliberately wrong) did NOT gain points!
            const p3ScoreAfter = gm.players.get(p3Entry.sock.id).score;
            if (p3ScoreAfter > p3ScoreBefore) {
              recordFinding({
                id: 'F-WW-FREETEXT-WRONG-ACCEPTED',
                severity: 'P0',
                game: 'Wedge Wars',
                area: 'Free-Text Judging',
                summary: 'Deliberately wrong free-text answer was accepted for points.',
                detail: `Question "${q.question}" (answer "${q.answer}") awarded +${p3ScoreAfter - p3ScoreBefore} to P3.`,
              });
            }
          } else {
            // standard, blitz, closeCall
            for (const s of sockets) {
              const role = s.persona.role;
              if (role === 'idle_timeout') continue;
              let ans;
              if (rt === 'closeCall') {
                ans = role === 'deliberately_wrong' ? (q.answer + 99999) : q.answer;
              } else {
                const wrongIdx = (q.correctIndex + 1) % 4;
                ans = role === 'deliberately_wrong' ? wrongIdx : q.correctIndex;
              }
              const ts = role === 'last_second' ? (gm.timerEndTime ? gm.timerEndTime - 150 : Date.now()) : Date.now();
              await gm.submitAnswer(s.sock.id, ans, ts);
              if (role === 'double_tap_spammer') {
                await gm.submitAnswer(s.sock.id, ans, Date.now());
              }
            }
            if (gm.state === GAME_STATES.QUESTION_ACTIVE) {
              await gm.revealAnswer();
            }
            assert.equal(gm.state, GAME_STATES.ANSWER_REVEAL, `${rt} must reach ANSWER_REVEAL`);

            // Verify P3 deliberately wrong did NOT gain points on standard/blitz
            if (rt === 'standard' || rt === 'blitz') {
              const p3ScoreAfter = gm.players.get(p3Entry.sock.id).score;
              if (p3ScoreAfter > p3ScoreBefore) {
                recordFinding({
                  id: `F-WW-${rt.toUpperCase()}-WRONG-SCORED`,
                  severity: 'P0',
                  game: 'Wedge Wars',
                  area: `${rt} Scoring`,
                  summary: `Deliberately wrong answer gained points in ${rt}.`,
                  detail: `P3 score jumped from ${p3ScoreBefore} to ${p3ScoreAfter}.`,
                });
              }
            }
          }

          // P5 mid-game disconnect/reconnect during ANSWER_REVEAL on Q0 of Round 2
          if (r === 2 && qIdx === 0) {
            const p5 = sockets[4];
            const oldId = p5.sock.id;
            gm.removePlayer(oldId);
            const reconn = makeMockSocket(`ww-p5-reconn-m${matchIdx}`);
            gm.addPlayer(reconn, p5.persona.name, p5.persona.emoji, oldId, false, 8, p5.reconnectToken);
            assert.ok(gm.players.has(reconn.id), 'P5 must reconnect cleanly in Wedge Wars');
            p5.sock = reconn;
            const joinedAgain = reconn.lastEvent(EVENTS.JOIN_SUCCESS);
            if (joinedAgain && joinedAgain.reconnectToken) p5.reconnectToken = joinedAgain.reconnectToken;
          }

          checks += 1;
          gm.advance(GAME_STATES.ANSWER_REVEAL);
        }

        assert.equal(gm.state, GAME_STATES.ROUND_RESULTS, `Match ${matchIdx + 1} R${r + 1}: expected ROUND_RESULTS, got ${gm.state}`);
        // Pick any pending wedges
        for (const p of gm.players.values()) {
          while ((p.pendingWedges || 0) > 0) {
            const openCat = ['geo', 'ent', 'hist', 'art', 'sci', 'sport'].find((c) => !p.wedges[c]);
            if (!openCat) break;
            gm.handleWedgePick(p.id, openCat);
          }
        }
        gm.advance(GAME_STATES.ROUND_RESULTS);
      }

      // Final Wager phase
      if (gm.state === GAME_STATES.FINAL_WAGER_STAKE) {
        finalWagerRuns += 1;
        for (const s of sockets) {
          if (s.persona.role === 'idle_timeout') continue;
          const pObj = gm.players.get(s.sock.id);
          const stake = Math.min(Math.max(0, Math.floor((pObj.score || 0) / 2)), 200);
          gm.submitFinalWager(s.sock.id, stake);
        }
        // Let P8 timeout on wager -> fires real startQuestion() timeout path
        if (gm.state === GAME_STATES.FINAL_WAGER_STAKE && gm.finalWager) {
          gm.finalWager.startQuestion();
        }
        assert.equal(gm.state, GAME_STATES.FINAL_WAGER_QUESTION, `Match ${matchIdx + 1}: expected FINAL_WAGER_QUESTION, got ${gm.state}`);
        const fwQ = gm.finalWager.question;
        const isMc = Array.isArray(fwQ.options) && fwQ.options.length > 0 && gm.finalWager.inputMode === 'mc';
        for (const s of sockets) {
          if (s.persona.role === 'idle_timeout') continue;
          let ans;
          if (isMc) {
            ans = s.persona.role === 'deliberately_wrong' ? ((fwQ.correctIndex + 1) % fwQ.options.length) : fwQ.correctIndex;
          } else if (s.persona.role === 'deliberately_wrong') {
            ans = 'definitely wrong moose waffle';
          } else if (s.persona.role === 'minor_typo') {
            ans = makeTypo(fwQ.answer);
          } else {
            ans = fwQ.answer;
          }
          await gm.submitFinalAnswer(s.sock.id, ans);
        }
        if (gm.state === GAME_STATES.FINAL_WAGER_QUESTION && gm.finalWager) {
          await gm.finalWager.reveal();
        }
        assert.equal(gm.state, GAME_STATES.FINAL_WAGER_REVEAL, `Match ${matchIdx + 1}: expected FINAL_WAGER_REVEAL, got ${gm.state}`);
        gm.advance(GAME_STATES.FINAL_WAGER_REVEAL);
        checks += 1;
      }

      if (gm.state === GAME_STATES.ENDGAME) {
        gm.advance(GAME_STATES.ENDGAME);
      }
      assert.equal(gm.state, GAME_STATES.GAME_OVER, `Match ${matchIdx + 1}: expected GAME_OVER, got ${gm.state}`);
      gm.returnToLobby();
      assert.equal(gm.state, GAME_STATES.LOBBY, `Match ${matchIdx + 1}: returnToLobby failed`);
      checks += 1;
    }

    for (const rt of roundTypeIds) {
      assert.ok(roundTypeCounts[rt] >= ITERATIONS_PER_SECTION, `Round type ${rt} ran ${roundTypeCounts[rt]} < ${ITERATIONS_PER_SECTION}`);
    }
    assert.ok(finalWagerRuns >= ITERATIONS_PER_SECTION, `Final Wager ran ${finalWagerRuns} < ${ITERATIONS_PER_SECTION}`);
    gm._clearTimer();
    gm._clearStealWindow();
  } finally {
    if (prevOffline === undefined) delete process.env.WEDGE_WARS_OFFLINE_ONLY;
    else process.env.WEDGE_WARS_OFFLINE_ONLY = prevOffline;
  }

  recordSuite(
    'Wedge Wars (8p × 5 full 7-round + Final Wager matches)',
    true,
    checks,
    `roundTypes=${JSON.stringify(roundTypeCounts)}, finalWager=${finalWagerRuns}`
  );
}

// ─── Helper: Seat 8 Personas in an /arcade Room ──────────────

function createSeatedArcadeRoom(rm, ns, { gameId, mode, topology = 'living_room', tier = 'adult_standard', modifier = 'classic', totalRounds = 5, sharedIp = false }) {
  const hostSock = ns.register(makeMockSocket(`host-${gameId}-${Math.random().toString(36).slice(2, 7)}`));
  const created = rm.createRoom({
    hostSocket: hostSock,
    hostUser: { id: 1, username: 'PlaytestHost' },
    gameId,
    mode,
    topology,
    tier,
    modifier,
    totalRounds,
    clientIp: '192.168.1.10',
  });
  assert.equal(created.ok, true, `createRoom(${gameId}/${mode}) failed: ${created.error}`);
  const roomCode = created.room.code;

  const seated = [];
  for (let i = 0; i < PERSONAS.length; i += 1) {
    const p = PERSONAS[i];
    const sock = ns.register(makeMockSocket(`seat-${gameId}-${p.id}-${Math.random().toString(36).slice(2, 6)}`));
    const res = rm.joinRoom({
      socket: sock,
      roomCode,
      name: p.name,
      emoji: p.emoji,
      tier: p.tier,
      confirmed18Plus: !arcadeConfig.isYouthTier(p.tier),
      clientIp: sharedIp ? '192.168.1.50' : `192.168.1.${100 + i}`,
    });
    if (!res.ok) {
      return { hostSock, roomCode, seated, failedJoin: { persona: p, result: res } };
    }
    seated.push({
      persona: p,
      sock,
      seatId: res.seat.seatId,
      reconnectToken: res.seat.reconnectToken,
    });
  }
  return { hostSock, roomCode, seated, failedJoin: null };
}

// ─── Suite 2: Same-IP Home Wi-Fi Join Rate Limit & Spicy_18 Gate ──

function runWifiRateLimitAndAgeGateSuite() {
  let checks = 0;
  const ns = makeMockArcadeNamespace();
  const rm = createRoomManager({
    namespace: ns,
    joinRateLimiter: auth.createRateLimiter({ max: 8, windowMs: 60 * 1000 }),
  });

  // Scenario A: 8 players join from the same home Wi-Fi IP, then close room & start game 2 within 60s
  const room1 = createSeatedArcadeRoom(rm, ns, {
    gameId: 'would_you_rather',
    mode: 'split_vote',
    sharedIp: true,
  });
  assert.equal(room1.failedJoin, null, 'First 8 joins from same IP should succeed');
  checks += 1;

  // Now simulate a 9th player trying to join the 12-seat room from the same home Wi-Fi!
  const p9Sock = ns.register(makeMockSocket('wifi-p9'));
  const p9Join = rm.joinRoom({
    socket: p9Sock,
    roomCode: room1.roomCode,
    name: 'Player Nine',
    emoji: '🦖',
    tier: 'adult_standard',
    confirmed18Plus: true,
    clientIp: '192.168.1.50',
  });
  checks += 1;
  if (!p9Join.ok && p9Join.code === 'RATE_LIMITED') {
    recordFinding({
      id: 'F-ARCADE-IP-RATELIMIT-8',
      severity: 'P1',
      game: 'Arcade Platform',
      area: 'Networking / Lobby Join',
      summary: 'roomManager.js enforces an 8/min per-IP human join cap even though rooms allow 12 players.',
      detail: `Player #9 joining from same Wi-Fi IP (192.168.1.50) received ${p9Join.code}: "${p9Join.error}". Also blocks an 8-player party from switching into a new room within 60 seconds.`,
    });
  }

  // Scenario B: Youth tier (P7) blocks host from switching room to spicy_18
  const spicyUpgrade = rm.updateRoomConfig({
    socketId: room1.hostSock.id,
    roomCode: room1.roomCode,
    modifier: 'spicy_18',
  });
  assert.equal(spicyUpgrade.ok, false, 'Host must not enable spicy_18 while youth seat P7 is seated');
  assert.equal(spicyUpgrade.code, 'SPICY_BLOCKED_BY_YOUTH');
  checks += 1;

  rm.closeRoom({ socketId: room1.hostSock.id, roomCode: room1.roomCode });

  // Scenario C: Spicy 18+ room blocks youth seat P7 on join & blocks unconfirmed adult
  const hostSpicy = ns.register(makeMockSocket('host-spicy'));
  const spicyCreated = rm.createRoom({
    hostSocket: hostSpicy,
    hostUser: { id: 2, username: 'AdultHost' },
    gameId: 'out_of_context',
    mode: 'judge_pick',
    tier: 'adult_standard',
    modifier: 'spicy_18',
    clientIp: '10.0.0.1',
  });
  assert.equal(spicyCreated.ok, true);
  const youthAttempt = rm.joinRoom({
    socket: ns.register(makeMockSocket('youth-spicy-try')),
    roomCode: spicyCreated.room.code,
    name: 'Gus Youth',
    emoji: '🐼',
    tier: 'family_k5',
    confirmed18Plus: true,
    clientIp: '10.0.0.2',
  });
  assert.equal(youthAttempt.ok, false);
  assert.equal(youthAttempt.code, 'YOUTH_BLOCKED_FROM_SPICY');
  const unconfirmedAdult = rm.joinRoom({
    socket: ns.register(makeMockSocket('adult-no-confirm')),
    roomCode: spicyCreated.room.code,
    name: 'NoConfirm',
    emoji: '🦊',
    tier: 'adult_standard',
    confirmed18Plus: false,
    clientIp: '10.0.0.3',
  });
  assert.equal(unconfirmedAdult.ok, false);
  assert.equal(unconfirmedAdult.code, 'AGE_GATE_18_REQUIRED');
  checks += 2;
  rm.closeRoom({ socketId: hostSpicy.id, roomCode: spicyCreated.room.code });

  recordSuite('Arcade Wi-Fi Rate-Limit & Spicy_18 Two-Way Age Gate', true, checks);
}

// ─── Suite 3: Split Decision (would_you_rather, 8p × 5× each mode) ──

function runSplitDecisionSuite() {
  let checks = 0;
  const modes = ['split_vote', 'predict_spotlight'];
  for (const mode of modes) {
    for (let iter = 0; iter < ITERATIONS_PER_SECTION; iter += 1) {
      const ns = makeMockArcadeNamespace();
      const rm = createRoomManager({
        namespace: ns,
        seatJoinLimiter: auth.createRateLimiter({ max: 100, windowMs: 60 * 1000 }),
      });
      const topology = iter % 2 === 0 ? 'living_room' : 'airport';
      const rounds = [3, 5, 7][iter % 3];
      const { hostSock, roomCode, seated, failedJoin } = createSeatedArcadeRoom(rm, ns, {
        gameId: 'would_you_rather',
        mode,
        topology,
        totalRounds: rounds,
      });
      assert.equal(failedJoin, null);

      const started = rm.startGame({ socketId: hostSock.id, roomCode });
      assert.equal(started.ok, true);

      for (let r = 0; r < rounds; r += 1) {
        const room = rm.getRoom(roomCode);
        assert.equal(room.gameState.phase, 'PROMPT_VOTE');

        // Verify LOOK_UP enforcement on living_room after voting
        for (let i = 0; i < seated.length; i += 1) {
          const s = seated[i];
          if (s.persona.role === 'idle_timeout' && r === 0) continue; // Test TIMER_EXPIRED on R0
          // Force exact 4-vs-4 deadlock on round 1 in split_vote
          const choice = (mode === 'split_vote' && r === 1)
            ? (i < 4 ? 'A' : 'B')
            : (i % 2 === 0 ? 'A' : 'B');
          const res = rm.applyPlayerAction({
            socketId: s.sock.id,
            roomCode,
            action: { type: 'VOTE', choice },
          });
          assert.equal(res.ok, true);
          if (s.persona.role === 'double_tap_spammer') {
            rm.applyPlayerAction({ socketId: s.sock.id, roomCode, action: { type: 'VOTE', choice: choice === 'A' ? 'B' : 'A' } });
          }
          // Check privacy: TV publicState must never expose individual vote choices before reveal
          const pub = hostSock.lastEvent(arcadeConfig.ARCADE_EVENTS.PUBLIC_STATE);
          if (pub && pub.game && pub.game.phase === 'PROMPT_VOTE' && pub.game.reveal !== null) {
            recordFinding({
              id: 'F-SD-PREMATURE-REVEAL',
              severity: 'P0',
              game: 'Split Decision',
              area: 'Privacy',
              summary: 'Split Decision publicState exposed reveal during PROMPT_VOTE.',
              detail: `Mode=${mode}, round=${r + 1}`,
            });
          }
        }

        // P5 disconnect & reconnect mid-round
        if (r === 0) {
          const p5 = seated[4];
          rm.handleDisconnect(p5.sock.id);
          const newSock = ns.register(makeMockSocket(`sd-reconn-${mode}-${iter}`));
          const rej = rm.rejoinRoom({
            socket: newSock,
            roomCode,
            seatId: p5.seatId,
            reconnectToken: p5.reconnectToken,
            clientIp: '192.168.1.104',
          });
          assert.equal(rej.ok, true, 'P5 Split Decision reconnect must succeed');
          p5.sock = newSock;
        }

        if (rm.getRoom(roomCode).gameState.phase === 'PROMPT_VOTE') {
          const exp = rm.applyHostAction({ socketId: hostSock.id, roomCode, action: { type: 'TIMER_EXPIRED' } });
          assert.equal(exp.ok, true);
        }
        const revealState = rm.getRoom(roomCode).gameState;
        assert.equal(revealState.phase, 'REVEAL_DEBATE');
        if (r === rounds - 1) {
          assert.equal(revealState.roundSummary.isJjBonusRound, true, 'Final round must trigger JJ 2x');
          assert.equal(revealState.roundSummary.multiplier, 2, 'Final round multiplier must be 2');
        }

        const next = rm.applyHostAction({ socketId: hostSock.id, roomCode, action: { type: 'NEXT_ROUND' } });
        assert.equal(next.ok, true);
        checks += 1;
      }

      assert.equal(rm.getRoom(roomCode).gameState.phase, 'GAME_OVER');
      rm.closeRoom({ socketId: hostSock.id, roomCode });
    }
  }
  recordSuite('Split Decision (8p × 5× split_vote + 5× predict_spotlight)', true, checks);
}

// ─── Suite 4: Buzzer Blitz (jeopardy, 8p × 5× each mode) ─────

function runBuzzerBlitzSuite() {
  let checks = 0;
  const modes = ['host_mc', 'auto_judge'];
  for (const mode of modes) {
    for (let iter = 0; iter < ITERATIONS_PER_SECTION; iter += 1) {
      const ns = makeMockArcadeNamespace();
      const rm = createRoomManager({
        namespace: ns,
        seatJoinLimiter: auth.createRateLimiter({ max: 100, windowMs: 60 * 1000 }),
      });
      const { hostSock, roomCode, seated, failedJoin } = createSeatedArcadeRoom(rm, ns, {
        gameId: 'jeopardy',
        mode,
        topology: 'living_room',
        tier: iter % 2 === 0 ? 'adult_standard' : 'family_5_12',
      });
      assert.equal(failedJoin, null);

      const started = rm.startGame({ socketId: hostSock.id, roomCode });
      assert.equal(started.ok, true);

      // Play 6 clues per match including the board's Double J clue!
      const room = rm.getRoom(roomCode);
      const cluesToPlay = [];
      let doubleJPos = null;
      room.gameState.board.categories.forEach((cat, cIdx) => {
        cat.clues.forEach((cl, rIdx) => {
          if (cl.isDoubleJ && !doubleJPos) doubleJPos = { cIdx, rIdx };
          else if (cluesToPlay.length < 5) cluesToPlay.push({ cIdx, rIdx });
        });
      });
      if (doubleJPos) cluesToPlay.unshift(doubleJPos);

      for (let step = 0; step < cluesToPlay.length; step += 1) {
        const { cIdx, rIdx } = cluesToPlay[step];
        const gs = rm.getRoom(roomCode).gameState;
        assert.equal(gs.phase, 'BOARD_SELECT');
        const ctrlSeat = seated.find((s) => s.seatId === gs.controlSeatId) || seated[0];
        const sel = rm.applyPlayerAction({
          socketId: ctrlSeat.sock.id,
          roomCode,
          action: { type: 'SELECT_CLUE', categoryIndex: cIdx, clueIndex: rIdx },
        });
        assert.equal(sel.ok, true);

        const afterSel = rm.getRoom(roomCode).gameState;
        const activeClue = afterSel.board.categories[cIdx].clues[rIdx];

        // Verify publicState and privateStates NEVER leak the answer before CLUE_REVEAL!
        const pubNow = hostSock.lastEvent(arcadeConfig.ARCADE_EVENTS.PUBLIC_STATE);
        if (containsAnswerText(pubNow, activeClue.answer)) {
          recordFinding({
            id: 'F-BB-PUBLIC-LEAK',
            severity: 'P0',
            game: 'Buzzer Blitz',
            area: 'Privacy',
            summary: 'Buzzer Blitz publicBoardState leaked the answer before CLUE_REVEAL.',
            detail: `Clue "${activeClue.clue}" answer "${activeClue.answer}" appeared in publicBoardState.`,
          });
        }
        const mcNow = hostSock.lastEvent(arcadeConfig.ARCADE_EVENTS.MC_STATE);
        if (mcNow && mcNow.game && mcNow.game.activeClueAnswer && mcNow.game.activeClueAnswer.answer && afterSel.phase !== 'CLUE_REVEAL') {
          recordFinding({
            id: 'F-BB-MC-TV-SPOILER',
            severity: 'P1',
            game: 'Buzzer Blitz',
            area: 'Living-Room UX (Tracks open A9)',
            summary: 'Buzzer Blitz sends activeClueAnswer.answer on Host mcControlState during active play, spoiling the answer on the shared Host TV.',
            detail: `Phase=${afterSel.phase}, mcControlState.game.activeClueAnswer.answer="${mcNow.game.activeClueAnswer.answer}" (matches open ticket A9).`,
          });
        }

        if (afterSel.phase === 'DOUBLE_J_WAGER') {
          const wRes = rm.applyPlayerAction({
            socketId: ctrlSeat.sock.id,
            roomCode,
            action: { type: 'SUBMIT_WAGER', amount: 200 },
          });
          assert.equal(wRes.ok, true);
          assert.equal(rm.getRoom(roomCode).gameState.phase, 'ANSWER_PENDING');
          // Use Hint + Phone-a-Friend on Double J
          const helper = seated.find((s) => s.seatId !== ctrlSeat.seatId);
          rm.applyPlayerAction({ socketId: ctrlSeat.sock.id, roomCode, action: { type: 'USE_HINT' } });
          rm.applyPlayerAction({ socketId: ctrlSeat.sock.id, roomCode, action: { type: 'PHONE_A_FRIEND', helperSeatId: helper.seatId } });
          // Submit typo answer (A9 transitions to ANSWER_JUDGE for Host/group confirmation)
          const ansRes = rm.applyPlayerAction({
            socketId: ctrlSeat.sock.id,
            roomCode,
            action: { type: 'SUBMIT_ANSWER', text: makeTypo(activeClue.answer) },
          });
          assert.equal(ansRes.ok, true);
          if (rm.getRoom(roomCode).gameState.phase === 'ANSWER_JUDGE') {
            rm.applyHostAction({ socketId: hostSock.id, roomCode, action: { type: 'JUDGE_ANSWER', correct: true } });
          }
        } else {
          assert.equal(afterSel.phase, 'CLUE_READING');
          // P6 early-buzzes during CLUE_READING -> should trigger 400ms lockout!
          const p6 = seated[5];
          rm.applyPlayerAction({ socketId: p6.sock.id, roomCode, action: { type: 'BUZZ' } });
          const lockedUntil = rm.getRoom(roomCode).gameState.buzzLockouts[p6.seatId];
          assert.ok(lockedUntil > 0, 'Early buzz during CLUE_READING must apply lockout');

          // Host opens buzzers
          rm.applyHostAction({ socketId: hostSock.id, roomCode, action: { type: 'OPEN_BUZZ' } });
          assert.equal(rm.getRoom(roomCode).gameState.phase, 'BUZZ_OPEN');

          // P3 buzzes first with valid nonce and gives a deliberately WRONG answer -> buzzers must reopen!
          const p3 = seated[2];
          const nonce1 = rm.getRoom(roomCode).gameState.buzzNonce;
          const p3ScoreBefore = rm.getRoom(roomCode).gameState.scores[p3.seatId] || 0;
          rm.applyPlayerAction({ socketId: p3.sock.id, roomCode, action: { type: 'BUZZ', nonce: nonce1 } });
          assert.equal(rm.getRoom(roomCode).gameState.buzzedSeatId, p3.seatId);
          if (mode === 'host_mc' && step % 2 === 0) {
            rm.applyHostAction({ socketId: hostSock.id, roomCode, action: { type: 'TIMER_EXPIRED' } });
            assert.equal(rm.getRoom(roomCode).gameState.phase, 'ANSWER_JUDGE', 'A9: timeout must enter ANSWER_JUDGE before judging');
            rm.applyHostAction({ socketId: hostSock.id, roomCode, action: { type: 'JUDGE_ANSWER', correct: false } });
          } else {
            rm.applyPlayerAction({
              socketId: p3.sock.id,
              roomCode,
              action: { type: 'SUBMIT_ANSWER', text: 'completely bogus giraffe toaster' },
            });
            if (rm.getRoom(roomCode).gameState.phase === 'ANSWER_JUDGE') {
              rm.applyHostAction({ socketId: hostSock.id, roomCode, action: { type: 'JUDGE_ANSWER', correct: false } });
            }
          }
          const afterWrong = rm.getRoom(roomCode).gameState;
          assert.ok(afterWrong.scores[p3.seatId] < p3ScoreBefore, 'Wrong Buzzer Blitz answer must deduct wager');
          assert.equal(afterWrong.phase, 'BUZZ_OPEN', 'Buzzers must reopen for remaining 7 players after wrong answer');

          // Test idle timeout on step 4, else P1 buzzes and answers right (or P3 tries to re-buzz and is blocked)
          const nonce2 = afterWrong.buzzNonce;
          rm.applyPlayerAction({ socketId: p3.sock.id, roomCode, action: { type: 'BUZZ', nonce: nonce2 } });
          assert.equal(rm.getRoom(roomCode).gameState.buzzedSeatId, null, 'P3 cannot re-buzz on same clue');

          if (step === 4) {
            // Nobody buzzes -> timer expires -> CLUE_REVEAL
            rm.applyHostAction({ socketId: hostSock.id, roomCode, action: { type: 'TIMER_EXPIRED' } });
          } else {
            const p1 = seated[0];
            rm.applyPlayerAction({ socketId: p1.sock.id, roomCode, action: { type: 'BUZZ', nonce: nonce2 } });
            assert.equal(rm.getRoom(roomCode).gameState.buzzedSeatId, p1.seatId);
            // P4 tries late simultaneous buzz after P1 already buzzed -> must not steal buzz
            rm.applyPlayerAction({ socketId: seated[3].sock.id, roomCode, action: { type: 'BUZZ', nonce: nonce2 } });
            assert.equal(rm.getRoom(roomCode).gameState.buzzedSeatId, p1.seatId);
            rm.applyPlayerAction({
              socketId: p1.sock.id,
              roomCode,
              action: { type: 'SUBMIT_ANSWER', text: activeClue.answer },
            });
            if (rm.getRoom(roomCode).gameState.phase === 'ANSWER_JUDGE') {
              rm.applyHostAction({ socketId: hostSock.id, roomCode, action: { type: 'JUDGE_ANSWER', correct: true } });
            }
          }
        }

        // If Double J typo wasn't accepted by strict Levenshtein on short word, finalize reveal
        if (rm.getRoom(roomCode).gameState.phase !== 'CLUE_REVEAL') {
          rm.applyHostAction({ socketId: hostSock.id, roomCode, action: { type: 'REVEAL_CLUE' } });
        }
        assert.equal(rm.getRoom(roomCode).gameState.phase, 'CLUE_REVEAL');
        rm.applyHostAction({ socketId: hostSock.id, roomCode, action: { type: 'RETURN_TO_BOARD' } });
        checks += 1;
      }

      rm.applyHostAction({ socketId: hostSock.id, roomCode, action: { type: 'END_GAME' } });
      assert.equal(rm.getRoom(roomCode).gameState.phase, 'GAME_OVER');
      rm.closeRoom({ socketId: hostSock.id, roomCode });
    }
  }
  recordSuite('Buzzer Blitz (8p × 5× host_mc + 5× auto_judge)', true, checks);
}

// ─── Suite 5: Out of Context (8p × 5× judge_pick + 5× crowd_vote) ──

function runOutOfContextSuite() {
  let checks = 0;
  const modes = ['judge_pick', 'crowd_vote'];
  for (const mode of modes) {
    for (let iter = 0; iter < ITERATIONS_PER_SECTION; iter += 1) {
      const ns = makeMockArcadeNamespace();
      const rm = createRoomManager({
        namespace: ns,
        seatJoinLimiter: auth.createRateLimiter({ max: 100, windowMs: 60 * 1000 }),
      });
      const rounds = 5;
      const { hostSock, roomCode, seated, failedJoin } = createSeatedArcadeRoom(rm, ns, {
        gameId: 'out_of_context',
        mode,
        topology: 'living_room',
        modifier: iter % 2 === 0 ? 'weird_wild' : 'classic',
        totalRounds: rounds,
      });
      assert.equal(failedJoin, null);

      const started = rm.startGame({ socketId: hostSock.id, roomCode });
      assert.equal(started.ok, true);

      for (let r = 0; r < rounds; r += 1) {
        const gs = rm.getRoom(roomCode).gameState;
        assert.equal(gs.phase, 'SUBMIT_CARDS');
        const prompt = gs.prompts[gs.roundIndex];
        const pickCount = prompt.pickCount === 2 ? 2 : 1;
        const judgeSeatId = mode === 'judge_pick' ? gs.seats[gs.judgeIndex % gs.seats.length].seatId : null;

        // Verify every seat has a full 6-card hand with no duplicate card IDs inside their own hand
        for (const s of seated) {
          const hand = gs.hands[s.seatId] || [];
          assert.equal(hand.length, 6, `OOC hand must replenish to 6 cards (got ${hand.length})`);
          const uniq = new Set(hand.map((c) => c.id));
          if (uniq.size !== hand.length) {
            recordFinding({
              id: 'F-OOC-DUP-HAND',
              severity: 'P1',
              game: 'Out of Context',
              area: 'Card Dealing',
              summary: 'Player received duplicate card IDs in their 6-card hand.',
              detail: `Mode=${mode}, round=${r + 1}, seat=${s.persona.name}`,
            });
          }
        }

        // Submit cards (skip P8 on round 0 to test timeout transition)
        for (const s of seated) {
          if (s.seatId === judgeSeatId) continue;
          if (s.persona.role === 'idle_timeout' && r === 0) continue;
          const hand = rm.getRoom(roomCode).gameState.hands[s.seatId];
          const chosen = hand.slice(0, pickCount).map((c) => c.id);
          const res = rm.applyPlayerAction({
            socketId: s.sock.id,
            roomCode,
            action: { type: 'SUBMIT_CARDS', cardIds: chosen },
          });
          assert.equal(res.ok, true);
          // P6 spam duplicate card / invalid card submit
          if (s.persona.role === 'double_tap_spammer') {
            rm.applyPlayerAction({ socketId: s.sock.id, roomCode, action: { type: 'SUBMIT_CARDS', cardIds: chosen } });
          }
        }

        if (rm.getRoom(roomCode).gameState.phase === 'SUBMIT_CARDS') {
          rm.applyHostAction({ socketId: hostSock.id, roomCode, action: { type: 'TIMER_EXPIRED' } });
        }
        const judgeState = rm.getRoom(roomCode).gameState;
        assert.equal(judgeState.phase, 'JUDGE_PICK');

        // Anonymization check: publicBoardState must NOT reveal author seatId during JUDGE_PICK
        const pubJudge = hostSock.lastEvent(arcadeConfig.ARCADE_EVENTS.PUBLIC_STATE);
        const leakedAuthor = pubJudge && pubJudge.game && Array.isArray(pubJudge.game.entries) &&
          pubJudge.game.entries.some((e) => Object.prototype.hasOwnProperty.call(e, 'seatId') || Object.prototype.hasOwnProperty.call(e, 'authorName'));
        assert.equal(leakedAuthor, false, 'OOC JUDGE_PICK must never expose entry authors');

        if (mode === 'judge_pick') {
          const judgeEntry = seated.find((s) => s.seatId === judgeSeatId);
          // Non-judge P6 tries to pick winner -> must be ignored
          const nonJudge = seated.find((s) => s.seatId !== judgeSeatId);
          rm.applyPlayerAction({
            socketId: nonJudge.sock.id,
            roomCode,
            action: { type: 'PICK_WINNER', entryId: judgeState.shuffledEntries[0].entryId },
          });
          assert.equal(rm.getRoom(roomCode).gameState.phase, 'JUDGE_PICK', 'Non-judge cannot pick winner');

          if (r === 2) {
            // Test judge timeout fallback
            rm.applyHostAction({ socketId: hostSock.id, roomCode, action: { type: 'TIMER_EXPIRED' } });
          } else {
            rm.applyPlayerAction({
              socketId: judgeEntry.sock.id,
              roomCode,
              action: { type: 'PICK_WINNER', entryId: judgeState.shuffledEntries[0].entryId },
            });
          }
        } else {
          // crowd_vote: everyone tries to vote for another player's entry; P6 tries self-vote
          for (const s of seated) {
            const ownEntry = judgeState.shuffledEntries.find((e) => e.seatId === s.seatId);
            const otherEntry = judgeState.shuffledEntries.find((e) => e.seatId !== s.seatId);
            if (s.persona.role === 'double_tap_spammer' && ownEntry) {
              rm.applyPlayerAction({
                socketId: s.sock.id,
                roomCode,
                action: { type: 'VOTE_ENTRY', entryId: ownEntry.entryId },
              });
              if (rm.getRoom(roomCode).gameState.crowdVotes[s.seatId] === ownEntry.entryId) {
                recordFinding({
                  id: 'F-OOC-SELF-VOTE',
                  severity: 'P1',
                  game: 'Out of Context',
                  area: 'Crowd Vote Fairness',
                  summary: 'Player was able to self-vote for their own Out of Context entry.',
                  detail: `Seat ${s.persona.name} voted for ${ownEntry.entryId}.`,
                });
              }
            }
            if (otherEntry && !(s.persona.role === 'idle_timeout' && r === 1)) {
              rm.applyPlayerAction({
                socketId: s.sock.id,
                roomCode,
                action: { type: 'VOTE_ENTRY', entryId: otherEntry.entryId },
              });
            }
          }
          if (rm.getRoom(roomCode).gameState.phase === 'JUDGE_PICK') {
            rm.applyHostAction({ socketId: hostSock.id, roomCode, action: { type: 'TIMER_EXPIRED' } });
          }
        }

        assert.equal(rm.getRoom(roomCode).gameState.phase, 'ROUND_REVEAL');
        rm.applyHostAction({ socketId: hostSock.id, roomCode, action: { type: 'NEXT_ROUND' } });
        checks += 1;
      }

      assert.equal(rm.getRoom(roomCode).gameState.phase, 'GAME_OVER');
      rm.closeRoom({ socketId: hostSock.id, roomCode });
    }
  }
  recordSuite('Out of Context (8p × 5× judge_pick + 5× crowd_vote)', true, checks);
}

// ─── Suite 6: Don't Say It! (8p 4v4 × 5× each mode) ──────────

function runDontSayItSuite() {
  let checks = 0;
  const modes = ['classic_team', 'lightning_45'];
  for (const mode of modes) {
    for (let iter = 0; iter < ITERATIONS_PER_SECTION; iter += 1) {
      const ns = makeMockArcadeNamespace();
      const rm = createRoomManager({
        namespace: ns,
        seatJoinLimiter: auth.createRateLimiter({ max: 100, windowMs: 60 * 1000 }),
      });
      const rounds = 3; // 6 total turns (3 per team)
      const { hostSock, roomCode, seated, failedJoin } = createSeatedArcadeRoom(rm, ns, {
        gameId: 'dont_say_it',
        mode,
        topology: 'living_room',
        totalRounds: rounds,
      });
      assert.equal(failedJoin, null);

      const started = rm.startGame({ socketId: hostSock.id, roomCode });
      assert.equal(started.ok, true);

      const initGs = rm.getRoom(roomCode).gameState;
      assert.equal(initGs.teams.team_a.seatIds.length, 4, '8 players must split 4v4');
      assert.equal(initGs.teams.team_b.seatIds.length, 4, '8 players must split 4v4');

      for (let turn = 0; turn < rounds * 2; turn += 1) {
        const gs = rm.getRoom(roomCode).gameState;
        assert.equal(gs.phase, 'TURN_READY');
        const activeTeamId = gs.turnIndex % 2 === 0 ? 'team_a' : 'team_b';
        const oppTeamId = activeTeamId === 'team_a' ? 'team_b' : 'team_a';
        const giverId = gs.teams[activeTeamId].seatIds[(gs.teamTurnCounts[activeTeamId] || 0) % gs.teams[activeTeamId].seatIds.length];
        const giver = seated.find((s) => s.seatId === giverId);
        const teammate = seated.find((s) => gs.teams[activeTeamId].seatIds.includes(s.seatId) && s.seatId !== giverId);
        const watchdog = seated.find((s) => gs.teams[oppTeamId].seatIds.includes(s.seatId));

        // Activate JJ 2x on turn 0 (team_a) and try activating again on turn 2 (must fail!)
        if (turn === 0 || turn === 2) {
          rm.applyPlayerAction({ socketId: giver.sock.id, roomCode, action: { type: 'ACTIVATE_JJ' } });
          if (turn === 0) assert.equal(rm.getRoom(roomCode).gameState.jjActive, true);
          if (turn === 2) assert.equal(rm.getRoom(roomCode).gameState.jjActive, false, 'Team cannot reuse JJ 2x twice');
        }

        // Start turn
        rm.applyPlayerAction({ socketId: giver.sock.id, roomCode, action: { type: 'START_TURN' } });
        const activeState = rm.getRoom(roomCode).gameState;
        assert.equal(activeState.phase, 'TURN_ACTIVE');
        const secretCard = activeState.cards[activeState.cardIndex % activeState.cards.length];

        // Strict privacy check: TV and teammate must NEVER receive targetWord!
        const tvPub = hostSock.lastEvent(arcadeConfig.ARCADE_EVENTS.PUBLIC_STATE);
        const matePriv = teammate.sock.lastEvent(arcadeConfig.ARCADE_EVENTS.PRIVATE_STATE);
        if (containsAnswerText(tvPub, secretCard.targetWord) || containsAnswerText(matePriv, secretCard.targetWord)) {
          recordFinding({
            id: 'F-DSI-SECRET-WORD-LEAK',
            severity: 'P0',
            game: "Don't Say It!",
            area: 'Privacy',
            summary: 'Active targetWord leaked to TV publicBoardState or guessing teammate.',
            detail: `Card "${secretCard.targetWord}" leaked on turn ${turn + 1}.`,
          });
        }

        // Teammate tries to buzz -> must be ignored!
        const scoreBeforeIllegalBuzz = rm.getRoom(roomCode).gameState.teams[oppTeamId].score;
        rm.applyPlayerAction({ socketId: teammate.sock.id, roomCode, action: { type: 'BUZZ' } });
        assert.equal(rm.getRoom(roomCode).gameState.teams[oppTeamId].score, scoreBeforeIllegalBuzz, 'Teammate must not be allowed to buzz');

        // Giver scores 1 correct, uses 4 skips (only 3 allowed on adult_standard!), watchdog buzzes once
        rm.applyPlayerAction({ socketId: giver.sock.id, roomCode, action: { type: 'CORRECT' } });
        for (let sk = 0; sk < 4; sk += 1) {
          rm.applyPlayerAction({ socketId: giver.sock.id, roomCode, action: { type: 'SKIP' } });
        }
        assert.equal(rm.getRoom(roomCode).gameState.skipsUsed, 3, 'Max 3 skips per turn must be enforced');
        rm.applyPlayerAction({ socketId: watchdog.sock.id, roomCode, action: { type: 'BUZZ' } });
        assert.equal(rm.getRoom(roomCode).gameState.teams[oppTeamId].score, scoreBeforeIllegalBuzz + 50);

        // End turn via TIMER_EXPIRED
        rm.applyHostAction({ socketId: hostSock.id, roomCode, action: { type: 'TIMER_EXPIRED' } });
        assert.equal(rm.getRoom(roomCode).gameState.phase, 'TURN_SUMMARY');
        rm.applyHostAction({ socketId: hostSock.id, roomCode, action: { type: 'NEXT_TURN' } });
        checks += 1;
      }

      assert.equal(rm.getRoom(roomCode).gameState.phase, 'GAME_OVER');
      rm.closeRoom({ socketId: hostSock.id, roomCode });
    }
  }
  recordSuite("Don't Say It! (8p 4v4 × 5× classic_team + 5× lightning_45)", true, checks);
}

// ─── Suite 7: Car Mode (8 Passengers × 5× trivia_car + 5× wyr) ──

function runCarModeSuite() {
  let checks = 0;
  const triviaPack = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'triviaPack.json'), 'utf8'));
  const wyrPack = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'wouldYouRatherPack.json'), 'utf8'));
  const carSeats = PERSONAS.map((p, idx) => ({ seatId: `car_${idx + 1}`, name: p.name, emoji: p.emoji, tier: p.tier }));

  // 5x Road Trip Trivia
  for (let iter = 0; iter < ITERATIONS_PER_SECTION; iter += 1) {
    const qs = triviaPack.questions.slice(iter * 5, iter * 5 + 5);
    let state = triviaCar.createInitialState({ seats: carSeats, questions: qs, totalRounds: 5 });
    for (let r = 0; r < 5; r += 1) {
      const cueQ = triviaCar.getAudioCue(state);
      assert.ok(cueQ && cueQ.segments.length >= 2 && cueQ.segments[1].pauseAfterMs >= 500, 'Car audio cue must include pause before options');
      state = triviaCar.applyAction(state, { type: 'SHOW_HINT' });
      state = triviaCar.applyAction(state, { type: 'SHOW_HINT' });
      const curQ = state.questions[state.roundIndex];
      const seat = carSeats[r % carSeats.length];
      const isWrongTurn = r % 2 === 1;
      const pick = isWrongTurn ? ((curQ.correctIndex + 1) % curQ.options.length) : curQ.correctIndex;
      const scoreBefore = state.scores[seat.seatId];
      state = triviaCar.applyAction(state, { type: 'ANSWER_OPTION', optionIndex: pick, seatId: seat.seatId });
      assert.equal(state.phase, 'REVEAL');
      if (isWrongTurn) {
        assert.equal(state.lastCorrect, false);
        assert.equal(state.scores[seat.seatId], scoreBefore, 'Wrong Car Mode answer must award 0 pts');
      } else {
        assert.equal(state.lastCorrect, true);
        assert.equal(state.scores[seat.seatId], scoreBefore + 100);
      }
      state = triviaCar.applyAction(state, { type: 'NEXT_ROUND' });
      checks += 1;
    }
    assert.equal(state.phase, 'GAME_OVER');
  }

  // 5x Car Mode Split Decision
  for (let iter = 0; iter < ITERATIONS_PER_SECTION; iter += 1) {
    const prompts = wyrPack.prompts.filter((p) => !p.modifiers.includes('spicy_18')).slice(iter * 5, iter * 5 + 5);
    let state = wouldYouRather.createInitialState({ seats: carSeats, prompts, topology: 'car_mode', totalRounds: 5 });
    assert.equal(state.phaseEndsAt, null, 'Car Mode must not set countdown deadlines');
    for (let r = 0; r < 5; r += 1) {
      state = wouldYouRather.applyAction(state, { type: 'REVEAL_NOW' });
      assert.equal(state.phase, 'REVEAL_DEBATE');
      state = wouldYouRather.applyAction(state, { type: 'NEXT_ROUND' });
      checks += 1;
    }
    assert.equal(state.phase, 'GAME_OVER');
  }

  recordSuite('Car Mode (8 passengers × 5× trivia_car + 5× wyr)', true, checks);
}

// ─── Suite 8: Free-Text Judging False-Positive & False-Negative Audit ──

function runFreeTextJudgingAudit() {
  let checks = 0;

  // 1. False-positive traps: real DIFFERENT words sharing consonant skeleton or 1-edit distance!
  const falsePositiveCases = [
    { answer: 'Paris', wrong: 'Pears', tier: 'adult_standard' },
    { answer: 'Paris', wrong: 'Press', tier: 'adult_standard' },
    { answer: 'Pluto', wrong: 'Plate', tier: 'adult_standard' },
    { answer: 'Saturn', wrong: 'Strain', tier: 'adult_standard' },
    { answer: 'Canada', wrong: 'Candy', tier: 'adult_standard' },
    { answer: 'Mercury', wrong: 'Marker', tier: 'adult_standard' },
    { answer: 'Heart', wrong: 'Hurt', tier: 'adult_standard' },
    { answer: 'Spain', wrong: 'Spin', tier: 'adult_standard' },
    { answer: 'Mars', wrong: 'Cars', tier: 'adult_standard' },
    { answer: '1969', wrong: '1968', tier: 'adult_standard' },
    { answer: '1945', wrong: '1944', tier: 'family_k5' },
    { answer: '2000', wrong: '2001', tier: 'family_k5' },
    { answer: 'Iron', wrong: 'Ion', tier: 'family_k5' },
    { answer: 'Gold', wrong: 'Cold', tier: 'family_k5' },
    { answer: 'Nitrogen', wrong: 'Oxygen', tier: 'adult_standard' },
    { answer: 'Jupiter', wrong: 'Saturn', tier: 'adult_standard' },
    { answer: 'France', wrong: 'Frenzy', tier: 'adult_standard' },
  ];

  const falsePositives = [];
  for (const tc of falsePositiveCases) {
    const res = hybridJudge.judgeAnswerLocal({
      answer: tc.answer,
      acceptableAnswers: [],
      playerAnswer: tc.wrong,
      tier: tc.tier,
    });
    checks += 1;
    if (res.correct) {
      falsePositives.push(`${tc.answer} accepted "${tc.wrong}" via ${res.method} (tier=${tc.tier})`);
    }
  }
  if (falsePositives.length > 0) {
    recordFinding({
      id: 'F-JUDGE-FALSE-POSITIVES',
      severity: 'P1',
      game: 'Wedge Wars / Buzzer Blitz',
      area: 'Free-Text Answer Judging',
      summary: `hybridJudge.js accepted ${falsePositives.length}/${falsePositiveCases.length} deliberately wrong near-miss words (vowel-stripped phonetic / Levenshtein collisions).`,
      detail: falsePositives.join('; '),
    });
  }

  // 2. Numeric year trap on 4+ digit numbers in family_k5 (dist=1 allowed on len>=4!)
  const numericWrong = hybridJudge.judgeAnswerLocal({
    answer: '1776',
    acceptableAnswers: [],
    playerAnswer: '1775',
    tier: 'family_k5',
  });
  checks += 1;
  if (numericWrong.correct) {
    recordFinding({
      id: 'F-JUDGE-NUMERIC-TYPO',
      severity: 'P1',
      game: 'Wedge Wars / Buzzer Blitz',
      area: 'Free-Text Answer Judging',
      summary: 'hybridJudge.js applies Levenshtein typo tolerance to pure numeric answers/years, accepting wrong years/numbers.',
      detail: `Expected "1776", wrong guess "1775" accepted via ${numericWrong.method} on tier=family_k5.`,
    });
  }

  // 3. Valid typo tolerance check: fuzzyMatchAnswer ignores kids/family difficulty!
  const kidsTypoOnLongWord = hybridJudge.judgeAnswerLocal({
    answer: 'Photosynthesis',
    acceptableAnswers: [],
    playerAnswer: 'Fotosynthesys',
    tier: 'family_k5',
  });
  const wwFuzzySameWord = geminiClient.fuzzyMatchAnswer('Photosynthesis', 'Fotosynthesys', []);
  checks += 2;
  if (kidsTypoOnLongWord.correct && !wwFuzzySameWord) {
    recordFinding({
      id: 'F-JUDGE-WW-TIER-IGNORED',
      severity: 'P2',
      game: 'Wedge Wars',
      area: 'Free-Text Answer Judging',
      summary: 'geminiClient.fuzzyMatchAnswer() hardcodes tier="adult_standard", ignoring Kids/Family leniency in Wedge Wars offline mode.',
      detail: `"Fotosynthesys" for "Photosynthesis" passes hybridJudge(family_k5) but fails fuzzyMatchAnswer() (server/geminiClient.js:569).`,
    });
  }

  // 4. Scan real triviaBank.json freeText + finalWager & jeopardyPack.json clues with P2 minor typos
  const triviaBank = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'triviaBank.json'), 'utf8'));
  const jeopardyPack = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'jeopardyPack.json'), 'utf8'));
  let bankTested = 0;
  let bankTypoAccepted = 0;
  for (const section of ['freeText', 'finalWager']) {
    for (const diff of ['standard', 'family']) {
      const items = (triviaBank[section] && triviaBank[section][diff]) || [];
      for (const item of items) {
        if (!item || typeof item.answer !== 'string' || !item.answer.trim()) continue;
        bankTested += 1;
        const exact = geminiClient.fuzzyMatchAnswer(item.answer, item.answer, item.acceptableAnswers || []);
        assert.equal(exact, true, `Exact bank answer failed (${section}/${diff}): ${item.answer}`);
        const wrong = geminiClient.fuzzyMatchAnswer(item.answer, 'zzqwx wrong answer 98765', item.acceptableAnswers || []);
        assert.equal(wrong, false, `Gibberish wrong answer accepted (${section}/${diff}): ${item.answer}`);
        const typo = makeTypo(item.answer);
        if (geminiClient.fuzzyMatchAnswer(item.answer, typo, item.acceptableAnswers || [])) {
          bankTypoAccepted += 1;
        }
        checks += 2;
      }
    }
  }
  let bbCluesTested = 0;
  for (const board of jeopardyPack.boards || []) {
    for (const cat of board.categories || []) {
      for (const clue of cat.clues || []) {
        bbCluesTested += 1;
        const exact = hybridJudge.judgeAnswerLocal({
          answer: clue.answer,
          acceptableAnswers: clue.acceptableAnswers || [],
          playerAnswer: clue.answer,
          tier: 'adult_standard',
        });
        assert.equal(exact.correct, true, `Exact Buzzer Blitz answer failed: ${clue.answer}`);
        const wrong = hybridJudge.judgeAnswerLocal({
          answer: clue.answer,
          acceptableAnswers: clue.acceptableAnswers || [],
          playerAnswer: 'zzqwx wrong answer 98765',
          tier: 'adult_standard',
        });
        assert.equal(wrong.correct, false, `Gibberish wrong answer accepted for BB clue: ${clue.answer}`);
        checks += 2;
      }
    }
  }

  recordSuite(
    'Free-Text Judging False-Positive / Typo Audit',
    true,
    checks,
    `triviaBank.freeText=${bankTested} (typoAccept=${bankTypoAccepted}/${bankTested}), jeopardyClues=${bbCluesTested}, falsePositives=${falsePositives.length}/${falsePositiveCases.length}`
  );
}

// ─── Suite 9: Content-Spoiler & Self-Giving Answer Audit ─────

function escapeRegex(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function textContainsAnswerWord(text, answer) {
  const cleanAns = String(answer || '').trim();
  if (cleanAns.length < 4) return false;
  const re = new RegExp(`\\b${escapeRegex(cleanAns)}\\b`, 'i');
  return re.test(String(text || ''));
}

function runContentSpoilerAudit() {
  let checks = 0;
  const triviaBank = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'triviaBank.json'), 'utf8'));
  const jeopardyPack = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'jeopardyPack.json'), 'utf8'));
  const triviaPack = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'triviaPack.json'), 'utf8'));
  const tabooPack = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'tabooPack.json'), 'utf8'));

  // 1. Wedge Wars Close Call: parenthesized numeric/ranking spoilers in >=3 options
  const closeCallSpoilers = [];
  for (const diff of ['family', 'standard']) {
    for (const q of (triviaBank.closeCall && triviaBank.closeCall[diff]) || []) {
      checks += 1;
      const opts = Array.isArray(q.rankedAnswers) ? q.rankedAnswers : [];
      const numericParenOpts = opts.filter((o) => /\([^)]*\d[^)]*\)/.test(String(o)));
      if (numericParenOpts.length >= 3) {
        closeCallSpoilers.push(`[${diff}] "${q.question}" -> ${opts.slice(0, 3).join(' | ')}...`);
      }
    }
  }
  if (closeCallSpoilers.length > 0) {
    recordFinding({
      id: 'F-WW-CLOSECALL-OPTION-SPOILER',
      severity: 'P0',
      game: 'Wedge Wars',
      area: 'Close Call Data / Spoiler',
      summary: `${closeCallSpoilers.length}/42 Close Call questions bake the numeric/ranking answer into rankedAnswers options in parentheses.`,
      detail: closeCallSpoilers.slice(0, 6).join(' ; ') + (closeCallSpoilers.length > 6 ? ` (+${closeCallSpoilers.length - 6} more)` : ''),
    });
  }

  // 2. Wedge Wars MC / Blitz / Switchagories / FreeText / FinalWager: question text leaks answer
  const wwSelfSpoilers = [];
  for (const sec of ['mc', 'blitz', 'switchagories']) {
    for (const diff of ['family', 'standard']) {
      const bucket = triviaBank[sec] && triviaBank[sec][diff];
      const items = Array.isArray(bucket) ? bucket : Object.values(bucket || {}).flat();
      for (const q of items) {
        checks += 1;
        const ans = q && Array.isArray(q.options) ? q.options[q.correctIndex] : '';
        if (textContainsAnswerWord(q && q.question, ans)) {
          wwSelfSpoilers.push(`${sec}/${diff}: "${q.question}" [ANS: ${ans}]`);
        }
      }
    }
  }
  for (const sec of ['freeText', 'finalWager']) {
    for (const diff of ['family', 'standard']) {
      for (const q of (triviaBank[sec] && triviaBank[sec][diff]) || []) {
        checks += 1;
        if (textContainsAnswerWord(q && q.question, q && q.answer)) {
          wwSelfSpoilers.push(`${sec}/${diff}: "${q.question}" [ANS: ${q.answer}]`);
        }
      }
    }
  }
  if (wwSelfSpoilers.length > 0) {
    recordFinding({
      id: 'F-WW-QUESTION-SELF-SPOILER',
      severity: 'P1',
      game: 'Wedge Wars',
      area: 'Trivia Bank Content',
      summary: `${wwSelfSpoilers.length} Wedge Wars question(s) contain their own exact answer inside the question text.`,
      detail: wwSelfSpoilers.slice(0, 5).join(' ; '),
    });
  }

  // 3. Buzzer Blitz: clue or hint1/hint2 contains exact answer
  const bbSelfSpoilers = [];
  for (const board of jeopardyPack.boards || []) {
    for (const cat of board.categories || []) {
      for (const clue of cat.clues || []) {
        checks += 2;
        if (textContainsAnswerWord(clue.clue, clue.answer)) {
          bbSelfSpoilers.push(`clue ${clue.id}: "${clue.clue}" [ANS: ${clue.answer}]`);
        }
        if (textContainsAnswerWord(`${clue.hint1 || ''} ${clue.hint2 || ''}`, clue.answer)) {
          bbSelfSpoilers.push(`hint ${clue.id}: H1="${clue.hint1}" H2="${clue.hint2}" [ANS: ${clue.answer}]`);
        }
      }
    }
  }
  if (bbSelfSpoilers.length > 0) {
    recordFinding({
      id: 'F-BB-CLUE-OR-HINT-SPOILER',
      severity: 'P1',
      game: 'Buzzer Blitz',
      area: 'Jeopardy Pack Content',
      summary: `${bbSelfSpoilers.length} Buzzer Blitz clue(s) or hint(s) contain the exact answer.`,
      detail: bbSelfSpoilers.slice(0, 5).join(' ; '),
    });
  }

  // 4. Car Mode Trivia: question or hint1/hint2 contains exact correct option
  const carSelfSpoilers = [];
  for (const q of triviaPack.questions || []) {
    checks += 2;
    const ans = Array.isArray(q.options) ? q.options[q.correctIndex] : '';
    if (textContainsAnswerWord(q.question, ans)) {
      carSelfSpoilers.push(`Q ${q.id}: "${q.question}" [ANS: ${ans}]`);
    }
    if (textContainsAnswerWord(`${q.hint1 || ''} ${q.hint2 || ''}`, ans)) {
      carSelfSpoilers.push(`Hint ${q.id}: H1="${q.hint1}" H2="${q.hint2}" [ANS: ${ans}]`);
    }
  }
  if (carSelfSpoilers.length > 0) {
    recordFinding({
      id: 'F-CAR-QUESTION-OR-HINT-SPOILER',
      severity: 'P1',
      game: 'Car Mode',
      area: 'Trivia Pack Content',
      summary: `${carSelfSpoilers.length} Car Mode trivia question(s) or hint(s) contain the exact answer.`,
      detail: carSelfSpoilers.slice(0, 5).join(' ; '),
    });
  }

  // 5. Don't Say It!: forbidden word equals or shares 4+ char root/substring with target word
  const tabooOverlap = [];
  const tabooStemOverlap = [];
  for (const c of tabooPack.cards || []) {
    checks += 1;
    const tw = String(c.targetWord || '').trim().toLowerCase();
    const twWords = tw.split(/[^a-z0-9]+/).filter((w) => w.length >= 4);
    for (const fw of c.forbiddenWords || []) {
      const fLow = String(fw || '').trim().toLowerCase();
      if (!tw || !fLow) continue;
      if (fLow === tw) {
        tabooOverlap.push(`${c.id}: "${c.targetWord}"`);
      } else if (twWords.some((w) => fLow.includes(w)) || (fLow.length >= 4 && tw.includes(fLow))) {
        tabooStemOverlap.push(`${c.id}: target="${c.targetWord}" vs forbidden="${fw}"`);
      }
    }
  }
  if (tabooOverlap.length > 0) {
    recordFinding({
      id: 'F-DSI-TARGET-IN-FORBIDDEN',
      severity: 'P2',
      game: "Don't Say It!",
      area: 'Taboo Pack Content',
      summary: `${tabooOverlap.length} Don't Say It! card(s) repeat the target word in forbiddenWords.`,
      detail: tabooOverlap.slice(0, 5).join(' ; '),
    });
  }
  if (tabooStemOverlap.length > 0) {
    recordFinding({
      id: 'F-DSI-STEM-OVERLAP',
      severity: 'P2',
      game: "Don't Say It!",
      area: 'Taboo Pack Content',
      summary: `${tabooStemOverlap.length} Don't Say It! card(s) have a forbidden word that shares a root/compound part with the target word (redundant forbidden slot).`,
      detail: tabooStemOverlap.slice(0, 8).join(' ; ') + (tabooStemOverlap.length > 8 ? ` (+${tabooStemOverlap.length - 8} more)` : ''),
    });
  }

  // 6. Option-length giveaway & duplicate-option audit across MC / Blitz / Switchagories / Car Mode Trivia
  const lengthGiveaways = [];
  const dupOptions = [];
  const posDist = { triviaBank: [0, 0, 0, 0], triviaPack: [0, 0, 0, 0] };

  function inspectMcItem(sourceLabel, q, distArr) {
    if (!q || !Array.isArray(q.options) || q.options.length < 2) return;
    checks += 2;
    const normOpts = q.options.map((o) => String(o || '').trim().toLowerCase().replace(/\s+/g, ' '));
    const seen = new Set();
    for (const no of normOpts) {
      if (seen.has(no)) {
        dupOptions.push(`${sourceLabel}: "${q.question}" has duplicate option "${no}"`);
        break;
      }
      seen.add(no);
    }
    if (Number.isInteger(q.correctIndex) && q.correctIndex >= 0 && q.correctIndex < q.options.length) {
      if (distArr && q.correctIndex < 4) distArr[q.correctIndex] += 1;
      const corrLen = String(q.options[q.correctIndex] || '').trim().length;
      const decoyLens = q.options
        .filter((_, idx) => idx !== q.correctIndex)
        .map((o) => String(o || '').trim().length);
      const maxDecoy = Math.max(...decoyLens, 1);
      const avgDecoy = decoyLens.reduce((a, b) => a + b, 0) / Math.max(1, decoyLens.length);
      if (corrLen >= avgDecoy * 2.2 && (corrLen - maxDecoy) >= 18) {
        lengthGiveaways.push(`${sourceLabel}: "${q.question}" [correctLen=${corrLen} vs maxDecoy=${maxDecoy}: "${q.options[q.correctIndex]}"]`);
      }
    }
  }

  for (const sec of ['mc', 'blitz', 'switchagories']) {
    for (const diff of ['family', 'standard']) {
      const bucket = triviaBank[sec] && triviaBank[sec][diff];
      const items = Array.isArray(bucket) ? bucket : Object.values(bucket || {}).flat();
      for (const q of items) inspectMcItem(`${sec}/${diff}`, q, posDist.triviaBank);
    }
  }
  for (const q of triviaPack.questions || []) {
    inspectMcItem(`triviaPack/${q.id}`, q, posDist.triviaPack);
  }
  for (const diff of ['family', 'standard']) {
    for (const q of (triviaBank.grabBag && triviaBank.grabBag[diff]) || []) {
      checks += 1;
      const opts = q.allOptions || [...(q.correctOptions || []), ...(q.decoyOptions || [])];
      const seen = new Set();
      for (const o of opts) {
        const key = String(o || '').trim().toLowerCase();
        if (seen.has(key)) {
          dupOptions.push(`grabBag/${diff}: "${q.question}" has duplicate option "${o}"`);
          break;
        }
        seen.add(key);
      }
    }
  }

  if (dupOptions.length > 0) {
    recordFinding({
      id: 'F-PACK-DUPLICATE-OPTIONS',
      severity: 'P1',
      game: 'Wedge Wars / Car Mode',
      area: 'Question Pack Content',
      summary: `${dupOptions.length} question(s) contain duplicate options within the same question.`,
      detail: dupOptions.slice(0, 6).join(' ; '),
    });
  }
  if (lengthGiveaways.length > 0) {
    recordFinding({
      id: 'F-PACK-LENGTH-GIVEAWAY',
      severity: 'P2',
      game: 'Wedge Wars / Car Mode',
      area: 'Question Pack Content',
      summary: `${lengthGiveaways.length} MC question(s) have a correct option >=2.2x longer and >=18 chars longer than decoys (obvious length giveaway).`,
      detail: lengthGiveaways.slice(0, 6).join(' ; '),
    });
  }
  // Check severe answer-position skew (>40% or <12% on any slot A-D)
  for (const [label, arr] of Object.entries(posDist)) {
    const total = arr.reduce((a, b) => a + b, 0);
    if (total < 20) continue;
    const pcts = arr.map((n) => Math.round((n / total) * 100));
    if (pcts.some((p) => p > 40 || p < 12)) {
      recordFinding({
        id: `F-PACK-POS-BIAS-${label.toUpperCase()}`,
        severity: 'P2',
        game: label === 'triviaBank' ? 'Wedge Wars' : 'Car Mode',
        area: 'Answer Position Balance',
        summary: `${label} correctIndex distribution is skewed (${pcts.join('% / ')}% across A/B/C/D).`,
        detail: `Counts: [${arr.join(', ')}] across ${total} questions.`,
      });
    }
  }

  recordSuite(
    'Content-Spoiler & Pack Integrity Audit (All Packs)',
    true,
    checks,
    `closeCallSpoilers=${closeCallSpoilers.length}, wwSelf=${wwSelfSpoilers.length}, bbSelf=${bbSelfSpoilers.length}, carSelf=${carSelfSpoilers.length}, tabooStem=${tabooStemOverlap.length}, dupOpts=${dupOptions.length}, lenGiveaway=${lengthGiveaways.length}`
  );
}

// ─── Suite 10: Real-Time Wall-Clock, Audio & Network Chaos ───

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runWallClockAndChaosSuite() {
  let checks = 0;
  const CarAudioEngine = require('../public/arcade/carAudioEngine');

  // 1. Wedge Wars: real wall-clock mid-question reconnect + Host TV refresh (syncHostState)
  const prevOffline = process.env.WEDGE_WARS_OFFLINE_ONLY;
  process.env.WEDGE_WARS_OFFLINE_ONLY = 'true';
  try {
    const broadcasts = [];
    const io = { emit(event, data) { broadcasts.push({ event, data }); } };
    const gm = new GameManager(io);
    const host1 = makeMockSocket('chaos-host-1');
    const p1 = makeMockSocket('chaos-p1');
    const p2 = makeMockSocket('chaos-p2');
    const p3 = makeMockSocket('chaos-p3');
    gm.hostSocket = host1;
    gm.addPlayer(p1, 'ChaosAva', '🦊');
    gm.addPlayer(p2, 'ChaosBen', '🚀');
    gm.addPlayer(p3, 'ChaosCal', '🦉');
    const p1Tok = p1.lastEvent(EVENTS.JOIN_SUCCESS).reconnectToken;

    await gm.startGame({ totalRounds: 3, difficulty: 'standard', offlineOnly: true, enabledRoundTypes: ['standard', 'steal', 'grabBag'] });
    gm.advance(GAME_STATES.ROUND_INTRO);
    assert.equal(gm.state, GAME_STATES.QUESTION_ACTIVE);
    const initialRemaining = gm.timerEndTime ? (gm.timerEndTime - Date.now()) : 0;

    // Wait real wall-clock 350ms, simulate phone sleep + reconnect
    await sleep(350);
    gm.removePlayer(p1.id);
    const p1Back = makeMockSocket('chaos-p1-reconn');
    gm.addPlayer(p1Back, 'ChaosAva', '🦊', p1.id, false, 8, p1Tok);
    const restoredQ = p1Back.lastEvent(EVENTS.GAME_QUESTION_PLAYER);
    checks += 1;
    if (!restoredQ) {
      recordFinding({
        id: 'F-CHAOS-WW-RECONN-NO-Q',
        severity: 'P1',
        game: 'Wedge Wars',
        area: 'Reconnect / Wall-Clock',
        summary: 'Reconnecting mid-question in Wedge Wars did not resend game:questionPlayer to the player phone.',
        detail: `State=${gm.state}, emitted events=${p1Back.emitted.map((e) => e.event).join(',')}`,
      });
    } else if (typeof restoredQ.timerSeconds === 'number' && initialRemaining > 0 && restoredQ.timerSeconds * 1000 > initialRemaining + 1000) {
      recordFinding({
        id: 'F-CHAOS-WW-TIMER-DRIFT',
        severity: 'P2',
        game: 'Wedge Wars',
        area: 'Reconnect / Wall-Clock',
        summary: 'Reconnected Wedge Wars phone received a non-decremented full timer instead of remaining time.',
        detail: `timerSeconds=${restoredQ.timerSeconds}, initialRemainingMs=${initialRemaining}`,
      });
    }

    // Host TV mid-question refresh (syncHostState)
    const host2 = makeMockSocket('chaos-host-2');
    gm.hostSocket = host2;
    gm.syncHostState(host2);
    const syncedHostQ = host2.lastEvent(EVENTS.GAME_QUESTION);
    checks += 1;
    if (!syncedHostQ) {
      recordFinding({
        id: 'F-CHAOS-WW-HOST-REFRESH',
        severity: 'P1',
        game: 'Wedge Wars',
        area: 'Host TV Refresh',
        summary: 'Refreshing Host TV mid-question did not restore GAME_QUESTION via syncHostState().',
        detail: `State=${gm.state}, emitted=${host2.emitted.map((e) => e.event).join(',')}`,
      });
    }
    gm._clearTimer();
    gm._clearStealWindow();
  } finally {
    if (prevOffline === undefined) delete process.env.WEDGE_WARS_OFFLINE_ONLY;
    else process.env.WEDGE_WARS_OFFLINE_ONLY = prevOffline;
  }

  // 2. Arcade Host TV refresh (RECLAIM_HOST) mid-phase across all 4 /arcade games + real-time Buzzer Blitz 400ms early-buzz lockout!
  for (const cfg of [
    { gameId: 'would_you_rather', mode: 'split_vote' },
    { gameId: 'jeopardy', mode: 'host_mc' },
    { gameId: 'out_of_context', mode: 'judge_pick' },
    { gameId: 'dont_say_it', mode: 'classic_team' },
  ]) {
    const ns = makeMockArcadeNamespace();
    const rm = createRoomManager({
      namespace: ns,
      seatJoinLimiter: auth.createRateLimiter({ max: 100, windowMs: 60 * 1000 }),
    });
    const hostA = ns.register(makeMockSocket(`reclaim-hostA-${cfg.gameId}`));
    const created = rm.createRoom({
      hostSocket: hostA,
      hostUser: { id: 10, username: 'ChaosHost' },
      gameId: cfg.gameId,
      mode: cfg.mode,
      topology: 'living_room',
      clientIp: '10.10.0.1',
    });
    assert.equal(created.ok, true);
    const code = created.room.code;
    const hostToken = created.room.hostReconnectToken;
    const pSockets = [];
    for (let i = 0; i < 4; i += 1) {
      const ps = ns.register(makeMockSocket(`reclaim-p${i}-${cfg.gameId}`));
      const jr = rm.joinRoom({ socket: ps, roomCode: code, name: `ChaosP${i}`, emoji: '🦊', tier: 'adult_standard', confirmed18Plus: true, clientIp: `10.10.0.${10 + i}` });
      assert.equal(jr.ok, true);
      pSockets.push({ sock: ps, seatId: jr.seat.seatId, token: jr.seat.reconnectToken });
    }
    assert.equal(rm.startGame({ socketId: hostA.id, roomCode: code }).ok, true);

    // Host disconnects and reconnects with a new socket via reclaimHost
    rm.handleDisconnect(hostA.id);
    const hostB = ns.register(makeMockSocket(`reclaim-hostB-${cfg.gameId}`));
    const rec = rm.reclaimHost({ socket: hostB, roomCode: code, hostToken, hostUser: { id: 10, username: 'ChaosHost' }, clientIp: '10.10.0.1' });
    assert.equal(rec.ok, true, `reclaimHost failed for ${cfg.gameId}: ${rec.error}`);
    assert.ok(hostB.lastEvent(arcadeConfig.ARCADE_EVENTS.PUBLIC_STATE), `${cfg.gameId} reclaimed host must receive PUBLIC_STATE`);
    assert.ok(hostB.lastEvent(arcadeConfig.ARCADE_EVENTS.MC_STATE), `${cfg.gameId} reclaimed host must receive MC_STATE`);
    checks += 2;

    // Real-time 400ms early-buzz lockout + jitter race on Buzzer Blitz
    if (cfg.gameId === 'jeopardy') {
      const room = rm.getRoom(code);
      // Pick first non-Double-J clue
      let pickC = 0;
      let pickR = 0;
      outer: for (let c = 0; c < room.gameState.board.categories.length; c += 1) {
        for (let r = 0; r < room.gameState.board.categories[c].clues.length; r += 1) {
          if (!room.gameState.board.categories[c].clues[r].isDoubleJ) { pickC = c; pickR = r; break outer; }
        }
      }
      rm.applyPlayerAction({ socketId: pSockets[0].sock.id, roomCode: code, action: { type: 'SELECT_CLUE', categoryIndex: pickC, clueIndex: pickR } });
      assert.equal(rm.getRoom(code).gameState.phase, 'CLUE_READING');
      // P0 early-buzzes -> gets 400ms lockout
      rm.applyPlayerAction({ socketId: pSockets[0].sock.id, roomCode: code, action: { type: 'BUZZ' } });
      rm.applyHostAction({ socketId: hostB.id, roomCode: code, action: { type: 'OPEN_BUZZ' } });
      const nonce = rm.getRoom(code).gameState.buzzNonce;
      // Immediately (within <50ms) P0 tries to buzz -> MUST be blocked by 400ms lockout!
      rm.applyPlayerAction({ socketId: pSockets[0].sock.id, roomCode: code, action: { type: 'BUZZ', nonce } });
      assert.equal(rm.getRoom(code).gameState.buzzedSeatId, null, 'Early buzzer must stay locked out within 400ms');
      // Wait real 450ms wall-clock -> now P0 CAN buzz cleanly!
      await sleep(450);
      rm.applyPlayerAction({ socketId: pSockets[0].sock.id, roomCode: code, action: { type: 'BUZZ', nonce } });
      assert.equal(rm.getRoom(code).gameState.buzzedSeatId, pSockets[0].seatId, 'Player must be able to buzz after 400ms lockout expires');
      checks += 2;
    }

    rm.closeRoom({ socketId: hostB.id, roomCode: code });
  }

  // 3. CarAudioEngine rapid Next/Replay overlap chaos (speech cancel + Web Audio oscillator check)
  const spokenTexts = [];
  let cancelCalls = 0;
  let activeOscillators = 0;
  let maxConcurrentOscillators = 0;
  const mockWin = {
    AudioContext: function MockAudioCtx() {
      this.state = 'running';
      this.currentTime = 0;
      this.destination = {};
      this.createOscillator = () => ({
        type: 'triangle',
        frequency: { setValueAtTime() {} },
        connect() {},
        start() {
          activeOscillators += 1;
          if (activeOscillators > maxConcurrentOscillators) maxConcurrentOscillators = activeOscillators;
        },
        stop(when) {
          if (when === undefined && activeOscillators > 0) activeOscillators -= 1;
        },
      });
      this.createGain = () => ({
        gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
        connect() {},
      });
    },
    SpeechSynthesisUtterance: function MockUtt(text) { this.text = text; },
    speechSynthesis: {
      cancel() { cancelCalls += 1; },
      speak(utt) {
        spokenTexts.push(utt.text);
        setTimeout(() => { if (utt.onend) utt.onend(); }, 60);
      },
    },
  };
  const audio = CarAudioEngine.createCarAudioEngine({
    windowObj: mockWin,
    bluetoothSettleMs: 10,
    defaultPauseAfterMs: 10,
  });
  const pCue1 = audio.playRadioCue({ stinger: 'roundStart', segments: [{ text: 'Q1', pauseAfterMs: 20 }] });
  await sleep(15);
  const pCue2 = audio.playRadioCue({ stinger: 'roundStart', segments: [{ text: 'Q2', pauseAfterMs: 20 }] });
  const [res1, res2] = await Promise.all([pCue1, pCue2]);
  assert.equal(res1.cancelled, true, 'Rapid second playRadioCue must cancel first speech cue');
  assert.equal(res2.played, true, 'Latest playRadioCue must complete');
  assert.ok(cancelCalls >= 2, 'speechSynthesis.cancel must fire on overlap');
  checks += 3;
  if (maxConcurrentOscillators > 3) {
    recordFinding({
      id: 'F-CAR-AUDIO-STINGER-OVERLAP',
      severity: 'P3',
      game: 'Car Mode',
      area: 'Audio Overlap',
      summary: 'Rapidly triggering playRadioCue() cancels speechSynthesis cleanly, but does not stop already-started Web Audio stinger oscillators.',
      detail: `Two rapid roundStart cues spawned ${maxConcurrentOscillators} active oscillators concurrently (expected <=3 when cancelled).`,
    });
  }

  recordSuite(
    'Real-Time Wall-Clock, Audio & Network Chaos',
    true,
    checks,
    `reclaimHost=4/4, buzzLockout400ms=PASS, speechCancel=${cancelCalls}, maxOsc=${maxConcurrentOscillators}`
  );
}

// ─── Main Runner ─────────────────────────────────────────────

async function main() {
  const args = process.argv.slice(2);
  const jsonIdx = args.indexOf('--json');
  const jsonOutPath = jsonIdx >= 0 && args[jsonIdx + 1] ? args[jsonIdx + 1] : null;

  console.log('=== Double J\'s Arcade — 8-Player Persona Soak Harness ===\n');
  const t0 = Date.now();

  await runHttpAndStaticSuite();
  await runWedgeWars8PlayerSuite();
  runWifiRateLimitAndAgeGateSuite();
  runSplitDecisionSuite();
  runBuzzerBlitzSuite();
  runOutOfContextSuite();
  runDontSayItSuite();
  runCarModeSuite();
  runFreeTextJudgingAudit();
  runContentSpoilerAudit();
  await runWallClockAndChaosSuite();

  const elapsedMs = Date.now() - t0;
  const totalChecks = suiteStats.reduce((s, x) => s + x.checks, 0);

  console.log('Suites:');
  for (const s of suiteStats) {
    console.log(`  [PASS] ${s.name} (${s.checks} checks)${s.notes ? ` — ${s.notes}` : ''}`);
  }

  console.log(`\nFindings Discovered (${findings.length}):`);
  if (findings.length === 0) {
    console.log('  None!');
  } else {
    for (const f of findings) {
      console.log(`  - [${f.severity}] ${f.id} (${f.game} / ${f.area}): ${f.summary}`);
      console.log(`    Detail: ${f.detail}`);
    }
  }

  console.log(`\nCompleted ${totalChecks} checks across ${suiteStats.length} suites in ${elapsedMs}ms.`);

  if (jsonOutPath) {
    fs.writeFileSync(jsonOutPath, JSON.stringify({ elapsedMs, totalChecks, suites: suiteStats, findings }, null, 2), 'utf8');
    console.log(`JSON report written to ${jsonOutPath}`);
  }
}

main().catch((err) => {
  console.error('\n[PLAYTEST HARNESS ERROR]', err && err.stack ? err.stack : err);
  process.exit(1);
});
