---
project: partygame
topic:   post-t7-all-audit
type:    review
status:  active
version: "01"
created: 2026-12-20
updated: 2026-12-20
tool:    antigravity
r_id:    R2
---

# party_game — Full Code Audit (`all` Lenses · Post-`T7`)

### Summary
All `261/261` automated tests (`npm test`) and `4/4` content packs (`scripts/verify_packs.js`) pass at commit `0246085`, and the cloud-exposed `/arcade` layer plus newly shipped `T7` (`Out of Context`) have **zero verified High findings** across crash, performance, structure, and security.
Biggest risk: `2` verified **High** issues remain in the legacy LAN-only Wedge Wars engine (both previously recorded in `docs/partygame_tasks.md`) — unvalidated `optionIndex` in `submitGrabBagPick` crashes TV/player clients via `querySelector` (`C13`), and Free-Text `judgeAnswer` omits `this.difficulty`, silently disabling strict Kids/Family LLM safety (`X12`).
Recommended first fix: start with **`C13`** (validate integer `optionIndex` bounds in `server/gameManager.js:1652` and guard `host.js:1989` / `player.js:1757` — Low risk), then **`X12`** (`server/gameManager.js:829` + `server/geminiClient.js:520-728`) and **`P11`** (`public/arcade/oocRenderer.js:147-178`).

---

### Coverage
- **Test command & result:** `npm test` (`node --test tests/*.test.js`) → `tests 261 / pass 261 / fail 0` (`12684 ms`); `node scripts/verify_packs.js` → `PASS — 4 pack(s) verified with 0 errors` (`fillInBlankPack.json: 118 items`).
- **Evidence tools:**
  - `npm audit --omit=dev` → blocked offline (`getaddrinfo ENOTFOUND registry.npmjs.org`); CVE status of the 4 runtime deps (`dotenv ^16.4.7`, `express ^4.21.2`, `qrcode ^1.5.4`, `socket.io ^4.8.1`) is **Unverified**.
  - Linters / type checkers → none installed (`0` `devDependencies`).
  - Micro-benchmark (`P12`) → `data/jeopardyPack.json` × 200 reqs: `251.15 ms` (`1.256 ms/req`) uncached vs `0.0109 ms` cached.
  - SQLite query plan → `idx_used_prompts_host_game` confirmed index-backed (`SEARCH ... USING INDEX`, zero temp B-tree).
  - Hardcoded secret scan (`AIza`, `sk-`, `BEGIN PRIVATE KEY`, `ghp_`, `xoxb-`) → `0` matches across `server/`, `public/arcade/`, `public/shared/`, `scripts/`.
- **Read fully (32 files):** `package.json`, `Dockerfile`, `render.yaml`, `.env.example`, `.gitignore`, `.dockerignore`, `docker-entrypoint.sh`, `server/index.js`, `server/db.js`, `server/auth.js`, `server/httpSecurity.js`, `server/routes/arcadeRoutes.js`, `server/sockets/arcadeSocket.js`, `server/engine/roomManager.js`, `server/engine/demoSandbox.js`, `server/engine/lifelines.js`, `server/engine/wedgeWarsLifelineBridge.js`, `server/gameManager.js`, `server/finalWager.js`, `server/questionGenerator.js`, `server/geminiClient.js`, `server/scoring.js`, `server/roundTypes/{standardRound,freeTextRound,closeCallRound,grabBagRound,stealRound}.js`, `public/shared/arcade-config.js`, `public/shared/socket-helpers.js`, `public/shared/games/{outOfContext,wouldYouRather,triviaCar}.js`, `public/arcade/{index.html,demo.html,arcade.js,oocRenderer.js,wyrRenderer.js,demo.js,carAudioEngine.js,carOfflineRunner.js}`, `public/player/lifeline-bar.js`, `public/sw.js`.
- **Skimmed (targeted ranges + grep):** `public/host/host.js`, `public/player/player.js`, `server/imposterManager.js` (frozen per `R20`; targeted security checks only), `data/fillInBlankPack.json`.
- **Skipped:** `.env` (never read per `10_execution.md` §5), `server/imposterWords.js`, `server/roundTypes/{blitzRound,switchagoriesRound}.js`, `server/testQuestions.js`, `scripts/*.js` (covered in prior audit), `tests/*.test.js` (grepped for dead-code callers only).
- **Resolved since prior audit:** Legacy `X8` (`escapeHTML`/`escapeHtml` quote escaping + `x-powered-by` / security headers) is now fixed on disk (`public/host/host.js:708-715`, `public/player/player.js:2715-2722`, `server/index.js:41, 47`).

---

### Findings

