---
project: partygame
topic:   all-audit
type:    review
status:  active
version: "01"
created: 2026-11-27
updated: 2026-11-27
tool:    antigravity
---

# Comprehensive Read-Only Code Audit (`all` lenses) — `party_game`

### Summary
Overall state: The 116-test suite passes (`node --test tests/*.test.js`, 424ms) across both Wedge Wars (including Slices 1–4) and Imposter, with zero code secrets and strong XSS/prompt-injection guardrails already in place.
Biggest risk: Uncaught null dereference in `server/index.js:223` (`C15`) can crash the Node server process on a stale `PLAYER_ANSWER` while streaming rounds, alongside a Final Wager async startup race (`C1`) and public `socket.id` session takeover (`X1`).
Recommended first fix: Start with **C15** (`server/index.js:217-231`) — a 1-line low-risk server-crash fix — followed immediately by **C1** (`server/finalWager.js`) and **X1** (secret reconnect tokens).

---

### Coverage
- **Read fully (all 4 lenses):** `package.json`, `.gitignore`, `.env.example`, `server/index.js`, `server/gameManager.js`, `server/finalWager.js`, `server/imposterManager.js`, `server/imposterWords.js`, `server/questionGenerator.js`, `server/geminiClient.js`, `server/scoring.js`, `server/testQuestions.js`, `server/roundTypes/*.js` (all 7 modules), `public/shared/socket-helpers.js`, `public/shared/common.css`, `public/host/index.html`, `public/host/host.js`, `public/player/index.html`, `public/player/player.js`, `scripts/smoke_playtest.js`, `data/triviaBank.json`, `backlog.md`, `docs/partygame_handoff.md`, `docs/partygame_artifacts_index.md`.
- **Skimmed:** `public/host/host.css`, `public/player/player.css`, `package-lock.json` (version & selector scans).
- **Skipped:** `.env` (intentionally unread per security audit rule), `tests/*` (grepped only for dead-code caller checks), `README.md`, `docs/partygame_general-audit_review.md`, `docs/partygame_wedge-wars-upgrade_plan.md`.
- **Test suite:**
  - Command: `node --test tests/*.test.js`
  - Result: **116 tests, 116 pass, 0 fail** (`423.8ms`).
- **Evidence tools:**
  - `eslint`, `knip`, `ts-prune`, `semgrep`: **not installed**.
  - `npm audit --omit=dev`: **5 vulnerabilities** (1 critical `proxy-addr`, 3 high `body-parser`, `engine.io`, `socket.io-parser`, 1 moderate `qs`; fix available via `npm audit fix`).
  - Performance measurements: No runtime CPU/memory profiler was run; all `perf` findings are marked **suspected**.
- **Pass 3 Adversarial Verification:** Independent read-only verifier reviewed all 11 candidate High findings: **7 confirmed High** (`C1`, `C2`, `C3` [Imposter], `C4`, `C6`, `C15`, `X1`), **3 downgraded to Medium** (`C5`, `C7`, `X2`), **1 downgraded to Low** (`X3`), **0 refuted**.

---

### Findings

