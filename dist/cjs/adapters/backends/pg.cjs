"use strict";Object.defineProperty(exports, "__esModule", {value: true}); function _nullishCoalesce(lhs, rhsFn) { if (lhs != null) { return lhs; } else { return rhsFn(); } } function _optionalChain(ops) { let lastAccessLHS = undefined; let value = ops[0]; let i = 1; while (i < ops.length) { const op = ops[i]; const fn = ops[i + 1]; i += 2; if ((op === 'optionalAccess' || op === 'optionalCall') && value == null) { return undefined; } if (op === 'access' || op === 'optionalAccess') { lastAccessLHS = value; value = fn(value); } else if (op === 'call' || op === 'optionalCall') { value = fn((...args) => value.call(lastAccessLHS, ...args)); lastAccessLHS = undefined; } } return value; }















var _chunkVMHEGOF3cjs = require('../../chunk-VMHEGOF3.cjs');

// src/adapters/backends/pg-errors.ts
var PG_UNIQUE_VIOLATION = "23505";
var PG_FOREIGN_KEY_VIOLATION = "23503";
function pgErrorCode(err) {
  if (typeof err === "object" && err !== null && "code" in err && typeof err.code === "string") {
    return err.code;
  }
  return void 0;
}
function isUniqueViolation(err) {
  return pgErrorCode(err) === PG_UNIQUE_VIOLATION;
}
function isForeignKeyViolation(err) {
  return pgErrorCode(err) === PG_FOREIGN_KEY_VIOLATION;
}
function parseForeignKeyDetail(err) {
  if (typeof err !== "object" || err === null || !("detail" in err) || typeof err.detail !== "string") {
    return null;
  }
  const match = /Key \(([^)]+)\)=\(([^)]+)\)/.exec(err.detail);
  if (!_optionalChain([match, 'optionalAccess', _2 => _2[1]]) || !match[2]) return null;
  return { field: match[1], value: match[2] };
}

// src/adapters/backends/pg-access-mutations.ts
function grantOrgCondition(mapping, orgId, param) {
  const org = mapping.grants.orgId;
  if (org === void 0) {
    if (orgId !== void 0 && orgId !== null) throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, "schemaMapping.grants.orgId");
    return "";
  }
  return `
  AND ${_chunkVMHEGOF3cjs.quoteIdent.call(void 0, org)} IS NOT DISTINCT FROM $${String(param)}`;
}
function buildRemoveGrantQuery(mapping, orgId) {
  const g = mapping.grants;
  const q = _chunkVMHEGOF3cjs.quoteIdent;
  const qt = (table) => _chunkVMHEGOF3cjs.quoteQualified.call(void 0, mapping.schema, table);
  return `
DELETE FROM ${qt(g.table)}
WHERE ${q(g.roleId)} = $1 AND ${q(g.departmentId)} = $2 AND ${q(g.moduleId)} = $3${grantOrgCondition(mapping, orgId, 4)}
`;
}
function buildSetGrantActiveQuery(mapping, activeColumn, orgId) {
  const g = mapping.grants;
  const q = _chunkVMHEGOF3cjs.quoteIdent;
  const qt = (table) => _chunkVMHEGOF3cjs.quoteQualified.call(void 0, mapping.schema, table);
  return `
UPDATE ${qt(g.table)} SET ${q(activeColumn)} = $4
WHERE ${q(g.roleId)} = $1 AND ${q(g.departmentId)} = $2 AND ${q(g.moduleId)} = $3${grantOrgCondition(mapping, orgId, 5)}
`;
}
function buildSetGrantsQuery(mapping) {
  const g = mapping.grants;
  const q = _chunkVMHEGOF3cjs.quoteIdent;
  const qt = (table) => _chunkVMHEGOF3cjs.quoteQualified.call(void 0, mapping.schema, table);
  if (g.orgId !== void 0) {
    return `
INSERT INTO ${qt(g.table)} (${q(g.roleId)}, ${q(g.departmentId)}, ${q(g.moduleId)}, ${q(g.actions)}, ${q(g.orgId)})
VALUES ($1, $2, $3, $4, $5)
ON CONFLICT (${q(g.roleId)}, ${q(g.departmentId)}, ${q(g.moduleId)}, ${q(g.orgId)})
DO UPDATE SET ${q(g.actions)} = EXCLUDED.${q(g.actions)}
`;
  }
  return `
WITH updated AS (
  UPDATE ${qt(g.table)} SET ${q(g.actions)} = $4
  WHERE ${q(g.roleId)} = $1 AND ${q(g.departmentId)} = $2 AND ${q(g.moduleId)} = $3
  RETURNING 1
)
INSERT INTO ${qt(g.table)} (${q(g.roleId)}, ${q(g.departmentId)}, ${q(g.moduleId)}, ${q(g.actions)})
SELECT $1, $2, $3, $4
WHERE NOT EXISTS (SELECT 1 FROM updated)
ON CONFLICT DO NOTHING
`;
}
function buildSetAssignmentActiveQuery(mapping, activeColumn) {
  const a = mapping.assignments;
  const q = _chunkVMHEGOF3cjs.quoteIdent;
  const qt = (table) => _chunkVMHEGOF3cjs.quoteQualified.call(void 0, mapping.schema, table);
  return `
UPDATE ${qt(a.table)} SET ${q(activeColumn)} = $5
WHERE ${q(a.userId)} = $1 AND ${q(a.roleId)} = $2 AND ${q(a.orgId)} = $3
  AND ${q(a.departmentId)} IS NOT DISTINCT FROM $4
`;
}
function buildSetUserAssignmentsActiveQuery(mapping, activeColumn) {
  const a = mapping.assignments;
  const q = _chunkVMHEGOF3cjs.quoteIdent;
  const qt = (table) => _chunkVMHEGOF3cjs.quoteQualified.call(void 0, mapping.schema, table);
  return `
UPDATE ${qt(a.table)} SET ${q(activeColumn)} = $3
WHERE ${q(a.userId)} = $1 AND ($2::text IS NULL OR ${q(a.orgId)} = $4)
`;
}
function requireMapped(column, field) {
  if (column === void 0) throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, `schemaMapping.${field}`);
  return column;
}
function createPgAccessMutations(pool, mapping) {
  return {
    async setGrants(input) {
      const mapped = mapping.grants.orgId !== void 0;
      if (!mapped && input.orgId !== void 0 && input.orgId !== null) {
        throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, "schemaMapping.grants.orgId");
      }
      const params = [input.roleId, input.departmentId, input.moduleId, input.actions];
      if (mapped) params.push(_nullishCoalesce(input.orgId, () => ( null)));
      try {
        await pool.query(buildSetGrantsQuery(mapping), params);
      } catch (err) {
        if (isForeignKeyViolation(err)) {
          const detail = parseForeignKeyDetail(err);
          const field = _optionalChain([detail, 'optionalAccess', _3 => _3.field]) === mapping.grants.orgId ? "orgId" : _nullishCoalesce(_optionalChain([detail, 'optionalAccess', _4 => _4.field]), () => ( "(unknown)"));
          throw _chunkVMHEGOF3cjs.createInvalidReferenceError.call(void 0, field, _optionalChain([detail, 'optionalAccess', _5 => _5.value]), err);
        }
        throw err;
      }
    },
    async removeGrant(input) {
      const params = [input.roleId, input.departmentId, input.moduleId];
      if (mapping.grants.orgId !== void 0) params.push(_nullishCoalesce(input.orgId, () => ( null)));
      const result = await pool.query(buildRemoveGrantQuery(mapping, input.orgId), params);
      return (_nullishCoalesce(result.rowCount, () => ( 0))) > 0;
    },
    async setGrantActive(input) {
      const column = requireMapped(mapping.grants.active, "grants.active");
      const params = [input.roleId, input.departmentId, input.moduleId, input.active];
      if (mapping.grants.orgId !== void 0) params.push(_nullishCoalesce(input.orgId, () => ( null)));
      const result = await pool.query(buildSetGrantActiveQuery(mapping, column, input.orgId), params);
      return (_nullishCoalesce(result.rowCount, () => ( 0))) > 0;
    },
    async setAssignmentActive(input) {
      const column = requireMapped(mapping.assignments.active, "assignments.active");
      const result = await pool.query(buildSetAssignmentActiveQuery(mapping, column), [
        input.userId,
        input.roleId,
        input.orgId,
        _nullishCoalesce(input.departmentId, () => ( null)),
        input.active
      ]);
      return (_nullishCoalesce(result.rowCount, () => ( 0))) > 0;
    },
    async setUserAssignmentsActive(input) {
      const column = requireMapped(mapping.assignments.active, "assignments.active");
      const result = await pool.query(buildSetUserAssignmentsActiveQuery(mapping, column), [
        input.userId,
        _nullishCoalesce(input.orgId, () => ( null)),
        input.active,
        _nullishCoalesce(input.orgId, () => ( null))
      ]);
      return _nullishCoalesce(result.rowCount, () => ( 0));
    }
  };
}

