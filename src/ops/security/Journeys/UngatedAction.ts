import { boundedSecurityText } from '../Safety';
import {
  ACCOUNT_LOCKOUT_NODE_TYPE,
  CREATE_OBJECT_NODE_TYPE,
  createSecurityJourneyGraph,
  PASSWORD_COLLECTOR_NODE_TYPE,
  PATCH_OBJECT_NODE_TYPE,
  SESSION_GATE_LIMITS,
  VALIDATED_PASSWORD_NODE_TYPE,
  type Member,
  type SecurityJourneyGraph,
  type SessionGateJourney,
  type SessionGateLimits,
  type SessionGateNode,
  type SessionGateNodeReference,
  type SessionGateOptions,
  type SessionGateSnapshot,
} from './Analysis';
import { classifyNodeType } from './NodeClassification';

/** What the analysis found of one journey for the unconditional-unlock check. */
export interface LockoutUnlockRecord {
  _id: string;
  /** An Account Lockout node configured to `UNLOCK` is reachable from the entry with nothing before it that proves a credential. */
  lockoutUnlockReachable: boolean;
  /** The reachable path rests on a node the analysis could not read or classify, so it is not shown as definite. */
  lockoutUnlockDoubt: boolean;
  /** The path from the entry to the node; empty when nothing was found. */
  lockoutUnlockPath: string[];
}

/** What the analysis found of one journey for the ungated account-change check. */
export interface AccountChangeRecord {
  _id: string;
  /** A Patch Object node that can write a password collected earlier on the same path, to an account that the path did not just create, is reachable with nothing before it that proves a credential. */
  accountChangeUngated: boolean;
  /** The reachable path rests on a node the analysis could not read or classify, so it is not shown as definite. */
  accountChangeDoubt: boolean;
  /** The path from the entry to the node; empty when nothing was found. */
  accountChangePath: string[];
}

/** The node reference that a candidate target step left, and its own configuration. */
interface TargetContext {
  id: string;
  reference: SessionGateNodeReference;
  config: SessionGateNode | undefined;
}

/** What a step of the walk carries forward: never a step that a proven edge leads to, since such a branch is safe for every check of this shape and is never followed further (see {@link findUngatedTarget}). */
interface UngatedStep {
  id: string;
  /** A node of {@link CREATE_OBJECT_NODE_TYPE} is on the path: a registration, not a takeover of an existing account. */
  creates: boolean;
  /** A node the analysis could not read or classify is on the path. */
  doubt: boolean;
  /** The shared-state keys a password-writing node has put something into on this path. */
  passwords: ReadonlySet<string>;
  parent: number;
  label: string;
  steps: number;
}

/**
 * Walk a journey's own nodes (never into an inner journey, never into a Page's
 * children beyond what {@link SecurityJourneyGraph.membersOf} already folds in
 * for the purpose of classifying an edge) from its entry, looking for a node
 * that `isTarget` accepts with nothing before it on that path that proves a
 * credential. An edge that a gate's pass or a condition outcome leaves (see
 * {@link SecurityJourneyGraph}) is never followed: beyond it the requester is
 * proven, which is never itself a finding of this shape, so the search gains
 * nothing by continuing there. The first target found in that search, in the
 * order the journey's own outcomes sort by name, is returned; there is no
 * "worst path" to choose among here, unlike {@link analyzeSessionGates}, since
 * the question is only ever "does such a path exist". The path returned is
 * bounded like `path` of `SessionGateRecord`, and `doubt` is set when the path
 * rests on a node the analysis could not read or classify, never a reason to
 * call a finding definite.
 *
 * @internal
 */
