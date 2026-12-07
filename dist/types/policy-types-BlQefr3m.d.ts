/**
 * Maps the library's own core tables to a consumer's pre-existing
 * table/column names. Lets an app adopt this library against tables it
 * already has, with no renaming required.
 *
 * `users` is only consulted by {@link AdminRepository} (listing/upserting
 * users for display, or before `assignRole` for a user it's never seen) —
 * `AccessRepository`'s `check`/`explain`/`assignRole`/etc. never read a
 * user's email/name, only the `userId` string already in `assignments`, so
 * this mapping has no effect on them.
 */
interface SchemaMapping {
    /**
     * Postgres schema containing every table below. Defaults to `public`.
     * When set to anything else, every generated SQL statement
     * schema-qualifies its table references (e.g. `"zg_core"."organizations"`)
     * instead of relying on the connection's `search_path`.
     */
    schema?: string;
    orgs: {
        table: string;
        id: string;
        name: string;
    };
    departments: {
        table: string;
        id: string;
        name: string;
    };
    modules: {
        table: string;
        id: string;
        key: string;
    };
    roles: {
        table: string;
        id: string;
        name: string;
        isAdmin: string;
    };
    grants: {
        table: string;
        roleId: string;
        departmentId: string;
        moduleId: string;
        actions: string;
        /**
         * Optional. Boolean column that switches a grant off without deleting it.
         * When omitted, no generated SQL mentions it (see `ADMIN_UI_SCHEMA_MAPPING`).
         */
        active?: string;
        /**
         * Optional. Nullable org column that scopes a grant to one org; a null value
         * means the grant applies in every org. When omitted, grants are org-less.
         */
        orgId?: string;
    };
    assignments: {
        table: string;
        userId: string;
        roleId: string;
        orgId: string;
        departmentId: string;
        /**
         * Optional. Boolean column that switches an assignment off without deleting
         * it. When omitted, no generated SQL mentions it.
         */
        active?: string;
    };
    users: {
        table: string;
        id: string;
        email: string;
        name: string;
    };
    roleParents: {
        table: string;
        childRoleId: string;
        parentRoleId: string;
    };
}
/** Only the tables/columns that differ from {@link DEFAULT_SCHEMA_MAPPING} need to be given. */
type PartialSchemaMapping = {
    [K in keyof SchemaMapping]?: Partial<SchemaMapping[K]>;
};
declare const DEFAULT_SCHEMA_MAPPING: SchemaMapping;
/**
 * Partial mapping that turns on the three optional admin-UI columns
 * (`assignments.active`, `grants.active`, `grants.orgId`) with their default
 * names. Use it for a database that applied migration `0003`. It is opt-in:
 * {@link DEFAULT_SCHEMA_MAPPING} does not set them, so a database that never
 * applied that migration keeps working.
 *
 * @example
 * const repository = createPgAdapter(pool, ADMIN_UI_SCHEMA_MAPPING);
 * const withSchema = { ...ADMIN_UI_SCHEMA_MAPPING, schema: 'access' };
 */
declare const ADMIN_UI_SCHEMA_MAPPING: PartialSchemaMapping;
/**
 * Deep-merges a partial override over {@link DEFAULT_SCHEMA_MAPPING}, then
 * validates every resulting table/column name against a strict identifier
 * allow-list, since these names are spliced directly into SQL text.
 *
 * @throws {ConfigError} Naming the offending field, if any identifier fails validation.
 * @example
 * const mapping = resolveSchemaMapping({ orgs: { table: 'companies', name: 'company_name' } });
 */
declare function resolveSchemaMapping(partial?: PartialSchemaMapping): SchemaMapping;
/** Double-quotes a validated SQL identifier (escaping an embedded `"`, defense in depth). */
declare function quoteIdent(identifier: string): string;
/**
 * Qualifies `table` with `schema`, unless `schema` is `public` or omitted —
 * in which case the output is identical to {@link quoteIdent}'s, preserving
 * today's unqualified SQL for consumers who never set a custom schema.
 */
declare function quoteQualified(schema: string | undefined, table: string): string;
/**
 * Reads a JSON file at `path` as a {@link PartialSchemaMapping} and resolves
 * it via {@link resolveSchemaMapping} — same deep-merge-onto-defaults and
 * identifier validation, just sourced from a file instead of an inline
 * object. Never scans the filesystem or looks for a conventional filename;
 * `path` must always be supplied explicitly by the caller.
 *
 * @throws {ConfigError} naming `path` if the file is missing/unreadable, is
 *   not valid JSON, or resolves to an invalid identifier anywhere.
 * @example
 * const mapping = loadSchemaMappingFromFile('./zapgrant.schema.json');
 */
declare function loadSchemaMappingFromFile(path: string): SchemaMapping;

