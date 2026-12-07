"use strict";Object.defineProperty(exports, "__esModule", {value: true}); function _nullishCoalesce(lhs, rhsFn) { if (lhs != null) { return lhs; } else { return rhsFn(); } } function _optionalChain(ops) { let lastAccessLHS = undefined; let value = ops[0]; let i = 1; while (i < ops.length) { const op = ops[i]; const fn = ops[i + 1]; i += 2; if ((op === 'optionalAccess' || op === 'optionalCall') && value == null) { return undefined; } if (op === 'access' || op === 'optionalAccess') { lastAccessLHS = value; value = fn(value); } else if (op === 'call' || op === 'optionalCall') { value = fn((...args) => value.call(lastAccessLHS, ...args)); lastAccessLHS = undefined; } } return value; }



























var _chunkVMHEGOF3cjs = require('./chunk-VMHEGOF3.cjs');

// src/shared/types.ts
var noopLogger = {
  debug() {
  },
  warn() {
  },
  error() {
  }
};

// src/engine/admin-repository.ts
var AUDIT_COLUMNS = ["created_at", "updated_at", "created_by", "updated_by"];

// src/engine/check.ts
async function check(repository, input) {
  const rows = await repository.findCheckRows(input.userId, input.orgId, input.module, input.action);
  if (rows.length === 0) {
    return { allowed: false };
  }
  const wholeOrg = rows.some((row) => row.departmentId === null && row.isAdmin);
  const departmentIds = Array.from(
    new Set(
      rows.filter((row) => row.departmentId !== null).map((row) => row.departmentId)
    )
  );
  const scope = { orgId: input.orgId, wholeOrg, departmentIds };
  return { allowed: true, scope };
}

// src/engine/explain.ts
async function explain(repository, input) {
  const moduleExists = await repository.moduleExists(input.module);
  if (!moduleExists) {
    return { allowed: false, reason: "unknown_module" };
  }
  const rows = await repository.findExplainRows(input.userId, input.orgId, input.module);
  if (rows.length === 0) {
    return { allowed: false, reason: "no_assignment_in_org" };
  }
  const matching = rows.filter(
    (row) => row.isAdmin && row.departmentId === null || (_nullishCoalesce(_optionalChain([row, 'access', _ => _.actions, 'optionalAccess', _2 => _2.includes, 'call', _3 => _3(input.action)]), () => ( false)))
  );
  if (matching.length > 0) {
    const wholeOrg = matching.some((row) => row.departmentId === null && row.isAdmin);
    const departmentIds = Array.from(
      new Set(
        matching.filter((row) => row.departmentId !== null).map((row) => row.departmentId)
      )
    );
    const scope = { orgId: input.orgId, wholeOrg, departmentIds };
    return { allowed: true, scope };
  }
  const hasGrant = rows.some((row) => row.actions !== null);
  return { allowed: false, reason: hasGrant ? "action_not_granted" : "no_grant_for_role_department" };
}

// src/engine/scope.ts
function scopeWhere(scope, decl, alias, paramOffset) {
  assertSupportedDeclaration(decl);
  if (!isIdentifier(alias)) throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, "scopeWhere.alias");
  if (!Number.isInteger(paramOffset) || paramOffset < 1) throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, "scopeWhere.paramOffset");
  if (decl.org === void 0) {
    return { sql: "TRUE", params: [] };
  }
  let offset = paramOffset;
  const params = [];
  const orgCond = `${alias}.${decl.org} = $${offset}`;
  params.push(scope.orgId);
  offset += 1;
  if (decl.department === void 0) {
    return { sql: `(${orgCond})`, params };
  }
  if (scope.wholeOrg) {
    return { sql: `(${orgCond})`, params };
  }
  const deptCond = `${alias}.${decl.department} = ANY($${offset})`;
  params.push(scope.departmentIds);
  const deptClause = decl.nullDepartmentIsShared ? `(${deptCond} OR ${alias}.${decl.department} IS NULL)` : `(${deptCond})`;
  return { sql: `(${orgCond} AND ${deptClause})`, params };
}
var IDENTIFIER_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
function isIdentifier(value) {
  return typeof value === "string" && IDENTIFIER_PATTERN.test(value);
}
function assertSupportedDeclaration(decl) {
  const { org, department, nullDepartmentIsShared } = decl;
  if (org === void 0) {
    if (department !== void 0 || nullDepartmentIsShared !== void 0) {
      throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, "scopeWhere.decl.org");
    }
    return;
  }
  if (!isIdentifier(org)) {
    throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, "scopeWhere.decl.org");
  }
  if (department !== void 0 && !isIdentifier(department)) {
    throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, "scopeWhere.decl.department");
  }
  if (nullDepartmentIsShared !== void 0 && typeof nullDepartmentIsShared !== "boolean") {
    throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, "scopeWhere.decl.nullDepartmentIsShared");
  }
}

// src/enforce/enforce.ts
function enforce(accessMap, publicFields, repository, opts = {}) {
  const logger = _nullishCoalesce(opts.logger, () => ( noopLogger));
  const publicSet = new Set(publicFields);
  const map = new Map(Object.entries(accessMap));
  return async (endpointKey, ctx) => {
    if (publicSet.has(endpointKey)) {
      logger.debug("enforce: public endpoint, no check run", { endpointKey });
      return null;
    }
    const mapped = map.get(endpointKey);
    if (!mapped) {
      logger.warn("enforce: endpoint not in accessMap or publicFields, denying", { endpointKey });
      throw _chunkVMHEGOF3cjs.createForbiddenError.call(void 0, endpointKey);
    }
    const [module, action] = mapped;
    const result = await check(repository, { userId: ctx.userId, orgId: ctx.orgId, module, action });
    if (!result.allowed) {
      logger.debug("enforce: denied", { endpointKey, module, action });
      throw _chunkVMHEGOF3cjs.createForbiddenError.call(void 0, endpointKey);
    }
    logger.debug("enforce: allowed", { endpointKey, module, action });
    return result.scope;
  };
}

// src/admin/admin.ts
async function assignRole(repository, input) {
  await repository.assignRole(input);
}
async function revokeRole(repository, input) {
  return repository.revokeRole(input);
}
async function copyAssignments(repository, input) {
  await repository.copyAssignments(input);
}
async function setGrants(repository, input) {
  await repository.setGrants(input);
}
async function removeGrant(repository, input) {
  return repository.removeGrant(input);
}
async function setAssignmentActive(repository, input) {
  return repository.setAssignmentActive(input);
}
async function setUserAssignmentsActive(repository, input) {
  return repository.setUserAssignmentsActive(input);
}
async function setGrantActive(repository, input) {
  return repository.setGrantActive(input);
}
async function syncUsers(admin, users) {
  const results = [];
  for (const u of users) {
    results.push(await admin.upsertUser(u.id, u.email, u.name));
  }
  return results;
}
async function addRoleParent(admin, input) {
  await admin.addRoleParent(input);
}
async function removeRoleParent(admin, input) {
  return admin.removeRoleParent(input);
}
async function listRoleParents(admin, roleId) {
  return admin.listRoleParents(roleId);
}
async function listRoleAncestors(admin, roleId) {
  return admin.listRoleAncestors(roleId);
}
async function updateRole(admin, input) {
  return admin.updateRole(input);
}
async function updateDepartment(admin, input) {
  return admin.updateDepartment(input);
}

