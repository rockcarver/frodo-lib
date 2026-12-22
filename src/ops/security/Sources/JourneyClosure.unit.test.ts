/**
 * Run tests
 *
 *        npm run test:only JourneyClosure
 *
 * The closure of the journeys that a scoped read is for, and the two cases in which the read is widened. Pure functions over
 * journeys and node configurations made up here.
 */
import { leastCpuMilliseconds } from '../../../test/utils/CpuTime';
import {
  config,
  FAILURE,
  journey,
  ref,
  SUCCESS,
} from '../../../test/utils/SecurityJourneyKit';
import {
  randomCallWorld,
  seeded,
} from '../../../test/utils/SecurityScopedJourneysKit';
import {
  analyzeSessionGates,
  type SessionGateJourney,
  type SessionGateNode,
} from '../Journeys/Analysis';
import { nodesOfClosure, scopeOfJourneys } from './JourneyClosure';

const INNER = 'InnerTreeEvaluatorNode';
const PAGE = 'PageNode';

/** Journeys that evaluate others: `calls` maps a name to the names that it evaluates, each by a node of its own. */
function calling(calls: Record<string, string[]>): {
  journeys: SessionGateJourney[];
  known: Map<string, SessionGateNode>;
} {
  const journeys: SessionGateJourney[] = [];
  const known = new Map<string, SessionGateNode>();
  for (const [name, callees] of Object.entries(calls)) {
    const nodes: Record<string, ReturnType<typeof ref>> = {};
    callees.forEach((callee, index) => {
      const id = `${name}.${index}`;
      nodes[id] = ref(INNER, { true: SUCCESS, false: FAILURE });
      known.set(id, config(id, ['true', 'false'], { tree: callee }));
    });
    journeys.push(journey(name, `${name}.0`, nodes));
  }
  return { journeys, known };
}

const scopeOf = (
  calls: Record<string, string[]>,
  subjects: string[],
  nesting?: number
) => {
  const { journeys, known } = calling(calls);
  const scope = scopeOfJourneys(journeys, known, subjects, nesting);
  return { closure: [...scope.closure].sort(), widened: scope.widened };
};

