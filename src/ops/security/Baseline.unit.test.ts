import { FrodoError } from '../FrodoError';
import {
  acceptSecurityBaseline,
  compareSecurityBaseline,
  securityRiskAtLeast,
} from './Baseline';
import type {
  SecurityBaseline,
  SecurityFinding,
  SecurityRisk,
} from './SecurityTypes';

const NOW = new Date('2026-12-08T12:00:00.000Z');
const finding = (
  overrides: Partial<SecurityFinding> = {}
): SecurityFinding => ({
  id: 'SEC-ATH-00000001',
  realm: 'alpha',
  check: 'authn.lockout-disabled',
  subject: { type: 'authn-settings', id: 'alpha' },
  risk: 'high',
  title: 'Lockout disabled',
  evidence: { enabled: false },
  fingerprint: 'fingerprint-1',
  origin: 'frodo',
  mitigation: {
    strategy: 'guarded',
    summary: 'Enable lockout',
    params: {},
    steps: [],
    reversible: true,
  },
  ...overrides,
});

function initialBaseline(): SecurityBaseline {
  return compareSecurityBaseline([finding()], {
    now: NOW,
  }).nextBaseline;
}

describe('security baseline comparison', () => {
  it('marks new findings and applies the failure threshold', () => {
    const result = compareSecurityBaseline(
      [finding(), finding({ id: 'SEC-ATH-00000002', risk: 'medium' })],
      { now: NOW, failOn: 'high' }
    );
    expect(
      result.findings.map(({ status, fails }) => ({ status, fails }))
    ).toEqual([
      { status: 'new', fails: true },
      { status: 'new', fails: false },
    ]);
    expect(result.summary.new).toBe(2);
    expect(securityRiskAtLeast('critical' as SecurityRisk, 'high')).toBe(true);
    expect(securityRiskAtLeast('review', 'high')).toBe(false);
  });

  it('keeps a known open finding without failing', () => {
    const result = compareSecurityBaseline([finding()], {
      baseline: initialBaseline(),
      now: NOW,
    });
    expect(result.findings[0].status).toBe('known');
    expect(result.findings[0].fails).toBe(false);
  });

  it.each(['open', 'mitigated'] as const)(
    'reopens a %s finding when its fingerprint changes',
    (status) => {
      const baseline = initialBaseline();
      baseline.findings['SEC-ATH-00000001'].status = status;
      const result = compareSecurityBaseline(
        [finding({ fingerprint: 'fingerprint-2' })],
        { baseline, now: NOW }
      );
      expect(result.findings[0].status).toBe('reopened');
      expect(result.findings[0].fails).toBe(true);
      expect(result.nextBaseline.findings['SEC-ATH-00000001'].status).toBe(
        'open'
      );
    }
  );

  it('reopens an acknowledged finding when evidence changes or expiry passes', () => {
    const accepted = acceptSecurityBaseline(initialBaseline(), {
      id: 'SEC-ATH-00000001',
      realm: 'alpha',
      reason: 'Reviewed exception',
      owner: 'security-owner',
      now: NOW,
    });
    const unexpired = compareSecurityBaseline([finding()], {
      baseline: accepted,
      now: NOW,
    });
    expect(unexpired.findings[0].status).toBe('acknowledged');
    const expired = compareSecurityBaseline([finding()], {
      baseline: accepted,
      now: new Date('2027-03-09T00:00:00.000Z'),
    });
    expect(expired.findings[0].status).toBe('reopened');
    const changed = compareSecurityBaseline(
      [finding({ fingerprint: 'fingerprint-2' })],
      { baseline: accepted, now: NOW }
    );
    expect(changed.findings[0].status).toBe('reopened');
  });

  it('keeps other realms out of resolution and pruning', () => {
    const baseline = compareSecurityBaseline(
      [
        finding(),
        finding({
          id: 'SEC-ATH-BRAVO001',
          realm: 'bravo',
          subject: { type: 'authn-settings', id: 'bravo' },
        }),
      ],
      { now: NOW }
    ).nextBaseline;
    expect(baseline.findings['SEC-ATH-00000001'].realm).toBe('alpha');
    const result = compareSecurityBaseline(
      [finding({ fingerprint: 'fingerprint-2' })],
      {
        baseline,
        now: NOW,
        evaluatedChecks: ['authn.lockout-disabled'],
        realm: 'alpha',
        prune: true,
      }
    );
    expect(result.summary.resolved).toBe(0);
    expect(result.nextBaseline.findings['SEC-ATH-BRAVO001']).toMatchObject({
      realm: 'bravo',
    });
    const resolved = compareSecurityBaseline([], {
      baseline,
      now: NOW,
      evaluatedChecks: ['authn.lockout-disabled'],
      realm: 'alpha',
      prune: true,
    });
    expect(resolved.summary.resolved).toBe(1);
    expect(resolved.nextBaseline.findings['SEC-ATH-00000001']).toBeUndefined();
    expect(resolved.nextBaseline.findings['SEC-ATH-BRAVO001']).toMatchObject({
      realm: 'bravo',
    });
  });

  it('reports and optionally prunes resolved findings', () => {
    const baseline = compareSecurityBaseline(
      [finding(), finding({ id: 'SEC-ATH-00000002' })],
      { now: NOW }
    ).nextBaseline;
    const result = compareSecurityBaseline([finding()], {
      baseline,
      now: NOW,
    });
    expect(result.resolved.map((item) => item.id)).toEqual([
      'SEC-ATH-00000002',
    ]);
    expect(result.nextBaseline.findings['SEC-ATH-00000002']).toBeDefined();
    const pruned = compareSecurityBaseline([finding()], {
      baseline,
      now: NOW,
      prune: true,
    });
    expect(pruned.nextBaseline.findings['SEC-ATH-00000002']).toBeUndefined();
  });

  it('sorts baseline entries for reviewable diffs', () => {
    const baseline = compareSecurityBaseline(
      [finding({ id: 'SEC-ATH-FFFFFFFF' }), finding()],
      { now: NOW }
    ).nextBaseline;
    expect(Object.keys(baseline.findings)).toEqual([
      'SEC-ATH-00000001',
      'SEC-ATH-FFFFFFFF',
    ]);
  });
});

