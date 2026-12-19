---
project: partygame
topic:   doublejs-arcade-ui
type:    plan
status:  active
version: "01"
created: 2026-12-19
updated: 2026-12-19
tool:    antigravity
r_id:    R51
---

# Double J's Arcade (`A4`) — Engineering Plan

## 0. Context, Constraints & Locked Decisions
- **Goal:** Rebrand and upgrade the live Wave 1 UI (`public/arcade/*`, `public/arcade/demo.*`, and targeted Wedge Wars skinning in `public/host/*` + `public/player/*`) to **Double J's Arcade** (`docs/partygame_brand_spec.md` `v03` + 28 locked reference boards in `docs/assets/doublejs_*.jpg`).
- **Stack & Guardrails:** Zero-build vanilla HTML/CSS/JS, Node `>=24`, strictly `4` runtime npm deps (`dotenv`, `express`, `qrcode`, `socket.io` per `R2`), `220` passing tests, `server/gameManager.js` `< 2,400` lines (`2,386`), `server/index.js` `< 550` lines (`524`), `server/imposterManager.js` frozen (`R20`), and zero rewrite of the 6,107-line Wedge Wars JS engine (`R24`).
- **Locked Rendering Choice (Pass 0):** **Layered Illustrated Stage + CSS Camera Rig** (zero external libraries; rejected Three.js WebGL models to keep smart-TV/phone perf high, zero new deps, and 1:1 fidelity with the 28 locked boards).

---

## 1. Challenge & Key Assumptions
- **Minimization (`rules/70_coding.md`):** Native CSS custom properties, `transform: translate3d()/scale()`, inline SVG hitboxes, and Web Audio API cover 100% of the visual, spatial, and sound requirements with `0` new dependencies. Existing `createWedgePie()` in `public/host/host.js` is reused (preserving `tests/g23_svg_and_offline_fonts.test.js`) rather than duplicated.
- **Weakest Assumptions & Falsifiers:**
  1. `[ASSUMPTION]` Both `entrance_style_a.webp` (lossy WebP) and `entrance_style_b.webp` (near-lossless WebP / indexed PNG) stay `< 200 KB` at `1600×900` without visible banding or pixel smear. *Falsifier:* Visual inspection at `1440×900` shows chroma ringing or file size exceeds `200 KB`.
  2. `[ASSUMPTION]` Skinning `public/host/` and `public/player/` via an additive CSS token layer + circular pie enforcement will not regress Wedge Wars's 17 screens or `220` tests. *Falsifier:* `npm test` or `look.mjs` at `1440/1024/768/390/320px` reports layout overflow or test failures.

---

## 2. Architecture & Design

### Components (Single Responsibility)
1. **Theme & Hardware Layout Layer (`public/shared/doublejs-theme.css`):**
   - Defines CSS custom properties for `[data-theme="analog"]` (Style A), `[data-theme="pixel"]` (Style B), and `[data-lite="true"]` (`LITE MODE`), persisted in `localStorage` (`dj_theme`, `dj_lite`, `dj_sound`).
   - Implements `.dj-takeover-shell` (`4:3` curved glass CRT on left `75%` + `minmax(280px, 25%)` recessed hardware sidebar on right at `>= 1024px`; stacks/switches to handheld phone mode below `1024px`).
   - **Hard CSS rules:** Zero external Google Fonts `@import` (offline/LAN parity per `g23`), zero `blur(>= 50px)` filters (per `arcade_audit_low_perf.test.js`), and CRT scanlines/vignette strictly restricted to the bezel/background — **never** overlaid on `#hostQrImg` or readable body copy.
