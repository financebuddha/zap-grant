# Consumer note: applying the admin-UI gaps to your own tables

Documentation only. Nothing here changes shield-api or any other consumer.

`migrations/0003_admin_ui_gaps.sql` targets the library's own tables (uuid ids,
`public` schema). A consumer that owns its tables, for example one with TEXT ids
and `ON DELETE CASCADE` foreign keys, applies the equivalent change itself, the
same way it applied earlier migrations, and then points `schemaMapping` at the
new columns.

The table, column and constraint names below are **illustrative**. Substitute
your own, and look up the real primary-key name first (the statement is in step 1).

## Do only what you need

Each new column is independent and opt-in. Add a column only if you will map it:

| You want | Add | Map |
|---|---|---|
| Deactivate assignments (`setAssignmentActive`, `setUserAssignmentsActive`) | `assignments.active` | `assignments.active` |
| Deactivate grants (`setGrantActive`) | `grants.active` | `grants.active` |
| Org-scoped grants (`orgId` on `setGrants`, `removeGrant`, `setGrantActive`) | `grants.org_id` + the constraint change | `grants.orgId` |
| `removeGrant`, `updateRole`, `updateDepartment`, `extraColumns` on lists | nothing | nothing |

## Example: TEXT ids, cascade deletes

```sql
-- Active flags. NOT NULL DEFAULT true: every existing row stays active.
ALTER TABLE assignments ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true;
ALTER TABLE grants      ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true;

-- Org-scoped grants. The type must match your orgs id column (text here).
-- ON DELETE CASCADE mirrors how your other foreign keys behave; use NO ACTION if you prefer.
ALTER TABLE grants ADD COLUMN IF NOT EXISTS org_id text
  REFERENCES orgs (id) ON DELETE CASCADE;
```

**1. Replace the `grants` primary key.** A primary key cannot contain a nullable
column, and a null `org_id` means "applies in every org", so the primary key
becomes a unique constraint over four columns. `NULLS NOT DISTINCT` (Postgres 15+)
makes two org-less rows for the same pair collide, as the old primary key did.

```sql
-- Find the primary key's real name first:
--   SELECT conname FROM pg_constraint WHERE conrelid = 'grants'::regclass AND contype = 'p';
ALTER TABLE grants DROP CONSTRAINT grants_pkey;  -- use the name you found

ALTER TABLE grants
  ADD CONSTRAINT grants_role_dept_module_org_unique
  UNIQUE NULLS NOT DISTINCT (role_id, department_id, module_id, org_id);
```

Skip step 1 if you are not adding `org_id`: without it the original primary key
is still correct. If you do add `org_id`, do not skip it: with the old three-column
key an org-specific grant would collide with the org-less one.

Anything else that referenced the old primary key (a foreign key into `grants`, an
`ON CONFLICT` in your own code on those three columns) needs updating too. The
library's own `setGrants` handles both shapes (see below).

**2. Map the new columns.**

```ts
import { createPgAdapter, createPgAdminRepository } from 'zap-grant/adapters/backends/pg';

// Your existing mapping, plus the columns you added:
const schemaMapping = {
  // ...your table and column overrides...
  assignments: { /* ... */ active: 'active' },
  grants: { /* ... */ active: 'active', orgId: 'org_id' },
};

const repository = createPgAdapter(pool, schemaMapping);
const admin = createPgAdminRepository(pool, schemaMapping);
```

If your columns carry the default names and your tables are otherwise the library's,
`ADMIN_UI_SCHEMA_MAPPING` is the shortcut (`{ ...ADMIN_UI_SCHEMA_MAPPING, ...overrides }`
if you also override tables).

**3. Row and column policies.** If you generate the row-level or column-level policy
SQL, derive its `core` mapping from the same `schemaMapping` so inactive assignments
are ignored there too, then re-apply the generated SQL (it is `CREATE OR REPLACE`):

```ts
import { toRowPolicyCoreMapping, resolveSchemaMapping } from 'zap-grant';

const core = toRowPolicyCoreMapping(resolveSchemaMapping(schemaMapping));
const { sql } = generateRowPolicyBaseSql({ core });
```

## What changes at runtime

- **Existing rows** are active and org-less, so every `check` and `explain` result is
  unchanged until you deactivate something or write an org-specific grant.
- **`setGrants`** uses `ON CONFLICT (role, department, module, org)` when `grants.orgId`
  is mapped (this needs the four-column unique constraint from step 1). When it is
  not mapped it uses an update-then-insert statement that needs no particular
  constraint, so it works both before and after step 1.
- **Do not mix adapters.** Once a database holds org-specific grants, use the mapped
  adapter everywhere. An unmapped adapter cannot see `org_id`, so its `setGrants` and
  `removeGrant` would touch every row for the (role, department, module) triple.
- **Rollback** of the data model is the reverse: drop the unique constraint, delete
  org-specific rows, re-add the primary key, drop the columns. Do this only with
  the mapping removed first.