| ID | Lens | Severity | Finding | Evidence | Risk if changed | Status |
|---|---|---|---|---|---|---|
| C15 | crash | High | Uncaught `TypeError` server crash when `PLAYER_ANSWER` arrives while streaming round slot is `null` | `server/index.js:217-231`, `server/gameManager.js:384, 1109` | Low | Fixed (a419689) |
| C1 | crash | High | `FinalWagerController.startStake()` sets `FINAL_WAGER_STAKE` before awaiting question, causing `TypeError` in `reveal()` and wedged finale on `KeyN`/early wager | `server/finalWager.js:50-85, 169-265, 354-355`, `server/gameManager.js:435` | Low | Fixed (81b7f37) |
| C2 | crash | High | Gemini `callWithRetry()` ignores `AbortSignal` and has no request timeout, stalling Final Wager 8s fallback, `createRoundStream.cancel()`, and `judgeAnswer()` (also **suspected** perf leak) | `server/geminiClient.js:203-238`, `server/finalWager.js:71-84`, `server/questionGenerator.js:157, 203-206` | Medium | Fixed (9a5020f) |
| C3 | crash | High | Imposter Play Again and `IMPOSTER_GUESS` skip bump `sessionEpoch` without pruning `disconnected` players, creating permanent zombies that deadlock `ROLE_REVEAL`/voting auto-advance | `server/imposterManager.js:172, 218, 378, 487, 683, 793, 1241-1243, 1342-1350` | Medium | Fixed (52b58f2) |
| C4 | crash | High | Mid-reveal player reconnect during `await geminiClient.judgeAnswer()` uses stale `oldId`, silently dropping Final Wager score/wedge/verdict and breaking Free-Text results/overrides | `server/finalWager.js:333-417, 664-666`, `server/gameManager.js:700-799, 916-929` | Low | Fixed (cc800c9) |
| C6 | crash | High | Missing round-type and sub-phase guards in `handleCategoryPick()` and `submitAnswer()` allow resetting Switchagories timers, cheating 2× category, or triggering premature reveal | `server/gameManager.js:604-614, 662-665, 1455-1473` | Low | Fixed (d96e244) |
| X1 | security | High | Publicly broadcast `socket.id` accepted as `reconnectId` without checking `candidate.disconnected` or a secret token; enables active/disconnected player takeover and Imposter secret word/role/whisper exfiltration | `server/gameManager.js:97-124, 1663-1677`, `server/imposterManager.js:1454-1504, 1611-1614`, `server/index.js:196-215` | Medium | Fixed (0204103) |
| X9 | security | High | 5 production dependency CVEs (`proxy-addr` critical, `body-parser`/`engine.io`/`socket.io-parser` high, `qs` moderate) and deprecated `@google/generative-ai` SDK | `npm audit --omit=dev` (`package.json:11-17`, `package-lock.json`) | Medium | Known — `backlog.md:11` |
| C5 | crash | Medium | `AudioManager.play*()` reads `this.ctx.currentTime` without checking `_init()`/`this.ctx`, aborting host renders if Web Audio is unavailable or throws (downgraded from High in Pass 3) | `public/host/host.js:109-115, 215-289` | Low | Fixed (0775d40) |
| C7 | crash | Medium | `closeCallRound.scoreAnswer()` omits null check on timed-out `answer: null`, awarding `correct: true` and incrementing streaks/accuracy (downgraded from High in Pass 3) | `server/roundTypes/closeCallRound.js:61-66`, `server/gameManager.js:621-629, 844-870` | Low | Fixed (56c1b11) |
| C8 | crash | Medium | `selectstart` listener calls `e.target.closest('button')` without checking `Element`, throwing `TypeError` when `e.target` is a `Text` node | `public/player/player.js:2727-2731` | Low | Fixed (1d65bda) |
| C9 | crash | Medium | `validateQuestions()` accepts `NaN` and non-integer float `correctIndex` because `< 0 || > 3` is `false` for `NaN`/`1.5` | `server/questionGenerator.js:335, 356, 399` | Low | Fixed (2b3c32a) |
| C10 | crash | Medium | `ImposterManager.handleImposterGuess()` `finally` block unconditionally clears `guessJudgingInFlight = false`, potentially racing a newer round's guess after host skip | `server/imposterManager.js:952-1002` | Low | Fixed (e2a0579) |
| C11 | crash | Medium | Host `GAME_PAUSED` does not cancel `autoAdvanceTimeout` on `ROUND_RESULTS`, emitting `HOST_ADVANCE` while paused and running timers behind `#pauseOverlay` | `public/host/host.js:1292-1294, 1766-1788, 2047-2053`, `server/gameManager.js:1116-1160` | Low | Fixed (df70c18) |
| C12 | crash | Medium | Transient socket disconnect while `state.joinPending === true` permanently leaves `#joinBtn` disabled until manual refresh | `public/player/player.js:498-508, 534-556` | Low | Fixed (33ccb6c) |
| C13 | crash | Medium | Missing `server.on('error')` handler and `PORT` range validation (`0..65535`) causes unhandled `EADDRINUSE` crash or silent non-listening process on negative/oversized `PORT` | `server/index.js:25-26, 31, 420-439` | Low | Fixed (a2f9d54) |
| C14 | crash | Medium | Stale `playerId` captured in steal/grabBag timeout closures and un-remapped `lastAnswerRevealPayload`/`lastGameOverPayload` on mid-game reconnect | `server/gameManager.js:282-307, 1526-1530, 1994-2027, 2182-2193` | Low | Fixed (70090a7) |
| P2 | perf | Medium | **Suspected:** N+1 `GAME_GRAB_BAG_PICK` socket emissions and repeated `_getScoreboard()` sorting inside loop on TV reconnect mid-Grab Bag, firing burst Web Audio oscillators | `server/gameManager.js:2221-2234`, `public/host/host.js:1960-1987` | Low | Fixed (13759f8) |
| P3 | perf | Medium | **Suspected:** Non-passive `touchmove` listener on `document.body` blocks compositor scrolling and runs `getComputedStyle` in an ancestor loop every touch frame | `public/player/player.js:2703-2724` | Low | Fixed (58a49d7) |
| P4 | perf | Medium | **Suspected:** 20 Hz `setInterval` mutates `style.width` on host progress bars while CSS runs overlapping `transition: width 0.1s linear` | `public/host/host.js:776-789, 1766-1788`, `public/host/host.css:474-480, 1005-1011` | Low | Fixed (cc1abf1) |
| P5 | perf | Medium | **Suspected:** `GameManager.startGame()` from `GAME_OVER` does not itself prune disconnected players/closed sockets (mitigated via `server/index.js:315` for Wedge Wars, not for direct callers or Imposter) | `server/gameManager.js:313-376, 1685-1689` | Low | Fixed (c1ecbc2) |
| S1 | structure | Medium | Bidirectional private-member coupling between `FinalWagerController` and `GameManager` (6 `_private` methods + direct state/deadline mutations) | `server/finalWager.js:54-57, 126, 164, 509, 612-614`, `server/gameManager.js:1418-1422` | High | Open |
| S2 | structure | Medium | `GameManager` doubles as global lobby/player store while `ImposterManager` directly mutates `gameManager.players` without a shared session registry | `server/imposterManager.js:81, 150-156, 1480-1485`, `server/index.js:141-142, 410-414` | High | Open |
| S3 | structure | Medium | Transport layer inspects `gameManager.questions.rounds[currentRound]` directly to route `PLAYER_ANSWER` (structural root cause of `C15`) | `server/index.js:217-231` | Low | Open |
| S4 | structure | Medium | Monolithic `GameManager` (2,277 lines) embeds Steal/Switchagories/Grab Bag state machines inline while `roundTypes/*.js` rely on a 7-arg positional `scoreAnswer` signature | `server/gameManager.js:504-873, 1455-1608`, `server/roundTypes/stealRound.js:45` | High | Open |
| S5 | structure | Medium | `server/geminiClient.js` mixes 5 responsibilities: OpenAI transport, Gemini transport, Wedge Wars prompts, Imposter prompts, and offline fuzzy/shuffle helpers | `server/geminiClient.js:1-615` | Medium | Open |
| S6 | structure | Medium | Monolithic dual-game client IIFEs (`host.js` 3,313 lines; `player.js` 2,753 lines) and server-only LLM prompt guidance shipped to browsers via `socket-helpers.js` | `public/host/host.js:1-3313`, `public/player/player.js:1-2753`, `public/shared/socket-helpers.js:211-252` | Medium | Open |
| S7 | structure | Medium | Exact copy-paste of `normalizeWord`, `levenshtein`, and `fuzzyMatchWord` between `imposterManager.js` and `geminiClient.js` | `server/imposterManager.js:40-76`, `server/geminiClient.js:412-455` | Low | Open |
| S8 | structure | Medium | Duplicated Free-Text judging pipeline between `gameManager.js` and `finalWager.js`, causing drift (`gameManager.js` omits `difficulty`) | `server/gameManager.js:698-765`, `server/finalWager.js:365-408` | Medium | Open |
| S9 | structure | Medium | Duplicated countdown timers (`host.js` 3× with inconsistent Imposter pause resync; `player.js` 2×) and 4× MC option button builders in `player.js` | `public/host/host.js:513-618, 2047-2073, 2119-2159`, `public/player/player.js:1115-1146, 1440-1469, 1762-1860, 1888-1931, 2273-2298` | Medium | Open |
| S10 | structure | Medium | Parallel live vs reconnect payload builders across every phase of `ImposterManager`, plus duplicated reconnect/timer plumbing across managers | `server/imposterManager.js:400-437, 549-772, 1571-1796`, `server/gameManager.js:97-151, 1386-1449` | Medium | Open |
| S11 | structure | Medium | Live batch path in `generateAllQuestions` is bypassed in production (**likely dead in production** — called only in `testMode` and `G12` test) | `server/questionGenerator.js:235-281`, `server/gameManager.js:380-405` | Low | Open |
| X2 | security | Medium | Unvalidated `optionIndex` in `submitGrabBagPick` is broadcast verbatim and interpolated into `querySelector`, causing CSS selector injection / client `DOMException` (downgraded from High in Pass 3) | `server/gameManager.js:1551-1604`, `public/host/host.js:1973`, `public/player/player.js:1734` | Low | Open |
| X4 | security | Medium | Free-Text `judgeAnswer` omits `this.difficulty` (disabling Kids/Family safety policy), XML delimiters lack `<`/`>` neutralization, and question/word generators pass `systemInstruction = undefined` | `server/gameManager.js:745-749`, `server/geminiClient.js:386-405, 504-527, 537-600` | Low | Open |
| X5 | security | Medium | Missing type/range validation on `submitStealAnswer` and missing server-side length cap before storing/broadcasting `handleImposterGuess` | `server/gameManager.js:1533-1545`, `server/imposterManager.js:952-998` | Low | Open |
| X6 | security | Medium | `HOST_TOKEN` accepted in URL query string, compared with non-constant-time `===`, and inconsistently checked on reconnect (`suppliedToken` vs resolved `token`) | `server/index.js:123-128, 146-156` | Low | Open |
| P6 | perf | Low | **Suspected:** Synchronous `fs.readFileSync` + `JSON.parse` of `data/triviaBank.json` (~49 KB) on first runtime fallback blocks the Node event loop | `server/questionGenerator.js:10-17` | Low | Open |
| P7 | perf | Low | **Suspected:** `escapeHTML`/`escapeHtml` creates a detached DOM `<div>` per call inside list-render loops | `public/host/host.js:702-706`, `public/player/player.js:2692-2696` | Low | Open |
| P8 | perf | Low | **Suspected:** `Confetti._loop()` transforms/draws off-screen particles (`y < -20`) every frame and uses O(n) `splice` mid-loop | `public/host/host.js:317-362` | Low | Open |
| P9 | perf | Low | **Suspected:** `visualViewport` `resize` re-queries all 17 `.screen` elements and writes inline `style.height` to hidden screens on every keyboard animation frame | `public/player/player.js:2734-2741` | Low | Open |
| P10 | perf | Low | **Suspected:** `pickFromPool` scans pool 4× re-running regex normalization and deep-clones via `JSON.parse(JSON.stringify(...))` | `server/questionGenerator.js:37-54` | Low | Open |
| S12 | structure | Low | Repeated utility snippets: category normalization (4×), `wedgeColors` rebuild (3×), Fisher-Yates shuffle (7+ copies) | `server/gameManager.js:1058, 1344, 1640, 1832`, `server/finalWager.js:712, 784`, `public/host/host.js:624`, `public/player/player.js:68` | Low | Open |
| S13 | structure | Low | Confirmed dead server code: `_getEndgameMessage()`, `createRoundStream().getSync()`, and 3 unused imports (`pickOfflineFinalWagerQuestion`, `ROUND_TYPES`, `CATEGORIES`) | `server/gameManager.js:12, 2048-2050`, `server/questionGenerator.js:8, 200-202`, `server/scoring.js:6` | Low | Open |
| S14 | structure | Low | Dead player `#playAgainBtn` (permanently hidden/disabled) whose handler emits host-only `EVENTS.RETURN_TO_LOBBY` | `public/player/index.html:357-359`, `public/player/player.js:255, 364-375`, `server/index.js:360-364` | Low | Open |
| S15 | structure | Low | Dead client branches for unemitted fields (`wedgeUpdates`, `wedgeEarned`, `speedBonus`) and unreachable `inputType`s (`'buzz'`, `'categoryPick'`) | `public/host/host.js:1120-1122, 1277-1289`, `public/player/player.js:1418-1421, 2073-2080`, `public/player/index.html:183-186` | Low | Open |
| S16 | structure | Low | Legacy/test-only hooks (`setTotalRounds`, `register:host`, `isExternalGameActive` param) (**likely dead in production**), write-only client state fields, and 10 unused cached DOM refs | `server/scoring.js:12, 24-26`, `server/index.js:190-193`, `server/gameManager.js:91-95`, `public/host/host.js:90-95`, `public/player/player.js:23, 37, 100-249` | Low | Open |
| X3 | security | Low | Raw upstream OpenAI/Gemini HTTP error text passed to `GAME_ERROR` when `allowOfflineFallback` is `false` (downgraded from High in Pass 3; unreachable in shipped UI) | `server/geminiClient.js:160-163, 179-181, 230-232`, `server/gameManager.js:421, 465, 1691-1694` | Low | Open |
| X7 | security | Low | Prototype-chain lookup on `IMPOSTER_WORD_PACKS[id]` allows keys like `"constructor"` to pass validation and throw `TypeError` | `server/imposterManager.js:191-193`, `server/imposterWords.js:716-718, 728` | Low | Open |
| X8 | security | Low | `escapeHTML`/`escapeHtml` leaves `"` and `'` unescaped (latent attribute-injection risk); Express exposes `X-Powered-By` and sets no baseline security headers | `public/host/host.js:702-706`, `public/player/player.js:2692-2696`, `server/index.js:30-35` | Low | Open |

