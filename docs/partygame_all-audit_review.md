---
project: partygame
topic:   all-audit
type:    review
status:  active
version: "02"
created: 2026-12-18
updated: 2026-12-20
tool:    antigravity
r_id:    R15
---

# party_game — Full Code Audit (`all` Lenses · v02 at `531771f`)

### Summary
All `268/268` automated tests (`npm test`), `4/4` content packs (`verify_packs.js`), and production dependency checks (`npm audit --omit=dev` → `found 0 vulnerabilities`) pass at commit `531771f` (`A4.1` + `T8`), with **0 High** findings and zero regressions across all `v01` fixes.
Biggest risk: `2` Medium security/state issues in `server/engine/roomManager.js` let a mid-game kicked player rejoin using their unrevoked `reconnectToken` (`X12`) and let a single socket accumulate ghost seats or leak cross-room channel traffic by switching rooms without detaching its previous `socketToRoom` entry (`X13`), alongside `3` Medium crash-hygiene gaps (`C14`–`C16`), `2` suspected perf bottlenecks (`P11`–`P12`), and `4` structural growth smells (`S17`–`S20`).
Recommended first fix: start with **`X12`** (revoke `seat.reconnectToken` + set `seat.kicked = true` on mid-game `KICK_SEAT` — Low risk), followed by **`X13`** and **`C14`–`C16`**.

---

### Coverage
- **Test command & result:** `npm test` (`node --test tests/*.test.js`) → `tests 268 / pass 268 / fail 0` (`12396 ms`); `node scripts/verify_packs.js` → `PASS — 4 pack(s) verified with 0 errors`.
- **Dependency CVE check:** `npm audit --omit=dev` → `found 0 vulnerabilities`.
- **Read fully (32 files across 4 parallel read-only lens subagents):** `docs/partygame_tasks.md`, `docs/partygame_handoff.md`, `docs/partygame_all-audit_review.md`, `server/index.js`, `server/routes/arcadeRoutes.js`, `server/sockets/arcadeSocket.js`, `server/auth.js`, `server/httpSecurity.js`, `server/db.js`, `server/engine/roomManager.js`, `server/engine/demoSandbox.js`, `server/engine/lifelines.js`, `server/engine/wedgeWarsLifelineBridge.js`, `server/geminiClient.js`, `public/shared/arcade-config.js`, `public/shared/arcade-audio.js`, `public/shared/doublejs-theme.css`, `public/shared/games/dontSayIt.js`, `public/shared/games/wouldYouRather.js`, `public/shared/games/triviaCar.js`, `public/arcade/index.html`, `public/arcade/arcade.js`, `public/arcade/dontSayItRenderer.js`, `public/arcade/wyrRenderer.js`, `public/arcade/stageController.js`, `public/arcade/demo.html`, `public/arcade/demo.js`, `public/arcade/demo.css`, `public/arcade/car.html`, `public/arcade/carAudioEngine.js`, `public/arcade/carOfflineRunner.js`, `public/player/lifeline-bar.js`, `public/sw.js`, `Dockerfile`, `.dockerignore`, `docker-entrypoint.sh`, `render.yaml`, `fly.toml`, `.env.example`.
- **Skimmed (targeted checks):** `public/arcade/arcade.css` (lines `1–1600`), `public/shared/socket-helpers.js` (`1–300`), `data/tabooPack.json`, `node_modules/engine.io/build/server.js:530-625`.
- **Skipped:** `.env` (never read per `10_execution.md` §5), `server/imposterManager.js` & `server/imposterWords.js` (frozen per `R20`), legacy LAN-only Wedge Wars files (`server/gameManager.js`, `server/finalWager.js`, `server/questionGenerator.js`, `server/scoring.js`, `server/roundTypes/*`, `public/host/*`, `public/player/player.js` — earlier open items remain tracked in `docs/partygame_tasks.md`), `tests/*` (grepped for callers only).

---

### Findings (v02 — New Open Findings; `0` High, `11` Medium, `13` Low)