// src/engine/row-policies/sql.ts
var IDENTIFIER_PATTERN2 = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
function assertIdentifier(value, label) {
  if (!IDENTIFIER_PATTERN2.test(value)) {
    throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, label);
  }
  return value;
}
function quoteIdent2(identifier) {
  return `"${identifier.replace(/"/g, '""')}"`;
}
function quoteLiteral(value) {
  return `'${value.replace(/'/g, "''")}'`;
}
function resolveBaseOptions(opts = {}) {
  const schema = assertIdentifier(_nullishCoalesce(opts.schema, () => ( "public")), "rowPolicy.base.schema");
  const policyTable = assertIdentifier(_nullishCoalesce(opts.policyTable, () => ( "row_policies")), "rowPolicy.base.policyTable");
  const core = _nullishCoalesce(opts.core, () => ( _chunkVMHEGOF3cjs.DEFAULT_CORE));
  const assignments = {
    schema: assertIdentifier(_nullishCoalesce(core.assignments.schema, () => ( "public")), "rowPolicy.core.assignments.schema"),
    table: assertIdentifier(core.assignments.table, "rowPolicy.core.assignments.table"),
    userId: assertIdentifier(core.assignments.userId, "rowPolicy.core.assignments.userId"),
    roleId: assertIdentifier(core.assignments.roleId, "rowPolicy.core.assignments.roleId"),
    orgId: assertIdentifier(core.assignments.orgId, "rowPolicy.core.assignments.orgId"),
    departmentId: assertIdentifier(core.assignments.departmentId, "rowPolicy.core.assignments.departmentId"),
    // Optional: only validated and emitted when the mapping carries it.
    active: core.assignments.active === void 0 ? void 0 : assertIdentifier(core.assignments.active, "rowPolicy.core.assignments.active")
  };
  const roles = {
    schema: assertIdentifier(_nullishCoalesce(core.roles.schema, () => ( "public")), "rowPolicy.core.roles.schema"),
    table: assertIdentifier(core.roles.table, "rowPolicy.core.roles.table"),
    id: assertIdentifier(core.roles.id, "rowPolicy.core.roles.id")
  };
  return { schema, policyTable, core: { assignments, roles } };
}
function resolveSession(opts) {
  const session = { ..._chunkVMHEGOF3cjs.DEFAULT_SESSION, ...opts };
  const gucPattern = /^[a-zA-Z_][a-zA-Z0-9_]*(\.[a-zA-Z_][a-zA-Z0-9_]*)*$/;
  if (!gucPattern.test(session.userIdGuc)) throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, "rowPolicy.session.userIdGuc");
  if (!gucPattern.test(session.orgIdGuc)) throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, "rowPolicy.session.orgIdGuc");
  return session;
}
function buildCurrentCallerIdFunctionSql(schema, session) {
  const q = quoteIdent2;
  const l = quoteLiteral;
  return `CREATE OR REPLACE FUNCTION ${q(schema)}.${q("zg_current_caller_id")}() RETURNS uuid
LANGUAGE sql
STABLE
AS $fn$
  SELECT CASE
    WHEN current_setting(${l(session.userIdGuc)}, true) ~* '^[0-9a-f-]{36}$'
    THEN current_setting(${l(session.userIdGuc)}, true)::uuid
  END;
$fn$;
`;
}
function buildSetAuditColumnsFunctionSql(schema) {
  const q = quoteIdent2;
  return `CREATE OR REPLACE FUNCTION ${q(schema)}.${q("zg_set_audit_columns")}() RETURNS trigger
LANGUAGE plpgsql
AS $fn$
BEGIN
  NEW.created_at := OLD.created_at;
  NEW.created_by := OLD.created_by;
  NEW.updated_at := now();
  NEW.updated_by := ${q(schema)}.${q("zg_current_caller_id")}();
  RETURN NEW;
END;
$fn$;
`;
}
function buildAuditColumnsAndTriggerSql(schema, table) {
  const q = quoteIdent2;
  const qualifiedTable = `${q(schema)}.${q(table)}`;
  return `ALTER TABLE ${qualifiedTable} ADD COLUMN IF NOT EXISTS "created_at" timestamptz NOT NULL DEFAULT now();
ALTER TABLE ${qualifiedTable} ADD COLUMN IF NOT EXISTS "updated_at" timestamptz NOT NULL DEFAULT now();
ALTER TABLE ${qualifiedTable} ADD COLUMN IF NOT EXISTS "created_by" uuid DEFAULT ${q(schema)}.${q("zg_current_caller_id")}();
ALTER TABLE ${qualifiedTable} ADD COLUMN IF NOT EXISTS "updated_by" uuid DEFAULT ${q(schema)}.${q("zg_current_caller_id")}();

DROP TRIGGER IF EXISTS ${q("zg_audit_columns")} ON ${qualifiedTable};
CREATE TRIGGER ${q("zg_audit_columns")}
  BEFORE UPDATE ON ${qualifiedTable}
  FOR EACH ROW EXECUTE FUNCTION ${q(schema)}.${q("zg_set_audit_columns")}();
`;
}
function generateRowPolicyBaseSql(opts = {}) {
  const { schema, policyTable, core } = resolveBaseOptions(opts);
  const session = resolveSession(opts.session);
  const q = quoteIdent2;
  const l = quoteLiteral;
  const qualifiedTable = `${q(schema)}.${q(policyTable)}`;
  const a = core.assignments;
  const qualifiedAssignments = `${q(a.schema)}.${q(a.table)}`;
  const sql = `-- zap-grant row-level policies: shared/base objects (review and apply manually)
CREATE TABLE IF NOT EXISTS ${qualifiedTable} (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  table_name text NOT NULL,
  role_id uuid NOT NULL,
  org_id uuid NULL,
  department_id uuid NULL,
  constraints jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS ${q(`${policyTable}_table_role_idx`)}
  ON ${qualifiedTable} (table_name, role_id);

-- Returns true if a row (as jsonb) is visible to the current session identity
-- for the given target table, based on stored policy rows. Fails closed.
-- Security/privileges: runs as INVOKER by default; callers evaluating RLS must be able to
-- read the policy table and core assignment/role data referenced here. Review/grant the
-- minimum required privileges and ensure the app role cannot bypass RLS or base-table access.
CREATE OR REPLACE FUNCTION ${q(schema)}.${q("zg_row_visible")}(
  target_table text,
  row_data jsonb
) RETURNS boolean
LANGUAGE sql
STABLE
AS $fn$
  WITH ctx AS (
    SELECT
      NULLIF(current_setting(${l(session.userIdGuc)}, true), '') AS user_id_text,
      NULLIF(current_setting(${l(session.orgIdGuc)}, true), '') AS org_id_text
  ),
  ctx_uuid AS (
    SELECT
      CASE WHEN user_id_text ~* '^[0-9a-f-]{36}$' THEN user_id_text::uuid END AS user_id,
      CASE WHEN org_id_text ~* '^[0-9a-f-]{36}$' THEN org_id_text::uuid END AS org_id
    FROM ctx
  ),
  matching AS (
    SELECT p.constraints
    FROM ${qualifiedTable} p
    JOIN ctx_uuid c ON c.user_id IS NOT NULL AND c.org_id IS NOT NULL
    WHERE p.table_name = target_table
      AND (p.org_id IS NULL OR p.org_id = c.org_id)
      AND EXISTS (
        SELECT 1
        FROM ${qualifiedAssignments} a
        WHERE a.${q(a.userId)} = c.user_id
          AND a.${q(a.orgId)} = c.org_id
          AND a.${q(a.roleId)} = p.role_id
          AND (p.department_id IS NULL OR a.${q(a.departmentId)} = p.department_id)${a.active ? `
          AND a.${q(a.active)}` : ""}
      )
  )
  SELECT EXISTS (
    SELECT 1
    FROM matching m
    WHERE NOT EXISTS (
      -- for each constrained column, row value must be in allowed values
      SELECT 1
      FROM jsonb_each(m.constraints) AS c(col, allowed)
      -- A constraint on a column the row does not have is a violation, never skipped:
      -- without the key test and COALESCE, (row_data -> c.col) is NULL and the whole
      -- NOT (...) is NULL, which this WHERE would read as "no violation" (fail-open).
      WHERE NOT COALESCE(
        jsonb_typeof(allowed) = 'array'
        AND row_data ? c.col
        AND (row_data -> c.col) IN (
          SELECT value FROM jsonb_array_elements(allowed) AS value
        ),
        false
      )
    )
  );
$fn$;

-- Created/updated metadata (specs/audit-metadata/): same two shared functions
-- generateColumnPolicyBaseSql also emits (idempotent CREATE OR REPLACE, so
-- applying either or both generators' output, in either order, always leaves
-- exactly one correct copy of each) plus the audit columns/trigger for this
-- generator's own policy table.
${buildCurrentCallerIdFunctionSql(schema, session)}
${buildSetAuditColumnsFunctionSql(schema)}
${buildAuditColumnsAndTriggerSql(schema, policyTable)}`;
  return { sql };
}
function generateRowPolicyTableSql(opts) {
  const rawOpts = opts;
  if (rawOpts == null || typeof rawOpts.table !== "string") {
    throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, "rowPolicy.table.table");
  }
  const schema = assertIdentifier(_nullishCoalesce(rawOpts.schema, () => ( "public")), "rowPolicy.table.schema");
  const table = assertIdentifier(rawOpts.table, "rowPolicy.table.table");
  const policySchema = assertIdentifier(_nullishCoalesce(rawOpts.policySchema, () => ( "public")), "rowPolicy.table.policySchema");
  assertIdentifier(_nullishCoalesce(rawOpts.policyTable, () => ( "row_policies")), "rowPolicy.table.policyTable");
  const policyName = assertIdentifier(_nullishCoalesce(rawOpts.policyName, () => ( "zg_row_access")), "rowPolicy.table.policyName");
  resolveSession(rawOpts.session);
  const q = quoteIdent2;
  const l = quoteLiteral;
  const qualifiedTarget = `${q(schema)}.${q(table)}`;
  const qualifiedFn = `${q(policySchema)}.${q("zg_row_visible")}`;
  const sql = `-- zap-grant row-level policies: enable RLS for ${qualifiedTarget} (review and apply manually)
-- Role separation required: this uses ENABLE, not FORCE \u2014 see this function's
-- TSDoc for why your app's connection must use a dedicated, non-owner role.
ALTER TABLE ${qualifiedTarget} ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ${q(policyName)} ON ${qualifiedTarget};
CREATE POLICY ${q(policyName)} ON ${qualifiedTarget}
  FOR ALL
  USING (${qualifiedFn}(${l(table)}, to_jsonb(${q(table)}.*)))
  WITH CHECK (${qualifiedFn}(${l(table)}, to_jsonb(${q(table)}.*)));
`;
  return { sql };
}

