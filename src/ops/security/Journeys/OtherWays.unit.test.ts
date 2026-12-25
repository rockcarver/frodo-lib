/**
 * Run tests
 *
 *        npm run test:only OtherWays
 *
 * The search for the other ways of a journey, over made-up steps between states: which ways it finds, which of them it
 * lists first, what it counts, and that it stays bounded on graphs that have more ways than anybody can follow. A unit
 * test with no journey and no node.
 */
import { seeded } from '../../../test/utils/SecurityScopedJourneysKit';
import { findOtherWays, type WayLimits, type WayStep } from './OtherWays';

const LIMITS: WayLimits = { maxListed: 4, maxWays: 1_000, maxWork: 200_000 };
const ALL: WayLimits = {
  maxListed: 10_000,
  maxWays: 10_000,
  maxWork: 1_000_000,
};

/** A step `from` a state `to` a state, or into Success, that leaves a node of the state's name by an outcome. */
const step = (
  from: number,
  to: number | undefined,
  outcome: string = 'go',
  extra: Partial<WayStep> = {}
): WayStep => ({
  from,
  ...(to === undefined ? {} : { to }),
  node: `n${from}`,
  label: `n${from}:${outcome}`,
  same: `n${from}:${outcome}`,
  ...extra,
});

const find = (
  steps: WayStep[],
  shown: string[] = [],
  limits: Partial<WayLimits> = {}
) =>
  findOtherWays(
    steps,
    shown.map((same) => ({ node: same.split(':')[0], same })),
    { ...LIMITS, ...limits }
  );

/** `layers` choices in a row, each between two outcomes that lead to the same next state: 2 to the power of `layers` ways. */
const ladder = (layers: number, first: number = 0, end?: number): WayStep[] =>
  Array.from({ length: layers }, (_, layer) => {
    const from = first + layer;
    const to = layer === layers - 1 ? end : from + 1;
    return [step(from, to, 'a'), step(from, to, 'b')];
  }).flat();

/** State 0 leads to two ladders: one through state 1, one through state 100. */
const twoRoutes = (layers: number): WayStep[] => [
  step(0, 1, 'left'),
  step(0, 100, 'right'),
  ...ladder(layers, 1),
  ...ladder(layers, 100),
];

/** Every state leads to every other one and to Success. */
const tangle = (states: number): WayStep[] =>
  Array.from({ length: states }, (_, from) => [
    ...Array.from({ length: states }, (_, to) =>
      to === from ? [] : [step(from, to, `to${to}`)]
    ).flat(),
    step(from, undefined, 'out'),
  ]).flat();

