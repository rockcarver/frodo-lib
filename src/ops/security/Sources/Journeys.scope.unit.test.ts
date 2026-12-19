/**
 * Run tests
 *
 *        npm run test:only Journeys.scope.unit
 *
 * The scoped read of the journeys source: which nodes it reads and which it leaves out, how it reports the limit of reads
 * and a read that was widened, what it does with a subject that is not there, with a scope that cannot be read and with
 * answers that are not what they should be. The equality with the full read is proved in `Journeys.scope.equality`.
 * Readers are injected; no tenant, no recording.
 */
import type { State } from '../../../shared/State';
import {
  config,
  FAILURE,
  journey,
  ref,
  SUCCESS,
} from '../../../test/utils/SecurityJourneyKit';
import {
  countingReaders,
  nodeReadsOf,
  randomCallWorld,
  randomWorld,
  type JourneysWorld,
} from '../../../test/utils/SecurityScopedJourneysKit';
import { FrodoError } from '../../FrodoError';
import {
  MAX_SECURITY_NODE_READS,
  MAX_SECURITY_SCOPE_SUBJECTS,
  readJourneysSecuritySource,
  readJourneysSecuritySourceWithCoverage,
  SECURITY_SCOPE_NOT_READABLE,
} from './Journeys';

const state = {} as State;
const GATE = 'IdentityStoreDecisionNode';
const INNER = 'InnerTreeEvaluatorNode';
const PAGE = 'PageNode';
const OPEN = { TRUE: SUCCESS, FALSE: FAILURE };

/** One read of a world, with the calls that it made. */
async function read(
  world: JourneysWorld,
  subjects?: readonly string[],
  maxNodeReads?: number
) {
  const counting = countingReaders(world);
  const result = await readJourneysSecuritySourceWithCoverage(
    { state, maxNodeReads, scope: subjects ? { subjects } : undefined },
    counting.readers
  );
  return { ...result, log: counting.log, reads: nodeReadsOf(counting.log) };
}

/**
 * Three journeys: `top` evaluates `mid` and has a gate of its own, `mid` has a page with a gate inside and a gate, and
 * `other` has a gate and a page with a gate inside, and takes no part in either. Nothing is in the bulk read, so every
 * page, inner evaluator and gate is read one by one.
 */
function realm(): JourneysWorld {
  const trees = [
    journey('top', 'top.i', {
      'top.i': ref(INNER, { true: 'top.g', false: FAILURE }),
      'top.g': ref(GATE, OPEN),
    }),
    journey('mid', 'mid.p', {
      'mid.p': ref(PAGE, { 'mid.k-TRUE': 'mid.g', 'mid.k-FALSE': FAILURE }),
      'mid.g': ref(GATE, OPEN),
    }),
    journey('other', 'other.g', {
      'other.g': ref(GATE, OPEN),
      'other.p': ref(PAGE, {
        'other.k-TRUE': SUCCESS,
        'other.k-FALSE': FAILURE,
      }),
    }),
  ];
  const page = (id: string, kid: string) =>
    config(id, [`${kid}-TRUE`, `${kid}-FALSE`], {
      nodes: [{ _id: kid, nodeType: GATE }] as never,
    });
  const singles = new Map<string, unknown>([
    ['top.i', config('top.i', ['true', 'false'], { tree: 'mid' })],
    ['top.g', config('top.g', ['TRUE', 'FALSE'])],
    ['mid.p', page('mid.p', 'mid.k')],
    ['mid.k', config('mid.k', ['TRUE', 'FALSE'])],
    ['mid.g', config('mid.g', ['TRUE', 'FALSE'])],
    ['other.g', config('other.g', ['TRUE', 'FALSE'])],
    ['other.p', page('other.p', 'other.k')],
    ['other.k', config('other.k', ['TRUE', 'FALSE'])],
  ]);
  return { trees, bulk: [], singles };
}

