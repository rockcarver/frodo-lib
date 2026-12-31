import { createHash, createPrivateKey } from 'crypto';
import { URL } from 'url';
import { AxiosError, AxiosRequestConfig, AxiosResponse } from 'axios';
import { importPKCS8 } from 'jose';
import sshpk from 'sshpk';
import { v4 } from 'uuid';
import {
  AuthenticateStep,
  AuthenticateSuccessResponse,
  step,
} from '../api/AuthenticateApi';
import { getAuthenticationSettings } from '../api/AuthenticationSettingsApi';
import { ServiceAccountScope } from '../api/cloud/EnvServiceAccountScopesApi';
import { getServerInfo, getServerVersionInfo } from '../api/ServerInfoApi';
import { logoutSession } from '../api/SessionApi';
import Constants from '../shared/Constants';
import { State } from '../shared/State';
import { theme } from '../utils/ColorTheme';
import { debugMessage, printMessage, verboseMessage } from '../utils/Console';
import { isValidUrl, parseUrl } from '../utils/ExportImportUtils';
import { decodeJwtPayload } from '../utils/JwtUtils';
import { createPkcePair } from '../utils/PkceUtils';
import { enforcePqcRequirement } from '../utils/PqcUtils';
import { removeUserInfo } from '../utils/SensitiveDataUtils';
import {
  getJwkSigningAlgorithm,
  getKeyObjectSigningAlgorithm,
} from '../utils/SigningAlgorithmUtils';
import {
  buildAccessProfile,
  listAccessAreas,
  scopeSatisfies,
  type AccessAreaDescriptor,
  type AccessProfile,
  type AccessProfileAdaptationCode,
} from './AccessProfileOps';
import {
  BrowserLoginPromptHandler,
  exchangeTokenForScope,
  readMayActClientId,
  refreshBrowserBearerToken,
  runInteractiveAuthorizationCodeFlow,
  startDeviceAuthorizationFlow,
} from './BrowserAuthenticateOps';
import {
  CallbackHandler,
  fillCallbacks,
  getCallbackValue,
} from './CallbackOps';
import { lookupCallerPrivilegeGroups } from './CallerTrustTierOps';
import {
  flattenScopes,
  readServiceAccountScopes,
} from './cloud/EnvServiceAccountScopesOps';
import {
  getServiceAccount,
  SERVICE_ACCOUNT_DEFAULT_SCOPES,
} from './cloud/ServiceAccountOps';
import {
  decryptSavedAuthenticationHeaderOverrides,
  findSavedConnectionTarget,
  getConnectionProfile,
  loadConnectionProfile,
  saveConnectionProfile,
} from './ConnectionProfileOps';
import { FrodoError, getFailedResponse } from './FrodoError';
import { createSignedJwtToken, JwkPrivate } from './JoseOps';
import { resolveIdentity } from './ManagedObjectOps';
import {
  accessToken,
  authorize,
  getTokenInfo,
  type AccessTokenMetaType,
} from './OAuth2OidcOps';
import {
  classifyCredentialTier,
  pickNextEscalationCandidate,
  type CredentialSource,
  type EscalationCandidate,
} from './PrivilegeEscalationOps';
import {
  assertAmSessionAvailable,
  InsufficientScopeError,
  resolveAvailableScope,
} from './RequiredScopesOps';
import { getSessionInfo } from './SessionOps';
import {
  evictToken,
  getRecordedSubject,
  hasFreshTokenEntry,
  hasSaBearerToken,
  hasToken,
  hasUserBearerToken,
  hasUserSessionToken,
  readSaBearerToken,
  readToken,
  readUserBearerToken,
  readUserSessionToken,
  removeToken,
  saveToken as saveCachedToken,
  saveSaBearerToken,
  saveToken,
  saveUserBearerToken,
  saveUserSessionToken,
  type tokenType,
} from './TokenCacheOps';

/**
 * What `login.logout()` and `login.dispose()` report.
 */
export type LogoutResult = {
  /**
   * What happened to the user session of the instance:
   * - `ended`: AM ended the session and its token stopped working;
   * - `none`: the instance holds no user session (a service account, a token that a caller presented, or nothing),
   *   so nothing was ended;
   * - `kept`: `dispose()` left the session alone, because it may be in use by another process (it came from the token
   *   cache or went into it) or because this instance did not create it;
   * - `failed`: the logout request failed (reported by `dispose()`; `logout()` throws instead).
   */
  userSession: 'ended' | 'none' | 'kept' | 'failed';
  /** The token cache entries that `logout()` removed: the ones that held the credentials of the session that it ended. */
  cacheEntriesRemoved: number;
  /** Why the logout request failed; set when `userSession` is `failed`. */
  error?: FrodoError;
};

export type Authenticate = {
  /**
   * Get tokens and store them in State
   * @param {boolean} forceLoginAsUser true to force login as user even if a service account or Amster account is available (default: false)
   * @param {boolean} autoRefresh true to automatically refresh tokens before they expire (default: true)
   * @param {string[]} types Array of supported deployment types. The function will throw an error if an unsupported type is detected (default: ['classic', 'cloud', 'forgeops'])
   * @param {CallbackHandler} callbackHandler fills callback input in place, synchronously or asynchronously; returned or resolved values are ignored (see CallbackHandler)
   * @param {boolean} useDeviceFlow only consulted when a loaded connection profile prefers browser login (`preferredCredential: 'browser'`, or the legacy `authMode: 'interactive'` for a profile predating that field) — falls back to the profile's own `preferredDeviceFlow` when not explicitly passed; see `getTokensInteractive()` (default: false)
   * @param {BrowserLoginPromptHandler} promptHandler required only when a loaded connection profile prefers browser login; every other case ignores it
   * @param {'user' | 'svcacct' | 'amster' | 'browser'} credentialOverride Not offered over MCP: the call uses the credential of the configuration.
   * @returns {Promise<Tokens>} object containing the tokens; its `host` is the host of the connection without its user info
   */
  getTokens(
    forceLoginAsUser?: boolean,
    autoRefresh?: boolean,
    types?: string[],
    callbackHandler?: CallbackHandler,
    useDeviceFlow?: boolean,
    promptHandler?: BrowserLoginPromptHandler,
    credentialOverride?: 'user' | 'svcacct' | 'amster' | 'browser'
  ): Promise<Tokens>;
  /**
   * Get tokens via a real interactive browser login (loopback-redirect or
   * device-authorization grant) instead of a CLI-driven password/service-
   * account/Amster login. Alongside `getTokens()`, not a replacement for it.
   * @param {BrowserLoginOptions} options browser-login options
   * @returns {Promise<Tokens>} object containing the tokens; its `host` is the host of the connection without its user info
   */
  getTokensInteractive(options: BrowserLoginOptions): Promise<Tokens>;
  /**
   * Get the access profile of the current session: what the credential the library holds can do on a Cloud
   * tenant. For an interactive login (a browser login with authorization code, or a device authorization login)
   * and for a service account it says which scopes the token carries, whether the session can be refreshed,
   * whether the token carries an Access Management session, which areas of the API are reachable and which are
   * not and why (for example "the login did not request a scope that the client offers", "the access token of a
   * device authorization login carries no Access Management session"), and what the library did differently from
   * its defaults to make the login succeed. Every statement names its basis: what the token says, or a measured
   * constant of the library with the date it was measured. The profile is computed from the token and the state,
   * with no network call, so a session reused from the session cache has one too.
   *
   * What the profile says for the three interactive sessions of the built-in client (measured on a Cloud
   * development tenant on 2026-11-14, one read call per area; "scope not requested": the client offers the
   * scope, the login did not ask for it):
   *
   * | Area | Browser login, default scopes (`fr:am:* fr:idm:*`) | Browser login, all five scopes | Device login, without `fr:am:*` |
   * | --- | --- | --- | --- |
   * | Access Management | reachable | reachable | not reachable: no Access Management session |
   * | Identity Management | reachable | reachable | reachable |
   * | Environment secrets and variables | no: scope not requested | reachable | reachable |
   * | Governance, configuration promotion, release information, certificates, custom domains, content security policy, cookie domains, SSO cookie, direct configuration session, telemetry | no: the client does not offer the scope | no: same | no: same |
   * | Admin federation | no: the exchange client refuses the scope | no: same | no: same |
   * | PingFederate administration | no: an interactive login gets no PingFederate token | no: same | no: same |
   *
   * The five scopes are `fr:am:* fr:idm:* fr:idc:esv:read fr:idc:esv:update fr:idc:monitoring:*`. None of these
   * sessions has a refresh token; the access token lives 30 minutes.
   * @returns {AccessProfile | undefined} the profile, or undefined if the session is not a Cloud session with an access token (a user session, Amster, ForgeOps, classic, no login yet)
   */
  getAccessProfile(): AccessProfile | undefined;
  /**
   * List the areas of the API that the access profile covers, with the scopes the API calls of each declare.
   * Static: the same list for every session. A caller that keeps its own table of what needs what (for example
   * a command line that says which commands a login cannot run) checks it against this list.
   * @returns {AccessAreaDescriptor[]} the areas, in the order the profile lists them
   */
  listAccessAreas(): AccessAreaDescriptor[];
  /**
   * Applies an already-obtained, externally-issued OAuth2 access token to
   * `state`, ready for immediate use. Unlike `getTokens()`/
   * `getTokensInteractive()`, this never talks to an authorization endpoint
   * itself — the token was already minted (and, by the caller's own
   * contract, already verified) elsewhere; this only wires it onto `state`
   * using the exact same deployment-type-specific handling a real browser
   * login uses. Intended for hosts that resolve their own caller identity
   * per request (e.g. an MCP server acting as an OAuth2 resource server)
   * rather than performing a login themselves.
   * @param {AccessTokenMetaType} token the already-obtained access token
   * @returns {Promise<Tokens>} object containing the tokens; its `host` is the host of the connection without its user info
   */
  applyAccessToken(token: AccessTokenMetaType): Promise<Tokens>;
  /**
   * Anonymous deployment-type probe: identifies the deployment type of a
   * host WITHOUT any credentials or session — two POSTs to
   * `/oauth2/authorize` with the built-in admin client ids (no cookie, no
   * CSRF token) and elimination:
   *
   * - `idmAdminClient` (cloud built-in) answers 302 → cloud
   * - `idm-admin-ui` (ForgeOps built-in) answers 302 → forgeops
   * - both answer 400 (neither client exists) → classic
   * - anything else (no answer, a 404 or 403, an HTML page, both redirecting)
   *   is inconclusive: `conclusive` is false and `deploymentType` is
   *   'classic' only for backward compatibility
   *
   * A 302 means "client exists AND its registered redirect URI matches" —
   * the same clients with an unregistered redirect answer 400
   * `redirect_uri_mismatch`, and an unknown client answers 400
   * `invalid_client`. Verified live (2026-10-12) against a real AIC tenant
   * (302/400) and a real ForgeOps deployment (400/302). Classic is
   * inferred from two 400 answers and has not been verified live.
   *
   * Intended for pre-auth flows: prompts and previews that want the
   * deployment type (realm map, cloud-only gating, help text) before any
   * login is possible — e.g. a host that appears on the command line or
   * via an env variable with no saved connection profile.
   *
   * Each request times out after 8 seconds. NOTE: reads nothing from `state`
   * except the connection settings that shape the HTTP calls (allow-insecure,
   * proxies, header overrides); never writes to it. Safe to call at any time.
   * @param {string} host the AM base URL to probe, e.g. `https://cdk.iam.example.com/am`
   * @returns {Promise<DeploymentTypeProbe>} the detected deployment type, whether the evidence supports it (`conclusive`), plus the raw per-client responses (for callers that want to log or branch on the evidence)
   */
  probeDeploymentType(host: string): Promise<DeploymentTypeProbe>;
  /**
   * Whether a browser-login session is cached for the host and would be
   * reused: the cache holds one for the host's full URL (an alias or a unique
   * substring of a saved profile is resolved to it) that is still fresh,
   * with the same 30 seconds of headroom the cache read requires. Reads the
   * local cache file only: no network call, nothing decrypted, nothing
   * written to `state`. A session that passes can still be refused by the
   * server later; `getTokens()` then falls back to its own login.
   *
   * Intended for callers that decide whether a command still needs input
   * (a prompt, a connection form) before they log in.
   * @param {string} host host URL, unique substring or alias of a saved connection profile
   * @returns {boolean} true if a fresh browser-login session is cached for the host
   */
  hasCachedBrowserSession(host: string): boolean;
  /**
   * Log out: end the user session of this instance at AM (`POST .../sessions?_action=logout` with the session token)
   * and remove the token cache entries that hold the credentials of that session, so that no other process picks up a
   * session that is gone. This is the explicit logout, for a caller who asks for it: it ends the session even when the
   * instance restored it from the token cache. The instance stops refreshing by itself afterwards (no timer, no refresh
   * handler) and holds no credentials; `getTokens()` logs in again when it is called.
   *
   * An instance without a user session (a service account, a token that a caller presented) has nothing to end:
   * the answer is `none` and nothing changes. The access token of a login is not revoked: the Ping documentation
   * describes the token revocation endpoint for the clients that authenticate with a secret, but not for the public
   * clients that these logins use, so no revocation is attempted and the token ends by its own expiry.
   * @returns {Promise<LogoutResult>} what happened to the session. Throws if the logout request fails; the instance is then left as it was.
   */
  logout(): Promise<LogoutResult>;
  /**
   * Dispose of the instance when it is no longer needed (a host that creates instances over its lifetime, or exits):
   * cancel the auto refresh timer, clear the refresh and credential handlers, forget the credentials, and end the user
   * session only when this instance created it and did not share it. A session that came out of the token cache or was
   * stored in it may be in use by other processes and is left to expire; the same goes for a session that this instance
   * did not create. With the token cache switched off, the sessions that the instance created are ended.
   *
   * A disposed instance does not log in by itself any more: no timer fires and a request that finds a credential stale
   * fails instead of logging in. Calling `getTokens()`, `getTokensInteractive()` or `applyAccessToken()` makes it work
   * again. A login that is still running when `dispose()` is called is not interrupted and its session is not ended.
   * A failed logout request is reported in the result and never thrown, so that a shutdown goes on.
   * @returns {Promise<LogoutResult>} what happened to the session
   */
  dispose(): Promise<LogoutResult>;
};

export default (state: State): Authenticate => {
  return {
    async getTokens(
      forceLoginAsUser = false,
      autoRefresh = true,
      types = Constants.DEPLOYMENT_TYPES,
      callbackHandler = null,
      useDeviceFlow = false,
      promptHandler = undefined,
      credentialOverride = undefined
    ) {
      // Callers that ask at the same moment for the same thing share one login.
      // Only this entry point does: the refresh handler and the timer call
      // `getTokens()` from inside a login, where waiting for the login in
      // flight would wait for itself.
      disposed.delete(state);
      const call = JSON.stringify([
        forceLoginAsUser,
        autoRefresh,
        types,
        credentialOverride,
        state.getRenewServiceAccountScopes(),
      ]);
      const running = loginsInFlight.get(state);
      if (running?.call === call) return running.promise;
      const promise = getTokens({
        forceLoginAsUser,
        credentialOverride,
        autoRefresh,
        types,
        callbackHandler,
        useDeviceFlow,
        promptHandler,
        state,
      })
        .then((tokens) => withAccessProfile(tokens, state))
        .finally(() => {
          if (loginsInFlight.get(state)?.promise === promise) {
            loginsInFlight.delete(state);
          }
        });
      loginsInFlight.set(state, { call, promise });
      return promise;
    },
    async getTokensInteractive(options: BrowserLoginOptions) {
      disposed.delete(state);
      return getTokensInteractive({ ...options, state });
    },
    getAccessProfile() {
      return buildAccessProfile({ state });
    },
    listAccessAreas() {
      return listAccessAreas();
    },
    async applyAccessToken(token: AccessTokenMetaType) {
      disposed.delete(state);
      return applyAccessToken({ token, state });
    },
    async probeDeploymentType(host: string) {
      return probeDeploymentType({ host, state });
    },
    hasCachedBrowserSession(host: string) {
      return hasCachedBrowserSession({ host, state });
    },
    async logout() {
      return logout({ state });
    },
    async dispose() {
      return dispose({ state });
    },
  };
};

const adminClientPassword = 'doesnotmatter';
const redirectUrlTemplate = '/platform/appAuthHelperRedirect.html';

const s = Constants.AVAILABLE_SCOPES;
const CLOUD_ADMIN_MINIMAL_SCOPES: string[] = [
  s.AnalyticsFullScope,
  s.DirectConfigurationSessionFullScope,
  s.CertificateFullScope,
  s.ContentSecurityPolicyFullScope,
  s.CookieDomainsFullScope,
  s.CustomDomainFullScope,
  s.ESVFullScope,
  s.AdminFederationFullScope,
  s.IdmFullScope,
  s.OpenIdScope,
  s.PromotionScope,
  s.ReleaseFullScope,
  s.SSOCookieFullScope,
  s.TelemetryFullScope,
];
const CLOUD_ADMIN_DEFAULT_SCOPES: string[] = [
  s.AnalyticsFullScope,
  s.DirectConfigurationSessionFullScope,
  s.AutoAccessFullScope,
  s.CertificateFullScope,
  s.ContentSecurityPolicyFullScope,
  s.CookieDomainsFullScope,
  s.CustomDomainFullScope,
  s.ESVFullScope,
  s.AdminFederationFullScope,
  s.IdmFullScope,
  s.IGAFullScope,
  s.OpenIdScope,
  s.PromotionScope,
  s.ReleaseFullScope,
  s.SSOCookieFullScope,
  s.ProxyConnectFullScope,
  s.WSFedAdminScope,
  s.TelemetryFullScope,
];
const FORGEOPS_ADMIN_DEFAULT_SCOPES: string[] = [s.IdmFullScope, s.OpenIdScope];
const forgeopsAdminScopes = FORGEOPS_ADMIN_DEFAULT_SCOPES.join(' ');
const serviceAccountDefaultScopes = SERVICE_ACCOUNT_DEFAULT_SCOPES.join(' ');

const fidcClientId = 'idmAdminClient';
const forgeopsClientId = 'idm-admin-ui';

/**
 * The only OAuth2 client confirmed (2026-09-05, against a real AIC tenant)
 * to support a real interactive loopback-redirect browser login on cloud —
 * `idmAdminClient`'s registered redirect URIs are limited to
 * `/platform/appAuthHelperRedirect.html` and reject a loopback `redirect_uri`
 * with `redirect_uri_mismatch`. This is Ping's own client for `aic-mcp-server`;
 * see the plan doc for the full evidence trail and the known Ping-branded
 * consent-screen limitation that comes with it.
 */
const CLOUD_BROWSER_LOGIN_CLIENT_ID = 'AICMCPClient';
/**
 * Confirmed scope for `CLOUD_BROWSER_LOGIN_CLIENT_ID`'s interactive login —
 * `openid` is rejected with `invalid_scope` by this client, so it must be
 * omitted (unlike every other admin scope list in this file).
 */
const CLOUD_LEGACY_BROWSER_ADMIN_SCOPES: string[] = [
  s.AmFullScope,
  s.IdmFullScope,
];
const cloudLegacyBrowserAdminScopes =
  CLOUD_LEGACY_BROWSER_ADMIN_SCOPES.join(' ');
/**
 * What a browser login (authorization code) on the built-in client asks for:
 * every scope the client offers at authorization (2026-11-14: a login that
 * asks for all five is granted all five, and the ESV and monitoring scopes
 * make the environment secrets and variables reachable, which a login for
 * `fr:am:* fr:idm:*` alone cannot).
 */
const CLOUD_BROWSER_ADMIN_SCOPES: string[] = [
  s.AmFullScope,
  s.IdmFullScope,
  s.ESVReadScope,
  s.ESVUpdateScope,
  s.MonitoringFullScope,
];
const cloudBrowserAdminScopes = CLOUD_BROWSER_ADMIN_SCOPES.join(' ');
/**
 * What a device authorization login on the built-in client asks for: the
 * same, without `fr:am:*`. A device login that asks for `fr:am:*` ends in
 * `500 server_error` after the approval on the tenants where this was
 * measured (2026-11-13 and 2026-11-14), and the token of a device login
 * carries no Access Management session, so it cannot call Access
 * Management anyway.
 */
const CLOUD_DEVICE_ADMIN_SCOPES: string[] = CLOUD_BROWSER_ADMIN_SCOPES.filter(
  (scope) => scope !== s.AmFullScope
);
const cloudDeviceAdminScopes = CLOUD_DEVICE_ADMIN_SCOPES.join(' ');
/**
 * What a device login falls back to when the client of a tenant refuses the
 * defaults above (invalid_scope): Identity Management only.
 */
const cloudDeviceFallbackScopes = s.IdmFullScope;

/**
 * Whether a failed login request was refused because the client does not offer
 * a requested scope (OAuth error invalid_scope): in the answer of the token or
 * device endpoint, or in the error of the loopback redirect of a browser login.
 * @param {unknown} error the error of the request
 * @returns {boolean} true for invalid_scope
 */
