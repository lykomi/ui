# LYKOMI UI contributor guide

Choose a task before loading a package. For the instruction chain and references,
run `python3 scripts/guidance.py --paths packages/web-ui/src/index.ts --json`.
Use `--changed origin/main` for tracked edits. Check unmapped files separately.

| Task     | Affected files                                      | Read in order                                                                                                                                  |
| -------- | --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `dev`    | `packages/*` `examples/*`                           | [Contribution workflow](../CONTRIBUTING.md) · [Package boundaries](../AGENTS.md) · [Test commands](../package.json)                            |
| `forms`  | `docs/FORM_UX.md` `packages/web-primitives/*`       | [Form contract](FORM_UX.md) · [Verification](FORM_UX_VERIFICATION.md) · [Browser skill](../plugins/lykomi-ui/skills/lykomi-verify-ui/SKILL.md) |
| `agent`  | `plugins/*` `packages/create-lykomi-app/template/*` | [API verification](../plugins/lykomi-ui/skills/lykomi-verify-agent-apis/SKILL.md) · [Starter generation](../scripts/sync-starter-skills.mjs)   |
| `admin`  | `.github/workflows/ci.yml` `SECURITY.md`            | [Security reporting](../SECURITY.md) · [Review rules](BOT_CODE_REVIEW.md) · [CI](../.github/workflows/ci.yml)                                  |
| `deploy` | `.changeset/*` `.github/workflows/release-npm.yml`  | [Versioning](../CONTRIBUTING.md) · [Package checks](../scripts/check-packages.mjs) · [Publication](../.github/workflows/release-npm.yml)       |

## Decision rules

For a starter skill change, inspect the canonical source under the plugin first.
Edit only the source. Regenerate the starter copies and verify parity before
reporting success. Never patch a generated copy directly. If verification fails,
stop and report the failure. A passing local workspace test cannot establish
that an API is available in a published package. Check publication before
updating downstream consumers.

## Verify the change

Run `pnpm sync:form-ux` for the maintained form contract and bundled references.
Check `pnpm check:starter-skills`, `pnpm check:form-ux` and `pnpm test`.
Include the affected package and test evidence in the PR. For a public API,
include a changeset and verify the packed artifact before release. Product
tenants, role administration and image rollouts belong to the consuming platform.

## Review the impact of a change

Every push, pull request and merge queue entry runs **Guidance impact**.
To reproduce it from the repository root with PyYAML 6.0.3 installed, run
`python3 scripts/guidance_impact.py --base origin/main`. Stage new files first.
The JSON lists affected procedures, inherited instructions, skills and paths
that need manual classification. Check those paths before handoff.

Update the owning guide when behavior changes. Update instructions when the
decision changes and regenerate skill copies from their source. Verify the
expected outcome and the refusal case. A passing structural check alone
cannot determine whether the advice still matches the product.
