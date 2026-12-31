import { randomUUID } from 'crypto';
import { Agent as HttpAgent } from 'http';
import axios, {
  AxiosAdapter,
  AxiosError,
  AxiosInstance,
  AxiosProxyConfig,
  AxiosRequestConfig,
  InternalAxiosRequestConfig,
} from 'axios';
import axiosRetry from 'axios-retry';
import {
  curlirizeRequests as _curlirizeRequests,
  curlirizeResponses as _curlirizeResponses,
} from '../ext/axios-curlirize/curlirize';
import type { CurlRedactor } from '../ext/axios-curlirize/lib/CurlHelper';
import { FrodoError } from '../ops/FrodoError';
import {
  assertHasRequiredScope,
  assertPingFederateAvailable,
  InsufficientScopeError,
} from '../ops/RequiredScopesOps';
import Constants from '../shared/Constants';
import { isPqcRequired } from '../shared/PqcPolicy';
import StateImpl, { AmCredentialOverride, State } from '../shared/State';
import { getUserAgent } from '../shared/Version';
import { curlirizeMessage, printMessage } from '../utils/Console';
import { attachSafeSerialization } from '../utils/ErrorSerializationUtils';
import { sleep } from '../utils/FrodoUtils';
import { createHttpsAgent, tlsOptions } from '../utils/HttpsAgentUtils';
import { mergeDeep } from '../utils/JsonUtils';
import { getRateLimitWaitMs } from '../utils/LogApiRateLimitUtils';
import { mockGate } from '../utils/MockGate';
import { attachNameResolutionDiagnosis } from '../utils/NetworkDiagnosisUtils';
import {
  assertPqcTarget,
  enforcePqcRequirement,
  pqcRefusalOf,
} from '../utils/PqcUtils';
import { ProxyAgent, withRequestTimeout } from '../utils/ProxyAgentUtils';
import { attachProxyFailure } from '../utils/ProxyFailureUtils';
import { redirectGuard } from '../utils/RedirectGuard';
import {
  answerWithoutRequestValues,
  maskAnswer,
  maskPrintedError,
  maskRequestBody,
  maskRequestUrl,
  printableAnswerOf,
} from '../utils/RequestOutputUtils';
import {
  isSensitiveHeaderName,
  redactHeaderValue,
} from '../utils/SensitiveDataUtils';
import { attachDirectConfigurationControlHeader } from './DirectConfigurationControlHeader';
import { attachKeptSecretWrite } from './KeptSecretWrite';
import { attachMaskedWrite } from './MaskedWrite';
import { assertRequestPath } from './RequestPathRefusal';
import { attachWriteAnswerGuard } from './WriteAnswerGuard';

export type ResourceConfig = { apiVersion?: string };

export type RetryNothingStrategy = 'nothing';
export type RetryNetworkStrategy = 'network';
export type RetryEverythingStrategy = 'everything';
export type RetryStrategy =
  RetryNothingStrategy | RetryNetworkStrategy | RetryEverythingStrategy;

// Record and replay of HTTP traffic (Polly) is loaded only by a process that sets
// FRODO_MOCK: no build of the library contains the packages it needs, a program
// that records or replays installs them, and a process without FRODO_MOCK never
// uses them. The setup module is imported on demand, so it is evaluated only
// here, and every axios instance waits for it before its first request
// (createAxiosInstance), so no request goes out untouched. A setup that fails,
// for one because the packages are not installed, refuses every request. The
// command line is copied now, because the setup reads it a moment later and the
// program that loaded the library may have changed it in between (a recording is
// named after it).
let mockReady: Promise<void> | undefined;
if (process.env.FRODO_MOCK) {
  const argvAtLoad = [...process.argv];
  mockReady = import('../utils/SetupPollyForFrodoLib').then(
    async ({ setupPollyForFrodoLib }) => {
      await setupPollyForFrodoLib({ state: StateImpl({}), argv: argvAtLoad });
    }
  );
  // A setup that fails rejects the first request with its error. Without a
  // request nobody awaits the promise: this keeps that from being an unhandled
  // rejection that ends the process.
  mockReady.catch(() => {});
  mockGate.ready = mockReady;
}

// all agents
const timeout = 30000;

// agentkeepalive
// Reuse outbound TCP/TLS connections between axios calls. Free (idle) sockets
// are kept open up to maxFreeSockets; set FRODO_NO_KEEPALIVE=1 to restore the
// old behavior (a fresh TCP+TLS handshake per request) for exotic environments
// or proxies that don't tolerate connection reuse. Note: on current Node
// versions (verified on v24), free keep-alive sockets do NOT keep a short-lived
// process (e.g. one-shot CLI commands) alive — the event loop drains and the
// process exits promptly.
//
// One case never reuses a connection, whatever FRODO_NO_KEEPALIVE says: a
// request for an http: target that goes through a proxy (see getHttpAgent()).
const noKeepAlive = ['1', 'true', 'yes'].includes(
  (process.env.FRODO_NO_KEEPALIVE || '').toLowerCase()
);
const keepAlive = !noKeepAlive;
const maxSockets = 500;
const maxFreeSockets = 16;
const keepAliveMsecs = 1000;
const scheduling: 'fifo' | 'lifo' = 'lifo';

const userAgent = getUserAgent();
const transactionId = `frodo-${randomUUID()}`;
let httpAgent, httpsAgent, httpsInsecureAgent, httpsPqcAgent;

/**
 * Helper method to create the shared agent for requests to http: targets
 *
 * A request that goes through a forward proxy must carry the whole URL in its
 * request line and the proxy credentials in `Proxy-Authorization`.
 * http-proxy-agent (which ProxyAgent uses) rewrites both when it opens a connection
 * to the proxy, and not when a request reuses a kept-alive one: the second and
 * every later request on a connection goes out with a path only and without
 * credentials, and the proxy answers 400 or 407 (lib#985). So a request for an
 * http: target that goes through a proxy opens its own connection, as it did
 * before keep-alive was enabled. The options of a ProxyAgent are also the
 * options of the agents it makes for the proxies, hence `keepAlive: false`
 * here; a request that goes straight to its target (no proxy variable, or a
 * host named in NO_PROXY) uses `httpAgent`, which keeps its sockets alive like
 * any other agent of this module. https: targets are not affected: the proxy
 * only carries the bytes of a CONNECT tunnel, and getHttpsAgent() reuses the
 * tunnel.
 * @returns {ProxyAgent} the agent for http: targets
 */
function getHttpAgent(): ProxyAgent {
  if (httpAgent) return httpAgent;
  const agentOptions = {
    maxSockets,
    maxFreeSockets,
    timeout,
    keepAlive,
    keepAliveMsecs,
    scheduling,
  };
  httpAgent = new ProxyAgent({
    ...agentOptions,
    keepAlive: false,
    httpAgent: new HttpAgent(agentOptions),
    // the requirement for post-quantum TLS refuses plain HTTP: here, where
    // every request is decided, a redirect to an http: address included
    checkRequest: (url, proxy) => {
      if (isPqcRequired()) assertPqcTarget(url, proxy);
    },
  });
  return httpAgent;
}

/**
 * The shared pool settings of the agents for https: targets
 */
const httpsPoolOptions = {
  maxSockets,
  maxFreeSockets,
  timeout,
  keepAlive,
  keepAliveMsecs,
  scheduling,
};

/**
 * Helper method to create properly configured httpsAgent
 * @returns {Agent.HttpsAgent} appropriate httpsAgent
 */
function getHttpsAgent(
  allowInsecureConnection: boolean,
  shareAgent: boolean = true
): ProxyAgent {
  if (allowInsecureConnection) {
    if (httpsInsecureAgent && shareAgent) return httpsInsecureAgent;
  } else {
    if (httpsAgent && shareAgent) return httpsAgent;
  }
  const agent = createHttpsAgent({
    ...tlsOptions(allowInsecureConnection, false),
    ...httpsPoolOptions,
  });
  if (shareAgent) {
    if (allowInsecureConnection) httpsInsecureAgent = agent;
    else httpsAgent = agent;
  }
  return agent;
}

/**
 * The shared agent of the requests that are made while post-quantum TLS is
 * required. It is a pool of its own, so that no connection that was made
 * without the requirement is used again while it holds.
 * @returns {ProxyAgent} the agent
 */
function getPqcHttpsAgent(): ProxyAgent {
  httpsPqcAgent ??= createHttpsAgent({
    ...tlsOptions(false, true),
    ...httpsPoolOptions,
  });
  return httpsPqcAgent;
}

