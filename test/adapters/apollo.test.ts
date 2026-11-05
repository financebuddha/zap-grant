import { ApolloServer } from '@apollo/server';
import { buildSchema } from 'graphql';
import { describe, expect, it } from 'vitest';
import { apolloAccessPlugin } from '@/adapters/frameworks/apollo.js';
import type { AccessMap } from '@/enforce/types.js';
import {
  FakeAdapter,
  MODULE_DIGITAL_MARKETING,
  ORG_APPLE,
  scenarioDataset,
  USER_A,
  USER_Z,
} from '../fixtures/fake-adapter.js';

const sdl = `
  type Query {
    health: String!
    marketingReports: String!
  }
`;

const resolvers = {
  Query: {
    health: () => 'ok',
    marketingReports: (_: unknown, __: unknown, ctx: { scope?: { departmentIds: string[] } }) =>
      `scope:${ctx.scope?.departmentIds.join(',')}`,
  },
};

function freshSchema() {
  const schema = buildSchema(sdl);
  const queryType = schema.getQueryType();
  if (!queryType) throw new Error('no Query type');
  const fields = queryType.getFields();
  for (const [name, resolver] of Object.entries(resolvers.Query)) {
    const field = fields[name];
    if (field) field.resolve = resolver as never;
  }
  return schema;
}

const accessMap: AccessMap = {
  'Query.marketingReports': [MODULE_DIGITAL_MARKETING, 'read'],
};
const publicFields = ['Query.health'];

async function runQuery(
  server: ApolloServer<{ userId: string; orgId: string }>,
  query: string,
  ctx: { userId: string; orgId: string }
) {
  const response = await server.executeOperation({ query }, { contextValue: ctx });
  if (response.body.kind !== 'single') throw new Error('expected a single response');
  return response.body.singleResult;
}

describe('apolloAccessPlugin', () => {
  it('allows a mapped field and attaches scope to the resolver context', async () => {
    const schema = freshSchema();
    const adapter = new FakeAdapter(scenarioDataset());
    apolloAccessPlugin(schema, accessMap, publicFields, adapter);
    const server = new ApolloServer<{ userId: string; orgId: string }>({ schema });

    const result = await runQuery(server, '{ marketingReports }', { userId: USER_A, orgId: ORG_APPLE });
    expect(result.errors).toBeUndefined();
    expect(result.data?.marketingReports).toBe('scope:dept-marketing');
  });

  it('denies a mapped field when check denies', async () => {
    const schema = freshSchema();
    const adapter = new FakeAdapter(scenarioDataset());
    apolloAccessPlugin(schema, accessMap, publicFields, adapter);
    const server = new ApolloServer<{ userId: string; orgId: string }>({ schema });

    const result = await runQuery(server, '{ marketingReports }', { userId: USER_Z, orgId: ORG_APPLE });
    expect(result.data).toBeNull();
    expect(result.errors?.[0]?.message).toContain('Forbidden');
  });

  it('bypasses the check for a public field', async () => {
    const schema = freshSchema();
    const adapter = new FakeAdapter(scenarioDataset());
    apolloAccessPlugin(schema, accessMap, publicFields, adapter);
    const server = new ApolloServer<{ userId: string; orgId: string }>({ schema });

    const result = await runQuery(server, '{ health }', { userId: USER_Z, orgId: ORG_APPLE });
    expect(result.errors).toBeUndefined();
    expect(result.data?.health).toBe('ok');
  });
});
