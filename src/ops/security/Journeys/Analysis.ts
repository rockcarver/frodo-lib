import { boundedSecurityText } from '../Safety';
import {
  classifyNodeType,
  type NodeClassificationRow,
  type OpaqueReason,
} from './NodeClassification';

/** The id of the Success terminal of every journey. */
const SUCCESS_NODE_ID = '70e691a5-1e33-4ac3-a356-e7b6d60d92e0';
const PAGE_NODE_TYPES = ['PageNode', 'CustomPageNode'];
/** The node type that evaluates another journey: the only node whose configuration names a journey to follow. */
export const INNER_TREE_NODE_TYPE = 'InnerTreeEvaluatorNode';
const CONFIG_PROVIDER_NODE_TYPE = 'ConfigProviderNode';
const CREATE_OBJECT_NODE_TYPE = 'CreateObjectNode';
const SESSION_DATA_NODE_TYPE = 'SessionDataNode';
/**
 * The node types whose own configuration decides what the analysis concludes
 * (the children of a page, the journey that an inner evaluator names). A
 * reader that cannot get the configuration of every node reads these one by
 * one, and also every node whose class is a gate or a gate that suspends: the
 * stored outcomes of a gate may be spelled differently from the documented
 * ones, and only the configuration names the display name of each.
 */
export const SESSION_GATE_READ_TYPES: readonly string[] = Object.freeze([
  ...PAGE_NODE_TYPES,
  INNER_TREE_NODE_TYPE,
]);
/** Outcomes that every operational node has and that do not tell a decision from a step. */
const ERROR_OUTCOMES = new Set([
  'error',
  'script error',
  'exception',
  'time out',
  'timeout',
  'client error',
]);

/** What the analysis concluded about the sessions a journey can issue. */
export type SessionGateVerdict =
  | 'GATED'
  | 'PROBABLY_GATED'
  | 'UNGATED_POSSIBLE'
  | 'UNGATED_DEFINITE'
  | 'GATE_CONDITION'
  | 'NO_SUCCESS_PATH';

/** A node of a journey as the tree lists it. */
export interface SessionGateNodeReference {
  nodeType: string;
  displayName?: string;
  connections?: Record<string, string>;
}

/** A journey (a tree) as the platform returns it. */
export interface SessionGateJourney {
  _id: string;
  entryNodeId?: string;
  nodes?: Record<string, SessionGateNodeReference>;
  enabled?: boolean;
  innerTreeOnly?: boolean;
  transactionalOnly?: boolean;
  noSession?: boolean;
  mustRun?: boolean;
}

/** The configuration of one node, as far as the analysis reads it. */
export interface SessionGateNode {
  _id: string;
  _outcomes?: { id: string; displayName?: string }[];
  /** The nodes inside a container node (a Page Node). */
  nodes?: {
    _id: string;
    nodeType: string;
    displayName?: string;
    /** The version of the node type, which a reader needs to read the node. */
    version?: string;
  }[];
  /** The journey that an Inner Tree Evaluator names. */
  tree?: string;
  /** Whether an Email Suspend node looks the subject up from the identity. */
  objectLookup?: boolean;
}

/** Everything one analysis needs; the analysis never reads anything else. */
export interface SessionGateSnapshot {
  journeys: SessionGateJourney[];
  /** The configuration of every node that could be read, in any order. */
  nodes: SessionGateNode[];
  /** The ids of the nodes that could not be read: each is opaque. */
  unreadable?: string[];
}

/** The limits that keep the analysis and its result bounded, whatever a tenant holds. */
export interface SessionGateLimits {
  /** The most steps of a path that the record keeps; a longer path is cut in the middle and says so. */
  maxPathSteps: number;
  /** The most search states of one journey; a journey that needs more is reported as not verifiable. */
  maxStates: number;
  /** The most nodes of a journey that are analysed; a larger journey is reported as not verifiable. */
  maxNodes: number;
  /** The deepest nesting of inner journeys that is followed; a deeper one is opaque. */
  maxNesting: number;
  /** The most characters of a name, type or outcome in a path. */
  maxTextLength: number;
  /** The most nodes inside one Page Node that are followed; a page with more is opaque. */
  maxPageChildren: number;
  /** The most outcomes of one Page Node, stored or wired, that are followed; a page with more is opaque. */
  maxPageOutcomes: number;
}