// src/adapters/backends/pg-check-sql.ts
function assignmentActive(mapping, lead = " ") {
  const active = mapping.assignments.active;
  return active ? `${lead}AND a.${_chunkVMHEGOF3cjs.quoteIdent.call(void 0, active)}` : "";
}
function candidateGrantFilter(mapping, alias = "g") {
  const org = mapping.grants.orgId;
  if (!org) return "";
  const col = `${alias}.${_chunkVMHEGOF3cjs.quoteIdent.call(void 0, org)}`;
  return `
            AND (${col} IS NULL OR ${col} = $2)`;
}
function effectiveGrantFilter(mapping, alias = "g") {
  const g = mapping.grants;
  const org = g.orgId;
  if (!org) return "";
  const q = _chunkVMHEGOF3cjs.quoteIdent;
  const qt = (table) => _chunkVMHEGOF3cjs.quoteQualified.call(void 0, mapping.schema, table);
  const col = `${alias}.${q(org)}`;
  return `
                      AND (${col} IS NULL OR ${col} = $2)
                      AND (${col} IS NOT NULL OR NOT EXISTS (
                            SELECT 1 FROM ${qt(g.table)} g2
                            WHERE g2.${q(g.roleId)} = ${alias}.${q(g.roleId)}
                              AND g2.${q(g.departmentId)} = ${alias}.${q(g.departmentId)}
                              AND g2.${q(g.moduleId)} = ${alias}.${q(g.moduleId)}
                              AND g2.${q(org)} = $2))`;
}
function buildRoleClosureCte(mapping) {
  const a = mapping.assignments;
  const g = mapping.grants;
  const m = mapping.modules;
  const rp = mapping.roleParents;
  const q = _chunkVMHEGOF3cjs.quoteIdent;
  const qt = (table) => _chunkVMHEGOF3cjs.quoteQualified.call(void 0, mapping.schema, table);
  return `
frontier AS (
  SELECT a.${q(a.roleId)} AS role_id, a.${q(a.roleId)} AS origin_role_id, a.${q(a.departmentId)} AS department_id, 0 AS depth
  FROM ${qt(a.table)} a
  WHERE a.${q(a.userId)} = $1 AND a.${q(a.orgId)} = $2 AND a.${q(a.departmentId)} IS NOT NULL${assignmentActive(mapping)}

  UNION

  SELECT rp.${q(rp.parentRoleId)}, f.origin_role_id, f.department_id, f.depth + 1
  FROM frontier f
  JOIN ${qt(rp.table)} rp ON rp.${q(rp.childRoleId)} = f.role_id
  WHERE NOT EXISTS (
          SELECT 1 FROM ${qt(g.table)} g
          WHERE g.${q(g.roleId)} = f.role_id
            AND g.${q(g.departmentId)} = f.department_id
            AND g.${q(g.moduleId)} = (SELECT ${q(m.id)} FROM ${qt(m.table)} WHERE ${q(m.key)} = $3)${candidateGrantFilter(mapping)}
        )
    AND f.depth < 50
)`;
}
function buildCheckQuery(mapping) {
  const a = mapping.assignments;
  const r = mapping.roles;
  const m = mapping.modules;
  const g = mapping.grants;
  const q = _chunkVMHEGOF3cjs.quoteIdent;
  const qt = (table) => _chunkVMHEGOF3cjs.quoteQualified.call(void 0, mapping.schema, table);
  return `
WITH RECURSIVE ${buildRoleClosureCte(mapping)},
granted AS (
  SELECT DISTINCT f.origin_role_id, f.department_id
  FROM frontier f
  JOIN ${qt(g.table)} g ON g.${q(g.roleId)} = f.role_id
                      AND g.${q(g.departmentId)} = f.department_id
                      AND g.${q(g.moduleId)} = (SELECT ${q(m.id)} FROM ${qt(m.table)} WHERE ${q(m.key)} = $3)${effectiveGrantFilter(mapping)}
  WHERE $4 = ANY (g.${q(g.actions)})${g.active ? ` AND g.${q(g.active)}` : ""}
)
SELECT a.${q(a.departmentId)} AS department_id, r.${q(r.isAdmin)} AS is_admin
FROM ${qt(a.table)} a
JOIN ${qt(r.table)} r ON r.${q(r.id)} = a.${q(a.roleId)}
JOIN ${qt(m.table)} m ON m.${q(m.key)} = $3
WHERE a.${q(a.userId)} = $1
  AND a.${q(a.orgId)}  = $2${assignmentActive(mapping, "\n  ")}
  AND (
    (r.${q(r.isAdmin)} AND a.${q(a.departmentId)} IS NULL)
    OR EXISTS (
         SELECT 1 FROM granted gr
         WHERE gr.origin_role_id = a.${q(a.roleId)} AND gr.department_id = a.${q(a.departmentId)}
       )
  )
`;
}
function buildResolvedSelect(mapping) {
  const g = mapping.grants;
  const m = mapping.modules;
  const q = _chunkVMHEGOF3cjs.quoteIdent;
  const qt = (table) => _chunkVMHEGOF3cjs.quoteQualified.call(void 0, mapping.schema, table);
  const join = `FROM frontier f
  JOIN ${qt(g.table)} g ON g.${q(g.roleId)} = f.role_id
                      AND g.${q(g.departmentId)} = f.department_id
                      AND g.${q(g.moduleId)} = (SELECT ${q(m.id)} FROM ${qt(m.table)} WHERE ${q(m.key)} = $3)${effectiveGrantFilter(mapping)}`;
  if (!g.active) {
    return `  SELECT f.origin_role_id, f.department_id, array_agg(DISTINCT act) AS actions
  ${join}
  CROSS JOIN LATERAL unnest(g.${q(g.actions)}) AS act
  GROUP BY f.origin_role_id, f.department_id`;
  }
  const active = `g.${q(g.active)}`;
  return `  SELECT f.origin_role_id, f.department_id,
         COALESCE(array_agg(DISTINCT act) FILTER (WHERE act IS NOT NULL), ARRAY[]::text[]) AS actions
  ${join}
  LEFT JOIN LATERAL unnest(g.${q(g.actions)}) AS act ON ${active}
  WHERE NOT ${active} OR cardinality(g.${q(g.actions)}) > 0
  GROUP BY f.origin_role_id, f.department_id`;
}
function buildExplainRowsQuery(mapping) {
  const a = mapping.assignments;
  const r = mapping.roles;
  const q = _chunkVMHEGOF3cjs.quoteIdent;
  const qt = (table) => _chunkVMHEGOF3cjs.quoteQualified.call(void 0, mapping.schema, table);
  return `
WITH RECURSIVE ${buildRoleClosureCte(mapping)},
resolved AS (
${buildResolvedSelect(mapping)}
)
SELECT a.${q(a.departmentId)} AS department_id, r.${q(r.isAdmin)} AS is_admin, res.actions AS actions
FROM ${qt(a.table)} a
JOIN ${qt(r.table)} r ON r.${q(r.id)} = a.${q(a.roleId)}
LEFT JOIN resolved res ON res.origin_role_id = a.${q(a.roleId)} AND res.department_id = a.${q(a.departmentId)}
WHERE a.${q(a.userId)} = $1
  AND a.${q(a.orgId)}  = $2${assignmentActive(mapping, "\n  ")}
`;
}
function buildModuleExistsQuery(mapping) {
  const m = mapping.modules;
  const q = _chunkVMHEGOF3cjs.quoteIdent;
  const qt = (table) => _chunkVMHEGOF3cjs.quoteQualified.call(void 0, mapping.schema, table);
  return `SELECT ${q(m.id)} AS id FROM ${qt(m.table)} WHERE ${q(m.key)} = $1`;
}
function buildAssignRoleQuery(mapping) {
  const a = mapping.assignments;
  const q = _chunkVMHEGOF3cjs.quoteIdent;
  const qt = (table) => _chunkVMHEGOF3cjs.quoteQualified.call(void 0, mapping.schema, table);
  return `
INSERT INTO ${qt(a.table)} (${q(a.userId)}, ${q(a.roleId)}, ${q(a.orgId)}, ${q(a.departmentId)})
VALUES ($1, $2, $3, $4)
`;
}
function buildRevokeRoleQuery(mapping) {
  const a = mapping.assignments;
  const q = _chunkVMHEGOF3cjs.quoteIdent;
  const qt = (table) => _chunkVMHEGOF3cjs.quoteQualified.call(void 0, mapping.schema, table);
  return `
DELETE FROM ${qt(a.table)}
WHERE ${q(a.userId)} = $1 AND ${q(a.roleId)} = $2 AND ${q(a.orgId)} = $3
  AND ${q(a.departmentId)} IS NOT DISTINCT FROM $4
`;
}
function buildCopyAssignmentsQuery(mapping) {
  const a = mapping.assignments;
  const q = _chunkVMHEGOF3cjs.quoteIdent;
  const qt = (table) => _chunkVMHEGOF3cjs.quoteQualified.call(void 0, mapping.schema, table);
  return `
INSERT INTO ${qt(a.table)} (${q(a.userId)}, ${q(a.roleId)}, ${q(a.orgId)}, ${q(a.departmentId)})
SELECT $2, ${q(a.roleId)}, ${q(a.orgId)}, ${q(a.departmentId)}
FROM ${qt(a.table)}
WHERE ${q(a.userId)} = $1
  AND ($3::text IS NULL OR ${q(a.orgId)} = $4)${a.active ? `
  AND ${q(a.active)}` : ""}
ON CONFLICT DO NOTHING
`;
}

// src/adapters/backends/pg-admin.ts
var _crypto = require('crypto');

// src/adapters/backends/pg-admin-role-parents.ts
function buildGetRoleQuery(mapping) {
  const r = mapping.roles;
  const q = _chunkVMHEGOF3cjs.quoteIdent;
  const qt = (table) => _chunkVMHEGOF3cjs.quoteQualified.call(void 0, mapping.schema, table);
  return `SELECT ${q(r.id)} AS id, ${q(r.name)} AS name, ${q(r.isAdmin)} AS is_admin FROM ${qt(r.table)} WHERE ${q(r.id)} = $1`;
}
function buildListRoleParentsQuery(mapping) {
  const r = mapping.roles;
  const rp = mapping.roleParents;
  const q = _chunkVMHEGOF3cjs.quoteIdent;
  const qt = (table) => _chunkVMHEGOF3cjs.quoteQualified.call(void 0, mapping.schema, table);
  return `
SELECT r.${q(r.id)} AS id, r.${q(r.name)} AS name, r.${q(r.isAdmin)} AS is_admin
FROM ${qt(rp.table)} rp
JOIN ${qt(r.table)} r ON r.${q(r.id)} = rp.${q(rp.parentRoleId)}
WHERE rp.${q(rp.childRoleId)} = $1
ORDER BY r.${q(r.name)}
`;
}
function buildAddRoleParentQuery(mapping) {
  const rp = mapping.roleParents;
  const q = _chunkVMHEGOF3cjs.quoteIdent;
  const qt = (table) => _chunkVMHEGOF3cjs.quoteQualified.call(void 0, mapping.schema, table);
  return `INSERT INTO ${qt(rp.table)} (${q(rp.childRoleId)}, ${q(rp.parentRoleId)}) VALUES ($1, $2)`;
}
function buildRemoveRoleParentQuery(mapping) {
  const rp = mapping.roleParents;
  const q = _chunkVMHEGOF3cjs.quoteIdent;
  const qt = (table) => _chunkVMHEGOF3cjs.quoteQualified.call(void 0, mapping.schema, table);
  return `DELETE FROM ${qt(rp.table)} WHERE ${q(rp.childRoleId)} = $1 AND ${q(rp.parentRoleId)} = $2`;
}
async function fetchRoleAncestors(db, mapping, roleId) {
  const visited = /* @__PURE__ */ new Set([roleId]);
  const ancestors = [];
  let frontier = [roleId];
  while (frontier.length > 0) {
    const next = [];
    for (const id of frontier) {
      const result = await db.query(buildListRoleParentsQuery(mapping), [id]);
      for (const r of result.rows) {
        if (visited.has(r.id)) continue;
        visited.add(r.id);
        ancestors.push({ id: r.id, name: r.name, isAdmin: r.is_admin });
        next.push(r.id);
      }
    }
    frontier = next;
  }
  return ancestors;
}
async function withRoleParentsWriteLock(pool, mapping, fn) {
  const maybePool = pool;
  const ownsClient = typeof maybePool.connect === "function";
  const client = ownsClient ? await pool.connect() : pool;
  try {
    await client.query("BEGIN");
    try {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [mapping.roleParents.table]);
      const result = await fn(client);
      await client.query("COMMIT");
      return result;
    } catch (err) {
      await client.query("ROLLBACK").catch(() => void 0);
      throw err;
    }
  } finally {
    if (ownsClient) client.release();
  }
}

