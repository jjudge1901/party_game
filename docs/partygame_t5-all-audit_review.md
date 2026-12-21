---
project: partygame
topic:   t5-all-audit
type:    review
status:  active
version: "01"
created: 2026-12-20
updated: 2026-12-20
tool:    antigravity
r_id:    R4
---

# party_game — Full Codebase Audit (`all` lenses, post-T5 `3666080`)

### Summary
- **Overall state:** Clean baseline (`261/261` tests passing, `0` hardcoded secrets, `4` runtime npm deps, `100%` parameterized SQLite queries, and `0` High-severity findings surviving Pass 3 refutation).
- **Biggest risk:** `X1` — unauthenticated `GET /api/packs/jeopardyPack.json` exposes every unrevealed Buzzer Blitz answer, hint, and Double J cell, bypassing 3-channel Socket.IO isolation; closely followed by `X2` (kicked players can rejoin mid-game using their saved `reconnectToken`) and `C1` (uncaught timer/listener exceptions).
- **Recommended first fix:** Start with **`X1`** (restrict `/api/packs/:file` to an explicit offline Car Mode allowlist `wouldYouRatherPack.json` + `triviaPack.json`), then **`X2`** and **`C1`** via `/fix_code`.

---

### Coverage
- **Test suite:** `npm test` (`node --test tests/*.test.js`) → `tests 261, pass 261, fail 0` (at commit `3666080`); `node scripts/verify_packs.js` → `PASS — 3 pack(s) verified with 0 errors.`
- **Dependency audit:** `npm audit --omit=dev` could not reach `registry.npmjs.org` (`ENOTFOUND`, offline environment) — live CVE status is **unverified**.
- **Read fully:** `package.json`, `.env.example`, `Dockerfile`, `docker-entrypoint.sh`, `render.yaml`, `fly.toml`, `server/index.js`, `server/auth.js`, `server/httpSecurity.js`, `server/db.js`, `server/routes/arcadeRoutes.js`, `server/sockets/arcadeSocket.js`, `server/engine/roomManager.js`, `server/engine/hybridJudge.js`, `server/engine/demoSandbox.js`, `server/engine/lifelines.js`, `server/engine/wedgeWarsLifelineBridge.js`, `server/questionGenerator.js`, `public/shared/arcade-config.js`, `public/shared/games/jeopardy.js`, `public/shared/games/wouldYouRather.js`, `public/shared/games/triviaCar.js`, `public/arcade/arcade.js`, `public/arcade/buzzerBlitzRenderer.js`, `public/arcade/wyrRenderer.js`, `public/arcade/demo.js`, `public/arcade/carAudioEngine.js`, `public/arcade/carOfflineRunner.js`, `public/arcade/index.html`, `public/sw.js`, `scripts/pack_catalog.js`.
- **Skimmed / targeted reads:** `server/geminiClient.js`, `server/gameManager.js`, `server/finalWager.js`, `public/host/host.js`, `public/player/player.js`, `scripts/verify_packs.js`, `scripts/generate_packs.js`.
- **Skipped:** `server/imposterManager.js` & `server/imposterWords.js` (frozen per `R20`), `server/roundTypes/*.js`, `server/scoring.js`, `server/testQuestions.js`, `public/shared/socket-helpers.js`, `scripts/smoke_playtest.js`, static CSS files.

---

### Findings

