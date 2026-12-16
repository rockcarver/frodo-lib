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
import { loadSecurityCatalogue } from './Catalogue';
import {
  planMitigation,
  scanSecurity,
  validateChecks,
  type ScanSecurityOptions,
} from './SecurityOps';
import type { SecuritySourceName } from './SecurityTypes';

const versions = { lib: NEWEST_VERSION };
const state = StateImpl({
  deploymentType: 'cloud',
  host: 'https://example.invalid/am',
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
  return JSON.stringify({
    loaded,
    validation,
    findings: report.findings,
    coverage: report.coverage,
    plans,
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
  'allowAutomatic',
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
        mitigation: { strategy: 'manual' },
      },
      layerAnswers
    );
    expect(polluted).toBe(cleanLayers);
  });
});
