import {
  createLogApiKey as _createLogApiKey,
  deleteLogApiKey as _deleteLogApiKey,
  fetch as _fetch,
  getLogApiKey as _getLogApiKey,
  getLogApiKeys as _getLogApiKeys,
  getSources as _getSources,
  isLogApiKeyValid as _isLogApiKeyValid,
  tail as _tail,
  type LogApiKey,
  type LogApiRateLimit,
  type LogEventPayloadSkeleton,
  type LogEventSkeleton,
  type LogEventsPage,
} from '../../api/cloud/LogApi';
import { State } from '../../shared/State';
import { sleep } from '../../utils/FrodoUtils';
import {
  getSearchSpacingMs,
  parseLogApiRateLimit,
} from '../../utils/LogApiRateLimitUtils';
import { escapeFilterValue } from '../../utils/QueryFilterUtils';
import { FrodoError, getFailedResponse } from '../FrodoError';

/**
 * The error of a failed request of the Log API. A request that the API rejected with 429 gets the code
 * `LOG_API_RATE_LIMITED`, and `rateLimit` when the answer carried the `X-RateLimit-*` headers, so that a caller can
 * tell "throttled" from "failed" and knows when the window resets. Any other failure is a plain `FrodoError`.
 * @param {string} message what the operation was doing, `Error tailing logs`
 * @param {Error} error the error of the api layer
 * @returns {FrodoError} the error to throw
 */
function logApiFailure(message: string, error: Error): FrodoError {
  const response = getFailedResponse(error);
  if (response?.status !== 429) {
    return new FrodoError(message, error);
  }
  const rateLimit = parseLogApiRateLimit(response.headers);
  const resets = rateLimit
    ? `, it resets at ${new Date(rateLimit.resetAt).toISOString()}`
    : '';
  const failure = new FrodoError(
    `${message}: the rate limit of the Log API is exceeded${resets}`,
    error,
    'LOG_API_RATE_LIMITED'
  );
  if (rateLimit) failure.rateLimit = rateLimit;
  return failure;
}

export type LogTailStream = {
  /**
   * Polls once for new events since the last poll (the last 15 seconds, on
   * the very first call -- matching the underlying API's own behavior),
   * returning only genuinely new events. Never returns the same event
   * twice, even across repeated calls -- see `createLogTailStream()`.
   */
  poll(): Promise<LogEventSkeleton[]>;
  /**
   * The rate limit of the Log API as the answer to the latest `poll()` reported it: the limit of requests per
   * window, how many are left, and when the window resets. It is shared by every reader of the logs of the
   * environment, so `remaining` falls when other readers poll too. `undefined` before the first poll finished and
   * when the latest answer did not carry the `X-RateLimit-*` headers.
   */
  readonly rateLimit: LogApiRateLimit | undefined;
};

