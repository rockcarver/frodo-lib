import { jest } from '@jest/globals';
import {
  BUNDLED_CHECKS,
  NEWEST_VERSION,
} from '../../test/utils/SecurityCatalogueKit';
import { findShortCollision } from '../../test/utils/SecurityCollisionKit';
import { FrodoError } from '../FrodoError';
import { loadSecurityCatalogue, SECURITY_CAPABILITIES } from './Catalogue';
import policyJson from './catalogue/policy.defaults.json' with { type: 'json' };
import {
  applySecurityWrites,
  interpretSecurityScript,
  runSecurityChecks,
  securityAssertionsHold,
  securityFindingDigest,
  securityFindingIdMatches,
  securitySetPath,
  simulateSecurityMitigation,
  type SecurityFindingCapture,
} from './Evaluate';
import { securityMitigationEntriesOf } from './Levels';
import type {
  SecurityCatalogueDocument,
  SecurityCheck,
  SecurityScriptStep,
  SecuritySourceName,
} from './SecurityTypes';

const policy = policyJson as Record<string, unknown>;
const loaded = loadSecurityCatalogue({
  policy,
  versions: { lib: NEWEST_VERSION },
  mode: 'author',
});

describe('bundled security catalogue', () => {
  it('loads every check without problems', () => {
    expect(loaded.problems).toEqual([]);
    expect(loaded.notLoaded).toEqual([]);
    expect(loaded.checks).toHaveLength(BUNDLED_CHECKS);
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
          const actual = findings[0].mitigation[0].steps.find(
            (step) => step.writes
          )?.to;
          expect(JSON.stringify(actual)).toBe(JSON.stringify(fixture.expectTo));
        }
        if (check.mitigation[0].strategy !== 'manual') {
          for (const finding of findings) {
            // every level that the finding lists, since a level that does not apply is not one of them
            for (const { level } of finding.mitigation) {
              const simulated = await simulateSecurityMitigation({
                check,
                finding,
                level,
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
        }
      });
    }
  }
});

describe('catalogue layers', () => {
  const base = loaded.checks.find(
    (check) => check.id === 'session.idle-timeout-long'
  ) as SecurityCheck;
  const makeCustom = (allowMitigations = true): SecurityCatalogueDocument => ({
    schema: 1,
    catalogue: 'unit-custom',
    namespace: 'acme',
    allowMitigations,
    disable: ['authn.demo-key-alias'],
    override: { 'session.max-time-long': { risk: 'high' } },
    checks: [
      {
        ...structuredClone(base),
        id: 'acme.session-idle',
        family: 'XSE',
        mitigation: [
          {
            ...structuredClone(base.mitigation[0]),
            strategy: 'assisted',
          },
        ],
        origin: undefined,
      },
    ],
  });

  it('marks custom layers, findings, and plans without allowing redefinition', async () => {
    const result = loadSecurityCatalogue({
      layers: [makeCustom()],
      policy,
      versions: { lib: NEWEST_VERSION },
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
    expect(findings[0].mitigation[0].warning).toContain('Custom mitigation');
  });

  it('assembles a standalone customer check into its own layer, which allows no mitigation', () => {
    const check = structuredClone(makeCustom().checks[0]);
    const result = loadSecurityCatalogue({
      layers: [check],
      policy,
      versions: { lib: NEWEST_VERSION },
      mode: 'author',
    });
    // a validation asks for a layer that allows the mitigation
    expect(result.problems).toEqual([
      'custom:acme.session-idle: acme.session-idle: custom mitigations that are not manual require allowMitigations on the layer',
    ]);
    // at run time the check still finds, with a manual plan
    const atRunTime = loadSecurityCatalogue({
      layers: [check],
      policy,
      versions: { lib: NEWEST_VERSION },
      allowCustomMitigations: true,
    });
    expect(atRunTime.problems).toEqual([]);
    const loadedCustom = atRunTime.checks.find(
      (entry) => entry.id === 'acme.session-idle'
    );
    expect(loadedCustom).toMatchObject({
      id: 'acme.session-idle',
      family: 'XSE',
      origin: 'custom',
      mitigation: [{ strategy: 'manual', degraded: { was: 'assisted' } }],
    });
    expect(atRunTime.layers[1]).toMatchObject({
      name: 'custom:acme.session-idle',
      checks: 1,
      origin: 'custom',
    });
  });

  it('degrades custom mitigations until the layer and the run both allow them', async () => {
    const layer = makeCustom();
    const disabled = loadSecurityCatalogue({
      layers: [layer],
      policy,
      versions: { lib: NEWEST_VERSION },
    });
    const disabledCheck = disabled.checks.find(
      (check) => check.id === 'acme.session-idle'
    ) as SecurityCheck;
    expect(securityMitigationEntriesOf(disabledCheck)[0].strategy).toBe(
      'manual'
    );
    expect(securityMitigationEntriesOf(disabledCheck)[0].degraded?.was).toBe(
      'assisted'
    );
    const disabledRun = await runSecurityChecks({
      checks: [disabledCheck],
      policy,
      readSource: () => ({ maxIdleTime: 30 }),
    });
    expect(disabledRun.findings[0].origin).toBe('custom');
    expect(disabledRun.findings[0].mitigation[0].warning).toBeDefined();
    expect(disabledRun.findings[0].mitigation[0].strategy).toBe('manual');

    const enabled = loadSecurityCatalogue({
      layers: [layer],
      policy,
      versions: { lib: NEWEST_VERSION },
      allowCustomMitigations: true,
    });
    expect(
      securityMitigationEntriesOf(
        enabled.checks.find((check) => check.id === 'acme.session-idle')
      )[0].strategy
    ).toBe('assisted');
  });

  it('needs no opt-in for the bundled checks', () => {
    const bundled = loadSecurityCatalogue({
      policy,
      versions: { lib: NEWEST_VERSION },
    });
    expect(bundled.notLoaded).toEqual([]);
    const strategies = bundled.checks.flatMap((check) =>
      securityMitigationEntriesOf(check).map((entry) => entry.strategy)
    );
    expect(new Set(strategies)).toEqual(new Set(['assisted', 'manual']));
  });

  it('rejects custom mitigations without the layer declaration when a catalogue is validated', () => {
    const result = loadSecurityCatalogue({
      layers: [makeCustom(false)],
      policy,
      versions: { lib: NEWEST_VERSION },
      mode: 'author',
    });
    expect(result.problems.join('\n')).toContain(
      'custom mitigations that are not manual require allowMitigations'
    );
  });

  it('reports the former name of the layer member, which allows nothing', () => {
    const layer = {
      ...makeCustom(false),
      allowAutomatic: true,
    } as SecurityCatalogueDocument;
    const loaded = loadSecurityCatalogue({
      layers: [layer],
      policy,
      versions: { lib: NEWEST_VERSION },
      allowCustomMitigations: true,
    });
    expect(loaded.problems).toEqual([
      'unit-custom: the member allowAutomatic is now allowMitigations',
    ]);
    expect(
      securityMitigationEntriesOf(
        loaded.checks.find((check) => check.id === 'acme.session-idle')
      )[0].strategy
    ).toBe('manual');
  });

  it('refuses the former name of the option of a run', () => {
    expect(() =>
      loadSecurityCatalogue({
        layers: [makeCustom()],
        policy,
        versions: { lib: NEWEST_VERSION },
        allowCustomAutomatic: true,
      } as never)
    ).toThrow('The option allowCustomAutomatic is now allowCustomMitigations');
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
    const write = prototype.checks[0].mitigation[0].script?.find(
      (step) => step.op === 'set'
    );
    if (write) write.path = '__proto__.polluted';
    const invalidVersion = makeCustom();
    invalidVersion.checks[0].mitigation[0].requires = { cli: 'not-a-version' };
    const malformedScript = makeCustom();
    malformedScript.checks[0].mitigation[0].script = {} as SecurityScriptStep[];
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
      versions: { lib: NEWEST_VERSION },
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

  it('keeps the case of the realm in the id of a finding that the engine makes: /Alpha and /alpha give two ids', async () => {
    const checks = loaded.checks.filter(
      (check) => check.id === 'authn.lockout-disabled'
    );
    const readSource = () => ({
      accountlockout: { loginFailureLockoutMode: false, loginFailureCount: 5 },
    });
    const idsOf = async (realm: string) =>
      (await runSecurityChecks({ checks, readSource, realm })).findings.map(
        (finding) => ({ finding, id: finding.id })
      );
    const upper = await idsOf('/Alpha');
    const lower = await idsOf('/alpha');
    expect(upper).toHaveLength(1);
    expect(lower).toHaveLength(1);
    expect(upper[0].id).not.toBe(lower[0].id);
    for (const [[{ finding }], realm] of [
      [upper, '/Alpha'],
      [lower, '/alpha'],
    ] as const) {
      expect(finding.realm).toBe(realm);
      // the id is the first 8 characters of the digest of the recipe, made with the realm as it was given
      expect(finding.id).toBe(
        `SEC-ATH-${securityFindingDigest({
          component: 'am',
          check: finding.check,
          realm,
          subjectType: finding.subject.type,
          subjectId: finding.subject.id,
        }).slice(0, 8)}`
      );
    }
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
    expect(findings[0].mitigation[0].steps[0].from).toBe('[object omitted]');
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
      securityFindingDigest({
        component: 'am',
        check: left.id,
        realm: 'alpha',
        subjectType: left.subject.type,
        subjectId: candidate,
      }).slice(0, 8);
    // the search is deterministic and fails when it finds no pair
    [left.subject.id, right.subject.id] = findShortCollision(
      shortOf,
      (index) => `synthetic-${index}`
    );
    expect(left.subject.id).not.toBe(right.subject.id);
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
    // the longer form is cut from the digest that the hook hands out, so a
    // finding is found again by its id whichever form it has
    const captures: SecurityFindingCapture[] = [];
    const watched = await runSecurityChecks({
      checks: [left, right],
      policy,
      realm: 'alpha',
      readSource: () => ({ maxIdleTime: 120 }),
      onFinding: (capture) => captures.push(capture),
    });
    expect(watched.findings.map((finding) => finding.id)).toEqual(ids);
    expect(captures).toHaveLength(2);
    for (const capture of captures) {
      expect(capture.finding.id).toHaveLength('SEC-SES-'.length + 12);
      expect(capture.digest.slice(0, 8)).toBe(
        capture.finding.id.slice(-12, -4)
      );
      expect(
        securityFindingIdMatches(capture.finding.id, 'SES', capture.digest)
      ).toBe(true);
    }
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
  const versions = { lib: NEWEST_VERSION };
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
      mitigation: [
        {
          level: 1,
          strategy: 'assisted',
          summary: 'probe',
          manual: { console: 'Probe' },
          reversible: true,
          preconditions: [],
          script,
          params: { p: { type: 'string', default: 'default' } },
        },
      ],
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
        {
          schema: 1,
          catalogue: 'cust',
          namespace: 'xx',
          allowMitigations: true,
          checks: [check],
        },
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
    return findings[0].mitigation[0].steps.find((step) => step.writes)!;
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
    const step = findings[0].mitigation[0].steps.find((item) => item.writes)!;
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
          mitigation: [
            {
              level: 1,
              strategy: 'manual',
              summary: 'probe',
              manual: { console: 'Probe' },
              reversible: false,
              preconditions: [],
              script: [],
            },
          ],
        },
        [clientFixture]
      );
    const scanIds = async (...ids: string[]) => {
      const check = idCheck();
      const result = loadSecurityCatalogue({
        layers: [
          {
            schema: 1,
            catalogue: 'cust',
            namespace: 'xx',
            allowMitigations: true,
            checks: [check],
          },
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
        `SEC-XPR-${securityFindingDigest({
          component: 'am',
          check: 'xx.probe',
          realm: 'alpha',
          subjectType: 'oauth2-client',
          subjectId: 'client-1',
        }).slice(0, 8)}`
      );
      expect(byId.xxxxxxxx.subject.id).toHaveLength(4096);
    });

    it('derives the extended id of two findings whose ids collide from the whole subject ids', async () => {
      // two ids that differ only beyond the cut and give the same 8 hex digits
      // (found by a search over the suffixes of one long id)
      const long = 'y'.repeat(4200);
      const digest = (id: string) =>
        securityFindingDigest({
          component: 'am',
          check: 'xx.probe',
          realm: 'alpha',
          subjectType: 'oauth2-client',
          subjectId: id,
        });
      const wholeIds = findShortCollision(
        (id) => digest(id).slice(0, 8),
        (index) => `${long}${index}`
      );
      expect(wholeIds[0]).not.toBe(wholeIds[1]);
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

describe('the interpreter resolves a script for a report or, raw, for a writer', () => {
  const secret = 'canary-pw';
  const withSecret = ['https://user:', secret, '@host.example.com/cb'].join('');
  const list = Array.from({ length: 1500 }, (_, index) => `item-${index}`);
  const scope = { policy, param: { p: `${withSecret}-param` } };
  const data = {
    items: [withSecret, ...list],
    validator: [{ type: withSecret, enabled: true, minPasswordLength: 8 }],
    nested: { deep: { value: 1 } },
  };
  const script: SecurityScriptStep[] = [
    { op: 'set', path: 'nested', to: { text: '${param.p}', n: 1 } },
    { op: 'remove-values', path: 'items', values: ['item-3'] },
    { op: 'add-element', to: 'validator', value: { type: '${param.p}' } },
    {
      op: 'set-in-element',
      from: 'validator',
      where: { path: 'enabled', op: 'eq', value: true },
      path: 'minPasswordLength',
      to: 12,
    },
    { op: 'assert', that: { path: 'items', op: 'present' } },
  ];

  it('keeps every value whole and unmasked when it is raw', () => {
    const raw = interpretSecurityScript(script, data, scope, true);
    expect(raw).toHaveLength(5);
    expect(raw[0]).toEqual({
      op: 'set',
      path: 'nested',
      from: { deep: { value: 1 } },
      to: { text: `${withSecret}-param`, n: 1 },
      writes: true,
    });
    expect(raw[1].from).toEqual(data.items);
    expect(raw[1].to).toEqual(data.items.filter((item) => item !== 'item-3'));
    expect(raw[2].to).toEqual({ type: `${withSecret}-param` });
    expect(raw[3]).toMatchObject({
      op: 'set-in-element',
      list: 'validator',
      index: 0,
      element: withSecret,
      from: 8,
      to: 12,
    });
    expect(raw[4]).toEqual({
      op: 'assert',
      that: script[4].that,
      writes: false,
    });
  });

  it('cuts, masks and omits the same values when it is not raw', () => {
    const report = interpretSecurityScript(script, data, scope);
    expect(JSON.stringify(report)).not.toContain(secret);
    expect(report[0].from).toBe('[object omitted]');
    expect(report[1].from as string[]).toHaveLength(1000);
    expect(report[1].to as string[]).toHaveLength(1000);
    expect(report[2].to).toEqual({
      type: 'https://***@host.example.com/cb-param',
    });
    expect(report).toEqual(interpretSecurityScript(script, data, scope, false));
  });

  it('shares no value with the data it reads', () => {
    const raw = interpretSecurityScript(script, data, scope, true);
    (raw[0].from as { deep: { value: number } }).deep.value = 99;
    (raw[1].from as string[]).push('changed');
    (raw[1].to as string[]).push('changed');
    expect(data.nested.deep.value).toBe(1);
    expect(data.items).toHaveLength(1501);
  });

  it('writes one step for each item that a foreach keeps, raw or not', () => {
    const loop: SecurityScriptStep[] = [
      {
        op: 'foreach',
        in: 'items',
        as: 'item',
        where: { path: '.', op: 'anyMatches', value: '^item-1[0-9]$' },
        do: [
          { op: 'add-element', to: 'validator', value: { type: '${item}' } },
        ],
      },
    ];
    for (const raw of [false, true]) {
      const steps = interpretSecurityScript(loop, data, scope, raw);
      expect(steps.map((step) => (step.to as { type: string }).type)).toEqual(
        Array.from({ length: 10 }, (_, index) => `item-${10 + index}`)
      );
    }
  });

  it.each([
    ['an object', { nested: { token: secret } }],
    ['a list', [secret]],
    ['nothing', undefined],
    ['null', null],
  ])(
    'refuses a template in a text that finds %s only when it is raw',
    (_name, found) => {
      const text: SecurityScriptStep[] = [
        { op: 'set', path: 'x', to: 'copy of ${v.type}' },
      ];
      const holder = { v: { type: found } };
      const report = interpretSecurityScript(text, {}, { policy, ...holder });
      expect(JSON.stringify(report)).not.toContain(secret);
      expect(() =>
        interpretSecurityScript(text, {}, { policy, ...holder }, true)
      ).toThrow('finds no single text, number or boolean');
    }
  );

  it('copies a text, a number and a boolean into a text when it is raw', () => {
    const text: SecurityScriptStep[] = [
      { op: 'set', path: 'x', to: '${v.a}-${v.b}-${v.c}' },
    ];
    expect(
      interpretSecurityScript(
        text,
        {},
        { policy, v: { a: 'text', b: 2, c: false } },
        true
      )[0].to
    ).toBe('text-2-false');
  });
});

describe('the hook that hands a finding and the data it came from to the caller', () => {
  const capture = async (
    check: SecurityCheck,
    data: unknown,
    realm = 'alpha'
  ): Promise<{
    captures: SecurityFindingCapture[];
    result: Awaited<ReturnType<typeof runSecurityChecks>>;
  }> => {
    const captures: SecurityFindingCapture[] = [];
    const result = await runSecurityChecks({
      checks: [check],
      policy,
      realm,
      readSource: () => data,
      onFinding: (item) => captures.push(item),
    });
    return { captures, result };
  };
  const byId = (id: string) =>
    loaded.checks.find((check) => check.id === id) as SecurityCheck;

  it('gives the element of an each check, the whole subject id and the digest of the id', async () => {
    const long = 'z'.repeat(5000);
    const elements = [
      { _id: 'c1', advancedOAuth2ClientConfig: { grantTypes: ['implicit'] } },
      { _id: long, advancedOAuth2ClientConfig: { grantTypes: ['implicit'] } },
    ];
    const check = byId('oauth2.client.implicit-grant');
    const { captures, result } = await capture(check, elements);
    expect(captures).toHaveLength(2);
    expect(captures.map((item) => item.finding)).toEqual(
      expect.arrayContaining(result.findings)
    );
    const second = captures.find((item) => item.subjectId === long);
    expect(second?.finding.subject.id.length).toBeLessThan(long.length);
    expect(second?.data).toBe(elements[1]);
    expect(second?.check).toBe(check);
    expect(second?.params).toEqual({});
    for (const item of captures)
      expect(item.finding.id).toBe(`SEC-OA2-${item.digest.slice(0, 8)}`);
    expect(
      securityFindingDigest({
        component: 'am',
        check: check.id,
        realm: 'alpha',
        subjectType: 'oauth2-client',
        subjectId: long,
      })
    ).toBe(second?.digest);
  });

  it('gives the whole answer of the source to a check that looks at the whole answer', async () => {
    const answer = {
      accountlockout: { loginFailureLockoutMode: false, loginFailureCount: 5 },
    };
    const { captures } = await capture(byId('authn.lockout-disabled'), answer);
    expect(captures).toHaveLength(1);
    expect(captures[0].data).toBe(answer);
  });

  it('gives the whole answer to a select check, not the element it selected', async () => {
    const answer = {
      validator: [{ type: 'length-based', minPasswordLength: 8 }],
    };
    const check = {
      ...byId('password.min-length'),
      id: 'xx.select',
      evaluate: {
        type: 'select',
        from: 'validator',
        where: { path: 'type', op: 'eq', value: 'length-based' },
        then: { path: 'minPasswordLength', op: 'lt', value: 12 },
      },
    } as SecurityCheck;
    const { captures } = await capture(check, answer);
    expect(captures).toHaveLength(1);
    expect(captures[0].data).toBe(answer);
  });

  it('gives the resolved parameters', async () => {
    const check = byId('password.min-length');
    const captures: SecurityFindingCapture[] = [];
    await runSecurityChecks({
      checks: [check],
      policy,
      readSource: () => ({ validator: [] }),
      params: { [check.id]: { minLength: 14 } },
      onFinding: (item) => captures.push(item),
    });
    expect(captures).toHaveLength(1);
    expect(captures[0].params).toEqual({ minLength: 14 });
  });

  it('changes nothing that a scan returns', async () => {
    const answer = [
      { _id: 'c1', advancedOAuth2ClientConfig: { grantTypes: ['implicit'] } },
    ];
    const check = byId('oauth2.client.implicit-grant');
    const without = await runSecurityChecks({
      checks: [check],
      policy,
      readSource: () => structuredClone(answer),
    });
    const { result } = await capture(check, structuredClone(answer));
    expect(result).toEqual(without);
  });

  it('matches an id with the short form of its digest and with every longer form of it, and with nothing else', () => {
    const digest = 'ABCDEF0123456789ABCDEF0123456789';
    expect(securityFindingIdMatches('SEC-ATH-ABCDEF01', 'ATH', digest)).toBe(
      true
    );
    expect(
      securityFindingIdMatches('SEC-ATH-ABCDEF012345', 'ATH', digest)
    ).toBe(true);
    expect(securityFindingIdMatches(`SEC-ATH-${digest}`, 'ATH', digest)).toBe(
      true
    );
    // another digest, another family, a form that is too short, a longer form that is not of this digest
    expect(securityFindingIdMatches('SEC-ATH-ABCDEF02', 'ATH', digest)).toBe(
      false
    );
    expect(
      securityFindingIdMatches('SEC-ATH-ABCDEF0123450000', 'ATH', digest)
    ).toBe(false);
    expect(securityFindingIdMatches('SEC-OA2-ABCDEF01', 'ATH', digest)).toBe(
      false
    );
    expect(securityFindingIdMatches('SEC-ATH-ABCDEF0', 'ATH', digest)).toBe(
      false
    );
    expect(securityFindingIdMatches('ABCDEF01', 'ATH', digest)).toBe(false);
  });
});

describe('writes applied to data, and assertions on it', () => {
  it('applies a set, a removal, an addition and a change of an element in order', () => {
    const target = { a: [1, 2, 3], b: { c: 1 }, list: [{ n: 1 }, { n: 2 }] };
    applySecurityWrites(target, [
      { op: 'set', path: 'b.c', to: 2, writes: true },
      { op: 'remove-values', path: 'a', to: [1, 3], writes: true },
      { op: 'add-element', path: 'a', to: 4, writes: true },
      {
        op: 'set-in-element',
        list: 'list',
        index: 1,
        path: 'n',
        to: 9,
        writes: true,
      },
      { op: 'assert', that: { path: 'a', op: 'present' }, writes: false },
    ]);
    expect(target).toEqual({
      a: [1, 3, 4],
      b: { c: 2 },
      list: [{ n: 1 }, { n: 9 }],
    });
  });

  it('holds when there is no assertion or all hold, and fails when one fails', () => {
    const target = { a: 1 };
    const holds = {
      op: 'assert',
      that: { path: 'a', op: 'eq', value: 1 },
      writes: false,
    } as const;
    const fails = {
      op: 'assert',
      that: { path: 'a', op: 'eq', value: 2 },
      writes: false,
    } as const;
    expect(securityAssertionsHold([], target)).toBe(true);
    expect(securityAssertionsHold([holds], target)).toBe(true);
    expect(securityAssertionsHold([holds, fails], target)).toBe(false);
    expect(
      securityAssertionsHold([{ op: 'assert', writes: false }], target)
    ).toBe(false);
  });
});

describe('a set-in-element step, whole when it is raw and printable when it is not', () => {
  const secret = 'canary-pw';
  const long = [
    'https://user:',
    secret,
    `@host.example.com/${'x'.repeat(1500)}`,
  ].join('');
  const stepFor = (to: unknown): SecurityScriptStep[] => [
    {
      op: 'set-in-element',
      from: 'validator',
      where: { path: 'enabled', op: 'eq', value: true },
      path: 'minPasswordLength',
      to,
    },
  ];
  const dataOf = (element: Record<string, unknown>) => ({
    validator: [{ enabled: true, minPasswordLength: long, ...element }],
  });

  it('keeps the value it replaces and the value it writes whole and unmasked when it is raw', () => {
    const [step] = interpretSecurityScript(
      stepFor(long),
      dataOf({ type: 'length-based' }),
      { policy },
      true
    );
    expect(step).toMatchObject({
      op: 'set-in-element',
      list: 'validator',
      index: 0,
      path: 'minPasswordLength',
      from: long,
      to: long,
      writes: true,
    });
  });

  it('cuts and masks the same two values when it is not raw', () => {
    const [step] = interpretSecurityScript(
      stepFor(long),
      dataOf({ type: 'length-based' }),
      { policy }
    );
    for (const value of [step.from, step.to]) {
      expect(String(value)).not.toContain(secret);
      expect(String(value).length).toBeLessThan(long.length);
      expect(String(value)).toContain('https://***@host.example.com/');
    }
  });

  it.each([
    ['a type and an id', { type: 'length-based', _id: 'v-id' }, 'length-based'],
    ['an id and no type', { _id: 'v-id' }, 'v-id'],
    ['neither a type nor an id', {}, 'null'],
  ])(
    'names an element that has %s by its type, else its id, else null',
    (_name, element, label) => {
      for (const raw of [true, false]) {
        const [step] = interpretSecurityScript(
          stepFor(12),
          dataOf(element),
          { policy },
          raw
        );
        expect(step.element).toBe(label);
      }
    }
  );

  it('names an element by its whole type when it is raw, and by a cut and masked one when it is not', () => {
    const data = dataOf({ type: long });
    const [raw] = interpretSecurityScript(stepFor(12), data, { policy }, true);
    const [report] = interpretSecurityScript(stepFor(12), data, { policy });
    expect(raw.element).toBe(long);
    expect(report.element).not.toContain(secret);
    expect((report.element as string).length).toBeLessThan(long.length);
  });
});

describe('the id of a finding is derived from its component, check, realm and subject', () => {
  const input = (
    over: Partial<Parameters<typeof securityFindingDigest>[0]> = {}
  ) => ({
    component: 'am' as const,
    check: 'authn.lockout-disabled',
    realm: '/alpha',
    subjectType: 'authn-settings',
    subjectId: '/alpha',
    ...over,
  });
  const idmInput = input({
    component: 'idm',
    check: 'idm.example',
    realm: undefined,
    subjectType: 'idm-config',
    subjectId: 'example',
  });

  it('is the SHA-256 of the parts, component first, in upper case (three digests that were worked out with another program)', () => {
    expect(securityFindingDigest(input())).toBe(
      '5A9D4C1D56AA62D120E76151B8349D0F06BCA925CDCE871CF713ED62AB900006'
    );
    expect(securityFindingDigest(input({ realm: '/' }))).toBe(
      'C33B6F17643C962538CAA26E5F456708D3F7AC88A28A37E8111F3DD2ED8B9E33'
    );
    expect(securityFindingDigest(idmInput)).toBe(
      '8BF3005C98634E641B8F76CC1C695DDBB607CF2DE57A9C0C97623974B9A083DF'
    );
  });

  it('gives one check and one subject three different digests under the root realm, another realm and no realm, and none is the digest the id had before it held a component', () => {
    const same = {
      check: 'authn.lockout-disabled',
      subjectType: 'authn-settings',
      subjectId: '/alpha',
    };
    const digests = [
      securityFindingDigest(input({ ...same, realm: '/' })),
      securityFindingDigest(input({ ...same, realm: '/alpha' })),
      securityFindingDigest(
        input({ ...same, component: 'idm', realm: undefined })
      ),
    ];
    expect(new Set(digests).size).toBe(3);
    // the digests of the same parts before the component was one of them
    const before = [
      'A68074AC797D96BBA9D9772CC8C59B1D0674C9A2E8D8A406BA08268CC0AF7C19',
      'B211611288FA6DEF1B54ECBD051D4059762973E37A9C70B99A8EDB707907F998',
      '533110CD9164FE09133D988A504FECA77FDED3CAE6DF10CA16D79219948E1ED3',
    ];
    for (const digest of digests) expect(before).not.toContain(digest);
  });

  it('differs when only the component differs', () => {
    expect(securityFindingDigest(input({ component: 'idm' }))).not.toBe(
      securityFindingDigest(input())
    );
  });

  it('hashes the realm as it is given, and a missing realm as the empty text', () => {
    expect(securityFindingDigest(input({ realm: 'alpha' }))).not.toBe(
      securityFindingDigest(input({ realm: '/alpha' }))
    );
    expect(securityFindingDigest(input({ realm: undefined }))).toBe(
      securityFindingDigest(input({ realm: '' }))
    );
    expect(securityFindingDigest(input({ realm: undefined }))).not.toBe(
      securityFindingDigest(input({ realm: '/' }))
    );
    expect(securityFindingDigest(idmInput)).toBe(
      securityFindingDigest({ ...idmInput, realm: '' })
    );
  });

  it('keeps the case of the realm: /Alpha and /alpha are two realms, with two digests (worked out with another program)', () => {
    const same = { check: 'authn.x', subjectId: 'x' };
    expect(securityFindingDigest(input({ ...same, realm: '/Alpha' }))).toBe(
      '2928D72BE41B2CB3A21619BAD33926C914808A7DA3EF886241646E853F417D7A'
    );
    expect(securityFindingDigest(input({ ...same, realm: '/alpha' }))).toBe(
      'BC97A94E3E0CBE04773EC52B0A52961997037F126BD398A372348931F30351C3'
    );
  });

  describe('a NUL character in a part of the recipe', () => {
    const REFUSAL =
      'A finding id cannot be made from a check id, a realm or a subject type that holds a NUL character';
    const same = {
      check: 'authn.x',
      subjectType: 'authn-settings',
    };

    it('is refused in the check id, the realm and the subject type, with one sentence that names no value, command or option', () => {
      for (const over of [
        { check: 'authn\u0000x' },
        { realm: '/a\u0000' },
        { realm: '\u0000' },
        { subjectType: 't\u0000' },
        { subjectType: '\u0000s' },
      ]) {
        let error: unknown;
        try {
          securityFindingDigest(input({ ...same, ...over }));
        } catch (caught) {
          error = caught;
        }
        expect(error).toBeInstanceOf(FrodoError);
        expect((error as FrodoError).message).toBe(REFUSAL);
      }
      expect(REFUSAL).not.toMatch(/--|frodo |command|option|authn|alpha/i);
    });

    it('cannot make two different inputs one digest: the pair that was one digest before is now one digest and one refusal', () => {
      const idHoldsTheSplit = input({
        ...same,
        realm: '/a',
        subjectId: 'x\u0000authn-settings\u0000b',
      });
      const realmHoldsTheSplit = input({
        ...same,
        realm: '/a\u0000authn-settings\u0000x',
        subjectId: 'b',
      });
      expect(securityFindingDigest(idHoldsTheSplit)).toBe(
        '52779BD2EB4D73D27DA4466A75FC13CA4558B4E12BF97B011D471C9D9B96C680'
      );
      expect(() => securityFindingDigest(realmHoldsTheSplit)).toThrow(REFUSAL);
      // a type that ends in the start of an id, against that id
      expect(() =>
        securityFindingDigest(
          input({ ...same, subjectType: 't\u0000s', subjectId: '' })
        )
      ).toThrow(REFUSAL);
      expect(() =>
        securityFindingDigest(
          input({ ...same, subjectType: 't', subjectId: 's\u0000' })
        )
      ).not.toThrow();
    });
  });

  describe('in a scan', () => {
    const sessionCheck = (
      over: Partial<SecurityCheck> = {}
    ): SecurityCheck => ({
      ...structuredClone(
        loaded.checks.find((item) => item.id === 'session.idle-timeout-long')!
      ),
      ...over,
    });
    const scan = (checks: SecurityCheck[], realm = '/alpha') => {
      const captures: SecurityFindingCapture[] = [];
      return runSecurityChecks({
        checks,
        policy,
        realm,
        readSource: () => ({ maxIdleTime: 120 }),
        onFinding: (capture) => captures.push(capture),
      }).then((result) => ({ ...result, captures }));
    };

    it('gives a finding the component of its source and an id cut from the digest of the function', async () => {
      const check = sessionCheck();
      const { findings, captures } = await scan([check]);
      expect(findings).toHaveLength(1);
      expect(findings[0].component).toBe('am');
      const digest = securityFindingDigest({
        component: 'am',
        check: check.id,
        realm: '/alpha',
        subjectType: check.subject.type,
        subjectId: findings[0].subject.id,
      });
      expect(captures[0].digest).toBe(digest);
      expect(findings[0].id).toBe(`SEC-${check.family}-${digest.slice(0, 8)}`);
    });

    it('takes the component from the source of the check and from nothing a check says of itself', async () => {
      const claiming = sessionCheck({ component: 'idm' });
      const plain = await scan([sessionCheck()]);
      const claimed = await scan([claiming]);
      expect(claimed.findings).toHaveLength(1);
      expect(claimed.findings[0].component).toBe('am');
      expect(claimed.findings[0].id).toBe(plain.findings[0].id);
      expect(claimed.captures[0].digest).toBe(plain.captures[0].digest);
    });

    it('does not give one finding of two realms the same id, when nothing but the realm differs', async () => {
      const same = sessionCheck({
        subject: { type: 'session-service', id: 'the-same-subject' },
      });
      const [root, alpha, bravo] = await Promise.all(
        ['/', '/alpha', '/bravo'].map((realm) => scan([same], realm))
      );
      expect(
        new Set([root, alpha, bravo].map((run) => run.findings[0].id)).size
      ).toBe(3);
    });

    it('refuses a realm that holds a NUL character before it reads any source', async () => {
      let reads = 0;
      const error = await runSecurityChecks({
        checks: [sessionCheck()],
        policy,
        realm: '/a\u0000b',
        readSource: () => {
          reads++;
          return { maxIdleTime: 120 };
        },
      }).then(
        () => undefined,
        (caught: unknown) => caught
      );
      expect(error).toBeInstanceOf(FrodoError);
      expect((error as FrodoError).message).toBe(
        'A finding id cannot be made from a check id, a realm or a subject type that holds a NUL character'
      );
      expect(reads).toBe(0);
    });

    it.each([
      ['a check id', { id: 'session\u0000x' }],
      ['a subject type', { subject: { type: 'a\u0000b', id: '{realm}' } }],
    ] as [string, Partial<SecurityCheck>][])(
      'reports a check that fires with %s that holds a NUL character, and makes no finding of it',
      async (_name, over) => {
        const odd = sessionCheck(over);
        const result = await scan([odd]);
        expect(result.findings).toEqual([]);
        expect(result.unreadable).toEqual([
          {
            source: 'session-service',
            check: odd.id,
            error: `check ${odd.id}: A finding id cannot be made from a check id, a realm or a subject type that holds a NUL character`,
          },
        ]);
      }
    );

    it('reports a check whose source has no component before it reads the source, also when the check would not fire', async () => {
      let reads = 0;
      const odd = sessionCheck({ read: 'xx-source' as SecuritySourceName });
      const result = await runSecurityChecks({
        checks: [odd],
        policy,
        readSource: () => {
          reads++;
          return { maxIdleTime: 1 };
        },
      });
      expect(reads).toBe(0);
      expect(result.findings).toEqual([]);
      expect(result.checksRun).toBe(0);
      expect(result.evaluatedChecks).toEqual([]);
      expect(result.unreadable).toEqual([
        {
          source: 'xx-source',
          check: odd.id,
          error: `check ${odd.id}: The source of the check has no component`,
        },
      ]);
    });

    it.each(['xx-source', '__proto__', 'constructor', 'toString', ''])(
      'reports a check that reads the source %j, which has no component, and makes no finding of it',
      async (read) => {
        const odd = sessionCheck({ read: read as SecuritySourceName });
        const result = await scan([odd]);
        expect(result.findings).toEqual([]);
        expect(result.captures).toEqual([]);
        expect(result.checksRun).toBe(0);
        expect(result.unreadable).toEqual([
          {
            source: read,
            check: odd.id,
            error: `check ${odd.id}: The source of the check has no component`,
          },
        ]);
      }
    );
  });
});
