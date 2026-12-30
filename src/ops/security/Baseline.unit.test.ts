import { withPollutedPrototypes } from '../../test/utils/SecurityLoopbackKit';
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
  SecurityBaselineFinding,
  SecurityFinding,
  SecurityRisk,
} from './SecurityTypes';

const NOW = new Date('2026-12-08T12:00:00.000Z');
const finding = (
  overrides: Partial<SecurityFinding> = {}
): SecurityFinding => ({
  component: 'am',
  id: 'SEC-ATH-00000001',
  realm: 'alpha',
  check: 'authn.lockout-disabled',
  subject: { type: 'authn-settings', id: 'alpha' },
  risk: 'high',
  title: 'Lockout disabled',
  evidence: { enabled: false },
  fingerprint: 'fingerprint-1',
  origin: 'frodo',
  mitigation: [
    {
      level: 1,
      strategy: 'assisted',
      summary: 'Enable lockout',
      params: {},
      steps: [],
      reversible: true,
    },
  ],
  ...overrides,
});

/** A second finding of the same check in the same realm: it is about another subject, so it has another identity. */
const second = (): SecurityFinding =>
  finding({
    id: 'SEC-ATH-00000002',
    subject: { type: 'authn-settings', id: 'second' },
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
    const baseline = compareSecurityBaseline([finding(), second()], {
      now: NOW,
    }).nextBaseline;
    const result = compareSecurityBaseline([finding()], {
      baseline,
      now: NOW,
    });
    expect(result.gone.map((item) => item.id)).toEqual(['SEC-ATH-00000002']);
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
      [
        finding({
          id: 'SEC-ATH-FFFFFFFF',
          subject: { type: 'authn-settings', id: 'last' },
        }),
        finding(),
      ],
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
    const baseline = compareSecurityBaseline([finding(), second()], {
      now: NOW,
    }).nextBaseline;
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
});

/** What an older version wrote: records without a component and without a realm. */
const legacyOf = (baseline: SecurityBaseline): SecurityBaseline => {
  for (const record of Object.values(baseline.findings)) {
    const old = record as Partial<SecurityBaselineFinding>;
    delete old.component;
    delete old.realm;
  }
  return baseline;
};
const WITHOUT_COMPONENT =
  'The baseline was written before findings carried a component, so it cannot be used; create it again, and accept again the findings it had accepted';
const UNKNOWN_COMPONENT =
  'A baseline record names a component that does not exist';
const AM_REALM_UNUSABLE =
  'A baseline record of the component am has a realm that is not a realm';
const NON_AM_WITH_REALM =
  'A baseline record of a component other than am has a realm';
/** The error that a function throws, or undefined. */
const errorOf = (run: () => unknown): unknown => {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
};
/** Every way into the library that reads a baseline. */
const readPaths = (baseline: unknown): (() => unknown)[] => [
  () => validateSecurityBaseline(baseline),
  () => compareSecurityBaseline([finding()], { baseline: baseline as never }),
  () =>
    compareSecurityBaseline([], {
      baseline: baseline as never,
      realm: '/alpha',
      prune: true,
    }),
  () =>
    acceptSecurityBaseline(baseline as never, {
      id: 'SEC-ATH-00000001',
      reason: 'r',
      owner: 'o',
    }),
  () =>
    acceptSecurityBaseline(baseline as never, {
      check: 'authn.lockout-disabled',
      realm: 'alpha',
      reason: 'r',
      owner: 'o',
    }),
];
/** A hand-made record of a component other than am: it has no realm. */
const idmRecord = (overrides: Record<string, unknown> = {}) => ({
  component: 'idm',
  check: 'idm.example',
  subject: { type: 'idm-config', id: 'example' },
  risk: 'high',
  fingerprint: 'fingerprint-1',
  status: 'open',
  firstSeen: '2026-12-08',
  lastSeen: '2026-12-08',
  ...overrides,
});

