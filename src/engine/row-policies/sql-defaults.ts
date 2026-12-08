import type { RowPolicyCoreMapping, RowPolicySessionConfig } from '@/engine/row-policies/types.js';

export const DEFAULT_CORE: RowPolicyCoreMapping = {
  assignments: {
    schema: 'public',
    table: 'assignments',
    userId: 'user_id',
    roleId: 'role_id',
    orgId: 'org_id',
    departmentId: 'department_id',
  },
  roles: { schema: 'public', table: 'roles', id: 'id' },
};

export const DEFAULT_SESSION: Required<RowPolicySessionConfig> = {
  userIdGuc: 'zapgrant.user_id',
  orgIdGuc: 'zapgrant.org_id',
};
