# access-control — basic sample app

A small, runnable demonstration of the high-priority usage patterns:

1. **Express middleware gating** (`accessMiddleware`) — including the
   `req.route.path` fix for templated routes (`PATCH /marketing-reports/:id`),
   not just the common `GET /health` case.
2. **Row-level filtering** with `scopeWhere` against an app-owned
   `marketing_reports` table (org-scoped, department-scoped, and a
   `nullDepartmentIsShared` row visible to whole-org admins only).
3. **Admin operations** (`assignRole`, `setGrants`) used in `seed.ts`.
4. **`explain()`-based debugging** — seeing *why* a request was denied.
5. Translating a thrown `ForbiddenError` into an HTTP 403 — the app's job,
   never the library's.

This app is not published; it's a local demo against the library in this
repo (`"access-control": "file:../.."`).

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
curl -H "x-user-id: user-alice" -H "x-org-id: org-apple" http://localhost:3300/marketing-reports

# Diana (trainee, Apple marketing) can read but not update
curl -H "x-user-id: user-diana" -H "x-org-id: org-apple" http://localhost:3300/marketing-reports
curl -X PATCH -H "x-user-id: user-diana" -H "x-org-id: org-apple" http://localhost:3300/marketing-reports/1
# -> 403 Forbidden

# Eve is an org admin in Apple — whole-org scope, sees every Apple row
curl -H "x-user-id: user-eve" -H "x-org-id: org-apple" http://localhost:3300/marketing-reports

# Alice has no assignment in Banana — denied even though she's a head elsewhere
curl -H "x-user-id: user-alice" -H "x-org-id: org-banana" http://localhost:3300/marketing-reports
# -> 403 Forbidden

# Frank has no assignment anywhere
curl -H "x-user-id: user-frank" -H "x-org-id: org-apple" http://localhost:3300/marketing-reports
# -> 403 Forbidden
```

`x-user-id`/`x-org-id` headers are a **demo-only** stand-in for real auth —
a real app extracts `userId` from a verified JWT (whatever claim name it
uses) and `orgId` from a header/claim, inside `ctxFromRequest`.

## Run the playground (no server, just read the output)

```sh
npm run playground
```

Prints a sequence of `check`/`explain`/`scopeWhere` results covering allow,
deny-with-reason, whole-org-admin scope, and what two different users
actually see in the row-filtered table. Edit `src/playground.ts` (or
`src/config.ts` for the underlying data) and re-run to explore further.

## What's deliberately NOT covered here

To keep this sample focused, it doesn't demonstrate the Apollo/GraphQL
adapter or the `schemaMapping` (pre-existing tables) feature — both are
covered by the library's own test suite
(`test/adapters/apollo.test.ts`, `test/check-custom-mapping.test.ts`,
`test/adapters/pg.custom-mapping.test.ts`) rather than duplicated here.
