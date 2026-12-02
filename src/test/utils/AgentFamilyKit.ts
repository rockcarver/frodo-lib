import axios, {
  AxiosError,
  AxiosHeaders,
  type AxiosAdapter,
  type AxiosRequestConfig,
  type AxiosResponse,
} from 'axios';
import StateImpl, { type State } from '../../shared/State';
import { type StubAnswer } from './StubAdapter';

/**
 * What the tests of the types of the agents family share: a tenant that answers each request by what it is (the verb and the
 * path), and not by its place in a list, so that a test says what the tenant knows and then what was asked of it. Test-only:
 * nothing here touches a tenant, a file or the real home.
 */

/** One answer of a route: a plain answer, or a function of the request (the body is parsed JSON when it was JSON). */
export type Route =
  | StubAnswer
  | ((request: { method: string; path: string; body: unknown }) => StubAnswer);

/** A tenant that a test talks to through axios. */
export type RoutedTenant = {
  /** The state that the functions under test are given; its token has the scope that the tenant was made with. */
  state: State;
  /** The requests the tenant has seen, one line for each: the verb and the path with its query (`GET /am/json/...`). */
  seen(): string[];
  /** Every request the tenant has seen, with its body as it went out. */
  requests(): { method: string; path: string; body: unknown }[];
  /** Change what the tenant answers from now on (a key is `VERB path`); a route that is set to `undefined` is removed. */
  route(routes: Record<string, Route | undefined>): void;
};

let hostCounter = 0;

/** The text of a url without its origin: the path and the query, as they were sent. */
const pathOf = (url: string): string => {
  const parsed = new URL(url);
  return url.slice(parsed.origin.length);
};

/** The body of a request as it went out: JSON text is parsed, anything else is kept. */
const bodyOf = (data: unknown): unknown => {
  if (typeof data !== 'string') return data;
  try {
    return JSON.parse(data);
  } catch {
    return data;
  }
};

/**
 * A tenant with a host of its own (the list of agent types is kept for each host, realm and deployment for the life of the
 * process, so that two tests never share it), a bearer token with the scope given, and a table of routes. A request that no route
 * answers is answered with 599, which no code of the library treats as a normal answer, and is kept like every other request.
 * @param {Record<string, Route>} routes what the tenant answers, by `VERB path`; the path is the url without its origin (a key that ends with `*` answers every request that starts with the text before it, when no exact key does)
 * @param {{ scope?: string; deployment?: string }} options the scope of the token (default: all of Access Management and of IDM) and the deployment type (default: `cloud`)
 * @returns {RoutedTenant} the tenant
 */
export function routedTenant(
  routes: Record<string, Route | undefined>,
  { scope = 'fr:am:* fr:idm:*', deployment = 'cloud' } = {}
): RoutedTenant {
  hostCounter += 1;
  const state = StateImpl({
    host: `https://openam-matrix-${hostCounter}.example.com/am`,
  });
  state.setDeploymentType(deployment);
  // the scope of the token is checked before a request is sent only when the token is the credential of the requests
  state.setUseBearerTokenForAmApis(true);
  state.setBearerTokenMeta({
    access_token: 'sample-bearer-token',
    token_type: 'Bearer',
    scope,
    expires_in: 3600,
    expires: Date.now() + 60 * 60 * 1000,
  } as never);
  const table = new Map(Object.entries(routes));
  const requests: { method: string; path: string; body: unknown }[] = [];
  const adapter: AxiosAdapter = async (config: AxiosRequestConfig) => {
    const method = String(config.method).toUpperCase();
    const path = pathOf(config.url as string);
    const request = { method, path, body: bodyOf(config.data) };
    requests.push(request);
    // a key that ends with `*` answers every request whose line starts with the text before it, when no exact key answers
    const key = `${method} ${path}`;
    const route =
      table.get(key) ??
      [...table.entries()].find(
        ([candidate]) =>
          candidate.endsWith('*') && key.startsWith(candidate.slice(0, -1))
      )?.[1];
    const answer: StubAnswer =
      route === undefined
        ? { status: 599, data: { message: 'no route for this request' } }
        : typeof route === 'function'
          ? route(request)
          : route;
    const response: AxiosResponse = {
      status: answer.status ?? 200,
      statusText: 'sample status',
      headers: new AxiosHeaders(answer.headers ?? {}),
      config: config as AxiosResponse['config'],
      data: answer.data ?? {},
    };
    if (response.status >= 400) {
      throw new AxiosError(
        `Request failed with status code ${response.status}`,
        response.status >= 500 ? 'ERR_BAD_RESPONSE' : 'ERR_BAD_REQUEST',
        config as AxiosResponse['config'],
        undefined,
        response
      );
    }
    return response;
  };
  axios.defaults.adapter = adapter;
  return {
    state,
    seen: () => requests.map(({ method, path }) => `${method} ${path}`),
    requests: () => [...requests],
    route: (more) => {
      for (const [key, route] of Object.entries(more)) {
        if (route === undefined) table.delete(key);
        else table.set(key, route);
      }
    },
  };
}

