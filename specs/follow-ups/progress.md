# Follow-ups: RLS, Column-Level, and CRUD — Implementation Progress

Tracks "all step by step" follow-up implementation requested after initial RLS (row-level) and column-level masking completion.

## Status legend
- [ ] Not started
- [~] In progress
- [x] Done (tests passing for the slice)

## Current focus
**No unblocked implementation slices remaining.** A/B initial hardening passes and regressions are done; remaining A/B items are discretionary refinements. **C (column-level CRUD) implementation is blocked** on design decisions/spec finalization (requirements/design/tasks drafted).

## Plan

### A. Row-level policies (RLS) hardening
1. **[x] Constraint comparison/type/null semantics** (initial pass)
   - [x] Added tests for numeric, boolean, and null constraint values (`test/row-policies/constraints-semantics.test.ts`).
   - [x] Verified current `zg_row_visible` jsonb comparison semantics correctly match number/boolean/null values; no SQL logic change required.
2. **[x] Core schema/mapping configurability & consistency** (initial pass)
   - [x] Base SQL already supports configurable core `assignments` schema and session GUCs (prior hardening).
   - [x] Documented session GUC config consistency requirement (base SQL vs runtime identity helpers) in `specs/row-level-policies/integration.md`.
   - [x] Reviewed configuration surfaces (RLS/column base & view/table SQL options, policy store options, session helpers, async pool) — aligned for current scope; further mapping unification remains a possible enhancement.
3. **[x] Security/privilege & function hardening guidance** (initial pass)
   - [x] Added invoker-privilege/threat-model comments in generated RLS and column-policy SQL functions.
   - [x] Expanded README RLS/column sections with least-privilege, `NOBYPASSRLS`, and bypass/threat-model notes.
   - [ ] Optional/future: explicit grant-generation options, `SECURITY DEFINER` tradeoffs (if ever considered), deeper ops checklist.
4. **[ ] Policy semantics & error normalization** (discretionary)
   - Consider uniqueness/precedence behavior, clearer validation/errors, and edge cases as needs arise.
5. **[x] Broader regression/docs stabilization** (ongoing baseline)
   - [x] `npx tsc --noEmit` passed.
   - [x] Full test suite passed (`npx vitest run`: 28 files, 193 tests).
   - [ ] Continue updating docs/changelog as further hardening/CRUD work lands.

### B. Column-level masking hardening
1. **[x] Schema/config alignment & consistency** with RLS patterns (initial pass)
   - Reviewed base/view SQL options, policy store options, and identity reuse — consistent with RLS patterns for current scope.
2. **[x] Security/privilege & grants guidance** for `zg_column_visible` and secured views (initial pass)
   - [x] Shared initial guidance via generated SQL comments and README (mirrors RLS).
   - [ ] Optional/future: column-view-specific grant-generation/protection guidance.
3. **[ ] Policy semantics & error normalization** (discretionary)
   - Consider uniqueness/precedence behavior, clearer validation/errors, and edge cases as needs arise.
4. **[x] Docs/tests stabilization** (initial pass)
   - [x] Existing column-policy tests/docs in place and passing; broader regression green.
   - [ ] Additional edge-case tests/docs as semantics evolve.

### C. Column-level write/CRUD support (shadow/secured views)
1. **[~] Requirements/design/tasks spec** for write-path semantics (read vs write permissions, INSERT/UPDATE/DELETE, `RETURNING`, fail-closed rules, composition with RLS).
   - [x] Draft requirements: `specs/column-level-crud/requirements.md`
   - [x] Draft design: `specs/column-level-crud/design.md`
   - [x] Draft task breakdown: `specs/column-level-crud/tasks.md` (decision-gated phases)
   - [x] Draft progress tracker: `specs/column-level-crud/progress.md`
   - [ ] Decision resolution and spec finalization (blocking implementation)
2. **[ ] Implement read-only-safe foundations (if any) / spec approval checkpoint**
3. **[ ] Incremental CRUD implementation** (only after spec decisions) — `INSTEAD OF` triggers, write-policy model, tests, docs.

## Log
- **Started:** Created follow-ups tracker for "all step by step" work; beginning with RLS constraint semantics hardening.
- **A1 done (initial pass):** Added `test/row-policies/constraints-semantics.test.ts` (numeric/boolean/null constraint values) — passing; confirmed existing `zg_row_visible` jsonb comparison behavior is correct for these cases, no generated SQL change needed.
- **C1 started (draft):** Created `specs/column-level-crud/requirements.md` (draft write-path requirements: read/write permission model, secured write surface, INSERT/UPDATE/DELETE/RETURNING fail-closed semantics, identity/default-deny, schema evolution/operability, open decisions) and `specs/column-level-crud/progress.md`. Design/tasks and implementation pending decisions.
- **C1 progress (draft):** Added `specs/column-level-crud/design.md` (leading approach: `INSTEAD OF` triggers on secured view, policy-model extension options, identity reuse, operation semantics, generated artifacts, evolution/fail-closed strategy, testing plan, open questions, incremental plan). Task breakdown still pending decisions.
- **A2 progress:** Added session-GUC config consistency note to RLS integration docs. Remaining config-surface alignment and documentation still pending.
- **A3/B2 progress:** Added security/privilege guidance (invoker semantics, least privilege, `NOBYPASSRLS`, bypass/threat model) in generated SQL function comments (`zg_row_visible`, `zg_column_visible`) and README sections 8/9. RLS/column SQL unit tests still passing.
- **A2/A5/B1/B4 progress:** Marked config-surface alignment and baseline regression/docs stabilization as initial-pass complete (reviewed RLS/column config surfaces; `tsc --noEmit` and full `vitest run` green: 28 files, 193 tests).
- **A3/B2 initial pass:** Marked security/privilege guidance complete for initial pass (generated SQL comments + README); deeper grant-generation/ops guidance left optional.
- **C1 progress:** Added draft decision-gated task breakdown `specs/column-level-crud/tasks.md` and updated CRUD/follow-ups trackers. **C2/C3 implementation blocked** pending design decisions and spec finalization (read/write model, write surface, `RETURNING`/upsert/default semantics, error model, regeneration). Remaining A/B items are discretionary refinements unless new requirements arise.


