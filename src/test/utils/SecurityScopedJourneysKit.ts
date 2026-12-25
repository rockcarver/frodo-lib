import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FrodoError } from '../../ops/FrodoError';
import { SESSION_GATE_READ_TYPES } from '../../ops/security/Journeys/Analysis';
import { classifyNodeType } from '../../ops/security/Journeys/NodeClassification';
import type { SecurityJourneyReaders } from '../../ops/security/Sources/Journeys';
import { config, FAILURE, SUCCESS } from './SecurityJourneyKit';

/**
 * Worlds for the tests of the scoped read of the journeys source: what the three
 * readers of the source answer for one realm, readers that count every call, the
 * two corpora of recorded journeys, and made-up realms. Everything is sample
 * data; no tenant is involved and nothing here makes a request.
 */

/** What the readers of one realm answer. */
export interface JourneysWorld {
  /** The answer to the read of every journey. */
  trees: unknown[];
  /** The answer to the bulk read of the nodes. */
  bulk: unknown[];
  /** What the read of one node answers, by node id; a node that is not here cannot be read. */
  singles: Map<string, unknown>;
  /** Node ids whose read fails, though `singles` holds them. */
  failing?: ReadonlySet<string>;
  /** Node ids whose read the way of the bulk read fails with an answer that is not 404. */
  listedFailing?: ReadonlySet<string>;
  /** The answer to the read of the scripts; none when left out. */
  scripts?: unknown[];
  /** The answer to the read of the Node Designer node types; none when left out. */
  customNodes?: unknown[];
}

/** Readers over a world, and the calls that they saw, in the order in which they started. */
export interface CountingReaders {
  readers: SecurityJourneyReaders;
  /**
   * `trees`, `nodes`, `node:<id>` for each single read, `scripts` and `nodeTypes`; with the readers of a read that
   * makes no bulk read also `listed:<id>` for each read of a node the way of the bulk read, and `list:<type>`.
   */
  log: string[];
  /** The most single reads that ran at the same time. */
  most: () => number;
}

/** What a read the way of the bulk read answers for a node that the bulk read lacks. */
const notFound = (): Error =>
  Object.assign(new Error('Not Found'), { response: { status: 404 } });

/** The type that a world names for each node id: in its journeys, and in the pages of every answer. */
function typesNamedBy(world: JourneysWorld): Map<string, string> {
  const types = new Map<string, string>();
  for (const tree of world.trees as {
    nodes?: Record<string, { nodeType: string }>;
  }[])
    for (const [id, reference] of Object.entries(tree.nodes ?? {}))
      if (!types.has(id)) types.set(id, reference.nodeType);
  for (const configuration of [...world.bulk, ...world.singles.values()])
    for (const child of (
      configuration as { nodes?: { _id: string; nodeType: string }[] }
    ).nodes ?? [])
      types.set(child._id, child.nodeType);
  return types;
}

/**
 * Readers that answer from a world and write down each call. With `oneByOne`
 * they have the two readers of a read that makes no bulk read: they answer what
 * the bulk read of the world holds, and nothing else.
 */
export function countingReaders(
  world: JourneysWorld,
  { oneByOne = false }: { oneByOne?: boolean } = {}
): CountingReaders {
  const log: string[] = [];
  let running = 0;
  let most = 0;
  /** One request for a node or a list of nodes, counted among those that run at the same time. */
  const request = async <T>(answer: () => T): Promise<T> => {
    running++;
    most = Math.max(most, running);
    try {
      await new Promise((resolve) => setImmediate(resolve));
      return answer();
    } finally {
      running--;
    }
  };
  // read from the world when they are first asked for: a world may hold what throws when it is read
  let holds: Map<string, unknown> | undefined;
  let types: Map<string, string> | undefined;
  const held = (): Map<string, unknown> =>
    (holds ??= new Map(
      (world.bulk as { _id: string }[]).map((node) => [node._id, node])
    ));
  const listedReaders = {
    readNodeUnversioned: async ({ nodeId }: { nodeId: string }) => {
      log.push(`listed:${nodeId}`);
      return request(() => {
        if (world.listedFailing?.has(nodeId)) throw new FrodoError('refused');
        if (!held().has(nodeId)) throw notFound();
        return held().get(nodeId);
      });
    },
    readNodesByTypeUnversioned: async ({ nodeType }: { nodeType: string }) => {
      log.push(`list:${nodeType}`);
      return request(() => {
        types ??= typesNamedBy(world);
        return [...held()]
          .filter(([id]) => types.get(id) === nodeType)
          .map(([, node]) => node);
      });
    },
  };
  const readers = {
    ...(oneByOne ? listedReaders : {}),
    readJourneys: async () => {
      log.push('trees');
      return world.trees;
    },
    readNodes: async () => {
      log.push('nodes');
      return world.bulk;
    },
    readScripts: async () => {
      log.push('scripts');
      return world.scripts ?? [];
    },
    readCustomNodes: async () => {
      log.push('nodeTypes');
      return world.customNodes ?? [];
    },
    readNode: async ({ nodeId }: { nodeId: string }) => {
      log.push(`node:${nodeId}`);
      return request(() => {
        if (world.failing?.has(nodeId)) throw new FrodoError('refused');
        if (!world.singles.has(nodeId)) throw new FrodoError('no such node');
        return world.singles.get(nodeId);
      });
    },
  } as unknown as SecurityJourneyReaders;
  return { readers, log, most: () => most };
}

