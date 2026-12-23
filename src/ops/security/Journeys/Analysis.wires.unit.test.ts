/**
 * Run tests
 *
 *        npm run test:only Analysis.wires
 *
 * The wires of the ways of a journey to Success that no gate stops: which they are, that they are told by node ids and
 * outcomes and never by names or layout, and that they are a set, the same whatever the order in which the platform lists
 * anything and whichever way the search found first. A unit test over made-up journeys.
 */
import {
  built,
  collects,
  identifies,
  matrixLogin,
  matrixRegistration,
  node,
  realm,
  suspends,
} from '../../../test/utils/SecurityEmailLinkKit';
import {
  config,
  FAILURE,
  journey,
  ref,
  snapshot,
  SUCCESS,
} from '../../../test/utils/SecurityJourneyKit';
import { seeded } from '../../../test/utils/SecurityScopedJourneysKit';
import { securityWireHash } from '../ReadHash';
import {
  analyzeSessionGates,
  SESSION_GATE_LIMITS,
  type SessionGateLimits,
  type SessionGateNode,
  type SessionGateRecord,
  type SessionGateSnapshot,
} from './Analysis';
import { classifyNodeType } from './NodeClassification';

const recordOf = (
  data: SessionGateSnapshot,
  name: string = 'j',
  limits: Partial<SessionGateLimits> = {}
): SessionGateRecord =>
  analyzeSessionGates(data, { ways: true, limits }).find(
    (record) => record._id === name
  );

const wiresOf = (data: SessionGateSnapshot, name: string = 'j'): string[] =>
  recordOf(data, name).wires ?? [];

/** The wire from a node by an outcome, as the record names it. */
const wire = (from: string, outcome: string | null, to: string): string =>
  securityWireHash(from, outcome, to);
/** The way in to the first node. */
const entry = (to: string): string => securityWireHash('', null, to);

const sorted = (wires: string[]): string[] => [...wires].sort();

/** The wires of `after` that `before` does not have. */
const added = (before: string[], after: string[]): string[] =>
  after.filter((one) => !before.includes(one));

const username = (to: string) => ref('ValidatedUsernameNode', { outcome: to });
const password = (to: string) => ref('ValidatedPasswordNode', { outcome: to });
const gate = (outcomes: Record<string, string>) =>
  ref('IdentityStoreDecisionNode', outcomes);
const choice = (outcomes: Record<string, string>) =>
  ref('ChoiceCollectorNode', outcomes);
const GATE_OUTCOMES = ['True', 'False', 'Expired'];

/** The sample of the issue: one outcome of a choice node goes to a user name and then to Success. */
const sample = (other: string, names: [string, string] = ['known', 'other']) =>
  snapshot(
    [
      journey('alpha/Sample', 'c', {
        c: choice({ [names[0]]: 'u', [names[1]]: other }),
        u: username(SUCCESS),
      }),
    ],
    [config('c', names), config('u', ['outcome'])]
  );