// src/engine/row-policies/admin.ts
async function createRowPolicy(repository, input) {
  return repository.createPolicy(input);
}
async function updateRowPolicy(repository, input) {
  return repository.updatePolicy(input);
}
async function deleteRowPolicy(repository, id) {
  return repository.deletePolicy(id);
}
async function listRowPolicies(repository, filter) {
  return repository.listPolicies(filter);
}
async function getRowPolicy(repository, id) {
  return repository.getPolicy(id);
}

// src/engine/row-policies/session.ts
function resolveSession2(opts) {
  const session = { ..._chunkVMHEGOF3cjs.DEFAULT_SESSION, ...opts };
  const gucPattern = /^[a-zA-Z_][a-zA-Z0-9_]*(\.[a-zA-Z_][a-zA-Z0-9_]*)*$/;
  if (!gucPattern.test(session.userIdGuc)) throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, "rowPolicy.session.userIdGuc");
  if (!gucPattern.test(session.orgIdGuc)) throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, "rowPolicy.session.orgIdGuc");
  return session;
}
function assertNonEmpty(value, name) {
  if (typeof value !== "string" || value.length === 0) throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, name);
}
function assertCallerIdentity(identity) {
  const value = identity;
  if (value == null) throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, "rowPolicy.identity.userId");
  assertNonEmpty(value.userId, "rowPolicy.identity.userId");
  if (value.orgId !== void 0) assertNonEmpty(value.orgId, "rowPolicy.identity.orgId");
}
function assertIdentity(identity) {
  const value = identity;
  if (value == null) throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, "rowPolicy.identity.userId");
  assertNonEmpty(value.userId, "rowPolicy.identity.userId");
  assertNonEmpty(value.orgId, "rowPolicy.identity.orgId");
}
async function setRowPolicyIdentity(db, identity, opts) {
  if (typeof db.query !== "function") {
    throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, "rowPolicy.db");
  }
  assertIdentity(identity);
  await writeIdentity(db, identity, opts);
}
async function setCallerIdentity(db, identity, opts) {
  if (typeof db.query !== "function") {
    throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, "rowPolicy.db");
  }
  assertCallerIdentity(identity);
  await writeIdentity(db, identity, opts);
}
async function writeIdentity(db, identity, opts) {
  const session = resolveSession2(_optionalChain([opts, 'optionalAccess', _4 => _4.session]));
  await db.query("SELECT set_config($1, $2, true), set_config($3, $4, true)", [
    session.userIdGuc,
    identity.userId,
    session.orgIdGuc,
    // An empty value reads as "no organization" (the identity functions ignore non-uuid text), and also
    // clears an organization left by an earlier call in the same transaction.
    _nullishCoalesce(identity.orgId, () => ( ""))
  ]);
}
async function runIdentityTransaction(pool, bind, work) {
  if (typeof pool.connect !== "function") {
    throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, "rowPolicy.pool");
  }
  const client = await pool.connect();
  let broken;
  try {
    await client.query("BEGIN");
    await bind(client);
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      broken = rollbackErr instanceof Error ? rollbackErr : new Error(String(rollbackErr));
    }
    throw err;
  } finally {
    client.release(broken);
  }
}
async function withRowPolicyIdentity(pool, identity, work, opts) {
  if (typeof pool.connect !== "function") {
    throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, "rowPolicy.pool");
  }
  assertIdentity(identity);
  return runIdentityTransaction(pool, (client) => setRowPolicyIdentity(client, identity, opts), work);
}
async function withCallerTransaction(pool, identity, work, opts) {
  if (typeof pool.connect !== "function") {
    throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, "rowPolicy.pool");
  }
  assertCallerIdentity(identity);
  return runIdentityTransaction(pool, (client) => setCallerIdentity(client, identity, opts), work);
}

// src/engine/row-policies/async-pool.ts
var _async_hooks = require('async_hooks');
var identityStorage = new (0, _async_hooks.AsyncLocalStorage)();
async function withCallerIdentity(identity, fn) {
  assertCallerIdentity(identity);
  return identityStorage.run(identity, fn);
}
async function runWithIdentity(pool, identity, textOrConfig, values, session) {
  return withCallerTransaction(
    pool,
    identity,
    (client) => typeof textOrConfig === "string" ? client.query(textOrConfig, values) : client.query(textOrConfig),
    { session }
  );
}
function createIdentityAwarePool(pool, opts = {}) {
  const originalQuery = pool.query.bind(pool);
  function wrappedQuery(textOrConfig, values) {
    if (typeof values === "function") {
      throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, "rowPolicy.identityAwarePool.callbackStyleQueryNotSupported");
    }
    const identity = identityStorage.getStore();
    if (!identity) {
      return originalQuery(textOrConfig, values);
    }
    return runWithIdentity(pool, identity, textOrConfig, values, opts.session);
  }
  const handler = {
    get(target, prop) {
      if (prop === "query") return wrappedQuery;
      const value = Reflect.get(target, prop, target);
      if (typeof value === "function") {
        return value.bind(target);
      }
      return value;
    }
  };
  return new Proxy(pool, handler);
}

