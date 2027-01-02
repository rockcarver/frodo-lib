import { boundedSecurityText } from '../Safety';
import {
  ACCOUNT_LOCKOUT_NODE_TYPE,
  createSecurityJourneyGraph,
  FAILURE_NODE_ID,
  PASSWORD_GATE_NODE_TYPES,
  RETRY_LIMIT_DECISION_NODE_TYPE,
  SESSION_GATE_LIMITS,
  SUCCESS_NODE_ID,
  type SecurityJourneyGraph,
  type SessionGateLimits,
  type SessionGateNodeReference,
  type SessionGateOptions,
  type SessionGateSnapshot,
} from './Analysis';
import { classifyNodeType } from './NodeClassification';
import { isUnlockAction } from './UngatedAction';

/**
 * What the analysis found of one journey for the three lockout-coverage
 * checks: `journey.lockout-unbounded-guessing`, `journey.lockout-not-enforced`
 * and `journey.lockout-realm-fallback-diluted`. All three read the same walk
 * of a journey's own credential-check nodes, never an inner journey's.
 */
export interface LockoutCoverageRecord {
  _id: string;
  /**
   * A failing outcome of a node that checks a password or another
   * directory-held credential (see `PASSWORD_GATE_NODE_TYPES`) loops back,
   * with no proven edge in between, to that node or to an earlier node of the
   * same walk, and no Retry Limit Decision node stands anywhere on that loop:
   * nothing ever counts the wrong attempts. See `journey.lockout-unbounded-guessing`.
   */
  lockoutUnbounded: boolean;
  /** The loop rests on a node the analysis could not read or classify, so it is not shown as definite. */
  lockoutUnboundedDoubt: boolean;
  /** The path from the credential node's failing outcome to the node it revisits; empty when nothing was found. */
  lockoutUnboundedPath: string[];
  /**
   * A Retry Limit Decision node bounds a failing path (so `lockoutUnbounded`
   * does not hold of it), and no node that the walk from its own Reject-like
   * outcome reaches is an Account Lockout node configured to lock the
   * account: the node only shapes the journey's own flow, and nothing of the
   * journey's own locks anyone out. See `journey.lockout-not-enforced`.
   */
  lockoutRetryWithoutLock: boolean;
  /** The walk past the Retry Limit Decision node's own outcome rests on a node the analysis could not read or classify, or could not tell the node's own outcomes apart, so it is not shown as definite. */
  lockoutRetryWithoutLockDoubt: boolean;
  /** The path from the credential node's failing outcome to the Retry Limit Decision node; empty when nothing was found. */
  lockoutRetryWithoutLockPath: string[];
  /**
   * A Retry Limit Decision node bounds a failing path, and the walk from its
   * own Reject-like outcome reaches a top-level Failure (with or without an
   * Account Lockout node of the journey's own on the way): a realm's own
   * failure counter, if one counts this journey's failures at all, advances
   * once for the whole run that reaches this node's Reject, never once per
   * wrong credential, so whatever threshold the realm is configured with is
   * diluted by the node's own `retryLimit` plus one. See
   * `journey.lockout-realm-fallback-diluted`.
   */
  lockoutRealmDiluted: boolean;
  /** As the other `*Doubt` flags: the walk rests on a node the analysis could not read, classify or tell the node's own outcomes apart on. */
  lockoutRealmDilutedDoubt: boolean;
  /** The path from the credential node's failing outcome to the top-level Failure; empty when nothing was found. */
  lockoutRealmDilutedPath: string[];
  /**
   * The Retry Limit Decision node's own `retryLimit`, read from its
   * configuration, when `lockoutRealmDiluted` is true and it could be read:
   * the journey's effective realm-backed threshold, where a realm counts
   * this journey's failures at all, is the realm's own configured count times
   * this number plus one. Absent when `lockoutRealmDiluted` is false or the
   * node's configuration could not be read.
   */
  lockoutRetryLimit?: number;
}