export type Log = {
  /**
   * Get default noise filter
   * @returns {string[]} array of default event types and loggers to be filtered out
   */
  getDefaultNoiseFilter(): string[];
  /**
   * Resolve log level to an array of effective log levels
   * @param level string or numeric log level: 'FATAL', 'ERROR', 'WARN', 'INFO', 'DEBUG', 'TRACE', 'ALL', 0, 1, 2, 3, 4
   * @returns {string[]} array of effective log levels
   */
  resolveLevel(level: string | number): string[];
  /**
   * Resolve a log event's level
   * @param {object} log log event
   * @returns {string} log level
   */
  resolvePayloadLevel(log: LogEventSkeleton): string;
  /**
   * Get available log sources
   * @returns {Promise<string[]>} promise resolving to an array of available log sources
   */
  getLogSources(): Promise<string[]>;
  /**
   * Get log api key
   * @param {string} keyId key id
   * @returns {Promise<LogApiKey>} promise resolving to a LogApiKey objects
   */
  getLogApiKey(keyId: string): Promise<LogApiKey>;
  /**
   * Validate log api key and secret
   * @param {string} keyId log api key id
   * @param {string} secret log api secret
   * @returns {Promise<boolean>} a promise resolving to true if the key is valid, false otherwise
   */
  isLogApiKeyValid(keyId: string, secret: string): Promise<boolean>;
  /**
   * Get log api keys
   * @returns {Promise<LogApiKey[]>} promise resolving to an array of LogApiKey objects
   */
  getLogApiKeys(): Promise<LogApiKey[]>;
  /**
   * Create log api key
   * @param {string} keyName human-readable key name
   * @returns {Promise<LogApiKey>} a promise resolving to an object containing the log api key and secret
   */
  createLogApiKey(keyName: string): Promise<LogApiKey>;
  /**
   * Delete log api key
   * @param {string} keyId key id
   * @returns {Promise<LogApiKey>} a promise resolving to an object containing the log api key
   * @throws {FrodoError} If the log API key id leaves the route of the request. The request path guard of the library refuses it, and nothing is sent.
   */
  deleteLogApiKey(keyId: string): Promise<LogApiKey>;
  /**
   * Delete all log api keys
   * @returns {Promise<LogApiKey>} a promise resolving to an array of log api key objects
   * @throws {FrodoError} A key that the tenant lists with an id that leaves the route of the request is not deleted and counts as one that failed, as a delete that fails does: the request for it is refused.
   */
  deleteLogApiKeys(): Promise<LogApiKey[]>;
  /**
   * Tail logs
   * @remarks
   * The Log API throttles the requests of an environment, and the limit is shared by everything that reads its
   * logs. A request that the API rejects for that reason is not waited for here: it ends with a `FrodoError` that
   * has the code `LOG_API_RATE_LIMITED` and, if the answer carried the `X-RateLimit-*` headers, `rateLimit`, whose
   * `resetAt` is when the window resets. The caller that polls owns the waiting.
   * @param {string} source log source(s) to tail
   * @param {string} cookie optional paged results cookie of the previous call; leave out for the first call
   * @returns {Promise<LogEventsPage>} promise resolving to paged log event result; `rateLimit` holds the rate limit state that the answer reported (limit, remaining requests, reset time), if it carried the headers
   */
  tail(source: string, cookie?: string): Promise<LogEventsPage>;
  /**
   * Creates a stateful, deduped consumer of `tail()` -- everything a caller
   * doing a live polling loop (e.g. an interactive follow-style view) needs
   * without reimplementing cookie-tracking or dedup itself.
   * @remarks
   * PingOne AIC's own tail-endpoint documentation is explicit that each
   * subsequent call's range "starts from the last returned log entry in
   * the previous result (**inclusive**)" -- the boundary event is
   * documented to repeat by design, and the endpoint returns no unique
   * event id at all to tell repeats apart with (confirmed live: unlike
   * `fetch()`, whose results do carry `_id`). A real live poll loop against
   * `am-authentication` also showed `tail()` redeliver a whole earlier
   * batch verbatim -- sometimes even within one poll's own result array,
   * not just across a cookie boundary -- so this dedupes broadly by event
   * content, not merely by skipping one known boundary event.
   *
   * `rateLimit` of the stream is the state of the Log API limit as the latest answer reported it, and a poll that
   * the API rejects for the rate limit fails like `tail()` (code `LOG_API_RATE_LIMITED`) without losing the
   * position of the stream; the caller decides when to poll again.
   * @param {string} source log source(s) to tail
   * @returns {LogTailStream} a stream object with a `poll()` method and the `rateLimit` of the latest answer
   */
  createLogTailStream(source: string): LogTailStream;
  /**
   * Fetch logs
   * @remarks
   * The Log API throttles the requests of an environment, and the limit is shared by everything that reads its
   * logs. A request that the API rejects for that reason is sent once more after the end of the window, when the
   * answer says when that is (`Retry-After` or `X-RateLimit-Reset`). Otherwise, and when the second request is
   * rejected too, the call ends with a `FrodoError` that has the code `LOG_API_RATE_LIMITED` and, if the answer
   * carried the `X-RateLimit-*` headers, `rateLimit`.
   * @param {string} source log source(s) to query
   * @param {string} startTs start timestamp
   * @param {string} endTs end timestamp
   * @param {string} cookie optional paged results cookie of the previous page; leave out for the first page
   * @param {string} txid optional transaction id to narrow the query to; leave out for no narrowing
   * @param {string} filter optional query filter; leave out for no filter
   * @returns {Promise<LogEventsPage>} promise resolving to paged log event result; `rateLimit` holds the rate limit state that the answer reported (limit, remaining requests, reset time), if it carried the headers
   */
  fetch(
    source: string,
    startTs: string,
    endTs: string,
    cookie?: string,
    txid?: string,
    filter?: string
  ): Promise<LogEventsPage>;
  /**
   * Search audit events by event name(s) and/or principal, across the full time
   * range (auto-paginating), with client-side dedup by transaction id.
   * @param {string} source log source(s) to search, e.g. am-authentication
   * @param {string} startTs start timestamp
   * @param {string} endTs end timestamp
   * @param {string[]} eventNames optional event names to match (OR'd together server-side)
   * @param {string} principal optional principal substring to match against payload.userId (co)
   * @param {number} maxEvents safety cap on total events fetched across pages
   * @param {boolean} dedupeByTransactionId collapse multiple events sharing a transaction id (e.g. a failed-then-successful retry) down to the last one seen; default true
   * @param {number} rateLimitShare the share of the requests per window that the Log API allows (as the API reports it) that the search may use, greater than 0 and at most 1; default 0.5. The rest is left to other readers of the logs of the environment, such as a running tail.
   * @returns {Promise<LogEventSkeleton[]>} promise resolving to the matched (and optionally deduped) events
   */
  searchEvents(
    source: string,
    startTs: string,
    endTs: string,
    eventNames?: string[],
    principal?: string,
    maxEvents?: number,
    dedupeByTransactionId?: boolean,
    rateLimitShare?: number
  ): Promise<LogEventSkeleton[]>;
};