/** The base of the paths of Access Management, for a realm: `/am/json/realms/root/realms/<realm>` (or `/am/json/realms/root` for the root realm). */
export const amRealm = (realm: string): string =>
  realm === '/'
    ? '/am/json/realms/root'
    : `/am/json/realms/root/realms/${realm}`;

/** The route of the request that lists the realms of a deployment, and its answer. */
export const REALMS_ROUTE =
  'GET /am/json/global-config/realms/?_queryFilter=true';

/**
 * The answer of the list of realms.
 * @param {string[]} names the names of the realms (`/` for the root realm)
 * @returns {StubAnswer} the answer
 */
export const realmsAnswer = (...names: string[]): StubAnswer => ({
  data: {
    result: names.map((name) => ({
      _id: name,
      name,
      parentPath: name === '/' ? null : '/',
      active: true,
    })),
  },
});

/** The route that asks a realm for the agent types it offers, and its answer for the given type ids. */
export const typesRoute = (realm: string): string =>
  `POST ${amRealm(realm)}/realm-config/agents?_action=getAllTypes`;

/**
 * The answer of the list of agent types.
 * @param {string[]} ids the ids of the types that the realm offers
 * @returns {StubAnswer} the answer
 */
export const typesAnswer = (...ids: string[]): StubAnswer => ({
  data: {
    result: ids.map((id) => ({
      _id: id,
      name: `${id} Agents`,
      collection: true,
    })),
  },
});

/**
 * The answer of a list of objects.
 * @param {unknown[]} objects the objects
 * @returns {StubAnswer} the answer
 */
export const listAnswer = (...objects: unknown[]): StubAnswer => ({
  data: {
    result: objects,
    resultCount: objects.length,
    pagedResultsCookie: null,
  },
});

// ── The AI agents: an Access Management object and an IDM identity with privileges ──────────────────────────────────

/** The answer of the schema of the identity of an AI agent, as far as the code reads it. */
export const AI_IDENTITY_SCHEMA = {
  properties: {
    _id: { type: 'string' },
    name: { type: 'string' },
    description: { type: 'string' },
    oauth2ClientId: { type: 'string' },
    customAttributes: { type: 'object' },
    owners: { type: 'array', items: { type: 'relationship' } },
    privileges: { type: 'array', items: { type: 'relationship' } },
  },
};

/** The answer of the schema of a privilege of an AI agent: the members that the tenant derives are virtual. */
export const AI_PRIVILEGE_SCHEMA = {
  properties: {
    _id: { type: 'string' },
    description: { type: 'string' },
    permissions: { type: 'array' },
    agent: { type: 'relationship' },
    resource: { type: 'relationship' },
    subjectGroups: { type: 'array', items: { type: 'relationship' } },
    subjects: { type: 'array', items: { type: 'relationship' } },
    agentID: { type: 'string', isVirtual: true },
    agentOAuth2ClientId: { type: 'string', isVirtual: true },
    resourceData: { type: 'object', isVirtual: true },
    subjectIDs: { type: 'array', isVirtual: true },
  },
};

/** What a tenant holds of the AI agents of a realm: the golden entities of a realm are this. */
export type AiAgentsOfRealm = {
  agents: { _id: string; [key: string]: unknown }[];
  identities: { _id: string; [key: string]: unknown }[];
  privileges: { _id: string; [key: string]: unknown }[];
  users: Record<string, string>;
  applications: Record<string, string>;
};

/** The path of an IDM request for the managed objects of a type of a realm, with the query that the library sends. */
export const idmQueryPath = (
  type: string,
  filter: string,
  fields: string[]
): string =>
  `/openidm/managed/${type}?_queryFilter=${encodeURIComponent(filter)}&_pageSize=1000&_fields=${fields.join(',')}`;

