/**
 * Run tests
 *
 *        npm run test:only Journeys/Checks
 *
 * The seventeen bundled journey checks together: what the analysis reports for the synthetic controls, which journeys
 * are never reported, and that every journey is reported by at most one of the ten session-gate checks (the more
 * specific finding wins). Three further checks, `journey.lockout-unlock-unconditional`,
 * `journey.account-change-ungated` and `journey.account-change-ungated-session-bound`, ask a different question (an
 * unconditional unlock, or an ungated account change, session-bound or not) and can fire alongside a session-gate
 * finding. `journey.no-anti-automation-signal` is a different question again and only ever fires where the ten
 * session-gate checks are silent, on a journey verdict `GATED`. The last three, built on the lockout-coverage
 * analysis of a journey's own failing credential-check path (`journey.lockout-unbounded-guessing`,
 * `journey.lockout-not-enforced` and `journey.lockout-realm-fallback-diluted`), ask yet another question again and
 * can also fire alongside a session-gate finding, or each other. The fixtures inside each check file show one check
 * at a time; these tests run all seventeen over the same records.
 */
import {
  config,
  CONTROLS,
  FAILURE,
  journey,
  JOURNEY_CHECKS,
  journeyFindings,
  realmOf,
  ref,
  snapshot,
  SUCCESS,
} from '../../../test/utils/SecurityJourneyKit';
import { runSecurityChecks } from '../Evaluate';
import {
  analyzeSessionGates,
  type SessionGateRecord,
  type SessionGateVerdict,
} from './Analysis';

const record = (
  _id: string,
  fields: Partial<SessionGateRecord> = {}
): SessionGateRecord => ({
  _id,
  enabled: true,
  innerTreeOnly: false,
  transactionalOnly: false,
  noSession: false,
  mustRun: false,
  verdict: 'GATED',
  identitySource: false,
  createsAccount: false,
  sessionBound: false,
  denyReachesSuccess: false,
  callers: 0,
  path: [],
  opaqueNodes: 0,
  // passwordGate false and antiAutomationSignal true by default, so that a fixture of the
  // other ten checks never trips the eleventh (passwordGate true, antiAutomationSignal false) by accident
  passwordGate: false,
  antiAutomationSignal: true,
  ...fields,
});

const VERDICTS: SessionGateVerdict[] = [
  'GATED',
  'PROBABLY_GATED',
  'UNGATED_POSSIBLE',
  'UNGATED_DEFINITE',
  'GATE_CONDITION',
  'NO_SUCCESS_PATH',
  'EMAIL_LINK_NOT_BOUND',
];

