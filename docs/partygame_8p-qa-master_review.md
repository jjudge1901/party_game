---
project: partygame
topic:   8p-qa-master
type:    review
status:  active
version: "01"
created: 2026-12-26
updated: 2026-12-26
tool:    antigravity
r_id:    R2
---

# Double J's Arcade — Unified 8-Player QA & Deep Blind-Spot Master Review

## Executive Summary

This master review merges and deduplicates the completed 4-layer audits from two parallel branches—`multi_agent_bug_testing` (`551a343`, `383ca2c`, `3c0da94`) and `ambition_upgrade_bug_testing` (`8a31446`, `1055c5a`)—into a single source of truth across all **6 shipped games** (`Wedge Wars`, `Split Decision`, `Buzzer Blitz`, `Out of Context`, `Don't Say It!`, `Car Mode`) and all **6 offline content packs** (`1,425+` items). The two older branch-specific drafts are archived under `docs/archive/` (`status: superseded`).

### Combined QA Tooling Kept in This Repo
1. **Fast In-Process Soak, Content & Chaos Harness (`scripts/playtest_8p.js`):** Runs `11` suites / `3,747` checks in `~2.7s` (8 player personas × 5+ iterations of every game section, Wi-Fi rate-limit & `spicy_18` age-gate, `HybridJudge` false-positive traps, deterministic content-spoiler checks, and real-time wall-clock / `RECLAIM_HOST` / early-buzz / `CarAudioEngine` chaos checks).
2. **Real 9-Viewport Chromium Browser Runner (`scripts/cdp_browser.js`, `scripts/playtest_8p_browser.js`):** Drives 1 Host TV (`1440×900`) + 8 isolated Mobile Phones (`360×780` / `390×844`) over Chrome DevTools Protocol with live rule-assertion oracles and synced TV + Mobile PNG capture.
3. **Deterministic Content-Spoiler Scanner (`scripts/audit_content_quality.js`):** Scans all 6 JSON packs in `< 0.2s` for Close Call numeric spoilers, self-spoiling questions/hints, Taboo overlaps, and blank-count mismatches.
4. **Human-Level Audits Completed (`0` console errors, `0` HTTP `>= 400`):** 100% of all 6 content packs audited by parallel factual + Blind-Solver subagents; 44 synced TV + Mobile PNGs inspected by 4 visual persona subagents; 7 host-verified live browser sessions covering all 6 games plus a 100% Wedge Wars 7-round + Final Wager + TV-reload matrix.

### Already Shipped in Stage 1 (`A9` & `A10`)
- **`A9` (`551a343`):** Removed the live `MC Answer:` spoiler on Buzzer Blitz TV (`#bbMcAnswerBox`), added `ANSWER_JUDGE` reveal-then-judge flow, and disabled Host MC spoken-answer prompts *(resolves prior `P0-04` / `F-BB-MC-TV-SPOILER`)*.
- **`A10` (`383ca2c`):** Enabled mobile `spellcheck="true"` and `autocorrect="on"` (keeping `autocomplete="off"`) on Wedge Wars and Buzzer Blitz free-text inputs and hardened `HybridJudge` against wrong years/numbers and short consonant-skeleton false positives *(resolves prior `P1-01`, `P1-02`, `P1-06`; remaining small follow-ups are tracked in `M-B12`, `M-B18`, `M-B21`, and Track B `acceptableAnswers`)*.

---

## Track A — Live Engine, Sync, Mobile & TV Bugs (`A12.3a`)

### P0 — Critical Play-Breaking Blockers, Dropped Players & Unclickable Controls

1. **`M-B01` · Mid-Round Phone Reload Permanently Drops Player (`Wedge Wars` & `/arcade`)**
   - `/arcade`: `public/arcade/arcade.js:331` gates `REJOIN_ROOM` behind `state.role === 'player'`, which resets to `null` on reload so reconnect never fires (`5/5` runs).
   - `Wedge Wars`: `public/player/player.js:12, 366-367` stores `playerId` and `reconnectToken` only in volatile memory (never `sessionStorage`), sending reloading players back to `#join` and leaving 7 players on TV.