describe('which nodes a read for a journey reads', () => {
  it('reads the pages and the inner evaluators of every journey and the gates of the journey and of the journeys it evaluates, and no other gate', async () => {
    const full = await read(realm());
    expect(full.reads).toEqual([
      'top.i',
      'top.g',
      'mid.p',
      'mid.g',
      'other.g',
      'other.p',
      'mid.k',
      'other.k',
    ]);
    const mid = await read(realm(), ['mid']);
    // the callers of `mid` are found in the evaluator of `top`; the page of `other` is read for the same reason
    expect(mid.log).toEqual([
      'trees',
      'nodes',
      'node:top.i',
      'node:mid.p',
      'node:other.p',
      'node:mid.g',
      'node:mid.k',
    ]);
    expect(mid.coverage).toEqual({
      scoped: true,
      closure: 1,
      widened: false,
      nodeReads: 5,
      nodeReadsSkipped: 3,
      capReached: false,
    });
    expect(mid.records.map((record) => [record._id, record.callers])).toEqual([
      ['mid', 1],
    ]);
    // `top` evaluates `mid`, so the gates of both are read
    const top = await read(realm(), ['top']);
    expect(top.reads).toEqual([
      'top.i',
      'mid.p',
      'other.p',
      'top.g',
      'mid.g',
      'mid.k',
    ]);
    expect(top.coverage).toMatchObject({
      closure: 2,
      nodeReads: 6,
      nodeReadsSkipped: 2,
    });
    const other = await read(realm(), ['other']);
    expect(other.reads).toEqual([
      'top.i',
      'mid.p',
      'other.p',
      'other.g',
      'other.k',
    ]);
  });

  it('reads the same nodes as the full read when every gate is the journey’s own, and says that it left none out', async () => {
    const world = realm();
    const full = await read(world);
    const several = await read(world, ['top', 'mid', 'other']);
    expect([...several.reads].sort()).toEqual([...full.reads].sort());
    expect(several.coverage.nodeReadsSkipped).toBe(0);
    expect(several.records).toEqual(full.records);
    const single = realm();
    single.trees = [single.trees[2]];
    const alone = await read(single, ['other']);
    expect([...alone.reads].sort()).toEqual(
      [...(await read(single)).reads].sort()
    );
  });

  it('makes no request but the two list reads when the realm has no node to read one by one', async () => {
    const world = realm();
    world.bulk = [...world.singles.values()];
    const scoped = await read(world, ['mid']);
    expect(scoped.log).toEqual(['trees', 'nodes']);
    expect(scoped.records).toHaveLength(1);
  });

  it('never asks the reader for a gate outside the closure, whether or not that gate could be read', async () => {
    const world = realm();
    world.failing = new Set(['other.g', 'top.g']);
    const scoped = await read(world, ['mid']);
    expect(scoped.reads).not.toContain('other.g');
    expect(scoped.reads).not.toContain('top.g');
    expect(scoped.records).toEqual(
      (await read(world)).records.filter((record) => record._id === 'mid')
    );
  });

  it('makes a node that cannot be read opaque, inside the closure as in the full read', async () => {
    const world = realm();
    world.failing = new Set(['mid.g', 'mid.k']);
    const full = await read(world);
    const scoped = await read(world, ['mid']);
    expect(scoped.records).toEqual(
      full.records.filter((record) => record._id === 'mid')
    );
    expect(scoped.records[0].opaqueNodes).toBeGreaterThan(0);
    expect(scoped.reads).toEqual(expect.arrayContaining(['mid.g', 'mid.k']));
    // a node that is in neither the bulk read nor the one by one answers is just as opaque
    const missing = realm();
    missing.singles.delete('mid.g');
    const absent = await read(missing, ['mid']);
    expect(absent.records).toEqual(
      (await read(missing)).records.filter((record) => record._id === 'mid')
    );
    expect(absent.records[0].opaqueNodes).toBeGreaterThan(0);
  });

  it('does not read the gate of a journey whose name is the start of the name of a journey in the closure', async () => {
    const trees = [
      journey('a', 'a.g', { 'a.g': ref(GATE, OPEN) }),
      journey('ab', 'ab.g', { 'ab.g': ref(GATE, OPEN) }),
      journey('a-b', 'a-b.g', { 'a-b.g': ref(GATE, OPEN) }),
    ];
    const singles = new Map(
      ['a.g', 'ab.g', 'a-b.g'].map((id) => [id, config(id, ['TRUE', 'FALSE'])])
    );
    const scoped = await read({ trees, bulk: [], singles }, ['a']);
    expect(scoped.reads).toEqual(['a.g']);
    expect(scoped.records.map((record) => record._id)).toEqual(['a']);
    expect((await read({ trees, bulk: [], singles }, ['ab'])).reads).toEqual([
      'ab.g',
    ]);
  });

  it.each(['__proto__', 'constructor', 'toString', 'hasOwnProperty'])(
    'takes %s for a name like any other: it names that journey if there is one, and nothing if there is not',
    async (name) => {
      const world = (listed: string[]): JourneysWorld => ({
        trees: listed.map((_id) =>
          journey(_id, `${_id}.g`, { [`${_id}.g`]: ref(GATE, OPEN) })
        ),
        bulk: [],
        singles: new Map(
          [...listed, 'x'].map((_id) => [
            `${_id}.g`,
            config(`${_id}.g`, ['TRUE', 'FALSE']),
          ])
        ),
      });
      const there = await read(world([name, 'x']), [name]);
      expect(there.records.map((record) => record._id)).toEqual([name]);
      expect(there.reads).toEqual([`${name}.g`]);
      const absent = await read(world(['x']), [name]);
      expect(absent.records).toEqual([]);
      expect(absent.reads).toEqual([]);
      expect(Object.keys({})).toEqual([]);
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    }
  );

  it('reads the nodes of a journey that is listed twice as the full read does, and answers for the last entry', async () => {
    const world = realm();
    world.trees = [
      ...world.trees,
      journey('mid', 'mid.g', { 'mid.g': ref(GATE, OPEN) }),
    ];
    const full = await read(world);
    const scoped = await read(world, ['mid']);
    expect(scoped.records).toEqual(
      full.records.filter((record) => record._id === 'mid')
    );
    expect(scoped.records).toHaveLength(1);
    expect(scoped.coverage.nodeReads + scoped.coverage.nodeReadsSkipped).toBe(
      full.coverage.nodeReads
    );
  });
});