describe('the ways of a journey', () => {
  it('are the wires on the way from the entry to Success, the way in included', () => {
    expect(sorted(wiresOf(sample(FAILURE), 'alpha/Sample'))).toEqual(
      sorted([entry('c'), wire('c', null, 'u'), wire('u', 'outcome', SUCCESS)])
    );
  });

  it('have a new wire when a second way to Success is added, though the path and its evidence stay', () => {
    const before = recordOf(sample(FAILURE), 'alpha/Sample');
    const after = recordOf(sample(SUCCESS), 'alpha/Sample');
    expect(after.path).toEqual(before.path);
    expect(after.verdict).toBe(before.verdict);
    expect(added(before.wires, after.wires)).toEqual([
      wire('c', null, SUCCESS),
    ]);
    expect(added(after.wires, before.wires)).toEqual([]);
    expect(after.labels[wire('c', null, SUCCESS)]).toBe(
      'ChoiceCollectorNode[ChoiceCollectorNode]other'
    );
  });

  it('do not change when choices and nodes are renamed or listed in another order', () => {
    const before = wiresOf(sample(SUCCESS), 'alpha/Sample');
    const renamed = sample(SUCCESS, ['yes', 'no']);
    renamed.journeys[0].nodes = {
      u: ref('ValidatedUsernameNode', { outcome: SUCCESS }, 'another name'),
      c: ref(
        'ChoiceCollectorNode',
        { no: SUCCESS, yes: 'u' },
        'renamed as well'
      ),
    };
    expect(wiresOf(renamed, 'alpha/Sample')).toEqual(before);
  });

  it('tell the outcomes of every node but a choice apart', () => {
    const login = (wired: Record<string, string>) =>
      snapshot(
        [
          journey('j', 'u', {
            u: username('s'),
            s: ref('AccountLockoutNode', wired),
          }),
        ],
        [config('u', ['outcome']), config('s', ['a', 'b'])]
      );
    expect(wiresOf(login({ a: SUCCESS, b: FAILURE }))).not.toEqual(
      wiresOf(login({ a: FAILURE, b: SUCCESS }))
    );
  });

  it('gain a wire when a gate is wired to Success by another outcome, or is removed', () => {
    const login = (passTo: string, falseTo: string, withGate = true) =>
      snapshot(
        [
          journey('j', 'c', {
            c: choice({ a: 'u', b: 'v' }),
            v: username(SUCCESS),
            u: username('p'),
            p: password(withGate ? 'g' : passTo),
            ...(withGate ? { g: gate({ True: passTo, False: falseTo }) } : {}),
          }),
        ],
        [
          config('c', ['a', 'b']),
          config('u', ['outcome']),
          config('v', ['outcome']),
          config('p', ['outcome']),
          config('g', GATE_OUTCOMES),
        ]
      );
    const gated = wiresOf(login(SUCCESS, FAILURE));
    expect(gated).toEqual(
      sorted([entry('c'), wire('c', null, 'v'), wire('v', 'outcome', SUCCESS)])
    );
    const rewired = wiresOf(login(SUCCESS, SUCCESS));
    expect(added(gated, rewired)).toContain(wire('g', 'False', SUCCESS));
    expect(added(rewired, gated)).toEqual([]);
    const removed = wiresOf(login(SUCCESS, FAILURE, false));
    expect(added(gated, removed)).toContain(wire('p', 'outcome', SUCCESS));
    expect(added(removed, gated)).toEqual([]);
  });

  it('are absent for a journey that is gated, and for one that cannot reach Success', () => {
    const record = recordOf(realm(matrixLogin), 'matrix-login');
    expect(record.verdict).toBe('GATED');
    expect(record).not.toHaveProperty('wires');
    expect(record).not.toHaveProperty('labels');
    const nowhere = recordOf(
      snapshot([journey('j', 'u', { u: username(FAILURE) })])
    );
    expect(nowhere.verdict).toBe('NO_SUCCESS_PATH');
    expect(nowhere).not.toHaveProperty('wires');
  });

  it('go through a page, by its outcomes', () => {
    const data = snapshot(
      [
        journey('j', 'pg', {
          pg: ref('PageNode', { outcome: SUCCESS }),
        }),
      ],
      [
        config('pg', ['outcome'], {
          nodes: [{ _id: 'kid', nodeType: 'ValidatedUsernameNode' }],
        }),
        config('kid', ['outcome']),
      ]
    );
    expect(wiresOf(data)).toEqual(
      sorted([entry('pg'), wire('pg', 'outcome', SUCCESS)])
    );
  });

  it('hold a way through the condition outcome of a gate, a custom node or a node that cannot be read, whatever its rating', () => {
    const through = (
      type: string,
      outcomes: Record<string, string>,
      unreadable: string[] = []
    ) =>
      wiresOf(
        snapshot(
          [journey('j', 'u', { u: username('n'), n: ref(type, outcomes) })],
          [config('u', ['outcome']), config('n', Object.keys(outcomes))],
          unreadable
        )
      );
    expect(
      through('IdentityStoreDecisionNode', {
        True: FAILURE,
        False: FAILURE,
        Expired: SUCCESS,
      })
    ).toContain(wire('n', 'Expired', SUCCESS));
    expect(
      through('ScriptedDecisionNode', { true: SUCCESS, false: FAILURE })
    ).toContain(wire('n', 'true', SUCCESS));
    expect(through('MessageNode', { true: SUCCESS }, ['n'])).toContain(
      wire('n', 'true', SUCCESS)
    );
  });

  it('keep a loop on the way, and leave out a loop that leads nowhere', () => {
    const data = snapshot(
      [
        journey('j', 'u', {
          u: username('d'),
          d: ref('AccountActiveDecisionNode', {
            true: SUCCESS,
            false: 'm',
            other: 'x',
          }),
          m: ref('MessageNode', { true: 'u' }),
          x: ref('MessageNode', { true: 'x' }),
        }),
      ],
      [config('u', ['outcome'])]
    );
    expect(wiresOf(data)).toEqual(
      sorted([
        entry('u'),
        wire('u', 'outcome', 'd'),
        wire('d', 'true', SUCCESS),
        wire('d', 'false', 'm'),
        wire('m', 'true', 'u'),
      ])
    );
  });

  it('leave out the nodes that the entry does not reach', () => {
    const data = snapshot(
      [journey('j', 'u', { u: username(SUCCESS), x: username(SUCCESS) })],
      []
    );
    expect(wiresOf(data)).toEqual(
      sorted([entry('u'), wire('u', 'outcome', SUCCESS)])
    );
  });

  it('are the way in alone when the journey starts at Success', () => {
    expect(wiresOf(snapshot([journey('j', SUCCESS, {})]))).toEqual([
      entry(SUCCESS),
    ]);
  });
});

