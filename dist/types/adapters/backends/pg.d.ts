import { Pool, PoolClient } from 'pg';
import { P as PartialSchemaMapping, A as AdminRepository, R as RowPolicyStoreOptions, a as RowPolicyRepository, C as ColumnPolicyStoreOptions, b as ColumnPolicyLocation, c as ColumnPolicyRepository, U as UserRowPolicyStoreOptions, d as UserRowPolicyRepository, M as ModuleFieldCatalogStoreOptions, e as ModuleFieldCatalogRepository, f as AccessRepository } from '../../policy-types-BlQefr3m.js';

/**
 * Wraps a `pg` `Pool` (or `Client`/`PoolClient`) into an {@link AdminRepository} —
 * list/create/upsert access to the reference data `check`/`assignRole`/`setGrants`
 * point at (roles, departments, modules, users, orgs), plus joined listings
 * for an admin UI. A separate factory from {@link createPgAdapter} since this
 * is a different job (admin backoffice reads/writes, not access checks), but
 * takes the same `schemaMapping` shape so both point at the same tables.
 *
 * `roles`/`departments`/`modules` ids are generated here (`crypto.randomUUID()`),
 * not left to a database default — the library's own migration declares
 * those columns `NOT NULL` with no default, so every write path that creates
 * one of these rows supplies its own id, consistently.
 *
 * @param pool A `pg` `Pool`, `Client`, or `PoolClient`.
 * @param schemaMapping Optional table/column name overrides — same shape `createPgAdapter` takes.
 * @throws {ConfigError} If `pool` is missing.
 * @example
 * const admin = createPgAdminRepository(pool);
 * const roles = await admin.listRoles();
 */
declare function createPgAdminRepository(pool: PgQueryable, schemaMapping?: PartialSchemaMapping): AdminRepository;

/**
 * Postgres-backed row policy repository (data-only CRUD, no DDL).
 */
declare function createPgRowPolicyRepository(db: PgQueryable, opts?: RowPolicyStoreOptions): RowPolicyRepository;

/**
 * Postgres-backed column policy repository (data-only CRUD, no DDL).
 */
declare function createPgColumnPolicyRepository(db: PgQueryable, opts?: ColumnPolicyStoreOptions & {
    location?: ColumnPolicyLocation;
}): ColumnPolicyRepository;

/**
 * Postgres-backed {@link UserRowPolicyRepository}: data-only CRUD on the policy table (never DDL, never the support
 * tables' rows), every write checked against the database catalog first, plus `resolveDecision` for `userRowWhere`.
 *
 * CRUD works with a pool or a client. `resolveDecision` needs a **pool**: it binds the user id on a dedicated,
 * short transaction that it rolls back, which must never be the caller's own transaction.
 *
 * @param db a `pg` `Pool` (or `Client` / `PoolClient` for CRUD only).
 * @param opts policy schema/table, RLS policy name (for `enforced`), session GUC names — all matching the SQL the
 *   developer generated and applied.
 * @returns the repository.
 * @throws {ConfigError} if `db` has no `query` function or an option is not a valid name.
 * @example
 * const repo = createPgUserRowPolicyRepository(pool, { schema: 'mis_ingestion' });
 * await createUserRowPolicy(repo, {
 *   table: { schema: 'mis_ingestion', name: 'processing_email' },
 *   targetColumn: 'lender_code',
 *   support: { schema: 'mis_ingestion', table: 'mis_lender_assignments', userColumn: 'user_id', valueColumn: 'lender_code' },
 * });
 */
declare function createPgUserRowPolicyRepository(db: PgQueryable, opts?: UserRowPolicyStoreOptions): UserRowPolicyRepository;

/**
 * Postgres-backed module field catalog repository (data-only CRUD, no DDL).
 */
declare function createPgModuleFieldCatalogRepository(db: PgQueryable, opts?: ModuleFieldCatalogStoreOptions): ModuleFieldCatalogRepository;

/** Either a `pg` Pool or a single Client/PoolClient — anything with a compatible `.query`. */
type PgQueryable = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;
/**
 * Wraps a `pg` `Pool` (or `Client`/`PoolClient`) supplied by the consumer
 * into an {@link AccessRepository}. This is the only file in the library
 * that imports `pg`; `pg` is a peer dependency, not a runtime dependency of
 * core.
 *
 * The library never creates, pools, or owns the connection — the consumer
 * constructs it and is responsible for closing it.
 *
 * @param pool A `pg` `Pool`, `Client`, or `PoolClient`.
 * @param schemaMapping Optional table/column name overrides for pre-existing tables. Omit to use the default names.
 * @throws {ConfigError} If `pool` is missing.
 * @example
 * import { Pool } from 'pg';
 * import { createPgAdapter } from 'zap-grant/adapters/pg';
 * const repository = createPgAdapter(new Pool({ connectionString: process.env.DATABASE_URL }));
 */
declare function createPgAdapter(pool: PgQueryable, schemaMapping?: PartialSchemaMapping): AccessRepository;

export { type PgQueryable, UserRowPolicyStoreOptions, createPgAdapter, createPgAdminRepository, createPgColumnPolicyRepository, createPgModuleFieldCatalogRepository, createPgRowPolicyRepository, createPgUserRowPolicyRepository };