export const SESSION_GATE_LIMITS: Readonly<SessionGateLimits> = Object.freeze({
  maxPathSteps: 40,
  maxStates: 200_000,
  maxNodes: 20_000,
  maxNesting: 64,
  maxTextLength: 80,
  maxPageChildren: 500,
  maxPageOutcomes: 2_000,
});

export interface SessionGateOptions {
  /** Classify a node type; the table of known types when left out. A type that the function does not know must be opaque. */
  classify?: (nodeType: string) => Readonly<NodeClassificationRow>;
  limits?: Partial<SessionGateLimits>;
}

/** One journey as the security checks read it. */
export interface SessionGateRecord {
  /** The name of the journey. */
  _id: string;
  /** False only when the journey says it is disabled; a missing flag means enabled. */
  enabled: boolean;
  innerTreeOnly: boolean;
  transactionalOnly: boolean;
  noSession: boolean;
  mustRun: boolean;
  verdict: SessionGateVerdict;
  /** An identity that the requester chooses is on the path that reaches Success. */
  identitySource: boolean;
  /** The path that reaches Success creates an account. */
  createsAccount: boolean;
  /** The path that reaches Success starts from an existing session. */
  sessionBound: boolean;
  /** A deny outcome of a gate leads to Success. */
  denyReachesSuccess: boolean;
  /** The number of other journeys that evaluate this one as an inner journey. */
  callers: number;
  /** The path that explains the verdict, as `name[type]outcome` steps, bounded; a cut is marked. */
  path: string[];
  /** The number of nodes of the journey that the analysis treats as opaque. */
  opaqueNodes: number;
}

type EdgeClass = 'pass' | 'cond' | 'deny' | 'other';

/** What the path knows when it stands at `id`. */
interface Step {
  id: string;
  /** An opaque node that does not decide like a custom gate is on the path. */
  oo: boolean;
  /** An opaque node that the table lists as custom, and whose outcomes look like a decision, is on the path. */
  od: boolean;
  /** A doubt (a node that could not be read or is not known, a gate whose outcomes match none of its pass outcomes) is on the path. */
  doubt: boolean;
  ident: boolean;
  cond: boolean;
  creates: boolean;
  bound: boolean;
  deny: boolean;
  parent: number;
  label: string;
}

interface Member {
  id?: string;
  type: string;
  row: Readonly<NodeClassificationRow>;
  /**
   * Why the node is opaque; set exactly when `row.nodeClass` is `opaque`. Only
   * a node that the table lists as opaque on purpose (`custom`) can decide the
   * verdict like a custom gate; the other reasons are doubts, see
   * {@link OpaqueReason}.
   */
  reason?: OpaqueReason;
}

interface Analysis {
  /** What a journey that evaluates this one reads: whether it can be trusted as a gate. */
  verdict: SessionGateVerdict | 'UNRESOLVED';
  /** What the record of this journey says, which is the worst finding of its paths (the same as `verdict` unless a gate condition outranks it). */
  shown: SessionGateVerdict | 'UNRESOLVED';
  /** A path that reaches Success rests on a doubt, so that a journey that evaluates this one cannot call itself probably gated. */
  doubt: boolean;
  identitySource: boolean;
  createsAccount: boolean;
  sessionBound: boolean;
  denyReachesSuccess: boolean;
  path: string[];
  opaqueNodes: number;
}

/** What an unreadable or unresolvable node is: opaque, whatever the classification says. */
const OPAQUE_ROW: Readonly<NodeClassificationRow> = Object.freeze({
  nodeClass: 'opaque',
  basis: 'judge',
});

const lower = (value: unknown): string => String(value).toLowerCase();

/** The rating of the checks' ladder that is the risk medium: an account that is created, and a gate condition that leads to Success. */
const MEDIUM_RATING = 3;

