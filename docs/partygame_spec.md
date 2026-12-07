---
project: partygame
type:    spec
status:  active
version: "01"
created: 2026-12-07
updated: 2026-12-07
tool:    antigravity
r_id:    R36
---

# party_game — Project Specification

## 1. Purpose & Users
- **Mission:** Provide a zero-dead-air, eyes-up multiplayer party game platform for mixed-age family game nights (`Grades K–5`, `Grades 5–12`, `Adults`) and adult gatherings across home Wi-Fi, cloud-hosted browser rooms, airport waiting areas, and offline car road trips.
- **Primary Users:**
  - **Hosts / MCs:** Registered family or friend organizers who launch rooms (`Username + Password/PIN` gated by `HOST_INVITE_CODE` in cloud mode, or loopback/host-token TV on home LAN), pick knowledge tiers and modifiers, manage family profiles, and apply 1-tap answer overrides.
  - **Players & Pods:** 2–12 players joining in 1 tap via QR code or 4-letter `ABCD` room code from mobile browsers (individually or as 2–4 person shared-controller Pods) with zero mandatory guest registration.
- **Game Roster:**
  - **Shipped LAN Baseline:** **Wedge Wars** (6-category Trivial Pursuit-inspired trivia across 7 round types + playable Final Wager finale) and standalone **Imposter** (social word-deduction mode kept permanently untouched per `R20`).
  - **Approved 3-Wave `GameArcade` Expansion (`docs/partygame_game-arcade_plan.md` `v03`):**
    - **Wave 1 (Active Build Queue — Slices 1–4):** Multi-room `GameArcade` Core + Wedge Wars Group/Pod & Lifeline upgrade + **Jeopardy Buzz-In Board** + **Would You Rather**.
    - **Wave 2:** **221B Baker Street** deterministic detective mystery (with `Range #3` classroom jigsaw split clues) + **Fill-in-the-Blank** (*Apples-to-Apples* in Family ↔ *Cards Against Humanity* in `spicy_18`).
    - **Wave 3:** **Team Taboo / Forbidden Words** + **One-Night Werewolf**.

## 2. Components & Data Flow
- **Express & Socket.IO Transport (`server/index.js`, `public/shared/socket-helpers.js`):**
  - Serves zero-build vanilla HTML/CSS/JS clients (`public/host/*`, `public/player/*`, `public/shared/*`, and upcoming `public/arcade/*`), QR join metadata (`/api/server-info`), and health/auth endpoints.
  - Preserves root `/` Socket.IO namespace behavior for local LAN Wedge Wars and Imposter (`144` baseline tests in `tests/*.test.js`), while isolating multi-room cloud/arcade sessions under `io.of('/arcade')`.
- **Wedge Wars Engine & Question Pipeline (`server/gameManager.js`, `server/finalWager.js`, `server/questionGenerator.js`, `server/geminiClient.js`, `server/scoring.js`, `server/roundTypes/*.js`, `data/triviaBank.json`):**
  - `Host Lobby` → `GameManager.startGame()` → `questionGenerator.createRoundStream()` resolves Round 1 first while streaming Rounds `2..N` in the background (concurrency `<= 3`, `15s` `AbortController` timeout) and falling back per round to `data/triviaBank.json` (`220+` schema-checked questions) when offline or unconfigured.
  - Drives 7 round modules (`standardRound.js`, `freeTextRound.js`, `blitzRound.js`, `closeCallRound.js`, `grabBagRound.js`, `switchagoriesRound.js`, `stealRound.js`), `FinalWagerController` (`FINAL_WAGER_STAKE` → `FINAL_WAGER_QUESTION` → `FINAL_WAGER_REVEAL` with `200`-pt comeback floor, idempotent Host Override, and reversible `classicTP` Finale Wedge), `ENDGAME`, and post-game awards.