describe('a baseline whose records carry no component is refused', () => {
  it.each([
    ['of two realms', () => legacyOf(twoRealms())],
    [
      'of one realm that its environment names',
      () =>
        legacyOf(
          compareSecurityBaseline([alpha()], {
            now: NOW,
            metadata: { environment: { realms: ['/alpha'] } },
          }).nextBaseline
        ),
    ],
    [
      'with no environment at all',
      () => {
        const old = legacyOf(twoRealms());
        delete old.environment;
        return old;
      },
    ],
  ])(
    'with one fixed sentence on every path that reads it: %s',
    (_name, build) => {
      const runs = readPaths(build());
      expect(runs).toHaveLength(5);
      for (const run of runs) {
        const error = errorOf(run);
        expect(error).toBeInstanceOf(FrodoError);
        expect((error as FrodoError).message).toBe(WITHOUT_COMPONENT);
      }
    }
  );

  it('never adopts such a record as a record of the realm that the file names, and never reads it as new and resolved', () => {
    const old = legacyOf(
      compareSecurityBaseline([alpha()], {
        now: NOW,
        metadata: { environment: { realms: ['/alpha'] } },
      }).nextBaseline
    );
    // the old rule gave this record to the one realm that the file names and
    // tagged it; now there is no comparison at all, so no `nextBaseline` to
    // keep, no `known` and no `new` and `resolved` pair
    expect(() =>
      compareSecurityBaseline([alpha()], {
        baseline: old,
        now: NOW,
        realm: '/alpha',
        evaluatedChecks: ['authn.lockout-disabled'],
        prune: true,
      })
    ).toThrow(WITHOUT_COMPONENT);
    expect(Object.keys(old.findings)).toEqual(['SEC-ATH-00000001']);
    expect(old.findings['SEC-ATH-00000001']).not.toHaveProperty('realm');
    expect(old.findings['SEC-ATH-00000001']).not.toHaveProperty('component');
  });

  it('says it before it says anything else about any record, wherever the old record is', () => {
    const fine = (id: string) => ({
      ...compareSecurityBaseline([finding({ id })], { now: NOW }).nextBaseline
        .findings[id],
    });
    const badStatus = { ...fine('SEC-ATH-00000002'), status: 'bogus' };
    const old = {
      check: 'authn.lockout-disabled',
      status: 'bogus',
      fingerprint: 'fingerprint-1',
    };
    for (const findings of [
      { 'SEC-ATH-00000001': old },
      { 'SEC-ATH-00000001': old, 'SEC-ATH-00000002': badStatus },
      { 'SEC-ATH-00000002': badStatus, 'SEC-ATH-00000001': old },
      // one old record among records that have a component is enough
      {
        'SEC-ATH-00000002': fine('SEC-ATH-00000002'),
        a: { ...old, status: 'open' },
      },
      {
        a: { ...old, status: 'open' },
        'SEC-ATH-00000002': fine('SEC-ATH-00000002'),
      },
      // an object without a check is still a record without a component
      { a: {} },
      { a: 'x', b: {} },
    ])
      for (const run of readPaths({ schema: 1, findings }))
        expect((errorOf(run) as FrodoError).message).toBe(WITHOUT_COMPONENT);
  });

  it('does not say it of a record that is not an object, and gives that its own message', () => {
    for (const run of readPaths({ schema: 1, findings: { a: 'x' } }))
      expect((errorOf(run) as FrodoError).message).toBe(
        'The baseline record a is not a finding record'
      );
  });

  it('does not refuse a baseline that has no records', () => {
    for (const baseline of [{ schema: 1 }, { schema: 1, findings: {} }]) {
      expect(() => validateSecurityBaseline(baseline)).not.toThrow();
      const result = compareSecurityBaseline([finding()], {
        baseline,
        now: NOW,
      });
      expect(result.findings[0].status).toBe('new');
      expect(result.summary.resolved).toBe(0);
      expect(result.nextBaseline.findings['SEC-ATH-00000001'].component).toBe(
        'am'
      );
    }
  });

  it('names no finding, file, check, command or option', () => {
    const old = {
      schema: 1,
      findings: {
        'CANARY-ID': { check: 'canary.check', status: 'open' },
      },
    };
    const text = (errorOf(() => validateSecurityBaseline(old)) as FrodoError)
      .message;
    expect(text).toBe(WITHOUT_COMPONENT);
    expect(text).not.toMatch(/canary|frodo|--|baseline create|command|option/i);
  });
});