/**
 * Decide, for every journey of a realm, whether it can issue a session without
 * proving who the requester is. Pure: it reads the snapshot and the table of
 * node types, and nothing else. The question is answered by a search from the
 * entry node that does not follow the edge by which a gate is passed (an
 * outcome that the table names as a pass outcome). Every other edge is
 * followed, so a gate that is wired wrongly shows up as a path to Success. The
 * rule is: never fewer findings. A node type without a row, a node that could
 * not be read, an inner journey that cannot be resolved and a journey that is
 * too large to follow are opaque, and an opaque node never counts as a gate. The
 * risk of a finding that depends on an opaque or unreadable node is review or
 * info, never critical: that is the price of not knowing.
 *
 * An opaque node has a reason ({@link OpaqueReason}). A path that rests on a
 * node that the table lists as opaque on purpose (`custom`: a script, a remote
 * call) and whose outcomes look like a decision (some lead to Success, some do
 * not) is probably gated (info). A path that rests on a doubt (`unreadable`,
 * `unknown`, `unmatched`) is possible, which is review: the analysis cannot
 * tell what the node does, so it does not claim a custom gate that may not be
 * there. A doubt anywhere on the path wins over a custom gate, whether it is on
 * the same node, on another node of the path or inside an inner journey that
 * the path evaluates: a flag for the doubt is carried along the path next to
 * the one for a custom gate. A page that holds more children or outcomes than
 * the limits allow is a doubt too, and so is an inner journey that is not
 * there, too deep to follow or not analysed; a journey that evaluates itself is
 * not, because nothing is hidden in it.
 *
 * When a journey has several paths to Success, the record describes the worst
 * of them (the one that the checks rate highest), so that the order in which a
 * tenant lists the outcomes of a node never lowers a finding. Within one
 * verdict that is the path of the highest rating; across verdicts a path that
 * reaches Success through the condition outcome of a gate (medium) wins over a
 * path that is only review, low or info, and loses to a path that the checks
 * rate medium or higher (and to a wrong wire, which is critical). A journey that
 * evaluates this one still reads its gating, not that finding. The outcomes of a node are followed in the order of
 * their names, so that of two paths of the same rating the record always shows
 * the same one, whatever the order in which the platform lists the outcomes.
 *
 * @param snapshot - The journeys and the node configurations that were read.
 * @param options - The classification and limits to use; the defaults for a scan.
 * @returns One record per journey, sorted by name.
 */