function isInvalidScopeError(error: unknown): boolean {
  const queue: unknown[] = [error];
  while (queue.length > 0) {
    const current = queue.shift() as any;
    if (!current) continue;
    if (current.response?.data?.error === 'invalid_scope') return true;
    if (
      current instanceof FrodoError &&
      /^Browser login failed: invalid_scope\b/.test(current.message)
    ) {
      return true;
    }
    if (Array.isArray(current.originalErrors)) {
      queue.push(...current.originalErrors);
    }
  }
  return false;
}
/**
 * `CLOUD_BROWSER_LOGIN_CLIENT_ID`'s one registered redirect URI, confirmed
 * (2026-09-07, empirically against a real AIC tenant by probing
 * `/oauth2/authorize` directly) to require an EXACT literal match on all
 * three of host, port, and path — `http://127.0.0.1:3000` (wrong host),
 * `http://localhost:54321` (wrong port), and `http://localhost:3000/callback`
 * (any path at all) each fail with `redirect_uri_mismatch`; only the bare
 * `http://localhost:3000` succeeds. Frodo has no control over this
 * registration (it's Ping's own client, shared with `aic-mcp-server`), so
 * cloud's default browser login must reproduce this exact value rather than
 * relying on the general-purpose loopback listener's own defaults
 * (`127.0.0.1`, an OS-assigned ephemeral port, and a `/callback` path) —
 * those are fine for a customer-supplied `--login-client-id`, whose
 * registration the customer controls, but not for this one.
 */
const CLOUD_BROWSER_LOGIN_REDIRECT_URI = 'http://localhost:3000';

export type UserSessionMetaType = AuthenticateSuccessResponse & {
  expires: number;
  from_cache?: boolean;
  // Captured from getSessionInfo() at the point it's already being called
  // (session-capture-script logins call it on every fresh login AND cache
  // resume, to validate the session and resolve the real username) — see
  // applySessionCaptureToken(). Optional: only present for session-capture
  // (ForgeOps/classic) entries, and only once a live session has actually
  // been captured.
  universalId?: string;
  latestAccessTime?: string;
  amCtxId?: string;
};
/**
 * Result of the anonymous deployment-type probe (see
 * `Authenticate.probeDeploymentType()`).
 */
export type DeploymentTypeProbe = {
  /**
   * 'cloud' | 'forgeops' | 'classic'. 'classic' is also what an inconclusive
   * probe returns, for backward compatibility: check `conclusive` before
   * trusting it.
   */
  deploymentType: string;
  /**
   * True when the evidence supports `deploymentType`: exactly one built-in
   * client redirected to the login (cloud or forgeops), or both clients
   * answered 400 (an AM that has neither built-in client: classic). False
   * when the host did not answer or answered something that is not
   * AM-shaped (404, 403, an HTML page, a redirect elsewhere, both clients
   * redirecting). An unreachable or mistyped host is inconclusive, not
   * classic.
   */
  conclusive: boolean;
  /** The raw per-client evidence the type was derived from. */
  responses: {
    /** Probe with the cloud built-in client (`idmAdminClient`). */
    idmAdminClient: { status?: number; redirected: boolean };
    /** Probe with the ForgeOps built-in client (`idm-admin-ui`). */
    idmAdminUi: { status?: number; redirected: boolean };
  };
};
type StepHandler = (step: AuthenticateStep) => Promise<AuthenticateStep>;
type MFAResult = {
  factor: string;
  supported: boolean;
};

// The probe is a pre-login convenience: an unreachable host should fail in
// seconds, not after the 30 second default of the HTTP client.
const PROBE_TIMEOUT_MS = 8000;

/**
 * The OAuth2 client id the admin login flows use, per instance. It is set while
 * the deployment type is determined (a client id the caller configured, else the
 * default of the deployment type) and read by the authorization code flow, so an
 * instance that has not determined it yet uses the default of a cloud tenant.
 * It is not module state: two instances in one process (the MCP server with
 * several connections, `createInstance` consumers) use their own.
 */
const adminClientIds = new WeakMap<State, string>();

function adminClientIdOf(state: State): string {
  return adminClientIds.get(state) ?? fidcClientId;
}

/**
 * Helper function to get cookie name
 * @param {State} state library state
 * @returns {string} cookie name
 */
async function determineCookieName(state: State): Promise<string> {
  const data = await getServerInfo({ state });
  debugMessage({
    message: `AuthenticateOps.determineCookieName: cookieName=${data.cookieName}`,
    state,
  });
  return data.cookieName;
}

/**
 * Helper function to determine if this is a setup mfa prompt in the ID Cloud tenant admin login journey
 * @param {AuthenticateStep} payload response from the previous authentication journey step
 * @param {State} state library state
 * @returns {Promise<MFAResult>} an object indicating if 2fa is required
 */
async function checkAndHandle2FA({
  payload,
  otpCallbackHandler,
  state,
}: {
  payload: AuthenticateStep;
  otpCallbackHandler: CallbackHandler;
  state: State;
}): Promise<MFAResult> {
  debugMessage({ message: `AuthenticateOps.checkAndHandle2FA: start`, state });
  for (const callback of payload.callbacks) {
    // select localAuthentication if Admin Federation is enabled
    if (callback.type === 'SelectIdPCallback') {
      debugMessage({
        message: `AuthenticateOps.checkAndHandle2FA: Admin federation enabled. Allowed providers:`,
        state,
      });
      let localAuth = false;
      for (const value of callback.output[0].value) {
        debugMessage({ message: `${value.provider}`, state });
        if (value.provider === 'localAuthentication') {
          localAuth = true;
        }
      }
      if (localAuth) {
        debugMessage({ message: `local auth allowed`, state });
        callback.input[0].value = 'localAuthentication';
      } else {
        debugMessage({ message: `local auth NOT allowed`, state });
      }
    }
    if (callback.type === 'HiddenValueCallback') {
      if (callback.input[0].value.includes('skip')) {
        // skippable = true;
        callback.input[0].value = 'Skip';
        // debugMessage(
        //   `AuthenticateOps.checkAndHandle2FA: end [need2fa=true, skippable=true]`
        // );
        // return {
        //   factor: 'None',
        //   supported: true,
        // };
      }
      if (callback.input[0].value.includes('webAuthnOutcome')) {
        // webauthn!!!
        debugMessage({
          message: `AuthenticateOps.checkAndHandle2FA: end [need2fa=true, unsupported factor: webauthn]`,
          state,
        });
        return {
          factor: 'WebAuthN',
          supported: false,
        };
      }
    }
    if (callback.type === 'NameCallback') {
      if (callback.output[0].value.includes('code')) {
        // skippable = false;
        debugMessage({
          message: `AuthenticateOps.checkAndHandle2FA: need2fa=true, skippable=false`,
          state,
        });
        if (!otpCallbackHandler)
          throw new FrodoError(
            `2fa required but no otpCallback function provided.`
          );
        // the handler fills the callback in place (its return value was
        // never read here); invoking it is what prompts for the OTP
        await otpCallbackHandler(callback);
        debugMessage({
          message: `AuthenticateOps.checkAndHandle2FA: end [need2fa=true, skippable=false, factor=Code]`,
          state,
        });
        return {
          factor: 'Code',
          supported: true,
        };
      } else {
        // answer callback
        callback.input[0].value = state.getUsername();
      }
    }
    if (callback.type === 'PasswordCallback') {
      // answer callback
      callback.input[0].value = state.getPassword();
    }
  }
  debugMessage({
    message: `AuthenticateOps.checkAndHandle2FA: end [need2fa=false]`,
    state,
  });
  // debugMessage(payload);
  return {
    factor: 'None',
    supported: true,
  };
}

/**
 * Helper function to set the default realm by deployment type
 * @param {State} state library state
 */
function determineDefaultRealm(state: State) {
  if (!state.getRealm() || state.getRealm() === Constants.DEFAULT_REALM_KEY) {
    state.setRealm(
      Constants.DEPLOYMENT_TYPE_REALM_MAP[state.getDeploymentType()]
    );
  }
}

/**
 * Helper function to determine the deployment type
 * @param {State} state library state
 * @returns {Promise<string>} deployment type
 */
async function determineDeploymentType(state: State): Promise<string> {
  debugMessage({
    message: `AuthenticateOps.determineDeploymentType: start`,
    state,
  });
  const cookieValue = state.getCookieValue();
  let deploymentType = state.getDeploymentType();

  switch (deploymentType) {
    case Constants.CLOUD_DEPLOYMENT_TYPE_KEY:
      adminClientIds.set(state, state.getAdminClientId() || fidcClientId);
      debugMessage({
        message: `AuthenticateOps.determineDeploymentType: end [type=${deploymentType}]`,
        state,
      });
      return deploymentType;

    case Constants.FORGEOPS_DEPLOYMENT_TYPE_KEY:
      adminClientIds.set(state, state.getAdminClientId() || forgeopsClientId);
      debugMessage({
        message: `AuthenticateOps.determineDeploymentType: end [type=${deploymentType}]`,
        state,
      });
      return deploymentType;

    case Constants.CLASSIC_DEPLOYMENT_TYPE_KEY:
      debugMessage({
        message: `AuthenticateOps.determineDeploymentType: end [type=${deploymentType}]`,
        state,
      });
      return deploymentType;

    // detect deployment type
    default: {
      // an admin client that a host of another type gave this instance is not the one of this host
      adminClientIds.delete(state);

      // if we are using a service account, we know it's cloud
      if (state.getUseBearerTokenForAmApis()) {
        debugMessage({
          message: `AuthenticateOps.determineDeploymentType: end [type=${Constants.CLOUD_DEPLOYMENT_TYPE_KEY}]`,
          state,
        });
        return Constants.CLOUD_DEPLOYMENT_TYPE_KEY;
      }

      const { challenge, method: challengeMethod } = createPkcePair();
      const redirectUri = new URL(
        redirectUrlTemplate,
        state.getHost()
      ).toString();

      const config = {
        maxRedirects: 0,
        headers: {
          [state.getCookieName()]: state.getCookieValue(),
          'Content-Type': 'application/x-www-form-urlencoded',
        },
      };
      let bodyFormData = `redirect_uri=${redirectUri}&scope=${s.OpenIdScope}&response_type=code&client_id=${fidcClientId}&csrf=${cookieValue}&decision=allow&code_challenge=${challenge}&code_challenge_method=${challengeMethod}`;

      deploymentType = Constants.CLASSIC_DEPLOYMENT_TYPE_KEY;
      try {
        await authorize({
          amBaseUrl: state.getHost(),
          data: bodyFormData,
          config,
          state,
        });
      } catch (e) {
        // debugMessage(e.response);
        const redirect = getFailedResponse(e);
        if (
          redirect?.status === 302 &&
          redirect.headers?.location?.indexOf('code=') > -1
        ) {
          verboseMessage({
            message:
              theme(state).emphasis(`ForgeRock Identity Cloud`) + ` detected.`,
            state,
          });
          deploymentType = Constants.CLOUD_DEPLOYMENT_TYPE_KEY;
        } else {
          try {
            bodyFormData = `redirect_uri=${redirectUri}&scope=${s.OpenIdScope}&response_type=code&client_id=${forgeopsClientId}&csrf=${state.getCookieValue()}&decision=allow&code_challenge=${challenge}&code_challenge_method=${challengeMethod}`;
            await authorize({
              amBaseUrl: state.getHost(),
              data: bodyFormData,
              config,
              state,
            });
          } catch (ex) {
            const redirect = getFailedResponse(ex);
            if (
              redirect?.status === 302 &&
              redirect.headers?.location?.indexOf('code=') > -1
            ) {
              // maybe we don't want to run through the auto-detect code if we get a custom admin client id?
              adminClientIds.set(
                state,
                state.getAdminClientId() || forgeopsClientId
              );
              verboseMessage({
                message:
                  theme(state).emphasis(`ForgeOps deployment`) + ` detected.`,
                state,
              });
              deploymentType = Constants.FORGEOPS_DEPLOYMENT_TYPE_KEY;
            } else {
              verboseMessage({
                message:
                  theme(state).emphasis(`Classic deployment`) + ` detected.`,
                state,
              });
            }
          }
        }
      }
      debugMessage({
        message: `AuthenticateOps.determineDeploymentType: end [type=${deploymentType}]`,
        state,
      });
      return deploymentType;
    }
  }
}

/**
 * Anonymous deployment-type probe (exported via
 * `frodo.login.probeDeploymentType` —
 * see the `Authenticate.probe` doc for the full contract). Two parallel
 * POSTs to `/oauth2/authorize`, one per built-in admin client, no
 * cookie/CSRF; the 302 pattern identifies cloud/forgeops, two 400s are
 * classic, and anything else (no answer, not AM-shaped) is inconclusive
 * (`conclusive: false`). The cloud and ForgeOps signals were verified live
 * 2026-10-12 against a real AIC tenant (302/400) and a real ForgeOps
 * deployment (400/302); the classic 400/400 signal is not verified live.
 *
 * NOT a replacement for `determineDeploymentType()` — that runs
 * authenticated, inside the login flow, and also honors an explicitly
 * configured type. This probe exists for the pre-auth window (no
 * profile, no session) where prompts/previews want the type before any
 * login can happen.
 * @param {object} params parameters object
 * @param {string} params.host the AM base URL to probe
 * @param {State} params.state library state (read-only: only the
 *   connection-shaping settings are consulted)
 * @returns {Promise<DeploymentTypeProbe>} the detected type plus raw evidence
 */
async function probeDeploymentType({
  host,
  state,
}: {
  host: string;
  state: State;
}): Promise<DeploymentTypeProbe> {
  debugMessage({
    message: `AuthenticateOps.probeDeploymentType: start [host=${removeUserInfo(host)}]`,
    state,
  });
  const redirectUri = new URL(redirectUrlTemplate, host).toString();
  const challenge = createPkcePair();

  // Deliberately NO csrf/cookie: the probe never authenticates. A 302
  // here is the login redirect (client exists + redirect registered),
  // not a consent success — exactly the anonymous signal.
  const probeClient = async (clientId: string) => {
    const bodyFormData = `redirect_uri=${encodeURIComponent(redirectUri)}&scope=${s.OpenIdScope}&response_type=code&client_id=${clientId}&csrf=&decision=allow&code_challenge=${challenge.challenge}&code_challenge_method=${challenge.method}`;
    try {
      await authorize({
        amBaseUrl: host,
        data: bodyFormData,
        config: {
          maxRedirects: 0,
          timeout: PROBE_TIMEOUT_MS,
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        },
        state,
      });
      // 2xx: consent succeeded without a session — not an expected shape,
      // but a 2xx from the fidc client still proves the client exists.
      return { status: 200, redirected: true };
    } catch (e) {
      const failed = getFailedResponse(e);
      const status = failed?.status;
      const location = failed?.headers?.location || '';
      const redirected = status === 302 && location.indexOf('UI/Login') > -1;
      debugMessage({
        message: `AuthenticateOps.probeDeploymentType: ${clientId} -> status=${status} redirected=${redirected}`,
        state,
      });
      return { status, redirected };
    }
  };

  // Both probes in parallel: ~1 round trip of latency either way.
  const [idmAdminClient, idmAdminUi] = await Promise.all([
    probeClient(fidcClientId),
    probeClient(forgeopsClientId),
  ]);

  let deploymentType = Constants.CLASSIC_DEPLOYMENT_TYPE_KEY;
  let conclusive = false;
  if (idmAdminClient.redirected && !idmAdminUi.redirected) {
    deploymentType = Constants.CLOUD_DEPLOYMENT_TYPE_KEY;
    conclusive = true;
    verboseMessage({
      message: theme(state).emphasis(`ForgeRock Identity Cloud`) + ` detected.`,
      state,
    });
  } else if (!idmAdminClient.redirected && idmAdminUi.redirected) {
    deploymentType = Constants.FORGEOPS_DEPLOYMENT_TYPE_KEY;
    conclusive = true;
    verboseMessage({
      message: theme(state).emphasis(`ForgeOps deployment`) + ` detected.`,
      state,
    });
  } else if (idmAdminClient.status === 400 && idmAdminUi.status === 400) {
    // an AM that knows neither built-in client answers both with 400
    conclusive = true;
    verboseMessage({
      message: theme(state).emphasis(`Classic deployment`) + ` detected.`,
      state,
    });
  }
  debugMessage({
    message: `AuthenticateOps.probeDeploymentType: end [type=${deploymentType}, conclusive=${conclusive}]`,
    state,
  });
  return {
    deploymentType,
    conclusive,
    responses: { idmAdminClient, idmAdminUi },
  };
}

const UNKNOWN_AM_VERSION = '0.0.0';

/**
 * Helper function to extract the semantic version string from a version info object
 * @param {Object} versionInfo version info object
 * @returns {String} semantic version
 */
export function getSemanticVersion(versionInfo) {
  const versionFields = [versionInfo?.version, versionInfo?.fullVersion];
  const semanticVersionRegex = /(\d+\.\d+\.\d+(?:\.\d+)*)/;

  for (const versionField of versionFields) {
    if (typeof versionField !== 'string') {
      continue;
    }
    const version = versionField.match(semanticVersionRegex);
    if (version) {
      return version[0];
    }
  }

  return UNKNOWN_AM_VERSION;
}

/**
 * Helper function to authenticate and obtain and store session cookie
 * @param {StepHandler} stepHandler function to handle any intermediate authentication step
 * @param {State} state library state
 * @returns {string} Session token or null
 */
async function getFreshUserSessionToken({
  stepHandler,
  state,
}: {
  stepHandler: StepHandler;
  state: State;
}): Promise<UserSessionMetaType> {
  debugMessage({
    message: `AuthenticateOps.getFreshUserSessionToken: start`,
    state,
  });
  // Username and password headers are only sent in the first request, assuming they both exist in the state
  const config: AxiosRequestConfig<object> = {};
  if (state.getUsername() && state.getPassword()) {
    config.headers = {
      'X-OpenAM-Username': state.getUsername(),
      'X-OpenAM-Password': state.getPassword(),
    };
  }
  try {
    let currentStep = null;

    while (true) {
      const response = await step({
        body: currentStep || {},
        config: currentStep ? {} : config,
        // always a new session: never send the one the state may hold from an
        // earlier login (see the empty tokenId check below)
        anonymous: true,
        state,
      });
      // Handle success response
      if ('tokenId' in response) {
        // With HttpOnly session cookies enabled AM answers a login that
        // carries a valid session with an empty tokenId. Installing it would
        // replace the working session with an empty one.
        if (typeof response.tokenId !== 'string' || response.tokenId === '') {
          throw new FrodoError(
            `AM completed the authentication but returned an empty session token (tokenId). AM does this when the request already carries a valid session and HttpOnly session cookies are enabled for the realm ('Stops sending tokenId').`
          );
        }
        // Get session expiration. AM reports two independent caps: the idle
        // timeout (maxIdleExpirationTime) and the absolute session lifetime
        // (maxSessionExpirationTime) — either can be the one that actually
        // ends the session first, so the effective expiry is whichever comes
        // sooner, not idle time alone.
        const { maxIdleExpirationTime, maxSessionExpirationTime } =
          await getSessionInfo({
            tokenId: response.tokenId,
            state,
          });
        const expires = Math.min(
          Date.parse(maxIdleExpirationTime),
          Date.parse(maxSessionExpirationTime)
        );
        debugMessage({
          message: `AuthenticateOps.getFreshUserSessionToken: end`,
          state,
        });
        return {
          ...response,
          from_cache: false,
          expires,
        };
      }
      // Handle error response (error responses should be thrown and caught already, but just in case they aren't)
      if ('code' in response) {
        throw new AxiosError(
          response.message,
          response.code,
          undefined,
          undefined,
          { data: response } as AxiosResponse
        );
      }
      // Handle step response
      if (!stepHandler) {
        throw new FrodoError(
          `No step handler function provided for user authentication.`
        );
      }
      currentStep = await stepHandler(response);
    }
  } catch (e) {
    debugMessage({
      message: `AuthenticateOps.getFreshUserSessionToken: end [no session]`,
      state,
    });
    throw new FrodoError('Error authenticating user', e);
  }
}

/**
 * Helper function to obtain user session token
 * @param {StepHandler} stepHandler function to handle any intermediate authentication step
 * @param {State} state library state
 * @returns {Promise<UserSessionMetaType>} session token or null
 */
async function getUserSessionToken(
  stepHandler: StepHandler,
  state: State
): Promise<UserSessionMetaType> {
  debugMessage({
    message: `AuthenticateOps.getUserSessionToken: start`,
    state,
  });
  let token: UserSessionMetaType = null;
  if (state.getUseTokenCache() && (await hasUserSessionToken({ state }))) {
    try {
      token = await readUserSessionToken({ state });
      token.from_cache = true;
      debugMessage({
        message: `AuthenticateOps.getUserSessionToken: cached`,
        state,
      });
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
    } catch (error) {
      debugMessage({
        message: `AuthenticateOps.getUserSessionToken: failed cache read`,
        state,
      });
    }
  }
  if (!token) {
    token = await getFreshUserSessionToken({
      stepHandler,
      state,
    });
    token.from_cache = false;
    debugMessage({
      message: `AuthenticateOps.getUserSessionToken: fresh`,
      state,
    });
  }
  // A session that came out of the cache is already stored: saving it again
  // would only write (and race other processes) for nothing.
  if (state.getUseTokenCache() && !token.from_cache) {
    await saveUserSessionToken({ token, subject: state.getUsername(), state });
  }
  debugMessage({
    message: `AuthenticateOps.getUserSessionToken: end`,
    state,
  });
  return token;
}

/**
 * The available service account scopes of an instance's tenant, kept to avoid
 * multiple calls to the API, which is especially relevant for cloud where the
 * list of scopes can be quite long and deeply nested. Kept per instance, with
 * the host it was read from: another instance, or the same instance pointed at
 * another host, reads its own list.
 */
const availableServiceAccountScopesCache = new WeakMap<
  State,
  { host: string; scopes: ServiceAccountScope[] }
>();

/**
 * The service account scopes of the instance's tenant, read once for each
 * instance and host. A read that fails throws and is not kept, so that the next
 * call reads again.
 * @param {State} state library state
 * @returns {Promise<ServiceAccountScope[]>} the scopes
 */
