---
project: partygame
topic:   brand
type:    spec
status:  active
version: "04"
created: 2026-12-18
updated: 2026-12-26
---

# Double J's Arcade — Brand, Graphic & Audio Spec

## 1. Brand Identity & Trademark-Safe Naming

- **Platform Name:** `Double J's Arcade` (replaces working name `GameArcade`)
- **Universal 2× Bonus Mechanic:** The **`JJ` gold coin stamp + synth stinger** across every game.
- **Lineup (7 Cabinets across 3 Waves):**

| Wave | Cabinet Title | Replaces | `JJ` 2× Signature Mechanic |
|---|---|---|---|
| **Wave 1** | **Wedge Wars** | *(kept)* | **Double J Pick** (replaces *Switchagories*) — drop your `JJ` token on any category for 2× points |
| **Wave 1** | **Split Decision** | *Would You Rather* | **JJ 2× Majority / Spotlight** — glowing `JJ` stamp boosts majority or spotlight round payout |
| **Wave 1** | **Buzzer Blitz** | *Jeopardy Buzz-In* | **Double J** (replaces *Daily Double*) — `JJ` gold logo flash + `"Wager up!"` (no extra mechanic name on screen) |
| **Wave 2** | **The Sherlock File** | *221B Baker Street* | Back-aisle `"COMING SOON"` cabinet |
| **Wave 2** | **Out of Context** | *Fill-in-the-Blank / CAH* | Back-aisle `"COMING SOON"` cabinet |
| **Wave 3** | **Don't Say It!** | *Team Taboo* | Back-aisle `"COMING SOON"` cabinet |
| **Wave 3** | **Midnight Howl** | *One-Night Werewolf* | Back-aisle `"COMING SOON"` cabinet |

**Explicitly excluded trademarked terms:** `Jeopardy!`, `Daily Double`, `Switchagories`, `Scattergories`, `221B Baker Street`, `Taboo`, `One-Night Werewolf`, `Apples to Apples`, `Cards Against Humanity`.

---

## 2. Primary Visual Style (Style B Locked + `LITE MODE`)

**Locked Decision (`2026-12-26`):** **Style B · Rough 16-Bit Pixel Arcade** is the sole active visual system across all Double J's Arcade surfaces (`/arcade`, `/demo`, `/arcade/car`, `/wedge-wars/tv`, `/player`), paired with **`LITE MODE`** for low-GPU / reduced-motion devices. **Style A (Lo-Fi 1980s Analog Diorama)** is retired from the live UI (its toggles and analog CSS/SVG overrides are removed); historical Style A concept boards remain archived in `docs/assets/` for reference.

### Style B · Rough 16-Bit Pixel Arcade *(Primary — Sole Active Theme)*
Inspired by 1988–1991 Sega, Capcom, and LucasArts pixel art.
- **Mood & Texture:** Crisp chunky pixels (`image-rendering: pixelated`), hand-dithered color panels, retro rainbow woodgrain cabinet stripes (`#d94b38`, `#e89c30`, `#f0d048`, `#2e8c7e`), dark speckled geometric arcade carpet, 16-bit character portrait frames, and a clean full-width 8-bit bottom HUD bar (`ESC: BACK TO FLOOR | <CONTEXT ACTION> | SOUND: ON`).
- **Color Tokens:**
  - `--dj-b-bg`: `#141226` (deep arcade navy-indigo)
  - `--dj-b-wood`: `#5c3822` / `#3a2114` (pixel woodgrain)
  - `--dj-b-crt-bg`: `#152442` (dithered CRT blue-slate)
  - `--dj-b-ink`: `#fff9e8` (crisp pixel cream)
  - `--dj-b-gold`: `#f5c23b` (`JJ` pixel coin, `PRESS START!`, cursor arrow)
  - `--dj-b-blue`: `#2878e0` (stepped-pixel Option A)
  - `--dj-b-red`: `#dc3e38` (stepped-pixel Option B)
  - `--dj-b-green`: `#34d068` (`OK` ready lamp)

### Style A · Lo-Fi 1980s Analog 3D Diorama *(Retired Reference Only)*
Retained in `docs/assets/` as historical design exploration (`v01`–`v03`); no longer exposed in live UI toggles or active stylesheets.

### `LITE MODE` (Accessibility & Low-GPU Fallback)
- Disables CRT scanlines, film grain, cursor parallax, pixel animations, opening doors overlay, and camera zoom animations.
- Renders flat high-contrast matte surfaces using Style B's color tokens for older smart TVs, low-battery phones, and `prefers-reduced-motion: reduce`.

