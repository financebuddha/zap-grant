# Requirements: Pluggable backend adapters

## Introduction

Today `zap-grant` can only be backed by Postgres — not because `DbAdapter`
claims otherwise, but because the SQL the engine builds (`src/engine/queries.ts`)
is Postgres-specific (`$n` placeholders, `ANY(g.actions)` array syntax). This
blocks switching to any other SQL database, let alone a NoSQL one, and
blocks using the library with no backend at all (prototyping client-side
before a server exists).

This feature replaces the SQL-shaped `DbAdapter` boundary with an
operation-shaped `AccessRepository` boundary, ships adapters for three
representative backends (Postgres, MongoDB, in-memory), and adds an explicit
`npx zap-grant init` CLI so a consumer picks their backend up front and only
ever installs/bundles the adapter they chose.

Consumers: backend engineers wiring this library into a new or existing
service on a SQL database, a NoSQL database, or no database yet (local
prototyping). Out of scope: consumers needing an ORM-specific adapter
(Prisma, Drizzle, Mongoose) or a database beyond the three shipped now — see
"Out of scope."

## Requirements

### Requirement 1: Backend-agnostic repository interface

**User story:** As a consumer, I want `check()`/`explain()`/the admin
functions to work against any backend that implements a documented
interface, so that I am not locked into Postgres.

**Acceptance criteria**
1. WHEN `check()`, `explain()`, `assignRole()`, `revokeRole()`,
   `setGrants()`, or `copyAssignments()` run THEN they SHALL call methods on
   an injected `AccessRepository`, never build or execute SQL text directly.
2. WHEN a new backend adapter is added THEN it SHALL require no changes to
   `src/engine/` or `src/admin/` — only a new `AccessRepository`
   implementation.
3. IF an app has a pre-existing SQL schema with different table/column names
   THEN the Postgres adapter SHALL still support the existing
   `schemaMapping` customization (Requirement 10 from the original spec) —
   this capability becomes Postgres-adapter-specific, not library-wide, since
   "columns" don't exist in all backends.
4. `scopeWhere()` SHALL NOT change — it remains SQL-only, since it filters
   the *consuming app's own* tables, a separate concern from where this
   library stores roles/grants.

### Requirement 2: Three reference adapters

**User story:** As a consumer, I want official adapters for a SQL database,
a NoSQL database, and a no-database option, so that I can pick what fits my
stage of development.

**Acceptance criteria**
1. WHEN `zap-grant/adapters/pg` is imported THEN it SHALL behave exactly as
   it does today (no observable behavior change for existing Postgres
   consumers), implemented against the new `AccessRepository` interface
   internally.
2. WHEN `zap-grant/adapters/mongo` is imported THEN it SHALL implement
   `AccessRepository` against a MongoDB collection set, with the same
   allow/deny/scope semantics as the Postgres adapter for equivalent data.
3. WHEN `zap-grant/adapters/memory` is imported THEN it SHALL implement
   `AccessRepository` entirely in-process with no external dependency,
   suitable for prototyping and tests.
4. WHEN the same role/grant/assignment data is loaded into all three
   adapters THEN `check()`/`explain()` SHALL return identical results for
   the same input across all three (a shared contract test suite, not
   three independently-written test files).

### Requirement 3: Explicit init CLI, no install-time automation

**User story:** As a consumer, I want to declare my chosen backend once via
an explicit command, so that my bundle only ever includes the adapter I
use, without any automatic behavior running during `npm install`.

**Acceptance criteria**
1. WHEN a consumer runs `npx zap-grant init` THEN the CLI SHALL prompt for a
   backend choice among the shipped adapters (`pg`, `mongo`, `memory`) and
   write the choice to a `"zapGrant"` block in the consumer's `package.json`.
2. WHEN `npx zap-grant init --db=<name>` is run with a flag THEN the CLI
   SHALL skip the interactive prompt and use the flag value, failing with a
   named error if `<name>` is not one of the shipped adapters.
3. THE CLI SHALL NOT install, modify, or remove any dependency in the
   consumer's `package.json` or lockfile — it only prints the peer
   dependency the consumer needs to install themselves (e.g. "run `npm
   install pg`").
4. THE library SHALL NOT run any logic automatically during `npm install`
   (no `postinstall` hook reads or acts on the config) — config is read only
   when the consumer's own code explicitly does so (Requirement 4).
5. WHEN `npx zap-grant doctor` is run THEN it SHALL read the `"zapGrant"`
   config block and report whether the matching peer dependency is present
   in `node_modules`, without modifying anything.

### Requirement 4: Config is documentation, not magic

**User story:** As a consumer, I want the recorded backend choice to be
inspectable and optional, so that nothing breaks if I ignore or hand-edit it.

**Acceptance criteria**
1. IF the `"zapGrant"` config block is absent THEN all library functions
   SHALL work exactly as if it didn't exist — the config is never read by
   `check()`, `explain()`, or any adapter constructor.
2. WHEN a consumer constructs an adapter directly (e.g.
   `createPgAdapter(pool)`) THEN this SHALL work identically whether or not
   `npx zap-grant init` was ever run.

## Out of scope

- ORM-specific adapters (Prisma, Drizzle, Mongoose) — raw-driver adapters are
  sufficient since most ORMs expose their underlying driver client.
- Databases beyond Postgres/MongoDB/in-memory (MySQL, SQLite, DynamoDB,
  Redis, IndexedDB) — the `AccessRepository` interface is documented as a
  public extension point for community/future adapters, not built now.
- A NoSQL-flavored equivalent of `scopeWhere()` for the consuming app's own
  business data — separate, larger feature.
- Any automatic dependency installation, config generation beyond the single
  `"zapGrant"` block, or project scaffolding beyond printing instructions.
- Migrating existing Postgres consumers' data between backends.
