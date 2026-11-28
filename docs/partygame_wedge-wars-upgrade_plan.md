---
project: partygame
topic:   wedge-wars-upgrade
type:    plan
status:  active
version: "01"
created: 2026-11-27
updated: 2026-11-27
tool:    antigravity
r_id:    R13
---

# Wedge Wars Upgrade — Engineering Review & Architecture Plan

## Pass 0 — Intake & Locked Constraints

- **Outcome:** Upgrade Wedge Wars inside the existing TV + Phone `party_game` app into a zero-dead-air, Jackbox-caliber living-room game show: ~3s starts with automatic offline resilience, themed lobbies, a playable Final Wager finale, a single-source rule/config contract, and a one-command smoke verifier.
- **Approved Scope (shipped one slice at a time):**
  1. Single-Source Config (`public/shared/socket-helpers.js`) + Reusable 2-Player Smoke Script (`scripts/smoke_playtest.js`)
  2. Fast Start (Round-1-first streaming) + Expanded Multi-Difficulty Offline Trivia Bank (`data/triviaBank.json`) + Cross-Game Question Deduplication
  3. Lobby Customizer (Optional Custom Theme/Topic + 7-Round-Type Mixer + Final Wager Toggle)
  4. Playable Final Wager Finale (Free Text with AI judge + Host Override, MC fallback offline, 200-pt comeback floor)
- **Hard Constraints & Locked Decisions (`docs/partygame_handoff.md`):**
  - Never commit `.env` or `node_modules/`.
  - Keep **Imposter** mode completely untouched and working.
  - Keep all **96 existing `node --test tests/*.test.js` contracts** passing with zero regressions.
  - Zero new `npm` dependencies (stdlib + existing `express`, `socket.io`, `qrcode`, `dotenv`, `@google/generative-ai` only).
  - Full Mac Safari AirPlay TV (`1280×800`+) and iPhone Safari compatibility.
- **Target Scale:** 2–8 players on a home LAN (1–10 games/evening). *(Assumed: single active living-room match at a time.)*

---

## Pass 1 — Challenge

- **Does something already exist?** Partial pieces already live in the repo: `ImposterManager` already proves the 500-item `usedWords` cap, offline pack fallback, `<topic>` prompt delimiter, and fuzzy Levenshtein matcher; `public/shared/socket-helpers.js` already serves as a zero-build UMD shared contract for Node and browsers. We will reuse those exact patterns instead of inventing parallel abstractions.
- **Conflicts with `Locked Decisions` or `backlog.md`?** None — `backlog.md` tracks `@google/generative-ai` SDK migration and `npm audit` separately (left out of scope per `N8`).
- **Simpler approach checked?** Keeping `startGame()` synchronous-upfront with a progress bar would be simpler, but cannot eliminate the 15–25s room-killing wait before Round 1; keeping `startEndgame()` passive cannot deliver comeback tension. Streaming Round 1 first + extracting `server/finalWager.js` is the minimum design that hits the outcome without bloating `server/gameManager.js`.
- **Weakest original assumptions (caught & fixed in Pass 5):**
  - Letting Final Wager award interactive phone-picked wedges during a 10s timer before `classicTP` breaks winner determination and Host Override math.
  - Defaulting `allowOfflineFallback: true` in `GameManager.startGame()` directly breaks existing test UX #1 (`tests/wedgewars_player_ux_fixes.test.js:30`).
  - Assuming `socket.io-client` is declared in `package.json` or that `server/index.js` supports `PORT=0` out of the box fails on inspection.

---

## Pass 2 — Design (Revised After Pass 5 Stress Test)

### Components