// src/engine/row-policies/schema-mapping-bridge.ts
function toRowPolicyCoreMapping(mapping, opts = {}) {
  const schema = _nullishCoalesce(opts.schema, () => ( mapping.schema));
  return {
    assignments: {
      schema,
      table: mapping.assignments.table,
      userId: mapping.assignments.userId,
      roleId: mapping.assignments.roleId,
      orgId: mapping.assignments.orgId,
      departmentId: mapping.assignments.departmentId,
      // Only forwarded when mapped, so unmapped consumers get unchanged SQL.
      ...mapping.assignments.active !== void 0 ? { active: mapping.assignments.active } : {}
    },
    roles: {
      schema,
      table: mapping.roles.table,
      id: mapping.roles.id
    }
  };
}

// src/engine/column-policies/sql.ts
var IDENTIFIER_PATTERN3 = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
function assertIdentifier2(value, label) {
  if (!IDENTIFIER_PATTERN3.test(value)) {
    throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, label);
  }
  return value;
}
function quoteIdent3(identifier) {
  return `"${identifier.replace(/"/g, '""')}"`;
}
function quoteLiteral2(value) {
  return `'${value.replace(/'/g, "''")}'`;
}
function resolveSession3(opts) {
  const session = { ..._chunkVMHEGOF3cjs.DEFAULT_SESSION, ...opts };
  const gucPattern = /^[a-zA-Z_][a-zA-Z0-9_]*(\.[a-zA-Z_][a-zA-Z0-9_]*)*$/;
  if (!gucPattern.test(session.userIdGuc)) throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, "columnPolicy.session.userIdGuc");
  if (!gucPattern.test(session.orgIdGuc)) throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, "columnPolicy.session.orgIdGuc");
  return session;
}
function resolveBaseOptions2(opts = {}) {
  const schema = assertIdentifier2(
    _nullishCoalesce(_nullishCoalesce(opts.schema, () => ( _optionalChain([opts, 'access', _5 => _5.location, 'optionalAccess', _6 => _6.schema]))), () => ( "public")),
    "columnPolicy.base.schema"
  );
  const policyTable = assertIdentifier2(
    _nullishCoalesce(_nullishCoalesce(opts.policyTable, () => ( _optionalChain([opts, 'access', _7 => _7.location, 'optionalAccess', _8 => _8.policyTable]))), () => ( "column_policies")),
    "columnPolicy.base.policyTable"
  );
  const core = _nullishCoalesce(opts.core, () => ( _chunkVMHEGOF3cjs.DEFAULT_CORE));
  const assignments = {
    schema: assertIdentifier2(_nullishCoalesce(core.assignments.schema, () => ( "public")), "columnPolicy.core.assignments.schema"),
    table: assertIdentifier2(core.assignments.table, "columnPolicy.core.assignments.table"),
    userId: assertIdentifier2(core.assignments.userId, "columnPolicy.core.assignments.userId"),
    roleId: assertIdentifier2(core.assignments.roleId, "columnPolicy.core.assignments.roleId"),
    orgId: assertIdentifier2(core.assignments.orgId, "columnPolicy.core.assignments.orgId"),
    departmentId: assertIdentifier2(
      core.assignments.departmentId,
      "columnPolicy.core.assignments.departmentId"
    ),
    // Optional: only validated and emitted when the mapping carries it.
    active: core.assignments.active === void 0 ? void 0 : assertIdentifier2(core.assignments.active, "columnPolicy.core.assignments.active")
  };
  return { schema, policyTable, core: { assignments } };
}
function generateColumnPolicyBaseSql(opts = {}) {
  const { schema, policyTable, core } = resolveBaseOptions2(opts);
  const session = resolveSession3(opts.session);
  const q = quoteIdent3;
  const l = quoteLiteral2;
  const qualifiedTable = `${q(schema)}.${q(policyTable)}`;
  const a = core.assignments;
  const qualifiedAssignments = `${q(a.schema)}.${q(a.table)}`;
  const sql = `-- zap-grant column-level masking/write policies: shared/base objects (review and apply manually)
CREATE TABLE IF NOT EXISTS ${qualifiedTable} (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  table_name text NOT NULL,
  column_name text NOT NULL,
  role_id uuid NOT NULL,
  org_id uuid NULL,
  department_id uuid NULL,
  can_read boolean NOT NULL DEFAULT true,
  can_write boolean NOT NULL DEFAULT false
);

-- Backward-compatible evolution for deployments created before read/write split (D2).
ALTER TABLE ${qualifiedTable} ADD COLUMN IF NOT EXISTS can_read boolean NOT NULL DEFAULT true;
ALTER TABLE ${qualifiedTable} ADD COLUMN IF NOT EXISTS can_write boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS ${q(`${policyTable}_table_column_role_idx`)}
  ON ${qualifiedTable} (table_name, column_name, role_id);

-- Returns true if the given column of target_table is visible (read) to the
-- current session identity, based on stored column-policy rows. Fails closed.
-- Security/privileges: runs as INVOKER by default; callers evaluating the secured view
-- must be able to read the policy table and core assignment/role data referenced here.
-- Review/grant the minimum required privileges and ensure the app role cannot bypass
-- secured-view/base-table protections outside the intended threat model.
CREATE OR REPLACE FUNCTION ${q(schema)}.${q("zg_column_visible")}(
  target_table text,
  target_column text
) RETURNS boolean
LANGUAGE sql
STABLE
AS $fn$
  WITH ctx AS (
    SELECT
      NULLIF(current_setting(${l(session.userIdGuc)}, true), '') AS user_id_text,
      NULLIF(current_setting(${l(session.orgIdGuc)}, true), '') AS org_id_text
  ),
  ctx_uuid AS (
    SELECT
      CASE WHEN user_id_text ~* '^[0-9a-f-]{36}$' THEN user_id_text::uuid END AS user_id,
      CASE WHEN org_id_text ~* '^[0-9a-f-]{36}$' THEN org_id_text::uuid END AS org_id
    FROM ctx
  )
  SELECT EXISTS (
    SELECT 1
    FROM ${qualifiedTable} p
    JOIN ctx_uuid c ON c.user_id IS NOT NULL AND c.org_id IS NOT NULL
    WHERE p.table_name = target_table
      AND p.column_name = target_column
      AND p.can_read
      AND (p.org_id IS NULL OR p.org_id = c.org_id)
      AND EXISTS (
        SELECT 1
        FROM ${qualifiedAssignments} a
        WHERE a.${q(a.userId)} = c.user_id
          AND a.${q(a.orgId)} = c.org_id
          AND a.${q(a.roleId)} = p.role_id
          AND (p.department_id IS NULL OR a.${q(a.departmentId)} = p.department_id)${a.active ? `
          AND a.${q(a.active)}` : ""}
      )
  );
$fn$;

-- Returns true if the given column of target_table is writable (INSERT/UPDATE set, D3)
-- for the current session identity, based on stored column-policy rows. Fails closed.
-- Security/privileges: runs as INVOKER by default; callers evaluating write paths must be
-- able to read the policy table and core assignment/role data referenced here.
CREATE OR REPLACE FUNCTION ${q(schema)}.${q("zg_column_writable")}(
  target_table text,
  target_column text
) RETURNS boolean
LANGUAGE sql
STABLE
AS $fn$
  WITH ctx AS (
    SELECT
      NULLIF(current_setting(${l(session.userIdGuc)}, true), '') AS user_id_text,
      NULLIF(current_setting(${l(session.orgIdGuc)}, true), '') AS org_id_text
  ),
  ctx_uuid AS (
    SELECT
      CASE WHEN user_id_text ~* '^[0-9a-f-]{36}$' THEN user_id_text::uuid END AS user_id,
      CASE WHEN org_id_text ~* '^[0-9a-f-]{36}$' THEN org_id_text::uuid END AS org_id
    FROM ctx
  )
  SELECT EXISTS (
    SELECT 1
    FROM ${qualifiedTable} p
    JOIN ctx_uuid c ON c.user_id IS NOT NULL AND c.org_id IS NOT NULL
    WHERE p.table_name = target_table
      AND p.column_name = target_column
      AND p.can_write
      AND (p.org_id IS NULL OR p.org_id = c.org_id)
      AND EXISTS (
        SELECT 1
        FROM ${qualifiedAssignments} a
        WHERE a.${q(a.userId)} = c.user_id
          AND a.${q(a.orgId)} = c.org_id
          AND a.${q(a.roleId)} = p.role_id
          AND (p.department_id IS NULL OR a.${q(a.departmentId)} = p.department_id)${a.active ? `
          AND a.${q(a.active)}` : ""}
      )
  );
$fn$;

-- Created/updated metadata (specs/audit-metadata/): same two shared functions
-- generateRowPolicyBaseSql also emits (idempotent CREATE OR REPLACE, so
-- applying either or both generators' output, in either order, always leaves
-- exactly one correct copy of each) plus the audit columns/trigger for this
-- generator's own policy table.
${buildCurrentCallerIdFunctionSql(schema, session)}
${buildSetAuditColumnsFunctionSql(schema)}
${buildAuditColumnsAndTriggerSql(schema, policyTable)}`;
  return { sql };
}
function generateColumnMaskViewSql(opts) {
  const rawOpts = opts;
  if (rawOpts == null || typeof rawOpts.table !== "string") {
    throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, "columnPolicy.view.table");
  }
  if (!Array.isArray(rawOpts.columns) || rawOpts.columns.length === 0) {
    throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, "columnPolicy.view.columns");
  }
  const schema = assertIdentifier2(_nullishCoalesce(rawOpts.schema, () => ( "public")), "columnPolicy.view.schema");
  const table = assertIdentifier2(rawOpts.table, "columnPolicy.view.table");
  const policySchema = assertIdentifier2(
    _nullishCoalesce(_nullishCoalesce(rawOpts.policySchema, () => ( _optionalChain([rawOpts, 'access', _9 => _9.location, 'optionalAccess', _10 => _10.schema]))), () => ( "public")),
    "columnPolicy.view.policySchema"
  );
  assertIdentifier2(
    _nullishCoalesce(_nullishCoalesce(rawOpts.policyTable, () => ( _optionalChain([rawOpts, 'access', _11 => _11.location, 'optionalAccess', _12 => _12.policyTable]))), () => ( "column_policies")),
    "columnPolicy.view.policyTable"
  );
  const viewName = assertIdentifier2(_nullishCoalesce(rawOpts.viewName, () => ( `${table}_secured`)), "columnPolicy.view.viewName");
  const viewSchema = assertIdentifier2(_nullishCoalesce(rawOpts.viewSchema, () => ( schema)), "columnPolicy.view.viewSchema");
  resolveSession3(rawOpts.session);
  const columns = rawOpts.columns.map(
    (c, i) => assertIdentifier2(c, `columnPolicy.view.columns[${String(i)}]`)
  );
  const exemptColumns = new Set(
    (_nullishCoalesce(rawOpts.exemptColumns, () => ( []))).map(
      (c, i) => assertIdentifier2(c, `columnPolicy.view.exemptColumns[${String(i)}]`)
    )
  );
  const q = quoteIdent3;
  const l = quoteLiteral2;
  const qualifiedTarget = `${q(schema)}.${q(table)}`;
  const qualifiedView = `${q(viewSchema)}.${q(viewName)}`;
  const qualifiedFn = `${q(policySchema)}.${q("zg_column_visible")}`;
  const selectList = columns.map((col) => {
    if (exemptColumns.has(col)) {
      return `  ${q(col)}`;
    }
    return `  CASE WHEN ${qualifiedFn}(${l(table)}, ${l(col)}) THEN ${q(col)} END AS ${q(col)}`;
  }).join(",\n");
  const sql = `-- zap-grant column-level masking: masked view for ${qualifiedTarget} (review and apply manually)
-- Base table is never modified; application code queries ${qualifiedView} instead.
CREATE OR REPLACE VIEW ${qualifiedView}
WITH (security_invoker = true) AS
SELECT
${selectList}
FROM ${qualifiedTarget};
`;
  return { sql };
}

