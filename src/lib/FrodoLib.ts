// instantiable modules
import McpOps, { Mcp } from '../mcp/McpOps';
import AdminOps, { Admin } from '../ops/AdminOps';
import AgentOps, { Agent } from '../ops/AgentOps';
import AmConfigOps, { AmConfig } from '../ops/AmConfigOps';
import ApiOps, { ApiFactory } from '../ops/ApiFactoryOps';
import ApplicationOps, { Application } from '../ops/ApplicationOps';
import ApplicationTemplateOps, {
  ApplicationTemplate,
} from '../ops/ApplicationTemplateOps';
import AuthenticateOps, { Authenticate } from '../ops/AuthenticateOps';
import AuthenticationSettingsOps, {
  AuthenticationSettings,
} from '../ops/AuthenticationSettingsOps';
import CirclesOfTrustOps, { CirclesOfTrust } from '../ops/CirclesOfTrustOps';
import ServerOps, { Server } from '../ops/classic/ServerOps';
import SiteOps, { Site } from '../ops/classic/SiteOps';
import AdminFederationOps, {
  AdminFederation,
} from '../ops/cloud/AdminFederationOps';
import EnvAIAgentOps, { EnvAIAgent } from '../ops/cloud/EnvAIAgentOps';
import EnvCertificatesOps, {
  EnvCertificate,
} from '../ops/cloud/EnvCertificatesOps';
import EnvContentSecurityOps, {
  EnvContentSecurityPolicy,
} from '../ops/cloud/EnvContentSecurityPolicyOps';
import EnvCookieDomainsOps, {
  EnvCookieDomains,
} from '../ops/cloud/EnvCookieDomainsOps';
import EnvCSRsOps, { EnvCSR } from '../ops/cloud/EnvCSRsOps';
import EnvCustomDomainsOps, {
  EnvCustomDomains,
} from '../ops/cloud/EnvCustomDomainsOps';
import EnvDirectConfigurationSessionOps, {
  EnvDirectConfigurationSession,
} from '../ops/cloud/EnvDirectConfigurationSessionOps';
import EnvFeatureOps, { EnvFeature } from '../ops/cloud/EnvFeatureOps';
import EnvFederationEnforcementOps, {
  EnvFederationEnforcement,
} from '../ops/cloud/EnvFederationEnforcementOps';
import EnvPromotionOps, { EnvPromotion } from '../ops/cloud/EnvPromotionOps';
import EnvReleaseOps, { EnvRelease } from '../ops/cloud/EnvReleaseOps';
import EnvServiceAccountScopesOps, {
  EnvServiceAccountScopes,
} from '../ops/cloud/EnvServiceAccountScopesOps';
import EnvSSOCookieConfigOps, {
  EnvSSOCookieConfig,
} from '../ops/cloud/EnvSSOCookieConfigOps';
import EsvCountOps, { EsvCount } from '../ops/cloud/EsvCountOps';
import FeatureOps, { Feature } from '../ops/cloud/FeatureOps';
import IdmFeatureOps, { IdmFeature } from '../ops/cloud/IdmFeatureOps';
import IgaCertificationTemplateOps, {
  CertificationTemplate,
} from '../ops/cloud/iga/IgaCertificationTemplateOps';
import IgaEventOps, { IgaEvent } from '../ops/cloud/iga/IgaEventOps';
import IgaGlossaryOps, { Glossary } from '../ops/cloud/iga/IgaGlossaryOps';
import IgaRequestFormOps, {
  RequestForm,
} from '../ops/cloud/iga/IgaRequestFormOps';
import IgaRequestTypeOps, {
  RequestType,
} from '../ops/cloud/iga/IgaRequestTypeOps';
import IgaScopeOps, { Scope } from '../ops/cloud/iga/IgaScopeOps';
import IgaWorkflowOps, { Workflow } from '../ops/cloud/iga/IgaWorkflowOps';
import LogOps, { Log } from '../ops/cloud/LogOps';
import SecretsOps, { Secret } from '../ops/cloud/SecretsOps';
import ServiceAccountOps, {
  ServiceAccount,
} from '../ops/cloud/ServiceAccountOps';
import StartupOps, { Startup } from '../ops/cloud/StartupOps';
import TelemetryOps, { Telemetry } from '../ops/cloud/TelemetryOps';
import VariablesOps, { Variable } from '../ops/cloud/VariablesOps';
import WSFedOps, { WSFed } from '../ops/cloud/WSFedOps';
import ConfigOps, { Config } from '../ops/ConfigOps';
import ConnectionProfileOps, {
  ConnectionProfile,
} from '../ops/ConnectionProfileOps';
import ConnectorOps, { Connector } from '../ops/ConnectorOps';
import EmailTemplateOps, { EmailTemplate } from '../ops/EmailTemplateOps';
import FileSetPlaceholderOps, {
  FileSetPlaceholders,
} from '../ops/FileSetPlaceholderOps';
import IdmConfigOps, { IdmConfig } from '../ops/IdmConfigOps';
import IdmCryptoOps, { IdmCrypto } from '../ops/IdmCryptoOps';
import IdmScriptOps, { IdmScript } from '../ops/IdmScriptOps';
import IdmSystemOps, { IdmSystem } from '../ops/IdmSystemOps';
import IdpOps, { Idp } from '../ops/IdpOps';
import InfoOps, { Info } from '../ops/InfoOps';
import InternalRoleOps, { InternalRole } from '../ops/InternalRoleOps';
import InternalSystemRoleOps, {
  InternalSystemRole,
} from '../ops/InternalSystemRoleOps';
import JoseOps, { Jose } from '../ops/JoseOps';
import JourneyOps, { Journey } from '../ops/JourneyOps';
import ManagedObjectOps, { ManagedObject } from '../ops/ManagedObjectOps';
import ManagedObjectSchemaOps, {
  ManagedObjectSchemaOps as ManagedObjectSchemaNamespace,
} from '../ops/ManagedObjectSchemaOps';
import ManagedSystemObjectOps, {
  ManagedSystemObject,
} from '../ops/ManagedSystemObjectOps';
import ManagedSystemObjectSchemaOps, {
  ManagedSystemObjectSchemaOps as ManagedSystemObjectSchemaNamespace,
} from '../ops/ManagedSystemObjectSchemaOps';
import MappingOps, { Mapping } from '../ops/MappingOps';
import NodeOps, { Node } from '../ops/NodeOps';
import OAuth2CIMDProfileOps, {
  OAuth2CIMDProfile,
} from '../ops/OAuth2CIMDProfileOps';
import OAuth2ClientOps, { OAuth2Client } from '../ops/OAuth2ClientOps';
import OAuth2OidcOps, { OAuth2Oidc } from '../ops/OAuth2OidcOps';
import OAuth2ProviderOps, { OAuth2Provider } from '../ops/OAuth2ProviderOps';
import OAuth2SoftwarePublisherOps, {
  OAuth2SoftwarePublisher,
} from '../ops/OAuth2SoftwarePublisherOps';
import OAuth2TrustedJwtIssuerOps, {
  OAuth2TrustedJwtIssuer,
} from '../ops/OAuth2TrustedJwtIssuerOps';
import OrganizationOps, { Organization } from '../ops/OrganizationOps';
import PolicyOps, { Policy } from '../ops/PolicyOps';
import PolicySetOps, { PolicySet } from '../ops/PolicySetOps';
import RawConfigOps, { RawConfig } from '../ops/RawConfigOps';
import RealmOps, { Realm } from '../ops/RealmOps';
import ReconOps, { Recon } from '../ops/ReconOps';
import RemoteProxyOps, {
  getRemoteProxyBaseUrl,
  RemoteProxy,
  validateRemoteProxyName,
} from '../ops/RemoteProxyOps';
import ResourceTypeOps, { ResourceType } from '../ops/ResourceTypeOps';
import Saml2Ops, { Saml2 } from '../ops/Saml2Ops';
import ScriptOps, { Script } from '../ops/ScriptOps';
import ScriptTypeOps, { ScriptType } from '../ops/ScriptTypeOps';
import SecretStoreOps, { SecretStore } from '../ops/SecretStoreOps';
import SecurityOps, { Security } from '../ops/security/SecurityOps';
import ServiceOps, { Service } from '../ops/ServiceOps';
import SessionOps, { Session } from '../ops/SessionOps';
import StaticUserMappingOps, {
  StaticUserMapping,
} from '../ops/StaticUserMappingOps';
import ThemeOps, { Theme } from '../ops/ThemeOps';
import TokenCacheOps, { TokenCache } from '../ops/TokenCacheOps';
import UserOps, { User } from '../ops/UserOps';
import VersionUtils, { Version } from '../ops/VersionUtils';
// non-instantiable modules
import ConstantsImpl, { Constants } from '../shared/Constants';
import StateImpl, { deriveState, State, StateInterface } from '../shared/State';
import Base64Utils, { Base64 } from '../utils/Base64Utils';
import CryptoUtils, { FrodoCrypto } from '../utils/CryptoUtils';
import ExportImportUtils, { ExportImport } from '../utils/ExportImportUtils';
import FileSetPathUtils, { FileSetPaths } from '../utils/FileSetPathUtils';
import ForgeRockUtils, { FRUtils } from '../utils/ForgeRockUtils';
import FrodoUtilsImpl, { FrodoUtils } from '../utils/FrodoUtils';
import HelpUtilsImpl, { HelpUtils } from '../utils/HelpUtils';
import JsonUtils, { Json } from '../utils/JsonUtils';
import ScriptValidationUtils, {
  ScriptValidation,
} from '../utils/ScriptValidationUtils';
import SecretsUtils, { Secrets } from '../utils/secrets';
import TerminalUtils, { Terminal } from '../utils/TerminalUtils';
import { protectExportsAndImports } from './ExportsAtFacade';

