import type { State } from '../../../shared/State';
import { debugMessage } from '../../../utils/Console';
import { FrodoError, isNotFoundError } from '../../FrodoError';
import { readJourneys as readTrees } from '../../JourneyOps';
import {
  readNodes as readAllNodes,
  readCustomNodes as readNodeTypes,
  readNode as readOneNode,
  readNodeUnversioned as readOneUnversioned,
  readNodesByTypeUnversioned as readTypeUnversioned,
} from '../../NodeOps';
import { readScripts as readAllScripts } from '../../ScriptOps';
import {
  ACCOUNT_LOCKOUT_NODE_TYPE,
  analyzeSessionGates,
  ATTRIBUTE_COLLECTOR_NODE_TYPE,
  IDENTIFY_USER_NODE_TYPE,
  PATCH_OBJECT_NODE_TYPE,
  RETRY_LIMIT_DECISION_NODE_TYPE,
  securityJourneyCallers,
  SESSION_GATE_READ_TYPES,
  VALIDATED_PASSWORD_NODE_TYPE,
  type SessionGateJourney,
  type SessionGateNode,
  type SessionGateRecord,
} from '../Journeys/Analysis';
import { analyzeLockoutCoverage } from '../Journeys/LockoutCoverage';
import { classifyNodeType } from '../Journeys/NodeClassification';
import {
  analyzeAccountChangeUngated,
  analyzeLockoutUnlock,
} from '../Journeys/UngatedAction';
import {
  securityReadHash,
  securityReadLater,
  securityReadMap,
} from '../ReadHash';
import {
  securityOwnBoolean,
  securityOwnMember,
  securityOwnNumber,
  securityOwnText,
  securityOwnTexts,
} from '../Safety';
import type { SecurityScope } from '../SecurityTypes';
import { securityReadFailure } from './Cause';
import {
  hasUnreadWiring,
  journeyCallees,
  nodesOfClosure,
  reachedInnerJourneys,
  scopeOfJourneys,
} from './JourneyClosure';
import { securityNotApplicable } from './NotApplicable';

/** The most nodes one scan reads one by one; the nodes beyond it are treated as opaque, and the records count them. */
export const MAX_SECURITY_NODE_READS = 2000;
/** How many nodes are read at the same time. */
const NODE_READ_CONCURRENCY = 8;
/** The version that a node has when nothing names one. A read without the bulk read takes the bulk read to hold a node that is named at it, when it does not ask about that node. */
const FIRST_NODE_VERSION = '1.0';
/** The most journeys that the digests of one record cover: a record of a journey that evaluates more of them has none. */
const MAX_SECURITY_READ_JOURNEYS = 1_000;
/** What a node names when it runs no script. */
const NO_SCRIPT = '[Empty]';
/** The digest that stands for a script or a node type that its list does not hold, so that it is told apart from one that it holds. */
const NOT_LISTED = securityReadHash(null);
/** The start of the type of a node of Node Designer, whose script is the script of its type. */
const DESIGNER_NODE_TYPE = 'designer-';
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
  readScripts: typeof readAllScripts;
  readCustomNodes: typeof readNodeTypes;
  /**
   * Read one node the way the bulk read reads. With this and `readNodesByTypeUnversioned`, a read for the subjects of a scope
   * makes no bulk read: it reads the nodes that it needs one by one, or in lists by type.
   */
  readNodeUnversioned?: typeof readOneUnversioned;
  /** Read the nodes of one type the way the bulk read reads. */
  readNodesByTypeUnversioned?: typeof readTypeUnversioned;
}

/** A node to read at `version`; `named` is the version that the journey or the page names, and none when they name none. */
type NodeToRead = {
  id: string;
  nodeType: string;
  version: string;
  named?: string;
};
const NONE: ReadonlySet<string> = new Set();

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

/**
 * The library's own readers, with the two that let a read for the subjects of a
 * scope take only the nodes that it needs, instead of all nodes of the realm.
 */
export function scopedSecurityJourneyReaders(): SecurityJourneyReaders {
  return {
    readJourneys: readTrees,
    readNodes: readAllNodes,
    readNode: readOneNode,
    readScripts: readAllScripts,
    readCustomNodes: readNodeTypes,
    readNodeUnversioned: readOneUnversioned,
    readNodesByTypeUnversioned: readTypeUnversioned,
  };
}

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
            // an object here is junk, and converting one to text can throw
            nodeType:
              typeof ref.nodeType === 'object' ? '' : String(ref.nodeType),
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
    lockAction: securityOwnText(config, 'lockAction'),
    ignoredFields: securityOwnTexts(config, 'ignoredFields'),
    passwordAttribute: securityOwnText(config, 'passwordAttribute'),
    retryLimit: securityOwnNumber(config, 'retryLimit'),
    incrementUserAttributeOnFailure: securityOwnBoolean(
      config,
      'incrementUserAttributeOnFailure'
    ),
  };
}

