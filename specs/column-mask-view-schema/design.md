# Design: Independent view schema for generated column-mask views

## Overview

Add an optional `viewSchema` field to `ColumnMaskViewSqlOptions`. In
`generateColumnMaskViewSql` (`src/engine/column-policies/sql.ts`), the
`FROM`/target-table qualification continues to use `schema`
(`qualifiedTarget`) exactly as today; only `qualifiedView`'s own schema
qualifier switches to `viewSchema ?? schema`. No other part of the
generated SQL (masking `CASE` expressions, `zg_column_visible` calls,
`security_invoker`) changes.

**Alternatives rejected:**

- **Reinterpret `schema` as "view schema" and add a separate `tableSchema`
  option instead.** Rejected — would be a breaking rename for every
  existing caller of `generateColumnMaskViewSql` that relies on `schema`
  meaning the table's schema (today's only meaning). Adding `viewSchema` is
  purely additive.
- **Infer the view's schema from the view name itself** (e.g.
  `"biz_read.widgets_sv"` as the `viewName` string). Rejected — breaks the
  existing identifier-validation discipline, which validates `viewName` as
  a bare identifier, and would silently reintroduce schema-qualification
  parsing the library elsewhere avoids (see `schema-qualified-mapping`'s
  rejection of ad hoc dotted names).

## Public API

```ts
// src/engine/column-policies/sql.ts
interface ColumnMaskViewSqlOptions {
  tableName: string;
  columns: string[];
  exemptColumns?: string[];
  schema?: string;        // unchanged: base table's schema
  viewSchema?: string;    // NEW: view's own schema; defaults to `schema`
  viewName?: string;
  policySchema?: string;
  policyTable?: string;
  session?: RowPolicySessionConfig;
}

function generateColumnMaskViewSql(options: ColumnMaskViewSqlOptions): RowPolicySqlResult;
```

## Architecture

```
generateColumnMaskViewSql({ tableName: 'widgets', schema: 'biz', viewSchema: 'biz_read', columns: [...] })
  qualifiedTarget = quoteQualified('biz', 'widgets')            // unchanged source
  qualifiedView   = quoteQualified(viewSchema ?? schema, viewName) // NEW: 'biz_read' wins
  → CREATE OR REPLACE VIEW "biz_read"."widgets_sv"
      WITH (security_invoker = true) AS
      SELECT ... FROM "biz"."widgets";
```

`viewSchema` is validated with the same identifier allow-list already
applied to `schema`/`policySchema` — no new validation path.

## Configuration

No new top-level config object; `viewSchema` is a sibling option alongside
`schema`/`policySchema` on `ColumnMaskViewSqlOptions`, resolved the same way
(optional, falls back when omitted).

## Error model

- `createConfigError('columnMaskView.viewSchema')` — invalid `viewSchema`
  identifier, same factory/pattern as the existing `schema`/`policySchema`
  validation in this function.
- No other error-model changes.

## Lifecycle

No change — `generateColumnMaskViewSql` remains pure and synchronous,
returning SQL text only, never executing it (Requirement 2.2).

## Packaging

No new entry point; ships from the existing `zap-grant` export.

## Testing

- **Unit (`test/column-policies/sql.test.ts`):** `viewSchema` omitted →
  byte-identical output to before this change (view qualified with
  `schema`, regression guard for Requirement 1.3); `viewSchema` set →
  `CREATE VIEW` qualifies the view with `viewSchema` while `FROM` still
  qualifies with `schema`; invalid `viewSchema` throws `ConfigError`;
  `security_invoker = true` still present regardless (Requirement 2.1).
- **Contract (real Postgres, optional/CI-gated):** apply generated SQL with
  `schema: 'biz'`, `viewSchema: 'biz_read'` against a two-schema fixture;
  confirm the view lands in `biz_read` and reads correctly from `biz`.

## Compatibility

Purely additive: `viewSchema` is optional, defaults to `schema` (today's
only behavior). No existing generated-SQL output changes for a caller who
doesn't set it.
