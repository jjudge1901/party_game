---
project: partygame
topic:   game-arcade
type:    plan
status:  active
version: "01"
created: 2026-11-29
updated: 2026-11-29
tool:    antigravity
r_id:    R24
---

# GameArcade Platform & Three-Wave Rollout — Engineering Review & Implementation Plan

## Goal Description

Transform `party_game` from a single-room LAN prototype into a web-hosted, login-enabled, eyes-up **`GameArcade`** for mixed-age families (`Grades K–5`, `Grades 5–12`, `Adults`) and adult game nights across four play environments (`Living Room TV + Phones`, `Airport Phones-Only`, `Car Road-Trip Audio + Offline PWA`, and `Single-Phone Pass-Around`) and seven games across three waves — while keeping existing `Imposter` untouched and all `144` existing tests green.

> [!IMPORTANT]
> **Three Architectural Revisions Applied After Independent `Steel & Straw Men` Stress Test (Pass 5):**
> 1. **Zero 6,100-Line UI Rewrite & Zero Dual-Engine Drift:** Existing Wedge Wars (`public/host/host.js` + `public/player/player.js`, 6,107 lines) stays on its battle-tested UI upgraded via room-scoped Socket.IO adapters, Pod/Team seats, Lifelines, and a compact Airport header module, while all new Arcade games (`Would You Rather`, `Jeopardy`, `221B Baker Street`, `Fill-in-the-Blank`, `Team Taboo`, `One-Night Werewolf`) are built as **shared isomorphic state reducers** (`public/shared/games/*.js`) executed identically by the Node server and the offline Car Mode browser runner.
> 2. **Cloud Namespace & Reverse-Proxy Hardening:** Arcade traffic runs on an isolated `io.of('/arcade')` Socket.IO namespace; loopback auto-host elevation in `server/index.js` is disabled whenever `PUBLIC_ORIGIN` or `TRUST_PROXY=1` is set; Guest joins to `spicy_18` rooms require an explicit join-time `18+` gate modal and reject Youth profiles.
> 3. **Pull-Forward Pack Seeding & Low-Latency Judging:** `scripts/generate_packs.js` moves into Wave 1 (Slice 2) so all Tier × Modifier cells ship pre-populated (`>= 100` vetted prompts per game pack), `package.json` pins `"engines": { "node": ">=24.0.0" }`, and Stage-3 `gemini-2.5-flash` judging sets `thinkingBudget: 0` to keep reveal latency under `1.5s`.

---

## Pass 0 — Intake & Locked Constraints

- **Audience & Problem:** Mixed-age families (`K–5`, `5–12`, `Adults`) and adult party groups disengage when everyone stares at individual phones, younger kids face adult trivia with no lifelines, kid misspellings are marked wrong, LLM calls lag or burn quota, or travel settings lack a TV.
- **Approved Three-Wave Game Roster (`Range` Built In):**
  - **Wave 1 (Active Scope — Slices 1–4):** Shared `GameArcade` Core + **Wedge Wars** (Group/Pod mode + Lifelines + 2-Axis Tiers/Modifiers) + **Jeopardy Buzz-In Board** (grid, Daily Doubles, Hints, Co-op Phone-a-Friend) + **Would You Rather** (`weird_wild` ↔ `spicy_18`).
  - **Wave 2:** **221B Baker Street Detective Race** (code-proven Suspect × Location × Motive logic graphs, SVG London map, location blocking, and `Range #3` classroom "jigsaw" split clues) + **Fill-in-the-Blank** (*Apples-to-Apples* in Family ↔ *Cards Against Humanity* in `spicy_18`).
  - **Wave 3:** **Team Taboo / Forbidden Words** + **One-Night Werewolf** (5-minute audio-narrated bluffing).
- **Scale & Hosting Target (Locked in `R24`):** Family & Friends Cloud on a single Node `>=24` host (Render / Railway / Fly.io with a persistent volume, plus local LAN mode): **~1–15 concurrent rooms, ~10–200 users/yr**, zero new `npm` packages (`node:sqlite`, `node:crypto`, native `fetch`).
- **Hard Guardrails:** Never commit `.env` or `*.sqlite*`; never modify or recreate `server/imposterManager.js`; preserve all `144` existing tests (fixing 2 Windows CRLF test regexes first in Slice 1).