/**
 * Get Proxy config
 * @returns {AxiosProxyConfig | false} axios proxy config or false
 */
function getProxy(): AxiosProxyConfig | false {
  return false;
}

/** The adapters that already tell the proxy agent the timeout of their request. */
const timingAdapters = new WeakSet<object>();

/**
 * Have the request sent with its timeout known to the proxy agent (see
 * `withRequestTimeout`).
 * @param {InternalAxiosRequestConfig} config the request
 * @returns {InternalAxiosRequestConfig} the request
 */
function tellProxyAgentTheTimeout(
  config: InternalAxiosRequestConfig
): InternalAxiosRequestConfig {
  // a request that is sent again (retry, renewal of a credential) holds the adapter of the first one
  if (timingAdapters.has(config.adapter as object)) return config;
  // as axios chooses it when it sends a request
  const adapter = axios.getAdapter(config.adapter || axios.defaults.adapter);
  const timed: AxiosAdapter = (sent) =>
    withRequestTimeout(sent.timeout, () => adapter(sent));
  timingAdapters.add(timed);
  config.adapter = timed;
  return config;
}

/**
 * Creates an Axios instance and if retry config is set either on the global state or the request config, then
 * interceptors are applied.
 *
 * Request config takes precedence over any global config. Config is applied in its entirety and not merged.
 * @param {State} state State object
 * @param {AxiosRequestConfig} requestConfig Axios request object
 */
function createAxiosInstance(
  state: State,
  requestConfig: AxiosRequestConfig
): AxiosInstance {
  const axiosInstance = axios.create({
    ...requestConfig,
    // a redirect takes no credential and no body of a write to another server
    beforeRedirect: redirectGuard(requestConfig.beforeRedirect),
  });

  // The request side of curlirize is registered before any other request
  // interceptor of this instance. axios runs request interceptors in the reverse
  // order of their registration, so the curl command is built last, when the
  // request holds the credential that attachCredentialInterceptor puts on it.
  if (state.getCurlirize()) {
    curlirizeRequests(axiosInstance, state);
  }

  // A request to static configuration carries the header of a Direct
  // Configuration Control session when the state says so. Registered right after
  // curlirize, so that it judges the request as the others leave it (also the one
  // a renewed credential or a read of a stored value sends) and the curl command
  // shows the header.
  attachDirectConfigurationControlHeader(axiosInstance, state);

  // A request that waits for its proxy has no socket yet, so its own timeout is
  // not running: the proxy agent is told the timeout, and gives up with it.
  // Registered early, so that it runs after what chooses or replaces the adapter.
  axiosInstance.interceptors.request.use(tellProxyAgentTheTimeout);

  // Record and replay must be set up before the first request of this instance
  // goes out (see mockReady above). Without FRODO_MOCK there is nothing to wait for.
  if (mockReady) {
    axiosInstance.interceptors.request.use(async (config) => {
      await mockReady;
      return config;
    });
  }

  // While post-quantum TLS is required, every request is refused when the
  // connection cannot meet it, and goes out through the HTTP adapter of Node.js
  // over the agents of the library: an instance that was made before the
  // requirement, or with a configuration of the caller, is held to it too.
  // Another adapter, the proxy setting of axios (which sends a request for an
  // https: target to the proxy as it is), a transport of the caller and HTTP/2
  // would each send the request past those agents.
  axiosInstance.interceptors.request.use((config) => {
    if (!state.getRequirePqc()) return config;
    enforcePqcRequirement(state);
    const held = config as typeof config & { transport?: unknown };
    held.adapter = 'http';
    held.proxy = false;
    held.transport = undefined;
    held.httpVersion = 1;
    held.httpAgent = getHttpAgent();
    held.httpsAgent = getPqcHttpsAgent();
    return held;
  });

  // a write that carries the mask of a hidden secret keeps the stored value, or is not sent. It is registered here, so that
  // it runs after the path guard and the credential, which the generators register later
  attachMaskedWrite(axiosInstance);
  // and one that holds a secret of an export that could not be opened, in the same place
  attachKeptSecretWrite(axiosInstance, state);

  const globalRetryConfig = state.getAxiosRetryConfig();
  const requestRetryConfig = requestConfig['axios-retry'];
  if (!!globalRetryConfig || !!requestRetryConfig) {
    axiosRetry(axiosInstance, requestRetryConfig ?? globalRetryConfig);
  }

  // A host name that cannot be resolved says only ENOTFOUND, whether the name is
  // mistyped, DNS is down or the process may not use the network at all. A
  // proxy that refuses the tunnel or cannot be reached is not named by its
  // error either. Both are added to the error here, after axios-retry's
  // handler, so it runs once the retries are over.
  axiosInstance.interceptors.response.use(
    (response) => response,
    async (error) => {
      // every error of a request of this instance passes here before any
      // interceptor that is registered later can hand it on (axios-retry is
      // registered ahead of it and only rejects the same error or sends the
      // request again through the instance): it writes itself as a view and not
      // as the configuration of the request, see ErrorSerializationUtils. A
      // message that says the answer leaves out the values of the request that
      // it repeats, see RequestOutputUtils
      const headerNames = headerOverrideNames(state);
      let answer: { body: unknown } | undefined;
      attachSafeSerialization(
        error,
        headerNames,
        () =>
          (answer ??= {
            body: answerWithoutRequestValues(error, headerNames),
          }).body
      );
      // the proxy the agent chose for this very request, see ProxyFailureUtils
      attachProxyFailure(error);
      await attachNameResolutionDiagnosis(error);
      // a request that the requirement for post-quantum TLS ended says so
      return Promise.reject(
        state.getRequirePqc() ? pqcRefusalOf(error) : error
      );
    }
  );

  return axiosInstance;
}

/**
 * The names of the headers whose values are sensitive although no list says so:
 * the header overrides of the state, which are user-defined and read for every
 * command, and the name of the session cookie (AM takes the session value in a
 * header named like the cookie).
 * @param {State} state State object
 * @returns {string[]} the header names
 */
function headerOverrideNames(state: State): string[] {
  return [
    ...Object.keys(state.getAuthenticationHeaderOverrides() ?? {}),
    ...Object.keys(state.getConfigurationHeaderOverrides() ?? {}),
    state.getCookieName(),
  ].filter((name): name is string => !!name);
}

function isStale(meta?: { expires?: number }): boolean {
  if (!meta || typeof meta.expires !== 'number') return false;
  return meta.expires - Date.now() <= Constants.TOKEN_FRESHNESS_BUFFER_MS;
}

/**
 * Throws the "can't silently refresh" error a stale credential with no
 * refresh path hits. For browser-login sessions specifically, also flags
 * `state.getNeedsReauthentication()` so a caller (frodo-cli, the MCP server)
 * can proactively detect "this session needs a fresh interactive login"
 * without having to parse the thrown error — there is no unattended way to
 * redo a real browser round trip, unlike every other auth mode's silent
 * background re-login.
 */
function throwCannotSilentlyRefresh(
  state: State,
  credentialLabel: string
): never {
  if (state.getAuthMode() === 'interactive') {
    state.setNeedsReauthentication(true);
  }
  throw new FrodoError(
    `Cached ${credentialLabel} has expired and cannot be silently refreshed (auto-refresh is off, or this session's auth mode has no unattended refresh path). Re-authenticate to continue.`
  );
}

/**
 * Resolves the credential header to send with an AM-domain request, at
 * actual send time rather than at axios-instance construction time.
 *
 * @remarks
 * This is what closes the token-cache staleness race: previously,
 * `generateAmApi()` read `state`'s cookie/bearer token once, synchronously,
 * when the axios instance was constructed, with no re-check between then
 * and the request actually going out — fine for one isolated call, but a
 * real gap across the many sequential/parallel calls a single long-running
 * command (or a shell script's several separate `frodo` invocations) can
 * make, since nothing re-validated freshness for calls later in that
 * sequence. Every AM-domain call now re-resolves its own credential here,
 * immediately before it's sent.
 *
 * Browser-login mode (`state.getAmCredentialProvider()`) is handled
 * separately from every other auth mode: cloud browser-mode mints a fresh,
 * short-lived RFC 8693-exchanged token per call rather than reusing a
 * cached one, so it neither participates in nor needs the staleness check
 * below.
 */