### Style B Opening Sliding Doors & Entrance Ambience *(Locked `2026-12-26` · Option 1 + 3 Hybrid)*
Reference visuals: `docs/assets/doublejs_doors_opt1_glass_sliding.jpg` (sliding door structure) + `docs/assets/doublejs_doors_opt3_push_pull_neon.jpg` (neon storefront signage).
- **Door Visuals:** Fits inside `entrance_style_b.webp`'s wooden archway under the `DOUBLE J'S ARCADE` + `JJ` marquee. Automatic gunmetal/indigo steel-framed semi-frosted dark-tinted sliding glass double doors (allowing dim glowing cabinet silhouettes to peek through), topped by a 4-color retro rainbow stripe transom (`#d94b38`, `#e89c30`, `#f0d048`, `#2e8c7e`) + motion sensor bar, a split gold pixel `JJ` crest across the center seam, a glowing red-and-cyan pixel neon `OPEN` sign inside the left glass pane, gold pixel `ARCADE · TOKENS` lettering on the right pane, and a blinking `ENTER ARCADE` prompt badge.
- **Trigger, Cadence & Motion:** Starts quiet outside the closed doors once per browser session (`sessionStorage`). A single tap/click anywhere or `Enter`/`Space` unlocks Web Audio, flashes a brief light-crack along the seam (`~150ms`), and slides both doors briskly apart (`~1.0–1.2s` total) with a gentle "step inside" camera push-in (`scale(0.96) -> scale(1)`). A second tap/key mid-animation snaps doors open instantly. Automatically bypassed on `/join/:code`, saved host/seat reconnects, `#host`/`#join`, `← FLOOR (ESC)` returns, `LITE MODE`, and `prefers-reduced-motion: reduce`.
- **Showcase Replay Pill (Temporary):** Include a subtle, easily removable `🚪 DOOR` replay pill in the bottom-right Entrance Floor toggle bar so the intro can be replayed for friends and family without reloading.
- **Audio Arc (Quiet → Lively Floor → Quiet at Cabinet):** Completely silent while doors are closed. Opening bursts into lively arcade ambience using a hybrid engine: procedural Web Audio in `public/shared/arcade-audio.js` (door slide/latch, metallic quarter-dispenser clinks, skee-ball roll/bell chimes, distant retro cabinet bleeps — 100% offline) layered seamlessly with an auto-detected optional drop-in local audio clip (`public/assets/audio/arcade_ambience.ogg` or `.mp3`) for real crowd chatter & room tone. Ambience stays lively on the Entrance Floor and fades down/out cleanly as soon as the player walks up to a cabinet (or toggles `SOUND: OFF`).

---

## 3. Typography Stack

| Role | Style A (Analog Diorama) | Style B (16-Bit Pixel) | Sizing / Notes |
|---|---|---|---|
| **Wordmark & Marquee** | `Archivo` (700–800, wide uppercase) | `Press Start 2P` / `Silkscreen` | `letter-spacing: 0.06em` |
| **CRT HUD, Codes & Timers** | `VT323` / `Courier Prime` (tabular-nums) | `Press Start 2P` / `VT323` | Dot-matrix glow on `CHET` & countdowns |
| **Minimal Corner Nav** | `Courier Prime` (uppercase, `0.12em` tracking) | `Silkscreen` / `VT323` | `>= 12px` minimum |
| **Question & Dilemma Body** | `Archivo` / `Inter` (700, high contrast) | `VT323` / `Archivo` (700) | Couch-readable from 10 ft (`>= 24px` on TV) |

---

## 4. Spatial Navigation & Camera Transitions

1. **Entrance Floor (`/arcade`):**
   - Full-viewport diorama showing the `DOUBLE J'S ARCADE` archway, `Wedge Wars`, `Split Decision`, and `Buzzer Blitz` cabinets in the foreground, plus dimmer `COMING SOON` Wave 2–3 cabinets and the `TOKENS` machine in the back aisle.
   - Subtle pointer parallax (`±1.5%` pan) on desktop; tap-to-select cabinet on touch/TV remotes; `1`–`3` keyboard quick-jump.
