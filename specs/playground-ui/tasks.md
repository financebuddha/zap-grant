# Tasks: Interactive Playground

## Phase 1 — CLI playground

- [x] 1. Scenario engine core
  - [x] 1.1 Create `scripts/playground/scenario.ts`: `ScenarioInput`, `ScenarioResult`, `runScenario()` wrapping `check`/`explain`, and a reason-phrasing table covering all `ExplainResult['reason']` values plus allow cases (whole-org admin vs. department grant)
  - [x] 1.2 Create `scripts/playground/scope.ts`: `ScopeInspectionInput`, `inspectScope()` thin wrapper over `scopeWhere`
  - [x] 1.3 Unit tests in `scripts/playground/__tests__/scenario.test.ts` covering: allow (whole-org), allow (department grant), each of the four deny reasons, and `inspectScope` with default and custom column mappings
  - _Requirements: 1.3, 1.4, 2.1, 2.2_

- [x] 2. Scenario store (custom data)
  - [x] 2.1 Create `scripts/playground/store.ts`: `Result<T, string>` type, `describeUsers()`, `addRole()`, `addAssignment()`, `addGrant()` operating on `FakeDataset` from `test/fixtures/fake-adapter.ts`, validating module/role/action references and rejecting duplicates by name
  - [x] 2.2 Unit tests in `scripts/playground/__tests__/store.test.ts` covering: successful add of each kind, unknown module/role rejected with a named error, duplicate assignment rejected, `describeUsers()` reflects both seeded and added users
  - _Requirements: 3.1, 3.2, 3.3_

- [x] 3. CLI shell
  - [x] 3.1 Add `@clack/prompts` devDependency
  - [x] 3.2 Create `scripts/playground/cli.ts`: menu loop — "run scenario" (user → org → module → action, restricted to dataset values, prints `ScenarioResult`), "inspect scope" (prompts for column mapping, prints `inspectScope` output), "add role/assignment/grant" (prompts per field, prints `store.ts` result or error), "quit"
  - [x] 3.3 Rewrite `scripts/playground.ts` as a thin entry point: build `scenarioDataset()` + `FakeAdapter`, hand off to `cli.ts`'s loop; keep the existing intro banner content (scenario matrix reference) but move menu control into `cli.ts`
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 2.1, 2.2, 3.1, 3.2, 3.3_

- [x] 4. Manual verification (Phase 1)
  - [x] 4.1 Run `npm run playground`, walk every seeded user from the Requirement 1 example list, confirm decision/reason matches `docs/RBAC Blueprint.md` section 6
  - [x] 4.2 Add a custom role/assignment/grant via the menu, re-run a scenario, confirm it reflects the addition
  - [x] 4.3 Trigger each of the four `explain` deny reasons via the menu and confirm phrasing is correct
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 3.1, 3.2, 3.3_

## Phase 2 — Web playground

- [x] 5. Web server
  - [x] 5.1 Add `vite` devDependency; scaffold `scripts/playground/web/server.ts` — builds `scenarioDataset()` + `FakeAdapter` once at startup, binds `127.0.0.1` only, prints the local URL on start
  - [x] 5.2 Add JSON endpoints in `server.ts` over the Phase 1 engine: `GET /api/meta` (users/orgs/modules/actions/roles), `GET /api/scenario?...`, `POST /api/scope`, `POST /api/role`, `POST /api/assignment`, `POST /api/grant` — each a thin adapter over `scenario.ts`/`store.ts`, `Result` failures mapped to HTTP 400 with `{ error }`
  - [x] 5.3 Add `"playground:web"` script to `package.json`
  - _Requirements: 4.1, 4.3, 4.4_

- [x] 6. Web client
  - [x] 6.1 Scaffold `scripts/playground/web/client/` (`index.html` + a small script, no framework needed given the scope): four selectors (user/org/module/action) populated from `GET /api/meta`, result panel rendered from `GET /api/scenario`
  - [x] 6.2 Wire selector `change` events to re-fetch and re-render the result panel without a full page reload
  - [x] 6.3 Add a form for custom role/assignment/grant posting to the Phase 1 endpoints, rendering `{ error }` responses inline on failure
  - _Requirements: 4.1, 4.2, 4.3_

