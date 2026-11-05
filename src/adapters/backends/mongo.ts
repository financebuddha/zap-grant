import type {
  AssignRoleInput,
  CopyAssignmentsInput,
  RevokeRoleInput,
  SetGrantsInput,
} from '@/admin/types.js';
import type { AccessRepository, CheckRow, ExplainRow } from '@/engine/repository.js';
import { matchesCheckRow } from '@/engine/repository.js';
import { DuplicateAssignmentError, InvalidInputError, InvalidReferenceError } from '@/shared/errors.js';

/**
 * Rejects anything that isn't a primitive string before it can become a
 * Mongo filter *value* — the boundary where an unvalidated object (e.g. a
 * raw `req.body` field an app forwarded without checking its type) would
 * otherwise be interpreted as a query operator (`{ $ne: null }` etc.),
 * turning an equality filter into "match everything." See
 * {@link InvalidInputError}.
 */
function assertFilterString(value: unknown, field: string): string {
  if (typeof value !== 'string') {
    throw new InvalidInputError(field, value);
  }
  return value;
}

/** Same as {@link assertFilterString}, but `null` is a legitimate value (whole-org assignments have no department). */
function assertFilterStringOrNull(value: unknown, field: string): string | null {
  if (value === null) return null;
  return assertFilterString(value, field);
}

/** Minimal structural shape of a Mongo document filter/update — not the real driver's types, so consumers can pass mocks. */
export type MongoFilter = Record<string, unknown>;

/**
 * Minimal structural shape this adapter needs from a `mongodb` `Collection`
 * — a real `Collection` (called without an explicit generic, e.g.
 * `db.collection('roles')`) satisfies this. Not generic over a document
 * type: the real driver's generic `insertOne(doc: OptionalId<TSchema>)`
 * signature doesn't structurally match a simple `insertOne(doc: T)` when
 * compared as a generic method (TSchema's `_id` inference defaults to
 * `ObjectId`), so this adapter works with the untyped `Document` shape and
 * casts internally instead.
 */
export interface MongoCollectionLike {
  findOne(filter: MongoFilter): Promise<Record<string, unknown> | null>;
  find(filter: MongoFilter): { toArray(): Promise<Record<string, unknown>[]> };
  insertOne(doc: Record<string, unknown>): Promise<unknown>;
  deleteMany(filter: MongoFilter): Promise<unknown>;
  updateOne(filter: MongoFilter, update: MongoFilter, options?: { upsert?: boolean }): Promise<unknown>;
}

/** Minimal structural shape this adapter needs from a `mongodb` `Db` — a real `Db` satisfies this. */
export interface MongoDbLike {
  collection(name: string): MongoCollectionLike;
}

export interface MongoCollectionNames {
  roles: string;
  assignments: string;
  grants: string;
  modules: string;
}

const DEFAULT_COLLECTION_NAMES: MongoCollectionNames = {
  roles: 'roles',
  assignments: 'assignments',
  grants: 'grants',
  modules: 'modules',
};

interface RoleDoc {
  _id: string;
  name: string;
  isAdmin: boolean;
}

interface AssignmentDoc {
  userId: string;
  roleId: string;
  orgId: string;
  departmentId: string | null;
}

interface GrantDoc {
  roleId: string;
  departmentId: string;
  moduleKey: string;
  actions: string[];
}

interface ModuleDoc {
  _id: string;
}

async function findMany<T>(collection: MongoCollectionLike, filter: MongoFilter): Promise<T[]> {
  return (await collection.find(filter).toArray()) as T[];
}

async function findOneTyped<T>(collection: MongoCollectionLike, filter: MongoFilter): Promise<T | null> {
  return (await collection.findOne(filter)) as T | null;
}