async function readCachedServiceAccountScopes(
  state: State
): Promise<ServiceAccountScope[]> {
  const host = state.getHost();
  let cached = availableServiceAccountScopesCache.get(state);
  if (!cached || cached.host !== host) {
    cached = {
      host,
      scopes: (await readServiceAccountScopes({
        flatten: false,
        state,
      })) as ServiceAccountScope[],
    };
    availableServiceAccountScopesCache.set(state, cached);
  }
  return cached.scopes;
}

/**
 * Get available service account scopes, optionally flattened, and cache the result to avoid multiple API calls
 * @param param0 Object containing flatten flag and state
 * @returns Promise resolving to an array of ServiceAccountScope objects or a flattened array of scope strings
 */
async function getAvailableServiceAccountScopes({
  flatten = false,
  state,
}: {
  flatten: boolean;
  state: State;
}): Promise<ServiceAccountScope[] | string[]> {
  debugMessage({
    message: `AuthenticateOps.getAvailableServiceAccountScopes: start`,
    state,
  });
  try {
    const scopes = await readCachedServiceAccountScopes(state);
    if (flatten) {
      return flattenScopes(scopes) as string[];
    }
    return scopes;
  } catch (error) {
    debugMessage({
      message: `AuthenticateOps.getAvailableServiceAccountScopes: error reading service account scopes: ${error}`,
      state,
    });
    return [] as ServiceAccountScope[];
  }
}

async function getAdminUserScopes({ state }: { state: State }) {
  debugMessage({
    message: `AuthenticateOps.getAdminUserScopes: start`,
    state,
  });
  if (state.getDeploymentType() === Constants.FORGEOPS_DEPLOYMENT_TYPE_KEY) {
    debugMessage({
      message: `AuthenticateOps.getAdminUserScopes: end with forgeops scopes ${forgeopsAdminScopes}`,
      state,
    });
    return forgeopsAdminScopes;
  } else if (
    state.getDeploymentType() === Constants.CLOUD_DEPLOYMENT_TYPE_KEY
  ) {
    try {
      const availableScopes = (await getAvailableServiceAccountScopes({
        flatten: true,
        state,
      })) as string[];
      availableScopes.push(s.OpenIdScope);
      const cloudAdminScopes = CLOUD_ADMIN_DEFAULT_SCOPES.filter((scope) =>
        availableScopes.includes(scope)
      );
      debugMessage({
        message: `AuthenticateOps.getAdminUserScopes: end with cloud scopes ${cloudAdminScopes.join(' ')}`,
        state,
      });
      return cloudAdminScopes.join(' ');
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
    } catch (error) {
      debugMessage({
        message: `AuthenticateOps.getAdminUserScopes: end with minimal cloud scopes ${CLOUD_ADMIN_MINIMAL_SCOPES.join(' ')}`,
        state,
      });
      return CLOUD_ADMIN_MINIMAL_SCOPES.join(' ');
    }
  }
  debugMessage({
    message: `AuthenticateOps.getAdminUserScopes: end without scopes: Unsupported deployment type: ${state.getDeploymentType()}, expected ${Constants.FORGEOPS_DEPLOYMENT_TYPE_KEY} or ${Constants.CLOUD_DEPLOYMENT_TYPE_KEY}`,
    state,
  });
  throw new FrodoError(
    `Unsupported deployment type: ${state.getDeploymentType()}, expected ${Constants.FORGEOPS_DEPLOYMENT_TYPE_KEY} or ${Constants.CLOUD_DEPLOYMENT_TYPE_KEY}`
  );
}

/**
 * Helper function to obtain an oauth2 authorization code
 * @param {string} scope oauth2 scope
 * @param {string} redirectUri oauth2 redirect uri
 * @param {string} codeChallenge PKCE code challenge
 * @param {string} codeChallengeMethod PKCE code challenge method
 * @param {State} state library state
 * @returns {string} oauth2 authorization code or null
 */
async function getAuthCode(
  scope: string,
  redirectUri: string,
  codeChallenge: string,
  codeChallengeMethod: string,
  state: State
): Promise<string> {
  debugMessage({
    message: `AuthenticateOps.getAuthCode: start`,
    state,
  });
  try {
    const bodyFormData = `redirect_uri=${redirectUri}&scope=${scope}&response_type=code&client_id=${adminClientIdOf(state)}&csrf=${state.getCookieValue()}&decision=allow&code_challenge=${codeChallenge}&code_challenge_method=${codeChallengeMethod}`;
    const config = {
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      maxRedirects: 0,
    };
    let response = undefined;
    try {
      response = await authorize({
        amBaseUrl: state.getHost(),
        data: bodyFormData,
        config,
        state,
      });
    } catch (error) {
      response = getFailedResponse(error);
      if (response.status < 200 || response.status > 399) {
        throw error;
      }
    }
    const redirectLocationURL = response.headers?.location;
    const parsedUrl = new URL(redirectLocationURL, state.getHost());
    const code = parsedUrl.searchParams.get('code');
    if (code) {
      debugMessage({
        message: `AuthenticateOps.getAuthCode: end with code`,
        state,
      });
      return code;
    }
    debugMessage({
      message: `AuthenticateOps.getAuthCode: end without code`,
      state,
    });
    throw new FrodoError(`Authz code not found`);
  } catch (error) {
    debugMessage({
      message: `AuthenticateOps.getAuthCode: end without code`,
      state,
    });
    throw new FrodoError(`Error getting authz code`, error);
  }
}

/**
 * Helper function to obtain oauth2 access token
 * @param {State} state library state
 * @returns {Promise<AccessTokenMetaType>} access token or null
 */
async function getFreshUserBearerToken({
  state,
}: {
  state: State;
}): Promise<AccessTokenMetaType> {
  debugMessage({
    message: `AuthenticateOps.getAccessTokenForUser: start`,
    state,
  });
  try {
    const { verifier, challenge, method: challengeMethod } = createPkcePair();
    const redirectUri = new URL(
      state.getAdminClientRedirectUri() || redirectUrlTemplate,
      state.getHost()
    ).toString();
    const scope = await getAdminUserScopes({ state });
    const authCode = await getAuthCode(
      scope,
      redirectUri,
      challenge,
      challengeMethod,
      state
    );
    let response: AccessTokenMetaType = null;
    if (state.getDeploymentType() === Constants.CLOUD_DEPLOYMENT_TYPE_KEY) {
      const config = {
        auth: {
          username: adminClientIdOf(state),
          password: adminClientPassword,
        },
      };
      const bodyFormData = `redirect_uri=${redirectUri}&grant_type=authorization_code&code=${authCode}&code_verifier=${verifier}`;
      response = await accessToken({
        amBaseUrl: state.getHost(),
        data: bodyFormData,
        config,
        state,
      });
    } else {
      const bodyFormData = `client_id=${adminClientIdOf(state)}&redirect_uri=${redirectUri}&grant_type=authorization_code&code=${authCode}&code_verifier=${verifier}`;
      response = await accessToken({
        amBaseUrl: state.getHost(),
        data: bodyFormData,
        config: {},
        state,
      });
    }
    if ('access_token' in response) {
      debugMessage({
        message: `AuthenticateOps.getAccessTokenForUser: end with token`,
        state,
      });
      return response;
    }
    throw new FrodoError(`No access token in response`);
  } catch (error) {
    throw new FrodoError(`Error getting access token for user`, error);
  }
}

/**
 * Helper function to obtain oauth2 access token
 * @param {State} state library state
 * @returns {Promise<AccessTokenMetaType>} access token or null
 */
async function getFreshPfUserBearerToken({
  state,
}: {
  state: State;
}): Promise<AccessTokenMetaType> {
  debugMessage({
    message: `AuthenticateOps.getFreshPfUserBearerToken: start`,
    state,
  });
  try {
    const { verifier, challenge, method: challengeMethod } = createPkcePair();
    const redirectUri = new URL(
      state.getAdminClientRedirectUri() || redirectUrlTemplate,
      state.getHost()
    ).toString();
    const scope = Constants.AVAILABLE_SCOPES.WSFedAdminScope;
    const authCode = await getAuthCode(
      scope,
      redirectUri,
      challenge,
      challengeMethod,
      state
    );
    let response: AccessTokenMetaType = null;
    if (state.getDeploymentType() === Constants.CLOUD_DEPLOYMENT_TYPE_KEY) {
      const config = {
        auth: {
          username: adminClientIdOf(state),
          password: adminClientPassword,
        },
      };
      const bodyFormData = `redirect_uri=${redirectUri}&grant_type=authorization_code&code=${authCode}&code_verifier=${verifier}`;
      response = await accessToken({
        amBaseUrl: state.getHost(),
        data: bodyFormData,
        config,
        state,
      });
    } else {
      const bodyFormData = `client_id=${adminClientIdOf(state)}&redirect_uri=${redirectUri}&grant_type=authorization_code&code=${authCode}&code_verifier=${verifier}`;
      response = await accessToken({
        amBaseUrl: state.getHost(),
        data: bodyFormData,
        config: {},
        state,
      });
    }
    if ('access_token' in response) {
      debugMessage({
        message: `AuthenticateOps.getFreshPfUserBearerToken: end with token`,
        state,
      });
      return response;
    }
    throw new FrodoError(`No access token in response`);
  } catch (error) {
    throw new FrodoError(`Error getting fresh pf user bearer token`, error);
  }
}

/**
 * Helper function to obtain oauth2 access token
 * @param {State} state library state
 * @returns {Promise<AccessTokenMetaType>} access token or null
 */
async function getUserBearerToken(state: State): Promise<AccessTokenMetaType> {
  debugMessage({
    message: `AuthenticateOps.getUserBearerToken: start`,
    state,
  });
  let token: AccessTokenMetaType = null;
  if (state.getUseTokenCache() && (await hasUserBearerToken({ state }))) {
    try {
      token = await readUserBearerToken({ state });
      token.from_cache = true;
      debugMessage({
        message: `AuthenticateOps.getUserBearerToken: end [cached]`,
        state,
      });
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
    } catch (error) {
      debugMessage({
        message: `AuthenticateOps.getUserBearerToken: end [failed cache read]`,
        state,
      });
    }
  }
  if (!token) {
    token = await getFreshUserBearerToken({ state });
    token.from_cache = false;
    debugMessage({
      message: `AuthenticateOps.getUserBearerToken: end [fresh]`,
      state,
    });
  }
  if (state.getUseTokenCache() && !token.from_cache) {
    await saveUserBearerToken({ token, subject: state.getUsername(), state });
  }
  return token;
}

/**
 * Helper function to obtain oauth2 access token
 * @param {State} state library state
 * @returns {Promise<AccessTokenMetaType>} access token or null
 */
async function getPfUserBearerToken(
  state: State
): Promise<AccessTokenMetaType> {
  debugMessage({
    message: `AuthenticateOps.getPfUserBearerToken: start`,
    state,
  });
  let token: AccessTokenMetaType = null;
  if (
    state.getUseTokenCache() &&
    (await hasToken({ tokenType: 'pfUserBearer', state }))
  ) {
    try {
      token = (await readToken({
        tokenType: 'pfUserBearer',
        state,
      })) as AccessTokenMetaType;
      token.from_cache = true;
      debugMessage({
        message: `AuthenticateOps.getPfUserBearerToken: end [cached]`,
        state,
      });
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
    } catch (error) {
      debugMessage({
        message: `AuthenticateOps.getPfUserBearerToken: end [failed cache read]`,
        state,
      });
    }
  }
  if (!token) {
    token = await getFreshPfUserBearerToken({ state });
    token.from_cache = false;
    debugMessage({
      message: `AuthenticateOps.getPfUserBearerToken: end [fresh]`,
      state,
    });
  }
  if (state.getUseTokenCache() && !token.from_cache) {
    await saveToken({ tokenType: 'pfUserBearer', token, state });
  }
  return token;
}

export function createPayload(serviceAccountId: string, host: string) {
  const u = parseUrl(host);
  const aud = `${u.origin}${
    u.port ? '' : `:${u.protocol === 'https' ? '443' : '80'}`
  }${u.pathname.replace(/\/$/, '')}/oauth2/access_token`;

  // Cross platform way of setting JWT expiry time 3 minutes in the future, expressed as number of seconds since EPOCH
  const exp = Math.floor(new Date().getTime() / 1000 + 180);

  // A unique ID for the JWT which is required when requesting the openid scope
  const jti = v4();

  const iss = serviceAccountId;
  const sub = serviceAccountId;

  // Create the payload for our bearer token
  const payload = { iss, sub, aud, exp, jti };

  return payload;
}

/**
 * An Ed25519 key that sshpk has read, as PKCS#8 PEM. sshpk writes this type in
 * a form that OpenSSL 3.0 (Node.js 22.12) does not read, so it is written by
 * Node.js from the two parts of the key.
 * @param {sshpk.PrivateKey} key the key
 * @returns {string} the PEM
 */
function ed25519Pkcs8(key: sshpk.PrivateKey): string {
  const { A, k } = (
    key as unknown as { part: Record<string, { data: Buffer }> }
  ).part;
  return createPrivateKey({
    key: {
      kty: 'OKP',
      crv: 'Ed25519',
      x: A.data.toString('base64url'),
      d: k.data.toString('base64url'),
    },
    format: 'jwk',
  }).export({ type: 'pkcs8', format: 'pem' }) as string;
}

/**
 * The Amster private key, PEM or OpenSSH, as PKCS#8 PEM
 * @param {string} privateKey the private key
 * @returns {string} the key as unencrypted PKCS#8 PEM
 */
export function amsterPrivateKeyPkcs8(privateKey: string): string {
  const parsed = sshpk.parsePrivateKey(privateKey, 'auto', {
    filename: 'amster-private-key',
  });
  return parsed.type === 'ed25519'
    ? ed25519Pkcs8(parsed)
    : parsed.toString('pkcs8');
}

/**
 * The signed token that answers the Amster login: the user name and the nonce that the server sent, signed with the
 * Amster private key. The algorithm follows from the key: RS256 for RSA, ES256, ES384 or ES512 for an EC key and
 * EdDSA for an Ed25519 key.
 * @param {string} privateKey the private key: PEM or OpenSSH
 * @param {string} username the user to log in
 * @param {string} nonce the value of the callback of the server
 * @returns {Promise<string>} the signed token
 */
export async function createAmsterAssertion({
  privateKey,
  username,
  nonce,
}: {
  privateKey: string;
  username: string;
  nonce: string;
}): Promise<string> {
  // Normalize the amster private key (PEM in any of the supported
  // formats) to PKCS#8 via sshpk, then import it as a jose key.
  const pkcs8 = amsterPrivateKeyPkcs8(privateKey);
  const alg = getKeyObjectSigningAlgorithm(createPrivateKey(pkcs8));
  const key = await importPKCS8(pkcs8, alg);
  const header = {
    typ: 'jwt',
    kid: sshpk
      .parsePrivateKey(privateKey)
      .toPublic()
      .toString('ssh')
      .split(' ')[1],
  };
  return createSignedJwtToken({ sub: username, nonce }, key, header);
}

/**
 * The error of a token request of a service account, said as what it is when the server does not know the algorithm
 * that the assertion was signed with: the algorithm follows from the key, so another key is what helps.
 * @param {FrodoError} error the error of the request
 * @param {JwkPrivate} saJwk the key that signed the assertion
 * @returns {FrodoError} a `FrodoError` with the code `SIGNING_ALGORITHM_NOT_ACCEPTED` for that answer, else `error`
 */
function signingAlgorithmRefusalOf(
  error: FrodoError,
  saJwk: JwkPrivate
): FrodoError {
  const said = `${error.httpErrorText} ${error.httpDescription} ${error.httpMessage}`;
  if (error.httpStatus !== 400 || !/unknown signing algorithm/i.test(said)) {
    return error;
  }
  const alg = getJwkSigningAlgorithm(saJwk);
  // what the platform does with a post-quantum key is said for such a key only:
  // another server that refuses another key has its own reasons
  const platform = alg.startsWith('ML-DSA')
    ? ' PingOne Advanced Identity Cloud did not accept post-quantum (ML-DSA) keys in December 2026; an RSA or an EC P-256 key works there.'
    : '';
  return new FrodoError(
    `The server does not accept the signing algorithm ${alg} of the service account key: it answered "Unknown Signing Algorithm".${platform}`,
    error,
    'SIGNING_ALGORITHM_NOT_ACCEPTED'
  );
}

/**
 * A token of the service account of the state with one scope only, for a read that the token of the session has no
 * scope for. The list that a login asks for holds the full scope of an API and not always its read scope, so an account
 * that was granted the read scope alone is never asked for it. The token is not cached and not kept in the state. An
 * account that does not have the scope, and any other failure of the request, gives `undefined`: one request, no retry,
 * and the pre-flight check of the read then says what the session lacks.
 * @param {object} params parameters object
 * @param {string} params.scope the one scope to ask for
 * @param {State} params.state library state
 * @returns {Promise<string | undefined>} the access token, or undefined when the platform did not give one
 */
export async function getSaBearerTokenForScope({
  scope,
  state,
}: {
  scope: string;
  state: State;
}): Promise<string | undefined> {
  try {
    const payload = createPayload(state.getServiceAccountId(), state.getHost());
    const jwt = await createSignedJwtToken(
      payload,
      state.getServiceAccountJwk()
    );
    const response = await accessToken({
      amBaseUrl: state.getHost(),
      data: `assertion=${jwt}&client_id=service-account&grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&scope=${scope}`,
      config: {},
      state,
    });
    return response?.access_token;
  } catch (error) {
    debugMessage({
      message: `AuthenticateOps.getSaBearerTokenForScope: no token for [${scope}]: ${(error as Error).message}`,
      state,
    });
    return undefined;
  }
}

/**
 * Get fresh access token for service account
 * @param {State} state library state
 * @returns {Promise<AccessTokenResponseType>} response object containg token, scope, type, and expiration in seconds
 */
export async function getFreshSaBearerToken({
  saId = undefined,
  saJwk = undefined,
  scopes = undefined,
  state,
}: {
  saId?: string;
  saJwk?: JwkPrivate;
  /** the space separated scopes to ask for; else the list of the state, else the default list */
  scopes?: string;
  state: State;
}): Promise<AccessTokenMetaType> {
  debugMessage({
    message: `AuthenticateOps.getFreshSaBearerToken: start`,
    state,
  });
  saId = saId ? saId : state.getServiceAccountId();
  saJwk = saJwk ? saJwk : state.getServiceAccountJwk();
  const payload = createPayload(saId, state.getHost());
  const jwt = await createSignedJwtToken(payload, saJwk);
  const scope =
    scopes || state.getServiceAccountScope() || serviceAccountDefaultScopes;
  const bodyFormData = `assertion=${jwt}&client_id=service-account&grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&scope=${scope}`;
  let response: AccessTokenMetaType;
  try {
    response = await accessToken({
      amBaseUrl: state.getHost(),
      data: bodyFormData,
      config: {},
      state,
    });
  } catch (error) {
    const err: FrodoError = error as FrodoError;
    if (
      err.isHttpError &&
      err.httpErrorText === 'invalid_scope' &&
      err.httpDescription?.startsWith('Unsupported scope for service account: ')
    ) {
      const invalidScopes: string[] = err.httpDescription
        .substring(39)
        .split(',');
      const finalScopes: string[] = scope.split(' ').filter((el) => {
        return !invalidScopes.includes(el);
      });
      const bodyFormData = `assertion=${jwt}&client_id=service-account&grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&scope=${finalScopes.join(
        ' '
      )}`;
      response = await accessToken({
        amBaseUrl: state.getHost(),
        data: bodyFormData,
        config: {},
        state,
      });
    } else {
      // Re-throw non-invalid_scope errors instead of silently failing
      throw signingAlgorithmRefusalOf(err, saJwk);
    }
  }
  if ('access_token' in response) {
    debugMessage({
      message: `AuthenticateOps.getFreshSaBearerToken: end`,
      state,
    });
    return response;
  }
  debugMessage({
    message: `AuthenticateOps.getFreshSaBearerToken: end [No access token in response]`,
    state,
  });
  return null;
}

/**
 * Get fresh PingFed access token for service account
 * @param {State} state library state
 * @returns {Promise<AccessTokenResponseType>} response object containg token, scope, type, and expiration in seconds
 */
export async function getFreshPfSaBearerToken({
  saId = undefined,
  saJwk = undefined,
  state,
}: {
  saId?: string;
  saJwk?: JwkPrivate;
  state: State;
}): Promise<AccessTokenMetaType> {
  debugMessage({
    message: `AuthenticateOps.getFreshPfSaBearerToken: start`,
    state,
  });
  saId = saId ? saId : state.getServiceAccountId();
  saJwk = saJwk ? saJwk : state.getServiceAccountJwk();
  const payload = createPayload(saId, state.getHost());
  const jwt = await createSignedJwtToken(payload, saJwk);
  const scope = Constants.AVAILABLE_SCOPES.WSFedAdminScope;
  const bodyFormData = `assertion=${jwt}&client_id=service-account&grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&scope=${scope}`;
  let response: AccessTokenMetaType;
  try {
    response = await accessToken({
      amBaseUrl: state.getHost(),
      data: bodyFormData,
      config: {},
      state,
    });
  } catch (error) {
    const err: FrodoError = error as FrodoError;
    if (
      err.isHttpError &&
      err.httpErrorText === 'invalid_scope' &&
      err.httpDescription?.startsWith('Unsupported scope for service account: ')
    ) {
      const invalidScopes: string[] = err.httpDescription
        .substring(39)
        .split(',');
      const finalScopes: string[] = scope.split(' ').filter((el) => {
        return !invalidScopes.includes(el);
      });
      const bodyFormData = `assertion=${jwt}&client_id=service-account&grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&scope=${finalScopes.join(
        ' '
      )}`;
      response = await accessToken({
        amBaseUrl: state.getHost(),
        data: bodyFormData,
        config: {},
        state,
      });
    } else {
      // Re-throw non-invalid_scope errors instead of silently failing
      throw signingAlgorithmRefusalOf(err, saJwk);
    }
  }
  if ('access_token' in response) {
    debugMessage({
      message: `AuthenticateOps.getFreshPfSaBearerToken: end`,
      state,
    });
    return response;
  }
  debugMessage({
    message: `AuthenticateOps.getFreshPfSaBearerToken: end [No access token in response]`,
    state,
  });
  return null;
}

