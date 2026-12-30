import { createHash } from 'node:crypto';
import StateImpl from '../../shared/State';
import { leastCpuMilliseconds } from '../../test/utils/CpuTime';
import {
  BUNDLED_CHECKS,
  NEWEST_VERSION,
} from '../../test/utils/SecurityCatalogueKit';
import { FrodoError } from '../FrodoError';
import {
  BUILTIN_SECURITY_CATALOGUE,
  declaredSecurityChecks,
  derivedSecurityMinimum,
  loadSecurityCatalogue,
  resolveSecurityVersions,
  SECURITY_CAPABILITIES,
  validateSecurityCheck,
} from './Catalogue';
import policyJson from './catalogue/policy.defaults.json' with { type: 'json' };
import { securityMitigationEntriesOf } from './Levels';
import { scanSecurity, statusChecks, validateChecks } from './SecurityOps';
import type {
  SecurityCatalogueDocument,
  SecurityCheck,
  SecurityScriptStep,
} from './SecurityTypes';

const BASELINE = SECURITY_CAPABILITIES.baseline;
const versions = { lib: NEWEST_VERSION };
const policy = policyJson as Record<string, unknown>;
const state = StateImpl({
  deploymentType: 'cloud',
  host: 'https://example.invalid/am',
});
const CANARY = 'CANARY-SECRET-VALUE-0001';

// A valid custom check on the OAuth2 clients: finding when a client has the
// admin scope, mitigation removes it.
const clientCheck = (over: Partial<SecurityCheck> = {}): SecurityCheck =>
  ({
    id: 'xx.probe',
    family: 'XPR',
    title: 'probe',
    risk: 'medium',
    applies: { deployments: ['cloud'] },
    subject: { type: 'oauth2-client', id: '{element._id}' },
    evidence: ['coreOAuth2ClientConfig.scopes'],
    read: 'oauth2-clients',
    evaluate: {
      type: 'each',
      where: {
        path: 'coreOAuth2ClientConfig.scopes',
        op: 'containsAny',
        value: ['admin'],
      },
    },
    mitigation: [
      {
        level: 1,
        strategy: 'assisted',
        summary: 'remove the scope',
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
        name: 'admin scope is a finding',
        data: [
          { _id: 'c1', coreOAuth2ClientConfig: { scopes: ['admin', 'a'] } },
        ],
        expect: 'finding',
      },
    ],
    ...over,
  }) as SecurityCheck;

// A valid custom check on the password policy.
const passwordCheck = (
  script: SecurityScriptStep[],
  over: Partial<SecurityCheck> = {}
): SecurityCheck =>
  ({
    id: 'xx.pw',
    family: 'XPW',
    title: 'pw',
    risk: 'low',
    applies: { deployments: ['cloud'] },
    subject: { type: 'password-policy', id: '{realm}_user' },
    evidence: [{ name: 'validators', list: 'validator', path: 'type' }],
    read: 'password-policy',
    evaluate: {
      type: 'lacks',
      from: 'validator',
      where: { path: 'type', op: 'eq', value: 'dictionary' },
    },
    mitigation: [
      {
        level: 1,
        strategy: 'assisted',
        summary: 'add it',
        manual: { console: 'Security' },
        reversible: true,
        preconditions: [],
        script,
      },
    ],
    requires: { lib: BASELINE },
    tests: [{ name: 't', data: { validator: [] }, expect: 'finding' }],
    ...over,
  }) as SecurityCheck;

const addDictionary: SecurityScriptStep = {
  op: 'add-element',
  to: 'validator',
  value: { type: 'dictionary', enabled: true },
};

const layer = (
  checks: SecurityCheck[],
  extra: Partial<SecurityCatalogueDocument> = {}
): SecurityCatalogueDocument => ({
  schema: 1,
  catalogue: 'cust',
  namespace: 'xx',
  checks,
  ...extra,
});

const runtime = (document: SecurityCatalogueDocument) =>
  loadSecurityCatalogue({ layers: [document], policy, versions });
const author = (document: SecurityCatalogueDocument) =>
  loadSecurityCatalogue({
    layers: [document],
    policy,
    versions,
    mode: 'author',
  });
const loadedIds = (result: { checks: SecurityCheck[] }) =>
  result.checks.map((check) => check.id);

describe('the control definitions are valid', () => {
  it('loads the client and password probes without a problem', () => {
    expect(author(layer([clientCheck()])).problems).toEqual([]);
    expect(author(layer([passwordCheck([addDictionary])])).problems).toEqual(
      []
    );
  });
});

describe('the component of a check', () => {
  it('is set by the loader from the source the check reads, on every bundled check', () => {
    const result = loadSecurityCatalogue({ policy, versions, mode: 'author' });
    expect(result.checks).toHaveLength(BUNDLED_CHECKS);
    for (const check of result.checks)
      expect(check.component).toBe(
        { 'idm-access': 'idm', 'env-certificates': 'cloud' }[check.read] ?? 'am'
      );
  });

  it('is not written in a check: the bundled definitions carry no member of the name', () => {
    expect(BUILTIN_SECURITY_CATALOGUE.checks).toHaveLength(BUNDLED_CHECKS);
    for (const check of BUILTIN_SECURITY_CATALOGUE.checks)
      expect(Object.hasOwn(check, 'component')).toBe(false);
  });

  it('is the one of the source even when a layer says another', () => {
    const result = author(
      layer([clientCheck({ component: 'idm' } as Partial<SecurityCheck>)])
    );
    expect(result.problems).toEqual([]);
    const check = result.checks.find((item) => item.id === 'xx.probe');
    expect(check.read).toBe('oauth2-clients');
    expect(check.component).toBe('am');
  });
});