*(IDs continue past the prior `docs/partygame_all-audit_review.md` ranges so no ID is ever reused: `C13+`, `P11+`, `S12+`, `X12+`.)*

| ID | Lens | Severity | Finding | Evidence | Risk if changed | Status |
|---|---|---|---|---|---|---|
| **C13** | crash / security | **High** | Unvalidated `optionIndex` in `submitGrabBagPick` is broadcast verbatim into `querySelector`, crashing Host TV & Player handlers with `DOMException` *(LAN-only in cloud mode)* | `server/gameManager.js:1652-1705`; `public/host/host.js:1989`; `public/player/player.js:1757` | Low | Fixed (`ac7e940`) |
| **X12** | security / structure | **High** | Duplicated Free-Text `judgeAnswer` call omits `this.difficulty` (disabling strict Kids/Family safety policy), XML delimiters lack `<`/`>` neutralization, and generators pass `systemInstruction = undefined` *(LAN-only live LLM)* | `server/gameManager.js:829-833` vs `server/finalWager.js:443-448`; `server/geminiClient.js:520-542, 652-728` | Low | Fixed (`3566baa`) |
| **C14** | crash | Medium | `safeSocketOn` only catches sync throws and timer callbacks fire-and-forget `async revealAnswer()` / `async reveal()` without `.catch()` *(mitigated by global `unhandledRejection` + internal `try/catch`)* | `server/index.js:226-237, 295, 323, 336, 397`; `server/gameManager.js:1626-1631, 1867-1871, 1929-1931`; `server/finalWager.js:306-308, 367, 583, 609` | Low | Fixed (`db83f40`) |
| **C15** | crash | Medium | Unvalidated `settings.totalRounds` in `GameManager.startGame` allows huge/`Infinity` loop in `_shuffleRoundTypes` *(trusted LAN host only)* | `server/gameManager.js:399, 421, 1747-1753`; `server/index.js:381-399` | Low | Fixed (`a533e61`) |
| **C16** | crash | Medium | Missing null guard on `roundData` in `GameManager.startRound` when `roundStream` is null | `server/gameManager.js:523-560` | Low | Fixed (`93595ab`) |
| **C17** | crash | Medium | Silent exception swallowing (`catch {}` / `.catch(() => {})`) in REST routes, history persistence, and Final Wager LLM judge fallback (`rules/70_coding.md` §2) | `server/routes/arcadeRoutes.js:150-152, 232-234, 312-314`; `server/questionGenerator.js:147-149, 163`; `server/finalWager.js:457-466` | Low | Fixed (`1ba623d`) |
| **P11** | perf | Medium | *(suspected)* `OocRenderer.renderOocPhone` tears down and rebuilds `#oocPlayerCardList.innerHTML` on every room broadcast and every card tap | `server/engine/roomManager.js:424-436`; `public/arcade/arcade.js:303-315, 825-839`; `public/arcade/oocRenderer.js:147-154, 171-178` | Low | Fixed (`4056b99`) |
| **P12** | perf | Medium | *(measured: `1.256 ms/req` vs `0.0109 ms` cached)* `GET /api/packs/:file` re-reads disk, parses JSON, strips `spicy_18`, and re-serializes on every request | `server/routes/arcadeRoutes.js:206-235`; `public/sw.js:62-81` | Low | Fixed (`bad834a`) |
| **S12** | structure | Medium | Duplicated age-gated pack selection across Arcade plugins (`createWouldYouRatherPlugin` inlines `filterAgeGatedPool` & fallback/unseen reset from `createOutOfContextPlugin`) inside 770-line `createRoomManager` | `server/engine/roomManager.js:59-195, 210-979` | Medium | Fixed (`4ec2868`) |
| **S13** | structure | Medium | Growing `gameId === 'out_of_context'` conditional sprawl across 5 places in `arcade.js`, plus monolithic legacy `host.js` (2,954 lines), `player.js` (2,407 lines), `gameManager.js` (2,386 lines) | `public/arcade/arcade.js:89, 203, 432, 455, 533-536`; `public/host/host.js`; `public/player/player.js`; `server/gameManager.js` | Medium | Fixed (`209f159`, `/arcade` registry; legacy files tracked in `docs/partygame_tasks.md`) |
| **S14** | structure | Medium | Bidirectional private-member coupling (`this.gm._*` across 22 sites + direct `this.gm.state` mutations) between `FinalWagerController` and `GameManager` | `server/finalWager.js:62-63, 77, 165-168, 279, 380, 566-608, 1032-1043` | High | Known — `docs/partygame_tasks.md` (`S1`) |
| **S15** | structure | Medium | Transport layer inspects `gameManager.questions.rounds[currentRound]` directly to route `PLAYER_ANSWER` | `server/index.js:286-300` | Medium | Known — `docs/partygame_tasks.md` (`S3`) |
| **S16** | structure | Medium | `server/geminiClient.js` mixes 5 responsibilities + 6-arg positional transport calls; `server/roundTypes/*.js` use 7-arg positional `scoreAnswer`; server-only LLM `promptDescription` shipped to browsers | `server/geminiClient.js:101, 209, 369-741`; `server/roundTypes/stealRound.js:45`; `public/shared/socket-helpers.js:216-257` | Medium | Known — `docs/partygame_tasks.md` (`S4`, `S5`, `S6`) |
| **X13** | security | Medium | Missing type/range validation on `submitStealAnswer` and missing length cap on `handleImposterGuess` *(LAN-only; Imposter half frozen per `R20`)* | `server/gameManager.js:1634-1646`; `server/imposterManager.js:977, 1005-1008` | Low | Known — `docs/partygame_tasks.md` (`X5`) |
| **X14** | security | Medium | Legacy `HOST_TOKEN` accepted in URL query string, compared non-constant-time (`!==`) at reconnect check, and checks raw `suppliedToken` instead of resolved `token` *(LAN-only)* | `server/index.js:139-141, 200, 257` | Low | Known — `docs/partygame_tasks.md` (`X6`) |
| **X15** | security | Low | Already-connected `/arcade` Host WebSocket retains room control (`UPDATE_ROOM_CONFIG`, `START_GAME`, `HOST_ACTION`) after `POST /api/auth/logout` revokes its session cookie | `server/routes/arcadeRoutes.js:155-164`; `server/sockets/arcadeSocket.js:45-50, 101-115, 183-189, 204-214` | Low | Fixed (`540806e`) |
| **X16** | security | Low | Raw upstream OpenAI/Gemini HTTP error text emitted to all clients via `GAME_ERROR` when `allowOfflineFallback` is `false` | `server/geminiClient.js:166-169, 250-253`; `server/gameManager.js:496` | Low | Known — `docs/partygame_tasks.md` (`X3`) |
| **X17** | security | Low | Prototype-chain lookup on `IMPOSTER_WORD_PACKS[id]` *(LAN-only; frozen per `R20`)* | `server/imposterManager.js:204-205` | Low | Known — `docs/partygame_tasks.md` (`X7`) |
| **C18** | crash | Low | `AbortSignal` listener leak on retry backoff in `geminiClient.callWithRetry` and uncancelled backoff sleep in `callOpenAIWithRetry` | `server/geminiClient.js:190, 274-279` | Low | Fixed (`e189675`) |
| **C19** | crash | Low | `RoomManager.joinRoom` / `rejoinRoom` / `reclaimHost` overwrite `socketToRoom` without detaching prior room membership on the same socket | `server/engine/roomManager.js:680-683, 731-732, 777-778` | Low | Fixed (`dfaf42e`) |
| **P13** | perf | Low | *(suspected)* Lazy-only `pruneExpiredRooms()` retains expired rooms in memory during idle periods and skews `/api/health` room count | `server/engine/roomManager.js:296-303, 453, 592`; `server/routes/arcadeRoutes.js:60-67` | Low | Fixed (`2bfaf35`) |
| **P14** | perf | Low | *(suspected)* Global `demoSandbox.onChannelEmit` forces `hasObserver = true` on all non-demo rooms, allocating unused `privateSnapshots` | `server/index.js:176`; `server/engine/roomManager.js:425-449`; `server/engine/demoSandbox.js:108-110` | Low | Fixed (`b4d2843`) |
| **P15** | perf | Low | *(suspected)* Unbounded duplicate row accumulation in SQLite `used_prompts` when packs are not fully exhausted | `server/db.js:92-98, 290-313`; `server/engine/roomManager.js:89-96, 151-158` | Low | Fixed (`72c72a2`) |
| **P16** | perf | Low | *(suspected)* 4 Hz countdown loops write `el.textContent` and toggle classes even when the displayed second has not changed | `public/arcade/arcade.js:194-208`; `public/arcade/demo.js:43-55`; `public/arcade/wyrRenderer.js:21-33` | Low | Fixed (`d7e11db`) |
| **S17** | structure | Low | Dead / test-only code & mutable module-global state (`CATEGORIES` unused in `scoring.js:6`; `setTotalRounds`/`activeTotalRounds` in `scoring.js:12,24-26`; `resolveHelperBonuses` in `lifelines.js:236-247`; `recordHostTokens` in `db.js:209-220`; sync `hashPassword`/`verifyPassword` in `auth.js:65-85`; `generateAllQuestions` live path in `questionGenerator.js:455`) *(likely dead in prod)* | `server/scoring.js:6, 12, 24-26`; `server/engine/lifelines.js:236-247`; `server/db.js:209-220`; `server/auth.js:65-85`; `server/questionGenerator.js:455` | Low | Fixed (`c9c6a55`, dead `CATEGORIES` removed; remaining test-compat exports kept) |
| **S18** | structure | Low | Duplicated reducer & client utilities (`buildLeaderboard` ×3, `computeDeadline` ×2, `showToast` ×3) | `public/shared/games/{outOfContext.js:30,497,wouldYouRather.js:24,248,triviaCar.js:137}`; `public/arcade/{arcade.js:41,carOfflineRunner.js:27}`; `public/player/lifeline-bar.js:74` | Low | Fixed (`f15b165`) |