describe('the closure of a scope', () => {
  it('is empty for no subject and for a subject that no journey has', () => {
    expect(scopeOf({ a: [] }, [])).toEqual({ closure: [], widened: false });
    expect(scopeOf({ a: [] }, ['b'])).toEqual({ closure: [], widened: false });
  });

  it('is the subject and the journeys that it evaluates, recursively, and no other', () => {
    const calls = { a: ['b'], b: ['c'], c: [], d: ['a'], e: [] };
    expect(scopeOf(calls, ['a'])).toEqual({
      closure: ['a', 'b', 'c'],
      widened: false,
    });
    expect(scopeOf(calls, ['b'])).toEqual({
      closure: ['b', 'c'],
      widened: false,
    });
    expect(scopeOf(calls, ['a', 'e'])).toEqual({
      closure: ['a', 'b', 'c', 'e'],
      widened: false,
    });
  });

  it('is not widened by a journey that two journeys evaluate, which is no cycle', () => {
    expect(
      scopeOf({ a: ['b', 'c'], b: ['d'], c: ['d'], d: [] }, ['a']).widened
    ).toBe(false);
  });

  it('is not widened by a journey that evaluates itself, or by a cycle that the subject does not reach', () => {
    expect(scopeOf({ a: ['a'] }, ['a'])).toEqual({
      closure: ['a'],
      widened: false,
    });
    expect(
      scopeOf({ a: ['b'], b: [], p: ['q'], q: ['p'] }, ['a']).widened
    ).toBe(false);
    // a journey that reaches a cycle but is not in it is widened too: the cycle is in its closure
    expect(scopeOf({ a: ['p'], p: ['q'], q: ['p'] }, ['a']).widened).toBe(true);
  });

  it('is widened by a cycle that only the second of two subjects reaches', () => {
    const calls = { a: ['b'], b: [], c: ['d'], d: ['c'] };
    expect(scopeOf(calls, ['a']).widened).toBe(false);
    expect(scopeOf(calls, ['a', 'c']).widened).toBe(true);
    expect(scopeOf(calls, ['c', 'a']).widened).toBe(true);
  });

  it.each([
    ['two journeys', { a: ['b'], b: ['a'] }],
    ['three journeys', { a: ['b'], b: ['c'], c: ['a'] }],
    [
      'two journeys that also name themselves',
      { a: ['a', 'b'], b: ['b', 'a'] },
    ],
    [
      'a journey that is reached after a long way',
      { a: ['b'], b: ['c'], c: ['d'], d: ['c'] },
    ],
  ])('is widened by a cycle of %s', (_, calls) => {
    expect(scopeOf(calls, ['a']).widened).toBe(true);
  });

  it('is widened when a chain of more journeys than the nesting runs through the closure, above it, below it or across', () => {
    const calls = { a: ['b'], b: ['c'], c: ['d'], d: [], z: [] };
    // the journeys that reach `c` are b and a, and d lies below it: a chain of four journeys
    expect(scopeOf(calls, ['c'], 4).widened).toBe(false);
    expect(scopeOf(calls, ['c'], 3).widened).toBe(true);
    expect(scopeOf(calls, ['c'], 2).widened).toBe(true);
    expect(scopeOf(calls, ['d'], 4).widened).toBe(false);
    expect(scopeOf(calls, ['d'], 3).widened).toBe(true);
    expect(scopeOf(calls, ['a'], 4)).toEqual({
      closure: ['a', 'b', 'c', 'd'],
      widened: false,
    });
    expect(scopeOf(calls, ['a'], 3).widened).toBe(true);
    // a journey that nobody evaluates, and that evaluates nobody, is a chain of one journey
    expect(scopeOf(calls, ['z'], 1).widened).toBe(false);
    expect(scopeOf(calls, ['z'], 0).widened).toBe(true);
  });

  it('counts the longest chain, however many ways lead to a journey and however short some of them are', () => {
    // a evaluates b and c, which both evaluate d: three journeys in a row, four in all
    const diamond = { a: ['b', 'c'], b: ['d'], c: ['d'], d: [] };
    expect(scopeOf(diamond, ['d'], 3).widened).toBe(false);
    expect(scopeOf(diamond, ['d'], 2).widened).toBe(true);
    // a long way and a short one from a to d: the long one counts, a-b-c-d
    const uneven = { a: ['d', 'b'], b: ['c'], c: ['d'], d: [] };
    expect(scopeOf(uneven, ['d'], 4).widened).toBe(false);
    expect(scopeOf(uneven, ['d'], 3).widened).toBe(true);
    // the longest way is not the first one that is found: the order of the callees decides nothing
    expect(
      scopeOf({ a: ['b', 'd'], b: ['c'], c: ['d'], d: [] }, ['d'], 3).widened
    ).toBe(true);
    // two ends below a journey, a short way and a long one: whichever is listed first, the long one counts
    for (const callees of [
      ['e', 'b'],
      ['b', 'e'],
    ])
      expect(
        scopeOf({ a: callees, b: ['c'], c: ['d'], d: [], e: [] }, ['a'], 3)
          .widened
      ).toBe(true);
  });

  it('is not widened by journeys that share a journey, however many they are: that is no chain', () => {
    // 100 journeys evaluate one hub: the longest chain is two journeys, though 101 reach the hub
    const calls: Record<string, string[]> = { hub: [] };
    for (let index = 0; index < 100; index++)
      calls[`c${String(index).padStart(3, '0')}`] = ['hub'];
    expect(scopeOf(calls, ['hub']).widened).toBe(false);
    expect(scopeOf(calls, ['c000']).widened).toBe(false);
    expect(scopeOf(calls, ['c000'], 2).widened).toBe(false);
    expect(scopeOf(calls, ['c000'], 1).widened).toBe(true);
    // and a hub that evaluates a hundred journeys of its own
    const fan: Record<string, string[]> = {
      top: Array.from({ length: 100 }, (_, i) => `l${i}`),
    };
    for (let index = 0; index < 100; index++) fan[`l${index}`] = [];
    expect(scopeOf(fan, ['top']).widened).toBe(false);
    expect(scopeOf(fan, ['top'], 1).widened).toBe(true);
  });

  it('is not widened by two chains that meet: their journeys added up are no chain', () => {
    // x0 to x39 evaluate one another and then m0 to m9, so do y0 to y39: 90 journeys, the longest chain 50
    const calls: Record<string, string[]> = {};
    for (let index = 0; index < 40; index++) {
      calls[`x${index}`] = [index === 39 ? 'm0' : `x${index + 1}`];
      calls[`y${index}`] = [index === 39 ? 'm0' : `y${index + 1}`];
    }
    for (let index = 0; index < 10; index++)
      calls[`m${index}`] = index === 9 ? [] : [`m${index + 1}`];
    expect(scopeOf(calls, ['m0'], 50).widened).toBe(false);
    expect(scopeOf(calls, ['m0'], 49).widened).toBe(true);
    expect(scopeOf(calls, ['m9'], 50).widened).toBe(false);
    expect(scopeOf(calls, ['x20'], 50).widened).toBe(false);
  });

  it('does not take a journey that evaluates itself for a step of a chain', () => {
    // four journeys reach x, the longest chain is a-x
    const calls = { a: ['a', 'x'], x: [], y: ['x'], z: ['x'] };
    expect(scopeOf(calls, ['x'], 2).widened).toBe(false);
    expect(scopeOf(calls, ['x'], 1).widened).toBe(true);
  });

  it('counts a cycle above the closure by its own journeys and the journeys below it, added to the chain above it', () => {
    // p and q evaluate each other, q and r evaluate the closure s: the longest path is r-q-p, then s is below q: four journeys at most
    const calls = { p: ['q'], q: ['p', 's'], r: ['q'], s: [] };
    expect(scopeOf(calls, ['s'], 4).widened).toBe(false);
    // the bound is safe, not exact: p, q and s are below the cycle and r is a chain of one, so 1 + 3
    expect(scopeOf(calls, ['s'], 3).widened).toBe(true);
    expect(scopeOf(calls, ['s'], 3).closure).toEqual(['s']);
  });

  it('is not widened by a cycle of two among the callers of a hub: the others are no chain, however many they are', () => {
    for (const callers of [98, 200]) {
      const calls: Record<string, string[]> = { hub: [] };
      for (let index = 0; index < callers; index++)
        calls[`c${String(index).padStart(3, '0')}`] = ['hub'];
      calls.c000 = ['hub', 'c001'];
      calls.c001 = ['hub', 'c000'];
      expect(scopeOf(calls, ['hub']).widened).toBe(false);
      expect(scopeOf(calls, ['c005']).widened).toBe(false);
      // c000 and c001 and the hub below them are three, and a caller of one chain with them adds one: four journeys at most
      expect(scopeOf(calls, ['hub'], 4).widened).toBe(false);
      expect(scopeOf(calls, ['hub'], 3).widened).toBe(true);
      // a journey of the cycle holds it in its closure
      expect(scopeOf(calls, ['c000']).widened).toBe(true);
    }
  });

  it('widens a ring around a hub only when ring and hub are more journeys than the nesting', () => {
    const ring = (size: number) => {
      const calls: Record<string, string[]> = { hub: [] };
      for (let index = 0; index < size; index++)
        calls[`r${String(index).padStart(2, '0')}`] = [
          `r${String((index + 1) % size).padStart(2, '0')}`,
          ...(index === 0 ? ['hub'] : []),
        ];
      return calls;
    };
    // 63 journeys of the ring and the hub: a path of 64 journeys, which is followed whole
    expect(scopeOf(ring(63), ['hub']).widened).toBe(false);
    expect(scopeOf(ring(64), ['hub']).widened).toBe(true);
  });

  it('follows the default nesting of the analysis, 64: a chain of 64 journeys is followed whole, a chain of 65 is not', () => {
    const chain = (length: number) =>
      Object.fromEntries(
        Array.from({ length }, (_, index) => [
          `j${String(index).padStart(3, '0')}`,
          index + 1 < length ? [`j${String(index + 1).padStart(3, '0')}`] : [],
        ])
      );
    expect(scopeOf(chain(63), ['j000']).widened).toBe(false);
    expect(scopeOf(chain(64), ['j000']).widened).toBe(false);
    expect(scopeOf(chain(64), ['j063']).widened).toBe(false);
    expect(scopeOf(chain(65), ['j000']).widened).toBe(true);
    expect(scopeOf(chain(65), ['j032']).widened).toBe(true);
    expect(scopeOf(chain(65), ['j064']).widened).toBe(true);
  });

  it('visits each journey once, however many ways lead to it: a ladder of 24 diamonds is not 16 million paths', () => {
    const calls: Record<string, string[]> = {};
    for (let rung = 0; rung < 24; rung++) {
      calls[`a${rung}`] = [`b${rung}`, `c${rung}`];
      calls[`b${rung}`] = [`a${rung + 1}`];
      calls[`c${rung}`] = [`a${rung + 1}`];
    }
    calls.a24 = [];
    let scope!: ReturnType<typeof scopeOf>;
    const milliseconds = leastCpuMilliseconds(() => {
      scope = scopeOf(calls, ['a0']);
    }, 2_000);
    expect(scope.closure).toHaveLength(73);
    expect(milliseconds).toBeLessThan(2_000);
  });

  it('takes the last entry of a name that is listed twice, as the analysis does', () => {
    const { journeys, known } = calling({ a: ['b'], b: [], c: [] });
    const again = journey('a', 'a.x', { 'a.x': ref(INNER, {}) });
    known.set('a.x', config('a.x', [], { tree: 'c' }));
    const scope = scopeOfJourneys([...journeys, again], known, ['a']);
    expect([...scope.closure].sort()).toEqual(['a', 'c']);
  });

  it('follows an evaluator of the journey itself, never one inside a page, and only when its configuration names a journey that exists', () => {
    const journeys = [
      journey('a', 'a.p', {
        'a.p': ref(PAGE, {}),
        'a.n': ref('ValidatedUsernameNode', {}),
        'a.m': ref(INNER, {}),
        'a.u': ref(INNER, {}),
        'a.t': ref(INNER, {}),
      }),
      journey('b', 'b.i', {}),
      journey('c', 'c.i', {}),
      journey('d', 'd.i', {}),
    ];
    const known = new Map<string, SessionGateNode>([
      [
        'a.p',
        config('a.p', [], {
          nodes: [{ _id: 'a.p~0', nodeType: INNER }] as never,
        }),
      ],
      ['a.p~0', config('a.p~0', [], { tree: 'b' })],
      // a node that is not an evaluator holds a `tree` member: not followed
      ['a.n', config('a.n', [], { tree: 'c' })],
      // an evaluator whose configuration was not read: no journey to follow
      ['a.m', config('a.m', [], { tree: 'nowhere' })],
      ['a.t', config('a.t', [], { tree: 'd' })],
    ]);
    const scope = scopeOfJourneys(journeys, known, ['a']);
    expect([...scope.closure].sort()).toEqual(['a', 'd']);
  });

  it.each(['__proto__', 'constructor', 'toString'])(
    'treats %s as a name like any other',
    (name) => {
      const { journeys, known } = calling({ [name]: ['b'], b: [], x: [] });
      expect(
        [...scopeOfJourneys(journeys, known, [name]).closure].sort()
      ).toEqual([name, 'b'].sort());
      expect(scopeOfJourneys(journeys, known, ['valueOf']).closure.size).toBe(
        0
      );
      // and as a step of a chain
      expect(scopeOf({ [name]: ['b'], b: [] }, ['b'], 1).widened).toBe(true);
      expect(scopeOf({ [name]: ['b'], b: [] }, ['b'], 2).widened).toBe(false);
    }
  );

  it('reaches the end of a chain of 100,000 journeys without a deep stack', () => {
    const calls: Record<string, string[]> = {};
    for (let index = 0; index < 100_000; index++)
      calls[`j${index}`] = index + 1 < 100_000 ? [`j${index + 1}`] : [];
    const scope = scopeOf(calls, ['j0']);
    expect(scope.closure).toHaveLength(100_000);
    expect(scope.widened).toBe(true);
    // a cycle of the same length that nothing leads out of
    calls.j99999 = ['j0'];
    expect(scopeOf(calls, ['j0']).widened).toBe(true);
  });
});

