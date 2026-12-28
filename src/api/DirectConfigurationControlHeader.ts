/**
 * Direct Configuration Control of PingOne Advanced Identity Cloud: while a session is open, a request to static
 * configuration reads and changes the session's copy of the configuration only when it carries the header
 * `X-Configuration-Type: mutable`; without it a request reaches what the environment serves, which changes when the
 * session is applied. So no request to dynamic configuration may carry it. This is the one place that says which
 * requests are requests to static
 * configuration, and that puts the header on them when the state says so
 * (`state.setDirectConfigurationControl(true)`). It is applied to every request of the library.
 *
 * What is static is what an environment promotion carries (decision record 0015). A request is judged by its path,
 * below the AM or the IDM URL of the tenant; a request to any other server, and every other path of the tenant
 * (the environment API, managed objects, internal roles, policies, OAuth2, IGA, logs), is not one.
 */
import type { AxiosInstance } from 'axios';
import Constants from '../shared/Constants';
import type { State } from '../shared/State';

/** The header that says that a request is for the configuration of a session. */
export const CONFIGURATION_TYPE_HEADER = 'X-Configuration-Type';

/** The value of the header. */
export const MUTABLE_CONFIGURATION_TYPE = 'mutable';

/** The realms of a Cloud tenant, for a path that names its realm without `realms/`. */
const CLOUD_REALMS: ReadonlySet<string> = new Set(['root', 'alpha', 'bravo']);

/** AM paths that are static with everything below them: scripts, script libraries and custom node types. */
const STATIC_AM_ROOTS: ReadonlySet<string> = new Set([
  'scripts',
  'libraries',
  'node-designer',
]);

/** What `global-config` holds that is dynamic: agents, and the servers and sites of a self-managed AM. */
const DYNAMIC_GLOBAL_CONFIG: ReadonlySet<string> = new Set([
  'agents',
  'servers',
  'sites',
]);

/** What `realm-config` holds that is dynamic: agents and OAuth2 clients, and SAML providers. */
const DYNAMIC_REALM_CONFIG: ReadonlySet<string> = new Set(['agents', 'saml2']);

/**
 * The IDM URL of the tenant, as `getIdmBaseUrl` of `ForgeRockUtils` names it. It is written again here because the
 * request layer imports this module: `ForgeRockUtils` imports ops modules, which import the request layer.
 * @param {State} state State object, which holds a host
 * @returns {string} the URL
 */
function idmBaseUrl(state: State): string {
  return state.getIdmHost() || `${new URL(state.getHost()).origin}/openidm`;
}

/**
 * The segments of a path below a base URL.
 * @param {URL} url the URL of the request
 * @param {string} base the base URL, e.g. the AM URL of the tenant
 * @returns {string[] | undefined} the segments, or undefined if the request is not below the base
 */
function segmentsBelow(url: URL, base: string): string[] | undefined {
  if (!base) return undefined;
  const root = new URL(base);
  if (url.origin !== root.origin) return undefined;
  const prefix = `${root.pathname.replace(/\/+$/, '')}/`;
  if (!url.pathname.startsWith(prefix)) return undefined;
  return url.pathname.slice(prefix.length).split('/').filter(Boolean);
}

/**
 * Whether the segments of an AM path, after `json/`, name static configuration.
 * @param {string[]} segments the segments
 * @returns {boolean} true for static configuration
 */
function isStaticAmPath(segments: string[]): boolean {
  let at = 0;
  if (segments[at] === 'realms') {
    while (segments[at] === 'realms') at += 2;
  } else if (CLOUD_REALMS.has(segments[at])) {
    at += 1;
  }
  const [area, kind, child] = segments.slice(at);
  switch (area) {
    case 'global-config':
      return !DYNAMIC_GLOBAL_CONFIG.has(kind);
    case 'realm-config':
      return !(
        DYNAMIC_REALM_CONFIG.has(kind) ||
        (kind === 'federation' && child === 'circlesoftrust')
      );
    default:
      return STATIC_AM_ROOTS.has(area);
  }
}

/**
 * Whether a request is a request to static configuration of the tenant.
 * @param {string} requestUrl the URL of the request, as it is sent
 * @param {State} state State object, which names the AM and the IDM URL of the tenant
 * @returns {boolean} true if the request reads or changes static configuration
 */
export function isStaticConfigurationRequest(
  requestUrl: string,
  state: State
): boolean {
  const host = state.getHost();
  if (!host) return false;
  let url: URL;
  try {
    url = new URL(requestUrl);
  } catch {
    return false;
  }
  const am = segmentsBelow(url, host);
  if (am?.[0] === 'json') return isStaticAmPath(am.slice(1));
  const idm = segmentsBelow(url, idmBaseUrl(state));
  return idm?.[0] === 'config' || idm?.[0] === 'schema';
}

/**
 * Register the header on an instance. It reads the state when a request is sent, not when the instance is made. A
 * deployment that is known not to be Cloud gets no header (a login refuses it), and a value that the request has
 * for the header already (`setConfigurationHeaderOverrides`, or a caller's own) stays.
 * @param {AxiosInstance} instance the instance
 * @param {State} state State object
 */
export function attachDirectConfigurationControlHeader(
  instance: AxiosInstance,
  state: State
): void {
  instance.interceptors.request.use((config) => {
    if (!state.getDirectConfigurationControl()) return config;
    const deploymentType = state.getDeploymentType();
    if (
      deploymentType &&
      deploymentType !== Constants.CLOUD_DEPLOYMENT_TYPE_KEY
    ) {
      return config;
    }
    if (
      !config.headers.has(CONFIGURATION_TYPE_HEADER) &&
      isStaticConfigurationRequest(instance.getUri(config), state)
    ) {
      config.headers.set(CONFIGURATION_TYPE_HEADER, MUTABLE_CONFIGURATION_TYPE);
    }
    return config;
  });
}