describe('every baseline record names its component and, for am, its realm', () => {
  it('writes the component of every record, in a new baseline, a refreshed one and an accepted one, and reads it again', () => {
    const first = compareSecurityBaseline([alpha(), bravo()], {
      now: NOW,
    }).nextBaseline;
    for (const record of Object.values(first.findings))
      expect(record.component).toBe('am');
    expect(() => validateSecurityBaseline(first)).not.toThrow();
    const again = compareSecurityBaseline(
      [alpha({ fingerprint: 'fingerprint-2' }), bravo()],
      { baseline: first, now: NOW, realm: '/alpha' }
    ).nextBaseline;
    const accepted = acceptSecurityBaseline(again, {
      check: 'authn.lockout-disabled',
      realm: '/bravo',
      reason: 'r',
      owner: 'o',
      now: NOW,
    });
    for (const baseline of [again, accepted]) {
      for (const record of Object.values(baseline.findings))
        expect(record).toMatchObject({ component: 'am' });
      expect(() => validateSecurityBaseline(baseline)).not.toThrow();
    }
    expect(
      compareSecurityBaseline(
        [alpha({ fingerprint: 'fingerprint-2' }), bravo()],
        { baseline: accepted, now: NOW }
      ).summary
    ).toMatchObject({ known: 1, acknowledged: 1, new: 0, resolved: 0 });
  });

  const withRecord = (overrides: Record<string, unknown>) => ({
    schema: 1,
    findings: {
      a: {
        ...compareSecurityBaseline([finding()], { now: NOW }).nextBaseline
          .findings['SEC-ATH-00000001'],
        ...overrides,
      },
    },
  });

  it.each([
    ['a word that is not a component', 'xx'],
    ['the empty text', ''],
    ['a component in capitals', 'AM'],
    ['a component with a blank', ' am'],
    ['a number', 5],
    ['null', null],
    ['a list', ['am']],
    ['an object', { am: true }],
    ['__proto__', '__proto__'],
    ['constructor', 'constructor'],
    ['toString', 'toString'],
    ['hasOwnProperty', 'hasOwnProperty'],
    ['valueOf', 'valueOf'],
  ])(
    'refuses %s as a component, with a text that holds no value',
    (_name, component) => {
      for (const run of readPaths(withRecord({ component }))) {
        const error = errorOf(run) as FrodoError;
        expect(error).toBeInstanceOf(FrodoError);
        expect(error.message).toBe(UNKNOWN_COMPONENT);
      }
    }
  );

  it('accepts a record of the component am that has no realm, a finding of the whole of Access Management', () => {
    expect(() =>
      validateSecurityBaseline(withRecord({ realm: undefined }))
    ).not.toThrow();
  });

  it.each([
    ['the empty text', ''],
    ['blank', '  '],
    ['a number', 5],
    ['null', null],
    ['a list', ['/alpha']],
  ])(
    'refuses a record of the component am whose realm is %s',
    (_name, realm) => {
      for (const run of readPaths(withRecord({ realm }))) {
        const error = errorOf(run) as FrodoError;
        expect(error).toBeInstanceOf(FrodoError);
        expect(error.message).toBe(AM_REALM_UNUSABLE);
      }
    }
  );

  it.each([['/alpha'], [''], ['/'], [5], [null]])(
    'refuses a record of a component other than am whose realm is %j',
    (realm) => {
      const baseline = {
        schema: 1,
        findings: { a: idmRecord({ realm }) },
      };
      for (const run of readPaths(baseline)) {
        const error = errorOf(run) as FrodoError;
        expect(error).toBeInstanceOf(FrodoError);
        expect(error.message).toBe(NON_AM_WITH_REALM);
      }
    }
  );

  it('reads a record of another component that has no realm, and keeps its existing messages for a record that is otherwise wrong', () => {
    const baseline = { schema: 1, findings: { a: idmRecord() } };
    expect(() => validateSecurityBaseline(baseline)).not.toThrow();
    expect(() =>
      compareSecurityBaseline([finding()], { baseline: baseline as never })
    ).not.toThrow();
    for (const [overrides, message] of [
      [{ status: 'bogus' }, 'has the status "bogus"'],
      [{ check: 7 }, 'not a finding record'],
      [{ acknowledgement: { expires: 'soon' } }, 'invalid expiry'],
    ] as [Record<string, unknown>, string][])
      expect(() =>
        validateSecurityBaseline({
          schema: 1,
          findings: { a: idmRecord(overrides) },
        })
      ).toThrow(message);
  });

  it('does not take a record that has no realm, under the id of a finding of a realm, for that finding', () => {
    const baseline = {
      schema: 1,
      findings: {
        'SEC-ATH-00000001': idmRecord({ check: 'authn.lockout-disabled' }),
      },
    };
    const result = compareSecurityBaseline([finding()], {
      baseline: baseline as never,
      now: NOW,
    });
    expect(result.findings[0].status).toBe('new');
    expect(result.nextBaseline.findings['SEC-ATH-00000001']).toMatchObject({
      component: 'am',
      realm: 'alpha',
    });
  });

  it.each(['/', '/alpha', 'alpha', '/bravo'])(
    'never resolves or prunes a record that has no realm when the run covers only am and is narrowed to the realm %j',
    (realm) => {
      const baseline = {
        schema: 1,
        findings: {
          'SEC-IDM-00000001': idmRecord(),
          ...compareSecurityBaseline([alpha()], { now: NOW }).nextBaseline
            .findings,
        },
      };
      const result = compareSecurityBaseline([], {
        baseline: baseline as never,
        now: NOW,
        realm,
        components: ['am'],
        prune: true,
      });
      expect(result.gone.map((record) => record.id)).not.toContain(
        'SEC-IDM-00000001'
      );
      expect(result.nextBaseline.findings['SEC-IDM-00000001']).toMatchObject({
        component: 'idm',
      });
      // a run that is not narrowed covers every record
      expect(
        compareSecurityBaseline([], {
          baseline: baseline as never,
          now: NOW,
        }).gone.map((record) => record.id)
      ).toContain('SEC-IDM-00000001');
    }
  );

  it('keeps the realms of a baseline that also holds a record that has no realm', () => {
    const baseline = {
      schema: 1,
      findings: {
        'SEC-IDM-00000001': idmRecord(),
        ...compareSecurityBaseline([alpha()], { now: NOW }).nextBaseline
          .findings,
      },
    };
    const result = compareSecurityBaseline([alpha()], {
      baseline: baseline as never,
      now: NOW,
      realm: '/alpha',
      metadata: { environment: { realms: ['/alpha'] } },
    });
    expect(
      (result.nextBaseline.environment as { realms: string[] }).realms
    ).toEqual(['/alpha']);
  });
});