/**
 * Runs `run` and counts what it does with sets, maps and the array methods that
 * scan a whole list: how many entries they hold, visit or look through. A count
 * of work does not depend on the speed of the machine, as a stopwatch does, so
 * that a walk that looks at all journeys for each journey shows in it at once.
 * It sees only those constructs: a walk written with `for...of`, `forEach`,
 * `reduce`, `sort` or `JSON.stringify` is seen by the timing in
 * `JourneyClosure.growth`, which measures `scopeOfJourneys`, `nodesOfClosure`
 * and the reader as well.
 */
function countedWork(run: () => void): number {
  let work = 0;
  const RealSet = globalThis.Set;
  const RealMap = globalThis.Map;
  class CountedSet<T> extends RealSet<T> {
    override has(value: T) {
      work++;
      return super.has(value);
    }
    override add(value: T) {
      work++;
      return super.add(value);
    }
    override delete(value: T) {
      work++;
      return super.delete(value);
    }
    override *[Symbol.iterator](): SetIterator<T> {
      for (const value of super[Symbol.iterator]()) {
        work++;
        yield value;
      }
    }
  }
  class CountedMap<K, V> extends RealMap<K, V> {
    override has(key: K) {
      work++;
      return super.has(key);
    }
    override get(key: K) {
      work++;
      return super.get(key);
    }
    override set(key: K, value: V) {
      work++;
      return super.set(key, value);
    }
    override delete(key: K) {
      work++;
      return super.delete(key);
    }
    override *[Symbol.iterator](): MapIterator<[K, V]> {
      for (const entry of super[Symbol.iterator]()) {
        work++;
        yield entry;
      }
    }
    override keys(): MapIterator<K> {
      return this[Symbol.iterator]().map(([key]) => key);
    }
    override values(): MapIterator<V> {
      return this[Symbol.iterator]().map(([, value]) => value);
    }
  }
  const scanning = [
    'includes',
    'indexOf',
    'lastIndexOf',
    'find',
    'findIndex',
    'some',
    'every',
    'filter',
    'slice',
    'concat',
  ] as const;
  const originals = scanning.map((name) => Array.prototype[name]);
  const replace = (name: string, value: unknown) =>
    Object.defineProperty(Array.prototype, name, {
      value,
      configurable: true,
      writable: true,
    });
  try {
    (globalThis as { Set: unknown }).Set = CountedSet;
    (globalThis as { Map: unknown }).Map = CountedMap;
    scanning.forEach((name, index) =>
      replace(name, function (this: unknown[], ...args: unknown[]) {
        work += this.length;
        return (originals[index] as (...a: unknown[]) => unknown).apply(
          this,
          args
        );
      })
    );
    run();
  } finally {
    globalThis.Set = RealSet;
    globalThis.Map = RealMap;
    scanning.forEach((name, index) => replace(name, originals[index]));
  }
  return work;
}

