# RBAC Blueprint

Oct 29, 2026 · @Aniket Teltumbade

## 1. Principles

This is a small library that answers one question for any backend app: may this user do this action on this module, in this org, and for which departments?

- **Plain code and plain SQL.** No metaprogramming, decorators or generated code; a check is one function call and one query you can paste into psql
- **One binding table.** `assignments` ties user, role, org and department together, so access is never spread across several tables
- **Common modules.** A module is not tied to a department; the user's role and department decide what they can do on it
- **Token carries only `user_id`.** The org comes from the request, and the database decides everything else
- **Default deny.** No matching row means no access
- **Reusable.** Apps own their module names and actions; the library only needs the seven tables and a database connection
- **The check stays out of the resolvers.** One framework-agnostic `enforce` function, driven by a plain access map, checks every endpoint; resolvers/handlers contain no access code
- **Row filtering is mandatory and explicit.** Each protected table declares how it is scoped, and queries go through functions that require the scope, so a query cannot be written without it

## 2. Data model

Seven tables: five hold plain facts, and two do the work. `assignments` says who holds which role, in which org and department. `grants` says what a role may do on a module, per department.

&#91;embedded content: database schema · 7 tables\]

```sql
CREATE TABLE orgs        (id uuid PRIMARY KEY, name text NOT NULL);
CREATE TABLE departments (id uuid PRIMARY KEY, name text NOT NULL UNIQUE);
CREATE TABLE modules     (id uuid PRIMARY KEY, key  text NOT NULL UNIQUE);

CREATE TABLE roles (
  id       uuid PRIMARY KEY,
  name     text NOT NULL UNIQUE,
  is_admin boolean NOT NULL DEFAULT false
);

CREATE TABLE grants (
  role_id       uuid NOT NULL REFERENCES roles (id),
  department_id uuid NOT NULL REFERENCES departments (id),
  module_id     uuid NOT NULL REFERENCES modules (id),
  actions       text[] NOT NULL,
  PRIMARY KEY (role_id, department_id, module_id)
);

CREATE TABLE assignments (
  user_id       uuid NOT NULL REFERENCES users (id),
  role_id       uuid NOT NULL REFERENCES roles (id),
  org_id        uuid NOT NULL REFERENCES orgs (id),
  department_id uuid REFERENCES departments (id),
  UNIQUE NULLS NOT DISTINCT (user_id, role_id, org_id, department_id)
);
```

**Design rules**

- `assignments` is the only place user, role, org and department meet; a user can have many rows, in any number of orgs
- Roles and departments are shared by every org; only an assignment ties them to an org
- Because `grants` is keyed by role and department, the same role can mean different things in different departments
- Modules are common and carry no department
- A null department on an assignment means the whole org, and it counts only for roles with `is_admin`
- `actions` holds plain action names such as read, create, update and delete, or an app's own
- The unique key starts with `user_id`, so it also serves lookups by user

## 3. How a check works

A check is one query over the user's assignments in the requested org; it either returns a scope or denies. The token supplies only `user_id`, and the org comes from the request.

&#91;embedded content: access check flow · 4 steps, 1 decision\]

The whole check is this query, which can be pasted into psql with real values to see why a request passed or failed:

```sql
SELECT a.department_id, r.is_admin
FROM assignments a
JOIN roles r       ON r.id = a.role_id
JOIN modules m     ON m.key = $module
LEFT JOIN grants g ON g.role_id = a.role_id
                  AND g.department_id = a.department_id
                  AND g.module_id = m.id
WHERE a.user_id = $user
  AND a.org_id  = $org
  AND ((r.is_admin AND a.department_id IS NULL) OR $action = ANY (g.actions));
```

**Reading the result**

- No rows: deny. This also covers a user with no assignment in that org and a module that is not registered
- Any row with a null department: the scope is the whole org
- Otherwise the scope is the list of departments from the returned rows
- Several rows are a union, so a user with two matching roles gets both sets of access
- Another org's assignments never match, because the query filters on `org_id` first

## 4. Library layout

Published as `zap-grant`, a standalone npm package (not a monorepo package) with every
SQL string confined to the Postgres adapter so the rules can be read in one place. Core
logic talks to an `AccessRepository`/`AdminRepository` interface, not SQL directly — a
backend adapter implements that interface; `pg` is currently the only shipped one.