1. **Single Source of Truth — `public/shared/socket-helpers.js`**
   - **Responsibility:** Export canonical `WEDGE_WARS_POINTS`, `DIFFICULTY_LEVELS` (5 levels: `kids`, `family`, `standard`, `hard`, `expert` with label, emoji, hint, prompt guidance, and safety tier), `ROUND_CONFIGS` (timers, question counts, `inputType`), and additive Final Wager states/events (`GAME_STATES.FINAL_WAGER_STAKE`, `FINAL_WAGER_QUESTION`, `FINAL_WAGER_REVEAL`; `EVENTS.GAME_FINAL_WAGER_*`, `PLAYER_WAGER`, `PLAYER_FINAL_ANSWER`).
   - **Consumers:** `server/scoring.js`, `server/roundTypes/*.js` (re-exporting from `ROUND_CONFIGS` so `questionGenerator.js` continues importing `./roundTypes/` for `G19`), `server/geminiClient.js`, `public/host/host.js`, and `public/player/player.js`.
   - **Rejected alternative:** Reading a standalone JSON file via `fs` (breaks browser `<script>` loading without adding a bundler).

2. **Expanded Offline Trivia Bank — `data/triviaBank.json`**
   - **Responsibility:** Curated, schema-validated static JSON bank sized by actual round-type consumption (**220+ questions** split across `kids/family` and `standard+`: 30+ Blitz, 40+ shared Standard/Steal MC, 18+ Switchagories across all 6 categories, 18+ Free Text with generous `acceptableAnswers`, 12+ Close Call, 9+ Grab Bag using deterministic `correctOptions`/`decoyOptions`, and 12+ Final Wager questions carrying both Free-Text canonical answers AND 4 MC options for offline play).
   - **Validation:** Unit test runs `questionGenerator.validateQuestions()` over every bank entry so bad indices or malformed fields cannot ship.
   - **Rejected alternative:** SQLite database (violates zero-new-packages constraint) or a 150-question bank (too small for 35-question 7-round games without immediate repeats).

3. **Streaming & Resilient Question Pipeline — `server/questionGenerator.js` + `server/geminiClient.js`**
   - **Responsibility:**
     - Keep `generateAllQuestions()` intact with its exact `BATCH_SIZE = 3` signature (`G12`).
     - Add `generateSingleRound(roundDef, difficulty, options)` and `createRoundStream(roundDefs, difficulty, options)` that resolves **Round 1 immediately** (~2–3s) while queueing Rounds `2..N` in the background (concurrency cap `≤ 3`, cancellation via `sessionEpoch` + `AbortController` 15s timeout on `fetch()`).
     - Maintain a capped session-wide `usedQuestions` set (max 500 normalized prompts/answer keys); pass only compact recent answer/topic hints (last 30 items, ~150 tokens) to the LLM prompt plus local post-generation dedup filtering.
     - When `options.allowOfflineFallback` is `true`, catch per-round LLM errors and draw fresh unused questions from `data/triviaBank.json` tagged `{ fallbackUsed: true, fallbackReason }`.
     - Wrap `customTopic` in `<topic>${JSON.stringify(safeTopic)}</topic>` (max 80 chars, strict `kids/family` safety guard); for `switchagories`, theme the 6 standard categories around `<topic>` without breaking the 6-category picker.
   - **Rejected alternative:** Generating all rounds upfront behind a spinner (15–25s dead air) or passing 500 full question sentences in every prompt (10k+ token bloat).

