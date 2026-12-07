"use strict";Object.defineProperty(exports, "__esModule", {value: true}); function _nullishCoalesce(lhs, rhsFn) { if (lhs != null) { return lhs; } else { return rhsFn(); } }// src/shared/errors.ts
function createConfigError(field) {
  const err = new Error(`Missing or invalid config: ${field}`);
  err.name = "ConfigError";
  err.field = field;
  return err;
}
function isConfigError(err) {
  return err instanceof Error && err.name === "ConfigError";
}
function createForbiddenError(endpointKey) {
  const err = new Error(endpointKey ? `Forbidden: ${endpointKey}` : "Forbidden");
  err.name = "ForbiddenError";
  err.endpointKey = endpointKey;
  return err;
}
function isForbiddenError(err) {
  return err instanceof Error && err.name === "ForbiddenError";
}
function createDuplicateAssignmentError(assignment, cause) {
  const err = new Error(
    `Assignment already exists for user ${assignment.userId}, role ${assignment.roleId}, org ${assignment.orgId}, department ${_nullishCoalesce(assignment.departmentId, () => ( "(whole org)"))}`,
    cause !== void 0 ? { cause } : void 0
  );
  err.name = "DuplicateAssignmentError";
  err.assignment = assignment;
  err.cause = cause;
  return err;
}
function isDuplicateAssignmentError(err) {
  return err instanceof Error && err.name === "DuplicateAssignmentError";
}
function createInvalidReferenceError(field, value, cause) {
  const err = new Error(
    `Invalid reference for "${field}": ${String(value)} does not exist`,
    cause !== void 0 ? { cause } : void 0
  );
  err.name = "InvalidReferenceError";
  err.field = field;
  err.value = value;
  err.cause = cause;
  return err;
}
function isInvalidReferenceError(err) {
  return err instanceof Error && err.name === "InvalidReferenceError";
}
function createCyclicRoleInheritanceError(childRoleId, parentRoleId) {
  const err = new Error(
    `Adding role "${parentRoleId}" as a parent of role "${childRoleId}" would create a cycle`
  );
  err.name = "CyclicRoleInheritanceError";
  err.childRoleId = childRoleId;
  err.parentRoleId = parentRoleId;
  return err;
}
function isCyclicRoleInheritanceError(err) {
  return err instanceof Error && err.name === "CyclicRoleInheritanceError";
}
function createDuplicateRoleParentError(childRoleId, parentRoleId, cause) {
  const err = new Error(
    `Role "${childRoleId}" already has role "${parentRoleId}" as a parent`,
    cause !== void 0 ? { cause } : void 0
  );
  err.name = "DuplicateRoleParentError";
  err.childRoleId = childRoleId;
  err.parentRoleId = parentRoleId;
  err.cause = cause;
  return err;
}
function isDuplicateRoleParentError(err) {
  return err instanceof Error && err.name === "DuplicateRoleParentError";
}
function createDuplicateCatalogEntryError(moduleKey, fieldKey, cause) {
  const err = new Error(
    `Catalog entry already exists for module "${moduleKey}", field "${fieldKey}"`,
    cause !== void 0 ? { cause } : void 0
  );
  err.name = "DuplicateCatalogEntryError";
  err.moduleKey = moduleKey;
  err.fieldKey = fieldKey;
  err.cause = cause;
  return err;
}
function isDuplicateCatalogEntryError(err) {
  return err instanceof Error && err.name === "DuplicateCatalogEntryError";
}
function createDuplicateNameError(entity, duplicateName, cause) {
  const err = new Error(
    `A ${entity} named "${duplicateName}" already exists`,
    cause !== void 0 ? { cause } : void 0
  );
  err.name = "DuplicateNameError";
  err.entity = entity;
  err.duplicateName = duplicateName;
  err.cause = cause;
  return err;
}
function isDuplicateNameError(err) {
  return err instanceof Error && err.name === "DuplicateNameError";
}

