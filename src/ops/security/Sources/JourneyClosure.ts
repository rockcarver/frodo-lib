import {
  FAILURE_NODE_ID,
  INNER_TREE_NODE_TYPE,
  SESSION_GATE_LIMITS,
  SUCCESS_NODE_ID,
  type SessionGateJourney,
  type SessionGateNode,
} from '../Journeys/Analysis';
import { securityOwnMember, securityOwnText } from '../Safety';

/** What a scoped read of the journeys needs to know about the journeys that a scope names. */
export interface JourneyScope {
  /** The subjects that the realm lists, and every journey that the analysis evaluates from them as an inner journey, recursively. */
  closure: Set<string>;
  /**
   * Whether the nodes of journeys outside the closure could still change a
   * record of a subject, so that the read must not leave them out. That is
   * so when the closure holds a cycle of two journeys or more, or when a chain
   * of more journeys than the analysis follows (its nesting limit) can run
   * through the closure. See {@link scopeOfJourneys}.
   */
  widened: boolean;
}

/**
 * The journeys that an inner evaluator of a journey names, as the analysis
 * follows them: only a node of the journey itself (never one inside a page)
 * whose configuration names a journey that exists. The analysis follows the
 * journeys that it reaches from the entry node, so these are a superset.
 *
 * @internal
 */
export function journeyCallees(
  journey: SessionGateJourney,
  known: Map<string, SessionGateNode>,
  byName: Map<string, SessionGateJourney>
): string[] {
  const callees = new Set<string>();
  for (const [id, reference] of Object.entries(journey.nodes ?? {})) {
    if (reference?.nodeType !== INNER_TREE_NODE_TYPE) continue;
    const tree = known.get(id)?.tree;
    if (typeof tree === 'string' && byName.has(tree)) callees.add(tree);
  }
  return [...callees];
}

const isMap = (value: unknown): value is object =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * Whether the wiring of a journey, as the tenant answered it, cannot be read:
 * `nodes` is no object; a node is no object, has no `nodeType` text, or has
 * `connections` that are no object; or the entry, or a connection, leads
 * neither to a node of the journey nor to a terminal. Only what the answer
 * holds itself is read.
 *
 * @internal
 */
export function hasUnreadWiring(tree: unknown): boolean {
  const nodes = securityOwnMember(tree, 'nodes');
  if (!isMap(nodes)) return true;
  const leadsNowhere = (holder: unknown, member: string): boolean => {
    const target = securityOwnText(holder, member);
    return (
      target === undefined ||
      (target !== SUCCESS_NODE_ID &&
        target !== FAILURE_NODE_ID &&
        !Object.hasOwn(nodes, target))
    );
  };
  if (leadsNowhere(tree, 'entryNodeId')) return true;
  return Object.keys(nodes).some((id) => {
    const node = securityOwnMember(nodes, id);
    const connections = securityOwnMember(node, 'connections');
    return (
      securityOwnText(node, 'nodeType') === undefined ||
      !isMap(connections) ||
      Object.keys(connections).some((outcome) =>
        leadsNowhere(connections, outcome)
      )
    );
  });
}

/**
 * The journeys that a journey evaluates as inner journeys through a node that
 * the wires from its entry lead to, and whether that cannot be told: the
 * journey has no entry node, or such a node names no journey of the realm (its
 * configuration could not be read, for example).
 *
 * @internal
 */
export function reachedInnerJourneys(
  journey: SessionGateJourney,
  known: Map<string, SessionGateNode>,
  byName: Map<string, SessionGateJourney>
): { innerJourneys: string[]; innerJourneysUnread: boolean } {
  const nodes = journey.nodes ?? {};
  const names = new Set<string>();
  let unread = journey.entryNodeId === undefined;
  const seen = new Set<string>();
  const queue = unread ? [] : [journey.entryNodeId];
  for (let at = 0; at < queue.length; at++) {
    const id = queue[at];
    if (seen.has(id) || !Object.hasOwn(nodes, id)) continue;
    seen.add(id);
    if (nodes[id].nodeType === INNER_TREE_NODE_TYPE) {
      const tree = known.get(id)?.tree;
      if (typeof tree === 'string' && byName.has(tree)) names.add(tree);
      else unread = true;
    }
    for (const target of Object.values(nodes[id].connections ?? {}))
      queue.push(target);
  }
  return { innerJourneys: [...names], innerJourneysUnread: unread };
}

