/**
 * Run tests
 *
 *        npm run test:only Baseline.journeys
 *
 * A baseline through the whole scan and the bundled checks, over made-up journeys and one setting: a finding is accepted,
 * the realm or the policy is changed, and the realm is scanned again. No tenant, no recording.
 */
import StateImpl from '../../shared/State';
import {
  config,
  FAILURE,
  journey,
  JOURNEY_CHECKS,
  ref,
  SUCCESS,
} from '../../test/utils/SecurityJourneyKit';
import {
  countingReaders,
  type JourneysWorld,
} from '../../test/utils/SecurityScopedJourneysKit';
import { acceptSecurityBaseline } from './Baseline';
import { findSecurityFinding } from './Find';
import { scanSecurity } from './SecurityOps';
import type { SecurityBaseline, SecurityScanReport } from './SecurityTypes';
import { readJourneysSecuritySource } from './Sources/Journeys';

const state = StateImpl({
  deploymentType: 'cloud',
  host: 'https://example.invalid/am',
  realm: 'alpha',
});
const NOW = new Date('2026-12-23T12:00:00.000Z');
const ALL = JOURNEY_CHECKS.map((check) => check.id);

type Nodes = Parameters<typeof journey>[2];
type Config = ReturnType<typeof config>;

/** A journey that starts at the node `<name>.u`. */
const tree = (
  name: string,
  nodes: Nodes,
  flags: Partial<Record<string, unknown>> = {}
) => ({ ...journey(name, Object.keys(nodes)[0], nodes), ...flags });

const world = (
  trees: unknown[],
  configs: Config[],
  extra: Partial<JourneysWorld> = {}
): JourneysWorld => ({
  trees,
  bulk: configs,
  singles: new Map(configs.map((each) => [each._id, each])),
  ...extra,
});

/** A username node, and what follows it. */
const user = (to: string, displayName?: string) => ({
  ...ref('ValidatedUsernameNode', { outcome: to }),
  ...(displayName ? { displayName } : {}),
});
const userConfig = (id: string) => config(id, ['outcome']);

/** A message page that leads to Success either way: no gate. */
const message = () =>
  ref('MessageNode', { true: SUCCESS, false: SUCCESS }) as ReturnType<
    typeof ref
  >;
const messageConfig = (id: string) => config(id, ['true', 'false']);

const inner = (name: string, next: string = SUCCESS) => ({
  ref: ref('InnerTreeEvaluatorNode', { true: next, false: FAILURE }),
  config: (id: string) => config(id, ['true', 'false'], { tree: name }),
});

/** `main` asks for a username and lets the caller in. */
const open = () =>
  world([tree('main', { u: user(SUCCESS) })], [userConfig('u')]);

const scan = (
  of: JourneysWorld,
  baseline?: SecurityBaseline,
  checks: string[] = ALL
): Promise<SecurityScanReport> =>
  scanSecurity({
    state,
    realm: 'alpha',
    versions: { lib: '5.0.0-72' },
    checks,
    now: NOW,
    baseline,
    readSource: () =>
      readJourneysSecuritySource(
        { state },
        countingReaders(of).readers
      ) as Promise<unknown>,
  });

/** The baseline of a scan of a world, with every finding accepted. */
async function accepted(of: JourneysWorld): Promise<SecurityBaseline> {
  const report = await scan(of);
  return report.findings.reduce(
    (baseline, finding) =>
      acceptSecurityBaseline(baseline, {
        id: finding.id,
        reason: 'reviewed',
        owner: 'owner',
        now: NOW,
      }),
    report.nextBaseline
  );
}

/** Each finding of a report, as its check, subject and status. */
const statuses = (report: SecurityScanReport) =>
  report.findings
    .map(
      (finding) => `${finding.check} ${finding.subject.id} ${finding.status}`
    )
    .sort();

const findingOf = (report: SecurityScanReport, subject: string) =>
  report.findings.find((finding) => finding.subject.id === subject);