/**
 * Implements {@link AccessRepository} against MongoDB collections —
 * `roles` (`_id` = role id), `assignments`, `grants`, `modules` (`_id` =
 * module key) by default; override names via `collectionNames` if your
 * app already has differently-named collections.
 *
 * Uniqueness for `assignRole` is enforced with an existence check before
 * insert, not a unique index — this adapter doesn't create indexes on your
 * database. For high-concurrency writes, create a unique compound index on
 * `(userId, roleId, orgId, departmentId)` on the assignments collection
 * yourself and this adapter's behavior is unaffected (it still checks
 * first; a genuine race would surface as a raw driver error, not
 * {@link DuplicateAssignmentError} — same caveat any reference
 * implementation without an assumed schema has).
 *
 * @param db A `mongodb` `Db` (or a structurally-compatible mock).
 * @param collectionNames Optional collection name overrides.
 * @example
 * import { MongoClient } from 'mongodb';
 * import { createMongoAdapter } from 'zap-grant/adapters/mongo';
 * const client = await MongoClient.connect(process.env.MONGO_URL);
 * const repository = createMongoAdapter(client.db('myapp'));
 */
export function createMongoAdapter(
  db: MongoDbLike,
  collectionNames?: Partial<MongoCollectionNames>
): AccessRepository {
  const names: MongoCollectionNames = { ...DEFAULT_COLLECTION_NAMES, ...collectionNames };
  const roles = db.collection(names.roles);
  const assignments = db.collection(names.assignments);
  const grants = db.collection(names.grants);
  const modules = db.collection(names.modules);

  return {
    async findCheckRows(userId, orgId, moduleKey, action): Promise<CheckRow[]> {
      assertFilterString(userId, 'userId');
      assertFilterString(orgId, 'orgId');
      assertFilterString(moduleKey, 'moduleKey');

      // moduleExists and the assignments lookup don't depend on each other —
      // run them concurrently rather than as two sequential round-trips.
      const [moduleDoc, matchingAssignments] = await Promise.all([
        findOneTyped<ModuleDoc>(modules, { _id: moduleKey }),
        findMany<AssignmentDoc>(assignments, { userId, orgId }),
      ]);
      if (!moduleDoc || matchingAssignments.length === 0) return [];

      const roleIds = Array.from(new Set(matchingAssignments.map((a) => a.roleId)));
      // roles and grants both depend only on roleIds, not on each other —
      // same concurrency treatment.
      const [matchingRoles, matchingGrants] = await Promise.all([
        findMany<RoleDoc>(roles, { _id: { $in: roleIds } }),
        findMany<GrantDoc>(grants, { roleId: { $in: roleIds }, moduleKey }),
      ]);
      const roleById = new Map(matchingRoles.map((r) => [r._id, r]));

      const rows: CheckRow[] = [];
      for (const a of matchingAssignments) {
        const role = roleById.get(a.roleId);
        if (!role) continue;

        const grant =
          a.departmentId === null
            ? undefined
            : matchingGrants.find((g) => g.roleId === a.roleId && g.departmentId === a.departmentId);

        if (matchesCheckRow({ isAdmin: role.isAdmin, departmentId: a.departmentId }, grant, action)) {
          rows.push({ departmentId: a.departmentId, isAdmin: role.isAdmin });
        }
      }
      return rows;
    },

    async findExplainRows(userId, orgId, moduleKey): Promise<ExplainRow[]> {
      assertFilterString(userId, 'userId');
      assertFilterString(orgId, 'orgId');
      assertFilterString(moduleKey, 'moduleKey');

      const matchingAssignments = await findMany<AssignmentDoc>(assignments, { userId, orgId });
      if (matchingAssignments.length === 0) return [];

      const roleIds = Array.from(new Set(matchingAssignments.map((a) => a.roleId)));
      const [matchingRoles, matchingGrants] = await Promise.all([
        findMany<RoleDoc>(roles, { _id: { $in: roleIds } }),
        findMany<GrantDoc>(grants, { roleId: { $in: roleIds }, moduleKey }),
      ]);
      const roleById = new Map(matchingRoles.map((r) => [r._id, r]));

      const rows: ExplainRow[] = [];
      for (const a of matchingAssignments) {
        const role = roleById.get(a.roleId);
        if (!role) continue;
        const grant =
          a.departmentId === null
            ? undefined
            : matchingGrants.find((g) => g.roleId === a.roleId && g.departmentId === a.departmentId);
        rows.push({ departmentId: a.departmentId, isAdmin: role.isAdmin, actions: grant?.actions ?? null });
      }
      return rows;
    },

    async moduleExists(moduleKey): Promise<boolean> {
      assertFilterString(moduleKey, 'moduleKey');
      return (await findOneTyped<ModuleDoc>(modules, { _id: moduleKey })) !== null;
    },

    async assignRole(input: AssignRoleInput): Promise<void> {
      assertFilterString(input.userId, 'userId');
      assertFilterString(input.roleId, 'roleId');
      assertFilterString(input.orgId, 'orgId');
      const departmentId = assertFilterStringOrNull(input.departmentId ?? null, 'departmentId');

      // Duplicate-check and role-existence-check don't depend on each
      // other — run them concurrently rather than as two sequential
      // round-trips.
      const [existing, roleDoc] = await Promise.all([
        findOneTyped<AssignmentDoc>(assignments, {
          userId: input.userId,
          roleId: input.roleId,
          orgId: input.orgId,
          departmentId,
        }),
        findOneTyped<RoleDoc>(roles, { _id: input.roleId }),
      ]);
      if (existing) {
        throw new DuplicateAssignmentError({
          userId: input.userId,
          roleId: input.roleId,
          orgId: input.orgId,
          departmentId,
        });
      }
      if (!roleDoc) {
        throw new InvalidReferenceError('roleId', input.roleId);
      }
      await assignments.insertOne({
        userId: input.userId,
        roleId: input.roleId,
        orgId: input.orgId,
        departmentId,
      });
    },

    async revokeRole(input: RevokeRoleInput): Promise<void> {
      assertFilterString(input.userId, 'userId');
      assertFilterString(input.roleId, 'roleId');
      assertFilterString(input.orgId, 'orgId');
      assertFilterStringOrNull(input.departmentId ?? null, 'departmentId');

      await assignments.deleteMany({
        userId: input.userId,
        roleId: input.roleId,
        orgId: input.orgId,
        departmentId: input.departmentId ?? null,
      });
    },

    async copyAssignments(input: CopyAssignmentsInput): Promise<void> {
      assertFilterString(input.fromUserId, 'fromUserId');
      assertFilterString(input.toUserId, 'toUserId');
      if (input.orgId !== undefined) assertFilterString(input.orgId, 'orgId');

      const filter: MongoFilter = { userId: input.fromUserId };
      if (input.orgId !== undefined) filter.orgId = input.orgId;

      // Two round-trips total (not one findOne per source row): fetch the
      // source rows and the target's existing rows concurrently, dedupe in
      // memory, then insert whatever's missing concurrently.
      const [source, existingTargetAssignments] = await Promise.all([
        findMany<AssignmentDoc>(assignments, filter),
        findMany<AssignmentDoc>(assignments, { userId: input.toUserId }),
      ]);

      const assignmentKey = (a: Pick<AssignmentDoc, 'roleId' | 'orgId' | 'departmentId'>): string =>
        `${a.roleId}|${a.orgId}|${a.departmentId ?? 'null'}`;

      const seen = new Set(existingTargetAssignments.map(assignmentKey));
      const toInsert = source.filter((a) => {
        const key = assignmentKey(a);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      await Promise.all(
        toInsert.map((a) =>
          assignments.insertOne({
            userId: input.toUserId,
            roleId: a.roleId,
            orgId: a.orgId,
            departmentId: a.departmentId,
          })
        )
      );
    },

    async setGrants(input: SetGrantsInput): Promise<void> {
      assertFilterString(input.roleId, 'roleId');
      assertFilterString(input.departmentId, 'departmentId');
      assertFilterString(input.moduleId, 'moduleId');
      if (!Array.isArray(input.actions) || !input.actions.every((a) => typeof a === 'string')) {
        throw new InvalidInputError('actions', input.actions);
      }

      const [roleDoc, moduleDoc] = await Promise.all([
        findOneTyped<RoleDoc>(roles, { _id: input.roleId }),
        findOneTyped<ModuleDoc>(modules, { _id: input.moduleId }),
      ]);
      if (!roleDoc) {
        throw new InvalidReferenceError('roleId', input.roleId);
      }
      if (!moduleDoc) {
        throw new InvalidReferenceError('moduleId', input.moduleId);
      }

      await grants.updateOne(
        { roleId: input.roleId, departmentId: input.departmentId, moduleKey: input.moduleId },
        {
          $set: {
            roleId: input.roleId,
            departmentId: input.departmentId,
            moduleKey: input.moduleId,
            actions: input.actions,
          },
        },
        { upsert: true }
      );
    },
  };
}