// src/adapters/backends/pg-admin-write-sql.ts
var IDENTIFIER_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
function assertIdentifier(value, label) {
  if (!IDENTIFIER_PATTERN.test(value)) {
    throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, label);
  }
  return value;
}
function splitExtraColumns(extraColumns, label) {
  const entries = Object.entries(_nullishCoalesce(extraColumns, () => ( {})));
  const names = entries.map(([key]) => assertIdentifier(key, `${label}.extraColumns.${key}`));
  const values = entries.map(([, value]) => value);
  return { names, values };
}
function resolveConflictTarget(opts, fallback, label) {
  const target = _nullishCoalesce(_optionalChain([opts, 'optionalAccess', _6 => _6.conflictTarget]), () => ( [fallback]));
  return target.map((col, i) => assertIdentifier(col, `${label}.conflictTarget[${String(i)}]`));
}
function buildUpsertUserQuery(mapping) {
  const u = mapping.users;
  const q = _chunkVMHEGOF3cjs.quoteIdent;
  const qt = (table) => _chunkVMHEGOF3cjs.quoteQualified.call(void 0, mapping.schema, table);
  return `
INSERT INTO ${qt(u.table)} (${q(u.id)}, ${q(u.email)}, ${q(u.name)}) VALUES ($1, $2, $3)
ON CONFLICT (${q(u.id)}) DO UPDATE SET ${q(u.email)} = EXCLUDED.${q(u.email)}, ${q(u.name)} = EXCLUDED.${q(u.name)}
RETURNING ${q(u.id)} AS id, ${q(u.email)} AS email, ${q(u.name)} AS name
`;
}
function buildUpsertOrgQuery(mapping, extraColumnNames = []) {
  const o = mapping.orgs;
  const q = _chunkVMHEGOF3cjs.quoteIdent;
  const qt = (table) => _chunkVMHEGOF3cjs.quoteQualified.call(void 0, mapping.schema, table);
  const columns = [o.id, o.name, ...extraColumnNames];
  const placeholders = columns.map((_, i) => `$${i + 1}`);
  const updateSet = [
    `${q(o.name)} = EXCLUDED.${q(o.name)}`,
    ...extraColumnNames.map((c) => `${q(c)} = EXCLUDED.${q(c)}`)
  ].join(", ");
  return `
INSERT INTO ${qt(o.table)} (${columns.map(q).join(", ")}) VALUES (${placeholders.join(", ")})
ON CONFLICT (${q(o.id)}) DO UPDATE SET ${updateSet}
RETURNING ${q(o.id)} AS id, ${q(o.name)} AS name
`;
}
function buildCreateRoleQuery(mapping, extraColumnNames = [], conflictTarget = [mapping.roles.name]) {
  const r = mapping.roles;
  const q = _chunkVMHEGOF3cjs.quoteIdent;
  const qt = (table) => _chunkVMHEGOF3cjs.quoteQualified.call(void 0, mapping.schema, table);
  const columns = [r.id, r.name, r.isAdmin, ...extraColumnNames];
  const placeholders = columns.map((_, i) => `$${i + 1}`);
  const updateSet = [
    `${q(r.isAdmin)} = EXCLUDED.${q(r.isAdmin)}`,
    ...extraColumnNames.map((c) => `${q(c)} = EXCLUDED.${q(c)}`)
  ].join(", ");
  return `
INSERT INTO ${qt(r.table)} (${columns.map(q).join(", ")}) VALUES (${placeholders.join(", ")})
ON CONFLICT (${conflictTarget.map(q).join(", ")}) DO UPDATE SET ${updateSet}
RETURNING ${q(r.id)} AS id, ${q(r.name)} AS name, ${q(r.isAdmin)} AS is_admin
`;
}
function buildCreateDepartmentQuery(mapping, extraColumnNames = [], conflictTarget = [mapping.departments.name]) {
  const d = mapping.departments;
  const q = _chunkVMHEGOF3cjs.quoteIdent;
  const qt = (table) => _chunkVMHEGOF3cjs.quoteQualified.call(void 0, mapping.schema, table);
  const columns = [d.id, d.name, ...extraColumnNames];
  const placeholders = columns.map((_, i) => `$${i + 1}`);
  const updateSet = [
    `${q(d.name)} = EXCLUDED.${q(d.name)}`,
    ...extraColumnNames.map((c) => `${q(c)} = EXCLUDED.${q(c)}`)
  ].join(", ");
  return `
INSERT INTO ${qt(d.table)} (${columns.map(q).join(", ")}) VALUES (${placeholders.join(", ")})
ON CONFLICT (${conflictTarget.map(q).join(", ")}) DO UPDATE SET ${updateSet}
RETURNING ${q(d.id)} AS id, ${q(d.name)} AS name
`;
}
function buildCreateModuleQuery(mapping, extraColumnNames = []) {
  const m = mapping.modules;
  const q = _chunkVMHEGOF3cjs.quoteIdent;
  const qt = (table) => _chunkVMHEGOF3cjs.quoteQualified.call(void 0, mapping.schema, table);
  const columns = [m.id, m.key, ...extraColumnNames];
  const placeholders = columns.map((_, i) => `$${i + 1}`);
  const updateSet = [
    `${q(m.key)} = EXCLUDED.${q(m.key)}`,
    ...extraColumnNames.map((c) => `${q(c)} = EXCLUDED.${q(c)}`)
  ].join(", ");
  return `
INSERT INTO ${qt(m.table)} (${columns.map(q).join(", ")}) VALUES (${placeholders.join(", ")})
ON CONFLICT (${q(m.key)}) DO UPDATE SET ${updateSet}
RETURNING ${q(m.id)} AS id, ${q(m.key)} AS key
`;
}

// src/adapters/backends/pg-admin-update.ts
var toRole = (r) => ({ id: r.id, name: r.name, isAdmin: r.is_admin });
function buildUpdateQuery(qualifiedTable, idColumn, setColumns, returning) {
  const q = _chunkVMHEGOF3cjs.quoteIdent;
  const set = setColumns.map((c, i) => `${q(c)} = $${String(i + 2)}`).join(", ");
  return `UPDATE ${qualifiedTable} SET ${set} WHERE ${q(idColumn)} = $1 RETURNING ${returning}`;
}
function buildUpdateRoleQuery(mapping, setColumns) {
  const r = mapping.roles;
  const q = _chunkVMHEGOF3cjs.quoteIdent;
  return buildUpdateQuery(
    _chunkVMHEGOF3cjs.quoteQualified.call(void 0, mapping.schema, r.table),
    r.id,
    setColumns,
    `${q(r.id)} AS id, ${q(r.name)} AS name, ${q(r.isAdmin)} AS is_admin`
  );
}
function buildUpdateDepartmentQuery(mapping, setColumns) {
  const d = mapping.departments;
  const q = _chunkVMHEGOF3cjs.quoteIdent;
  return buildUpdateQuery(
    _chunkVMHEGOF3cjs.quoteQualified.call(void 0, mapping.schema, d.table),
    d.id,
    setColumns,
    `${q(d.id)} AS id, ${q(d.name)} AS name`
  );
}
function buildGetDepartmentQuery(mapping) {
  const d = mapping.departments;
  const q = _chunkVMHEGOF3cjs.quoteIdent;
  return `SELECT ${q(d.id)} AS id, ${q(d.name)} AS name FROM ${_chunkVMHEGOF3cjs.quoteQualified.call(void 0, mapping.schema, d.table)} WHERE ${q(d.id)} = $1`;
}
function buildRoleHasParentsQuery(mapping) {
  const rp = mapping.roleParents;
  return `SELECT 1 FROM ${_chunkVMHEGOF3cjs.quoteQualified.call(void 0, mapping.schema, rp.table)} WHERE ${_chunkVMHEGOF3cjs.quoteIdent.call(void 0, rp.childRoleId)} = $1 LIMIT 1`;
}
function assertNoManagedColumns(names, managed, label) {
  for (const n of names) {
    if (managed.includes(n))
      throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, `${label}.extraColumns.${n} (managed column; use its own field)`);
  }
}
function violatedColumns(err) {
  if (typeof err !== "object" || err === null || !("detail" in err) || typeof err.detail !== "string") {
    return null;
  }
  const match = /Key \(([^)]+)\)=/.exec(err.detail);
  return _optionalChain([match, 'optionalAccess', _7 => _7[1]]) ? match[1].split(",").map((c) => c.trim().replace(/^"|"$/g, "")) : null;
}
function rethrowDuplicateName(err, entity, name, nameColumn, hadExtras) {
  if (isUniqueViolation(err) && name !== void 0) {
    const cols = violatedColumns(err);
    if (cols ? cols.includes(nameColumn) : !hadExtras) throw _chunkVMHEGOF3cjs.createDuplicateNameError.call(void 0, entity, name, err);
  }
  throw err;
}
function createPgAdminUpdates(pool, mapping) {
  return {
    async updateRole(input) {
      const r = mapping.roles;
      const extra = splitExtraColumns(input.extraColumns, "updateRole");
      assertNoManagedColumns(extra.names, [r.id, r.name, r.isAdmin], "updateRole");
      const setColumns = [];
      const values = [];
      if (input.name !== void 0) {
        setColumns.push(r.name);
        values.push(input.name);
      }
      if (input.isAdmin !== void 0) {
        setColumns.push(r.isAdmin);
        values.push(input.isAdmin);
      }
      setColumns.push(...extra.names);
      values.push(...extra.values);
      const run = async (db) => {
        try {
          const result = setColumns.length === 0 ? await db.query(buildGetRoleQuery(mapping), [input.id]) : await db.query(buildUpdateRoleQuery(mapping, setColumns), [input.id, ...values]);
          const row = result.rows[0];
          return row ? toRole(row) : null;
        } catch (err) {
          return rethrowDuplicateName(err, "role", input.name, r.name, extra.names.length > 0);
        }
      };
      if (input.isAdmin !== true) return run(pool);
      return withRoleParentsWriteLock(pool, mapping, async (db) => {
        const parents = await db.query(buildRoleHasParentsQuery(mapping), [input.id]);
        if (parents.rows.length > 0) {
          throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, 
            "updateRole.isAdmin (role has parents; an admin role cannot have a parent)"
          );
        }
        return run(db);
      });
    },
    async updateDepartment(input) {
      const d = mapping.departments;
      const extra = splitExtraColumns(input.extraColumns, "updateDepartment");
      assertNoManagedColumns(extra.names, [d.id, d.name], "updateDepartment");
      const setColumns = [];
      const values = [];
      if (input.name !== void 0) {
        setColumns.push(d.name);
        values.push(input.name);
      }
      setColumns.push(...extra.names);
      values.push(...extra.values);
      try {
        const result = setColumns.length === 0 ? await pool.query(buildGetDepartmentQuery(mapping), [input.id]) : await pool.query(buildUpdateDepartmentQuery(mapping, setColumns), [input.id, ...values]);
        return _nullishCoalesce(result.rows[0], () => ( null));
      } catch (err) {
        return rethrowDuplicateName(err, "department", input.name, d.name, extra.names.length > 0);
      }
    }
  };
}