/** A reference to a node, by id, as a journey's own graph holds it: never an inner journey's. */
type References = ReadonlyMap<string, SessionGateNodeReference>;

/** A name, type or outcome of a path: masked first, then cut, so that a cut never exposes the start of a secret. */
function boundedStepLabel(
  reference: SessionGateNodeReference,
  outcome: string,
  limits: Pick<SessionGateLimits, 'maxTextLength'>
): string {
  const text = (value: unknown): string =>
    boundedSecurityText(String(value ?? '')).slice(0, limits.maxTextLength);
  return `${text(reference.displayName)}[${text(reference.nodeType)}]${text(outcome)}`;
}

/** A path, bounded: a longer one is cut in the middle and says so. */
function boundedPath(
  labels: string[],
  limits: Pick<SessionGateLimits, 'maxPathSteps'>
): string[] {
  if (labels.length <= limits.maxPathSteps) return labels;
  const tail = Math.floor((limits.maxPathSteps - 1) / 2);
  const head = limits.maxPathSteps - 1 - tail;
  return [
    ...labels.slice(0, head),
    `[${labels.length - head - tail} steps not shown]`,
    ...labels.slice(labels.length - tail),
  ];
}

/** The outgoing edges of a node that a failing path may still follow: every outcome whose edge is not a gate's pass or condition outcome, in the order the node's own outcomes sort by name. */
function failingEdgesOf(
  id: string,
  graph: SecurityJourneyGraph,
  references: References
): [outcome: string, target: string][] {
  const reference = references.get(id);
  if (!reference) return [];
  const connections = reference.connections ?? {};
  const edges: [string, string][] = [];
  for (const outcome of Object.keys(connections).sort()) {
    const target = connections[outcome];
    if (typeof target !== 'string') continue;
    const edge = graph.edgeClass(id, reference, outcome);
    if (edge === 'pass' || edge === 'cond') continue;
    edges.push([outcome, target]);
  }
  return edges;
}

/** One frame of the depth-first walk of {@link searchFailingEdge}: the nodes currently between the credential node and this one are exactly the frames still on the stack. */
interface SearchFrame {
  id: string;
  reference: SessionGateNodeReference;
  doubt: boolean;
  label: string;
  edges: [outcome: string, target: string][];
  next: number;
}

/** What {@link searchFailingEdge} found of one failing edge of a credential node. */
type FailingEdgeSearch =
  | { kind: 'cycle'; doubt: boolean; path: string[] }
  | {
      kind: 'retryLimit';
      id: string;
      reference: SessionGateNodeReference;
      doubt: boolean;
      path: string[];
    }
  | { kind: 'none' };

/**
 * Walk forward from a failing edge of a credential node (never through an
 * edge that proves the requester), looking for whichever comes first: a
 * revisit of the credential node itself or of an earlier node of this same
 * walk (a loop that nothing bounds, since nothing that resembles a counter
 * was seen before it closed), or a Retry Limit Decision node (which bounds
 * whatever loop its own `Retry` outcome makes, so the search stops there
 * rather than following it around). A revisit is judged against the nodes
 * currently on this walk's own path only (a depth-first walk that forgets a
 * node once it backtracks past it), never against a node that another,
 * unrelated branch happened to reach first: two branches that both reach the
 * same node are not, by themselves, a loop. Reaching Success or Failure ends
 * that branch with nothing found: Success is a different check's concern
 * (a bypass), and a failing edge that reaches Failure with no loop and no
 * Retry Limit Decision node has no lockout of its own at all, which is the
 * separate, simpler gap that `journey.lockout-none` (not built here) would
 * name.
 *
 * @internal
 */