| ID | Lens | Severity | Finding | Evidence | Risk if changed | Status |
|---|---|---|---|---|---|---|
| **X1** | security | Medium | Unauthenticated `GET /api/packs/:file` exposes all Buzzer Blitz (`jeopardyPack.json`) answers, hints, and Double J coordinates (and future Wave 2–3 packs) | `server/routes/arcadeRoutes.js:206-214` (regex `/^[a-zA-Z0-9]+Pack\.json$/` instead of Car Mode allowlist `wouldYouRatherPack.json`, `triviaPack.json`) | Low | Fixed (`ab927d8`) |
| **X2** | security | Medium | Kicked players can rejoin active `/arcade` games using their saved `reconnectToken` (`KICK_SEAT` never clears `reconnectToken` or sets `seat.kicked`) | `server/engine/roomManager.js:879-884`, `696-708` | Low | Fixed (`3a86546`) |
| **X3** | security | Medium | Free-Text `judgeAnswer` omits `this.difficulty`, XML delimiters do not neutralize `<`/`>`, and generators pass `systemInstruction = undefined` | `server/gameManager.js:829-833`; `server/geminiClient.js:521-522, 542, 654, 685, 712, 728` | Low | Known — `docs/partygame_tasks.md` (`Parked Ideas` `X4`) |
| **X4** | security | Medium | Unvalidated `optionIndex` in `submitGrabBagPick` interpolated into `querySelector` causes CSS selector injection / client `DOMException` (LAN-only in cloud mode) | `server/gameManager.js:1652-1705`, `public/host/host.js:1989`, `public/player/player.js:1757` | Low | Known — `docs/partygame_tasks.md` (`Parked Ideas` `X2`) |
| **C1** | crash | Medium | Uncaught exceptions in server `setTimeout` callbacks (`syncRoomTimer`, `scheduleBotVotes`) and `channelListeners` lack `try/catch` (downgraded from High in Pass 3: latent gap, no reachable trigger today) | `server/engine/roomManager.js:253-263, 432-434`; `server/engine/demoSandbox.js:88-102`; `server/index.js:8-11` | Low | Fixed (`95648cd`) |
| **C2** | crash | Medium | Missing `if (room.gameState)` guard in `roomManager.startGame()` allows a double-start race that overwrites an active game and burns extra `used_prompts` | `server/engine/roomManager.js:769-796` | Low | Fixed (`c2ab0c3`) |
| **C3** | crash | Medium | `safeSocketOn` in `server/index.js` only catches synchronous throws, ignoring rejected Promises from async handlers (`submitAnswer`, `submitStealAnswer`, `startGame`) | `server/index.js:226-237, 295, 298, 323, 397` | Low | Fixed (`554e905`) |
| **C4** | crash | Medium | Silent `catch {}` blocks swallow errors with zero server-side logging (`rules/70_coding.md` §2) | `server/routes/arcadeRoutes.js:150-152, 232-234, 312-314`; `server/engine/hybridJudge.js:256-258` | Low | Fixed (`236b1f4`) |
| **P1** | perf | Medium | Unconditional timer reset and full-room `O(N)` channel broadcast on reducer no-ops (e.g. losing/locked-out buzzer taps) *(suspected)* | `server/engine/roomManager.js:825-828, 846-849, 911-914`; `public/shared/games/jeopardy.js:459-498` | Low | Fixed (`c0adf0a`) |
| **P2** | perf | Medium | Uncached disk read + synchronous `JSON.parse` / `stripSpicyFromPack` / `JSON.stringify` on every `GET /api/packs/:file` *(suspected)* | `server/routes/arcadeRoutes.js:206-235` | Low | Fixed (`ea27a52`) |
| **P3** | perf | Medium | `O(maxKeys)` full-map sweep runs on every `recordFailure` / `revoke` once map reaches `maxKeys` (`5000`) *(suspected)* | `server/httpSecurity.js:65-79`; `server/auth.js:178-190` | Low | Fixed (`86153e8`) |
| **S1** | structure | Medium | Inverted isomorphic boundary (`public/shared/games/jeopardy.js:12` requires `../../../server/engine/hybridJudge`) + 3× duplicated fuzzy answer judging (downgraded from High in Pass 3: no browser page loads `jeopardy.js` today) | `public/shared/games/jeopardy.js:12, 41-48`; `server/engine/hybridJudge.js:92-109, 148-230`; `server/geminiClient.js:552-595` | Medium | Fixed (`e699dd1`) |
| **S2** | structure | Medium | Duplicated rubber-band lifeline engine with behavioral drift (last-place emergency Phone-a-Friend refill and fallback hint detail differ between `lifelines.js` and `jeopardy.js`; downgraded from High in Pass 3) | `server/engine/lifelines.js:59-70, 249-310`; `public/shared/games/jeopardy.js:215-241, 500-543` | Medium | Fixed (`94d2b39`) |
| **S3** | structure | Medium | Monolithic client controller (`public/arcade/arcade.js`, 938 lines; `wireEvents` 342 lines) hardcodes `isJeopardy` branching across 4 functions (downgraded from High in Pass 3; `roomManager.js` already uses `pluginRegistry`) | `public/arcade/arcade.js:164-194, 385-553, 579-920`; `server/engine/roomManager.js:76-181` | Medium | Skipped — defer until `A4.1` UI refactor to avoid churn |
| **S4** | structure | Medium | Long switch/conditional sprawl in `jeopardy.js` (`applyAction` 269 lines, `projectPrivate` 164 lines) | `public/shared/games/jeopardy.js:376-644, 719-882` | Low | Skipped — defer pure refactor; reducer is 100% green |
| **S5** | structure | Medium | Duplicated countdown renderer (`wyrRenderer.js` vs `buzzerBlitzRenderer.js`) and cross-renderer call in `arcade.js` | `public/arcade/wyrRenderer.js:21-33`; `public/arcade/buzzerBlitzRenderer.js:16-28`; `public/arcade/arcade.js:186-191` | Low | Fixed (`32ebc1f`) |
| **S6** | structure | Medium | Duplicated `buildLeaderboard` sort logic across all 3 isomorphic reducers | `public/shared/games/jeopardy.js:646-655`; `public/shared/games/wouldYouRather.js:248-257`; `public/shared/games/triviaCar.js:137-141` | Low | Fixed (`09d21bd`) |
| **S7** | structure | Medium | Duplicated action dispatch (`applyPlayerAction` / `applyBotAction`) and reconnect/rate-limit boilerplate (`rejoinRoom` / `reclaimHost`) in `roomManager.js` | `server/engine/roomManager.js:683-767, 798-850` | Low | Skipped — defer pure refactor; zero runtime risk |
| **S8** | structure | Medium | 6× repeated `sessionStorage` JSON wrapper helpers in `arcade.js` | `public/arcade/arcade.js:309-369` | Low | Fixed (`e89a150`) |
| **X5** | security | Low | Buzzer Blitz `BUZZ` nonce check is bypassed when `action.nonce` is omitted | `public/shared/games/jeopardy.js:485-486` | Low | Fixed (`879e41f`) |
| **X6** | security | Low | Legacy LAN `HOST_TOKEN` accepted in URL query string and compared with non-constant-time `!==` (disabled in cloud mode) | `server/index.js:140, 200` | Low | Known — `docs/partygame_tasks.md` (`Parked Ideas` `X6`) |
| **X7** | security | Low | Unvalidated `answer` payload in `submitStealAnswer` (LAN-only in cloud mode) | `server/gameManager.js:1634-1645` | Low | Known — `docs/partygame_tasks.md` (`Parked Ideas` `X5`) |
| **X8** | security | Low | Raw upstream LLM HTTP error bodies propagated in thrown errors | `server/geminiClient.js:167-168, 251-252` | Low | Known — `docs/partygame_tasks.md` (`Parked Ideas` `X3`) |
| **C5** | crash | Low | Silent exception swallowing on `.recent-questions.json` read/write in `questionGenerator.js` | `server/questionGenerator.js:147-149, 163` | Low | Fixed (`3439b1d`) |
| **C6** | crash | Low | Missing `state.socket` null guards in `/arcade` click handlers and missing `removeAllListeners()` before `state.socket.disconnect()` on reconnect | `public/arcade/arcade.js:210-215, 738-740, 751-769, 782-796, 823-852` | Low | Fixed (`c765307`) |
| **C7** | crash | Low | Unchecked `await res.json()` on auth form response misreports non-JSON 502/503 HTML as network errors | `public/arcade/arcade.js:603-614` | Low | Fixed (`2856e9a`) |
| **P4** | perf | Low | Microtask `Promise.resolve().then` flushes twice across separate `PUBLIC_STATE` + `MC_STATE`/`PRIVATE_STATE` frames, rebuilding full grid `innerHTML` *(suspected)* | `public/arcade/arcade.js:196-208, 287-306`; `public/arcade/buzzerBlitzRenderer.js:44-82, 225-238` | Low | Skipped — `Promise.resolve().then` coalescing pinned by existing `P5` test |
| **P5** | perf | Low | Permanent `demoSandbox.onChannelEmit` listener keeps `hasObserver = true` on all production rooms *(suspected)* | `server/index.js:176`; `server/engine/roomManager.js:411-435`; `server/engine/demoSandbox.js:108-111` | Low | Skipped — short-circuits immediately (`if (!meta) return;`); negligible at 1–15 rooms |
| **P6** | perf | Low | 250ms countdown interval writes DOM on unchanged seconds and keeps ticking if a player is kicked mid-phase *(suspected)* | `public/arcade/arcade.js:164-194, 260-267`; `public/arcade/wyrRenderer.js:21-33` | Low | Fixed (`df7b6c5`) |
| **P7** | perf | Low | Redundant normalization and eager phonetic-key computation in `hybridJudge.js` *(suspected)* | `server/engine/hybridJudge.js:64-90, 92-109, 128-146, 194` | Low | Fixed (`eb95cb4`) |
| **S9** | structure | Low | Dead/unused Stage 3 `judgeAnswerHybrid` export (0 callers across repo) | `server/engine/hybridJudge.js:232-260, 267` | Low | Skipped — reserved Stage 3 LLM hook (covered by `C4` test) |
| **S10** | structure | Low | Dead/unused `jeopardy.getAudioCue` export (0 callers across repo) | `public/shared/games/jeopardy.js:915-930, 945` | Low | Skipped — reserved for Car Mode audio parity |
| **S11** | structure | Low | Test-only server exports with 0 production callers (`resolveHelperBonuses`, sync `hashPassword`/`verifyPassword`, `recordHostTokens`) | `server/engine/lifelines.js:236-247`; `server/auth.js:65-85`; `server/db.js:209-220, 329` | Low | Skipped — covered by existing unit tests; zero runtime impact |

---

### Detail — High severity only
*None.* All 4 candidate High findings from Pass 2 (`C1`, `S1`, `S2`, `S3`) were independently stress-tested in Pass 3 and downgraded to **Medium** because none produce a demonstrated crash, data loss, exploit, or wrong runtime output today.