async function resolveAmRequestCredential(
  state: State,
  requiredScopes: string[]
): Promise<AmCredentialOverride | null> {
  // Browser-login mode short-circuits everything below: it mints a fresh,
  // short-lived RFC 8693-exchanged token per call rather than reusing a
  // cached one, so there is no cached-meta staleness to check and nothing
  // to refresh — the provider itself performs the exchange (gated by
  // `resolveAvailableScope()` against the exchange client's allow-list) and
  // hands back the header to use.
  const provider = state.getAmCredentialProvider();
  if (provider) {
    return provider(requiredScopes);
  }

  // Every other auth mode reuses one cached credential for the life of the
  // session: a session cookie by default, or a bearer token when the
  // session was told to use bearer tokens for AM APIs (e.g. a cloud/forgeops
  // service account). Which one applies decides which cached metadata
  // (and later, which header) is relevant for the rest of this function.
  const useBearer = state.getUseBearerTokenForAmApis();
  const meta = useBearer
    ? state.getBearerTokenMeta()
    : state.getUserSessionTokenMeta();

  // This is the actual fix for the staleness race: re-check freshness here,
  // immediately before the request goes out, instead of trusting whatever
  // was true whenever the token was last read from cache. A stale token
  // triggers an on-demand refresh (de-duplicated centrally by
  // `state.setTokenRefreshHandler`, so a burst of concurrent stale requests
  // only causes one real refresh) when a refresh path exists. When it
  // doesn't — auto-refresh disabled, or an auth mode with no unattended
  // refresh path — surface a clear error now rather than sending a request
  // that's doomed to fail with a bare, confusing 401 from AM.
  if (isStale(meta)) {
    const refresh = state.getTokenRefreshHandler();
    if (refresh) {
      await refresh();
    } else {
      throwCannotSilentlyRefresh(
        state,
        useBearer ? 'bearer token' : 'session token'
      );
    }
  }

  // Read the (possibly just-refreshed) credential fresh from state — never
  // from `meta` above, which may now be stale data from before the refresh
  // — and shape it into the header this request should actually carry. A
  // plain admin session cookie carries no OAuth2 scope concept at all, so
  // the scope gate only ever applies on the bearer-token branch.
  if (useBearer) {
    assertHasRequiredScope({
      requiredScopes,
      grantedScope: state.getBearerTokenMeta()?.scope,
      state,
    });
    const token = state.getBearerToken();
    return token ? { header: 'Authorization', value: `Bearer ${token}` } : null;
  }
  const cookieName = state.getCookieName();
  const cookieValue = state.getCookieValue();
  return cookieName && cookieValue
    ? { header: 'Cookie', value: `${cookieName}=${cookieValue}` }
    : null;
}

/**
 * Resolves the credential for an authentication/session/server-info-domain
 * request (`generateAmAuthApi()`'s call sites) at send time — deliberately
 * NOT `resolveAmRequestCredential()` above, despite the overlap. That
 * function's staleness-check-and-refresh behavior is correct for ordinary
 * post-login AM business-logic calls, but wrong here: this generator's own
 * call sites (`AuthenticateApi.step()`, `SessionApi.ts`,
 * `ServerInfoApi.ts`) include the login/tree-authentication flow itself,
 * where a session cookie set moments ago by one step in a live-recorded
 * fixture can appear "expired" purely because the fixture's own recorded
 * timestamp is old relative to wall-clock replay time — confirmed as a real
 * regression (a genuine, previously-passing classic login test started
 * throwing "cannot be silently refreshed") when this generator briefly
 * shared the other resolver. So: still check
 * `state.getAmCredentialProvider()` first (the actual bug this generator
 * needed fixed — a browser-login session's on-demand RFC 8693 exchange was
 * never consulted here at all, so a plain `frodo info <host>` right after
 * `frodo login --browser` sent no credential whatsoever and 403'd with "No
 * session for request"), but otherwise fall back to the exact same
 * unconditional, no-staleness-check cookie/bearer read this generator
 * always had.
 */
async function resolveAmAuthRequestCredential(
  state: State
): Promise<AmCredentialOverride | null> {
  const provider = state.getAmCredentialProvider();
  if (provider) {
    return provider([]);
  }
  if (state.getUseBearerTokenForAmApis()) {
    const token = state.getBearerToken();
    return token ? { header: 'Authorization', value: `Bearer ${token}` } : null;
  }
  const cookieName = state.getCookieName();
  const cookieValue = state.getCookieValue();
  return cookieName && cookieValue
    ? { header: 'Cookie', value: `${cookieName}=${cookieValue}` }
    : null;
}

/**
 * Resolves the `Authorization: Bearer` header for an IDM/environment/
 * governance-domain request, at actual send time — see
 * `resolveAmRequestCredential`'s remarks for why this matters. These domains
 * never need browser-mode's per-call token exchange (they're genuine OAuth2
 * resource servers that accept browser login's primary token directly), so
 * this only ever does the staleness check and the scope gate, never a
 * credential-provider override.
 */
async function resolveBearerRequestCredential(
  state: State,
  requiredScopes: string[]
): Promise<AmCredentialOverride | null> {
  const meta = state.getBearerTokenMeta();

  if (isStale(meta)) {
    const refresh = state.getTokenRefreshHandler();
    if (refresh) {
      await refresh();
    } else {
      throwCannotSilentlyRefresh(state, 'bearer token');
    }
  }

  assertHasRequiredScope({
    requiredScopes,
    grantedScope: state.getBearerTokenMeta()?.scope,
    state,
  });
  const token = state.getBearerToken();
  return token ? { header: 'Authorization', value: `Bearer ${token}` } : null;
}

/**
 * Resolves the `Authorization: Bearer` header for a PingFederate-domain
 * (WS-Fed admin) request, at actual send time. Same shape as
 * `resolveBearerRequestCredential`, but keyed to the separate PingFederate
 * bearer token (`state.getPfBearerToken()`), not the main one.
 */
async function resolvePfBearerRequestCredential(
  state: State,
  requiredScopes: string[]
): Promise<AmCredentialOverride | null> {
  // An interactive login never gets a PingFederate token: refuse before the
  // request goes out without a credential and comes back as a bare 401.
  assertPingFederateAvailable({ state });
  const meta = state.getPfBearerTokenMeta();

  if (isStale(meta)) {
    const refresh = state.getTokenRefreshHandler();
    if (refresh) {
      await refresh();
    } else {
      throwCannotSilentlyRefresh(state, 'PingFederate bearer token');
    }
  }

  assertHasRequiredScope({
    requiredScopes,
    grantedScope: state.getPfBearerTokenMeta()?.scope,
    state,
  });
  const token = state.getPfBearerToken();
  return token ? { header: 'Authorization', value: `Bearer ${token}` } : null;
}

/**
 * Attaches a request interceptor that injects the resolved credential
 * header immediately before each request is sent. Never overwrites a
 * same-named header the caller (or `state.getAuthenticationHeaderOverrides()`,
 * already merged into the instance's static headers at construction time)
 * set explicitly — an explicit override always wins over the derived token,
 * exactly as it did before this credential resolution moved to send time.
 *
 * @remarks
 * Item 1+21's escalation ladder: when `resolve()` throws
 * `InsufficientScopeError` (the current credential's granted scope isn't
 * enough for this call — see `RequiredScopesOps.ts`), tries
 * `state.getPrivilegeEscalationHandler()` (installed by `getTokens()`) to
 * switch to the next-higher-tier available credential and re-resolve, one
 * tier at a time, until either a resolve succeeds or there's nothing left
 * to escalate to (at which point the original error is what surfaces — a
 * clearer, more actionable message than a generic exhaustion notice). Any
 * other thrown error (a config problem, a network issue) is not
 * escalation-eligible and propagates immediately, unchanged.
 */
function attachCredentialInterceptor(
  axiosInstance: AxiosInstance,
  resolve: () => Promise<AmCredentialOverride | null>,
  state: State,
  { replayRejected = true }: { replayRejected?: boolean } = {}
) {
  axiosInstance.interceptors.request.use(async (config) => {
    if (config.headers.has('Authorization') || config.headers.has('Cookie')) {
      return config;
    }
    let credential: AmCredentialOverride | null;
    for (;;) {
      try {
        credential = await resolve();
        break;
      } catch (error) {
        if (!(error instanceof InsufficientScopeError)) {
          throw error;
        }
        const escalate = state.getPrivilegeEscalationHandler();
        const escalated = escalate ? await escalate(error) : false;
        if (!escalated) {
          throw error;
        }
      }
    }
    if (credential) {
      config.headers.set(credential.header, credential.value);
      // what this request was sent with, to tell a credential that the server
      // rejected from one that has been replaced since (see below)
      (config as RequestWithCredential).frodoCredential = credential.value;
    }
    return config;
  });
  if (replayRejected)
    attachRejectedCredentialInterceptor(axiosInstance, resolve, state);
}

