import { createHash } from 'node:crypto';
import { jest } from '@jest/globals';
import { loadSecurityCatalogue, SECURITY_CAPABILITIES } from './Catalogue';
import policyJson from './catalogue/policy.defaults.json' with { type: 'json' };
import {
  runSecurityChecks,
  securitySetPath,
  simulateSecurityMitigation,
} from './Evaluate';
import type {
  SecurityCatalogueDocument,
  SecurityCheck,
  SecurityScriptStep,
  SecuritySourceName,
} from './SecurityTypes';

const policy = policyJson as Record<string, unknown>;
const loaded = loadSecurityCatalogue({
  policy,
  versions: { lib: SECURITY_CAPABILITIES.baseline },
  mode: 'author',
});

describe('bundled security catalogue', () => {
  it('loads every check without problems', () => {
    expect(loaded.problems).toEqual([]);
    expect(loaded.notLoaded).toEqual([]);
    expect(loaded.checks).toHaveLength(13);
    expect(loaded.layers[0].origin).toBe('frodo');
  });

  for (const check of loaded.checks) {
    for (const fixture of check.tests ?? []) {
      it(`${check.id}: ${fixture.name}`, async () => {
        const run = (data: unknown) =>
          runSecurityChecks({
            checks: [check],
            policy,
            deployment: check.applies.deployments[0],
            realm: 'alpha',
            readSource: () => structuredClone(data),
            params: { [check.id]: fixture.params ?? {} },
          });
        const { findings } = await run(fixture.data);
        if (fixture.expect === 'none') {
          expect(findings).toHaveLength(0);
          return;
        }
        expect(findings.length).toBeGreaterThanOrEqual(1);
        for (const finding of findings)
          expect(finding.origin).toBe(check.origin);
        if (fixture.expectTo !== undefined) {
          const actual = findings[0].mitigation.steps.find(
            (step) => step.writes
          )?.to;
          expect(JSON.stringify(actual)).toBe(JSON.stringify(fixture.expectTo));
        }
        if (check.mitigation.strategy !== 'manual') {
          for (const finding of findings) {
            const simulated = await simulateSecurityMitigation({
              check,
              finding,
              data: fixture.data,
              policy,
              deployment: check.applies.deployments[0],
              params: { [check.id]: fixture.params ?? {} },
            });
            expect(simulated.assertsOk).toBe(true);
            expect(simulated.remaining).toBe(0);
            expect(simulated.ok).toBe(true);
          }
        }
      });
    }
  }
});