describe('the other ways to Success', () => {
  it('are none when Success cannot be reached or there is no step', () => {
    expect(find([])).toEqual({ ways: [], more: 0, minimum: false });
    expect(find([step(0, 1), step(1, 0)])).toEqual({
      ways: [],
      more: 0,
      minimum: false,
    });
  });

  it('do not hold the way that is shown', () => {
    const steps = [step(0, undefined, 'a'), step(0, undefined, 'b')];
    expect(find(steps, ['n0:a'])).toEqual({
      ways: [['n0:b']],
      more: 0,
      minimum: false,
    });
    expect(find([steps[0]], ['n0:a'])).toEqual({
      ways: [],
      more: 0,
      minimum: false,
    });
    // a shown way that the steps do not hold takes nothing away
    expect(find(steps, ['n0:gone']).ways).toEqual([['n0:a'], ['n0:b']]);
  });

  it('are each found where they meet again in one state', () => {
    const steps = [
      step(0, 1, 'a'),
      step(0, 2, 'b'),
      step(1, 3),
      step(2, 3),
      step(3, undefined),
    ];
    expect(find(steps, ['n0:a', 'n1:go', 'n3:go'])).toEqual({
      ways: [['n0:b', 'n2:go', 'n3:go']],
      more: 0,
      minimum: false,
    });
  });

  it('pass no node twice, also in two states of it', () => {
    // state 2 is the node of state 0 again, with something learned: a way through it is the way past that node twice
    const steps = [
      step(0, 1, 'on'),
      step(0, undefined, 'out'),
      step(1, 2, 'back'),
      step(2, undefined, 'out', { node: 'n0' }),
      step(2, 3, 'on', { node: 'n0' }),
      step(3, undefined, 'out'),
    ];
    expect(find(steps)).toEqual({
      ways: [['n0:out']],
      more: 0,
      minimum: false,
    });
  });

  it('never come back to a state, so that a loop makes no other way', () => {
    const steps = [
      step(0, 1),
      step(1, 0, 'again'),
      step(1, 1, 'stay'),
      step(1, 2, 'on'),
      step(2, 1, 'back'),
      step(2, undefined, 'done'),
    ];
    expect(find(steps)).toEqual({
      ways: [['n0:go', 'n1:on', 'n2:done']],
      more: 0,
      minimum: false,
    });
  });

  it('are listed the worst first, and of those the shortest first', () => {
    const steps = [
      step(0, 1, 'long'),
      step(1, 2),
      step(2, undefined, 'go', { rank: 1 }),
      step(0, 3, 'worst'),
      step(3, 4),
      step(4, undefined, 'go', { rank: 2 }),
      step(0, undefined, 'short', { rank: 1 }),
    ];
    expect(find(steps).ways.map((way) => way[0])).toEqual([
      'n0:worst',
      'n0:short',
      'n0:long',
    ]);
  });

  it('list every route before another outcome of a route', () => {
    // the ways through state 1 are found first, and there are far more of them than are listed or counted
    for (const layers of [3, 30]) {
      const shown = [
        'n0:left',
        ...Array.from({ length: layers }, (_, layer) => `n${layer + 1}:a`),
      ];
      const { ways, more } = find(twoRoutes(layers), shown);
      expect(ways).toHaveLength(4);
      expect(ways[0][0]).toBe('n0:right');
      expect(ways.slice(1).map((way) => way.length)).toEqual(
        Array(3).fill(layers + 1)
      );
      expect(more).toBe((layers === 3 ? 2 * 8 - 1 : 1_000) - 4);
    }
  });

  it('list a longer route before a shorter way that is another outcome of a route', () => {
    const steps = [
      ...ladder(3),
      step(0, 10, 'long'),
      step(10, 11),
      step(11, 12),
      step(12, 13),
      step(13, undefined),
    ];
    const { ways, more } = find(steps, ['n0:a', 'n1:a', 'n2:a']);
    expect(ways.map((way) => way.length)).toEqual([5, 3, 3, 3]);
    expect(more).toBe(4);
  });

  it('are one when their steps are told the same', () => {
    const same = (label: string, to: number): WayStep =>
      step(0, to, label, { same: 'n0:choice', node: 'n0' });
    // two steps between the same states, and two states that are reached by steps that are told the same
    const steps = [
      same('a', 1),
      same('b', 1),
      same('c', 2),
      step(1, undefined, 'go', { node: 'x', same: 'x', label: 'x' }),
      step(2, undefined, 'go', { node: 'x', same: 'x', label: 'x' }),
    ];
    expect(find(steps)).toEqual({
      ways: [['n0:a', 'x']],
      more: 0,
      minimum: false,
    });
  });

  it('are followed once where steps are told the same, so that these cost nothing', () => {
    // two ways in that differ, then thirty layers of two outcomes that are one: a way for each way in, not 2 ** 31
    const steps = [
      step(0, 1, 'a'),
      step(0, 1, 'b'),
      ...ladder(30, 1).map((one) => ({
        ...one,
        label: `n${one.from}:a`,
        same: `n${one.from}:a`,
      })),
    ];
    const shown = [
      'n0:a',
      ...Array.from({ length: 30 }, (_, layer) => `n${layer + 1}:a`),
    ];
    const { ways, more } = find(steps, shown, { maxWork: 1_000 });
    expect(ways.map((way) => way[0])).toEqual(['n0:b']);
    expect(more).toBe(0);
  });

  it('count every step that they look at, also one into a state that is held back', () => {
    // a ladder of 2 ** 10 ways into a hub whose 1,000 other steps lead to states that only lead back to the start: they
    // stay held back once they were followed, and every later visit of the hub looks at all of their steps again
    const hub = 10;
    const steps = [
      ...ladder(10, 0, hub),
      ...Array.from({ length: 1_000 }, (_, at) => [
        step(hub, 100 + at, `t${at}`),
        step(100 + at, 0, 'back'),
      ]).flat(),
      step(hub, undefined, 'out'),
    ];
    const { ways, more, minimum } = find(steps, [], { maxWork: 5_000 });
    expect(ways.length + more).toBeLessThan(10);
    expect(minimum).toBe(true);
  });

  it('count a way past no node twice also after going back from one that passed a node twice', () => {
    // state 3 is reached by leaving the node of state 0 again: the way on from it passes that node twice, the way that
    // goes on from state 2 itself, which is taken right after it, does not
    const steps = [
      step(0, 1, 'a'),
      step(1, 2, 'b'),
      step(2, 3, 'c', { node: 'n0' }),
      step(3, undefined, 'd'),
      step(2, undefined, 'y'),
      step(1, undefined, 'z'),
    ];
    expect(find(steps).ways).toEqual([
      ['n0:a', 'n1:z'],
      ['n0:a', 'n1:b', 'n2:y'],
    ]);
  });

  it('say when the count stopped before every way was followed', () => {
    const steps = ladder(4);
    expect(find(steps).minimum).toBe(false);
    expect(find(steps, [], { maxListed: 0 }).minimum).toBe(false);
    expect(find(steps, [], { maxWays: 7 }).minimum).toBe(true);
    expect(find(steps, [], { maxWork: 20 }).minimum).toBe(true);
    expect(find([]).minimum).toBe(false);
  });

  it('are listed and counted up to the limits', () => {
    const steps = ladder(4);
    expect(find(steps, [], { maxListed: 2 })).toMatchObject({ more: 14 });
    expect(find(steps, [], { maxListed: 2 }).ways).toHaveLength(2);
    expect(find(steps, [], { maxListed: 0 })).toMatchObject({
      ways: [],
      more: 16,
    });
    // the count stops: at least that many ways are there
    expect(find(steps, [], { maxWays: 7 })).toMatchObject({ more: 3 });
    // nothing was followed, so nothing is known of the ways that there are
    for (const limit of [{ maxWays: 0 }, { maxWork: 0 }])
      expect(find(steps, [], limit)).toEqual({
        ways: [],
        more: 0,
        minimum: true,
      });
    const cut = find(steps, [], { maxWork: 20 });
    expect(cut.ways.length + cut.more).toBeGreaterThan(0);
    expect(cut.ways.length + cut.more).toBeLessThan(16);
  });

  it('end on graphs with more ways than can be followed', () => {
    for (const steps of [ladder(500), tangle(60), twoRoutes(200)]) {
      const { ways, more } = find(steps);
      expect(ways).toHaveLength(4);
      expect(more).toBeGreaterThan(0);
      expect(ways.length + more).toBeLessThanOrEqual(1_000);
      for (const way of ways) expect(new Set(way).size).toBe(way.length);
    }
  });

  it('are found in a long chain without a stack that overflows', () => {
    const length = 50_000;
    const steps = Array.from({ length }, (_, state) =>
      step(state, state === length - 1 ? undefined : state + 1)
    );
    expect(find(steps).ways[0]).toHaveLength(length);
  });

  it('find a way at once behind a part of the graph that leads nowhere else', () => {
    // every state of the tangle can only reach Success back through state 0, which is on the way
    const inner = tangle(40)
      .filter((one) => one.to !== undefined)
      .map((one) => ({ ...one, from: one.from + 2, to: one.to + 2 }));
    const steps = [
      step(0, 2, 'into'),
      ...inner,
      step(2, 0, 'back'),
      step(0, 1, 'out'),
      step(1, undefined),
    ];
    expect(find(steps, [], { maxWork: 10_000 })).toEqual({
      ways: [['n0:out', 'n1:go']],
      more: 0,
      minimum: false,
    });
  });

  it('are the same as every way that a plain search of a small graph finds', () => {
    const random = seeded(20261225);
    const below = (most: number): number => Math.floor(random() * most);
    for (let round = 0; round < 3_000; round++) {
      const states = 2 + below(5);
      const steps = Array.from({ length: 1 + below(12) }, () => {
        const from = below(states);
        return step(
          from,
          below(4) === 0 ? undefined : below(states),
          `${below(3)}`
        );
      });
      const every = new Set<string>();
      const walk = (state: number, way: string[], on: Set<number>): void => {
        for (const one of steps.filter((each) => each.from === state))
          if (one.to === undefined)
            every.add(JSON.stringify([...way, one.label]));
          else if (!on.has(one.to))
            walk(one.to, [...way, one.label], new Set([...on, one.to]));
      };
      walk(0, [], new Set([0]));
      const { ways, more } = findOtherWays(steps, [], ALL);
      expect(ways.map((way) => JSON.stringify(way)).sort()).toEqual(
        [...every].sort()
      );
      expect(more).toBe(0);
    }
  });
});
