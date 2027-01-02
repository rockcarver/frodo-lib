import {
  boundedSecurityText,
  securityOwnBoolean,
  securityOwnText,
} from '../Safety';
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
   * Which of the two shapes `lockoutRetryWithoutLock` names applies: `true`
   * when the walk from the Retry Limit Decision node's own Reject-like
   * outcome did reach an Account Lockout node configured to lock the account
   * (the node IS paired with a lock; it is the node's own "Save Retry Limit
   * to User" setting, read as literally `false`, that keeps that lock from
   * being reached in practice), `false` when the walk never reached such a
   * node at all (no lock is paired with it, whatever the save setting is).
   * Meaningless, and left at its default, when `lockoutRetryWithoutLock` is
   * false.
   */
  lockoutRetryWithoutLockReachesLock: boolean;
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

/**
 * Outcomes of a credential-check node, by the node's own type, that the
 * platform's own documentation names as never having compared a credential
 * against the store at all: the node reached a different decision first (the
 * account's own state, or input that was never there to compare), so walking
 * from such an outcome to look for an unbounded guessing loop would name a
 * path that is not guessing, the same reasoning {@link isLockedOutcome} already
 * applies to a `LOCKED` outcome. Listed per node type and matched by the
 * node's own documented outcome name (case-insensitive, the same way
 * {@link isLockedOutcome} and `isRetryOutcome` of {@link walkRetryLimitOutcome}
 * match), never a blanket substring: a substring broad enough to catch these
 * could just as easily swallow a real wrong-credential outcome that happens to
 * share a word with one of them. Data, not exhaustive: a node type this table
 * does not name keeps every one of its failing outcomes in the walk, exactly
 * as before; conservative in the same direction as the rest of this module,
 * since a name left out here is never fewer findings, only possibly one that a
 * later pass could narrow.
 */
const NON_CREDENTIAL_OUTCOMES: ReadonlyMap<
  string,
  ReadonlySet<string>
> = new Map([
  // "the username or password isn't present in state, or the password is empty": no guess was made (Ping's own docs)
  ['PassthroughAuthenticationNode', new Set(['missinginput'])],
  // the account's own state stopped the node before it could compare anything; the node's documented `True` (pass)
  // and `Password Expired`/`Cancelled` (condition) outcomes are handled elsewhere, see NodeClassification's own row
  ['ADDecisionNode', new Set(['account disabled', 'account expired'])],
]);

