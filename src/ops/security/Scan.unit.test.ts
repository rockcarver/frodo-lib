import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { jest } from '@jest/globals';
import StateImpl from '../../shared/State';
import { getVersionFromPackage } from '../../shared/Version';
import {
  BUNDLED_CHECKS,
  neededBy,
  NEWEST_VERSION,
  notLoadedAt,
} from '../../test/utils/SecurityCatalogueKit';
import { FrodoError } from '../FrodoError';
import { BUILTIN_SECURITY_CATALOGUE, SECURITY_CAPABILITIES } from './Catalogue';
import {
  runSecurityChecks,
  securityGet,
  SecuritySourceNotApplicableError,
} from './Evaluate';
import { SECURITY_REGEX_INPUT_MAX_LENGTH } from './Safety';
import {
  acceptBaseline,
  compareBaselines,
  describeSecurityFinding,
  scanSecurity,
  statusChecks,
  validateChecks,
  type ScanSecurityOptions,
} from './SecurityOps';
import type {
  SecurityCatalogueDocument,
  SecurityCheck,
  SecuritySourceName,
} from './SecurityTypes';
import { readAuthenticationSecuritySource } from './Sources/AuthenticationSettings';
import { readProviderSecuritySource } from './Sources/OAuth2Provider';

const __dirname = dirname(fileURLToPath(import.meta.url));
const BASELINE = SECURITY_CAPABILITIES.baseline;
const versions = { lib: NEWEST_VERSION };
const state = StateImpl({
  deploymentType: 'cloud',
  host: 'https://example.invalid/am',
});

const goldenPolicy = JSON.parse(
  readFileSync(
    join(
      __dirname,
      '../../test/golden/password-policy/files/realms/alpha/password-policy/alpha_user-password-policy.json'
    ),
    'utf8'
  )
);

const scan = (options: Partial<ScanSecurityOptions> = {}) =>
  scanSecurity({ state, realm: 'alpha', versions, ...options });

describe('the version gate of the bundled catalogue', () => {
  it('loads the bundled checks that the library is new enough for, and names the version that each other one needs', async () => {
    const running = getVersionFromPackage();
    const missing = notLoadedAt(running);
    const result = await scanSecurity({
      state,
      realm: 'alpha',
      readSource: () => ({}),
    });
    expect(result.tool.lib).toBe(running);
    expect(result.tool.lib).not.toContain(process.version);
    expect(result.coverage.checksNotLoaded).toBe(missing);
    expect(result.catalogue.notLoaded).toHaveLength(missing);
    // each check that is not loaded names the version that it needs
    for (const entry of result.catalogue.notLoaded)
      expect(entry.reason).toBe(`needs frodo-lib >= ${neededBy(entry.id)}`);
    const status = statusChecks({ state });
    expect(status.versions).toEqual({ lib: running });
    expect(status.notLoaded).toHaveLength(missing);
  });

  it('says that nothing ran, and fails a strict scan, when no check is loaded', async () => {
    const result = await scan({
      versions: { lib: '5.0.0-1' },
      readSource: () => ({}),
      strictCatalogue: true,
    });
    expect(result.coverage.checksRun).toBe(0);
    expect(result.coverage.checksNotLoaded).toBe(BUNDLED_CHECKS);
    expect(result.exitCode).toBe(2);
  });

  it('refuses versions without lib and an unusable version, once', async () => {
    for (const bad of [{ cli: '1.0.0' }, { lib: 'x.y' }, {}]) {
      await expect(
        scan({ versions: bad as never, readSource: () => ({}) })
      ).rejects.toThrow(FrodoError);
      expect(() => statusChecks({ state, versions: bad as never })).toThrow(
        FrodoError
      );
      await expect(
        validateChecks({ state, versions: bad as never })
      ).rejects.toThrow(FrodoError);
    }
  });
});

describe('failOn', () => {
  it.each(['banana', 'HIGH', '', null, 5])(
    'refuses %j instead of switching the gate off',
    async (failOn) => {
      await expect(
        scan({
          failOn: failOn as never,
          readSource: () => ({
            accountlockout: { loginFailureLockoutMode: false },
          }),
        })
      ).rejects.toMatchObject({
        name: 'FrodoError',
        message: expect.stringContaining('failOn'),
      });
    }
  );

  it.each(['critical', 'high', 'medium', 'low', 'review', 'info'] as const)(
    'accepts %s',
    async (failOn) => {
      const result = await scan({
        failOn,
        checks: ['authn.lockout-disabled'],
        readSource: () => ({
          accountlockout: { loginFailureLockoutMode: false },
        }),
      });
      expect(result.failOn).toBe(failOn);
      expect(result.exitCode).toBe(failOn === 'critical' ? 0 : 1);
    }
  );
});

describe('exit codes and realm form', () => {
  const failing = (source: SecuritySourceName) => {
    if (source === 'authn-settings')
      return { accountlockout: { loginFailureLockoutMode: false } };
    throw new Error('this source is down');
  };

  it('gives incomplete coverage precedence over a failing finding', async () => {
    const result = await scan({
      checks: ['authn.lockout-disabled', 'session.idle-timeout-long'],
      readSource: failing,
    });
    expect(result.findings.some((finding) => finding.fails)).toBe(true);
    expect(result.coverage.sourcesUnreadable).toHaveLength(1);
    expect(result.exitCode).toBe(2);
  });

  it('fails with 1 when only a finding fails', async () => {
    const result = await scan({
      checks: ['authn.lockout-disabled'],
      readSource: failing,
    });
    expect(result.exitCode).toBe(1);
  });

  it.each(['alpha', '/alpha', 'alpha/', '/alpha/', '//alpha', ' alpha '])(
    'scans the realm written as %j as /alpha',
    async (realm) => {
      const reference = await scan({
        realm: '/alpha',
        checks: ['authn.lockout-disabled'],
        readSource: failing,
      });
      const result = await scan({
        realm,
        checks: ['authn.lockout-disabled'],
        readSource: failing,
      });
      expect(result.environment.realms).toEqual(['/alpha']);
      expect(result.findings[0].realm).toBe('/alpha');
      expect(result.findings[0].id).toBe(reference.findings[0].id);
      expect(
        Object.values(result.nextBaseline.findings).map((entry) => entry.realm)
      ).toEqual(['/alpha']);
    }
  );

  it('does not treat a different case as the same realm', async () => {
    const lower = await scan({
      realm: 'alpha',
      checks: ['authn.lockout-disabled'],
      readSource: failing,
    });
    const upper = await scan({
      realm: 'Alpha',
      checks: ['authn.lockout-disabled'],
      readSource: failing,
    });
    expect(upper.environment.realms).toEqual(['/Alpha']);
    expect(upper.findings[0].id).not.toBe(lower.findings[0].id);
  });
});

