# zap-grant — basic sample app

A small, runnable demonstration of the main usage patterns, using only the
package's public entry points (`zap-grant` and `zap-grant/adapters/backends/pg`):

1. **An access guard** in `src/server.ts`: about fifteen lines of app code
   that call `enforce`, map a `ForbiddenError` to HTTP 403 and keep the
   returned `Scope` in `res.locals`. It keys on the templated route
   (`PATCH /accounts/:id`), not the resolved URL.
2. **Row-level filtering** with `scopeWhere` against an app-owned `accounts`
   table (org-scoped, department-scoped, and an org-wide row with no
   department, visible through `nullDepartmentIsShared`).
3. **Admin operations** (`assignRole`, `setGrants`) used in `seed.ts`.
4. **`explain()`-based debugging**: seeing *why* a request was denied.
5. Translating the library's typed errors (`isForbiddenError`, and so on) into
   HTTP status codes: the app's job, never the library's.

This app is not published. It installs the library from this repository
(`"zap-grant": "file:../.."`); CI installs the `npm pack` tarball instead, so
the example runs against exactly what would be published.

## Setup

```sh
# From the repo root: build the library so dist/ exists
cd ../..
npm run build

# Back in this directory
cd examples/basic-app
npm install
```

That's it — `npm run dev` and `npm run playground` both bring up their own
dedicated Postgres (Docker, `docker-compose.yml`), wait for it to accept
connections, and reseed the sample data automatically before running, via
npm's `pre*` scripts (`predev`/`preplayground` → `seed` → `preseed` →
`db:up`). No manual `docker run` or `npm run seed` step needed — **requires
Docker Compose** (bundled with Docker Desktop / recent Docker Engine).

Each `dev`/`playground` run reseeds from scratch — intentional, so you
always start from the same known state. Useful scripts:

```sh
npm run db:up      # start the container only, without seeding
npm run db:down    # stop it (keeps data in the named volume)
npm run db:reset   # stop + delete the volume + start fresh
```

`DATABASE_URL` defaults to
`postgres://postgres:postgres@localhost:55433/access_control_example` (port
**55433**, not 55432 — deliberately different from the library's own test
container, `ac-test-pg`, so this example never depends on that one being
up); set the env var to point elsewhere.

## Run the HTTP server

```sh
npm run dev
```

Then, in another terminal:

```sh
curl http://localhost:3300/health

# Alice (head, Apple marketing) can read
curl -H "x-user-id: user-alice" -H "x-org-id: org-apple" http://localhost:3300/accounts

# Diana (trainee, Apple marketing) can read but not update
curl -H "x-user-id: user-diana" -H "x-org-id: org-apple" http://localhost:3300/accounts
curl -X PATCH -H "x-user-id: user-diana" -H "x-org-id: org-apple" http://localhost:3300/accounts/1
# -> 403 Forbidden

# Eve is an org admin in Apple — whole-org scope, sees every Apple row
curl -H "x-user-id: user-eve" -H "x-org-id: org-apple" http://localhost:3300/accounts

# Alice has no assignment in Banana — denied even though she's a head elsewhere
curl -H "x-user-id: user-alice" -H "x-org-id: org-banana" http://localhost:3300/accounts
# -> 403 Forbidden

# Frank has no assignment anywhere
curl -H "x-user-id: user-frank" -H "x-org-id: org-apple" http://localhost:3300/accounts
# -> 403 Forbidden
```

`x-user-id`/`x-org-id` headers are a **demo-only** stand-in for real auth —
a real app reads `userId` from a verified token and `orgId` from a header or
claim, inside its own guard.

## Run the playground (no server, just read the output)

```sh
npm run playground
```

Prints a sequence of `check`/`explain`/`scopeWhere` results covering allow,
deny-with-reason, whole-org-admin scope, and what two different users
actually see in the row-filtered table. Edit `src/playground.ts` (or
`src/config.ts` for the underlying data) and re-run to explore further.

## Smoke test

`npm run smoke` (`scripts/smoke.mjs`) starts the server against an already
seeded database, waits up to 30 s for `/health`, then expects 200 with only
in-scope rows for Alice and 403 for Frank and for Alice in Banana. It prints
the server log on any failure. CI runs it against the packed tarball:

```sh
npx tsx src/seed.ts   # seed without the docker-compose pre-step
npm run smoke
```

## What's deliberately NOT covered here

To keep this sample focused, it doesn't demonstrate the `schemaMapping`
(pre-existing tables) feature, row and column policies, or user row
policies. The library's README and test suite cover those
(`test/adapters/pg.custom-mapping.test.ts`, `test/row-policies/`,
`test/column-policies/`, `test/user-row-policies/`).
