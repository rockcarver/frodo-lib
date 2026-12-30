import { frodo, state } from './lib/FrodoLib';
import { FrodoError } from './ops/FrodoError';

export { frodo, FrodoError, state };

export type { RemoteProxyView } from './lib/FrodoLib';

export type {
  McpCapabilityDescriptor,
  McpCapabilityInventoryOptions,
  McpCapabilityKind,
  McpCapabilityOperationType,
  McpCapabilityPolicy,
  McpCapabilityPolicyPresetName,
  McpCapabilityRiskClass,
  McpDeploymentType,
  McpToolAnnotations,
  McpCapabilityRouting,
  McpCapabilityRoutingStatus,
  McpDiscoveryHydrationCatalog,
  McpDiscoveryHydrationEvent,
  McpDiscoveryHydrationOptions,
  McpManagedObjectFamilyMatch,
  McpSemanticObjectFamily,
  McpSemanticObjectFamilyResolution,
  McpSemanticIdentifierMatch,
  McpDocsContext,
  McpDocsContextForgeops,
  McpDocsContextUnresolved,
  McpDocsDomainProduct,
  McpDocsProduct,
  McpCanonicalTool,
  McpCatalogHydrationStatus,
  McpDiscoveryContext,
  McpDiscoveryEntry,
  McpDiscoveryTarget,
  McpManagedObjectHydrationStatus,
  McpGenericTool,
  McpObjectTypeEntry,
  McpToolManifest,
  McpDiscoverArguments,
  McpExecutionPaginationMetadata,
  McpExecutionScopeMetadata,
  McpGenericExecutionArguments,
  McpItemFailure,
  McpItemResults,
  McpRuntimeAdminAccountAuth,
  McpRuntimeAuth,
  McpRuntimeRequestContext,
  McpRuntimeServiceAccountAuth,
  McpRuntimeStateAuth,
  McpSpecialExecutionArguments,
  McpToolExecutionRequest,
  McpToolExecutionResult,
  McpToolExecutionMetadata,
  McpToolRuntime,
  McpToolRuntimeOptions,
  McpToolRuntimeTraceCandidate,
  McpToolRuntimeTraceCriteria,
  McpToolRuntimeTraceEvent,
  McpToolRuntimeTraceHandler,
  McpService,
  McpServiceOptions,
  McpServiceToolDefinition,
} from './mcp';

export type { ColorThemeMode, Intent } from './utils/ColorTheme';
export type {
  AnsiColorName,
  TerminalBackground,
  Rgb,
} from './utils/TerminalContrast';
export type { TerminalContrastFilter } from './utils/TerminalContrast';
export type { BackgroundPreset } from './utils/TerminalBackgroundDetection';
export type {
  ManagedObjectSchemaCreatablePropertyType,
  ManagedObjectSchemaPropertyFields,
  PropertyContainer,
} from './ops/ManagedObjectSchemaOps';
export type { ManagedObjectTypeFields } from './ops/ManagedObjectSchemaOps';
export type {
  ManagedObjectSchemaRelationshipPropertyFields,
  ManagedObjectSchemaRelationshipReverseFields,
} from './ops/ManagedObjectSchemaOps';

// ---- Data-model / export-option types consumed by frodo-cli -----------------
// These were previously reachable only via the `@rockcarver/frodo-lib/types/*`
// deep-import subpath, which only resolves under the deprecated node10
// moduleResolution (deprecated in TS 6.0, removed in TS 7.0) - see the 4.10.0
// types incident. Re-exported here so the root entry is the complete public
// type surface; the ./types/* subpath is now redundant (deprecated in 4.12.0 and
// still shipped for existing consumers; its removal is planned for a future
// major version). Grouped by source module, sorted by name.

export type { AgentType } from './api/AgentApi';

export type {
  IdObjectSkeletonInterface,
  Readable,
  Writable,
} from './api/ApiTypes';

export type { RetryStrategy } from './api/BaseApi';

export type { CircleOfTrustSkeleton } from './api/CirclesOfTrustApi';

export type { ManagedObjectSchema } from './api/ManagedObjectApi';

export type {
  CustomNodeSkeleton,
  CustomNodeUsage,
  InnerNodeRefSkeletonInterface,
  NodeRefSkeletonInterface,
  NodeSkeleton,
} from './api/NodeApi';

export type { CIMDProfileSkeleton } from './api/OAuth2CIMDProfileApi';

export type { OAuth2ClientSkeleton } from './api/OAuth2ClientApi';

export type { AccessTokenResponseType } from './api/OAuth2OIDCApi';