export default (state: State): Log => {
  return {
    getDefaultNoiseFilter(): string[] {
      return getDefaultNoiseFilter();
    },
    resolveLevel(level: string | number): string[] {
      return resolveLevel(level);
    },
    resolvePayloadLevel(log: LogEventSkeleton): string {
      return resolvePayloadLevel(log);
    },
    async getLogSources() {
      return getLogSources({ state });
    },
    async getLogApiKey(keyId: string): Promise<LogApiKey> {
      return getLogApiKey({ keyId, state });
    },
    async isLogApiKeyValid(keyId: string, secret: string): Promise<boolean> {
      return isLogApiKeyValid({ keyId, secret, state });
    },
    async getLogApiKeys(): Promise<LogApiKey[]> {
      return getLogApiKeys({ state });
    },
    async createLogApiKey(keyName: string): Promise<LogApiKey> {
      return createLogApiKey({ keyName, state });
    },
    async deleteLogApiKey(keyId: string): Promise<LogApiKey> {
      return deleteLogApiKey({ keyId, state });
    },
    async deleteLogApiKeys(): Promise<LogApiKey[]> {
      return deleteLogApiKeys({ state });
    },
    tail(source: string, cookie?: string): Promise<LogEventsPage> {
      return tail({ source, cookie, state });
    },
    createLogTailStream(source: string): LogTailStream {
      return createLogTailStream({ source, state });
    },
    async fetch(
      source: string,
      startTs: string,
      endTs: string,
      cookie?: string,
      txid?: string,
      filter?: string
    ): Promise<LogEventsPage> {
      return fetch({ source, startTs, endTs, cookie, txid, filter, state });
    },
    async searchEvents(
      source: string,
      startTs: string,
      endTs: string,
      eventNames?: string[],
      principal?: string,
      maxEvents?: number,
      dedupeByTransactionId?: boolean,
      rateLimitShare?: number
    ): Promise<LogEventSkeleton[]> {
      return searchEvents({
        source,
        startTs,
        endTs,
        eventNames,
        principal,
        maxEvents,
        dedupeByTransactionId,
        rateLimitShare,
        state,
      });
    },
  };
};

// eslint-disable-next-line @typescript-eslint/no-unused-vars
const unfilterableNoise = [
  'text/plain', // Unfortunately, it is impossible to filter out those without excluding IDM script logging as well
];