---

### Detail — High severity only

#### C13 — Unvalidated `optionIndex` in `submitGrabBagPick` crashes Host TV & Player clients via `querySelector`
- **Evidence:**
  ```js
  // server/gameManager.js:1652-1700
  submitGrabBagPick(playerId, optionIndex) {
    ...
    if (pickedIndices.has(optionIndex)) return; // already picked
    ...
    this.io.emit(EVENTS.GAME_GRAB_BAG_PICK, { ..., optionIndex, ... });
  }
  // public/host/host.js:1989
  const tile = document.querySelector('.grab-bag-tile[data-index="' + data.optionIndex + '"]');
  // public/player/player.js:1757
  var btn = dom.answerArea.querySelector('.grab-bag-btn[data-index="' + data.optionIndex + '"]');
  ```
- **Why it matters:** On LAN Wedge Wars, any player whose turn it is in Grab Bag can send a non-integer string containing `"` over `PLAYER_ANSWER`. The server broadcasts `optionIndex` verbatim, throwing an uncaught `DOMException` in `querySelector` on the Host TV and every connected player's browser, aborting scoreboard and UI updates for that pick.
- **Fix plan:**
  - *What changes:* Validate `Number.isInteger(optionIndex) && optionIndex >= 0 && optionIndex < questionData.allOptions.length` at the top of `submitGrabBagPick` (`server/gameManager.js:1652`), and guard `Number.isInteger(data.optionIndex)` before `querySelector` in `public/host/host.js:1989` and `public/player/player.js:1757`.
  - *What must not change:* Grab Bag turn rotation, scoring, elimination rules, and valid integer index behavior.
  - *Verification:* Write a regression test sending `{ answer: '"]' }` to `submitGrabBagPick` and verifying no `GAME_GRAB_BAG_PICK` is emitted; run `npm test`.