4. **Dedicated Final Wager Module — `server/finalWager.js`**
   - **Responsibility:** Encapsulate Final Wager state, validation, scoring, idempotent Host Override, disconnect completion, and TV/phone sync payloads — keeping `server/gameManager.js` clean and under 2,300 lines.
   - **Rules (Resolving `classicTP` & Override Deal-Breaker):**
     - Runs **after** the last regular round's Round Results (so all regular `pendingWedges` are finalized first) and **before** `startEndgame()` (preserving `G17` untouched).
     - `FINAL_WAGER_STAKE` (20s): Reveals the active `endgameType` (`Classic Trivial Pursuit` vs `Highest Score Wins`) AND the final category up front so players wager with full context! Each player's max wager is `Math.max(player.score, 200)` (200-pt comeback floor for 0-pt players); unsubmitted players default to `0`.
     - `FINAL_WAGER_QUESTION` (30s): Snapshots `preWagerScores` (`Map<playerId, number>`) and `preWagerWedges` before delivery. Uses Free Text when live LLM judging is active (`!fallbackUsed && hasApiKey()`), or automatically uses Multiple Choice when offline / Test Mode.
     - `FINAL_WAGER_REVEAL` (10s, +6s on Host Override): Computes final score idempotently from `preWagerScores`: `correct ? preWagerScore + wager : Math.max(0, preWagerScore - wager)`. In `classicTP`, answering correctly with `wager >= Math.ceil(maxWager * 0.5)` awards **+1 automatic bonus Finale Wedge** (no phone picker deadlock, and cleanly reversible from `preWagerWedges` on Host Override!). Transitions into `startEndgame()` → `endGame()`.
   - **Rejected alternative:** Grafting Final Wager directly onto `startEndgame()` (breaks `G17`) or into `gameManager.js` inline (bloats monolith and risks reconnect/pause bugs).