2. **`M-B02` · Home Wi-Fi Per-IP Join Cap Lockout (`max: 8 / 60s`)**
   - `server/engine/roomManager.js:269, 710-717` advertises `12` max players per room, but caps human joins from one IP at `8/min`. Player #9 on home Wi-Fi—or an 8-player party switching rooms or rejoining within 60 seconds—hits `RATE_LIMITED`.
3. **`M-B03` · Wedge Wars `Close Call` A–E Letter Mismatch Between TV & Phone**
   - `server/gameManager.js:65, 667` shuffles `Close Call` options independently per player while both TV and Phone display `A–E` labels (`E = Don Quixote` on TV vs. `A = Don Quixote`, `E = The Great Gatsby` on phone). Couch players tapping the letter shown on TV submit the wrong answer.
4. **`M-B04` · `Car Mode` (Mobile `360×780`, 8 Passengers) — Sticky Footer Covers Options & Reveal**
   - `#carScoresInline` wraps 8 passenger pills onto 3–4 rows (`~180–220px` sticky footer) while top header wraps onto 4 rows, slicing Option C in half, 100% hiding Option D (and all 4 options once `#carHintBox` opens), and obscuring `#carRevealBox`.
5. **`M-B05` · `Don't Say It!` (Mobile `360×780`) — Sticky Controls Overlap Target & Forbidden Words**
   - Clue Giver's sticky `✓ GOT IT!` / `⏭ SKIP` buttons overlap `"DON'T SAY THESE WORDS"` and word #1 (`Scoop`/`Run`); Watchdog's sticky `🚨 BUZZ!` sits directly over the Target Word (`Treadmill`) and top forbidden words.
6. **`M-B06` · `Out of Context` (Mobile `360×780`) — `#oocSubmitCardsBtn` Overlaps Card #3**
   - During `SUBMIT_CARDS`, `#oocSubmitCardsBtn` (`y=714.63`) sits directly on top of the 3rd `.ooc-hand-card` (`y=715.83`), while cards 4–6 stack below the fold.
7. **`M-B07` · `Wedge Wars` `Grab Bag` (Mobile `360×780`) — Fixed Lifeline Bar Blocks Row 8 Tiles**
   - On both active Grab Bag play and Board Complete Reveal, the sticky `Lifelines` bar (`💡 Hint`, `📞 Co-op Friend`, `y=726`) sits directly over tiles 15–16 (`Sodium`/`Carbon`, `Mongolia`/`Hungary`), blocking taps.

### P1 — High-Impact HUD Collisions, TV Overflow, Contrast & Logic Bugs

8. **`M-B08` · Uncollapsed 5-Row `.arcade-topbar` Eats `37–45%` of `360×780` Mobile Screens (All `/arcade` Games)**
   - On `/join/<CODE>`, `header.arcade-topbar` wraps 8 Host/Arcade links (`← FLOOR (ESC)`, `Live /demo`, `Car Mode`, `Wedge Wars TV`, theme/audio toggles) into `~287px`, pushing player controls offscreen and exposing accidental-exit buttons mid-game. Root cause of `M-B05`, `M-B06`, and `M-B12`.
   - **Fix direction:** Collapse `.arcade-topbar` on active `/join/*` mobile phones to a single compact `~48px` bar (room pill + connection dot + sound/theme drawer).
9. **`M-B09` · `Wedge Wars` TV `#pauseGameBtn` & `#offlineBankPill` Collide with Headers & Pill Vanishes on Reload**
   - `#pauseGameBtn` overlaps `#questionCategory` on Questions and `"🎯 FINAL WAGER QUESTION"`.
   - `#offlineBankPill` overlaps `#questionCategory` and clips the `Answer` / `"💰 FINAL WAGER RESULTS"` headings on every Reveal, then disappears completely if TV reloads mid-round.
