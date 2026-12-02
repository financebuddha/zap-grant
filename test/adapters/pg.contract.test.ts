import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { createPgAdapter } from '@/adapters/backends/pg.js';
import { freshTestPool, testSchemaMapping } from '../helpers/test-db.js';
import { runRepositoryContractTests } from './repository.contract.js';
import type { ContractFixture } from './repository.contract.js';

let pool: pg.Pool;

runRepositoryContractTests(
  'createPgAdapter',
  async (): Promise<ContractFixture> => {
    pool = await freshTestPool();
    const repository = createPgAdapter(pool, testSchemaMapping());

    const orgApple = randomUUID();
    const orgBanana = randomUUID();
    const deptMarketing = randomUUID();
    const deptTech = randomUUID();
    const moduleIdDigitalMarketing = randomUUID(); // modules.id — distinct from the business key below
    const moduleDigitalMarketing = 'digital_marketing'; // modules.key — what check()/explain() match against
    const roleHead = randomUUID();
    const roleTrainee = randomUUID();
    const roleMember = randomUUID();
    const roleAdmin = randomUUID();
    const roleUnknown = randomUUID(); // syntactically valid uuid, deliberately never inserted into roles
    const userA = randomUUID();
    const userB = randomUUID();
    const userA7 = randomUUID();
    const userAA = randomUUID();
    const userAAA = randomUUID();
    const userX = randomUUID();
    const userY = randomUUID();
    const userZ = randomUUID();
    const userNew = randomUUID();

    await pool.query('INSERT INTO orgs (id, name) VALUES ($1, $2), ($3, $4)', [
      orgApple,
      'Apple',
      orgBanana,
      'Banana',
    ]);
    await pool.query('INSERT INTO departments (id, name) VALUES ($1, $2), ($3, $4)', [
      deptMarketing,
      'marketing',
      deptTech,
      'tech',
    ]);
    await pool.query('INSERT INTO modules (id, key) VALUES ($1, $2)', [
      moduleIdDigitalMarketing,
      moduleDigitalMarketing,
    ]);
    await pool.query(
      'INSERT INTO roles (id, name, is_admin) VALUES ($1, $2, false), ($3, $4, false), ($5, $6, false), ($7, $8, true)',
      [roleHead, 'head', roleTrainee, 'trainee', roleMember, 'member', roleAdmin, 'admin']
    );
    await pool.query(
      'INSERT INTO grants (role_id, department_id, module_id, actions) VALUES ($1, $2, $3, $4), ($5, $6, $7, $8)',
      [
        roleHead,
        deptMarketing,
        moduleIdDigitalMarketing,
        ['read', 'create', 'update', 'delete'],
        roleTrainee,
        deptMarketing,
        moduleIdDigitalMarketing,
        ['read'],
      ]
    );
    for (const userId of [userA, userB, userA7, userAA, userAAA, userX, userY, userZ, userNew]) {
      await pool.query('INSERT INTO users (id) VALUES ($1)', [userId]);
    }
    const assignments: [string, string, string, string | null][] = [
      [userA, roleHead, orgApple, deptMarketing],
      [userB, roleHead, orgBanana, deptMarketing],
      [userA7, roleHead, orgApple, deptMarketing],
      [userA7, roleTrainee, orgBanana, deptMarketing],
      [userAA, roleMember, orgApple, deptTech],
      [userAAA, roleTrainee, orgApple, deptMarketing],
      [userX, roleAdmin, orgApple, null],
      [userY, roleAdmin, orgApple, deptMarketing],
    ];
    for (const [uid, rid, oid, did] of assignments) {
      await pool.query(
        'INSERT INTO assignments (user_id, role_id, org_id, department_id) VALUES ($1, $2, $3, $4)',
        [uid, rid, oid, did]
      );
    }

    return {
      repository,
      ids: {
        orgApple,
        orgBanana,
        deptMarketing,
        deptTech,
        moduleDigitalMarketing,
        moduleIdDigitalMarketing,
        moduleUnknown: 'unregistered_module',
        roleUnknown,
        moduleIdUnknown: randomUUID(), // syntactically valid uuid, deliberately never inserted into modules
        roleHead,
        roleTrainee,
        roleMember,
        roleAdmin,
        userA,
        userB,
        userA7,
        userAA,
        userAAA,
        userX,
        userY,
        userZ,
        userNew,
      },
    };
  },
  async () => {
    await pool.end();
  }
);
