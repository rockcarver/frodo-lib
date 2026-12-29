/**
 * Run tests
 *
 *        npm run test:only MitigationLevels.refusal
 *
 * A check whose mitigation is a single object, as every check file was before
 * mitigations were lists, is refused. The refusal is final and the same on every
 * path that loads a check: the loader at run time (the check is not loaded and
 * says why), the author mode of a layer, the validation of a catalogue and a scan
 * that counts what was not loaded. The one problem is the sentence below and
 * nothing else is said of the mitigation of that check, whatever the object
 * holds. No tenant and no recording.
 */
import StateImpl from '../../shared/State';
import { CALLER_SECRET, revoked } from '../../test/utils/HostileOptions';
import { NEWEST_VERSION } from '../../test/utils/SecurityCatalogueKit';
import { checkOf, layerOf, levelsOf } from '../../test/utils/SecurityLevelsKit';
import {
  loadSecurityCatalogue,
  SECURITY_CAPABILITIES,
  validateSecurityCheck,
} from './Catalogue';
import policyJson from './catalogue/policy.defaults.json' with { type: 'json' };
import { scanSecurity, validateChecks } from './SecurityOps';
import type { SecurityCatalogueDocument, SecurityCheck } from './SecurityTypes';

/** The sentence, written out here and not taken from the code, so that a change of its words fails this file. */
const REFUSAL = 'mitigation must be a list';

const policy = policyJson as Record<string, unknown>;
const versions = { lib: NEWEST_VERSION };
const state = StateImpl({
  deploymentType: 'cloud',
  host: 'https://example.invalid/am',
  realm: 'alpha',
  frodoVersion: `${SECURITY_CAPABILITIES.baseline} (display)`,
});

/** What a check file held as its mitigation before levels: the block of one way to mitigate, with no level. */
const block = (): Record<string, unknown> => {
  const { level, ...rest } = levelsOf()[0];
  void level;
  return rest;
};

const THROWS = (): never => {
  throw new Error(CALLER_SECRET);
};

const forms: [string, () => unknown][] = [
  ['the block of a check file of before levels', block],
  ['the block with level 1', () => ({ ...block(), level: 1 })],
  [
    'the block with level 4 and the hard stop',
    () => ({ ...block(), level: 4, hardStop: true }),
  ],
  [
    'a block with a strategy that is none, no summary, a script that is not a list and a condition that is unknown',
    () => ({
      strategy: 'maybe',
      script: { op: 'set' },
      preconditions: [{ kind: 'nope', message: 'A person looks at it.' }],
      params: { p: { type: 'object' } },
      reversible: 'yes',
    }),
  ],
  ['an empty object', () => ({})],
  [
    'an object with a null prototype',
    () => Object.assign(Object.create(null), block()),
  ],
  ['an object that inherits the block', () => Object.create(block())],
  ['an object that looks like a list', () => ({ 0: levelsOf()[0], length: 1 })],
  [
    'an object that holds the list as a member',
    () => ({ entries: levelsOf() }),
  ],
  [
    'an object whose members throw when they are read',
    () =>
      Object.defineProperties(
        {},
        {
          strategy: { get: THROWS, enumerable: true },
          level: { get: THROWS, enumerable: true },
        }
      ),
  ],
  ['a revoked Proxy', () => revoked(block())],
  ['a Proxy of the block', () => new Proxy(block(), {})],
  ['a text', () => CALLER_SECRET],
  ['a number', () => 1],
  ['a function', () => () => levelsOf()],
];

/** The forms that the intake of a layer turns away as a whole, before any check of the layer is looked at: data that is not plain JSON, and a function. */
const TURNED_AWAY = new Set([
  'an object whose members throw when they are read',
  'a revoked Proxy',
  'a function',
]);
const plainForms = forms.filter(([label]) => !TURNED_AWAY.has(label));
const turnedAway = forms.filter(([label]) => TURNED_AWAY.has(label));