/** A request config that remembers the credential the library sent with it. */
type RequestWithCredential = InternalAxiosRequestConfig & {
  frodoCredential?: string;
  frodoCredentialReplayed?: boolean;
};

/**
 * A credential is judged by its expiry, but the server can end it earlier: the
 * session was logged out by another process, an administrator ended it, the
 * tenant restarted. Such a credential is only discovered when the server
 * answers 401, and without this every later request would send it again until
 * it expires.
 *
 * On a 401 for a request that the library sent with the credential of the
 * state (never one the caller set), and when that is still the credential in the
 * state (another request may have renewed it already), the credential is
 * forgotten, in memory and in the token cache, and renewed through the refresh
 * handler, which logs in again; the request is then sent once more with the new
 * credential. A second 401 is the answer. At most one renewal happens per
 * `CREDENTIAL_RENEWAL_MIN_INTERVAL_MS`: a credential that was renewed just now
 * and is rejected again was not the problem. The same goes for a credential
 * that this instance obtained from the server just now: IDM also answers 401
 * for a request that is not permitted, and the credential of a login that
 * happened seconds ago has not been ended by anyone. Requests that cannot be sent twice
 * (a stream) and instances without a refresh path (auto-refresh off, browser
 * login) keep the 401.
 */
const lastCredentialRenewal = new WeakMap<State, number>();
/** The renewal that is running for an instance: requests that find out meanwhile wait for it. It resolves to false when the credential was kept. */
const credentialRenewals = new WeakMap<State, Promise<boolean>>();

function attachRejectedCredentialInterceptor(
  axiosInstance: AxiosInstance,
  resolve: () => Promise<AmCredentialOverride | null>,
  state: State
) {
  axiosInstance.interceptors.response.use(
    (response) => response,
    async (error: AxiosError) => {
      const config = error.config as RequestWithCredential | undefined;
      const refresh = state.getTokenRefreshHandler();
      const forget = state.getRejectedCredentialHandler();
      if (
        error.response?.status !== 401 ||
        !config ||
        config.frodoCredential === undefined ||
        config.frodoCredentialReplayed ||
        !refresh ||
        !forget ||
        typeof (config.data as { pipe?: unknown })?.pipe === 'function'
      ) {
        return Promise.reject(error);
      }
      try {
        const renewing = credentialRenewals.get(state);
        if (renewing) {
          // another request found out first: wait for its new credential
          if (!(await renewing)) throw error;
        } else {
          const current = await resolve();
          if (current?.value === config.frodoCredential) {
            const last = lastCredentialRenewal.get(state);
            if (
              last !== undefined &&
              Date.now() - last < Constants.CREDENTIAL_RENEWAL_MIN_INTERVAL_MS
            ) {
              throw error;
            }
            const renewal = (async () => {
              if ((await forget()) === false) return false;
              lastCredentialRenewal.set(state, Date.now());
              await refresh();
              return true;
            })().finally(() => credentialRenewals.delete(state));
            credentialRenewals.set(state, renewal);
            if (!(await renewal)) throw error;
          }
        }
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
      } catch (renewalError) {
        // the answer of the server is the more useful error
        return Promise.reject(error);
      }
      config.headers?.delete?.('Authorization');
      config.headers?.delete?.('Cookie');
      config.frodoCredentialReplayed = true;
      return axiosInstance(config);
    }
  );
}

/**
 * Matches AM's own standard 403 body for a legacy/classic-only endpoint
 * that simply doesn't exist on this deployment type (e.g. `id-repositories`,
 * `DataStoreService` — real AM services with no equivalent concept in
 * PingOne Advanced Identity Cloud). Already recognized, by the exact same
 * message text, at over a dozen existing call sites across the ops layer
 * (`ServiceOps.ts`, `Saml2Ops.ts`, `AgentOps.ts`, `SecretStoreOps.ts`, etc.)
 * as a structural incompatibility rather than an authorization decision —
 * matched here with a looser, case-insensitive substring test (rather than
 * those call sites' exact-string equality) since a real recorded fixture
 * was observed carrying the pre-rename "ForgeRock Identity Cloud" wording
 * instead of "PingOne Advanced Identity Cloud", and both must be caught.
 */
function isDeploymentTypeUnavailableError(error: AxiosError): boolean {
  const message = (error.response?.data as { message?: string } | undefined)
    ?.message;
  return (
    typeof message === 'string' &&
    /not available in .*identity cloud/i.test(message)
  );
}

/**
 * Attaches a response interceptor that, on a live 403 from the server
 * itself (as opposed to `attachCredentialInterceptor`'s pre-flight
 * `InsufficientScopeError`), tries the same escalation ladder and retries
 * the exact same request once escalated.
 *
 * @remarks
 * Item 1+21's escalation ladder, second half: `assertHasRequiredScope()`
 * only catches OAuth2-scope-based insufficiency, which doesn't exist for
 * every restriction AIC enforces — a tenant-auditor or theme-admin
 * identity's restrictions, for instance, are a backend authorization
 * decision with no scope concept at all (see the
 * `forgerock-identity-classification` design note), so the only signal
 * available for those is a live 403 from AM/IDM itself.
 *
 * Deliberately scoped to GET requests only. A 403 on a well-behaved REST
 * endpoint should mean the authorization check rejected the call before
 * any handler logic ran — but that isn't independently verified for every
 * one of the ~63 requiredScopes-declaring api-layer files, so a write
 * (POST/PUT/PATCH/DELETE) that 403s is left to fail with its original
 * error unchanged rather than assuming a blind retry is side-effect-free.
 * GET requests have no such risk at all: retrying a read with a different
 * credential can never cause an unwanted mutation.
 *
 * Also restricted to sessions whose *active* credential source is
 * `'browser'` — i.e. only a scope-limited super/tenant-admin browser
 * login, tenant-auditor, or theme-admin session (the tiers this mechanism
 * exists for in the first place — see the class doc above) is ever
 * eligible for a live-403-triggered escalation attempt. A service account
 * or plain user is already tier 3 or higher on the documented privilege
 * hierarchy; the only things they can't do that a more privileged
 * credential could (managing other admin users, managing service
 * accounts themselves) are already scope-gated and so already caught,
 * more reliably, by `attachCredentialInterceptor`'s *pre-flight*
 * `InsufficientScopeError` check above — which this restriction does not
 * touch. Everything else a fully-privileged svcacct/user 403s on during
 * an ordinary bulk sweep (`config export --all`, `idm export -a`, etc.)
 * has turned out, twice now via real CI failures on the browser-login PR,
 * to be a condition the calling ops code already tolerates as normal and
 * expected — a legacy AM service with no cloud equivalent
 * (`id-repositories`, `DataStoreService`), or one specific IDM config
 * entity a tenant genuinely can't read (`fidc/federation-EntraID`,
 * "Access denied") — not a privilege gap escalating could ever fix.
 * Message-matching each newly-discovered "already tolerated" 403 pattern
 * one at a time (see `isDeploymentTypeUnavailableError()` below, kept as
 * a second, narrower layer of defense) doesn't scale: this class of
 * lenient-per-item error handling exists throughout the ops layer, in
 * more files than can be enumerated up front, so relying on message text
 * alone would keep resurfacing the same failure with a new shape. Gating
 * on the *starting* credential's tier instead fixes the whole class at
 * once, for the overwhelmingly common case (an automation run using a
 * service account or plain user, not a browser login) — without weakening
 * the signal for the tiers it actually exists to help.
 *
 * No separate retry-count guard is needed: `state
 * .getPrivilegeEscalationHandler()`'s own `tried` bookkeeping (see
 * `AuthenticateOps.ts`'s `buildPrivilegeEscalationHandler()`) already
 * bounds this to at most one attempt per available credential tier, so it
 * naturally terminates once every candidate has been tried.
 */
function attachEscalationResponseInterceptor(
  axiosInstance: AxiosInstance,
  state: State
) {
  axiosInstance.interceptors.response.use(
    (response) => response,
    async (error: AxiosError) => {
      const config = error.config;
      const status = error.response ? error.response.status : null;
      const method = (config?.method ?? 'get').toLowerCase();
      if (
        status === 403 &&
        method === 'get' &&
        config &&
        state.getActiveCredentialSource() === 'browser' &&
        !isDeploymentTypeUnavailableError(error)
      ) {
        const escalate = state.getPrivilegeEscalationHandler();
        const escalated = escalate ? await escalate() : false;
        if (escalated) {
          // Cleared so attachCredentialInterceptor's own request
          // interceptor (which skips resolution entirely when a credential
          // header is already present) re-resolves against the
          // newly-escalated credential instead of resending the same,
          // still-insufficient one.
          config.headers?.delete?.('Authorization');
          config.headers?.delete?.('Cookie');
          return axiosInstance(config);
        }
      }
      return Promise.reject(error);
    }
  );
}

