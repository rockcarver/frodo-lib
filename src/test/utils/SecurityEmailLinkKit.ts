import type {
  SessionGateJourney,
  SessionGateNode,
  SessionGateNodeReference,
  SessionGateSnapshot,
} from '../../ops/security/Journeys/Analysis';
import {
  config,
  FAILURE,
  journey,
  ref,
  snapshot,
  SUCCESS,
} from './SecurityJourneyKit';

/**
 * Journeys for the tests of the email link rules of the journey gating
 * analysis: an Email Suspend node whose link is bound to the account by value,
 * and the shapes that look like it and are not. A journey is written with local
 * node ids, which become ids that are unique in the realm. Everything is made
 * up: the names are sample data and no tenant is involved.
 */

/** One node of a journey: what the tree says of it, and its configuration (and that of the nodes inside it). */
export type Part = (
  id: string,
  local: (target: string) => string
) => { reference: SessionGateNodeReference; nodes: SessionGateNode[] };

/** A journey and the configurations of its nodes. */
export interface Built {
  journey: SessionGateJourney;
  nodes: SessionGateNode[];
}

const wired = (
  connections: Record<string, string>,
  local: (target: string) => string
): Record<string, string> =>
  Object.fromEntries(
    Object.entries(connections).map(([outcome, target]) => [
      outcome,
      local(target),
    ])
  );

/** A node of a type, with its wires and whatever its configuration holds. */
export const node =
  (
    nodeType: string,
    connections: Record<string, string>,
    extra: Partial<SessionGateNode> = {}
  ): Part =>
  (id, local) => ({
    reference: ref(nodeType, wired(connections, local)),
    nodes: [config(id, Object.keys(connections), extra)],
  });

/** An Attribute Collector; no list means a configuration that does not say what it collects. */
export const collects = (attributes: string[] | undefined, to: string): Part =>
  node(
    'AttributeCollectorNode',
    { outcome: to },
    { attributesToCollect: attributes }
  );

/** Identify Existing User by an attribute. */
export const identifies = (
  attribute: string | undefined,
  found: string,
  notFound: string = FAILURE
): Part =>
  node(
    'IdentifyExistingUserNode',
    { true: found, false: notFound },
    { identityAttribute: attribute }
  );

/** An Email Suspend node that mails the address under an attribute and does not look the account up. */
export const suspends = (
  email: string | undefined,
  to: string,
  extra: Partial<SessionGateNode> = {}
): Part =>
  node(
    'EmailSuspendNode',
    { outcome: to },
    { objectLookup: false, emailAttribute: email, ...extra }
  );

/** An Inner Tree Evaluator that names a journey. */
export const evaluates = (
  tree: string,
  onTrue: string,
  onFalse: string = FAILURE
): Part =>
  node('InnerTreeEvaluatorNode', { true: onTrue, false: onFalse }, { tree });

/** A page with the nodes inside it, each a type and what its configuration holds. */
export const page =
  (
    children: [string, Partial<SessionGateNode>?][],
    connections: Record<string, string>
  ): Part =>
  (id, local) => ({
    reference: ref('PageNode', wired(connections, local)),
    nodes: [
      config(id, Object.keys(connections), {
        nodes: children.map(([nodeType], index) => ({
          _id: `${id}~${index}`,
          nodeType,
        })),
      }),
      ...children.map(([, extra], index) =>
        config(`${id}~${index}`, ['outcome'], extra)
      ),
    ],
  });

/** A journey of parts, written with local ids; `entry` is one of them. */
export const built = (
  name: string,
  entry: string,
  parts: Record<string, Part>,
  extra: Partial<SessionGateJourney> = {}
): Built => {
  const local = (target: string): string =>
    target === SUCCESS || target === FAILURE ? target : `${name}.${target}`;
  const nodes: SessionGateNode[] = [];
  const references: Record<string, SessionGateNodeReference> = {};
  for (const [id, part] of Object.entries(parts)) {
    const made = part(local(id), local);
    references[local(id)] = made.reference;
    nodes.push(...made.nodes);
  }
  return { journey: journey(name, local(entry), references, extra), nodes };
};

/** The snapshot of a realm that holds these journeys. */
export const realm = (...journeys: Built[]): SessionGateSnapshot =>
  snapshot(
    journeys.map((one) => one.journey),
    journeys.flatMap((one) => one.nodes)
  );

/**
 * The same realm with no Email Suspend node saying which address it mails: the
 * link rules then never apply, and the analysis answers as it did before there
 * were any.
 */
export const withoutLinkRules = (
  data: SessionGateSnapshot
): SessionGateSnapshot => ({
  ...data,
  nodes: data.nodes.map((configuration) => ({
    ...configuration,
    emailAttribute: undefined,
  })),
});

/** A login that is gated by a password, for a journey that evaluates one. */
export const matrixLogin = built('matrix-login', 'user', {
  user: node('ValidatedUsernameNode', { outcome: 'password' }),
  password: node('ValidatedPasswordNode', { outcome: 'gate' }),
  gate: node('IdentityStoreDecisionNode', { TRUE: SUCCESS, FALSE: FAILURE }),
});

/**
 * A registration that mails a link to the address the requester typed: the page
 * collects the address only, the account is looked up by it, and every way to
 * Success goes through an Email Suspend node with the object lookup off.
 */
export const matrixRegistration = built('matrix-registration', 'form', {
  form: page(
    [
      ['AttributeCollectorNode', { attributesToCollect: ['mail'] }],
      ['AcceptTermsAndConditionsNode'],
    ],
    { outcome: 'lookup' }
  ),
  lookup: identifies('mail', 'active', 'welcome'),
  active: node('AccountActiveDecisionNode', {
    true: 'exists',
    false: 'activate',
  }),
  // found and active: the mail says that the account exists, then the credentials are asked for
  exists: suspends('mail', 'login'),
  login: evaluates('matrix-login', SUCCESS),
  // found and inactive: a link, then a password and the account is updated
  activate: suspends('mail', 'password'),
  password: page([['ValidatedPasswordNode']], { outcome: 'patch' }),
  patch: node('PatchObjectNode', { PATCHED: SUCCESS, FAILURE: FAILURE }),
  // not found: a link, then the account is made
  welcome: suspends('mail', 'create'),
  create: node('CreateObjectNode', { CREATED: SUCCESS, FAILURE: FAILURE }),
});

/** A journey that asks which way to go and evaluates the login or the registration. */
export const matrixMain = built('matrix-main', 'choice', {
  choice: page([['ChoiceCollectorNode']], { login: 'login', register: 'join' }),
  login: evaluates('matrix-login', SUCCESS),
  join: evaluates('matrix-registration', SUCCESS),
});
