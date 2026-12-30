/**
 * Run tests
 *
 *        npm run test:only Journeys.oneByOne.equality
 *
 * The read of the journeys source for some subjects that makes no bulk read of the nodes, as `find` makes it, equals
 * the read with the bulk read: the records with their digests, the findings of the ten journey checks, the reads of the
 * nodes that the bulk read lacks, and the coverage. Compared over both recorded corpora of the library, over made-up
 * realms (pages, inner journeys, nodes with scripts, custom node types, email links, nodes of a later version, reads
 * that fail) and for each cause that makes the read take the bulk read after all. A unit test: the readers are
 * injected, no tenant, no recording is written.
 */
import type { State } from '../../../shared/State';
import {
  realm as emailRealm,
  matrixLogin,
  matrixMain,
  matrixRegistration,
} from '../../../test/utils/SecurityEmailLinkKit';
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
  RECORDED_CORPORA,
  recordedWorld,
  seeded,
  synthesizedWorld,
  type JourneysWorld,
} from '../../../test/utils/SecurityScopedJourneysKit';
import { FrodoError } from '../../FrodoError';
import { runSecurityChecks } from '../Evaluate';
import type { SessionGateRecord } from '../Journeys/Analysis';
import {
  MAX_SECURITY_NODE_READS,
  readJourneysSecuritySourceWithCoverage,
  type SecurityJourneyReaders,
} from './Journeys';

const state = {} as State;

type Tree = {
  _id: string;
  nodes?: Record<string, { nodeType: string; version?: string }>;
};

const namesOf = (world: JourneysWorld): string[] => [
  ...new Set((world.trees as Tree[]).map((tree) => String(tree._id))),
];

async function read(
  world: JourneysWorld,
  subjects: string[],
  {
    oneByOne = false,
    maxNodeReads = MAX_SECURITY_NODE_READS,
    readers,
  }: {
    oneByOne?: boolean;
    maxNodeReads?: number;
    readers?: (given: SecurityJourneyReaders) => SecurityJourneyReaders;
  } = {}
) {
  const counting = countingReaders(world, { oneByOne });
  const result = await readJourneysSecuritySourceWithCoverage(
    { state, maxNodeReads, scope: { subjects } },
    readers ? readers(counting.readers) : counting.readers
  );
  return { ...result, log: counting.log, most: counting.most() };
}

/** The records as they are written: with the digests of what was read, which are worked out when asked for. */
const written = (records: SessionGateRecord[]) =>
  JSON.parse(JSON.stringify(records)) as SessionGateRecord[];

async function findingsOf(records: SessionGateRecord[]) {
  const result = await runSecurityChecks({
    checks: JOURNEY_CHECKS,
    readSource: () => structuredClone(records),
  });
  expect(result.unreadable).toEqual([]);
  return result.findings;
}

/** What the comparisons of a run met, so that a test can tell that it compared what it says. */
const newTally = () => ({
  compared: 0,
  /** reads that made no bulk read */
  without: 0,
  /** reads that made it after all */
  with: 0,
  listed: 0,
  lists: 0,
  lacking: 0,
  digests: 0,
  findings: 0,
  skipped: 0,
});

/**
 * Compare the two reads of some subjects of a world. In a world that is shaped
 * like a tenant (`asOnATenant`) the whole coverage is the same; else a lacked
 * node of the first version that was not asked about is not counted as skipped.
 */