let curlirizeSecretsWarned = false;

/**
 * Warns, once in the life of the process, that the curl commands show valid
 * credentials.
 */
function warnCurlirizeSecrets(state: State) {
  if (curlirizeSecretsWarned) return;
  curlirizeSecretsWarned = true;
  printMessage({
    message:
      'The curl output contains valid credentials. Do not share or keep it.',
    type: 'warn',
    state,
  });
}

/**
 * Decides, for every curl command, which values are printed. By default the
 * value of every credential header, of every credential in the URL and of every
 * credential in the body is replaced by a placeholder, and the names stay; what
 * holds no credential is printed as it is (see `RequestOutputUtils.ts`). The
 * header names to hide are the shared list of sensitive names plus the names in
 * the authentication and configuration header overrides of the state and the
 * name of the session cookie, which are user-defined and read for every
 * command. With `state.getCurlirizeSecrets()` the values are printed as they
 * are and `revealed` records that the command holds a credential.
 * @param {State} state State object
 * @param {{ secrets: boolean }} revealed set to true when a real credential went into the command
 * @returns {CurlRedactor} the redactor for the curl command builder
 */
function curlRedactor(
  state: State,
  revealed: { secrets: boolean }
): CurlRedactor {
  const overrideNames = () => headerOverrideNames(state);
  return {
    header: (name, value) => {
      if (!isSensitiveHeaderName(name, overrideNames())) return value;
      if (value === undefined || value === null || value === '') return value;
      if (state.getCurlirizeSecrets()) {
        revealed.secrets = true;
        return value;
      }
      return redactHeaderValue(name, value);
    },
    body: (data, request) => {
      const masked = maskRequestBody(
        data,
        `${request?.baseURL ?? ''}${request?.url ?? ''}`
      );
      if (state.getCurlirizeSecrets()) {
        if (masked.found) revealed.secrets = true;
        return data;
      }
      return masked.data;
    },
    url: (url) => {
      const masked = maskRequestUrl(url);
      if (state.getCurlirizeSecrets()) {
        if (masked.values.length) revealed.secrets = true;
        return url;
      }
      return masked.url;
    },
  };
}

/**
 * How the answer to a failed request, and an error that is not one, are printed:
 * masked like the command (see `RequestOutputUtils.ts`), and as they are with
 * `state.getCurlirizeSecrets()`.
 * @param {State} state State object
 * @param {unknown} config the configuration of the request that failed
 */
function curlOutput(state: State, config?: unknown) {
  if (state.getCurlirizeSecrets()) {
    return {
      text: (value: unknown) => value,
      headers: (headers: unknown) => headers,
      error: (error: unknown) => error,
    };
  }
  const names = headerOverrideNames(state);
  return {
    ...maskAnswer(config, names),
    error: (error: unknown) => maskPrintedError(error, names),
  };
}

/**
 * Customize curlirize output
 * @param {State} state State object
 * @param {{ secrets: boolean }} revealed set to true when a real credential went into the command
 */
function curlirizeCallback(state: State, revealed: { secrets: boolean }) {
  return (result, err: Error | AxiosError) => {
    if (err) {
      if (axios.isAxiosError(err)) {
        // Access to config, request, and response
        const output = curlOutput(state, err.config);
        // the body as any message may say it; the switch that shows secrets shows it as it came
        const data = (
          state.getCurlirizeSecrets()
            ? err.response?.data
            : printableAnswerOf(err)
        ) as Record<string, unknown> | undefined;
        printMessage({
          message: `${err.response?.status}${
            data?.['reason'] ? ' ' + output.text(data['reason']) : ''
          }${data?.['message'] ? ' - ' + output.text(data['message']) : ''}${
            data?.['error'] ? ' - ' + output.text(data['error']) : ''
          }${
            data?.['error_description']
              ? ' - ' + output.text(data['error_description'])
              : ''
          }`,
          type: 'error',
          state,
        });
        printMessage({
          message: (err.response?.headers
            ? output.headers(err.response.headers)
            : '') as object,
          type: 'error',
          state,
        });
      } else {
        // Just a stock error
        printMessage({
          message: curlOutput(state).error(err) as object,
          type: 'error',
          state,
        });
      }
    } else if (result.command) {
      if (revealed.secrets) {
        revealed.secrets = false;
        warnCurlirizeSecrets(state);
      }
      curlirizeMessage({ message: result.command, state });
    } else if (result.response) {
      printMessage({
        message: `${result.response.status} ${result.response.statusText}`,
        type: 'info',
        state,
      });
    }
  };
}

/**
 * Prints the curl command of every request of an instance, after all its other
 * request interceptors ran (see `createAxiosInstance`), so that the command
 * shows the credential that was put on the request.
 * @param {AxiosInstance} request the instance
 * @param {State} state State object
 */
function curlirizeRequests(request: AxiosInstance, state: State) {
  const revealed = { secrets: false };
  _curlirizeRequests(
    request,
    curlirizeCallback(state, revealed),
    curlRedactor(state, revealed)
  );
}

/**
 * Prints the status of every response, and of every error, of an instance. It
 * is registered after the other response interceptors of the instance, so that
 * a response that they replace (a request sent again with a renewed
 * credential) is printed once, as what the caller gets.
 * @param {AxiosInstance} request the instance
 * @param {State} state State object
 */
function curlirizeResponses(request: AxiosInstance, state: State) {
  _curlirizeResponses(request, curlirizeCallback(state, { secrets: false }));
}

/**
 * Register the request path guard on an instance. It is the LAST request interceptor that a generator registers, because
 * axios runs the request interceptors in the reverse order of their registration (the last one first): the guard runs before
 * the credential is resolved, so that a refused request causes no login, no refresh of a token and no escalation of the
 * credential. `src/api/BaseApi.requestPathGuard.unit.test.ts` pins the position in every generator and the order at run time.
 * Every request is read as the request layer will send it: `getUri` joins `baseURL`, `url` and `params` as the adapter does.
 * The adapter reads the URL as text (`new URL(url)` writes an object, an array, a function or a URL object as text), and joins a
 * `baseURL` to a relative `url` as text. A `url` or a `baseURL` that is not text is therefore written once, here, and the adapter
 * is handed that text: a value whose text changes between the check and the request (a `toString`, a `slice` that answers
 * differently the second time) cannot be sent unchecked. `params` and the query are not read, so they need no such step.
 * @param {AxiosInstance} request the instance that a generator made with `createAxiosInstance`
 */
function attachRequestPathGuard(request: AxiosInstance): void {
  request.interceptors.request.use((config) => {
    for (const key of ['url', 'baseURL'] as const) {
      const value: unknown = config[key];
      if (value !== undefined && value !== null && typeof value !== 'string') {
        config[key] = String(value);
      }
    }
    assertRequestPath(request.getUri(config));
    return config;
  });
}

/**
 * Generates an AM Axios API instance specifically for AM configuration endpoints
 * @param {object} params Params object
 * @param {ResourceConfig} params.resource Takes a resource object. example: { apiVersion: 'protocol=2.1,resource=1.0' }
 * @param {AxiosRequestConfig} params.requestOverride Takes an object of AXIOS parameters that can be used to either
 * add on extra information or override default properties https://github.com/axios/axios#request-config
 * @param {string[]} params.requiredScopes OAuth2 scope(s) this specific endpoint requires, For cloud browser-login
 * mode this drives the per-call RFC 8693 token exchange; for every other auth mode it's checked against
 * the current session's already-granted scope (see `ops/RequiredScopesOps.ts`'s `assertHasRequiredScope`),
 * a no-op outside cloud deployments.
 * @param {State} params.state State object
 *
 * @returns {AxiosInstance} Returns a reaady to use Axios instance
 */
