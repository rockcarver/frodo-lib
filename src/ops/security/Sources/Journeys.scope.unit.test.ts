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
import { jest } from '@jest/globals';
import type { State } from '../../../shared/State';
import {
  config,
  FAILURE,
  journey,
  JOURNEY_CHECKS,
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
import { runSecurityChecks } from '../Evaluate';
import {
  MAX_SECURITY_NODE_READS,
  MAX_SECURITY_SCOPE_SUBJECTS,
  readJourneysSecuritySource,
  readJourneysSecuritySourceWithCoverage,
  SECURITY_SCOPE_REFUSALS,
  type JourneysReadCoverage,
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

/** a, then a chain of `length` journeys that each evaluate the next, the last of which is a login; `a` reaches the chain only if its gate is not read */
function chainWorld(length: number): JourneysWorld {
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

/**
 * One hub that `callers` journeys evaluate, each of them behind a gate of its own that keeps it from calling the hub.
 * With `cycle`, the first two callers also evaluate each other.
 */
function hubWorld(callers: number, cycle = false): JourneysWorld {
  const name = (index: number) => `c${String(index).padStart(3, '0')}`;
  const trees: unknown[] = [
    journey('hub', 'hub.g', { 'hub.g': ref(GATE, OPEN) }),
  ];
  const singles = new Map<string, unknown>([
    ['hub.g', config('hub.g', ['TRUE', 'FALSE'])],
  ]);
  for (let index = 0; index < callers; index++) {
    const id = name(index);
    const other = cycle && index < 2 ? name(1 - index) : undefined;
    trees.push(
      journey(id, `${id}.g`, {
        [`${id}.g`]: ref(GATE, { TRUE: `${id}.i`, FALSE: FAILURE }),
        [`${id}.i`]: ref(INNER, {
          true: other ? `${id}.j` : SUCCESS,
          false: FAILURE,
        }),
        ...(other
          ? { [`${id}.j`]: ref(INNER, { true: SUCCESS, false: FAILURE }) }
          : {}),
      })
    );
    singles.set(`${id}.g`, config(`${id}.g`, ['TRUE', 'FALSE']));
    singles.set(
      `${id}.i`,
      config(`${id}.i`, ['true', 'false'], { tree: 'hub' })
    );
    if (other)
      singles.set(
        `${id}.j`,
        config(`${id}.j`, ['true', 'false'], { tree: other })
      );
  }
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
    ['null', () => null, 'notAnObject'],
    ['a text', () => 'mid', 'notAnObject'],
    ['a number', () => 7, 'notAnObject'],
    ['a function', () => () => ['mid'], 'notAnObject'],
    ['a list', () => ['mid'], 'aList'],
    ['an empty list', () => [], 'aList'],
    ['a revoked proxy', revoked, 'unreadable'],
    ['subjects that are a revoked proxy', revokedList, 'unreadable'],
    ['an object whose subjects are a getter', getter, 'holeOrAccessor'],
    ['subjects with a hole', hole, 'holeOrAccessor'],
    ['subjects with an entry that is a getter', listGetter, 'holeOrAccessor'],
    [
      'subjects that are a text',
      () => ({ subjects: 'mid' }),
      'subjectsNotAList',
    ],
    ['subjects that are an object with a length', huge, 'subjectsNotAList'],
    ['subjects that are null', () => ({ subjects: null }), 'subjectsNotAList'],
    [
      'subjects with an entry that is a number',
      () => ({ subjects: [7] }),
      'notAText',
    ],
    [
      'subjects with an entry that is null',
      () => ({ subjects: [null] }),
      'notAText',
    ],
    [
      'subjects with an entry that is an object',
      () => ({ subjects: [{}] }),
      'notAText',
    ],
    [
      'more subjects than the limit',
      () => ({
        subjects: Array.from(
          { length: MAX_SECURITY_SCOPE_SUBJECTS + 1 },
          (_, index) => `j${index}`
        ),
      }),
      'tooMany',
    ],
  ] as [string, () => unknown, keyof typeof SECURITY_SCOPE_REFUSALS][])(
    'is refused before anything is read, with the sentence of its cause: %s',
    async (_, make, cause) => {
      const counting = countingReaders(realm());
      const failure = await readJourneysSecuritySource(
        { state, scope: make() as never },
        counting.readers
      ).catch((error) => error);
      expect(failure).toBeInstanceOf(FrodoError);
      expect(failure.message).toBe(SECURITY_SCOPE_REFUSALS[cause]);
      expect(counting.log).toEqual([]);
    }
  );

  it('has one sentence for each cause, and each says what to change and repeats nothing', () => {
    const sentences = Object.values(SECURITY_SCOPE_REFUSALS);
    expect(new Set(sentences).size).toBe(sentences.length);
    expect(SECURITY_SCOPE_REFUSALS).toEqual({
      notAnObject: 'The scope must be an object',
      aList:
        'The scope must be an object that has a `subjects` member, not a list',
      unreadable: 'The scope cannot be read',
      subjectsNotAList: 'The `subjects` of the scope must be a list',
      tooMany: 'The scope names more than 10,000 subjects',
      holeOrAccessor:
        'The `subjects` of the scope must hold no hole and no accessor',
      notAText: 'Every entry of the `subjects` must be a text',
    });
    // the limit that the sentence names is the limit that is applied
    expect(SECURITY_SCOPE_REFUSALS.tooMany).toContain(
      MAX_SECURITY_SCOPE_SUBJECTS.toLocaleString('en-US')
    );
  });

  /** A proxy of the list `['mid']` that answers the length that `lengths` says, one answer for each read, and counts the reads. */
  const proxyOf = (lengths: unknown[]) => {
    const reads = { length: 0 };
    const subjects = new Proxy(['mid'], {
      get: (target, key, receiver) => {
        if (key !== 'length') return Reflect.get(target, key, receiver);
        return lengths[Math.min(reads.length++, lengths.length - 1)];
      },
      // an entry for every index, so that a loop that runs past the first answer finds subjects
      getOwnPropertyDescriptor: (target, key) =>
        /^\d+$/.test(String(key))
          ? {
              value: key === '0' ? 'mid' : `s${String(key)}`,
              writable: true,
              enumerable: true,
              configurable: true,
            }
          : Reflect.getOwnPropertyDescriptor(target, key),
    });
    return { reads, scope: { subjects } };
  };

  it('reads the length of the subjects once, so that a proxy that answers another length for each read cannot change what is checked', async () => {
    const lying = proxyOf([1, 5_000]);
    const records = await readJourneysSecuritySource(
      { state, scope: lying.scope as never },
      countingReaders(realm()).readers
    );
    expect(lying.reads.length).toBe(1);
    expect(records).toEqual(
      await readJourneysSecuritySource(
        { state, scope: { subjects: ['mid'] } },
        countingReaders(realm()).readers
      )
    );
    // a length that is over the limit when it is read is refused, whatever it answers later
    const over = proxyOf([MAX_SECURITY_SCOPE_SUBJECTS + 1, 1]);
    const counting = countingReaders(realm());
    const failure = await readJourneysSecuritySource(
      { state, scope: over.scope as never },
      counting.readers
    ).catch((error) => error);
    expect(failure.message).toBe(SECURITY_SCOPE_REFUSALS.tooMany);
    expect(over.reads.length).toBe(1);
    expect(counting.log).toEqual([]);
  });

  it.each([
    ['not a number', Number.NaN],
    ['negative', -1],
    ['a fraction', 1.5],
    ['a text', '1'],
    ['not a safe integer', 2 ** 53],
    ['infinite', Number.POSITIVE_INFINITY],
    ['undefined', undefined],
  ])(
    'refuses subjects whose length is %s, as a scope that cannot be read',
    async (_, length) => {
      const counting = countingReaders(realm());
      const failure = await readJourneysSecuritySource(
        { state, scope: proxyOf([length]).scope as never },
        counting.readers
      ).catch((error) => error);
      expect(failure).toBeInstanceOf(FrodoError);
      expect(failure.message).toBe(SECURITY_SCOPE_REFUSALS.unreadable);
      expect(counting.log).toEqual([]);
    }
  );

  it('refuses subjects whose length throws when it is read, and one whose entries throw, without a word of what they say', async () => {
    const secret = 'a-secret-that-must-not-be-printed';
    for (const subjects of [
      new Proxy(['mid'], {
        get: (target, key, receiver) => {
          if (key === 'length') throw new Error(secret);
          return Reflect.get(target, key, receiver);
        },
      }),
      new Proxy(['mid'], {
        getOwnPropertyDescriptor: () => {
          throw new Error(secret);
        },
      }),
    ]) {
      const counting = countingReaders(realm());
      const failure = await readJourneysSecuritySource(
        { state, scope: { subjects } as never },
        counting.readers
      ).catch((error) => error);
      expect(failure).toBeInstanceOf(FrodoError);
      expect(failure.message).toBe(SECURITY_SCOPE_REFUSALS.unreadable);
      expect(JSON.stringify(failure)).not.toContain(secret);
      expect(counting.log).toEqual([]);
    }
  });

  it('does not put what was given into a sentence, whatever the cause', async () => {
    const secret = ['hunter', '2', 'canary'].join('-');
    for (const scope of [
      secret,
      [secret],
      { subjects: secret },
      { subjects: [secret, 7] },
      { subjects: [secret, undefined] },
      { subjects: Array.from({ length: 10_001 }, () => secret) },
    ]) {
      const failure = await readJourneysSecuritySource(
        { state, scope: scope as never },
        countingReaders(realm()).readers
      ).catch((error) => error);
      expect(Object.values(SECURITY_SCOPE_REFUSALS)).toContain(failure.message);
      expect(JSON.stringify(failure)).not.toContain(secret);
    }
  });

  it('reads the whole source for a member that is misspelled, and says so in the coverage', async () => {
    const world = realm();
    const full = await read(world);
    const counting = countingReaders(world);
    const result = await readJourneysSecuritySourceWithCoverage(
      { state, scope: { subject: ['mid'] } as never },
      counting.readers
    );
    expect(result.records).toEqual(full.records);
    expect(result.coverage.scoped).toBe(false);
  });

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
    expect(failure.message).toBe(SECURITY_SCOPE_REFUSALS.holeOrAccessor);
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

  it.each([60, 62, 63, 64, 65, 66, 70])(
    'gives every journey of a chain of %i journeys the record of the full read, however deep the analysis follows',
    async (length) => {
      const world = chainWorld(length);
      const full = await read(world);
      for (const tree of world.trees as { _id: string }[]) {
        const scoped = await read(world, [tree._id]);
        expect(scoped.records).toEqual(
          full.records.filter((record) => record._id === tree._id)
        );
      }
    }
  );

  it('is widened when a chain of more than 64 journeys can run through the closure, and not before', async () => {
    // `a` and the 64 journeys that it evaluates in a row: a chain of 65 journeys, which the analysis does not follow whole
    expect((await read(chainWorld(64), ['c063'])).coverage.widened).toBe(true);
    expect((await read(chainWorld(64), ['c000'])).coverage.widened).toBe(true);
    // `a` and 63 journeys: a chain of 64 journeys, which it does
    const narrow = await read(chainWorld(63), ['c062']);
    expect(narrow.coverage.widened).toBe(false);
    // the gate of `a` lies outside the closure and is left out
    expect(narrow.coverage.nodeReadsSkipped).toBe(1);
    expect((await read(chainWorld(63), ['c000'])).coverage.widened).toBe(false);
    expect((await read(chainWorld(62), ['c061'])).coverage.widened).toBe(false);
    // the depth of the chain below the subject counts as well
    expect((await read(chainWorld(70), ['c066'])).coverage.widened).toBe(true);
  });

  it.each([62, 63, 64, 100])(
    'is not widened by a hub that %i journeys evaluate: the chain is two journeys long, and the gates of the others are left out',
    async (callers) => {
      const world = hubWorld(callers);
      const full = await read(world);
      // one request for each gate and each evaluator, and the gate of the hub, after the two list reads
      expect(full.log).toHaveLength(2 + 2 * callers + 1);
      const scoped = await read(world, ['c000']);
      expect(scoped.coverage).toMatchObject({
        scoped: true,
        closure: 2,
        widened: false,
        nodeReadsSkipped: callers - 1,
      });
      // every evaluator, the gate of the hub and the gate of the subject
      expect(scoped.log).toHaveLength(2 + callers + 2);
      expect(scoped.records).toEqual(
        full.records.filter((record) => record._id === 'c000')
      );
      for (const name of [
        'hub',
        'c001',
        `c${String(callers - 1).padStart(3, '0')}`,
      ])
        expect((await read(world, [name])).records).toEqual(
          full.records.filter((record) => record._id === name)
        );
      // all journeys of the hub reach it: the hub has every one of them as a caller
      expect(full.records.find((record) => record._id === 'hub')?.callers).toBe(
        callers
      );
    }
  );

  it.each([98, 200])(
    'is not widened by a cycle of two among the %i callers of a hub: only the journeys of the cycle count, and the record is the full one',
    async (callers) => {
      const world = hubWorld(callers, true);
      const full = await read(world);
      const scoped = await read(world, ['c005']);
      expect(scoped.coverage).toMatchObject({
        scoped: true,
        closure: 2,
        widened: false,
        nodeReadsSkipped: callers - 1,
      });
      // the gate of the subject and of the hub, and every evaluator (the hub's callers' and the two of the cycle), after the list reads
      expect(scoped.log).toHaveLength(2 + callers + 2 + 2);
      expect(full.log).toHaveLength(2 + 2 * callers + 2 + 1);
      for (const name of [
        'c005',
        'hub',
        `c${String(callers - 1).padStart(3, '0')}`,
      ])
        expect((await read(world, [name])).records).toEqual(
          full.records.filter((record) => record._id === name)
        );
      // a journey of the cycle itself has the cycle in its closure
      expect((await read(world, ['c000'])).coverage.widened).toBe(true);
      expect((await read(world, ['c000'])).records).toEqual(
        full.records.filter((record) => record._id === 'c000')
      );
    }
  );

  it('says what widened it: a cycle, or a chain that is too long, and neither for a hub', async () => {
    expect((await read(cycle(), ['b'])).coverage.widened).toBe(true);
    expect((await read(chainWorld(64), ['c000'])).coverage.widened).toBe(true);
    expect((await read(hubWorld(100), ['c000'])).coverage.widened).toBe(false);
  });

  it('reads the gates of a closure of 10,000 journeys that call each other in a row, quickly and without a deep stack', async () => {
    const world = chainWorld(10_000);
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

describe('what a read says it did, when it answers with the records only', () => {
  it('tells onCoverage what the read with coverage returns, once, before the records come back', async () => {
    const world = realm();
    const direct = await read(world, ['mid'], 4);
    const told: JourneysReadCoverage[] = [];
    const records = await readJourneysSecuritySource(
      {
        state,
        maxNodeReads: 4,
        scope: { subjects: ['mid'] },
        onCoverage: (coverage) => told.push(coverage),
      },
      countingReaders(world).readers
    );
    expect(records).toEqual(direct.records);
    expect(told).toEqual([direct.coverage]);
    // the limit of reads was reached, which the records alone do not say
    expect(told[0].capReached).toBe(true);
  });

  it('tells it of a read that is not scoped, of one that was widened, and of one for a subject that is not listed', async () => {
    const told: JourneysReadCoverage[] = [];
    const onCoverage = (coverage: JourneysReadCoverage) => told.push(coverage);
    await readJourneysSecuritySource(
      { state, onCoverage },
      countingReaders(realm()).readers
    );
    await readJourneysSecuritySource(
      { state, scope: { subjects: ['nothing'] }, onCoverage },
      countingReaders(realm()).readers
    );
    await readJourneysSecuritySource(
      { state, scope: { subjects: ['c063'] }, onCoverage },
      countingReaders(chainWorld(64)).readers
    );
    expect(told.map((coverage) => [coverage.scoped, coverage.widened])).toEqual(
      [
        [false, false],
        [true, false],
        [true, true],
      ]
    );
  });

  it('says that the limit was reached only for a read that planned something: no subject that the realm lists, no plan', async () => {
    // the realm has more nodes to read than the limit of one
    const listed = await read(realm(), ['mid'], 1);
    expect(listed.coverage.capReached).toBe(true);
    for (const subjects of [['nothing'], []]) {
      const none = await read(realm(), subjects, 1);
      expect(none.coverage).toEqual({
        scoped: true,
        closure: 0,
        widened: false,
        nodeReads: 0,
        nodeReadsSkipped: 0,
        capReached: false,
      });
      expect(none.log).toEqual(['trees', 'nodes']);
    }
    expect((await read(realm(), undefined, 1)).coverage.capReached).toBe(true);
  });

  it('is not told of a read that fails', async () => {
    let told = 0;
    const onCoverage = () => told++;
    const failure = await readJourneysSecuritySource(
      { state, scope: 7 as never, onCoverage },
      countingReaders(realm()).readers
    ).catch((error) => error);
    expect(failure.message).toBe(SECURITY_SCOPE_REFUSALS.notAnObject);
    const { readers } = countingReaders(realm());
    for (const broken of [
      {
        ...readers,
        readJourneys: () => Promise.reject(new Error('the list is down')),
      },
      { ...readers, readNodes: () => Promise.resolve('not a list' as never) },
    ])
      await expect(
        readJourneysSecuritySource({ state, onCoverage }, broken as never)
      ).rejects.toBeInstanceOf(FrodoError);
    expect(told).toBe(0);
  });
});

describe('an observer of the coverage never changes what was read', () => {
  const OWN = 'observer-text-that-must-not-reach-the-result';

  /** The reference: the records of the same read, with nobody told. */
  async function reference() {
    return readJourneysSecuritySource(
      { state, scope: { subjects: ['mid'] } },
      countingReaders(realm()).readers
    );
  }

  /** What each way of failing of an observer is, as the options that a caller could give. */
  const OBSERVERS: [string, () => unknown][] = [
    [
      'throws',
      () => () => {
        throw new Error(OWN);
      },
    ],
    [
      'throws something that is not an error',
      () => () => {
        throw OWN;
      },
    ],
    [
      'is an async function that throws',
      () => async () => {
        throw new Error(OWN);
      },
    ],
    ['returns a promise that is rejected', () => () => Promise.reject(OWN)],
    [
      'returns a thenable that rejects',
      () => () => ({
        then: (_: unknown, reject: (e: unknown) => void) => reject(OWN),
      }),
    ],
    [
      'returns a thenable whose then throws',
      () => () => ({
        then: () => {
          throw new Error(OWN);
        },
      }),
    ],
    [
      'returns an object whose then is a getter that throws',
      () => () =>
        Object.defineProperty({}, 'then', {
          get: () => {
            throw new Error(OWN);
          },
        }),
    ],
    ['is a text', () => OWN],
    ['is an object', () => ({ call: () => undefined })],
    ['is a number', () => 7],
    ['is null', () => null],
    [
      'is a revoked proxy of an object',
      () => {
        const { proxy, revoke } = Proxy.revocable({}, {});
        revoke();
        return proxy;
      },
    ],
    [
      'is a revoked proxy of a function',
      () => {
        const { proxy, revoke } = Proxy.revocable(() => undefined, {});
        revoke();
        return proxy;
      },
    ],
    [
      'is a proxy whose call throws',
      () =>
        new Proxy(() => undefined, {
          apply: () => {
            throw new Error(OWN);
          },
        }),
    ],
  ];

  it.each(OBSERVERS)(
    'an observer that %s changes nothing: the same records, and nothing of it in the answer',
    async (_, make) => {
      const expected = await reference();
      const records = await readJourneysSecuritySource(
        {
          state,
          scope: { subjects: ['mid'] },
          onCoverage: make() as never,
        },
        countingReaders(realm()).readers
      );
      expect(records).toEqual(expected);
      expect(JSON.stringify(records)).not.toContain(OWN);
    }
  );

  it.each([
    ['an error', () => new Error(OWN)],
    ['a text', () => OWN],
  ])(
    'handles the rejection of an observer that answers with a promise that is rejected with %s',
    async (_, reason) => {
      const answers: Promise<never>[] = [];
      await readJourneysSecuritySource(
        {
          state,
          onCoverage: () => {
            // made here, so that nothing is left unhandled before the read looks at it
            const answer = Promise.reject(reason());
            jest.spyOn(answer, 'catch');
            answers.push(answer);
            return answer as never;
          },
        },
        countingReaders(realm()).readers
      );
      expect(answers).toHaveLength(1);
      expect(answers[0].catch).toHaveBeenCalledTimes(1);
    }
  );

  it('reads the observer from the options once, and an option that is a getter that throws is an observer that fails', async () => {
    let reads = 0;
    const options = { state, scope: { subjects: ['mid'] } };
    Object.defineProperty(options, 'onCoverage', {
      get: () => {
        reads++;
        throw new Error(OWN);
      },
      enumerable: true,
    });
    const records = await readJourneysSecuritySource(
      options,
      countingReaders(realm()).readers
    );
    expect(records).toEqual(await reference());
    expect(reads).toBe(1);
    expect(JSON.stringify(records)).not.toContain(OWN);
  });

  it('calls it as a function of its own: no `this`, and a copy of the coverage that it may change', async () => {
    let self: unknown = 'not called';
    const given: JourneysReadCoverage[] = [];
    const onCoverage = function (
      this: unknown,
      coverage: JourneysReadCoverage
    ) {
      self = this;
      given.push(coverage);
      coverage.closure = 99;
      Object.freeze(coverage);
    };
    const options = { state, scope: { subjects: ['mid'] }, onCoverage };
    await readJourneysSecuritySource(options, countingReaders(realm()).readers);
    await readJourneysSecuritySource(options, countingReaders(realm()).readers);
    expect(self).toBeUndefined();
    expect(given).toHaveLength(2);
    expect(given[0]).not.toBe(given[1]);
    // what the same read says to the one who asks for it is not what an observer made of its copy
    const { coverage } = await readJourneysSecuritySourceWithCoverage(
      { state, scope: { subjects: ['mid'] } },
      countingReaders(realm()).readers
    );
    expect(coverage.closure).toBe(1);
  });

  it('is not an observer that has to be fast or sync: it is called once, after the whole read', async () => {
    const counting = countingReaders(realm());
    const seen: number[] = [];
    await readJourneysSecuritySource(
      {
        state,
        scope: { subjects: ['mid'] },
        onCoverage: () => seen.push(counting.log.length),
      },
      counting.readers
    );
    expect(seen).toEqual([counting.log.length]);
  });
});

describe('what the equality of the scoped read rests on, and where it ends', () => {
  const NAMES = ['journey-49871', 'journey-104023'];

  /** Two journeys that have no gate: the first eight digits of their ids are alike for one check of the bundled ones. */
  function collidingWorld(): JourneysWorld {
    return {
      trees: NAMES.map((name) =>
        journey(name, `u-${name}`, {
          [`u-${name}`]: ref('ValidatedUsernameNode', { outcome: SUCCESS }),
        })
      ),
      bulk: [],
      singles: new Map(),
    };
  }
  const findingsOf = async (records: unknown[]) =>
    (
      await runSecurityChecks({
        checks: JOURNEY_CHECKS,
        realm: '/alpha',
        readSource: () => structuredClone(records),
      })
    ).findings;

  it('gives a finding of one journey the short id, where the scan lengthens the ids of two findings that share it; both in one scope give the ids of the scan', async () => {
    const world = collidingWorld();
    const full = await findingsOf((await read(world)).records);
    const lengthened = full.filter((finding) =>
      /^SEC-[A-Z]+-[0-9A-F]{12}$/.test(finding.id)
    );
    // one check, two subjects: the ids were made from one digest each and begin alike
    expect(lengthened).toHaveLength(2);
    expect(
      new Set(lengthened.map((finding) => finding.id.slice(0, -4))).size
    ).toBe(1);
    // asked one at a time, the finding is the same finding with the short id
    for (const name of NAMES) {
      const alone = (
        await findingsOf((await read(world, [name])).records)
      ).find((finding) => finding.check === lengthened[0].check);
      const wanted = lengthened.find((finding) => finding.subject.id === name);
      expect(alone).toEqual({ ...wanted, id: wanted?.id.slice(0, -4) });
    }
    // asked together, with every journey that could share the id, it is the finding of the scan
    const together = await findingsOf((await read(world, NAMES)).records);
    expect(together).toEqual(full);
  });

  /** `a` has a gate that lists one more gate inside it, as no gate of the platform does; `s` has a page with a gate inside. */
  function gateThatListsNodes(): JourneysWorld {
    const trees = [
      journey('a', 'a.g', { 'a.g': ref(GATE, OPEN) }),
      journey('s', 's.p', {
        's.p': ref(PAGE, { 's.k-TRUE': SUCCESS, 's.k-FALSE': FAILURE }),
      }),
    ];
    const singles = new Map<string, unknown>([
      [
        'a.g',
        config('a.g', ['TRUE', 'FALSE'], {
          nodes: [{ _id: 'a.k', nodeType: GATE }] as never,
        }),
      ],
      ['a.k', config('a.k', ['TRUE', 'FALSE'])],
      [
        's.p',
        config('s.p', ['s.k-TRUE', 's.k-FALSE'], {
          nodes: [{ _id: 's.k', nodeType: GATE }] as never,
        }),
      ],
      ['s.k', config('s.k', ['TRUE', 'FALSE'])],
    ]);
    return { trees, bulk: [], singles };
  }

  it('holds for a gate that lists nodes, which no gate of the platform does, unless the limit of reads falls between them', async () => {
    const world = gateThatListsNodes();
    const full = await read(world);
    expect((await read(world, ['s'])).records).toEqual(
      full.records.filter((record) => record._id === 's')
    );
    // the full read also reads the node that the gate of `a` lists, a scoped read never reads that gate: with room for three reads the
    // full read has none left for the gate of the page of `s`, and the scoped read has
    const tight = await read(world, undefined, 3);
    const scoped = await read(world, ['s'], 3);
    expect(tight.records.find((record) => record._id === 's')?.verdict).toBe(
      'UNGATED_POSSIBLE'
    );
    expect(scoped.records[0].verdict).toBe('GATED');
    // with room for two, the page and the gate of `a` are read by both, and the gate of the page is beyond the limit in both
    const two = await read(world, ['s'], 2);
    expect(two.records).toEqual(
      (await read(world, undefined, 2)).records.filter(
        (record) => record._id === 's'
      )
    );
  });

  /** `a` calls the node `n` a gate, `b` calls it a page that holds an evaluator of `x`: as one node of the platform has one type, no realm is like this. */
  function nodeWithTwoTypes(): JourneysWorld {
    const trees = [
      journey('a', 'n', { n: ref(GATE, OPEN) }),
      journey('b', 'n', {
        n: ref(PAGE, { 'n~0-true': SUCCESS, 'n~0-false': FAILURE }),
      }),
      journey('x', 'x.g', { 'x.g': ref(GATE, OPEN) }),
    ];
    const singles = new Map<string, unknown>([
      [
        'n',
        config('n', ['n~0-true', 'n~0-false'], {
          nodes: [{ _id: 'n~0', nodeType: INNER }] as never,
        }),
      ],
      ['n~0', config('n~0', ['true', 'false'], { tree: 'x' })],
      ['x.g', config('x.g', ['TRUE', 'FALSE'])],
    ]);
    return { trees, bulk: [], singles };
  }

  it('does not hold for a node that two journeys give two types, which no realm does: the first type decides how it is read', async () => {
    const world = nodeWithTwoTypes();
    const full = await read(world);
    const scoped = await read(world, ['x']);
    // the full read reads `n` as the gate that `a` says it is and finds the evaluator in it, which `b` has in its page
    expect(full.records.find((record) => record._id === 'x')?.callers).toBe(1);
    // a scoped read leaves a gate that is outside the closure unread, and does not see that `b` has it as a page
    expect(scoped.records[0].callers).toBe(0);
    expect(scoped.coverage.nodeReadsSkipped).toBe(1);
    // when the first journey and the others agree, the node is read and the callers are the same
    const agreed = nodeWithTwoTypes();
    (agreed.trees[0] as { nodes: Record<string, unknown> }).nodes.n = ref(
      PAGE,
      {
        'n~0-true': SUCCESS,
      }
    );
    expect((await read(agreed, ['x'])).records).toEqual(
      (await read(agreed)).records.filter((record) => record._id === 'x')
    );
  });
});
