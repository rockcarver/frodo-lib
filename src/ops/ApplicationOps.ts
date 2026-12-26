import { v4 as uuidv4 } from 'uuid';
import { getAgentGroups } from '../api/AgentApi';
import { type IdObjectSkeletonInterface } from '../api/ApiTypes';
import { CircleOfTrustSkeleton } from '../api/CirclesOfTrustApi';
import {
  deleteApplicationGlossary,
  getApplicationGlossary,
  GlossarySchemaItemSkeleton,
  GlossarySkeleton,
  putApplicationGlossary,
} from '../api/cloud/iga/IgaGlossaryApi';
import {
  getRequestFormAssignments,
  RequestFormSkeleton,
} from '../api/cloud/iga/IgaRequestFormApi';
import { RequestTypeSkeleton } from '../api/cloud/iga/IgaRequestTypeApi';
import { type OAuth2ClientSkeleton } from '../api/OAuth2ClientApi';
import { Saml2ProviderSkeleton } from '../api/Saml2Api';
import { getScriptByName, type ScriptSkeleton } from '../api/ScriptApi';
import constants from '../shared/Constants';
import { State } from '../shared/State';
import { decode } from '../utils/Base64Utils';
import {
  createProgressIndicator,
  debugMessage,
  stopProgressIndicator,
  updateProgressIndicator,
} from '../utils/Console';
import {
  escapePlaceholders,
  serializeExportJson,
} from '../utils/ExportFileFormatUtils';
import { getMetadata } from '../utils/ExportImportUtils';
import {
  assertFileSetPath,
  isOneSafeSegment,
  sameOnAnyFileSystem,
  underscoredName,
} from '../utils/FileSetPathUtils';
import {
  buildFileSet,
  compareOrdinal,
  type FileSetReader,
  type VirtualFile,
} from '../utils/FileSetUtils';
import { getCurrentRealmName } from '../utils/ForgeRockUtils';
import { mergeDeep } from '../utils/JsonUtils';
import { escapeFilterValue } from '../utils/QueryFilterUtils';
import { encodeTargetName } from '../utils/RequestPathUtils';
import { createVariableNames } from '../utils/secrets/PullRule';
import {
  CirclesOfTrustExportInterface,
  exportCirclesOfTrust,
  importCirclesOfTrust,
  mergeCirclesOfTrustConfig,
  pushCirclesOfTrustConfig,
  readCirclesOfTrust,
  splitCirclesOfTrustConfig,
  updateCircleOfTrust,
} from './CirclesOfTrustOps';
import {
  deleteGlossarySchemaByNameAndObjectType,
  exportGlossarySchemaByNameAndObjectType,
  GlossarySchemaExportInterface,
  importGlossarySchemas,
  readGlossarySchemas,
} from './cloud/iga/IgaGlossaryOps';
import {
  deleteOrphanedRequestFormAssignments,
  deleteRequestForm,
  exportRequestForm,
  importRequestForms,
  readRequestForm,
} from './cloud/iga/IgaRequestFormOps';
import {
  deleteRequestType,
  readRequestType,
} from './cloud/iga/IgaRequestTypeOps';
import {
  CONNECTOR_TYPE,
  ConnectorEnableOptions,
  ConnectorExportInterface,
  ConnectorSkeleton,
  deleteConnector,
  disableConnector,
  enableConnector,
  exportConnector,
  importConnector,
  isConnectorEnabled,
  mergeConnectorDefinitionsConfig,
  pushConnectorDefinitionsConfig,
  readConnector,
  readConnectorEnabledStates,
  readConnectors,
  splitConnectorFileTexts,
} from './ConnectorOps';
import { FrodoError, isNotFoundError } from './FrodoError';
import { toPlainShape } from './internal/AgentFileShape';
import {
  keySetFillValues,
  redactedKeySetNotice,
  redactKeySets,
} from './internal/AgentKeySets';
import {
  assertEsvPlaceholdersInDataBeforeWrite,
  noteEsvNamesWrittenInFile,
  resetEsvNamesWrittenInFiles,
} from './internal/EsvPlaceholderPrecondition';
import { keepExactMatches } from './internal/ExactMatch';
import {
  inRealm,
  isCloudRootRealm,
  listedRealm,
  listFolderAsSpelled,
  mergeList,
  noFolderSentence,
  ownMemberOf,
  ownPlainMember,
  readFileSetJson,
  realmFolderIfName,
  realmOrderOf,
  realmsOfTree,
  realmsToVisit,
  refusalOfListId,
  runPerObject,
  selectionOf,
  selectionOfPull,
  selectorOrThrow,
  statusWords,
  withoutRequest,
  type RealmOrder,
} from './internal/FileSetEngine';
import { getManagedApplicationTypeOfRealm } from './internal/ManagedApplicationType';
import { itemsOfPage } from './internal/OperationNotAvailable';
import { copyOfPlainData } from './internal/PlainData';
import {
  checksumOf,
  ESV_NAME_LIMIT,
  isObject,
  shownInNotice,
} from './internal/SecretReferences';
import {
  applySecretRule,
  SecretRefusal,
  type SecretsOfObject,
} from './internal/SecretRuleStep';
import {
  createManagedObject,
  deleteManagedObject,
  queryManagedObjects,
  readManagedObject,
  readManagedObjects,
  updateManagedObject,
} from './ManagedObjectOps';
import {
  deleteMapping,
  mappingIdOf,
  MappingSkeleton,
  mergeConnectorMappingsConfig,
  pushConnectorMappingsConfig,
  readMappings,
  splitMappingsIntoFolder,
} from './MappingOps';
import {
  deleteOAuth2Client,
  exportOAuth2Client,
  getOAuth2ClientScriptReferences,
  importOAuth2Client,
  OAuth2ClientExportInterface,
  readOAuth2Client,
  updateOAuth2Client,
} from './OAuth2ClientOps';
import {
  type ConfigTypeDescriptor,
  type ExportMetaData,
  type ObjectSelector,
  type PullFinding,
  type PullResult,
  type PushOutcome,
  type ResultCallback,
} from './OpsTypes';
import { getRealms } from './RealmOps';
import {
  deleteSaml2Provider,
  exportSaml2Provider,
  getSaml2ProviderScriptReferences,
  importSaml2Provider,
  mergeSaml2ProvidersConfig,
  pushSaml2ProvidersConfig,
  readNamedProvider,
  readSaml2EntityIds,
  readSaml2Provider,
  Saml2ExportInterface,
  splitSaml2ProvidersConfig,
} from './Saml2Ops';
import {
  getLibraryScriptNames,
  mergeScriptsConfig,
  pushScriptsConfig,
  readScript,
  readScripts,
  splitScriptsConfig,
} from './ScriptOps';

const defaultFields = [
  'authoritative',
  'connectorId',
  'description',
  'icon',
  'mappingNames',
  'name',
  'ssoEntities',
  'templateName',
  'templateVersion',
  'uiConfig',
  'url',
];

// const allFields = defaultFields.concat(['members', 'owners', 'roles']);

export type Application = {
  /**
   * Create an empty application export template
   * @returns {ApplicationExportInterface} an empty application export template
   */
  createApplicationExportTemplate(): ApplicationExportInterface;
  /**
   * Get application managed object type
   * @returns {String} application managed object type in this realm
   */
  getRealmManagedApplication(): string;
  /**
   * Create application
   * @param {string} applicationId application id/name
   * @param {ApplicationGlossarySkeleton} applicationData application data
   * @returns {Promise<ApplicationGlossarySkeleton>} a promise that resolves to an application object
   */
  createApplication(
    applicationId: string,
    applicationData: ApplicationGlossarySkeleton
  ): Promise<ApplicationGlossarySkeleton>;
  /**
   * Read application
   * @param {string} applicationId application uuid
   * @returns {Promise<ApplicationSkeleton>} a promise that resolves to an application object
   */
  readApplication(applicationId: string): Promise<ApplicationSkeleton>;
  /**
   * Read application by name
   * @param {string} applicationName application name
   * @returns {Promise<ApplicationSkeleton>} a promise that resolves to an application object
   */
  readApplicationByName(applicationName: string): Promise<ApplicationSkeleton>;
  /**
   * Read all applications. Results are sorted aphabetically.
   * @returns {Promise<ApplicationSkeleton[]>} a promise that resolves to an array of application objects
   */
  readApplications(): Promise<ApplicationSkeleton[]>;
  /**
   * Update application
   * @param {string} applicationId application uuid
   * @param {ApplicationSkeleton} applicationData application data
   * @returns {Promise<ApplicationSkeleton>} a promise that resolves to an application object
   */
  updateApplication(
    applicationId: string,
    applicationData: ApplicationSkeleton
  ): Promise<ApplicationSkeleton>;
  /**
   * Delete application
   * @param {string} applicationId application uuid
   * @param {boolean} deep deep delete (remove dependencies)
   * @returns {Promise<ApplicationGlossarySkeleton>} a promise that resolves to an application object
   * @throws {FrodoError} If the application id leaves the route of the request. The request path guard of the library refuses it, and nothing is sent.
   */
  deleteApplication(
    applicationId: string,
    deep?: boolean
  ): Promise<ApplicationGlossarySkeleton>;
  /**
   * Delete application by name. Only an application whose name is the given name is deleted.
   * @param {string} applicationName application name
   * @param {boolean} deep deep delete (remove dependencies)
   * @returns {Promise<ApplicationGlossarySkeleton>} a promise that resolves to an application object
   * @throws {FrodoError} If no application has the name, or more than one has: nothing is deleted then. An application that the tenant lists with an id that leaves the route of the request is not deleted and counts as one that failed, as a delete that fails does: the request for it is refused.
   */
  deleteApplicationByName(
    applicationName: string,
    deep?: boolean
  ): Promise<ApplicationGlossarySkeleton>;
  /**
   * Delete all applications
   * @param {boolean} deep deep delete (remove dependencies)
   * @returns {Promise<ApplicationGlossarySkeleton[]>} a promise that resolves to an array of application objects
   * @throws {FrodoError} An application that the tenant lists with an id that leaves the route of the request is not deleted and counts as one that failed, as a delete that fails does: the request for it is refused.
   */
  deleteApplications(deep?: boolean): Promise<ApplicationGlossarySkeleton[]>;
  /**
   * Delete the objects an application owns: the OAuth2 client, the SAML entity providers (and their membership in circles of trust), the mappings and the connector that its record names. The record itself is not deleted (delete it first, with `deep` off, and pass the record that comes back), and the objects an application only shares (scripts, circles of trust, glossary schemas, request forms, request types) are never touched. An object that another application still names is kept. Every object is reported to the result callback once; a failure of one object does not stop the others and is not thrown.
   * @param {ApplicationSkeleton} applicationData the application record
   * @param {ApplicationOwnedDeleteOptions} options the ownership index to use (read once if not given) and the result callback
   * @returns {Promise<ApplicationOwnedObjectResult[]>} a promise that resolves to what happened to each owned object
   * @throws {FrodoError} An owned object whose id leaves the route of the request is not deleted and is reported as failed; the request for it is refused.
   */
  deleteApplicationOwnedObjects(
    applicationData: ApplicationSkeleton,
    options?: ApplicationOwnedDeleteOptions
  ): Promise<ApplicationOwnedObjectResult[]>;
  /**
   * Delete the objects an application owns, by application id. The application is read first, so it must still exist: to delete the record first, pass the record that deleteApplication returns to deleteApplicationOwnedObjects.
   * @param {string} applicationId application uuid
   * @param {ApplicationOwnedDeleteOptions} options the ownership index to use (read once if not given) and the result callback
   * @returns {Promise<ApplicationOwnedObjectResult[]>} a promise that resolves to what happened to each owned object
   * @throws {FrodoError} If the application id leaves the route of the request. The request path guard of the library refuses it, and nothing is sent.
   */
  deleteApplicationOwnedObjectsById(
    applicationId: string,
    options?: ApplicationOwnedDeleteOptions
  ): Promise<ApplicationOwnedObjectResult[]>;
  /**
   * Delete the objects an application owns, by application name. The application is read first, so it must still exist: to delete the record first, pass the record that deleteApplicationByName returns to deleteApplicationOwnedObjects. Only the objects of an application whose name is the given name are deleted.
   * @param {string} applicationName application name
   * @param {ApplicationOwnedDeleteOptions} options the ownership index to use (read once if not given) and the result callback
   * @returns {Promise<ApplicationOwnedObjectResult[]>} a promise that resolves to what happened to each owned object
   * @throws {FrodoError} If no application has the name, or more than one has: nothing is deleted then. An owned object whose id leaves the route of the request is not deleted and is reported as failed; the request for it is refused.
   */
  deleteApplicationOwnedObjectsByName(
    applicationName: string,
    options?: ApplicationOwnedDeleteOptions
  ): Promise<ApplicationOwnedObjectResult[]>;
  /**
   * Query applications
   * @param {string} filter CREST search filter
   * @param {string[]} fields array of fields to return
   */
  queryApplications(
    filter: string,
    fields?: string[]
  ): Promise<ApplicationSkeleton[]>;
  /**
   * Export application. The response can be saved to file as is.
   * @param {string} applicationId application uuid
   * @param {ApplicationExportOptions} options export options
   * @returns {Promise<ApplicationExportInterface>} Promise resolving to an ApplicationExportInterface object.
   */
  exportApplication(
    applicationId: string,
    options: ApplicationExportOptions
  ): Promise<ApplicationExportInterface>;
  /**
   * Export application by name. The response can be saved to file as is.
   * @param {string} applicationName application name
   * @param {ApplicationExportOptions} options export options
   * @returns {Promise<ApplicationExportInterface>} Promise resolving to an ApplicationExportInterface object.
   */
  exportApplicationByName(
    applicationName: string,
    options: ApplicationExportOptions
  ): Promise<ApplicationExportInterface>;
  /**
   * Export all applications. The response can be saved to file as is.
   * @param {ApplicationExportOptions} options export options
   * @param {ResultCallback<ApplicationGlossarySkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every application is passed to it as it happens (a failed application as an error that names it, with the reasons nested) and a failed application does not throw: the applications that could be exported are returned. The dependencies of a failed application that were read before it failed may still be in the export. Without it, the failures are collected and thrown as one error after every application was tried. Failing to read the applications always throws.
   * @returns {Promise<ApplicationExportInterface>} Promise resolving to an ApplicationExportInterface object.
   */
  exportApplications(
    options?: ApplicationExportOptions,
    resultCallback?: ResultCallback<ApplicationGlossarySkeleton>
  ): Promise<ApplicationExportInterface>;
  /**
   * Import application. The import data is usually read from an application export file. The import writes the configuration fields of the application with a PUT. A PUT that does not carry `members`, `owners` and `roles` leaves them as they are, so an import does not remove who has access.
   * @param {string} applicationId application uuid
   * @param {ApplicationExportInterface} importData application import data.
   * @param {ApplicationImportOptions} options import options (`deps`: also import the dependencies of the application)
   * @returns {Promise<ApplicationGlossarySkeleton>} Promise resolving to an application object.
   */
  importApplication(
    applicationId: string,
    importData: ApplicationExportInterface,
    options: ApplicationImportOptions
  ): Promise<ApplicationGlossarySkeleton>;
  /**
   * Import application by name. The import data is usually read from an application export file. The import writes the configuration fields of the application with a PUT. A PUT that does not carry `members`, `owners` and `roles` leaves them as they are, so an import does not remove who has access.
   * @param {string} applicationName application name
   * @param {ApplicationExportInterface} importData application import data.
   * @param {ApplicationImportOptions} options import options (`deps`: also import the dependencies of the application)
   * @returns {Promise<ApplicationGlossarySkeleton>} Promise resolving to an application object.
   */
  importApplicationByName(
    applicationName: string,
    importData: ApplicationExportInterface,
    options: ApplicationImportOptions
  ): Promise<ApplicationGlossarySkeleton>;
  /**
   * Import first application. The import data is usually read from an application export file. Only the first application of the import data is imported. The import writes the configuration fields of the application with a PUT. A PUT that does not carry `members`, `owners` and `roles` leaves them as they are, so an import does not remove who has access.
   * @param {ApplicationExportInterface} importData application import data.
   * @param {ApplicationImportOptions} options import options (`deps`: also import the dependencies of the application)
   * @returns {Promise<ApplicationGlossarySkeleton[]>} a promise resolving to an array that holds the imported application
   * @throws {FrodoError} If the import data holds no application, or the first application cannot be imported.
   */
  importFirstApplication(
    importData: ApplicationExportInterface,
    options: ApplicationImportOptions
  ): Promise<ApplicationGlossarySkeleton[]>;
  /**
   * Import applications. The import data is usually read from an application export file. The import writes the configuration fields of the application with a PUT. A PUT that does not carry `members`, `owners` and `roles` leaves them as they are, so an import does not remove who has access. Every application is tried: an application that cannot be imported does not stop the others.
   * @param {ApplicationExportInterface} importData application import data.
   * @param {ApplicationImportOptions} options import options (`deps`: also import the dependencies of the application)
   * @param {ResultCallback<ApplicationGlossarySkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every application is passed to it as it happens (a failed application as an error that names it, with the reasons nested) and a failed application does not throw: the applications that could be imported are returned. An application whose dependencies or glossary could not be imported is a failed application, although the application itself may have been written. Without it, the failures are collected and thrown as one error after every application was tried.
   */
  importApplications(
    importData: ApplicationExportInterface,
    options: ApplicationImportOptions,
    resultCallback?: ResultCallback<ApplicationGlossarySkeleton>
  ): Promise<ApplicationGlossarySkeleton[]>;
  /**
   * Read what an application is made of: every object that its record points to, and the scripts, circles of trust and (on Identity Governance tenants) glossary schemas, request forms and request types that those objects use.
   * Every reference says what it points to, whether the application owns it (it exists because of the application) or shares it (other applications can use it too), and where the reference comes from. References that could not be followed (the object does not exist, or could not be read) are listed as problems; they do not make the call fail.
   * @param {string} applicationId application uuid
   * @returns {Promise<ApplicationReferences>} a promise that resolves to the references of the application
   */
  readApplicationReferences(
    applicationId: string
  ): Promise<ApplicationReferences>;
  /**
   * Read what an application is made of, by application name. See readApplicationReferences.
   * @param {string} applicationName application name
   * @returns {Promise<ApplicationReferences>} a promise that resolves to the references of the application
   */
  readApplicationReferencesByName(
    applicationName: string
  ): Promise<ApplicationReferences>;
  /**
   * List the references that an application record holds itself: the OAuth2 client, the SAML entity providers, the connector and the mappings it names, all of them owned by the application. Nothing is read, so this works on a record that comes from a file as well as on one read from a tenant.
   * @param {ApplicationSkeleton} applicationData application record
   * @returns {ApplicationReference[]} the references in the record
   */
  getApplicationRecordReferences(
    applicationData: ApplicationSkeleton
  ): ApplicationReference[];
  /**
   * Build the ownership index from application records that you already have (read from a tenant or from files). Nothing is read. See readApplicationOwnership.
   * @param {ApplicationSkeleton[]} applications application records
   * @returns {ApplicationOwnership} which application owns which OAuth2 client, SAML provider, connector and mapping
   */
  getApplicationOwnership(
    applications: ApplicationSkeleton[]
  ): ApplicationOwnership;
  /**
   * Find the applications that own an object in an ownership index.
   * @param {ApplicationOwnership} ownership the ownership index
   * @param {ApplicationOwnedKind} kind what kind of object it is
   * @param {string} id the OAuth2 client id, the SAML entity id (decoded), the connector name or the mapping name
   * @returns {ApplicationOwner[]} the applications that name the object, empty if none does
   */
  getApplicationOwners(
    ownership: ApplicationOwnership,
    kind: ApplicationOwnedKind,
    id: string
  ): ApplicationOwner[];
  /**
   * Read which application owns which object in the current realm: every OAuth2 client, SAML provider, connector and mapping that an application record names. Reads the applications once and nothing else, because the owned objects are named in the records. An object that two applications name lists both of them as owners; what that means is up to the caller. Objects that applications only share (scripts, circles of trust and the like) are not indexed.
   * @returns {Promise<ApplicationOwnership>} a promise that resolves to the ownership index
   */
  readApplicationOwnership(): Promise<ApplicationOwnership>;
  /**
   * Validate an application: check that every object its record refers to, and every script, circle of trust and (on Identity Governance tenants) glossary schema, request form and request type that those objects use, exists. Reads only; no template is needed. One finding is returned for every reference that does not resolve or could not be checked.
   * @param {string} applicationId application uuid
   * @returns {Promise<ApplicationValidationFinding[]>} validation findings, empty if every reference resolves
   */
  validateApplication(
    applicationId: string
  ): Promise<ApplicationValidationFinding[]>;
  /**
   * Validate an application by name. See validateApplication.
   * @param {string} applicationName application name
   * @returns {Promise<ApplicationValidationFinding[]>} validation findings, empty if every reference resolves
   */
  validateApplicationByName(
    applicationName: string
  ): Promise<ApplicationValidationFinding[]>;
  /**
   * Validate all applications of the realm. See validateApplication. A reference that cannot be followed in one application does not stop the validation of the others.
   * @returns {Promise<ApplicationValidationFinding[]>} validation findings of all applications, empty if every reference resolves
   */
  validateApplications(): Promise<ApplicationValidationFinding[]>;
  /**
   * Read the status of an application. Only a provisioning application, one with a connector, has a status, and it is the state of its connector: `active` if the connector is enabled, `inactive` if it is disabled. Every other application, and one whose connector configuration does not exist, has status `none`.
   * @param {string} applicationId application uuid
   * @returns {Promise<ApplicationStatusResult>} a promise that resolves to the status of the application
   */
  readApplicationStatus(
    applicationId: string
  ): Promise<ApplicationStatusResult>;
  /**
   * Read the status of an application by name. See readApplicationStatus.
   * @param {string} applicationName application name
   * @returns {Promise<ApplicationStatusResult>} a promise that resolves to the status of the application
   */
  readApplicationStatusByName(
    applicationName: string
  ): Promise<ApplicationStatusResult>;
  /**
   * Read the status of every application of the realm: the applications are read once and the enabled state of all connectors in one more request. See readApplicationStatus.
   * @returns {Promise<ApplicationStatusResult[]>} a promise that resolves to the status of every application
   */
  readApplicationStatuses(): Promise<ApplicationStatusResult[]>;
  /**
   * Enable an application: enable its connector and wait until the connector answers its connection test (see ConnectorOps.enableConnector). An application without a connector has no status to change and is an error.
   * @param {string} applicationId application uuid
   * @param {ConnectorEnableOptions} options how long to wait for the connector to answer (milliseconds)
   * @returns {Promise<ApplicationStatusChangeResult>} a promise that resolves to the status of the application after the change
   */
  enableApplication(
    applicationId: string,
    options?: ConnectorEnableOptions
  ): Promise<ApplicationStatusChangeResult>;
  /**
   * Enable an application by name. See enableApplication.
   * @param {string} applicationName application name
   * @param {ConnectorEnableOptions} options how long to wait for the connector to answer (milliseconds)
   * @returns {Promise<ApplicationStatusChangeResult>} a promise that resolves to the status of the application after the change
   */
  enableApplicationByName(
    applicationName: string,
    options?: ConnectorEnableOptions
  ): Promise<ApplicationStatusChangeResult>;
  /**
   * Disable an application: disable its connector. An application without a connector has no status to change and is an error.
   * @param {string} applicationId application uuid
   * @returns {Promise<ApplicationStatusChangeResult>} a promise that resolves to the status of the application after the change
   */
  disableApplication(
    applicationId: string
  ): Promise<ApplicationStatusChangeResult>;
  /**
   * Disable an application by name. See disableApplication.
   * @param {string} applicationName application name
   * @returns {Promise<ApplicationStatusChangeResult>} a promise that resolves to the status of the application after the change
   */
  disableApplicationByName(
    applicationName: string
  ): Promise<ApplicationStatusChangeResult>;
  /**
   * Pull the applications as a file set: one folder for each application, `realms/<realm folder>/applications/<name>/` (the folder of the root realm is `root`), that holds everything that the application owns: `application.json` (the record without its ids and revisions, members, owners, roles and glossary), `oauth2-client.json` (the OAuth2 client in the plain shape), `saml/idp.json` and `saml/sp.json` (the SAML2 providers, `{ config, metadata }`; when both ids name one provider there is `saml/idp.json` only), `connector.json` (the connector definition) and `mappings/<mapping>/` (the mapping and its scripts). The scripts that the client and the providers use, with the libraries that they require, and the circles of trust of the providers are shared by applications: they are written where `pullScriptsConfig` and `pullCirclesOfTrustConfig` write them, each once, named over every script and circle of trust of the realm as those pulls name them (one whose file would be that of another is not written and is a finding), and the folders of those types are not owned. Another secret that the record or the client holds in the clear, such as a `password`, gets a variable `${APPLICATIONS_<REALM>_<NAME>_<PLACE>_<CHECKSUM>}` (`..._OAUTH2_CLIENT_<PLACE>...` for the client; the checksum stands for names that are not lower-case letters and digits) of the rule of the pull for secrets (`frodo.utils.secrets`), with a `notice` finding, and a push fills it from the value of that name; a secret that no variable can stand for leaves the object out with a finding. The `key` of the single sign-on (`ssoEntities.key`) of a SAML application is an id and no secret, and is written as it is. Default scripts are not written; glossary values, request forms and request types are not pulled. A secret is never written: a secret of a connector and of a SAML2 provider is a reference to an ESV, named as `pullConnectorDefinitionsConfig` and `pullSaml2ProvidersConfig` name it; the secret of the client of a confidential application is the placeholder `${APP_<REALM>_<NAME>_CLIENT_SECRET}`, and a key set that holds private or secret key material is `${APP_<REALM>_<NAME>_JWKSET}`, where `<REALM>` is the folder of the realm and `<NAME>` the name of the application, in upper case. A realm folder of letters and digits and a name of letters, digits and hyphens stay readable (each hyphen is an underscore); any other realm or name, and a variable that would be longer than 100 characters, ends with a checksum of the exact realm and name, so that two realms and names do not give one variable and a variable does not depend on what else is pulled. Two applications of a realm whose names differ only in case get no variable: the client that would need one is not written and a finding says so. The name of a folder is the name of the application with `_` for every character that a file name cannot hold, shortened with a checksum of the complete name when it does not fit; two applications whose folders are one on a file system that ignores case or Unicode form are a `collision` finding for the later one, which gets no files. An application record that holds an id that a request cannot have (or is not plain data) is a `refused` finding, has no files, and no request is sent for its objects. What an application names and cannot be read, or does not exist, is a finding `<realm folder>/<name>`: the rest of the application is written and its folder is not owned. A realm that cannot be read is a finding that names its folder, and the other realms are still pulled; a list of realms that cannot be read is one `unreadable` finding that names the list (`realms`). The set owns the folder `realms/<realm folder>/applications` of a realm whose applications were all pulled completely, so that a caller that cleans owned folders removes the folders of applications that the tenant no longer has; otherwise it owns the folder of each application that was pulled completely. The root realm of a Cloud deployment has no applications and no request is sent for it. The requests are one list of the applications of each realm; for each application the reads of `readApplicationReferences`, and the reads of the objects that it owns and shares. Besides the reads of the references, however many applications use them: every connector definition is read once (the request of `pullConnectorDefinitionsConfig`, so that the references of the secrets have the names that it gives them), the mappings are listed once, and the scripts and the circles of trust of a realm are listed once for each realm that uses one (the requests of `pullScriptsConfig` and `pullCirclesOfTrustConfig`). Nothing is written: the caller writes the file set where it wants it.
   * @param {string} realm Optional. The one realm to pull; every realm of the deployment when it is left out
   * @param {ObjectSelector} select Optional. The one application to pull, `{ id }` or `{ name }`: the list of the applications is read as for all of them, and only the selected application is read further, so that the folders and variables that two applications would share are decided as in a pull of all of them. The set owns the folder of the application only, and a realm that was read and has no such application is an `unreadable` finding. A selection that is not one of the two is one `refused` finding and no request
   * @returns {Promise<PullResult>} the file set, and the findings
   */
  pullApplicationsConfig(
    realm?: string,
    select?: ObjectSelector
  ): Promise<PullResult>;
  /**
   * Push the applications of a file set, in the folders that `pullApplicationsConfig` writes. Each folder `realms/<realm folder>/applications/<name>/` is one application, known by the `name` of its `application.json` and never by the name of its folder. It is matched by that name with the applications of its realm: one that has the name is updated under its id with what the file holds (who has access, the owners, the roles and the glossary are never written), and when none has it the application is created with a new id. Of two folders whose records have one name the later one is not written, and neither is a folder whose name two applications of the realm have. Everything of one application is read and checked before anything of it is written: every file that the record names has to be there (`oauth2-client.json`, `saml/idp.json`, `saml/sp.json` when the service provider is another one than the identity provider, `connector.json` and `mappings/<mapping>/`); every placeholder is filled from the values that the state holds, and one without a value is an error that names it; a file that names another object than the record (the client, an entity id, the connector) refuses the application; and so does an ESV that the record or an object of it names and that the tenant does not hold (the text of a script is checked when the script is written). Then it is written, in this order: the scripts that the client and the providers use, each library that they require first, from `realms/<realm folder>/scripts/` (a script that is in no file is left as the tenant has it); the connector; its mappings (a mapping of the `sync` configuration is put into it without changing the other entries); the OAuth2 client, whose `userpassword` is sent as `coreOAuth2ClientConfig.userpassword`, the member that holds the secret of a client (only a text that is not empty is a secret. A client that needs one and has none in its file refuses the application, with nothing written for it, because the write replaces the client and the secret that the tenant holds may not survive it. A public client needs none, and neither does a client that authenticates with `none`, `private_key_jwt`, `tls_client_auth` or `self_signed_tls_client_auth` and signs and encrypts no token with its secret. What decides is what the client is once its file is written: what the file states, else what the agent group that the file names holds, else what the client of the tenant inherits, a value that the client of the tenant has of its own not being kept by a file that leaves it out. What cannot be told counts as needing the secret, and so does a group or a client that cannot be read; the message says why); the SAML2 providers (hosted or remote as the record says, else the identity provider is hosted and the service provider is remote); the circles of trust in the files of the realm that list a provider, which only gain members; and last the record. A step is the push of one type and writes every object of the step that it can; when one of them fails, no later step is taken, the record is not written, and what was written stays. Nothing is deleted. The root realm of a Cloud deployment has no applications. Each object is written by the write of its own type: the scripts, the connector, the mappings, the providers and the circles of trust as `pushScriptsConfig`, `pushConnectorDefinitionsConfig`, `pushConnectorMappingsConfig`, `pushSaml2ProvidersConfig` and `pushCirclesOfTrustConfig` write them.
   * @param {FileSetReader} reader the reader of the file set
   * @param {string} realm Optional. The one realm to push; every realm that the file set has a folder for when it is left out
   * @param {ObjectSelector} select Optional. The one application to push, `{ name }`, or `{ id }` of an application of the tenant (the applications of the realm are listed, and the folder with its name is pushed). A folder that cannot be read is left alone when the selected application is in another one
   * @param {RealmOrder} realmOrder Optional. The order of the realms when no one realm is asked for: `realm-name` (the default) or `folder-name`
   * @returns {Promise<PushOutcome[]>} one outcome for each folder: `<realm folder>/<name of the application>`, or the path of the record of a folder that cannot be used
   * @throws {FrodoError} if the reader cannot list the folder `realms`, `realmOrder` is none of the two orders, or the selection is refused
   */
  pushApplicationsConfig(
    reader: FileSetReader,
    realm?: string,
    select?: ObjectSelector,
    realmOrder?: RealmOrder
  ): Promise<PushOutcome[]>;
};

