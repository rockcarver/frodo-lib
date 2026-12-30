import { GlossaryObjectType } from '../api/cloud/iga/IgaGlossaryApi';

export type Constants = {
  DEFAULT_REALM_KEY: string;
  CLASSIC_DEPLOYMENT_TYPE_KEY: string;
  CLOUD_DEPLOYMENT_TYPE_KEY: string;
  FORGEOPS_DEPLOYMENT_TYPE_KEY: string;
  DEPLOYMENT_TYPES: string[];
  DEPLOYMENT_TYPE_REALM_MAP: {
    classic: string;
    cloud: string;
    forgeops: string;
  };
  FRODO_METADATA_ID: string;
  FRODO_CONNECTION_PROFILES_PATH_KEY: string;
  FRODO_MASTER_KEY_PATH_KEY: string;
  FRODO_MASTER_KEY_KEY: string;
  FRODO_EXPORT_KEY_KEY: string;
  GLOSSARY_APPLICATION_OBJECT_TYPE: GlossaryObjectType;
  GLOSSARY_ENTITLEMENT_OBJECT_TYPE: GlossaryObjectType;
  GLOSSARY_ROLE_OBJECT_TYPE: GlossaryObjectType;
  AVAILABLE_SCOPES: Record<string, string>;
  CLOUD_BROWSER_MODE_AVAILABLE_SCOPES: string[];
  CLOUD_INTERACTIVE_CLIENT_SCOPES: string[];
  CLOUD_INTERACTIVE_MEASURED_ON: string;
  TOKEN_FRESHNESS_BUFFER_MS: number;
  CREDENTIAL_RENEWAL_MIN_INTERVAL_MS: number;
  RETRY_NOTHING_KEY: string;
  RETRY_EVERYTHING_KEY: string;
  RETRY_NETWORK_KEY: string;
  RETRY_STRATEGIES: string[];
};
const DEFAULT_REALM_KEY = '__default__realm__';
const CLASSIC_DEPLOYMENT_TYPE_KEY = 'classic';
const CLOUD_DEPLOYMENT_TYPE_KEY = 'cloud';
const FORGEOPS_DEPLOYMENT_TYPE_KEY = 'forgeops';
const DEPLOYMENT_TYPES = [
  CLASSIC_DEPLOYMENT_TYPE_KEY,
  CLOUD_DEPLOYMENT_TYPE_KEY,
  FORGEOPS_DEPLOYMENT_TYPE_KEY,
];
const DEPLOYMENT_TYPE_REALM_MAP = {
  [CLASSIC_DEPLOYMENT_TYPE_KEY]: '/',
  [CLOUD_DEPLOYMENT_TYPE_KEY]: 'alpha',
  [FORGEOPS_DEPLOYMENT_TYPE_KEY]: '/',
};
const DEFAULT_AMSTER_SERVICE = 'amsterService';
const DEFAULT_CLASSIC_USERNAME = 'amadmin';
const FRODO_METADATA_ID = 'frodo';
const FRODO_CONNECTION_PROFILES_PATH_KEY = 'FRODO_CONNECTION_PROFILES_PATH';
const FRODO_MASTER_KEY_PATH_KEY = 'FRODO_MASTER_KEY_PATH';
const FRODO_MASTER_KEY_KEY = 'FRODO_MASTER_KEY';
const FRODO_EXPORT_KEY_KEY = 'FRODO_EXPORT_KEY';
const FRODO_TOKEN_CACHE_PATH_KEY = 'FRODO_TOKEN_CACHE_PATH';
const GLOSSARY_APPLICATION_OBJECT_TYPE: GlossaryObjectType =
  '/openidm/managed/application';
const GLOSSARY_ENTITLEMENT_OBJECT_TYPE: GlossaryObjectType =
  '/openidm/managed/assignment';
