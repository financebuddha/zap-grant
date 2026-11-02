# Design: Interactive Playground

## Overview

Split the playground into a **pure scenario engine** (no I/O, no terminal/browser
dependency) and two thin shells that drive it: a CLI prompt loop (Phase 1) and a local web
server + static page (Phase 2). Both shells call the same functions and render the same
`ScenarioResult` shape, so Phase 2 is additive, not a rewrite.

**Alternatives rejected**
- *Keep the raw REPL and just add better `console.log` formatting.* Doesn't satisfy
  Requirement 1 (menu-driven selection) or Requirement 4 (web UI) — REPL is still
  expression-at-a-time.
- *Build the web UI first.* Phase 1's engine is a prerequisite for Phase 2 either way, and a
  terminal flow is useful standalone and ships faster.
- *Put scenario logic in the shells directly (duplicate in CLI and web).* Rejected — would
  violate "functional core, imperative shell" and risks CLI/web drifting on what counts as
  "denied" or how a reason is phrased.

This is dev tooling under `scripts/`, not a published export, so it is exempt from the
semver/packaging rules in the standards table — but it still follows functional-core /
injected-dependency / no-swallowed-errors rules because those are good design regardless.

## Public API

Nothing here is published from `src/index.ts` or any `exports` subpath. Everything lives
under `scripts/playground/` and is only ever imported by the playground's own entry points
and its own tests (if any are added — see Testing below).

```ts
// scripts/playground/scenario.ts
export interface ScenarioInput {
  userId: string;
  orgId: string;
  moduleKey: string;
  action: string;
}

export interface ScenarioResult {
  allowed: boolean;
  reason: string;              // plain-language, always present (also on allow, e.g. "allowed — whole-org admin")
  scope: Scope | null;         // from #engine/types.js; null when denied
  explainReason: ExplainResult['reason'] | null; // raw machine code backing `reason`, null when allowed
}

export async function runScenario(adapter: DbAdapter, input: ScenarioInput): Promise<ScenarioResult>;

export interface ScopeInspectionInput {
  scope: Scope;
  decl: TableScopeDeclaration;
  alias: string;
  paramOffset: number;
}
export function inspectScope(input: ScopeInspectionInput): ScopeWhereResult; // thin wrapper over scopeWhere

// scripts/playground/store.ts
export function describeUsers(data: FakeDataset): UserSummary[]; // role/org/department per seeded + added user
export function addRole(data: FakeDataset, role: FakeRole): Result<void, string>;
export function addAssignment(data: FakeDataset, assignment: FakeAssignment): Result<void, string>;
export function addGrant(data: FakeDataset, grant: FakeGrant): Result<void, string>;
```

`Result<T, string>` is `{ ok: true; value: T } | { ok: false; error: string }` — used so the
shells can report validation problems (Requirement 3.3) without exceptions crossing the
CLI/web boundary.

## Architecture

```
scripts/playground/
  scenario.ts      pure: runScenario, inspectScope, reason-phrasing table
  store.ts         pure: validate + mutate a FakeDataset (add role/assignment/grant), describeUsers
  cli.ts           imperative shell: prompt loop, calls scenario.ts + store.ts, renders to stdout
  web/
    server.ts      imperative shell: local HTTP server, JSON endpoints over scenario.ts + store.ts
    client/        static page: fetch() the JSON endpoints, render controls + result panel
scripts/playground.ts   thin entry point — keeps `npm run playground` working, delegates to cli.ts
```

Data flow: `FakeAdapter` + `FakeDataset` (existing, from `test/fixtures/fake-adapter.ts`) is
the only state. The CLI holds one `FakeDataset` + `FakeAdapter` instance for the process
lifetime; the web server holds one per server process (not per request — Requirement 3.4
says no persistence, but state should survive across requests within a session). Both
shells call `scenario.ts`/`store.ts`; neither calls `check`/`explain`/`scopeWhere` directly,
so there is exactly one place that decides what "denied" or "whole-org" means for display.

`store.ts` reuses `FakeDataset`/`FakeRole`/`FakeAssignment`/`FakeGrant` from
`test/fixtures/fake-adapter.ts` rather than redefining them — `scripts/` already depends on
`test/fixtures/` (see current `playground.ts`), so no new coupling.