describe('the ways and inner journeys', () => {
  const parent = (own: string = FAILURE, taken: string = SUCCESS) =>
    snapshot([
      journey('j', 'c', {
        c: choice({ inner: 'i', own }),
        i: ref('InnerTreeEvaluatorNode', { true: taken, false: FAILURE }),
      }),
    ]).journeys[0];
  const child = (
    nodes: Parameters<typeof journey>[2],
    extra: Parameters<typeof journey>[3] = {}
  ) => journey('child', 'k.u', nodes, extra);
  const gated = child({
    'k.u': username('k.g'),
    'k.g': gate({ True: SUCCESS, False: FAILURE }),
  });
  const open = child({ 'k.u': username(SUCCESS) });
  /** The inner journey with a second way that no gate stops. */
  const wider = child({
    'k.u': ref('AccountActiveDecisionNode', { true: SUCCESS, false: 'k.m' }),
    'k.m': ref('MessageNode', { true: SUCCESS }),
  });
  const narrow = child({
    'k.u': ref('AccountActiveDecisionNode', { true: SUCCESS, false: FAILURE }),
  });
  const configs: SessionGateNode[] = [
    config('c', ['inner', 'own']),
    config('i', ['true', 'false'], { tree: 'child' }),
    config('k.g', GATE_OUTCOMES),
  ];
  const data = (inner: typeof gated, own?: string, taken?: string) =>
    snapshot([parent(own, taken), inner], configs);
  const of = (inner: typeof gated, own?: string, taken?: string) =>
    wiresOf(data(inner, own, taken));

  it('hold the ways of an inner journey whose Success leads on to Success, the way into it included', () => {
    expect(of(open)).toEqual(
      sorted([
        entry('c'),
        wire('c', null, 'i'),
        wire('i', 'true', SUCCESS),
        entry('k.u'),
        wire('k.u', 'outcome', SUCCESS),
      ])
    );
    const record = recordOf(data(open));
    expect(record.labels[wire('k.u', 'outcome', SUCCESS)]).toBe(
      'child: ValidatedUsernameNode[ValidatedUsernameNode]outcome'
    );
  });

  it('gain a wire when a second way is added inside an inner journey, also one that only runs inside others', () => {
    for (const innerTreeOnly of [false, true]) {
      const before = of({ ...narrow, innerTreeOnly });
      const after = of({ ...wider, innerTreeOnly });
      expect(added(before, after)).toEqual(
        sorted([
          wire('k.u', 'false', 'k.m'),
          wire('k.m', 'true', SUCCESS),
        ]).sort()
      );
      expect(added(after, before)).toEqual([]);
    }
  });

  it('do not hold the ways of an inner journey whose Success leads nowhere', () => {
    expect(of(open, SUCCESS, FAILURE)).toEqual(
      sorted([entry('c'), wire('c', null, SUCCESS)])
    );
  });

  it('do not hold the ways of an inner journey that is left by its false outcome only', () => {
    // the way of `j` goes on by the false outcome, so nothing that succeeds inside lies on it
    const left = (inner: typeof gated) =>
      snapshot(
        [
          journey('j', 'i', {
            i: ref('InnerTreeEvaluatorNode', {
              true: FAILURE,
              false: SUCCESS,
            }),
          }),
          inner,
        ],
        configs
      );
    expect(wiresOf(left(narrow))).toEqual(
      sorted([entry('i'), wire('i', 'false', SUCCESS)])
    );
  });

  it('gain a wire when an inner journey that was gated no longer is', () => {
    const before = of(gated, SUCCESS);
    const after = of(open, SUCCESS);
    expect(before).toEqual(sorted([entry('c'), wire('c', null, SUCCESS)]));
    expect(added(before, after)).toEqual(
      expect.arrayContaining([
        wire('c', null, 'i'),
        wire('i', 'true', SUCCESS),
        wire('k.u', 'outcome', SUCCESS),
      ])
    );
    expect(added(after, before)).toEqual([]);
  });

  /** `a` evaluates `b`, which evaluates `c`, which has one way; `b` can also go back to `a`. */
  const nested = (names: [string, string, string], back: boolean) => {
    const [a, b, c] = names;
    const inner = (id: string, onFalse: string = FAILURE) =>
      ref('InnerTreeEvaluatorNode', { true: SUCCESS, false: onFalse });
    return snapshot(
      [
        journey(a, 'a.i', { 'a.i': inner('a.i') }),
        journey(b, 'b.i', {
          'b.i': inner('b.i', back ? 'b.back' : FAILURE),
          ...(back ? { 'b.back': inner('b.back') } : {}),
        }),
        journey(c, 'c.u', { 'c.u': username(SUCCESS) }),
      ],
      [
        config('a.i', ['true', 'false'], { tree: b }),
        config('b.i', ['true', 'false'], { tree: c }),
        config('b.back', ['true', 'false'], { tree: a }),
      ]
    );
  };

  it('hold the ways of the inner journeys of an inner journey, whatever the names and also in a cycle', () => {
    const deep = [entry('c.u'), wire('c.u', 'outcome', SUCCESS)];
    for (const names of [
      ['a', 'b', 'c'],
      ['c', 'b', 'a'],
      ['b', 'c', 'a'],
    ] as [string, string, string][]) {
      for (const back of [false, true]) {
        const made = nested(names, back);
        expect(wiresOf(made, names[0])).toEqual(expect.arrayContaining(deep));
        expect(wiresOf(made, names[1])).toEqual(expect.arrayContaining(deep));
      }
      // in the cycle, `a` and `b` each take the other's ways
      const made = nested(names, true);
      expect(wiresOf(made, names[1])).toEqual(
        expect.arrayContaining([entry('a.i'), wire('a.i', 'true', SUCCESS)])
      );
    }
  });

  it('are absent when those of an inner journey cannot all be told, or are too many together', () => {
    const made = data(wider);
    expect(recordOf(made).wires.length).toBeGreaterThan(5);
    expect(recordOf(made, 'j', { maxWires: 5 })).not.toHaveProperty('wires');
    // the inner journey alone holds more nodes than are followed
    const long = data(
      child({
        'k.u': username('k.m'),
        'k.m': username('k.n'),
        'k.n': username(SUCCESS),
      })
    );
    expect(recordOf(long, 'j', { maxNodes: 3 }).wires).toBeDefined();
    expect(recordOf(long, 'j', { maxNodes: 2 })).not.toHaveProperty('wires');
  });

  it('are absent when inner journeys are nested deeper than the analysis follows', () => {
    /** `count` journeys that each evaluate the next; the last one has an open way. */
    const chain = (count: number) =>
      snapshot(
        Array.from({ length: count }, (_, index) =>
          journey(`c${index}`, `c${index}.n`, {
            [`c${index}.n`]:
              index === count - 1
                ? username(SUCCESS)
                : ref('InnerTreeEvaluatorNode', { true: SUCCESS }),
          })
        ),
        Array.from({ length: count - 1 }, (_, index) =>
          config(`c${index}.n`, ['true', 'false'], { tree: `c${index + 1}` })
        )
      );
    const limits = { maxNesting: 3 };
    expect(recordOf(chain(3), 'c0', limits).wires).toHaveLength(6);
    expect(recordOf(chain(4), 'c0', limits)).not.toHaveProperty('wires');
    expect(recordOf(chain(4), 'c1', limits).wires).toHaveLength(6);
  });

  it('say that there is more than one when a node on a way leads to more than one, in the journey or in an inner one', () => {
    expect(recordOf(data(open))).not.toHaveProperty('multipleWays');
    expect(recordOf(data(wider)).multipleWays).toBe(true);
    expect(recordOf(data(open, SUCCESS)).multipleWays).toBe(true);
  });
});