```
zap-grant/                               (the library)
  migrations/0000_init.sql
  src/
    index.ts                             public exports only
    engine/
      types.ts                           Scope, TableScopeDeclaration, action names
      repository.ts                      the AccessRepository interface
      admin-repository.ts                the AdminRepository interface
      check.ts
      explain.ts
      scope.ts                           scopeWhere
      schema-mapping.ts                  table/column name overrides for pre-existing schemas
    admin/
      admin.ts                           assignRole, revokeRole, copyAssignments, setGrants, syncUsers
      types.ts
    enforce/
      enforce.ts                         the framework-agnostic check-every-endpoint function
      types.ts
    adapters/backends/
      pg.ts                              createPgAdapter — implements AccessRepository over `pg`
      pg-admin.ts                        createPgAdminRepository — implements AdminRepository over `pg`
      pg-schema.ts                       dev-time-only Drizzle schema, generates migrations/*.sql
    shared/
      errors.ts                          createXError(...) factories + isXError(...) guards
      types.ts
    testing/
      index.ts                           assertAllEndpointsMapped, assertAllTablesScoped
  test/

<consuming app>/
  access-map.ts
  scoped-tables.ts
  *.repo.ts
```

| File | What it does |
| --- | --- |
| `migrations/0000_init.sql` | Creates the core tables (`orgs`, `departments`, `modules`, `roles`, `grants`, `assignments`, `users`) |
| `src/index.ts` | Public exports only |
| `src/engine/repository.ts` | `AccessRepository` — the interface `check`/`explain`/the admin functions talk to, not SQL directly |
| `src/engine/admin-repository.ts` | `AdminRepository` — list/create/upsert access to the reference data (roles, departments, modules, users, orgs) `AccessRepository` doesn't own |
| `src/engine/check.ts` | Runs the access query (via the repository) and returns a `Scope`, or a deny |
| `src/engine/explain.ts` | Same inputs as `check`, but reports which rule failed: no assignment in the org, no grant for the role and department, or action not granted |
| `src/engine/scope.ts` | `scopeWhere`: builds the row filter from a table's declaration and the user's scope |
| `src/engine/schema-mapping.ts` | Lets an app point the adapter at pre-existing table/column names instead of renaming anything |
| `src/enforce/enforce.ts` | Framework-agnostic: reads the access map, runs `check` for an endpoint key, throws `ForbiddenError` on a deny, returns the `Scope` on allow |
| `src/admin/admin.ts` | Plain functions to assign, revoke and copy assignments, set a role's grants, and sync users from an external identity provider |
| `src/adapters/backends/pg.ts` / `pg-admin.ts` | The only files that import `pg`; the SQL for the access check and the admin CRUD, nowhere else |
| `test/` | One test per scenario in section 6, a shared `AccessRepository`/`AdminRepository` contract suite, plus the two schema-wide tests below |
| `access-map.ts` (app) | Maps each endpoint key to a module and an action; a field not listed is denied |
| `scoped-tables.ts` (app) | Declares how each protected table is scoped |
| `*.repo.ts` (app) | The only place SQL touches protected tables; every function takes a scope |

The two schema-wide tests: every endpoint is either in the access map or in an explicit public list, and every protected table has an entry in `scoped-tables.ts`.

The library does not open its own database connection. The app passes in its pool, so there is no global state and tests can use a throwaway database.

## 5. Using it in an app

An app does four things: build the request context, map its endpoints to modules once, declare how its tables are scoped, and query through repository functions. The resolvers themselves contain no access code.

**1. Context, once per request.** The token supplies `user_id` only. The org comes from a request header such as `x-org-id`; naming an org the user does not belong to gets a deny, not access.

**2. Map each endpoint to a module and an action, once.**

```ts
// access-map.ts: the one place that says what guards what
export const accessMap = {
  Query:    { marketingReports: ['marketing_report', 'read'] },
  Mutation: { updateCampaign:   ['digital_marketing', 'update'] },
};
export const publicFields = ['Query.health'];

// server setup, once — enforce is plain and framework-agnostic; call it from
// any transport's "before the handler runs" hook
const enforceAccess = enforce(accessMap, publicFields, repository);
const scope = await enforceAccess('Query.marketingReports', { userId, orgId });
```

For each endpoint key, `enforce` looks up its module and action, runs the check for the user and org, and throws `ForbiddenError` on a deny before the handler runs. On an allow it returns the `Scope`, shaped as `{ orgId, wholeOrg, departmentIds }`. An endpoint that is in neither the map nor the public list is denied.

**3. Register modules.** Each module is one row in `modules` with a stable key such as `marketing_report`. Admin roles get new modules automatically; other roles get access only when a grant row is added.

**4. Declare scoped tables and query through repositories.** Each protected table says which columns scope it, and the only code that touches the table takes the scope as an argument.

```ts
// scoped-tables.ts
export const scoped = {
  marketing_reports: { org: 'org_id', department: 'department_id' },
  org_settings:      { org: 'org_id' },        // no department column
  country_codes:     {},                       // shared reference data, no filter
  announcements:     { org: 'org_id', department: 'department_id',
                       nullDepartmentIsShared: true },
};

// marketing-reports.repo.ts
export function listMarketingReports(db: Db, scope: Scope) {
  const w = scopeWhere(scope, scoped.marketing_reports, 'r', 1);
  return db.query(`SELECT * FROM marketing_reports r WHERE ${w.sql}`, w.params);
}

// resolver
marketingReports: (_, __, ctx) => listMarketingReports(ctx.db, ctx.scope),
```