describe('the work of the closure', () => {
  /** Realms of `size` journeys in which the closure, the journeys above it or both are large, and the subject that they are read for. */
  const SHAPES: [
    string,
    (size: number) => [Record<string, string[]>, string],
  ][] = [
    [
      'a chain, read for the middle journey',
      (size) => [
        Object.fromEntries(
          Array.from({ length: size }, (_, i) => [
            `j${i}`,
            i + 1 < size ? [`j${i + 1}`] : [],
          ])
        ),
        `j${size >> 1}`,
      ],
    ],
    [
      'a hub that every other journey evaluates',
      (size) => [
        Object.fromEntries(
          Array.from({ length: size }, (_, i) => [
            `j${i}`,
            i === 0 ? [] : ['j0'],
          ])
        ),
        'j0',
      ],
    ],
    [
      'a journey that evaluates every other',
      (size) => [
        Object.fromEntries(
          Array.from({ length: size }, (_, i) => [
            `j${i}`,
            i === 0
              ? Array.from({ length: size - 1 }, (_, k) => `j${k + 1}`)
              : [],
          ])
        ),
        'j0',
      ],
    ],
    [
      'a ring',
      (size) => [
        Object.fromEntries(
          Array.from({ length: size }, (_, i) => [
            `j${i}`,
            [`j${(i + 1) % size}`],
          ])
        ),
        'j0',
      ],
    ],
    [
      'two chains that meet, read for the journey where they meet',
      (size) => {
        const half = size >> 1;
        const calls: Record<string, string[]> = { meet: [] };
        for (let i = 0; i < half; i++) {
          calls[`x${i}`] = [i + 1 < half ? `x${i + 1}` : 'meet'];
          calls[`y${i}`] = [i + 1 < half ? `y${i + 1}` : 'meet'];
        }
        return [calls, 'meet'];
      },
    ],
    [
      'a cycle above the closure',
      (size) => {
        const calls: Record<string, string[]> = { leaf: [] };
        for (let i = 0; i < size - 1; i++)
          calls[`j${i}`] = [`j${(i + 1) % (size - 1)}`, 'leaf'];
        return [calls, 'leaf'];
      },
    ],
  ];

  /** The work of reading the closure of one subject of a realm. */
  const workOf = (calls: Record<string, string[]>, subject: string) => {
    const { journeys, known } = calling(calls);
    return countedWork(() => {
      scopeOfJourneys(journeys, known, [subject]);
    });
  };

  it.each(SHAPES)(
    'grows with the number of journeys, not with its square: %s',
    (_, make) => {
      const small = workOf(...make(1_000));
      const large = workOf(...make(2_000));
      // twice the journeys, twice the work (a walk that looks through all journeys for each journey would make it four times)
      expect(large / small).toBeLessThan(2.3);
      expect(large).toBeLessThan(2_000 * 60);
    }
  );

  it('shows the work of a walk that looks through all journeys for each of them with a scan that it counts, so that the counts above can fail', () => {
    const quadratic = (size: number) =>
      countedWork(() => {
        const seen = new Set<string>();
        for (let index = 0; index < size; index++)
          if (![...seen].includes(`j${index}`)) seen.add(`j${index}`);
      });
    expect(quadratic(2_000) / quadratic(1_000)).toBeGreaterThan(3.5);
  });
});

