/**
 * Run tests
 *
 *        npm run test:only MitigationPlans
 *
 * The `mitigation` of a finding is a list of plans, each with its own level.
 * What the engine makes of it (one plan, at level 1, as data of its own: no
 * object of it is held by the check, the policy or another finding), and how the
 * code that reads the list reads it: only members that the list and its plans
 * have themselves, as data, and one fixed sentence for anything else. Every
 * reader of the list is held to that sentence by the same table of forms.
 */
import StateImpl from '../../shared/State';
import { CALLER_SECRET } from '../../test/utils/HostileOptions';
import { NEWEST_VERSION } from '../../test/utils/SecurityCatalogueKit';
import { withPollutedPrototypes } from '../../test/utils/SecurityLoopbackKit';
import {
  findingOf,
  planAt,
  refusedFindings,
  MITIGATION_SENTENCE as SENTENCE,
} from '../../test/utils/SecurityMitigationForms';
import { compareSecurityBaseline } from './Baseline';
import { loadSecurityCatalogue } from './Catalogue';
import policyJson from './catalogue/policy.defaults.json' with { type: 'json' };
import {
  runSecurityChecks,
  securityFirstMitigationPlan,
  securityMitigationPlansOf,
  simulateSecurityMitigation,
} from './Evaluate';
import { describeSecurityFinding } from './SecurityOps';
import type { SecurityCheck, SecurityFinding } from './SecurityTypes';
import { securityStrategyOf } from './Writers';

const policy = policyJson as Record<string, unknown>;
const loaded = loadSecurityCatalogue({
  policy,
  versions: { lib: NEWEST_VERSION },
  mode: 'author',
});

/** What a finding of a fixture says about its checks, for every inline fixture that expects a finding. */
const fixturesWithFindings = loaded.checks.flatMap((check) =>
  (check.tests ?? [])
    .filter((fixture) => fixture.expect === 'finding')
    .map((fixture) => [`${check.id}: ${fixture.name}`, check, fixture] as const)
);

const runFixture = async (
  check: SecurityCheck,
  fixture: NonNullable<SecurityCheck['tests']>[number],
  policyOfTheRun: Record<string, unknown> = policy,
  /** What the engine hands to the function that is called for every finding, besides the finding itself. */
  handedOver?: { data: unknown; params: unknown }[]
) =>
  (
    await runSecurityChecks({
      checks: [check],
      policy: policyOfTheRun,
      onFinding: handedOver
        ? ({ data, params }) => {
            handedOver.push({ data, params });
          }
        : undefined,
      deployment: check.applies.deployments[0],
      realm: 'alpha',
      readSource: () => structuredClone(fixture.data),
      params: { [check.id]: fixture.params ?? {} },
    })
  ).findings;

describe('what a scan makes of the mitigation of a finding', () => {
  it.each(
    fixturesWithFindings.filter(([, check]) => check.mitigation.length > 1)
  )(
    'lists the levels that apply, the declared hard stop among them, for %s',
    async (_name, check, fixture) => {
      const findings = await runFixture(check, fixture);
      expect(findings.length).toBeGreaterThan(0);
      // every level of the check, and what it is without its first entry: the
      // only entry any bundled check conditions on `when` today, so the only
      // way a level can be missing from a finding's plan is at the front.
      const full = check.mitigation.map((entry) => entry.level);
      const droppingFirst = full.slice(1);
      const hardStopLevel = check.mitigation.find(
        (entry) => entry.hardStop === true
      )?.level;
      for (const finding of findings) {
        const levels = finding.mitigation.map((plan) => plan.level);
        expect([full, droppingFirst]).toContainEqual(levels);
        expect(
          finding.mitigation.map((plan) => plan.hardStop === true)
        ).toEqual(levels.map((level) => level === hardStopLevel));
        expect(securityMitigationPlansOf(finding)).toBe(finding.mitigation);
      }
    }
  );

  it.each(
    fixturesWithFindings.filter(([, check]) => check.mitigation.length === 1)
  )(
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
        expect(plan.strategy).toBe(
          securityStrategyOf({
            check,
            mitigation: check.mitigation[0],
            deployment: 'cloud',
          })
        );
        expect(securityMitigationPlansOf(finding)).toBe(finding.mitigation);
      }
    }
  );
});