export default (state: State): Application => {
  return {
    createApplicationExportTemplate(): ApplicationExportInterface {
      return createApplicationExportTemplate({ state });
    },
    getRealmManagedApplication() {
      return getRealmManagedApplication({ state });
    },
    async createApplication(
      applicationId: string,
      applicationData: ApplicationGlossarySkeleton
    ): Promise<ApplicationGlossarySkeleton> {
      return createApplication({
        applicationId,
        applicationData,
        state,
      });
    },
    async readApplication(
      applicationId: string,
      fields = defaultFields
    ): Promise<ApplicationSkeleton> {
      return readApplication({ applicationId, fields, state });
    },
    async readApplicationByName(
      applicationName: string,
      fields = defaultFields
    ): Promise<ApplicationSkeleton> {
      return readApplicationByName({ applicationName, fields, state });
    },
    async readApplications(): Promise<ApplicationSkeleton[]> {
      return readApplications({ state });
    },
    async updateApplication(
      applicationId: string,
      moData: IdObjectSkeletonInterface
    ): Promise<ApplicationSkeleton> {
      return updateApplication({
        applicationId,
        applicationData: moData,
        state,
      });
    },
    async deleteApplication(
      applicationId: string,
      deep = true
    ): Promise<ApplicationGlossarySkeleton> {
      return deleteApplication({ applicationId, options: { deep }, state });
    },
    async deleteApplicationByName(
      applicationName: string,
      deep = true
    ): Promise<ApplicationGlossarySkeleton> {
      return deleteApplicationByName({
        applicationName,
        options: { deep },
        state,
      });
    },
    async deleteApplications(
      deep = true
    ): Promise<ApplicationGlossarySkeleton[]> {
      return deleteApplications({ options: { deep }, state });
    },
    async deleteApplicationOwnedObjects(
      applicationData: ApplicationSkeleton,
      options: ApplicationOwnedDeleteOptions = {}
    ): Promise<ApplicationOwnedObjectResult[]> {
      return deleteApplicationOwnedObjects({
        applicationData,
        ownership: options.ownership,
        resultCallback: options.resultCallback,
        state,
      });
    },
    async deleteApplicationOwnedObjectsById(
      applicationId: string,
      options: ApplicationOwnedDeleteOptions = {}
    ): Promise<ApplicationOwnedObjectResult[]> {
      return deleteApplicationOwnedObjectsById({
        applicationId,
        ownership: options.ownership,
        resultCallback: options.resultCallback,
        state,
      });
    },
    async deleteApplicationOwnedObjectsByName(
      applicationName: string,
      options: ApplicationOwnedDeleteOptions = {}
    ): Promise<ApplicationOwnedObjectResult[]> {
      return deleteApplicationOwnedObjectsByName({
        applicationName,
        ownership: options.ownership,
        resultCallback: options.resultCallback,
        state,
      });
    },
    async queryApplications(
      filter: string,
      fields: string[] = defaultFields
    ): Promise<ApplicationSkeleton[]> {
      return queryApplications({ filter, fields, state });
    },
    async exportApplication(
      applicationId: string,
      options: ApplicationExportOptions
    ): Promise<ApplicationExportInterface> {
      return exportApplication({ applicationId, options, state });
    },
    async exportApplicationByName(
      applicationName: string,
      options: ApplicationExportOptions
    ): Promise<ApplicationExportInterface> {
      return exportApplicationByName({ applicationName, options, state });
    },
    async exportApplications(
      options: ApplicationExportOptions = { deps: true, useStringArrays: true },
      resultCallback?: ResultCallback<ApplicationGlossarySkeleton>
    ): Promise<ApplicationExportInterface> {
      return exportApplications({ options, resultCallback, state });
    },
    async importApplication(
      applicationId: string,
      importData: ApplicationExportInterface,
      options: ApplicationImportOptions
    ): Promise<ApplicationGlossarySkeleton> {
      return importApplication({ applicationId, importData, options, state });
    },
    async importApplicationByName(
      applicationName: string,
      importData: ApplicationExportInterface,
      options: ApplicationImportOptions
    ): Promise<ApplicationGlossarySkeleton> {
      return importApplicationByName({
        applicationName,
        importData,
        options,
        state,
      });
    },
    async importFirstApplication(
      importData: ApplicationExportInterface,
      options: ApplicationImportOptions
    ): Promise<ApplicationGlossarySkeleton[]> {
      return [await importFirstApplication({ importData, options, state })];
    },
    async importApplications(
      importData: ApplicationExportInterface,
      options: ApplicationImportOptions,
      resultCallback?: ResultCallback<ApplicationGlossarySkeleton>
    ): Promise<ApplicationGlossarySkeleton[]> {
      return importApplications({ importData, options, resultCallback, state });
    },
    async readApplicationReferences(
      applicationId: string
    ): Promise<ApplicationReferences> {
      return readApplicationReferences({ applicationId, state });
    },
    async readApplicationReferencesByName(
      applicationName: string
    ): Promise<ApplicationReferences> {
      return readApplicationReferencesByName({ applicationName, state });
    },
    getApplicationRecordReferences(
      applicationData: ApplicationSkeleton
    ): ApplicationReference[] {
      return getApplicationRecordReferences(applicationData);
    },
    getApplicationOwnership(
      applications: ApplicationSkeleton[]
    ): ApplicationOwnership {
      return getApplicationOwnership(applications);
    },
    getApplicationOwners(
      ownership: ApplicationOwnership,
      kind: ApplicationOwnedKind,
      id: string
    ): ApplicationOwner[] {
      return getApplicationOwners(ownership, kind, id);
    },
    async readApplicationOwnership(): Promise<ApplicationOwnership> {
      return readApplicationOwnership({ state });
    },
    async validateApplication(
      applicationId: string
    ): Promise<ApplicationValidationFinding[]> {
      return validateApplication({ applicationId, state });
    },
    async validateApplicationByName(
      applicationName: string
    ): Promise<ApplicationValidationFinding[]> {
      return validateApplicationByName({ applicationName, state });
    },
    async validateApplications(): Promise<ApplicationValidationFinding[]> {
      return validateApplications({ state });
    },
    async readApplicationStatus(
      applicationId: string
    ): Promise<ApplicationStatusResult> {
      return readApplicationStatus({ applicationId, state });
    },
    async readApplicationStatusByName(
      applicationName: string
    ): Promise<ApplicationStatusResult> {
      return readApplicationStatusByName({ applicationName, state });
    },
    async readApplicationStatuses(): Promise<ApplicationStatusResult[]> {
      return readApplicationStatuses({ state });
    },
    async enableApplication(
      applicationId: string,
      options?: ConnectorEnableOptions
    ): Promise<ApplicationStatusChangeResult> {
      return enableApplication({ applicationId, options, state });
    },
    async enableApplicationByName(
      applicationName: string,
      options?: ConnectorEnableOptions
    ): Promise<ApplicationStatusChangeResult> {
      return enableApplicationByName({ applicationName, options, state });
    },
    async disableApplication(
      applicationId: string
    ): Promise<ApplicationStatusChangeResult> {
      return disableApplication({ applicationId, state });
    },
    async disableApplicationByName(
      applicationName: string
    ): Promise<ApplicationStatusChangeResult> {
      return disableApplicationByName({ applicationName, state });
    },
    async pullApplicationsConfig(
      realm?: string,
      select?: ObjectSelector
    ): Promise<PullResult> {
      return pullApplicationsConfig({ realm, select, state });
    },
    async pushApplicationsConfig(
      reader: FileSetReader,
      realm?: string,
      select?: ObjectSelector,
      realmOrder?: RealmOrder
    ): Promise<PushOutcome[]> {
      return pushApplicationsConfig({
        reader,
        realm,
        select,
        realmOrder,
        state,
      });
    },
  };
};

/**
 * A relationship of an application to a managed object, such as a user.
 * The runtime access data (`members`, `owners`, `roles`) are references by id: they differ per environment.
 */
export type ApplicationRelationship = {
  _ref: string;
  _refResourceCollection: string;
  _refResourceId: string;
  _refProperties?: {
    _id?: string;
    _rev?: string;
    [key: string]: unknown;
  };
};

/**
 * The pointers from an application to the objects that implement its sign-on. Which keys are present depends on the
 * template type of the application; provisioning and bookmark applications have none.
 */
export type ApplicationSsoEntities = {
  /** OIDC (web, native, service): id of the OAuth2 client of the application */
  oidcId?: string;
  /** OIDC (usually), SAML and WS-Fed */
  idpLoginUrl?: string;
  /** SAML and WS-Fed */
  domain?: string;
  /** SAML */
  idpLocation?: string;
  /** SAML: entity id of the identity provider, base64 encoded without padding */
  idpPrivateId?: string;
  /** SAML */
  key?: string;
  /** SAML */
  spLocation?: string;
  /** SAML: entity id of the service provider, base64 encoded without padding */
  spPrivateId?: string;
  /** WS-Fed */
  pfApcId?: string;
  /** WS-Fed */
  pfIdpAdapterId?: string;
  /** WS-Fed */
  pfPolicyId?: string;
  /** WS-Fed */
  pfSigningCertId?: string;
  /** WS-Fed */
  pfSpConnectionId?: string;
  /**
   * @deprecated No application record has this key; the service provider entity id is `spPrivateId`. Kept so code that
   * names it still compiles.
   */
  spPrivate?: string;
};

export type ApplicationSkeleton = IdObjectSkeletonInterface & {
  authoritative: boolean;
  connectorId: string;
  description: string;
  icon: string;
  mappingNames: string[];
  /** Not read by default: the fields are only returned when asked for */
  members?: ApplicationRelationship[];
  name: string;
  /** Not read by default: the fields are only returned when asked for */
  owners?: ApplicationRelationship[];
  /** Not read by default: the fields are only returned when asked for */
  roles?: ApplicationRelationship[];
  ssoEntities?: ApplicationSsoEntities;
  templateName: string;
  templateVersion: string;
  uiConfig: object;
  url: string;
};

export type ApplicationGlossarySkeleton = ApplicationSkeleton & {
  glossary?: GlossarySkeleton;
};

/**
 * The kinds of object an application can refer to.
 */
export type ApplicationReferenceKind =
  | 'oauth2Client'
  | 'saml2Provider'
  | 'circleOfTrust'
  | 'connector'
  | 'mapping'
  | 'script'
  | 'glossarySchema'
  | 'requestForm'
  | 'requestType';

/**
 * A reference that points to something that exists because of the application
 * is `owned`; a reference to something other applications can use as well is
 * `shared`.
 */
export type ApplicationReferenceOwnership = 'owned' | 'shared';

/**
 * One thing an application is made of.
 */
export interface ApplicationReference {
  /** What kind of object the reference points to. */
  kind: ApplicationReferenceKind;
  /**
   * How the object is addressed: the OAuth2 client id, the SAML entity id, the circle of trust id, the connector name, the mapping name, the script id, the glossary schema name, the request form id or the request type id. A library script that could not be found is addressed by the name it is required by.
   */
  id: string;
  /** The name of the object, where it is not the id and was read (scripts). */
  name?: string;
  /** For scripts: whether it is one of the default scripts of the platform. */
  isDefault?: boolean;
  /**
   * `owned`: the object exists because of the application (the OAuth2 client of an OIDC application, the SAML entity providers, the connector and the mappings of the record). `shared`: other applications can use it as well (scripts, circles of trust, glossary schemas, request forms, request types).
   */
  ownership: ApplicationReferenceOwnership;
  /**
   * Where the reference comes from: the field of the application record (`ssoEntities.oidcId`, `ssoEntities.idpPrivateId`, `ssoEntities.spPrivateId`, `connectorId`, `mappingNames`), or the field or lookup of the object it was found in (`overrideOAuth2ClientConfig.accessTokenModificationScript`, `identityProvider.advanced.idpAdapter.idpAdapterScript`, `trustedProviders`, `require`, `glossary`, `requestFormAssignments`).
   */
  from: string;
  /** The reference this one was found through. Not set for the references in the application record. */
  via?: { kind: ApplicationReferenceKind; id: string };
}

/**
 * A reference that could not be followed.
 */
export interface ApplicationReferenceProblem {
  /** The reference that could not be followed. Not set when a whole class of references could not be listed (for example the circles of trust). */
  reference?: ApplicationReference;
  /** The kind of object that was not found or could not be read. */
  kind: ApplicationReferenceKind;
  /** `missing`: the object does not exist. `unreadable`: it could not be read, so nothing is known about it or about what it refers to. */
  reason: 'missing' | 'unreadable';
  /** The error, for `unreadable`. */
  error?: FrodoError;
}

/**
 * What an application is made of.
 */
export interface ApplicationReferences {
  /** Application uuid. */
  applicationId: string;
  /** Application name. */
  applicationName: string;
  /** Every thing the application refers to, directly or through another object, without duplicates. The ones in the application record come first. */
  references: ApplicationReference[];
  /** The references that could not be followed. */
  problems: ApplicationReferenceProblem[];
}

/**
 * The kinds of object an application owns: they exist because of the application, and its record names them. The
 * kinds an application only shares (scripts, circles of trust, glossary schemas, request forms and request types)
 * are not owned by any one application.
 */
export type ApplicationOwnedKind = Extract<
  ApplicationReferenceKind,
  'oauth2Client' | 'saml2Provider' | 'connector' | 'mapping'
>;

/**
 * An application that owns an object.
 */
export interface ApplicationOwner {
  /** Application uuid. Not set for a record without `_id`, such as a record read from a file. */
  applicationId?: string;
  /** Application name: the identity of an application across environments. */
  applicationName: string;
}

/**
 * An owned object and the applications that name it.
 */
export interface ApplicationOwnershipEntry {
  /** What kind of object it is. */
  kind: ApplicationOwnedKind;
  /** How the object is addressed: the OAuth2 client id, the SAML entity id (decoded), the connector name or the mapping name. */
  id: string;
  /**
   * Every application whose record names the object, ordered by name. Normally one. The library does not decide what it
   * means when there are several: that is up to the caller.
   */
  owners: ApplicationOwner[];
}

/**
 * Which application owns which object: every OAuth2 client, SAML provider, connector and mapping that an application
 * record names. An object that no application names is not in the index.
 */
export interface ApplicationOwnership {
  /** The owned objects, ordered by kind and id. */
  entries: ApplicationOwnershipEntry[];
}

/**
 * What happened to one object that an application owns when its owned objects were deleted:
 * `deleted`, `kept` because another application still names it, or `failed`.
 */
export type ApplicationOwnedObjectOutcome = 'deleted' | 'kept' | 'failed';

/**
 * The result for one owned object.
 */
export interface ApplicationOwnedObjectResult {
  /** What kind of object it is. */
  kind: ApplicationOwnedKind;
  /** How the object is addressed: the OAuth2 client id, the SAML entity id (decoded), the connector name or the mapping name. */
  id: string;
  /** What happened to it. */
  outcome: ApplicationOwnedObjectOutcome;
  /** `kept` only: the other applications that still name the object. */
  owners?: ApplicationOwner[];
  /** `failed` only: what went wrong. */
  error?: FrodoError;
}

/**
 * Options of deleting the objects an application owns.
 */
export interface ApplicationOwnedDeleteOptions {
  /**
   * Which application owns which object, as read by readApplicationOwnership. An object that an application other than the one being deleted names is kept. If it is not given, the ownership is read once for the realm, so that the safe behaviour is the default.
   */
  ownership?: ApplicationOwnership;
  /**
   * Called once for every owned object, in the order they are deleted: `(undefined, result)` for a deleted or kept object, `(error, result)` for a failed one (the result names the object), so that a caller can run every removal as one operation.
   */
  resultCallback?: ResultCallback<ApplicationOwnedObjectResult>;
}

/**
 * Stable validation codes of applications.
 *
 * | Code | The application refers to... |
 * | --- | --- |
 * | MISSING_OAUTH2_CLIENT | an OAuth2 client that does not exist. |
 * | MISSING_SAML2_PROVIDER | a SAML entity provider that does not exist. |
 * | MISSING_CONNECTOR | a connector that does not exist. |
 * | MISSING_MAPPING | a mapping that does not exist. |
 * | MISSING_SCRIPT | a script that does not exist, directly or as a library script. |
 * | MISSING_GLOSSARY_SCHEMA | a glossary schema that does not exist (Identity Governance). |
 * | MISSING_REQUEST_FORM | a request form that does not exist (Identity Governance). |
 * | MISSING_REQUEST_TYPE | a request type that does not exist (Identity Governance). |
 * | UNREADABLE_REFERENCE | something that could not be read, so it could not be checked. |
 */
export type ApplicationValidationCode =
  | 'MISSING_OAUTH2_CLIENT'
  | 'MISSING_SAML2_PROVIDER'
  | 'MISSING_CONNECTOR'
  | 'MISSING_MAPPING'
  | 'MISSING_SCRIPT'
  | 'MISSING_GLOSSARY_SCHEMA'
  | 'MISSING_REQUEST_FORM'
  | 'MISSING_REQUEST_TYPE'
  | 'UNREADABLE_REFERENCE';

/**
 * An application validation result.
 */
export interface ApplicationValidationFinding {
  /** Stable identifier for the validation rule that produced this finding. */
  code: ApplicationValidationCode;
  /** `error`: the application will not work as configured. */
  severity: 'error' | 'warning';
  /** Application uuid. */
  applicationId: string;
  /** Application name. */
  applicationName: string;
  /** Human-readable explanation. */
  message: string;
  /** The kind of object that was not found or could not be read. Not set when the application as a whole could not be validated. */
  referenceKind?: ApplicationReferenceKind;
  /** The id of the reference, when there is one (see {@link ApplicationReference.id}). */
  referenceId?: string;
  /** Where the reference comes from (see {@link ApplicationReference.from}). */
  from?: string;
}

/**
 * Export format for applications
 */
export interface ApplicationExportInterface {
  /**
   * Metadata
   */
  meta?: ExportMetaData;
  /**
   * Managed applications
   */
  managedApplication: Record<string, ApplicationGlossarySkeleton>;
  /**
   * Scripts
   */
  script?: Record<string, ScriptSkeleton>;
  /**
   * OAuth2 clients
   */
  application?: Record<string, OAuth2ClientSkeleton>;
  /**
   * Saml providers, circles of trust, and metadata
   */
  saml?: {
    hosted?: Record<string, Saml2ProviderSkeleton>;
    remote?: Record<string, Saml2ProviderSkeleton>;
    metadata?: Record<string, string[]>;
    cot?: Record<string, CircleOfTrustSkeleton>;
  };
  /**
   * connectors
   */
  connector?: Record<string, ConnectorSkeleton>;
  /**
   * mappings
   */
  mapping?: Record<string, MappingSkeleton>;
  /**
   * Glossary Schema
   */
  glossarySchema?: Record<string, GlossarySchemaItemSkeleton<any>>;
  /*
   * Request forms
   */
  requestForm?: Record<string, RequestFormSkeleton>;
  /*
   * Request types
   */
  requestType?: Record<string, RequestTypeSkeleton>;
}

/**
 * Application export options
 */
export type ApplicationExportOptions = {
  /**
   * Include the dependencies of the application: scripts, OAuth2 clients, SAML providers and circles of trust,
   * connectors and mappings, and on Identity Governance tenants the glossary schema, request forms and request types.
   */
  deps: boolean;
  /**
   * Use string arrays to store multi-line text in scripts.
   */
  useStringArrays: boolean;
};

/**
 * Application import options
 */
export type ApplicationImportOptions = {
  /**
   * Import the dependencies of the application: scripts, OAuth2 clients, SAML providers and circles of trust,
   * connectors and mappings, and on Identity Governance tenants the glossary schema, request forms and request types.
   */
  deps: boolean;
};

export function createApplicationExportTemplate({
  state,
}: {
  state: State;
}): ApplicationExportInterface {
  return {
    meta: getMetadata({ state }),
    managedApplication: {},
  } as ApplicationExportInterface;
}

export function getRealmManagedApplication({ state }: { state: State }) {
  return getManagedApplicationTypeOfRealm({
    realmName: getCurrentRealmName(state),
    state,
  });
}

export async function createApplication({
  applicationId,
  applicationData,
  state,
}: {
  applicationId: string;
  applicationData: ApplicationGlossarySkeleton;
  state: State;
}): Promise<ApplicationGlossarySkeleton> {
  try {
    const glossary = applicationData.glossary;
    const moData = { ...applicationData };
    delete moData.glossary;
    const application = (await createManagedObject({
      type: getRealmManagedApplication({ state }),
      id: applicationId,
      moData,
      state,
    })) as ApplicationGlossarySkeleton;
    if (glossary && state.getIsIGA()) {
      application.glossary = await putApplicationGlossary({
        applicationId,
        glossaryData: glossary,
        state,
      });
    }
    return application;
  } catch (error) {
    throw new FrodoError(
      `Error creating ${getCurrentRealmName(state) + ' realm'} application ${applicationId}`,
      error
    );
  }
}

export async function readApplication({
  applicationId,
  fields = defaultFields,
  state,
}: {
  applicationId: string;
  fields?: string[];
  state: State;
}): Promise<ApplicationSkeleton> {
  try {
    const application = await readManagedObject({
      type: getRealmManagedApplication({ state }),
      id: applicationId,
      fields,
      state,
    });
    return application as ApplicationSkeleton;
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} application ${applicationId}`,
      error
    );
  }
}

export async function readApplicationByName({
  applicationName,
  fields = defaultFields,
  state,
}: {
  applicationName: string;
  fields?: string[];
  state: State;
}): Promise<ApplicationSkeleton> {
  try {
    const applications = await queryApplications({
      filter: `name eq '${escapeFilterValue(applicationName, "'")}'`,
      fields,
      state,
    });
    switch (applications.length) {
      case 1:
        return applications[0];
      case 0:
        throw new Error(
          `${getCurrentRealmName(state) + ' realm'} application '${applicationName}' not found`
        );
      default:
        throw new Error(
          `${applications.length} ${getCurrentRealmName(state) + ' realm'} applications '${applicationName}' found`
        );
    }
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} application ${applicationName}`,
      error
    );
  }
}

export async function readApplications({
  fields = defaultFields,
  state,
}: {
  fields?: string[];
  state: State;
}): Promise<ApplicationSkeleton[]> {
  try {
    if (
      // there are no application objects in the root realm in an AIC deployment
      state.getDeploymentType() === constants.CLOUD_DEPLOYMENT_TYPE_KEY &&
      getCurrentRealmName(state) === '/'
    ) {
      return [];
    } else {
      const applications = await readManagedObjects({
        type: getRealmManagedApplication({ state }),
        fields,
        state,
      });
      return applications as ApplicationSkeleton[];
    }
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} applications`,
      error
    );
  }
}