describe('the rule against the analysis, with the nesting that the analysis follows made small', () => {
  const GATE = 'IdentityStoreDecisionNode';

  /**
   * Journeys that evaluate each other as a graph without cycles: each has a gate
   * and up to two evaluators of later journeys. A gate keeps its journey from
   * calling (a pass outcome leads to the evaluator), lets it (a deny outcome
   * does), or the journey is a login.
   */
  function dagWorld(seed: number, size: number) {
    const random = seeded(seed);
    const pick = <T>(list: readonly T[]) =>
      list[Math.floor(random() * list.length)];
    const name = (index: number) => `d${String(index).padStart(2, '0')}`;
    const journeys: SessionGateJourney[] = [];
    const nodes: SessionGateNode[] = [];
    for (let index = 0; index < size; index++) {
      const later = Array.from({ length: size - index - 1 }, (_, k) =>
        name(index + 1 + k)
      );
      const callees = new Set(
        later.length
          ? Array.from({ length: pick([0, 1, 1, 1, 1, 2]) }, () => pick(later))
          : []
      );
      const id = name(index);
      const inner = [...callees].map((_, k) => `${id}.i${k}`);
      const first = inner[0];
      const connections = pick([
        { TRUE: first ?? SUCCESS, FALSE: FAILURE },
        { TRUE: first ?? SUCCESS, FALSE: FAILURE },
        { TRUE: first ?? SUCCESS, FALSE: FAILURE },
        { TRUE: SUCCESS, FALSE: first ?? FAILURE },
        { TRUE: SUCCESS, FALSE: FAILURE },
      ]);
      const refs: Record<string, ReturnType<typeof ref>> = {
        [`${id}.g`]: ref(GATE, connections),
      };
      nodes.push(config(`${id}.g`, ['TRUE', 'FALSE']));
      [...callees].forEach((callee, k) => {
        refs[inner[k]] = ref(INNER, {
          true: inner[k + 1] ?? SUCCESS,
          false: FAILURE,
        });
        nodes.push(config(inner[k], ['true', 'false'], { tree: callee }));
      });
      journeys.push(journey(id, `${id}.g`, refs));
    }
    return { journeys, nodes };
  }

  /** What the rule does for every journey of a realm, read alone: widened, or the record that the read without the outside gates makes is the full one. */
  function compare(
    journeys: SessionGateJourney[],
    readable: SessionGateNode[],
    failing: ReadonlySet<string>,
    nesting: number,
    tag: string
  ) {
    const gates = new Set(
      journeys.flatMap((entry) =>
        Object.entries(entry.nodes)
          .filter(([, node]) => node.nodeType === GATE)
          .map(([id]) => id)
      )
    );
    const known = new Map(
      readable
        .filter((node) => !gates.has(node._id))
        .map((node) => [node._id, node])
    );
    const options = { limits: { maxNesting: nesting } };
    const full = analyzeSessionGates(
      { journeys, nodes: readable, unreadable: [...failing] },
      options
    );
    let saved = 0;
    let kept = 0;
    for (const { _id } of journeys) {
      const { closure, widened } = scopeOfJourneys(
        journeys,
        known,
        [_id],
        nesting
      );
      const inside = nodesOfClosure(journeys, known, closure);
      // the read with the gates outside the closure left out
      const left = [...gates].filter((id) => !inside.has(id));
      const narrow = analyzeSessionGates(
        {
          journeys,
          nodes: readable.filter((node) => !left.includes(node._id)),
          unreadable: [...failing, ...left],
        },
        options
      );
      const same =
        JSON.stringify(narrow.find((record) => record._id === _id)) ===
        JSON.stringify(full.find((record) => record._id === _id));
      // a record that the read without the gates gets wrong is one that the rule widens
      expect({ tag, nesting, _id, widened: widened || same }).toEqual({
        tag,
        nesting,
        _id,
        widened: true,
      });
      if (!same) saved++;
      else if (!widened) kept++;
    }
    return { saved, kept };
  }

  it('gives every journey that is not widened the record of the full analysis, at nestings of 2 to 5, and widens the ones that need it', () => {
    let saved = 0;
    let kept = 0;
    const add = (result: { saved: number; kept: number }) => {
      saved += result.saved;
      kept += result.kept;
    };
    for (const nesting of [2, 3, 4, 5]) {
      for (let seed = 1; seed <= 150; seed++) {
        const world = randomCallWorld(seed);
        const failing = world.failing ?? new Set<string>();
        add(
          compare(
            world.trees as SessionGateJourney[],
            [...world.bulk, ...world.singles.values()].filter(
              (node) => !failing.has((node as SessionGateNode)._id)
            ) as SessionGateNode[],
            failing,
            nesting,
            `calls ${seed}`
          )
        );
      }
      for (let seed = 1; seed <= 150; seed++) {
        const world = dagWorld(seed, nesting + 2 + (seed % 6));
        add(
          compare(
            world.journeys,
            world.nodes,
            new Set(),
            nesting,
            `dag ${seed}`
          )
        );
      }
    }
    // the realms are made so that the rule has something to do, and something to leave alone
    expect(saved).toBeGreaterThan(30);
    expect(kept).toBeGreaterThan(1_000);
  });
});

