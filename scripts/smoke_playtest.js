#!/usr/bin/env node
'use strict';

/* ============================================================
   Double J's Arcade Party Game — Reusable Headless Smoke Playtest
   Expects: Node.js >=18 (or >=24) and local repository files; no API key or external test deps required.
   Writes: stdout only (ephemeral PORT=0 HTTP + in-process Socket.IO smoke run; zero disk writes).
   Zero external test dependencies:
   1. Boots real Express/Socket.IO server on PORT=0 and checks
      HTTP 200 on TV, Player, /api/server-info, and shared JS.
   2. Drives a full 2-player 7-round Wedge Wars match (all 7
      round types + Steal buzz + Free-Text override + Grab Bag
      elimination + Wedge Pick + mid-game reconnect + Endgame +
      Game Over) plus a 3-player Imposter round in-process.
   ============================================================ */

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');

const GameManager = require('../server/gameManager');
const ImposterManager = require('../server/imposterManager');
const {
  EVENTS,
  GAME_STATES,
  IMPOSTER_STATES,
  ROUND_TYPES,
} = require('../public/shared/socket-helpers');

function makeSocket(id) {
  return {
    id,
    emitted: [],
    emit(event, data) {
      this.emitted.push({ event, data });
    },
  };
}

async function runHttpSmoke() {
  const serverPath = path.join(__dirname, '..', 'server', 'index.js');
  const child = spawn(process.execPath, [serverPath], {
    env: { ...process.env, PORT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stdout = '';
  let stderr = '';
  const boundPort = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Server did not start within 5s.\nSTDOUT:\n${stdout}\nSTDERR:\n${stderr}`));
    }, 5000);

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
      const match = stdout.match(/http:\/\/localhost:(\d+)\/wedge-wars\/tv/);
      if (match) {
        clearTimeout(timer);
        resolve(parseInt(match[1], 10));
      }
    });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Server exited prematurely with code ${code}.\nSTDERR:\n${stderr}`));
    });
  });

  try {
    assert.ok(boundPort > 0, `Expected ephemeral port > 0, got ${boundPort}`);
    const base = `http://127.0.0.1:${boundPort}`;
    for (const route of ['/wedge-wars/tv', '/wedge-wars/play/', '/api/server-info', '/shared/socket-helpers.js']) {
      const res = await fetch(`${base}${route}`);
      assert.equal(res.status, 200, `Expected 200 OK for ${route}, got ${res.status}`);
    }
    const info = await (await fetch(`${base}/api/server-info`)).json();
    assert.equal(info.port, boundPort, '/api/server-info must report actual bound port');
  } finally {
    await new Promise((resolve) => {
      const killTimer = setTimeout(() => {
        child.kill('SIGKILL');
        resolve();
      }, 2000);
      child.once('exit', () => {
        clearTimeout(killTimer);
        resolve();
      });
      child.kill('SIGTERM');
    });
  }

  return boundPort;
}