/** A plain scalar value for an extra, consumer-defined column. */
type ExtraColumnValue = string | number | boolean | null;
/** Extra columns to include on an insert/upsert, beyond the ones this library's own concept needs. */
type ExtraColumns = Record<string, ExtraColumnValue>;
/** Overrides the default single-column `ON CONFLICT` target for an upsert helper. */
interface ConflictTargetOptions {
    /** Column names forming the real unique constraint. Defaults to the helper's single name/key column. */
    conflictTarget?: string[];
}
/** Sort one column of a list's own table (`created_at`, `name`, ...). */
interface ListOrderBy {
    /** Column of the listed table; validated as an identifier (`ConfigError` naming the field if not). */
    column: string;
    /** Defaults to `'asc'`. Rows with a null in the column always come last. */
    direction?: 'asc' | 'desc';
}
/**
 * The created/updated metadata columns every table this library owns carries (see README "Created/updated
 * metadata"). Pass as `extraColumns` to read them back under `extra`, e.g.
 * `listGrants({ extraColumns: [...AUDIT_COLUMNS], orderBy: { column: 'created_at', direction: 'desc' } })`.
 */
declare const AUDIT_COLUMNS: readonly ["created_at", "updated_at", "created_by", "updated_by"];
/** Options for the `list*` methods (roles, departments, modules, users, orgs, assignments, grants). */
interface ListOptions {
    /**
     * Sort the list by a column of its own table (e.g. newest first by `created_at`). It comes before the list's
     * default order, which still breaks ties, so the result stays deterministic. Omitted: the default order.
     */
    orderBy?: ListOrderBy;
    /**
     * Extra column names to read back, beyond the fixed ones. Each name is
     * validated as an identifier (`ConfigError` naming the field if not) and the
     * values come back under the row's `extra` object. Pairs with the
     * `extraColumns` that `createModule` / `upsertOrg` / `createRole` can write.
     */
    extraColumns?: string[];
}
/** Values of the extra columns requested through {@link ListOptions.extraColumns}, keyed by column name. */
type ExtraValues = Record<string, unknown>;
interface AdminRole {
    id: string;
    name: string;
    isAdmin: boolean;
    /** Present only when `extraColumns` was passed to the list call. */
    extra?: ExtraValues;
}
interface AdminDepartment {
    id: string;
    name: string;
    /** Present only when `extraColumns` was passed to the list call. */
    extra?: ExtraValues;
}
interface AdminModule {
    id: string;
    key: string;
    /** Present only when `extraColumns` was passed to the list call. */
    extra?: ExtraValues;
}
interface AdminUser {
    id: string;
    email: string | null;
    name: string | null;
    /** Present only when `extraColumns` was passed to the list call. */
    extra?: ExtraValues;
}
interface AdminOrg {
    id: string;
    name: string;
    /** Present only when `extraColumns` was passed to the list call. */
    extra?: ExtraValues;
}
/** One role assignment, joined with role/org/department names for display. */
interface AdminAssignment {
    userId: string;
    userEmail: string | null;
    roleId: string;
    roleName: string;
    orgId: string;
    orgName: string;
    departmentId: string | null;
    departmentName: string | null;
    /** `false` if the assignment was switched off with `setAssignmentActive`; always `true` when `assignments.active` is not mapped. */
    active: boolean;
    /** Present only when `extraColumns` was passed to the list call. */
    extra?: ExtraValues;
}
/** One grant row, joined with role/department/module names for display. */
interface AdminGrant {
    roleId: string;
    roleName: string;
    departmentId: string;
    departmentName: string;
    moduleId: string;
    moduleKey: string;
    actions: string[];
    /** `false` if the grant was switched off with `setGrantActive`; always `true` when `grants.active` is not mapped. */
    active: boolean;
    /** The org this grant is scoped to; `null` for an org-less grant (applies in every org) or when `grants.orgId` is not mapped. */
    orgId: string | null;
    /** Name of {@link AdminGrant.orgId}'s org; `null` when `orgId` is `null`. */
    orgName: string | null;
    /** Present only when `extraColumns` was passed to the list call. */
    extra?: ExtraValues;
}
/**
 * Read/write access to the library's own tables (roles, departments,
 * modules, users, orgs) that {@link AccessRepository} deliberately doesn't
 * own — it's scoped to `check`/`explain`/`assignRole`/`revokeRole`/
 * `copyAssignments`/`setGrants`, not generic CRUD or joined listings for an
 * admin UI. This is the admin-backoffice half: list everything for display,
 * and create/upsert the reference data `assignRole`/`setGrants` need to
 * point at (a role, a department, a module, a user, an org).
 *
 * Every shipped adapter (`pg`, `mongo`, `memory`) implements this the same
 * way it implements `AccessRepository` — same backend, same connection,
 * just a different named-operations surface for a different job.
 */
