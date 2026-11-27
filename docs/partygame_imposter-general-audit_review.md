---
project: partygame
topic:   imposter-general-audit
type:    review
status:  active
version: "02"
created: 2026-11-27
updated: 2026-11-27
tool:    antigravity
---

# General Code Audit — `party_game` (Imposter Feature)

### Summary
- **Overall state:** The Imposter implementation on `feature/imposter` is cleanly separated from Wedge Wars, passes `node --check` on all 8 modified/added JS files, and passes all 67 existing `main` tests (`node --test tests/*.test.js`), but has 4 High-severity bugs in async race handling, host-event state guards, mid-round disconnects, and multi-category Gemini word generation.
- **Biggest risk:** Unprotected `await` boundaries in `handleImposterGuess()` and `startGame()`, plus unguarded `startDiscussion()`/`startVoting()`/`startClues()` entry points, can double-score/skip rounds, resurrect ghost games after returning to Lobby, or crash the Node server with a `TypeError` on `this.roundWord.category`.
- **Recommended first fix:** Start with **G1** (epoch/in-flight guards around async Gemini calls in `handleImposterGuess` and `startGame`) and **G2** (state/null guards on Imposter host handlers and cross-game start checks).

---

### Coverage
- **Read fully:**
  - Server: `server/imposterManager.js` (lines 1–1321), `server/imposterWords.js`, `server/index.js` (lines 1–394), `server/geminiClient.js` (lines 1–329), `server/gameManager.js` (lines 55–160; lobby/addPlayer integration)
  - Public: `public/shared/socket-helpers.js` (lines 1–205), `public/host/host.js` (Imposter state, listeners, renderers, lobby controls, keyboard shortcuts: lines 15–75, 475–525, 1245–1785, 1870–2278), `public/player/player.js` (Imposter state, DOM, listeners, handlers: lines 9–140, 250–595, 1340–1790)
  - Project/Meta: `backlog.md`, `docs/partygame_handoff.md`, `docs/partygame_artifacts_index.md`, `docs/partygame_general-audit_review.md` (lines 1–120), `package.json`
- **Skimmed:** `public/host/index.html`, `public/host/host.css`, `public/player/index.html`, `public/player/player.css` (reviewed during merge/integration).
- **Skipped:** `.env` (not present / secrets excluded), `node_modules/`, Wedge Wars round modules (`server/roundTypes/*`, `server/questionGenerator.js`, `server/scoring.js` — outside `imposter` scope and covered by `docs/partygame_general-audit_review.md`).
- **Architecture & Data Flow (Pass 1 Map):**
  - *Entry & routing:* `server/index.js` shares `gameManager.players` and `gameManager.hostSocket` with `ImposterManager` (`server/imposterManager.js`), routing lobby selection (`host:selectGame`), `host:startGame`, `host:pause`/`resume`, `host:advance`, `lobby:return`, and all `imposter:*` socket events.
  - *Core Imposter flow:* Host selects `imposter` in lobby → configures 3-tile summary + `Imposter rules` modal (`Fixed`/`Random`/`Chaos`/`Custom`, toggles) + unlocked 22-standard / 4-family / Custom `Categories` modal → `startGame()` loads words via manual custom words → `geminiClient.generateImposterWords()` → `imposterWords.pickBuiltInWords()` → `ROLE_REVEAL` (private per-socket roles + tap-to-peek cards) → `CLUES` (1–3 spoken cycles per word) → synchronized zero-tell `INTERMISSION` (co-imposters send max 1 private whisper; Crew submits identical local note) → `DISCUSSION` → `VOTING` → `VOTE_REVEAL` → optional `IMPOSTER_GUESS` (fuzzy match + optional `geminiClient.judgeImposterGuess()`) → `ROUND_RESULTS` (with Host override) → `GAME_OVER`.
- **Test suite & tools run:**
  - `node --test tests/*.test.js`: **67/67 passed** (`0 failed`, `298.77ms`) — covers Wedge Wars G1–G24 only (no checked-in Imposter tests).
  - `node --check` on all 8 Imposter-touched `.js` files: **8/8 OK**.
  - `git grep` dead-code caller scan: confirmed 0 callers for `getLobbyPlayersPayload` and `IMPOSTER_EVENTS.HOST_START_DISCUSSION` (client side).
  - `npm audit --omit=dev`: **5 production vulnerabilities** (1 critical: `proxy-addr`; 3 high: `body-parser`, `engine.io`, `socket.io-parser`; 1 moderate: `qs`).
  - `eslint`, `knip`, `semgrep`: **not installed** in environment. Browser profiler/devtools not run (perf items marked **suspected**).

