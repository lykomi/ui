# LYKOMI UI contributor guide

[Admin](../SECURITY.md) · [Deploy](../CONTRIBUTING.md) · [Dev](FORM_UX.md)

Choose a task before loading a package. For the instruction chain and references,
run `python3 scripts/guidance.py --paths packages/web-ui/src/index.ts --json`.
Use `--changed origin/main` for tracked edits. Check unmapped files separately.

| Task     | Affected files                                                                                                                                                                                                       | Read in order                                                                                                                                  |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `dev`    | `README.md` `packages/*` `docs/VOICE.md` `examples/*`                                                                                                                                                                | [Contribution workflow](../CONTRIBUTING.md) · [Package boundaries](../AGENTS.md) · [Test commands](../package.json)                            |
| `forms`  | `docs/FORM_UX.md` `packages/web-primitives/*`                                                                                                                                                                        | [Form contract](FORM_UX.md) · [Verification](FORM_UX_VERIFICATION.md) · [Browser skill](../plugins/lykomi-ui/skills/lykomi-verify-ui/SKILL.md) |
| `agent`  | `scripts/*guidance*` `.codex/hooks.json` `.claude/settings.json` `.github/workflows/guidance-*` `docs/README.md` `docs/OPERATING_REFERENCE.md` `.agents/skills/*` `.claude/skills/*` `AGENTS.md` `CLAUDE.md` `plugins/*` `packages/create-lykomi-app/template/*` | [API verification](../plugins/lykomi-ui/skills/lykomi-verify-agent-apis/SKILL.md) · [Starter generation](../scripts/sync-starter-skills.mjs)   |
| `admin`  | `.github/workflows/ci.yml` `SECURITY.md`                                                                                                                                                                             | [Security reporting](../SECURITY.md) · [Review rules](BOT_CODE_REVIEW.md) · [CI](../.github/workflows/ci.yml)                                  |
| `deploy` | `.changeset/*` `.github/workflows/release-npm.yml` `scripts/publish-versioned-packages.mjs`                                                                                                                          | [Versioning](../CONTRIBUTING.md) · [Package checks](../scripts/check-packages.mjs) · [Publication](../.github/workflows/release-npm.yml)       |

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

## Session checklist

[Codex](../.codex/hooks.json) and [Claude Code](../.claude/settings.json)
add the same short checklist on session start and resume in trusted projects.
Review the hook before trusting it. Both startup reminders produce the same
checklist with isolated Python, independent of the prompt and checkout imports. It does not read the prompt, execute checkout scripts, open a network
connection or modify files. Existing setup hooks run separately. In clients
without project hooks or Python 3, follow the checklist below manually.

### Select evidence before editing

Use the full audit for this repository. Choose one command. The first uses
GitHub CLI with Actions read access. The second runs offline with a trusted
copy of the same audit's unmodified queue.

```bash
python3 scripts/guidance_session.py backlog --github lykomi/ui
python3 scripts/guidance_session.py backlog --queue ../review-queue.json
```

Check the revision and start with P0. Counts cover P0 and P1 occurrences,
including repeated claims. For each finding compare the cited source and
the current implementation. Use the role checks in this guide and interpret
`text_state` before relying on a location.

- `current` — The text matches. Test the claim and a failure case against current behavior.
- `changed` — The text, its stored range or its starting line differs. A move
  can change the state even when the words stay the same. Locate the claim
  again before editing.
- `legacy` — The audit lacks range data. Compare the original revision manually.
- `missing` — Check the tracked path, file size and any rename before assuming removal.

Keep unresolved findings open. A matching paragraph cannot establish that
a command still works or that a write is authorized.

### Validate the change

Start in this repository. Use planned paths before editing, then check the
entire working tree including new files. Put the PR body outside the checkout.
Use the same commands after resuming work or integrating main.

```bash
python3 scripts/guidance_session.py context --paths scripts/guidance_session.py --github lykomi/ui
python3 scripts/guidance_session.py impact --github lykomi/ui
python3 scripts/guidance_session.py verify --body-file ../pr.md --github lykomi/ui
python3 scripts/guidance_session.py finalize --body-file ../pr.md --github lykomi/ui
```

1. Read the applicable instructions, role procedures and skills. Check the
   implementation, affected diagrams, CLI examples and at least one failure case.
   Consult the Ledger before editing and drafting when available. Put neutral
   scope and the remaining count in your current plan. Keep private details here.
