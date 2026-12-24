# Double J's Arcade (`party_game`)

[![CI](https://github.com/jjudge1901/party_game/actions/workflows/ci.yml/badge.svg)](https://github.com/jjudge1901/party_game/actions/workflows/ci.yml)
![Node.js >= 24](https://img.shields.io/badge/node-%3E%3D24.0.0-brightgreen)
![License: MIT](https://img.shields.io/badge/license-MIT-green)

An eyes-up, real-time multiplayer party game platform built on **Node.js 24 (`node:sqlite`, `node:crypto`, `node:test`)**, **Express**, **Socket.IO**, and a zero-build vanilla HTML/CSS/JS frontend.

![Double J's Arcade Live Demo — Split-Screen TV + Phone Sandbox, LOOK UP Lock, 3-Channel State Inspector, and Offline Car Mode](docs/assets/partygame_demo_preview.gif)

---

## Try It Solo in 60 Seconds (Zero Login, Zero API Keys)

Multiplayer TV + phone games are normally hard for a solo reviewer to test at a desk. Opening **`/demo`** launches a live, isolated Socket.IO room with **3 automated bot opponents**, side-by-side **TV Display + simulated Phone** bezels, and a collapsible **"Under the Hood" live 3-channel state inspector**.

```bash
git clone https://github.com/jjudge1901/party_game.git
cd party_game
npm install
npm start
# Open http://localhost:3000/demo
```

1. **Vote on the phone (right):** Tap **Option A** or **Option B** while `Nova`, `Kai`, and `Luna` lock in their choices in real time.
2. **Watch the eyes-up lock:** Your phone immediately snaps to **`👀 LOOK UP!`** while the TV board reveals the room split and voter avatars.
3. **Inspect the wire protocol:** Click **🔬 Under the Hood** to view live `publicBoardState`, `privatePlayerState`, and `mcControlState` payloads and the automated `✓ 0 unrevealed votes in publicBoardState` security assertion.

---

## System Architecture (3-Channel State Isolation)

`Double J's Arcade` separates every live session into three strict Socket.IO channels on an isolated `/arcade` namespace so unrevealed answers never reach the shared board and phones black out between turns:

```mermaid
flowchart TB
  subgraph Clients["Client Topologies (Zero Build Step)"]
    Demo["Portfolio Sandbox (/demo: TV + Phone + Live Inspector)"]
    TV["Living Room TV (/arcade & /wedge-wars/tv)"]
    Phone["Player Phone (/join/ABCD — 'LOOK UP!' Lock)"]
    CarPWA["Car Mode Offline PWA (/arcade/car + sw.js + speechSynthesis)"]
  end

  subgraph Shared["Isomorphic Shared Layer (public/shared/)"]
    Cfg["arcade-config.js (4 Tiers x 4 Modifiers + Lifeline Math)"]
    Reducers["games/*.js (wouldYouRather.js, jeopardy.js, outOfContext.js, dontSayIt.js, triviaCar.js)"]
    Packs["Verified Stored Packs (data/*Pack.json — 0 Runtime LLM Calls)"]
  end

  subgraph Server["Node.js 24 Server (Express + Socket.IO)"]
    Auth["server/auth.js (scrypt, HMAC HttpOnly Cookies, CSP, Rate Limits)"]
    DB["server/db.js (Built-in node:sqlite WAL)"]
    RM["server/engine/roomManager.js (25 Rooms, 3-Channel Broadcaster)"]
    Bot["server/engine/demoSandbox.js (Automated Bots + Inspector Stream)"]
    LL["server/engine/lifelines.js (Mario-Kart Rubber-Band Lifelines)"]
    WW["server/gameManager.js + finalWager.js (Wedge Wars 7-Round Engine)"]
  end

  Demo <-->|"Dual Socket.IO + arcade:inspectorEvent"| RM
  TV <-->|"publicBoardState + mcControlState"| RM
  Phone <-->|"privatePlayerState + Actions"| RM
  RM --> Reducers
  RM --> Bot
  RM --> Auth
  Auth --> DB
  WW --> LL
  CarPWA --> Reducers
  CarPWA --> Packs
  CarPWA -.->|"POST /api/arcade/sync-stats (clientGameUuid)"| Auth
```

---

## Engineering Tradeoffs & Highlights

| Decision | What We Built | Why (Alternative Rejected) |
|---|---|---|
| **Zero-Token Pre-Generated Packs** | `scripts/generate_packs.js` + `scripts/verify_packs.js` validate all pack schemas (schema, duplicates, `spicy_18` youth isolation, and deterministic 221B solver) and store static `data/*Pack.json` libraries. | Rejected per-game runtime LLM generation — eliminates 3–15 s wait times, token bills, and adult-prompt provider refusals while allowing opt-in custom themes. |
| **Single-Host Node 24 Stack** | Built-in `node:sqlite` WAL (`server/db.js`), `crypto.scryptSync` + `HMAC-SHA256` `HttpOnly` cookies (`server/auth.js`), and zero new runtime npm packages (`express`, `socket.io`, `qrcode`, `dotenv`). | Rejected external Postgres/Redis/Auth0 services at Family & Friends scale (~1–15 concurrent rooms) to keep cloud deployment a single 1-click container (`Dockerfile`, `render.yaml`, `fly.toml`). |
| **Isomorphic Game Reducers** | Pure UMD reducers (`public/shared/games/*.js`) run identically inside Node (`roomManager.js`) and the offline browser Service Worker (`carOfflineRunner.js`). | Rejected separate server and offline client engines to prevent state-machine drift across online rooms and zero-signal highway play. |
| **8-Layer Public Cloud Security** | Strict `Content-Security-Policy` (`script-src 'self'`), `X-Frame-Options: DENY`, HSTS, constant-time `HOST_INVITE_CODE` & token checks, IP rate limiters, cloud loopback kill-switch (`PUBLIC_ORIGIN`/`TRUST_PROXY`), allowlisted `/api/packs/:file`, and two-way `spicy_18` age gating. | Rejected leaving LAN loopback auto-host elevation active behind cloud reverse proxies or exposing `data/` statically alongside `arcade.sqlite`. |
| **Rubber-Band Lifelines (`Range #1`)** | Modular `server/engine/lifelines.js` gives trailing and Youth (`K–5`, `5–12`) players 2-step Graduated Hints and Co-op Phone-a-Friend (`+50%` helper bonus, zero caller point tax) while keeping `server/gameManager.js` under its `2,400`-line guardrail (`2,382` lines). | Rejected point-fee hints that penalize younger or trailing players twice, and rejected bloating `gameManager.js` inline. |
| **CarPlay Radio Audio (`Range #2`)** | `public/arcade/carAudioEngine.js` sequences procedural Web Audio stingers *before* `speechSynthesis` with a `150 ms` Bluetooth settle buffer, explicit `700 ms` pauses before options, `WakeLock`, and large Passenger MC fallback cards. | Rejected overlapping stingers/speech or WebSocket-dependent car play that fails in cellular dead zones. |

---

## Routes & Play Modes

| Route | Purpose |
|---|---|
| **`/demo`** | 1-click split-screen TV + Phone sandbox with 3 bots and live 3-channel state inspector |
| **`/arcade`** | Multi-room Host dashboard (Host sign-in, Family Profiles, QR join, `Living Room` / `Airport` / `Pass-Around` topologies, *Split Decision*, *Buzzer Blitz*, *Out of Context*, *Don't Say It!*) |
| **`/join/:code`** | 1-tap 4-letter `ABCD` Guest join with `128-bit` seat `reconnectToken` and two-way `18+` age gate |
| **`/arcade/car`** | Offline-first Car Mode PWA (`sw.js`) with radio-show `speechSynthesis` cadence and idempotent `clientGameUuid` stat sync |
| **`/wedge-wars/tv`** & **`/wedge-wars/play`** | Full 6-category, 7-round trivia game (`Standard`, `Free Text`, `Blitz`, `Close Call`, `Grab Bag`, `Switchagories`, `Steal`) + playable Final Wager across 5 difficulty levels (`Very Easy`, `Family`, `Standard`, `Hard`, `Very Hard`) + Rubber-Band Lifelines |

---

## Verification & Scripts

Requires **Node.js `>= 24.0.0`** (uses built-in `node:sqlite` and `node:test`). See [SETUP.md](SETUP.md) for environment configuration and Docker/cloud steps.

```bash
# Run full automated test suite (338 unit, contract, security, and integration tests)
npm test

# Verify all stored content packs (schema, duplicates, spicy_18 youth isolation, 221B solver)
npm run verify:packs

# Check coverage status across all Double J's Arcade pack targets
npm run packs:status

# Run end-to-end HTTP + Socket.IO smoke playtest (7-round Wedge Wars + reconnect)
node scripts/smoke_playtest.js
```

---

## Host Keyboard Shortcuts (Wedge Wars TV)

| Key | Action |
|---|---|
| `Space` | Start game — advance to next screen |
| `N` | Force-skip current question — scoped to active state |
| `P` | Pause — resume active round timer |
| `O` | Toggle host answer override mode |
| `Esc` | Return to lobby — cancel active stream cleanly |

---

## Cloud Deployment (1-Click Blueprints)

Included deployment configs run the entire app + persistent `/data/arcade.sqlite` disk inside one Node 24 container:

- **Render (`render.yaml`):** Connect this repo via **New → Blueprint**, set `HOST_INVITE_CODE` and `PUBLIC_ORIGIN`, and deploy (`GET /api/health` health check built in).
- **Fly.io (`fly.toml`):** Auto-sleep micro-VM with persistent `/data` volume and `force_https = true`.
- **Docker (`Dockerfile`):** `docker build -t game-arcade . && docker run -p 3000:3000 -v arcade_data:/data game-arcade`.

**Need an API key to run it?** No — `/demo`, `/arcade`, `/arcade/car`, and offline Wedge Wars run with `0` runtime LLM calls from verified stored packs. Setting `GEMINI_API_KEY` in `.env` (see [.env.example](.env.example)) unlocks opt-in **Gemini 2.5 Flash** (`thinkingBudget: 0`) for custom party topics, free-text judging, and bulk pack generation via `scripts/generate_packs.js`.

---

## License

Released under the [MIT License](LICENSE).
