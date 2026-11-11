# Reference Branches

Snapshot branches created during the row-level-policies / column-level
masking / column write-permission / module-field-catalog work, each
pointing at the commit on `docs` immediately after that chunk of work
landed and passed the full gate (lint, format, typecheck, tests). None of
these are pushed to `origin`; they exist only as local checkpoints to diff
against or recover from if `docs` moves on. Listed oldest to newest.

| Branch | Commit | What it captures |
|---|---|---|
| `row-level-policies-ref` | `863f816` | Initial row-level policies feature: DDL generators (`generateRowPolicyBaseSql`/`generateRowPolicyTableSql`), data-only policy CRUD, session identity propagation (`setRowPolicyIdentity`/`withRowPolicyIdentity`), and the transparent pool wrapper (`createIdentityAwarePool`/`withCallerIdentity`). |
| `column-level-masking-ref` | `0c312cb` | Column-level masking (shared `<table>_secured` view, `NULL`-based), plus a row-level-policies hardening pass (invoker-privilege guidance, constraint-value-type tests, session-GUC config-consistency note). |
| `column-write-permission-ref` | `ed08a71` | Discarded the `INSTEAD OF` trigger write-path design (confirmed data-loss/`RETURNING` bugs, privilege-model contradiction) and replaced it with `assertColumnsWritable` — a plain permission check in front of the app's own unmodified write. |
| `docs-integration-ref` | `625b243` | Consolidated integration docs (`docs/Row & Column Security Integration.md` as the main entry point, plus the previously-missing `specs/{rbac,column-level-security,column-level-crud}/integration.md`), the rollout-safety `@remarks` warnings on both table/view generators, `toRowPolicyCoreMapping` (bridges a custom `schemaMapping` into the policy generators' `core` option instead of configuring it twice), and a `typedoc.json`/export cleanup so `npm run docs` runs with zero warnings. |
| `module-field-catalog-ref` | `1343bc6` | `createModuleFieldCatalog` — a developer-registered, in-process (not database-stored) mapping from `(moduleKey, fieldKey)` to a real `(tableName, columnName)`, bridging the base access-control model's module abstraction to row/column policies without ever exposing a table/column name to an admin. `grantModuleColumnAccess`/`grantModuleRowConstraint`/`grantModuleScope` (multi-table fan-out). Also relaxes row-level-policies to allow dimension-only (empty-constraint) policies, confirmed with the user as an intentional, narrow change to already-shipped behavior. |

## Why these exist

Each one was created right after a feature-sized chunk of work passed the
full gate, specifically so there's a known-good point to come back to
without digging through `git log` — not a substitute for `git log`, just a
faster index into it. `docs` itself always has the real, current state;
these branches are deliberately never force-updated or reused once
created, so a given ref branch's meaning never changes after the fact.