- **Untouched Imposter Engine (`server/imposterManager.js`, `server/imposterWords.js`):**
  - Drives `ROLE_REVEAL` → `CLUES` (`1–3` cycles) → zero-tell `INTERMISSION` → `DISCUSSION` → `VOTING` → `VOTE_REVEAL` → `IMPOSTER_GUESS` → `ROUND_RESULTS` → `GAME_OVER` across 22 standard + 4 family word packs. Frozen against feature rewrites (`R20`).
- **Approved `GameArcade` Core, Topologies, & Zero-Token Pack Flow (`docs/partygame_game-arcade_plan.md` `v03`):**
  - **Pre-Generated Content Packs (`0` Default Runtime LLM Calls):** Offline CLI `scripts/generate_packs.js` populates `data/*Pack.json` ahead of time across the 2-Axis Matrix — `4` Knowledge Tiers (`family_k5`, `family_5_12`, `adult_standard`, `adult_hard`) × `4` Age-Gated Modifiers (`classic`, `weird_wild`, `action_twist`, `spicy_18`). Live Gemini/OpenAI calls occur only when a Host explicitly opts into a custom party theme (cached to SQLite) or optional Stage-3 free-text tie-breaking (`thinkingBudget: 0`).
  - **SQLite Persistence & Auth (`server/db.js`, `server/auth.js`):** Built-in Node `>=24` `node:sqlite` WAL store (`hosts`, `profiles`, `synced_games` keyed by `clientGameUuid`, and per-host `used_prompts` deduplication).
  - **Three Separated Room Channels (`server/engine/roomManager.js`):** Supports `Living Room` (`TV + Phones/Pods`), `Airport` (`Phones-Only` + compact top strip + Host slide-out bar), `Car Mode` (`Single-Phone` + `Range #2` CarPlay/Bluetooth `speechSynthesis` radio cadence + Offline Service Worker PWA `public/sw.js`), and `Pass-Around` via `publicBoardState` (zero unrevealed answers), `privatePlayerState` (with automatic `"LOOK UP!"` idle screen blackout), and `mcControlState` (Host-only controls).
  - **Isomorphic Reducers, Lifelines, & Hybrid Judge (`public/shared/arcade-config.js`, `public/shared/games/*.js`, `server/engine/hybridJudge.js`):** Pure state reducers run identically on the Node server and in the offline Car Mode browser runner; `Range #1` Mario-Kart rubber-band Lifelines replenish Graduated Hints and Co-op Phone-a-Friend tokens (`+50%` helper bonus, zero point tax on trailing/youth seats); 3-stage `hybridJudge` resolves normalization and Double-Metaphone/Levenshtein kid-spelling matches locally in `< 2 ms` (`0` tokens).

## 3. Interfaces & Hard Constraints
- **Runtime & Dependency Ceiling:** Node.js `>=24.0.0` (`node:sqlite`, `node:crypto`, `node:test`, built-in `fetch`) with zero frontend build step and zero new `npm` runtime dependencies beyond `express`, `socket.io`, `qrcode`, `dotenv`, and `@google/generative-ai`.
- **Scale & Deployment Target:** Family & Friends Cloud (`~1–15` concurrent rooms, `~10–200` users/yr) running inside a single Dockerized Node 24 process (`Dockerfile`, `render.yaml`, `fly.toml`) backed by a persistent `/data` SQLite volume, plus zero-cost local Wi-Fi and offline Car PWA modes.
- **8-Layer Security Stack:**
  1. Automatic TLS/WSS (`force_https`), HSTS, and `TRUST_PROXY=1` in cloud deployments.
  2. Constant-time `HOST_INVITE_CODE` registration gate + salted `crypto.scryptSync` password/PIN hashes.
  3. `HMAC-SHA256` `HttpOnly; SameSite=Lax; Secure` Host session cookies + strict `Origin === PUBLIC_ORIGIN` checks on `POST` routes and Socket.IO handshakes.
  4. Cloud loopback kill-switch disabling `isLoopbackAddress()` auto-host elevation whenever `PUBLIC_ORIGIN` or `TRUST_PROXY=1` is set.
  5. Per-IP rate limits (`/api/auth/*` `5` failures/`15 min`; `arcade:joinRoom` `8` invalid codes/`min`), `128-bit` private `reconnectToken` seat rebinding, and `maxHttpBufferSize: 64KB`.
  6. Server-only `.env` isolation, `<topic>` / `<player_answer>` untrusted prompt delimiters, strict youth safety thresholds, and per-Host daily LLM token caps.
  7. `Content-Security-Policy` (`default-src 'self'`), `X-Content-Type-Options: nosniff`, `frame-ancestors 'none'`, and strict `AVATAR_EMOJIS` allowlisting + DOM output escaping.
  8. Two-way server `spicy_18` age gate (strips `18+` packs whenever room tier is Youth or any Youth profile is seated, and blocks Youth profiles / requires explicit `18+` confirmation on `ABCD` guest joins).