function searchFailingEdge(
  creditId: string,
  startId: string,
  startLabel: string,
  graph: SecurityJourneyGraph,
  references: References,
  limits: Pick<
    SessionGateLimits,
    'maxStates' | 'maxTextLength' | 'maxPathSteps'
  >
): FailingEdgeSearch {
  if (startId === SUCCESS_NODE_ID || startId === FAILURE_NODE_ID)
    return { kind: 'none' };
  const onStack = new Set<string>([creditId]);
  if (onStack.has(startId))
    return { kind: 'cycle', doubt: false, path: [startLabel] };
  const startReference = references.get(startId);
  // the target of the edge names no node of this journey's own graph: nothing to walk, and never a loop or a Retry
  // Limit Decision node of this journey
  if (!startReference) return { kind: 'none' };
  const startMembers = graph.membersOf(startId, startReference);
  const startDoubt = startMembers.some(
    ({ row }) => row.nodeClass === 'opaque' || row.nodeClass === 'gate-suspend'
  );
  const stack: SearchFrame[] = [
    {
      id: startId,
      reference: startReference,
      doubt: startDoubt,
      label: startLabel,
      edges: failingEdgesOf(startId, graph, references),
      next: 0,
    },
  ];
  onStack.add(startId);
  let states = 0;
  while (stack.length) {
    const top = stack[stack.length - 1];
    if (top.reference.nodeType === RETRY_LIMIT_DECISION_NODE_TYPE)
      return {
        kind: 'retryLimit',
        id: top.id,
        reference: top.reference,
        doubt: top.doubt,
        path: boundedPath(
          stack.map((frame) => frame.label),
          limits
        ),
      };
    if (top.next >= top.edges.length) {
      onStack.delete(top.id);
      stack.pop();
      continue;
    }
    const [outcome, target] = top.edges[top.next++];
    if (target === SUCCESS_NODE_ID) continue;
    if (target === FAILURE_NODE_ID) continue;
    if (++states > limits.maxStates) return { kind: 'none' };
    if (onStack.has(target))
      return {
        kind: 'cycle',
        doubt: top.doubt,
        path: boundedPath(
          [
            ...stack.map((frame) => frame.label),
            boundedStepLabel(top.reference, outcome, limits),
          ],
          limits
        ),
      };
    const targetReference = references.get(target);
    // an edge to a node this journey's own graph does not name: followed no further, but it still ends this branch
    // without a loop or a Retry Limit Decision node, exactly as reaching Failure does
    if (!targetReference) continue;
    const members = graph.membersOf(target, targetReference);
    const doubt =
      top.doubt ||
      members.some(
        ({ row }) =>
          row.nodeClass === 'opaque' || row.nodeClass === 'gate-suspend'
      );
    stack.push({
      id: target,
      reference: targetReference,
      doubt,
      label: boundedStepLabel(top.reference, outcome, limits),
      edges: failingEdgesOf(target, graph, references),
      next: 0,
    });
    onStack.add(target);
  }
  return { kind: 'none' };
}

/** What {@link walkRetryLimitOutcome} found of the walk past a Retry Limit Decision node's own Reject-like outcome. */
interface RetryLimitOutcomeWalk {
  reachesLock: boolean;
  reachesFailure: boolean;
  doubt: boolean;
}

/**
 * Walk forward from a Retry Limit Decision node's own outcome (or outcomes)
 * that are not its documented `Retry` outcome, looking for an Account Lockout
 * node configured to lock the account, and for the top-level Failure node.
 * Never an edge that proves the requester. The node's two documented
 * outcomes are `Retry` (loops back into the loop that the node itself
 * bounds, so it is never followed: bounding that loop is exactly what
 * finding this node already established) and `Reject` (the loop's bound is
 * reached); a node whose outcomes cannot be told apart by name walks from
 * every outcome that is not named `Retry`, which is conservative for
 * `reachesLock` and `reachesFailure` (an extra branch can only add a finding,
 * never remove one) and is marked a doubt. Bounded by a plain, global set of
 * visited nodes: unlike {@link searchFailingEdge}, a node reached twice by two
 * different branches here is not itself a finding, so there is nothing to
 * lose by never revisiting it.
 *
 * @internal
 */
