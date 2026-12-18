---
project: partygame
topic:   game-arcade
type:    plan
status:  active
version: "03"
created: 2026-11-29
updated: 2026-11-29
tool:    antigravity
r_id:    R26
---

# GameArcade Platform, Token Strategy, Web & Security Plan

## Goal Description

Transform `party_game` from a single-room LAN prototype that relies on live per-game LLM calls into a **pre-generated, web-hosted, login-enabled, eyes-up `GameArcade`** for mixed-age families (`Grades K–5`, `Grades 5–12`, `Adults`) and adult game nights across four play environments (`Living Room TV + Phones`, `Airport Phones-Only`, `Car Road-Trip Audio + Offline PWA`, and `Single-Phone Pass-Around`) and seven games across three waves — while keeping existing `Imposter` untouched and all `144` existing tests green.

---

## User Review Required — Token Strategy, Website Services & Security Protocols

### 1. Improved Token Usage: "Generate Ahead & Store" (`0` Real-Time LLM Calls by Default)

Instead of calling Gemini/OpenAI live every time your family starts a game (~`15,000–35,000` tokens and `3–15s` of wait per game today), we **use the LLM ahead of time during build/pack generation** (`scripts/generate_packs.js`) to populate validated static libraries in `data/*.json`:

| Game / Feature | What We Pre-Generate & Store in `data/*.json` Now | Real-Time LLM Calls During Play |
|---|---|---|
| **Wedge Wars (All 7 Rounds)** | Questions across all 6 categories × 4 Tiers (`K–5`, `5–12`, `Adult Standard`, `Adult Hard`) × Modifiers, **including pre-written `hint1`/`hint2` and rich `acceptableAnswers` + spelling aliases** | **`0` calls** (`0` tokens, `< 5 ms` load) |
| **Jeopardy Buzz-In Board** | Complete 5×5 category boards (`100`–`500`), Daily Doubles, 2 graduated Hints per clue, and canonical + phonetic answer aliases | **`0` calls** (`0` tokens) |
| **Would You Rather / CAH / Taboo / Werewolf** | Curated prompt & card decks for `family_k5`, `family_5_12`, `weird_wild`, and `spicy_18` (avoids live API refusals on 18+ cards) | **`0` calls** (`0` tokens) |
| **221B Baker Street (Wave 2)** | Code-verified Suspect × Location × Motive logic tables + pre-written London clues & jigsaw split-clue halves | **`0` calls** (`0` tokens, `100%` solvable) |
| **Free-Text Answer Judging** | Stage 1 (article/number/alias normalization) + Stage 2 (Double-Metaphone phonetic + Levenshtein kid-typo matching) run locally in Node/browser | **`0` calls** for `70–90%+` of answers; optional **1 batched call** only on unmappable edge cases (or `0` calls + 1-tap Host Override if live AI is off) |
| **Custom On-the-Spot Theme** *(Opt-In Only)* | Only if the Host explicitly types a custom party topic (e.g., *"Grandpa's 70th Birthday"*): generates once and **auto-saves to `arcade.sqlite`** so you never pay for it twice | **Opt-in only** (cloud server works `100%` even with **no API key** configured!) |

- **How repeats are prevented without live AI:** `arcade.sqlite` records `used_prompts` per Host account (`question_id` + timestamp) so your family cycles through every unseen question/board/mystery before anything repeats.

---

### 2. Web Requirements: Every Service Involved & What You Do

> [!TIP]
> **Only TWO external services are involved total — and you already have one of them (GitHub).** Because Express serves the HTML/CSS/JS pages, Socket.IO runs the live buzzers, and Node 24's built-in `node:sqlite` runs the database inside one container, you need **zero** separate database services (no Supabase/Postgres), **zero** separate auth services (no Auth0/Firebase), and **zero** domain purchases.

#### Services Inventory
1. **GitHub (`github.com` — \$0, already set up):** Stores your private code and pre-generated `data/*.json` game packs (`jjudge1901/party_game`).
2. **One Node App Host — Render OR Fly.io (the ONLY new account needed when going online):**
   - **Render Starter (\$7.25/mo flat — easiest, 100% browser clicks):** Runs `Dockerfile` 24/7 with WebSockets + 1 GB persistent SQLite disk (`/data`) and gives you a free `https://your-arcade.onrender.com` URL + automatic SSL certificate.
   - **Fly.io Auto-Sleep (~\$0.50–\$2.50/mo — cheapest cloud):** Gives you `https://your-arcade.fly.dev` + 1 GB SQLite disk (\$0.15/mo); automatically sleeps when nobody is playing (\$0 idle compute) and wakes in ~2s when opened.
   - **Local / Cloudflare Quick Tunnel (\$0.00):** Play on home Wi-Fi (`http://localhost:3000/arcade`), offline in the car (PWA), or run `cloudflared tunnel --url http://localhost:3000` for a free temporary `https://....trycloudflare.com` link while your laptop is open.
