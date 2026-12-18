---
project: partygame
topic:   game-arcade
type:    tasks
status:  active
version: "01"
created: 2026-12-06
updated: 2026-12-18
tool:    antigravity
r_id:    R9
spec:    docs/partygame_spec.md
asana:   unlinked
---

# party_game — Living Ticket Board

## Original Spec Tickets (T#)
- [x] **T1** (`0a9ef87`) — [2026-11-29] | Bug | Fix CRLF line-ending assumptions in `tests/audit_c5_audio_null_ctx.test.js:10` and `tests/playtest_3p_ux_fixes.test.js:15` (hardcoded `\n` string checks fail on Windows CRLF checkouts; normalize with `\r?\n`).
- [x] **T2** (`709c3fe`) — [2026-11-29] | Feature | Speed follow-up: Build offline content-pack generator/validator CLI (`scripts/generate_packs.js`) to bulk-author and pre-verify Trivia, Jeopardy, Would You Rather, CAH/Apples-to-Apples, Taboo, Werewolf, and 221B packs.
- [x] **T3** — [2026-11-29] | Feature | Range #1 (Wave 1 — Lifelines): Implement Mario-Kart rubber-band Hint & Co-op Phone-a-Friend token replenishment for trailing/`family_k5`/`family_5_12` players, awarding a shared helper bonus instead of taxing trailing scores. *(Verified `158/158` tests + smoke playtest; `server/gameManager.js` at `2,382 < 2,400` lines.)*
- [ ] **T4** — [2026-11-29] | Feature | Range #2 (Wave 1 — Car Mode Audio): Implement radio-show `speechSynthesis` pacing for CarPlay/Bluetooth (audio stingers, clear pause before options, hands-free voice cadence).

## Approved Mid-Build Additions (A#)
- [ ] **A1 [ADDED · 2026-12-18]** — Feature | Portfolio Showcase `/demo` route: 1-click split-screen TV + Phone sandbox with 2–3 automated bot opponents (zero login or API key needed) and a collapsible "Under the Hood" live 3-channel state inspector (`publicBoardState`, `privatePlayerState`, `mcControlState`).
- [ ] **A2 [ADDED · 2026-12-18]** — Feature | Wave 1 Visual Polish Pass: prominent TV countdown clock, larger couch-readable player avatars, and richer category/round visual banners & motion across `/arcade` and Wedge Wars TV/phone screens.
- [ ] **A3 [ADDED · 2026-12-18]** — Docs | Press-Kit-First Engineering Case-Study `README.md`: 15-second auto-looping gameplay GIF above the fold, live `/demo` link, Mermaid 3-channel architecture diagram, engineering tradeoffs, and `L5` doc drift cleanup (`Node >=24`, `party_game` paths, 5 difficulty tiers).