const source = (report: {
  coverage: { sourcesUnreadable: { source: string }[] };
}) => report.coverage.sourcesUnreadable.map((entry) => entry.source);

describe('a source or a check that cannot be evaluated', () => {
  it('reports a source that is not a list as unreadable with the check named, and goes on', async () => {
    const result = await scan({
      checks: [
        'oauth2.client.implicit-grant',
        'oauth2.client.password-grant',
        'authn.lockout-disabled',
      ],
      readSource: (source) =>
        source === 'oauth2-clients'
          ? { not: 'a list' }
          : { accountlockout: { loginFailureLockoutMode: false } },
    });
    expect(result.coverage.sourcesUnreadable).toEqual([
      {
        source: 'oauth2-clients',
        check: 'oauth2.client.implicit-grant',
        error:
          'check oauth2.client.implicit-grant: The source did not answer a list',
      },
      {
        source: 'oauth2-clients',
        check: 'oauth2.client.password-grant',
        error:
          'check oauth2.client.password-grant: The source did not answer a list',
      },
    ]);
    expect(result.coverage.checksRun).toBe(1);
    expect(result.exitCode).toBe(2);
    expect(result.findings.map((finding) => finding.check)).toEqual([
      'authn.lockout-disabled',
    ]);
  });

  it.each([
    ['a text', 'validator'],
    ['an object', { a: 1 }],
    ['a number', 7],
  ])(
    'reports a validator list that is %s as unreadable, not as a thrown error',
    async (_name, validator) => {
      const result = await scan({
        checks: [
          'password.min-length',
          'password.no-dictionary',
          'password.no-repeated-characters',
        ],
        readSource: () => ({ type: 'password-policy', validator }),
      });
      expect(
        result.coverage.sourcesUnreadable.map((entry) => entry.check)
      ).toEqual([
        'password.min-length',
        'password.no-repeated-characters',
        'password.no-dictionary',
      ]);
      expect(result.findings).toEqual([]);
      expect(result.exitCode).toBe(2);
      expect(result.coverage.checksRun).toBe(0);
      for (const entry of result.coverage.sourcesUnreadable)
        expect(entry.error).toBe(
          `check ${entry.check}: The value at "validator" is not a list`
        );
    }
  );

  it('drops the findings of a check whose plan fails, and keeps the other checks', async () => {
    const check = {
      id: 'xx.pw',
      family: 'XPW',
      title: 'pw',
      risk: 'low',
      applies: { deployments: ['cloud'] },
      subject: { type: 'password-policy', id: '{realm}_user' },
      evidence: [{ name: 'validators', list: 'validator', path: 'type' }],
      read: 'password-policy',
      evaluate: { type: 'property', path: 'type', op: 'present' },
      mitigation: [
        {
          level: 1,
          strategy: 'assisted',
          summary: 's',
          manual: { console: 'x' },
          reversible: true,
          preconditions: [],
          script: [
            {
              op: 'set-in-element',
              from: 'validator',
              where: { path: 'type', op: 'eq', value: 'x' },
              path: 'enabled',
              to: true,
            },
          ],
        },
      ],
      requires: { lib: BASELINE },
      tests: [
        {
          name: 't',
          data: { type: 'p', validator: [{ type: 'x' }] },
          expect: 'finding',
        },
      ],
    } as unknown as SecurityCheck;
    const layer: SecurityCatalogueDocument = {
      schema: 1,
      catalogue: 'cust',
      namespace: 'xx',
      allowMitigations: true,
      checks: [check],
    };
    const result = await scan({
      layers: [layer],
      allowCustomMitigations: true,
      checks: ['xx.pw', 'password.no-dictionary'],
      readSource: () => ({ type: 'p', validator: 'oops' }),
    });
    expect(result.findings).toEqual([]);
    expect(result.coverage.sourcesUnreadable).toHaveLength(2);
    expect(result.coverage.sourcesUnreadable).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ source: 'password-policy', check: 'xx.pw' }),
        expect.objectContaining({
          source: 'password-policy',
          check: 'password.no-dictionary',
        }),
      ])
    );
  });

  it('isolates a failing check on a paged source and keeps the others', async () => {
    const result = await scan({
      checks: [
        'oauth2.client.insecure-redirect',
        'oauth2.client.implicit-grant',
      ],
      readSource: async function* () {
        yield [
          {
            _id: 'c1',
            coreOAuth2ClientConfig: { redirectionUris: 'http://x.example/cb' },
            advancedOAuth2ClientConfig: { grantTypes: ['implicit'] },
          },
        ];
        yield [
          {
            _id: 'c2',
            advancedOAuth2ClientConfig: { grantTypes: ['implicit'] },
          },
        ];
      },
    });
    expect(result.coverage.checksRun).toBe(1);
    expect(result.coverage.sourcesUnreadable).toEqual([
      expect.objectContaining({
        check: 'oauth2.client.insecure-redirect',
      }),
    ]);
    expect(result.findings.map((finding) => finding.subject.id).sort()).toEqual(
      ['c1', 'c2']
    );
    expect(
      result.findings.every(
        (finding) => finding.check === 'oauth2.client.implicit-grant'
      )
    ).toBe(true);
  });

  it.each([
    ['an object without prototype', () => Object.create(null)],
    [
      'an object whose toString throws',
      () => ({
        toString() {
          throw new Error('boom');
        },
      }),
    ],
    [
      'a proxied error',
      () =>
        new Proxy(new Error('hidden'), {
          get() {
            throw new Error('trap');
          },
        }),
    ],
    ['a number', () => 42],
    ['null', () => null],
  ])('reports %s thrown by a source as unreadable', async (_name, thrown) => {
    const result = await scan({
      checks: ['authn.lockout-disabled', 'session.idle-timeout-long'],
      readSource: (source) => {
        if (source === 'authn-settings') throw thrown();
        return { maxIdleTime: 120 };
      },
    });
    expect(result.coverage.sourcesUnreadable).toEqual([
      { source: 'authn-settings', error: expect.any(String) },
    ]);
    expect(result.coverage.checksRun).toBe(1);
    expect(result.exitCode).toBe(2);
  });

  it('never resolves or prunes the findings of a source that was not read', async () => {
    const first = await scan({
      checks: ['authn.lockout-disabled'],
      readSource: () => ({
        accountlockout: { loginFailureLockoutMode: false },
      }),
    });
    expect(Object.keys(first.nextBaseline.findings)).toHaveLength(1);
    const second = await scan({
      checks: ['authn.lockout-disabled'],
      baseline: first.nextBaseline,
      pruneBaseline: true,
      readSource: () => {
        throw new Error('down');
      },
    });
    expect(second.summary.byStatus.resolved).toBe(0);
    expect(Object.keys(second.nextBaseline.findings)).toHaveLength(1);
    expect(second.exitCode).toBe(2);
  });

  // The answer of a proxy or an error page: a status 200 with a body that is
  // not the configuration. It must read as an unreadable source, never as a
  // configuration without findings, or a pruning scan resolves the baseline.
  it.each([
    ['an empty object', {}],
    ['an object of something else', { error: 'bad gateway' }],
    ['a list', []],
    ['a login page', '<html></html>'],
  ])(
    'never resolves the baseline entries of authentication settings that answer %s',
    async (_name, body) => {
      const first = await scan({
        checks: ['authn.lockout-disabled', 'authn.demo-key-alias'],
        readSource: () => ({
          accountlockout: { loginFailureLockoutMode: false },
          security: { keyAlias: 'test' },
        }),
      });
      expect(Object.keys(first.nextBaseline.findings)).toHaveLength(2);
      const second = await scan({
        checks: ['authn.lockout-disabled', 'authn.demo-key-alias'],
        baseline: first.nextBaseline,
        pruneBaseline: true,
        readSource: () =>
          readAuthenticationSecuritySource(
            { state },
            async () => body as never
          ),
      });
      expect(source(second)).toEqual(['authn-settings']);
      expect(second.summary.byStatus.resolved).toBe(0);
      expect(Object.keys(second.nextBaseline.findings)).toHaveLength(2);
      expect(second.exitCode).toBe(2);
    }
  );

  it.each([
    ['an empty object', {}],
    ['an object of something else', { error: 'bad gateway' }],
    ['a login page', '<html></html>'],
  ])(
    'never resolves the baseline entry of an OAuth2 provider that answers %s',
    async (_name, body) => {
      const first = await scan({
        checks: ['oauth2.pkce-not-enforced'],
        readSource: () => ({
          advancedOAuth2Config: { codeVerifierEnforced: 'false' },
        }),
      });
      expect(Object.keys(first.nextBaseline.findings)).toHaveLength(1);
      const second = await scan({
        checks: ['oauth2.pkce-not-enforced'],
        baseline: first.nextBaseline,
        pruneBaseline: true,
        readSource: () =>
          readProviderSecuritySource({ state }, async () => body as never),
      });
      expect(source(second)).toEqual(['oauth2-provider']);
      expect(second.summary.byStatus.resolved).toBe(0);
      expect(Object.keys(second.nextBaseline.findings)).toHaveLength(1);
      expect(second.exitCode).toBe(2);
    }
  );

  it('still resolves the entry of a realm that has no OAuth2 provider at all', async () => {
    const first = await scan({
      checks: ['oauth2.pkce-not-enforced'],
      readSource: () => ({
        advancedOAuth2Config: { codeVerifierEnforced: 'false' },
      }),
    });
    const second = await scan({
      checks: ['oauth2.pkce-not-enforced'],
      baseline: first.nextBaseline,
      pruneBaseline: true,
      readSource: () => readProviderSecuritySource({ state }, async () => null),
    });
    expect(second.coverage.sourcesUnreadable).toEqual([]);
    expect(second.exitCode).toBe(0);
  });
});