2. **Two-Stage Walk-Up → Full-Screen TV Takeover (`~450–600ms`, `cubic-bezier(0.22, 1, 0.36, 1)`):**
   - **Stage 1 (Cabinet Walk-Up):** Clicking a cabinet pans and scales the camera down the arcade aisle to stand in front of that cabinet's woodgrain bezel (`4`, `5`, `6`).
   - **Stage 2 (Full-Screen TV Takeover — `4.1`, `5.1`, `6.1`):** Entering active play zooms all the way into a full-bleed `16:9` TV takeover that preserves the curved glass CRT tube feel while maximizing couch readability:
     - **Left ~75% (`4:3` Curved CRT Tube):** Full-height game screen framed by a thin worn metal CRT bezel with subtle tube curvature, phosphor bloom, and faint scanlines.
     - **Right ~25% (Player Info Hardware Sidebar):** Brass `JJ` coin + dot-matrix `ROOM: CHET` readout above stacked recessed player cards (live scores, lock-in LED dots, and game-specific status).
   - **Wedge Wars Pie Rule:** In `Wedge Wars`, earned pie pieces are **ONLY ever shown in a 6-slice circle** (lit colored slices vs. dark empty slices) — never as a horizontal row of pips, bars, or triangles.
   - **Host Lobby + Cabinet Settings (`2.1`):** Opening a cabinet enters the Host Lobby with defaults ready to launch (`ROOM: CHET` + QR + seated players + `PRESS START TO PLAY` inside the `4:3` CRT). The `25%` hardware sidebar acts as a tactile **Arcade Operator Settings Panel**:
     - `ROUNDS`: **`3`, `5`, `7` (odd rounds only)** — never even round counts.
     - `AUDIENCE`: `Kids K–5` · `Family 5–12` · `Adult` · `Hard`.
     - `VIBE`: `Classic` · `Silly` · `18+` *(server-locked off for Kids/Family)*.
     - `MODE`: `Live` · `Demo` (bot sandbox), plus game-specific hardware toggles (`FINAL WAGER: ON` for `Wedge Wars`, `HOST MC JUDGE: ON` for `Buzzer Blitz` via private `mcControlState` answer + `Correct`/`Wrong` view).
   - **Split Decision Scoring + `JJ` 2×:** `split_vote` awards `+50` majority / `+25` minority / `+50` exact tie; `predict_spotlight` awards `+100` correct guesser / `+50` spotlight player. `JJ` 2× rounds double those round payouts.
   - Pressing `ESC` or clicking `← ARCADE FLOOR` reverses the camera pull-back to the entrance floor.
   - Under `prefers-reduced-motion: reduce` or `LITE MODE`, transitions snap cleanly (`0ms` crossfade).
3. **Phone Controller & Eyes-Up `"LOOK UP!"` Lockout:**
   - **Join:** Walnut/pixel bezel with big dot-matrix `ROOM CODE` (`CHET`), name input, and tactile `INSERT QUARTER & JOIN` button.
   - **Active Play:** Oversized backlit physical-style push-buttons (`A` blue / `B` red, buzzer button, or category picker) plus the gleaming `JJ 2X` coin button when available.
   - **Eyes-Up Lockout:** Calm dark blackout screen with the brass/pixel `JJ` coin, glowing upward arrow, and `LOOK UP! / VOTE LOCKED · WATCH THE CABINET` so eyes return to the TV.

---

## 5. Audio & `JJ` Stinger Spec (`SOUND ON` / `OFF`)

Synthesized cleanly via Web Audio API (zero external audio file bloat; respects autoplay unlock on first click and `SOUND ON` toggle):
- **Entrance Ambience (optional subtle low-volume bed):** Soft warm CRT/arcade room hum (`-28 dB`, muted by default until user enables `SOUND ON`).
- **Join Room (`INSERT QUARTER`):** Crisp metallic coin-drop clink (`2.4 kHz` → `1.8 kHz` dual-tone ping).
- **Cabinet Walk-Up:** Low CRT degauss thump + subtle relay click.
- **Phone / Buzzer Press:** Tactile mechanical micro-switch clack + short arcade blip.
- **Universal `JJ` 2× Stinger:** Punchy 4-note 1980s FM/square-wave brass fanfare (`C5 → E5 → G5 → C6` with warm octave shimmer) paired with the gold `JJ` logo flash (`"Wager up!"` in `Buzzer Blitz`, `Double J Pick` drop in `Wedge Wars`, and `JJ 2X` reveal in `Split Decision`).
- **Match Complete (`HIGH SCORES`):** Short celebratory retro arpeggio + soft coin-tally tick.

---

## 6. Locked Wave 1 Visual Reference Manifest (28 Boards)

All 28 reference boards are committed in `docs/assets/`:

