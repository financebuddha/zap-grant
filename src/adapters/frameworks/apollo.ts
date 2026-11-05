import type { GraphQLFieldResolver, GraphQLObjectType, GraphQLSchema } from 'graphql';
import { defaultFieldResolver } from 'graphql';
import { enforce } from '@/enforce/enforce.js';
import type { AccessMap, EnforceContext } from '@/enforce/types.js';
import type { Logger } from '@/shared/types.js';
import type { AccessRepository } from '@/engine/repository.js';
import { assignRole, copyAssignments, revokeRole, setGrants } from '@/admin/admin.js';

export interface ApolloAccessOptions {
  logger?: Logger;
  /** Derives the EnforceContext (userId, orgId) from Apollo's contextValue. Defaults to assuming contextValue already has userId/orgId. */
  getCtx?: (contextValue: unknown) => EnforceContext;
}

const defaultGetCtx = (contextValue: unknown): EnforceContext => contextValue as EnforceContext;

/**
 * Wraps a GraphQL schema so every root `Query`/`Mutation`/`Subscription`
 * field runs {@link enforce} before its resolver, using a plain access map —
 * the only file in the library that imports `graphql`. This is a thin,
 * optional convenience on top of `enforce`; any other GraphQL server or
 * transport can call `enforce` directly instead.
 *
 * Each root field gets its own context copy with `scope` attached, so
 * sibling root fields resolved concurrently never share or race on scope.
 *
 * @param schema The schema to wrap (e.g. from `makeExecutableSchema` or `buildSchema`).
 * @param accessMap Maps `'Type.field'` to the `[module, action]` it requires.
 * @param publicFields `'Type.field'` keys that bypass the check.
 * @param repository Backend access, injected by the app.
 * @param opts Optional logger and a `getCtx` to extract `{ userId, orgId }` from Apollo's contextValue.
 * @returns The same schema object, mutated in place with wrapped root resolvers.
 * @throws {ForbiddenError} From a resolver, when a request is denied or an endpoint is unmapped.
 * @example
 * const schema = apolloAccessPlugin(baseSchema, accessMap, publicFields, repository);
 * new ApolloServer({ schema });
 */
export function apolloAccessPlugin(
  schema: GraphQLSchema,
  accessMap: AccessMap,
  publicFields: string[],
  repository: AccessRepository,
  opts: ApolloAccessOptions = {}
): GraphQLSchema {
  const enforceAccess = enforce(accessMap, publicFields, repository, { logger: opts.logger });
  const getCtx = opts.getCtx ?? defaultGetCtx;

  for (const type of [schema.getQueryType(), schema.getMutationType(), schema.getSubscriptionType()]) {
    if (!type) continue;
    wrapRootType(type, enforceAccess, getCtx);
  }

  return schema;
}

function wrapRootType(
  type: GraphQLObjectType,
  enforceAccess: (endpointKey: string, ctx: EnforceContext) => Promise<unknown>,
  getCtx: (contextValue: unknown) => EnforceContext
): void {
  const fields = type.getFields();
  for (const fieldName of Object.keys(fields)) {
    const field = fields[fieldName];
    if (!field) continue;
    const originalResolve: GraphQLFieldResolver<unknown, unknown> = field.resolve ?? defaultFieldResolver;
    const endpointKey = `${type.name}.${fieldName}`;

    field.resolve = async (source, args, contextValue, info) => {
      const scope = await enforceAccess(endpointKey, getCtx(contextValue));
      const scopedContext: unknown =
        scope === null ? contextValue : { ...(contextValue as Record<string, unknown>), scope };
      return originalResolve(source, args, scopedContext, info);
    };
  }
}