3. **Google Gemini / OpenAI API (already set up — now optional in production!):** Used locally when we run `scripts/generate_packs.js` to expand game packs; **optional** on the cloud server (only needed if you want live custom-topic generation or Stage-3 AI tie-breakers).

```mermaid
flowchart LR
  Laptop["1. Laptop Build & Pack Generation (scripts/generate_packs.js -> data/*.json)"] --> GitHub["2. git push to Private GitHub (jjudge1901/party_game)"]
  GitHub --> Host["3. Render or Fly.io Deploys Dockerfile + 1GB /data Disk"]
  Host --> URL["4. Automatic Public HTTPS URL (No Domain Purchase Needed)"]
  URL --> Play["5. Zero-Token Gameplay From Stored Packs + Offline Car PWA"]
```

#### Your Exact Step-by-Step Checklist
- **Right Now (During Slices 1–4): Do nothing outside this chat.** Everything builds, generates packs, and tests locally on your machine first.
- **When Ready to Put It Online (~10 Minutes on Render):**
  1. Sign in to `render.com` using your **GitHub** login.
  2. Click **New → Blueprint** and select `jjudge1901/party_game` (Render reads `render.yaml` + `Dockerfile` automatically).
  3. Set `HOST_INVITE_CODE` (a family secret passphrase so strangers cannot register Host accounts) and `PUBLIC_ORIGIN` (the `https://....onrender.com` URL Render gives you) — plus `GEMINI_API_KEY` *only* if you want live custom themes.
  4. Visit your `https://....onrender.com/arcade` link, register your Host login (`Username + Password/PIN`) using your `HOST_INVITE_CODE`, and create your family member profiles (`K–5`, `5–12`, `Adult`).
  5. Tap **"Add to Home Screen"** once on your phone so Offline Car Mode caches all game packs for zero-signal road trips.

---

### 3. Security Protocols Built Into the Web Platform (8 Layers)

Exposing a home LAN app to the public internet requires hardening every entry point. Slice 1 implements these **8 concrete security protocols**:

| Layer | Threat Prevented | Exact Protocol Implemented |
|---|---|---|
| **1. HTTPS / TLS + WSS** | Wi-Fi / internet snooping & credential theft | Automatic TLS 1.2/1.3 + `wss://` encrypted WebSockets via Render/Fly edge (`force_https`), `Strict-Transport-Security` (HSTS), and `TRUST_PROXY=1`. |
| **2. Invite-Gated `scrypt` Host Auth** | Strangers creating rooms on your URL or cracking passwords | Registration requires `HOST_INVITE_CODE` checked via constant-time `crypto.timingSafeEqual`; passwords/PINs hashed with `16-byte` random salt + `crypto.scryptSync`. |
| **3. Signed `HttpOnly` Cookies & Strict Origin Check** | XSS cookie theft, CSRF, & Cross-Site WebSocket Hijacking | `HMAC-SHA256` session token stored in `HttpOnly; SameSite=Lax; Secure` cookie; Express `POST` routes and Socket.IO handshakes enforce `Origin === PUBLIC_ORIGIN`. |
| **4. Cloud Loopback Kill-Switch** | Reverse-proxy IP spoofing (`127.0.0.1` auto-host takeover) | Disables LAN `isLoopbackAddress()` auto-host elevation whenever `PUBLIC_ORIGIN` or `TRUST_PROXY=1` is set; Host controls require a valid signed Host session. |
| **5. Anti-Brute-Force Rate Limiting & Seat Tokens** | Room-code enumeration, password guessing, & seat hijacking | `/api/auth/*` capped at `5` failed attempts / `15 min` per IP; `arcade:joinRoom` capped at `8` invalid codes / `min` per IP; Guests get a `128-bit` `reconnectToken` (`maxHttpBufferSize: 64KB`). |
| **6. API Key Isolation & Cost Circuit Breaker** | Leaked LLM keys or runaway API bills | Pre-baked packs require `0` live calls; `.env` stays server-only; if an API key is set, `server/db.js` enforces a hard daily token cap per Host + `<topic>` prompt-injection delimiters. |
| **7. CSP Headers & Strict Output Escaping** | Stored/Reflected XSS from player names or custom text | `Content-Security-Policy` (`default-src 'self'`), `X-Content-Type-Options: nosniff`, `frame-ancestors 'none'`, and `textContent` / `escapeHTML` on all user strings. |
| **8. Two-Way Server `18+ Spicy` Gate** | Adult cards leaking to `K–5` / `5–12` kids | Server strips `spicy_18` packs whenever room tier is Youth or a Youth profile is seated; joining a `spicy_18` room via `ABCD` code requires explicit `18+` confirmation and blocks Youth profiles. |