/**
 * Real service-account name for the token cache's subject index, resolved
 * via IDM (mirrors `getLoggedInSubject()`'s own resolution, kept separate
 * since that one formats a full "service account X [id]" display string
 * for the login success message, not a bare name for the index). Only
 * attempted for a freshly-acquired token — `getSaBearerToken()` re-saves
 * on every cache hit too, and re-resolving on every one of those would add
 * a network call to a path that's supposed to stay cheap on repeat;
 * `undefined` leaves whatever's already indexed for this host untouched,
 * the same convention `resolveBrowserLoginSubject()` uses.
 */
async function resolveServiceAccountSubject(
  token: AccessTokenMetaType,
  state: State
): Promise<string | undefined> {
  if (token.from_cache) {
    return undefined;
  }
  try {
    // getServiceAccount()'s IDM call authenticates with state's bearer
    // token — normally installed by getSaBearerToken()'s own caller, but
    // only *after* it returns. Install it here too so this lookup (which
    // runs before that point) isn't unauthenticated; harmless to set
    // early, since the caller's own subsequent call just re-sets the same
    // value.
    state.setBearerTokenMeta(token);
    const { name } = await getServiceAccount({
      serviceAccountId: state.getServiceAccountId(),
      state,
    });
    return name;
  } catch {
    return state.getServiceAccountId();
  }
}

/**
 * Get cached or fresh access token for service account
 * @param {State} state library state
 * @returns {Promise<AccessTokenResponseType>} response object containg token, scope, type, and expiration in seconds
 */
export async function getSaBearerToken({
  state,
}: {
  state: State;
}): Promise<AccessTokenMetaType> {
  try {
    debugMessage({
      message: `AuthenticateOps.getSaBearerToken: start`,
      state,
    });
    let token: AccessTokenMetaType = null;
    // a renewal asks for the default list, whatever the state holds, and no cached token answers it
    const renew = state.getRenewServiceAccountScopes();
    if (
      !renew &&
      state.getUseTokenCache() &&
      (await hasSaBearerToken({ state }))
    ) {
      try {
        token = await readSaBearerToken({ state });
        token.from_cache = true;
        debugMessage({
          message: `AuthenticateOps.getSaBearerToken: end [cached]`,
          state,
        });
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
      } catch (error) {
        debugMessage({
          message: `AuthenticateOps.getSaBearerToken: end [failed cache read]`,
          state,
        });
      }
    }
    if (!token) {
      token = await getFreshSaBearerToken({
        scopes: renew ? serviceAccountDefaultScopes : undefined,
        state,
      });
      token.from_cache = false;
      debugMessage({
        message: `AuthenticateOps.getSaBearerToken: end [fresh]`,
        state,
      });
    }
    if (renew) {
      // the cache must not hand out a token of the old list again, also to a later run when this one does not use it
      removeToken({ tokenType: 'saBearer', state });
      // what was granted is the list of this instance from now on: a refresh asks for it and needs no second request
      state.setServiceAccountScope(token.scope);
      state.setRenewServiceAccountScopes(false);
    }
    if (state.getUseTokenCache() && !token.from_cache) {
      await saveSaBearerToken({
        token,
        subject: await resolveServiceAccountSubject(token, state),
        state,
      });
    }
    return token;
  } catch (error) {
    throw new FrodoError(
      `Error getting access token for service account`,
      error
    );
  }
}

/**
 * Get cached or fresh PingFed access token for service account
 * @param {State} state library state
 * @returns {Promise<AccessTokenResponseType>} response object containg token, scope, type, and expiration in seconds
 */
export async function getPfSaBearerToken({
  state,
}: {
  state: State;
}): Promise<AccessTokenMetaType> {
  try {
    debugMessage({
      message: `AuthenticateOps.getPfSaBearerToken: start`,
      state,
    });
    let token: AccessTokenMetaType = null;
    if (
      state.getUseTokenCache() &&
      (await hasToken({ tokenType: 'pfSaBearer', state }))
    ) {
      try {
        token = (await readToken({
          tokenType: 'pfSaBearer',
          state,
        })) as AccessTokenMetaType;
        token.from_cache = true;
        debugMessage({
          message: `AuthenticateOps.getPfSaBearerToken: end [cached]`,
          state,
        });
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
      } catch (error) {
        debugMessage({
          message: `AuthenticateOps.getPfSaBearerToken: end [failed cache read]`,
          state,
        });
      }
    }
    if (!token) {
      token = await getFreshPfSaBearerToken({ state });
      token.from_cache = false;
      debugMessage({
        message: `AuthenticateOps.getPfSaBearerToken: end [fresh]`,
        state,
      });
    }
    if (state.getUseTokenCache() && !token.from_cache) {
      await saveToken({ tokenType: 'pfSaBearer', token, state });
    }
    return token;
  } catch (error) {
    throw new FrodoError(
      `Error getting access token for service account`,
      error
    );
  }
}

/**
 * Helper function to determine whether the deployment is an iga cloud tenant or not, and set the state accordingly. A failed
 * read of the scopes, or an empty list, says nothing about the tenant: the status stays unknown, so that deletes leave what
 * Identity Governance provides and a connection profile does not keep it, and it is determined by a later login.
 * @param state library state
 */
async function determineIsIGATenant(state: State): Promise<void> {
  if (state.getIsIGA() !== undefined) return;
  let scopes: ServiceAccountScope[];
  try {
    scopes = await readCachedServiceAccountScopes(state);
  } catch (error) {
    debugMessage({
      message: `AuthenticateOps.determineIsIGATenant: unknown, error reading service account scopes: ${error}`,
      state,
    });
    return;
  }
  if (!scopes?.length) return;
  // Check if the IGA scope is part of the possible scopes since non IGA tenants do not have this scope as a possible scope
  state.setIsIGA(
    scopes.some((s) => s.scope === Constants.AVAILABLE_SCOPES.IGAFullScope)
  );
}

/**
 * Helper function to determine whether the deployment is a PingFed cloud tenant or not, and set the state accordingly
 * @param state library state
 */
async function determineIsPingFedTenant(state: State): Promise<void> {
  if (state.getIsPingFed() !== undefined) return;
  // Check if the PingFed scope is part of the possible scopes since non PingFed tenants do not have this scope as a possible scope
  state.setIsPingFed(
    (
      (await getAvailableServiceAccountScopes({
        flatten: false,
        state,
      })) as ServiceAccountScope[]
    ).some((s) => s.scope === Constants.AVAILABLE_SCOPES.WSFedAdminScope)
  );
}

/**
 * Helper function to determine deployment type, default realm, and version and update library state
 * @param state library state
 */
async function determineDeploymentTypeAndDefaultRealmAndVersion(
  state: State
): Promise<void> {
  debugMessage({
    message: `AuthenticateOps.determineDeploymentTypeAndDefaultRealmAndVersion: start`,
    state,
  });
  // a type that is known stays as it was set; one that is detected here is the type of this host
  const known = state.getDeploymentType();
  const deploymentType = await determineDeploymentType(state);
  if (!known) state.setDeploymentType(deploymentType, true);
  determineDefaultRealm(state);
  debugMessage({
    message: `AuthenticateOps.determineDeploymentTypeAndDefaultRealmAndVersion: realm=${state.getRealm()}, type=${state.getDeploymentType()}`,
    state,
  });

  const versionInfo = await getServerVersionInfo({ state });

  // https://github.com/rockcarver/frodo-cli/issues/109
  debugMessage({ message: `Full version: ${versionInfo.fullVersion}`, state });

  const version = await getSemanticVersion(versionInfo);
  state.setAmVersion(version);

  // IDM version is deliberately NOT probed here. It is only ever consumed by
  // MCP's forgeops docs routing (see mcp/DocsContext.ts), which fetches and
  // caches it lazily on first use instead of paying for an extra IDM round
  // trip on every login regardless of whether anything needs it.

  debugMessage({
    message: `AuthenticateOps.determineDeploymentTypeAndDefaultRealmAndVersion: end`,
    state,
  });
}

/**
 * Get logged-in subject
 * @param {State} state library state
 * @returns {string} a string identifying subject type and id
 */
async function getLoggedInSubject(state: State): Promise<string> {
  let subjectString = `user ${state.getUsername()}`;
  if (state.getUseBearerTokenForAmApis()) {
    try {
      const name = (
        await getServiceAccount({
          serviceAccountId: state.getServiceAccountId(),
          state,
        })
      ).name;
      subjectString = `service account ${name} [${state.getServiceAccountId()}]`;
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
    } catch (error) {
      subjectString = `service account ${state.getServiceAccountId()}`;
    }
  }
  return subjectString;
}

/**
 * What `getTokens()` last authenticated an instance as: the identity (see
 * `authenticationIdentity()`) and the subject it reported.
 */
const authenticatedAs = new WeakMap<
  State,
  {
    identity: string;
    subject: string;
    /** When this instance obtained the credentials from the server; unset when they came from the token cache. */
    issuedAt?: number;
  }
>();

/** The instances that were disposed: a login that is still running ends without setting a refresh timer. */
const disposed = new WeakSet<State>();

/** The login that a consumer-facing `getTokens()` call has in flight, per instance. */
const loginsInFlight = new WeakMap<
  State,
  { call: string; promise: Promise<Tokens> }
>();

/**
 * Who `getTokens()` would authenticate as: the host, the credentials in the
 * state and the options that decide which credential is used. A one-way hash
 * that only lives in memory. Another value than the one recorded after the last
 * login (another user name, password, service account, override) means the
 * tokens in the state are not the ones this call would obtain.
 *
 * Browser login keeps its own handling (it has no credential to compare, and
 * its sessions are reused through the cache) and has no identity.
 */
export function authenticationIdentity({
  forceLoginAsUser,
  credentialOverride,
  autoRefresh,
  types,
  state,
}: {
  forceLoginAsUser: boolean;
  credentialOverride?: 'user' | 'svcacct' | 'amster' | 'browser';
  autoRefresh: boolean;
  types: string[];
  state: State;
}): string | undefined {
  if (
    credentialOverride === 'browser' ||
    state.getPreferredCredential() === 'browser' ||
    state.getAuthMode() === 'interactive'
  ) {
    return undefined;
  }
  // A credential that cannot be read (the service account key and the Amster
  // key of the environment are parsed when they are asked for) has no
  // identity: the login reports it, as it always did, and getTokens() must not
  // fail before it has started.
  try {
    return createHash('sha256')
      .update(
        JSON.stringify([
          state.getHost(),
          state.getRealm(),
          state.getDeploymentType(),
          forceLoginAsUser,
          credentialOverride,
          autoRefresh,
          types,
          state.getUsername(),
          state.getPassword(),
          state.getServiceAccountId(),
          state.getServiceAccountJwk(),
          state.getAmsterPrivateKey(),
          state.getAuthenticationService(),
          state.getAuthenticationHeaderOverrides(),
        ])
      )
      .digest('hex');
  } catch {
    return undefined;
  }
}

/**
 * The expiries of the credentials that the instance relies on, in the order of
 * the auto-refresh timer: the session for classic deployments, the bearer
 * token when it is used for AM APIs, otherwise both.
 */
function getRelevantExpiries(state: State): number[] {
  return state.getDeploymentType() === Constants.CLASSIC_DEPLOYMENT_TYPE_KEY
    ? [state.getUserSessionTokenMeta()?.expires]
    : state.getUseBearerTokenForAmApis()
      ? [state.getBearerTokenMeta()?.expires]
      : [
          state.getBearerTokenMeta()?.expires,
          state.getUserSessionTokenMeta()?.expires,
        ];
}

/**
 * Whether the state holds credentials that are fresh: every expiry is known
 * and has more than the freshness buffer left (the rule the request
 * interceptors and the token cache use). An unknown expiry is not fresh.
 */
export function hasFreshCredentials(state: State): boolean {
  return getRelevantExpiries(state).every(
    (expires) =>
      Number.isFinite(expires) &&
      expires - Date.now() > Constants.TOKEN_FRESHNESS_BUFFER_MS
  );
}

/**
 * Forget the credential that the server rejected: the instance no longer counts
 * as authenticated, and the cache entries that hold that very credential are
 * removed (an entry that another process has replaced since stays, so that the
 * next `getTokens()` finds the new one). Nothing else is touched. Credentials
 * that this instance obtained from the server a moment ago are kept: the
 * answer is `false`, and nothing is forgotten.
 * @param {State} state library state
 * @returns {boolean | void} false when the credentials were kept
 */
function forgetRejectedCredential(state: State): boolean | void {
  // IDM also answers 401 for a request that is not permitted: the credentials
  // that this instance obtained from the server a moment ago are kept, nobody
  // has had the time to end them.
  const issuedAt = authenticatedAs.get(state)?.issuedAt;
  if (
    issuedAt !== undefined &&
    Date.now() - issuedAt < Constants.CREDENTIAL_RENEWAL_MIN_INTERVAL_MS
  ) {
    return false;
  }
  authenticatedAs.delete(state);
  if (!state.getUseTokenCache()) return;
  const serviceAccount =
    !!state.getServiceAccountId() && !!state.getServiceAccountJwk();
  const rejected: [tokenType, number | undefined][] = [
    ['userSession', state.getUserSessionTokenMeta()?.expires],
    [
      serviceAccount ? 'saBearer' : 'userBearer',
      state.getBearerTokenMeta()?.expires,
    ],
    [
      serviceAccount ? 'pfSaBearer' : 'pfUserBearer',
      state.getPfBearerTokenMeta()?.expires,
    ],
  ];
  for (const [type, expires] of rejected) {
    if (Number.isFinite(expires)) {
      evictToken({ tokenType: type, expires, state });
    }
  }
}

/**
 * The instance stops logging in by itself: no timer, and no handler that a
 * request that finds a credential stale, or a rejected credential, could call.
 * @param {State} state library state
 */
function stopRefreshing(state: State): void {
  const timer = state.getAutoRefreshTimer();
  if (timer) clearTimeout(timer);
  state.setAutoRefreshTimer(undefined);
  state.setTokenRefreshHandler(undefined);
  state.setRejectedCredentialHandler(undefined);
  state.setAmCredentialProvider(undefined);
}

/**
 * The instance no longer counts as authenticated and holds no credential.
 * @param {State} state library state
 */
function forgetCredentials(state: State): void {
  authenticatedAs.delete(state);
  state.setUserSessionTokenMeta(undefined);
  state.setBearerTokenMeta(undefined);
  state.setPfBearerTokenMeta(undefined);
}

/**
 * Remove the token cache entries that hold the credentials of the session that
 * the instance holds: the session and the bearer tokens that came with it. An
 * entry that another process has replaced since stays.
 * @param {State} state library state
 * @returns {number} the number of entries that were removed
 */
function evictSessionEntries(state: State): number {
  if (!state.getUseTokenCache()) return 0;
  const browser =
    state.getPreferredCredential() === 'browser' ||
    state.getAuthMode() === 'interactive';
  const session = state.getUserSessionTokenMeta()?.expires;
  const bearer = state.getBearerTokenMeta()?.expires;
  const pfBearer = state.getPfBearerTokenMeta()?.expires;
  const entries: [tokenType, number | undefined][] = browser
    ? [
        ['browserUserSession', session],
        ['browserUserBearer', bearer],
      ]
    : [
        ['userSession', session],
        ['userBearer', bearer],
        ['pfUserBearer', pfBearer],
      ];
  let removed = 0;
  for (const [type, expires] of entries) {
    if (
      Number.isFinite(expires) &&
      evictToken({ tokenType: type, expires, state })
    ) {
      removed++;
    }
  }
  return removed;
}

/**
 * Explicit logout (see `Authenticate.logout`).
 * @param {State} state library state
 * @returns {Promise<LogoutResult>} what happened to the session
 */
async function logout({ state }: { state: State }): Promise<LogoutResult> {
  const session = state.getUserSessionTokenMeta();
  if (!session?.tokenId) {
    return { userSession: 'none', cacheEntriesRemoved: 0 };
  }
  try {
    // the session is ended first: when AM cannot be reached the instance is left as it was
    await logoutSession({ tokenId: session.tokenId, state });
  } catch (error) {
    throw new FrodoError('Error logging out', error);
  }
  const cacheEntriesRemoved = evictSessionEntries(state);
  stopRefreshing(state);
  forgetCredentials(state);
  return { userSession: 'ended', cacheEntriesRemoved };
}

/**
 * Dispose of an instance (see `Authenticate.dispose`).
 * @param {State} state library state
 * @returns {Promise<LogoutResult>} what happened to the session
 */
async function dispose({ state }: { state: State }): Promise<LogoutResult> {
  disposed.add(state);
  stopRefreshing(state);
  const result: LogoutResult = { userSession: 'none', cacheEntriesRemoved: 0 };
  const session = state.getUserSessionTokenMeta();
  if (session?.tokenId) {
    // a session may be ended only when this instance created it and did not
    // share it: what came from the cache or went into it may be in use by
    // another process (core record 0021)
    if (session.from_cache === false && !state.getUseTokenCache()) {
      try {
        await logoutSession({ tokenId: session.tokenId, state });
        result.userSession = 'ended';
      } catch (error) {
        result.userSession = 'failed';
        result.error = new FrodoError('Error logging out', error);
      }
    } else {
      result.userSession = 'kept';
    }
  }
  forgetCredentials(state);
  return result;
}

/**
 * The longest delay of a timer in Node (2^31 - 1 ms, about 24.8 days): a longer
 * one runs after 1 ms instead.
 */
export const MAX_TIMER_DELAY_MS = 2 ** 31 - 1;

/**
 * How long after a failed background refresh the one retry runs. The refresh
 * itself runs 25 seconds before the credentials expire, so the retry still
 * finds them valid.
 */
export const AUTO_REFRESH_RETRY_DELAY_MS = 5 * 1000;

/**
 * What the caller is told when the background refresh and its one retry have
 * failed. It names no reason: the reason is in the debug output.
 */
const AUTO_REFRESH_FAILED_WARNING =
  'Could not refresh the access token in the background. The next request will try again.';

/**
 * Helper method to set, reset, or cancel timer to auto refresh tokens
 * @param {boolean} forceLoginAsUser true to force login as user even if a service account or Amster account is available (default: false)
 * @param {boolean} autoRefresh true to automatically refresh tokens before they expire (default: true)
 * @param {State} state library state
 */
function scheduleAutoRefresh(
  forceLoginAsUser: boolean,
  credentialOverride: 'user' | 'svcacct' | 'amster' | 'browser' | undefined,
  autoRefresh: boolean,
  state: State
) {
  let timer = state.getAutoRefreshTimer();
  // clear existing timer
  if (timer) {
    debugMessage({
      message: `AuthenticateOps.scheduleAutoRefresh: cancel existing timer`,
      state,
    });
    clearTimeout(timer);
    state.setAutoRefreshTimer(undefined);
  }
  // a disposed instance does not log in by itself any more
  if (disposed.has(state)) {
    return;
  }
  // new timer
  if (autoRefresh) {
    const expiries = getRelevantExpiries(state);
    // An expiry that is not a number (a session whose expiry AM did not
    // report) must never reach setTimeout: Node turns a NaN delay into 1 ms,
    // and the timer would run getTokens again and again.
    const known = expiries.filter((e): e is number => Number.isFinite(e));
    if (known.length === 0) {
      debugMessage({
        message: `AuthenticateOps.scheduleAutoRefresh: no known token expiry, not setting a timer`,
        state,
      });
      return;
    }
    const expires = Math.min(...known);
    let timeout = expires - Date.now() - 1000 * 25;
    if (timeout < 1000 * 30) {
      debugMessage({
        message: `Timeout below threshold of 30 seconds (${Math.ceil(
          timeout / 1000
        )}), resetting timeout to 10ms.`,
        state,
      });
      if (timeout < 10) timeout = 10;
    }
    // Node waits at most 2^31 - 1 ms for a timer and runs a longer one after
    // 1 ms. A credential that lasts longer gets a timer for the longest delay,
    // which schedules the refresh again, until the rest fits.
    if (timeout > MAX_TIMER_DELAY_MS) {
      debugMessage({
        message: `AuthenticateOps.scheduleAutoRefresh: expiry is beyond the longest timer delay, checking again in ${Math.floor(
          MAX_TIMER_DELAY_MS / 1000
        )}s`,
        state,
      });
      timer = setTimeout(
        scheduleAutoRefresh,
        MAX_TIMER_DELAY_MS,
        forceLoginAsUser,
        credentialOverride,
        autoRefresh,
        state
      ) as unknown as NodeJS.Timeout;
      state.setAutoRefreshTimer(timer);
      timer.unref();
      return;
    }
    debugMessage({
      message: `AuthenticateOps.scheduleAutoRefresh: set new timer [${Math.floor(
        timeout / 1000
      )}s (${new Date(timeout).getMinutes()}m ${new Date(
        timeout
      ).getSeconds()}s)]`,
      state,
    });
    const scheduledTimer = setTimeout(
      runAutoRefresh,
      timeout,
      {
        forceLoginAsUser,
        credentialOverride,
        autoRefresh,
        state,
        // Volker's Visual Studio Code doesn't want to have it any other way.
      },
      () => scheduledTimer
    ) as unknown as NodeJS.Timeout;
    timer = scheduledTimer;
    state.setAutoRefreshTimer(timer);
    timer.unref();
  }
}

