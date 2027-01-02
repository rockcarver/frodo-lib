/* eslint-disable no-console */
import {
  exponentialDelay,
  IAxiosRetryConfig,
  isNetworkOrIdempotentRequestError,
} from 'axios-retry';
import { RetryStrategy } from '../api/BaseApi';
import { UserSessionMetaType } from '../ops/AuthenticateOps';
import { CallerTrustTierResolver } from '../ops/CallerTrustTierOps';
import { FrodoError } from '../ops/FrodoError';
import { JwkPrivate } from '../ops/JoseOps';
import { AccessTokenMetaType } from '../ops/OAuth2OidcOps';
import Constants from '../shared/Constants';
import { dedupeAsync } from '../utils/AsyncUtils';
import { resolveThemeModeFromSetting, themeForMode } from '../utils/ColorTheme';
import {
  ProgressIndicatorStatusType,
  ProgressIndicatorType,
} from '../utils/Console';
import { convertPrivateKeyToPem } from '../utils/CryptoUtils';
import {
  heldHeaderOverrides,
  type HeaderOverridesOfProfile,
} from '../utils/HeaderOverridesUtils';
import { cloneDeep, mergeDeep } from '../utils/JsonUtils';
import { printableAnswerOf } from '../utils/RequestOutputUtils';
import { settingOfHost } from '../utils/StateValuesUtils';
import {
  applyPqcTlsDefaults,
  isPqcRequired,
  setPqcRequired,
} from './PqcPolicy';
import { getPackageVersion } from './Version';

/**
 * A credential to inject into an outgoing AM request, resolved at actual
 * send time (see `api/BaseApi.ts`'s request interceptors) rather than baked
 * in when the axios instance was constructed.
 */
export type AmCredentialOverride = {
  header: 'Authorization' | 'Cookie';
  value: string;
};

/**
 * The four credential types Frodo can authenticate a connection with —
 * shared by `activeCredentialSource` (which one is active this session),
 * `preferredCredential` (a profile's persisted preference), and
 * `AuthenticateOps.ts`'s `credentialOverride`/`CredentialOverrideType` (a
 * one-shot per-invocation override) — one vocabulary across all three
 * rather than each redeclaring its own copy of the same four literals.
 */
export type CredentialType = 'user' | 'svcacct' | 'amster' | 'browser';

/**
 * Browser-mode's per-call AM credential source: cloud browser-login mints a
 * fresh, short-lived, mint-and-discard RFC 8693-exchanged token immediately
 * before every AM-domain call (see `ops/BrowserAuthenticateOps.ts`'s
 * `exchangeTokenForScope`) instead of reusing a cached one. Set on `state`
 * by `getTokensInteractive()` so `api/BaseApi.ts` — which must never import
 * from `ops/` — can invoke it without knowing anything about token exchange.
 * Unset for every non-browser auth mode.
 */
export type AmCredentialProvider = (
  requiredScopes?: string[]
) => Promise<AmCredentialOverride | null>;

/**
 * On-demand, de-duplicated "make my cached token(s) fresh again" callback
 * for non-browser auth modes, invoked by `api/BaseApi.ts`'s request
 * interceptors when a cached token is found to be stale at actual send
 * time — not just at the one point in time `getTokens()` originally checked
 * it. Set by `AuthenticateOps.ts` right after a successful login, alongside
 * `scheduleAutoRefresh`'s timer (this is the same underlying mechanism,
 * just invocable on demand instead of only when the timer fires). Browser
 * login mode deliberately leaves this unset — cloud's primary token has no
 * refresh token, so there is no silent way to redo an interactive login;
 * going stale must surface a clear re-authentication error instead.
 */
export type TokenRefreshHandler = () => Promise<void>;

/**
 * Called when the server rejected (401) the credential that the state holds,
 * before the refresh handler runs: forgets that credential, in memory and in the
 * token cache, so that the refresh logs in again instead of handing out the same
 * one. Set by `AuthenticateOps.ts` together with the refresh handler. Resolves
 * to `false` when the credential is kept: it was issued by this instance a
 * moment ago, so the 401 is more likely a refusal of the request than a
 * rejection of the credential.
 */
export type RejectedCredentialHandler = () => Promise<boolean | void>;

