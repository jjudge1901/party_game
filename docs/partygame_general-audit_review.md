---
project: partygame
topic:   general-audit
type:    review
status:  active
version: "01"
created: 2026-12-20
updated: 2026-12-20
tool:    antigravity
r_id:    R3
---

# party_game — General Code Audit (A4.1 Surface)

### Summary
- **Overall state:** Healthy — all `258/258` automated tests and live responsive browser checks (`1440/1024/768/390/320px`) pass with `0` High-severity defects and `0` console errors.
- **Biggest risk:** `server/engine/roomManager.js` still accepts arbitrary `totalRounds` (`1..12`), allowing an out-of-band client to mark extra prompts as used in SQLite before the `wouldYouRather` reducer clamps to odd rounds `[3, 5, 7]`.
- **Recommended first fix:** Start with `G1` (single-line phase-transition guard in `public/arcade/arcade.js:448-452` so `playHighScoreArpeggio()` does not replay on every `GAME_OVER` re-render), then `G2` and `G3`.

### Coverage
- **Read fully:** `package.json`, `docs/partygame_tasks.md`, `docs/partygame_doublejs-arcade-ui_plan.md`, `docs/partygame_brand_spec.md`, `public/shared/arcade-config.js`, `public/shared/games/wouldYouRather.js`, `public/shared/doublejs-theme.css`, `public/shared/arcade-audio.js`, `public/arcade/stageController.js`, `public/arcade/index.html`, `public/arcade/arcade.css`, `public/arcade/arcade.js`, `public/sw.js`.
- **Skimmed:** `server/engine/roomManager.js` (`L140-L260`, `L375-L520`), `public/shared/common.css` (`L1-L100`), `tests/audit_blind_m7_service_worker_network_first.test.js`, `tests/arcade_audit_c8_p5_s3_client.test.js`, `tests/arcade_a4_1_theme_stage_lobby.test.js`.
- **Skipped:** Legacy Wedge Wars (`public/host/*`, `public/player/*`, `server/gameManager.js`, `server/finalWager.js`, `server/roundTypes/*`), frozen Imposter (`server/imposterManager.js`), `/demo` (`public/arcade/demo.*`), and Car Mode (`public/arcade/car*`) — previously audited in `docs/partygame_all-audit_review.md` and tracked in `docs/partygame_tasks.md`.
- **Test command & result:** `npm test` → `tests 258, pass 258, fail 0` (`7.4s`).
- **Security audit tool:** `npm audit --omit=dev` → failed offline (`ENOTFOUND registry.npmjs.org`); could not verify online CVE advisories for the 4 runtime deps (`dotenv`, `express`, `qrcode`, `socket.io`).

### Findings
| ID | Lens | Severity | Finding | Evidence | Risk if changed | Status |
|---|---|---|---|---|---|---|
| G1 | crash / ux | Medium | `renderHostRoom()` calls `audio.playHighScoreArpeggio()` on every render while `isGameOver` is true, so any reconnect or state broadcast on the podium screen replays the 6-note fanfare. | `public/arcade/arcade.js:448-452` | Low | Fixed (`54e098d`) |
| G2 | structure / a11y | Medium | SVG cabinet hitboxes declare `role="button" tabindex="0"`, but `#djEntranceStage` only delegates `click` (not `Enter`/`Space` `keydown`), leaving keyboard-focused SVG hitboxes non-activatable. | `public/arcade/index.html:27-57`, `public/arcade/stageController.js:271-277` | Low | Fixed (`130ceec`) |
| G3 | structure | Medium | `roomManager.js` clamps `totalRounds` to `1..12` instead of `sanitizeRounds` (`[3, 5, 7]`), causing prompt-usage mismatch (`selectItemsForRoom`) if a client sends `8`–`12`; also `normalizeTotalRounds` duplicates `sanitizeRounds`. | `server/engine/roomManager.js:402,451`, `public/shared/arcade-config.js:163-169`, `public/shared/games/wouldYouRather.js:25-31` | Medium | Fixed (`70f15ed`) |
| G4 | perf / ux | Low | Entrance Floor `pointermove` parallax mutates `cameraEl.style.transform` synchronously without `requestAnimationFrame` throttling and does not reset to center on `pointerleave` (**suspected** perf impact on high-Hz mice). | `public/arcade/stageController.js:280-290` | Low | Fixed (`3064e31`) |
| G5 | general / ui | Low | `entrance_style_a.webp` retains baked-in corner chrome (`DOUBLE J'S ARCADE`, `SOUND ON`, `LITE MODE`) from the concept board behind the live interactive HUD buttons. | `public/assets/arcade/entrance_style_a.webp` (observed in live browser pass) | Low | Skipped — clean-plate artwork re-render deferred |
| G6 | security | Low | `npm audit --omit=dev` could not run offline (`ENOTFOUND registry.npmjs.org`); online CVE check for the 4 runtime deps remains unverified. | `package.json:16-21` | Low | Known — `docs/partygame_tasks.md:46` |

### Detail — High severity only
*None — `0` High-severity findings in the audited `A4.1` surface.*
