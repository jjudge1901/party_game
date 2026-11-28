---
project: partygame
topic:   scripts
type:    index
status:  active
version: "02"
created: 2026-11-27
updated: 2026-11-27
tool:    antigravity
r_id:    R13
---

# Scripts Index — party_game

The script inventory required by `rules/40_workspace.md` §4. **Read this before writing any script.** If an existing script does the job, or does it with a flag, extend that one instead. No script may modify a source document (`N2`).

| Script | Does | Writes | Created |
|---|---|---|---|
| `scripts/smoke_playtest.js` | Boots server on ephemeral `PORT=0` for HTTP health checks, then runs an in-process 2-player 7-round Wedge Wars + reconnect + 3-player Imposter smoke playtest | stdout only | 2026-11-27 |

---

## Revision history

| Version | Date | Tool | R## | Change |
|---|---|---|---|---|
| 01 | 2026-11-27 | antigravity | R3 | Created — initial script inventory via `/create_project` |
| 02 | 2026-11-27 | antigravity | R13 | Registered `scripts/smoke_playtest.js` (Slice 1 reusable smoke playtest) |