interface AdminRepository {
    listRoles(opts?: ListOptions): Promise<AdminRole[]>;
    listDepartments(opts?: ListOptions): Promise<AdminDepartment[]>;
    listModules(opts?: ListOptions): Promise<AdminModule[]>;
    listUsers(opts?: ListOptions): Promise<AdminUser[]>;
    listOrgs(opts?: ListOptions): Promise<AdminOrg[]>;
    listAssignments(opts?: ListOptions): Promise<AdminAssignment[]>;
    listGrants(opts?: ListOptions): Promise<AdminGrant[]>;
    /**
     * Creates or updates a user record — call before `assignRole` for a user it's never seen.
     * Only writes `id`/`email`/`name` — this table has no extra-columns extension point
     * since it's already columns-compatible with every schema seen in practice.
     */
    upsertUser(id: string, email: string | null, name: string | null): Promise<AdminUser>;
    /**
     * Creates or updates an org record (`id`, `name`) — call before `assignRole` for an org
     * it's never seen. `ON CONFLICT (id)`, not configurable — `id` is always the primary key.
     * @param extraColumns Additional columns to include on the insert/update, for a
     *   schema with its own required business columns on this table (e.g. `org_code`).
     *   Each key is validated as an identifier before being spliced into SQL.
     */
    upsertOrg(id: string, name: string, extraColumns?: ExtraColumns): Promise<AdminOrg>;
    /**
     * Creates a role, or updates `isAdmin` if the name already exists.
     * Default conflict target: `(name)` — a single-column unique constraint on the name
     * column. Pass `opts.conflictTarget` if your schema's real unique constraint is
     * different (e.g. role names unique per-org, not globally).
     * @param extraColumns Additional columns to include on the insert/update (e.g. a
     *   required `org_id` for per-org-unique role names — combine with `opts.conflictTarget`).
     */
    createRole(name: string, isAdmin: boolean, extraColumns?: ExtraColumns, opts?: ConflictTargetOptions): Promise<AdminRole>;
    /**
     * Creates a department, or returns the existing one if the name already exists.
     * Default conflict target: `(name)` — a single-column unique constraint on the name
     * column. Pass `opts.conflictTarget` if your schema's real unique constraint is a
     * composite one instead (e.g. `(org_id, dept_code)`).
     * @param extraColumns Additional columns to include on the insert/update, for a
     *   schema with its own required business columns on this table (e.g. `dept_code`).
     */
    createDepartment(name: string, extraColumns?: ExtraColumns, opts?: ConflictTargetOptions): Promise<AdminDepartment>;
    /**
     * Creates a module, or returns the existing one if the key already exists.
     * @param extraColumns Additional columns to include on the insert/update, for a
     *   schema with its own required business columns on this table (e.g. `display_name`).
     */
    createModule(key: string, extraColumns?: ExtraColumns): Promise<AdminModule>;
    /**
     * Renames a role and/or changes `isAdmin` in place, so assignments, grants and
     * inheritance edges that reference its id stay intact. Returns the updated
     * role, or `null` if no role has that id. Runs under the role-parents advisory
     * lock, so promoting a role to admin cannot race with `addRoleParent`.
     * @throws {DuplicateNameError} If the new name collides with another role's unique name.
     * @throws {ConfigError} If `isAdmin` is set to `true` for a role that has parents
     *   (an admin role cannot be assigned a parent, per `addRoleParent`), or an extra-column name is invalid.
     */
    updateRole(input: UpdateRoleInput): Promise<AdminRole | null>;
    /**
     * Renames a department in place, so assignments and grants that reference its
     * id stay intact. Returns the updated department, or `null` if no department has that id.
     * @throws {DuplicateNameError} If the new name collides with another department's unique name.
     * @throws {ConfigError} If an extra-column name is invalid.
     */
    updateDepartment(input: UpdateDepartmentInput): Promise<AdminDepartment | null>;
    /**
     * Records that `childRoleId` inherits from `parentRoleId`.
     * @throws {ConfigError} If the child role's `isAdmin` is `true`.
     * @throws {CyclicRoleInheritanceError} If the edge is a self-reference, or would close a cycle.
     * @throws {DuplicateRoleParentError} If this exact edge already exists.
     */
    addRoleParent(input: AddRoleParentInput): Promise<void>;
    /**
     * Removes a specific parent relationship; a role's other parents, if any,
     * are unaffected. Returns `true` if the edge existed and was removed,
     * `false` if no matching edge existed (not an error).
     */
    removeRoleParent(input: RemoveRoleParentInput): Promise<boolean>;
    /** Returns a role's direct parents only (no transitive ancestors). */
    listRoleParents(roleId: string): Promise<AdminRole[]>;
    /** Returns every role reachable from `roleId` by following parent relationships transitively, each once. */
    listRoleAncestors(roleId: string): Promise<AdminRole[]>;
}

interface AssignRoleInput {
    userId: string;
    roleId: string;
    orgId: string;
    departmentId?: string | null;
}
interface RevokeRoleInput {
    userId: string;
    roleId: string;
    orgId: string;
    departmentId?: string | null;
}
interface CopyAssignmentsInput {
    fromUserId: string;
    toUserId: string;
    /** Limit the copy to one org; omit to copy assignments across every org. */
    orgId?: string;
}
interface SetGrantsInput {
    roleId: string;
    departmentId: string;
    moduleId: string;
    actions: string[];
    /**
     * Scope the grant to one org; omit (or `null`) for an org-less grant that
     * applies in every org. Requires `schemaMapping.grants.orgId`.
     */
    orgId?: string | null;
}
interface RemoveGrantInput {
    roleId: string;
    departmentId: string;
    moduleId: string;
    /** Target the org-specific grant for this org; omit (or `null`) to target the org-less grant. Requires `schemaMapping.grants.orgId`. */
    orgId?: string | null;
}
interface SetGrantActiveInput {
    roleId: string;
    departmentId: string;
    moduleId: string;
    /** Target the org-specific grant for this org; omit (or `null`) to target the org-less grant. Requires `schemaMapping.grants.orgId`. */
    orgId?: string | null;
    active: boolean;
}
interface SetAssignmentActiveInput {
    userId: string;
    roleId: string;
    orgId: string;
    /** Match the department exactly (including null / omitted for a whole-org assignment). */
    departmentId?: string | null;
    active: boolean;
}
interface SetUserAssignmentsActiveInput {
    userId: string;
    /** Limit the change to one org; omit to change the user's assignments in every org. */
    orgId?: string;
    active: boolean;
}
interface AddRoleParentInput {
    childRoleId: string;
    parentRoleId: string;
}
interface RemoveRoleParentInput {
    childRoleId: string;
    parentRoleId: string;
}
interface UpdateRoleInput {
    /** Id of the role to update. */
    id: string;
    /** New name. Omit to leave it unchanged. */
    name?: string;
    /** New admin flag. Omit to leave it unchanged. */
    isAdmin?: boolean;
    /** Extra columns to set, validated as identifiers (same allow-list as `createRole`). */
    extraColumns?: ExtraColumns;
}
interface UpdateDepartmentInput {
    /** Id of the department to update. */
    id: string;
    /** New name. Omit to leave it unchanged. */
    name?: string;
    /** Extra columns to set, validated as identifiers (same allow-list as `createDepartment`). */
    extraColumns?: ExtraColumns;
}