10. **`M-B10` · 8-Player `1440×900` TV Vertical Overflow Clips Primary CTAs Across Arcade & Wedge Wars**
    - `/arcade` Host Lobby reaches `991px` (clipping `"Start <Game> ▶"` and Operator Sidebar `ROOM` controls, carrying `-70px` scroll offset into gameplay).
    - `/arcade` Game Over (`Split Decision` / `Buzzer Blitz`) reaches `980–1039px`, clipping `Back to Room Lobby` with an unreachable TV scrollbar.
    - `Out of Context` `JUDGE_PICK` / `ROUND_REVEAL` with 6–7 entries reaches `1010–1125px`, clipping Entry #6, the Winner Banner, and Host Controls.
    - `Wedge Wars` 8-player Free-Text Reveal pushes lower `Host Overrides` and `"Press SPACE to continue"` below `y=900`.
11. **`M-B11` · `Wedge Wars` TV Dark-on-Dark Near-Invisible Game Over & Free-Text Reveal Cards**
    - Non-winner standing cards (`#2 🦊 Ava`) on TV Game Over render in near-invisible dark text on dark background; Free-Text Reveal cards and `Host Overrides` (`✓`/`✗`) buttons render extremely dim.
12. **`M-B12` · `Buzzer Blitz` Mobile `#bbAnswerInput` Unstyled (`19px` Tall) & Clips `Submit Answer` (`360×780`)**
    - `#bbAnswerInput` lacks styling/height (`19px` < `44px` touch minimum) and pushes `Submit Answer` below `780px` on `360×780` phones. Also add `autocapitalize="sentences"` and `enterkeyhint="send"`.
13. **`M-B13` · `Split Decision` Final Round `JJ 2×` Banner Missing on Live `/arcade` TV & Phones**
    - `public/arcade/wyrRenderer.js:83-100` wires `JJ 2×` only to `/demo`'s `jjRevealCue`, leaving live Round `3/3` without a `2×` callout on TV or phones.
14. **`M-B14` · `Don't Say It!` TV Omits 4v4 Team Rosters, Clue Giver Attribution & Couch-Readable Timer**
    - `#dsiTeamsRow` shows team totals with empty space underneath (players cannot see who is on Team Gold vs. Team Cobalt), `TURN_SUMMARY` omits who gave clues, and `⏱ 60s` is a tiny metadata pill.
15. **`M-B15` · Tied `#1` Winners Only Highlight Row 1 on `/arcade` Game Over TV**
    - On a multi-way `#1` tie in `#hostLeaderboardList`, only the first `.leader-row` gets gold winner highlighting.
16. **`M-B16` · `Wedge Wars` Lifeline Bar Shown/Active on Unsupported Rounds & Refill Toast Covers Mobile HUD**
    - `Hint` / `Co-op Friend` stays visible/active during `Close Call`, `Grab Bag`, off-turn states, and on the `"Answer submitted!"` waiting screen; the 4-line `Rubber-Band Refill` mobile toast covers the top Category/Mode HUD bar.
17. **`M-B17` · `Wedge Wars` Grab Bag TV Row-4 Fade Lag & Offline Category Mismatches**
    - Grab Bag TV stagger leaves tiles 13–16 faint/`opacity: 0` while the 10-second turn clock is already running.
    - Offline `Blitz` shows mismatched categories (e.g., `🎬 ENTERTAINMENT` on math `"3^3"`, `🌍 Geography` on violin/music, `⚽ Sports & Leisure` on Jupiter); `Close Call` Round 1 Intro showed `🎬 Entertainment` before Geography/History/Art questions.
18. **`M-B18` · `HybridJudge` Edge Cases — Strips Leading Minus Sign (`"-40"` = `"40"`) & `"France"` Accepts `"Frenzy"`**
    - `HybridJudge.normalizeText` strips `-`, so positive `"40"` falsely matches `"-40"`; post-`A10` `playtest_8p.js` run (`4/17`, down from `13/17`) also caught `"France"` accepting `"Frenzy"` via phonetic skeleton on `adult_standard` (plus 1-edit short words `Spain`/`Spin`, `Iron`/`Ion`, `Gold`/`Cold`).
19. **`M-B19` · Missing `/favicon.ico` Returns `HTTP 404` on Every Page Load.**

### P2 & P3 — State Transitions, Audio, Readability & Visual Polish

20. **`M-B20` · `Buzzer Blitz` (`jeopardy.js`) — Wrong Buzz + Rebound Timeout Says `"Nobody buzzed in!"`**
    - After a player buzzes in, answers wrong, and buzzers reopen with no second buzz, `CLUE_REVEAL` wrongly reports `"Nobody buzzed in!"`.
