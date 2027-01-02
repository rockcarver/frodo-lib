import { securityWireHash } from '../ReadHash';
import {
  boundedSecurityText,
  securityOwnMember,
  securityOwnText,
  securityOwnTexts,
} from '../Safety';
import {
  classifyNodeType,
  type NodeClassificationRow,
  type OpaqueReason,
} from './NodeClassification';
import { findOtherWays, type WayMark, type WayStep } from './OtherWays';

/** The id of the Success terminal of every journey. */
export const SUCCESS_NODE_ID = '70e691a5-1e33-4ac3-a356-e7b6d60d92e0';
/** The id of the Failure terminal of every journey. */
export const FAILURE_NODE_ID = 'e301438c-0bd0-429c-ab0c-66126501069a';
/** The node types that the platform renders as one screen; their children decide what the page's own outcomes mean. */
export const PAGE_NODE_TYPES = ['PageNode', 'CustomPageNode'];
/** The node type that evaluates another journey: the only node whose configuration names a journey to follow. */
export const INNER_TREE_NODE_TYPE = 'InnerTreeEvaluatorNode';
const CONFIG_PROVIDER_NODE_TYPE = 'ConfigProviderNode';
/** The node type that creates a new identity: the path that reaches it is registration, not a takeover of an existing one. */
export const CREATE_OBJECT_NODE_TYPE = 'CreateObjectNode';
/** The node type that reads the existing session: a journey that has one on a path is session-bound (step-up). */
export const SESSION_DATA_NODE_TYPE = 'SessionDataNode';
/** The node type whose outcomes are the choices it offers, so that a renamed choice is another outcome id. */
const CHOICE_COLLECTOR_NODE_TYPE = 'ChoiceCollectorNode';
/** The node type that finds the account by an attribute of what the requester gave. */
export const IDENTIFY_USER_NODE_TYPE = 'IdentifyExistingUserNode';
/** The node type that collects attributes from the requester. */
export const ATTRIBUTE_COLLECTOR_NODE_TYPE = 'AttributeCollectorNode';
/** The node type that locks or unlocks an account; its `lockAction` names which. */
export const ACCOUNT_LOCKOUT_NODE_TYPE = 'AccountLockoutNode';
/** The node type that patches an identity that was already found or named; its `ignoredFields` names what it never writes. */
export const PATCH_OBJECT_NODE_TYPE = 'PatchObjectNode';
/** The node type that collects and validates a new password; its `passwordAttribute` names the shared-state key it writes (default `password`). */
export const VALIDATED_PASSWORD_NODE_TYPE = 'ValidatedPasswordNode';
/** The node type that collects a password with no policy check, always into the shared-state key `password`. */
export const PASSWORD_COLLECTOR_NODE_TYPE = 'PasswordCollectorNode';
/** The node type that bounds a loop by a count; its own `retryLimit` names the count. Outcomes `Retry` and `Reject` (its default, not confirmed live by this analysis). Never itself a lock: see `journey.lockout-not-enforced`. */
export const RETRY_LIMIT_DECISION_NODE_TYPE = 'RetryLimitDecisionNode';
/**
 * The node types that check a password or another directory-held credential
 * against a store: whether guessing at a journey has a point at all. See
 * `passwordGate` of {@link SessionGateRecord} and
 * `src/ops/security/Journeys/LockoutCoverage.ts`, which both read this list.
 * Deliberately excludes `AgentDataStoreDecisionNode`: it authenticates a
 * PingAM agent (a non-interactive machine client, such as a web or J2EE
 * policy agent or a service account), never a human at a browser, so a
 * CAPTCHA or device-trust/risk-score signal has nothing to apply to, and
 * guessing at it has a different shape than guessing a person's password;
 * counting it here would flag agent-authentication journeys for findings that
 * are not a meaningful or actionable match for them.
 */
export const PASSWORD_GATE_NODE_TYPES: ReadonlySet<string> = new Set([
  'IdentityStoreDecisionNode',
  'DataStoreDecisionNode',
  'LdapDecisionNode',
  'ADDecisionNode',
  'PassthroughAuthenticationNode',
]);
/**
 * The node types that may stand in front of an email link that is bound to the
 * subject by value: none of them changes the address that the link goes to, or
 * the account. Identify Existing User and the Attribute Collector are listed
 * because the rules of the link follow what they do. Every other type, and
 * every opaque node, means that the binding is not proven.
 */
const LINK_KEEPING_NODE_TYPES: ReadonlySet<string> = new Set([
  IDENTIFY_USER_NODE_TYPE,
  ATTRIBUTE_COLLECTOR_NODE_TYPE,
  'EmailSuspendNode',
  VALIDATED_PASSWORD_NODE_TYPE,
  PASSWORD_COLLECTOR_NODE_TYPE,
  'KbaCreateNode',
  'AcceptTermsAndConditionsNode',
  'TermsAndConditionsDecisionNode',
  'AccountActiveDecisionNode',
  ACCOUNT_LOCKOUT_NODE_TYPE,
  'AttributePresentDecisionNode',
  'AttributeValueDecisionNode',
  'ProfileCompletenessDecisionNode',
  RETRY_LIMIT_DECISION_NODE_TYPE,
  'MessageNode',
  'product-CaptchaEnterpriseNode',
  'product-CaptchaNode',
  'product-ReCaptchaNode',
]);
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
  | 'EMAIL_LINK_NOT_BOUND'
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
  /** The attribute by which an Identify Existing User node finds the account. */
  identityAttribute?: string;
  /** The attribute that holds the address an Email Suspend node mails its link to when it does not look the subject up. */
  emailAttribute?: string;
  /** The attributes that an Attribute Collector collects; absent when the list cannot be read. */
  attributesToCollect?: string[];
  /** What an Account Lockout node does to the account: `LOCK` or `UNLOCK`. */
  lockAction?: string;
  /** The identity attributes a Patch Object node never writes. */
  ignoredFields?: string[];
  /** The shared-state key a Validated Password node writes the password it collects to; `password` when the node does not say. */
  passwordAttribute?: string;
  /** The count a Retry Limit Decision node bounds its loop by, read from its own configuration; absent when it was not read or is not a finite number. */
  retryLimit?: number;
  /**
   * Whether a Retry Limit Decision node saves its own count to an attribute of
   * the user ("Save Retry Limit to User" in the platform's own admin UI), so
   * that the count survives a fresh run of the journey; read from its own
   * configuration (`securityOwnBoolean`, never coerced: a string `"true"` or a
   * number reads the same as absent). Live research found that a journey
   * whose failing path reaches a Retry Limit Decision node with this
   * literally `false` is not, in practice, bound by that node at all, since a
   * requester who restarts the journey after every single failing attempt
   * never reaches the node's own `Reject`. See `journey.lockout-not-enforced`.
   * A configuration that could not be read, or whose own value is not
   * literally `true` or `false`, is read as neither set nor unset: the
   * analysis that reads it (`./LockoutCoverage`) doubts the finding rather
   * than calling it either a clean pass or a confident high (the same
   * convention `./UngatedAction`'s own unread-node fix, lib#1564, already
   * applies to this family): only a lock this analysis never saw reached at
   * all, never an unreadable save setting on one it did reach, is shown as a
   * confident `journey.lockout-not-enforced`.
   */
  incrementUserAttributeOnFailure?: boolean;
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
  /** The most wires of the ways of a journey that a record says; a journey with more says none. */
  maxWires: number;
  /** The most other paths of a journey that a record lists beside its path. */
  maxOtherPaths: number;
  /** The most other ways of a journey that are counted; a journey with more counts that many. */
  maxWays: number;
  /** The most looks at a step of the search to find the other ways; the count stops there. */
  maxWayWork: number;
  /** The most bytes of `path` and `otherPaths` of a record together, as JSON in UTF-8; another path that would pass them is counted and not listed. */
  maxPathBytes: number;
  /**
   * The most search states that `analyzeLockoutCoverage`'s own walk (every
   * `searchFailingEdge` and `walkRetryLimitOutcome` call together, see
   * `./LockoutCoverage`) may spend on one whole journey; once it is reached,
   * whatever of that journey's walk has not yet run stops where it is and is
   * reported as a doubt, the same way a single walk capped at `maxStates`
   * already is. Bounds the journey as a whole, never only one sub-walk:
   * memoizing `walkRetryLimitOutcome` per Retry Limit Decision node already
   * keeps the ordinary case far under this, and this is the backstop for
   * whatever memoizing does not reach (many credential nodes, each with many
   * failing edges, each walking most of a large journey).
   */
  maxLockoutWalkStates: number;
}