## Parked Ideas
- [2026-11-27] | TechDebt | G18 follow-up: Migrate deprecated `@google/generative-ai` SDK to `@google/genai` and run `npm audit --omit=dev` when online (package installs/CVE audit skipped offline).
- [2026-11-27] | Feature | Make the TV game countdown clock larger and more prominent across question, blitz, steal, and Final Wager screens.
- [2026-11-27] | Feature | Increase player avatar sizes on the TV display (lobby, in-game answer indicator row, reveal cards, and scoreboards) for better couch readability.
- [2026-11-27] | Feature | Add richer game-show visual graphics / illustrations (category banners, round-type artwork, animated background motifs, and podium visuals) on TV & phones.
- [2026-11-27] | Bug | Verify and harden consecutive multi-game playtesting for any remaining state/freshness edge cases (initial repeat-question fix shipped in `eb49a4a`: rotating sub-topics, 120-hint memory, live dedup top-up, and `data/.recent-questions.json` persistence).
- [2026-11-29] | Feature | Range #3 (Wave 2 — 221B Baker Street): Implement classroom "jigsaw" split clues where different players/pods receive halves of key clues so teams must negotiate out loud.
- [2026-11-27] | Feature | Live phone reaction emotes during gameplay and reveals (parked from `Range` in `docs/archive/partygame_wedge-wars-upgrade_plan.md:110`; TTS half tracked in `T4`).
- [2026-11-27] | TechDebt | Audit `S1` (structure, Medium): Bidirectional private-member coupling between `FinalWagerController` and `GameManager` (6 `_private` methods + direct state/deadline mutations) (`server/finalWager.js:54-57, 126, 164, 509, 612-614`, `server/gameManager.js:1418-1422`).
- [2026-11-27] | TechDebt | Audit `S2` (structure, Medium): `GameManager` doubles as global lobby/player store while `ImposterManager` directly mutates `gameManager.players` without a shared session registry (`server/imposterManager.js:81, 150-156, 1480-1485`, `server/index.js:141-142, 410-414`).
- [2026-11-27] | TechDebt | Audit `S3` (structure, Medium): Transport layer inspects `gameManager.questions.rounds[currentRound]` directly to route `PLAYER_ANSWER` (structural root cause of `C15`) (`server/index.js:217-231`).
- [2026-11-27] | TechDebt | Audit `S4` (structure, Medium): Monolithic `GameManager` embeds Steal/Switchagories/Grab Bag state machines inline while `roundTypes/*.js` rely on a 7-arg positional `scoreAnswer` signature (`server/gameManager.js:504-873, 1455-1608`, `server/roundTypes/stealRound.js:45`).
- [2026-11-27] | TechDebt | Audit `S5` (structure, Medium): `server/geminiClient.js` mixes 5 responsibilities: OpenAI transport, Gemini transport, Wedge Wars prompts, Imposter prompts, and offline fuzzy/shuffle helpers (`server/geminiClient.js:1-615`).
- [2026-11-27] | TechDebt | Audit `S6` (structure, Medium): Monolithic dual-game client IIFEs (`host.js` 3,352 lines; `player.js` 2,753 lines) and server-only LLM prompt guidance shipped to browsers via `socket-helpers.js` (`public/host/host.js`, `public/player/player.js`, `public/shared/socket-helpers.js:211-252`).
- [2026-11-27] | TechDebt | Audit `S7` (structure, Medium): Exact copy-paste of `normalizeWord`, `levenshtein`, and `fuzzyMatchWord` between `imposterManager.js` and `geminiClient.js` (`server/imposterManager.js:40-76`, `server/geminiClient.js:412-455`).
- [2026-11-27] | TechDebt | Audit `S8` (structure, Medium): Duplicated Free-Text judging pipeline between `gameManager.js` and `finalWager.js`, causing drift (`gameManager.js` omits `difficulty`) (`server/gameManager.js:698-765`, `server/finalWager.js:365-408`).
- [2026-11-27] | TechDebt | Audit `S9` (structure, Medium): Duplicated countdown timers (`host.js` 3× with inconsistent Imposter pause resync; `player.js` 2×) and 4× MC option button builders in `player.js` (`public/host/host.js:513-618, 2047-2073, 2119-2159`, `public/player/player.js:1115-1146, 1440-1469, 1762-1860, 1888-1931, 2273-2298`).
- [2026-11-27] | TechDebt | Audit `S10` (structure, Medium): Parallel live vs reconnect payload builders across every phase of `ImposterManager`, plus duplicated reconnect/timer plumbing across managers (`server/imposterManager.js:400-437, 549-772, 1571-1796`, `server/gameManager.js:97-151, 1386-1449`).
- [2026-11-27] | TechDebt | Audit `S11` (structure, Medium): Live batch path in `generateAllQuestions` is bypassed in production (called only in `testMode` and `G12` test) (`server/questionGenerator.js:235-281`, `server/gameManager.js:380-405`).
- [2026-11-27] | Bug | Audit `X2` (security, Medium): Unvalidated `optionIndex` in `submitGrabBagPick` is broadcast verbatim and interpolated into `querySelector`, causing CSS selector injection / client `DOMException` (`server/gameManager.js:1551-1604`, `public/host/host.js:1973`, `public/player/player.js:1734`).
- [2026-11-27] | Bug | Audit `X4` (security, Medium): Free-Text `judgeAnswer` omits `this.difficulty` (disabling Kids/Family safety policy), XML delimiters lack `<`/`>` neutralization, and question/word generators pass `systemInstruction = undefined` (`server/gameManager.js:745-749`, `server/geminiClient.js:386-405, 504-527, 537-600`).
- [2026-11-27] | Bug | Audit `X5` (security, Medium): Missing type/range validation on `submitStealAnswer` and missing server-side length cap before storing/broadcasting `handleImposterGuess` (`server/gameManager.js:1533-1545`, `server/imposterManager.js:952-998`).
- [2026-11-27] | Bug | Audit `X6` (security, Medium): `HOST_TOKEN` accepted in URL query string, compared with non-constant-time `===`, and inconsistently checked on reconnect (`suppliedToken` vs resolved `token`) (`server/index.js:123-128, 146-156`).
- [2026-11-27] | TechDebt | Audit `P6` (perf, Low — suspected): Synchronous `fs.readFileSync` + `JSON.parse` of `data/triviaBank.json` (~49 KB) on first runtime fallback blocks the Node event loop (`server/questionGenerator.js:10-17`).
- [2026-11-27] | TechDebt | Audit `P7` (perf, Low — suspected): `escapeHTML`/`escapeHtml` creates a detached DOM `<div>` per call inside list-render loops (`public/host/host.js:702-706`, `public/player/player.js:2692-2696`).
- [2026-11-27] | TechDebt | Audit `P8` (perf, Low — suspected): `Confetti._loop()` transforms/draws off-screen particles (`y < -20`) every frame and uses O(n) `splice` mid-loop (`public/host/host.js:317-362`).
- [2026-11-27] | TechDebt | Audit `P9` (perf, Low — suspected): `visualViewport` `resize` re-queries all 17 `.screen` elements and writes inline `style.height` to hidden screens on every keyboard animation frame (`public/player/player.js:2734-2741`).
- [2026-11-27] | TechDebt | Audit `P10` (perf, Low — suspected): `pickFromPool` scans pool 4× re-running regex normalization and deep-clones via `JSON.parse(JSON.stringify(...))` (`server/questionGenerator.js:37-54`).
- [2026-11-27] | TechDebt | Audit `S12` (structure, Low): Repeated utility snippets — category normalization (4×), `wedgeColors` rebuild (3×), Fisher-Yates shuffle (7+ copies) (`server/gameManager.js:1058, 1344, 1640, 1832`, `server/finalWager.js:712, 784`, `public/host/host.js:624`, `public/player/player.js:68`).
- [2026-11-27] | TechDebt | Audit `S13` (structure, Low): Confirmed dead server code — `_getEndgameMessage()`, `createRoundStream().getSync()`, and 3 unused imports (`pickOfflineFinalWagerQuestion`, `ROUND_TYPES`, `CATEGORIES`) (`server/gameManager.js:12, 2048-2050`, `server/questionGenerator.js:8, 200-202`, `server/scoring.js:6`).
- [2026-11-27] | TechDebt | Audit `S14` (structure, Low): Dead player `#playAgainBtn` (permanently hidden/disabled) whose handler emits host-only `EVENTS.RETURN_TO_LOBBY` (`public/player/index.html:357-359`, `public/player/player.js:255, 364-375`, `server/index.js:360-364`).
- [2026-11-27] | TechDebt | Audit `S15` (structure, Low): Dead client branches for unemitted fields (`wedgeUpdates`, `wedgeEarned`, `speedBonus`) and unreachable `inputType`s (`'buzz'`, `'categoryPick'`) (`public/host/host.js:1120-1122, 1277-1289`, `public/player/player.js:1418-1421, 2073-2080`, `public/player/index.html:183-186`).
- [2026-11-27] | TechDebt | Audit `S16` (structure, Low): Legacy/test-only hooks (`setTotalRounds`, `register:host`, `isExternalGameActive` param), write-only client state fields, and 10 unused cached DOM refs (`server/scoring.js:12, 24-26`, `server/index.js:190-193`, `server/gameManager.js:91-95`, `public/host/host.js:90-95`, `public/player/player.js:23, 37, 100-249`).
- [2026-11-27] | Bug | Audit `X3` (security, Low): Raw upstream OpenAI/Gemini HTTP error text passed to `GAME_ERROR` when `allowOfflineFallback` is `false` (`server/geminiClient.js:160-163, 179-181, 230-232`, `server/gameManager.js:421, 465, 1691-1694`).
- [2026-11-27] | Bug | Audit `X7` (security, Low): Prototype-chain lookup on `IMPOSTER_WORD_PACKS[id]` allows keys like `"constructor"` to pass validation and throw `TypeError` (`server/imposterManager.js:191-193`, `server/imposterWords.js:716-718, 728`).
- [2026-11-27] | Bug | Audit `X8` (security, Low): `escapeHTML`/`escapeHtml` leaves `"` and `'` unescaped (latent attribute-injection risk); Express exposes `X-Powered-By` and sets no baseline security headers (`public/host/host.js:702-706`, `public/player/player.js:2692-2696`, `server/index.js:30-35`).
- [2026-12-07] | TechDebt | `L5` doc drift: Update `README.md` (`Node.js >=24.0.0` vs `v18`, `party_game` path vs `cd wedge-wars`, and 5 shipped difficulty levels vs 2) and update `docs/partygame_game-arcade_plan.md:212` root `backlog.md` link to `docs/partygame_tasks.md` / `docs/archive/backlog.md`.
- [2026-12-18] | Feature | Full game identity & trademark-safe naming exercise across the arcade platform and all 7 games (working placeholders: Sherlock's Case Files / The Sherlock File, Out of Context, Don't Say It!, Werewolf's Howl; also rename Wave 1 titles, Daily Double, and Switchagories before public portfolio launch).