/** Whether the node type is a gate or a gate that suspends, as the table of node types says. */
const isGate = (nodeType: string): boolean =>
  ['gate', 'gate-suspend'].includes(classifyNodeType(nodeType).nodeClass);

/**
 * Node types that the session-gate analysis does not itself need read (none of
 * these is a page, an inner evaluator or a gate), but that the ungated-action
 * and the lockout-coverage analyses do: an Account Lockout node's
 * `lockAction`, a Patch Object node's `ignoredFields`, a Validated Password
 * node's `passwordAttribute`, and a Retry Limit Decision node's `retryLimit`
 * and `incrementUserAttributeOnFailure`.
 * A Password Collector node needs no configuration of its own (it always
 * writes the shared-state key `password`), so it is not in this list.
 * Purely additive: on a realm small enough for the one bulk read to list
 * every node, which every read of a bundled corpus and every test is, these
 * are read already and this changes nothing.
 */
const EXTRA_OWN_READ_TYPES: readonly string[] = Object.freeze([
  ACCOUNT_LOCKOUT_NODE_TYPE,
  PATCH_OBJECT_NODE_TYPE,
  VALIDATED_PASSWORD_NODE_TYPE,
  RETRY_LIMIT_DECISION_NODE_TYPE,
]);

/** Whether the analysis needs the configuration of a node of this type: a page, an inner evaluator, or a gate. */
const needsOwnRead = (nodeType: string): boolean =>
  SESSION_GATE_READ_TYPES.includes(nodeType) || isGate(nodeType);

/**
 * Whether the lockout, the ungated-action or the lockout-coverage analyses
 * need the configuration of a node of this type: one of
 * {@link EXTRA_OWN_READ_TYPES}. None of these gate a session, so a realm that
 * names thousands of them (a hostile one, or simply a large one) never
 * starves the read that this module's own verdict needs: see the pass of
 * {@link readJourneysSecuritySourceWithCoverage} that reads them.
 */
const needsExtraRead = (nodeType: string): boolean =>
  EXTRA_OWN_READ_TYPES.includes(nodeType);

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
    ) {
      const named = version || versions.get(id);
      lacking.set(id, {
        id,
        nodeType,
        version: named || FIRST_NODE_VERSION,
        named,
      });
    }
  };
  for (const journey of journeys)
    for (const [id, reference] of Object.entries(journey.nodes ?? {})) {
      want(id, reference.nodeType);
      for (const child of known.get(id)?.nodes ?? [])
        want(child._id, child.nodeType, child.version);
    }
  return [...lacking.values()];
}

/** A read that takes the nodes one by one cannot be sure to answer as one that makes the bulk read: it is made again with it. */
class BulkReadNeeded extends Error {}

/**
 * Whether a read that takes the nodes one by one can answer as one that makes
 * the bulk read: the journeys, and the pages of them that were read, name no
 * more nodes than the limit of reads, so that the limit cuts nothing whatever
 * the bulk read holds, and no node under two types, so that the bulk read cannot
 * hold a node under another type than the one that it is asked for by.
 */
function canReadOneByOne(
  journeys: SessionGateJourney[],
  known: Map<string, SessionGateNode>,
  maxNodeReads: number
): boolean {
  const types = new Map<string, string>();
  const named = (id: string, nodeType: string): boolean => {
    const before = types.get(id);
    if (before === undefined) types.set(id, nodeType);
    return before === undefined || before === nodeType;
  };
  for (const journey of journeys)
    for (const [id, reference] of Object.entries(journey.nodes ?? {})) {
      if (!named(id, reference.nodeType)) return false;
      for (const child of known.get(id)?.nodes ?? [])
        if (!named(child._id, child.nodeType)) return false;
    }
  return types.size <= maxNodeReads;
}

/**
 * Whether a read without the bulk read asks for a node by its id: one that is
 * named at the first version and is no page and no inner evaluator. Every other
 * node is looked up in the list of the nodes of its type, one request for all of
 * a type: the pages and the inner evaluators, so that the requests made before
 * the read knows whether it needs the bulk read do not grow with their number,
 * and a node of a later version or of none, which a read by its id might answer
 * though the bulk read lacks it.
 */
