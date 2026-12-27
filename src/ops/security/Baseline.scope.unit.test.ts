/**
 * Run tests
 *
 *        npm run test:only Baseline.scope.unit
 *
 * What a comparison of a baseline may touch when findings belong to a component
 * that has no realm: only the records of the components that the run covered
 * and, for Access Management, of the realm that it was narrowed to. And what a
 * finding that belongs to no realm looks like in the next baseline. Pure
 * functions, no tenant.
 */
import { withPollutedPrototypes } from '../../test/utils/SecurityLoopbackKit';
import { FrodoError } from '../FrodoError';
import {
  acceptSecurityBaseline,
  compareSecurityBaseline,
  validateSecurityBaseline,
} from './Baseline';
import type {
  SecurityBaseline,
  SecurityComponent,
  SecurityFinding,
} from './SecurityTypes';

const NOW = new Date('2026-12-08T12:00:00.000Z');

const finding = (over: Partial<SecurityFinding> = {}): SecurityFinding => ({
  component: 'am',
  id: 'SEC-ATH-00000001',
  realm: '/alpha',
  check: 'authn.lockout-disabled',
  subject: { type: 'authn-settings', id: '/alpha' },
  risk: 'high',
  title: 'Lockout is off',
  evidence: {},
  fingerprint: 'fingerprint-1',
  origin: 'frodo',
  mitigation: [
    {
      level: 1,
      strategy: 'manual',
      summary: 'review it',
      params: {},
      steps: [],
      reversible: true,
    },
  ],
  ...over,
});

/** The finding of a check of the component idm: it has no realm. */
const idm = (over: Partial<SecurityFinding> = {}): SecurityFinding => {
  const { realm: _realm, ...rest } = finding();
  void _realm;
  return {
    ...rest,
    component: 'idm',
    id: 'SEC-IDM-00000001',
    check: 'idm.access-policy',
    subject: { type: 'idm-access-rule', id: 'rule-1' },
    ...over,
  };
};

const alpha = finding();
const bravo = finding({
  id: 'SEC-ATH-00000002',
  realm: '/bravo',
  subject: { type: 'authn-settings', id: '/bravo' },
});
const rule = idm();

/** A baseline of the findings of two realms and of one rule of Identity Management. */
const baseline = (): SecurityBaseline =>
  compareSecurityBaseline([alpha, bravo, rule], {
    now: NOW,
    metadata: {
      environment: {
        deployment: 'cloud',
        realms: ['/alpha', '/bravo'],
        components: ['am', 'idm'],
      },
    },
  }).nextBaseline;

const ALL: SecurityComponent[] = ['am', 'idm'];
const ids = (resolved: { id: string }[]) => resolved.map(({ id }) => id).sort();