describe('a baseline that is not plain data is refused with the text it always had', () => {
  const revoked = () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    return proxy;
  };
  const good = () =>
    compareSecurityBaseline([finding()], { now: NOW }).nextBaseline.findings[
      'SEC-ATH-00000001'
    ];
  const thrower = (): never => {
    throw new Error('canary-getter');
  };
  const sparse: unknown[] = [];
  sparse[1] = 'x';
  const recordCases: [string, unknown][] = [
    ['a revoked proxy', revoked()],
    ['a sparse list', sparse],
    ['a list', [good()]],
    [
      'a record with a member that is a getter that throws',
      Object.defineProperty({ ...good() }, 'status', {
        enumerable: true,
        get: thrower,
      }),
    ],
    [
      'a record with a function in it',
      { ...good(), subject: { type: 't', id: () => 'x' } },
    ],
  ];

  it.each(recordCases)('when a record is %s', (_name, record) => {
    for (const run of readPaths({ schema: 1, findings: { a: record } })) {
      const error = errorOf(run) as FrodoError;
      expect(error).toBeInstanceOf(FrodoError);
      expect(error.message).toBe(
        'The baseline record a is not a finding record'
      );
    }
  });

  it('when the record is a getter that throws, and its error is not let out', () => {
    const findings = Object.defineProperty({}, 'a', {
      enumerable: true,
      get: thrower,
    });
    for (const run of readPaths({ schema: 1, findings })) {
      const error = errorOf(run) as FrodoError;
      expect(error).toBeInstanceOf(FrodoError);
      expect(error.message).toBe(
        'The baseline record a is not a finding record'
      );
    }
  });

  it('when the baseline or its findings are a revoked proxy', () => {
    for (const baseline of [revoked(), { schema: 1, findings: revoked() }])
      for (const run of readPaths(baseline)) {
        const error = errorOf(run) as FrodoError;
        expect(error).toBeInstanceOf(FrodoError);
        expect(error.message).toBe('The security baseline is not an object');
      }
  });

  it('reads the component and the realm of a record from the record only, whatever Object.prototype holds', async () => {
    const noRealm = {
      schema: 1,
      findings: { a: { ...good() } },
    };
    delete (noRealm.findings.a as { realm?: unknown }).realm;
    await withPollutedPrototypes(
      { component: 'am', realm: '/alpha' },
      async () => {
        for (const run of readPaths(legacyOf(twoRealms())))
          expect((errorOf(run) as FrodoError).message).toBe(WITHOUT_COMPONENT);
        // a record without a realm is one of the whole of Access Management, and
        // a polluted realm gives it none: no narrowed run reaches it
        validateSecurityBaseline(noRealm);
        const narrowed = compareSecurityBaseline([], {
          baseline: noRealm as never,
          realm: '/alpha',
          prune: true,
        });
        expect(narrowed.gone).toEqual([]);
        expect(Object.keys(narrowed.nextBaseline.findings)).toEqual(['a']);
        expect(
          (
            errorOf(() =>
              acceptSecurityBaseline(noRealm as never, {
                check: 'authn.lockout-disabled',
                realm: 'alpha',
                reason: 'r',
                owner: 'o',
              })
            ) as FrodoError
          ).message
        ).toContain('belong to no realm');
      }
    );
  });

  it('reads the other members of a record, and the schema and the findings, from the object only', async () => {
    const noCheck = {
      schema: 1,
      findings: { a: { component: 'am', realm: '/alpha', status: 'open' } },
    };
    await withPollutedPrototypes(
      { check: 'authn.lockout-disabled', status: 'open' },
      async () => {
        for (const run of readPaths(noCheck))
          expect((errorOf(run) as FrodoError).message).toBe(
            'The baseline record a is not a finding record'
          );
      }
    );
    await withPollutedPrototypes(
      {
        findings: { polluted: idmRecord({ check: 'authn.lockout-disabled' }) },
      },
      async () => {
        const result = compareSecurityBaseline([finding()], {
          baseline: { schema: 1 } as never,
          now: NOW,
        });
        expect(Object.keys(result.nextBaseline.findings)).toEqual([
          'SEC-ATH-00000001',
        ]);
        expect(result.summary.resolved).toBe(0);
      }
    );
    await withPollutedPrototypes({ schema: 1 }, async () => {
      expect(
        (errorOf(() => validateSecurityBaseline({})) as FrodoError).message
      ).toContain('Unsupported security baseline schema');
    });
    for (const name of [
      'component',
      'realm',
      'check',
      'status',
      'findings',
      'schema',
    ])
      expect(
        (Object.prototype as unknown as Record<string, unknown>)[name]
      ).toBeUndefined();
  });
});