describe('the nodes of a closure', () => {
  it('are the nodes that its journeys name and the nodes inside the pages among them that were read, and no node of another journey', () => {
    const journeys = [
      journey('a', 'a.p', {
        'a.p': ref(PAGE, {}),
        'a.g': ref('IdentityStoreDecisionNode', {}),
      }),
      journey('b', 'b.g', { 'b.g': ref('IdentityStoreDecisionNode', {}) }),
      journey('c', 'c.p', { 'c.p': ref(PAGE, {}) }),
    ];
    const known = new Map<string, SessionGateNode>([
      [
        'a.p',
        config('a.p', [], {
          nodes: [
            { _id: 'a.k', nodeType: 'IdentityStoreDecisionNode' },
          ] as never,
        }),
      ],
      [
        'c.p',
        config('c.p', [], {
          nodes: [
            { _id: 'c.k', nodeType: 'IdentityStoreDecisionNode' },
          ] as never,
        }),
      ],
    ]);
    expect([...nodesOfClosure(journeys, known, new Set(['a']))].sort()).toEqual(
      ['a.g', 'a.k', 'a.p']
    );
    expect(
      [...nodesOfClosure(journeys, known, new Set(['a', 'c']))].sort()
    ).toEqual(['a.g', 'a.k', 'a.p', 'c.k', 'c.p']);
    expect(nodesOfClosure(journeys, known, new Set()).size).toBe(0);
  });

  it('are those of every entry of a journey that is listed twice, so that no gate that the analysis could use is left out', () => {
    const journeys = [
      journey('a', 'a.g', { 'a.g': ref('IdentityStoreDecisionNode', {}) }),
      journey('a', 'a.h', { 'a.h': ref('IdentityStoreDecisionNode', {}) }),
    ];
    expect(
      [...nodesOfClosure(journeys, new Map(), new Set(['a']))].sort()
    ).toEqual(['a.g', 'a.h']);
  });
});
