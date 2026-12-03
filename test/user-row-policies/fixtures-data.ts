/**
 * Static data for the user-row-policy real-database suites: fixed ids, the fixture DDL and seed SQL, and one ready
 * policy row per support shape. Imported through `fixtures.ts`; kept separate so that file stays small.
 *
 * Lender codes in `reports`: `L1` (ids 1 and 6), `L2` (2), `L3` (3), `L4` (4) and NULL (5). The support data gives
 * {@link USER_A} a different pair of lenders per shape (see {@link SHAPE_POLICIES}), and nothing at all to
 * {@link USER_B}.
 */

/** Dedicated schema for the policy table, the functions, `reports` and every support table. Dropped on apply. */
export const URP_SCHEMA = 'zg_urp';
/** Cluster-global, non-owner `NOBYPASSRLS` role the suites query as. Created once, re-granted on every apply. */
export const URP_APP_ROLE = 'zg_urp_app';
/** The protected table (in {@link URP_SCHEMA}). */
export const REPORTS_TABLE = 'reports';

/** Has records in every support shape (see {@link SHAPE_POLICIES} for which lenders). */
export const USER_A = 'aaaaaaaa-0000-4000-8000-00000000000a';
/** Has no record in any support table. */
export const USER_B = 'bbbbbbbb-0000-4000-8000-00000000000b';
/** Only "empty" records: empty arrays, `'[]'` jsonb, and a junction team that leads to no lenders. */
export const USER_EMPTY = 'eeeeeeee-0000-4000-8000-00000000000e';
/** Only NULL records: a NULL pair value, NULL arrays, arrays holding only NULLs. */
export const USER_NULLS = 'cccccccc-0000-4000-8000-00000000000c';
/** Has no support records, but an active assignment to {@link BYPASS_ROLE_ID} in {@link ORG_ID}. */
export const USER_ADMIN = 'dddddddd-0000-4000-8000-00000000000d';
/** Seeded in the core `roles` table; use it in `bypass_role_ids`. */
export const BYPASS_ROLE_ID = 'ffffffff-0000-4000-8000-0000000000f1';
/** Seeded in the core `orgs` table (assignments need an org). */
export const ORG_ID = 'ffffffff-0000-4000-8000-0000000000f2';

/** Every fixture user id, for loops in the equivalence suites. */
export const FIXTURE_USERS = [USER_A, USER_B, USER_EMPTY, USER_NULLS, USER_ADMIN] as const;

/** `reports` rows as seeded: id → lender_code. */
export const REPORT_ROWS: readonly { id: number; lenderCode: string | null }[] = [
  { id: 1, lenderCode: 'L1' },
  { id: 2, lenderCode: 'L2' },
  { id: 3, lenderCode: 'L3' },
  { id: 4, lenderCode: 'L4' },
  { id: 5, lenderCode: null },
  { id: 6, lenderCode: 'L1' },
];
/** Every `reports` id, sorted. */
export const ALL_REPORT_IDS = REPORT_ROWS.map((r) => r.id);

/** The `reports` ids whose lender is one of `lenders` (NULL lenders never match), sorted. */
export function reportIdsFor(lenders: readonly string[]): number[] {
  return REPORT_ROWS.filter((r) => r.lenderCode !== null && lenders.includes(r.lenderCode)).map((r) => r.id);
}

/**
 * Fixture tables and seed rows (run after `CREATE SCHEMA`). `region` is the scope column on `user_lenders` and
 * `team_lenders`: USER_A's `L1` pair rows are `north`, its `L2` row is `south`; team 1's lenders are `north`.
 */