const miscNoise = [
  'com.iplanet.dpro.session.operations.ServerSessionOperationStrategy',
  'com.iplanet.dpro.session.SessionIDFactory',
  'com.iplanet.dpro.session.share.SessionEncodeURL',
  'com.iplanet.services.naming.WebtopNaming',
  'com.iplanet.sso.providers.dpro.SSOProviderImpl',
  'com.sun.identity.authentication.AuthContext',
  'com.sun.identity.authentication.client.AuthClientUtils',
  'com.sun.identity.authentication.config.AMAuthConfigType',
  'com.sun.identity.authentication.config.AMAuthenticationManager',
  'com.sun.identity.authentication.config.AMAuthLevelManager',
  'com.sun.identity.authentication.config.AMConfiguration',
  'com.sun.identity.authentication.jaas.LoginContext',
  'com.sun.identity.authentication.modules.application.Application',
  'com.sun.identity.authentication.server.AuthContextLocal',
  'com.sun.identity.authentication.service.AMLoginContext',
  'com.sun.identity.authentication.service.AuthContextLookup',
  'com.sun.identity.authentication.service.AuthD',
  'com.sun.identity.authentication.service.AuthUtils',
  'com.sun.identity.authentication.service.DSAMECallbackHandler',
  'com.sun.identity.authentication.service.LoginState',
  'com.sun.identity.authentication.spi.AMLoginModule',
  'com.sun.identity.delegation.DelegationEvaluatorImpl',
  'com.sun.identity.idm.plugins.internal.AgentsRepo',
  'com.sun.identity.idm.server.IdCachedServicesImpl',
  'com.sun.identity.idm.server.IdRepoPluginsCache',
  'com.sun.identity.idm.server.IdServicesImpl',
  'com.sun.identity.log.spi.ISDebug',
  'com.sun.identity.shared.encode.CookieUtils',
  'com.sun.identity.sm.ldap.SMSLdapObject',
  'com.sun.identity.sm.CachedSMSEntry',
  'com.sun.identity.sm.CachedSubEntries',
  'com.sun.identity.sm.DNMapper',
  'com.sun.identity.sm.ServiceConfigImpl',
  'com.sun.identity.sm.ServiceConfigManagerImpl',
  'com.sun.identity.sm.SMSEntry',
  'com.sun.identity.sm.SMSUtils',
  'com.sun.identity.sm.SmsWrapperObject',
  'oauth2',
  'org.apache.http.client.protocol.RequestAuthCache',
  'org.apache.http.impl.conn.PoolingHttpClientConnectionManager',
  'org.apache.http.impl.nio.client.InternalHttpAsyncClient',
  'org.apache.http.impl.nio.client.InternalIODispatch',
  'org.apache.http.impl.nio.client.MainClientExec',
  'org.apache.http.impl.nio.conn.ManagedNHttpClientConnectionImpl',
  'org.apache.http.impl.nio.conn.PoolingNHttpClientConnectionManager',
  'org.forgerock.audit.AuditServiceImpl',
  'org.forgerock.oauth2.core.RealmOAuth2ProviderSettings',
  'org.forgerock.openam.authentication.service.JAASModuleDetector',
  'org.forgerock.openam.authentication.service.LoginContextFactory',
  'org.forgerock.openam.blacklist.BloomFilterBlacklist',
  'org.forgerock.openam.blacklist.CTSBlacklist',
  'org.forgerock.openam.core.realms.impl.CachingRealmLookup',
  'org.forgerock.openam.core.rest.authn.RestAuthCallbackHandlerManager',
  'org.forgerock.openam.core.rest.authn.trees.AuthTrees',
  'org.forgerock.openam.cors.CorsFilter',
  'org.forgerock.openam.cts.CTSPersistentStoreImpl',
  'org.forgerock.openam.cts.impl.CoreTokenAdapter',
  'org.forgerock.openam.cts.impl.queue.AsyncResultHandler',
  'org.forgerock.openam.cts.reaper.ReaperDeleteOnQueryResultHandler',
  'org.forgerock.openam.headers.DisableSameSiteCookiesFilter',
  'org.forgerock.openam.idrepo.ldap.DJLDAPv3Repo',
  'org.forgerock.openam.rest.CsrfFilter',
  'org.forgerock.openam.rest.restAuthenticationFilter',
  'org.forgerock.openam.rest.fluent.CrestLoggingFilter',
  'org.forgerock.openam.session.cts.CtsOperations',
  'org.forgerock.openam.session.stateless.StatelessSessionManager',
  'org.forgerock.openam.sm.datalayer.impl.ldap.ExternalLdapConfig',
  'org.forgerock.openam.sm.datalayer.impl.ldap.LdapQueryBuilder',
  'org.forgerock.openam.sm.datalayer.impl.SeriesTaskExecutor',
  'org.forgerock.openam.sm.datalayer.impl.SeriesTaskExecutorThread',
  'org.forgerock.openam.sm.datalayer.providers.LdapConnectionFactoryProvider',
  'org.forgerock.openam.sm.file.ConfigFileSystemHandler',
  'org.forgerock.openam.social.idp.SocialIdentityProviders',
  'org.forgerock.openam.utils.ClientUtils',
  'org.forgerock.opendj.ldap.CachedConnectionPool',
  'org.forgerock.opendj.ldap.LoadBalancer',
  'org.forgerock.secrets.keystore.KeyStoreSecretStore',
  'org.forgerock.secrets.propertyresolver.PropertyResolverSecretStore',
  'org.forgerock.secrets.SecretsProvider',
];

const journeysNoise = [
  'org.forgerock.openam.auth.trees.engine.AuthTreeExecutor',
];

// eslint-disable-next-line @typescript-eslint/no-unused-vars
const journeys = [
  'org.forgerock.openam.auth.nodes.SelectIdPNode',
  'org.forgerock.openam.auth.nodes.ValidatedPasswordNode',
  'org.forgerock.openam.auth.nodes.ValidatedUsernameNode',
  'org.forgerock.openam.auth.trees.engine.AuthTreeExecutor',
];

const samlNoise = [
  'com.sun.identity.cot.COTCache',
  'com.sun.identity.plugin.configuration.impl.ConfigurationInstanceImpl',
  'com.sun.identity.saml2.meta.SAML2MetaCache',
  'com.sun.identity.saml2.profile.CacheCleanUpRunnable',
  'org.apache.xml.security.keys.KeyInfo',
  'org.apache.xml.security.signature.XMLSignature',
  'org.apache.xml.security.utils.SignerOutputStream',
  'org.apache.xml.security.utils.resolver.ResourceResolver',
  'org.apache.xml.security.utils.resolver.implementations.ResolverFragment',
  'org.apache.xml.security.algorithms.JCEMapper',
  'org.apache.xml.security.algorithms.implementations.SignatureBaseRSA',
  'org.apache.xml.security.algorithms.SignatureAlgorithm',
  'org.apache.xml.security.utils.ElementProxy',
  'org.apache.xml.security.transforms.Transforms',
  'org.apache.xml.security.utils.DigesterOutputStream',
  'org.apache.xml.security.signature.Reference',
  'org.apache.xml.security.signature.Manifest',
];

