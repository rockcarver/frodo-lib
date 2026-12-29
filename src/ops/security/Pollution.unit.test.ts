/**
 * Run tests
 *
 *        npm run test:only Pollution.unit
 *
 * What the catalogue, the evaluator and the mitigation plan answer when a
 * program in the same process has put a member on `Object.prototype`: the same
 * as without it. Every place that asked `'name' in object` of an object that
 * the library built, or read a member that the object may lack, is a place
 * where such a member could change an answer, so each of those names meets
 * every kind of value that a pollution can set. No tenant, no recording.
 */
import StateImpl from '../../shared/State';
import { NEWEST_VERSION } from '../../test/utils/SecurityCatalogueKit';
import {
  authenticationSettings,
  withPollutedPrototype,
} from '../../test/utils/SecurityLoopbackKit';
import { loadSecurityCatalogue, SECURITY_CAPABILITIES } from './Catalogue';
import { resolveSecurityParameters, securitySetPath } from './Evaluate';
import {
  planMitigation,
  scanSecurity,
  validateChecks,
  type ScanSecurityOptions,
} from './SecurityOps';
import type { SecurityCheck, SecuritySourceName } from './SecurityTypes';

const versions = { lib: NEWEST_VERSION };
const state = StateImpl({
  deploymentType: 'cloud',
  host: 'https://example.invalid/am',
});
const rootState = StateImpl({
  deploymentType: 'cloud',
  host: 'https://example.invalid/am',
  realm: '/',
});
const TREE_COOKIE = 'authn.tree-cookie-not-httponly';

const readSource: ScanSecurityOptions['readSource'] = (
  source: SecuritySourceName
) =>
  source === 'authn-settings'
    ? structuredClone(authenticationSettings(false))
    : {};

/** Everything that the loader, the evaluator and the plan answer for the bundled catalogue. */
const answers = async (): Promise<string> => {
  const loaded = loadSecurityCatalogue({ versions, mode: 'author' });
  const validation = await validateChecks({ state, versions });
  const report = await scanSecurity({
    state,
    realm: 'alpha',
    versions,
    readSource,
    checks: [TREE_COOKIE],
  });
  const plans = await planMitigation({
    state,
    realm: 'alpha',
    versions,
    readSource,
    findings: report.findings,
  });
  // the families that a layer declares are the ones that a filter may name
  const family = await scanSecurity({
    state,
    realm: 'alpha',
    versions,
    readSource,
    checks: undefined,
    families: ['ATH'],
  });
  // a source that the deployment refuses, and one that fails for another reason
  const refused = await scanSecurity({
    state: rootState,
    realm: '/',
    versions,
    readSource: () => {
      throw Object.assign(new Error('refused'), { response: { status: 403 } });
    },
    checks: [TREE_COOKIE],
  });
  const failed = await scanSecurity({
    state: rootState,
    realm: '/',
    versions,
    readSource: () => {
      throw new Error('not a refusal');
    },
    checks: [TREE_COOKIE],
  });
  return JSON.stringify({
    loaded,
    validation,
    findings: report.findings,
    coverage: report.coverage,
    plans,
    family: family.findings,
    refused: [refused.notApplicable, refused.unreadable],
    failed: [failed.notApplicable, failed.unreadable],
  });
};

/** Layers that are not usable, whose load says what is wrong with each. */
const unusableLayers = () => [
  { schema: 1, catalogue: 'xa', namespace: 'xa' },
  { schema: 1, catalogue: 'xb', namespace: 'xb', checks: 'not a list' },
  { id: 'xc.partial' },
  5,
  null,
  [],
  { schema: 1, namespace: 'xd', checks: [5, null] },
];

/** What a load of the layers answers, and what scanning for the checks of it. */
const layerAnswers = async (): Promise<string> => {
  const loaded = loadSecurityCatalogue({
    layers: unusableLayers() as never,
    versions,
    mode: 'author',
  });
  const validation = await validateChecks({
    state,
    versions,
    layers: unusableLayers() as never,
  });
  return JSON.stringify({ loaded, validation });
};

/** What a pollution can set: every kind of value that a program could put on the prototype. */
const VALUES: [string, unknown][] = [
  ['false', false],
  ['zero', 0],
  ['an empty text', ''],
  ['null', null],
  ['true', true],
  ['a text', 'POLLUTED'],
  ['an object', { POLLUTED: true }],
  ['a list', ['POLLUTED']],
];

/** Every name that the code that decides a write asked of an object that it built, with `in` or a plain read. */
const NAMES = [
  // the answers of the evaluator and of the checks of the writer
  'failure',
  'document',
  'matching',
  'notApplicable',
  'httpStatus',
  'response',
  'originalErrors',
  'value',
  'reason',
  'simulation',
  'check',
  'data',
  'params',
  'plan',
  // a plan and a journal entry
  'status',
  'report',
  'writes',
  'subject',
  'fingerprint',
  'writesDigest',
  'reversible',
  'preconditions',
  'origin',
  'strategy',
  'script',
  // a check and a layer
  'id',
  'evaluate',
  'mitigation',
  'checks',
  'catalogue',
  'namespace',
  'allowMitigations',
  'allowCustomMitigations',
  // the former names, and the mode of a load, which assumes the opt-in of a run
  'allowAutomatic',
  'allowCustomAutomatic',
  'mode',
];