| Surface | Style A (Lo-Fi 1980s Analog Diorama) | Style B (Rough 16-Bit Pixel Arcade) |
|---|---|---|
| **Arcade Entrance / Lobby Floor** | `docs/assets/doublejs_style_a_entrance.jpg` | `docs/assets/doublejs_style_b_entrance.jpg` |
| **Host Room Lobby (QR + `CHET`)** | `docs/assets/doublejs_lobby_style_a.jpg` | `docs/assets/doublejs_lobby_style_b.jpg` |
| **`HIGH SCORES` Winner Podium** | `docs/assets/doublejs_highscores_style_a.jpg` | `docs/assets/doublejs_highscores_style_b.jpg` |
| **Phone Kit (Join · Controller · `LOOK UP!`)** | `docs/assets/doublejs_phone_kit_style_a.jpg` | `docs/assets/doublejs_phone_kit_style_b.jpg` |
| **`Split Decision` — Active Cabinet** | `docs/assets/doublejs_style_a_cabinet.jpg` | `docs/assets/doublejs_style_b_cabinet.jpg` |
| **`Split Decision` — Vote-Split Reveal** | `docs/assets/doublejs_split_decision_reveal_style_a.jpg` | `docs/assets/doublejs_split_decision_reveal_style_b.jpg` |
| **`Wedge Wars` — `Double J Pick` Wheel** | `docs/assets/doublejs_wedge_wars_style_a.jpg` | `docs/assets/doublejs_wedge_wars_style_b.jpg` |
| **`Wedge Wars` — Live Trivia + Lifelines** | `docs/assets/doublejs_wedge_wars_action_style_a.jpg` | `docs/assets/doublejs_wedge_wars_action_style_b.jpg` |
| **`Buzzer Blitz` — Grid + `JJ` `"Wager up!"`** | `docs/assets/doublejs_buzzer_blitz_style_a.jpg` | `docs/assets/doublejs_buzzer_blitz_style_b.jpg` |
| **`Buzzer Blitz` — Live Clue + Buzzer Lock** | `docs/assets/doublejs_buzzer_blitz_action_style_a.jpg` | `docs/assets/doublejs_buzzer_blitz_action_style_b.jpg` |
| **`Wedge Wars` 4.1 — Full-Screen TV Takeover (`Double J Pick` Wheel)** | `docs/assets/doublejs_ww_4_1_fullscreen_wheel.jpg` | *(Style B TBD)* |
| **`Wedge Wars` 5.1 — Full-Screen TV Takeover (Live Trivia + Lifelines)** | `docs/assets/doublejs_ww_5_1_fullscreen_trivia.jpg` | *(Style B TBD)* |
| **`Wedge Wars` 6.1 — Full-Screen TV Takeover (`HIGH SCORES` + Final Wedges)** | `docs/assets/doublejs_ww_6_1_fullscreen_highscores.jpg` | *(Style B TBD)* |
| **Host Lobby 2.1 — Full-Screen TV Takeover + Cabinet Settings** *(code enforces `3, 5, 7` odd rounds only)* | `docs/assets/doublejs_lobby_2_1_settings_style_a.jpg` | *(Style B TBD)* |
| **`Buzzer Blitz` 4.1 — Full-Screen TV Takeover (Grid + `JJ` `"Wager up!"`)** | `docs/assets/doublejs_bb_4_1_fullscreen_grid.jpg` | *(Style B TBD)* |
| **`Buzzer Blitz` 5.1 — Full-Screen TV Takeover (Live Clue + Buzzer Lock)** | `docs/assets/doublejs_bb_5_1_fullscreen_clue.jpg` | *(Style B TBD)* |
| **`Split Decision` 4.1 — Full-Screen TV Takeover (A vs. B Dilemma)** | `docs/assets/doublejs_sd_4_1_fullscreen_dilemma.jpg` | *(Style B TBD)* |
| **`Split Decision` 5.1 — Full-Screen TV Takeover (Vote-Split Reveal)** | `docs/assets/doublejs_sd_5_1_fullscreen_reveal.jpg` | *(Style B TBD)* |

## Sources
- `docs/partygame_tasks.md` (`A4`)
- Visual inspiration reference: `https://felixrieseberg.com/` (tactile analog CRT diorama, camera swoops, minimal monospace HUD, `LO-FI` fallback)

## Changelog
- **v04 (2026-12-26 · R3–R7):** Locked **Style B · Rough 16-Bit Pixel Arcade** + **`LITE MODE`** as the sole active visual theme across all 5 surfaces; retired Style A UI toggles and analog overrides (preserving historical Style A reference boards in `docs/assets/`); locked the **Option 1 + 3 Hybrid Style B Opening Sliding Doors & Entrance Ambience Spec** (`docs/assets/doublejs_doors_opt1_glass_sliding.jpg`, `docs/assets/doublejs_doors_opt3_push_pull_neon.jpg`).
- **v03 (2026-12-19 · R42):** Added Host Lobby + Cabinet Settings (`2.1`, locking `3, 5, 7` odd rounds only), `Buzzer Blitz` Host MC Judge + `4.1`/`5.1` TV takeover boards, `Split Decision` scoring + `4.1`/`5.1` TV takeover boards (28 total boards).
- **v02 (2026-12-19 · R35):** Added Two-Stage Zoom → Full-Screen TV Takeover (`4:3` curved CRT tube + `25%` Player Info Sidebar), locked the `Wedge Wars` circular-pie-only rule, and added `4.1`, `5.1`, and `6.1` reference boards (23 total).
- **v01 (2026-12-18 · R31):** Initial locked brand, graphic, typography, spatial camera, audio/stinger spec, and 20-board Wave 1 reference manifest for `Double J's Arcade`.