export async function updateApplication({
  applicationId,
  applicationData,
  state,
}: {
  applicationId: string;
  applicationData: IdObjectSkeletonInterface;
  state: State;
}): Promise<ApplicationSkeleton> {
  try {
    const application = await updateManagedObject({
      type: getRealmManagedApplication({ state }),
      id: applicationId,
      moData: applicationData,
      state,
    });
    return application as ApplicationSkeleton;
  } catch (error) {
    throw new FrodoError(
      `Error updating ${getCurrentRealmName(state) + ' realm'} application ${applicationId}`,
      error
    );
  }
}

function isOidcApplication(applicationData: ApplicationSkeleton): boolean {
  return applicationData.ssoEntities?.oidcId ? true : false;
}

function getOAuth2ClientId(applicationData: ApplicationSkeleton): string {
  return applicationData.ssoEntities?.oidcId;
}

function isSaml2Application(applicationData: ApplicationSkeleton): boolean {
  return applicationData.ssoEntities?.idpPrivateId ? true : false;
}

function getSaml2IdpEntityId(applicationData: ApplicationSkeleton): string {
  return decode(applicationData.ssoEntities?.idpPrivateId);
}

function getSaml2SpEntityId(applicationData: ApplicationSkeleton): string {
  return decode(applicationData.ssoEntities?.spPrivateId);
}

function getGlossarySchemaNames(
  applicationData: ApplicationGlossarySkeleton
): string[] {
  return Object.keys(applicationData.glossary);
}

async function getRequestFormIds(
  applicationData: ApplicationGlossarySkeleton,
  state?: State,
  importData?: ApplicationExportInterface
): Promise<string[]> {
  if (importData) {
    return Object.values(importData.requestForm)
      .filter(
        (f) =>
          f.assignments &&
          f.assignments.some((a) =>
            a.objectId.startsWith(`application/${applicationData._id}`)
          )
      )
      .map((f) => f.id);
  } else if (state) {
    return (
      await getRequestFormAssignments({
        applicationId: applicationData._id,
        state,
      })
    ).map((a) => a.formId);
  } else {
    return [];
  }
}

function isProvisioningApplication(
  applicationData: ApplicationSkeleton
): boolean {
  return applicationData.connectorId ? true : false;
}

function getConnectorId(applicationData: ApplicationSkeleton): string {
  return applicationData.connectorId;
}

async function exportDependencies({
  applicationData,
  options,
  exportData,
  state,
}: {
  applicationData: ApplicationGlossarySkeleton;
  options: ApplicationExportOptions;
  exportData: ApplicationExportInterface;
  state: State;
}) {
  try {
    debugMessage({
      message: `ApplicationOps.exportDependencies: start [application=${applicationData['name']}]`,
      state,
    });
    // oauth2clients
    if (isOidcApplication(applicationData)) {
      const clientId = getOAuth2ClientId(applicationData);
      const clientData = await exportOAuth2Client({
        clientId,
        options: {
          deps: options.deps,
          useStringArrays: options.useStringArrays,
        },
        state,
      });
      exportData = mergeDeep(exportData, clientData);
    }
    // saml entity providers and circles of trust
    if (isSaml2Application(applicationData)) {
      // saml IDPs
      const saml2IdpId = getSaml2IdpEntityId(applicationData);
      if (saml2IdpId) {
        const saml2IdpData = await exportSaml2Provider({
          entityId: saml2IdpId,
          state,
        });
        exportData = mergeDeep(exportData, saml2IdpData);
      }
      // saml SPs
      const saml2SpId = getSaml2SpEntityId(applicationData);
      if (saml2SpId) {
        const saml2SpData = await exportSaml2Provider({
          entityId: saml2SpId,
          state,
        });
        exportData = mergeDeep(exportData, saml2SpData);
      }
      // circles of trust
      const cotData = await exportCirclesOfTrust({
        entityProviders: [saml2IdpId, saml2SpId],
        options: { indicateProgress: false },
        state,
      });
      exportData = mergeDeep(exportData, cotData);
    }
    // connectors and mappings
    if (isProvisioningApplication(applicationData)) {
      const connectorId = getConnectorId(applicationData);
      if (connectorId) {
        debugMessage({
          message: `ApplicationOps.exportDependencies: application=${applicationData['name']}, connector=${connectorId}`,
          state,
        });
        const connectorData = await exportConnector({
          connectorId,
          options: { deps: true, useStringArrays: true },
          state,
        });
        exportData = mergeDeep(exportData, connectorData);
      }
    }
    // glossary schema
    if (state.getIsIGA() && applicationData.glossary) {
      const names = getGlossarySchemaNames(applicationData);
      for (const glossaryName of names) {
        exportData = mergeDeep(
          exportData,
          await exportGlossarySchemaByNameAndObjectType({
            glossaryName,
            objectType: constants.GLOSSARY_APPLICATION_OBJECT_TYPE,
            state,
          })
        );
      }
    }
    // request types/forms
    if (state.getIsIGA()) {
      const ids = await getRequestFormIds(applicationData, state);
      for (const formId of ids) {
        exportData = mergeDeep(
          exportData,
          await exportRequestForm({
            formId,
            options: { deps: true, useStringArrays: options.useStringArrays },
            state,
          })
        );
      }
    }
    debugMessage({
      message: `ApplicationOps.exportDependencies: end`,
      state,
    });
  } catch (error) {
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} dependencies`,
      error
    );
  }
}

async function importDependencies({
  applicationData,
  importData,
  state,
}: {
  applicationData: ApplicationGlossarySkeleton;
  importData: ApplicationExportInterface;
  state: State;
}) {
  const errors: Error[] = [];
  try {
    debugMessage({
      message: `ApplicationOps.importDependencies: start [application=${applicationData['name']}]`,
      state,
    });
    // oauth2clients
    if (isOidcApplication(applicationData)) {
      const clientId = getOAuth2ClientId(applicationData);
      try {
        await importOAuth2Client({
          clientId,
          importData: importData as OAuth2ClientExportInterface,
          options: { deps: true },
          state,
        });
      } catch (error) {
        errors.push(error);
      }
    }
    // saml entity providers and circles of trust
    if (isSaml2Application(applicationData)) {
      // saml IDPs
      const saml2IdpId = getSaml2IdpEntityId(applicationData);
      if (saml2IdpId) {
        try {
          await importSaml2Provider({
            entityId: saml2IdpId,
            importData: importData as Saml2ExportInterface,
            options: { deps: true },
            state,
          });
        } catch (error) {
          errors.push(error);
        }
      }
      // saml SPs
      const saml2SpId = getSaml2SpEntityId(applicationData);
      if (saml2SpId) {
        try {
          await importSaml2Provider({
            entityId: saml2SpId,
            importData: importData as Saml2ExportInterface,
            options: { deps: true },
            state,
          });
        } catch (error) {
          errors.push(error);
        }
      }
      // circles of trust
      try {
        await importCirclesOfTrust({
          entityProviders: [saml2IdpId, saml2SpId],
          importData: importData as CirclesOfTrustExportInterface,
          state,
        });
      } catch (error) {
        errors.push(error);
      }
    }
    // connectors and mappings
    if (isProvisioningApplication(applicationData)) {
      const connectorId = getConnectorId(applicationData);
      if (connectorId && importData.connector) {
        try {
          await importConnector({
            connectorId,
            importData: importData as ConnectorExportInterface,
            options: { deps: true },
            state,
          });
        } catch (error) {
          errors.push(error);
        }
      }
    }
    // glossary schema
    if (state.getIsIGA() && importData.glossarySchema) {
      const names = getGlossarySchemaNames(applicationData);
      for (const glossaryName of names) {
        try {
          await importGlossarySchemas({
            glossaryName,
            objectType: constants.GLOSSARY_APPLICATION_OBJECT_TYPE,
            importData: importData as GlossarySchemaExportInterface,
            options: {
              includeInternal: false,
            },
            state,
          });
        } catch (error) {
          errors.push(error);
        }
      }
    }
    // request forms/types
    if (state.getIsIGA() && importData.requestForm) {
      const ids = await getRequestFormIds(applicationData, state, importData);
      for (const formId of ids) {
        try {
          await importRequestForms({
            formId,
            //@ts-expect-error Since we ensure requestForm exists before this, we can ignore the error
            importData,
            options: { deps: true },
            state,
          });
        } catch (error) {
          errors.push(error);
        }
      }
    }
    if (errors.length) {
      throw new FrodoError(
        `Error importing ${getCurrentRealmName(state) + ' realm'} dependencies`,
        errors
      );
    }
    debugMessage({
      message: `ApplicationOps.importDependencies: end`,
      state,
    });
  } catch (error) {
    // just re-throw previously caught errors
    if (errors.length > 0) {
      throw error;
    }
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} dependencies`,
      error
    );
  }
}

async function deleteDependencies({
  applicationData,
  state,
}: {
  applicationData: ApplicationGlossarySkeleton;
  state: State;
}) {
  const errors: Error[] = [];
  try {
    debugMessage({
      message: `ApplicationOps.deleteDependencies: start [application=${applicationData['name']}]`,
      state,
    });
    // oauth2clients
    if (isOidcApplication(applicationData)) {
      const clientId = getOAuth2ClientId(applicationData);
      if (clientId) {
        try {
          await deleteOAuth2Client({
            clientId,
            state,
          });
          debugMessage({
            message: `ApplicationOps.deleteDependencies: Deleted oauth2 client '${clientId}'.`,
            state,
          });
        } catch (error) {
          errors.push(error);
        }
      }
    }
    // saml entity providers and circles of trust
    if (isSaml2Application(applicationData)) {
      // saml IDPs
      const saml2IdpId = getSaml2IdpEntityId(applicationData);
      try {
        if (saml2IdpId) {
          await deleteSaml2Provider({
            entityId: saml2IdpId,
            state,
          });
          debugMessage({
            message: `ApplicationOps.deleteDependencies: Deleted saml2 idp '${saml2IdpId}'.`,
            state,
          });
        }
      } catch (error) {
        errors.push(error);
      }
      // saml SPs
      const saml2SpId = getSaml2SpEntityId(applicationData);
      try {
        if (saml2SpId) {
          await deleteSaml2Provider({
            entityId: saml2SpId,
            state,
          });
          debugMessage({
            message: `ApplicationOps.deleteDependencies: Deleted saml2 sp '${saml2SpId}'.`,
            state,
          });
        }
      } catch (error) {
        errors.push(error);
      }
      // circles of trust
      // only remove providers from circle of trust, don't delete the cot object
      try {
        const cots = await readCirclesOfTrust({
          entityProviders: [saml2IdpId, saml2SpId],
          state,
        });
        for (const cot of cots) {
          // remove providers before saving modified cot
          debugMessage({
            message: `ApplicationOps.deleteDependencies: Existing trusted providers for ${
              cot._id
            }:\n${cot.trustedProviders
              .map((it) => it.split('|')[0])
              .join('\n')}.`,
            state,
          });
          const providers = cot.trustedProviders.filter(
            (provider) =>
              provider !== `${saml2IdpId}|saml2` &&
              provider !== `${saml2SpId}|saml2`
          );
          cot.trustedProviders = providers;
          debugMessage({
            message: `ApplicationOps.deleteDependencies: Updated trusted providers for ${
              cot._id
            }:\n${cot.trustedProviders
              .map((it) => it.split('|')[0])
              .join('\n')}.`,
            state,
          });
          await updateCircleOfTrust({ cotId: cot._id, cotData: cot, state });
        }
      } catch (error) {
        errors.push(error);
      }
    }
    // connectors and mappings
    if (isProvisioningApplication(applicationData)) {
      const connectorId = getConnectorId(applicationData);
      if (connectorId) {
        try {
          await deleteConnector({
            connectorId,
            deep: true,
            state,
          });
          debugMessage({
            message: `ApplicationOps.deleteDependencies: Deleted connector '${connectorId}' and its mappings.`,
            state,
          });
        } catch (error) {
          errors.push(error);
        }
      }
    }
    // glossary schema
    if (state.getIsIGA() && applicationData.glossary) {
      const names = getGlossarySchemaNames(applicationData);
      for (const glossaryName of names) {
        try {
          await deleteGlossarySchemaByNameAndObjectType({
            glossaryName,
            objectType: constants.GLOSSARY_APPLICATION_OBJECT_TYPE,
            state,
          });
        } catch (error) {
          errors.push(error);
        }
      }
    }
    // request forms/types
    if (state.getIsIGA()) {
      const ids = await getRequestFormIds(applicationData, state);
      for (const formId of ids) {
        // Get request types of the request form
        const requestTypeIds = (
          await getRequestFormAssignments({ formId, state })
        )
          .filter((a) => a.objectId.startsWith('requestType/'))
          .map((a) => a.objectId.split('/').pop());
        // Delete request types
        for (const typeId of requestTypeIds) {
          try {
            await deleteRequestType({ typeId, state });
          } catch (error) {
            errors.push(error);
          }
        }
        // Delete request form
        try {
          await deleteRequestForm({ formId, state });
        } catch (error) {
          errors.push(error);
        }
      }
      // Clean up any remaining orphaned assignments related to the application (they should've all been deleted when the request forms were, but just to be safe)
      try {
        await deleteOrphanedRequestFormAssignments({
          applicationId: applicationData._id,
          state,
        });
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length > 0) {
      throw new FrodoError(
        `Error deleting ${getCurrentRealmName(state) + ' realm'} dependencies`,
        errors
      );
    }
    debugMessage({
      message: `ApplicationOps.deleteDependencies: end`,
      state,
    });
  } catch (error) {
    // just re-throw previously caught errors
    if (errors.length > 0) {
      throw error;
    }
    throw new FrodoError(
      `Error deleting ${getCurrentRealmName(state) + ' realm'} dependencies`,
      error
    );
  }
}

export async function deleteApplication({
  applicationId,
  options = { deep: true },
  state,
}: {
  applicationId: string;
  options?: { deep: boolean };
  state: State;
}): Promise<ApplicationGlossarySkeleton> {
  try {
    debugMessage({ message: `ApplicationOps.deleteApplication: start`, state });
    const { deep } = options;
    let glossary;
    if (state.getIsIGA()) {
      glossary = await deleteApplicationGlossary({
        applicationId,
        state,
      });
    }
    const applicationData: ApplicationGlossarySkeleton =
      (await deleteManagedObject({
        type: getRealmManagedApplication({ state }),
        id: applicationId,
        state,
      })) as ApplicationGlossarySkeleton;
    if (glossary) {
      applicationData.glossary = glossary;
    }
    if (deep) {
      await deleteDependencies({ applicationData, state });
    }
    debugMessage({ message: `ApplicationOps.deleteApplication: end`, state });
    return applicationData as ApplicationGlossarySkeleton;
  } catch (error) {
    throw new FrodoError(
      `Error deleting ${getCurrentRealmName(state) + ' realm'} application ${applicationId}`,
      error
    );
  }
}

/**
 * Look the applications up by the name that a delete was given. The lookup is the one that the reads of an application by name
 * send, and a server can answer more than the typed name (the name in another case, or more when it holds filter text). A delete
 * acts only on an application whose name is exactly the typed name, so the name is asked for and compared here; the reads keep
 * the lookup as it is.
 * @param {string} applicationName application name, as the caller typed it
 * @param {string[]} fields the fields to ask for; the name is added when the list lacks it
 * @returns {Promise<ApplicationSkeleton[]>} the applications whose name is exactly this name
 */
async function _findApplicationsByExactName({
  applicationName,
  fields,
  state,
}: {
  applicationName: string;
  fields: string[];
  state: State;
}): Promise<ApplicationSkeleton[]> {
  const answered = await queryApplications({
    filter: `name eq '${escapeFilterValue(applicationName, "'")}'`,
    fields: fields.includes('name') ? fields : [...fields, 'name'],
    state,
  });
  return keepExactMatches(
    answered,
    applicationName,
    (application) => application.name
  );
}

export async function deleteApplicationByName({
  applicationName,
  options = { deep: true },
  state,
}: {
  applicationName: string;
  options?: { deep: boolean };
  state: State;
}): Promise<ApplicationGlossarySkeleton> {
  let applications: ApplicationGlossarySkeleton[];
  try {
    applications = await _findApplicationsByExactName({
      applicationName,
      fields: ['_id', 'name'],
      state,
    });
    if (applications.length == 1) {
      return await deleteApplication({
        applicationId: applications[0]._id,
        options,
        state,
      });
    }
  } catch (error) {
    throw new FrodoError(
      `Error deleting ${getCurrentRealmName(state) + ' realm'} application ${applicationName}`,
      error
    );
  }
  if (applications.length == 0) {
    throw new FrodoError(`Application '${applicationName}' not found`);
  }
  if (applications.length > 1) {
    // the sentence holds no name: the name is text that the caller typed, and the caller knows it
    throw new FrodoError(
      'More than one application has this name: none was deleted'
    );
  }
}

export async function deleteApplications({
  options = { deep: true },
  state,
}: {
  options?: { deep: boolean };
  state: State;
}): Promise<ApplicationGlossarySkeleton[]> {
  const errors: Error[] = [];
  try {
    debugMessage({
      message: `ApplicationOps.deleteApplications: start`,
      state,
    });
    const applications = await readApplications({
      state,
    });
    const deleted: ApplicationGlossarySkeleton[] = [];
    for (const application of applications) {
      debugMessage({
        message: `ApplicationOps.deleteApplications: '${application['_id']}'`,
        state,
      });
      try {
        deleted.push(
          await deleteApplication({
            applicationId: application['_id'],
            options,
            state,
          })
        );
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length) {
      throw new FrodoError(
        `Error deleting ${getCurrentRealmName(state) + ' realm'} applications`,
        errors
      );
    }
    debugMessage({ message: `ApplicationOps.deleteApplications: end`, state });
    return deleted;
  } catch (error) {
    // just re-throw previously caught errors
    if (errors.length > 0) {
      throw error;
    }
    throw new FrodoError(
      `Error deleting ${getCurrentRealmName(state) + ' realm'} applications`,
      error
    );
  }
}

/**
 * The order in which owned objects are deleted: the OAuth2 client, the SAML
 * providers, the mappings, then the connector they belong to.
 */
const OWNED_DELETE_ORDER: ApplicationOwnedKind[] = [
  'oauth2Client',
  'saml2Provider',
  'mapping',
  'connector',
];

/**
 * Whether an owner of an object is the application that is being deleted
 * @param {ApplicationOwner} owner an owner from the ownership index
 * @param {ApplicationSkeleton} applicationData the application record
 * @returns {boolean} true if the owner is that application
 */
function isSameApplication(
  owner: ApplicationOwner,
  applicationData: ApplicationSkeleton
): boolean {
  if (owner.applicationId && applicationData._id) {
    return owner.applicationId === applicationData._id;
  }
  return owner.applicationName === applicationData.name;
}

/**
 * Delete one owned object
 * @param {ApplicationOwnedKind} kind what kind of object it is
 * @param {string} id the OAuth2 client id, the SAML entity id (decoded), the connector name or the mapping name
 * @param {Map<string, string> | FrodoError} mappingIds the ids of the mappings by name, read once for all mappings, or the error of reading them
 */
async function deleteOwnedObject({
  kind,
  id,
  mappingIds,
  state,
}: {
  kind: ApplicationOwnedKind;
  id: string;
  mappingIds: Map<string, string> | FrodoError;
  state: State;
}): Promise<void> {
  switch (kind) {
    case 'oauth2Client':
      await deleteOAuth2Client({ clientId: id, state });
      break;
    case 'saml2Provider': {
      await deleteSaml2Provider({ entityId: id, state });
      // only take the provider out of its circles of trust, never delete a circle of trust
      try {
        const cots = await readCirclesOfTrust({
          entityProviders: [id],
          state,
        });
        for (const cot of cots) {
          cot.trustedProviders = cot.trustedProviders.filter(
            (provider) => provider !== `${id}|saml2`
          );
          await updateCircleOfTrust({ cotId: cot._id, cotData: cot, state });
        }
      } catch (error) {
        throw new FrodoError(
          `SAML provider ${id} was deleted, but it could not be removed from its circles of trust`,
          error
        );
      }
      break;
    }
    case 'mapping': {
      if (mappingIds instanceof FrodoError) {
        throw new FrodoError(
          `Mapping ${id} could not be looked up, because the mappings could not be read`,
          mappingIds
        );
      }
      const mappingId = mappingIds.get(id);
      if (!mappingId) {
        throw new FrodoError(`Mapping ${id} not found`);
      }
      await deleteMapping({ mappingId, state });
      break;
    }
    case 'connector':
      // the mappings that the record names are deleted one by one, so that every one is reported and
      // kept when another application names it: no deep delete, which removes every mapping of the connector
      await deleteConnector({ connectorId: id, deep: false, state });
      break;
  }
}

/**
 * Delete the objects an application owns: the OAuth2 client, the SAML entity
 * providers (and their membership in circles of trust), the mappings and the
 * connector that its record names. The record itself is not deleted (delete it
 * first, with `deep` off, and pass the record that comes back), and the objects
 * an application only shares (scripts, circles of trust, glossary schemas,
 * request forms, request types) are never touched. An object that another
 * application still names is kept. Every object is reported to the result
 * callback once; a failure of one object does not stop the others and is not
 * thrown.
 * @param {ApplicationSkeleton} applicationData the application record
 * @param {ApplicationOwnership} ownership which application owns which object. Default: read once for the realm
 * @param {ResultCallback<ApplicationOwnedObjectResult>} resultCallback called once for every owned object: `(undefined, result)` for a deleted or kept object, `(error, result)` for a failed one
 * @returns {Promise<ApplicationOwnedObjectResult[]>} a promise that resolves to what happened to each owned object, in the order they were handled
 * @throws {FrodoError} if the ownership has to be read and cannot be
 */
export async function deleteApplicationOwnedObjects({
  applicationData,
  ownership,
  resultCallback,
  state,
}: {
  applicationData: ApplicationSkeleton;
  ownership?: ApplicationOwnership;
  resultCallback?: ResultCallback<ApplicationOwnedObjectResult>;
  state: State;
}): Promise<ApplicationOwnedObjectResult[]> {
  try {
    debugMessage({
      message: `ApplicationOps.deleteApplicationOwnedObjects: start [application=${applicationData.name}]`,
      state,
    });
    const references = getApplicationRecordReferences(applicationData)
      .filter((reference) => isOwnedKind(reference.kind))
      .sort(
        (a, b) =>
          OWNED_DELETE_ORDER.indexOf(a.kind as ApplicationOwnedKind) -
          OWNED_DELETE_ORDER.indexOf(b.kind as ApplicationOwnedKind)
      );
    const results: ApplicationOwnedObjectResult[] = [];
    if (references.length === 0) {
      return results;
    }
    const index = ownership ?? (await readApplicationOwnership({ state }));
    // the mappings are named in the record, but deleted by id: read the ids once
    let mappingIds: Map<string, string> | FrodoError = new Map();
    if (references.some((reference) => reference.kind === 'mapping')) {
      try {
        const ids = new Map<string, string>();
        for (const mapping of await readMappings({ state })) {
          ids.set(mapping.name, mapping._id);
        }
        mappingIds = ids;
      } catch (error) {
        // every mapping that has to be deleted is then reported as failed by name
        mappingIds =
          error instanceof FrodoError
            ? error
            : new FrodoError('Error reading mappings', error);
      }
    }
    for (const reference of references) {
      const kind = reference.kind as ApplicationOwnedKind;
      const others = getApplicationOwners(index, kind, reference.id).filter(
        (owner) => !isSameApplication(owner, applicationData)
      );
      let result: ApplicationOwnedObjectResult;
      if (others.length > 0) {
        result = { kind, id: reference.id, outcome: 'kept', owners: others };
      } else {
        try {
          await deleteOwnedObject({
            kind,
            id: reference.id,
            mappingIds,
            state,
          });
          result = { kind, id: reference.id, outcome: 'deleted' };
        } catch (error) {
          result = {
            kind,
            id: reference.id,
            outcome: 'failed',
            error:
              error instanceof FrodoError
                ? error
                : new FrodoError(
                    `Error deleting ${kind} ${reference.id}`,
                    error
                  ),
          };
        }
      }
      results.push(result);
      if (resultCallback) {
        resultCallback(result.error, result);
      }
    }
    debugMessage({
      message: `ApplicationOps.deleteApplicationOwnedObjects: end`,
      state,
    });
    return results;
  } catch (error) {
    throw new FrodoError(
      `Error deleting the objects owned by ${getCurrentRealmName(state) + ' realm'} application ${applicationData.name}`,
      error
    );
  }
}

/**
 * Delete the objects an application owns, by application id. The application
 * is read first, so it must still exist: to delete the record first, pass the
 * record that `deleteApplication` returns to `deleteApplicationOwnedObjects`.
 * @param {string} applicationId application uuid
 * @param {ApplicationOwnership} ownership which application owns which object. Default: read once for the realm
 * @param {ResultCallback<ApplicationOwnedObjectResult>} resultCallback called once for every owned object
 * @returns {Promise<ApplicationOwnedObjectResult[]>} a promise that resolves to what happened to each owned object
 */
export async function deleteApplicationOwnedObjectsById({
  applicationId,
  ownership,
  resultCallback,
  state,
}: {
  applicationId: string;
  ownership?: ApplicationOwnership;
  resultCallback?: ResultCallback<ApplicationOwnedObjectResult>;
  state: State;
}): Promise<ApplicationOwnedObjectResult[]> {
  // the record that is read says what is deleted, so it is read by the id as a delete writes it, or not at all
  let applicationData: ApplicationSkeleton;
  try {
    applicationData = (await readManagedObject({
      type: getRealmManagedApplication({ state }),
      id: encodeTargetName(applicationId),
      fields: defaultFields,
      state,
    })) as ApplicationSkeleton;
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} application ${applicationId}`,
      error
    );
  }
  return deleteApplicationOwnedObjects({
    applicationData,
    ownership,
    resultCallback,
    state,
  });
}

/**
 * Delete the objects an application owns, by application name. The
 * application is read first, so it must still exist: to delete the record
 * first, pass the record that `deleteApplicationByName` returns to
 * `deleteApplicationOwnedObjects`. Only the objects of an application whose
 * name is the given name are deleted.
 * @param {string} applicationName application name
 * @param {ApplicationOwnership} ownership which application owns which object. Default: read once for the realm
 * @param {ResultCallback<ApplicationOwnedObjectResult>} resultCallback called once for every owned object
 * @returns {Promise<ApplicationOwnedObjectResult[]>} a promise that resolves to what happened to each owned object
 */
export async function deleteApplicationOwnedObjectsByName({
  applicationName,
  ownership,
  resultCallback,
  state,
}: {
  applicationName: string;
  ownership?: ApplicationOwnership;
  resultCallback?: ResultCallback<ApplicationOwnedObjectResult>;
  state: State;
}): Promise<ApplicationOwnedObjectResult[]> {
  // the application is found by the exact name, as the delete of the application is: what a server answers for another name is
  // not an application whose objects are deleted
  let applicationData: ApplicationSkeleton;
  try {
    const applications = await _findApplicationsByExactName({
      applicationName,
      fields: defaultFields,
      state,
    });
    if (applications.length === 0) {
      throw new Error(
        `${getCurrentRealmName(state) + ' realm'} application '${applicationName}' not found`
      );
    }
    if (applications.length > 1) {
      throw new Error(
        'More than one application has this name: none was deleted'
      );
    }
    applicationData = applications[0];
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} application ${applicationName}`,
      error
    );
  }
  return deleteApplicationOwnedObjects({
    applicationData,
    ownership,
    resultCallback,
    state,
  });
}

