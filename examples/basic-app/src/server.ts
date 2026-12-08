import { randomUUID } from 'node:crypto';
import express from 'express';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import pg from 'pg';
import {
  assignRole,
  enforce,
  isDuplicateAssignmentError,
  isForbiddenError,
  isInvalidReferenceError,
  scopeWhere,
  type Scope,
} from 'zap-grant';
import { createPgAdapter } from 'zap-grant/adapters/backends/pg';
import { accessMap, DATABASE_URL, publicFields, toUuid } from './config.js';

const pool = new pg.Pool({ connectionString: DATABASE_URL });
const adapter = createPgAdapter(pool);
const enforceAccess = enforce(accessMap, publicFields, adapter);

const app = express();
app.use(express.json());

// Express 4 does not catch a rejected promise from an async handler; this
// forwards it to the error-handling middleware instead of crashing.
function asyncHandler(fn: (req: Request, res: Response) => Promise<void>): RequestHandler {
  return (req, res, next) => {
    fn(req, res).catch(next);
  };
}

/**
 * The access guard: about fifteen lines of app code around the library's
 * `enforce`. It is mounted per route (`app.get('/x/:id', guard, handler)`),
 * not with `app.use(guard)`, because Express sets `req.route` only once a
 * route has matched, and the templated path (`/accounts/:id`) is what the
 * accessMap keys on.
 *
 * DEMO ONLY: the `x-user-id` / `x-org-id` headers stand in for real auth. A
 * real app reads the user id from a verified token. `toUuid` turns the
 * readable header value ("user-alice") into the stored UUID.
 */
const guard: RequestHandler = (req, res, next) => {
  const routePath = (req.route as { path?: string } | undefined)?.path ?? req.path;
  const key = `${req.method} ${routePath}`;
  const userId = req.header('x-user-id');
  const orgId = req.header('x-org-id');
  if (!publicFields.includes(key) && (!userId || !orgId)) {
    res.status(401).json({ error: 'x-user-id and x-org-id headers are required (demo-only auth)' });
    return;
  }
  enforceAccess(key, { userId: toUuid(userId ?? ''), orgId: toUuid(orgId ?? '') })
    .then((scope) => {
      res.locals.scope = scope; // a Scope on allow; null for a publicFields entry
      next();
    })
    .catch(next); // ForbiddenError -> the error handler below -> 403
};

function scopeOf(res: Response): Scope {
  const scope = res.locals.scope as Scope | null | undefined;
  if (!scope) throw new Error('no scope: this route is not behind the guard');
  return scope;
}

const scopedTables = {
  accounts: { org: 'org_id', department: 'department_id', nullDepartmentIsShared: true },
};

app.get('/health', (_req, res) => {
  res.json({ ok: true });
});

app.get(
  '/accounts',
  guard,
  asyncHandler(async (_req, res) => {
    const w = scopeWhere(scopeOf(res), scopedTables.accounts, 'a', 1);
    const { rows } = await pool.query(`SELECT * FROM accounts a WHERE ${w.sql} ORDER BY a.name`, w.params);
    res.json(rows);
  })
);

app.post(
  '/accounts',
  guard,
  asyncHandler(async (req, res) => {
    const scope = scopeOf(res);
    const name = (req.body as { name?: string } | undefined)?.name ?? 'Unnamed account';
    // A whole-org admin creates an org-wide row; anyone else creates it in their first department.
    const departmentId = scope.wholeOrg ? null : (scope.departmentIds[0] ?? null);
    await pool.query('INSERT INTO accounts (id, org_id, department_id, name) VALUES ($1, $2, $3, $4)', [
      randomUUID(),
      scope.orgId,
      departmentId,
      name,
    ]);
    res.status(201).json({ created: true });
  })
);

// Admin operations (assignRole/setGrants/revokeRole/copyAssignments) are
// plain functions; this route is how an app wires one into its own endpoint,
// gated by the same guard and accessMap as any other route (see config.ts's
// comment on 'POST /admin/assignments').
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

app.patch('/accounts/:id', guard, (req, res) => {
  // Reaching here means the guard already allowed `sales: update`.
  res.json({ updated: req.params.id });
});

app.delete('/accounts/:id', guard, (req, res) => {
  res.json({ deleted: req.params.id });
});

// Translating the library's typed errors into HTTP status codes is the
// app's job, never the library's. The errors are plain `Error` instances
// identified with the `isXError` type guards, not classes.
app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (isForbiddenError(err)) {
    res.status(403).json({ error: 'forbidden', endpoint: err.endpointKey });
    return;
  }
  if (isDuplicateAssignmentError(err)) {
    res.status(409).json({ error: 'duplicate assignment', assignment: err.assignment });
    return;
  }
  if (isInvalidReferenceError(err)) {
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
  console.log(`  curl -H "x-user-id: user-alice" -H "x-org-id: org-apple" http://localhost:${port}/accounts`);
  console.log(
    `  curl -H "x-user-id: user-diana" -H "x-org-id: org-apple" -X PATCH http://localhost:${port}/accounts/1`
  );
});