## Configuration

No config object — this is a locally-run script, not a library entry point.

- CLI: no flags for Phase 1 (menu-driven per Requirement 1). `npm run playground` unchanged.
- Web: `npm run playground:web` starts the server. Binds to `127.0.0.1` only (not `0.0.0.0`),
  port chosen by the dev server tooling (random free port, e.g. Vite's default behavior),
  printed to stdout (Requirement 4.4). No env vars read.

## Error model

Not a published package, so no typed error classes exported. Within the scenario engine:
- `store.ts` mutators return `Result<void, string>` for user-caused problems (unknown
  module, duplicate assignment, malformed action) — this is Requirement 3.3's "report by
  name, don't crash."
- Anything else (a bug in the engine itself) throws and is allowed to crash the playground
  process loudly — it's a dev tool, a stack trace is the correct failure mode, not a
  swallowed error.
- The web server catches `store.ts`/`scenario.ts` results and turns `Result` failures into
  a 400 with `{ error: string }`; it does not need its own error taxonomy beyond that.

## Lifecycle

- **CLI**: `scripts/playground.ts` creates one `FakeDataset` (via `scenarioDataset()`) and
  one `FakeAdapter`, starts the prompt loop in `cli.ts`, loops until the developer exits
  (`Ctrl+C` / an explicit "quit" choice). No timers, no reconnection logic — in-memory only.
- **Web**: `server.ts` creates the same dataset/adapter once at startup, serves until the
  process is killed (`Ctrl+C`). No websockets for Phase 1 of the web UI — the client
  re-fetches on each control change (Requirement 4.2 "without a full page reload" is
  satisfied by `fetch()` + DOM update, not by a persistent connection).

## Packaging

Not published:
- Add `"scripts/"` is already excluded from `files` (only `dist`, `migrations`, `README.md`,
  `CHANGELOG.md` are listed) — no change needed there.
- New devDependencies, scoped to what each phase needs:
  - Phase 1 CLI prompts: `@clack/prompts` (small, no transitive bloat, already TS-friendly).
  - Phase 2 web: `vite` as the dev server + bundler for `web/client/` (already a common
    devDependency shape for a zero-config local page; avoids hand-rolling a static file
    server and HMR).
- `package.json` scripts: add `"playground:web": "vite scripts/playground/web"` (or
  equivalent) alongside the existing `"playground": "tsx scripts/playground.ts"`.
- `npm pack --dry-run` must still exclude `scripts/` and the new devDependencies must not
  appear in `dependencies`/`peerDependencies`.

## Testing

- `scenario.ts` and `store.ts` are pure functions — unit tests mirror them under
  `scripts/playground/__tests__/` (not `test/` root, since it's tooling, not library
  surface) using the same `FakeAdapter`/`scenarioDataset()` fixtures as the library's own
  tests. Vitest already covers both locations with no config change (confirm `vitest`
  config glob includes `scripts/**/__tests__` before relying on this).
- No tests for `cli.ts` prompt rendering or the web client (manual verification — this is
  consistent with "Out of scope: visual regression / snapshot testing of the web UI").
- Manual verification checklist (run before marking Phase 1 / Phase 2 tasks done):
  - `npm run playground` → pick each seeded user from Requirement 1's example list → decision
    and reason match what `docs/RBAC Blueprint.md` section 6 says for that scenario.
  - Add a custom role/assignment/grant → re-run a scenario → result reflects the addition.
  - Trigger each `explain` deny reason at least once (`unknown_module`,
    `no_assignment_in_org`, `no_grant_for_role_department`, `action_not_granted`) via the
    menu to confirm Requirement 1.4's phrasing covers all four.
  - `npm run playground:web` → confirm it prints a `127.0.0.1` URL, controls update the
    result panel without a full reload, and the custom-scenario form round-trips through the
    same reasons as the CLI.

## Compatibility

Dev tooling, not a published export — changes here are never a semver break for consumers.
The only compatibility concern is internal: `scenario.ts`/`store.ts` are consumed by two
shells (CLI, web), so changing their shape mid-Phase-2 means updating both call sites in the
same change, same as any internal refactor.