---

### Detail — High severity only

#### C15 — Uncaught `TypeError` server crash when `PLAYER_ANSWER` arrives while streaming round slot is `null`
- **Evidence:**
  ```js
  // server/index.js:217-231
  socket.on(EVENTS.PLAYER_ANSWER, (payload) => {
    if (imposterManager.isActive()) return;
    const { answer, timestamp } = (payload && typeof payload === 'object') ? payload : {};
    // Route to appropriate handler based on round type
    if (gameManager.questions && gameManager.currentRound < gameManager.questions.rounds.length) {
      const roundData = gameManager.questions.rounds[gameManager.currentRound];
      if (roundData.roundType === 'grabBag') {
  ```
  ```js
  // server/gameManager.js:384 & 1109
  this.questions = { rounds: new Array(roundDefs.length).fill(null) };
  ...
  this.currentRound++;
  ```
- **Why it matters:** During live streaming Round 0 `LOADING`, or during `ROUND_RESULTS` / `LOADING` while Round 2+ is still generating in the background, `gameManager.questions.rounds[gameManager.currentRound]` is `null`. Because `socket.on(EVENTS.PLAYER_ANSWER)` is synchronous with no `try/catch` and `server/index.js` has no `uncaughtException` handler, any late or stray `PLAYER_ANSWER` packet throws `TypeError: Cannot read properties of null (reading 'roundType')` and **crashes the entire Node.js server**.
- **Fix plan:**
  - *What changes:* Guard `if (roundData && roundData.roundType === 'grabBag')` in `server/index.js:223` (or move Grab Bag vs standard answer dispatch inside `GameManager.handlePlayerAnswer()`).
  - *What must not change:* Existing `PLAYER_ANSWER` routing for active Grab Bag and non-Grab-Bag rounds.
  - *How it will be checked:* Add a unit test verifying `PLAYER_ANSWER` while `rounds[currentRound] === null` is safely ignored without throwing, plus re-run `node --test tests/*.test.js`.

