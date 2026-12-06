---
project: partygame
topic:   game-arcade
type:    tasks
status:  active
version: "01"
created: 2026-12-06
updated: 2026-12-06
tool:    antigravity
r_id:    R29
spec:    docs/partygame_game-arcade_plan.md
asana:   unlinked
---

# party_game — Living Ticket Board

## Original Spec Tickets (T#)
- [ ] **T1** — [2026-11-29] | Bug | Fix CRLF line-ending assumptions in `tests/audit_c5_audio_null_ctx.test.js:10` and `tests/playtest_3p_ux_fixes.test.js:15` (hardcoded `\n` string checks fail on Windows CRLF checkouts; normalize with `\r?\n`).
- [ ] **T2** — [2026-11-29] | Feature | Speed follow-up: Build offline content-pack generator/validator CLI (`scripts/generate_packs.js`) to bulk-author and pre-verify Trivia, Jeopardy, Would You Rather, CAH/Apples-to-Apples, Taboo, Werewolf, and 221B packs.
- [ ] **T3** — [2026-11-29] | Feature | Range #1 (Wave 1 — Lifelines): Implement Mario-Kart rubber-band Hint & Co-op Phone-a-Friend token replenishment for trailing/`family_k5`/`family_5_12` players, awarding a shared helper bonus instead of taxing trailing scores.
- [ ] **T4** — [2026-11-29] | Feature | Range #2 (Wave 1 — Car Mode Audio): Implement radio-show `speechSynthesis` pacing for CarPlay/Bluetooth (audio stingers, clear pause before options, hands-free voice cadence).

## Approved Mid-Build Additions (A#)
- *(None yet — log approved mid-build scope additions here as `- [ ] **A1 [ADDED · YYYY-MM-DD]** ...` without derailing the active commit.)*

## Parked Ideas
- [2026-11-27] | TechDebt | G18 follow-up: Migrate deprecated `@google/generative-ai` SDK to `@google/genai` and run `npm audit --omit=dev` when online (package installs/CVE audit skipped offline).
- [2026-11-27] | Feature | Make the TV game countdown clock larger and more prominent across question, blitz, steal, and Final Wager screens.
- [2026-11-27] | Feature | Increase player avatar sizes on the TV display (lobby, in-game answer indicator row, reveal cards, and scoreboards) for better couch readability.
- [2026-11-27] | Feature | Add richer game-show visual graphics / illustrations (category banners, round-type artwork, animated background motifs, and podium visuals) on TV & phones.
- [2026-11-27] | Bug | Verify and harden consecutive multi-game playtesting for any remaining state/freshness edge cases (initial repeat-question fix shipped in `eb49a4a`: rotating sub-topics, 120-hint memory, live dedup top-up, and `data/.recent-questions.json` persistence).
- [2026-11-29] | Feature | Range #3 (Wave 2 — 221B Baker Street): Implement classroom "jigsaw" split clues where different players/pods receive halves of key clues so teams must negotiate out loud.