/** Whether a credential node's own outcome means no credential was ever compared against the store: either the platform's own `LOCKED` outcome (see {@link isLockedOutcome}) or one of {@link NON_CREDENTIAL_OUTCOMES} for this node's own type. Walking from either to look for an unbounded guessing loop would name a path that never guessed anything. */
function isNonGuessOutcome(
  id: string,
  outcome: string,
  nodeType: string,
  graph: SecurityJourneyGraph
): boolean {
  if (isLockedOutcome(id, outcome, graph)) return true;
  const names = NON_CREDENTIAL_OUTCOMES.get(nodeType);
  if (!names) return false;
  return graph.outcomeNames(id, outcome).some((name) => names.has(name));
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
 * edge that proves the requester), classifying every node this reaches, and
 * collecting every way the walk is bounded or is not. Doubt is path-dependent
 * (a node reached by two different paths can carry a different doubt on
 * each), so a node already visited is reopened, rather than left alone,
 * whenever a new arrival carries a strictly less doubtful path than the one
 * it was first reached by (never the reverse: an equally or more doubtful
 * re-arrival changes nothing, and a node's own classification never depends
 * on how the walk reached it beyond that). Reopening a node queues it again,
 * so a clean arrival at a shared node propagates its lower doubt onward
 * exactly as the first arrival would have; since doubt only ever moves from
 * `true` to `false` for a given node, never back, this still visits every
 * node at most twice and terminates:
 *
 * - A revisit of the credential node itself, by a path that passes no
 *   stopping node first, is a loop that nothing bounds: `loop`, kept to the
 *   least doubtful arrival that reopening ever found for it, whichever of
 *   the (at most two) times it closes is least doubtful.
 * - A Retry Limit Decision node bounds whatever loop its own `Retry`
 *   outcome would otherwise make, so the walk never follows past it; every
 *   one the walk reaches this way is collected in `retryLimits`, not only
 *   the first, since two branches of the same failing edge can each reach a
 *   different one (or one can loop while the other does not) — and a node
 *   that reopening revisits replaces its own entry in `retryLimits` with the
 *   newly, less doubtful one, rather than adding a second entry for the same
 *   node.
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
 * Bounded by `limits.maxStates` for this one walk, and by `budget.remaining`
 * (decremented here, shared by every failing edge of every credential node of
 * the same journey, see `analyzeLockoutCoverage`) for the journey as a whole:
 * once either is reached, the walk stops growing rather than without bound,
 * and — since a walk that stopped early cannot show there is no loop past
 * where it stopped — reports a doubt rather than nothing, unless a loop was
 * already found before it stopped. A budget already spent when this walk
 * starts stops it immediately, on the same first state, with the same doubt.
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
  >,
  budget: { remaining: number }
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
      // a node reopened by a less doubtful arrival (see this function's own doc) replaces its own entry here,
      // rather than adding a second one for the same node
      const path = reconstruct(id);
      const existingIndex = retryLimits.findIndex((entry) => entry.id === id);
      if (existingIndex === -1)
        retryLimits.push({ id, reference, doubt, path });
      else retryLimits[existingIndex] = { id, reference, doubt, path };
      continue;
    }

    if (reference.nodeType === ACCOUNT_LOCKOUT_NODE_TYPE) {
      const config = graph.configs.get(id);
      const lockAction = securityOwnText(config, 'lockAction');
      if (config === undefined || lockAction === undefined)
        // the node's own config, or its own lockAction, could not be read: cannot tell whether this would have
        // bounded the walk, so the walk goes on (conservative for `loop`, never fewer findings), but nothing past
        // it can be shown as definite
        doubt = true;
      // a lock the analysis could read as a lock bounds this branch: never walked past. An unlock does not bound
      // anything by itself
      else if (lockAction.trim().toLowerCase() !== 'unlock') continue;
    }

    for (const [outcome, target] of failingEdgesOf(id, graph, references)) {
      if (target === SUCCESS_NODE_ID || target === FAILURE_NODE_ID) continue;
      const label = boundedStepLabel(reference, outcome, limits);
      const existing = visited.get(target);
      if (existing) {
        // a node's own classification never depends on how the walk got to it, so there is nothing to gain by
        // walking it again with an equally or a more doubtful arrival; but a strictly less doubtful arrival than
        // the one already there can still change what the node itself (a loop that closes here, a Retry Limit
        // Decision node found here) or anything past it reports, so it reopens the node instead of being dropped
        // (see this function's own doc for why that still terminates)
        if (existing.doubt && !doubt) {
          visited.set(target, { parent: id, label, doubt });
          queue.push(target);
        }
        continue;
      }
      if (visited.size >= limits.maxStates || budget.remaining <= 0) {
        capped = true;
        continue;
      }
      budget.remaining -= 1;
      visited.set(target, { parent: id, label, doubt });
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
 * revisiting it. Also bounded by `limits.maxStates` for this one walk and by
 * `budget.remaining` for the whole journey (see `analyzeLockoutCoverage`,
 * which calls this once per distinct Retry Limit Decision node of a journey,
 * however many failing edges reach it, and shares one budget across every
 * such walk and every {@link searchFailingEdge} walk of the same journey):
 * either reached stops the walk where it is, as a doubt, the same way a
 * capped {@link searchFailingEdge} does.
 *
 * @internal
 */
function walkRetryLimitOutcome(
  retryId: string,
  reference: SessionGateNodeReference,
  graph: SecurityJourneyGraph,
  references: References,
  limits: Pick<SessionGateLimits, 'maxStates'>,
  budget: { remaining: number }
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
    if (++states > limits.maxStates || --budget.remaining < 0) {
      doubt = true;
      break;
    }
    const nodeReference = references.get(id);
    if (!nodeReference) continue;
    if (nodeReference.nodeType === ACCOUNT_LOCKOUT_NODE_TYPE) {
      const config = graph.configs.get(id);
      const lockAction = securityOwnText(config, 'lockAction');
      // the node's own config, or its own lockAction, could not be read: never a definite lock, only a doubt (a
      // node read but not provably a lock must not be counted the same as one confirmed to lock the account)
      if (config === undefined || lockAction === undefined) doubt = true;
      else if (lockAction.trim().toLowerCase() !== 'unlock') reachesLock = true;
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
 * Every credential node of the journey's own graph is walked from each of its
 * own failing outcomes, other than one named like the platform's own
 * `LOCKED` outcome (see `isLockedOutcome`). KNOWN GAP: `references` below is
 * built only from the journey's own top-level `nodes`; a credential node
 * nested inside a Page node's own `nodes` (a separate, nested object a page
 * keeps for its own children, see `Analysis.ts`'s own `children = page?.nodes`)
 * is never enumerated here, so a page's own children are not in fact walked,
 * whatever this comment once claimed. Fixing that needs the page's own
 * children merged into one flat id space before the walk, not only a change
 * to the loop that starts it, since every walk below also has to cross into
 * and out of a page by its own edges; left open rather than attempted under
 * this pull request's own scope.
 *
 * A journey's record is the union of what every such walk found, never only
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
      lockoutRetryWithoutLockReachesLock: false,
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
    let retryWithoutLock:
      { doubt: boolean; path: string[]; reachesLock: boolean } | undefined;
    let realmDiluted:
      | { doubt: boolean; path: string[]; retryLimit: number | undefined }
      | undefined;
    // the cost of this journey's own walk, shared by every failing edge of every credential node of it (every
    // searchFailingEdge and walkRetryLimitOutcome call together): without a combined cap, a journey with several
    // credential nodes and several failing edges each re-walking most of the journey is cubic in the journey's own
    // size (measured: 180 nodes 0.6s, 360 nodes 10s, 720 nodes 93s). Memoizing walkRetryLimitOutcome per Retry Limit
    // Decision node (below) already removes the repetition that drove that, leaving this budget as the backstop for
    // whatever memoizing does not reach
    const budget = { remaining: limits.maxLockoutWalkStates };
    // walkRetryLimitOutcome's own result for a Retry Limit Decision node depends only on the node, the graph and the
    // limits, never on which credential node or failing edge reached it, so the same node is walked at most once per
    // journey here, however many failing edges (or however many times searchFailingEdge's own reopening) reach it
    const retryWalks = new Map<string, RetryLimitOutcomeWalk>();
    const walkRetryLimitOutcomeOnce = (
      retry: FailingEdgeResult['retryLimits'][number]
    ): RetryLimitOutcomeWalk => {
      let walked = retryWalks.get(retry.id);
      if (!walked) {
        walked = walkRetryLimitOutcome(
          retry.id,
          retry.reference,
          graph,
          references,
          limits,
          budget
        );
        retryWalks.set(retry.id, walked);
      }
      return walked;
    };

    // KNOWN GAP (see this function's own doc above): references is the journey's own top-level nodes only, so a
    // credential node nested inside a Page node's own children is never reached by this loop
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
        // the account is already locked on this outcome, or the node never compared a credential on it at all (an
        // outcome of NON_CREDENTIAL_OUTCOMES for this node's own type): either way, never a wrong credential, never
        // a guessing loop
        if (
          isNonGuessOutcome(creditId, outcome, creditReference.nodeType, graph)
        )
          continue;
        const label = boundedStepLabel(creditReference, outcome, limits);
        const found = searchFailingEdge(
          creditId,
          target,
          label,
          creditDoubt,
          graph,
          references,
          limits,
          budget
        );
        if (found.loop) {
          if (!unbounded || (unbounded.doubt && !found.loop.doubt))
            unbounded = { doubt: found.loop.doubt, path: found.loop.path };
        }
        for (const retry of found.retryLimits) {
          const walked = walkRetryLimitOutcomeOnce(retry);
          const retryConfig = graph.configs.get(retry.id);
          // "Save Retry Limit to User": read strictly (`securityOwnBoolean`, never coerced). Only a literal `false`
          // is a confident reason to call the lock past Reject unreached in practice (a requester who restarts the
          // journey after every single failing attempt never reaches Reject at all, see
          // journey.lockout-not-enforced's own explanation); a configuration that could not be read, or a value
          // that is not literally `true` or `false`, is neither confidently on nor off and is a doubt instead of a
          // false definite (the same convention lib#1564 already applies to an unread node elsewhere in this
          // family, see SessionGateNode's own incrementUserAttributeOnFailure)
          const saveFlag = securityOwnBoolean(
            retryConfig,
            'incrementUserAttributeOnFailure'
          );
          const enforced = walked.reachesLock && saveFlag === true;
          const saveUnknown = walked.reachesLock && saveFlag === undefined;
          const doubt = retry.doubt || walked.doubt || saveUnknown;
          if (!enforced) {
            if (!retryWithoutLock || (retryWithoutLock.doubt && !doubt))
              retryWithoutLock = {
                doubt,
                path: retry.path,
                reachesLock: walked.reachesLock,
              };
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
      record.lockoutRetryWithoutLockReachesLock = retryWithoutLock.reachesLock;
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