describe('a finding that belongs to no realm in a baseline', () => {
  it('makes a record with no realm member at all, and is known again on the next run', () => {
    const first = compareSecurityBaseline([rule], { now: NOW });
    const record = first.nextBaseline.findings['SEC-IDM-00000001'];
    expect(record).toMatchObject({ component: 'idm', status: 'open' });
    expect(Object.hasOwn(record, 'realm')).toBe(false);
    expect(JSON.stringify(first.nextBaseline)).not.toContain('"realm"');
    const again = compareSecurityBaseline([rule], {
      baseline: first.nextBaseline,
      now: NOW,
    });
    expect(again.findings[0].status).toBe('known');
    const next = again.nextBaseline.findings['SEC-IDM-00000001'];
    expect(Object.hasOwn(next, 'realm')).toBe(false);
    // a changed fingerprint reopens it, and the record still has no realm
    const reopened = compareSecurityBaseline(
      [idm({ fingerprint: 'fingerprint-2' })],
      { baseline: first.nextBaseline, now: NOW }
    );
    expect(reopened.findings[0].status).toBe('reopened');
    expect(
      Object.hasOwn(reopened.nextBaseline.findings['SEC-IDM-00000001'], 'realm')
    ).toBe(false);
  });

  it('is not taken for a finding of the root realm, of the realm that is the empty text, or of any realm', () => {
    for (const realm of ['/', '', '/alpha', 'alpha']) {
      const stored = {
        schema: 1,
        findings: {
          'SEC-IDM-00000001': {
            component: 'am',
            realm,
            check: 'idm.access-policy',
            subject: { type: 'idm-access-rule', id: 'rule-1' },
            risk: 'high',
            fingerprint: 'fingerprint-1',
            status: 'open',
            firstSeen: '2026-12-01',
            lastSeen: '2026-12-01',
          },
        },
      };
      if (realm === '') {
        // a record of am with no realm is refused, so that it cannot stand for a finding that has none
        expect(() =>
          compareSecurityBaseline([rule], {
            baseline: stored as never,
            now: NOW,
          })
        ).toThrow(FrodoError);
        continue;
      }
      const result = compareSecurityBaseline([rule], {
        baseline: stored as never,
        now: NOW,
      });
      expect(result.findings[0].status).toBe('new');
      expect(result.nextBaseline.findings['SEC-IDM-00000001']).toMatchObject({
        component: 'idm',
      });
      expect(
        Object.hasOwn(result.nextBaseline.findings['SEC-IDM-00000001'], 'realm')
      ).toBe(false);
    }
  });

  it('is not the record of a finding of the root realm that has the same id', () => {
    const root = finding({ id: 'SEC-IDM-00000001', realm: '/' });
    const stored = compareSecurityBaseline([rule], { now: NOW }).nextBaseline;
    expect(
      compareSecurityBaseline([root], { baseline: stored, now: NOW })
        .findings[0].status
    ).toBe('new');
  });

  it('is refused when it would make a record that the library refuses to read', () => {
    const withRealm = idm({ realm: '/alpha' });
    expect(() => compareSecurityBaseline([withRealm], { now: NOW })).toThrow(
      'A finding cannot be put in a baseline'
    );
    expect(() =>
      compareSecurityBaseline([finding({ realm: ' ' })], { now: NOW })
    ).toThrow('A finding cannot be put in a baseline');
  });

  it('takes a finding of the whole of Access Management, which belongs to no realm, and no realm resolves it', () => {
    const { realm: _realm, ...noRealm } = finding();
    void _realm;
    const first = compareSecurityBaseline([noRealm], { now: NOW });
    const [record] = Object.values(first.nextBaseline.findings);
    expect(record.component).toBe('am');
    expect(Object.hasOwn(record, 'realm')).toBe(false);
    const narrowed = compareSecurityBaseline([], {
      baseline: first.nextBaseline,
      realm: '/',
      prune: true,
      now: NOW,
    });
    expect(narrowed.gone).toEqual([]);
    expect(narrowed.nextBaseline.findings).toEqual(first.nextBaseline.findings);
    const again = compareSecurityBaseline([noRealm], {
      baseline: first.nextBaseline,
      now: NOW,
    });
    expect(again.findings[0].status).toBe('known');
  });
});

describe('a comparison reads what it is given from the objects that it is given', () => {
  it('gives a finding that has no realm none, whatever a polluted prototype holds, and keeps its own component', async () => {
    await withPollutedPrototypes(
      { realm: '/alpha', component: 'am' },
      async () => {
        const result = compareSecurityBaseline([rule], { now: NOW });
        const record = result.nextBaseline.findings['SEC-IDM-00000001'];
        expect(Object.hasOwn(record, 'realm')).toBe(false);
        expect(record.component).toBe('idm');
        // and the next run knows it again, as the one that it is
        const again = compareSecurityBaseline([rule], {
          baseline: result.nextBaseline,
          now: NOW,
        });
        expect(again.findings[0].status).toBe('known');
      }
    );
  });

  it('covers every component when none is given, whatever a polluted prototype holds as the components, and never reads a realm that it holds', async () => {
    const stored = baseline();
    await withPollutedPrototypes(
      { components: ['am'], realm: '/bravo', prune: true },
      async () => {
        const result = compareSecurityBaseline([], {
          baseline: stored,
          now: NOW,
        });
        expect(ids(result.gone)).toEqual([
          'SEC-ATH-00000001',
          'SEC-ATH-00000002',
          'SEC-IDM-00000001',
        ]);
        expect(Object.keys(result.nextBaseline.findings)).toHaveLength(3);
        const accepted = acceptSecurityBaseline(stored, {
          check: 'idm.access-policy',
          reason: 'reviewed',
          owner: 'security-owner',
          now: NOW,
        });
        expect(accepted.findings['SEC-IDM-00000001'].status).toBe(
          'acknowledged'
        );
      }
    );
  });
});