/**
 * Frodo Library
 */
export type Frodo = {
  state: State;
  admin: Admin;
  agent: Agent;

  am: {
    config: AmConfig;
  };

  app: Application & {
    template: ApplicationTemplate;
  };

  authn: {
    journey: Journey;
    node: Node;
    settings: AuthenticationSettings;
  };

  authz: {
    policy: Policy;
    policySet: PolicySet;
    resourceType: ResourceType;
  };

  cloud: EsvCount & {
    adminFed: AdminFederation;
    env: EnvAIAgent &
      EnvContentSecurityPolicy &
      EnvCookieDomains &
      EnvCustomDomains &
      EnvDirectConfigurationSession &
      EnvFeature &
      EnvFederationEnforcement &
      EnvRelease &
      EnvServiceAccountScopes &
      EnvSSOCookieConfig & {
        cert: EnvCertificate;
        csr: EnvCSR;
        promotion: EnvPromotion;
      };
    /**
     * @deprecated since v2.0.4 use {@link frodo.cloud.getEsvCount | frodo.cloud.getEsvCount} instead
     */
    esvCount: EsvCount;
    feature: Feature;
    idmFeature: IdmFeature;
    iga: {
      certificationTemplate: CertificationTemplate;
      event: IgaEvent;
      glossary: Glossary;
      requestForm: RequestForm;
      requestType: RequestType;
      scope: Scope;
      workflow: Workflow;
    };
    log: Log;
    secret: Secret;
    serviceAccount: ServiceAccount;
    startup: Startup;
    telemetry: Telemetry;
    variable: Variable;
    wsfed: WSFed;
  };

  config: Config;
  conn: ConnectionProfile;
  cache: TokenCache;

  email: {
    template: EmailTemplate;
  };

  factory: ApiFactory;

  idm: {
    config: IdmConfig;
    connector: Connector;
    crypto: IdmCrypto;
    managed: ManagedObject & { schema: ManagedObjectSchemaNamespace };
    managedSystem: ManagedSystemObject & {
      schema: ManagedSystemObjectSchemaNamespace;
    };
    mapping: Mapping;
    organization: Organization;
    recon: Recon;
    remoteProxy: RemoteProxy;
    staticUserMapping: StaticUserMapping;
    script: IdmScript;
    system: IdmSystem;
  };

  info: Info;
  login: Authenticate;

  mcp: Mcp;

  oauth2oidc: {
    cimd: OAuth2CIMDProfile;
    client: OAuth2Client;
    endpoint: OAuth2Oidc;
    external: Idp;
    provider: OAuth2Provider;
    issuer: OAuth2TrustedJwtIssuer;
    publisher: OAuth2SoftwarePublisher;
  };

  rawConfig: RawConfig;

  realm: Realm;

  role: InternalRole;

  roleSystem: InternalSystemRole;

  saml2: {
    circlesOfTrust: CirclesOfTrust;
    entityProvider: Saml2;
  };

  script: Script;
  scriptType: ScriptType;
  server: Server;
  secretStore: SecretStore;
  security: Security;
  service: Service;
  session: Session;
  site: Site;

  theme: Theme;

  user: User;

  utils: FRUtils &
    FrodoUtils &
    HelpUtils &
    ScriptValidation &
    ExportImport &
    FileSetPaths &
    FileSetPlaceholders &
    Base64 & {
      constants: Constants;
      crypto: FrodoCrypto;
      jose: Jose;
      json: Json;
      secrets: Secrets;
      version: Version;
      terminal: Terminal;
    };

  /**
   * Create a new frodo instance
   * @param {StateInterface} config Initial state configuration to use with the new instance
   * @returns {Frodo} frodo instance
   */
  createInstance(config: StateInterface): Frodo;

  /**
   * Create a view of the IDM of another tenant, reached through a remote proxy
   * of this tenant.
   *
   * Every IDM operation of the view (`idm.managed`, `idm.config`, ...) is made
   * on the receiving tenant of the remote proxy, as the user the proxy maps to
   * there. The view shares the login of this instance: it needs no login of its
   * own, a token this instance refreshes is the token the view uses, and this
   * instance keeps talking to its own tenant. Create one view per remote proxy.
   *
   * Only IDM operations are part of the view; everything else (AM, cloud
   * administration) is not reachable through a remote proxy. Writes are not
   * restricted by the view; what the proxy may do is decided by the mapping of
   * its user on the receiving tenant.
   * @param {string} proxyId id/name of the remote proxy (the name of the receiving tenant)
   * @returns {RemoteProxyView} a view of the IDM of the receiving tenant
   */
  createRemoteProxyView(proxyId: string): RemoteProxyView;

  /**
   * Factory helper to create a frodo instance ready for logging in with an admin user account
   * @param {string} host host base URL, e.g. 'https://openam-my-tenant.forgeblocks.com/am'
   * @param {string} username admin account username
   * @param {string} password admin account password
   * @param {string} realm (optional) override default realm
   * @param {string} deploymentType (optional) override deployment type ('cloud', 'forgeops', or 'classic')
   * @param {boolean} allowInsecureConnection (optional) allow insecure connection
   * @param {boolean} debug (optional) enable debug output
   * @param {boolean} curlirize (optional) enable output of all library REST calls as curl commands
   * @returns {Frodo} frodo instance
   */
  createInstanceWithAdminAccount(
    host: string,
    username: string,
    password: string,
    realm?: string,
    deploymentType?: string,
    allowInsecureConnection?: boolean,
    debug?: boolean,
    curlirize?: boolean
  ): Frodo;

  /**
   * Factory helper to create a frodo instance ready for logging in with a service account
   * @param {string} host host base URL, e.g. 'https://openam-my-tenant.forgeblocks.com/am'
   * @param {string} serviceAccountId service account uuid
   * @param {string} serviceAccountJwkStr service account JWK as stringified JSON
   * @param {string} realm (optional) override default realm
   * @param {string} deploymentType (optional) override deployment type ('cloud', 'forgeops', or 'classic')
   * @param {boolean} allowInsecureConnection (optional) allow insecure connection
   * @param {boolean} debug (optional) enable debug output
   * @param {boolean} curlirize (optional) enable output of all library REST calls as curl commands
   * @returns {Frodo} frodo instance
   */
  createInstanceWithServiceAccount(
    host: string,
    serviceAccountId: string,
    serviceAccountJwkStr: string,
    realm?: string,
    deploymentType?: string,
    allowInsecureConnection?: boolean,
    debug?: boolean,
    curlirize?: boolean
  ): Frodo;

  /**
   * Factory helper to create a frodo instance ready for logging in with Amster credentials
   * @param {string} host host base URL, e.g. 'https://am.example.com:8443/am'
   * @param {string} amsterPrivateKey the pem encoded private key used to authenticate with Amster
   * @param {string} authenticationService (optional) the authentication service used to authenticate with Amster (default: 'amsterService')
   * @param {string} realm (optional) override default realm
   * @param {string} deploymentType (optional) override deployment type ('cloud', 'forgeops', or 'classic')
   * @param {boolean} allowInsecureConnection (optional) allow insecure connection
   * @param {boolean} debug (optional) enable debug output
   * @param {boolean} curlirize (optional) enable output of all library REST calls as curl commands
   * @returns {Frodo} frodo instance
   */
  createInstanceWithAmsterAccount(
    host: string,
    amsterPrivateKey: string,
    authenticationService?: string,
    realm?: string,
    deploymentType?: string,
    allowInsecureConnection?: boolean,
    debug?: boolean,
    curlirize?: boolean
  ): Frodo;

  /**
   * Factory helper to create a frodo instance ready for a real interactive
   * browser login. Unlike the other three factories, this one alone doesn't
   * make the instance immediately usable — a real interactive round trip is
   * required first (there is no unattended way to redo it, unlike every
   * other auth mode's silent background re-login). Call
   * `.login.getTokensInteractive(...)` on the returned instance before using
   * it, supplying a `promptHandler` to present the login step.
   * @param {string} host host base URL, e.g. 'https://openam-my-tenant.forgeblocks.com/am'
   * @param {string} loginClientId (optional) OAuth2 client id — mandatory for forgeops/classic (no built-in default); cloud has one
   * @param {string} loginScope (optional) override the default scope requested for the target deployment type
   * @param {string} loginRedirectUri (optional) full, absolute redirect URI to use, for a client registered with an exact-match redirect URI (shared with the non-interactive synthetic flow's own redirect URI setting)
   * @param {string} realm (optional) override default realm
   * @param {string} deploymentType (optional) deployment type ('cloud', 'forgeops', or 'classic') — required for browser login, since there is no existing session to auto-detect it from
   * @param {boolean} allowInsecureConnection (optional) allow insecure connection
   * @param {boolean} debug (optional) enable debug output
   * @param {boolean} curlirize (optional) enable output of all library REST calls as curl commands
   * @returns {Frodo} frodo instance, not yet logged in
   */
  createInstanceWithBrowserLogin(
    host: string,
    loginClientId?: string,
    loginScope?: string,
    loginRedirectUri?: string,
    realm?: string,
    deploymentType?: string,
    allowInsecureConnection?: boolean,
    debug?: boolean,
    curlirize?: boolean
  ): Frodo;

  /**
   * Factory helper to create a frodo instance ready to use an already-issued,
   * externally-obtained OAuth2 access token (e.g. one an MCP server verified
   * as an OAuth2 resource server). Like `createInstanceWithBrowserLogin`,
   * this alone doesn't make the instance immediately usable — call
   * `.login.applyAccessToken(token)` on the returned instance before using
   * it. Never persists to the local token cache, regardless of the
   * environment's default: this credential belongs to whoever presented the
   * token, not to the operator running this process.
   * @param {string} host host base URL, e.g. 'https://openam-my-tenant.forgeblocks.com/am'
   * @param {string} realm (optional) override default realm
   * @param {string} deploymentType deployment type ('cloud', 'forgeops', or 'classic') — required, since there is no existing session to auto-detect it from
   * @param {boolean} allowInsecureConnection (optional) allow insecure connection
   * @param {boolean} debug (optional) enable debug output
   * @param {boolean} curlirize (optional) enable output of all library REST calls as curl commands
   * @returns {Frodo} frodo instance, not yet ready to use
   */
  createInstanceWithAccessToken(
    host: string,
    realm?: string,
    deploymentType?: string,
    allowInsecureConnection?: boolean,
    debug?: boolean,
    curlirize?: boolean
  ): Frodo;
};

