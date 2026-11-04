# Reusable Library: Instructions for Claude

Oct 29, 2026 · @Aniket Teltumbade

## Purpose

These are standing instructions for building or changing any reusable library: code other people install and import, not a service we run. Every change follows the spec-driven workflow below, and each stage needs the user's approval before the next one starts.

## Workflow

1. **Requirements.** Write user stories with testable acceptance criteria. Stop and ask for review.
2. **Design.** Describe the architecture, public API, data and error model, and test strategy. Stop and ask for review.
3. **Tasks.** Break the design into small, ordered, checkable tasks, each linked to the requirements it satisfies. Stop and ask for review.
4. **Implement.** Do one task at a time, tick it off, and run the checks before moving on.

Specs live in the repo, one folder per feature: `specs/<feature>/requirements.md`, `design.md` and `tasks.md`. If the user changes direction mid-way, update the earlier document first, then continue.

## 1. Requirements

`requirements.md` states what the library must do and for whom, before any design. Keep it short and testable.

**Structure**

- **Introduction:** one paragraph on the problem and who the consumers are.
- **Requirements:** numbered. Each has a user story ("As a consumer, I want X so that Y") and acceptance criteria.
- **Out of scope:** what this feature will not do.

**Acceptance criteria use EARS phrasing**

- `WHEN <event> THEN the library SHALL <behaviour>`
- `IF <condition> THEN the library SHALL <behaviour>`

Every criterion must be checkable by a test. Replace vague words like "fast" or "robust" with a number or an observable behaviour.

**Example**

```markdown
### Requirement 2: Explicit configuration

**User story:** As a consumer, I want to pass config as an object so that
the library behaves the same in every environment.

**Acceptance criteria**
1. WHEN the client is created with a missing required field THEN the library SHALL throw a ConfigError naming the field.
2. WHEN the client is created THEN the library SHALL NOT read process.env or load .env files.
```

## 2. Design

`design.md` explains how the requirements will be met. Every design decision should trace back to a requirement number.

| Section | What it covers |
| --- | --- |
| Overview | The approach in a few sentences, and the alternatives rejected |
| Public API | Exported functions, classes and types with signatures; what is internal |
| Architecture | Layers and data flow: pure core, adapters, injected dependencies |
| Configuration | The config object, its validation, defaults and which fields are secrets |
| Error model | Typed error classes, what each carries, which are retryable |
| Lifecycle | How clients are created, reused and closed; any timers or connections |
| Packaging | Entry points, module formats, peer vs runtime dependencies, supported Node versions |
| Testing | Unit, contract and integration tests, and what each one proves |
| Compatibility | What would count as a breaking change, and how it is signalled |

**Design rules that apply to every library**

- Functional core, imperative shell. Business logic is pure functions with no `this` and no I/O. Classes are only for live clients in adapters.
- Inject dependencies (clients, config, logger, clock). No module-level singletons or hidden global state.
- The library never reads `process.env`, loads `.env` files, calls `process.exit` or writes to `console`.
- Never silently fall back to `localhost` or a default account. Fail loudly and name the resolved target, with secrets masked.
- Do not leak third-party driver types through public signatures. Define our own interfaces so consumers can pass mocks or alternative implementations.
- Keep each module under about 300 lines; split when it grows.

## 3. Tasks

`tasks.md` is the implementation plan: a checklist of small steps, in dependency order, that a reviewer can tick off one at a time.

**Rules for writing tasks**

- Each task is a coding step that produces something testable. No tasks like "plan" or "think about".
- Each task names the files or modules it touches and ends with a reference like `_Requirements: 1.2, 3.1_`.
- Tests come with the code they cover, in the same task or the one right after.
- Order tasks so the build and tests pass after every one. No task leaves a red baseline.
- Group related tasks under a short heading; keep sub-tasks to one level.

**Example**

```markdown
- [ ] 1. Config module
  - [ ] 1.1 Define the Config type and validate() in src/core/config.ts
  - [ ] 1.2 Unit tests for missing, malformed and default values
  - _Requirements: 2.1, 2.2_
- [ ] 2. Typed errors
  - [ ] 2.1 Add LibraryError base class with a `cause` field
  - [ ] 2.2 Export it from src/index.ts and cover it in the contract test
  - _Requirements: 3.1_
```

**While implementing**

- Do one task at a time. Stop after each one unless the user asks you to continue.
- Mark the box `[x]` only after `npm run typecheck` and `npm test` pass.
- If a task turns out wrong, update `design.md` or `tasks.md` and say so, rather than quietly working around it.

## Library standards and definition of done

A task is done only when every applicable line below holds.

| Area | Standard |
| --- | --- |
| Public API | Only what the entry point (`src/index.ts` and documented `exports` subpaths) exports is public. Export types alongside functions. Every export has TSDoc with params, return, thrown errors and a short `@example`. |
| Versioning | Follow semver. A change to an export's name, signature, option default, thrown error type or event shape is an API change. Breaking changes need a major bump and a `CHANGELOG.md` entry. Mark deprecations with `@deprecated` and the replacement before removing anything. |
| Errors | Typed error classes exported from the public API, with the original error as `cause`. Never swallow underlying errors; keep their code and message, and the failing input (such as the full SQL) where relevant. |
| Logging | No `console.*`. Accept an injected logger interface, default to a no-op, and never log secrets. |
| Dependencies | Minimal runtime dependencies. Heavy or optional drivers are `peerDependencies`. |
| Packaging | ESM and CJS builds with type declarations. `exports`, `types`, `files` and `engines` set correctly. Tests, fixtures and specs are not published. |
| Tests | Every pure function has unit tests in `__tests__/` mirroring its path. A contract test imports from the built entry point so an accidental export removal fails. |
| Checks | `npm run typecheck` and `npm test` pass. After touching packaging, `npm pack --dry-run` shows the expected file list. |
| Docs | `README.md` has install, a runnable quickstart and a config reference. `CHANGELOG.md` is updated in the same change as any user-visible behaviour. |

Track phase status in `docs/PROGRESS.md` and update it at the end of every phase.