// src/engine/column-policies/admin.ts
async function createColumnPolicy(repository, input) {
  return repository.createPolicy(input);
}
async function updateColumnPolicy(repository, input) {
  return repository.updatePolicy(input);
}
async function deleteColumnPolicy(repository, id) {
  return repository.deletePolicy(id);
}
async function listColumnPolicies(repository, filter) {
  return repository.listPolicies(filter);
}
async function getColumnPolicy(repository, id) {
  return repository.getPolicy(id);
}

// src/engine/column-policies/write-guard.ts
async function assertColumnsWritable(db, input, opts = {}) {
  const tableName = _chunkVMHEGOF3cjs.assertPolicyIdentifier.call(void 0, input.tableName, "columnPolicy.write.tableName");
  if (!Array.isArray(input.columns) || input.columns.length === 0) {
    throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, "columnPolicy.write.columns");
  }
  const columns = input.columns.map(
    (c, i) => _chunkVMHEGOF3cjs.assertPolicyIdentifier.call(void 0, c, `columnPolicy.write.columns[${String(i)}]`)
  );
  const policySchema = _chunkVMHEGOF3cjs.assertPolicyIdentifier.call(void 0, 
    _nullishCoalesce(_nullishCoalesce(opts.policySchema, () => ( _optionalChain([opts, 'access', _13 => _13.location, 'optionalAccess', _14 => _14.schema]))), () => ( "public")),
    "columnPolicy.write.policySchema"
  );
  const qualifiedFn = `${_chunkVMHEGOF3cjs.quoteIdent.call(void 0, policySchema)}.${_chunkVMHEGOF3cjs.quoteIdent.call(void 0, "zg_column_writable")}`;
  const { rows } = await db.query(
    `SELECT col, ${qualifiedFn}($1, col) AS ok FROM unnest($2::text[]) AS col`,
    [tableName, columns]
  );
  const okByColumn = new Map(rows.map((r) => [r.col, r.ok]));
  const denied = columns.filter((c) => okByColumn.get(c) !== true);
  if (denied.length > 0) {
    throw _chunkVMHEGOF3cjs.createForbiddenError.call(void 0, `columnPolicy.write:${tableName}.${denied.join(",")}`);
  }
}

// src/engine/module-field-catalog/sql.ts
var IDENTIFIER_PATTERN4 = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
function assertIdentifier3(value, label) {
  if (!IDENTIFIER_PATTERN4.test(value)) {
    throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, label);
  }
  return value;
}
function quoteIdent4(identifier) {
  return `"${identifier.replace(/"/g, '""')}"`;
}
function generateModuleFieldCatalogBaseSql(opts = {}) {
  const schema = assertIdentifier3(_nullishCoalesce(opts.schema, () => ( "public")), "moduleFieldCatalog.base.schema");
  const catalogTable = assertIdentifier3(
    _nullishCoalesce(opts.catalogTable, () => ( "module_field_catalog")),
    "moduleFieldCatalog.base.catalogTable"
  );
  const q = quoteIdent4;
  const qualifiedTable = _chunkVMHEGOF3cjs.quoteQualified.call(void 0, schema, catalogTable);
  const sql = `-- zap-grant module field catalog: shared/base table (review and apply manually)
CREATE TABLE IF NOT EXISTS ${qualifiedTable} (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  module_key text NOT NULL,
  field_key text NOT NULL,
  table_name text NOT NULL,
  column_name text NOT NULL,
  UNIQUE (module_key, field_key)
);

CREATE INDEX IF NOT EXISTS ${q(`${catalogTable}_module_key_idx`)}
  ON ${qualifiedTable} (module_key);
`;
  return { sql };
}

