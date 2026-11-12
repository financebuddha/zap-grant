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
import { boolean, check, pgTable, primaryKey, text, unique, uuid } from 'drizzle-orm/pg-core';

// Deliberately no `users` table here: the app owns that table, and Drizzle
// has no way to reference a table without also generating its CREATE TABLE.
// `assignments.user_id` is declared as a plain uuid column below, and its
// `REFERENCES users (id)` foreign key is appended by hand to the generated
// migration (see the comment at the bottom of migrations/0000_init.sql) —
// the one piece of DDL this schema file can't express on its own.

export const orgs = pgTable('orgs', {
  id: uuid('id').primaryKey(),
  name: text('name').notNull(),
});

export const departments = pgTable('departments', {
  id: uuid('id').primaryKey(),
  name: text('name').notNull().unique(),
});

export const modules = pgTable('modules', {
  id: uuid('id').primaryKey(),
  key: text('key').notNull().unique(),
});

export const roles = pgTable('roles', {
  id: uuid('id').primaryKey(),
  name: text('name').notNull().unique(),
  isAdmin: boolean('is_admin').notNull().default(false),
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
  },
  (table) => [primaryKey({ columns: [table.roleId, table.departmentId, table.moduleId] })]
);

export const roleParents = pgTable(
  'zg_role_parents',
  {
    childRoleId: uuid('child_role_id')
      .notNull()
      .references(() => roles.id),
    parentRoleId: uuid('parent_role_id')
      .notNull()
      .references(() => roles.id),
  },
  (table) => [
    primaryKey({ columns: [table.childRoleId, table.parentRoleId] }),
    check('zg_role_parents_no_self_reference', sql`${table.childRoleId} <> ${table.parentRoleId}`),
  ]
);

export const moduleFieldCatalog = pgTable(
  'zg_module_field_catalog',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    moduleKey: text('module_key')
      .notNull()
      .references(() => modules.key),
    fieldKey: text('field_key').notNull(),
    tableName: text('table_name').notNull(),
    columnName: text('column_name').notNull(),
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
  },
  (table) => [unique().on(table.userId, table.roleId, table.orgId, table.departmentId).nullsNotDistinct()]
);