- **Hard Guardrails:** Never commit `.env`, `node_modules/`, or `*.sqlite*`; never modify or recreate `server/imposterManager.js`; keep `server/gameManager.js` `< 2,400` lines; maintain `1280x800` TV and iPhone Safari layout compatibility; keep all `144` tests in `tests/*.test.js` and `scripts/smoke_playtest.js` passing (`T1` normalizes `2` Windows CRLF test assertions first).

## 4. Non-Goals (Out of Scope)
- Modifying, redesigning, or rebuilding standalone pass-around **Imposter** (`server/imposterManager.js` stays untouched per `R20`).
- External database clusters or third-party auth SaaS (Postgres, Redis, OAuth, Auth0, Firebase, Supabase) at single-host Family & Friends scale.
- Mandatory Guest player logins or app-store native client installs.
- Default per-session live LLM question generation during normal gameplay (all standard play runs on pre-generated `data/*Pack.json` libraries with `0` live LLM calls).
- Rewriting the shipped `6,107`-line Wedge Wars TV/Phone DOM (`public/host/host.js`, `public/player/player.js`) into a new SPA framework.

## Sources
- **Root & Configuration:** `package.json`, `README.md`, `.gitignore`, `.env.example`
- **Server Entry & Game Engines:** `server/index.js`, `server/gameManager.js`, `server/finalWager.js`, `server/imposterManager.js`, `server/imposterWords.js`, `server/questionGenerator.js`, `server/geminiClient.js`, `server/scoring.js`, `server/testQuestions.js`
- **Wedge Wars Round Modules:** `server/roundTypes/standardRound.js`, `server/roundTypes/freeTextRound.js`, `server/roundTypes/blitzRound.js`, `server/roundTypes/closeCallRound.js`, `server/roundTypes/grabBagRound.js`, `server/roundTypes/switchagoriesRound.js`, `server/roundTypes/stealRound.js`
- **Shared Contracts, Clients, & Data:** `public/shared/socket-helpers.js`, `public/shared/common.css`, `public/host/index.html`, `public/host/host.js`, `public/host/host.css`, `public/player/index.html`, `public/player/player.js`, `public/player/player.css`, `data/triviaBank.json`
- **Verification Scripts & Test Suite:** `scripts/smoke_playtest.js`, `tests/*.test.js` (`47` test suites / `144` contract & regression checks)
- **Active Continuity & Architecture Plan:** `docs/partygame_game-arcade_plan.md` (`v03`), `docs/partygame_handoff.md`, `docs/partygame_tasks.md`
- **Consolidated & Archived Legacy Docs (`docs/archive/`):** `docs/archive/backlog.md`, `docs/archive/partygame_artifacts_index.md`, `docs/archive/partygame_scripts_index.md`, `docs/archive/partygame_wedge-wars-upgrade_plan.md`, `docs/archive/partygame_general-audit_review.md`, `docs/archive/partygame_imposter-general-audit_review.md`, `docs/archive/partygame_all-audit_review.md`

## Changelog
- **2026-12-07 (`v01`):** Synthesized canonical Contract v8.4.3 master Project Specification from shipped Wedge Wars + Imposter source code, archived v8.1 audits/plans/indexes, and approved `docs/partygame_game-arcade_plan.md` `v03`.