// src/adapters/backends/pg-admin-lists.ts
var EXTRA_PREFIX = "extra__";
function resolveListExtraColumns(opts, label) {
  const names = (_nullishCoalesce(_optionalChain([opts, 'optionalAccess', _8 => _8.extraColumns]), () => ( []))).map((c) => assertIdentifier(c, `${label}.extraColumns.${c}`));
  return [...new Set(names)];
}
function extraSelect(names, alias) {
  const col = (c) => alias ? `${alias}.${_chunkVMHEGOF3cjs.quoteIdent.call(void 0, c)}` : _chunkVMHEGOF3cjs.quoteIdent.call(void 0, c);
  return names.map((c) => `, ${col(c)} AS ${_chunkVMHEGOF3cjs.quoteIdent.call(void 0, EXTRA_PREFIX + c)}`).join("");
}
function resolveListOrderBy(opts, label) {
  const o = _optionalChain([opts, 'optionalAccess', _9 => _9.orderBy]);
  if (!o) return void 0;
  const column = assertIdentifier(o.column, `${label}.orderBy.column`);
  const direction = o.direction;
  if (direction !== void 0 && direction !== "asc" && direction !== "desc") {
    throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, `${label}.orderBy.direction`);
  }
  return { column, direction: direction === "desc" ? "DESC" : "ASC" };
}
function orderByPrefix(order, alias) {
  if (!order) return "";
  const col = alias ? `${alias}.${_chunkVMHEGOF3cjs.quoteIdent.call(void 0, order.column)}` : _chunkVMHEGOF3cjs.quoteIdent.call(void 0, order.column);
  return `${col} ${order.direction} NULLS LAST, `;
}
function withExtra(base, raw, names) {
  if (names.length === 0) return base;
  return { ...base, extra: Object.fromEntries(names.map((n) => [n, raw[EXTRA_PREFIX + n]])) };
}
function buildListRolesQuery(mapping, extra = [], order) {
  const r = mapping.roles;
  const q = _chunkVMHEGOF3cjs.quoteIdent;
  const qt = (table) => _chunkVMHEGOF3cjs.quoteQualified.call(void 0, mapping.schema, table);
  return `SELECT ${q(r.id)} AS id, ${q(r.name)} AS name, ${q(r.isAdmin)} AS is_admin${extraSelect(extra)} FROM ${qt(r.table)} ORDER BY ${orderByPrefix(order)}${q(r.name)}`;
}
function buildListDepartmentsQuery(mapping, extra = [], order) {
  const d = mapping.departments;
  const q = _chunkVMHEGOF3cjs.quoteIdent;
  const qt = (table) => _chunkVMHEGOF3cjs.quoteQualified.call(void 0, mapping.schema, table);
  return `SELECT ${q(d.id)} AS id, ${q(d.name)} AS name${extraSelect(extra)} FROM ${qt(d.table)} ORDER BY ${orderByPrefix(order)}${q(d.name)}`;
}
function buildListModulesQuery(mapping, extra = [], order) {
  const m = mapping.modules;
  const q = _chunkVMHEGOF3cjs.quoteIdent;
  const qt = (table) => _chunkVMHEGOF3cjs.quoteQualified.call(void 0, mapping.schema, table);
  return `SELECT ${q(m.id)} AS id, ${q(m.key)} AS key${extraSelect(extra)} FROM ${qt(m.table)} ORDER BY ${orderByPrefix(order)}${q(m.key)}`;
}
function buildListUsersQuery(mapping, extra = [], order) {
  const u = mapping.users;
  const q = _chunkVMHEGOF3cjs.quoteIdent;
  const qt = (table) => _chunkVMHEGOF3cjs.quoteQualified.call(void 0, mapping.schema, table);
  return `SELECT ${q(u.id)} AS id, ${q(u.email)} AS email, ${q(u.name)} AS name${extraSelect(extra)} FROM ${qt(u.table)} ORDER BY ${orderByPrefix(order)}${q(u.id)}`;
}
function buildListOrgsQuery(mapping, extra = [], order) {
  const o = mapping.orgs;
  const q = _chunkVMHEGOF3cjs.quoteIdent;
  const qt = (table) => _chunkVMHEGOF3cjs.quoteQualified.call(void 0, mapping.schema, table);
  return `SELECT ${q(o.id)} AS id, ${q(o.name)} AS name${extraSelect(extra)} FROM ${qt(o.table)} ORDER BY ${orderByPrefix(order)}${q(o.name)}`;
}
function buildListAssignmentsQuery(mapping, extra = [], order) {
  const a = mapping.assignments;
  const u = mapping.users;
  const r = mapping.roles;
  const o = mapping.orgs;
  const d = mapping.departments;
  const q = _chunkVMHEGOF3cjs.quoteIdent;
  const qt = (table) => _chunkVMHEGOF3cjs.quoteQualified.call(void 0, mapping.schema, table);
  return `
SELECT a.${q(a.userId)} AS user_id, u.${q(u.email)} AS user_email,
       a.${q(a.roleId)} AS role_id, r.${q(r.name)} AS role_name,
       a.${q(a.orgId)} AS org_id, o.${q(o.name)} AS org_name,
       a.${q(a.departmentId)} AS department_id, d.${q(d.name)} AS department_name,
       ${a.active ? `a.${q(a.active)}` : "true"} AS active${extraSelect(extra, "a")}
FROM ${qt(a.table)} a
JOIN ${qt(u.table)} u ON u.${q(u.id)} = a.${q(a.userId)}
JOIN ${qt(r.table)} r ON r.${q(r.id)} = a.${q(a.roleId)}
JOIN ${qt(o.table)} o ON o.${q(o.id)} = a.${q(a.orgId)}
LEFT JOIN ${qt(d.table)} d ON d.${q(d.id)} = a.${q(a.departmentId)}
ORDER BY ${orderByPrefix(order, "a")}u.${q(u.email)}, o.${q(o.name)}, r.${q(r.name)}
`;
}
function buildListGrantsQuery(mapping, extra = [], order) {
  const g = mapping.grants;
  const r = mapping.roles;
  const d = mapping.departments;
  const m = mapping.modules;
  const o = mapping.orgs;
  const q = _chunkVMHEGOF3cjs.quoteIdent;
  const qt = (table) => _chunkVMHEGOF3cjs.quoteQualified.call(void 0, mapping.schema, table);
  return `
SELECT g.${q(g.roleId)} AS role_id, r.${q(r.name)} AS role_name,
       g.${q(g.departmentId)} AS department_id, d.${q(d.name)} AS department_name,
       g.${q(g.moduleId)} AS module_id, m.${q(m.key)} AS module_key,
       g.${q(g.actions)} AS actions,
       ${g.active ? `g.${q(g.active)}` : "true"} AS active,
       ${g.orgId ? `g.${q(g.orgId)}` : "NULL"} AS org_id,
       ${g.orgId ? `o.${q(o.name)}` : "NULL"} AS org_name${extraSelect(extra, "g")}
FROM ${qt(g.table)} g
JOIN ${qt(r.table)} r ON r.${q(r.id)} = g.${q(g.roleId)}
JOIN ${qt(d.table)} d ON d.${q(d.id)} = g.${q(g.departmentId)}
JOIN ${qt(m.table)} m ON m.${q(m.id)} = g.${q(g.moduleId)}${g.orgId ? `
LEFT JOIN ${qt(o.table)} o ON o.${q(o.id)} = g.${q(g.orgId)}` : ""}
ORDER BY ${orderByPrefix(order, "g")}r.${q(r.name)}, d.${q(d.name)}, m.${q(m.key)}${g.orgId ? `, o.${q(o.name)} NULLS FIRST` : ""}
`;
}

// src/adapters/backends/pg-admin.ts
function createPgAdminRepository(pool, schemaMapping) {
  if (!pool) {
    throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, "pool");
  }
  const mapping = _chunkVMHEGOF3cjs.resolveSchemaMapping.call(void 0, schemaMapping);
  return {
    ...createPgAdminUpdates(pool, mapping),
    async listRoles(opts) {
      const extra = resolveListExtraColumns(opts, "listRoles");
      const result = await pool.query(
        buildListRolesQuery(mapping, extra, resolveListOrderBy(opts, "listRoles"))
      );
      return result.rows.map(
        (r) => withExtra({ id: r.id, name: r.name, isAdmin: r.is_admin }, r, extra)
      );
    },
    async listDepartments(opts) {
      const extra = resolveListExtraColumns(opts, "listDepartments");
      const result = await pool.query(
        buildListDepartmentsQuery(mapping, extra, resolveListOrderBy(opts, "listDepartments"))
      );
      return result.rows.map(
        (r) => withExtra({ id: r.id, name: r.name }, r, extra)
      );
    },
    async listModules(opts) {
      const extra = resolveListExtraColumns(opts, "listModules");
      const result = await pool.query(
        buildListModulesQuery(mapping, extra, resolveListOrderBy(opts, "listModules"))
      );
      return result.rows.map(
        (r) => withExtra({ id: r.id, key: r.key }, r, extra)
      );
    },
    async listUsers(opts) {
      const extra = resolveListExtraColumns(opts, "listUsers");
      const result = await pool.query(
        buildListUsersQuery(mapping, extra, resolveListOrderBy(opts, "listUsers"))
      );
      return result.rows.map(
        (r) => withExtra({ id: r.id, email: r.email, name: r.name }, r, extra)
      );
    },
    async listOrgs(opts) {
      const extra = resolveListExtraColumns(opts, "listOrgs");
      const result = await pool.query(
        buildListOrgsQuery(mapping, extra, resolveListOrderBy(opts, "listOrgs"))
      );
      return result.rows.map(
        (r) => withExtra({ id: r.id, name: r.name }, r, extra)
      );
    },
    async listAssignments(opts) {
      const extra = resolveListExtraColumns(opts, "listAssignments");
      const result = await pool.query(
        buildListAssignmentsQuery(mapping, extra, resolveListOrderBy(opts, "listAssignments"))
      );
      return result.rows.map(
        (r) => withExtra(
          {
            userId: r.user_id,
            userEmail: r.user_email,
            roleId: r.role_id,
            roleName: r.role_name,
            orgId: r.org_id,
            orgName: r.org_name,
            departmentId: r.department_id,
            departmentName: r.department_name,
            active: r.active
          },
          r,
          extra
        )
      );
    },
    async listGrants(opts) {
      const extra = resolveListExtraColumns(opts, "listGrants");
      const result = await pool.query(
        buildListGrantsQuery(mapping, extra, resolveListOrderBy(opts, "listGrants"))
      );
      return result.rows.map(
        (r) => withExtra(
          {
            roleId: r.role_id,
            roleName: r.role_name,
            departmentId: r.department_id,
            departmentName: r.department_name,
            moduleId: r.module_id,
            moduleKey: r.module_key,
            actions: r.actions,
            active: r.active,
            orgId: r.org_id,
            orgName: r.org_name
          },
          r,
          extra
        )
      );
    },
    async upsertUser(id, email, name) {
      const result = await pool.query(buildUpsertUserQuery(mapping), [id, email, name]);
      return result.rows[0];
    },
    async upsertOrg(id, name, extraColumns) {
      const { names, values } = splitExtraColumns(extraColumns, "upsertOrg");
      const result = await pool.query(buildUpsertOrgQuery(mapping, names), [id, name, ...values]);
      return result.rows[0];
    },
    async createRole(name, isAdmin, extraColumns, opts) {
      const { names, values } = splitExtraColumns(extraColumns, "createRole");
      const conflictTarget = resolveConflictTarget(opts, mapping.roles.name, "createRole");
      const result = await pool.query(buildCreateRoleQuery(mapping, names, conflictTarget), [
        _crypto.randomUUID.call(void 0, ),
        name,
        isAdmin,
        ...values
      ]);
      const row = result.rows[0];
      return { id: row.id, name: row.name, isAdmin: row.is_admin };
    },
    async createDepartment(name, extraColumns, opts) {
      const { names, values } = splitExtraColumns(extraColumns, "createDepartment");
      const conflictTarget = resolveConflictTarget(opts, mapping.departments.name, "createDepartment");
      const result = await pool.query(buildCreateDepartmentQuery(mapping, names, conflictTarget), [
        _crypto.randomUUID.call(void 0, ),
        name,
        ...values
      ]);
      return result.rows[0];
    },
    async createModule(key, extraColumns) {
      const { names, values } = splitExtraColumns(extraColumns, "createModule");
      const result = await pool.query(buildCreateModuleQuery(mapping, names), [_crypto.randomUUID.call(void 0, ), key, ...values]);
      return result.rows[0];
    },
    async listRoleParents(roleId) {
      const result = await pool.query(buildListRoleParentsQuery(mapping), [roleId]);
      return result.rows.map((r) => ({
        id: r.id,
        name: r.name,
        isAdmin: r.is_admin
      }));
    },
    async listRoleAncestors(roleId) {
      return fetchRoleAncestors(pool, mapping, roleId);
    },
    async addRoleParent(input) {
      const { childRoleId, parentRoleId } = input;
      await withRoleParentsWriteLock(pool, mapping, async (db) => {
        const childResult = await db.query(buildGetRoleQuery(mapping), [childRoleId]);
        const childRow = childResult.rows[0];
        if (!childRow) {
          throw _chunkVMHEGOF3cjs.createInvalidReferenceError.call(void 0, "childRoleId", childRoleId);
        }
        if (childRow.is_admin) {
          throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, "roleParents.childRoleId");
        }
        if (childRoleId === parentRoleId) {
          throw _chunkVMHEGOF3cjs.createCyclicRoleInheritanceError.call(void 0, childRoleId, parentRoleId);
        }
        const parentAncestors = await fetchRoleAncestors(db, mapping, parentRoleId);
        if (parentAncestors.some((r) => r.id === childRoleId)) {
          throw _chunkVMHEGOF3cjs.createCyclicRoleInheritanceError.call(void 0, childRoleId, parentRoleId);
        }
        try {
          await db.query(buildAddRoleParentQuery(mapping), [childRoleId, parentRoleId]);
        } catch (err) {
          if (isUniqueViolation(err)) {
            throw _chunkVMHEGOF3cjs.createDuplicateRoleParentError.call(void 0, childRoleId, parentRoleId, err);
          }
          if (isForeignKeyViolation(err)) {
            throw _chunkVMHEGOF3cjs.createInvalidReferenceError.call(void 0, "parentRoleId", parentRoleId, err);
          }
          throw err;
        }
      });
    },
    async removeRoleParent(input) {
      const result = await pool.query(buildRemoveRoleParentQuery(mapping), [
        input.childRoleId,
        input.parentRoleId
      ]);
      return (_nullishCoalesce(result.rowCount, () => ( 0))) > 0;
    }
  };
}