export type State = {
  /**
   * Get a clone of the full state as an object. The clone is plain data that
   * `JSON.stringify` accepts: it has no auto-refresh timer (a live timer is
   * circular; `getAutoRefreshTimer()` returns it) and no functions. It holds
   * the credentials and tokens the state holds, as they are, so do not log it.
   * @returns a clone of the state
   */
  getState(): StateInterface;
  /**
   * Set the AM host base URL
   * @param host Access Management base URL, e.g.: https://cdk.iam.example.com/am. To use a connection profile, just specify a unique substring or alias.
   */
  setHost(host: string): void;
  /**
   * Get the AM host base URL
   * @returns the AM host base URL
   */
  getHost(): string;
  /**
   * Set the IDM host base URL
   * @param host Identity Management base URL, e.g.: https://cdk.iam.example.com/openidm. To use a connection profile, just specify a unique substring or alias.
   * @param {boolean} ofHost true for a value that counts for the host that the state names now only, as one of its saved
   * connection profile or one that a login found: another host does not get it, and the next profile that is loaded
   * takes its place. A value that a caller sets (false, the default) counts for every host and replaces one of a host.
   * The other setters that take `ofHost` do the same
   */
  setIdmHost(host: string, ofHost?: boolean): void;
  /**
   * Get the IDM host base URL
   * @returns the IDM host base URL
   */
  getIdmHost(): string;
  setAlias(alias: string): void;
  getAlias(): string | undefined;
  setUsername(username: string): void;
  getUsername(): string;
  setPassword(password: string): void;
  getPassword(): string;
  setRealm(realm: string): void;
  getRealm(): string;
  setUseRealmPrefixOnManagedObjects(
    useRealmPrefixOnManagedObjects: boolean
  ): void;
  getUseRealmPrefixOnManagedObjects(): boolean;
  /**
   * @param {string} type the deployment type
   * @param {boolean} found Optional. true for a type that was detected or taken from a connection profile: it is the type of the
   * host that the state has, and another host does not have it. A type that a caller sets holds on every host. Default: false
   */
  setDeploymentType(type: string, found?: boolean): void;
  getDeploymentType(): string;
  setIsIGA(isIGA: boolean): void;
  getIsIGA(): boolean | undefined;
  setIsPingFed(isPingFed: boolean): void;
  getIsPingFed(): boolean | undefined;
  setAdminClientId(type: string, ofHost?: boolean): void;
  getAdminClientId(): string;
  setAdminClientRedirectUri(type: string, ofHost?: boolean): void;
  getAdminClientRedirectUri(): string;
  setAllowInsecureConnection(
    allowInsecureConnection: boolean,
    ofHost?: boolean
  ): void;
  getAllowInsecureConnection(): boolean;
  /**
   * Require post-quantum TLS, or stop requiring it. While it is required a connection offers TLS 1.3 and the hybrid
   * key exchange group X25519MLKEM768 and nothing else. Refused are a connection that allows an insecure certificate,
   * `NODE_TLS_REJECT_UNAUTHORIZED=0`, a plain HTTP request to another computer or through a proxy, and a runtime
   * without the group (it takes Node.js 22.20, 24.5 or 26): the request fails and nothing is sent. The codes of the
   * errors are `PQC_HANDSHAKE_FAILED`, `PQC_INSECURE_REFUSED`, `PQC_PLAIN_HTTP_REFUSED` and
   * `PQC_RUNTIME_UNSUPPORTED`.
   *
   * It is a requirement of the process, not of one instance: every request of the library is held to it, from any
   * instance, also one that was made before, and through a proxy. It is also applied to the TLS defaults of Node.js
   * (`tls.DEFAULT_ECDH_CURVE` and `tls.DEFAULT_MIN_VERSION`), which holds every new connection of the thread that the
   * library does not make, such as `fetch`. That does not reach a connection that was opened before and is kept open
   * (`fetch` and `https.globalAgent` use such a connection again), a worker thread or a child process: set it before
   * the first connection, and hold another process with `FRODO_REQUIRE_PQC` where it loads the library, else with an
   * `OPENSSL_CONF` file.
   *
   * An `http:` proxy can still be used: the traffic to the tenant stays inside TLS, but the user name and password of
   * the proxy itself go to the proxy unencrypted. An `https:` proxy keeps them encrypted.
   *
   * Off by default. The environment variable `FRODO_REQUIRE_PQC` requires it too, and `setRequirePqc(false)` does not
   * override the variable. It is about the key exchange only: the certificates of servers and the signatures of tokens
   * are not changed.
   * @param {boolean} requirePqc true to require post-quantum TLS
   */
  setRequirePqc(requirePqc: boolean): void;
  /**
   * Whether post-quantum TLS is required (see `setRequirePqc`).
   * @returns {boolean} true if `setRequirePqc(true)` was called or `FRODO_REQUIRE_PQC` requires it
   */
  getRequirePqc(): boolean;
  /**
   * Turn air-gapped mode on or off. While it is on, the library makes no
   * request to a host that the caller did not name: the tenant the state is
   * connected to is not affected, but a function that would download from a
   * public host on its own (for example the default source of the application
   * template catalog) fails with an error instead, and says that the data must
   * be given explicitly. A caller that names a host itself (for example the
   * URL of a mirror) is not blocked. Off by default and not persisted: the
   * state does not read it from the environment, a connection profile or a
   * file, so the caller (frodo-cli, the MCP server) decides every time.
   * @param {boolean} airGapped true to turn air-gapped mode on
   */
  setAirGapped(airGapped: boolean): void;
  /**
   * Whether air-gapped mode is on (see `setAirGapped`).
   * @returns {boolean} true if `setAirGapped(true)` was called
   */
  getAirGapped(): boolean;
  /**
   * Allow script text, and the values that a push of a file set writes, to be written although they name an ESV
   * placeholder (`&{esv.<name>}`, no default) of an ESV that the tenant does not hold, or that cannot be checked.
   * While it is off, the functions that write the text of an AM script or of a custom node script refuse such a write
   * with the error code `ESV_PLACEHOLDER_UNRESOLVED` or `ESV_PLACEHOLDER_UNVERIFIED`, because a placeholder that does
   * not resolve in script text can stop AM from starting, and the push of a file set refuses the object that names
   * one, with the same codes, and goes on with the other objects. Off by default and not persisted: the state does not
   * read it from the environment, a connection profile or a file, so the caller (frodo-cli, the MCP server) decides
   * every time. A state derived from another one answers with the option of its parent, and `reset` turns it off.
   * @param {boolean} allow true to write script text and objects that name an ESV placeholder that does not resolve
   */
  setAllowUnresolvedEsvPlaceholders(allow: boolean): void;
  /**
   * Whether script text or an object that names an unresolved ESV placeholder may be written (see `setAllowUnresolvedEsvPlaceholders`).
   * @returns {boolean} true if `setAllowUnresolvedEsvPlaceholders(true)` was called
   */
  getAllowUnresolvedEsvPlaceholders(): boolean;
  /**
   * Allow the credentials of an upper environment of PingOne Advanced Identity Cloud to be saved while the master key
   * that encrypts them is a file on the local disk, which is otherwise refused (`CREDENTIAL_STORAGE_REFUSED`). A save
   * made while this is on records the acceptance in the connection profile, so later saves of that connection are not
   * refused either. Off by default and never read from the environment or a file: the caller sets it only when the
   * user asked for it.
   * @param {boolean} allow true to save such credentials
   */
  setAllowLocalMasterKey(allow: boolean): void;
  /**
   * Whether the credentials of an upper environment may be saved with a local master key (see `setAllowLocalMasterKey`).
   * @returns {boolean} true if `setAllowLocalMasterKey(true)` was called
   */
  getAllowLocalMasterKey(): boolean;
  /**
   * Show the values of secrets in the results of the tools of the MCP server. While it is off, the MCP tool runtime puts
   * `<frodo:masked>` in the place of every secret of a result (a value that a member name or its place says is one, and
   * a private key), and a write that carries `<frodo:masked>` keeps the stored value of the same object or sends
   * nothing. A stored value is kept only at the same destination: a write that keeps one and changes or adds a host, a
   * URL, a port or the like sends nothing. It changes what the MCP tool runtime answers and nothing else of the library. Off by default and not
   * persisted: the state does not read it from the environment, a connection profile or a file, and no tool of the MCP
   * server can set it, so the person who starts the server decides.
   * @param {boolean} show true to show secrets in the results of MCP tools
   */
  setShowSecretsInToolResults(show: boolean): void;
  /**
   * Whether the results of the MCP tools show secrets (see `setShowSecretsInToolResults`).
   * @returns {boolean} true if `setShowSecretsInToolResults(true)` was called
   */
  getShowSecretsInToolResults(): boolean;
  /**
   * Say that the caller works inside an open Direct Configuration Control session of PingOne Advanced Identity Cloud:
   * every request to static configuration then carries the header `X-Configuration-Type: mutable`, reads as well as
   * writes, so that it reads and changes the configuration of the session. A request without the header reaches what
   * the environment serves, which a session changes only when it is applied: a read with this on shows the session's
   * copy, not what users of the environment see. Static configuration is AM global
   * configuration, the scripts and the realm configuration of the realms, custom node types, and IDM configuration and
   * schema, without what is dynamic in them: agents and OAuth2 clients, SAML providers and circles of trust. No other
   * request carries the header (the environment API with its ESVs, managed objects, internal roles, policies,
   * governance and the like).
   *
   * Nothing detects a session and nothing turns this on by itself, because a write with the header takes effect in
   * whatever session the tenant has open. Without an open session the platform refuses a write that carries the
   * header. A login (`getTokens()`, `getTokensInteractive()`, `applyAccessToken()`) to a deployment that is not Cloud
   * fails while this is on, and no header is sent there.
   *
   * The headers of `setConfigurationHeaderOverrides` are sent as before, and a value that they give for this header
   * stays. Off by default, not persisted and never read from the environment.
   * @param {boolean} enabled true to send the header
   */
  setDirectConfigurationControl(enabled: boolean): void;
  /**
   * Whether the caller works inside a Direct Configuration Control session (see `setDirectConfigurationControl`).
   * @returns {boolean} true if `setDirectConfigurationControl(true)` was called
   */
  getDirectConfigurationControl(): boolean;
  /**
   * Let the placeholders `${NAME}` of the files that the library reads (`readJsonFile`, and the readers built on it, with
   * placeholders resolved) fall back to the environment variables of the process: a placeholder is filled from the
   * value that this state holds for the name (`setEnv`, `setEnvs`) and, only when the state holds none, from the
   * variable of that name in the environment of the process. A name that has no value in either still fails with the
   * error that names the placeholder. An empty value counts as a value. One of Frodo's own credential variables (the
   * service account key, the passwords, the master key, the log API key and secret and the like, see the migration
   * guide) is never read from the environment, whatever the switch says; a value that the state holds under such a name
   * is used like any other.
   *
   * A credential variable of a CI system, a cloud provider or a package registry (`GITHUB_TOKEN`, `CI_JOB_TOKEN`,
   * `AWS_SECRET_ACCESS_KEY`, `AZURE_CLIENT_SECRET`, `NPM_TOKEN` and the like, see the migration guide) is never read
   * either. The names that were taken from the environment are noted (see `getNamesTakenFromProcessEnvironment`).
   *
   * Off by default and not persisted: the state does not read the switch from the environment, a connection profile or a
   * file, so the caller decides every time. It is off because a file that names `${SOME_VARIABLE}` would otherwise copy a
   * variable of the process into whatever the file is written to, and the library is embedded in programs that run with
   * environments of their own. It changes nothing for a caller that does not turn it on.
   *
   * The reverse direction never reads the process environment, switch or not: an export replaces the values that this
   * state holds with their `${NAME}` placeholder, and nothing else. The substitution of the configuration objects of
   * IDM when they are imported (`importConfigEntities`) also uses the values of the state only, because those objects
   * may legitimately contain `${...}` in the source of a script.
   * @param {boolean} use true to turn the fallback on
   */
  setUseProcessEnvironmentForPlaceholders(use: boolean): void;
  /**
   * Whether the fallback of placeholders to the environment of the process is on (see
   * `setUseProcessEnvironmentForPlaceholders`).
   * @returns {boolean} true if `setUseProcessEnvironmentForPlaceholders(true)` was called
   */
  getUseProcessEnvironmentForPlaceholders(): boolean;
  /**
   * Note that the value of a variable of the environment of the process was taken into something that the library reads or
   * sends. The library notes the names itself; only the name is kept, never the value.
   * @param {string} name the name of the variable
   */
  noteNameTakenFromProcessEnvironment(name: string): void;
  /**
   * The names of the variables of the environment of the process whose values were taken: for a placeholder `${NAME}` (see
   * `setUseProcessEnvironmentForPlaceholders`) or for the value of a secret that is looked up by its id. A caller shows
   * them to the person who runs it, who then knows what left the environment of the process. Each name once, sorted,
   * since the last `clearNamesTakenFromProcessEnvironment` or `reset`. Never a value.
   * @returns {string[]} the names
   */
  getNamesTakenFromProcessEnvironment(): string[];
  /**
   * Forget the names that `getNamesTakenFromProcessEnvironment` answers, for a program that runs one operation after the
   * other and reports each on its own.
   */
  clearNamesTakenFromProcessEnvironment(): void;
  /**
   * Say whether a call that needs more rights than the sign-in of the run has may go on to a login with the user name and
   * password that are held. Such a login can ask for a second factor, so a caller that nobody can answer turns it off; the
   * call then fails with its own error, which says that the held user name and password were not used. It changes nothing
   * for the other credentials of that ladder, and nothing for a login that is made with a user name and password from the
   * start. On by default and not persisted.
   * @param {boolean} allow false to keep the ladder away from a user login
   */
  setAllowUserLoginEscalation(allow: boolean): void;
  /**
   * Whether a call may go on to a login with a user name and password (see `setAllowUserLoginEscalation`).
   * @returns {boolean} false only after `setAllowUserLoginEscalation(false)`
   */
  getAllowUserLoginEscalation(): boolean;
  setCookieName(name: string): void;
  getCookieName(): string;
  setUserSessionTokenMeta(value: UserSessionMetaType): void;
  getCookieValue(): string;
  getUserSessionTokenMeta(): UserSessionMetaType;
  /**
   * Set the headers that are sent with every request (see `getAuthenticationHeaderOverrides`). A call replaces what the
   * state holds, also what a saved connection profile gave.
   * @param {Record<string, string>} overrides the headers
   * @param {boolean} ofProfile true for the headers of a saved connection profile: they are added to what a caller
   * set, are of the host that the state names now, are neither sent nor saved for another host, and are replaced by
   * those of the next profile that is loaded
   */
  setAuthenticationHeaderOverrides(
    overrides: Record<string, string>,
    ofProfile?: boolean
  ): void;
  getAuthenticationHeaderOverrides(): Record<string, string>;
  setAuthenticationService(service: string, ofHost?: boolean): void;
  getAuthenticationService(): string;
  /**
   * Set the headers that are sent with every configuration request. A call replaces what the state holds, also what a
   * saved connection profile gave.
   * @param {Record<string, string>} overrides the headers
   * @param {boolean} ofProfile true for the headers of a saved connection profile, see
   * `setAuthenticationHeaderOverrides`
   */
  setConfigurationHeaderOverrides(
    overrides: Record<string, string>,
    ofProfile?: boolean
  ): void;
  getConfigurationHeaderOverrides(): Record<string, string>;
  setServiceAccountId(uuid: string): void;
  getServiceAccountId(): string;
  setServiceAccountJwk(jwk: JwkPrivate): void;
  getServiceAccountJwk(): JwkPrivate;
  setServiceAccountScope(scope: string): void;
  getServiceAccountScope(): string;
  /**
   * Ask for the default scopes of the service account again at its next sign-in, in place of the list that the state
   * holds (the saved list of a connection profile), and take no token of the token cache for that sign-in. For a caller
   * that saves a connection: a scope that was granted to the account after the connection was saved is found this way,
   * and the scopes that the account is refused are left out, as at any sign-in. The sign-in that does it stores its token
   * in the cache in the place of the one of the old list, leaves the scope list that the platform granted on the state,
   * and turns the setting off again, so no later sign-in and no refresh is changed. Off by default, not persisted and
   * never read from the environment.
   * @param {boolean} renew true for the next sign-in with a service account to ask anew
   */
  setRenewServiceAccountScopes(renew: boolean): void;
  /**
   * Whether the next sign-in with a service account asks for its default scopes anew (see
   * `setRenewServiceAccountScopes`).
   * @returns {boolean} true after `setRenewServiceAccountScopes(true)` until that sign-in
   */
  getRenewServiceAccountScopes(): boolean;
  setAmsterPrivateKey(key: string): void;
  getAmsterPrivateKey(): string;
  setUseBearerTokenForAmApis(useBearerTokenForAmApis: boolean): void;
  getUseBearerTokenForAmApis(): boolean;
  setAuthMode(
    authMode: 'noninteractive' | 'interactive',
    ofHost?: boolean
  ): void;
  getAuthMode(): 'noninteractive' | 'interactive';
  /**
   * Explicit, persisted preference for which credential type later implicit
   * commands against this profile should use — `'browser'` included, unlike
   * the deprecated `defaultCredential` accessors below. An `undefined` value
   * means "no preference set," not "none of the above." Never mirrors
   * ambient session state on save; only ever written when the caller
   * explicitly requests it (e.g. via `--preferred-credential`), so an
   * unrelated save never silently overwrites a previously-configured
   * preference — and, when explicitly set, takes priority over a stale
   * legacy `authMode: 'interactive'` a profile may already carry (the fix
   * for there previously being no way to undo that once persisted). Backed
   * by the same underlying storage `defaultCredential` uses below — the two
   * are two typed views onto one value, not two separate fields. See
   * `AuthenticateOps.ts`'s `tryBrowserLogin()`/`getTokens()` for how this is
   * consulted.
   */
  setPreferredCredential(
    preferredCredential: CredentialType,
    ofHost?: boolean
  ): void;
  getPreferredCredential(): CredentialType | undefined;
  /**
   * Only meaningful when `preferredCredential === 'browser'`: whether this
   * profile prefers the OAuth2 Device Authorization Grant over the default
   * loopback-redirect flow for its interactive logins, without needing
   * `--device` repeated on every invocation. `undefined` means no
   * preference set (falls back to whatever `--device`/the env var says for
   * that one invocation, exactly like today).
   */
  setPreferredDeviceFlow(preferredDeviceFlow: boolean, ofHost?: boolean): void;
  getPreferredDeviceFlow(): boolean | undefined;
  /**
   * @deprecated since v4.9.0 — use `setPreferredCredential()`/
   * `getPreferredCredential()` instead, which also support `'browser'`.
   * Kept working, unchanged, for external callers still typed against the
   * 3-value union: `getDefaultCredential()` defensively filters out
   * `'browser'` (returning `undefined` instead) so it can never hand back a
   * value outside its own declared type, even though it now shares storage
   * with the wider `preferredCredential`.
   */
  setDefaultCredential(defaultCredential: 'user' | 'svcacct' | 'amster'): void;
  /** @deprecated since v4.9.0 — use `getPreferredCredential()` instead. */
  getDefaultCredential(): 'user' | 'svcacct' | 'amster' | undefined;
  setTokenRefreshHandler(handler: TokenRefreshHandler | undefined): void;
  getTokenRefreshHandler(): TokenRefreshHandler | undefined;
  setRejectedCredentialHandler(
    handler: RejectedCredentialHandler | undefined
  ): void;
  getRejectedCredentialHandler(): RejectedCredentialHandler | undefined;
  setBrowserLoginClientId(clientId: string, ofHost?: boolean): void;
  getBrowserLoginClientId(): string;
  setBrowserLoginScope(scope: string, ofHost?: boolean): void;
  getBrowserLoginScope(): string;
  setAmBearerTokenAcceptanceProbed(probed: boolean): void;
  getAmBearerTokenAcceptanceProbed(): boolean | undefined;
  setRefreshToken(token: string): void;
  getRefreshToken(): string;
  setIdToken(token: string): void;
  getIdToken(): string;
  setNeedsReauthentication(needsReauthentication: boolean): void;
  getNeedsReauthentication(): boolean;
  setAmCredentialProvider(provider: AmCredentialProvider): void;
  getAmCredentialProvider(): AmCredentialProvider | undefined;
  /** Cached for the life of the session by `determineCallerTrustTier()` (`ops/CallerTrustTierOps.ts`). */
  setCallerTrustTier(tier: 'full-trust' | 'delegated'): void;
  getCallerTrustTier(): 'full-trust' | 'delegated' | undefined;
  /** Extension point letting a customer plug in their own privilege model for browser-login sessions — see `ops/CallerTrustTierOps.ts`. */
  setCallerTrustTierResolver(
    resolver: CallerTrustTierResolver | undefined
  ): void;
  getCallerTrustTierResolver(): CallerTrustTierResolver | undefined;
  setBearerTokenMeta(token: AccessTokenMetaType): void;
  getBearerToken(): string;
  getBearerTokenMeta(): AccessTokenMetaType;
  /**
   * Which credential type is currently active for this session — set once,
   * wherever `getTokens()`'s non-interactive branches (or a browser login)
   * actually activate a credential. Used by `ops/PrivilegeEscalationOps.ts`
   * to know where on the escalation ladder the current session sits.
   */
  setActiveCredentialSource(source: CredentialType): void;
  getActiveCredentialSource(): CredentialType | undefined;
  /**
   * Extension point letting `api/BaseApi.ts` trigger a credential-privilege
   * escalation without importing `ops/AuthenticateOps.ts` directly (would be
   * circular — `AuthenticateOps.ts` already depends on `BaseApi.ts`
   * transitively). Installed once by `getTokens()` after the initial
   * credential activates; called by `attachCredentialInterceptor()` when a
   * pre-flight scope check fails. Resolves `true` if a higher-tier
   * credential was found and activated (the failed request should be
   * retried), `false` if there is nothing left to escalate to. It takes the
   * error of the failed check, so that it can say why no other credential was
   * used.
   */
  setPrivilegeEscalationHandler(
    handler: ((error?: Error) => Promise<boolean>) | undefined
  ): void;
  getPrivilegeEscalationHandler():
    ((error?: Error) => Promise<boolean>) | undefined;
  setPfBearerTokenMeta(token: AccessTokenMetaType): void;
  getPfBearerToken(): string;
  getPfBearerTokenMeta(): AccessTokenMetaType;
  setLogApiKey(key: string): void;
  getLogApiKey(): string;
  setLogApiSecret(secret: string): void;
  getLogApiSecret(): string;
  /**
   * @experimental The environment ID of a PingOne platform connection (the Protect, Verify and Authorize services
   * reached through a PingOne worker application) — a different "PingOne" from the existing Cloud-hosted AM tenant
   * deployment type, which has its own, unrelated handling. May change or be removed without notice; see
   * [core 0019](../../decisions/core/0019-experimental-features-are-not-bound-by-compatibility-records.md).
   */
  setPingOneEnvironmentId(environmentId: string): void;
  /**
   * @experimental The environment ID of the PingOne platform connection, see `setPingOneEnvironmentId`.
   */
  getPingOneEnvironmentId(): string;
  /** @experimental The region of the PingOne platform connection (for example `NA`, `EU`, `CA`, `AP`). */
  setPingOneRegion(region: string): void;
  /** @experimental The region of the PingOne platform connection, see `setPingOneRegion`. */
  getPingOneRegion(): string;
  /** @experimental The client ID of the PingOne worker application that authenticates the platform connection. */
  setPingOneClientId(clientId: string): void;
  /** @experimental The client ID of the PingOne worker application, see `setPingOneClientId`. */
  getPingOneClientId(): string;
  /**
   * @experimental The client secret of the PingOne worker application. Stored encrypted in a connection profile,
   * like the other credentials (`password`, `svcacctJwk`, `logApiSecret`, `amsterPrivateKey`) — see
   * `ConnectionProfileOps.ts`.
   */
  setPingOneClientSecret(secret: string): void;
  /**
   * @experimental The client secret of the PingOne worker application, see `setPingOneClientSecret`.
   */
  getPingOneClientSecret(): string;
  setAmVersion(version: string): void;
  getAmVersion(): string;
  setIdmVersion(version: string): void;
  getIdmVersion(): string;
  setFrodoVersion(version: string): void;
  getFrodoVersion(): string;
  setConnectionProfilesPath(path: string): void;
  getConnectionProfilesPath(): string;
  setUseTokenCache(useTokenCache: boolean): void;
  getUseTokenCache(): boolean;
  setTokenCachePath(path: string): void;
  getTokenCachePath(): string;
  /**
   * Turn the cache of the application template catalog on or off. While it is
   * on, `app.template.readCatalog` (and the functions that read the catalog)
   * keep the catalog they download from the public source in a directory
   * (`setTemplateCatalogCachePath`), do not ask the source again while the
   * kept copy is fresh, ask it with the validators of the kept copy when it is
   * not, and read the kept copy when air-gapped mode is on. A catalog the
   * caller hands over and a URL the caller names are never kept. Off by default
   * and not read from the environment, a profile or a file: the caller decides.
   * @param {boolean} useTemplateCatalogCache true to turn the cache on
   */
  setUseTemplateCatalogCache(useTemplateCatalogCache: boolean): void;
  /**
   * Whether the cache of the application template catalog is on.
   * @returns {boolean} true if `setUseTemplateCatalogCache(true)` was called
   */
  getUseTemplateCatalogCache(): boolean;
  /**
   * Set the directory of the cache of the application template catalog. When it
   * is not set, the library uses the folder `AppTemplates` in the Frodo home
   * directory (`~/.frodo/AppTemplates`), the way the token cache finds its
   * file.
   * @param {string} path directory of the cache
   */
  setTemplateCatalogCachePath(path: string): void;
  /**
   * Get the directory that was set for the cache of the application template
   * catalog.
   * @returns {string} the directory that was set, or undefined if none was (the library then uses `~/.frodo/AppTemplates`)
   */
  getTemplateCatalogCachePath(): string;
  setMasterKeyPath(path: string): void;
  getMasterKeyPath(): string;
  setOutputFile(file: string): void;
  getOutputFile(): string;
  setDirectory(directory: string): void;
  setEnv(key: string, value: string): void;
  setEnvs(env: Record<string, string>, clear?: boolean): void;
  /**
   * Get the value that was set for a name (`setEnv`, `setEnvs`), which fills the placeholder `${NAME}`. Only a value that was set under that exact name counts: a name that is also a member of every object (`toString`, `constructor`) has no value until one is set.
   * @param {string} key the name
   * @returns {string | undefined} the value, or undefined if none was set under that name (an empty string is a value)
   */
  getEnv(key: string): string | undefined;
  getEnvs(): Record<string, string>;
  getDirectory(): string;
  setForceUpdate(forceUpdate: boolean): void;
  getForceUpdate(): boolean;
  setAutoRefreshTimer(timer: NodeJS.Timeout): void;
  getAutoRefreshTimer(): NodeJS.Timeout;
  setCurlirizeHandler(handler: (message: string) => void): void;
  getCurlirizeHandler(): (message: string) => void;
  /**
   * Print the curl command of every REST call the library makes (the handler
   * set with `setCurlirizeHandler` receives it). Off by default.
   *
   * By default the command shows the name of every header that carries a
   * credential and replaces its value with a placeholder
   * (`-H "Authorization:Bearer <redacted>"`, `-H "Cookie:iPlanetDirectoryPro=<redacted>"`),
   * and does the same for the password, token and secret values of a request
   * body and of its URL, and for a key set (`jwkSet`, `jwks`) that holds private
   * or secret key material. The answer of a failed request is printed with the
   * same masking. The header overrides (`setAuthenticationHeaderOverrides`,
   * `setConfigurationHeaderOverrides`) are all masked. To see the real values,
   * call `setCurlirizeSecrets(true)`.
   * @param {boolean} curlirize true to print the curl commands
   */
  setCurlirize(curlirize: boolean): void;
  /**
   * Whether the curl commands are printed.
   * @returns {boolean} true if `setCurlirize(true)` was called
   */
  getCurlirize(): boolean;
  /**
   * Show the real credentials in the curl commands (see `setCurlirize`), so that
   * a command can be copied and run. Off by default and never persisted: the
   * state does not read it from the environment, a connection profile or a
   * file, so a caller has to ask for it every time. The first time a command
   * with a credential is printed, the print handler also gets one warning (type
   * `warn`) that the output contains valid credentials.
   * @param {boolean} curlirizeSecrets true to print real credentials
   */
  setCurlirizeSecrets(curlirizeSecrets: boolean): void;
  /**
   * Whether the curl commands show the real credentials.
   * @returns {boolean} true if `setCurlirizeSecrets(true)` was called
   */
  getCurlirizeSecrets(): boolean;
  setCreateProgressHandler(
    handler: (
      type: ProgressIndicatorType,
      total?: number,
      message?: string
    ) => string
  ): void;
  getCreateProgressHandler(): (
    type: ProgressIndicatorType,
    total?: number,
    message?: string
  ) => string;
  setUpdateProgressHandler(
    handler: (id: string, message: string) => void
  ): void;
  getUpdateProgressHandler(): (id: string, message: string) => void;
  setStopProgressHandler(
    handler: (
      id: string,
      message: string,
      status?: ProgressIndicatorStatusType
    ) => void
  ): void;
  getStopProgressHandler(): (
    id: string,
    message: string,
    status?: ProgressIndicatorStatusType
  ) => void;
  setPrintHandler(
    handler: (
      message: string | object,
      type?: string,
      newline?: boolean
    ) => void
  ): void;
  getPrintHandler(): (
    message: string | object,
    type?: string,
    newline?: boolean
  ) => void;
  setErrorHandler(handler: (error: Error, message?: string) => void): void;
  getErrorHandler(): (error: Error, message?: string) => void;
  setVerboseHandler(handler: (message: string | object) => void): void;
  getVerboseHandler(): (message: string | object) => void;
  setVerbose(verbose: boolean): void;
  getVerbose(): boolean;
  setDebugHandler(handler: (message: string | object) => void): void;
  getDebugHandler(): (message: string | object) => void;
  setDebug(debug: boolean): void;
  getDebug(): boolean;
  setColorTheme(theme: 'dark' | 'light'): void;
  getColorTheme(): 'dark' | 'light' | undefined;
  getAxiosRetryConfig(): IAxiosRetryConfig;
  setAxiosRetryConfig(axiosRetryConfig: IAxiosRetryConfig): void;
  setAxiosRetryStrategy(strategy: RetryStrategy): void;
  /**
   * Reset the state to default values. The environment values (`setEnv`, `setEnvs`) are removed.
   */
  reset(): void;

  // Deprecated

  /**
   * @deprecated since v0.17.0 use `setHost(host: string)` instead
   */
  setTenant(tenant: string): void;
  /**
   * @deprecated since v0.17.0 use `getHost` instead
   */
  getTenant(): string;
};

