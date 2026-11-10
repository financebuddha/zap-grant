import type {
  ColumnPolicy,
  ColumnPolicyRepository,
  CreateColumnPolicyInput,
  ListColumnPoliciesFilter,
  UpdateColumnPolicyInput,
} from '@/engine/column-policies/policy-types.js';

/** Creates a column-level masking permission (data-only, no DDL). */
export async function createColumnPolicy(
  repository: ColumnPolicyRepository,
  input: CreateColumnPolicyInput
): Promise<ColumnPolicy> {
  return repository.createPolicy(input);
}

/** Updates a column policy by id (data-only, no DDL). Returns null if not found. */
export async function updateColumnPolicy(
  repository: ColumnPolicyRepository,
  input: UpdateColumnPolicyInput
): Promise<ColumnPolicy | null> {
  return repository.updatePolicy(input);
}

/** Deletes a column policy by id (data-only, no DDL). Returns true if deleted. */
export async function deleteColumnPolicy(repository: ColumnPolicyRepository, id: string): Promise<boolean> {
  return repository.deletePolicy(id);
}

/** Lists column policies, optionally filtered. */
export async function listColumnPolicies(
  repository: ColumnPolicyRepository,
  filter?: ListColumnPoliciesFilter
): Promise<ColumnPolicy[]> {
  return repository.listPolicies(filter);
}

/** Gets a single column policy by id. */
export async function getColumnPolicy(
  repository: ColumnPolicyRepository,
  id: string
): Promise<ColumnPolicy | null> {
  return repository.getPolicy(id);
}