// eslint-disable-next-line @typescript-eslint/no-unused-vars
const saml = [
  'jsp.saml2.spAssertionConsumer',
  'com.sun.identity.saml.common.SAMLUtils',
  'com.sun.identity.saml2.common.SAML2Utils',
  'com.sun.identity.saml2.meta.SAML2MetaManager',
  'com.sun.identity.saml2.xmlsig.FMSigProvider',
];

const noise = miscNoise.concat(samlNoise).concat(journeysNoise);

const numLogLevelMap = {
  0: ['SEVERE', 'ERROR', 'FATAL'],
  1: ['WARNING', 'WARN', 'CONFIG'],
  2: ['INFO', 'INFORMATION'],
  3: ['DEBUG', 'FINE', 'FINER', 'FINEST'],
  4: ['ALL'],
};

const logLevelMap = {
  SEVERE: ['SEVERE', 'ERROR', 'FATAL'],
  ERROR: ['SEVERE', 'ERROR', 'FATAL'],
  FATAL: ['SEVERE', 'ERROR', 'FATAL'],
  WARN: ['SEVERE', 'ERROR', 'FATAL', 'WARNING', 'WARN', 'CONFIG'],
  WARNING: ['SEVERE', 'ERROR', 'FATAL', 'WARNING', 'WARN', 'CONFIG'],
  CONFIG: ['SEVERE', 'ERROR', 'FATAL', 'WARNING', 'WARN', 'CONFIG'],
  INFO: [
    'SEVERE',
    'ERROR',
    'FATAL',
    'WARNING',
    'WARN',
    'CONFIG',
    'INFO',
    'INFORMATION',
  ],
  INFORMATION: [
    'SEVERE',
    'ERROR',
    'FATAL',
    'WARNING',
    'WARN',
    'CONFIG',
    'INFO',
    'INFORMATION',
  ],
  DEBUG: [
    'SEVERE',
    'ERROR',
    'FATAL',
    'WARNING',
    'WARN',
    'CONFIG',
    'INFO',
    'INFORMATION',
    'DEBUG',
    'FINE',
    'FINER',
    'FINEST',
  ],
  FINE: [
    'SEVERE',
    'ERROR',
    'FATAL',
    'WARNING',
    'WARN',
    'CONFIG',
    'INFO',
    'INFORMATION',
    'DEBUG',
    'FINE',
    'FINER',
    'FINEST',
  ],
  FINER: [
    'SEVERE',
    'ERROR',
    'FATAL',
    'WARNING',
    'WARN',
    'CONFIG',
    'INFO',
    'INFORMATION',
    'DEBUG',
    'FINE',
    'FINER',
    'FINEST',
  ],
  FINEST: [
    'SEVERE',
    'ERROR',
    'FATAL',
    'WARNING',
    'WARN',
    'CONFIG',
    'INFO',
    'INFORMATION',
    'DEBUG',
    'FINE',
    'FINER',
    'FINEST',
  ],
  ALL: ['ALL'],
};

/**
 * Get default noise filter
 * @returns {string[]} array of default event types and loggers to be filtered out
 */
export function getDefaultNoiseFilter(): string[] {
  return noise;
}

/**
 * Resolve log level to an array of effective log levels
 * @param level string or numeric log level: 'FATAL', 'ERROR', 'WARN', 'INFO', 'DEBUG', 'TRACE', 'ALL', 0, 1, 2, 3, 4
 * @returns {string[]} array of effective log levels
 */
export function resolveLevel(level: string | number): string[] {
  if (Number.isNaN(parseInt(level as string, 10))) {
    return logLevelMap[level];
  }
  return logLevelMap[numLogLevelMap[level as number][0]];
}

/**
 * Resolve a log event's level
 * @param {object} log log event
 * @returns {string} log level
 */
export function resolvePayloadLevel(log: LogEventSkeleton): string {
  // It seems that the undesirable 'text/plain' logs start with a date, not a LEVEL
  // Therefore, for those, this function returns null, and thus filters out the undesirable
  try {
    return log.type !== 'text/plain'
      ? (log.payload as LogEventPayloadSkeleton).level
      : (log.payload as string).match(/^([^:]*):/)[1];
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
  } catch (error) {
    // Fail-safe for no group match
    return null;
  }
}

/**
 * Get available log sources
 * @returns {Promise<string[]>} promise resolving to an array of available log sources
 */
