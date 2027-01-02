import { leastCpuMilliseconds } from '../../../test/utils/CpuTime';
import {
  config,
  CONTROLS,
  FAILURE,
  journey,
  realmOf,
  ref,
  snapshot,
  SUCCESS,
} from '../../../test/utils/SecurityJourneyKit';
import {
  analyzeSessionGates,
  SESSION_GATE_LIMITS,
  type SessionGateJourney,
  type SessionGateNode,
  type SessionGateRecord,
  type SessionGateSnapshot,
} from './Analysis';
import {
  classifyNodeType,
  NODE_CLASSIFICATION,
  type NodeClassificationRow,
} from './NodeClassification';

const analyze = analyzeSessionGates;
const byId = (records: SessionGateRecord[]) =>
  Object.fromEntries(records.map((record) => [record._id, record]));
/** The one record of a snapshot that holds one journey. */
const only = (
  data: SessionGateSnapshot,
  options?: Parameters<typeof analyzeSessionGates>[1]
): SessionGateRecord => {
  const records = analyze(data, options);
  expect(records).toHaveLength(1);
  return records[0];
};
const username = (to: string) => ref('ValidatedUsernameNode', { outcome: to });
const GATE = 'IdentityStoreDecisionNode';
const gateOutcomes = (pass: string, other: string) => ({
  TRUE: pass,
  FALSE: other,
  LOCKED: other,
  CANCELLED: other,
  EXPIRED: other,
});
const GATE_IDS = ['TRUE', 'FALSE', 'LOCKED', 'CANCELLED', 'EXPIRED'];

describe('the synthetic controls of the research prototype', () => {
  it.each([
    [
      'ctl-incident-username-only',
      'ctl-incident-username-only',
      { verdict: 'UNGATED_DEFINITE', identitySource: true, deny: false },
    ],
    [
      'ctl-gate-false-to-success',
      'ctl-gate-false-to-success',
      { verdict: 'UNGATED_DEFINITE', identitySource: true, deny: true },
    ],
    [
      'ctl-correct-login',
      'ctl-correct-login',
      { verdict: 'GATED', identitySource: false, deny: false },
    ],
    [
      'ctl-parent-trusts-ungated-inner',
      'ctl-parent-trusts-ungated-inner',
      { verdict: 'UNGATED_DEFINITE', identitySource: true, deny: false },
    ],
    [
      'ctl-parent-trusts-ungated-inner',
      'ctl-inner-ungated',
      {
        verdict: 'UNGATED_DEFINITE',
        identitySource: false,
        deny: false,
        callers: 1,
      },
    ],
    [
      'ctl-parent-with-gated-inner',
      'ctl-parent-with-gated-inner',
      { verdict: 'GATED', identitySource: false, deny: false },
    ],
    [
      'ctl-parent-with-gated-inner',
      'ctl-correct-login',
      { verdict: 'GATED', identitySource: false, deny: false, callers: 1 },
    ],
    [
      'ctl-incident-nosession',
      'ctl-incident-nosession',
      { verdict: 'UNGATED_DEFINITE', identitySource: true, deny: false },
    ],
    [
      'ctl-incident-disabled',
      'ctl-incident-disabled',
      { verdict: 'UNGATED_DEFINITE', identitySource: true, deny: false },
    ],
    [
      'ctl-captcha-only',
      'ctl-captcha-only',
      { verdict: 'UNGATED_DEFINITE', identitySource: true, deny: false },
    ],
    [
      'ctl-identify-only',
      'ctl-identify-only',
      { verdict: 'UNGATED_DEFINITE', identitySource: true, deny: false },
    ],
  ])(
    'control %s, journey %s: %j',
    (control, name, expected: Record<string, unknown>) => {
      const record = byId(analyze(CONTROLS[control]))[name];
      expect(record).toMatchObject({
        verdict: expected.verdict,
        identitySource: expected.identitySource,
        denyReachesSuccess: expected.deny,
        callers: expected.callers ?? 0,
      });
    }
  );

  it('keeps the flags of the journey in the record, so that a later change can set them', () => {
    const records = byId(analyze(realmOf(Object.keys(CONTROLS))));
    expect(records['ctl-incident-nosession']).toMatchObject({
      noSession: true,
      enabled: true,
      innerTreeOnly: false,
    });
    expect(records['ctl-incident-disabled']).toMatchObject({
      enabled: false,
      noSession: false,
    });
  });

  it('shows the path of the incident and the wrong outcome of the gate', () => {
    expect(only(CONTROLS['ctl-incident-username-only']).path).toEqual([
      'ValidatedUsernameNode[ValidatedUsernameNode]outcome',
    ]);
    expect(only(CONTROLS['ctl-gate-false-to-success']).path).toEqual([
      'ValidatedUsernameNode[ValidatedUsernameNode]outcome',
      'ValidatedPasswordNode[ValidatedPasswordNode]outcome',
      'IdentityStoreDecisionNode[IdentityStoreDecisionNode]FALSE',
    ]);
    expect(only(CONTROLS['ctl-correct-login']).path).toEqual([]);
  });

  it('answers the same for a journey alone as in a realm of many journeys, except for who calls it', () => {
    const together = byId(analyze(realmOf(Object.keys(CONTROLS))));
    for (const control of Object.keys(CONTROLS))
      for (const record of analyze(CONTROLS[control]))
        expect({ ...together[record._id], callers: 0 }).toEqual({
          ...record,
          callers: 0,
        });
  });
});

describe('passwordGate and antiAutomationSignal: the flags of journey.no-anti-automation-signal', () => {
  const through = (node: ReturnType<typeof ref>): SessionGateRecord =>
    only(
      snapshot(
        [journey('j', 'u', { u: username('x'), x: node })],
        [config('u', ['outcome'])]
      )
    );

  it.each([
    ['IdentityStoreDecisionNode', 'TRUE'],
    ['DataStoreDecisionNode', 'True'],
    ['LdapDecisionNode', 'TRUE'],
    ['ADDecisionNode', 'True'],
    ['PassthroughAuthenticationNode', 'Authenticated'],
  ])('counts %s among the password gate node types', (type, pass) => {
    expect(
      through(ref(type, { [pass]: SUCCESS, other: FAILURE })).passwordGate
    ).toBe(true);
  });

  it('does not count AgentDataStoreDecisionNode: it authenticates a machine client, not a human at a browser', () => {
    expect(
      through(
        ref('AgentDataStoreDecisionNode', { True: SUCCESS, False: FAILURE })
      ).passwordGate
    ).toBe(false);
  });

  it('does not count a gate that is not one of the password node types, for example WebAuthn', () => {
    expect(
      through(
        ref('WebAuthnAuthenticationNode', {
          Success: SUCCESS,
          Failure: FAILURE,
        })
      ).passwordGate
    ).toBe(false);
  });

  it('sets antiAutomationSignal only for the PingOne Protect node that itself performs a risk evaluation', () => {
    // Evaluation returns a risk evaluation and so is weak-signal; Initialize only starts signal
    // collection and Result only reports the outcome back to Protect after it was already decided,
    // so neither is itself a signal in this journey and both stay neutral.
    expect(
      through(
        ref('product-PingOneProtectEvaluationNode', {
          true: SUCCESS,
          false: FAILURE,
        })
      ).antiAutomationSignal
    ).toBe(true);
    expect(
      through(
        ref('product-PingOneProtectInitializeNode', {
          true: SUCCESS,
          false: FAILURE,
        })
      ).antiAutomationSignal
    ).toBe(false);
    expect(
      through(
        ref('product-PingOneProtectResultNode', {
          true: SUCCESS,
          false: FAILURE,
        })
      ).antiAutomationSignal
    ).toBe(false);
  });
});

describe('what a gate protects', () => {
  const login = (outcomes: Record<string, string>, extra = {}) =>
    snapshot(
      [journey('j', 'u', { u: username('g'), g: ref(GATE, outcomes) })],
      [config('u', ['outcome']), config('g', GATE_IDS, extra)]
    );

  it('does not follow a pass outcome, whatever the case of its id', () => {
    expect(only(login({ true: SUCCESS, false: FAILURE })).verdict).toBe(
      'GATED'
    );
    expect(only(login({ True: SUCCESS, False: FAILURE })).verdict).toBe(
      'GATED'
    );
  });

  it('accepts a pass outcome by its display name', () => {
    const data = snapshot(
      [
        journey('j', 'u', {
          u: username('g'),
          g: ref(GATE, { o1: SUCCESS, o2: FAILURE }),
        }),
      ],
      [
        config('u', ['outcome']),
        {
          _id: 'g',
          _outcomes: [
            { id: 'o1', displayName: 'True' },
            { id: 'o2', displayName: 'False' },
          ],
        },
      ]
    );
    expect(only(data).verdict).toBe('GATED');
  });

  it('reads the display name of an outcome from the first entry that has its id, and skips what is not an entry', () => {
    const gateWith = (outcomes: unknown) =>
      only(
        snapshot(
          [
            journey('j', 'u', {
              u: username('g'),
              g: ref(GATE, { o1: SUCCESS, o2: FAILURE }),
            }),
          ],
          [
            config('u', ['outcome']),
            { _id: 'g', _outcomes: outcomes } as SessionGateNode,
          ]
        )
      );
    // the first entry of an id says what the outcome is called, as it did when the entries were searched one by one
    expect(
      gateWith([
        null,
        { id: 7, displayName: 'True' },
        { id: 'o1', displayName: 'True' },
        { id: 'o1', displayName: 'Other' },
        { id: 'o2', displayName: 'False' },
      ]).verdict
    ).toBe('GATED');
    expect(
      gateWith([
        { id: 'o1', displayName: 'Other' },
        { id: 'o1', displayName: 'True' },
        { id: 'o2', displayName: 'False' },
      ]).verdict
    ).toBe('UNGATED_POSSIBLE');
    // an entry without a display name gives an empty one, not the one of a later entry
    expect(
      gateWith([{ id: 'o1' }, { id: 'o1', displayName: 'True' }]).verdict
    ).toBe('UNGATED_POSSIBLE');
    // a node whose outcomes are not a list is read as one without outcomes
    for (const notAList of ['not a list', 42, { id: 'o1' }, undefined])
      expect(gateWith(notAList).verdict).toBe('UNGATED_POSSIBLE');
  });

  it('answers at once for a node with 50,000 outcomes, stored and wired, none of which is a pass outcome', () => {
    const connections: Record<string, string> = {};
    for (let at = 0; at < 50_000; at++) connections[`o${at}`] = FAILURE;
    const data = snapshot(
      [journey('j', 'u', { u: username('g'), g: ref(GATE, connections) })],
      [config('u', ['outcome']), config('g', Object.keys(connections))]
    );
    let record!: ReturnType<typeof only>;
    const milliseconds = leastCpuMilliseconds(() => {
      record = only(data);
    }, 2_000);
    expect(milliseconds).toBeLessThan(2_000);
    expect(record).toMatchObject({ verdict: 'NO_SUCCESS_PATH' });
  });

  it.each(['FALSE', 'LOCKED', 'Error', 'unlisted-outcome'])(
    'follows the outcome %s of a gate, so that a wrong wire is a path to Success',
    (outcome) => {
      const record = only(
        login({ TRUE: FAILURE, FALSE: FAILURE, [outcome]: SUCCESS })
      );
      expect(record).toMatchObject({
        verdict: 'UNGATED_DEFINITE',
        denyReachesSuccess: true,
      });
    }
  );

  it('does not call it a deny edge when the gate is passed correctly and an unrelated path is ungated', () => {
    const data = snapshot(
      [
        journey('j', 'u', {
          u: ref('ValidatedUsernameNode', { outcome: 'g', other: SUCCESS }),
          g: ref(GATE, gateOutcomes(SUCCESS, FAILURE)),
        }),
      ],
      [config('u', ['outcome', 'other']), config('g', GATE_IDS)]
    );
    expect(only(data)).toMatchObject({
      verdict: 'UNGATED_DEFINITE',
      denyReachesSuccess: false,
    });
  });

  it('follows a condition outcome and marks it, below an ungated path and above a gated journey', () => {
    expect(
      only(login({ ...gateOutcomes(SUCCESS, FAILURE), EXPIRED: SUCCESS }))
    ).toMatchObject({
      verdict: 'GATE_CONDITION',
      denyReachesSuccess: false,
    });
    const both = snapshot(
      [
        journey('j', 'u', {
          u: ref('ValidatedUsernameNode', { outcome: 'g', other: SUCCESS }),
          g: ref(GATE, { ...gateOutcomes(SUCCESS, FAILURE), EXPIRED: SUCCESS }),
        }),
      ],
      [config('u', ['outcome', 'other']), config('g', GATE_IDS)]
    );
    expect(only(both).verdict).toBe('UNGATED_DEFINITE');
  });

  it('reports a journey that cannot reach Success at all', () => {
    const data = snapshot(
      [journey('j', 'u', { u: username(FAILURE) })],
      [config('u', ['outcome'])]
    );
    expect(only(data)).toMatchObject({
      verdict: 'NO_SUCCESS_PATH',
      path: [],
    });
    expect(only(snapshot([journey('empty', 'missing', {})])).verdict).toBe(
      'NO_SUCCESS_PATH'
    );
  });

  it('counts the identity sources of the table, and not a conditional one', () => {
    const through = (type: string) =>
      only(
        snapshot(
          [
            journey('j', 'x', {
              x: ref(type, { outcome: SUCCESS }),
            }),
          ],
          [config('x', ['outcome'])]
        )
      );
    expect(through('ValidatedUsernameNode').identitySource).toBe(true);
    expect(through('IdentifyExistingUserNode').identitySource).toBe(true);
    expect(through('SetStateNode').identitySource).toBe(false);
    expect(through('ValidatedPasswordNode').identitySource).toBe(false);
  });

  it('notes that the path creates an account or starts from a session', () => {
    const through = (type: string) =>
      only(
        snapshot(
          [
            journey('j', 'u', {
              u: username('x'),
              x: ref(type, { outcome: SUCCESS }),
            }),
          ],
          [config('u', ['outcome']), config('x', ['outcome'])]
        )
      );
    expect(through('CreateObjectNode')).toMatchObject({
      createsAccount: true,
      sessionBound: false,
    });
    expect(through('SessionDataNode')).toMatchObject({
      createsAccount: false,
      sessionBound: true,
    });
    expect(through('PatchObjectNode')).toMatchObject({
      createsAccount: false,
      sessionBound: false,
    });
  });

  it('needs the object lookup of an Email Suspend node before it counts as a gate', () => {
    const suspend = (extra: Partial<SessionGateNode> | null) =>
      only(
        snapshot(
          [
            journey('j', 'u', {
              u: username('s'),
              s: ref('EmailSuspendNode', { outcome: SUCCESS }),
            }),
          ],
          [
            config('u', ['outcome']),
            ...(extra ? [config('s', ['outcome'], extra)] : []),
          ]
        )
      ).verdict;
    expect(suspend({ objectLookup: true })).toBe('GATED');
    expect(suspend({ objectLookup: false })).toBe('UNGATED_DEFINITE');
    expect(suspend(null)).toBe('UNGATED_DEFINITE');
  });
});