describe('a baseline is checked once, and the copy that was checked is the copy that is used', () => {
  const valid = () =>
    compareSecurityBaseline([finding()], { now: NOW }).nextBaseline;
  const idmBaseline = () => ({
    schema: 1,
    findings: { 'SEC-IDM-00000001': idmRecord() },
  });

  it('never gives a record that has no realm the realm that a polluted prototype holds: not in a narrowed comparison that prunes, not when a finding has its id, not in accept', async () => {
    const baseline = idmBaseline() as never;
    const prune = () =>
      compareSecurityBaseline([], {
        baseline,
        realm: '/alpha',
        components: ['am'],
        prune: true,
        now: NOW,
      });
    expect(prune().summary.resolved).toBe(0);
    await withPollutedPrototypes({ realm: '/alpha' }, async () => {
      const result = prune();
      expect(result.summary.resolved).toBe(0);
      expect(Object.keys(result.nextBaseline.findings)).toEqual([
        'SEC-IDM-00000001',
      ]);
      const sameId = compareSecurityBaseline(
        [finding({ id: 'SEC-IDM-00000001' })],
        { baseline, now: NOW }
      );
      expect(sameId.findings[0].status).toBe('new');
      const error = errorOf(() =>
        acceptSecurityBaseline(baseline, {
          check: 'idm.example',
          realm: '/alpha',
          reason: 'r',
          owner: 'o',
          now: NOW,
        })
      ) as FrodoError;
      expect(error).toBeInstanceOf(FrodoError);
      expect(error.message).toBe(
        'The findings of check idm.example belong to no realm, so a realm cannot be named to accept them'
      );
    });
  });

  it('reads the fingerprint, the status and the acknowledgement of a record from the record only', async () => {
    const record = {
      ...valid().findings['SEC-ATH-00000001'],
    } as unknown as Record<string, unknown>;
    delete record.fingerprint;
    const baseline = { schema: 1, findings: { 'SEC-ATH-00000001': record } };
    await withPollutedPrototypes({ fingerprint: 'fingerprint-1' }, async () => {
      const result = compareSecurityBaseline([finding()], {
        baseline: baseline as never,
        now: NOW,
      });
      expect(result.findings[0].status).toBe('reopened');
      const accepted = acceptSecurityBaseline(baseline as never, {
        id: 'SEC-ATH-00000001',
        reason: 'r',
        owner: 'o',
        now: NOW,
      });
      expect(
        accepted.findings['SEC-ATH-00000001'].acknowledgement?.fingerprint
      ).toBeUndefined();
    });
  });

  it('reads the environment of the metadata and of the baseline, and the time stamp, from them only', async () => {
    const polluted = { realms: ['zzz'] };
    const unstamped = valid() as unknown as Record<string, unknown>;
    delete unstamped.generatedAt;
    await withPollutedPrototypes(
      { environment: polluted, generatedAt: 'a time stamp' },
      async () => {
        const none = compareSecurityBaseline([finding()], {
          baseline: { schema: 1 } as never,
          now: NOW,
          metadata: { tool: {} },
        });
        expect(Object.keys(none.nextBaseline)).not.toContain('environment');
        expect(polluted.realms).toEqual(['zzz']);
        const given = compareSecurityBaseline([finding()], {
          baseline: { schema: 1 } as never,
          now: NOW,
          metadata: { environment: { realms: ['/alpha'] } },
        });
        expect(given.nextBaseline.environment).toEqual({ realms: ['/alpha'] });
        const stamped = compareSecurityBaseline([finding()], {
          baseline: unstamped as never,
          now: NOW,
        });
        expect(stamped.nextBaseline.generatedAt).toBe(NOW.toISOString());
      }
    );
  });

  it('reads a getter once: the answer that was checked is the answer that is used', () => {
    let reads = 0;
    const record = {
      ...valid().findings['SEC-ATH-00000001'],
    } as unknown as Record<string, unknown>;
    delete record.component;
    Object.defineProperty(record, 'component', {
      enumerable: true,
      get: () => (++reads === 1 ? 'am' : undefined),
    });
    const baseline = {
      schema: 1,
      findings: { 'SEC-ATH-00000001': record },
    } as never;
    const result = compareSecurityBaseline([finding()], {
      baseline,
      now: NOW,
    });
    expect(reads).toBe(1);
    expect(result.findings[0].status).toBe('known');
    expect(() => validateSecurityBaseline(result.nextBaseline)).not.toThrow();
    reads = 0;
    const accepted = acceptSecurityBaseline(baseline, {
      id: 'SEC-ATH-00000001',
      reason: 'r',
      owner: 'o',
      now: NOW,
    });
    expect(reads).toBe(1);
    expect(() => validateSecurityBaseline(accepted)).not.toThrow();
  });

  it('refuses findings that are a getter which answers old records, as it refuses old records', () => {
    const old = legacyOf(twoRealms());
    const baseline = { schema: 1 };
    Object.defineProperty(baseline, 'findings', {
      enumerable: true,
      get: () => old.findings,
    });
    for (const run of readPaths(baseline))
      expect((errorOf(run) as FrodoError).message).toBe(WITHOUT_COMPONENT);
  });

  it.each([
    [
      'a live proxy as the baseline',
      () => new Proxy({ schema: 1, findings: {} }, {}),
      'The security baseline is not an object',
    ],
    [
      'a live proxy as the findings',
      () => ({ schema: 1, findings: new Proxy({}, {}) }),
      'The security baseline is not an object',
    ],
    [
      'a live proxy as a record',
      () => ({ schema: 1, findings: { a: new Proxy({ ...good() }, {}) } }),
      'The baseline record a is not a finding record',
    ],
  ])(
    'gives the fixed text, never the error of the copy, for %s',
    (_name, make, text) => {
      for (const run of readPaths(make())) {
        const error = errorOf(run) as FrodoError;
        expect(error).toBeInstanceOf(FrodoError);
        expect(error.message).toBe(text);
      }
    }
  );

  it.each([
    [
      'no component',
      () => {
        const { component: _component, ...rest } = finding();
        return rest as SecurityFinding;
      },
    ],
    ['a blank realm', () => finding({ realm: ' ' })],
    ['no check', () => finding({ check: undefined as never })],
    [
      'a component other than am and a realm',
      () => finding({ component: 'idm' }),
    ],
  ])(
    'refuses a finding that has %s, so that no baseline is handed out that the library would refuse',
    (_name, make) => {
      const sentence =
        'A finding cannot be put in a baseline: it has no component, no check, no id, no subject, or a realm that does not fit its component';
      for (const baseline of [undefined, valid()]) {
        const error = errorOf(() =>
          compareSecurityBaseline([make()], { baseline, now: NOW })
        ) as FrodoError;
        expect(error).toBeInstanceOf(FrodoError);
        expect(error.message).toBe(sentence);
      }
      expect(sentence).not.toMatch(/--|command|option|alpha|authn/i);
    }
  );

  it('still hands out a baseline for findings that fit, and it passes the check it is given', () => {
    const result = compareSecurityBaseline([finding(), bravo()], { now: NOW });
    expect(() => validateSecurityBaseline(result.nextBaseline)).not.toThrow();
  });

  function good() {
    return valid().findings['SEC-ATH-00000001'];
  }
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
  /** The members that every record has besides its check and its status. */
  const am = {
    component: 'am',
    realm: '/alpha',
    subject: { type: 'authn-settings', id: 'alpha' },
  };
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
      { schema: 1, findings: { a: { ...am } } },
      'not a finding record',
    ],
    [
      'a hand-edited expiry',
      {
        schema: 1,
        findings: {
          a: { ...am, check: 'c', acknowledgement: { expires: '2027-6-8' } },
        },
      },
      'invalid expiry',
    ],
    [
      'a status that is none of the five',
      { schema: 1, findings: { a: { ...am, check: 'c', status: 'bogus' } } },
      'has the status "bogus"',
    ],
    [
      'a record without a status',
      { schema: 1, findings: { a: { ...am, check: 'c' } } },
      'has the status missing',
    ],
    [
      'a status that is not a text',
      { schema: 1, findings: { a: { ...am, check: 'c', status: 1 } } },
      'has the status 1',
    ],
    [
      'a status in another case',
      {
        schema: 1,
        findings: { a: { ...am, check: 'c', status: 'Acknowledged' } },
      },
      'has the status "Acknowledged"',
    ],
    [
      'an acknowledged record without an acknowledgement',
      {
        schema: 1,
        findings: { a: { ...am, check: 'c', status: 'acknowledged' } },
      },
      'lacks a valid reason, owner, created, expires, fingerprint',
    ],
    [
      'an accepted-risk record without an acknowledgement',
      {
        schema: 1,
        findings: { a: { ...am, check: 'c', status: 'accepted-risk' } },
      },
      'lacks a valid reason, owner, created, expires, fingerprint',
    ],
    [
      'a false-positive record without an acknowledgement',
      {
        schema: 1,
        findings: { a: { ...am, check: 'c', status: 'false-positive' } },
      },
      'lacks a valid reason, owner, created, expires, fingerprint',
    ],
    [
      'an acknowledged record with an empty acknowledgement',
      {
        schema: 1,
        findings: {
          a: { ...am, check: 'c', status: 'acknowledged', acknowledgement: {} },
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
            ...am,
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
            ...am,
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
            ...am,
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
            ...am,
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
            ...am,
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
          a: { ...am, check: 'c', status: 'open', acknowledgement: 'yes' },
        },
      },
      'is not an object',
    ],
    [
      'an acknowledgement that is null',
      {
        schema: 1,
        findings: {
          a: { ...am, check: 'c', status: 'open', acknowledgement: null },
        },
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
            ...am,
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

  it('reads a baseline that a comparison wrote, and one that accept wrote', () => {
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
