import Constants from '../shared/Constants';
import { State } from '../shared/State';
import {
  amSessionOf,
  describeFlow,
  describeSession,
  scopeSatisfies,
} from './AccessProfileOps';
import { FrodoError } from './FrodoError';

/**
 * Thrown by `assertHasRequiredScope()`/`resolveAvailableScope()` below —
 * both pre-flight checks reachable only through `api/BaseApi.ts`'s
 * `attachCredentialInterceptor()`, which distinguishes this from any other
 * failure to decide whether escalating to a higher-tier credential (see
 * `ops/PrivilegeEscalationOps.ts`) and retrying is worth attempting at all.
 * A plain `FrodoError` here would be indistinguishable from an unrelated
 * failure (a config error, a network error surfacing through the same
 * call path) that retrying with a different credential can't fix.
 */
export class InsufficientScopeError extends FrodoError {
  /**
   * The scopes that the refused operation needs and the session does not carry. Set by the two scope checks; a refusal
   * that is not about scopes (no Access Management session, no PingFederate token) leaves it unset.
   */
  missingScopes?: string[];
}

/**
 * Resolves the scope string to actually request for a module's declared
 * required scopes, given the current session's auth mode.
 *
 * @remarks
 * Every non-browser auth mode (password, service-account, Amster) already
 * holds a session cookie or a full-scope bearer token, so the module's
 * required scopes pass straight through unchanged — there is nothing to
 * narrow or gate. Cloud browser-login mode is the one case that matters: its
 * AM-domain calls go through an RFC 8693 exchange (see
 * `BrowserAuthenticateOps.ts`'s `exchangeTokenForScope`) via a Ping-owned
 * client (`AICMCPExchangeClient`) with a hard-coded scope allow-list
 * (`Constants.CLOUD_BROWSER_MODE_AVAILABLE_SCOPES`). A module whose required
 * scope falls outside that allow-list is structurally unreachable via cloud
 * browser-mode, so this throws a clear, actionable error rather than letting
 * the call fail later with an opaque 400/401 from AM.
 */
export function resolveAvailableScope({
  requiredScopes,
  state,
}: {
  requiredScopes: string[];
  state: State;
}): string {
  const isCloudBrowserMode =
    state.getAuthMode() === 'interactive' &&
    state.getDeploymentType() === Constants.CLOUD_DEPLOYMENT_TYPE_KEY;

  if (!isCloudBrowserMode) {
    return requiredScopes.join(' ');
  }

  const unavailable = requiredScopes.filter(
    (scope) => !Constants.CLOUD_BROWSER_MODE_AVAILABLE_SCOPES.includes(scope)
  );

  if (unavailable.length > 0) {
    const session = describeSession({ state });
    const refusal = new InsufficientScopeError(
      `This operation requires scope(s) [${unavailable.join(', ')}], which cloud browser-login mode cannot obtain.${
        session ? ` The current session is ${session}.` : ''
      } AICMCPExchangeClient (the client browser-mode exchanges AM-domain tokens through) only allows: ${Constants.CLOUD_BROWSER_MODE_AVAILABLE_SCOPES.join(', ')}. Use a non-browser auth mode for this operation, or wait for a widened/dedicated exchange client.`,
      null,
      'INSUFFICIENT_SCOPE'
    );
    refusal.missingScopes = unavailable;
    throw refusal;
  }

  return requiredScopes.join(' ');
}

/**
 * Local pre-flight gate: throws before a request goes out if the current
 * session's credential does not carry a scope an operation requires,
 * instead of letting AM/IDM reject the call over the wire.
 *
 * @remarks
 * This is called from exactly one place — `api/BaseApi.ts`'s per-request
 * credential resolvers — never from ops-layer code. Required scopes are
 * declared at the api layer (one value per api-layer function, since each
 * one maps 1:1 to a single HTTP verb+path, the same granularity AIC's own
 * scope enforcement operates at) and required (non-optional) on
 * `generateAmApi`/`generateIdmApi`/`generateEnvApi`/etc., so there is no
 * ops-layer call site that could forget to gate a new operation — omitting
 * `requiredScopes` anywhere in that chain is a compile error, not a silent
 * gap. See the `anchor-enforcement-at-wire-layer` design note for why this
 * replaced an earlier, ops-layer-anchored version of this same gate.
 *
 * OAuth2 scope-gated access control (the `fr:` namespace) is a PingOne
 * Advanced Identity Cloud concept, not a universal one — classic has no
 * such scope model at all, and it's unconfirmed whether ForgeOps's IDM
 * shares cloud's (see the `frodo-scopes-are-cloud-only` design note); this
 * check is a no-op for every deployment type except cloud. It's also a
 * no-op whenever the caller has no granted-scope value to check at all
 * (e.g. a plain AM session cookie, which carries no OAuth2 scope concept,
 * or no token yet because login hasn't completed) — callers pass `undefined`
 * for `grantedScope` in exactly those cases rather than this function
 * inferring it.
 */
