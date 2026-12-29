/**
 * Run tests
 *
 *        npm run test:only CustomMitigations
 *
 * The one rule for the mitigations of a check of a customer layer: a mitigation
 * that is not `manual` needs the layer (`allowMitigations`) and the run
 * (`allowCustomMitigations`). Without both, the check still finds and its plan
 * is manual; the library writes nothing for such a check with or without them;
 * and a former name is refused or reported and allows nothing. The sources are
 * answered by `readSource`; no tenant and no recording.
 */
import { jest } from '@jest/globals';
import StateImpl from '../../shared/State';
import { NEWEST_VERSION } from '../../test/utils/SecurityCatalogueKit';
import {
  checkOf,
  client,
  layerOf,
  levelsOf,
} from '../../test/utils/SecurityLevelsKit';
import { withPollutedPrototypes } from '../../test/utils/SecurityLoopbackKit';
import Security, { type PlanSecurityMitigationOptions } from './SecurityOps';
import type { SecurityCatalogueDocument } from './SecurityTypes';

const versions = { lib: NEWEST_VERSION };
const state = StateImpl({
  deploymentType: 'cloud',
  host: 'https://example.invalid/am',
  realm: 'alpha',
});
const security = Security(state);
const DATA = [client('c1', ['bad', 'worse'])];
const reader = () => jest.fn(() => structuredClone(DATA));
const LEVELS = [1, 2, 'hard-stop'] as const;
const NEVER_WRITTEN =
  'A check of a customer layer is never written by the library';
const RENAMED = 'The option allowCustomAutomatic is now allowCustomMitigations';

const layer = (
  extra: Partial<SecurityCatalogueDocument> = {}
): SecurityCatalogueDocument => layerOf([checkOf()], extra);

/** A scan of the customer check, and the plan of its finding at every level, under the same options. */
const scanAndPlan = async (
  layers: SecurityCatalogueDocument[],
  options: Record<string, unknown>
) => {
  const call = {
    versions,
    layers,
    ...options,
    readSource: reader() as never,
  };
  const report = await security.scan({
    ...call,
    realm: 'alpha',
    checks: ['xx.grant'],
  });
  const plans = [];
  for (const level of LEVELS) {
    const [plan] = await security.mitigate.plan(report.findings, {
      ...(call as PlanSecurityMitigationOptions),
      level,
    });
    plans.push(plan);
  }
  return { report, plans };
};

/** The finding is there, and nothing of it can be written from: every plan is manual, with no write and no digest. */
const expectManual = async (
  layers: SecurityCatalogueDocument[],
  options: Record<string, unknown>
) => {
  const { report, plans } = await scanAndPlan(layers, options);
  expect(report.findings).toHaveLength(1);
  expect(report.findings[0].mitigation.map((item) => item.strategy)).toEqual([
    'manual',
    'manual',
    'manual',
  ]);
  for (const item of report.findings[0].mitigation)
    expect(item).toMatchObject({
      steps: [],
      degraded: { was: 'assisted', customMitigationDisabled: true },
    });
  for (const plan of plans) {
    expect(plan).toMatchObject({ status: 'manual', writes: [] });
    expect(Object.hasOwn(plan, 'writesDigest')).toBe(false);
  }
};

describe('a mitigation of a check of a customer layer that is not manual', () => {
  it.each([
    ['neither the layer nor the run', false, false],
    ['the layer alone', true, false],
    ['the run alone', false, true],
  ])(
    'is a manual plan when %s allows it, at every level',
    async (_name, onLayer, onRun) => {
      await expectManual([layer({ allowMitigations: onLayer })], {
        allowCustomMitigations: onRun,
      });
    }
  );

  it('is planned, at every level, when the layer and the run both allow it', async () => {
    const { report, plans } = await scanAndPlan([layer()], {
      allowCustomMitigations: true,
    });
    expect(report.findings[0].mitigation.map((item) => item.strategy)).toEqual([
      'assisted',
      'assisted',
      'assisted',
    ]);
    expect(plans.map((plan) => plan.status)).toEqual([
      'ready',
      'ready',
      'ready',
    ]);
  });

  it.each([
    ['the text true', 'true'],
    ['the number 1', 1],
    ['an object', {}],
  ])('is allowed by true and not by %s', async (_name, value) => {
    await expectManual([layer({ allowMitigations: value as never })], {
      allowCustomMitigations: true,
    });
    await expectManual([layer()], { allowCustomMitigations: value });
  });

  it('is manual in a search for the finding by its id unless both allow it', async () => {
    const { report } = await scanAndPlan([layer()], {});
    const [{ id }] = report.findings;
    for (const [allowCustomMitigations, strategy] of [
      [false, 'manual'],
      [true, 'assisted'],
    ] as const) {
      const found = await security.find(id, {
        realm: 'alpha',
        versions,
        layers: [layer()],
        allowCustomMitigations,
        readSource: reader() as never,
        listers: { 'oauth2-clients': () => ({ ids: ['c1'] }) },
        readRealms: async () => ['/alpha'],
      });
      expect(
        found.findings.map((finding) => finding.mitigation[0].strategy)
      ).toEqual([strategy]);
    }
  });

  it('is never written by the library, at any level, also when both allow it', async () => {
    const layers = [layer()];
    const options = {
      versions,
      layers,
      allowCustomMitigations: true,
    };
    const { report, plans } = await scanAndPlan(layers, options);
    const saveJournal = jest.fn();
    for (const [index, level] of LEVELS.entries()) {
      const [result] = await security.mitigate.apply(report.findings, {
        ...options,
        level,
        approvals: [
          {
            findingId: report.findings[0].id,
            writesDigest: plans[index].writesDigest as string,
          },
        ],
        saveJournal,
      });
      expect(result).toEqual({
        findingId: report.findings[0].id,
        status: 'refused',
        reason: NEVER_WRITTEN,
      });
    }
    expect(saveJournal).not.toHaveBeenCalled();
  });

  it('is simulated by a validation when the layer allows it, and a problem of a layer that does not', async () => {
    const allowed = await security.checks.validate({
      versions,
      layers: [layer()],
    });
    expect(allowed.problems).toEqual([]);
    expect(allowed.ok).toBe(true);
    const refused = await security.checks.validate({
      versions,
      layers: [layer({ allowMitigations: false })],
      allowCustomMitigations: true,
    });
    expect(refused.ok).toBe(false);
    expect(refused.problems).toContain(
      'cust: xx.grant: mitigation[0]: custom mitigations that are not manual require allowMitigations on the layer'
    );
  });

  it('needs no opt-in when it is manual', async () => {
    const manual = layerOf(
      [
        checkOf({
          mitigation: [{ ...levelsOf()[0], strategy: 'manual', script: [] }],
        }),
      ],
      { allowMitigations: false }
    );
    const result = await security.checks.validate({
      versions,
      layers: [manual],
    });
    expect(result.problems).toEqual([]);
    expect(
      security.checks.status({ versions, layers: [manual] }).notLoaded
    ).toEqual([]);
  });
});

