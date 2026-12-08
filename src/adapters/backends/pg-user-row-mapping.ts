import type { StoredKind } from '@/adapters/backends/pg-user-row-introspection.js';
import type { NormalizedUserRowPolicy } from '@/engine/user-row-policies/validation.js';
import type { UserRowPolicy } from '@/engine/user-row-policies/policy-types.js';

/** One row of the policy table as read by the repository (plus the computed `enforced`). */
export interface PolicyRow {
  id: string;
  table_schema: string;
  table_name: string;
  target_column: string;
  support_schema: string;
  support_table: string;
  support_user_column: string;
  support_user_kind: StoredKind;
  support_value_column: string;
  support_value_kind: StoredKind;
  support_key_column: string | null;
  scope_column: string | null;
  scope_value: string | null;
  junction_schema: string | null;
  junction_table: string | null;
  junction_user_column: string | null;
  junction_key_column: string | null;
  when_no_record: 'deny' | 'allow';
  when_no_identity: 'deny' | 'allow';
  bypass_role_ids: string[];
  active: boolean;
  enforced: boolean;
  created_at: Date;
  updated_at: Date;
  created_by: string | null;
  updated_by: string | null;
}

const publicKind = (k: StoredKind): 'scalar' | 'array' => (k === 'scalar' ? 'scalar' : 'array');

export function toNormalized(r: PolicyRow): NormalizedUserRowPolicy {
  return {
    table: { schema: r.table_schema, name: r.table_name },
    targetColumn: r.target_column,
    support: {
      schema: r.support_schema,
      table: r.support_table,
      userColumn: r.support_user_column,
      userKind: publicKind(r.support_user_kind),
      valueColumn: r.support_value_column,
      valueKind: publicKind(r.support_value_kind),
      keyColumn: r.support_key_column,
      scope:
        r.scope_column !== null && r.scope_value !== null
          ? { column: r.scope_column, value: r.scope_value }
          : null,
    },
    junction:
      r.junction_table !== null &&
      r.junction_schema !== null &&
      r.junction_user_column !== null &&
      r.junction_key_column !== null
        ? {
            schema: r.junction_schema,
            table: r.junction_table,
            userColumn: r.junction_user_column,
            keyColumn: r.junction_key_column,
          }
        : null,
    whenNoRecord: r.when_no_record,
    whenNoIdentity: r.when_no_identity,
    bypassRoleIds: r.bypass_role_ids,
    active: r.active,
  };
}

export function toPolicy(r: PolicyRow): UserRowPolicy {
  return {
    id: r.id,
    ...toNormalized(r),
    enforced: r.enforced,
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
    createdBy: r.created_by,
    updatedBy: r.updated_by,
  };
}

/** Column values to write for a validated policy with resolved kinds, in WRITE_COLUMNS order. */
export function writeValues(
  p: NormalizedUserRowPolicy,
  kinds: { userKind: StoredKind; valueKind: StoredKind }
): unknown[] {
  return [
    p.table.schema,
    p.table.name,
    p.targetColumn,
    p.support.schema,
    p.support.table,
    p.support.userColumn,
    kinds.userKind,
    p.support.valueColumn,
    kinds.valueKind,
    p.support.keyColumn,
    p.support.scope?.column ?? null,
    p.support.scope?.value ?? null,
    p.junction?.schema ?? null,
    p.junction?.table ?? null,
    p.junction?.userColumn ?? null,
    p.junction?.keyColumn ?? null,
    p.whenNoRecord,
    p.whenNoIdentity,
    p.bypassRoleIds,
    p.active,
  ];
}

export const WRITE_COLUMNS = [
  'table_schema',
  'table_name',
  'target_column',
  'support_schema',
  'support_table',
  'support_user_column',
  'support_user_kind',
  'support_value_column',
  'support_value_kind',
  'support_key_column',
  'scope_column',
  'scope_value',
  'junction_schema',
  'junction_table',
  'junction_user_column',
  'junction_key_column',
  'when_no_record',
  'when_no_identity',
  'bypass_role_ids',
  'active',
];
