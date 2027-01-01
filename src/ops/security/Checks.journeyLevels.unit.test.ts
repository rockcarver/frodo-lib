/**
 * Run tests
 *
 *        npm run test:only Checks.journeyLevels
 *
 * The levels of the three journey checks that offer them: which levels a finding
 * lists, what each level writes, what a person is told before it, and that every
 * claim about the platform that no live test has shown says that it is not
 * confirmed. Pure: the bundled check files and made-up records.
 */
import StateImpl from '../../shared/State';
import { NEWEST_VERSION } from '../../test/utils/SecurityCatalogueKit';
import { BUILTIN_SECURITY_CATALOGUE, loadSecurityCatalogue } from './Catalogue';
import policyJson from './catalogue/policy.defaults.json';
import {
  interpretSecurityScript,
  runSecurityChecks,
  securityMitigationPlansOf,
} from './Evaluate';
import { SECURITY_HARD_STOP_SENTENCE } from './Levels';
import { resolveSecurityWritePlansDetailed } from './Mitigate';
import { scanSecurity } from './SecurityOps';
import type { SecurityCheck, SecurityFinding } from './SecurityTypes';
import { ALLOWED_SECURITY_WRITES } from './Writers';

const WITH_LEVELS = [
  'journey.session-not-gated',
  'journey.gate-outcome-reaches-success',
  'journey.session-not-gated-no-subject',
] as const;

/** What every level says it does and no more: each confirmation of a journey level holds it. */
const PREVENTS_ONLY =
  'It prevents further use only: it ends no session that exists, revokes no privilege that was already granted and undoes nothing that already happened.';

const loaded = loadSecurityCatalogue({
  policy: policyJson as Record<string, unknown>,
  versions: { lib: NEWEST_VERSION },
});

const checkOf = (id: string): SecurityCheck => {
  const check = loaded.checks.find((item) => item.id === id);
  if (!check) throw new Error(`not loaded: ${id}`);
  return check;
};

const record = (over: Record<string, unknown> = {}) => ({
  _id: 'alpha-login',
  enabled: true,
  innerTreeOnly: false,
  transactionalOnly: false,
  noSession: false,
  mustRun: false,
  verdict: 'UNGATED_DEFINITE',
  identitySource: true,
  createsAccount: false,
  sessionBound: false,
  denyReachesSuccess: false,
  callers: 0,
  path: ['ValidatedUsernameNode[ValidatedUsernameNode]outcome'],
  opaqueNodes: 0,
  ...over,
});

/** The record that each of the three checks reports, with the number of journeys that call it. */
const reportedBy: Record<
  (typeof WITH_LEVELS)[number],
  (callers: number) => ReturnType<typeof record>
> = {
  'journey.session-not-gated': (callers) => record({ callers }),
  'journey.gate-outcome-reaches-success': (callers) =>
    record({ callers, denyReachesSuccess: true }),
  'journey.session-not-gated-no-subject': (callers) =>
    record({ callers, identitySource: false }),
};

const findingOf = async (
  id: string,
  data: ReturnType<typeof record>
): Promise<SecurityFinding> => {
  const result = await runSecurityChecks({
    checks: [checkOf(id)],
    readSource: () => [structuredClone(data)],
  });
  const [finding] = result.findings;
  return finding;
};

const levelsOf = async (id: string, data: ReturnType<typeof record>) =>
  securityMitigationPlansOf(await findingOf(id, data)).map(
    (plan) => plan.level
  );