export function generateAmApi({
  resource,
  requestOverride = {},
  requiredScopes,
  anonymous = false,
  state,
}: {
  resource: ResourceConfig;
  requestOverride?: AxiosRequestConfig;
  requiredScopes: string[];
  // Skip attaching a credential entirely. A handful of AM endpoints (e.g.
  // /serverinfo/*) are meant to be reachable without one, and on PingOne
  // Advanced Identity Cloud attaching one anyway gets the request rejected
  // outright rather than just ignored -- see AmConfigApi.ts's
  // EntitySubInfo.anonymous for where this matters in practice.
  anonymous?: boolean;
  state: State;
}): AxiosInstance {
  const headers = {
    'User-Agent': userAgent,
    'X-ForgeRock-TransactionId': transactionId,
    'Content-Type': 'application/json',
    // only add API version if we have it
    ...(resource.apiVersion && { 'Accept-API-Version': resource.apiVersion }),
  };

  const requestConfig = mergeDeep(
    {
      // baseURL: `${storage.session.getTenant()}/json`,
      timeout,
      headers: {
        ...headers,
        ...state.getAuthenticationHeaderOverrides(),
        ...state.getConfigurationHeaderOverrides(),
      },
      ...(process.env.FRODO_MOCK !== 'record' &&
        process.env.FRODO_POLLY_MODE !== 'record' && {
          httpAgent: getHttpAgent(),
          httpsAgent: getHttpsAgent(state.getAllowInsecureConnection()),
        }),
      proxy: getProxy(),
    },
    requestOverride
  );

  const request = createAxiosInstance(state, requestConfig);

  if (!anonymous) {
    // resolve the actual credential (session cookie, bearer token, or — for
    // cloud browser-login mode — a freshly RFC 8693-exchanged token) right
    // before this request is sent, not once at construction time. See
    // `resolveAmRequestCredential`'s remarks for why this matters.
    attachCredentialInterceptor(
      request,
      () => resolveAmRequestCredential(state, requiredScopes),
      state
    );
    attachEscalationResponseInterceptor(request, state);
  }

  // enable curlirizer output in debug mode: the request side was registered by
  // createAxiosInstance, this is the response side
  if (state.getCurlirize()) {
    curlirizeResponses(request, state);
  }

  attachWriteAnswerGuard(request, { refuseEmptyPut: true });

  attachRequestPathGuard(request);

  return request;
}

/**
 * Generates an AM Axios API instance specifically for authentication endpoints
 * @param {object} params Params object
 * @param {ResourceConfig} params.resource Takes a resource object. example: { apiVersion: 'protocol=2.1,resource=1.0' }
 * @param {AxiosRequestConfig} params.requestOverride Takes an object of AXIOS parameters that can be used to either
 * add on extra information or override default properties https://github.com/axios/axios#request-config
 * @param {State} params.state State object
 *
 * @returns {AxiosInstance} Returns a reaady to use Axios instance
 */
export function generateAmAuthApi({
  resource,
  requestOverride = {},
  anonymous = false,
  state,
}: {
  resource: ResourceConfig;
  requestOverride?: AxiosRequestConfig;
  // Skip attaching a credential entirely, mirroring generateAmApi()'s
  // `anonymous` option. ServerInfoApi.ts needs this: PingOne Advanced Identity
  // Cloud's edge rejects /serverinfo/* with a 400 the moment ANY Authorization
  // header is present, valid token or not — so a long-lived, already-
  // authenticated instance (e.g. the MCP server's singleton re-running
  // getTokens() per request) must still send these calls unauthenticated.
  anonymous?: boolean;
  state: State;
}): AxiosInstance {
  const headers = {
    'User-Agent': userAgent,
    'X-ForgeRock-TransactionId': transactionId,
    'Content-Type': 'application/json',
    // only add API version if we have it
    ...(resource.apiVersion && { 'Accept-API-Version': resource.apiVersion }),
  };

  const requestConfig = mergeDeep(
    {
      // baseURL: `${storage.session.getTenant()}/json`,
      timeout,
      headers: {
        ...headers,
        ...state.getAuthenticationHeaderOverrides(),
      },
      ...(process.env.FRODO_MOCK !== 'record' &&
        process.env.FRODO_POLLY_MODE !== 'record' && {
          httpAgent: getHttpAgent(),
          httpsAgent: getHttpsAgent(state.getAllowInsecureConnection()),
        }),
      proxy: getProxy(),
    },
    requestOverride
  );

  const request = createAxiosInstance(state, requestConfig);

  // Same send-time credential resolution as generateAmApi(), skipped when
  // `anonymous` is set — see that generator's remarks and the `anonymous`
  // parameter's own comment above for why some callers need no credential
  // at all.
  if (!anonymous) {
    // a 401 from the authentication endpoints is the answer to a login, not a
    // credential that went stale: it is never renewed and sent again
    attachCredentialInterceptor(
      request,
      () => resolveAmAuthRequestCredential(state),
      state,
      { replayRejected: false }
    );
  }

  // enable curlirizer output in debug mode: the request side was registered by
  // createAxiosInstance, this is the response side
  if (state.getCurlirize()) {
    curlirizeResponses(request, state);
  }

  attachRequestPathGuard(request);

  return request;
}

/**
 * Generates an OAuth2 Axios API instance
 * @param {object} params Params object
 * @param {ResourceConfig} params.resource Resource config object. Example: { apiVersion: 'protocol=2.1,resource=1.0' }
 * @param {AxiosRequestConfig} params.requestOverride Takes an object of AXIOS parameters that can be used to either
 * add on extra information or override default properties https://github.com/axios/axios#request-config
 * @param {State} params.state State object
 *
 * @returns {AxiosInstance} Returns a reaady to use Axios instance
 */
export function generateOauth2Api({
  resource,
  requestOverride = {},
  authenticate = true,
  state,
}: {
  resource: ResourceConfig;
  requestOverride?: AxiosRequestConfig;
  authenticate?: boolean;
  state: State;
}): AxiosInstance {
  const headers: { [key: string]: any } = {
    'User-Agent': userAgent,
    'X-ForgeRock-TransactionId': transactionId,
    // only add API version if we have it
    ...(resource.apiVersion && { 'Accept-API-Version': resource.apiVersion }),
    // only send session cookie if we know its name and value and we are not instructed to use the bearer token for AM APIs
    ...(authenticate &&
      !state.getUseBearerTokenForAmApis() &&
      state.getCookieName() &&
      state.getCookieValue() && {
        Cookie: `${state.getCookieName()}=${state.getCookieValue()}`,
      }),
    // only add authorization header if we have a bearer token and are instructed to use it for AM APIs
    ...(authenticate &&
      state.getUseBearerTokenForAmApis() &&
      state.getBearerToken() && {
        Authorization: `Bearer ${state.getBearerToken()}`,
      }),
  };

  const requestConfig = mergeDeep(
    {
      // baseURL: `${storage.session.getTenant()}/json${resource.path}`,
      timeout,
      headers: {
        ...headers,
        ...state.getAuthenticationHeaderOverrides(),
      },
      ...(process.env.FRODO_MOCK !== 'record' &&
        process.env.FRODO_POLLY_MODE !== 'record' && {
          httpAgent: getHttpAgent(),
          httpsAgent: getHttpsAgent(state.getAllowInsecureConnection()),
        }),
      proxy: getProxy(),
    },
    requestOverride
  );

  const request = createAxiosInstance(state, requestConfig);

  // enable curlirizer output in debug mode: the request side was registered by
  // createAxiosInstance, this is the response side
  if (state.getCurlirize()) {
    curlirizeResponses(request, state);
  }

  attachRequestPathGuard(request);

  return request;
}

/**
 * Generates an IDM Axios API instance
 * @param {object} params Params object
 * @param {ResourceConfig} params.resource Optional resource config. When it carries an `apiVersion`, that value is sent in the Accept-API-Version header; without it no version header is sent. example: { apiVersion: 'protocol=2.1,resource=1.0' }
 * @param {AxiosRequestConfig} params.requestOverride Takes an object of AXIOS parameters that can be used to either add
 * on extra information or override default properties https://github.com/axios/axios#request-config
 * @param {string[]} params.requiredScopes OAuth2 scope(s) this specific endpoint requires.
 * Checked against the current session's already-granted scope (a no-op outside cloud deployments).
 * @param {State} params.state State object
 *
 * @returns {AxiosInstance} Returns a reaady to use Axios instance
 */