`scopeWhere` builds the condition from the declaration, so a table can use any column names or lack a column. The column names are constants in code, never request input. Declaring a table as `{}` is a deliberate choice that it needs no row filter.

| Situation | Behaviour |
| --- | --- |
| Table has org and department columns | Row visible when the org matches and the department is in the user's scope |
| Table has `org_id` only | Filtered by org; every user with access to the module sees all of that org's rows |
| Table has neither (reference data) | No row filter; the module check is the only gate |
| Row has a null department | Hidden from department-level users and visible to org-wide scope; a table can opt in to "null means shared" with `nullDepartmentIsShared` |
| Row has a null org | Matches nobody, so it is treated as a data bug |
| User has no assignment in the org | Denied before any query runs |
| Org-wide admin assignment | `wholeOrg` is true, so the department condition always passes |

**What an app must provide**

- `org_id` and, where it applies, `department_id` columns on protected tables, plus an entry for each in `scoped-tables.ts`
- An entry in `access-map.ts` for every root field
- Repository functions for every query on a protected table, each taking a scope
- Nothing else: resolvers contain no access code

## 6. Scenario matrix

Every row below becomes one automated test. Grants assumed: `head` and `trainee` have grants on `digital_marketing` for the marketing department (head: read, create, update, delete; trainee: read only); `member` has none for it.

| # | Scenario | Assignments (role, org, department) | Request | Result |
| --- | --- | --- | --- | --- |
| 1 | Head in own org | A: head, Apple, marketing | Read `digital_marketing` in Apple | Allowed, scope marketing |
| 2 | Same role, other org | B: head, Banana, marketing | Update `digital_marketing` in Banana | Allowed |
| 3 | Head asks for another org | A: head, Apple, marketing | Read `digital_marketing` in Banana | Denied, no assignment in Banana |
| 4 | Other department | AA: member, Apple, tech | Read `digital_marketing` in Apple | Denied, no grant for member in tech |
| 5 | Trainee, view only | AAA: trainee, Apple, marketing | Read, then update | Read allowed, update denied |
| 6 | Org admin | X: admin, Apple, no department | Any module in Apple, then in Banana | Allowed with whole-org scope, then denied |
| 7 | Multiple roles in multiple orgs | A: head, Apple, marketing; trainee, Banana, marketing | Update in Apple, update in Banana, read in Banana | Allowed, denied, allowed |
| 8 | Admin role on one department only | Y: admin, Apple, marketing | Update a module with no grant for that department | Denied, admin applies only org-wide |
| 9 | No assignments | Z: none | Any request | Denied |
| 10 | Unknown module | A: head, Apple, marketing | Read a module that is not registered | Denied |

**Row filtering cases**

| # | Table declaration | User | Rows returned |
| --- | --- | --- | --- |
| 11 | `marketing_reports` (org and department) | Trainee, Apple, marketing | Apple marketing rows only |
| 12 | `marketing_reports` | Org admin, Apple | All Apple rows, none from Banana |
| 13 | `org_settings` (org only) | Any user with access, Apple | All Apple rows |
| 14 | `country_codes` (no filter) | Any user with access to the module | All rows |
| 15 | `announcements` (null department is shared) | Trainee, Apple, marketing | Apple marketing rows and Apple rows with no department |
| 16 | `marketing_reports`, row with a null department | Trainee, Apple, marketing, then org admin | Hidden from the trainee, visible to the admin |
| 17 | Any | User with no assignment in the org | Denied, and no query runs |

## 7. Parked decisions

These are deliberately left out of the first version. None is needed by the scenarios in section 6.

| Item | What it would add | Needed when |
| --- | --- | --- |
| Per-org custom roles | An `org_id` on `grants`, so an org can change what its roles do | An org must differ from the others |
| Global super user | A flag on `users`, since assignments always name an org | Someone needs every org |
| Disabled users | An `is_active` flag on `users`, checked in the access query | A token can outlive an account |
| Access expiry | An end date on `assignments` | Temporary access is required |
| Action-name checks | A list of valid actions, so a typo in a grant is rejected | Grants are edited by hand |
| Role inheritance | A parent on `roles` | Senior roles must reuse junior grants |

Org-wide roles that are not admins, such as a read-only auditor across all departments, are parked too: they would need a nullable department on `grants`.

Postgres row-level security is also parked. It could later enforce the same row rules inside the database, but it filters implicitly, which is harder to debug, so version one uses explicit scoped queries.

**Open question:** which protected tables exist today, and which of them have `org_id` and `department_id` columns? Each needs an entry in `scoped-tables.ts`.
