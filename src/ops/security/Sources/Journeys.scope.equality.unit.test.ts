/**
 * Run tests
 *
 *        npm run test:only Journeys.scope.equality
 *
 * The definition of done of the scoped read of the journeys source: for every journey of both recorded corpora of the
 * library, and for made-up realms, the record that a read for that journey alone makes equals the record of the full read,
 * the finding that each of the seventeen journey checks makes of it equals the finding of the full read, and the scoped read
 * makes fewer requests where gates lie outside the journeys that it evaluates. A unit test: the readers are injected, no
 * tenant, no recording is written.
 */
import type { State } from '../../../shared/State';
import { JOURNEY_CHECKS } from '../../../test/utils/SecurityJourneyKit';
import {
  countingReaders,
  nodeReadsOf,
  randomCallWorld,
  randomWorld,
  RECORDED_CORPORA,
  recordedWorld,
  synthesizedWorld,
  type JourneysWorld,
} from '../../../test/utils/SecurityScopedJourneysKit';
import { runSecurityChecks } from '../Evaluate';
import {
  SESSION_GATE_READ_TYPES,
  type SessionGateRecord,
} from '../Journeys/Analysis';
import { classifyNodeType } from '../Journeys/NodeClassification';
import {
  MAX_SECURITY_NODE_READS,
  readJourneysSecuritySourceWithCoverage,
} from './Journeys';

const state = {} as State;

/** One read of a world, with the calls that it made. */
async function read(
  world: JourneysWorld,
  options: { subjects?: string[]; maxNodeReads?: number } = {}
) {
  const counting = countingReaders(world);
  const result = await readJourneysSecuritySourceWithCoverage(
    {
      state,
      maxNodeReads: options.maxNodeReads ?? MAX_SECURITY_NODE_READS,
      scope: options.subjects ? { subjects: options.subjects } : undefined,
    },
    counting.readers
  );
  return { ...result, log: counting.log, reads: nodeReadsOf(counting.log) };
}

/** The findings that the seventeen journey checks make of the records. */
async function findingsOf(records: SessionGateRecord[]) {
  const result = await runSecurityChecks({
    checks: JOURNEY_CHECKS,
    readSource: () => structuredClone(records),
  });
  expect(result.unreadable).toEqual([]);
  return result.findings;
}

/** The names of the journeys of a world, each once. */
const namesOf = (world: JourneysWorld): string[] => [
  ...new Set(
    (world.trees as { _id: string }[]).map((tree) => String(tree._id))
  ),
];

/** The node types of a world, by node id: what each read is for. */
const typesOf = (world: JourneysWorld): Map<string, string> => {
  const types = new Map<string, string>();
  for (const tree of world.trees as {
    nodes?: Record<string, { nodeType: string }>;
  }[])
    for (const [id, reference] of Object.entries(tree.nodes ?? {}))
      if (!types.has(id)) types.set(id, reference.nodeType);
  // the nodes inside a page have the type that the page names
  for (const configuration of world.singles.values())
    for (const child of (
      configuration as { nodes?: { _id: string; nodeType: string }[] }
    ).nodes ?? [])
      types.set(child._id, child.nodeType);
  return types;
};

/** What the comparison of every journey of a world found, and what the reads cost. */
async function compareAll(world: JourneysWorld) {
  const full = await read(world);
  const fullFindings = await findingsOf(full.records);
  expect(JOURNEY_CHECKS).toHaveLength(17);
  const counts = { full: full.reads.length, scoped: [] as number[] };
  let widened = 0;
  let skipping = 0;
  for (const name of namesOf(world)) {
    const scoped = await read(world, { subjects: [name] });
    // the record
    expect(scoped.records).toEqual(
      full.records.filter((record) => record._id === name)
    );
    // the findings of the fourteen checks: id, fingerprint, risk, evidence, title and plans, all of them
    const findings = await findingsOf(scoped.records);
    expect(findings).toEqual(
      fullFindings.filter((finding) => finding.subject.id === name)
    );
    // no request that the full read did not make, and the plan of the full read is the plan of this one
    expect(scoped.reads.filter((id) => !full.reads.includes(id))).toEqual([]);
    expect(scoped.coverage.nodeReads + scoped.coverage.nodeReadsSkipped).toBe(
      full.coverage.nodeReads
    );
    expect(scoped.reads).toHaveLength(scoped.coverage.nodeReads);
    expect(scoped.coverage.capReached).toBe(full.coverage.capReached);
    expect(scoped.log.slice(0, 2)).toEqual(['trees', 'nodes']);
    counts.scoped.push(scoped.reads.length);
    if (scoped.coverage.widened) widened++;
    if (scoped.coverage.nodeReadsSkipped > 0) skipping++;
  }
  return { full, fullFindings, counts, widened, skipping };
}