| ID | Lens | Severity | Finding | Evidence | Risk if changed | Status |
|---|---|---|---|---|---|---|
| **X12** | security | **Medium** | Mid-game `KICK_SEAT` does not invalidate `seat.reconnectToken` or flag `seat.kicked`, allowing a kicked player to immediately rejoin an active game via `arcade:rejoinRoom` | `server/engine/roomManager.js:667-679, 851-857` | Low | Fixed (`b4c8139`) |
| **X13** | security / crash | **Medium** | `joinRoom`, `rejoinRoom`, `reclaimHost`, and `createRoom` do not detach an existing `socketToRoom` / Socket.IO room membership for `socket.id`, enabling single-socket ghost-seat lobby DoS, host clobber, and cross-room `PUBLIC_STATE`/`PRIVATE_STATE` leaks | `server/engine/roomManager.js:413-418, 611-651, 682-689, 728-735, 886-908` | Low | Fixed (`7338baa`) |
| **C14** | crash | **Medium** | Uncaught synchronous throws inside `syncRoomTimer` and `scheduleBotVotes` `setTimeout` callbacks can terminate the Node.js process (no `try/catch` and no `uncaughtException` handler) | `server/engine/roomManager.js:224-234`; `server/engine/demoSandbox.js:88-102`; `server/index.js:8-11` | Low | Fixed (`0a1dc1d`) |
| **C15** | crash | **Medium** | Express 4 `async` route handlers call `arcadeDb` (`getHostByUsername` / `getAuthenticatedHost`) outside `try/catch`, causing unhandled Promise rejections & hanging HTTP requests on DB errors | `server/routes/arcadeRoutes.js:48, 80, 104, 206, 222, 272, 277` | Low | Fixed (`111d3ae`) |
| **C16** | crash | **Medium** | `RoomManager.startGame` lacks an active-game guard (`if (room.gameState)`) and an empty-item guard (`items.length === 0`), allowing duplicate-click mid-game resets or unhandled throws from `createInitialState` | `server/engine/roomManager.js:740-767`; `public/shared/games/dontSayIt.js:67-69`; `public/shared/games/wouldYouRather.js:60-62` | Low | Fixed (`01874b7`) |
| **P11** | perf | **Medium** | *(suspected)* Uncached disk read, `JSON.parse`, `stripSpicyFromPack`, and JSON re-serialization on every `GET /api/packs/:file` | `server/routes/arcadeRoutes.js:206-235`; `public/sw.js:65-81` | Low | Fixed (`1675c23`) |
| **P12** | perf | **Medium** | *(suspected)* Unbounded duplicate row growth in SQLite `used_prompts` on partial-exhaustion games (e.g., 36-card `tabooPack.json` drawing 30 cards) | `server/engine/roomManager.js:81-90, 268-270`; `server/db.js:92-103, 172-177` | Low | Fixed (`aac9a7f`) |
| **S17** | structure | **Medium** | Monolithic `arcade.js` (`1,007` lines; `wireEvents` 272 lines, `renderHostRoom` 149 lines) scatters hardcoded `gameId === 'dont_say_it'` branches across 6 functions + 13 manual button bindings | `public/arcade/arcade.js:91-105, 190-204, 445-524, 582-592, 613-655, 681-952` | Medium | Fixed (`77124fe`) |
| **S18** | structure | **Medium** | `createRoomManager` (`770`-line closure; `944` lines total) embeds game plugin factories, sync `fs.readFileSync` pack loaders, game-specific constructor params, 4× `spicy_18` checks, and duplicated player/bot action plumbing | `server/engine/roomManager.js:37-47, 102-152, 167, 448-450, 508-535, 593-635, 752-758, 770-822` | Medium | Fixed (`20411a1`) |
| **S19** | structure | **Medium** | `dontSayItRenderer.js` imports sibling `wyrRenderer.js` solely for `renderCountdownBadge`; `arcade.js` calls `WyrRenderer` for generic timer & leaderboard rendering while `carOfflineRunner.js` duplicates leaderboard HTML | `public/arcade/dontSayItRenderer.js:8-19`; `public/arcade/arcade.js:223-224, 484`; `public/arcade/carOfflineRunner.js:372-374` | Low | Fixed (`9141e45`) |
| **S20** | structure / crash | **Medium** | Bare `catch {}` blocks silently swallow errors without logging in `arcadeRoutes.js` (HTTP 500s), `arcade-audio.js`, and `arcade.js` (`rules/70_coding.md` §2) | `server/routes/arcadeRoutes.js:150, 232, 312`; `public/shared/arcade-audio.js:46, 55`; `public/arcade/arcade.js:715, 731, 756, 772` | Low | Fixed (`4973a40`) |
| **X14** | security | **Low** | Revoked `arcade_session` cookies are not re-checked on already-open `/arcade` host sockets for `UPDATE_ROOM_CONFIG`, `START_GAME`, or `HOST_ACTION` | `server/sockets/arcadeSocket.js:45-50, 101-115, 183-189, 204-214`; `server/routes/arcadeRoutes.js:155-164` | Low | Fixed (`01b7679`) |
| **C17** | crash / perf | **Low** | 250ms `countdownInterval` leaks indefinitely when a player is `KICKED` mid-turn (stale `state.privateState.phaseEndsAt`), plus *(suspected)* 4×/sec redundant DOM writes in `renderCountdownBadge` | `public/arcade/arcade.js:190-228, 294-301`; `public/arcade/wyrRenderer.js:21-33`; `public/arcade/demo.js:43-56` | Low | Fixed (`d854533`) |
| **C18** | crash | **Low** | `connectSocket()` in `arcade.js` disconnects old sockets without `removeAllListeners()` or stale-socket guards, and `#logoutBtn` leaves stale host UI if clicked mid-room | `public/arcade/arcade.js:244-249, 283-287, 720-734` | Low | Fixed (`08fb748`) |
| **C19** | crash | **Low** | Unhandled Promise rejection on `cache.put()` in Service Worker `fetch` handler (missing `.catch` & `event.waitUntil`) | `public/sw.js:78-81` | Low | Fixed (`1c3ab11`) |
| **C21** | crash | **Low** | `/demo` `phoneSocket` lacks `connect_error` handling and `reconfigureDemoSession` omits `removeAllListeners()` | `public/arcade/demo.js:244-271, 314-317` | Low | Fixed (`0ba7f28`) |
| **P13** | perf | **Low** | *(suspected)* Global `demoSandbox.onChannelEmit` listener triggers `privateSnapshots` & disconnected-seat projections on all non-demo rooms | `server/index.js:176`; `server/engine/roomManager.js:382-406`; `server/engine/demoSandbox.js:108-139` | Low | Fixed (`1a0bd26`) |
| **P14** | perf | **Low** | *(suspected)* Synchronous `getBoundingClientRect()` and `matchMedia` on every raw `pointermove` event before rAF throttling | `public/arcade/stageController.js:292-314` | Low | Fixed (`07ba908`) |
| **P16** | perf | **Low** | *(suspected)* Permanent `will-change: transform` on full-viewport `.dj-stage-camera` even in `LITE MODE` and `prefers-reduced-motion: reduce` | `public/arcade/arcade.css:1118-1125`; `public/shared/doublejs-theme.css:359-376` | Low | Fixed (`e0c7601`) |
| **P17** | perf | **Low** | *(suspected)* `express.static` serves static assets (including 198 KB `entrance_style_b.webp`) with default `maxAge: 0` | `server/index.js:66` | Low | Fixed (`b178dc3`) |
| **S21** | structure | **Low** | Duplicated utilities (`normalizeTotalRounds`, `parseDemoRounds` clamping `3..8` instead of odd `3,5,7`, `normalizeCode`, `isLoopbackAddress`, 60-line `sessionStorage` wrappers, 250ms countdown loops, `buildLeaderboard`) | `public/shared/games/wouldYouRather.js:25-34`; `public/shared/games/dontSayIt.js:31-40`; `server/engine/demoSandbox.js:24-35`; `public/arcade/arcade.js:344-404` | Low | Fixed (`27d7861`) |
| **S22** | structure | **Low** | Confirmed 0-production-caller exports (`auth.hashPassword`/`verifyPassword`, `LifelineManager.resolveHelperBonuses`, `db.recordHostTokens`, `ArcadeAudio.unlock`), *likely dead* `dontSayIt.getAudioCue` & `projectMc().currentCard`, and unused SW precache entries | `server/auth.js:65-85`; `server/engine/lifelines.js:236-247`; `server/db.js:209-220`; `public/shared/arcade-audio.js:95-97`; `public/sw.js:17, 20` | Low | Fixed (`1610ca2`) |
| **S23** | structure | **Low** | Long functions & repeated return-object boilerplate in `dontSayIt.projectPrivate` (`129` lines) and `dontSayIt.applyAction` (`98` lines) | `public/shared/games/dontSayIt.js:259-356, 426-554` | Low | Fixed (`e1953e6`) |
| **S24** | structure | **Low** | Duplicated `/join/:code` route regex across 3 call sites | `public/arcade/arcade.js:257, 955`; `public/arcade/stageController.js:75` | Low | Fixed (`e4f733d`) |