describe('regular expressions of a layer', () => {
  const catastrophic = [
    '(a+)+$',
    '(a|aa)+$',
    '(a*)*b',
    '^(([a-z])+.)+[A-Z]([a-z])+$',
  ];

  const withRegexIn = {
    'anyMatches value': (pattern: string) =>
      clientCheck({
        evaluate: {
          type: 'each',
          where: {
            path: 'coreOAuth2ClientConfig.scopes',
            op: 'anyMatches',
            value: pattern,
          },
        },
      }),
    'evidence matching': (pattern: string) =>
      clientCheck({
        evidence: [
          {
            name: 'scopes',
            path: 'coreOAuth2ClientConfig.scopes',
            matching: pattern,
          },
        ],
      }),
    'remove-values matching': (pattern: string) =>
      clientCheck({
        mitigation: [
          {
            ...clientCheck().mitigation[0],
            script: [
              {
                op: 'remove-values',
                path: 'coreOAuth2ClientConfig.scopes',
                matching: pattern,
              },
            ],
          },
        ],
      }),
  };

  for (const [where, build] of Object.entries(withRegexIn)) {
    it.each(catastrophic)(
      `refuses %s in ${where} as a problem of the check, at load`,
      (pattern) => {
        const runtimeResult = runtime(layer([build(pattern)]));
        expect(loadedIds(runtimeResult)).not.toContain('xx.probe');
        expect(runtimeResult.notLoaded).toEqual([
          expect.objectContaining({
            id: 'xx.probe',
            scope: 'check',
            reason: expect.stringMatching(
              /^invalid definition: .*repeated group/
            ),
          }),
        ]);
        expect(author(layer([build(pattern)])).problems.join('\n')).toMatch(
          /xx\.probe: .*repeated group/
        );
      }
    );
  }

  const sequences = [
    '(a|a)'.repeat(10) + 'b',
    '(a|a)(a|a)(a|a)(a|a)(a|a)a*c',
    '(?:a|aa)(?:a|aa)(?:a|aa)(?:a|aa)b',
  ];
  for (const [where, build] of Object.entries(withRegexIn)) {
    it.each(sequences)(
      `refuses the alternation sequence %s in ${where} at load, in a scan and in validate`,
      async (pattern) => {
        const document = layer([build(pattern)]);
        const result = runtime(document);
        expect(loadedIds(result)).not.toContain('xx.probe');
        expect(result.notLoaded).toEqual([
          expect.objectContaining({
            id: 'xx.probe',
            reason: expect.stringMatching(
              /^invalid definition: .*too many (alternations|bounded)/
            ),
          }),
        ]);
        expect(author(document).problems.join('\n')).toMatch(
          /xx\.probe: .*too many (alternations|bounded)/
        );
        const report = await scanSecurity({
          state,
          realm: 'alpha',
          versions,
          layers: [document],
          readSource: () => [
            {
              _id: 'c1',
              coreOAuth2ClientConfig: { scopes: ['a'.repeat(4096)] },
            },
          ],
          checks: ['xx.probe'],
          strictCatalogue: true,
        });
        expect(report.catalogue.notLoaded.map((entry) => entry.id)).toEqual([
          'xx.probe',
        ]);
        expect(report.exitCode).toBe(2);
      }
    );
  }

  it('loads the pattern of a plain scheme check', () => {
    const result = runtime(
      layer([withRegexIn['anyMatches value']('^(?:http|https)://[^/]+$')])
    );
    expect(loadedIds(result)).toContain('xx.probe');
    expect(result.notLoaded).toEqual([]);
  });

  it('says so in validate and reports the check as not loaded in a scan', async () => {
    const document = layer([withRegexIn['anyMatches value']('(a+)+$')]);
    const validation = await validateChecks({
      state,
      versions,
      layers: [document],
    });
    expect(validation.ok).toBe(false);
    expect(validation.problems.join('\n')).toMatch(/repeated group/);
    const report = await scanSecurity({
      state,
      realm: 'alpha',
      versions,
      layers: [document],
      readSource: (source) =>
        source === 'oauth2-clients'
          ? [
              {
                _id: 'c1',
                coreOAuth2ClientConfig: {
                  scopes: [`${'a'.repeat(26)}!`],
                },
              },
            ]
          : {},
      checks: ['xx.probe'],
      strictCatalogue: true,
    });
    expect(report.catalogue.notLoaded.map((entry) => entry.id)).toEqual([
      'xx.probe',
    ]);
    expect(report.coverage.checksNotLoaded).toBe(1);
    expect(report.exitCode).toBe(2);
  });

  it('refuses a pattern from the policy at run time, and names the check', async () => {
    const report = await scanSecurity({
      state,
      realm: 'alpha',
      versions,
      policy: { xx: { rx: '(a+)+$' } },
      layers: [
        layer([
          clientCheck({
            evaluate: {
              type: 'each',
              where: {
                path: 'coreOAuth2ClientConfig.scopes',
                op: 'anyMatches',
                value: '${policy.xx.rx}',
              },
            },
          }),
        ]),
      ],
      readSource: () => [
        { _id: 'c1', coreOAuth2ClientConfig: { scopes: ['aaaa!'] } },
      ],
      checks: ['xx.probe'],
    });
    expect(report.exitCode).toBe(2);
    expect(report.coverage.sourcesUnreadable).toEqual([
      {
        source: 'oauth2-clients',
        check: 'xx.probe',
        error: expect.stringMatching(/^check xx\.probe: .*repeated group/),
      },
    ]);
  });
});