function findUngatedTarget(
  journey: SessionGateJourney,
  graph: SecurityJourneyGraph,
  limits: Pick<
    SessionGateLimits,
    'maxNodes' | 'maxStates' | 'maxPathSteps' | 'maxTextLength'
  >,
  isTarget: (
    context: TargetContext,
    state: Pick<UngatedStep, 'creates' | 'passwords'>
  ) => boolean
): { path: string[]; doubt: boolean } | undefined {
  const references = new Map(Object.entries(journey.nodes ?? {}));
  // too large to walk with the bounds this analysis keeps: never claimed reachable, so that a huge journey cannot be
  // turned into a false critical finding by a search that only covered a part of it
  if (references.size > limits.maxNodes) return undefined;

  /** A name, type or outcome of a path: masked first, then cut, so that a cut never exposes the start of a secret. */
  const text = (value: unknown): string =>
    boundedSecurityText(String(value ?? '')).slice(0, limits.maxTextLength);
  const stepLabel = (
    reference: SessionGateNodeReference,
    outcome: string
  ): string =>
    `${text(reference.displayName)}[${text(reference.nodeType)}]${text(outcome)}`;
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
  const pathOf = (trail: UngatedStep[], index: number): string[] => {
    const labels: string[] = [];
    for (let at = index; at > 0; at = trail[at].parent)
      labels.push(trail[at].label);
    labels.reverse();
    return cutPath(labels);
  };

  const passwordAttribute = (member: Member): string | undefined => {
    if (member.type === VALIDATED_PASSWORD_NODE_TYPE)
      return (
        graph.configs.get(member.id)?.passwordAttribute?.trim() || 'password'
      );
    if (member.type === PASSWORD_COLLECTOR_NODE_TYPE) return 'password';
    return undefined;
  };

  const trail: UngatedStep[] = [
    {
      id: journey.entryNodeId,
      creates: false,
      doubt: false,
      passwords: NO_PASSWORDS,
      parent: -1,
      label: '',
      steps: 0,
    },
  ];
  const queue: number[] = [0];
  const seen = new Set<string>([stateKey(trail[0])]);
  let states = 0;
  while (queue.length) {
    const index = queue.shift();
    const state = trail[index];
    if (++states > limits.maxStates) return undefined;
    const reference = references.get(state.id);
    if (!reference) continue;
    const config = graph.configs.get(state.id);
    if (isTarget({ id: state.id, reference, config }, state))
      return { path: pathOf(trail, index), doubt: state.doubt };
    const members = graph.membersOf(state.id, reference);
    // an Email Suspend node that does not look the account up may still be a gate: its link can be bound to the account
    // by value (see the email link rule of analyzeSessionGates). This walker does not apply that rule (it would be most of
    // the walker it is built to avoid duplicating), so continuing past such a node, which only ever happens when its edge
    // did not already classify as proven, is a doubt rather than a claim that the path is ungated
    const doubt =
      state.doubt ||
      members.some(
        ({ row }) =>
          row.nodeClass === 'opaque' || row.nodeClass === 'gate-suspend'
      );
    const creates =
      state.creates ||
      members.some(({ type }) => type === CREATE_OBJECT_NODE_TYPE);
    let passwords = state.passwords;
    for (const member of members) {
      const attribute = passwordAttribute(member);
      if (attribute !== undefined && !passwords.has(attribute))
        passwords = new Set([...passwords, attribute]);
    }
    const connections = reference.connections ?? {};
    const outcomes = Object.keys(connections).sort();
    for (const outcome of outcomes) {
      const target = connections[outcome];
      if (typeof target !== 'string') continue;
      const edge = graph.edgeClass(state.id, reference, outcome);
      // a gate's pass or condition outcome proves a credential: the rest of this branch is never a finding of this shape
      if (edge === 'pass' || edge === 'cond') continue;
      const next: UngatedStep = {
        id: target,
        creates,
        doubt,
        passwords,
        parent: index,
        label: stepLabel(reference, outcome),
        steps: state.steps + 1,
      };
      const key = stateKey(next);
      if (seen.has(key)) continue;
      seen.add(key);
      trail.push(next);
      queue.push(trail.length - 1);
    }
  }
  return undefined;
}

const NO_PASSWORDS: ReadonlySet<string> = new Set();

/** A step as the search tells two of them apart: by the node it stands at and what it knows, never by the path it took there. */
function stateKey(step: UngatedStep): string {
  return JSON.stringify([
    step.id,
    step.creates,
    step.doubt,
    [...step.passwords].sort(),
  ]);
}

/** Whether an Account Lockout node's own configuration names it `UNLOCK`; anything else, including a configuration that could not be read, is read as not an unlock (see `journey.lockout-not-enforced` and `journey.lockout-realm-fallback-diluted` in `./LockoutCoverage`, which use the complement to look for a lock). */
export const isUnlockAction = (config: SessionGateNode | undefined): boolean =>
  typeof config?.lockAction === 'string' &&
  config.lockAction.trim().toLowerCase() === 'unlock';

const lockoutUnlockTarget = (context: TargetContext): boolean =>
  context.reference.nodeType === ACCOUNT_LOCKOUT_NODE_TYPE &&
  isUnlockAction(context.config);