2. **Spatial Stage & Camera Rig (`public/arcade/stageController.js`):**
   - Manages 3 spatial states on `/arcade`: `ENTRANCE` → `CABINET_WALKUP` (`480ms` CSS `transform-origin`/`scale` zoom + `120ms` CRT phosphor flash) → `TV_TAKEOVER`.
   - Uses a locked `aspect-ratio: 16 / 9` wrapper with **per-theme SVG hitbox polygons** (`viewBox="0 0 1600 900"`) so cabinet clicks never drift between Style A and Style B or across `16:9`/`16:10`/`21:9` monitors.
   - **Direct-entry & reconnect bypass:** Immediately skips `ENTRANCE` when `location.pathname` matches `/join/:code` or `sessionStorage` has an active host/seat session (`savedHost`/`savedSeat`).
   - **Input & motion safety:** `1`/`2`/`3` and `ESC` hotkeys ignore focused `<input>`, `<select>`, and `<textarea>` elements; `prefers-reduced-motion: reduce` and `LITE MODE` snap transitions cleanly (`0ms`, parallax off).
3. **Web Audio Arcade Synth (`public/shared/arcade-audio.js`):**
   - Zero-dep procedural Web Audio synthesizer unlocked on first user gesture and muted by default until `SOUND ON` is enabled (`localStorage`): `playCoinDrop()`, `playCabinetDegauss()`, `playButtonClack()`, `playJJStinger()` (`C5→E5→G5→C6` 4-note brass fanfare), and `playHighScoreArpeggio()`.
4. **Brand Labels & Odd-Rounds Enforcement (`public/shared/arcade-config.js` + `public/shared/games/wouldYouRather.js`):**
   - Adds `BRAND_LABELS` (`Double J's Arcade`, `Split Decision`, `Wedge Wars`, `Buzzer Blitz`, `Double J Pick`, `Double J`) while keeping internal wire keys (`would_you_rather`, `switchagories`) untouched.
   - Enforces `ALLOWED_ROUNDS = [3, 5, 7]` (odd rounds only) in both UI selectors and reducer normalization.
5. **Optimized Runtime Backdrops (`public/assets/arcade/`):**
   - `entrance_style_a.webp` and `entrance_style_b.webp` (`1600×900`, `< 200 KB` each) exported from the locked `docs/assets/` boards, plus `public/sw.js` cache-version bump & precache registration.

### What Will Not Change
- `server/gameManager.js` (`2,386` lines), `server/index.js` (`524` lines), `server/imposterManager.js` (frozen per `R20`), and all Socket.IO event names.
- All existing DOM IDs asserted by the `220` tests (`#hostRoomCode`, `#launchRoundsSelect`, `#demoVoteABtn`, `#hostAuthCard`, etc.).
- `public/host/host.js` (`createWedgePie()`) and `public/player/player.js` game loops (skinned via CSS + display copy only per `R24`).

### Backwards Compatibility & Scale
- Pure additive CSS/JS + backwards-compatible DOM/wire keys; each slice rolls back cleanly via `git revert` with zero SQLite schema changes.
- At 10× scale (~150 rooms): static backdrops and CSS/JS are CDN-cacheable with immutable headers and add zero server CPU load.

---

## 3. Not Building Now
- **`Buzzer Blitz` game engine (`T5`)** — shown as a `"COMING SOON"` cabinet on the Entrance Floor during `A4`; built in its own ticket (`T5`).
- **Waves 2 & 3 (`T6`–`T9`)** — shown as dim back-aisle `"COMING SOON"` cabinets.
- **Three.js 3D WebGL models** — rejected in Pass 0.
- **Blind Audit server fixes (`H3`–`M11` on `main`)** — separate security track (`N8`).
- **Wedge Wars JS engine rewrite** — ruled out by `R24`.

---

## 4. Independent Stress Test Revisions (Pass 5 — Steel & Straw Men)
Independent subagent (`685fe4f0`) returned **Conditionally Viable** with 0 deal-breakers and 3 non-deal-breaker weakest links — **all 3 folded into the design above:**
1. *Direct-route `/join/:code` & reconnect collision + `820px–1024px` sidebar squeeze* → **Fixed:** Added explicit `ENTRANCE` bypass for `/join/:code` & active `savedHost`/`savedSeat`, raised desktop takeover breakpoint to `>= 1024px` with `minmax(280px, 25%)` sidebar clamp, and guarded hotkeys against focused inputs.
2. *Single SVG hitbox drift across Style A/B & JPEG compression smear on Style B pixel art* → **Fixed:** Locked `aspect-ratio: 16 / 9` stage wrapper with per-theme SVG hitbox polygons, and switched runtime backdrops to `WebP` (near-lossless for Style B, `< 200 KB` budget).
3. *`public/sw.js` stale cache, `/demo` brand split, and `createWedgePie()` duplication (`g23`)* → **Fixed:** Added `public/sw.js` cache bump to Slice 1, scheduled `/demo` immediately as Slice 2, kept CRT scanlines off `#hostQrImg`, and reused `host.js`'s existing `createWedgePie()`.

