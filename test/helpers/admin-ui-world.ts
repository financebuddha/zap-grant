import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { createPgAdapter, createPgAdminRepository } from '@/adapters/backends/pg.js';
import type { AdminRepository } from '@/engine/admin-repository.js';
import type { AccessRepository } from '@/engine/repository.js';
import type { PartialSchemaMapping } from '@/engine/schema-mapping.js';
import { freshTestPool } from './test-db.js';

/**
 * Real-Postgres fixture for the admin-ui-gaps suites: a fresh migrated
 * database plus an adapter pair built with the given mapping, and small
 * helpers that create reference rows through the public admin surface.
 */
export async function createWorld(mapping?: PartialSchemaMapping) {
  const pool: pg.Pool = await freshTestPool();
  const repository: AccessRepository = createPgAdapter(pool, mapping);
  const admin: AdminRepository = createPgAdminRepository(pool, mapping);

  let counter = 0;
  const next = (prefix: string) => `${prefix}-${String((counter += 1))}`;

  return {
    pool,
    repository,
    admin,
    close: () => pool.end(),
    async org(name = next('org')) {
      return (await admin.upsertOrg(randomUUID(), name)).id;
    },
    async dept(name = next('dept')) {
      return (await admin.createDepartment(name)).id;
    },
    async mod(key = next('mod')) {
      const row = await admin.createModule(key);
      return { id: row.id, key: row.key };
    },
    async role(name = next('role'), isAdmin = false) {
      return (await admin.createRole(name, isAdmin)).id;
    },
    async user(email = `${next('user')}@example.test`) {
      return (await admin.upsertUser(randomUUID(), email, null)).id;
    },
  };
}

export type World = Awaited<ReturnType<typeof createWorld>>;