/**
 * Merge the overrides that an environment variable gives into a copy of the
 * map that a state holds. `mergeDeep` writes into its first argument, and the
 * map of a state can be the default object that other states start from, or the
 * object that a caller passed to the setter, so a getter never hands it the
 * map itself. A state without a map (`undefined`) still answers without one.
 * @param {Record<string, string>} map the map that the state holds
 * @param {string} fromEnvironment the value of the environment variable, a JSON object, or undefined
 * @returns {Record<string, string>} a new map with the values of the variable merged over the map
 */
function mergeEnvironmentOverrides(
  map: Record<string, string>,
  fromEnvironment: string | undefined
): Record<string, string> {
  return mergeDeep(
    map && cloneDeep(map),
    fromEnvironment ? JSON.parse(fromEnvironment) : {}
  );
}

/**
 * The settings that a saved connection profile, or a login, can give for one host: how to reach it and how to sign in
 * to it.
 */
export type HostSetting =
  | 'idmHost'
  | 'allowInsecureConnection'
  | 'adminClientId'
  | 'adminClientRedirectUri'
  | 'authenticationService'
  | 'authMode'
  | 'browserLoginClientId'
  | 'browserLoginScope'
  | 'preferredDeviceFlow'
  | 'defaultCredential';

// the key of FRODO_AMSTER_PRIVATE_KEY as it was last converted, so that the same key is converted only once
let convertedAmsterKey: { key: string; passphrase: string; pem: string };

