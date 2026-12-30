/**
 * The list of the configuration types that can be pulled to a file set and pushed from one. It is one explicit list, kept
 * by hand, in the order that a pull and a push visit the types: a type is on it when the module that owns the type has
 * given it a descriptor, and this list names the descriptor. A module does not register itself. A test
 * (`ConfigTypeRegistry.unit.test.ts`) fails when a module of `src/ops` exports a function that starts with `pull` or `push`
 * and no descriptor names it. What a descriptor says about its type, without its functions and its rule for secrets, is
 * public: `frodo.config.getSupportedConfigTypes()` answers with a copy of it for every type on the list.
 * `ConfigTypeRegistry.secrets.unit.test.ts` holds the rules for secrets of the types to their evidence.
 *
 * This module imports the owner modules of the types, for their descriptors, and the types of a descriptor, and nothing else:
 * no api module, no state and no utility. The checklist for a new type is in `CONTRIBUTE.md`.
 */
import {
  agentsConfigType,
  aiAgentsConfigType,
  softwarePublishersConfigType,
} from './AgentOps';
import { applicationsConfigType } from './ApplicationOps';
import { authenticationSettingsConfigType } from './AuthenticationSettingsOps';
import { circlesOfTrustConfigType } from './CirclesOfTrustOps';
import { cspConfigType } from './cloud/EnvContentSecurityPolicyOps';
import { cookieDomainsConfigType } from './cloud/EnvCookieDomainsOps';
import { igaWorkflowsConfigType } from './cloud/iga/IgaWorkflowOps';
import { secretsConfigType } from './cloud/SecretsOps';
import { telemetryConfigType } from './cloud/TelemetryOps';
import { variablesConfigType } from './cloud/VariablesOps';
import { connectorDefinitionsConfigType } from './ConnectorOps';
import { emailTemplatesConfigType } from './EmailTemplateOps';
import {
  accessConfigType,
  auditConfigType,
  connectorServersConfigType,
  emailProviderConfigType,
  endpointsConfigType,
  idmAuthenticationConfigType,
  kbaConfigType,
  localesConfigType,
  orgPrivilegesConfigType,
  passwordPolicyConfigType,
  schedulesConfigType,
  termsAndConditionsConfigType,
  uiConfigType,
} from './IdmConfigOps';
import { internalRolesConfigType } from './InternalRoleOps';
import { journeysConfigType } from './JourneyOps';
import { serviceObjectsConfigType } from './ManagedObjectOps';
import { managedObjectsConfigType } from './ManagedObjectSchemaOps';
import { connectorMappingsConfigType } from './MappingOps';
import { customNodesConfigType } from './NodeOps';
import { cimdProfilesConfigType } from './OAuth2CIMDProfileOps';
import { oauth2ClientsConfigType } from './OAuth2ClientOps';
import { trustedJwtIssuersConfigType } from './OAuth2TrustedJwtIssuerOps';
import type { ConfigTypeDescriptor } from './OpsTypes';
import { policySetsConfigType } from './PolicySetOps';
import { remoteProxiesConfigType } from './RemoteProxyOps';
import { saml2ProvidersConfigType } from './Saml2Ops';
import { scriptsConfigType } from './ScriptOps';
import { secretMappingsConfigType } from './SecretStoreOps';
import { corsConfigType, servicesConfigType } from './ServiceOps';
import { themesConfigType } from './ThemeOps';

// the shape of a descriptor is declared in `OpsTypes.ts`, which the owner modules import too: the owner modules do not import
// this module, and no import cycle is left
export type { ConfigType, ConfigTypeDescriptor } from './OpsTypes';

/** The configuration types, in the order of a pull and a push. */
export const ConfigTypeRegistry: ConfigTypeDescriptor[] = [
  accessConfigType,
  auditConfigType,
  authenticationSettingsConfigType,
  policySetsConfigType,
  cookieDomainsConfigType,
  corsConfigType,
  cspConfigType,
  customNodesConfigType,
  emailProviderConfigType,
  emailTemplatesConfigType,
  endpointsConfigType,
  idmAuthenticationConfigType,
  internalRolesConfigType,
  journeysConfigType,
  kbaConfigType,
  localesConfigType,
  managedObjectsConfigType,
  orgPrivilegesConfigType,
  passwordPolicyConfigType,
  remoteProxiesConfigType,
  connectorServersConfigType,
  schedulesConfigType,
  scriptsConfigType,
  secretsConfigType,
  secretMappingsConfigType,
  serviceObjectsConfigType,
  servicesConfigType,
  termsAndConditionsConfigType,
  themesConfigType,
  uiConfigType,
  variablesConfigType,
  cimdProfilesConfigType,
  trustedJwtIssuersConfigType,
  softwarePublishersConfigType,
  connectorDefinitionsConfigType,
  agentsConfigType,
  oauth2ClientsConfigType,
  connectorMappingsConfigType,
  saml2ProvidersConfigType,
  circlesOfTrustConfigType,
  applicationsConfigType,
  aiAgentsConfigType,
  telemetryConfigType,
  igaWorkflowsConfigType,
];