describe('a gate whose outcomes are not spelled as the table spells them', () => {
  const social = (
    outcomes: Record<string, string>,
    configuration: SessionGateNode[] = []
  ) =>
    snapshot(
      [
        journey('j', 'u', {
          u: username('s'),
          s: ref('SocialProviderHandlerNode', outcomes),
        }),
      ],
      [config('u', ['outcome']), ...configuration]
    );

  it('is a doubt when no outcome is a pass outcome of its type, so that a standard journey is not a wrong wire', () => {
    const record = only(
      social({ ACCOUNT_EXISTS: SUCCESS, NO_ACCOUNT: FAILURE })
    );
    // the outcomes look like a decision, but the node is a gate whose spelling is not known: possible, not a custom gate
    expect(record).toMatchObject({
      verdict: 'UNGATED_POSSIBLE',
      denyReachesSuccess: false,
      opaqueNodes: 1,
    });
  });

  it('is a gate when the display names of its outcomes say that they are the pass outcomes', () => {
    const data = social({ ACCOUNT_EXISTS: SUCCESS, NO_ACCOUNT: FAILURE }, [
      {
        _id: 's',
        _outcomes: [
          { id: 'ACCOUNT_EXISTS', displayName: 'Account exists' },
          { id: 'NO_ACCOUNT', displayName: 'No account exists' },
        ],
      },
    ]);
    expect(only(data).verdict).toBe('GATED');
  });

  it('is opaque, not clean, when it has no pass outcome wired at all', () => {
    const data = snapshot(
      [
        journey('j', 'u', {
          u: username('g'),
          g: ref(GATE, { FALSE: SUCCESS }),
        }),
      ],
      [config('u', ['outcome']), config('g', GATE_IDS)]
    );
    expect(only(data)).toMatchObject({
      verdict: 'UNGATED_POSSIBLE',
      denyReachesSuccess: false,
      opaqueNodes: 1,
    });
  });

  it('does not claim a wrong wire when an opaque node is on the path to Success', () => {
    const data = snapshot(
      [
        journey('j', 'u', {
          u: username('g'),
          g: ref(GATE, { TRUE: FAILURE, FALSE: 'script' }),
          script: ref('ScriptedDecisionNode', {
            true: SUCCESS,
            false: FAILURE,
          }),
        }),
      ],
      [config('u', ['outcome']), config('g', GATE_IDS)]
    );
    expect(only(data)).toMatchObject({
      verdict: 'PROBABLY_GATED',
      denyReachesSuccess: false,
    });
  });
});

describe('a Page Node and what is inside it', () => {
  const page = (
    children: { _id: string; nodeType: string }[],
    outcomes: Record<string, string>,
    unreadable: string[] = []
  ) =>
    snapshot(
      [journey('j', 'pg', { pg: ref('PageNode', outcomes) })],
      [config('pg', Object.keys(outcomes), { nodes: children })],
      unreadable
    );

  it('treats the outcome of a gate inside a page as a pass', () => {
    const data = page([{ _id: 'kid', nodeType: GATE }], {
      'kid-TRUE': SUCCESS,
      'kid-FALSE': FAILURE,
    });
    expect(only(data).verdict).toBe('GATED');
  });

  it('treats a plain pass outcome of a gate inside a page as a pass', () => {
    const data = page([{ _id: 'kid', nodeType: GATE }], {
      True: SUCCESS,
      False: FAILURE,
    });
    expect(only(data).verdict).toBe('GATED');
  });

  it('follows the other outcomes of that gate and flags them as wrong wires', () => {
    const data = page([{ _id: 'kid', nodeType: GATE }], {
      'kid-TRUE': FAILURE,
      'kid-FALSE': SUCCESS,
    });
    expect(only(data)).toMatchObject({
      verdict: 'UNGATED_DEFINITE',
      denyReachesSuccess: true,
    });
  });

  it('does not let the outcome of another node of the page pass for the gate', () => {
    const data = page(
      [
        { _id: 'kid', nodeType: GATE },
        { _id: 'other', nodeType: 'ValidatedPasswordNode' },
      ],
      { 'kid-TRUE': FAILURE, 'other-true': SUCCESS }
    );
    expect(only(data)).toMatchObject({
      verdict: 'UNGATED_DEFINITE',
      denyReachesSuccess: false,
    });
  });

  it('reads the identity source and the opaque node among the children', () => {
    const data = page(
      [
        { _id: 'a', nodeType: 'ValidatedUsernameNode' },
        { _id: 'b', nodeType: 'ScriptedDecisionNode' },
      ],
      { outcome: SUCCESS }
    );
    expect(only(data)).toMatchObject({
      verdict: 'UNGATED_POSSIBLE',
      identitySource: true,
      opaqueNodes: 1,
    });
  });

  it('treats a page whose configuration is missing as opaque, and so a page that could not be read', () => {
    const missing = snapshot(
      [journey('j', 'pg', { pg: ref('PageNode', { outcome: SUCCESS }) })],
      []
    );
    expect(only(missing)).toMatchObject({
      verdict: 'UNGATED_POSSIBLE',
      opaqueNodes: 1,
    });
    const unreadable = page(
      [{ _id: 'kid', nodeType: GATE }],
      { 'kid-TRUE': SUCCESS },
      ['pg']
    );
    expect(only(unreadable)).toMatchObject({
      verdict: 'UNGATED_POSSIBLE',
      opaqueNodes: 1,
    });
  });

  it('treats a child that could not be read as opaque, not as the gate that its type says', () => {
    const data = page(
      [{ _id: 'kid', nodeType: GATE }],
      { 'kid-TRUE': SUCCESS },
      ['kid']
    );
    expect(only(data).verdict).toBe('UNGATED_POSSIBLE');
  });

  it('reads a custom page node as a page', () => {
    const data = snapshot(
      [
        journey('j', 'pg', {
          pg: ref('CustomPageNode', { 'kid-TRUE': SUCCESS }),
        }),
      ],
      [config('pg', ['kid-TRUE'], { nodes: [{ _id: 'kid', nodeType: GATE }] })]
    );
    expect(only(data).verdict).toBe('GATED');
  });
});

describe('a Page Node with many children', () => {
  const LIMIT = SESSION_GATE_LIMITS.maxPageChildren;
  /** A page of `count` children whose last one is a gate that is wired as a pass, so that the page is a gate when it is read. */
  const pageOf = (count: number) => {
    const children = Array.from({ length: count - 1 }, (_, index) => ({
      _id: `n${index}`,
      nodeType: 'ValidatedPasswordNode',
    }));
    children.push({ _id: 'kid', nodeType: GATE });
    const outcomes = { 'kid-TRUE': SUCCESS, 'kid-FALSE': FAILURE };
    return snapshot(
      [journey('j', 'pg', { pg: ref('PageNode', outcomes) })],
      [config('pg', Object.keys(outcomes), { nodes: children })]
    );
  };

  it('has a limit of 500 children', () => {
    expect(LIMIT).toBe(500);
  });

  it('reads a page of exactly the limit of children', () => {
    expect(only(pageOf(LIMIT))).toMatchObject({
      verdict: 'GATED',
      opaqueNodes: 0,
    });
  });

  it('treats a page with one child more than the limit as opaque, so that its gate is not trusted', () => {
    expect(only(pageOf(LIMIT + 1))).toMatchObject({
      verdict: 'UNGATED_POSSIBLE',
      opaqueNodes: 1,
    });
  });

  it('answers at once for a page of 3,000 children with 3,000 outcomes', () => {
    const children = Array.from({ length: 3_000 }, (_, index) => ({
      _id: `n${index}`,
      nodeType: GATE,
    }));
    const outcomes: Record<string, string> = {};
    for (const child of children) outcomes[`${child._id}-TRUE`] = SUCCESS;
    const data = snapshot(
      [journey('j', 'pg', { pg: ref('PageNode', outcomes) })],
      [config('pg', Object.keys(outcomes), { nodes: children })]
    );
    let record!: ReturnType<typeof only>;
    const milliseconds = leastCpuMilliseconds(() => {
      record = only(data);
    }, 2_000);
    expect(milliseconds).toBeLessThan(2_000);
    expect(record).toMatchObject({
      verdict: 'UNGATED_POSSIBLE',
      opaqueNodes: 1,
    });
  });

  it('never calls the decision of a page that was too large to read a custom gate', () => {
    const children = Array.from({ length: LIMIT + 1 }, (_, index) => ({
      _id: `n${index}`,
      nodeType: 'ValidatedPasswordNode',
    }));
    const data = snapshot(
      [
        journey('j', 'pg', {
          pg: ref('PageNode', { true: SUCCESS, false: FAILURE }),
        }),
      ],
      [config('pg', ['true', 'false'], { nodes: children })]
    );
    expect(only(data).verdict).toBe('UNGATED_POSSIBLE');
  });
});