### Detail — High severity only
*None (`0` High findings in v02).*

---

## Historical Record — v01 Audit (`2026-12-18` at `8b38dac`, all non-legacy items Fixed)

### Summary (v01)
All `166/166` automated tests pass at commit `8b38dac` (`T1`–`T4` + `A1`–`A3`), and core SQLite parameterization, `/api/packs/:file` path allowlisting, WebSocket origin enforcement, and unrevealed vote privacy hold up cleanly.
Biggest risk: `7` verified **High** issues in the newly shipped cloud/arcade & `/demo` layer allow a single unauthenticated client to crash the Node.js process (`C1`), escalate guest actions to host controls or impersonate bots (`X2`), exhaust all `25` room slots via leaked `/demo` rooms (`C2`) + spoofable `X-Forwarded-For` rate limits (`X4`), register uninvited cloud hosts if `HOST_INVITE_CODE` is unset (`X5`), or bake `.env`/`arcade.sqlite` into local Docker/Fly builds (`X1`).
Recommended first fix: start with **`C1`** (guard `/arcade` Socket.IO handlers and primitive coercions against synchronous throws — Low risk), then **`X2`** and **`C2`** before deploying publicly.

---

### Coverage
- **Test command & result:** `npm test` (`node --test tests/*.test.js`) → `tests 166 / pass 166 / fail 0` (`4669 ms`).
- **Dependency CVE check:** `npm audit --omit=dev` could not reach `registry.npmjs.org` in the offline sandbox (`getaddrinfo ENOTFOUND`); CVE status of installed packages (`express@4.22.2`, `socket.io@4.8.3`, `@google/generative-ai@0.24.1`, `dotenv@16.6.1`, `qrcode@1.5.4`) is **Unverified**.
- **Read fully (32 files):** `server/index.js`, `server/db.js`, `server/auth.js`, `server/engine/roomManager.js`, `server/engine/demoSandbox.js`, `server/engine/lifelines.js`, `server/gameManager.js`, `server/finalWager.js`, `server/questionGenerator.js`, `server/scoring.js`, `public/shared/arcade-config.js`, `public/shared/socket-helpers.js`, `public/shared/common.css`, `public/shared/visual-polish.css`, `public/shared/games/wouldYouRather.js`, `public/shared/games/triviaCar.js`, `public/arcade/index.html`, `public/arcade/arcade.js`, `public/arcade/arcade.css`, `public/arcade/demo.html`, `public/arcade/demo.js`, `public/arcade/demo.css`, `public/arcade/car.html`, `public/arcade/carAudioEngine.js`, `public/arcade/carOfflineRunner.js`, `public/player/lifeline-bar.js`, `public/player/index.html`, `public/sw.js`, `public/manifest.json`, `scripts/generate_packs.js`, `scripts/verify_packs.js`, `Dockerfile`, `render.yaml`, `fly.toml`, `package.json`, `.gitignore`, `.env.example`, `docs/partygame_tasks.md`, `data/wouldYouRatherPack.json`.
- **Skimmed (targeted line checks):** `public/host/host.js` (timer classes, `escapeHTML`, `handleForceSkip`), `public/player/player.js` (`__wwPlayerSocket`, `escapeHtml`), `node_modules/socket.io/dist/{client,socket,typed-events}.js`, `node_modules/engine.io/build/server.js`, `package-lock.json`.
- **Skipped:** `.env` (never read per `10_execution.md` §5), `server/imposterManager.js` & `server/imposterWords.js` (frozen per Locked Decision `R20`), `server/geminiClient.js`, `server/roundTypes/*.js`, `server/testQuestions.js`, `scripts/smoke_playtest.js`, `tests/*.test.js` (grepped for callers only). Earlier legacy audit findings in unread files remain tracked in `docs/partygame_tasks.md`.

---

### Findings

