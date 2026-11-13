import { randomUUID } from 'node:crypto';
import { createConfigError } from '@/shared/errors.js';
import { quoteIdent } from '@/engine/schema-mapping.js';
import type { PgQueryable } from '@/adapters/backends/pg.js';
import type {
  ColumnPolicy,
  ColumnPolicyRepository,
  ColumnPolicyStoreOptions,
  CreateColumnPolicyInput,
  ListColumnPoliciesFilter,
  UpdateColumnPolicyInput,
} from '@/engine/column-policies/policy-types.js';
import { assertPolicyIdentifier, assertUuidLike } from '@/engine/column-policies/validation.js';
import type { ColumnPolicyLocation } from '@/engine/column-policies/sql.js';

const IDENTIFIER_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

function assertStoreIdentifier(value: string, label: string): string {
  if (!IDENTIFIER_PATTERN.test(value)) throw createConfigError(label);
  return value;
}

function resolveStore(opts: ColumnPolicyStoreOptions & { location?: ColumnPolicyLocation } = {}) {
  const schema = assertStoreIdentifier(
    opts.schema ?? opts.location?.schema ?? 'public',
    'columnPolicy.store.schema'
  );
  const policyTable = assertStoreIdentifier(
    opts.policyTable ?? opts.location?.policyTable ?? 'column_policies',
    'columnPolicy.store.policyTable'
  );
  return { schema, policyTable };
}

interface ColumnPolicyRow {
  id: string;
  table_name: string;
  column_name: string;
  role_id: string;
  org_id: string | null;
  department_id: string | null;
  can_read: boolean;
  can_write: boolean;
}

function toPolicy(row: ColumnPolicyRow): ColumnPolicy {
  return {
    id: row.id,
    tableName: row.table_name,
    columnName: row.column_name,
    roleId: row.role_id,
    orgId: row.org_id,
    departmentId: row.department_id,
    canRead: row.can_read,
    canWrite: row.can_write,
  };
}

/**
 * Postgres-backed column policy repository (data-only CRUD, no DDL).
 */
export function createPgColumnPolicyRepository(
  db: PgQueryable,
  opts: ColumnPolicyStoreOptions & { location?: ColumnPolicyLocation } = {}
): ColumnPolicyRepository {
  if (typeof (db as unknown as { query?: unknown }).query !== 'function') {
    throw createConfigError('columnPolicy.db');
  }
  const { schema, policyTable } = resolveStore(opts);
  const q = quoteIdent;
  const table = `${q(schema)}.${q(policyTable)}`;

  return {
    async createPolicy(input: CreateColumnPolicyInput): Promise<ColumnPolicy> {
      const tableName = assertPolicyIdentifier(input.tableName, 'columnPolicy.tableName');
      const columnName = assertPolicyIdentifier(input.columnName, 'columnPolicy.columnName');
      const roleId = assertUuidLike(input.roleId, 'columnPolicy.roleId');
      const orgId = input.orgId ?? null;
      const departmentId = input.departmentId ?? null;
      const canRead = input.canRead ?? true;
      const canWrite = input.canWrite ?? false;
      const id = randomUUID();
      const { rows } = await db.query<ColumnPolicyRow>(
        `INSERT INTO ${table} (id, table_name, column_name, role_id, org_id, department_id, can_read, can_write)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id, table_name, column_name, role_id, org_id, department_id, can_read, can_write`,
        [id, tableName, columnName, roleId, orgId, departmentId, canRead, canWrite]
      );
      const row = rows[0];
      if (!row) throw createConfigError('columnPolicy.create returned no row');
      return toPolicy(row);
    },

    async updatePolicy(input: UpdateColumnPolicyInput): Promise<ColumnPolicy | null> {
      const id = assertUuidLike(input.id, 'columnPolicy.id');
      const existing = await this.getPolicy(id);
      if (!existing) return null;
      const roleId =
        input.roleId !== undefined ? assertUuidLike(input.roleId, 'columnPolicy.roleId') : existing.roleId;
      const orgId = input.orgId !== undefined ? input.orgId : existing.orgId;
      const departmentId = input.departmentId !== undefined ? input.departmentId : existing.departmentId;
      const canRead = input.canRead ?? existing.canRead;
      const canWrite = input.canWrite ?? existing.canWrite;
      const { rows } = await db.query<ColumnPolicyRow>(
        `UPDATE ${table}
         SET role_id = $2, org_id = $3, department_id = $4, can_read = $5, can_write = $6
         WHERE id = $1
         RETURNING id, table_name, column_name, role_id, org_id, department_id, can_read, can_write`,
        [id, roleId, orgId ?? null, departmentId ?? null, canRead, canWrite]
      );
      return rows[0] ? toPolicy(rows[0]) : null;
    },

    async deletePolicy(id: string): Promise<boolean> {
      const pid = assertUuidLike(id, 'columnPolicy.id');
      const res = await db.query(`DELETE FROM ${table} WHERE id = $1`, [pid]);
      return (res.rowCount ?? 0) > 0;
    },

    async getPolicy(id: string): Promise<ColumnPolicy | null> {
      const pid = assertUuidLike(id, 'columnPolicy.id');
      const { rows } = await db.query<ColumnPolicyRow>(
        `SELECT id, table_name, column_name, role_id, org_id, department_id, can_read, can_write FROM ${table} WHERE id = $1`,
        [pid]
      );
      return rows[0] ? toPolicy(rows[0]) : null;
    },

    async listPolicies(filter: ListColumnPoliciesFilter = {}): Promise<ColumnPolicy[]> {
      const conds: string[] = [];
      const params: unknown[] = [];
      if (filter.tableName !== undefined) {
        params.push(assertPolicyIdentifier(filter.tableName, 'columnPolicy.filter.tableName'));
        conds.push(`table_name = $${String(params.length)}`);
      }
      if (filter.columnName !== undefined) {
        params.push(assertPolicyIdentifier(filter.columnName, 'columnPolicy.filter.columnName'));
        conds.push(`column_name = $${String(params.length)}`);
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
      const { rows } = await db.query<ColumnPolicyRow>(
        `SELECT id, table_name, column_name, role_id, org_id, department_id, can_read, can_write FROM ${table} ${where} ORDER BY table_name, column_name`,
        params
      );
      return rows.map(toPolicy);
    },
  };
}