/** One matching assignment row for {@link check}: null department means whole-org. */
interface CheckRow {
    departmentId: string | null;
    isAdmin: boolean;
}
/** One assignment row for {@link explain}, with grant context; `actions` is null if no grant exists for that role/department/module. */
interface ExplainRow {
    departmentId: string | null;
    isAdmin: boolean;
    actions: string[] | null;
}
/**
 * What `check()`/`explain()`/the admin functions need from a backend —
 * named operations, not SQL text, so any backend (SQL, NoSQL, in-memory)
 * can implement it. See `zap-grant/adapters/pg`, `/mongo`, `/memory` for
 * reference implementations.
 */
interface AccessRepository {
    /** Rows for {@link check}: one per matching assignment for the given user/org/module/action. */
    findCheckRows(userId: string, orgId: string, moduleKey: string, action: string): Promise<CheckRow[]>;
    /** Every assignment row for the user/org/module, with grant context, for {@link explain} to classify a deny reason. No action filter. */
    findExplainRows(userId: string, orgId: string, moduleKey: string): Promise<ExplainRow[]>;
    moduleExists(moduleKey: string): Promise<boolean>;
    /** @throws {DuplicateAssignmentError} if this exact (user, role, org, department) assignment already exists. */
    assignRole(input: AssignRoleInput): Promise<void>;
    /** Removes the assignment if it exists. Returns `true` if a row was actually removed, `false` if no matching assignment existed (not an error). */
    revokeRole(input: RevokeRoleInput): Promise<boolean>;
    /**
     * Copies assignments, skipping any that would duplicate one the target user already has.
     * With `schemaMapping.assignments.active` mapped, only the source's active assignments are copied.
     */
    copyAssignments(input: CopyAssignmentsInput): Promise<void>;
    /**
     * Inserts or replaces the actions a role may perform on a module in a
     * department (in one org when `input.orgId` is given). Leaves `active` untouched.
     * @throws {ConfigError} naming `schemaMapping.grants.orgId` if `input.orgId` is given but that column is not mapped.
     * @throws {InvalidReferenceError} if `input.orgId` references a missing org (field `orgId`).
     */
    setGrants(input: SetGrantsInput): Promise<void>;
    /**
     * Deletes the grant row for (role, department, module). Returns `true` if a
     * row was removed, `false` if none existed (not an error). Afterwards `check`
     * and `explain` treat the pair as having no grant. With `input.orgId` it
     * targets the org-specific row; without it, the org-less row.
     * @throws {ConfigError} naming `schemaMapping.grants.orgId` if `input.orgId` is given but that column is not mapped.
     */
    removeGrant(input: RemoveGrantInput): Promise<boolean>;
    /**
     * Switches one assignment on or off without deleting it. Returns `true` if a
     * row matched (even if it already had that value), else `false`. Inactive
     * assignments are ignored by `check` and `explain`.
     * @throws {ConfigError} naming `schemaMapping.assignments.active` if that column is not mapped.
     */
    setAssignmentActive(input: SetAssignmentActiveInput): Promise<boolean>;
    /**
     * Switches every assignment of a user on or off (optionally limited to one
     * org), which is how "deactivate a user" is expressed without touching the
     * app-owned users table. Returns the number of assignments matched.
     * @throws {ConfigError} naming `schemaMapping.assignments.active` if that column is not mapped.
     */
    setUserAssignmentsActive(input: SetUserAssignmentsActiveInput): Promise<number>;
    /**
     * Switches one grant on or off without deleting it. An inactive grant still
     * counts as the role's own grant (it blocks inheritance and the org-less
     * fallback) but contributes no actions. Returns `true` if a row matched.
     * @throws {ConfigError} naming `schemaMapping.grants.active` if that column is not mapped,
     *   or `schemaMapping.grants.orgId` if `input.orgId` is given but that column is not mapped.
     */
    setGrantActive(input: SetGrantActiveInput): Promise<boolean>;
}

