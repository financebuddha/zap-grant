import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { createPgAdapter, createPgAdminRepository } from '@/adapters/backends/pg.js';
import { freshTestPool, testSchemaMapping } from '../helpers/test-db.js';
import { runAdminRepositoryContractTests } from './admin-repository.contract.js';

let pool: pg.Pool;

runAdminRepositoryContractTests(
  'createPgAdminRepository',
  async () => {
    pool = await freshTestPool();
    return {
      repository: createPgAdapter(pool, testSchemaMapping()),
      admin: createPgAdminRepository(pool, testSchemaMapping()),
      userId: randomUUID(),
      orgId: randomUUID(),
    };
  },
  async () => {
    await pool.end();
  }
);
