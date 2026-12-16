import type { State } from '../../../shared/State';
import { FrodoError } from '../../FrodoError';
import { readJourneys as readTrees } from '../../JourneyOps';
import {
  readNodes as readAllNodes,
  readNode as readOneNode,
} from '../../NodeOps';
import {
  analyzeSessionGates,
  SESSION_GATE_READ_TYPES,
  type SessionGateJourney,
  type SessionGateNode,
  type SessionGateRecord,
} from '../Journeys/Analysis';
import { classifyNodeType } from '../Journeys/NodeClassification';
import { securityReadFailure } from './Cause';
import { securityNotApplicable } from './NotApplicable';

/** The most nodes one scan reads one by one; the nodes beyond it are treated as opaque, and the records count them. */
export const MAX_SECURITY_NODE_READS = 2000;
/** How many nodes are read at the same time. */
const NODE_READ_CONCURRENCY = 8;

/** The readers of the journeys source; a test injects its own. */
export interface SecurityJourneyReaders {
  readJourneys: typeof readTrees;
  readNodes: typeof readAllNodes;
  readNode: typeof readOneNode;
}

type NodeToRead = { id: string; nodeType: string; version: string };

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

/** Keep what the analysis reads of a journey, and nothing else. */
function toJourney(tree: unknown): SessionGateJourney | undefined {
  const journey = asRecord(tree);
  if (!journey || typeof journey._id !== 'string') return undefined;
  const nodes = asRecord(journey.nodes) ?? {};
  return {
    _id: journey._id,
    entryNodeId:
      typeof journey.entryNodeId === 'string' ? journey.entryNodeId : undefined,
    nodes: Object.fromEntries(
      Object.entries(nodes).map(([id, reference]) => {
        const ref = asRecord(reference) ?? {};
        return [
          id,
          {
            nodeType: String(ref.nodeType),
            displayName:
              typeof ref.displayName === 'string' ? ref.displayName : undefined,
            connections: Object.fromEntries(
              Object.entries(asRecord(ref.connections) ?? {}).filter(
                ([, target]) => typeof target === 'string'
              ) as [string, string][]
            ),
          },
        ];
      })
    ),
    enabled: journey.enabled as boolean | undefined,
    innerTreeOnly: journey.innerTreeOnly as boolean | undefined,
    transactionalOnly: journey.transactionalOnly as boolean | undefined,
    noSession: journey.noSession as boolean | undefined,
    mustRun: journey.mustRun as boolean | undefined,
  };
}

/** Keep what the analysis reads of a node, and nothing else: the rest of a node is configuration, and may hold secrets. */
function toNode(node: unknown): SessionGateNode | undefined {
  const config = asRecord(node);
  if (!config || typeof config._id !== 'string') return undefined;
  const children = Array.isArray(config.nodes) ? config.nodes : undefined;
  const outcomes = Array.isArray(config._outcomes)
    ? config._outcomes
    : undefined;
  return {
    _id: config._id,
    _outcomes: outcomes
      ?.map(asRecord)
      .filter((outcome) => outcome && typeof outcome.id === 'string')
      .map((outcome) => ({
        id: outcome.id as string,
        displayName:
          typeof outcome.displayName === 'string'
            ? outcome.displayName
            : undefined,
      })),
    nodes: children
      ?.map(asRecord)
      .filter((child) => child && typeof child._id === 'string')
      .map((child) => ({
        _id: child._id as string,
        nodeType: String(child.nodeType),
        displayName:
          typeof child.displayName === 'string' ? child.displayName : undefined,
        version: [child.nodeVersion, child.version].find(
          (version): version is string => typeof version === 'string'
        ),
      })),
    tree: typeof config.tree === 'string' ? config.tree : undefined,
    objectLookup: config.objectLookup === true,
  };
}

/** Whether the analysis needs the configuration of a node of this type: a page, an inner evaluator, a gate. */
const needsOwnRead = (nodeType: string): boolean =>
  SESSION_GATE_READ_TYPES.includes(nodeType) ||
  ['gate', 'gate-suspend'].includes(classifyNodeType(nodeType).nodeClass);

/**
 * The nodes that the bulk node read lacks and whose configuration the analysis
 * needs: every such node that a journey names, and the nodes inside a page that
 * was read.
 */
