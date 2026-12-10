import type { RowPolicySessionConfig } from '@/engine/row-policies/types.js';

/**
 * Types for user row policies (`specs/user-row-policies/`): per-user row-level security driven by an
 * integrator-owned support table that maps user ids to the values each user may see.
 */

/** What a policy does when its rule cannot restrict the caller: hide every row, or not restrict at all. */
export type UserRowNoMatch = 'deny' | 'allow';

/**
 * How a support column holds its data. `'scalar'`: one value per row. `'array'`: a Postgres array or a `jsonb` array
 * (resolved from the column's real type when the policy is saved).
 */
export type UserRowColumnKind = 'scalar' | 'array';

/** A table, optionally schema-qualified (`public` when omitted). */
export interface UserRowTableRef {
  schema?: string;
  name: string;
}

/**
 * Where a user's allowed values come from. Pair rows (scalar user + scalar value) cover one-to-one, one-to-many,
 * many-to-one and many-to-many links; array kinds and a {@link UserRowJunction} cover the other storage shapes.
 */
export interface UserRowSupport {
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
  scope?: { column: string; value: string };
}

/** user → group → values: the junction maps a user to group keys; support rows map group keys to values. */
export interface UserRowJunction {
  schema?: string;
  table: string;
  /** Scalar column holding the user id. */
  userColumn: string;
  /** Scalar column holding the group key matched against `support.keyColumn`. */
  keyColumn: string;
}

/** Input for {@link createUserRowPolicy}. */
export interface CreateUserRowPolicyInput {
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
export type UpdateUserRowPolicyInput = { id: string } & Partial<CreateUserRowPolicyInput>;

/** A stored user row policy. */
export interface UserRowPolicy {
  id: string;
  table: { schema: string; name: string };
  targetColumn: string;
  support: {
    schema: string;
    table: string;
    userColumn: string;
    userKind: UserRowColumnKind;
    valueColumn: string;
    valueKind: UserRowColumnKind;
    keyColumn: string | null;
    scope: { column: string; value: string } | null;
  };
  junction: { schema: string; table: string; userColumn: string; keyColumn: string } | null;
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

export interface ListUserRowPoliciesFilter {
  /** Only this protected table's policies (`schema` defaults to `public`). */
  table?: UserRowTableRef;
  active?: boolean;
}

/**
 * What one user may see in one protected table after every active policy: nothing, everything, or only rows whose
 * columns hold one of the listed values (every check must pass).
 */
export type UserRowDecision =
  { kind: 'deny' } | { kind: 'allow' } | { kind: 'filter'; checks: { column: string; values: string[] }[] };

/** Data-only access to stored user row policies (no DDL). */
export interface UserRowPolicyRepository {
  createPolicy(input: CreateUserRowPolicyInput): Promise<UserRowPolicy>;
  updatePolicy(input: UpdateUserRowPolicyInput): Promise<UserRowPolicy | null>;
  deletePolicy(id: string): Promise<boolean>;
  getPolicy(id: string): Promise<UserRowPolicy | null>;
  listPolicies(filter?: ListUserRowPoliciesFilter): Promise<UserRowPolicy[]>;
  /** The decision the database function returns for this user (`null` = no identity) and protected table. */
  resolveDecision(input: { userId: string | null; table: UserRowTableRef }): Promise<UserRowDecision>;
}

/** Options for `createPgUserRowPolicyRepository`. */
export interface UserRowPolicyStoreOptions {
  /** Schema holding the policy table and functions. Defaults to `public`. */
  schema?: string;
  /** Policy storage table. Defaults to `user_row_policies`. */
  policyTable?: string;
  /** Name of the generated RLS policy, used to report `enforced`. Defaults to `zg_user_row_access`. */
  policyName?: string;
  /** Session GUC names; must match the ones the base SQL was generated with. */
  session?: RowPolicySessionConfig;
}