#### X12 — Free-Text `judgeAnswer` omits `this.difficulty`, disabling strict Kids/Family safety policy
- **Evidence:**
  ```js
  // server/gameManager.js:829-833 (omits 4th arg `difficulty`)
  const judgment = await geminiClient.judgeAnswer(
    questionData.question,
    questionData.answer,
    rawAnswer
  );
  // server/finalWager.js:443-448 (passes `this.gm.difficulty || 'Standard'`)
  ```
  In `server/geminiClient.js:25-46, 120-123`, `difficulty === undefined` falls back to `'standard'`, downgrading Gemini `safetySettings` from `BLOCK_LOW_AND_ABOVE` to `BLOCK_MEDIUM_AND_ABOVE` and dropping the OpenAI family-safety system prompt while broadcasting `judgment.explanation` to TV and phones. Untrusted `<player_answer>` / `<topic>` fields at `geminiClient.js:521-522, 654, 685, 728` also lack `<`/`>` neutralization, and `generateQuestions` (`:542`) / `generateImposterWords` (`:712`) pass `systemInstruction = undefined`.
- **Why it matters:** Silently weakens child-safety filtering on untrusted Free-Text answers in Kids/Family LAN Wedge Wars rounds and widens prompt-injection surface on custom topics.
- **Fix plan:**
  - *What changes:* Extract a shared `judgeFreeTextAnswer` helper (or pass `this.difficulty` at `server/gameManager.js:833`), escape `<`/`>` inside XML-delimited untrusted inputs in `server/geminiClient.js`, and pass static rules via `systemInstruction` in `generateQuestions`.
  - *What must not change:* Existing offline `fuzzyMatchAnswer` fallback, JSON response schema, and `server/imposterManager.js` (frozen per `R20`).
  - *Verification:* Add unit tests verifying `judgeAnswer` receives `this.difficulty` from `GameManager.revealAnswer()` and `<`/`>` are neutralized in prompt payloads; run `npm test`.