function lackingNodes(
  journeys: SessionGateJourney[],
  known: Map<string, SessionGateNode>,
  versions: Map<string, string>
): NodeToRead[] {
  const lacking = new Map<string, NodeToRead>();
  const want = (id: string, nodeType: string, version?: string) => {
    if (!known.has(id) && !lacking.has(id) && needsOwnRead(nodeType))
      lacking.set(id, {
        id,
        nodeType,
        version: version || versions.get(id) || '1.0',
      });
  };
  for (const journey of journeys)
    for (const [id, reference] of Object.entries(journey.nodes ?? {})) {
      want(id, reference.nodeType);
      for (const child of known.get(id)?.nodes ?? [])
        want(child._id, child.nodeType, child.version);
    }
  return [...lacking.values()];
}

/**
 * Read the journeys source of a realm: every journey, the configuration of the
 * nodes that decide what its edges mean, and the verdict of the gating analysis
 * for each journey. The bulk node read is incomplete (it lacks nodes that a
 * journey names), so the nodes it lacks that the analysis needs are read one by
 * one, at most `maxNodeReads` of them. A node that cannot be read, or that is
 * beyond the limit, is never skipped: it is opaque to the analysis, which counts
 * it in the record of the journey and never counts it as a gate. This differs
 * from the export of journeys, which fails as a whole on a node it cannot read.
 * The result is derived: configuration of nodes (scripts, secrets) does not
 * leave this function.
 *
 * @param options - The state, and the most nodes to read one by one.
 * @param readers - The readers; the library's own when left out.
 * @returns One record per journey.
 */
export async function readJourneysSecuritySource(
  {
    state,
    maxNodeReads = MAX_SECURITY_NODE_READS,
  }: { state: State; maxNodeReads?: number },
  readers: SecurityJourneyReaders = {
    readJourneys: readTrees,
    readNodes: readAllNodes,
    readNode: readOneNode,
  }
): Promise<SessionGateRecord[]> {
  let trees: unknown;
  let bulk: unknown;
  try {
    [trees, bulk] = await Promise.all([
      readers.readJourneys({ state }),
      readers.readNodes({ state }),
    ]);
  } catch (error) {
    throw (
      securityNotApplicable(error, state) ??
      securityReadFailure('Error reading security journeys', error)
    );
  }
  if (!Array.isArray(trees) || !Array.isArray(bulk))
    throw new FrodoError(
      'The answer is not a list of journeys and a list of nodes'
    );
  const journeys = trees
    .map(toJourney)
    .filter((journey): journey is SessionGateJourney => journey !== undefined);
  const known = new Map<string, SessionGateNode>();
  const versions = new Map<string, string>();
  for (const node of bulk) {
    const kept = toNode(node);
    if (kept) known.set(kept._id, kept);
  }
  for (const tree of trees) {
    for (const [id, reference] of Object.entries(
      asRecord(asRecord(tree)?.nodes) ?? {}
    )) {
      const version = asRecord(reference)?.version;
      if (typeof version === 'string') versions.set(id, version);
    }
  }

  const unreadable = new Set<string>();
  let reads = 0;
  // a page that had to be read names more nodes to read: two rounds
  for (let round = 0; round < 2; round++) {
    const wanted = lackingNodes(journeys, known, versions).filter(
      ({ id }) => !unreadable.has(id)
    );
    const allowed = wanted.slice(0, Math.max(0, maxNodeReads - reads));
    for (const { id } of wanted.slice(allowed.length)) unreadable.add(id);
    reads += allowed.length;
    for (let at = 0; at < allowed.length; at += NODE_READ_CONCURRENCY) {
      const batch = allowed.slice(at, at + NODE_READ_CONCURRENCY);
      const settled = await Promise.allSettled(
        batch.map(({ id, nodeType, version }) =>
          readers.readNode({
            nodeId: id,
            nodeType,
            nodeTypeVersion: version,
            state,
          })
        )
      );
      settled.forEach((result, index) => {
        const kept =
          result.status === 'fulfilled' ? toNode(result.value) : undefined;
        if (kept && kept._id === batch[index].id) known.set(kept._id, kept);
        else unreadable.add(batch[index].id);
      });
    }
  }
  return analyzeSessionGates({
    journeys,
    nodes: [...known.values()],
    unreadable: [...unreadable],
  });
}