describe('a Page Node with many outcomes', () => {
  const LIMIT = SESSION_GATE_LIMITS.maxPageOutcomes;
  /** The outcome ids of a page with one gate: the two of the gate, then as many more as the count says. */
  const outcomeIds = (count: number) => [
    'kid-TRUE',
    'kid-FALSE',
    ...Array.from({ length: count - 2 }, (_, at) => `extra-${at}`),
  ];
  /** A page with one gate, `wired` outcomes in the journey and `stored` in the configuration; the gate is passed by `kid-TRUE`. */
  const pageWith = (wired: number, stored = wired) =>
    snapshot(
      [
        journey('j', 'pg', {
          pg: ref(
            'PageNode',
            Object.fromEntries(
              outcomeIds(wired).map((id) => [
                id,
                id === 'kid-TRUE' ? SUCCESS : FAILURE,
              ])
            )
          ),
        }),
      ],
      [
        config('pg', outcomeIds(stored), {
          nodes: [{ _id: 'kid', nodeType: GATE }],
        }),
      ]
    );

  it('has a limit of 2,000 outcomes', () => {
    expect(LIMIT).toBe(2_000);
  });

  it('reads a page of exactly the limit of outcomes, wired and stored', () => {
    expect(only(pageWith(LIMIT))).toMatchObject({
      verdict: 'GATED',
      opaqueNodes: 0,
    });
    expect(only(pageWith(LIMIT, 2))).toMatchObject({ verdict: 'GATED' });
    expect(only(pageWith(2, LIMIT))).toMatchObject({ verdict: 'GATED' });
  });

  it('treats a page with one outcome more than the limit as opaque, whether the outcomes are wired or only stored', () => {
    for (const record of [
      only(pageWith(LIMIT + 1)),
      only(pageWith(LIMIT + 1, 2)),
      only(pageWith(2, LIMIT + 1)),
    ])
      expect(record).toMatchObject({
        verdict: 'UNGATED_POSSIBLE',
        opaqueNodes: 1,
      });
  });

  it('follows the limit that it is given', () => {
    const limits = (maxPageOutcomes: number) => ({
      limits: { maxPageOutcomes },
    });
    expect(only(pageWith(3), limits(3)).verdict).toBe('GATED');
    expect(only(pageWith(4), limits(3)).verdict).toBe('UNGATED_POSSIBLE');
  });

  it('never calls a page with too many outcomes a custom gate, whatever it holds', () => {
    const children = [{ _id: 'a', nodeType: 'ScriptedDecisionNode' }];
    const wide = (count: number) => {
      const connections: Record<string, string> = {
        yes: SUCCESS,
        no: FAILURE,
      };
      for (let at = 2; at < count; at++) connections[`o${at}`] = FAILURE;
      return snapshot(
        [journey('j', 'pg', { pg: ref('PageNode', connections) })],
        [config('pg', Object.keys(connections), { nodes: children })]
      );
    };
    expect(only(wide(LIMIT)).verdict).toBe('PROBABLY_GATED');
    expect(only(wide(LIMIT + 1)).verdict).toBe('UNGATED_POSSIBLE');
  });

  it('answers at once for a page of 500 children with 5,000 outcomes', () => {
    const children = Array.from(
      { length: SESSION_GATE_LIMITS.maxPageChildren },
      (_, index) => ({ _id: `n${index}`, nodeType: GATE })
    );
    const outcomes: Record<string, string> = {};
    for (const child of children)
      for (const name of GATE_IDS)
        outcomes[`${child._id}-${name}`] = name === 'TRUE' ? SUCCESS : FAILURE;
    for (let at = 0; at < 2_500; at++) outcomes[`extra-${at}`] = FAILURE;
    expect(Object.keys(outcomes)).toHaveLength(5_000);
    const data = snapshot(
      [journey('j', 'pg', { pg: ref('PageNode', outcomes) })],
      [config('pg', Object.keys(outcomes), { nodes: children })]
    );
    let record!: ReturnType<typeof only>;
    const milliseconds = leastCpuMilliseconds(() => {
      record = only(data);
    }, 2_000);
    expect(milliseconds).toBeLessThan(2_000);
    expect(record).toMatchObject({
      verdict: 'UNGATED_POSSIBLE',
      opaqueNodes: 1,
    });
  });
});

describe('what the analysis does not know', () => {
  const through = (
    node: ReturnType<typeof ref>,
    extra: { unreadable?: string[]; config?: SessionGateNode[] } = {}
  ) =>
    only(
      snapshot(
        [journey('j', 'u', { u: username('x'), x: node })],
        [config('u', ['outcome']), ...(extra.config ?? [])],
        extra.unreadable
      )
    );

  it('treats a node type without a row as opaque, so the path is possible, not definite', () => {
    expect(
      through(ref('designer-4b76e2122a0541498f380072cd115683', { o: SUCCESS }))
    ).toMatchObject({ verdict: 'UNGATED_POSSIBLE', opaqueNodes: 1 });
    expect(through(ref('NodeTypeOfTomorrow', { o: SUCCESS })).verdict).toBe(
      'UNGATED_POSSIBLE'
    );
    expect(through(ref('ValidatedPasswordNode', { o: SUCCESS })).verdict).toBe(
      'UNGATED_DEFINITE'
    );
  });

  it('asks the classification it is given, which is how a table that calls an unknown node neutral is told apart', () => {
    const neutral = (): Readonly<NodeClassificationRow> => ({
      nodeClass: 'neutral',
      basis: 'judge',
    });
    expect(through(ref('NodeTypeOfTomorrow', { o: SUCCESS })).verdict).not.toBe(
      only(
        snapshot(
          [
            journey('j', 'u', {
              u: username('x'),
              x: ref('NodeTypeOfTomorrow', { o: SUCCESS }),
            }),
          ],
          [config('u', ['outcome'])]
        ),
        { classify: neutral }
      ).verdict
    );
  });

  it('treats a node that could not be read as opaque, whatever its type says', () => {
    const readable = through(ref('ValidatedPasswordNode', { o: SUCCESS }));
    const unreadable = through(ref('ValidatedPasswordNode', { o: SUCCESS }), {
      unreadable: ['x'],
    });
    expect(readable).toMatchObject({
      verdict: 'UNGATED_DEFINITE',
      opaqueNodes: 0,
    });
    expect(unreadable).toMatchObject({
      verdict: 'UNGATED_POSSIBLE',
      opaqueNodes: 1,
    });
  });

  it('never calls a node that could not be read a custom gate, even when its outcomes look like a decision', () => {
    // some outcomes reach Success and some do not: a node that was read and is opaque on purpose is probably a gate ...
    const decision = { true: SUCCESS, false: FAILURE };
    expect(through(ref('ScriptedDecisionNode', decision))).toMatchObject({
      verdict: 'PROBABLY_GATED',
    });
    // ... but one that could not be read is a doubt, which is a finding to review, never an info about a gate that may not exist
    for (const type of [
      'ScriptedDecisionNode',
      GATE,
      'DataStoreDecisionNode',
      'InnerTreeEvaluatorNode',
    ]) {
      const record = through(ref(type, decision), { unreadable: ['x'] });
      expect([type, record.verdict]).toEqual([type, 'UNGATED_POSSIBLE']);
      expect(record.opaqueNodes).toBe(1);
    }
    // the same node whose configuration is only absent, not listed as unreadable, gives the same answer
    expect(through(ref('InnerTreeEvaluatorNode', decision)).verdict).toBe(
      'UNGATED_POSSIBLE'
    );
  });

  it('calls an opaque node that splits the paths probably a gate, and one that does not possible', () => {
    expect(
      through(ref('ScriptedDecisionNode', { true: SUCCESS, false: FAILURE }))
    ).toMatchObject({ verdict: 'PROBABLY_GATED' });
    expect(
      through(ref('ScriptedDecisionNode', { true: SUCCESS, false: SUCCESS }))
    ).toMatchObject({ verdict: 'UNGATED_POSSIBLE' });
    expect(
      through(ref('ScriptedDecisionNode', { true: SUCCESS }))
    ).toMatchObject({ verdict: 'UNGATED_POSSIBLE' });
  });

  it('does not count the error outcome of an opaque node as a decision', () => {
    expect(
      through(ref('ScriptedDecisionNode', { true: SUCCESS, Error: FAILURE }))
    ).toMatchObject({ verdict: 'UNGATED_POSSIBLE' });
    expect(
      through(
        ref('ScriptedDecisionNode', { true: SUCCESS, 'Script Error': FAILURE })
      )
    ).toMatchObject({ verdict: 'UNGATED_POSSIBLE' });
  });

  it('treats a node that imitates another one as opaque', () => {
    expect(through(ref('ConfigProviderNode', { true: SUCCESS })).verdict).toBe(
      'UNGATED_POSSIBLE'
    );
  });

  it('does not take a node that imitates another one, or a page child that could not be read, for a custom gate', () => {
    const decision = { true: SUCCESS, false: FAILURE };
    expect(through(ref('ConfigProviderNode', decision)).verdict).toBe(
      'UNGATED_POSSIBLE'
    );
    const page = snapshot(
      [journey('j', 'pg', { pg: ref('PageNode', decision) })],
      [
        config('pg', ['true', 'false'], {
          nodes: [{ _id: 'kid', nodeType: GATE }],
        }),
      ],
      ['kid']
    );
    expect(only(page)).toMatchObject({
      verdict: 'UNGATED_POSSIBLE',
      opaqueNodes: 1,
    });
  });

  it('does not let a weak signal or a proofing node protect the journey', () => {
    for (const type of [
      'product-CaptchaNode',
      'DeviceMatchNode',
      'provePrefillNode',
    ]) {
      expect(classifyNodeType(type).nodeClass).not.toBe('opaque');
      expect(
        through(ref(type, { true: SUCCESS, false: FAILURE })).verdict
      ).toBe('UNGATED_DEFINITE');
    }
  });
});

