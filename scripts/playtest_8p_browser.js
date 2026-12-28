#!/usr/bin/env node
'use strict';

/* ============================================================
   Double J's Arcade — Reusable 9-Viewport 8-Player Browser Playtest Runner
   Does:    Spawns the real Express/Socket.IO server (PORT=0, offline mode,
            isolated SQLite DB) and drives 9 isolated real Chromium browser
            contexts (1 Host TV 1440x900 + 8 Mobile Phones 360x780 / 390x844)
            through every section of all 6 shipped games N times (default 5)
            with realistic player behaviors (wrong answers, typos, spellcheck
            checks, low-timer submits/timeouts, buzz races, mid-round reloads,
            and Play Again resets). Logs every console/page/HTTP/layout/logic
            bug and captures synced TV + Mobile PNG screenshots.
   Expects: Node.js >=24.0.0, scripts/cdp_browser.js, and local Chrome/Edge.
   Writes:  JSON report to scratch/playtest_8p_report.json and PNG screenshots
            to scratch/playtest_screenshots/ (all under scratch/).
   ============================================================ */

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { launchBrowser, sleep } = require('./cdp_browser');

const PERSONAS = [
  { id: 'P1', name: 'Speedy', emoji: '⚡', width: 390, height: 844, role: 'speed_demon', tier: 'adult_standard' },
  { id: 'P2', name: 'LateLeo', emoji: '🐢', width: 360, height: 780, role: 'last_second', tier: 'family_5_12' },
  { id: 'P3', name: 'TypoTia', emoji: '✏️', width: 390, height: 844, role: 'typo_tester', tier: 'family_k5' },
  { id: 'P4', name: 'WrongWes', emoji: '🤡', width: 360, height: 780, role: 'wrong_answerer', tier: 'adult_standard' },
  { id: 'P5', name: 'FlakyFay', emoji: '📡', width: 390, height: 844, role: 'flaky_reconnect', tier: 'family_5_12' },
  { id: 'P6', name: 'MiniMax', emoji: '📱', width: 360, height: 780, role: 'compact_mobile', tier: 'adult_hard' },
  { id: 'P7', name: 'SteadySam', emoji: '🦊', width: 390, height: 844, role: 'steady', tier: 'adult_standard' },
  { id: 'P8', name: 'ChaosCam', emoji: '🎲', width: 360, height: 780, role: 'chaos_8th', tier: 'family_5_12' },
];

const ALL_GAMES = [
  'split_decision',
  'buzzer_blitz',
  'out_of_context',
  'dont_say_it',
  'car_mode',
  'wedge_wars',
];

function parseArgs(argv) {
  const opts = {
    runs: 5,
    games: ALL_GAMES.slice(),
    screenshots: false,
    reportPath: path.join(process.cwd(), 'scratch', 'playtest_8p_report.json'),
    screenshotDir: path.join(process.cwd(), 'scratch', 'playtest_screenshots'),
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--runs' && argv[i + 1]) {
      opts.runs = Math.max(1, parseInt(argv[++i], 10) || 5);
    } else if (arg === '--games' && argv[i + 1]) {
      const val = argv[++i];
      opts.games = val === 'all' ? ALL_GAMES.slice() : val.split(',').map((s) => s.trim()).filter(Boolean);
    } else if (arg === '--screenshots') {
      opts.screenshots = true;
    } else if (arg === '--report' && argv[i + 1]) {
      opts.reportPath = path.resolve(argv[++i]);
    } else if (arg === '--screenshot-dir' && argv[i + 1]) {
      opts.screenshotDir = path.resolve(argv[++i]);
    }
  }
  return opts;
}

async function startServer(dbPath) {
  const serverPath = path.join(__dirname, '..', 'server', 'index.js');
  const child = spawn(process.execPath, [serverPath], {
    env: {
      ...process.env,
      PORT: '0',
      WEDGE_WARS_OFFLINE_ONLY: 'true',
      ARCADE_DB_PATH: dbPath,
      NODE_ENV: 'test',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stdout = '';
  let stderr = '';
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      try { child.kill(); } catch (_e) { /* ignore */ }
      reject(new Error(`Server failed to start in 8s.\nSTDOUT:\n${stdout}\nSTDERR:\n${stderr}`));
    }, 8000);
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
      const m = stdout.match(/http:\/\/localhost:(\d+)\/wedge-wars\/tv/);
      if (m) {
        clearTimeout(timer);
        resolve(parseInt(m[1], 10));
      }
    });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Server exited early with code ${code}.\nSTDERR:\n${stderr}`));
    });
  });

  return {
    port,
    baseUrl: `http://127.0.0.1:${port}`,
    getLogs: () => ({ stdout, stderr }),
    stop: async () => {
      const exited = new Promise((resolve) => {
        if (child.exitCode !== null) return resolve();
        child.once('exit', resolve);
        setTimeout(resolve, 2500);
      });
      try { child.kill(); } catch (_e) { /* ignore */ }
      await exited;
    },
  };
}

class PlaytestRecorder {
  constructor(opts) {
    this.opts = opts;
    this.findings = [];
    this.gameSummaries = {};
    this.screenshots = [];
    this._dedupe = new Set();
  }

  record({ game, run, phase, severity = 'P1', kind, actor = 'system', message, details = null }) {
    const dedupeKey = `${game}|${kind}|${actor}|${String(message).slice(0, 120)}`;
    const existing = this.findings.find((f) => f._key === dedupeKey);
    if (existing) {
      existing.occurrences += 1;
      if (!existing.runs.includes(run)) existing.runs.push(run);
      return existing;
    }
    const entry = {
      id: `BUG-${String(this.findings.length + 1).padStart(2, '0')}`,
      game,
      phase,
      severity,
      kind,
      actor,
      message,
      details,
      runs: [run],
      occurrences: 1,
      screenshot: null,
      _key: dedupeKey,
    };
    this.findings.push(entry);
    console.log(`  [${severity}] (${game} r${run} ${phase} ${actor}) ${kind}: ${message}`);
    return entry;
  }

  async capturePair(tv, phone, tag) {
    const safe = tag.replace(/[^a-z0-9_-]/gi, '_').slice(0, 80);
    const saved = {};
    try {
      if (tv) {
        const p = path.join(this.opts.screenshotDir, `${safe}_tv.png`);
        await tv.screenshot(p);
        saved.tv = p;
        this.screenshots.push(p);
      }
      if (phone) {
        const p = path.join(this.opts.screenshotDir, `${safe}_${phone.name.toLowerCase()}.png`);
        await phone.screenshot(p);
        saved.phone = p;
        this.screenshots.push(p);
      }
    } catch (_err) {
      // Screenshot best-effort
    }
    return saved;
  }

  async auditPages(pages, { game, run, phase, captureOnIssue = true, captureAlways = false }) {
    let anyIssue = false;
    for (const p of pages) {
      // Drain console / page / HTTP errors
      for (const err of p.pageErrors.splice(0)) {
        anyIssue = true;
        this.record({ game, run, phase, severity: 'P0', kind: 'page_error', actor: p.name, message: err.message, details: err });
      }
      for (const err of p.consoleErrors.splice(0)) {
        anyIssue = true;
        this.record({ game, run, phase, severity: 'P1', kind: 'console_error', actor: p.name, message: err.message, details: err });
      }
      for (const err of p.httpErrors.splice(0)) {
        anyIssue = true;
        this.record({ game, run, phase, severity: 'P1', kind: 'http_error', actor: p.name, message: `HTTP ${err.status} ${err.url}`, details: err });
      }

      // Check layout & toasts
      try {
        const layout = await p.checkLayout(`${game}:${phase}`);
        if (layout.horizontalOverflowPx > 4) {
          anyIssue = true;
          this.record({
            game, run, phase, severity: 'P2', kind: 'horizontal_overflow', actor: p.name,
            message: `Horizontal overflow ${layout.horizontalOverflowPx}px at ${layout.innerW}x${layout.innerH}`,
            details: layout,
          });
        }
        if (layout.clippedButtons && layout.clippedButtons.length > 0) {
          anyIssue = true;
          this.record({
            game, run, phase, severity: 'P2', kind: 'clipped_control', actor: p.name,
            message: `${layout.clippedButtons.length} visible control(s) extend outside ${layout.innerW}px viewport (e.g. "${layout.clippedButtons[0].text || layout.clippedButtons[0].id}")`,
            details: layout.clippedButtons,
          });
        }
        for (const t of layout.toasts || []) {
          if (/error|failed|expired|limit|full|cannot|invalid/i.test(t.text) && !/need at least|copied/i.test(t.text)) {
            this.record({
              game, run, phase, severity: 'P1', kind: 'error_toast', actor: p.name,
              message: `Toast #${t.id}: "${t.text}"`,
              details: t,
            });
          }
        }
      } catch (err) {
        this.record({ game, run, phase, severity: 'P1', kind: 'layout_check_error', actor: p.name, message: err.message });
      }
    }

    if ((captureAlways && this.opts.screenshots) || (anyIssue && captureOnIssue)) {
      const tv = pages.find((x) => x.name === 'TV');
      const mobile = pages.find((x) => x.mobile && x.width <= 360) || pages.find((x) => x.mobile);
      await this.capturePair(tv, mobile, `${game}_r${run}_${phase}`);
    }
  }

