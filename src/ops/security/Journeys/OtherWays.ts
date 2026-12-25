/**
 * The other ways of a journey to Success, for a record to list beside the one
 * that it shows: a bounded search of the steps that the analysis followed. Pure:
 * it knows nothing of gates, only of the steps and of the nodes they leave.
 */

/** A step of a way: the node that it leaves, and what tells it apart. */
export interface WayMark {
  /** The node that the step leaves: ways through the same nodes are one route. */
  node: string;
  /** What tells the step apart: two ways are one when their steps have the same, one by one. */
  same: string;
}

/** One step that the analysis followed, between two states of its search. */
export interface WayStep extends WayMark {
  /** The state that the step leaves; a way starts in state 0. */
  from: number;
  /** The state that the step leads to; absent for a step into Success. */
  to?: number;
  /** What the step is called in a way. */
  label: string;
  /** How serious a way is that ends with this step, the greater listed first; read of a step into Success only. */
  rank?: number;
}

export interface WayLimits {
  /** The most other ways that are listed. */
  maxListed: number;
  /** The most other ways that are counted. */
  maxWays: number;
  /** The most steps that are looked at to find them, every look counted, whether the step is followed or not. */
  maxWork: number;
}

export interface OtherWays {
  /**
   * The labels of each listed way: the worst first; of those, one of each route
   * that is not the route of a way before it; then the shortest; then the one
   * that was found first.
   */
  ways: string[][];
  /** The further ways that were counted and are not listed. */
  more: number;
  /** A limit ended the search before it had followed every way, so that there may be more than were counted. */
  minimum: boolean;
}

interface Edge {
  to?: number;
  node: number;
  token: number;
  label: string;
  rank: number;
}

/** A state on the way that is followed. */
interface Frame {
  state: number;
  next: number;
  found: boolean;
  /** The node that the step to here left; none for the start. */
  passed?: number;
  /** The state before this one on the way; none for the start. */
  below?: Frame;
  /** The steps that led here, and the nodes that they left, each as one number. */
  prefix: number;
  route: number;
  label: string;
}

/** A way that is listed: its last state and its last step, from which its labels are made when the search is done. */
interface Listed {
  top: Frame;
  last: Edge;
  length: number;
  rank: number;
  /** Another way of its route was found before it, or is the one that is shown. */
  variant: boolean;
}

/** The number of a text: the next one for a text that was not seen. */
const numbered = (numbers: Map<string, number>, text: string): number => {
  let number = numbers.get(text);
  if (number === undefined) numbers.set(text, (number = numbers.size + 1));
  return number;
};

/** Whether a way goes before another one in the list. */
const before = (one: Listed, other: Listed): boolean =>
  one.rank !== other.rank
    ? one.rank > other.rank
    : one.variant !== other.variant
      ? other.variant
      : one.length < other.length;

/** The labels of a way, step by step: a state holds the label of the step that led to it, so the start has none. */
const labelsOf = ({ top, last, length }: Listed): string[] => {
  const labels = new Array<string>(length);
  labels[length - 1] = last.label;
  for (let frame = top, at = length - 2; at >= 0; frame = frame.below, at--)
    labels[at] = frame.label;
  return labels;
};

/**
 * Follow every way from state 0 to Success that does not come back to a state
 * that it was in, until `enough` says so. Each look at a step is told to `look`,
 * and each arrival whether the way passes a node twice, in two states of it.
 * The answer is whether it was ended before it was done. The search is the one of Johnson for
 * the circuits of a graph: a state from which Success was not reached stays out
 * of the way until a state that it depends on is free again, so that each
 * further way costs at most about the size of the graph, however tangled it is.
 */
function follow(
  edges: ReadonlyMap<number, Edge[]>,
  enter: (frame: Frame, edge: Edge) => Pick<Frame, 'prefix' | 'route'>,
  look: () => void,
  arrive: (stack: Frame[], last: Edge, twice: boolean) => void,
  enough: () => boolean
): boolean {
  const stack: Frame[] = [
    { state: 0, next: 0, found: false, prefix: 0, route: 0, label: '' },
  ];
  // the states that are on the way, or from which Success was not reached past the states that are
  const blocked = new Set<number>([0]);
  const waiting = new Map<number, Set<number>>();
  // how often the way passes each node, and how many of them it passes more than once
  const passes = new Map<number, number>();
  let repeated = 0;

  const unblock = (first: number): void => {
    const free = [first];
    blocked.delete(first);
    while (free.length) {
      const state = free.pop();
      for (const other of waiting.get(state) ?? [])
        if (blocked.delete(other)) free.push(other);
      waiting.delete(state);
    }
  };

  while (stack.length && !enough()) {
    const frame = stack[stack.length - 1];
    const out = edges.get(frame.state) ?? [];
    if (frame.next < out.length) {
      // also a step that is not followed: a state with many steps is looked at whole each time the way comes to it
      look();
      const edge = out[frame.next++];
      if (edge.to === undefined) {
        frame.found = true;
        arrive(stack, edge, repeated > 0 || passes.get(edge.node) > 0);
      } else if (!blocked.has(edge.to)) {
        blocked.add(edge.to);
        const before = passes.get(edge.node) ?? 0;
        if (before === 1) repeated++;
        passes.set(edge.node, before + 1);
        stack.push({
          state: edge.to,
          next: 0,
          found: false,
          passed: edge.node,
          below: frame,
          ...enter(frame, edge),
          label: edge.label,
        });
      }
      continue;
    }
    stack.pop();
    if (frame.passed !== undefined) {
      const left = passes.get(frame.passed) - 1;
      if (left === 1) repeated--;
      passes.set(frame.passed, left);
    }
    if (frame.found) {
      unblock(frame.state);
      if (stack.length) stack[stack.length - 1].found = true;
    } else
      for (const { to } of out) {
        if (to === undefined) continue;
        if (!waiting.has(to)) waiting.set(to, new Set());
        waiting.get(to).add(frame.state);
      }
  }
  return stack.length > 0;
}

