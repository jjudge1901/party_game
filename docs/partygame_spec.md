---
project: partygame
type:    spec
status:  active
version: "03"
created: 2026-12-07
updated: 2026-12-21
tool:    antigravity
r_id:    R9
---

# party_game — Project Specification

## 1. Purpose & Users
- **Mission:** Provide a zero-dead-air, eyes-up multiplayer party game platform for mixed-age family game nights (`Grades K–5`, `Grades 5–12`, `Adults`) and adult gatherings across home Wi-Fi (shipped today) and planned cloud-hosted browser rooms, airport waiting areas, and offline car road trips (`docs/partygame_game-arcade_plan.md` `v03`).
- **Primary Users:**
  - **Hosts / MCs:** Organizers who launch games via loopback/`HOST_TOKEN` TV on home LAN today (`server/index.js`), with `[Planned · Slice 1]` `Username + Password/PIN` login gated by `HOST_INVITE_CODE`, persistent family profiles, and 2-Axis knowledge tier × modifier controls for cloud/arcade rooms.
  - **Players & Pods:** `2–12` players joining via LAN QR code today (`2–8` in Wedge Wars, `3–12` in Imposter), with `[Planned · Slices 1–2]` 1-tap `4`-letter `ABCD` room codes and `2–4` person shared-controller Pods requiring zero guest registration.
- **Game Roster:**
  - **Shipped LAN Baseline:** **Wedge Wars** (6-category Trivial Pursuit-inspired trivia across 7 round types + playable Final Wager finale) and standalone **Imposter** (social word-deduction mode kept permanently untouched per `R20`).
  - **Approved 3-Wave `GameArcade` Expansion (`[Planned — Not Yet Built]`, `docs/partygame_game-arcade_plan.md` `v03`):**
    - **Wave 1 (Active Build Queue — Slices 1–4):** Multi-room `GameArcade` Core + Wedge Wars Group/Pod & Lifeline upgrade + **Jeopardy Buzz-In Board** + **Would You Rather**.
    - **Wave 2:** **221B Baker Street** deterministic detective mystery (with `Range #3` classroom jigsaw split clues) + **Fill-in-the-Blank** (*Apples-to-Apples* in Family ↔ *Cards Against Humanity* in `spicy_18`).
    - **Wave 3:** **Team Taboo / Forbidden Words** + **One-Night Werewolf**.

## 2. Components & Data Flow

### 2a. Shipped Components (LAN Baseline)
- **Express & Root `/` Socket.IO Transport (`server/index.js`, `public/shared/socket-helpers.js`):**
  - Serves zero-build vanilla HTML/CSS/JS clients (`public/host/*`, `public/player/*`, `public/shared/*`) and QR join metadata (`/api/server-info`) on the root `/` Socket.IO namespace, backed by `144` contract and regression tests across `65` `tests/*.test.js` files.
- **Wedge Wars Engine & Question Pipeline (`server/gameManager.js`, `server/finalWager.js`, `server/questionGenerator.js`, `server/geminiClient.js`, `server/scoring.js`, `server/roundTypes/*.js`, `data/triviaBank.json`):**
  - `Host Lobby` → `GameManager.startGame()` → `questionGenerator.createRoundStream()` resolves Round 1 first while streaming Rounds `2..N` in the background (concurrency `<= 3`, `15s` `AbortController` timeout in `server/geminiClient.js`) and falling back per round to `data/triviaBank.json` (`220+` schema-checked questions) when offline or unconfigured.
  - Drives 7 round modules (`standardRound.js`, `freeTextRound.js`, `blitzRound.js`, `closeCallRound.js`, `grabBagRound.js`, `switchagoriesRound.js`, `stealRound.js`), `FinalWagerController` (`FINAL_WAGER_STAKE` → `FINAL_WAGER_QUESTION` → `FINAL_WAGER_REVEAL` with `200`-pt comeback floor, idempotent Host Override, and reversible `classicTP` Finale Wedge), `ENDGAME`, and post-game awards.
