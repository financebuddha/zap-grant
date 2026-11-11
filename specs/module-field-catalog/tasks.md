# Tasks: Module field catalog

Implementation plan for `requirements.md`/`design.md`. One task at a time;
mark `[x]` only after `npm run typecheck` and `npm test` pass.

- [ ] 1. Catalog core
  - [ ] 1.1 `ModuleFieldCatalogEntry`/`ModuleFieldCatalog` types and
        `createModuleFieldCatalog(entries)` in
        `src/engine/module-field-catalog/catalog.ts`: validates
        `tableName`/`columnName` identifiers, rejects duplicate
        `(moduleKey, fieldKey)` pairs, builds an immutable lookup.
        `listFields`/`tablesForModule` read-only accessors.
  - [ ] 1.2 Unit tests: `test/module-field-catalog/catalog.test.ts` —
        valid entries resolve; invalid identifiers rejected with
        `ConfigError`; duplicate `(moduleKey, fieldKey)` rejected;
        `listFields` return shape contains no `tableName`/`columnName`;
        `tablesForModule` returns the correct distinct set, including for
        a module spanning more than one table.
  - _Requirements: 1.1, 1.3, 1.4, 2.1_

- [ ] 2. Per-field column access grant
  - [ ] 2.1 `grantModuleColumnAccess(catalog, repo, input)` in
        `src/engine/module-field-catalog/admin.ts`: resolves `fieldKey`,
        calls `repo.createPolicy`/`updatePolicy` (create-or-update by
        `(tableName, columnName, roleId, orgId, departmentId)`, matching
        how `createColumnPolicy` is used directly today) with the real
        identifiers.
  - [ ] 2.2 Unit tests against a fake `ColumnPolicyRepository`: resolves to
        the expected `tableName`/`columnName` call; unknown `fieldKey`
        rejected before any repo call.
  - _Requirements: 2.2, 3.1, 3.2, 3.3_

- [ ] 3. Per-field row-value constraint grant
  - [ ] 3.1 `grantModuleRowConstraint(catalog, repo, input)`: resolves
        every supplied `fieldKey`, rejects (before any repo call) if they
        resolve to more than one distinct table, builds the constraints
        object keyed by real `columnName`, calls
        `repo.createPolicy`/`updatePolicy`.
  - [ ] 3.2 Unit tests against a fake `RowPolicyRepository`: single-field
        and multi-field-same-table cases resolve correctly; multi-field
        cross-table case rejected with `ConfigError`; unknown `fieldKey`
        rejected.
  - _Requirements: 4.1, 4.2_

- [ ] 4. Module-wide scope grant (multi-table fan-out)
  - [ ] 4.1 `grantModuleScope(catalog, repo, input)`: creates one
        dimension-only row policy (`constraints: {}`) per distinct table
        in `catalog.tablesForModule(moduleKey)`.
  - [ ] 4.2 Unit tests against a fake `RowPolicyRepository`: a
        single-table module creates exactly one policy; a module spanning
        N tables creates exactly N, one per table, with identical
        role/org/department dimensions.
  - [ ] 4.3 `grantModuleScope`'s `Promise<RowPolicy[]>` return value is
        developer-facing (plain internal app code), and `RowPolicy`
        already carries `tableName` today — Requirement 5.3 constrains
        what the *admin* receives over whatever HTTP/API surface the
        consuming app builds, not this function's return type. Document
        this split in the TSDoc: the consuming app's admin-facing
        endpoint must not forward this return value verbatim to an admin
        response; the library itself has no HTTP layer to enforce that.
  - _Requirements: 5.1, 5.2, 5.3_

- [ ] 5. End-to-end integration against real Postgres
  - [ ] 5.1 `test/module-field-catalog/integration.test.ts`: reusing the
        existing row/column policy test harness (`freshTestPool`,
        `generateRowPolicyBaseSql`/`generateColumnPolicyBaseSql`, a
        fixture table), prove a grant made through
        `grantModuleColumnAccess`/`grantModuleRowConstraint`/
        `grantModuleScope` is indistinguishable in enforcement from one
        made directly through `createColumnPolicy`/`createRowPolicy` —
        same masking/filtering behavior, same default deny, no DDL
        involved at any point.
  - _Requirements: 6.1, 6.2, 6.3_

- [ ] 6. Composability & public API surface
  - [ ] 6.1 Barrel `src/engine/module-field-catalog/index.ts`.
  - [ ] 6.2 Export from `src/index.ts`: `createModuleFieldCatalog`,
        `grantModuleColumnAccess`, `grantModuleRowConstraint`,
        `grantModuleScope`, and their option/result types.
  - [ ] 6.3 Full suite (`npm run typecheck`, `npm test`, `npm run lint`,
        `npm run format:check`) green; confirm no existing export's
        signature changed.
  - _Requirements: 6.1, 6.2, 6.3_

- [ ] 7. Docs
  - [ ] 7.1 `README.md`: a short new section showing
        `createModuleFieldCatalog` + one `grantModuleColumnAccess` call +
        one `grantModuleScope` call, explicitly noting the admin surface
        never sees a table/column name.
  - [ ] 7.2 `CHANGELOG.md`: `Unreleased`/`Added` entry.
  - [ ] 7.3 `specs/module-field-catalog/progress.md` and
        `specs/module-field-catalog/integration.md` (mirroring the other
        three features' docs), plus a pointer from
        `docs/Row & Column Security Integration.md`'s top table.
  - _Requirements: (documentation; no acceptance criteria of its own)_