describe('security baseline acceptance', () => {
  it('requires owner and reason and applies a 90-day expiry', () => {
    expect(() =>
      acceptSecurityBaseline(initialBaseline(), {
        id: 'SEC-ATH-00000001',
        realm: 'alpha',
        reason: 'Reviewed exception',
        owner: '',
        now: NOW,
      })
    ).toThrow('owner is required');
    const accepted = acceptSecurityBaseline(initialBaseline(), {
      id: 'SEC-ATH-00000001',
      realm: 'alpha',
      reason: 'Reviewed exception',
      owner: 'security-owner',
      now: NOW,
    });
    expect(accepted.findings['SEC-ATH-00000001'].acknowledgement).toMatchObject(
      {
        owner: 'security-owner',
        created: '2026-12-08',
        expires: '2027-03-08',
        fingerprint: 'fingerprint-1',
      }
    );
  });

  it('accepts all findings for a check and rejects impossible dates', () => {
    const baseline = compareSecurityBaseline(
      [finding(), finding({ id: 'SEC-ATH-00000002' })],
      { now: NOW }
    ).nextBaseline;
    const accepted = acceptSecurityBaseline(baseline, {
      check: 'authn.lockout-disabled',
      reason: 'Reviewed exception',
      owner: 'security-owner',
      expires: '2027-01-01',
      now: NOW,
    });
    expect(
      Object.values(accepted.findings).every(
        (item) => item.status === 'acknowledged'
      )
    ).toBe(true);
    expect(() =>
      acceptSecurityBaseline(baseline, {
        id: 'SEC-ATH-00000001',
        realm: 'alpha',
        reason: 'Reviewed exception',
        owner: 'security-owner',
        expires: '2027-02-30',
        now: NOW,
      })
    ).toThrow('Invalid acknowledgement expiry');
  });
});

it('reports an unknown finding as a FrodoError with the same message', () => {
  const error = (() => {
    try {
      acceptSecurityBaseline(initialBaseline(), {
        id: 'SEC-ATH-00000099',
        reason: 'Reviewed acknowledgement',
        owner: 'security-owner',
        now: NOW,
      });
      return undefined;
    } catch (error) {
      return error;
    }
  })();
  expect(error).toBeInstanceOf(FrodoError);
  expect(error).toMatchObject({
    name: 'FrodoError',
    message: 'Unknown finding id: SEC-ATH-00000099',
  });
});
