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
const originalAdapter = axios.defaults.adapter;

/** Put the adapter of axios back; a test file calls it after each test. */
export function restoreAxios(): void {
  axios.defaults.adapter = originalAdapter;
}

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
 * @param {Record<string, Route>} routes what the tenant answers, by `VERB path`; the path is the url without its origin
 * @param {{ scope?: string; deployment?: string }} options the scope of the token (default: all of Access Management) and the deployment type (default: `cloud`)
 * @returns {RoutedTenant} the tenant
 */
export function routedTenant(
  routes: Record<string, Route | undefined>,
  { scope = 'fr:am:*', deployment = 'cloud' } = {}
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
    const route = table.get(`${method} ${path}`);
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