describe('catalogue layers', () => {
  const base = loaded.checks.find(
    (check) => check.id === 'session.idle-timeout-long'
  ) as SecurityCheck;
  const makeCustom = (
    automatic = false,
    allowAutomatic = false
  ): SecurityCatalogueDocument => ({
    schema: 1,
    catalogue: 'unit-custom',
    namespace: 'acme',
    allowAutomatic,
    disable: ['authn.demo-key-alias'],
    override: { 'session.max-time-long': { risk: 'high' } },
    checks: [
      {
        ...structuredClone(base),
        id: 'acme.session-idle',
        family: 'XSE',
        mitigation: {
          ...structuredClone(base.mitigation),
          strategy: automatic ? 'automatic' : 'guarded',
        },
        origin: undefined,
      },
    ],
  });

  it('marks custom layers, findings, and plans without allowing redefinition', async () => {
    const result = loadSecurityCatalogue({
      layers: [makeCustom()],
      policy,
      versions: { lib: SECURITY_CAPABILITIES.baseline },
      mode: 'author',
    });
    expect(result.problems).toEqual([]);
    expect(result.layers[1].origin).toBe('custom');
    expect(
      result.checks.some((check) => check.id === 'authn.demo-key-alias')
    ).toBe(false);
    expect(
      result.checks.find((check) => check.id === 'session.max-time-long')?.risk
    ).toBe('high');
    const custom = result.checks.find(
      (check) => check.id === 'acme.session-idle'
    ) as SecurityCheck;
    expect(custom.origin).toBe('custom');
    const { findings } = await runSecurityChecks({
      checks: [custom],
      policy,
      readSource: () => ({ maxIdleTime: 30 }),
    });
    expect(findings[0].origin).toBe('custom');
    expect(findings[0].mitigation.warning).toContain('Custom mitigation');
  });

  it('assembles a standalone customer check into its own layer', () => {
    const check = structuredClone(makeCustom().checks[0]);
    const result = loadSecurityCatalogue({
      layers: [check],
      policy,
      versions: { lib: SECURITY_CAPABILITIES.baseline },
      mode: 'author',
    });
    expect(result.problems).toEqual([]);
    const loadedCustom = result.checks.find(
      (entry) => entry.id === 'acme.session-idle'
    );
    expect(loadedCustom).toMatchObject({
      id: 'acme.session-idle',
      family: 'XSE',
      origin: 'custom',
    });
    expect(result.layers[1]).toMatchObject({
      name: 'custom:acme.session-idle',
      checks: 1,
      origin: 'custom',
    });
  });

  it('degrades custom automatic mitigations until explicitly enabled', async () => {
    const layer = makeCustom(true, true);
    const disabled = loadSecurityCatalogue({
      layers: [layer],
      policy,
      versions: { lib: SECURITY_CAPABILITIES.baseline },
    });
    const disabledCheck = disabled.checks.find(
      (check) => check.id === 'acme.session-idle'
    ) as SecurityCheck;
    expect(disabledCheck.mitigation.strategy).toBe('manual');
    expect(disabledCheck.mitigation.degraded?.was).toBe('automatic');
    const disabledRun = await runSecurityChecks({
      checks: [disabledCheck],
      policy,
      readSource: () => ({ maxIdleTime: 30 }),
    });
    expect(disabledRun.findings[0].origin).toBe('custom');
    expect(disabledRun.findings[0].mitigation.warning).toBeDefined();
    expect(disabledRun.findings[0].mitigation.strategy).toBe('manual');

    const enabled = loadSecurityCatalogue({
      layers: [layer],
      policy,
      versions: { lib: SECURITY_CAPABILITIES.baseline },
      allowCustomAutomatic: true,
    });
    expect(
      enabled.checks.find((check) => check.id === 'acme.session-idle')
        ?.mitigation.strategy
    ).toBe('automatic');
  });

  it('rejects custom automatic mitigations without the layer declaration', () => {
    const result = loadSecurityCatalogue({
      layers: [makeCustom(true, false)],
      policy,
      versions: { lib: SECURITY_CAPABILITIES.baseline },
      mode: 'author',
    });
    expect(result.problems.join('\n')).toContain(
      'custom automatic mitigations require allowAutomatic'
    );
  });

  it('gates checks and mitigations by library version', () => {
    const layer = makeCustom();
    layer.checks[0].requires.lib = '5.0.0-80';
    const result = loadSecurityCatalogue({
      layers: [layer],
      policy,
      versions: { lib: '5.0.0-71' },
    });
    expect(result.notLoaded).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'acme.session-idle',
          scope: 'check',
          need: 'frodo-lib >= 5.0.0-80',
        }),
      ])
    );
  });

  it('contains malformed layers, duplicates, unsafe paths, and bad regexes', () => {
    const bad = makeCustom();
    bad.checks = [
      null as unknown as SecurityCheck,
      bad.checks[0],
      structuredClone(bad.checks[0]),
    ];
    const regex = makeCustom();
    regex.checks[0].evaluate = {
      type: 'property',
      path: 'maxIdleTime',
      op: 'anyMatches',
      value: '[',
    };
    const unsafe = makeCustom();
    unsafe.checks[0].evidence = ['security.sharedSecret'];
    const prototype = makeCustom();
    const write = prototype.checks[0].mitigation.script?.find(
      (step) => step.op === 'set'
    );
    if (write) write.path = '__proto__.polluted';
    const invalidVersion = makeCustom();
    invalidVersion.checks[0].mitigation.requires = { cli: 'not-a-version' };
    const malformedScript = makeCustom();
    malformedScript.checks[0].mitigation.script = {} as SecurityScriptStep[];
    const loadedBad = loadSecurityCatalogue({
      layers: [
        null as unknown as SecurityCatalogueDocument,
        { ...makeCustom(), namespace: undefined },
        bad,
        regex,
        unsafe,
        prototype,
        invalidVersion,
        malformedScript,
      ],
      policy,
      versions: { lib: SECURITY_CAPABILITIES.baseline },
      mode: 'author',
    });
    expect(loadedBad.checks.map((check) => check.id)).toEqual(
      loaded.checks
        .map((check) => check.id)
        .filter((id) => id !== 'authn.demo-key-alias')
    );
    const problems = loadedBad.problems.join('\n');
    expect(problems).toContain('catalogue layer is not an object');
    expect(problems).toContain('need a namespace');
    expect(problems).toContain('already defined by an earlier check');
    expect(problems).toContain('invalid regular expression');
    expect(problems).toContain('not registered as safe');
    expect(problems).toContain('forbidden segment');
    expect(problems).toContain('not a valid semantic version');
    expect(problems).toContain('malformed definition');
  });
});