export type { SoftwarePublisherSkeleton } from './api/OAuth2SoftwarePublisherApi';
export type { OAuth2TrustedJwtIssuerSkeleton } from './api/OAuth2TrustedJwtIssuerApi';

export type { PolicySkeleton } from './api/PoliciesApi';

export type { PolicySetSkeleton } from './api/PolicySetApi';

export type { ApiVersion } from './api/RawConfigApi';

// the error of a request that the library did not send because its path leaves its route (`code` is `REQUEST_PATH_REFUSED`): a type,
// so that a caller that tested the code can read `rule` and `row` without a cast of its own
export type { RequestPathRefusedError } from './api/RequestPathRefusal';

export type { ResourceTypeSkeleton } from './api/ResourceTypesApi';

export type { Saml2ProviderSkeleton } from './api/Saml2Api';

export type { ScriptSkeleton } from './api/ScriptApi';

export type { SecretStoreMappingSkeleton } from './api/SecretStoreApi';

export type { FullService, ServiceNextDescendent } from './api/ServiceApi';

export type { SocialIdpSkeleton } from './api/SocialIdentityProvidersApi';

export type { TreeSkeleton } from './api/TreeApi';

export type {
  CIMDProfileFinding,
  CIMDProfileFindingCode,
  CIMDProfileFindingSeverity,
} from './utils/CIMDProfileValidationUtils';

export type {
  JourneyValidationCode,
  JourneyValidationFinding,
  JourneyValidationInput,
  JourneyValidationNode,
  JourneyValidationSeverity,
} from './utils/JourneyValidationUtils';

export type { ContentSecurityPolicy } from './api/cloud/EnvContentSecurityPolicyApi';

export type { DirectConfigurationSessionState } from './api/cloud/EnvDirectConfigurationSessionApi';

export type {
  LogApiKey,
  LogEventPayloadSkeleton,
  LogEventSkeleton,
} from './api/cloud/LogApi';

export type {
  SecretEncodingType,
  SecretSkeleton,
  VersionOfSecretSkeleton,
} from './api/cloud/SecretsApi';

export type {
  LogExporterSkeleton,
  TelemetryExporterCategory,
} from './api/cloud/TelemetryApi';

export type {
  VariableExpressionType,
  VariableSkeleton,
} from './api/cloud/VariablesApi';

export type {
  ApprovalTask,
  ScriptTask,
  WorkflowExpression,
} from './api/cloud/iga/IgaWorkflowApi';

export type { ScopeSkeleton } from './api/cloud/iga/IgaScopeApi';
export type { EventSkeleton } from './api/cloud/iga/IgaEventApi';
export type { CertificationTemplateSkeleton } from './api/cloud/iga/IgaCertificationTemplateApi';
export type {
  GlossarySkeleton,
  GlossarySchemaItemSkeleton,
} from './api/cloud/iga/IgaGlossaryApi';
export type { RequestFormSkeleton } from './api/cloud/iga/IgaRequestFormApi';
export type { RequestTypeSkeleton } from './api/cloud/iga/IgaRequestTypeApi';

export type { McpProfileName } from './mcp/ProfileRegistry';

export type {
  AccessAreaDescriptor,
  AccessAreaId,
  AccessAreaReason,
  AccessProfile,
  AccessProfileAdaptation,
  AccessProfileAdaptationCode,
  AccessProfileArea,
  AccessProfileBasis,
  AccessProfileFlow,
  LoginInfo,
} from './ops/AccessProfileOps';

export type { AgentExportInterface } from './ops/AgentOps';

export type {
  ApplicationExportInterface,
  ApplicationExportOptions,
  ApplicationImportOptions,
} from './ops/ApplicationOps';

export type { BrowserLoginOptions, Tokens } from './ops/AuthenticateOps';

export type { AuthenticationSettingsExportInterface } from './ops/AuthenticationSettingsOps';

export type {
  BrowserLoginPrompt,
  BrowserLoginPromptHandler,
} from './ops/BrowserAuthenticateOps';

export type { Callback, CallbackHandler } from './ops/CallbackOps';

export type { CirclesOfTrustExportInterface } from './ops/CirclesOfTrustOps';

export type {
  ConfigTypeInfo,
  FullExportInterface,
  FullExportOptions,
  FullGlobalExportInterface,
  FullImportOptions,
  FullRealmExportInterface,
} from './ops/ConfigOps';

export type {
  ConnectionProfileInterface,
  CredentialStoragePolicy,
  MasterKeyLocation,
  ReadCredentialStoragePolicyOptions,
  StoredCredential,
  StoredCredentialExposure,
} from './ops/ConnectionProfileOps';