function walkRetryLimitOutcome(
  retryId: string,
  reference: SessionGateNodeReference,
  graph: SecurityJourneyGraph,
  references: References,
  limits: Pick<SessionGateLimits, 'maxStates'>
): RetryLimitOutcomeWalk {
  const connections = reference.connections ?? {};
  const outcomes = Object.keys(connections).sort();
  const isRetryOutcome = (outcome: string): boolean =>
    graph.outcomeNames(retryId, outcome).some((name) => name.includes('retry'));
  const retryNamed = outcomes.filter(isRetryOutcome);
  const candidates = outcomes.filter((outcome) => !isRetryOutcome(outcome));
  const starting = (candidates.length ? candidates : outcomes)
    .map((outcome) => connections[outcome])
    .filter((target): target is string => typeof target === 'string');

  let reachesLock = false;
  let reachesFailure = false;
  // confident only when exactly one outcome is named `Retry` (or a name that contains it) and at least one other,
  // differently-named outcome remains as the Reject candidate; anything else (no outcome named `Retry` at all, more
  // than one that is, or no other outcome beside it) is walked conservatively (an extra branch can only add a
  // finding, never remove one) but marked a doubt, never shown as definite
  let doubt = !(retryNamed.length === 1 && candidates.length >= 1);
  const seen = new Set<string>([retryId, ...starting]);
  const queue: string[] = [...starting];
  let states = 0;
  while (queue.length) {
    const id = queue.shift() as string;
    if (id === SUCCESS_NODE_ID) continue;
    if (id === FAILURE_NODE_ID) {
      reachesFailure = true;
      continue;
    }
    if (++states > limits.maxStates) {
      doubt = true;
      break;
    }
    const nodeReference = references.get(id);
    if (!nodeReference) continue;
    if (nodeReference.nodeType === ACCOUNT_LOCKOUT_NODE_TYPE) {
      const config = graph.configs.get(id);
      if (config === undefined) doubt = true;
      else if (!isUnlockAction(config)) reachesLock = true;
    }
    const members = graph.membersOf(id, nodeReference);
    if (
      members.some(
        ({ row }) =>
          row.nodeClass === 'opaque' || row.nodeClass === 'gate-suspend'
      )
    )
      doubt = true;
    // failingEdgesOf already excludes a gate's pass and condition outcomes, so every edge it lists here is one that a
    // requester can still be on after a wrong credential: the requester is never proven beyond this node either
    for (const [, target] of failingEdgesOf(id, graph, references)) {
      if (seen.has(target)) continue;
      seen.add(target);
      queue.push(target);
    }
  }
  return { reachesLock, reachesFailure, doubt };
}

/**
 * Decide, for every journey of a realm, whether a failing outcome of one of
 * its own credential-check nodes (never an inner journey's) loops with
 * nothing that bounds it, whether a Retry Limit Decision node that does
 * bound such a loop is ever paired with an Account Lockout node of the
 * journey's own, and whether such a node's own loop still reaches a
 * top-level Failure (the shape that dilutes whatever a realm's own lockout
 * setting counts). Pure, and shares its graph reading with
 * {@link analyzeSessionGates} through {@link createSecurityJourneyGraph}.
 *
 * Every credential node of the journey's own graph (the children of a page
 * included) is walked from each of its own failing outcomes; a journey's
 * record is the union of what every such walk found, never only the first.
 * Never follows an inner journey: a journey that only ever loops back to a
 * wrapping Inner Tree Evaluator node, rather than to one of its own
 * credential nodes, is not named by this analysis (see the module's own
 * `LockoutCoverage.ts` for why, and `journey.lockout-unbounded-guessing`'s
 * own explanation).
 *
 * @param snapshot - The journeys and the node configurations that were read.
 * @param options - The classification and limits to use; the defaults for a scan.
 * @returns One record per journey, sorted by name.
 */
