import { FrodoError } from '../FrodoError';
import {
  acceptSecurityBaseline,
  canonicalSecurityRealm,
  compareSecurityBaseline,
  securityRealmProblem,
  securityRiskAtLeast,
  validateSecurityBaseline,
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

const bravo = (overrides: Partial<SecurityFinding> = {}) =>
  finding({
    id: 'SEC-ATH-BRAVO001',
    realm: '/bravo',
    subject: { type: 'authn-settings', id: 'bravo' },
    ...overrides,
  });
const alpha = (overrides: Partial<SecurityFinding> = {}) =>
  finding({ realm: '/alpha', ...overrides });
const twoRealms = () =>
  compareSecurityBaseline([alpha(), bravo()], {
    now: NOW,
    metadata: { environment: { realms: ['/alpha', '/bravo'] } },
  }).nextBaseline;

describe('security realm form', () => {
  it.each([
    ['alpha', '/alpha'],
    ['/alpha', '/alpha'],
    ['alpha/', '/alpha'],
    ['/alpha/', '/alpha'],
    ['//alpha', '/alpha'],
    [' alpha ', '/alpha'],
    ['Alpha', '/Alpha'],
    ['/parent/child/', '/parent/child'],
    ['', '/'],
    ['/', '/'],
    ['//', '/'],
  ])('writes %j as %j', (realm, expected) => {
    expect(canonicalSecurityRealm(realm)).toBe(expected);
  });

  it.each([
    'alpha',
    '/alpha',
    ' alpha ',
    'alpha\n',
    '/alpha/',
    '',
    '/',
    '/parent/child/',
    'Team_1.a-b',
    'a..b',
  ])('is a realm name when it is %j', (realm) => {
    expect(securityRealmProblem(realm)).toBeNull();
  });

  it.each([
    'alpha?x=1',
    'alpha#',
    '%2e%2e/alpha',
    'alpha/../bravo',
    '../alpha',
    'alpha/.',
    'alpha/...',
    '....',
    'alpha/realms/x',
    'realms',
    'a b',
    'a\\b',
    'a\nb',
    'alpha:x',
    'alpha@x',
    'ünïcode',
  ])('is not a realm name when it is %j', (realm) => {
    expect(securityRealmProblem(realm)).toBe('is not a realm name');
  });

  it.each([5, null, undefined, {}, ['alpha'], true])(
    'is not a realm name, and not even text, when it is %j',
    (realm) => {
      expect(securityRealmProblem(realm)).toBe('is not text');
    }
  );

  it('compares a realm in any spelling with the realm stored in the baseline', () => {
    const baseline = twoRealms();
    for (const spelling of ['alpha', '/alpha', '/alpha/', ' alpha']) {
      const result = compareSecurityBaseline([alpha({ realm: spelling })], {
        baseline,
        now: NOW,
        evaluatedChecks: ['authn.lockout-disabled'],
        realm: spelling,
      });
      expect(result.findings[0].status).toBe('known');
      expect(result.summary.resolved).toBe(0);
    }
  });
});

describe('a narrowed scan and the realms of a baseline file', () => {
  it('does not turn the realms of a baseline into the one realm just scanned', () => {
    const metadata = { environment: { realms: ['/alpha'] } };
    const result = compareSecurityBaseline([alpha()], {
      baseline: twoRealms(),
      now: NOW,
      realm: '/alpha',
      metadata,
    });
    expect(
      (result.nextBaseline.environment as { realms: string[] }).realms
    ).toEqual(['/alpha', '/bravo']);
    expect(metadata.environment.realms).toEqual(['/alpha']);
  });

  it('adds a newly scanned realm to the realms of the baseline, sorted', () => {
    const result = compareSecurityBaseline([bravo()], {
      baseline: compareSecurityBaseline([alpha()], {
        now: NOW,
        metadata: { environment: { realms: ['/alpha'] } },
      }).nextBaseline,
      now: NOW,
      realm: '/bravo',
      metadata: { environment: { realms: ['/bravo'] } },
    });
    expect(
      (result.nextBaseline.environment as { realms: string[] }).realms
    ).toEqual(['/alpha', '/bravo']);
  });

  it('never prunes the records of another realm in a legacy baseline, in two scans', () => {
    // a baseline of two realms written without realm tags
    const legacy = twoRealms();
    for (const record of Object.values(legacy.findings)) delete record.realm;
    legacy.findings['SEC-ATH-BRAVO001'].status = 'acknowledged';
    legacy.findings['SEC-ATH-BRAVO001'].acknowledgement = {
      reason: 'kept',
      owner: 'owner',
      created: '2026-12-01',
      expires: '2027-12-01',
      fingerprint: 'fingerprint-1',
    };
    const options = (baseline: SecurityBaseline) => ({
      baseline,
      now: NOW,
      realm: '/alpha',
      prune: true,
      evaluatedChecks: ['authn.lockout-disabled'],
      metadata: { environment: { realms: ['/alpha'] } },
    });
    const first = compareSecurityBaseline([], options(legacy));
    expect(first.summary.resolved).toBe(0);
    expect(Object.keys(first.nextBaseline.findings)).toHaveLength(2);
    const second = compareSecurityBaseline([], options(first.nextBaseline));
    expect(second.summary.resolved).toBe(0);
    expect(second.nextBaseline.findings['SEC-ATH-BRAVO001']).toMatchObject({
      status: 'acknowledged',
    });
    expect(Object.keys(second.nextBaseline.findings)).toHaveLength(2);
  });

  it('does not infer a realm from the metadata of a scan for records without one', () => {
    const legacy = twoRealms();
    for (const record of Object.values(legacy.findings)) delete record.realm;
    delete legacy.environment;
    const options = (baseline: SecurityBaseline) => ({
      baseline,
      now: NOW,
      realm: '/alpha',
      prune: true,
      evaluatedChecks: ['authn.lockout-disabled'],
      metadata: { environment: { realms: ['/alpha'] } },
    });
    const first = compareSecurityBaseline([], options(legacy));
    const second = compareSecurityBaseline([], options(first.nextBaseline));
    expect(first.summary.resolved).toBe(0);
    expect(second.summary.resolved).toBe(0);
    expect(Object.keys(second.nextBaseline.findings)).toHaveLength(2);
  });

  it('uses the realm of a legacy baseline that names exactly one, and tags its records', () => {
    const legacy = compareSecurityBaseline([alpha()], {
      now: NOW,
      metadata: { environment: { realms: ['/alpha'] } },
    }).nextBaseline;
    delete legacy.findings['SEC-ATH-00000001'].realm;
    const resolved = compareSecurityBaseline([], {
      baseline: legacy,
      now: NOW,
      realm: '/alpha',
      evaluatedChecks: ['authn.lockout-disabled'],
      prune: true,
    });
    expect(resolved.summary.resolved).toBe(1);
    const other = compareSecurityBaseline([], {
      baseline: legacy,
      now: NOW,
      realm: '/bravo',
      evaluatedChecks: ['authn.lockout-disabled'],
      prune: true,
    });
    expect(other.summary.resolved).toBe(0);
    expect(other.nextBaseline.findings['SEC-ATH-00000001'].realm).toBe(
      '/alpha'
    );
  });

  it('does not treat a record tagged with another realm as the same finding', () => {
    const baseline = twoRealms();
    baseline.findings['SEC-ATH-00000001'].realm = '/bravo';
    const result = compareSecurityBaseline([alpha()], {
      baseline,
      now: NOW,
      realm: '/alpha',
    });
    expect(result.findings[0].status).toBe('new');
  });

  it('matches a legacy record without a tag by its id and tags it', () => {
    const baseline = twoRealms();
    delete baseline.findings['SEC-ATH-00000001'].realm;
    const result = compareSecurityBaseline([alpha()], {
      baseline,
      now: NOW,
      realm: '/alpha',
    });
    expect(result.findings[0].status).toBe('known');
    expect(result.nextBaseline.findings['SEC-ATH-00000001'].realm).toBe(
      '/alpha'
    );
  });
});

describe('acknowledgement expiry', () => {
  const accepted = (expires: string) =>
    acceptSecurityBaseline(initialBaseline(), {
      id: 'SEC-ATH-00000001',
      reason: 'Reviewed exception',
      owner: 'security-owner',
      expires,
      now: NOW,
    });

  it('is still acknowledged on the day of expiry and reopened on the next day', () => {
    const baseline = accepted('2026-12-09');
    const onTheDay = compareSecurityBaseline([finding()], {
      baseline,
      now: new Date('2026-12-09T23:59:59.000Z'),
    });
    expect(onTheDay.findings[0].status).toBe('acknowledged');
    const after = compareSecurityBaseline([finding()], {
      baseline,
      now: new Date('2026-12-10T00:00:00.000Z'),
    });
    expect(after.findings[0].status).toBe('reopened');
  });

  it('accepts today and refuses a day in the past', () => {
    expect(accepted('2026-12-08').findings['SEC-ATH-00000001'].status).toBe(
      'acknowledged'
    );
    expect(() => accepted('2026-12-07')).toThrow(FrodoError);
    expect(() => accepted('2020-01-01')).toThrow(/in the past/);
  });

  it.each(['garbage', '2027-6-8', '2027-02-30', '2027-13-01', ''])(
    'refuses the expiry %j',
    (expires) => {
      const run = () => accepted(expires);
      expect(run).toThrow(FrodoError);
      expect(run).toThrow(/Invalid acknowledgement expiry/);
    }
  );
});

describe('baseline documents are checked on entry', () => {
  const acknowledgement = {
    reason: 'called by an app',
    owner: 'owner',
    created: '2026-12-08',
    expires: '2027-06-08',
    fingerprint: '7e901ea4daaa',
  };
  const bad: [string, unknown, string][] = [
    ['a text', 'x', 'not an object'],
    ['a list', [], 'not an object'],
    ['an empty text', '', 'not an object'],
    ['zero', 0, 'not an object'],
    [
      'a missing schema',
      { findings: {} },
      'Unsupported security baseline schema',
    ],
    ['schema 99', { schema: 99, findings: {} }, 'schema 99'],
    ['a text schema', { schema: '1', findings: {} }, 'schema "1"'],
    [
      'findings as a list',
      { schema: 1, findings: [] },
      'must be an object keyed by finding id',
    ],
    [
      'findings as a text',
      { schema: 1, findings: 'x' },
      'must be an object keyed by finding id',
    ],
    [
      'a record that is a text',
      { schema: 1, findings: { a: 'x' } },
      'not a finding record',
    ],
    [
      'a record without a check',
      { schema: 1, findings: { a: {} } },
      'not a finding record',
    ],
    [
      'a hand-edited expiry',
      {
        schema: 1,
        findings: {
          a: { check: 'c', acknowledgement: { expires: '2027-6-8' } },
        },
      },
      'invalid expiry',
    ],
    [
      'a status that is none of the five',
      { schema: 1, findings: { a: { check: 'c', status: 'bogus' } } },
      'has the status "bogus"',
    ],
    [
      'a record without a status',
      { schema: 1, findings: { a: { check: 'c' } } },
      'has the status missing',
    ],
    [
      'a status that is not a text',
      { schema: 1, findings: { a: { check: 'c', status: 1 } } },
      'has the status 1',
    ],
    [
      'a status in another case',
      { schema: 1, findings: { a: { check: 'c', status: 'Acknowledged' } } },
      'has the status "Acknowledged"',
    ],
    [
      'an acknowledged record without an acknowledgement',
      { schema: 1, findings: { a: { check: 'c', status: 'acknowledged' } } },
      'lacks a valid reason, owner, created, expires, fingerprint',
    ],
    [
      'an accepted-risk record without an acknowledgement',
      { schema: 1, findings: { a: { check: 'c', status: 'accepted-risk' } } },
      'lacks a valid reason, owner, created, expires, fingerprint',
    ],
    [
      'a false-positive record without an acknowledgement',
      { schema: 1, findings: { a: { check: 'c', status: 'false-positive' } } },
      'lacks a valid reason, owner, created, expires, fingerprint',
    ],
    [
      'an acknowledged record with an empty acknowledgement',
      {
        schema: 1,
        findings: {
          a: { check: 'c', status: 'acknowledged', acknowledgement: {} },
        },
      },
      'lacks a valid reason, owner, created, expires, fingerprint',
    ],
    [
      'an acknowledgement without a reason',
      {
        schema: 1,
        findings: {
          a: {
            check: 'c',
            status: 'acknowledged',
            acknowledgement: { ...acknowledgement, reason: '  ' },
          },
        },
      },
      'lacks a valid reason',
    ],
    [
      'an acknowledgement without an owner',
      {
        schema: 1,
        findings: {
          a: {
            check: 'c',
            status: 'acknowledged',
            acknowledgement: { ...acknowledgement, owner: undefined },
          },
        },
      },
      'lacks a valid owner',
    ],
    [
      'an acknowledgement without the day it was created',
      {
        schema: 1,
        findings: {
          a: {
            check: 'c',
            status: 'acknowledged',
            acknowledgement: { ...acknowledgement, created: '2026-13-40' },
          },
        },
      },
      'lacks a valid created',
    ],
    [
      'an acknowledgement without an expiry',
      {
        schema: 1,
        findings: {
          a: {
            check: 'c',
            status: 'acknowledged',
            acknowledgement: { ...acknowledgement, expires: undefined },
          },
        },
      },
      'lacks a valid expires',
    ],
    [
      'an acknowledgement without a fingerprint',
      {
        schema: 1,
        findings: {
          a: {
            check: 'c',
            status: 'acknowledged',
            acknowledgement: { ...acknowledgement, fingerprint: '' },
          },
        },
      },
      'lacks a valid fingerprint',
    ],
    [
      'an acknowledgement that is a text',
      {
        schema: 1,
        findings: {
          a: { check: 'c', status: 'open', acknowledgement: 'yes' },
        },
      },
      'is not an object',
    ],
    [
      'an acknowledgement that is null',
      {
        schema: 1,
        findings: { a: { check: 'c', status: 'open', acknowledgement: null } },
      },
      'is not an object',
    ],
  ];

  it.each(bad)('refuses %s with a FrodoError', (_name, baseline, message) => {
    for (const run of [
      () => validateSecurityBaseline(baseline),
      () =>
        compareSecurityBaseline([finding()], { baseline: baseline as never }),
      () =>
        acceptSecurityBaseline(baseline as never, {
          id: 'a',
          reason: 'r',
          owner: 'o',
        }),
    ]) {
      expect(run).toThrow(FrodoError);
      expect(run).toThrow(message);
    }
  });

  it('compares against no baseline when none is given, undefined or null', () => {
    for (const baseline of [undefined, null])
      expect(
        compareSecurityBaseline([finding()], { baseline: baseline as never })
          .findings[0].status
      ).toBe('new');
    expect(() => validateSecurityBaseline(null)).toThrow(FrodoError);
  });

  it.each([
    'open',
    'mitigated',
    'acknowledged',
    'accepted-risk',
    'false-positive',
  ])(
    'reads a record with the status %s and the acknowledgement it needs',
    (status) => {
      const baseline = {
        schema: 1,
        findings: {
          a: {
            check: 'c',
            status,
            ...(['open', 'mitigated'].includes(status)
              ? {}
              : { acknowledgement }),
          },
        },
      };
      expect(() => validateSecurityBaseline(baseline)).not.toThrow();
      expect(() =>
        compareSecurityBaseline([finding()], { baseline: baseline as never })
      ).not.toThrow();
    }
  );

  it('reads a baseline that an earlier version wrote, and one that accept wrote', () => {
    const first = compareSecurityBaseline([finding()], { now: NOW });
    const id = finding().id;
    expect(first.nextBaseline.findings[id].status).toBe('open');
    expect(() => validateSecurityBaseline(first.nextBaseline)).not.toThrow();
    const accepted = acceptSecurityBaseline(first.nextBaseline, {
      id,
      reason: 'called by an app',
      owner: 'owner',
      now: NOW,
    });
    expect(accepted.findings[id].status).toBe('acknowledged');
    expect(() => validateSecurityBaseline(accepted)).not.toThrow();
    const again = compareSecurityBaseline([finding()], {
      baseline: accepted,
      now: NOW,
    });
    expect(again.findings[0].status).toBe('acknowledged');
    expect(() => validateSecurityBaseline(again.nextBaseline)).not.toThrow();
    // a record that an acknowledgement expired for is reopened and written open
    const later = compareSecurityBaseline([finding()], {
      baseline: accepted,
      now: new Date('2030-01-01T00:00:00Z'),
    });
    expect(later.findings[0].status).toBe('reopened');
    expect(later.nextBaseline.findings[id].status).toBe('open');
    expect(() => validateSecurityBaseline(later.nextBaseline)).not.toThrow();
  });

  it('does not let a damaged record hide a finding', () => {
    const damaged = {
      schema: 1,
      findings: {
        [finding().id]: {
          check: finding().check,
          fingerprint: finding().fingerprint,
          status: 'acknowledged',
        },
      },
    };
    expect(() =>
      compareSecurityBaseline([finding()], { baseline: damaged as never })
    ).toThrow(FrodoError);
  });

  it('accepts a baseline without findings and one that comes from a comparison', () => {
    expect(() => validateSecurityBaseline({ schema: 1 })).not.toThrow();
    expect(() => validateSecurityBaseline(initialBaseline())).not.toThrow();
  });

  it('refuses a reason or an owner that is not text', () => {
    for (const options of [
      { reason: 5, owner: 'o' },
      { reason: 'r', owner: null },
      { reason: '  ', owner: 'o' },
    ])
      expect(() =>
        acceptSecurityBaseline(initialBaseline(), {
          id: 'SEC-ATH-00000001',
          ...options,
        } as never)
      ).toThrow(FrodoError);
    expect(() =>
      acceptSecurityBaseline(initialBaseline(), {
        reason: 'r',
        owner: 'o',
      } as never)
    ).toThrow('Specify exactly one finding id or check id');
  });
});

describe('failure threshold', () => {
  it.each(['banana', 'HIGH', '', null, undefined === 1 ? 0 : 7])(
    'refuses %j',
    (failOn) => {
      expect(() =>
        compareSecurityBaseline([finding()], { failOn: failOn as never })
      ).toThrow(FrodoError);
      expect(() => securityRiskAtLeast('high', failOn as never)).toThrow(
        FrodoError
      );
    }
  );

  it('uses the default for an undefined threshold and orders the six risks', () => {
    expect(
      compareSecurityBaseline([finding()], { failOn: undefined }).findings[0]
        .fails
    ).toBe(true);
    expect(securityRiskAtLeast('high', 'critical')).toBe(false);
    expect(securityRiskAtLeast('info', 'info')).toBe(true);
    expect(securityRiskAtLeast('review', 'info')).toBe(true);
    expect(securityRiskAtLeast('medium', 'low')).toBe(true);
  });
});

describe('accepting a check in a baseline of several realms', () => {
  const accept = (options: Record<string, unknown>) =>
    acceptSecurityBaseline(twoRealms(), {
      reason: 'Reviewed exception',
      owner: 'security-owner',
      now: NOW,
      ...options,
    } as never);

  it('needs the realm when the baseline holds more than one', () => {
    expect(() => accept({ check: 'authn.lockout-disabled' })).toThrow(
      /name the realm/
    );
  });

  it.each(['alpha', '/alpha', '/alpha/', ' alpha'])(
    'accepts the check in the realm %j only',
    (realm) => {
      const result = accept({ check: 'authn.lockout-disabled', realm });
      expect(result.findings['SEC-ATH-00000001'].status).toBe('acknowledged');
      expect(result.findings['SEC-ATH-BRAVO001'].status).toBe('open');
      expect(
        result.findings['SEC-ATH-BRAVO001'].acknowledgement
      ).toBeUndefined();
    }
  );

  it('accepts the check in a baseline of one realm without a realm', () => {
    const single = compareSecurityBaseline([alpha()], {
      now: NOW,
    }).nextBaseline;
    const result = acceptSecurityBaseline(single, {
      check: 'authn.lockout-disabled',
      reason: 'r',
      owner: 'o',
      now: NOW,
    });
    expect(result.findings['SEC-ATH-00000001'].status).toBe('acknowledged');
  });

  it('refuses a finding id that belongs to another realm', () => {
    expect(() => accept({ id: 'SEC-ATH-BRAVO001', realm: 'alpha' })).toThrow(
      'Unknown finding id in realm /alpha'
    );
    expect(
      accept({ id: 'SEC-ATH-BRAVO001', realm: 'bravo' }).findings[
        'SEC-ATH-BRAVO001'
      ].status
    ).toBe('acknowledged');
  });

  it('says so when the realm holds no finding of the check', () => {
    expect(() =>
      accept({ check: 'authn.lockout-disabled', realm: '/charlie' })
    ).toThrow('No findings for check in realm /charlie');
  });

  it('does not change its input', () => {
    const input = twoRealms();
    const snapshot = JSON.stringify(input);
    acceptSecurityBaseline(input, {
      check: 'authn.lockout-disabled',
      realm: 'alpha',
      reason: 'r',
      owner: 'o',
      now: NOW,
    });
    expect(JSON.stringify(input)).toBe(snapshot);
  });
});