**Kill Criteria:** Pivot to flat `LITE MODE` cabinet cards as default if backdrops exceed `200 KB` with visible smear or if `look.mjs` fails zero-overflow / QR scannability across `1440/1024/768/390/320px` after 2 layout iterations.

---

## 5. Proposed Slice Breakdown (One Slice per Commit)

- **Slice 1 (`A4.1` — Core Theme, Entrance Stage, `2.1` Host Lobby & `sw.js`):**
  - *Creates:* `public/shared/doublejs-theme.css`, `public/arcade/stageController.js`, `public/shared/arcade-audio.js`, `public/assets/arcade/entrance_style_{a,b}.webp`.
  - *Edits:* `public/shared/arcade-config.js`, `public/shared/games/wouldYouRather.js` (`ALLOWED_ROUNDS = [3, 5, 7]`), `public/arcade/index.html`, `public/arcade/arcade.css`, `public/arcade/arcade.js`, `public/sw.js`.
  - *Done When:* Entrance Floor + per-theme SVG walk-up + `2.1` Host Lobby (`4:3` CRT + `25%` Operator Settings Sidebar with `3/5/7` odd rounds) + `Style A / Style B / LITE MODE` + `SOUND ON` work; `/join/:code` and host-reclaim bypass `ENTRANCE`; `npm test` (`220+` pass) and `look.mjs` (`1440/1024/768/390/320px`) report `0` overflow (`#hostAuthCard` fixed).
- **Slice 2 (`A4.2` — `/demo` Full-Screen TV Takeover & Handheld Phone Controller):**
  - *Edits:* `public/arcade/demo.html`, `public/arcade/demo.css`, `public/arcade/demo.js`, `public/arcade/wyrRenderer.js`.
  - *Done When:* `/demo` renders `Split Decision` in the `4:3` CRT + `25%` Player Sidebar alongside the Style A/B handheld Phone Controller (`PRESS A OR B!` → `LOOK UP!`), `Under the Hood` inspector stays tucked in a corner pill, `JJ` 2× visual/audio cue triggers on reveal, `npm test` & `look.mjs` pass with `0` overflow.
- **Slice 3 (`A4.3` — Wedge Wars Skin, Circular-Only Pie Wedges & `Double J Pick` Copy):**
  - *Edits:* `public/host/index.html`, `public/host/host.css`, `public/player/index.html`, `public/player/player.css`, and minimal display-label updates in `public/host/host.js` / `public/player/player.js` (reusing `createWedgePie()`, zero engine rewrite).
  - *Done When:* Wedge Wars TV & Phone adopt Style A/B theme tokens, display `Double J Pick` (keeping internal `switchagories` key), enforce `3, 5, 7` odd rounds, render earned wedges **only** as 6-slice circular pies, and all `220+` tests (including `g5_switchagories` & `g23_svg_and_offline_fonts`) pass.
- **Slice 4 (`A4.4` — Spec Fold & Plan Archive Cleanup):**
  - *Done When:* Fold shipped `A4` changes from `docs/partygame_doublejs-arcade-ui_plan.md` into `docs/partygame_spec.md`, `git mv` this plan into `docs/archive/` with `status: superseded`, and mark `A4` `[x]` in `docs/partygame_tasks.md`.

## Changelog
- **v01 (2026-12-19 · R50):** Initial `/eng_review` architectural plan for `A4` incorporating all 3 Pass 5 Steel & Straw Men stress-test revisions.
