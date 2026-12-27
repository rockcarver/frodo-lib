/**
 * Run tests
 *
 *        npm run test:only -- src/ops/security/Profiles.unit
 *
 * A security profile: which checks run, their risk, policy values and the dates.
 * One profile is always in force, `nist` when a caller names none, and a profile
 * that is invalid or unknown refuses the run. Hermetic: no tenant, no recording.
 */
import { jest } from '@jest/globals';
import StateImpl from '../../shared/State';
import { NEWEST_VERSION } from '../../test/utils/SecurityCatalogueKit';
import { FrodoError } from '../FrodoError';
import { BUILTIN_SECURITY_CATALOGUE, loadSecurityCatalogue } from './Catalogue';
import {
  BUILTIN_SECURITY_PROFILES,
  SECURITY_DEFAULT_PROFILE,
  securityEvaluationDay,
  securityRiskOn,
} from './Profiles';
import { scanSecurity, statusChecks, validateChecks } from './SecurityOps';
import type {
  SecurityCatalogueDocument,
  SecurityCheck,
  SecurityProfile,
  SecurityRisk,
  SecurityScheduleName,
} from './SecurityTypes';

const versions = { lib: NEWEST_VERSION };
const state = StateImpl({
  deploymentType: 'cloud',
  host: 'https://example.invalid/am',
});
const NOW = new Date('2026-12-26T12:00:00.000Z');
const SCHEDULES: SecurityScheduleName[] = [
  'transport',
  'signatures',
  'encryption',
];
const RISKS: SecurityRisk[] = [
  'critical',
  'high',
  'medium',
  'low',
  'review',
  'info',
];
const builtin = (id: string): SecurityProfile =>
  BUILTIN_SECURITY_PROFILES.find((profile) => profile.profile === id);

/** A customer profile with the members that a test adds. */
const custom = (more: Partial<SecurityProfile> = {}): SecurityProfile => ({
  kind: 'profile',
  schema: 1,
  profile: 'acme.payments',
  title: 'ACME payments',
  requires: { lib: NEWEST_VERSION },
  ...more,
});

const load = (profile?: unknown, asOf?: string) =>
  loadSecurityCatalogue({
    versions,
    profile: profile as never,
    asOf,
    now: NOW,
  });

const riskOf = (loaded: { checks: SecurityCheck[] }, id: string) =>
  loaded.checks.find((check) => check.id === id)?.risk;

describe('the bundled profiles', () => {
  it('are nist, the default, and pqc-strict, each with the three schedules', () => {
    expect(SECURITY_DEFAULT_PROFILE).toBe('nist');
    expect(BUILTIN_SECURITY_PROFILES.map((profile) => profile.profile)).toEqual(
      ['nist', 'pqc-strict']
    );
    for (const profile of BUILTIN_SECURITY_PROFILES) {
      expect(profile).toMatchObject({ kind: 'profile', schema: 1 });
      expect(Object.keys(profile.schedules).sort()).toEqual(
        [...SCHEDULES].sort()
      );
      expect(profile.title).toMatch(/\S/);
      expect(profile.basis).toMatch(/\S/);
    }
  });

  it('hold the dates of NIST IR 8547 in nist: info now, medium from 2031, high from 2036', () => {
    for (const name of SCHEDULES)
      expect(builtin('nist').schedules[name]).toEqual([
        { risk: 'info' },
        { from: '2031-01-01', risk: 'medium' },
        { from: '2036-01-01', risk: 'high' },
      ]);
    expect(builtin('nist').basis).toContain('NIST IR 8547');
  });

  it('hold stricter steps in pqc-strict', () => {
    const { schedules } = builtin('pqc-strict');
    expect(schedules.transport).toEqual([{ risk: 'high' }]);
    expect(schedules.encryption).toEqual([{ risk: 'high' }]);
    expect(schedules.signatures).toEqual([
      { risk: 'medium' },
      { from: '2031-01-01', risk: 'high' },
    ]);
  });

  it('never make pqc-strict lower than nist, on any day, above any floor', () => {
    for (const name of SCHEDULES)
      for (const floor of RISKS)
        for (const day of ['2026-01-01', '2031-01-01', '2036-01-01']) {
          const nist = securityRiskOn(
            floor,
            builtin('nist').schedules[name],
            day
          ).risk;
          const strict = securityRiskOn(
            floor,
            builtin('pqc-strict').schedules[name],
            day
          ).risk;
          expect(RISKS.indexOf(strict)).toBeLessThanOrEqual(
            RISKS.indexOf(nist)
          );
        }
  });
});