2. Update the owner in the same PR. Edit canonical skills before syncing mirrors.
   For guidance edits or mapped sources, include a line beginning `Guidance review:`
   describing the behavior, instruction and skill impact and scenario tested.
   If a mapped procedure stays valid, use `Guidance unchanged:` and explain why.
   Give at least 30 characters and five distinct words. Review all affected
   owners even when one updated guide satisfies the mechanical check.
3. Inspect related P0 and P1 entries. For each direct line match include
   `Finding ID: fixed evidence`, `Finding ID: verified evidence` or
   `Finding ID: open reason and next step`. Replace ID with the reported ID
   and provide at least 20 characters of evidence. A fix needs the manual diff.
   These statements support independent review. Only a new audit can reassess a
   finding. Compare the cited revision for every `unverified_paths` entry.
   When file identities differ or history is missing, these hits stay contextual.
   Explain the manual comparison on a `Guidance fallback:` line.

An edit on a cited source line creates a direct finding. A change elsewhere in the source file leaves that finding as context.
A direct finding requires exactly one disposition with evidence. A fixed disposition also requires a change to the owning manual.
4. Use the same role checks and evals as the impact report. Resolve errors
   before handing off and rerun after changes. Finalize checks the PR text and
   the local diff. It never submits, approves, merges or deploys.

The GitHub reader requires a successful full main audit started within
the last eight days. If lookup fails, retry the four change commands with
`--queue ../review-queue.json` instead of `--github OWNER/REPO` when you have a
trusted copy. Local JSON does not authenticate its own origin.

Without a trusted queue, omit both options only for `context`, `impact`,
`verify` and `finalize`. The backlog command requires one source. Check the
affected guides manually and add a `Guidance fallback:` line with at least 30
characters of evidence before verifying the PR body. An unavailable queue
never proves zero findings. PR checks use the base revision's reader and
validate the body again on edits.

Run `python3 -IB scripts/verify_guidance_session.py` to exercise the offline
workflow with synthetic data. A successful finalize means ready for review.
It grants no operational permissions.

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

Open **Guidance corrections** on main. Pushes select changed text and
evidence. The weekly and manual audits cover the inventory. Each passage
uses up to three excerpts on isolated runners. No external model receives
the text. Unclear means insufficient evidence. Review means a possible
conflict. Check the original source before accepting a draft. A model
verdict never authorizes an operation.

## Handbook evidence

### Verify a documented outcome

Run `python3 -IB scripts/guidance_outcomes.py` from the repository root.
Each entry in `scripts/guidance_outcomes.json` binds a unique handbook
excerpt to a specific offline test. The test name defines what was exercised.
A passing case covers only that behavior. Preserve review of the remaining
claims in the paragraph. The runner rejects missing or ambiguous text,
duplicate tests, skipped cases and expected failures.

When changing behavior, check the owning implementation, update its test
and compare the revised passage with the actual outcome before updating
the binding. Never copy a changed excerpt just to restore green CI.
Guidance impact runs these tests on changes. Guidance corrections repeats
them on main with read-only permissions and retains `outcomes.json` for
14 days. Match the revision and attempt before using any result.
Fixtures replace external services. No deployment is needed.

### Check one statement

Run `python3 scripts/guidance_claims.py --json` with PyYAML installed.
Find the manual and line under `sections`, then follow its fact IDs into
`facts`. Each result covers only its named field at that revision. Review
surrounding conditions, exceptions and permissions separately. An empty
fact list leaves the entire section open. For literal workflow examples the checker compares the trigger, names
of separate field arguments, mandatory inputs and literal choices. It
does not expand variables, inspect file contents or authorize deployment.

When changing a procedure, add a source binding or a bounded assertion in
`scripts/guidance_claims.py` and a failing example in
`scripts/verify_guidance_claims.py`. Never execute shell examples extracted
from prose. Run both scripts and the affected product tests before review.
Guidance impact checks the working tree. On main, Guidance corrections
also publishes the repository-local `claims.json` for 14 days. Compare its
`revision` and `attempt` with the source run. A `claims-v2-…` artifact includes
`behavior_cases` for that attempt. A `claims-v1-…` artifact records the facts.
For older reports, compare the `revision` in `claims.json` with the run's head
SHA. The last number in the artifact name is the attempt. For v2, the preceding
number is the behavior case count. Recompute the checks from the exact clean
commit when the original evidence has expired. Only
numeric counts and a run link belong in the central dashboard.
Run `python3 -B scripts/verify_guidance_claims.py` with PyYAML installed to
check both receipt paths locally.


