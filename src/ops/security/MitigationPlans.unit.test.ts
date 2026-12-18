/**
 * Run tests
 *
 *        npm run test:only MitigationPlans
 *
 * The `mitigation` of a finding is a list of plans, each with its own level.
 * What the engine makes of it (one plan, at level 1, as fresh data), and how the
 * code that reads the list reads it: only members that the list and its plans
 * have themselves, as data, and one fixed sentence for anything else.
 */
import StateImpl from '../../shared/State';
import { CALLER_SECRET, revoked } from '../../test/utils/HostileOptions';
import { NEWEST_VERSION } from '../../test/utils/SecurityCatalogueKit';
import { withPollutedPrototypes } from '../../test/utils/SecurityLoopbackKit';
import { compareSecurityBaseline } from './Baseline';
import { loadSecurityCatalogue } from './Catalogue';
import policyJson from './catalogue/policy.defaults.json' with { type: 'json' };
import {
  runSecurityChecks,
  securityFirstMitigationPlan,
  securityMitigationPlansOf,
} from './Evaluate';
import { describeSecurityFinding } from './SecurityOps';
import type { SecurityCheck, SecurityFinding } from './SecurityTypes';

const policy = policyJson as Record<string, unknown>;
const loaded = loadSecurityCatalogue({
  policy,
  versions: { lib: NEWEST_VERSION },
  mode: 'author',
});

const SENTENCE =
  'The mitigation of a finding must be a list of one to five plans, each with its own level, in the order of the levels';

/** A plan, as the engine makes it, with the members that the test changes. */
const planAt = (level: unknown, over: Record<string, unknown> = {}) => ({
  level,
  strategy: 'manual',
  summary: 'Do it by hand.',
  params: {},
  steps: [],
  reversible: false,
  ...over,
});
const findingOf = (mitigation: unknown) => ({
  id: 'SEC-XXX-00000001',
  mitigation,
});

/** What a finding of a fixture says about its checks, for every inline fixture that expects a finding. */
const fixturesWithFindings = loaded.checks.flatMap((check) =>
  (check.tests ?? [])
    .filter((fixture) => fixture.expect === 'finding')
    .map((fixture) => [`${check.id}: ${fixture.name}`, check, fixture] as const)
);

const runFixture = async (
  check: SecurityCheck,
  fixture: NonNullable<SecurityCheck['tests']>[number]
) =>
  (
    await runSecurityChecks({
      checks: [check],
      policy,
      deployment: check.applies.deployments[0],
      realm: 'alpha',
      readSource: () => structuredClone(fixture.data),
      params: { [check.id]: fixture.params ?? {} },
    })
  ).findings;

describe('what a scan makes of the mitigation of a finding', () => {
  it.each(fixturesWithFindings)(
    'lists one plan, at level 1 and not a hard stop, for %s',
    async (_name, check, fixture) => {
      const findings = await runFixture(check, fixture);
      expect(findings.length).toBeGreaterThan(0);
      for (const finding of findings) {
        expect(Array.isArray(finding.mitigation)).toBe(true);
        expect(finding.mitigation).toHaveLength(1);
        const [plan] = finding.mitigation;
        expect(plan.level).toBe(1);
        expect(Object.hasOwn(plan, 'hardStop')).toBe(false);
        expect(plan.strategy).toBe(check.mitigation.strategy);
        expect(securityMitigationPlansOf(finding)).toBe(finding.mitigation);
      }
    }
  );

  it('gives every finding a plan of its own, a copy of what the check holds', async () => {
    const check = loaded.checks.find(
      (item) => item.id === 'authn.lockout-disabled'
    ) as SecurityCheck;
    const [fixture] = (check.tests ?? []).filter(
      (item) => item.expect === 'finding'
    );
    const before = structuredClone(check.mitigation);
    const [first] = await runFixture(check, fixture);
    const [second] = await runFixture(check, fixture);
    const [plan] = first.mitigation;
    expect(plan).not.toBe(second.mitigation[0]);
    expect(plan.preconditions).not.toBe(check.mitigation.preconditions);
    expect(plan.manual).not.toBe(check.mitigation.manual);
    // whoever changes the plan of a finding changes neither the check nor another finding
    plan.preconditions?.push({ ...plan.preconditions[0], message: 'added' });
    plan.preconditions![0].message = 'changed';
    (plan.manual as { console: string }).console = 'changed';
    expect(check.mitigation).toEqual(before);
    expect(second.mitigation[0].preconditions).toEqual(before.preconditions);
    expect(second.mitigation[0].manual).toEqual(before.manual);
  });
});