export async function queryApplications({
  filter,
  fields = defaultFields,
  state,
}: {
  filter: string;
  fields?: string[];
  state: State;
}): Promise<ApplicationSkeleton[]> {
  try {
    const application = await queryManagedObjects({
      type: getRealmManagedApplication({ state }),
      filter,
      fields,
      state,
    });
    return application as ApplicationSkeleton[];
  } catch (error) {
    throw new FrodoError(
      `Error querying ${getCurrentRealmName(state) + ' realm'} applications with filter ${filter}`,
      error
    );
  }
}

export async function exportApplication({
  applicationId,
  options = {
    deps: true,
    useStringArrays: true,
  },
  state,
}: {
  applicationId: string;
  options: ApplicationExportOptions;
  state: State;
}): Promise<ApplicationExportInterface> {
  try {
    debugMessage({ message: `ApplicationOps.exportApplication: start`, state });
    const applicationData = (await readApplication({
      applicationId,
      state,
    })) as ApplicationGlossarySkeleton;
    if (state.getIsIGA()) {
      applicationData.glossary = await readApplicationGlossary({
        applicationId: applicationData._id,
        state,
      });
    }
    const exportData = createApplicationExportTemplate({ state });
    exportData.managedApplication[applicationData._id] = applicationData;
    if (options.deps) {
      await exportDependencies({
        applicationData: applicationData,
        options,
        exportData,
        state,
      });
    }
    debugMessage({ message: `ApplicationOps.exportApplication: end`, state });
    return exportData;
  } catch (error) {
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} application ${applicationId}`,
      error
    );
  }
}

export async function exportApplicationByName({
  applicationName,
  options = {
    deps: true,
    useStringArrays: true,
  },
  state,
}: {
  applicationName: string;
  options: ApplicationExportOptions;
  state: State;
}): Promise<ApplicationExportInterface> {
  try {
    debugMessage({
      message: `ApplicationOps.exportApplicationByName: start`,
      state,
    });
    const applicationData = (await readApplicationByName({
      applicationName,
      state,
    })) as ApplicationGlossarySkeleton;
    if (state.getIsIGA()) {
      applicationData.glossary = await readApplicationGlossary({
        applicationId: applicationData._id,
        state,
      });
    }
    const exportData = createApplicationExportTemplate({ state });
    exportData.managedApplication[applicationData._id] = applicationData;
    if (options.deps) {
      await exportDependencies({
        applicationData: applicationData,
        options,
        exportData,
        state,
      });
    }
    debugMessage({
      message: `ApplicationOps.exportApplicationByName: end`,
      state,
    });
    return exportData;
  } catch (error) {
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} application ${applicationName}`,
      error
    );
  }
}

/**
 * Export all applications. The response can be saved to file as is.
 * Every application is tried: an application that cannot be exported does not stop the others.
 * @param {ApplicationExportOptions} options export options
 * @param {ResultCallback<ApplicationGlossarySkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every application is passed to it as it happens (a failed application as an error that names it, with the reasons nested) and a failed application does not throw: the applications that could be exported are returned. The dependencies of a failed application that were read before it failed may still be in the export. Without it, the failures are collected and thrown as one error after every application was tried. Failing to read the applications always throws.
 * @returns {Promise<ApplicationExportInterface>} Promise resolving to an ApplicationExportInterface object.
 */
export async function exportApplications({
  options,
  resultCallback = void 0,
  state,
}: {
  options: ApplicationExportOptions;
  resultCallback?: ResultCallback<ApplicationGlossarySkeleton>;
  state: State;
}): Promise<ApplicationExportInterface> {
  const errors: Error[] = [];
  let indicatorId: string;
  try {
    debugMessage({ message: `ApplicationOps.exportApplication: start`, state });
    const exportData = createApplicationExportTemplate({ state });
    const applications = (await readApplications({
      state,
    })) as ApplicationGlossarySkeleton[];
    indicatorId = createProgressIndicator({
      total: applications.length,
      message: `Exporting ${getCurrentRealmName(state) + ' realm'} applications...`,
      state,
    });
    for (const applicationData of applications) {
      updateProgressIndicator({
        id: indicatorId,
        message: `Exporting ${getCurrentRealmName(state) + ' realm'} application ${applicationData.name}`,
        state,
      });
      // what went wrong with this application
      const failures: Error[] = [];
      if (state.getIsIGA()) {
        try {
          applicationData.glossary = await readApplicationGlossary({
            applicationId: applicationData._id,
            state,
          });
        } catch (error) {
          failures.push(error);
        }
      }
      if (options.deps) {
        try {
          await exportDependencies({
            applicationData: applicationData,
            options,
            exportData,
            state,
          });
        } catch (error) {
          failures.push(error);
        }
      }
      if (failures.length === 0) {
        exportData.managedApplication[applicationData._id] = applicationData;
        if (resultCallback) resultCallback(undefined, applicationData);
      } else if (resultCallback) {
        resultCallback(
          new FrodoError(
            `Error exporting ${getCurrentRealmName(state) + ' realm'} application ${applicationData.name}`,
            failures
          ),
          undefined
        );
      } else {
        errors.push(...failures);
      }
    }
    if (errors.length > 0) {
      stopProgressIndicator({
        id: indicatorId,
        message: `Error exporting ${getCurrentRealmName(state) + ' realm'} applications`,
        status: 'fail',
        state,
      });
      throw new FrodoError(
        `Error exporting ${getCurrentRealmName(state) + ' realm'} applications`,
        errors
      );
    }
    stopProgressIndicator({
      id: indicatorId,
      message: `Exported ${applications.length} ${getCurrentRealmName(state) + ' realm'} applications`,
      state,
    });
    debugMessage({ message: `ApplicationOps.exportApplication: end`, state });
    return exportData;
  } catch (error) {
    stopProgressIndicator({
      id: indicatorId,
      message: `Error exporting ${getCurrentRealmName(state) + ' realm'} applications`,
      status: 'fail',
      state,
    });
    // just re-throw previously caught errors
    if (errors.length > 0) {
      throw error;
    }
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} applications`,
      error
    );
  }
}

/**
 * Import application. The import writes the configuration fields of the application with a PUT. A PUT that does not carry `members`, `owners` and `roles` leaves them as they are, so an import does not remove who has access.
 * @param {string} applicationId application uuid
 * @param {ApplicationExportInterface} importData import data
 * @param {ApplicationImportOptions} options import options
 * @returns {Promise<ApplicationGlossarySkeleton>} a promise resolving to an application object
 */
export async function importApplication({
  applicationId,
  importData,
  options = { deps: true },
  state,
}: {
  applicationId: string;
  importData: ApplicationExportInterface;
  options?: ApplicationImportOptions;
  state: State;
}): Promise<ApplicationGlossarySkeleton> {
  let response = null;
  const errors = [];
  const imported = [];
  try {
    for (const id of Object.keys(importData.managedApplication)) {
      if (id === applicationId) {
        try {
          const applicationData = importData.managedApplication[id];
          delete applicationData._provider;
          delete applicationData._rev;
          if (options.deps) {
            await importDependencies({ applicationData, importData, state });
          }
          let glossary;
          if (state.getIsIGA() && applicationData.glossary) {
            glossary = await putApplicationGlossary({
              applicationId,
              glossaryData: applicationData.glossary,
              state,
            });
          }
          delete applicationData.glossary;
          response = await updateApplication({
            applicationId,
            applicationData,
            state,
          });
          if (glossary) {
            response.glossary = glossary;
          }
          imported.push(id);
        } catch (error) {
          errors.push(error);
        }
      }
    }
    if (errors.length > 0) {
      throw new FrodoError(
        `Error importing ${getCurrentRealmName(state) + ' realm'} application ${applicationId}`,
        errors
      );
    }
    if (0 === imported.length) {
      throw new FrodoError(
        `Import error:\n${applicationId} not found in import data!`
      );
    }
    return response;
  } catch (error) {
    // just re-throw previously caught errors
    if (errors.length > 0 || imported.length == 0) {
      throw error;
    }
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} application ${applicationId}`,
      error
    );
  }
}

/**
 * Import application by name. The import writes the configuration fields of the application with a PUT. A PUT that does not carry `members`, `owners` and `roles` leaves them as they are, so an import does not remove who has access.
 * @param {string} applicationName application name
 * @param {ApplicationExportInterface} importData import data
 * @param {ApplicationImportOptions} options import options
 * @returns {Promise<ApplicationGlossarySkeleton>} a promise resolving to an application object
 */
export async function importApplicationByName({
  applicationName: applicationName,
  importData,
  options = { deps: true },
  state,
}: {
  applicationName: string;
  importData: ApplicationExportInterface;
  options?: ApplicationImportOptions;
  state: State;
}): Promise<ApplicationGlossarySkeleton> {
  let response = null;
  const errors = [];
  const imported = [];
  try {
    for (const applicationId of Object.keys(importData.managedApplication)) {
      if (
        importData.managedApplication[applicationId].name === applicationName
      ) {
        try {
          const applicationData = importData.managedApplication[applicationId];
          delete applicationData._provider;
          delete applicationData._rev;
          if (options.deps) {
            await importDependencies({ applicationData, importData, state });
          }
          let glossary;
          if (state.getIsIGA() && applicationData.glossary) {
            glossary = await putApplicationGlossary({
              applicationId,
              glossaryData: applicationData.glossary,
              state,
            });
          }
          delete applicationData.glossary;
          response = await updateApplication({
            applicationId,
            applicationData,
            state,
          });
          if (glossary) {
            response.glossary = glossary;
          }
          imported.push(applicationId);
        } catch (error) {
          errors.push(error);
        }
      }
    }
    if (errors.length > 0) {
      throw new FrodoError(
        `Error importing ${getCurrentRealmName(state) + ' realm'} application ${applicationName}`,
        errors
      );
    }
    if (0 === imported.length) {
      throw new FrodoError(
        `Import error:\n${applicationName} not found in import data!`
      );
    }
    return response;
  } catch (error) {
    // just re-throw previously caught errors
    if (errors.length > 0 || imported.length == 0) {
      throw error;
    }
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} application ${applicationName}`,
      error
    );
  }
}

/**
 * Import first application. Only the first application of the import data is imported. The import writes the configuration fields of the application with a PUT. A PUT that does not carry `members`, `owners` and `roles` leaves them as they are, so an import does not remove who has access.
 * @param {ApplicationExportInterface} importData import data
 * @param {ApplicationImportOptions} options import options
 * @returns {Promise<ApplicationGlossarySkeleton>} a promise resolving to the imported application
 * @throws {FrodoError} If the import data holds no application, or the first application cannot be imported.
 */
export async function importFirstApplication({
  importData,
  options = { deps: true },
  state,
}: {
  importData: ApplicationExportInterface;
  options?: ApplicationImportOptions;
  state: State;
}): Promise<ApplicationGlossarySkeleton> {
  let response = null;
  const errors = [];
  const imported = [];
  try {
    for (const applicationId of Object.keys(importData.managedApplication)) {
      try {
        const applicationData = importData.managedApplication[applicationId];
        delete applicationData._provider;
        delete applicationData._rev;
        if (options.deps) {
          await importDependencies({ applicationData, importData, state });
        }
        let glossary;
        if (state.getIsIGA() && applicationData.glossary) {
          glossary = await putApplicationGlossary({
            applicationId,
            glossaryData: applicationData.glossary,
            state,
          });
        }
        delete applicationData.glossary;
        response = await updateApplication({
          applicationId,
          applicationData,
          state,
        });
        if (glossary) {
          response.glossary = glossary;
        }
        imported.push(applicationId);
      } catch (error) {
        errors.push(error);
      }
      break;
    }
    if (errors.length > 0) {
      throw new FrodoError(
        `Error importing first ${getCurrentRealmName(state) + ' realm'} application`,
        errors
      );
    }
    if (0 === imported.length) {
      throw new FrodoError(
        `Import error:\nNo applications found in import data!`
      );
    }
    return response;
  } catch (error) {
    // just re-throw previously caught errors
    if (errors.length > 0 || imported.length == 0) {
      throw error;
    }
    throw new FrodoError(
      `Error importing first ${getCurrentRealmName(state) + ' realm'} application`,
      error
    );
  }
}

/**
 * Import applications. The import writes the configuration fields of the application with a PUT. A PUT that does not carry `members`, `owners` and `roles` leaves them as they are, so an import does not remove who has access. Every application is tried: an application that cannot be imported does not stop the others.
 * @param {ApplicationExportInterface} importData import data
 * @param {ApplicationImportOptions} options import options
 * @param {ResultCallback<ApplicationGlossarySkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every application is passed to it as it happens (a failed application as an error that names it, with the reasons nested) and a failed application does not throw: the applications that could be imported are returned. An application whose dependencies or glossary could not be imported is a failed application, although the application itself may have been written. Without it, the failures are collected and thrown as one error after every application was tried.
 * @returns {Promise<ApplicationGlossarySkeleton[]>} a promise resolving to an array of application objects
 * @throws {FrodoError} If one or more applications cannot be imported and there is no result callback. The error carries the nested errors of the failed applications.
 */
export async function importApplications({
  importData,
  options = { deps: true },
  resultCallback = undefined,
  state,
}: {
  importData: ApplicationExportInterface;
  options?: ApplicationImportOptions;
  resultCallback?: ResultCallback<ApplicationGlossarySkeleton>;
  state: State;
}): Promise<ApplicationGlossarySkeleton[]> {
  const response = [];
  const errors = [];
  try {
    for (const applicationId of Object.keys(importData.managedApplication)) {
      const applicationData = importData.managedApplication[applicationId];
      delete applicationData._provider;
      delete applicationData._rev;
      // what went wrong with this application: the dependencies, the glossary,
      // then the application itself
      const failures: Error[] = [];
      if (options.deps) {
        try {
          await importDependencies({ applicationData, importData, state });
        } catch (error) {
          failures.push(error);
        }
      }
      let glossary;
      if (state.getIsIGA() && applicationData.glossary) {
        try {
          glossary = await putApplicationGlossary({
            applicationId,
            glossaryData: applicationData.glossary,
            state,
          });
        } catch (error) {
          failures.push(error);
        }
      }
      delete applicationData.glossary;
      let updatedApplication: ApplicationGlossarySkeleton;
      try {
        updatedApplication = await updateApplication({
          applicationId,
          applicationData,
          state,
        });
        if (glossary) {
          updatedApplication.glossary = glossary;
        }
      } catch (error) {
        failures.push(error);
      }
      // the callback is called outside the try: an exception of the callback
      // must not be taken for a failed import and reported a second time
      if (failures.length === 0) {
        response.push(updatedApplication);
        if (resultCallback) resultCallback(undefined, updatedApplication);
      } else if (resultCallback) {
        resultCallback(
          new FrodoError(
            `Error importing ${getCurrentRealmName(state) + ' realm'} application ${applicationData.name ?? applicationId}`,
            failures
          ),
          undefined
        );
      } else {
        errors.push(...failures);
      }
    }
    if (errors.length) {
      throw new FrodoError(
        `Error importing ${getCurrentRealmName(state) + ' realm'} applications`,
        errors
      );
    }
    return response;
  } catch (error) {
    // just re-throw previously caught errors
    if (errors.length > 0) {
      throw error;
    }
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} applications`,
      error
    );
  }
}

/**
 * Helper function that attempts to read an application's glossary, or returns null if it doesn't exist
 * @param applicationId The application id
 * @returns The application glossary, or null if it doesn't exist
 */
async function readApplicationGlossary({
  applicationId,
  state,
}: {
  applicationId: string;
  state: State;
}): Promise<GlossarySkeleton | null> {
  try {
    return await getApplicationGlossary({
      applicationId,
      state,
    });
  } catch (error) {
    if (error.response?.status !== 404) {
      throw error;
    }
  }
  return null;
}

const REFERENCE_KIND_LABELS: Record<ApplicationReferenceKind, string> = {
  oauth2Client: 'OAuth2 client',
  saml2Provider: 'SAML entity provider',
  circleOfTrust: 'circle of trust',
  connector: 'connector',
  mapping: 'mapping',
  script: 'script',
  glossarySchema: 'glossary schema',
  requestForm: 'request form',
  requestType: 'request type',
};

const MISSING_REFERENCE_CODES: Partial<
  Record<ApplicationReferenceKind, ApplicationValidationCode>
> = {
  oauth2Client: 'MISSING_OAUTH2_CLIENT',
  saml2Provider: 'MISSING_SAML2_PROVIDER',
  connector: 'MISSING_CONNECTOR',
  mapping: 'MISSING_MAPPING',
  script: 'MISSING_SCRIPT',
  glossarySchema: 'MISSING_GLOSSARY_SCHEMA',
  requestForm: 'MISSING_REQUEST_FORM',
  requestType: 'MISSING_REQUEST_TYPE',
};

/**
 * The references an application record holds itself: the OAuth2 client, the
 * SAML entity providers, the connector and the mappings. Nothing is read, so
 * it works on a record from a file as well as on one read from a tenant.
 * @param {ApplicationSkeleton} applicationData application record
 * @returns {ApplicationReference[]} the references in the record
 */
export function getApplicationRecordReferences(
  applicationData: ApplicationSkeleton
): ApplicationReference[] {
  const references: ApplicationReference[] = [];
  if (isOidcApplication(applicationData)) {
    references.push({
      kind: 'oauth2Client',
      id: getOAuth2ClientId(applicationData),
      ownership: 'owned',
      from: 'ssoEntities.oidcId',
    });
  }
  if (isSaml2Application(applicationData)) {
    references.push({
      kind: 'saml2Provider',
      id: getSaml2IdpEntityId(applicationData),
      ownership: 'owned',
      from: 'ssoEntities.idpPrivateId',
    });
    if (applicationData.ssoEntities?.spPrivateId) {
      references.push({
        kind: 'saml2Provider',
        id: getSaml2SpEntityId(applicationData),
        ownership: 'owned',
        from: 'ssoEntities.spPrivateId',
      });
    }
  }
  if (isProvisioningApplication(applicationData)) {
    references.push({
      kind: 'connector',
      id: getConnectorId(applicationData),
      ownership: 'owned',
      from: 'connectorId',
    });
  }
  for (const mappingName of applicationData.mappingNames ?? []) {
    references.push({
      kind: 'mapping',
      id: mappingName,
      ownership: 'owned',
      from: 'mappingNames',
    });
  }
  return references;
}

const OWNED_KINDS: ApplicationReferenceKind[] = [
  'oauth2Client',
  'saml2Provider',
  'connector',
  'mapping',
];

function isOwnedKind(
  kind: ApplicationReferenceKind
): kind is ApplicationOwnedKind {
  return OWNED_KINDS.includes(kind);
}

/**
 * Build the ownership index from application records: for every OAuth2 client,
 * SAML provider, connector and mapping that a record names, the applications
 * that name it. Nothing is read, so the records can come from a tenant or from
 * files. An object that several applications name lists all of them; an
 * application that names an object twice is listed once.
 * @param {ApplicationSkeleton[]} applications application records
 * @returns {ApplicationOwnership} which application owns which object
 */
export function getApplicationOwnership(
  applications: ApplicationSkeleton[]
): ApplicationOwnership {
  const entries = new Map<string, ApplicationOwnershipEntry>();
  for (const application of applications) {
    for (const reference of getApplicationRecordReferences(application)) {
      if (!isOwnedKind(reference.kind)) continue;
      const key = `${reference.kind}\u0000${reference.id}`;
      let entry = entries.get(key);
      if (!entry) {
        entry = { kind: reference.kind, id: reference.id, owners: [] };
        entries.set(key, entry);
      }
      const named = entry.owners.some(
        (owner) =>
          owner.applicationName === application.name &&
          owner.applicationId === application._id
      );
      if (!named) {
        const owner: ApplicationOwner = { applicationName: application.name };
        if (application._id) owner.applicationId = application._id;
        entry.owners.push(owner);
      }
    }
  }
  const kindOrder = (kind: ApplicationOwnedKind) => OWNED_KINDS.indexOf(kind);
  return {
    entries: [...entries.values()]
      .map((entry) => ({
        ...entry,
        owners: [...entry.owners].sort(
          (a, b) =>
            a.applicationName.localeCompare(b.applicationName) ||
            (a.applicationId ?? '').localeCompare(b.applicationId ?? '')
        ),
      }))
      .sort(
        (a, b) =>
          kindOrder(a.kind) - kindOrder(b.kind) || a.id.localeCompare(b.id)
      ),
  };
}

/**
 * Find the applications that own an object in an ownership index.
 * @param {ApplicationOwnership} ownership the ownership index
 * @param {ApplicationOwnedKind} kind what kind of object it is
 * @param {string} id the OAuth2 client id, the SAML entity id (decoded), the connector name or the mapping name
 * @returns {ApplicationOwner[]} the applications that name the object, empty if none does
 */
export function getApplicationOwners(
  ownership: ApplicationOwnership,
  kind: ApplicationOwnedKind,
  id: string
): ApplicationOwner[] {
  const entry = ownership.entries.find((e) => e.kind === kind && e.id === id);
  return entry ? entry.owners.map((owner) => ({ ...owner })) : [];
}

/**
 * The message of the error at the bottom of a chain of errors
 * @param {unknown} error error
 * @returns {string} the message of the root cause
 */
function describeCause(error: unknown): string {
  let current = error as Error;
  while ((current as FrodoError)?.originalErrors?.length) {
    current = (current as FrodoError).originalErrors[0];
  }
  return current?.message ?? String(error);
}

function asFrodoError(error: unknown, message: string): FrodoError {
  return error instanceof FrodoError
    ? error
    : new FrodoError(message, error as Error);
}

/**
 * Find everything an application is made of, and check that it exists.
 * Reads the objects the record points to (they are needed to find the scripts
 * they use), and lists the circles of trust, mappings and glossary schemas
 * once. Never throws: what cannot be followed is returned as a problem.
 * @param {ApplicationSkeleton} applicationData application record
 * @returns {Promise<ApplicationReferences>} the references and the problems
 */