/**
 * A view of the IDM of the receiving tenant of a remote proxy, see
 * {@link Frodo.createRemoteProxyView}
 */
export type RemoteProxyView = {
  /**
   * id/name of the remote proxy the view goes through
   */
  proxyId: string;
  /**
   * The IDM operations; each one is made on the receiving tenant through the remote proxy
   */
  idm: Frodo['idm'];
};

/**
 * Create the IDM operations that use the given state
 * @param {State} state state the operations use
 * @returns {Frodo['idm']} the IDM operations
 */
function createIdmOps(state: State): Frodo['idm'] {
  return {
    config: IdmConfigOps(state),
    connector: ConnectorOps(state),
    crypto: IdmCryptoOps(state),
    managed: {
      ...ManagedObjectOps(state),
      schema: ManagedObjectSchemaOps(state),
    },
    managedSystem: {
      ...ManagedSystemObjectOps(state),
      schema: ManagedSystemObjectSchemaOps(state),
    },
    mapping: MappingOps(state),
    organization: OrganizationOps(state),
    recon: ReconOps(state),
    remoteProxy: RemoteProxyOps(state),
    staticUserMapping: StaticUserMappingOps(state),
    script: IdmScriptOps(state),
    system: IdmSystemOps(state),
  };
}

/**
 * Create a view of the IDM of the receiving tenant of a remote proxy. The view
 * uses a state that takes everything from the given state except the IDM host,
 * which it computes from the current host of the given state on every call.
 * @param {string} proxyId id/name of the remote proxy, see {@link RemoteProxy.isValidRemoteProxyName} for the names that are allowed
 * @param {State} state state of the instance the view belongs to
 * @returns {RemoteProxyView} the view
 */