---

#### C1 — `FinalWagerController.startStake()` exposes `FINAL_WAGER_STAKE` before `this.question` is populated
- **Evidence:**
  ```js
  // server/finalWager.js:50-55, 74
  async startStake() {
    this.reset();
    const stakeEpoch = this.epoch;
    this.active = true;
    this.gm.state = GAME_STATES.FINAL_WAGER_STAKE;
    ...
    const generated = await geminiClient.generateQuestions(...);
  ```
  ```js
  // server/finalWager.js:169-173, 218-219, 354-355
  submitWager(playerId, rawAmount) {
    if (this.gm.state !== GAME_STATES.FINAL_WAGER_STAKE) return;
  ...
  startQuestion() {
    if (this.gm.state !== GAME_STATES.FINAL_WAGER_STAKE) return;
  ...
  const correct = Number.isInteger(idx) && idx === this.question.correctIndex;
  ```
- **Why it matters:** While `startStake()` awaits live LLM question generation (up to 8s), `gm.state` is already `FINAL_WAGER_STAKE` while `this.question` is `null` and `this.maxWagers` is empty. If the host presses `N` (`HOST_ADVANCE` without `fromState`) or a client emits `PLAYER_WAGER` during that window, `startQuestion()` runs with `this.question === null`, emitting an empty question screen, and `reveal()` throws `TypeError: Cannot read properties of null (reading 'correctIndex')`, permanently wedging the match in `FINAL_WAGER_REVEAL`. Also, `gameManager.startRound()` (`server/gameManager.js:435`) calls `this.finalWager.startStake()` without `.catch()`.
- **Fix plan:**
  - *What changes:* Guard `submitWager()`, `startQuestion()`, `advance()`, and `reveal()` with `if (!this.question) return;`, keep `gm.state` in `GAME_STATES.LOADING` (emitting `GAME_LOADING` / `GAME_WAITING`) until `this.question` is resolved and only then transition to `FINAL_WAGER_STAKE`, and catch unexpected rejections in `startStake()` by falling back to offline bank / `startEndgame()`.
  - *What must not change:* Existing synchronous-microtask transitions in `tests/wedgewars_slice4_final_wager*.test.js` when `testMode` or offline fallback is active.
  - *How it will be checked:* Add a regression test calling `advance()`, `submitWager()`, and `startQuestion()` while `geminiClient.generateQuestions()` is pending, then run `node --test tests/wedgewars_slice4_final_wager*.test.js`.

