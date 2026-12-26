/**
 * Run tests
 *
 *        npm run test:only -- src/ops/ConfigTypeRegistry.secretSteps
 *
 * The rule for secrets of a pull (core record 0032) through the pulls and splits that have a step of their own: every one says
 * what it wrote a variable for, a refusal costs the object and not the pull, and no text that is cut out into a file of its own
 * holds a secret. Some types are still `pending`: each test sets the rule of its type to `replace` and puts it back, so that
 * the step is proven before the type says it. Every value is made up, and `CANARY` is the value that must reach no file, no
 * finding and no error.
 */
import { sampleInput } from '../test/utils/ApplicationFileSetKit';
import { answer, newState, restoreAdapter } from '../test/utils/FileSetTestKit';
import {
  applicationsConfigType,
  splitApplicationsConfig,
} from './ApplicationOps';
import {
  cspConfigType,
  pullCspConfig,
  splitCspConfig,
} from './cloud/EnvContentSecurityPolicyOps';
import {
  cookieDomainsConfigType,
  pullCookieDomainsConfig,
} from './cloud/EnvCookieDomainsOps';
import {
  igaWorkflowsConfigType,
  splitIgaWorkflowsConfig,
} from './cloud/iga/IgaWorkflowOps';
import {
  splitTelemetryConfig,
  telemetryConfigType,
} from './cloud/TelemetryOps';
import {
  auditConfigType,
  emailProviderConfigType,
  pullAuditConfig,
  pullEmailProviderConfig,
  splitTermsAndConditionsConfig,
  termsAndConditionsConfigType,
} from './IdmConfigOps';
import { journeysConfigType, splitJourneys } from './JourneyOps';
import {
  serviceObjectsConfigType,
  splitServiceObjectsConfig,
} from './ManagedObjectOps';
import { type PullResult, type SecretRule } from './OpsTypes';
import { policySetsConfigType, splitPolicySetsConfig } from './PolicySetOps';
import { scriptsConfigType, splitScriptsConfig } from './ScriptOps';
import {
  corsConfigType,
  pullCorsConfig,
  servicesConfigType,
  splitServicesConfig,
} from './ServiceOps';

const CANARY = 'zion-canary-value';

const KEY = [
  '-----BEGIN PRIVATE KEY-----',
  'ZnJvZG8tbWFkZS11cC1rZXktbm90LWEtcmVhbC1vbmU',
  '-----END PRIVATE KEY-----',
].join('\n');

const changed: { type: { secrets: SecretRule }; secrets: SecretRule }[] = [];

/** Set the rule of a type to `replace` for one test. */
function replacing(...types: { secrets: SecretRule }[]): void {
  for (const type of types) {
    changed.push({ type, secrets: type.secrets });
    type.secrets = 'replace';
  }
}

afterEach(() => {
  while (changed.length > 0) {
    const { type, secrets } = changed.pop();
    type.secrets = secrets;
  }
  restoreAdapter();
});

const everything = (result: PullResult): string =>
  JSON.stringify([result.fileSet, result.findings]);

const contentOf = (result: PullResult, path: string | RegExp): string => {
  const file = result.fileSet.files.find((entry) =>
    typeof path === 'string' ? entry.path === path : path.test(entry.path)
  );
  if (!file) {
    throw new Error(
      `no file ${path}: ${result.fileSet.files.map((f) => f.path).join(', ')}`
    );
  }
  return file.content;
};

const kinds = (result: PullResult): string[] =>
  result.findings.map(({ kind, id }) => `${kind} ${id}`);