describe('sources that the deployment does not offer', () => {
  const notOffered = (what: string) => (source: SecuritySourceName) => {
    if (source === 'authn-settings' || source === 'oauth2-clients')
      throw new SecuritySourceNotApplicableError(what);
    return source === 'session-service' ? { maxIdleTime: 30 } : {};
  };

  it('lists them as not applicable and does not make the scan incomplete', async () => {
    const result = await scan({
      realm: '/',
      checks: [
        'authn.lockout-disabled',
        'authn.demo-key-alias',
        'oauth2.client.implicit-grant',
        'session.idle-timeout-long',
      ],
      readSource: notOffered('not offered in the root realm'),
    });
    expect(result.exitCode).toBe(0);
    expect(result.findings.map((finding) => finding.check)).toEqual([
      'session.idle-timeout-long',
    ]);
    expect(result.coverage.sourcesUnreadable).toEqual([]);
    expect(result.coverage.checksRun).toBe(1);
    expect(result.coverage.checksNotApplicable).toBe(3);
    expect(result.coverage.advisoryOnly).toBe(0);
    expect(result.coverage.sourcesNotApplicable).toEqual([
      {
        source: 'authn-settings',
        reason: 'not offered in the root realm',
        checks: ['authn.lockout-disabled', 'authn.demo-key-alias'],
      },
      {
        source: 'oauth2-clients',
        reason: 'not offered in the root realm',
        checks: ['oauth2.client.implicit-grant'],
      },
    ]);
    expect(result.notApplicable).toEqual([
      {
        check: 'authn.lockout-disabled',
        source: 'authn-settings',
        reason: 'not offered in the root realm',
      },
      expect.objectContaining({ check: 'authn.demo-key-alias' }),
      expect.objectContaining({ check: 'oauth2.client.implicit-grant' }),
    ]);
    expect(result.catalogue.notLoaded).toEqual([]);
  });

  it('exits 0 when nothing but not-applicable sources are involved', async () => {
    const result = await scan({
      realm: '/',
      checks: ['authn.lockout-disabled', 'oauth2.client.implicit-grant'],
      readSource: notOffered('not offered'),
    });
    expect(result.exitCode).toBe(0);
    expect(result.coverage.checksRun).toBe(0);
  });

  it('is also not applicable when the paged client list refuses its first page', async () => {
    const result = await scan({
      realm: '/',
      checks: ['oauth2.client.implicit-grant', 'oauth2.client.password-grant'],
      readSource: async function* () {
        throw new SecuritySourceNotApplicableError('not offered');
        yield [];
      },
    });
    expect(result.exitCode).toBe(0);
    expect(result.coverage.sourcesNotApplicable).toEqual([
      {
        source: 'oauth2-clients',
        reason: 'not offered',
        checks: [
          'oauth2.client.implicit-grant',
          'oauth2.client.password-grant',
        ],
      },
    ]);
  });

  it('never resolves or prunes baseline entries of a not-applicable source', async () => {
    const seen = await scan({
      realm: '/',
      checks: ['authn.demo-key-alias'],
      readSource: () => ({ security: { keyAlias: 'test' } }),
    });
    expect(Object.keys(seen.nextBaseline.findings)).toHaveLength(1);
    const later = await scan({
      realm: '/',
      checks: ['authn.demo-key-alias'],
      baseline: seen.nextBaseline,
      pruneBaseline: true,
      readSource: notOffered('not offered'),
    });
    expect(later.summary.byStatus.resolved).toBe(0);
    expect(later.nextBaseline.findings).toEqual(seen.nextBaseline.findings);
  });

  it('keeps any other failure of the same source an unreadable source', async () => {
    const result = await scan({
      realm: '/alpha',
      checks: ['authn.lockout-disabled'],
      readSource: () => {
        throw new Error('forbidden');
      },
    });
    expect(result.coverage.sourcesNotApplicable).toEqual([]);
    expect(result.coverage.sourcesUnreadable).toHaveLength(1);
    expect(result.exitCode).toBe(2);
  });
});