/**
 * Find the ways from state 0 to Success that are not the one that is shown. A way
 * passes no node twice, so that going round a loop makes no other way, and there
 * is an end to them. They are followed twice: first with one step only from a state to the next one, which
 * finds the routes however many outcomes lead along each, then with every step.
 * The steps are followed in the order in which they are given.
 *
 * @internal
 * @param steps - The steps of the search.
 * @param shown - The steps of the way that is shown; empty when it has none.
 * @param limits - The most ways listed and counted, and the most steps looked at.
 * @returns The listed ways, how many further ones were counted, and whether a limit ended the search.
 */
export function findOtherWays(
  steps: readonly WayStep[],
  shown: readonly WayMark[],
  limits: WayLimits
): OtherWays {
  // only the states from which Success can be reached are followed
  const parents = new Map<number, number[]>();
  const leading = new Set<number>();
  for (const { from, to } of steps) {
    if (to === undefined) leading.add(from);
    else if (parents.has(to)) parents.get(to).push(from);
    else parents.set(to, [from]);
  }
  // a set that is added to while it is walked: what is added is walked too
  for (const state of leading)
    for (const from of parents.get(state) ?? []) leading.add(from);

  const tokens = new Map<string, number>();
  const nodes = new Map<string, number>();
  const every = new Map<number, Edge[]>();
  // one step from each state to each next one
  const routed = new Map<number, Edge[]>();
  const held = new Set<string>();
  const add = (edges: Map<number, Edge[]>, from: number, edge: Edge): void => {
    if (edges.has(from)) edges.get(from).push(edge);
    else edges.set(from, [edge]);
  };
  for (const { from, to, node, same, label, rank = 0 } of steps) {
    if (!leading.has(from) || (to !== undefined && !leading.has(to))) continue;
    const token = numbered(tokens, same);
    // two steps between the same states that are told the same are one
    const key = `${from} ${to ?? ''} ${token}`;
    if (held.has(key)) continue;
    held.add(key);
    const edge = { to, node: numbered(nodes, node), token, label, rank };
    add(every, from, edge);
    const between = `${from} ${to ?? ''}`;
    if (held.has(between)) continue;
    held.add(between);
    add(routed, from, edge);
  }

  // the steps of a way and the nodes that they leave, each as one number; a way is counted by the steps before its last
  // one and that one, and a route by all of its nodes
  const prefixes = new Map<string, number>();
  const routes = new Map<string, number>();
  const counted = new Set<string>();
  const taken = new Set<string>();
  const enter = (
    frame: Frame,
    edge: Edge
  ): Pick<Frame, 'prefix' | 'route'> => ({
    prefix: numbered(prefixes, `${frame.prefix} ${edge.token}`),
    route: numbered(routes, `${frame.route} ${edge.node}`),
  });
  if (shown.length) {
    let at = { prefix: 0, route: 0 } as Frame;
    let last: Edge;
    for (const { node, same } of shown) {
      if (last) at = { ...at, ...enter(at, last) };
      last = {
        node: numbered(nodes, node),
        token: numbered(tokens, same),
      } as Edge;
    }
    counted.add(`${at.prefix} ${last.token}`);
    taken.add(`${at.route} ${last.node}`);
  }

  const listed: Listed[] = [];
  let count = 0;
  let work = 0;
  const enough = (): boolean =>
    count >= limits.maxWays || work >= limits.maxWork;

  const arrive = (stack: Frame[], last: Edge): void => {
    const frame = stack[stack.length - 1];
    const way = `${frame.prefix} ${last.token}`;
    if (counted.has(way)) return;
    counted.add(way);
    count++;
    const route = `${frame.route} ${last.node}`;
    const found: Listed = {
      top: frame,
      last,
      length: stack.length,
      rank: last.rank,
      variant: taken.has(route),
    };
    taken.add(route);
    let at = listed.findIndex((other) => before(found, other));
    if (at < 0) at = listed.length;
    listed.splice(at, 0, found);
    if (listed.length > limits.maxListed) listed.pop();
  };

  let minimum = false;
  for (const edges of [routed, every])
    minimum = follow(
      edges,
      enter,
      () => work++,
      (stack, last, twice) => {
        if (!twice) arrive(stack, last);
      },
      enough
    );

  return {
    ways: listed.map(labelsOf),
    more: count - listed.length,
    minimum,
  };
}