---

#### C2 — Gemini `callWithRetry()` ignores `AbortSignal` and has no request timeout
- **Evidence:**
  ```js
  // server/geminiClient.js:203-225
  async function callWithRetry(prompt, responseSchema, systemInstruction, difficulty, signal = null) {
    if (getActiveProvider() === 'openai') {
      return callOpenAIWithRetry(prompt, responseSchema, systemInstruction, difficulty, signal);
    }
    const m = getModel();

    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      try {
        ...
        const result = await m.generateContent(request);
  ```
  Verified in `node_modules/@google/generative-ai/dist/index.js:443-453`: `generateContent(request, requestOptions)` only wires a timeout/abort if `requestOptions?.signal` or `requestOptions?.timeout` is passed.
- **Why it matters:** On the Gemini provider, `FinalWagerController.startStake()`'s 8s `AbortController` never aborts a stalled request (hanging the finale), `createRoundStream.cancel()` leaves up to 3 in-flight Gemini requests and retry loops running after `returnToLobby()`, and a hung `judgeAnswer()` call permanently freezes `Promise.all` during Free-Text and Final Wager reveals.
- **Fix plan:**
  - *What changes:* In `callWithRetry()`, check `signal?.aborted` before each attempt and backoff sleep, create a 15s per-attempt `AbortController` linked to external `signal` (mirroring `callOpenAIWithRetry` at `server/geminiClient.js:129-137`), pass `{ signal: controller.signal, timeout: 15000 }` as the second argument to `m.generateContent(request, requestOptions)`, and treat `AbortError` as non-retryable.
  - *What must not change:* Existing OpenAI path, `G12` concurrency batching, `G18` safety settings, and `openai_provider.test.js`.
  - *How it will be checked:* Add a unit test mocking `generateContent` to verify `requestOptions.signal` is passed and `signal.abort()` aborts immediately without retrying, plus `node --test tests/*.test.js`.