export const SESSION_GATE_LIMITS: Readonly<SessionGateLimits> = Object.freeze({
  maxPathSteps: 40,
  maxStates: 200_000,
  maxNodes: 20_000,
  maxNesting: 64,
  maxTextLength: 80,
  maxPageChildren: 500,
  maxPageOutcomes: 2_000,
  maxWires: 2_000,
  maxOtherPaths: 4,
  maxWays: 1_000,
  maxWayWork: 200_000,
  maxPathBytes: 48 * 1024,
  maxLockoutWalkStates: 500_000,
});

export interface SessionGateOptions {
  /** Classify a node type; the table of known types when left out. A type that the function does not know must be opaque. */
  classify?: (nodeType: string) => Readonly<NodeClassificationRow>;
  limits?: Partial<SessionGateLimits>;
  /** Say in each record which wires lie on a way to Success that no gate stops (`wires` and `labels`). Nothing else of a record depends on it. */
  ways?: boolean;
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
  /**
   * Other ways to Success that are as serious as the one of `path`: with the
   * same verdict (or, when `denyReachesSuccess`, through an outcome of a gate
   * that should deny) and, as the checks rate a way, no less: not one that names
   * nobody, creates an account or starts from a session beside a path that does
   * not. Each is as `path` is, at most four. The worst come first; of those, one
   * for each route (a sequence of nodes) that no way before it takes, so that
   * the other outcomes of a route that is shown do not crowd out another route;
   * then the shortest; then the one found first. A way passes no node twice, so
   * that going round a loop makes no other way (`path` itself may). Two ways
   * that read the same are one, the choices of a Choice Collector that lead to
   * one node are not told apart, and a way through an inner journey is one step,
   * as in `path`. A long way is cut in the middle, so two ways that differ only
   * there read the same. Absent when there is nothing to say of another way.
   */
  otherPaths?: string[][];
  /**
   * With `otherPaths`: how many further ways were found and are not listed, the
   * ones that would pass the size of the paths of a record included.
   */
  morePaths?: number;
  /**
   * With `otherPaths`, and only when true: the search did not follow every way,
   * so that there may be more than `morePaths` says. It stops at 1,000 ways and
   * at 200,000 looks at a step, and where the search of the journey itself was
   * cut short it has only what that one followed.
   */
  morePathsIsMinimum?: boolean;
  /** The number of nodes of the journey that the analysis treats as opaque. */
  opaqueNodes: number;
  /**
   * A node of this journey's own graph, the children of a page included, is
   * one of the gates that check a password or another directory-held
   * credential (`IdentityStoreDecisionNode`, `DataStoreDecisionNode`,
   * `LdapDecisionNode`, `ADDecisionNode`, `PassthroughAuthenticationNode`):
   * whether guessing at this journey has a point at all. Read over every node
   * that the journey itself holds, whatever its place in the graph and
   * whether or not it lies on `path`; never over a node of an inner journey
   * that this one evaluates, and never true of a node that the table cannot
   * resolve to one of these five types, however it is written (a script, a
   * remote call).
   */
  passwordGate: boolean;
  /**
   * A node of this journey's own graph, the children of a page included, is
   * one that the table classifies `weak-signal`: a bot check (for example a
   * CAPTCHA or reCAPTCHA node), a device-trust or device-context signal, or a
   * risk or fraud score (for example a PingOne Protect or Autonomous Access
   * node). None of them authenticates the requester, and this flag does not
   * say that guessing is stopped: it says only that the journey's own graph
   * has a node that could make an automated or scripted attempt harder or
   * more visible. Read over every node that the journey itself holds,
   * whatever its place in the graph and whether or not it lies on `path`; a
   * script or a remote call that does the same thing is never counted,
   * because the table cannot say what it does, and neither is a node of an
   * inner journey that this one evaluates.
   */
  antiAutomationSignal: boolean;
  /**
   * The wires that lie on a way from the entry to Success that no gate stops,
   * whatever the rating of the way, each as a digest, in order: a node, one of
   * its outcomes and the node that the outcome leads to (the choices of a
   * Choice Collector are not told apart), and the way in to the first node. A
   * way through an inner journey whose Success leads on to Success holds the
   * wires of the ways of that journey too, and of those that it evaluates, so
   * that a way added inside one of them is a way added here. They are a set, so
   * that they are the same whichever way the search found first. Absent when
   * there is no such way, when the search could not follow every way of one of
   * these journeys, when they are nested deeper than the analysis follows, and
   * when there are more of them than a record says.
   */
  wires?: string[];
  /** What each of the wires is called, as a step of the path is, by its digest; a wire of an inner journey starts with its name. */
  labels?: Record<string, string>;
  /** True when a node on one of these ways leads to more than one node: there is more than one way. */
  multipleWays?: boolean;
  /** A digest of each thing that was read of this journey and of those that it evaluates; the journeys source adds it. */
  read?: Record<string, string>;
  /**
   * Set by {@link analyzeLockoutUnlock} (in `./UngatedAction`) of the same
   * snapshot, not by this analysis: an Account Lockout node configured to
   * `UNLOCK` is reachable from the entry with nothing before it that proves a
   * credential.
   */
  lockoutUnlockReachable?: boolean;
  /** With `lockoutUnlockReachable`: the reachable path rests on a node that could not be read or classified. */
  lockoutUnlockDoubt?: boolean;
  /** With `lockoutUnlockReachable`: the path that shows it, as `path` above. */
  lockoutUnlockPath?: string[];
  /**
   * Set by {@link analyzeAccountChangeUngated} (in `./UngatedAction`) of the
   * same snapshot, not by this analysis: a Patch Object node that can write a
   * password collected earlier on the same path, to an account the path did
   * not just create, is reachable with nothing before it that proves a
   * credential.
   */
  accountChangeUngated?: boolean;
  /** With `accountChangeUngated`: the reachable path rests on a node that could not be read or classified. */
  accountChangeDoubt?: boolean;
  /** With `accountChangeUngated`: the path that shows it, as `path` above. */
  accountChangePath?: string[];
  /**
   * With `accountChangeUngated`: the reachable path starts from a Session
   * Data node that reads an existing session. Named apart from `sessionBound`
   * above (a different path, the one to Success that this analysis itself
   * reports) so that merging the two analyses' records never has one
   * silently overwrite the other.
   */
  accountChangeSessionBound?: boolean;
}

export type EdgeClass = 'pass' | 'cond' | 'deny' | 'other';

/** What a way to Success that no gate stops is counted as: the verdict that it gives, or a wrong wire. */
type WayClass =
  'definite' | 'unbound' | 'possible' | 'probable' | 'condition' | 'deny';

/** The classes of ways by their verdicts, the worst first: a record shows the first that there is, unless a gate condition or a wrong wire goes before it. */
const VERDICT_CLASSES = [
  'definite',
  'unbound',
  'possible',
  'probable',
  'condition',
] as const;

/** The way that a record shows, for the other ways of its class: each of its steps as two ways are told apart. */
interface Sought {
  class: WayClass;
  /** The rating of the way that is shown: no way that is rated below it is listed beside it. */
  rank: number;
  shown: WayMark[];
}

/** The other ways of the class of the way that a record shows. */
interface Others {
  paths: string[][];
  more: number;
  minimum: boolean;
}

/** What another search of the same journey is asked to list: the other ways of the way that it shows, with the inner journeys as it was answered. */
interface Wanted {
  sought: Sought;
  children: ReadonlyMap<string, Analysis> | undefined;
}

/**
 * What a path knows about who the requester can be and about an email link that
 * is not checked against the account. A journey that has no such link, itself
 * or below it, keeps none of this. An attribute that no link there mails is
 * `null` among the lookups and left out of the collected ones: the rules compare
 * an attribute with a mailed one only, so the search has fewer states and loses
 * nothing.
 */