export function assertHasRequiredScope({
  requiredScopes,
  grantedScope,
  state,
}: {
  requiredScopes: string[];
  grantedScope: string | undefined;
  state: State;
}): void {
  if (state.getDeploymentType() !== Constants.CLOUD_DEPLOYMENT_TYPE_KEY) {
    return;
  }

  if (!grantedScope) {
    return;
  }

  const granted = grantedScope.split(' ').filter(Boolean);
  const missing = requiredScopes.filter(
    (required) => !granted.some((g) => scopeSatisfies(g, required))
  );

  if (missing.length > 0) {
    const session = describeSession({ state });
    const refusal = new InsufficientScopeError(
      `This operation requires scope(s) [${missing.join(', ')}], which the current session's token does not carry (granted: [${
        granted.join(', ') || 'none'
      }]).${
        session ? ` The current session is ${session}.` : ''
      } Re-authenticate with a credential granted the required scope to continue.`,
      null,
      'INSUFFICIENT_SCOPE'
    );
    refusal.missingScopes = missing;
    throw refusal;
  }
}

/**
 * Local pre-flight gate for Access Management calls of a cloud session that reaches Access
 * Management through the token exchange: refuses the call before it is sent when the session is a
 * device authorization login whose access token carries no Access Management session.
 *
 * @remarks
 * Measured on Cloud development tenants (2026-11-14): Access Management refuses such a token
 * (`403 No session for request`, `401 Access Denied`), also after the token exchange. Only a session
 * that is known to be a device authorization login is refused: a token of an unknown kind goes to the
 * server, because the library does not guess about tenants it has not measured. The error is an
 * `InsufficientScopeError`, so the escalation ladder can retry with a service account.
 * @param {object} params parameters object
 * @param {State} params.state library state
 * @throws {InsufficientScopeError} when the session cannot reach Access Management
 */
export function assertAmSessionAvailable({ state }: { state: State }): void {
  if (state.getDeploymentType() !== Constants.CLOUD_DEPLOYMENT_TYPE_KEY) {
    return;
  }
  const meta = state.getBearerTokenMeta();
  if (meta?.login?.flow !== 'device') {
    return;
  }
  if (amSessionOf(meta.access_token) !== 'absent') {
    return;
  }
  throw new InsufficientScopeError(
    `This operation needs access to Access Management, which the current session cannot reach: the session was obtained by ${describeFlow('device')}, and its access token carries no Access Management session. A browser (authorization code) login or a service account has one.`,
    null,
    'NO_AM_SESSION'
  );
}

/**
 * Local pre-flight gate for PingFederate administration calls: refuses the call before it is sent
 * when the session is an interactive login (or an access token applied from elsewhere), which never
 * gets the separate PingFederate token that these calls need.
 *
 * @remarks
 * Measured on a Cloud development tenant (2026-11-14): without this gate the call went out without a
 * credential and the server answered a bare `401`. The error is an `InsufficientScopeError`, so the
 * escalation ladder can retry with a service account.
 * @param {object} params parameters object
 * @param {State} params.state library state
 * @throws {InsufficientScopeError} when the session cannot reach PingFederate administration
 */
export function assertPingFederateAvailable({ state }: { state: State }): void {
  if (state.getDeploymentType() !== Constants.CLOUD_DEPLOYMENT_TYPE_KEY) {
    return;
  }
  if (!state.getAmCredentialProvider() || state.getPfBearerToken()) {
    return;
  }
  const session = describeSession({ state });
  throw new InsufficientScopeError(
    `This operation requires scope(s) [${Constants.AVAILABLE_SCOPES.WSFedAdminScope}], which the current session's token does not carry (granted: [${
      scopesGranted(state).join(', ') || 'none'
    }]).${
      session ? ` The current session is ${session}.` : ''
    } PingFederate administration needs a token of its own, which an interactive login never gets.`,
    null,
    'INSUFFICIENT_SCOPE'
  );
}

function scopesGranted(state: State): string[] {
  return (state.getBearerTokenMeta()?.scope ?? '').split(' ').filter(Boolean);
}