---

## Pass 1 — Challenge

- **What already exists in this repo?** [socket-helpers.js](public/shared/socket-helpers.js) already provides a zero-build UMD contract shared by Node and browsers; [geminiClient.js](server/geminiClient.js) already supports Gemini + OpenAI Structured Outputs and basic Levenshtein matching; [questionGenerator.js](server/questionGenerator.js) already implements Round-1 streaming and `data/triviaBank.json` fallback. Reusing these avoids parallel plumbing.
- **Simpler alternatives checked:**
  - *Rewriting Wedge Wars into a brand-new SPA:* Rejected — wastes 6,107 lines of working round UIs and Final Wager logic.
  - *External Postgres + Auth0/Supabase:* Rejected — adds external accounts, SDK dependencies, and recurring cost unnecessary for 1–15 rooms when Node `v24.16.0` includes native `node:sqlite`.
- **Weakest assumptions challenged:** (1) Assuming `spicy_18` only needs a Host-lobby lock fails if a kid joins an adult room later via `ABCD` code; (2) assuming Jeopardy buzzing can open immediately on clue render rewards staring at the phone instead of looking up; (3) assuming live LLMs will generate `spicy_18` prompts reliably fails against provider safety filters — curated local `data/` packs are required.

---

## Pass 2 — System Architecture & Design

```mermaid
flowchart TB
  subgraph Clients["Client Topologies (Zero Build Step)"]
    TV["Living Room TV (/arcade or /wedge-wars/tv)"]
    Phone["Player / Pod Phone (/join/ABCD — 'LOOK UP!' Idle Lock)"]
    Airport["Airport Phone (Compact Top Board + Host Slide-Out Bar)"]
    CarPWA["Car Mode PWA (Single Phone + speechSynthesis + WakeLock)"]
  end

  subgraph Shared["Isomorphic Shared Layer (public/shared/)"]
    Cfg["arcade-config.js (4 Tiers x 4 Modifiers + Lifeline Math)"]
    Reducers["games/*.js (Pure Reducers: wouldYouRather, jeopardy, triviaCar)"]
    Packs["Cached Content Packs (data/*Pack.json via Service Worker)"]
  end

  subgraph Server["Node 24 Server (Express + Socket.IO /arcade Namespace)"]
    Auth["server/auth.js (HMAC Cookie + Invite Gate + Rate Limits)"]
    DB["server/db.js (node:sqlite WAL: Hosts, Family Profiles, History)"]
    RM["server/engine/roomManager.js (Map<roomCode, RoomSession>)"]
    Judge["server/engine/hybridJudge.js (Norm -> Phonetic/Lev -> 1-Call Batch LLM)"]
    WW["server/gameManager.js (Room-Scoped Adapter + Pods + Lifelines)"]
  end

  TV <-->|"publicBoardState + mcControlState"| RM
  Phone <-->|"privatePlayerState + Buzz/Action"| RM
  Airport <-->|"publicBoardState + privatePlayerState + mcControlState"| RM
  RM --> Reducers
  RM --> WW
  RM --> Judge
  RM --> Auth
  Auth --> DB
  WW --> Judge
  WW --> DB
  CarPWA --> Reducers
  CarPWA --> Packs
  CarPWA -.->|"POST /api/arcade/sync-stats (when online)"| Auth
```

### Component Responsibilities & Rejected Alternatives

1. **SQLite Store — `server/db.js` (`node:sqlite` WAL)**
   - **Responsibility:** Manage `hosts` (`scrypt` hash, daily LLM token counter), `profiles` (family member name, avatar, default tier `family_k5` | `family_5_12` | `adult_standard` | `adult_hard`, lifetime wins/points/clues), `synced_games` (`clientGameUuid UNIQUE` idempotency key for offline Car Mode uploads), and `used_prompts` (per-host question/prompt dedup replacing global `data/.recent-questions.json` races). Reads `process.env.DATA_DIR || data/`.
   - *Rejected alternative:* File-based JSON persistence (corrupts under concurrent multi-room writes) or external Postgres (unnecessary ops overhead at 1–15 rooms).