21. **`M-B21` · `Wedge Wars` (`server/geminiClient.js:569`) — `fuzzyMatchAnswer()` Hardcodes `tier: 'adult_standard'`**
    - Ignores `kids` / `family` difficulty leniency in Wedge Wars offline Free-Text judging.
22. **`M-B22` · `Car Mode` (`carOfflineRunner.js`, `carAudioEngine.js`, `car.html`) — Turn Advance, Hints, Audio Overlap & Exit Nav**
    - Picking an MC option advances `#carTurnBadge` / `▶` to the next passenger immediately during Reveal (before `Next Question →`); second `#carHintBtn` tap overwrites Hint 1 instead of stacking; Split Decision awards `+50` to Seat 1 silently while hiding turn badge; rapid `playRadioCue()` cancels `speechSynthesis` but leaves prior Web Audio stinger oscillators running (`maxOsc=6`); completion card lacks a `← Floor` CTA and has dim sync text.
23. **`M-B23` · Avatar Parity & 8-Player Collisions (`Wedge Wars` & `/arcade`)**
    - Wedge Wars silently downgrades valid `/arcade` avatars (`🐼`, `🐸`) to `🎮` (`server/gameManager.js:207`); `/join/<CODE>` picks default avatars independently per tab, producing `3× 🦄` / `3× 🦁` collisions in 8-player rooms.
24. **`M-B24` · Copy & Label Drift Across TV & Mobile**
    - Wedge Wars offline Free-Text Intro still says `"AI judges your response."`; Final Verdict says `"⚔️ FINAL ROUND"` on TV vs. `"⚔️ FINAL VERDICT"` on Mobile; Steal mobile says `"Watch the TV — get ready!."` (double punctuation); `/arcade` `#lookUpScreen` duplicates `"LOOK UP!"` as heading and body prefix and omits personal final rank on Game Over; `Don't Say It!` uses `MC CONTROLS` while `Buzzer Blitz` uses `HOST CONTROLS`; `Buzzer Blitz` shows `$100` tiles vs. `pts` scores and keeps Hint visible on Reveal.
25. **`M-B25` · Couch Readability (`Out of Context` & `Split Decision` TV)**
    - `Out of Context` repeats full prompt text in plain white inside dense 5-column cards (bold/highlight inserted phrases in a 2–3 column grid) and leaves stale `PICK 1 CARD` badge during Reveal.
    - `Split Decision` Option A/B cards push text to the bottom with dead upper space, use a tiny `30s` pill clock, wrap 8/8 unanimous reveal chips onto 2 rows (`909px`), and omit idle-player names on early reveal.
26. **`M-B26` · `Wedge Wars` Visual Polish**
    - Floating green `+50`/`+100`/`+150` score popups collide with static icons/scores on TV & Phone Answer Reveal; Close Call TV Reveal omits the question prompt and Phone Reveal omits player's own pick; TV bottom wedge pies and `"Press SPACE to continue"` have low couch contrast; Lobby settings scrollbar, uneven `🎯 Live AI` wrap, Customize `Done` border, and low-contrast disabled Free Text `Submit`.
27. **`M-B27` · `/arcade` Chrome & Controls Polish**
    - `[role="alert"]` toast banner occludes `.arcade-topbar` buttons; stray underline on `✨ Live /demo` pill; `0px` gap between `Copy Join Link` and `Back to Lobby`; destructive `End Game` / `End Turn` buttons flush next to rapid-click buttons; compact `#bbScoreboardStrip` and `#dsiSummaryCards` chips; `Don't Say It!` turn summary omits `+50` explanation for opposing team buzzes; `Buzzer Blitz` Game Over TV omits game/board title and winner callout.

---

## Track B — All 6 Content Packs & Prompt/Validator Guards (`A12.3b`)