/** Every object that can be reached from a value, the value itself and the lists too. */
const objectsIn = (value: unknown, seen = new Set<object>()): Set<object> => {
  if (value !== null && typeof value === 'object' && !seen.has(value)) {
    seen.add(value);
    for (const member of Object.values(value)) objectsIn(member, seen);
  }
  return seen;
};

/** Change every part of a value, at every depth: texts, numbers and flags are altered, lists grow and every object gains a member. */
const scribble = (value: unknown): void => {
  for (const item of objectsIn(value)) {
    if (Array.isArray(item)) {
      item.push('scribbled');
      continue;
    }
    const record = item as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      const member = record[key];
      if (typeof member === 'string') record[key] = `${member} scribbled`;
      else if (typeof member === 'number') record[key] = member + 1;
      else if (typeof member === 'boolean') record[key] = !member;
      else if (member === null || member === undefined)
        record[key] = 'scribbled';
    }
    record.scribbled = true;
  }
};

const lockout = loaded.checks.find(
  (item) => item.id === 'authn.lockout-disabled'
) as SecurityCheck;
const lockoutFixture = (lockout.tests ?? []).find(
  (item) => item.expect === 'finding'
) as NonNullable<SecurityCheck['tests']>[number];
const implicitGrant = loaded.checks.find(
  (item) => item.id === 'oauth2.client.implicit-grant'
) as SecurityCheck;
const implicitGrantFixture = (implicitGrant.tests ?? []).find(
  (item) => item.expect === 'finding'
) as NonNullable<SecurityCheck['tests']>[number];

/** A check that holds every member that a plan carries, deep: what a degraded plan says, a manual text with documents, a parameter, a value to write that is nested, and a predicate of an assertion that is nested. */
const richCheck = (origin?: 'custom'): SecurityCheck => {
  const check = structuredClone(lockout);
  check.mitigation[0].degraded = {
    was: 'assisted',
    need: '9.9.9',
    have: '1.0.0',
  };
  check.mitigation[0].manual = {
    console: 'Realm > Authentication',
    rest: 'PUT /config',
    docs: ['am:one', 'am:two'],
  };
  check.mitigation[0].params = {
    span: { type: 'number', default: 5, min: 1, max: 9 },
  };
  check.mitigation[0].script = [
    ...(check.mitigation[0].script ?? []),
    {
      op: 'set',
      path: 'accountlockout.lockoutDuration',
      to: { nested: [{ deeper: ['x'] }] },
    },
    {
      op: 'assert',
      that: {
        all: [
          {
            path: 'accountlockout.loginFailureLockoutMode',
            op: 'eq',
            value: true,
          },
          {
            not: {
              path: 'accountlockout.lockoutDuration',
              op: 'in',
              value: [1, [2, { three: 3 }]],
            },
          },
        ],
      },
    },
  ];
  if (origin) check.origin = origin;
  return check;
};

const freshnessRows: [
  string,
  SecurityCheck,
  NonNullable<SecurityCheck['tests']>[number],
][] = [
  ...fixturesWithFindings.map(
    ([name, check, fixture]): [string, SecurityCheck, typeof fixture] => [
      name,
      check,
      fixture,
    ]
  ),
  ['a check that holds every member of a plan', richCheck(), lockoutFixture],
  [
    'a custom check that holds every member of a plan',
    richCheck('custom'),
    lockoutFixture,
  ],
];