2. **Auth, Cloud Hardening & Age Gate — `server/auth.js` + `server/index.js`**
   - **Responsibility:** Host registration gated by `HOST_INVITE_CODE` env var; Host login via `Username + Password/PIN` issuing signed `HttpOnly; SameSite=Lax` (`Secure` on HTTPS) session cookies; per-IP rate limiting on `/api/auth/*` and per-socket throttling on `arcade:joinRoom` (`<= 8` invalid codes/min). Disables `isLoopbackAddress()` auto-host bypass whenever `PUBLIC_ORIGIN` or `TRUST_PROXY=1` is set. Enforces **two-way `spicy_18` age gating**: (a) blocked whenever room tier is `family_k5`/`family_5_12` or any seat holds a Youth profile, and (b) joining an active `spicy_18` room via `/join/ABCD` requires explicit `18+` confirmation and disables Youth profile selection.
   - *Rejected alternative:* Mandatory player accounts (destroys 15-second party join friction).

3. **Multi-Room Engine & Three State Channels — `server/engine/roomManager.js`**
   - **Responsibility:** Host up to `25` concurrent `RoomSession` instances on `io.of('/arcade')` (`2h` idle TTL) emitting strictly separated channels:
     - `publicBoardState`: Shared board/grid/scores — verified free of unrevealed answers.
     - `privatePlayerState(seatId)`: Active input controls, pod teammate turn prompt (`"Pass to Maya!"`), or automatic `"LOOK UP!"` black screen when idle.
     - `mcControlState`: Sent only to authenticated Host TV or Airport/Pass-Around Host drawer.
   - Preserves default local LAN mode on root `/` namespace when `PUBLIC_ORIGIN` is unset so all `144` existing Wedge Wars & Imposter tests pass unchanged.
   - *Rejected alternative:* Global `io.emit` multiplexing on root `/` (leaks broadcasts across rooms and legacy clients).

4. **Single-Source Tier × Modifier & Rubber-Band Lifelines — `public/shared/arcade-config.js`**
   - **Responsibility:** Define the 4 Knowledge Tiers (`family_k5`, `family_5_12`, `adult_standard`, `adult_hard` + legacy `DIFFICULTY_LEVELS` aliases) and 4 Modifiers (`classic`, `weird_wild`, `action_twist`, `spicy_18`), plus **`Range #1` Rubber-Band Lifelines**:
     - `family_k5` / `family_5_12` seats and seats in the bottom 50% of standings start with and replenish **Graduated Hint** tokens and **Co-op Phone-a-Friend** tokens (`20s` live room consult that awards a `+50%` helper bonus to the assisting player/pod rather than deducting points from the caller).
   - *Rejected alternative:* Point-fee hints only (penalizes trailing/younger players twice).

5. **Three-Stage Hybrid Judge — `server/engine/hybridJudge.js`**
   - **Responsibility:** Stage 1 canonical text/number/article normalization (`0` tokens, `< 1 ms`) → Stage 2 Double-Metaphone phonetic + tier-scaled Levenshtein match (`0` tokens, `< 2 ms`, wider tolerance for `family_k5`/`family_5_12`) → Stage 3 single batched structured LLM call per question (`thinkingBudget: 0` on `gemini-2.5-flash` for `< 1.5s` latency) + 1-tap Host/MC Override. Injected into `GameManager.revealAnswer()` and `FinalWagerController` via `judgeBatchFn`.
   - *Rejected alternative:* Per-player LLM calls (8× call count and inconsistent grading).

6. **Isomorphic Game Reducers & Wedge Wars Room Adapter — `public/shared/games/*` & `server/games/*`**
   - **Wedge Wars Upgrade:** Keeps [host.js](public/host/host.js) and [player.js](public/player/player.js), adding room-scoped socket binding, **Pod/Team Mode** (2–4 teammates sharing one controller), Lifeline buttons, 2-Axis Tier/Modifier prompts, and a lightweight Airport top-strip banner (`public/player/airport-strip.js`).
   - **Jeopardy Buzz-In (`public/shared/games/jeopardy.js`):** 5×5 (or quick 4×4) board (`100`–`500`), Daily Doubles, 2-step Hints, Co-op Phone-a-Friend, and **eyes-up buzzer gating** (`buzzOpenAt` unlocks after clue read window + server-nonce RTT compensation + `400 ms` early-tap lockout).
   - **Would You Rather (`public/shared/games/wouldYouRather.js`):** Social dilemma rounds (`weird_wild` family ↔ curated `spicy_18` adult packs) in Room-Split Vote or Predict-the-Spotlight modes with 30s verbal debate timer.
   - *Rejected alternative:* Separate server plugins and browser Car Mode engines (doubles maintenance and guarantees state bugs).

