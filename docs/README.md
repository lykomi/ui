# LYKOMI UI contributor guide

Choose a task before loading a package. For the instruction chain and references,
run `python3 scripts/guidance.py --paths packages/web-ui/src/index.ts --json`.
Use `--changed origin/main` for tracked edits. Check unmapped files separately.

| Task     | Affected files                                                                                                                                                                                                       | Read in order                                                                                                                                  |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `dev`    | `README.md` `packages/*` `examples/*`                                                                                                                                                                                | [Contribution workflow](../CONTRIBUTING.md) · [Package boundaries](../AGENTS.md) · [Test commands](../package.json)                            |
| `forms`  | `docs/FORM_UX.md` `packages/web-primitives/*`                                                                                                                                                                        | [Form contract](FORM_UX.md) · [Verification](FORM_UX_VERIFICATION.md) · [Browser skill](../plugins/lykomi-ui/skills/lykomi-verify-ui/SKILL.md) |
| `agent`  | `scripts/*guidance*` `.github/workflows/guidance-*` `docs/README.md` `docs/OPERATING_REFERENCE.md` `.agents/skills/*` `.claude/skills/*` `AGENTS.md` `CLAUDE.md` `plugins/*` `packages/create-lykomi-app/template/*` | [API verification](../plugins/lykomi-ui/skills/lykomi-verify-agent-apis/SKILL.md) · [Starter generation](../scripts/sync-starter-skills.mjs)   |
| `admin`  | `.github/workflows/ci.yml` `SECURITY.md`                                                                                                                                                                             | [Security reporting](../SECURITY.md) · [Review rules](BOT_CODE_REVIEW.md) · [CI](../.github/workflows/ci.yml)                                  |
| `deploy` | `.changeset/*` `.github/workflows/release-npm.yml`                                                                                                                                                                   | [Versioning](../CONTRIBUTING.md) · [Package checks](../scripts/check-packages.mjs) · [Publication](../.github/workflows/release-npm.yml)       |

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

## Automatic corrections

Use the [operating reference](OPERATING_REFERENCE.md) to check admin, deploy and dev inputs. The [source map](../scripts/guidance_sources.json) pairs each procedure with its implementation and examples. Run these checks from the repository root with PyYAML 6.0.3 installed.

```bash
python3 scripts/verify_guidance_sync.py
python3 scripts/guidance_sync.py --write
python3 scripts/guidance_sync.py --base origin/main
```

Review the diff against the operating reference. The generator maintains that page, one marked line in AGENTS.md, the maintain-guidance skill and both starter copies of each plugin `SKILL.md`. Claude imports AGENTS.md.

| Changed source                           | How to refresh                                            | Verification                                         |
| ---------------------------------------- | --------------------------------------------------------- | ---------------------------------------------------- |
| Plugin `SKILL.md`                        | Accept the reviewed correction or run the generator above | `pnpm check:starter-skills`                          |
| Bundled references or other plugin files | Run `pnpm sync:starter-skills` after updating the source  | `pnpm check:starter-skills`                          |
| Form UX contract                         | Run `pnpm sync:form-ux`                                   | `pnpm check:form-ux` and `pnpm check:starter-skills` |

A removed or renamed skill requires manual review of its old copies. Keep policy in the owning procedure. For a watched change with no behavioral impact, explain why in a PR line starting with `Guidance unchanged:` followed by at least 30 characters. Reviewers verify the explanation. Generated drift always fails the check.

Guidance corrections runs on main pushes and daily. A failed same-repository PR check can also produce a draft against its source branch. Only the trusted main generator runs. Inspect the draft, run the usual checks and obtain independent review. The workflow never approves or merges. For forks, a changed generator, missing evidence or a deliberately closed draft, regenerate locally. Never include credentials in a report.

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

The quality job runs on Node.js <!-- fact:admin-node-version -->22<!-- /fact:admin-node-version -->. Use its runtime when reproducing a failed check.

Reproduce dependency reports with the repository pin <!-- fact:admin-pnpm -->pnpm@10.23.0<!-- /fact:admin-pnpm -->. Keep private details out of public issues.

[Verify admin inputs](OPERATING_REFERENCE.md#admin). Keep sensitive reports in the private advisory channel. The public `pull_request` checks are for reviewing a publishable fix.

## How handbook corrections work

The `prose` entries in [the source map](../scripts/guidance_sources.json) connect statements in ordinary Markdown to repository facts. The daily audit and change checks read those facts again. A correction draft shows the owning role, source and field. Review the surrounding explanation and any conditional requirements. A workflow default never authorizes an operation.

To track a new fact, copy an entry from `scripts/guidance_sources.json`.
Bind its role, file, source and field to a unique pair of HTML comments
around a literal or list. Keep the markers intact when rewriting the paragraph.
Run `python3 scripts/verify_guidance_sync.py` and
`python3 scripts/guidance_sync.py --write`, then inspect the diff.

Missing or duplicate markers, unexpected text and ambiguous choices stop
publication. Review unbound explanations, exceptions and approval decisions
in the owning procedure.

### Audit unmarked handbook text

Open **Guidance corrections** on main. The selection summary lists every manual
and role. A push compares changed passages and their retrieved evidence.
Monday's scheduled run and a manual dispatch cover the full inventory. The
daily deterministic checks still run independently of model availability.

The inventory combines each role's guide, related manuals, prose bindings
and `manuals` in `scripts/guidance_sources.json`. Add new runbooks there.
The local model compares each passage with up to three relevant excerpts
from the declared sources, policy files and repository instructions.
Use `handbook_sources` in `scripts/guidance_sources.json` to bind a manual to specific implementation files. Any change to a bound file selects that manual. Recheck proposals against all retrieved excerpts.

No external inference service receives repository text. Form UX and its generated process guide are review-only. Edit the source and regenerate all copies together.

Read the shard summaries. **Unknown** means the model lacks evidence.
**Review** points to a possible contradiction that needs a decision. A
consistent result is a model assessment of the selected excerpts, never
proof of correctness. An incomplete shard blocks semantic publication.

For an eligible correction, the model checks the revised passage again.
The publisher reconstructs the edit from the original text and the cited
source. It proposes a draft for review. Check the source line and its scope
before merging. Resolve an existing draft or deterministic drift first,
then rerun on current main. Review permissions, safety rules, commands and
ambiguous policy manually. No audit authorizes an operational change.

The Runtime skills job checks the supported minimum agent dependencies on a single CPU. Quality and Neo4j preset retain full runners for browser and service checks. If a smaller runner fails, inspect the job log and restore the previous runner when necessary. All three checks still run on PRs and main.