describe('the former names', () => {
  it.each([true, false])(
    'refuses the former name of the option of a run (%s) in every call, before anything is read',
    async (value) => {
      const options = {
        versions,
        layers: [layer()],
        allowCustomAutomatic: value,
      } as never;
      const readSource = reader();
      const calls = [
        () =>
          security.scan({
            ...(options as object),
            readSource: readSource as never,
          }),
        () => security.find('SEC-XGR-00000000', options),
        () => security.mitigate.plan([], options),
        () => security.mitigate.apply([], options),
        () => security.mitigate.revert(options),
        () => security.checks.validate(options),
      ];
      for (const call of calls) await expect(call()).rejects.toThrow(RENAMED);
      expect(() => security.checks.load(options)).toThrow(RENAMED);
      expect(() => security.checks.status(options)).toThrow(RENAMED);
      expect(readSource).not.toHaveBeenCalled();
    }
  );

  it('reports the former name of the layer member and allows nothing by it', async () => {
    const former = {
      ...layer({ allowMitigations: undefined }),
      allowAutomatic: true,
    } as SecurityCatalogueDocument;
    await expectManual([former], { allowCustomMitigations: true });
    const { report } = await scanAndPlan([former], {
      allowCustomMitigations: true,
    });
    expect(report.catalogue.problems).toEqual([
      'cust: the member allowAutomatic is now allowMitigations',
    ]);
  });
});

describe('nothing that the caller did not give allows a mitigation', () => {
  it('reads no opt-in, mode or former name from a polluted Object.prototype', async () => {
    await withPollutedPrototypes(
      {
        allowMitigations: true,
        allowCustomMitigations: true,
        allowAutomatic: true,
        allowCustomAutomatic: true,
        mode: 'author',
      },
      async () => {
        await expectManual([layer({ allowMitigations: false })], {
          allowCustomMitigations: true,
        });
        await expectManual([layer()], {});
        const loaded = security.checks.load({ versions, layers: [layer()] });
        expect(
          loaded.notLoaded.filter((entry) => entry.scope === 'mitigation')
        ).toHaveLength(3);
        expect(loaded.problems).toEqual([]);
      }
    );
  });

  it('reads no opt-in that only the prototype of the options or of the layer holds', async () => {
    class Options {
      get allowCustomMitigations() {
        return true;
      }
    }
    const options = Object.assign(new Options(), {
      versions,
      layers: [layer()],
    });
    const loaded = security.checks.load(options);
    expect(loaded.notLoaded).toHaveLength(3);
    const inherited = Object.assign(
      Object.create({ allowMitigations: true }),
      layer({ allowMitigations: undefined })
    ) as SecurityCatalogueDocument;
    await expectManual([inherited], { allowCustomMitigations: true });
  });

  it('keeps a check that has no strategy of its own out, whatever a prototype says', async () => {
    const entries = levelsOf();
    delete (entries[0] as Partial<(typeof entries)[number]>).strategy;
    await withPollutedPrototypes({ strategy: 'manual' }, async () => {
      const loaded = security.checks.load({
        versions,
        layers: [layerOf([checkOf({ mitigation: entries })])],
      });
      expect(loaded.checks.map((check) => check.id)).not.toContain('xx.grant');
    });
  });
});