export async function getLogSources({ state }: { state: State }) {
  try {
    const { result } = await _getSources({ state });
    return result;
  } catch (error) {
    throw logApiFailure(`Error getting log sources`, error);
  }
}

/**
 * Get log API key
 * @returns {Promise<PagedResult<LogApiKey>>} a promise resolving to a log api key object
 */
export async function getLogApiKey({
  keyId,
  state,
}: {
  keyId: string;
  state: State;
}): Promise<LogApiKey> {
  try {
    return await _getLogApiKey({ keyId, state });
  } catch (error) {
    throw new FrodoError(`Error getting log api key ${keyId}`, error);
  }
}

/**
 * Validate log API key
 * @param {string} keyId log api key id
 * @param {string} secret log api secret
 * @returns {Promise<boolean>} a promise resolving to true if the key is valid, false otherwise
 */
export async function isLogApiKeyValid({
  keyId,
  secret,
  state,
}: {
  keyId: string;
  secret: string;
  state: State;
}): Promise<boolean> {
  try {
    return await _isLogApiKeyValid({ keyId, secret, state });
  } catch (error) {
    throw new FrodoError(`Error validating log api key ${keyId}`, error);
  }
}

/**
 * Get log api keys
 * @returns {Promise<LogApiKey[]>} promise resolving to an array of LogApiKey objects
 */
export async function getLogApiKeys({
  state,
}: {
  state: State;
}): Promise<LogApiKey[]> {
  try {
    const { result } = await _getLogApiKeys({ state });
    return result;
  } catch (error) {
    throw new FrodoError(`Error getting log api keys`, error);
  }
}

/**
 * Create API key
 * @param {keyName: string, state: State} params keyName, state
 * @returns {Promise<LogApiKey>} new API key and secret
 */
export async function createLogApiKey({
  keyName,
  state,
}: {
  keyName: string;
  state: State;
}): Promise<LogApiKey> {
  try {
    return await _createLogApiKey({ keyName, state });
  } catch (error) {
    throw new FrodoError(`Error creating log api key ${keyName}`, error);
  }
}

/**
 * Delete key
 */
export async function deleteLogApiKey({
  keyId,
  state,
}: {
  keyId: string;
  state: State;
}): Promise<LogApiKey> {
  try {
    const key = await getLogApiKey({ keyId, state });
    await _deleteLogApiKey({ keyId, state });
    return key;
  } catch (error) {
    throw new FrodoError(`Error deleting log api key ${keyId}`, error);
  }
}

/**
 * Delete all keys
 */
export async function deleteLogApiKeys({
  state,
}: {
  state: State;
}): Promise<LogApiKey[]> {
  const responses = [];
  const errors = [];
  try {
    const keys = await getLogApiKeys({ state });
    for (const key of keys) {
      try {
        await deleteLogApiKey({
          keyId: key.api_key_id,
          state,
        });
        responses.push(key);
      } catch (error) {
        errors.push(error);
      }
    }
  } catch (error) {
    errors.push(error);
  }
  if (errors.length) {
    throw new FrodoError(`Error deleting log api keys`, errors);
  }
  return responses;
}

/**
 * Tail logs
 * @param {string} source log source(s) to tail
 * @param {string} cookie optional paged results cookie of the previous call; leave out for the first call
 * @returns {Promise<LogEventsPage>} promise resolving to paged log event result, with the rate limit state of the answer
 */
export async function tail({
  source,
  cookie,
  state,
}: {
  source: string;
  cookie?: string;
  state: State;
}): Promise<LogEventsPage> {
  try {
    return await _tail({ source, cookie, state });
  } catch (error) {
    throw logApiFailure(`Error tailing logs`, error);
  }
}

// Bounds the tail-stream dedup set -- only ever needs to catch repeats a
// poll or two apart (the documented boundary overlap, or a real broader
// redelivery confirmed live), not attempt exactly-once delivery over a
// tail stream's entire, potentially very long, lifetime.
const MAX_TAIL_DEDUPE_KEYS = 5000;

/** A content-based dedup key (timestamp + full payload) -- deliberately not tied to any one log source's own shape (e.g. `transactionId`), since `createLogTailStream()` is used across every source, several of which (debug sources like `am-core`) carry no structured payload at all. `undefined` when the event lacks even a timestamp, so it's never treated as a duplicate rather than risk a false-positive drop. */
function tailDedupeKey(event: LogEventSkeleton): string | undefined {
  if (!event.timestamp) return undefined;
  const payloadText =
    typeof event.payload === 'string'
      ? event.payload
      : JSON.stringify(event.payload);
  return `${event.timestamp}|${payloadText}`;
}