  toJSON() {
    return {
      generatedAt: new Date().toISOString(),
      runsPerGame: this.opts.runs,
      gamesTested: this.opts.games,
      totalUniqueFindings: this.findings.length,
      summaries: this.gameSummaries,
      findings: this.findings.map(({ _key, ...rest }) => rest),
      screenshotsCount: this.screenshots.length,
    };
  }
}

// ─── Shared Arcade Room Setup Helper (1 Host TV + 8 Mobile Players) ───
async function setupArcadeRoom(baseUrl, tv, players, { gameId, mode, rounds = 3, tier = 'family_5_12', modifier = 'classic', recorder, run }) {
  // Navigate TV to /arcade and jump straight to Host tab
  await tv.goto(`${baseUrl}/arcade`, 400);
  await tv.eval(() => {
    const btn = document.getElementById('djNavHostBtn');
    if (btn && btn.offsetParent !== null) btn.click();
    const tab = document.getElementById('tabHostBtn');
    if (tab) tab.click();
  });
  await sleep(250);

  // Close any lingering rooms if activeRoomsList shows them
  await tv.eval(() => {
    const closeBtns = document.querySelectorAll('#activeRoomsList button[data-close-room], #activeRoomsList .btn-danger-ghost');
    closeBtns.forEach((b) => b.click());
  });
  await sleep(200);

  await tv.select('#launchGameSelect', gameId);
  await sleep(120);
  if (mode) {
    await tv.eval((m) => {
      const sel = document.getElementById('launchModeSelect');
      if (sel && Array.from(sel.options).some((o) => o.value === m)) {
        sel.value = m;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }, mode);
  }
  await tv.select('#launchTopologySelect', 'living_room');
  await tv.select('#launchRoundsSelect', String(rounds));
  await tv.select('#launchTierSelect', tier);
  await tv.select('#launchModifierSelect', modifier);

  await tv.click('#createRoomForm button[type="submit"]');
  const roomCode = await tv.waitFor(() => {
    const screen = document.getElementById('hostRoomScreen');
    const codeEl = document.getElementById('hostRoomCode');
    if (!screen || screen.classList.contains('hidden') || !codeEl) return null;
    const c = codeEl.textContent.trim();
    return /^[A-Z0-9]{4}$/.test(c) ? c : null;
  }, 8000);

  // Join all 8 mobile players in parallel via /join/:code (tests real QR link flow!)
  await Promise.all(players.map(async (p, idx) => {
    const persona = PERSONAS[idx];
    await p.goto(`${baseUrl}/join/${roomCode}`, 350);
    await p.waitFor('#joinRoomForm', 6000);
    await p.fill('#joinCodeInput', roomCode);
    await p.fill('#joinNameInput', persona.name);
    await p.select('#joinTierSelect', persona.tier);
    await p.click('#joinRoomForm button[type="submit"]');
    await p.waitFor(() => {
      const el = document.getElementById('playerRoomScreen');
      return el && !el.classList.contains('hidden');
    }, 8000);
  }));

  // Verify TV lobby shows all 8 seated players
  const expectedSeats = players.length;
  const seatCount = await tv.waitFor((target) => {
    const el = document.getElementById('hostSeatCount');
    return el && Number(el.textContent.trim()) === target ? target : null;
  }, 8000, 120, [expectedSeats]);
  if (seatCount !== expectedSeats) {
    recorder.record({ game: gameId, run, phase: 'LOBBY', severity: 'P0', kind: 'seat_count_mismatch', actor: 'TV', message: `Expected ${expectedSeats} seated players, saw ${seatCount}` });
  }

  return roomCode;
}

async function switchOrCreateArcadeRoom(state, baseUrl, tv, players, cfg) {
  if (!state.arcadeRoomCode) {
    state.arcadeRoomCode = await setupArcadeRoom(baseUrl, tv, players, cfg);
    return state.arcadeRoomCode;
  }
  // Recover to lobby if prior game ended mid-stage
  await tv.eval(() => {
    const lobby = document.getElementById('hostLobbyStage');
    if (lobby && !lobby.classList.contains('hidden')) return;
    const playAgain = document.getElementById('playAgainLobbyBtn');
    if (playAgain && !playAgain.closest('.hidden')) { playAgain.click(); return; }
    const ret = document.getElementById('hostReturnLobbyBtn');
    if (ret && !ret.classList.contains('hidden')) { ret.click(); return; }
    const endBtn = document.getElementById('mcEndGameBtn') || document.getElementById('bbMcEndGameBtn') || document.getElementById('dsiMcEndGameBtn');
    if (endBtn && !endBtn.closest('.hidden')) endBtn.click();
  });
  await sleep(300);
  await tv.eval(() => {
    const playAgain = document.getElementById('playAgainLobbyBtn');
    if (playAgain && !playAgain.closest('.hidden')) playAgain.click();
  });
  // Switch cabinet game in-lobby via Operator Settings Sidebar (avoids 60s IP join rate limit while testing B08 switching)
  await tv.waitFor(() => {
    const lobby = document.getElementById('hostLobbyStage');
    return lobby && !lobby.classList.contains('hidden');
  }, 6000);
  await tv.eval(({ gameId, mode, rounds, tier, modifier }) => {
    const clickSel = (sel) => { const b = document.querySelector(sel); if (b && !b.disabled) b.click(); };
    clickSel(`#opGameGroup button[data-op-game="${gameId}"]`);
    if (rounds) clickSel(`#opRoundsGroup button[data-op-rounds="${rounds}"]`);
    if (tier) clickSel(`#opTierGroup button[data-op-tier="${tier}"]`);
    if (modifier) clickSel(`#opModifierGroup button[data-op-modifier="${modifier}"]`);
    if (mode) setTimeout(() => clickSel(`#opModeGroup button[data-op-mode="${mode}"]`), 150);
  }, { gameId: cfg.gameId, mode: cfg.mode, rounds: cfg.rounds, tier: cfg.tier, modifier: cfg.modifier });
  await sleep(450);
  return state.arcadeRoomCode;
}

async function closeArcadeRoom(tv) {
  try {
    await tv.eval(() => {
      const btn = document.getElementById('hostCloseRoomBtn') || document.getElementById('opCloseRoomBtn');
      if (btn && btn.offsetParent !== null) btn.click();
    });
    await sleep(300);
  } catch (_err) {
    // Ignore if already closed
  }
}

// ─── GAME 1: Split Decision (Would You Rather) — 5 Runs × 8 Players ───
async function runSplitDecision({ baseUrl, tv, players, runs, recorder, shared }) {
  console.log(`\n▶ [1/6] Split Decision — ${runs} runs × 8 players`);
  const modes = ['split_vote', 'predict_spotlight', 'split_vote', 'predict_spotlight', 'split_vote'];
  let completedRuns = 0;

  const roomCode = await switchOrCreateArcadeRoom(shared, baseUrl, tv, players, {
    gameId: 'would_you_rather',
    mode: modes[0],
    rounds: 3,
    tier: 'family_5_12',
    modifier: 'classic',
    recorder,
    run: 1,
  });

  const seenPrompts = new Set();
  for (let run = 1; run <= runs; run += 1) {
    const targetMode = modes[(run - 1) % modes.length];
    // Switch mode via Operator Sidebar between runs
    await tv.eval((m) => {
      const btn = document.querySelector(`#opModeGroup button[data-op-mode="${m}"]`);
      if (btn) btn.click();
    }, targetMode);
    await sleep(200);

    await tv.click('#hostStartGameBtn');
    await tv.waitFor(() => {
      const st = document.getElementById('hostGameStage');
      return st && !st.classList.contains('hidden');
    }, 6000);

    for (let round = 1; round <= 3; round += 1) {
      await sleep(250);
      // Cross-run prompt freshness oracle
      const promptKey = await tv.eval(() => {
        const a = document.getElementById('boardOptionA');
        const b = document.getElementById('boardOptionB');
        return `${a ? a.textContent.trim() : ''}|${b ? b.textContent.trim() : ''}`;
      });
      if (promptKey && promptKey !== '|') {
        if (seenPrompts.has(promptKey)) {
          recorder.record({ game: 'split_decision', run, phase: `voting_r${round}`, severity: 'P1', kind: 'repeated_prompt', actor: 'TV', message: `Repeated Split Decision prompt across runs: "${promptKey.slice(0, 80)}"` });
        }
        seenPrompts.add(promptKey);
      }
      if (round === 1) {
        await recorder.auditPages([tv, players[0], players[1], players[5]], {
          game: 'split_decision', run, phase: `voting_r${round}`, captureAlways: run === 1,
        });
      }

      // Persona P5 reloads mid-round on round 2 to verify reconnect recovery
      if (round === 2) {
        await players[4].reload(500);
        const restored = await players[4].waitFor(() => {
          const scr = document.getElementById('playerRoomScreen');
          return scr && !scr.classList.contains('hidden');
        }, 5000).catch(() => false);
        if (!restored) {
          recorder.record({
            game: 'split_decision', run, phase: `voting_r${round}`, severity: 'P0', kind: 'reconnect_lost_screen',
            actor: 'P5', message: 'Mid-round phone reload did not restore #playerRoomScreen',
          });
        }
      }

      // Have 7 players vote (P1 double-taps to test idempotency; P2 waits 1.2s simulating late voter; P4 picks opposite)
      await Promise.all(players.map(async (p, idx) => {
        if (idx === 1 && round === 1) await sleep(1200); // LateLeo waits before answering
        const btnSel = idx % 2 === 0 ? '#playerVoteABtn' : '#playerVoteBBtn';
        const hasVote = await p.eval((sel) => {
          const wrap = document.getElementById('playerInputCard');
          const btn = document.querySelector(sel);
          if (!wrap || wrap.classList.contains('hidden') || !btn || btn.disabled) return false;
          btn.click();
          return true;
        }, btnSel);
        if (idx === 0 && hasVote) {
          // Speedy double-taps immediately to verify no double-vote bug
          await p.eval((sel) => { const b = document.querySelector(sel); if (b) b.click(); }, btnSel);
        }
      }));

      // Wait for reveal (or click Reveal Early if a seat timed out/was spotlight)
      const revealed = await tv.waitFor(() => {
        const nextBtn = document.getElementById('mcNextRoundBtn');
        const revealBtn = document.getElementById('mcRevealNowBtn');
        if (nextBtn && !nextBtn.classList.contains('hidden')) return 'revealed';
        if (revealBtn && !revealBtn.classList.contains('hidden')) return 'can_reveal';
        return null;
      }, 6000);

      if (revealed === 'can_reveal') {
        await tv.eval(() => {
          const nextBtn = document.getElementById('mcNextRoundBtn');
          const revealBtn = document.getElementById('mcRevealNowBtn');
          if ((!nextBtn || nextBtn.classList.contains('hidden')) && revealBtn && !revealBtn.classList.contains('hidden')) {
            revealBtn.click();
          }
        });
        await tv.waitFor('#mcNextRoundBtn', 5000);
      }

      // Check Final Round JJ 2x banner on round 3
      if (round === 3) {
        const hasBanner = await tv.eval(() => {
          const el = document.getElementById('boardSpotlightBanner');
          return Boolean(el && !el.classList.contains('hidden') && el.textContent.includes('2×'));
        });
        if (!hasBanner) {
          recorder.record({
            game: 'split_decision', run, phase: 'final_round_jj', severity: 'P1', kind: 'missing_jj_banner',
            actor: 'TV', message: 'Final Round JJ 2× banner missing or hidden on round 3',
          });
        }
      }

      await recorder.auditPages([tv, players[1], players[5]], {
        game: 'split_decision', run, phase: `reveal_r${round}`, captureAlways: run === 1 && round === 3,
      });

      await tv.click('#mcNextRoundBtn');
      await sleep(250);
    }

    // Verify Game Over podium
    await tv.waitFor(() => {
      const go = document.getElementById('hostGameOverStage');
      return go && !go.classList.contains('hidden');
    }, 6000);
    await recorder.auditPages([tv, players[0], players[5]], {
      game: 'split_decision', run, phase: 'game_over', captureAlways: run === 1,
    });

    completedRuns += 1;
    // Play Again -> Back to Room Lobby
    await tv.click('#playAgainLobbyBtn');
    await tv.waitFor(() => {
      const lobby = document.getElementById('hostLobbyStage');
      return lobby && !lobby.classList.contains('hidden');
    }, 6000);
    await sleep(250);
  }

  recorder.gameSummaries.split_decision = { completedRuns, targetRuns: runs, roomCode };
}

// ─── GAME 2: Buzzer Blitz (Jeopardy) — 5 Runs × 8 Players ───
async function runBuzzerBlitz({ baseUrl, tv, players, runs, recorder, shared }) {
  console.log(`\n▶ [2/6] Buzzer Blitz — ${runs} runs × 8 players`);
  let completedRuns = 0;

  const roomCode = await switchOrCreateArcadeRoom(shared, baseUrl, tv, players, {
    gameId: 'jeopardy',
    mode: 'reveal_judge',
    rounds: 3,
    tier: 'family_5_12',
    modifier: 'classic',
    recorder,
    run: 1,
  });

  for (let run = 1; run <= runs; run += 1) {
    await tv.click('#hostStartGameBtn');
    await tv.waitFor(() => {
      const st = document.getElementById('bbHostStage');
      return st && !st.classList.contains('hidden');
    }, 6000);

    // Play 4 clues per run (covering BOARD_SELECT, CLUE_READING + early-tap lockout, BUZZ_OPEN race,
    // ANSWER_PENDING typo/wrong/hint/phone-a-friend, ANSWER_JUDGE reveal flash + Correct/Wrong rebound,
    // Double J wager if encountered, and CLUE_REVEAL -> Back to Board)
    for (let clueStep = 1; clueStep <= 4; clueStep += 1) {
      await tv.waitFor('#bbGridWrap .bb-cell-open', 6000);
      if (clueStep === 1) {
        await recorder.auditPages([tv, players[0], players[5]], {
          game: 'buzzer_blitz', run, phase: 'board_select', captureAlways: run === 1,
        });
      }

      // Click next open cell on Host board (also check if controller phone has BOARD_PICK)
      await tv.eval((stepIdx) => {
        const cells = document.querySelectorAll('#bbGridWrap .bb-cell-open');
        const target = cells[Math.min(stepIdx, cells.length - 1)] || cells[0];
        if (target) target.click();
      }, clueStep === 4 ? 12 : clueStep - 1);
      await sleep(300);

      // Check if Double J wager triggered
      const isDoubleJ = await tv.eval(() => {
        const txt = document.getElementById('bbClueText');
        return Boolean(txt && txt.textContent.includes('DOUBLE J'));
      });

      if (isDoubleJ) {
        // Find whichever player has #bbPhoneWagerWrap visible and lock a wager
        for (const p of players) {
          const submitted = await p.eval(() => {
            const form = document.getElementById('bbPhoneWagerWrap');
            if (!form || form.classList.contains('hidden')) return false;
            const inp = document.getElementById('bbWagerInput');
            if (inp) inp.value = '200';
            form.querySelector('button[type="submit"]').click();
            return true;
          });
          if (submitted) break;
        }
        await sleep(300);
      } else {
        // Verify ZERO unrevealed answer spoiler on TV during CLUE_READING!
        const spoilerCheck = await tv.eval(() => {
          const rev = document.getElementById('bbRevealAnswerBox');
          const mcBox = document.getElementById('bbMcAnswerBox');
          return {
            mcBoxExists: Boolean(mcBox),
            revVisible: Boolean(rev && !rev.classList.contains('hidden') && rev.textContent.trim()),
          };
        });
        if (spoilerCheck.mcBoxExists || spoilerCheck.revVisible) {
          recorder.record({
            game: 'buzzer_blitz', run, phase: 'clue_reading', severity: 'P0', kind: 'answer_spoiler_leak',
            actor: 'TV', message: `TV leaked answer before reveal: ${JSON.stringify(spoilerCheck)}`,
          });
        }

        // P1 intentionally early-taps during CLUE_READING to test 400ms lockout
        await players[0].eval(() => {
          const b = document.getElementById('bbBuzzBtn');
          if (b && !b.closest('.hidden')) b.click();
        });

        // Open buzzers on TV
        await tv.eval(() => {
          const b = document.getElementById('bbMcOpenBuzzBtn');
          if (b && !b.classList.contains('hidden')) b.click();
        });
        await sleep(250);

        // Buzz race: P4 (WrongWes) & P8 (ChaosCam) buzz simultaneously!
        const racers = clueStep % 2 === 1 ? [players[3], players[7]] : [players[2], players[6]];
        await Promise.all(racers.map((p) => p.eval(() => {
          const b = document.getElementById('bbBuzzBtn');
          if (b && !b.closest('.hidden')) b.click();
        })));
        await sleep(300);
      }

      // Find which player won the buzz (has #bbPhoneAnswerWrap visible)
      let buzzedIdx = -1;
      for (let i = 0; i < players.length; i += 1) {
        const active = await players[i].eval(() => {
          const w = document.getElementById('bbPhoneAnswerWrap');
          return Boolean(w && !w.classList.contains('hidden'));
        });
        if (active) { buzzedIdx = i; break; }
      }

      if (buzzedIdx === -1) {
        recorder.record({
          game: 'buzzer_blitz', run, phase: `clue_${clueStep}_buzz`, severity: 'P0', kind: 'buzz_failed',
          actor: 'players', message: 'No player received ANSWER_INPUT screen after buzzing in',
        });
        await tv.eval(() => { const b = document.getElementById('bbMcRevealBtn'); if (b && !b.classList.contains('hidden')) b.click(); });
        await sleep(200);
        await tv.eval(() => { const b = document.getElementById('bbMcBackBoardBtn'); if (b && !b.classList.contains('hidden')) b.click(); });
        continue;
      }

      const buzzedPage = players[buzzedIdx];
      // Verify A10 spellcheck/autocorrect attributes on live #bbAnswerInput!
      const inputAttrs = await buzzedPage.eval(() => {
        const el = document.getElementById('bbAnswerInput');
        return el ? { spellcheck: el.getAttribute('spellcheck'), autocorrect: el.getAttribute('autocorrect'), autocomplete: el.getAttribute('autocomplete') } : null;
      });
      if (!inputAttrs || inputAttrs.spellcheck !== 'true' || inputAttrs.autocorrect !== 'on') {
        recorder.record({
          game: 'buzzer_blitz', run, phase: 'answer_pending', severity: 'P1', kind: 'spellcheck_missing',
          actor: buzzedPage.name, message: `#bbAnswerInput missing spellcheck/autocorrect: ${JSON.stringify(inputAttrs)}`,
        });
      }

      // Test Hint + Phone-a-Friend lifelines on clueStep 1
      if (clueStep === 1) {
        await buzzedPage.eval(() => {
          const h = document.getElementById('bbHintBtn');
          if (h && !h.disabled) h.click();
          const pf = document.getElementById('bbPhoneFriendBtn');
          if (pf && !pf.disabled) pf.click();
        });
        await sleep(200);
      }

      // Submit either a wrong answer (clueStep 1 -> judge Wrong -> rebound!) or typed answer (clueStep 2..4)
      const typedText = clueStep === 1 ? 'totally wrong 9999' : (clueStep === 2 ? 'cheeta typo test' : 'test answer');
      await buzzedPage.fill('#bbAnswerInput', typedText);
      await buzzedPage.click('#bbPhoneAnswerWrap button[type="submit"]');
      await sleep(300);

      // Verify A9 ANSWER_JUDGE state: TV flashes answer + typed text + shows ✓ Correct / ✕ Wrong!
      const judgeCheck = await tv.eval(() => {
        const rev = document.getElementById('bbRevealAnswerBox');
        const sub = document.getElementById('bbSubmittedAnswerBox');
        const okBtn = document.getElementById('bbMcJudgeCorrectBtn');
        const badBtn = document.getElementById('bbMcJudgeWrongBtn');
        return {
          revVisible: Boolean(rev && !rev.classList.contains('hidden') && rev.textContent.includes('Answer:')),
          revFlash: Boolean(rev && rev.classList.contains('bb-reveal-flash')),
          subVisible: Boolean(sub && !sub.classList.contains('hidden') && sub.textContent.trim()),
          okVisible: Boolean(okBtn && !okBtn.classList.contains('hidden')),
          badVisible: Boolean(badBtn && !badBtn.classList.contains('hidden')),
        };
      });
      if (!judgeCheck.revVisible || !judgeCheck.okVisible || !judgeCheck.badVisible) {
        recorder.record({
          game: 'buzzer_blitz', run, phase: `clue_${clueStep}_judge`, severity: 'P0', kind: 'reveal_judge_broken',
          actor: 'TV', message: `ANSWER_JUDGE UI missing reveal or judge buttons: ${JSON.stringify(judgeCheck)}`,
        });
      }

      await recorder.auditPages([tv, buzzedPage, players[5]], {
        game: 'buzzer_blitz', run, phase: `answer_judge_c${clueStep}`, captureAlways: run === 1 && clueStep === 1,
      });

      if (clueStep === 1 && !isDoubleJ) {
        // Record score before Wrong verdict -> assert score actually decreases!
        const scoreBefore = await tv.eval((seatName) => {
          const chips = Array.from(document.querySelectorAll('#bbScoreboardStrip .bb-score-chip'));
          const chip = chips.find((c) => c.textContent.includes(seatName));
          const pts = chip && chip.querySelector('.bb-score-pts');
          return pts ? Number(pts.textContent.trim()) : null;
        }, PERSONAS[buzzedIdx].name);

        // Click ✕ Wrong -> should deduct points and reopen buzzers!
        await tv.click('#bbMcJudgeWrongBtn');
        await sleep(300);

        const scoreAfter = await tv.eval((seatName) => {
          const chips = Array.from(document.querySelectorAll('#bbScoreboardStrip .bb-score-chip'));
          const chip = chips.find((c) => c.textContent.includes(seatName));
          const pts = chip && chip.querySelector('.bb-score-pts');
          return pts ? Number(pts.textContent.trim()) : null;
        }, PERSONAS[buzzedIdx].name);
        if (scoreBefore !== null && scoreAfter !== null && !(scoreAfter < scoreBefore)) {
          recorder.record({ game: 'buzzer_blitz', run, phase: 'wrong_verdict_score', severity: 'P0', kind: 'wrong_score_not_deducted', actor: 'TV', message: `Wrong verdict did not deduct points for ${PERSONAS[buzzedIdx].name} (${scoreBefore} -> ${scoreAfter})` });
        }

        // Pick a connected rebound player (skip P5 if prior reload bug dropped them)
        const reboundPage = players.find((p, i) => i !== buzzedIdx && i !== 4) || players[(buzzedIdx + 1) % players.length];
        await reboundPage.eval(() => {
          const b = document.getElementById('bbBuzzBtn');
          if (b && !b.closest('.hidden')) b.click();
        });
        await sleep(250);
        await reboundPage.fill('#bbAnswerInput', 'rebound answer');
        await reboundPage.click('#bbPhoneAnswerWrap button[type="submit"]');
        await sleep(250);
        await tv.click('#bbMcJudgeCorrectBtn');
      } else {
        await tv.click(clueStep === 3 ? '#bbMcJudgeWrongBtn' : '#bbMcJudgeCorrectBtn');
      }
      await sleep(250);

      // If rebound opened on clueStep 3, reveal early to return to board cleanly
      await tv.eval(() => {
        const rev = document.getElementById('bbMcRevealBtn');
        if (rev && !rev.classList.contains('hidden')) rev.click();
      });
      await sleep(200);
      await tv.eval(() => {
        const back = document.getElementById('bbMcBackBoardBtn');
        if (back && !back.classList.contains('hidden')) back.click();
      });
      await sleep(250);
    }

    // End game -> verify Game Over podium -> Back to Lobby for next run
    await tv.click('#bbMcEndGameBtn');
    await tv.waitFor(() => {
      const go = document.getElementById('hostGameOverStage');
      return go && !go.classList.contains('hidden');
    }, 6000);
    await recorder.auditPages([tv, players[0], players[5]], {
      game: 'buzzer_blitz', run, phase: 'game_over', captureAlways: run === 1,
    });

    completedRuns += 1;
    await tv.click('#playAgainLobbyBtn');
    await tv.waitFor(() => {
      const lobby = document.getElementById('hostLobbyStage');
      return lobby && !lobby.classList.contains('hidden');
    }, 6000);
    await sleep(250);
  }

  recorder.gameSummaries.buzzer_blitz = { completedRuns, targetRuns: runs, roomCode };
}

// ─── GAME 3: Out of Context — 5 Runs × 8 Players ───
async function runOutOfContext({ baseUrl, tv, players, runs, recorder, shared }) {
  console.log(`\n▶ [3/6] Out of Context — ${runs} runs × 8 players`);
  const modes = ['judge_pick', 'crowd_vote', 'judge_pick', 'crowd_vote', 'judge_pick'];
  let completedRuns = 0;

  const roomCode = await switchOrCreateArcadeRoom(shared, baseUrl, tv, players, {
    gameId: 'out_of_context',
    mode: modes[0],
    rounds: 3,
    tier: 'family_5_12',
    modifier: 'weird_wild',
    recorder,
    run: 1,
  });

  for (let run = 1; run <= runs; run += 1) {
    const targetMode = modes[(run - 1) % modes.length];
    await tv.eval((m) => {
      const btn = document.querySelector(`#opModeGroup button[data-op-mode="${m}"]`);
      if (btn) btn.click();
    }, targetMode);
    await sleep(200);

    await tv.click('#hostStartGameBtn');
    await tv.waitFor(() => {
      const st = document.getElementById('hostGameStage');
      const ooc = document.getElementById('oocBoardStage');
      return st && !st.classList.contains('hidden') && ooc && !ooc.classList.contains('hidden');
    }, 6000);

    for (let round = 1; round <= 3; round += 1) {
      // Wait for SUBMIT_CARDS phase to render on TV & phones before submitting
      await tv.waitFor((r) => {
        const roundPill = document.getElementById('oocRoundPill') || document.getElementById('boardRoundBadge');
        const entries = document.getElementById('oocEntriesGrid');
        const entriesHidden = !entries || entries.classList.contains('hidden') || entries.children.length === 0;
        const txt = roundPill ? roundPill.textContent : '';
        return entriesHidden && (!txt || txt.includes(String(r)));
      }, 6000, 120, [round]).catch(() => {});
      await sleep(250);

      // Mid-round reload test on P5 in round 2
      if (round === 2) {
        await players[4].reload(500);
      }

      // Wait for at least one non-judge phone to show cards before clicking
      await Promise.race(players.slice(0, 2).map((p) => p.waitFor(() => {
        const panel = document.getElementById('oocPhonePanel');
        const submitBtn = document.getElementById('oocSubmitCardsBtn');
        const cards = document.querySelectorAll('#oocPlayerCardList [data-ooc-card]');
        return panel && !panel.classList.contains('hidden') && submitBtn && !submitBtn.classList.contains('hidden') && cards.length > 0;
      }, 5000))).catch(() => {});

      // All non-judge players pick the required number of cards (1 or 2 blanks) and submit
      await Promise.all(players.map(async (p, idx) => {
        if (idx === 1 && round === 1) await sleep(600); // LateLeo waits slightly
        await p.eval(() => {
          const panel = document.getElementById('oocPhonePanel');
          if (!panel || panel.classList.contains('hidden')) return;
          const submitBtn = document.getElementById('oocSubmitCardsBtn');
          if (!submitBtn || submitBtn.classList.contains('hidden')) return;
          const cards = Array.from(document.querySelectorAll('#oocPlayerCardList [data-ooc-card]'));
          const needTwo = submitBtn.textContent.includes('2');
          if (cards[0]) cards[0].click();
          if (needTwo && cards[1]) cards[1].click();
          if (!submitBtn.disabled) submitBtn.click();
        });
      }));

      // Wait for JUDGING phase (entries visible on TV)
      await tv.waitFor(() => {
        const grid = document.getElementById('oocEntriesGrid');
        return grid && !grid.classList.contains('hidden') && grid.children.length > 0;
      }, 8000);

      await recorder.auditPages([tv, players[0], players[5]], {
        game: 'out_of_context', run, phase: `judging_r${round}`, captureAlways: run === 1 && round === 1,
      });

      // Judge or crowd voters pick a winning entry
      await Promise.all(players.map(async (p) => {
        await p.eval(() => {
          const btns = Array.from(document.querySelectorAll('#oocPlayerCardList [data-ooc-entry]:not([disabled])'));
          if (btns.length > 0) btns[0].click();
        });
      }));
      await sleep(400);

      // If crowd_vote still waiting on any seat, click Reveal Early on Host
      await tv.eval(() => {
        const nextBtn = document.getElementById('mcNextRoundBtn');
        const revBtn = document.getElementById('mcRevealNowBtn');
        if ((!nextBtn || nextBtn.classList.contains('hidden')) && revBtn && !revBtn.classList.contains('hidden')) {
          revBtn.click();
        }
      });
      await tv.waitFor('#mcNextRoundBtn', 6000);

      await recorder.auditPages([tv, players[1], players[5]], {
        game: 'out_of_context', run, phase: `reveal_r${round}`, captureAlways: run === 1 && round === 3,
      });

      await tv.click('#mcNextRoundBtn');
      await sleep(250);
    }

    await tv.waitFor(() => {
      const go = document.getElementById('hostGameOverStage');
      return go && !go.classList.contains('hidden');
    }, 6000);
    completedRuns += 1;

    await tv.click('#playAgainLobbyBtn');
    await tv.waitFor(() => {
      const lobby = document.getElementById('hostLobbyStage');
      return lobby && !lobby.classList.contains('hidden');
    }, 6000);
    await sleep(250);
  }

  recorder.gameSummaries.out_of_context = { completedRuns, targetRuns: runs, roomCode };
}

// ─── GAME 4: Don't Say It! — 5 Runs × 8 Players (4v4 Teams) ───
async function runDontSayIt({ baseUrl, tv, players, runs, recorder, shared }) {
  console.log(`\n▶ [4/6] Don't Say It! — ${runs} runs × 8 players (4v4)`);
  const modes = ['classic_team', 'lightning_45', 'classic_team', 'lightning_45', 'classic_team'];
  let completedRuns = 0;

  const roomCode = await switchOrCreateArcadeRoom(shared, baseUrl, tv, players, {
    gameId: 'dont_say_it',
    mode: modes[0],
    rounds: 3,
    tier: 'family_5_12',
    modifier: 'classic',
    recorder,
    run: 1,
  });

  for (let run = 1; run <= runs; run += 1) {
    const targetMode = modes[(run - 1) % modes.length];
    await tv.eval((m) => {
      const btn = document.querySelector(`#opModeGroup button[data-op-mode="${m}"]`);
      if (btn) btn.click();
    }, targetMode);
    await sleep(200);

    await tv.click('#hostStartGameBtn');
    await tv.waitFor(() => {
      const st = document.getElementById('hostDontSayItStage');
      return st && !st.classList.contains('hidden');
    }, 6000);

    // Play 4 turns per run (covering Team A & Team B rotation, JJ 2x coin, Got It, Skip, Opposing Watchdog Buzz, Turn Summary)
    for (let turn = 1; turn <= 4; turn += 1) {
      await sleep(250);
      // Verify 4v4 split: check TV shows both teams with 4 players each (on turn 1)
      if (turn === 1) {
        const teamCount = await tv.eval(() => document.querySelectorAll('#dsiTeamsRow .dsi-team-card').length);
        if (teamCount !== 2) {
          recorder.record({ game: 'dont_say_it', run, phase: 'turn_ready', severity: 'P0', kind: 'team_render_missing', actor: 'TV', message: `Expected 2 team cards, found ${teamCount}` });
        }
      }

      // Activate JJ 2x on turn 1 via clue giver or Host, then start turn
      if (turn === 1) {
        await tv.eval(() => {
          const jj = document.getElementById('dsiMcJjBtn');
          if (jj && !jj.classList.contains('hidden')) jj.click();
        });
        await sleep(150);
      }
      await tv.click('#dsiMcStartBtn');
      await sleep(300);

      // Verify exactly 1 clue-giver sees target word, opposing watchdogs see buzzer, and TV NEVER leaks target word!
      const roles = await Promise.all(players.map((p) => p.eval(() => {
        const card = document.getElementById('playerDontSayItCard');
        if (!card || card.classList.contains('hidden')) return { role: 'look_up', word: '' };
        const badge = document.getElementById('dsiPlayerRoleBadge');
        const word = document.getElementById('dsiTargetWord');
        const canBuzz = !document.getElementById('dsiPlayerBuzzBtn').classList.contains('hidden');
        const canOk = !document.getElementById('dsiPlayerCorrectBtn').classList.contains('hidden');
        return { role: badge ? badge.textContent.trim() : '', word: word ? word.textContent.trim() : '', canBuzz, canOk };
      })));

      const clueGiverIdx = roles.findIndex((r) => r.canOk);
      const watchdogIdx = roles.findIndex((r) => r.canBuzz && !r.canOk);
      if (clueGiverIdx === -1) {
        recorder.record({ game: 'dont_say_it', run, phase: `turn_${turn}_active`, severity: 'P0', kind: 'missing_clue_giver', actor: 'players', message: 'No player received active clue-giver controls' });
      } else {
        const secretWord = roles[clueGiverIdx].word;
        const tvLeaked = await tv.eval((w) => w && document.getElementById('hostDontSayItStage').textContent.includes(w), secretWord);
        if (tvLeaked) {
          recorder.record({ game: 'dont_say_it', run, phase: `turn_${turn}_active`, severity: 'P0', kind: 'tv_word_leak', actor: 'TV', message: `TV leaked secret word "${secretWord}" during active turn` });
        }
      }

      await recorder.auditPages([tv, clueGiverIdx >= 0 ? players[clueGiverIdx] : players[0], watchdogIdx >= 0 ? players[watchdogIdx] : players[5]], {
        game: 'dont_say_it', run, phase: `turn_${turn}_active`, captureAlways: run === 1 && turn === 1,
      });

      // Perform realistic actions: Got It, Skip, and Opposing Watchdog Buzz!
      if (clueGiverIdx >= 0) {
        await players[clueGiverIdx].click('#dsiPlayerCorrectBtn');
        await sleep(150);
        await players[clueGiverIdx].eval(() => {
          const skip = document.getElementById('dsiPlayerSkipBtn');
          if (skip && !skip.disabled && !skip.classList.contains('hidden')) skip.click();
        });
        await sleep(150);
      }
      if (watchdogIdx >= 0) {
        await players[watchdogIdx].click('#dsiPlayerBuzzBtn');
        await sleep(150);
      }

      // Mid-turn reload check on P5 during turn 2
      if (turn === 2) {
        await players[4].reload(450);
      }

      // End turn -> verify Turn Summary -> Next Team Turn
      await tv.click('#dsiMcEndTurnBtn');
      await tv.waitFor('#dsiMcNextTurnBtn', 5000);
      await recorder.auditPages([tv, players[5]], {
        game: 'dont_say_it', run, phase: `turn_${turn}_summary`, captureAlways: run === 1 && turn === 1,
      });

      if (turn < 4) {
        await tv.click('#dsiMcNextTurnBtn');
        await sleep(250);
      }
    }

    await tv.click('#dsiMcEndGameBtn');
    await tv.waitFor(() => {
      const go = document.getElementById('hostGameOverStage');
      return go && !go.classList.contains('hidden');
    }, 6000);
    completedRuns += 1;

    await tv.click('#playAgainLobbyBtn');
    await tv.waitFor(() => {
      const lobby = document.getElementById('hostLobbyStage');
      return lobby && !lobby.classList.contains('hidden');
    }, 6000);
    await sleep(250);
  }

  await closeArcadeRoom(tv);
  shared.arcadeRoomCode = null;
  recorder.gameSummaries.dont_say_it = { completedRuns, targetRuns: runs, roomCode };
}

// ─── GAME 5: Car Mode Trivia & Car Debate — 5 Runs (Mobile 360x780 + Desktop 1440x900) ───
async function runCarMode({ baseUrl, tv, players, runs, recorder }) {
  console.log(`\n▶ [5/6] Car Mode (Trivia + Debate) — ${runs} runs`);
  const mobile = players[5]; // MiniMax 360x780
  let completedRuns = 0;

  await mobile.goto(`${baseUrl}/arcade/car`, 500);
  await tv.goto(`${baseUrl}/arcade/car`, 500);

  for (let run = 1; run <= runs; run += 1) {
    const mode = run % 2 === 1 ? 'trivia_car' : 'would_you_rather';
    const page = run % 2 === 1 ? mobile : tv;

    await page.waitFor('#carSetupScreen', 6000);
    await page.select('#carGameSelect', mode);
    await page.select('#carTierSelect', run % 3 === 0 ? 'family_k5' : 'adult_standard');
    await page.select('#carRoundsSelect', '3');
    await page.fill('#carPlayersInput', PERSONAS.map((p) => p.name).join(', '));
    await page.click('#carSetupForm button[type="submit"]');

    await page.waitFor(() => {
      const play = document.getElementById('carPlayScreen');
      return play && !play.classList.contains('hidden');
    }, 6000);

    for (let round = 1; round <= 3; round += 1) {
      await sleep(250);
      if (round === 1) {
        await recorder.auditPages([page], {
          game: 'car_mode', run, phase: `${mode}_r${round}`, captureAlways: run <= 2,
        });
      }

      // Click Hint on trivia rounds if available
      if (mode === 'trivia_car') {
        await page.eval(() => {
          const hb = document.getElementById('carHintBtn');
          if (hb && !hb.classList.contains('hidden') && !hb.disabled) hb.click();
        });
        await sleep(120);
      }

      // Pick option (deliberately vary indices across rounds so wrong & right answers are both exercised)
      await page.eval((idx) => {
        const opts = document.querySelectorAll('#carOptionsStack button');
        const target = opts[idx % opts.length] || opts[0];
        if (target && !target.disabled) target.click();
      }, round + run);
      await sleep(200);

      // Reveal if needed, then Next
      await page.eval(() => {
        const rev = document.getElementById('carRevealBtn');
        if (rev && !rev.classList.contains('hidden')) rev.click();
      });
      await sleep(150);
      await page.waitFor('#carNextBtn', 5000);
      await page.click('#carNextBtn');
      await sleep(200);
    }

    await page.waitFor(() => {
      const done = document.getElementById('carDoneScreen');
      return done && !done.classList.contains('hidden');
    }, 6000);
    await recorder.auditPages([page], {
      game: 'car_mode', run, phase: `${mode}_done`, captureAlways: run === 1,
    });

    completedRuns += 1;
    await page.click('#carPlayAgainBtn');
    await page.waitFor('#carSetupScreen', 5000);
  }

  recorder.gameSummaries.car_mode = { completedRuns, targetRuns: runs };
}

// ─── GAME 6: Wedge Wars — 5 Runs × 8 Players (All 7 Round Types + Final Wager + 9th-Seat Cap) ───
async function runWedgeWars({ baseUrl, browser, tv, players, runs, recorder }) {
  console.log(`\n▶ [6/6] Wedge Wars — ${runs} runs × 8 players (all 7 round types + Final Wager)`);
  let completedRuns = 0;
  const roundTypesObserved = new Set();

  await tv.goto(`${baseUrl}/wedge-wars/tv`, 600);
  await tv.waitFor('#lobby', 8000);

  // Join all 8 mobile players on /wedge-wars/play/
  await Promise.all(players.map(async (p, idx) => {
    const persona = PERSONAS[idx];
    await p.goto(`${baseUrl}/wedge-wars/play/`, 450);
    await p.waitFor('#join', 8000);
    await p.fill('#usernameInput', persona.name);
    await p.eval((i) => {
      const emojis = document.querySelectorAll('#emojiGrid .join__emoji-btn');
      if (emojis[i % emojis.length]) emojis[i % emojis.length].click();
    }, idx);
    await p.click('#joinBtn');
    await p.waitFor(() => {
      const w = document.getElementById('waiting');
      return w && !w.classList.contains('hidden');
    }, 8000);
  }));

  // Verify 9th player is cleanly rejected when room is full (maxPlayers = 8)
  const extra9 = await browser.newPage({ name: 'P9_Extra', width: 360, height: 780, mobile: true });
  try {
    await extra9.goto(`${baseUrl}/wedge-wars/play/`, 400);
    await extra9.fill('#usernameInput', 'NinthNora');
    await extra9.eval(() => {
      const emojis = document.querySelectorAll('#emojiGrid .join__emoji-btn');
      if (emojis[0]) emojis[0].click();
    });
    await extra9.click('#joinBtn');
    await sleep(600);
    const rejected = await extra9.eval(() => {
      const err = document.getElementById('joinError');
      const joinScr = document.getElementById('join');
      return Boolean(joinScr && !joinScr.classList.contains('hidden') && err && !err.classList.contains('hidden') && /full|max/i.test(err.textContent));
    });
    if (!rejected) {
      recorder.record({
        game: 'wedge_wars', run: 1, phase: 'lobby_9th_player', severity: 'P1', kind: 'max_players_not_enforced',
        actor: 'P9_Extra', message: '9th player was not shown full-room rejection message in Wedge Wars lobby',
      });
    }
  } finally {
    await extra9.close();
  }

  for (let run = 1; run <= runs; run += 1) {
    // Select 7 rounds on Run 1 (covers all 7 round types!), 3 rounds on Runs 2..5 for fast 5x sweep
    const roundCount = run === 1 ? '7' : '3';
    await tv.eval((rc) => {
      const btn = document.querySelector(`#roundCountButtons button[data-value="${rc}"]`);
      if (btn) btn.click();
    }, roundCount);
    await sleep(150);

    await tv.click('#startGameBtn');

    // Event-driven loop driving the full Wedge Wars match through every screen until #gameOver
    const matchDeadline = Date.now() + 360000;
    let lastTvScreen = '';
    let lastRoundType = '';
    let stepTicks = 0;
    let reloadedInRun = false;
    let pausedInRun = false;
    const seenWwQuestions = new Set();
    const capturedRoundTypes = new Set();

    while (Date.now() < matchDeadline) {
      stepTicks += 1;
      const tvState = await tv.eval(() => {
        const screens = ['lobby', 'loading', 'roundIntro', 'question', 'answerReveal', 'roundResults', 'endgame', 'finalWagerStake', 'finalWagerQuestion', 'finalWagerReveal', 'gameOver'];
        const active = screens.find((id) => {
          const el = document.getElementById(id);
          return el && !el.classList.contains('hidden');
        }) || 'unknown';
        const rtName = document.getElementById('roundTypeName');
        const qCat = document.getElementById('questionCategory');
        const qText = document.getElementById('questionText');
        const timerEl = document.getElementById('timerText');
        const hasOverride = document.querySelectorAll('#overrideSection .override-btn, #fwOverrideSection .override-btn').length;
        return {
          active,
          roundType: rtName ? rtName.textContent.trim() : '',
          qCat: qCat ? qCat.textContent.trim() : '',
          qText: qText ? qText.textContent.trim() : '',
          timerSec: timerEl ? parseInt(timerEl.textContent.trim(), 10) : null,
          hasOverride,
        };
      });

      if (tvState.active === 'gameOver') {
        await recorder.auditPages([tv, players[0], players[5]], {
          game: 'wedge_wars', run, phase: 'game_over', captureAlways: run === 1,
        });
        break;
      }

      if (tvState.active !== lastTvScreen) {
        lastTvScreen = tvState.active;
        if (tvState.active === 'roundIntro' && tvState.roundType) {
          lastRoundType = tvState.roundType;
          roundTypesObserved.add(tvState.roundType);
        }
        if (tvState.active === 'question' && tvState.qText && !/^pick your category!?$/i.test(tvState.qText)) {
          const qKey = `${lastRoundType}|${tvState.qText}`;
          if (seenWwQuestions.has(qKey)) {
            recorder.record({ game: 'wedge_wars', run, phase: 'question_freshness', severity: 'P1', kind: 'repeated_question', actor: 'TV', message: `Repeated Wedge Wars question: "${tvState.qText.slice(0, 80)}"` });
          }
          seenWwQuestions.add(qKey);
        }
        const needShot = run === 1 && tvState.active === 'question' && lastRoundType && !capturedRoundTypes.has(lastRoundType);
        if (needShot) capturedRoundTypes.add(lastRoundType);
        if (['question', 'answerReveal', 'finalWagerStake', 'finalWagerQuestion', 'finalWagerReveal'].includes(tvState.active)) {
          await recorder.auditPages([tv, players[0], players[5]], {
            game: 'wedge_wars', run, phase: `${tvState.active}_${(lastRoundType || 'gen').toLowerCase().replace(/[^a-z0-9]+/g, '_')}`, captureAlways: needShot || (run === 1 && ['answerReveal', 'finalWagerStake', 'finalWagerQuestion', 'finalWagerReveal'].includes(tvState.active)),
          });
        }
      }

      // Pause/Resume timer freeze oracle once on Run 1
      if (run === 1 && !pausedInRun && tvState.active === 'question' && Number.isFinite(tvState.timerSec) && tvState.timerSec >= 4) {
        pausedInRun = true;
        const beforePause = tvState.timerSec;
        await tv.eval(() => {
          const p = document.getElementById('pauseGameBtn');
          if (p) p.click();
        });
        await sleep(2200);
        const duringPause = await tv.eval(() => {
          const el = document.getElementById('timerText');
          return el ? parseInt(el.textContent.trim(), 10) : null;
        });
        if (Number.isFinite(duringPause) && duringPause < beforePause - 1) {
          recorder.record({ game: 'wedge_wars', run, phase: 'pause_timer', severity: 'P1', kind: 'timer_ran_while_paused', actor: 'TV', message: `Timer dropped from ${beforePause}s to ${duringPause}s during 2.2s pause` });
        }
        await tv.eval(() => {
          const r = document.getElementById('pauseResumeBtn');
          if (r) r.click();
        });
        await sleep(200);
      }

      // Live Close Call option spoiler + Lifeline applicability oracle on phone P6
      if (tvState.active === 'question') {
        const phoneAudit = await players[5].eval(() => {
          const rtBadge = document.getElementById('roundTypeBadge');
          const rtText = rtBadge ? rtBadge.textContent.trim().toUpperCase() : '';
          const opts = Array.from(document.querySelectorAll('#answerArea .answer-btn')).map((b) => b.textContent.trim());
          const spoiled = rtText.includes('CLOSE CALL')
            ? opts.filter((o) => /\([^)]*(\d|first|second|third|most|least|rank|#)/i.test(o))
            : [];
          const hintBtn = document.querySelector('#hintBtn, .lifeline-btn--hint, button[data-lifeline="hint"]');
          const allBtns = Array.from(document.querySelectorAll('button')).filter((b) => /Hint \(|Co-op Friend \(/i.test(b.textContent) && window.getComputedStyle(b).display !== 'none' && !b.closest('.hidden'));
          return { rtText, spoiled, lifelineBtnsVisible: allBtns.map((b) => b.textContent.trim()), hasHintBtn: Boolean(hintBtn) };
        });
        if (phoneAudit && phoneAudit.spoiled.length >= 2) {
          recorder.record({
            game: 'wedge_wars', run, phase: 'close_call_spoiler', severity: 'P0', kind: 'closecall_option_spoiler',
            actor: 'P6', message: `Live Close Call options leak values/ranks: ${phoneAudit.spoiled.join(' | ')}`,
          });
        }
        if (phoneAudit && (phoneAudit.rtText.includes('CLOSE CALL') || phoneAudit.rtText.includes('GRAB BAG')) && phoneAudit.lifelineBtnsVisible.length > 0) {
          recorder.record({
            game: 'wedge_wars', run, phase: `lifelines_${phoneAudit.rtText.toLowerCase().replace(/\s+/g, '_')}`, severity: 'P2', kind: 'lifeline_visible_unsupported_round',
            actor: 'P6', message: `Lifeline buttons (${phoneAudit.lifelineBtnsVisible.join(', ')}) shown during ${phoneAudit.rtText}`,
          });
        }
      }

      // Mid-round reload test on P5 once per run during question
      if (!reloadedInRun && tvState.active === 'question') {
        reloadedInRun = true;
        await players[4].reload(500);
      }

      // Host skips intros/reveals/results quickly with 'n' key (after verifying screen rendered)
      if (['roundIntro', 'answerReveal', 'roundResults', 'endgame', 'finalWagerReveal'].includes(tvState.active)) {
        // Test Host Override button on Free-Text / Final Wager reveal once
        if (tvState.hasOverride > 0 && run === 1) {
          await tv.eval(() => {
            const btn = document.querySelector('#overrideSection .override-btn, #fwOverrideSection .override-btn');
            if (btn) btn.click();
          });
          await sleep(150);
        }
        await sleep(150);
        await tv.eval(() => {
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', code: 'KeyN', bubbles: true }));
        });
        await sleep(180);
        continue;
      }

      // Drive all 8 mobile players based on what is currently active on each phone!
      const spellIssues = await Promise.all(players.map(async (p, idx) => {
        return p.eval((playerIdx, runNum) => {
          const issues = [];
          // 1. Wedge Pick overlay
          const wedgeOverlay = document.getElementById('wedgePickOverlay');
          const wedgeBtn = wedgeOverlay && wedgeOverlay.classList.contains('active')
            ? wedgeOverlay.querySelector('.wedge-pick-btn:not([disabled])')
            : null;
          if (wedgeBtn) {
            wedgeBtn.click();
            return issues;
          }

          // 2. Final Wager Stake screen
          const fwStake = document.getElementById('finalWagerStake');
          if (fwStake && !fwStake.classList.contains('hidden')) {
            const lockBtn = document.getElementById('fwLockWagerBtn');
            const controls = document.getElementById('fwWagerControls');
            if (controls && !controls.classList.contains('hidden') && lockBtn && !lockBtn.disabled) {
              const numInp = document.getElementById('fwWagerNumberInput');
              if (numInp) {
                const max = Number(numInp.max) || 200;
                numInp.value = String(playerIdx === 3 ? 0 : Math.min(max, 50));
                numInp.dispatchEvent(new Event('input', { bubbles: true }));
              }
              lockBtn.click();
            }
            return issues;
          }

          // 3. Final Wager Question screen
          const fwQ = document.getElementById('finalWagerQuestion');
          if (fwQ && !fwQ.classList.contains('hidden')) {
            const ftInp = fwQ.querySelector('.free-text-input');
            const ftSubmit = fwQ.querySelector('.free-text-submit');
            if (ftInp && ftSubmit && !ftInp.disabled) {
              if (ftInp.getAttribute('spellcheck') !== 'true' || ftInp.getAttribute('autocorrect') !== 'on') {
                issues.push(`Final Wager input missing spellcheck/autocorrect (spellcheck=${ftInp.getAttribute('spellcheck')}, autocorrect=${ftInp.getAttribute('autocorrect')})`);
              }
              ftInp.value = playerIdx === 3 ? 'wrong final 9999' : 'final test answer';
              ftInp.dispatchEvent(new Event('input', { bubbles: true }));
              ftSubmit.click();
              return issues;
            }
            const mcBtns = fwQ.querySelectorAll('.answer-btn:not([disabled])');
            if (mcBtns.length > 0) {
              mcBtns[(playerIdx + runNum) % mcBtns.length].click();
            }
            return issues;
          }

          // 4. Regular Question screen (MC, Blitz, CloseCall, FreeText, Switchagories, Steal, GrabBag)
          const qScr = document.getElementById('question');
          if (!qScr || qScr.classList.contains('hidden')) return issues;

          const buzzBtn = qScr.querySelector('.buzz-btn:not([disabled])');
          if (buzzBtn && buzzBtn.offsetParent !== null) {
            buzzBtn.click();
            return issues;
          }

          const catBtns = qScr.querySelectorAll('.category-pick-btn:not([disabled])');
          if (catBtns.length > 0) {
            catBtns[(playerIdx + runNum) % catBtns.length].click();
            return issues;
          }

          const gbBtns = qScr.querySelectorAll('.grab-bag-btn:not([disabled]):not(.grab-bag-btn--picked):not(.grab-bag-btn--disabled)');
          if (gbBtns.length > 0) {
            gbBtns[(playerIdx + runNum) % gbBtns.length].click();
            return issues;
          }

          const ftInp = qScr.querySelector('.free-text-input');
          const ftSubmit = qScr.querySelector('.free-text-submit');
          if (ftInp && ftSubmit && !ftInp.disabled) {
            if (ftInp.getAttribute('spellcheck') !== 'true' || ftInp.getAttribute('autocorrect') !== 'on') {
              issues.push(`Wedge Wars free-text input missing spellcheck/autocorrect (spellcheck=${ftInp.getAttribute('spellcheck')}, autocorrect=${ftInp.getAttribute('autocorrect')})`);
            }
            ftInp.value = playerIdx === 3 ? 'wrong answer 1968' : (playerIdx === 2 ? 'cheeta typo' : 'trivia guess');
            ftInp.dispatchEvent(new Event('input', { bubbles: true }));
            ftSubmit.click();
            return issues;
          }

          const mcBtns = qScr.querySelectorAll('.answer-btn:not([disabled])');
          if (mcBtns.length > 0) {
            mcBtns[(playerIdx + runNum) % mcBtns.length].click();
          }
          return issues;
        }, idx, run);
      }));

      for (let i = 0; i < spellIssues.length; i += 1) {
        for (const msg of spellIssues[i] || []) {
          recorder.record({ game: 'wedge_wars', run, phase: tvState.active, severity: 'P1', kind: 'spellcheck_missing', actor: players[i].name, message: msg });
        }
      }

      // If Grab Bag or Steal stalls on a single player's turn, give brief tick
      await sleep(150);
    }

    const reachedGameOver = await tv.eval(() => {
      const go = document.getElementById('gameOver');
      return Boolean(go && !go.classList.contains('hidden'));
    });

    if (!reachedGameOver) {
      recorder.record({
        game: 'wedge_wars', run, phase: lastTvScreen || 'timeout', severity: 'P0', kind: 'match_stalled',
        actor: 'TV', message: `Wedge Wars run ${run} did not reach #gameOver within 360s (last screen: ${lastTvScreen})`,
      });
      await recorder.capturePair(tv, players[0], `wedge_wars_r${run}_stall`);
      // Recover back to lobby via #exitGameBtn (auto-confirm dialog so CDP never blocks)
      await tv.eval(() => {
        const origConfirm = window.confirm;
        window.confirm = () => true;
        try {
          const exitBtn = document.getElementById('exitGameBtn') || document.getElementById('backToLobbyBtn');
          if (exitBtn) exitBtn.click();
        } finally {
          window.confirm = origConfirm;
        }
      });
      await tv.waitFor(() => {
        const lobby = document.getElementById('lobby');
        return lobby && !lobby.classList.contains('hidden');
      }, 8000);
    } else {
      completedRuns += 1;
      await tv.click('#backToLobbyBtn');
      await tv.waitFor(() => {
        const lobby = document.getElementById('lobby');
        return lobby && !lobby.classList.contains('hidden');
      }, 6000);
      await sleep(300);
    }
  }

  recorder.gameSummaries.wedge_wars = {
    completedRuns,
    targetRuns: runs,
    roundTypesObserved: Array.from(roundTypesObserved),
  };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  fs.mkdirSync(path.dirname(opts.reportPath), { recursive: true });
  const tempDbPath = path.join(process.cwd(), 'scratch', `playtest_8p_${Date.now()}.sqlite`);

  console.log(`=== Double J's Arcade 9-Viewport 8-Player Playtest ===`);
  console.log(`Games: ${opts.games.join(', ')} | Runs/game: ${opts.runs} | Screenshots: ${opts.screenshots ? 'ALL' : 'ON_BUG'}`);

  const server = await startServer(tempDbPath);
  console.log(`Server booted at ${server.baseUrl} (offline mode, isolated SQLite DB)`);

  const browser = await launchBrowser();
  const recorder = new PlaytestRecorder(opts);

  try {
    const tv = await browser.newPage({ name: 'TV', width: 1440, height: 900, mobile: false });
    const players = [];
    for (const p of PERSONAS) {
      players.push(await browser.newPage({ name: p.id, width: p.width, height: p.height, mobile: true }));
    }

    const shared = { arcadeRoomCode: null };
    const runners = {
      split_decision: () => runSplitDecision({ baseUrl: server.baseUrl, tv, players, runs: opts.runs, recorder, shared }),
      buzzer_blitz: () => runBuzzerBlitz({ baseUrl: server.baseUrl, tv, players, runs: opts.runs, recorder, shared }),
      out_of_context: () => runOutOfContext({ baseUrl: server.baseUrl, tv, players, runs: opts.runs, recorder, shared }),
      dont_say_it: () => runDontSayIt({ baseUrl: server.baseUrl, tv, players, runs: opts.runs, recorder, shared }),
      car_mode: () => runCarMode({ baseUrl: server.baseUrl, tv, players, runs: opts.runs, recorder }),
      wedge_wars: () => runWedgeWars({ baseUrl: server.baseUrl, browser, tv, players, runs: opts.runs, recorder }),
    };

    for (const game of opts.games) {
      if (!runners[game]) {
        throw new Error(`Unknown game "${game}". Valid: ${ALL_GAMES.join(', ')}`);
      }
      try {
        await runners[game]();
      } catch (err) {
        recorder.record({
          game, run: 0, phase: 'runner_exception', severity: 'P0', kind: 'runner_crash',
          actor: 'runner', message: err && err.message ? err.message : String(err),
        });
        await recorder.capturePair(tv, players[0], `${game}_crash`);
      }
      // Drain any trailing diagnostics after each game
      await recorder.auditPages([tv, ...players], { game, run: opts.runs, phase: 'post_game_drain', captureOnIssue: false });
    }

    const report = recorder.toJSON();
    fs.writeFileSync(opts.reportPath, JSON.stringify(report, null, 2), 'utf8');

    console.log(`\n=== PLAYTEST SUMMARY ===`);
    console.log(`Report written: ${opts.reportPath}`);
    console.log(`Unique findings: ${report.totalUniqueFindings} | Screenshots: ${report.screenshotsCount}`);
    for (const [g, s] of Object.entries(report.summaries)) {
      console.log(`  - ${g}: ${s.completedRuns}/${s.targetRuns} runs completed${s.roundTypesObserved ? ` (rounds seen: ${s.roundTypesObserved.join(', ')})` : ''}`);
    }
    if (report.findings.length > 0) {
      console.log(`\nFindings:`);
      for (const f of report.findings) {
        console.log(`  ${f.id} [${f.severity}] ${f.game} (${f.phase}, ${f.actor}, x${f.occurrences}): ${f.message}`);
      }
    }
  } finally {
    await browser.close();
    await server.stop();
    for (const ext of ['', '-wal', '-shm']) {
      try { fs.rmSync(`${tempDbPath}${ext}`, { force: true }); } catch (_e) { /* ignore */ }
    }
  }
}

main().catch((err) => {
  console.error('FATAL:', err);
  process.exit(1);
});