describe('evidence and fingerprints', () => {
  const clients = (redirectionUris: string[], grantTypes: string[]) => [
    {
      _id: 'c1',
      coreOAuth2ClientConfig: { redirectionUris },
      advancedOAuth2ClientConfig: { grantTypes },
    },
  ];

  it('keeps the fingerprint when the tenant returns a list in another order', async () => {
    const run = (grants: string[], uris: string[]) =>
      scan({
        checks: [
          'oauth2.client.implicit-grant',
          'oauth2.client.insecure-redirect',
        ],
        readSource: () => clients(uris, grants),
      });
    const a = await run(
      ['implicit', 'password', 'authorization_code'],
      ['http://a.example/cb', 'http://b.example/cb']
    );
    const b = await run(
      ['authorization_code', 'implicit', 'password'],
      ['http://b.example/cb', 'http://a.example/cb']
    );
    expect(a.findings).toHaveLength(2);
    const byCheck = (report: typeof a) =>
      Object.fromEntries(
        report.findings.map((finding) => [finding.check, finding.fingerprint])
      );
    expect(byCheck(b)).toEqual(byCheck(a));
    const known = await scan({
      checks: ['oauth2.client.implicit-grant'],
      baseline: a.nextBaseline,
      readSource: () =>
        clients([], ['password', 'authorization_code', 'implicit']),
    });
    expect(known.findings[0].status).toBe('known');
    const changed = await run(
      ['implicit', 'password'],
      ['http://a.example/cb']
    );
    expect(byCheck(changed)['oauth2.client.implicit-grant']).not.toBe(
      byCheck(a)['oauth2.client.implicit-grant']
    );
  });

  it('matches an http scheme in any case and after white space', async () => {
    const result = await scan({
      checks: ['oauth2.client.insecure-redirect'],
      readSource: () => [
        ...[
          'HTTP://a.example/cb',
          'Http://b.example/cb',
          ' http://c.example/cb',
          'https://*.d.example/cb',
          'https://ok.example/cb',
        ].map((uri, index) => ({
          _id: `c${index}`,
          coreOAuth2ClientConfig: { redirectionUris: [uri] },
        })),
      ],
    });
    expect(result.findings.map((finding) => finding.subject.id).sort()).toEqual(
      ['c0', 'c1', 'c2', 'c3']
    );
    const evidence = Object.fromEntries(
      result.findings.map((finding) => [
        finding.subject.id,
        finding.evidence.redirectionUris,
      ])
    );
    expect(evidence).toEqual({
      c0: ['HTTP://a.example/cb'],
      c1: ['Http://b.example/cb'],
      c2: [' http://c.example/cb'],
      c3: ['https://*.d.example/cb'],
    });
  });

  it('masks the user info of a redirect URI in the evidence', async () => {
    const result = await scan({
      checks: ['oauth2.client.insecure-redirect'],
      readSource: () => [
        {
          _id: 'c1',
          coreOAuth2ClientConfig: {
            redirectionUris: [
              ['http://user:CANARY-TOKEN', '@host.example/cb'].join(''),
            ],
          },
        },
      ],
    });
    expect(JSON.stringify(result)).not.toContain('CANARY-TOKEN');
    expect(result.findings[0].evidence.redirectionUris).toEqual([
      'http://***@host.example/cb',
    ]);
  });

  it('orders findings by risk, most severe first', async () => {
    const result = await scan({
      checks: [
        'authn.demo-key-alias',
        'session.max-time-long',
        'session.idle-timeout-long',
        'authn.lockout-disabled',
      ],
      readSource: (source) =>
        source === 'authn-settings'
          ? {
              accountlockout: { loginFailureLockoutMode: false },
              security: { keyAlias: 'test' },
            }
          : { maxIdleTime: 120, maxSessionTime: 999 },
    });
    expect(result.findings.map((finding) => finding.risk)).toEqual([
      'high',
      'medium',
      'low',
      'info',
    ]);
  });

  it('reads a value inside a { value } wrapper at the last step too', () => {
    expect(
      securityGet({ a: { b: { inherited: false, value: ['x'] } } }, 'a.b')
    ).toEqual(['x']);
    expect(securityGet({ a: { value: { b: 1 } } }, 'a.b')).toBe(1);
    expect(securityGet({ a: { value: 0 } }, 'a')).toBe(0);
    expect(securityGet({ a: [1] }, 'a')).toEqual([1]);
  });

  it('reads own properties only', () => {
    expect(securityGet({}, 'constructor')).toBeUndefined();
    expect(securityGet({ a: {} }, 'a.constructor.name')).toBeUndefined();
    expect(securityGet({ a: [] }, 'a.length')).toBe(0);
    expect(securityGet({ a: 'text' }, 'a.length')).toBeUndefined();
  });

  it('flags a wrapped list at the last step for a custom check', async () => {
    const result = await runSecurityChecks({
      checks: [
        {
          id: 'xx.wrapped',
          family: 'XWR',
          title: 't',
          risk: 'low',
          applies: { deployments: ['cloud'] },
          subject: { type: 'x', id: 'y' },
          evidence: [],
          read: 'oauth2-clients',
          evaluate: {
            type: 'property',
            path: 'grants',
            op: 'containsAny',
            value: ['implicit'],
          },
          mitigation: [
            { level: 1, strategy: 'manual', summary: 's', reversible: false },
          ],
          requires: { lib: BASELINE },
        } as unknown as SecurityCheck,
      ],
      readSource: () => ({ grants: { inherited: false, value: ['implicit'] } }),
    });
    expect(result.findings).toHaveLength(1);
  });
});