/**
 * Creates a stateful, deduped consumer of `tail()` -- see the `Log` type's
 * own remarks on `createLogTailStream` for why this exists at all instead
 * of leaving every caller to dedupe `tail()` for itself.
 * @param {string} source log source(s) to tail
 * @param {State} state library state
 * @returns {LogTailStream} a stream object with a `poll()` method and the `rateLimit` of the latest answer
 */
export function createLogTailStream({
  source,
  state,
}: {
  source: string;
  state: State;
}): LogTailStream {
  let cookie: string | undefined;
  let rateLimit: LogApiRateLimit | undefined;
  const seen = new Set<string>();
  const seenOrder: string[] = [];

  return {
    get rateLimit(): LogApiRateLimit | undefined {
      return rateLimit;
    },
    async poll(): Promise<LogEventSkeleton[]> {
      let page: LogEventsPage;
      try {
        page = await tail({ source, cookie, state });
      } catch (error) {
        // a poll that the API rejected for the rate limit reports the state too: the latest word of the API
        if (error instanceof FrodoError && error.rateLimit) {
          rateLimit = error.rateLimit;
        }
        throw error;
      }
      cookie = page.pagedResultsCookie;
      rateLimit = page.rateLimit;
      const events = Array.isArray(page.result) ? page.result : [];
      const fresh: LogEventSkeleton[] = [];
      for (const event of events) {
        const key = tailDedupeKey(event);
        if (key) {
          if (seen.has(key)) continue;
          seen.add(key);
          seenOrder.push(key);
          if (seenOrder.length > MAX_TAIL_DEDUPE_KEYS) {
            const oldest = seenOrder.shift();
            if (oldest) seen.delete(oldest);
          }
        }
        fresh.push(event);
      }
      return fresh;
    },
  };
}

/**
 * Fetch logs
 * @param {string} source log source(s) to query
 * @param {string} startTs start timestamp
 * @param {string} endTs end timestamp
 * @param {string} cookie optional paged results cookie of the previous page; leave out for the first page
 * @param {string} txid optional transaction id to narrow the query to; leave out for no narrowing
 * @param {string} filter optional query filter; leave out for no filter
 * @returns {Promise<LogEventsPage>} promise resolving to paged log event result, with the rate limit state of the answer
 */
export async function fetch({
  source,
  startTs,
  endTs,
  cookie,
  txid,
  filter,
  state,
}: {
  source: string;
  startTs: string;
  endTs: string;
  cookie?: string;
  txid?: string;
  filter?: string;
  state: State;
}): Promise<LogEventsPage> {
  try {
    return await _fetch({
      source,
      startTs,
      endTs,
      cookie,
      txid,
      filter,
      state,
    });
  } catch (error) {
    throw logApiFailure(`Error fetching logs`, error);
  }
}

/**
 * Builds a _queryFilter expression from structured search inputs. Multiple
 * event names are OR'd together (verified live: CREST supports both `or` and
 * parenthesized grouping on this endpoint, not just `and`); a principal
 * filter is AND'd on.
 *
 * Two rules protect the filter, and each stands on its own: a backslash (and,
 * for completeness, a double quote) in a value is escaped by
 * `escapeFilterValue`, so that a value stays one string value, and a value
 * that contains a double quote is still refused with an error, by design: a
 * legitimate event name or DN substring never holds one. The refusal comes
 * first, so the double quote branch of the escape is not reached from here;
 * do not remove one of the two because the other exists.
 */
function buildEventFilter({
  eventNames,
  principal,
}: {
  eventNames?: string[];
  principal?: string;
}): string | undefined {
  if (
    eventNames?.some((name) => name.includes('"')) ||
    principal?.includes('"')
  ) {
    throw new FrodoError(
      'searchEvents: eventNames and principal must not contain a double-quote character.'
    );
  }
  const clauses: string[] = [];
  if (eventNames && eventNames.length > 0) {
    const eventClause = eventNames
      .map((name) => `/payload/eventName eq "${escapeFilterValue(name, '"')}"`)
      .join(' or ');
    clauses.push(eventNames.length > 1 ? `(${eventClause})` : eventClause);
  }
  if (principal) {
    clauses.push(`/payload/userId co "${escapeFilterValue(principal, '"')}"`);
  }
  return clauses.length > 0 ? clauses.join(' and ') : undefined;
}

/**
 * The Log API rejects a fetch/search whose startTs..endTs span exceeds
 * roughly 24 hours with an opaque 400 — verified live this session against
 * both a filtered and an unfiltered request, and against two different
 * sources (am-config, am-authentication), so this is a Log API-wide limit,
 * not specific to one source or to using a filter. A 24h window succeeded;
 * 25h and wider both failed, so 24h is used as the safe chunk size.
 */