- **Untouched Imposter Engine (`server/imposterManager.js`, `server/imposterWords.js`):**
  - Drives `ROLE_REVEAL` → `CLUES` (`1–3` cycles) → zero-tell `INTERMISSION` → `DISCUSSION` → `VOTING` → `VOTE_REVEAL` → `IMPOSTER_GUESS` → `ROUND_RESULTS` → `GAME_OVER` across 22 standard + 4 family word packs. Frozen against feature rewrites (`R20`).

### 2b. Planned Components (`GameArcade` Wave 1 Slices 1–4 — Not Yet Built)
- **`[Planned · Slices 1–2]` Pre-Generated Content Packs (`0` Default Runtime LLM Calls):** Offline CLI `scripts/generate_packs.js` (with `scripts/verify_packs.js`) will populate `data/*Pack.json` ahead of time across the 2-Axis Matrix — `4` Knowledge Tiers (`family_k5`, `family_5_12`, `adult_standard`, `adult_hard`) × `4` Age-Gated Modifiers (`classic`, `weird_wild`, `action_twist`, `spicy_18`). Live Gemini/OpenAI calls will occur only when a Host explicitly opts into a custom party theme (cached to SQLite) or optional Stage-3 free-text tie-breaking (`thinkingBudget: 0`).
- **`[Planned · Slice 1]` SQLite Persistence & Host Auth (`server/db.js`, `server/auth.js`):** Built-in Node `>=24` `node:sqlite` WAL store (`hosts`, `profiles`, `synced_games` keyed by `clientGameUuid`, and per-host `used_prompts` deduplication).
- **`[Planned · Slices 1 & 4]` Isolated `/arcade` Multi-Room Router & Four Topologies (`server/engine/roomManager.js`, `public/arcade/*`, `public/sw.js`):** Will isolate multi-room cloud/arcade sessions under `io.of('/arcade')` while keeping root `/` LAN play intact, emitting 3 separated state channels — `publicBoardState` (zero unrevealed answers), `privatePlayerState` (with automatic `"LOOK UP!"` idle screen blackout), and `mcControlState` (Host-only controls) — across `Living Room` (`TV + Phones/Pods`), `Airport` (`Phones-Only` + `public/player/airport-strip.js` + Host slide-out bar), `Car Mode` (`Single-Phone` + `Range #2` CarPlay/Bluetooth `speechSynthesis` radio cadence + Offline Service Worker PWA `public/sw.js`), and `Pass-Around`.
- **`[Planned · Slices 1–4]` Isomorphic Reducers, Lifelines, & Hybrid Judge (`public/shared/arcade-config.js`, `public/shared/games/*.js`, `server/engine/hybridJudge.js`):** Pure state reducers (`wouldYouRather.js` in Slice 1, `jeopardy.js` in Slice 3, `triviaCar.js` in Slice 4) shared between Node and the offline Car Mode browser runner; `Range #1` Mario-Kart rubber-band Lifelines (Slice 2) replenishing Graduated Hints and Co-op Phone-a-Friend tokens (`+50%` helper bonus, zero point tax on trailing/youth seats); and 3-stage `hybridJudge` (Slice 2) resolving normalization and Double-Metaphone/Levenshtein kid-spelling matches locally in `< 2 ms` (`0` tokens).

### 2c. Shipped Double J's Arcade Brand & Spatial UI (`A4.1`–`A4.3`)
- **Theme & Hardware Layout Layer (`public/shared/doublejs-theme.css`, `docs/partygame_brand_spec.md` `v03`):**
  - Dual-theme CSS token system: **Style A** (`[data-theme="analog"]` — 1980s analog CRT diorama), **Style B** (`[data-theme="pixel"]` — rough 16-bit pixel arcade), and **`LITE MODE`** (`[data-lite="true"]`), persisted via `localStorage` (`dj_theme`, `dj_lite`, `dj_sound`).
  - `.dj-takeover-shell` pairs a `4:3` curved CRT viewport (`75%`) with a `minmax(280px, 25%)` recessed hardware Operator/Player sidebar at `>= 1024px`, switching to handheld phone layout below `1024px`.
  - Enforces zero external Google Fonts `@import`, zero `blur(>= 50px)` filters, disabled `backdrop-filter` blur on opaque Double J panels/`LITE MODE`, and zero CRT scanlines/vignette over `#hostQrImg` or `#qrCode`.