describe('the ways and email links', () => {
  /** The loop of a choice, and behind another choice a link that leads nowhere: the recorded path is not the loop. */
  const looped = (link: string, names: [string, string, string]) =>
    realm(
      built('j', 'choose', {
        choose: node('ChoiceCollectorNode', {
          [names[0]]: 'choose',
          [names[1]]: SUCCESS,
          [names[2]]: 'collect',
        }),
        collect: collects(['mail'], 'link'),
        link: suspends('mail', link),
      })
    );

  it('hold the wire of a loop, though the path of the record does not take it, under any names of the outcomes', () => {
    for (const names of [
      ['a', 'b', 'm'],
      ['z', 'b', 'a'],
      ['m', 'z', 'a'],
    ] as [string, string, string][]) {
      const record = recordOf(looped(FAILURE, names));
      expect(record.path).toEqual([
        `ChoiceCollectorNode[ChoiceCollectorNode]${names[1]}`,
      ]);
      expect(sorted(record.wires)).toEqual(
        sorted([
          entry('j.choose'),
          wire('j.choose', null, 'j.choose'),
          wire('j.choose', null, SUCCESS),
        ])
      );
    }
  });

  it('hold the wires past a link that is not bound', () => {
    expect(wiresOf(looped(SUCCESS, ['a', 'b', 'm']))).toEqual(
      expect.arrayContaining([
        wire('j.choose', null, 'j.collect'),
        wire('j.collect', 'outcome', 'j.link'),
        wire('j.link', 'outcome', SUCCESS),
      ])
    );
  });

  it('leave out what is closed by a bound link', () => {
    const gatedByLink = recordOf(
      realm(matrixRegistration, matrixLogin),
      'matrix-registration'
    );
    expect(gatedByLink.verdict).toBe('GATED');
    expect(gatedByLink).not.toHaveProperty('wires');
    // one way goes by the bound link, the other goes around it
    const half = realm(
      built('j', 'form', {
        form: collects(['mail'], 'lookup'),
        lookup: identifies('mail', 'how', 'how'),
        how: node('AccountActiveDecisionNode', {
          true: 'link',
          false: SUCCESS,
        }),
        link: suspends('mail', SUCCESS),
      })
    );
    expect(wiresOf(half)).toEqual(
      sorted([
        entry('j.form'),
        wire('j.form', 'outcome', 'j.lookup'),
        wire('j.lookup', 'true', 'j.how'),
        wire('j.lookup', 'false', 'j.how'),
        wire('j.how', 'false', SUCCESS),
      ])
    );
  });
});