---

### Findings

| ID | Lens | Severity | Finding | Evidence | Risk if changed | Status |
|---|---|---|---|---|---|---|
| G1 | crash | High | Unprotected `await` in `handleImposterGuess()` and `startGame()` allows duplicate `finishRound()` calls (double-scoring & word-skipping) or ghost rounds after `returnToLobby()` during Gemini latency | `server/imposterManager.js:208-244, 880-928` | Medium | Fixed (33db896) |
| G2 | crash | High | Missing state/null guards on `startDiscussion()`, `startVoting()`, `startClues()`, and `HOST_START_GAME` allow `TypeError` crash on `this.roundWord.category` when `IDLE`, concurrent Wedge Wars + Imposter execution, and `"CLUE ROUND 3 OF 2"` display overflow | `server/index.js:269-280, 323-362`; `server/imposterManager.js:456-476, 651-674, 680-709` | Low | Fixed (f73a6ed) |
| G3 | crash | High | Mid-round disconnect bugs: sole Imposter disconnecting turns Fixed/Random round into `"Chaos: Zero Imposters!"`; filtering `turnOrder` without decrementing `currentSpeakerIndex` skips the next speaker; votes targeting the disconnected player are silently lost | `server/imposterManager.js:745-749, 829-834, 1217-1255` | Medium | Fixed (e255de5) |
| G4 | crash / security | High | Multi-category Gemini prompt passes literal `"2 Categories"` instead of selected category names, and omits `'Family'` difficulty to `generateImposterWords()`, keeping safety thresholds at `BLOCK_MEDIUM_AND_ABOVE` instead of `BLOCK_LOW_AND_ABOVE` | `server/imposterManager.js:263-273, 298-306`; `server/geminiClient.js:10-22, 258-297` | Low | Fixed (5a643cf) |
| G5 | security | Medium | `VOTE_REVEAL` broadcasts `voteBreakdown[].votedForImposter` via `io.emit` to all phones before the round ends, leaking any uncaught 2nd Imposter during last-chance guess | `server/imposterManager.js:750-758, 809-818` | Low | Fixed (6e366e3) |
| G6 | crash | Medium | Pause/Resume breaks phone countdown bars in Imposter: `handleResume()` omits `remainingSeconds`, `startVisualTimerOnly()` never records `timerEndTime`, and phone `GAME_RESUMED` only resumes on `'question'` screen | `server/imposterManager.js:1173-1194`; `public/player/player.js:561-574, 1384-1408` | Low | Fixed (45416fa) |
| G7 | security | Medium | Unescaped emoji fields (`c.emoji`, `w.fromEmoji`, `data.categoryEmoji`) interpolated into `innerHTML` in `player.js` (defense-in-depth gap vs G9); `npm audit --omit=dev` reports 5 production CVEs (1 critical `proxy-addr`, 3 high, 1 moderate) | `public/player/player.js:1435, 1489, 1560, 1626`; `npm audit --omit=dev` | Low | Fixed (ec56fea) — `player.js` escaped; `npm audit` CVEs awaiting `npm audit fix` (`backlog.md:11`) |
| G8 | structure | Medium | Zero checked-in Imposter tests under `tests/` (`npm test` only exercises Wedge Wars); Categories modal `Clear` button stays hidden when only a custom topic/words input is set | `package.json:9`; `public/host/host.js:2020-2028, 2114-2130` | Low | Fixed (a91cf54) |
| G9 | structure | Low | Dead code & unwired event: `getLobbyPlayersPayload()` has 0 callers; `IMPOSTER_EVENTS.HOST_START_DISCUSSION` has 0 client emitters; `LOBBY_GAME_SELECTED` emits even when `addPlayer()` rejects a join | `server/index.js:141-146, 194-197, 333-336`; `public/shared/socket-helpers.js:68` | Low | Fixed (69fe764) |
| G10 | perf | Low | `this.usedWords` Set grows unboundedly over server lifetime (**suspected** minor memory growth across long uptime) | `server/imposterManager.js:107, 334` | Low | Fixed (2d2e03a) |

---

### Detail — High severity only

#### G1 — Unprotected `await` races in `handleImposterGuess()` and `startGame()`
- **Evidence:**
  - `server/imposterManager.js:880-913`:
    ```js
    async handleImposterGuess(playerId, rawGuess) {
      if (this.state !== IMPOSTER_STATES.IMPOSTER_GUESS) return;
      if (playerId !== this.caughtImposterId) return;

      this._clearTimer();
      ...
      if (!correct && guess.length > 0 && process.env.GEMINI_API_KEY) {
        try {
          const verdict = await Promise.race([
            geminiClient.judgeImposterGuess(this.roundWord.word, guess),
            new Promise((_, reject) => setTimeout(() => reject(new Error('Judge timeout')), 4500)),
          ]);
      ...
      this.finishRound(correct ? 'imposterSteal' : 'crewWin');
    }
    ```
  - `server/imposterManager.js:234-243`:
    ```js
    try {
      this.words = await this._prepareWords(this.settings.wordsPerGame);
      this.startRound();
      return true;
    } catch (err) { ... }
    ```