const GLOSSARY_ROLE_OBJECT_TYPE: GlossaryObjectType = '/openidm/managed/role';
const AVAILABLE_SCOPES = {
  // AMIntrospectRealmTokenScope lets you introspect scopes _from the same realm_, there is a separate scope to introspect tokens from _all_ realms
  AMIntrospectRealmTokenScope: 'am-introspect-all-tokens',

  // Special AM scopes (used by resource servers)
  AMIntrospectAllTokens: 'am-introspect-all-tokens',
  AMIntrospectAllTokensAnyRealm: 'am-introspect-all-tokens-any-realm',

  OpenIdScope: 'openid',
  ProfileScope: 'profile',

  AmFullScope: 'fr:am:*', //                                                All Access Management APIs

  AutoAccessFullScope: 'fr:autoaccess:*', //                                All Auto Access APIs

  AnalyticsFullScope: 'fr:idc:analytics:*', //                              All Analytics APIs

  DirectConfigurationSessionFullScope: 'fr:idc:direct-configuration:session:*', // All Direct Configuration Session APIs
  DirectConfigurationSessionReadScope:
    'fr:idc:direct-configuration:session:read', // Read Direct Configuration Session state

  CertificateFullScope: 'fr:idc:certificate:*', //                          All TLS certificate APIs

  CertificateReadScope: 'fr:idc:certificate:read', //                       Read TLS certificates

  ContentSecurityPolicyFullScope: 'fr:idc:content-security-policy:*', //    All content security policy APIs
  ContentSecurityPolicyReadScope: 'fr:idc:content-security-policy:read', // Read content security policy

  CookieDomainsFullScope: 'fr:idc:cookie-domain:*', //                      All cookie domain APIs
  CookieDomainsReadScope: 'fr:idc:cookie-domain:read', //                   Read cookie domain APIs

  CustomDomainFullScope: 'fr:idc:custom-domain:*', //                       All custom domain APIs
  CustomDomainReadScope: 'fr:idc:custom-domain:read', //                    Read custom domain configuration

  DatasetDeletionFullScope: 'fr:idc:dataset:*', //                          All dataset deletion APIs
  DatasetDeletionReadScope: 'fr:idc:dataset:read', //                       Read dataset deletion configuration

  ESVFullScope: 'fr:idc:esv:*', //                                          All ESV APIs
  ESVReadScope: 'fr:idc:esv:read', //                                       Read ESVs, excluding values of secrets
  ESVUpdateScope: 'fr:idc:esv:update', //                                   Create, modify, and delete ESVs
  ESVRestartScope: 'fr:idc:esv:restart', //                                 Restart workloads that consume ESVs

  FeatureFullScope: 'fr:idc:feature:*', //                                  All features APIs
  FeatureReadScope: 'fr:idc:feature:read', //                               Read features

  GatewayFullScope: 'fr:idc:gateway:*', //                                  All gateway configuration APIs
  GatewayReadScope: 'fr:idc:gateway:read', //                               Read gateway configuration

  AdminFederationFullScope: 'fr:idc:federation:*', //                       Create, modify, and delete Admin Federation configuration
  AdminFederationReadScope: 'fr:idc:federation:read', //                    Read Admin Federation configuration

  MTLSFullScope: 'fr:idc:mtls:*', //                                        All mTLS APIs

  PromotionScope: 'fr:idc:promotion:*', //                                  All configuration promotion APIs
  PromotionReadScope: 'fr:idc:promotion:read', //                           Read configuration promotion configuration

  ProxyConnectFullScope: 'fr:idc:proxy-connect:*', //                       All Proxy Connect APIs
  ProxyConnectReadScope: 'fr:idc:proxy-connect:read', //                    Read Proxy Connect configuration
  ProxyConnectWriteScope: 'fr:idc:proxy-connect:write', //                  Create and update Proxy Connect configuration

  ReleaseFullScope: 'fr:idc:release:*', //                                  All product release APIs
  ReleaseReadScope: 'fr:idc:release:read', //                               Read product release information

  // `fr:idc:telemetry:*` confirmed as a real, grantable tenant scope
  // (2026-09-21, granted directly via the AIC admin console and verified to
  // unlock telemetry write/push operations that `:read` alone doesn't cover)
  // — the earlier note here (2026-09-06) predates that confirmation and was
  // wrong to assume no wildcard scope existed.
  TelemetryFullScope: 'fr:idc:telemetry:*', //                              All telemetry APIs
  TelemetryReadScope: 'fr:idc:telemetry:read', //                           Read telemetry data

  SSOCookieFullScope: 'fr:idc:sso-cookie:*', //                             All SSO cookie APIs
  SSOCookieReadScope: 'fr:idc:sso-cookie:read', //                          Read SSO cookie configuration

  MonitoringFullScope: 'fr:idc:monitoring:*', //                            All monitoring APIs (accepted by the built-in interactive client and its exchange client; no API module of the library requires it yet)

  WSFedAdminScope: 'fr:idc:ws:admin', //                                    All PingFederate APIs

  IdmFullScope: 'fr:idm:*', //                                              All Identity Management APIs

  IGAFullScope: 'fr:iga:*', //                                              All Governance APIs
};