describe('the labels and the limits', () => {
  it('name each wire as a step of a path is named, masked, and the way in by its node', () => {
    const data = snapshot([
      journey('j', 'u', {
        u: ref(
          'ValidatedUsernameNode',
          { outcome: SUCCESS },
          'see https://alice:secret-value@openam-matrix.example.com/am'
        ),
      }),
    ]);
    const record = recordOf(data);
    expect(record.labels[wire('u', 'outcome', SUCCESS)]).toBe(record.path[0]);
    expect(record.labels[entry('u')]).toMatch(
      /^\[entry\]see https:\/\/.*\[ValidatedUsernameNode\]$/
    );
    expect(JSON.stringify(record.labels)).not.toContain('secret-value');
    expect(Object.keys(record.labels).sort()).toEqual(record.wires);
  });

  const chain = (length: number) =>
    snapshot([
      journey(
        'j',
        'n0',
        Object.fromEntries(
          Array.from({ length }, (_, index) => [
            `n${index}`,
            password(index === length - 1 ? SUCCESS : `n${index + 1}`),
          ])
        )
      ),
    ]);

  it('are absent above the most wires, when the search is cut short and for a journey that is not analysed', () => {
    expect(SESSION_GATE_LIMITS.maxWires).toBe(2_000);
    // a chain of n nodes has the way in and n wires
    expect(recordOf(chain(9), 'j', { maxWires: 10 }).wires).toHaveLength(10);
    expect(recordOf(chain(10), 'j', { maxWires: 10 })).not.toHaveProperty(
      'wires'
    );
    for (const limits of [{ maxStates: 5 }, { maxNodes: 5 }]) {
      const record = recordOf(chain(10), 'j', limits);
      expect(record.verdict).toBe('UNGATED_POSSIBLE');
      expect(record).not.toHaveProperty('wires');
    }
    // a search that was cut short after it found a way has no ways either
    const cut = recordOf(
      snapshot([
        journey('j', 'c', {
          c: choice({ a: SUCCESS, z: 'n0' }),
          ...chain(20).journeys[0].nodes,
        }),
      ]),
      'j',
      { maxStates: 5 }
    );
    expect(cut).not.toHaveProperty('wires');
  });

  it('are only said when they are asked for, and then nothing else of a record changes', () => {
    const data = sample(SUCCESS);
    const [without] = analyzeSessionGates(data);
    expect(without).not.toHaveProperty('wires');
    const { wires, labels, multipleWays, ...rest } = recordOf(
      data,
      'alpha/Sample'
    );
    expect(multipleWays).toBe(true);
    expect(wires.length).toBeGreaterThan(0);
    expect(Object.keys(labels)).toHaveLength(wires.length);
    expect(rest).toEqual(without);
  });
});

