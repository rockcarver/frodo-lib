/**
 * A process of its own that times the closure of a scoped read of the journeys source for realms of two sizes, for
 * `src/ops/security/Sources/JourneyClosure.growth.unit.test.ts`. Started with `node --expose-gc -r
 * test/support/register-ts.cjs`; takes one JSON argument and prints one JSON line `{ "start": <shape> }` before each shape
 * of realm and one row for the shape as soon as it is done, so that a test that stops the process knows which shape was
 * running, exactly. The first shape that runs away (a run over `limitMs`) ends the work: its row is the last one.
 *
 * A shape is timed for `small` journeys and for `small * factor`. Each size is run once unmeasured (the compiler warms up),
 * then up to `runs` times (the small size as often as the large one is larger, and the mean counts), with the garbage of the runs before collected first; the runs stop as soon as the ratio of the
 * least times is under `settled`. The time is the CPU time of the process, not the wall time. The shapes of the closure run
 * with a limit of `limitMs` of wall time and are interrupted when they take longer; the shapes of the reader are asynchronous
 * and are killed by the test.
 */
import fs from 'fs';
import {
  nodesOfClosure,
  scopeOfJourneys,
} from '../../src/ops/security/Sources/JourneyClosure';
import { readJourneysSecuritySourceWithCoverage } from '../../src/ops/security/Sources/Journeys';
import { cpuMilliseconds } from '../../src/test/utils/CpuTime';

type Args = {
  small: number;
  readerSmall: number;
  factor: number;
  largeRuns: number;
  runs: number;
  settled: number;
  limitMs: number;
  /** Only the shapes with these names, when given: a test that measures again the shapes that were slow. */
  only?: string[];
};

const INNER = 'InnerTreeEvaluatorNode';
const GATE = 'IdentityStoreDecisionNode';
const SUCCESS = '70e691a5-1e33-4ac3-a356-e7b6d60d92e0';
const FAILURE = 'e301438c-0bd0-429c-ab0c-66126501069a';

type Tree = {
  _id: string;
  entryNodeId: string;
  nodes: Record<string, unknown>;
};
type Node = Record<string, unknown> & { _id: string };

/** Journeys that evaluate others: `callees(index)` are the indexes of the journeys that journey `index` evaluates. */
function realm(size: number, callees: (index: number) => number[]) {
  const name = (index: number) => `j${index}`;
  const journeys: Tree[] = [];
  const known = new Map<string, Node>();
  for (let index = 0; index < size; index++) {
    const nodes: Record<string, unknown> = {};
    callees(index).forEach((callee, at) => {
      const id = `${name(index)}.${at}`;
      nodes[id] = {
        nodeType: INNER,
        connections: { true: SUCCESS, false: FAILURE },
      };
      known.set(id, { _id: id, tree: name(callee) });
    });
    journeys.push({ _id: name(index), entryNodeId: `${name(index)}.0`, nodes });
  }
  return { journeys, known, subject: name };
}

type Shape = [string, (size: number) => () => void];

/** What is timed for the closure of one subject: the closure itself and the nodes of its journeys. */
const closureOf =
  (made: ReturnType<typeof realm>, subject: number) => (): void => {
    const { closure } = scopeOfJourneys(
      made.journeys as never,
      made.known as never,
      [made.subject(subject)]
    );
    nodesOfClosure(made.journeys as never, made.known as never, closure);
  };

const SHAPES: Shape[] = [
  [
    'a chain, read for its first journey: the closure is every journey',
    (size) =>
      closureOf(
        realm(size, (i) => (i + 1 < size ? [i + 1] : [])),
        0
      ),
  ],
  [
    'a chain, read for its last journey: the region is every journey',
    (size) =>
      closureOf(
        realm(size, (i) => (i + 1 < size ? [i + 1] : [])),
        size - 1
      ),
  ],
  [
    'a journey that evaluates every other, read for it',
    (size) =>
      closureOf(
        realm(size, (i) =>
          i === 0 ? Array.from({ length: size - 1 }, (_, k) => k + 1) : []
        ),
        0
      ),
  ],
  [
    'a hub that every other journey evaluates, read for the hub',
    (size) =>
      closureOf(
        realm(size, (i) => (i === 0 ? [] : [0])),
        0
      ),
  ],
  [
    'a ring, read for one of its journeys',
    (size) =>
      closureOf(
        realm(size, (i) => [(i + 1) % size]),
        0
      ),
  ],
  [
    'a cycle of two among the callers of a hub, read for the hub',
    (size) =>
      closureOf(
        realm(size, (i) =>
          i === 0 ? [] : i === 1 ? [0, 2] : i === 2 ? [0, 1] : [0]
        ),
        0
      ),
  ],
  [
    'two chains that meet, read for the journey where they meet',
    (size) => {
      const half = size >> 1;
      return closureOf(
        realm(size, (i) =>
          i === 0
            ? []
            : i < half
              ? [i + 1 < half ? i + 1 : 0]
              : [i + 1 < size ? i + 1 : 0]
        ),
        0
      );
    },
  ],
];

