/** A single stored column-level permission (read masking and/or write, per D2/D3). */
export interface ColumnPolicy {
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

export interface CreateColumnPolicyInput {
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

export interface UpdateColumnPolicyInput {
  id: string;
  roleId?: string;
  orgId?: string | null;
  departmentId?: string | null;
  canRead?: boolean;
  canWrite?: boolean;
}

export interface ListColumnPoliciesFilter {
  tableName?: string;
  columnName?: string;
  roleId?: string;
  orgId?: string | null;
  departmentId?: string | null;
}

/** Data-only read/write access to stored column policies (no DDL). */
export interface ColumnPolicyRepository {
  createPolicy(input: CreateColumnPolicyInput): Promise<ColumnPolicy>;
  updatePolicy(input: UpdateColumnPolicyInput): Promise<ColumnPolicy | null>;
  deletePolicy(id: string): Promise<boolean>;
  listPolicies(filter?: ListColumnPoliciesFilter): Promise<ColumnPolicy[]>;
  getPolicy(id: string): Promise<ColumnPolicy | null>;
}

export interface ColumnPolicyStoreOptions {
  /** Schema containing the policy storage table. Defaults to `public`. */
  schema?: string;
  /** Policy storage table name. Defaults to `zg_column_policies`. */
  policyTable?: string;
}
