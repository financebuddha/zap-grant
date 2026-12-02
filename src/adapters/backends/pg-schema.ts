/**
 * Dev-time-only schema-as-code for the Postgres adapter, mirroring
 * docs/RBAC Blueprint.md section 2 exactly. This file is NOT part of the
 * published package and is NOT imported by any runtime code — core logic
 * (`engine/queries.ts`, `admin/queries.ts`) stays hand-written raw SQL, per
 * the blueprint's "plain SQL you can paste into psql" principle.
 *
 * Its only job is to drive `drizzle-kit generate` (see drizzle.config.ts),
 * which diffs this schema against `migrations/` and writes a new migration
 * file when they diverge. The generated SQL is the artifact consumers apply
 * — nothing here runs at request time, and `drizzle-orm` is a devDependency
 * only, never a peer/runtime dependency of the library.
 *
 * Each adapter owns its own schema/migration story this way: a future Mongo
 * adapter would define its schema with Typegoose/Mongoose and manage its own
 * migrations, entirely independent of this file.
 */
import { sql } from 'drizzle-orm';
import { boolean, check, pgTable, primaryKey, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';

/**
 * Created/updated metadata (`specs/audit-metadata/`), spread onto every
 * table below. `createdAt`/`updatedAt` are populated entirely by column
 * defaults; `createdBy`/`updatedBy` default to the `zg_current_caller_id()`
 * function (hand-appended to the generated migration, since drizzle-kit
 * can't generate function/trigger DDL) and are kept immutable
 * (`createdAt`/`createdBy`) or re-stamped (`updatedAt`/`updatedBy`) by the
 * shared `zg_audit_columns` trigger, also hand-appended.
 */
const auditColumns = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  createdBy: uuid('created_by').default(sql`public.zg_current_caller_id()`),
  updatedBy: uuid('updated_by').default(sql`public.zg_current_caller_id()`),
};

// Deliberately no `users` table here: the app owns that table, and Drizzle
// has no way to reference a table without also generating its CREATE TABLE.
// `assignments.user_id` is declared as a plain uuid column below, and its
// `REFERENCES users (id)` foreign key is appended by hand to the generated
// migration (see the comment at the bottom of migrations/0000_init.sql) —
// the one piece of DDL this schema file can't express on its own.

export const orgs = pgTable('orgs', {
  id: uuid('id').primaryKey(),
  name: text('name').notNull(),
  ...auditColumns,
});

export const departments = pgTable('departments', {
  id: uuid('id').primaryKey(),
  name: text('name').notNull().unique(),
  ...auditColumns,
});

export const modules = pgTable('modules', {
  id: uuid('id').primaryKey(),
  key: text('key').notNull().unique(),
  ...auditColumns,
});

export const roles = pgTable('roles', {
  id: uuid('id').primaryKey(),
  name: text('name').notNull().unique(),
  isAdmin: boolean('is_admin').notNull().default(false),
  ...auditColumns,
});

export const grants = pgTable(
  'grants',
  {
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id),
    departmentId: uuid('department_id')
      .notNull()
      .references(() => departments.id),
    moduleId: uuid('module_id')
      .notNull()
      .references(() => modules.id),
    actions: text('actions').array().notNull(),
    // Admin-UI gaps (specs/admin-ui-gaps): optional columns, read only when
    // the matching `schemaMapping` field is set. `org_id` is nullable (null =
    // applies in every org), so the old three-column primary key becomes a
    // unique constraint over four columns with NULLS NOT DISTINCT.
    active: boolean('active').notNull().default(true),
    orgId: uuid('org_id').references(() => orgs.id),
    ...auditColumns,
  },
  (table) => [unique().on(table.roleId, table.departmentId, table.moduleId, table.orgId).nullsNotDistinct()]
);

export const roleParents = pgTable(
  'role_parents',
  {
    childRoleId: uuid('child_role_id')
      .notNull()
      .references(() => roles.id),
    parentRoleId: uuid('parent_role_id')
      .notNull()
      .references(() => roles.id),
    ...auditColumns,
  },
  (table) => [
    primaryKey({ columns: [table.childRoleId, table.parentRoleId] }),
    check('role_parents_no_self_reference', sql`${table.childRoleId} <> ${table.parentRoleId}`),
  ]
);

export const moduleFieldCatalog = pgTable(
  'module_field_catalog',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    moduleKey: text('module_key')
      .notNull()
      .references(() => modules.key),
    fieldKey: text('field_key').notNull(),
    tableName: text('table_name').notNull(),
    columnName: text('column_name').notNull(),
    ...auditColumns,
  },
  (table) => [unique().on(table.moduleKey, table.fieldKey)]
);

export const assignments = pgTable(
  'assignments',
  {
    userId: uuid('user_id').notNull(), // FK to the app-owned users(id) added by hand — see note above
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id),
    orgId: uuid('org_id')
      .notNull()
      .references(() => orgs.id),
    departmentId: uuid('department_id').references(() => departments.id),
    active: boolean('active').notNull().default(true),
    ...auditColumns,
  },
  (table) => [unique().on(table.userId, table.roleId, table.orgId, table.departmentId).nullsNotDistinct()]
);