export function analyzeLockoutCoverage(
  snapshot: SessionGateSnapshot,
  options: SessionGateOptions = {}
): LockoutCoverageRecord[] {
  const classify = options.classify ?? classifyNodeType;
  const limits: SessionGateLimits = {
    ...SESSION_GATE_LIMITS,
    ...options.limits,
  };
  const graph = createSecurityJourneyGraph(snapshot, classify, limits);
  return [...graph.journeys.keys()].sort().map((name) => {
    const record: LockoutCoverageRecord = {
      _id: name,
      lockoutUnbounded: false,
      lockoutUnboundedDoubt: false,
      lockoutUnboundedPath: [],
      lockoutRetryWithoutLock: false,
      lockoutRetryWithoutLockDoubt: false,
      lockoutRetryWithoutLockPath: [],
      lockoutRealmDiluted: false,
      lockoutRealmDilutedDoubt: false,
      lockoutRealmDilutedPath: [],
    };
    const journey = graph.journeys.get(name);
    const references: References = new Map(
      Object.entries(journey?.nodes ?? {})
    );
    // too large to walk with the bounds this analysis keeps: never claimed, so that a huge journey cannot be turned
    // into a false critical finding by a search that only covered a part of it
    if (!journey || references.size > limits.maxNodes) return record;

    let unbounded: { doubt: boolean; path: string[] } | undefined;
    let retryWithoutLock: { doubt: boolean; path: string[] } | undefined;
    let realmDiluted:
      | { doubt: boolean; path: string[]; retryLimit: number | undefined }
      | undefined;

    for (const creditId of [...references.keys()].sort()) {
      const creditReference = references.get(creditId);
      if (
        !creditReference ||
        !PASSWORD_GATE_NODE_TYPES.has(creditReference.nodeType)
      )
        continue;
      for (const [outcome, target] of failingEdgesOf(
        creditId,
        graph,
        references
      )) {
        const label = boundedStepLabel(creditReference, outcome, limits);
        const found = searchFailingEdge(
          creditId,
          target,
          label,
          graph,
          references,
          limits
        );
        if (found.kind === 'cycle') {
          if (!unbounded || (unbounded.doubt && !found.doubt))
            unbounded = { doubt: found.doubt, path: found.path };
        } else if (found.kind === 'retryLimit') {
          const walked = walkRetryLimitOutcome(
            found.id,
            found.reference,
            graph,
            references,
            limits
          );
          const doubt = found.doubt || walked.doubt;
          if (!walked.reachesLock) {
            if (!retryWithoutLock || (retryWithoutLock.doubt && !doubt))
              retryWithoutLock = { doubt, path: found.path };
          }
          if (walked.reachesFailure) {
            if (!realmDiluted || (realmDiluted.doubt && !doubt))
              realmDiluted = {
                doubt,
                path: found.path,
                retryLimit: graph.configs.get(found.id)?.retryLimit,
              };
          }
        }
      }
    }

    if (unbounded) {
      record.lockoutUnbounded = true;
      record.lockoutUnboundedDoubt = unbounded.doubt;
      record.lockoutUnboundedPath = unbounded.path;
    }
    if (retryWithoutLock) {
      record.lockoutRetryWithoutLock = true;
      record.lockoutRetryWithoutLockDoubt = retryWithoutLock.doubt;
      record.lockoutRetryWithoutLockPath = retryWithoutLock.path;
    }
    if (realmDiluted) {
      record.lockoutRealmDiluted = true;
      record.lockoutRealmDilutedDoubt = realmDiluted.doubt;
      record.lockoutRealmDilutedPath = realmDiluted.path;
      if (realmDiluted.retryLimit !== undefined)
        record.lockoutRetryLimit = realmDiluted.retryLimit;
    }
    return record;
  });
}