describe('the plan of a finding is data of its own', () => {
  it.each(freshnessRows)(
    'shares no object with the check, the policy or any other part of the scan, for %s',
    async (_name, check, fixture) => {
      const ownCheck = structuredClone(check);
      const ownPolicy = structuredClone(policy);
      const handedOver: { data: unknown; params: unknown }[] = [];
      const first = await runFixture(ownCheck, fixture, ownPolicy, handedOver);
      const second = await runFixture(ownCheck, fixture, ownPolicy, handedOver);
      expect(first.length).toBeGreaterThan(0);
      const findings = [...first, ...second];
      const held = new Set<object>([
        ...objectsIn(ownCheck),
        ...objectsIn(ownPolicy),
        ...objectsIn(handedOver),
      ]);
      findings.forEach((finding, index) => {
        const restOfFinding = objectsIn({ ...finding, mitigation: undefined });
        const others = findings
          .filter((_other, at) => at !== index)
          .map((other) => objectsIn(other));
        const shared = [...objectsIn(finding.mitigation)].filter(
          (object) =>
            held.has(object) ||
            restOfFinding.has(object) ||
            others.some((set) => set.has(object))
        );
        expect(shared).toHaveLength(0);
      });
    }
  );

  it.each(freshnessRows)(
    'changes nothing of the check, the policy or another finding when every part of one plan is changed, for %s',
    async (_name, check, fixture) => {
      const ownCheck = structuredClone(check);
      const ownPolicy = structuredClone(policy);
      const checkBefore = structuredClone(ownCheck);
      const policyBefore = structuredClone(ownPolicy);
      const handedOver: { data: unknown; params: unknown }[] = [];
      const first = await runFixture(ownCheck, fixture, ownPolicy, handedOver);
      const second = await runFixture(ownCheck, fixture, ownPolicy, handedOver);
      const handedOverBefore = structuredClone(handedOver);
      const [changed, ...others] = [...first, ...second];
      const restBefore = structuredClone({ ...changed, mitigation: undefined });
      const plansBefore = structuredClone(changed.mitigation);
      const othersBefore = structuredClone(others);
      scribble(changed.mitigation);
      // the change was made, to every plan of the finding
      expect(changed.mitigation).not.toStrictEqual(plansBefore);
      expect(changed.mitigation[0].steps).not.toStrictEqual(
        plansBefore[0].steps
      );
      expect({ ...changed, mitigation: undefined }).toStrictEqual(restBefore);
      expect(ownCheck).toStrictEqual(checkBefore);
      expect(ownPolicy).toStrictEqual(policyBefore);
      expect(others).toStrictEqual(othersBefore);
      // and what the engine handed over besides the finding is as it was
      expect(handedOver).toStrictEqual(handedOverBefore);
    }
  );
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

  const readers: [string, (finding: unknown) => unknown][] = [
    ['the list of plans', securityMitigationPlansOf],
    ['the first plan', securityFirstMitigationPlan],
    [
      'the simulation of a mitigation',
      (finding) =>
        simulateSecurityMitigation({
          check: lockout,
          finding: finding as SecurityFinding,
          data: lockoutFixture.data,
          policy,
          deployment: 'cloud',
        }),
    ],
    // a check that looks for its element by the subject of the finding: the plans are asked for before the subject is read
    [
      'the simulation of a mitigation of a check that has elements',
      (finding) =>
        simulateSecurityMitigation({
          check: implicitGrant,
          finding: finding as SecurityFinding,
          data: implicitGrantFixture.data,
          policy,
          deployment: 'cloud',
        }),
    ],
  ];

  it.each(refusedFindings)(
    'refuses %s with one fixed sentence, in every reader',
    async (_label, finding) => {
      for (const [, read] of readers) {
        let thrown: unknown;
        try {
          await read(finding);
        } catch (error) {
          thrown = error;
        }
        expect(thrown).toBeInstanceOf(Error);
        expect((thrown as Error).message).toBe(SENTENCE);
        expect(JSON.stringify(String(thrown))).not.toContain(CALLER_SECRET);
      }
    }
  );

  it('simulates the mitigation of a finding that holds a list of plans', async () => {
    const [finding] = await runFixture(lockout, lockoutFixture);
    const simulated = await simulateSecurityMitigation({
      check: lockout,
      finding,
      data: lockoutFixture.data,
      policy,
      deployment: 'cloud',
    });
    expect(simulated.ok).toBe(true);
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