describe('a subject that the realm does not list', () => {
  it.each([
    ['one that is not there', ['nothing']],
    ['none at all', []],
    ['one with a NUL character', ['mid\u0000']],
    [
      'one with control characters and an escape sequence',
      ['\u001b[2Jmid\r\n'],
    ],
    ['one that looks like a name with Unicode lookalikes', ['m\u0456d']],
    ['one with the name in another case', ['MID']],
    ['one that is a megabyte long', ['m'.repeat(1_000_000)]],
  ])('gives no record and reads no node for %s', async (_, subjects) => {
    const scoped = await read(realm(), subjects);
    expect(scoped.records).toEqual([]);
    expect(scoped.log).toEqual(['trees', 'nodes']);
    expect(scoped.coverage).toEqual({
      scoped: true,
      closure: 0,
      widened: false,
      nodeReads: 0,
      nodeReadsSkipped: 0,
      capReached: false,
    });
  });

  it('gives the record of the subject that is there and ignores the others', async () => {
    const scoped = await read(realm(), ['nothing', 'mid', '\u0000']);
    expect(scoped.records.map((record) => record._id)).toEqual(['mid']);
  });
});

describe('a scope that cannot be read', () => {
  const getter = () => {
    const scope = {};
    Object.defineProperty(scope, 'subjects', {
      get: () => {
        throw new Error('this must not be run');
      },
      enumerable: true,
    });
    return scope;
  };
  const revoked = () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    return proxy;
  };
  const revokedList = () => {
    const { proxy, revoke } = Proxy.revocable([], {});
    revoke();
    return { subjects: proxy };
  };
  const hole = () => {
    const subjects: string[] = ['mid'];
    subjects.length = 2;
    return { subjects };
  };
  const listGetter = () => {
    const subjects = ['mid'];
    Object.defineProperty(subjects, 0, {
      get: () => {
        throw new Error('this must not be run');
      },
    });
    return { subjects };
  };
  const inherited = () => Object.create({ subjects: ['mid'] });
  const huge = () => ({ subjects: { length: 10 } });

  it.each([
    ['null', () => null],
    ['a text', () => 'mid'],
    ['a number', () => 7],
    ['a list', () => ['mid']],
    ['a function', () => () => ['mid']],
    ['a revoked proxy', revoked],
    ['an object whose subjects are a getter', getter],
    ['subjects that are a revoked proxy', revokedList],
    ['subjects that are not a list', () => ({ subjects: 'mid' })],
    ['subjects that are an object with a length', huge],
    ['subjects with a hole', hole],
    ['subjects with an entry that is a getter', listGetter],
    ['subjects with an entry that is not a text', () => ({ subjects: [7] })],
    ['subjects with an entry that is null', () => ({ subjects: [null] })],
    ['subjects with an entry that is an object', () => ({ subjects: [{}] })],
    [
      'more subjects than the limit',
      () => ({
        subjects: Array.from(
          { length: MAX_SECURITY_SCOPE_SUBJECTS + 1 },
          (_, index) => `j${index}`
        ),
      }),
    ],
  ])(
    'is refused with a fixed sentence before anything is read: %s',
    async (_, make) => {
      const counting = countingReaders(realm());
      const failure = await readJourneysSecuritySource(
        { state, scope: make() as never },
        counting.readers
      ).catch((error) => error);
      expect(failure).toBeInstanceOf(FrodoError);
      expect(failure.message).toBe(SECURITY_SCOPE_NOT_READABLE);
      expect(counting.log).toEqual([]);
    }
  );

  it('does not run a getter that answers a subject, and refuses the scope', async () => {
    let runs = 0;
    const subjects = ['other'];
    Object.defineProperty(subjects, 0, {
      get: () => {
        runs++;
        return 'mid';
      },
    });
    const counting = countingReaders(realm());
    const failure = await readJourneysSecuritySource(
      { state, scope: { subjects } },
      counting.readers
    ).catch((error) => error);
    expect(failure.message).toBe(SECURITY_SCOPE_NOT_READABLE);
    expect(runs).toBe(0);
    expect(counting.log).toEqual([]);
  });

  it('reads only the members that the scope has itself: subjects that a prototype holds narrow nothing', async () => {
    const world = realm();
    const counting = countingReaders(world);
    const records = await readJourneysSecuritySource(
      { state, scope: inherited() },
      counting.readers
    );
    expect(records).toHaveLength(3);
    expect(counting.log.slice(0, 2)).toEqual(['trees', 'nodes']);
    expect(nodeReadsOf(counting.log)).toEqual((await read(world)).reads);
  });

  it('accepts the most subjects that the limit allows, and none of them is echoed in the refusal', async () => {
    const subjects = Array.from(
      { length: MAX_SECURITY_SCOPE_SUBJECTS },
      (_, index) => `j${index}`
    );
    const scoped = await read(realm(), subjects);
    expect(scoped.records).toEqual([]);
    const secret = ['hunter', '2', 'canary'].join('-');
    const failure = await readJourneysSecuritySource(
      { state, scope: { subjects: [secret, 7] } as never },
      countingReaders(realm()).readers
    ).catch((error) => error);
    expect(String(failure.message)).not.toContain(secret);
  });

  it('ignores the checks of a scope, and reads every journey when only they are given', async () => {
    const world = realm();
    const unscoped = await read(world);
    const counting = countingReaders(world);
    const records = await readJourneysSecuritySource(
      { state, scope: { checks: ['journey.session-not-gated', 7 as never] } },
      counting.readers
    );
    expect(records).toEqual(unscoped.records);
    expect(nodeReadsOf(counting.log)).toEqual(unscoped.reads);
  });
});