describe('the password checks read the validator they look at', () => {
  const run = (policy: unknown) =>
    runSecurityChecks({
      checks: BUILTIN().filter((check) => check.read === 'password-policy'),
      policy: { password: { minLength: 12 } },
      readSource: () => policy,
    });
  function BUILTIN(): SecurityCheck[] {
    // loaded through the scan so that origin and labels are the real ones
    return loaded;
  }
  let loaded: SecurityCheck[] = [];
  beforeAll(async () => {
    const { loadSecurityCatalogue } = await import('./Catalogue');
    loaded = loadSecurityCatalogue({ versions }).checks;
  });
  const idsOf = (result: { findings: { check: string }[] }) =>
    result.findings.map((finding) => finding.check).sort();
  const withValidators = (validator: unknown[]) => ({
    ...structuredClone(goldenPolicy),
    validator,
  });
  const enabledLength = (minPasswordLength: number, enabled = true) => ({
    type: 'length-based',
    enabled,
    minPasswordLength,
  });
  const dictionary = (enabled: boolean) => ({ type: 'dictionary', enabled });
  const repeated = (enabled: boolean) => ({
    type: 'repeated-characters',
    enabled,
  });

  it('reads the recorded shape: a length of 10 is too short, the other two validators are missing', async () => {
    expect(idsOf(await run(goldenPolicy))).toEqual([
      'password.min-length',
      'password.no-dictionary',
      'password.no-repeated-characters',
    ]);
  });

  it('is clean when all three validators are enabled and strong', async () => {
    expect(
      idsOf(
        await run(
          withValidators([enabledLength(14), dictionary(true), repeated(true)])
        )
      )
    ).toEqual([]);
  });

  it('flags validators that are switched off', async () => {
    expect(
      idsOf(
        await run(
          withValidators([
            enabledLength(20, false),
            dictionary(false),
            repeated(false),
          ])
        )
      )
    ).toEqual([
      'password.min-length',
      'password.no-dictionary',
      'password.no-repeated-characters',
    ]);
  });

  it.each([
    ['an empty list', []],
    ['only unrelated validators', [{ type: 'attribute-value', enabled: true }]],
  ])(
    'flags all three when the validator list is %s',
    async (_name, validator) => {
      expect(idsOf(await run(withValidators(validator)))).toEqual([
        'password.min-length',
        'password.no-dictionary',
        'password.no-repeated-characters',
      ]);
    }
  );

  it('flags all three when the policy has no validator list at all', async () => {
    expect(idsOf(await run({ type: 'password-policy' }))).toEqual([
      'password.min-length',
      'password.no-dictionary',
      'password.no-repeated-characters',
    ]);
  });

  it('lets the strongest enabled length validator decide', async () => {
    const dictionaryAndRepeated = [dictionary(true), repeated(true)];
    expect(
      idsOf(
        await run(
          withValidators([
            enabledLength(8),
            enabledLength(20),
            ...dictionaryAndRepeated,
          ])
        )
      )
    ).toEqual([]);
    expect(
      idsOf(
        await run(
          withValidators([
            enabledLength(20),
            enabledLength(8),
            ...dictionaryAndRepeated,
          ])
        )
      )
    ).toEqual([]);
    expect(
      idsOf(
        await run(
          withValidators([
            enabledLength(8),
            enabledLength(11, false),
            ...dictionaryAndRepeated,
          ])
        )
      )
    ).toEqual(['password.min-length']);
  });
});

describe('policy values', () => {
  it.each([
    [
      { session: { maxIdleMinutes: 'abc' } },
      'policy session.maxIdleMinutes must be a number',
    ],
    [
      { session: { maxIdleMinutes: null } },
      'policy session.maxIdleMinutes must be a number',
    ],
    [{ session: { maxIdleMinutes: NaN } }, 'must be a number'],
    [{ session: 'x' }, 'policy session must be an object'],
    [
      { password: { minLength: '12' } },
      'policy password.minLength must be a number',
    ],
  ])(
    'refuses %j in a scan and lists it in validate',
    async (override, text) => {
      await expect(
        scan({ policy: override, readSource: () => ({}) })
      ).rejects.toThrow(text);
      const validation = await validateChecks({
        state,
        versions,
        policy: override,
      });
      expect(validation.ok).toBe(false);
      expect(validation.problems.join('\n')).toContain(text);
    }
  );

  it('refuses an unsafe key as a FrodoError and accepts a number override', async () => {
    await expect(
      scan({
        policy: JSON.parse('{"__proto__": {"x": 1}}'),
        readSource: () => ({}),
      })
    ).rejects.toThrow(FrodoError);
    const result = await scan({
      policy: { session: { maxIdleMinutes: 5 } },
      checks: ['session.idle-timeout-long'],
      readSource: () => ({ maxIdleTime: 10 }),
    });
    expect(result.findings).toHaveLength(1);
  });
});

