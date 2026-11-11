# Module Field Catalog — Integration & Use Cases

**Status:** Implemented (see `progress.md`).
**Spec:** `specs/module-field-catalog/requirements.md`
**See also:** `docs/Row & Column Security Integration.md`;
`specs/row-level-policies/integration.md` and
`specs/column-level-security/integration.md` for the two mechanisms this
feature bridges to.

## What this feature provides

- **A business-facing vocabulary for row/column policy grants.** Instead
  of an admin action naming a real `tableName`/`columnName`, it names a
  `moduleKey`/`fieldKey` — the same vocabulary the base access-control
  model already uses for `modules`.
- **A hard guarantee, not a convention:** the catalog mapping
  `(moduleKey, fieldKey) → (tableName, columnName)` is a plain in-process
  object a developer builds once, in reviewed code. There is no function
  anywhere in this library that writes to it at runtime — so "admins can't
  see or redirect schema" isn't enforced by hiding a field in a response,
  it's enforced by there being no write path for anyone else at all.
- **Multi-table fan-out in one call.** A module that spans several tables
  (because its business fields happen to live on different tables) can be
  scoped to a role/org/department in a single `grantModuleScope` call —
  one row policy gets created per distinct table behind the scenes.

## Intended integration flow

1. **Register the catalog once, at startup, in reviewed code:**
   ```ts
   const catalog = createModuleFieldCatalog([
     { moduleKey: 'email_management', fieldKey: 'name', tableName: 'contacts', columnName: 'name' },
     { moduleKey: 'email_management', fieldKey: 'age', tableName: 'profiles', columnName: 'age' },
   ]);
   ```
   Throws `ConfigError` immediately on an invalid identifier or a
   duplicate `(moduleKey, fieldKey)` pair — caught at boot, not at an
   admin's request time.

2. **Admin-facing discovery** — `catalog.listFields(moduleKey)` returns
   field keys only, safe to return directly in an API response.

3. **Grant column access** — `grantModuleColumnAccess(catalog, columnPolicyRepo, { moduleKey, fieldKey, roleId, orgId?, departmentId?, canRead?, canWrite? })`.

4. **Grant a row-value constraint** — `grantModuleRowConstraint(catalog, rowPolicyRepo, { moduleKey, fields: [{ fieldKey, allowedValues }], roleId, orgId?, departmentId? })`. All supplied fields must resolve to the same table; mixing fields from two tables is rejected before any policy is written.

5. **Grant module-wide scope** — `grantModuleScope(catalog, rowPolicyRepo, { moduleKey, roleId, orgId?, departmentId? })` — one dimension-only row policy per distinct table the module spans.

6. **Everything downstream is unchanged:** `zg_row_visible`/
   `zg_column_visible`/`zg_column_writable`, the generated view/table SQL,
   and `createIdentityAwarePool`/`withCallerIdentity` are exactly as
   documented in the row-level-policies and column-level-security guides —
   this feature only changes how a policy gets *written*, never how it's
   *evaluated*.

## Use cases

### UC1 — A module spanning two tables, scoped in one admin action
- **Context:** `email_management` exposes `name`/`surname` (on `contacts`)
  and `age`/`profession` (on `profiles`).
- **Setup:** `grantModuleScope(catalog, rowPolicyRepo, { moduleKey: 'email_management', roleId, orgId, departmentId })`.
- **Outcome:** two row policies created — one for `contacts`, one for
  `profiles` — from a single call; the caller never named either table.

### UC2 — Per-field read/write toggles, resolved transparently
- **Context:** `age` should be readable by a role but not writable;
  `profession` should be both.
- **Setup:** two `grantModuleColumnAccess` calls, one per field, differing
  only in `canWrite`.
- **Outcome:** each resolves to its own real column independently (`age`
  on `profiles`, in this example) — the admin never needs to know they
  live on the same table, or a different one.

### UC3 — Row-value constraint spanning two unrelated fields on the same table
- **Context:** restrict a role to rows where `lender_code` is `X` *and*
  `region` is `APAC`, both columns on `processing_emails`.
- **Setup:** `grantModuleRowConstraint(catalog, rowPolicyRepo, { moduleKey, fields: [{ fieldKey: 'lenderCode', allowedValues: ['X'] }, { fieldKey: 'region', allowedValues: ['APAC'] }], roleId, orgId })`.
- **Outcome:** one row policy with both constraints (AND semantics,
  exactly as in `specs/row-level-policies/integration.md`'s UC4) —
  the catalog only changed how the constraint keys were named, not the
  semantics underneath.

### UC4 — Rejecting a cross-table constraint request, before any write
- **Context:** an admin (or a buggy caller) requests a row constraint
  naming two fields that happen to live on different tables.
- **Outcome:** `grantModuleRowConstraint` throws `ConfigError` before
  calling `repo.createPolicy` at all — no partial policy, no silent
  single-table fallback.

### UC5 — A field used for both row and column purposes
- **Context:** `lenderCode` is used both to mask the column for most
  roles and to constrain which rows a specific role sees.
- **Setup:** one `grantModuleColumnAccess` call and, independently, one
  `grantModuleRowConstraint` call, both naming `fieldKey: 'lenderCode'`.
- **Outcome:** both succeed independently — the catalog doesn't
  distinguish "row-constrainable" from "column-maskable" fields; it's
  purely the admin's choice which mechanisms a given field is used for.

## Operational notes

- **Optionality is per field, per mechanism.** Registering a field in the
  catalog never obligates using it for row constraints, column grants,
  both, or either — a consumer who never calls any `grantModule*` function
  for a given field sees no masking/filtering behavior tied to it at all.
- **No new privilege surface.** Every `grantModule*` function delegates to
  the same `ColumnPolicyRepository`/`RowPolicyRepository` the app already
  constructed — the privileges/threat-model notes in
  `specs/row-level-policies/integration.md` and
  `specs/column-level-security/integration.md` apply unchanged.