describe('the scoped read of the journeys source equals the full read', () => {
  describe.each(RECORDED_CORPORA)('over $name', (corpus) => {
    // the node reads were not recorded: as recorded, each one fails, which is how the corpus is read today
    it('as recorded, for every journey: the record and the finding of each of the fourteen checks', async () => {
      const world = recordedWorld(corpus);
      const { fullFindings, counts } = await compareAll(world);
      expect(fullFindings.length).toBeGreaterThanOrEqual(0);
      // the reads that fail make the same nodes opaque in both runs, and the ones that are left out are gates only
      expect(counts.scoped.every((count) => count <= counts.full)).toBe(true);
    });

    // the reads that the corpus lacks, answered as a tenant could answer them (pages, inner evaluators, gates)
    it('with the missing node reads answered, for every journey', async () => {
      const world = synthesizedWorld(recordedWorld(corpus));
      const { counts } = await compareAll(world);
      expect(counts.scoped.every((count) => count <= counts.full)).toBe(true);
    });

    it('with the missing node reads answered, and a quarter of them failing, for every journey', async () => {
      const synthesized = synthesizedWorld(recordedWorld(corpus));
      const failing = new Set(
        [...synthesized.singles.keys()].filter((_, index) => index % 4 === 1)
      );
      await compareAll({ ...synthesized, failing });
    });
  });

  it('over made-up realms, for every journey of 600 of them', async () => {
    let journeys = 0;
    let widened = 0;
    let skipping = 0;
    for (let seed = 1; seed <= 600; seed++) {
      const world = randomWorld(seed);
      const result = await compareAll(world);
      journeys += result.counts.scoped.length;
      widened += result.widened;
      skipping += result.skipping;
    }
    // the realms are made to hold cycles and gates outside the journeys that a read evaluates: both are met
    expect(journeys).toBeGreaterThan(2000);
    expect(widened).toBeGreaterThan(100);
    expect(skipping).toBeGreaterThan(500);
  }, 120_000);

  it('over made-up realms of journeys that call each other, for every journey of 1,500 of them', async () => {
    let widened = 0;
    let cycles = 0;
    for (let seed = 1; seed <= 1500; seed++) {
      const result = await compareAll(randomCallWorld(seed));
      widened += result.widened;
      if (result.widened > 0) cycles++;
    }
    expect(widened).toBeGreaterThan(1000);
    expect(cycles).toBeGreaterThan(500);
  }, 240_000);

  it('for several subjects at once, the records of each of them', async () => {
    for (let seed = 1; seed <= 150; seed++) {
      const world = randomWorld(seed);
      const names = namesOf(world);
      const full = await read(world);
      const some = names.filter((_, index) => (index + seed) % 2 === 0);
      const scoped = await read(world, { subjects: some });
      expect(scoped.records).toEqual(
        full.records.filter((record) => some.includes(record._id))
      );
      expect(scoped.coverage.nodeReads + scoped.coverage.nodeReadsSkipped).toBe(
        full.coverage.nodeReads
      );
    }
  }, 60_000);

  it('makes the same finding of every journey when the limit of reads cuts the plan, and says that it did', async () => {
    const world = synthesizedWorld(recordedWorld(RECORDED_CORPORA[1]));
    const limit = 9;
    const full = await read(world, { maxNodeReads: limit });
    expect(full.coverage.capReached).toBe(true);
    expect(full.reads).toHaveLength(limit);
    const fullFindings = await findingsOf(full.records);
    for (const name of namesOf(world)) {
      const scoped = await read(world, {
        subjects: [name],
        maxNodeReads: limit,
      });
      expect(scoped.coverage.capReached).toBe(true);
      expect(scoped.records).toEqual(
        full.records.filter((record) => record._id === name)
      );
      expect(await findingsOf(scoped.records)).toEqual(
        fullFindings.filter((finding) => finding.subject.id === name)
      );
      expect(scoped.reads.length).toBeLessThanOrEqual(limit);
    }
  });

  it('reads the same nodes as the full read when every gate lies in the closure, and fewer when some do not', async () => {
    const world = synthesizedWorld(recordedWorld(RECORDED_CORPORA[1]));
    const types = typesOf(world);
    const full = await read(world);
    const gates = (reads: string[]) =>
      reads.filter(
        (id) =>
          ['gate', 'gate-suspend'].includes(
            classifyNodeType(types.get(id) ?? '').nodeClass
          ) && types.has(id)
      );
    let fewer = 0;
    for (const name of namesOf(world)) {
      const scoped = await read(world, { subjects: [name] });
      // every page and inner evaluator is read, so that the callers are found
      const others = full.reads.filter((id) =>
        SESSION_GATE_READ_TYPES.includes(types.get(id) ?? '')
      );
      expect(others.length).toBeGreaterThan(0);
      expect(others.every((id) => scoped.reads.includes(id))).toBe(true);
      if (scoped.reads.length < full.reads.length) fewer++;
    }
    expect(fewer).toBeGreaterThan(0);
  });
});