async function compare(
  world: JourneysWorld,
  subjects: string[],
  tally = newTally(),
  {
    maxNodeReads,
    exact = false,
  }: { maxNodeReads?: number; exact?: boolean } = {}
) {
  const bulk = await read(world, subjects, { maxNodeReads });
  const single = await read(world, subjects, { oneByOne: true, maxNodeReads });
  expect(written(single.records)).toEqual(written(bulk.records));
  expect(await findingsOf(single.records)).toEqual(
    await findingsOf(bulk.records)
  );
  const { nodeReadsSkipped: skipped, ...coverage } = single.coverage;
  const { nodeReadsSkipped: skippedWithBulk, ...expected } = bulk.coverage;
  expect(coverage).toEqual(expected);
  expect(single.log.filter((line) => line === 'trees')).toHaveLength(1);
  expect(single.log.filter((line) => line === 'scripts')).toEqual(
    bulk.log.filter((line) => line === 'scripts')
  );
  expect(single.log.filter((line) => line === 'nodeTypes')).toEqual(
    bulk.log.filter((line) => line === 'nodeTypes')
  );
  expect(single.most).toBeLessThanOrEqual(8);
  expect(new Set(nodeReadsOf(single.log)).size).toBe(
    nodeReadsOf(single.log).length
  );
  const askedById = single.log.filter((line) => line.startsWith('listed:'));
  expect(new Set(askedById).size).toBe(askedById.length);
  const lists = single.log.filter((line) => line.startsWith('list:'));
  expect(new Set(lists).size).toBe(lists.length);
  tally.compared++;
  if (single.log.includes('nodes')) {
    tally.with++;
    // the read that is made again is the read with the bulk read, counted as it counts
    expect(skipped).toBe(skippedWithBulk);
    expect(single.log.filter((line) => line === 'nodes')).toHaveLength(1);
  } else {
    tally.without++;
    tally.listed += askedById.length;
    tally.lists += lists.length;
    // the reads of the nodes that the bulk read lacks are the same, each once
    expect(nodeReadsOf(single.log).sort()).toEqual(
      nodeReadsOf(bulk.log).sort()
    );
    tally.lacking += nodeReadsOf(single.log).length;
    if (exact) expect(skipped).toBe(skippedWithBulk);
    else expect(skipped).toBeLessThanOrEqual(skippedWithBulk);
    tally.skipped += skipped;
  }
  tally.digests += single.records.filter((record) => record.read).length;
  tally.findings += (await findingsOf(single.records)).length;
  return { bulk, single };
}

/**
 * The world as a tenant has it: the bulk read lists one version of each node
 * type, so that what it lacks is of a later version, and so is some of what it
 * holds, chosen by the seed. Every node reference and page child names its
 * version.
 */
function asOnATenant(world: JourneysWorld, seed: number): JourneysWorld {
  const random = seeded(seed * 31 + 7);
  const held = new Set(
    (world.bulk as { _id: string }[]).map((node) => node._id)
  );
  const later = new Map<string, boolean>();
  const versionOf = (id: string): string => {
    if (!later.has(id)) later.set(id, !held.has(id) || random() < 0.3);
    return later.get(id) ? '2.0' : '1.0';
  };
  const trees = structuredClone(world.trees) as Tree[];
  for (const tree of trees)
    for (const [id, reference] of Object.entries(tree.nodes ?? {}))
      reference.version = versionOf(id);
  const versioned = (configuration: unknown): unknown => {
    const node = structuredClone(configuration) as {
      nodes?: { _id: string; nodeVersion?: string }[];
    };
    for (const child of node.nodes ?? [])
      child.nodeVersion = versionOf(child._id);
    return node;
  };
  return {
    ...world,
    trees,
    bulk: world.bulk.map(versioned),
    singles: new Map(
      [...world.singles].map(([id, value]) => [id, versioned(value)])
    ),
  };
}

/** The world with no broken node: what the bulk read lacks of the nodes that a journey or a page names can be read at its version. */
function withoutBrokenNodes(world: JourneysWorld): JourneysWorld {
  const held = new Set(
    (world.bulk as { _id: string }[]).map((node) => node._id)
  );
  const singles = new Map(world.singles);
  const answer = (id: string, outcomes: object = {}) => {
    if (!held.has(id) && !singles.has(id))
      singles.set(id, config(id, Object.keys(outcomes)));
  };
  for (const tree of world.trees as Tree[])
    for (const [id, reference] of Object.entries(tree.nodes ?? {}))
      answer(id, (reference as { connections?: object }).connections);
  for (const configuration of [...world.bulk, ...singles.values()])
    for (const child of (configuration as { nodes?: { _id: string }[] })
      .nodes ?? [])
      answer(child._id);
  return { ...world, singles, failing: undefined };
}

