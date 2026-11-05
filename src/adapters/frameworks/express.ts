import { enforce } from '@/enforce/enforce.js';
import type { AccessMap, EnforceContext } from '@/enforce/types.js';
import type { Scope } from '@/engine/types.js';
import type { Logger } from '@/shared/types.js';
import type { AccessRepository } from '@/engine/repository.js';

/** Structural shape the middleware needs — matches Express/Connect/Fastify request objects without importing any of them. */
export interface MinimalRequest {
  method: string;
  path: string;
  accessScope?: Scope | null;
  [key: string]: unknown;
}

export interface AccessMiddlewareOptions {
  logger?: Logger;
  /** Overrides endpoint-key derivation. Defaults to `${req.method} ${req.path}`. */
  keyFromRequest?: (req: MinimalRequest) => string;
  /** Extracts { userId, orgId } from the request. Required — the library never reads headers/cookies itself. */
  ctxFromRequest: (req: MinimalRequest) => EnforceContext;
}

const defaultKeyFromRequest = (req: MinimalRequest): string => `${req.method} ${req.path}`;

/**
 * A ready-to-use HTTP middleware for apps that gate whole endpoints by
 * role/department/module and don't need row-level filtering — mount it once
 * ahead of all routes instead of wrapping {@link enforce} per route.
 *
 * No `express` dependency: the request/response/next parameters are
 * structurally typed, so this also works unchanged with Connect, Fastify's
 * `.use()`, or any compatible middleware chain.
 *
 * @param accessMap Maps `` `${method} ${path}` `` (or your own key shape via `opts.keyFromRequest`) to the `[module, action]` it requires.
 * @param publicFields Endpoint keys that bypass the check.
 * @param repository Backend access, injected by the app.
 * @param opts `ctxFromRequest` is required; `keyFromRequest` and `logger` are optional.
 * @returns `(req, res, next) => void` — attaches `req.accessScope` on allow and calls `next()`; calls `next(err)` with a `ForbiddenError` on deny, never writing to `res` itself.
 * @example
 * app.use(accessMiddleware(accessMap, publicFields, repository, {
 *   ctxFromRequest: (req) => ({ userId: req.user.id, orgId: req.headers['x-org-id'] }),
 * }));
 */
export function accessMiddleware(
  accessMap: AccessMap,
  publicFields: string[],
  repository: AccessRepository,
  opts: AccessMiddlewareOptions
): (req: MinimalRequest, res: unknown, next: (err?: unknown) => void) => void {
  const enforceAccess = enforce(accessMap, publicFields, repository, { logger: opts.logger });
  const keyFromRequest = opts.keyFromRequest ?? defaultKeyFromRequest;
  const publicSet = new Set(publicFields);

  return (req, _res, next) => {
    const endpointKey = keyFromRequest(req);

    // publicFields bypasses the check entirely (Requirement 5.3) — it must
    // also bypass ctxFromRequest, since a public endpoint (e.g. a health
    // check hit by a load balancer with no auth headers at all) may have no
    // valid { userId, orgId } to extract. Calling ctxFromRequest first would
    // defeat the point of marking it public.
    if (publicSet.has(endpointKey)) {
      req.accessScope = null;
      next();
      return;
    }

    enforceAccess(endpointKey, opts.ctxFromRequest(req))
      .then((scope) => {
        req.accessScope = scope;
        next();
      })
      .catch((err: unknown) => {
        next(err);
      });
  };
}
