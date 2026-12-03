import type {
  CreateUserRowPolicyInput,
  ListUserRowPoliciesFilter,
  UpdateUserRowPolicyInput,
  UserRowPolicy,
  UserRowPolicyRepository,
} from '@/engine/user-row-policies/policy-types.js';

/**
 * Creates a user row policy (data only, no DDL). The policy filters nothing until its protected table's setup SQL
 * (`generateUserRowPolicyTableSql`) is applied; the result reports that as `enforced`.
 *
 * @param repository e.g. `createPgUserRowPolicyRepository(pool)`.
 * @param input protected table, target column, support table/columns, optional junction/scope, modes, bypass roles.
 * @returns the stored policy.
 * @throws {ConfigError} for an invalid name, mode, kind, role id, unsupported column type or a recursive setup.
 * @throws {InvalidReferenceError} for a missing table/column or a declared kind that does not match the column.
 * @example
 * await createUserRowPolicy(repo, {
 *   table: { schema: 'mis_ingestion', name: 'processing_email' },
 *   targetColumn: 'lender_code',
 *   support: { schema: 'mis_ingestion', table: 'mis_lender_assignments', userColumn: 'user_id', valueColumn: 'lender_code' },
 *   whenNoRecord: 'allow',
 * });
 */
export async function createUserRowPolicy(
  repository: UserRowPolicyRepository,
  input: CreateUserRowPolicyInput
): Promise<UserRowPolicy> {
  return repository.createPolicy(input);
}

/**
 * Updates a user row policy: omitted fields keep their value, given nested objects replace the stored ones whole,
 * `junction: null` removes the junction; the merged policy is validated again in full.
 *
 * @returns the updated policy, or `null` when no policy has that id.
 * @throws {ConfigError} / {InvalidReferenceError} as {@link createUserRowPolicy}.
 * @example
 * await updateUserRowPolicy(repo, { id, whenNoRecord: 'deny', active: false });
 */
export async function updateUserRowPolicy(
  repository: UserRowPolicyRepository,
  input: UpdateUserRowPolicyInput
): Promise<UserRowPolicy | null> {
  return repository.updatePolicy(input);
}

/**
 * Deletes a user row policy (the support table is never touched).
 *
 * @returns `true` if it existed.
 * @example
 * await deleteUserRowPolicy(repo, id);
 */
export async function deleteUserRowPolicy(repository: UserRowPolicyRepository, id: string): Promise<boolean> {
  return repository.deletePolicy(id);
}

/**
 * Gets one user row policy.
 *
 * @returns the policy, or `null` when no policy has that id.
 * @example
 * const policy = await getUserRowPolicy(repo, id);
 */
export async function getUserRowPolicy(
  repository: UserRowPolicyRepository,
  id: string
): Promise<UserRowPolicy | null> {
  return repository.getPolicy(id);
}

/**
 * Lists user row policies, optionally for one protected table and/or by active state.
 *
 * @returns policies ordered by protected table, then creation time.
 * @throws {ConfigError} if the filter's table names are not plain identifiers.
 * @example
 * const policies = await listUserRowPolicies(repo, { table: { schema: 'mis_ingestion', name: 'processing_email' } });
 */
export async function listUserRowPolicies(
  repository: UserRowPolicyRepository,
  filter?: ListUserRowPoliciesFilter
): Promise<UserRowPolicy[]> {
  return repository.listPolicies(filter);
}
