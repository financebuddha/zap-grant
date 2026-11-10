/** A single stored column-level masking permission (Req 2). */
export interface ColumnPolicy {
  id: string;
  /** Protected table name (validated identifier). */
  tableName: string;
  /** Protected column name (validated identifier). */
  columnName: string;
  /** Role id granted visibility into this column. */
  roleId: string;
  /** Optional org scope; null means any org. */
  orgId: string | null;
  /** Optional department scope; null means any department. */
  departmentId: string | null;
}

export interface CreateColumnPolicyInput {
  tableName: string;
  columnName: string;
  roleId: string;
  orgId?: string | null;
  departmentId?: string | null;
}

export interface UpdateColumnPolicyInput {
  id: string;
  roleId?: string;
  orgId?: string | null;
  departmentId?: string | null;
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