describe('a journey that was accepted, scanned again', () => {
  it('stays acknowledged when nothing changed, and when its nodes are renamed', async () => {
    const baseline = await accepted(open());
    expect(statuses(await scan(open(), baseline))).toEqual([
      'journey.session-not-gated main acknowledged',
    ]);
    const renamed = await scan(
      world(
        [tree('main', { u: user(SUCCESS, 'Who are you') })],
        [userConfig('u')]
      ),
      baseline
    );
    expect(statuses(renamed)).toEqual([
      'journey.session-not-gated main acknowledged',
    ]);
    expect(findingOf(renamed, 'main')).not.toHaveProperty('newSteps');
  });

  it('is reopened by a new way to Success, which it names', async () => {
    const baseline = await accepted(open());
    const report = await scan(
      world(
        [tree('main', { u: user('m'), m: message() })],
        [userConfig('u'), messageConfig('m')]
      ),
      baseline
    );
    expect(statuses(report)).toEqual([
      'journey.session-not-gated main reopened',
    ]);
    expect(findingOf(report, 'main').newSteps.length).toBeGreaterThan(0);
    expect(report.exitCode).toBe(1);
  });

  it('keeps the acceptance when a script on its way is edited, and is marked changed', async () => {
    const scripted = (source: string) =>
      world(
        [
          tree('main', {
            u: user('s'),
            s: ref('ScriptedDecisionNode', { true: SUCCESS }),
          }),
        ],
        [userConfig('u'), config('s', ['true'], { script: 'sc' })],
        { scripts: [{ _id: 'sc', name: 'decide', script: source }] }
      );
    const baseline = await accepted(scripted('outcome = "true";'));
    const report = await scan(scripted('outcome = "true"; // later'), baseline);
    expect(report.findings.map((finding) => finding.status)).toEqual([
      'acknowledged',
    ]);
    expect(findingOf(report, 'main').changed).toEqual(['script:sc']);
    expect(report.exitCode).toBe(0);
  });

  /** What `main` does when its inner journey `child` succeeds. */
  const AFTER_CHILD = {
    success: { next: SUCCESS, nodes: {}, configs: [], trees: [] },
    step: {
      next: 'n',
      nodes: { n: message() },
      configs: [messageConfig('n')],
      trees: [],
    },
    'inner journey': {
      next: 'n',
      nodes: { n: inner('second').ref },
      configs: [inner('second').config('n'), userConfig('su')],
      trees: [tree('second', { su: user(SUCCESS) })],
    },
  };

  it.each([
    ['', 'success', false],
    [', also when it can only be called by another journey', 'success', true],
    [', when another step of the caller follows it', 'step', false],
    [', when another inner journey follows it', 'inner journey', false],
  ] as const)(
    'is reopened by a new way inside its inner journey%s',
    async (_also, after, innerTreeOnly) => {
      const then = AFTER_CHILD[after];
      const call = inner('child', then.next);
      const nested = (child: Nodes, configs: Config[]) =>
        world(
          [
            tree('main', { u: user('i'), i: call.ref, ...then.nodes }),
            tree('child', child, { innerTreeOnly }),
            ...then.trees,
          ],
          [userConfig('u'), call.config('i'), ...then.configs, ...configs]
        );
      const baseline = await accepted(
        nested({ cu: user(SUCCESS) }, [userConfig('cu')])
      );
      const report = await scan(
        nested({ cu: user('cm'), cm: message() }, [
          userConfig('cu'),
          messageConfig('cm'),
        ]),
        baseline
      );
      const main = findingOf(report, 'main');
      expect(main.status).toBe('reopened');
      expect(main.newSteps.length).toBeGreaterThan(0);
      expect(main.newSteps.every((step) => step.startsWith('child: '))).toBe(
        true
      );
    }
  );

  it('is superseded when another journey check reports the journey', async () => {
    const baseline = await accepted(open());
    const report = await scan(
      world([tree('main', { u: message() })], [messageConfig('u')]),
      baseline
    );
    expect(statuses(report)).toEqual([
      'journey.session-not-gated-no-subject main new',
    ]);
    expect(report.gone.map((record) => [record.check, record.gone])).toEqual([
      [
        'journey.session-not-gated',
        {
          outcome: 'superseded',
          date: '2026-12-23',
          check: 'journey.session-not-gated-no-subject',
        },
      ],
    ]);
    expect(report.findings[0].supersedes).toEqual([report.gone[0].id]);
    expect(report.summary.byStatus.superseded).toBe(1);
  });

  it('is left as it is when the journey checks did not all run', async () => {
    const baseline = await accepted(open());
    const report = await scan(
      world([tree('main', { u: message() })], [messageConfig('u')]),
      baseline,
      ['journey.session-not-gated']
    );
    expect(report.gone).toEqual([]);
    expect(report.nextBaseline.findings).toEqual(baseline.findings);
  });

  it('is left as it is when a node of it cannot be read', async () => {
    const baseline = await accepted(open());
    const report = await scan(
      world([tree('main', { u: user(SUCCESS) })], [], {
        failing: new Set(['u']),
      }),
      baseline
    );
    expect(report.gone).toEqual([]);
    expect(report.findings.every((finding) => !finding.supersedes)).toBe(true);
    for (const [id, record] of Object.entries(baseline.findings))
      expect(report.nextBaseline.findings[id]).toEqual(record);
    // and the acceptance counts again when the node can be read again
    expect(statuses(await scan(open(), report.nextBaseline))).toContain(
      'journey.session-not-gated main acknowledged'
    );
  });

  it('is resolved when the journey is closed, and reopened when it is opened again', async () => {
    const baseline = await accepted(open());
    const closed = world(
      [
        tree('main', {
          u: user('p'),
          p: ref('ValidatedPasswordNode', { outcome: 'd' }),
          d: ref('IdentityStoreDecisionNode', {
            TRUE: SUCCESS,
            FALSE: FAILURE,
          }),
        }),
      ],
      [userConfig('u'), userConfig('p'), config('d', ['TRUE', 'FALSE'])]
    );
    const report = await scan(closed, baseline);
    // the session-not-gated finding does not just resolve: the password gate this
    // journey now has is a new, real finding on the same subject, so the old one
    // is superseded rather than plainly resolved
    expect(statuses(report)).toEqual([
      'journey.no-anti-automation-signal main new',
    ]);
    expect(report.gone.map((record) => record.gone.outcome)).toEqual([
      'superseded',
    ]);
    expect(statuses(await scan(open(), report.nextBaseline))).toEqual([
      'journey.session-not-gated main reopened',
    ]);
  });

  it('has the same status when it is looked up by its id', async () => {
    const baseline = await accepted(open());
    // a rename: acknowledged by the ways, where the fingerprint alone would reopen it
    const renamed = world(
      [tree('main', { u: user(SUCCESS, 'Who are you') })],
      [userConfig('u')]
    );
    const [reported] = (await scan(renamed, baseline)).findings;
    const found = await findSecurityFinding({
      state,
      realm: 'alpha',
      id: reported.id,
      versions: { lib: '5.0.0-72' },
      now: NOW,
      baseline,
      readSource: () =>
        readJourneysSecuritySource(
          { state },
          countingReaders(renamed).readers
        ) as Promise<unknown>,
      listers: { journeys: () => ({ ids: ['main'] }) },
      readRealms: async () => ['/alpha'],
    });
    expect(found.findings.map((finding) => finding.status)).toEqual([
      reported.status,
    ]);
    expect(reported.status).toBe('acknowledged');
  });
});