const MAX_LOG_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Splits a startTs..endTs span into sequential sub-windows no wider than {@link MAX_LOG_WINDOW_MS}. */
function* splitIntoSafeWindows(
  startTs: string,
  endTs: string
): Generator<{ startTs: string; endTs: string }> {
  let chunkStart = new Date(startTs).getTime();
  const end = new Date(endTs).getTime();
  while (chunkStart < end) {
    const chunkEnd = Math.min(chunkStart + MAX_LOG_WINDOW_MS, end);
    yield {
      startTs: new Date(chunkStart).toISOString(),
      endTs: new Date(chunkEnd).toISOString(),
    };
    chunkStart = chunkEnd;
  }
}

/**
 * The share of the requests per window that a search may use, unless the caller says otherwise. A search takes up
 * to half of what the Log API allows and leaves the rest to other readers of the logs, a running tail among them.
 */
const DEFAULT_RATE_LIMIT_SHARE = 0.5;

/**
 * Search audit events by event name(s) and/or principal, across the full
 * time range (auto-paginating within each ~24h chunk the Log API allows,
 * and auto-chunking the requested range into consecutive windows that size
 * when it's wider than that — see {@link MAX_LOG_WINDOW_MS}), with
 * client-side dedup by transaction id.
 *
 * @remarks
 * Filtering happens server-side (see {@link buildEventFilter}) rather than
 * fetching unfiltered and post-filtering client-side — the corrected,
 * verified-working approach from this session's investigation, materially
 * cheaper than an unfiltered fetch that risks truncating before reaching
 * the events in question.
 *
 * Dedup collapses multiple events sharing a transaction id (e.g. a failed
 * login attempt immediately followed by a successful retry, observed live
 * this session) down to the last one seen. Since fetch results are already
 * ordered ascending by timestamp within each chunk (and chunks are fetched
 * in chronological order), "last seen" is the most recent event for that
 * transaction — the actual outcome, not an arbitrary one. CREST filters
 * can't express this dedup themselves, so it has to happen client-side.
 *
 * The Log API throttles the requests of an environment, and the limit is
 * shared by everything that reads its logs (see `LogApiRateLimit`). The
 * search spaces its requests by what the previous answer reported
 * (`limit`, `remaining` and the reset of the window), so that it uses at
 * most `rateLimitShare` of the requests per window and does not starve a
 * tail that runs at the same time: it spreads the requests it may use over
 * the time left in the window, and waits for the next window when it has
 * used them up. If the answers carry no rate limit headers it waits a
 * second between two requests. A request that the API rejects with 429
 * anyway is sent once more after the wait the answer asks for. A 429 that
 * asks for no wait, and a second 429, end the search with the code
 * `LOG_API_RATE_LIMITED`.
 */
export async function searchEvents({
  source,
  startTs,
  endTs,
  eventNames,
  principal,
  maxEvents = 1000,
  dedupeByTransactionId = true,
  rateLimitShare = DEFAULT_RATE_LIMIT_SHARE,
  state,
}: {
  source: string;
  startTs: string;
  endTs: string;
  eventNames?: string[];
  principal?: string;
  maxEvents?: number;
  dedupeByTransactionId?: boolean;
  rateLimitShare?: number;
  state: State;
}): Promise<LogEventSkeleton[]> {
  const filter = buildEventFilter({ eventNames, principal });
  if (
    typeof rateLimitShare !== 'number' ||
    !(rateLimitShare > 0 && rateLimitShare <= 1)
  ) {
    throw new FrodoError(
      'searchEvents: rateLimitShare must be a number greater than 0 and at most 1.'
    );
  }
  const events: LogEventSkeleton[] = [];
  let firstFetch = true;
  let rateLimit: LogApiRateLimit | undefined;
  try {
    for (const window of splitIntoSafeWindows(startTs, endTs)) {
      let cookie: string | undefined;
      do {
        if (!firstFetch) {
          await sleep(getSearchSpacingMs(rateLimit, rateLimitShare));
        }
        firstFetch = false;
        const page = await _fetch({
          source,
          startTs: window.startTs,
          endTs: window.endTs,
          cookie,
          txid: undefined,
          filter,
          state,
        });
        events.push(...page.result);
        cookie = page.pagedResultsCookie;
        rateLimit = page.rateLimit;
      } while (cookie && events.length < maxEvents);
      if (events.length >= maxEvents) {
        break;
      }
    }
  } catch (error) {
    throw logApiFailure(`Error searching events`, error);
  }

  if (!dedupeByTransactionId) {
    return events;
  }

  const byTransactionId = new Map<string, LogEventSkeleton>();
  let syntheticKey = 0;
  for (const event of events) {
    const payload =
      typeof event.payload === 'string' ? undefined : event.payload;
    const transactionId = payload?.transactionId;
    byTransactionId.set(transactionId ?? `__no-tx-${syntheticKey++}`, event);
  }
  return Array.from(byTransactionId.values());
}