7. **Car Mode PWA & Radio-Show Audio — `public/arcade/*` & `public/sw.js`**
   - **Responsibility:** Service Worker pre-caches `/arcade`, shared reducers, and `data/*Pack.json` for zero-signal highway play (`car_mode` filters to audio-native games/rounds: Would You Rather, audio Jeopardy, and MC/Free-Text/Blitz/Steal Trivia). Requests `navigator.wakeLock`, sequences Web Audio stingers *before* `speechSynthesis` (`Range #2` radio cadence with `150 ms` Bluetooth settle buffer), and always renders giant high-contrast Passenger MC fallback cards.
   - *Rejected alternative:* WebSocket-dependent Car Mode (fails in cellular dead zones) or TTS-only UI with no visual MC fallback (breaks if iOS Bluetooth mutes speech).

### Scale Notes
- **Designed scale (`1–15` concurrent rooms, `10–200` users/yr):** Single Node `>=24` process + `node:sqlite` WAL handles `< 50 MB` RAM and `< 5 ms` synchronous SQLite reads.
- **At 10× scale (`150+` concurrent rooms, `2,000+` users):** Swap `server/db.js` to Postgres, attach `@socket.io/redis-adapter`, and move room state snapshots to Redis.

---

## Pass 3 — Not Building in Wave 1

- **Wave 2 Games:** 221B Baker Street Detective Race (with `Range #3` jigsaw split clues + `scripts/verify_mysteries.js`) and Fill-in-the-Blank (*Apples-to-Apples* / `18+` CAH) — built immediately after Wave 1 ships.
- **Wave 3 Games:** Team Taboo and One-Night Werewolf.
- **Imposter Changes:** `server/imposterManager.js` is untouched per user correction (`R20`).
- **OAuth / Email Password Recovery / External Databases:** Deferred; `HOST_INVITE_CODE` + `Username/PIN` covers family/friends cloud cleanly.
- **`@google/genai` SDK Migration:** Tracked separately in [backlog.md](backlog.md) (`Stage-3` uses native `fetch` with `thinkingBudget: 0` where needed).

---

## Proposed Changes (Wave 1 Delivery Slices)

> [!WARNING]
> **Execution Discipline:** Zero application files are modified until you approve this plan. Upon approval, slices execute **one slice at a time**, each verified by `npm test` and atomic commits before starting the next slice.

### Slice 1 (First Slice) — Multi-Room Core, SQLite Auth, Age Gate & *Would You Rather*
Proves `RoomManager` (`io.of('/arcade')`), Host login + Family Profiles, 1-tap `ABCD` Guest join, `spicy_18` two-way age gate, `"LOOK UP!"` idle screen blackout, and `living_room` + `airport` + `pass_around` topologies end-to-end with **Would You Rather**, while restoring `144/144` green baseline tests.
- #### [MODIFY] [package.json](package.json) & [.gitignore](.gitignore)
  Pin `"engines": { "node": ">=24.0.0" }` and ignore `*.sqlite*`.
- #### [MODIFY] [audit_c5_audio_null_ctx.test.js](tests/audit_c5_audio_null_ctx.test.js) & [playtest_3p_ux_fixes.test.js](tests/playtest_3p_ux_fixes.test.js)
  Normalize `\r?\n` line-ending checks so all `144` existing tests pass on both Windows and macOS.
- #### [NEW] `public/shared/arcade-config.js` & `public/shared/games/wouldYouRather.js`
  Single-source 4-Tier × 4-Modifier matrix, lifeline config, and pure isomorphic Would You Rather reducer.