describe('paths and templates of a mitigation script', () => {
  const leakingScripts: Record<string, SecurityScriptStep[]> = {
    'set path': [{ op: 'set', path: 'passwordAttribute', to: 'x' }],
    'remove-values path': [
      { op: 'remove-values', path: 'passwordAttribute', values: ['x'] },
    ],
    'add-element target': [
      { op: 'add-element', to: 'passwordAttribute', value: 'x' },
    ],
    'set-in-element list': [
      {
        op: 'set-in-element',
        from: 'passwordAttribute',
        where: { path: 'type', op: 'eq', value: 'x' },
        path: 'enabled',
        to: true,
      },
    ],
    'set-in-element path': [
      {
        op: 'set-in-element',
        from: 'validator',
        where: { path: 'type', op: 'eq', value: 'x' },
        path: 'secretField',
        to: true,
      },
    ],
    'set-in-element where': [
      {
        op: 'set-in-element',
        from: 'validator',
        where: { path: 'secretField', op: 'eq', value: 'x' },
        path: 'enabled',
        to: true,
      },
    ],
    'foreach in': [
      {
        op: 'foreach',
        in: 'passwordAttribute',
        as: 'item',
        do: [{ op: 'add-element', to: 'validator', value: 'x' }],
      },
    ],
    'foreach template field': [
      {
        op: 'foreach',
        in: 'validator',
        as: 'item',
        do: [{ op: 'set', path: 'validator', to: '${item.secretField}' }],
      },
    ],
    'foreach template inside text': [
      {
        op: 'foreach',
        in: 'validator',
        as: 'item',
        do: [
          { op: 'set', path: 'validator', to: 'prefix ${item.secretField}' },
        ],
      },
    ],
    'foreach template inside an object': [
      {
        op: 'foreach',
        in: 'validator',
        as: 'item',
        do: [
          {
            op: 'add-element',
            to: 'validator',
            value: { leak: '${item.secretField}' },
          },
        ],
      },
    ],
    'foreach where': [
      {
        op: 'foreach',
        in: 'validator',
        as: 'item',
        where: { path: 'secretField', op: 'present' },
        do: [{ op: 'add-element', to: 'validator', value: 'x' }],
      },
    ],
    'assert path': [
      addDictionary,
      { op: 'assert', that: { path: 'passwordAttribute', op: 'present' } },
    ],
    'when path': [
      {
        op: 'set',
        path: 'validator',
        to: 'x',
        when: { path: 'passwordAttribute', op: 'present' },
      },
    ],
  };

  it.each(Object.keys(leakingScripts))(
    'refuses a script whose %s is not on the evidence allow-list',
    (name) => {
      const check = passwordCheck(leakingScripts[name]);
      const result = runtime(layer([check]));
      expect(loadedIds(result)).not.toContain('xx.pw');
      expect(result.notLoaded).toEqual([
        expect.objectContaining({
          id: 'xx.pw',
          reason: expect.stringMatching(
            /^invalid definition: .*not registered as safe/
          ),
        }),
      ]);
      expect(author(layer([check])).problems.join('\n')).toMatch(
        /xx\.pw: .*not registered as safe/
      );
    }
  );

  it('never copies a secret into a report: the layer is not loaded', async () => {
    const data = {
      passwordAttribute: CANARY,
      validator: [{ type: 'x', secretField: CANARY }],
    };
    for (const name of Object.keys(leakingScripts)) {
      const report = await scanSecurity({
        state,
        realm: 'alpha',
        versions,
        layers: [layer([passwordCheck(leakingScripts[name])])],
        readSource: () => structuredClone(data),
        checks: ['xx.pw'],
      });
      expect(JSON.stringify(report)).not.toContain(CANARY);
      expect(report.findings).toEqual([]);
      expect(report.catalogue.notLoaded.map((entry) => entry.id)).toEqual([
        'xx.pw',
      ]);
    }
  });

  it('accepts element-relative paths and templates that are allow-listed', () => {
    const script: SecurityScriptStep[] = [
      {
        op: 'foreach',
        in: 'validator',
        as: 'item',
        where: { path: 'type', op: 'eq', value: 'length-based' },
        do: [
          {
            op: 'add-element',
            to: 'validator',
            value: { type: '${item.type}', enabled: '${item.enabled}' },
          },
        ],
      },
      {
        op: 'set-in-element',
        from: 'validator',
        where: { path: 'type', op: 'eq', value: 'dictionary' },
        path: 'enabled',
        to: true,
      },
    ];
    expect(author(layer([passwordCheck(script)])).problems).toEqual([]);
  });

  it('refuses unknown template variables and unsafe foreach names', () => {
    const unknown = passwordCheck([
      { op: 'add-element', to: 'validator', value: 'x' },
      { op: 'set', path: 'validator', to: '${constructor.constructor}' },
    ]);
    expect(author(layer([unknown])).problems.join('\n')).toMatch(
      /unknown template variable constructor/
    );
    for (const name of ['__proto__', 'policy', 'param', 'a1', '']) {
      const check = passwordCheck([
        {
          op: 'foreach',
          in: 'validator',
          as: name,
          do: [{ op: 'add-element', to: 'validator', value: 'x' }],
        },
      ]);
      expect(author(layer([check])).problems.join('\n')).toMatch(
        /foreach (name|needs)/
      );
    }
  });

  it('refuses an undeclared parameter in a nested value', () => {
    const check = passwordCheck([
      {
        op: 'add-element',
        to: 'validator',
        value: { type: 'dictionary', length: '${param.missing}' },
      },
    ]);
    expect(author(layer([check])).problems.join('\n')).toMatch(
      /undeclared parameter missing/
    );
  });

  it('refuses a template that names no field of a foreach item', () => {
    const check = passwordCheck([
      {
        op: 'foreach',
        in: 'validator',
        as: 'item',
        do: [{ op: 'set', path: 'validator', to: '${item}' }],
      },
    ]);
    expect(author(layer([check])).problems.join('\n')).toMatch(
      /must name a field/
    );
  });

  it('refuses prototype segments and the whole object as write paths', () => {
    for (const path of [
      '__proto__.polluted',
      'prototype',
      'a.constructor',
      '.',
    ]) {
      const check = passwordCheck([{ op: 'set', path, to: 'x' }]);
      expect(author(layer([check])).problems.join('\n')).toMatch(
        /forbidden segment|whole-object|not registered/
      );
    }
    const direct = validateSecurityCheck(
      passwordCheck([{ op: 'set', path: 'prototype', to: 'x' }])
    );
    expect(direct.join('\n')).toMatch(/forbidden segment/);
    const root = validateSecurityCheck(
      passwordCheck([{ op: 'set', path: '.', to: 'x' }])
    );
    expect(root.join('\n')).toMatch(/whole-object paths are not allowed/);
  });
});

