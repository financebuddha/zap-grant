import { fileURLToPath } from 'node:url';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createServer } from 'vite';
import type { FakeDataset } from '../../../test/fixtures/fake-adapter.js';
import {
  addDepartment,
  addOrg,
  addUser,
  createDirectory,
  removeDepartment,
  removeOrg,
  removeUser,
} from '../directory.js';
import {
  addAssignment,
  addGrant,
  addModule,
  addRole,
  removeAssignment,
  removeGrant,
  removeModule,
  removeRole,
  updateGrant,
  updateRole,
  type Result,
} from '../store.js';
import {
  TABLE_ONE,
  TABLE_TWO,
  addCatalogEntry,
  createCatalog,
  createSecurityDataset,
  grantModuleColumnAccess,
  grantModuleRowConstraint,
  grantModuleScope,
  removeCatalogEntry,
  removeColumnPolicy,
  removeRowPolicy,
  runModuleAccess,
  seedGenericRows,
} from '../row-column-security.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.join(__dirname, 'client');

function createEmptyDataset(): FakeDataset {
  return { roles: [], assignments: [], grants: [], modules: [] };
}

const data = createEmptyDataset();
const directory = createDirectory();
const security = createSecurityDataset();
const catalog = createCatalog();

// Fixed generic backing data — not user-configurable (see row-column-security.ts).
seedGenericRows(security, [
  {
    tableName: TABLE_ONE,
    row: { id: 'r1', org_id: 'org-a', department_id: 'dept-a', field_a: 'X', field_b: 'Y' },
  },
  {
    tableName: TABLE_ONE,
    row: { id: 'r2', org_id: 'org-a', department_id: 'dept-b', field_a: 'Z', field_b: 'W' },
  },
  {
    tableName: TABLE_ONE,
    row: { id: 'r3', org_id: 'org-b', department_id: 'dept-a', field_a: 'P', field_b: 'Q' },
  },
  {
    tableName: TABLE_TWO,
    row: { id: 'r4', org_id: 'org-a', department_id: 'dept-a', field_x: 1, field_y: true },
  },
  {
    tableName: TABLE_TWO,
    row: { id: 'r5', org_id: 'org-b', department_id: 'dept-b', field_x: 2, field_y: false },
  },
]);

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

function mutationHandler<T>(
  fn: (body: Record<string, unknown>) => Result<T, string>
): (req: IncomingMessage, res: ServerResponse) => void {
  return (req, res) => {
    void readJsonBody(req).then((body) => {
      const result = fn(body);
      if (result.ok) sendJson(res, 200, { ok: true, value: result.value });
      else sendJson(res, 400, { error: result.error });
    });
  };
}

const server = await createServer({
  root: clientRoot,
  server: { host: '127.0.0.1' },
  plugins: [
    {
      name: 'playground-api',
      configureServer(viteServer) {
        const use = viteServer.middlewares.use.bind(viteServer.middlewares);

        // ---------- Setup: directory (steps 1, 3, 4) ----------
        use(
          '/api/user/remove',
          mutationHandler((b) => removeUser(directory, (b as { id: string }).id))
        );
        use(
          '/api/user',
          mutationHandler((b) => addUser(directory, b as never))
        );
        use(
          '/api/org/remove',
          mutationHandler((b) => removeOrg(directory, (b as { id: string }).id))
        );
        use(
          '/api/org',
          mutationHandler((b) => addOrg(directory, b as never))
        );
        use(
          '/api/department/remove',
          mutationHandler((b) => removeDepartment(directory, (b as { id: string }).id))
        );
        use(
          '/api/department',
          mutationHandler((b) => addDepartment(directory, b as never))
        );

        // ---------- Setup: roles, modules (steps 2, 5) ----------
        use(
          '/api/role/update',
          mutationHandler((b) => updateRole(data, b as never))
        );
        use(
          '/api/role/remove',
          mutationHandler((b) => removeRole(data, (b as { id: string }).id))
        );
        use(
          '/api/role',
          mutationHandler((b) => addRole(data, b as never))
        );
        use(
          '/api/module/remove',
          mutationHandler((b) => removeModule(data, (b as { moduleKey: string }).moduleKey))
        );
        use(
          '/api/module',
          mutationHandler((b) => addModule(data, (b as { moduleKey: string }).moduleKey))
        );

        // ---------- Setup: module field catalog (step 6) ----------
        use(
          '/api/catalog/remove',
          mutationHandler((b) => removeCatalogEntry(catalog, (b as { id: string }).id))
        );
        use(
          '/api/catalog',
          mutationHandler((b) => addCatalogEntry(catalog, b as never))
        );

        // ---------- Setup: grants/permissions (step 7) ----------
        use(
          '/api/grant/update',
          mutationHandler((b) => updateGrant(data, b as never))
        );
        use(
          '/api/grant/remove',
          mutationHandler((b) => removeGrant(data, b as never))
        );
        use(
          '/api/grant',
          mutationHandler((b) => addGrant(data, b as never))
        );

        // ---------- Setup: assignments (step 8) ----------
        use(
          '/api/assignment/remove',
          mutationHandler((b) => removeAssignment(data, b as never))
        );
        use(
          '/api/assignment',
          mutationHandler((b) => addAssignment(data, b as never))
        );

        // ---------- Setup: row/column constraints (step 9) ----------
        use(
          '/api/constraint/scope',
          mutationHandler((b) => {
            const input = b as {
              moduleKey: string;
              roleId: string;
              orgId?: string | null;
              departmentId?: string | null;
            };
            const created = grantModuleScope(catalog, security, input);
            return { ok: true, value: created };
          })
        );
        use(
          '/api/constraint/row',
          mutationHandler((b) => grantModuleRowConstraint(catalog, security, b as never))
        );
        use(
          '/api/constraint/column',
          mutationHandler((b) => grantModuleColumnAccess(catalog, security, b as never))
        );
        use(
          '/api/constraint/row/remove',
          mutationHandler((b) => removeRowPolicy(security, (b as { id: string }).id))
        );
        use(
          '/api/constraint/column/remove',
          mutationHandler((b) => removeColumnPolicy(security, (b as { id: string }).id))
        );

        // ---------- Read: everything needed to populate every picker + list ----------
        use('/api/directory', (_req, res) => {
          sendJson(res, 200, {
            directory,
            roles: data.roles,
            modules: data.modules,
            grants: data.grants,
            assignments: data.assignments,
            catalog: catalog.entries,
            rowPolicies: security.rowPolicies,
            columnPolicies: security.columnPolicies,
            tables: Object.fromEntries(
              Object.entries(security.tables).map(([name, rows]) => [
                name,
                rows[0] ? Object.keys(rows[0]) : [],
              ])
            ),
            exemptColumns: security.exemptColumns,
          });
        });

        // ---------- Run: pick a user + module, see what happened + final output ----------
        use('/api/run', (req, res) => {
          const url = new URL(req.url ?? '', 'http://localhost');
          const userId = url.searchParams.get('userId');
          const orgId = url.searchParams.get('orgId');
          const moduleKey = url.searchParams.get('moduleKey');
          if (!userId || !orgId || !moduleKey) {
            sendJson(res, 400, { error: 'userId, orgId, and moduleKey are all required' });
            return;
          }
          const result = runModuleAccess(data, security, catalog, { userId, orgId, moduleKey });
          sendJson(res, 200, result);
        });
      },
    },
  ],
});

await server.listen();
server.printUrls();