describe('the limit of reads', () => {
  it('is the limit of the plan of the full read, so that the nodes beyond it are opaque in both reads, and it is reported', async () => {
    const world = realm();
    // four reads: the evaluator, the gate of `top`, the page and the gate of `mid`; the rest of the plan is beyond the limit
    const full = await read(world, undefined, 4);
    expect(full.reads).toEqual(['top.i', 'top.g', 'mid.p', 'mid.g']);
    expect(full.coverage).toMatchObject({ scoped: false, capReached: true });
    const scoped = await read(world, ['mid'], 4);
    expect(scoped.coverage.capReached).toBe(true);
    expect(scoped.reads).toEqual(['top.i', 'mid.p', 'mid.g']);
    expect(scoped.records).toEqual(
      full.records.filter((record) => record._id === 'mid')
    );
    // the page `other.p` was beyond the limit: opaque, and the page of `mid` was read but its gate `mid.k` was not
    expect(scoped.records[0].opaqueNodes).toBeGreaterThan(0);
  });

  it('is not reported when the plan fits, and counts what was planned and not what was read', async () => {
    const world = realm();
    const exact = await read(world, ['mid'], 8);
    expect(exact.coverage.capReached).toBe(false);
    const short = await read(world, ['mid'], 7);
    expect(short.coverage).toMatchObject({
      capReached: true,
      nodeReads: 5,
      nodeReadsSkipped: 2,
    });
    expect(MAX_SECURITY_NODE_READS).toBe(2000);
  });

  it('holds for a realm of 10,000 journeys: the full read is cut at 2,000 nodes, a scoped read of a journey inside the plan is not wrong, and both are reported', async () => {
    const trees: unknown[] = [];
    const singles = new Map<string, unknown>();
    for (let index = 0; index < 10_000; index++) {
      const name = `j${String(index).padStart(5, '0')}`;
      trees.push(
        journey(name, `${name}.g`, { [`${name}.g`]: ref(GATE, OPEN) })
      );
      singles.set(`${name}.g`, config(`${name}.g`, ['TRUE', 'FALSE']));
    }
    const world = { trees, bulk: [], singles };
    const full = await read(world);
    expect(full.reads).toHaveLength(MAX_SECURITY_NODE_READS);
    expect(full.coverage.capReached).toBe(true);
    for (const name of ['j00000', 'j01999', 'j02000', 'j09999']) {
      const scoped = await read(world, [name]);
      expect(scoped.coverage.capReached).toBe(true);
      expect(scoped.records).toEqual(
        full.records.filter((record) => record._id === name)
      );
      expect(scoped.reads.length).toBeLessThanOrEqual(1);
    }
  });
});

