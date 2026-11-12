import { describe, expect, it } from 'vitest';
import { scenarioDataset } from '../../../test/fixtures/fake-adapter.js';
import {
  ORG_A,
  ORG_B,
  TABLE_MARKETING_REPORTS,
  TABLE_PROCESSING_EMAILS,
  USER_AGENT_ORG_A,
  USER_AGENT_ORG_B,
  USER_COMPLIANCE,
  USER_SALES_A,
  checkColumnsWritable,
  querySecuredView,
  seedSecurityDataset,
  visibleRows,
} from '../row-column-security.js';

describe('row-column-security playground simulation', () => {
  it('UC2: same role, different orgs, see only their own org slice', () => {
    const data = scenarioDataset();
    const security = seedSecurityDataset(data);

    const asOrgA = visibleRows(
      data,
      security,
      { userId: USER_AGENT_ORG_A, orgId: ORG_A },
      TABLE_PROCESSING_EMAILS
    );
    expect(asOrgA.map((r) => r.id)).toEqual(['pe-1']);

    const asOrgB = visibleRows(
      data,
      security,
      { userId: USER_AGENT_ORG_B, orgId: ORG_B },
      TABLE_PROCESSING_EMAILS
    );
    expect(asOrgB.map((r) => r.id)).toEqual(['pe-3']);
  });

  it('UC1: dept-scoped row visibility needs no column constraint', () => {
    const data = scenarioDataset();
    const security = seedSecurityDataset(data);
    const rows = visibleRows(
      data,
      security,
      { userId: USER_AGENT_ORG_A, orgId: ORG_A },
      TABLE_MARKETING_REPORTS
    );
    expect(rows.map((r) => r.id)).toEqual(['mr-1']);
  });

  it('UC5: column masking — compliance sees ssn, agent never does', () => {
    const data = scenarioDataset();
    const security = seedSecurityDataset(data);

    const agentView = querySecuredView(
      data,
      security,
      { userId: USER_AGENT_ORG_A, orgId: ORG_A },
      TABLE_PROCESSING_EMAILS
    );
    expect(agentView).toHaveLength(1);
    expect(agentView[0]?.ssn).toBeNull();
    expect(agentView[0]?.lender_code).toBe('OrgAz_marketing_mis'); // readable, not writable

    const complianceView = querySecuredView(
      data,
      security,
      { userId: USER_COMPLIANCE, orgId: ORG_A },
      TABLE_PROCESSING_EMAILS
    );
    // compliance's row policy is org-wildcarded with zero row constraints —
    // sees every org's rows (unlike agent's per-org isolation above), as
    // long as a real assignment exists in the caller's CURRENT org (ORG_A).
    expect(complianceView.map((r) => r.id)).toEqual(['pe-1', 'pe-2', 'pe-3', 'pe-4']);
    expect(complianceView.every((r) => typeof r.ssn === 'string')).toBe(true);

    // exempt columns always visible, even to a role with zero column policies
    const salesView = querySecuredView(
      data,
      security,
      { userId: USER_SALES_A, orgId: ORG_A },
      TABLE_PROCESSING_EMAILS
    );
    for (const row of salesView) {
      expect(row.org_id).not.toBeNull();
      expect(row.ssn).toBeNull();
      expect(row.lender_code).toBeNull();
    }
  });

  it('UC7: write-permission check — agent denied, compliance allowed', () => {
    const data = scenarioDataset();
    const security = seedSecurityDataset(data);

    const asAgent = checkColumnsWritable(
      data,
      security,
      { userId: USER_AGENT_ORG_A, orgId: ORG_A },
      TABLE_PROCESSING_EMAILS,
      ['lender_code']
    );
    expect(asAgent).toEqual({ ok: false, deniedColumns: ['lender_code'] });

    const asCompliance = checkColumnsWritable(
      data,
      security,
      { userId: USER_COMPLIANCE, orgId: ORG_A },
      TABLE_PROCESSING_EMAILS,
      ['lender_code']
    );
    expect(asCompliance).toEqual({ ok: true, deniedColumns: [] });
  });

  it('UC8: default deny for a role with no row/column policy at all', () => {
    const data = scenarioDataset();
    const security = seedSecurityDataset(data);

    const rows = visibleRows(data, security, { userId: USER_SALES_A, orgId: ORG_A }, TABLE_PROCESSING_EMAILS);
    expect(rows).toEqual([]); // dept-finance row policy only covers marketing_reports, not processing_emails

    const write = checkColumnsWritable(
      data,
      security,
      { userId: USER_SALES_A, orgId: ORG_A },
      TABLE_PROCESSING_EMAILS,
      ['lender_code']
    );
    expect(write.ok).toBe(false);
  });
});
