import { randomUUID } from 'node:crypto';
import {
  createConfigError,
  createDuplicateCatalogEntryError,
  createInvalidReferenceError,
} from '@/shared/errors.js';
import { quoteIdent } from '@/engine/schema-mapping.js';
import type { PgQueryable } from '@/adapters/backends/pg.js';
import type {
  CreateModuleFieldCatalogEntryInput,
  ListModuleFieldCatalogEntriesFilter,
  ModuleFieldCatalogRepository,
  ModuleFieldCatalogStoreOptions,
  PersistedModuleFieldCatalogEntry,
  UpdateModuleFieldCatalogEntryInput,
} from '@/engine/module-field-catalog/policy-types.js';

const IDENTIFIER_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
const PG_UNIQUE_VIOLATION = '23505';
const PG_FOREIGN_KEY_VIOLATION = '23503';

function assertStoreIdentifier(value: string, label: string): string {
  if (!IDENTIFIER_PATTERN.test(value)) throw createConfigError(label);
  return value;
}

function assertNonEmptyString(value: string, label: string): string {
  if (typeof value !== 'string' || value.length === 0) throw createConfigError(label);
  return value;
}

function assertSqlIdentifier(value: string, label: string): string {
  if (typeof value !== 'string' || !IDENTIFIER_PATTERN.test(value)) throw createConfigError(label);
  return value;
}

function resolveStore(opts: ModuleFieldCatalogStoreOptions = {}) {
  const schema = assertStoreIdentifier(opts.schema ?? 'public', 'moduleFieldCatalog.store.schema');
  const catalogTable = assertStoreIdentifier(
    opts.catalogTable ?? 'zg_module_field_catalog',
    'moduleFieldCatalog.store.catalogTable'
  );
  return { schema, catalogTable };
}

function pgErrorCode(err: unknown): string | undefined {
  if (typeof err === 'object' && err !== null && 'code' in err && typeof err.code === 'string') {
    return err.code;
  }
  return undefined;
}

function isUniqueViolation(err: unknown): boolean {
  return pgErrorCode(err) === PG_UNIQUE_VIOLATION;
}

function isForeignKeyViolation(err: unknown): boolean {
  return pgErrorCode(err) === PG_FOREIGN_KEY_VIOLATION;
}

interface ModuleFieldCatalogRow {
  id: string;
  module_key: string;
  field_key: string;
  table_name: string;
  column_name: string;
}

function toEntry(row: ModuleFieldCatalogRow): PersistedModuleFieldCatalogEntry {
  return {
    id: row.id,
    moduleKey: row.module_key,
    fieldKey: row.field_key,
    tableName: row.table_name,
    columnName: row.column_name,
  };
}

/**
 * Postgres-backed module field catalog repository (data-only CRUD, no DDL).
 */
export function createPgModuleFieldCatalogRepository(
  db: PgQueryable,
  opts: ModuleFieldCatalogStoreOptions = {}
): ModuleFieldCatalogRepository {
  if (typeof (db as unknown as { query?: unknown }).query !== 'function') {
    throw createConfigError('moduleFieldCatalog.db');
  }
  const { schema, catalogTable } = resolveStore(opts);
  const q = quoteIdent;
  const table = `${q(schema)}.${q(catalogTable)}`;

  return {
    async createEntry(input: CreateModuleFieldCatalogEntryInput): Promise<PersistedModuleFieldCatalogEntry> {
      const moduleKey = assertNonEmptyString(input.moduleKey, 'moduleFieldCatalog.moduleKey');
      const fieldKey = assertNonEmptyString(input.fieldKey, 'moduleFieldCatalog.fieldKey');
      const tableName = assertSqlIdentifier(input.tableName, 'moduleFieldCatalog.tableName');
      const columnName = assertSqlIdentifier(input.columnName, 'moduleFieldCatalog.columnName');
      const id = randomUUID();
      try {
        const { rows } = await db.query<ModuleFieldCatalogRow>(
          `INSERT INTO ${table} (id, module_key, field_key, table_name, column_name)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING id, module_key, field_key, table_name, column_name`,
          [id, moduleKey, fieldKey, tableName, columnName]
        );
        const row = rows[0];
        if (!row) throw createConfigError('moduleFieldCatalog.create returned no row');
        return toEntry(row);
      } catch (err) {
        if (isUniqueViolation(err)) {
          throw createDuplicateCatalogEntryError(moduleKey, fieldKey, err);
        }
        if (isForeignKeyViolation(err)) {
          throw createInvalidReferenceError('moduleKey', moduleKey, err);
        }
        throw err;
      }
    },

    async updateEntry(
      input: UpdateModuleFieldCatalogEntryInput
    ): Promise<PersistedModuleFieldCatalogEntry | null> {
      const id = assertNonEmptyString(input.id, 'moduleFieldCatalog.id');
      const existing = await this.getEntry(id);
      if (!existing) return null;
      const tableName =
        input.tableName !== undefined
          ? assertSqlIdentifier(input.tableName, 'moduleFieldCatalog.tableName')
          : existing.tableName;
      const columnName =
        input.columnName !== undefined
          ? assertSqlIdentifier(input.columnName, 'moduleFieldCatalog.columnName')
          : existing.columnName;
      const { rows } = await db.query<ModuleFieldCatalogRow>(
        `UPDATE ${table}
         SET table_name = $2, column_name = $3
         WHERE id = $1
         RETURNING id, module_key, field_key, table_name, column_name`,
        [id, tableName, columnName]
      );
      return rows[0] ? toEntry(rows[0]) : null;
    },

    async deleteEntry(id: string): Promise<boolean> {
      const eid = assertNonEmptyString(id, 'moduleFieldCatalog.id');
      const res = await db.query(`DELETE FROM ${table} WHERE id = $1`, [eid]);
      return (res.rowCount ?? 0) > 0;
    },

    async getEntry(id: string): Promise<PersistedModuleFieldCatalogEntry | null> {
      const eid = assertNonEmptyString(id, 'moduleFieldCatalog.id');
      const { rows } = await db.query<ModuleFieldCatalogRow>(
        `SELECT id, module_key, field_key, table_name, column_name FROM ${table} WHERE id = $1`,
        [eid]
      );
      return rows[0] ? toEntry(rows[0]) : null;
    },

    async listEntries(
      filter: ListModuleFieldCatalogEntriesFilter = {}
    ): Promise<PersistedModuleFieldCatalogEntry[]> {
      const conds: string[] = [];
      const params: unknown[] = [];
      if (filter.moduleKey !== undefined) {
        params.push(assertNonEmptyString(filter.moduleKey, 'moduleFieldCatalog.filter.moduleKey'));
        conds.push(`module_key = $${String(params.length)}`);
      }
      const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
      const { rows } = await db.query<ModuleFieldCatalogRow>(
        `SELECT id, module_key, field_key, table_name, column_name FROM ${table} ${where} ORDER BY module_key, field_key`,
        params
      );
      return rows.map(toEntry);
    },
  };
}
