import type { ExtraColumns } from '@/engine/admin-repository.js';

export interface AssignRoleInput {
  userId: string;
  roleId: string;
  orgId: string;
  departmentId?: string | null;
}

export interface RevokeRoleInput {
  userId: string;
  roleId: string;
  orgId: string;
  departmentId?: string | null;
}

export interface CopyAssignmentsInput {
  fromUserId: string;
  toUserId: string;
  /** Limit the copy to one org; omit to copy assignments across every org. */
  orgId?: string;
}

export interface SetGrantsInput {
  roleId: string;
  departmentId: string;
  moduleId: string;
  actions: string[];
  /**
   * Scope the grant to one org; omit (or `null`) for an org-less grant that
   * applies in every org. Requires `schemaMapping.grants.orgId`.
   */
  orgId?: string | null;
}

export interface RemoveGrantInput {
  roleId: string;
  departmentId: string;
  moduleId: string;
  /** Target the org-specific grant for this org; omit (or `null`) to target the org-less grant. Requires `schemaMapping.grants.orgId`. */
  orgId?: string | null;
}

export interface SetGrantActiveInput {
  roleId: string;
  departmentId: string;
  moduleId: string;
  /** Target the org-specific grant for this org; omit (or `null`) to target the org-less grant. Requires `schemaMapping.grants.orgId`. */
  orgId?: string | null;
  active: boolean;
}

export interface SetAssignmentActiveInput {
  userId: string;
  roleId: string;
  orgId: string;
  /** Match the department exactly (including null / omitted for a whole-org assignment). */
  departmentId?: string | null;
  active: boolean;
}

export interface SetUserAssignmentsActiveInput {
  userId: string;
  /** Limit the change to one org; omit to change the user's assignments in every org. */
  orgId?: string;
  active: boolean;
}

export interface AddRoleParentInput {
  childRoleId: string;
  parentRoleId: string;
}

export interface RemoveRoleParentInput {
  childRoleId: string;
  parentRoleId: string;
}

export interface UpdateRoleInput {
  /** Id of the role to update. */
  id: string;
  /** New name. Omit to leave it unchanged. */
  name?: string;
  /** New admin flag. Omit to leave it unchanged. */
  isAdmin?: boolean;
  /** Extra columns to set, validated as identifiers (same allow-list as `createRole`). */
  extraColumns?: ExtraColumns;
}

export interface UpdateDepartmentInput {
  /** Id of the department to update. */
  id: string;
  /** New name. Omit to leave it unchanged. */
  name?: string;
  /** Extra columns to set, validated as identifiers (same allow-list as `createDepartment`). */
  extraColumns?: ExtraColumns;
}
