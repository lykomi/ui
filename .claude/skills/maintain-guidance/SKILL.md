---
name: maintain-guidance
description: Reconcile admin, deployment and development guidance with implementation changes before handoff. Use for documentation drift or failed guidance checks.
---

# Review a behavior change

Run `python3 scripts/guidance.py --changed origin/main --json`. Classify unmapped paths and read the applicable instructions. Compare the affected procedures below with the changed sources.
Find affected sections with `python3 scripts/guidance_index.py --source PATH`. For a task query, filter by role with e.g. `--role deploy`. Verify each proposed correction in the owning implementation. Similarity alone cannot establish correctness.


- Admin — read `SECURITY.md` and verify `.github/workflows/ci.yml`. Keep reports private and verify the review path.
- Deploy — read `CONTRIBUTING.md` and verify `.github/workflows/release-npm.yml`. Verify changesets and published packages before downstream use.
- Dev — read `CONTRIBUTING.md` and verify `package.json`. Verify the canonical plugin and both starter copies.

Update the owning manual and decision rules when behavior changes. Run `python3 scripts/guidance_sync.py --write` with PyYAML installed. Inspect the diff, run the role checks in `docs/README.md` and rerun without `--write`. Report unresolved drift. Never deploy or change permissions to validate documentation.