describe('why a node is opaque', () => {
  const through = (
    node: ReturnType<typeof ref>,
    extra: {
      unreadable?: string[];
      config?: SessionGateNode[];
      classify?: Parameters<typeof analyzeSessionGates>[1];
    } = {}
  ) =>
    only(
      snapshot(
        [journey('j', 'u', { u: username('x'), x: node })],
        [config('u', ['outcome']), ...(extra.config ?? [])],
        extra.unreadable
      ),
      extra.classify
    );
  /** The outcomes of a decision: one leads to Success, the other does not. */
  const decision = { true: SUCCESS, false: FAILURE };
  /** The one graph, with the node that is opaque on purpose: a path that probably decides, which is info. */
  const custom = () => through(ref('ScriptedDecisionNode', decision));

  it('calls a node that the table lists as opaque on purpose probably a gate, and nothing else', () => {
    expect(custom()).toMatchObject({ verdict: 'PROBABLY_GATED' });
    for (const row of Object.values(NODE_CLASSIFICATION))
      if (row.nodeClass === 'opaque')
        expect(['custom', 'unknown']).toContain(row.reason);
  });

  it('treats a node type that the table does not know as a doubt: possible, where the same graph with a script is probably gated', () => {
    const record = through(ref('NodeTypeOfTomorrow', decision));
    expect(record).toMatchObject({
      verdict: 'UNGATED_POSSIBLE',
      opaqueNodes: 1,
    });
    expect(custom().verdict).not.toBe(record.verdict);
    // a type of the tenant that looks like a custom node is still a type that the table does not list
    expect(
      through(ref('designer-0000000000000000000000000000dead', decision))
        .verdict
    ).toBe('UNGATED_POSSIBLE');
  });

  it('treats a gate whose stored outcomes match no pass outcome as a doubt, and the same gate with matching outcomes as a gate', () => {
    const spelled = (outcomes: Record<string, string>) =>
      through(ref('SocialProviderHandlerNode', outcomes));
    const unmatched = spelled({ ACCOUNT_EXISTS: SUCCESS, NO_ACCOUNT: FAILURE });
    expect(unmatched).toMatchObject({
      verdict: 'UNGATED_POSSIBLE',
      opaqueNodes: 1,
    });
    expect(custom().verdict).toBe('PROBABLY_GATED');
    expect(
      spelled({ 'Account exists': SUCCESS, 'No account exists': FAILURE })
        .verdict
    ).toBe('GATED');
  });

  it('treats a node that could not be read as a doubt, and the same node when it was read as probably a gate', () => {
    expect(
      through(ref('ScriptedDecisionNode', decision), { unreadable: ['x'] })
    ).toMatchObject({ verdict: 'UNGATED_POSSIBLE', opaqueNodes: 1 });
    expect(custom().verdict).toBe('PROBABLY_GATED');
  });

  it('treats a node that the table lists as opaque until it is confirmed as a doubt, and a script as custom', () => {
    for (const type of ['AmsterJwtDecisionNode', 'TypingDNADecisionNode']) {
      expect(NODE_CLASSIFICATION[type].reason).toBe('unknown');
      expect([type, through(ref(type, decision)).verdict]).toEqual([
        type,
        'UNGATED_POSSIBLE',
      ]);
    }
    for (const type of ['ScriptedDecisionNode', 'RESTNode', 'DaVinciNode']) {
      expect(NODE_CLASSIFICATION[type].reason).toBe('custom');
      expect([type, through(ref(type, decision)).verdict]).toEqual([
        type,
        'PROBABLY_GATED',
      ]);
    }
  });

  it('reads an opaque row of a classification that gives no reason as a doubt, and one that says custom as custom', () => {
    const row = (
      reason?: 'custom' | 'unknown'
    ): Readonly<NodeClassificationRow> => ({
      nodeClass: 'opaque',
      basis: 'judge',
      ...(reason ? { reason } : {}),
    });
    const classify = (reason?: 'custom' | 'unknown') => ({
      classify: () => row(reason),
    });
    expect(
      through(ref('AnyNode', decision), { classify: classify() }).verdict
    ).toBe('UNGATED_POSSIBLE');
    expect(
      through(ref('AnyNode', decision), { classify: classify('unknown') })
        .verdict
    ).toBe('UNGATED_POSSIBLE');
    expect(
      through(ref('AnyNode', decision), { classify: classify('custom') })
        .verdict
    ).toBe('PROBABLY_GATED');
  });

  it('lets a doubt among the nodes of a page win over a custom node next to it', () => {
    const page = (
      children: { _id: string; nodeType: string }[],
      unreadable: string[] = []
    ) =>
      only(
        snapshot(
          [journey('j', 'pg', { pg: ref('PageNode', decision) })],
          [config('pg', ['true', 'false'], { nodes: children })],
          unreadable
        )
      );
    const script = { _id: 'a', nodeType: 'ScriptedDecisionNode' };
    expect(page([script]).verdict).toBe('PROBABLY_GATED');
    // a step that is not opaque next to it changes nothing
    expect(
      page([script, { _id: 'n', nodeType: 'ValidatedPasswordNode' }]).verdict
    ).toBe('PROBABLY_GATED');
    expect(
      page([script, { _id: 'b', nodeType: 'NodeTypeOfTomorrow' }]).verdict
    ).toBe('UNGATED_POSSIBLE');
    expect(
      page([script, { _id: 'b', nodeType: 'ScriptedDecisionNode' }], ['b'])
        .verdict
    ).toBe('UNGATED_POSSIBLE');
  });
});

describe('a doubt anywhere on the path', () => {
  type Node = ReturnType<typeof ref>;
  /** One step of a path: the node, given the id of the node that follows it. */
  type Step = (next: string) => Node;
  /** A script that decides: Success on one outcome, Failure on the other. */
  const script: Step = (next) =>
    ref('ScriptedDecisionNode', { true: next, false: FAILURE });
  /** A script whose two outcomes lead on, so that it decides nothing. */
  const passive: Step = (next) =>
    ref('ScriptedDecisionNode', { true: next, false: next });
  const remote: Step = (next) =>
    ref('RESTNode', { true: next, false: FAILURE });
  const neutral: Step = (next) => ref('SetStateNode', { outcome: next });
  /** The three doubts, one for each reason; the first is a node that was not read, so it is listed as unreadable. */
  const DOUBTS: Record<'unreadable' | 'unknown' | 'unmatched', Step> = {
    unreadable: (next) => ref(GATE, gateOutcomes(next, FAILURE)),
    unknown: (next) =>
      ref('NodeTypeOfTomorrow', { true: next, false: FAILURE }),
    unmatched: (next) => ref(GATE, { yes: next, no: FAILURE }),
  };
  type Reason = keyof typeof DOUBTS;
  const REASONS = Object.keys(DOUBTS) as Reason[];

  /** A journey that is one path through the steps to Success; `unreadable` lists the steps whose node could not be read. */
  const along = (steps: Step[], unreadable: number[] = []) => {
    const ids = steps.map((_, at) => `n${at}`);
    const nodes: Record<string, Node> = { u: username(ids[0]) };
    steps.forEach((build, at) => {
      nodes[ids[at]] = build(ids[at + 1] ?? SUCCESS);
    });
    return only(
      snapshot(
        [journey('j', 'u', nodes)],
        [config('u', ['outcome'])],
        unreadable.map((at) => ids[at])
      )
    );
  };
  /** The same, with the doubt of a reason at the steps given. */
  const withDoubt = (
    reason: Reason,
    layout: (doubt: Step) => Step[],
    at: number[]
  ) => along(layout(DOUBTS[reason]), reason === 'unreadable' ? at : []);

  it('is probably gated for a script alone, and for scripts and remote calls in series, and possible for each doubt alone', () => {
    expect(along([script])).toMatchObject({
      verdict: 'PROBABLY_GATED',
      opaqueNodes: 1,
    });
    expect(along([script, remote])).toMatchObject({
      verdict: 'PROBABLY_GATED',
      opaqueNodes: 2,
    });
    // a script that decides and one that does not stay probably gated: both are custom
    expect(along([script, passive])).toMatchObject({
      verdict: 'PROBABLY_GATED',
      opaqueNodes: 2,
    });
    expect(along([passive, script])).toMatchObject({
      verdict: 'PROBABLY_GATED',
    });
    for (const reason of REASONS)
      expect([reason, withDoubt(reason, (doubt) => [doubt], [0])]).toEqual([
        reason,
        expect.objectContaining({
          verdict: 'UNGATED_POSSIBLE',
          opaqueNodes: 1,
        }),
      ]);
    // the gate that could not be read is a gate when it was read, with the script in front of it
    expect(along([script, DOUBTS.unreadable]).verdict).toBe('GATED');
  });

  it.each(['unreadable', 'unknown', 'unmatched'] as Reason[])(
    'is possible, not probably gated, when a node of the path is a doubt (%s) before or after the script, or with a node between',
    (reason) => {
      const layouts: [string, (doubt: Step) => Step[], number[]][] = [
        ['the script, then the doubt', (doubt) => [script, doubt], [1]],
        ['the doubt, then the script', (doubt) => [doubt, script], [0]],
        [
          'the script, a neutral node, then the doubt',
          (doubt) => [script, neutral, doubt],
          [2],
        ],
        [
          'the doubt, a neutral node, then the script',
          (doubt) => [doubt, neutral, script],
          [0],
        ],
        [
          'the script, the doubt, then another script',
          (doubt) => [script, doubt, remote],
          [1],
        ],
      ];
      for (const [layout, build, at] of layouts) {
        const record = withDoubt(reason, build, at);
        expect([layout, record.verdict]).toEqual([layout, 'UNGATED_POSSIBLE']);
        expect(record.opaqueNodes).toBeGreaterThanOrEqual(2);
      }
      // the twin of each layout with a second script in place of the doubt keeps the info
      for (const build of [
        (custom: Step) => [script, custom],
        (custom: Step) => [custom, script],
        (custom: Step) => [script, neutral, custom],
        (custom: Step) => [custom, neutral, script],
      ])
        expect(along(build(remote)).verdict).toBe('PROBABLY_GATED');
    }
  );

  it.each(['unreadable', 'unknown', 'unmatched'] as Reason[])(
    'is possible when the doubt (%s) is on another branch of the journey, and probably gated when that branch is custom',
    (reason) => {
      const branches = (other: Step, unreadable: string[] = []) =>
        only(
          snapshot(
            [
              journey('j', 'u', {
                u: username('d'),
                d: ref('LoginCountDecisionNode', { a: 'a', b: 'b' }),
                a: script(SUCCESS),
                b: other(SUCCESS),
              }),
            ],
            [config('u', ['outcome'])],
            unreadable
          )
        );
      expect(
        branches(DOUBTS[reason], reason === 'unreadable' ? ['b'] : []).verdict
      ).toBe('UNGATED_POSSIBLE');
      expect(branches(remote).verdict).toBe('PROBABLY_GATED');
    }
  );

  it('keeps a doubt that reaches a node which a path without the doubt reached first', () => {
    // a script decides, then a choice: one branch goes through a script that decides nothing, the other through a doubt that
    // decides nothing either, and both branches meet in the same node: the two states there differ in the doubt only, and
    // whichever branch is searched first, the doubt must not be lost
    const meeting = (toPassive: string, toDoubt: string) =>
      only(
        snapshot(
          [
            journey('j', 'u', {
              u: username('x'),
              x: script('d'),
              d: ref('ChoiceCollectorNode', {
                [toPassive]: 'p',
                [toDoubt]: 'q',
              }),
              p: passive('n'),
              q: ref('NodeTypeOfTomorrow', { o: 'n' }),
              n: neutral(SUCCESS),
            }),
          ],
          [config('u', ['outcome']), config('d', ['a', 'b'])]
        )
      );
    expect(meeting('a', 'b').verdict).toBe('UNGATED_POSSIBLE');
    expect(meeting('b', 'a').verdict).toBe('UNGATED_POSSIBLE');
  });

  it('is possible for a doubt next to a script inside one page, for each reason', () => {
    const page = (
      children: { _id: string; nodeType: string }[],
      unreadable: string[] = []
    ) =>
      only(
        snapshot(
          [
            journey('j', 'pg', {
              pg: ref('PageNode', { yes: SUCCESS, no: FAILURE }),
            }),
          ],
          [config('pg', ['yes', 'no'], { nodes: children })],
          unreadable
        )
      );
    const script = { _id: 'a', nodeType: 'ScriptedDecisionNode' };
    expect(page([script]).verdict).toBe('PROBABLY_GATED');
    expect(page([script, { _id: 'b', nodeType: GATE }]).verdict).toBe(
      'UNGATED_POSSIBLE'
    ); // its gate outcomes are not the ones of the page
    expect(
      page([script, { _id: 'b', nodeType: 'NodeTypeOfTomorrow' }]).verdict
    ).toBe('UNGATED_POSSIBLE');
    expect(page([script, { _id: 'b', nodeType: GATE }], ['b']).verdict).toBe(
      'UNGATED_POSSIBLE'
    );
  });

  describe('through an inner journey', () => {
    /** A journey that decides by a script and then evaluates the inner journey `child`, which is given as it is. */
    const evaluating = (
      child: SessionGateJourney[],
      extra: {
        tree?: string;
        unreadable?: string[];
        nodes?: SessionGateNode[];
        options?: Parameters<typeof analyzeSessionGates>[1];
      } = {}
    ) =>
      byId(
        analyze(
          snapshot(
            [
              journey('parent', 'u', {
                u: username('x'),
                x: script('i'),
                i: ref('InnerTreeEvaluatorNode', {
                  true: SUCCESS,
                  false: FAILURE,
                }),
              }),
              ...child,
            ],
            [
              config('u', ['outcome']),
              config('i', ['true', 'false'], { tree: extra.tree ?? 'child' }),
              ...(extra.nodes ?? []),
            ],
            extra.unreadable
          ),
          extra.options
        )
      ).parent;
    const childWith = (node: Node) => journey('child', 'c', { c: node });

    it('is possible when the inner journey rests on a doubt, and probably gated when it only has a custom node that decides nothing', () => {
      // the inner journey: a gate that could not be read
      expect(
        evaluating([childWith(ref(GATE, gateOutcomes(SUCCESS, FAILURE)))], {
          unreadable: ['c'],
        }).verdict
      ).toBe('UNGATED_POSSIBLE');
      // a node type that the table does not know
      expect(evaluating([childWith(DOUBTS.unknown(SUCCESS))]).verdict).toBe(
        'UNGATED_POSSIBLE'
      );
      // the twin: the inner journey is possible only because of a script whose two outcomes lead to Success
      expect(evaluating([childWith(passive(SUCCESS))]).verdict).toBe(
        'PROBABLY_GATED'
      );
    });

    it('is possible when the inner journey is not there or is too deep to follow, and probably gated when it is the journey itself', () => {
      const missing = evaluating([], { tree: 'nowhere' });
      expect(missing).toMatchObject({
        verdict: 'UNGATED_POSSIBLE',
        opaqueNodes: 1,
      });
      // a journey that evaluates itself hides nothing
      expect(evaluating([], { tree: 'parent' }).verdict).toBe('PROBABLY_GATED');
      // the journeys are analysed in the order of their names, so that the child is met from the parent
      const deep = (options: Parameters<typeof analyzeSessionGates>[1]) =>
        evaluating([journey('zchild', 'c', { c: neutral(SUCCESS) })], {
          tree: 'zchild',
          options,
        });
      expect(deep(undefined).verdict).toBe('PROBABLY_GATED');
      expect(deep({ limits: { maxNesting: 2 } }).verdict).toBe(
        'PROBABLY_GATED'
      );
      expect(deep({ limits: { maxNesting: 1 } }).verdict).toBe(
        'UNGATED_POSSIBLE'
      );
    });

    it('is possible when the inner journey was not analysed, because it has too many nodes or too many paths', () => {
      const chain = (count: number) =>
        journey(
          'child',
          'c0',
          Object.fromEntries(
            Array.from({ length: count }, (_, at) => [
              `c${at}`,
              neutral(at + 1 < count ? `c${at + 1}` : SUCCESS),
            ])
          )
        );
      const nodes = (maxNodes: number) => ({
        options: { limits: { maxNodes } },
      });
      expect(evaluating([chain(5)], nodes(5)).verdict).toBe('PROBABLY_GATED');
      expect(evaluating([chain(6)], nodes(5)).verdict).toBe('UNGATED_POSSIBLE');
      // a node with 30 outcomes, all to Failure: the search stops before it has seen them, and says that it did not verify
      const fan = journey('child', 'f', {
        f: ref(
          'LoginCountDecisionNode',
          Object.fromEntries(
            Array.from({ length: 30 }, (_, at) => [`o${at}`, FAILURE])
          )
        ),
      });
      expect(evaluating([fan]).verdict).toBe('PROBABLY_GATED');
      expect(
        evaluating([fan], { options: { limits: { maxStates: 20 } } }).verdict
      ).toBe('UNGATED_POSSIBLE');
    });
  });
});