describe('the length of the texts of a check', () => {
  const withValues = (values: unknown[]) =>
    clientCheck({
      mitigation: [
        {
          ...clientCheck().mitigation[0],
          script: [
            {
              op: 'remove-values',
              path: 'coreOAuth2ClientConfig.scopes',
              values,
            },
          ],
        },
      ],
    });

  it('refuses a long unclosed template at load without scanning it', () => {
    let result!: ReturnType<typeof author>;
    const ms = leastCpuMilliseconds(() => {
      result = author(layer([withValues(['${a.'.repeat(20000)])]));
    }, 1000);
    expect(result.problems.join('\n')).toMatch(
      /xx\.probe: script remove-values\.values: a text may have at most 1000 characters/
    );
    expect(result.checks.map((check) => check.id)).not.toContain('xx.probe');
    expect(ms).toBeLessThan(1000);
    const runtimeResult = runtime(layer([withValues(['${a.'.repeat(20000)])]));
    expect(runtimeResult.notLoaded).toEqual([
      expect.objectContaining({
        id: 'xx.probe',
        reason: expect.stringMatching(/at most 1000 characters/),
      }),
    ]);
  });

  it('accepts a text of 1000 characters and refuses one of 1001', () => {
    expect(author(layer([withValues(['x'.repeat(1000)])])).problems).toEqual(
      []
    );
    expect(
      author(layer([withValues(['x'.repeat(1001)])])).problems.join('\n')
    ).toMatch(/at most 1000 characters/);
    expect(
      author(layer([withValues([['y'.repeat(1001)]])])).problems.join('\n')
    ).toMatch(/at most 1000 characters/);
    expect(
      author(layer([withValues([{ key: 'y'.repeat(1001) }])])).problems.join(
        '\n'
      )
    ).toMatch(/at most 1000 characters/);
  });

  it('refuses a long text in a predicate value of the evaluation and of a script', () => {
    const long = 'z'.repeat(1001);
    const evaluation = clientCheck({
      evaluate: {
        type: 'each',
        where: {
          path: 'coreOAuth2ClientConfig.scopes',
          op: 'containsAny',
          value: [long],
        },
      },
    });
    expect(author(layer([evaluation])).problems.join('\n')).toMatch(
      /evaluate\.where: a text may have at most 1000 characters/
    );
    const guard = clientCheck({
      mitigation: [
        {
          ...clientCheck().mitigation[0],
          script: [
            {
              op: 'remove-values',
              path: 'coreOAuth2ClientConfig.scopes',
              values: ['admin'],
              when: {
                path: 'coreOAuth2ClientConfig.scopes',
                op: 'eq',
                value: long,
              },
            },
          ],
        },
      ],
    });
    expect(author(layer([guard])).problems.join('\n')).toMatch(
      /at most 1000 characters/
    );
  });

  it('refuses a long default of a parameter', () => {
    const check = clientCheck({
      mitigation: [
        {
          ...clientCheck().mitigation[0],
          params: { p: { type: 'string', default: 'p'.repeat(1001) } },
        },
      ],
    });
    expect(author(layer([check])).problems.join('\n')).toMatch(
      /parameter p: a text may have at most 1000 characters/
    );
  });
});

