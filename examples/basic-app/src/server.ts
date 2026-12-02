import { randomUUID } from 'node:crypto';
import express from 'express';
import type { Request, RequestHandler } from 'express';
import pg from 'pg';
import {
  assignRole,
  DuplicateAssignmentError,
  ForbiddenError,
  InvalidReferenceError,
  scopeWhere,
  type Scope,
} from 'zap-grant';
import { createPgAdapter } from 'zap-grant/adapters/backends/pg';
import { accessMiddleware } from 'zap-grant/adapters/frameworks/express';
import { accessMap, DATABASE_URL, publicFields, toUuid } from './config.js';

const pool = new pg.Pool({ connectionString: DATABASE_URL });
const adapter = createPgAdapter(pool);

const app = express();
app.use(express.json());

// Express 4 does not catch a rejected promise from an async handler — an
// unhandled rejection would crash the process instead of returning a 500.
// This forwards it to the error-handling middleware instead.
function asyncHandler(
  fn: (req: express.Request, res: express.Response) => Promise<void>
): express.RequestHandler {
  return (req, res, next) => {
    fn(req, res).catch(next);
  };
}

// The cast is needed because accessMiddleware's signature is deliberately
// transport-agnostic (MinimalRequest/unknown/unknown), not Express-typed —
// that's what lets it also work with Connect or Fastify's `.use()`.
const guard = accessMiddleware(accessMap, publicFields, adapter, {
  // The default `${req.method} ${req.path}` key uses the RESOLVED url (e.g.
  // "/marketing-reports/42"), which never matches a templated accessMap key
  // like "PATCH /marketing-reports/:id". Express only populates
  // `req.route` once routing has matched a specific route — NOT yet when a
  // blanket `app.use(...)` middleware runs before any route is matched.
  // That's why this is mounted per-route below (`app.patch('/x/:id', guard,
  // handler)`), not as a single `app.use(guard)`: only per-route mounting
  // guarantees `req.route` is already populated when `keyFromRequest` runs.
  keyFromRequest: (req) => {
    const r = req as unknown as Request;
    const routePath = (r.route as { path?: string } | undefined)?.path ?? r.path;
    return `${r.method} ${routePath}`;
  },
  // DEMO ONLY: real auth would verify a signed JWT and read its `uid` claim
  // (whatever it's actually called — userId/user_id/uid/sub), plus an org
  // header/claim. This just trusts two plain headers so the example has no
  // auth-library dependency to install. `toUuid` turns the readable header
  // value ("user-alice") into the real stored UUID — purely a seed-data
  // convenience, not something a real app needs. This is NOT called at all
  // for publicFields endpoints (e.g. /health) — accessMiddleware bypasses
  // ctxFromRequest for those, since a public endpoint may have no auth
  // context to extract.
  ctxFromRequest: (req) => {
    const r = req as unknown as Request;
    const userId = r.header('x-user-id');
    const orgId = r.header('x-org-id');
    if (!userId) throw new Error('Missing x-user-id header (demo-only auth stand-in)');
    return { userId: toUuid(userId), orgId: orgId ? toUuid(orgId) : '' };
  },
}) as unknown as RequestHandler;

const scopedTables = {
  marketing_reports: { org: 'org_id', department: 'department_id', nullDepartmentIsShared: true },
};

app.get('/health', (_req, res) => {
  res.json({ ok: true });
});

app.get(
  '/marketing-reports',
  guard,
  asyncHandler(async (req, res) => {
    const scope = (req as unknown as { accessScope?: Scope }).accessScope;
    if (!scope) {
      res.status(500).json({ error: 'no scope attached — this should not happen for a mapped endpoint' });
      return;
    }
    const w = scopeWhere(scope, scopedTables.marketing_reports, 'r', 1);
    const { rows } = await pool.query(`SELECT * FROM marketing_reports r WHERE ${w.sql}`, w.params);
    res.json(rows);
  })
);

app.post(
  '/marketing-reports',
  guard,
  asyncHandler(async (req, res) => {
    const scope = (req as unknown as { accessScope?: Scope }).accessScope;
    const title = (req.body as { title?: string } | undefined)?.title ?? 'Untitled';
    if (!scope || scope.wholeOrg) {
      // Whole-org admin: pick any department the org has, or null (org-wide row).
      await pool.query(
        'INSERT INTO marketing_reports (id, org_id, department_id, title) VALUES ($1, $2, NULL, $3)',
        [randomUUID(), scope?.orgId, title]
      );
    } else {
      await pool.query(
        'INSERT INTO marketing_reports (id, org_id, department_id, title) VALUES ($1, $2, $3, $4)',
        [randomUUID(), scope.orgId, scope.departmentIds[0], title]
      );
    }
    res.status(201).json({ created: true });
  })
);

// Admin operations (assignRole/setGrants/revokeRole/copyAssignments) are
// plain functions, not something either framework adapter wraps for you —
// this route is how an app wires one into its own endpoint, gated by the
// same `guard`/accessMap as any other route (see config.ts's comment on
// 'POST /admin/assignments' for why this needs no dedicated admin module).
app.post(
  '/admin/assignments',
  guard,
  asyncHandler(async (req, res) => {
    const body = req.body as {
      userId?: string;
      roleId?: string;
      orgId?: string;
      departmentId?: string | null;
    };
    if (!body.userId || !body.roleId || !body.orgId) {
      res.status(400).json({ error: 'userId, roleId, and orgId are required' });
      return;
    }
    await assignRole(adapter, {
      userId: toUuid(body.userId),
      roleId: toUuid(body.roleId),
      orgId: toUuid(body.orgId),
      departmentId: body.departmentId ? toUuid(body.departmentId) : null,
    });
    res.status(201).json({ assigned: true });
  })
);

app.patch('/marketing-reports/:id', guard, (req, res) => {
  // Reaching here means accessMiddleware already allowed `digital_marketing: update`.
  res.json({ updated: req.params.id });
});

app.delete('/marketing-reports/:id', guard, (req, res) => {
  res.json({ deleted: req.params.id });
});

// Error-handling middleware: translates the library's typed errors into
// HTTP status codes. This translation is the app's job, never the
// library's (see README step 4) — the admin-op errors below are the same
// typed errors on every adapter (pg/mongo/memory), so this mapping doesn't
// change if the backend does.
app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (err instanceof ForbiddenError) {
    res.status(403).json({ error: 'forbidden', endpoint: err.endpointKey });
    return;
  }
  if (err instanceof DuplicateAssignmentError) {
    res.status(409).json({ error: 'duplicate assignment', assignment: err.assignment });
    return;
  }
  if (err instanceof InvalidReferenceError) {
    res.status(400).json({ error: 'invalid reference', field: err.field, value: err.value });
    return;
  }
  next(err);
});

const port = Number(process.env.PORT ?? 3300);
app.listen(port, () => {
  console.log(`Sample app listening on http://localhost:${port}`);
  console.log('Try:');
  console.log(`  curl http://localhost:${port}/health`);
  console.log(
    `  curl -H "x-user-id: user-alice" -H "x-org-id: org-apple" http://localhost:${port}/marketing-reports`
  );
  console.log(
    `  curl -H "x-user-id: user-diana" -H "x-org-id: org-apple" -X PATCH http://localhost:${port}/marketing-reports/1`
  );
});