| ID | Lens | Severity | Finding | Evidence | Risk if changed | Status |
|---|---|---|---|---|---|---|
| **C1** | crash | **High** | Uncaught synchronous throws in `/arcade` Socket.IO handlers crash the Node.js process on object-to-primitive payloads (`{ toString: null, valueOf: null }`) | `server/index.js:8-11, 387-530`; `server/engine/roomManager.js:323, 336`; `server/engine/demoSandbox.js:120` | Low | Fixed (`52627cd`) |
| **C2** | crash / perf / security | **High** | Orphaned `/demo` rooms leak `roomManager.rooms` slots for 2 hours & exhaust `MAX_ROOMS = 25` server-wide; external joiners also overwrite `meta.humanSeatId` | `server/engine/demoSandbox.js:29-32, 150-163`; `server/engine/roomManager.js:28-29, 250-253, 516-533`; `server/index.js:474-476` | Low | Fixed (`17fcfde`) |
| **C3** | crash | **High** | Async Free-Text `revealAnswer` race on last question of a round bypasses `questionEpoch` and crashes Node in `setTimeout` when Host force-skips (`KeyN`) | `server/gameManager.js:582-593, 771-849, 1025-1028, 1114-1199, 1229-1234`; `public/host/host.js:2480-2507` | Low | Fixed (`78fae49`) |
| **X1** | security | **High** | Missing `.dockerignore` bakes local `.env` and `data/arcade.sqlite` into Docker/Fly images via `COPY . .`, and container runs as `root` *(Render Git deploys mitigated by `.gitignore`)* | `Dockerfile:1-8` (no `.dockerignore` in repo root; `.env` & `data/arcade.sqlite` present on disk) | Low | Fixed (`a89bcd8`) |
| **X2** | security | **High** | Host-action privilege escalation & unauthenticated bot impersonation in `roomManager.applyPlayerAction` (forwards `REVEAL_NOW`/`NEXT_ROUND`/`END_GAME`; `isBot` branch allows external sockets) | `server/engine/roomManager.js:463-489`; `server/index.js:501-512`; `public/shared/games/wouldYouRather.js:199-233` | Low | Fixed (`dbb7325`) |
| **X4** | security / perf / crash | **High** | `X-Forwarded-For` leftmost-IP trust bypasses Socket.IO rate limiters (`joinRateLimiter`, `demoRateLimiter`) behind `TRUST_PROXY=1` and grows `hits` Maps unboundedly | `server/auth.js:127-175`; `server/index.js:443, 454` | Low | Fixed (`d76b3b5`) |
| **X5** | security | **High** | `HOST_INVITE_CODE` fails open in cloud mode (`fly.toml` sets `TRUST_PROXY=1` without invite code) and `.env.example` placeholder `SESSION_SECRET` is accepted verbatim | `server/auth.js:28-33, 41-47`; `server/index.js:239-273`; `fly.toml:1-18`; `.env.example:4-5` | Low | Fixed (`450058f`) |
| **C4** | crash / perf | Medium | `carAudioEngine.speakOneSegment` Promise hangs indefinitely on cancelled/dropped utterances (no timeout/cancel resolve) & `requestWakeLock` leaks sentinels on `GAME_OVER` | `public/arcade/carAudioEngine.js:95-128, 146-152, 191-208`; `public/arcade/carOfflineRunner.js:177-184, 366-376` | Low | Fixed (`80e7601`) |
| **C5** | crash | Medium | `/demo` client `.on('connect')` reconnect/restart race leaks sockets, creates duplicate `"You"` seats, and hangs silently on `{ ok: false }` | `public/arcade/demo.js:194-253` | Low | Fixed (`d083592`) |
| **C6** | crash / security | Medium | Mid-game `arcade:joinRoom` permits late joiners into active games, trapping them in unresponsive `INPUT` buttons (`!isValidSeat`) | `server/engine/roomManager.js:321-405`; `public/shared/games/wouldYouRather.js:186-187` | Low | Fixed (`0a20da2`) |
| **C7** | crash | Medium | Null-element `TypeError` & prototype lookup in `scripts/verify_packs.js`; unguarded `JSON.parse`, null LLM payload, missing key guard on explicit `--provider`, and no fetch timeout in `scripts/generate_packs.js` | `scripts/verify_packs.js:285-316, 331-364, 381-403, 479-517, 533, 551-557`; `scripts/generate_packs.js:146-151, 173-193, 274, 317-362` | Low | Fixed (`743b218`) |
| **C8** | crash | Medium | Unhandled Promise rejections in `/arcade` logout & profile `fetch` handlers | `public/arcade/arcade.js:482-515` | Low | Fixed (`2fcbd39`) |
| **C9** | crash | Medium | Wedge Wars `lifeline-bar.js` desyncs on mid-game reconnect/disconnect (wallet not re-emitted; stale helper click locks Phone-a-Friend) & hints allowed post-answer | `public/player/lifeline-bar.js:17, 87-123, 160-170`; `server/gameManager.js:147-186, 264-267`; `server/engine/lifelines.js:167-170, 314-357` | Low | Fixed (`7ae7dac`) |
| **X6** | security | Medium | Unrate-limited room-code enumeration oracles on `arcade:rejoinRoom` (non-constant-time `reconnectToken` `!==`) and `GET /api/rooms/:code/qr` | `server/index.js:366-382, 480-491`; `server/engine/roomManager.js:407-415` | Low | Fixed (`e9e13a3`) |
| **X7** | security | Medium | Two-way `spicy_18` age-gate bypasses: post-join lobby upgrade ignores `confirmed18Plus`, unauthenticated `/api/packs/wouldYouRatherPack.json` caches `spicy_18` on youth devices, and latent unfiltered fallback in `carOfflineRunner.js:303` | `server/engine/roomManager.js:303-315`; `public/shared/arcade-config.js:202-206`; `server/index.js:334-345`; `public/sw.js:21`; `public/arcade/carOfflineRunner.js:298-304` | Medium | Fixed (`c2afbe4`) |
| **P2** | perf | Medium | *(suspected)* Synchronous `crypto.scryptSync` stalls the Node.js event loop on Host register/login | `server/auth.js:49-68`; `server/index.js:260, 282` | Low | Fixed (`a1f977b`) |
| **P4** | perf | Medium | *(suspected)* Redundant state projection, per-socket `PUBLIC_STATE` serialization, and unconditional `JSON.stringify` on every channel emit | `server/engine/roomManager.js:141-157, 185-201, 211-247`; `server/engine/demoSandbox.js:71-103`; `public/shared/games/wouldYouRather.js:283-301` | Medium | Fixed (`cd72c4c`) |
| **P5** | perf | Medium | *(suspected)* Back-to-back channel events cause 2× full DOM re-renders per transition on `/arcade` & `/demo`, plus hidden inspector `JSON.stringify` churn | `public/arcade/arcade.js:206-227, 257-371`; `public/arcade/demo.js:167-192, 211-236` | Low | Fixed (`26e1c7b`) |
| **S1** | structure | Medium | God entry-point (`server/index.js`, 865 lines, 7 responsibilities) and circular late-binding closure between `roomManager` and `demoSandbox` | `server/index.js:1-865, 204-217` | Medium | Fixed (`e407258`) |
| **S2** | structure | Medium | Tight coupling, Feature Envy, and direct `helper.score` mutation inside `LifelineManager` | `server/engine/lifelines.js:15, 191-225, 313-371`; `server/gameManager.js:1111-1112` | Medium | Fixed (`5d73407`) |
| **S3** | structure | Medium | Duplicated Would You Rather TV & Phone renderers across `arcade.js` and `demo.js` | `public/arcade/arcade.js:257-442`; `public/arcade/demo.js:36-165` | Low | Fixed (`5a928db`) |
| **S4** | structure | Medium | Hardcoded single-game logic behind speculative multi-game registries in `roomManager.js` and `carOfflineRunner.js` | `server/engine/roomManager.js:32-40, 56, 79-127, 271, 447-458`; `public/arcade/carOfflineRunner.js:195-270, 296-323` | Medium | Fixed (`dee133a`) |
| **S5** | structure | Medium | Dead urgent countdown CSS selectors (`.timer-circle.urgent` / `.warning` never match `.timer-urgent` toggled by `host.js`) | `public/shared/visual-polish.css:59-64, 226-229`; `public/host/host.js:536` | Low | Fixed (`60ea83b`) |
| **S6** | structure | Medium | Global `window.__wwPlayerSocket` unbounded polling, inline `style.cssText`, and unwired lifeline payload fields (`eliminatedOptionIndex`, `helperBonuses`) | `public/player/lifeline-bar.js:9-14, 25-54, 146-153`; `server/engine/lifelines.js:326`; `server/gameManager.js:989` | Low | Fixed (`7499368`) |
| **S7** | structure | Medium | Duplicated pack catalogs, 9× repeated ID-check boilerplate, and duplicated Gemini/OpenAI HTTP transport in `scripts/` | `scripts/generate_packs.js:26-71, 316-362`; `scripts/verify_packs.js:22-29, 79-487, 522-530` | Low | Fixed (`54f59fb`) |
| **X2-L** | security / crash | Medium | Unvalidated `optionIndex` in `submitGrabBagPick` broadcast verbatim into client `querySelector` | `server/gameManager.js:1648-1695` | Low | Known — `docs/partygame_tasks.md` (`X2`) |
| **X4-L** | security | Medium | Free-Text `geminiClient.judgeAnswer` call still omits `this.difficulty` (3 args instead of 4) | `server/gameManager.js:826-830` | Low | Known — `docs/partygame_tasks.md` (`X4`) |
| **X5-L** | security / crash | Medium | Missing type/range validation on `submitStealAnswer` (`Imposter` half frozen per `R20`) | `server/gameManager.js:1630-1642` | Low | Known — `docs/partygame_tasks.md` (`X5`) |
| **X6-L** | security | Medium | `HOST_TOKEN` still accepted in URL query string and `registerHostSocket` compares `suppliedToken !== HOST_TOKEN` non-constant-time *(constant-time helper added in `isAuthorizedHostSocket`)* | `server/index.js:161, 545` | Low | Known — `docs/partygame_tasks.md` (`X6`) |
| **S3-L** | structure | Medium | Transport layer inspects `gameManager.questions.rounds[currentRound]` directly to route `PLAYER_ANSWER` | `server/index.js:610-624` | Low | Known — `docs/partygame_tasks.md` (`S3`) |
| **S6-L** | structure | Medium | Server-only `DIFFICULTY_LEVELS[].promptDescription` LLM guidance shipped to browsers via `socket-helpers.js` | `public/shared/socket-helpers.js:216-257` | Low | Known — `docs/partygame_tasks.md` (`S6`) |
| **C11** | crash | Low | `gracefulShutdown` closes SQLite before `server.close()` drains in-flight requests/sockets | `server/index.js:852-863` | Low | Fixed (`06ed1f1`) |
| **C12** | crash | Low | Pause/Resume drops phase timer permanently when paused at `timerRemaining === 0` | `server/gameManager.js:1482-1492, 1505-1537` | Low | Fixed (`1b6194a`) |
| **X8** | security | Low | CSP hardening gaps (`connect-src ws: wss:`, missing `base-uri 'none'`, `form-action 'self'`, `object-src 'none'`) | `server/auth.js:193-196` | Low | Fixed (`3d6ded2`) |
| **X9** | security | Low | Internal container IP disclosed on `/api/server-info` in cloud mode & raw SQLite `err.message` passthrough | `server/index.js:133-141, 270-272, 318-320, 361-363` | Low | Fixed (`9d62547`) |
| **X10** | security | Low | `GEMINI_API_KEY` transmitted in URL query string instead of `x-goog-api-key` header in pack generator CLI | `scripts/generate_packs.js:328` | Low | Fixed (`24e39d4`) |
| **X11** | security | Low | Stateless `arcade_session` cookies cannot be revoked on logout & already-open `/arcade` sockets cache `hostUser` | `server/index.js:296-299, 388-399`; `server/auth.js:70-96` | Low | Fixed (`600d5dd`) |
| **P6** | perf | Low | *(suspected)* Unbatched SQLite autocommit loop in `db.markPromptsUsed` | `server/db.js:211-217` | Low | Fixed (`a199d86`) |
| **P7** | perf | Low | *(suspected)* Uncached QR PNG regeneration on `/api/rooms/:code/qr` & blocking `fs.existsSync` on `/api/packs/:file` | `server/index.js:334-345, 366-382` | Low | Fixed (`c0e300c`) |
| **P8** | perf | Low | *(suspected)* Sequential `flushSyncQueue` retries all queued offline games even after first `401` or offline error | `public/arcade/carOfflineRunner.js:111-143` | Low | Fixed (`cda0c1a`) |
| **P9** | perf | Low | *(suspected)* Stacked large GPU blurs (`blur(95px)` under `backdrop-filter: blur(24px)`) & layout-animating `width` transition on `.meter-fill` | `public/arcade/arcade.css:13-44, 690-695`; `public/shared/common.css:100-114` | Low | Fixed (`0cf57e7`) |
| **P10** | perf | Low | *(suspected)* Service Worker runs Cache Storage lookups on dynamic `/api/*` GETs and caches arbitrary `/arcade?*` query permutations | `public/sw.js:42-60` | Low | Fixed (`cc5dc55`) |
| **S8** | structure | Low | Dead/unused exports & fields: unused imports (`roomManager.js:15-17`), unused `ARCADE_EVENTS`/`ARCADE_GAMES`, never-set `room.timer`/`seat.isHostController`, zero-caller endpoints & unused `profiles` stat columns *(likely dead)* | `public/shared/arcade-config.js:124-168`; `server/engine/roomManager.js:15-17, 73, 232, 275, 381`; `public/shared/games/wouldYouRather.js:72, 174`; `server/db.js:60-62` | Low | Fixed (`5aefaaa`) |
| **S9** | structure | Low | Duplicated `getSocketById` & Fisher-Yates shuffle, raw demo event strings, and redundant `sanitizeTier` check | `server/engine/roomManager.js:42-51, 203-209`; `server/engine/demoSandbox.js:16-17, 34-38`; `public/arcade/demo.js:222, 225`; `server/index.js:307-309` | Low | Fixed (`e925a1e`) |
| **S10** | structure | Low | Silent exception swallowing (`catch { ... }`) and dropped non-401 sync failures (`rules/70_coding.md` §2) | `public/arcade/carAudioEngine.js:53, 90, 123, 150, 198, 205`; `public/arcade/carOfflineRunner.js:86, 115, 130-136, 141, 159`; `public/arcade/arcade.js:152, 233, 240, 254`; `server/index.js:853` | Low | Fixed (`5cce41d`) |
| **S11** | structure | Low | Mixed responsibilities in `server/auth.js` & speculative SW precache of unshipped `jeopardyPack.json` | `server/auth.js:1-235`; `public/sw.js:23` | Low | Fixed (`ed49bc2`) |
| **X8-L** | security | Low | Legacy `escapeHTML`/`escapeHtml` in Wedge Wars clients still leaves `"` and `'` unescaped *(Express headers & Arcade `escapeHtml` fixed)* | `public/host/host.js:708-712`; `public/player/player.js:2712-2716` | Low | Fixed (`7b1609b`) — was `docs/partygame_tasks.md` (`X8`) |
| **G18-L** | security | Low | Deprecated `@google/generative-ai@0.24.1` SDK; `npm audit --omit=dev` unverified offline | `package.json:17`; `package-lock.json:19` | Medium | Fixed (`6c82bcb`) — was `docs/partygame_tasks.md` (`G18`) |
| **P6-L** | perf | Low | *(suspected)* Synchronous `fs.readFileSync` + `JSON.parse` of `data/triviaBank.json` on first fallback | `server/questionGenerator.js:10-17` | Low | Fixed (`daad00a`) — was `docs/partygame_tasks.md` (`P6`) |
| **P10-L** | perf | Low | *(suspected)* `pickFromPool` scans pool 4× with repeated regex normalization and `JSON.parse(JSON.stringify(...))` cloning | `server/questionGenerator.js:145-162` | Low | Fixed (`9dd688b`) — was `docs/partygame_tasks.md` (`P10`) |
| **S16-L** | structure | Low | Legacy `register:host` socket fallback remains wired | `server/index.js:583-586` | Low | Fixed (`74a9247`) — was `docs/partygame_tasks.md` (`S16`) |