- **Spatial Entrance Stage & Camera Rig (`public/arcade/stageController.js`, `public/assets/arcade/entrance_style_{a,b}.webp`):**
  - Drives `ENTRANCE` → `CABINET_WALKUP` (`480ms` CSS camera zoom + `120ms` CRT flash) → `TV_TAKEOVER` on a locked `16:9` stage with per-theme SVG hitbox polygons (`viewBox="0 0 1600 900"`) and `< 200 KB` WebP backdrops.
  - Bypasses `ENTRANCE` automatically on `/join/:code` or active host/seat reconnects; guards `1`/`2`/`3`/`ESC` hotkeys against focused form inputs; snaps transitions (`0ms`, parallax off) under `LITE MODE` and `prefers-reduced-motion: reduce`.
- **Procedural Web Audio Synth & Offline Cache (`public/shared/arcade-audio.js`, `public/sw.js`):**
  - Zero-dependency Web Audio synth (muted until `SOUND ON`) providing `playCoinDrop()`, `playCabinetDegauss()`, `playButtonClack()`, `playJJStinger()` (`C5→E5→G5→C6`), and `playHighScoreArpeggio()`, with suspended/closed `AudioContext` guards. `public/sw.js` (`v4`) precaches `/shared/doublejs-theme.css` and `/shared/arcade-audio.js` for offline Car Mode while live `/arcade` routes bypass the Service Worker.
- **`/demo` TV Takeover & Handheld Phone Controller (`public/arcade/demo.html`, `public/arcade/demo.css`, `public/arcade/demo.js`, `public/arcade/wyrRenderer.js`):**
  - Renders `Split Decision` inside the `4:3` CRT + `25%` Player Sidebar beside the Style A/B handheld Phone Controller (`PRESS A OR B!` → `LOOK UP!`), keeps the 3-channel `Under the Hood` inspector tucked in a corner pill, and triggers the `JJ` 2× visual + audio reveal cue.