describe('a read that is widened to the gates of every journey', () => {
  /** a is not a caller of the cycle unless its gate lets the path through; b and c call each other */
  function cycle(): JourneysWorld {
    const trees = [
      journey('a', 'a.u', {
        'a.u': ref('ValidatedUsernameNode', { outcome: 'a.g' }),
        'a.g': ref(GATE, { TRUE: 'a.i', FALSE: FAILURE }),
        'a.i': ref(INNER, { true: SUCCESS, false: FAILURE }),
      }),
      journey('b', 'b.i', {
        'b.i': ref(INNER, { true: SUCCESS, false: FAILURE }),
      }),
      journey('c', 'c.g', {
        'c.g': ref(GATE, { TRUE: SUCCESS, FALSE: 'c.i' }),
        'c.i': ref(INNER, { true: FAILURE, false: FAILURE }),
      }),
    ];
    const singles = new Map<string, unknown>([
      ['a.g', config('a.g', ['TRUE', 'FALSE'])],
      ['a.i', config('a.i', ['true', 'false'], { tree: 'c' })],
      ['b.i', config('b.i', ['true', 'false'], { tree: 'c' })],
      ['c.g', config('c.g', ['TRUE', 'FALSE'])],
      ['c.i', config('c.i', ['true', 'false'], { tree: 'b' })],
    ]);
    return { trees, bulk: [], singles };
  }

  it('is what makes the record of a journey in a cycle the one that the full read makes: the journey `a` that sorts first reaches the cycle only if its gate is not read', async () => {
    const world = cycle();
    const full = await read(world);
    // when the gate of `a` is read, it lets the path through (TRUE passes) and `a` never evaluates `c`: `b` is analysed first
    expect(full.records.map((record) => [record._id, record.verdict])).toEqual([
      ['a', 'GATED'],
      ['b', 'GATED'],
      ['c', 'GATED'],
    ]);
    // when it is not read, `a` evaluates `c` first, `c` is cut at `b`... and `b` is only possible: the order decides
    const unread = await read({ ...world, failing: new Set(['a.g']) });
    expect(unread.records.map((record) => record.verdict)).toEqual([
      'GATED',
      'UNGATED_POSSIBLE',
      'GATED',
    ]);
    for (const name of ['a', 'b', 'c']) {
      const scoped = await read(world, [name]);
      expect(scoped.coverage.widened).toBe(true);
      expect(scoped.records).toEqual(
        full.records.filter((record) => record._id === name)
      );
    }
    // the gate of `a` lies outside the closure of `b` and is read all the same
    expect((await read(world, ['b'])).reads).toContain('a.g');
    expect((await read(world, ['b'])).coverage.nodeReadsSkipped).toBe(0);
  });

  it.each([
    ['randomCallWorld', randomCallWorld, 3666],
    ['randomWorld', randomWorld, 17269],
  ])(
    'also holds for the realm %s(%i), where a journey outside the cycle decides where it is cut',
    async (_, make, seed) => {
      const world = make(seed);
      const full = await read(world);
      const names = [
        ...new Set((world.trees as { _id: string }[]).map((tree) => tree._id)),
      ];
      for (const name of names)
        expect((await read(world, [name])).records).toEqual(
          full.records.filter((record) => record._id === name)
        );
    }
  );

  it('is not needed for a journey that evaluates itself: nothing in it depends on how it was reached', async () => {
    const trees = [
      journey('a', 'a.g', {
        'a.g': ref(GATE, { TRUE: 'a.i', FALSE: FAILURE }),
        'a.i': ref(INNER, { true: SUCCESS, false: FAILURE }),
      }),
      journey('z', 'z.g', { 'z.g': ref(GATE, OPEN) }),
    ];
    const singles = new Map<string, unknown>([
      ['a.g', config('a.g', ['TRUE', 'FALSE'])],
      ['a.i', config('a.i', ['true', 'false'], { tree: 'a' })],
      ['z.g', config('z.g', ['TRUE', 'FALSE'])],
    ]);
    const world = { trees, bulk: [], singles };
    const scoped = await read(world, ['a']);
    expect(scoped.coverage).toMatchObject({
      closure: 1,
      widened: false,
      nodeReadsSkipped: 1,
    });
    expect(scoped.records).toEqual(
      (await read(world)).records.filter((record) => record._id === 'a')
    );
  });

  /** a, then a chain of `length` journeys that each evaluate the next, the last of which is a login; `a` reaches the chain only if its gate is not read */
  function chain(length: number): JourneysWorld {
    const name = (index: number) => `c${String(index).padStart(3, '0')}`;
    const trees: unknown[] = [
      journey('a', 'a.g', {
        'a.g': ref(GATE, { TRUE: 'a.i', FALSE: FAILURE }),
        'a.i': ref(INNER, { true: SUCCESS, false: FAILURE }),
      }),
    ];
    const singles = new Map<string, unknown>([
      ['a.g', config('a.g', ['TRUE', 'FALSE'])],
      ['a.i', config('a.i', ['true', 'false'], { tree: name(0) })],
    ]);
    for (let index = 0; index < length; index++) {
      const last = index === length - 1;
      const id = `${name(index)}.n`;
      trees.push(
        journey(
          name(index),
          id,
          {
            [id]: last
              ? ref(GATE, OPEN)
              : ref(INNER, { true: SUCCESS, false: FAILURE }),
          },
          {}
        )
      );
      singles.set(
        id,
        last
          ? config(id, ['TRUE', 'FALSE'])
          : config(id, ['true', 'false'], { tree: name(index + 1) })
      );
    }
    return { trees, bulk: [], singles };
  }

  it.each([60, 62, 63, 64, 65, 66, 70])(
    'gives every journey of a chain of %i journeys the record of the full read, however deep the analysis follows',
    async (length) => {
      const world = chain(length);
      const full = await read(world);
      for (const tree of world.trees as { _id: string }[]) {
        const scoped = await read(world, [tree._id]);
        expect(scoped.records).toEqual(
          full.records.filter((record) => record._id === tree._id)
        );
      }
    }
  );

  it('is widened when the journeys that reach the closure and the closure are as many as the nesting that the analysis follows, and not before', async () => {
    // the closure of c010 is the chain from c010 on, and `a` and the journeys before it reach it
    const wide = await read(chain(66), ['c063']);
    expect(wide.coverage.widened).toBe(true);
    // 62 journeys of the chain and `a`: 63 journeys in all, one short of the nesting
    const narrow = await read(chain(62), ['c061']);
    expect(narrow.coverage.widened).toBe(false);
    expect((await read(chain(63), ['c062'])).coverage.widened).toBe(true);
    // the depth of the chain below the subject counts as well
    expect((await read(chain(70), ['c000'])).coverage.widened).toBe(true);
  });

  it('reads the gates of a closure of 10,000 journeys that call each other in a row, quickly and without a deep stack', async () => {
    const world = chain(10_000);
    const started = Date.now();
    const scoped = await read(world, ['c000']);
    expect(Date.now() - started).toBeLessThan(60_000);
    expect(scoped.coverage).toMatchObject({ widened: true });
    expect(scoped.records).toHaveLength(1);
    expect(scoped.reads.length).toBeLessThanOrEqual(MAX_SECURITY_NODE_READS);
  }, 120_000);
});