describe('customer layers cannot silently weaken the catalogue', () => {
  const disabling = layer([clientCheck()], {
    disable: ['authn.lockout-disabled'],
    override: { 'session.idle-timeout-long': { risk: 'info' } },
  });

  it('lists a disabled and an overridden bundled check', () => {
    const result = runtime(disabling);
    expect(result.disabled).toEqual([
      { id: 'authn.lockout-disabled', layer: 'cust' },
    ]);
    expect(result.overridden).toEqual([
      {
        id: 'session.idle-timeout-long',
        layer: 'cust',
        oldRisk: 'medium',
        newRisk: 'info',
      },
    ]);
    expect(loadedIds(result)).not.toContain('authn.lockout-disabled');
    expect(
      result.checks.find((check) => check.id === 'session.idle-timeout-long')
    ).toMatchObject({ risk: 'info', riskOverriddenBy: 'cust' });
    expect(
      result.checks.find((check) => check.id === 'session.max-time-long')
        ?.riskOverriddenBy
    ).toBeUndefined();
  });

  it('does not touch the bundled catalogue between loads', () => {
    runtime(disabling);
    const bundled = BUILTIN_SECURITY_CATALOGUE.checks.find(
      (check) => check.id === 'session.idle-timeout-long'
    );
    expect(bundled?.risk).toBe('medium');
    expect(bundled?.riskOverriddenBy).toBeUndefined();
  });

  it('shows the change in the scan report, its coverage and its findings', async () => {
    const report = await scanSecurity({
      state,
      realm: 'alpha',
      versions,
      layers: [disabling],
      checks: ['session.idle-timeout-long', 'authn.demo-key-alias'],
      readSource: (source) =>
        source === 'session-service'
          ? { maxIdleTime: 120 }
          : { security: { keyAlias: 'test' } },
    });
    expect(report.catalogue.disabled).toEqual([
      { id: 'authn.lockout-disabled', layer: 'cust' },
    ]);
    expect(report.catalogue.overridden).toEqual([
      expect.objectContaining({
        id: 'session.idle-timeout-long',
        oldRisk: 'medium',
        newRisk: 'info',
      }),
    ]);
    expect(report.coverage).toMatchObject({
      checksDisabled: 1,
      checksOverridden: 1,
    });
    const overridden = report.findings.find(
      (finding) => finding.check === 'session.idle-timeout-long'
    );
    expect(overridden).toMatchObject({
      risk: 'info',
      riskOverriddenBy: 'cust',
      origin: 'frodo',
    });
    expect(
      report.findings.find(
        (finding) => finding.check === 'authn.demo-key-alias'
      )?.riskOverriddenBy
    ).toBeUndefined();
  });

  it('shows disabled and overridden checks in checks.status and validate', async () => {
    const { statusChecks } = await import('./SecurityOps');
    const status = statusChecks({ state, versions, layers: [disabling] });
    expect(status.disabled).toHaveLength(1);
    expect(status.overridden).toHaveLength(1);
    const validation = await validateChecks({
      state,
      versions,
      layers: [disabling],
    });
    expect(validation.disabled).toHaveLength(1);
    expect(validation.overridden).toHaveLength(1);
  });

  it.each(['authn', 'session', 'oauth2', 'password', 'saml', 'secrets'])(
    'refuses the bundled namespace %s for a customer layer',
    (namespace) => {
      const check = clientCheck({ id: `${namespace}.mine` });
      const result = runtime(layer([check], { namespace }));
      expect(loadedIds(result)).not.toContain(`${namespace}.mine`);
      expect(result.problems.join('\n')).toMatch(
        /namespace "[a-z0-9]+" belongs to the bundled catalogue/
      );
      expect(result.layers).toHaveLength(1);
    }
  );

  it.each(['authn.custom', 'journey.session-not-gated'])(
    'refuses the namespace %s, which stands under a bundled one',
    (namespace) => {
      const check = clientCheck({ id: `${namespace}.mine` });
      const result = runtime(layer([check], { namespace }));
      expect(loadedIds(result)).not.toContain(`${namespace}.mine`);
      expect(result.problems.join('\n')).toContain(
        `the namespace "${namespace}" belongs to the bundled catalogue`
      );
      expect(result.layers).toHaveLength(1);
    }
  );

  it('accepts a dotted namespace whose first part is your own', () => {
    const check = clientCheck({ id: 'xx.authn.mine' });
    const result = runtime(layer([check], { namespace: 'xx.authn' }));
    expect(loadedIds(result)).toContain('xx.authn.mine');
    expect(result.problems).toEqual([]);
  });

  it('refuses a standalone check in a bundled namespace', () => {
    const result = loadSecurityCatalogue({
      layers: [clientCheck({ id: 'authn.mine' })],
      policy,
      versions,
    });
    expect(result.problems.join('\n')).toMatch(
      /belongs to the bundled catalogue/
    );
  });

  it('refuses to define an id again after a layer disabled it', () => {
    const first = layer([clientCheck()], { catalogue: 'first' });
    const second = layer([clientCheck({ risk: 'info' })], {
      catalogue: 'second',
      disable: ['xx.probe'],
    });
    const result = loadSecurityCatalogue({
      layers: [first, second],
      policy,
      versions,
    });
    expect(loadedIds(result).filter((id) => id === 'xx.probe')).toEqual([]);
    expect(result.notLoaded).toEqual([
      expect.objectContaining({
        id: 'xx.probe',
        layer: 'second',
        reason: expect.stringContaining('already defined by an earlier check'),
      }),
    ]);
  });

  it('refuses an id that an earlier layer defined, in any layer', () => {
    const result = loadSecurityCatalogue({
      layers: [
        layer([clientCheck()], { catalogue: 'first' }),
        layer([clientCheck()], { catalogue: 'second' }),
      ],
      policy,
      versions,
    });
    expect(loadedIds(result).filter((id) => id === 'xx.probe')).toHaveLength(1);
    expect(result.notLoaded[0]).toMatchObject({ layer: 'second' });
  });

  it('refuses a custom id outside the layer namespace', () => {
    const result = author(layer([clientCheck({ id: 'other.probe' })]));
    expect(result.problems.join('\n')).toMatch(
      /custom check ids must start with "xx\."/
    );
    expect(loadedIds(result)).not.toContain('other.probe');
  });

  it('lets an override change only the risk', () => {
    const result = author(
      layer([clientCheck()], {
        override: {
          'session.max-time-long': { risk: 'high', title: 'renamed' } as never,
        },
      })
    );
    expect(result.problems).toContain('cust: override may only change risk');
    expect(
      result.checks.find((check) => check.id === 'session.max-time-long')?.title
    ).not.toBe('renamed');
  });

  it('reports an unknown id in disable and override, and a bad risk', () => {
    const result = author(
      layer([clientCheck()], {
        disable: ['nope.one'],
        override: {
          'nope.two': { risk: 'low' },
          'session.max-time-long': { risk: 'bogus' as never },
        },
      })
    );
    expect(result.problems).toEqual(
      expect.arrayContaining([
        'cust: disable names unknown check nope.one',
        'cust: override names unknown check nope.two',
        'cust: override has invalid risk',
      ])
    );
    expect(result.overridden).toEqual([]);
  });
});