describe('the baseline timestamp', () => {
  it('keeps generatedAt when nothing changed and moves it when something did', async () => {
    const options = {
      checks: ['authn.lockout-disabled'],
      readSource: () => ({
        accountlockout: { loginFailureLockoutMode: false },
      }),
    };
    const first = await scan({
      ...options,
      now: new Date('2026-12-08T10:00:00Z'),
    });
    const second = await scan({
      ...options,
      baseline: first.nextBaseline,
      now: new Date('2026-12-08T18:30:00Z'),
    });
    expect(second.nextBaseline.generatedAt).toBe(
      first.nextBaseline.generatedAt
    );
    expect(second.nextBaseline).toEqual(first.nextBaseline);
    const nextDay = await scan({
      ...options,
      baseline: first.nextBaseline,
      now: new Date('2026-12-09T08:00:00Z'),
    });
    expect(nextDay.nextBaseline.generatedAt).toBe('2026-12-09T08:00:00.000Z');
    const fixed = await scan({
      ...options,
      baseline: first.nextBaseline,
      now: new Date('2026-12-08T19:00:00Z'),
      readSource: () => ({ accountlockout: { loginFailureLockoutMode: true } }),
      pruneBaseline: true,
    });
    expect(fixed.nextBaseline.generatedAt).toBe('2026-12-08T19:00:00.000Z');
  });
});

describe('evidence lists and deployment gates', () => {
  const policyWith = (validator: unknown[]) => ({
    type: 'password-policy',
    validator,
  });

  it('keeps a finding fingerprint and its evidence when the tenant lists the validators in another order', async () => {
    const lengthBased = {
      type: 'length-based',
      enabled: true,
      minPasswordLength: 14,
    };
    const repeated = { type: 'repeated-characters', enabled: true };
    const attribute = { type: 'attribute-value', enabled: true };
    const run = (validator: unknown[]) =>
      scan({
        checks: ['password.no-dictionary'],
        readSource: () => policyWith(validator),
      });
    const first = await run([lengthBased, repeated, attribute]);
    const second = await run([attribute, repeated, lengthBased]);
    expect(first.findings).toHaveLength(1);
    expect(second.findings[0].fingerprint).toBe(first.findings[0].fingerprint);
    expect(first.findings[0].evidence.validators).toEqual([
      'attribute-value',
      'length-based',
      'repeated-characters',
    ]);
    expect(second.findings[0].evidence).toEqual(first.findings[0].evidence);
  });

  it('skips a check whose deployments do not include the scanned one, and counts it', async () => {
    const demo = BUILTIN_SECURITY_CATALOGUE.checks.find(
      (check) => check.id === 'authn.demo-key-alias'
    );
    const classicOnly = {
      ...structuredClone(demo),
      id: 'xx.classic-only',
      family: 'XDK',
      applies: { deployments: ['classic'] },
    } as SecurityCheck;
    const layer: SecurityCatalogueDocument = {
      schema: 1,
      catalogue: 'cust',
      namespace: 'xx',
      checks: [classicOnly],
    };
    const read = jest.fn(() => ({ security: { keyAlias: 'test' } }));
    const result = await scan({
      layers: [layer],
      checks: ['xx.classic-only'],
      readSource: read,
    });
    expect(read).not.toHaveBeenCalled();
    expect(result.findings).toEqual([]);
    expect(result.coverage.checksRun).toBe(0);
    expect(result.coverage.checksSkipped).toBe(1);
    expect(result.exitCode).toBe(0);
  });

  it('gives every finding of a custom check a warning on its mitigation plan', async () => {
    const demo = BUILTIN_SECURITY_CATALOGUE.checks.find(
      (check) => check.id === 'authn.demo-key-alias'
    );
    const copy = {
      ...structuredClone(demo),
      id: 'xx.demo',
      family: 'XDK',
    } as SecurityCheck;
    const result = await scan({
      layers: [
        { schema: 1, catalogue: 'cust', namespace: 'xx', checks: [copy] },
      ],
      checks: ['xx.demo'],
      readSource: () => ({ security: { keyAlias: 'test' } }),
    });
    expect(result.findings[0]).toMatchObject({ origin: 'custom' });
    expect(result.findings[0].mitigation[0].warning).toBe(
      'Custom mitigation: review the definition before applying it.'
    );
    expect(result.findings[0].mitigation[0].warning).not.toMatch(
      /frodo security|mitigate/
    );
  });
});

describe('failOn and a failing check on a source with several elements', () => {
  it('refuses an unknown failOn before any source is read', async () => {
    const read = jest.fn(() => ({}));
    await expect(
      scan({ failOn: 'banana' as never, readSource: read })
    ).rejects.toThrow('Unknown risk "banana" for failOn');
    expect(read).not.toHaveBeenCalled();
  });

  it('drops every finding of a check that fails on a later element, and names the check', async () => {
    const check = {
      id: 'xx.scopes',
      family: 'XSC',
      title: 'scopes',
      risk: 'medium',
      applies: { deployments: ['cloud'] },
      subject: { type: 'oauth2-client', id: '{element._id}' },
      evidence: ['coreOAuth2ClientConfig.scopes'],
      read: 'oauth2-clients',
      evaluate: {
        type: 'each',
        where: { path: 'coreOAuth2ClientConfig.scopes', op: 'present' },
      },
      mitigation: [
        {
          level: 1,
          strategy: 'assisted',
          summary: 'remove the admin scope',
          manual: { console: 'Applications' },
          reversible: true,
          preconditions: [],
          script: [
            {
              op: 'remove-values',
              path: 'coreOAuth2ClientConfig.scopes',
              values: ['admin'],
            },
          ],
        },
      ],
      requires: { lib: BASELINE },
      tests: [
        {
          name: 'finding',
          data: [{ _id: 'c', coreOAuth2ClientConfig: { scopes: ['admin'] } }],
          expect: 'finding',
        },
      ],
    } as unknown as SecurityCheck;
    const layer: SecurityCatalogueDocument = {
      schema: 1,
      catalogue: 'cust',
      namespace: 'xx',
      allowMitigations: true,
      checks: [check],
    };
    const clients = (second: unknown) => [
      { _id: 'c1', coreOAuth2ClientConfig: { scopes: ['admin', 'openid'] } },
      { _id: 'c2', coreOAuth2ClientConfig: { scopes: second } },
    ];
    const good = await scan({
      layers: [layer],
      allowCustomMitigations: true,
      checks: ['xx.scopes'],
      readSource: () => clients(['admin']),
    });
    expect(good.findings.map((finding) => finding.subject.id).sort()).toEqual([
      'c1',
      'c2',
    ]);
    const bad = await scan({
      layers: [layer],
      allowCustomMitigations: true,
      checks: ['xx.scopes', 'oauth2.client.implicit-grant'],
      readSource: () => clients('admin'),
    });
    expect(bad.findings.map((finding) => finding.check)).not.toContain(
      'xx.scopes'
    );
    expect(bad.coverage.sourcesUnreadable).toEqual([
      {
        source: 'oauth2-clients',
        check: 'xx.scopes',
        error:
          'check xx.scopes: The value at "coreOAuth2ClientConfig.scopes" is not a list',
      },
    ]);
    expect(bad.coverage.checksRun).toBe(1);
    expect(bad.exitCode).toBe(2);
  });
});