describe('a tree that names an inner journey that is not there', () => {
  it('is read like the full read reads it: the missing journey is no part of the closure and its evaluator is not a caller', async () => {
    const trees = [
      journey('x', 'x.i', {
        'x.i': ref(INNER, { true: SUCCESS, false: FAILURE }),
      }),
      journey('y', 'y.g', { 'y.g': ref(GATE, OPEN) }),
    ];
    const singles = new Map<string, unknown>([
      ['x.i', config('x.i', ['true', 'false'], { tree: 'nowhere' })],
      ['y.g', config('y.g', ['TRUE', 'FALSE'])],
    ]);
    const world = { trees, bulk: [], singles };
    const scoped = await read(world, ['x']);
    expect(scoped.coverage).toMatchObject({ closure: 1, widened: false });
    expect(scoped.reads).toEqual(['x.i']);
    expect(scoped.records).toEqual(
      (await read(world)).records.filter((record) => record._id === 'x')
    );
  });
});

describe('answers that are not what they should be', () => {
  /** What a read of a world does: its records, or the class of the failure. */
  async function outcome(world: JourneysWorld, subjects?: string[]) {
    try {
      return { records: (await read(world, subjects)).records };
    } catch (error) {
      return { failure: (error as Error).constructor.name };
    }
  }

  const revoked = () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    return proxy;
  };
  const throwing = () =>
    Object.defineProperty({ nodes: {} }, '_id', {
      get: () => {
        throw new RangeError('boom');
      },
      enumerable: true,
    });
  const throwingNodes = () =>
    Object.defineProperty({ _id: 'z', entryNodeId: 'n' }, 'nodes', {
      get: () => {
        throw new RangeError('boom');
      },
      enumerable: true,
    });
  const inherited = () =>
    Object.create({
      _id: 'z',
      entryNodeId: 'z.g',
      nodes: { 'z.g': ref(GATE, OPEN) },
    });
  const sparse = (list: unknown[]) => {
    const copy = [...list];
    copy.length += 3;
    copy[copy.length - 1] = null;
    return copy;
  };

  it.each([
    [
      'a revoked proxy among the journeys',
      (w: JourneysWorld) => ({ ...w, trees: [...w.trees, revoked()] }),
    ],
    [
      'a journey with a getter that throws for its name',
      (w: JourneysWorld) => ({ ...w, trees: [...w.trees, throwing()] }),
    ],
    [
      'a journey with a getter that throws for its nodes',
      (w: JourneysWorld) => ({ ...w, trees: [...w.trees, throwingNodes()] }),
    ],
    [
      'a revoked proxy among the bulk nodes',
      (w: JourneysWorld) => ({ ...w, bulk: [...w.bulk, revoked()] }),
    ],
    [
      'a bulk node with a getter that throws',
      (w: JourneysWorld) => ({ ...w, bulk: [...w.bulk, throwing()] }),
    ],
    [
      'a journey that holds its members in its prototype',
      (w: JourneysWorld) => ({ ...w, trees: [...w.trees, inherited()] }),
    ],
    [
      'sparse lists of journeys and nodes',
      (w: JourneysWorld) => ({
        ...w,
        trees: sparse(w.trees),
        bulk: sparse(w.bulk),
      }),
    ],
    [
      'a list of journeys that holds a text and a number',
      (w: JourneysWorld) => ({ ...w, trees: [...w.trees, 'mid', 7, null] }),
    ],
  ])(
    'is read as the full read reads it, for every journey: %s',
    async (_, make) => {
      const world = make(realm());
      const full = await outcome(world);
      for (const name of ['top', 'mid', 'other'])
        if ('failure' in full)
          expect(await outcome(world, [name])).toEqual(full);
        else
          expect(await outcome(world, [name])).toEqual({
            records: full.records.filter((record) => record._id === name),
          });
    }
  );

  it('fails the read of a revoked proxy and of a getter that throws, in both reads, and does not hang', async () => {
    const world = { ...realm(), trees: [...realm().trees, revoked()] };
    expect(await outcome(world)).toEqual({ failure: 'TypeError' });
    expect(await outcome(world, ['mid'])).toEqual({ failure: 'TypeError' });
    const thrown = { ...realm(), trees: [...realm().trees, throwing()] };
    expect(await outcome(thrown, ['mid'])).toEqual({ failure: 'RangeError' });
  });

  it('reads a node whose answer is a revoked proxy as a node that cannot be read, in both reads', async () => {
    // a promise that resolves to a revoked proxy rejects, as the reader's own failure would
    const world = realm();
    world.singles.set('mid.g', revoked());
    const failing = { ...realm(), failing: new Set(['mid.g']) };
    const full = await read(failing);
    expect((await read(world)).records).toEqual(full.records);
    expect((await read(world, ['mid'])).records).toEqual(
      full.records.filter((record) => record._id === 'mid')
    );
  });

  it('fails the read as a whole for a node that answers with a getter that throws, and a scoped read fails for the nodes that it reads only', async () => {
    const world = realm();
    world.singles.set('top.g', throwing());
    expect(await outcome(world)).toEqual({ failure: 'RangeError' });
    expect(await outcome(world, ['top'])).toEqual({ failure: 'RangeError' });
    // `top.g` is a gate outside the closure of `mid`: that read is not made, so it cannot fail
    const failing = { ...realm(), failing: new Set(['top.g']) };
    expect(await outcome(world, ['mid'])).toEqual({
      records: (await read(failing)).records.filter(
        (record) => record._id === 'mid'
      ),
    });
  });

  it('answers with no record and no failure for a subject that is not listed, whatever the bulk read answers', async () => {
    const world = { ...realm(), bulk: [revoked(), throwing()] };
    expect(await outcome(world)).toEqual({ failure: 'TypeError' });
    expect(await outcome(world, ['nothing'])).toEqual({ records: [] });
    expect(await outcome(world, ['mid'])).toEqual({ failure: 'TypeError' });
  });
});