/** Every node type that a made-up journey takes, with its outcomes. */
const TYPES: [string, string[]][] = [
  ['ValidatedUsernameNode', ['outcome']],
  ['ValidatedPasswordNode', ['outcome']],
  ['ChoiceCollectorNode', ['a', 'b', 'c']],
  ['DataStoreDecisionNode', ['True', 'False']],
  ['IdentityStoreDecisionNode', ['True', 'False', 'Expired']],
  ['ScriptedDecisionNode', ['true', 'false']],
  ['MessageNode', ['true', 'false']],
  ['SetStateNode', ['outcome']],
  ['CreateObjectNode', ['CREATED', 'FAILURE']],
  ['AttributeCollectorNode', ['outcome']],
  ['IdentifyExistingUserNode', ['true', 'false']],
  ['EmailSuspendNode', ['outcome']],
];

/** A made-up realm of up to three journeys; with `linked`, journeys evaluate each other and send email links. */
function madeUp(seed: number, linked: boolean): SessionGateSnapshot {
  const random = seeded(seed);
  const pick = <T>(list: T[]): T => list[Math.floor(random() * list.length)];
  const count = 1 + Math.floor(random() * 3);
  const names = Array.from({ length: count }, (_, index) => `j${index}`);
  const journeys = [];
  const nodes: SessionGateNode[] = [];
  const types = TYPES.filter(
    ([type]) =>
      linked || !['EmailSuspendNode', 'IdentifyExistingUserNode'].includes(type)
  );
  if (linked) types.push(['InnerTreeEvaluatorNode', ['true', 'false']]);
  for (const name of names) {
    const size = 2 + Math.floor(random() * 6);
    const ids = Array.from({ length: size }, (_, index) => `${name}.n${index}`);
    const references: Record<string, ReturnType<typeof ref>> = {};
    ids.forEach((id, index) => {
      const [type, outcomes] = pick(types);
      const target = () => {
        const roll = random();
        if (roll < 0.45) return ids[index + 1] ?? SUCCESS;
        if (roll < 0.65) return SUCCESS;
        if (roll < 0.8) return FAILURE;
        return pick(ids);
      };
      references[id] = ref(
        type,
        Object.fromEntries(outcomes.map((outcome) => [outcome, target()]))
      );
      nodes.push(
        config(id, outcomes, {
          ...(type === 'InnerTreeEvaluatorNode' ? { tree: pick(names) } : {}),
          ...(type === 'AttributeCollectorNode'
            ? { attributesToCollect: ['mail'] }
            : {}),
          ...(type === 'IdentifyExistingUserNode'
            ? { identityAttribute: 'mail' }
            : {}),
          ...(type === 'EmailSuspendNode'
            ? { objectLookup: random() < 0.2, emailAttribute: 'mail' }
            : {}),
        })
      );
    });
    journeys.push(journey(name, ids[0], references));
  }
  return snapshot(journeys, nodes);
}

