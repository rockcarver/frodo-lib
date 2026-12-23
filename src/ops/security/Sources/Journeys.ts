import type { State } from '../../../shared/State';
import { FrodoError } from '../../FrodoError';
import { readJourneys as readTrees } from '../../JourneyOps';
import {
  readNodes as readAllNodes,
  readNode as readOneNode,
} from '../../NodeOps';
import {
  analyzeSessionGates,
  ATTRIBUTE_COLLECTOR_NODE_TYPE,
  IDENTIFY_USER_NODE_TYPE,
  SESSION_GATE_READ_TYPES,
  type SessionGateJourney,
  type SessionGateNode,
  type SessionGateRecord,
} from '../Journeys/Analysis';
import { classifyNodeType } from '../Journeys/NodeClassification';
import {
  securityOwnMember,
  securityOwnText,
  securityOwnTexts,
} from '../Safety';
import type { SecurityScope } from '../SecurityTypes';
import { securityReadFailure } from './Cause';
import { nodesOfClosure, scopeOfJourneys } from './JourneyClosure';
import { securityNotApplicable } from './NotApplicable';

/** The most nodes one scan reads one by one; the nodes beyond it are treated as opaque, and the records count them. */
export const MAX_SECURITY_NODE_READS = 2000;
/** How many nodes are read at the same time. */
const NODE_READ_CONCURRENCY = 8;
/** The most subjects that a scope may name; a longer list is refused before anything is read. */
export const MAX_SECURITY_SCOPE_SUBJECTS = 10_000;
/** The refusals of a scope that cannot be read, one fixed sentence for each cause; none repeats what was given. */
export const SECURITY_SCOPE_REFUSALS = {
  notAnObject: 'The scope must be an object',
  aList: 'The scope must be an object that has a `subjects` member, not a list',
  unreadable: 'The scope cannot be read',
  subjectsNotAList: 'The `subjects` of the scope must be a list',
  tooMany: 'The scope names more than 10,000 subjects',
  holeOrAccessor:
    'The `subjects` of the scope must hold no hole and no accessor',
  notAText: 'Every entry of the `subjects` must be a text',
} as const;

/** The readers of the journeys source; a test injects its own. */
export interface SecurityJourneyReaders {
  readJourneys: typeof readTrees;
  readNodes: typeof readAllNodes;
  readNode: typeof readOneNode;
}

type NodeToRead = { id: string; nodeType: string; version: string };
const NONE: ReadonlySet<string> = new Set();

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
    // what decides whether an email link is bound to the account: the node's own data only
    objectLookup: securityOwnMember(config, 'objectLookup') === true,
    identityAttribute: securityOwnText(config, 'identityAttribute'),
    emailAttribute: securityOwnText(config, 'emailAttribute'),
    attributesToCollect: securityOwnTexts(config, 'attributesToCollect'),
  };
}

/** Whether the node type is a gate or a gate that suspends, as the table of node types says. */
const isGate = (nodeType: string): boolean =>
  ['gate', 'gate-suspend'].includes(classifyNodeType(nodeType).nodeClass);

/** Whether the analysis needs the configuration of a node of this type: a page, an inner evaluator, a gate. */
const needsOwnRead = (nodeType: string): boolean =>
  SESSION_GATE_READ_TYPES.includes(nodeType) || isGate(nodeType);

/**
 * Whether a scoped read may leave the configuration of a node of this type
 * unread: a gate that is not a page and not an inner evaluator. The pages and
 * the inner evaluators of every journey are read, because the callers of a
 * journey are found in them.
 *
 * That the read of a gate may be left out and the plan of the reads stays the
 * one of the full read rests on two facts of the platform that nothing here
 * can check, as a gate that is left out is never read: a gate lists no nodes
 * inside it (only a page does), and a node id has one type in every journey
 * that names it. The analysis needs neither. A realm that broke them (a test
 * pins both) can make a scoped record differ from the full one: the nodes that
 * a skipped gate lists are not in the plan, so the limit of reads falls
 * elsewhere, and a node that one journey calls a gate and another a page is not
 * read, so the callers that its page shows are not counted.
 */
const mayBeSkipped = (nodeType: string): boolean =>
  !SESSION_GATE_READ_TYPES.includes(nodeType) && isGate(nodeType);