interface LinkState {
  /** The attribute of the last lookup; absent before the first one. */
  asked?: string | null;
  /** The attributes by which a lookup may have found an account. */
  holders: ReadonlySet<string | null>;
  /** The mailed attributes that the requester gave. */
  typed: ReadonlySet<string>;
  /** Those given after a lookup had found an account. */
  stale: ReadonlySet<string>;
  /** Those given after a link was passed, proven or not. */
  retyped: ReadonlySet<string>;
  /** A node on the path lets the requester name the account. */
  named: boolean;
  /** A node of this journey, or an inner journey that succeeded, named an account or may have found one. */
  chosen: boolean;
  /** The inner journeys whose failed attempt may have left a named or found account behind. */
  left: ReadonlySet<string>;
  /** An inner journey that is gated by a link failed on this path and no bound link was passed since: a wrong wire when it reaches Success. */
  failed: boolean;
  /** A node on the path can change the address or the account. */
  spoiled: boolean;
  /** The last bound link had no found account behind it, so that it proves the requester's own mailbox only. */
  unheld: boolean;
  /** A node that cannot be judged came after such a link, and no account has been made since. */
  blind: boolean;
  /** The mailed attributes of the links that were passed without proof that they reach the subject. */
  unproven: ReadonlySet<string>;
  /** The mailed attributes of the links that were passed and are bound to the account by value. */
  proven: ReadonlySet<string>;
  /** The mailed attributes of the bound links of an inner journey that the path went through, though that journey is not gated as a whole. */
  relied: ReadonlySet<string>;
}

/** What the nodes of an inner journey, and of those that it evaluates, can do to who the requester is. */
type IdentityFacts = Pick<LinkState, 'named' | 'holders' | 'typed' | 'stale'>;

/** The way out of an inner journey that a path takes. */
type InnerExit = 'success' | 'failure';

const NOTHING: ReadonlySet<never> = new Set<never>();

const NO_LINK: Readonly<LinkState> = Object.freeze({
  holders: NOTHING,
  typed: NOTHING,
  stale: NOTHING,
  retyped: NOTHING,
  named: false,
  chosen: false,
  left: NOTHING,
  failed: false,
  spoiled: false,
  unheld: false,
  blind: false,
  unproven: NOTHING,
  proven: NOTHING,
  relied: NOTHING,
});

/** The set with the values added: the same set when it holds them all, so that a path that learns nothing costs nothing. */
const including = <T>(
  set: ReadonlySet<T>,
  values: Iterable<T>
): ReadonlySet<T> => {
  let next: Set<T> | undefined;
  for (const value of values)
    if (!(next ?? set).has(value)) (next ??= new Set(set)).add(value);
  return next ?? set;
};

/** Whether a node says, as its own data, that it looks the account up; a configuration that cannot be asked does not say so. */
const looksAccountUp = (
  configuration: SessionGateNode | undefined
): boolean => {
  try {
    return securityOwnMember(configuration, 'objectLookup') === true;
  } catch {
    return false;
  }
};

/** The state of a link as one text, for the states that the search has seen: two states that differ never give one text, whatever an attribute is called. */
const linkKey = (link: LinkState): string =>
  JSON.stringify([
    link.asked === undefined ? false : link.asked,
    ...[
      link.holders,
      link.left,
      link.typed,
      link.stale,
      link.retyped,
      link.unproven,
      link.proven,
      link.relied,
    ].map((set) => [...set].sort()),
    link.named,
    link.chosen,
    link.failed,
    link.spoiled,
    link.unheld,
    link.blind,
  ]);

/** Whether a link to the address in `email` is bound to the account by value: the last lookup was by that attribute, and nothing on the path can have changed the address or chosen another account. */
const boundByValue = (link: LinkState, email: string): boolean =>
  link.asked === email &&
  !link.named &&
  !link.spoiled &&
  !link.stale.has(email) &&
  [...link.holders].every((holder) => holder === email);

/**
 * Whether the requester provably chose the account or the address, so that a
 * link to the address in `email` proves nothing about the account: the account
 * is named, or a lookup found one and the address was given after it, or the
 * requester gave the address and the account was found by another attribute.
 */
const requesterChose = (link: LinkState, email: string): boolean =>
  link.named ||
  (link.holders.size > 0 &&
    (link.stale.has(email) ||
      (link.typed.has(email) &&
        [...link.holders].some((holder) => holder !== email))));

/**
 * Whether a path that reaches Success has nothing against it but links that are
 * not proven. Not when the requester chose the account before or after one of
 * them, which includes an address given after a link and then looked up.
 */
const onlyUnprovenLinks = (link: LinkState): boolean =>
  link.unproven.size > 0 &&
  [...link.unproven].every(
    (email) =>
      !requesterChose(link, email) &&
      !(link.holders.size > 0 && link.retyped.has(email))
  );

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
  link: LinkState;
  parent: number;
  label: string;
  /** The outcome that led here from the parent, and how many outcomes that is from the entry. */
  outcome: string;
  steps: number;
  /** The inner journey whose Success this step follows. */
  inner?: Inner;
}

/**
 * The node, or one of the nodes of a container, that decides what a reference's
 * edges mean, with the row of the table that classifies it. Shared by every
 * analysis that walks the edges of a journey; see {@link createSecurityJourneyGraph}.
 */
export interface Member {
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
  /** The way that `path` shows; absent when it shows none. */
  sought?: Sought;
  /** The other ways of that class; only a search with the link rules lists them. */
  others?: Others;
  opaqueNodes: number;
  /** The mailed attributes of the links that are bound to the account by value and that a path to Success depends on as its gate, here or in an inner journey; empty when no link does. */
  proven: ReadonlySet<string>;
  /** The mailed attributes that a path behind such a link, or past a link that is not proven, collects again after it. */
  retyped: ReadonlySet<string>;
  /** Such a path depends on a link that had no found account behind it. */
  unheld: boolean;
  /** The mailed attributes of the links that are not proven, on the paths that have nothing else against them. */
  unproven: ReadonlySet<string>;
  /** The outcomes, from the entry on, of the path that the search rated; absent when it rated none. */
  way?: string[];
  /** What the search was answered for each inner journey, so that a path can be walked again as it was searched. */
  children?: ReadonlyMap<string, Analysis>;
  /** The ways of the journey alone, and the inner journeys that they take; only a search of all paths says them, and not one that was cut short. */
  ways?: Ways;
}

/** A wire of a way: the node that it leaves (empty for the way in) and what it is called. */
interface Wire {
  from: string;
  label: string;
}

/** What one search found of the ways of a journey. */
interface Ways {
  /** The wires of the journey itself, by their digests. */
  wires: ReadonlyMap<string, Wire>;
  /** The inner journeys whose Success leads on to Success on one of these ways, as they were judged there. */
  inners: ReadonlyMap<string, Inner>;
}

/** An inner journey that a way takes: its name, and whether it was judged with the link rules. */
interface Inner {
  name: string;
  rules: boolean;
}