// src/adapters/backends/pg-row-policies.ts


// src/engine/row-policies/validation.ts
var IDENTIFIER_PATTERN2 = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
function assertPolicyIdentifier2(value, label) {
  if (typeof value !== "string" || !IDENTIFIER_PATTERN2.test(value)) {
    throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, label);
  }
  return value;
}
function assertUuidLike2(value, label) {
  if (typeof value !== "string" || value.length === 0) {
    throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, label);
  }
  return value;
}
function isConstraintValue(value) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  return typeof value === "number" && Number.isFinite(value);
}
function validateAndNormalizeConstraints(constraints, labelPrefix = "rowPolicy.constraints") {
  const raw = constraints;
  if (raw == null || typeof raw !== "object" || Array.isArray(raw)) {
    throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, labelPrefix);
  }
  const entries = Object.entries(raw);
  const out = {};
  for (const [column, values] of entries) {
    assertPolicyIdentifier2(column, `${labelPrefix}.${column}`);
    if (!Array.isArray(values) || values.length === 0) {
      throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, `${labelPrefix}.${column} (allowed values must be a non-empty array)`);
    }
    if (!values.every(isConstraintValue)) {
      throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, `${labelPrefix}.${column}`);
    }
    out[column] = values;
  }
  return out;
}

// src/adapters/backends/pg-row-policies.ts
var IDENTIFIER_PATTERN3 = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
function assertStoreIdentifier(value, label) {
  if (!IDENTIFIER_PATTERN3.test(value)) throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, label);
  return value;
}
function resolveStore(opts = {}) {
  const schema = assertStoreIdentifier(_nullishCoalesce(opts.schema, () => ( "public")), "rowPolicy.store.schema");
  const policyTable = assertStoreIdentifier(
    _nullishCoalesce(opts.policyTable, () => ( "row_policies")),
    "rowPolicy.store.policyTable"
  );
  return { schema, policyTable };
}
function toPolicy(row) {
  return {
    id: row.id,
    tableName: row.table_name,
    roleId: row.role_id,
    orgId: row.org_id,
    departmentId: row.department_id,
    constraints: _nullishCoalesce(row.constraints, () => ( {}))
  };
}
function createPgRowPolicyRepository(db, opts = {}) {
  if (typeof db.query !== "function") {
    throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, "rowPolicy.db");
  }
  const { schema, policyTable } = resolveStore(opts);
  const q = _chunkVMHEGOF3cjs.quoteIdent;
  const table = `${q(schema)}.${q(policyTable)}`;
  return {
    async createPolicy(input) {
      const tableName = assertPolicyIdentifier2(input.tableName, "rowPolicy.tableName");
      const roleId = assertUuidLike2(input.roleId, "rowPolicy.roleId");
      const orgId = _nullishCoalesce(input.orgId, () => ( null));
      const departmentId = _nullishCoalesce(input.departmentId, () => ( null));
      const constraints = validateAndNormalizeConstraints(input.constraints);
      const id = _crypto.randomUUID.call(void 0, );
      const { rows } = await db.query(
        `INSERT INTO ${table} (id, table_name, role_id, org_id, department_id, constraints)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb)
         RETURNING id, table_name, role_id, org_id, department_id, constraints`,
        [id, tableName, roleId, orgId, departmentId, JSON.stringify(constraints)]
      );
      const row = rows[0];
      if (!row) throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, "rowPolicy.create returned no row");
      return toPolicy(row);
    },
    async updatePolicy(input) {
      const id = assertUuidLike2(input.id, "rowPolicy.id");
      const existing = await this.getPolicy(id);
      if (!existing) return null;
      const roleId = input.roleId !== void 0 ? assertUuidLike2(input.roleId, "rowPolicy.roleId") : existing.roleId;
      const orgId = input.orgId !== void 0 ? input.orgId : existing.orgId;
      const departmentId = input.departmentId !== void 0 ? input.departmentId : existing.departmentId;
      const constraints = input.constraints !== void 0 ? validateAndNormalizeConstraints(input.constraints) : existing.constraints;
      const { rows } = await db.query(
        `UPDATE ${table}
         SET role_id = $2, org_id = $3, department_id = $4, constraints = $5::jsonb
         WHERE id = $1
         RETURNING id, table_name, role_id, org_id, department_id, constraints`,
        [id, roleId, _nullishCoalesce(orgId, () => ( null)), _nullishCoalesce(departmentId, () => ( null)), JSON.stringify(constraints)]
      );
      return rows[0] ? toPolicy(rows[0]) : null;
    },
    async deletePolicy(id) {
      const pid = assertUuidLike2(id, "rowPolicy.id");
      const res = await db.query(`DELETE FROM ${table} WHERE id = $1`, [pid]);
      return (_nullishCoalesce(res.rowCount, () => ( 0))) > 0;
    },
    async getPolicy(id) {
      const pid = assertUuidLike2(id, "rowPolicy.id");
      const { rows } = await db.query(
        `SELECT id, table_name, role_id, org_id, department_id, constraints FROM ${table} WHERE id = $1`,
        [pid]
      );
      return rows[0] ? toPolicy(rows[0]) : null;
    },
    async listPolicies(filter = {}) {
      const conds = [];
      const params = [];
      if (filter.tableName !== void 0) {
        params.push(assertPolicyIdentifier2(filter.tableName, "rowPolicy.filter.tableName"));
        conds.push(`table_name = $${String(params.length)}`);
      }
      if (filter.roleId !== void 0) {
        params.push(filter.roleId);
        conds.push(`role_id = $${String(params.length)}`);
      }
      if (filter.orgId !== void 0) {
        if (filter.orgId === null) {
          conds.push(`org_id IS NULL`);
        } else {
          params.push(filter.orgId);
          conds.push(`org_id = $${String(params.length)}`);
        }
      }
      if (filter.departmentId !== void 0) {
        if (filter.departmentId === null) {
          conds.push(`department_id IS NULL`);
        } else {
          params.push(filter.departmentId);
          conds.push(`department_id = $${String(params.length)}`);
        }
      }
      const where = conds.length > 0 ? `WHERE ${conds.join(" AND ")}` : "";
      const { rows } = await db.query(
        `SELECT id, table_name, role_id, org_id, department_id, constraints FROM ${table} ${where} ORDER BY table_name, role_id`,
        params
      );
      return rows.map(toPolicy);
    }
  };
}

// src/adapters/backends/pg-column-policies.ts