describe('source handling and evidence', () => {
  it('reads a shared source once and produces stable ids', async () => {
    const checks = loaded.checks.filter((check) =>
      ['authn.lockout-disabled', 'authn.tree-cookie-not-httponly'].includes(
        check.id
      )
    );
    const readSource = jest.fn((name: SecuritySourceName) => {
      expect(name).toBe('authn-settings');
      return {
        accountlockout: {
          loginFailureLockoutMode: false,
          loginFailureCount: 5,
        },
        trees: { authenticationTreeCookieHttpOnly: false },
        security: { sharedSecret: 'fake-secret-must-not-leak' },
      };
    });
    const first = await runSecurityChecks({ checks, readSource });
    const second = await runSecurityChecks({ checks, readSource });
    expect(readSource).toHaveBeenCalledTimes(2);
    expect(first.findings).toHaveLength(2);
    expect(first.findings.map((finding) => finding.id)).toEqual(
      second.findings.map((finding) => finding.id)
    );
    expect(JSON.stringify(first.findings)).not.toContain(
      'fake-secret-must-not-leak'
    );
  });

  it('omits structured evidence and mitigations cannot pollute prototypes', async () => {
    const check = structuredClone(
      loaded.checks.find((item) => item.id === 'session.idle-timeout-long')!
    );
    check.evaluate = { type: 'property', path: 'maxIdleTime', op: 'present' };
    const secret = 'synthetic-value-that-must-not-leak';
    const { findings } = await runSecurityChecks({
      checks: [check],
      policy,
      readSource: () => ({ maxIdleTime: { secret } }),
    });
    expect(JSON.stringify(findings)).not.toContain(secret);
    expect(findings[0].evidence.maxIdleTime).toBe('[object omitted]');
    expect(findings[0].mitigation.steps[0].from).toBe('[object omitted]');
    const data: Record<string, unknown> = {};
    expect(() => securitySetPath(data, '__proto__.polluted', true)).toThrow(
      'Unsafe mitigation write path'
    );
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('extends colliding short finding ids deterministically', async () => {
    const check = structuredClone(
      loaded.checks.find((item) => item.id === 'session.idle-timeout-long')!
    );
    const left = structuredClone(check);
    const right = structuredClone(check);
    left.id = right.id = 'unit.collision';
    const shortOf = (candidate: string) =>
      createHash('sha256')
        .update([left.id, 'alpha', left.subject.type, candidate].join('\u0000'))
        .digest('hex')
        .slice(0, 8)
        .toUpperCase();
    const seen = new Map<string, string>();
    for (let index = 0; index < 150000; index++) {
      const candidate = `synthetic-${index}`;
      const short = shortOf(candidate);
      const previous = seen.get(short);
      if (previous) {
        left.subject.id = previous;
        right.subject.id = candidate;
        break;
      }
      seen.set(short, candidate);
    }
    expect(shortOf(right.subject.id)).toBe(shortOf(left.subject.id));
    const run = () =>
      runSecurityChecks({
        checks: [left, right],
        policy,
        realm: 'alpha',
        readSource: () => ({ maxIdleTime: 120 }),
      });
    const first = await run();
    const ids = first.findings.map((finding) => finding.id);
    expect(new Set(ids).size).toBe(2);
    expect(ids).toEqual([
      expect.stringMatching(/^SEC-SES-[A-F0-9]{12}$/),
      expect.stringMatching(/^SEC-SES-[A-F0-9]{12}$/),
    ]);
    const again = await run();
    expect(again.findings.map((finding) => finding.id)).toEqual(ids);
  });

  it('reports an unreadable source and continues other checks', async () => {
    const checks = loaded.checks.filter((check) =>
      ['authn.lockout-disabled', 'session.max-time-long'].includes(check.id)
    );
    const result = await runSecurityChecks({
      checks,
      policy,
      readSource: (name) => {
        if (name === 'authn-settings') throw new Error('not allowed');
        return { maxSessionTime: 480 };
      },
    });
    expect(result.findings.map((finding) => finding.check)).toEqual([
      'session.max-time-long',
    ]);
    expect(result.checksRun).toBe(1);
    expect(result.unreadable).toEqual([
      { source: 'authn-settings', error: 'not allowed' },
    ]);
  });

  it('evaluates every client check page by page with finding ids identical to raw data', async () => {
    const checks = loaded.checks.filter((check) =>
      ['oauth2.client.implicit-grant', 'oauth2.client.password-grant'].includes(
        check.id
      )
    );
    const client = (id: string, grantTypes: string[]) => ({
      _id: id,
      advancedOAuth2ClientConfig: { grantTypes },
    });
    const firstPage = [client('client-1', ['implicit'])];
    const secondPage = [
      client('client-2', ['password']),
      client('client-3', ['authorization_code', 'implicit']),
    ];
    const readPaged = jest.fn(async function* () {
      yield firstPage;
      yield secondPage;
    });
    const paged = await runSecurityChecks({
      checks,
      policy,
      readSource: readPaged,
    });
    const raw = await runSecurityChecks({
      checks,
      policy,
      readSource: () => [...firstPage, ...secondPage],
    });
    expect(readPaged).toHaveBeenCalledTimes(1);
    expect(paged.findings).toHaveLength(3);
    expect(
      paged.findings.map((finding) => [finding.check, finding.id])
    ).toEqual(raw.findings.map((finding) => [finding.check, finding.id]));
    expect(paged.checksRun).toBe(2);
    expect(paged.evaluatedChecks).toEqual(checks.map((check) => check.id));
    expect(paged.unreadable).toEqual([]);
  });

  it('reports a later-page failure with its resume cookie and no evaluated checks', async () => {
    const checks = loaded.checks.filter(
      (check) => check.read === 'oauth2-clients'
    );
    const readSource = async function* () {
      yield [
        {
          _id: 'client-1',
          advancedOAuth2ClientConfig: { grantTypes: ['implicit'] },
        },
      ];
      throw Object.assign(new Error('synthetic later-page failure'), {
        lastGoodCookie: 'resume-cookie',
      });
    };
    const result = await runSecurityChecks({ checks, policy, readSource });
    expect(result.findings).toHaveLength(1);
    expect(result.checksRun).toBe(0);
    expect(result.evaluatedChecks).toEqual([]);
    expect(result.unreadable).toEqual([
      {
        source: 'oauth2-clients',
        error: 'synthetic later-page failure',
        lastGoodCookie: 'resume-cookie',
      },
    ]);
  });

  it('preserves ordinary raw-array source behavior for OAuth2 clients', async () => {
    const check = loaded.checks.find(
      (item) => item.id === 'oauth2.client.implicit-grant'
    )!;
    const clients = [
      {
        _id: 'legacy-client',
        advancedOAuth2ClientConfig: { grantTypes: ['implicit'] },
      },
    ];
    const result = await runSecurityChecks({
      checks: [check],
      policy,
      readSource: () => Promise.resolve(clients),
    });
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0].subject.id).toBe('legacy-client');
    expect(result.checksRun).toBe(1);
    expect(result.evaluatedChecks).toEqual([check.id]);
    expect(result.unreadable).toEqual([]);
  });
});