1. **`M-C01` (`P0` — `data/triviaBank.json`: `closeCall`, `grabBag`, `freeText`, `finalWager` + Runtime/Prompt/Validator Guards):**
   - **25/42 `closeCall` numeric/ranking spoilers** (`family[8..19]`, `standard[4,7,11..21]`): strip embedded years/counts/ranks/units from `rankedAnswers` (keep `family[5]` `"The Lion King (2019)"` remake disambiguator), and add runtime/prompt/validator guards in `server/roundTypes/closeCallRound.js`, `server/geminiClient.js`, and `scripts/verify_packs.js`.
   - **Corrupted/nonsensical questions (2):** `freeText.family[14]` (`"horseshoes? No wait — what sport uses a puck on ice?"`), `finalWager.family[7]` (`"largest bone-eating or plant-eating land animal... the African what?"`).
   - **Direct question/hint spoilers (8):** `freeText.family[16]` (`Australia`/`Oceania`), `freeText.standard[15]` (`Pixar`), `freeText.family[24]` (`big red dog`), `freeText.family[26]` (`Mine + craft`), `freeText.family[38]` (`goalie`), `freeText.standard[0]` (`Fe` accepted), `freeText.family[7]` (`July 4th` accepted), `freeText.standard[5]` (`seismograph`), `freeText.standard[32]` (`Mahatma`).
   - **Factual/ranking errors (6):** `closeCall.standard[2]` (land-area order: Russia > China > US > Canada > Brazil), `grabBag.family[9]` (Broccoli/Celery are not root/leafy), `grabBag.family[6]` (`Croquet` was played in 1900 Olympics), `freeText.standard[23]` (closest *major* galaxy), `closeCall.standard[21]` (`La Paz` seat of government), `finalWager.family[9]` (`mandrill` not baboon).
   - **Missing `acceptableAnswers` (8):** `freeText.family[31]` (`Doctor Seuss`, `Theodor Geisel`), `standard[7]` (`Francis Scott Fitzgerald`), `standard[19]` (`Ural`), `standard[20]` (`Holy See`), `standard[32]` (`Mohandas Karamchand Gandhi`, `Ghandi`), `finalWager.standard[8]` (`Pharos`), `standard[10]` (`-40 C`, `-40 F`, `minus forty`, `negative forty`).
2. **`M-C02` (`P0/P1` — `data/triviaBank.json`: `mc`, `blitz`, `switchagories` — 22 items):**
   - **8 High spoilers & factuals:** `blitz.standard[19]` (`Macbeth`), `switchagories.family[17]` (`ladders and chutes`), `switchagories.family[44]` (`(8x8)`), `switchagories.family[42]` (lists all 5 senses), `switchagories.family[10]` (`red hood`), `blitz.family[45]` (`Pumpkin`/`Squash`/`Turnip` 3-way ambiguity), `blitz.family[54]` (`largest star in our solar system`), `switchagories.standard[43]` (`10,000 meters` → `10K`).
   - **9 Medium spoilers/ambiguities:** `switchagories.family[30]` (`Troy`/`wooden`), `mc.standard[46]` (`Tony Soprano`), `mc.family[45]` (`northern China`), `mc.family[44]` (`in Rome`), `mc.family[38]` (`'Pika Pika'`), `blitz.standard[10]` (`Switzerland` → `Swiss Franc`), `switchagories.family[4]` (`sponge`), `switchagories.family[47]` (`on your back`), `mc.family[14]` (`China`/`Peru` also have pyramids).
   - **5 Low polish:** `switchagories.family[11]` (`is painted`), `mc.standard[53]` (`near Iraq` → `in Iraq`), `switchagories.standard[26]` (`streaming series` → `HBO`), `mc.family[51]` (`Beanstalk`), `blitz.standard[52]` (`carbonated`).