export function analyzeSessionGates(
  snapshot: SessionGateSnapshot,
  options: SessionGateOptions = {}
): SessionGateRecord[] {
  const classify = options.classify ?? classifyNodeType;
  const limits: SessionGateLimits = {
    ...SESSION_GATE_LIMITS,
    ...options.limits,
  };
  const journeys = new Map<string, SessionGateJourney>();
  for (const journey of snapshot.journeys ?? [])
    if (journey && typeof journey._id === 'string')
      journeys.set(journey._id, journey);
  const configs = new Map<string, SessionGateNode>();
  for (const node of snapshot.nodes ?? [])
    if (node && typeof node._id === 'string') configs.set(node._id, node);
  const unreadable = new Set(snapshot.unreadable ?? []);

  /** A name, type or outcome of a path: masked first, then cut, so that a cut never exposes the start of a secret. */
  const text = (value: unknown): string =>
    boundedSecurityText(String(value ?? '')).slice(0, limits.maxTextLength);

  const callers = new Map<string, Set<string>>();
  for (const [name, journey] of journeys)
    for (const [id, reference] of Object.entries(journey.nodes ?? {})) {
      const holders = [
        { id, type: reference?.nodeType },
        ...(
          (PAGE_NODE_TYPES.includes(reference?.nodeType)
            ? configs.get(id)?.nodes
            : undefined) ?? []
        ).map((child) => ({ id: child._id, type: child.nodeType })),
      ];
      for (const holder of holders) {
        const tree = configs.get(holder.id)?.tree;
        if (
          holder.type === INNER_TREE_NODE_TYPE &&
          typeof tree === 'string' &&
          tree !== name
        ) {
          if (!callers.has(tree)) callers.set(tree, new Set());
          callers.get(tree).add(name);
        }
      }
    }

  const memo = new Map<string, Analysis>();
  const analyze = (name: unknown, stack: string[]): Analysis => {
    const none: Analysis = {
      verdict: 'UNRESOLVED',
      shown: 'UNRESOLVED',
      doubt: true,
      identitySource: false,
      createsAccount: false,
      sessionBound: false,
      denyReachesSuccess: false,
      path: [],
      opaqueNodes: 0,
    };
    if (typeof name !== 'string') return none;
    if (memo.has(name)) return memo.get(name);
    const journey = journeys.get(name);
    if (!journey) return none;
    // a journey that comes back to itself is not resolved, but nothing is hidden in it: it is no doubt
    if (stack.includes(name)) return { ...none, doubt: false };
    if (stack.length >= limits.maxNesting) return none;
    const result = run(journey, [...stack, name]);
    memo.set(name, result);
    return result;
  };

  // the display name of each outcome of a node, built once, so that a node with many outcomes costs no more than its size
  const outcomeNames = new WeakMap<SessionGateNode, Map<string, string>>();
  const outcomeName = (
    configuration: SessionGateNode | undefined,
    outcome: string
  ): string => {
    if (!configuration) return '';
    let names = outcomeNames.get(configuration);
    if (!names) {
      names = new Map();
      for (const entry of Array.isArray(configuration._outcomes)
        ? configuration._outcomes
        : [])
        if (typeof entry?.id === 'string' && !names.has(entry.id))
          names.set(entry.id, entry.displayName ?? '');
      outcomeNames.set(configuration, names);
    }
    return names.get(outcome) ?? '';
  };

  /** What an outcome of a node is called: its id and its display name, in lower case. */
  const namesOf = (id: string, outcome: string): string[] =>
    [lower(outcome), lower(outcomeName(configs.get(id), outcome))].filter(
      Boolean
    );

  /** Whether an outcome name is one of the listed outcomes, plain or prefixed with the id of a node inside a page. */
  const listed = (
    names: string[],
    list: string[] | undefined,
    childId?: string
  ): boolean =>
    (list ?? []).some((outcome) =>
      names.some(
        (name) =>
          name === lower(outcome) ||
          (childId !== undefined &&
            name === `${lower(childId)}-${lower(outcome)}`)
      )
    );

  // by reference, not by id: two journeys that name one id differently are two different nodes
  const memberCache = new WeakMap<object, Member[]>();
  /**
   * The nodes of a node reference that decide what its edges mean: a container
   * is its children. A gate counts as a gate only when one of its outcomes is a
   * pass outcome of its type: if none is, the stored spelling of the outcomes
   * is not the one of the table (or the configuration that names them was not
   * read), so what the node decides is not known and it is opaque.
   */
  const membersOf = (
    id: string,
    reference: SessionGateNodeReference
  ): Member[] => {
    const cacheable = reference !== null && typeof reference === 'object';
    const cached = cacheable ? memberCache.get(reference) : undefined;
    if (cached) return cached;
    const type = reference?.nodeType;
    /** A node that is opaque for a reason that is a doubt: it never decides like a custom gate. */
    const doubt = (member: Member, reason: OpaqueReason): Member => ({
      ...member,
      row: OPAQUE_ROW,
      reason,
    });
    /** The member of a node that was read: a gate whose outcomes match no pass outcome is a doubt, an opaque row says why. */
    const known = (member: Member): Member =>
      member.row.nodeClass === 'gate' &&
      !Object.keys(reference?.connections ?? {}).some((outcome) =>
        listed(
          namesOf(id, outcome),
          member.row.passOutcomes,
          member.id === id ? undefined : member.id
        )
      )
        ? doubt(member, 'unmatched')
        : member.row.nodeClass === 'opaque'
          ? { ...member, reason: member.row.reason ?? 'unknown' }
          : member;
    let members: Member[];
    if (unreadable.has(id))
      members = [doubt({ id, type, row: OPAQUE_ROW }, 'unreadable')];
    else if (PAGE_NODE_TYPES.includes(type)) {
      const page = configs.get(id);
      const children = page?.nodes;
      const whole = { id, type, row: OPAQUE_ROW };
      // the outcomes that a page offers and the outcomes that the journey wires: a page that is larger than a real one is not followed
      const outcomes = Math.max(
        Array.isArray(page?._outcomes) ? page._outcomes.length : 0,
        Object.keys(reference?.connections ?? {}).length
      );
      if (!Array.isArray(children) || children.length > limits.maxPageChildren)
        members = [doubt(whole, 'unreadable')];
      else if (outcomes > limits.maxPageOutcomes)
        members = [doubt(whole, 'unknown')];
      else
        members = children.map((child) =>
          unreadable.has(child._id)
            ? doubt(
                { id: child._id, type: child.nodeType, row: OPAQUE_ROW },
                'unreadable'
              )
            : known({
                id: child._id,
                type: child.nodeType,
                row: classify(child.nodeType),
              })
        );
    } else if (type === CONFIG_PROVIDER_NODE_TYPE)
      members = [doubt({ id, type, row: OPAQUE_ROW }, 'unknown')];
    else members = [known({ id, type, row: classify(type) })];
    if (cacheable) memberCache.set(reference, members);
    return members;
  };

  const edgeClass = (
    id: string,
    reference: SessionGateNodeReference,
    outcome: string
  ): EdgeClass => {
    const names = namesOf(id, outcome);
    const check = (member: Member, owned: boolean): EdgeClass | null => {
      if (unreadable.has(member.id)) return null;
      if (member.row.nodeClass === 'gate-suspend')
        return configs.get(member.id)?.objectLookup === true ? 'pass' : 'other';
      if (member.row.nodeClass !== 'gate') return null;
      const childId = member.id === id ? undefined : member.id;
      if (listed(names, member.row.passOutcomes, childId)) return 'pass';
      if (listed(names, member.row.conditionOutcomes, childId)) return 'cond';
      return owned ? 'deny' : 'other';
    };
    if (PAGE_NODE_TYPES.includes(reference?.nodeType)) {
      let best: EdgeClass = 'other';
      for (const child of membersOf(id, reference)) {
        const owned = names.some((name) =>
          name.startsWith(`${lower(child.id)}-`)
        );
        const found = check(child, owned);
        if (found === 'pass') return 'pass';
        if (found === 'cond') best = 'cond';
        else if (found === 'deny' && best === 'other') best = 'deny';
      }
      return best;
    }
    const [member] = membersOf(id, reference);
    return member ? (check(member, true) ?? 'other') : 'other';
  };

  function run(journey: SessionGateJourney, stack: string[]): Analysis {
    const references = new Map(Object.entries(journey.nodes ?? {}));
    const bare = (verdict: SessionGateVerdict, path: string[]): Analysis => ({
      verdict,
      shown: verdict,
      doubt: true,
      identitySource: false,
      createsAccount: false,
      sessionBound: false,
      denyReachesSuccess: false,
      path,
      opaqueNodes: 0,
    });
    if (references.size > limits.maxNodes)
      return {
        ...bare('UNGATED_POSSIBLE', [
          `[not analysed: the journey has ${references.size} nodes, more than the ${limits.maxNodes} that are followed]`,
        ]),
        opaqueNodes: references.size,
      };

    let opaqueNodes = 0;
    for (const [id, reference] of references)
      if (
        membersOf(id, reference).some(({ row }) => row.nodeClass === 'opaque')
      )
        opaqueNodes++;

    // the nodes from which Success can be reached, ignoring what the gates mean
    let reaching: Set<string> | undefined;
    const canReach = (): Set<string> => {
      if (reaching) return reaching;
      const reverse = new Map<string, string[]>();
      for (const [id, reference] of references)
        for (const target of Object.values(reference?.connections ?? {})) {
          if (!reverse.has(target)) reverse.set(target, []);
          reverse.get(target).push(id);
        }
      reaching = new Set([SUCCESS_NODE_ID]);
      const queue = [SUCCESS_NODE_ID];
      while (queue.length)
        for (const parent of reverse.get(queue.pop()) ?? [])
          if (!reaching.has(parent)) {
            reaching.add(parent);
            queue.push(parent);
          }
      return reaching;
    };
    // an opaque node decides something here if some outcome reaches Success and some does not
    const decidesHere = (reference: SessionGateNodeReference): boolean => {
      const targets = Object.entries(reference?.connections ?? {})
        .filter(([outcome]) => !ERROR_OUTCOMES.has(lower(outcome)))
        .map(([, target]) => target);
      if (targets.length < 2) return false;
      const reach = targets.map((target) => canReach().has(target));
      return reach.some(Boolean) && reach.some((reached) => !reached);
    };

    // how bad the finding is that the checks make of a path that reaches Success unchecked: an account that is created is
    // open registration (medium), a path that starts from a session is the mildest (review), an identity that is named and
    // nothing proved is the incident (critical), then the paths of an inner journey (low) and the rest (high). Two paths with
    // the same rating differ in the flags they carry, and the one with more flags wins, so that no flag depends on the order
    // in which the platform lists the outcomes of a node.
    const hasCallers = (callers.get(journey._id)?.size ?? 0) > 0;
    const rating = (step: Step): number => {
      if (step.creates) return MEDIUM_RATING;
      if (step.bound) return 1;
      if (step.ident) return 5;
      return hasCallers ? 2 : 4;
    };
    const rank = (step: Step): number =>
      rating(step) * 8 +
      (step.ident ? 4 : 0) +
      (step.bound ? 2 : 0) +
      (step.creates ? 1 : 0);
    const trail: Step[] = [];
    const found: Partial<
      Record<
        'definite' | 'possible' | 'probable' | 'condition' | 'deny',
        number
      >
    > = {};
    const seen = new Set<string>();
    let sawDoubt = false;
    const pending: number[] = [];
    const push = (step: Step): void => {
      trail.push(step);
      pending.push(trail.length - 1);
    };
    push({
      id: journey.entryNodeId,
      oo: false,
      od: false,
      doubt: false,
      ident: false,
      cond: false,
      creates: false,
      bound: false,
      deny: false,
      parent: -1,
      label: '',
    });
    let truncated = false;
    while (pending.length) {
      const index = pending.pop();
      const state = trail[index];
      if (state.id === SUCCESS_NODE_ID) {
        // a doubt anywhere on the path wins over a custom gate: the path is possible (review), never probably gated (info)
        const category = state.doubt
          ? 'possible'
          : state.od
            ? 'probable'
            : state.oo
              ? 'possible'
              : state.cond
                ? 'condition'
                : 'definite';
        if (state.doubt) sawDoubt = true;
        const best = found[category];
        if (best === undefined || rank(state) > rank(trail[best]))
          found[category] = index;
        // a wrong wire is only claimed on a path that no opaque node is on
        if (state.deny && !state.oo && !state.od) found.deny ??= index;
        continue;
      }
      const key = [
        state.id,
        state.oo,
        state.od,
        state.doubt,
        state.ident,
        state.cond,
        state.creates,
        state.bound,
        state.deny,
      ].join('|');
      const reference = references.get(state.id);
      if (seen.has(key) || !reference) continue;
      seen.add(key);
      const members = membersOf(state.id, reference);
      const opaque = members.some(({ row }) => row.nodeClass === 'opaque');
      // An opaque node whose outcomes look like a decision decides. That is probably a gate (info) only when nothing on the
      // path is a doubt: a node that could not be read, that the table does not know, or whose gate outcomes do not match
      // keeps the path possible (review), also when it sits on another node than the script. The flag for the doubt is
      // carried along the path next to the one for a custom gate, and it wins where the path reaches Success.
      const doubtHere = members.some(
        ({ row, reason }) => row.nodeClass === 'opaque' && reason !== 'custom'
      );
      const decides = opaque && decidesHere(reference);
      const oo = state.oo || (opaque && !decides);
      const od = state.od || decides;
      const doubt = state.doubt || doubtHere;
      const ident =
        state.ident || members.some(({ row }) => row.surface === true);
      const creates =
        state.creates ||
        members.some(({ type }) => type === CREATE_OBJECT_NODE_TYPE);
      const bound =
        state.bound ||
        members.some(({ type }) => type === SESSION_DATA_NODE_TYPE);
      const isInner = reference.nodeType === INNER_TREE_NODE_TYPE;
      // the outcomes are followed in the order of their names, so that which of two paths of the same rating the record shows
      // does not depend on the order in which the platform lists them; the last one pushed is searched first
      const edges = Object.entries(reference.connections ?? {}).sort(
        ([left], [right]) => (left < right ? 1 : left > right ? -1 : 0)
      );
      for (const [outcome, target] of edges) {
        let edge = edgeClass(state.id, reference, outcome);
        let nextOo = oo;
        let nextOd = od;
        let nextDoubt = doubt;
        if (isInner) {
          const child = analyze(configs.get(state.id)?.tree, stack);
          if (lower(outcome) === 'true') {
            if (child.verdict === 'GATED') edge = 'pass';
            else if (child.verdict === 'PROBABLY_GATED') nextOd = true;
            else if (child.verdict !== 'UNGATED_DEFINITE') {
              nextOo = true;
              // a journey that cannot be resolved, or that rests on a doubt itself, makes the path a doubt
              if (child.doubt) nextDoubt = true;
            }
          } else if (child.verdict === 'GATED') edge = 'deny';
        }
        if (edge === 'pass') continue;
        if (trail.length >= limits.maxStates) {
          truncated = true;
          break;
        }
        push({
          id: target,
          oo: nextOo,
          od: nextOd,
          doubt: nextDoubt,
          ident,
          cond: state.cond || edge === 'cond',
          creates,
          bound,
          deny: state.deny || edge === 'deny',
          parent: index,
          label: `${text(reference.displayName)}[${text(reference.nodeType)}]${text(outcome)}`,
        });
      }
      if (truncated) break;
    }

    const pathOf = (index: number): string[] => {
      const labels: string[] = [];
      for (let at = index; at > 0; at = trail[at].parent)
        labels.push(trail[at].label);
      labels.reverse();
      if (labels.length <= limits.maxPathSteps) return labels;
      const tail = Math.floor((limits.maxPathSteps - 1) / 2);
      const head = limits.maxPathSteps - 1 - tail;
      return [
        ...labels.slice(0, head),
        `[${labels.length - head - tail} steps not shown]`,
        ...labels.slice(labels.length - tail),
      ];
    };

    const chosen =
      found.definite ?? found.possible ?? found.probable ?? found.condition;
    let verdict: SessionGateVerdict =
      found.definite !== undefined
        ? 'UNGATED_DEFINITE'
        : found.possible !== undefined
          ? 'UNGATED_POSSIBLE'
          : found.probable !== undefined
            ? 'PROBABLY_GATED'
            : found.condition !== undefined
              ? 'GATE_CONDITION'
              : !canReach().has(journey.entryNodeId)
                ? 'NO_SUCCESS_PATH'
                : 'GATED';
    // The record says the worst finding of the journey. A path that reaches Success through the condition outcome of a gate
    // (medium, a fact) outranks a path that only asks for a review or an info (a doubt, a custom gate) and a definite path
    // that is rated below it (a session that starts from an existing one, a journey that others evaluate). A journey that
    // evaluates this one still reads `verdict`, so that this never makes an ungated inner journey look gated or less open.
    // Not when the search was cut short, and not when a wrong wire reaches Success: that finding is critical and its own.
    const conditionFirst =
      !truncated &&
      found.deny === undefined &&
      found.condition !== undefined &&
      (found.definite === undefined ||
        rating(trail[found.definite]) < MEDIUM_RATING);
    const shownAt = conditionFirst ? found.condition : chosen;
    let shown: SessionGateVerdict = conditionFirst ? 'GATE_CONDITION' : verdict;
    let path =
      found.deny !== undefined
        ? pathOf(found.deny)
        : shownAt !== undefined
          ? pathOf(shownAt)
          : [];
    if (truncated && verdict !== 'UNGATED_DEFINITE') {
      // the search was cut short: that is never an answer that the journey is gated
      verdict = 'UNGATED_POSSIBLE';
      shown = verdict;
      path = [
        `[not verified: the journey has more than ${limits.maxStates} paths to follow]`,
      ];
    }
    return {
      verdict,
      shown,
      doubt: sawDoubt || truncated,
      identitySource: shownAt !== undefined && trail[shownAt].ident,
      createsAccount: shownAt !== undefined && trail[shownAt].creates,
      sessionBound: shownAt !== undefined && trail[shownAt].bound,
      denyReachesSuccess: found.deny !== undefined,
      path,
      opaqueNodes,
    };
  }

  return [...journeys.keys()].sort().map((name) => {
    const journey = journeys.get(name);
    const result = analyze(name, []);
    return {
      _id: name,
      enabled: journey.enabled !== false,
      innerTreeOnly: journey.innerTreeOnly === true,
      transactionalOnly: journey.transactionalOnly === true,
      noSession: journey.noSession === true,
      mustRun: journey.mustRun === true,
      verdict: result.shown as SessionGateVerdict,
      identitySource: result.identitySource,
      createsAccount: result.createsAccount,
      sessionBound: result.sessionBound,
      denyReachesSuccess: result.denyReachesSuccess,
      callers: callers.get(name)?.size ?? 0,
      path: result.path,
      opaqueNodes: result.opaqueNodes,
    };
  });
}
