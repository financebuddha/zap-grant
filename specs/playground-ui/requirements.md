# Requirements: Interactive Playground

## Introduction

`scripts/playground.ts` today starts a raw Node REPL with library functions bound in scope.
That works for someone who already knows the API, but it doesn't let a developer who is
evaluating this library quickly answer "does access control behave the way my org's rules
require?" without reading source and typing expressions by hand.

This feature turns the playground into something closer to Storybook: a menu-driven way to
pick a user, org, module and action, see the decision and *why* it was reached, and — for
developers authoring their own scenarios — edit the fixture data and see results update.

Consumers: engineers evaluating or onboarding onto this library, internal developers
validating a role/grant design before wiring it into a real schema. This is dev tooling —
it is not published in `exports` and ships no runtime dependency change to consumers.

Delivered in two phases:
- **Phase 1 — CLI playground.** Replace the raw REPL with a menu-driven terminal flow.
- **Phase 2 — Web playground.** A local browser UI with the same capability, laid out so
  phase 1's scenario/result model is reused, not rebuilt.

## Requirements

### Requirement 1: Guided scenario selection (Phase 1)

**User story:** As a developer new to the library, I want to pick a user, org, module and
action from a list instead of writing fixture IDs by hand, so that I can explore scenarios
without reading the fixture source first.

**Acceptance criteria**
1. WHEN the CLI playground starts THEN it SHALL list the seeded users with their role, org
   and department (e.g. "USER_A — head, Apple, marketing") sourced from `scenarioDataset()`.
2. WHEN a user is selected THEN the playground SHALL prompt for org, module and action,
   restricting choices to values that exist in the seeded dataset.
3. WHEN all four inputs are chosen THEN the playground SHALL run `check` and `explain`
   against the `FakeAdapter` and SHALL display: the boolean decision, the matching
   department(s)/admin flag that produced it, and a one-line plain-language reason (e.g.
   "denied — role 'member' has no grant for this module in this department").
4. WHEN a user has zero qualifying assignments for the chosen org THEN the playground SHALL
   state that plainly (not an empty table) with the reason "no assignment in this org".

### Requirement 2: Scope query inspection (Phase 1)

**User story:** As a developer, I want to see the SQL `WHERE` fragment `scopeWhere` would
generate for a scenario, so that I can verify row-level scoping matches my schema's column
names.

**Acceptance criteria**
1. WHEN a scenario is selected THEN the playground SHALL offer to show the `scopeWhere`
   output for that user/org, using the same seeded department assignments.
2. WHEN the mapping differs from the default (`org_id`/`department_id`) THEN the developer
   SHALL be able to supply custom column names and see the fragment regenerate.

### Requirement 3: Custom scenario authoring (Phase 1)

**User story:** As a developer validating my own org's rules, I want to add a role,
assignment or grant that mirrors my real setup, so that I can check it against this
library's semantics before wiring up a real schema.

**Acceptance criteria**
1. WHEN the developer chooses "add assignment" (or role, or grant) THEN the playground
   SHALL prompt for the required fields and SHALL add it to the in-memory `FakeDataset` for
   the rest of the session.
2. WHEN a custom scenario is run THEN the playground SHALL evaluate it through the same
   `check`/`explain` path as seeded scenarios — no special-cased logic.
3. IF the developer supplies an unknown module or a malformed field THEN the playground
   SHALL report the problem by name and SHALL NOT crash the process.
4. WHEN the session ends THEN custom scenarios added during it SHALL NOT persist (no file
   writes) unless the developer explicitly exports them (out of scope for phase 1 — see
   below).

### Requirement 4: Web playground parity (Phase 2)

**User story:** As a developer, I want a browser-based playground with controls (dropdowns,
a form for custom scenarios) similar to Storybook's controls panel, so that I can explore
and share results visually without a terminal.

**Acceptance criteria**
1. WHEN the web playground is started (`npm run playground:web` or similar) THEN it SHALL
   launch a local-only dev server (no external network listener by default) and open a page
   with the same four selectors as requirement 1.
2. WHEN a selection changes THEN the result panel (decision, reason, matching rows) SHALL
   update without a full page reload.
3. WHEN the developer adds a custom role/assignment/grant via the form THEN the result SHALL
   be computed the same way as requirement 3, reusing the phase 1 scenario/result logic
   (not a reimplementation).
4. WHEN the web server starts THEN it SHALL print the local URL and SHALL NOT require a
   build step beyond what `npm run playground:web` itself performs.

## Out of scope

- Persisting custom scenarios to disk or exporting them as new fixture files.
- Deploying or hosting the web playground anywhere other than localhost.
- Authentication, multi-user sessions, or sharing a playground session between machines.
- Editing seeded scenario-matrix fixtures in place (custom data is additive, in-memory only).
- Visual regression / snapshot testing of the web UI (it's an exploration tool, not a tested
  library surface).