/**
 * The text of a thrown value, for a message. Anything can be thrown: a string,
 * an object without a prototype, an object whose `toString` throws. The
 * conversion to text must not become a second failure.
 * @param {unknown} error whatever was thrown
 * @returns {string} the text of the value, or a fixed phrase when it has none
 */
function describeThrown(error: unknown): string {
  try {
    return `${error}`;
  } catch {
    return 'an error that cannot be shown';
  }
}

/**
 * Whether the credentials that the timer watches are valid for longer than the
 * given time.
 * @param {State} state library state
 * @param {number} ms the time in milliseconds
 * @returns {boolean} true if the earliest known expiry is more than `ms` away
 */
function expiresInMoreThan(state: State, ms: number): boolean {
  const known = getRelevantExpiries(state).filter((e): e is number =>
    Number.isFinite(e)
  );
  return known.length > 0 && Math.min(...known) - Date.now() > ms;
}

type AutoRefreshParams = {
  forceLoginAsUser: boolean;
  credentialOverride: 'user' | 'svcacct' | 'amster' | 'browser' | undefined;
  autoRefresh: boolean;
  state: State;
};

/**
 * What follows a background refresh that failed: a line in the debug output
 * and then, unless a login of someone else or a logout has made the failure
 * moot, one retry a few seconds later (when the credentials are still valid for
 * long enough) or, for a retry that failed too and when no retry is possible,
 * one warning. The next request refreshes on demand in any case. Throws only
 * when a handler of the host does.
 * @param {unknown} error what the refresh threw
 * @param {AutoRefreshParams} params the arguments of the refresh
 * @param {boolean} isRetry true for the retry, which is not retried again
 */
function settleFailedAutoRefresh(
  error: unknown,
  params: AutoRefreshParams,
  isRetry: boolean
): void {
  const { state } = params;
  try {
    debugMessage({
      message: `AuthenticateOps.scheduleAutoRefresh: token auto-refresh failed: ${describeThrown(error)}; the next request will retry`,
      state,
    });
  } catch {
    // a debug handler that throws does not stop the retry or the warning
  }
  // Another login has armed a timer of its own: the credentials are fresh,
  // there is nothing to retry and nothing to warn about.
  if (state.getAutoRefreshTimer() !== undefined) return;
  // A logout or a dispose has stopped the refreshing: no request will try again.
  if (!state.getTokenRefreshHandler()) return;
  if (!isRetry && expiresInMoreThan(state, 2 * AUTO_REFRESH_RETRY_DELAY_MS)) {
    const retryTimer = setTimeout(
      runAutoRefresh,
      AUTO_REFRESH_RETRY_DELAY_MS,
      params,
      () => retryTimer,
      true
    ) as unknown as NodeJS.Timeout;
    state.setAutoRefreshTimer(retryTimer);
    retryTimer.unref();
    return;
  }
  printMessage({ message: AUTO_REFRESH_FAILED_WARNING, type: 'warn', state });
}

/**
 * Proactive token refresh callback invoked by `scheduleAutoRefresh`'s timer.
 * Clears the fired timer reference before running `getTokens`, and catches any
 * background refresh failure so a transient token-endpoint error degrades to
 * BaseApi's on-demand refresh path on the next request instead of crashing the
 * process with an unhandled rejection. A failed refresh is tried once more a
 * few seconds later, while the credentials are still valid; when that fails as
 * well, one warning says so (see `settleFailedAutoRefresh`).
 * @param {AutoRefreshParams} params the arguments of the refresh
 * @param {() => NodeJS.Timeout} [getScheduledTimer] returns the timer that runs this callback
 * @param {boolean} [isRetry] true for the retry, which is not retried again
 */
async function runAutoRefresh(
  params: AutoRefreshParams,
  getScheduledTimer?: () => NodeJS.Timeout,
  isRetry = false
): Promise<void> {
  const { state } = params;
  // A timer that the state does not hold any more has been cancelled by other
  // means than clearTimeout (the state was reset): it logs in no more.
  if (
    getScheduledTimer &&
    state.getAutoRefreshTimer() !== getScheduledTimer()
  ) {
    return;
  }
  state.setAutoRefreshTimer(undefined);
  try {
    await getTokens(params);
  } catch (error) {
    if (
      !getScheduledTimer ||
      state.getAutoRefreshTimer() === getScheduledTimer()
    ) {
      state.setAutoRefreshTimer(undefined);
    }
    // Nothing below may throw: this runs in a timer, where a rejected promise
    // ends the process. A handler of the host that throws is no reason for it.
    try {
      settleFailedAutoRefresh(error, params, isRetry);
    } catch {
      // the next request tries again in any case
    }
  }
}

/**
 * Save the connection profile that was just used to log in. The login does not
 * wait for it and does not fail with it, so a save that fails (the file is
 * locked by another process for too long, or cannot be parsed) is reported in
 * the debug output and never becomes an unhandled rejection. Nobody asked for
 * this save, so it writes nothing that only an environment variable gives.
 * @param {State} state library state
 */
function saveConnectionProfileInBackground(state: State): void {
  Promise.resolve(
    saveConnectionProfile({ host: state.getHost(), automatic: true, state })
  ).catch((error) => {
    debugMessage({
      message: `AuthenticateOps: connection profile not saved: ${error}`,
      state,
    });
  });
}

/**
 * Helper to authenticate a user
 * @param usingConnectionProfile True if using connection profiles
 * @param {string[]} types Array of supported deployment types. The function will throw an error if an unsupported type is detected (default: ['classic', 'cloud', 'forgeops'])
 * @param stepHandler function to handle any authentication steps
 * @param state library state
 */
async function authenticateUser(
  usingConnectionProfile: boolean,
  types: string[],
  stepHandler: StepHandler,
  state: State
) {
  const token = await getUserSessionToken(stepHandler, state);
  if (token) state.setUserSessionTokenMeta(token);
  if (usingConnectionProfile && !token.from_cache) {
    saveConnectionProfileInBackground(state);
  }
  await determineDeploymentTypeAndDefaultRealmAndVersion(state);

  // fail if deployment type not applicable
  if (state.getDeploymentType() && !types.includes(state.getDeploymentType())) {
    throw new FrodoError(
      `Unsupported deployment type '${state.getDeploymentType()}'`
    );
  }

  await determineIsIGATenant(state);

  await determineIsPingFedTenant(state);

  if (
    state.getCookieValue() &&
    // !state.getBearerToken() &&
    (state.getDeploymentType() === Constants.CLOUD_DEPLOYMENT_TYPE_KEY ||
      state.getDeploymentType() === Constants.FORGEOPS_DEPLOYMENT_TYPE_KEY)
  ) {
    const accessToken = await getUserBearerToken(state);
    if (accessToken) state.setBearerTokenMeta(accessToken);

    if (state.getIsPingFed()) {
      const pfAccessToken = await getPfUserBearerToken(state);
      if (pfAccessToken) state.setPfBearerTokenMeta(pfAccessToken);
    }
  }
}

/** What the error of a call says when a chosen sign-in left another credential that is held unused. */
const WITHHELD =
  'The sign-in was chosen, so no other credential was used in its place.';

/** What the error of a call says when the caller kept the ladder from the user name and password that are held. */
const USER_LOGIN_NOT_ALLOWED =
  'The user name and password that are held were not used: the caller does not allow a user login here.';

/**
 * Whether a user name and password login could not carry what a refused call needs, for the scopes of the features
 * API. Such a login asks for a fixed list of scopes that holds none of them, and the features routes take a bearer
 * token only, so no session cookie stands in: the login would end at the same refusal, after it has asked for a second
 * factor. A service account can carry these scopes, so the ladder still goes to one.
 * @param {Error} error the refusal of the scope check, when there is one
 * @returns {boolean} true when a user login cannot help
 */
function isBeyondPasswordLogin(error: Error | undefined): boolean {
  if (!(error instanceof InsufficientScopeError)) return false;
  return (error.missingScopes ?? []).some(
    (missing) =>
      (missing === s.FeatureReadScope || missing === s.FeatureFullScope) &&
      !CLOUD_ADMIN_DEFAULT_SCOPES.some((asked) =>
        scopeSatisfies(asked, missing)
      )
  );
}

/**
 * Builds the closure installed via `state.setPrivilegeEscalationHandler()`
 * at the end of a successful `getTokens()` call — see item 1+21's
 * escalation ladder. Only ever escalates to a credential that can complete
 * an unattended (non-interactive) acquisition: browser login is never a
 * target here (only ever available as the *already-active* credential,
 * tracked via `tried` below — escalating "to" a fresh interactive login
 * would mean popping a browser mid-command, exactly what an automation
 * tool must never do).
 *
 * A sign-in that the caller or the connection profile chose (`chosen`) is the
 * only one: the handler takes no other credential, so the call fails with its
 * own error, which also says that a credential that is held was not used.
 *
 * A user name and password login is left out when the refused call needs a
 * scope that such a login never obtains (see `isBeyondPasswordLogin`): the
 * ladder goes to a credential with more scope, and that login has none there.
 * It is also left out when the caller does not allow it
 * (`setAllowUserLoginEscalation(false)`), because it can ask for a second
 * factor and the caller has nobody to answer; the refusal then says so.
 *
 * @remarks
 * Lazy in a second, more important sense than just "no classification
 * up front": `classifyCredentialTier()` (a `frodo.user.readUser()` network
 * call) only runs when there are genuinely *two or more* untried,
 * configured sources to rank against each other — the overwhelmingly
 * common case (escalating from a service account to a plain user, or vice
 * versa, with nothing else configured) has exactly one remaining
 * candidate, which needs no ranking at all and is used directly. Confirmed
 * live (a real regression, caught via CI on the browser-login PR): calling
 * `classifyCredentialTier()` unconditionally broke every Polly-replay e2e
 * test whose command happens to trigger an escalation, since it's a new
 * network call no pre-existing fixture recording anticipated — most
 * escalations never actually need the rank comparison this call exists
 * for, so paying for it unconditionally was both wasteful and a real
 * regression, not just a missed optimization.
 */
function buildPrivilegeEscalationHandler({
  chosen,
  usingConnectionProfile,
  types,
  callbackHandler,
  state,
}: {
  chosen: boolean;
  usingConnectionProfile: boolean;
  types: string[];
  callbackHandler: CallbackHandler;
  state: State;
}): (error?: Error) => Promise<boolean> {
  const tried = new Set<CredentialSource>();
  const initial = state.getActiveCredentialSource();
  // Amster (classic-only) is never a candidate on this cloud-only ladder —
  // assertHasRequiredScope()/resolveAvailableScope() are already no-ops for
  // classic, so this handler is never even called in that case, but the
  // type guard here keeps `tried`'s element type honest either way.
  if (initial && initial !== 'amster') {
    tried.add(initial);
  }
  return async function escalatePrivilege(error?: Error): Promise<boolean> {
    const untriedSources: CredentialSource[] = [];
    if (
      !tried.has('svcacct') &&
      state.getServiceAccountId() &&
      state.getServiceAccountJwk()
    ) {
      untriedSources.push('svcacct');
    }
    // a user login that the caller does not allow is held back, not used
    const userHeld =
      !tried.has('user') &&
      !!state.getUsername() &&
      !!state.getPassword() &&
      !isBeyondPasswordLogin(error);
    const userAllowed = state.getAllowUserLoginEscalation?.() !== false;
    if (userHeld && userAllowed) {
      untriedSources.push('user');
    }
    if (chosen) {
      if (
        error &&
        (untriedSources.length || userHeld) &&
        !error.message.includes(WITHHELD)
      ) {
        error.message = `${error.message} ${WITHHELD}`;
      }
      return false;
    }
    if (
      userHeld &&
      !userAllowed &&
      !untriedSources.length &&
      error &&
      !error.message.includes(USER_LOGIN_NOT_ALLOWED)
    ) {
      error.message = `${error.message} ${USER_LOGIN_NOT_ALLOWED}`;
    }
    let next: EscalationCandidate | undefined;
    if (untriedSources.length === 1) {
      // Nothing to rank against — classifying this one candidate's tier
      // couldn't change which one gets picked, so skip the network call
      // entirely.
      const [source] = untriedSources;
      next = {
        source,
        tier: source === 'svcacct' ? 'service-account' : 'unknown',
      };
    } else if (untriedSources.length > 1) {
      // Only realistic way to reach here: escalating away from a browser
      // session that also has both a service account and a plain user
      // configured on the same profile — a genuine choice, so it's worth
      // the one classifyCredentialTier() call needed to rank them.
      const available: EscalationCandidate[] = untriedSources.map((source) => ({
        source,
        tier: 'service-account' as const,
      }));
      const userIndex = untriedSources.indexOf('user');
      if (userIndex !== -1) {
        available[userIndex] = {
          source: 'user',
          tier: await classifyCredentialTier({
            username: state.getUsername(),
            state,
          }),
        };
      }
      next = pickNextEscalationCandidate({ available, tried });
    }
    if (!next) {
      return false;
    }
    tried.add(next.source);
    try {
      if (next.source === 'svcacct') {
        const token = await getSaBearerToken({ state });
        if (!token) {
          return false;
        }
        state.setBearerTokenMeta(token);
        state.setUseBearerTokenForAmApis(true);
      } else {
        const maxSteps = 3;
        let steps = 0;
        await authenticateUser(
          usingConnectionProfile,
          types,
          async (currentStep: AuthenticateStep) => {
            if (++steps > maxSteps) {
              throw new FrodoError('Too many 2FA attempts');
            }
            const skip2FA = await checkAndHandle2FA({
              payload: currentStep,
              otpCallbackHandler: callbackHandler,
              state,
            });
            if (!skip2FA.supported) {
              throw new Error(`Unsupported 2FA factor: ${skip2FA.factor}`);
            }
            return currentStep;
          },
          state
        );
      }
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
    } catch (error) {
      // Escalation itself failed (e.g. the "higher-tier" credential turned
      // out to be misconfigured) — report as "nothing left to try" rather
      // than throwing here, so the caller's original InsufficientScopeError
      // (a clearer, more actionable message) is what actually surfaces.
      return false;
    }
    state.setActiveCredentialSource(next.source);
    printMessage({
      message: `This operation needed more privilege than the current session had — escalated to a ${next.source === 'svcacct' ? 'configured service account' : 'configured username/password'} credential to continue.`,
      type: 'warn',
      state,
    });
    return true;
  };
}

export type Tokens = {
  bearerToken?: AccessTokenMetaType;
  userSessionToken?: UserSessionMetaType;
  pfBearerToken?: AccessTokenMetaType;
  subject?: string;
  /** The host of the connection without its user info: a result is printed and passed on. */
  host?: string;
  realm?: string;
  /**
   * What the session can do: the access profile of the credential (see `Authenticate.getAccessProfile()`).
   * Present for a Cloud session with an access token, absent otherwise.
   */
  accessProfile?: AccessProfile;
};

/**
 * Adds the access profile of the session to a login result, when the session has one. Never throws.
 * @param {Tokens} tokens the result of a login
 * @param {State} state library state
 * @returns {Tokens} the same result, with `accessProfile` set when there is one
 */
function withAccessProfile(tokens: Tokens, state: State): Tokens {
  if (!tokens || tokens.accessProfile) return tokens;
  const accessProfile = buildAccessProfile({ state });
  return accessProfile ? { ...tokens, accessProfile } : tokens;
}

/**
 * Direct Configuration Control exists in PingOne Advanced Identity Cloud only:
 * a login to another deployment is refused while the state says that the caller
 * works inside a session (`state.setDirectConfigurationControl(true)`).
 * @param {State} state State object
 * @throws {FrodoError} If the state says so and the deployment is not Cloud
 */
function assertDirectConfigurationControlDeployment(state: State): void {
  const deploymentType = state.getDeploymentType();
  if (
    state.getDirectConfigurationControl() &&
    deploymentType &&
    deploymentType !== Constants.CLOUD_DEPLOYMENT_TYPE_KEY
  ) {
    throw new FrodoError(
      `Direct Configuration Control exists in PingOne Advanced Identity Cloud only, and ${removeUserInfo(state.getHost())} is a ${deploymentType} deployment.`
    );
  }
}

/**
 * Get tokens
 * @param {boolean} forceLoginAsUser true to force login as user even if a service account or Amster account is available (default: false)
 * @param {boolean} autoRefresh true to automatically refresh tokens before they expire (default: true)
 * @param {string[]} types Array of supported deployment types. The function will throw an error if an unsupported type is detected (default: ['classic', 'cloud', 'forgeops'])
 * @param {CallbackHandler} callbackHandler fills callback input in place, synchronously or asynchronously; returned or resolved values are ignored (see CallbackHandler)
 * @param {State} state library state
 * @returns {Promise<Tokens>} object containing the tokens
 */
export async function getTokens(
  params: Parameters<typeof signIn>[0]
): Promise<Tokens> {
  const tokens = await signIn(params);
  assertDirectConfigurationControlDeployment(params.state);
  return tokens;
}

