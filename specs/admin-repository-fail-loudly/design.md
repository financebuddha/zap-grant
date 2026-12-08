# Design: Loud removal results for `removeRoleParent`/`revokeRole`

## Overview

Change `removeRoleParent` and `revokeRole`'s return type from `Promise<void>`
to `Promise<boolean>`, derived from the `DELETE` query's `rowCount` exactly
the way `deletePolicy`/`deleteEntry` already do elsewhere in this codebase
(`src/adapters/backends/pg-row-policies.ts:111-115` et al.). This is a
**breaking API change** per CLAUDE.md's own versioning rule ("a change to
an export's ... signature ... is an API change" requiring a major bump and
`CHANGELOG.md` entry) — tracked explicitly in Compatibility below, not
hidden as a patch.

**Alternatives rejected:**

- **Throw a new `NotFoundError` when nothing was removed.** Rejected (see
  `requirements.md`'s "Out of scope") — a no-op removal is a legitimate
  outcome for idempotent callers, not an error; `boolean` matches the
  existing `deletePolicy`/`deleteEntry` convention instead of inventing a
  new error-based convention for just these two functions.
- **Add a separate `removeRoleParentIfExists`/`revokeRoleIfExists`
  function alongside the existing `void`-returning ones, leaving the
  originals unchanged.** Rejected — leaves the actual footgun (silent
  no-op treated as success) in place for anyone still calling the original
  function; the whole point is that the existing names should report
  truthfully, not that a safer alternative should exist alongside a
  footgun.

## Public API

```ts
// src/engine/admin-repository.ts
interface AdminRepository {
  removeRoleParent(input: RemoveRoleParentInput): Promise<boolean>; // was Promise<void>
  // ...unchanged...
}

// src/engine/repository.ts
interface AccessRepository {
  revokeRole(input: RevokeRoleInput): Promise<boolean>; // was Promise<void>
  // ...unchanged...
}

// src/admin/admin.ts
function removeRoleParent(admin: AdminRepository, input: RemoveRoleParentInput): Promise<boolean>;
function revokeRole(repository: AccessRepository, input: RevokeRoleInput): Promise<boolean>;
```

## Architecture

```
// src/adapters/backends/pg-admin.ts
async removeRoleParent(input: RemoveRoleParentInput): Promise<boolean> {
  const res = await pool.query(buildRemoveRoleParentQuery(mapping), [input.childRoleId, input.parentRoleId]);
  return (res.rowCount ?? 0) > 0;
}

// src/adapters/backends/pg.ts
async revokeRole(input: RevokeRoleInput): Promise<boolean> {
  const res = await pool.query(buildRevokeRoleQuery(mapping), [
    input.userId, input.roleId, input.orgId, input.departmentId ?? null,
  ]);
  return (res.rowCount ?? 0) > 0;
}
```

No change to the SQL itself — both queries already correctly target the
exact row(s) to remove; the only change is reading and returning
`rowCount` instead of discarding it, identical in shape to
`deletePolicy`/`deleteEntry`.

## Configuration

No configuration change.

## Error model

No new error types — this feature replaces a silent `void` result with a
truthful `boolean`, it does not add throwing behavior. Underlying Postgres
errors (connection failure, etc.) continue to propagate unchanged.

## Lifecycle

No change — both remain simple, stateless `pool.query` calls.

## Packaging

No new entry point; the changed return types ship from the existing
`zap-grant` root export (`removeRoleParent`, `revokeRole`) and
`zap-grant/adapters/backends/pg` (the `AdminRepository`/`AccessRepository`
implementations).

## Testing

- **Unit/integration (`test/adapters/pg.admin-repository.test.ts`,
  `test/adapters/pg.test.ts` or equivalent):** `removeRoleParent`/
  `revokeRole` return `true` when the targeted row existed and was deleted;
  return `false` (no throw) when called with a nonexistent
  pair/tuple — including calling it a second time immediately after a
  successful removal.
- **Regression:** existing callers that `await removeRoleParent(...)`/
  `await revokeRole(...)` without using the return value continue to work
  unchanged (the awaited value is simply now a `boolean` instead of
  `undefined`, which is a non-issue for callers that don't inspect it).

## Compatibility

**Breaking change** (minor return-type widening from `void` to `boolean`,
but per CLAUDE.md's own rule this counts as an API change regardless of
whether it breaks any real caller): requires a major version bump and a
`CHANGELOG.md` entry under a `Breaking` heading, explicitly calling out
that any caller relying on a `void`/`undefined` return type annotation
(not value — the runtime value was already `undefined` and remains
backward-compatible at the JS level) needs to update its own type
annotations if it declared one explicitly (e.g. a wrapper function typed
as `(): Promise<void>`).
