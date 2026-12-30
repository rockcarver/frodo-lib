/**
 * Run tests
 *
 *        npm run test:only CustomMitigations
 *
 * The mitigation of a check of a customer layer is planned as that of a bundled
 * check is, with no option to ask for it, and the library writes nothing for
 * such a check. What an earlier version asked of a run (`allowCustomAutomatic`)
 * and of a layer (`allowAutomatic`) is ignored. The sources are answered by
 * `readSource`; no tenant and no recording.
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
import Security from './SecurityOps';
import type { SecurityCatalogueDocument, SecurityCheck } from './SecurityTypes';

const versions = { lib: NEWEST_VERSION };
const state = StateImpl({
  deploymentType: 'cloud',
  host: 'https://example.invalid/am',
  realm: 'alpha',
});
const security = Security(state);
const DATA = [client('c1', ['bad', 'worse'])];
const reader = () => jest.fn(() => structuredClone(DATA)) as never;
const LEVELS = [1, 2, 'hard-stop'] as const;
const NEVER_WRITTEN =
  'A check of a customer layer is never written by the library';

const layer = (over: Record<string, unknown> = {}): SecurityCatalogueDocument =>
  layerOf([checkOf()], over as Partial<SecurityCatalogueDocument>);

/** A scan of the customer check, and the plan of its finding at every level. */
const scanAndPlan = async (
  layers: SecurityCatalogueDocument[],
  more: Record<string, unknown> = {}
) => {
  const call = { versions, layers, ...more };
  const report = await security.scan({
    ...call,
    realm: 'alpha',
    checks: ['xx.grant'],
    readSource: reader(),
  });
  const plans = [];
  for (const level of LEVELS) {
    const [plan] = await security.mitigate.plan(report.findings, {
      ...call,
      level,
      readSource: reader(),
    });
    plans.push(plan);
  }
  return { report, plans };
};

/** Apply every level of the finding with the approval of its plan: each is refused, and no journal is saved. */
const expectNeverWritten = async (
  layers: SecurityCatalogueDocument[],
  more: Record<string, unknown> = {}
) => {
  const { report, plans } = await scanAndPlan(layers, more);
  const [finding] = report.findings;
  const saveJournal = jest.fn();
  for (const [index, level] of LEVELS.entries()) {
    const [result] = await security.mitigate.apply(report.findings, {
      versions,
      layers,
      ...more,
      level,
      approvals: [
        {
          findingId: finding.id,
          writesDigest: plans[index].writesDigest as string,
        },
      ],
      saveJournal,
    });
    expect(result).toEqual({
      findingId: finding.id,
      status: 'refused',
      reason: NEVER_WRITTEN,
    });
  }
  expect(saveJournal).not.toHaveBeenCalled();
};

describe('a mitigation of a check of a customer layer', () => {
  it('is planned at every level with no option, with the warning of a custom mitigation', async () => {
    const { report, plans } = await scanAndPlan([layer()]);
    expect(report.findings[0].origin).toBe('custom');
    expect(report.findings[0].mitigation.map((item) => item.strategy)).toEqual([
      'manual',
      'manual',
      'manual',
    ]);
    for (const plan of plans) {
      expect(plan.status).toBe('ready');
      expect(plan.writes.length).toBeGreaterThan(0);
      expect(plan.report?.warning).toContain('Custom mitigation');
    }
    expect(report.catalogue.notLoaded).toEqual([]);
  });

  it('is never written by the library, at any level', async () => {
    await expectNeverWritten([layer()]);
  });

  it.each([
    ['the check', layerOf([checkOf({ origin: 'frodo' })])],
    ['the layer', layer({ origin: 'frodo' })],
  ])(
    'is never written when %s says that it is of the library',
    async (_name, claiming) => {
      await expectNeverWritten([claiming]);
    }
  );

  it('is never written when a polluted Object.prototype says that it is of the library', async () => {
    await withPollutedPrototypes({ origin: 'frodo' }, async () => {
      await expectNeverWritten([layer()]);
    });
  });

  it('is simulated by a validation, with nothing to declare', async () => {
    const result = await security.checks.validate({
      versions,
      layers: [layer()],
    });
    expect(result.problems).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it('is a manual plan when it needs a newer frodo, as that of a bundled check', () => {
    const entries = levelsOf({
      '2': { requires: { lib: '99.0.0' } },
    });
    const loaded = security.checks.load({
      versions,
      layers: [layerOf([checkOf({ mitigation: entries })])],
    });
    expect(loaded.notLoaded).toEqual([
      expect.objectContaining({
        scope: 'mitigation',
        reason:
          'level 2: the mitigation needs frodo-lib >= 99.0.0; findings retain a manual plan',
      }),
    ]);
    const check = loaded.checks.find(
      (item) => item.id === 'xx.grant'
    ) as SecurityCheck;
    expect(check.mitigation[1]).toMatchObject({
      strategy: 'manual',
      script: [],
      degraded: { was: 'assisted', need: 'frodo-lib >= 99.0.0' },
    });
    // a level whose requirements are met keeps its script
    expect(check.mitigation[0].degraded).toBeUndefined();
    expect(check.mitigation[0].script?.length).toBeGreaterThan(0);
    expect(check.mitigation[0].strategy).toBe('manual');
  });
});

describe('what an earlier version asked of a run and of a layer', () => {
  it.each([true, false])(
    'ignores the option allowCustomAutomatic (%s) in every call',
    async (value) => {
      const former = { allowCustomAutomatic: value };
      const plain = await scanAndPlan([layer()]);
      const asked = await scanAndPlan([layer()], former);
      expect(asked.plans).toEqual(plain.plans);
      expect(asked.report.findings).toEqual(plain.report.findings);
      expect(asked.report.catalogue).toEqual(plain.report.catalogue);
      await expectNeverWritten([layer()], former);

      const options = { versions, layers: [layer()], ...former };
      const found = await security.find(plain.report.findings[0].id, {
        ...options,
        realm: 'alpha',
        readSource: reader(),
        listers: { 'oauth2-clients': () => ({ ids: ['c1'] }) },
        readRealms: async () => ['/alpha'],
      });
      expect(found.findings).toHaveLength(1);
      expect(security.checks.load(options).notLoaded).toEqual([]);
      expect(security.checks.status(options).notLoaded).toEqual([]);
      expect((await security.checks.validate(options)).ok).toBe(true);
      expect(
        await security.mitigate.revert({
          ...former,
          journal: { schema: 1, entries: [] },
          run: 'none',
          saveJournal: () => undefined,
        })
      ).toEqual([]);
    }
  );

  it.each([true, false])(
    'ignores the layer member allowAutomatic (%s)',
    async (value) => {
      const plain = await scanAndPlan([layer()]);
      const asked = await scanAndPlan([layer({ allowAutomatic: value })]);
      expect(asked.report.catalogue.problems).toEqual([]);
      expect(asked.report.catalogue.notLoaded).toEqual([]);
      expect(asked.plans).toEqual(plain.plans);
    }
  );
});
