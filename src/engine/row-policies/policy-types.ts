/** A single stored row-level policy (Req 2). */
export interface RowPolicy {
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
export type RowPolicyConstraints = Record<string, RowPolicyConstraintValue[]>;

export type RowPolicyConstraintValue = string | number | boolean | null;

export interface CreateRowPolicyInput {
  tableName: string;
  roleId: string;
  orgId?: string | null;
  departmentId?: string | null;
  /** One or more column-name/allowed-values constraints. */
  constraints: RowPolicyConstraints;
}

export interface UpdateRowPolicyInput {
  id: string;
  roleId?: string;
  orgId?: string | null;
  departmentId?: string | null;
  constraints?: RowPolicyConstraints;
}

export interface ListRowPoliciesFilter {
  tableName?: string;
  roleId?: string;
  orgId?: string | null;
  departmentId?: string | null;
}

/** Data-only read/write access to stored row policies (no DDL). */
export interface RowPolicyRepository {
  createPolicy(input: CreateRowPolicyInput): Promise<RowPolicy>;
  updatePolicy(input: UpdateRowPolicyInput): Promise<RowPolicy | null>;
  deletePolicy(id: string): Promise<boolean>;
  listPolicies(filter?: ListRowPoliciesFilter): Promise<RowPolicy[]>;
  getPolicy(id: string): Promise<RowPolicy | null>;
}

export interface RowPolicyStoreOptions {
  /** Schema containing the policy storage table. Defaults to `public`. */
  schema?: string;
  /** Policy storage table name. Defaults to `zg_row_policies`. */
  policyTable?: string;
}