describe('the worst path of a journey', () => {
  /** The steps that a way is made of; each leads to the next node, the last one to Success. */
  const STEP = {
    ident: (next: string) => ref('ValidatedUsernameNode', { outcome: next }),
    none: (next: string) => ref('SetSuccessUrlNode', { outcome: next }),
    creates: (next: string) => ref('CreateObjectNode', { outcome: next }),
    bound: (next: string) => ref('SessionDataNode', { outcome: next }),
  };
  const flagsOf = (
    identitySource: boolean,
    createsAccount: boolean,
    sessionBound: boolean
  ) => ({
    identitySource,
    createsAccount,
    sessionBound,
  });
  /** The ways of reaching Success without a gate, and the flags each one gives the record. */
  const WAYS = {
    ident: { steps: [STEP.ident], flags: flagsOf(true, false, false) },
    none: { steps: [STEP.none], flags: flagsOf(false, false, false) },
    creates: { steps: [STEP.creates], flags: flagsOf(false, true, false) },
    bound: { steps: [STEP.bound], flags: flagsOf(false, false, true) },
    identCreates: {
      steps: [STEP.ident, STEP.creates],
      flags: flagsOf(true, true, false),
    },
    identBound: {
      steps: [STEP.ident, STEP.bound],
      flags: flagsOf(true, false, true),
    },
    createsBound: {
      steps: [STEP.creates, STEP.bound],
      flags: flagsOf(false, true, true),
    },
    all: {
      steps: [STEP.ident, STEP.creates, STEP.bound],
      flags: flagsOf(true, true, true),
    },
  } as const;
  type Way = keyof typeof WAYS;

  /** A journey whose first node chooses between ways, with the outcomes listed in the order given. */
  const choice = (ways: Way[], caller = false) => {
    const connections: Record<string, string> = {};
    const nodes: Record<string, ReturnType<typeof ref>> = {};
    for (const way of ways) {
      connections[way] = way;
      WAYS[way].steps.forEach((step, at, steps) => {
        nodes[at ? `${way}.${at}` : way] = step(
          at + 1 < steps.length ? `${way}.${at + 1}` : SUCCESS
        );
      });
    }
    nodes.c = ref('ValidatedPasswordNode', connections);
    const journeys = [journey('j', 'c', nodes)];
    const configs = [config('c', ways)];
    if (caller) {
      journeys.push(
        journey('parent', 'i', {
          i: ref('InnerTreeEvaluatorNode', { true: SUCCESS, false: FAILURE }),
        })
      );
      configs.push(config('i', ['true', 'false'], { tree: 'j' }));
    }
    return byId(analyze(snapshot(journeys, configs))).j;
  };
  const permutations = <T>(items: T[]): T[][] =>
    items.length < 2
      ? [items]
      : items.flatMap((item, at) =>
          permutations([...items.slice(0, at), ...items.slice(at + 1)]).map(
            (rest) => [item, ...rest]
          )
        );

  it('reports the identity that is named and not proved, whatever the order of the outcomes of a node', () => {
    // one path names an identity (critical), the other creates an account (medium): the order in which the platform lists the
    // outcomes must not decide which of the two the record describes
    for (const order of [
      ['ident', 'creates'],
      ['creates', 'ident'],
    ] as Way[][])
      expect([order, choice(order)]).toEqual([
        order,
        expect.objectContaining({
          verdict: 'UNGATED_DEFINITE',
          ...WAYS.ident.flags,
        }),
      ]);
    // and the other pair of the reviewed probe: an identity or a path with no subject (high)
    for (const order of [
      ['ident', 'none'],
      ['none', 'ident'],
    ] as Way[][])
      expect(choice(order)).toMatchObject(WAYS.ident.flags);
  });

  it('describes the worst of three paths, whatever their order', () => {
    for (const order of permutations<Way>(['ident', 'creates', 'bound']))
      expect([order, choice(order)]).toEqual([
        order,
        expect.objectContaining(WAYS.ident.flags),
      ]);
    for (const order of permutations<Way>(['none', 'creates', 'bound']))
      expect([order, choice(order)]).toEqual([
        order,
        expect.objectContaining(WAYS.none.flags),
      ]);
  });

  it('rates the ways as the checks rate them: an identity, then no subject, then an account, then a session', () => {
    const ladder: Way[] = ['ident', 'none', 'creates', 'bound'];
    for (let better = 0; better < ladder.length; better++)
      for (let worse = better + 1; worse < ladder.length; worse++)
        for (const order of [
          [ladder[better], ladder[worse]],
          [ladder[worse], ladder[better]],
        ])
          expect([order, choice(order)]).toEqual([
            order,
            expect.objectContaining(WAYS[ladder[better]].flags),
          ]);
  });

  it('rates a path with no subject below an account when another journey evaluates the journey', () => {
    const ladder: Way[] = ['ident', 'creates', 'none', 'bound'];
    for (let better = 0; better < ladder.length; better++)
      for (let worse = better + 1; worse < ladder.length; worse++)
        for (const order of [
          [ladder[better], ladder[worse]],
          [ladder[worse], ladder[better]],
        ])
          expect([order, choice(order, true)]).toEqual([
            order,
            expect.objectContaining(WAYS[ladder[better]].flags),
          ]);
  });

  it('keeps all the flags of a path, so that two paths of one rating do not differ by order', () => {
    // an account that is created after the identity is named, and an account that is created without one: both are open
    // registration, and the record keeps the flags of the path that has more of them
    const both = (order: string[]) => {
      const connections: Record<string, string> = {};
      const nodes: Record<string, ReturnType<typeof ref>> = {
        withIdentity: ref('ValidatedUsernameNode', { outcome: 'make' }),
        make: ref('CreateObjectNode', { outcome: SUCCESS }),
        alone: ref('CreateObjectNode', { outcome: SUCCESS }),
      };
      for (const name of order) connections[name] = name;
      nodes.c = ref('ValidatedPasswordNode', connections);
      return only(snapshot([journey('j', 'c', nodes)], [config('c', order)]));
    };
    const a = both(['withIdentity', 'alone']);
    const b = both(['alone', 'withIdentity']);
    expect(a).toMatchObject({ createsAccount: true, identitySource: true });
    expect(b).toMatchObject({ createsAccount: true, identitySource: true });
  });

  describe('over every combination of the ways', () => {
    /** The ways from the worst finding to the mildest, as the checks rate them: critical, high, medium (more flags first), review. */
    const WORST: Way[] = [
      'ident',
      'none',
      'all',
      'identCreates',
      'createsBound',
      'creates',
      'identBound',
      'bound',
    ];
    /** The same when another journey evaluates the journey: a path with no subject is low, below the medium ones. */
    const WORST_WITH_CALLER: Way[] = [
      'ident',
      'all',
      'identCreates',
      'createsBound',
      'creates',
      'none',
      'identBound',
      'bound',
    ];
    const subsets = <T>(items: T[], size: number): T[][] =>
      size === 0
        ? [[]]
        : items.flatMap((item, at) =>
            subsets(items.slice(at + 1), size - 1).map((rest) => [
              item,
              ...rest,
            ])
          );

    it.each([
      ['alone', false, WORST],
      ['evaluated by another journey', true, WORST_WITH_CALLER],
    ] as [string, boolean, Way[]][])(
      'describes the worst of every two, three or four ways when the journey stands %s, in either order',
      (_, caller, worst) => {
        const failures: string[] = [];
        for (const size of [2, 3, 4])
          for (const group of subsets(WORST, size)) {
            const winner = worst.find((way) => group.includes(way));
            for (const order of [group, [...group].reverse()]) {
              const record = choice(order, caller);
              if (
                JSON.stringify([
                  record.identitySource,
                  record.createsAccount,
                  record.sessionBound,
                ]) !== JSON.stringify(Object.values(WAYS[winner].flags))
              )
                failures.push(`${order.join(',')}: expected ${winner}`);
            }
          }
        expect(failures).toEqual([]);
      }
    );

    it('has the ways in the order of the two lists', () => {
      expect([...WORST].sort()).toEqual(Object.keys(WAYS).sort());
      expect([...WORST_WITH_CALLER].sort()).toEqual([...WORST].sort());
    });
  });

  it('does not lose a wrong wire that is reached after a path that reaches the same node without it', () => {
    // a neutral decision leads either to a gate, whose wrong outcome reaches the step before Success, or straight to that step:
    // whichever of the two paths reaches the step first (the outcomes are followed in the order of their names, so the names
    // decide which one that is), the other must not be hidden
    const wires = (toGate: string, direct: string, order: string[]) => {
      const connections: Record<string, string> = {};
      for (const name of order) connections[name] = name === toGate ? 'g' : 'm';
      return only(
        snapshot(
          [
            journey('conv', 'u', {
              u: username('d'),
              d: ref('LoginCountDecisionNode', connections),
              g: ref(GATE, {
                TRUE: SUCCESS,
                FALSE: 'm',
                LOCKED: FAILURE,
                CANCELLED: FAILURE,
                EXPIRED: FAILURE,
              }),
              m: ref('SetStateNode', { outcome: SUCCESS }),
            }),
          ],
          [
            config('u', ['outcome']),
            config('d', [toGate, direct]),
            config('g', GATE_IDS),
            config('m', ['outcome']),
          ]
        )
      );
    };
    for (const [toGate, direct] of [
      ['a', 'b'],
      ['b', 'a'],
    ])
      for (const order of [
        [toGate, direct],
        [direct, toGate],
      ])
        expect([toGate, order, wires(toGate, direct, order)]).toEqual([
          toGate,
          order,
          expect.objectContaining({
            verdict: 'UNGATED_DEFINITE',
            denyReachesSuccess: true,
          }),
        ]);
  });
});