const isReadById = ({ nodeType, named }: NodeToRead): boolean =>
  named === FIRST_NODE_VERSION && !SESSION_GATE_READ_TYPES.includes(nodeType);

/**
 * Stand in for the bulk read of the nodes, for the nodes that are asked for:
 * what it would hold of them is put into `known` and `answered`, and what it
 * would lack stays out. Each is read the way the bulk read reads, by its id or
 * in the list of its type (see `isReadById`); a read by id that answers 404 and
 * a list that does not hold the node say that the bulk read lacks it. Any other
 * failure, and an answer that is not the node, leave unknown what the bulk read
 * holds. A node that is read by its id is taken to list no nodes, as only a page
 * does: the nodes that it listed would not be planned as with the bulk read.
 *
 * @returns A function that asks for every node that `lacking` names, until it
 * names none that was not asked for (a page names more); it throws
 * `BulkReadNeeded`.
 */
function heldNodesReader({
  state,
  readers,
  known,
  answered,
}: {
  state: State;
  readers: SecurityJourneyReaders;
  known: Map<string, SessionGateNode>;
  answered: Map<string, unknown>;
}): (lacking: () => NodeToRead[]) => Promise<void> {
  const asked = new Set<string>();
  const lists = new Map<string, Promise<Map<unknown, unknown>>>();
  const answerOf = async (node: NodeToRead): Promise<unknown> => {
    const { id, nodeType } = node;
    if (isReadById(node))
      try {
        return await readers.readNodeUnversioned({
          nodeId: id,
          nodeType,
          state,
        });
      } catch (error) {
        if (isNotFoundError(error)) return undefined;
        throw error;
      }
    let list = lists.get(nodeType);
    if (!list)
      lists.set(
        nodeType,
        (list = readers
          .readNodesByTypeUnversioned({ nodeType, state })
          .then(
            (nodes) =>
              new Map(nodes.map((node) => [securityOwnText(node, '_id'), node]))
          ))
      );
    return (await list).get(id);
  };
  return async (lacking) => {
    for (;;) {
      const nodes = lacking().filter(({ id }) => !asked.has(id));
      if (!nodes.length) return;
      for (let at = 0; at < nodes.length; at += NODE_READ_CONCURRENCY) {
        const batch = nodes.slice(at, at + NODE_READ_CONCURRENCY);
        const settled = await Promise.allSettled(batch.map(answerOf));
        settled.forEach((result, index) => {
          const { id } = batch[index];
          asked.add(id);
          if (result.status === 'rejected')
            throw new BulkReadNeeded('a read of a node failed');
          if (result.value === undefined) return;
          const kept = toNode(result.value);
          if (kept?._id !== id)
            throw new BulkReadNeeded('a read of a node answered another one');
          known.set(id, kept);
          answered.set(id, result.value);
        });
      }
    }
  };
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
  /** The nodes that the bulk read lacks and that were read one by one. A read that makes no bulk read counts the same, and not the reads that stand in for it. */
  nodeReads: number;
  /** The reads that a full read of the realm makes and this one did not: the gates of journeys outside the closure, and the other nodes of those journeys that are read for their digests. A read that makes no bulk read takes it to hold every node of the first version that it does not ask about, so that the number differs only when a journey outside the closure names such a node that the bulk read lacks. */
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
   * the limit and a node whose read failed alike, in `opaqueNodes`. The nodes
   * that are read for their digests only come after all these and do not count
   * here: one beyond the limit changes no verdict, and a record that holds it
   * has no `read`.
   */
  capReached: boolean;
}

/**
 * The digest of what a journey says that decides what it does: the node it
 * starts at, the type, version and connections of each node, and the flags
 * about the session. Never its revision, description, display names, positions,
 * static nodes or anything else of its editor.
 */
function journeyDigest(
  tree: unknown,
  journey: SessionGateJourney
): string | undefined {
  const nodes = securityOwnMember(tree, 'nodes');
  return securityReadHash({
    entryNodeId: journey.entryNodeId,
    nodes: Object.fromEntries(
      Object.entries(journey.nodes ?? {}).map(([id, reference]) => [
        id,
        {
          nodeType: reference.nodeType,
          version: securityOwnMember(securityOwnMember(nodes, id), 'version'),
          connections: reference.connections,
        },
      ])
    ),
    enabled: journey.enabled !== false,
    innerTreeOnly: journey.innerTreeOnly === true,
    transactionalOnly: journey.transactionalOnly === true,
    noSession: journey.noSession === true,
    mustRun: journey.mustRun === true,
    identityResource: securityOwnMember(tree, 'identityResource'),
  });
}