/** A single stored row-level policy (Req 2). */
interface RowPolicy {
    id: string;
    /** Protected table name (validated identifier). */
    tableName: string;
    /** Role id this policy applies to. */
    roleId: string;
    /** Optional org scope; null means any org. */
    orgId: string | null;
    /** Optional department scope; null means any department. */
    departmentId: string | null;
    /**
     * Column-name -> allowed values constraints. Each key is a validated column
     * identifier on the target table; the row's column value must be one of the
     * allowed values for the policy to match (equality/IN semantics).
     */
    constraints: RowPolicyConstraints;
}
/** Map of column identifier -> allowed values. Empty object means no column constraints. */
type RowPolicyConstraints = Record<string, RowPolicyConstraintValue[]>;
type RowPolicyConstraintValue = string | number | boolean | null;
interface CreateRowPolicyInput {
    tableName: string;
    roleId: string;
    orgId?: string | null;
    departmentId?: string | null;
    /** One or more column-name/allowed-values constraints. */
    constraints: RowPolicyConstraints;
}
interface UpdateRowPolicyInput {
    id: string;
    roleId?: string;
    orgId?: string | null;
    departmentId?: string | null;
    constraints?: RowPolicyConstraints;
}
interface ListRowPoliciesFilter {
    tableName?: string;
    roleId?: string;
    orgId?: string | null;
    departmentId?: string | null;
}
/** Data-only read/write access to stored row policies (no DDL). */
interface RowPolicyRepository {
    createPolicy(input: CreateRowPolicyInput): Promise<RowPolicy>;
    updatePolicy(input: UpdateRowPolicyInput): Promise<RowPolicy | null>;
    deletePolicy(id: string): Promise<boolean>;
    listPolicies(filter?: ListRowPoliciesFilter): Promise<RowPolicy[]>;
    getPolicy(id: string): Promise<RowPolicy | null>;
}
interface RowPolicyStoreOptions {
    /** Schema containing the policy storage table. Defaults to `public`. */
    schema?: string;
    /** Policy storage table name. Defaults to `row_policies`. */
    policyTable?: string;
}

/** A single stored column-level permission (read masking and/or write, per D2/D3). */
interface ColumnPolicy {
    id: string;
    /** Protected table name (validated identifier). */
    tableName: string;
    /** Protected column name (validated identifier). */
    columnName: string;
    /** Role id granted permissions on this column. */
    roleId: string;
    /** Optional org scope; null means any org. */
    orgId: string | null;
    /** Optional department scope; null means any department. */
    departmentId: string | null;
    /** Whether this policy grants read visibility for the column. */
    canRead: boolean;
    /** Whether this policy grants write (INSERT/UPDATE set) permission for the column. */
    canWrite: boolean;
}
interface CreateColumnPolicyInput {
    tableName: string;
    columnName: string;
    roleId: string;
    orgId?: string | null;
    departmentId?: string | null;
    /** Defaults to true (backward-compatible read grant). */
    canRead?: boolean;
    /** Defaults to false (fail closed for writes). */
    canWrite?: boolean;
}
interface UpdateColumnPolicyInput {
    id: string;
    roleId?: string;
    orgId?: string | null;
    departmentId?: string | null;
    canRead?: boolean;
    canWrite?: boolean;
}
interface ListColumnPoliciesFilter {
    tableName?: string;
    columnName?: string;
    roleId?: string;
    orgId?: string | null;
    departmentId?: string | null;
}
/** Data-only read/write access to stored column policies (no DDL). */
interface ColumnPolicyRepository {
    createPolicy(input: CreateColumnPolicyInput): Promise<ColumnPolicy>;
    updatePolicy(input: UpdateColumnPolicyInput): Promise<ColumnPolicy | null>;
    deletePolicy(id: string): Promise<boolean>;
    listPolicies(filter?: ListColumnPoliciesFilter): Promise<ColumnPolicy[]>;
    getPolicy(id: string): Promise<ColumnPolicy | null>;
}
interface ColumnPolicyStoreOptions {
    /** Schema containing the policy storage table. Defaults to `public`. */
    schema?: string;
    /** Policy storage table name. Defaults to `column_policies`. */
    policyTable?: string;
}

/**
 * Options for generating the shared/base SQL objects required by row-level policies
 * (policy storage table and helper/evaluation functions). Generated SQL is intended
 * to be reviewed and applied by a developer (never executed by the library).
 */