/** Sign in with what the state and the caller give: the work of `getTokens()`. */
async function signIn({
  forceLoginAsUser = process.env.FRODO_FORCE_LOGIN_AS_USER ? true : false,
  credentialOverride,
  autoRefresh = true,
  types = Constants.DEPLOYMENT_TYPES,
  callbackHandler = null,
  useDeviceFlow = false,
  promptHandler,
  state,
}: {
  forceLoginAsUser?: boolean;
  /**
   * Force this one invocation to use a specific configured credential type,
   * overriding ambient browser-session cache reuse and any saved
   * defaultCredential/forceLoginAsUser preference (the generalized,
   * stateless successor to forceLoginAsUser — see `--credential` on the
   * CLI). 'browser' means "use my cached browser-login session"; if none
   * is valid, this throws rather than falling back to a different
   * credential or popping a fresh interactive login. Every other value
   * means "don't even consider a cached browser session"; if the requested
   * type isn't actually configured, this falls through to the same
   * "Incomplete or no credentials" error any other unconfigured credential
   * hits today.
   */
  credentialOverride?: 'user' | 'svcacct' | 'amster' | 'browser';
  autoRefresh?: boolean;
  types?: string[];
  callbackHandler?: CallbackHandler;
  /** Only consulted when a loaded connection profile prefers browser login — see below; falls back to the profile's own `preferredDeviceFlow` when not explicitly passed. */
  useDeviceFlow?: boolean;
  /** Required only when a loaded connection profile prefers browser login; every other case ignores it. */
  promptHandler?: BrowserLoginPromptHandler;
  state: State;
}): Promise<Tokens> {
  debugMessage({
    message: `AuthenticateOps.getTokens: start, types: ${types}`,
    state,
  });
  // said before anything is tried or taken from the cache: every request would
  // be refused for it
  enforcePqcRequirement(state);
  // An instance that is already authenticated as the same identity, with
  // credentials that are still fresh, is not authenticated again: its tokens
  // are returned as they are, with no request and no access to the cache. The
  // auto-refresh timer and the on-demand refresh run when a token is inside the
  // freshness buffer, so they fall through to the cache and the login below.
  const identity = authenticationIdentity({
    forceLoginAsUser,
    credentialOverride,
    autoRefresh,
    types,
    state,
  });
  const authenticated = authenticatedAs.get(state);
  if (
    !state.getRenewServiceAccountScopes() &&
    identity &&
    authenticated?.identity === identity &&
    hasFreshCredentials(state) &&
    (state.getCookieValue() ||
      (state.getUseBearerTokenForAmApis() && state.getBearerToken()))
  ) {
    debugMessage({
      message: `AuthenticateOps.getTokens: end, already authenticated, tokens are fresh`,
      state,
    });
    return {
      bearerToken: state.getBearerTokenMeta(),
      userSessionToken: state.getUserSessionTokenMeta(),
      pfBearerToken: state.getPfBearerTokenMeta(),
      subject: authenticated.subject,
      host: removeUserInfo(state.getHost()),
      realm: state.getRealm() ? state.getRealm() : 'root',
    };
  }
  let usingConnectionProfile: boolean = false;
  // A sign-in that the caller or the connection profile said (a forced user
  // login, an override, a preference, the browser) is the only one: see
  // `buildPrivilegeEscalationHandler()`. Read after a profile is loaded.
  const signInWasChosen = () =>
    forceLoginAsUser ||
    !!credentialOverride ||
    !!state.getPreferredCredential() ||
    state.getAuthMode() === 'interactive';
  // Browser login — either explicitly requested by the caller (`state`
  // already carries `authMode: 'interactive'` before `getTokens()` was even
  // called, e.g. a CLI's `--browser`/`--device` flag) or discovered from a
  // saved connection profile once one is loaded below. `getTokens()` has no
  // browser-launching context of its own, so this only fires when the
  // caller supplies a promptHandler. Every other existing getTokens() caller
  // is unaffected, since they never set/load this authMode.
  async function tryBrowserLogin(
    phase: 'before-profile' | 'after-profile'
  ): Promise<Tokens | undefined> {
    // Every successful exit below funnels through here so a browser-login
    // session — exactly the scope-limited tiers 4/5 item 21's hierarchy
    // cares about most — gets the same escalation ladder a non-interactive
    // credential does, rather than only being installed at getTokens()'s
    // own tail (which a successful browser login never reaches, since
    // getTokens() returns immediately once tryBrowserLogin() resolves).
    function withEscalation(tokens: Tokens): Tokens {
      state.setPrivilegeEscalationHandler(
        buildPrivilegeEscalationHandler({
          chosen: signInWasChosen(),
          usingConnectionProfile,
          types,
          callbackHandler,
          state,
        })
      );
      return tokens;
    }
    // credentialOverride is an absolute override, checked before even the
    // preferredCredential/authMode branch below: 'browser' means the caller
    // explicitly wants the cached browser session (reused regardless of
    // authMode, a saved preferredCredential, or anything else) and fails
    // clearly rather than silently trying something else if none is valid —
    // still never pops a fresh interactive login, exactly like the
    // ambient-reuse case this generalizes. Any other credentialOverride
    // value means the caller explicitly does NOT want a browser session
    // this time, so this returns undefined unconditionally, skipping both
    // branches below (including a profile's own saved
    // `preferredCredential: 'browser'`/legacy `authMode: 'interactive'`)
    // and falling straight through to the non-interactive priority chain.
    if (credentialOverride === 'browser') {
      // The caller asked for the cached session by name, so look for it
      // under the full host URL and the type the saved profile gives, not
      // under an alias that no session was ever cached with. No saved
      // profile or an ambiguous alias is no reason to fail differently.
      await adoptSavedBrowserLoginTarget({ state });
      const reused = await tryReuseCachedBrowserSession({
        state,
        learnType: true,
      });
      if (reused) {
        return withEscalation(reused);
      }
      throw new FrodoError(
        `No valid cached browser-login session exists for this host.`,
        null,
        'BROWSER_LOGIN_NO_SESSION'
      );
    }
    if (credentialOverride) {
      return undefined;
    }
    // preferredCredential, once explicitly set (persisted via
    // --preferred-credential, or the frodo conn interactive picker), is an
    // absolute signal for this profile — including overriding a *stale*
    // legacy authMode: 'interactive' a profile may already carry from
    // before this field existed (this is the actual fix for there
    // previously being no way to undo that once persisted: setting
    // preferredCredential to anything but 'browser' makes the old field
    // stop mattering, with no need to delete it from the profile at all).
    // authMode is only ever consulted as a fallback, for a profile that
    // predates preferredCredential entirely.
    const preferredCredential = state.getPreferredCredential();
    if (preferredCredential && preferredCredential !== 'browser') {
      return undefined;
    }
    const wantsInteractive =
      preferredCredential === 'browser' ||
      (!preferredCredential && state.getAuthMode() === 'interactive');
    if (!wantsInteractive) {
      // Not interactive — but an ad hoc `frodo login --browser` (without
      // --save) leaves a valid, cached session that nothing about this
      // invocation or the resolved profile ever marked interactive, so it
      // would otherwise be silently ignored in favor of whatever
      // non-interactive credential happens to be configured, however
      // recently that browser login actually happened. Only reused here
      // when nothing was explicitly requested instead: forceLoginAsUser
      // always wins over merely ambient cache state (an explicit
      // preferredCredential already returned above, so it can't reach
      // here). Cache-only — never attempts a fresh interactive login (that
      // would mean popping a browser mid-script for a command that never
      // asked for one), so this silently returns undefined and falls
      // through to the credential-priority chain below exactly as before
      // when no cached session exists either.
      // Nor does it stand in for the service account whose scopes are to be
      // renewed: that account has to sign in (see setRenewServiceAccountScopes).
      // Only an account that the state holds itself counts, as of a profile.
      if (
        forceLoginAsUser ||
        (state.getRenewServiceAccountScopes() &&
          state.getState().serviceAccountId)
      ) {
        return undefined;
      }
      // Before the profile is loaded the type is usually unknown, and a hit
      // here would skip loading the profile (log API key, header overrides).
      // After it, an unknown type may be learned, unless the command line
      // brought its own credentials, which a cached session must not beat.
      const reused = await tryReuseCachedBrowserSession({
        state,
        learnType:
          phase === 'after-profile' &&
          (usingConnectionProfile || !hasExplicitCredentials(state)),
      });
      return reused ? withEscalation(reused) : undefined;
    }
    // Unlike every other auth mode's own cache check (see e.g.
    // getUserSessionToken()), getTokensInteractive() never checks the cache
    // itself — deliberately, since an explicit `frodo login` must always
    // perform a real login. This is the only place that shortcut belongs:
    // getTokens()'s implicit/silent path, used by every other command.
    // The login target (full URL, type, connection settings) comes from the
    // saved profile and, last, from an anonymous probe, so a session cached
    // for this host is found whatever the command line named it.
    await resolveBrowserLoginTarget({ state });
    const reused = await tryReuseCachedBrowserSession({ state });
    if (reused) {
      return withEscalation(reused);
    }
    if (!promptHandler) {
      throw new FrodoError(
        `This connection profile prefers browser login, which requires a promptHandler to present the login step. Pass one to getTokens(), or call getTokensInteractive() directly instead.`
      );
    }
    const tokens = await getTokensInteractive({
      loginClientId: state.getBrowserLoginClientId(),
      loginScope: state.getBrowserLoginScope(),
      // No loginRedirectUri here: getTokensInteractive() already falls back
      // to state.getAdminClientRedirectUri() internally when omitted — the
      // same shared field --login-redirect-uri populates and
      // ConnectionProfileOps.ts already persists — so there's nothing
      // browser-login-specific to remember and re-supply here, unlike
      // loginClientId (whose browser-resolved value, e.g. cloud's built-in
      // default, has no equivalent in state.getAdminClientId()).
      //
      // An explicit useDeviceFlow (--device on this one invocation) always
      // wins; otherwise fall back to the profile's own persisted
      // preference. Safe to read unconditionally here — on the first,
      // pre-profile-load call to tryBrowserLogin() this is simply
      // undefined (nothing to fall back to yet); by the time a real
      // profile-driven interactive login reaches this line, loadConnectionProfile()
      // has already run.
      useDeviceFlow: useDeviceFlow || state.getPreferredDeviceFlow(),
      promptHandler,
      state,
    });
    if (usingConnectionProfile) {
      saveConnectionProfileInBackground(state);
    }
    return withEscalation(tokens);
  }
  try {
    if (!state.getHost()) {
      throw new FrodoError(`No host specified`);
    }

    // The service account of the environment does not take the place of the
    // sign-in that the saved profile of the host prefers: the profile is
    // loaded first. A user that the command line or the environment names
    // stays, and such a login is not written back into the profile.
    if (
      !credentialOverride &&
      !forceLoginAsUser &&
      prefersSavedSignInOverEnvironment(state)
    ) {
      const username = state.getUsername();
      const password = state.getPassword();
      await loadConnectionProfile({ state });
      const savedUsername = state.getUsername();
      if (username) state.setUsername(username);
      if (password) state.setPassword(password);
      else if (username && username !== savedUsername) {
        // never the password of another user
        state.setPassword(undefined);
      }
      if (
        state.getDeploymentType() &&
        !types.includes(state.getDeploymentType())
      ) {
        throw new FrodoError(
          `Unsupported deployment type '${state.getDeploymentType()}'`
        );
      }
    }

    // Explicitly requested browser login bypasses all password/connection-
    // profile credential resolution below entirely — a brand-new host with
    // no saved profile yet is the common case (e.g. `frodo login --browser`
    // on a host never seen before), and attempting profile lookup first
    // would needlessly fail for it.
    {
      const tokens = await tryBrowserLogin('before-profile');
      if (tokens) return tokens;
    }

    // if username/password on cli are empty, try to read from connections.json
    if (
      state.getUsername() == null &&
      state.getPassword() == null &&
      !state.getServiceAccountId() &&
      !state.getServiceAccountJwk() &&
      !state.getAmsterPrivateKey()
    ) {
      usingConnectionProfile = await loadConnectionProfile({ state });

      // fail fast if deployment type not applicable
      if (
        state.getDeploymentType() &&
        !types.includes(state.getDeploymentType())
      ) {
        throw new FrodoError(
          `Unsupported deployment type '${state.getDeploymentType()}'`
        );
      }
    } else if (
      // a username was given without a password: never require the password
      // to be passed or embedded anywhere in the invoking command/config —
      // pull it from the connection profile stored for this host instead,
      // but only when that profile's own username matches the one given, so
      // a typo'd or wrong username fails loudly rather than silently
      // switching identities.
      state.getUsername() != null &&
      state.getPassword() == null &&
      !state.getServiceAccountId() &&
      !state.getServiceAccountJwk() &&
      !state.getAmsterPrivateKey()
    ) {
      const conn = await getConnectionProfile({ state });
      if (
        conn.username &&
        conn.password &&
        conn.username === state.getUsername()
      ) {
        state.setPassword(conn.password);
        usingConnectionProfile = true;
        debugMessage({
          message: `AuthenticateOps.getTokens: resolved password for username '${state.getUsername()}' from the connection profile for '${removeUserInfo(state.getHost())}'.`,
          state,
        });
      } else {
        throw new FrodoError(
          `No stored password found for username '${state.getUsername()}' in the connection profile for '${removeUserInfo(state.getHost())}'.`,
          null,
          'LOGIN_NO_STORED_PASSWORD'
        );
      }
    }

    // if host is not a valid URL, try to locate a valid URL and deployment type from connections.json
    if (!isValidUrl(state.getHost())) {
      const conn = await getConnectionProfile({ state });
      state.setHost(conn.tenant);
      state.setAllowInsecureConnection(conn.allowInsecureConnection, true);
      if (state.getDeploymentType() !== conn.deploymentType) {
        state.setDeploymentType(conn.deploymentType, true);
      }

      // fail fast if deployment type not applicable
      if (
        state.getDeploymentType() &&
        !types.includes(state.getDeploymentType())
      ) {
        throw new FrodoError(
          `Unsupported deployment type '${state.getDeploymentType()}'`
        );
      }
    }

    // Catches the case where authMode became 'interactive' as a result of
    // loading a saved connection profile above — an explicit pre-existing
    // request (checked immediately after the host check, above) already
    // returned before reaching here. Checked before determineCookieName()
    // below: browser mode gets a bearer token, not a session cookie, for
    // its primary AM-domain access, so there's no need to pay for that
    // lookup's network call before launching an interactive flow.
    {
      const tokens = await tryBrowserLogin('after-profile');
      if (tokens) return tokens;
    }

    // now that we have the full tenant URL we can lookup the cookie name
    state.setCookieName(await determineCookieName(state));

    // credentialOverride, when set, is an absolute override: it alone
    // decides every skip flag below, ignoring defaultCredential and
    // forceLoginAsUser entirely (an explicit per-invocation request must
    // win over standing profile/env configuration, not merely add to it).
    // Only when it's unset does the older, narrower logic apply: an
    // explicit defaultCredential preference skips past whatever it isn't
    // — 'amster' or 'user' both mean "don't use the service account even
    // though it's configured"; 'user' additionally means "don't use
    // Amster either." 'svcacct' (or unset) changes nothing: service
    // account already wins first in the fallback order below, same as
    // always. forceLoginAsUser (the --force-login-as-user flag/env var)
    // remains its own, simpler override, equivalent to preferredCredential:
    // 'user' but without needing to persist anything to the profile.
    // skipUser only exists for credentialOverride's sake — preferredCredential
    // alone never needed it, since 'user' is the final, unconditional
    // fallback below regardless. A 'browser' preferredCredential never
    // reaches here at all — tryBrowserLogin() already returned above,
    // either with a real interactive login or (for anything else) an early
    // `return undefined` before this function's non-interactive chain runs.
    const preferredCredential = state.getPreferredCredential();
    const skipServiceAccount = credentialOverride
      ? credentialOverride !== 'svcacct'
      : forceLoginAsUser ||
        preferredCredential === 'user' ||
        preferredCredential === 'amster';
    const skipAmster = credentialOverride
      ? credentialOverride !== 'amster'
      : forceLoginAsUser || preferredCredential === 'user';
    const skipUser = credentialOverride ? credentialOverride !== 'user' : false;

    // use service account to login?
    if (
      !skipServiceAccount &&
      (state.getDeploymentType() === Constants.CLOUD_DEPLOYMENT_TYPE_KEY ||
        state.getDeploymentType() === undefined) &&
      state.getServiceAccountId() &&
      state.getServiceAccountJwk()
    ) {
      debugMessage({
        message: `AuthenticateOps.getTokens: Authenticating with service account ${state.getServiceAccountId()}`,
        state,
      });
      try {
        const token = await getSaBearerToken({ state });
        if (token) state.setBearerTokenMeta(token);

        if (state.getIsPingFed()) {
          const pfToken = await getPfSaBearerToken({ state });
          if (pfToken) state.setPfBearerTokenMeta(pfToken);
        }

        if (usingConnectionProfile && !token.from_cache) {
          saveConnectionProfileInBackground(state);
        }
        state.setUseBearerTokenForAmApis(true);
        state.setActiveCredentialSource('svcacct');
        await determineDeploymentTypeAndDefaultRealmAndVersion(state);

        // fail if deployment type not applicable
        if (
          state.getDeploymentType() &&
          !types.includes(state.getDeploymentType())
        ) {
          throw new FrodoError(
            `Unsupported deployment type: '${state.getDeploymentType()}' not in ${types}`
          );
        }

        await determineIsIGATenant(state);

        await determineIsPingFedTenant(state);
      } catch (saErr) {
        throw new FrodoError(`Service account login error`, saErr);
      }
    }
    // use Amster credentials to login?
    else if (
      !skipAmster &&
      (state.getDeploymentType() === Constants.CLASSIC_DEPLOYMENT_TYPE_KEY ||
        state.getDeploymentType() === undefined) &&
      state.getAmsterPrivateKey()
    ) {
      if (!state.getAuthenticationService()) {
        state.setAuthenticationService(Constants.DEFAULT_AMSTER_SERVICE, true);
      }
      if (!state.getUsername()) {
        state.setUsername(Constants.DEFAULT_CLASSIC_USERNAME);
      }
      debugMessage({
        message: `AuthenticateOps.getTokens: Authenticating with Amster credentials using the ${state.getAuthenticationService()} authentication service`,
        state,
      });
      await authenticateUser(
        usingConnectionProfile,
        types,
        async (currentStep: AuthenticateStep) => {
          if (currentStep.callbacks.length !== 1) {
            throw new FrodoError(
              `Expected a single HiddenValueCallback for Amster authentication, but got ${currentStep.callbacks.length} callbacks`
            );
          }
          const callback = currentStep.callbacks[0];
          if (callback.type !== 'HiddenValueCallback') {
            throw new FrodoError(
              `Expected a single HiddenValueCallback for Amster authentication, but got a ${callback.type}`
            );
          }
          const jwt = await createAmsterAssertion({
            privateKey: state.getAmsterPrivateKey(),
            username: state.getUsername(),
            nonce: getCallbackValue('value', callback.output),
          });
          return fillCallbacks({
            step: currentStep,
            map: {
              IDToken1: jwt.toString(),
            },
          });
        },
        state
      );
      state.setActiveCredentialSource('amster');
    }
    // use user account to login?
    else if (!skipUser && state.getUsername() && state.getPassword()) {
      debugMessage({
        message: `AuthenticateOps.getTokens: Authenticating with user account ${state.getUsername()}`,
        state,
      });
      const maxSteps = 3;
      let steps = 0;
      await authenticateUser(
        usingConnectionProfile,
        types,
        async (currentStep: AuthenticateStep) => {
          // if max steps is reached, throw an error
          if (++steps > maxSteps) {
            throw new FrodoError('Too many 2FA attempts');
          }
          const skip2FA = await checkAndHandle2FA({
            payload: currentStep,
            otpCallbackHandler: callbackHandler,
            state,
          });

          // throw exception if 2fa required but factor not supported by frodo (e.g. WebAuthN)
          if (!skip2FA.supported) {
            throw new Error(`Unsupported 2FA factor: ${skip2FA.factor}`);
          }
          return currentStep;
        },
        state
      );
      state.setActiveCredentialSource('user');
    }
    // incomplete or no credentials
    else {
      throw new FrodoError(`Incomplete or no credentials`);
    }
    if (
      state.getCookieValue() ||
      (state.getUseBearerTokenForAmApis() && state.getBearerToken())
    ) {
      if (state.getBearerTokenMeta()?.from_cache) {
        verboseMessage({ message: `Using cached bearer token.`, state });
      }
      if (
        !state.getUseBearerTokenForAmApis() &&
        state.getUserSessionTokenMeta()?.from_cache
      ) {
        verboseMessage({ message: `Using cached session token.`, state });
      }
      scheduleAutoRefresh(
        forceLoginAsUser,
        credentialOverride,
        autoRefresh,
        state
      );
      // On-demand counterpart to the timer above: api/BaseApi.ts's request
      // interceptors call this when a cached token is found stale at actual
      // send time, rather than relying solely on the timer (which never
      // gets a chance to fire in a short-lived CLI process, and can still
      // race a burst of concurrent calls in a long-running one). Only wired
      // when autoRefresh is on, mirroring the timer's own condition — with
      // it off, a stale token should surface a clear error, not a silent
      // background re-login the caller didn't ask for. De-duplication of
      // concurrent callers is handled centrally by `state.setTokenRefreshHandler`.
      state.setTokenRefreshHandler(
        autoRefresh
          ? async () => {
              // a refresh logs in with what the login was asked for
              await getTokens({
                forceLoginAsUser,
                credentialOverride,
                autoRefresh,
                types,
                callbackHandler,
                state,
              });
            }
          : undefined
      );
      // When the server rejects the credential of this instance (a 401),
      // api/BaseApi.ts has it forgotten before it asks for a refresh: the
      // refresh must log in again, not hand out the same credential. Only
      // where a refresh exists.
      state.setRejectedCredentialHandler(
        autoRefresh ? async () => forgetRejectedCredential(state) : undefined
      );
      // Item 1+21's escalation ladder: api/BaseApi.ts's credential
      // interceptor calls this when a pre-flight scope check
      // (InsufficientScopeError) fails on the currently-active credential,
      // to try a higher-tier one instead of failing the whole command
      // outright. Built here (not in PrivilegeEscalationOps.ts, which only
      // owns the pure ranking logic) because acquiring a credential means
      // calling getSaBearerToken()/authenticateUser() — both local to this
      // file — and because it needs types/callbackHandler/
      // usingConnectionProfile from this exact call's own closure.
      state.setPrivilegeEscalationHandler(
        buildPrivilegeEscalationHandler({
          chosen: signInWasChosen(),
          usingConnectionProfile,
          types,
          callbackHandler,
          state,
        })
      );
      const tokens: Tokens = {
        bearerToken: state.getBearerTokenMeta(),
        userSessionToken: state.getUserSessionTokenMeta(),
        pfBearerToken: state.getPfBearerTokenMeta(),
        subject: await getLoggedInSubject(state),
        host: removeUserInfo(state.getHost()),
        realm: state.getRealm() ? state.getRealm() : 'root',
      };
      // remember who this instance is authenticated as (what the credentials
      // and the options are after the login, not before it)
      const authenticatedIdentity = authenticationIdentity({
        forceLoginAsUser,
        credentialOverride,
        autoRefresh,
        types,
        state,
      });
      if (authenticatedIdentity) {
        authenticatedAs.set(state, {
          identity: authenticatedIdentity,
          subject: tokens.subject,
          issuedAt: [
            tokens.bearerToken,
            tokens.userSessionToken,
            tokens.pfBearerToken,
          ].some((token) => token?.from_cache)
            ? undefined
            : Date.now(),
        });
      } else {
        authenticatedAs.delete(state);
      }
      debugMessage({
        message: `AuthenticateOps.getTokens: end with tokens`,
        state,
      });
      return tokens;
    }
  } catch (error) {
    debugMessage({
      message: `AuthenticateOps.getTokens: Error getting tokens: ${error} Stack: ${error.stack}`,
      state,
    });
    throw new FrodoError(`Error getting tokens`, error);
  }
}

export type BrowserLoginOptions = {
  /**
   * Deployment type to authenticate against. Optional: when omitted it is the
   * type already in `state`, then the one a saved connection profile for the
   * host holds, then what the anonymous probe finds (only a conclusive
   * answer counts; see `probeDeploymentType()`). Browser login fails with a
   * clear error when none of them gives a type.
   */
  deploymentType?: string;
  /** Use the OAuth2 Device Authorization Grant instead of a loopback redirect. */
  useDeviceFlow?: boolean;
  /** Override the built-in OAuth2 client id for the target deployment type. */
  loginClientId?: string;
  /** Override the default scope requested for the target deployment type. */
  loginScope?: string;
  /**
   * Full, absolute redirect URI to use for browser login, for a client
   * registered with an exact-match redirect URI. Shared with the
   * non-interactive synthetic login flow's own `--login-redirect-uri` (see
   * `state.getAdminClientRedirectUri()`) — when omitted here, that value is
   * used as the fallback, exactly like `loginClientId` already falls back
   * to `state.getAdminClientId()`. When both are absent, falls through to
   * an auto-generated loopback redirect on an OS-assigned ephemeral port
   * (or, for cloud's built-in client specifically, its one confirmed-fixed
   * redirect URI — see `CLOUD_BROWSER_LOGIN_REDIRECT_URI`).
   */
  loginRedirectUri?: string;
  /** Presents the login step (a URL, or a device code) to the human completing it. */
  promptHandler: BrowserLoginPromptHandler;
  /** How long to wait for the human to complete the login step. */
  timeoutMs?: number;
};

/**
 * Checks whether AM's REST API accepts a bearer token directly for this
 * session, performing one cheap authenticated read call. This is ForgeOps
 * browser-login's Tier B fallback (see the plan doc's Phase C): AM's REST
 * API is not a resource server by default, so whether a plain bearer token
 * works at all is genuinely undecided until probed — the *recommended* path
 * (a session-capture script on the OAuth2 client) never needs this at all,
 * since it gets a real session cookie instead. Cached on `state` for the
 * life of the session so the probe only ever runs once.
 * @param {State} state library state
 * @returns {Promise<boolean>} whether AM accepted the bearer token
 */