async function runWedgeWarsSmoke() {
  const broadcasts = [];
  const io = { emit(event, data) { broadcasts.push({ event, data }); } };
  const gm = new GameManager(io);
  const host = makeSocket('host-tv');
  const p1 = makeSocket('p-alice');
  const p2 = makeSocket('p-bob');
  gm.hostSocket = host;
  gm.addPlayer(p1, 'Alice', '🦊');
  gm.addPlayer(p2, 'Bob', '🚀');

  try {
    await gm.startGame({ totalRounds: 7, difficulty: 'standard', testMode: true, finalWager: true });
    assert.equal(gm.state, GAME_STATES.ROUND_INTRO);

    const seenRoundTypes = new Set();
    for (let r = 0; r < 7; r++) {
      const roundData = gm.questions.rounds[r];
      seenRoundTypes.add(roundData.roundType);
      gm.advance(GAME_STATES.ROUND_INTRO);
      assert.equal(gm.state, GAME_STATES.QUESTION_ACTIVE);

      if (roundData.roundType === 'switchagories') {
        gm.handleCategoryPick(p1.id, 'geo');
        gm.handleCategoryPick(p2.id, 'hist');
        await gm.submitAnswer(p1.id, 1, Date.now());
        await gm.submitAnswer(p2.id, 0, Date.now());
        assert.equal(gm.state, GAME_STATES.ANSWER_REVEAL);
      } else if (roundData.roundType === 'steal') {
        const spotId = gm.stealSpotlightPlayerId;
        const otherId = spotId === p1.id ? p2.id : p1.id;
        const q = roundData.questions[0];
        const wrongIdx = (q.correctIndex + 1) % 4;
        await gm.submitAnswer(spotId, wrongIdx, Date.now());
        assert.equal(gm.state, GAME_STATES.STEAL_ACTIVE);
        gm.handleBuzz(otherId);
        await gm.submitStealAnswer(otherId, q.correctIndex);
        assert.equal(gm.state, GAME_STATES.ANSWER_REVEAL);
      } else if (roundData.roundType === 'grabBag') {
        const q = roundData.questions[0];
        const firstId = gm.grabBagState.turnOrder[0];
        const secondId = gm.grabBagState.turnOrder[1];
        const goodIdx = q.correctIndices[0];
        const badIdx = q.allOptions.findIndex((_, idx) => !q.correctIndices.includes(idx));
        gm.submitGrabBagPick(firstId, goodIdx);
        gm.submitGrabBagPick(secondId, badIdx);
        assert.equal(gm.grabBagState.eliminatedPlayers.has(secondId), true);
      } else if (roundData.roundType === 'freeText') {
        const q = roundData.questions[0];
        await gm.submitAnswer(p1.id, q.answer, Date.now());
        await gm.submitAnswer(p2.id, '', Date.now());
        assert.equal(gm.state, GAME_STATES.ANSWER_REVEAL);
        gm.overrideVerdict(p2.id, true);
      } else {
        // standard, blitz, closeCall
        await gm.submitAnswer(p1.id, 0, Date.now());
        await gm.submitAnswer(p2.id, 1, Date.now());
        assert.equal(gm.state, GAME_STATES.ANSWER_REVEAL);
      }

      // Mid-game reconnect smoke on Round 1
      if (r === 1) {
        gm.removePlayer(p1.id);
        const p1Reconn = makeSocket('p-alice-reconn');
        gm.addPlayer(p1Reconn, 'Alice', '🦊', p1.id);
        p1.id = p1Reconn.id;
        p1.emitted = p1Reconn.emitted;
        assert.ok(gm.players.has(p1.id), 'Reconnected player must remain active');
      }

      // Advance remaining questions to finish round cleanly
      gm.currentQuestionIndex = roundData.questions.length;
      gm.endRound();
      assert.equal(gm.state, GAME_STATES.ROUND_RESULTS);

      // Pick any earned wedges
      for (const player of gm.players.values()) {
        while ((player.pendingWedges || 0) > 0) {
          const openCat = ['geo', 'ent', 'hist', 'art', 'sci', 'sport'].find((c) => !player.wedges[c]);
          if (!openCat) break;
          gm.handleWedgePick(player.id, openCat);
        }
      }

      gm.advance(GAME_STATES.ROUND_RESULTS);
    }

    assert.equal(seenRoundTypes.size, ROUND_TYPES.length, 'All 7 round types must run in a 7-round match');
    // Final Wager Finale: STAKE -> QUESTION -> REVEAL -> ENDGAME -> GAME_OVER
    // Allow microtask queue for async startStake() / reveal() to settle
    await new Promise((r) => setImmediate(r));
    assert.equal(gm.state, GAME_STATES.FINAL_WAGER_STAKE, 'Last round must enter FINAL_WAGER_STAKE');
    gm.submitFinalWager(p1.id, 200);
    gm.submitFinalWager(p2.id, 100);
    assert.equal(gm.state, GAME_STATES.FINAL_WAGER_QUESTION, 'All wagers locked must enter FINAL_WAGER_QUESTION');
    const fwCorrectIdx = gm.finalWager.question.correctIndex;
    gm.submitFinalAnswer(p1.id, fwCorrectIdx);
    gm.submitFinalAnswer(p2.id, (fwCorrectIdx + 1) % 4);
    await new Promise((r) => setImmediate(r));
    assert.equal(gm.state, GAME_STATES.FINAL_WAGER_REVEAL, 'All answers submitted must enter FINAL_WAGER_REVEAL');
    gm.advance(GAME_STATES.FINAL_WAGER_REVEAL);
    assert.equal(gm.state, GAME_STATES.ENDGAME);
    gm.advance(GAME_STATES.ENDGAME);
    assert.equal(gm.state, GAME_STATES.GAME_OVER);
    assert.ok(host.emitted.some((e) => e.event === EVENTS.GAME_OVER), 'Host must receive GAME_OVER');
  } finally {
    gm.returnToLobby();
  }
}

async function runImposterSmoke() {
  const io = { emit() {} };
  const gm = new GameManager(io);
  gm.hostSocket = makeSocket('host-tv');
  const p1 = makeSocket('imp-1');
  const p2 = makeSocket('imp-2');
  const p3 = makeSocket('imp-3');
  gm.addPlayer(p1, 'Alice', '🦊');
  gm.addPlayer(p2, 'Bob', '🚀');
  gm.addPlayer(p3, 'Cara', '🦉');

  const im = new ImposterManager(io, gm);
  try {
    await im.startGame({ wordsPerGame: 1, clueRoundsPerWord: 1, imposterMode: 'fixed', imposterCount: 1, useAI: false });
    assert.equal(im.state, IMPOSTER_STATES.ROLE_REVEAL);
    im.startClues(false);
    for (let i = 0; i < 3; i++) im.nextSpeaker();
    assert.equal(im.state, IMPOSTER_STATES.DISCUSSION);
    im.startVoting();
    im.handlePlayerVote(p1.id, p2.id);
    im.handlePlayerVote(p2.id, p1.id);
    im.handlePlayerVote(p3.id, p2.id);
    im.resolveVotes();
    im.advance(IMPOSTER_STATES.VOTE_REVEAL);
    if (im.state === IMPOSTER_STATES.IMPOSTER_GUESS) {
      im.advance(IMPOSTER_STATES.IMPOSTER_GUESS);
    }
    assert.equal(im.state, IMPOSTER_STATES.ROUND_RESULTS);
    im.advance(IMPOSTER_STATES.ROUND_RESULTS);
    assert.equal(im.state, IMPOSTER_STATES.GAME_OVER);
  } finally {
    im.returnToLobby();
  }
}

async function main() {
  const t0 = Date.now();
  const port = await runHttpSmoke();
  await runWedgeWarsSmoke();
  await runImposterSmoke();
  const elapsed = Date.now() - t0;
  console.log(`✅ Smoke playtest passed in ${elapsed}ms (HTTP PORT=0 -> ${port}, 7-round Wedge Wars + reconnect + Imposter)`);
}

main().catch((err) => {
  console.error('❌ Smoke playtest failed:', err);
  process.exit(1);
});