/**
 * Whether the journeys that can be reached from `start` hold a cycle of two
 * journeys or more. A journey that names itself is not one: the analysis cuts
 * it at once and nothing in it depends on how it was reached. Iterative, so
 * that a chain of ten thousand journeys cannot overflow the stack.
 */
function holdsCycle(
  closure: Set<string>,
  calleesByName: (name: string) => string[]
): boolean {
  const done = new Set<string>();
  const onPath = new Set<string>();
  for (const root of closure) {
    if (done.has(root)) continue;
    const stack: { name: string; next: string[]; at: number }[] = [
      { name: root, next: calleesByName(root), at: 0 },
    ];
    onPath.add(root);
    while (stack.length) {
      const top = stack[stack.length - 1];
      if (top.at >= top.next.length) {
        onPath.delete(top.name);
        done.add(top.name);
        stack.pop();
        continue;
      }
      const callee = top.next[top.at++];
      if (callee === top.name) continue;
      if (onPath.has(callee)) return true;
      if (done.has(callee)) continue;
      onPath.add(callee);
      stack.push({ name: callee, next: calleesByName(callee), at: 0 });
    }
  }
  return false;
}

/**
 * Whether a chain of journeys that evaluate each other, longer than `nesting`,
 * can run through `region`. A region without a cycle has its longest chain
 * counted. One that holds a cycle has the longest chain of the journeys that
 * Kahn's order places, plus every journey that it does not place (those in a
 * cycle or below one): a path of distinct journeys is a chain of placed
 * journeys followed by unplaced ones, because what lies below an unplaced
 * journey is unplaced, so no path is longer than that, and a cycle among the
 * callers of a hub costs only its own journeys. A journey that names itself is
 * no step of a chain. Iterative, so that a chain of ten thousand journeys
 * cannot overflow the stack.
 */
function holdsLongChain(
  region: Set<string>,
  calleesByName: (name: string) => string[],
  nesting: number
): boolean {
  const waiting = new Map<string, number>();
  for (const name of region) waiting.set(name, 0);
  for (const name of region)
    for (const callee of calleesByName(name))
      if (callee !== name && region.has(callee))
        waiting.set(callee, (waiting.get(callee) as number) + 1);
  // the journeys of the longest chain that ends at a journey, counting it
  const chain = new Map<string, number>();
  const ready: string[] = [];
  for (const [name, callers] of waiting)
    if (callers === 0) {
      ready.push(name);
      chain.set(name, 1);
    }
  let placed = 0;
  let longest = 0;
  while (ready.length) {
    const name = ready.pop() as string;
    const length = chain.get(name) as number;
    placed++;
    longest = Math.max(longest, length);
    for (const callee of calleesByName(name))
      if (callee !== name && region.has(callee)) {
        chain.set(callee, Math.max(chain.get(callee) ?? 1, length + 1));
        const left = (waiting.get(callee) as number) - 1;
        waiting.set(callee, left);
        if (left === 0) ready.push(callee);
      }
  }
  return longest + (region.size - placed) > nesting;
}

