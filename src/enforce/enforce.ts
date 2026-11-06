import { check } from '@/engine/check.js';
import type { AccessRepository } from '@/engine/repository.js';
import type { Scope } from '@/engine/types.js';
import { createForbiddenError } from '@/shared/errors.js';
import { noopLogger } from '@/shared/types.js';
import type { AccessMap, EnforceContext, EnforceOptions } from '@/enforce/types.js';

/**
 * Builds a framework-agnostic enforcement function from a plain access map.
 * The returned function has no dependency on any transport, request, or
 * response type — call it from an Apollo/`graphql-middleware` hook, an
 * Express middleware, a Fastify hook, a gRPC interceptor, or directly from a
 * handler.
 *
 * @param accessMap Maps an app-defined endpoint key to the `[module, action]` it requires.
 * @param publicFields Endpoint keys that bypass the check entirely.
 * @param repository Backend access, injected by the app (e.g. `createPgAdapter(pool)`).
 * @param opts Optional injected logger.
 * @returns `(endpointKey, ctx) => Promise<Scope | null>` — `null` for public endpoints, a `Scope` on allow.
 * @throws {ForbiddenError} When the endpoint is denied or not found in `accessMap`/`publicFields`.
 * @example
 * const enforceAccess = enforce(accessMap, publicFields, repository);
 * const scope = await enforceAccess('Query.marketingReports', { userId, orgId });
 */
export function enforce(
  accessMap: AccessMap,
  publicFields: string[],
  repository: AccessRepository,
  opts: EnforceOptions = {}
): (endpointKey: string, ctx: EnforceContext) => Promise<Scope | null> {
  const logger = opts.logger ?? noopLogger;
  const publicSet = new Set(publicFields);
  const map = new Map(Object.entries(accessMap));

  return async (endpointKey, ctx) => {
    if (publicSet.has(endpointKey)) {
      logger.debug('enforce: public endpoint, no check run', { endpointKey });
      return null;
    }

    const mapped = map.get(endpointKey);
    if (!mapped) {
      logger.warn('enforce: endpoint not in accessMap or publicFields, denying', { endpointKey });
      throw createForbiddenError(endpointKey);
    }

    const [module, action] = mapped;
    const result = await check(repository, { userId: ctx.userId, orgId: ctx.orgId, module, action });
    if (!result.allowed) {
      logger.debug('enforce: denied', { endpointKey, module, action });
      throw createForbiddenError(endpointKey);
    }

    logger.debug('enforce: allowed', { endpointKey, module, action });
    return result.scope;
  };
}