describe('the journey checks that offer levels', () => {
  it('are these three, and the other seven offer one manual way at level 1', () => {
    const journeys = BUILTIN_SECURITY_CATALOGUE.checks.filter(
      (check) => check.read === 'journeys'
    );
    expect(journeys).toHaveLength(10);
    for (const check of journeys) {
      const entries = checkOf(check.id).mitigation;
      if ((WITH_LEVELS as readonly string[]).includes(check.id)) {
        expect(entries.map((entry) => entry.level)).toEqual([1, 2, 3]);
        expect(entries.map((entry) => entry.strategy)).toEqual([
          'assisted',
          'assisted',
          'assisted',
        ]);
      } else {
        expect(entries.map((entry) => [entry.level, entry.strategy])).toEqual([
          [1, 'manual'],
        ]);
      }
    }
  });

  it.each(WITH_LEVELS)(
    '%s writes one flag at each level, the hard stop being the disable',
    (id) => {
      const writes = checkOf(id).mitigation.map((entry) => ({
        hardStop: entry.hardStop === true,
        steps: entry.script?.map((step) => [step.op, step.path, step.to]),
      }));
      expect(writes).toEqual([
        { hardStop: false, steps: [['set', 'innerTreeOnly', true]] },
        { hardStop: false, steps: [['set', 'noSession', true]] },
        { hardStop: true, steps: [['set', 'enabled', false]] },
      ]);
    }
  );

  it.each(WITH_LEVELS)('%s has a different summary at each level', (id) => {
    const summaries = checkOf(id).mitigation.map((entry) => entry.summary);
    expect(new Set(summaries).size).toBe(summaries.length);
  });

  it.each(WITH_LEVELS)(
    '%s asks a person, at every level, to accept that it prevents further use only, and says what was seen or is not confirmed',
    (id) => {
      for (const entry of checkOf(id).mitigation) {
        const confirmations = (entry.preconditions ?? []).filter(
          (precondition) => precondition.kind === 'confirm'
        );
        expect(entry.preconditions).toHaveLength(confirmations.length);
        expect(confirmations.length).toBeGreaterThan(0);
        const text = confirmations.map((item) => item.message).join(' ');
        expect(text).toContain(PREVENTS_ONLY);
        if (entry.level === 2) {
          // the level that no live test has shown says so, and cannot be applied
          expect(text).toContain('Not confirmed on a real deployment');
          expect(text).toContain('this level cannot be applied');
        } else {
          expect(text).toContain('Seen on a Cloud development tenant');
          expect(text).toContain('does not check a revision');
          expect(text).toContain('It is read back after the write.');
        }
        // the word of the last level is "hard stop", and no other word is used for it
        expect(JSON.stringify(entry)).not.toMatch(/kill.?switch/i);
        // the hard stop sentence is the library's, never the check file's
        expect(text).not.toContain(SECURITY_HARD_STOP_SENTENCE);
      }
    }
  );

  it.each([
    'journey.session-not-gated',
    'journey.gate-outcome-reaches-success',
  ] as const)(
    '%s lists every level of a journey that something calls, and the hard stop is the third',
    async (id) => {
      expect(await levelsOf(id, reportedBy[id](1))).toEqual([1, 2, 3]);
    }
  );

  it.each(WITH_LEVELS)(
    '%s lists level 1 for a journey that nothing calls, as an assisted write of inner tree only',
    async (id) => {
      const finding = await findingOf(id, reportedBy[id](0));
      const plans = securityMitigationPlansOf(finding);
      expect(
        plans.map((plan) => [plan.level, plan.hardStop ?? false, plan.strategy])
      ).toEqual([
        [1, false, 'assisted'],
        // level 2 is not on the list of writes, so it is done by hand
        [2, false, 'manual'],
        [3, true, 'assisted'],
      ]);
      expect(plans[0].steps.map((step) => [step.path, step.writes])).toEqual([
        ['innerTreeOnly', true],
      ]);
    }
  );

  it.each(WITH_LEVELS)(
    '%s says at level 1 that a journey that nothing calls can then not be started at all',
    (id) => {
      const [first] = checkOf(id).mitigation.map((entry) =>
        (entry.preconditions ?? []).map((item) => item.message).join(' ')
      );
      expect(first).toContain('can then not be started at all');
    }
  );

  it.each(WITH_LEVELS)(
    '%s makes the finding go away at each level that applies to it',
    async (id) => {
      const data = reportedBy[id](0);
      for (const entry of checkOf(id).mitigation) {
        const writes = interpretSecurityScript(
          entry.script ?? [],
          data,
          { policy: {}, param: {} },
          true
        );
        expect(writes).toHaveLength(1);
        const changed = { ...data, [writes[0].path!]: writes[0].to };
        expect(
          (
            await runSecurityChecks({
              checks: [checkOf(id)],
              readSource: () => [changed],
            })
          ).findings
        ).toEqual([]);
      }
    }
  );

  it.each(
    WITH_LEVELS.flatMap((id) =>
      (checkOf(id).tests ?? [])
        .filter((fixture) => fixture.expect === 'finding')
        .map((fixture) => [`${id}: ${fixture.name}`, id, fixture.data] as const)
    )
  )(
    'plans a ready mitigation at every level that the finding lists for %s, once what names the journey is read',
    async (_name, id, data) => {
      const state = StateImpl({
        deploymentType: 'cloud',
        host: 'https://example.invalid/am',
        realm: 'alpha',
      });
      const readSource = () => structuredClone(data);
      const { findings } = await scanSecurity({
        state,
        realm: 'alpha',
        versions: { lib: NEWEST_VERSION },
        checks: [id],
        readSource: readSource as never,
      });
      expect(findings.length).toBeGreaterThan(0);
      for (const finding of findings)
        for (const { level, hardStop } of finding.mitigation) {
          const [{ plan }] = await resolveSecurityWritePlansDetailed({
            findings: [finding],
            loaded,
            policy: policyJson as Record<string, unknown>,
            deployment: 'cloud',
            realm: '/alpha',
            readSource: readSource as never,
            // the hard stop is asked for by its word
            level: hardStop ? 'hard-stop' : level,
            readReferences: async () => [],
          });
          expect(plan.status).toBe('ready');
          expect(plan.level).toBe(level);
          expect(plan.simulation).toEqual({
            clears: true,
            remaining: 0,
            assertsOk: true,
          });
        }
    }
  );

  it.each(WITH_LEVELS)(
    '%s says at level 1 to allow two minutes, and at the hard stop that callers fail',
    (id) => {
      const [first, , third] = checkOf(id).mitigation.map((entry) =>
        (entry.preconditions ?? []).map((item) => item.message).join(' ')
      );
      expect(first).toContain('about two minutes after the change');
      expect(third).toContain('a journey that evaluates it fails');
    }
  );

  it.each(WITH_LEVELS)('%s can be undone at every level', (id) => {
    expect(checkOf(id).mitigation.map((entry) => entry.reversible)).toEqual([
      true,
      true,
      true,
    ]);
  });

  it('has a row for level 1 and for the hard stop of each of them, and none for level 2', () => {
    for (const id of WITH_LEVELS)
      expect(
        ALLOWED_SECURITY_WRITES.filter((row) => row.check === id).map((row) => [
          row.path,
          row.from,
          row.to,
        ])
      ).toEqual([
        ['innerTreeOnly', false, true],
        ['enabled', true, false],
      ]);
  });
});