// src/engine/module-field-catalog/catalog.ts
var IDENTIFIER_PATTERN5 = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
function assertIdentifier4(value, label) {
  if (typeof value !== "string" || !IDENTIFIER_PATTERN5.test(value)) {
    throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, label);
  }
  return value;
}
function catalogKey(moduleKey, fieldKey) {
  return `${moduleKey}\0${fieldKey}`;
}
function createModuleFieldCatalog(entries) {
  const byKey = /* @__PURE__ */ new Map();
  const fieldsByModule = /* @__PURE__ */ new Map();
  const tablesByModule = /* @__PURE__ */ new Map();
  for (const entry of entries) {
    const tableName = assertIdentifier4(
      entry.tableName,
      `moduleFieldCatalog.${entry.moduleKey}.${entry.fieldKey}.tableName`
    );
    const columnName = assertIdentifier4(
      entry.columnName,
      `moduleFieldCatalog.${entry.moduleKey}.${entry.fieldKey}.columnName`
    );
    const key = catalogKey(entry.moduleKey, entry.fieldKey);
    if (byKey.has(key)) {
      throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, `moduleFieldCatalog.duplicate:${entry.moduleKey}.${entry.fieldKey}`);
    }
    byKey.set(key, { tableName, columnName });
    const fields = _nullishCoalesce(fieldsByModule.get(entry.moduleKey), () => ( []));
    fields.push(entry.fieldKey);
    fieldsByModule.set(entry.moduleKey, fields);
    const tables = _nullishCoalesce(tablesByModule.get(entry.moduleKey), () => ( /* @__PURE__ */ new Set()));
    tables.add(tableName);
    tablesByModule.set(entry.moduleKey, tables);
  }
  return {
    listFields(moduleKey) {
      return [..._nullishCoalesce(fieldsByModule.get(moduleKey), () => ( []))];
    },
    tablesForModule(moduleKey) {
      return [..._nullishCoalesce(tablesByModule.get(moduleKey), () => ( []))];
    },
    resolve(moduleKey, fieldKey) {
      const location = byKey.get(catalogKey(moduleKey, fieldKey));
      if (!location) {
        throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, `moduleFieldCatalog.unknownField:${moduleKey}.${fieldKey}`);
      }
      return location;
    }
  };
}
async function loadModuleFieldCatalog(repository, filter) {
  const entries = await repository.listEntries(filter);
  return createModuleFieldCatalog(entries);
}

// src/engine/module-field-catalog/admin.ts
async function grantModuleColumnAccess(catalog, repo, input) {
  const { tableName, columnName } = catalog.resolve(input.moduleKey, input.fieldKey);
  return repo.createPolicy({
    tableName,
    columnName,
    roleId: input.roleId,
    orgId: input.orgId,
    departmentId: input.departmentId,
    canRead: input.canRead,
    canWrite: input.canWrite
  });
}
async function grantModuleRowConstraint(catalog, repo, input) {
  if (input.fields.length === 0) {
    throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, `moduleFieldCatalog.rowConstraint.fields:${input.moduleKey}`);
  }
  const resolved = input.fields.map((f) => ({
    fieldKey: f.fieldKey,
    allowedValues: f.allowedValues,
    location: catalog.resolve(input.moduleKey, f.fieldKey)
  }));
  const tableNames = new Set(resolved.map((r) => r.location.tableName));
  if (tableNames.size > 1) {
    throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, 
      `moduleFieldCatalog.rowConstraint.crossTable:${input.moduleKey}:${[...tableNames].join(",")}`
    );
  }
  const [tableName] = tableNames;
  if (!tableName) {
    throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, `moduleFieldCatalog.rowConstraint.fields:${input.moduleKey}`);
  }
  const constraints = {};
  for (const r of resolved) {
    constraints[r.location.columnName] = r.allowedValues;
  }
  return repo.createPolicy({
    tableName,
    roleId: input.roleId,
    orgId: input.orgId,
    departmentId: input.departmentId,
    constraints
  });
}
async function grantModuleScope(catalog, repo, input) {
  const tableNames = catalog.tablesForModule(input.moduleKey);
  const created = [];
  for (const tableName of tableNames) {
    created.push(
      await repo.createPolicy({
        tableName,
        roleId: input.roleId,
        orgId: input.orgId,
        departmentId: input.departmentId,
        constraints: {}
      })
    );
  }
  return created;
}

// src/engine/module-field-catalog/catalog-admin.ts
async function createModuleFieldCatalogEntry(repository, input) {
  return repository.createEntry(input);
}
async function updateModuleFieldCatalogEntry(repository, input) {
  return repository.updateEntry(input);
}
async function deleteModuleFieldCatalogEntry(repository, id) {
  return repository.deleteEntry(id);
}
async function listModuleFieldCatalogEntries(repository, filter) {
  return repository.listEntries(filter);
}
async function getModuleFieldCatalogEntry(repository, id) {
  return repository.getEntry(id);
}

// src/engine/user-row-policies/sql-functions.ts
function quoteLiteral3(value) {
  return `'${value.replace(/'/g, "''")}'`;
}
function buildCheckFunctionSql(schema) {
  const q = _chunkVMHEGOF3cjs.quoteIdent;
  return `CREATE OR REPLACE FUNCTION ${q(schema)}.${q("zg_user_row_check")}(d jsonb, r jsonb) RETURNS boolean
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = pg_catalog
AS $fn$
  SELECT CASE d ->> 'kind'
    WHEN 'allow' THEN true
    WHEN 'filter' THEN NOT EXISTS (
      SELECT 1
      FROM jsonb_array_elements(d -> 'checks') AS c(chk)
      WHERE NOT COALESCE(
        (r ->> (c.chk ->> 'column')) IN (SELECT jsonb_array_elements_text(c.chk -> 'values')),
        false
      )
    )
    ELSE false
  END;
$fn$;
`;
}
function buildFilterFunctionSql(n) {
  const q = _chunkVMHEGOF3cjs.quoteIdent;
  const l = quoteLiteral3;
  const policies = `${q(n.schema)}.${q(n.policyTable)}`;
  const a = n.assignments;
  const assignments = `${q(a.schema)}.${q(a.table)}`;
  const activeAssignment = a.active ? `
          AND a.${q(a.active)}` : "";
  return `CREATE OR REPLACE FUNCTION ${q(n.schema)}.${q("zg_user_row_filter")}(p_schema text, p_table text) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SET search_path = pg_catalog
AS $fn$
DECLARE
  v_uid_text text := NULLIF(current_setting(${l(n.userIdGuc)}, true), '');
  v_uid uuid;
  p record;
  v_value text;
  v_from text;
  v_user text;
  v_scope text := '';
  v_values text[];
  v_checks jsonb := '[]'::jsonb;
BEGIN
  IF v_uid_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_uid := v_uid_text::uuid;
  END IF;

  FOR p IN
    SELECT * FROM ${policies}
    WHERE table_schema = p_schema AND table_name = p_table AND active
    ORDER BY id
  LOOP
    -- 1. No identity.
    IF v_uid IS NULL THEN
      IF p.when_no_identity = 'deny' THEN
        RETURN '{"kind":"deny"}'::jsonb;
      END IF;
      CONTINUE;
    END IF;

    -- 2. Bypass roles.
    IF cardinality(p.bypass_role_ids) > 0 AND EXISTS (
      SELECT 1 FROM ${assignments} a
      WHERE a.${q(a.userId)} = v_uid
          AND a.${q(a.roleId)} = ANY (p.bypass_role_ids)${activeAssignment}
    ) THEN
      CONTINUE;
    END IF;

    -- 3. The user's values: value expression, FROM clause and user condition per support shape.
    --    $1 is v_uid::text, the lowercase canonical uuid; stored ids are lowered so any letter case matches.
    v_from := format('%I.%I s', p.support_schema, p.support_table);
    IF p.junction_table IS NOT NULL THEN
      v_from := format('%I.%I j JOIN %s ON s.%I::text = j.%I::text',
        p.junction_schema, p.junction_table, v_from, p.support_key_column, p.junction_key_column);
      v_user := format('lower(j.%I::text) = $1', p.junction_user_column);
    ELSIF p.support_user_kind = 'pg_array' THEN
      v_user := format('EXISTS (SELECT 1 FROM unnest(s.%I::text[]) AS u(x) WHERE lower(u.x) = $1)', p.support_user_column);
    ELSIF p.support_user_kind = 'jsonb_array' THEN
      v_user := format(
        '(jsonb_typeof(s.%1$I) = ''array'' AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(s.%1$I) AS u(x) WHERE lower(u.x) = $1))',
        p.support_user_column);
    ELSE
      v_user := format('lower(s.%I::text) = $1', p.support_user_column);
    END IF;

    IF p.support_value_kind = 'pg_array' THEN
      v_from := v_from || format(' CROSS JOIN LATERAL unnest(s.%I) AS e(v)', p.support_value_column);
      v_value := 'e.v::text';
    ELSIF p.support_value_kind = 'jsonb_array' THEN
      v_from := v_from || format(
        ' CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(s.%1$I) = ''array'' THEN s.%1$I ELSE ''[]''::jsonb END) AS e(v)',
        p.support_value_column);
      v_value := 'e.v';
    ELSE
      v_value := format('s.%I::text', p.support_value_column);
    END IF;

    v_scope := '';
    IF p.scope_column IS NOT NULL THEN
      v_scope := format(' AND s.%I::text = $2', p.scope_column);
    END IF;

    EXECUTE format(
      'SELECT array_agg(DISTINCT x) FROM (SELECT %s AS x FROM %s WHERE %s%s) q WHERE x IS NOT NULL',
      v_value, v_from, v_user, v_scope)
    INTO v_values
    USING v_uid::text, p.scope_value;

    -- 4. No record, or a check.
    IF v_values IS NULL THEN
      IF p.when_no_record = 'deny' THEN
        RETURN '{"kind":"deny"}'::jsonb;
      END IF;
      CONTINUE;
    END IF;
    v_checks := v_checks || jsonb_build_array(
      jsonb_build_object('column', p.target_column, 'values', to_jsonb(v_values)));
  END LOOP;

  IF jsonb_array_length(v_checks) = 0 THEN
    RETURN '{"kind":"allow"}'::jsonb;
  END IF;
  RETURN jsonb_build_object('kind', 'filter', 'checks', v_checks);
END;
$fn$;
`;
}

