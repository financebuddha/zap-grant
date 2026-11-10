import { randomUUID } from 'node:crypto';
import { createConfigError } from '@/shared/errors.js';
import { quoteIdent } from '@/engine/schema-mapping.js';
import type { PgQueryable } from '@/adapters/backends/pg.js';
import type {
  CreateRowPolicyInput,
  ListRowPoliciesFilter,
  RowPolicy,
  RowPolicyRepository,
  RowPolicyStoreOptions,
  UpdateRowPolicyInput,
} from '@/engine/row-policies/policy-types.js';
import {
  assertPolicyIdentifier,
  assertUuidLike,
  validateAndNormalizeConstraints,
} from '@/engine/row-policies/validation.js';

const IDENTIFIER_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

function assertStoreIdentifier(value: string, label: string): string {
  if (!IDENTIFIER_PATTERN.test(value)) throw createConfigError(label);
  return value;
}

function resolveStore(opts: RowPolicyStoreOptions = {}) {
  const schema = assertStoreIdentifier(opts.schema ?? 'public', 'rowPolicy.store.schema');
  const policyTable = assertStoreIdentifier(
    opts.policyTable ?? 'zg_row_policies',
    'rowPolicy.store.policyTable'
  );
  return { schema, policyTable };
}

interface RowPolicyRow {
  id: string;
  table_name: string;
  role_id: string;
  org_id: string | null;
  department_id: string | null;
  constraints: unknown;
}

function toPolicy(row: RowPolicyRow): RowPolicy {
  return {
    id: row.id,
    tableName: row.table_name,
    roleId: row.role_id,
    orgId: row.org_id,
    departmentId: row.department_id,
    constraints: (row.constraints ?? {}) as RowPolicy['constraints'],
  };
}

/**
 * Postgres-backed row policy repository (data-only CRUD, no DDL).
 */
export function createPgRowPolicyRepository(
  db: PgQueryable,
  opts: RowPolicyStoreOptions = {}
): RowPolicyRepository {
  if (typeof (db as unknown as { query?: unknown }).query !== 'function') {
    throw createConfigError('rowPolicy.db');
  }
  const { schema, policyTable } = resolveStore(opts);
  const q = quoteIdent;
  const table = `${q(schema)}.${q(policyTable)}`;

  return {
    async createPolicy(input: CreateRowPolicyInput): Promise<RowPolicy> {
      const tableName = assertPolicyIdentifier(input.tableName, 'rowPolicy.tableName');
      const roleId = assertUuidLike(input.roleId, 'rowPolicy.roleId');
      const orgId = input.orgId ?? null;
      const departmentId = input.departmentId ?? null;
      const constraints = validateAndNormalizeConstraints(input.constraints);
      const id = randomUUID();
      const { rows } = await db.query<RowPolicyRow>(
        `INSERT INTO ${table} (id, table_name, role_id, org_id, department_id, constraints)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb)
         RETURNING id, table_name, role_id, org_id, department_id, constraints`,
        [id, tableName, roleId, orgId, departmentId, JSON.stringify(constraints)]
      );
      const row = rows[0];
      if (!row) throw createConfigError('rowPolicy.create returned no row');
      return toPolicy(row);
    },

    async updatePolicy(input: UpdateRowPolicyInput): Promise<RowPolicy | null> {
      const id = assertUuidLike(input.id, 'rowPolicy.id');
      // fetch existing to merge
      const existing = await this.getPolicy(id);
      if (!existing) return null;
      const roleId =
        input.roleId !== undefined ? assertUuidLike(input.roleId, 'rowPolicy.roleId') : existing.roleId;
      const orgId = input.orgId !== undefined ? input.orgId : existing.orgId;
      const departmentId = input.departmentId !== undefined ? input.departmentId : existing.departmentId;
      const constraints =
        input.constraints !== undefined
          ? validateAndNormalizeConstraints(input.constraints)
          : existing.constraints;
      const { rows } = await db.query<RowPolicyRow>(
        `UPDATE ${table}
         SET role_id = $2, org_id = $3, department_id = $4, constraints = $5::jsonb
         WHERE id = $1
         RETURNING id, table_name, role_id, org_id, department_id, constraints`,
        [id, roleId, orgId ?? null, departmentId ?? null, JSON.stringify(constraints)]
      );
      return rows[0] ? toPolicy(rows[0]) : null;
    },

    async deletePolicy(id: string): Promise<boolean> {
      const pid = assertUuidLike(id, 'rowPolicy.id');
      const res = await db.query(`DELETE FROM ${table} WHERE id = $1`, [pid]);
      return (res.rowCount ?? 0) > 0;
    },

    async getPolicy(id: string): Promise<RowPolicy | null> {
      const pid = assertUuidLike(id, 'rowPolicy.id');
      const { rows } = await db.query<RowPolicyRow>(
        `SELECT id, table_name, role_id, org_id, department_id, constraints FROM ${table} WHERE id = $1`,
        [pid]
      );
      return rows[0] ? toPolicy(rows[0]) : null;
    },

    async listPolicies(filter: ListRowPoliciesFilter = {}): Promise<RowPolicy[]> {
      const conds: string[] = [];
      const params: unknown[] = [];
      if (filter.tableName !== undefined) {
        params.push(assertPolicyIdentifier(filter.tableName, 'rowPolicy.filter.tableName'));
        conds.push(`table_name = $${String(params.length)}`);
      }
      if (filter.roleId !== undefined) {
        params.push(filter.roleId);
        conds.push(`role_id = $${String(params.length)}`);
      }
      if (filter.orgId !== undefined) {
        if (filter.orgId === null) {
          conds.push(`org_id IS NULL`);
        } else {
          params.push(filter.orgId);
          conds.push(`org_id = $${String(params.length)}`);
        }
      }
      if (filter.departmentId !== undefined) {
        if (filter.departmentId === null) {
          conds.push(`department_id IS NULL`);
        } else {
          params.push(filter.departmentId);
          conds.push(`department_id = $${String(params.length)}`);
        }
      }
      const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
      const { rows } = await db.query<RowPolicyRow>(
        `SELECT id, table_name, role_id, org_id, department_id, constraints FROM ${table} ${where} ORDER BY table_name, role_id`,
        params
      );
      return rows.map(toPolicy);
    },
  };
}