describe('every pull says what the rule for secrets wrote a variable for', () => {
  test('a journey: its nodes, and one variable for a node that two journeys hold', () => {
    replacing(journeysConfigType);
    const node = {
      _id: 'n1',
      _type: { _id: 'ZionNode' },
      password: CANARY,
    };
    const tree = (id: string) => ({
      tree: { _id: id, nodes: { n1: { displayName: 'Zion' } } },
      nodes: { n1: node },
      innerNodes: {},
    });

    const result = splitJourneys({
      journeys: { alpha: { one: tree('one'), two: tree('two') } },
    });

    const nodes = result.fileSet.files.filter(({ path }) =>
      path.includes('/nodes/')
    );
    expect(nodes).toHaveLength(2);
    expect(nodes[0].content).toBe(nodes[1].content);
    expect(nodes[0].content).toContain('"${JOURNEYS_ALPHA_N1_PASSWORD}"');
    expect(
      result.findings
        .filter(({ message }) => message.includes('is not written'))
        .map(({ kind, id }) => `${kind} ${id}`)
    ).toEqual(['notice alpha/one', 'notice alpha/two']);
    expect(everything(result)).not.toContain(CANARY);
  });

  test('a journey with a node that cannot be written costs that journey alone', () => {
    replacing(journeysConfigType);
    const tree = (id: string, value: unknown) => ({
      tree: { _id: id, nodes: { [`n-${id}`]: { displayName: 'Zion' } } },
      nodes: {
        [`n-${id}`]: {
          _id: `n-${id}`,
          _type: { _id: 'ZionNode' },
          password: value,
        },
      },
      innerNodes: {},
    });

    const result = splitJourneys({
      journeys: { alpha: { one: tree('one', 1234), two: tree('two', null) } },
    });

    expect(kinds(result)).toEqual(
      expect.arrayContaining(['refused alpha/one'])
    );
    expect(result.fileSet.files.every(({ path }) => path.includes('two'))).toBe(
      true
    );
  });

  test('a service and its next descendents', () => {
    replacing(servicesConfigType);

    const result = splitServicesConfig({
      services: {
        alpha: [
          {
            _id: '',
            _type: { _id: 'zionService' },
            secret: CANARY,
            nextDescendents: [{ _id: 'one', clientSecret: CANARY }],
          },
        ],
      },
    });

    expect(kinds(result)).toEqual([
      'notice alpha/zionService',
      'notice alpha/zionService/one',
    ]);
    expect(
      contentOf(result, 'realms/alpha/services/zionService.json')
    ).toContain('${SERVICES_ALPHA_');
    expect(result.fileSet.ownedFolders).toEqual(['realms/alpha/services']);
    expect(everything(result)).not.toContain(CANARY);
  });

  test('the service objects, and a refusal costs the one object', () => {
    replacing(serviceObjectsConfigType);

    const result = splitServiceObjectsConfig({
      reads: [
        {
          type: 'alpha_user',
          searchValue: 'one',
          answer: { result: [{ _id: 'one', password: CANARY }] },
        },
        {
          type: 'alpha_user',
          searchValue: 'two',
          answer: { result: [{ _id: 'two', password: 12 }] },
        },
      ],
    });

    expect(result.fileSet.files).toHaveLength(1);
    expect(kinds(result)).toEqual([
      'notice alpha_user/one',
      'refused alpha_user/two',
    ]);
    expect(everything(result)).not.toContain(CANARY);
  });

  test('the telemetry exporters, for a secret that its own rule does not look for', () => {
    replacing(telemetryConfigType);

    const result = splitTelemetryConfig({
      telemetry: {
        otlp: [{ id: 'one', userpassword: CANARY }],
      },
    });

    expect(kinds(result)).toEqual(['notice otlp/one']);
    expect(result.fileSet.ownedFolders).toEqual(['telemetry/otlp']);
    expect(everything(result)).not.toContain(CANARY);
  });

  test('the policy sets, which keep their folders owned', () => {
    replacing(policySetsConfigType);

    const result = splitPolicySetsConfig({
      realms: [
        {
          realm: 'alpha',
          resourceTypes: [{ uuid: 'u1', name: 'zion', password: CANARY }],
          policySets: [],
          policies: [],
        },
      ],
    });

    expect(kinds(result)).toEqual(['notice alpha/resource-types/u1']);
    expect(result.fileSet.ownedFolders).toEqual([
      'realms/alpha/authorization/policy-sets',
      'realms/alpha/authorization/resource-types',
    ]);
    expect(everything(result)).not.toContain(CANARY);
  });

  test('the content security policies, and a refusal is a finding', async () => {
    replacing(cspConfigType);
    answer({ data: { password: CANARY } }, { data: {} });

    const state = () => newState({ scope: 'fr:idc:content-security-policy:*' });
    const said = await pullCspConfig({ state: state() });

    expect(kinds(said)).toEqual(['notice csp']);
    expect(everything(said)).not.toContain(CANARY);

    answer({ data: { password: 12 } }, { data: {} });
    const refused = await pullCspConfig({ state: state() });

    expect(kinds(refused)).toEqual(['refused csp']);
    expect(refused.fileSet.files).toEqual([]);
    expect(() =>
      splitCspConfig({
        enforced: { password: 12 } as never,
        'report-only': {} as never,
      })
    ).toThrow('a variable cannot stand for');
  });

  test('the cookie domains', async () => {
    replacing(cookieDomainsConfigType);
    answer({ data: { domains: ['example.com'], password: CANARY } });

    const result = await pullCookieDomainsConfig({
      state: newState({ scope: 'fr:idc:cookie-domain:*' }),
    });

    expect(kinds(result)).toEqual(['notice cookie-domains']);
    expect(everything(result)).not.toContain(CANARY);
  });

  test('the CORS configuration', async () => {
    replacing(corsConfigType);
    answer(
      { data: { _id: '', _type: { _id: 'CorsService' }, enabled: true } },
      { data: { result: [] } },
      {
        data: {
          _id: 'servletfilter/cors',
          initParams: { allowedOrigins: '*', password: CANARY },
        },
      }
    );

    const result = await pullCorsConfig({ state: newState() });

    expect(kinds(result)).toEqual(['notice CorsService']);
    expect(everything(result)).not.toContain(CANARY);
  });

  test('the audit and the e-mail provider, which are one object each', async () => {
    replacing(auditConfigType, emailProviderConfigType);
    answer(
      { data: { _id: 'audit', password: CANARY } },
      { data: { _id: 'external.email', password: CANARY } }
    );

    const audit = await pullAuditConfig({ state: newState() });
    const email = await pullEmailProviderConfig({ state: newState() });

    expect(kinds(audit)).toEqual(['notice audit']);
    expect(kinds(email)).toEqual(['notice external.email']);
    expect(everything(audit) + everything(email)).not.toContain(CANARY);
  });

  test('the applications: the record, the client and the mappings', () => {
    replacing(applicationsConfigType);
    const input = sampleInput();
    const [portal] = input.applications.alpha as unknown as Record<
      string,
      Record<string, unknown>
    >[];
    portal.record.password = CANARY;
    portal.client.clientSecret = CANARY;
    // the mappings of an application follow the rule of the connector mappings, and their notices are kept
    const hr = (
      input.applications.alpha as unknown as {
        record: { name: string };
        mappings?: { properties?: object[] }[];
      }[]
    ).find(({ record }) => record.name === 'Zion HR');
    hr.mappings[0].properties = [
      ...(hr.mappings[0].properties ?? []),
      { target: 'password', default: CANARY },
    ];

    const result = splitApplicationsConfig(input);

    expect(
      result.findings.filter(({ message }) => message.startsWith('mappings: '))
    ).toEqual([
      expect.objectContaining({ kind: 'notice', id: 'alpha/Zion HR' }),
    ]);

    expect(contentOf(result, /Zion Portal\/application\.json$/)).toContain(
      '${APPLICATIONS_ALPHA_'
    );
    expect(contentOf(result, /Zion Portal\/oauth2-client\.json$/)).toContain(
      '${APPLICATIONS_ALPHA_'
    );
    expect(
      result.findings.filter(({ message }) =>
        message.includes('APPLICATIONS_ALPHA_')
      )
    ).toHaveLength(2);
    expect(everything(result)).not.toContain(CANARY);
  });

  test('an application whose record cannot be written gets no file at all', () => {
    replacing(applicationsConfigType);
    const input = sampleInput();
    const [portal] = input.applications.alpha as unknown as Record<
      string,
      Record<string, unknown>
    >[];
    portal.record.password = 1234;

    const result = splitApplicationsConfig(input);

    expect(
      result.fileSet.files.filter(({ path }) => path.includes('Zion Portal'))
    ).toEqual([]);
    expect(kinds(result)).toContain('refused alpha/Zion Portal');
  });
});

