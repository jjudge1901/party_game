---
project: partygame
topic:   artifacts
type:    index
status:  active
version: "11"
created: 2026-11-27
updated: 2026-11-29
tool:    antigravity
r_id:    R26
---

# Artifact Index — party_game

The register of what exists in this project (`rules/30_artifacts.md` §4). Update on creation and on every change; **never delete a row** — mark it `superseded`.

---

## Artifacts

| Artifact | Type | Status | Version | R## | Summary |
|---|---|---|---|---|---|
| `docs/partygame_artifacts_index.md` | index | active | 01 | R3 | This file — register of project artifacts |
| `docs/partygame_handoff.md` | handoff | active | 01 | R3 | Single project continuity file (`Current State`, `Locked Decisions`, `Corrections`) |
| `scripts/partygame_scripts_index.md` | index | active | 01 | R3 | Script inventory (`40_workspace.md` §4) |
| `docs/partygame_general-audit_review.md` | review | active | 06 | R12 | General read-only code audit (11 High, 9 Medium, 4 Low; all 24 Fixed G1–G24) |
| `docs/partygame_wedge-wars-upgrade_plan.md` | plan | active | 01 | R13 | Mid-Project `/eng_review` architecture plan for 4-pillar Wedge Wars upgrade (stress-tested) |
| `docs/partygame_game-arcade_plan.md` | plan | active | 03 | R26 | `/kickoff_eng_review` + `/plan` architecture, zero-runtime-token pack strategy, cloud services guide, & 8-layer security spec |

---

## Revision history

| Version | Date | Tool | R## | Change |
|---|---|---|---|---|
| 01 | 2026-11-27 | antigravity | R3 | Created — initial project scaffold and wedge-wars migration via `/create_project` |
| 02 | 2026-11-27 | antigravity | R6 | Registered `docs/partygame_general-audit_review.md` |
| 03 | 2026-11-27 | antigravity | R7 | Updated `docs/partygame_general-audit_review.md` to v02 (`G1` marked Fixed `e77eb13`) |
| 04 | 2026-11-27 | antigravity | R9 | Updated `docs/partygame_general-audit_review.md` to v03 (`G2`, `G3` marked Fixed) |
| 05 | 2026-11-27 | antigravity | R10 | Updated `docs/partygame_general-audit_review.md` to v04 (`G4`, `G5`, `G6` marked Fixed) |
| 06 | 2026-11-27 | antigravity | R11 | Updated `docs/partygame_general-audit_review.md` to v05 (`G7`–`G16` marked Fixed) |
| 07 | 2026-11-27 | antigravity | R12 | Updated `docs/partygame_general-audit_review.md` to v06 (`G17`–`G24` marked Fixed; 24/24 complete) |
| 08 | 2026-11-27 | antigravity | R13 | Registered `docs/partygame_wedge-wars-upgrade_plan.md` v01 (Mid-Project `/eng_review` plan) |
| 09 | 2026-11-29 | antigravity | R24 | Registered `docs/partygame_game-arcade_plan.md` v01 (`GameArcade` `/kickoff_eng_review` + `/plan`) |
| 10 | 2026-11-29 | antigravity | R25 | Updated `docs/partygame_game-arcade_plan.md` to v02 with step-by-step zero-website cloud deployment guide, cost breakdown, and `Dockerfile`/`render.yaml`/`fly.toml` specs |
| 11 | 2026-11-29 | antigravity | R26 | Updated `docs/partygame_game-arcade_plan.md` to v03 adding zero-runtime-token pre-generated pack strategy, services inventory, and 8-layer security protocol stack |