// src/engine/user-row-policies/sql-base.ts
var IDENTIFIER_PATTERN6 = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
var GUC_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*(\.[a-zA-Z_][a-zA-Z0-9_]*)*$/;
var SQL_IDENTIFIER_REGEX = `'^[a-zA-Z_][a-zA-Z0-9_]*$'`;
function assertIdentifier5(value, field) {
  if (typeof value !== "string" || !IDENTIFIER_PATTERN6.test(value)) throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, field);
  return value;
}
function resolveNames(opts) {
  const schema = assertIdentifier5(_nullishCoalesce(opts.schema, () => ( "public")), "userRowPolicy.base.schema");
  const policyTable = assertIdentifier5(
    _nullishCoalesce(opts.policyTable, () => ( "user_row_policies")),
    "userRowPolicy.base.policyTable"
  );
  const session = { ..._chunkVMHEGOF3cjs.DEFAULT_SESSION, ...opts.session };
  if (!GUC_PATTERN.test(session.userIdGuc)) throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, "userRowPolicy.session.userIdGuc");
  const a = (_nullishCoalesce(opts.core, () => ( _chunkVMHEGOF3cjs.DEFAULT_CORE))).assignments;
  return {
    schema,
    policyTable,
    userIdGuc: session.userIdGuc,
    assignments: {
      schema: assertIdentifier5(_nullishCoalesce(a.schema, () => ( "public")), "userRowPolicy.core.assignments.schema"),
      table: assertIdentifier5(a.table, "userRowPolicy.core.assignments.table"),
      userId: assertIdentifier5(a.userId, "userRowPolicy.core.assignments.userId"),
      roleId: assertIdentifier5(a.roleId, "userRowPolicy.core.assignments.roleId"),
      active: a.active === void 0 ? void 0 : assertIdentifier5(a.active, "userRowPolicy.core.assignments.active")
    }
  };
}
var REQUIRED_NAME_COLUMNS = [
  "table_schema",
  "table_name",
  "target_column",
  "support_schema",
  "support_table",
  "support_user_column",
  "support_value_column"
];
var OPTIONAL_NAME_COLUMNS = [
  "support_key_column",
  "scope_column",
  "junction_schema",
  "junction_table",
  "junction_user_column",
  "junction_key_column"
];
function buildPolicyTableSql(schema, policyTable) {
  const q = _chunkVMHEGOF3cjs.quoteIdent;
  const table = `${q(schema)}.${q(policyTable)}`;
  const names = [
    ...REQUIRED_NAME_COLUMNS.map((c) => `${c} ~ ${SQL_IDENTIFIER_REGEX}`),
    ...OPTIONAL_NAME_COLUMNS.map((c) => `(${c} IS NULL OR ${c} ~ ${SQL_IDENTIFIER_REGEX})`)
  ].join("\n      AND ");
  return `CREATE TABLE IF NOT EXISTS ${table} (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  table_schema text NOT NULL,
  table_name text NOT NULL,
  target_column text NOT NULL,
  support_schema text NOT NULL,
  support_table text NOT NULL,
  support_user_column text NOT NULL,
  support_user_kind text NOT NULL,
  support_value_column text NOT NULL,
  support_value_kind text NOT NULL,
  support_key_column text NULL,
  scope_column text NULL,
  scope_value text NULL,
  junction_schema text NULL,
  junction_table text NULL,
  junction_user_column text NULL,
  junction_key_column text NULL,
  when_no_record text NOT NULL DEFAULT 'deny',
  when_no_identity text NOT NULL DEFAULT 'deny',
  bypass_role_ids uuid[] NOT NULL DEFAULT '{}',
  active boolean NOT NULL DEFAULT true,
  -- Defense in depth: stored names are only ever plain identifiers, even when written without the library.
  CONSTRAINT ${q(`${policyTable}_names_check`)} CHECK (
      ${names}
  ),
  CONSTRAINT ${q(`${policyTable}_modes_check`)} CHECK (
    when_no_record IN ('deny', 'allow') AND when_no_identity IN ('deny', 'allow')
  ),
  CONSTRAINT ${q(`${policyTable}_kinds_check`)} CHECK (
    support_user_kind IN ('scalar', 'pg_array', 'jsonb_array')
    AND support_value_kind IN ('scalar', 'pg_array', 'jsonb_array')
  ),
  CONSTRAINT ${q(`${policyTable}_junction_check`)} CHECK (
    (junction_table IS NULL) = (support_key_column IS NULL)
    AND (junction_table IS NULL) = (junction_schema IS NULL)
    AND (junction_table IS NULL) = (junction_user_column IS NULL)
    AND (junction_table IS NULL) = (junction_key_column IS NULL)
    AND (junction_table IS NULL OR support_user_kind = 'scalar')
  ),
  CONSTRAINT ${q(`${policyTable}_scope_check`)} CHECK ((scope_column IS NULL) = (scope_value IS NULL))
);

CREATE INDEX IF NOT EXISTS ${q(`${policyTable}_table_idx`)}
  ON ${table} (table_schema, table_name) WHERE active;
`;
}
function generateUserRowPolicyBaseSql(opts = {}) {
  const names = resolveNames(opts);
  const sql = `-- zap-grant user row policies: shared objects (review and apply manually)
${buildPolicyTableSql(names.schema, names.policyTable)}
-- Shared caller-id / audit helpers (same definitions the row- and column-policy generators emit).
${buildCurrentCallerIdFunctionSql(names.schema, { ..._chunkVMHEGOF3cjs.DEFAULT_SESSION, userIdGuc: names.userIdGuc })}
${buildSetAuditColumnsFunctionSql(names.schema)}
${buildAuditColumnsAndTriggerSql(names.schema, names.policyTable)}
-- Per-row check (cheap) and per-statement decision (reads the support tables).
${buildCheckFunctionSql(names.schema)}
${buildFilterFunctionSql(names)}`;
  return { sql };
}