export type {
  ConnectorReference,
  ConnectorServerDeleteOptions,
  ConnectorServerDeletion,
  ConnectorServerReference,
  ConnectorSkeleton,
} from './ops/ConnectorOps';

export type { EmailTemplateSkeleton } from './ops/EmailTemplateOps';

export type { ConfigEntityExportInterface } from './ops/IdmConfigOps';

export type { SocialIdentityProviderImportOptions } from './ops/IdpOps';

export type { InternalRoleExportInterface } from './ops/InternalRoleOps';

export type { TlsInfo } from './ops/InfoOps';

export type {
  JwkAkp,
  JwkAkpPublic,
  JwkEc,
  JwkEcPublic,
  JwkOkp,
  JwkOkpPublic,
  JwkPrivate,
  JwkPublic,
  JwkRsa,
  JwkRsaPublic,
  JwksInterface,
} from './ops/JoseOps';

export type {
  DeleteJourneysStatus,
  JourneyReference,
  MultiTreeExportInterface,
  SingleTreeExportInterface,
  TreeDependencyMapInterface,
  TreeExportOptions,
  TreeExportResolverInterface,
  TreeImportOptions,
} from './ops/JourneyOps';

export type { ReferenceLookupResult } from './ops/internal/ReferenceLookup';

export type { ResolvedIdentity } from './ops/ManagedObjectOps';

export type {
  MappingExportInterface,
  MappingExportOptions,
  MappingImportOptions,
  MappingReference,
  MappingSkeleton,
  SyncSkeleton,
} from './ops/MappingOps';

export type {
  CustomNodeExportInterface,
  CustomNodeExportOptions,
  CustomNodeImportOptions,
} from './ops/NodeOps';

export type {
  CIMDProfileExportInterface,
  CIMDProfileImportResult,
} from './ops/OAuth2CIMDProfileOps';

export type {
  OAuth2ClientExportInterface,
  OAuth2ClientExportOptions,
  OAuth2ClientImportOptions,
} from './ops/OAuth2ClientOps';

export type {
  OAuth2TrustedJwtIssuerExportInterface,
  OAuth2TrustedJwtIssuerExportOptions,
  OAuth2TrustedJwtIssuerImportData,
  OAuth2TrustedJwtIssuerImportOptions,
  OAuth2TrustedJwtIssuerLeftOutAttributesCallback,
} from './ops/OAuth2TrustedJwtIssuerOps';

export type { AccessTokenMetaType } from './ops/OAuth2OidcOps';

export type {
  ExportMetaData,
  ObjectReference,
  ObjectSelector,
  PullFinding,
  PullPage,
  PullResult,
  PushOutcome,
  ReferenceDependency,
  ServiceObjectSearch,
  ServiceObjectsSelection,
} from './ops/OpsTypes';

export type { PaginationError } from './ops/PaginationError';

export type {
  PolicyExportInterface,
  PolicyExportOptions,
  PolicyImportOptions,
} from './ops/PolicyOps';

export type {
  PolicySetExportInterface,
  PolicySetExportOptions,
  PolicySetImportOptions,
} from './ops/PolicySetOps';

export type { RealmExportInterface } from './ops/RealmOps';

export type {
  RemoteProxyExportInterface,
  RemoteProxySecret,
  RemoteProxySkeleton,
  RemoteProxyTestResult,
} from './ops/RemoteProxyOps';

export type { ResourceTypeExportInterface } from './ops/ResourceTypeOps';

export type {
  StaticUserMappingResult,
  StaticUserMappingSkeleton,
} from './ops/StaticUserMappingOps';

export type {
  Saml2EntitiesExportOptions,
  Saml2EntitiesImportOptions,
  Saml2ExportInterface,
} from './ops/Saml2Ops';

export type {
  ScriptExportInterface,
  ScriptExportOptions,
  ScriptImportOptions,
} from './ops/ScriptOps';