export function generateIdmApi({
  resource,
  requestOverride = {},
  requiredScopes,
  state,
}: {
  resource?: ResourceConfig;
  requestOverride?: AxiosRequestConfig;
  requiredScopes: string[];
  state: State;
}): AxiosInstance {
  const requestConfig = mergeDeep(
    {
      // baseURL: getTenantURL(storage.session.getTenant()),
      timeout,
      headers: {
        'User-Agent': userAgent,
        'X-ForgeRock-TransactionId': transactionId,
        'Content-Type': 'application/json',
        ...state.getAuthenticationHeaderOverrides(),
        ...state.getConfigurationHeaderOverrides(),
        ...(resource?.apiVersion && {
          'Accept-API-Version': resource.apiVersion,
        }),
      },
      ...(process.env.FRODO_MOCK !== 'record' &&
        process.env.FRODO_POLLY_MODE !== 'record' && {
          httpAgent: getHttpAgent(),
          httpsAgent: getHttpsAgent(state.getAllowInsecureConnection()),
        }),
      proxy: getProxy(),
    },
    requestOverride
  );

  const request = createAxiosInstance(state, requestConfig);

  // resolve the bearer token right before this request is sent, not once at
  // construction time — see `resolveAmRequestCredential`'s remarks (applies
  // equally here).
  attachCredentialInterceptor(
    request,
    () => resolveBearerRequestCredential(state, requiredScopes),
    state
  );
  attachEscalationResponseInterceptor(request, state);

  // enable curlirizer output in debug mode: the request side was registered by
  // createAxiosInstance, this is the response side
  if (state.getCurlirize()) {
    curlirizeResponses(request, state);
  }

  attachWriteAnswerGuard(request, { refuseEmptyPut: true });

  attachRequestPathGuard(request);

  return request;
}

/**
 * Generates an IDM Axios API instance. Use this instance for IDM API calls that are related to
 * the Identity Cloud Environment. This will ensure that any environment specific configuration
 * is applied and custom configuration header overrides are not applied.
 * @param {object} params Params object
 * @param {AxiosRequestConfig} params.requestOverride Takes an object of AXIOS parameters that can be used to either add
 * on extra information or override default properties https://github.com/axios/axios#request-config
 * @param {string[]} params.requiredScopes OAuth2 scope(s) this specific endpoint requires.
 * Checked against the current session's already-granted scope (a no-op outside cloud deployments).
 * @param {State} params.state State object
 *
 * @returns {AxiosInstance} Returns a reaady to use Axios instance
 */
export function generateIdmSystemApi({
  requestOverride = {},
  requiredScopes,
  state,
}: {
  requestOverride?: AxiosRequestConfig;
  requiredScopes: string[];
  state: State;
}): AxiosInstance {
  const requestConfig = mergeDeep(
    {
      // baseURL: getTenantURL(storage.session.getTenant()),
      timeout,
      headers: {
        'User-Agent': userAgent,
        'X-ForgeRock-TransactionId': transactionId,
        'Content-Type': 'application/json',
        ...state.getAuthenticationHeaderOverrides(),
      },
      ...(process.env.FRODO_MOCK !== 'record' &&
        process.env.FRODO_POLLY_MODE !== 'record' && {
          httpAgent: getHttpAgent(),
          httpsAgent: getHttpsAgent(state.getAllowInsecureConnection()),
        }),
      proxy: getProxy(),
    },
    requestOverride
  );

  const request = createAxiosInstance(state, requestConfig);

  // resolve the bearer token right before this request is sent, not once at
  // construction time — see `resolveAmRequestCredential`'s remarks (applies
  // equally here).
  attachCredentialInterceptor(
    request,
    () => resolveBearerRequestCredential(state, requiredScopes),
    state
  );
  attachEscalationResponseInterceptor(request, state);

  // enable curlirizer output in debug mode: the request side was registered by
  // createAxiosInstance, this is the response side
  if (state.getCurlirize()) {
    curlirizeResponses(request, state);
  }

  attachWriteAnswerGuard(request, { refuseEmptyPut: true });

  attachRequestPathGuard(request);

  return request;
}

/**
 * Generates a LogKeys API Axios instance
 * @param {object} params Params object
 * @param {ResourceConfig} params.resource Optional resource config. When it carries an `apiVersion`, that value is sent in the Accept-API-Version header; without it no version header is sent. example: { apiVersion: 'protocol=2.1,resource=1.0' }
 * @param {AxiosRequestConfig} params.requestOverride Takes an object of AXIOS parameters that can be used to either add
 * on extra information or override default properties https://github.com/axios/axios#request-config
 * @param {State} params.state State object
 *
 * @returns {AxiosInstance} Returns a reaady to use Axios instance
 */
export function generateLogKeysApi({
  resource,
  requestOverride = {},
  state,
}: {
  resource?: ResourceConfig;
  requestOverride?: AxiosRequestConfig;
  state: State;
}): AxiosInstance {
  const headers = {
    'User-Agent': userAgent,
    'Content-Type': 'application/json',
    ...state.getAuthenticationHeaderOverrides(),
    // only add authorization header if we have a bearer token
    ...(state.getBearerToken() && {
      Authorization: `Bearer ${state.getBearerToken()}`,
    }),
    // only add API version if we have it, with or without a bearer token
    ...(resource?.apiVersion && { 'Accept-API-Version': resource.apiVersion }),
  };
  const requestConfig = mergeDeep(
    {
      timeout,
      headers,
      httpAgent: getHttpAgent(),
      httpsAgent: getHttpsAgent(state.getAllowInsecureConnection()),
      proxy: getProxy(),
    },
    requestOverride
  );

  const request = createAxiosInstance(state, requestConfig);

  // enable curlirizer output in debug mode: the request side was registered by
  // createAxiosInstance, this is the response side
  if (state.getCurlirize()) {
    curlirizeResponses(request, state);
  }

  attachRequestPathGuard(request);

  return request;
}

/**
 * Generates a Log API Axios instance
 *
 * A request that the API rejects with 429 is sent once more after the wait that the answer asks for (`Retry-After`,
 * or else the end of the window that `X-RateLimit-Reset` names), unless `waitOnRateLimit` is false. An answer that
 * names no wait is rejected as it is.
 * @param {object} params Params object
 * @param {ResourceConfig} params.resource Optional resource config. When it carries an `apiVersion`, that value is sent in the Accept-API-Version header; without it no version header is sent. example: { apiVersion: 'protocol=2.1,resource=1.0' }
 * @param {AxiosRequestConfig} params.requestOverride Takes an object of AXIOS parameters that can be used to either add
 * on extra information or override default properties https://github.com/axios/axios#request-config
 * @param {boolean} params.waitOnRateLimit Whether to wait for the end of the rate limit window and send a request once
 * more that was rejected with 429. Defaults to true. A caller that owns the waiting itself (a polling loop that shows
 * a message and stops on Ctrl-C) sets it to false and gets the 429 at once.
 * @param {State} params.state State object
 *
 * @returns {AxiosInstance} Returns a reaady to use Axios instance
 */
export function generateLogApi({
  resource,
  requestOverride = {},
  waitOnRateLimit = true,
  state,
}: {
  resource?: ResourceConfig;
  requestOverride?: AxiosRequestConfig;
  waitOnRateLimit?: boolean;
  state: State;
}): AxiosInstance {
  const headers = {
    'User-Agent': userAgent,
    'X-API-Key': state.getLogApiKey(),
    'X-API-Secret': state.getLogApiSecret(),
    ...(resource?.apiVersion && { 'Accept-API-Version': resource.apiVersion }),
  };
  const requestConfig = mergeDeep(
    {
      // baseURL: getTenantURL(storage.session.getTenant()),
      timeout,
      headers,
      ...(process.env.FRODO_MOCK !== 'record' &&
        process.env.FRODO_POLLY_MODE !== 'record' && {
          httpAgent: getHttpAgent(),
          httpsAgent: getHttpsAgent(state.getAllowInsecureConnection()),
        }),
      proxy: getProxy(),
    },
    requestOverride
  );

  const request = createAxiosInstance(state, requestConfig);

  // add a response interceptor for HTTP 429 errors from log API
  request.interceptors.response.use(
    (response) => {
      // If the response is successful, simply return it
      return response;
    },
    async (error) => {
      const originalRequest = error.config;
      const status = error.response ? error.response.status : null;

      // A 429 that says how long to wait (Retry-After, or the reset of the window in X-RateLimit-Reset)
      // is sent once more after that wait
      if (waitOnRateLimit && status === 429 && !originalRequest._retry) {
        const delayMs = getRateLimitWaitMs(error.response.headers);
        if (delayMs !== undefined) {
          originalRequest._retry = true; // Mark the request as retried to prevent infinite loops

          // Wait for the specified duration
          await sleep(delayMs);

          // Retry the original request
          return request(originalRequest);
        }
      }

      // For other errors, or if the answer says nothing to wait for, or if the caller waits itself,
      // or if the request has already been retried, reject the promise
      return Promise.reject(error);
    }
  );
  // enable curlirizer output in debug mode: the request side was registered by
  // createAxiosInstance, this is the response side
  if (state.getCurlirize()) {
    curlirizeResponses(request, state);
  }

  attachRequestPathGuard(request);

  return request;
}