describe('the journey checks', () => {
  it('are the nine of the first slice, the email link, and the seven others, each with a unique id', () => {
    expect(JOURNEY_CHECKS.map((check) => check.id).sort()).toEqual([
      'journey.account-change-ungated',
      'journey.account-change-ungated-session-bound',
      'journey.custom-gate-undeclared',
      'journey.email-link-not-bound',
      'journey.gate-condition-reaches-success',
      'journey.gate-outcome-reaches-success',
      'journey.inner-journey-directly-callable',
      'journey.lockout-not-enforced',
      'journey.lockout-realm-fallback-diluted',
      'journey.lockout-unbounded-guessing',
      'journey.lockout-unlock-unconditional',
      'journey.no-anti-automation-signal',
      'journey.open-registration-session',
      'journey.session-bound-ungated',
      'journey.session-gate-unverifiable',
      'journey.session-not-gated',
      'journey.session-not-gated-no-subject',
    ]);
  });

  it('report the controls of the analysis as the research prototype judged them', async () => {
    const realm = realmOf(Object.keys(CONTROLS));
    expect(await journeyFindings(analyzeSessionGates(realm))).toEqual({
      // the incident, a CAPTCHA that proves nothing and a lookup that is not a login
      'ctl-incident-username-only': ['journey.session-not-gated'],
      'ctl-captcha-only': ['journey.session-not-gated'],
      'ctl-identify-only': ['journey.session-not-gated'],
      // a gate whose False outcome leads to Success
      'ctl-gate-false-to-success': ['journey.gate-outcome-reaches-success'],
      // a parent that trusts a fragment without a gate, and the fragment that others evaluate
      'ctl-parent-trusts-ungated-inner': ['journey.session-not-gated'],
      'ctl-inner-ungated': ['journey.inner-journey-directly-callable'],
      // a correct login: no bypass, but a password check with no anti-automation signal
      'ctl-correct-login': ['journey.no-anti-automation-signal'],
      // clean: a parent of a correct login, no session issued, disabled
    });
  });

  it.each([
    ['disabled', { enabled: false }],
    ['inner tree only', { innerTreeOnly: true }],
    ['transactional only', { transactionalOnly: true }],
    ['no session', { noSession: true }],
  ] as [string, Partial<SessionGateRecord>][])(
    'never report a journey that is %s, whatever the verdict says',
    async (_name, flag) => {
      const records = VERDICTS.flatMap((verdict, index) =>
        [false, true].flatMap((flagged) =>
          [
            {},
            { identitySource: true },
            { identitySource: true, createsAccount: true },
            { sessionBound: true },
            { callers: 2 },
            { denyReachesSuccess: true },
            { opaqueNodes: 1 },
          ].map((fields, at) =>
            record(`v${index}-${flagged}-${at}`, {
              verdict,
              ...fields,
              ...(flagged ? flag : {}),
            })
          )
        )
      );
      const reported = await journeyFindings(records);
      for (const [id] of Object.entries(reported))
        expect(id.includes('-true-')).toBe(false);
      // and the same records without the flag are reported, so the test would notice a check that reports nothing
      expect(Object.keys(reported).length).toBeGreaterThan(20);
    }
  );

  it('report every other journey exactly once or not at all, whatever the combination of flags', async () => {
    const records: SessionGateRecord[] = [];
    const bool = [false, true];
    for (const verdict of VERDICTS)
      for (const identitySource of bool)
        for (const createsAccount of bool)
          for (const sessionBound of bool)
            for (const denyReachesSuccess of bool)
              for (const callers of [0, 2])
                for (const opaqueNodes of [0, 1])
                  records.push(
                    record(
                      [
                        verdict,
                        identitySource,
                        createsAccount,
                        sessionBound,
                        denyReachesSuccess,
                        callers,
                        opaqueNodes,
                      ].join('/'),
                      {
                        verdict,
                        identitySource,
                        createsAccount,
                        sessionBound,
                        denyReachesSuccess,
                        callers,
                        opaqueNodes,
                      }
                    )
                  );
    const reported = await journeyFindings(records);
    const wrong: string[] = [];
    for (const one of records) {
      const ids = reported[one._id] ?? [];
      const expected = one.denyReachesSuccess
        ? ['journey.gate-outcome-reaches-success']
        : one.verdict === 'GATE_CONDITION'
          ? ['journey.gate-condition-reaches-success']
          : one.verdict === 'UNGATED_POSSIBLE'
            ? ['journey.session-gate-unverifiable']
            : one.verdict === 'PROBABLY_GATED'
              ? ['journey.custom-gate-undeclared']
              : one.verdict === 'EMAIL_LINK_NOT_BOUND'
                ? ['journey.email-link-not-bound']
                : one.verdict !== 'UNGATED_DEFINITE'
                  ? []
                  : one.createsAccount
                    ? ['journey.open-registration-session']
                    : one.sessionBound
                      ? ['journey.session-bound-ungated']
                      : one.identitySource
                        ? ['journey.session-not-gated']
                        : one.callers > 0
                          ? ['journey.inner-journey-directly-callable']
                          : ['journey.session-not-gated-no-subject'];
      if (JSON.stringify(ids) !== JSON.stringify(expected))
        wrong.push(`${one._id}: ${ids} instead of ${expected}`);
    }
    expect(wrong).toEqual([]);
    expect(records).toHaveLength(7 * 2 ** 4 * 2 * 2);
  });

  it('report a journey that rests on a custom node as info and the same graph with a doubt as review', async () => {
    const run = async (nodeType: string, unreadable: string[] = []) =>
      journeyFindings(
        analyzeSessionGates(
          snapshot(
            [
              journey('j', 'u', {
                u: ref('ValidatedUsernameNode', { outcome: 'x' }),
                x: ref(nodeType, { true: SUCCESS, false: FAILURE }),
              }),
            ],
            [config('u', ['outcome'])],
            unreadable
          )
        )
      );
    // a script that was read: probably the gate, info
    expect(await run('ScriptedDecisionNode')).toEqual({
      j: ['journey.custom-gate-undeclared'],
    });
    // the same graph where the node cannot be read, or the table does not know its type: review
    expect(await run('ScriptedDecisionNode', ['x'])).toEqual({
      j: ['journey.session-gate-unverifiable'],
    });
    expect(await run('NodeTypeOfTomorrow')).toEqual({
      j: ['journey.session-gate-unverifiable'],
    });
  });

  it('report a script and a doubt in series as review, whichever comes first, and two scripts in series as info', async () => {
    const run = async (
      first: string,
      second: string,
      unreadable: string[] = []
    ) =>
      journeyFindings(
        analyzeSessionGates(
          snapshot(
            [
              journey('j', 'u', {
                u: ref('ValidatedUsernameNode', { outcome: 'x' }),
                x: ref(first, { true: 'y', false: FAILURE }),
                y: ref(second, { true: SUCCESS, false: FAILURE }),
              }),
            ],
            [config('u', ['outcome'])],
            unreadable
          )
        )
      );
    const review = { j: ['journey.session-gate-unverifiable'] };
    // the script, then a node of a type that the table does not know, and the other way round
    expect(await run('ScriptedDecisionNode', 'NodeTypeOfTomorrow')).toEqual(
      review
    );
    expect(await run('NodeTypeOfTomorrow', 'ScriptedDecisionNode')).toEqual(
      review
    );
    // the script, then a gate that could not be read, and the other way round
    expect(
      await run('ScriptedDecisionNode', 'IdentityStoreDecisionNode', ['y'])
    ).toEqual(review);
    expect(
      await run('IdentityStoreDecisionNode', 'ScriptedDecisionNode', ['x'])
    ).toEqual(review);
    // the script, then a gate whose stored outcomes match none of its pass outcomes
    expect(
      await run('ScriptedDecisionNode', 'SocialProviderHandlerNode')
    ).toEqual(review);
    // two nodes that are custom on purpose stay info
    expect(await run('ScriptedDecisionNode', 'RESTNode')).toEqual({
      j: ['journey.custom-gate-undeclared'],
    });
  });

  it('report the gate condition alone when a path of the journey also rests on a doubt', async () => {
    const run = async (extra: Record<string, ReturnType<typeof ref>>) =>
      journeyFindings(
        analyzeSessionGates(
          snapshot(
            [
              journey('j', 'c', {
                c: ref('ChoiceCollectorNode', {
                  cond: 'g',
                  ...Object.fromEntries(
                    Object.keys(extra).map((id) => ['via-' + id, id])
                  ),
                }),
                g: ref('IdentityStoreDecisionNode', {
                  TRUE: SUCCESS,
                  FALSE: FAILURE,
                  LOCKED: FAILURE,
                  CANCELLED: FAILURE,
                  EXPIRED: SUCCESS,
                }),
                ...extra,
              }),
            ],
            [
              config('c', [
                'cond',
                ...Object.keys(extra).map((id) => 'via-' + id),
              ]),
              config('g', ['TRUE', 'FALSE', 'LOCKED', 'CANCELLED', 'EXPIRED']),
            ]
          )
        )
      );
    expect(await run({})).toEqual({
      j: ['journey.gate-condition-reaches-success'],
    });
    expect(await run({ x: ref('NodeTypeOfTomorrow', { o: SUCCESS }) })).toEqual(
      {
        j: ['journey.gate-condition-reaches-success'],
      }
    );
    expect(
      await run({
        x: ref('ScriptedDecisionNode', { true: SUCCESS, false: FAILURE }),
      })
    ).toEqual({ j: ['journey.gate-condition-reaches-success'] });
  });

  it('give the same finding, with the same fingerprint, for every order in which the platform lists the outcomes', async () => {
    const fingerprints = async (order: string[]) => {
      const connections = Object.fromEntries(
        order.map((name) => [name, 'n' + name])
      );
      const result = await runSecurityChecks({
        checks: JOURNEY_CHECKS,
        readSource: () =>
          structuredClone(
            analyzeSessionGates(
              snapshot(
                [
                  journey('tie', 'u', {
                    u: ref('ValidatedUsernameNode', { outcome: 'd' }),
                    d: ref('ChoiceCollectorNode', connections),
                    na: ref('SetStateNode', { outcome: SUCCESS }),
                    nb: ref('SetStateNode', { outcome: SUCCESS }),
                  }),
                ],
                [
                  config('u', ['outcome']),
                  config('d', order),
                  config('na', ['outcome']),
                  config('nb', ['outcome']),
                ]
              )
            )
          ),
      });
      return result.findings.map((finding) => [
        finding.check,
        finding.fingerprint,
        finding.evidence,
      ]);
    };
    const first = await fingerprints(['a', 'b']);
    expect(first).toHaveLength(1);
    expect(first[0][0]).toBe('journey.session-not-gated');
    expect(await fingerprints(['b', 'a'])).toEqual(first);
  });

  it('rate a journey that has no gate by how sure the path is and what it names', () => {
    const risk = Object.fromEntries(
      JOURNEY_CHECKS.map((check) => [check.id, check.risk])
    );
    expect(risk).toEqual({
      'journey.gate-outcome-reaches-success': 'critical',
      'journey.session-not-gated': 'critical',
      'journey.session-not-gated-no-subject': 'high',
      'journey.open-registration-session': 'medium',
      'journey.gate-condition-reaches-success': 'medium',
      'journey.inner-journey-directly-callable': 'low',
      'journey.session-bound-ungated': 'review',
      'journey.session-gate-unverifiable': 'review',
      'journey.custom-gate-undeclared': 'info',
      'journey.email-link-not-bound': 'review',
      'journey.lockout-unlock-unconditional': 'critical',
      'journey.account-change-ungated': 'critical',
      'journey.account-change-ungated-session-bound': 'review',
      'journey.no-anti-automation-signal': 'info',
      'journey.lockout-unbounded-guessing': 'critical',
      'journey.lockout-not-enforced': 'high',
      'journey.lockout-realm-fallback-diluted': 'medium',
    });
  });
});
