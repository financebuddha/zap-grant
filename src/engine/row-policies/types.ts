/**
 * Options for generating the shared/base SQL objects required by row-level policies
 * (policy storage table and helper/evaluation functions). Generated SQL is intended
 * to be reviewed and applied by a developer (never executed by the library).
 */
export interface RowPolicyBaseSqlOptions {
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
export interface RowPolicyCoreMapping {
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
  roles: { schema?: string; table: string; id: string };
}

/** Options for generating per-table RLS enablement/policy SQL. */
export interface RowPolicyTableSqlOptions {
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
export interface RowPolicySessionConfig {
  /** GUC holding caller user id. Defaults to `zapgrant.user_id`. */
  userIdGuc?: string;
  /** GUC holding caller org id. Defaults to `zapgrant.org_id`. */
  orgIdGuc?: string;
}

export interface RowPolicySqlResult {
  /** SQL to review and apply (never executed by the library). */
  sql: string;
}