---

### Detail — High severity only

#### C1 — Uncaught synchronous throws in `/arcade` Socket.IO handlers crash the Node.js server
- **Evidence:**
  ```js
  // server/engine/roomManager.js:323, 336
  const code = String(roomCode || '').trim().toUpperCase();
  const cleanName = String(name || '').trim().slice(0, 20);
  // server/engine/demoSandbox.js:120
  totalRounds: Math.max(3, Math.min(8, Number(totalRounds) || 5)),
  ```
  - Pass 3 Verifier confirmed `node_modules/socket.io/dist/socket.js:689-704` dispatches `socket.on` listeners via `process.nextTick(() => super.emitUntyped.apply(this, event))` with no `try/catch`, and `server/index.js` has no `uncaughtException` handler (`0` matches).
  - Verifier repro output: `H1: {"h1JoinErr":"TypeError: Cannot convert object to primitive value","h1DemoErr":"TypeError: Cannot convert object to primitive value"}`
- **Why it matters:** Any unauthenticated `/arcade` client sending valid JSON `{ "roomCode": { "toString": null, "valueOf": null } }` or `{ "totalRounds": { "toString": null, "valueOf": null } }` terminates the entire Node.js server for every active room.
- **Fix plan:**
  - *What changes:* Add a small safe wrapper helper (`safeOn(socket, event, handler)`) around all `/arcade` Socket.IO handlers in `server/index.js` that catches synchronous throws, logs them, and replies `{ ok: false, code: 'INVALID_PAYLOAD', error: 'Invalid request payload.' }`; replace bare `String(x)` / `Number(x)` coercions on untrusted inputs in `roomManager.js` and `demoSandbox.js` with `typeof x === 'string'` / `typeof x === 'number'` checks.
  - *What must not change:* Existing valid payload formats, ack shapes, and root `/` Wedge Wars / Imposter handlers.
  - *Verification:* Add a unit test passing `{ toString: null, valueOf: null }` to `joinRoom`, `rejoinRoom`, `createDemoSession`, and `/arcade` socket handlers asserting clean `{ ok: false }` error returns with zero thrown exceptions, then run `npm test`.