export async function probeAmBearerTokenAcceptance({
  state,
}: {
  state: State;
}): Promise<boolean> {
  const cached = state.getAmBearerTokenAcceptanceProbed();
  if (cached !== undefined) {
    return cached;
  }
  let accepted;
  try {
    await getAuthenticationSettings({ state, globalConfig: true });
    accepted = true;
  } catch {
    accepted = false;
  }
  state.setAmBearerTokenAcceptanceProbed(accepted);
  return accepted;
}

/**
 * Applies a ForgeOps browser-login token response to `state`, choosing
 * between the two AM-access mechanisms documented in the plan doc's Phase C:
 * the recommended session-capture script (a real AM session id embedded via
 * `sessionId`, using today's existing, unchanged session-cookie AM code
 * path) when present, or the Tier A/B bearer-token fallback otherwise.
 * Shared between the initial interactive login and every subsequent
 * on-demand token refresh, since a customer's OAuth2 access-token-
 * modification script fires on refresh-issued tokens too.
 */
/**
 * Validates a session-capture-script-issued AM session id and wires it into
 * `state.setUserSessionTokenMeta()`, so today's existing, unchanged
 * session-cookie AM code path runs from here. Shared by ForgeOps and
 * classic browser login (see the plan doc's Phase A/C/D) — the two
 * deployment types differ only in what happens when no `sessionId` is
 * present on the token response, which each caller decides for itself.
 */
/**
 * @returns the session's real username, straight from AM's own session
 * info — the caller threads this up to getTokensInteractive()'s final
 * subject resolution, since it's a better answer than the bearer token's
 * JWT sub claim (a UUID for cloud) could ever give, and costs nothing extra
 * to obtain here since getSessionInfo() is already being called.
 */
async function applySessionCaptureToken({
  sessionId,
  state,
}: {
  sessionId: string;
  state: State;
}): Promise<string | undefined> {
  if (!state.getCookieName()) {
    state.setCookieName(await determineCookieName(state));
  }
  const sessionInfo = await getSessionInfo({ tokenId: sessionId, state });
  const userSessionMeta: UserSessionMetaType = {
    tokenId: sessionId,
    successUrl: '',
    realm: sessionInfo.realm,
    expires: Math.min(
      Date.parse(sessionInfo.maxIdleExpirationTime),
      Date.parse(sessionInfo.maxSessionExpirationTime)
    ),
    from_cache: false,
    // Free: getSessionInfo() already returned these, previously discarded
    // after extracting realm/expiry/username. Persisted for `frodo session
    // describe` to surface locally, without ever calling the network again.
    universalId: sessionInfo.universalId,
    latestAccessTime: sessionInfo.latestAccessTime,
    amCtxId: sessionInfo.properties?.AMCtxId,
  };
  state.setUserSessionTokenMeta(userSessionMeta);
  // Never persisted before: a session-capture-script AM session id is just
  // as reusable across CLI invocations as the primary bearer token is, and
  // restoring only the bearer token on a cache hit would leave AM-domain
  // calls (which use this session, not the bearer token) unauthenticated.
  if (state.getUseTokenCache()) {
    await saveCachedToken({
      tokenType: 'browserUserSession',
      token: userSessionMeta,
      subject: sessionInfo.username,
      state,
    });
  }
  return sessionInfo.username;
}

async function applyForgeopsInteractiveToken({
  token,
  state,
}: {
  token: AccessTokenMetaType;
  state: State;
}): Promise<string | undefined> {
  state.setBearerTokenMeta(token);
  if (token.sessionId) {
    return applySessionCaptureToken({ sessionId: token.sessionId, state });
  }
  state.setUseBearerTokenForAmApis(true);
  const accepted = await probeAmBearerTokenAcceptance({ state });
  if (!accepted) {
    printMessage({
      message: `Warning: this login returned no Access Management session, and AM did not accept its bearer token directly. AM-domain operations will likely fail; IDM-domain operations still work. A device authorization login never has a session; a browser login has one only if the OAuth2 client has a session-capture script that works.`,
      type: 'warn',
      state,
    });
  }
  return undefined;
}

/**
 * Applies a classic browser-login token response to `state`. Unlike
 * ForgeOps, classic has no IDM and no supported bearer-token fallback for
 * AM-domain access (see the plan doc's Phase D) — a session-capture script
 * is the *only* supported mechanism here, so a token response with no
 * `sessionId` fails clearly rather than silently falling back to an
 * unusable bearer-token mode. A direct consequence: this always returns a
 * real username (never undefined) — classic never needs the IDM-based
 * subject resolver in resolveBrowserLoginSubject(), since it can't reach
 * that fallback branch in the first place.
 */
async function applyClassicInteractiveToken({
  token,
  state,
}: {
  token: AccessTokenMetaType;
  state: State;
}): Promise<string | undefined> {
  state.setBearerTokenMeta(token);
  if (!token.sessionId) {
    throw new FrodoError(
      `This login returned no Access Management session, and classic has no IDM and no supported bearer-token fallback for AM-domain access. A device authorization login never has a session; a browser login has one only if the OAuth2 client has a session-capture script that works.`,
      null,
      'BROWSER_LOGIN_CLASSIC_SESSION_CAPTURE_REQUIRED'
    );
  }
  return applySessionCaptureToken({ sessionId: token.sessionId, state });
}

/**
 * Applies a cloud browser-login token response to `state`: wires the
 * primary (IDM-only, by default) bearer token, and installs the on-demand
 * AM credential provider used for every AM-domain call.
 *
 * @remarks
 * The provider's behavior depends on whether the token actually carries a
 * `may_act` claim (a real interactive/browser-obtained token minted through
 * a client like `AICMCPClient` does; a BYOT — bring-your-own-token — token
 * obtained via a service-account-style flow does not, since AM already
 * accepts that kind directly): when present, it mints a fresh, short-lived
 * RFC 8693-exchanged token immediately before each AM-domain call (see the
 * plan doc's Phase B); when absent, it falls back to using the primary
 * token directly, matching the non-interactive service-account login path
 * (`state.setUseBearerTokenForAmApis(true)`) — never throwing for a token
 * shape this provider just doesn't need to exchange. Shared between a
 * fresh interactive login, a cache-hit session-reuse resume, and BYOT
 * (`applyAccessToken`) in a brand-new process — the provider closure is
 * process-local and never persisted, so it must be reinstalled either way.
 */
async function applyCloudInteractiveToken({
  token,
  state,
}: {
  token: AccessTokenMetaType;
  state: State;
}): Promise<string | undefined> {
  // Deliberately not `state.setUseBearerTokenForAmApis(true)` here: unlike
  // the service-account path, a real browser-login primary token is only
  // accepted by IDM directly — AM-domain calls need the RFC 8693 exchange
  // below. Setting the flag unconditionally would make every AM call for
  // such a token fail with 401 using the wrong token. BYOT tokens that
  // don't need the exchange are instead handled per-call, inside the
  // provider below (not here), since that's the only place able to tell
  // the two shapes apart cheaply (by inspecting the token itself).
  state.setBearerTokenMeta(token);
  state.setAmCredentialProvider(async (requiredScopes) => {
    const subjectToken = state.getBearerToken();
    // BYOT: a token minted through a client with no `may_act` delegation
    // has nothing to exchange — it's already directly AM-usable (the same
    // shape a non-interactive service-account login already uses without
    // any exchange step). Only attempt the RFC 8693 exchange when the
    // token actually names a client to exchange through.
    if (!readMayActClientId(subjectToken)) {
      return {
        header: 'Authorization',
        value: `Bearer ${subjectToken}`,
      };
    }
    // A device authorization login has no Access Management session:
    // refuse before the exchange, with the reason, instead of a 403 later.
    assertAmSessionAvailable({ state });
    const scope = resolveAvailableScope({
      requiredScopes:
        requiredScopes && requiredScopes.length > 0
          ? requiredScopes
          : [s.AmFullScope],
      state,
    });
    const exchanged = await exchangeTokenForScope({
      subjectToken,
      scope,
      state,
    });
    return {
      header: 'Authorization',
      value: `Bearer ${exchanged.access_token}`,
    };
  });
  // Cloud never runs a session-capture step — there's no already-known
  // real username to hand back here. resolveBrowserLoginSubject() falls
  // back to an IDM lookup for cloud specifically because of this.
  return undefined;
}

/**
 * Dispatches to the deployment-type-specific token-application helper
 * above. The single place that decides "how does this deployment type wire
 * a browser-login token onto state", reused by `getTokensInteractive()`'s
 * fresh-login switch, `tryReuseCachedBrowserSession()`'s cache-hit resume,
 * and `buildBrowserTokenRefreshHandler()`'s on-demand refresh — so the three
 * places a token can enter `state` all apply it identically.
 * @returns the real username already known from a session-capture step
 * (ForgeOps/classic), or undefined (cloud, or ForgeOps's no-session-capture
 * Tier-B bearer-token fallback) — see resolveBrowserLoginSubject().
 */
function applyInteractiveToken({
  deploymentType,
  token,
  state,
}: {
  deploymentType: string;
  token: AccessTokenMetaType;
  state: State;
}): Promise<string | undefined> {
  switch (deploymentType) {
    case Constants.CLOUD_DEPLOYMENT_TYPE_KEY:
      return applyCloudInteractiveToken({ token, state });
    case Constants.FORGEOPS_DEPLOYMENT_TYPE_KEY:
      return applyForgeopsInteractiveToken({ token, state });
    case Constants.CLASSIC_DEPLOYMENT_TYPE_KEY:
      return applyClassicInteractiveToken({ token, state });
    default:
      throw new FrodoError(
        `Browser login is not yet implemented for deployment type '${deploymentType}'. Supported: ${Constants.CLOUD_DEPLOYMENT_TYPE_KEY}, ${Constants.FORGEOPS_DEPLOYMENT_TYPE_KEY}, ${Constants.CLASSIC_DEPLOYMENT_TYPE_KEY}.`
      );
  }
}

/**
 * Applies an already-obtained, externally-issued access token to `state`,
 * ready for immediate use.
 *
 * @remarks
 * Reuses `applyInteractiveToken()` — the same deployment-type-specific
 * wiring a real browser login uses — so an externally-issued token gets
 * identical treatment: cloud gets the on-demand RFC 8693 token-exchange
 * credential provider for AM-domain access (`applyCloudInteractiveToken()`),
 * ForgeOps/classic get session-capture-script handling when the token
 * carries a `sessionId` (`applyForgeopsInteractiveToken()`/
 * `applyClassicInteractiveToken()`). Unlike a real browser login, no
 * authorization endpoint is ever called here — the token already exists and,
 * by this function's contract, was already verified by the caller before
 * being handed to it.
 *
 * Deliberately never touches the token cache, regardless of
 * `state.getUseTokenCache()`: this credential belongs to whichever remote
 * party presented it for this one request, not to the operator who owns
 * this process's local `Connections.json`/token cache, so nothing about it
 * should be persisted to disk.
 */
async function applyAccessToken({
  token,
  state,
}: {
  token: AccessTokenMetaType;
  state: State;
}): Promise<Tokens> {
  const deploymentType = state.getDeploymentType();
  if (!deploymentType) {
    throw new FrodoError(
      `Cannot apply an externally-issued access token: no deployment type is configured on this instance.`
    );
  }
  assertDirectConfigurationControlDeployment(state);
  try {
    // Remember that this token was issued elsewhere (a copy: the caller's
    // object is not changed), so the access profile can say so.
    const external: AccessTokenMetaType = {
      ...token,
      login: token.login ?? { flow: 'external-token' },
    };
    const knownUsername = await applyInteractiveToken({
      deploymentType,
      token: external,
      state,
    });
    const resolvedSubject = await resolveBrowserLoginSubject({
      rawSubject: getBrowserLoginSubject(token),
      knownUsername,
      deploymentType,
      state,
    });
    state.setUsername(resolvedSubject);
    return withAccessProfile(
      {
        bearerToken: state.getBearerTokenMeta(),
        userSessionToken: state.getUserSessionTokenMeta(),
        pfBearerToken: state.getPfBearerTokenMeta(),
        subject: resolvedSubject,
        host: removeUserInfo(state.getHost()),
        realm: state.getRealm() ? state.getRealm() : 'root',
      },
      state
    );
  } catch (error) {
    throw new FrodoError(`Error applying access token`, error);
  }
}

/**
 * Builds the on-demand refresh handler for a browser-login session, shared
 * between a fresh interactive login and a cache-hit resume so both wire the
 * exact same on-refresh behavior. Returns `undefined` when the primary
 * token came with no refresh token to redeem — unlike every other auth
 * mode, browser-mode must never fall back to silently re-running a full
 * interactive login on expiry, since there is no unattended way to redo a
 * real browser round trip; a stale token then surfaces a clear
 * re-authentication error instead (see api/BaseApi.ts's credential
 * resolvers).
 */
function buildBrowserTokenRefreshHandler({
  deploymentType,
  initialToken,
  state,
}: {
  deploymentType: string;
  initialToken: AccessTokenMetaType;
  state: State;
}): (() => Promise<void>) | undefined {
  if (!initialToken.refresh_token) {
    return undefined;
  }
  return async () => {
    const refreshed = await refreshBrowserBearerToken({ state });
    // The refreshed token is the same login: keep what is known about it.
    if (initialToken.login && !refreshed.login) {
      refreshed.login = initialToken.login;
    }
    state.setRefreshToken(refreshed.refresh_token);
    if (refreshed.id_token) {
      state.setIdToken(refreshed.id_token);
    }
    // A customer's access-token-modification script (ForgeOps/classic)
    // fires on refresh-issued tokens too, so re-derive the session (or
    // re-probe Tier B) rather than assuming the prior choice still holds;
    // cloud just re-wires the primary bearer token.
    await applyInteractiveToken({ deploymentType, token: refreshed, state });
    if (state.getUseTokenCache()) {
      await saveCachedToken({
        tokenType: 'browserUserBearer',
        token: refreshed,
        subject: browserLoginJwtSubjectOrUndefined(refreshed),
        state,
      });
    }
  };
}

/**
 * Whether the saved profile of the host prefers a sign-in that the service
 * account of the environment would take the place of. A service account or a
 * preference that the caller put into the state comes first.
 * @param {State} state library state
 * @returns {boolean} true if the profile has to be loaded for its preference
 */
function prefersSavedSignInOverEnvironment(state: State): boolean {
  if (!process.env.FRODO_SA_ID && !process.env.FRODO_SA_JWK) return false;
  // what the getters would fill from the environment, the snapshot does not
  const own = state.getState();
  if (own.serviceAccountId || own.serviceAccountJwk) return false;
  if (state.getPreferredCredential()) return false;
  const saved = findSavedConnectionTarget({ host: state.getHost(), state });
  const preferred =
    saved?.defaultCredential ??
    (saved?.authMode === 'interactive' ? 'browser' : undefined);
  return !!preferred && preferred !== 'svcacct';
}

/**
 * Whether the state already carries a credential of its own (a username or
 * password, a service account or an Amster key), whether the command line,
 * the environment or a loaded connection profile gave it.
 * @param {State} state library state
 * @returns {boolean} true if the state holds a credential
 */
function hasExplicitCredentials(state: State): boolean {
  return (
    state.getUsername() != null ||
    state.getPassword() != null ||
    !!state.getServiceAccountId() ||
    !!state.getServiceAccountJwk() ||
    !!state.getAmsterPrivateKey()
  );
}

/**
 * Whether a fresh browser-login session is cached for the host. See
 * `Authenticate.hasCachedBrowserSession()`.
 * @param {object} params parameters object
 * @param {string} params.host host URL, unique substring or alias
 * @param {State} params.state library state
 * @returns {boolean} true if a fresh browser-login session is cached for the host
 */
function hasCachedBrowserSession({
  host,
  state,
}: {
  host: string;
  state: State;
}): boolean {
  if (!host || !state.getUseTokenCache()) return false;
  const original = state.getHost();
  try {
    state.setHost(findSavedConnectionTarget({ host, state })?.tenant ?? host);
    return hasFreshTokenEntry({ tokenType: 'browserUserBearer', state });
  } finally {
    state.setHost(original);
  }
}

/**
 * Adopts what the one saved profile matching the host says about where to
 * log in: the full host URL (so an alias or a substring becomes the URL a
 * session is cached under), the connection settings that shape the HTTP
 * calls, and the deployment type when none is set yet. Never reads or adopts
 * a credential: a browser login ignores the profile's configured ones. Does
 * nothing when no single saved profile matches.
 * @param {object} params parameters object
 * @param {State} params.state library state
 * @returns {string | undefined} the deployment type the saved profile holds, if any
 */
async function adoptSavedBrowserLoginTarget({
  state,
}: {
  state: State;
}): Promise<string | undefined> {
  const saved = findSavedConnectionTarget({ host: state.getHost(), state });
  if (!saved) return undefined;
  state.setHost(saved.tenant);
  if (
    saved.allowInsecureConnection !== undefined &&
    !state.getAllowInsecureConnection()
  ) {
    state.setAllowInsecureConnection(saved.allowInsecureConnection, true);
  }
  // The header values are secrets, stored encrypted: decrypted here, and only
  // when the profile has any. They are of the host of the profile alone.
  state.setAuthenticationHeaderOverrides(
    await decryptSavedAuthenticationHeaderOverrides({ saved, state }),
    true
  );
  if (!state.getDeploymentType() && saved.deploymentType) {
    state.setDeploymentType(saved.deploymentType, true);
  }
  return saved.deploymentType;
}

/**
 * Learns the deployment type of the host in `state` with the anonymous
 * probe. Only a conclusive answer counts: a host that did not answer, or is
 * not an AM, gives no type.
 * @param {object} params parameters object
 * @param {State} params.state library state
 * @returns {Promise<string | undefined>} the deployment type, or undefined if the probe was inconclusive
 */
async function learnDeploymentTypeByProbe({
  state,
}: {
  state: State;
}): Promise<string | undefined> {
  if (!isValidUrl(state.getHost())) return undefined;
  const probe = await probeDeploymentType({ host: state.getHost(), state });
  return probe.conclusive ? probe.deploymentType : undefined;
}

/**
 * Resolves where a browser login goes and writes it to `state`: the full
 * host URL and the connection settings from the saved profile (an alias or a
 * substring becomes its URL; a full URL is looked up too), then the
 * deployment type from, in this order, the explicit option, the type already
 * in `state` (`--type`), the saved profile and the anonymous probe. Throws
 * when no type can be established.
 * @param {object} params parameters object
 * @param {State} params.state library state
 * @param {string} params.deploymentType explicit deployment type, if the caller has one
 * @returns {Promise<string>} the deployment type
 */
async function resolveBrowserLoginTarget({
  state,
  deploymentType,
}: {
  state: State;
  deploymentType?: string;
}): Promise<string> {
  let savedType = await adoptSavedBrowserLoginTarget({ state });
  if (!isValidUrl(state.getHost())) {
    // an alias or a substring that matches no single profile: the lookup
    // below throws the precise reason
    const conn = await getConnectionProfile({ state });
    state.setHost(conn.tenant);
    savedType = conn.deploymentType;
  }
  let resolved = deploymentType || state.getDeploymentType() || savedType;
  if (!resolved) {
    resolved = await learnDeploymentTypeByProbe({ state });
  }
  if (!resolved) {
    throw new FrodoError(
      `Browser login could not determine the deployment type of ${removeUserInfo(state.getHost())}: none is set, the connection profile for this host has none, and the host did not reveal it.`,
      null,
      'BROWSER_LOGIN_DEPLOYMENT_TYPE_UNKNOWN'
    );
  }
  if (deploymentType) {
    state.setDeploymentType(deploymentType);
  } else if (!state.getDeploymentType()) {
    state.setDeploymentType(resolved, true);
  }
  return resolved;
}

/**
 * On a cache hit, restores a previously-obtained browser-login session onto
 * `state` — re-running the exact same derived-state wiring
 * (`applyInteractiveToken`/`buildBrowserTokenRefreshHandler`) that a fresh
 * interactive login runs, so every side effect (AM credential provider,
 * session-capture cookie, Tier A/B bearer-token fallback, refresh handler)
 * ends up identical either way. This can still make one network call (e.g.
 * re-validating a session-capture-script AM session via `getSessionInfo`),
 * but never a real interactive round trip.
 *
 * Returns `undefined` on a miss — nothing cached, the cached bearer token
 * itself is stale (`readToken()` already enforces
 * `Constants.TOKEN_FRESHNESS_BUFFER_MS`), the deployment type isn't known
 * and can't be learned, or applying the restored token fails for any reason (e.g. a
 * session-capture AM session that's since been invalidated server-side) —
 * so the caller falls through to a real interactive login. Deliberately
 * never called from `getTokensInteractive()` itself: an explicit
 * `frodo login` must always perform a real login, never silently no-op
 * because a still-valid cached session exists.
 */