/**
 * Run with a member that the prototypes of the objects that the library makes
 * have as a definition, not as a plain value: a member that cannot be assigned
 * (`readonly`) or one whose setter swallows what is assigned (`swallow`). The
 * definitions are taken away afterwards, whatever the function does.
 */
function withPrototypeDefinition(
  name: string,
  mode: 'readonly' | 'swallow',
  run: () => void
): void {
  const targets = [
    Object.prototype,
    Object.getPrototypeOf(structuredClone({})) as object,
  ];
  const saved = new Map<object, PropertyDescriptor | undefined>();
  try {
    for (const target of new Set(targets)) {
      saved.set(target, Object.getOwnPropertyDescriptor(target, name));
      Object.defineProperty(
        target,
        name,
        mode === 'readonly'
          ? {
              value: ['idm'],
              writable: false,
              enumerable: false,
              configurable: true,
            }
          : {
              get: () => ['idm'],
              set: () => undefined,
              enumerable: false,
              configurable: true,
            }
      );
    }
    run();
  } finally {
    for (const [target, descriptor] of saved)
      if (descriptor) Object.defineProperty(target, name, descriptor);
      else delete (target as Record<string, unknown>)[name];
  }
}

describe('the components of the next baseline are defined, not assigned', () => {
  it.each(['readonly', 'swallow'] as const)(
    'holds the union as a member of its own whatever a prototype defines under that name (%s)',
    (mode) => {
      // a baseline that names its components, and a run whose metadata does not
      const stored = baseline();
      withPrototypeDefinition('components', mode, () => {
        const next = compareSecurityBaseline([alpha], {
          baseline: stored,
          now: NOW,
          metadata: {
            environment: { deployment: 'cloud', realms: ['/alpha'] },
          },
        }).nextBaseline as unknown as {
          environment: Record<string, unknown>;
        };
        expect(Object.hasOwn(next.environment, 'components')).toBe(true);
        expect(next.environment.components).toEqual(['am', 'idm']);
        expect(JSON.parse(JSON.stringify(next)).environment.components).toEqual(
          ['am', 'idm']
        );
      });
    }
  );
});

