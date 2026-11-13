# Requirements: Consistent schema resolution across column-policy call sites

## Introduction

Column masking's generated objects and runtime checks are configured at
four independent call sites — `generateColumnPolicyBaseSql` (`schema`),
`generateColumnMaskViewSql` (`policySchema`), `assertColumnsWritable`
(`policySchema`), and `createPgColumnPolicyRepository` (`schema`) — each
with its own optional override defaulting to `'public'` independently.
Nothing ties them together: if a consumer puts the policy table/functions
in a non-`public` schema and passes the override at some call sites but
forgets it at others, the result is either a "function does not exist"
error, or — in the worse case where a same-named function happens to exist
in `public` for an unrelated reason — a silent evaluation against the wrong
policy data. This is the same class of problem as `SchemaMapping`/
`RowPolicyCoreMapping` drift (see `specs/schema-qualified-mapping/`), just
recurring at the plain-string-option level across four call sites instead
of two typed config objects.

Consumers: backend engineers placing column-masking policy objects in a
non-default Postgres schema who use more than one of these four functions
together (the normal case — generating the view and base SQL, then also
calling `assertColumnsWritable` at write time, all against the same policy
schema).

## Requirements

### Requirement 1: Single source of truth for the column-policy schema

**User story:** As a backend engineer, I want to configure the column-policy
schema once and have it flow to every call site that needs it, so I can't
forget to pass it somewhere and end up silently pointed at the wrong
schema.

**Acceptance criteria**

1. The library SHALL provide a single `ColumnPolicySchemaConfig`-shaped
   object (or equivalent) that a consumer constructs once and passes to
   `generateColumnPolicyBaseSql`, `generateColumnMaskViewSql`,
   `assertColumnsWritable`, and `createPgColumnPolicyRepository`, so all
   four resolve the same schema from the same source.
2. IF a consumer passes a raw `schema`/`policySchema` string directly to one
   of the four call sites instead of the shared config object THEN existing
   behavior (today's independent per-call-site default) SHALL be preserved,
   so existing consumers see no behavior change.
3. WHEN the shared config's schema differs from `'public'` THEN all four
   call sites, when given that shared config, SHALL resolve to the exact
   same schema string with no further per-call-site repetition required.

### Requirement 2: Loud failure on mismatch, not silent wrong-schema evaluation

**User story:** As a backend engineer, I want a schema mismatch across these
call sites to fail loudly, so a misconfiguration surfaces immediately
instead of as a hard-to-diagnose "policy not applying" bug.

**Acceptance criteria**

1. IF `assertColumnsWritable` (or any of the other three functions) is
   called with an explicit `policySchema`/`schema` value that cannot
   resolve to a function/table created by the other three call sites'
   configured schema, the resulting Postgres error (e.g. "function does not
   exist") SHALL propagate with the attempted schema name visible in the
   error message or `cause`, not be swallowed or misreported as an
   unrelated failure.
2. The library's docs SHALL state explicitly that all four call sites must
   agree on the column-policy schema, and SHALL recommend constructing the
   shared config object from Requirement 1 instead of repeating a bare
   string at each call site.

## Out of scope

- **Runtime cross-validation that queries Postgres to confirm all four
  call sites' schema settings actually match a real deployed object.**
  Rejected as a design addition — every SQL-generating function in this
  library is synchronous and introspection-free; this feature only adds a
  single shared config value, not a runtime consistency check against the
  database.
- **Extending this pattern to row-level policies' base-SQL/session config.**
  Row-level policies already centralize schema via `RowPolicyCoreMapping`+
  `generateRowPolicyBaseSql`'s shared `opts.schema`; if a parallel issue is
  found there it is a separate spec.