interface RowPolicyBaseSqlOptions {
    /** Schema containing the shared row-policy objects. Defaults to `public`. */
    schema?: string;
    /** Name of the policy storage table. Defaults to `row_policies`. */
    policyTable?: string;
    /**
     * Mapping of core zap-grant tables/columns used to resolve caller roles from
     * assignments when evaluating policies. When omitted, defaults matching
     * zap-grant's standard schema are assumed by the generated SQL.
     */
    core?: RowPolicyCoreMapping;
    /** Session identity GUC names embedded in generated evaluation SQL. */
    session?: RowPolicySessionConfig;
}
/** Core table/column names needed by policy evaluation (defaults match zap-grant schema). */
interface RowPolicyCoreMapping {
    assignments: {
        schema?: string;
        table: string;
        userId: string;
        roleId: string;
        orgId: string;
        departmentId: string;
        /** Optional boolean column; when set, inactive assignments are ignored by the generated SQL. */
        active?: string;
    };
    roles: {
        schema?: string;
        table: string;
        id: string;
    };
}
/** Options for generating per-table RLS enablement/policy SQL. */
interface RowPolicyTableSqlOptions {
    /** Schema of the protected table. Defaults to `public`. */
    schema?: string;
    /** Protected table name. */
    table: string;
    /** Schema containing the shared row-policy objects. Defaults to `public`. */
    policySchema?: string;
    /** Name of the shared policy storage table. Defaults to `row_policies`. */
    policyTable?: string;
    /** Name of the generated Postgres policy. Defaults to `zg_row_access`. */
    policyName?: string;
    /** Session GUC prefix/name base used for identity. Defaults described in implementation. */
    session?: RowPolicySessionConfig;
}
/** Session identity GUC configuration used by generated SQL/functions. */
interface RowPolicySessionConfig {
    /** GUC holding caller user id. Defaults to `zapgrant.user_id`. */
    userIdGuc?: string;
    /** GUC holding caller org id. Defaults to `zapgrant.org_id`. */
    orgIdGuc?: string;
}
interface RowPolicySqlResult {
    /** SQL to review and apply (never executed by the library). */
    sql: string;
}

/**
 * Shared schema/table-name location for column-policy objects, so a
 * consumer configures it once and passes the same value to
 * {@link generateColumnPolicyBaseSql}, {@link generateColumnMaskViewSql},
 * `assertColumnsWritable`, and `createPgColumnPolicyRepository` — instead
 * of repeating (or forgetting to repeat) a bare `schema`/`policySchema`
 * string at each of those four call sites independently. An explicit
 * `schema`/`policySchema`/`policyTable` option passed directly to any of
 * those functions still wins over the matching field on `location` when
 * both are given.
 */
interface ColumnPolicyLocation {
    /** Schema containing column-policy objects (table, functions). Defaults to `public`. */
    schema?: string;
    /** Name of the policy storage table. Defaults to `column_policies`. */
    policyTable?: string;
}
interface ColumnPolicyBaseSqlOptions {
    /** Schema containing the shared column-policy objects. Defaults to `public`. */
    schema?: string;
    /** Name of the policy storage table. Defaults to `column_policies`. */
    policyTable?: string;
    /** Shared location config — see {@link ColumnPolicyLocation}. `schema`/`policyTable` above still win if also set. */
    location?: ColumnPolicyLocation;
    /** Mapping of core zap-grant tables/columns used to resolve caller roles. Reuses the row-policies shape. */
    core?: RowPolicyCoreMapping;
    /** Session identity GUC names embedded in generated evaluation SQL. Reuses the row-policies shape. */
    session?: RowPolicySessionConfig;
}
/**
 * Generates SQL for the shared/base column-policy objects: the policy
 * storage table and the `zg_column_visible(...)` helper used to evaluate
 * column permissions against session identity.
 *
 * The returned SQL is intended for developer review and manual application;
 * it is never executed by the library.
 */
declare function generateColumnPolicyBaseSql(opts?: ColumnPolicyBaseSqlOptions): RowPolicySqlResult;
interface ColumnMaskViewSqlOptions {
    /** Schema of the protected table. Defaults to `public`. */
    schema?: string;
    /** Protected table name. */
    table: string;
    /** Every column of the table, in the order the view should list them. */
    columns: string[];
    /** Columns never masked regardless of role (e.g. primary/foreign keys). */
    exemptColumns?: string[];
    /** Name of the generated view. Defaults to `<table>_secured`. */
    viewName?: string;
    /**
     * Schema the generated view itself is created in. Defaults to `schema`
     * (the protected table's schema) — set this to put the view in a
     * different schema than the table it reads from (e.g. a separate,
     * more-restricted schema for masked views).
     */
    viewSchema?: string;
    /** Schema containing the shared column-policy objects. Defaults to `public`. */
    policySchema?: string;
    /** Name of the shared policy storage table. Defaults to `column_policies`. */
    policyTable?: string;
    /** Shared location config — see {@link ColumnPolicyLocation}. `policySchema`/`policyTable` above still win if also set. */
    location?: ColumnPolicyLocation;
    /** Session GUC names used by `zg_column_visible`. Reuses the row-policies shape. */
    session?: RowPolicySessionConfig;
}
/**
 * Generates `CREATE VIEW <table>_secured ...` SQL: every column in
 * `columns`, each one not listed in `exemptColumns` wrapped in a masking
 * expression backed by `zg_column_visible(...)`. The base table is never
 * modified.
 *
 * The returned SQL is intended for developer review and manual application;
 * it is never executed by the library.
 *
 * @remarks
 * **Rollout safety:** masking is default-deny — a column with zero matching
 * {@link createColumnPolicy} rows is `NULL` for every caller, not just
 * unmatched ones. If application code switches from querying the base table
 * to this view before policies are seeded, every non-exempt column goes
 * `NULL` for everyone at once. Seed column policies matching current
 * intended visibility *before* pointing app queries at the generated view.
 */
declare function generateColumnMaskViewSql(opts: ColumnMaskViewSqlOptions): RowPolicySqlResult;

/**
 * Types for user row policies (`specs/user-row-policies/`): per-user row-level security driven by an
 * integrator-owned support table that maps user ids to the values each user may see.
 */