/** A path to walk again, and what its inner journeys were answered when they were searched. */
interface Held {
  way: readonly string[];
  children: ReadonlyMap<string, Analysis> | undefined;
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
 * The journeys that evaluate each journey as an inner journey: by a node of the
 * journey or a node inside one of its pages whose configuration names it.
 *
 * @internal
 * @param journeys - The journeys, by name.
 * @param configs - The configurations of the nodes, by id.
 * @returns The names of the callers of each journey that has any.
 */
export function securityJourneyCallers(
  journeys: ReadonlyMap<string, SessionGateJourney>,
  configs: ReadonlyMap<string, SessionGateNode>
): Map<string, Set<string>> {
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
  return callers;
}

/**
 * The graph primitives that every analysis of a journey's edges shares: the
 * journeys and node configurations of a snapshot, by id, and the two
 * functions that tell what a node reference's edges mean. `membersOf` is the
 * node, or the nodes of a container (a Page), that decide that; `edgeClass`
 * is what leaving a reference by one outcome is: `pass` (a gate's outcome that
 * proves something about the requester, for example a verified credential),
 * `cond` (the gate verified it but reports a condition, for example an
 * expired password: still proven), `deny` (the gate's own outcome for
 * "not proven") or `other` (neither: an ordinary step, or a node the table
 * cannot read as a gate). Extracted from {@link analyzeSessionGates} so that a
 * second analysis of the same snapshot (for example, one that asks whether a
 * sensitive action is reachable before anything proves the requester, rather
 * than whether Success is) reads edges exactly the same way, instead of a
 * second, independently-maintained copy of this logic.
 *
 * @internal
 */
export interface SecurityJourneyGraph {
  /** The journeys of the snapshot, by name. */
  journeys: ReadonlyMap<string, SessionGateJourney>;
  /** The configuration of every node that could be read, by id. */
  configs: ReadonlyMap<string, SessionGateNode>;
  /** The ids of the nodes that could not be read. */
  unreadable: ReadonlySet<string>;
  /**
   * The nodes of a node reference that decide what its edges mean: a container
   * is its children. A gate counts as a gate only when one of its outcomes is a
   * pass outcome of its type: if none is, the stored spelling of the outcomes
   * is not the one of the table (or the configuration that names them was not
   * read), so what the node decides is not known and it is opaque.
   */
  membersOf(id: string, reference: SessionGateNodeReference): Member[];
  /** What leaving a node reference by one outcome is: see {@link SecurityJourneyGraph} above. */
  edgeClass(
    id: string,
    reference: SessionGateNodeReference,
    outcome: string
  ): EdgeClass;
  /**
   * What an outcome of a node is called: its stored id and, when the node's
   * configuration was read and names it, its display name, both in lower
   * case, filtered to what is not empty. Lets an analysis match a specific
   * outcome by name (for example Retry Limit Decision's `Reject`) the same
   * way `edgeClass` matches a pass outcome, without reading a node's
   * configuration a second way.
   */
  outcomeNames(id: string, outcome: string): string[];
}

/**
 * Build the graph primitives of a snapshot once, for every analysis that
 * walks its edges to share.
 *
 * @internal
 * @param snapshot - The journeys and the node configurations that were read.
 * @param classify - Classify a node type; the table of known types when left out.
 * @param limits - The page limits to honour; the defaults for a scan when left out.
 * @returns The graph primitives.
 */
export function createSecurityJourneyGraph(
  snapshot: SessionGateSnapshot,
  classify: (
    nodeType: string
  ) => Readonly<NodeClassificationRow> = classifyNodeType,
  limits: Pick<
    SessionGateLimits,
    'maxPageChildren' | 'maxPageOutcomes'
  > = SESSION_GATE_LIMITS
): SecurityJourneyGraph {
  const journeys = new Map<string, SessionGateJourney>();
  for (const journey of snapshot.journeys ?? [])
    if (journey && typeof journey._id === 'string')
      journeys.set(journey._id, journey);
  const configs = new Map<string, SessionGateNode>();
  for (const node of snapshot.nodes ?? [])
    if (node && typeof node._id === 'string') configs.set(node._id, node);
  const unreadable = new Set(snapshot.unreadable ?? []);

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
        return looksAccountUp(configs.get(member.id)) ? 'pass' : 'other';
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

  return {
    journeys,
    configs,
    unreadable,
    membersOf,
    edgeClass,
    outcomeNames: namesOf,
  };
}

/**
 * Decide, for every journey of a realm, whether it can issue a session without
 * proving who the requester is. Pure: it reads the snapshot and the table of
 * node types, and nothing else. The question is answered by a search from the
 * entry node that does not follow the edge by which a gate is passed (an
 * outcome that the table names as a pass outcome). Every other edge is
 * followed, so a gate that is wired wrongly shows up as a path to Success. The
 * rule is: never fewer findings, but for the email links that are described
 * below. A node type without a row, a node that could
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
 * tenant lists the outcomes of a node never lowers a finding. It lists up to
 * four others as serious as that one beside it (`otherPaths`) and counts the
 * rest (`morePaths`, and `morePathsIsMinimum` where there may be still more);
 * nothing else of a record, no verdict and no rating, depends on them. Within one verdict that is the path of the highest rating; across
 * verdicts a path that reaches Success through the condition outcome of a gate
 * (medium) wins over a path that is only review, low or info, and loses to a
 * path that the checks rate medium or higher (and to a wrong wire, which is critical). A journey that
 * evaluates this one still reads its gating, not that finding. The outcomes of a node are followed in the order of
 * their names, so that of two paths of the same rating the record always shows
 * the same one, whatever the order in which the platform lists the outcomes.
 *
 * An Email Suspend node that does not look the account up is judged by what
 * its link is bound to. It is bound by value when the account was looked up by
 * the attribute that the node mails and nothing on the way can change that
 * address or choose another account. A bound link does not end a path as other
 * gates do, because a requester can pass it with an own mailbox: the path is
 * followed, and it is no finding unless an account is chosen after the link, or
 * the lookup before the link found no account and a node that cannot be judged
 * follows it. A link that cannot be shown bound gives the verdict `EMAIL_LINK_NOT_BOUND`,
 * and a requester who chooses the account or the address keeps the finding
 * that the path has without the link. A journey with no such node, itself or
 * below it, is searched as if there were no such rules. A journey with one is
 * searched without the rules as well, and its record keeps the path and the
 * verdict found so where that path is still open under the rules and rated the
 * same, so that a finding that did not change keeps its evidence.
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
  const { journeys, configs, unreadable, membersOf, edgeClass } =
    createSecurityJourneyGraph(snapshot, classify, limits);

  /**
   * The members of every node that a journey itself holds, the children of a
   * page resolved, in no particular order: never a node of an inner journey
   * that the journey evaluates, and never filtered by reachability, so that a
   * node that `path` never visits still counts. Used only for the two flags
   * below, which read a journey's own graph as a whole and not a walked path.
   */
  const ownMembers = (name: string): Member[] => {
    const journey = journeys.get(name);
    const members: Member[] = [];
    for (const [id, reference] of Object.entries(journey?.nodes ?? {}))
      members.push(...membersOf(id, reference));
    return members;
  };

  // PASSWORD_GATE_NODE_TYPES is the module-level constant above (exported, and already read by
  // src/ops/security/Journeys/LockoutCoverage.ts): no second, local declaration of the same set here
  const passwordGate = (name: string): boolean =>
    ownMembers(name).some((member) =>
      PASSWORD_GATE_NODE_TYPES.has(member.type)
    );

  const antiAutomationSignal = (name: string): boolean =>
    ownMembers(name).some((member) => member.row.nodeClass === 'weak-signal');

  /** A name, type or outcome of a path: masked first, then cut, so that a cut never exposes the start of a secret. */
  const text = (value: unknown): string =>
    boundedSecurityText(String(value ?? '')).slice(0, limits.maxTextLength);

  /** A step of a path: the node that is left and the outcome that leaves it. */
  const stepLabel = (
    reference: SessionGateNodeReference,
    outcome: string
  ): string =>
    `${text(reference.displayName)}[${text(reference.nodeType)}]${text(outcome)}`;

  /** A path, bounded: a longer one is cut in the middle and says so. */
  const cutPath = (labels: string[]): string[] => {
    if (labels.length <= limits.maxPathSteps) return labels;
    const tail = Math.floor((limits.maxPathSteps - 1) / 2);
    const head = limits.maxPathSteps - 1 - tail;
    return [
      ...labels.slice(0, head),
      `[${labels.length - head - tail} steps not shown]`,
      ...labels.slice(labels.length - tail),
    ];
  };

  const callers = securityJourneyCallers(journeys, configs);