const problemsOf = (check: SecurityCheck) =>
  validateSecurityCheck(check, {
    custom: { allowMitigations: true },
    namespace: 'xx',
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
const single = (make: () => unknown) =>
  checkOf({ mitigation: make() as never });

describe('a check whose mitigation is a single object', () => {
  it.each(forms)(
    'raises the one problem, and nothing is said of its mitigation or of the value, for %s',
    (_label, make) => {
      const problems = problemsOf(single(make));
      expect(problems).toEqual([`xx.grant: ${REFUSAL}`]);
      expect(problems.join('')).not.toContain(CALLER_SECRET);
    }
  );

  it.each(plainForms)(
    'is not loaded at run time, with that problem as its reason, for %s',
    (_label, make) => {
      const loaded = runtime(layerOf([single(make)]));
      expect(loaded.checks.map((check) => check.id)).not.toContain('xx.grant');
      expect(loaded.notLoaded).toEqual([
        {
          id: 'xx.grant',
          scope: 'check',
          layer: 'cust',
          reason: `invalid definition: xx.grant: ${REFUSAL}`,
        },
      ]);
      expect(loaded.problems).toEqual([]);
      expect(JSON.stringify(loaded.notLoaded)).not.toContain(CALLER_SECRET);
    }
  );

  it.each(plainForms)(
    'is the one problem of the layer in author mode, for %s',
    (_label, make) => {
      const loaded = author(layerOf([single(make)]));
      expect(loaded.problems).toEqual([`cust: xx.grant: ${REFUSAL}`]);
      expect(loaded.checks.map((check) => check.id)).not.toContain('xx.grant');
      expect(JSON.stringify(loaded.problems)).not.toContain(CALLER_SECRET);
    }
  );

  it.each(turnedAway)(
    'is turned away with its layer, and never loaded or thrown, for %s',
    (_label, make) => {
      for (const load of [runtime, author]) {
        const loaded = load(layerOf([single(make)]));
        expect(loaded.checks.map((check) => check.id)).not.toContain(
          'xx.grant'
        );
        expect(loaded.problems.length + loaded.notLoaded.length).toBe(1);
      }
    }
  );

  it('is refused on its own: the check next to it in the layer is loaded, and a second one is a second problem', () => {
    const other = checkOf({
      id: 'xx.other',
      mitigation: [levelsOf()[0]] as never,
    });
    const second = checkOf({ id: 'xx.second', mitigation: block() as never });
    const loaded = author(layerOf([single(block), other, second]));
    expect(loaded.problems).toEqual([
      `cust: xx.grant: ${REFUSAL}`,
      `cust: xx.second: ${REFUSAL}`,
    ]);
    expect(
      loaded.checks
        .filter((check) => check.id.startsWith('xx.'))
        .map((c) => c.id)
    ).toEqual(['xx.other']);
  });

  it('is refused whatever the prototype of Object holds', () => {
    const polluted = Object.prototype as unknown as Record<string, unknown>;
    polluted.level = 1;
    polluted.mitigation = [levelsOf()[0]];
    polluted.hardStop = true;
    try {
      expect(problemsOf(single(block))).toEqual([`xx.grant: ${REFUSAL}`]);
      expect(author(layerOf([single(block)])).problems).toEqual([
        `cust: xx.grant: ${REFUSAL}`,
      ]);
    } finally {
      delete polluted.level;
      delete polluted.mitigation;
      delete polluted.hardStop;
    }
  });

  it('is made a list by putting the block in a list with level 1: nothing else changes', () => {
    const fixed = checkOf({ mitigation: [{ level: 1, ...block() }] as never });
    expect(problemsOf(fixed)).toEqual([]);
    const loaded = author(layerOf([fixed]));
    expect(loaded.problems).toEqual([]);
    expect(loaded.checks.map((check) => check.id)).toContain('xx.grant');
  });

  it('is a problem of the validation of the catalogue, and the catalogue is not ok', async () => {
    const result = await validateChecks({
      state,
      layers: [layerOf([single(block)])],
      versions,
    });
    expect(result.problems).toEqual([`cust: xx.grant: ${REFUSAL}`]);
    expect(result.ok).toBe(false);
    expect(
      result.testResults.filter((row) => row.check === 'xx.grant')
    ).toEqual([]);
  });

  it('is counted by a scan that is strict about its catalogue, and left out by one that is not', async () => {
    const options = {
      state,
      realm: 'alpha',
      versions,
      checks: ['authn.lockout-disabled'],
      layers: [layerOf([single(block)])],
      readSource: () => ({
        accountlockout: { loginFailureLockoutMode: true, loginFailureCount: 5 },
      }),
    };
    const strict = await scanSecurity({ ...options, strictCatalogue: true });
    expect(strict.exitCode).toBe(2);
    expect(strict.coverage.checksNotLoaded).toBe(1);
    expect(strict.catalogue.notLoaded).toEqual([
      {
        id: 'xx.grant',
        scope: 'check',
        layer: 'cust',
        reason: `invalid definition: xx.grant: ${REFUSAL}`,
      },
    ]);
    const lenient = await scanSecurity(options);
    expect(lenient.exitCode).toBe(0);
    expect(lenient.coverage.checksNotLoaded).toBe(1);
    expect(lenient.findings).toEqual([]);
  });
});