> [!IMPORTANT]
> **Three Architectural Safeguards From Independent `Steel & Straw Men` Review (Pass 5):**
> 1. **Zero 6,100-Line UI Rewrite & Zero Dual-Engine Drift:** Existing Wedge Wars (`public/host/host.js` + `public/player/player.js`, 6,107 lines) stays on its battle-tested UI upgraded via room-scoped Socket.IO adapters, Pod/Team seats, Lifelines, and a compact Airport header strip, while all new Arcade games (`Would You Rather`, `Jeopardy`, `221B Baker Street`, `Fill-in-the-Blank`, `Team Taboo`, `One-Night Werewolf`) are built as **shared isomorphic state reducers** (`public/shared/games/*.js`) executed identically by the Node server and the offline Car Mode browser runner.
> 2. **Cloud Namespace & Reverse-Proxy Hardening:** Arcade runs on an isolated `io.of('/arcade')` Socket.IO namespace with the 8-layer security stack above.
> 3. **Pre-Generated Pack Seeding & Low-Latency Judging:** `scripts/generate_packs.js` pre-generates `data/*Pack.json` offline so default gameplay uses `0` real-time LLM calls, `package.json` pins `"engines": { "node": ">=24.0.0" }`, and optional Stage-3 `gemini-2.5-flash` judging sets `thinkingBudget: 0` (`< 1.5s` latency).

---

## Open Questions

- **Default Runtime LLM Mode:** The plan now defaults every game to **100% pre-generated stored packs (`0` real-time LLM calls)**, using live AI *only* when a logged-in Host explicitly requests a custom party theme (auto-saved to SQLite for reuse) or optional Stage-3 free-text tie-breaking. Confirm below if you are ready to approve `v03` and start building **Slice 1** (including pre-generating the initial packs!).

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
- **`@google/genai` SDK Migration:** Tracked separately in [partygame_tasks.md](docs/partygame_tasks.md) (originally archived in [backlog.md](docs/archive/backlog.md)); `Stage-3` uses native `fetch` with `thinkingBudget: 0` where needed.

---

## Proposed Changes (Wave 1 Delivery Slices)

> [!WARNING]
> **Execution Discipline:** Zero application files are modified until you approve this plan. Upon approval, slices execute **one slice at a time**, each verified by `npm test` and atomic commits before starting the next slice.

### Slice 1 (First Slice) — Multi-Room Core, SQLite Auth, Website Deploy Blueprints & *Would You Rather*
Proves `RoomManager` (`io.of('/arcade')`), Host login + Family Profiles, 1-tap `ABCD` Guest join, `spicy_18` two-way age gate, `"LOOK UP!"` idle screen blackout, and `living_room` + `airport` + `pass_around` topologies end-to-end with **Would You Rather** — plus ready-to-deploy cloud website files (`Dockerfile`, `render.yaml`, `fly.toml`) — while restoring `144/144` green baseline tests.

- #### [MODIFY] [package.json](package.json), [.gitignore](.gitignore) & [.env.example](.env.example)
  Pin `"engines": { "node": ">=24.0.0" }`, ignore `*.sqlite*`, and document cloud/local env vars:
  ```ini
  GEMINI_API_KEY=your_gemini_api_key_here
  # Optional alternative LLM provider:
  # OPENAI_API_KEY=your_openai_api_key_here
  SESSION_SECRET=change_me_in_production_32_chars
  HOST_INVITE_CODE=family2026
  # Leave blank on local Wi-Fi; set to https://your-arcade.onrender.com or https://your-arcade.fly.dev in cloud:
  PUBLIC_ORIGIN=
  DATA_DIR=
  ```