/** Every node reference of a world, at the version. */
function atVersion(world: JourneysWorld, version: string): JourneysWorld {
  for (const tree of world.trees as Tree[])
    for (const reference of Object.values(tree.nodes ?? {}))
      reference.version = version;
  return world;
}

/** What a read the way of the bulk read answers for a node that the bulk read lacks. */
const notFound = (): Error =>
  Object.assign(new Error('Not Found'), { response: { status: 404 } });

const DESIGNER = 'designer-abc';

/**
 * A made-up realm whose journeys evaluate only journeys that are numbered higher
 * (so that no read is widened), with what a record holds a digest of: gates,
 * pages, scripts, a custom node type, lookups, collectors and email links, and
 * neutral nodes. Every node is held by the bulk read, lacked by it, lacked and
 * unreadable, or answered by nothing, and some are of a later version.
 */
function richWorld(seed: number): JourneysWorld {
  const random = seeded(seed * 104729 + 1);
  const pick = <T>(list: readonly T[]): T =>
    list[Math.floor(random() * list.length)];
  const names = Array.from(
    { length: 3 + Math.floor(random() * 5) },
    (_, index) => `j${index}`
  );
  const trees: unknown[] = [];
  const bulk: unknown[] = [];
  const singles = new Map<string, unknown>();
  const failing = new Set<string>();
  const place = (id: string, configuration: unknown) => {
    const roll = random();
    if (roll < 0.65) bulk.push(configuration);
    else if (roll < 0.9) singles.set(id, configuration);
    else if (roll < 0.95) {
      singles.set(id, configuration);
      failing.add(id);
    }
  };
  const kinds = [
    'ValidatedUsernameNode',
    'ValidatedPasswordNode',
    'IdentityStoreDecisionNode',
    'ScriptedDecisionNode',
    'IdentifyExistingUserNode',
    'AttributeCollectorNode',
    'EmailSuspendNode',
    'MessageNode',
    DESIGNER,
    'InnerTreeEvaluatorNode',
  ];
  const nodeOf = (
    id: string,
    nodeType: string,
    outcomes: string[],
    journeyIndex: number
  ) => {
    const inner =
      names[journeyIndex + 1 + Math.floor(random() * names.length)] ??
      (random() < 0.5 ? 'missing' : names[names.length - 1]);
    return {
      ...config(id, outcomes),
      ...(nodeType === 'ScriptedDecisionNode'
        ? { script: pick(['s1', 's2', 'gone']) }
        : {}),
      ...(nodeType === 'IdentifyExistingUserNode'
        ? { identityAttribute: pick(['mail', 'userName']) }
        : {}),
      ...(nodeType === 'AttributeCollectorNode'
        ? { attributesToCollect: pick([['mail'], ['userName'], ['sn']]) }
        : {}),
      ...(nodeType === 'EmailSuspendNode'
        ? { objectLookup: random() < 0.3, emailAttribute: 'mail' }
        : {}),
      ...(nodeType === 'InnerTreeEvaluatorNode' &&
      journeyIndex < names.length - 1
        ? { tree: inner }
        : {}),
      // what no verdict reads and a digest holds
      note: `${id}-${Math.floor(random() * 100)}`,
    };
  };
  const outcomesOf = (nodeType: string): string[] =>
    nodeType === 'IdentityStoreDecisionNode'
      ? ['TRUE', 'FALSE', 'LOCKED']
      : [
            'ScriptedDecisionNode',
            'InnerTreeEvaluatorNode',
            'IdentifyExistingUserNode',
          ].includes(nodeType)
        ? ['true', 'false']
        : ['outcome'];
  names.forEach((name, journeyIndex) => {
    const length = 2 + Math.floor(random() * 6);
    const ids = Array.from({ length }, (_, index) => `${name}.${index}`);
    const nodes: Record<string, unknown> = {};
    ids.forEach((id, index) => {
      const next = () =>
        index + 1 < length && random() < 0.85
          ? ids[index + 1]
          : pick([SUCCESS, SUCCESS, FAILURE, ids[length - 1]]);
      if (random() < 0.3) {
        const inside = Array.from(
          { length: 1 + Math.floor(random() * 3) },
          (_, child) => ({ _id: `${id}~${child}`, nodeType: pick(kinds) })
        );
        const connections = { outcome: next(), other: next() };
        nodes[id] = { nodeType: 'PageNode', connections };
        place(id, {
          ...config(id, Object.keys(connections)),
          nodes: inside,
        });
        for (const child of inside)
          place(
            child._id,
            nodeOf(
              child._id,
              child.nodeType,
              outcomesOf(child.nodeType),
              journeyIndex
            )
          );
      } else {
        const nodeType = pick(kinds);
        const outcomes = outcomesOf(nodeType);
        nodes[id] = {
          nodeType,
          connections: Object.fromEntries(
            outcomes.map((outcome) => [outcome, next()])
          ),
        };
        place(id, nodeOf(id, nodeType, outcomes, journeyIndex));
      }
    });
    trees.push({
      _id: name,
      entryNodeId: ids[0],
      nodes,
      enabled: random() < 0.9,
      innerTreeOnly: random() < 0.2,
    });
  });
  return {
    trees,
    bulk,
    singles,
    failing,
    scripts: [
      { _id: 's1', script: 'cQ==' },
      { _id: 's2', script: 'cg==' },
    ],
    customNodes: [{ _id: 'abc-1', script: 'cw==' }],
  };
}