function amsterPrivateKeyOfVariable(): string {
  const key = process.env.FRODO_AMSTER_PRIVATE_KEY;
  const passphrase = process.env.FRODO_AMSTER_PASSPHRASE || undefined;
  if (
    convertedAmsterKey?.key !== key ||
    convertedAmsterKey.passphrase !== passphrase
  ) {
    convertedAmsterKey = {
      key,
      passphrase,
      pem: convertPrivateKeyToPem({ key, passphrase }),
    };
  }
  return convertedAmsterKey.pem;
}

export default (initialState: StateInterface): State => {
  const state: StateInterface = {
    ...globalState,
    ...initialState,
    // The map of environment values belongs to the state: `setEnv` and
    // `setEnvs` write into it, so it is never the object another state holds or
    // the object the caller passed in.
    env: { ...initialState?.env },
  };
  // The requirement for post-quantum TLS is of the process, not of one state: a
  // configuration can ask for it, and no state holds a copy that could go stale.
  if (initialState?.requirePqc === true) setPqcRequired(true);
  delete state.requirePqc;
  // what one state took from the environment is not what a state made from its configuration took
  delete state.namesTakenFromProcessEnvironment;

  // What a saved profile or a login says about one host is not said about another one. The settings themselves hold
  // the values, and `settingsOfHost` notes which of them are of a host, and what a caller had set before. A state that
  // is made from the configuration of another one, with a value of its own for a setting, takes that value.
  function setting<K extends HostSetting>(
    name: K,
    host: string
  ): StateInterface[K] {
    return settingOfHost(state, name, host);
  }

  // A value that a caller sets counts for every host. The note is replaced and never changed: another state can hold it.
  function keepSetting<K extends HostSetting>(
    name: K,
    value: StateInterface[K],
    host: string,
    ofHost: boolean
  ): void {
    let kept = state.settingsOfHost;
    if (!ofHost) {
      state[name] = value;
      if (kept) {
        const values = { ...kept.values };
        const before = { ...kept.before };
        delete values[name];
        delete before[name];
        state.settingsOfHost = { host: kept.host, values, before };
      }
      return;
    }
    // the first setting of another host: those of the one before are taken back
    if (kept && kept.host !== host) {
      for (const other of Object.keys(kept.values) as HostSetting[]) {
        if (state[other] === kept.values[other]) {
          Object.assign(state, { [other]: kept.before[other] });
        }
      }
      kept = undefined;
    }
    const before =
      kept && name in kept.values
        ? kept.before
        : { ...kept?.before, [name]: state[name] };
    state[name] = value;
    state.settingsOfHost = {
      host,
      values: { ...kept?.values, [name]: value },
      before,
    };
  }
  return {
    getState(): StateInterface {
      // Drop the auto-refresh timer: Node Timeouts are circular and make
      // cloneDeep/JSON.stringify throw after login (issue #910). Callers that
      // spread or serialize state for request context need a plain snapshot.
      const serializable = { ...state };
      delete serializable.autoRefreshTimer;
      return cloneDeep(serializable);
    },

    setHost(host: string) {
      // a status of Identity Governance that no host is noted for belongs to the host that the state had, or to this first one
      if (state.isIGA !== undefined && state.isIGAHost === undefined) {
        state.isIGAHost = this.getHost() ?? host;
      }
      state.host = host;
    },
    getHost() {
      return state.host || process.env.FRODO_HOST;
    },
    setIdmHost(host: string, ofHost = false) {
      keepSetting('idmHost', host, this.getHost(), ofHost);
    },
    getIdmHost() {
      return setting('idmHost', this.getHost()) || process.env.FRODO_IDM_HOST;
    },

    setAlias(alias: string) {
      state.alias = alias;
    },
    getAlias() {
      return state.alias;
    },

    setUsername(username: string) {
      state.username = username;
    },
    getUsername() {
      return state.username || process.env.FRODO_USERNAME;
    },

    setPassword(password: string) {
      state.password = password;
    },
    getPassword() {
      return state.password || process.env.FRODO_PASSWORD;
    },

    setRealm(realm: string) {
      state.realm = realm;
    },
    getRealm() {
      return state.realm || process.env.FRODO_REALM;
    },

    setUseRealmPrefixOnManagedObjects(useRealmPrefixOnManagedObjects: boolean) {
      state.useRealmPrefixOnManagedObjects = useRealmPrefixOnManagedObjects;
    },
    getUseRealmPrefixOnManagedObjects() {
      return state.useRealmPrefixOnManagedObjects || false;
    },

    setDeploymentType(type: string, found = false) {
      state.deploymentType = type;
      state.deploymentTypeHost = found ? this.getHost() : undefined;
    },
    getDeploymentType() {
      // what was found for one host is not the type of another one
      return state.deploymentTypeHost === undefined ||
        state.deploymentTypeHost === this.getHost()
        ? state.deploymentType
        : undefined;
    },

    setIsIGA(isIGA: boolean) {
      state.isIGA = isIGA;
      state.isIGAHost = this.getHost();
    },
    getIsIGA(): boolean | undefined {
      if (this.getDeploymentType() !== Constants.CLOUD_DEPLOYMENT_TYPE_KEY)
        return false;
      if (process.env.FRODO_IGA === 'true') return true;
      if (process.env.FRODO_IGA === 'false') return false;
      // what was found out for one host says nothing about another one
      return state.isIGAHost === undefined || state.isIGAHost === this.getHost()
        ? state.isIGA
        : undefined;
    },

    setIsPingFed(isPingFed: boolean) {
      state.isPingFed = isPingFed;
    },
    getIsPingFed(): boolean | undefined {
      if (this.getDeploymentType() !== Constants.CLOUD_DEPLOYMENT_TYPE_KEY)
        return false;
      return process.env.FRODO_PINGFED === 'true'
        ? true
        : process.env.FRODO_PINGFED === 'false'
          ? false
          : state.isPingFed;
    },

    setAdminClientId(clientId: string, ofHost = false) {
      keepSetting('adminClientId', clientId, this.getHost(), ofHost);
    },
    getAdminClientId() {
      return (
        setting('adminClientId', this.getHost()) ||
        process.env.FRODO_LOGIN_CLIENT_ID
      );
    },
    setAdminClientRedirectUri(redirectUri: string, ofHost = false) {
      keepSetting(
        'adminClientRedirectUri',
        redirectUri,
        this.getHost(),
        ofHost
      );
    },
    getAdminClientRedirectUri() {
      return (
        setting('adminClientRedirectUri', this.getHost()) ||
        process.env.FRODO_LOGIN_REDIRECT_URI
      );
    },

    setAllowInsecureConnection(
      allowInsecureConnection: boolean,
      ofHost = false
    ) {
      keepSetting(
        'allowInsecureConnection',
        allowInsecureConnection,
        this.getHost(),
        ofHost
      );
    },
    getAllowInsecureConnection() {
      return setting('allowInsecureConnection', this.getHost());
    },
    setRequirePqc(requirePqc: boolean) {
      setPqcRequired(requirePqc);
    },
    getRequirePqc() {
      return isPqcRequired();
    },
    setAirGapped(airGapped: boolean) {
      state.airGapped = airGapped;
    },
    getAirGapped() {
      return state.airGapped === true;
    },
    setAllowUnresolvedEsvPlaceholders(allow: boolean) {
      state.allowUnresolvedEsvPlaceholders = allow;
    },
    getAllowUnresolvedEsvPlaceholders() {
      return state.allowUnresolvedEsvPlaceholders === true;
    },
    setAllowLocalMasterKey(allow: boolean) {
      state.allowLocalMasterKey = allow;
    },
    getAllowLocalMasterKey() {
      return (
        Object.hasOwn(state, 'allowLocalMasterKey') &&
        state.allowLocalMasterKey === true
      );
    },
    setShowSecretsInToolResults(show: boolean) {
      state.showSecretsInToolResults = show;
    },
    getShowSecretsInToolResults() {
      return state.showSecretsInToolResults === true;
    },
    setDirectConfigurationControl(enabled: boolean) {
      state.directConfigurationControl = enabled;
    },
    getDirectConfigurationControl() {
      return state.directConfigurationControl === true;
    },
    setUseProcessEnvironmentForPlaceholders(use: boolean) {
      state.useProcessEnvironmentForPlaceholders = use;
    },
    getUseProcessEnvironmentForPlaceholders() {
      return state.useProcessEnvironmentForPlaceholders === true;
    },
    noteNameTakenFromProcessEnvironment(name: string) {
      state.namesTakenFromProcessEnvironment ??= new Set<string>();
      state.namesTakenFromProcessEnvironment.add(name);
    },
    getNamesTakenFromProcessEnvironment() {
      return [...(state.namesTakenFromProcessEnvironment ?? [])].sort();
    },
    clearNamesTakenFromProcessEnvironment() {
      state.namesTakenFromProcessEnvironment = undefined;
    },
    setAllowUserLoginEscalation(allow: boolean) {
      state.allowUserLoginEscalation = allow;
    },
    getAllowUserLoginEscalation() {
      return state.allowUserLoginEscalation !== false;
    },

    setCookieName(name: string) {
      state.cookieName = name;
    },
    getCookieName() {
      return state.cookieName;
    },
    setUserSessionTokenMeta(token: UserSessionMetaType): void {
      state.userSessionToken = token;
    },
    getCookieValue() {
      return state.userSessionToken?.tokenId;
    },
    getUserSessionTokenMeta(): UserSessionMetaType {
      return state.userSessionToken;
    },

    setAuthenticationHeaderOverrides(
      overrides: Record<string, string>,
      ofProfile = false
    ) {
      if (ofProfile) {
        state.authenticationHeaderOverridesOfProfile = {
          host: this.getHost(),
          overrides,
        };
      } else {
        state.authenticationHeaderOverrides = overrides;
        state.authenticationHeaderOverridesOfProfile = undefined;
      }
    },
    getAuthenticationHeaderOverrides() {
      return mergeEnvironmentOverrides(
        heldHeaderOverrides(
          state.authenticationHeaderOverrides,
          state.authenticationHeaderOverridesOfProfile,
          this.getHost()
        ),
        process.env.FRODO_AUTHENTICATION_HEADER_OVERRIDES
      );
    },
    setAuthenticationService(service: string, ofHost = false) {
      keepSetting('authenticationService', service, this.getHost(), ofHost);
    },
    getAuthenticationService() {
      return (
        setting('authenticationService', this.getHost()) ||
        process.env.FRODO_AUTHENTICATION_SERVICE
      );
    },

    setConfigurationHeaderOverrides(
      overrides: Record<string, string>,
      ofProfile = false
    ) {
      if (ofProfile) {
        state.configurationHeaderOverridesOfProfile = {
          host: this.getHost(),
          overrides,
        };
      } else {
        state.configurationHeaderOverrides = overrides;
        state.configurationHeaderOverridesOfProfile = undefined;
      }
    },
    getConfigurationHeaderOverrides() {
      return mergeEnvironmentOverrides(
        heldHeaderOverrides(
          state.configurationHeaderOverrides,
          state.configurationHeaderOverridesOfProfile,
          this.getHost()
        ),
        process.env.FRODO_CONFIGURATION_HEADER_OVERRIDES
      );
    },

    setServiceAccountId(uuid: string) {
      state.serviceAccountId = uuid;
    },
    getServiceAccountId(): string {
      return state.serviceAccountId || process.env.FRODO_SA_ID;
    },
    setServiceAccountJwk(jwk: JwkPrivate) {
      // no key, or an empty object, is none: a copy of it would count as a key, hide the one of the environment and be
      // saved into a connection profile
      state.serviceAccountJwk =
        jwk && Object.keys(jwk).length ? { ...jwk } : undefined;
    },
    getServiceAccountJwk(): JwkPrivate {
      return (
        state.serviceAccountJwk ||
        (process.env.FRODO_SA_JWK
          ? JSON.parse(process.env.FRODO_SA_JWK)
          : undefined)
      );
    },
    setServiceAccountScope(scope: string): void {
      state.serviceAccountScope = scope;
    },
    getServiceAccountScope(): string {
      return state.serviceAccountScope;
    },
    setRenewServiceAccountScopes(renew: boolean): void {
      state.renewServiceAccountScopes = renew;
    },
    getRenewServiceAccountScopes(): boolean {
      return state.renewServiceAccountScopes === true;
    },

    setAmsterPrivateKey(key: string) {
      state.amsterPrivateKey = key;
    },
    getAmsterPrivateKey(): string {
      if (state.amsterPrivateKey) return state.amsterPrivateKey;
      // the key of the variable is not put into the state: a save would take it for one that the caller put there
      return process.env.FRODO_AMSTER_PRIVATE_KEY
        ? amsterPrivateKeyOfVariable()
        : undefined;
    },

    setUseBearerTokenForAmApis(useBearerTokenForAmApis: boolean) {
      state.useBearerTokenForAmApis = useBearerTokenForAmApis;
    },
    getUseBearerTokenForAmApis() {
      return state.useBearerTokenForAmApis;
    },
    setAuthMode(authMode: 'noninteractive' | 'interactive', ofHost = false) {
      keepSetting('authMode', authMode, this.getHost(), ofHost);
    },
    getAuthMode() {
      return (
        setting('authMode', this.getHost()) ??
        (process.env.FRODO_BROWSER_LOGIN === 'true'
          ? 'interactive'
          : 'noninteractive')
      );
    },
    setPreferredCredential(
      preferredCredential: CredentialType,
      ofHost = false
    ) {
      keepSetting(
        'defaultCredential',
        preferredCredential,
        this.getHost(),
        ofHost
      );
    },
    getPreferredCredential() {
      return setting('defaultCredential', this.getHost());
    },
    setPreferredDeviceFlow(preferredDeviceFlow: boolean, ofHost = false) {
      keepSetting(
        'preferredDeviceFlow',
        preferredDeviceFlow,
        this.getHost(),
        ofHost
      );
    },
    getPreferredDeviceFlow() {
      return setting('preferredDeviceFlow', this.getHost());
    },
    // Deprecated shims -- see the interface's own JSDoc. Share
    // `state.defaultCredential`'s storage with setPreferredCredential/
    // getPreferredCredential above; the getter defensively hides 'browser'
    // so it can never hand an old, narrower-typed caller a value outside
    // its own declared union.
    setDefaultCredential(defaultCredential: 'user' | 'svcacct' | 'amster') {
      keepSetting(
        'defaultCredential',
        defaultCredential,
        this.getHost(),
        false
      );
    },
    getDefaultCredential() {
      const credential = this.getPreferredCredential();
      return credential === 'browser' ? undefined : credential;
    },
    setTokenRefreshHandler(handler: TokenRefreshHandler | undefined) {
      // De-duplicated here, structurally, rather than trusting every caller
      // to wrap their own handler: several API calls can discover a stale
      // token at once (see api/BaseApi.ts's request interceptors), and only
      // one actual refresh should ever run, with every caller awaiting that
      // same result.
      state.tokenRefreshHandler = handler ? dedupeAsync(handler) : undefined;
    },
    getTokenRefreshHandler() {
      return state.tokenRefreshHandler;
    },
    setRejectedCredentialHandler(
      handler: RejectedCredentialHandler | undefined
    ) {
      state.rejectedCredentialHandler = handler;
    },
    getRejectedCredentialHandler() {
      return state.rejectedCredentialHandler;
    },
    setBrowserLoginClientId(clientId: string, ofHost = false) {
      keepSetting('browserLoginClientId', clientId, this.getHost(), ofHost);
    },
    getBrowserLoginClientId() {
      return setting('browserLoginClientId', this.getHost());
    },
    setBrowserLoginScope(scope: string, ofHost = false) {
      keepSetting('browserLoginScope', scope, this.getHost(), ofHost);
    },
    getBrowserLoginScope() {
      return setting('browserLoginScope', this.getHost());
    },
    setAmBearerTokenAcceptanceProbed(probed: boolean) {
      state.amBearerTokenAcceptanceProbed = probed;
    },
    getAmBearerTokenAcceptanceProbed() {
      return state.amBearerTokenAcceptanceProbed;
    },
    setRefreshToken(token: string) {
      state.refreshToken = token;
    },
    getRefreshToken() {
      return state.refreshToken;
    },
    setIdToken(token: string) {
      state.idToken = token;
    },
    getIdToken() {
      return state.idToken;
    },
    setNeedsReauthentication(needsReauthentication: boolean) {
      state.needsReauthentication = needsReauthentication;
    },
    getNeedsReauthentication() {
      return state.needsReauthentication ?? false;
    },
    setAmCredentialProvider(provider: AmCredentialProvider) {
      state.amCredentialProvider = provider;
    },
    getAmCredentialProvider() {
      return state.amCredentialProvider;
    },
    setCallerTrustTier(tier: 'full-trust' | 'delegated') {
      state.callerTrustTier = tier;
    },
    getCallerTrustTier() {
      return state.callerTrustTier;
    },
    setCallerTrustTierResolver(resolver: CallerTrustTierResolver | undefined) {
      state.callerTrustTierResolver = resolver;
    },
    getCallerTrustTierResolver() {
      return state.callerTrustTierResolver;
    },
    setBearerTokenMeta(token: AccessTokenMetaType) {
      state.bearerToken = token;
    },
    getBearerToken(): string {
      return state.bearerToken?.access_token;
    },
    getBearerTokenMeta(): AccessTokenMetaType {
      return state.bearerToken;
    },
    setActiveCredentialSource(source: CredentialType) {
      state.activeCredentialSource = source;
    },
    getActiveCredentialSource() {
      return state.activeCredentialSource;
    },
    setPrivilegeEscalationHandler(
      handler: ((error?: Error) => Promise<boolean>) | undefined
    ) {
      state.privilegeEscalationHandler = handler;
    },
    getPrivilegeEscalationHandler() {
      return state.privilegeEscalationHandler;
    },
    setPfBearerTokenMeta(token: AccessTokenMetaType) {
      state.pfBearerToken = token;
    },
    getPfBearerToken(): string {
      return state.pfBearerToken?.access_token;
    },
    getPfBearerTokenMeta(): AccessTokenMetaType {
      return state.pfBearerToken;
    },

    setLogApiKey(key: string) {
      state.logApiKey = key;
    },
    getLogApiKey() {
      return state.logApiKey || process.env.FRODO_LOG_KEY;
    },
    setLogApiSecret(secret: string) {
      state.logApiSecret = secret;
    },
    getLogApiSecret() {
      return state.logApiSecret || process.env.FRODO_LOG_SECRET;
    },

    setPingOneEnvironmentId(environmentId: string) {
      state.pingOneEnvironmentId = environmentId;
    },
    getPingOneEnvironmentId() {
      return state.pingOneEnvironmentId || process.env.FRODO_PINGONE_ENV_ID;
    },
    setPingOneRegion(region: string) {
      state.pingOneRegion = region;
    },
    getPingOneRegion() {
      return state.pingOneRegion || process.env.FRODO_PINGONE_REGION;
    },
    setPingOneClientId(clientId: string) {
      state.pingOneClientId = clientId;
    },
    getPingOneClientId() {
      return state.pingOneClientId || process.env.FRODO_PINGONE_CLIENT_ID;
    },
    setPingOneClientSecret(secret: string) {
      state.pingOneClientSecret = secret;
    },
    getPingOneClientSecret() {
      return (
        state.pingOneClientSecret || process.env.FRODO_PINGONE_CLIENT_SECRET
      );
    },

    setAmVersion(version: string) {
      state.amVersion = version;
    },
    getAmVersion() {
      return state.amVersion;
    },

    setIdmVersion(version: string) {
      state.idmVersion = version;
    },
    getIdmVersion() {
      return state.idmVersion;
    },

    setFrodoVersion(version: string) {
      state.frodoVersion = version;
    },
    getFrodoVersion() {
      return state.frodoVersion || getPackageVersion();
    },

    setConnectionProfilesPath(path: string) {
      state.connectionProfilesPath = path;
    },
    getConnectionProfilesPath() {
      return state.connectionProfilesPath;
    },

    setUseTokenCache(useTokenCache: boolean) {
      state.useTokenCache = useTokenCache;
    },
    getUseTokenCache() {
      return process.env.FRODO_NO_CACHE ? false : state.useTokenCache;
    },
    setUseTemplateCatalogCache(useTemplateCatalogCache: boolean) {
      state.useTemplateCatalogCache = useTemplateCatalogCache;
    },
    getUseTemplateCatalogCache() {
      return state.useTemplateCatalogCache === true;
    },
    setTemplateCatalogCachePath(path: string) {
      state.templateCatalogCachePath = path;
    },
    getTemplateCatalogCachePath() {
      return state.templateCatalogCachePath;
    },

    setTokenCachePath(path: string) {
      state.tokenCachePath = path;
    },
    getTokenCachePath() {
      return state.tokenCachePath;
    },

    setMasterKeyPath(path: string) {
      state.masterKeyPath = path;
    },
    getMasterKeyPath() {
      return state.masterKeyPath;
    },

    setOutputFile(file: string) {
      state.outputFile = file;
    },
    getOutputFile() {
      return state.outputFile;
    },

    setDirectory(directory: string) {
      state.directory = directory;
    },
    getDirectory() {
      return state.directory;
    },
    setEnv(key: string, value: string) {
      state.env[key] = value;
    },
    setEnvs(env: Record<string, string>, clear: boolean = false) {
      state.env = mergeDeep(clear ? {} : state.env, env);
    },
    getEnv(key: string): string | undefined {
      // an own value only: `constructor`, `toString` and `__proto__` are names of values like any other, not members that every object has
      return Object.hasOwn(state.env, key) ? state.env[key] : undefined;
    },
    getEnvs() {
      return { ...state.env };
    },

    setForceUpdate(forceUpdate: boolean): void {
      state.forceUpdate = forceUpdate;
    },
    getForceUpdate(): boolean {
      return state.forceUpdate || false;
    },

    setAutoRefreshTimer(timer: NodeJS.Timeout): void {
      state.autoRefreshTimer = timer;
    },
    getAutoRefreshTimer(): NodeJS.Timeout {
      return state.autoRefreshTimer;
    },

    setCurlirizeHandler(handler: (message: string) => void) {
      state.curlirizeHandler = handler;
    },
    getCurlirizeHandler() {
      return state.curlirizeHandler;
    },
    setCurlirize(curlirize: boolean) {
      state.curlirize = curlirize;
    },
    getCurlirize(): boolean {
      return state.curlirize;
    },
    setCurlirizeSecrets(curlirizeSecrets: boolean) {
      state.curlirizeSecrets = curlirizeSecrets;
    },
    getCurlirizeSecrets(): boolean {
      return state.curlirizeSecrets === true;
    },

    setCreateProgressHandler(
      handler: (
        type: ProgressIndicatorType,
        total?: number,
        message?: string
      ) => string
    ) {
      state.createProgressHandler = handler;
    },
    getCreateProgressHandler() {
      return state.createProgressHandler;
    },
    setUpdateProgressHandler(handler: (id: string, message: string) => void) {
      state.updateProgressHandler = handler;
    },
    getUpdateProgressHandler() {
      return state.updateProgressHandler;
    },
    setStopProgressHandler(
      handler: (message: string, status?: string) => void
    ) {
      state.stopProgressHandler = handler;
    },
    getStopProgressHandler() {
      return state.stopProgressHandler;
    },

    // global state

    setPrintHandler(
      handler: (
        message: string | object,
        type?: string,
        newline?: boolean
      ) => void
    ) {
      globalState.printHandler = handler;
    },
    getPrintHandler() {
      return globalState.printHandler;
    },

    setErrorHandler(handler: (error: Error, message?: string) => void) {
      globalState.errorHandler = handler;
    },
    getErrorHandler() {
      return globalState.errorHandler;
    },

    setVerboseHandler(handler: (message: string | object) => void) {
      globalState.verboseHandler = handler;
    },
    getVerboseHandler() {
      return globalState.verboseHandler;
    },
    setVerbose(verbose: boolean) {
      globalState.verbose = verbose;
    },
    getVerbose(): boolean {
      return globalState.verbose;
    },

    setDebugHandler(handler: (message: string | object) => void) {
      globalState.debugHandler = handler;
    },
    getDebugHandler() {
      return globalState.debugHandler;
    },
    setDebug(debug: boolean) {
      globalState.debug = debug;
    },
    getDebug(): boolean {
      return globalState.debug || process.env.FRODO_DEBUG !== undefined;
    },
    setColorTheme(theme: 'dark' | 'light') {
      globalState.colorTheme = theme;
    },
    getColorTheme(): 'dark' | 'light' | undefined {
      return globalState.colorTheme;
    },
    getAxiosRetryConfig(): IAxiosRetryConfig {
      return globalState.axiosRetryConfig;
    },
    setAxiosRetryConfig(axiosRetryConfig: IAxiosRetryConfig) {
      globalState.axiosRetryConfig = axiosRetryConfig;
    },
    setAxiosRetryStrategy(strategy: RetryStrategy): void {
      let axiosRetryConfig;
      switch (strategy) {
        case Constants.RETRY_EVERYTHING_KEY:
          axiosRetryConfig = {
            retries: 3, // Number of retry attempts
            retryDelay: exponentialDelay, // Use exponential backoff for delay
            retryCondition: (error) => {
              // Retry on all errors except 429 Too Many Requests
              return error.response?.status !== 429;
            },
          };
          break;

        case Constants.RETRY_NETWORK_KEY:
          axiosRetryConfig = {
            retries: 3, // Number of retry attempts
            retryDelay: exponentialDelay, // Use exponential backoff for delay
            retryCondition: (error) => {
              // Custom condition: retry on network errors or specific status codes
              return isNetworkOrIdempotentRequestError(error);
            },
          };
          break;

        default:
          axiosRetryConfig = {
            retries: 0, // Number of retry attempts
            retryCondition: () => false,
          };
          break;
      }
      globalState.axiosRetryConfig = axiosRetryConfig;
    },
    reset(): void {
      for (const key of Object.keys(state)) {
        state[key] = globalState[key];
      }
      // an empty map of its own again, not a map that other states can reach
      state.env = {};
    },

    // Deprecated

    setTenant(tenant: string) {
      this.setHost(tenant);
    },
    getTenant() {
      return this.getHost();
    },
  };
};