/** Whether the configuration of a node of this type says by which attributes an account is found and given. */
const saysWhoIsAsked = (nodeType: string): boolean =>
  nodeType === IDENTIFY_USER_NODE_TYPE ||
  nodeType === ATTRIBUTE_COLLECTOR_NODE_TYPE;

/** Whether a journey has an Email Suspend node, whose link may be bound to the account by value. */
const hasEmailLink = (journey: SessionGateJourney): boolean =>
  Object.values(journey.nodes ?? {}).some(
    (reference) =>
      classifyNodeType(reference.nodeType).nodeClass === 'gate-suspend'
  );

/**
 * The nodes that the bulk node read lacks and whose configuration the analysis
 * needs: every such node that a journey names, and the nodes inside a page that
 * was read.
 */
function lackingNodes(
  journeys: SessionGateJourney[],
  known: Map<string, SessionGateNode>,
  versions: Map<string, string>,
  planned: ReadonlySet<string> = NONE,
  needs: (nodeType: string) => boolean = needsOwnRead
): NodeToRead[] {
  const lacking = new Map<string, NodeToRead>();
  const want = (id: string, nodeType: string, version?: string) => {
    if (
      !known.has(id) &&
      !planned.has(id) &&
      !lacking.has(id) &&
      needs(nodeType)
    )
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
 * The subjects that a scope names, read once and before anything is read. A
 * scope is data from a caller: only its own members are read, a list must be
 * dense and hold texts only, and anything else (a getter, a proxy that throws,
 * a hole, a number, a list longer than {@link MAX_SECURITY_SCOPE_SUBJECTS}) is
 * refused with the fixed sentence of its cause (`SECURITY_SCOPE_REFUSALS`),
 * which does not repeat what was given. The subjects are compared as they are,
 * so that a name with control characters, a prefix of another name or
 * `__proto__` names that journey and no other.
 *
 * @param scope - What the caller gave.
 * @returns The subject ids, or undefined when the scope narrows nothing.
 * @throws FrodoError when the scope is not readable.
 */
function subjectsOfScope(scope: unknown): Set<string> | undefined {
  if (scope === undefined) return undefined;
  let outcome: ScopeReading;
  try {
    outcome = readScope(scope);
  } catch {
    // a proxy that throws, a revoked one
    outcome = { refused: 'unreadable' };
  }
  if ('refused' in outcome)
    throw new FrodoError(SECURITY_SCOPE_REFUSALS[outcome.refused]);
  return outcome.subjects;
}

type ScopeReading =
  | { subjects: Set<string> | undefined }
  | { refused: keyof typeof SECURITY_SCOPE_REFUSALS };

/** The subjects of a scope, or the cause that it is refused for; may throw for an object that is not what it seems. */
function readScope(scope: unknown): ScopeReading {
  if (scope === null || typeof scope !== 'object')
    return { refused: 'notAnObject' };
  if (Array.isArray(scope)) return { refused: 'aList' };
  const member = Object.getOwnPropertyDescriptor(scope, 'subjects');
  if (member === undefined) return { subjects: undefined };
  if (!Object.hasOwn(member, 'value')) return { refused: 'holeOrAccessor' };
  const list: unknown = member.value;
  if (list === undefined) return { subjects: undefined };
  if (!Array.isArray(list)) return { refused: 'subjectsNotAList' };
  // read once: a proxy of a list may answer another length at every read, and the limit holds for the one that was checked
  const length: unknown = list.length;
  if (typeof length !== 'number' || !Number.isSafeInteger(length) || length < 0)
    return { refused: 'unreadable' };
  if (length > MAX_SECURITY_SCOPE_SUBJECTS) return { refused: 'tooMany' };
  const subjects = new Set<string>();
  for (let index = 0; index < length; index++) {
    // an own data property only: a hole and a getter have no value, and the getter is never run
    const entry = Object.getOwnPropertyDescriptor(list, index);
    if (!entry || !Object.hasOwn(entry, 'value'))
      return { refused: 'holeOrAccessor' };
    if (typeof entry.value !== 'string') return { refused: 'notAText' };
    subjects.add(entry.value);
  }
  return { subjects };
}

/** What a read of the journeys source did, for a caller that must say how far its answer can be trusted. */
export interface JourneysReadCoverage {
  /** Whether the read was narrowed to the subjects of a scope. */
  scoped: boolean;
  /** The journeys of the closure of the subjects (the subjects and the journeys they evaluate as inner journeys, recursively); 0 when the read is not scoped. */
  closure: number;
  /**
   * Whether the gates of every journey were read, because the closure holds a
   * cycle of two journeys or more, or because a chain of more than 64 journeys
   * (the nesting that the analysis follows) can run through the closure: a
   * chain counts journeys that evaluate each other, not journeys that share one
   * (the section on the journeys source in SPEC-security.md has the rule). The read of a scope then saves the other sources
   * only.
   */
  widened: boolean;
  /** The nodes that were read one by one. */
  nodeReads: number;
  /** The reads that a full read of the realm makes and this one did not: the gates of journeys outside the closure. */
  nodeReadsSkipped: number;
  /**
   * Whether the plan of the reads went beyond `maxNodeReads` (2,000 unless it is
   * given): a statement about the realm, not about the subjects, and false when
   * no subject was read (the realm lists none of them: nothing was planned).
   * The nodes beyond the limit are opaque, in the order in which a full read
   * lists them, but for the lookups and the collectors that are read last for an
   * email link: one that is beyond the limit is not opaque, and the link of its
   * journey is not proven. The plan is the one of the full read, whether the read is scoped
   * or not, so a scoped record is the one the full read makes also then. It does
   * not say that a subject has such a node, and a record counts a node beyond
   * the limit and a node whose read failed alike, in `opaqueNodes`.
   */
  capReached: boolean;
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
 * In a realm with an Email Suspend node a last pass reads the lookups and the
 * attribute collectors that are still lacking, within what is left of the limit:
 * they decide whether the email link is bound to the account, and one that is
 * not read only leaves a link unproven.
 * The result is derived: configuration of nodes (scripts, secrets) does not
 * leave this function.
 *
 * With a scope that names subjects the read answers with the records of those
 * journeys, and the same record that the full read makes of each. It reads the
 * list of journeys and the bulk nodes as the full read does, then the pages and
 * the inner evaluators of every journey (the callers of a journey are found in
 * them), and the gates of the journeys that the subjects evaluate as inner
 * journeys, recursively; the gates of the other journeys are not read, unless
 * `coverage.widened` says that the read was widened to them. The plan of the
 * reads, and so the nodes beyond the limit, are those of the full read. A
 * subject that the realm does not list gives no record and no further read.
 *
 * @param options - The state, the most nodes to read one by one, and the scope.
 * @param readers - The readers; the library's own when left out.
 * @returns The records, and what the read did.
 */
export async function readJourneysSecuritySourceWithCoverage(
  {
    state,
    maxNodeReads = MAX_SECURITY_NODE_READS,
    scope,
  }: { state: State; maxNodeReads?: number; scope?: SecurityScope },
  readers: SecurityJourneyReaders = {
    readJourneys: readTrees,
    readNodes: readAllNodes,
    readNode: readOneNode,
  }
): Promise<{ records: SessionGateRecord[]; coverage: JourneysReadCoverage }> {
  // a scope that cannot be read is refused before the first request
  const subjects = subjectsOfScope(scope);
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
  const coverage: JourneysReadCoverage = {
    scoped: subjects !== undefined,
    closure: 0,
    widened: false,
    nodeReads: 0,
    nodeReadsSkipped: 0,
    capReached: false,
  };
  if (subjects && !journeys.some((journey) => subjects.has(journey._id)))
    return { records: [], coverage };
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
  /** Read nodes one by one, a few at a time; a node that cannot be read is noted in `failed`, which makes it opaque when it is `unreadable`. */
  const readAll = async (
    nodes: NodeToRead[],
    failed: Set<string> = unreadable
  ): Promise<void> => {
    for (let at = 0; at < nodes.length; at += NODE_READ_CONCURRENCY) {
      const batch = nodes.slice(at, at + NODE_READ_CONCURRENCY);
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
        else failed.add(batch[index].id);
      });
    }
  };
  let reads = 0;
  // the gates that a scoped read has planned and not yet read: planned as a read of the whole realm plans them, so that the limit falls where it falls there
  const later: NodeToRead[] = [];
  const planned = new Set<string>();
  // a page that had to be read names more nodes to read: two rounds
  for (let round = 0; round < 2; round++) {
    const wanted = lackingNodes(journeys, known, versions, planned).filter(
      ({ id }) => !unreadable.has(id)
    );
    const allowed = wanted.slice(0, Math.max(0, maxNodeReads - reads));
    for (const { id } of wanted.slice(allowed.length)) unreadable.add(id);
    if (allowed.length < wanted.length) coverage.capReached = true;
    reads += allowed.length;
    const now: NodeToRead[] = [];
    for (const node of allowed)
      if (subjects && mayBeSkipped(node.nodeType)) {
        later.push(node);
        planned.add(node.id);
      } else now.push(node);
    await readAll(now);
  }
  // the nodes whose configuration a scoped read needs: those of the journeys that the subjects evaluate, or all of them
  let inside: Set<string> | undefined;
  if (subjects) {
    const { closure, widened } = scopeOfJourneys(journeys, known, subjects);
    inside = widened ? undefined : nodesOfClosure(journeys, known, closure);
    const wanted = later.filter(({ id }) => !inside || inside.has(id));
    const wantedIds = new Set(wanted.map(({ id }) => id));
    for (const { id } of later) if (!wantedIds.has(id)) unreadable.add(id);
    coverage.closure = closure.size;
    coverage.widened = widened;
    coverage.nodeReadsSkipped = later.length - wanted.length;
    await readAll(wanted);
  }
  // a last pass, only in a realm that sends an email link: the lookups and the collectors decide whether a link is bound to
  // the account. It comes after every other read, so that it never takes one from the gates, and a node that it does not
  // read is not opaque: the link of its journey is then not proven, and the journey keeps the verdict it would have
  if (journeys.some(hasEmailLink)) {
    const wanted = lackingNodes(
      journeys,
      known,
      versions,
      NONE,
      saysWhoIsAsked
    ).filter(({ id }) => !unreadable.has(id));
    const allowed = wanted.slice(0, Math.max(0, maxNodeReads - reads));
    if (allowed.length < wanted.length) coverage.capReached = true;
    reads += allowed.length;
    const now = allowed.filter(({ id }) => !inside || inside.has(id));
    coverage.nodeReadsSkipped += allowed.length - now.length;
    await readAll(now, new Set());
  }
  coverage.nodeReads = reads - coverage.nodeReadsSkipped;
  const records = analyzeSessionGates({
    journeys,
    nodes: [...known.values()],
    unreadable: [...unreadable],
  });
  return {
    records: subjects
      ? records.filter((record) => subjects.has(record._id))
      : records,
    coverage,
  };
}

/**
 * Read the journeys source of a realm: one record per journey, or, with a
 * scope that names subjects, the records of those journeys only. See
 * {@link readJourneysSecuritySourceWithCoverage}. The answer holds the records
 * only: what the read did (`widened`, `capReached`) goes to `onCoverage`, once
 * and after the read, with a copy that is the observer's own. A read that fails
 * tells nobody. The observer never changes what was read: one that throws,
 * rejects, is not a function or is a revoked proxy changes nothing, and what it
 * fails with goes nowhere.
 *
 * @param options - The state, the most nodes to read one by one, the scope, and who is told what the read did.
 * @param readers - The readers; the library's own when left out.
 * @returns The records.
 */
export async function readJourneysSecuritySource(
  options: {
    state: State;
    maxNodeReads?: number;
    scope?: SecurityScope;
    onCoverage?: (coverage: JourneysReadCoverage) => void;
  },
  readers?: SecurityJourneyReaders
): Promise<SessionGateRecord[]> {
  const { records, coverage } = await readJourneysSecuritySourceWithCoverage(
    options,
    readers
  );
  tell(options, coverage);
  return records;
}

/** Tell the observer of the options what a read did. The observer is the caller's own code: nothing that it does or fails with, reading it from the options included, reaches the read. */
function tell(
  options: { onCoverage?: unknown },
  coverage: JourneysReadCoverage
): void {
  try {
    // read once, inside the try: a getter that throws is an observer that fails
    const onCoverage = options.onCoverage;
    if (typeof onCoverage !== 'function') return;
    const answer: unknown = Reflect.apply(onCoverage, undefined, [
      { ...coverage },
    ]);
    if (answer && typeof (answer as PromiseLike<unknown>).then === 'function')
      Promise.resolve(answer).catch(() => undefined);
  } catch {
    // an observer that fails does not change the records
  }
}
