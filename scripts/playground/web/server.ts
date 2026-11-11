import { fileURLToPath } from 'node:url';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createServer } from 'vite';
import { FakeAdapter } from '../../../test/fixtures/fake-adapter.js';
import { playgroundDataset } from '../preset.js';
import { runScenario } from '../scenario.js';
import { inspectScope } from '../scope.js';
import {
  addAssignment,
  addGrant,
  addModule,
  addRole,
  describeUsers,
  removeAssignment,
  removeGrant,
  removeModule,
  removeRole,
  uniqueActions,
  uniqueOrgs,
  updateGrant,
  updateRole,
  type Result,
} from '../store.js';
import {
  addColumnPolicy,
  addRowPolicy,
  checkColumnsWritable,
  maskedRow,
  removeColumnPolicy,
  removeRowPolicy,
  seedSecurityDataset,
  visibleRows,
  type ColumnPolicy,
  type RowPolicy,
} from '../row-column-security.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.join(__dirname, 'client');

const data = playgroundDataset();
const adapter = new FakeAdapter(data);
const security = seedSecurityDataset(data);

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req as AsyncIterable<Buffer>) chunks.push(chunk);
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
}

function sendMutationResult(res: ServerResponse, result: Result<void, string>): void {
  if (result.ok) {
    sendJson(res, 200, { ok: true });
  } else {
    sendJson(res, 400, { error: result.error });
  }
}