async function resolveApplicationReferences({
  applicationData,
  state,
}: {
  applicationData: ApplicationSkeleton;
  state: State;
}): Promise<ApplicationReferences> {
  const references: ApplicationReference[] = [];
  const problems: ApplicationReferenceProblem[] = [];
  const seen = new Set<string>();
  const realm = getCurrentRealmName(state) + ' realm';
  const add = (reference: ApplicationReference): boolean => {
    const key = `${reference.kind}:${reference.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    references.push(reference);
    return true;
  };
  const missing = (reference: ApplicationReference) => {
    problems.push({ reference, kind: reference.kind, reason: 'missing' });
  };
  const unreadable = (
    kind: ApplicationReferenceKind,
    error: unknown,
    reference?: ApplicationReference
  ) => {
    problems.push({
      reference,
      kind,
      reason: 'unreadable',
      error: asFrodoError(
        error,
        `Error reading ${realm} ${REFERENCE_KIND_LABELS[kind]}${reference ? ' ' + reference.id : 's'}`
      ),
    });
  };
  const attempt = async <T>(
    reference: ApplicationReference,
    read: () => Promise<T>
  ): Promise<T | undefined> => {
    try {
      return await read();
    } catch (error) {
      if (isNotFoundError(error)) {
        missing(reference);
      } else {
        unreadable(reference.kind, error, reference);
      }
      return undefined;
    }
  };
  const viaOf = (reference: ApplicationReference) => ({
    kind: reference.kind,
    id: reference.id,
  });

  // scripts, and the library scripts they require
  const lookedUp = new Set<string>();
  const followLibraryScripts = async (
    script: ScriptSkeleton,
    via: ApplicationReference
  ) => {
    for (const scriptName of getLibraryScriptNames(script)) {
      if (lookedUp.has(scriptName)) continue;
      lookedUp.add(scriptName);
      const required: ApplicationReference = {
        kind: 'script',
        id: scriptName,
        name: scriptName,
        ownership: 'shared',
        from: 'require',
        via: viaOf(via),
      };
      let found: ScriptSkeleton[];
      try {
        found = (await getScriptByName({ scriptName, state })).result;
      } catch (error) {
        if (add(required)) unreadable('script', error, required);
        continue;
      }
      if (found.length === 1) {
        const library: ApplicationReference = {
          ...required,
          id: found[0]._id,
          name: found[0].name,
          isDefault: found[0].default,
        };
        if (add(library)) await followLibraryScripts(found[0], library);
      } else if (add(required)) {
        if (found.length === 0) {
          missing(required);
        } else {
          unreadable(
            'script',
            new FrodoError(
              `${found.length} ${realm} scripts named '${scriptName}' found`
            ),
            required
          );
        }
      }
    }
  };
  const followScript = async (
    scriptId: string,
    from: string,
    via: ApplicationReference
  ) => {
    const reference: ApplicationReference = {
      kind: 'script',
      id: scriptId,
      ownership: 'shared',
      from,
      via: viaOf(via),
    };
    if (!add(reference)) return;
    // the client or the provider names it: an id that is not one name of a request is never put into the path of one, and no
    // id at all is left as it was
    if (scriptId && refusalOfListId(String(scriptId), '') !== undefined) {
      unreadable(
        'script',
        new FrodoError(
          `The id of a ${realm} script is not one name that a request can have: no request is sent for it`
        ),
        reference
      );
      return;
    }
    const script = await attempt(reference, () =>
      readScript({ scriptId, state })
    );
    if (script) {
      reference.name = script.name;
      reference.isDefault = script.default;
      await followLibraryScripts(script, reference);
    }
  };

  // the references in the record come first
  const direct = getApplicationRecordReferences(applicationData);
  direct.forEach(add);

  // OAuth2 client
  for (const reference of direct.filter((r) => r.kind === 'oauth2Client')) {
    const client = await attempt(reference, () =>
      readOAuth2Client({ clientId: reference.id, state })
    );
    if (client) {
      for (const { key, scriptId } of getOAuth2ClientScriptReferences(client)) {
        await followScript(
          scriptId,
          `overrideOAuth2ClientConfig.${key}`,
          reference
        );
      }
    }
  }

  // SAML entity providers, then the circles of trust that list them
  const providers = direct.filter((r) => r.kind === 'saml2Provider');
  if (providers.length > 0) {
    let entityIds: string[];
    try {
      entityIds = await readSaml2EntityIds({ state });
    } catch (error) {
      providers.forEach((reference) =>
        unreadable('saml2Provider', error, reference)
      );
    }
    const found: ApplicationReference[] = [];
    if (entityIds) {
      for (const reference of providers) {
        if (!entityIds.includes(reference.id)) {
          missing(reference);
          continue;
        }
        const provider = await attempt(reference, () =>
          readSaml2Provider({ entityId: reference.id, state })
        );
        if (provider) {
          found.push(reference);
          for (const { field, scriptId } of getSaml2ProviderScriptReferences(
            provider
          )) {
            await followScript(scriptId, field, reference);
          }
        }
      }
    }
    if (found.length > 0) {
      try {
        const cots = await readCirclesOfTrust({
          entityProviders: found.map((r) => r.id),
          state,
        });
        for (const cot of cots) {
          const provider = found.find((r) =>
            cot.trustedProviders?.includes(`${r.id}|saml2`)
          );
          add({
            kind: 'circleOfTrust',
            id: cot._id,
            ownership: 'shared',
            from: 'trustedProviders',
            via: provider ? viaOf(provider) : undefined,
          });
        }
      } catch (error) {
        unreadable('circleOfTrust', error);
      }
    }
  }

  // connector
  for (const reference of direct.filter((r) => r.kind === 'connector')) {
    await attempt(reference, () =>
      readConnector({ connectorId: reference.id, state })
    );
  }

  // mappings
  const mappings = direct.filter((r) => r.kind === 'mapping');
  if (mappings.length > 0) {
    let names: Set<string>;
    try {
      names = new Set((await readMappings({ state })).map((m) => m.name));
    } catch (error) {
      mappings.forEach((reference) => unreadable('mapping', error, reference));
    }
    if (names) {
      mappings.filter((r) => !names.has(r.id)).forEach(missing);
    }
  }

  // Identity Governance: glossary schemas, request forms and request types
  if (state.getIsIGA()) {
    try {
      const glossary = await readApplicationGlossary({
        applicationId: applicationData._id,
        state,
      });
      const schemas = Object.keys(glossary ?? {}).map(
        (name): ApplicationReference => ({
          kind: 'glossarySchema',
          id: name,
          ownership: 'shared',
          from: 'glossary',
        })
      );
      schemas.forEach(add);
      if (schemas.length > 0) {
        let defined: Set<string>;
        try {
          defined = new Set(
            (await readGlossarySchemas({ state }))
              .filter(
                (s) =>
                  s.objectType === constants.GLOSSARY_APPLICATION_OBJECT_TYPE
              )
              .map((s) => s.name)
          );
        } catch (error) {
          schemas.forEach((reference) =>
            unreadable('glossarySchema', error, reference)
          );
        }
        if (defined) {
          schemas.filter((r) => !defined.has(r.id)).forEach(missing);
        }
      }
    } catch (error) {
      unreadable('glossarySchema', error);
    }
    try {
      const formIds = [
        ...new Set(
          (
            await getRequestFormAssignments({
              applicationId: applicationData._id,
              state,
            })
          ).map((a) => a.formId)
        ),
      ];
      for (const formId of formIds) {
        const form: ApplicationReference = {
          kind: 'requestForm',
          id: formId,
          ownership: 'shared',
          from: 'requestFormAssignments',
        };
        if (!add(form)) continue;
        const skeleton = await attempt(form, () =>
          readRequestForm({ formId, state })
        );
        if (skeleton) {
          form.name = skeleton.name;
          // as in the export, only a request form of type request has request types
          if (skeleton.type === 'request') {
            try {
              const typeIds = (
                await getRequestFormAssignments({ formId, state })
              )
                .filter((a) => a.objectId.startsWith('requestType/'))
                .map((a) => a.objectId.split('/').pop());
              for (const typeId of new Set(typeIds)) {
                const type: ApplicationReference = {
                  kind: 'requestType',
                  id: typeId,
                  ownership: 'shared',
                  from: 'requestFormAssignments',
                  via: viaOf(form),
                };
                if (add(type)) {
                  await attempt(type, () => readRequestType({ typeId, state }));
                }
              }
            } catch (error) {
              unreadable('requestType', error);
            }
          }
        }
      }
    } catch (error) {
      unreadable('requestForm', error);
    }
  }

  return {
    applicationId: applicationData._id,
    applicationName: applicationData.name,
    references,
    problems,
  };
}

/**
 * The findings for the references of an application that could not be followed
 * @param {ApplicationReferences} applicationReferences the references and problems of an application
 * @returns {ApplicationValidationFinding[]} one finding per problem
 */
function getApplicationFindings({
  applicationReferences,
  state,
}: {
  applicationReferences: ApplicationReferences;
  state: State;
}): ApplicationValidationFinding[] {
  const { applicationId, applicationName } = applicationReferences;
  const subject = `${getCurrentRealmName(state) + ' realm'} application '${applicationName}'`;
  return applicationReferences.problems.map((problem) => {
    const label = REFERENCE_KIND_LABELS[problem.kind];
    const reference = problem.reference;
    const code =
      problem.reason === 'missing'
        ? (MISSING_REFERENCE_CODES[problem.kind] ?? 'UNREADABLE_REFERENCE')
        : 'UNREADABLE_REFERENCE';
    const message =
      problem.reason === 'missing'
        ? `${subject} refers to ${label} '${reference?.id}' (${reference?.from}), which does not exist`
        : reference
          ? `${subject}: unable to check ${label} '${reference.id}' (${reference.from}): ${describeCause(problem.error)}`
          : `${subject}: unable to read its ${label} references: ${describeCause(problem.error)}`;
    return {
      code,
      severity: 'error',
      applicationId,
      applicationName,
      message,
      referenceKind: problem.kind,
      referenceId: reference?.id,
      from: reference?.from,
    };
  });
}

/**
 * Read what an application is made of
 * @param {string} applicationId application uuid
 * @returns {Promise<ApplicationReferences>} a promise that resolves to the references of the application
 */
export async function readApplicationReferences({
  applicationId,
  state,
}: {
  applicationId: string;
  state: State;
}): Promise<ApplicationReferences> {
  try {
    const applicationData = await readApplication({ applicationId, state });
    return await resolveApplicationReferences({ applicationData, state });
  } catch (error) {
    throw new FrodoError(
      `Error reading references of ${getCurrentRealmName(state) + ' realm'} application ${applicationId}`,
      error
    );
  }
}

/**
 * Read what an application is made of, by application name
 * @param {string} applicationName application name
 * @returns {Promise<ApplicationReferences>} a promise that resolves to the references of the application
 */
export async function readApplicationReferencesByName({
  applicationName,
  state,
}: {
  applicationName: string;
  state: State;
}): Promise<ApplicationReferences> {
  try {
    const applicationData = await readApplicationByName({
      applicationName,
      state,
    });
    return await resolveApplicationReferences({ applicationData, state });
  } catch (error) {
    throw new FrodoError(
      `Error reading references of ${getCurrentRealmName(state) + ' realm'} application ${applicationName}`,
      error
    );
  }
}

/**
 * Read which application owns which object in the current realm. Reads the
 * applications once and nothing else, because the owned objects are named in
 * the records.
 * @returns {Promise<ApplicationOwnership>} a promise that resolves to the ownership index
 */
export async function readApplicationOwnership({
  state,
}: {
  state: State;
}): Promise<ApplicationOwnership> {
  try {
    const applications = await readApplications({ state });
    return getApplicationOwnership(applications);
  } catch (error) {
    throw new FrodoError(
      `Error reading ownership of ${getCurrentRealmName(state) + ' realm'} applications`,
      error
    );
  }
}

/**
 * Validate an application: check that everything it refers to exists
 * @param {string} applicationId application uuid
 * @returns {Promise<ApplicationValidationFinding[]>} validation findings, empty if every reference resolves
 */
export async function validateApplication({
  applicationId,
  state,
}: {
  applicationId: string;
  state: State;
}): Promise<ApplicationValidationFinding[]> {
  try {
    const applicationData = await readApplication({ applicationId, state });
    return getApplicationFindings({
      applicationReferences: await resolveApplicationReferences({
        applicationData,
        state,
      }),
      state,
    });
  } catch (error) {
    throw new FrodoError(
      `Error validating ${getCurrentRealmName(state) + ' realm'} application ${applicationId}`,
      error
    );
  }
}

/**
 * Validate an application by name: check that everything it refers to exists
 * @param {string} applicationName application name
 * @returns {Promise<ApplicationValidationFinding[]>} validation findings, empty if every reference resolves
 */
export async function validateApplicationByName({
  applicationName,
  state,
}: {
  applicationName: string;
  state: State;
}): Promise<ApplicationValidationFinding[]> {
  try {
    const applicationData = await readApplicationByName({
      applicationName,
      state,
    });
    return getApplicationFindings({
      applicationReferences: await resolveApplicationReferences({
        applicationData,
        state,
      }),
      state,
    });
  } catch (error) {
    throw new FrodoError(
      `Error validating ${getCurrentRealmName(state) + ' realm'} application ${applicationName}`,
      error
    );
  }
}

/**
 * Validate all applications of the realm: check that everything they refer to exists
 * @returns {Promise<ApplicationValidationFinding[]>} validation findings of all applications, empty if every reference resolves
 */
export async function validateApplications({
  state,
}: {
  state: State;
}): Promise<ApplicationValidationFinding[]> {
  try {
    const findings: ApplicationValidationFinding[] = [];
    for (const applicationData of await readApplications({ state })) {
      try {
        findings.push(
          ...getApplicationFindings({
            applicationReferences: await resolveApplicationReferences({
              applicationData,
              state,
            }),
            state,
          })
        );
      } catch (error) {
        // never lose the findings of the other applications
        findings.push({
          code: 'UNREADABLE_REFERENCE',
          severity: 'error',
          applicationId: applicationData._id,
          applicationName: applicationData.name,
          message: `${getCurrentRealmName(state) + ' realm'} application '${applicationData.name}': unable to validate: ${describeCause(error)}`,
        });
      }
    }
    return findings;
  } catch (error) {
    throw new FrodoError(
      `Error validating ${getCurrentRealmName(state) + ' realm'} applications`,
      error
    );
  }
}

/**
 * The status of an application. Only a provisioning application has one, and it is the state of its connector: `active` if the connector is enabled, `inactive` if it is disabled. `none` is every other application, and a provisioning application whose connector configuration does not exist.
 */
export type ApplicationStatus = 'active' | 'inactive' | 'none';

/**
 * The status of an application
 */
export type ApplicationStatusResult = {
  /** Application uuid. */
  applicationId: string;
  /** Application name. */
  applicationName: string;
  /** The connector of a provisioning application. Not set for the other applications. */
  connectorId?: string;
  /** The status of the application. */
  status: ApplicationStatus;
};

/**
 * The result of enabling or disabling an application
 */
export type ApplicationStatusChangeResult = ApplicationStatusResult & {
  /** False if the application was in the requested state already and nothing was written. */
  changed: boolean;
  /** Enabling only: whether the connector answered its connection test within the timeout. */
  ready?: boolean;
  /** Enabling only: the last answer of the connection test, if the connector did not answer within the timeout. */
  error?: string;
};

function getApplicationStatusResult(
  applicationData: ApplicationSkeleton,
  status: ApplicationStatus
): ApplicationStatusResult {
  return {
    applicationId: applicationData._id,
    applicationName: applicationData.name,
    ...(isProvisioningApplication(applicationData) && {
      connectorId: getConnectorId(applicationData),
    }),
    status,
  };
}

async function resolveApplicationStatus({
  applicationData,
  state,
}: {
  applicationData: ApplicationSkeleton;
  state: State;
}): Promise<ApplicationStatusResult> {
  if (!isProvisioningApplication(applicationData)) {
    return getApplicationStatusResult(applicationData, 'none');
  }
  try {
    const enabled = await isConnectorEnabled({
      connectorId: getConnectorId(applicationData),
      state,
    });
    return getApplicationStatusResult(
      applicationData,
      enabled ? 'active' : 'inactive'
    );
  } catch (error) {
    // the connector configuration the application names does not exist
    if (isNotFoundError(error)) {
      return getApplicationStatusResult(applicationData, 'none');
    }
    throw error;
  }
}

async function setApplicationStatus({
  applicationData,
  enabled,
  options,
  state,
}: {
  applicationData: ApplicationSkeleton;
  enabled: boolean;
  options?: ConnectorEnableOptions;
  state: State;
}): Promise<ApplicationStatusChangeResult> {
  if (!isProvisioningApplication(applicationData)) {
    throw new Error(
      `${getCurrentRealmName(state) + ' realm'} application '${applicationData.name}' has no connector, so it has no status to change`
    );
  }
  const connectorId = getConnectorId(applicationData);
  if (enabled) {
    const { changed, ready, error } = await enableConnector({
      connectorId,
      options,
      state,
    });
    return {
      ...getApplicationStatusResult(applicationData, 'active'),
      changed,
      ready,
      ...(error !== undefined && { error }),
    };
  }
  const { changed } = await disableConnector({ connectorId, state });
  return {
    ...getApplicationStatusResult(applicationData, 'inactive'),
    changed,
  };
}

/**
 * Read the status of an application. Only a provisioning application, one with a connector, has a status, and it is the state of its connector: `active` if the connector is enabled, `inactive` if it is disabled. Every other application, and one whose connector configuration does not exist, has status `none`.
 * @param {string} applicationId application uuid
 * @returns {Promise<ApplicationStatusResult>} a promise that resolves to the status of the application
 */
export async function readApplicationStatus({
  applicationId,
  state,
}: {
  applicationId: string;
  state: State;
}): Promise<ApplicationStatusResult> {
  try {
    return await resolveApplicationStatus({
      applicationData: await readApplication({ applicationId, state }),
      state,
    });
  } catch (error) {
    throw new FrodoError(
      `Error reading the status of ${getCurrentRealmName(state) + ' realm'} application ${applicationId}`,
      error
    );
  }
}

/**
 * Read the status of an application by name. See readApplicationStatus.
 * @param {string} applicationName application name
 * @returns {Promise<ApplicationStatusResult>} a promise that resolves to the status of the application
 */
export async function readApplicationStatusByName({
  applicationName,
  state,
}: {
  applicationName: string;
  state: State;
}): Promise<ApplicationStatusResult> {
  try {
    return await resolveApplicationStatus({
      applicationData: await readApplicationByName({ applicationName, state }),
      state,
    });
  } catch (error) {
    throw new FrodoError(
      `Error reading the status of ${getCurrentRealmName(state) + ' realm'} application ${applicationName}`,
      error
    );
  }
}

/**
 * Read the status of every application of the realm: the applications are read once and the enabled state of all connectors in one more request. See readApplicationStatus.
 * @returns {Promise<ApplicationStatusResult[]>} a promise that resolves to the status of every application
 */
export async function readApplicationStatuses({
  state,
}: {
  state: State;
}): Promise<ApplicationStatusResult[]> {
  try {
    const applications = await readApplications({ state });
    const states = applications.some((application) =>
      isProvisioningApplication(application)
    )
      ? await readConnectorEnabledStates({ state })
      : {};
    return applications.map((application) => {
      const enabled = isProvisioningApplication(application)
        ? states[getConnectorId(application)]
        : undefined;
      return getApplicationStatusResult(
        application,
        enabled === undefined ? 'none' : enabled ? 'active' : 'inactive'
      );
    });
  } catch (error) {
    throw new FrodoError(
      `Error reading the status of ${getCurrentRealmName(state) + ' realm'} applications`,
      error
    );
  }
}

/**
 * Enable an application: enable its connector and wait until the connector answers its connection test (see ConnectorOps.enableConnector). An application without a connector has no status to change and is an error.
 * @param {string} applicationId application uuid
 * @param {ConnectorEnableOptions} options how long to wait for the connector to answer (milliseconds)
 * @returns {Promise<ApplicationStatusChangeResult>} a promise that resolves to the status of the application after the change
 */
export async function enableApplication({
  applicationId,
  options,
  state,
}: {
  applicationId: string;
  options?: ConnectorEnableOptions;
  state: State;
}): Promise<ApplicationStatusChangeResult> {
  try {
    return await setApplicationStatus({
      applicationData: await readApplication({ applicationId, state }),
      enabled: true,
      options,
      state,
    });
  } catch (error) {
    throw new FrodoError(
      `Error enabling ${getCurrentRealmName(state) + ' realm'} application ${applicationId}`,
      error
    );
  }
}

/**
 * Enable an application by name. See enableApplication.
 * @param {string} applicationName application name
 * @param {ConnectorEnableOptions} options how long to wait for the connector to answer (milliseconds)
 * @returns {Promise<ApplicationStatusChangeResult>} a promise that resolves to the status of the application after the change
 */
export async function enableApplicationByName({
  applicationName,
  options,
  state,
}: {
  applicationName: string;
  options?: ConnectorEnableOptions;
  state: State;
}): Promise<ApplicationStatusChangeResult> {
  try {
    return await setApplicationStatus({
      applicationData: await readApplicationByName({ applicationName, state }),
      enabled: true,
      options,
      state,
    });
  } catch (error) {
    throw new FrodoError(
      `Error enabling ${getCurrentRealmName(state) + ' realm'} application ${applicationName}`,
      error
    );
  }
}

/**
 * Disable an application: disable its connector. An application without a connector has no status to change and is an error.
 * @param {string} applicationId application uuid
 * @returns {Promise<ApplicationStatusChangeResult>} a promise that resolves to the status of the application after the change
 */
export async function disableApplication({
  applicationId,
  state,
}: {
  applicationId: string;
  state: State;
}): Promise<ApplicationStatusChangeResult> {
  try {
    return await setApplicationStatus({
      applicationData: await readApplication({ applicationId, state }),
      enabled: false,
      state,
    });
  } catch (error) {
    throw new FrodoError(
      `Error disabling ${getCurrentRealmName(state) + ' realm'} application ${applicationId}`,
      error
    );
  }
}

/**
 * Disable an application by name. See disableApplication.
 * @param {string} applicationName application name
 * @returns {Promise<ApplicationStatusChangeResult>} a promise that resolves to the status of the application after the change
 */
export async function disableApplicationByName({
  applicationName,
  state,
}: {
  applicationName: string;
  state: State;
}): Promise<ApplicationStatusChangeResult> {
  try {
    return await setApplicationStatus({
      applicationData: await readApplicationByName({ applicationName, state }),
      enabled: false,
      state,
    });
  } catch (error) {
    throw new FrodoError(
      `Error disabling ${getCurrentRealmName(state) + ' realm'} application ${applicationName}`,
      error
    );
  }
}

// ── The applications as a file set ──────────────────────────────────────────────────────────────────────────────────
//
// One folder for each application, `realms/<realm folder>/applications/<name>/`, with its record and the objects that it owns
// (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0042-config-manager-keeps-everything-an-application-owns-in-one-folder.md,
// everything that an application owns is in one folder). Each object keeps its one writer
// (https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0022-a-configuration-type-has-one-owner-in-every-layer.md,
// one owner per type): the record and the OAuth2 client are made here, and the providers, the connector and the mappings are
// made by the splits of their modules, as their own pulls write them. The scripts and the circles of trust are shared by
// applications and are split once for all of them.

/**
 * The applications in the registry of the configuration types. The type is dynamic and is visited by realm, and exists on Cloud
 * and ForgeOps. Its `importOrder` is 1000 plus its `exportOrder`, as for every type that is not static: after the circles of
 * trust and before the AI agents, which name applications.
 */
export const applicationsConfigType: ConfigTypeDescriptor = {
  key: 'applications',
  scope: 'realm',
  isStatic: false,
  deployments: ['cloud', 'forgeops'],
  exportOrder: 390,
  importOrder: 1390,
  pull: pullApplicationsConfig,
  push: pushApplicationsConfig,
  secrets: 'replace',
};

/** Why something of one application is not in its folder: a sentence that holds no secret. */
export type ApplicationContentProblem = {
  kind: 'unreadable' | 'refused';
  message: string;
};

/**
 * What was read of one application, for `splitApplicationsConfig`: each object as the tenant answered it.
 * @property {unknown} record the application record
 * @property {unknown} client Optional. The OAuth2 client that `ssoEntities.oidcId` names
 * @property {unknown} identityProvider Optional. The SAML2 provider that `ssoEntities.idpPrivateId` names, `{ location, config, metadata }`, with the metadata as its lines
 * @property {unknown} serviceProvider Optional. The SAML2 provider that `ssoEntities.spPrivateId` names, the same way
 * @property {unknown} connector Optional. The connector definition that `connectorId` names
 * @property {unknown[]} mappings Optional. The mappings that `mappingNames` names
 * @property {ApplicationContentProblem[]} problems Optional. Why something of the application could not be read: each is a finding, and the folder of the application is not owned
 * @property {boolean} notSelected Optional. True for an application of the realm that a narrowed read did not select: only its record is looked at, for the folders and variables that two applications would share, and nothing of it is written or said
 */
export type ApplicationContents = {
  record: unknown;
  client?: unknown;
  identityProvider?: unknown;
  serviceProvider?: unknown;
  connector?: unknown;
  mappings?: unknown[];
  problems?: ApplicationContentProblem[];
  notSelected?: boolean;
};

/** The members of an application record that its file does not hold: its id and revisions, who has access to it and its glossary. */
const RECORD_MEMBERS_NOT_WRITTEN: ReadonlySet<string> = new Set([
  '_id',
  '_rev',
  '_provider',
  'members',
  'owners',
  'roles',
  'glossary',
]);

/** The references of an application that are not pulled: the glossary and the request forms and types of governance. */
const REFERENCES_NOT_PULLED: ReadonlySet<ApplicationReferenceKind> = new Set([
  'glossarySchema',
  'requestForm',
  'requestType',
]);

/** How deep the data of one application may be. */
const APPLICATION_DATA_DEPTH = 64;

/** An application record as plain data, with the name of its folder and the ids of what it owns, each of which a request can have. */
type CheckedApplication = {
  record: Record<string, unknown>;
  name: string;
  folder: string;
  oidcId?: string;
  idpEntityId?: string;
  spEntityId?: string;
  connectorId?: string;
  mappingNames: string[];
};

/** Why an application record is not used: a sentence that holds no value of it, and its name when it has one. */
type RefusedApplication = { refusal: string; name?: string };

/** Whether an id is one name that a request can have, and is not a placeholder: the contract of an id of a file set. */
const isNameOfRequest = (value: string): boolean =>
  refusalOfListId(value, '') === undefined;

/** Whether a value can be the name of a mapping, which names a folder of the file set. */
const isMappingName = (value: unknown): value is string =>
  typeof value === 'string' &&
  value !== '' &&
  value !== '.' &&
  value !== '..' &&
  value.isWellFormed() &&
  !/\p{Cc}/u.test(value) &&
  !value.includes('${');

/** The text that an object holds itself under a member, or the empty text. */
const textMemberOf = (value: unknown, member: string): string => {
  const held = isObject(value) ? ownMemberOf(value, member) : undefined;
  return typeof held === 'string' ? held : '';
};

/** Order two records, or two objects that have a name and an id, by name and then by id. */
const byNameThenId = (one: unknown, other: unknown): number =>
  compareOrdinal(textMemberOf(one, 'name'), textMemberOf(other, 'name')) ||
  compareOrdinal(textMemberOf(one, '_id'), textMemberOf(other, '_id'));

/**
 * The name of the folder of an application: its name with `_` for every character that a file name cannot hold, shortened with a
 * checksum of the complete name when it does not fit.
 * @param {string} name the name of the application
 * @returns {string | undefined} the name of the folder, or undefined for a name that no folder can have
 */
function applicationFolderNameOf(name: string): string | undefined {
  if (name === '.' || name === '..') return undefined;
  try {
    const folder = underscoredName(name, '');
    assertFileSetPath(folder);
    return folder;
  } catch {
    return undefined;
  }
}

/**
 * The entity id that a private id of a record stands for.
 * @param {string} privateId the base64 text of the record
 * @returns {string | null} the entity id, or null when no request can be made with it
 */
function entityIdOfPrivateId(privateId: string): string | null {
  const entityId = decode(privateId);
  return refusalOfListId(entityId, null) === undefined ? entityId : null;
}

/**
 * Check what an application record names, before anything is read for it. Only what the record holds itself is read.
 * @param {unknown} record the record, as plain data: what the tenant answered, or a copy that `partOf` made
 * @returns {CheckedApplication | RefusedApplication} the record with what it names, or why it is not used
 */
function checkApplicationRecord(
  record: unknown
): CheckedApplication | RefusedApplication {
  if (!isObject(record)) {
    return { refusal: 'the record of the application is not an object' };
  }
  const name = ownMemberOf(record, 'name');
  if (typeof name !== 'string' || name === '') {
    return { refusal: 'the application has no name that is a text' };
  }
  const refused = (refusal: string) => ({ refusal, name });
  const folder = applicationFolderNameOf(name);
  if (folder === undefined) {
    return refused('its name is not a name that a folder can have');
  }
  const sso = ownMemberOf(record, 'ssoEntities') ?? {};
  if (!isObject(sso)) return refused('its ssoEntities is not an object');
  // an id that is absent, `null` or empty is no id; one that is not a text is `null` here
  const idOf = (holder: object, member: string): string | undefined | null => {
    const value = ownMemberOf(holder, member);
    if (value === undefined || value === null || value === '') return undefined;
    return typeof value === 'string' ? value : null;
  };
  const oidcId = idOf(sso, 'oidcId');
  const idp = idOf(sso, 'idpPrivateId');
  const sp = idOf(sso, 'spPrivateId');
  const connectorId = idOf(record, 'connectorId');
  if ([oidcId, idp, sp, connectorId].includes(null)) {
    return refused('an id that it names is not a text');
  }
  if (oidcId && !isNameOfRequest(oidcId)) {
    return refused(
      'ssoEntities.oidcId is not one name that a request can have'
    );
  }
  if (connectorId && !isNameOfRequest(connectorId)) {
    return refused('connectorId is not one name that a request can have');
  }
  const idpEntityId = idp ? entityIdOfPrivateId(idp) : undefined;
  // the service provider belongs to the application only when it has an identity provider
  const spEntityId = idp && sp ? entityIdOfPrivateId(sp) : undefined;
  if (idpEntityId === null || spEntityId === null) {
    return refused(
      'ssoEntities does not hold an entity id that a request can have'
    );
  }
  const mappingNames = ownMemberOf(record, 'mappingNames') ?? [];
  if (!Array.isArray(mappingNames) || !mappingNames.every(isMappingName)) {
    return refused('mappingNames is not a list of names');
  }
  return {
    record,
    name,
    folder,
    oidcId: oidcId ?? undefined,
    idpEntityId,
    spEntityId,
    connectorId: connectorId ?? undefined,
    mappingNames: [...new Set(mappingNames)],
  };
}

/**
 * The text of `application.json`.
 * @param {Record<string, unknown>} record the record, as plain data
 * @param {SecretsOfObject} secrets what the rule of the applications for secrets needs to know, which is applied to the record
 * @returns {string} the text of the file, without what `RECORD_MEMBERS_NOT_WRITTEN` names, with every `${` escaped
 * @throws {SecretRefusal} if the rule keeps the record out of a file set
 */
function recordFileText(
  record: Record<string, unknown>,
  secrets: SecretsOfObject
): string {
  const data = escapePlaceholders(
    Object.fromEntries(
      Object.entries(record).filter(
        ([member]) => !RECORD_MEMBERS_NOT_WRITTEN.has(member)
      )
    )
  ) as Record<string, unknown>;
  applySecretRule(data, secrets);
  return serializeExportJson({
    data,
    metadata: {},
    includeMeta: false,
    keepRev: false,
    keepModifiedProperties: false,
  });
}

/**
 * The name of the variable that stands for a secret of the OAuth2 client of an application, `APP_<REALM>_<NAME>_<SUFFIX>`. A
 * realm folder of letters and digits and a name of letters, digits and hyphens stay readable: they are written in upper case,
 * each hyphen as an underscore. Any other realm or name, and a variable that would be longer than `ESV_NAME_LIMIT`
 * characters, ends with the checksum of the exact realm folder and name, so that two realms and names do not give one variable
 * (`Zion HR`, `Zion.HR` and `Zion-HR` give three). Two names that differ only in case give one variable when they are readable,
 * which `splitApplicationsConfig` refuses. The variable depends on the realm and the name only, never on what else is read.
 * @param {string} realmFolder the folder of the realm
 * @param {string} name the name of the application
 * @param {'CLIENT_SECRET' | 'JWKSET'} suffix what the variable stands for
 * @param {(text: string, length: number) => string} checksum Optional. The checksum function; a test gives another one to make two names meet
 * @returns {string} the name of the variable
 */
export function applicationVariableName(
  realmFolder: string,
  name: string,
  suffix: 'CLIENT_SECRET' | 'JWKSET',
  checksum: (text: string, length: number) => string = checksumOf
): string {
  if (/^[A-Za-z0-9]+$/.test(realmFolder) && /^[A-Za-z0-9-]+$/.test(name)) {
    const readable = `APP_${realmFolder}_${name}_${suffix}`
      .toUpperCase()
      .replace(/-/g, '_');
    if (readable.length <= ESV_NAME_LIMIT) return readable;
  }
  const words = (text: string) =>
    text
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '_')
      .replace(/^_|_$/g, '');
  // the checksum ends the variable, and a readable one ends with its suffix, so the two forms never meet
  const tail = `_${suffix}_${checksum(`${realmFolder}\u0000${name}`, 8).toUpperCase()}`;
  const start = ['APP', words(realmFolder), words(name)]
    .filter(Boolean)
    .join('_');
  return `${start.slice(0, ESV_NAME_LIMIT - tail.length).replace(/_$/, '')}${tail}`;
}

/** A member of an OAuth2 client without the writable shape around it, and whether that shape says that it is inherited. */
function unwrapped(member: unknown): { value: unknown; inherited: boolean } {
  if (!isObject(member)) return { value: member, inherited: false };
  return {
    value: ownMemberOf(member, 'value'),
    inherited: ownMemberOf(member, 'inherited') === true,
  };
}

/** A property of an OAuth2 client, as a file, the tenant or an agent group holds it (see `unwrapped`). */
function propertyOfClient(
  client: unknown,
  section: string,
  property: string
): { value: unknown; inherited: boolean } {
  const held = isObject(client) ? ownMemberOf(client, section) : undefined;
  return unwrapped(isObject(held) ? ownMemberOf(held, property) : undefined);
}

/** A value that is a text that is not empty, or nothing. */
const textOf = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;

/** Whether a client type is the one of a confidential client, which has a secret. */
const isConfidentialType = (type: string | undefined): boolean =>
  type?.toLowerCase() === 'confidential';

/** Whether an OAuth2 client is confidential, and so has a secret. */
function isConfidentialClient(client: Record<string, unknown>): boolean {
  return isConfidentialType(
    textOf(
      propertyOfClient(client, 'coreOAuth2ClientConfig', 'clientType').value
    )
  );
}

/** Whether a member holds a value. */
const isHeld = (value: unknown): boolean =>
  value !== undefined && value !== null && value !== '';

/**
 * The file of the OAuth2 client of an application: the plain shape, with every `${` escaped, the secret of a confidential client
 * as a placeholder and a key set that holds private or secret key material as a placeholder. A password that the client holds
 * anyway is not written either.
 * @param {Record<string, unknown>} client the client, as plain data
 * @param {string} name the name of the application, which names the variables
 * @param {string} realmFolder the folder of the realm, which names the variables
 * @param {(text: string, length: number) => string} checksum Optional. The checksum function of the variables
 * @returns {{ content: string; notices: string[]; variables: string[] }} the text of the file, what was replaced, and the variables that it names
 */
function clientFileOf({
  client,
  name,
  realmFolder,
  checksum,
  secrets,
}: {
  client: Record<string, unknown>;
  name: string;
  realmFolder: string;
  checksum?: (text: string, length: number) => string;
  secrets: SecretsOfObject;
}): { content: string; notices: string[]; variables: string[] } {
  const data = escapePlaceholders(toPlainShape(client).value) as Record<
    string,
    unknown
  >;
  const notices: string[] = [];
  const variables: string[] = [];
  let holdsPassword = isHeld(ownMemberOf(data, 'userpassword'));
  // AM answers the password of this group with `null`: a value that is there all the same is not written
  const core = ownMemberOf(data, 'coreOAuth2ClientConfig');
  if (isObject(core) && isHeld(ownMemberOf(core, 'userpassword'))) {
    delete core.userpassword;
    holdsPassword = true;
  }
  if (holdsPassword || isConfidentialClient(client)) {
    const variable = applicationVariableName(
      realmFolder,
      name,
      'CLIENT_SECRET',
      checksum
    );
    data.userpassword = `\${${variable}}`;
    variables.push(variable);
    notices.push(
      `OAuth2 client: The secret is not written: the file has \${${variable}} in its place, and a push fills it from the variable of that name`
    );
  }
  const keySet = applicationVariableName(realmFolder, name, 'JWKSET', checksum);
  for (const redacted of redactKeySets(data, name, keySet)) {
    variables.push(redacted.variable);
    notices.push(`OAuth2 client: ${redactedKeySetNotice(redacted)}`);
  }
  // the rule of the applications for what is left, after the secret and the key set that the client has a variable of its own for
  applySecretRule(data, {
    ...secrets,
    // the record and the client of an application can hold a member of one name, each with a variable of its own
    part: 'oauth2-client',
    tell: (message) => notices.push(`OAuth2 client: ${message}`),
  });
  return {
    content: serializeExportJson({
      data,
      metadata: {},
      includeMeta: false,
      keepRev: false,
      keepModifiedProperties: true,
    }),
    notices,
    variables,
  };
}

/**
 * The file of one SAML2 provider of an application, which is the file that `splitSaml2ProvidersConfig` makes of it.
 * @param {unknown} provider `{ location, config, metadata }`, as plain data
 * @param {string} realm the realm, which names the references of the secrets
 * @param {string} entityId the entity id that the record names, which the provider has to have
 * @returns {{ content?: string; problems: ApplicationContentProblem[]; notices: string[] }} the text of the file, when it could be made, and what was found
 */
function providerFileOf({
  provider,
  realm,
  entityId,
}: {
  provider: unknown;
  realm: string;
  entityId: string;
}): {
  content?: string;
  problems: ApplicationContentProblem[];
  notices: string[];
} {
  const config = isObject(provider)
    ? ownMemberOf(provider, 'config')
    : undefined;
  if (!isObject(config) || ownMemberOf(config, 'entityId') !== entityId) {
    return {
      problems: [
        {
          kind: 'refused',
          message: 'it is not the provider that the record names',
        },
      ],
      notices: [],
    };
  }
  const { fileSet, findings } = splitSaml2ProvidersConfig({
    providers: { [realm]: [provider] },
  });
  return {
    content: fileSet.files[0]?.content,
    problems: findings
      .filter((finding) => finding.kind !== 'notice')
      .map(({ message }) => ({ kind: 'refused', message })),
    notices: findings
      .filter((finding) => finding.kind === 'notice')
      .map(({ message }) => message),
  };
}

/**
 * A member of what was read of an application, as plain data.
 * @param {unknown} content what was read of the application
 * @param {string} member the member
 * @returns {{ value?: unknown; hostile?: true }} the copy of the value; nothing when it is not there; `hostile` when it cannot be read as plain data
 */
function partOf(
  content: unknown,
  member: string
): { value?: unknown; hostile?: true } {
  try {
    if (!isObject(content)) return { hostile: true };
    const held = ownPlainMember(content, member);
    if (held === null) return { hostile: true };
    if (held === undefined || held.value === undefined || held.value === null) {
      return {};
    }
    return { value: copyOfPlainData(held.value, APPLICATION_DATA_DEPTH) };
  } catch {
    return { hostile: true };
  }
}

/** The problems that the read of an application gave, as they are used. */
function problemsOf(content: unknown): ApplicationContentProblem[] {
  const { value } = partOf(content, 'problems');
  return Array.isArray(value)
    ? value.flatMap((problem) => {
        const message = textMemberOf(problem, 'message');
        const kind: ApplicationContentProblem['kind'] =
          textMemberOf(problem, 'kind') === 'refused'
            ? 'refused'
            : 'unreadable';
        return message === '' ? [] : [{ kind, message }];
      })
    : [];
}

/**
 * The files of one application folder: the record and the objects that the record names.
 * @returns {{ files: VirtualFile[]; problems: ApplicationContentProblem[]; notices: string[]; variables: string[]; complete: boolean }} the files; why something is missing; what was replaced; the variables that the files name; and whether every object that the record names has its file
 */
function filesOfApplication({
  checked,
  content,
  base,
  realm,
  realmFolder,
  connectors,
  twin,
  checksum,
}: {
  checked: CheckedApplication;
  content: unknown;
  base: string;
  realm: string;
  realmFolder: string;
  connectors: ReturnType<typeof splitConnectorFileTexts>;
  twin: boolean;
  checksum?: (text: string, length: number) => string;
}): {
  files: VirtualFile[];
  problems: ApplicationContentProblem[];
  notices: string[];
  variables: string[];
  complete: boolean;
} {
  const given = problemsOf(content);
  const problems = [...given];
  const notices: string[] = [];
  const variables: string[] = [];
  // the rule of the applications for secrets, on the files that are not made by the split of another type
  const secrets: SecretsOfObject = {
    type: applicationsConfigType,
    realm: realmFolder,
    name: checked.name,
    names: createVariableNames(),
    tell: (message) => notices.push(message),
  };
  const files: VirtualFile[] = [];
  try {
    files.push({
      path: `${base}/application.json`,
      content: recordFileText(checked.record, secrets),
    });
  } catch (error) {
    if (!(error instanceof SecretRefusal)) throw error;
    // the folder of an application without its record is no application: nothing of it is written
    problems.push({ kind: 'refused', message: error.message });
    return { files, problems, notices, variables, complete: false };
  }
  let absent = false;
  const take = (member: string, words: string): unknown => {
    const part = partOf(content, member);
    if (part.hostile) {
      problems.push({
        kind: 'refused',
        message: `${words}: it is not plain data`,
      });
    } else if (part.value === undefined) {
      absent = true;
    }
    return part.value;
  };

  if (checked.oidcId !== undefined) {
    const client = take('client', 'OAuth2 client');
    if (client !== undefined) {
      if (!isObject(client) || ownMemberOf(client, '_id') !== checked.oidcId) {
        problems.push({
          kind: 'refused',
          message:
            'OAuth2 client: it is not the one that ssoEntities.oidcId names',
        });
      } else {
        let file: ReturnType<typeof clientFileOf> | undefined;
        try {
          file = clientFileOf({
            client,
            name: checked.name,
            realmFolder,
            checksum,
            secrets,
          });
        } catch (error) {
          if (!(error instanceof SecretRefusal)) throw error;
          problems.push({
            kind: 'refused',
            message: `OAuth2 client: ${error.message}`,
          });
        }
        if (file === undefined) {
          // what keeps it out is said above
        } else if (twin && file.variables.length > 0) {
          // no reference is written for either of two names that differ only in case
          problems.push({
            kind: 'refused',
            message:
              'OAuth2 client: it is not written: another application of the realm has this name but for its case, and both would share the variable of the secret',
          });
        } else {
          files.push({
            path: `${base}/oauth2-client.json`,
            content: file.content,
          });
          notices.push(...file.notices);
          variables.push(...file.variables);
        }
      }
    }
  }

  const providers = [
    {
      member: 'identityProvider',
      role: 'idp',
      words: 'SAML identity provider',
      entityId: checked.idpEntityId,
    },
    {
      member: 'serviceProvider',
      role: 'sp',
      words: 'SAML service provider',
      // one provider that both ids name has one file
      entityId:
        checked.spEntityId === checked.idpEntityId
          ? undefined
          : checked.spEntityId,
    },
  ];
  for (const { member, role, words, entityId } of providers) {
    if (entityId === undefined) continue;
    const provider = take(member, words);
    if (provider === undefined) continue;
    const file = providerFileOf({ provider, realm, entityId });
    if (file.content !== undefined) {
      files.push({ path: `${base}/saml/${role}.json`, content: file.content });
    }
    problems.push(
      ...file.problems.map(({ kind, message }) => ({
        kind,
        message: `${words}: ${message}`,
      }))
    );
    notices.push(...file.notices.map((notice) => `${words}: ${notice}`));
  }

  if (checked.connectorId !== undefined) {
    const connector = take('connector', 'connector');
    if (connector !== undefined) {
      const connectorId = `${CONNECTOR_TYPE}/${checked.connectorId}`;
      const about = connectors.findings.filter(({ id }) => id === connectorId);
      const text =
        textMemberOf(connector, '_id') === connectorId
          ? connectors.texts.get(connectorId)
          : undefined;
      if (text === undefined) {
        const reason = about.find(({ kind }) => kind !== 'notice')?.message;
        problems.push({
          kind: 'refused',
          message: `connector: ${reason ?? 'it is not the one that connectorId names'}`,
        });
      } else {
        files.push({ path: `${base}/connector.json`, content: text });
        notices.push(
          ...about
            .filter(({ kind }) => kind === 'notice')
            .map(({ message }) => `connector: ${message}`)
        );
      }
    }
  }

  if (checked.mappingNames.length > 0) {
    const mappings = take('mappings', 'mappings');
    if (mappings !== undefined) {
      const list = Array.isArray(mappings) ? mappings : [];
      const found = checked.mappingNames.flatMap((name) => {
        // a name can be that of a mapping of the `sync` configuration and of a mapping configuration: the split says so
        const named = list.filter(
          (entry) => isObject(entry) && ownMemberOf(entry, 'name') === name
        ) as Record<string, unknown>[];
        if (named.length === 0) absent = true;
        return named.map((mapping) => {
          // a file has no revision, and a mapping of the `sync` configuration has no id of its own
          const written = { ...mapping };
          delete written._rev;
          if (textMemberOf(written, '_id').startsWith('sync/')) {
            delete written._id;
          }
          return written;
        });
      });
      const split = splitMappingsIntoFolder({
        mappings: found,
        folder: `${base}/mappings`,
      });
      files.push(...split.fileSet.files);
      problems.push(
        ...split.findings
          .filter(({ kind }) => kind !== 'notice')
          .map(({ message }): ApplicationContentProblem => ({
            kind: 'refused',
            message: `mappings: ${message}`,
          }))
      );
      notices.push(
        ...split.findings
          .filter(({ kind }) => kind === 'notice')
          .map(({ message }) => `mappings: ${message}`)
      );
    }
  }

  // an object that the record names and that was not given, with no reason from the read, is a problem of its own
  if (absent && given.length === 0) {
    problems.push({
      kind: 'unreadable',
      message: 'an object that the record names was not given',
    });
  }
  return {
    files,
    problems,
    notices,
    variables,
    complete: !absent && problems.length === 0,
  };
}

/**
 * The files of the applications of one realm, its findings and the folders that are owned.
 */
function splitApplicationsOfRealm({
  contents,
  realm,
  realmFolder,
  partial,
  connectors,
  variables,
  checksum,
}: {
  contents: unknown[];
  realm: string;
  realmFolder: string;
  partial: boolean;
  connectors: ReturnType<typeof splitConnectorFileTexts>;
  variables: Map<string, string>;
  checksum?: (text: string, length: number) => string;
}): {
  files: VirtualFile[];
  ownedFolders: string[];
  findings: PullFinding[];
} {
  const folderOfRealm = `realms/${realmFolder}/applications`;
  const files: VirtualFile[] = [];
  const findings: PullFinding[] = [];
  const applications = contents
    .map((content) => {
      const record = partOf(content, 'record');
      const checked: CheckedApplication | RefusedApplication = record.hostile
        ? {
            refusal: 'the record of the application is not plain data',
            name: nameOfRecord(content),
          }
        : checkApplicationRecord(record.value);
      const selected = partOf(content, 'notSelected').value !== true;
      return { content, record: record.value, checked, selected };
    })
    .sort((one, other) => byNameThenId(one.record, other.record));
  // the spellings of each name but for case, over every application of the realm, selected or not
  const spellings = new Map<string, Set<string>>();
  for (const { checked } of applications) {
    if ('refusal' in checked) continue;
    const folded = checked.name.toLowerCase();
    spellings.set(
      folded,
      (spellings.get(folded) ?? new Set()).add(checked.name)
    );
  }
  const claimed = new Map<string, { id: string; base: string }>();
  const owned = new Set<string>();
  // the findings of a selection say the name of the application that they are about
  const named = (name: string) => (partial ? { name } : {});
  let allWritten = true;
  for (const { content, checked, selected } of applications) {
    if ('refusal' in checked) {
      if (!selected) continue;
      findings.push(
        checked.name === undefined
          ? {
              kind: 'refused',
              message: `${checked.refusal} (in the realm ${realmFolder})`,
            }
          : {
              kind: 'refused',
              id: `${realmFolder}/${checked.name}`,
              ...named(checked.name),
              message: checked.refusal,
            }
      );
      allWritten = false;
      continue;
    }
    const id = `${realmFolder}/${checked.name}`;
    const about = named(checked.name);
    const key = sameOnAnyFileSystem(checked.folder);
    const first = claimed.get(key);
    if (first !== undefined) {
      // one folder for two applications is owned for neither
      owned.delete(first.base);
      if (!selected) continue;
      findings.push({
        kind: 'collision',
        id,
        ...about,
        firstId: first.id,
        message: 'another application has the same folder name',
      });
      allWritten = false;
      continue;
    }
    const base = `${folderOfRealm}/${checked.folder}`;
    claimed.set(key, { id, base });
    // one that was not selected only takes its folder
    if (!selected) continue;
    const application = filesOfApplication({
      checked,
      content,
      base,
      realm,
      realmFolder,
      connectors,
      twin: (spellings.get(checked.name.toLowerCase())?.size ?? 0) > 1,
      checksum,
    });
    files.push(...application.files);
    findings.push(
      ...application.problems.map(({ kind, message }) => ({
        kind,
        id,
        ...about,
        message,
      })),
      ...application.notices.map((message) => ({
        kind: 'notice' as const,
        id,
        ...about,
        message,
      }))
    );
    for (const variable of application.variables) {
      const owner = variables.get(variable);
      if (owner === undefined) {
        variables.set(variable, id);
      } else if (owner !== id) {
        findings.push({
          kind: 'notice',
          id,
          ...about,
          message: `the variable ${variable} is also the variable of another application: a push fills both from it, so they would get the same value, and one of the two has to be given another name`,
        });
      }
    }
    if (application.complete) owned.add(base);
    else allWritten = false;
  }
  return {
    files,
    // the folder of the realm is owned only when it holds every application of the realm, else each complete folder is
    ownedFolders: !partial && allWritten ? [folderOfRealm] : [...owned],
    findings,
  };
}

/**
 * The variables that the applications of a narrowed read that were not selected would have, each with the id of its
 * application. Only their records were read, so each one with an OAuth2 client counts with every variable that its client file
 * could name: the secret, the key set and a second key set.
 */
function variablesOfNotSelected(
  applications: Record<string, unknown>,
  checksum?: (text: string, length: number) => string
): [string, string][] {
  return Object.entries(applications).flatMap(([realm, contents]) => {
    const realmFolder = realmFolderIfName(realm);
    if (realmFolder === undefined || !Array.isArray(contents)) return [];
    return contents.flatMap((content): [string, string][] => {
      if (partOf(content, 'notSelected').value !== true) return [];
      const record = partOf(content, 'record');
      const checked = record.hostile
        ? undefined
        : checkApplicationRecord(record.value);
      if (checked === undefined || 'refusal' in checked) return [];
      if (checked.oidcId === undefined) return [];
      const variableOf = (suffix: 'CLIENT_SECRET' | 'JWKSET') =>
        applicationVariableName(realmFolder, checked.name, suffix, checksum);
      const keySet = variableOf('JWKSET');
      return [variableOf('CLIENT_SECRET'), keySet, `${keySet}_2`].map(
        (variable) => [variable, `${realmFolder}/${checked.name}`]
      );
    });
  });
}

/** The name that a record holds itself, for the finding about a record that cannot be read as plain data. */
function nameOfRecord(content: unknown): string | undefined {
  try {
    const record = ownPlainMember(content as object, 'record')?.value;
    const name = ownPlainMember(record as object, 'name')?.value;
    return typeof name === 'string' && name !== '' ? name : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The files of the scripts, or of the circles of trust, that the applications use. They are named over every object of the realm,
 * as the pull of their type names them, so that a file of one is never written where that pull writes the file of another: what
 * the split of all of them refuses, or finds to have the name of another, is not written. The findings are the ones about an
 * object that is used.
 * @returns {{ files: VirtualFile[]; findings: PullFinding[] }} the files and the findings
 */
function splitSharedObjects({
  realms,
  used,
  all,
  split,
  words,
}: {
  realms: string[];
  used: Record<string, unknown[]>;
  all?: Record<string, unknown[]>;
  split: (byRealm: Record<string, unknown[]>) => PullResult;
  words: string;
}): { files: VirtualFile[]; findings: PullFinding[] } {
  const usedOf = realms.flatMap((realm): [string, unknown[]][] => {
    const list = ownMemberOf(used, realm);
    return Array.isArray(list) && list.length > 0 ? [[realm, list]] : [];
  });
  const idOf = (realm: string, entry: unknown) =>
    `${realmFolderIfName(realm)}/${textMemberOf(entry, '_id')}`;
  const whole = split(
    Object.fromEntries(
      usedOf.map(([realm, list]) => {
        const every = all ? ownMemberOf(all, realm) : undefined;
        return [realm, Array.isArray(every) ? every : list];
      })
    )
  );
  const ids = new Set(
    usedOf.flatMap(([realm, list]) => list.map((entry) => idOf(realm, entry)))
  );
  const about = whole.findings.filter(
    ({ id, firstId }) => ids.has(id) || ids.has(firstId)
  );
  const left = new Set(
    about.filter(({ kind }) => kind !== 'notice').map(({ id }) => id)
  );
  const written = split(
    Object.fromEntries(
      usedOf.map(([realm, list]) => [
        realm,
        list.filter((entry) => !left.has(idOf(realm, entry))),
      ])
    )
  );
  return {
    files: written.fileSet.files,
    findings: about.map((finding) => ({
      ...finding,
      message: `${words}: ${finding.message}`,
    })),
  };
}

/**
 * The connector definitions of every application, one for each id, for the one split that names the references of their secrets.
 */
function connectorsOf(applications: Record<string, unknown>): unknown[] {
  const connectors = new Map<string, unknown>();
  for (const contents of Object.values(applications)) {
    if (!Array.isArray(contents)) continue;
    for (const content of contents) {
      const { value } = partOf(content, 'connector');
      const id = textMemberOf(value, '_id');
      if (id !== '' && !connectors.has(id)) connectors.set(id, value);
    }
  }
  return [...connectors.values()];
}

/**
 * Split what was read of the applications into a file set: one folder for each application (see
 * `Application.pullApplicationsConfig` of the facade for its files and the findings), and the files of the scripts and circles of
 * trust that they share, each once. Pure: it reads no tenant and no file, and prints nothing; what it is given is not changed.
 * @param {Record<string, ApplicationContents[]>} applications what was read of the applications of each realm, by the name of the realm
 * @param {Record<string, unknown[]>} scripts Optional. The scripts that the applications of each realm use, as `readScript` gives them
 * @param {Record<string, unknown[]>} circlesOfTrust Optional. The circles of trust of the providers of the applications of each realm
 * @param {Record<string, unknown[]>} allScripts Optional. Every script of each realm: the files of the scripts that are used are named over all of them, as `pullScriptsConfig` names them. Default: the ones that are used
 * @param {Record<string, unknown[]>} allCirclesOfTrust Optional. Every circle of trust of each realm, for the same reason. Default: the ones that are used
 * @param {unknown[]} connectorDefinitions Optional. Every connector definition of the tenant: the references of the secrets of the connectors are named over all of them, as `pullConnectorDefinitionsConfig` names them, so that the names do not depend on which applications are split. Default: the definitions of the applications that are given
 * @param {boolean} partial Optional. True when the read was narrowed to some applications: the set then owns no folder of a realm, only folders of applications, and a finding about an application says its `name`. Default: false
 * @param {(text: string, length: number) => string} checksum Optional. The checksum function of the variables; a test gives another one to make two names meet
 * @returns {PullResult} the file set, and the findings (the ids are `<realm folder>/<name of the application>`, `<realm folder>/<id>` for a script or a circle of trust)
 */
export function splitApplicationsConfig({
  applications,
  scripts = {},
  circlesOfTrust = {},
  allScripts,
  allCirclesOfTrust,
  connectorDefinitions,
  partial = false,
  checksum,
}: {
  applications: Record<string, ApplicationContents[]>;
  scripts?: Record<string, unknown[]>;
  circlesOfTrust?: Record<string, unknown[]>;
  allScripts?: Record<string, unknown[]>;
  allCirclesOfTrust?: Record<string, unknown[]>;
  connectorDefinitions?: unknown[];
  partial?: boolean;
  checksum?: (text: string, length: number) => string;
}): PullResult {
  const files: VirtualFile[] = [];
  const ownedFolders: string[] = [];
  const findings: PullFinding[] = [];
  const connectors = splitConnectorFileTexts(
    connectorDefinitions ?? connectorsOf(applications)
  );
  // a selected application that shares a variable with one that was not selected says so, as in a pull of all of them
  const variables = new Map<string, string>(
    variablesOfNotSelected(applications, checksum)
  );
  const takenFolders = new Map<string, string>();
  const realms: string[] = [];
  for (const [realm, contents] of Object.entries(applications)) {
    const realmFolder = realmFolderIfName(realm);
    if (realmFolder === undefined || !Array.isArray(contents)) {
      findings.push({
        kind: 'refused',
        id: realm,
        message:
          'it is not the name of a realm, or it holds no list of applications',
      });
      continue;
    }
    const key = sameOnAnyFileSystem(`realms/${realmFolder}`);
    const first = takenFolders.get(key);
    if (first !== undefined) {
      findings.push({
        kind: 'collision',
        id: realmFolder,
        firstId: first,
        message: 'another realm has the same file name',
      });
      continue;
    }
    takenFolders.set(key, realmFolder);
    realms.push(realm);
    const split = splitApplicationsOfRealm({
      contents,
      realm,
      realmFolder,
      partial,
      connectors,
      variables,
      checksum,
    });
    files.push(...split.files);
    ownedFolders.push(...split.ownedFolders);
    findings.push(...split.findings);
  }
  // the folders of the scripts and of the circles of trust are not owned: the set holds only the ones that applications use
  const shared = [
    splitSharedObjects({
      realms,
      used: scripts,
      all: allScripts,
      split: (byRealm) => splitScriptsConfig({ scripts: byRealm }),
      words: 'a script that an application uses',
    }),
    splitSharedObjects({
      realms,
      used: circlesOfTrust,
      all: allCirclesOfTrust,
      split: (byRealm) => splitCirclesOfTrustConfig({ circles: byRealm }),
      words: 'a circle of trust that an application uses',
    }),
  ];
  for (const split of shared) {
    files.push(...split.files);
    findings.push(...split.findings);
  }
  return { fileSet: buildFileSet({ files, ownedFolders }), findings };
}

/** What one read of an object by its id gave: the object, or why it could not be read. */
type ReadAnswer = { value: unknown } | { reason: string };

/**
 * Make a read of objects by their ids that reads each id once: the answer is kept and given again.
 * @param {(id: string) => Promise<unknown>} read the read
 * @returns {(id: string) => Promise<ReadAnswer>} the read that keeps its answers
 */
function readingOnce(
  read: (id: string) => Promise<unknown>
): (id: string) => Promise<ReadAnswer> {
  const answers = new Map<string, Promise<ReadAnswer>>();
  return (id) => {
    let answer = answers.get(id);
    if (answer === undefined) {
      answer = read(id).then(
        (value) => ({ value }),
        (error) => ({
          reason: `could not be read from the tenant${statusWords(error)}`,
        })
      );
      answers.set(id, answer);
    }
    return answer;
  };
}

/**
 * The reads that the applications can share: each list is read once (the connector definitions and the mappings for the pull,
 * the scripts and the circles of trust for each realm), and the objects of a realm that applications use are kept.
 */
type SharedReads = {
  connectors: (id: string) => Promise<ReadAnswer>;
  mappings: (id: string) => Promise<ReadAnswer>;
  allScripts: (id: string) => Promise<ReadAnswer>;
  allCirclesOfTrust: (id: string) => Promise<ReadAnswer>;
  usedScripts: Map<string, unknown>;
  usedCircles: Map<string, unknown>;
};

/**
 * The problem of a reference that could not be followed.
 * @param {ApplicationReferenceProblem} problem the problem, as `readApplicationReferences` gives it
 * @returns {ApplicationContentProblem} the sentence, which names what was not found
 */
function problemOfReference(
  problem: ApplicationReferenceProblem
): ApplicationContentProblem {
  const label = REFERENCE_KIND_LABELS[problem.kind];
  const { reference } = problem;
  if (reference === undefined) {
    return {
      kind: 'unreadable',
      message: `its ${label} references could not be read from the tenant${statusWords(problem.error)}`,
    };
  }
  const named = `the ${label} '${shownInNotice(String(reference.id))}'`;
  const by =
    reference.from === 'require'
      ? 'a script of the application'
      : reference.from;
  // a script that was never asked for (see `followScript`)
  if (
    problem.kind === 'script' &&
    refusalOfListId(String(reference.id), '') !== undefined
  ) {
    return {
      kind: 'refused',
      message: `${named} that ${by} names is not one name that a request can have`,
    };
  }
  return {
    kind: 'unreadable',
    message:
      problem.reason === 'missing'
        ? `${named} that ${by} names does not exist`
        : `${named} could not be read from the tenant${statusWords(problem.error)}`,
  };
}

/**
 * Read what one application is made of, with the state set to its realm: its references, each object that it owns, and the
 * scripts and circles of trust that it shares with others, which are taken from the list of them. Nothing is read for a record
 * that is refused or is not plain data, and no object that does not exist is read.
 * @returns {Promise<ApplicationContents>} what was read, with the problems; the shared objects are added to `reads`
 */
async function readApplicationContents({
  listed,
  reads,
  state,
}: {
  listed: unknown;
  reads: SharedReads;
  state: State;
}): Promise<ApplicationContents> {
  const problems: ApplicationContentProblem[] = [];
  const contents: ApplicationContents = { record: listed, problems };
  // the split says why a record is refused, or is not plain data
  if (partOf(contents, 'record').hostile) return contents;
  const checked = checkApplicationRecord(listed);
  if ('refusal' in checked) return contents;
  const id = textMemberOf(checked.record, '_id');
  if (!isNameOfRequest(id)) {
    problems.push({
      kind: 'refused',
      message: 'its id is not one name that a request can have',
    });
    return contents;
  }
  let record: Record<string, unknown>;
  try {
    const read = await readApplication({ applicationId: id, state });
    const again = partOf({ record: read }, 'record').hostile
      ? { refusal: 'the record of the application is not plain data' }
      : checkApplicationRecord(read);
    if ('refusal' in again) {
      problems.push({ kind: 'refused', message: again.refusal });
      return contents;
    }
    record = again.record;
  } catch (error) {
    problems.push({
      kind: 'unreadable',
      message: `it could not be read from the tenant${statusWords(error)}`,
    });
    return contents;
  }
  let references: ApplicationReferences;
  try {
    references = await resolveApplicationReferences({
      applicationData: record as ApplicationSkeleton,
      state,
    });
  } catch (error) {
    problems.push({
      kind: 'unreadable',
      message: `its references could not be followed${statusWords(error)}`,
    });
    return contents;
  }

  const keyOf = ({ kind, id }: ApplicationReference) => `${kind}:${id}`;
  const absent = new Set<string>();
  const failed = new Set<string>();
  for (const problem of references.problems) {
    if (REFERENCES_NOT_PULLED.has(problem.kind)) continue;
    if (problem.reference) {
      failed.add(keyOf(problem.reference));
      if (problem.reason === 'missing') absent.add(keyOf(problem.reference));
    }
    problems.push(problemOfReference(problem));
  }
  // what the resolution of the references already said is not said again
  const unreadable = (reference: ApplicationReference, message: string) => {
    if (!failed.has(keyOf(reference))) {
      problems.push({ kind: 'unreadable', message });
    }
  };

  for (const reference of references.references) {
    if (reference.ownership !== 'owned' || absent.has(keyOf(reference))) {
      continue;
    }
    if (reference.kind === 'oauth2Client') {
      try {
        contents.client = await readOAuth2Client({
          clientId: reference.id,
          state,
        });
      } catch (error) {
        unreadable(
          reference,
          `OAuth2 client: it could not be read from the tenant${statusWords(error)}`
        );
      }
    } else if (reference.kind === 'saml2Provider') {
      const idp = reference.from === 'ssoEntities.idpPrivateId';
      const read = await readNamedProvider({ entityId: reference.id, state });
      if ('failure' in read) {
        unreadable(
          reference,
          `SAML ${idp ? 'identity' : 'service'} provider: ${read.failure.message}`
        );
      } else if (idp) {
        contents.identityProvider = read.provider;
      } else {
        contents.serviceProvider = read.provider;
      }
    } else if (reference.kind === 'connector') {
      // every definition is read, because the references of the secrets are named over all of them
      const answer = await reads.connectors('');
      if ('reason' in answer) {
        unreadable(reference, `connector: it ${answer.reason}`);
      } else {
        contents.connector = (answer.value as unknown[]).find(
          (entry) =>
            textMemberOf(entry, '_id') === `${CONNECTOR_TYPE}/${reference.id}`
        );
      }
    } else if (reference.kind === 'mapping') {
      const answer = await reads.mappings('');
      if ('reason' in answer) {
        unreadable(reference, `mappings: they ${answer.reason}`);
        continue;
      }
      // a name can be that of two mappings, one of each store: both are kept, and the split says which is written
      const named = (answer.value as unknown[]).filter(
        (entry) =>
          isObject(entry) && ownMemberOf(entry, 'name') === reference.id
      );
      if (named.length > 0) (contents.mappings ??= []).push(...named);
    }
  }

  const shared = [
    {
      type: 'script',
      plural: 'scripts',
      read: reads.allScripts,
      used: reads.usedScripts,
    },
    {
      type: 'circleOfTrust',
      plural: 'circles of trust',
      read: reads.allCirclesOfTrust,
      used: reads.usedCircles,
    },
  ] as const;
  for (const { type, plural, read, used } of shared) {
    const wanted = references.references.filter(
      (reference) =>
        reference.kind === type &&
        // every tenant has the default scripts
        reference.isDefault !== true &&
        !failed.has(keyOf(reference))
    );
    if (wanted.length === 0) continue;
    const answer = await read('');
    const list =
      'value' in answer && Array.isArray(answer.value)
        ? (answer.value as unknown[])
        : undefined;
    if (list === undefined) {
      problems.push({
        kind: 'unreadable',
        message: `the ${plural} ${'reason' in answer ? answer.reason : 'could not be read from the tenant'}`,
      });
      continue;
    }
    for (const reference of wanted) {
      const found = list.find(
        (entry) => textMemberOf(entry, '_id') === reference.id
      );
      if (found === undefined) {
        problems.push({
          kind: 'unreadable',
          message: `the ${REFERENCE_KIND_LABELS[type]} '${shownInNotice(reference.id)}' does not exist`,
        });
      } else {
        used.set(reference.id, found);
      }
    }
  }
  return contents;
}

/**
 * The applications of the current realm: every record of the list, and which of them the pull reads, which is each of them or the
 * one that was selected by its id or by its name. A selected pull reads the list too, so that the folders and the variables that
 * two applications would share are decided as in a pull of all of them.
 * @returns {Promise<{ records: unknown[]; isRead: (record: unknown) => boolean } | { finding: PullFinding }>} the records, or why there is none for the selection
 */
async function applicationsOfRealm({
  selector,
  realmFolder,
  state,
}: {
  selector: ObjectSelector | undefined;
  realmFolder: string;
  state: State;
}): Promise<
  | { records: unknown[]; isRead: (record: unknown) => boolean }
  | { finding: PullFinding }
> {
  const records: unknown[] = await readApplications({ state });
  if (!Array.isArray(records)) {
    throw new FrodoError(
      'Error reading the applications: the answer of the tenant holds no list'
    );
  }
  if (selector === undefined) return { records, isRead: () => true };
  const id = ownMemberOf(selector, 'id') as string | undefined;
  const name = ownMemberOf(selector, 'name') as string | undefined;
  const matches = records.filter((record) =>
    id !== undefined
      ? textMemberOf(record, '_id') === id
      : textMemberOf(record, 'name') === name
  );
  if (matches.length === 1) {
    return { records, isRead: (record) => record === matches[0] };
  }
  const word = id !== undefined ? 'id' : 'name';
  const message =
    matches.length === 0
      ? `the realm has no object with this ${word}`
      : `more than one application of the realm has this ${word}`;
  return {
    finding:
      id !== undefined
        ? { kind: 'unreadable', id: `${realmFolder}/${id}`, message }
        : {
            kind: 'unreadable',
            name,
            message: `${message} (in the realm ${realmFolder})`,
          },
  };
}

/**
 * Pull the applications (see `Application.pullApplicationsConfig` of the facade): for every realm that is visited, list the
 * applications, read each one (or the selected one) with what it names, and split what was read with `splitApplicationsConfig`.
 * @param {object} options the options
 * @param {string} options.realm Optional. The one realm to pull; every realm of the deployment when it is left out
 * @param {ObjectSelector} options.select Optional. `{ id }` or `{ name }` of the one application to pull. It counts only when the options hold it themselves
 * @param {State} options.state the state
 * @returns {Promise<PullResult>} the file set, and the findings
 */
export async function pullApplicationsConfig(options: {
  realm?: string;
  select?: ObjectSelector;
  state: State;
}): Promise<PullResult> {
  const { realm, state } = options;
  const { selector, refused } = selectionOfPull(options, ['id', 'name']);
  if (refused !== undefined) return refused;
  const nothing = (finding: PullFinding): PullResult => ({
    fileSet: buildFileSet({ files: [], ownedFolders: [] }),
    findings: [finding],
  });
  if (isCloudRootRealm({ realm, state })) {
    return nothing({
      kind: 'notice',
      id: 'root',
      message:
        'the root realm of a Cloud deployment has no objects of this type',
    });
  }
  const selectedId =
    selector === undefined
      ? undefined
      : (ownMemberOf(selector, 'id') as string | undefined);
  if (selectedId !== undefined && !isNameOfRequest(selectedId)) {
    return nothing({
      kind: 'refused',
      message:
        'the id of the selection is not one name that a request can have',
    });
  }
  let visits: string[];
  try {
    visits = await realmsToVisit({
      realm,
      // the name that the realm holds itself: one without a name of its own is a finding, and no request is sent for it
      realmNames: async () =>
        (await getRealms({ state })).map((r) => listedRealm(r) as string),
      state,
    });
  } catch (error) {
    return nothing({
      kind: 'unreadable',
      id: 'realms',
      message: `the list of realms could not be read${statusWords(error)}`,
    });
  }

  let connectorDefinitions: unknown[] | undefined;
  const connectors = readingOnce(async () => {
    connectorDefinitions = await readConnectors({ state });
    return connectorDefinitions;
  });
  const mappings = readingOnce(() => readMappings({ state }));
  const applications: [string, ApplicationContents[]][] = [];
  const scripts: [string, unknown[]][] = [];
  const circlesOfTrust: [string, unknown[]][] = [];
  const allScripts: [string, unknown[]][] = [];
  const allCirclesOfTrust: [string, unknown[]][] = [];
  const findings: PullFinding[] = [];
  for (const visit of visits) {
    const realmFolder = realmFolderIfName(visit);
    if (realmFolder === undefined) {
      // nothing is read for it, and the split says so
      applications.push([visit, []]);
      continue;
    }
    let everyScript: unknown[] = [];
    let everyCircle: unknown[] = [];
    const reads: SharedReads = {
      connectors,
      mappings,
      allScripts: readingOnce(async () => {
        everyScript = await readScripts({ state });
        return everyScript;
      }),
      allCirclesOfTrust: readingOnce(async () => {
        everyCircle = await readCirclesOfTrust({ entityProviders: [], state });
        return everyCircle;
      }),
      usedScripts: new Map(),
      usedCircles: new Map(),
    };
    try {
      await inRealm({
        realm: visit,
        state,
        work: async () => {
          const listed = await applicationsOfRealm({
            selector,
            realmFolder,
            state,
          });
          if ('finding' in listed) {
            findings.push(listed.finding);
            return;
          }
          const contents: ApplicationContents[] = [];
          for (const record of [...listed.records].sort(byNameThenId)) {
            contents.push(
              listed.isRead(record)
                ? await readApplicationContents({
                    listed: record,
                    reads,
                    state,
                  })
                : { record, notSelected: true }
            );
          }
          applications.push([visit, contents]);
          scripts.push([visit, [...reads.usedScripts.values()]]);
          circlesOfTrust.push([visit, [...reads.usedCircles.values()]]);
          allScripts.push([visit, everyScript]);
          allCirclesOfTrust.push([visit, everyCircle]);
        },
      });
    } catch (error) {
      findings.push({
        kind: 'unreadable',
        id: realmFolder,
        message: `the realm could not be read${statusWords(error)}`,
      });
    }
  }
  const result = splitApplicationsConfig({
    applications: Object.fromEntries(applications),
    scripts: Object.fromEntries(scripts),
    circlesOfTrust: Object.fromEntries(circlesOfTrust),
    allScripts: Object.fromEntries(allScripts),
    allCirclesOfTrust: Object.fromEntries(allCirclesOfTrust),
    connectorDefinitions,
    partial: selector !== undefined,
  });
  return {
    fileSet: result.fileSet,
    findings: [...findings, ...result.findings],
  };
}

// ── The applications as a file set: the push ────────────────────────────────────────────────────────────────────────
//
// A push takes one application at a time. It reads every file of the folder, and the shared scripts and circles of trust that
// the folder needs, fills their placeholders and checks them before it writes anything of the application, and it writes the
// record last. The record and the OAuth2 client are written here. Every other object is written by the push of its type, over a
// reader that holds only the files of the application, so that each object keeps its one writer.

/** Where a provider of an application lives, unless its record says otherwise. */
const DEFAULT_PROVIDER_LOCATION = { idp: 'hosted', sp: 'remote' } as const;

/** The members of an OAuth2 client that the platform sets, which a push does not send. */
const CLIENT_MEMBERS_NOT_SENT = [
  '_id',
  '_rev',
  '_pushApiVersion',
  'createdBy',
  'creationDate',
  'lastModifiedBy',
  'lastModifiedDate',
] as const;

/** What a push reads of a file set: each folder and each file once, so that what is checked is what is written. */
type FilesOfPush = {
  list(path: string): ReturnType<FileSetReader['listDirectory']>;
  read(path: string): Promise<string | undefined>;
};

/** One folder of the applications of a realm: the name that its record has, or why the folder cannot be used. */
type ApplicationFolder = {
  path: string;
  folder: string;
  name?: string;
  error?: FrodoError;
  skipped?: string;
};

/** What a push writes for one application, each object with the files under the paths of the type that pushes it. */
type ApplicationToPush = {
  name: string;
  record: Record<string, unknown>;
  client?: { id: string; data: Record<string, unknown> };
  scripts: string[];
  connector?: Map<string, string>;
  mappings?: Map<string, string>;
  providers?: Map<string, string>;
  circlesOfTrust?: Map<string, string>;
  /** Every object that is written by the record, client, connector, mapping, provider and circle steps, for the check of the ESVs. */
  data: unknown[];
};

/**
 * Read a file of the caller's reader, telling the check of the ESVs which names it wrote.
 * @returns {Promise<string | undefined>} the text, or undefined when the file does not exist
 * @throws {FrodoError} if the file cannot be read, without the request that failed, or the reader gives no text
 */
async function readApplicationFileText(
  reader: FileSetReader,
  path: string,
  state: State
): Promise<string | undefined> {
  let content: unknown;
  try {
    content = await reader.readFile(path);
  } catch (error) {
    throw new FrodoError(`Error reading file ${path}`, withoutRequest(error));
  }
  if (content === undefined) return undefined;
  if (typeof content !== 'string') {
    throw new FrodoError(`The reader did not return text for ${path}.`);
  }
  noteEsvNamesWrittenInFile({ text: content, state });
  return content;
}

/** The files of the caller's reader, each folder listed once and each file read once. */
function filesOfPush(reader: FileSetReader, state: State): FilesOfPush {
  const listings = new Map<
    string,
    Awaited<ReturnType<FileSetReader['listDirectory']>>
  >();
  const texts = new Map<string, string | undefined>();
  return {
    async list(path) {
      if (!listings.has(path)) {
        try {
          listings.set(path, await listFolderAsSpelled(reader, path));
        } catch (error) {
          throw new FrodoError(
            `Error listing the folder ${path}`,
            withoutRequest(error)
          );
        }
      }
      return listings.get(path);
    },
    async read(path) {
      if (!texts.has(path)) {
        texts.set(path, await readApplicationFileText(reader, path, state));
      }
      return texts.get(path);
    },
  };
}

/** A reader that holds the texts given, under their paths. */
function readerOfTexts(texts: Map<string, string>): FileSetReader {
  return {
    async listDirectory(path) {
      const entries = new Map<string, boolean>();
      for (const file of texts.keys()) {
        if (!file.startsWith(`${path}/`)) continue;
        const [name, ...below] = file.slice(path.length + 1).split('/');
        entries.set(name, below.length > 0);
      }
      return [...entries].map(([name, isDirectory]) => ({ name, isDirectory }));
    },
    async readFile(path) {
      return texts.get(path);
    },
  };
}

/** The files of a push as a reader, in which one folder lists only the files that were chosen. */
function readerOfChosenFiles(
  files: FilesOfPush,
  folder?: string,
  chosen?: string
): FileSetReader {
  return {
    async listDirectory(path) {
      const entries = (await files.list(path)) ?? [];
      return path === folder
        ? entries.filter(({ name }) => name === chosen)
        : entries;
    },
    readFile: (path) => files.read(path),
  };
}

/**
 * The path of an entry of a folder that the reader listed.
 * @throws {FrodoError} if the name is not one name of a file, so that the reader is never asked for a path outside the folder
 */
function listedPathOf(folder: string, name: string): string {
  const path = `${folder}/${name}`;
  try {
    if (!isOneSafeSegment(name)) throw new FrodoError('not one name');
    assertFileSetPath(path);
  } catch {
    throw new FrodoError(
      `The reader listed an entry of the folder ${folder} whose name is not one name of a file.`
    );
  }
  return path;
}

/** An error of the push of a type, with the paths of the application's folder in the place of the paths of the type. */
function atApplicationPaths(error: Error, paths: [string, string][]): Error {
  const message = paths.reduce(
    (text, [typePath, path]) => text.split(typePath).join(path),
    error.message
  );
  if (message === error.message) return error;
  // an empty list of causes is no cause
  const causes = error instanceof FrodoError ? error.originalErrors : [];
  return new FrodoError(message, causes.length > 0 ? causes : undefined);
}

/** Add every text of a value to a set. */
function collectTexts(value: unknown, texts: Set<string>): void {
  if (typeof value === 'string') texts.add(value);
  else if (typeof value === 'object' && value !== null) {
    for (const member of Object.values(value)) collectTexts(member, texts);
  }
}

/**
 * The OAuth2 client that is sent for the client of a file: without what the platform sets, and with the secret of the file
 * (`userpassword`, where a pull writes it) in `coreOAuth2ClientConfig.userpassword`, the member that holds the secret of an
 * OAuth2 client. Only a text that is not empty is a secret, in the plain shape or the writable one; anything else that the file
 * holds in one of the two places is not sent.
 * @throws {FrodoError} if the file holds a secret in both places and they differ
 */
function clientToSend(
  client: Record<string, unknown>,
  path: string
): Record<string, unknown> {
  const data = { ...client };
  for (const member of CLIENT_MEMBERS_NOT_SENT) delete data[member];
  const secret = textOf(unwrapped(ownMemberOf(data, 'userpassword')).value);
  delete data.userpassword;
  const core = ownMemberOf(data, 'coreOAuth2ClientConfig') ?? {};
  if (!isObject(core)) {
    if (secret === undefined) return data;
    throw new FrodoError(
      `The file ${path} holds a coreOAuth2ClientConfig that is not an object.`
    );
  }
  const other = textOf(unwrapped(ownMemberOf(core, 'userpassword')).value);
  if (secret !== undefined && other !== undefined && other !== secret) {
    throw new FrodoError(
      `The file ${path} holds two different secrets, userpassword and coreOAuth2ClientConfig.userpassword.`
    );
  }
  const sent: Record<string, unknown> = { ...core };
  delete sent.userpassword;
  if (secret !== undefined || other !== undefined) {
    sent.userpassword = secret ?? other;
  }
  if (
    Object.keys(sent).length > 0 ||
    Object.hasOwn(data, 'coreOAuth2ClientConfig')
  ) {
    data.coreOAuth2ClientConfig = sent;
  }
  return data;
}

/** The token endpoint authentication methods with which a client shows who it is without a secret. */
const AUTHENTICATION_WITHOUT_SECRET: ReadonlySet<string> = new Set([
  'none',
  'private_key_jwt',
  'tls_client_auth',
  'self_signed_tls_client_auth',
]);

/**
 * The members of `signEncOAuth2ClientConfig` that name a signature of a token or a request object: with `HS256` and its like
 * the key is the secret. `tokenEndpointAuthSigningAlgorithm` is not one of them: it says how a client authenticates, which the
 * method decides.
 */
const SIGNING_ALGORITHMS = [
  'idTokenSignedResponseAlg',
  'userinfoSignedResponseAlg',
  'tokenIntrospectionSignedResponseAlg',
  'authorizationResponseSigningAlgorithm',
  'requestParameterSignedAlg',
] as const;

/** The members of `signEncOAuth2ClientConfig` that name how the key of an encryption is agreed. */
const ENCRYPTION_ALGORITHMS = [
  'idTokenEncryptionAlgorithm',
  'userinfoEncryptedResponseAlg',
  'tokenIntrospectionEncryptedResponseAlg',
  'authorizationResponseEncryptionAlgorithm',
  'requestParameterEncryptedAlg',
] as const;

/** An encryption whose key is the secret of the client, directly or to wrap the key that is used. */
const SECRET_KEY_ENCRYPTION = /^(dir|A\d{3}(GCM)?KW)$/;

/**
 * What a property of a client holds once its file is written; `askTenant` false takes the client of the tenant only when it
 * has been read already, for a property whose default needs no secret.
 */
type PropertiesAfterWrite = (
  section: string,
  property: string,
  askTenant?: boolean
) => Promise<unknown>;

/**
 * The client of the tenant, or undefined when the tenant does not have it.
 * @throws {FrodoError} if it cannot be read, without the request that failed
 */
async function readClientOfTenant({
  clientId,
  path,
  realm,
  state,
}: {
  clientId: string;
  path: string;
  realm: string;
  state: State;
}): Promise<unknown> {
  try {
    return await inRealm({
      realm,
      state,
      work: () => readOAuth2Client({ clientId, state }),
    });
  } catch (error) {
    if (isNotFoundError(error)) return undefined;
    throw new FrodoError(
      `The client of the file ${path}, which holds no userpassword, cannot be read from the tenant: nothing was written for the application.`,
      withoutRequest(error)
    );
  }
}

/**
 * The agent group of OAuth2 clients that a client file names, as the tenant holds it.
 * @throws {FrodoError} if the groups cannot be read or the realm has no such group, without the request that failed
 */
async function readGroupOfClient({
  groupId,
  path,
  realm,
  state,
}: {
  groupId: string;
  path: string;
  realm: string;
  state: State;
}): Promise<unknown> {
  try {
    const page = await inRealm({
      realm,
      state,
      work: () => getAgentGroups({ state }),
    });
    const group = itemsOfPage<unknown>(page, 'agent groups').find(
      (entry) =>
        textMemberOf(entry, '_id') === groupId &&
        textMemberOf(
          isObject(entry) ? ownMemberOf(entry, '_type') : undefined,
          '_id'
        ) === 'OAuth2Client'
    );
    if (group === undefined) {
      throw new FrodoError(
        'The realm has no agent group of OAuth2 clients with this id.'
      );
    }
    return group;
  } catch (error) {
    throw new FrodoError(
      `The agent group that the file ${path} names cannot be read from the tenant, and the file holds no userpassword: nothing was written for the application.`,
      withoutRequest(error)
    );
  }
}

/**
 * What the properties of a client hold once its file is written: what the file states, else what the agent group that the file
 * names holds, else what the client of the tenant inherits. A value that the client of the tenant has of its own is not taken:
 * the write replaces the client, and a file that leaves the property out does not keep it. The group and the client are each
 * read once, and only when a property needs it.
 * @returns {PropertiesAfterWrite} the reader of one property
 */
function propertiesAfterWrite({
  client,
  path,
  clientId,
  realm,
  state,
}: {
  client: Record<string, unknown>;
  path: string;
  clientId: string;
  realm: string;
  state: State;
}): PropertiesAfterWrite {
  const groupId = textOf(
    propertyOfClient(client, 'coreOAuth2ClientConfig', 'agentgroup').value
  );
  let group: Promise<unknown> | undefined;
  let held: Promise<unknown> | undefined;
  return async (section, property, askTenant = true) => {
    const stated = propertyOfClient(client, section, property);
    const { value } = stated;
    if (!stated.inherited && value !== undefined && value !== null) {
      if (value !== '') return value;
    }
    if (groupId !== undefined) {
      group ??= readGroupOfClient({ groupId, path, realm, state });
      return propertyOfClient(await group, section, property).value;
    }
    if (held === undefined && !askTenant) return undefined;
    held ??= readClientOfTenant({ clientId, path, realm, state });
    const answered = propertyOfClient(await held, section, property);
    return answered.inherited ? answered.value : undefined;
  };
}

/**
 * The member that makes a client use its secret for a token, whatever it authenticates with: a signature with `HS256` and its
 * like, or an encryption whose key is the secret.
 * @returns {Promise<string | undefined>} the member, or undefined when there is none
 */
async function secretUseForTokens(
  property: PropertiesAfterWrite
): Promise<string | undefined> {
  const held = (member: string) =>
    property('signEncOAuth2ClientConfig', member, false);
  for (const member of SIGNING_ALGORITHMS) {
    if (/^HS\d/.test(textOf(await held(member)) ?? '')) return member;
  }
  for (const member of ENCRYPTION_ALGORITHMS) {
    if (!SECRET_KEY_ENCRYPTION.test(textOf(await held(member)) ?? '')) continue;
    // an ID token is encrypted only where the client says so
    if (
      member === 'idTokenEncryptionAlgorithm' &&
      (await held('idTokenEncryptionEnabled')) !== true
    ) {
      continue;
    }
    return member;
  }
  return undefined;
}

/**
 * Refuse a client that needs its secret and is to be written without one: the write replaces the client, and the secret that
 * the tenant holds for it may not survive that. A public client needs none, and neither does one that authenticates without a
 * secret and signs and encrypts without it. What the client will be once its file is written decides (see
 * `propertiesAfterWrite`); what cannot be told counts as needing the secret.
 * @param {object} options the options
 * @param {Record<string, unknown>} options.client the client that would be sent
 * @param {string} options.path the path of its file
 * @param {string} options.clientId its id
 * @param {string} options.variable the variable that a pull writes for the secret of the client
 * @param {string} options.realm the realm of the application
 * @param {State} options.state the state
 * @throws {FrodoError} if the client needs a secret and there is none for it, or what decides that cannot be read
 */
async function assertClientHasItsSecret({
  client,
  path,
  clientId,
  variable,
  realm,
  state,
}: {
  client: Record<string, unknown>;
  path: string;
  clientId: string;
  variable: string;
  realm: string;
  state: State;
}): Promise<void> {
  const core = ownMemberOf(client, 'coreOAuth2ClientConfig');
  if (isObject(core) && textOf(ownMemberOf(core, 'userpassword'))) return;
  const property = propertiesAfterWrite({
    client,
    path,
    clientId,
    realm,
    state,
  });
  const type = textOf(await property('coreOAuth2ClientConfig', 'clientType'));
  // only a client that is public for certain is let through for its type
  if (type?.toLowerCase() === 'public') return;
  const method = textOf(
    await property('advancedOAuth2ClientConfig', 'tokenEndpointAuthMethod')
  );
  const withoutSecret = AUTHENTICATION_WITHOUT_SECRET.has(method);
  const use = withoutSecret ? await secretUseForTokens(property) : undefined;
  if (withoutSecret && use === undefined) return;
  let why = `The file ${path} is of a confidential client and holds no userpassword`;
  if (type === undefined) {
    why = `The file ${path} holds no userpassword, and whether its client needs one cannot be told: it states no clientType, and neither an agent group that it names nor the client of the tenant gives one`;
  } else if (use !== undefined) {
    why += `, and the client signs or encrypts with its secret (${use})`;
  } else if (method === undefined) {
    why += `, and how it authenticates cannot be told: neither the file, an agent group that it names nor the client of the tenant gives a method, so the default of the platform, which uses the secret, applies`;
  }
  throw new FrodoError(
    `${why}, so the client would be written without its secret: a pull writes "userpassword": "\${${variable}}" there. Nothing was written for the application.`
  );
}

/**
 * The record of an `application.json`, checked.
 * @throws {FrodoError} if the file cannot be used
 */
async function recordOfApplicationFile(
  path: string,
  text: string,
  state: State
): Promise<CheckedApplication> {
  const record = await readFileSetJson({
    reader: readerOfTexts(new Map([[path, text]])),
    path,
    state,
  });
  const checked = checkApplicationRecord(record);
  if ('refusal' in checked) {
    throw new FrodoError(
      `The file ${path} cannot be used: ${checked.refusal}.`
    );
  }
  return checked;
}

/**
 * The folders of the applications of a realm, each with the name that its record has. Of two folders whose records have one name,
 * the later one cannot be used: one application is not pushed twice.
 */
async function applicationFoldersOfRealm(
  files: FilesOfPush,
  base: string,
  state: State
): Promise<ApplicationFolder[]> {
  const entries = ((await files.list(base)) ?? [])
    .filter((entry) => entry.isDirectory)
    .sort((one, other) => compareOrdinal(one.name, other.name));
  const folders: ApplicationFolder[] = [];
  const holders = new Map<string, string>();
  for (const { name: entry } of entries) {
    let path = base;
    let folder = base;
    try {
      folder = listedPathOf(base, entry);
      path = `${folder}/application.json`;
      const text = await files.read(path);
      if (text === undefined) {
        throw new FrodoError(`The folder ${folder} has no application.json.`);
      }
      const { name } = await recordOfApplicationFile(path, text, state);
      const earlier = holders.get(name);
      if (earlier !== undefined) {
        folders.push({
          path,
          folder,
          name,
          error: new FrodoError(
            `The file ${path} holds the name of the application of ${earlier}: one application is not pushed twice.`
          ),
        });
        continue;
      }
      holders.set(name, path);
      folders.push({ path, folder, name });
    } catch (error) {
      folders.push({ path, folder, error: error as FrodoError });
    }
  }
  return folders;
}

/**
 * The scripts of the realm that the client and the providers of an application use, as the names of their configuration files,
 * each library before the scripts that require it. A script that is not in the files is not one that the application has to
 * write (a default script of the platform is in no file).
 * @throws {FrodoError} if a script that is used has a file that cannot be used
 */
async function scriptFilesOfApplication({
  files,
  objects,
  realm,
  realmFolder,
  state,
}: {
  files: FilesOfPush;
  objects: unknown[];
  realm: string;
  realmFolder: string;
  state: State;
}): Promise<string[]> {
  const texts = new Set<string>();
  collectTexts(objects, texts);
  const folder = `realms/${realmFolder}/scripts/scripts-config`;
  if (texts.size === 0 || ((await files.list(folder)) ?? []).length === 0) {
    return [];
  }
  const merged = await mergeScriptsConfig({
    reader: readerOfChosenFiles(files),
    realm,
    state,
  });
  const scripts = new Map<string, { file: string; script: ScriptSkeleton }>();
  const idByName = new Map<string, string>();
  for (const { id, path, object, error } of Object.values(merged).flat()) {
    const file = path.slice(path.lastIndexOf('/') + 1);
    if (error) {
      // the file of a script is called after its id when a pull wrote it
      if (texts.has(file.replace(/\.json$/, ''))) throw error;
      continue;
    }
    const script = object as unknown as ScriptSkeleton;
    scripts.set(id, { file, script });
    idByName.set(script.name, id);
  }
  const ordered: string[] = [];
  const seen = new Set<string>();
  const visit = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    const { file, script } = scripts.get(id);
    const lines = [script.script as string];
    for (const name of getLibraryScriptNames({ ...script, script: lines })) {
      if (idByName.has(name)) visit(idByName.get(name));
    }
    ordered.push(file);
  };
  [...texts]
    .filter((text) => scripts.has(text))
    .sort(compareOrdinal)
    .forEach(visit);
  return ordered;
}

/**
 * The files of the circles of trust of the realm that list a provider of an application.
 * @throws {FrodoError} if a file of a circle of trust of the realm cannot be used, so that the circles of the providers cannot be told
 */
async function circleFilesOfProviders({
  files,
  entityIds,
  realm,
  realmFolder,
  state,
}: {
  files: FilesOfPush;
  entityIds: string[];
  realm: string;
  realmFolder: string;
  state: State;
}): Promise<{ texts: Map<string, string>; circles: unknown[] }> {
  const texts = new Map<string, string>();
  const circles: unknown[] = [];
  const members = new Set(
    entityIds.map((entityId) => `${entityId}|saml2`.toLowerCase())
  );
  const folder = `realms/${realmFolder}/realm-config/saml/COT`;
  if (((await files.list(folder)) ?? []).length === 0) {
    return { texts, circles };
  }
  const merged = await mergeCirclesOfTrustConfig({
    reader: readerOfChosenFiles(files),
    realm,
    state,
  });
  for (const { path, object, error } of Object.values(merged).flat()) {
    if (error) {
      throw new FrodoError(
        `A circle of trust of the realm cannot be used, so the circles of the providers cannot be told: ${path}`,
        error
      );
    }
    const listed = ownMemberOf(object, 'trustedProviders');
    if (
      Array.isArray(listed) &&
      listed.some((member) => members.has(String(member).toLowerCase()))
    ) {
      texts.set(path, await files.read(path));
      circles.push(object);
    }
  }
  return { texts, circles };
}

/**
 * Read everything that a push writes for one application, and check it. A file that the record names and that is missing, a file
 * that cannot be used and a file that names another object than the record refuse the application: nothing of it is written.
 * @returns {Promise<ApplicationToPush>} what is written
 * @throws {FrodoError} if the application cannot be pushed; the message names files, never a value of one
 */
async function applicationToPush({
  files,
  folder,
  realm,
  realmFolder,
  state,
}: {
  files: FilesOfPush;
  folder: string;
  realm: string;
  realmFolder: string;
  state: State;
}): Promise<ApplicationToPush> {
  const recordPath = `${folder}/application.json`;
  const checked = await recordOfApplicationFile(
    recordPath,
    await files.read(recordPath),
    state
  );
  const record = Object.fromEntries(
    Object.entries(checked.record).filter(
      ([member]) => !RECORD_MEMBERS_NOT_WRITTEN.has(member)
    )
  );
  const application: ApplicationToPush = {
    name: checked.name,
    record,
    scripts: [],
    data: [record],
  };
  const missing: string[] = [];
  const read = async (file: string) => {
    const text = await files.read(`${folder}/${file}`);
    if (text === undefined) missing.push(file);
    return text;
  };
  const anotherObject = (file: string, member: string) =>
    new FrodoError(
      `The file ${folder}/${file} is not the object that ${member} of the record names.`
    );

  if (checked.oidcId !== undefined) {
    const path = `${folder}/oauth2-client.json`;
    const text = await read('oauth2-client.json');
    if (text !== undefined) {
      const [client] = await mergeList({
        folder,
        idPrefix: '',
        type: applicationsConfigType,
        reader: readerOfTexts(new Map([[path, text]])),
        state,
        fillValuesOf: keySetFillValues,
      });
      if (client.error) throw client.error;
      if (client.id !== checked.oidcId) {
        throw anotherObject('oauth2-client.json', 'ssoEntities.oidcId');
      }
      const data = clientToSend(client.object, path);
      application.client = { id: client.id, data };
      application.data.push(data);
    }
  }

  const sso = ownMemberOf(checked.record, 'ssoEntities') as object;
  const providers = new Map<string, string>();
  const expected = new Map<string, { entityId: string; file: string }>();
  const roles = [
    ['idp', checked.idpEntityId],
    // one provider that both ids name has one file
    [
      'sp',
      checked.spEntityId === checked.idpEntityId
        ? undefined
        : checked.spEntityId,
    ],
  ] as const;
  for (const [role, entityId] of roles) {
    if (entityId === undefined) continue;
    const file = `saml/${role}.json`;
    const text = await read(file);
    if (text === undefined) continue;
    const stated = ownMemberOf(sso, `${role}Location`);
    const location =
      stated === 'hosted' || stated === 'remote'
        ? stated
        : DEFAULT_PROVIDER_LOCATION[role];
    const path = `realms/${realmFolder}/realm-config/saml/${location}/${role}.json`;
    providers.set(path, text);
    expected.set(path, { entityId, file });
  }
  const providerObjects: unknown[] = [];
  if (providers.size > 0) {
    const merged = await mergeSaml2ProvidersConfig({
      reader: readerOfTexts(providers),
      realm,
      state,
    });
    for (const { path, object, error } of Object.values(merged).flat()) {
      if (error) {
        throw atApplicationPaths(
          error,
          [...expected].map(([typePath, { file }]) => [
            typePath,
            `${folder}/${file}`,
          ])
        );
      }
      const { entityId, file } = expected.get(path);
      const config = object.config as Record<string, unknown>;
      if (config.entityId !== entityId) {
        throw anotherObject(file, 'ssoEntities');
      }
      providerObjects.push(object);
    }
    application.providers = providers;
    application.data.push(...providerObjects);
  }

  if (checked.connectorId !== undefined) {
    const text = await read('connector.json');
    if (text !== undefined) {
      const typePath = 'sync/connectors/connector.json';
      const connector = new Map([[typePath, text]]);
      const [entry] = await mergeConnectorDefinitionsConfig({
        reader: readerOfTexts(connector),
        state,
      });
      if (entry.error) {
        throw atApplicationPaths(entry.error, [
          [typePath, `${folder}/connector.json`],
        ]);
      }
      if (entry.id !== `${CONNECTOR_TYPE}/${checked.connectorId}`) {
        throw anotherObject('connector.json', 'connectorId');
      }
      application.connector = connector;
      application.data.push(entry.object);
    }
  }

  if (checked.mappingNames.length > 0) {
    const texts = new Map<string, string>();
    const mappingsFolder = `${folder}/mappings`;
    for (const sub of (await files.list(mappingsFolder)) ?? []) {
      if (!sub.isDirectory) continue;
      const subFolder = listedPathOf(mappingsFolder, sub.name);
      for (const file of (await files.list(subFolder)) ?? []) {
        if (file.isDirectory) continue;
        const text = await files.read(listedPathOf(subFolder, file.name));
        if (text !== undefined) {
          texts.set(`sync/mappings/${sub.name}/${file.name}`, text);
        }
      }
    }
    const reads = await mergeConnectorMappingsConfig({
      reader: readerOfTexts(texts),
      state,
    });
    const named = reads.filter(
      ({ id, error }) => !error && checked.mappingNames.includes(id)
    );
    const absent = checked.mappingNames.filter(
      (name) => !named.some(({ id }) => id === name)
    );
    const failed = reads.find(({ error }) => error);
    if (absent.length > 0 && failed) {
      const paths: [string, string][] = [['sync/mappings', mappingsFolder]];
      throw new FrodoError(
        `The mapping of ${failed.path.replace(...paths[0])} cannot be used`,
        atApplicationPaths(failed.error, paths)
      );
    }
    missing.push(...absent.map((name) => `the mapping ${name}`));
    const chosen = new Map<string, string>();
    for (const { id, path, object } of named) {
      try {
        mappingIdOf(object, id);
      } catch (error) {
        throw new FrodoError(
          `The file ${path.replace('sync/mappings', mappingsFolder)} cannot be used: ${(error as Error).message}.`
        );
      }
      const below = path.slice(0, path.lastIndexOf('/') + 1);
      for (const [file, text] of texts) {
        if (file.startsWith(below)) chosen.set(file, text);
      }
      application.data.push(object);
    }
    if (chosen.size > 0) application.mappings = chosen;
  }

  if (missing.length > 0) {
    throw new FrodoError(
      `The folder ${folder} is incomplete: the record names objects whose files are missing (${missing.join(', ')}).`
    );
  }

  application.scripts = await scriptFilesOfApplication({
    files,
    objects: [application.client?.data, ...providerObjects],
    realm,
    realmFolder,
    state,
  });
  const entityIds = roles.flatMap(([, entityId]) => entityId ?? []);
  if (entityIds.length > 0) {
    const { texts, circles } = await circleFilesOfProviders({
      files,
      entityIds,
      realm,
      realmFolder,
      state,
    });
    if (texts.size > 0) application.circlesOfTrust = texts;
    application.data.push(...circles);
  }
  // last, so that a file that cannot be used is refused without a request
  if (application.client) {
    await assertClientHasItsSecret({
      client: application.client.data,
      path: `${folder}/oauth2-client.json`,
      clientId: application.client.id,
      variable: applicationVariableName(
        realmFolder,
        checked.name,
        'CLIENT_SECRET'
      ),
      realm,
      state,
    });
  }
  return application;
}

/**
 * The folders that a push takes for a selection: the one of the selected name. A folder that cannot be used and whose name cannot
 * be told is left alone when the selected application is in another folder; when it is in none, such folders are answered, and
 * when there is none of them either, the answer is that no folder holds it.
 */
function selectedFolders(
  folders: ApplicationFolder[],
  name: string,
  id: string
): ApplicationFolder[] {
  const matched = folders.filter((folder) => folder.name === name);
  const unknown = folders.filter((folder) => folder.name === undefined);
  if (matched.length > 0) {
    return [
      ...matched,
      ...unknown.map(({ path, folder }) => ({
        path,
        folder,
        skipped:
          'the file cannot be used, and the application that was selected is in another folder, so this one is left alone',
      })),
    ];
  }
  return unknown.length > 0
    ? unknown
    : [
        {
          path: id,
          folder: id,
          error: new FrodoError(
            'No folder of the realm holds the application that was selected.'
          ),
        },
      ];
}

/**
 * Push the applications (see `Application.pushApplicationsConfig` of the facade): for every realm that the file set has a folder
 * for, or the one asked for, the folders of its applications, one after the other. For each, everything is read and checked, and
 * then written: the scripts, the connector, its mappings, the OAuth2 client, the SAML2 providers, the circles of trust and, last,
 * the record. After a step in which an object fails no later step is taken, so the record is not written. Nothing is deleted.
 * @param {object} options the options
 * @param {FileSetReader} options.reader the reader of the file set
 * @param {string} options.realm Optional. The one realm to push; every realm that the file set has a folder for when it is left out
 * @param {ObjectSelector} options.select Optional. `{ id }` or `{ name }` of the one application to push. It counts only when the options hold it themselves
 * @param {RealmOrder} options.realmOrder Optional. The order of the realms when no one realm was asked for. It counts only when the options hold it themselves
 * @param {State} options.state the state
 * @returns {Promise<PushOutcome[]>} one outcome for each folder
 * @throws {FrodoError} if the reader cannot list the folder `realms`, `realmOrder` is none of the two orders, or the selection is refused
 */
export async function pushApplicationsConfig(options: {
  reader: FileSetReader;
  realm?: string;
  select?: ObjectSelector;
  realmOrder?: RealmOrder;
  state: State;
}): Promise<PushOutcome[]> {
  // the names that files wrote are those of this push
  resetEsvNamesWrittenInFiles(options.state);
  const { reader, realm, state } = options;
  const order = realmOrderOf(options);
  const select = selectionOf(options);
  const selector =
    select === undefined ? undefined : selectorOrThrow(select, ['id', 'name']);
  const selectedId =
    selector && (ownMemberOf(selector, 'id') as string | undefined);
  const selectedName =
    selector && (ownMemberOf(selector, 'name') as string | undefined);
  if (selectedId !== undefined && !isNameOfRequest(selectedId)) {
    throw new FrodoError(
      'The id of the selection is not one name that a request can have.'
    );
  }
  const files = filesOfPush(reader, state);
  const asked = realm && realm !== constants.DEFAULT_REALM_KEY;
  const outcomes: PushOutcome[] = [];
  for (const visit of asked
    ? [realm]
    : await realmsOfTree(reader, order, state)) {
    const realmFolder =
      visit === constants.DEFAULT_REALM_KEY
        ? undefined
        : realmFolderIfName(visit);
    if (realmFolder === undefined) {
      outcomes.push({
        id: visit,
        error: new FrodoError(noFolderSentence(visit)),
      });
      continue;
    }
    const base = `realms/${realmFolder}/applications`;
    // the applications of the realm on the tenant: one list, read before the first write into the realm
    let list: Promise<unknown[]> | undefined;
    const applicationsOfTenant = () =>
      (list ??= inRealm({
        realm: visit,
        state,
        work: async () => {
          const records: unknown = await readApplications({ state });
          if (!Array.isArray(records)) {
            throw new FrodoError(
              'Error reading the applications: the answer of the tenant holds no list'
            );
          }
          return records;
        },
      }).catch((error) => {
        throw withoutRequest(error);
      }));
    let folders: ApplicationFolder[];
    try {
      folders = await applicationFoldersOfRealm(files, base, state);
      if (folders.length === 0 && !(selector && asked)) continue;
      if (isCloudRootRealm({ realm: visit, state })) {
        outcomes.push({
          id: realmFolder,
          skipped: 'the root realm of a Cloud deployment has no applications',
        });
        continue;
      }
      if (selectedName !== undefined) {
        folders = selectedFolders(
          folders,
          selectedName,
          `${realmFolder}/${selectedName}`
        );
      } else if (selectedId !== undefined) {
        const selected = (await applicationsOfTenant()).find(
          (record) => textMemberOf(record, '_id') === selectedId
        );
        if (selected === undefined) {
          outcomes.push({
            id: `${realmFolder}/${selectedId}`,
            error: new FrodoError(
              'The realm has no application with the id that was selected.'
            ),
          });
          continue;
        }
        folders = selectedFolders(
          folders,
          textMemberOf(selected, 'name'),
          `${realmFolder}/${selectedId}`
        );
      }
    } catch (error) {
      outcomes.push({
        id: base,
        error: new FrodoError(
          `The applications of the realm ${realmFolder} could not be pushed`,
          error as Error
        ),
      });
      continue;
    }
    outcomes.push(
      ...(await runPerObject({
        objects: folders
          .filter((folder) => folder.skipped === undefined)
          .map((folder) => ({
            id: folder.error ? folder.path : `${realmFolder}/${folder.name}`,
            application: folder,
          })),
        work: async ({ object: { application: found } }) => {
          if (found.error) throw found.error;
          const application = await applicationToPush({
            files,
            folder: found.folder,
            realm: visit,
            realmFolder,
            state,
          });
          try {
            await assertEsvPlaceholdersInDataBeforeWrite({
              data: application.data,
              fromFiles: true,
              state,
            });
          } catch (error) {
            // the error of a failed read of the ESVs holds the request that failed, with its headers (the bearer token)
            throw withoutRequest(error);
          }
          const same = (await applicationsOfTenant()).filter(
            (record) => textMemberOf(record, 'name') === application.name
          );
          if (same.length > 1) {
            throw new FrodoError(
              'More than one application of the realm has this name, so it is not known which of them the folder is: nothing was written for it.'
            );
          }
          const id =
            same.length === 1 ? textMemberOf(same[0], '_id') : uuidv4();
          if (!isNameOfRequest(id)) {
            throw new FrodoError(
              'The id of the application of this name is not one name that a request can have: nothing was written for it.'
            );
          }
          const step = async (what: string, push: Promise<PushOutcome[]>) => {
            const failed = (await push).filter((outcome) => outcome.error);
            if (failed.length > 0) {
              throw new FrodoError(
                `${what} could not be pushed, so the application record was not written`,
                failed.map((outcome) => outcome.error)
              );
            }
          };
          const scripts = `realms/${realmFolder}/scripts/scripts-config`;
          for (const file of application.scripts) {
            await step(
              'A script that the application uses',
              pushScriptsConfig({
                reader: readerOfChosenFiles(files, scripts, file),
                realm: visit,
                state,
              })
            );
          }
          if (application.connector) {
            await step(
              'The connector',
              pushConnectorDefinitionsConfig({
                reader: readerOfTexts(application.connector),
                state,
              })
            );
          }
          if (application.mappings) {
            await step(
              'A mapping',
              pushConnectorMappingsConfig({
                reader: readerOfTexts(application.mappings),
                state,
              })
            );
          }
          if (application.client) {
            const { id: clientId, data: clientData } = application.client;
            try {
              await inRealm({
                realm: visit,
                state,
                work: () =>
                  updateOAuth2Client({
                    clientId,
                    clientData: clientData as OAuth2ClientSkeleton,
                    state,
                  }),
              });
            } catch (error) {
              // the request that failed holds its headers, which hold the bearer token, and its body, which holds the secret
              throw new FrodoError(
                'The OAuth2 client could not be written, so the application record was not written',
                withoutRequest(error)
              );
            }
          }
          if (application.providers) {
            await step(
              'A SAML2 provider',
              pushSaml2ProvidersConfig({
                reader: readerOfTexts(application.providers),
                realm: visit,
                state,
              })
            );
          }
          if (application.circlesOfTrust) {
            await step(
              'A circle of trust',
              pushCirclesOfTrustConfig({
                reader: readerOfTexts(application.circlesOfTrust),
                realm: visit,
                state,
              })
            );
          }
          const applicationData = { ...application.record, _id: id };
          try {
            await inRealm({
              realm: visit,
              state,
              work: async () => {
                if (same.length === 1) {
                  await updateApplication({
                    applicationId: id,
                    applicationData,
                    state,
                  });
                } else {
                  await createApplication({
                    applicationId: id,
                    applicationData:
                      applicationData as unknown as ApplicationGlossarySkeleton,
                    state,
                  });
                }
              },
            });
          } catch (error) {
            throw new FrodoError(
              'The application record could not be written',
              withoutRequest(error)
            );
          }
        },
      })),
      ...folders
        .filter((folder) => folder.skipped !== undefined)
        .map(({ path, skipped }) => ({ id: path, skipped }))
    );
  }
  return outcomes;
}