describe('the worst finding of a journey across verdicts', () => {
  type Node = ReturnType<typeof ref>;
  /** The condition outcome of a gate leads to Success: a gate condition, medium. */
  const expired = () =>
    ref(GATE, { ...gateOutcomes(SUCCESS, FAILURE), EXPIRED: SUCCESS });
  /** The other paths that reach Success, and the verdict that each gives alone. */
  const OTHERS: Record<string, [() => Node, string]> = {
    'a doubt (review)': [
      () => ref('NodeTypeOfTomorrow', { o: SUCCESS }),
      'UNGATED_POSSIBLE',
    ],
    'a custom gate (info)': [
      () => ref('ScriptedDecisionNode', { true: SUCCESS, false: FAILURE }),
      'PROBABLY_GATED',
    ],
    'a session that starts from an existing one (review)': [
      () => ref('SessionDataNode', { outcome: SUCCESS }),
      'UNGATED_DEFINITE',
    ],
  };
  /** A journey whose first node chooses between the path through the gate condition and another path, in the order given. */
  const twoPaths = (
    other: Node,
    order: string[] = ['cond', 'other'],
    callers = false
  ) => {
    const connections: Record<string, string> = {};
    for (const name of order) connections[name] = name === 'cond' ? 'g' : 'x';
    const journeys = [
      journey('j', 'c', {
        c: ref('ChoiceCollectorNode', connections),
        g: expired(),
        x: other,
      }),
    ];
    const configs = [config('c', order), config('g', GATE_IDS)];
    if (callers) {
      journeys.push(
        journey('parent', 'i', {
          i: ref('InnerTreeEvaluatorNode', { true: SUCCESS, false: FAILURE }),
        })
      );
      configs.push(config('i', ['true', 'false'], { tree: 'j' }));
    }
    return byId(analyze(snapshot(journeys, configs))).j;
  };
  const ORDERS = [
    ['cond', 'other'],
    ['other', 'cond'],
  ];

  it.each(Object.entries(OTHERS))(
    'lets a gate condition (medium) win over %s on another path, whatever the order of the outcomes',
    (_, [other, alone]) => {
      for (const order of ORDERS) {
        expect(twoPaths(other(), order).verdict).toBe('GATE_CONDITION');
      }
      // the same graph without the gate condition is the verdict of the other path alone
      const only = byId(
        analyze(
          snapshot(
            [
              journey('j', 'c', {
                c: ref('ChoiceCollectorNode', { other: 'x' }),
                x: other(),
              }),
            ],
            [config('c', ['other'])]
          )
        )
      ).j;
      expect(only.verdict).toBe(alone);
    }
  );

  it('lets a gate condition win over a path that has no subject when another journey evaluates the journey, and not when none does', () => {
    const none = () => ref('SetStateNode', { outcome: SUCCESS });
    for (const order of ORDERS) {
      expect(twoPaths(none(), order, true).verdict).toBe('GATE_CONDITION');
      expect(twoPaths(none(), order).verdict).toBe('UNGATED_DEFINITE');
    }
  });

  it('keeps an ungated path that the checks rate as medium or higher over a gate condition', () => {
    for (const [name, node] of [
      [
        'creates an account',
        () => ref('CreateObjectNode', { outcome: SUCCESS }),
      ],
      [
        'names an identity',
        () => ref('ValidatedUsernameNode', { outcome: SUCCESS }),
      ],
      ['has no subject', () => ref('SetStateNode', { outcome: SUCCESS })],
    ] as [string, () => Node][])
      for (const order of ORDERS)
        expect([name, order, twoPaths(node(), order).verdict]).toEqual([
          name,
          order,
          'UNGATED_DEFINITE',
        ]);
  });

  it('reports the flags and the path of the gate condition when it wins', () => {
    // the gate condition path names an identity; the other path creates an account, starts from a session and ends at a doubt
    const named = (order: string[]) => {
      const connections: Record<string, string> = {};
      for (const name of order)
        connections[name] = name === 'cond' ? 'who' : 'x';
      return byId(
        analyze(
          snapshot(
            [
              journey('j', 'c', {
                c: ref('ChoiceCollectorNode', connections),
                who: username('g'),
                g: expired(),
                x: ref('CreateObjectNode', { outcome: 's' }),
                s: ref('SessionDataNode', { outcome: 'u' }),
                u: ref('NodeTypeOfTomorrow', { o: SUCCESS }),
              }),
            ],
            [
              config('c', order),
              config('who', ['outcome']),
              config('g', GATE_IDS),
            ]
          )
        )
      ).j;
    };
    for (const order of ORDERS)
      expect(named(order)).toMatchObject({
        verdict: 'GATE_CONDITION',
        identitySource: true,
        sessionBound: false,
        createsAccount: false,
        path: [
          'ChoiceCollectorNode[ChoiceCollectorNode]cond',
          'ValidatedUsernameNode[ValidatedUsernameNode]outcome',
          'IdentityStoreDecisionNode[IdentityStoreDecisionNode]EXPIRED',
        ],
      });
  });

  it('does not use the gate condition rule when the search was cut short', () => {
    // a session path, a gate condition path, then a node with more outcomes than the limit of states
    const cut = (limit?: number) =>
      byId(
        analyze(
          snapshot(
            [
              journey('j', 'c', {
                c: ref('ChoiceCollectorNode', { a: 'x', b: 'g', z: 'f' }),
                x: ref('SessionDataNode', { outcome: SUCCESS }),
                g: expired(),
                f: ref(
                  'LoginCountDecisionNode',
                  Object.fromEntries(
                    Array.from({ length: 40 }, (_, at) => [`o${at}`, FAILURE])
                  )
                ),
              }),
            ],
            [config('c', ['a', 'b', 'z']), config('g', GATE_IDS)]
          ),
          limit ? { limits: { maxStates: limit } } : undefined
        )
      ).j;
    expect(cut().verdict).toBe('GATE_CONDITION');
    expect(cut(20).verdict).toBe('UNGATED_DEFINITE');
  });

  it('does not use the gate condition rule when a wrong wire reaches Success, which is a critical finding of its own', () => {
    // a session path ends at a gate whose False outcome leads to Success; another path reaches Success by a gate condition
    const wire = (order: string[]) => {
      const connections: Record<string, string> = {};
      for (const name of order) connections[name] = name === 'cond' ? 'g' : 'x';
      return byId(
        analyze(
          snapshot(
            [
              journey('j', 'c', {
                c: ref('ChoiceCollectorNode', connections),
                g: expired(),
                x: ref('SessionDataNode', { outcome: 'w' }),
                w: ref(GATE, {
                  ...gateOutcomes(SUCCESS, FAILURE),
                  FALSE: SUCCESS,
                }),
              }),
            ],
            [config('c', order), config('g', GATE_IDS), config('w', GATE_IDS)]
          )
        )
      ).j;
    };
    for (const order of ORDERS)
      expect(wire(order)).toMatchObject({
        verdict: 'UNGATED_DEFINITE',
        denyReachesSuccess: true,
        sessionBound: true,
      });
  });

  it('keeps what a journey that evaluates the journey reads: the verdict of its worst gating, not the finding of the record', () => {
    // the inner journey has a path with no subject (low, since it is evaluated) and a gate condition (medium): the record
    // says the gate condition, and the journey that calls it still sees an ungated inner journey
    const data = snapshot(
      [
        journey('child', 'c', {
          c: ref('ChoiceCollectorNode', { cond: 'g', other: 'x' }),
          g: expired(),
          x: ref('SetStateNode', { outcome: SUCCESS }),
        }),
        journey('parent', 'i', {
          i: ref('InnerTreeEvaluatorNode', { true: SUCCESS, false: FAILURE }),
        }),
      ],
      [
        config('c', ['cond', 'other']),
        config('g', GATE_IDS),
        config('i', ['true', 'false'], { tree: 'child' }),
      ]
    );
    expect(byId(analyze(data))).toMatchObject({
      child: { verdict: 'GATE_CONDITION', callers: 1 },
      parent: { verdict: 'UNGATED_DEFINITE' },
    });
  });
});