#### C2 — Orphaned `/demo` rooms leak `roomManager.rooms` slots for 2 hours & exhaust `MAX_ROOMS = 25`
- **Evidence:**
  ```js
  // server/engine/demoSandbox.js:29-32, 157-163
  function cleanupDemoRoom(roomCode) {
    clearRoomTimers(roomCode);
    demoRooms.delete(roomCode);
  }
  function handleHostDisconnect(socketId) {
    for (const [code, meta] of demoRooms.entries()) {
      if (meta.hostSocketId === socketId) cleanupDemoRoom(code);
    }
  }
  ```
  - Pass 3 Verifier confirmed `rooms.delete(code)` exists only inside `pruneExpiredRooms()` (`ROOM_TTL_MS = 2h`) at `server/engine/roomManager.js:74`.
  - Verifier repro output: `H2: {"roomCode":"KVES","beforeCount":1,"afterCount":1,"stillInRoomManager":true,"stillInDemoSandbox":false}`
- **Why it matters:** Every `/demo` load, `↻ New Room` click, or Mode/Topology toggle permanently consumes 1 of the server's 25 global room slots for 2 hours. After 25 demo visits/toggles, both `/demo` and authenticated Host `/arcade` room creation fail server-wide with `MAX_ROOMS_REACHED`. Additionally, `server/index.js:474-476` lets any external joiner overwrite `meta.humanSeatId`.
- **Fix plan:**
  - *What changes:* Add `deleteRoom(roomCode)` to `server/engine/roomManager.js` (clearing timers, `rooms`, and associated `socketToRoom` entries); call `roomManager.deleteRoom(roomCode)` inside `demoSandbox.cleanupDemoRoom(code)`; enforce a separate demo room cap + short idle TTL (e.g. `10` min); bind `humanSeatId` only once per demo room (reject extra external joiners on `isDemo` rooms).
  - *What must not change:* Authenticated non-demo room TTL (`2h`) and reconnect semantics.
  - *Verification:* Extend `tests/arcade_a1_demo_sandbox_inspector.test.js` to assert `rm.roomCount() === 0` after `handleHostDisconnect`, and reject a second external joiner on a demo room; run `npm test`.

