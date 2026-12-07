import { quoteIdent } from '@/engine/schema-mapping.js';

/** Resolved, validated names the two evaluation functions embed (see sql-base.ts). */
export interface UserRowFunctionNames {
  schema: string;
  policyTable: string;
  userIdGuc: string;
  assignments: {
    schema: string;
    table: string;
    userId: string;
    roleId: string;
    active?: string;
  };
}

function quoteLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

/**
 * `zg_user_row_check(d, r)`: the cheap per-row half. `d` is the decision from `zg_user_row_filter` (computed once
 * per statement), `r` the row as `jsonb`. Deny (or anything unrecognised) → false; allow → true; filter → every
 * check's column holds one of its values. A NULL column value never matches, so such rows are hidden from a
 * restricted user.
 */
export function buildCheckFunctionSql(schema: string): string {
  const q = quoteIdent;
  return `CREATE OR REPLACE FUNCTION ${q(schema)}.${q('zg_user_row_check')}(d jsonb, r jsonb) RETURNS boolean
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

/**
 * `zg_user_row_filter(p_schema, p_table)`: the once-per-statement half. Walks the table's active policies (in id
 * order) and returns `{"kind":"deny"}`, `{"kind":"allow"}` or `{"kind":"filter","checks":[{column, values}]}`:
 *
 * 1. no / malformed bound user id → `when_no_identity` (deny returns at once, allow skips the policy);
 * 2. an active assignment to a `bypass_role_ids` role → skip the policy;
 * 3. the user's values, from ONE dynamic query against the support table — identifiers only through `format('%I')`,
 *    the user id and scope value only as `USING` parameters, so stored names can never inject SQL;
 * 4. no values → `when_no_record` (deny returns, allow skips); otherwise add a check.
 *
 * Nothing is cached between statements. A missing support table makes the dynamic query raise: it fails loudly,
 * never open.
 */
export function buildFilterFunctionSql(n: UserRowFunctionNames): string {
  const q = quoteIdent;
  const l = quoteLiteral;
  const policies = `${q(n.schema)}.${q(n.policyTable)}`;
  const a = n.assignments;
  const assignments = `${q(a.schema)}.${q(a.table)}`;
  const activeAssignment = a.active ? `\n          AND a.${q(a.active)}` : '';
  return `CREATE OR REPLACE FUNCTION ${q(n.schema)}.${q('zg_user_row_filter')}(p_schema text, p_table text) RETURNS jsonb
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