- #### [NEW] `server/db.js`, `server/auth.js`, `server/engine/roomManager.js`
  `node:sqlite` WAL store, HMAC cookie auth + `HOST_INVITE_CODE` + rate limiters, and 3-channel `/arcade` room router.
- #### [MODIFY] [index.js](server/index.js)
  Mount `/api/auth/*`, `/api/profiles`, `/api/rooms`, `/arcade`, `/join/:code`, `io.of('/arcade')`, and cloud reverse-proxy loopback guards (`PUBLIC_ORIGIN` / `TRUST_PROXY`).
- #### [NEW] `public/arcade/index.html`, `public/arcade/arcade.css`, `public/arcade/arcade.js`, `data/wouldYouRatherPack.json`, `scripts/verify_packs.js`, `tests/arcade_slice1_rooms_auth_agegate.test.js`

---

### Slice 2 — 3-Stage Hybrid Judge, Pack Seeder, Lifelines & Wedge Wars Group/Pod Upgrade
- #### [NEW] `server/engine/hybridJudge.js`, `scripts/judge_benchmark.js`, `scripts/generate_packs.js`
  Normalization + Double-Metaphone/Levenshtein (`0` tokens) + 1-call batched LLM judge (`thinkingBudget: 0`), 100-item kid-spelling benchmark fixture, and offline pack expansion CLI (`family_k5`, `family_5_12`, `adult_standard`, `adult_hard`, `weird_wild`, `spicy_18`).
- #### [MODIFY] [gameManager.js](server/gameManager.js), [finalWager.js](server/finalWager.js), [questionGenerator.js](server/questionGenerator.js), [geminiClient.js](server/geminiClient.js)
  Inject `hybridJudge`, SQLite per-host prompt history, **Group/Pod seats** (2–4 named teammates per controller with rotating turn prompts), `Range #1` Rubber-Band Hints & Co-op Phone-a-Friend, and room-scoped `/arcade` launch support.
- #### [MODIFY] [host.js](public/host/host.js), [player.js](public/player/player.js) & [NEW] `public/player/airport-strip.js`, `tests/arcade_slice2_judge_pods_lifelines.test.js`

---

### Slice 3 — Jeopardy Buzz-In Board (`Living Room`, `Airport`, `Pass-Around`)
- #### [NEW] `public/shared/games/jeopardy.js`, `data/jeopardyPack.json`, `tests/arcade_slice3_jeopardy.test.js`
  Category/point board (`100`–`500`), Daily Doubles, server-gated `buzzOpenAt` reading window + nonce RTT buzzer arbitration + `400 ms` early-buzz lockout, 2-step Hints, Co-op Phone-a-Friend (`+50%` helper bonus), and `hybridJudge` integration rendered in `public/arcade/*`.

---

### Slice 4 — Offline Car Mode PWA, Radio-Show Audio (`Range #2`) & Token Budget Verifier
- #### [NEW] `public/shared/games/triviaCar.js`, `public/arcade/carOfflineRunner.js`, `public/sw.js`, `public/manifest.json`, `scripts/token_budget_sim.js`, `tests/arcade_slice4_car_pwa.test.js`
  Offline Service Worker pack caching, `navigator.wakeLock`, sequential Web Audio stinger → `speechSynthesis` radio-host reader (`150 ms` Bluetooth buffer) + large Passenger MC fallback cards, idempotent `POST /api/arcade/sync-stats` (`clientGameUuid`), and automated token-cap simulation.

---

## Pass 5 — Independent Stress Test Summary (`Steel & Straw Men`)

Reviewed independently by subagent `088be047-d39a-459e-aaa4-f0c2bf77b564`. **Verdict: Conditionally Viable** — all three ranked vulnerabilities resolved in Pass 2 & Slices 1–4 above:

| Rank & Vulnerability | Severity | Design Changed? | Resolution in Plan |
|---|---|---|---|
| **1. Dual-UI (6,107 lines of Wedge Wars DOM) & Dual-Engine (`carOfflineRunner`) multiplication** | Critical (Deal-Breaker if ignored) | **Yes** | Keep Wedge Wars on `/wedge-wars/*` via room-scoped adapter + compact `airport-strip.js`; implement all new games as shared isomorphic reducers (`public/shared/games/*.js`) run by both server and `carOfflineRunner`. |
| **2. Cloud exposure of root `/` Socket.IO namespace, `isLoopbackAddress()` proxy bypass & join-time `spicy_18` gap** | High (Fixable) | **Yes** | Isolate `io.of('/arcade')`, disable loopback auto-host when `PUBLIC_ORIGIN`/`TRUST_PROXY` is set, rate-limit `arcade:joinRoom`, enforce join-time `18+` gate on `spicy_18`, and require `clientGameUuid` idempotency on stat sync. |
| **3. Pack starvation across 14 Tier×Modifier cells, missing Node `>=24` pin, `gemini-2.5-flash` thinking lag & iOS Car TTS clipping** | Medium-High (Mitigable) | **Yes** | Pull `scripts/generate_packs.js` into Slice 2, pin `"engines": { "node": ">=24.0.0" }`, set `thinkingBudget: 0` on Stage-3 judging, gate Jeopardy buzzing with `buzzOpenAt`, and use `wakeLock` + sequential stinger→TTS + giant MC reader cards. |

### Kill Criteria
1. **Wedge Wars UI Duplication Cap:** If Slice 2 requires copying `> 800` lines of `host.js`/`player.js` into `public/arcade/*`, abort embedding full Wedge Wars inside `/arcade` and launch room-scoped `/wedge-wars/*` directly from the Arcade lobby.
2. **Stage-3 Live Judge Latency & Accuracy Floor:** If Stage-3 p95 latency exceeds `1,500 ms` or `judge_benchmark.js` false-rejects `> 8%` of `family_k5` spellings, disable synchronous LLM calls on reveal and rely on Stages 1–2 + 1-tap Host Override.
3. **iOS Bluetooth Speech Reliability Floor:** If real-iPhone car Bluetooth drops or clips `> 1 in 20` utterances during a 15-minute test, default `car_mode` to large Passenger MC reader cards with optional per-card TTS tap.

---

## Verification Plan

### Automated Tests
- `npm test` (`node --test tests/*.test.js`) — all `144` existing tests + new Slice 1–4 suites pass (`0` failures), covering multi-room isolation, `publicBoardState` zero-secret leaks, cloud proxy auth guards, and two-way `spicy_18` age gating.
- `node scripts/verify_packs.js` — validates schema, tier/modifier coverage, and zero duplicate prompts across all `data/*Pack.json` files (and `100%` unique solvability on 221B mysteries in Wave 2).
- `node scripts/judge_benchmark.js` — verifies `>= 98%` recall on 100 kid-spelled/paraphrased valid answers, `>= 95%` precision on wrong answers, and `>= 70%` local `0`-token resolution in `< 2 ms`.
- `node scripts/token_budget_sim.js` — verifies `< 5,000` live LLM tokens per uncached session and `0` network/LLM calls in offline Car Mode simulation.
- `node scripts/smoke_playtest.js` — verifies legacy Wedge Wars + Final Wager HTTP/Socket end-to-end with zero regressions.

### Manual Verification
1. **Multi-Room & Age-Gate Check:** Log in as Host on `/arcade`, spin up Room 1 (`family_k5`) and Room 2 (`adult_standard` + `spicy_18`) in separate windows, confirm `spicy_18` is hard-locked on Room 1 and prompts the `18+` gate on Room 2 Guest join.
2. **Mixed-Age Living Room & Airport Check:** Play 1 round each of Group Wedge Wars, Jeopardy (testing Hints, Co-op Phone-a-Friend, and `buzzOpenAt`), and Would You Rather in both `living_room` (`"LOOK UP!"` blackout active) and `airport` (no TV, Host slide-out bar active).
3. **Airplane-Mode Car Check:** Open `/arcade` on a phone over Bluetooth, toggle Airplane Mode ON, and run a 10-prompt Car Mode session verifying stingers, `speechSynthesis` pacing, and Passenger MC score buttons.

---

## Revision history

| Version | Date | Tool | R## | Change |
|---|---|---|---|---|
| 01 | 2026-11-29 | antigravity | R24 | Created `/kickoff_eng_review` + `/plan` architecture & Wave 1 slice plan after independent `Steel & Straw Men` stress test |