export interface StateInterface {
  // connection settings
  host?: string;
  idmHost?: string;
  alias?: string;
  username?: string;
  password?: string;
  realm?: string;
  useRealmPrefixOnManagedObjects?: boolean;
  deploymentType?: string;
  /** the host that a detected or saved `deploymentType` belongs to; none for one that a caller set */
  deploymentTypeHost?: string;
  isIGA?: boolean;
  /** the host that `isIGA` belongs to; a state that moved to another host does not know its status */
  isIGAHost?: string;
  isPingFed?: boolean;
  adminClientId?: string;
  adminClientRedirectUri?: string;
  allowInsecureConnection?: boolean;
  // which settings a saved connection profile, or a login, gave for one host, and what was set before
  settingsOfHost?: {
    host: string;
    values: Partial<Pick<StateInterface, HostSetting>>;
    before: Partial<Pick<StateInterface, HostSetting>>;
  };
  // require post-quantum TLS (off by default, FRODO_REQUIRE_PQC requires it too); for the whole process, see setRequirePqc
  requirePqc?: boolean;
  airGapped?: boolean;
  // the names of the variables of the process whose values were taken, never a value (see getNamesTakenFromProcessEnvironment)
  namesTakenFromProcessEnvironment?: Set<string>;
  // false keeps a call that needs more rights from a login with a user name and password (see setAllowUserLoginEscalation)
  allowUserLoginEscalation?: boolean;
  // write script text or objects that name an ESV placeholder that does not resolve (off by default, never read from the environment)
  allowUnresolvedEsvPlaceholders?: boolean;
  // save the credentials of an upper environment with a local master key (off by default, never read from the environment)
  allowLocalMasterKey?: boolean;
  // show secrets in the results of MCP tools (off by default, never read from the environment)
  showSecretsInToolResults?: boolean;
  // send the header of a Direct Configuration Control session on requests to static configuration (off by default,
  // never read from the environment)
  directConfigurationControl?: boolean;
  // fill placeholders from the environment of the process (off by default)
  useProcessEnvironmentForPlaceholders?: boolean;
  // customize authentication
  authenticationHeaderOverrides?: Record<string, string>;
  // the headers of the saved connection profile that was loaded, of its host only
  authenticationHeaderOverridesOfProfile?: HeaderOverridesOfProfile;
  authenticationService?: string;
  // customize configuration headers
  configurationHeaderOverrides?: Record<string, string>;
  configurationHeaderOverridesOfProfile?: HeaderOverridesOfProfile;
  // cookie name
  cookieName?: string;
  userSessionToken?: UserSessionMetaType;
  // service account settings
  serviceAccountId?: string;
  serviceAccountJwk?: JwkPrivate;
  serviceAccountScope?: string;
  // see setRenewServiceAccountScopes: used up by the sign-in that renews
  renewServiceAccountScopes?: boolean;
  // Amster settings
  amsterPrivateKey?: string;
  // browser-login settings
  // authMode is frozen legacy-read-only going forward (see
  // ConnectionProfileOps.ts's saveConnectionProfile()) -- preferredCredential
  // (stored in defaultCredential, widened to include 'browser') is now the
  // canonical field; authMode is only ever consulted as a fallback for a
  // profile predating this change.
  authMode?: 'noninteractive' | 'interactive';
  defaultCredential?: CredentialType;
  preferredDeviceFlow?: boolean;
  activeCredentialSource?: CredentialType;
  privilegeEscalationHandler?: (error?: Error) => Promise<boolean>;
  tokenRefreshHandler?: TokenRefreshHandler;
  rejectedCredentialHandler?: RejectedCredentialHandler;
  amCredentialProvider?: AmCredentialProvider;
  browserLoginClientId?: string;
  browserLoginScope?: string;
  // cached result of a one-shot probe (Phase C/ForgeOps): does this tenant's
  // AM accept a bearer token for AM-domain calls at all, absent the
  // session-capture-script mechanism? undefined means "not probed yet".
  amBearerTokenAcceptanceProbed?: boolean;
  refreshToken?: string;
  idToken?: string;
  // set when a browser-login session's token has expired with no refresh
  // token to silently renew it — the caller must complete a fresh
  // interactive login; there is no unattended way to recover.
  needsReauthentication?: boolean;
  // cached result of determineCallerTrustTier() (mcp/ — see
  // ops/CallerTrustTierOps.ts), for the life of the session.
  callerTrustTier?: 'full-trust' | 'delegated';
  callerTrustTierResolver?: CallerTrustTierResolver;
  // bearer token settings
  useBearerTokenForAmApis?: boolean;
  bearerToken?: AccessTokenMetaType;
  pfBearerToken?: AccessTokenMetaType;
  // log api settings
  logApiKey?: string;
  logApiSecret?: string;
  // PingOne platform connection settings — the Protect/Verify/Authorize platform reached through a PingOne worker
  // application, not the existing Cloud-hosted AM tenant deployment type
  /** @experimental */
  pingOneEnvironmentId?: string;
  /** @experimental */
  pingOneRegion?: string;
  /** @experimental */
  pingOneClientId?: string;
  /** @experimental */
  pingOneClientSecret?: string;
  // versions
  amVersion?: string;
  idmVersion?: string;
  frodoVersion?: string;
  // miscellaneous settings
  connectionProfilesPath?: string;
  useTokenCache?: boolean;
  tokenCachePath?: string;
  useTemplateCatalogCache?: boolean;
  templateCatalogCachePath?: string;
  masterKeyPath?: string;
  outputFile?: string;
  directory?: string;
  forceUpdate?: boolean;
  autoRefreshTimer?: NodeJS.Timeout;
  env?: Record<string, string>;
  // output handler settings
  printHandler?: (
    message: string | object,
    type?: string,
    newline?: boolean
  ) => void;
  errorHandler?: (error: Error, message: string) => void;
  verboseHandler?: (message: string | object) => void;
  verbose?: boolean;
  debugHandler?: (message: string | object) => void;
  debug?: boolean;
  colorTheme?: 'dark' | 'light';
  curlirizeHandler?: (message: string) => void;
  curlirize?: boolean;
  curlirizeSecrets?: boolean;
  createProgressHandler?: (
    type: ProgressIndicatorType,
    total?: number,
    message?: string
  ) => string;
  updateProgressHandler?: (id: string, message: string) => void;
  stopProgressHandler?: (id: string, message: string, status?: string) => void;
  axiosRetryConfig?: IAxiosRetryConfig;
}