/** The node ids that a log of reads names, in order. */
export const nodeReadsOf = (log: string[]): string[] =>
  log.filter((line) => line.startsWith('node:')).map((line) => line.slice(5));

/** The two recorded corpora of the library: the journeys and the bulk node read of two recordings. */
export const RECORDED_CORPORA = [
  {
    name: 'the 14 journeys of the tree API recording',
    trees:
      'TreeApi_4127291607/getTrees_2899582139/1-Get-all-trees_561005280/recording.har',
    nodes:
      'NodeApi_1241226927/getNodes_1417308127/1-Get-all-nodes_3248229460/recording.har',
  },
  {
    name: 'the 32 journeys of the journey operations recording',
    trees:
      'JourneyOps_2291468013/readJourneys_1183825603/1-Read-all-journeys_1009176082/recording.har',
    nodes:
      'NodeOps_3921382371/readNodes_1782823085/1-Read-nodes_1141397967/recording.har',
  },
] as const;

const RECORDINGS = fileURLToPath(
  new URL('../mock-recordings', import.meta.url)
);

const answerOf = (recording: string): Record<string, unknown>[] => {
  const har = JSON.parse(
    readFileSync(path.join(RECORDINGS, recording), 'utf8')
  );
  return JSON.parse(har.log.entries[0].response.content.text).result;
};

/** The journeys and the bulk nodes of a recorded corpus; the node reads are not recorded, so a world made of it cannot read one. */
export function recordedWorld(
  corpus: (typeof RECORDED_CORPORA)[number]
): JourneysWorld {
  return {
    trees: answerOf(corpus.trees),
    bulk: answerOf(corpus.nodes),
    singles: new Map(),
  };
}

/** A small hash of a text, to choose from lists without a random generator. */
const hashOf = (text: string): number => {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index++)
    hash = Math.imul(hash ^ text.charCodeAt(index), 16777619) >>> 0;
  return hash;
};

const needsRead = (nodeType: string): boolean =>
  SESSION_GATE_READ_TYPES.includes(nodeType) ||
  ['gate', 'gate-suspend'].includes(classifyNodeType(nodeType).nodeClass);

/**
 * What the reads of the nodes that a recorded corpus lacks could answer if they
 * were recorded: a page with one to three nodes inside, an inner evaluator that
 * names a journey of the corpus (so that the corpus gains inner journeys, and
 * some of them cycles), and a gate with the outcomes that the journey wires.
 * Made up from the node id, so that it is the same on every run.
 */
export function synthesizedWorld(world: JourneysWorld): JourneysWorld {
  const names = world.trees.map((tree) =>
    String((tree as { _id: string })._id)
  );
  const inBulk = new Set(
    world.bulk.map((node) => String((node as { _id: string })._id))
  );
  const singles = new Map<string, unknown>();
  const insides = [
    'IdentityStoreDecisionNode',
    'InnerTreeEvaluatorNode',
    'ValidatedUsernameNode',
    'EmailSuspendNode',
  ];
  const insideConfig = (id: string, nodeType: string) =>
    nodeType === 'InnerTreeEvaluatorNode'
      ? config(id, ['true', 'false'], {
          tree: names[hashOf(id) % names.length],
        })
      : config(
          id,
          nodeType === 'IdentityStoreDecisionNode'
            ? ['TRUE', 'FALSE', 'LOCKED']
            : ['outcome'],
          { objectLookup: hashOf(id) % 2 === 0 }
        );
  for (const tree of world.trees as {
    nodes?: Record<string, { nodeType: string; connections?: object }>;
  }[])
    for (const [id, reference] of Object.entries(tree.nodes ?? {})) {
      if (inBulk.has(id) || singles.has(id) || !needsRead(reference.nodeType))
        continue;
      const hash = hashOf(id);
      const outcomes = Object.keys(reference.connections ?? {});
      if (['PageNode', 'CustomPageNode'].includes(reference.nodeType)) {
        const inside = Array.from({ length: 1 + (hash % 3) }, (_, index) => ({
          _id: `${id}~${index}`,
          nodeType: insides[(hash >>> index) % insides.length],
        }));
        singles.set(id, config(id, outcomes, { nodes: inside as never }));
        for (const child of inside)
          singles.set(child._id, insideConfig(child._id, child.nodeType));
      } else if (reference.nodeType === 'InnerTreeEvaluatorNode')
        singles.set(
          id,
          config(id, outcomes, { tree: names[hash % names.length] })
        );
      else
        singles.set(id, config(id, outcomes, { objectLookup: hash % 2 === 0 }));
    }
  return { ...world, singles };
}

