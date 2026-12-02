import type {
  CreateRowPolicyInput,
  ListRowPoliciesFilter,
  RowPolicy,
  RowPolicyRepository,
  UpdateRowPolicyInput,
} from '@/engine/row-policies/policy-types.js';

/** Creates a row-level policy (data-only, no DDL). */
export async function createRowPolicy(
  repository: RowPolicyRepository,
  input: CreateRowPolicyInput
): Promise<RowPolicy> {
  return repository.createPolicy(input);
}

/** Updates a row-level policy by id (data-only, no DDL). Returns null if not found. */
export async function updateRowPolicy(
  repository: RowPolicyRepository,
  input: UpdateRowPolicyInput
): Promise<RowPolicy | null> {
  return repository.updatePolicy(input);
}

/** Deletes a row-level policy by id (data-only, no DDL). Returns true if deleted. */
export async function deleteRowPolicy(repository: RowPolicyRepository, id: string): Promise<boolean> {
  return repository.deletePolicy(id);
}

/** Lists row-level policies, optionally filtered. */
export async function listRowPolicies(
  repository: RowPolicyRepository,
  filter?: ListRowPoliciesFilter
): Promise<RowPolicy[]> {
  return repository.listPolicies(filter);
}

/** Gets a single row-level policy by id. */
export async function getRowPolicy(repository: RowPolicyRepository, id: string): Promise<RowPolicy | null> {
  return repository.getPolicy(id);
}