- **Brand Labels, Odd Rounds, & Wedge Wars Skin (`public/shared/arcade-config.js`, `public/shared/socket-helpers.js`, `public/host/*`, `public/player/*`):**
  - Displays trademark-safe `Double J's Arcade` labels (`Split Decision`, `Wedge Wars`, `Buzzer Blitz`, `Double J Pick`, `Double J`) while preserving internal wire keys (`would_you_rather`, `switchagories`).
  - Enforces odd rounds only (`[3, 5, 7]`) across `/arcade`, `/demo`, Car Mode, and Wedge Wars.
  - Skins Wedge Wars TV and Phone with `doublejs-theme.css` tokens + `.dj-hud-pill` style controls and renders earned wedges **only** as 6-slice circular SVG pies (reusing `host.js`'s `createWedgePie()` and `.game-over__wedge-pie` on Phone Game Over; zero engine rewrite).

## 3. Interfaces & Hard Constraints
- **Runtime & Dependency Ceiling:** Target runtime is Node.js `>=24.0.0` (`node:sqlite`, `node:crypto`, `node:test`, built-in `fetch`; pinning `"engines": { "node": ">=24.0.0" }` in `package.json` is queued in `Slice 1`) with zero frontend build step and zero new `npm` runtime dependencies beyond `express`, `socket.io`, `qrcode`, `dotenv`, and `@google/generative-ai`.
- **Shipped LAN Security Baseline (Current Code):** Local origin allowlist (`localhost`, `127.0.0.1`, LAN IP), loopback/`HOST_TOKEN` host check, `128-bit` private `reconnectToken` seat rebinding (`X1`), `AVATAR_EMOJIS` allowlisting + DOM escaping (`G9`), `<topic>` / `<player_answer>` prompt-injection delimiters (`G11`), and Youth Gemini safety thresholds (`G18`). Open LAN audit items (`X2`–`X8`, `S1`–`S16`, `P6`–`P10` from `docs/archive/partygame_all-audit_review.md`) remain tracked in `docs/partygame_tasks.md` (`## Parked Ideas`).
- **Planned Scale, Cloud Deployment, & 8-Layer Security Stack (`[Planned · Slice 1 — Not Yet Built]`, `docs/partygame_game-arcade_plan.md` `v03`):**
  - *Target Scale & Blueprints:* Family & Friends Cloud (`~1–15` concurrent rooms, `~10–200` users/yr) inside a single Dockerized Node 24 process (`Dockerfile`, `render.yaml`, `fly.toml`) with a persistent `/data` SQLite volume, plus local Wi-Fi and offline Car PWA modes.
  - *Planned 8-Layer Cloud Hardening:* (1) TLS/WSS (`force_https`), HSTS, and `TRUST_PROXY=1`; (2) constant-time `HOST_INVITE_CODE` registration gate + salted `crypto.scryptSync` password/PIN hashes; (3) `HMAC-SHA256` `HttpOnly; SameSite=Lax; Secure` Host cookies + strict `Origin === PUBLIC_ORIGIN` POST/Socket.IO checks; (4) cloud loopback kill-switch disabling `isLoopbackAddress()` auto-host elevation when `PUBLIC_ORIGIN` or `TRUST_PROXY=1` is set; (5) per-IP rate limits (`/api/auth/*` `5` failures/`15 min`; `arcade:joinRoom` `8` invalid codes/`min`), `128-bit` `reconnectToken`, and `maxHttpBufferSize: 64KB`; (6) server-only `.env`, prompt delimiters, youth safety filters, and per-Host daily LLM token caps; (7) `Content-Security-Policy` (`default-src 'self'`), `X-Content-Type-Options: nosniff`, `frame-ancestors 'none'`, and quote-safe HTML escaping (resolving `X8`); (8) two-way server `spicy_18` age gate across Host setup and `ABCD` guest joins.
- **Hard Guardrails:** Never commit `.env`, `node_modules/`, or `*.sqlite*`; never modify or recreate `server/imposterManager.js`; keep `server/gameManager.js` `< 2,400` lines (**currently `2,368` lines — `32` lines of headroom**, requiring Slice 2 room/pod/lifeline/`hybridJudge` work to extract helpers into `server/engine/*` or `server/games/*` modules rather than expanding `server/gameManager.js` inline); maintain `1280x800` TV and iPhone Safari layout compatibility; keep all `144` tests across `65` `tests/*.test.js` files and `scripts/smoke_playtest.js` passing (`T1` normalizes `2` Windows CRLF test assertions first).

## 4. Non-Goals (Out of Scope)
- Modifying, redesigning, or rebuilding standalone pass-around **Imposter** (`server/imposterManager.js` stays untouched per `R20`).
- External database clusters or third-party auth SaaS (Postgres, Redis, OAuth, Auth0, Firebase, Supabase) at single-host Family & Friends scale.
- Mandatory Guest player logins or app-store native client installs.
- Default per-session live LLM question generation during normal gameplay (planned `GameArcade` play runs on pre-generated `data/*Pack.json` libraries with `0` live LLM calls).
- Rewriting the shipped `6,105`-line Wedge Wars TV/Phone DOM (`public/host/host.js` `3,352` lines + `public/player/player.js` `2,753` lines) into a new SPA framework.

## Sources
- **Root & Configuration:** `package.json`, `README.md`, `.gitignore`, `.env.example`
- **Server Entry & Game Engines:** `server/index.js`, `server/gameManager.js`, `server/finalWager.js`, `server/imposterManager.js`, `server/imposterWords.js`, `server/questionGenerator.js`, `server/geminiClient.js`, `server/scoring.js`, `server/testQuestions.js`
- **Wedge Wars Round Modules:** `server/roundTypes/standardRound.js`, `server/roundTypes/freeTextRound.js`, `server/roundTypes/blitzRound.js`, `server/roundTypes/closeCallRound.js`, `server/roundTypes/grabBagRound.js`, `server/roundTypes/switchagoriesRound.js`, `server/roundTypes/stealRound.js`
- **Shared Contracts, Clients, & Data:** `public/shared/socket-helpers.js`, `public/shared/common.css`, `public/host/index.html`, `public/host/host.js`, `public/host/host.css`, `public/player/index.html`, `public/player/player.js`, `public/player/player.css`, `data/triviaBank.json`
- **Verification Scripts & Test Suite:** `scripts/smoke_playtest.js`, `tests/*.test.js` (`65` test files / `144` contract & regression checks)
- **Active Continuity & Architecture Plan:** `docs/partygame_game-arcade_plan.md` (`v03`), `docs/partygame_brand_spec.md` (`v03`), `docs/partygame_handoff.md`, `docs/partygame_tasks.md`
- **Shipped Double J's Arcade UI & Assets (`A4.1`–`A4.3`):** `public/shared/doublejs-theme.css`, `public/shared/arcade-audio.js`, `public/arcade/stageController.js`, `public/arcade/wyrRenderer.js`, `public/arcade/demo.{html,css,js}`, `public/assets/arcade/entrance_style_{a,b}.webp`, `tests/arcade_a4_{1,2,3}_*.test.js`
- **Consolidated & Archived Legacy Docs (`docs/archive/`):** `docs/archive/backlog.md`, `docs/archive/partygame_artifacts_index.md`, `docs/archive/partygame_scripts_index.md`, `docs/archive/partygame_wedge-wars-upgrade_plan.md` (`1` remaining parked emotes item carried to `docs/partygame_tasks.md`), `docs/archive/partygame_doublejs-arcade-ui_plan.md` (shipped `A4.1`–`A4.3` folded into `v03`), `docs/archive/partygame_general-audit_review.md` (`24/24` Fixed), `docs/archive/partygame_imposter-general-audit_review.md` (`10/10` Fixed), `docs/archive/partygame_all-audit_review.md` (`28` `Open` findings `S1`–`S16`, `X2`–`X8`, `P6`–`P10` carried verbatim into `docs/partygame_tasks.md`)

## Changelog
- **2026-12-07 (`v01`):** Synthesized canonical Contract v8.4.3 master Project Specification from shipped Wedge Wars + Imposter source code, archived v8.1 audits/plans/indexes, and approved `docs/partygame_game-arcade_plan.md` `v03`.
- **2026-12-07 (`v02`):** Addressed Claude Code Pilot #1 upgrade review (`scratch/partygame_upgrade_review.md`): separated shipped LAN baseline from `[Planned · Slice N]` Wave 1 `GameArcade` architecture & security (`M1`), corrected test-suite (`65` files / `144` checks, `L1`) and UI line counts (`6,105` lines, `L2`), documented `server/gameManager.js` `2,368 / 2,400`-line extraction guardrail (`L3`), and cross-referenced all `28` `Open` audit items + emotes carried into `docs/partygame_tasks.md` (`H1`).
- **2026-12-21 (`v03`):** Folded shipped **Double J's Arcade** brand & spatial UI (`A4.1`–`A4.3`: dual-theme Style A/B/`LITE MODE` tokens, Entrance Stage & CSS camera rig, procedural Web Audio synth, `/demo` TV takeover + handheld phone controller, odd `[3, 5, 7]` rounds, `Double J Pick` copy, and circular-only Wedge Wars pie wedges) into §2c and archived `docs/archive/partygame_doublejs-arcade-ui_plan.md` (`status: superseded`).