/**
 * The routes of a pull of the AI agents of one realm, and the requests that the pull makes, in the order that it makes them: the
 * question about the agent types, the list of the AI agents, each agent by its id, then (only when an agent has an identity) the
 * two schemas and the two lists of the identities and the privileges, and the names of the users and the applications that they
 * name, one request for each kind.
 * @param {string} realm the realm
 * @param {AiAgentsOfRealm} data what the realm holds
 * @param {{ ids?: string[] }} options the ids that were asked for (no list is read then)
 * @returns {{ routes: Record<string, Route>; requests: string[] }} what the tenant answers, and what is asked of it
 */
export function aiAgentPullRoutes(
  realm: string,
  data: AiAgentsOfRealm,
  { ids }: { ids?: string[] } = {}
): { routes: Record<string, Route>; requests: string[] } {
  const base = `${amRealm(realm)}/realm-config/agents/AIAgent`;
  const types = typesRoute(realm);
  const list = `GET ${base}?_queryFilter=true`;
  const routes: Record<string, Route> = {
    [types]: typesAnswer('AIAgent', 'WebAgent'),
    [list]: listAnswer(...data.agents.map(({ _id }) => ({ _id }))),
  };
  const requests = [types];
  if (ids === undefined) requests.push(list);
  const read = ids ?? data.agents.map(({ _id }) => _id);
  const found: typeof data.agents = [];
  for (const id of read) {
    const single = `GET ${base}/${id}`;
    const agent = data.agents.find((candidate) => candidate._id === id);
    routes[single] = agent
      ? { data: agent }
      : { status: 404, data: { message: 'Not Found' } };
    requests.push(single);
    if (agent) found.push(agent);
  }
  const uidOf = (agent: Record<string, unknown>): string | undefined => {
    const uid = agent['aiAgentIdentityUid'] as
      string | { value?: string } | undefined;
    return typeof uid === 'string' ? uid : uid?.value;
  };
  if (!found.some((agent) => uidOf(agent))) return { routes, requests };
  const identityType = `${realm}_aiagent`;
  const privilegeType = `${realm}_aiagentprivilege`;
  const identityFields = Object.keys(AI_IDENTITY_SCHEMA.properties);
  const privilegeFields = Object.keys(AI_PRIVILEGE_SCHEMA.properties);
  const identityList = `GET ${idmQueryPath(identityType, 'true', identityFields)}`;
  const privilegeList = `GET ${idmQueryPath(privilegeType, 'true', privilegeFields)}`;
  routes[`GET /openidm/schema/managed/${identityType}`] = {
    data: AI_IDENTITY_SCHEMA,
  };
  routes[identityList] = {
    data: { result: data.identities, pagedResultsCookie: null },
  };
  routes[`GET /openidm/schema/managed/${privilegeType}`] = {
    data: AI_PRIVILEGE_SCHEMA,
  };
  routes[privilegeList] = {
    data: { result: data.privileges, pagedResultsCookie: null },
  };
  requests.push(
    `GET /openidm/schema/managed/${identityType}`,
    identityList,
    `GET /openidm/schema/managed/${privilegeType}`,
    privilegeList
  );
  const userIds = new Set<string>();
  const applicationIds = new Set<string>();
  const refIdOf = (reference: unknown): string | undefined =>
    (reference as { _refResourceId?: string } | null)?._refResourceId;
  for (const agent of found) {
    const identity = data.identities.find((i) => i._id === uidOf(agent));
    if (!identity) continue;
    for (const owner of (identity.owners as unknown[]) ?? [])
      userIds.add(refIdOf(owner) as string);
    for (const privilege of data.privileges) {
      if (privilege.agentID !== identity._id) continue;
      for (const subject of (privilege.subjects as unknown[]) ?? [])
        userIds.add(refIdOf(subject) as string);
      const resource = refIdOf(privilege.resource);
      if (resource) applicationIds.add(resource);
    }
  }
  const named = (
    type: string,
    field: string,
    ids: Set<string>,
    names: Record<string, string>
  ) => {
    const sorted = [...ids].sort();
    if (sorted.length === 0) return;
    const filter = sorted
      .map((id) => `_id eq ${JSON.stringify(id)}`)
      .join(' or ');
    const path = `GET ${idmQueryPath(type, filter, ['_id', field])}`;
    routes[path] = {
      data: {
        result: sorted
          .filter((id) => names[id] !== undefined)
          .map((id) => ({ _id: id, [field]: names[id] })),
        pagedResultsCookie: null,
      },
    };
    requests.push(path);
  };
  named(`${realm}_user`, 'userName', userIds, data.users);
  named(`${realm}_application`, 'name', applicationIds, data.applications);
  return { routes, requests };
}