- #### [NEW] `Dockerfile`, `render.yaml` & `fly.toml` (Zero-Effort Cloud Website Blueprints)
  Pins Node 24 (`node:24-slim`), mounts persistent `/data` for `arcade.sqlite`, and configures automatic health checks (`GET /api/health`):
  ```dockerfile
  FROM node:24-slim
  WORKDIR /app
  COPY package*.json ./
  RUN npm ci --omit=dev
  COPY . .
  ENV NODE_ENV=production PORT=3000 DATA_DIR=/data
  EXPOSE 3000
  CMD ["node", "server/index.js"]
  ```
  ```yaml
  # render.yaml — 1-click Render Blueprint ($7/mo Starter + $0.25/mo 1GB disk)
  services:
    - type: web
      name: game-arcade
      runtime: docker
      plan: starter
      healthCheckPath: /api/health
      disk:
        name: arcade-sqlite
        mountPath: /data
        sizeGB: 1
      envVars:
        - key: TRUST_PROXY
          value: "1"
        - key: SESSION_SECRET
          generateValue: true
        - key: HOST_INVITE_CODE
          sync: false
        - key: GEMINI_API_KEY
          sync: false
        - key: PUBLIC_ORIGIN
          sync: false
  ```
  ```toml
  # fly.toml — auto-sleep micro-VM (~$0.50-$2.50/mo; wakes in ~2s on visit, stays up while sockets are open)
  app = "wedge-wars-arcade"
  [env]
    PORT = "3000"
    DATA_DIR = "/data"
    TRUST_PROXY = "1"
  [[mounts]]
    source = "arcade_data"
    destination = "/data"
  [http_service]
    internal_port = 3000
    force_https = true
    auto_stop_machines = "stop"
    auto_start_machines = true
    min_machines_running = 0
  ```

- #### [MODIFY] [audit_c5_audio_null_ctx.test.js](tests/audit_c5_audio_null_ctx.test.js) & [playtest_3p_ux_fixes.test.js](tests/playtest_3p_ux_fixes.test.js)
  Normalize `\r?\n` line-ending checks so all `144` existing tests pass on both Windows and macOS.

- #### [NEW] `public/shared/arcade-config.js` & `public/shared/games/wouldYouRather.js`
  Single-source 4-Tier × 4-Modifier matrix, lifeline config, and pure isomorphic Would You Rather reducer (`{ createInitialState, applyAction, projectPublic, projectPrivate, projectMc, getAudioCue }`).

- #### [NEW] `server/db.js`, `server/auth.js`, `server/engine/roomManager.js`
  `node:sqlite` WAL store (`hosts`, `profiles`, `synced_games`, `used_prompts`), HMAC `HttpOnly` cookie auth + `HOST_INVITE_CODE` + rate limiters, and 3-channel `/arcade` room router (`publicBoardState`, `privatePlayerState` with `"LOOK UP!"` idle lock, `mcControlState`).
  ```sql
  CREATE TABLE IF NOT EXISTS hosts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    daily_tokens INTEGER NOT NULL DEFAULT 0,
    token_day TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS profiles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    host_id INTEGER NOT NULL REFERENCES hosts(id),
    display_name TEXT NOT NULL,
    emoji TEXT NOT NULL DEFAULT '🎮',
    default_tier TEXT NOT NULL DEFAULT 'family_5_12',
    games_played INTEGER NOT NULL DEFAULT 0,
    wins INTEGER NOT NULL DEFAULT 0,
    total_points INTEGER NOT NULL DEFAULT 0
  );
  ```

- #### [MODIFY] [index.js](server/index.js)
  Mount `GET /api/health`, `/api/auth/*`, `/api/profiles`, `/api/rooms`, `/arcade`, `/join/:code`, `io.of('/arcade')`, and cloud reverse-proxy loopback guards (`PUBLIC_ORIGIN` / `TRUST_PROXY`).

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
| 02 | 2026-11-29 | antigravity | R25 | Added zero-website cloud deployment guide (Render vs Fly.io vs Cloudflare Tunnel), operator checklist, SQL schema, and `Dockerfile`/`render.yaml`/`fly.toml` specs |
| 03 | 2026-11-29 | antigravity | R26 | Made Pre-Generated Stored Packs (`0` real-time LLM calls by default) primary, added full Services Inventory, and added the 8-Layer Security Protocol specification |