describe('what a run resolves and prunes: the components that it covered, and for am the realm', () => {
  const resolvedBy = (
    components: SecurityComponent[] | undefined,
    realm: string | undefined,
    over: { prune?: boolean; evaluatedChecks?: string[] } = {}
  ) =>
    compareSecurityBaseline([], {
      baseline: baseline(),
      now: NOW,
      components,
      realm,
      ...over,
    });

  it.each([
    ['am only, one realm', ['am'], '/alpha', ['SEC-ATH-00000001']],
    [
      'am only, every realm',
      ['am'],
      undefined,
      ['SEC-ATH-00000001', 'SEC-ATH-00000002'],
    ],
    ['idm only', ['idm'], undefined, ['SEC-IDM-00000001']],
    [
      'everything, one realm',
      ALL,
      '/alpha',
      ['SEC-ATH-00000001', 'SEC-IDM-00000001'],
    ],
    [
      'everything, no realm',
      ALL,
      undefined,
      ['SEC-ATH-00000001', 'SEC-ATH-00000002', 'SEC-IDM-00000001'],
    ],
    [
      'no component named',
      undefined,
      '/bravo',
      ['SEC-ATH-00000002', 'SEC-IDM-00000001'],
    ],
  ] as [
    string,
    SecurityComponent[] | undefined,
    string | undefined,
    string[],
  ][])(
    'resolves %s: exactly the records of what it covered',
    (_what, components, realm, expected) => {
      const result = resolvedBy(components, realm);
      expect(ids(result.gone)).toEqual(expected);
      expect(result.summary.resolved).toBe(expected.length);
    }
  );

  it.each([
    ['am only, one realm', ['am'], '/alpha'],
    ['idm only', ['idm'], undefined],
    ['everything, one realm', ALL, '/alpha'],
  ] as [string, SecurityComponent[], string | undefined][])(
    'leaves every record that a run of %s did not cover byte for byte as it was, when it prunes',
    (_what, components, realm) => {
      const before = baseline();
      const pruned = resolvedBy(components, realm, { prune: true });
      const gone = new Set(ids(pruned.gone));
      for (const [id, record] of Object.entries(before.findings))
        if (gone.has(id))
          expect(pruned.nextBaseline.findings[id]).toBeUndefined();
        else expect(pruned.nextBaseline.findings[id]).toEqual(record);
      expect(Object.keys(pruned.nextBaseline.findings)).toHaveLength(
        Object.keys(before.findings).length - gone.size
      );
    }
  );

  it('leaves the record of a component that it did not cover alone even when no check was told to be evaluated', () => {
    // no list of evaluated checks: the components are the only scope there is
    const result = resolvedBy(['idm'], '/alpha');
    expect(ids(result.gone)).toEqual(['SEC-IDM-00000001']);
    expect(ids(resolvedBy(['am'], undefined).gone)).toEqual([
      'SEC-ATH-00000001',
      'SEC-ATH-00000002',
    ]);
  });

  it('also needs the check of a record to have been evaluated, for a record of a component that it covered', () => {
    const result = resolvedBy(ALL, undefined, {
      evaluatedChecks: ['idm.access-policy'],
    });
    expect(ids(result.gone)).toEqual(['SEC-IDM-00000001']);
    expect(
      ids(resolvedBy(['idm'], undefined, { evaluatedChecks: [] }).gone)
    ).toEqual([]);
  });

  it('does not resolve a record of the component idm because a realm is named, and does not need one', () => {
    // a realm that only the run of am names is not the realm of a record that has none
    for (const realm of ['/alpha', '/', '/zzz'])
      expect(ids(resolvedBy(['idm'], realm).gone)).toEqual([
        'SEC-IDM-00000001',
      ]);
  });

  it('resolves a finding that is current as known, never as resolved, whatever it covers', () => {
    const result = compareSecurityBaseline([rule, alpha], {
      baseline: baseline(),
      now: NOW,
      components: ['idm'],
    });
    expect(result.gone).toEqual([]);
    expect(result.findings.map((item) => item.status)).toEqual([
      'known',
      'known',
    ]);
  });

  it('refuses components that are not usable, with a fixed text, before it compares anything', () => {
    for (const components of [[], ['x'], 'am', ['__proto__'], ['AM'], null]) {
      const error = (() => {
        try {
          compareSecurityBaseline([alpha], {
            now: NOW,
            components: components as never,
          });
        } catch (thrown) {
          return thrown as Error;
        }
        return undefined;
      })();
      expect(error).toBeInstanceOf(FrodoError);
      expect(error?.message).toMatch(/^The (list of )?components /);
    }
  });
});