var IDENTIFIER_PATTERN4 = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
function assertStoreIdentifier2(value, label) {
  if (!IDENTIFIER_PATTERN4.test(value)) throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, label);
  return value;
}
function resolveStore2(opts = {}) {
  const schema = assertStoreIdentifier2(
    _nullishCoalesce(_nullishCoalesce(opts.schema, () => ( _optionalChain([opts, 'access', _10 => _10.location, 'optionalAccess', _11 => _11.schema]))), () => ( "public")),
    "columnPolicy.store.schema"
  );
  const policyTable = assertStoreIdentifier2(
    _nullishCoalesce(_nullishCoalesce(opts.policyTable, () => ( _optionalChain([opts, 'access', _12 => _12.location, 'optionalAccess', _13 => _13.policyTable]))), () => ( "column_policies")),
    "columnPolicy.store.policyTable"
  );
  return { schema, policyTable };
}
function toPolicy2(row) {
  return {
    id: row.id,
    tableName: row.table_name,
    columnName: row.column_name,
    roleId: row.role_id,
    orgId: row.org_id,
    departmentId: row.department_id,
    canRead: row.can_read,
    canWrite: row.can_write
  };
}
function createPgColumnPolicyRepository(db, opts = {}) {
  if (typeof db.query !== "function") {
    throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, "columnPolicy.db");
  }
  const { schema, policyTable } = resolveStore2(opts);
  const q = _chunkVMHEGOF3cjs.quoteIdent;
  const table = `${q(schema)}.${q(policyTable)}`;
  return {
    async createPolicy(input) {
      const tableName = _chunkVMHEGOF3cjs.assertPolicyIdentifier.call(void 0, input.tableName, "columnPolicy.tableName");
      const columnName = _chunkVMHEGOF3cjs.assertPolicyIdentifier.call(void 0, input.columnName, "columnPolicy.columnName");
      const roleId = _chunkVMHEGOF3cjs.assertUuidLike.call(void 0, input.roleId, "columnPolicy.roleId");
      const orgId = _nullishCoalesce(input.orgId, () => ( null));
      const departmentId = _nullishCoalesce(input.departmentId, () => ( null));
      const canRead = _nullishCoalesce(input.canRead, () => ( true));
      const canWrite = _nullishCoalesce(input.canWrite, () => ( false));
      const id = _crypto.randomUUID.call(void 0, );
      const { rows } = await db.query(
        `INSERT INTO ${table} (id, table_name, column_name, role_id, org_id, department_id, can_read, can_write)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id, table_name, column_name, role_id, org_id, department_id, can_read, can_write`,
        [id, tableName, columnName, roleId, orgId, departmentId, canRead, canWrite]
      );
      const row = rows[0];
      if (!row) throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, "columnPolicy.create returned no row");
      return toPolicy2(row);
    },
    async updatePolicy(input) {
      const id = _chunkVMHEGOF3cjs.assertUuidLike.call(void 0, input.id, "columnPolicy.id");
      const existing = await this.getPolicy(id);
      if (!existing) return null;
      const roleId = input.roleId !== void 0 ? _chunkVMHEGOF3cjs.assertUuidLike.call(void 0, input.roleId, "columnPolicy.roleId") : existing.roleId;
      const orgId = input.orgId !== void 0 ? input.orgId : existing.orgId;
      const departmentId = input.departmentId !== void 0 ? input.departmentId : existing.departmentId;
      const canRead = _nullishCoalesce(input.canRead, () => ( existing.canRead));
      const canWrite = _nullishCoalesce(input.canWrite, () => ( existing.canWrite));
      const { rows } = await db.query(
        `UPDATE ${table}
         SET role_id = $2, org_id = $3, department_id = $4, can_read = $5, can_write = $6
         WHERE id = $1
         RETURNING id, table_name, column_name, role_id, org_id, department_id, can_read, can_write`,
        [id, roleId, _nullishCoalesce(orgId, () => ( null)), _nullishCoalesce(departmentId, () => ( null)), canRead, canWrite]
      );
      return rows[0] ? toPolicy2(rows[0]) : null;
    },
    async deletePolicy(id) {
      const pid = _chunkVMHEGOF3cjs.assertUuidLike.call(void 0, id, "columnPolicy.id");
      const res = await db.query(`DELETE FROM ${table} WHERE id = $1`, [pid]);
      return (_nullishCoalesce(res.rowCount, () => ( 0))) > 0;
    },
    async getPolicy(id) {
      const pid = _chunkVMHEGOF3cjs.assertUuidLike.call(void 0, id, "columnPolicy.id");
      const { rows } = await db.query(
        `SELECT id, table_name, column_name, role_id, org_id, department_id, can_read, can_write FROM ${table} WHERE id = $1`,
        [pid]
      );
      return rows[0] ? toPolicy2(rows[0]) : null;
    },
    async listPolicies(filter = {}) {
      const conds = [];
      const params = [];
      if (filter.tableName !== void 0) {
        params.push(_chunkVMHEGOF3cjs.assertPolicyIdentifier.call(void 0, filter.tableName, "columnPolicy.filter.tableName"));
        conds.push(`table_name = $${String(params.length)}`);
      }
      if (filter.columnName !== void 0) {
        params.push(_chunkVMHEGOF3cjs.assertPolicyIdentifier.call(void 0, filter.columnName, "columnPolicy.filter.columnName"));
        conds.push(`column_name = $${String(params.length)}`);
      }
      if (filter.roleId !== void 0) {
        params.push(filter.roleId);
        conds.push(`role_id = $${String(params.length)}`);
      }
      if (filter.orgId !== void 0) {
        if (filter.orgId === null) {
          conds.push(`org_id IS NULL`);
        } else {
          params.push(filter.orgId);
          conds.push(`org_id = $${String(params.length)}`);
        }
      }
      if (filter.departmentId !== void 0) {
        if (filter.departmentId === null) {
          conds.push(`department_id IS NULL`);
        } else {
          params.push(filter.departmentId);
          conds.push(`department_id = $${String(params.length)}`);
        }
      }
      const where = conds.length > 0 ? `WHERE ${conds.join(" AND ")}` : "";
      const { rows } = await db.query(
        `SELECT id, table_name, column_name, role_id, org_id, department_id, can_read, can_write FROM ${table} ${where} ORDER BY table_name, column_name`,
        params
      );
      return rows.map(toPolicy2);
    }
  };
}

// src/adapters/backends/pg-user-row-introspection.ts
var COMPARABLE_TYPES = /* @__PURE__ */ new Set([
  "text",
  "varchar",
  "bpchar",
  "uuid",
  "int2",
  "int4",
  "int8",
  "numeric",
  "bool"
]);
var USER_ID_TYPES = /* @__PURE__ */ new Set(["uuid", "text", "varchar"]);
var P = "userRowPolicy";
function columnRefs(p) {
  const s = p.support;
  const support = (field, column) => ({
    field: `${P}.support.${field}`,
    tableField: `${P}.support.table`,
    schema: s.schema,
    table: s.table,
    column
  });
  const refs = [
    {
      field: `${P}.targetColumn`,
      tableField: `${P}.table`,
      schema: p.table.schema,
      table: p.table.name,
      column: p.targetColumn
    },
    support("userColumn", s.userColumn),
    support("valueColumn", s.valueColumn)
  ];
  if (s.keyColumn !== null) refs.push(support("keyColumn", s.keyColumn));
  if (s.scope !== null) refs.push(support("scope.column", s.scope.column));
  const j = p.junction;
  if (j !== null) {
    const junction = (field, column) => ({
      field: `${P}.junction.${field}`,
      tableField: `${P}.junction.table`,
      schema: j.schema,
      table: j.table,
      column
    });
    refs.push(junction("userColumn", j.userColumn), junction("keyColumn", j.keyColumn));
  }
  return refs;
}
async function lookupColumns(db, refs) {
  const { rows } = await db.query(
    `SELECT v.ord::text AS ord,
            c.oid IS NOT NULL AS table_exists,
            a.attnum IS NOT NULL AS column_exists,
            t.typname,
            t.typcategory = 'A' AS is_array,
            et.typname AS elem_typname
       FROM unnest($1::text[], $2::text[], $3::text[]) WITH ORDINALITY AS v(sch, tbl, col, ord)
       LEFT JOIN pg_catalog.pg_namespace n ON n.nspname = v.sch
       LEFT JOIN pg_catalog.pg_class c
              ON c.relnamespace = n.oid AND c.relname = v.tbl AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
       LEFT JOIN pg_catalog.pg_attribute a
              ON a.attrelid = c.oid AND a.attname = v.col AND a.attnum > 0 AND NOT a.attisdropped
       LEFT JOIN pg_catalog.pg_type t ON t.oid = a.atttypid
       LEFT JOIN pg_catalog.pg_type et ON et.oid = t.typelem AND t.typcategory = 'A'
      ORDER BY v.ord`,
    [refs.map((r) => r.schema), refs.map((r) => r.table), refs.map((r) => r.column)]
  );
  return refs.map((ref, i) => {
    const row = rows[i];
    if (!_optionalChain([row, 'optionalAccess', _14 => _14.table_exists])) throw _chunkVMHEGOF3cjs.createInvalidReferenceError.call(void 0, ref.tableField, `${ref.schema}.${ref.table}`);
    if (!row.column_exists || row.typname === null) {
      throw _chunkVMHEGOF3cjs.createInvalidReferenceError.call(void 0, ref.field, `${ref.schema}.${ref.table}.${ref.column}`);
    }
    return { typname: row.typname, isArray: row.is_array === true, elemTypname: row.elem_typname };
  });
}
function resolveKind(declared, info, ref) {
  const value = `${ref.schema}.${ref.table}.${ref.column}`;
  if (declared === "scalar") {
    if (info.isArray) throw _chunkVMHEGOF3cjs.createInvalidReferenceError.call(void 0, ref.field, value);
    return "scalar";
  }
  if (info.isArray) return "pg_array";
  if (info.typname === "jsonb") return "jsonb_array";
  throw _chunkVMHEGOF3cjs.createInvalidReferenceError.call(void 0, ref.field, value);
}
function assertComparable(typname, field) {
  if (typname === null || !COMPARABLE_TYPES.has(typname)) throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, field);
}
function assertUserIdType(typname, field) {
  if (typname === null || !USER_ID_TYPES.has(typname)) throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, field);
}
async function checkPolicyAgainstCatalog(db, p) {
  const refs = columnRefs(p);
  const info = await lookupColumns(db, refs);
  const [target, user, value] = [info[0], info[1], info[2]];
  const [targetRef, userRef, valueRef] = [refs[0], refs[1], refs[2]];
  assertComparable(target.isArray ? null : target.typname, targetRef.field);
  const userKind = resolveKind(p.support.userKind, user, userRef);
  if (p.junction === null && userKind === "scalar") assertUserIdType(user.typname, userRef.field);
  if (p.junction === null && userKind === "pg_array") assertUserIdType(user.elemTypname, userRef.field);
  if (p.junction !== null) {
    const [junctionUser] = [info[refs.length - 2]];
    assertUserIdType(junctionUser.isArray ? null : junctionUser.typname, `${P}.junction.userColumn`);
  }
  const valueKind = resolveKind(p.support.valueKind, value, valueRef);
  if (valueKind === "scalar") assertComparable(value.typname, valueRef.field);
  if (valueKind === "pg_array") assertComparable(value.elemTypname, valueRef.field);
  return { userKind, valueKind };
}
async function checkNoRecursion(db, policyTable, p, excludeId) {
  const key = (schema, table) => `${schema}.${table}`;
  const target = key(p.table.schema, p.table.name);
  const support = key(p.support.schema, p.support.table);
  const junction = p.junction ? key(p.junction.schema, p.junction.table) : null;
  if (support === target) throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, `${P}.support.table`);
  if (junction === target) throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, `${P}.junction.table`);
  const { rows } = await db.query(
    `SELECT id::text AS id,
            table_schema || '.' || table_name AS protected_table,
            support_schema || '.' || support_table AS support_table,
            CASE WHEN junction_table IS NULL THEN NULL ELSE junction_schema || '.' || junction_table END
              AS junction_table
       FROM ${policyTable}
      WHERE $1::uuid IS NULL OR id <> $1::uuid`,
    [excludeId]
  );
  const protectedTables = new Set(rows.map((r) => r.protected_table));
  const helperTables = new Set(rows.flatMap((r) => [r.support_table, _nullishCoalesce(r.junction_table, () => ( ""))]));
  if (protectedTables.has(support)) throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, `${P}.support.table`);
  if (junction !== null && protectedTables.has(junction)) throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, `${P}.junction.table`);
  if (helperTables.has(target)) throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, `${P}.table`);
}

// src/adapters/backends/pg-user-row-mapping.ts
var publicKind = (k) => k === "scalar" ? "scalar" : "array";
function toNormalized(r) {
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
      scope: r.scope_column !== null && r.scope_value !== null ? { column: r.scope_column, value: r.scope_value } : null
    },
    junction: r.junction_table !== null && r.junction_schema !== null && r.junction_user_column !== null && r.junction_key_column !== null ? {
      schema: r.junction_schema,
      table: r.junction_table,
      userColumn: r.junction_user_column,
      keyColumn: r.junction_key_column
    } : null,
    whenNoRecord: r.when_no_record,
    whenNoIdentity: r.when_no_identity,
    bypassRoleIds: r.bypass_role_ids,
    active: r.active
  };
}
function toPolicy3(r) {
  return {
    id: r.id,
    ...toNormalized(r),
    enforced: r.enforced,
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
    createdBy: r.created_by,
    updatedBy: r.updated_by
  };
}
function writeValues(p, kinds) {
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
    _nullishCoalesce(_optionalChain([p, 'access', _15 => _15.support, 'access', _16 => _16.scope, 'optionalAccess', _17 => _17.column]), () => ( null)),
    _nullishCoalesce(_optionalChain([p, 'access', _18 => _18.support, 'access', _19 => _19.scope, 'optionalAccess', _20 => _20.value]), () => ( null)),
    _nullishCoalesce(_optionalChain([p, 'access', _21 => _21.junction, 'optionalAccess', _22 => _22.schema]), () => ( null)),
    _nullishCoalesce(_optionalChain([p, 'access', _23 => _23.junction, 'optionalAccess', _24 => _24.table]), () => ( null)),
    _nullishCoalesce(_optionalChain([p, 'access', _25 => _25.junction, 'optionalAccess', _26 => _26.userColumn]), () => ( null)),
    _nullishCoalesce(_optionalChain([p, 'access', _27 => _27.junction, 'optionalAccess', _28 => _28.keyColumn]), () => ( null)),
    p.whenNoRecord,
    p.whenNoIdentity,
    p.bypassRoleIds,
    p.active
  ];
}
var WRITE_COLUMNS = [
  "table_schema",
  "table_name",
  "target_column",
  "support_schema",
  "support_table",
  "support_user_column",
  "support_user_kind",
  "support_value_column",
  "support_value_kind",
  "support_key_column",
  "scope_column",
  "scope_value",
  "junction_schema",
  "junction_table",
  "junction_user_column",
  "junction_key_column",
  "when_no_record",
  "when_no_identity",
  "bypass_role_ids",
  "active"
];