describe('the user info of a URL never reaches a scan result', () => {
  // Built from parts so that no line of this file reads like an address.
  const secret = 'S3CRET-CANARY';
  const url = (scheme: string, user: string, rest: string) =>
    [scheme, '://', user, ':', secret, '@', rest].join('');
  const uris = [
    ` ${url('http', 'u1', 'a.example/cb')}`,
    `\t${url('http', 'u2', 'b.example/cb')}`,
    `\n${url('HTTP', 'u3', 'c.example/cb')}`,
    `see ${url('http', 'u4', 'd.example/cb')} *`,
    `${url('https', 'u5', '*.e.example/cb')}`,
    `${url('Http', 'u6', 'f.example/cb')}`,
    [
      '(',
      url('ftp', 'u7', 'g.example/cb'),
      ') and ',
      url('http', 'u8', 'h.example/cb'),
    ].join(''),
  ];
  const clients = [
    {
      _id: 'c1',
      coreOAuth2ClientConfig: { redirectionUris: uris, scopes: ['openid'] },
      advancedOAuth2ClientConfig: { grantTypes: ['authorization_code'] },
    },
  ];

  it('masks the user info of every redirect URI of the bundled check, wherever the URL stands in the text', async () => {
    const result = await scan({
      checks: ['oauth2.client.insecure-redirect'],
      readSource: () => clients,
    });
    expect(result.findings).toHaveLength(1);
    expect(JSON.stringify(result)).not.toContain(secret);
    expect(JSON.stringify(result)).not.toContain('S3CRET');
    const evidence = result.findings[0].evidence.redirectionUris as string[];
    expect(evidence).toHaveLength(6);
    for (const uri of evidence) expect(uri).toContain('***@');
    expect(evidence[0]).toBe(' http://***@a.example/cb');
    expect(evidence[1]).toBe('\thttp://***@b.example/cb');
    expect(evidence[3]).toBe('see http://***@d.example/cb *');
  });

  it('keeps the user info out of the description, the baseline and a comparison', async () => {
    const result = await scan({
      checks: ['oauth2.client.insecure-redirect'],
      readSource: () => clients,
    });
    const finding = result.findings[0];
    expect(
      JSON.stringify(describeSecurityFinding({ finding, state }))
    ).not.toContain('S3CRET');
    const accepted = acceptBaseline({
      baseline: result.nextBaseline,
      state,
      id: finding.id,
      reason: 'known',
      owner: 'team',
    });
    expect(JSON.stringify(accepted)).not.toContain('S3CRET');
    const compared = compareBaselines({
      findings: result.findings,
      baseline: accepted,
      state,
    });
    expect(JSON.stringify(compared)).not.toContain('S3CRET');
    const again = await scan({
      checks: ['oauth2.client.insecure-redirect'],
      baseline: accepted,
      readSource: () => clients,
    });
    expect(JSON.stringify(again)).not.toContain('S3CRET');
    expect(again.findings[0].status).toBe('acknowledged');
  });

  const removeCheck = (matching: string) =>
    ({
      id: 'xx.remove',
      family: 'XRM',
      title: 'remove',
      risk: 'medium',
      applies: { deployments: ['cloud'] },
      subject: { type: 'oauth2-client', id: '{element._id}' },
      evidence: ['coreOAuth2ClientConfig.redirectionUris'],
      read: 'oauth2-clients',
      evaluate: {
        type: 'each',
        where: {
          path: 'coreOAuth2ClientConfig.redirectionUris',
          op: 'present',
        },
      },
      mitigation: [
        {
          level: 1,
          strategy: 'assisted',
          summary: 'remove the unsafe addresses',
          manual: { console: 'Applications' },
          reversible: true,
          preconditions: [],
          script: [
            {
              op: 'remove-values',
              path: 'coreOAuth2ClientConfig.redirectionUris',
              matching,
            },
            {
              op: 'add-element',
              to: 'coreOAuth2ClientConfig.redirectionUris',
              value: {
                [url('http', 'k', 'h.example/')]: [
                  url('http', 'v', 'h.example/'),
                ],
              },
            },
          ],
        },
      ],
      requires: { lib: BASELINE },
      tests: [
        {
          name: 'finding',
          data: [
            {
              _id: 'c',
              coreOAuth2ClientConfig: { redirectionUris: ['http://x'] },
            },
          ],
          expect: 'finding',
        },
      ],
    }) as unknown as SecurityCheck;

  it('masks the user info in what a remove-values plan keeps and what a plan adds, in any place of the text', async () => {
    const result = await scan({
      layers: [
        {
          schema: 1,
          catalogue: 'cust',
          namespace: 'xx',
          allowMitigations: true,
          checks: [removeCheck('^https')],
        },
      ],
      allowCustomMitigations: true,
      checks: ['xx.remove'],
      readSource: () => clients,
    });
    expect(result.findings).toHaveLength(1);
    expect(JSON.stringify(result)).not.toContain('S3CRET');
    const steps = result.findings[0].mitigation[0].steps;
    expect((steps[0].to as string[]).length).toBeGreaterThan(0);
    for (const uri of steps[0].to as string[]) expect(uri).toContain('***@');
    expect(JSON.stringify(steps[1].to)).toContain('***@');
  });
});