// src/engine/schema-mapping.ts
var _fs = require('fs');
var DEFAULT_SCHEMA_MAPPING = {
  schema: "public",
  orgs: { table: "orgs", id: "id", name: "name" },
  departments: { table: "departments", id: "id", name: "name" },
  modules: { table: "modules", id: "id", key: "key" },
  roles: { table: "roles", id: "id", name: "name", isAdmin: "is_admin" },
  grants: {
    table: "grants",
    roleId: "role_id",
    departmentId: "department_id",
    moduleId: "module_id",
    actions: "actions"
  },
  assignments: {
    table: "assignments",
    userId: "user_id",
    roleId: "role_id",
    orgId: "org_id",
    departmentId: "department_id"
  },
  users: { table: "users", id: "id", email: "email", name: "name" },
  roleParents: { table: "role_parents", childRoleId: "child_role_id", parentRoleId: "parent_role_id" }
};
var ADMIN_UI_SCHEMA_MAPPING = {
  assignments: { active: "active" },
  grants: { active: "active", orgId: "org_id" }
};
var IDENTIFIER_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
function assertValidIdentifier(fieldPath, value) {
  if (typeof value !== "string" || !IDENTIFIER_PATTERN.test(value)) {
    throw createConfigError(`schemaMapping.${fieldPath} (${JSON.stringify(value)})`);
  }
}
function resolveSchemaMapping(partial = {}) {
  const resolved = {
    schema: _nullishCoalesce(partial.schema, () => ( DEFAULT_SCHEMA_MAPPING.schema)),
    orgs: { ...DEFAULT_SCHEMA_MAPPING.orgs, ...partial.orgs },
    departments: { ...DEFAULT_SCHEMA_MAPPING.departments, ...partial.departments },
    modules: { ...DEFAULT_SCHEMA_MAPPING.modules, ...partial.modules },
    roles: { ...DEFAULT_SCHEMA_MAPPING.roles, ...partial.roles },
    grants: { ...DEFAULT_SCHEMA_MAPPING.grants, ...partial.grants },
    assignments: { ...DEFAULT_SCHEMA_MAPPING.assignments, ...partial.assignments },
    users: { ...DEFAULT_SCHEMA_MAPPING.users, ...partial.users },
    roleParents: { ...DEFAULT_SCHEMA_MAPPING.roleParents, ...partial.roleParents }
  };
  assertValidIdentifier("schema", _nullishCoalesce(resolved.schema, () => ( "public")));
  for (const [tableKey, columns] of Object.entries(resolved)) {
    if (tableKey === "schema") continue;
    for (const [columnKey, value] of Object.entries(columns)) {
      if (value === void 0) continue;
      assertValidIdentifier(`${tableKey}.${columnKey}`, value);
    }
  }
  return resolved;
}
function quoteIdent(identifier) {
  return `"${identifier.replace(/"/g, '""')}"`;
}
function quoteQualified(schema, table) {
  if (!schema || schema === "public") return quoteIdent(table);
  return `${quoteIdent(schema)}.${quoteIdent(table)}`;
}
function loadSchemaMappingFromFile(path) {
  let raw;
  try {
    raw = _fs.readFileSync.call(void 0, path, "utf8");
  } catch (e) {
    throw createConfigError(`schemaMapping (file: ${path}, not found or unreadable)`);
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (e2) {
    throw createConfigError(`schemaMapping (file: ${path}, invalid JSON)`);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw createConfigError(`schemaMapping (file: ${path}, expected a JSON object)`);
  }
  return resolveSchemaMapping(parsed);
}

// src/engine/user-row-policies/sql-table.ts
var IDENTIFIER_PATTERN2 = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
var USER_ROW_BASE_POLICY = "zg_user_row_base";
var USER_ROW_ACCESS_POLICY = "zg_user_row_access";
function assertIdentifier(value, field) {
  if (typeof value !== "string" || !IDENTIFIER_PATTERN2.test(value)) throw createConfigError(field);
  return value;
}
function assertOptionalBoolean(value, fallback, field) {
  if (value === void 0) return fallback;
  if (typeof value !== "boolean") throw createConfigError(field);
  return value;
}
function generateUserRowPolicyTableSql(opts) {
  const raw = opts;
  if (raw == null) throw createConfigError("userRowPolicy.table.table");
  const schema = assertIdentifier(_nullishCoalesce(raw.schema, () => ( "public")), "userRowPolicy.table.schema");
  const table = assertIdentifier(raw.table, "userRowPolicy.table.table");
  const policySchema = assertIdentifier(_nullishCoalesce(raw.policySchema, () => ( "public")), "userRowPolicy.table.policySchema");
  const policyName = assertIdentifier(
    _nullishCoalesce(raw.policyName, () => ( USER_ROW_ACCESS_POLICY)),
    "userRowPolicy.table.policyName"
  );
  if (policyName === USER_ROW_BASE_POLICY) throw createConfigError("userRowPolicy.table.policyName");
  const includeWrites = assertOptionalBoolean(raw.includeWrites, true, "userRowPolicy.table.includeWrites");
  const standalone = assertOptionalBoolean(raw.standalone, true, "userRowPolicy.table.standalone");
  const q = quoteIdent;
  const target = `${q(schema)}.${q(table)}`;
  const fn = (name) => `${q(policySchema)}.${q(name)}`;
  const lit = (value) => `'${value.replace(/'/g, "''")}'`;
  const visible = `${fn("zg_user_row_check")}((SELECT ${fn("zg_user_row_filter")}(${lit(schema)}, ${lit(table)})), to_jsonb(${q(table)}.*))`;
  const base = standalone ? `-- Standalone: a permissive allow-all policy, so the restrictive one below decides alone.
DROP POLICY IF EXISTS ${q(USER_ROW_BASE_POLICY)} ON ${target};
CREATE POLICY ${q(USER_ROW_BASE_POLICY)} ON ${target} AS PERMISSIVE
  FOR ALL
  USING (true)
  WITH CHECK (true);
` : `-- Not standalone: the table's other permissive policies decide what may be visible; drop any earlier base policy.
DROP POLICY IF EXISTS ${q(USER_ROW_BASE_POLICY)} ON ${target};
`;
  const access = includeWrites ? `CREATE POLICY ${q(policyName)} ON ${target} AS RESTRICTIVE
  FOR ALL
  USING (${visible})
  WITH CHECK (${visible});
` : `CREATE POLICY ${q(policyName)} ON ${target} AS RESTRICTIVE
  FOR SELECT
  USING (${visible});
`;
  const sql = `-- zap-grant user row policies: enable for ${target} (review and apply manually)
-- Role separation required: ENABLE, never FORCE; owners, superusers and BYPASSRLS roles are not filtered.
ALTER TABLE ${target} ENABLE ROW LEVEL SECURITY;

${base}
-- The user row policy only ever narrows access (RESTRICTIVE); its decision is computed once per statement.
DROP POLICY IF EXISTS ${q(policyName)} ON ${target};
${access}`;
  return { sql };
}

// src/engine/row-policies/sql-defaults.ts
var DEFAULT_CORE = {
  assignments: {
    schema: "public",
    table: "assignments",
    userId: "user_id",
    roleId: "role_id",
    orgId: "org_id",
    departmentId: "department_id"
  },
  roles: { schema: "public", table: "roles", id: "id" }
};
var DEFAULT_SESSION = {
  userIdGuc: "zapgrant.user_id",
  orgIdGuc: "zapgrant.org_id"
};

// src/engine/column-policies/validation.ts
var IDENTIFIER_PATTERN3 = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
function assertPolicyIdentifier(value, label) {
  if (typeof value !== "string" || !IDENTIFIER_PATTERN3.test(value)) {
    throw createConfigError(label);
  }
  return value;
}
function assertUuidLike(value, label) {
  if (typeof value !== "string" || value.length === 0) {
    throw createConfigError(label);
  }
  return value;
}

// src/engine/user-row-policies/decision.ts
var IDENTIFIER_PATTERN4 = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
var DECISION_FIELD = "userRowPolicy.decision";
function isObject(value) {
  return value != null && typeof value === "object" && !Array.isArray(value);
}
function parseUserRowDecision(raw) {
  if (!isObject(raw)) throw createConfigError(DECISION_FIELD);
  if (raw.kind === "deny") return { kind: "deny" };
  if (raw.kind === "allow") return { kind: "allow" };
  if (raw.kind !== "filter" || !Array.isArray(raw.checks) || raw.checks.length === 0) {
    throw createConfigError(DECISION_FIELD);
  }
  const checks = raw.checks.map((check) => {
    if (!isObject(check) || typeof check.column !== "string" || !IDENTIFIER_PATTERN4.test(check.column) || !Array.isArray(check.values) || check.values.length === 0 || !check.values.every((v) => typeof v === "string")) {
      throw createConfigError(DECISION_FIELD);
    }
    return { column: check.column, values: check.values };
  });
  return { kind: "filter", checks };
}
function userRowDecisionWhere(decision, alias, paramOffset) {
  if (typeof alias !== "string" || !IDENTIFIER_PATTERN4.test(alias)) {
    throw createConfigError("userRowPolicy.where.alias");
  }
  if (!Number.isInteger(paramOffset) || paramOffset < 1) {
    throw createConfigError("userRowPolicy.where.paramOffset");
  }
  if (decision.kind === "deny") return { sql: "FALSE", params: [] };
  if (decision.kind === "allow") return { sql: "TRUE", params: [] };
  const parts = [];
  const params = [];
  decision.checks.forEach((check, i) => {
    if (!IDENTIFIER_PATTERN4.test(check.column)) throw createConfigError("userRowPolicy.where.column");
    parts.push(`${quoteIdent(alias)}.${quoteIdent(check.column)}::text = ANY($${paramOffset + i}::text[])`);
    params.push([...check.values]);
  });
  return { sql: parts.length === 1 ? parts.join("") : `(${parts.join(" AND ")})`, params };
}
































exports.createConfigError = createConfigError; exports.isConfigError = isConfigError; exports.createForbiddenError = createForbiddenError; exports.isForbiddenError = isForbiddenError; exports.createDuplicateAssignmentError = createDuplicateAssignmentError; exports.isDuplicateAssignmentError = isDuplicateAssignmentError; exports.createInvalidReferenceError = createInvalidReferenceError; exports.isInvalidReferenceError = isInvalidReferenceError; exports.createCyclicRoleInheritanceError = createCyclicRoleInheritanceError; exports.isCyclicRoleInheritanceError = isCyclicRoleInheritanceError; exports.createDuplicateRoleParentError = createDuplicateRoleParentError; exports.isDuplicateRoleParentError = isDuplicateRoleParentError; exports.createDuplicateCatalogEntryError = createDuplicateCatalogEntryError; exports.isDuplicateCatalogEntryError = isDuplicateCatalogEntryError; exports.createDuplicateNameError = createDuplicateNameError; exports.isDuplicateNameError = isDuplicateNameError; exports.DEFAULT_SCHEMA_MAPPING = DEFAULT_SCHEMA_MAPPING; exports.ADMIN_UI_SCHEMA_MAPPING = ADMIN_UI_SCHEMA_MAPPING; exports.resolveSchemaMapping = resolveSchemaMapping; exports.quoteIdent = quoteIdent; exports.quoteQualified = quoteQualified; exports.loadSchemaMappingFromFile = loadSchemaMappingFromFile; exports.DEFAULT_CORE = DEFAULT_CORE; exports.DEFAULT_SESSION = DEFAULT_SESSION; exports.assertPolicyIdentifier = assertPolicyIdentifier; exports.assertUuidLike = assertUuidLike; exports.USER_ROW_ACCESS_POLICY = USER_ROW_ACCESS_POLICY; exports.generateUserRowPolicyTableSql = generateUserRowPolicyTableSql; exports.parseUserRowDecision = parseUserRowDecision; exports.userRowDecisionWhere = userRowDecisionWhere;
//# sourceMappingURL=chunk-VMHEGOF3.cjs.map