import { describe, expect, it } from 'vitest';
import {
  buildAssignRoleQuery,
  buildCheckQuery,
  buildCopyAssignmentsQuery,
  buildExplainRowsQuery,
} from '@/adapters/backends/pg-check-sql.js';
import { buildRemoveGrantQuery, buildSetGrantsQuery } from '@/adapters/backends/pg-access-mutations.js';
import { buildListAssignmentsQuery, buildListGrantsQuery } from '@/adapters/backends/pg-admin-lists.js';
import { ADMIN_UI_SCHEMA_MAPPING, resolveSchemaMapping } from '@/engine/schema-mapping.js';

const unmapped = resolveSchemaMapping();
const mapped = resolveSchemaMapping(ADMIN_UI_SCHEMA_MAPPING);

// grants.org_id and the two active columns: none may appear when unmapped (R6.4).
// (assignments.org_id is an original column and legitimately appears everywhere.)
const NEW_COLUMN_REFERENCES = [/"active"/, /g\d?\."org_id"/, /\bg2\b/];

describe('generated SQL for an unmapped adapter never references the new columns', () => {
  const builders: [string, (m: typeof unmapped) => string][] = [
    ['check', buildCheckQuery],
    ['explain', buildExplainRowsQuery],
    ['copyAssignments', buildCopyAssignmentsQuery],
    ['assignRole', buildAssignRoleQuery],
    ['setGrants', buildSetGrantsQuery],
    ['removeGrant', (m) => buildRemoveGrantQuery(m)],
    ['listAssignments', buildListAssignmentsQuery],
    ['listGrants', buildListGrantsQuery],
  ];

  it.each(builders)('%s', (_name, build) => {
    const sql = build(unmapped);
    for (const pattern of NEW_COLUMN_REFERENCES) expect(sql).not.toMatch(pattern);
  });

  it('setGrants uses the migration-independent update-then-insert form', () => {
    expect(buildSetGrantsQuery(unmapped)).toMatch(/WITH updated AS/);
    expect(buildSetGrantsQuery(unmapped)).not.toMatch(/ON CONFLICT \(/);
  });
});

describe('generated SQL for a mapped adapter uses them', () => {
  it('check filters active assignments and grants and selects org-aware candidates', () => {
    const sql = buildCheckQuery(mapped);
    expect(sql).toMatch(/a\."active"/);
    expect(sql).toMatch(/g\."active"/);
    expect(sql).toMatch(/g\."org_id" IS NULL OR g\."org_id" = \$2/);
    expect(sql).toMatch(/g2\."org_id" = \$2/);
  });

  it('explain keeps inactive grants as empty-action rows', () => {
    const sql = buildExplainRowsQuery(mapped);
    expect(sql).toMatch(/LEFT JOIN LATERAL unnest/);
    expect(sql).toMatch(/a\."active"/);
  });

  it('closure treats any candidate grant, active or not, as closing the role', () => {
    const closure = buildCheckQuery(mapped).split('granted AS')[0] ?? '';
    expect(closure).toMatch(/NOT EXISTS/);
    expect(closure).toMatch(/"org_id" IS NULL OR/);
    // the active flag must NOT be in the closure's grant lookup
    const notExists = closure.slice(closure.indexOf('NOT EXISTS'));
    expect(notExists).not.toMatch(/g\."active"/);
  });

  it('copyAssignments copies only active source rows', () => {
    expect(buildCopyAssignmentsQuery(mapped)).toMatch(/AND "active"/);
  });

  it('setGrants uses the four-column conflict target', () => {
    expect(buildSetGrantsQuery(mapped)).toMatch(
      /ON CONFLICT \("role_id", "department_id", "module_id", "org_id"\)/
    );
  });

  it('removeGrant adds the org condition, and honours a custom schema and column names', () => {
    expect(buildRemoveGrantQuery(mapped)).toMatch(/"org_id" IS NOT DISTINCT FROM \$4/);
    const custom = resolveSchemaMapping({
      schema: 'access',
      assignments: { active: 'is_enabled' },
      grants: { active: 'enabled', orgId: 'company_id' },
    });
    const sql = buildCheckQuery(custom);
    expect(sql).toMatch(/"access"\."grants"/);
    expect(sql).toMatch(/a\."is_enabled"/);
    expect(sql).toMatch(/g\."enabled"/);
    expect(sql).toMatch(/g\."company_id"/);
  });
});

describe('list builders: extra columns and ordering (qualified in the joined lists)', () => {
  const desc = { column: 'created_at', direction: 'DESC' as const };

  it('listAssignments selects extra columns from the assignments alias and sorts by it first', () => {
    const sql = buildListAssignmentsQuery(unmapped, ['created_at', 'created_by'], desc);
    expect(sql).toContain('a."created_at" AS "extra__created_at"');
    expect(sql).toContain('a."created_by" AS "extra__created_by"');
    expect(sql).toMatch(/ORDER BY a\."created_at" DESC NULLS LAST, u\."email"/);
  });

  it('listGrants selects extra columns from the grants alias and sorts by it first', () => {
    const sql = buildListGrantsQuery(unmapped, ['updated_at'], desc);
    expect(sql).toContain('g."updated_at" AS "extra__updated_at"');
    expect(sql).toMatch(/ORDER BY g\."created_at" DESC NULLS LAST, r\./);
  });

  it('without options the queries are exactly the old ones', () => {
    expect(buildListAssignmentsQuery(unmapped)).not.toContain('extra__');
    expect(buildListAssignmentsQuery(unmapped)).toMatch(/ORDER BY u\."email", o\./);
    expect(buildListGrantsQuery(unmapped)).toMatch(/ORDER BY r\./);
  });
});