/**
 * The journeys that a read for given subjects must read the gates of.
 *
 * A record of a journey is made from its own nodes, the nodes of every journey
 * that it evaluates as an inner journey, and the number of journeys that
 * evaluate it (the callers). The callers come from the page and inner
 * evaluator nodes of every journey, which a scoped read reads for all of them.
 * The gates outside the closure are on no path of the subject and name no
 * caller, so their configuration cannot change the record, and a read may leave
 * them out. There are two exceptions, in which the analysis of a journey
 * depends on the order in which other journeys were analysed before it (it
 * keeps the result of a journey once it has one, whatever path led there):
 *
 * - the closure holds a cycle of two journeys or more: which of them was
 *   reached first, and so where the cycle was cut, depends on a journey outside
 *   the cycle that calls into it, and that journey's path depends on its gates;
 * - a chain of more journeys than the analysis follows can run through the
 *   closure: how far a path may go depends on how many journeys were on it
 *   already, however far above. The analysis cuts a path when `nesting`
 *   journeys are on it, so a chain of 64 journeys is followed whole and a chain
 *   of 65 is not. The chains that count are those of the journeys that reach
 *   the closure, the closure itself and the journeys below it (the region):
 *   journeys that merely share a callee make no longer chain, however many they
 *   are. A cycle among them counts its journeys, and those below it, in full.
 *
 * In both the read is widened to the gates of every journey. That costs the
 * reads that a full read of the gates makes, and never gives another record.
 *
 * @param journeys - The journeys of the realm, as listed (a name may be listed twice; the last entry counts, as it does in the analysis).
 * @param known - The configurations of the nodes that were read, by node id.
 * @param subjects - The names to read for; a name that no journey has is left out.
 * @param nesting - The deepest nesting that the analysis follows.
 * @returns The closure and whether the read must be widened.
 */
export function scopeOfJourneys(
  journeys: SessionGateJourney[],
  known: Map<string, SessionGateNode>,
  subjects: Iterable<string>,
  nesting: number = SESSION_GATE_LIMITS.maxNesting
): JourneyScope {
  const byName = new Map<string, SessionGateJourney>();
  for (const journey of journeys) byName.set(journey._id, journey);
  const callees = new Map<string, string[]>();
  const calleesByName = (name: string): string[] => {
    let found = callees.get(name);
    if (!found) {
      found = journeyCallees(byName.get(name), known, byName);
      callees.set(name, found);
    }
    return found;
  };

  const closure = new Set<string>();
  const queue: string[] = [];
  for (const name of subjects)
    if (byName.has(name) && !closure.has(name)) {
      closure.add(name);
      queue.push(name);
    }
  for (let at = 0; at < queue.length; at++)
    for (const callee of calleesByName(queue[at]))
      if (!closure.has(callee)) {
        closure.add(callee);
        queue.push(callee);
      }
  if (holdsCycle(closure, calleesByName)) return { closure, widened: true };

  // the journeys that reach the closure: every journey that could be on the stack above a journey of the closure
  const callers = new Map<string, string[]>();
  for (const name of byName.keys())
    for (const callee of calleesByName(name)) {
      let list = callers.get(callee);
      if (!list) callers.set(callee, (list = []));
      list.push(name);
    }
  const region = new Set(closure);
  const upward = [...closure];
  for (let at = 0; at < upward.length; at++)
    for (const caller of callers.get(upward[at]) ?? [])
      if (!region.has(caller)) {
        region.add(caller);
        upward.push(caller);
      }
  return { closure, widened: holdsLongChain(region, calleesByName, nesting) };
}

/**
 * The ids of the nodes of the journeys of a closure: the nodes that they name
 * and the nodes inside those of them that are pages and were read. The same
 * walk as the plan of the reads makes, so that a gate that a journey of the
 * closure can reach is never missing from the set.
 *
 * @param journeys - The journeys of the realm, as listed.
 * @param known - The configurations of the nodes that were read, by node id.
 * @param closure - The names of the journeys of the closure.
 * @returns The node ids.
 */
export function nodesOfClosure(
  journeys: SessionGateJourney[],
  known: Map<string, SessionGateNode>,
  closure: Set<string>
): Set<string> {
  const ids = new Set<string>();
  for (const journey of journeys) {
    if (!closure.has(journey._id)) continue;
    for (const id of Object.keys(journey.nodes ?? {})) {
      ids.add(id);
      for (const child of known.get(id)?.nodes ?? []) ids.add(child._id);
    }
  }
  return ids;
}
