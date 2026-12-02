/**
 * Shared, hand-readable IDs/config for the sample app. The library's own
 * tables use real `uuid` columns, so `toUuid()` deterministically derives a
 * valid UUID from each readable string below — the curl commands and
 * playground output can stay human-friendly ("user-alice") while the
 * database stores a real UUID for it.
 */
import { createHash } from 'node:crypto';
import type { AccessMap } from 'zap-grant';

export const DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:55433/access_control_example';

/** Deterministically derives a valid UUID from any string — same input always yields the same UUID. */
export function toUuid(seed: string): string {
  const bytes = createHash('sha256').update(seed).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export const ORG_APPLE = 'org-apple';
export const ORG_BANANA = 'org-banana';

export const DEPT_MARKETING = 'dept-marketing';
export const DEPT_TECH = 'dept-tech';

export const MODULE_DIGITAL_MARKETING = 'digital_marketing';

export const ROLE_HEAD = 'role-head';
export const ROLE_TRAINEE = 'role-trainee';
export const ROLE_MEMBER = 'role-member';
export const ROLE_ADMIN = 'role-admin';

// Readable "named users" for the demo, matching docs/RBAC Blueprint.md's scenario matrix:
export const ALICE = 'user-alice'; // head, Apple, marketing
export const BOB = 'user-bob'; // head, Banana, marketing
export const CARL = 'user-carl'; // member, Apple, tech — no grant for digital_marketing there
export const DIANA = 'user-diana'; // trainee, Apple, marketing — read only
export const EVE = 'user-eve'; // org admin, Apple (whole-org scope)
export const FRANK = 'user-frank'; // no assignments anywhere — always denied

/**
 * Maps each Express route to the module/action it requires. The one place
 * in this app that says what guards what — resolvers/handlers contain no
 * access-control code themselves.
 */
export const accessMap: AccessMap = {
  'GET /marketing-reports': [MODULE_DIGITAL_MARKETING, 'read'],
  'POST /marketing-reports': [MODULE_DIGITAL_MARKETING, 'create'],
  'PATCH /marketing-reports/:id': [MODULE_DIGITAL_MARKETING, 'update'],
  'DELETE /marketing-reports/:id': [MODULE_DIGITAL_MARKETING, 'delete'],
  // 'manage' is never granted to any non-admin role in seed.ts — only a
  // whole-org admin role (isAdmin: true, departmentId: null) passes check()
  // for it, per src/adapters/backends/pg.ts's buildCheckQuery: an admin
  // assignment bypasses the grants table entirely for any existing module,
  // so this reuses MODULE_DIGITAL_MARKETING instead of needing a dedicated
  // "admin" module just to demonstrate the pattern.
  'POST /admin/assignments': [MODULE_DIGITAL_MARKETING, 'manage'],
};

export const publicFields = ['GET /health'];