async function tryReuseCachedBrowserSession({
  state,
  learnType = false,
}: {
  state: State;
  /**
   * When the deployment type is not known, learn it with the anonymous probe
   * if (and only if) a fresh browser session is cached for the host: the
   * cache is found without the type, applying the token needs it.
   */
  learnType?: boolean;
}): Promise<Tokens | undefined> {
  if (!state.getUseTokenCache()) {
    return undefined;
  }
  let deploymentType = state.getDeploymentType();
  if (!deploymentType) {
    if (
      !learnType ||
      !hasFreshTokenEntry({ tokenType: 'browserUserBearer', state })
    ) {
      return undefined;
    }
    deploymentType = await learnDeploymentTypeByProbe({ state });
    if (!deploymentType) {
      return undefined;
    }
    state.setDeploymentType(deploymentType, true);
  }
  let token: AccessTokenMetaType;
  try {
    token = (await readToken({
      tokenType: 'browserUserBearer',
      state,
    })) as AccessTokenMetaType;
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
  } catch (error) {
    return undefined;
  }
  try {
    state.setRefreshToken(token.refresh_token);
    state.setIdToken(token.id_token);
    await applyInteractiveToken({ deploymentType, token, state });
    determineDefaultRealm(state);
    state.setTokenRefreshHandler(
      buildBrowserTokenRefreshHandler({
        deploymentType,
        initialToken: token,
        state,
      })
    );
    debugMessage({
      message: `AuthenticateOps.tryReuseCachedBrowserSession: reused cached browser-login session, no interactive round trip`,
      state,
    });
    // Reads the subject already resolved (and indexed) at the original
    // login, rather than re-resolving — this path runs on nearly every
    // implicit command, unlike a fresh login, so it must stay a cheap
    // local read, never a network call.
    const resolvedSubject =
      getRecordedSubject({ tokenType: 'browserUserBearer', state }) ??
      getBrowserLoginSubject(token);
    // Same reasoning as the fresh-login branch above: keeps
    // determineCallerTrustTier() working uniformly on a cache-hit resume,
    // not just a fresh interactive login.
    state.setUsername(resolvedSubject);
    state.setActiveCredentialSource('browser');
    return withAccessProfile(
      {
        bearerToken: state.getBearerTokenMeta(),
        userSessionToken: state.getUserSessionTokenMeta(),
        pfBearerToken: state.getPfBearerTokenMeta(),
        subject: resolvedSubject,
        host: removeUserInfo(state.getHost()),
        realm: state.getRealm() ? state.getRealm() : 'root',
      },
      state
    );
  } catch (error) {
    debugMessage({
      message: `AuthenticateOps.tryReuseCachedBrowserSession: cached session failed validation, falling back to a fresh login: ${error}`,
      state,
    });
    return undefined;
  }
}

/**
 * Get tokens via a real interactive browser login.
 * @param {BrowserLoginOptions} options browser-login options
 * @param {State} state library state
 * @returns {Promise<Tokens>} object containing the tokens
 */
export async function getTokensInteractive(
  params: BrowserLoginOptions & { state: State }
): Promise<Tokens> {
  const tokens = await signInWithBrowser(params);
  assertDirectConfigurationControlDeployment(params.state);
  return tokens;
}

/** A browser login: the work of `getTokensInteractive()`. */
async function signInWithBrowser({
  deploymentType,
  useDeviceFlow = false,
  loginClientId,
  loginScope,
  loginRedirectUri,
  promptHandler,
  timeoutMs,
  state,
}: BrowserLoginOptions & { state: State }): Promise<Tokens> {
  debugMessage({
    message: `AuthenticateOps.getTokensInteractive: start`,
    state,
  });
  // the probe of the deployment type would answer only that it cannot tell
  enforcePqcRequirement(state);
  try {
    if (!state.getHost()) {
      throw new FrodoError(`No host specified`);
    }

    // Resolve where to log in: the full URL and connection settings from the
    // saved profile (an alias, a substring or the URL itself), then the
    // deployment type from the explicit option, `--type`, the profile and
    // last the anonymous probe. getTokensInteractive() is deliberately the
    // "always do a real interactive login, ignore what's cached/configured"
    // entry point, so none of the profile's *credentials* (service account,
    // username/password, ...) are adopted the way getTokens() does. The
    // deployment type is not a credential: it is structural metadata (which
    // OAuth2 flow to run), so a saved profile's type covers `login --browser
    // <alias or URL>` like every other command instead of forcing a
    // redundant --type on the command line.
    const resolvedDeploymentType = await resolveBrowserLoginTarget({
      state,
      deploymentType,
    });
    // A browser login does not pass the step that sets the default realm of the
    // deployment type for the other logins, and every realm call needs one.
    determineDefaultRealm(state);

    let token: AccessTokenMetaType;
    // The real username already resolved during token application, if any
    // (from a session-capture step) — see resolveBrowserLoginSubject().
    let knownUsername: string | undefined;
    switch (resolvedDeploymentType) {
      case Constants.CLOUD_DEPLOYMENT_TYPE_KEY: {
        const clientId = loginClientId || CLOUD_BROWSER_LOGIN_CLIENT_ID;
        const usingBuiltInClient = clientId === CLOUD_BROWSER_LOGIN_CLIENT_ID;
        // The defaults are measured for the built-in client only: a client
        // the customer registered keeps the two scopes it always got, since
        // it may not offer the others. An explicit scope always wins.
        const defaultScope = !usingBuiltInClient
          ? cloudLegacyBrowserAdminScopes
          : useDeviceFlow
            ? cloudDeviceAdminScopes
            : cloudBrowserAdminScopes;
        let scope = loginScope || defaultScope;
        const adaptations: AccessProfileAdaptationCode[] =
          !loginScope && usingBuiltInClient && useDeviceFlow
            ? ['DEVICE_LOGIN_AM_SCOPE_NOT_REQUESTED']
            : [];
        // Shared with the non-interactive synthetic flow's own
        // --login-redirect-uri (state.getAdminClientRedirectUri()) — same
        // fallback pattern loginClientId already uses against
        // state.getAdminClientId().
        const resolvedRedirectUri =
          loginRedirectUri || state.getAdminClientRedirectUri();
        // The built-in client's one registered redirect URI is an exact
        // literal string (see CLOUD_BROWSER_LOGIN_REDIRECT_URI's own
        // comment) — the general-purpose loopback listener's own defaults
        // (127.0.0.1, an OS-assigned ephemeral port, a /callback path) never
        // match it, so this must override them rather than rely on them.
        // Only applies when actually using the built-in client; a
        // customer-supplied --login-client-id's registration is theirs to
        // control, same as forgeops/classic.
        if (
          usingBuiltInClient &&
          resolvedRedirectUri &&
          resolvedRedirectUri !== CLOUD_BROWSER_LOGIN_REDIRECT_URI
        ) {
          throw new FrodoError(
            `A custom redirect URI is not supported with cloud's built-in OAuth2 client (${CLOUD_BROWSER_LOGIN_CLIENT_ID}): AM only accepts the exact redirect URI "${CLOUD_BROWSER_LOGIN_REDIRECT_URI}" for it. A different redirect URI needs your own registered OAuth2 client.`,
            null,
            'BROWSER_LOGIN_REDIRECT_URI_NOT_SUPPORTED'
          );
        }
        const effectiveRedirectUri = usingBuiltInClient
          ? CLOUD_BROWSER_LOGIN_REDIRECT_URI
          : resolvedRedirectUri;
        const runCloudFlow = (requestedScope: string) =>
          useDeviceFlow
            ? startDeviceAuthorizationFlow({
                clientId,
                scope: requestedScope,
                promptHandler,
                timeoutMs,
                state,
              })
            : runInteractiveAuthorizationCodeFlow({
                clientId,
                scope: requestedScope,
                redirectUri: effectiveRedirectUri,
                promptHandler,
                timeoutMs,
                state,
              });
        try {
          token = await runCloudFlow(scope);
        } catch (error) {
          // The defaults are measured on the tenants that were measured. A
          // tenant whose built-in client does not offer one of them refuses
          // the request with invalid_scope before anything is approved: ask
          // again, once, for the scopes this login always asked for. A scope
          // that the caller named is never changed.
          if (
            loginScope ||
            !usingBuiltInClient ||
            !isInvalidScopeError(error)
          ) {
            throw error;
          }
          scope = useDeviceFlow
            ? cloudDeviceFallbackScopes
            : cloudLegacyBrowserAdminScopes;
          adaptations.push('DEFAULT_SCOPES_REDUCED');
          debugMessage({
            message: `AuthenticateOps.getTokensInteractive: the client refused the default scopes (invalid_scope), asking again for [${scope}]`,
            state,
          });
          token = await runCloudFlow(scope);
        }
        token.login = {
          flow: useDeviceFlow ? 'device' : 'browser',
          requestedScope: scope,
          adaptations,
        };
        state.setAuthMode('interactive', true);
        state.setBrowserLoginClientId(clientId, true);
        state.setBrowserLoginScope(scope, true);
        // Only ever persisted when the caller actually supplied one this
        // invocation — never for the cloud auto-literal, and never a
        // redundant rewrite of an already-stored value.
        if (loginRedirectUri) {
          state.setAdminClientRedirectUri(loginRedirectUri, true);
        }
        state.setNeedsReauthentication(false);
        // Opportunistic: capture whatever the token response actually
        // returned. Cloud's AICMCPClient/AICMCPExchangeClient are confirmed
        // to never return a refresh token today, so this is commonly a
        // no-op there — but the mechanism must not assume that's universal
        // (see the plan doc's Phase E).
        state.setRefreshToken(token.refresh_token);
        state.setIdToken(token.id_token);
        // Opportunistic, one-time enrichment: only at fresh-login time
        // (never on a cache-hit resume or refresh — those never re-enter
        // this switch case), so this never adds a network call to either
        // of those paths. Cloud has no AM SSO session to capture the way
        // ForgeOps/classic's session-capture path does, so this is the
        // closest cloud equivalent — best-effort, must not fail the login.
        try {
          const info = await getTokenInfo({
            amBaseUrl: state.getHost(),
            config: {
              headers: { Authorization: `Bearer ${token.access_token}` },
            },
            state,
          });
          token.tokenInfo = {
            sub: info.sub,
            tokenName: info.tokenName,
            realm: info.realm,
            auditTrackingId: info.auditTrackingId,
          };
        } catch (error) {
          debugMessage({
            message: `AuthenticateOps.getTokensInteractive: opportunistic getTokenInfo() enrichment failed, continuing without it: ${error}`,
            state,
          });
        }
        // Wires the primary bearer token and the on-demand AM credential
        // provider (see applyCloudInteractiveToken's own comment).
        knownUsername = await applyCloudInteractiveToken({ token, state });
        state.setTokenRefreshHandler(
          buildBrowserTokenRefreshHandler({
            deploymentType: resolvedDeploymentType,
            initialToken: token,
            state,
          })
        );
        break;
      }
      case Constants.FORGEOPS_DEPLOYMENT_TYPE_KEY: {
        // Fully customer-controlled, so unlike cloud there is no built-in
        // client id to fall back to — this is mandatory here (see the plan
        // doc's Phase C).
        const clientId = loginClientId || state.getAdminClientId();
        if (!clientId) {
          throw new FrodoError(
            `Browser login on ForgeOps requires an OAuth2 client id, and none is set. The client must be a public client registered in the realm's own OAuth2 provider.`,
            null,
            'BROWSER_LOGIN_FORGEOPS_CLIENT_ID_REQUIRED'
          );
        }
        // Mirrors FORGEOPS_ADMIN_DEFAULT_SCOPES (same permission set as
        // today's synthetic admin login, just via a different mechanism).
        const scope = loginScope || forgeopsAdminScopes;
        // Shared with the non-interactive synthetic flow's own
        // --login-redirect-uri (state.getAdminClientRedirectUri()) — same
        // fallback pattern loginClientId already uses above.
        const redirectUri =
          loginRedirectUri || state.getAdminClientRedirectUri();
        token = useDeviceFlow
          ? await startDeviceAuthorizationFlow({
              clientId,
              scope,
              promptHandler,
              timeoutMs,
              state,
            })
          : await runInteractiveAuthorizationCodeFlow({
              clientId,
              scope,
              redirectUri,
              promptHandler,
              timeoutMs,
              state,
            });
        state.setAuthMode('interactive', true);
        state.setBrowserLoginClientId(clientId, true);
        state.setBrowserLoginScope(scope, true);
        // Only ever persisted when the caller actually supplied one this
        // invocation — never a redundant rewrite of an already-stored value.
        if (loginRedirectUri) {
          state.setAdminClientRedirectUri(loginRedirectUri, true);
        }
        state.setNeedsReauthentication(false);
        state.setRefreshToken(token.refresh_token);
        state.setIdToken(token.id_token);
        // Chooses between the session-capture script (recommended) and the
        // Tier A/B bearer-token fallback — see applyForgeopsInteractiveToken.
        knownUsername = await applyForgeopsInteractiveToken({ token, state });
        state.setTokenRefreshHandler(
          buildBrowserTokenRefreshHandler({
            deploymentType: resolvedDeploymentType,
            initialToken: token,
            state,
          })
        );
        break;
      }
      case Constants.CLASSIC_DEPLOYMENT_TYPE_KEY: {
        // Fully customer-controlled, same as ForgeOps — no built-in client.
        const clientId = loginClientId || state.getAdminClientId();
        if (!clientId) {
          throw new FrodoError(
            `Browser login on classic requires an OAuth2 client id, and none is set. The client must be a public client registered in the realm's own OAuth2 provider (classic does not ship one enabled by default), and it must have a session-capture script configured; classic has no bearer-token fallback.`,
            null,
            'BROWSER_LOGIN_CLASSIC_CLIENT_ID_REQUIRED'
          );
        }
        // Classic has no IDM-domain scope concept at all — an identity-only
        // scope is all a session-capture-script login needs.
        const scope = loginScope || s.OpenIdScope;
        // Shared with the non-interactive synthetic flow's own
        // --login-redirect-uri (state.getAdminClientRedirectUri()) — same
        // fallback pattern loginClientId already uses above.
        const redirectUri =
          loginRedirectUri || state.getAdminClientRedirectUri();
        token = useDeviceFlow
          ? await startDeviceAuthorizationFlow({
              clientId,
              scope,
              promptHandler,
              timeoutMs,
              state,
            })
          : await runInteractiveAuthorizationCodeFlow({
              clientId,
              scope,
              redirectUri,
              promptHandler,
              timeoutMs,
              state,
            });
        state.setAuthMode('interactive', true);
        state.setBrowserLoginClientId(clientId, true);
        state.setBrowserLoginScope(scope, true);
        // Only ever persisted when the caller actually supplied one this
        // invocation — never a redundant rewrite of an already-stored value.
        if (loginRedirectUri) {
          state.setAdminClientRedirectUri(loginRedirectUri, true);
        }
        state.setNeedsReauthentication(false);
        state.setRefreshToken(token.refresh_token);
        state.setIdToken(token.id_token);
        knownUsername = await applyClassicInteractiveToken({ token, state });
        state.setTokenRefreshHandler(
          buildBrowserTokenRefreshHandler({
            deploymentType: resolvedDeploymentType,
            initialToken: token,
            state,
          })
        );
        break;
      }
      default:
        throw new FrodoError(
          `Browser login is not yet implemented for deployment type '${resolvedDeploymentType}'. Supported: ${Constants.CLOUD_DEPLOYMENT_TYPE_KEY}, ${Constants.FORGEOPS_DEPLOYMENT_TYPE_KEY}, ${Constants.CLASSIC_DEPLOYMENT_TYPE_KEY}.`
        );
    }

    // One resolution, shared by both the cache's subject index and the
    // returned Tokens.subject, so `frodo login`'s success message and
    // `frodo session list` always agree on who's actually logged in.
    const resolvedSubject = await resolveBrowserLoginSubject({
      rawSubject: getBrowserLoginSubject(token),
      knownUsername,
      deploymentType: resolvedDeploymentType,
      state,
    });
    // Mirrors getTokens()'s own non-interactive username/password branch,
    // which already calls state.setUsername() — extended here so a browser
    // login leaves the same trail, giving determineCallerTrustTier()
    // (CallerTrustTierOps.ts) a uniform way to look up "who is the current
    // caller" via frodo.user.readUser() regardless of auth mode.
    state.setUsername(resolvedSubject);
    state.setActiveCredentialSource('browser');
    // Opportunistic, fresh-login-only (never a resume or refresh — see
    // AccessTokenMetaType's own comment): the same privilege lookup
    // determineCallerTrustTier() uses, captured once here so `frodo session
    // describe` can show the admin role/group alongside the granted scope
    // without describe itself ever making a network call.
    const privilegeGroups = await lookupCallerPrivilegeGroups({
      username: resolvedSubject,
      state,
    });
    if (privilegeGroups?.roles) {
      token.roles = privilegeGroups.roles;
    }
    if (privilegeGroups?.isMemberOf) {
      token.isMemberOf = privilegeGroups.isMemberOf;
    }
    // Cacheable like any other AccessTokenMetaType, regardless of whether a
    // refresh token came back — see TokenCacheOps.ts's generateSessionKey(),
    // which falls back to a master-key-only cache-entry encryption key when
    // there's no refresh token to bind to instead, so a browser-login
    // session stays reusable across CLI invocations either way.
    if (state.getUseTokenCache()) {
      await saveCachedToken({
        tokenType: 'browserUserBearer',
        token,
        subject: resolvedSubject,
        state,
      });
    }

    const tokens: Tokens = withAccessProfile(
      {
        bearerToken: state.getBearerTokenMeta(),
        userSessionToken: state.getUserSessionTokenMeta(),
        pfBearerToken: state.getPfBearerTokenMeta(),
        subject: resolvedSubject,
        host: removeUserInfo(state.getHost()),
        realm: state.getRealm() ? state.getRealm() : 'root',
      },
      state
    );
    // Same escalation ladder as getTokens()'s own tail (see
    // tryBrowserLogin()'s withEscalation()) — installed here too since a
    // direct getTokensInteractive() call (frodo-cli's `login.ts` for an
    // explicit --browser/--device login, or the MCP server's per-request
    // browser-mode resolution) never goes through getTokens() at all.
    // usingConnectionProfile/callbackHandler have no equivalent at this
    // entry point: escalating to a service account never needs either, and
    // escalating to a plain user (needing 2FA mid-escalation, with no OTP
    // handler available here) is treated as a hard "can't escalate that
    // way here" rather than crashing — the original InsufficientScopeError
    // still surfaces correctly in that case.
    state.setPrivilegeEscalationHandler(
      buildPrivilegeEscalationHandler({
        // this entry point is the browser login that the caller asked for
        chosen: true,
        usingConnectionProfile: false,
        types: Constants.DEPLOYMENT_TYPES,
        callbackHandler: () => {
          throw new FrodoError(
            `2FA is required to escalate to a username/password credential, but no 2FA handler is available from this entry point.`
          );
        },
        state,
      })
    );
    debugMessage({
      message: `AuthenticateOps.getTokensInteractive: end with tokens`,
      state,
    });
    return tokens;
  } catch (error) {
    debugMessage({
      message: `AuthenticateOps.getTokensInteractive: Error getting tokens: ${error} Stack: ${error.stack}`,
      state,
    });
    throw new FrodoError(`Error getting tokens interactively`, error);
  }
}

/** Best-effort subject string for an interactively-obtained token: the JWT `sub` claim, or a generic fallback if the token isn't a decodable JWT. */
function getBrowserLoginSubject(token: AccessTokenMetaType): string {
  try {
    const payload = decodeJwtPayload(token.access_token);
    if (typeof payload.sub === 'string') {
      return payload.sub;
    }
  } catch {
    // fall through to the generic fallback below
  }
  return 'browser login';
}

/**
 * The JWT `sub` claim to record in TokenCacheOps.ts's subject side-index
 * for a token *refresh* (not a fresh login — see resolveBrowserLoginSubject
 * for that), or `undefined` when there's nothing worth recording.
 * Deliberately never does an IDM lookup: a refresh happens far more often
 * than a login, and the identity it represents was already resolved (to a
 * real username, wherever one was available) at login time — that value is
 * still sitting in the index. Returning `undefined` here (rather than the
 * generic 'browser login' fallback) is how the caller says "leave the
 * existing, better value alone" — see recordSubjectIndexEntry()'s comment.
 */
function browserLoginJwtSubjectOrUndefined(
  token: AccessTokenMetaType
): string | undefined {
  const subject = getBrowserLoginSubject(token);
  return subject === 'browser login' ? undefined : subject;
}

/**
 * Resolves the real, human-readable subject for a fresh browser login —
 * used for both the returned `Tokens.subject` and the cache's subject
 * side-index, so `frodo login`'s success message and `frodo session list`
 * always agree.
 * @param rawSubject the JWT `sub` claim decoded from the bearer token (see getBrowserLoginSubject), or its generic 'browser login' fallback
 * @param knownUsername a real username already resolved during this login by applyCloudInteractiveToken()/applyForgeopsInteractiveToken()/applyClassicInteractiveToken() (from a session-capture step), if any — always used as-is when present, since it's free and guaranteed accurate
 * @param deploymentType the resolved deployment type for this login
 */
async function resolveBrowserLoginSubject({
  rawSubject,
  knownUsername,
  deploymentType,
  state,
}: {
  rawSubject: string;
  knownUsername: string | undefined;
  deploymentType: string;
  state: State;
}): Promise<string> {
  if (knownUsername) {
    return knownUsername;
  }
  // Classic has no IDM, but it also never reaches this branch in practice:
  // applyClassicInteractiveToken() always resolves knownUsername via its
  // mandatory session-capture step (no bearer-token fallback exists for
  // classic at all — see that function's own comment), so there is nothing
  // more to try here for it.
  if (deploymentType === Constants.CLASSIC_DEPLOYMENT_TYPE_KEY) {
    return rawSubject;
  }
  // Cloud (always — it never runs a session-capture step) and ForgeOps
  // (only its unrecommended, no-session-capture Tier-B bearer-token
  // fallback) both have IDM available, so resolve the raw subject against
  // it. Best-effort: never let a failed lookup break an otherwise
  // successful login.
  try {
    const identity = await resolveIdentity({ idOrDn: rawSubject, state });
    if (identity.username) {
      return identity.username;
    }
  } catch {
    // fall through to the raw subject below
  }
  return rawSubject;
}