const accountChangeTarget = (
  context: TargetContext,
  state: Pick<UngatedStep, 'creates' | 'passwords'>
): boolean => {
  if (context.reference.nodeType !== PATCH_OBJECT_NODE_TYPE) return false;
  // the path just created the account: this is registration, not a takeover of an existing one
  if (state.creates) return false;
  // nothing that looks like a password was collected on this path, so there is nothing of that shape for the patch to write
  if (state.passwords.size === 0) return false;
  const ignored = new Set(
    (context.config?.ignoredFields ?? []).map((field) => field.toLowerCase())
  );
  return [...state.passwords].some(
    (attribute) => !ignored.has(attribute.toLowerCase())
  );
};

/**
 * Decide, for every journey of a realm, whether an Account Lockout node
 * configured to `UNLOCK` is reachable from the entry with nothing before it
 * that proves a credential: the structural shape of a universal,
 * unauthenticated account-unlock (live-confirmed against a Cloud development
 * tenant: running such a journey with any password, right or wrong, silently
 * cleared lockout state for the named account). Pure, and shares its graph
 * reading with {@link analyzeSessionGates} through {@link createSecurityJourneyGraph}.
 * Never follows an inner journey's own Account Lockout node from the outer
 * one (an inner journey is analysed in its own right, by its own record, when
 * it is itself callable), and never looks inside a Page for the node, since
 * Account Lockout is an action node that the platform does not collect input
 * alongside.
 *
 * @param snapshot - The journeys and the node configurations that were read.
 * @param options - The classification and limits to use; the defaults for a scan.
 * @returns One record per journey, sorted by name.
 */
export function analyzeLockoutUnlock(
  snapshot: SessionGateSnapshot,
  options: SessionGateOptions = {}
): LockoutUnlockRecord[] {
  const classify = options.classify ?? classifyNodeType;
  const limits: SessionGateLimits = {
    ...SESSION_GATE_LIMITS,
    ...options.limits,
  };
  const graph = createSecurityJourneyGraph(snapshot, classify, limits);
  return [...graph.journeys.keys()].sort().map((name) => {
    const journey = graph.journeys.get(name);
    const found = findUngatedTarget(
      journey,
      graph,
      limits,
      lockoutUnlockTarget
    );
    return {
      _id: name,
      lockoutUnlockReachable: found !== undefined,
      lockoutUnlockDoubt: found?.doubt ?? false,
      lockoutUnlockPath: found?.path ?? [],
    };
  });
}

/**
 * Decide, for every journey of a realm, whether a Patch Object node that can
 * write a password collected earlier on the same path is reachable, to an
 * account the path did not just create, with nothing before it that proves a
 * credential. Unlike the session-gate family (`journey.session-not-gated` and
 * its siblings), this does not require the journey to issue a session: a
 * `noSession` journey is exactly the shape most likely to carry this finding,
 * since it is commonly built to run mid-session for an already-authenticated
 * user and is therefore skipped by every check that asks only "is a session
 * issued here". Pure, and shares its graph reading with
 * {@link analyzeSessionGates} through {@link createSecurityJourneyGraph}.
 *
 * A Patch Object node's own configuration never lists the fields it patches
 * (it patches whatever is in the shared node state, minus `ignoredFields`);
 * this asks instead whether a password-writing node (Validated Password,
 * whose `passwordAttribute` defaults to `password`; Password Collector, which
 * always writes `password`) ran earlier on the same path and named an
 * attribute that `ignoredFields` does not list. A Patch Object node that
 * writes only harmless attributes (a display name, a preference) and a Patch
 * Object node of an account that the same path just created (registration)
 * are both left alone.
 *
 * @param snapshot - The journeys and the node configurations that were read.
 * @param options - The classification and limits to use; the defaults for a scan.
 * @returns One record per journey, sorted by name.
 */
export function analyzeAccountChangeUngated(
  snapshot: SessionGateSnapshot,
  options: SessionGateOptions = {}
): AccountChangeRecord[] {
  const classify = options.classify ?? classifyNodeType;
  const limits: SessionGateLimits = {
    ...SESSION_GATE_LIMITS,
    ...options.limits,
  };
  const graph = createSecurityJourneyGraph(snapshot, classify, limits);
  return [...graph.journeys.keys()].sort().map((name) => {
    const journey = graph.journeys.get(name);
    const found = findUngatedTarget(
      journey,
      graph,
      limits,
      accountChangeTarget
    );
    return {
      _id: name,
      accountChangeUngated: found !== undefined,
      accountChangeDoubt: found?.doubt ?? false,
      accountChangePath: found?.path ?? [],
    };
  });
}