describe('a polluted Object.prototype changes no answer of the catalogue, the evaluator or the plan', () => {
  let clean: string;
  let cleanLayers: string;
  beforeAll(async () => {
    clean = await answers();
    cleanLayers = await layerAnswers();
  });

  it('has something to compare: a finding with a plan that is ready, and layers that are not loaded', () => {
    const parsed = JSON.parse(clean);
    expect(parsed.findings).toHaveLength(1);
    expect(parsed.plans[0].status).toBe('ready');
    expect(parsed.validation.ok).toBe(true);
    const layers = JSON.parse(cleanLayers);
    expect(layers.loaded.problems.length).toBeGreaterThan(4);
    expect(layers.validation.ok).toBe(false);
  });

  it.each(NAMES)(
    'is the same answer for the bundled catalogue when the prototype has the member %s, whatever its value',
    async (name) => {
      for (const [what, value] of VALUES) {
        const polluted = await withPollutedPrototype(
          { [name]: value },
          answers
        );
        // the label names the case that differs
        expect([name, what, polluted === clean]).toEqual([name, what, true]);
      }
    }
  );

  it.each(['failure', 'document', 'id', 'evaluate', 'mitigation', 'matching'])(
    'is the same answer for layers that are not usable when the prototype has the member %s, whatever its value',
    async (name) => {
      for (const [what, value] of VALUES) {
        const polluted = await withPollutedPrototype(
          { [name]: value },
          layerAnswers
        );
        expect([name, what, polluted === cleanLayers]).toEqual([
          name,
          what,
          true,
        ]);
      }
    }
  );

  it('does not take a layer that has no checks for a check of its own, however many members of a check the prototype has together', async () => {
    const polluted = await withPollutedPrototype(
      {
        id: 'xz.pollution',
        evaluate: { type: 'property' },
        mitigation: [{ level: 1, strategy: 'manual' }],
      },
      layerAnswers
    );
    expect(polluted).toBe(cleanLayers);
  });
});

describe('what the evaluator and the loader read of a definition that lacks a member', () => {
  /** A valid check of a customer layer, with no `params` and a step that has no `matching`. */
  const customCheck = (): SecurityCheck =>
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
      requires: { lib: SECURITY_CAPABILITIES.baseline },
      tests: [
        {
          name: 'admin scope is a finding',
          data: [
            { _id: 'c1', coreOAuth2ClientConfig: { scopes: ['admin', 'a'] } },
          ],
          expect: 'finding',
        },
      ],
    }) as SecurityCheck;
  const customLoad = () =>
    JSON.stringify(
      loadSecurityCatalogue({
        layers: [
          {
            schema: 1,
            catalogue: 'xx-layer',
            namespace: 'xx',
            allowMitigations: true,
            checks: [customCheck()],
          },
        ],
        versions,
        mode: 'author',
      })
    );

  it.each(['params', 'matching'])(
    'loads a check of a customer layer as it does without the member %s on the prototype, which the check does not have',
    async (name) => {
      const clean = customLoad();
      expect(JSON.parse(clean).problems).toEqual([]);
      for (const [what, value] of VALUES) {
        const polluted = await withPollutedPrototype(
          { [name]: value },
          async () => customLoad()
        );
        expect([name, what, polluted === clean]).toEqual([name, what, true]);
      }
    }
  );

  it('resolves the parameters of a mitigation that declares none to none, whatever a prototype says of them', async () => {
    const check = customCheck();
    expect(resolveSecurityParameters(check, {}, {})).toEqual({});
    for (const [what, value] of VALUES) {
      const polluted = await withPollutedPrototype(
        {
          params: { limit: { type: 'number', default: 5 } },
          [TREE_COOKIE]: { limit: 7 },
          limit: 9,
        },
        async () => resolveSecurityParameters(check, { [TREE_COOKIE]: {} }, {})
      );
      expect([what, polluted]).toEqual([what, {}]);
      void value;
    }
  });

  it('takes a value that the parameters of the caller give from the parameters, and none from a prototype', async () => {
    const check = {
      ...customCheck(),
      id: 'xx.param',
      mitigation: [
        {
          ...customCheck().mitigation[0],
          params: { limit: { type: 'number', default: 5, min: 1, max: 10 } },
        },
      ],
    } as SecurityCheck;
    expect(resolveSecurityParameters(check, {}, {})).toEqual({ limit: 5 });
    expect(
      resolveSecurityParameters(check, { 'xx.param': { limit: 7 } }, {})
    ).toEqual({ limit: 7 });
    const polluted = await withPollutedPrototype(
      { limit: 9, 'xx.param': { limit: 9 } },
      async () => resolveSecurityParameters(check, {}, {})
    );
    expect(polluted).toEqual({ limit: 5 });
  });

  it('sets a value in place of an object that holds a member value only through a prototype', async () => {
    const data = { a: { b: {} } };
    await withPollutedPrototype({ value: { POLLUTED: true } }, async () =>
      securitySetPath(data, 'a.b', 5)
    );
    expect(data).toEqual({ a: { b: 5 } });
    const wrapped = { a: { b: { value: 1 } } };
    securitySetPath(wrapped, 'a.b', 5);
    expect(wrapped).toEqual({ a: { b: { value: 5 } } });
  });
});
