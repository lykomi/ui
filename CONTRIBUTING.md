# Contributing to LYKOMI UI

Thanks for contributing! This is a pnpm monorepo publishing seven runtime
packages plus a scaffolding CLI. The short version:

## Setup

```bash
pnpm install        # Node 22+, pnpm via corepack
pnpm test           # build + lint + typecheck + unit tests — must pass before every commit
```

## Making a change

1. Branch from `main`; one coherent concern per PR.
2. Follow the conventions in [`AGENTS.md`](AGENTS.md) (they bind humans too):
   TypeScript strict, relative imports inside packages, no
   backward-compatibility shims pre-1.0 — update every caller in the same PR.
3. Verify fast-moving third-party APIs (`@assistant-ui/*`, `@ag-ui/*`,
   Microsoft Agent Framework) against their current docs, not memory — see the
   Grounding section of `AGENTS.md`.
4. Add or update unit tests. The open-core guard tests
   (`packages/web-ui/src/__tests__/open-core-guards.test.ts`) enforce the
   import-direction graph — don't work around them.
5. **Add a changeset**: `pnpm changeset`. Every user-visible change needs one;
   four runtime packages version together in the [fixed group](.changeset/config.json).

## Releases

Merged changesets accumulate on `main`; the release workflow
(`.github/workflows/release-npm.yml`) opens a version PR and publishes to npm
when it merges. Never list sibling `@lykomi/*` packages in
`peerDependencies` — see the "Never do" section of `AGENTS.md` for why.

If later changesets arrive while a version PR is merging, an approved operator
can dispatch **Release npm** on `main` in `versioned` mode. Set
`versioned_sha` to the commit on main that assigned the versions and
`versioned_packages` to the exact approved space-separated `package@version`
list. The build job runs the full release checks and packs those versions
from the approved source. The publish job verifies the tarballs, checks that
the workflow is still at the tip of main, and publishes dependencies first.
The GitHub artifact attestation links each tarball digest to the build
source in its `source.repository` and `source.commit` fields.
Pending changesets go through the next normal Version PR. The `changesets`
dispatch mode takes no version approval inputs and runs the same process as
a push to main.

## Checks that must be green

- `pnpm test` — build, Prettier, typecheck, Vitest
- `pnpm pack:check` — tarball contents + template version parity
- CI also runs `pnpm smoke:starter:browser` (scaffold + Playwright smoke)

## Reporting issues

Use [GitHub issues](https://github.com/lykomi/ui/issues). For
security reports, see [`SECURITY.md`](SECURITY.md) — please don't open public
issues for vulnerabilities.

The package release job uses Node.js <!-- fact:deploy-node-version -->24<!-- /fact:deploy-node-version -->. Verify the package contents under that runtime.

Use <!-- fact:release-pnpm -->pnpm@10.23.0<!-- /fact:release-pnpm --> for the local package check before submitting a release change.

[Verify deploy inputs](docs/OPERATING_REFERENCE.md#deploy). A `push` to main can start the release workflow. Inspect the changeset scope before merge and verify the resulting version on npm before using it downstream.

[Verify dev inputs](docs/OPERATING_REFERENCE.md#dev). After editing a plugin skill, run `pnpm sync:starter-skills` and `pnpm check:starter-skills`. Verify both generated agent directories before committing.
