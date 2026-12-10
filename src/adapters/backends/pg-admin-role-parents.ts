import type { Pool, PoolClient } from 'pg';
import { quoteIdent, quoteQualified } from '@/engine/schema-mapping.js';
import type { SchemaMapping } from '@/engine/schema-mapping.js';
import type { AdminRole } from '@/engine/admin-repository.js';
import type { PgQueryable } from '@/adapters/backends/pg.js';

export function buildGetRoleQuery(mapping: SchemaMapping): string {
  const r = mapping.roles;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);
  return `SELECT ${q(r.id)} AS id, ${q(r.name)} AS name, ${q(r.isAdmin)} AS is_admin FROM ${qt(r.table)} WHERE ${q(r.id)} = $1`;
}

export function buildListRoleParentsQuery(mapping: SchemaMapping): string {
  const r = mapping.roles;
  const rp = mapping.roleParents;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);
  return `
SELECT r.${q(r.id)} AS id, r.${q(r.name)} AS name, r.${q(r.isAdmin)} AS is_admin
FROM ${qt(rp.table)} rp
JOIN ${qt(r.table)} r ON r.${q(r.id)} = rp.${q(rp.parentRoleId)}
WHERE rp.${q(rp.childRoleId)} = $1
ORDER BY r.${q(r.name)}
`;
}

export function buildAddRoleParentQuery(mapping: SchemaMapping): string {
  const rp = mapping.roleParents;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);
  return `INSERT INTO ${qt(rp.table)} (${q(rp.childRoleId)}, ${q(rp.parentRoleId)}) VALUES ($1, $2)`;
}

export function buildRemoveRoleParentQuery(mapping: SchemaMapping): string {
  const rp = mapping.roleParents;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);
  return `DELETE FROM ${qt(rp.table)} WHERE ${q(rp.childRoleId)} = $1 AND ${q(rp.parentRoleId)} = $2`;
}

export async function fetchRoleAncestors(
  db: PgQueryable,
  mapping: SchemaMapping,
  roleId: string
): Promise<AdminRole[]> {
  const visited = new Set<string>([roleId]);
  const ancestors: AdminRole[] = [];
  let frontier = [roleId];
  while (frontier.length > 0) {
    const next: string[] = [];
    for (const id of frontier) {
      const result = await db.query(buildListRoleParentsQuery(mapping), [id]);
      for (const r of result.rows as { id: string; name: string; is_admin: boolean }[]) {
        if (visited.has(r.id)) continue;
        visited.add(r.id);
        ancestors.push({ id: r.id, name: r.name, isAdmin: r.is_admin });
        next.push(r.id);
      }
    }
    frontier = next;
  }
  return ancestors;
}

/**
 * Runs `fn` inside a transaction, serialized against every other concurrent
 * `addRoleParent` call via a transaction-scoped advisory lock keyed on the
 * role-parents table name — not row locks, since the thing being protected
 * (acyclicity of the whole graph) isn't expressible as a lock on any fixed
 * set of rows. Without this, two concurrent `addRoleParent` calls could
 * each read the graph before the other's edge exists, each pass their own
 * cycle check, and then both insert — closing a cycle despite each call
 * individually rejecting it (a TOCTOU race between the ancestor walk and
 * the `INSERT`). Serializing writers is cheap here: this is an
 * admin-operation-rate path, not the hot `check`/`explain` read path.
 *
 * If `pool` is a real `Pool`, a dedicated client is checked out for the
 * duration so `BEGIN`/the lock/the work/`COMMIT` all run on the same
 * connection; if `pool` is already a single connection (a `Client` or
 * `PoolClient` the caller handed us directly), the transaction runs
 * directly on it instead of trying to check out a second connection from
 * something that isn't a pool.
 */
export async function withRoleParentsWriteLock<T>(
  pool: PgQueryable,
  mapping: SchemaMapping,
  fn: (db: PgQueryable) => Promise<T>
): Promise<T> {
  const maybePool = pool as Partial<Pool>;
  const ownsClient = typeof maybePool.connect === 'function';
  const client: PgQueryable = ownsClient ? await (pool as Pool).connect() : pool;

  try {
    await client.query('BEGIN');
    try {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [mapping.roleParents.table]);
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    }
  } finally {
    if (ownsClient) (client as PoolClient).release();
  }
}