describe('paths of the same rating', () => {
  const ORDERS = [
    ['a', 'b', 'c'],
    ['a', 'c', 'b'],
    ['b', 'a', 'c'],
    ['b', 'c', 'a'],
    ['c', 'a', 'b'],
    ['c', 'b', 'a'],
  ];
  /** The outcomes of a node in the order given, each leading to the node that `target` says. */
  const wired = (order: string[], target: (name: string) => string) =>
    Object.fromEntries(order.map((name) => [name, target(name)]));
  const records = (build: (order: string[]) => SessionGateSnapshot) =>
    ORDERS.map((order) => only(build(order)));

  it('shows the same path and flags for every order of the outcomes of the decision between them', () => {
    // three branches that each reach Success with no subject: the evidence is the path through the first outcome by name
    const found = records((order) =>
      snapshot(
        [
          journey('j', 'u', {
            u: username('d'),
            d: ref(
              'ChoiceCollectorNode',
              wired(order, (name) => `n${name}`)
            ),
            na: ref('SetStateNode', { outcome: SUCCESS }),
            nb: ref('SetStateNode', { outcome: SUCCESS }),
            nc: ref('SetStateNode', { outcome: SUCCESS }),
          }),
        ],
        [config('u', ['outcome']), config('d', order)]
      )
    );
    for (const record of found) expect(record).toEqual(found[0]);
    expect(found[0].path).toEqual([
      'ValidatedUsernameNode[ValidatedUsernameNode]outcome',
      'ChoiceCollectorNode[ChoiceCollectorNode]a',
      'SetStateNode[SetStateNode]outcome',
    ]);
  });

  it('shows the same path for every order when the branches meet in one node', () => {
    const found = records((order) =>
      snapshot(
        [
          journey('j', 'u', {
            u: username('d'),
            d: ref(
              'ChoiceCollectorNode',
              wired(order, () => 'm')
            ),
            m: ref('SetStateNode', { outcome: SUCCESS }),
          }),
        ],
        [config('u', ['outcome']), config('d', order)]
      )
    );
    for (const record of found) expect(record).toEqual(found[0]);
    expect(found[0].path[1]).toBe('ChoiceCollectorNode[ChoiceCollectorNode]a');
  });

  it('shows the same wrong wire for every order of the outcomes', () => {
    // two gates that each lead a failing outcome to Success, behind different outcomes of one node
    const found = records((order) =>
      snapshot(
        [
          journey('j', 'u', {
            u: username('d'),
            d: ref(
              'ChoiceCollectorNode',
              wired(order, (name) => `g${name}`)
            ),
            ga: ref(GATE, {
              ...gateOutcomes(SUCCESS, FAILURE),
              FALSE: SUCCESS,
            }),
            gb: ref(GATE, {
              ...gateOutcomes(SUCCESS, FAILURE),
              LOCKED: SUCCESS,
            }),
            gc: ref(GATE, {
              ...gateOutcomes(SUCCESS, FAILURE),
              FALSE: SUCCESS,
            }),
          }),
        ],
        [
          config('u', ['outcome']),
          config('d', order),
          config('ga', GATE_IDS),
          config('gb', GATE_IDS),
          config('gc', GATE_IDS),
        ]
      )
    );
    for (const record of found) expect(record).toEqual(found[0]);
    expect(found[0]).toMatchObject({ denyReachesSuccess: true });
    expect(found[0].path).toContain(
      'IdentityStoreDecisionNode[IdentityStoreDecisionNode]FALSE'
    );
    expect(found[0].path[1]).toBe('ChoiceCollectorNode[ChoiceCollectorNode]a');
  });

  it('never shows a path of a lower rating because it came first', () => {
    const found = records((order) =>
      snapshot(
        [
          journey('j', 'c', {
            c: ref(
              'ChoiceCollectorNode',
              wired(order, (name) => `n${name}`)
            ),
            na: ref('SetStateNode', { outcome: SUCCESS }),
            nb: username(SUCCESS),
            nc: ref('SessionDataNode', { outcome: SUCCESS }),
          }),
        ],
        [config('c', order)]
      )
    );
    for (const record of found)
      expect(record).toMatchObject({
        identitySource: true,
        path: [
          'ChoiceCollectorNode[ChoiceCollectorNode]b',
          'ValidatedUsernameNode[ValidatedUsernameNode]outcome',
        ],
      });
  });
});

describe('inner journeys', () => {
  const parent = (inner: SessionGateJourney[], tree = 'child') =>
    snapshot(
      [
        journey('parent', 'u', {
          u: username('i'),
          i: ref('InnerTreeEvaluatorNode', { true: SUCCESS, false: FAILURE }),
        }),
        ...inner,
      ],
      [
        config('u', ['outcome']),
        config('i', ['true', 'false'], { tree }),
        config('g', GATE_IDS),
        config('s', ['outcome']),
        config('d', ['true', 'false']),
      ]
    );
  const gatedChild = journey('child', 'g', {
    g: ref(GATE, gateOutcomes(SUCCESS, FAILURE)),
  });

  it('trusts a child that is gated and nothing else', () => {
    expect(byId(analyze(parent([gatedChild]))).parent.verdict).toBe('GATED');
    const ungated = journey('child', 's', {
      s: ref('SetStateNode', { outcome: SUCCESS }),
    });
    expect(byId(analyze(parent([ungated]))).parent.verdict).toBe(
      'UNGATED_DEFINITE'
    );
  });

  it('calls a parent probably gated when its child is only probably gated', () => {
    const probable = journey('child', 'd', {
      d: ref('ScriptedDecisionNode', { true: SUCCESS, false: FAILURE }),
    });
    expect(byId(analyze(parent([probable]))).parent.verdict).toBe(
      'PROBABLY_GATED'
    );
  });

  it('calls a parent possible when the child cannot be resolved', () => {
    expect(byId(analyze(parent([], 'nowhere'))).parent.verdict).toBe(
      'UNGATED_POSSIBLE'
    );
    expect(byId(analyze(parent([gatedChild], ''))).parent.verdict).toBe(
      'UNGATED_POSSIBLE'
    );
    const missingConfiguration = snapshot(
      [
        journey('parent', 'i', {
          i: ref('InnerTreeEvaluatorNode', { true: SUCCESS, false: FAILURE }),
        }),
        gatedChild,
      ],
      [config('g', GATE_IDS)]
    );
    expect(byId(analyze(missingConfiguration)).parent.verdict).toBe(
      'UNGATED_POSSIBLE'
    );
  });

  it('flags the Failure outcome of a trusted child that leads to Success, as the wrong wire of a gate', () => {
    const wrong = snapshot(
      [
        journey('parent', 'i', {
          i: ref('InnerTreeEvaluatorNode', { true: SUCCESS, false: SUCCESS }),
        }),
        gatedChild,
      ],
      [config('i', ['true', 'false'], { tree: 'child' }), config('g', GATE_IDS)]
    );
    expect(byId(analyze(wrong)).parent).toMatchObject({
      verdict: 'UNGATED_DEFINITE',
      denyReachesSuccess: true,
    });
  });

  it('ends on journeys that call each other and on a journey that calls itself', () => {
    const loop = snapshot(
      [
        journey('a', 'i', {
          i: ref('InnerTreeEvaluatorNode', { true: SUCCESS, false: FAILURE }),
        }),
        journey('b', 'j', {
          j: ref('InnerTreeEvaluatorNode', { true: SUCCESS, false: FAILURE }),
        }),
        journey('self', 'k', {
          k: ref('InnerTreeEvaluatorNode', { true: SUCCESS, false: FAILURE }),
        }),
      ],
      [
        config('i', ['true', 'false'], { tree: 'b' }),
        config('j', ['true', 'false'], { tree: 'a' }),
        config('k', ['true', 'false'], { tree: 'self' }),
      ]
    );
    const records = byId(analyze(loop));
    for (const name of ['a', 'b', 'self'])
      expect(records[name].verdict).toBe('UNGATED_POSSIBLE');
    expect(records.a.callers).toBe(1);
    expect(records.self.callers).toBe(0);
    // the cycle ends because a journey is never entered twice, not only because the nesting is limited
    const unlimited = byId(
      analyze(loop, { limits: { maxNesting: 1_000_000 } })
    );
    for (const name of ['a', 'b', 'self'])
      expect(unlimited[name].verdict).toBe('UNGATED_POSSIBLE');
  });

  it('does not follow a chain of inner journeys deeper than its limit, and does not trust the end of it', () => {
    const depth = 300;
    const journeys: SessionGateJourney[] = [];
    const nodes: SessionGateNode[] = [];
    for (let level = 0; level < depth; level++) {
      journeys.push(
        journey(`level-${level}`, `i${level}`, {
          [`i${level}`]: ref('InnerTreeEvaluatorNode', {
            true: SUCCESS,
            false: FAILURE,
          }),
        })
      );
      nodes.push(
        config(`i${level}`, ['true', 'false'], { tree: `level-${level + 1}` })
      );
    }
    journeys.push(
      journey('level-300', 'g', {
        g: ref(GATE, gateOutcomes(SUCCESS, FAILURE)),
      })
    );
    nodes.push(config('g', GATE_IDS));
    const records = byId(analyze(snapshot(journeys, nodes)));
    expect(records['level-0'].verdict).not.toBe('GATED');
    expect(records['level-300'].verdict).toBe('GATED');
    expect(records['level-299'].verdict).toBe('GATED');
  });

  describe('what the flags of an inner journey do for its parent', () => {
    const fragment = journey(
      'child',
      's',
      { s: ref('SetStateNode', { outcome: SUCCESS }) },
      { innerTreeOnly: true, noSession: true }
    );

    it('keeps the inner only flag of a journey that a parent evaluates', () => {
      const records = byId(analyze(parent([fragment])));
      expect(records.child).toMatchObject({
        innerTreeOnly: true,
        noSession: true,
        callers: 1,
      });
      expect(records.parent).toMatchObject({
        innerTreeOnly: false,
        noSession: false,
      });
    });

    it('never lets the no session flag of an inner journey protect its parent', () => {
      const records = byId(analyze(parent([fragment])));
      expect(records.child.verdict).toBe('UNGATED_DEFINITE');
      expect(records.parent).toMatchObject({
        verdict: 'UNGATED_DEFINITE',
        identitySource: true,
      });
    });
  });

  it('counts the distinct journeys that evaluate a journey, also from inside a page', () => {
    const data = snapshot(
      [
        journey('child', 'g', { g: ref(GATE, gateOutcomes(SUCCESS, FAILURE)) }),
        journey('p1', 'i', {
          i: ref('InnerTreeEvaluatorNode', { true: SUCCESS }),
          j: ref('InnerTreeEvaluatorNode', { true: SUCCESS }),
        }),
        journey('p2', 'pg', { pg: ref('PageNode', { outcome: SUCCESS }) }),
      ],
      [
        config('g', GATE_IDS),
        config('i', ['true'], { tree: 'child' }),
        config('j', ['true'], { tree: 'child' }),
        config('pg', ['outcome'], {
          nodes: [{ _id: 'inner', nodeType: 'InnerTreeEvaluatorNode' }],
        }),
        config('inner', ['true'], { tree: 'child' }),
      ]
    );
    expect(byId(analyze(data)).child.callers).toBe(2);
    expect(byId(analyze(data)).p1.callers).toBe(0);
  });
});