/** The script that a node runs, as its configuration names it; none for a node that is set to run none. */
function scriptNamedBy(configuration: unknown): string | undefined {
  const script = securityOwnText(configuration, 'script');
  if (
    script === NO_SCRIPT ||
    securityOwnMember(configuration, 'useScript') === false ||
    securityOwnMember(configuration, 'useFilterScript') === false
  )
    return undefined;
  return script;
}

/** The digest of the script of each object of a list, by its id. */
function scriptDigests(list: unknown): Map<string, string> {
  if (!Array.isArray(list))
    throw new FrodoError('The answer is not a list of scripts');
  const digests = new Map<string, string>();
  for (const entry of list) {
    const id = securityOwnText(entry, '_id');
    const digest = securityReadHash(securityOwnMember(entry, 'script'));
    if (id !== undefined && digest !== undefined) digests.set(id, digest);
  }
  return digests;
}

/** The journeys that a journey evaluates, itself first, recursively; none when there are more than a record covers. */
function evaluatedBy(
  name: string,
  calleesByName: (name: string) => string[]
): string[] | undefined {
  const found = [name];
  const seen = new Set(found);
  for (let at = 0; at < found.length; at++)
    for (const callee of calleesByName(found[at]))
      if (!seen.has(callee)) {
        if (found.length >= MAX_SECURITY_READ_JOURNEYS) return undefined;
        seen.add(callee);
        found.push(callee);
      }
  return found;
}

/**
 * Give each record the digests of what was read of its journey and of those
 * that it evaluates: `journey:<name>`, `node:<id>` (the whole configuration but
 * its revision and type), `script:<id>` for each script that a node names,
 * `nodeType:<type>` for the script of a Node Designer node type, and
 * `callers:<name>` for the names of the journeys that evaluate the journey
 * itself. No secret of a configuration is part of a digest. The lists of the
 * scripts and the node types are read here; the digests of a record are worked
 * out when its `read` is first asked for.
 *
 * A record has its `read` whole or not at all, so that no later comparison can
 * take what is missing for unchanged: it has none when a node of its journey,
 * or of one that it evaluates, has no digest (the read failed, the limit of
 * reads left none for it, or the answer is not data), and none when it needs a
 * list that cannot be read. Such a list, a refusal included, is not a failure
 * of the source, and a debug line names the read. A script or a node type that
 * its list does not hold has the digest of nothing, so that one that appears
 * later is a change.
 */
