# Setup

**Double J's Arcade** (`party_game`) runs locally on **Node.js >= 24.0.0** with zero build step and zero required API keys.

---

## Prerequisites

- **Node.js >= 24.0.0** (uses built-in `node:sqlite`, `node:crypto`, `node:test`, and native `fetch`)
- **npm** (included with Node.js)

---

## Local Quick Start

```bash
git clone https://github.com/jjudge1901/party_game.git
cd party_game
npm ci
npm start
```

Open in your browser:
- **Solo interactive demo (`/demo`):** `http://localhost:3000/demo` (no login or API keys needed)
- **Arcade Floor (`/arcade`):** `http://localhost:3000/arcade`
- **Car Mode Offline PWA (`/arcade/car`):** `http://localhost:3000/arcade/car`
- **Wedge Wars LAN TV (`/wedge-wars/tv`):** `http://localhost:3000/wedge-wars/tv`

---

## Verification Commands

```bash
# Run all automated unit, contract, security, and integration tests
npm test

# Verify all stored content packs (schema, duplicates, spicy_18 isolation)
npm run verify:packs

# Check coverage status across all pack targets
npm run packs:status

# Run end-to-end HTTP + Socket.IO Wedge Wars smoke playtest
node scripts/smoke_playtest.js
```

---

## Environment Configuration (`.env`)

Copy `.env.example` to `.env` only if you want to customize ports, cloud settings, or optional live AI generation:

| Variable | Default / Local | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP server port |
| `DATA_DIR` | `./data` | Directory for `arcade.sqlite` persistent state |
| `SESSION_SECRET` | Ephemeral in LAN | Required (`>= 16` non-placeholder chars) in cloud mode for HMAC Host session cookies |
| `HOST_INVITE_CODE` | Optional in LAN | Required in cloud mode to gate Host account registration |
| `PUBLIC_ORIGIN` | Blank in LAN | Enables strict cloud `Origin` checks and disables loopback auto-host elevation (e.g. `https://your-arcade.onrender.com`) |
| `TRUST_PROXY` | Blank in LAN | Set to `1` behind a reverse proxy (Render / Fly.io) |
| `GEMINI_API_KEY` | Optional | Enables live custom-topic generation, Stage-3 free-text judging, and `scripts/generate_packs.js` |
| `OPENAI_API_KEY` | Optional | Alternative LLM provider for live custom topics / judging |
| `DAILY_TOKEN_CAP` | `50000` | Per-Host daily live LLM token limit |

---

## Cloud Deployment (Optional)

The repository includes single-container deployment blueprints using Node 24 (`Dockerfile`) with a persistent `/data` volume for SQLite:
- **Render:** `render.yaml` (`TRUST_PROXY=1`, `/api/health`, 1 GB `/data` disk)
- **Fly.io:** `fly.toml` (`force_https = true`, auto-sleep micro-VM, `/data` volume)
- **Docker:**
  ```bash
  docker build -t doublejs-arcade .
  docker run -p 3000:3000 -v arcade_data:/data -e SESSION_SECRET="<32-char-secret>" -e HOST_INVITE_CODE="<invite-code>" doublejs-arcade
  ```