describe('the values a mitigation plan would write are bounded', () => {
  // The user info of a URL is a secret: it must not reach a report.
  const secret = 'S3CRET-CANARY';
  const withSecret = ['http://user:', secret, '@a/cb'].join('');
  const versions = { lib: SECURITY_CAPABILITIES.baseline };
  const clientFixture = {
    _id: 'c1',
    coreOAuth2ClientConfig: { redirectionUris: ['http://a/cb', 'https://k'] },
  };
  const probe = (
    read: SecuritySourceName,
    script: SecurityScriptStep[],
    over: Partial<SecurityCheck>,
    data: unknown
  ): SecurityCheck =>
    ({
      id: 'xx.probe',
      family: 'XPR',
      title: 'probe',
      name: 'probe',
      risk: 'medium',
      applies: { deployments: ['cloud'] },
      read,
      evidence: ['coreOAuth2ClientConfig.redirectionUris'],
      subject: { type: 'oauth2-client', id: '{element._id}' },
      evaluate: {
        type: 'each',
        where: {
          path: 'coreOAuth2ClientConfig.redirectionUris',
          op: 'present',
        },
      },
      mitigation: {
        strategy: 'guarded',
        summary: 'probe',
        manual: { console: 'Probe' },
        reversible: true,
        preconditions: [],
        script,
        params: { p: { type: 'string', default: 'default' } },
      },
      requires: { lib: SECURITY_CAPABILITIES.baseline },
      tests: [{ name: 'finds', data, expect: 'finding' }],
      ...over,
    }) as SecurityCheck;
  const clientProbe = (script: SecurityScriptStep[]) =>
    probe('oauth2-clients', script, {}, [clientFixture]);
  const passwordProbe = (script: SecurityScriptStep[]) =>
    probe(
      'password-policy',
      script,
      {
        subject: { type: 'password-policy', id: '{realm}_user' },
        evidence: [{ name: 'validators', list: 'validator', path: 'type' }],
        evaluate: {
          type: 'lacks',
          from: 'validator',
          where: { path: 'type', op: 'eq', value: 'never' },
        },
      },
      { validator: [{ type: 'length-based', minPasswordLength: 8 }] }
    );
  const plan = async (
    check: SecurityCheck,
    data: unknown,
    params: Record<string, unknown> = {}
  ) => {
    const result = loadSecurityCatalogue({
      layers: [
        { schema: 1, catalogue: 'cust', namespace: 'xx', checks: [check] },
      ],
      policy,
      versions,
      mode: 'author',
    });
    expect(result.problems).toEqual([]);
    const { findings, unreadable } = await runSecurityChecks({
      checks: result.checks.filter((item) => item.id === check.id),
      policy,
      realm: 'alpha',
      readSource: () => structuredClone(data),
      params: { [check.id]: params },
    });
    expect(unreadable).toEqual([]);
    expect(findings).toHaveLength(1);
    return findings[0].mitigation.steps.find((step) => step.writes)!;
  };
  const big = 'x'.repeat(5 * 1024 * 1024);

  const steps: [string, () => SecurityCheck, unknown][] = [
    [
      'set',
      () =>
        clientProbe([
          {
            op: 'set',
            path: 'coreOAuth2ClientConfig.redirectionUris',
            to: ['${param.p}'],
          },
        ]),
      [clientFixture],
    ],
    [
      'add-element',
      () =>
        clientProbe([
          {
            op: 'add-element',
            to: 'coreOAuth2ClientConfig.redirectionUris',
            value: { uri: '${param.p}' },
          },
        ]),
      [clientFixture],
    ],
    [
      'set-in-element',
      () =>
        passwordProbe([
          {
            op: 'set-in-element',
            from: 'validator',
            where: { path: 'type', op: 'eq', value: 'length-based' },
            path: 'minPasswordLength',
            to: '${param.p}',
          },
        ]),
      { validator: [{ type: 'length-based', minPasswordLength: 8 }] },
    ],
  ];

  it.each(steps)(
    'masks the user info of a URL and cuts a huge value in the %s step',
    async (_name, build, data) => {
      const masked = await plan(build(), data, { p: withSecret });
      expect(JSON.stringify(masked)).not.toContain(secret);
      expect(JSON.stringify(masked.to)).toContain('http://***@a/cb');
      const cut = await plan(build(), data, { p: `${withSecret}${big}` });
      expect(JSON.stringify(cut)).not.toContain(secret);
      expect(JSON.stringify(cut.to).length).toBeLessThan(5000);
    }
  );

  it.each([
    ['set', 0],
    ['add-element', 1],
    ['set-in-element', 2],
  ])(
    'keeps at most 1000 items and 8 levels of a literal that the %s step writes',
    async (_name, index) => {
      const long = Array.from({ length: 1200 }, (_, item) => item);
      let deep: unknown = 'bottom';
      for (let level = 0; level < 20; level++) deep = [deep];
      const build = [
        (value: unknown) =>
          clientProbe([
            {
              op: 'set',
              path: 'coreOAuth2ClientConfig.redirectionUris',
              to: value,
            },
          ]),
        (value: unknown) =>
          clientProbe([
            {
              op: 'add-element',
              to: 'coreOAuth2ClientConfig.redirectionUris',
              value,
            },
          ]),
        (value: unknown) =>
          passwordProbe([
            {
              op: 'set-in-element',
              from: 'validator',
              where: { path: 'type', op: 'eq', value: 'length-based' },
              path: 'minPasswordLength',
              to: value,
            },
          ]),
      ][index];
      const data = steps[index][2];
      const listed = await plan(build(long), data);
      expect(listed.to).toHaveLength(1000);
      const nested = await plan(build(deep), data);
      let levels = 0;
      for (let item = nested.to; Array.isArray(item); item = item[0]) levels++;
      expect(levels).toBeLessThanOrEqual(8);
      expect(JSON.stringify(nested.to)).not.toContain('bottom');
    }
  );

  const placements: [string, string, string][] = [
    ['a leading space', ` ${withSecret}`, ' http://***@a/cb'],
    ['a leading tab', `\t${withSecret}`, '\thttp://***@a/cb'],
    ['a line break before it', `\n${withSecret}`, '\nhttp://***@a/cb'],
    [
      'an upper-case scheme',
      withSecret.replace('http', 'HTTP'),
      'HTTP://***@a/cb',
    ],
    ['no scheme', `//user:${secret}@a/cb`, '//***@a/cb'],
    ['a sentence', `see ${withSecret} now`, 'see http://***@a/cb now'],
    [
      'two URLs',
      `${withSecret} ${withSecret.replace('user', 'other')}`,
      'http://***@a/cb http://***@a/cb',
    ],
    [
      'a URL in the query of another',
      `http://a/b?x=${withSecret}`,
      'http://a/b?x=http://***@a/cb',
    ],
    [
      'an @ and a : in the user info',
      `http://u:pa@ss:${secret}@a/cb`,
      'http://***@a/cb',
    ],
  ];

  it.each(placements)(
    'masks the user info of a URL with %s in every step that writes a value',
    async (_name, written, masked) => {
      for (const [, build, data] of steps) {
        const step = await plan(build(), data, { p: written });
        expect(JSON.stringify(step)).not.toContain(secret);
        expect(JSON.stringify(step.to)).toContain(
          JSON.stringify(masked).slice(1, -1)
        );
      }
    }
  );

  it.each(placements)(
    'masks the user info of a URL with %s in what a remove-values step keeps, and in the key of an object',
    async (_name, written, masked) => {
      const check = clientProbe([
        {
          op: 'remove-values',
          path: 'coreOAuth2ClientConfig.redirectionUris',
          matching: '^https',
        },
      ]);
      const step = await plan(check, [
        {
          _id: 'c1',
          coreOAuth2ClientConfig: { redirectionUris: [written, 'https://k'] },
        },
      ]);
      expect(JSON.stringify(step)).not.toContain(secret);
      expect(step.to).toEqual([masked]);
      const keyed = await plan(
        clientProbe([
          {
            op: 'add-element',
            to: 'coreOAuth2ClientConfig.redirectionUris',
            value: { [written]: 1 },
          },
        ]),
        [clientFixture]
      );
      expect(JSON.stringify(keyed)).not.toContain(secret);
      expect(JSON.stringify(keyed.to)).toContain(
        JSON.stringify(masked).slice(1, -1)
      );
    }
  );

  it('masks and cuts what a remove-values step keeps', async () => {
    const check = clientProbe([
      {
        op: 'remove-values',
        path: 'coreOAuth2ClientConfig.redirectionUris',
        matching: '^https',
      },
    ]);
    const uris = [withSecret, 'https://k', `http://a/${big}`];
    const step = await plan(check, [
      { _id: 'c1', coreOAuth2ClientConfig: { redirectionUris: uris } },
    ]);
    expect(JSON.stringify(step)).not.toContain(secret);
    expect(step.from).toEqual([
      'http://***@a/cb',
      'https://k',
      expect.any(String),
    ]);
    expect(step.to).toEqual(['http://***@a/cb', expect.any(String)]);
    expect(JSON.stringify(step).length).toBeLessThan(20000);
  });

  it('masks and cuts what a remove-values step with a list of values keeps', async () => {
    const check = clientProbe([
      {
        op: 'remove-values',
        path: 'coreOAuth2ClientConfig.redirectionUris',
        values: ['https://k'],
      },
    ]);
    const step = await plan(check, [
      {
        _id: 'c1',
        coreOAuth2ClientConfig: { redirectionUris: [withSecret, 'https://k'] },
      },
    ]);
    expect(JSON.stringify(step)).not.toContain(secret);
    expect(step.to).toEqual(['http://***@a/cb']);
  });

  it('keeps an element that a step adds, as the bundled length check does', async () => {
    const check = loaded.checks.find(
      (item) => item.id === 'password.min-length'
    )!;
    const { findings } = await runSecurityChecks({
      checks: [check],
      policy,
      realm: 'alpha',
      readSource: () => ({ validator: [] }),
    });
    const step = findings[0].mitigation.steps.find((item) => item.writes)!;
    expect(step.to).toMatchObject({ type: 'length-based', enabled: true });
  });

  it('cuts the name of the element a set-in-element step changes', async () => {
    const check = passwordProbe([
      {
        op: 'set-in-element',
        from: 'validator',
        where: { path: 'enabled', op: 'eq', value: true },
        path: 'minPasswordLength',
        to: 8,
      },
    ]);
    const step = await plan(check, {
      validator: [{ type: big, enabled: true, minPasswordLength: 8 }],
    });
    expect(String(step.element).length).toBeLessThanOrEqual(4096);
  });

  describe('a template copies one bounded scalar from the data into a plan', () => {
    const addTypeOf = (value: unknown) =>
      passwordProbe([
        {
          op: 'foreach',
          in: 'validator',
          as: 'v',
          do: [{ op: 'add-element', to: 'validator', value }],
        },
      ]);
    const validators = (item: Record<string, unknown>) => ({
      validator: [{ type: 'length-based', enabled: true, ...item }],
    });

    it.each([
      ['an object', { nested: { token: secret } }],
      ['a list', [secret, [secret]]],
      ['a deep object', { a: { b: { c: { d: secret } } } }],
      ['a list of objects', [{ token: secret }]],
    ])('does not copy %s from the data', async (_name, stored) => {
      const step = await plan(
        addTypeOf({
          type: '${v.type}',
          enabled: '${v.enabled}',
          minPasswordLength: '${v.minPasswordLength}',
          label: 'kind: ${v.type}',
        }),
        validators({ type: stored, enabled: stored, minPasswordLength: stored })
      );
      expect(JSON.stringify(step)).not.toContain(secret);
      expect(step.to).toEqual({
        type: '[object omitted]',
        enabled: '[object omitted]',
        minPasswordLength: '[object omitted]',
        label: 'kind: [object omitted]',
      });
    });

    const templateInStep = (op: 'set' | 'set-in-element') =>
      passwordProbe([
        {
          op: 'foreach',
          in: 'validator',
          as: 'v',
          do: [
            op === 'set'
              ? { op: 'set', path: 'validator', to: '${v.type}' }
              : {
                  op: 'set-in-element',
                  from: 'validator',
                  where: { path: 'enabled', op: 'eq', value: true },
                  path: 'minPasswordLength',
                  to: '${v.type}',
                },
          ],
        },
      ]);

    it.each(['set', 'set-in-element'] as const)(
      'does not copy an object, and masks a URL, in a %s step',
      async (op) => {
        const object = await plan(
          templateInStep(op),
          validators({ type: { nested: { token: secret } } })
        );
        expect(JSON.stringify(object)).not.toContain(secret);
        expect(object.to).toBe('[object omitted]');
        const list = await plan(
          templateInStep(op),
          validators({ type: [{ token: secret }] })
        );
        expect(JSON.stringify(list)).not.toContain(secret);
        expect(list.to).toBe('[object omitted]');
        const url = await plan(
          templateInStep(op),
          validators({ type: withSecret })
        );
        expect(JSON.stringify(url)).not.toContain(secret);
        expect(url.to).toBe('http://***@a/cb');
        const text = await plan(
          templateInStep(op),
          validators({ type: 'length-based' })
        );
        expect(text.to).toBe('length-based');
      }
    );

    it('copies a text, a number and a boolean as they are', async () => {
      const step = await plan(
        addTypeOf({
          type: '${v.type}',
          enabled: '${v.enabled}',
          minPasswordLength: '${v.minPasswordLength}',
        }),
        validators({ type: 'length-based', minPasswordLength: 8 })
      );
      expect(step.to).toEqual({
        type: 'length-based',
        enabled: true,
        minPasswordLength: 8,
      });
    });

    it.each([
      ['alone', '${v.type}'],
      ['in a sentence', 'see ${v.type} here'],
      ['after a space', ' ${v.type}'],
    ])(
      'masks the user info of a URL it copies, %s',
      async (_name, template) => {
        const step = await plan(
          addTypeOf({ type: template }),
          validators({ type: withSecret })
        );
        expect(JSON.stringify(step)).not.toContain(secret);
        expect(JSON.stringify(step.to)).toContain('http://***@a/cb');
      }
    );

    it('masks a URL that the template text and the data make up together', async () => {
      const step = await plan(
        addTypeOf({ type: ['http://user:', '${v.type}', '@a/cb'].join('') }),
        validators({ type: secret })
      );
      expect(JSON.stringify(step)).not.toContain(secret);
      expect(step.to).toEqual({ type: 'http://***@a/cb' });
    });

    it('cuts a huge text it copies', async () => {
      const step = await plan(
        addTypeOf({ type: '${v.type}', label: 'x-${v.type}-y' }),
        validators({ type: big })
      );
      expect(JSON.stringify(step.to).length).toBeLessThan(10000);
    });

    it('copies a number of the policy and a text of a parameter as they are', async () => {
      const step = await plan(
        addTypeOf({
          length: '${policy.password.minLength}',
          type: '${param.p}',
        }),
        validators({ type: 'length-based' }),
        { p: 'from-parameter' }
      );
      expect(step.to).toEqual({ length: 12, type: 'from-parameter' });
    });
  });

  describe('the id and the title of a finding are bounded', () => {
    const idCheck = () =>
      probe(
        'oauth2-clients',
        [],
        {
          title: 'Client "{element._id}" has a redirect URI',
          mitigation: {
            strategy: 'manual',
            summary: 'probe',
            manual: { console: 'Probe' },
            reversible: false,
            preconditions: [],
            script: [],
          },
        },
        [clientFixture]
      );
    const scanIds = async (...ids: string[]) => {
      const check = idCheck();
      const result = loadSecurityCatalogue({
        layers: [
          { schema: 1, catalogue: 'cust', namespace: 'xx', checks: [check] },
        ],
        policy,
        versions,
        mode: 'author',
      });
      expect(result.problems).toEqual([]);
      return runSecurityChecks({
        checks: result.checks.filter((item) => item.id === check.id),
        policy,
        realm: 'alpha',
        readSource: () =>
          ids.map((_id) => ({
            _id,
            coreOAuth2ClientConfig: { redirectionUris: ['http://a/cb'] },
          })),
      });
    };

    it('cuts a huge id and title, and keeps the report small', async () => {
      const { findings } = await scanIds(big);
      expect(findings).toHaveLength(1);
      expect(findings[0].subject.id.length).toBeLessThanOrEqual(4096);
      expect(findings[0].title.length).toBeLessThan(4200);
      expect(JSON.stringify(findings).length).toBeLessThan(60000);
    });

    it('keeps the id of the finding for an id that is cut, and tells two such ids apart', async () => {
      const { findings } = await scanIds(`${big}a`, `${big}b`);
      expect(findings).toHaveLength(2);
      expect(findings[0].subject.id).toBe(findings[1].subject.id);
      expect(findings[0].id).not.toBe(findings[1].id);
      expect(findings[0].id).toMatch(/^SEC-XPR-[0-9A-F]{8}$/);
      // the same id twice: the id of the finding is derived from the whole id
      const again = await scanIds(`${big}a`);
      expect(again.findings[0].id).toBe(
        findings.find((item) => item.id === again.findings[0].id)?.id
      );
    });

    it('does not change the id or the subject of a finding for an id within the cap', async () => {
      const { findings } = await scanIds('client-1', 'x'.repeat(4096));
      const byId = Object.fromEntries(
        findings.map((item) => [item.subject.id.slice(0, 8), item])
      );
      expect(byId['client-1'].subject.id).toBe('client-1');
      expect(byId['client-1'].title).toBe(
        'Client "client-1" has a redirect URI'
      );
      expect(byId['client-1'].id).toBe(
        `SEC-XPR-${createHash('sha256')
          .update(
            ['xx.probe', 'alpha', 'oauth2-client', 'client-1'].join('\u0000')
          )
          .digest('hex')
          .slice(0, 8)
          .toUpperCase()}`
      );
      expect(byId.xxxxxxxx.subject.id).toHaveLength(4096);
    });

    it('derives the extended id of two findings whose ids collide from the whole subject ids', async () => {
      // two ids that differ only beyond the cut and give the same 8 hex digits
      // (found by a search over the suffixes of one long id)
      const long = 'y'.repeat(4200);
      const wholeIds = [`${long}52120`, `${long}135191`];
      const digest = (id: string) =>
        createHash('sha256')
          .update(['xx.probe', 'alpha', 'oauth2-client', id].join('\u0000'))
          .digest('hex')
          .toUpperCase();
      expect(digest(wholeIds[0]).slice(0, 8)).toBe(
        digest(wholeIds[1]).slice(0, 8)
      );
      const { findings } = await scanIds(...wholeIds);
      expect(findings).toHaveLength(2);
      expect(findings[0].subject.id).toBe(findings[1].subject.id);
      expect(findings.map((item) => item.id).sort()).toEqual(
        wholeIds.map((id) => `SEC-XPR-${digest(id).slice(0, 12)}`).sort()
      );
    });

    it('masks the user info of a URL in an id and in a title', async () => {
      const { findings } = await scanIds(withSecret, ` ${withSecret}`);
      expect(JSON.stringify(findings)).not.toContain(secret);
      expect(findings.map((item) => item.subject.id).sort()).toEqual([
        ' http://***@a/cb',
        'http://***@a/cb',
      ]);
    });

    it('finds the element of a cut id when it simulates a plan', async () => {
      const check = clientProbe([
        {
          op: 'set',
          path: 'coreOAuth2ClientConfig.redirectionUris',
          to: ['https://k'],
        },
      ]);
      const data = [{ ...clientFixture, _id: `${big}z` }];
      const { findings } = await runSecurityChecks({
        checks: [check],
        policy,
        realm: 'alpha',
        readSource: () => structuredClone(data),
      });
      expect(findings[0].subject.id.length).toBeLessThanOrEqual(4096);
      const simulation = await simulateSecurityMitigation({
        check,
        finding: findings[0],
        data,
      });
      expect(simulation.after).toEqual([
        {
          ...clientFixture,
          _id: `${big}z`,
          coreOAuth2ClientConfig: { redirectionUris: ['https://k'] },
        },
      ]);
    });
  });
});