describe('no text that is cut out into a file of its own holds a secret', () => {
  test.each([
    ['a private key', `var key = \`${KEY}\`;`],
    // the object holds the text as base64: only the text of the file shows the address
    ['an address with a password', "var u = 'http://zion:canary@example.com';"],
  ])('a script that holds %s gets no file', (_, text) => {
    replacing(scriptsConfigType);

    const result = splitScriptsConfig({
      scripts: {
        alpha: [
          {
            _id: 'one',
            name: 'one',
            context: 'LIBRARY',
            language: 'JAVASCRIPT',
            script: Buffer.from(text).toString('base64'),
          },
        ],
      },
    });

    expect(result.fileSet.files).toEqual([]);
    expect(kinds(result)).toEqual(['refused alpha/one']);
    expect(everything(result)).not.toContain('ZnJvZG8');
    expect(everything(result)).not.toContain('zion:canary');
  });

  test('an IGA workflow with a private key in the script of a step gets no file, and a header gets a variable', () => {
    replacing(igaWorkflowsConfigType);
    const workflow = (id: string, step: object) => ({
      id,
      name: id,
      mutable: true,
      status: 'published',
      steps: [step],
    });

    const result = splitIgaWorkflowsConfig({
      workflows: [
        workflow('keyed', {
          name: 'script',
          displayName: 'Script',
          type: 'scriptTask',
          scriptTask: { script: `var key = \`${KEY}\`;` },
        }),
        workflow('headed', {
          name: 'call',
          displayName: 'Call',
          type: 'httpTask',
          httpTask: { headers: { Authorization: `Bearer ${CANARY}` } },
        }),
      ],
    });

    expect(kinds(result)).toEqual(['notice headed', 'refused keyed']);
    expect(
      result.fileSet.files.every(({ path }) => path.includes('headed'))
    ).toBe(true);
    expect(everything(result)).not.toContain(CANARY);
    expect(everything(result)).not.toContain('ZnJvZG8');
  });

  test('the terms and conditions with a private key in a text get no file', () => {
    replacing(termsAndConditionsConfigType);

    const result = splitTermsAndConditionsConfig({
      _id: 'selfservice.terms',
      versions: [{ version: '1', termsTranslations: { en: `key ${KEY}` } }],
    } as never);

    expect(result.fileSet.files).toEqual([]);
    expect(result.findings.map(({ kind }) => kind)).toEqual(['refused']);
    expect(everything(result)).not.toContain('ZnJvZG8');
  });
});