describe('a regular expression is run on the first characters of a value wherever a pattern is used', () => {
  const last = SECURITY_REGEX_INPUT_MAX_LENGTH;
  const inside = `${'a'.repeat(last - 1)}b`;
  const beyond = `${'a'.repeat(last)}b`;
  const check = (over: Record<string, unknown>, script: unknown[] = []) =>
    ({
      id: 'xx.cut',
      family: 'XCT',
      title: 'cut',
      risk: 'medium',
      applies: { deployments: ['cloud'] },
      subject: { type: 'oauth2-client', id: '{element._id}' },
      evidence: ['coreOAuth2ClientConfig.scopes'],
      read: 'oauth2-clients',
      evaluate: {
        type: 'each',
        where: { path: 'coreOAuth2ClientConfig.scopes', op: 'present' },
      },
      mitigation: [
        {
          level: 1,
          strategy: script.length ? 'assisted' : 'manual',
          summary: 'cut',
          manual: { console: 'Applications' },
          reversible: script.length > 0,
          preconditions: [],
          script,
        },
      ],
      requires: { lib: BASELINE },
      tests: [
        {
          name: 'finding',
          data: [{ _id: 'c', coreOAuth2ClientConfig: { scopes: ['x', 'b'] } }],
          expect: 'finding',
        },
      ],
      ...over,
    }) as unknown as SecurityCheck;
  const run = (custom: SecurityCheck, scopes: string[]) =>
    scan({
      layers: [
        {
          schema: 1,
          catalogue: 'cust',
          namespace: 'xx',
          allowMitigations: true,
          checks: [custom],
        },
      ],
      allowCustomMitigations: true,
      checks: ['xx.cut'],
      strictCatalogue: true,
      readSource: () => [{ _id: 'c1', coreOAuth2ClientConfig: { scopes } }],
    });

  it('applies the cut in a predicate of the evaluation (anyMatches)', async () => {
    const custom = check({
      evaluate: {
        type: 'each',
        where: {
          path: 'coreOAuth2ClientConfig.scopes',
          op: 'anyMatches',
          value: 'b$',
        },
      },
    });
    expect((await run(custom, [inside])).findings).toHaveLength(1);
    expect((await run(custom, [beyond])).findings).toHaveLength(0);
    expect(
      (await run(custom, ['a'.repeat(last * 100) + 'b'])).findings
    ).toHaveLength(0);
  });

  it('applies the cut in an evidence list that filters with a pattern', async () => {
    const custom = check({
      evidence: [
        { name: 'hits', path: 'coreOAuth2ClientConfig.scopes', matching: 'b$' },
      ],
    });
    const result = await run(custom, [inside, beyond, 'ab']);
    expect(result.findings[0].evidence.hits).toEqual([inside, 'ab']);
  });

  it('applies the cut in a remove-values step that filters with a pattern', async () => {
    const custom = check({}, [
      {
        op: 'remove-values',
        path: 'coreOAuth2ClientConfig.scopes',
        matching: 'b$',
      },
    ]);
    const result = await run(custom, [inside, beyond, 'ab', 'keep']);
    expect(result.findings[0].mitigation[0].steps[0].to).toEqual([
      beyond,
      'keep',
    ]);
  });
});

describe('a scan limited to families', () => {
  const sources = (name: SecuritySourceName): unknown => {
    if (name === 'authn-settings') return { accountlockout: {} };
    if (name === 'session-service')
      return { maxIdleTime: 10, maxSessionTime: 100 };
    if (name === 'oauth2-provider') return { advancedOAuth2Config: {} };
    if (name === 'password-policy') return { validator: [] };
    return [];
  };
  const probe = {
    id: 'xx.probe',
    family: 'XPR',
    title: 'probe',
    risk: 'low',
    applies: { deployments: ['cloud'] },
    subject: { type: 'oauth2-client', id: '{element._id}' },
    evidence: ['coreOAuth2ClientConfig.scopes'],
    read: 'oauth2-clients',
    evaluate: { type: 'each', where: { path: '_id', op: 'present' } },
    mitigation: [
      {
        level: 1,
        strategy: 'manual',
        summary: 'probe',
        manual: { console: 'Applications' },
        reversible: false,
        preconditions: [],
        script: [],
      },
    ],
    requires: { lib: BASELINE },
    tests: [{ name: 'finding', data: [{ _id: 'c' }], expect: 'finding' }],
  } as unknown as SecurityCheck;
  const layers: SecurityCatalogueDocument[] = [
    { schema: 1, catalogue: 'cust', namespace: 'xx', checks: [probe] },
  ];
  const bundledAth = BUILTIN_SECURITY_CATALOGUE.checks
    .filter((check) => check.family === 'ATH')
    .map((check) => check.id)
    .sort();

  it('runs the checks of a bundled family and no others', async () => {
    expect(bundledAth.length).toBeGreaterThan(0);
    for (const families of [['ATH'], ['ath']]) {
      const result = await scan({ families, readSource: sources });
      expect(result.coverage.checksRun).toBe(bundledAth.length);
      expect(result.coverage.checksNotLoaded).toBe(0);
    }
  });

  it('runs the checks of a family a custom layer declares, with the bundled ones left out', async () => {
    const result = await scan({
      families: ['XPR'],
      layers,
      readSource: (name) =>
        name === 'oauth2-clients' ? [{ _id: 'c1' }, { _id: 'c2' }] : {},
    });
    expect(result.catalogue.notLoaded).toEqual([]);
    expect(result.coverage.checksRun).toBe(1);
    expect(result.findings.map((finding) => finding.check)).toEqual([
      'xx.probe',
      'xx.probe',
    ]);
  });

  it('runs two families together', async () => {
    const result = await scan({
      families: ['ATH', 'XPR'],
      layers,
      readSource: sources,
    });
    expect(result.coverage.checksRun).toBe(bundledAth.length + 1);
  });

  it('still refuses a family nobody declares, and names it', async () => {
    await expect(
      scan({ families: ['ZZZ'], readSource: sources })
    ).rejects.toThrow('Unknown security check or family: ZZZ');
    await expect(
      scan({ families: ['ATH', 'ZZZ'], readSource: sources })
    ).rejects.toThrow('Unknown security check or family: ZZZ');
    // a family of a custom layer is unknown when the layer is not given
    await expect(
      scan({ families: ['XPR'], readSource: sources })
    ).rejects.toThrow('Unknown security check or family: XPR');
  });
});