function createRemoteProxyView(proxyId: string, state: State): RemoteProxyView {
  // refuse a name that is not allowed now, not on the first request
  validateRemoteProxyName(proxyId);
  const viewState = deriveState(state, {
    getIdmHost: () => getRemoteProxyBaseUrl({ proxyId, state }),
  });
  const view = { proxyId, idm: createIdmOps(viewState) };
  protectExportsAndImports(view.idm, viewState, 'idm.');
  return view;
}

/**
 * Create a new frodo instance
 * @param {StateInterface} config Initial state configuration to use with the new instance
 * @returns {Frodo} frodo instance
 */
const FrodoLib = (config: StateInterface = {}): Frodo => {
  const state = StateImpl(config);
  const instance: Frodo = {
    state: state,
    admin: AdminOps(state),
    agent: AgentOps(state),

    am: {
      config: AmConfigOps(state),
    },

    app: {
      ...ApplicationOps(state),
      template: ApplicationTemplateOps(state),
    },

    authn: {
      journey: JourneyOps(state),
      node: NodeOps(state),
      settings: AuthenticationSettingsOps(state),
    },

    authz: {
      policy: PolicyOps(state),
      policySet: PolicySetOps(state),
      resourceType: ResourceTypeOps(state),
    },

    cloud: {
      ...EsvCountOps(state),
      adminFed: AdminFederationOps(state),
      env: {
        ...EnvAIAgentOps(state),
        ...EnvContentSecurityOps(state),
        ...EnvCookieDomainsOps(state),
        ...EnvCustomDomainsOps(state),
        ...EnvDirectConfigurationSessionOps(state),
        ...EnvFeatureOps(state),
        ...EnvFederationEnforcementOps(state),
        ...EnvReleaseOps(state),
        ...EnvServiceAccountScopesOps(state),
        ...EnvSSOCookieConfigOps(state),
        cert: EnvCertificatesOps(state),
        csr: EnvCSRsOps(state),
        promotion: EnvPromotionOps(state),
      },
      esvCount: EsvCountOps(state),
      feature: FeatureOps(state),
      idmFeature: IdmFeatureOps(state),
      iga: {
        certificationTemplate: IgaCertificationTemplateOps(state),
        event: IgaEventOps(state),
        glossary: IgaGlossaryOps(state),
        requestForm: IgaRequestFormOps(state),
        requestType: IgaRequestTypeOps(state),
        scope: IgaScopeOps(state),
        workflow: IgaWorkflowOps(state),
      },
      log: LogOps(state),
      secret: SecretsOps(state),
      serviceAccount: ServiceAccountOps(state),
      startup: StartupOps(state),
      telemetry: TelemetryOps(state),
      variable: VariablesOps(state),
      wsfed: WSFedOps(state),
    },

    config: ConfigOps(state),
    conn: ConnectionProfileOps(state),
    cache: TokenCacheOps(state),

    email: {
      template: EmailTemplateOps(state),
    },

    factory: ApiOps(state),

    idm: createIdmOps(state),

    info: InfoOps(state),
    login: AuthenticateOps(state),

    mcp: McpOps(() => instance),

    oauth2oidc: {
      cimd: OAuth2CIMDProfileOps(state),
      client: OAuth2ClientOps(state),
      endpoint: OAuth2OidcOps(state),
      external: IdpOps(state),
      provider: OAuth2ProviderOps(state),
      issuer: OAuth2TrustedJwtIssuerOps(state),
      publisher: OAuth2SoftwarePublisherOps(state),
    },

    rawConfig: RawConfigOps(state),

    realm: RealmOps(state),

    role: InternalRoleOps(state),

    roleSystem: InternalSystemRoleOps(state),

    saml2: {
      circlesOfTrust: CirclesOfTrustOps(state),
      entityProvider: Saml2Ops(state),
    },

    script: ScriptOps(state),
    scriptType: ScriptTypeOps(state),
    server: ServerOps(state),
    secretStore: SecretStoreOps(state),
    security: SecurityOps(state),
    service: ServiceOps(state),
    session: SessionOps(state),
    site: SiteOps(state),

    theme: ThemeOps(state),

    user: UserOps(state),

    utils: {
      ...ForgeRockUtils(state),
      ...FrodoUtilsImpl(),
      ...HelpUtilsImpl(),
      ...ScriptValidationUtils(state),
      ...ExportImportUtils(state),
      ...FileSetPathUtils(),
      ...FileSetPlaceholderOps(state),
      ...Base64Utils(),
      constants: ConstantsImpl,
      crypto: CryptoUtils(),
      jose: JoseOps(state),
      json: JsonUtils(),
      secrets: SecretsUtils(state),
      version: VersionUtils(state),
      terminal: TerminalUtils(),
    },

    createInstance,
    createRemoteProxyView: (proxyId: string) =>
      createRemoteProxyView(proxyId, state),
    createInstanceWithAdminAccount,
    createInstanceWithServiceAccount,
    createInstanceWithAmsterAccount,
    createInstanceWithBrowserLogin,
    createInstanceWithAccessToken,
  };
  // the secrets of a classic export are encrypted, and those of an import opened, at the facade
  protectExportsAndImports(instance, state);
  return instance;
};