describe('the components that a baseline names', () => {
  const named = (
    stored: SecurityBaseline,
    components?: SecurityComponent[],
    extra = {}
  ) =>
    (
      compareSecurityBaseline([], {
        baseline: stored,
        now: NOW,
        components,
        metadata: {
          environment: {
            deployment: 'cloud',
            realms: components?.includes('am') === false ? [] : ['/alpha'],
            ...(components === undefined ? {} : { components }),
            ...extra,
          },
        },
      }).nextBaseline as unknown as {
        environment: { realms: string[]; components?: string[] };
      }
    ).environment;

  it('is the union of what it had and what the run covered, never the last run alone', () => {
    const stored = baseline();
    expect(named(stored, ['idm']).components).toEqual(['am', 'idm']);
    expect(named(stored, ['am']).components).toEqual(['am', 'idm']);
    const onlyAm = compareSecurityBaseline([alpha], {
      now: NOW,
      metadata: {
        environment: {
          deployment: 'cloud',
          realms: ['/alpha'],
          components: ['am'],
        },
      },
    }).nextBaseline;
    expect(named(onlyAm, ['idm']).components).toEqual(['am', 'idm']);
    expect(named(onlyAm, ['am']).components).toEqual(['am']);
  });

  it('is what the run covered when the baseline named none, and is kept when the run names none', () => {
    const bare = compareSecurityBaseline([], { now: NOW }).nextBaseline;
    expect(named(bare, ['idm']).components).toEqual(['idm']);
    const kept = compareSecurityBaseline([], {
      baseline: baseline(),
      now: NOW,
      metadata: { environment: { deployment: 'cloud', realms: ['/alpha'] } },
    }).nextBaseline as unknown as { environment: { components: string[] } };
    expect(kept.environment.components).toEqual(['am', 'idm']);
  });

  it('keeps the realms of the baseline when the run covers a component that has none', () => {
    expect(named(baseline(), ['idm']).realms).toEqual(['/alpha', '/bravo']);
  });

  it('holds only the words of a component, each once, in the order of the registry', () => {
    const stored = baseline() as unknown as {
      environment: Record<string, unknown>;
    };
    stored.environment.components = [
      'idm',
      '__proto__',
      5,
      'idm',
      null,
      'constructor',
    ];
    expect(named(stored as never, ['idm']).components).toEqual(['idm']);
    stored.environment.components = 'am';
    expect(named(stored as never, ['am']).components).toEqual(['am']);
  });

  it('reads the components of the metadata and of the baseline from them only', async () => {
    const stored = baseline() as unknown as {
      environment: Record<string, unknown>;
    };
    delete stored.environment.components;
    await withPollutedPrototypes({ components: ['idm'] }, async () => {
      expect(named(stored as never, ['am']).components).toEqual(['am']);
    });
  });
});