describe('the record of a journey', () => {
  it('reads a missing enabled flag as enabled, and any flag that is not true as off', () => {
    const data = snapshot([
      {
        _id: 'bare',
        entryNodeId: 'x',
        nodes: {},
        innerTreeOnly: 'true' as never,
        noSession: 1 as never,
        mustRun: true,
      },
      journey('off', 'x', {}, { enabled: false }),
    ]);
    const records = byId(analyze(data));
    expect(records.bare).toMatchObject({
      enabled: true,
      innerTreeOnly: false,
      transactionalOnly: false,
      noSession: false,
      mustRun: true,
    });
    expect(records.off.enabled).toBe(false);
  });

  it('is sorted by name, skips what is not a journey and is not fooled by hostile names', () => {
    const hostile = ['__proto__', 'constructor', 'toString', 'hasOwnProperty'];
    const journeys = hostile.map((name) =>
      journey(name, name, { [name]: username(SUCCESS) })
    );
    const records = analyze({
      journeys: [
        ...journeys,
        null as never,
        { _id: 7 } as never,
        journey('alpha', 'u', { u: username(SUCCESS) }),
      ],
      nodes: [
        null as never,
        ...hostile.map((name) => config(name, ['outcome'])),
      ],
    });
    expect(records.map((record) => record._id)).toEqual([
      '__proto__',
      'alpha',
      'constructor',
      'hasOwnProperty',
      'toString',
    ]);
    for (const record of records)
      expect(record.verdict).toBe('UNGATED_DEFINITE');
  });
});

describe('the limits', () => {
  const chain = (length: number, last = SUCCESS) => {
    const nodes: Record<string, ReturnType<typeof ref>> = {};
    for (let index = 0; index < length; index++)
      nodes[`n${index}`] = ref('ValidatedPasswordNode', {
        outcome: index === length - 1 ? last : `n${index + 1}`,
      });
    return snapshot([journey('long', 'n0', nodes)]);
  };

  it('keeps the start and the end of a long path and says how many steps it left out', () => {
    const record = only(chain(100));
    expect(record.verdict).toBe('UNGATED_DEFINITE');
    expect(record.path).toHaveLength(SESSION_GATE_LIMITS.maxPathSteps);
    expect(record.path[0]).toBe(
      'ValidatedPasswordNode[ValidatedPasswordNode]outcome'
    );
    expect(
      record.path.filter((step) => step.endsWith('steps not shown]'))
    ).toEqual(['[61 steps not shown]']);
    expect(only(chain(SESSION_GATE_LIMITS.maxPathSteps)).path).toHaveLength(
      SESSION_GATE_LIMITS.maxPathSteps
    );
    expect(
      only(chain(SESSION_GATE_LIMITS.maxPathSteps)).path.some((step) =>
        step.includes('not shown')
      )
    ).toBe(false);
  });

  it('follows a journey of 10,000 nodes in bounded time and returns a bounded record', () => {
    let record!: ReturnType<typeof only>;
    const milliseconds = leastCpuMilliseconds(() => {
      record = only(chain(10_000));
    }, 10_000);
    expect(milliseconds).toBeLessThan(10_000);
    expect(record.verdict).toBe('UNGATED_DEFINITE');
    expect(record.path).toHaveLength(SESSION_GATE_LIMITS.maxPathSteps);
    expect(JSON.stringify(record).length).toBeLessThan(5_000);
  });

  it('says that a journey with more paths than it follows is not verified, never that it is gated', () => {
    const record = only(chain(50), { limits: { maxStates: 10 } });
    expect(record.verdict).toBe('UNGATED_POSSIBLE');
    expect(record.path).toEqual([
      '[not verified: the journey has more than 10 paths to follow]',
    ]);
    const gated = only(CONTROLS['ctl-correct-login'], {
      limits: { maxStates: 2 },
    });
    expect(gated.verdict).toBe('UNGATED_POSSIBLE');
  });

  it('says that a journey with more nodes than it follows is not analysed', () => {
    const record = only(chain(30), { limits: { maxNodes: 20 } });
    expect(record).toMatchObject({
      verdict: 'UNGATED_POSSIBLE',
      opaqueNodes: 30,
    });
    expect(record.path).toEqual([
      '[not analysed: the journey has 30 nodes, more than the 20 that are followed]',
    ]);
  });

  it('follows a journey of exactly the limit of nodes and not one that has one more', () => {
    expect(only(chain(20), { limits: { maxNodes: 20 } }).verdict).toBe(
      'UNGATED_DEFINITE'
    );
    expect(only(chain(21), { limits: { maxNodes: 20 } })).toMatchObject({
      verdict: 'UNGATED_POSSIBLE',
      opaqueNodes: 21,
    });
  });

  it('follows inner journeys down to exactly the limit of nesting and not one level deeper', () => {
    /** `levels` journeys that evaluate one another in a chain; the last one is a gated journey. */
    const nested = (levels: number) => {
      const journeys: SessionGateJourney[] = [];
      const nodes: SessionGateNode[] = [];
      for (let level = 0; level < levels; level++) {
        journeys.push(
          journey(`level-${level}`, `i${level}`, {
            [`i${level}`]: ref('InnerTreeEvaluatorNode', {
              true: SUCCESS,
              false: FAILURE,
            }),
          })
        );
        nodes.push(
          config(`i${level}`, ['true', 'false'], { tree: `level-${level + 1}` })
        );
      }
      journeys.push(
        journey(`level-${levels}`, 'g', {
          g: ref(GATE, gateOutcomes(SUCCESS, FAILURE)),
        })
      );
      nodes.push(config('g', GATE_IDS));
      return byId(
        analyze(snapshot(journeys, nodes), { limits: { maxNesting: 5 } })
      );
    };
    // the journey at level 4 is the fifth that is followed
    expect(nested(4)['level-0'].verdict).toBe('GATED');
    expect(nested(5)['level-0'].verdict).not.toBe('GATED');
  });

  it('keeps a wide node, one with many outcomes, inside the same bound', () => {
    const connections: Record<string, string> = {};
    for (let index = 0; index < 5_000; index++)
      connections[`outcome-${index}`] = index % 2 ? SUCCESS : FAILURE;
    const data = snapshot(
      [journey('wide', 'x', { x: ref('ValidatedPasswordNode', connections) })],
      []
    );
    expect(only(data).verdict).toBe('UNGATED_DEFINITE');
  });

  it('masks the user info of an address in a name and cuts the text after masking', () => {
    const name = `${'a'.repeat(60)}https://user:${'secret'}${'pw'}@host.example.com/x`;
    const record = only(
      snapshot([
        journey('j', 'x', {
          x: {
            nodeType: 'ValidatedPasswordNode',
            displayName: name,
            connections: { outcome: SUCCESS },
          },
        }),
      ])
    );
    const [step] = record.path;
    expect(step).not.toContain('secretpw');
    expect(step).not.toContain('user:');
    expect(step).not.toContain('secr');
    expect(step.split('[')[0].length).toBeLessThanOrEqual(
      SESSION_GATE_LIMITS.maxTextLength
    );
    const long = only(
      snapshot([
        journey('j', 'x', {
          x: {
            nodeType: 'T'.repeat(5_000),
            displayName: 'N'.repeat(5_000),
            connections: { ['O'.repeat(5_000)]: SUCCESS },
          },
        }),
      ])
    );
    expect(long.path[0].length).toBeLessThanOrEqual(
      3 * SESSION_GATE_LIMITS.maxTextLength + 2
    );
  });
});

describe('the principle that every uncertainty adds findings', () => {
  const flagged = (record: SessionGateRecord) =>
    !['GATED', 'NO_SUCCESS_PATH'].includes(record.verdict);

  /** Journeys that put every node type into the positions that the analysis reads. */
  const corpus = (): SessionGateSnapshot => {
    const journeys: SessionGateJourney[] = [];
    const nodes: SessionGateNode[] = [];
    Object.entries(NODE_CLASSIFICATION).forEach(([type, row], index) => {
      const [user, step, page, kid] = ['user', 'step', 'page', 'kid'].map(
        (part) => `${part}-${index}`
      );
      const pass = row.passOutcomes ?? ['true'];
      const condition = row.conditionOutcomes ?? [];
      const outcomes = [
        ...pass,
        ...condition,
        'outcome',
        'true',
        'false',
        'Error',
      ];
      const to = (target: (outcome: string) => string) =>
        Object.fromEntries(
          outcomes.map((outcome) => [outcome, target(outcome)])
        );
      const through = (name: string, targets: (outcome: string) => string) =>
        journey(`${type}-${name}`, user, {
          [user]: username(step),
          [step]: ref(type, to(targets)),
        });
      journeys.push(
        // every outcome leads to Success
        through('open', () => SUCCESS),
        // only the pass outcomes lead to Success
        through('assisted', (o) => (pass.includes(o) ? SUCCESS : FAILURE)),
        // only the condition outcomes lead to Success
        through('condition', (o) =>
          condition.includes(o) ? SUCCESS : FAILURE
        ),
        // the node is the only one on the path, and it decides
        journey(`${type}-alone`, step, {
          [step]: ref(
            type,
            to((o) => (o === 'true' || o === 'outcome' ? SUCCESS : FAILURE))
          ),
        }),
        // the node is inside a page
        journey(`${type}-page`, page, {
          [page]: ref(
            'PageNode',
            Object.fromEntries(
              outcomes.map((o) => [
                `${kid}-${o}`,
                pass.includes(o) ? SUCCESS : FAILURE,
              ])
            )
          ),
        })
      );
      nodes.push(
        config(user, ['outcome']),
        config(step, outcomes, { objectLookup: true }),
        config(page, outcomes, { nodes: [{ _id: kid, nodeType: type }] })
      );
    });
    const controls = realmOf(Object.keys(CONTROLS));
    return {
      journeys: [
        ...journeys,
        journey('dead-end', 'dead', { dead: username(FAILURE) }),
        ...controls.journeys,
      ],
      nodes: [...nodes, config('dead', ['outcome']), ...controls.nodes],
    };
  };

  it('gives a corpus in which every verdict occurs', () => {
    const verdicts = new Set(analyze(corpus()).map((record) => record.verdict));
    expect([...verdicts].sort()).toEqual(
      [
        'GATED',
        'GATE_CONDITION',
        'NO_SUCCESS_PATH',
        'PROBABLY_GATED',
        'UNGATED_DEFINITE',
        'UNGATED_POSSIBLE',
      ].sort()
    );
  });

  it('never makes a flagged journey clean when the row of any node type is deleted', () => {
    const data = corpus();
    const before = byId(analyze(data));
    const flaggedBefore = Object.values(before).filter(flagged).length;
    expect(flaggedBefore).toBeGreaterThan(500);
    let checked = 0;
    const violations: string[] = [];
    for (const id of Object.keys(NODE_CLASSIFICATION)) {
      const classify = (type: string) =>
        type === id
          ? classifyNodeType('a type that has no row')
          : classifyNodeType(type);
      for (const record of analyze(data, { classify })) {
        checked++;
        if (flagged(before[record._id]) && !flagged(record))
          violations.push(
            `${id}: ${record._id} ${before[record._id].verdict} -> ${record.verdict}`
          );
      }
    }
    expect(violations).toEqual([]);
    expect(checked).toBe(
      Object.keys(NODE_CLASSIFICATION).length * data.journeys.length
    );
  });

  it('turns a row into an opaque node, never into a neutral one, when it is deleted', () => {
    const missing = classifyNodeType('a type that has no row');
    expect(missing.nodeClass).toBe('opaque');
    expect(missing.passOutcomes).toBeUndefined();
    expect(missing.surface).toBeUndefined();
  });
});
