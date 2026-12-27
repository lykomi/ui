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

To cover another sentence, bind its role, file, source, field and unique markers. Run `python3 scripts/verify_guidance_sync.py` and `python3 scripts/guidance_sync.py --write`, then inspect the diff. Missing or repeated wording stops publication. Update the wording and its binding together. Unmapped explanations, exceptions and approval decisions still require review.

For editable prose, bind a literal or list between paired HTML comments with
the same fact name. Use an existing entry in `scripts/guidance_sources.json`
as a template. Authors can rewrite the surrounding paragraph. The scheduled
check and the PR check read the source again. Missing or duplicate markers,
unexpected text and ambiguous choices require review. Inspect the proposed
diff and keep permission decisions and exceptions in the owning procedure.

The Runtime skills job checks the supported minimum agent dependencies on a single CPU. Quality and Neo4j preset retain full runners for browser and service checks. If a smaller runner fails, inspect the job log and restore the previous runner when necessary. All three checks still run on PRs and main.