export type {
  SecurityAcknowledgement,
  SecurityBaseline,
  SecurityBaselineFinding,
  SecurityCatalogueDocument,
  SecurityCatalogueInput,
  SecurityCatalogueLayer,
  SecurityCatalogueStatus,
  SecurityCheck,
  SecurityCheckTest,
  SecurityCheckTestResult,
  SecurityChecksValidationResult,
  SecurityComparedFinding,
  SecurityComparisonStatus,
  SecurityComponent,
  SecurityCoverage,
  SecurityDeployment,
  SecurityDocumentation,
  SecurityFinding,
  SecurityFindingSchedule,
  SecurityLoadedCatalogue,
  SecurityLoweredCheck,
  SecurityMitigation,
  SecurityMitigationEntry,
  SecurityMitigationLevel,
  SecurityMitigationPlan,
  SecurityNotLoaded,
  SecurityOrigin,
  SecurityPolicyChange,
  SecurityProfile,
  SecurityProfileInForce,
  SecurityProfileInput,
  SecurityProfileSelection,
  SecurityResolvedWrite,
  SecurityRisk,
  SecurityRiskDates,
  SecurityRiskStep,
  SecurityScanReport,
  SecurityScheduleName,
  SecurityScheduleStep,
  SecurityScope,
  SecuritySourceFailure,
  SecuritySourceReader,
  SecurityUpcomingStep,
  SecurityVersions,
  SecurityWriteApproval,
  SecurityWritePlan,
  SecurityWritePlanStatus,
  SecurityWriteResultStatus,
} from './ops/security/SecurityTypes';
export type {
  ApplySecurityMitigationOptions,
  PlanSecurityMitigationOptions,
  RevertSecurityMitigationOptions,
  ScanSecurityOptions,
  SecurityWriteResult,
} from './ops/security/SecurityOps';
export type {
  SecurityFindCandidate,
  SecurityFindCoverage,
  SecurityFindJourneysCoverage,
  SecurityFindLocated,
  SecurityFindOptions,
  SecurityFindResult,
  SecurityFindScope,
} from './ops/security/Find';
export type {
  SecurityLocateRead,
  SecurityLocateRefusal,
  SecuritySubjectList,
  SecuritySubjectLister,
  SecuritySubjectListers,
  SecuritySubjectRequest,
} from './ops/security/Locate';
export type { JourneysReadCoverage } from './ops/security/Sources/Journeys';
export type {
  SecurityJournal,
  SecurityJournalChange,
  SecurityJournalEntry,
  SecurityJournalEntryStatus,
} from './ops/security/Journal';
export type { LoadSecurityCatalogueOptions } from './ops/security/Catalogue';
export type {
  AcceptSecurityBaselineOptions,
  CompareSecurityBaselineOptions,
} from './ops/security/Baseline';

export type {
  ServiceExportInterface,
  ServiceImportOptions,
} from './ops/ServiceOps';

export type { ThemeExportInterface, ThemeSkeleton } from './ops/ThemeOps';

export type { CachedSessionSummary } from './ops/TokenCacheOps';

export type {
  ServerExportInterface,
  ServerExportOptions,
  ServerExportSkeleton,
  ServerImportOptions,
} from './ops/classic/ServerOps';

export type { LogTailStream } from './ops/cloud/LogOps';

export type {
  SecretsExportInterface,
  SecretsPrunePlan,
  SecretsPushOutcome,
} from './ops/cloud/SecretsOps';

export type { TelemetryExportInterface } from './ops/cloud/TelemetryOps';

export type { VariablesExportInterface } from './ops/cloud/VariablesOps';

export type {
  WorkflowExportInterface,
  WorkflowExportOptions,
  WorkflowGroup,
  WorkflowImportOptions,
} from './ops/cloud/iga/IgaWorkflowOps';

export type { ScopeExportInterface } from './ops/cloud/iga/IgaScopeOps';
export type {
  CertificationTemplateExportInterface,
  CertificationTemplateExportOptions,
  CertificationTemplateImportOptions,
  CertificationTemplateDeleteOptions,
} from './ops/cloud/iga/IgaCertificationTemplateOps';
export type {
  EventExportInterface,
  EventExportOptions,
  EventImportOptions,
} from './ops/cloud/iga/IgaEventOps';
export type {
  GlossarySchemaExportInterface,
  GlossarySchemaExportOptions,
  GlossarySchemaImportOptions,
} from './ops/cloud/iga/IgaGlossaryOps';
export type {
  RequestFormExportInterface,
  RequestFormExportOptions,
  RequestFormImportOptions,
} from './ops/cloud/iga/IgaRequestFormOps';
export type {
  RequestTypeExportInterface,
  RequestTypeExportOptions,
  RequestTypeImportOptions,
} from './ops/cloud/iga/IgaRequestTypeOps';

export type {
  ProgressIndicatorStatusType,
  ProgressIndicatorType,
} from './utils/Console';

export type {
  FileSetEntry,
  FileSetReader,
  VirtualFile,
  VirtualFileSet,
} from './utils/FileSetUtils';