3. **`M-C03` (`P0/P1` — `data/triviaPack.json`: Car Mode Trivia):**
   - **Severe P0 TTS safety fix:** `trv_ad_geo_04` `hint2: "Starts with N-I-G."` spoken aloud via `speechSynthesis` → replace immediately with geographic clue.
   - **Broken grammar:** `trv_k5_his_07` (asks what castles were called instead of `Knights`).
   - **5 verbatim question spoilers:** `trv_k5_sci_05` (`shell`), `trv_k5_spo_06` (`UNO`), `trv_ad_ent_07` (`Moe`/`tavern`), `trv_hard_his_06` (`George Marshall`), `trv_hard_spo_03` (`AlphaGo`).
   - **9 full-answer hint spoilers + 24 `acceptableAnswers` hint leaks + 44 unique-token `hint2` giveaways:** `trv_ad_ent_01`, `trv_hard_art_05`, `trv_hard_sci_01`, `trv_ad_sci_04`, `trv_k5_his_01`, `trv_hard_sci_05`, `trv_512_sci_06`, `trv_hard_ent_01`, `trv_hard_spo_04`, etc.
   - **6 partial question spoilers + 4 factual fixes + 1 typo + missing `acceptableAnswers`:** `trv_512_his_01`, `trv_512_ent_05`, `trv_512_spo_03`, `trv_512_spo_06`, `trv_k5_spo_05`, `trv_hard_ent_03`; factual: `trv_512_his_04` (Tubman ~70), `trv_512_spo_04` (bronze), `trv_hard_spo_06` (`155` snooker), `trv_k5_sci_01` (chrysalis vs. cocoon), `trv_k5_ent_03` typo; add `DC`/`D.C.` (`trv_k5_geo_03`), `Canada and USA` (`trv_ad_geo_01`), `negative forty` (`trv_hard_sci_01`).
   - **Car Mode TTS clarity & balance:** Rewrite `34` underscore-blank hints (`___`), `31` hyphenated ALL-CAPS prefixes (`Starts with C-A-N`), and `2` symbol items (`trv_512_sci_07`, `trv_ad_sci_06`); rebalance `correctIndex` B-slot bias (`[54, 16, 42, 56]` → ~`42` each).
4. **`M-C04` (`P0/P1` — `data/jeopardyPack.json`: Buzzer Blitz):**
   - **5 P0 factual/contradiction errors:** `jh1_g4` (`Point Nemo` Dutch explorer vs. Jules Verne contradiction), `jh1_l1` (`1984` `"1949 — swap last two digits"` = `1994`, should be `1948`), `jf2_d1` (`T-Rex` `"two letters"`), `ja3_u2` (`20` → `21` EU Eurozone members in 2026), `jh1_l2` (`"Call me Ishmael"` → `"Ishmael"`).
   - **3 clue spoilers + 47 `hint1`/`hint2` leaks/compound `+` spell-outs:** `ja2_f2` (`Queen Margherita`), `ja1_c3` (`Buda + Pest`), `jf1_f2` (`guac`), `ja1_s4` (`deoxyribonucleic acid`), `jh1_p3` (`velocity`), `ja2_g4` (`Cluedo`), `ja3_n3` (`Northern Lights`), `jf3_h2` (`Bruce Wayne`), etc.
   - **14 P2 ambiguous clues & missing `acceptableAnswers`:** rewrite `ja2_m4` (`Daft Punk`); expand `ja4_e3` (`Circumnavigate`), `js1_h2` (`Lip sync`/`Lipsync`), `ja3_n1` (`Mt Everest`), `jm1_k1` (`212 Fahrenheit`), `jm1_b1` (`9.75`), `ja3_n3`, `jh2_e1`, `js1_h3`, `jm2_r3`, `jh2_n2`, `jh2_w4`, `jf1_f4`, `jf2_s1`, `ja2_t1`, `jh2_c3`.
5. **`M-C05` (`P1/P2` — `data/tabooPack.json` & `data/wouldYouRatherPack.json` — 18 items):**
   - **Youth appropriateness leak (`P1`):** `wyr_512_010` (`"your clothes stay behind for 5 seconds"`) tagged `family_5_12` → move to adult tiers or replace drawback.
   - **3 Taboo root overlaps (`P1`):** `dsi_005` (`Rainbow`/`Rain`), `dsi_137` (`Open Bar`/`Bartender`), `dsi_141` (`Irish Goodbye`/`Bye`).
   - **Playability/balance fixes (`P2/P3`):** `dsi_048` (`Chameleon` too hard for K-5), `dsi_018` (`Invisible Cloak` → `Invisibility Cloak`), `10` lopsided WYR dilemmas (`wyr_512_009`, `wyr_512_013`, `wyr_ad_028`, `wyr_ad_034`, `wyr_spicy_014`, `wyr_spicy_017`, `wyr_spicy_012`, `wyr_spicy_006`, `wyr_ad_014`, `wyr_ad_023`), near-duplicate `wyr_spicy_010`, and `2` non-parallel phrasings (`wyr_512_002`, `wyr_ad_010`).