const server = await createServer({
  root: clientRoot,
  server: { host: '127.0.0.1' },
  plugins: [
    {
      name: 'playground-api',
      configureServer(viteServer) {
        // Registering here (inside configureServer, not returning a post-hook)
        // runs before Vite's own internal middlewares — including the HTML
        // fallback that would otherwise swallow unmatched /api/* requests.
        viteServer.middlewares.use('/api/meta', (_req, res) => {
          sendJson(res, 200, {
            users: describeUsers(data),
            orgs: uniqueOrgs(data),
            modules: data.modules,
            actions: uniqueActions(data),
            roles: data.roles,
            assignments: data.assignments,
            grants: data.grants,
          });
        });

        viteServer.middlewares.use('/api/scenario', (req, res) => {
          void (async () => {
            const url = new URL(req.url ?? '', 'http://localhost');
            const userId = url.searchParams.get('userId');
            const orgId = url.searchParams.get('orgId');
            const moduleKey = url.searchParams.get('moduleKey');
            const action = url.searchParams.get('action');
            if (!userId || !orgId || !moduleKey || !action) {
              sendJson(res, 400, { error: 'userId, orgId, moduleKey, and action are all required' });
              return;
            }
            const result = await runScenario(adapter, { userId, orgId, moduleKey, action });
            sendJson(res, 200, result);
          })();
        });

        viteServer.middlewares.use('/api/scope', (req, res) => {
          void (async () => {
            const body = await readJsonBody(req);
            try {
              const result = inspectScope(body as unknown as Parameters<typeof inspectScope>[0]);
              sendJson(res, 200, result);
            } catch (err) {
              sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
            }
          })();
        });

        // ---------- Row-level policies / column-level masking / write-permission check ----------

        viteServer.middlewares.use('/api/security/meta', (_req, res) => {
          sendJson(res, 200, {
            tables: Object.fromEntries(
              Object.entries(security.tables).map(([name, rows]) => [
                name,
                rows[0] ? Object.keys(rows[0]) : [],
              ])
            ),
            exemptColumns: security.exemptColumns,
            rowPolicies: security.rowPolicies,
            columnPolicies: security.columnPolicies,
            users: describeUsers(data),
          });
        });

        viteServer.middlewares.use('/api/security/query', (req, res) => {
          const url = new URL(req.url ?? '', 'http://localhost');
          const userId = url.searchParams.get('userId');
          const orgId = url.searchParams.get('orgId');
          const tableName = url.searchParams.get('tableName');
          if (!userId || !orgId || !tableName) {
            sendJson(res, 400, { error: 'userId, orgId, and tableName are all required' });
            return;
          }
          const ctx = { userId, orgId };
          const rawRows = security.tables[tableName] ?? [];
          const visibleIds = new Set(visibleRows(data, security, ctx, tableName).map((r) => r.id));
          const rows = rawRows.map((row) => ({
            id: row.id,
            visible: visibleIds.has(row.id),
            masked: visibleIds.has(row.id) ? maskedRow(data, security, ctx, tableName, row) : null,
            raw: row,
          }));
          sendJson(res, 200, { rows });
        });

        viteServer.middlewares.use('/api/security/write-check', (req, res) => {
          void readJsonBody(req).then((body) => {
            const { userId, orgId, tableName, columns } = body as {
              userId?: string;
              orgId?: string;
              tableName?: string;
              columns?: string[];
            };
            if (!userId || !orgId || !tableName || !Array.isArray(columns) || columns.length === 0) {
              sendJson(res, 400, {
                error: 'userId, orgId, tableName, and a non-empty columns array are required',
              });
              return;
            }
            const result = checkColumnsWritable(data, security, { userId, orgId }, tableName, columns);
            sendJson(res, 200, result);
          });
        });

        viteServer.middlewares.use('/api/security/row-policy/remove', (req, res) => {
          void readJsonBody(req).then((body) => {
            sendMutationResult(res, removeRowPolicy(security, (body as { id: string }).id));
          });
        });

        viteServer.middlewares.use('/api/security/row-policy', (req, res) => {
          void readJsonBody(req).then((body) => {
            sendMutationResult(res, addRowPolicy(security, body as unknown as RowPolicy));
          });
        });

        viteServer.middlewares.use('/api/security/column-policy/remove', (req, res) => {
          void readJsonBody(req).then((body) => {
            sendMutationResult(res, removeColumnPolicy(security, (body as { id: string }).id));
          });
        });

        viteServer.middlewares.use('/api/security/column-policy', (req, res) => {
          void readJsonBody(req).then((body) => {
            sendMutationResult(res, addColumnPolicy(security, body as unknown as ColumnPolicy));
          });
        });

        // Longer/more specific paths are registered before their shorter
        // prefixes — connect's `.use(path, fn)` matches on prefix, so
        // '/api/role' would otherwise swallow '/api/role/update' requests.
        viteServer.middlewares.use('/api/role/update', (req, res) => {
          void readJsonBody(req).then((body) => {
            sendMutationResult(res, updateRole(data, body as unknown as Parameters<typeof updateRole>[1]));
          });
        });

        viteServer.middlewares.use('/api/role/remove', (req, res) => {
          void readJsonBody(req).then((body) => {
            sendMutationResult(res, removeRole(data, (body as { id: string }).id));
          });
        });

        viteServer.middlewares.use('/api/role', (req, res) => {
          void readJsonBody(req).then((body) => {
            sendMutationResult(res, addRole(data, body as unknown as Parameters<typeof addRole>[1]));
          });
        });

        viteServer.middlewares.use('/api/assignment/remove', (req, res) => {
          void readJsonBody(req).then((body) => {
            sendMutationResult(
              res,
              removeAssignment(data, body as unknown as Parameters<typeof removeAssignment>[1])
            );
          });
        });

        viteServer.middlewares.use('/api/assignment', (req, res) => {
          void readJsonBody(req).then((body) => {
            sendMutationResult(
              res,
              addAssignment(data, body as unknown as Parameters<typeof addAssignment>[1])
            );
          });
        });

        viteServer.middlewares.use('/api/grant/update', (req, res) => {
          void readJsonBody(req).then((body) => {
            sendMutationResult(res, updateGrant(data, body as unknown as Parameters<typeof updateGrant>[1]));
          });
        });

        viteServer.middlewares.use('/api/grant/remove', (req, res) => {
          void readJsonBody(req).then((body) => {
            sendMutationResult(res, removeGrant(data, body as unknown as Parameters<typeof removeGrant>[1]));
          });
        });

        viteServer.middlewares.use('/api/grant', (req, res) => {
          void readJsonBody(req).then((body) => {
            sendMutationResult(res, addGrant(data, body as unknown as Parameters<typeof addGrant>[1]));
          });
        });

        viteServer.middlewares.use('/api/module/remove', (req, res) => {
          void readJsonBody(req).then((body) => {
            sendMutationResult(res, removeModule(data, (body as { moduleKey: string }).moduleKey));
          });
        });

        viteServer.middlewares.use('/api/module', (req, res) => {
          void readJsonBody(req).then((body) => {
            sendMutationResult(res, addModule(data, (body as { moduleKey: string }).moduleKey));
          });
        });
      },
    },
  ],
});

await server.listen();
server.printUrls();
