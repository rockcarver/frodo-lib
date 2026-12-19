/**
 * Run tests
 *
 *        npm run test:only JourneyClosure
 *
 * The closure of the journeys that a scoped read is for, and the two cases in which the read is widened. Pure functions over
 * journeys and node configurations made up here.
 */
import {
  config,
  FAILURE,
  journey,
  ref,
  SUCCESS,
} from '../../../test/utils/SecurityJourneyKit';
import type { SessionGateJourney, SessionGateNode } from '../Journeys/Analysis';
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

  it('is widened when the journeys that reach the closure and the closure are as many as the nesting', () => {
    const calls = { a: ['b'], b: ['c'], c: ['d'], d: [], z: [] };
    // the closure of `c` is c and d, the journeys that reach it are b and a
    expect(scopeOf(calls, ['c'], 5).widened).toBe(false);
    expect(scopeOf(calls, ['c'], 4).widened).toBe(true);
    expect(scopeOf(calls, ['c'], 3).widened).toBe(true);
    // a journey that nobody evaluates has no journey above it
    expect(scopeOf(calls, ['a'], 4)).toEqual({
      closure: ['a', 'b', 'c', 'd'],
      widened: true,
    });
    expect(scopeOf(calls, ['a'], 5).widened).toBe(false);
    expect(scopeOf(calls, ['z'], 2).widened).toBe(false);
    expect(scopeOf(calls, ['z'], 1).widened).toBe(true);
  });

  it('counts the journeys above the closure once, however many ways lead to them', () => {
    const calls = { a: ['b', 'c'], b: ['d'], c: ['d'], d: [] };
    // d, b, c and a: four journeys
    expect(scopeOf(calls, ['d'], 5).widened).toBe(false);
    expect(scopeOf(calls, ['d'], 4).widened).toBe(true);
  });

  it('follows the default nesting of the analysis, 64', () => {
    const chain = (length: number) =>
      Object.fromEntries(
        Array.from({ length }, (_, index) => [
          `j${String(index).padStart(3, '0')}`,
          index + 1 < length ? [`j${String(index + 1).padStart(3, '0')}`] : [],
        ])
      );
    expect(scopeOf(chain(63), ['j000']).widened).toBe(false);
    expect(scopeOf(chain(64), ['j000']).widened).toBe(true);
    expect(scopeOf(chain(64), ['j063']).widened).toBe(true);
    expect(scopeOf(chain(63), ['j062']).widened).toBe(false);
  });

  it('visits each journey once, however many ways lead to it: a ladder of 24 diamonds is not 16 million paths', () => {
    const calls: Record<string, string[]> = {};
    for (let rung = 0; rung < 24; rung++) {
      calls[`a${rung}`] = [`b${rung}`, `c${rung}`];
      calls[`b${rung}`] = [`a${rung + 1}`];
      calls[`c${rung}`] = [`a${rung + 1}`];
    }
    calls.a24 = [];
    const started = Date.now();
    const scope = scopeOf(calls, ['a0']);
    expect(scope.closure).toHaveLength(73);
    expect(Date.now() - started).toBeLessThan(2_000);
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