describe('the risk of a dated check on a day', () => {
  const nist = () => builtin('nist').schedules.signatures;

  it('is the floor until a step raises it, and then the higher of the two', () => {
    expect(securityRiskOn('info', nist(), '2030-12-31')).toEqual({
      risk: 'info',
      rises: [
        { on: '2031-01-01', risk: 'medium' },
        { on: '2036-01-01', risk: 'high' },
      ],
    });
    expect(securityRiskOn('info', nist(), '2031-01-01')).toEqual({
      risk: 'medium',
      since: '2031-01-01',
      rises: [{ on: '2036-01-01', risk: 'high' }],
    });
    expect(securityRiskOn('info', nist(), '2040-06-30')).toEqual({
      risk: 'high',
      since: '2036-01-01',
      rises: [],
    });
  });

  it('never lowers the floor, and does not call a step that does not raise it a rise', () => {
    expect(securityRiskOn('medium', nist(), '2031-01-01')).toEqual({
      risk: 'medium',
      rises: [{ on: '2036-01-01', risk: 'high' }],
    });
    expect(securityRiskOn('critical', nist(), '2040-01-01')).toEqual({
      risk: 'critical',
      rises: [],
    });
  });

  it('names no day for a step that is in force from the start', () => {
    expect(
      securityRiskOn(
        'info',
        builtin('pqc-strict').schedules.encryption,
        '2031-01-01'
      )
    ).toEqual({ risk: 'high', rises: [] });
  });
});

describe('the evaluation day', () => {
  it('is today (UTC), or the as-of day, which is a preview', () => {
    expect(securityEvaluationDay(undefined, NOW)).toEqual({
      day: '2026-12-26',
      preview: false,
    });
    expect(securityEvaluationDay('2026-12-26', NOW)).toEqual({
      day: '2026-12-26',
      preview: true,
    });
    expect(securityEvaluationDay('2031-01-01', NOW)).toEqual({
      day: '2031-01-01',
      preview: true,
    });
  });

  it('refuses a day before today, so that a pipeline cannot freeze the clock', () => {
    expect(() => securityEvaluationDay('2026-12-25', NOW)).toThrow(
      'is before today'
    );
  });

  it.each([
    '2031-1-1',
    '2031-02-30',
    '31-01-01',
    'today',
    '',
    5,
    null,
    '2031-01-01T00:00:00Z',
  ])('refuses %j as a day', (asOf) => {
    expect(() => securityEvaluationDay(asOf as never, NOW)).toThrow(FrodoError);
  });
});