// The environment requires post-quantum TLS: apply it as soon as the library is
// loaded, so that a connection that is made before the first request of the
// library (a `fetch` of the program) is held to it too.
if (isPqcRequired()) applyPqcTlsDefaults(true);

const globalState: StateInterface = {
  authenticationHeaderOverrides: {},
  configurationHeaderOverrides: {},
  printHandler: (message: string | object) => {
    if (!message) return;
    if (typeof message === 'object') {
      console.dir(message, { depth: 3 });
    } else {
      console.log(message);
    }
  },
  errorHandler: (error: Error, message?: string) => {
    // No `State` instance is available this early (this object is the seed
    // every instance is created from), so the theme mode is resolved from
    // the shared `colorTheme` setting directly rather than through
    // `theme(state)` -- see ColorTheme.ts's `resolveThemeModeFromSetting`.
    const themeColors = themeForMode(
      resolveThemeModeFromSetting(globalState.colorTheme)
    );
    if (message) process.stderr.write('' + themeColors.error(message));
    switch (error.name) {
      case 'FrodoError':
        process.stderr.write(
          '' + themeColors.error((error as FrodoError).getCombinedMessage())
        );
        break;

      case 'AxiosError': {
        const code = error['code'];
        const status = error['response'] ? error['response'].status : null;
        // without the values of the request that the answer repeats and without secrets
        const answer = error['response']
          ? (printableAnswerOf(error) as Record<string, any>)
          : null;
        const message = answer ? answer.message : null;
        const detail = answer ? answer.detail : null;
        let errorMessage = 'Network error';
        errorMessage += code ? `\n  Code: ${code}` : '';
        errorMessage += status ? `\n  Status: ${status}` : '';
        errorMessage += message ? `\n  Message: ${message}` : '';
        errorMessage += detail ? `\n  Detail: ${detail}` : '';
        process.stderr.write(themeColors.error(errorMessage));
        break;
      }

      default:
        process.stderr.write(themeColors.error(error.message));
        break;
    }
  },
  verboseHandler: (message: string | object) => {
    if (!message) return;
    if (getVerbose()) {
      if (typeof message === 'object') {
        console.dir(message, { depth: 3 });
      } else {
        console.log(message);
      }
    }
  },
  debugHandler: () => undefined,
  curlirizeHandler: (message: string) => {
    if (!message) return;
    if (getDebug()) {
      console.log(message);
    }
  },
};

export const getVerbose = (): boolean => globalState.verbose;

export const getDebug = (): boolean =>
  globalState.debug || process.env.FRODO_DEBUG !== undefined;

/**
 * Derive a state from another state.
 *
 * @remarks
 *
 * The derived state answers with the methods in `own` and takes everything else
 * from `parent`, on every call. A token that the parent refreshes, or loses when
 * it logs out, is the token the derived state sees, and the parent is not changed
 * by what `own` does. Use it to give one set of operations a setting of its own,
 * for example the IDM host, while they share the login of the parent.
 *
 * Calling any other setter on the derived state sets it on the parent.
 *
 * @param {State} parent state to derive from
 * @param {Partial<State>} own methods the derived state answers itself
 * @returns {State} the derived state
 */
export function deriveState(parent: State, own: Partial<State>): State {
  return new Proxy(parent, {
    get(target, property, receiver) {
      if (Object.prototype.hasOwnProperty.call(own, property)) {
        return own[property as keyof State];
      }
      return Reflect.get(target, property, receiver);
    },
  });
}