describe('a realm of 10,000 journeys', () => {
  it('is read for one journey in time and with a bounded memory, and gives the record of the full read', async () => {
    const trees: unknown[] = [];
    const bulk: unknown[] = [];
    for (let index = 0; index < 10_000; index++) {
      const name = `j${String(index).padStart(5, '0')}`;
      trees.push(
        journey(name, `${name}.u`, {
          [`${name}.u`]: ref('ValidatedUsernameNode', {
            outcome: `${name}.s`,
          }),
          [`${name}.s`]: ref('SetStateNode', { outcome: SUCCESS }),
          [`${name}.g`]: ref(GATE, OPEN),
        })
      );
      bulk.push(config(`${name}.g`, ['TRUE', 'FALSE']));
    }
    const world = { trees, bulk, singles: new Map<string, unknown>() };
    const before = process.memoryUsage().heapUsed;
    const started = Date.now();
    const full = await read(world);
    const fullTime = Date.now() - started;
    const scopedStarted = Date.now();
    const scoped = await read(world, ['j05000']);
    const scopedTime = Date.now() - scopedStarted;
    expect(scoped.records).toEqual(
      full.records.filter((record) => record._id === 'j05000')
    );
    expect(fullTime).toBeLessThan(60_000);
    expect(scopedTime).toBeLessThan(60_000);
    expect(process.memoryUsage().heapUsed - before).toBeLessThan(1_000_000_000);
  }, 180_000);
});