describe('the profile in force', () => {
  it('is nist when none is named, with no check lowered or left out', () => {
    const loaded = load();
    expect(loaded.profile).toMatchObject({
      id: 'nist',
      origin: 'frodo',
      lowered: [],
      notRun: [],
    });
    expect(loaded.profile.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(loaded.profiles.map((profile) => profile.profile)).toEqual([
      'nist',
      'pqc-strict',
    ]);
    expect(loaded.evaluatedOn).toBe('2026-12-26');
    expect(statusChecks({ state, versions }).profile.id).toBe('nist');
  });

  it('can be named, and lowers nothing when it is pqc-strict', () => {
    const loaded = load('pqc-strict');
    expect(loaded.profile).toMatchObject({
      id: 'pqc-strict',
      origin: 'frodo',
      lowered: [],
      notRun: [],
    });
    expect(loaded.profile.sha256).not.toBe(load().profile.sha256);
  });

  it('hands out copies of the bundled profiles, which a caller cannot change', () => {
    load().profiles[0].schedules.signatures.length = 0;
    expect(builtin('nist').schedules.signatures).toHaveLength(3);
    expect(load().profiles[0].schedules.signatures).toHaveLength(3);
  });

  it('is nist plus its changes when a profile of a customer names no profile to extend', () => {
    const loaded = load(
      custom({ schedules: { encryption: [{ risk: 'high' }] } })
    );
    expect(loaded.profile).toMatchObject({
      id: 'acme.payments',
      origin: 'custom',
      title: 'ACME payments',
      lowered: [],
    });
  });

  it('gives a fixed risk to a check, which ends its dates, and lists it when it is lower than under nist', () => {
    const loaded = load(
      custom({ risk: { 'oauth2.client.encryption-rsa1-5': 'low' } })
    );
    expect(riskOf(loaded, 'oauth2.client.encryption-rsa1-5')).toBe('low');
    expect(
      loaded.checks.find(
        (check) => check.id === 'oauth2.client.encryption-rsa1-5'
      ).riskDates
    ).toBeUndefined();
    expect(loaded.profile.lowered).toEqual([
      {
        check: 'oauth2.client.encryption-rsa1-5',
        on: '2026-12-26',
        risk: 'low',
        nist: 'medium',
      },
    ]);
  });

  it('lists a risk that is lower than under nist only from a later day, with that day', () => {
    const loaded = load(
      custom({ schedules: { signatures: [{ risk: 'info' }] } })
    );
    expect(loaded.profile.lowered).toContainEqual({
      check: 'oauth2.access-token-signing-quantum-vulnerable',
      on: '2031-01-01',
      risk: 'info',
      nist: 'medium',
    });
    // a check whose own risk is that of the first step is lower only from the next one
    expect(loaded.profile.lowered).toContainEqual({
      check: 'saml.signature-sha1',
      on: '2036-01-01',
      risk: 'medium',
      nist: 'high',
    });
    expect(
      loaded.profile.lowered
        .filter((entry) => entry.check !== 'saml.signature-sha1')
        .every((entry) => entry.on === '2031-01-01')
    ).toBe(true);
  });

  it('runs only the families and checks that it selects, without the ones it excludes, and names the rest', () => {
    const loaded = load(
      custom({ select: { families: ['OA2'], exclude: ['SES'] } })
    );
    expect(loaded.checks.length).toBeGreaterThan(0);
    expect(loaded.checks.every((check) => check.family === 'OA2')).toBe(true);
    expect(loaded.profile.notRun).toHaveLength(
      BUILTIN_SECURITY_CATALOGUE.checks.length - loaded.checks.length
    );
    const one = load(
      custom({
        select: {
          checks: ['oauth2.pkce-not-enforced', 'authn.lockout-disabled'],
          exclude: ['authn.lockout-disabled'],
        },
      })
    );
    expect(one.checks.map((check) => check.id)).toEqual([
      'oauth2.pkce-not-enforced',
    ]);
    const without = load(
      custom({ select: { exclude: ['SES', 'oauth2.pkce-not-enforced'] } })
    );
    expect(without.profile.notRun).toEqual(
      expect.arrayContaining([
        'session.idle-timeout-long',
        'session.max-time-long',
        'oauth2.pkce-not-enforced',
      ])
    );
    expect(without.profile.notRun).toHaveLength(3);
  });

  it('asks of a check with a schedule the library that has schedules', () => {
    const layer: SecurityCatalogueDocument = {
      schema: 1,
      catalogue: 'cust',
      namespace: 'xx',
      checks: [
        {
          ...BUILTIN_SECURITY_CATALOGUE.checks.find(
            (check) => check.id === 'oauth2.pkce-not-enforced'
          ),
          id: 'xx.pkce',
          family: 'XAT',
          schedule: 'transport',
        },
        {
          ...BUILTIN_SECURITY_CATALOGUE.checks.find(
            (check) => check.id === 'oauth2.pkce-not-enforced'
          ),
          id: 'xx.later',
          family: 'XAT',
          schedule: 'later' as never,
          requires: { lib: NEWEST_VERSION },
        },
      ],
    };
    const loaded = loadSecurityCatalogue({
      versions,
      now: NOW,
      layers: [layer],
    });
    expect(loaded.notLoaded.map((entry) => [entry.id, entry.reason])).toEqual([
      [
        'xx.pkce',
        expect.stringContaining(
          `requires.lib is lower than the required ${NEWEST_VERSION}`
        ),
      ],
      [
        'xx.later',
        'invalid definition: xx.later: schedule must be one of transport, signatures, encryption',
      ],
    ]);
  });

  it('refuses a layer of another schema', () => {
    const loaded = loadSecurityCatalogue({
      versions,
      now: NOW,
      layers: [
        { schema: 2, catalogue: 'cust', namespace: 'xx', checks: [] } as never,
      ],
    });
    expect(loaded.problems).toEqual(['cust: the schema of a layer must be 1']);
    expect(loaded.layers.map((layer) => layer.name)).toEqual([
      BUILTIN_SECURITY_CATALOGUE.catalogue,
    ]);
  });

  it('knows the checks of the layers of the call', () => {
    const layer: SecurityCatalogueDocument = {
      schema: 1,
      catalogue: 'cust',
      namespace: 'xx',
      checks: [
        {
          ...BUILTIN_SECURITY_CATALOGUE.checks.find(
            (check) => check.id === 'oauth2.pkce-not-enforced'
          ),
          id: 'xx.pkce',
          family: 'XAT',
          schedule: 'transport',
          requires: { lib: NEWEST_VERSION },
        },
      ],
    };
    const loaded = loadSecurityCatalogue({
      versions,
      now: NOW,
      layers: [layer],
      profile: custom({
        risk: { 'xx.pkce': 'critical' },
        select: { families: ['XAT'] },
      }),
    });
    expect(loaded.checks.map((check) => [check.id, check.risk])).toEqual([
      ['xx.pkce', 'critical'],
    ]);
  });

  it('has one digest for one content, whatever the order of its members', () => {
    const one = load(custom({ risk: { 'oauth2.pkce-not-enforced': 'high' } }))
      .profile.sha256;
    const two = load({
      risk: { 'oauth2.pkce-not-enforced': 'high' },
      requires: { lib: NEWEST_VERSION },
      title: 'another title',
      profile: 'acme.payments',
      schema: 1,
      kind: 'profile',
    }).profile.sha256;
    const three = load(custom({ risk: { 'oauth2.pkce-not-enforced': 'low' } }))
      .profile.sha256;
    expect(two).toBe(one);
    expect(three).not.toBe(one);
  });
});

describe('a profile that cannot be used refuses the run', () => {
  const step = (from: string | undefined, risk: string) =>
    from === undefined ? { risk } : { from, risk };
  const invalid: [string, unknown, RegExp][] = [
    ['an unknown id', 'nisd', /Unknown security profile/],
    ['a number', 5, /profile/],
    ['an unknown member', custom({ checks: [] } as never), /unknown member/],
    ['another schema', custom({ schema: 2 } as never), /schema/],
    ['another kind', custom({ kind: 'layer' } as never), /kind/],
    ['no title', custom({ title: '' }), /title/],
    ['an id without a dot', custom({ profile: 'acme' }), /dot/],
    ['a bundled id', custom({ profile: 'nist' }), /bundled/],
    ['no requirement', custom({ requires: undefined }), /requires/],
    ['a newer library', custom({ requires: { lib: '99.0.0' } }), /99\.0\.0/],
    ['an unknown base', custom({ extends: 'acme.other' }), /extends/],
    [
      'an unknown schedule name',
      custom({ schedules: { later: [{ risk: 'high' }] } } as never),
      /unknown schedule/,
    ],
    [
      'a schedule with no step',
      custom({ schedules: { signatures: [] } }),
      /step/,
    ],
    [
      'a first step with a day',
      custom({
        schedules: {
          signatures: [step('2030-01-01', 'info') as never],
        },
      }),
      /first step/,
    ],
    [
      'a later step without a day',
      custom({
        schedules: { signatures: [{ risk: 'info' }, { risk: 'high' }] },
      }),
      /from/,
    ],
    [
      'days that do not rise',
      custom({
        schedules: {
          signatures: [
            { risk: 'info' },
            { from: '2031-01-01', risk: 'medium' },
            { from: '2031-01-01', risk: 'high' },
          ],
        },
      }),
      /rise/,
    ],
    [
      'risks that do not rise',
      custom({
        schedules: {
          signatures: [
            { risk: 'medium' },
            { from: '2031-01-01', risk: 'medium' },
          ],
        },
      }),
      /rise/,
    ],
    [
      'a day that is none',
      custom({
        schedules: {
          signatures: [
            { risk: 'info' },
            { from: '2031-02-30', risk: 'medium' },
          ],
        },
      }),
      /from/,
    ],
    [
      'an unknown risk',
      custom({ risk: { 'oauth2.pkce-not-enforced': 'severe' as never } }),
      /risk/,
    ],
    [
      'an unknown check id',
      custom({ risk: { 'oauth2.pkce-enforced': 'high' } }),
      /unknown check/,
    ],
    [
      'an unknown check in a selection',
      custom({ select: { checks: ['oauth2.nothing'] } }),
      /unknown check/,
    ],
    [
      'an unknown family',
      custom({ select: { families: ['ZZZ'] } }),
      /unknown family/,
    ],
    [
      'an unknown exclusion',
      custom({ select: { exclude: ['ZZZ'] } }),
      /unknown/,
    ],
    ['an empty selection', custom({ select: { checks: [] } }), /empty/],
    [
      'an unknown selection',
      custom({ select: { only: ['SES'] } } as never),
      /unknown member/,
    ],
    [
      'an unknown policy key',
      custom({ policy: { session: { maxIdle: 5 } } }),
      /policy/,
    ],
    [
      'a policy value of the wrong type',
      custom({ policy: { password: { minLength: '12' } } }),
      /password\.minLength/,
    ],
  ];

  it.each(invalid)('%s', async (_name, profile, message) => {
    const readSource = jest.fn(() => ({}));
    await expect(
      scanSecurity({
        state,
        realm: 'alpha',
        versions,
        profile: profile as never,
        readSource,
      })
    ).rejects.toThrow(message);
    expect(readSource).not.toHaveBeenCalled();
  });

  it('refuses a profile that is not plain data', () => {
    const circular: Record<string, unknown> = custom() as never;
    circular.self = circular;
    expect(() => load(circular)).toThrow(FrodoError);
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    expect(() => load(proxy)).toThrow(FrodoError);
  });

  it('refuses an unknown member named like a member of an object', () => {
    expect(() =>
      load(JSON.parse(`{"__proto__": 1, "kind": "profile"}`))
    ).toThrow(FrodoError);
  });

  it('is reported by validate as problems, and not thrown', async () => {
    const result = await validateChecks({
      state,
      versions,
      profile: custom({ risk: { 'oauth2.pkce-enforced': 'high' } }),
    });
    expect(result.ok).toBe(false);
    expect(result.problems).toEqual([
      expect.stringMatching(/acme\.payments.*unknown check/),
    ]);
    const good = await validateChecks({
      state,
      versions,
      profile: custom(),
    });
    expect(good.problems).toEqual([]);
    expect(good.ok).toBe(true);
  });

  it('tests a bundled check in validate with the shipped values, and a check of a customer with the values of the call', async () => {
    const stricter = {
      crypto: { minRsaBits: 3072 },
      password: { minLength: 16 },
      session: { maxIdleMinutes: 5, maxSessionMinutes: 60 },
    };
    // a check of a customer whose test holds under the stricter value only
    const layer = {
      catalogue: 'acme',
      namespace: 'acme',
      checks: [
        {
          ...BUILTIN_SECURITY_CATALOGUE.checks.find(
            (check) => check.id === 'oauth2.jwks-rsa-key-short'
          ),
          id: 'acme.rsa-key-short',
          family: 'XAC',
          tests: [
            {
              name: 'a key of 2048 bits is short',
              data: [{ _id: 'sig RSA 2048', kty: 'RSA', bits: 2048 }],
              expect: 'finding' as const,
            },
          ],
        },
      ],
    };
    for (const values of [
      { profile: custom({ policy: stricter }) },
      { policy: stricter },
    ]) {
      const result = await validateChecks({
        state,
        versions,
        layers: [layer],
        ...values,
      });
      expect(result.problems).toEqual([]);
      expect(result.testResults.filter((entry) => !entry.ok)).toEqual([]);
      expect(result.testResults).toContainEqual(
        expect.objectContaining({ check: 'acme.rsa-key-short', ok: true })
      );
      expect(result.ok).toBe(true);
    }
  });

  it('tests every check in validate, whatever the profile selects', async () => {
    const all = await validateChecks({ state, versions });
    const narrow = await validateChecks({
      state,
      versions,
      profile: custom({ select: { families: ['SES'] } }),
    });
    expect(narrow.testResults).toHaveLength(all.testResults.length);
    expect(narrow.ok).toBe(true);
  });
});
