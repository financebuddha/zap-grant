# Contributing

This is a private, internal library (`"private": true`, `UNLICENSED`) — not
for outside contribution, but the same workflow applies to anyone on the team.

## Workflow

Changes follow the spec-driven process in `CLAUDE.md`: requirements → design
→ tasks → implementation, tracked under `specs/access-control/`. For a
behavior change, update the relevant spec file(s) first. For pure tooling
(lint config, CI, scripts), a short task entry is enough — see the later
entries in `specs/access-control/tasks.md` for the pattern.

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
npm run test:coverage  # thresholds: 90% lines, statements, functions and branches
npm run build
```

All of this also runs in CI (`.github/workflows/ci.yml`) and in the
path-guarded local pre-commit hook (`githooks/pre-commit`, installed by
`npm run setup:hooks` — deliberately *not* a `prepare` script, since `prepare`
also fires for consumers who install this package as a dependency, e.g. via
`file:`/git references, triggering npm's script-approval prompt for a hook
they have no use for).

## Package name

The public npm registry already has an unrelated package named
`access-control` (currently at v1.0.1) — confirmed via `npm publish
--dry-run`. This doesn't matter while the package stays private/internal
(installed via git/file reference, never the public registry), but if this
is ever made public, it needs a rename or scope first (e.g.
`@zapdata/access-control`).

## Releasing

See the "Releasing" section in `README.md` — `npm run release:dry-run` is
always safe to run; `npm run release` is gated behind `--publish` and,
since this package is `"private": true`, `npm publish` will refuse unless
that's deliberately overridden.

## Sample app

`examples/basic-app` is a separate package with its own `npm install` and
tooling (not covered by the root lint/test commands) — see its own README.