// src/engine/user-row-policies/validation.ts
var IDENTIFIER_PATTERN5 = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
var UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
var FIELD = "userRowPolicy";
function assertIdentifier2(value, field) {
  if (typeof value !== "string" || !IDENTIFIER_PATTERN5.test(value)) throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, field);
  return value;
}
function assertNoMatch(value, field) {
  if (value !== "deny" && value !== "allow") throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, field);
  return value;
}
function assertKind(value, field) {
  if (value !== "scalar" && value !== "array") throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, field);
  return value;
}
function assertBoolean(value, field) {
  if (typeof value !== "boolean") throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, field);
  return value;
}
function assertRoleIds(value, field) {
  if (!Array.isArray(value)) throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, field);
  value.forEach((id, i) => {
    if (typeof id !== "string" || !UUID_PATTERN.test(id)) throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, `${field}[${i}]`);
  });
  return [...new Set(value)];
}
function validateNormalizedPolicy(p) {
  assertIdentifier2(p.table.schema, `${FIELD}.table.schema`);
  assertIdentifier2(p.table.name, `${FIELD}.table.name`);
  assertIdentifier2(p.targetColumn, `${FIELD}.targetColumn`);
  const s = p.support;
  assertIdentifier2(s.schema, `${FIELD}.support.schema`);
  assertIdentifier2(s.table, `${FIELD}.support.table`);
  assertIdentifier2(s.userColumn, `${FIELD}.support.userColumn`);
  assertKind(s.userKind, `${FIELD}.support.userKind`);
  assertIdentifier2(s.valueColumn, `${FIELD}.support.valueColumn`);
  assertKind(s.valueKind, `${FIELD}.support.valueKind`);
  if (s.keyColumn !== null) assertIdentifier2(s.keyColumn, `${FIELD}.support.keyColumn`);
  if (s.scope !== null) {
    assertIdentifier2(s.scope.column, `${FIELD}.support.scope.column`);
    if (typeof s.scope.value !== "string") throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, `${FIELD}.support.scope.value`);
  }
  const j = p.junction;
  if (j !== null) {
    assertIdentifier2(j.schema, `${FIELD}.junction.schema`);
    assertIdentifier2(j.table, `${FIELD}.junction.table`);
    assertIdentifier2(j.userColumn, `${FIELD}.junction.userColumn`);
    assertIdentifier2(j.keyColumn, `${FIELD}.junction.keyColumn`);
    if (s.keyColumn === null) throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, `${FIELD}.support.keyColumn`);
    if (s.userKind !== "scalar") throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, `${FIELD}.support.userKind`);
  } else if (s.keyColumn !== null) {
    throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, `${FIELD}.junction`);
  }
  assertNoMatch(p.whenNoRecord, `${FIELD}.whenNoRecord`);
  assertNoMatch(p.whenNoIdentity, `${FIELD}.whenNoIdentity`);
  const bypassRoleIds = assertRoleIds(p.bypassRoleIds, `${FIELD}.bypassRoleIds`);
  assertBoolean(p.active, `${FIELD}.active`);
  return { ...p, bypassRoleIds };
}

// src/engine/user-row-policies/normalize.ts
var DEFAULT_SCHEMA = "public";
function isObject(value) {
  return value != null && typeof value === "object" && !Array.isArray(value);
}
function normalizeTable(table) {
  if (!isObject(table)) throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, `${FIELD}.table`);
  return { schema: _nullishCoalesce(table.schema, () => ( DEFAULT_SCHEMA)), name: table.name };
}
function normalizeSupport(support) {
  if (!isObject(support)) throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, `${FIELD}.support`);
  if (support.scope !== void 0 && !isObject(support.scope)) {
    throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, `${FIELD}.support.scope`);
  }
  return {
    schema: _nullishCoalesce(support.schema, () => ( DEFAULT_SCHEMA)),
    table: support.table,
    userColumn: support.userColumn,
    userKind: _nullishCoalesce(support.userKind, () => ( "scalar")),
    valueColumn: support.valueColumn,
    valueKind: _nullishCoalesce(support.valueKind, () => ( "scalar")),
    keyColumn: _nullishCoalesce(support.keyColumn, () => ( null)),
    scope: support.scope ? { column: support.scope.column, value: support.scope.value } : null
  };
}
function normalizeJunction(junction) {
  if (junction == null) return null;
  if (!isObject(junction)) throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, `${FIELD}.junction`);
  return {
    schema: _nullishCoalesce(junction.schema, () => ( DEFAULT_SCHEMA)),
    table: junction.table,
    userColumn: junction.userColumn,
    keyColumn: junction.keyColumn
  };
}
function normalizeCreateInput(input) {
  if (!isObject(input)) throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, FIELD);
  return validateNormalizedPolicy({
    table: normalizeTable(input.table),
    targetColumn: input.targetColumn,
    support: normalizeSupport(input.support),
    junction: normalizeJunction(input.junction),
    whenNoRecord: _nullishCoalesce(input.whenNoRecord, () => ( "deny")),
    whenNoIdentity: _nullishCoalesce(input.whenNoIdentity, () => ( "deny")),
    bypassRoleIds: _nullishCoalesce(input.bypassRoleIds, () => ( [])),
    active: _nullishCoalesce(input.active, () => ( true))
  });
}
function mergeUpdate(stored, patch) {
  if (!isObject(patch)) throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, FIELD);
  return validateNormalizedPolicy({
    table: patch.table !== void 0 ? normalizeTable(patch.table) : stored.table,
    targetColumn: _nullishCoalesce(patch.targetColumn, () => ( stored.targetColumn)),
    support: patch.support !== void 0 ? normalizeSupport(patch.support) : stored.support,
    junction: patch.junction !== void 0 ? normalizeJunction(patch.junction) : stored.junction,
    whenNoRecord: _nullishCoalesce(patch.whenNoRecord, () => ( stored.whenNoRecord)),
    whenNoIdentity: _nullishCoalesce(patch.whenNoIdentity, () => ( stored.whenNoIdentity)),
    bypassRoleIds: _nullishCoalesce(patch.bypassRoleIds, () => ( stored.bypassRoleIds)),
    active: _nullishCoalesce(patch.active, () => ( stored.active))
  });
}

// src/adapters/backends/pg-user-row-policies.ts
var IDENTIFIER_PATTERN6 = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
var GUC_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*(\.[a-zA-Z_][a-zA-Z0-9_]*)*$/;
var UUID_PATTERN2 = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function assertIdentifier3(value, field) {
  if (typeof value !== "string" || !IDENTIFIER_PATTERN6.test(value)) throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, field);
  return value;
}
function asPool(db) {
  const candidate = db;
  return typeof candidate.connect === "function" && typeof candidate.release !== "function" ? db : null;
}
function createPgUserRowPolicyRepository(db, opts = {}) {
  if (typeof db.query !== "function") {
    throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, "userRowPolicy.db");
  }
  const schema = assertIdentifier3(_nullishCoalesce(opts.schema, () => ( "public")), "userRowPolicy.store.schema");
  const policyTable = assertIdentifier3(
    _nullishCoalesce(opts.policyTable, () => ( "user_row_policies")),
    "userRowPolicy.store.policyTable"
  );
  const policyName = assertIdentifier3(
    _nullishCoalesce(opts.policyName, () => ( _chunkVMHEGOF3cjs.USER_ROW_ACCESS_POLICY)),
    "userRowPolicy.store.policyName"
  );
  const userIdGuc = _nullishCoalesce(_optionalChain([opts, 'access', _29 => _29.session, 'optionalAccess', _30 => _30.userIdGuc]), () => ( _chunkVMHEGOF3cjs.DEFAULT_SESSION.userIdGuc));
  if (!GUC_PATTERN.test(userIdGuc)) throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, "userRowPolicy.session.userIdGuc");
  const q = _chunkVMHEGOF3cjs.quoteIdent;
  const table = `${q(schema)}.${q(policyTable)}`;
  const filterFn = `${q(schema)}.${q("zg_user_row_filter")}`;
  const select = `SELECT p.*, EXISTS (
      SELECT 1
        FROM pg_catalog.pg_class c
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_catalog.pg_policy pol ON pol.polrelid = c.oid
       WHERE n.nspname = p.table_schema AND c.relname = p.table_name
         AND c.relrowsecurity AND pol.polname = '${policyName}'
    ) AS enforced
    FROM ${table} p`;
  async function getPolicy(id) {
    if (typeof id !== "string" || !UUID_PATTERN2.test(id)) return null;
    const { rows } = await db.query(`${select} WHERE p.id = $1::uuid`, [id]);
    return rows[0] ? toPolicy3(rows[0]) : null;
  }
  async function validateForWrite(p, excludeId) {
    const kinds = await checkPolicyAgainstCatalog(db, p);
    await checkNoRecursion(db, table, p, excludeId);
    return kinds;
  }
  return {
    async createPolicy(input) {
      const p = normalizeCreateInput(input);
      const kinds = await validateForWrite(p, null);
      const values = writeValues(p, kinds);
      const { rows } = await db.query(
        `INSERT INTO ${table} (${WRITE_COLUMNS.join(", ")})
         VALUES (${WRITE_COLUMNS.map((_, i) => `$${String(i + 1)}`).join(", ")})
         RETURNING id::text AS id`,
        values
      );
      const created = rows[0] ? await getPolicy(rows[0].id) : null;
      if (!created) throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, "userRowPolicy.create returned no row");
      return created;
    },
    async updatePolicy(input) {
      const raw = input;
      if (raw == null || typeof raw !== "object") throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, "userRowPolicy");
      if (typeof input.id !== "string" || !UUID_PATTERN2.test(input.id)) return null;
      const { rows } = await db.query(`${select} WHERE p.id = $1::uuid`, [input.id]);
      const stored = rows[0];
      if (!stored) return null;
      const p = mergeUpdate(toNormalized(stored), input);
      const kinds = await validateForWrite(p, input.id);
      const values = writeValues(p, kinds);
      const set = WRITE_COLUMNS.map((c, i) => `${c} = $${String(i + 2)}`).join(", ");
      const res = await db.query(`UPDATE ${table} SET ${set} WHERE id = $1::uuid`, [input.id, ...values]);
      return (_nullishCoalesce(res.rowCount, () => ( 0))) > 0 ? getPolicy(input.id) : null;
    },
    async deletePolicy(id) {
      if (typeof id !== "string" || !UUID_PATTERN2.test(id)) return false;
      const res = await db.query(`DELETE FROM ${table} WHERE id = $1::uuid`, [id]);
      return (_nullishCoalesce(res.rowCount, () => ( 0))) > 0;
    },
    getPolicy,
    async listPolicies(filter = {}) {
      const conds = [];
      const params = [];
      if (filter.table !== void 0) {
        params.push(assertIdentifier3(_nullishCoalesce(filter.table.schema, () => ( "public")), "userRowPolicy.filter.table.schema"));
        params.push(assertIdentifier3(filter.table.name, "userRowPolicy.filter.table.name"));
        conds.push(
          `p.table_schema = $${String(params.length - 1)} AND p.table_name = $${String(params.length)}`
        );
      }
      if (filter.active !== void 0) {
        params.push(filter.active);
        conds.push(`p.active = $${String(params.length)}`);
      }
      const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
      const { rows } = await db.query(
        `${select} ${where} ORDER BY p.table_schema, p.table_name, p.created_at, p.id`,
        params
      );
      return rows.map(toPolicy3);
    },
    async resolveDecision(input) {
      const pool = asPool(db);
      if (!pool) throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, "userRowPolicy.db (resolveDecision needs a Pool)");
      const tSchema = assertIdentifier3(_nullishCoalesce(input.table.schema, () => ( "public")), "userRowPolicy.table.schema");
      const tName = assertIdentifier3(input.table.name, "userRowPolicy.table.name");
      if (input.userId !== null && typeof input.userId !== "string") {
        throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, "userRowPolicy.userId");
      }
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT pg_catalog.set_config($1, $2, true)", [userIdGuc, _nullishCoalesce(input.userId, () => ( ""))]);
        const { rows } = await client.query(`SELECT ${filterFn}($1, $2) AS d`, [
          tSchema,
          tName
        ]);
        return _chunkVMHEGOF3cjs.parseUserRowDecision.call(void 0, _optionalChain([rows, 'access', _31 => _31[0], 'optionalAccess', _32 => _32.d]));
      } finally {
        let broken;
        await client.query("ROLLBACK").catch((err) => {
          broken = err instanceof Error ? err : new Error(String(err));
        });
        client.release(broken);
      }
    }
  };
}