- **Why it matters:** While `handleImposterGuess()` is suspended up to 4.5s awaiting Gemini, `this.state` remains `IMPOSTER_GUESS`. A duplicate `imposter:playerGuess` socket event passes the guard and invokes `finishRound()` twice (double-awarding round points and incrementing `this.currentRound` twice, skipping a word). Likewise, if the Host presses `SPACE`/`N` to skip or `Esc` to return to Lobby during either `await`, the resolving Promise still calls `finishRound()` or `startRound()` on stale/reset state.
- **Fix plan:**
  - *What changes:* Add a monotonic `this.sessionEpoch` (incremented in `startGame`, `startRound`, `advance`, and `returnToLobby`) plus a `this.guessJudgingInFlight` boolean flag set synchronously before `await` in `handleImposterGuess()` and cleared in `finally` / `returnToLobby()`. After every `await`, abort immediately if `epoch !== this.sessionEpoch` or state no longer matches (`LOADING` / `IMPOSTER_GUESS`).
  - *What must not change:* Fuzzy matching, 4.5s Gemini timeout fallback, and Host `overrideGuessVerdict()` behavior.
  - *How it will be checked:* Add a `tests/imposter.test.js` unit test mocking a slow `judgeImposterGuess` (50ms) and firing (a) two concurrent `handleImposterGuess` calls — asserting `finishRound` runs once and `currentRound` increments by 1 — and (b) `returnToLobby()` mid-`await` — asserting state stays `IDLE` and zero `ROUND_RESULTS` emit after resolution.

