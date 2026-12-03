import type { ScopeWhereResult } from '@/engine/types.js';
import { userRowDecisionWhere } from '@/engine/user-row-policies/decision.js';
import type { UserRowPolicyRepository } from '@/engine/user-row-policies/policy-types.js';

/**
 * The user row decision as a WHERE fragment, for queries that do not go through Postgres row-level security (or to
 * check what a user would see). The decision comes from the same database function RLS uses, so both select the same
 * rows. `FALSE` = nothing, `TRUE` = everything; otherwise `"alias"."column"::text = ANY($n::text[])` per check.
 *
 * @param repository a repository built on a **pool** (the decision is read on a short, rolled-back transaction).
 * @param input the user id (`null` = no identity) and protected table (`schema` defaults to `public`).
 * @param alias the protected table's alias in your query.
 * @param paramOffset `$n` of the first parameter, as in `scopeWhere`.
 * @returns `{ sql, params }`.
 * @throws {ConfigError} for an invalid alias, offset or table name, or a repository not built on a pool.
 * @example
 * const w = await userRowWhere(repo, { userId, schema: 'mis_ingestion', table: 'processing_email' }, 'e', 1);
 * await pool.query(`SELECT * FROM mis_ingestion.processing_email e WHERE ${w.sql}`, w.params);
 */
export async function userRowWhere(
  repository: UserRowPolicyRepository,
  input: { userId: string | null; schema?: string; table: string },
  alias: string,
  paramOffset: number
): Promise<ScopeWhereResult> {
  // Validate the alias and offset before touching the database.
  userRowDecisionWhere({ kind: 'allow' }, alias, paramOffset);
  const decision = await repository.resolveDecision({
    userId: input.userId,
    table: { schema: input.schema, name: input.table },
  });
  return userRowDecisionWhere(decision, alias, paramOffset);
}