/** A small seeded random generator (mulberry32), so that a failing realm can be rebuilt from its seed. */
export function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The names that made-up journeys take: some are prefixes of others, and two are names of members that every object has. */
const NAMES = [
  'a',
  'ab',
  'a-b',
  'Login',
  'Login2',
  'Registration',
  'inner',
  '__proto__',
  'constructor',
  'b',
];

/**
 * A made-up realm for a seed: two to eight journeys with gates, pages, inner
 * evaluators that name other journeys (also the journey itself, a journey that
 * is not there, and cycles), an answer of the bulk read that holds some of the
 * nodes, one by one reads that fail for some nodes, and nodes that no read
 * answers.
 */
export function randomWorld(seed: number): JourneysWorld {
  const random = seeded(seed);
  const pick = <T>(list: readonly T[]): T =>
    list[Math.floor(random() * list.length)];
  const chance = (p: number) => random() < p;
  const count = 2 + Math.floor(random() * 7);
  // a shuffle that every engine does alike
  const shuffled = [...NAMES];
  for (let at = shuffled.length - 1; at > 0; at--) {
    const other = Math.floor(random() * (at + 1));
    [shuffled[at], shuffled[other]] = [shuffled[other], shuffled[at]];
  }
  const names = shuffled.slice(0, count);
  const trees: unknown[] = [];
  const bulk: unknown[] = [];
  const singles = new Map<string, unknown>();
  const failing = new Set<string>();
  /** where the node goes: an answer of the bulk read, an answer of a read, a read that fails, or nothing */
  const place = (id: string, configuration: unknown) => {
    const roll = random();
    if (roll < 0.3) bulk.push(configuration);
    else if (roll < 0.8) singles.set(id, configuration);
    else if (roll < 0.9) {
      singles.set(id, configuration);
      failing.add(id);
    }
  };
  for (const name of names) {
    const length = 2 + Math.floor(random() * 5);
    const ids = Array.from({ length }, (_, index) => `${name}.${index}`);
    const nodes: Record<string, unknown> = {};
    ids.forEach((id, index) => {
      const next = () =>
        chance(0.15)
          ? pick(ids)
          : index + 1 < length
            ? ids[index + 1]
            : chance(0.7)
              ? SUCCESS
              : FAILURE;
      const sink = () => pick([FAILURE, FAILURE, SUCCESS, next()]);
      const sort = pick([
        'user',
        'password',
        'gate',
        'gate',
        'suspend',
        'inner',
        'inner',
        'page',
        'page',
        'create',
        'session',
        'script',
      ]);
      if (sort === 'user')
        nodes[id] = {
          nodeType: 'ValidatedUsernameNode',
          connections: { outcome: next() },
        };
      else if (sort === 'password')
        nodes[id] = {
          nodeType: 'ValidatedPasswordNode',
          connections: { outcome: next() },
        };
      else if (sort === 'create')
        nodes[id] = {
          nodeType: 'CreateObjectNode',
          connections: { outcome: next() },
        };
      else if (sort === 'session')
        nodes[id] = {
          nodeType: 'SessionDataNode',
          connections: { outcome: next() },
        };
      else if (sort === 'script') {
        nodes[id] = {
          nodeType: 'ScriptedDecisionNode',
          connections: { true: next(), false: sink() },
        };
      } else if (sort === 'gate') {
        const connections = {
          TRUE: next(),
          FALSE: sink(),
          LOCKED: FAILURE,
          ...(chance(0.3) ? { EXPIRED: sink() } : {}),
        };
        nodes[id] = { nodeType: 'IdentityStoreDecisionNode', connections };
        place(id, config(id, Object.keys(connections)));
      } else if (sort === 'suspend') {
        nodes[id] = {
          nodeType: 'EmailSuspendNode',
          connections: { outcome: next() },
        };
        place(id, config(id, ['outcome'], { objectLookup: chance(0.5) }));
      } else if (sort === 'inner') {
        nodes[id] = {
          nodeType: 'InnerTreeEvaluatorNode',
          connections: { true: next(), false: sink() },
        };
        place(
          id,
          config(id, ['true', 'false'], {
            tree: chance(0.1) ? 'missing' : pick(names),
          })
        );
      } else {
        const inside = Array.from(
          { length: 1 + Math.floor(random() * 3) },
          (_, child) => ({
            _id: `${id}~${child}`,
            nodeType: pick([
              'IdentityStoreDecisionNode',
              'IdentityStoreDecisionNode',
              'InnerTreeEvaluatorNode',
              'ValidatedUsernameNode',
            ]),
          })
        );
        const connections: Record<string, string> = {};
        for (const child of inside) {
          connections[`${child._id}-TRUE`] = next();
          connections[`${child._id}-FALSE`] = sink();
        }
        nodes[id] = { nodeType: 'PageNode', connections };
        place(
          id,
          config(id, Object.keys(connections), { nodes: inside as never })
        );
        for (const child of inside)
          place(
            child._id,
            child.nodeType === 'InnerTreeEvaluatorNode'
              ? config(child._id, ['true', 'false'], { tree: pick(names) })
              : config(child._id, ['TRUE', 'FALSE', 'outcome'])
          );
      }
    });
    trees.push({
      _id: name,
      entryNodeId: ids[0],
      nodes,
      enabled: !chance(0.1),
      innerTreeOnly: chance(0.2),
      noSession: chance(0.1),
    });
  }
  // a name that is listed twice: the analysis keeps the last entry
  if (chance(0.15)) trees.push({ ...(trees[0] as object), enabled: true });
  return { trees, bulk, singles, failing };
}

