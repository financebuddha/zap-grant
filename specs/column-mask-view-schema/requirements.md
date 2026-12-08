# Requirements: Independent view schema for generated column-mask views

## Introduction

`generateColumnMaskViewSql`'s `ColumnMaskViewSqlOptions.schema` currently
controls both the `FROM` target (the protected base table's schema) and the
created view's own schema — there is no way to express "generate a view
that reads from `biz.widgets` but is itself created in `biz_read`," a
design some consumers use deliberately to keep grants/listing on masked
views separate from base tables. Today this requires generating with the
table's schema and mechanically rewriting the view's schema-qualified name
in the output before committing it as a migration (confirmed in
`ZAP-GRANT-INTEGRATION-NOTES.md` item 4).

Consumers: backend engineers who want generated column-mask views placed in
a schema distinct from the base table's schema.

## Requirements

### Requirement 1: Separate `viewSchema` option

**User story:** As a backend engineer, I want to specify the view's own
schema independently of the base table's schema, so I don't have to
hand-edit generated SQL before committing it as a migration.

**Acceptance criteria**

1. WHEN calling `generateColumnMaskViewSql` THEN `ColumnMaskViewSqlOptions`
   SHALL accept an optional `viewSchema` field.
2. WHEN `viewSchema` is set THEN the generated `CREATE VIEW` statement SHALL
   qualify the view's own name with `viewSchema`, while the `FROM` clause
   and any policy-function reference continue to use `schema`/`policySchema`
   exactly as today.
3. IF `viewSchema` is omitted THEN the view SHALL be created in `schema`
   (today's behavior), so existing consumers see no behavior change.
4. IF `viewSchema` fails the library's identifier allow-list THEN the
   library SHALL throw a `ConfigError` naming the field, not emit unsafe SQL.

### Requirement 2: No change to masking semantics or safety properties

**User story:** As a backend engineer, I want placing the view in a
different schema to be purely a naming/location change, so the
`security_invoker` and default-deny masking behavior I already rely on is
unaffected.

**Acceptance criteria**

1. A view generated with `viewSchema` set SHALL be functionally identical
   (masking logic, `security_invoker = true`, default-deny behavior) to one
   generated with `viewSchema` omitted and manually moved — only the
   `CREATE VIEW` target's schema qualifier differs.
2. The generated SQL SHALL remain side-effect-free (it only returns SQL
   text; it does not execute anything), consistent with the rest of the
   generate-SQL functions in the library.

## Out of scope

- **Automatically granting privileges** on the view's schema (e.g.
  `GRANT USAGE ON SCHEMA biz_read`) — the generated SQL covers the view
  definition only, consistent with today's scope; grants remain the
  consumer's own migration responsibility.
- **Non-Postgres backends.**
