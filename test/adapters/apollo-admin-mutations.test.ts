import { ApolloServer } from '@apollo/server';
import { buildSchema } from 'graphql';
import { describe, expect, it } from 'vitest';
import { adminMutations, apolloAccessPlugin } from '@/adapters/frameworks/apollo.js';
import {
  DEPT_MARKETING,
  DEPT_TECH,
  FakeAdapter,
  MODULE_DIGITAL_MARKETING,
  ORG_APPLE,
  ROLE_MEMBER,
  ROLE_TRAINEE,
  scenarioDataset,
  USER_AA,
  USER_X,
  USER_Z,
} from '../fixtures/fake-adapter.js';

const baseSdl = `
  type Query {
    health: String!
  }
  type Mutation {
    _placeholder: Boolean
  }
`;

function freshSchema(typeDefsFragment: string) {
  return buildSchema(`${baseSdl}\n${typeDefsFragment}`);
}

async function runMutation(
  server: ApolloServer<{ userId: string; orgId: string }>,
  query: string,
  ctx: { userId: string; orgId: string }
) {
  const response = await server.executeOperation({ query }, { contextValue: ctx });
  if (response.body.kind !== 'single') throw new Error('expected a single response');
  return response.body.singleResult;
}

function setUp() {
  const adapter = new FakeAdapter(scenarioDataset());
  const admin = adminMutations(adapter, [MODULE_DIGITAL_MARKETING, 'manage']);
  const schema = freshSchema(admin.typeDefs);
  const mutationType = schema.getMutationType();
  if (!mutationType) throw new Error('no Mutation type');
  const fields = mutationType.getFields();
  for (const [name, resolver] of Object.entries(admin.resolvers.Mutation)) {
    const field = fields[name];
    if (field) field.resolve = resolver as never;
  }
  apolloAccessPlugin(schema, admin.accessMap, [], adapter);
  const server = new ApolloServer<{ userId: string; orgId: string }>({ schema });
  return { adapter, server };
}

describe('adminMutations', () => {
  it('generates typeDefs covering all four admin mutations', () => {
    const admin = adminMutations(new FakeAdapter(scenarioDataset()), [MODULE_DIGITAL_MARKETING, 'manage']);
    expect(admin.typeDefs).toContain('assignRole(userId: ID!, roleId: ID!, orgId: ID!, departmentId: ID)');
    expect(admin.typeDefs).toContain('revokeRole(userId: ID!, roleId: ID!, orgId: ID!, departmentId: ID)');
    expect(admin.typeDefs).toContain(
      'setGrants(roleId: ID!, departmentId: ID!, moduleId: ID!, actions: [String!]!)'
    );
    expect(admin.typeDefs).toContain('copyAssignments(fromUserId: ID!, toUserId: ID!, orgId: ID)');
  });

  it('gates every generated mutation behind the given [module, action]', () => {
    const admin = adminMutations(new FakeAdapter(scenarioDataset()), [MODULE_DIGITAL_MARKETING, 'manage']);
    expect(admin.accessMap).toEqual({
      'Mutation.assignRole': [MODULE_DIGITAL_MARKETING, 'manage'],
      'Mutation.revokeRole': [MODULE_DIGITAL_MARKETING, 'manage'],
      'Mutation.setGrants': [MODULE_DIGITAL_MARKETING, 'manage'],
      'Mutation.copyAssignments': [MODULE_DIGITAL_MARKETING, 'manage'],
    });
  });

  it('assignRole actually creates the assignment via the repository', async () => {
    const { adapter, server } = setUp();
    const result = await runMutation(
      server,
      `mutation { assignRole(userId: "${USER_AA}", roleId: "${ROLE_TRAINEE}", orgId: "${ORG_APPLE}", departmentId: "${DEPT_MARKETING}") }`,
      { userId: USER_X, orgId: ORG_APPLE }
    );
    expect(result.errors).toBeUndefined();
    expect(result.data?.assignRole).toBe(true);

    const check = await adapter.findCheckRows(USER_AA, ORG_APPLE, MODULE_DIGITAL_MARKETING, 'read');
    expect(check).toEqual([{ departmentId: DEPT_MARKETING, isAdmin: false }]);
  });

  it('denies a caller who lacks the gating module/action', async () => {
    const { server } = setUp();
    const result = await runMutation(
      server,
      `mutation { assignRole(userId: "${USER_AA}", roleId: "${ROLE_TRAINEE}", orgId: "${ORG_APPLE}", departmentId: "${DEPT_MARKETING}") }`,
      { userId: USER_Z, orgId: ORG_APPLE }
    );
    expect(result.data).toBeNull();
    expect(result.errors?.[0]?.message).toContain('Forbidden');
  });

  it('revokeRole removes an existing assignment via the repository', async () => {
    const { adapter, server } = setUp();
    const result = await runMutation(
      server,
      `mutation { revokeRole(userId: "${USER_AA}", roleId: "${ROLE_MEMBER}", orgId: "${ORG_APPLE}", departmentId: "${DEPT_TECH}") }`,
      { userId: USER_X, orgId: ORG_APPLE }
    );
    expect(result.errors).toBeUndefined();
    expect(result.data?.revokeRole).toBe(true);

    const check = await adapter.findCheckRows(USER_AA, ORG_APPLE, MODULE_DIGITAL_MARKETING, 'read');
    expect(check).toEqual([]);
  });

  it('setGrants updates what a role can do via the repository', async () => {
    const { adapter, server } = setUp();
    const result = await runMutation(
      server,
      `mutation { setGrants(roleId: "${ROLE_MEMBER}", departmentId: "${DEPT_TECH}", moduleId: "${MODULE_DIGITAL_MARKETING}", actions: ["read"]) }`,
      { userId: USER_X, orgId: ORG_APPLE }
    );
    expect(result.errors).toBeUndefined();
    expect(result.data?.setGrants).toBe(true);

    const check = await adapter.findCheckRows(USER_AA, ORG_APPLE, MODULE_DIGITAL_MARKETING, 'read');
    expect(check).toEqual([{ departmentId: DEPT_TECH, isAdmin: false }]);
  });

  it('copyAssignments copies an assignment via the repository', async () => {
    const { adapter, server } = setUp();
    const result = await runMutation(
      server,
      `mutation { copyAssignments(fromUserId: "${USER_X}", toUserId: "user-new", orgId: "${ORG_APPLE}") }`,
      { userId: USER_X, orgId: ORG_APPLE }
    );
    expect(result.errors).toBeUndefined();
    expect(result.data?.copyAssignments).toBe(true);

    const check = await adapter.findCheckRows('user-new', ORG_APPLE, MODULE_DIGITAL_MARKETING, 'read');
    expect(check).toEqual([{ departmentId: null, isAdmin: true }]);
  });
});