describe('a layer must be plain JSON data', () => {
  it('reports a circular layer as a problem and keeps the other layers', async () => {
    const circular = layer([clientCheck()]) as unknown as Record<
      string,
      unknown
    >;
    circular.self = circular;
    const other = layer([clientCheck({ id: 'yy.probe' })], {
      catalogue: 'other',
      namespace: 'yy',
    });
    const result = loadSecurityCatalogue({
      layers: [circular as unknown as SecurityCatalogueDocument, other],
      policy,
      versions,
    });
    expect(result.problems.join('\n')).toMatch(
      /cust: the layer is not plain JSON data/
    );
    expect(loadedIds(result)).toContain('yy.probe');
    expect(loadedIds(result)).not.toContain('xx.probe');
    const validation = await validateChecks({
      state,
      versions,
      layers: [circular as unknown as SecurityCatalogueDocument],
    });
    expect(validation.ok).toBe(false);
    expect(validation.problems.join('\n')).toMatch(/not plain JSON data/);
  });

  it('reports a layer with a BigInt as a problem, in a scan and in validate', async () => {
    const withBigInt = layer([
      clientCheck({ description: 10n } as unknown as Partial<SecurityCheck>),
    ]);
    const report = await scanSecurity({
      state,
      realm: 'alpha',
      versions,
      layers: [withBigInt],
      readSource: () => ({}),
      checks: ['authn.lockout-disabled'],
    });
    expect(report.catalogue.problems.join('\n')).toMatch(/not plain JSON data/);
    const validation = await validateChecks({
      state,
      versions,
      layers: [withBigInt],
    });
    expect(validation.ok).toBe(false);
  });
});