#### G2 — Missing state/null guards on Imposter host handlers and cross-game start
- **Evidence:**
  - `server/index.js:269-280`:
    ```js
    if (gameType === 'imposter') {
      imposterManager.startGame(cfg);
    }
    ```
    (Does not verify `gameManager.state === GAME_STATES.LOBBY`.)
  - `server/index.js:333-346` directly calls `imposterManager.startDiscussion()`, `imposterManager.startClues(true)`, and `imposterManager.startVoting()`.
  - `server/imposterManager.js:651-665`:
    ```js
    startDiscussion() {
      this._clearTimer();
      this.state = IMPOSTER_STATES.DISCUSSION;
      ...
      category: this.settings.showCategory ? this.roundWord.category : null,
    ```
    (`this.roundWord` is `null` when `IDLE`, throwing an uncaught `TypeError` inside Socket.IO's `process.nextTick` dispatch.)
  - `server/imposterManager.js:456-461`: `startClues(true)` increments `this.clueCycle++` without bumping `this.settings.clueRoundsPerWord` (or capping display), producing `"CLUE ROUND 3 OF 2"` when `+1 Clue Round` is clicked from `DISCUSSION`.
- **Why it matters:** A stale or out-of-order host event while `IDLE` crashes the entire Node process (same mechanism as Wedge Wars G2), starting Imposter while Wedge Wars is active runs both games simultaneously, and `+1 Clue Round` shows broken round totals (`3 of 2`).
- **Fix plan:**
  - *What changes:* Guard `startClues(true)` to require `state === DISCUSSION` (and bump `this.effectiveClueRounds` or `this.settings.clueRoundsPerWord = Math.max(this.settings.clueRoundsPerWord, this.clueCycle)`), guard `startDiscussion()` to require `state === CLUES || state === INTERMISSION`, guard `startVoting()` to require `state === DISCUSSION || state === CLUES`, and check `this.roundWord` before dereferencing. In `server/index.js`, reject starting Imposter if `gameManager.state !== GAME_STATES.LOBBY && gameManager.state !== GAME_STATES.GAME_OVER`.
  - *What must not change:* Normal progression through `ROLE_REVEAL → CLUES → INTERMISSION → DISCUSSION → VOTING`.
  - *How it will be checked:* Add a test calling every `IMPOSTER_EVENTS.HOST_*` handler while `IDLE` (asserting zero throws and state remains `IDLE`), plus clicking `+1 Clue Round` from `DISCUSSION` (asserting `clueCycle <= clueRoundsPerWord` in emitted `CLUE_TURN`).

#### G3 — Mid-round disconnect bugs (sole Imposter, speaker skip, orphaned votes)
- **Evidence:**
  - `server/imposterManager.js:1217-1255`:
    ```js
    this.votes.delete(playerId);
    this.imposterIds.delete(playerId);
    this.turnOrder = this.turnOrder.filter((id) => id !== playerId);
    ...
    } else if (this.state === IMPOSTER_STATES.CLUES) {
      if (this.currentSpeakerIndex >= this.turnOrder.length) {
        ...
      } else {
        this._emitClueTurn();
      }
    }
    ```
  - `server/imposterManager.js:829-834`: `if (this.imposterIds.size === 0) return 'chaosNoImposters';`
- **Why it matters:**
  1. If the sole Imposter drops mid-round in Fixed/Random mode, `imposterIds.delete(playerId)` empties the set; the round continues normally and then wrongly announces `"Chaos: Zero Imposters!"` at voting end instead of ending the round or declaring the Imposter fled.
  2. If a player earlier in `turnOrder` (`removedIdx < currentSpeakerIndex`) disconnects during `CLUES`, removing them shifts the remaining elements left by 1 while `currentSpeakerIndex` stays unchanged, skipping the next speaker's turn.
  3. Any vote cast *for* the disconnected player remains in `this.votes` (`voterId -> playerId`), so those voters cannot re-vote and their votes are silently skipped at `resolveVotes()` line 748.
- **Fix plan:**
  - *What changes:* Record `const removedIdx = this.turnOrder.indexOf(playerId)` before filtering and decrement `this.currentSpeakerIndex` when `removedIdx >= 0 && removedIdx < this.currentSpeakerIndex`. Track `this.initialImposterCount` per round so `chaosNoImposters` only triggers when `initialImposterCount === 0`; if the last active Imposter disconnects in a non-zero-imposter round, end the round cleanly (`crewWin` / `"Imposter disconnected"`). During `VOTING`, delete votes targeting `playerId` and re-send the voting candidate list to affected voters (or exclude `playerId` cleanly).
  - *What must not change:* Auto-advancing when all remaining players are ready/done/voted, and auto-return to lobby when `< 2` players remain.
  - *How it will be checked:* Add tests covering (a) speaker index 0 disconnecting while speaker index 1 is speaking (asserting speaker 2 is NOT skipped), and (b) sole Imposter disconnecting in Fixed 1-Imposter mode (asserting round ends without misreporting `chaosNoImposters`).

#### G4 — Multi-category Gemini prompt sends literal `"2 Categories"` and bypasses Family Mode safety
- **Evidence:**
  - `server/imposterManager.js:263-273, 298-306`:
    ```js
    const topic = wantsCustomTopic ? this.settings.customTopic : this._getTopicDisplayName();
    const aiWords = await geminiClient.generateImposterWords(
      topic,
      count,
      Array.from(this.usedWords)
    );
    ...
    _getTopicDisplayName() {
      ...
      return `${this.settings.selectedCategories.length} Categories`;
    }
    ```
  - `server/geminiClient.js:10-15, 258-297`: `generateImposterWords(topic, count, usedWords, difficulty)` defaults `difficulty` to `undefined`, setting safety to `BLOCK_MEDIUM_AND_ABOVE` even when all selected categories are `group: 'family'`.
- **Why it matters:** With `GEMINI_API_KEY` configured, selecting e.g. `Animals` + `Food` asks Gemini for words about the literal theme `"2 Categories"` (completely ignoring the chosen categories), and selecting only Family Mode categories fails to activate `BLOCK_LOW_AND_ABOVE` family-safe filtering (violating G18's safety invariant).
- **Fix plan:**
  - *What changes:* Build an explicit AI topic string listing the actual selected category names (e.g., `selectedCategories.map(id => IMPOSTER_WORD_PACKS[id].name).join(', ')`) instead of calling `_getTopicDisplayName()`, and pass `difficulty = isFamilyOnly ? 'Family' : 'Standard'` to both `generateImposterWords()` and `judgeImposterGuess()`. (Or only call Gemini when `customTopic` is set, using the curated 26-category built-in library directly for standard/family picks unless AI refresh is explicitly requested.)
  - *What must not change:* Offline fallback to `pickBuiltInWords()` and the `Custom AI Topic` prompt-injection delimiter (`<topic>`).
  - *How it will be checked:* Add a unit test stubbing `geminiClient.generateImposterWords` with `selectedCategories: ['familyAnimals', 'familyFood']`, asserting the received `topic` contains `"Animals (Family)"` and `"Food (Family)"` (never `"2 Categories"`) and `difficulty === 'Family'`.