#### C3 — Async Free-Text `revealAnswer` race on last question bypasses `questionEpoch` and crashes Node
- **Evidence:**
  ```js
  // server/gameManager.js:582-593
  startQuestion() {
    const roundData = this.questions.rounds[this.currentRound];
    const roundModule = roundTypeModules[roundData.roundType];
    ...
    if (this.currentQuestionIndex >= questions.length) {
      this.endRound();
      return; // returns BEFORE this.questionEpoch++ on line 593!
    }
    this.state = GAME_STATES.QUESTION_ACTIVE;
    this.questionEpoch++;
  ```
  - Pass 3 Verifier confirmed `public/host/host.js:2480-2507` omits `'question'` from `skipStateMap` (so Host pressing `KeyN` during LLM judging emits `HOST_ADVANCE` with `fromState = undefined`), `endRound()` never bumps `questionEpoch`, and `revealAnswer()` schedules a `10s` `setTimeout` that crashes inside `startQuestion()` when `rounds[currentRound]` is `undefined` or `null`.
  - Verifier repro output: `H3: {"stateWhileAwaiting":"answerReveal","epochBeforeAdvance":1,"stateAfterAdvance":"roundResults","epochAfterAdvance":1,"roundAfterAdvance":1,"timerScheduledAfterEndRound":true,"h3TimerErr":"TypeError: Cannot read properties of undefined (reading 'roundType')"}`
- **Why it matters:** Pressing `N` (force-skip) while Gemini is judging the final Free-Text question of a round triggers an uncaught `TypeError` 10 seconds later inside `setTimeout`, crashing the Node.js server mid-game.
- **Fix plan:**
  - *What changes:* Increment `this.questionEpoch++` at the start of `endRound()` (1 line in `server/gameManager.js`, keeping `< 2,400` lines), guard `startQuestion()` when `!roundData`, and verify `this.state === GAME_STATES.ANSWER_REVEAL` right after `await Promise.all(...)` in `revealAnswer()`.
  - *What must not change:* Free-Text scoring, override flow, or Final Wager transitions (`server/gameManager.js` stays `< 2,400` lines).
  - *Verification:* Add a regression test simulating Host `advance()` during async Free-Text `judgeAnswer` on the last question of a 1-round game asserting no stale reveal, no timer crash, and clean `ROUND_RESULTS` state; run `npm test`.

#### X1 — Missing `.dockerignore` bakes `.env` & `data/arcade.sqlite` into Docker/Fly images; container runs as `root`
- **Evidence:**
  ```dockerfile
  # Dockerfile:1-8 (no .dockerignore exists; .env and data/arcade.sqlite exist on disk)
  FROM node:24-slim
  WORKDIR /app
  COPY package*.json ./
  RUN npm ci --omit=dev
  COPY . .
  ENV NODE_ENV=production PORT=3000 DATA_DIR=/data
  EXPOSE 3000
  CMD ["node", "server/index.js"]
  ```
  - Pass 3 Verifier confirmed `Get-ChildItem -Force .` has no `.dockerignore`, `.env` (`69 B`) and `data/arcade.sqlite` (`40,960 B`) exist in the workspace, and `server/index.js:5` actively loads `/app/.env`. *(Render Git builds do not upload `.gitignore`d files, but `fly deploy` and documented local `docker build` do.)*
- **Why it matters:** Running `docker build` or `fly deploy` bakes live API keys, `SESSION_SECRET`, `HOST_INVITE_CODE`, and SQLite scrypt password hashes into container image layers running as UID `0` (`root`).
- **Fix plan:**
  - *What changes:* Add `.dockerignore` excluding `.env`, `.env.*`, `*.env`, `*.sqlite*`, `data/.recent-questions.json`, `node_modules`, `.git`, `scratch`, `docs`, and `tests`; update `Dockerfile` to create `/data` owned by `node:node` and set `USER node`.
  - *What must not change:* Container port `3000`, `DATA_DIR=/data`, and `render.yaml` / `fly.toml` mount paths.
  - *Verification:* Add a contract test in `tests/arcade_slice1_rooms_auth_agegate.test.js` verifying `.dockerignore` excludes `.env` and `*.sqlite*` and `Dockerfile` specifies `USER node`; run `npm test`.

#### X2 — Host-action privilege escalation & unauthenticated bot impersonation in `roomManager.applyPlayerAction`
- **Evidence:**
  ```js
  // server/engine/roomManager.js:472-486
  if (room.topology === 'pass_around' && room.hostSocketId === socketId && seatIdOverride) {
    actingSeatId = seatIdOverride;
  } else if (mapping && mapping.role === 'player' && mapping.roomCode === code) {
    actingSeatId = mapping.seatId;
  } else if (seatIdOverride && room.seats.has(seatIdOverride) && room.seats.get(seatIdOverride).isBot) {
    actingSeatId = seatIdOverride;
  }
  ...
  room.gameState = reducer.applyAction(room.gameState, Object.assign({}, action, { seatId: actingSeatId }));
  ```
  - Pass 3 Verifier repro output: `H5: {"phaseBefore":"PROMPT_VOTE","unseatedBotOk":true,"botVote":"B","privEscOk":true,"phaseAfter":"GAME_OVER"}`