describe('reading the plans of a finding', () => {
  const ok = [planAt(1)];

  it('reads a list of one plan, and of several plans in the order of their levels', () => {
    expect(securityMitigationPlansOf(findingOf(ok))).toBe(ok);
    const several = [planAt(1), planAt(2), planAt(5, { hardStop: true })];
    expect(securityMitigationPlansOf(findingOf(several))).toBe(several);
    expect(securityFirstMitigationPlan(findingOf(several))).toBe(several[0]);
    // the hard stop need not be the highest level, and a plan may say that it is not one
    const stopFirst = [
      planAt(1, { hardStop: true }),
      planAt(2, { hardStop: false }),
    ];
    expect(securityMitigationPlansOf(findingOf(stopFirst))).toBe(stopFirst);
  });

  it('reads the first plan, whichever level it is, and no other member of the list', () => {
    const list = [planAt(2), planAt(3)] as unknown[] & Record<string, unknown>;
    list.level = 9;
    list.hardStop = true;
    list.extra = 'x';
    expect(securityFirstMitigationPlan(findingOf(list))).toBe(list[0]);
    expect(securityMitigationPlansOf(findingOf(list))).toBe(list);
  });

  const sparse = [planAt(1), planAt(2)];
  delete sparse[0];
  const holey: unknown[] = new Array(2);
  holey[1] = planAt(1);
  const withGetter = [planAt(1)];
  Object.defineProperty(withGetter, 0, {
    get: () => planAt(1),
    enumerable: true,
  });
  const throwingPlan = planAt(1);
  Object.defineProperty(throwingPlan, 'level', {
    get: () => {
      throw new Error(CALLER_SECRET);
    },
    enumerable: true,
  });
  const throwingList = { mitigation: ok };
  Object.defineProperty(throwingList, 'mitigation', {
    get: () => {
      throw new Error(CALLER_SECRET);
    },
    enumerable: true,
  });
  const levelGetter = planAt(1);
  Object.defineProperty(levelGetter, 'level', {
    get: () => 1,
    enumerable: true,
  });
  const hardStopGetter = planAt(1);
  Object.defineProperty(hardStopGetter, 'hardStop', {
    get: () => true,
    enumerable: true,
  });

  const refused: [string, unknown][] = [
    ['a finding that is not an object', 'a text'],
    ['null as the finding', null],
    ['a finding with no mitigation', {}],
    ['a revoked Proxy as the finding', revoked({ mitigation: ok })],
    ['a getter for the mitigation that throws', throwingList],
    ['the single plan of an earlier report', findingOf(planAt(1))],
    [
      'an object with the members of a list',
      findingOf({ 0: planAt(1), length: 1 }),
    ],
    ['a text as the mitigation', findingOf(CALLER_SECRET)],
    ['null as the mitigation', findingOf(null)],
    ['no plan', findingOf([])],
    ['six plans', findingOf([1, 2, 3, 4, 5, 6].map((level) => planAt(level)))],
    ['a list with a missing first entry', findingOf(sparse)],
    ['a list with a hole', findingOf(holey)],
    ['a list whose entry is a getter', findingOf(withGetter)],
    ['a revoked Proxy as the list', findingOf(revoked([planAt(1)]))],
    ['a Proxy of a list', findingOf(new Proxy([planAt(1)], {}))],
    ['an entry that is a text', findingOf([CALLER_SECRET])],
    ['an entry that is null', findingOf([null])],
    ['an entry that is a list', findingOf([[planAt(1)]])],
    ['an entry that is a revoked Proxy', findingOf([revoked(planAt(1))])],
    ['an entry that is a Proxy', findingOf([new Proxy(planAt(1), {})])],
    ['an entry with no level', findingOf([planAt(undefined)])],
    ['a level that is a text', findingOf([planAt('1')])],
    ['a level that is not a whole number', findingOf([planAt(1.5)])],
    ['a level that is NaN', findingOf([planAt(Number.NaN)])],
    ['a level that is infinite', findingOf([planAt(Infinity)])],
    ['a level that is negative zero', findingOf([planAt(-0)])],
    ['a level that is zero', findingOf([planAt(0)])],
    ['a level that is negative', findingOf([planAt(-1)])],
    ['a level that is above five', findingOf([planAt(6)])],
    ['a level that is a bigint', findingOf([planAt(1n)])],
    ['a level that is a Number object', findingOf([planAt(Object(1))])],
    ['a level that is a getter', findingOf([levelGetter])],
    ['a level that throws when it is read', findingOf([throwingPlan])],
    ['the same level twice', findingOf([planAt(1), planAt(1)])],
    ['levels that fall', findingOf([planAt(2), planAt(1)])],
    [
      'a first level that is above a later one',
      findingOf([planAt(3), planAt(2)]),
    ],
    [
      'a hard stop that is a text',
      findingOf([planAt(1, { hardStop: 'true' })]),
    ],
    ['a hard stop that is a number', findingOf([planAt(1, { hardStop: 1 })])],
    ['a hard stop that is null', findingOf([planAt(1, { hardStop: null })])],
    [
      'a hard stop that is undefined, as a member',
      findingOf([planAt(1, { hardStop: undefined })]),
    ],
    ['a hard stop that is a getter', findingOf([hardStopGetter])],
    [
      'two hard stops',
      findingOf([planAt(1, { hardStop: true }), planAt(2, { hardStop: true })]),
    ],
  ];

  it.each(refused)('refuses %s with one fixed sentence', (_label, finding) => {
    for (const read of [
      securityMitigationPlansOf,
      securityFirstMitigationPlan,
    ]) {
      let thrown: unknown;
      try {
        read(finding);
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(Error);
      expect((thrown as Error).message).toBe(SENTENCE);
      expect(JSON.stringify(String(thrown))).not.toContain(CALLER_SECRET);
    }
  });

  it('reads only members that the finding, the list and the plans have themselves', async () => {
    // a prototype that holds the whole list does not give it to a finding that has none
    await withPollutedPrototypes({ mitigation: ok }, async () => {
      expect(() => securityMitigationPlansOf({})).toThrow(SENTENCE);
      expect(() => securityMitigationPlansOf(findingOf([{}]))).toThrow(
        SENTENCE
      );
    });
    // a prototype that holds a level does not give it to a plan that has none
    await withPollutedPrototypes({ level: 1 }, async () => {
      expect(() => securityMitigationPlansOf(findingOf([{}]))).toThrow(
        SENTENCE
      );
      expect(() =>
        securityMitigationPlansOf(
          findingOf([{ strategy: 'manual' }, { strategy: 'manual' }])
        )
      ).toThrow(SENTENCE);
    });
    // a prototype that holds a hard stop does not make the plans have one, whatever it holds
    for (const hardStop of [true, 'yes', 1]) {
      await withPollutedPrototypes({ hardStop }, async () => {
        const list = [planAt(1), planAt(2)];
        expect(securityMitigationPlansOf(findingOf(list))).toBe(list);
      });
    }
  });
});

describe('what does not read the mitigation of a finding', () => {
  const check = loaded.checks.find(
    (item) => item.id === 'authn.lockout-disabled'
  ) as SecurityCheck;
  const fixture = (check.tests ?? []).find(
    (item) => item.expect === 'finding'
  ) as NonNullable<SecurityCheck['tests']>[number];

  it('writes a baseline that has nothing of the mitigation, whatever the finding holds', async () => {
    const [finding] = await runFixture(check, fixture);
    const honest = compareSecurityBaseline([finding], { now: new Date(0) });
    const forms: unknown[] = [
      finding.mitigation[0],
      [CALLER_SECRET],
      CALLER_SECRET,
      null,
      undefined,
    ];
    for (const mitigation of forms) {
      const tampered = { ...finding, mitigation } as SecurityFinding;
      const result = compareSecurityBaseline([tampered], {
        now: new Date(0),
      });
      expect(result.nextBaseline).toEqual(honest.nextBaseline);
      expect(result.findings.map((item) => item.status)).toEqual(['new']);
    }
    const again = compareSecurityBaseline([finding], {
      baseline: honest.nextBaseline,
      now: new Date(0),
    });
    expect(again.findings.map((item) => item.status)).toEqual(['known']);
    expect(JSON.stringify(honest.nextBaseline)).not.toContain('mitigation');
    expect(JSON.stringify(honest.nextBaseline)).not.toContain('level');
  });

  it('describes a finding as an independent copy, plans included', async () => {
    const [finding] = await runFixture(check, fixture);
    const state = StateImpl({
      deploymentType: 'cloud',
      host: 'https://example.invalid/am',
    });
    const described = describeSecurityFinding({ finding, state });
    expect(described).toEqual(finding);
    expect(described.mitigation).not.toBe(finding.mitigation);
    expect(described.mitigation[0]).not.toBe(finding.mitigation[0]);
    expect(described.mitigation[0].level).toBe(1);
  });
});