async function addReadDigests(
  records: SessionGateRecord[],
  {
    trees,
    journeys,
    known,
    answered,
    readers,
    state,
  }: {
    trees: unknown[];
    journeys: SessionGateJourney[];
    known: Map<string, SessionGateNode>;
    answered: Map<string, unknown>;
    readers: SecurityJourneyReaders;
    state: State;
  }
): Promise<void> {
  // of a journey that is listed twice, the last counts, as in the analysis
  const byName = new Map(journeys.map((journey) => [journey._id, journey]));
  const treeByName = new Map(
    trees.map((tree) => [securityOwnMember(tree, '_id'), tree])
  );
  const callees = new Map<string, string[]>();
  const calleesByName = (name: string): string[] => {
    let found = callees.get(name);
    if (!found)
      callees.set(
        name,
        (found = journeyCallees(byName.get(name), known, byName))
      );
    return found;
  };

  /** The nodes of a journey, those inside its pages included. */
  const nodesOf = (name: string): { id: string; nodeType: string }[] =>
    Object.entries(byName.get(name).nodes ?? {}).flatMap(([id, reference]) => [
      { id, nodeType: reference.nodeType },
      ...(known.get(id)?.nodes ?? []).map((child) => ({
        id: child._id,
        nodeType: child.nodeType,
      })),
    ]);
  // every journey that one of the records evaluates, found at once: a set that is added to while it is walked
  const covered = new Set(records.map((record) => record._id));
  for (const name of covered)
    for (const callee of calleesByName(name)) covered.add(callee);
  // whether a list has to be read at all
  let namesScript = false;
  let designed = false;
  for (const name of covered)
    for (const { id, nodeType } of nodesOf(name)) {
      namesScript ||= scriptNamedBy(answered.get(id)) !== undefined;
      designed ||= nodeType.startsWith(DESIGNER_NODE_TYPE);
    }
  /** The digests of a list, or nothing when it cannot be read: never a failure of the source. */
  const listed = async (
    name: string,
    read: () => Promise<unknown>
  ): Promise<Map<string, string> | undefined> => {
    try {
      return scriptDigests(await read());
    } catch {
      try {
        debugMessage({
          message: `readJourneysSecuritySource: the read of ${name} failed, so the records that need them say nothing of what was read`,
          state,
        });
      } catch {
        // a debug line never fails a read
      }
      return undefined;
    }
  };
  const scripts = namesScript
    ? await listed('the scripts', () => readers.readScripts({ state }))
    : new Map<string, string>();
  const nodeTypes = designed
    ? await listed('the Node Designer node types', () =>
        readers.readCustomNodes({ state })
      )
    : new Map<string, string>();
  /** Whether what was read of a journey cannot be said whole: a node of it was not answered (its read failed, or the limit of reads left none for it), or a list that it needs could not be read. */
  const lacking = new Map<string, boolean>();
  const lacks = (name: string): boolean => {
    let found = lacking.get(name);
    if (found === undefined)
      lacking.set(
        name,
        (found = nodesOf(name).some(
          ({ id, nodeType }) =>
            !answered.has(id) ||
            (!scripts && scriptNamedBy(answered.get(id)) !== undefined) ||
            (!nodeTypes && nodeType.startsWith(DESIGNER_NODE_TYPE))
        ))
      );
    return found;
  };

  const digests = new Map<string, [string, string | undefined][]>();
  /** The digests of one journey alone. */
  const digestsOf = (name: string): [string, string | undefined][] => {
    let found = digests.get(name);
    if (found) return found;
    found = [
      [
        `journey:${name}`,
        journeyDigest(treeByName.get(name), byName.get(name)),
      ],
    ];
    for (const { id, nodeType } of nodesOf(name)) {
      const configuration = answered.get(id);
      found.push([
        `node:${id}`,
        securityReadHash(configuration, {
          without: ['_rev', '_type'],
          configuration: true,
        }),
      ]);
      const script = scriptNamedBy(configuration);
      // only an id that the list holds is written into a key: what else stands in its place is not known to be one
      if (script !== undefined)
        found.push(
          scripts?.has(script)
            ? [`script:${script}`, scripts.get(script)]
            : [`script:${securityReadHash(script)}`, NOT_LISTED]
        );
      // the id of a node type of Node Designer is its name without the prefix, and `-1`
      if (nodeType.startsWith(DESIGNER_NODE_TYPE))
        found.push([
          `nodeType:${nodeType}`,
          nodeTypes?.get(`${nodeType.slice(DESIGNER_NODE_TYPE.length)}-1`) ??
            NOT_LISTED,
        ]);
    }
    digests.set(name, found);
    return found;
  };

  let callers: Map<string, Set<string>> | undefined;
  /** The names of the journeys that evaluate a journey, in order. */
  const callersOf = (name: string): string[] =>
    [
      ...((callers ??= securityJourneyCallers(byName, known)).get(name) ?? []),
    ].sort();
  for (const record of records) {
    const closure = evaluatedBy(record._id, calleesByName);
    // a map with a gap would let a later comparison take what is in the gap for unchanged: then there is no map at all
    if (!closure || closure.some(lacks)) continue;
    securityReadLater(record, () => {
      const entries = closure.flatMap(digestsOf);
      // an answer that is not data has no digest either
      return entries.some(
        ([key, digest]) =>
          digest === undefined &&
          (key.startsWith('node:') || key.startsWith('journey:'))
      )
        ? undefined
        : securityReadMap([
            ...entries,
            [
              `callers:${record._id}`,
              // names can hold an address with a password, which is no part of a digest
              securityReadHash(callersOf(record._id), { configuration: true }),
            ],
          ]);
    });
  }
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
 * not read only leaves a link unproven. After all these, every other node that a
 * journey names is read within what is left of the limit, for its digest only:
 * the analysis does not see it. Then the list of the scripts is read, when a
 * node of a record names a script, and the list of the Node Designer node
 * types, when a node of a record is of one; a list that cannot be read does not
 * fail the source, and the records that need it have no `read`, as have those
 * that hold a node with no digest. Each record says
 * which wires lie on a way to Success that no gate stops (`wires`, `labels`)
 * and a digest of each thing that was read of its journey and of those that it
 * evaluates (`read`), with no secret in any of them.
 * The result is derived: configuration of nodes (scripts, secrets) does not
 * leave this function, only digests of it.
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
 * Readers that have `readNodeUnversioned` and `readNodesByTypeUnversioned` make a read for some
 * subjects without the bulk read of the nodes, which is the costly request of a
 * realm: what the bulk read would hold of the nodes that the read needs is read
 * one by one or in lists by type (see `heldNodesReader`), and the records, the
 * reads of the nodes that it would lack and the limit of those are the ones of
 * the read with it. The read is made with the bulk read after all when that
 * cannot be said: the journeys name more nodes than the limit, or one node under
 * two types, the closure of the subjects widens the read to every gate, a read
 * fails, or a node is found neither as the bulk read reads nor at its version.
 * The list of the journeys and the nodes that were read at their version are not
 * read again then.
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
    innerJourneys,
  }: {
    state: State;
    maxNodeReads?: number;
    scope?: SecurityScope;
    /** With a scope that names subjects: also answer the records of the journeys that they evaluate as inner journeys, and say in each record which those are (see {@link reachedInnerJourneys}), in `nodesUnread` whether a node of the journey was not read, and in `wiringUnread` whether its wiring cannot be read (see {@link hasUnreadWiring}). */
    innerJourneys?: boolean;
  },
  readers: SecurityJourneyReaders = {
    readJourneys: readTrees,
    readNodes: readAllNodes,
    readNode: readOneNode,
    readScripts: readAllScripts,
    readCustomNodes: readNodeTypes,
  }
): Promise<{ records: SessionGateRecord[]; coverage: JourneysReadCoverage }> {
  // a scope that cannot be read is refused before the first request
  const subjects = subjectsOfScope(scope);
  const options = { state, maxNodeReads, subjects, innerJourneys };
  if (
    !subjects ||
    !readers.readNodeUnversioned ||
    !readers.readNodesByTypeUnversioned
  )
    return readRecords(options, readers, false);
  // the list of the journeys, and each node at its version, are read once, also when the bulk read is made after all
  let list: ReturnType<SecurityJourneyReaders['readJourneys']> | undefined;
  const atVersion = new Map<
    string,
    ReturnType<SecurityJourneyReaders['readNode']>
  >();
  const once: SecurityJourneyReaders = {
    ...readers,
    readJourneys: (request) => (list ??= readers.readJourneys(request)),
    readNode: (request) => {
      const { nodeId, nodeType, nodeTypeVersion } = request;
      const key = JSON.stringify([nodeId, nodeType, nodeTypeVersion]);
      let answer = atVersion.get(key);
      if (!answer) atVersion.set(key, (answer = readers.readNode(request)));
      return answer;
    },
  };
  try {
    return await readRecords(options, once, true);
  } catch (error) {
    if (!(error instanceof BulkReadNeeded)) throw error;
    try {
      debugMessage({
        message: `readJourneysSecuritySource: ${error.message}, so the nodes are read at once`,
        state,
      });
    } catch {
      // a debug line never fails a read
    }
    return readRecords(options, once, false);
  }
}