---

#### C3 — Imposter Play Again & `IMPOSTER_GUESS` skip leave permanent zombie disconnected players
- **Evidence:**
  ```js
  // server/imposterManager.js:1342-1350
  const epoch = this.sessionEpoch;
  const timer = setTimeout(() => {
    this.disconnectTimers.delete(playerId);
    if (epoch !== this.sessionEpoch || !this.isActive()) return;
    const p = this.players.get(playerId);
    if (!p || !p.disconnected) return;
    this.players.delete(playerId);
    this._finalizePlayerDisconnect(playerId);
  }, graceMs);
  ```
  ```js
  // server/imposterManager.js:218 & 1241-1243 & 487
  const epoch = ++this.sessionEpoch; // startGame (Play Again)
  ...
  case IMPOSTER_STATES.IMPOSTER_GUESS:
    this.sessionEpoch++;             // host skip
  ...
  if (readyIds.length >= this.players.size) { ... }
  ```
- **Why it matters:** Incrementing `this.sessionEpoch` during `IMPOSTER_GUESS` skip or Imposter Play Again (`startGame()` from `GAME_OVER`) causes any pending 45s disconnect grace timer to return early without deleting the `p.disconnected` player. Those zombie players remain in `this.players` permanently, get dealt roles/imposter slots and speaker turns, and permanently block auto-advance on `ROLE_REVEAL` (which has no timer), `INTERMISSION`, and `VOTING`. *(Pass 3 verified that Wedge Wars Play Again is incidentally mitigated by `server/index.js:315` calling `imposterManager.returnToLobby()`, whereas Imposter Play Again at `server/index.js:305-307` is not.)*
- **Fix plan:**
  - *What changes:* Prune `p.disconnected` entries and clear `disconnectTimers` at the top of `ImposterManager.startGame()` (and `GameManager.startGame()` for direct callers); separate `guessEpoch` from `sessionEpoch` in `ImposterManager` so skipping `IMPOSTER_GUESS` does not cancel disconnect grace timers; and exclude `p.disconnected` when counting active players in `startGame`/`startRound`.
  - *What must not change:* 45s mid-round reconnect grace window during active Imposter play (`tests/imposter_g3_disconnects.test.js`, `tests/imposter_player_ux_fixes.test.js`).
  - *How it will be checked:* Add regression tests for (a) disconnecting a player then skipping `IMPOSTER_GUESS` before 45s, and (b) disconnecting a player then clicking Play Again in Imposter; run `node --test tests/imposter_*.test.js`.