// src/adapters/backends/pg-module-field-catalog.ts

var IDENTIFIER_PATTERN7 = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
var PG_UNIQUE_VIOLATION2 = "23505";
var PG_FOREIGN_KEY_VIOLATION2 = "23503";
function assertStoreIdentifier3(value, label) {
  if (!IDENTIFIER_PATTERN7.test(value)) throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, label);
  return value;
}
function assertNonEmptyString(value, label) {
  if (typeof value !== "string" || value.length === 0) throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, label);
  return value;
}
function assertSqlIdentifier(value, label) {
  if (typeof value !== "string" || !IDENTIFIER_PATTERN7.test(value)) throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, label);
  return value;
}
function resolveStore3(opts = {}) {
  const schema = assertStoreIdentifier3(_nullishCoalesce(opts.schema, () => ( "public")), "moduleFieldCatalog.store.schema");
  const catalogTable = assertStoreIdentifier3(
    _nullishCoalesce(opts.catalogTable, () => ( "module_field_catalog")),
    "moduleFieldCatalog.store.catalogTable"
  );
  return { schema, catalogTable };
}
function pgErrorCode2(err) {
  if (typeof err === "object" && err !== null && "code" in err && typeof err.code === "string") {
    return err.code;
  }
  return void 0;
}
function isUniqueViolation2(err) {
  return pgErrorCode2(err) === PG_UNIQUE_VIOLATION2;
}
function isForeignKeyViolation2(err) {
  return pgErrorCode2(err) === PG_FOREIGN_KEY_VIOLATION2;
}
function toEntry(row) {
  return {
    id: row.id,
    moduleKey: row.module_key,
    fieldKey: row.field_key,
    tableName: row.table_name,
    columnName: row.column_name
  };
}
function createPgModuleFieldCatalogRepository(db, opts = {}) {
  if (typeof db.query !== "function") {
    throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, "moduleFieldCatalog.db");
  }
  const { schema, catalogTable } = resolveStore3(opts);
  const q = _chunkVMHEGOF3cjs.quoteIdent;
  const table = `${q(schema)}.${q(catalogTable)}`;
  return {
    async createEntry(input) {
      const moduleKey = assertNonEmptyString(input.moduleKey, "moduleFieldCatalog.moduleKey");
      const fieldKey = assertNonEmptyString(input.fieldKey, "moduleFieldCatalog.fieldKey");
      const tableName = assertSqlIdentifier(input.tableName, "moduleFieldCatalog.tableName");
      const columnName = assertSqlIdentifier(input.columnName, "moduleFieldCatalog.columnName");
      const id = _crypto.randomUUID.call(void 0, );
      try {
        const { rows } = await db.query(
          `INSERT INTO ${table} (id, module_key, field_key, table_name, column_name)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING id, module_key, field_key, table_name, column_name`,
          [id, moduleKey, fieldKey, tableName, columnName]
        );
        const row = rows[0];
        if (!row) throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, "moduleFieldCatalog.create returned no row");
        return toEntry(row);
      } catch (err) {
        if (isUniqueViolation2(err)) {
          throw _chunkVMHEGOF3cjs.createDuplicateCatalogEntryError.call(void 0, moduleKey, fieldKey, err);
        }
        if (isForeignKeyViolation2(err)) {
          throw _chunkVMHEGOF3cjs.createInvalidReferenceError.call(void 0, "moduleKey", moduleKey, err);
        }
        throw err;
      }
    },
    async updateEntry(input) {
      const id = assertNonEmptyString(input.id, "moduleFieldCatalog.id");
      const existing = await this.getEntry(id);
      if (!existing) return null;
      const tableName = input.tableName !== void 0 ? assertSqlIdentifier(input.tableName, "moduleFieldCatalog.tableName") : existing.tableName;
      const columnName = input.columnName !== void 0 ? assertSqlIdentifier(input.columnName, "moduleFieldCatalog.columnName") : existing.columnName;
      const { rows } = await db.query(
        `UPDATE ${table}
         SET table_name = $2, column_name = $3
         WHERE id = $1
         RETURNING id, module_key, field_key, table_name, column_name`,
        [id, tableName, columnName]
      );
      return rows[0] ? toEntry(rows[0]) : null;
    },
    async deleteEntry(id) {
      const eid = assertNonEmptyString(id, "moduleFieldCatalog.id");
      const res = await db.query(`DELETE FROM ${table} WHERE id = $1`, [eid]);
      return (_nullishCoalesce(res.rowCount, () => ( 0))) > 0;
    },
    async getEntry(id) {
      const eid = assertNonEmptyString(id, "moduleFieldCatalog.id");
      const { rows } = await db.query(
        `SELECT id, module_key, field_key, table_name, column_name FROM ${table} WHERE id = $1`,
        [eid]
      );
      return rows[0] ? toEntry(rows[0]) : null;
    },
    async listEntries(filter = {}) {
      const conds = [];
      const params = [];
      if (filter.moduleKey !== void 0) {
        params.push(assertNonEmptyString(filter.moduleKey, "moduleFieldCatalog.filter.moduleKey"));
        conds.push(`module_key = $${String(params.length)}`);
      }
      const where = conds.length > 0 ? `WHERE ${conds.join(" AND ")}` : "";
      const { rows } = await db.query(
        `SELECT id, module_key, field_key, table_name, column_name FROM ${table} ${where} ORDER BY module_key, field_key`,
        params
      );
      return rows.map(toEntry);
    }
  };
}

// src/adapters/backends/pg.ts
function createPgAdapter(pool, schemaMapping) {
  if (!pool) {
    throw _chunkVMHEGOF3cjs.createConfigError.call(void 0, "pool");
  }
  const mapping = _chunkVMHEGOF3cjs.resolveSchemaMapping.call(void 0, schemaMapping);
  return {
    ...createPgAccessMutations(pool, mapping),
    async findCheckRows(userId, orgId, moduleKey, action) {
      const result = await pool.query(buildCheckQuery(mapping), [userId, orgId, moduleKey, action]);
      return result.rows.map((row) => ({
        departmentId: row.department_id,
        isAdmin: row.is_admin
      }));
    },
    async findExplainRows(userId, orgId, moduleKey) {
      const result = await pool.query(buildExplainRowsQuery(mapping), [userId, orgId, moduleKey]);
      return result.rows.map((row) => ({
        departmentId: row.department_id,
        isAdmin: row.is_admin,
        actions: row.actions
      }));
    },
    async moduleExists(moduleKey) {
      const result = await pool.query(buildModuleExistsQuery(mapping), [moduleKey]);
      return result.rows.length > 0;
    },
    async assignRole(input) {
      try {
        await pool.query(buildAssignRoleQuery(mapping), [
          input.userId,
          input.roleId,
          input.orgId,
          _nullishCoalesce(input.departmentId, () => ( null))
        ]);
      } catch (err) {
        if (isUniqueViolation(err)) {
          throw _chunkVMHEGOF3cjs.createDuplicateAssignmentError.call(void 0, 
            {
              userId: input.userId,
              roleId: input.roleId,
              orgId: input.orgId,
              departmentId: _nullishCoalesce(input.departmentId, () => ( null))
            },
            err
          );
        }
        if (isForeignKeyViolation(err)) {
          const detail = parseForeignKeyDetail(err);
          throw _chunkVMHEGOF3cjs.createInvalidReferenceError.call(void 0, _nullishCoalesce(_optionalChain([detail, 'optionalAccess', _33 => _33.field]), () => ( "(unknown)")), _optionalChain([detail, 'optionalAccess', _34 => _34.value]), err);
        }
        throw err;
      }
    },
    async revokeRole(input) {
      const result = await pool.query(buildRevokeRoleQuery(mapping), [
        input.userId,
        input.roleId,
        input.orgId,
        _nullishCoalesce(input.departmentId, () => ( null))
      ]);
      return (_nullishCoalesce(result.rowCount, () => ( 0))) > 0;
    },
    async copyAssignments(input) {
      try {
        await pool.query(buildCopyAssignmentsQuery(mapping), [
          input.fromUserId,
          input.toUserId,
          _nullishCoalesce(input.orgId, () => ( null)),
          _nullishCoalesce(input.orgId, () => ( null))
        ]);
      } catch (err) {
        if (isForeignKeyViolation(err)) {
          const detail = parseForeignKeyDetail(err);
          throw _chunkVMHEGOF3cjs.createInvalidReferenceError.call(void 0, _nullishCoalesce(_optionalChain([detail, 'optionalAccess', _35 => _35.field]), () => ( "(unknown)")), _optionalChain([detail, 'optionalAccess', _36 => _36.value]), err);
        }
        throw err;
      }
    }
  };
}







exports.createPgAdapter = createPgAdapter; exports.createPgAdminRepository = createPgAdminRepository; exports.createPgColumnPolicyRepository = createPgColumnPolicyRepository; exports.createPgModuleFieldCatalogRepository = createPgModuleFieldCatalogRepository; exports.createPgRowPolicyRepository = createPgRowPolicyRepository; exports.createPgUserRowPolicyRepository = createPgUserRowPolicyRepository;
//# sourceMappingURL=pg.cjs.map