/** The read of {@link readJourneysSecuritySourceWithCoverage}, with the bulk read of the nodes or `oneByOne`; the latter throws `BulkReadNeeded` when it needs the former. */
async function readRecords(
  {
    state,
    maxNodeReads,
    subjects,
    innerJourneys,
  }: {
    state: State;
    maxNodeReads: number;
    subjects: Set<string> | undefined;
    innerJourneys?: boolean;
  },
  readers: SecurityJourneyReaders,
  oneByOne: boolean
): Promise<{ records: SessionGateRecord[]; coverage: JourneysReadCoverage }> {
  let trees: unknown;
  let bulk: unknown;
  try {
    [trees, bulk] = await Promise.all([
      readers.readJourneys({ state }),
      oneByOne ? [] : readers.readNodes({ state }),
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
  // the configurations as they were answered, for their digests: nothing of them leaves this function
  const answered = new Map<string, unknown>();
  const versions = new Map<string, string>();
  for (const node of bulk) {
    const kept = toNode(node);
    if (kept) {
      known.set(kept._id, kept);
      answered.set(kept._id, node);
    }
  }
  for (const tree of trees) {
    for (const [id, reference] of Object.entries(
      asRecord(asRecord(tree)?.nodes) ?? {}
    )) {
      const version = asRecord(reference)?.version;
      if (typeof version === 'string') versions.set(id, version);
    }
  }

  // without the bulk read: what it would hold is read as the plan asks for it
  const readHeld = oneByOne
    ? heldNodesReader({ state, readers, known, answered })
    : undefined;
  /** Make the bulk read after all when what is known says that the read cannot be sure to answer as with it. */
  const stayOneByOne = (): void => {
    if (readHeld && !canReadOneByOne(journeys, known, maxNodeReads))
      throw new BulkReadNeeded(
        'the journeys name more nodes than the limit of reads, or one node under two types'
      );
  };
  stayOneByOne();

  const unreadable = new Set<string>();
  /** How many nodes were read at their version: those that the bulk read does not hold. */
  let readsAtVersion = 0;
  /** How many of the nodes that are not read the full read reads: without the bulk read, a node that is named at the first version and was not asked about is taken to be one that it holds. */
  const skipped = (nodes: NodeToRead[]): number =>
    readHeld
      ? nodes.filter(({ named }) => named !== FIRST_NODE_VERSION).length
      : nodes.length;
  /** Read nodes one by one, a few at a time; a node that cannot be read is noted in `failed`, which makes it opaque when it is `unreadable`, and one that is read is for the analysis unless it is read for its digest only. */
  const readAll = async (
    nodes: NodeToRead[],
    failed: Set<string> = unreadable,
    forAnalysis: boolean = true
  ): Promise<void> => {
    readsAtVersion += nodes.length;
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
        const answer = result.status === 'fulfilled' ? result.value : undefined;
        const { id } = batch[index];
        // a node that is read for its digest only is never projected for the analysis: what it holds cannot fail the read
        const kept = forAnalysis ? toNode(answer) : undefined;
        if ((forAnalysis ? kept?._id : securityOwnText(answer, '_id')) === id) {
          if (kept) known.set(id, kept);
          answered.set(id, answer);
        } else if (readHeld)
          // it was found neither way: the bulk read says whether the realm holds it under another type
          throw new BulkReadNeeded(
            'a node that was not found the way of the bulk read cannot be read at its version'
          );
        else failed.add(id);
      });
    }
  };
  let reads = 0;
  // the gates that a scoped read has planned and not yet read: planned as a read of the whole realm plans them, so that the limit falls where it falls there
  const later: NodeToRead[] = [];
  const planned = new Set<string>();
  // a page that had to be read names more nodes to read: two rounds
  for (let round = 0; round < 2; round++) {
    // what the bulk read holds comes before the plan of what it lacks: of every node that a list of its type answers
    await readHeld?.(() =>
      lackingNodes(journeys, known, versions, planned, () => true).filter(
        (node) => !unreadable.has(node.id) && !isReadById(node)
      )
    );
    // the pages that the lists hold name nodes
    stayOneByOne();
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
  // the pages that were read at their version name nodes too
  stayOneByOne();
  // the nodes whose configuration a scoped read needs: those of the journeys that the subjects evaluate, or all of them
  let inside: Set<string> | undefined;
  /** The journeys that the records are of; every journey without a scope. */
  let answeredFor = subjects;
  if (subjects) {
    const { closure, widened } = scopeOfJourneys(journeys, known, subjects);
    if (innerJourneys) answeredFor = closure;
    // a widened read takes the gates of every journey one by one: the bulk read costs less than that
    if (widened && readHeld)
      throw new BulkReadNeeded('the read is widened to every journey');
    inside = widened ? undefined : nodesOfClosure(journeys, known, closure);
    const wanted = later.filter(({ id }) => !inside || inside.has(id));
    const wantedIds = new Set(wanted.map(({ id }) => id));
    for (const { id } of later) if (!wantedIds.has(id)) unreadable.add(id);
    coverage.closure = closure.size;
    coverage.widened = widened;
    coverage.nodeReadsSkipped = skipped(
      later.filter(({ id }) => !wantedIds.has(id))
    );
    await readHeld?.(() => wanted);
    // without the bulk read the plan has every gate, also those that it holds
    await readAll(wanted.filter(({ id }) => !known.has(id)));
  }
  // a pass only in a realm that sends an email link: the lookups and the collectors decide whether a link is bound to
  // the account. It comes after every other read that a verdict depends on, so that it never takes one from the gates, and a
  // node that it does not read is not opaque: the link of its journey is then not proven, and the journey keeps the verdict
  // it would have
  const asked = new Set<string>();
  if (journeys.some(hasEmailLink)) {
    const lacking = (): NodeToRead[] =>
      lackingNodes(journeys, known, versions, NONE, saysWhoIsAsked).filter(
        ({ id }) => !unreadable.has(id)
      );
    await readHeld?.(() =>
      lacking().filter(({ id }) => !inside || inside.has(id))
    );
    const wanted = lacking();
    const allowed = wanted.slice(0, Math.max(0, maxNodeReads - reads));
    if (allowed.length < wanted.length) coverage.capReached = true;
    reads += allowed.length;
    for (const { id } of allowed) asked.add(id);
    const now = allowed.filter(({ id }) => !inside || inside.has(id));
    coverage.nodeReadsSkipped += skipped(
      allowed.filter((node) => !now.includes(node))
    );
    await readAll(now, new Set());
  }
  // a pass for the Account Lockout, the Patch Object, the Validated Password and the Retry Limit Decision nodes that
  // the lockout, the ungated-action and the lockout-coverage analyses read (see analyzeLockoutUnlock and
  // analyzeAccountChangeUngated of ./UngatedAction, and analyzeLockoutCoverage of ./LockoutCoverage), none of which
  // gate a session: it comes after every other read that a verdict depends on, so that a realm that names thousands
  // of them never starves the gates' own read, and a node that it does not reach is not opaque, only unread, so
  // these checks find nothing of it rather than doubt it
  /** The nodes of that pass that were not read: kept apart from `unreadable`, so that no verdict changes, and told in `nodesUnread`. */
  const extraUnread = new Set<string>();
  {
    const lacking = (): NodeToRead[] =>
      lackingNodes(journeys, known, versions, NONE, needsExtraRead).filter(
        ({ id }) => !unreadable.has(id)
      );
    await readHeld?.(() =>
      lacking().filter(({ id }) => !inside || inside.has(id))
    );
    const wanted = lacking();
    const allowed = wanted.slice(0, Math.max(0, maxNodeReads - reads));
    if (allowed.length < wanted.length) coverage.capReached = true;
    for (const { id } of wanted.slice(allowed.length)) extraUnread.add(id);
    reads += allowed.length;
    for (const { id } of allowed) asked.add(id);
    const now = allowed.filter(({ id }) => !inside || inside.has(id));
    coverage.nodeReadsSkipped += skipped(
      allowed.filter((node) => !now.includes(node))
    );
    await readAll(now, extraUnread);
  }
  // every other node that a journey names is read for its digest only: last, so that it takes no read from a verdict, and
  // never for the analysis, so that no verdict depends on it
  const unasked = (): NodeToRead[] =>
    lackingNodes(journeys, known, versions, asked, () => true).filter(
      ({ id }) => !unreadable.has(id)
    );
  await readHeld?.(() =>
    unasked().filter(({ id }) => !inside || inside.has(id))
  );
  const rest = unasked();
  const others = rest.slice(0, Math.max(0, maxNodeReads - reads));
  const wantedNow = others.filter(({ id }) => !inside || inside.has(id));
  coverage.nodeReadsSkipped += skipped(
    others.filter(({ id }) => inside && !inside.has(id))
  );
  await readAll(wantedNow, new Set(), false);
  coverage.nodeReads = readsAtVersion;
  const snapshot = {
    journeys,
    nodes: [...known.values()],
    unreadable: [...unreadable],
  };
  const gated = analyzeSessionGates(snapshot, { ways: true });
  // three further analyses of the same snapshot, sharing its graph reading (createSecurityJourneyGraph):
  // whether an unconditional account-unlock, or an ungated patch of a password collected on the path, is reachable,
  // and whether a failing credential-check path is unbounded, bounded by a Retry Limit Decision node that no Account
  // Lockout node follows, or bounded by one whose Reject still reaches a top-level Failure (see ./LockoutCoverage)
  const lockoutUnlock = new Map(
    analyzeLockoutUnlock(snapshot).map((record) => [record._id, record])
  );
  const accountChange = new Map(
    analyzeAccountChangeUngated(snapshot).map((record) => [record._id, record])
  );
  const lockoutCoverage = new Map(
    analyzeLockoutCoverage(snapshot).map((record) => [record._id, record])
  );
  const all = gated.map((record) => ({
    ...record,
    ...lockoutUnlock.get(record._id),
    ...accountChange.get(record._id),
    ...lockoutCoverage.get(record._id),
  }));
  const records = answeredFor
    ? all.filter((record) => answeredFor.has(record._id))
    : all;
  if (innerJourneys) {
    const byName = new Map(journeys.map((journey) => [journey._id, journey]));
    // the analysis reads a copy that drops what it cannot use: what was dropped is told of the answer itself
    const answers = new Map(
      (trees as unknown[]).map((tree) => [securityOwnMember(tree, '_id'), tree])
    );
    for (const record of records) {
      const journey = byName.get(record._id);
      Object.assign(record, reachedInnerJourneys(journey, known, byName), {
        nodesUnread: Object.keys(journey?.nodes ?? {}).some(
          (id) => unreadable.has(id) || extraUnread.has(id)
        ),
        wiringUnread: hasUnreadWiring(answers.get(record._id)),
      });
    }
  }
  await addReadDigests(records, {
    trees,
    journeys,
    known,
    answered,
    readers,
    state,
  });
  return { records, coverage };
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
    innerJourneys?: boolean;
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