/** What a policy does when its rule cannot restrict the caller: hide every row, or not restrict at all. */
type UserRowNoMatch = 'deny' | 'allow';
/**
 * How a support column holds its data. `'scalar'`: one value per row. `'array'`: a Postgres array or a `jsonb` array
 * (resolved from the column's real type when the policy is saved).
 */
type UserRowColumnKind = 'scalar' | 'array';
/** A table, optionally schema-qualified (`public` when omitted). */
interface UserRowTableRef {
    schema?: string;
    name: string;
}
/**
 * Where a user's allowed values come from. Pair rows (scalar user + scalar value) cover one-to-one, one-to-many,
 * many-to-one and many-to-many links; array kinds and a {@link UserRowJunction} cover the other storage shapes.
 */
interface UserRowSupport {
    schema?: string;
    table: string;
    /** Column holding the user id (`userKind: 'scalar'`) or user ids (`userKind: 'array'`). */
    userColumn: string;
    /** Defaults to `'scalar'`. Must be `'scalar'` when a junction is used (the junction holds the user). */
    userKind?: UserRowColumnKind;
    /** Column holding the allowed value (`valueKind: 'scalar'`) or values (`valueKind: 'array'`). */
    valueColumn: string;
    /** Defaults to `'scalar'`. */
    valueKind?: UserRowColumnKind;
    /** Required with a junction: the support column matched against the junction's `keyColumn`. */
    keyColumn?: string;
    /** Only support rows whose `column` equals `value` count, as records and as values. */
    scope?: {
        column: string;
        value: string;
    };
}
/** user → group → values: the junction maps a user to group keys; support rows map group keys to values. */
interface UserRowJunction {
    schema?: string;
    table: string;
    /** Scalar column holding the user id. */
    userColumn: string;
    /** Scalar column holding the group key matched against `support.keyColumn`. */
    keyColumn: string;
}
/** Input for {@link createUserRowPolicy}. */
interface CreateUserRowPolicyInput {
    /** The protected table whose rows are filtered. */
    table: UserRowTableRef;
    /** Column of the protected table compared with the user's values. */
    targetColumn: string;
    support: UserRowSupport;
    junction?: UserRowJunction | null;
    /** A user with no record in the support table: see nothing (`'deny'`, default) or everything (`'allow'`). */
    whenNoRecord?: UserRowNoMatch;
    /** No (or a malformed) user id bound: see nothing (`'deny'`, default) or everything (`'allow'`). */
    whenNoIdentity?: UserRowNoMatch;
    /** Users with an active assignment to any of these roles are never restricted by this policy. Default `[]`. */
    bypassRoleIds?: string[];
    /** Inactive policies restrict nothing. Default `true`. */
    active?: boolean;
}
/**
 * Input for {@link updateUserRowPolicy}: omitted fields keep their stored value; given nested objects (`table`,
 * `support`, `junction`) replace the stored ones whole; `junction: null` removes the junction. The merged policy is
 * validated in full again.
 */
type UpdateUserRowPolicyInput = {
    id: string;
} & Partial<CreateUserRowPolicyInput>;
/** A stored user row policy. */
interface UserRowPolicy {
    id: string;
    table: {
        schema: string;
        name: string;
    };
    targetColumn: string;
    support: {
        schema: string;
        table: string;
        userColumn: string;
        userKind: UserRowColumnKind;
        valueColumn: string;
        valueKind: UserRowColumnKind;
        keyColumn: string | null;
        scope: {
            column: string;
            value: string;
        } | null;
    };
    junction: {
        schema: string;
        table: string;
        userColumn: string;
        keyColumn: string;
    } | null;
    whenNoRecord: UserRowNoMatch;
    whenNoIdentity: UserRowNoMatch;
    bypassRoleIds: string[];
    active: boolean;
    /** True when row-level security is enabled on the protected table with the generated user row policy. */
    enforced: boolean;
    createdAt: string;
    updatedAt: string;
    createdBy: string | null;
    updatedBy: string | null;
}
interface ListUserRowPoliciesFilter {
    /** Only this protected table's policies (`schema` defaults to `public`). */
    table?: UserRowTableRef;
    active?: boolean;
}
/**
 * What one user may see in one protected table after every active policy: nothing, everything, or only rows whose
 * columns hold one of the listed values (every check must pass).
 */
type UserRowDecision = {
    kind: 'deny';
} | {
    kind: 'allow';
} | {
    kind: 'filter';
    checks: {
        column: string;
        values: string[];
    }[];
};
/** Data-only access to stored user row policies (no DDL). */
interface UserRowPolicyRepository {
    createPolicy(input: CreateUserRowPolicyInput): Promise<UserRowPolicy>;
    updatePolicy(input: UpdateUserRowPolicyInput): Promise<UserRowPolicy | null>;
    deletePolicy(id: string): Promise<boolean>;
    getPolicy(id: string): Promise<UserRowPolicy | null>;
    listPolicies(filter?: ListUserRowPoliciesFilter): Promise<UserRowPolicy[]>;
    /** The decision the database function returns for this user (`null` = no identity) and protected table. */
    resolveDecision(input: {
        userId: string | null;
        table: UserRowTableRef;
    }): Promise<UserRowDecision>;
}
/** Options for `createPgUserRowPolicyRepository`. */
interface UserRowPolicyStoreOptions {
    /** Schema holding the policy table and functions. Defaults to `public`. */
    schema?: string;
    /** Policy storage table. Defaults to `user_row_policies`. */
    policyTable?: string;
    /** Name of the generated RLS policy, used to report `enforced`. Defaults to `zg_user_row_access`. */
    policyName?: string;
    /** Session GUC names; must match the ones the base SQL was generated with. */
    session?: RowPolicySessionConfig;
}