describe('accepting findings of a check that has no realm', () => {
  const accept = (
    stored: SecurityBaseline,
    over: Parameters<typeof acceptSecurityBaseline>[1]
  ) => acceptSecurityBaseline(stored, { ...over, now: NOW });
  const base = { reason: 'reviewed', owner: 'security-owner' };

  it('needs no realm for a check of am in a baseline that holds one realm and a record that has none', () => {
    const oneRealm = compareSecurityBaseline([alpha, rule], {
      now: NOW,
    }).nextBaseline;
    const accepted = accept(oneRealm, {
      ...base,
      check: 'authn.lockout-disabled',
    });
    expect(accepted.findings['SEC-ATH-00000001'].status).toBe('acknowledged');
    expect(accepted.findings['SEC-IDM-00000001'].status).toBe('open');
  });

  it('needs a realm for a check of am that is in more than one realm, and not for one that is in a single realm', () => {
    const stored = baseline();
    expect(() =>
      accept(stored, { ...base, check: 'authn.lockout-disabled' })
    ).toThrow('name the realm to accept check authn.lockout-disabled in');
    const accepted = accept(stored, {
      ...base,
      check: 'authn.lockout-disabled',
      realm: '/alpha',
    });
    expect(accepted.findings['SEC-ATH-00000001'].status).toBe('acknowledged');
    expect(accepted.findings['SEC-ATH-00000002'].status).toBe('open');
    // the other realm holds another check: the check that is in one realm only needs none
    const mixed = compareSecurityBaseline(
      [
        alpha,
        bravo,
        finding({ id: 'SEC-SES-00000003', check: 'session.idle-timeout-long' }),
      ],
      { now: NOW }
    ).nextBaseline;
    expect(
      accept(mixed, { ...base, check: 'session.idle-timeout-long' }).findings[
        'SEC-SES-00000003'
      ].status
    ).toBe('acknowledged');
  });

  it('accepts a check that has no realm without one, every record of it', () => {
    const two = idm({
      id: 'SEC-IDM-00000002',
      subject: { type: 'idm-access-rule', id: 'rule-2' },
    });
    const stored = compareSecurityBaseline([alpha, bravo, rule, two], {
      now: NOW,
    }).nextBaseline;
    const accepted = accept(stored, { ...base, check: 'idm.access-policy' });
    expect(accepted.findings['SEC-IDM-00000001'].status).toBe('acknowledged');
    expect(accepted.findings['SEC-IDM-00000002'].status).toBe('acknowledged');
    expect(accepted.findings['SEC-ATH-00000001'].status).toBe('open');
    expect(Object.hasOwn(accepted.findings['SEC-IDM-00000001'], 'realm')).toBe(
      false
    );
  });

  it('refuses a realm for a check that has no realm, with a fixed sentence, and changes nothing', () => {
    const stored = baseline();
    const before = structuredClone(stored);
    for (const realm of ['/alpha', '/', 'alpha', '']) {
      const error = (() => {
        try {
          accept(stored, { ...base, check: 'idm.access-policy', realm });
        } catch (thrown) {
          return thrown as Error;
        }
        return undefined;
      })();
      expect(error).toBeInstanceOf(FrodoError);
      expect(error?.message).toBe(
        'The findings of check idm.access-policy belong to no realm, so a realm cannot be named to accept them'
      );
    }
    expect(stored).toEqual(before);
  });

  it('says that a check is not in the baseline, and not that its findings belong to no realm, when a realm is named for it', () => {
    const stored = baseline();
    const before = structuredClone(stored);
    for (const realm of ['/alpha', '/', '/bravo'])
      expect(() =>
        accept(stored, { ...base, check: 'nope.not-a-check', realm })
      ).toThrow(`No findings for check in realm ${realm}: nope.not-a-check`);
    expect(() =>
      accept(stored, { ...base, check: 'nope.not-a-check' })
    ).toThrow('No findings for check: nope.not-a-check');
    expect(stored).toEqual(before);
  });

  it('accepts one check id that is on a record of am and on a record that has no realm: a realm takes only the record of that realm', () => {
    const shared = 'shared.check';
    const stored = compareSecurityBaseline(
      [
        finding({ check: shared }),
        finding({
          id: 'SEC-ATH-00000002',
          realm: '/bravo',
          check: shared,
          subject: { type: 'authn-settings', id: '/bravo' },
        }),
        idm({ check: shared }),
      ],
      { now: NOW }
    ).nextBaseline;
    const statuses = (accepted: SecurityBaseline) =>
      Object.fromEntries(
        Object.entries(accepted.findings).map(([id, record]) => [
          id,
          record.status,
        ])
      );
    // the realm of am: the record of that realm only, never the record that has no realm
    expect(
      statuses(accept(stored, { ...base, check: shared, realm: '/alpha' }))
    ).toEqual({
      'SEC-ATH-00000001': 'acknowledged',
      'SEC-ATH-00000002': 'open',
      'SEC-IDM-00000001': 'open',
    });
    // a realm that has no record of the check: the record that has no realm is not taken for it
    const other = compareSecurityBaseline(
      [finding({ check: shared }), idm({ check: shared })],
      { now: NOW }
    ).nextBaseline;
    expect(() =>
      accept(other, { ...base, check: shared, realm: '/bravo' })
    ).toThrow('No findings for check in realm /bravo: shared.check');
    // no realm, and a check that is in one realm only: every record of the check
    expect(statuses(accept(other, { ...base, check: shared }))).toEqual({
      'SEC-ATH-00000001': 'acknowledged',
      'SEC-IDM-00000001': 'acknowledged',
    });
    // no realm, and a check that is in two realms: the realm must be named, whatever the record that has none
    expect(() => accept(stored, { ...base, check: shared })).toThrow(
      'name the realm to accept check shared.check in'
    );
  });

  it('accepts one finding that has no realm by its id', () => {
    const accepted = accept(baseline(), { ...base, id: 'SEC-IDM-00000001' });
    expect(accepted.findings['SEC-IDM-00000001'].status).toBe('acknowledged');
    expect(accepted.findings['SEC-IDM-00000001'].acknowledgement).toMatchObject(
      { fingerprint: 'fingerprint-1' }
    );
    expect(() => validateSecurityBaseline(accepted)).not.toThrow();
  });

  it('does not take a record that has no realm for one of a realm that a polluted prototype names', async () => {
    await withPollutedPrototypes({ realm: '/alpha' }, async () => {
      expect(() =>
        accept(baseline(), {
          ...base,
          check: 'idm.access-policy',
          realm: '/alpha',
        })
      ).toThrow('belong to no realm');
      const accepted = accept(baseline(), {
        ...base,
        check: 'idm.access-policy',
      });
      expect(accepted.findings['SEC-IDM-00000001'].status).toBe('acknowledged');
    });
  });
});
