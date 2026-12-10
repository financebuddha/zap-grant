# Requirements: Loud removal results for `removeRoleParent`/`revokeRole`

## Introduction

`removeRoleParent` (`src/adapters/backends/pg-admin.ts:445-447`) and
`revokeRole` (`src/adapters/backends/pg.ts:302-308`) both run a bare
`DELETE ... WHERE ...` and return `Promise<void>` with no check of
`rowCount`. Removing an edge/assignment that never existed — a typo'd
`childRoleId`/`parentRoleId` pair, or a `userId`/`roleId`/`orgId`/
`departmentId` tuple that was already revoked or never assigned — is
silently indistinguishable from successfully removing a real one. This is
inconsistent with sibling delete operations in the same codebase
(`deletePolicy`/`deleteEntry` for row policies, column policies, and the
module field catalog all return `boolean` based on `rowCount`), and it
violates this project's own standing rule (CLAUDE.md): "Never silently
fall back to ... Fail loudly."

Consumers: backend engineers calling `removeRoleParent`/`revokeRole` from
an admin UI or script who need to know whether their call actually changed
anything — e.g. to surface a "that relationship didn't exist" message
rather than a false "removed" confirmation.

## Requirements

### Requirement 1: `removeRoleParent` reports whether it removed anything

**User story:** As a backend engineer, I want `removeRoleParent` to tell me
whether the edge actually existed and was removed, so I can distinguish a
real removal from a no-op on a stale or typo'd ID pair.

**Acceptance criteria**

1. WHEN `removeRoleParent` is called with a `childRoleId`/`parentRoleId`
   pair that names an existing role-parent edge THEN it SHALL delete it and
   resolve to `true`.
2. WHEN `removeRoleParent` is called with a pair that does not name any
   existing edge THEN it SHALL perform no deletion and resolve to `false`,
   not throw and not silently resolve as if it had succeeded.
3. The `AdminRepository.removeRoleParent` interface method and the public
   `removeRoleParent` wrapper function SHALL both change their return type
   from `Promise<void>` to `Promise<boolean>` to carry this result.

### Requirement 2: `revokeRole` reports whether it removed anything

**User story:** As a backend engineer, I want `revokeRole` to tell me
whether an assignment actually existed and was revoked, so a double-revoke
or a revoke on a never-assigned tuple doesn't look identical to a real one.

**Acceptance criteria**

1. WHEN `revokeRole` is called with a `userId`/`roleId`/`orgId`/
   `departmentId` tuple that names an existing assignment THEN it SHALL
   delete it and resolve to `true`.
2. WHEN `revokeRole` is called with a tuple that does not name any existing
   assignment THEN it SHALL perform no deletion and resolve to `false`.
3. The `AccessRepository.revokeRole` interface method and the public
   `revokeRole` wrapper function SHALL both change their return type from
   `Promise<void>` to `Promise<boolean>` to carry this result.

### Requirement 3: Consistency with existing delete operations

**User story:** As a backend engineer already familiar with
`deletePolicy`/`deleteEntry`'s `boolean` return convention, I want
`removeRoleParent`/`revokeRole` to follow the same pattern, so I don't have
to learn a different convention for two specific functions.

**Acceptance criteria**

1. The `boolean` returned by both functions SHALL be derived the same way
   as `deletePolicy`/`deleteEntry` — `(result.rowCount ?? 0) > 0` — for
   consistency across the codebase.

## Out of scope

- **Throwing an error when nothing was removed.** Rejected — a no-op
  delete is a legitimate, expected outcome (e.g. idempotent cleanup code),
  not an error condition; `false` is the correct signal, matching
  `deletePolicy`/`deleteEntry`'s existing precedent of returning `boolean`
  rather than throwing.
- **Auditing every other admin function for the same gap.** This spec
  covers the two functions already confirmed to have it; a broader sweep
  is a separate task if requested.