5. **Game State Integration — `server/gameManager.js` + `server/index.js`**
   - **Responsibility:**
     - `startGame()` accepts `{ customTopic, enabledRoundTypes, finalWager, allowOfflineFallback }`. `allowOfflineFallback` defaults to `false` on the raw server API (keeping UX #1 test green untouched), while `public/host/host.js` explicitly passes `allowOfflineFallback: true` in Live Mode!
     - `startRound()` stays **100% synchronous** whenever `this.questions.rounds[this.currentRound]` is already populated (preserving synchronous `g3`, `g8`, and `characterization` tests!), and enters a guarded async wait (emitting `GAME_LOADING` to TV + `GAME_WAITING` `{ message: 'Preparing next round…' }` to phones) only when a background stream promise is still pending.
     - Offline `freeText` rounds (`roundData.fallbackUsed || !geminiClient.hasApiKey()`) use deterministic fuzzy matching (`fuzzyMatchWord` + `acceptableAnswers`) instead of retrying a broken LLM API 3 times.
     - Delegate Final Wager lifecycle, `_rebindPlayerId`, `removePlayer`, `handlePause`/`handleResume`, `syncHostState`, and `_syncReconnectedPlayer` cleanly to `server/finalWager.js`.
     - Update `server/index.js` to compute `actualPort = server.address().port` after `server.listen(PORT)` (supporting `PORT=0`), update `allowedOrigins`/QR URL dynamically, and handle `SIGTERM`/`SIGINT` cleanly.

6. **TV & Phone UI — `public/host/*` & `public/player/*`**
   - **Lobby Customizer:** Collapsible `"⚙️ Customize"` modal/drawer on the Wedge Wars lobby (matching Imposter's modal pattern so the lobby never clips at `1280×800`): optional Custom Theme input (max 80 chars), 7 round-type toggle pills (enforcing ≥1 enabled), and Final Wager ON/OFF switch.
   - **Offline Fallback Notice:** Subtle non-blocking top pill on TV (`"📚 Offline Trivia Bank Active"` — plus `"custom theme unavailable offline"` when a custom topic was entered).
   - **Final Wager UI:** Phone wager screen with quick-bet buttons (`0`, `25%`, `50%`, `ALL IN`) + numeric slider capped at `maxWager`, Free-Text or MC answer screen, and wager result card; TV dramatic stake status grid, question screen, and wager reveal with Host Override buttons (when Free Text).
   - **Rejected alternative:** Adding 7 round toggles directly onto the right lobby sidebar (overflows `1280×800`).

7. **Reusable Headless Smoke Verifier — `scripts/smoke_playtest.js`**
   - **Responsibility:** Zero-dependency Node script (registered in `scripts/partygame_scripts_index.md`) that: (a) boots the real HTTP server on `PORT=0` and verifies `200 OK` on `/wedge-wars/tv`, `/wedge-wars/play/`, `/api/info`, and `/shared/socket-helpers.js` using Node built-in `fetch`, and (b) runs an in-process 2-player Socket.IO harness through all 7 round types + Final Wager + mid-game reconnect + Game Over in under 3 seconds, exiting `0` with clean shutdown.
   - **Rejected alternative:** Relying on undeclared `socket.io-client` or adding Playwright (violates zero-new-packages constraint).

### Data Flow
- `Host Lobby (settings: rounds, difficulty, customTopic, enabledRoundTypes, finalWager, allowOfflineFallback: true)` → `GameManager.startGame()` → `questionGenerator.createRoundStream()` → **Round 1 ready (~2–3s)** → `startRound()` begins immediately while Rounds `2..N` resolve into `this.questions.rounds[i]` (falling back per-round to `data/triviaBank.json` if LLM fails) → Rounds `1..N` complete → `FinalWager` (`STAKE` → `QUESTION` → `REVEAL`) → `startEndgame()` → `endGame()`.

### What Will Not Change & Backwards Compatibility
- **Held constant:** All Imposter files and flows, `.env`/`.gitignore` exclusions, `generateAllQuestions()` signature (`G12`), `startEndgame()` direct 5s timer contract (`G17`), synchronous `startRound()` for pre-populated `gm.questions` (`g3`/`g8`/`characterization`), `GameManager.startGame()` default `allowOfflineFallback = false` (UX #1 test), and existing Socket.IO event names.
- **Rollback:** Each of the 4 slices lands as an atomic commit on `feature/imposter`; `git revert` on any slice cleanly restores prior behavior with zero data migration.

### Scale Notes
- **Target scale (2–8 players, 1 living room):** In-memory single-room `GameManager`, static `data/triviaBank.json`, and 500-entry `usedQuestions` Set use <5 MB RAM.
- **At 10× scale (~80 players / multiple rooms):** Replace global `gameManager` singleton with room-keyed `Map<roomCode, GameManager>`, add per-room LLM rate limiting, and move `usedQuestions` + trivia cache to shared storage.

---

## Pass 3 — Not Building Now

- Voice / TTS host narration over AirPlay and live phone reaction emotes (parked from `Range`).
- Persistent player accounts, multi-night leaderboards, or saved household trivia deck editor.
- Multi-room concurrent lobbies.
- `@google/generative-ai` → `@google/genai` SDK migration and `npm audit` package updates (tracked in `backlog.md`).

---

## Pass 4 — Delivery Slices (First Slice & Sequence)

### Slice 1 (First Slice — Safety Net & Single Source of Truth)
- **Touches:** `public/shared/socket-helpers.js`, `server/scoring.js`, `server/roundTypes/*.js`, `server/geminiClient.js`, `server/index.js` (`PORT=0` + graceful shutdown), `public/host/host.js`, `public/player/player.js`.
- **Creates:** `scripts/smoke_playtest.js`, updates `scripts/partygame_scripts_index.md`, adds `tests/wedgewars_slice1_single_source.test.js`.
- **Verification:** `node --test tests/*.test.js` (all 96 existing + new parity tests green) AND `node scripts/smoke_playtest.js` exits `0` in <5s with zero leaked processes.

### Slice 2 (Fast Start Streaming + Offline Bank + Deduplication)
- **Creates:** `data/triviaBank.json` (220+ validated questions), `tests/wedgewars_slice2_streaming_and_bank.test.js`.
- **Touches:** `server/questionGenerator.js`, `server/geminiClient.js` (`AbortController` 15s timeout), `server/gameManager.js` (Round-1-first start, mid-game `GAME_WAITING` phone sync, offline fuzzy `freeText` judging, `usedQuestions`), `public/host/*` (`allowOfflineFallback: true` + subtle offline bank pill).

### Slice 3 (Lobby Customizer: Custom Topic + Round Mixer)
- **Touches:** `public/host/index.html`, `public/host/host.css`, `public/host/host.js` (collapsible Customize modal), `server/gameManager.js`, `server/geminiClient.js` (`<topic>` prompt-injection delimiter + strict `kids/family` safety).
- **Creates:** `tests/wedgewars_slice3_lobby_customizer.test.js` + `1280×800` browser layout verification.

### Slice 4 (Playable Final Wager Finale)
- **Creates:** `server/finalWager.js`, `tests/wedgewars_slice4_final_wager.test.js`.
- **Touches:** `server/gameManager.js`, `server/index.js`, `public/host/*`, `public/player/*`, `scripts/smoke_playtest.js` (extended to cover Final Wager + reconnect).
- **Verification:** Full unit suite (`preWagerScore` idempotent override across 0-pt floor, `classicTP` bonus Finale Wedge, pause/resume, TV refresh, phone reconnect), `node scripts/smoke_playtest.js`, and live 2-player browser playtest at `1280×800`.

---

## Pass 5 — Independent Stress Test Summary (Steel & Straw Men)

Reviewed independently by a fresh subagent (`research`) against the actual repository and test suite. **Verdict: Conditionally viable** (1 deal-breaker + 2 high-severity structural gaps found; all 3 resolved in Pass 2 above):

| Weakest Link | Severity | Design Changed? | Resolution Folded Into Plan |
|---|---|---|---|
| **1. Final Wager vs. `classicTP` wedge-pick deadlock & non-idempotent 0-pt override math** | **Deal-breaker** | **Yes** | Snapshot `preWagerScores`/`preWagerWedges`, reveal `endgameType` at `FINAL_WAGER_STAKE`, award automatic reversible Finale Wedge in `classicTP` (no phone picker deadlock), and extract `server/finalWager.js`. |
| **2. Locked test-contract collisions (UX #1 fallback, Close Call literal, G19, sync `startRound`) & `server/index.js` `PORT=0`** | High (Fixable) | **Yes** | Keep `allowOfflineFallback = false` server default (`host.js` opts in), re-export `ROUND_CONFIGS` via `roundTypes/*.js`, keep `startRound()` synchronous when rounds exist, add `PORT=0` + `SIGTERM` to `server/index.js`, and use zero-dependency in-process harness + `fetch` in `scripts/smoke_playtest.js`. |
| **3. Undersized offline bank, mid-game `LOADING` phone desync, offline `freeText` retries, & unabortable LLM calls** | Medium-High (Mitigable) | **Yes** | Sized `data/triviaBank.json` to 220+ validated questions, emit `GAME_WAITING` to phones during mid-game `LOADING`, use local fuzzy matching for offline `freeText`, add 15s `AbortController` to `fetch()`, and cap prompt dedup hints to last 30 keywords. |

### Kill Criteria (Per Slice)
- **Slice 1:** Any regression in the 96 existing tests, or `scripts/smoke_playtest.js` takes >10s / flakes / leaks processes.
- **Slice 2:** Live LLM Round-1 start exceeds 6s average, triggers repeated HTTP 429s, or leaks stale rounds after `returnToLobby()`.
- **Slice 3:** Lobby clips `#startGameBtn` at `1280×800`, or `customTopic` fails prompt-injection / `kids`-safety tests.
- **Slice 4:** Any Final Wager state fails pause/resume, TV refresh, phone reconnect, or idempotent 0-pt override, or `server/gameManager.js` exceeds 2,400 lines.

---

## Revision history

| Version | Date | Tool | R## | Change |
|---|---|---|---|---|
| 01 | 2026-11-27 | antigravity | R13 | Created Mid-Project `/eng_review` plan for Wedge Wars 4-pillar upgrade after Pass 5 independent Steel & Straw Men revision |