```mermaid
flowchart LR
    A[Form UX source] --> B[Generate references]
    B --> C[Check starter and agent copies]
    C --> D[Build and test packages]
    D --> E[Review package release]
    E --> F[Verify published package in consumer]
```

Search by task or work backwards from an implementation file. The index
returns JSON with paths, heading lines, roles and source relationships.

```bash
python3 scripts/guidance_index.py "deployment" --limit 3
python3 scripts/guidance_index.py --source .github/workflows/guidance-corrections.yml
```

### Find evidence and review a finding

The local index combines exact commands, headings and bilingual concepts
with sparse embeddings learned from term co-occurrence in this checkout.
A similarity score helps select evidence. It does not prove a claim.
Use `--role admin`, `--role deploy` or `--role dev` to narrow the results.
Check the cited implementation before acting.

- Compare expected owner ranks with `python3 scripts/guidance_index.py --benchmark`.
- Save a new index with `--save-index PATH`. Reuse it with `--index PATH`
  only from a trusted checkout or its successful main run. A changed corpus
  requires a rebuild. Keep index files private and outside Git.
- In **Guidance corrections**, download `review-queue.json` from the numeric
  receipt. Grouped entries retain every occurrence, task, line and reference.
  Review conflicts first. For unclear claims, bind the owning source in
  `scripts/guidance_sources.json` or qualify the claim. Check live state
  separately. A draft also needs an isolated check of its cited excerpt,
  independent human or agent review and green CI.

Start with the P0 groups in the repository's review queue. They flag possible
conflicts about access, destructive operations or releases. P1 covers other
conflicts and uncertain high-impact instructions. Inspect P2 for remaining
evidence gaps. These are routing hints, never authorization or confirmed defects.
The evidence field distinguishes missing sources, unmatched identifiers,
external references and prose. Check the owning implementation before editing.
Open `additional_locations` for identifiers found beyond the cited excerpts.
Treat `related_locations` as leads from other handbooks’ implementation files.
Both lists point to first matches, which can refer to a different operation.
`unmatched_identifiers` counts remaining names. A match never clears a finding.
All conflicts stay visible. The offline worker skips drafting when a handbook
is read-only or the entire section is protected against automatic edits.

Review `shared_sections` for repeated sections of 400 characters or more
across manuals. Keep a single owner when the procedures have the same scope.

With a Shell version listing `search` in `lykomi agent --help`, use
`lykomi agent search "deployment" --role deploy --json` from the repository
root. It searches declared guides offline using local context vectors.
For a source filter or newly discovered guide, use the Python command above.
The operating contract in `scripts/guidance_sources.json` pins critical
configuration values. Review the procedure before accepting a changed pin.

For multilingual neural retrieval, the first audit shard creates `dense.json`
with pinned multilingual E5 small weights on a CPU without network access.
Download the matching `local-e5-v1` artifact for a trusted main revision.
Use a separate Python environment with `numpy`, `onnxruntime` and `tokenizers`.
Fetch the model once into a new private directory. No text is sent to the
model host. Keep both indexes private, including derived vectors.

```bash
python3 scripts/guidance_dense.py fetch "$HOME/.local/share/handbook-e5"
python3 scripts/guidance_index.py "Wer darf veröffentlichen?" --limit 3 \
  --model-dir "$HOME/.local/share/handbook-e5" --vectors /path/to/dense.json
```

Omit `--vectors` to rebuild from the checkout. Use `--save-vectors PATH` to
persist that build. The standard search and source checker work without E5.

Direct links in [the source map](../scripts/guidance_sources.json) select
the whole manual when a bound file changes. Role sources provide context.
The index ranks headings by words and related English and German terms.
Search results are navigation hints. Validate the applicable version,
target and permissions in the linked implementation.

The index also discovers tracked Markdown directly under `docs/`,
`packages/eomi-cli/docs/` and `apps/spaces/docs/` where present.
The discovery filter excludes filenames with plan, roadmap, changelog,
migration or archive as a singular or plural word. Instructions and generated
operating references stay separate. Discovered pages are review-only. Register the owning role and
`handbook_sources` before making a page eligible for corrections.
Form UX and the generated process guide remain review-only. Regenerate all copies together.

The Runtime skills job checks the supported minimum agent dependencies on a single CPU. Quality and Neo4j preset retain full runners for browser and service checks. If a smaller runner fails, inspect the job log and restore the previous runner when necessary. All three checks still run on PRs and main.
