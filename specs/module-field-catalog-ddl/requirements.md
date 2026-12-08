# Requirements: DDL generator for the module field catalog table

## Introduction

Row-level policies and column-level policies each ship a `generate*BaseSql`
function that produces the shared table DDL plus evaluation functions needed
to use that subsystem. The module field catalog
(`createPgModuleFieldCatalogRepository` and its CRUD functions) has no
equivalent: the library exports a data-only repository, but the consumer
must independently infer and hand-write the catalog table's DDL by
cross-referencing the `PersistedModuleFieldCatalogEntry` type field-by-field
— there is no canonical, library-provided DDL anywhere, unlike the other two
policy subsystems (confirmed in `ZAP-GRANT-INTEGRATION-NOTES.md` item 7).

Consumers: backend engineers adopting the persisted module field catalog who
currently have no library-provided migration to start from.

## Requirements

### Requirement 1: `generateModuleFieldCatalogBaseSql` function

**User story:** As a backend engineer, I want a library-provided function
that generates the module field catalog table's DDL, so I don't have to
reverse-engineer the schema from the TypeScript type.

**Acceptance criteria**

1. The library SHALL export a `generateModuleFieldCatalogBaseSql` function,
   consistent in shape and calling convention with `generateRowPolicyBaseSql`
   and `generateColumnPolicyBaseSql`.
2. WHEN called with a schema/table-name configuration THEN it SHALL return
   `CREATE TABLE` SQL (as a string, not executed) for a table with columns
   matching every field on `PersistedModuleFieldCatalogEntry` — at minimum
   `id`, `module_key`, `field_key` (unique together), `table_name`, and
   `column_name`.
3. The function SHALL be side-effect-free: it returns SQL text and executes
   nothing, consistent with `generateRowPolicyBaseSql`/
   `generateColumnPolicyBaseSql`.
4. IF a configured schema or table name fails the library's identifier
   allow-list THEN the function SHALL throw a `ConfigError` naming the
   field, not emit unsafe SQL.

### Requirement 2: Consistency with existing policy-generator conventions

**User story:** As a backend engineer already familiar with the row/column
policy generators, I want the module field catalog generator to look and
behave the same way, so I don't have to learn a new pattern.

**Acceptance criteria**

1. The generator's options type SHALL support the same `schema`-qualification
   mechanism introduced for row/column policies (see
   `specs/schema-qualified-mapping/`), including an independent schema if
   applicable.
2. The generated SQL SHALL include the unique constraint on
   `(module_key, field_key)` needed by `createPgModuleFieldCatalogRepository`'s
   existing `DuplicateCatalogEntryError` behavior, so the generated table and
   the existing repository code stay consistent with no further manual
   schema changes.

## Out of scope

- **Changing the `PersistedModuleFieldCatalogEntry` type or repository
  behavior** — this feature only adds a DDL generator matching the existing
  type; it does not alter the catalog's data model.
- **Non-Postgres backends.**
