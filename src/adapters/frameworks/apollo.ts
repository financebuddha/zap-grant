import type { GraphQLFieldResolver, GraphQLObjectType, GraphQLSchema } from 'graphql';
import { defaultFieldResolver } from 'graphql';
import { enforce } from '@/enforce/enforce.js';
import type { AccessMap, EnforceContext } from '@/enforce/types.js';
import type { Logger } from '@/shared/types.js';
import type { AccessRepository } from '@/engine/repository.js';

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
