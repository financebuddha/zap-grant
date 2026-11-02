# Design: Pluggable backend adapters

## Overview

Replace the SQL-text boundary (`DbAdapter.query(sql, params)`) with an
operation-shaped boundary (`AccessRepository`), move all Postgres-specific
SQL out of `src/engine/` and `src/admin/` and into `src/adapters/pg.ts`, and
add two new adapters (`mongo`, `memory`) plus a `bin` CLI (`zap-grant`) that
writes a `package.json` config block. `scopeWhere()` is untouched (Req 1.4).

**Alternatives rejected**
- *Keep `DbAdapter.query(sql, params)` and just document "return
  Postgres-compatible SQL."* Rejected — this is exactly today's broken
  promise; MongoDB and in-memory stores have no SQL to accept.
- *Let each adapter implement `check()`/`explain()` itself.* Rejected —
  duplicates the allow/deny/scope decision logic (`is_admin && department
  IS NULL`, action-grant lookup) in every adapter; the whole point of
  Req 2.4's shared contract test is that this logic lives in exactly one
  place and every adapter is provably equivalent against it.
- *A single big `AccessRepository.query(operation, args)` dispatch method.*
  Rejected — loses type safety per operation and makes the interface
  undiscoverable; named methods are self-documenting and match the existing
  JSDoc-per-function style.

## Public API

New, exported from `src/index.ts`:

```ts
/** What check()/explain()/the admin functions need from a backend. One row shape, not SQL. */
export interface AccessRepository {
  /** Rows for check(): one per matching assignment. */
  findCheckRows(userId: string, orgId: string, moduleKey: string, action: string): Promise<CheckRow[]>;
  /** Rows for explain(): every assignment row in the org, with grant context (no action filter). */
  findExplainRows(userId: string, orgId: string, moduleKey: string): Promise<ExplainRow[]>;
  moduleExists(moduleKey: string): Promise<boolean>;
  assignRole(input: AssignRoleInput): Promise<void>;
  /** @throws {DuplicateAssignmentError} if this exact (user, role, org, department) already exists. */
  revokeRole(input: RevokeRoleInput): Promise<void>;
  copyAssignments(input: CopyAssignmentsInput): Promise<void>;
  setGrants(input: SetGrantsInput): Promise<void>;
}

export interface CheckRow { departmentId: string | null; isAdmin: boolean }
export interface ExplainRow { departmentId: string | null; isAdmin: boolean; actions: string[] | null }
```

`CheckRow`/`ExplainRow` are exactly today's internal row shapes
(`check.ts`'s `CheckRow`, `explain.ts`'s `ExplainRow`) promoted to public
types, since they're now the documented contract an adapter author
implements against, not a private SQL-result shape.

New adapter entry points (subpath exports, same pattern as today's
`adapters/pg`):

```ts
// zap-grant/adapters/pg  (existing subpath, now implements AccessRepository internally)
export function createPgAdapter(pool: PgQueryable, schemaMapping?: PartialSchemaMapping): AccessRepository;

// zap-grant/adapters/mongo (new)
export function createMongoAdapter(db: MongoDbLike, collectionNames?: Partial<MongoCollectionNames>): AccessRepository;

// zap-grant/adapters/memory (new)
export function createMemoryAdapter(seed?: MemorySeedData): AccessRepository;
```

`MongoDbLike` is a minimal structural interface (`collection(name): Collection`-shaped),
not the real `mongodb` package's `Db` type — same "don't leak third-party
driver types" discipline as `pg.ts` today uses `PgQueryable` instead of the
real `pg.Pool`.

`check()`, `explain()`, `assignRole()`, `revokeRole()`, `copyAssignments()`,
`setGrants()` all change in two ways: the first parameter's type changes
from `DbAdapter` to `AccessRepository`, and the trailing `schemaMapping?`
parameter is **removed** — `schemaMapping` moves entirely to
`createPgAdapter(pool, schemaMapping)` construction time, since
`AccessRepository`'s methods take no mapping argument (there is no "column
name" concept for a backend to remap once the interface is operation-shaped,
not SQL-shaped). Correcting an inconsistency from an earlier draft of this
doc, which said these signatures were otherwise unchanged — they're not;
this is two breaking changes to each function, not one (Requirement 1.1,
1.3).

New CLI, published as a `bin`:

```
npx zap-grant init [--db <pg|mongo|memory>]
npx zap-grant doctor
```

## Architecture

```
src/
  engine/
    check.ts        — calls repository.findCheckRows(), same decision logic as today
    explain.ts       — calls repository.findExplainRows()
    repository.ts    — NEW: AccessRepository, CheckRow, ExplainRow types (replaces queries.ts's role)
    schema-mapping.ts — UNCHANGED, but now only imported by adapters/pg.ts, not engine/admin
  admin/
    admin.ts         — calls repository.assignRole() etc., no SQL
  adapters/
    pg.ts            — grows: owns the SQL that used to live in engine/queries.ts + admin/queries.ts
    mongo.ts          — NEW
    memory.ts         — NEW
  cli/
    index.ts          — NEW: bin entry, dispatches `init`/`doctor`
    init.ts            — NEW: prompt or --db flag, writes package.json "zapGrant" block
    doctor.ts          — NEW: reads config, checks node_modules for the matching peer dep
    config.ts          — NEW: read/write the "zapGrant" package.json block (shared by init/doctor)
```

`engine/queries.ts` and `admin/queries.ts` are deleted; their SQL moves
into `adapters/pg.ts` as private helper functions, since it's now
Postgres-adapter-internal, not library-engine code (Requirement 1.1, 1.2).