describe('a setting that was accepted, scanned under another policy', () => {
  /** One password policy, whose length validator asks for 8 characters. */
  const scanUnder = (
    minLength: number,
    baseline?: SecurityBaseline,
    pruneBaseline: boolean = false
  ): Promise<SecurityScanReport> =>
    scanSecurity({
      state,
      realm: 'alpha',
      versions: { lib: '5.0.0-72' },
      checks: ['password.min-length'],
      policy: { password: { minLength } },
      now: NOW,
      baseline,
      pruneBaseline,
      readSource: () => ({
        validator: [
          { type: 'length-based', enabled: true, minPasswordLength: 8 },
        ],
      }),
    });

  it('is withdrawn while the policy asks for no more, is kept by pruning, and is acknowledged again after', async () => {
    const first = await scanUnder(12);
    const baseline = acceptSecurityBaseline(first.nextBaseline, {
      id: first.findings[0].id,
      reason: 'reviewed',
      owner: 'owner',
      now: NOW,
    });
    const lowered = await scanUnder(6, baseline, true);
    expect(lowered.gone.map((record) => record.gone.outcome)).toEqual([
      'withdrawn',
    ]);
    expect(lowered.summary.byStatus.withdrawn).toBe(1);
    expect(Object.keys(lowered.nextBaseline.findings)).toHaveLength(1);
    const raised = await scanUnder(12, lowered.nextBaseline);
    expect(raised.findings.map((finding) => finding.status)).toEqual([
      'acknowledged',
    ]);
  });
});