- [x] 7. Manual verification (Phase 2)
  - [x] 7.1 Run `npm run playground:web`, confirm a `127.0.0.1` URL is printed and the page loads
  - [x] 7.2 Change each selector and confirm the result panel updates without a full reload
  - [x] 7.3 Add a custom scenario via the web form, confirm it round-trips through the same reasons as the CLI (cross-check against task 4.2's result for the same input)
  - _Requirements: 4.1, 4.2, 4.3, 4.4_

## Phase 3 — Visual redesign (dev-tool UI polish)

Direction given directly by the user as a detailed UI/UX spec (header bar, 3-pane layout,
glassmorphism, design tokens, bottom event-log dock) — treated as the approved design for
this phase, no separate design.md round needed since it fully specifies the target. No
behavior change: same `/api/meta`, `/api/scenario`, `/api/role`, `/api/assignment`,
`/api/grant` endpoints, same underlying engine.

- [x] 8. Design tokens and shell layout
  - [x] 8.1 Create `scripts/playground/web/client/styles.css`: CSS custom properties for color/spacing/radius/font tokens, glassmorphism utility classes (`backdrop-blur`, translucent borders, soft shadows), dark-first palette with accent glow
  - [x] 8.2 Rebuild `index.html` shell: fixed header (title, version badge, preset selector, reset action), 3-pane grid (fixed-width sidebar, flexible canvas, fixed-height bottom dock)
  - _Requirements: 4.1, 4.2 (same capability, new presentation)_

- [x] 9. Sidebar: scenario controls + custom data
  - [x] 9.1 Move user/org/module/action selectors and the role/assignment/grant forms into the sidebar, tabbed ("Scenario" / "Custom data"), rendering the live `ScenarioInput` as a JSON config block
  - _Requirements: 4.1, 4.3_

- [x] 10. Canvas: result sandbox with metrics
  - [x] 10.1 Render the scenario result as a status card (allow/deny) in the center canvas against a subtle grid background, with a render-time-ms indicator measured client-side around the `/api/scenario` fetch
  - _Requirements: 4.2_

- [x] 11. Bottom dock: event log
  - [x] 11.1 Add a timestamped, scrollable event log (scenario runs, custom-data mutations, errors) in the bottom dock with a clear-log action
  - _Requirements: 4.2, 4.3_

- [x] 12. Manual verification (Phase 3)
  - [x] 12.1 `npm run playground:web`, confirm layout renders as specified, selectors still drive the canvas result, forms still add custom data and log events, no regressions vs. Phase 2 behavior — verified via headless Chrome (puppeteer-core, installed ephemerally with `--no-save` and removed after) plus a full-page screenshot

## Phase 4 — Full CRUD on custom data

User direction (confirmed): keep the small seeded dataset as-is (it's the "preset"), but let a
developer fully create/read/update/delete roles, modules, assignments, and grants during a
session — not just add. No assertion/pass-fail feature (explicitly dropped). Still in-memory
only, no persistence.

- [x] 13. Store: full CRUD
  - [x] 13.1 In `scripts/playground/store.ts`: add `addModule()`/`removeModule()` (remove guarded against grants still referencing the module), `updateRole()` (name/isAdmin), `removeRole()` (guarded against assignments/grants still referencing it), `removeAssignment()`, `updateGrant()` (replace actions on an existing role+department+module grant), `removeGrant()` — all returning `Result<void, string>` with named errors on guard failures
  - [x] 13.2 Unit tests in `scripts/playground/__tests__/store.test.ts` for every new function: success path, guard-rejected delete (in-use role/module), not-found update/remove
  - _Requirements: 3.1, 3.2, 3.3_

- [x] 14. CLI: expose CRUD
  - [x] 14.1 Extend `scripts/playground/cli.ts` menu with "View all data" (lists roles/modules/assignments/grants), "Edit role", "Remove role", "Remove assignment", "Edit grant actions", "Remove grant", "Add module", "Remove module" — reusing task 13's store functions, printing `Result` errors by name
  - _Requirements: 3.1, 3.2, 3.3_

- [x] 15. Web: Data tab with CRUD
  - [x] 15.1 Add a third sidebar tab, "Manage data", listing current roles, modules, assignments, and grants as compact rows, each with an inline delete button wired to the new remove endpoints; "Add data" tab gained an "Add module" form
  - [x] 15.2 Add JSON endpoints in `scripts/playground/web/server.ts` for each new store function: `POST /api/module`, `POST /api/module/remove`, `POST /api/role/update`, `POST /api/role/remove`, `POST /api/assignment/remove`, `POST /api/grant/update`, `POST /api/grant/remove` — registered before their shorter prefixes (`/api/role/update` before `/api/role`, etc.) since connect matches by path prefix
  - [x] 15.3 Wire delete actions in `main.js` to call the new endpoints, refresh the Manage data tab and dropdowns, and log the mutation (or guard-rejection error) in the event log
  - _Requirements: 3.1, 3.2, 3.3_

- [x] 16. Manual verification (Phase 4)
  - [x] 16.1 `npm run playground:web` — verified via headless Chrome: add module → appears in Manage data → remove it → disappears; attempting to remove an in-use role (`role-head`) correctly surfaces the "role still has assignments" guard error in the event log instead of crashing; curl-verified every new endpoint directly (module add/remove, role update/remove-guard, assignment remove, grant update/remove)
  - [x] 16.2 `npm run playground` — repeat the same flow through the CLI menu — confirmed by user: view-data, add module, add role, add grant, cancel mid-flow (handled gracefully), add assignment, scope inspection all worked

- [x] 17. Broader preset coverage (org/department CRUD dropped per user direction; expand sample data instead)
  - [x] 17.1 Create `scripts/playground/preset.ts`: `playgroundDataset()` layers extra departments (sales, support, finance), a second module (`support_tickets`), and roles/grants/assignments spanning them on top of the library's own `scenarioDataset()`, built via the playground's own `store.ts` CRUD functions (not a hand-rolled duplicate dataset) — the shared library fixture `test/fixtures/fake-adapter.ts` is left untouched
  - [x] 17.2 Switch `scripts/playground.ts` and `scripts/playground/web/server.ts` to `playgroundDataset()` instead of `scenarioDataset()`
  - [x] 17.3 Unit tests in `scripts/playground/__tests__/preset.test.ts`: preset is a strict superset of the base matrix, has more departments/modules than the base, added data is internally consistent (resolves to an allow), and the original blueprint scenarios still resolve correctly
  - _Requirements: 1.1, 1.2 (more scenario shapes available out of the box)_