describe('a layer whose properties cannot be read', () => {
  const throwing = (property: string): SecurityCatalogueDocument => {
    const document = layer([clientCheck()]);
    Object.defineProperty(document, property, {
      enumerable: true,
      get() {
        throw new Error('getter boom');
      },
    });
    return document;
  };
  const revoked = (): SecurityCatalogueDocument => {
    const { proxy, revoke } = Proxy.revocable(layer([clientCheck()]), {});
    revoke();
    return proxy;
  };
  const cases: [string, () => SecurityCatalogueDocument][] = [
    ['a getter of the name that throws', () => throwing('catalogue')],
    ['a getter of the checks that throws', () => throwing('checks')],
    ['a getter of the namespace that throws', () => throwing('namespace')],
    ['a getter of the disable list that throws', () => throwing('disable')],
    ['a revoked proxy', revoked],
  ];
  const other = layer([clientCheck({ id: 'yy.probe' })], {
    catalogue: 'other',
    namespace: 'yy',
  });

  it.each(cases)(
    'turns %s into a problem of the layer and keeps the other layers',
    (_name, build) => {
      const result = loadSecurityCatalogue({
        layers: [build(), other],
        policy,
        versions,
      });
      expect(result.problems.join('\n')).toMatch(/not plain JSON data/);
      expect(loadedIds(result)).toContain('yy.probe');
      expect(loadedIds(result)).not.toContain('xx.probe');
    }
  );

  it.each(cases)(
    'does not throw in validate or in a scan with %s',
    async (_name, build) => {
      const validation = await validateChecks({
        state,
        versions,
        layers: [build()],
      });
      expect(validation.ok).toBe(false);
      expect(validation.problems.join('\n')).toMatch(/not plain JSON data/);
      const report = await scanSecurity({
        state,
        realm: 'alpha',
        versions,
        layers: [build(), other],
        readSource: () => ({}),
        checks: ['yy.probe'],
      });
      expect(report.catalogue.problems.join('\n')).toMatch(
        /not plain JSON data/
      );
    }
  );

  it('loads the copy of a layer, not what a second read of the layer returns', () => {
    const document = layer([clientCheck()]);
    let reads = 0;
    Object.defineProperty(document, 'checks', {
      enumerable: true,
      get() {
        reads += 1;
        return reads === 1
          ? [clientCheck()]
          : [clientCheck({ id: 'xx.second-read' })];
      },
    });
    const result = loadSecurityCatalogue({
      layers: [document],
      policy,
      versions,
    });
    expect(loadedIds(result)).toContain('xx.probe');
    expect(loadedIds(result)).not.toContain('xx.second-read');
    expect(reads).toBe(1);
  });

  it('hashes the content of the copy of a layer', () => {
    const first = layer([clientCheck()]);
    const second = layer([
      clientCheck({ title: 'Another title for the check' }),
    ]);
    const hashOf = (document: SecurityCatalogueDocument) =>
      runtime(document).layers[1].sha256;
    expect(hashOf(first)).toBe(
      createHash('sha256').update(JSON.stringify(first)).digest('hex')
    );
    expect(hashOf(first)).toBe(hashOf(layer([clientCheck()])));
    expect(hashOf(second)).not.toBe(hashOf(first));
  });

  it('names the layer by its position when its name cannot be read', () => {
    const result = loadSecurityCatalogue({
      layers: [throwing('catalogue')],
      policy,
      versions,
    });
    expect(result.problems).toEqual([
      expect.stringMatching(/^layer 1: the layer is not plain JSON data/),
    ]);
  });

  it('reads a function or a symbol as a layer that is not an object', () => {
    const result = loadSecurityCatalogue({
      layers: [(() => 1) as unknown as SecurityCatalogueDocument],
      policy,
      versions,
    });
    expect(result.problems).toEqual([
      'layer 1: catalogue layer is not an object',
    ]);
  });

  describe('a layer that has no JSON form and a property that throws', () => {
    const throwingFunction = (): SecurityCatalogueDocument => {
      const layerFunction = function () {
        return 1;
      };
      Object.defineProperty(layerFunction, 'checks', {
        get() {
          throw new Error('checks boom');
        },
      });
      return layerFunction as unknown as SecurityCatalogueDocument;
    };
    const throwingProxy = (): SecurityCatalogueDocument =>
      new Proxy(function () {}, {
        get(_target, key) {
          if (key === 'toJSON') return undefined;
          throw new Error(`proxy boom ${String(key)}`);
        },
      }) as unknown as SecurityCatalogueDocument;
    const kinds: [string, () => SecurityCatalogueDocument][] = [
      ['a function with a getter that throws', throwingFunction],
      ['a function-valued proxy that throws on every read', throwingProxy],
    ];

    it.each(kinds)(
      'reads %s as a layer that is not an object, in load, validate, scan and the list of declared checks',
      async (_name, build) => {
        const expected = ['layer 1: catalogue layer is not an object'];
        expect(
          loadSecurityCatalogue({ layers: [build()], policy, versions })
            .problems
        ).toEqual(expected);
        // the bundled checks only: nothing of the layer is read again
        expect(declaredSecurityChecks([build()])).toEqual(
          declaredSecurityChecks([])
        );
        const validation = await validateChecks({
          state,
          versions,
          layers: [build()],
        });
        expect(validation.ok).toBe(false);
        expect(validation.problems).toEqual(expected);
        // status lists no layer for it, and does not throw
        expect(
          statusChecks({ state, versions, layers: [build()] }).layers
        ).toEqual(statusChecks({ state, versions, layers: [] }).layers);
        const report = await scanSecurity({
          state,
          realm: 'alpha',
          versions,
          layers: [build(), other],
          readSource: () => ({}),
          checks: ['yy.probe'],
        });
        expect(report.catalogue.problems).toEqual(expected);
        await expect(
          scanSecurity({
            state,
            realm: 'alpha',
            versions,
            layers: [build()],
            readSource: () => ({}),
            families: ['XPR'],
          })
        ).rejects.toThrow(/Unknown security check or family: XPR/);
      }
    );
  });

  it('reads the checks a layer declares from a copy, so that a family of a throwing layer is unknown, not a crash', async () => {
    await expect(
      scanSecurity({
        state,
        realm: 'alpha',
        versions,
        layers: [throwing('checks')],
        readSource: () => ({}),
        families: ['XPR'],
      })
    ).rejects.toThrow(/Unknown security check or family: XPR/);
  });
});

