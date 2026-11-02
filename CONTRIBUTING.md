# Contributing

This is a private, internal library (`"private": true`, `UNLICENSED`) — not
for outside contribution, but the same workflow applies to anyone on the team.

## Workflow

Changes follow the spec-driven process in `CLAUDE.md`: requirements → design
→ tasks → implementation, tracked under `specs/rbac/`. For a
behavior change, update the relevant spec file(s) first. For pure tooling
(lint config, CI, scripts), a short task entry is enough — see the later
entries in `specs/rbac/tasks.md` for the pattern.

## Setup

```sh
nvm use          # or any Node >=18; .nvmrc pins 20 for consistency
npm install
npm run setup:hooks  # installs the local pre-commit hook (contributors only)
docker run -d --name ac-test-pg -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_DB=access_control_test -p 55432:5432 postgres:16-alpine
```

## Before committing

```sh
npm run lint
npm run format:check   # or `npm run format` to auto-fix
npm run typecheck
npm test
npm run test:coverage  # thresholds: 85% lines/stmts/funcs, 80% branches
npm run build
```

All of this also runs in CI (`.github/workflows/ci.yml`) and in the
path-guarded local pre-commit hook (`githooks/pre-commit`, installed by
`npm run setup:hooks` — deliberately *not* a `prepare` script, since `prepare`
also fires for consumers who install this package as a dependency, e.g. via
`file:`/git references, triggering npm's script-approval prompt for a hook
they have no use for).

## Package name

This package is named `zap-grant`. It was originally `access-control`, but
the public npm registry already has an unrelated package under that name
(confirmed via `npm publish --dry-run`), so it was renamed before ever being
published. `zap-grant` (and the scoped forms `@zap/grant`,
`@zapdata/grant`) were confirmed available at the time of the rename.

## Releasing

See the "Releasing" section in `README.md` — `npm run release:dry-run` is
always safe to run. `npm run release` (gated behind `--publish`) bumps the
version, rolls the CHANGELOG, commits, tags (`vX.Y.Z`), and pushes — it does
**not** run `npm publish` itself. Pushing that tag triggers
`.github/workflows/publish.yml`, which re-runs the full quality gate and
does the actual publish in CI, using an `NPM_TOKEN` from GitHub Secrets. No
npm token ever needs to live on a contributor's machine.

Since this package is `"private": true`, the publish workflow fails with a
clear message before ever attempting to publish — that's a deliberate
safety brake, not a bug. Flip `private` to `false` (and pick a real license
— not `UNLICENSED`) only when the team deliberately decides to ship this
externally, and set the `NPM_TOKEN` secret and (if not using the public npm
registry) the `NPM_REGISTRY_URL` repository variable first.

## Sample app

`examples/basic-app` is a separate package with its own `npm install` and
tooling (not covered by the root lint/test commands) — see its own README.