---

#### C4 — Mid-reveal player reconnect during `await judgeAnswer()` uses stale `playerId`
- **Evidence:**
  ```js
  // server/finalWager.js:333, 342-417 & 664-666
  const playerEntries = Array.from(this.gm.players.entries());
  const judgedEntries = await Promise.all(playerEntries.map(async ([playerId]) => {
    ...
    const judgment = await geminiClient.judgeAnswer(...);
    return { playerId, correct, ... };
  }));
  for (const entry of judgedEntries) {
    this._applyVerdictToPlayer(entry.playerId, ...); // gm.players.get(oldId) -> undefined!
  }
  ```
  ```js
  // server/gameManager.js:700-799, 916-918
  const entries = Array.from(this.answers.entries());
  ...
  this.roundPointsThisRound.set(playerId, ...); // stale oldId instead of player.id!
  this.lastRevealVerdicts.set(playerId, ...);
  results.push({ playerId, ... });
  ...
  const player = this.players.get(result.playerId); // undefined -> drops GAME_ANSWER_RESULT!
  ```
- **Why it matters:** Because `addPlayer()` rebinds `player.id = socket.id` and moves the map entry from `oldId` to `newId`, any player whose phone reconnects during the 1–3s async `judgeAnswer()` call has a stale `oldId` in the post-await loop. In Final Wager, `_applyVerdictToPlayer(oldId)` returns `null`, **silently losing their wager score delta, Finale Wedge, and reveal screen**. In regular Free-Text rounds, their `GAME_ANSWER_RESULT`, round MVP points, and Host Override buttons break.
- **Fix plan:**
  - *What changes:* Capture the `player` object reference in `playerEntries`/`entries` before `await`, and post-await read `const currentId = player.id` (checking `this.gm.players.get(currentId) === player` / `this.players.get(currentId) === player`) when writing verdicts, `roundPointsThisRound`, `lastRevealVerdicts`, and `results`.
  - *What must not change:* Concurrent `Promise.all` judging (`tests/g13_concurrent_judging.test.js`) and epoch-cancellation checks (`tests/g3_timer_race_and_steal_leak.test.js`).
  - *How it will be checked:* Add regression tests simulating a mid-`judgeAnswer()` reconnect in both `FinalWagerController.reveal()` and `GameManager.revealAnswer()`, verifying the reconnected socket receives results and Host Override succeeds on `newId`.

---

#### C6 — Missing round-type and sub-phase guards in `handleCategoryPick()` and `submitAnswer()`
- **Evidence:**
  ```js
  // server/gameManager.js:1455-1473
  handleCategoryPick(playerId, categoryId) {
    if (this.state !== GAME_STATES.QUESTION_ACTIVE) return;
    if (!this.players.has(playerId)) return;
    const normalizedId = this._normalizeCategoryId(categoryId);
    if (!normalizedId) return;
    this.playerCategoryPicks.set(playerId, normalizedId);
    if (this._allConnectedPlayersPickedCategory()) {
      this._clearTimer();
      ...
      this._deliverSwitchagoriesQuestion(questionData);
    }
  }
  ```
  ```js
  // server/gameManager.js:604-614 (no check that Switchagories categoryPick phase has finished)
  async submitAnswer(playerId, answer, timestamp) {
    if (this.state !== GAME_STATES.QUESTION_ACTIVE) return;
  ```
- **Why it matters:** `handleCategoryPick()` does not verify `roundData.roundType === 'switchagories'` or that Switchagories is still in the `categoryPick` sub-phase. A player re-sending `PLAYER_CATEGORY_PICK` after the Switchagories question appears overwrites their category pick to the revealed category (cheating 2× points) and resets the 20s timer indefinitely; sending it in any other round calls `_deliverSwitchagoriesQuestion()` on non-Switchagories data. Conversely, `submitAnswer()` accepts answers during Switchagories' `categoryPick` sub-phase, prematurely triggering `revealAnswer()` before the question is shown.
- **Fix plan:**
  - *What changes:* Track an explicit `this.switchagoriesSubPhase` (`'categoryPick' | 'question' | null`) reset in `startQuestion()`/`returnToLobby()`. In `handleCategoryPick()`, require `roundData.roundType === 'switchagories' && this.switchagoriesSubPhase === 'categoryPick'` and ignore duplicate picks (`this.playerCategoryPicks.has(playerId)`). In `submitAnswer()`, reject when `roundData.roundType === 'switchagories' && this.switchagoriesSubPhase === 'categoryPick'`.
  - *What must not change:* Existing Switchagories flow and reconnect sync (`tests/g5_switchagories.test.js`, `tests/wedgewars_player_ux_fixes.test.js`).
  - *How it will be checked:* Add tests covering duplicate/late `handleCategoryPick`, non-Switchagories `handleCategoryPick`, and early `submitAnswer` during `categoryPick`; run `node --test tests/g5_switchagories.test.js tests/*.test.js`.