export function fixtureTablesSql(s: string): string {
  return `
CREATE TABLE ${s}.reports (id int PRIMARY KEY, lender_code text);
INSERT INTO ${s}.reports VALUES (1, 'L1'), (2, 'L2'), (3, 'L3'), (4, 'L4'), (5, NULL), (6, 'L1');

-- Pair rows (scalar user, scalar varchar value), with a duplicate and a NULL value.
CREATE TABLE ${s}.user_lenders (user_id uuid NOT NULL, lender_code varchar(20), region text);
INSERT INTO ${s}.user_lenders VALUES
  ('${USER_A}', 'L1', 'north'), ('${USER_A}', 'L1', 'north'), ('${USER_A}', 'L2', 'south'),
  ('${USER_NULLS}', NULL, 'north');

-- Values as text[] per user.
CREATE TABLE ${s}.user_lender_arrays (user_id uuid NOT NULL, lender_codes text[]);
INSERT INTO ${s}.user_lender_arrays VALUES
  ('${USER_A}', '{L1,L3,L1}'), ('${USER_EMPTY}', '{}'), ('${USER_NULLS}', NULL), ('${USER_NULLS}', '{NULL}');

-- Values as a jsonb array per user (a non-array jsonb counts as empty).
CREATE TABLE ${s}.user_lender_json (user_id uuid NOT NULL, lender_codes jsonb);
INSERT INTO ${s}.user_lender_json VALUES
  ('${USER_A}', '["L2", "L3"]'), ('${USER_EMPTY}', '[]'), ('${USER_NULLS}', NULL), ('${USER_NULLS}', '[null]'),
  ('${USER_NULLS}', '"L1"');

-- Users as uuid[] per value.
CREATE TABLE ${s}.lender_managers (lender_code text NOT NULL, manager_ids uuid[]);
INSERT INTO ${s}.lender_managers VALUES
  ('L1', ARRAY['${USER_A}']::uuid[]), ('L4', ARRAY['${USER_A}', '${USER_ADMIN}']::uuid[]),
  ('L2', '{}'), ('L3', NULL), ('L3', '{NULL}');

-- Users as a jsonb array per value.
CREATE TABLE ${s}.lender_managers_json (lender_code text NOT NULL, manager_ids jsonb);
INSERT INTO ${s}.lender_managers_json VALUES
  ('L2', '["${USER_A}"]'), ('L4', '["${USER_A}", "${USER_ADMIN}"]'), ('L3', '[]'), ('L1', NULL);

-- Junction: user -> team -> lenders. Team 2 repeats L2 (duplicate path); team 9 has no lenders (dangling).
CREATE TABLE ${s}.user_teams (user_id uuid NOT NULL, team_id int NOT NULL);
CREATE TABLE ${s}.team_lenders (team_id int NOT NULL, lender_code text, region text);
INSERT INTO ${s}.user_teams VALUES ('${USER_A}', 1), ('${USER_A}', 2), ('${USER_EMPTY}', 9);
INSERT INTO ${s}.team_lenders VALUES (1, 'L1', 'north'), (1, 'L2', 'north'), (2, 'L2', 'south'), (3, 'L4', 'north');
`;
}

/** A row of the policy storage table, as written by `insertPolicy` (fixtures.ts). Omitted fields get defaults. */
export interface UserRowPolicyRow {
  id: string;
  table_schema: string;
  table_name: string;
  target_column: string;
  support_schema: string;
  support_table: string;
  support_user_column: string;
  support_user_kind: 'scalar' | 'pg_array' | 'jsonb_array';
  support_value_column: string;
  support_value_kind: 'scalar' | 'pg_array' | 'jsonb_array';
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
}

/** Defaults for `insertPolicy`: a pair-rows policy on `reports.lender_code` via `user_lenders`. */
export const DEFAULT_POLICY_ROW: Omit<UserRowPolicyRow, 'id'> = {
  table_schema: URP_SCHEMA,
  table_name: REPORTS_TABLE,
  target_column: 'lender_code',
  support_schema: URP_SCHEMA,
  support_table: 'user_lenders',
  support_user_column: 'user_id',
  support_user_kind: 'scalar',
  support_value_column: 'lender_code',
  support_value_kind: 'scalar',
  support_key_column: null,
  scope_column: null,
  scope_value: null,
  junction_schema: null,
  junction_table: null,
  junction_user_column: null,
  junction_key_column: null,
  when_no_record: 'deny',
  when_no_identity: 'deny',
  bypass_role_ids: [],
  active: true,
};

/** The six support shapes of Requirement 10. */
export type SupportShape = 'pairs' | 'valueArray' | 'valueJson' | 'userArray' | 'userJson' | 'junction';

/**
 * One policy-row override per shape (pass to `insertPolicy`) and the lenders {@link USER_A} gets through it.
 * USER_B, USER_EMPTY and USER_NULLS have no record in any shape.
 */
export const SHAPE_POLICIES: Record<
  SupportShape,
  { row: Partial<UserRowPolicyRow>; userALenders: string[] }
> = {
  pairs: { row: {}, userALenders: ['L1', 'L2'] },
  valueArray: {
    row: {
      support_table: 'user_lender_arrays',
      support_value_column: 'lender_codes',
      support_value_kind: 'pg_array',
    },
    userALenders: ['L1', 'L3'],
  },
  valueJson: {
    row: {
      support_table: 'user_lender_json',
      support_value_column: 'lender_codes',
      support_value_kind: 'jsonb_array',
    },
    userALenders: ['L2', 'L3'],
  },
  userArray: {
    row: {
      support_table: 'lender_managers',
      support_user_column: 'manager_ids',
      support_user_kind: 'pg_array',
    },
    userALenders: ['L1', 'L4'],
  },
  userJson: {
    row: {
      support_table: 'lender_managers_json',
      support_user_column: 'manager_ids',
      support_user_kind: 'jsonb_array',
    },
    userALenders: ['L2', 'L4'],
  },
  junction: {
    row: {
      support_table: 'team_lenders',
      support_user_column: 'team_id',
      support_key_column: 'team_id',
      junction_schema: URP_SCHEMA,
      junction_table: 'user_teams',
      junction_user_column: 'user_id',
      junction_key_column: 'team_id',
    },
    userALenders: ['L1', 'L2'],
  },
};