  // A journey is judged with the link rules. Where the link of an inner journey does not cover the journey that evaluates
  // it, the inner journey is judged without them, which is how it was judged before there were any: no less, and no more
  const ruled = new Map<string, Analysis>();
  const unruled = new Map<string, Analysis>();
  const analyze = (
    name: unknown,
    stack: string[],
    rules: boolean = true
  ): Analysis => {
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
      proven: NOTHING,
      retyped: NOTHING,
      unheld: false,
      unproven: NOTHING,
    };
    if (typeof name !== 'string') return none;
    const memo = rules ? ruled : unruled;
    if (memo.has(name)) return memo.get(name);
    const journey = journeys.get(name);
    if (!journey) return none;
    // a journey that comes back to itself is not resolved, but nothing is hidden in it: it is no doubt
    if (stack.includes(name)) return { ...none, doubt: false };
    if (stack.length >= limits.maxNesting) return none;
    const result = run(journey, [...stack, name], rules);
    memo.set(name, result);
    return result;
  };

  /** The attribute whose address a node mails a link to, when it is an Email Suspend node that does not look the subject up. */
  const mailedBy = (
    id: string,
    reference: SessionGateNodeReference
  ): string | undefined => {
    if (
      classify(reference?.nodeType).nodeClass !== 'gate-suspend' ||
      unreadable.has(id)
    )
      return undefined;
    const configuration = configs.get(id);
    return looksAccountUp(configuration)
      ? undefined
      : securityOwnText(configuration, 'emailAttribute');
  };

  // the attributes that the email links of a journey, and of the journeys that it evaluates, mail: only such a journey
  // follows the facts of a link, so that every other one is searched exactly as if there were no link rules
  const mailedBelow = new Map<string, Set<string>>();
  const mails = (name: string, emails: Iterable<string>): boolean => {
    let held = mailedBelow.get(name);
    if (!held) mailedBelow.set(name, (held = new Set()));
    const before = held.size;
    for (const email of emails) held.add(email);
    return held.size > before;
  };
  for (const [name, journey] of journeys)
    for (const [id, reference] of Object.entries(journey.nodes ?? {})) {
      const email = mailedBy(id, reference);
      if (email !== undefined) mails(name, [email]);
    }
  const growing = [...mailedBelow.keys()];
  for (let at = 0; at < growing.length; at++)
    for (const caller of callers.get(growing[at]) ?? [])
      if (mails(caller, mailedBelow.get(growing[at]))) growing.push(caller);

  /** What one node does to who the requester can be: whether it lets the requester name the account, the attribute it looks an account up by (`null` when it cannot be read) and the attributes it collects. */
  const identityEffect = (
    member: Member
  ): { named: boolean; lookup?: string | null; collected: string[] } => {
    const configuration = unreadable.has(member.id)
      ? undefined
      : configs.get(member.id);
    if (member.type === IDENTIFY_USER_NODE_TYPE)
      return {
        named: false,
        lookup: securityOwnText(configuration, 'identityAttribute') ?? null,
        collected: [],
      };
    if (member.type === ATTRIBUTE_COLLECTOR_NODE_TYPE) {
      const list = securityOwnTexts(configuration, 'attributesToCollect');
      return {
        named: !list || list.some((name) => lower(name) === 'username'),
        collected: list ?? [],
      };
    }
    return {
      named: classify(member.type).surface !== undefined,
      collected: [],
    };
  };

  /** Whether one of the nodes looks an account up. In a page the order of its nodes is not relied on: what a page with a lookup collects counts as given after the lookup. */
  const holdsLookup = (members: Member[]): boolean =>
    members.some((member) => identityEffect(member).lookup !== undefined);

  /** The nodes of a journey from which one of its terminals can be reached, the terminal included. */
  const leadingTo = (name: string, terminal: string): Set<string> => {
    const reverse = new Map<string, string[]>();
    for (const [id, reference] of Object.entries(
      journeys.get(name)?.nodes ?? {}
    ))
      for (const target of Object.values(reference?.connections ?? {})) {
        if (!reverse.has(target)) reverse.set(target, []);
        reverse.get(target).push(id);
      }
    const leading = new Set([terminal]);
    for (const id of leading)
      for (const parent of reverse.get(id) ?? []) leading.add(parent);
    return leading;
  };

  const failing = new Map<string, boolean>();
  /** Whether a journey has a way from its entry to Failure, so that the journey that evaluates it can take its failed outcome at all. */
  const canFail = (name: string): boolean => {
    let can = failing.get(name);
    if (can === undefined) {
      can = leadingTo(name, FAILURE_NODE_ID).has(
        journeys.get(name)?.entryNodeId
      );
      failing.set(name, can);
    }
    return can;
  };

  const factsByName = new Map<string, IdentityFacts>();
  /**
   * What an inner journey, and every journey that it evaluates, can do to who
   * the requester is on the way out that is taken: every node on a way from its
   * entry to that terminal, whatever its gates do, and whether a lookup may
   * have run before an attribute is given. A lookup counts as one that found an
   * account only when its found outcome leads on to that terminal. It reads the
   * graph only, so that it does not depend on the order of the search. Without
   * an exit, both count. A journey that evaluates journeys of its own is taken
   * to have looked an account up there.
   */
  const factsOf = (name: unknown, exit?: InnerExit): IdentityFacts => {
    if (typeof name !== 'string') return NO_LINK;
    const cacheKey = JSON.stringify([name, exit ?? null]);
    const known = factsByName.get(cacheKey);
    if (known) return known;
    const leading = exit
      ? leadingTo(name, exit === 'success' ? SUCCESS_NODE_ID : FAILURE_NODE_ID)
      : undefined;
    let named = false;
    const holders = new Set<string | null>();
    const typed = new Set<string>();
    const stale = new Set<string>();
    const queue: [string, string, boolean][] = [];
    const queued = new Set<string>();
    const visit = (tree: string, id: string, looked: boolean): void => {
      // only the journey that is asked about is held to the way out
      if (tree === name && leading && !leading.has(id)) return;
      const key = JSON.stringify([tree, id, looked]);
      if (queued.has(key)) return;
      queued.add(key);
      queue.push([tree, id, looked]);
    };
    const enter = (tree: string, looked: boolean): void =>
      visit(tree, journeys.get(tree)?.entryNodeId, looked);
    enter(name, false);
    const nodesByName = new Map<
      string,
      Map<string, SessionGateNodeReference>
    >();
    while (queue.length) {
      const [tree, id, looked] = queue.pop();
      let nodes = nodesByName.get(tree);
      if (!nodes)
        nodesByName.set(
          tree,
          (nodes = new Map(Object.entries(journeys.get(tree)?.nodes ?? {})))
        );
      const reference = nodes.get(id);
      if (!reference) continue;
      const inPage = PAGE_NODE_TYPES.includes(reference.nodeType);
      const members = membersOf(id, reference);
      const pageLooks = inPage && holdsLookup(members);
      let after = looked;
      const lookups: (string | null)[] = [];
      for (const member of members) {
        const effect = identityEffect(member);
        named ||= effect.named;
        for (const attribute of effect.collected) {
          typed.add(attribute);
          if (looked || pageLooks) stale.add(attribute);
        }
        if (effect.lookup !== undefined) lookups.push(effect.lookup);
        const inner =
          member.type === INNER_TREE_NODE_TYPE
            ? configs.get(member.id)?.tree
            : undefined;
        if (typeof inner === 'string') {
          enter(inner, looked);
          after = true;
        }
      }
      for (const [outcome, target] of Object.entries(
        reference.connections ?? {}
      )) {
        const found =
          lookups.length > 0 && (inPage || lower(outcome) !== 'false');
        if (found && (tree !== name || !leading || leading.has(target)))
          for (const attribute of lookups) holders.add(attribute);
        visit(tree, target, after || found);
      }
    }
    const facts = { named, holders, typed, stale };
    factsByName.set(cacheKey, facts);
    return facts;
  };

  /**
   * Whether there is a way from the entry of a journey to Success that passes no
   * gate and finds no account by a lookup, so that the journey can succeed and
   * still hold an account that was there before it. An account that is made on
   * the way does not undo that. `keeping` are
   * the journeys that are taken to be able to.
   */
  const succeedsKeeping = (
    name: string,
    keeping: ReadonlySet<string>
  ): boolean => {
    const journey = journeys.get(name);
    const nodes = new Map(Object.entries(journey.nodes ?? {}));
    const queue = [journey.entryNodeId];
    const queued = new Set(queue);
    while (queue.length) {
      const id = queue.pop();
      const reference = nodes.get(id);
      if (!reference) continue;
      for (const [outcome, target] of Object.entries(
        reference.connections ?? {}
      )) {
        const tree = configs.get(id)?.tree;
        const replaced =
          edgeClass(id, reference, outcome) === 'pass' ||
          (reference.nodeType === IDENTIFY_USER_NODE_TYPE &&
            lower(outcome) !== 'false') ||
          (reference.nodeType === INNER_TREE_NODE_TYPE &&
            lower(outcome) === 'true' &&
            journeys.has(tree) &&
            !keeping.has(tree));
        if (replaced) continue;
        if (target === SUCCESS_NODE_ID) return true;
        if (!queued.has(target)) {
          queued.add(target);
          queue.push(target);
        }
      }
    }
    return false;
  };

  let keeping: Set<string> | undefined;
  /**
   * Whether a journey can succeed and still hold an account that was there
   * before it. Found, for all journeys at once, as the largest set that agrees
   * with itself, so that the answer does not depend on the order of the search,
   * and journeys that only evaluate each other are taken to keep it.
   */
  const canKeepAccount = (name: string): boolean => {
    if (!journeys.has(name)) return true;
    if (!keeping) {
      keeping = new Set(journeys.keys());
      for (let changed = true; changed;) {
        changed = false;
        for (const one of keeping)
          if (!succeedsKeeping(one, keeping)) {
            keeping.delete(one);
            changed = true;
          }
      }
    }
    return keeping.has(name);
  };

  /**
   * What a path knows once it has passed the nodes of a node reference, before
   * any outcome is taken: what was collected and named, what can have changed
   * the address or the account, and what an inner journey can do.
   */
  const passing = (
    link: LinkState,
    reference: SessionGateNodeReference,
    members: Member[],
    mailed: ReadonlySet<string>,
    exit?: InnerExit
  ): LinkState => {
    const inPage = PAGE_NODE_TYPES.includes(reference?.nodeType);
    const pageLooks = inPage && holdsLookup(members);
    let { spoiled, holders, typed, stale, retyped } = link;
    // whether a node here lets the requester name or choose an account, and whether one cannot be judged
    let naming = false;
    const unjudged = members.some(({ row }) => row.nodeClass === 'opaque');
    const given = (attributes: Iterable<string>): void => {
      const compared = [...attributes].filter((name) => mailed.has(name));
      typed = including(typed, compared);
      if (link.holders.size > 0 || pageLooks)
        stale = including(stale, compared);
      if (link.unproven.size > 0 || link.proven.size > 0)
        retyped = including(retyped, compared);
    };
    // what was chosen on the path, and which inner journeys left an account behind when they failed
    let { chosen, left } = link;
    for (const member of members) {
      const effect = identityEffect(member);
      naming ||= effect.named;
      chosen ||= effect.named;
      spoiled ||=
        member.row.nodeClass === 'opaque' ||
        !LINK_KEEPING_NODE_TYPES.has(member.type) ||
        (inPage && effect.lookup !== undefined);
      given(effect.collected);
      if (member.type === INNER_TREE_NODE_TYPE) {
        const tree = configs.get(member.id)?.tree;
        const facts = factsOf(tree, exit);
        const found = [...facts.holders].map((name) =>
          mailed.has(name) ? name : null
        );
        // what a failed attempt leaves behind is told apart from what was chosen on the path
        if (facts.named || found.length) {
          if (exit === 'failure') left = including(left, [String(tree)]);
          else chosen = true;
        }
        // as for a lookup of this journey: one after a bound link by another value than the link proved, or by an
        // address that is collected again, finds an account that the requester chose
        naming ||=
          facts.named ||
          (link.proven.size > 0 &&
            found.some(
              (name) =>
                !link.proven.has(name) ||
                link.retyped.has(name) ||
                facts.typed.has(name)
            ));
        holders = including(holders, found);
        given(facts.typed);
        stale = including(
          stale,
          [...facts.stale].filter((name) => mailed.has(name))
        );
      }
    }
    return {
      ...link,
      named: link.named || naming,
      chosen,
      left,
      blind: link.blind || (link.unheld && unjudged),
      spoiled,
      holders,
      typed,
      stale,
      retyped,
    };
  };

  function run(
    journey: SessionGateJourney,
    stack: string[],
    rules: boolean,
    // search one path only: the answer is what that path alone makes of the journey
    held?: Held,
    // list the other ways of the way that another search of this journey shows, not of the way that this one shows
    wanted?: Wanted
  ): Analysis {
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
      proven: NOTHING,
      retyped: NOTHING,
      unheld: false,
      unproven: NOTHING,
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
    const canReach = (): Set<string> =>
      (reaching ??= leadingTo(journey._id, SUCCESS_NODE_ID));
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
        'definite' | 'unbound' | 'possible' | 'probable' | 'condition' | 'deny',
        number
      >
    > = {};
    const mailed = rules ? mailedBelow.get(journey._id) : undefined;
    const proven = new Set<string>();
    const retyped = new Set<string>();
    let unheld = false;
    const unproven = new Set<string>();
    // the states of the search, numbered, the state that each step of the trail stands at, and the steps that arrive at
    // Success with no gate in the way: what the wires of the ways are made of
    const seen = new Map<string, number>();
    const stateOf: number[] = [];
    const open: number[] = [];
    // the class of each of these arrivals, and those that came through an outcome that should deny
    const classes = new Map<number, WayClass>();
    const denying = new Set<number>();
    const children = new Map<string, Analysis>();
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
      link: NO_LINK,
      parent: -1,
      label: '',
      outcome: '',
      steps: 0,
    });
    let truncated = false;
    while (pending.length) {
      const index = pending.pop();
      const state = trail[index];
      if (state.id === SUCCESS_NODE_ID) {
        for (const name of state.link.relied) proven.add(name);
        // behind a link that is bound, a path is as closed as behind any gate, unless the requester chose the account after
        // the link: whoever passes it with the own mailbox must not reach a session of another account. An account that is
        // made afterwards does not undo the choice. A link that no found account stood behind proves the requester's own
        // mailbox only, so what cannot be judged after it still counts
        if (state.link.proven.size && !state.link.blind && !state.link.named) {
          for (const name of state.link.proven) proven.add(name);
          for (const name of state.link.retyped) retyped.add(name);
          unheld ||= state.link.unheld;
          continue;
        }
        open.push(index);
        // a doubt anywhere on the path wins over a custom gate: the path is possible (review), never probably gated (info)
        const category = state.doubt
          ? 'possible'
          : state.od
            ? 'probable'
            : state.oo
              ? 'possible'
              : state.cond
                ? 'condition'
                : !state.creates &&
                    !state.bound &&
                    onlyUnprovenLinks(state.link)
                  ? 'unbound'
                  : 'definite';
        classes.set(index, category);
        if (state.doubt) sawDoubt = true;
        if (category === 'unbound') {
          for (const email of state.link.unproven) unproven.add(email);
          // what is collected again after a link that is not proven is a choice for the journey that evaluates this one too
          for (const name of state.link.retyped) retyped.add(name);
        }
        const best = found[category];
        if (best === undefined || rank(state) > rank(trail[best]))
          found[category] = index;
        // a wrong wire is only claimed on a path that no opaque node is on
        if ((state.deny || state.link.failed) && !state.oo && !state.od) {
          denying.add(index);
          found.deny ??= index;
        }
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
        ...(mailed ? [linkKey(state.link)] : []),
      ].join('|');
      const reference = references.get(state.id);
      const known = seen.get(key);
      stateOf[index] = known ?? seen.size;
      if (known !== undefined) continue;
      seen.set(key, stateOf[index]);
      if (!reference) continue;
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
      const inPage = PAGE_NODE_TYPES.includes(reference.nodeType);
      // what an inner journey leaves behind depends on the way out of it that is taken
      const passed = (exit?: InnerExit): LinkState =>
        mailed
          ? passing(state.link, reference, members, mailed, exit)
          : state.link;
      const onSuccess = passed(isInner ? 'success' : undefined);
      const onFailure = isInner ? passed('failure') : onSuccess;
      // the attributes by which the nodes of this reference look an account up: a page may hold more than one lookup
      const lookups = mailed
        ? members
            .map((member) => identityEffect(member).lookup)
            .filter((attribute) => attribute !== undefined)
            .map((attribute) => (mailed.has(attribute) ? attribute : null))
        : [];
      const email =
        mailed && !inPage ? mailedBy(state.id, reference) : undefined;
      // the outcomes are followed in the order of their names, so that which of two paths of the same rating the record shows
      // does not depend on the order in which the platform lists them; the last one pushed is searched first
      const edges = Object.entries(reference.connections ?? {}).sort(
        ([left], [right]) => (left < right ? 1 : left > right ? -1 : 0)
      );
      for (const [outcome, target] of edges) {
        if (held && outcome !== held.way[state.steps]) continue;
        let edge = edgeClass(state.id, reference, outcome);
        let nextOo = oo;
        let nextOd = od;
        let nextDoubt = doubt;
        let link = lower(outcome) === 'true' ? onSuccess : onFailure;
        let taken: Inner | undefined;
        if (lookups.length) {
          const looked = inPage || lower(outcome) !== 'false';
          // an account that is found after a bound link by another value than the one the link proved is one that the
          // requester chose
          const chosen =
            looked &&
            link.proven.size > 0 &&
            lookups.some(
              (name) => !link.proven.has(name) || link.retyped.has(name)
            );
          link = {
            ...link,
            asked: lookups[lookups.length - 1],
            holders: looked ? including(link.holders, lookups) : link.holders,
            chosen: link.chosen || looked,
            named: link.named || chosen,
          };
        }
        // once an account is made, what a node that cannot be judged did before it does not count; only the outcome that
        // says so tells that one was made
        if (
          mailed &&
          reference.nodeType === CREATE_OBJECT_NODE_TYPE &&
          lower(outcome) === 'created'
        )
          link = { ...link, blind: false };
        if (email !== undefined) {
          // a bound link is followed all the same: what it protects is decided where the path reaches Success
          if (boundByValue(link, email))
            link = {
              ...link,
              proven: including(link.proven, [email]),
              unheld: link.holders.size === 0,
            };
          else if (!requesterChose(link, email))
            link = { ...link, unproven: including(link.unproven, [email]) };
        }
        if (isInner) {
          const tree = configs.get(state.id)?.tree;
          // only a name that is text can be a journey; what a path was answered before is answered again when it is walked
          const inner = typeof tree === 'string' ? tree : undefined;
          const child =
            (held ?? wanted)?.children?.get(inner) ??
            analyze(tree, stack, rules);
          if (inner !== undefined) children.set(inner, child);
          // a link of the inner journey is bound to what that journey looked up: it says nothing about an account that was
          // named or found before it, or that a node whose effect is not known may have set
          // what a failed attempt of the same journey left counts only when that journey can succeed with it still there
          const uncovered =
            child.proven.size > 0 &&
            (state.link.chosen ||
              [...state.link.left].some(
                (name) => name !== tree || canKeepAccount(name)
              ) ||
              state.oo ||
              state.od ||
              state.doubt);
          const judged = uncovered ? analyze(tree, stack, false) : child;
          if (inner !== undefined && lower(outcome) === 'true')
            taken = { name: inner, rules: rules && !uncovered };
          // an inner journey that is judged without the link rules claims no wrong wire of an attempt before it
          if (uncovered) link = { ...link, failed: false };
          if (lower(outcome) === 'true') {
            // an inner journey that depends on a link but is not gated as a whole: the paths through it depend on it too
            if (
              judged.verdict !== 'GATED' &&
              judged.verdict !== 'UNGATED_DEFINITE'
            )
              link = { ...link, relied: including(link.relied, judged.proven) };
            if (judged.verdict === 'GATED') {
              if (judged.proven.size)
                // gated by a link: what the parent does next can still choose another account. Only that counts, and what
                // the inner journey collects again after its link, not what it collected before it
                link = {
                  ...state.link,
                  failed: false,
                  spoiled: true,
                  proven: including(state.link.proven, judged.proven),
                  retyped: including(state.link.retyped, judged.retyped),
                  unheld: judged.unheld,
                };
              else edge = 'pass';
            } else if (judged.verdict === 'PROBABLY_GATED') {
              nextOd = true;
              // an inner journey that cannot be judged counts as such a node does
              link = { ...link, blind: link.blind || link.unheld };
            } else if (judged.verdict === 'EMAIL_LINK_NOT_BOUND')
              link = {
                ...link,
                unproven: including(link.unproven, judged.unproven),
                retyped: including(link.retyped, judged.retyped),
              };
            else if (judged.verdict !== 'UNGATED_DEFINITE') {
              nextOo = true;
              // a journey that cannot be resolved, or that rests on a doubt itself, makes the path a doubt
              if (judged.doubt) nextDoubt = true;
              link = { ...link, blind: link.blind || link.unheld };
            }
          } else if (judged.verdict === 'GATED') {
            if (!judged.proven.size) edge = 'deny';
            // the failed outcome of a journey that a link gates is a wrong wire as with any gate, when no gate is passed
            // after it and the journey can fail at all. Behind a bound link that was passed before, only a failed attempt
            // that lets the requester choose an account itself is one
            else if (canFail(String(tree))) {
              const failedFacts = factsOf(tree, 'failure');
              const chooses =
                failedFacts.named ||
                (failedFacts.holders.size > 0 && failedFacts.typed.size > 0);
              if (!state.link.proven.size || chooses)
                link = { ...link, failed: true };
            }
          }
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
          link,
          parent: index,
          label: stepLabel(reference, outcome),
          outcome,
          steps: state.steps + 1,
          ...(taken ? { inner: taken } : {}),
        });
      }
      if (truncated) break;
    }

    const wayOf = (index: number): string[] => {
      const outcomes: string[] = [];
      for (let at = index; at > 0; at = trail[at].parent)
        outcomes.push(trail[at].outcome);
      return outcomes.reverse();
    };

    const pathOf = (index: number): string[] => {
      const labels: string[] = [];
      for (let at = index; at > 0; at = trail[at].parent)
        labels.push(trail[at].label);
      labels.reverse();
      return cutPath(labels);
    };

    /** Whether the choices of a node are told apart: not those of a Choice Collector. */
    const isChoice = (id: string): boolean =>
      membersOf(id, references.get(id)).some(
        ({ type }) => type === CHOICE_COLLECTOR_NODE_TYPE
      );

    /** A step as two ways are told apart: by what it reads as, but the choices of a Choice Collector that lead to one node are one step. */
    const markOf = (index: number): WayMark => {
      const { id, parent, label } = trail[index];
      const node = trail[parent].id;
      return {
        node,
        same: isChoice(node)
          ? `${stepLabel(references.get(node), '')} ${id}`
          : label,
      };
    };

    /** The way of an arrival, step by step, as two ways are told apart. */
    const marksOf = (index: number): WayMark[] => {
      const marks: WayMark[] = [];
      for (let at = index; at > 0; at = trail[at].parent)
        marks.push(markOf(at));
      return marks.reverse();
    };

    /** The other ways of the class of the way that is shown: every step of the search counts, so that ways that meet again are each found. */
    const othersOf = ({
      class: asked,
      rank: serious,
      shown,
    }: Sought): Others => {
      const steps: WayStep[] = [];
      // backwards, so that the outcomes of a node come in the order of their names, as the search followed them
      for (let index = trail.length - 1; index > 0; index--) {
        const { id, parent, label } = trail[index];
        const arrival = id === SUCCESS_NODE_ID;
        if (
          arrival
            ? (asked === 'deny'
                ? !denying.has(index)
                : classes.get(index) !== asked) || rank(trail[index]) < serious
            : stateOf[index] === undefined
        )
          continue;
        steps.push({
          ...markOf(index),
          from: stateOf[parent],
          label,
          ...(arrival ? { rank: rank(trail[index]) } : { to: stateOf[index] }),
        });
      }
      const { ways, more, minimum } = findOtherWays(steps, shown, {
        maxListed: limits.maxOtherPaths,
        maxWays: limits.maxWays,
        maxWork: limits.maxWayWork,
      });
      // a search of the journey that was cut short followed only some of its steps
      return {
        paths: ways.map(cutPath),
        more,
        minimum: minimum || truncated,
      };
    };

    /**
     * The wires that lie on a way to an arrival that counts, and the inner
     * journeys that those ways take: the edges of the search walked back from
     * those arrivals, so that every way counts and not only the one that was
     * found first.
     */
    const waysFound = (): Ways => {
      const wires = new Map<string, Wire>();
      const inners = new Map<string, Inner>();
      if (!open.length) return { wires, inners };
      // the states that lead to each state, and those that lead to an arrival
      const before: number[][] = [];
      for (let index = 1; index < trail.length; index++) {
        const state = stateOf[index];
        if (state !== undefined)
          (before[state] ??= []).push(stateOf[trail[index].parent]);
      }
      const leading = new Set<number>();
      for (const index of open)
        if (trail[index].parent >= 0) leading.add(stateOf[trail[index].parent]);
      // a set that is added to while it is walked: what is added is walked too
      for (const state of leading)
        for (const from of before[state] ?? []) leading.add(from);

      const arrivals = new Set(open);
      const found = new Map<
        string,
        { from: string; outcome: string | null; to: string; label: string }
      >();
      for (let index = 0; index < trail.length; index++) {
        if (!arrivals.has(index) && !leading.has(stateOf[index])) continue;
        const { id: to, parent, outcome, label, inner } = trail[index];
        if (inner) inners.set(JSON.stringify([inner.name, inner.rules]), inner);
        if (parent < 0) {
          const first = references.get(to);
          found.set('', {
            from: '',
            outcome: null,
            to,
            label: `[entry]${first ? `${text(first.displayName)}[${text(first.nodeType)}]` : ''}`,
          });
          continue;
        }
        const from = trail[parent].id;
        const told = isChoice(from) ? null : outcome;
        const key = JSON.stringify([from, told, to]);
        const held = found.get(key);
        // of the choices that lead to one node, the label of the first by name
        if (!held || label < held.label)
          found.set(key, { from, outcome: told, to, label });
      }
      for (const { from, outcome, to, label } of found.values())
        wires.set(securityWireHash(from, outcome, to), { from, label });
      return { wires, inners };
    };

    const chosen =
      found.definite ??
      found.unbound ??
      found.possible ??
      found.probable ??
      found.condition;
    let verdict: SessionGateVerdict =
      found.definite !== undefined
        ? 'UNGATED_DEFINITE'
        : found.unbound !== undefined
          ? 'EMAIL_LINK_NOT_BOUND'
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
    const pathAt = found.deny ?? shownAt;
    let path = pathAt !== undefined ? pathOf(pathAt) : [];
    const way = pathAt !== undefined ? wayOf(pathAt) : undefined;
    const shownClass: WayClass | undefined =
      found.deny !== undefined
        ? 'deny'
        : conditionFirst
          ? 'condition'
          : VERDICT_CLASSES.find((one) => found[one] !== undefined);
    // a journey that is not verified shows a note in the place of a path, so that there is no other way to it either
    const unverified = truncated && verdict !== 'UNGATED_DEFINITE';
    const sought =
      pathAt === undefined || unverified
        ? undefined
        : {
            class: shownClass,
            rank: rank(trail[pathAt]),
            shown: marksOf(pathAt),
          };
    const listing = wanted?.sought ?? sought;
    if (unverified) {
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
      sought,
      // a record never lists the ways of a search without the link rules, or of one path
      others: rules && !held && listing ? othersOf(listing) : undefined,
      opaqueNodes,
      proven,
      retyped,
      unheld,
      unproven,
      way,
      children,
      // never of a search that was cut short, or of one path: neither holds every way
      ways: options.ways && !held && !truncated ? waysFound() : undefined,
    };
  }

  /**
   * What the record says of a journey with a mailed link below it. A finding that the link rules did not change must not
   * look changed, because a baseline tells by its evidence whether it did: the record is the one that the journey has
   * without the rules where its path, walked again under them, is still open, a wrong wire or not as before, and still
   * rated so.
   */
  const standing = (
    journey: SessionGateJourney,
    plain: Analysis,
    judged: Analysis
  ): Analysis => {
    // a wrong wire that only the rules claim is a finding of its own
    if (judged.denyReachesSuccess && !plain.denyReachesSuccess) return judged;
    if (!plain.way) return judged;
    const again = run(journey, [journey._id], true, {
      way: plain.way,
      children: judged.children,
    });
    if (again.denyReachesSuccess !== plain.denyReachesSuccess) return judged;
    // the path gives the verdict that it gave; beside a wrong wire the verdict stands also where another open path gives
    // it, or where all that came after the failed gate is a link that is not proven, which takes nothing from that
    const stands =
      again.shown === plain.shown ||
      (plain.denyReachesSuccess &&
        (judged.shown === plain.shown ||
          (plain.shown === 'UNGATED_DEFINITE' &&
            again.shown === 'EMAIL_LINK_NOT_BOUND')));
    return stands ? plain : judged;
  };

  /** What the name of an inner journey puts before the label of each of its wires. */
  const prefixes = new Map<string, string>();
  const prefixOf = (name: string): string => {
    let prefix = prefixes.get(name);
    if (prefix === undefined) prefixes.set(name, (prefix = `${text(name)}: `));
    return prefix;
  };

  /**
   * The wires of the ways of a journey: its own, and those of every inner
   * journey that one of its ways takes, as it was judged there. Nothing when
   * one of them cannot be told whole, when they are nested deeper than the
   * analysis follows, or when there are more than a record says.
   */
  const waysOf = (name: string): Map<string, Wire> | undefined => {
    const wires = new Map<string, Wire>();
    const queue: (Inner & { depth: number })[] = [
      { name, rules: true, depth: 1 },
    ];
    const queued = new Set([JSON.stringify([name, true])]);
    // by name, so that journeys that evaluate each other hold each other's ways whichever of them was analysed first
    for (const { name: one, rules, depth } of queue) {
      if (!journeys.has(one)) continue;
      const { ways } = analyze(one, [], rules);
      if (!ways) return undefined;
      for (const [hash, wire] of ways.wires)
        if (!wires.has(hash))
          wires.set(
            hash,
            one === name
              ? wire
              : { from: wire.from, label: `${prefixOf(one)}${wire.label}` }
          );
      if (wires.size > limits.maxWires) return undefined;
      for (const [key, inner] of ways.inners)
        if (!queued.has(key)) {
          if (depth >= limits.maxNesting) return undefined;
          queued.add(key);
          queue.push({ ...inner, depth: depth + 1 });
        }
    }
    return wires.size ? wires : undefined;
  };

  /**
   * The members of a record that say the other ways beside its path: none when
   * there is nothing to say. The paths of a record are bounded together, so that
   * a finding stays small whatever the names of the steps are.
   */
  const saidOfOthers = (
    path: string[],
    others: Others | undefined
  ): Pick<
    SessionGateRecord,
    'otherPaths' | 'morePaths' | 'morePathsIsMinimum'
  > => {
    if (!others) return {};
    const bytes = (way: string[]): number =>
      Buffer.byteLength(JSON.stringify(way));
    let size = bytes(path);
    let listed = 0;
    for (; listed < others.paths.length; listed++) {
      size += bytes(others.paths[listed]);
      if (size > limits.maxPathBytes) break;
    }
    const more = others.more + others.paths.length - listed;
    if (!listed && !more && !others.minimum) return {};
    return {
      otherPaths: others.paths.slice(0, listed),
      morePaths: more,
      ...(others.minimum ? { morePathsIsMinimum: true } : {}),
    };
  };

  /** The members of a record that say its ways. */
  const saidOfWays = (
    wires: Map<string, Wire>
  ): Pick<SessionGateRecord, 'wires' | 'labels' | 'multipleWays'> => {
    const sorted = [...wires].sort(([left], [right]) =>
      left < right ? -1 : 1
    );
    // the nodes that a wire leaves: one that two leave is a choice between ways
    const left = new Set<string>();
    let multipleWays = false;
    for (const [, { from }] of sorted)
      if (from !== '') {
        multipleWays ||= left.has(from);
        left.add(from);
      }
    return {
      wires: sorted.map(([hash]) => hash),
      labels: Object.fromEntries(
        sorted.map(([hash, { label }]) => [hash, label])
      ),
      ...(multipleWays ? { multipleWays } : {}),
    };
  };

  const names = [...journeys.keys()].sort();
  // the answers without the link rules come first, for every journey and in one order, so that they are exactly the
  // answers that there were before the rules; then every answer with them, before a path is walked again
  if (mailedBelow.size) for (const name of names) analyze(name, [], false);
  for (const name of names) analyze(name, []);
  return names.map((name) => {
    const journey = journeys.get(name);
    const judged = analyze(name, []);
    const result = mailedBelow.has(name)
      ? standing(journey, analyze(name, [], false), judged)
      : judged;
    // the other ways are those of the rules too: where the record keeps the path that there was before them, they are
    // searched again for that path, with the inner journeys answered as they were for the rules
    const others =
      result === judged
        ? judged.others
        : result.sought &&
          run(journey, [name], true, undefined, {
            sought: result.sought,
            children: judged.children,
          }).others;
    // the ways are those of the rules, also where the record keeps the path that there was before them
    const wires = options.ways ? waysOf(name) : undefined;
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
      ...saidOfOthers(result.path, others),
      opaqueNodes: result.opaqueNodes,
      passwordGate: passwordGate(name),
      antiAutomationSignal: antiAutomationSignal(name),
      ...(wires ? saidOfWays(wires) : {}),
    };
  });
}
