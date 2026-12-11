# RiskyReign verification map

This directory is the maintained source for verifying the user-facing behavior
of RiskyReign (RiskOfCatan). Read the index before driving the app, then use
the matching feature file as the recipe.

## Baseline preconditions

- Build once at the repo root: `npm run build` (common → backend → ui).
- Launch one isolated server per run:
  `RR_PORT=39001 .cursor/skills/verify-riskyreign/scripts/launch.sh /tmp/rr-verify-<run>`.
  The launcher sets `STARTING_RESOURCES=20` (players join with a full hand) and
  refuses a port that already has a listener.
- `scripts/doctor.sh <workdir>` must exit 0 before driving.
- Never drive an instance that was not started by this verification run.

## Driving conventions

- Protocol journeys (the default): one `scripts/drive.mjs --scenario <name>`
  run per feature; every assertion prints PASS/FAIL and lands in `result.json`.
- UI journeys (rendered-surface proofs only): drive the built UI served at
  `http://127.0.0.1:<port>/` in a real browser; prefer visible controls
  (`Create Game`, `Join Game`, `Start Game`, board clicks) over coordinates.
- Capture the action AND the resulting state; verify side effects (resource
  deltas, phase transitions) alongside what's visible.
- Evidence survives cleanup; `cleanup.sh` never touches evidence dirs.

## Proof and skip reporting

- A protocol proof is complete when `result.json` shows every check PASS.
- A UI proof includes a screenshot with the app identity visible.
- Record the scenario/feature and the entry point used with every artifact.
- Report an unreachable path with the attempted command and the unmet
  precondition — never weaken a journey to make it pass.