function createInstance(config: StateInterface): Frodo {
  const frodo = FrodoLib(config);
  return frodo;
}

function createInstanceWithAmsterAccount(
  host: string,
  amsterPrivateKey: string,
  authenticationService: string = ConstantsImpl.DEFAULT_AMSTER_SERVICE,
  realm: string = undefined,
  deploymentType: string = undefined,
  allowInsecureConnection = false,
  debug = false,
  curlirize = false
): Frodo {
  const config: StateInterface = {
    host,
    amsterPrivateKey,
    authenticationService,
    realm,
    deploymentType,
    allowInsecureConnection,
    debug,
    curlirize,
  };
  const frodo = FrodoLib(config);
  return frodo;
}

function createInstanceWithServiceAccount(
  host: string,
  serviceAccountId: string,
  serviceAccountJwkStr: string,
  realm: string = undefined,
  deploymentType: string = undefined,
  allowInsecureConnection = false,
  debug = false,
  curlirize = false
): Frodo {
  const config: StateInterface = {
    host,
    serviceAccountId,
    serviceAccountJwk: JSON.parse(serviceAccountJwkStr),
    realm,
    deploymentType,
    allowInsecureConnection,
    debug,
    curlirize,
  };
  const frodo = FrodoLib(config);
  return frodo;
}

