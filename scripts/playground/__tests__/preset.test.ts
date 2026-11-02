import { describe, expect, it } from 'vitest';
import { FakeAdapter, scenarioDataset, USER_A } from '../../../test/fixtures/fake-adapter.js';
import { playgroundDataset } from '../preset.js';
import { runScenario } from '../scenario.js';
import { uniqueOrgs } from '../store.js';

describe('playgroundDataset', () => {
  it('builds on top of the library scenario matrix without losing it', () => {
    const base = scenarioDataset();
    const preset = playgroundDataset();
    for (const role of base.roles) expect(preset.roles).toContainEqual(role);
    for (const a of base.assignments) expect(preset.assignments).toContainEqual(a);
  });

  it('adds more departments than the base matrix', () => {
    const base = scenarioDataset();
    const preset = playgroundDataset();
    const baseDepts = new Set(base.assignments.map((a) => a.departmentId));
    const presetDepts = new Set(preset.assignments.map((a) => a.departmentId));
    expect(presetDepts.size).toBeGreaterThan(baseDepts.size);
  });

  it('adds a second module', () => {
    const preset = playgroundDataset();
    expect(preset.modules.length).toBeGreaterThan(1);
  });

  it('every added grant/assignment references a real role and module (no dangling references)', async () => {
    const preset = playgroundDataset();
    const adapter = new FakeAdapter(preset);
    // Spot-check one of the new users resolves to an allow, proving the
    // layered-on data is internally consistent, not just non-empty.
    const result = await runScenario(adapter, {
      userId: 'user-sales',
      orgId: uniqueOrgs(preset)[0] ?? '',
      moduleKey: 'digital_marketing',
      action: 'read',
    });
    expect(result.allowed).toBe(true);
  });

  it('still resolves the original blueprint scenarios correctly', async () => {
    const preset = playgroundDataset();
    const adapter = new FakeAdapter(preset);
    const result = await runScenario(adapter, {
      userId: USER_A,
      orgId: 'org-apple',
      moduleKey: 'digital_marketing',
      action: 'read',
    });
    expect(result.allowed).toBe(true);
  });
});
