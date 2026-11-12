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
}

export interface AddRoleParentInput {
  childRoleId: string;
  parentRoleId: string;
}

export interface RemoveRoleParentInput {
  childRoleId: string;
  parentRoleId: string;
}