function createInstanceWithBrowserLogin(
  host: string,
  loginClientId: string = undefined,
  loginScope: string = undefined,
  loginRedirectUri: string = undefined,
  realm: string = undefined,
  deploymentType: string = undefined,
  allowInsecureConnection = false,
  debug = false,
  curlirize = false
): Frodo {
  const config: StateInterface = {
    host,
    authMode: 'interactive',
    browserLoginClientId: loginClientId,
    browserLoginScope: loginScope,
    adminClientRedirectUri: loginRedirectUri,
    realm,
    deploymentType,
    allowInsecureConnection,
    debug,
    curlirize,
  };
  const frodo = FrodoLib(config);
  return frodo;
}

function createInstanceWithAdminAccount(
  host: string,
  username: string,
  password: string,
  realm: string = undefined,
  deploymentType: string = undefined,
  allowInsecureConnection = false,
  debug = false,
  curlirize = false
): Frodo {
  const config: StateInterface = {
    host,
    username,
    password,
    realm,
    deploymentType,
    allowInsecureConnection,
    debug,
    curlirize,
  };
  const frodo = FrodoLib(config);
  return frodo;
}

function createInstanceWithAccessToken(
  host: string,
  realm: string = undefined,
  deploymentType: string = undefined,
  allowInsecureConnection = false,
  debug = false,
  curlirize = false
): Frodo {
  const config: StateInterface = {
    host,
    realm,
    deploymentType,
    allowInsecureConnection,
    debug,
    curlirize,
    // Never persist an externally-issued token to this process's local
    // token cache — it belongs to whoever presented it, not to the
    // operator running this process (see `applyAccessToken()`'s remarks).
    useTokenCache: false,
  };
  const frodo = FrodoLib(config);
  return frodo;
}