describe('the read without the bulk read equals the read with it', () => {
  describe.each(RECORDED_CORPORA)('over $name', (corpus) => {
    const worlds = (): [string, JourneysWorld][] => {
      const recorded = recordedWorld(corpus);
      const synthesized = synthesizedWorld(recorded);
      const failing = new Set(
        [...synthesized.singles.keys()].filter((_, index) => index % 4 === 1)
      );
      return [
        ['as recorded', recorded],
        ['with the missing node reads answered', synthesized],
        ['with a quarter of them failing', { ...synthesized, failing }],
        ['with no broken node', withoutBrokenNodes(synthesized)],
      ];
    };

    it('for every journey, as recorded, answered and failing, as recorded and as on a tenant', async () => {
      const tally = newTally();
      for (const [, world] of worlds()) {
        const tenant = asOnATenant(world, 1);
        for (const name of namesOf(world)) {
          await compare(world, [name], tally);
          await compare(tenant, [name], tally, { exact: true });
          await compare(
            atVersion(structuredClone(world), '1.0'),
            [name],
            tally
          );
        }
      }
      expect(tally.without).toBeGreaterThan(30);
      expect(tally.listed).toBeGreaterThan(0);
      expect(tally.lists).toBeGreaterThan(0);
      expect(tally.digests).toBeGreaterThan(0);
    }, 120_000);
  });

  it('over 600 made-up realms, for every journey, most of them as on a tenant', async () => {
    const tally = newTally();
    for (let seed = 1; seed <= 600; seed++) {
      const exact = seed % 3 !== 0;
      const made = seed % 4 === 0 ? randomWorld(seed) : undefined;
      const whole = made ?? withoutBrokenNodes(randomWorld(seed));
      const world = exact ? asOnATenant(whole, seed) : whole;
      for (const name of namesOf(world))
        await compare(world, [name], tally, { exact });
    }
    expect(tally.compared).toBeGreaterThan(2000);
    expect(tally.without).toBeGreaterThan(1000);
    expect(tally.with).toBeGreaterThan(100);
    expect(tally.lacking).toBeGreaterThan(1000);
    expect(tally.lists).toBeGreaterThan(100);
    expect(tally.skipped).toBeGreaterThan(100);
  }, 240_000);

  it('over 600 made-up realms of journeys that call each other, which mostly widen the read', async () => {
    const tally = newTally();
    for (let seed = 1; seed <= 600; seed++) {
      const world = asOnATenant(
        withoutBrokenNodes(randomCallWorld(seed)),
        seed
      );
      for (const name of namesOf(world))
        await compare(world, [name], tally, { exact: true });
    }
    expect(tally.with).toBeGreaterThan(100);
    expect(tally.without).toBeGreaterThan(100);
  }, 240_000);

  it('over 1,000 made-up realms with scripts, a custom node type, lookups, collectors and email links', async () => {
    const tally = newTally();
    let scripts = 0;
    let custom = 0;
    for (let seed = 1; seed <= 1000; seed++) {
      const exact = seed % 4 !== 0;
      const whole =
        seed % 5 === 0 ? richWorld(seed) : withoutBrokenNodes(richWorld(seed));
      const world = exact ? asOnATenant(whole, seed) : whole;
      const names = namesOf(world);
      // one journey, and now and then several at once
      const subjects =
        seed % 7 === 0 ? names.slice(0, 2) : [names[seed % names.length]];
      const { single } = await compare(world, subjects, tally, { exact });
      for (const record of single.records)
        for (const key of Object.keys(record.read ?? {})) {
          if (key.startsWith('script:')) scripts++;
          if (key.startsWith('nodeType:')) custom++;
        }
    }
    // nothing widens: the bulk read is made only for the realms that keep their broken nodes, and not for all of those
    expect(tally.without).toBeGreaterThanOrEqual(800);
    expect(tally.with).toBeGreaterThan(20);
    expect(tally.lacking).toBeGreaterThan(1000);
    expect(tally.listed).toBeGreaterThan(1000);
    expect(tally.digests).toBeGreaterThan(200);
    expect(scripts).toBeGreaterThan(100);
    expect(custom).toBeGreaterThan(100);
    expect(tally.findings).toBeGreaterThan(300);
  }, 240_000);

  it('for the registration that mails a link, however its nodes are split between the bulk read and the reads by id', async () => {
    const snapshot = emailRealm(matrixLogin, matrixRegistration, matrixMain);
    const tally = newTally();
    for (let seed = 1; seed <= 60; seed++) {
      const random = seeded(seed);
      const bulk: unknown[] = [];
      const singles = new Map<string, unknown>();
      for (const node of snapshot.nodes)
        if (random() < 0.5) bulk.push(node);
        else if (random() < 0.9) singles.set(node._id, node);
      const world = asOnATenant(
        withoutBrokenNodes({
          trees: structuredClone(snapshot.journeys),
          bulk,
          singles,
        }),
        seed
      );
      for (const name of namesOf(world))
        await compare(world, [name], tally, { exact: true });
    }
    expect(tally.without).toBe(180);
    expect(tally.lacking).toBeGreaterThan(0);
  });

  it('where the limit of reads cuts the plan, by making the bulk read', async () => {
    const tally = newTally();
    for (let seed = 1; seed <= 150; seed++) {
      const world = randomWorld(seed);
      for (const name of namesOf(world)) {
        const { bulk, single } = await compare(world, [name], tally, {
          maxNodeReads: 3,
        });
        expect(single.coverage.capReached).toBe(bulk.coverage.capReached);
      }
    }
    expect(tally.with).toBeGreaterThan(500);
  }, 120_000);
});