/**
 * Generates an Axios instance for the Identity Cloud Environment API
 * @param {object} params Params object
 * @param {ResourceConfig} params.resource Resource config object.
 * @param {AxiosRequestConfig} params.requestOverride Takes an object of AXIOS parameters that can be used to either add
 * on extra information or override default properties https://github.com/axios/axios#request-config
 * @param {string[]} params.requiredScopes OAuth2 scope(s) this specific endpoint requires.
 * Checked against the current session's already-granted scope (a no-op outside cloud deployments).
 * @param {State} params.state State object
 *
 * @returns {AxiosInstance} Returns a reaady to use Axios instance
 */
export function generateEnvApi({
  resource,
  requestOverride = {},
  requiredScopes,
  state,
}: {
  resource: ResourceConfig;
  requestOverride?: AxiosRequestConfig;
  requiredScopes: string[];
  state: State;
}): AxiosInstance {
  const headers = {
    'User-Agent': userAgent,
    'Content-Type': 'application/json',
    ...state.getAuthenticationHeaderOverrides(),
    // only add API version if we have it
    ...(resource.apiVersion && { 'Accept-API-Version': resource.apiVersion }),
  };
  const requestConfig = mergeDeep(
    {
      // baseURL: getTenantURL(storage.session.getTenant()),
      timeout,
      headers,
      ...(process.env.FRODO_MOCK !== 'record' &&
        process.env.FRODO_POLLY_MODE !== 'record' && {
          httpAgent: getHttpAgent(),
          httpsAgent: getHttpsAgent(state.getAllowInsecureConnection()),
        }),
      proxy: getProxy(),
    },
    requestOverride
  );

  const request = createAxiosInstance(state, requestConfig);

  // resolve the bearer token right before this request is sent, not once at
  // construction time — see `resolveAmRequestCredential`'s remarks (applies
  // equally here).
  attachCredentialInterceptor(
    request,
    () => resolveBearerRequestCredential(state, requiredScopes),
    state
  );
  attachEscalationResponseInterceptor(request, state);

  // enable curlirizer output in debug mode: the request side was registered by
  // createAxiosInstance, this is the response side
  if (state.getCurlirize()) {
    curlirizeResponses(request, state);
  }

  attachWriteAnswerGuard(request, { refuseEmptyPut: false });

  attachRequestPathGuard(request);

  return request;
}

/**
 * Generates an Axios instance for the Identity Cloud Governance API
 * @param {object} params Params object
 * @param {ResourceConfig} params.resource Resource config object.
 * @param {AxiosRequestConfig} params.requestOverride Takes an object of AXIOS parameters that can be used to either add
 * on extra information or override default properties https://github.com/axios/axios#request-config
 * @param {string[]} params.requiredScopes OAuth2 scope(s) this specific endpoint requires.
 * Checked against the current session's already-granted scope (a no-op outside cloud deployments).
 * @param {State} params.state State object
 *
 * @returns {AxiosInstance} Returns a reaady to use Axios instance
 */
export function generateGovernanceApi({
  resource,
  requestOverride = {},
  requiredScopes,
  state,
}: {
  resource: ResourceConfig;
  requestOverride?: AxiosRequestConfig;
  requiredScopes: string[];
  state: State;
}): AxiosInstance {
  const headers = {
    'User-Agent': userAgent,
    'Content-Type': 'application/json',
    ...state.getAuthenticationHeaderOverrides(),
    ...state.getConfigurationHeaderOverrides(),
    // only add API version if we have it
    ...(resource.apiVersion && { 'Accept-API-Version': resource.apiVersion }),
  };
  const requestConfig = mergeDeep(
    {
      timeout,
      headers,
      ...(process.env.FRODO_MOCK !== 'record' &&
        process.env.FRODO_POLLY_MODE !== 'record' && {
          httpAgent: getHttpAgent(),
          httpsAgent: getHttpsAgent(state.getAllowInsecureConnection()),
        }),
      proxy: getProxy(),
    },
    requestOverride
  );

  const request = createAxiosInstance(state, requestConfig);

  // resolve the bearer token right before this request is sent, not once at
  // construction time — see `resolveAmRequestCredential`'s remarks (applies
  // equally here).
  attachCredentialInterceptor(
    request,
    () => resolveBearerRequestCredential(state, requiredScopes),
    state
  );
  attachEscalationResponseInterceptor(request, state);

  // enable curlirizer output in debug mode: the request side was registered by
  // createAxiosInstance, this is the response side
  if (state.getCurlirize()) {
    curlirizeResponses(request, state);
  }

  attachWriteAnswerGuard(request, { refuseEmptyPut: false });

  attachRequestPathGuard(request);

  return request;
}

/**
 * Generates an Axios instance for the Identity Cloud WS-Fed API
 * @param {object} params Params object
 * @param {ResourceConfig} params.resource Resource config object.
 * @param {AxiosRequestConfig} params.requestOverride Takes an object of AXIOS parameters that can be used to either add
 * on extra information or override default properties https://github.com/axios/axios#request-config
 * @param {string[]} params.requiredScopes OAuth2 scope(s) this specific endpoint requires.
 * Checked against the PingFederate bearer token's already-granted scope (a no-op outside cloud deployments).
 * @param {State} params.state State object
 *
 * @returns {AxiosInstance} Returns a reaady to use Axios instance
 */
export function generateWSFedApi({
  resource,
  requestOverride = {},
  requiredScopes,
  state,
}: {
  resource?: ResourceConfig;
  requestOverride?: AxiosRequestConfig;
  requiredScopes: string[];
  state: State;
}): AxiosInstance {
  const headers = {
    'User-Agent': userAgent,
    'Content-Type': 'application/json',
    'x-xsrf-header': 'PingFederate',
    ...state.getAuthenticationHeaderOverrides(),
    ...state.getConfigurationHeaderOverrides(),
    ...(resource?.apiVersion && { 'Accept-API-Version': resource.apiVersion }),
  };
  const requestConfig = mergeDeep(
    {
      timeout,
      headers,
      ...(process.env.FRODO_MOCK !== 'record' &&
        process.env.FRODO_POLLY_MODE !== 'record' && {
          httpAgent: getHttpAgent(),
          httpsAgent: getHttpsAgent(state.getAllowInsecureConnection()),
        }),
      proxy: getProxy(),
    },
    requestOverride
  );

  const request = createAxiosInstance(state, requestConfig);

  // resolve the PingFederate bearer token right before this request is
  // sent, not once at construction time — see `resolveAmRequestCredential`'s
  // remarks (applies equally here).
  attachCredentialInterceptor(
    request,
    () => resolvePfBearerRequestCredential(state, requiredScopes),
    state
  );
  attachEscalationResponseInterceptor(request, state);

  // enable curlirizer output in debug mode: the request side was registered by
  // createAxiosInstance, this is the response side
  if (state.getCurlirize()) {
    curlirizeResponses(request, state);
  }

  attachWriteAnswerGuard(request, { refuseEmptyPut: false });

  attachRequestPathGuard(request);

  return request;
}

/**
 * Generates a release (Github or Npm) Axios API instance
 * @param {object} params Params object
 * @param {AxiosRequestConfig} params.requestOverride Takes an object of AXIOS parameters that can be used to either add
 * on extra information or override default properties https://github.com/axios/axios#request-config
 * @param {State} params.state State object
 *
 * @returns {AxiosInstance} Returns a reaady to use Axios instance
 */
export function generateReleaseApi({
  baseUrl,
  requestOverride = {},
  state,
}: {
  baseUrl: string;
  requestOverride?: AxiosRequestConfig;
  state: State;
}): AxiosInstance {
  const requestConfig = mergeDeep(
    {
      baseURL: baseUrl,
      timeout,
      headers: {
        'User-Agent': userAgent,
        'Content-Type': 'application/json',
      },
      ...(process.env.FRODO_MOCK !== 'record' &&
        process.env.FRODO_POLLY_MODE !== 'record' && {
          httpAgent: getHttpAgent(),
          httpsAgent: getHttpsAgent(state.getAllowInsecureConnection()),
        }),
      proxy: getProxy(),
    },
    requestOverride
  );

  const request = createAxiosInstance(state, requestConfig);

  // enable curlirizer output in debug mode: the request side was registered by
  // createAxiosInstance, this is the response side
  if (state.getCurlirize()) {
    curlirizeResponses(request, state);
  }

  attachWriteAnswerGuard(request, { refuseEmptyPut: false });

  attachRequestPathGuard(request);

  return request;
}