6. **`M-C06` (`P1/P2` — `data/fillInBlankPack.json`: Out of Context — 17 items):**
   - **12 prompt grammar slot mismatches** where `full of ___`, `hints of ___`, `held up ___`, `no more ___`, `ordered ___`, `buy ___`, `Find ___` break with gerund/singular response decks (`fib_p_ad_018`, `fib_p_ad_009`, `fib_p_k5_012`, `fib_p_k5_015`, `fib_p_k5_018`, `fib_p_sp_009`, `fib_p_sp_011`, `fib_p_sp_019`, `fib_p_ad_014`, `fib_p_ad_015`, `fib_p_ad_016`, `fib_p_ad_013`, `fib_p_512_003`).
   - **K-5 vocab & polish (4):** `fib_r_k5_053` (`cul-de-sac`), `fib_p_k5_008` (`evacuate`), `fib_r_ad_037` (misplaced modifier), `fib_r_sp_041` (`bedframe` → `bed frame`).

---

## Track C — QA Harness Hygiene & Regression Gates

- **`scripts/playtest_8p.js`:** Align Buzzer Blitz assertions to `A9`'s `ANSWER_JUDGE` reveal-then-judge phase and confirm `A9`/`A10` pass cleanly on every run.
- **`scripts/playtest_8p_browser.js`:** Replace Wedge Wars stall recovery `tv.reload()` with clicking `#exitGameBtn` (since Host reload intentionally re-syncs an active match) and raise 7-round match deadline to `360s`.
- **`scripts/audit_content_quality.js`:** Ensure `data/triviaPack.json` reads `pack.questions` (not `pack.items`) so all 168 Car Mode questions are scanned automatically.

---

## Layer 4 — Physical Living-Room Dress Rehearsal Checklist (Human Sign-Off)

Run this 10-minute real-device check over home Wi-Fi after shipping `A12.3a`, `A12.3b`, and `A11`:

- [ ] **Devices:** 1 TV/laptop (`1440×900` or `1920×1080`) + at least 1 physical **iPhone (Safari)** + 1 **Android phone (Chrome)** on the same LAN.
- [ ] **QR Scan & Join:** Scan the QR code on Wedge Wars TV and an `/arcade` room; confirm 1-tap join without typing a URL and zero `RATE_LIMITED` errors on refresh/rejoin.
- [ ] **Mobile Soft Keyboard & Spellcheck:** Open Free Text in Wedge Wars and Answer Input in Buzzer Blitz on iOS Safari + Android Chrome; verify native spellcheck/autocorrect bar appears, typing does not push `Submit` offscreen, and `Enter`/keyboard `Send` submits cleanly.
- [ ] **15-Second Phone Sleep / Screen Lock:** Lock a phone for 15 seconds mid-question in Wedge Wars and mid-vote/buzz in `/arcade`, unlock it, and confirm the active screen and remaining countdown recover without refreshing.
- [ ] **Audio & Car Mode Bluetooth:** Tap Sound On on TV and start Car Mode on a phone connected to Bluetooth/speaker; tap `Next →` and `Replay Audio` rapidly twice to verify zero audio overlap and no iOS autoplay freeze.
- [ ] **10-Foot Couch Legibility:** Stand 10 feet from the TV during Wedge Wars Answer Reveal, Buzzer Blitz 5×4 Board, Out of Context `JUDGE_PICK`, and Don't Say It! 4v4 Standings; confirm every player name, score, and active prompt is readable without squinting.

---

## Sources & Archived Drafts
- [partygame_stage2-8p-bug-sweep_review.md](docs/archive/partygame_stage2-8p-bug-sweep_review.md) *(superseded — Chat 1 `9cec93dc` / `multi_agent_bug_testing`)*
- [partygame_8p-playtest_review.md](docs/archive/partygame_8p-playtest_review.md) *(superseded — Chat 2 `5c5668fa` / `ambition_upgrade_bug_testing`)*
