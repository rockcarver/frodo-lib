/**
 * The made-up journeys of the tests of the journeys as a file set: the export of a journey, the answers of a tenant that holds them
 * (a pull) or takes them (a push), and the lines of what such a tenant saw. Shared by the test files of `pullJourneys`,
 * `pushJourneys`, `splitJourneys` and `mergeJourneys` (`src/ops/JourneyOps.ts`).
 */
import {
  amRealm,
  REALMS_ROUTE,
  realmsAnswer,
  routedTenant,
  type Route,
  type RoutedTenant,
} from './AgentFamilyKit';

export type Entity = Record<string, any>;

export const SUCCESS = '70e691a5-1e33-4ac3-a356-e7b6d60d92e0';
export const FAILURE = 'e301438c-0bd0-429c-ab0c-66126501069a';
/** An id of a node of the made-up journeys. */
export const uuid = (n: number): string =>
  `0b0b0b0b-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const TREES = (realm: string) =>
  `${amRealm(realm)}/realm-config/authentication/authenticationtrees/trees`;
export const NODES = (realm: string) =>
  `${amRealm(realm)}/realm-config/authentication/authenticationtrees/nodes`;
export const LIST = (realm: string) => `GET ${TREES(realm)}?_queryFilter=true`;
export const GET_TREE = (realm: string, id: string) =>
  `GET ${TREES(realm)}/${id}`;
export const GET_NODE = (realm: string, type: string, id: string) =>
  `GET ${NODES(realm)}/${type}/${id}`;
export const PUT_TREE = (realm: string, id: string) =>
  `PUT ${TREES(realm)}/${id}`;
export const PUT_NODE = (realm: string, type: string, id: string) =>
  `PUT ${NODES(realm)}/${type}/${id}`;

/** A node of a made-up journey: it declares the two outcomes that the made-up trees connect. */
export const nodeOf = (
  id: string,
  type: string,
  members: Entity = {}
): Entity => ({
  _id: id,
  _rev: '-1',
  _outcomes: [
    { id: 'true', displayName: 'True' },
    { id: 'false', displayName: 'False' },
  ],
  _type: { _id: type, name: type, collection: true },
  ...members,
});

/**
 * The export of a made-up journey with one node, as `exportJourneys` gives it. A journey that needs another journey names it in
 * `calls`: its node is an inner tree evaluator.
 * @param {string} id the id of the journey
 * @param {object} members what differs from the plain journey
 * @param {Entity} members.node members of the node
 * @param {Entity} members.tree members of the tree
 * @param {string} members.calls the id of the journey that the journey needs
 * @param {string} members.nodeId the id of the node
 * @returns {Entity} the export
 */
export function journeyOf(
  id: string,
  {
    node = {},
    tree = {},
    calls,
    nodeId = uuid(1),
  }: { node?: Entity; tree?: Entity; calls?: string; nodeId?: string } = {}
): Entity {
  const type = calls ? 'InnerTreeEvaluatorNode' : 'DataStoreDecisionNode';
  return {
    innerNodes: {},
    nodes: {
      [nodeId]: nodeOf(nodeId, type, calls ? { tree: calls, ...node } : node),
    },
    scripts: {},
    emailTemplates: {},
    socialIdentityProviders: {},
    themes: [],
    saml2Entities: {},
    circlesOfTrust: {},
    variable: {},
    tree: {
      _id: id,
      _rev: '1',
      enabled: true,
      entryNodeId: nodeId,
      nodes: {
        [nodeId]: {
          connections: { true: SUCCESS, false: FAILURE },
          displayName: 'Decision',
          nodeType: type,
          x: 1,
          y: 2,
        },
      },
      staticNodes: {
        startNode: { x: 0, y: 0 },
        [SUCCESS]: { x: 9, y: 0 },
        [FAILURE]: { x: 9, y: 9 },
      },
      ...tree,
    },
  };
}

/** The route of the answer of a pull for the journeys of a realm: the list, each tree and each node. */
export function pullRoutes(
  realms: Record<string, Record<string, Entity>>
): Record<string, Route> {
  const routes: Record<string, Route> = {
    [REALMS_ROUTE]: realmsAnswer(...Object.keys(realms)),
  };
  for (const [realm, journeys] of Object.entries(realms)) {
    routes[LIST(realm)] = {
      data: {
        result: Object.values(journeys).map((journey) => journey.tree),
        resultCount: Object.keys(journeys).length,
      },
    };
    for (const [id, journey] of Object.entries(journeys)) {
      routes[GET_TREE(realm, id)] = { data: structuredClone(journey.tree) };
      for (const node of [
        ...Object.values<Entity>(journey.nodes),
        ...Object.values<Entity>(journey.innerNodes),
      ]) {
        routes[GET_NODE(realm, node._type._id, node._id)] = {
          data: structuredClone(node),
        };
      }
    }
  }
  return routes;
}

/** A tenant that holds the journeys given and answers each read by what it is. */
export function pullTenant(
  realms: Record<string, Record<string, Entity>>,
  more: Record<string, Route | undefined> = {},
  options: { scope?: string; deployment?: string } = {}
): RoutedTenant {
  const tenant = routedTenant({ ...pullRoutes(realms), ...more }, options);
  // the export prints what it prints through the state: this test file is about what the pull gives back
  tenant.state.setPrintHandler(() => undefined);
  return tenant;
}

/**
 * A tenant for a push: the realms that the file set has, the journeys that are installed in each, and every write answered with what
 * it was sent.
 */
export function pushTenant(
  installed: Record<string, string[]> = { alpha: [], bravo: [] },
  more: Record<string, Route | undefined> = {},
  options: { scope?: string; deployment?: string } = {}
): RoutedTenant {
  const routes: Record<string, Route | undefined> = {
    [REALMS_ROUTE]: realmsAnswer(...Object.keys(installed)),
    'PUT *': ({ body }) => ({ data: structuredClone(body) as never }),
  };
  for (const [realm, ids] of Object.entries(installed)) {
    routes[LIST(realm)] = {
      data: {
        result: ids.map((id) => ({ _id: id, enabled: true })),
        resultCount: ids.length,
      },
    };
  }
  const tenant = routedTenant({ ...routes, ...more }, options);
  // the import prints what it prints through the state: this test file is about what the push gives back
  tenant.state.setPrintHandler(() => undefined);
  return tenant;
}

/** The writes that a tenant saw, one line each: the verb and the path. */
export const writeLines = (tenant: RoutedTenant): string[] =>
  tenant.seen().filter((line) => line.startsWith('PUT '));
export const writes = (tenant: RoutedTenant) =>
  tenant.requests().filter(({ method }) => method === 'PUT');

/** What a request that fails with a status answers. */
export const failing = (status: number): Route => ({
  status,
  data: { code: status, message: 'a message of the tenant' },
});

export const text = (value: unknown): string =>
  `${JSON.stringify(value, null, 2)}\n`;

/**
 * Run work while `Object.prototype` holds the members given, and put it back as it was.
 * @param {Record<string, unknown>} members what the prototype holds meanwhile
 * @param {() => T | Promise<T>} work the work
 * @returns {Promise<T>} what the work gives
 */
export async function withPollutedPrototype<T>(
  members: Record<string, unknown>,
  work: () => T | Promise<T>
): Promise<T> {
  for (const [key, value] of Object.entries(members)) {
    Object.defineProperty(Object.prototype, key, {
      value,
      configurable: true,
      writable: true,
    });
  }
  try {
    return await work();
  } finally {
    for (const key of Object.keys(members)) {
      Reflect.deleteProperty(Object.prototype, key);
    }
  }
}