/** The same realm with everything that the platform could list in another order listed in another order. */
function shuffled(data: SessionGateSnapshot, seed: number) {
  const random = seeded(seed);
  const mix = <T>(list: T[]): T[] =>
    list
      .map((item): [number, T] => [random(), item])
      .sort(([left], [right]) => left - right)
      .map(([, item]) => item);
  const members = <T>(record: Record<string, T>): Record<string, T> =>
    Object.fromEntries(mix(Object.entries(record)));
  return {
    journeys: mix(data.journeys).map((one) => ({
      ...one,
      nodes: members(
        Object.fromEntries(
          Object.entries(one.nodes).map(([id, reference]) => [
            id,
            { ...reference, connections: members(reference.connections) },
          ])
        )
      ),
    })),
    nodes: mix(data.nodes),
    unreadable: [],
  };
}

/**
 * The wires of a journey without inner journeys and email links, found by a plain walk: the edges that are no pass outcome
 * of a gate, from a node that the entry reaches by such edges to a node that reaches Success by such edges.
 */
function walked(data: SessionGateSnapshot, name: string): string[] {
  const one = data.journeys.find((item) => item._id === name);
  const edges = Object.entries(one.nodes).flatMap(([from, reference]) => {
    const passes = (
      classifyNodeType(reference.nodeType).passOutcomes ?? []
    ).map((outcome) => outcome.toLowerCase());
    return Object.entries(reference.connections)
      .filter(([outcome]) => !passes.includes(outcome.toLowerCase()))
      .map(([outcome, to]) => ({
        from,
        outcome: reference.nodeType === 'ChoiceCollectorNode' ? null : outcome,
        to,
      }));
  });
  const closure = (start: string, next: (id: string) => string[]) => {
    const found = new Set([start]);
    for (const id of found) for (const other of next(id)) found.add(other);
    return found;
  };
  const reached = closure(one.entryNodeId, (id) =>
    edges.filter((edge) => edge.from === id).map((edge) => edge.to)
  );
  const succeeding = closure(SUCCESS, (id) =>
    edges.filter((edge) => edge.to === id).map((edge) => edge.from)
  );
  return [
    ...new Set([
      ...(succeeding.has(one.entryNodeId) ? [entry(one.entryNodeId)] : []),
      ...edges
        .filter((edge) => reached.has(edge.from) && succeeding.has(edge.to))
        .map((edge) => wire(edge.from, edge.outcome, edge.to)),
    ]),
  ].sort();
}

describe('the ways over made-up realms', () => {
  it('are, for 2,000 realms without inner journeys and email links, exactly the wires that a plain walk finds', () => {
    let journeys = 0;
    for (let seed = 1; seed <= 2_000; seed++) {
      const data = madeUp(seed, false);
      for (const record of analyzeSessionGates(data, { ways: true })) {
        expect([seed, record._id, record.wires ?? []]).toEqual([
          seed,
          record._id,
          walked(data, record._id),
        ]);
        if (record.wires) journeys++;
      }
    }
    // the check above has something to check
    expect(journeys).toBeGreaterThan(1_500);
  }, 120_000);

  it('are, for 2,000 realms with inner journeys and email links, the same in every order, and hold the recorded path', () => {
    let journeys = 0;
    let covered = 0;
    for (let seed = 1; seed <= 2_000; seed++) {
      const data = madeUp(seed, true);
      const records = analyzeSessionGates(data, { ways: true });
      for (let turn = 1; turn <= 3; turn++)
        expect([
          seed,
          analyzeSessionGates(shuffled(data, seed * 10 + turn), {
            ways: true,
          }),
        ]).toEqual([seed, records]);
      for (const record of records) {
        if (!record.wires) continue;
        journeys++;
        // a step of the path is the label of one of the wires (a choice has one wire for several outcomes)
        const labels = Object.values(record.labels);
        for (const step of record.path) {
          if (step.includes('[ChoiceCollectorNode]')) continue;
          expect([seed, record._id, labels]).toEqual([
            seed,
            record._id,
            expect.arrayContaining([step]),
          ]);
          covered++;
        }
      }
    }
    expect(journeys).toBeGreaterThan(1_500);
    expect(covered).toBeGreaterThan(1_500);
  }, 120_000);
});