describe('when the read without the bulk read makes it after all', () => {
  const GATE = 'IdentityStoreDecisionNode';
  const GATED = { TRUE: SUCCESS, FALSE: FAILURE, LOCKED: FAILURE };
  const gate = (id: string) => config(id, Object.keys(GATED));
  const oneGate = (): JourneysWorld =>
    atVersion(
      {
        trees: [journey('login', 'g', { g: ref(GATE, GATED) })],
        bulk: [gate('g')],
        singles: new Map(),
      },
      '1.0'
    );
  const INNER = 'InnerTreeEvaluatorNode';
  const step = { true: SUCCESS, false: FAILURE };

  async function both(
    world: JourneysWorld,
    subjects: string[],
    options: Parameters<typeof read>[2] = {}
  ) {
    const bulk = await read(world, subjects, {
      maxNodeReads: options.maxNodeReads,
    });
    const single = await read(world, subjects, { ...options, oneByOne: true });
    expect(written(single.records)).toEqual(written(bulk.records));
    return { bulk, single };
  }

  it('does not make it otherwise: a node that the bulk read holds is one request, and no node that it lacks is read', async () => {
    const { single } = await both(oneGate(), ['login']);
    expect(single.log).toEqual(['trees', 'listed:g']);
    expect(single.coverage).toMatchObject({
      nodeReads: 0,
      nodeReadsSkipped: 0,
    });
  });

  it('reads a node that answers 404 as one that the bulk read lacks, and makes the bulk read when nothing answers it', async () => {
    const lacked = { ...oneGate(), bulk: [], singles: new Map() };
    lacked.singles.set('g', gate('g'));
    const answered = await both(lacked, ['login']);
    expect(answered.single.log).toEqual(['trees', 'listed:g', 'node:g']);
    const none = await both({ ...oneGate(), bulk: [] }, ['login']);
    expect(none.single.log).toEqual(['trees', 'listed:g', 'node:g', 'nodes']);
    expect(none.single.records[0].opaqueNodes).toBe(1);
  });

  it.each([
    ['by its id', '1.0'],
    ['in the list of its type', '2.0'],
  ])(
    'makes it when a node that is not found %s cannot be read at its version either: the journey may name it under a type that it does not have',
    async (_how, version) => {
      const { single } = await both(atVersion(oneGate(), version), ['login'], {
        readers: (given) => ({
          ...given,
          readNodeUnversioned: async () => {
            throw notFound();
          },
          readNodesByTypeUnversioned: async () => [],
        }),
      });
      expect(single.log).toEqual(['trees', 'node:g', 'nodes']);
      expect(single.records[0].opaqueNodes).toBe(0);
    }
  );

  it('reads by its id only a node that is named at the first version: one that names none is looked up in the list of its type', async () => {
    const world = oneGate();
    delete (world.trees as Tree[])[0].nodes.g.version;
    const { single } = await both(world, ['login']);
    expect(single.log).toEqual(['trees', `list:${GATE}`]);
  });

  it('gives the record of the full read when a reference without a version names a node that a read by id answers and the bulk read lacks', async () => {
    const world = { ...oneGate(), bulk: [], singles: new Map() };
    world.singles.set('g', gate('g'));
    delete (world.trees as Tree[])[0].nodes.g.version;
    const { single } = await both(world, ['login'], {
      readers: (given) => ({
        ...given,
        readNodeUnversioned: async () => config('g', ['TRUE']) as never,
      }),
    });
    expect(single.log).toEqual(['trees', `list:${GATE}`, 'node:g']);
  });

  it('asks for pages and inner evaluators in the list of their type only, so that the requests do not grow with their number', async () => {
    const world = (count: number): JourneysWorld => {
      const trees: unknown[] = [];
      const bulk: unknown[] = [];
      for (let index = 0; index < count; index++) {
        const [page, custom, inner] = [`p${index}`, `c${index}`, `i${index}`];
        trees.push(
          journey(`j${index}`, page, {
            [page]: ref('PageNode', { outcome: custom }),
            [custom]: ref('CustomPageNode', { outcome: inner }),
            [inner]: ref(INNER, step),
          })
        );
        bulk.push(
          config(page, ['outcome'], { nodes: [] }),
          config(custom, ['outcome'], { nodes: [] }),
          config(inner, ['true', 'false'], { tree: 'none' })
        );
      }
      return atVersion({ trees, bulk, singles: new Map() }, '1.0');
    };
    for (const count of [1, 100]) {
      const { single } = await both(world(count), ['j0']);
      expect(single.log).toEqual([
        'trees',
        'list:PageNode',
        'list:CustomPageNode',
        `list:${INNER}`,
      ]);
    }
  });

  it('reads a node at its version once, also when the bulk read is made after all', async () => {
    const world = {
      trees: [journey('login', 'p', { p: ref('PageNode', {}) })],
      bulk: [],
      singles: new Map([
        [
          'p',
          config('p', [], {
            nodes: [
              { _id: 'a', nodeType: 'MessageNode' },
              { _id: 'b', nodeType: 'MessageNode' },
            ],
          }),
        ],
        ['a', config('a', [])],
        ['b', config('b', [])],
      ]),
    };
    const { single } = await both(world, ['login'], { maxNodeReads: 2 });
    expect(single.log).toContain('nodes');
    expect(single.log.filter((line) => line === 'node:p')).toHaveLength(1);
  });

  it('asks in the pass of the email links only for the lookups and collectors of the journeys that it evaluates', async () => {
    const world = atVersion(
      {
        trees: [
          journey('login', 'mail', {
            mail: ref('EmailSuspendNode', { outcome: SUCCESS }),
          }),
          journey('other', 'who', {
            who: ref('IdentifyExistingUserNode', step),
          }),
        ],
        bulk: [
          config('mail', ['outcome'], {
            objectLookup: false,
            emailAttribute: 'mail',
          }),
          config('who', ['true', 'false'], { identityAttribute: 'mail' }),
        ],
        singles: new Map(),
      },
      '1.0'
    );
    const { single } = await both(world, ['login']);
    expect(single.log).toEqual(['trees', 'listed:mail']);
  });

  it('when a read of a node fails in another way', async () => {
    const world = { ...oneGate(), listedFailing: new Set(['g']) };
    const { single } = await both(world, ['login']);
    expect(single.log).toEqual(['trees', 'listed:g', 'nodes']);
  });

  it('when a read of a node answers another node, or what is no node', async () => {
    for (const answer of [gate('other'), undefined, '', { nothing: true }]) {
      const world = oneGate();
      if (answer === undefined) continue;
      const { single } = await both(world, ['login'], {
        readers: (given) => ({
          ...given,
          readNodeUnversioned: async () => answer as never,
        }),
      });
      expect(single.log).toEqual(['trees', 'nodes']);
    }
  });

  it('when the list of the nodes of a type cannot be read', async () => {
    const world = oneGate();
    (world.trees as Tree[])[0].nodes.g.version = '2.0';
    const { single } = await both(world, ['login'], {
      readers: (given) => ({
        ...given,
        readNodesByTypeUnversioned: async () => {
          throw new FrodoError('refused');
        },
      }),
    });
    expect(single.log).toEqual(['trees', 'nodes']);
  });

  it('takes a node of a later version from the list of its type, not from a read by its id', async () => {
    const world = oneGate();
    (world.trees as Tree[])[0].nodes.g.version = '2.0';
    const { single } = await both(world, ['login'], {
      readers: (given) => ({
        ...given,
        // a read by id that answers what the bulk read does not hold must not be asked
        readNodeUnversioned: async () => {
          throw new Error('not asked');
        },
      }),
    });
    expect(single.log).toEqual(['trees', `list:${GATE}`]);
  });

  it('reads a node of a later version that the list of its type lacks at its version', async () => {
    const world = { ...oneGate(), bulk: [], singles: new Map() };
    world.singles.set('g', gate('g'));
    (world.trees as Tree[])[0].nodes.g.version = '2.0';
    const { single } = await both(world, ['login']);
    expect(single.log).toEqual(['trees', `list:${GATE}`, 'node:g']);
  });

  it('when the journeys name more nodes than the limit, and before any node or list is asked for', async () => {
    const world = atVersion(
      {
        trees: [
          journey('login', 'a', {
            a: ref(GATE, GATED),
            b: ref(GATE, GATED),
            p: ref('PageNode', {}),
          }),
        ],
        bulk: [gate('a'), gate('b'), config('p', [], { nodes: [] })],
        singles: new Map(),
      },
      '1.0'
    );
    const over = await both(world, ['login'], { maxNodeReads: 2 });
    expect(over.single.log).toEqual(['trees', 'nodes']);
    const at = await both(world, ['login'], { maxNodeReads: 3 });
    expect(at.single.log).toEqual([
      'trees',
      'list:PageNode',
      'listed:a',
      'listed:b',
    ]);
  });

  it('when the nodes of the pages take the journeys over the limit', async () => {
    const world = {
      trees: [journey('login', 'p', { p: ref('PageNode', {}) })],
      bulk: [
        config('p', [], {
          nodes: [
            { _id: 'a', nodeType: 'MessageNode', version: '1.0' },
            { _id: 'b', nodeType: 'MessageNode', version: '1.0' },
          ],
        }),
      ],
      singles: new Map([
        ['a', config('a', [])],
        ['b', config('b', [])],
      ]),
    };
    const over = await both(world, ['login'], { maxNodeReads: 2 });
    // the two nodes of the page are lacked by the bulk read, and are read after it
    expect(over.single.log).toEqual([
      'trees',
      'list:PageNode',
      'nodes',
      'node:a',
      'node:b',
    ]);
    const at = await both(world, ['login'], { maxNodeReads: 3 });
    expect(at.single.log).not.toContain('nodes');
  });

  it('when a page that a list holds takes the journeys over the limit, before any node is read at its version', async () => {
    const page = (children: string[]) =>
      config('', [], {
        nodes: children.map((_id) => ({
          _id,
          nodeType: 'MessageNode',
          version: '1.0',
        })),
      });
    const world = {
      trees: [
        journey('login', 'p', {
          p: ref('PageNode', {}),
          q: ref('PageNode', {}),
        }),
      ],
      bulk: [{ ...page(['a', 'b']), _id: 'p' }],
      singles: new Map([
        ['q', { ...page([]), _id: 'q' }],
        ['a', config('a', [])],
        ['b', config('b', [])],
      ]),
    };
    (world.trees as Tree[])[0].nodes.p.version = '1.0';
    (world.trees as Tree[])[0].nodes.q.version = '2.0';
    const { single } = await both(world, ['login'], { maxNodeReads: 3 });
    expect(single.log.slice(0, 3)).toEqual(['trees', 'list:PageNode', 'nodes']);
  });

  it('when a node is named under two types', async () => {
    const world = {
      trees: [
        journey('login', 'x', { x: ref(GATE, GATED) }),
        journey('other', 'x', { x: ref('MessageNode', {}) }),
      ],
      bulk: [gate('x')],
      singles: new Map(),
    };
    const { single } = await both(world, ['login']);
    expect(single.log).toEqual(['trees', 'nodes']);
  });

  it('when the closure of the subjects widens the read to every journey', async () => {
    const world = {
      trees: [
        journey('a', 'a.i', { 'a.i': ref(INNER, step) }),
        journey('b', 'b.i', { 'b.i': ref(INNER, step) }),
      ],
      bulk: [
        config('a.i', ['true', 'false'], { tree: 'b' }),
        config('b.i', ['true', 'false'], { tree: 'a' }),
      ],
      singles: new Map(),
    };
    const { single } = await both(world, ['a']);
    expect(single.log).toEqual(['trees', `list:${INNER}`, 'nodes']);
    expect(single.coverage.widened).toBe(true);
  });

  it('counts as skipped what the bulk read lacks of a later version, and takes it to hold the rest of the first', async () => {
    const other = (version: string): JourneysWorld => {
      const world = oneGate();
      world.trees.push(journey('other', 'o', { o: ref(GATE, GATED) }));
      (world.trees as Tree[])[1].nodes.o.version = version;
      return world;
    };
    const later = await both(other('2.0'), ['login']);
    expect(later.bulk.coverage.nodeReadsSkipped).toBe(1);
    expect(later.single.coverage).toEqual(later.bulk.coverage);
    // a journey outside the closure that names a node of the first version which is not there
    const first = await both(other('1.0'), ['login']);
    expect(first.bulk.coverage.nodeReadsSkipped).toBe(1);
    expect(first.single.coverage.nodeReadsSkipped).toBe(0);
    expect(first.single.log).toEqual(['trees', 'listed:g']);
  });

  it('asks for no node when the subject is no journey of the realm', async () => {
    const { single } = await both(oneGate(), ['nothing']);
    expect(single.log).toEqual(['trees']);
  });

  it('makes the bulk read, as before, for readers that lack one of the two readers', async () => {
    for (const lacking of [
      'readNodeUnversioned',
      'readNodesByTypeUnversioned',
    ] as const) {
      const single = await read(oneGate(), ['login'], {
        oneByOne: true,
        readers: (given) => ({ ...given, [lacking]: undefined }),
      });
      expect(single.log).toEqual(['trees', 'nodes']);
    }
  });
});