describe('runtime versions', () => {
  it('defaults to the running library and accepts build metadata', () => {
    expect(resolveSecurityVersions().lib).toMatch(/^\d+\.\d+\.\d+/);
    expect(resolveSecurityVersions({ lib: '5.0.0+build.7' })).toEqual({
      lib: '5.0.0+build.7',
    });
    expect(
      resolveSecurityVersions({ lib: '5.0.0-71', cli: undefined })
    ).toEqual({
      lib: '5.0.0-71',
    });
    const loaded = loadSecurityCatalogue({ versions: { lib: '5.0.0+build' } });
    expect(loaded.notLoaded).toEqual([]);
    expect(loaded.checks).toHaveLength(BUNDLED_CHECKS);
  });

  it.each([
    [{ cli: '1.0.0' }, /need the frodo-lib version in lib/],
    [{ lib: 'x.y' }, /frodo-lib version "x\.y" is not a semantic version/],
    [{ lib: 5 }, /is not a semantic version/],
    [{ lib: '5.0.0', cli: 'nope' }, /frodo-cli version "nope"/],
    [{}, /need the frodo-lib version in lib/],
  ])('refuses the versions %j with one clear error', (given, message) => {
    for (const run of [
      () => resolveSecurityVersions(given as never),
      () => loadSecurityCatalogue({ versions: given as never }),
    ]) {
      expect(run).toThrow(FrodoError);
      expect(run).toThrow(message);
    }
  });

  it('does not load a check that needs frodo-cli when no cli version is supplied', () => {
    const needsCli = clientCheck({ requires: { lib: BASELINE, cli: '5.0.0' } });
    const without = loadSecurityCatalogue({
      layers: [layer([needsCli])],
      policy,
      versions,
    });
    expect(loadedIds(without)).not.toContain('xx.probe');
    expect(without.notLoaded).toEqual([
      expect.objectContaining({
        id: 'xx.probe',
        need: 'frodo-cli >= 5.0.0',
        reason: expect.stringContaining('no frodo-cli version was supplied'),
      }),
    ]);
    const old = loadSecurityCatalogue({
      layers: [layer([needsCli])],
      policy,
      versions: { lib: NEWEST_VERSION, cli: '4.9.9' },
    });
    expect(old.notLoaded[0]).toMatchObject({
      have: 'frodo-cli 4.9.9',
      reason: 'needs frodo-cli >= 5.0.0',
    });
    const enough = loadSecurityCatalogue({
      layers: [layer([needsCli])],
      policy,
      versions: { lib: NEWEST_VERSION, cli: '5.0.0' },
    });
    expect(loadedIds(enough)).toContain('xx.probe');
  });

  it('degrades a mitigation that needs a newer frodo-cli to its manual plan', () => {
    const check = clientCheck({
      mitigation: [
        {
          ...clientCheck().mitigation[0],
          requires: { lib: BASELINE, cli: '9.0.0' },
        },
      ],
    });
    const result = loadSecurityCatalogue({
      layers: [layer([check])],
      policy,
      versions: { lib: NEWEST_VERSION, cli: '5.0.0' },
    });
    const loaded = result.checks.find((entry) => entry.id === 'xx.probe');
    expect(securityMitigationEntriesOf(loaded)[0].strategy).toBe('manual');
    expect(securityMitigationEntriesOf(loaded)[0].degraded).toMatchObject({
      need: 'frodo-cli >= 9.0.0',
    });
    expect(result.notLoaded[0]).toMatchObject({ scope: 'mitigation' });
  });

  /** The capabilities that came after the baseline, with the library version that first ships each (the version of `features.schedule` is a placeholder until the release that carries it is cut). */
  const LATER: Record<string, string> = {
    'sources.journeys': '5.0.0-72',
    'sources.idm-access': '5.0.0-78',
    // the dates of a check, and the profiles that hold them
    'features.schedule': '5.0.0-98',
    'sources.env-certificates': '5.0.0-98',
    'sources.oauth2-jwks': '5.0.0-98',
    'sources.saml-entities': '5.0.0-98',
    'sources.secret-mappings': '5.0.0-98',
    'sources.secret-mapping-targets': '5.0.0-98',
  };

  it('states for each capability the library version that first ships it', () => {
    const stated: Record<string, string> = {};
    for (const [group, entries] of Object.entries(SECURITY_CAPABILITIES))
      if (typeof entries === 'object')
        for (const [name, version] of Object.entries(
          entries as Record<string, string>
        ))
          stated[`${group}.${name}`] = version;
    // every capability is at the baseline, the first release with the catalogue, unless it is listed as later
    const expected = Object.fromEntries(
      Object.keys(stated).map((key) => [key, LATER[key] ?? BASELINE])
    );
    expect(stated).toEqual(expected);
    expect(Object.keys(LATER).every((key) => key in stated)).toBe(true);
  });

  it('asks of each bundled check the highest version of the capabilities it uses', () => {
    for (const check of BUILTIN_SECURITY_CATALOGUE.checks)
      expect([check.id, check.requires.lib]).toEqual([
        check.id,
        derivedSecurityMinimum(check).check,
      ]);
  });
});

describe('author validation runs the fixtures against the evaluator', () => {
  it('fails a fixture whose data a check cannot read, and says why', async () => {
    const check = passwordCheck([addDictionary], {
      tests: [
        { name: 'a finding', data: { validator: [] }, expect: 'finding' },
        { name: 'broken data', data: { validator: 'oops' }, expect: 'none' },
      ],
    });
    const result = await validateChecks({
      state,
      versions,
      layers: [layer([check])],
    });
    expect(result.ok).toBe(false);
    const broken = result.testResults.find(
      (entry) => entry.name === 'broken data'
    );
    expect(broken).toMatchObject({
      ok: false,
      detail: 'check xx.pw: The value at "validator" is not a list',
    });
    expect(
      result.testResults.find((entry) => entry.name === 'a finding')?.ok
    ).toBe(true);
  });

  it('lists a policy value of the wrong type in the problems', async () => {
    const result = await validateChecks({
      state,
      versions,
      policy: { password: { minLength: 'twelve' } },
    });
    expect(result.ok).toBe(false);
    expect(result.problems.join('\n')).toContain(
      'policy password.minLength must be a number'
    );
  });
});
