# Operating reference

Generated from tracked sources. Read the procedure before choosing an operation. Required fields describe the input form. A write can require additional evidence and approval.

## Admin

[Open the procedure](../SECURITY.md). Keep reports private and verify the review path.

### [ci.yml](../.github/workflows/ci.yml)

Events — `merge_group`, `pull_request`, `push`

## Deploy

[Open the procedure](../CONTRIBUTING.md). Verify changesets and published packages before downstream use.

### [release-npm.yml](../.github/workflows/release-npm.yml)

Events — `push`, `workflow_dispatch`

- `mode` (optional, `choice`) — `versioned`, `changesets` (default `versioned`)
- `versioned_sha` (optional, `string`)
- `versioned_packages` (optional, `string`)

## Dev

[Open the procedure](../CONTRIBUTING.md). Verify the canonical plugin and both starter copies.

### [package.json](../package.json)

Available scripts — `build`, `check:form-ux`, `check:sensitive`, `check:starter-skills`, `format`, `format:check`, `lint`, `lint:fix`, `sync:form-ux`, `sync:starter-skills`, `sync:template-versions`, `test`, `test:unit`, `typecheck`