/**
 * Default frodo instance
 *
 * @remarks
 *
 * If your application requires a single connection to a ForgeRock Identity Platform
 * instance at a time, then this default instance is all you need:
 *
 * In order to use the default {@link Frodo | frodo} instance, you must populate its {@link State | state} with the
 * minimum required information to login to your ForgeRock Identity Platform instance:
 *
 * ```javascript
 * // configure the state before invoking any library functions that require credentials
 * state.setHost('https://instance0/am');
 * state.setUsername('admin');
 * state.setPassword('p@ssw0rd!');
 *
 * // now the library can login
 * frodo.login.getTokens();
 *
 * // and perform operations
 * frodo.authn.journey.exportJourney('Login');
 * ```
 *
 * If your application needs to connect to multiple ForgeRock Identity Platform instances
 * simultaneously, then you will want to create additional frodo instances using any of
 * the available factory methods accessible from the default instance:
 *
 * {@link frodo.createInstance}
 * ```javascript
 * // use factory method to create a new Frodo instance
 * const instance1 = frodo.createInstance({
 *    host: 'https://instance1/am',
 *    username: 'admin',
 *    password: 'p@ssw0rd!',
 * });
 *
 * // now the instance can login
 * instance1.login.getTokens();
 *
 * // and perform operations
 * instance1.authn.journey.exportJourney('Login');
 * ```
 *
 * {@link frodo.createInstanceWithAdminAccount}
 * ```javascript
 * // use factory method to create a new Frodo instance ready to login with an admin user account
 * const instance2 = frodo.createInstanceWithAdminAccount(
 *   'https://instance2/am',
 *   'admin',
 *   'p@ssw0rd!'
 * );
 *
 * // now the instance can login
 * instance2.login.getTokens();
 *
 * // and perform operations
 * instance2.authn.journey.exportJourney('Login');
 * ```
 *
 * {@link frodo.createInstanceWithServiceAccount}
 * ```javascript
 * // use factory method to create a new Frodo instance ready to login with a service account
 * const instance3 = frodo.createInstanceWithServiceAccount(
 *   'https://instance3/am',
 *   'serviceAccount',
 *   '{"k":"jwk"}'
 * );
 *
 * // now the instance can login
 * instance3.login.getTokens();
 *
 * // and perform operations
 * instance3.authn.journey.exportJourney('Login');
 * ```
 *
 * {@link frodo.createInstanceWithAmsterAccount}
 * ```javascript
 * // use factory method to create a new Frodo instance ready to login with Amster account
 * const instance4 = frodo.createInstanceWithAmsterAccount(
 *   'https://instance4/am',
 *   '-----BEGIN PRIVATE KEY-----\nMIIJQgIBADANBgkqhkiG9w0BAQEFAASCCSwwggkoAgEAAoICAQCVPUZaHCRHu9i3\n...',
 *   'amsterService'
 * );
 *
 * // now the instance can login
 * instance4.login.getTokens();
 *
 * // and perform AM operations
 * instance4.authn.journey.exportJourney('Login');
 * ```
 */
const frodo = FrodoLib();

/**
 * Default state instance
 *
 * @remarks
 *
 * {@link Frodo} maintains a {@link State | state} for each instance. The state is where Frodo gets configuration
 * information from like host to connecto to, username and password to use, whether to
 * allow insecure connections or not, etc. As the library operates, it updates its state.
 *
 * The default frodo instance contains an empty state instance by default. In order to
 * use the default frodo instance, you must populate its state with the minimum required
 * information to login to your ForgeRock Identity Platform instance:
 *
 * ```javascript
 * // configure the state before invoking any library functions that require credentials
 * state.setHost('https://instance0/am');
 * state.setUsername('admin');
 * state.setPassword('p@ssw0rd!');
 *
 * // now the library can login
 * frodo.login.getTokens();
 *
 * // and perform operations
 * frodo.authn.journey.exportJourney('Login');
 * ```
 */
const state = frodo.state;

export { frodo, FrodoLib, state };

export default FrodoLib;