---

#### X1 — Public `socket.id` accepted as `reconnectId` enables active/disconnected player takeover and Imposter secret exfiltration
- **Evidence:**
  ```js
  // server/gameManager.js:1667-1676 (broadcast to all sockets on LAN)
  playerList.push({ id: player.id, name: player.name, ... });
  this.io.emit(EVENTS.LOBBY_UPDATE, { players: playerList });
  ```
  ```js
  // server/gameManager.js:99-105 & server/imposterManager.js:1458-1461
  if (reconnectId && this.players.has(reconnectId)) {
    const candidate = this.players.get(reconnectId);
    if (candidate) existingEntry = [reconnectId, candidate];
  }
  ```
- **Why it matters:** Every player's `socket.id` is broadcast to all sockets in `LOBBY_UPDATE`, `CLUE_TURN`, `DISCUSSION`, `VOTING_START`, and reveal payloads. Because both `GameManager.addPlayer()` and `ImposterManager.reconnectPlayer()` accept a public `socket.id` as `reconnectId` without checking `candidate.disconnected` or a private credential, any client on the LAN can hijack an **active** player mid-game, evict their socket, and—in Imposter—immediately receive their secret `word`, `isImposter` role, `hint`, `coImposters`, and private `whispers` via `syncPlayerState()`.
- **Fix plan:**
  - *What changes:* Generate an opaque per-player `reconnectToken = crypto.randomBytes(16).toString('hex')` in `addPlayer()`, return it privately ONLY in `JOIN_SUCCESS` (never broadcast it), persist it in `player.js` (`state.reconnectToken`), and require `reconnectToken` (constant-time match) — or `candidate.disconnected` + `reconnectToken` — to rebind a player in both `GameManager.addPlayer()` and `ImposterManager.reconnectPlayer()`. Optionally retain a name-only fallback *only* when `candidate.disconnected === true` and never allow hijacking a currently connected socket.
  - *What must not change:* Seamless iPhone Safari wake-from-sleep reconnection (`tests/g7_contracts_and_reconnection.test.js`, `tests/imposter_player_ux_fixes.test.js`, `scripts/smoke_playtest.js`).
  - *How it will be checked:* Add security tests verifying a third socket supplying a victim's public `socket.id` cannot hijack an active player or read Imposter secrets, while a reconnecting socket with the private `reconnectToken` succeeds.

---

#### X9 — Known production dependency CVEs & deprecated `@google/generative-ai` SDK *(Known — `backlog.md:11`)*
- **Evidence (`npm audit --omit=dev` verbatim summary):**
  ```text
  body-parser  <=1.20.8           (high: GHSA-v422-hmwv-36x6, GHSA-27r3-jxmh-p828)
  engine.io    6.6.0 - 6.6.9      (high: GHSA-2gc4-cqfq-p2gv)
  proxy-addr   1.1.0 - 2.0.7      (critical: GHSA-jqcg-44mw-7w3h)
  qs           2.2.5 - 6.16.0     (moderate: GHSA-x5fp-wj9c-mxmx, GHSA-4mjr-xmp4-gh2g, GHSA-6pq8-jhm2-2vcw)
  socket.io-parser 4.0.0 - 4.2.6  (high: GHSA-2m8v-j782-fhvr)
  5 vulnerabilities (1 moderate, 3 high, 1 critical) — fix available via `npm audit fix`
  ```
- **Why it matters:** Transitive HTTP/Socket.IO dependencies carry known DoS and IP-spoofing CVEs (relevant because `server/index.js` relies on loopback IP checks for host auth), and `@google/generative-ai` is deprecated upstream.
- **Fix plan:**
  - *What changes:* Run `npm audit fix` (non-breaking lockfile updates) and schedule `@google/generative-ai` → `@google/genai` migration as tracked in `backlog.md:11`.
  - *What must not change:* Express 4 / Socket.IO 4 API compatibility and zero-regression test contracts.
  - *How it will be checked:* Re-run `npm audit --omit=dev` (0 high/critical) and `node --test tests/*.test.js && node scripts/smoke_playtest.js`.