- **Why it matters:** Any seated guest can emit `arcade:playerAction` with `REVEAL_NOW`, `NEXT_ROUND`, or `END_GAME` to seize Host controls, and any unauthenticated socket knowing a room code + public bot `seatId` can impersonate bots or end the game.
- **Fix plan:**
  - *What changes:* Allowlist player-permitted action types (`PLAYER_ACTIONS = new Set(['VOTE'])`) inside `applyPlayerAction` (rejecting host actions with `FORBIDDEN`), and require `!socketId` (or a dedicated internal `applyBotAction` not wired to Socket.IO) for bot moves.
  - *What must not change:* Host `arcade:hostAction` controls, `pass_around` host voting, and automated `demoSandbox` bot voting.
  - *Verification:* Add unit tests in `tests/arcade_slice1_rooms_auth_agegate.test.js` proving (a) a seated player emitting `END_GAME`/`REVEAL_NOW` via `applyPlayerAction` returns `{ ok: false, code: 'FORBIDDEN' }`, and (b) an external socket passing a bot `seatId` returns `{ ok: false, code: 'FORBIDDEN' }`; run `npm test`.

#### X4 — `X-Forwarded-For` leftmost-IP trust bypasses Socket.IO rate limiters & leaks memory unboundedly
- **Evidence:**
  ```js
  // server/auth.js:161-168
  function getClientIp(reqOrSocket) {
    if (!reqOrSocket) return 'unknown';
    if (reqOrSocket.ip) return String(reqOrSocket.ip);
    const headers = (reqOrSocket.headers || (reqOrSocket.handshake && reqOrSocket.handshake.headers) || {});
    if (isCloudMode() && headers['x-forwarded-for']) {
      return String(headers['x-forwarded-for']).split(',')[0].trim();
    }
  ```
  - Pass 3 Verifier confirmed Socket.IO v4 sockets never set `socket.ip` (`0` matches in `socket.io/dist/socket.js`), so `demoRateLimiter` (`server/index.js:443`) and `joinRateLimiter` (`server/index.js:454`) trust the client-spoofable leftmost IP in `X-Forwarded-For`, while `hits` Map never evicts unqueried keys. *(Express HTTP `req.ip` on `/api/auth/*` IS properly resolved via `app.set('trust proxy', 1)`.)*
  - Verifier repro output: `H6: {"resolvedIp":"spoofed-1","hitsMapSize":3}`
- **Why it matters:** An attacker sending a random `X-Forwarded-For` header on each WebSocket handshake bypasses both `joinRateLimiter` (enabling 4-letter room brute-force) and `demoRateLimiter` (amplifying `C2` room exhaustion) while growing `hits` Maps unboundedly.
- **Fix plan:**
  - *What changes:* In `server/auth.js:getClientIp`, when `isCloudMode()` is true, prefer trusted platform headers (`fly-client-ip`) or take the rightmost hop matching `TRUST_PROXY` count (`parts[parts.length - hops]`) instead of `parts[0]`; add bounded size + periodic expired-key sweep (`maxKeys = 5000`) to `createRateLimiter`.
  - *What must not change:* Express `req.ip` handling and LAN local-address fallback.
  - *Verification:* Add unit tests in `tests/arcade_slice1_rooms_auth_agegate.test.js` passing `X-Forwarded-For: "1.1.1.1, 203.0.113.9"` in cloud mode asserting resolved IP is `203.0.113.9` and verifying `createRateLimiter` evicts stale keys; run `npm test`.

#### X5 — `HOST_INVITE_CODE` fails open in cloud mode & `.env.example` placeholder `SESSION_SECRET` is accepted
- **Evidence:**
  ```js
  // server/auth.js:28-33, 41-47
  function getSessionSecret(env = process.env, fallbackSecret) {
    if (env.SESSION_SECRET && String(env.SESSION_SECRET).trim().length >= 16) {
      return String(env.SESSION_SECRET).trim();
    }
    return fallbackSecret;
  }
  function verifyInviteCode(supplied, expected) {
    const exp = String(expected || '').trim();
    if (!exp) return true; // Local LAN convenience when HOST_INVITE_CODE is unset
  ```
  - Pass 3 Verifier confirmed `fly.toml:1-18` sets `TRUST_PROXY = "1"` with no `HOST_INVITE_CODE`, allowing anonymous internet users to register Host accounts, and `.env.example:4` (`change_me_in_production_32_chars`) is accepted as a valid `SESSION_SECRET`.
  - Verifier repro output: `H7: {"cloudMode":true,"inviteOpenWhenUnset":true,"placeholderAccepted":"change_me_in_production_32_chars"}`
- **Why it matters:** Any cloud deploy missing `HOST_INVITE_CODE` allows anyone on the internet to create Host accounts and write to `arcade.sqlite`, and leaving the `.env.example` `SESSION_SECRET` lets anyone forge valid `HMAC-SHA256` Host session cookies.
- **Fix plan:**
  - *What changes:* Pass `{ cloudMode: auth.isCloudMode() }` into `verifyInviteCode` so unset `HOST_INVITE_CODE` fails **closed** (`false` / `503`) in cloud mode while staying optional on LAN; reject known placeholder strings (`change_me_in_production_32_chars`) in `getSessionSecret` (falling back to a random ephemeral secret with a loud startup warning in LAN, or throwing on boot in cloud mode).
  - *What must not change:* Local LAN registration convenience when `isCloudMode() === false`.
  - *Verification:* Add unit tests in `tests/arcade_slice1_rooms_auth_agegate.test.js` verifying `verifyInviteCode('', '', { cloudMode: true }) === false` and `getSessionSecret({ SESSION_SECRET: 'change_me_in_production_32_chars' }, 'fallback') === 'fallback'`; run `npm test`.
