import { boundedSecurityText } from '../Safety';
import {
  ACCOUNT_LOCKOUT_NODE_TYPE,
  createSecurityJourneyGraph,
  FAILURE_NODE_ID,
  PASSWORD_GATE_NODE_TYPES,
  RETRY_LIMIT_DECISION_NODE_TYPE,
  SESSION_GATE_LIMITS,
  SUCCESS_NODE_ID,
  type Member,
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
   * with no proven edge in between, to that node itself, and nothing on the
   * way there reads as a Retry Limit Decision node or an Account Lockout
   * node that the analysis could read as a lock: nothing ever bounds the
   * wrong attempts. See `journey.lockout-unbounded-guessing`.
   */
  lockoutUnbounded: boolean;
  /** The loop rests on a node the analysis could not read or classify, an inner journey it cannot see into, or a search that the realm's own size cut short: not shown as definite. */
  lockoutUnboundedDoubt: boolean;
  /** The path from the credential node's failing outcome to the node it revisits; empty when nothing was found. */
  lockoutUnboundedPath: string[];
  /**
   * A Retry Limit Decision node bounds a failing path (so `lockoutUnbounded`
   * does not hold of it), and either nothing that the walk from its own
   * Reject-like outcome reaches is an Account Lockout node configured to
   * lock the account, or one is reached but the Retry Limit Decision node's
   * own configuration does not save its count to the user (so the count
   * starts over on every fresh run of the journey, and a requester who
   * restarts after every single failing attempt never reaches `Reject` at
   * all): either way, the node does not, in practice, lock anyone out. See
   * `journey.lockout-not-enforced`.
   */
  lockoutRetryWithoutLock: boolean;
  /** The walk past the Retry Limit Decision node's own outcome rests on a node the analysis could not read or classify, could not tell the node's own outcomes apart on, or an inner journey it cannot see into: not shown as definite. */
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
  /** As the other `*Doubt` flags: the walk rests on a node the analysis could not read, classify or tell the node's own outcomes apart on, or an inner journey it cannot see into. */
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

/**
 * Whether a member's own row is a reason not to trust what a walk saw past
 * it: a node the table cannot classify or could not read (`opaque`), a
 * look-up whose own answer decides the edge rather than the wire
 * (`gate-suspend`), or a node that delegates to another journey this
 * analysis never follows into (`delegating`, an Inner Tree Evaluator): its
 * own hidden logic could do anything, including something that would change
 * the verdict, and nothing past it can be shown as definite.
 */
const rowIsDoubtful = (member: Member): boolean =>
  member.row.nodeClass === 'opaque' ||
  member.row.nodeClass === 'gate-suspend' ||
  member.row.nodeClass === 'delegating';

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

/**
 * Whether a credential node's own outcome means the account was already
 * locked before this attempt (the platform's own `LOCKED` outcome of, for
 * example, an Identity Store Decision node), not a wrong credential: walking
 * from it to look for an unbounded guessing loop would name a path that is
 * not guessing at all, since the lock already happened. Matched by name, the
 * same way the node's `Retry` outcome is (`isRetryOutcome` of
 * {@link walkRetryLimitOutcome}): conservative in the same direction, since a
 * path that is skipped here is one this analysis never claims a finding
 * from.
 */
function isLockedOutcome(
  id: string,
  outcome: string,
  graph: SecurityJourneyGraph
): boolean {
  return graph
    .outcomeNames(id, outcome)
    .some((name) => name.includes('locked'));
}

/** What a reachable node of {@link searchFailingEdge}'s walk was first reached by: for reconstructing the evidence path, never for anything that decides a finding. */
interface Visit {
  parent: string | null;
  label: string;
  /** Whether a doubtful node (see {@link rowIsDoubtful}) sits anywhere on the way here, the credential node itself included. */
  doubt: boolean;
}

/** What {@link searchFailingEdge} found of one failing edge of a credential node. */
interface FailingEdgeResult {
  /** The first-found, or the least doubtful, path that closes back on the credential node itself; absent when none was found. */
  loop?: { doubt: boolean; path: string[] };
  /** Every Retry Limit Decision node the walk reaches without passing another stopping node first (there can be more than one, where the graph branches before either is reached). */
  retryLimits: {
    id: string;
    reference: SessionGateNodeReference;
    doubt: boolean;
    path: string[];
  }[];
}

/**
 * Walk forward from a failing edge of a credential node (never through an
 * edge that proves the requester), visiting every node this reaches at most
 * once (classifying a node, and so deciding whether the walk stops there,
 * never depends on how the walk reached it, so nothing is lost by not
 * revisiting one), and collecting every way the walk is bounded or is not:
 *
 * - A revisit of the credential node itself, by a path that passes no
 *   stopping node first, is a loop that nothing bounds: `loop`.
 * - A Retry Limit Decision node bounds whatever loop its own `Retry`
 *   outcome would otherwise make, so the walk never follows past it; every
 *   one the walk reaches this way is collected in `retryLimits`, not only
 *   the first, since two branches of the same failing edge can each reach a
 *   different one (or one can loop while the other does not).
 * - An Account Lockout node that the analysis can read as a lock (not an
 *   unlock) bounds the walk the same way: the account is already locked
 *   before the loop could close, so the walk never follows past it either.
 *   One the analysis could not read is not a stop: the walk still does not
 *   know whether it locks, so it walks on, and the doubt that a node's own
 *   configuration could not be read already carries along the path that
 *   follows it (see `rowIsDoubtful`).
 * - Reaching the platform's own Success or Failure ends that branch with
 *   nothing found: Success is a different check's concern (a bypass), and a
 *   branch that reaches Failure with no loop and no Retry Limit Decision
 *   node has no lockout of its own at all, which is the separate, simpler
 *   gap that `journey.lockout-none` (not built here) would name.
 *
 * Bounded by `limits.maxStates`: once the walk would visit more nodes than
 * that, it stops there rather than growing without bound, and — since a
 * walk that stopped early cannot show there is no loop past where it
 * stopped — reports a doubt rather than nothing, unless a loop was already
 * found before it stopped.
 *
 * @internal
 */
function searchFailingEdge(
  creditId: string,
  startId: string,
  startLabel: string,
  creditDoubt: boolean,
  graph: SecurityJourneyGraph,
  references: References,
  limits: Pick<
    SessionGateLimits,
    'maxStates' | 'maxTextLength' | 'maxPathSteps'
  >
): FailingEdgeResult {
  const retryLimits: FailingEdgeResult['retryLimits'] = [];
  if (startId === SUCCESS_NODE_ID || startId === FAILURE_NODE_ID)
    return { retryLimits };

  const visited = new Map<string, Visit>();
  const reconstruct = (id: string): string[] => {
    const labels: string[] = [];
    let cursor: string | null = id;
    while (cursor !== null) {
      const visit: Visit | undefined = visited.get(cursor);
      if (!visit) break;
      labels.unshift(visit.label);
      cursor = visit.parent;
    }
    return boundedPath(labels, limits);
  };

  visited.set(startId, { parent: null, label: startLabel, doubt: creditDoubt });
  const queue: string[] = [startId];
  let loop: { doubt: boolean; path: string[] } | undefined;
  let capped = false;

  while (queue.length) {
    const id = queue.shift() as string;
    const visit = visited.get(id) as Visit;

    if (id === creditId) {
      if (!loop || (loop.doubt && !visit.doubt))
        loop = { doubt: visit.doubt, path: reconstruct(id) };
      continue;
    }

    const reference = references.get(id);
    // an edge to a node this journey's own graph does not name: followed no further, but it still ends this branch
    // without a loop or a Retry Limit Decision node, exactly as reaching Failure does
    if (!reference) continue;

    const members = graph.membersOf(id, reference);
    let doubt = visit.doubt || members.some(rowIsDoubtful);

    if (reference.nodeType === RETRY_LIMIT_DECISION_NODE_TYPE) {
      retryLimits.push({ id, reference, doubt, path: reconstruct(id) });
      continue;
    }

    if (reference.nodeType === ACCOUNT_LOCKOUT_NODE_TYPE) {
      const config = graph.configs.get(id);
      if (config === undefined)
        // cannot tell whether this would have bounded the walk: the walk goes on (conservative for `loop`, never
        // fewer findings), but nothing past it can be shown as definite
        doubt = true;
      // a lock the analysis could read as a lock bounds this branch: never walked past. An unlock does not bound
      // anything by itself
      else if (!isUnlockAction(config)) continue;
    }

    for (const [outcome, target] of failingEdgesOf(id, graph, references)) {
      if (target === SUCCESS_NODE_ID || target === FAILURE_NODE_ID) continue;
      // already reached, by this or an earlier branch: a node's own classification does not depend on how the walk
      // got to it, so nothing is lost by not walking it a second time
      if (visited.has(target)) continue;
      if (visited.size >= limits.maxStates) {
        capped = true;
        continue;
      }
      visited.set(target, {
        parent: id,
        label: boundedStepLabel(reference, outcome, limits),
        doubt,
      });
      queue.push(target);
    }
  }

  // the walk stopped before it could show there is no loop past where it stopped: a doubt, never a silent "none",
  // unless a loop confident enough to show was already found
  if (!loop && capped) loop = { doubt: true, path: reconstruct(startId) };
  return { loop, retryLimits };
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
 * Never an edge that proves the requester, and never into an inner journey's
 * own nodes (an Inner Tree Evaluator node reached by the walk is a doubt, see
 * `rowIsDoubtful`, and the walk still follows its own outcomes within this
 * journey's graph, since those name what this journey does next, not a node
 * inside the inner one). The node's two documented outcomes are `Retry`
 * (loops back into the loop that the node itself bounds, so it is never
 * followed: bounding that loop is exactly what finding this node already
 * established) and `Reject` (the loop's bound is reached); a node whose
 * outcomes cannot be told apart by name walks from every outcome that is not
 * named `Retry`, which is conservative for `reachesLock` and `reachesFailure`
 * (an extra branch can only add a finding, never remove one) and is marked a
 * doubt. Bounded by a plain, global set of visited nodes: unlike
 * {@link searchFailingEdge}, a node reached twice by two different branches
 * here is not itself a finding, so there is nothing to lose by never
 * revisiting it.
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
    if (members.some(rowIsDoubtful)) doubt = true;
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
 * journey's own that the node's own configuration keeps effective across a
 * fresh run, and whether such a node's own loop still reaches a top-level
 * Failure (the shape that dilutes whatever a realm's own lockout setting
 * counts). Pure, and shares its graph reading with
 * {@link analyzeSessionGates} through {@link createSecurityJourneyGraph}.
 *
 * Every credential node of the journey's own graph (the children of a page
 * included) is walked from each of its own failing outcomes, other than one
 * named like the platform's own `LOCKED` outcome (see `isLockedOutcome`): a
 * journey's record is the union of what every such walk found, never only
 * the first, since a single failing edge can branch into more than one of
 * the three shapes at once (a choice node ahead of it, for example, with one
 * branch that loops unbounded and another that reaches a Retry Limit
 * Decision node). Never follows an inner journey: a journey that only ever
 * loops back to a wrapping Inner Tree Evaluator node, rather than to one of
 * its own credential nodes, is not named by this analysis (see the module's
 * own `LockoutCoverage.ts` for why, and `journey.lockout-unbounded-guessing`'s
 * own explanation); an Inner Tree Evaluator node that the walk reaches while
 * still inside the journey's own graph is a doubt, never a silent pass,
 * since its own hidden logic could lock, retry-limit or do nothing at all.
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
      // an unreadable or otherwise doubtful credential node is itself a reason to doubt anything the walk from it finds
      const creditDoubt = graph
        .membersOf(creditId, creditReference)
        .some(rowIsDoubtful);
      for (const [outcome, target] of failingEdgesOf(
        creditId,
        graph,
        references
      )) {
        // the account is already locked on this outcome, not a wrong credential: never a guessing loop
        if (isLockedOutcome(creditId, outcome, graph)) continue;
        const label = boundedStepLabel(creditReference, outcome, limits);
        const found = searchFailingEdge(
          creditId,
          target,
          label,
          creditDoubt,
          graph,
          references,
          limits
        );
        if (found.loop) {
          if (!unbounded || (unbounded.doubt && !found.loop.doubt))
            unbounded = { doubt: found.loop.doubt, path: found.loop.path };
        }
        for (const retry of found.retryLimits) {
          const walked = walkRetryLimitOutcome(
            retry.id,
            retry.reference,
            graph,
            references,
            limits
          );
          const retryConfig = graph.configs.get(retry.id);
          // a lock that the node's own configuration does not keep effective across a fresh run of the journey is
          // not, in practice, reached by a requester who restarts after every single failing attempt: see
          // journey.lockout-not-enforced's own explanation, and SessionGateNode's incrementUserAttributeOnFailure
          const enforced =
            walked.reachesLock &&
            retryConfig?.incrementUserAttributeOnFailure === true;
          const doubt = retry.doubt || walked.doubt;
          if (!enforced) {
            if (!retryWithoutLock || (retryWithoutLock.doubt && !doubt))
              retryWithoutLock = { doubt, path: retry.path };
          }
          if (walked.reachesFailure) {
            if (!realmDiluted || (realmDiluted.doubt && !doubt))
              realmDiluted = {
                doubt,
                path: retry.path,
                retryLimit: retryConfig?.retryLimit,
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