// src/engine/user-row-policies/admin.ts
async function createUserRowPolicy(repository, input) {
  return repository.createPolicy(input);
}
async function updateUserRowPolicy(repository, input) {
  return repository.updatePolicy(input);
}
async function deleteUserRowPolicy(repository, id) {
  return repository.deletePolicy(id);
}
async function getUserRowPolicy(repository, id) {
  return repository.getPolicy(id);
}
async function listUserRowPolicies(repository, filter) {
  return repository.listPolicies(filter);
}

// src/engine/user-row-policies/where.ts
async function userRowWhere(repository, input, alias, paramOffset) {
  _chunkVMHEGOF3cjs.userRowDecisionWhere.call(void 0, { kind: "allow" }, alias, paramOffset);
  const decision = await repository.resolveDecision({
    userId: input.userId,
    table: { schema: input.schema, name: input.table }
  });
  return _chunkVMHEGOF3cjs.userRowDecisionWhere.call(void 0, decision, alias, paramOffset);
}





















































































exports.ADMIN_UI_SCHEMA_MAPPING = _chunkVMHEGOF3cjs.ADMIN_UI_SCHEMA_MAPPING; exports.AUDIT_COLUMNS = AUDIT_COLUMNS; exports.DEFAULT_SCHEMA_MAPPING = _chunkVMHEGOF3cjs.DEFAULT_SCHEMA_MAPPING; exports.addRoleParent = addRoleParent; exports.assertColumnsWritable = assertColumnsWritable; exports.assignRole = assignRole; exports.check = check; exports.copyAssignments = copyAssignments; exports.createColumnPolicy = createColumnPolicy; exports.createConfigError = _chunkVMHEGOF3cjs.createConfigError; exports.createCyclicRoleInheritanceError = _chunkVMHEGOF3cjs.createCyclicRoleInheritanceError; exports.createDuplicateAssignmentError = _chunkVMHEGOF3cjs.createDuplicateAssignmentError; exports.createDuplicateCatalogEntryError = _chunkVMHEGOF3cjs.createDuplicateCatalogEntryError; exports.createDuplicateNameError = _chunkVMHEGOF3cjs.createDuplicateNameError; exports.createDuplicateRoleParentError = _chunkVMHEGOF3cjs.createDuplicateRoleParentError; exports.createForbiddenError = _chunkVMHEGOF3cjs.createForbiddenError; exports.createIdentityAwarePool = createIdentityAwarePool; exports.createInvalidReferenceError = _chunkVMHEGOF3cjs.createInvalidReferenceError; exports.createModuleFieldCatalog = createModuleFieldCatalog; exports.createModuleFieldCatalogEntry = createModuleFieldCatalogEntry; exports.createRowPolicy = createRowPolicy; exports.createUserRowPolicy = createUserRowPolicy; exports.deleteColumnPolicy = deleteColumnPolicy; exports.deleteModuleFieldCatalogEntry = deleteModuleFieldCatalogEntry; exports.deleteRowPolicy = deleteRowPolicy; exports.deleteUserRowPolicy = deleteUserRowPolicy; exports.enforce = enforce; exports.explain = explain; exports.generateColumnMaskViewSql = generateColumnMaskViewSql; exports.generateColumnPolicyBaseSql = generateColumnPolicyBaseSql; exports.generateModuleFieldCatalogBaseSql = generateModuleFieldCatalogBaseSql; exports.generateRowPolicyBaseSql = generateRowPolicyBaseSql; exports.generateRowPolicyTableSql = generateRowPolicyTableSql; exports.generateUserRowPolicyBaseSql = generateUserRowPolicyBaseSql; exports.generateUserRowPolicyTableSql = _chunkVMHEGOF3cjs.generateUserRowPolicyTableSql; exports.getColumnPolicy = getColumnPolicy; exports.getModuleFieldCatalogEntry = getModuleFieldCatalogEntry; exports.getRowPolicy = getRowPolicy; exports.getUserRowPolicy = getUserRowPolicy; exports.grantModuleColumnAccess = grantModuleColumnAccess; exports.grantModuleRowConstraint = grantModuleRowConstraint; exports.grantModuleScope = grantModuleScope; exports.isConfigError = _chunkVMHEGOF3cjs.isConfigError; exports.isCyclicRoleInheritanceError = _chunkVMHEGOF3cjs.isCyclicRoleInheritanceError; exports.isDuplicateAssignmentError = _chunkVMHEGOF3cjs.isDuplicateAssignmentError; exports.isDuplicateCatalogEntryError = _chunkVMHEGOF3cjs.isDuplicateCatalogEntryError; exports.isDuplicateNameError = _chunkVMHEGOF3cjs.isDuplicateNameError; exports.isDuplicateRoleParentError = _chunkVMHEGOF3cjs.isDuplicateRoleParentError; exports.isForbiddenError = _chunkVMHEGOF3cjs.isForbiddenError; exports.isInvalidReferenceError = _chunkVMHEGOF3cjs.isInvalidReferenceError; exports.listColumnPolicies = listColumnPolicies; exports.listModuleFieldCatalogEntries = listModuleFieldCatalogEntries; exports.listRoleAncestors = listRoleAncestors; exports.listRoleParents = listRoleParents; exports.listRowPolicies = listRowPolicies; exports.listUserRowPolicies = listUserRowPolicies; exports.loadModuleFieldCatalog = loadModuleFieldCatalog; exports.loadSchemaMappingFromFile = _chunkVMHEGOF3cjs.loadSchemaMappingFromFile; exports.noopLogger = noopLogger; exports.quoteIdent = _chunkVMHEGOF3cjs.quoteIdent; exports.quoteQualified = _chunkVMHEGOF3cjs.quoteQualified; exports.removeGrant = removeGrant; exports.removeRoleParent = removeRoleParent; exports.resolveSchemaMapping = _chunkVMHEGOF3cjs.resolveSchemaMapping; exports.revokeRole = revokeRole; exports.scopeWhere = scopeWhere; exports.setAssignmentActive = setAssignmentActive; exports.setCallerIdentity = setCallerIdentity; exports.setGrantActive = setGrantActive; exports.setGrants = setGrants; exports.setRowPolicyIdentity = setRowPolicyIdentity; exports.setUserAssignmentsActive = setUserAssignmentsActive; exports.syncUsers = syncUsers; exports.toRowPolicyCoreMapping = toRowPolicyCoreMapping; exports.updateColumnPolicy = updateColumnPolicy; exports.updateDepartment = updateDepartment; exports.updateModuleFieldCatalogEntry = updateModuleFieldCatalogEntry; exports.updateRole = updateRole; exports.updateRowPolicy = updateRowPolicy; exports.updateUserRowPolicy = updateUserRowPolicy; exports.userRowWhere = userRowWhere; exports.withCallerIdentity = withCallerIdentity; exports.withCallerTransaction = withCallerTransaction; exports.withRowPolicyIdentity = withRowPolicyIdentity;
//# sourceMappingURL=index.cjs.map