/** A realm for the reader: every journey has a gate that the bulk read lacks and an evaluator that it holds. */
function readerRealm(
  size: number,
  callee: (index: number) => number | undefined
) {
  const name = (index: number) => `j${index}`;
  const trees: Tree[] = [];
  const bulk: Node[] = [];
  for (let index = 0; index < size; index++) {
    const id = name(index);
    const target = callee(index);
    const nodes: Record<string, unknown> = {
      [`${id}.g`]: {
        nodeType: GATE,
        connections: { TRUE: `${id}.i`, FALSE: FAILURE },
      },
      [`${id}.i`]: {
        nodeType: INNER,
        connections: { true: SUCCESS, false: FAILURE },
      },
    };
    trees.push({ _id: id, entryNodeId: `${id}.g`, nodes });
    bulk.push({
      _id: `${id}.i`,
      _outcomes: [{ id: 'true' }, { id: 'false' }],
      ...(target === undefined ? {} : { tree: name(target) }),
    });
  }
  return { trees, bulk };
}

/** The read of one subject through the reader, with the limit of reads so low that the reads of single nodes are not what is timed. */
async function readOnce(made: ReturnType<typeof readerRealm>, subject: string) {
  const before = process.cpuUsage();
  await readJourneysSecuritySourceWithCoverage(
    { state: {} as never, maxNodeReads: 20, scope: { subjects: [subject] } },
    {
      readJourneys: async () => made.trees,
      readNodes: async () => made.bulk,
      readNode: async ({ nodeId }: { nodeId: string }) => ({
        _id: nodeId,
        _outcomes: [{ id: 'TRUE' }, { id: 'FALSE' }],
      }),
    } as never
  );
  const used = process.cpuUsage(before);
  return (used.user + used.system) / 1000;
}

/** One journey with `size` gates that the bulk read lacks: the plan of the reads has to look at each of them. */
function wideRealm(size: number): ReturnType<typeof readerRealm> {
  const nodes: Record<string, unknown> = {};
  for (let index = 0; index < size; index++)
    nodes[`g${index}`] = { nodeType: GATE, connections: {} };
  return {
    trees: [{ _id: 'j0', entryNodeId: 'g0', nodes }],
    bulk: [],
  };
}

/** The shapes of the reader: the name, the realm for a number, the subject, and how many times `readerSmall` the number is. */
const READER_SHAPES: [
  string,
  (size: number) => ReturnType<typeof readerRealm>,
  string,
  number,
][] = [
  [
    'the reader, a hub that every other journey evaluates, read for the hub',
    (size) => readerRealm(size, (i) => (i === 0 ? undefined : 0)),
    'j0',
    1,
  ],
  [
    'the reader, a chain, read for its first journey',
    (size) => readerRealm(size, (i) => (i + 1 < size ? i + 1 : undefined)),
    'j0',
    1,
  ],
  ['the reader, one journey with very many gates', wideRealm, 'j0', 2],
];

function say(row: object): void {
  fs.writeSync(1, `${JSON.stringify(row)}\n`);
}

/** Collect the garbage that earlier runs left, when the process was started with `--expose-gc`, so that a run does not pay for it. */
const collect = (): void => (globalThis as { gc?: () => void }).gc?.();

/**
 * Time `small` and `large`, up to `runs` times each, until the ratio of the least times is settled. A time is the least of
 * several runs (`factor` of the small size, `largeRuns` of the large one): a pause, the garbage collector or a busy machine
 * only make a run longer. Before the first measurement `small` runs as many times as it is measured and `large` once, so
 * that the code is optimised. The answer is false when a run did not end in time: the shape ran away.
 */
async function measure(
  shape: string,
  args: Args,
  small: () => Promise<number>,
  large: () => Promise<number>
): Promise<boolean> {
  const times: [number[], number[]] = [[], []];
  let ratio = Infinity;
  const least = async (run: () => Promise<number>, count: number) => {
    collect();
    let best = Infinity;
    for (let at = 0; at < count; at++) best = Math.min(best, await run());
    return best;
  };
  try {
    for (let at = 0; at < args.factor; at++) await small();
    await large();
    for (let run = 0; run < args.runs && !(ratio < args.settled); run++) {
      times[0].push(await least(small, args.factor));
      times[1].push(await least(large, args.largeRuns));
      ratio = Math.min(...times[1]) / Math.min(...times[0]);
    }
  } catch (error) {
    say({ shape, runaway: String((error as Error).message), times });
    return false;
  }
  say({ shape, times });
  return true;
}

async function main(args: Args) {
  const limit = (run: () => void) => () =>
    Promise.resolve(cpuMilliseconds(run, args.limitMs));
  const wanted = (shape: string) => !args.only || args.only.includes(shape);
  for (const [shape, make] of SHAPES) {
    if (!wanted(shape)) continue;
    // before the realms are made, so that a process that is stopped while it makes them says which shape it was
    say({ start: shape });
    const small = make(args.small);
    const large = make(args.small * args.factor);
    if (!(await measure(shape, args, limit(small), limit(large)))) return;
  }
  for (const [shape, make, subject, times] of READER_SHAPES) {
    if (!wanted(shape)) continue;
    say({ start: shape });
    const small = make(args.readerSmall * times);
    const large = make(args.readerSmall * times * args.factor);
    const done = await measure(
      shape,
      args,
      () => readOnce(small, subject),
      () => readOnce(large, subject)
    );
    if (!done) return;
  }
}

main(JSON.parse(process.argv[2]) as Args).catch((error) => {
  process.stderr.write(`${(error as Error).stack}\n`);
  process.exit(1);
});
