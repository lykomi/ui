---
name: maintain-guidance
description: Use when planning or implementing behavior changes, checking documentation drift or addressing prior guidance findings.
---

# Own the change through review

Start with the session checklist in docs/README.md. Load context for planned paths, then run impact on the actual diff. Coordinate overlapping guidance through the active Ledger plan where available. Share only neutral scope and counts.
Check each direct finding against the implementation. Fix related drift in this PR. Keep uncertain or independent findings open with evidence and a next step. Never mark a claim resolved from a matching name alone.
Update the owning manual, diagrams, applicable instructions and canonical skills together. Keep unchanged rules in one place. Verify examples and a negative scenario. Run finalize on the actual PR body before handoff.

Run `python3 scripts/guidance.py --changed origin/main --json`. Classify unmapped paths and read the applicable instructions. Compare the affected procedures below with the changed sources.
Find affected sections with `python3 scripts/guidance_index.py --source PATH`. For a task query, filter by role with e.g. `--role deploy`. Verify each proposed correction in the owning implementation. Similarity alone cannot establish correctness.


- Admin — read `SECURITY.md` and verify `.github/workflows/ci.yml`. Keep reports private and verify the review path.
- Deploy — read `CONTRIBUTING.md` and verify `.github/workflows/release-npm.yml`. Verify changesets and published packages before downstream use.
- Dev — read `CONTRIBUTING.md` and verify `package.json`. Verify the canonical plugin and both starter copies.

Update the owning manual and decision rules when behavior changes. Run `python3 scripts/guidance_sync.py --write` with PyYAML installed. Inspect the diff, run the role checks in `docs/README.md` and rerun without `--write`. Report unresolved drift. Never deploy or change permissions to validate documentation.