/** A single stored module field catalog entry (Req 1, Req 2). */
interface PersistedModuleFieldCatalogEntry {
    id: string;
    /** Business-facing module key, FK to `modules.key`. */
    moduleKey: string;
    /** Business-facing field key, unique together with `moduleKey`. */
    fieldKey: string;
    /** Real table name this field lives on (validated identifier). */
    tableName: string;
    /** Real column name this field lives on (validated identifier). */
    columnName: string;
}
interface CreateModuleFieldCatalogEntryInput {
    /**
     * Must reference an existing module's `key` column, NOT its `id` — unlike
     * every other admin FK in this library (`grants.roleId`, `roleParents.*`,
     * etc.), which reference `id`. Passing a module `id` here throws
     * `InvalidReferenceError`.
     */
    moduleKey: string;
    fieldKey: string;
    tableName: string;
    columnName: string;
}
interface UpdateModuleFieldCatalogEntryInput {
    id: string;
    tableName?: string;
    columnName?: string;
}
interface ListModuleFieldCatalogEntriesFilter {
    moduleKey?: string;
}
/** Data-only read/write access to stored module field catalog entries (no DDL). */
interface ModuleFieldCatalogRepository {
    createEntry(input: CreateModuleFieldCatalogEntryInput): Promise<PersistedModuleFieldCatalogEntry>;
    updateEntry(input: UpdateModuleFieldCatalogEntryInput): Promise<PersistedModuleFieldCatalogEntry | null>;
    deleteEntry(id: string): Promise<boolean>;
    listEntries(filter?: ListModuleFieldCatalogEntriesFilter): Promise<PersistedModuleFieldCatalogEntry[]>;
    getEntry(id: string): Promise<PersistedModuleFieldCatalogEntry | null>;
}
interface ModuleFieldCatalogStoreOptions {
    /** Schema containing the catalog table. Defaults to `public`. */
    schema?: string;
    /** Catalog table name. Defaults to `module_field_catalog`. */
    catalogTable?: string;
}

export { type AdminGrant as $, type AdminRepository as A, type RowPolicySessionConfig as B, type ColumnPolicyStoreOptions as C, type SchemaMapping as D, type RowPolicyCoreMapping as E, type CreateColumnPolicyInput as F, type ColumnPolicy as G, type ListColumnPoliciesFilter as H, type UpdateColumnPolicyInput as I, type ListModuleFieldCatalogEntriesFilter as J, type RowPolicyConstraintValue as K, type ListRowPoliciesFilter as L, type ModuleFieldCatalogStoreOptions as M, type CreateModuleFieldCatalogEntryInput as N, type PersistedModuleFieldCatalogEntry as O, type PartialSchemaMapping as P, type UpdateModuleFieldCatalogEntryInput as Q, type RowPolicyStoreOptions as R, type SetAssignmentActiveInput as S, type CreateUserRowPolicyInput as T, type UserRowPolicyStoreOptions as U, type UserRowPolicy as V, type ListUserRowPoliciesFilter as W, type UpdateUserRowPolicyInput as X, ADMIN_UI_SCHEMA_MAPPING as Y, AUDIT_COLUMNS as Z, type AdminAssignment as _, type RowPolicyRepository as a, type AdminModule as a0, type AdminOrg as a1, type CheckRow as a2, type ColumnMaskViewSqlOptions as a3, type ColumnPolicyBaseSqlOptions as a4, DEFAULT_SCHEMA_MAPPING as a5, type ExplainRow as a6, type ExtraValues as a7, type ListOptions as a8, type ListOrderBy as a9, type RowPolicyConstraints as aa, type UserRowColumnKind as ab, type UserRowDecision as ac, type UserRowJunction as ad, type UserRowNoMatch as ae, type UserRowSupport as af, type UserRowTableRef as ag, generateColumnMaskViewSql as ah, generateColumnPolicyBaseSql as ai, loadSchemaMappingFromFile as aj, quoteIdent as ak, quoteQualified as al, resolveSchemaMapping as am, type ColumnPolicyLocation as b, type ColumnPolicyRepository as c, type UserRowPolicyRepository as d, type ModuleFieldCatalogRepository as e, type AccessRepository as f, type AddRoleParentInput as g, type AssignRoleInput as h, type CopyAssignmentsInput as i, type AdminRole as j, type RemoveGrantInput as k, type RemoveRoleParentInput as l, type RevokeRoleInput as m, type SetGrantActiveInput as n, type SetGrantsInput as o, type SetUserAssignmentsActiveInput as p, type AdminUser as q, type UpdateDepartmentInput as r, type AdminDepartment as s, type UpdateRoleInput as t, type RowPolicyBaseSqlOptions as u, type RowPolicySqlResult as v, type RowPolicyTableSqlOptions as w, type CreateRowPolicyInput as x, type RowPolicy as y, type UpdateRowPolicyInput as z };
