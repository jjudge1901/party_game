---
project: partygame
topic:   alpha-debug-1e2
type:    review
status:  active
version: "01"
created: 2026-12-21
updated: 2026-12-21
tool:    antigravity
r_id:    R2
---

# Double J's Arcade — Consolidated Alpha Debug Bug List (`1e2`)

**Sources Merged & Deduplicated:**
- **Session `1e2`** ([c7b22e51-56ae-4648-a412-1872468f91e2](conversation://c7b22e51-56ae-4648-a412-1872468f91e2)) — `35` findings across `/`, `/arcade`, `/demo`, `/join/:code`, Host Auth/Profiles, live multiplayer rooms (`Split Decision`, `Buzzer Blitz`, `Out of Context` + 18+ gate, `Don't Say It!`), `/wedge-wars/tv` + `/wedge-wars/play/` (full 3-round game + Live AI fallback), and `/arcade/car` at `1440×900`, `420×840`, and `390×844`.
- **Session `84f`** ([eed23cfa-bc94-4bac-b16c-01e3f774b84f](conversation://eed23cfa-bc94-4bac-b16c-01e3f774b84f)) — `16` findings (`C1`–`C3`, `M1`–`M6`, `m1`–`m7`) across `/arcade/`, `/demo`, `/arcade/car` (`390×844`), and `/wedge-wars/tv` (`1440×900` & `853×938`) + `/wedge-wars/play/` (`390×844`).
- **Deduplication Result:** `51` raw findings merged into **`38` unique documented bugs** (`16` confirmed independently by both sessions, `20` unique to `1e2`'s live multiplayer & full Wedge Wars passes, and `2` standalone unique to `84f` plus `7` enriched diagnostics folded into shared rows) — **`4` P0 Blockers, `11` P1 High, `13` P2 Medium, `10` P3 Low/Polish**. Zero uncaught JS console/page errors across all surfaces; one avoidable `HTTP 401` (`POST /api/arcade/sync-stats`) and two Socket.IO server rejections (`2-room cap` and `join rate limit`).

---

## Summary Table

| Severity | Count | Bug IDs | Fix Batch |
|---|---:|---|---|
| **P0 · Blocker** | 4 | `B01`–`B04` | Batch 1 (`A7.1`) |
| **P1 · High** | 11 | `B05`–`B15` | Batch 1 (`A7.1`) + Batch 2 (`A7.2`) |
| **P2 · Medium** | 13 | `B16`–`B28` | Batch 2 (`A7.2`) + Batch 3 (`A7.3`) |
| **P3 · Low / Polish** | 10 | `B29`–`B38` | Batch 3 (`A7.3`) |
| **Total** | **38** | **`B01`–`B38`** | **3 Batches** |

---

## P0 — Launch Blockers (`B01`–`B04`)

### `B01` · Live `Split Decision` Host TV Renders Completely Blank & Soft-Locks on Round 1
- **Found in:** `1e2` (`P0-1`) *(not reached in `84f` due to `B02`)*
- **Surface:** `/arcade` → Host a Room → `Split Decision` (`3` Rounds, `Living Room`) → 2 players join → `Start Split Decision ▶`
- **Observed:** `#hostLobbyStage` hides, leaving `#hostRoomScreen` completely blank below `.room-banner` (all 5 stage sections stay hidden). Players receive Round 1 on their phones, vote, and lock permanently on `"LOOK UP! Debate the room split!"` because the Host TV stage and `Next Dilemma →` button are hidden.
- **Expected:** `#hostGameStage` remains visible for `would_you_rather` with live dilemma options, reveal meters, and MC advance controls.
- **Root Cause:** `public/arcade/arcade.js:174-203` maps both `would_you_rather` and `out_of_context` to `hostStageId: 'hostGameStage'`; `public/arcade/arcade.js:452-455` loops `Object.values(GAME_UI_ADAPTERS)` and calls `stageEl.classList.toggle('hidden', !(inGame && ad === adapter))`, so the `out_of_context` iteration re-hides `#hostGameStage` whenever `would_you_rather` is active.

### `B02` · Permanent 2-Room Active Cap Lockout With No Rejoin, Close Room, or Switch-Game UI
- **Found in:** `1e2` (`P0-2`) + `84f` (`C1`)
- **Surface:** `/arcade` → `HOST` → `Create Live Room ✦`
- **Observed:** After 2 rooms exist on a device/host, room creation fails with `"This device already has the maximum number of active rooms (2)."` / `"You already have the maximum number of active rooms (2)."` Neither `End Game`, `Back to Room Lobby`, nor closing Host tabs frees a slot (rooms persist for the 2-hour idle TTL). No UI exists to view active rooms, close/delete a room, or switch games inside a room; clicking `← FLOOR (ESC)` then `HOST` drops straight back into the existing room.
- **Expected:** Show active rooms with **Rejoin** and **Close Room** controls, add a Host **Close Room** / **Change Game** action in Host Lobby, and free slots when a host explicitly closes a room.
- **Root Cause:** `server/engine/roomManager.js:32-33` (`MAX_ROOMS_PER_HOST = 2`, `ROOM_TTL_MS = 2h`) with no `CLOSE_ROOM` or `CHANGE_GAME` socket/UI path in `public/arcade/arcade.js` and `public/arcade/index.html`.

### `B03` · `Buzzer Blitz` Entrance Floor Cabinet & HUD Pill Are Dead Silent No-Ops Still Labeled `(SOON)`
- **Found in:** `1e2` (`P0-3`) + `84f` (`C2`)
- **Surface:** `/arcade` Entrance Floor (Style A & Style B SVG hitbox, `3 · BUZZER BLITZ (SOON)` bottom pill, keyboard `3`)
- **Observed:** Still labeled `(SOON)` / `Coming Soon` even though `Buzzer Blitz (5×4 Trivia Grid)` (`T5`) is live in `Host a Room`. Clicking the cabinet, clicking the pill, or pressing `3` shows only a dashed focus ring — zero navigation, zero modal, zero visible feedback.
- **Expected:** Remove `(SOON)` / `Coming Soon` and walk up into `Host a Room` with `Buzzer Blitz` (`jeopardy`) pre-selected (and render Entrance Floor toasts visibly outside the hidden `#arcadeAppShell`).
- **Root Cause:** `public/arcade/index.html:37-40,53-56,80` hardcodes `(SOON)`/`Coming Soon`; `public/arcade/stageController.js:216-220` short-circuits `buzzer_blitz`; `public/arcade/arcade.js:1287-1290` calls `showToast(...)` into `#toastBanner`, which is inside `#arcadeAppShell` (`display: none` while on `#djEntranceStage`).

### `B04` · `/demo` Trips Network Room-Join Rate Limit After 1–2 Mode/Topology Switches & Leaves Corrupt Stale UI
- **Found in:** `1e2` (`P1-6`) + `84f` (`C3`)
- **Surface:** `/demo` → switching `#demoModeSelect`, `#demoTopologySelect`, or `↻ NEW ROOM` within 60 seconds
- **Observed:** Each `/demo` session spawns 4 joins (1 human + 3 bots) from one IP, exhausting `joinRateLimiter` (`max: 8 / 60s`) after just 1–2 switches with `"Too many room joins from your network. Wait 1 minute and try again."` On failure, the error text is stuffed into `OPTION A` and `"Click ↻ New Room to retry."` into `OPTION B`, while stale `Round 2 / 5`, frozen `⏱ 6s`, `3 / 4 Locked`, `75% / 25%` bars, bot voter chips, dead `REVEAL EARLY` / `Next Dilemma →`, stale Airport banner, and stale Inspector JSON remain on screen.
- **Expected:** Exempt automated demo bot joins from `joinRateLimiter` (keep `demoRateLimiter` as the `/demo` guard) or reuse the active room, and clear stale round/timer/reveal/inspector state on error.
- **Root Cause:** `server/index.js:34` (`joinRateLimiter` max 8/min shared with demo bots) + `public/arcade/demo.js:142-151` (`showDemoError` only updates `#tvOptionA`/`#tvOptionB` and `#demoPhoneStatus` without hiding reveal elements or clearing stale state).

---

## P1 — High-Impact Bugs (`B05`–`B15`)

### `B05` · Style B Entrance Artwork (`entrance_style_b.webp`) Has Baked-In UI Chrome Colliding With Live HUD + Hitbox/Order Mismatches
- **Found in:** `1e2` (`P1-1`) + `84f` (`M1`)
- **Surface:** `/arcade` Entrance Floor (`STYLE B · PIXEL` & `STYLE A · ANALOG`, `1440×900`)
- **Observed:**
  - `public/assets/arcade/entrance_style_b.webp` retains baked-in bottom bar text (`CHOOSE A CABINET | HOST ROOM | JOIN WITH CODE | INSERT QUARTER`) directly behind the live bottom HUD pills, a baked-in yellow downward arrow above `SPLIT DECISION`, and a baked-in `JJ` neon coin crowding `HOST`.
  - Style B places `SPLIT DECISION` on the left and `WEDGE WARS` in the center, contradicting the numbered pill bar (`1 · WEDGE WARS`, `2 · SPLIT DECISION`, `3 · BUZZER BLITZ`).
  - In Style A (`1440×900`), `Wedge Wars` (`y+h = 769.6px`) and `Split Decision` (`y+h = 805.6px`) SVG hitboxes extend behind the bottom HUD pills (`y ≈ 746.8px`).
  - Shipped games `Out of Context` (`T7`) and `Don't Say It!` (`T8`) have no cabinet/quick-jump presence on the Entrance Floor.
- **Expected:** Clean-plate `entrance_style_b.webp` (matching `G5` clean-plate on Style A), align hitbox bounds above the bottom HUD bar, keep cabinet numbering consistent, and expose quick access to all shipped games.

### `B06` · Signed-In Host Setup Card Squishes Into ~300px Column & Crushes `Add family member...` Input
- **Found in:** `1e2` (`P1-2`)
- **Surface:** `/arcade` → `Host a Room` while signed in (`1440×900`)
- **Observed:** When `#hostAuthCard` hides after sign-in, `#hostLaunchCard` shifts into column 1 (`~300px` wide), leaving ~70% empty black space on the right and crushing the `"Add family member..."` input inside `Saved Family Profiles` to a `~20px` unusable sliver.
- **Expected:** Collapse `.host-grid` to a centered single column (or full container width) when `#hostAuthCard` is hidden.
- **Root Cause:** `public/arcade/arcade.css:262-267` sets static `grid-template-columns: minmax(280px, 380px) 1fr`.

### `B07` · `Buzzer Blitz` Host Lobby CRT Header Shows `"SPLIT DECISION"`
- **Found in:** `1e2` (`P1-3`)
- **Surface:** `/arcade` → Host Lobby for a `Buzzer Blitz` room
- **Observed:** CRT header reads `HOST LOBBY · SPLIT DECISION · 5 ROUNDS` instead of `BUZZER BLITZ`.
- **Expected:** CRT header displays `BUZZER BLITZ`.
- **Root Cause:** `public/shared/arcade-config.js:145-153` defines `BRAND_LABELS.games.buzzer_blitz`, whereas `pub.gameId` is `'jeopardy'`, causing `public/arcade/arcade.js:464` to fall back to `'Split Decision'`.

### `B08` · Host Lobby `Operator Settings` Sidebar Hardcoded to `Split Decision` Across All 4 Games
- **Found in:** `1e2` (`P1-4`)
- **Surface:** `/arcade` → Host Lobby for `Buzzer Blitz`, `Out of Context`, and `Don't Say It!`
- **Observed:** The 25% `SETTINGS` sidebar always shows `ROUNDS (ODD ONLY) 3/5/7` and `MODE: SPLIT VOTE / SPOTLIGHT` (with neither selected) regardless of which game is active.
- **Expected:** Dynamically render each game's valid `MODE` options (and hide `ROUNDS` where not applicable, e.g. 5×4 `Buzzer Blitz` board).
- **Root Cause:** `public/arcade/index.html:325-359` and `public/arcade/arcade.js:643-659` hardcode Split Decision's rocker options.

### `B09` · `/demo` Displays `"JJ 2× BONUS REVEAL"` Banner on Every Standard 1× Round Without Doubling Points
- **Found in:** `1e2` (`P1-5`) + `84f` (`M3`)
- **Surface:** `/demo` (`Split Decision`, Rounds 1–5)
- **Observed:** Every round displays `"JJ 2× BONUS REVEAL · ROOM SPLIT LOCKED"` while the sidebar says `JJ 2× on bonus reveals`, yet scores always award 1× (`+50` / `+25` / `+100`).
- **Expected:** Show the `JJ 2×` banner only on designated bonus rounds and actually double points on those rounds.
- **Root Cause:** `public/arcade/wyrRenderer.js:99` unconditionally unhides `jjRevealCue` on every `REVEAL_DEBATE`; `public/shared/games/wouldYouRather.js` has no 2× round multiplier.

### `B10` · `/demo` Reveal Vertical Overflow Pushes `Next Dilemma →` Offscreen, Clips Headline, & `INSPECTOR` Pill Overlaps Phone/Mobile
- **Found in:** `1e2` (`P2-11`) + `84f` (`M2`)
- **Surface:** `/demo` (`1440×900` & `390×844`)
- **Observed:**
  - At `1440×900` during Reveal (especially `Predict the Spotlight`), the TV CRT expands from `498.47px` to `705.02px` tall (`html` height `969–989px`), slicing the reveal headline horizontally at the bottom fold and pushing `Next Dilemma →` / `Show Final Results →` (`y=818px`) offscreen.
  - The floating `INSPECTOR` pill overlaps the bottom-right corner of `YOUR PHONE` on desktop and covers `Luna (Bot)` / `Channel 3 · mcControlState` on mobile (`390×844`).
  - Closing `INSPECTOR` after scrolling leaves the top header slightly scrolled offscreen.
- **Expected:** Full TV Reveal + `Next Dilemma →` fit within `1440×900` without clipping, and `INSPECTOR` never overlaps active controls.

### `B11` · Wedge Wars Dead-End Navigation, Mid-Desktop `853px` Column Overlap, & `/` Hides Double J's Arcade
- **Found in:** `1e2` (`P1-7`) + `84f` (`M6`)
- **Surface:** `/`, `/arcade` → `1 · WEDGE WARS` → `/wedge-wars/tv` (`1440×900` & `853×938`)
- **Observed:**
  - `/wedge-wars/tv` has `0` navigation links back to `/arcade/` and ignores `ESC`, stranding users who click `1 · WEDGE WARS` from the Entrance Floor.
  - At mid-desktop width (`853×938`), `/wedge-wars/tv`'s 3-column lobby fails to collapse: `Game Settings` overlaps and obscures the center `Players` column (only `"Playe"` remains visible) and clips `"Press SPACE to start · N to skip"` at the bottom.
  - Visiting `http://localhost:3000/` in LAN mode opens the Wedge Wars Player join screen directly with no link or mention of Double J's Arcade (`/arcade`) (`server/index.js:82`).
- **Expected:** Add a `← FLOOR` / `← Arcade` link + responsive breakpoint on `/wedge-wars/tv`, and surface a clear link to `/arcade` (or route `/` consistently).

### `B12` · Wedge Wars `STYLE A / STYLE B / LITE MODE` Toggles Set Attributes on `<body>` (Not `<html>`), Start Unset, & Lack Visual/ARIA Distinction
- **Found in:** `1e2` (`P1-8`) + `84f` (`m6`)
- **Surface:** `/wedge-wars/tv` & `/wedge-wars/play/`
- **Observed:**
  - Theme attributes `data-theme` / `data-lite` are written to `<body>` instead of `<html>` (breaking selectors expecting `html[data-theme]` / `html[data-lite]`) and start completely unset on initial TV load even though `STYLE B · 16-BIT` has `.active`.
  - Enabling `LITE MODE` leaves `.active` styled identically on `STYLE A`/`STYLE B` simultaneously with minimal visual change.
  - Round buttons (`3`/`5`/`7`) and `STYLE A`/`STYLE B` buttons lack `aria-pressed`.
- **Expected:** Sync `html[data-theme]` / `html[data-lite]` on load and toggle (matching `/arcade` and `/demo`), visually separate the `LITE MODE` switch from the style radio pair, and add `aria-pressed`.

### `B13` · `Don't Say It!` Active Turn & Turn Over Controls Clipped Offscreen Below Fold + Stale `JJ 2×` Banner
- **Found in:** `1e2` (`P1-9`)
- **Surface:** `/arcade` → `Don't Say It!` active turn (`Alice` Clue Giver, `Bob` Watchdog, Host TV Turn Over at `1440×900`)
- **Observed:**
  - On Clue Giver (`Alice`), `✓ GOT IT!` and `⏭ SKIP (3)` fall completely below the viewport (`[offscreen]`); on Watchdog (`Bob`), `🚨 BUZZ! (FORBIDDEN WORD)` clips at the bottom edge.
  - On Host TV `Turn Over!`, `MC Controls` (`Next Team Turn →`, `End Game`) are pushed completely below the `900px` fold, and the gold `JJ DOUBLE POINTS ACTIVE!` banner remains visible even after the turn ended (`JJ USED`).
- **Expected:** Compact the active word/forbidden list + header chrome so primary action buttons stay sticky/above the fold, and hide `#dsiJjBanner` once the turn ends.

### `B14` · `/arcade/car` Fires Failing `HTTP 401` `POST /api/arcade/sync-stats` on Unauthenticated Match End
- **Found in:** `1e2` (`P2-13`) + `84f` (`M4`)
- **Surface:** `/arcade/car` (`1440×900` & `390×844`) → finish Trivia Round 5 or click `End`
- **Observed:** Client automatically calls `POST /api/arcade/sync-stats` while signed out, failing with `HTTP 401 Unauthorized` (`{"error":"Host sign-in required."}`) on every match end (even though the UI explains stats sync only when signed in).
- **Expected:** Check `/api/auth/me` (or cached auth state) before posting so unauthenticated guest sessions produce `0` failed network requests.

### `B15` · `/arcade/car` Legacy Branding/Styling, Trivia Vertical Overflow (`1440×900` & `390×844`), Weak Wrong-Answer Feedback, & Missing Turn Indicator
- **Found in:** `1e2` (`P2-14`) + `84f` (`M5`)
- **Surface:** `/arcade/car` (`1440×900` & `390×844`)
- **Observed:**
  - Still uses legacy title `"GameArcade — Car Mode (Radio Audio & Offline PWA)"`, legacy game label `"Would You Rather (Car Debate)"` instead of `Split Decision`, and legacy dark-glass styling with no Style A/B/LITE theme toggle.
  - Active Trivia expands to `980.59px` (`1149.77px` revealed) on `390×844` mobile and overflows `900px` after Hint on desktop, pushing `💡 Hint`, `Reveal`, `End`, and `Next Question →` below the fold.
  - Tapping a wrong Trivia option dims all 4 tiles identically (no red/green selected vs. correct highlight) and renders duplicate text (`"Answer: Orange"` + `"Correct Answer: Orange"`).
  - Score pills (`Back Seat: 0 · Front Seat: 0`) give no visual indicator of which passenger/team is up to score `+100 pts`.
- **Expected:** Rebrand to Double J's Arcade / Split Decision with theme toggles, compact Trivia layout above the fold, clearly highlight picked vs. correct answer tiles without duplicate copy, and highlight the active seat.

---

## P2 — Medium UX, Sync, & Layout Defects (`B16`–`B28`)

| ID | Found In | Surface | Defect & Evidence |
|---|---|---|---|
| **`B16`** | `1e2` + `84f` | `/arcade` Entry | **Contradictory age tier label & legacy gradients:** Dropdown reads `"Family & Tweens (5–12) (Ages 10–17)"` (`arcade-config.js:27-29` + `arcade.js:56`); `Sign In` and `Create Live Room ✦` retain pre-rebrand cyan-to-magenta gradients. |
| **`B17`** | `1e2` | `/join/:code` (`Spicy 18+`) | **18+ confirmation checkbox hidden until after a failed submit:** On active `Spicy 18+` rooms, selecting `Adult Standard` keeps `#ageGateBox` hidden until the user submits once, gets rejected (`AGE_GATE_18_REQUIRED`), checks the box, and submits again (`arcade.js:313-315`). |
| **`B18`** | `1e2` | `/arcade` Host Lobby | **CRT & Operator Settings stack vertically in Split Decision (`VYCM`):** At `1440×900`, `<aside>` stacked below the CRT (`815px` wide at `x=16`) in Split Decision while `Buzzer Blitz` rendered side-by-side. |
| **`B19`** | `1e2` | `/arcade` Host Lobby | **Stale `"Need 2+ players"` badge:** Persists even when `PLAYERS SEATED (3)` are ready and the Start button is enabled (`Out of Context`, `Don't Say It!`). |
| **`B20`** | `1e2` | `/arcade` Entry | **Error toast persists across tab switches:** Invalid room code toast (`Room "ZZZZ" not found.`) stays visible after switching from `Join Room` to `Host a Room`. |
| **`B21`** | `1e2` | `/arcade` Host Auth | **`Sign Out` leaves `Register Host` selected with credentials pre-filled:** Clicking `Sign Out` kept `Register Host` active with the prior username and password still populated. |
| **`B22`** | `1e2` | `/arcade` Buzzer Blitz | **Host MC Judge bar below `900px` fold + lifeline counter anomaly + `$400` tile border:** 5×4 board pushes `Host MC Judge` / `End Game` below `900px`; Alice's `📞 Phone-a-Friend` counter jumped `(1) → (2)` on Clue 2 after using Hint; a single `$400` tile displayed a yellow border on the public board (audit for unintended `Double J` leak vs. focus ring). |
| **`B23`** | `1e2` | `/arcade` Don't Say It! | **Watchdog phone shows Clue Giver copy:** Opponent Watchdog (`Bob`) sees `"GET YOUR TEAM TO SAY"` above the active word instead of Watchdog monitoring copy. |
| **`B24`** | `1e2` | `/arcade` Out of Context | **Lower hand cards & submit button below mobile fold (`420×840`):** Cards 5–6 and `Submit 2 Cards (0/2)` fall below the `840px` fold. |
| **`B25`** | `1e2` + `84f` | `/demo` | **Controls & Match Complete state glitches:** (a) `↻ NEW ROOM` kept the same room code (`ESYG`); (b) no Game Switcher (`Buzzer Blitz`, `Out of Context`, `Don't Say It!`) and no Rounds selector; (c) `"🌟 SPOTLIGHT: Predict what..."` stays visible on `HIGH SCORES · MATCH COMPLETE`; (d) in Airport mode, the helper bar still says `"Watch it lock to LOOK UP!"` and the phone strip still shows `"Round 5/5 · 1/4 locked / Mind Games — pick A or B below."` on Match Complete. |
| **`B26`** | `1e2` | `/wedge-wars/*` | **Gameplay/HUD sync gaps:** (a) No visible `Pause` button in active TV HUD (keyboard `P` only); (b) Grab Bag already-picked tiles stay clickable/enabled in DOM; (c) Host Override `✗` updates TV immediately (`❌+0`), but player phone result screen stays on `✅ Correct! +150 / Total: 200`. |
| **`B27`** | `1e2` + `84f` | `/wedge-wars/tv` | **Join URL wraps mid-word:** `http://192.0.2.50:3000/wedge-wars/play/` splits mid-path as `.../pl` / `ay/` inside the `340px` Join card. |
| **`B28`** | `84f` | `/arcade/car` | **Heading descender collision & sticky `WakeLock: Active` badge:** Trivia question descenders (`g, p, y`) touch the top border of the Hint box / Option A tile, and `WakeLock: Active` stays displayed after returning to the setup screen. |

---

## P3 — Low / Polish & Accessibility Defects (`B29`–`B38`)

| ID | Found In | Surface | Defect & Evidence |
|---|---|---|---|
| **`B29`** | `1e2` + `84f` | `/arcade` & `/demo` | **Nav height mismatch & sub-44px mobile touch targets:** Entrance Floor `HOST`/`JOIN` buttons render `44px` tall while adjacent `DEMO`/`CAR MODE` links render `27.2px` tall underlined (`1440×900` & `390×844`); `/demo` mobile header selects/links also measure `27.2–28.2px`. |
| **`B30`** | `1e2` | `/arcade` & `/arcade/car` | **Desktop single-card setup screens left-aligned:** `Join Room` and Car Mode `Start a Road-Trip Session` sit pinned to the left half at `1440×900`, leaving >50% blank void on the right. |
| **`B31`** | `1e2` | `/arcade` Mobile | **Mobile `Host a Room` (`390×844`) pushes Launch form below fold:** Optional `Host Sign In` card renders above `Launch a Double J's Arcade Room`. |
| **`B32`** | `1e2` | `/arcade` Floor | **Empty ~40% black void below Entrance Floor diorama at `1440×900`.** |
| **`B33`** | `1e2` + `84f` | `/demo` | **High Scores spacing & tie ranks:** Zero horizontal gap between long player name and score (`Nova (Bot)200 pts` / `Nova (Bot)150 pts`), and tied scores (`250 pts` / `250 pts`) display `#1` and `#2` instead of a tied rank. |
| **`B34`** | `1e2` | `/arcade` Don't Say It! | **Final Standings ungrouped by team:** Lists `#1 Alice 200 pts`, `#2 Charlie 200 pts`, `#3 Bob 50 pts` as individual players instead of `Team Gold` vs `Team Cobalt`. |
| **`B35`** | `1e2` | `/arcade` Join | **Duplicate default avatars:** Players who join without manually clicking an avatar all default to `🦊`. |
| **`B36`** | `1e2` | `/arcade` & `/arcade/car` | **Multiple `<main>` landmarks simultaneously in DOM (`3` `<main>` tags)** on `/arcade` (`/join/:code`) and `/arcade/car`. |
| **`B37`** | `84f` | `/arcade`, `/demo`, `/wedge-wars/tv` | **Unused hidden empty DOM nodes:** Hidden empty `<img>` on `/arcade/` and `/wedge-wars/tv`, hidden empty `<select>` on `/arcade/`, and 2 hidden empty `<button>` elements inside `/demo`'s TV region. |
| **`B38`** | `1e2` + `84f` | `/arcade` & `/wedge-wars/*` | **Benign aborted polling/redirect requests (`status: 0` / `net::ERR_ABORTED`):** Observed on `/arcade` → `/arcade/` redirect and Socket.IO polling→WebSocket upgrade. |

---

## Verified Working Flows (Both Sessions)

- **Zero uncaught JS console/page errors** across all tested routes, themes, and viewports.
- **Host Auth & Family Profiles (`1e2`):** Register (`201`), Login (`200`), Add/Delete Family Profile (`201`/`200`), Sign Out (`200`).
- **Core Multiplayer Loops (`1e2`):** `Buzzer Blitz` (5×4 grid, buzzers, `Double J` wagering, `Host MC Judge`), `Out of Context` (`Spicy 18+` youth block, anonymous judging, round rotation), and `Don't Say It!` (teams, Clue Giver, Watchdog buzz, `JJ 2×` doubling, turn rotation) all completed Lobby → Active Play → Game Over.
- **Wedge Wars Core (`1e2` + `84f`):** QR + enlarged modal, strictly odd `[3, 5, 7]` rounds, circular 6-slice SVG pie wedges, `Double J Pick` (`0` legacy `Switchagories`/`Daily Double`/`Imposter` strings), Live AI offline bank fallback, Lifelines, Final Wager, Return to Lobby, and `0` mobile overflow at `390×844`.
- **Car Mode Core (`1e2` + `84f`):** Offline packs (`200 OK`), `/manifest.json`, `/sw.js`, `speechSynthesis` audio pacing, Voice Mute/Replay, Hints, Reveal, `Spicy 18+` tier lock, and `>= 44px` mobile touch targets with `0` horizontal overflow.

---

## Changelog
- `2026-12-21` (`R2`, `1e2`): Created consolidated, deduplicated alpha debug bug report merging session `1e2` (`35` findings) and session `84f` (`16` findings) into `38` unique bugs (`B01`–`B38`) with root causes and fix batches.