Each adapter owns its own translation of the five "admin" write operations
to its backend's native idioms — e.g. Postgres's `ON CONFLICT DO NOTHING`
for `copyAssignments`'s skip-duplicates behavior becomes an explicit
existence-check-then-insert in the Mongo and memory adapters, since neither
has native upsert-with-no-op semantics identical to Postgres's. This is
intentional per-adapter logic, not a shared helper — the *behavioral*
contract (skip duplicates) is what the contract test suite (Requirement
2.4) verifies, not the mechanism.

## Configuration

**`"zapGrant"` package.json block** (Requirement 3.1, 4.1):

```json
{
  "zapGrant": {
    "db": "pg"
  }
}
```

- Written by `zap-grant init`, read only by `zap-grant doctor` — never by
  `check()`/`explain()`/any adapter constructor (Requirement 4.1). This is
  the key design rule preventing "config as magic": adapters are always
  constructed explicitly by the consumer's own code
  (`createPgAdapter(myPool)`), the config block never feeds into that call.
- `config.ts` exposes `readZapGrantConfig(cwd)` / `writeZapGrantConfig(cwd, config)`
  as plain functions operating on a `package.json` path — no hidden search
  path, no cosmiconfig-style multi-location resolution, since there is
  exactly one place this ever lives.
- Schema: `{ db: 'pg' | 'mongo' | 'memory' }`. No other fields in v1 — no
  ORM field (out of scope per requirements), no connection strings (a
  config file is not a secrets store, and this library already refuses to
  read `process.env`/`.env` files per the library-wide rule in `CLAUDE.md`).

## Error model

- `ConfigError` (existing) — reused for adapter construction failures (e.g.
  `createMongoAdapter` given no `db`), consistent with today's
  `createPgAdapter` behavior.
- New: `DuplicateAssignmentError extends Error` — thrown by
  `assignRole()`/the repository's `assignRole` method on a uniqueness
  violation. Today this is implicitly "whatever the underlying driver
  throws" (a raw Postgres unique-violation error) — Requirement 2.4 (identical
  behavior across adapters) requires normalizing this to one typed error
  every adapter throws the same way, with the driver's original error as
  `cause`.
- CLI errors (`init --db=invalid`, `doctor` with no config) print a message
  and `process.exit(1)` — the CLI is the one place in this codebase allowed
  to do so, since `src/` (the library) never calls `process.exit`/`console.*`
  per the library-wide rule, but `src/cli/` is a true CLI entry point, not
  library code imported by consumers.

## Lifecycle

- Adapters: same as today — constructed once by the consumer at startup,
  held for the process lifetime, no internal connection pooling added (the
  memory adapter holds its data in a plain object for the process lifetime;
  the Mongo adapter assumes the consumer passes an already-connected `Db`,
  same assumption `pg.ts` makes about an already-configured `Pool`).
- CLI: short-lived process, runs once, exits. No daemon mode.

## Packaging

- New `package.json` fields:
  - `"bin": { "zap-grant": "./dist/cjs/cli/index.cjs" }` (CJS for maximum
    `npx` compatibility across Node setups).
  - New `exports` subpaths: `./adapters/mongo`, `./adapters/memory`.
  - New `peerDependenciesMeta`: `"mongodb"` optional, same treatment `pg`
    already gets. `memory` adapter has no peer dependency at all.
- `tsup` config gains a second entry for `src/cli/index.ts` (CLI needs to be
  a runnable script, not just an ESM/CJS library export).
- `files` array needs `dist` to include the new `cli/` output — already
  covered since `files: ["dist", ...]` is not path-specific.
- `@clack/prompts` (already a devDependency, used by the playground) is
  reused for the CLI's interactive prompt — not a new dependency.

## Testing

- **Contract test suite** (Requirement 2.4): one test file,
  `test/adapters/repository.contract.test.ts`, written against the
  `AccessRepository` interface only (not adapter-specific APIs), run three
  times — once per adapter — via a small
  `describe.each([pgFactory, mongoFactory, memoryFactory])` loop. This is
  the mechanism that makes "identical behavior across adapters" an enforced
  property, not a hope.
- `test/adapters/pg.contract.test.ts` becomes one instantiation of the
  shared suite rather than its own hand-written cases.
- New `test/adapters/mongo.contract.test.ts` setup: a real `mongodb-memory-server`
  (devDependency) instance per test run — same spirit as the existing
  Docker-backed Postgres integration tests, but self-contained (no
  `docker-compose` dependency for Mongo, since an in-memory Mongo server is
  the standard pattern for this kind of test and keeps CI simple).
- CLI tests (`test/cli/init.test.ts`, `doctor.test.ts`): run the CLI
  functions directly (not via subprocess) against a temp directory
  `package.json`, asserting the written config shape and that no network/
  install call is ever made (a spy on `child_process` asserting zero calls,
  enforcing Requirement 3.3 structurally).

## Compatibility

- **Breaking change**: `DbAdapter` type is removed from the public API,
  replaced by `AccessRepository`. Every function taking a "first param:
  adapter" changes its accepted type. This requires a **major version bump**
  (`0.x` → `1.0.0`, or `1.x` → `2.0.0` depending on what's shipped before
  this lands) per `CLAUDE.md`'s versioning rule, with a `CHANGELOG.md`
  entry under a `### Breaking` heading.
- No deprecation shim is planned — `DbAdapter`/`createPgAdapter`'s current
  signature cannot both exist alongside the new one without the engine
  supporting two different call patterns internally, which reintroduces the
  SQL-text coupling this whole feature removes. The migration path for
  existing Postgres consumers is: no code change if they only ever called
  `createPgAdapter(pool)` and passed the result around opaquely (the adapter
  itself absorbs the interface change); a change is only needed if a
  consumer implemented a *custom* `DbAdapter` themselves, which the design
  doc for schema-mapping customization didn't anticipate anyone doing besides
  wrapping `pg`.
