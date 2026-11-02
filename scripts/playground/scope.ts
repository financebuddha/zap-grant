import { scopeWhere } from '@/engine/scope.js';
import type { Scope, ScopeWhereResult, TableScopeDeclaration } from '@/engine/types.js';

export interface ScopeInspectionInput {
  scope: Scope;
  decl: TableScopeDeclaration;
  alias: string;
  paramOffset: number;
}

/** Thin wrapper over `scopeWhere` for display in the playground. */
export function inspectScope(input: ScopeInspectionInput): ScopeWhereResult {
  return scopeWhere(input.scope, input.decl, input.alias, input.paramOffset);
}