// Confirmed empirically (2026-09-06, re-measured 2026-11-14 on a Cloud development tenant):
// `AICMCPExchangeClient` (the client cloud browser-mode exchanges an AM-domain token through,
// per RFC 8693 — see frodo-lib/src/ops/BrowserAuthenticateOps.ts's exchangeTokenForScope)
// accepts the scopes in this list and rejected every other scope tried with
// `400 invalid_request — "Invalid token exchange."`. The 2026-11-14 measurement tried 23 scopes:
// accepted `fr:am:*`, `fr:idm:*`, `fr:idc:esv:read`, `fr:idc:esv:update` and `fr:idc:monitoring:*`;
// refused `fr:idc:esv:*`, `fr:idc:esv:restart`, `fr:idc:promotion:*`, `fr:idc:release:*`,
// `fr:idc:certificate:*`, `fr:idc:custom-domain:*`, `fr:idc:content-security-policy:*`,
// `fr:idc:cookie-domain:*`, `fr:idc:sso-cookie:*`, `fr:idc:direct-configuration:session:*`,
// `fr:idc:federation:*`, `fr:idc:telemetry:*`, `fr:idc:analytics:*`, `fr:idc:dataset:*`,
// `fr:idc:proxy-connect:*`, `fr:autoaccess:*`, `fr:iga:*` and `fr:idc:ws:admin`.
// This is a hard ceiling imposed by that client's own configuration, not a Frodo
// limitation — every ops module's required scope must be checked against this list
// before cloud browser-mode can reach it; modules requiring anything else are
// structurally unreachable via browser-mode on cloud until Ping widens the client's
// allow-list or provisions a dedicated one for third-party tooling.
const CLOUD_BROWSER_MODE_AVAILABLE_SCOPES = [
  AVAILABLE_SCOPES.AmFullScope,
  AVAILABLE_SCOPES.IdmFullScope,
  AVAILABLE_SCOPES.ESVReadScope,
  AVAILABLE_SCOPES.ESVUpdateScope,
  AVAILABLE_SCOPES.MonitoringFullScope,
];

// The scopes the built-in interactive client `AICMCPClient` accepts at authorization (an
// authorization code or device authorization request for any other scope is refused with
// `invalid_scope`): 5 of the 54 scopes tried on 2026-11-13, confirmed again by a login with
// all five on 2026-11-14. Same five as the exchange ceiling above. A session that did not
// ask for one of them can have it by logging in again; a scope outside this list can
// not be had from an interactive login at all.
const CLOUD_INTERACTIVE_CLIENT_SCOPES = [
  AVAILABLE_SCOPES.AmFullScope,
  AVAILABLE_SCOPES.IdmFullScope,
  AVAILABLE_SCOPES.ESVReadScope,
  AVAILABLE_SCOPES.ESVUpdateScope,
  AVAILABLE_SCOPES.MonitoringFullScope,
];

// The date the facts about the built-in interactive clients above (and the
// access profile in `ops/AccessProfileOps.ts`) were last measured.
const CLOUD_INTERACTIVE_MEASURED_ON = '2026-11-14';

// The single source of truth for "how close to its recorded expiry is a
// cached token allowed to get before it's treated as unusable." Consulted
// by both `ops/TokenCacheOps.ts` (deciding whether a cache hit is fresh
// enough to hand back) and `api/BaseApi.ts` (deciding, at actual request
// send time, whether to trigger an on-demand refresh) — those two checks
// must agree on the same margin, or a token one considers fresh and the
// other considers stale becomes a real, hard-to-reproduce bug. Defined once
// here so changing it can't mean updating one file and forgetting the other.
const TOKEN_FRESHNESS_BUFFER_MS = 30000;

// How soon a credential may be replaced again after it was obtained: the server
// answers 401 also when a request is not permitted, and a credential that was
// issued a moment ago is not the problem (see `BaseApi.ts`).
const CREDENTIAL_RENEWAL_MIN_INTERVAL_MS = 30000;

const RETRY_EVERYTHING_KEY = 'everything';
const RETRY_NETWORK_KEY = 'network';
const RETRY_NOTHING_KEY = 'nothing';
const RETRY_STRATEGIES = [
  RETRY_NOTHING_KEY,
  RETRY_EVERYTHING_KEY,
  RETRY_NETWORK_KEY,
];

export default {
  DEFAULT_REALM_KEY,
  CLASSIC_DEPLOYMENT_TYPE_KEY,
  CLOUD_DEPLOYMENT_TYPE_KEY,
  FORGEOPS_DEPLOYMENT_TYPE_KEY,
  DEPLOYMENT_TYPES,
  DEPLOYMENT_TYPE_REALM_MAP,
  DEFAULT_AMSTER_SERVICE,
  DEFAULT_CLASSIC_USERNAME,
  FRODO_METADATA_ID,
  FRODO_CONNECTION_PROFILES_PATH_KEY,
  FRODO_MASTER_KEY_PATH_KEY,
  FRODO_MASTER_KEY_KEY,
  FRODO_EXPORT_KEY_KEY,
  FRODO_TOKEN_CACHE_PATH_KEY,
  GLOSSARY_APPLICATION_OBJECT_TYPE,
  GLOSSARY_ENTITLEMENT_OBJECT_TYPE,
  GLOSSARY_ROLE_OBJECT_TYPE,
  AVAILABLE_SCOPES,
  CLOUD_BROWSER_MODE_AVAILABLE_SCOPES,
  CLOUD_INTERACTIVE_CLIENT_SCOPES,
  CLOUD_INTERACTIVE_MEASURED_ON,
  TOKEN_FRESHNESS_BUFFER_MS,
  CREDENTIAL_RENEWAL_MIN_INTERVAL_MS,
  RETRY_NOTHING_KEY,
  RETRY_EVERYTHING_KEY,
  RETRY_NETWORK_KEY,
  RETRY_STRATEGIES,
};