/**
 * A made-up realm whose journeys mostly call each other: three to seven journeys
 * named so that they sort in the order that they are numbered, each with a gate
 * and up to three inner evaluators, behind the gate and not, that name any
 * journey (themselves, a later one, an earlier one, one that is not there). Many
 * of them hold cycles, and a journey that sorts first may or may not reach
 * a cycle, depending on its gate.
 */
export function randomCallWorld(seed: number): JourneysWorld {
  const random = seeded(seed * 7919 + 13);
  const pick = <T>(list: readonly T[]): T =>
    list[Math.floor(random() * list.length)];
  const count = 3 + Math.floor(random() * 5);
  const names = Array.from({ length: count }, (_, index) => `j${index}`);
  const trees: unknown[] = [];
  const bulk: unknown[] = [];
  const singles = new Map<string, unknown>();
  const failing = new Set<string>();
  const place = (id: string, configuration: unknown) => {
    const roll = random();
    if (roll < 0.15) bulk.push(configuration);
    else if (roll < 0.92) singles.set(id, configuration);
    else {
      singles.set(id, configuration);
      failing.add(id);
    }
  };
  for (const name of names) {
    const inners = Array.from(
      { length: 1 + Math.floor(random() * 3) },
      (_, index) => `${name}.i${index}`
    );
    const gate = `${name}.g`;
    const nodes: Record<string, unknown> = {};
    const gateConnections = {
      TRUE: pick([SUCCESS, SUCCESS, FAILURE, inners[0]]),
      FALSE: pick([FAILURE, inners[0], inners[inners.length - 1]]),
      LOCKED: FAILURE,
    };
    nodes[gate] = {
      nodeType: 'IdentityStoreDecisionNode',
      connections: gateConnections,
    };
    place(gate, config(gate, Object.keys(gateConnections)));
    inners.forEach((id, index) => {
      const connections = {
        true: pick([SUCCESS, FAILURE, inners[index + 1] ?? FAILURE]),
        false: pick([FAILURE, FAILURE, SUCCESS]),
      };
      nodes[id] = { nodeType: 'InnerTreeEvaluatorNode', connections };
      place(
        id,
        config(id, Object.keys(connections), {
          tree: random() < 0.05 ? 'missing' : pick(names),
        })
      );
    });
    trees.push({
      _id: name,
      entryNodeId: random() < 0.3 ? inners[0] : gate,
      nodes,
      enabled: true,
      innerTreeOnly: false,
    });
  }
  return { trees, bulk, singles, failing };
}