/** The SDL and resolvers {@link adminMutations} generates. */
export interface AdminMutations {
  /** SDL fragment to merge into your schema's typeDefs — a `type Mutation` extension. */
  typeDefs: string;
  /** Resolver map to merge into your schema's resolvers, under `Mutation`. */
  resolvers: {
    Mutation: {
      assignRole: GraphQLFieldResolver<unknown, unknown>;
      revokeRole: GraphQLFieldResolver<unknown, unknown>;
      setGrants: GraphQLFieldResolver<unknown, unknown>;
      copyAssignments: GraphQLFieldResolver<unknown, unknown>;
    };
  };
  /** `accessMap` entries gating each generated mutation behind the given `[module, action]`. */
  accessMap: AccessMap;
}

interface AssignRoleArgs {
  userId: string;
  roleId: string;
  orgId: string;
  departmentId?: string | null;
}

interface CopyAssignmentsArgs {
  fromUserId: string;
  toUserId: string;
  orgId?: string | null;
}

interface SetGrantsArgs {
  roleId: string;
  departmentId: string;
  moduleId: string;
  actions: string[];
}

/**
 * Generates the GraphQL wiring (SDL, resolvers, `accessMap` entries) for
 * `assignRole`, `revokeRole`, `setGrants`, and `copyAssignments` — the four
 * admin operations the library ships — so you don't have to hand-write a
 * resolver file plus a schema line plus an `accessMap` entry for each one.
 * Every generated mutation is gated behind the same `[module, action]`, same
 * as any other admin surface (see the README's "Admin operations" section).
 *
 * This only covers the library's four built-in admin functions — any
 * app-specific operation (e.g. syncing a user record from an external
 * identity provider) is a concept the library has no way to generate,
 * and stays something you wire up by hand, same as today.
 *
 * `typeDefs` is an `extend type Mutation { ... }` fragment — your schema's
 * own typeDefs must already declare a (possibly empty) `type Mutation`
 * before merging this in, same requirement as any other GraphQL SDL
 * extension.
 *
 * @param repository Backend access, injected by the app.
 * @param moduleAction The `[module, action]` every generated mutation requires.
 * @returns `typeDefs`/`resolvers` to merge into your schema, and `accessMap` entries to merge into yours.
 * @example
 * const admin = adminMutations(repository, ['admin', 'manage']);
 * const schema = makeExecutableSchema({
 *   typeDefs: [typeDefs, admin.typeDefs],
 *   resolvers: { ...resolvers, Mutation: { ...resolvers.Mutation, ...admin.resolvers.Mutation } },
 * });
 * const protectedSchema = apolloAccessPlugin(
 *   schema,
 *   { ...accessMap, ...admin.accessMap },
 *   publicFields,
 *   repository
 * );
 */
export function adminMutations(repository: AccessRepository, moduleAction: [string, string]): AdminMutations {
  return {
    typeDefs: `
extend type Mutation {
  assignRole(userId: ID!, roleId: ID!, orgId: ID!, departmentId: ID): Boolean!
  revokeRole(userId: ID!, roleId: ID!, orgId: ID!, departmentId: ID): Boolean!
  setGrants(roleId: ID!, departmentId: ID!, moduleId: ID!, actions: [String!]!): Boolean!
  copyAssignments(fromUserId: ID!, toUserId: ID!, orgId: ID): Boolean!
}
`,
    resolvers: {
      Mutation: {
        assignRole: async (_source: unknown, args: AssignRoleArgs) => {
          await assignRole(repository, { ...args, departmentId: args.departmentId ?? null });
          return true;
        },
        revokeRole: async (_source: unknown, args: AssignRoleArgs) => {
          await revokeRole(repository, { ...args, departmentId: args.departmentId ?? null });
          return true;
        },
        setGrants: async (_source: unknown, args: SetGrantsArgs) => {
          await setGrants(repository, args);
          return true;
        },
        copyAssignments: async (_source: unknown, args: CopyAssignmentsArgs) => {
          await copyAssignments(repository, { ...args, orgId: args.orgId ?? undefined });
          return true;
        },
      },
    },
    accessMap: {
      'Mutation.assignRole': moduleAction,
      'Mutation.revokeRole': moduleAction,
      'Mutation.setGrants': moduleAction,
      'Mutation.copyAssignments': moduleAction,
    },
  };
}
