/**
 * A tenant in the process that holds journeys, for the tests of the writer of a
 * journey: the list of the trees, each tree, the nodes, what names a journey,
 * and the environment information, with a log of every request. A tree that is
 * written replaces the stored one, so that a later read shows the change. What
 * a test changes (a tree, a holder, the answer of a read) it changes here.
 * Test-only: no recording, no tenant, and every name is made up.
 */
import type { SessionGateSnapshot } from '../../ops/security/Journeys/Analysis';
import type { State } from '../../shared/State';
import { routedTenant, type Route, type RoutedTenant } from './AgentFamilyKit';
import {
  config,
  FAILURE,
  journey,
  ref,
  snapshot,
  SUCCESS,
} from './SecurityJourneyKit';

export const AM = '/am/json/realms/root/realms/alpha';
export const TREES = `${AM}/realm-config/authentication/authenticationtrees/trees`;
export const NODES = `${AM}/realm-config/authentication/authenticationtrees/nodes`;
export const AUTHENTICATION = `${AM}/realm-config/authentication`;

export type Tree = Record<string, unknown>;

/**
 * The journeys of the tests: `alpha-login` asks for a user name and succeeds
 * (the incident), and, unless it is left out, `checkout` evaluates it and asks
 * for a password afterwards, so that `alpha-login` has a caller and `checkout`
 * is gated.
 */
export function incidentRealm({
  caller = true,
  name = 'alpha-login',
}: { caller?: boolean; name?: string } = {}): SessionGateSnapshot {
  const login = journey(name, 'n-user', {
    'n-user': ref('ValidatedUsernameNode', { outcome: SUCCESS }),
  });
  const callerOf = journey('checkout', 'n-inner', {
    'n-inner': ref('InnerTreeEvaluatorNode', {
      true: 'n-password',
      false: FAILURE,
    }),
    'n-password': ref('ValidatedPasswordNode', { outcome: 'n-gate' }),
    'n-gate': ref('IdentityStoreDecisionNode', {
      TRUE: SUCCESS,
      FALSE: FAILURE,
      LOCKED: FAILURE,
      CANCELLED: FAILURE,
      EXPIRED: FAILURE,
    }),
  });
  return snapshot(caller ? [login, callerOf] : [login], [
    config('n-user', ['outcome']),
    ...(caller
      ? [
          config('n-inner', ['true', 'false'], { tree: name }),
          config('n-password', ['outcome']),
          config('n-gate', ['TRUE', 'FALSE', 'LOCKED', 'CANCELLED', 'EXPIRED']),
        ]
      : []),
  ]);
}

export interface JourneyTenant {
  tenant: RoutedTenant;
  state: State;
  /** the stored trees, by name: what the reads answer and what a write replaces */
  trees: Map<string, Tree>;
  /** what the environment information answers; open when it is not changed */
  info: { status?: number; data?: unknown };
  /** the authentication settings, which the read of what names a journey reads */
  authentication: Record<string, unknown>;
  /** the answer to the read of one tree, in place of the stored one */
  treeReads: Map<string, { status?: number; data?: unknown }>;
  /** what the next writes store in place of what they were sent */
  stored?: (body: Tree) => Tree;
  /** the status of the next writes: a write that fails does not store */
  writeStatus?: number;
  /** the requests that wrote */
  puts: () => { path: string; body: unknown }[];
}

const nameOf = (path: string): string =>
  decodeURIComponent(path.slice(path.lastIndexOf('/') + 1).split('?')[0]);

export function journeyTenant(
  realm: SessionGateSnapshot = incidentRealm(),
  { deployment = 'cloud' }: { deployment?: string } = {}
): JourneyTenant {
  const trees = new Map<string, Tree>(
    realm.journeys.map((tree) => [
      tree._id,
      { ...structuredClone(tree), _rev: '1' } as unknown as Tree,
    ])
  );
  const types = new Map<string, string>();
  for (const tree of realm.journeys)
    for (const [id, node] of Object.entries(tree.nodes))
      types.set(id, node.nodeType);
  const nodes = new Map(
    realm.nodes.map((node) => [
      node._id,
      { ...structuredClone(node), _type: { _id: types.get(node._id) } },
    ])
  );
  const made = {
    trees,
    info: {
      data: { immutable: false, locked: false, region: 'eu', tier: 'dev' },
    },
    authentication: { core: { orgConfig: 'ldapService' } },
    treeReads: new Map(),
  } as unknown as JourneyTenant;

  const routes: Record<string, Route> = {
    'GET /environment/info': () => ({
      status: made.info.status,
      data: (made.info.data ?? {}) as never,
    }),
    [`GET ${TREES}?_queryFilter=true`]: () => ({
      data: {
        result: [...made.trees.values()].map((tree) => structuredClone(tree)),
      } as never,
    }),
    [`GET ${AUTHENTICATION}`]: () => ({
      data: structuredClone(made.authentication) as never,
    }),
    'GET /openidm/config/ui/themerealm': {
      data: { realm: { alpha: [] } },
    },
    [`GET ${TREES}/*`]: ({ path }) => {
      const name = nameOf(path);
      const other = made.treeReads.get(name);
      if (other)
        return { status: other.status, data: (other.data ?? {}) as never };
      const tree = made.trees.get(name);
      return tree
        ? { data: structuredClone(tree) as never }
        : { status: 404, data: { code: 404 } as never };
    },
    [`PUT ${TREES}/*`]: ({ path, body }) => {
      if (made.writeStatus)
        return {
          status: made.writeStatus,
          data: { code: made.writeStatus } as never,
        };
      const given = structuredClone(body) as Tree;
      const kept = made.stored ? made.stored(given) : given;
      made.trees.set(nameOf(path), { ...kept, _rev: '2' });
      return { data: structuredClone(made.trees.get(nameOf(path))) as never };
    },
    [`POST ${NODES}?_action=nextdescendents`]: () => ({
      data: {
        result: [...nodes.values()].map((node) => structuredClone(node)),
      } as never,
    }),
    [`GET ${NODES}/*`]: ({ path }) => {
      const node = nodes.get(nameOf(path));
      return node
        ? { data: structuredClone(node) as never }
        : { status: 404, data: { code: 404 } as never };
    },
    // whatever else names a journey holds nothing
    'GET *': { data: { result: [] } },
    'POST *': { data: { result: [] } },
  };
  const tenant = routedTenant(routes, { deployment });
  tenant.state.setServiceAccountId('service-account-1');
  tenant.state.setRealm('alpha');
  tenant.state.setPrintHandler(() => undefined);
  made.tenant = tenant;
  made.state = tenant.state;
  made.puts = () =>
    tenant
      .requests()
      .filter((request) => request.method === 'PUT')
      .map(({ path, body }) => ({ path, body }));
  return made;
}
