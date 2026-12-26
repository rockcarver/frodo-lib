import {
  IdObjectSkeletonInterface,
  NoIdObjectSkeletonInterface,
} from '../api/ApiTypes';
import {
  deleteConfigEntity as _deleteConfigEntity,
  getConfigEntities as _getConfigEntities,
  getConfigEntitiesByType as _getConfigEntitiesByType,
  getConfigStubs as _getConfigEntityStubs,
  putConfigEntity as _putConfigEntity,
  getConfigEntity,
  IdmConfigStub,
} from '../api/IdmConfigApi';
import { MANAGED_SYSTEM_OBJECT_TYPES } from '../api/ManagedSystemObjectApi';
import Constants from '../shared/Constants';
import { State } from '../shared/State';
import {
  createProgressIndicator,
  debugMessage,
  printMessage,
  stopProgressIndicator,
  updateProgressIndicator,
} from '../utils/Console';
import {
  fillHeldNames,
  nameValuesInStrings,
  valueLeftAsWritten,
  withTrailingNewline,
} from '../utils/ExportFileFormatUtils';
import {
  findFailedRequest,
  getErrorCallback,
  getMetadata,
  getResult,
  notJson,
} from '../utils/ExportImportUtils';
import {
  nameInFolder,
  nameInStem,
  referencedFilePath,
  sameOnAnyFileSystem,
} from '../utils/FileSetPathUtils';
import {
  buildFileSet,
  compareOrdinal,
  type FileSetReader,
  type VirtualFile,
  type VirtualFileSet,
} from '../utils/FileSetUtils';
import { cloneDeep, stringify } from '../utils/JsonUtils';
import {
  assertAddressableListedId,
  listedIdOf,
} from '../utils/RequestPathUtils';
import { areScriptHooksValid } from '../utils/ScriptValidationUtils';
import { STOCK_REFERENCES } from '../utils/secrets/SecretPlaces';
import { FrodoError, isNotFoundError } from './FrodoError';
import {
  builtInConfigEntityReason,
  isBuiltInConfigEntity,
} from './internal/BuiltInConfigEntity';
import {
  assertEsvPlaceholdersInDataBeforeWrite,
  noteEsvNamesWrittenInFile,
  resetEsvNamesWrittenInFiles,
} from './internal/EsvPlaceholderPrecondition';
import {
  fileOfObject,
  fillNamesHeld,
  isCloudRootRealm,
  isSelected,
  listedRealm,
  mergeAndWriteList,
  mergeAndWriteSingleton,
  mergeList,
  mergeSingleton,
  nameAfterPrefix,
  narrowedToSelection,
  noFolderWords,
  ownMemberOf,
  parseAsWritten,
  readsToUse,
  realmFolderIfName,
  realmsToVisit,
  refusalOfListId,
  runPerObject,
  selectionOf,
  selectionOfPull,
  selectionOfPush,
  settleListSelection,
  splitList,
  splitSingleton,
  splitSingletonWithFindings,
  statusWords,
  subRealmRefusal,
  withLeftAlone,
  withoutRequest,
  type ListRead,
  type ListSpec,
  type SelectionRules,
} from './internal/FileSetEngine';
import {
  isJsonObject,
  mergeAndWriteObjectFolders,
  mergeObjectFolders,
  ObjectFolderRefusal,
  splitObjectFolders,
  type ObjectFolderRead,
  type ObjectFolderSpec,
} from './internal/ObjectFolderEngine';
import {
  mergeAndWriteRealmSingletons,
  mergeRealmSingletons,
  readAndSplitRealmSingletons,
  splitRealmSingletons,
  type RealmSingletonFile,
  type RealmSingletonSpec,
} from './internal/RealmSingletonEngine';
import {
  createSecretMemberTest,
  entryPlacesOf,
  isEncryptedValue,
  isListIndexName,
  isObject,
  SECRET_REFERENCE,
} from './internal/SecretReferences';
import {
  assertSecretsStayInObject,
  SecretRefusal,
} from './internal/SecretRuleStep';
import {
  ConfigTypeDescriptor,
  ExportMetaData,
  ObjectSelector,
  PullFinding,
  PullResult,
  PushOutcome,
  ResultCallback,
} from './OpsTypes';
import { getRealms } from './RealmOps';

export type IdmConfig = {
  /** Read configured managed-object type names. */
  readManagedObjectTypes(): Promise<string[]>;
  /**
   * Read available config entity types
   * @returns {string[]} promise resolving to an array of config entity types
   */
  readConfigEntityTypes(): Promise<string[]>;
  /**
   * Read all config entity stubs. For full entities use {@link IdmConfig.readConfigEntities | readConfigEntities}.
   * @returns {IdmConfigStub[]} promise resolving to an array of config entity stubs
   */
  readConfigEntityStubs(): Promise<IdmConfigStub[]>;
  /**
   * Read all config entities
   * @returns {IdObjectSkeletonInterface[]} promise reolving to an array of config entities
   */
  readConfigEntities(): Promise<IdObjectSkeletonInterface[]>;
  /**
   * Read all config entities of a type
   * @param {string} type config entity type
   * @param {boolean} includeDefault Include default email templates if true, false to exclude them. Default: false
   * @returns {IdObjectSkeletonInterface[]} promise resolving to an array of config entities of a type
   */
  readConfigEntitiesByType(
    type: string,
    includeDefault?: boolean
  ): Promise<IdObjectSkeletonInterface[]>;
  /**
   * Read config entity
   * @param {string} entityId config entity id/name
   * @returns {IdObjectSkeletonInterface} promise resolving to a config entity
   */
  readConfigEntity(entityId: string): Promise<IdObjectSkeletonInterface>;
  /**
   * Export a single IDM config entity
   * @param {string} entityId config entity id
   * @returns {ConfigEntityExportInterface} promise resolving to a ConfigEntityExportInterface object
   */
  exportConfigEntity(entityId: string): Promise<ConfigEntityExportInterface>;
  /**
   * Export all IDM config entities
   * @param {ConfigEntityExportOptions} options export options
   * @param {ResultCallback} resultCallback Optional callback to process individual results
   * @returns {ConfigEntityExportInterface} promise resolving to a ConfigEntityExportInterface object
   */
  exportConfigEntities(
    options?: ConfigEntityExportOptions,
    resultCallback?: ResultCallback<IdObjectSkeletonInterface>
  ): Promise<ConfigEntityExportInterface>;
  /**
   * Create config entity
   * @param {string} entityId config entity id/name
   * @param {IdObjectSkeletonInterface} entityData config entity data
   * @param {boolean} wait delay the response until an OSGi service event confirms the change has been consumed by the corresponding service or the request times out.
   * @returns {IdObjectSkeletonInterface} promise resolving to a config entity
   */
  createConfigEntity(
    entityId: string,
    entityData: IdObjectSkeletonInterface,
    wait?: boolean
  ): Promise<IdObjectSkeletonInterface>;
  /**
   * Update or create config entity
   * @param {string} entityId config entity id/name
   * @param {IdObjectSkeletonInterface} entityData config entity data
   * @param {boolean} wait delay the response until an OSGi service event confirms the change has been consumed by the corresponding service or the request times out.
   * @returns {IdObjectSkeletonInterface} promise resolving to a config entity
   */
  updateConfigEntity(
    entityId: string,
    entityData: IdObjectSkeletonInterface,
    wait?: boolean
  ): Promise<IdObjectSkeletonInterface>;
  /**
   * Import idm config entities. Every entity is tried: an entity that cannot be imported does not stop the others.
   * @param {ConfigEntityExportInterface} importData idm config entity import data.
   * @param {string} entityId Optional entity id that, when provided, will only import the entity of that id from the importData
   * @param {ConfigEntityImportOptions} options import options
   * @param {ResultCallback<IdObjectSkeletonInterface>} resultCallback Optional callback to process individual results. When given, the outcome of every entity is passed to it as it happens (a failed entity as an error that names it, with the cause nested) and a failed entity does not throw: the entities that could be imported are returned. Without it, the failures are collected and thrown as one error after every entity was tried.
   * An entity that is protected in PingOne Advanced Identity Cloud (the tenant answers 403) is skipped: it is neither a result nor a failure, and the debug output names it.
   * @returns {Promise<IdObjectSkeletonInterface[]>} a promise resolving to an array of the imported config entity objects
   * @throws {FrodoError} If one or more entities cannot be imported and there is no result callback. The error carries one nested error per failed entity.
   */
  importConfigEntities(
    importData: ConfigEntityExportInterface,
    entityId?: string,
    options?: ConfigEntityImportOptions,
    resultCallback?: ResultCallback<IdObjectSkeletonInterface>
  ): Promise<IdObjectSkeletonInterface[]>;
  /**
   * Whether a config entity is built in: one that the product, or Identity Governance, provides. A delete of a type or of all configuration leaves these (see `deleteConfigEntities`). Built in are an endpoint whose script is a file on the server (it holds a `file`), an endpoint whose `context` starts with `util`, and the endpoint `endpoint/linkedView`; and, in an environment that has or may have Identity Governance, the endpoints `endpoint/iga-api`, `endpoint/igaapi` and `endpoint/igaScheduleHandler`, the schedules `schedule/` with the name `CheckCampaignCreateJob`, `CheckDecisionExpirationDates`, `CheckDecisionRemediationDates`, `CheckEscalationNotificationDates`, `CheckExpirationNotificationDates`, `CheckReminderNotificationDates`, `CheckRequestEscalation`, `CheckRequestExpiration`, `CheckRequestReminder` or `RefreshAllItems`, and the email templates `emailTemplate/certification{Assigned,Escalated,Expired,Reassigned,Reminder}`, `emailTemplate/delegation{Assigned,Removed}`, `emailTemplate/request{Assigned,Escalated,Expired,Reassigned,Reminder}` and `emailTemplate/violation{Assigned,Escalated,Expired,Reassigned,Reminder}`. Whether the environment has Identity Governance is what the login found; no request is sent. Where that is not known (a PingOne Advanced Identity Cloud environment without a login that found it out, or a deployment type that is not known), these names are taken for built in, so that a delete leaves them; a ForgeOps or classic deployment has no Identity Governance, so they are not built in there. The names are read from the id alone, but a server file and a context are only seen when the entity holds them: give an endpoint as it was read, not only its id.
   * @param {IdObjectSkeletonInterface} entity the config entity, with its `_id`
   * @returns {boolean} true if the entity is built in
   */
  isBuiltInConfigEntity(entity: IdObjectSkeletonInterface): boolean;
  /**
   * Delete all config entities. The built-in ones (see `isBuiltInConfigEntity`) are left, unless `includeBuiltIns` is true: they are not deleted, not returned and not passed to the callback. To know which endpoints are built in, the endpoints are read, one request more, when the configuration lists one and `includeBuiltIns` is not true; if they cannot be read, nothing is deleted.
   * @param {ResultCallback} resultCallback Optional callback to process individual results
   * @param {boolean} includeBuiltIns Optional. true to delete the built-in entities too. Only the value true does. Default: false
   * @returns {IdObjectSkeletonInterface[]} promise reolving to an array of the deleted config entities
   * @throws {FrodoError} A listed entity whose id is not a text, is empty or blank, holds a `?` or a `;`, has more than two names or an empty name, or leaves the route of the request, is not deleted and counts as one that failed, and no request is sent for it. So does a listed endpoint that is not among the endpoints that were read, unless `includeBuiltIns` is true; without a result callback it does not end the call: every other entity is still tried, and the call then fails with an error that names each such endpoint.
   */
  deleteConfigEntities(
    resultCallback?: ResultCallback<IdObjectSkeletonInterface>,
    includeBuiltIns?: boolean
  ): Promise<IdObjectSkeletonInterface[]>;
  /**
   * Delete all config entities of a type: the entity whose id is the type and the entities whose id starts with the type and a slash. An entity whose id only starts with the same letters as the type is not deleted. The built-in ones (see `isBuiltInConfigEntity`: endpoints, and in an environment that has or may have Identity Governance also schedules and email templates) are left, unless `includeBuiltIns` is true: they are not deleted, not returned and not passed to the callback.
   * @param {string} type config entity type
   * @param {ResultCallback} resultCallback Optional callback to process individual results
   * @param {boolean} includeBuiltIns Optional. true to delete the built-in entities too. Only the value true does. Default: false
   * @returns {IdObjectSkeletonInterface[]} promise resolving to an array of the deleted config entities of the type
   * @throws {FrodoError} A listed entity whose id is empty or blank, holds a `?` or a `;`, has more than two names or an empty name, or leaves the route of the request, is not deleted and counts as one that failed, and no request is sent for it.
   */
  deleteConfigEntitiesByType(
    type: string,
    resultCallback?: ResultCallback<IdObjectSkeletonInterface>,
    includeBuiltIns?: boolean
  ): Promise<IdObjectSkeletonInterface[]>;
  /**
   * Delete config entity. The id is one name, or two names joined by one `/` (`ui/configuration`).
   * @param {string} entityId config entity id/name
   * @returns {IdObjectSkeletonInterface} promise resolving to a config entity
   * @throws {FrodoError} If the id has more than two names or an empty name, or leaves the route of the request (a dot segment, a backslash, an escaped slash or a control character). The request path guard of the library refuses it, and nothing is sent.
   */
  deleteConfigEntity(entityId: string): Promise<IdObjectSkeletonInterface>;
  /**
   * Read a idm sub config entity.
   * @param {string} entityId entity id for the parent config entity of the sub config entity that is being read
   * @param {string} name name of the sub config entity that is being read
   * @returns {Promise<IdObjectSkeletonInterface>} a promise resolving to a sub config entity object
   * @remarks For `entityId: 'managed'`, this reads the whole managed-object
   * type definition (schema included), for any deployment type. This is the
   * general-purpose per-property read path too — read the whole type and
   * look up the property you need. `ManagedObjectSchemaOps.ts`'s
   * `readManagedObjectSchemaProperty` is a narrower, relationship-property-
   * specific alternative (available wherever IDM runs -- Cloud and
   * ForgeOps, not classic), not a general replacement.
   */
  readSubConfigEntity(
    entityId: string,
    name: string
  ): Promise<NoIdObjectSkeletonInterface>;
  /**
   * Import a idm sub config entity.
   * @param {string} entityId entity id for parent config entity of the sub config that is being updated
   * @param {NoIdObjectSkeletonInterface} updatedSubConfigEntity the updated sub config entity
   * @param {ConfigEntityImportOptions} options import options
   * @returns {Promise<IdObjectSkeletonInterface[]>} a promise resolving to an array of config entity objects
   * @remarks For `entityId: 'managed'`, this read-modify-writes the whole
   * managed-object type definition (schema included), for any deployment
   * type — including adding, changing, or removing individual custom
   * property/relationship definitions (edit `.schema.properties` on the
   * object you pass in). `ManagedObjectSchemaOps.ts`'s
   * `updateManagedObjectSchemaProperty` / `removeManagedObjectSchemaProperty`
   * are a narrower, relationship-property-specific alternative (available
   * wherever IDM runs -- Cloud and ForgeOps, not classic), not a general
   * replacement. The `${NAME}` of the object you pass in are filled with the
   * values of the state (`setEnv`, `setEnvs`); the rest of the entity is
   * written back as the tenant holds it.
   */
  importSubConfigEntity(
    entityId: string,
    updatedSubConfigEntity: IdObjectSkeletonInterface,
    options?: ConfigEntityImportOptions
  ): Promise<IdObjectSkeletonInterface[]>;
  /**
   * Remove a idm sub config entity.
   * @param {string} entityId entity id for parent config entity of the sub config that is being removed
   * @param {string} name name of the sub config entity that is being removed
   * @param {ConfigEntityImportOptions} options import options
   * @returns {Promise<IdObjectSkeletonInterface[]>} a promise resolving to an array of config entity objects
   * @remarks For `entityId: 'managed'`, this removes a whole managed-object
   * type definition (schema included), for any deployment type. To remove a
   * single property within a type instead, use `readSubConfigEntity` /
   * `importSubConfigEntity` to read-modify-write that type's
   * `.schema.properties`.
   */
  removeSubConfigEntity(
    entityId: string,
    name: string,
    options?: ConfigEntityImportOptions
  ): Promise<IdObjectSkeletonInterface[]>;
  /**
   * Pull the KBA configuration, the knowledge-based authentication questions (the config entity `selfservice.kba`), as a file set. The file set holds one file, `kba/selfservice.kba.json`, and owns the folder `kba`. The pull reads the entity with one request, as the tenant has it, and splits it; it does not go through the export, which would put `${NAME}` back for a value that the state holds. The file is the JSON of the entity with `_rev` and the modified properties left out, the keys in order and every `${` escaped, so that a push reads it as text. The answer of the tenant is not checked: a successful answer that is not an object is split as it is, as the command line always did. Nothing is written: the caller writes the file set where it wants it.
   * @returns {Promise<PullResult>} a promise resolving to the file set and the findings of the pull, which are none for this type: it has one object
   * @throws {FrodoError} if the entity cannot be read
   */
  pullKbaConfig(): Promise<PullResult>;
  /**
   * Push the KBA configuration from a file set: read the file `kba/selfservice.kba.json` through the reader, fill its placeholders (`${NAME}`) with the values that the state holds (and, when the switch of the state for it is on, with the variables of the process), and import the entity with one request. The file has to hold the id `selfservice.kba`: a file that holds another id, or none, is refused and nothing is sent, so that a file set cannot point the push at another entity. The name of the file is never read, and no other file of the reader is read or listed. Whatever fails for the entity (a file that is not there or holds another id, text that is not JSON, a placeholder that has no value, a refusal of the tenant) is the error of the outcome that is returned, and the push does not throw for it. The outcome says how the push ended, and what the tenant answered with is not returned. A `${NAME}` that the file holds escaped stays text, also when the state holds a value for `NAME`: what was read is not filled again.
   * @param {FileSetReader} reader the reader of the file set
   * @returns {Promise<PushOutcome[]>} a promise resolving to one outcome, which holds the id of the entity (the path of the file when the file could not be used) and the error, if there was one
   */
  pushKbaConfig(reader: FileSetReader): Promise<PushOutcome[]>;
  /**
   * Pull the audit configuration (the config entity `audit`) as a file set. The file set holds one file, `audit/audit.json`, and owns the folder `audit`. The pull reads the entity with `readConfigEntity`, one request, as the tenant has it, and splits it; it does not go through the export, which would put `${NAME}` back for a value that the state holds. The file is the JSON of the entity with `_rev` and the modified properties left out, the keys in order and every `${` escaped, so that a push reads it as text. The references that the server of the tenant reads, `&{name|default}` and `{ "$bool": "&{...}" }`, are text and are written as they are. The answer of the tenant is not checked: a successful answer that is not an object is split as it is. A secret is not written: where an object holds one (a member that is named like a secret, a header that carries a credential, a private key or an address with a password), the file has the placeholder of a variable, `${TYPE_REALM_OBJECT_MEMBER}`, in its place and a `notice` finding says so, and a push fills it from the variable of that name; a secret that no variable can stand for, such as a private key inside a script, gives the object no file and a `refused` finding. Nothing is written: the caller writes the file set where it wants it.
   * @returns {Promise<PullResult>} a promise resolving to the file set and the findings of the pull, which are none but for what is said of a secret: the type has one object
   * @throws {FrodoError} if the entity cannot be read
   */
  pullAuditConfig(): Promise<PullResult>;
  /**
   * Push the audit configuration from a file set: read the file `audit/audit.json` through the reader, fill its placeholders (`${NAME}`) with the values that the state holds (and, when the switch of the state for it is on, with the variables of the process), and import the entity with `importConfigEntities`, one request. The file has to hold the id `audit`: a file that holds another id, or none, is refused and nothing is sent, so that a file set cannot point the push at another entity. The name of the file is never read, and no other file of the reader is read or listed. Whatever fails for the entity (a file that is not there or holds another id, text that is not JSON, a placeholder that has no value, a refusal of the tenant) is the error of the outcome that is returned, and the push does not throw for it. A `${NAME}` that the file holds escaped stays text, also when the state holds a value for `NAME`: what was read is not filled again.
   * @param {FileSetReader} reader the reader of the file set
   * @returns {Promise<PushOutcome[]>} a promise resolving to one outcome, which holds the id of the entity (the path of the file when the file could not be used) and the error, if there was one
   */
  pushAuditConfig(reader: FileSetReader): Promise<PushOutcome[]>;
  /**
   * Pull the e-mail provider configuration (the config entity `external.email`) as a file set. The file set holds one file, `email-provider/external.email.json`, and owns the folder `email-provider`. The pull reads the entity with `readConfigEntity`, one request, as the tenant has it, and splits it; it does not go through the export, which would put `${NAME}` back for a value that the state holds. The file is the JSON of the entity with the modified properties left out, the keys in order and every `${` escaped, so that a push reads it as text. Unlike the other configuration types of one file, the file keeps `_rev` (the format of this type has always held it). An encrypted password of the provider, the object `{ "$crypto": ... }`, stays what the tenant answers with. The answer of the tenant is not checked: a successful answer that is not an object is split as it is. A secret is not written: where an object holds one (a member that is named like a secret, a header that carries a credential, a private key or an address with a password), the file has the placeholder of a variable, `${TYPE_REALM_OBJECT_MEMBER}`, in its place and a `notice` finding says so, and a push fills it from the variable of that name; a secret that no variable can stand for, such as a private key inside a script, gives the object no file and a `refused` finding. Nothing is written: the caller writes the file set where it wants it.
   * @returns {Promise<PullResult>} a promise resolving to the file set and the findings of the pull, which are none but for what is said of a secret: the type has one object
   * @throws {FrodoError} if the entity cannot be read
   */
  pullEmailProviderConfig(): Promise<PullResult>;
  /**
   * Push the e-mail provider configuration from a file set: read the file `email-provider/external.email.json` through the reader, fill its placeholders (`${NAME}`) with the values that the state holds (and, when the switch of the state for it is on, with the variables of the process), and import the entity with `importConfigEntities`, one request. The `_rev` of the file is sent with the entity. The file has to hold the id `external.email`: a file that holds another id, or none, is refused and nothing is sent, so that a file set cannot point the push at another entity. The name of the file is never read, and no other file of the reader is read or listed. Whatever fails for the entity (a file that is not there or holds another id, text that is not JSON, a placeholder that has no value, a refusal of the tenant) is the error of the outcome that is returned, and the push does not throw for it. A `${NAME}` that the file holds escaped stays text, also when the state holds a value for `NAME`: what was read is not filled again.
   * @param {FileSetReader} reader the reader of the file set
   * @returns {Promise<PushOutcome[]>} a promise resolving to one outcome, which holds the id of the entity (the path of the file when the file could not be used) and the error, if there was one
   */
  pushEmailProviderConfig(reader: FileSetReader): Promise<PushOutcome[]>;
  /**
   * Pull the UI configuration (the config entity `ui/configuration`) as a file set. The file set holds one file, `ui/ui-configuration.json`, and owns the folder `ui`. The pull reads the entity with `readConfigEntity`, one request, as the tenant has it, and splits it; it does not go through the export, which would put `${NAME}` back for a value that the state holds. The file is the JSON of the entity with `_rev` and the modified properties left out, the keys in order and every `${` escaped, so that a push reads it as text. The id of the entity holds a slash and the name of the file is not the id; the id is in the file. The answer of the tenant is not checked: a successful answer that is not an object is split as it is. Nothing is written: the caller writes the file set where it wants it.
   * @returns {Promise<PullResult>} a promise resolving to the file set and the findings of the pull, which are none for this type: it has one object
   * @throws {FrodoError} if the entity cannot be read
   */
  pullUiConfig(): Promise<PullResult>;
  /**
   * Push the UI configuration from a file set: read the file `ui/ui-configuration.json` through the reader, fill its placeholders (`${NAME}`) with the values that the state holds (and, when the switch of the state for it is on, with the variables of the process), and import the entity with `importConfigEntities`, one request. The file has to hold the id `ui/configuration`, compared as it is: a file that holds another id, or none, is refused and nothing is sent, so that a file set cannot point the push at another entity. The name of the file is never read, and no other file of the reader is read or listed. Whatever fails for the entity (a file that is not there or holds another id, text that is not JSON, a placeholder that has no value, a refusal of the tenant) is the error of the outcome that is returned, and the push does not throw for it. A `${NAME}` that the file holds escaped stays text, also when the state holds a value for `NAME`: what was read is not filled again.
   * @param {FileSetReader} reader the reader of the file set
   * @returns {Promise<PushOutcome[]>} a promise resolving to one outcome, which holds the id of the entity (the path of the file when the file could not be used) and the error, if there was one
   */
  pushUiConfig(reader: FileSetReader): Promise<PushOutcome[]>;
  /**
   * Pull the access configuration (the config entity `access`, the rules that say who may do what on which resource) as a file set. The file set holds one file, `access-config/access.json`, and owns the folder `access-config`. The pull reads the entity with `readConfigEntity`, one request, as the tenant has it, and splits it; it does not go through the export, which would put `${NAME}` back for a value that the state holds. The file is the JSON of the entity with `_rev` and the modified properties left out, the keys in order and every `${` escaped, so that a push reads it as text. The rules are a list, and the order of the list is kept. The answer of the tenant is not checked: a successful answer that is not an object is split as it is. Nothing is written: the caller writes the file set where it wants it.
   * @returns {Promise<PullResult>} a promise resolving to the file set and the findings of the pull, which are none for this type: it has one object
   * @throws {FrodoError} if the entity cannot be read
   */
  pullAccessConfig(): Promise<PullResult>;
  /**
   * Push the access configuration from a file set: read the file `access-config/access.json` through the reader, fill its placeholders (`${NAME}`) with the values that the state holds (and, when the switch of the state for it is on, with the variables of the process), and import the entity with `importConfigEntities`, one request. The rules decide who may do what, so a push of a wrong file can lock callers out: the entity is sent as the file holds it, the rules in the order of the file. The file has to hold the id `access`: a file that holds another id, or none, is refused and nothing is sent, so that a file set cannot point the push at another entity. The name of the file is never read, and no other file of the reader is read or listed. Whatever fails for the entity (a file that is not there or holds another id, text that is not JSON, a placeholder that has no value, a refusal of the tenant) is the error of the outcome that is returned, and the push does not throw for it. A `${NAME}` that the file holds escaped stays text, also when the state holds a value for `NAME`: what was read is not filled again.
   * @param {FileSetReader} reader the reader of the file set
   * @returns {Promise<PushOutcome[]>} a promise resolving to one outcome, which holds the id of the entity (the path of the file when the file could not be used) and the error, if there was one
   */
  pushAccessConfig(reader: FileSetReader): Promise<PushOutcome[]>;
  /**
   * Pull the UI locales (the config entities whose id is `uilocale/` and a name, one for each language of the user interfaces) as a file set. The file set holds one file for each locale, `locales/<name>.json`, and owns the folder `locales`, also when the tenant has no locale. The pull reads the locales with `readConfigEntitiesByType`, one request, as the tenant has them, and splits them; it does not go through the export, which would put `${NAME}` back for a value that the state holds. Each file is the JSON of the entity with the modified properties left out and `_rev` kept, the keys in order and every `${` escaped, so that a push reads it as text. The name of a file is the part of the id after `uilocale/`; a name that does not fit in a file name is shortened and ends with a checksum. The ids are taken in order, so the same locales give the same files whatever order the tenant answers in. What is not written is a finding and not an error, so one bad entry does not stop the others: an entry whose id is not `uilocale/` and one name (the query is a prefix match, so `uilocale` alone, or `uilocale/a/b`, can come back) or holds `${`, an entry that has no id, and a locale whose file name another locale has (the id that sorts first keeps the name). Nothing is written: the caller writes the file set where it wants it. Given `select`, the pull keeps the selected locales only: the locale whose `_id` is an id (`{ id }`), the locale with a name (`{ name }`) or the locales whose name starts with one of the prefixes (`{ prefixes }`), exactly one of the three; the name of a locale is the part of its id after `uilocale/` (`fr`). It sends the same one request and splits the whole list, so that the names and the collisions are decided as they are for every locale, and keeps the files and the findings of the selected locales (a `collision` that names a selected locale as the one that has the name among them); a finding has the `name` of the locale when it has one. The file set then owns no folder, so that a caller that cleans owned folders removes nothing. A list that holds no locale with the id or the name is one `unreadable` finding that has the `id` or the `name`; a selection by prefix that matches nothing has none. A selection that is refused (see `ObjectSelector`) is one `refused` finding, and no request is sent.
   * @param {ObjectSelector} select Optional. The locales to pull: `{ id }`, `{ name }` or `{ prefixes }`; every locale when it is left out
   * @returns {Promise<PullResult>} a promise resolving to the file set and the findings of the pull: the entries that are not in the file set, and why
   * @throws {FrodoError} if the locales cannot be read
   */
  pullLocalesConfig(select?: ObjectSelector): Promise<PullResult>;
  /**
   * Push the UI locales from a file set: list the folder `locales` through the reader, read every file of it whose name ends in `.json` (no other file is read), fill its placeholders (`${NAME}`) with the values that the state holds (and, when the switch of the state for it is on, with the variables of the process), and import each locale with `importConfigEntities`, one request for each, in the order of the ids. The id of a locale is the `_id` that its file holds once its placeholders are filled (a placeholder can make it), and never the name of the file. The id has to be `uilocale/` and one name and must not hold `${`: a file that holds another id (`access`, `uilocale/a/b`, `../managed/x`) or none, or the id of an earlier file, is refused and nothing is sent for it, so that a file set cannot point the push at another entity. The refusal never repeats the id. Whatever fails for a locale (a file that cannot be read or is not JSON, a placeholder that has no value, a refused id, a refusal of the tenant) is the error of its outcome, and the push does not throw for it: the other locales are pushed. A folder that is not there, or has no file, gives no outcome. A `${NAME}` that a file holds escaped stays text, also when the state holds a value for `NAME`: what was read is not filled again. Given `select`, the push writes the selected locales only (by `_id`, by name, the part of the id after `uilocale/`, or by prefixes of the name). The files are read as they are for every locale, with the placeholders filled, and the object that a file holds is matched before anything of it is checked: the file of another locale is not used, whatever else is wrong with it (it has no outcome, its ESVs are not checked and nothing is sent for it). A file that cannot be filled is left out too when its text as it is written is the JSON of another locale, and so is a file whose JSON is a number, a text or `null`. A file that cannot be read, or whose text is not JSON, is the error of its outcome also when a selected locale was found in another file, as it may have held the selected one. Of two files with one selected id the later one fails. When no file holds the locale that an id or a name selects, there is one outcome more, the last, whose id is that id or name and whose error says so, also when other files failed; a selection by prefix that matches nothing has none. A selection that is refused (see `ObjectSelector`) throws before a file is listed or read, with a message that holds nothing of what the caller gave.
   * @param {FileSetReader} reader the reader of the file set
   * @param {ObjectSelector} select Optional. The locales to push: `{ id }`, `{ name }` or `{ prefixes }`; every file when it is left out
   * @returns {Promise<PushOutcome[]>} a promise resolving to one outcome for every file, in the order of the ids, each with the id of the locale (the path of the file when it could not be used) and the error, if there was one
   * @throws {FrodoError} if the reader cannot list the folder `locales`, or the selection is refused
   */
  pushLocalesConfig(
    reader: FileSetReader,
    select?: ObjectSelector
  ): Promise<PushOutcome[]>;
  /**
   * Pull the connector servers (the config entity `provisioner.openicf.connectorinfoprovider`, whose lists of remote connector servers, remote connector clients and their groups are arrays inside it) as a file set. The file set holds one file, `sync/rcs/provisioner.openicf.connectorinfoprovider.json`, and owns the folder `sync/rcs` and no folder above it (`sync/connectors` and `sync/mappings` belong to other types). The pull reads the entity with `readConfigEntity`, one request, as the tenant has it, and splits it; it does not go through the export, which would put `${NAME}` back for a value that the state holds. The file is the JSON of the entity with `_rev` and the modified properties left out, the keys in order, the order of every array kept and every `${` escaped, so that a push reads it as text. A secret is never written in the clear, as secrets are never exported in the clear. The whole entity is looked at, at any depth: a member whose name is `key`, `secret`, `password`, `sharedKey`, `clientSecret`, `apiKey`, `accessToken`, `bindPassword`, `keyStorePassword`, `ldapPassword`, `privateKey`, `token`, `proxyPassword`, `httpProxyPassword`, `trustStorePassword`, `alternateKeyStorePassword`, `clientCertPassword`, `domainConnectPassword`, `keyPassword`, `passphrase`, `credentials`, `customSensitiveConfiguration`, `secretKey`, `secretAccessKey`, `refreshToken`, `authToken`, `bearerToken`, `oauthClientSecret`, `oauthRefreshToken`, `adminApiKey`, `aicClientPrivateKey`, `jwtKey`, `jwtPem` or `toolsInventoryUrl` (in any case, with or without `_` and `-`; at a name after `token` in this list, a boolean and a list or an object that holds no text and no number are no secret) has to be absent, `null`, an empty text, a reference to a secret (`&{name}`, a name of letters, digits, dots, hyphens and underscores) or an encrypted value in the shape that IDM writes (`{ "$crypto": { "type": ..., "value": { ... } } }`, with `$crypto` as the only member, `type` a name of letters, digits, dots, hyphens and underscores, and `value` an object that holds a `data` text and nothing but texts and numbers). An encrypted value is not looked into beyond that shape: a clear text in it cannot be told from a cipher. The lists `remoteConnectorServers`, `remoteConnectorClients`, `remoteConnectorServersGroups` and `remoteConnectorClientsGroups` have to be lists of objects when they are there, because a secret cannot be looked for in anything else. Anything else (a text, a number, a list, an object that is not an encrypted value of that shape, a reference with a default, with a space in it or with text around it, a list that is not a list, an entry that is not an object) makes the pull write no file for the entity and own no folder, and give one `refused` finding that holds the id of the entity and names the first place, in the order of the entity, and how many more there are; when every place is the `key` of an entry of `remoteConnectorServers`, the first is named by the `name` of its entry and the others are counted as entries, and otherwise the first place is named by its path. The names in the finding are text of the tenant, so they are written with every control character escaped and are cut. The finding, an error, a message and every output never hold the value. A member that has one of those names and is not a secret (an object that holds a password policy, say, or a list called `secret`) is refused as well, because the rule goes by the name; a reference cannot stand in for an object or a list, so such a member has to be renamed or moved in the configuration of the tenant before the type can be pulled. Not looked at: every other name (`tokenEndpoint`, `keyAlias` and the like: a name is taken whole), the content of an encrypted value, every other configuration type, and the push. The answer of the tenant is not checked otherwise: a successful answer that is not an object is split as it is. Nothing is written: the caller writes the file set where it wants it.
   * @returns {Promise<PullResult>} a promise resolving to the file set and the findings of the pull: none, or one finding of the kind `refused` and an empty file set when a secret may be in the clear
   * @throws {FrodoError} if the entity cannot be read
   */
  pullConnectorServersConfig(): Promise<PullResult>;
  /**
   * Push the connector servers from a file set: read the file `sync/rcs/provisioner.openicf.connectorinfoprovider.json` through the reader, fill its placeholders (`${NAME}`) with the values that the state holds (and, when the switch of the state for it is on, with the variables of the process), and import the entity with `importConfigEntities`, one request. The file has to hold the id `provisioner.openicf.connectorinfoprovider`: a file that holds another id, or none, is refused and nothing is sent, so that a file set cannot point the push at another entity. The name of the file is never read, and no other file of the reader is read or listed. The entity is sent as the file holds it: the push does not look at the keys of the connector servers, so that a file that a person wrote can set one. Whatever fails for the entity (a file that is not there or holds another id, text that is not JSON, a placeholder that has no value, a refusal of the tenant) is the error of the outcome that is returned, and the push does not throw for it. A `${NAME}` that the file holds escaped stays text, also when the state holds a value for `NAME`: what was read is not filled again.
   * @param {FileSetReader} reader the reader of the file set
   * @returns {Promise<PushOutcome[]>} a promise resolving to one outcome, which holds the id of the entity (the path of the file when the file could not be used) and the error, if there was one
   */
  pushConnectorServersConfig(reader: FileSetReader): Promise<PushOutcome[]>;
  /**
   * Pull the organization privileges (the config entities that hold the privileges that the owners and the administrators of an organization have: `privilegeAssignments`, which is global, and one for each realm, `<realm>OrgPrivileges`, or `privileges` for the root realm of a deployment that is not PingOne Advanced Identity Cloud) as a file set. The file set holds one file for each entity, `org-privileges/<name>.json`, and owns the folder `org-privileges`, unless one realm was asked for or an entity did not become its file (it could not be read, the tenant answered with something that is not that entity: an answer with no text `_id`, or with the `_id` of another entity than the one asked for, or the name of a realm that the tenant lists is no name for a request): a read that was narrowed to one realm cannot say what the tenant no longer has, and a set that lacks the file of such an entity must not let a caller that cleans an owned folder remove the file that it holds, so the set owns no folder then. The pull reads the list of realms first (unless one realm was asked for), then `privilegeAssignments`, then the entity of each realm in the order of the list, one request for each, as the tenant has them (no value of the state is put back as a placeholder, which an export would do). The file keeps `_rev`, except the file of the privilege assignments, which never has it, leaves out the modified properties, keeps the keys in order and has every `${` escaped, so that a push reads it as text. What cannot be read or written is a finding and not an error, so one bad entry does not stop the others: an entity that cannot be read (the finding is `unreadable`, with the status), an answer that holds another `_id` than the one that was asked for, the valid `_id` of another entity as well (`unreadable`, for the id that was asked for, and the answer is written as no file), an answer that is not an object that holds an `_id` that is a text (`unreadable`, with no id: the answer holds none to name), a realm that is not a name (`refused`, and no request is sent for it), an id that is not one name, or holds `${`, or leaves no file name (`refused`), and an id whose file name another one has (`collision`). A realm that has no configuration (the tenant answers 404) is a `notice` finding when no realm was asked for, and `unreadable` when one was: what was asked for has to exist. The privilege assignments have to exist. A list of realms that cannot be read is one `unreadable` finding that names the list (`realms`), with the status, and nothing else is read. The root realm of a Cloud deployment has no organization privileges: it is left out of the list of realms, and when it was asked for the answer is one `notice` finding and no request. The organization privileges of a sub-realm are not handled: a sub-realm that the tenant lists is a `notice` finding in a pull of every realm and a `refused` one when it was asked for, and no request is sent for its entity. The id of a finding is the id of the entity. Nothing is written: the caller writes the file set where it wants it. Given `select`, the pull keeps the selected entities only: the entity whose `_id` is an id (`{ id }`), the entity with a name (`{ name }`, which is its `_id` too, as these entities have no other name) or the entities whose `_id` starts with one of the prefixes (`{ prefixes }`), exactly one of the three. It sends the requests of the pull of every entity and keeps the files and the findings of the selected ones; a finding about an entity has its `name`, and the findings about the list of realms are kept. The file set then owns no folder, so that a caller that cleans owned folders removes nothing. When the entities were read and none has the id or the name, and nothing says that it could not be read, that is one more `unreadable` finding that has the `id` or the `name`; a selection by prefix that matches nothing has none. A selection that is refused (see `ObjectSelector`) is one `refused` finding, and no request is sent.
   * @param {string} realm Optional. The one realm to pull (its entity, and the privilege assignments); every realm of the deployment when it is left out
   * @param {ObjectSelector} select Optional. The entities to pull: `{ id }`, `{ name }` or `{ prefixes }`; every entity when it is left out
   * @returns {Promise<PullResult>} a promise resolving to the file set and the findings of the pull: what was not put into it, and what the caller should be told
   */
  pullOrgPrivilegesConfig(
    realm?: string,
    select?: ObjectSelector
  ): Promise<PullResult>;
  /**
   * Push the organization privileges from a file set: list the folder `org-privileges` through the reader, read every file of it whose name ends in `.json` (no other file is read), fill its placeholders (`${NAME}`) with the values that the state holds (and, when the switch of the state for it is on, with the variables of the process), and import each entity with `importConfigEntities`, one request for each, in the order of the ids. The id of an entity is the `_id` that its file holds once its placeholders are filled (a placeholder can make it), and never the name of the file; it has to be `privilegeAssignments`, `privileges` (the entity of the root realm of a deployment that is not PingOne Advanced Identity Cloud, whose root realm has none: a file that holds it fails there) or one name that ends in `OrgPrivileges` and has something before it, and must not hold `${`: a file that holds another id, which could be any other config entity of the tenant, fails with no request. No request asks the tenant for its realms, so a file for a realm that the tenant does not have is pushed too. A file that cannot be used, and an entity that the tenant refuses, are the error of their outcome, and the push does not throw for it: the other entities are pushed. A folder that does not exist has no file, so there is no outcome. The id of an outcome is the id of the entity, or the path of the file when it could not be used. Given `select`, the push writes the selected entities only (by `_id`, by name, which is the `_id` too, or by prefixes of it). The files are read as they are for every entity, with the placeholders filled, and the object that a file holds is matched before anything of it is checked: the file of another entity is not used, whatever else is wrong with it (it has no outcome, its ESVs are not checked and nothing is sent for it). A file that cannot be read as an object is left alone (`skipped`) when a selected entity was found in another file, and is the error of its outcome when none was. Every selected file that holds an id that another selected file holds fails. When no file holds the entity that an id or a name selects, there is one outcome more, the last, whose id is that id or name and whose error says so, also when other files failed; a selection by prefix that matches nothing has none. A selection that is refused (see `ObjectSelector`) throws before a file is listed or read, with a message that holds nothing of what the caller gave.
   * @param {FileSetReader} reader the reader of the file set
   * @param {ObjectSelector} select Optional. The entities to push: `{ id }`, `{ name }` or `{ prefixes }`; every file when it is left out
   * @returns {Promise<PushOutcome[]>} a promise resolving to one outcome for every file, in the order of the ids, each with the id of the entity (the path of the file when it could not be used) and the error, if there was one
   * @throws {FrodoError} if the reader cannot list the folder `org-privileges`, or the selection is refused
   */
  pushOrgPrivilegesConfig(
    reader: FileSetReader,
    select?: ObjectSelector
  ): Promise<PushOutcome[]>;
  /**
   * Pull the password policy (the config entity `fieldPolicy/<realm>_user` of each realm, `fieldPolicy/user` for the root realm of a deployment that is not PingOne Advanced Identity Cloud: the validators that a password has to pass, and how it is stored) as a file set. The file set holds one file for each realm, `realms/<realm folder>/password-policy/<name>.json`, where the name is the id of the entity without `fieldPolicy/` and with `-password-policy` after it (`alpha_user-password-policy.json`, `user-password-policy.json` for the root realm), and owns the folder `realms/<realm folder>/password-policy` of each realm that was read. The pull reads the list of realms first (unless one realm was asked for), then the entity of each realm in the order of the list, one request for each, as the tenant has them (no value of the state is put back as a placeholder, which an export would do). The file keeps `_rev`, leaves out the modified properties, keeps the keys in order and has every `${` escaped, so that a push reads it as text. What cannot be read or written is a finding and not an error, so one realm that cannot be read does not stop the others: it is a finding of the kind `unreadable` that names the realm folder and holds the cause (the error, the request that failed and what the tenant said, on one line, with every control character escaped and the text cut), the realm leaves no file and owns no folder, and the other realms are pulled. A realm that is not a name (`refused`, and no request is sent for it), an answer that is not an object (`unreadable`) or whose `_id` is not the id of the entity of the realm (`refused`, because a push would refuse the file), and a file name that another realm has on a file system that ignores case (`collision`) are findings too. A list of realms that cannot be read is one `unreadable` finding that names the list (`realms`), with the status, and nothing else is read. The root realm of a Cloud deployment has no password policy: it is left out of the list of realms, and when it was asked for the answer is one `notice` finding and no request. The password policy of a sub-realm is not handled: a sub-realm is a `notice` finding in a pull of every realm and a `refused` one when it was asked for, and no request is sent for it. The id of a finding is the folder of the realm. Nothing is written: the caller writes the file set where it wants it.
   * @param {string} realm Optional. The one realm to pull; every realm of the deployment when it is left out
   * @returns {Promise<PullResult>} a promise resolving to the file set and the findings of the pull: what was not put into it, and what the caller should be told
   */
  pullPasswordPolicyConfig(realm?: string): Promise<PullResult>;
  /**
   * Push the password policy from a file set: for each realm, read its file (`realms/<realm folder>/password-policy/<name>.json`, the name that a pull gives, never any other file of the folder), fill its placeholders (`${NAME}`) with the values that the state holds (and, when the switch of the state for it is on, with the variables of the process), and import the entity with `importConfigEntities`, one request for each realm, in the order of the realm folders. The realms are the realm that was asked for, or every realm folder of the file set: no request asks the tenant for its realms, so a folder for a realm that the tenant does not have is pushed too. The file holds the entity itself, or the entity inside `{ "idm": { "<id>": { ... } } }`; its `_id` has to be the id that the realm gives (`fieldPolicy/<realm>_user`, `fieldPolicy/user` for the root realm), and a file that holds another id, which could be any other config entity of the tenant, or that wraps more than that one entity, fails with no request. A realm folder that has no file is skipped with a note, and no request; a realm that was asked for and has no file fails. A file that cannot be used, and an entity that the tenant refuses, are the error of their outcome, and the push does not throw for it: the other realms are pushed. The root realm of a Cloud deployment is never pushed. The password policy of a sub-realm is not handled: a sub-realm has an error for its outcome when it was asked for or the file set has a password policy folder for it, and no request is sent for it. The id of an outcome is the folder of the realm, or the path of the file when it could not be used.
   * @param {FileSetReader} reader the reader of the file set
   * @param {string} realm Optional. The one realm to push; every realm folder of the file set when it is left out
   * @returns {Promise<PushOutcome[]>} a promise resolving to one outcome for each realm that was visited, in the order of the realm folders: the folder of the realm (the path of the file when it could not be used), the error if there was one, and the note when the realm was skipped
   * @throws {FrodoError} if the reader cannot list the folder `realms`
   */
  pushPasswordPolicyConfig(
    reader: FileSetReader,
    realm?: string
  ): Promise<PushOutcome[]>;
  /**
   * Pull the IDM authentication configuration (the config entity `authentication`: the filter of the resource server, the mappings of the users and the script that augments the security context) as a file set. The file set holds one file, `idm-authentication-config/authentication.json`, and owns the folder `idm-authentication-config`. The pull reads the entity with `readConfigEntity`, one request, as the tenant has it, and splits it; it does not go through the export, which would put `${NAME}` back for a value that the state holds. The file is the JSON of the entity with `_rev` and the modified properties left out, the keys in order and every `${` escaped, so that a push reads it as text. The references that the server of the tenant reads (`&{name}`) are text and are written as they are, and so is the script. A secret is never written in the clear, as secrets are never exported in the clear. The whole entity is looked at, at any depth: a member whose name is `key`, `secret`, `password`, `sharedKey`, `clientSecret`, `apiKey`, `accessToken`, `bindPassword`, `keyStorePassword`, `ldapPassword`, `privateKey`, `token`, `proxyPassword`, `httpProxyPassword`, `trustStorePassword`, `alternateKeyStorePassword`, `clientCertPassword`, `domainConnectPassword`, `keyPassword`, `passphrase`, `credentials`, `customSensitiveConfiguration`, `secretKey`, `secretAccessKey`, `refreshToken`, `authToken`, `bearerToken`, `oauthClientSecret`, `oauthRefreshToken`, `adminApiKey`, `aicClientPrivateKey`, `jwtKey`, `jwtPem` or `toolsInventoryUrl` (in any case, with or without `_` and `-`; at a name after `token` in this list, a boolean and a list or an object that holds no text and no number are no secret), such as `rsFilter.clientSecret`, has to be absent, `null`, an empty text, a reference to a secret (`&{name}`, a name of letters, digits, dots, hyphens and underscores) or an encrypted value in the shape that IDM writes (`{ "$crypto": { "type": ..., "value": { ... } } }`, with `$crypto` as the only member, `type` a name of letters, digits, dots, hyphens and underscores, and `value` an object that holds a `data` text and nothing but texts and numbers). An encrypted value is not looked into beyond that shape: a clear text in it cannot be told from a cipher. A reference with a default is not a reference, because the default is in the clear, with one exception: the text `&{rs.client.secret|password}` as it stands, which a stock deployment of ForgeOps has for the secret of the resource server and which is the word `password` and no secret. Anything else (a text, a number, a list, an object that is not an encrypted value of that shape, any other reference with a default, a reference with a space in it or with text around it) makes the pull write no file for the entity and own no folder, and give one `refused` finding that holds the id of the entity and names the first place, in the order of the entity, by its path, and how many more there are. The names in the finding are text of the tenant, so they are written with every control character escaped and are cut. The finding, an error, a message and every output never hold the value. A member that has one of those names and is not a secret (an object that holds a password policy, say, or a list called `secret`) is refused as well, because the rule goes by the name; a reference cannot stand in for an object or a list, so such a member has to be renamed or moved in the configuration of the tenant before the type can be pulled. Not looked at: every other name (`tokenEndpoint`, `keyAlias` and the like: a name is taken whole), the content of an encrypted value, every other configuration type, and the push. The answer of the tenant is not checked otherwise: a successful answer that is not an object is split as it is. Nothing is written: the caller writes the file set where it wants it.
   * @returns {Promise<PullResult>} a promise resolving to the file set and the findings of the pull: none, or one finding of the kind `refused` and an empty file set when a secret may be in the clear
   * @throws {FrodoError} if the entity cannot be read
   */
  pullIdmAuthenticationConfig(): Promise<PullResult>;
  /**
   * Push the IDM authentication configuration from a file set: read the file `idm-authentication-config/authentication.json` through the reader, fill its placeholders (`${NAME}`) with the values that the state holds (and, when the switch of the state for it is on, with the variables of the process), and write the entity with `updateConfigEntity`, one request (a PUT with no query, which does not wait for the tenant to apply it). The write is the update and not the import of a config entity: a `${NAME}` that the file holds escaped is sent as the text `${NAME}` also when the state holds a value for `NAME`, and the script hooks of the entity are not validated. The file has to hold the id `authentication`: a file that holds another id, or none, is refused and nothing is sent, so that a file set cannot point the push at another entity. The name of the file is never read, and no other file of the reader is read or listed. A wrong file can lock the callers of the IDM out of the tenant. Whatever fails for the entity (a file that is not there or holds another id, text that is not JSON, a placeholder that has no value, a refusal of the tenant) is the error of the outcome that is returned, and the push does not throw for it.
   * @param {FileSetReader} reader the reader of the file set
   * @returns {Promise<PushOutcome[]>} a promise resolving to one outcome, which holds the id of the entity (the path of the file when the file could not be used) and the error, if there was one
   */
  pushIdmAuthenticationConfig(reader: FileSetReader): Promise<PushOutcome[]>;
  /**
   * Pull the terms and conditions (the config entity `selfservice.terms`: the versions of the terms, each with its text in one or more languages, and the texts that the user interface shows around them) as a file set. The file set holds the JSON of the entity, `terms-conditions/terms-conditions.json`, and one file for each text of each version, `terms-conditions/<version>/<language>.html`, which holds the text as it is, and owns the folder `terms-conditions`. The pull reads the entity with `readConfigEntity`, one request, as the tenant has it, and splits it; it does not go through the export, which would put `${NAME}` back for a value that the state holds. In the JSON of the entity each text is replaced by a reference to its file, `{ "file": "<version>/<language>.html" }`, with `_rev` and the modified properties left out, the keys in order and every `${` escaped, so that a push reads it as text. The text of a file is written as the tenant has it, with no `${` escaped, and ends with a newline (one is added when the text has none). A version or a language that is not a name that a file can have (`..` for one, a version that is not a text), a translation that is not a text, or two texts that would have one file name make the pull write no file at all and own no folder, and give one `refused` finding that holds the id of the entity: a pull is all or nothing, so that the folder is never written with some of the texts. A name that does not fit in a file name is shortened and ends with a checksum. Nothing is written: the caller writes the file set where it wants it.
   * @returns {Promise<PullResult>} a promise resolving to the file set and the findings of the pull: none, or one `refused` finding and an empty file set
   * @throws {FrodoError} if the entity cannot be read
   */
  pullTermsAndConditionsConfig(): Promise<PullResult>;
  /**
   * Push the terms and conditions from a file set: read the file `terms-conditions/terms-conditions.json` through the reader, fill its placeholders (`${NAME}`) with the values that the state holds (and, when the switch of the state for it is on, with the variables of the process), read the file that each text refers to (`{ "file": "<version>/<language>.html" }`, a path below the folder `terms-conditions`: a reference that leaves the folder, is empty or is an absolute path is refused and nothing is read for it; a reference that a placeholder acted on in any way is refused too, because a pull writes every `${` escaped and a path made of the value of a name would carry that value into a request and an error), which is taken as text and filled where it is read, once, for the names that the state holds (not with the variables of the process): every other `${...}` stays, and so does one behind an odd number of backslashes, as written, and import the entity with `importConfigEntities`, one request, which fills nothing. No message of a refused or missing text holds a reference or a path: it names the text by its language and its version, as the file writes them. A text that the JSON holds as a text and not as a reference is taken as the text. The file has to hold the id `selfservice.terms`: a file that holds another id, or none, is refused and nothing is sent, so that a file set cannot point the push at another entity. A file without a list of versions, or with a version without an object of translations, is refused and nothing is sent. The name of the file is never read, and no other file of the reader is read or listed. The push is all or nothing: a file that is not there or a reference that cannot be used is the error of the one outcome, and nothing is sent. The push changes the terms that the users of the tenant have to accept. A `${NAME}` that the JSON holds escaped stays text, also when the state holds a value for `NAME`: what was read is not filled again.
   * @param {FileSetReader} reader the reader of the file set
   * @returns {Promise<PushOutcome[]>} a promise resolving to one outcome, which holds the id of the entity (the path of the file when the files could not be used) and the error, if there was one
   */
  pushTermsAndConditionsConfig(reader: FileSetReader): Promise<PushOutcome[]>;
  /**
   * Pull the custom endpoints as a file set. The pull reads the config entities whose id starts with `endpoint` with `readConfigEntitiesByType`, one request, and splits what it read; it does not read the endpoints one by one. The file set holds a folder for each endpoint, `endpoints/<name>/`, with the JSON of the endpoint, `<name>.json`, and its script, `<name>.groovy` for a script of Groovy (its `type` is `groovy`) and `<name>.js` for any other. It owns the folder `endpoints`. In the JSON the script (`source`) is replaced by a reference, `{ "file": "<script file name>" }` under the key `file`; `_rev` is kept, the keys are in order and every `${` is escaped, so that a push reads it as text. The script is written as the tenant has it, with no `${` escaped, and ends with a newline (one is added when the text has none). The name of a folder is the name of the endpoint, made into a name that a file can have: the characters of a path are written as `%XX`, and a name that does not fit in a file name with the longest ending of its files is shortened and ends with a checksum of the whole name, the same for both files. What is not a custom endpoint of the tenant is a `not-of-type` finding with its reason, and does not stop the folder from being owned: an entry whose id does not start with `endpoint/`, one whose script is a file on the server (it holds a `file` of its own), one whose context is a text that starts with `util`, the endpoint `endpoint/linkedView`, and, in an environment that is known to have Identity Governance, the endpoints that it provides (`iga-api`, `igaapi` and `igaScheduleHandler`): these are the built-in endpoints of `isBuiltInConfigEntity`, except that the pull writes the endpoints of Identity Governance where it is not known whether it is there. What cannot be written is a finding and not an error, so one bad entry does not stop the others: an endpoint whose id is not that prefix and one name or holds `${`, one that has no script that is a text, one whose name leaves no name of a file, and one whose folder name another endpoint has (the id that sorts first keeps it, also on a file system that ignores case; the other is a `collision`). A pull in which an endpoint could not be written owns no folder, so that a caller that cleans owned folders cannot remove the folder of an endpoint that the pull lacks. A secret is not written: where an object holds one (a member that is named like a secret, a header that carries a credential, a private key or an address with a password), the file has the placeholder of a variable, `${TYPE_REALM_OBJECT_MEMBER}`, in its place and a `notice` finding says so, and a push fills it from the variable of that name; a secret that no variable can stand for, such as a private key inside a script, gives the object no file and a `refused` finding. Nothing is written: the caller writes the file set where it wants it. Given `select`, the pull keeps the selected endpoints only: the endpoint whose `_id` is an id (`{ id }`), the endpoint with a name (`{ name }`) or the endpoints whose name starts with one of the prefixes (`{ prefixes }`), exactly one of the three; the name of an endpoint is the part of its id after `endpoint/`. It sends the same one request and splits the whole list, so that the names and the collisions are decided as they are for every endpoint, and keeps the folders and the findings of the selected endpoints (a `collision` that names a selected endpoint as the one that has the name among them); a finding has the `name` of the endpoint when it has one. A selected entry that is not a custom endpoint is its `not-of-type` finding. The file set then owns no folder, so that a caller that cleans owned folders removes nothing. A list that holds no endpoint with the id or the name is one `unreadable` finding that has the `id` or the `name`; a selection by prefix that matches nothing has none. A selection that is refused (see `ObjectSelector`) is one `refused` finding, and no request is sent.
   * @param {ObjectSelector} select Optional. The endpoints to pull: `{ id }`, `{ name }` or `{ prefixes }`; every endpoint when it is left out
   * @returns {Promise<PullResult>} a promise resolving to the file set and the findings of the pull
   * @throws {FrodoError} if the config entities cannot be read, or the answer of the tenant holds no list
   */
  pullEndpointsConfig(select?: ObjectSelector): Promise<PullResult>;
  /**
   * Push the custom endpoints from a file set: list the folders of `endpoints` through the reader (only directories are read, in the order of their names; a file that lies there is ignored), read the JSON of each, `<folder>/<folder>.json`, and fill its placeholders (`${NAME}`) with the values that the state holds (and, when the switch of the state for it is on, with the variables of the process). The script is the file that the JSON refers to under the key `file`, a path below the folder of the endpoint, taken as text and filled where it is read, once, for the names that the state holds (not with the variables of the process): every other `${...}` stays, and so does one behind an odd number of backslashes, as written, and put in the place of the reference as the `source` of the endpoint. A reference is the one that a pull wrote: one that a placeholder made, one that holds a placeholder, one that leaves the folder, is empty or is an absolute path, and one that is not a text is refused. A JSON without a reference keeps the `source` that it holds. Each endpoint is imported with `importConfigEntities`, one endpoint at a time, one request. The id of an endpoint is the `_id` that its JSON holds and never the name of its folder: it has to be `endpoint/` and one name and hold no `${`, and the later of two folders that hold one id fails. A folder without its JSON or without the file that its JSON refers to, a JSON that is not an object, a text that is not JSON once the placeholders are filled, a placeholder that has no value, and a folder whose name is not one name of a file are the error of the outcome of that folder, and the other endpoints are pushed. The message of the error of a folder that cannot be used holds the path of its JSON and no id and no script. The id of the outcome of an endpoint that was written, or whose write failed, is the `_id` that its JSON holds, and an `_id` with a placeholder in it is the text of the file and never the value that the state holds for the name; the message of a failed write, `Error processing <id>`, holds that id, and the errors under it are the errors of the write, which name the object by the id that the request went to (the id with the value of the state). A file whose `_id` is one placeholder without quotes (`"_id": ${ID}`) is named by the path of its JSON, also when it is written. A failed write is kept as a copy of its error without the request: the headers (the bearer token) and the body (the script) of the request are not in it. A folder of the type that does not exist is nothing to push: the result is empty. A `${NAME}` that the JSON holds escaped stays text, also when the state holds a value for `NAME`: what was read is not filled again. The push takes no result callback: the outcomes say how it ended. Given `select`, the push writes the selected endpoints only (by `_id`, by name, the part of the id after `endpoint/`, or by prefixes of the name). The folders are read as they are for every endpoint up to their JSON, with the placeholders filled, and the object that a JSON holds is matched before anything else of it is checked: the folder of another endpoint is not used, whatever else is wrong with it (it has no outcome, its script is not read, its ESVs are not checked and nothing is sent for it). A folder whose JSON cannot be read as an object, or is not there, is the error of its outcome also when a selected endpoint was found in another folder, as it may have held the selected one. Of two folders with one selected id the later one fails. When no folder holds the endpoint that an id or a name selects, there is one outcome more, the last, whose id is that id or name and whose error says so, also when other folders failed; a selection by prefix that matches nothing has none. A selection that is refused (see `ObjectSelector`) throws before a folder is listed or read, with a message that holds nothing of what the caller gave.
   * @param {FileSetReader} reader the reader of the file set
   * @param {ObjectSelector} select Optional. The endpoints to push: `{ id }`, `{ name }` or `{ prefixes }`; every folder when it is left out
   * @returns {Promise<PushOutcome[]>} a promise resolving to one outcome for each folder, in the order of the folder names: the id of the endpoint (the `_id` that its JSON holds, or the text of the file for an `_id` with a placeholder in it), or the path of its JSON when the folder could not be used or its `_id` is one placeholder without quotes, and the error, if there was one
   * @throws {FrodoError} if the reader cannot list the folder `endpoints`, or the selection is refused
   */
  pushEndpointsConfig(
    reader: FileSetReader,
    select?: ObjectSelector
  ): Promise<PushOutcome[]>;
  /**
   * Pull the schedules as a file set. The pull reads the config entities whose id starts with `schedule` with `readConfigEntitiesByType`, one request, and splits what it read; it does not read the schedules one by one. The file set holds a folder for each schedule, `schedules/<name>/`, with the JSON of the schedule, `<name>.json`, and, for a schedule that runs a script, the script, `<name>.js`. It owns the folder `schedules`. A script is taken out of the schedule in two places only: the source of a schedule that invokes the service `script` (`invokeContext.script.source`), and the source of a schedule that invokes the service `taskscanner` (`invokeContext.task.script.source`), when it is not empty; a schedule that has none is written as its JSON alone (a schedule whose script is a file on the server, a `file` and no `source`, is one of them: it is written with its own reference, and a push of it looks for that file below the folder of the schedule). In the JSON the source is replaced by a reference, `{ "file": "<name>.js" }` under the key `file` of the same place; `_rev` is kept, the keys are in order and every `${` is escaped, so that a push reads it as text. The script is written as the tenant has it, with no `${` escaped, and ends with a newline (one is added when the text has none). The name of a folder is the name of the schedule, made into a name that a file can have: the characters of a path are written as `%XX`, and a name that does not fit in a file name is shortened and ends with a checksum of the whole name, the same for both files. An entry whose id does not start with `schedule/` (the settings of the scheduler, `scheduler`, are one) is a `not-of-type` finding and does not stop the folder from being owned. What cannot be written is a finding and not an error, so one bad entry does not stop the others: a schedule whose id is not that prefix and one name or holds `${`, one whose source is not a text, one whose name leaves no name of a file, and one whose folder name another schedule has (the id that sorts first keeps it, also on a file system that ignores case; the other is a `collision`). A pull in which a schedule could not be written owns no folder, so that a caller that cleans owned folders cannot remove the folder of a schedule that the pull lacks. A secret is not written: where an object holds one (a member that is named like a secret, a header that carries a credential, a private key or an address with a password), the file has the placeholder of a variable, `${TYPE_REALM_OBJECT_MEMBER}`, in its place and a `notice` finding says so, and a push fills it from the variable of that name; a secret that no variable can stand for, such as a private key inside a script, gives the object no file and a `refused` finding. Nothing is written: the caller writes the file set where it wants it. Given `select`, the pull keeps the selected schedules only: the schedule whose `_id` is an id (`{ id }`), the schedule with a name (`{ name }`) or the schedules whose name starts with one of the prefixes (`{ prefixes }`), exactly one of the three; the name of a schedule is the part of its id after `schedule/`. It sends the same one request and splits the whole list, so that the names and the collisions are decided as they are for every schedule, and keeps the folders and the findings of the selected schedules (a `collision` that names a selected schedule as the one that has the name among them); a finding has the `name` of the schedule when it has one. The file set then owns no folder, so that a caller that cleans owned folders removes nothing. A list that holds no schedule with the id or the name is one `unreadable` finding that has the `id` or the `name`; a selection by prefix that matches nothing has none. A selection that is refused (see `ObjectSelector`) is one `refused` finding, and no request is sent.
   * @param {ObjectSelector} select Optional. The schedules to pull: `{ id }`, `{ name }` or `{ prefixes }`; every schedule when it is left out
   * @returns {Promise<PullResult>} a promise resolving to the file set and the findings of the pull
   * @throws {FrodoError} if the config entities cannot be read, or the answer of the tenant holds no list
   */
  pullSchedulesConfig(select?: ObjectSelector): Promise<PullResult>;
  /**
   * Push the schedules from a file set: list the folders of `schedules` through the reader (only directories are read, in the order of their names; a file that lies there is ignored, and so is a folder that holds no JSON of its own, `<folder>/<folder>.json`), read the JSON of each and fill its placeholders (`${NAME}`) with the values that the state holds (and, when the switch of the state for it is on, with the variables of the process). The script is the file that the JSON refers to, under the key `file` of the place where a pull put it (`invokeContext.script` for the service `script`, `invokeContext.task.script` for the service `taskscanner`), a path below the folder of the schedule, taken as text and filled where it is read, once, for the names that the state holds (not with the variables of the process): every other `${...}` stays, and so does one behind an odd number of backslashes, as written, and put in the place of the reference as the `source`. A reference is the one that a pull wrote: one that a placeholder made, one that holds a placeholder, one that leaves the folder, is empty or is an absolute path, and one that is not a text is refused. A JSON without a reference keeps the `source` that it holds. Each schedule is imported with `importConfigEntities`, one schedule at a time, one request. The id of a schedule is the `_id` that its JSON holds and never the name of its folder: it has to be `schedule/` and one name and hold no `${`, and the later of two folders that hold one id fails. A JSON that is not an object, a text that is not JSON once the placeholders are filled, a placeholder that has no value, a file that the JSON refers to and that is not there, and a folder whose name is not one name of a file are the error of the outcome of that folder, and the other schedules are pushed. The message of the error of a folder that cannot be used holds the path of its JSON and no id and no script. The id of the outcome of a schedule that was written, or whose write failed, is the `_id` that its JSON holds, and an `_id` with a placeholder in it is the text of the file and never the value that the state holds for the name; the message of a failed write, `Error processing <id>`, holds that id, and the errors under it are the errors of the write, which name the object by the id that the request went to (the id with the value of the state). A file whose `_id` is one placeholder without quotes (`"_id": ${ID}`) is named by the path of its JSON, also when it is written. A failed write is kept as a copy of its error without the request: the headers (the bearer token) and the body (the script) of the request are not in it. A folder of the type that does not exist is nothing to push: the result is empty. A `${NAME}` that the JSON holds escaped stays text, also when the state holds a value for `NAME`: what was read is not filled again. The push takes no result callback: the outcomes say how it ended. Given `select`, the push writes the selected schedules only (by `_id`, by name, the part of the id after `schedule/`, or by prefixes of the name). The folders are read as they are for every schedule up to their JSON, with the placeholders filled, and the object that a JSON holds is matched before anything else of it is checked: the folder of another schedule is not used, whatever else is wrong with it (it has no outcome, its script is not read, its ESVs are not checked and nothing is sent for it). A folder whose JSON cannot be read as an object is the error of its outcome also when a selected schedule was found in another folder, as it may have held the selected one; a folder that holds no JSON is not a schedule, as for every schedule. Of two folders with one selected id the later one fails. When no folder holds the schedule that an id or a name selects, there is one outcome more, the last, whose id is that id or name and whose error says so, also when other folders failed; a selection by prefix that matches nothing has none. A selection that is refused (see `ObjectSelector`) throws before a folder is listed or read, with a message that holds nothing of what the caller gave.
   * @param {FileSetReader} reader the reader of the file set
   * @param {ObjectSelector} select Optional. The schedules to push: `{ id }`, `{ name }` or `{ prefixes }`; every folder when it is left out
   * @returns {Promise<PushOutcome[]>} a promise resolving to one outcome for each folder that holds a JSON or cannot be used, in the order of the folder names: the id of the schedule (the `_id` that its JSON holds, or the text of the file for an `_id` with a placeholder in it), or the path of its JSON when the folder could not be used or its `_id` is one placeholder without quotes, and the error, if there was one
   * @throws {FrodoError} if the reader cannot list the folder `schedules`, or the selection is refused
   */
  pushSchedulesConfig(
    reader: FileSetReader,
    select?: ObjectSelector
  ): Promise<PushOutcome[]>;
};

export default (state: State): IdmConfig => {
  return {
    async readManagedObjectTypes(): Promise<string[]> {
      return readManagedObjectTypes({ state });
    },
    async readConfigEntityTypes(): Promise<string[]> {
      return readConfigEntityTypes({ state });
    },
    async readConfigEntityStubs(): Promise<IdmConfigStub[]> {
      return readConfigEntityStubs({ state });
    },
    async readConfigEntities(): Promise<IdObjectSkeletonInterface[]> {
      return readConfigEntities({ state });
    },
    async readConfigEntitiesByType(
      type: string,
      includeDefault: boolean = false
    ): Promise<IdObjectSkeletonInterface[]> {
      return readConfigEntitiesByType({ type, includeDefault, state });
    },
    async readConfigEntity(
      entityId: string
    ): Promise<IdObjectSkeletonInterface> {
      return readConfigEntity({ entityId, state });
    },
    async exportConfigEntity(
      entityId: string
    ): Promise<ConfigEntityExportInterface> {
      return exportConfigEntity({ entityId, state });
    },
    async exportConfigEntities(
      options: ConfigEntityExportOptions = {
        entitiesToExport: undefined,
      },
      resultCallback: ResultCallback<IdObjectSkeletonInterface> = void 0
    ): Promise<ConfigEntityExportInterface> {
      return exportConfigEntities({ options, resultCallback, state });
    },
    async createConfigEntity(
      entityId: string,
      entityData: IdObjectSkeletonInterface,
      wait: boolean = false
    ): Promise<IdObjectSkeletonInterface> {
      return createConfigEntity({ entityId, entityData, wait, state });
    },
    async updateConfigEntity(
      entityId: string,
      entityData: IdObjectSkeletonInterface,
      wait: boolean = false
    ): Promise<IdObjectSkeletonInterface> {
      return updateConfigEntity({ entityId, entityData, wait, state });
    },
    async importConfigEntities(
      importData: ConfigEntityExportInterface,
      entityId?: string,
      options: ConfigEntityImportOptions = { validate: false },
      resultCallback: ResultCallback<IdObjectSkeletonInterface> = void 0
    ): Promise<IdObjectSkeletonInterface[]> {
      return importConfigEntities({
        entityId,
        importData,
        options,
        resultCallback,
        state,
      });
    },
    isBuiltInConfigEntity(entity: IdObjectSkeletonInterface): boolean {
      return isBuiltInConfigEntity({ entity, state });
    },
    async deleteConfigEntities(
      resultCallback: ResultCallback<IdObjectSkeletonInterface> = void 0,
      includeBuiltIns = false
    ): Promise<IdObjectSkeletonInterface[]> {
      return deleteConfigEntities({ resultCallback, includeBuiltIns, state });
    },
    async deleteConfigEntitiesByType(
      type: string,
      resultCallback: ResultCallback<IdObjectSkeletonInterface> = void 0,
      includeBuiltIns = false
    ): Promise<IdObjectSkeletonInterface[]> {
      return deleteConfigEntitiesByType({
        type,
        resultCallback,
        includeBuiltIns,
        state,
      });
    },
    async deleteConfigEntity(
      entityId: string
    ): Promise<IdObjectSkeletonInterface> {
      return deleteConfigEntity({ entityId, state });
    },
    async readSubConfigEntity(
      entityId: string,
      name: string
    ): Promise<NoIdObjectSkeletonInterface> {
      return readSubConfigEntity({
        entityId,
        name,
        state,
      });
    },
    async importSubConfigEntity(
      entityId: string,
      updatedSubConfigEntity: IdObjectSkeletonInterface,
      options: ConfigEntityImportOptions = { validate: false }
    ): Promise<IdObjectSkeletonInterface[]> {
      return importSubConfigEntity({
        entityId,
        updatedSubConfigEntity,
        options,
        state,
      });
    },
    async removeSubConfigEntity(
      entityId: string,
      name: string,
      options: ConfigEntityImportOptions = { validate: false }
    ): Promise<IdObjectSkeletonInterface[]> {
      return removeSubConfigEntity({
        entityId,
        name,
        options,
        state,
      });
    },
    async pullKbaConfig(): Promise<PullResult> {
      return pullKbaConfig({ state });
    },
    async pushKbaConfig(reader: FileSetReader): Promise<PushOutcome[]> {
      return pushKbaConfig({ reader, state });
    },
    async pullAuditConfig(): Promise<PullResult> {
      return pullAuditConfig({ state });
    },
    async pushAuditConfig(reader: FileSetReader): Promise<PushOutcome[]> {
      return pushAuditConfig({ reader, state });
    },
    async pullEmailProviderConfig(): Promise<PullResult> {
      return pullEmailProviderConfig({ state });
    },
    async pushEmailProviderConfig(
      reader: FileSetReader
    ): Promise<PushOutcome[]> {
      return pushEmailProviderConfig({ reader, state });
    },
    async pullUiConfig(): Promise<PullResult> {
      return pullUiConfig({ state });
    },
    async pushUiConfig(reader: FileSetReader): Promise<PushOutcome[]> {
      return pushUiConfig({ reader, state });
    },
    async pullAccessConfig(): Promise<PullResult> {
      return pullAccessConfig({ state });
    },
    async pushAccessConfig(reader: FileSetReader): Promise<PushOutcome[]> {
      return pushAccessConfig({ reader, state });
    },
    async pullLocalesConfig(select?: ObjectSelector): Promise<PullResult> {
      return pullLocalesConfig({ select, state });
    },
    async pushLocalesConfig(
      reader: FileSetReader,
      select?: ObjectSelector
    ): Promise<PushOutcome[]> {
      return pushLocalesConfig({ reader, select, state });
    },
    async pullConnectorServersConfig(): Promise<PullResult> {
      return pullConnectorServersConfig({ state });
    },
    async pushConnectorServersConfig(
      reader: FileSetReader
    ): Promise<PushOutcome[]> {
      return pushConnectorServersConfig({ reader, state });
    },
    async pullOrgPrivilegesConfig(
      realm?: string,
      select?: ObjectSelector
    ): Promise<PullResult> {
      return pullOrgPrivilegesConfig({ realm, select, state });
    },
    async pushOrgPrivilegesConfig(
      reader: FileSetReader,
      select?: ObjectSelector
    ): Promise<PushOutcome[]> {
      return pushOrgPrivilegesConfig({ reader, select, state });
    },
    async pullPasswordPolicyConfig(realm?: string): Promise<PullResult> {
      return pullPasswordPolicyConfig({ realm, state });
    },
    async pushPasswordPolicyConfig(
      reader: FileSetReader,
      realm?: string
    ): Promise<PushOutcome[]> {
      return pushPasswordPolicyConfig({ reader, realm, state });
    },
    async pullIdmAuthenticationConfig(): Promise<PullResult> {
      return pullIdmAuthenticationConfig({ state });
    },
    async pushIdmAuthenticationConfig(
      reader: FileSetReader
    ): Promise<PushOutcome[]> {
      return pushIdmAuthenticationConfig({ reader, state });
    },
    async pullTermsAndConditionsConfig(): Promise<PullResult> {
      return pullTermsAndConditionsConfig({ state });
    },
    async pushTermsAndConditionsConfig(
      reader: FileSetReader
    ): Promise<PushOutcome[]> {
      return pushTermsAndConditionsConfig({ reader, state });
    },
    async pullEndpointsConfig(select?: ObjectSelector): Promise<PullResult> {
      return pullEndpointsConfig({ select, state });
    },
    async pushEndpointsConfig(
      reader: FileSetReader,
      select?: ObjectSelector
    ): Promise<PushOutcome[]> {
      return pushEndpointsConfig({ reader, select, state });
    },
    async pullSchedulesConfig(select?: ObjectSelector): Promise<PullResult> {
      return pullSchedulesConfig({ select, state });
    },
    async pushSchedulesConfig(
      reader: FileSetReader,
      select?: ObjectSelector
    ): Promise<PushOutcome[]> {
      return pushSchedulesConfig({ reader, select, state });
    },
  };
};

/**
 * Idm export options
 */
export interface ConfigEntityExportOptions {
  /**
   * Gives a list of entities to export. If undefined or empty, it will export all entities.
   */
  entitiesToExport?: string[];
}

/**
 * Config entity import options
 */
export interface ConfigEntityImportOptions {
  /**
   * Gives a list of entities to import. If undefined or empty, it will import all entities.
   */
  entitiesToImport?: string[];
  /**
   * validate script hooks
   */
  validate: boolean;
  /**
   * Wait for each entity's config write to fully propagate before returning,
   * rather than the async-by-default behavior. Defaults to false to match
   * this option's pre-existing behavior for bulk/whole-config imports (where
   * waiting on every entity could be slow); pass true for an import an
   * immediately-following read or dependent write needs to be consistent
   * with (e.g. importing a single managed-object type just before creating
   * a relationship property that targets it).
   */
  wait?: boolean;
}

export interface ConfigEntityExportInterface {
  meta?: ExportMetaData;
  idm: Record<string, IdObjectSkeletonInterface>;
}

/**
 * Create an empty config entity export template
 * @returns {ConfigEntityExportInterface} an empty config entity export template
 */
export function createConfigEntityExportTemplate({
  state,
}: {
  state: State;
}): ConfigEntityExportInterface {
  return {
    meta: getMetadata({ state }),
    idm: {},
  } as ConfigEntityExportInterface;
}

export async function readConfigEntityStubs({
  state,
}: {
  state: State;
}): Promise<IdmConfigStub[]> {
  try {
    const { configurations } = await _getConfigEntityStubs({ state });
    return configurations;
  } catch (error) {
    throw new FrodoError(`Error reading config entity stubs`, error);
  }
}

export async function readConfigEntityTypes({
  state,
}: {
  state: State;
}): Promise<string[]> {
  try {
    const types: string[] = [];
    const stubs = await readConfigEntityStubs({ state });
    for (const stub of stubs) {
      if (stub._id.split('/').length > 0) {
        const type = stub._id.split('/')[0];
        if (!types.includes(type)) types.push(type);
      }
    }
    return types;
  } catch (error) {
    throw new FrodoError(`Error reading config entity types`, error);
  }
}

export async function readConfigEntities({
  state,
}: {
  state: State;
}): Promise<IdObjectSkeletonInterface[]> {
  try {
    const { result } = await _getConfigEntities({ state });
    return result;
  } catch (error) {
    throw new FrodoError(`Error reading config entities`, error);
  }
}

export async function readConfigEntitiesByType({
  type,
  includeDefault = false,
  state,
}: {
  type: string;
  includeDefault?: boolean;
  state: State;
}): Promise<NoIdObjectSkeletonInterface[]> {
  try {
    const { result } = await _getConfigEntitiesByType({
      type,
      includeDefault,
      state,
    });
    return result;
  } catch (error) {
    throw new FrodoError(`Error reading config entities by type`, error);
  }
}

export async function readConfigEntity({
  entityId,
  state,
}: {
  entityId: string;
  state: State;
}): Promise<IdObjectSkeletonInterface> {
  try {
    const result = await getConfigEntity({ entityId, state });
    return result;
  } catch (error) {
    throw new FrodoError(`Error reading config entity ${entityId}`, error);
  }
}

/**
 * Reads the tenant's configured managed-object type names.
 */
export async function readManagedObjectTypes({
  state,
}: {
  state: State;
}): Promise<string[]> {
  const entity = await readConfigEntity({ entityId: 'managed', state });
  return extractManagedObjectTypes(entity);
}

/** Extracts validated, unique managed-object names from a managed config. */
export function extractManagedObjectTypes(entity: unknown): string[] {
  if (!entity || typeof entity !== 'object') return [];
  const objects = (entity as { objects?: unknown }).objects;
  if (!Array.isArray(objects)) return [];
  return [
    ...new Set(
      objects.flatMap((object) => {
        if (!object || typeof object !== 'object') return [];
        const name = (object as { name?: unknown }).name;
        return typeof name === 'string' && name.trim() ? [name.trim()] : [];
      })
    ),
  ].sort((left, right) => left.localeCompare(right));
}

export const AIC_PROTECTED_ENTITIES: string[] = [
  'emailTemplate/frEmailUpdated',
  'emailTemplate/frForgotUsername',
  'emailTemplate/frOnboarding',
  'emailTemplate/frPasswordUpdated',
  'emailTemplate/frProfileUpdated',
  'emailTemplate/frResetPassword',
  'emailTemplate/frUsernameUpdated',
];

const IDM_UNAVAILABLE_ENTITIES = [
  'script',
  'notificationFactory',
  'apiVersion',
  'metrics',
  'repo.init',
  'endpoint/validateQueryFilter',
  'endpoint/oauthproxy',
  'external.rest',
  'scheduler',
  'org.apache.felix.fileinstall/openidm',
  'cluster',
  'endpoint/mappingDetails',
  'fieldPolicy/teammember',
];

/** The answer of an HTTP request that failed: the status and the fields of the body that identify it. */
type HttpAnswer = {
  status?: number;
  message?: string;
  reason?: string;
};

/**
 * Check if an error, or any error nested in it, carries an HTTP answer that matches.
 * `FrodoError` takes its http fields only from its immediate original error, so the error that wraps a failed read
 * has none, however deep the answer is nested in it. The status, message and reason of one answer are read from the
 * same error, from the http fields of a `FrodoError` or from the response of an `AxiosError`.
 * @param {unknown} error the error to inspect
 * @param {(answer: HttpAnswer) => boolean} matches decides if an answer is the one that is looked for
 * @returns {boolean} true if an error in the chain carries an answer that matches
 */
function hasHttpAnswer(
  error: unknown,
  matches: (answer: HttpAnswer) => boolean
): boolean {
  if (!error || typeof error !== 'object') return false;
  const { httpStatus, httpMessage, httpErrorReason, response, originalErrors } =
    error as FrodoError & {
      response?: {
        status?: number;
        data?: { message?: string; reason?: string };
      };
    };
  const answer: HttpAnswer = httpStatus
    ? { status: httpStatus, message: httpMessage, reason: httpErrorReason }
    : {
        status: response?.status,
        message: response?.data?.message,
        reason: response?.data?.reason,
      };
  return (
    matches(answer) ||
    (Array.isArray(originalErrors) &&
      originalErrors.some((original) => hasHttpAnswer(original, matches)))
  );
}

/**
 * Find out if the failure to read a config entity is an answer that the export skips without a word instead of
 * reporting it as a failed item: the entity is one that the tenant cannot have, or the operation is not available in
 * the tenant.
 * @param {string} entityId config entity id
 * @param {unknown} error the error of the failed read, however deep the answer is nested in it
 * @returns {string | undefined} why the failure is skipped, or undefined if it is a failure to report
 */
function getSkipReason(entityId: string, error: unknown): string | undefined {
  // operation is not available in PingOne Advanced Identity Cloud
  if (
    hasHttpAnswer(
      error,
      ({ status, message }) =>
        status === 403 &&
        message ===
          'This operation is not available in PingOne Advanced Identity Cloud.'
    )
  ) {
    return 'it is not available in PingOne Advanced Identity Cloud (403)';
  }
  // list of config entities, which do not exist by default or ever.
  if (
    IDM_UNAVAILABLE_ENTITIES.includes(entityId) &&
    hasHttpAnswer(
      error,
      ({ status, reason }) => status === 404 && reason === 'Not Found'
    )
  ) {
    return 'the tenant has no such config entity (404 Not Found)';
  }
  // https://bugster.forgerock.org/jira/browse/OPENIDM-18270
  if (
    hasHttpAnswer(
      error,
      ({ status, message }) =>
        status === 404 &&
        message ===
          'No configuration exists for id org.apache.felix.fileinstall/openidm'
    )
  ) {
    return 'the tenant has no configuration for it (404, OPENIDM-18270)';
  }
  return undefined;
}

/**
 * Export a single IDM config entity
 * @param {string} entityId config entity id
 * @returns {ConfigEntityExportInterface} promise resolving to a ConfigEntityExportInterface object
 */
export async function exportConfigEntity({
  entityId,
  state,
}: {
  entityId: string;
  state: State;
}): Promise<ConfigEntityExportInterface> {
  try {
    const exportData = createConfigEntityExportTemplate({ state });
    const left = new Set<string>();
    const entity = substituteEntityWithEnv(
      await readConfigEntity({ entityId, state }),
      state,
      left
    );
    warnValuesLeft(left, state);
    if (!entity) {
      throw new FrodoError(`Error getting config entity ${entityId}`);
    }
    exportData.idm[entity._id] = entity;
    return exportData;
  } catch (error) {
    throw new FrodoError(`Error getting config entity ${entityId}`, error);
  }
}

/**
 * Export all IDM config entities
 * @param {ConfigEntityExportOptions} options export options
 * @param {ResultCallback} resultCallback Optional callback to process individual results
 * @returns {ConfigEntityExportInterface} promise resolving to a ConfigEntityExportInterface object
 */
export async function exportConfigEntities({
  options = { entitiesToExport: undefined },
  resultCallback = void 0,
  state,
}: {
  options?: ConfigEntityExportOptions;
  resultCallback?: ResultCallback<IdObjectSkeletonInterface>;
  state: State;
}): Promise<ConfigEntityExportInterface> {
  const exportData = createConfigEntityExportTemplate({ state });
  let configurations = await readConfigEntities({ state });
  if (state.getDeploymentType() === Constants.CLOUD_DEPLOYMENT_TYPE_KEY) {
    configurations = configurations.filter(
      (c) => !AIC_PROTECTED_ENTITIES.includes(c._id)
    );
  }
  if (options.entitiesToExport && options.entitiesToExport.length > 0) {
    configurations = configurations.filter((c) =>
      options.entitiesToExport.includes(c._id)
    );
  }
  const indicatorId = createProgressIndicator({
    total: configurations.length,
    message: 'Exporting config entities...',
    state,
  });
  const entityPromises: Promise<void | IdObjectSkeletonInterface>[] = [];
  for (const configEntity of configurations) {
    updateProgressIndicator({
      id: indicatorId,
      message: `Exporting config entity ${configEntity._id}`,
      state,
    });
    entityPromises.push(
      getResult(
        getErrorCallback(resultCallback, (error) => {
          const reason = getSkipReason(configEntity._id, error);
          if (reason) {
            const request = findFailedRequest(error);
            debugMessage({
              message: `IdmConfigOps.exportConfigEntities: skipped config entity ${configEntity._id}, ${reason}${request ? ` [${request}]` : ''}`,
              state,
            });
            return false;
          }
          return true;
        }),
        `Error exporting idm config entity ${configEntity._id}`,
        readConfigEntity,
        { entityId: configEntity._id, state }
      )
    );
  }
  const left = new Set<string>();
  (await Promise.all(entityPromises))
    .filter((c) => c)
    .forEach((entity) => {
      if (entity) {
        const substitutedEntity = substituteEntityWithEnv(
          entity as IdObjectSkeletonInterface,
          state,
          left
        );
        exportData.idm[(entity as IdObjectSkeletonInterface)._id] =
          substitutedEntity;
        if (resultCallback) {
          resultCallback(undefined, substitutedEntity);
        }
      }
    });
  stopProgressIndicator({
    id: indicatorId,
    message: `Exported ${configurations.length} config entities.`,
    state,
  });
  warnValuesLeft(left, state);
  return exportData;
}

export async function createConfigEntity({
  entityId,
  entityData,
  wait = false,
  state,
}: {
  entityId: string;
  entityData: IdObjectSkeletonInterface;
  wait?: boolean;
  state: State;
}): Promise<IdObjectSkeletonInterface> {
  debugMessage({ message: `IdmConfigOps.createConfigEntity: start`, state });
  try {
    await readConfigEntity({ entityId, state });
  } catch (error) {
    if (!isNotFoundError(error)) {
      throw new FrodoError(
        `Error checking if config entity ${entityId} already exists`,
        error
      );
    }
    try {
      const result = await updateConfigEntity({
        entityId,
        entityData,
        wait,
        state,
      });
      debugMessage({ message: `IdmConfigOps.createConfigEntity: end`, state });
      return result;
    } catch (error) {
      throw new FrodoError(`Error creating config entity ${entityId}`, error);
    }
  }
  throw new FrodoError(`Config entity ${entityId} already exists!`);
}

export async function updateConfigEntity({
  entityId,
  entityData,
  wait = false,
  state,
}: {
  entityId: string;
  entityData: IdObjectSkeletonInterface;
  wait?: boolean;
  state: State;
}): Promise<IdObjectSkeletonInterface> {
  try {
    const result = await _putConfigEntity({
      entityId,
      entityData,
      wait,
      state,
    });
    return result;
  } catch (error) {
    throw new FrodoError(`Error updating config entity ${entityId}`, error);
  }
}

/**
 * Import idm config entities. Every entity is tried: an entity that cannot be imported does not stop the others.
 * @param {string} entityId Optional entity id that, when provided, will only import the entity of that id from the importData
 * @param {ConfigEntityExportInterface} importData idm config entity import data.
 * @param {ConfigEntityImportOptions} options import options
 * @param {ResultCallback<IdObjectSkeletonInterface>} resultCallback Optional callback to process individual results. When given, the outcome of every entity is passed to it as it happens (a failed entity as an error that names it, with the cause nested) and a failed entity does not throw: the entities that could be imported are returned. Without it, the failures are collected and thrown as one error after every entity was tried.
 * An entity that is protected in PingOne Advanced Identity Cloud (the tenant answers 403) is skipped: it is neither a result nor a failure, and the debug output names it.
 * @param {'asText' | 'filled'} placeholders Optional. What is done about the `${KEY}` of the objects: `asText` (default) puts the value of each into the text of the object as it is (see `unSubstituteEntityWithEnv`); `filled` says that the objects are as they are to be sent, and nothing is filled. A push of a file set says so: its files were filled where they were read
 * @returns {Promise<IdObjectSkeletonInterface[]>} a promise resolving to an array of the imported config entity objects
 * @throws {FrodoError} If one or more entities cannot be imported and there is no result callback. The error carries one nested error per failed entity.
 */
export async function importConfigEntities({
  entityId,
  importData,
  options = {
    entitiesToImport: undefined,
    validate: false,
  },
  resultCallback = void 0,
  placeholders = 'asText',
  state,
}: {
  entityId?: string;
  importData: ConfigEntityExportInterface;
  options: ConfigEntityImportOptions;
  resultCallback?: ResultCallback<IdObjectSkeletonInterface>;
  placeholders?: 'asText' | 'filled';
  state: State;
}): Promise<IdObjectSkeletonInterface[]> {
  debugMessage({ message: `IdmConfigOps.importConfigEntities: start`, state });
  const response = [];
  let ids = Object.keys(importData.idm);
  if (options.entitiesToImport && options.entitiesToImport.length > 0) {
    ids = ids.filter((id) => options.entitiesToImport.includes(id));
  }
  const errors: Error[] = [];
  for (const id of ids) {
    if (entityId && id !== entityId) {
      continue;
    }
    let imported: IdObjectSkeletonInterface;
    let failed = false;
    let failure: unknown;
    try {
      debugMessage({
        message: `IdmConfigOps.importConfigEntities: ${id}`,
        state,
      });
      const entityData =
        placeholders === 'filled'
          ? importData.idm[id]
          : unSubstituteEntityWithEnv(importData.idm[id], state);
      if (
        options.validate &&
        !areScriptHooksValid({ jsonData: entityData, state })
      ) {
        throw new FrodoError(
          `Invalid script hook in the config object '${id}'`
        );
      }
      imported = await updateConfigEntity({
        entityId: id,
        entityData,
        wait: options.wait,
        state,
      });
    } catch (error) {
      failed = true;
      failure = error;
    }
    // the callback is called outside the try: an exception of the callback must
    // not be taken for a failed import and reported a second time
    if (!failed) {
      response.push(imported);
      if (resultCallback) {
        resultCallback(undefined, imported);
      }
    } else if (
      // protected entities (e.g. root realm email templates) cannot be written
      // in the cloud: the answer is skipped without a word for the caller, but
      // the debug output names the entity and the request
      state.getDeploymentType() === Constants.CLOUD_DEPLOYMENT_TYPE_KEY &&
      AIC_PROTECTED_ENTITIES.includes(id) &&
      (failure as FrodoError)?.httpStatus === 403 &&
      (failure as FrodoError)?.httpCode === 'ERR_BAD_REQUEST'
    ) {
      const request = findFailedRequest(failure);
      debugMessage({
        message: `IdmConfigOps.importConfigEntities: skipped config entity ${id}, it is protected in PingOne Advanced Identity Cloud (403)${request ? ` [${request}]` : ''}`,
        state,
      });
    } else {
      const itemError = new FrodoError(
        `Error importing idm config entity ${id}`,
        failure as Error
      );
      if (resultCallback) {
        resultCallback(itemError, undefined);
      } else {
        errors.push(itemError);
      }
    }
  }
  debugMessage({ message: `IdmConfigOps.importConfigEntities: end`, state });
  if (errors.length > 0) {
    throw new FrodoError('Error importing idm config entities', errors);
  }
  return response;
}

/**
 * Deletes a config entity that the tenant listed. The checks of the id are part of the item, so that an id that is refused is
 * one failed entity, handled where a failed request of that entity is, and the other entities are still tried.
 * @param {string} entityId the id as the tenant listed it
 * @param {boolean} unread true for an endpoint that was not read, so that it is not known whether it is built in
 * @param {State} state the state
 * @returns {Promise<IdObjectSkeletonInterface>} the deleted entity
 * @throws {Error} if a request cannot address the id (see `assertAddressableListedId`) or the entity was not read; nothing is sent then
 * @throws {FrodoError} if the id has more than two names or an empty name, or leaves the route of the request (nothing is sent then)
 */
async function deleteListedConfigEntity({
  entityId,
  unread = false,
  state,
}: {
  entityId: string;
  unread?: boolean;
  state: State;
}): Promise<IdObjectSkeletonInterface> {
  assertAddressableListedId(entityId, 'config entity id');
  if (unread) {
    throw new Error(
      'The endpoint was not among the endpoints that were read, so it is not known whether it is built in: it is not deleted.'
    );
  }
  return _deleteConfigEntity({ entityId, state });
}

/** Whether a listed id is the id of an endpoint. */
function isEndpointId(id: unknown): id is string {
  return typeof id === 'string' && id.startsWith(ENDPOINT_ID_PREFIX);
}

/**
 * Delete all config entities. The built-in ones (see `isBuiltInConfigEntity`) are left, unless `includeBuiltIns` is true. The
 * list of all configuration holds neither the `file` nor the `context` of an endpoint, so the endpoints are read when the list
 * holds one and built-in entities are to be left; if they cannot be read, nothing is deleted. A listed entity whose id a request
 * cannot address, has more than two names or an empty name, or leaves the route of the request, is not deleted and counts as one
 * that failed. So does a listed endpoint that was not read; without a result callback it is thrown after every other entity was
 * tried.
 * @param {ResultCallback} resultCallback Optional callback to process individual results
 * @param {boolean} includeBuiltIns Optional. true to delete the built-in entities too. Default: false
 * @returns {Promise<IdObjectSkeletonInterface[]>} the deleted config entities
 */
export async function deleteConfigEntities({
  resultCallback = void 0,
  includeBuiltIns = false,
  state,
}: {
  resultCallback?: ResultCallback<IdObjectSkeletonInterface>;
  includeBuiltIns?: boolean;
  state: State;
}): Promise<IdObjectSkeletonInterface[]> {
  debugMessage({
    message: `IdmConfigOps.deleteConfigEntities: start`,
    state,
  });
  const results: IdObjectSkeletonInterface[] = [];
  const configEntityStubs = await readConfigEntityStubs({ state });
  // only the value true deletes the built-in entities
  const leaveBuiltIns = includeBuiltIns !== true;
  const endpoints = new Map<unknown, unknown>();
  if (
    leaveBuiltIns &&
    configEntityStubs.some((stub) => isEndpointId(listedIdOf(stub)))
  ) {
    for (const endpoint of await readConfigEntitiesByType({
      type: 'endpoint',
      state,
    })) {
      endpoints.set(listedIdOf(endpoint), endpoint);
    }
  }
  // without a result callback the first failure ends the call. An endpoint that was not read is no failure of a request, and
  // must not end it and leave the rest: it is kept here and thrown after every other entity was tried
  const unreadFailures: Error[] = [];
  for (const configEntityStub of configEntityStubs) {
    const entityId = listedIdOf(configEntityStub) as string;
    const label = typeof entityId === 'string' ? entityId : '(not text)';
    let unread = false;
    if (leaveBuiltIns) {
      const endpoint = endpoints.get(entityId);
      if (
        isBuiltInConfigEntity({
          entity: endpoint ?? configEntityStub,
          id: entityId,
          state,
        })
      ) {
        debugMessage({
          message: `IdmConfigOps.deleteConfigEntities: left the built-in '${label}'`,
          state,
        });
        continue;
      }
      unread = isEndpointId(entityId) && endpoint === undefined;
    }
    debugMessage({
      message: `IdmConfigOps.deleteConfigEntities: '${label}'`,
      state,
    });
    const result: IdObjectSkeletonInterface = await getResult(
      resultCallback ??
        (unread ? (error) => unreadFailures.push(error) : undefined),
      `Error deleting idm config entity ${label}`,
      deleteListedConfigEntity,
      {
        entityId,
        unread,
        state,
      }
    );
    if (result) {
      results.push(result);
    }
  }
  if (unreadFailures.length > 0) {
    throw new FrodoError(
      `Error deleting config entities: ${unreadFailures.map((error) => error.message).join('; ')}`,
      unreadFailures
    );
  }
  debugMessage({
    message: `IdmConfigOps.deleteConfigEntities: end`,
    state,
  });
  return results;
}

/**
 * Delete all config entities of a type: the entity whose id is the type and the entities whose id starts with the type and a slash. An entity whose id only starts with the same letters as the type (`scheduler` for the type `schedule`) is not deleted. The built-in ones (see `isBuiltInConfigEntity`) are left, unless `includeBuiltIns` is true. A listed entity whose id a request cannot address, has more than two names or an empty name, or leaves the route of the request, is not deleted and counts as one that failed.
 * @param {string} type config entity type
 * @param {ResultCallback} resultCallback Optional callback to process individual results
 * @param {boolean} includeBuiltIns Optional. true to delete the built-in entities too. Default: false
 * @returns {Promise<IdObjectSkeletonInterface[]>} the deleted config entities of the type
 */
export async function deleteConfigEntitiesByType({
  type,
  resultCallback = void 0,
  includeBuiltIns = false,
  state,
}: {
  type: string;
  resultCallback?: ResultCallback<IdObjectSkeletonInterface>;
  includeBuiltIns?: boolean;
  state: State;
}): Promise<IdObjectSkeletonInterface[]> {
  debugMessage({
    message: `IdmConfigOps.deleteConfigEntitiesByType: start`,
    state,
  });
  const results: IdObjectSkeletonInterface[] = [];
  const answered = await readConfigEntitiesByType({ type, state });
  // the type goes into a prefix filter, which answers every entity whose id starts with the same letters (`schedule` finds
  // `scheduler`) and can answer more when the type holds filter text: only the entity that is the type and the entities under it are deleted
  const prefix = type.endsWith('/') ? type : `${type}/`;
  // the id of each entry is read once, as an own data property: what is checked is what is deleted
  const configEntities = answered
    .map((entity) => ({ entity, entityId: listedIdOf(entity) as string }))
    .filter(
      ({ entityId }) =>
        entityId === type ||
        (typeof entityId === 'string' && entityId.startsWith(prefix))
    );
  for (const { entity, entityId } of configEntities) {
    // only the value true deletes the built-in entities
    if (
      includeBuiltIns !== true &&
      isBuiltInConfigEntity({ entity, id: entityId, state })
    ) {
      debugMessage({
        message: `IdmConfigOps.deleteConfigEntitiesByType: left the built-in '${entityId}'`,
        state,
      });
      continue;
    }
    debugMessage({
      message: `IdmConfigOps.deleteConfigEntitiesByType: '${entityId}'`,
      state,
    });
    const result: IdObjectSkeletonInterface = await getResult(
      resultCallback,
      `Error deleting idm config entity ${entityId}`,
      deleteListedConfigEntity,
      {
        entityId,
        state,
      }
    );
    if (result) {
      results.push(result);
    }
  }
  debugMessage({
    message: `IdmConfigOps.deleteConfigEntitiesByType: end`,
    state,
  });
  return results;
}

/**
 * Delete config entity. The id is one name, or two names joined by one `/` (`ui/configuration`).
 * @param {string} entityId config entity id/name
 * @returns {Promise<IdObjectSkeletonInterface>} the deleted config entity
 * @throws {FrodoError} If the id has more than two names or an empty name, or leaves the route of the request: the request path guard of the library refuses it, and nothing is sent.
 */
export async function deleteConfigEntity({
  entityId,
  state,
}: {
  entityId: string;
  state: State;
}): Promise<IdObjectSkeletonInterface> {
  try {
    return await _deleteConfigEntity({ entityId, state });
  } catch (error) {
    throw new FrodoError(`Error deleting config entity ${entityId}`, error);
  }
}

/**
 * `readSubConfigEntity`/`importSubConfigEntity`/`removeSubConfigEntity` are
 * generic (any `entityId`, e.g. 'managed' or 'sync'), so this only fires
 * for the specific case that matters: `entityId === 'managed'` with a
 * `name` that is a managed *system* object type (svcacct, teammember).
 * Those types have their own guarded API family (`ManagedSystemObjectApi.ts`
 * / `ManagedSystemObjectOps.ts`) and must not be reachable through the
 * regular managed-object config path, the same way `ManagedObjectApi.ts`
 * already refuses them for records and for the v2 schema-property API.
 */
function assertNotManagedSystemObjectType({
  entityId,
  name,
}: {
  entityId: string;
  name: string;
}) {
  if (entityId === 'managed' && MANAGED_SYSTEM_OBJECT_TYPES.includes(name)) {
    throw new FrodoError(
      `${name} is a managed system object type, which the config entity managed is not used for. Read an object of the type with frodo.idm.managedSystem.readManagedSystemObject and its schema with frodo.idm.managedSystem.schema.readManagedSystemObjectSchema; the MCP capabilities of those names, idm.managedSystem.readManagedSystemObject and idm.managedSystem.schema.readManagedSystemObjectSchema, are offered by the admin policy only.`
    );
  }
}

/** How many valid names the error of `readSubConfigEntity` lists. */
const SUB_CONFIG_ENTITY_NAMES_LISTED = 20;

/**
 * Reads one named element of the list that a config entity holds, for example the definition of a managed object type
 * (`entityId` `managed`, `name` `alpha_user`) or one mapping (`entityId` `sync`).
 *
 * The element is looked up in the list under the first key of the entity that is not `_id`. The three failures have three
 * messages: the read failed (the generic message, with the cause), the entity holds no list under its first key, and the list
 * holds no element with that name (the message lists the first names that are valid).
 */
export async function readSubConfigEntity({
  entityId,
  name,
  state,
}: {
  entityId: string;
  name: string;
  state: State;
}): Promise<NoIdObjectSkeletonInterface> {
  let entity: IdObjectSkeletonInterface;
  try {
    assertNotManagedSystemObjectType({ entityId, name });
    const left = new Set<string>();
    entity = substituteEntityWithEnv(
      await readConfigEntity({ entityId, state }),
      state,
      left
    );
    warnValuesLeft(left, state);
  } catch (error) {
    throw new FrodoError(`Error reading sub config ${entityId} ${name}`, error);
  }

  const subEntityKey = Object.keys(entity ?? {}).find((key) => key !== '_id');
  const subEntities = subEntityKey ? entity[subEntityKey] : undefined;

  if (!Array.isArray(subEntities)) {
    throw new FrodoError(
      subEntityKey
        ? `config entity '${entityId}' has no list of named parts (its first key is '${subEntityKey}')`
        : `config entity '${entityId}' has no list of named parts (it holds no key besides _id)`
    );
  }

  const subEntity = (subEntities as NoIdObjectSkeletonInterface[]).find(
    (item) => item?.name === name
  );

  if (!subEntity) {
    const names = subEntities
      .map((item) => item?.name)
      .filter((itemName): itemName is string => typeof itemName === 'string');
    const listed = names.slice(0, SUB_CONFIG_ENTITY_NAMES_LISTED).join(', ');
    const more = names.length - SUB_CONFIG_ENTITY_NAMES_LISTED;
    throw new FrodoError(
      `no part named '${name}' in '${entityId}'; valid names: ${
        names.length === 0
          ? 'none'
          : more > 0
            ? `${listed} (and ${more} more)`
            : listed
      }`
    );
  }
  return subEntity;
}

/**
 * The entity as the tenant has it, in the shape that an import takes. No value of the state is put back as a placeholder, which
 * `exportConfigEntity` does: what is written back with `filled` is then what was read.
 * @param {string} entityId the id of the config entity
 * @param {State} state the state
 * @returns {Promise<ConfigEntityExportInterface>} the entity under its id
 * @throws {FrodoError} if the entity cannot be read
 */
async function readConfigEntityForImport({
  entityId,
  state,
}: {
  entityId: string;
  state: State;
}): Promise<ConfigEntityExportInterface> {
  try {
    const entity = await readConfigEntity({ entityId, state });
    if (!entity) {
      throw new FrodoError(`Error getting config entity ${entityId}`);
    }
    return { idm: { [entityId]: entity } };
  } catch (error) {
    throw new FrodoError(`Error getting config entity ${entityId}`, error);
  }
}

/**
 * Import one part of a config entity: the entity is read from the tenant, the part with the same `name` is replaced by the
 * one given (or the one given is added), and the entity is imported with `importConfigEntities`. The `${KEY}` of the part
 * that is given are filled with the values of the state; nothing is filled into what was read from the tenant, which is
 * written back as it is.
 * @param {string} entityId the id of the config entity
 * @param {IdObjectSkeletonInterface} updatedSubConfigEntity the part
 * @param {ConfigEntityImportOptions} options import options
 * @param {boolean} fromFiles Optional. Set by a push of a file set, whose part was filled when its files were read: nothing is filled here
 * @returns {Promise<IdObjectSkeletonInterface[]>} what the import gave
 */
export async function importSubConfigEntity({
  entityId,
  updatedSubConfigEntity,
  options = {
    entitiesToImport: undefined,
    validate: false,
  },
  fromFiles = false,
  state,
}: {
  entityId: string;
  updatedSubConfigEntity: IdObjectSkeletonInterface;
  options: ConfigEntityImportOptions;
  fromFiles?: boolean;
  state: State;
}): Promise<IdObjectSkeletonInterface[]> {
  try {
    // the part of the caller is the one thing that is filled: what the tenant holds is never substituted into
    const part = fromFiles
      ? updatedSubConfigEntity
      : unSubstituteEntityWithEnv(updatedSubConfigEntity, state);
    assertNotManagedSystemObjectType({
      entityId,
      name: part.name as string,
    });
    const entityExport = await readConfigEntityForImport({ entityId, state });

    const subEntityKey = Object.keys(entityExport.idm?.[entityId]).find(
      (key) => key !== '_id'
    );

    if (!Array.isArray(entityExport.idm?.[entityId]?.[subEntityKey])) {
      throw new FrodoError(`Error importing sub config of ${entityId}`);
    }

    const existingSubEntityIndex = (
      entityExport.idm?.[entityId]?.[
        subEntityKey
      ] as NoIdObjectSkeletonInterface[]
    ).findIndex((item) => item.name === part.name);

    if (existingSubEntityIndex !== -1) {
      (
        entityExport.idm[entityId][
          subEntityKey
        ] as NoIdObjectSkeletonInterface[]
      )[existingSubEntityIndex] = part;
    } else {
      (
        entityExport.idm[entityId][
          subEntityKey
        ] as NoIdObjectSkeletonInterface[]
      ).push(part);
    }

    return await importConfigEntities({
      entityId,
      importData: entityExport,
      options,
      placeholders: 'filled',
      state,
    });
  } catch (error) {
    throw new FrodoError(`Error importing sub config ${entityId}`, error);
  }
}

/**
 * Remove a idm sub config entity.
 * @param {string} entityId entity id for parent config entity of the sub config that is being removed
 * @param {string} name name of the sub config entity that is being removed
 * @param {ConfigEntityImportOptions} options import options
 * @returns {Promise<IdObjectSkeletonInterface[]>} a promise resolving to an array of config entity objects
 */
export async function removeSubConfigEntity({
  entityId,
  name,
  options = {
    entitiesToImport: undefined,
    validate: false,
  },
  state,
}: {
  entityId: string;
  name: string;
  options?: ConfigEntityImportOptions;
  state: State;
}): Promise<IdObjectSkeletonInterface[]> {
  try {
    assertNotManagedSystemObjectType({ entityId, name });
    const entityExport = await readConfigEntityForImport({ entityId, state });

    const subEntityKey = Object.keys(entityExport.idm?.[entityId]).find(
      (key) => key !== '_id'
    );

    if (!Array.isArray(entityExport.idm?.[entityId]?.[subEntityKey])) {
      throw new FrodoError(`Error removing sub config of ${entityId}`);
    }

    const existingSubEntityIndex = (
      entityExport.idm?.[entityId]?.[
        subEntityKey
      ] as NoIdObjectSkeletonInterface[]
    ).findIndex((item) => item.name === name);

    if (existingSubEntityIndex === -1) {
      throw new FrodoError(`Sub config ${entityId} ${name} not found`);
    }

    (
      entityExport.idm[entityId][subEntityKey] as NoIdObjectSkeletonInterface[]
    ).splice(existingSubEntityIndex, 1);

    return await importConfigEntities({
      entityId,
      importData: entityExport,
      options,
      placeholders: 'filled',
      state,
    });
  } catch (error) {
    throw new FrodoError(
      `Error removing sub config ${entityId} ${name}`,
      error
    );
  }
}

/**
 * On export, replace the values that the state holds (`setEnv`, `setEnvs`) in a configuration object with their
 * `${KEY}` placeholder. A value is looked for in the strings and member names of the object, as the text that it stands
 * for (`readValue`), and a number or a boolean stays what it is. Only the values of the state count: the environment of the
 * process is never read in this direction, whatever `setUseProcessEnvironmentForPlaceholders` says.
 * @param {IdObjectSkeletonInterface} entity the configuration object
 * @param {State} state the state that holds the values
 * @param {Set<string>} left is given the name of each value that the object holds as it is written and that is left there
 * @returns {IdObjectSkeletonInterface} the object with the placeholders
 */
function substituteEntityWithEnv(
  entity: IdObjectSkeletonInterface,
  state: State,
  left: Set<string>
): IdObjectSkeletonInterface {
  const envReplaceParams = Object.entries(state.getEnvs());
  if (!entity || envReplaceParams.length === 0) {
    return entity;
  }
  return JSON.parse(
    nameValuesInStrings(
      stringify(entity),
      Object.fromEntries(envReplaceParams),
      (name) => left.add(name)
    )
  );
}

/** Say once for each variable that its value was found as it is written and is left there (`substituteEntityWithEnv`). */
function warnValuesLeft(left: Set<string>, state: State): void {
  for (const name of left) {
    printMessage({ message: valueLeftAsWritten(name), type: 'warn', state });
  }
}

/**
 * On import, replace the `${KEY}` placeholders of the keys that the state holds (`setEnv`, `setEnvs`) in a configuration
 * object with their values. Unlike the files that `readJsonFile` resolves, a configuration object of IDM may legitimately
 * contain `${...}` (the source of a script, a template literal), and a name that the state does not hold is left alone, so
 * the environment of the process is NOT consulted here, whatever `setUseProcessEnvironmentForPlaceholders` says: a
 * script that mentions `${HOME}` must not become the home directory of the machine that runs the import.
 * @param {IdObjectSkeletonInterface} entity the configuration object
 * @param {State} state the state that holds the values
 * @returns {IdObjectSkeletonInterface} the object with the values
 */
function unSubstituteEntityWithEnv(
  entity: IdObjectSkeletonInterface,
  state: State
): IdObjectSkeletonInterface {
  const envReplaceParams = Object.entries(state.getEnvs());
  if (!entity || envReplaceParams.length === 0) {
    return entity;
  }
  // the `${KEY}` of the object stand in its strings and member names, so each value is put in as the content of a string: it
  // cannot end the string or add a member
  const filled = fillHeldNames(
    stringify(entity),
    Object.fromEntries(envReplaceParams)
  );
  try {
    return JSON.parse(filled);
  } catch (error) {
    // the text holds the values that the placeholders were filled with, and the error of the parser quotes a window of it
    throw new FrodoError(
      'The config object is not JSON once its placeholders are filled',
      notJson(error)
    );
  }
}

// ── Configuration entities that are pulled to a file set and pushed from one ─────────────────────────────────────────
//
// A config entity that lives alone in one file takes the same four functions, and the private ones below are what they
// have in common: the split and the merge of the file are the engine's (`splitSingleton`, `mergeSingleton`), the pull reads
// the entity with `readConfigEntity` and splits it, and the push merges the file, which refuses a file that holds another
// id than the one of the type, and imports the entity with one request. What differs from one type to the next is the id of
// the entity, the path of its file and whether the file keeps `_rev`.

/**
 * Merge the file of a config entity into the shape that an import takes. The id of the entity is the one of the type, and a
 * file that holds another is refused.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} path the path of the file in the file set
 * @param {string} entityId the id of the config entity
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<ConfigEntityExportInterface>} the entity under its id
 * @throws {FrodoError} if the file cannot be used (see `mergeSingleton`)
 */
async function mergeConfigEntity({
  reader,
  path,
  entityId,
  state,
}: {
  reader: FileSetReader;
  path: string;
  entityId: string;
  state: State;
}): Promise<ConfigEntityExportInterface> {
  const entity = (await mergeSingleton({
    reader,
    path,
    id: entityId,
    state,
  })) as IdObjectSkeletonInterface;
  return { idm: { [entityId]: entity } };
}

/**
 * Import the one config entity that an import takes in `importData`, with one request, and give what the tenant answered with.
 * The script hooks of the entity are not validated, as the import of the command line does not: a type whose entity holds hooks
 * decides it for itself. A failure is thrown as `importConfigEntities` throws it, with the error of the entity and its cause
 * below. An entity that is protected in PingOne Advanced Identity Cloud is skipped there, and nothing is given back for it.
 * @param {ConfigEntityExportInterface} importData the entity under its id
 * @param {State} state the state
 * @returns {Promise<IdObjectSkeletonInterface>} what the tenant answered with, if it answered
 * @throws {FrodoError} if the entity cannot be imported
 */
async function importOneConfigEntity({
  importData,
  state,
}: {
  importData: ConfigEntityExportInterface;
  state: State;
}): Promise<IdObjectSkeletonInterface> {
  const [imported] = await importConfigEntities({
    importData,
    options: { validate: false },
    placeholders: 'filled',
    state,
  });
  return imported;
}

/**
 * Push a config entity: the merge of its file, then one import. Whatever fails for the entity is the error of its outcome.
 * @param {string} entityId the id of the config entity
 * @param {string} path the path of the file in the file set
 * @param {() => Promise<ConfigEntityExportInterface>} merge merges the file of the entity
 * @param {State} state the state
 * @returns {Promise<PushOutcome[]>} one outcome
 */
async function pushConfigEntity({
  entityId,
  path,
  merge,
  state,
}: {
  entityId: string;
  path: string;
  merge: () => Promise<ConfigEntityExportInterface>;
  state: State;
}): Promise<PushOutcome[]> {
  return mergeAndWriteSingleton({
    id: entityId,
    path,
    merge,
    write: async (importData) => {
      try {
        return await importOneConfigEntity({ importData, state });
      } catch (error) {
        // the request that failed holds its headers, which hold the bearer token, and its body, which holds the entity: the
        // outcome keeps a copy of the error without them
        throw withoutRequest(error);
      }
    },
    state,
  });
}

/**
 * Pull a config entity: read it with `readConfigEntity`, one request, as the tenant has it (no value of the state is put back
 * as a placeholder, which an export would do), and split it (see `splitSingletonWithFindings`). The type has one object, so
 * the findings are what the rule of the type for secrets did, and nothing else.
 * @param {string} entityId the id of the config entity
 * @param {string} path the path of the file of the type in a file set
 * @param {ConfigTypeDescriptor} type the type, whose rule for secrets is applied
 * @param {boolean} keepRev Optional. True if the file keeps `_rev`, as the split of the type says it. Default: false
 * @param {State} state the state
 * @returns {Promise<PullResult>} the file set, and the findings
 * @throws {FrodoError} if the entity cannot be read
 */
async function pullConfigEntity({
  entityId,
  path,
  type,
  keepRev,
  state,
}: {
  entityId: string;
  path: string;
  type: ConfigTypeDescriptor;
  keepRev?: boolean;
  state: State;
}): Promise<PullResult> {
  return splitSingletonWithFindings({
    id: entityId,
    object: await readConfigEntity({ entityId, state }),
    path,
    keepRev,
    type,
  });
}

// ── The KBA configuration ───────────────────────────────────────────────────────────────────────────────────────────

/** The config entity of the KBA configuration. */
const KBA_ENTITY_ID = 'selfservice.kba';

/** The path of the file of the KBA configuration in a file set. */
const KBA_PATH = 'kba/selfservice.kba.json';

/**
 * Split the KBA configuration into a file set: one file, `kba/selfservice.kba.json`, and the folder `kba` owned by the set.
 * Pure: it reads no tenant and no file.
 * @param {IdObjectSkeletonInterface} entity the config entity `selfservice.kba`, as the tenant has it; it is not changed
 * @returns {VirtualFileSet} the file set
 */
export function splitKbaConfig(
  entity: IdObjectSkeletonInterface
): VirtualFileSet {
  return splitSingleton({
    object: entity,
    path: KBA_PATH,
    type: kbaConfigType,
  });
}

/**
 * Merge a file set back into the KBA configuration, in the shape that an import takes. Pure but for what the reader reads:
 * only the file `kba/selfservice.kba.json` is asked for. The file has to hold the id `selfservice.kba`: another id is refused,
 * so that a file set cannot point a push at another config entity.
 * @param {FileSetReader} reader the reader of the file set
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<ConfigEntityExportInterface>} the entity under its id
 * @throws {FrodoError} if the file is not there or cannot be read, a placeholder has no value, the text is not JSON, or the file holds no `_id` that is `selfservice.kba`
 */
export async function mergeKbaConfig({
  reader,
  state,
}: {
  reader: FileSetReader;
  state: State;
}): Promise<ConfigEntityExportInterface> {
  return mergeConfigEntity({
    reader,
    path: KBA_PATH,
    entityId: KBA_ENTITY_ID,
    state,
  });
}

/**
 * Pull the KBA configuration: read the config entity `selfservice.kba` with one request, as the tenant has it (no value of
 * the state is put back as a placeholder, which an export would do), and split it. The type has one object, so there is
 * nothing that the pull could find and leave out: the findings are empty.
 * @param {State} state the state
 * @returns {Promise<PullResult>} the file set, and no findings
 * @throws {FrodoError} if the entity cannot be read
 */
export async function pullKbaConfig({
  state,
}: {
  state: State;
}): Promise<PullResult> {
  return pullConfigEntity({
    entityId: KBA_ENTITY_ID,
    path: KBA_PATH,
    type: kbaConfigType,
    state,
  });
}

/**
 * Push the KBA configuration: merge the file `kba/selfservice.kba.json` and import the entity with one request.
 * @param {FileSetReader} reader the reader of the file set
 * @param {State} state the state
 * @returns {Promise<PushOutcome[]>} one outcome: the id of the entity, or the path of the file when it could not be used, and the error
 */
export async function pushKbaConfig({
  reader,
  state,
}: {
  reader: FileSetReader;
  state: State;
}): Promise<PushOutcome[]> {
  return pushConfigEntity({
    entityId: KBA_ENTITY_ID,
    path: KBA_PATH,
    merge: () => mergeKbaConfig({ reader, state }),
    state,
  });
}

/**
 * The KBA configuration in the registry of the configuration types. The type is exported inside the config entities of a full
 * export (`idm`), so it has no `export` and no `import` of its own. The order numbers are the place of the type in the full
 * pull and the full push, in tens; they are to be checked against the order of the recorded runs when the full pull and push
 * go through the registry.
 */
export const kbaConfigType: ConfigTypeDescriptor = {
  key: 'kba',
  scope: 'global',
  isStatic: true,
  deployments: ['cloud', 'forgeops'],
  exportOrder: 140,
  importOrder: 130,
  pull: pullKbaConfig,
  push: pushKbaConfig,
  secrets: 'none',
};

// ── The audit configuration ─────────────────────────────────────────────────────────────────────────────────────────

/** The config entity of the audit configuration. */
const AUDIT_ENTITY_ID = 'audit';

/** The path of the file of the audit configuration in a file set. */
const AUDIT_PATH = 'audit/audit.json';

/**
 * Split the audit configuration into a file set: one file, `audit/audit.json`, and the folder `audit` owned by the set.
 * A secret is written as a variable, which `pullAuditConfig` also says. Pure: it reads no tenant and no file.
 * @param {IdObjectSkeletonInterface} entity the config entity `audit`, as the tenant has it; it is not changed
 * @returns {VirtualFileSet} the file set
 */
export function splitAuditConfig(
  entity: IdObjectSkeletonInterface
): VirtualFileSet {
  return splitSingleton({
    object: entity,
    path: AUDIT_PATH,
    type: auditConfigType,
  });
}

/**
 * Merge a file set back into the audit configuration, in the shape that an import takes. Pure but for what the reader reads:
 * only the file `audit/audit.json` is asked for. The file has to hold the id `audit`: another id is refused, so that a file
 * set cannot point a push at another config entity.
 * @param {FileSetReader} reader the reader of the file set
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<ConfigEntityExportInterface>} the entity under its id
 * @throws {FrodoError} if the file is not there or cannot be read, a placeholder has no value, the text is not JSON, or the file holds no `_id` that is `audit`
 */
export async function mergeAuditConfig({
  reader,
  state,
}: {
  reader: FileSetReader;
  state: State;
}): Promise<ConfigEntityExportInterface> {
  return mergeConfigEntity({
    reader,
    path: AUDIT_PATH,
    entityId: AUDIT_ENTITY_ID,
    state,
  });
}

/**
 * Pull the audit configuration: read the config entity `audit` with `readConfigEntity`, one request, as the tenant has it,
 * and split it. The findings are empty: the type has one object.
 * @param {State} state the state
 * @returns {Promise<PullResult>} the file set, and no findings
 * @throws {FrodoError} if the entity cannot be read
 */
export async function pullAuditConfig({
  state,
}: {
  state: State;
}): Promise<PullResult> {
  return pullConfigEntity({
    entityId: AUDIT_ENTITY_ID,
    path: AUDIT_PATH,
    type: auditConfigType,
    state,
  });
}

/**
 * Push the audit configuration: merge the file `audit/audit.json` and import the entity with `importConfigEntities`, one
 * request. The push takes no result callback: the outcome says how it ended.
 * @param {FileSetReader} reader the reader of the file set
 * @param {State} state the state
 * @returns {Promise<PushOutcome[]>} one outcome: the id of the entity, or the path of the file when it could not be used, and the error
 */
export async function pushAuditConfig({
  reader,
  state,
}: {
  reader: FileSetReader;
  state: State;
}): Promise<PushOutcome[]> {
  return pushConfigEntity({
    entityId: AUDIT_ENTITY_ID,
    path: AUDIT_PATH,
    merge: () => mergeAuditConfig({ reader, state }),
    state,
  });
}

/**
 * The audit configuration in the registry of the configuration types. The type is exported inside the config entities of a
 * full export (`idm`), so it has no `export` and no `import` of its own. The order numbers are the place of the type in the
 * Cloud list of the full pull (the 2nd) and in the list of static types that the full static pull and push share (the 2nd),
 * in tens.
 */
export const auditConfigType: ConfigTypeDescriptor = {
  key: 'audit',
  scope: 'global',
  isStatic: true,
  deployments: ['cloud', 'forgeops'],
  exportOrder: 20,
  importOrder: 20,
  pull: pullAuditConfig,
  push: pushAuditConfig,
  secrets: 'replace',
};

// ── The e-mail provider configuration ───────────────────────────────────────────────────────────────────────────────

/** The config entity of the e-mail provider configuration. */
const EMAIL_PROVIDER_ENTITY_ID = 'external.email';

/** The path of the file of the e-mail provider configuration in a file set. */
const EMAIL_PROVIDER_PATH = 'email-provider/external.email.json';

/**
 * Split the e-mail provider configuration into a file set: one file, `email-provider/external.email.json`, and the folder
 * `email-provider` owned by the set. The file keeps `_rev` (the format of this type has always held it). A secret is written
 * as a variable, which `pullEmailProviderConfig` also says. Pure: it reads no tenant and no file.
 * @param {IdObjectSkeletonInterface} entity the config entity `external.email`, as the tenant has it; it is not changed
 * @returns {VirtualFileSet} the file set
 */
export function splitEmailProviderConfig(
  entity: IdObjectSkeletonInterface
): VirtualFileSet {
  return splitSingleton({
    object: entity,
    path: EMAIL_PROVIDER_PATH,
    keepRev: true,
    type: emailProviderConfigType,
  });
}

/**
 * Merge a file set back into the e-mail provider configuration, in the shape that an import takes. Pure but for what the
 * reader reads: only the file `email-provider/external.email.json` is asked for. The file has to hold the id
 * `external.email`: another id is refused, so that a file set cannot point a push at another config entity.
 * @param {FileSetReader} reader the reader of the file set
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<ConfigEntityExportInterface>} the entity under its id
 * @throws {FrodoError} if the file is not there or cannot be read, a placeholder has no value, the text is not JSON, or the file holds no `_id` that is `external.email`
 */
export async function mergeEmailProviderConfig({
  reader,
  state,
}: {
  reader: FileSetReader;
  state: State;
}): Promise<ConfigEntityExportInterface> {
  return mergeConfigEntity({
    reader,
    path: EMAIL_PROVIDER_PATH,
    entityId: EMAIL_PROVIDER_ENTITY_ID,
    state,
  });
}

/**
 * Pull the e-mail provider configuration: read the config entity `external.email` with `readConfigEntity`, one request, as
 * the tenant has it, and split it. The findings are empty: the type has one object.
 * @param {State} state the state
 * @returns {Promise<PullResult>} the file set, and no findings
 * @throws {FrodoError} if the entity cannot be read
 */
export async function pullEmailProviderConfig({
  state,
}: {
  state: State;
}): Promise<PullResult> {
  return pullConfigEntity({
    entityId: EMAIL_PROVIDER_ENTITY_ID,
    path: EMAIL_PROVIDER_PATH,
    type: emailProviderConfigType,
    keepRev: true,
    state,
  });
}

/**
 * Push the e-mail provider configuration: merge the file `email-provider/external.email.json` and import the entity with
 * `importConfigEntities`, one request. The push takes no result callback: the outcome says how it ended.
 * @param {FileSetReader} reader the reader of the file set
 * @param {State} state the state
 * @returns {Promise<PushOutcome[]>} one outcome: the id of the entity, or the path of the file when it could not be used, and the error
 */
export async function pushEmailProviderConfig({
  reader,
  state,
}: {
  reader: FileSetReader;
  state: State;
}): Promise<PushOutcome[]> {
  return pushConfigEntity({
    entityId: EMAIL_PROVIDER_ENTITY_ID,
    path: EMAIL_PROVIDER_PATH,
    merge: () => mergeEmailProviderConfig({ reader, state }),
    state,
  });
}

/**
 * The e-mail provider configuration in the registry of the configuration types. The type is exported inside the config
 * entities of a full export (`idm`), so it has no `export` and no `import` of its own. The order numbers are the place of the
 * type in the Cloud list of the full pull (the 9th) and in the list of static types that the full static pull and push share
 * (the 10th), in tens.
 */
export const emailProviderConfigType: ConfigTypeDescriptor = {
  key: 'email-provider',
  scope: 'global',
  isStatic: true,
  deployments: ['cloud', 'forgeops'],
  exportOrder: 90,
  importOrder: 100,
  pull: pullEmailProviderConfig,
  push: pushEmailProviderConfig,
  secrets: 'replace',
};

// ── The UI configuration ────────────────────────────────────────────────────────────────────────────────────────────

/**
 * The config entity of the UI configuration. The id holds a slash, so it is not one segment of a path and the check of a
 * segment (`isRequestSegment`) does not apply to it: it is a constant of the type, which a file is compared with exactly.
 */
const UI_CONFIG_ENTITY_ID = 'ui/configuration';

/** The path of the file of the UI configuration in a file set: the name of the file is not the id. */
const UI_CONFIG_PATH = 'ui/ui-configuration.json';

/**
 * Split the UI configuration into a file set: one file, `ui/ui-configuration.json`, and the folder `ui` owned by the set.
 * Pure: it reads no tenant and no file.
 * @param {IdObjectSkeletonInterface} entity the config entity `ui/configuration`, as the tenant has it; it is not changed
 * @returns {VirtualFileSet} the file set
 */
export function splitUiConfig(
  entity: IdObjectSkeletonInterface
): VirtualFileSet {
  return splitSingleton({
    object: entity,
    path: UI_CONFIG_PATH,
    type: uiConfigType,
  });
}

/**
 * Merge a file set back into the UI configuration, in the shape that an import takes. Pure but for what the reader reads:
 * only the file `ui/ui-configuration.json` is asked for. The file has to hold the id `ui/configuration`: another id is
 * refused, so that a file set cannot point a push at another config entity.
 * @param {FileSetReader} reader the reader of the file set
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<ConfigEntityExportInterface>} the entity under its id
 * @throws {FrodoError} if the file is not there or cannot be read, a placeholder has no value, the text is not JSON, or the file holds no `_id` that is `ui/configuration`
 */
export async function mergeUiConfig({
  reader,
  state,
}: {
  reader: FileSetReader;
  state: State;
}): Promise<ConfigEntityExportInterface> {
  return mergeConfigEntity({
    reader,
    path: UI_CONFIG_PATH,
    entityId: UI_CONFIG_ENTITY_ID,
    state,
  });
}

/**
 * Pull the UI configuration: read the config entity `ui/configuration` with `readConfigEntity`, one request, as the tenant
 * has it, and split it. The findings are empty: the type has one object.
 * @param {State} state the state
 * @returns {Promise<PullResult>} the file set, and no findings
 * @throws {FrodoError} if the entity cannot be read
 */
export async function pullUiConfig({
  state,
}: {
  state: State;
}): Promise<PullResult> {
  return pullConfigEntity({
    entityId: UI_CONFIG_ENTITY_ID,
    path: UI_CONFIG_PATH,
    type: uiConfigType,
    state,
  });
}

/**
 * Push the UI configuration: merge the file `ui/ui-configuration.json` and import the entity with `importConfigEntities`,
 * one request. The push takes no result callback: the outcome says how it ended.
 * @param {FileSetReader} reader the reader of the file set
 * @param {State} state the state
 * @returns {Promise<PushOutcome[]>} one outcome: the id of the entity, or the path of the file when it could not be used, and the error
 */
export async function pushUiConfig({
  reader,
  state,
}: {
  reader: FileSetReader;
  state: State;
}): Promise<PushOutcome[]> {
  return pushConfigEntity({
    entityId: UI_CONFIG_ENTITY_ID,
    path: UI_CONFIG_PATH,
    merge: () => mergeUiConfig({ reader, state }),
    state,
  });
}

/**
 * The UI configuration in the registry of the configuration types. The type is exported inside the config entities of a full
 * export (`idm`), so it has no `export` and no `import` of its own. The order numbers are the place of the type in the Cloud
 * list of the full pull (the 30th) and in the list of static types that the full static pull and push share (the 23rd), in
 * tens.
 */
export const uiConfigType: ConfigTypeDescriptor = {
  key: 'ui-config',
  scope: 'global',
  isStatic: true,
  deployments: ['cloud', 'forgeops'],
  exportOrder: 300,
  importOrder: 230,
  pull: pullUiConfig,
  push: pushUiConfig,
  secrets: 'none',
};

// ── The access configuration ────────────────────────────────────────────────────────────────────────────────────────

/** The config entity of the access configuration. */
const ACCESS_ENTITY_ID = 'access';

/** The path of the file of the access configuration in a file set. */
const ACCESS_PATH = 'access-config/access.json';

/**
 * Split the access configuration into a file set: one file, `access-config/access.json`, and the folder `access-config`
 * owned by the set. Pure: it reads no tenant and no file.
 * @param {IdObjectSkeletonInterface} entity the config entity `access`, as the tenant has it; it is not changed
 * @returns {VirtualFileSet} the file set
 */
export function splitAccessConfig(
  entity: IdObjectSkeletonInterface
): VirtualFileSet {
  return splitSingleton({
    object: entity,
    path: ACCESS_PATH,
    type: accessConfigType,
  });
}

/**
 * Merge a file set back into the access configuration, in the shape that an import takes. Pure but for what the reader
 * reads: only the file `access-config/access.json` is asked for. The file has to hold the id `access`: another id is
 * refused, so that a file set cannot point a push at another config entity.
 * @param {FileSetReader} reader the reader of the file set
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<ConfigEntityExportInterface>} the entity under its id
 * @throws {FrodoError} if the file is not there or cannot be read, a placeholder has no value, the text is not JSON, or the file holds no `_id` that is `access`
 */
export async function mergeAccessConfig({
  reader,
  state,
}: {
  reader: FileSetReader;
  state: State;
}): Promise<ConfigEntityExportInterface> {
  return mergeConfigEntity({
    reader,
    path: ACCESS_PATH,
    entityId: ACCESS_ENTITY_ID,
    state,
  });
}

/**
 * Pull the access configuration: read the config entity `access` with `readConfigEntity`, one request, as the tenant has it,
 * and split it. The findings are empty: the type has one object.
 * @param {State} state the state
 * @returns {Promise<PullResult>} the file set, and no findings
 * @throws {FrodoError} if the entity cannot be read
 */
export async function pullAccessConfig({
  state,
}: {
  state: State;
}): Promise<PullResult> {
  return pullConfigEntity({
    entityId: ACCESS_ENTITY_ID,
    path: ACCESS_PATH,
    type: accessConfigType,
    state,
  });
}

/**
 * Push the access configuration: merge the file `access-config/access.json` and import the entity with
 * `importConfigEntities`, one request. The push takes no result callback: the outcome says how it ended.
 * @param {FileSetReader} reader the reader of the file set
 * @param {State} state the state
 * @returns {Promise<PushOutcome[]>} one outcome: the id of the entity, or the path of the file when it could not be used, and the error
 */
export async function pushAccessConfig({
  reader,
  state,
}: {
  reader: FileSetReader;
  state: State;
}): Promise<PushOutcome[]> {
  return pushConfigEntity({
    entityId: ACCESS_ENTITY_ID,
    path: ACCESS_PATH,
    merge: () => mergeAccessConfig({ reader, state }),
    state,
  });
}

/**
 * The access configuration in the registry of the configuration types. The type is exported inside the config entities of a
 * full export (`idm`), so it has no `export` and no `import` of its own. The order numbers are the place of the type in the
 * Cloud list of the full pull (the 1st) and in the list of static types that the full static pull and push share (the 1st),
 * in tens.
 */
export const accessConfigType: ConfigTypeDescriptor = {
  key: 'access-config',
  scope: 'global',
  isStatic: true,
  deployments: ['cloud', 'forgeops'],
  exportOrder: 10,
  importOrder: 10,
  pull: pullAccessConfig,
  push: pushAccessConfig,
  secrets: 'none',
};

// ── The UI locales ──────────────────────────────────────────────────────────────────────────────────────────────────
//
// The first configuration type that holds a list of objects: one config entity for each language, `uilocale/<name>`, and one
// file for each of them in the folder `locales`. The functions for a list are the engine's (`splitList`, `mergeList` and
// `mergeAndWriteList`), which check every id before it reaches a request; what this type tells them is where the files are,
// what an id looks like (the prefix `uilocale/` and one name), what the files keep (`_rev`, not the modified properties), and
// how the locales are read and written.

/** The config entities that are locales, as the query of the read names them: the entities whose id starts with this. */
const LOCALES_QUERY_TYPE = 'uilocale';

/** What the id of a locale starts with, and one name follows it: `uilocale/fr`. */
const LOCALE_ID_PREFIX = 'uilocale/';

/**
 * The UI locales in the registry of the configuration types. The type is exported inside the config entities of a full export
 * (`idm`), so it has no `export` and no `import` of its own. The order numbers are the place of the type in the Cloud list of
 * the full pull (the 15th) and in the list of static types that the full static pull and push share (the 14th), in tens. The
 * type names no volume: a handful of locales is bounded, which is what a type that names none is.
 *
 * It is declared before the spec below, which holds it as its `type`, so that the flag that makes the engine refuse an unbounded
 * type has one source; the pull and the push are functions of the module, which are known before any line runs.
 */
export const localesConfigType: ConfigTypeDescriptor = {
  key: 'locales',
  scope: 'global',
  isStatic: true,
  deployments: ['cloud', 'forgeops'],
  exportOrder: 150,
  importOrder: 140,
  pull: pullLocalesConfig,
  push: pushLocalesConfig,
  secrets: 'none',
};

/**
 * What the list functions of the engine need to know about the locales, in one constant for the split, the merge and the push:
 * the folder, what an id looks like, and the type. The names of the files are the engine's default, which keeps a name as it
 * is when it is one name of a file and writes any other with `%XX` for the characters of a path, and shortens one that does
 * not fit.
 */
const LOCALES_SPEC: ListSpec = {
  folder: 'locales',
  idPrefix: LOCALE_ID_PREFIX,
  type: localesConfigType,
  selection: {
    noun: 'locale',
    nameOf: nameAfterPrefix(LOCALE_ID_PREFIX),
    leavesOutScalars: true,
  },
};

/**
 * Split the UI locales into a file set: one file for each locale, `locales/<name>.json`, and the folder `locales` owned by the
 * set, also when there is no locale. A file keeps `_rev` and leaves out the modified properties. Pure: it reads no tenant and no
 * file. What could not be written is a finding and not thrown: an entry that is not an object that holds an id that is a text,
 * an entry whose id does not start with `uilocale/` (a notice, as the query is a prefix match), an id that is not the prefix and
 * one name or holds `${`, and a locale whose file name another one has (the id that sorts first keeps it).
 * @param {unknown[]} entities what the tenant answered, one entry for each config entity; they are not changed
 * @param {ObjectSelector} select Optional. A selection, as `checkSelector` of `FileSetEngine.ts` made it. Default: none, every locale
 * @returns {PullResult} the file set, and the findings
 */
export function splitLocalesConfig(
  entities: unknown[],
  select?: ObjectSelector
): PullResult {
  const result = splitList({
    ...LOCALES_SPEC,
    objects: entities,
    keepRev: true,
    keepModifiedProperties: false,
    select,
  });
  return select === undefined
    ? result
    : narrowedToSelection(result, select, LOCALES_SPEC.selection, entities);
}

/**
 * Merge a file set back into the UI locales. Pure but for what the reader reads: the `.json` files of the folder `locales` are
 * read, in the order of their paths, and nothing else is listed or read. The id of a locale is the `_id` that its file holds,
 * never the name of the file, and it has to be `uilocale/` and one name. A file that cannot be used is a result of its own with
 * its path for an id and the error, which never holds the id that the file holds: the reader cannot read it, it is not JSON, a
 * placeholder has no value, it holds no `_id` that is a text, the id is not one of a locale or holds `${`, or an earlier file
 * holds the same id.
 * @param {FileSetReader} reader the reader of the file set
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<ListRead[]>} one result for each file, in the order of the paths
 * @throws {FrodoError} if the reader cannot list the folder
 */
export async function mergeLocalesConfig({
  reader,
  state,
}: {
  reader: FileSetReader;
  state: State;
}): Promise<ListRead[]> {
  return mergeList({ ...LOCALES_SPEC, reader, state });
}

/**
 * Pull the UI locales: read the config entities whose id starts with `uilocale` with `readConfigEntitiesByType`, one request,
 * as the tenant has them (no value of the state is put back as a placeholder, which an export would do), and split them. An
 * answer that holds no list (a page without `result`, or a `result` that is not a list) is an error and gives no file set, as
 * a failed read does: an empty file set would own the folder `locales`, and a consumer that cleans an owned folder would remove
 * every locale that it holds. A single entry of the list that is no object is a finding, as for any list.
 * @param {object} options the options
 * @param {ObjectSelector} options.select Optional. The locales to put into the file set (see the facade method); all of them when it is left out. It counts only when the options hold it themselves
 * @param {State} options.state the state
 * @returns {Promise<PullResult>} the file set, and the findings: what the tenant answered with that is not in it
 * @throws {FrodoError} if the locales cannot be read, or the answer of the tenant holds no list
 */
export async function pullLocalesConfig(options: {
  select?: ObjectSelector;
  state: State;
}): Promise<PullResult> {
  const { state } = options;
  // the selection is checked first: one that is refused is the whole answer, and nothing is sent
  const { selector, refused } = selectionOfPull(options);
  if (refused !== undefined) return refused;
  const entities = await readConfigEntitiesByType({
    type: LOCALES_QUERY_TYPE,
    state,
  });
  // an answer that holds no list is not an empty list: a consumer that cleans the folders that a set owns would remove every
  // locale that it holds
  if (!Array.isArray(entities)) {
    throw new FrodoError(
      'Error reading the locales: the answer of the tenant holds no list'
    );
  }
  return splitLocalesConfig(entities, selector);
}

/**
 * Push the UI locales: merge the files of the folder `locales` and import each locale with `importConfigEntities`, one request
 * for each, in the order of the ids. A file that cannot be used, and a locale that the tenant refuses, are the error of their
 * outcome, and the other locales are pushed. The push takes no result callback: the outcomes say how it ended.
 * @param {object} options the options
 * @param {FileSetReader} options.reader the reader of the file set
 * @param {ObjectSelector} options.select Optional. The locales to push (see the facade method); every file when it is left out. It counts only when the options hold it themselves
 * @param {State} options.state the state
 * @returns {Promise<PushOutcome[]>} one outcome for each file, in the order of the ids: the id of the locale, or the path of the file when it could not be used, and the error
 * @throws {FrodoError} if the reader cannot list the folder, or the selection is refused
 */
export async function pushLocalesConfig(options: {
  reader: FileSetReader;
  select?: ObjectSelector;
  state: State;
}): Promise<PushOutcome[]> {
  const { reader, state } = options;
  return mergeAndWriteList({
    ...LOCALES_SPEC,
    reader,
    state,
    select: selectionOfPush(options),
    write: async (locale, id) => {
      try {
        return await importOneConfigEntity({
          importData: { idm: { [id]: locale as IdObjectSkeletonInterface } },
          state,
        });
      } catch (error) {
        // the request that failed holds its headers, which hold the bearer token, and its body, which holds the locale: the
        // outcome keeps a copy of the error without them
        throw withoutRequest(error);
      }
    },
  });
}

// ── The connector servers ───────────────────────────────────────────────────────────────────────────────────────────
//
// One config entity, `provisioner.openicf.connectorinfoprovider`, in one file. What a person calls the list of the connector
// servers is arrays inside the entity (`remoteConnectorServers`, `remoteConnectorClients` and their two groups), so this is a
// type with one object and not a type with a list of objects. The file lies in the folder `sync/rcs`, which the type owns;
// `sync/connectors` and `sync/mappings` belong to other types, so a consumer that cleans what a file set owns must never be
// told that this type owns `sync`.

/** The config entity that holds the connector servers. */
const CONNECTOR_SERVERS_ENTITY_ID = 'provisioner.openicf.connectorinfoprovider';

/** The path of the file of the connector servers in a file set. */
const CONNECTOR_SERVERS_PATH =
  'sync/rcs/provisioner.openicf.connectorinfoprovider.json';

/**
 * The members of the config entity of the connector servers that hold a list of objects: the remote connector servers, the
 * remote connector clients and the two lists of groups.
 */
const CONNECTOR_LISTS: readonly string[] = [
  'remoteConnectorServers',
  'remoteConnectorClients',
  'remoteConnectorServersGroups',
  'remoteConnectorClientsGroups',
];

/** The list of the connector servers whose entries are told by their `name` when their `key` is refused. */
const CONNECTOR_SERVERS_LIST = 'remoteConnectorServers';

/** The longest name of an entry or of a member that a message gives, in characters. */
const NAME_IN_MESSAGE = 64;

/** The longest place that a message gives, in characters. */
const PLACE_IN_MESSAGE = 128;

/**
 * Whether the value of a member that holds a secret may be written to a file: it is nothing (not there, `null` or an empty
 * text, as the template of IDM for a server entry has for the password of a proxy), or it is a reference to a secret
 * (`&{name}`, see `SECRET_REFERENCE`), or the stock reference of ForgeOps when the entity may have it, or it is an encrypted
 * value in the shape that IDM writes (see `isEncryptedValue`). Anything else is a secret that is in the clear, or cannot be
 * told from one.
 * @param {unknown} value the value of the member
 * @param {boolean} allowStock true if the stock reference of ForgeOps is a reference for this entity
 * @returns {boolean} true if the value may be written
 */
function isKeyThatMayBeWritten(value: unknown, allowStock: boolean): boolean {
  // nothing is no secret
  if (value === undefined || value === null || value === '') return true;
  if (typeof value === 'string') {
    return (
      SECRET_REFERENCE.test(value) ||
      (allowStock && STOCK_REFERENCES.includes(value))
    );
  }
  return isEncryptedValue(value);
}

/**
 * Write a character of a name that came from the tenant in a form that a terminal shows safely: a control character, a
 * bidirectional control, a zero-width character, a separator of lines or paragraphs and a lone surrogate are written as
 * `\u{...}`, and a quote and a backslash are escaped.
 * @param {string} character one character, which can be a letter outside the first plane
 * @returns {string} the character, or what stands for it
 */
function showCharacter(character: string): string {
  if (character === '"' || character === '\\') return `\\${character}`;
  return /[\p{C}\p{Zl}\p{Zp}]/u.test(character)
    ? `\\u{${character.codePointAt(0)?.toString(16)}}`
    : character;
}

/**
 * A name that came from the tenant as a message shows it: every character is written with `showCharacter`, a long name is cut
 * at 64 characters and ends with a mark, and the name is between quotes.
 * @param {string} name the name
 * @returns {string} the name for a message
 */
function shownName(name: string): string {
  const characters = [...name];
  const shown = characters
    .slice(0, NAME_IN_MESSAGE)
    .map((character) => showCharacter(character))
    .join('');
  return `"${shown}${characters.length > NAME_IN_MESSAGE ? '...' : ''}"`;
}

/**
 * Say which entry of `remoteConnectorServers` a message is about, by its name, and in a form that a terminal shows safely:
 * the name is text that came from the tenant, so it is written with `showCharacter`, and a long name is cut. An entry without
 * a name is told by its position. Nothing else of the entry is in the text, and never its key.
 * @param {Record<string, unknown>} entry the entry
 * @param {number} index the position of the entry in the list, from 0
 * @returns {string} the words that name the entry
 */
function describeServerEntry(
  entry: Record<string, unknown>,
  index: number
): string {
  const { name } = entry;
  if (typeof name !== 'string' || name === '') return `number ${index + 1}`;
  return shownName(name);
}

/**
 * A place in an entity: the member or the position that a value has in the value above it. The places of a value make a
 * chain to the entity, so that the words of a place are made only for the one place that a message names.
 */
type Place = { above?: Place; member: string | number };

/** What the walk found that may not be written, for the first place that it found and for how many there were. */
type Offence =
  | {
      kind: 'secret';
      place: Place;
      /** the entry of `remoteConnectorServers` whose `key` it is, if it is one */
      server?: { entry: Record<string, unknown>; index: number };
    }
  | { kind: 'shape'; place: Place; expected: 'a list' | 'an object' };

/** One value that the walk has still to look at. */
type Step = {
  value: unknown;
  place?: Place;
  /** what the value is in the connector servers: a list that is to be a list, an entry that is to be an object */
  role: 'root' | 'list' | 'entry' | 'member';
  /** the entry of `remoteConnectorServers` that holds the value as a member, when it is one */
  server?: { entry: Record<string, unknown>; index: number };
};

/**
 * Say a place in the words of a message: the members and positions from the top of the entity, `a.b[0].c`, in quotes. The name
 * of a member is text that came from the tenant, so it is written with `showCharacter` and cut at 64 characters, and the whole
 * place is cut at 128 characters, each with a mark `...` before the closing quote.
 * @param {Place} place the place
 * @returns {string} the words that tell the place
 */
function describePlace(place: Place): string {
  const members: (string | number)[] = [];
  for (let above: Place | undefined = place; above; above = above.above) {
    members.push(above.member);
  }
  members.reverse();
  const characters: string[] = [];
  for (const member of members) {
    if (characters.length > PLACE_IN_MESSAGE) break;
    if (typeof member === 'number') {
      characters.push(...`[${member}]`);
      continue;
    }
    if (characters.length > 0) characters.push('.');
    const letters = [...member];
    characters.push(
      ...letters
        .slice(0, NAME_IN_MESSAGE)
        .map((character) => showCharacter(character))
    );
    if (letters.length > NAME_IN_MESSAGE) characters.push('...');
  }
  return `"${characters.slice(0, PLACE_IN_MESSAGE).join('')}${characters.length > PLACE_IN_MESSAGE ? '...' : ''}"`;
}

/**
 * Walk the whole entity, the lists and the objects in it, and find what may not be written to a file because a secret may be
 * in it in the clear: a member that holds a secret by its name (see `createSecretMemberTest`) whose value is not one that may
 * be written (see `isKeyThatMayBeWritten`), and, for the connector servers, a list of the four that is not a list and an
 * entry of one that is not an object. The walk goes by the own members of an object, in the order that they have, and by the
 * places of a list as `entryPlacesOf` gives them (the places that a file holds, so that an entry that is not enumerable, one
 * that is a getter and one that the list inherits are looked at, and a hole is not) and then the other enumerable members of
 * the list. It is done with a list of what is left to look at and not with calls, so that no depth makes it fail; it looks at
 * an object once, so that an entity that holds itself ends it. It does not go into a member that holds a secret, whether the
 * member is accepted or refused, or into a value that is an encrypted value in the closed shape (see `isEncryptedValue`)
 * wherever it stands, or into a list that is not a list and an entry that is not an object: what is in them is not looked at,
 * and the entity is refused or the value is a shape that is not looked into. A member called `$crypto` that is not in that
 * shape is walked like any other, so that a secret in it is found.
 * @param {unknown} entity the entity, as the tenant has it
 * @param {boolean} connector true for the connector servers, whose four lists are looked at
 * @param {boolean} allowStock true if the stock reference of ForgeOps is a reference for this entity
 * @returns {{ first?: Offence; count: number; onlyServerKeys: boolean }} the first place, in the order of the walk, how many places there are, and whether every one is the `key` of an entry of `remoteConnectorServers`
 */
function findClearSecrets(
  entity: unknown,
  connector: boolean,
  allowStock: boolean
): { first?: Offence; count: number; onlyServerKeys: boolean } {
  let first: Offence | undefined;
  let count = 0;
  let onlyServerKeys = true;
  const found = (offence: Offence): void => {
    count += 1;
    first ??= offence;
    if (offence.kind !== 'secret' || offence.server === undefined) {
      onlyServerKeys = false;
    }
  };
  const isSecret = createSecretMemberTest(
    (text) => !isKeyThatMayBeWritten(text, allowStock)
  );
  const seen = new Set<object>();
  const stack: Step[] = [{ value: entity, role: 'root' }];
  for (let step = stack.pop(); step; step = stack.pop()) {
    const { value, place, role, server } = step;
    const name = typeof place?.member === 'string' ? place.member : undefined;
    if (role === 'list') {
      if (value === undefined) continue;
      if (!Array.isArray(value)) {
        found({ kind: 'shape', place: place as Place, expected: 'a list' });
        continue;
      }
    } else if (role === 'entry') {
      if (!isObject(value)) {
        found({ kind: 'shape', place: place as Place, expected: 'an object' });
        continue;
      }
    } else if (name !== undefined && isSecret(name, value)) {
      if (!isKeyThatMayBeWritten(value, allowStock)) {
        found({
          kind: 'secret',
          place: place as Place,
          server: name === 'key' ? server : undefined,
        });
      }
      continue;
    }
    if (
      value === null ||
      typeof value !== 'object' ||
      seen.has(value) ||
      isEncryptedValue(value)
    ) {
      continue;
    }
    seen.add(value);
    const holder = value as Record<string, unknown>;
    const inList = Array.isArray(value);
    // the entries of a list are the places that the file holds (see `entryPlacesOf`), and then its other enumerable members
    const members: (string | number)[] = inList
      ? [
          ...entryPlacesOf(value),
          ...Object.keys(value).filter((member) => !isListIndexName(member)),
        ]
      : Object.keys(value);
    const serverEntry =
      role === 'entry' && place?.above?.member === CONNECTOR_SERVERS_LIST
        ? { entry: holder, index: place.member as number }
        : undefined;
    for (let position = members.length - 1; position >= 0; position -= 1) {
      const member = members[position];
      const isIndex = typeof member === 'number';
      stack.push({
        value: holder[member],
        place: { above: place, member },
        role:
          role === 'root' &&
          connector &&
          !inList &&
          typeof member === 'string' &&
          CONNECTOR_LISTS.includes(member)
            ? 'list'
            : role === 'list' && isIndex
              ? 'entry'
              : 'member',
        server: serverEntry,
      });
    }
  }
  return { first, count, onlyServerKeys };
}

/**
 * Find what may not be written to the file of an entity, and say it as one finding for the entity. Nothing of a value is read
 * into the finding: it names the entity and the first place, in the order of the walk, and counts the others. The key of an
 * entry of `remoteConnectorServers`, when every place is one, is told by the name of the entry, as the first rule of this kind
 * told it; any other place is told by its path. An entity that is not an object (an answer that is `null`, a text) has
 * nothing to look at.
 * @param {unknown} entity the config entity, as the tenant has it
 * @param {string} id the id of the entity
 * @param {string} subject the words that name what is not written, `the connector servers`
 * @param {boolean} connector true for the connector servers, whose four lists are looked at
 * @param {boolean} allowStock true if the stock reference of ForgeOps is a reference for this entity
 * @returns {PullFinding | undefined} the finding, or undefined when nothing in the entity may not be written
 */
function clearSecretFinding(
  entity: unknown,
  id: string,
  subject: string,
  connector: boolean,
  allowStock: boolean
): PullFinding | undefined {
  const { first, count, onlyServerKeys } = findClearSecrets(
    entity,
    connector,
    allowStock
  );
  if (first === undefined) return undefined;
  const others = count - 1;
  if (onlyServerKeys && first.kind === 'secret' && first.server) {
    const entry = describeServerEntry(first.server.entry, first.server.index);
    const who =
      others === 0
        ? `The entry ${entry} of ${CONNECTOR_SERVERS_LIST} holds`
        : `The entry ${entry} of ${CONNECTOR_SERVERS_LIST}, and ${others} more ${others === 1 ? 'entry' : 'entries'}, hold`;
    return {
      kind: 'refused',
      id,
      message: `${who} a key that is neither a reference to a secret (&{name}) nor an encrypted value ({ "$crypto": ... }), so no file was written for ${subject}: a key is never written in the clear.`,
    };
  }
  const more =
    others === 0
      ? ''
      : ` ${others} more ${others === 1 ? 'place is' : 'places are'} refused as well.`;
  const place = describePlace(first.place);
  const message =
    first.kind === 'shape'
      ? `The member ${place} is not ${first.expected}, so no file was written for ${subject}: a secret in the clear cannot be ruled out.${more}`
      : `The member ${place} holds a value that is neither a reference to a secret (&{name}) nor an encrypted value ({ "$crypto": ... }), so no file was written for ${subject}: a secret is never written in the clear.${more}`;
  return { kind: 'refused', id, message };
}

/**
 * Split the connector servers into a file set: one file, `sync/rcs/provisioner.openicf.connectorinfoprovider.json`, and the
 * folder `sync/rcs` owned by the set. Pure: it reads no tenant and no file.
 *
 * A secret of the entity, such as the key of a remote connector server, never goes into the file in the clear
 * (https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0013-secrets-are-never-exported-in-the-clear.md, secrets
 * are never exported in the clear). The whole entity is looked at, at any depth and not only the entries of
 * `remoteConnectorServers`: a member whose name is one of `SECRET_MEMBER_NAMES` (`key`, `secret`, `password`, `token` and
 * the others, in any case, with or without `_` and `-`; see `createSecretMemberTest`) has to be absent, `null`, an empty text, a
 * reference to a secret (`&{name}`, a name of letters, digits, dots, hyphens and underscores) or an encrypted value in the
 * shape that IDM writes (`{ "$crypto": { "type": ..., "value": { "data": ... } } }`, `$crypto` the only member, `type` a
 * name and `value` an object of texts and numbers with a `data`). A reference with a default (`&{name|default}`) is not a
 * reference, because the default is in the clear. An encrypted value is not looked into beyond its shape. The four lists
 * `remoteConnectorServers`, `remoteConnectorClients`, `remoteConnectorServersGroups` and `remoteConnectorClientsGroups` have
 * to be lists, and their entries objects, when they are there, because a secret cannot be looked for in anything else. If
 * anything is not as that, there is no file set for the entity: the result holds no file and no owned folder, so that a
 * consumer that removes what a file set owns removes nothing, and one `refused` finding, which holds the id of
 * the entity and names the first place, in the order of the walk, and counts the others, and never a value. A member with
 * one of those names that is not a secret (an object that holds a password policy) is refused as well, because the rule goes
 * by the name and a reference cannot stand in for an object. Nothing else is looked at: every other member name, the content
 * of an encrypted value and every other type.
 * @param {IdObjectSkeletonInterface} entity the config entity `provisioner.openicf.connectorinfoprovider`, as the tenant has it; it is not changed
 * @returns {PullResult} the file set and no findings, or no file and the finding that says where a secret may be in the clear
 */
export function splitConnectorServersConfig(
  entity: IdObjectSkeletonInterface
): PullResult {
  const finding = clearSecretFinding(
    entity,
    CONNECTOR_SERVERS_ENTITY_ID,
    'the connector servers',
    true,
    false
  );
  if (finding) {
    return { fileSet: { files: [], ownedFolders: [] }, findings: [finding] };
  }
  return splitSingletonWithFindings({
    id: CONNECTOR_SERVERS_ENTITY_ID,
    object: entity,
    path: CONNECTOR_SERVERS_PATH,
    type: connectorServersConfigType,
  });
}

/**
 * Merge a file set back into the connector servers, in the shape that an import takes. Pure but for what the reader reads:
 * only the file `sync/rcs/provisioner.openicf.connectorinfoprovider.json` is asked for. The file has to hold the id
 * `provisioner.openicf.connectorinfoprovider`: another id is refused, so that a file set cannot point a push at another config
 * entity. The keys of the connector servers are not looked at: a file that a person wrote can hold a key to be set.
 * @param {FileSetReader} reader the reader of the file set
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<ConfigEntityExportInterface>} the entity under its id
 * @throws {FrodoError} if the file is not there or cannot be read, a placeholder has no value, the text is not JSON, or the file holds no `_id` that is `provisioner.openicf.connectorinfoprovider`
 */
export async function mergeConnectorServersConfig({
  reader,
  state,
}: {
  reader: FileSetReader;
  state: State;
}): Promise<ConfigEntityExportInterface> {
  return mergeConfigEntity({
    reader,
    path: CONNECTOR_SERVERS_PATH,
    entityId: CONNECTOR_SERVERS_ENTITY_ID,
    state,
  });
}

/**
 * Pull the connector servers: read the config entity `provisioner.openicf.connectorinfoprovider` with `readConfigEntity`, one
 * request, as the tenant has it (no value of the state is put back as a placeholder, which an export would do), and split it.
 * A secret of the entity that may be in the clear is not written: the result holds no file and one finding of the kind
 * `refused` (see {@link splitConnectorServersConfig}), and nothing is thrown or printed, so that no error and no output can
 * carry the value.
 * @param {State} state the state
 * @returns {Promise<PullResult>} the file set and no findings, or no file and the finding that says where a secret may be in the clear
 * @throws {FrodoError} if the entity cannot be read
 */
export async function pullConnectorServersConfig({
  state,
}: {
  state: State;
}): Promise<PullResult> {
  return splitConnectorServersConfig(
    await readConfigEntity({ entityId: CONNECTOR_SERVERS_ENTITY_ID, state })
  );
}

/**
 * Push the connector servers: merge the file `sync/rcs/provisioner.openicf.connectorinfoprovider.json` and import the entity
 * with `importConfigEntities`, one request. The push takes no result callback: the outcome says how it ended.
 * @param {FileSetReader} reader the reader of the file set
 * @param {State} state the state
 * @returns {Promise<PushOutcome[]>} one outcome: the id of the entity, or the path of the file when it could not be used, and the error
 */
export async function pushConnectorServersConfig({
  reader,
  state,
}: {
  reader: FileSetReader;
  state: State;
}): Promise<PushOutcome[]> {
  return pushConfigEntity({
    entityId: CONNECTOR_SERVERS_ENTITY_ID,
    path: CONNECTOR_SERVERS_PATH,
    merge: () => mergeConnectorServersConfig({ reader, state }),
    state,
  });
}

/**
 * The connector servers in the registry of the configuration types. The type is exported inside the config entities of a
 * full export (`idm`), so it has no `export` and no `import` of its own. The order numbers are the place of the type in the
 * Cloud list of the full pull (the 21st) and in the list of static types that the full static pull and push share (the
 * 19th), in tens.
 */
export const connectorServersConfigType: ConfigTypeDescriptor = {
  key: 'connector-servers',
  scope: 'global',
  isStatic: true,
  deployments: ['cloud', 'forgeops'],
  exportOrder: 210,
  importOrder: 190,
  pull: pullConnectorServersConfig,
  push: pushConnectorServersConfig,
  secrets: 'pending',
};

// ── The IDM authentication configuration ────────────────────────────────────────────────────────────────────────────

/** The config entity of the IDM authentication configuration. */
const IDM_AUTHENTICATION_ENTITY_ID = 'authentication';

/** The path of the file of the IDM authentication configuration in a file set. */
const IDM_AUTHENTICATION_PATH = 'idm-authentication-config/authentication.json';

/**
 * Split the IDM authentication configuration into a file set: one file, `idm-authentication-config/authentication.json`, and
 * the folder `idm-authentication-config` owned by the set. Pure: it reads no tenant and no file.
 *
 * A secret of the entity, such as `rsFilter.clientSecret` (the secret of the resource server of the IDM), never goes into
 * the file in the clear
 * (https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0013-secrets-are-never-exported-in-the-clear.md, secrets
 * are never exported in the clear). The whole entity is looked at, at any depth: a member whose name is one of
 * `SECRET_MEMBER_NAMES` (`key`, `secret`, `password`, `token` and the others, in any case, with or without `_` and `-`) has
 * to be absent, `null`, an empty text, a reference to a secret (`&{name}`, a name of letters, digits, dots, hyphens and
 * underscores) or an encrypted value in the shape that IDM writes (`{ "$crypto": { "type": ..., "value": { "data": ... } }
 * }`, `$crypto` the only member, `type` a name and `value` an object of texts and numbers with a `data`), and an encrypted
 * value is not looked into beyond its shape. A reference with a default (`&{name|default}`) is not a reference, because the
 * default is in the clear, with one exception: the text `&{rs.client.secret|password}` as it stands, which every stock
 * deployment of ForgeOps has for the secret of the resource server and which is the word `password` and not a secret. If
 * anything is not as that, there is no file set for the entity: the result holds no file and no owned folder, so that a
 * consumer that removes what a file set owns removes nothing, and one `refused` finding, which holds the id of
 * the entity and names the first place, in the order of the walk, and counts the others, and never a value. A member with
 * one of those names that is not a secret (an object that holds a password policy) is refused as well, because the rule goes
 * by the name and a reference cannot stand in for an object. Nothing else is looked at: every other member name, the content
 * of an encrypted value, and the lists that the connector servers hold (this entity has none).
 * @param {IdObjectSkeletonInterface} entity the config entity `authentication`, as the tenant has it; it is not changed
 * @returns {PullResult} the file set and no findings, or no file and the finding that says where a secret may be in the clear
 */
export function splitIdmAuthenticationConfig(
  entity: IdObjectSkeletonInterface
): PullResult {
  const finding = clearSecretFinding(
    entity,
    IDM_AUTHENTICATION_ENTITY_ID,
    'the IDM authentication configuration',
    false,
    true
  );
  if (finding) {
    return { fileSet: { files: [], ownedFolders: [] }, findings: [finding] };
  }
  return splitSingletonWithFindings({
    id: IDM_AUTHENTICATION_ENTITY_ID,
    object: entity,
    path: IDM_AUTHENTICATION_PATH,
    type: idmAuthenticationConfigType,
  });
}

/**
 * Merge a file set back into the IDM authentication configuration, in the shape that an import takes. Pure but for what the
 * reader reads: only the file `idm-authentication-config/authentication.json` is asked for. The file has to hold the id
 * `authentication`: another id is refused, so that a file set cannot point a push at another config entity.
 * @param {FileSetReader} reader the reader of the file set
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<ConfigEntityExportInterface>} the entity under its id
 * @throws {FrodoError} if the file is not there or cannot be read, a placeholder has no value, the text is not JSON, or the file holds no `_id` that is `authentication`
 */
export async function mergeIdmAuthenticationConfig({
  reader,
  state,
}: {
  reader: FileSetReader;
  state: State;
}): Promise<ConfigEntityExportInterface> {
  return mergeConfigEntity({
    reader,
    path: IDM_AUTHENTICATION_PATH,
    entityId: IDM_AUTHENTICATION_ENTITY_ID,
    state,
  });
}

/**
 * Pull the IDM authentication configuration: read the config entity `authentication` with `readConfigEntity`, one request, as
 * the tenant has it, and split it. A secret of the entity that may be in the clear, such as `rsFilter.clientSecret`, is not
 * written: the result holds no file and one finding of the kind `refused` (see {@link splitIdmAuthenticationConfig}), and
 * nothing is thrown or printed, so that no error and no output can carry the value.
 * @param {State} state the state
 * @returns {Promise<PullResult>} the file set and no findings, or no file and the finding that says where a secret may be in the clear
 * @throws {FrodoError} if the entity cannot be read
 */
export async function pullIdmAuthenticationConfig({
  state,
}: {
  state: State;
}): Promise<PullResult> {
  return splitIdmAuthenticationConfig(
    await readConfigEntity({ entityId: IDM_AUTHENTICATION_ENTITY_ID, state })
  );
}

/**
 * Push the IDM authentication configuration: merge the file `idm-authentication-config/authentication.json` and write the
 * entity with `updateConfigEntity`, one PUT with no query. The write is the update, as this type has always been written, and
 * not the import of the other config entities, which wraps a failure once more and skips a protected entity: the request is the
 * same, the two differences are not wanted here. The push takes no result callback: the outcome says how it ended.
 * @param {FileSetReader} reader the reader of the file set
 * @param {State} state the state
 * @returns {Promise<PushOutcome[]>} one outcome: the id of the entity, or the path of the file when it could not be used, and the error
 */
export async function pushIdmAuthenticationConfig({
  reader,
  state,
}: {
  reader: FileSetReader;
  state: State;
}): Promise<PushOutcome[]> {
  return mergeAndWriteSingleton({
    id: IDM_AUTHENTICATION_ENTITY_ID,
    path: IDM_AUTHENTICATION_PATH,
    merge: () => mergeIdmAuthenticationConfig({ reader, state }),
    write: async (importData) => {
      try {
        return await updateConfigEntity({
          entityId: IDM_AUTHENTICATION_ENTITY_ID,
          entityData: importData.idm[IDM_AUTHENTICATION_ENTITY_ID],
          state,
        });
      } catch (error) {
        // the request that failed holds its headers, which hold the bearer token, and its body, which holds the entity: the
        // outcome keeps a copy of the error without them
        throw withoutRequest(error);
      }
    },
    state,
  });
}

/**
 * The IDM authentication configuration in the registry of the configuration types. The type is exported inside the config
 * entities of a full export (`idm`), so it has no `export` and no `import` of its own. It is offered by ForgeOps only: it is in
 * no list of Cloud, so its two order numbers have no position in a Cloud list. They put the type where the list of static types
 * that the full static pull and push share has it, after the endpoints and before the internal roles (115 and 125), in tens.
 */
export const idmAuthenticationConfigType: ConfigTypeDescriptor = {
  key: 'idm-authentication',
  scope: 'global',
  isStatic: true,
  deployments: ['forgeops'],
  exportOrder: 115,
  importOrder: 125,
  pull: pullIdmAuthenticationConfig,
  push: pushIdmAuthenticationConfig,
  secrets: 'pending',
};

// ── The terms and conditions ────────────────────────────────────────────────────────────────────────────────────────
//
// One config entity, `selfservice.terms`, with the versions of the terms, each with its text in one or more languages. The
// type has one object, in one file, `terms-conditions/terms-conditions.json`; each text is in a file of its own beside it,
// `terms-conditions/<version>/<language>.html`, which the JSON refers to with `{ "file": "<version>/<language>.html" }`. The
// files hold HTML that a person wrote: a pull writes it as it is, with no `${` escaped, a push fills only the names that the
// state holds in it, and the pull is all or nothing, so that the folder is never written with some of the texts.

/** The config entity of the terms and conditions. */
const TERMS_ENTITY_ID = 'selfservice.terms';

/** The folder of the terms and conditions in a file set: the JSON, and the folders of the versions below it. */
const TERMS_FOLDER = 'terms-conditions';

/** The path of the JSON of the terms and conditions in a file set. */
const TERMS_PATH = 'terms-conditions/terms-conditions.json';

/** A reason that the terms and conditions cannot be written, in the words of a finding. It never holds the answer of the tenant. */
class TermsRefusal extends Error {}

/**
 * Make the files of the texts of the terms and conditions and put a reference to each in a copy of the entity. All of them are
 * made, and checked, before anything is returned, so that a name that cannot be a file name refuses the whole entity.
 * @param {IdObjectSkeletonInterface} entity the config entity, as the tenant has it
 * @returns {{ copy: Record<string, unknown>; texts: VirtualFile[] }} the entity with its references, and the files of the texts
 * @throws {TermsRefusal} if the entity cannot be written: it is not an object, `versions` is not a list of objects, a text is not a text, a name cannot be a file name, or two texts would have one file name
 */
function extractTermsTexts(entity: unknown): {
  copy: Record<string, unknown>;
  texts: VirtualFile[];
} {
  if (!isObject(entity)) {
    throw new TermsRefusal('the answer of the tenant is not an object');
  }
  const copy = cloneDeep(entity) as Record<string, unknown>;
  const texts: VirtualFile[] = [];
  const taken = new Set<string>();
  if (copy.versions === undefined) return { copy, texts };
  if (!Array.isArray(copy.versions)) {
    throw new TermsRefusal('versions is not a list');
  }
  copy.versions.forEach((version: unknown, index: number) => {
    if (!isObject(version)) {
      throw new TermsRefusal(
        `the version number ${index + 1} is not an object`
      );
    }
    const translations = version.termsTranslations;
    if (translations === undefined) return;
    if (!isObject(translations)) {
      throw new TermsRefusal(
        `the texts of the version number ${index + 1} are not an object`
      );
    }
    const languages = Object.keys(translations);
    if (languages.length === 0) return;
    if (typeof version.version !== 'string' || version.version === '') {
      throw new TermsRefusal(
        `the version number ${index + 1} has no name that is a text`
      );
    }
    const stem = ((): string => {
      try {
        return nameInStem(version.version as string);
      } catch {
        throw new TermsRefusal(
          `the version ${shownName(version.version as string)} is not a name that a file can have`
        );
      }
    })();
    for (const language of languages) {
      const text = translations[language];
      if (typeof text !== 'string') {
        throw new TermsRefusal(
          `the text in ${shownName(language)} of the version ${shownName(version.version as string)} is not a text`
        );
      }
      const name = ((): string => {
        try {
          return nameInFolder(language);
        } catch {
          throw new TermsRefusal(
            `the language ${shownName(language)} is not a name that a file can have`
          );
        }
      })();
      const reference = `${stem}/${name}.html`;
      const path = `${TERMS_FOLDER}/${reference}`;
      const same = sameOnAnyFileSystem(path);
      if (taken.has(same)) {
        throw new TermsRefusal(
          `the text in ${shownName(language)} of the version ${shownName(version.version as string)} would have the file name of another text`
        );
      }
      taken.add(same);
      texts.push({ path, content: withTrailingNewline(text) });
      translations[language] = { file: reference };
    }
  });
  return { copy, texts };
}

/**
 * Split the terms and conditions into a file set: the JSON of the entity, `terms-conditions/terms-conditions.json`, in which
 * each text is a reference, `{ "file": "<version>/<language>.html" }`, and one file for each text,
 * `terms-conditions/<version>/<language>.html`, which holds the text as it is, with a newline at the end (added when the text has
 * none). The folder `terms-conditions` is owned by the set. The JSON keeps no `_rev` and no modified property, writes the keys
 * in order and escapes every `${`; the texts are not touched. A version is named by `nameInStem` and a language by
 * `nameInFolder`, and a name that does not fit in a file name is shortened and ends with a checksum. Pure: it reads no tenant
 * and no file.
 *
 * The split is all or nothing: a name that cannot be a file name (`..`, a version that is not a text), a text that is not a
 * text, two texts that would have one file name (also on a file system that ignores case or Unicode form), or an answer that is
 * not an object give no file and no owned folder, so that a consumer that removes what a file set owns removes nothing, and
 * one `refused` finding that holds the id of the entity and says what is wrong, naming a version or a language by
 * its name, escaped and cut.
 * @param {IdObjectSkeletonInterface} entity the config entity `selfservice.terms`, as the tenant has it; it is not changed
 * @returns {PullResult} the file set and no findings, or no file and the finding that says why
 */
export function splitTermsAndConditionsConfig(
  entity: IdObjectSkeletonInterface
): PullResult {
  const refused = (message: string): PullResult => ({
    fileSet: { files: [], ownedFolders: [] },
    findings: [
      {
        kind: 'refused',
        id: TERMS_ENTITY_ID,
        message: `No file was written for the terms and conditions: ${message}.`,
      },
    ],
  });
  let extracted: ReturnType<typeof extractTermsTexts>;
  let terms: VirtualFile;
  const told: PullFinding[] = [];
  try {
    extracted = extractTermsTexts(entity);
    assertSecretsStayInObject({
      type: termsAndConditionsConfigType,
      before: entity,
      after: extracted.copy,
      texts: extracted.texts.map(({ content }) => content),
    });
    terms = fileOfObject({
      path: TERMS_PATH,
      object: extracted.copy,
      keepRev: false,
      keepModifiedProperties: false,
      type: termsAndConditionsConfigType,
      name: '',
      tell: (message) =>
        told.push({ kind: 'notice', id: TERMS_ENTITY_ID, message }),
    });
  } catch (error) {
    if (error instanceof TermsRefusal) return refused(error.message);
    if (error instanceof SecretRefusal) {
      return {
        fileSet: { files: [], ownedFolders: [] },
        findings: [
          { kind: 'refused', id: TERMS_ENTITY_ID, message: error.message },
        ],
      };
    }
    throw error;
  }
  try {
    return {
      fileSet: buildFileSet({
        files: [terms, ...extracted.texts],
        ownedFolders: [TERMS_FOLDER],
      }),
      findings: told,
    };
  } catch {
    // the builder of a file set refuses a path that a file system could not hold apart from another, or a file that is also a
    // folder (a version that is called like the JSON): nothing of the answer is in the message
    return refused(
      'the names of the versions and languages do not make distinct files in the folder'
    );
  }
}

/**
 * The text of one translation, as a push takes it: a text is the text, and a reference, an object that holds a `file` that is a
 * path below the folder `terms-conditions`, is the content of that file as it is. Anything else cannot be used.
 *
 * A reference is never made by a placeholder. The JSON was filled before this runs, so a `file` of `${TOKEN}` holds the value
 * of the name by now, and a path or a message made of it would carry a value of the state, or of the environment of the process,
 * into a request of the reader and into an error. A pull writes every `${` escaped (`\\${` in the text of the file), so the
 * reference that a pull wrote is the same after the fill as it is in the file, but for that escape, which the fill takes off. Any
 * other difference between the reference as the file writes it and the reference after the fill means that a placeholder acted
 * on it, however it was written, and the reference is refused: a `${` that stands bare in it, but also a backslash or a `$` that
 * the file writes as a JSON escape (`\u005c`, `\u0024`), which the text of the file does not show to the fill as it shows it to a
 * person who parses it, and a name of a text that the fill turned into another one. The check is made on the text of the file as
 * the reader gave it, before the fill. No message holds the reference or the path it names: they name the text by the version
 * and the language, which are written as they stand in the file, never as the fill made them.
 * @param {FileSetReader} reader the reader of the file set
 * @param {unknown} translation what the JSON holds for the translation, with its placeholders filled
 * @param {unknown} unfilled what the file holds for the same translation, before the placeholders were filled
 * @param {string} where the words that name the text in a message: its language and its version
 * @param {State} state the state the push runs with: the check of the ESVs is told which placeholders the text of a file wrote
 * @returns {Promise<string>} the text
 * @throws {FrodoError} if the translation is neither a text nor a reference, the reference holds a placeholder or leaves the folder, the file cannot be read or is not there
 */
async function textOfTranslation(
  reader: FileSetReader,
  translation: unknown,
  unfilled: unknown,
  where: string,
  state: State
): Promise<string> {
  if (typeof translation === 'string') return translation;
  if (!isObject(translation) || typeof translation.file !== 'string') {
    throw new FrodoError(
      `${where} is neither a text nor a reference to a file.`
    );
  }
  const written = isObject(unfilled) ? unfilled.file : undefined;
  if (typeof written !== 'string') {
    throw new FrodoError(
      `${where} does not hold a reference to a file until its placeholders are filled, and a reference is never made by a placeholder.`
    );
  }
  if (/(?<!\\)\$\{/.test(written)) {
    throw new FrodoError(
      `${where} refers to a file by a name that holds a placeholder, and a reference never does: a pull writes every \`\${\` escaped.`
    );
  }
  // what the fill may do to a reference is to take the escape off a `\\${` that a pull wrote, and nothing else: a reference that is
  // not that text any more was acted on by a placeholder that the check above does not see in the parsed text of the file
  if (translation.file !== written.replaceAll('\\${', '${')) {
    throw new FrodoError(
      `${where} refers to a file by a name that the placeholders changed, and a reference is never made by a placeholder.`
    );
  }
  let path: string;
  try {
    path = referencedFilePath(TERMS_FOLDER, translation.file);
  } catch {
    // the error of the check says which reference it refused: the message does not, and it is not the cause
    throw new FrodoError(
      `${where} refers to a file that is not inside the folder ${TERMS_FOLDER}.`
    );
  }
  let content: string | undefined;
  try {
    content = await reader.readFile(path);
  } catch (error) {
    // the error of a reader on a remote store holds its request, with its headers (a bearer token) and its body
    throw new FrodoError(
      `Error reading the file of ${where}`,
      withoutRequest(error)
    );
  }
  if (content === undefined) {
    throw new FrodoError(`The file of ${where} does not exist.`);
  }
  if (typeof content !== 'string') {
    throw new FrodoError(
      `The reader did not return text for the file of ${where}.`
    );
  }
  noteEsvNamesWrittenInFile({ text: content, state });
  return fillNamesHeld(content, state);
}

/**
 * Merge a file set back into the terms and conditions, in the shape that an import takes. Pure but for what the reader reads:
 * the file `terms-conditions/terms-conditions.json`, and each file that a text refers to. The file has to hold the id
 * `selfservice.terms`: another id is refused, so that a file set cannot point a push at another config entity. The placeholders
 * of the JSON are filled, and so are those of the files of the texts, for the names that the state holds (see
 * `fillNamesHeld`). A reference that leaves the folder `terms-conditions` or holds a placeholder is refused, and a text that is
 * a text in the JSON is taken as it is once the JSON is filled.
 * @param {FileSetReader} reader the reader of the file set
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<ConfigEntityExportInterface>} the entity under its id, with the text of every translation
 * @throws {FrodoError} if the JSON is not there or cannot be read, a placeholder has no value, the text is not JSON, the id is not `selfservice.terms`, versions or translations have the wrong shape, or a text cannot be used
 */
export async function mergeTermsAndConditionsConfig({
  reader,
  state,
}: {
  reader: FileSetReader;
  state: State;
}): Promise<ConfigEntityExportInterface> {
  // the text of the JSON as the reader gave it, kept for the references: they are checked before the placeholders are filled
  let given: unknown;
  const watching: FileSetReader = {
    listDirectory: (path) => reader.listDirectory(path),
    async readFile(path) {
      const content = await reader.readFile(path);
      if (path === TERMS_PATH) given = content;
      return content;
    },
  };
  const entity = (await mergeSingleton({
    reader: watching,
    path: TERMS_PATH,
    id: TERMS_ENTITY_ID,
    state,
  })) as Record<string, unknown>;
  const unfilledVersions = (): unknown[] => {
    // a placeholder without quotes is `null` here, so a reference that it made is not one that the file wrote; a file that is
    // one placeholder as a whole writes no version at all
    const unfilled = parseAsWritten(given as string);
    return isObject(unfilled) && Array.isArray(unfilled.versions)
      ? unfilled.versions
      : [];
  };
  if (Array.isArray(entity.versions)) {
    for (const [at, version] of entity.versions.entries()) {
      if (!isObject(version) || !isObject(version.termsTranslations)) {
        throw new FrodoError(
          `Version number ${at + 1} must hold an object of terms translations.`
        );
      }
      const translations = version.termsTranslations;
      const languages = Object.keys(translations);
      // a text that is a text needs nothing of the file as it was written; any other value is a reference, or an error that names it
      if (
        languages.every(
          (language) => typeof translations[language] === 'string'
        )
      ) {
        continue;
      }
      const before = unfilledVersions()[at];
      const writtenTranslations =
        isObject(before) && isObject(before.termsTranslations)
          ? before.termsTranslations
          : {};
      const written = Object.keys(writtenTranslations);
      // the names in a message are the ones that the file holds, never what a placeholder in them was filled with
      const versionWords =
        isObject(before) && typeof before.version === 'string'
          ? shownName(before.version)
          : `number ${at + 1}`;
      // the texts are paired with what the file wrote by their place, and a name that a placeholder changed is not the name that the file
      // wrote, so it is refused; a number as a name (`8080`) goes first in an object, so a placeholder that makes one moves the others
      if (
        written.length !== languages.length ||
        languages.some(
          (language, place) =>
            language !== written[place].replaceAll('\\${', '${')
        )
      ) {
        throw new FrodoError(
          `The texts of the version ${versionWords} are not the same after the placeholders are filled, so their references cannot be checked.`
        );
      }
      for (const [place, language] of languages.entries()) {
        translations[language] = await textOfTranslation(
          reader,
          translations[language],
          writtenTranslations[written[place]],
          `the text ${shownName(written[place])} of the version ${versionWords}`,
          state
        );
      }
    }
  } else {
    throw new FrodoError(
      'The terms and conditions file must hold a list of versions.'
    );
  }
  return { idm: { [TERMS_ENTITY_ID]: entity as IdObjectSkeletonInterface } };
}

/**
 * Pull the terms and conditions: read the config entity `selfservice.terms` with `readConfigEntity`, one request, as the tenant
 * has it (no value of the state is put back as a placeholder, which an export would do), and split it. A name that cannot be a
 * file name makes the pull give no file and one finding (see {@link splitTermsAndConditionsConfig}).
 * @param {State} state the state
 * @returns {Promise<PullResult>} the file set and no findings, or no file and the finding that says why
 * @throws {FrodoError} if the entity cannot be read
 */
export async function pullTermsAndConditionsConfig({
  state,
}: {
  state: State;
}): Promise<PullResult> {
  return splitTermsAndConditionsConfig(
    await readConfigEntity({ entityId: TERMS_ENTITY_ID, state })
  );
}

/**
 * Push the terms and conditions: merge the JSON and the files of the texts, and import the entity with `importConfigEntities`,
 * one request. The push takes no result callback: the outcome says how it ended.
 * @param {FileSetReader} reader the reader of the file set
 * @param {State} state the state
 * @returns {Promise<PushOutcome[]>} one outcome: the id of the entity, or the path of the file when the files could not be used, and the error
 */
export async function pushTermsAndConditionsConfig({
  reader,
  state,
}: {
  reader: FileSetReader;
  state: State;
}): Promise<PushOutcome[]> {
  return pushConfigEntity({
    entityId: TERMS_ENTITY_ID,
    path: TERMS_PATH,
    merge: () => mergeTermsAndConditionsConfig({ reader, state }),
    state,
  });
}

/**
 * The terms and conditions in the registry of the configuration types. The type is exported inside the config entities of a
 * full export (`idm`), so it has no `export` and no `import` of its own. The order numbers are the place of the type in the
 * Cloud list of the full pull (the 28th) and in the list of static types that the full static pull and push share (the 21st),
 * in tens.
 */
export const termsAndConditionsConfigType: ConfigTypeDescriptor = {
  key: 'terms-and-conditions',
  scope: 'global',
  isStatic: true,
  deployments: ['cloud', 'forgeops'],
  exportOrder: 280,
  importOrder: 210,
  pull: pullTermsAndConditionsConfig,
  push: pushTermsAndConditionsConfig,
  secrets: 'none',
};

// ── The organization privileges ─────────────────────────────────────────────────────────────────────────────────────
//
// The config entities that hold what the owners and the administrators of an organization may do: `privilegeAssignments`, which
// is global, and one for each realm that can have one, `<realm>OrgPrivileges` (`privileges` for the root realm of a deployment
// that is not Cloud, whose root realm has none). A type with a list of objects in one folder, whose ids are three shapes of name,
// so the id check that the engine makes (one name) is followed by the one of this type (`isOrgPrivilegesId`), which keeps a push
// from writing any other config entity of the tenant. The files of the realms keep `_rev`, the file of the assignments never has
// one: the engine's `keepRev` is a function of the id for it.

/** The id of the config entity that holds the privilege assignments, which are global. */
const PRIVILEGE_ASSIGNMENTS_ID = 'privilegeAssignments';

/** The id of the config entity of the organization privileges of the root realm of a deployment that is not Cloud. */
const ROOT_ORG_PRIVILEGES_ID = 'privileges';

/** What the id of the config entity of any other realm ends with, behind the name of the realm: `alphaOrgPrivileges`. */
const ORG_PRIVILEGES_SUFFIX = 'OrgPrivileges';

/**
 * The organization privileges in the registry of the configuration types. The type is exported inside the config entities of a
 * full export (`idm`), so it has no `export` and no `import` of its own. It is static and has one config entity for each realm,
 * and a global one. The order numbers are the place of the type in the Cloud list of the full pull (the 17th) and in the list of
 * static types that the full static pull and push share (the 16th), in tens.
 */
export const orgPrivilegesConfigType: ConfigTypeDescriptor = {
  key: 'org-privileges',
  scope: 'realm',
  isStatic: true,
  deployments: ['cloud', 'forgeops'],
  exportOrder: 170,
  importOrder: 160,
  pull: pullOrgPrivilegesConfig,
  push: pushOrgPrivilegesConfig,
  secrets: 'none',
};

/**
 * What the list functions of the engine need to know about the organization privileges: the folder, what an id looks like (one
 * name, which the check of this type narrows), and the type. The names of the files are the engine's default.
 */
const ORG_PRIVILEGES_SPEC: ListSpec = {
  folder: 'org-privileges',
  idPrefix: '',
  type: orgPrivilegesConfigType,
  // an entity has no name of its own, so its `_id` is its name
  selection: {
    noun: 'organization privileges configuration',
    nameOf: (object) => ownMemberOf(object, '_id'),
    leavesUnreadable: true,
    refusesEveryDuplicate: true,
  },
};

/**
 * The id of the config entity of the organization privileges of a realm.
 * @param {string} realm the name of the realm; `/` for the root realm
 * @returns {string} `privileges` for the root realm, `<realm>OrgPrivileges` for any other
 */
function orgPrivilegesIdOf(realm: string): string {
  return realm === '/'
    ? ROOT_ORG_PRIVILEGES_ID
    : `${realm}${ORG_PRIVILEGES_SUFFIX}`;
}

/**
 * Whether an id is the id of a config entity of this type: the privilege assignments, the privileges of the root realm, or a name
 * that ends in `OrgPrivileges` with the name of a realm in front of it. It does not say whether the id is one name: the engine
 * checks that.
 * @param {string} id the id
 * @returns {boolean} true for an id of this type
 */
function isOrgPrivilegesId(id: string): boolean {
  return (
    id === PRIVILEGE_ASSIGNMENTS_ID ||
    id === ROOT_ORG_PRIVILEGES_ID ||
    (id.length > ORG_PRIVILEGES_SUFFIX.length &&
      id.endsWith(ORG_PRIVILEGES_SUFFIX))
  );
}

/**
 * Split the organization privileges into a file set: one file for each config entity, `org-privileges/<name>.json`, and the
 * folder `org-privileges` owned by the set, also when there is none. A file keeps `_rev` (the privilege assignments have none
 * to keep) and leaves out the modified properties. Pure: it reads no tenant and no file. What could not be written is a finding
 * and not thrown: an entry that is not an object that holds an id that is a text, an entry whose id is not the id of an
 * organization privileges entity (a notice, `not-of-type`), an id that is not one name or holds `${`, and an entity whose file
 * name another one has (the id that sorts first keeps it).
 * @param {unknown[]} entities what the tenant answered, one entry for each config entity; they are not changed
 * @returns {PullResult} the file set, and the findings
 */
export function splitOrgPrivilegesConfig(entities: unknown[]): PullResult {
  return splitOrgPrivileges(entities);
}

/**
 * {@link splitOrgPrivilegesConfig}, which keeps what is about the selected entities only when a selection is given (see
 * `splitList`).
 * @param {unknown[]} entities what the tenant answered
 * @param {ObjectSelector} select Optional. A selection, as `checkSelector` of `FileSetEngine.ts` made it
 * @returns {PullResult} the file set, and the findings
 */
function splitOrgPrivileges(
  entities: unknown[],
  select?: ObjectSelector
): PullResult {
  const ofType: unknown[] = [];
  const foreign: PullFinding[] = [];
  for (const entity of entities) {
    const id =
      typeof entity === 'object' && entity !== null
        ? (entity as { _id?: unknown })._id
        : undefined;
    if (typeof id === 'string' && id !== '' && !isOrgPrivilegesId(id)) {
      if (select === undefined || isSelected(select, { id, name: id })) {
        foreign.push({
          kind: 'not-of-type',
          id,
          message:
            'its id is not the id of an organization privileges configuration',
          ...(select === undefined ? {} : { name: id }),
        });
      }
    } else {
      ofType.push(entity);
    }
  }
  const result = splitList({
    ...ORG_PRIVILEGES_SPEC,
    objects: ofType,
    keepRev: (id) => id !== PRIVILEGE_ASSIGNMENTS_ID,
    keepModifiedProperties: false,
    select,
  });
  foreign.sort((a, b) => compareOrdinal(a.id as string, b.id as string));
  return {
    fileSet: result.fileSet,
    findings: [...result.findings, ...foreign],
  };
}

/**
 * Merge a file set back into the organization privileges. Pure but for what the reader reads: the `.json` files of the folder
 * `org-privileges` are read, in the order of their paths, and nothing else is listed or read. The id of an entity is the `_id`
 * that its file holds, never the name of the file, and it has to be an id of this type: `privileges`, the entity of the root
 * realm, is one only when the deployment is not Cloud, whose root realm has none (a pull never reads it there). A file that cannot be used is a result of
 * its own with its path for an id and the error, which never holds the id that the file holds: the reader cannot read it, it is
 * not JSON, a placeholder has no value, it holds no `_id` that is a text, the id is not one name, holds `${` or is not the id of an
 * organization privileges entity (or it is `privileges` and the deployment is Cloud), or an earlier file holds the same id.
 * @param {FileSetReader} options.reader the reader of the file set
 * @param {ObjectSelector} options.select Optional. A selection, as `checkSelector` of `FileSetEngine.ts` made it: only the files of the selected entities are used (see `mergeList`). Default: none, every file
 * @param {State} options.state the state, which holds the values of the placeholders
 * @returns {Promise<ListRead[]>} one result for each file, in the order of the paths
 * @throws {FrodoError} if the reader cannot list the folder
 */
export async function mergeOrgPrivilegesConfig(options: {
  reader: FileSetReader;
  select?: ObjectSelector;
  state: State;
}): Promise<ListRead[]> {
  const { reader, state } = options;
  // a selection counts only when the options hold it themselves: a changed `Object.prototype` is none
  const select = selectionOf(options) as ObjectSelector | undefined;
  // the root realm of a Cloud deployment has no organization privileges, and a pull never reads `privileges` there
  const cloud =
    state.getDeploymentType() === Constants.CLOUD_DEPLOYMENT_TYPE_KEY;
  const refused = (read: ListRead, message: string): ListRead => ({
    id: read.path,
    path: read.path,
    error: new FrodoError(`The file ${read.path} ${message}`),
    // under a selection every file that holds an object holds a selected one
    ...(select === undefined ? {} : { selected: true }),
  });
  return (
    await mergeList({ ...ORG_PRIVILEGES_SPEC, reader, select, state })
  ).map((read) => {
    if (read.error) return read;
    if (!isOrgPrivilegesId(read.id)) {
      return refused(
        read,
        `does not hold the id of an organization privileges configuration: it is not ${PRIVILEGE_ASSIGNMENTS_ID}, ${ROOT_ORG_PRIVILEGES_ID} or a name that ends in ${ORG_PRIVILEGES_SUFFIX}.`
      );
    }
    return cloud && read.id === ROOT_ORG_PRIVILEGES_ID
      ? refused(
          read,
          'holds the id of the organization privileges of the root realm, which a Cloud deployment does not have.'
        )
      : read;
  });
}

/**
 * Pull the organization privileges: read the list of realms (unless one realm was asked for), then the config entity of the
 * privilege assignments and the one of each realm with `readConfigEntity`, one request for each, in that order, and split them.
 * The root realm of a Cloud deployment is left out. A realm that has no entity is a notice when no realm was asked for, and a
 * failure when one was (what was asked for has to exist); the privilege assignments have to exist. An entity that cannot be read
 * is the finding of its id, and the others are still read; a list of realms that cannot be read gives one finding and nothing is
 * read. An answer whose `_id` is not the id that was asked for (the valid `_id` of another entity as well, and the empty text) is
 * the finding `unreadable` of the id that was asked for, and is written as no file. An answer that is not an object that holds
 * an `_id` that is a text (an empty object, a list, a text, null, an `_id` that is a number) is an `unreadable` finding too, which
 * names no id, because the answer holds none. The pull gives no `not-of-type` finding, which only `splitOrgPrivilegesConfig`
 * gives for an entry that it is handed: every id that the pull asks for is an id of the type. A pull that was narrowed to one
 * realm owns no folder: it cannot say what the tenant no longer has. Neither does a pull that has a finding but a notice (a
 * notice that an entity does not exist is the only one that does not change it): an entity that could not be read, one that the
 * tenant answered with another configuration or with something that cannot be written, a realm that the tenant lists and that
 * is not a name for a request or a file, so that its entity was not read. The set lacks the file of that entity, and a caller
 * that cleans an owned folder would remove the file that it holds.
 * @param {string} options.realm Optional. The one realm to pull; none, or the default key, means every realm
 * @param {ObjectSelector} options.select Optional. The entities to put into the file set (see the facade method); all of them when it is left out. It counts only when the options hold it themselves
 * @param {State} options.state the state
 * @returns {Promise<PullResult>} the file set, and the findings
 */
export async function pullOrgPrivilegesConfig(options: {
  realm?: string;
  select?: ObjectSelector;
  state: State;
}): Promise<PullResult> {
  const { realm, state } = options;
  // the selection is checked first: one that is refused is the whole answer
  const { selector, refused } = selectionOfPull(options);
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
  let realms: string[];
  try {
    realms = await realmsToVisit({
      realm,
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
  // what was asked for has to exist; a realm that the tenant lists just may have no configuration
  const asked = realm !== undefined && realm !== Constants.DEFAULT_REALM_KEY;
  const entities: unknown[] = [];
  const findings: PullFinding[] = [];
  const ids = [PRIVILEGE_ASSIGNMENTS_ID];
  for (const name of realms) {
    const why = subRealmRefusal(name, 'organization privileges', state);
    if (why !== undefined) {
      findings.push({
        kind: asked ? 'refused' : 'notice',
        id: name,
        message: why,
      });
      continue;
    }
    // the id is made from the name of a realm: a name that is not a name of a realm reaches no request
    if (realmFolderIfName(name) === undefined) {
      findings.push({
        kind: 'refused',
        id: name,
        message: noFolderWords(name),
      });
    } else {
      ids.push(orgPrivilegesIdOf(name));
    }
  }
  for (const id of ids) {
    // and the id has to be one name, as for every list
    const refusal = refusalOfListId(id, ORG_PRIVILEGES_SPEC.idPrefix);
    if (refusal) {
      findings.push(refusal);
      continue;
    }
    try {
      const entity = await readConfigEntity({ entityId: id, state });
      const answered =
        typeof entity === 'object' && entity !== null
          ? (entity as { _id?: unknown })._id
          : undefined;
      // the answer for an id is that entity or nothing: another `_id`, even the valid one of another entity, is not what was asked
      // for, and is not written under the file of the entity that was asked for or of the other one
      if (typeof answered === 'string' && answered !== id) {
        findings.push({
          kind: 'unreadable',
          id,
          message:
            'the tenant answered with another configuration than the one that was asked for',
        });
      } else {
        entities.push(entity);
      }
    } catch (error) {
      findings.push(
        isNotFoundError(error) && id !== PRIVILEGE_ASSIGNMENTS_ID && !asked
          ? { kind: 'notice', id, message: 'it does not exist' }
          : {
              kind: 'unreadable',
              id,
              message: `it could not be read${statusWords(error)}`,
            }
      );
    }
  }
  const split = splitOrgPrivileges(entities, selector);
  // a pull that was narrowed to one realm, or in which an entity did not become its file, cannot say what the tenant no longer has:
  // the set lacks that file, and a caller that cleans an owned folder would remove the file that it holds. Every finding but a
  // notice is such an entity: one that could not be read, one for which the tenant answered with another configuration, or with
  // something that cannot be written (no text `_id`), a realm that the tenant lists and that is no name for a request or for a
  // file (its entity was not read), and an id that is not one name. An entity that the tenant does not have is a notice: no file
  // of it is expected.
  const complete =
    !asked &&
    [...findings, ...split.findings].every(({ kind }) => kind === 'notice');
  const result = {
    fileSet: complete
      ? split.fileSet
      : buildFileSet({ files: split.fileSet.files, ownedFolders: [] }),
    findings: [...findings, ...split.findings],
  };
  if (selector === undefined) return result;
  // the findings about the list of realms are kept; those about an entity are kept when the entity is selected
  const ofEntity = (finding: PullFinding): boolean =>
    finding.id !== 'realms' && ids.includes(finding.id as string);
  const about = findings
    .filter(
      (finding) =>
        !ofEntity(finding) ||
        isSelected(selector, { id: finding.id, name: finding.id })
    )
    .map((finding) =>
      ofEntity(finding) ? { ...finding, name: finding.id } : finding
    );
  // an entity that could not be read is not one that does not exist: its finding says what happened
  const unread = about
    .filter((finding) => ofEntity(finding) && finding.kind !== 'notice')
    .map((finding) => ({ _id: finding.id }));
  return narrowedToSelection(
    { ...result, findings: [...about, ...split.findings] },
    selector,
    ORG_PRIVILEGES_SPEC.selection as SelectionRules,
    [...entities, ...unread]
  );
}

/**
 * Push the organization privileges: merge the files of the folder `org-privileges` and import each entity with
 * `importConfigEntities`, one request for each, in the order of the ids. A file whose id is not the id of an organization
 * privileges entity fails with no request. The tenant is not asked for its realms. A file that cannot be used, and an entity
 * that the tenant refuses, are the error of their outcome, and the other entities are pushed. The push takes no result callback:
 * the outcomes say how it ended.
 * @param {FileSetReader} options.reader the reader of the file set
 * @param {ObjectSelector} options.select Optional. The entities to push (see the facade method); every file when it is left out. It counts only when the options hold it themselves
 * @param {State} options.state the state
 * @returns {Promise<PushOutcome[]>} one outcome for each file, in the order of the ids: the id of the entity, or the path of the file when it could not be used, and the error
 * @throws {FrodoError} if the reader cannot list the folder, or the selection is refused
 */
export async function pushOrgPrivilegesConfig(options: {
  reader: FileSetReader;
  select?: ObjectSelector;
  state: State;
}): Promise<PushOutcome[]> {
  // the names that files wrote are those of this push
  resetEsvNamesWrittenInFiles(options.state);
  const { reader, state } = options;
  const select = selectionOfPush(options);
  let reads = await mergeOrgPrivilegesConfig({ reader, select, state });
  let missing: PushOutcome | undefined;
  if (select !== undefined) {
    ({ reads, missing } = settleListSelection(
      reads,
      select,
      ORG_PRIVILEGES_SPEC.selection as SelectionRules,
      ORG_PRIVILEGES_SPEC.folder,
      'file'
    ));
  }
  reads.sort((a, b) => compareOrdinal(a.id, b.id));
  const outcomes = withLeftAlone(
    reads,
    await runPerObject({
      objects: readsToUse(reads),
      work: async ({ object }) => {
        if (object.error) throw object.error;
        try {
          await assertEsvPlaceholdersInDataBeforeWrite({
            data: object.object,
            fromFiles: true,
            state,
          });
          return await importOneConfigEntity({
            importData: {
              idm: {
                [object.id]: object.object as IdObjectSkeletonInterface,
              },
            },
            state,
          });
        } catch (error) {
          // the request that failed holds its headers, which hold the bearer token, and its body, which holds the entity: the
          // outcome keeps a copy of the error without them, as the push of every other file-set type that is new here does
          throw withoutRequest(error);
        }
      },
    })
  );
  return missing === undefined ? outcomes : [...outcomes, missing];
}

// ── The password policy ─────────────────────────────────────────────────────────────────────────────────────────────
//
// The config entity that holds the validators that a password has to pass in a realm and how it is stored: `fieldPolicy/<realm>_user`
// for each realm of a Cloud deployment (the root realm has none), `fieldPolicy/user` for the root realm of any other deployment.
// A type with one object in every realm, so it is split, merged, pulled and pushed by the functions of the engine for such types
// (`RealmSingletonEngine.ts`); this module says what is its own: the id of the entity, the path of its file, and the wrapper
// `{ "idm": { "<id>": ... } }` that a push also accepts. The files keep `_rev`.

/** The part of the id of the config entity of a password policy that comes before the name of the realm. */
const PASSWORD_POLICY_ID_PREFIX = 'fieldPolicy/';

/** What the entity of a realm is called, behind the realm: `alpha_user`; the root realm has `user`. */
const PASSWORD_POLICY_OBJECT = 'user';

/** What the name of the file of the password policy ends with, behind the name of its entity. */
const PASSWORD_POLICY_FILE_SUFFIX = '-password-policy';

/**
 * The password policy in the registry of the configuration types. The type is exported inside the config entities of a full
 * export (`idm`), so it has no `export` and no `import` of its own. It is static and has one config entity for each realm. The
 * order numbers are the place of the type in the Cloud list of the full pull (the 18th) and in the list of static types that the
 * full static pull and push share (the 17th), in tens.
 */
export const passwordPolicyConfigType: ConfigTypeDescriptor = {
  key: 'password-policy',
  scope: 'realm',
  isStatic: true,
  deployments: ['cloud', 'forgeops'],
  exportOrder: 180,
  importOrder: 170,
  pull: pullPasswordPolicyConfig,
  push: pushPasswordPolicyConfig,
  secrets: 'none',
};

/**
 * The id of the config entity of the password policy of a realm.
 * @param {string} realm the name of the realm; `/` for the root realm
 * @returns {string} `fieldPolicy/user` for the root realm, `fieldPolicy/<realm>_user` for any other
 */
function passwordPolicyIdOf(realm: string): string {
  return realm === '/'
    ? `${PASSWORD_POLICY_ID_PREFIX}${PASSWORD_POLICY_OBJECT}`
    : `${PASSWORD_POLICY_ID_PREFIX}${realm}_${PASSWORD_POLICY_OBJECT}`;
}

/**
 * The entity of a password policy, out of the wrapper that a file can hold it in: `{ "idm": { "<id>": { ... } } }` with the id of the
 * realm as the only member of `idm` (what else the wrapper holds is left alone). A file that holds an `_id` of its own is the entity
 * itself. Anything else is given back as it is, and the check of the id refuses it.
 * @param {Record<string, unknown>} data the data of the file
 * @param {string} id the id of the entity of the realm
 * @returns {Record<string, unknown>} the entity, or the data as it was
 */
function unwrapPasswordPolicy({
  data,
  id,
}: {
  data: Record<string, unknown>;
  id: string;
}): Record<string, unknown> {
  if ('_id' in data) return data;
  const { idm } = data;
  if (typeof idm === 'object' && idm !== null) {
    const members = Object.keys(idm);
    if (members.length === 1 && members[0] === id) {
      // what the member is, is for the check of the id to say; the one that is taken is the only member that there is
      const [only] = members;
      return (idm as Record<string, Record<string, unknown>>)[only];
    }
  }
  return data;
}

/**
 * What the functions of the engine for a type with one object in every realm need to know about the password policy: where the
 * file of a realm is (`realms/<realm folder>/password-policy/<name>.json`, where the name is `<realm>_user-password-policy`, and
 * `user-password-policy` for the root realm, made safe for a file name), the id of the entity, that the files keep `_rev`, and
 * that the set owns the folder of each realm that it holds a file for.
 */
const PASSWORD_POLICY_SPEC: RealmSingletonSpec = {
  type: passwordPolicyConfigType,
  pathOf: (realmFolder) =>
    `realms/${realmFolder}/password-policy/${nameInFolder(
      `${realmFolder === 'root' ? PASSWORD_POLICY_OBJECT : `${realmFolder}_${PASSWORD_POLICY_OBJECT}`}${PASSWORD_POLICY_FILE_SUFFIX}`
    )}.json`,
  idOf: passwordPolicyIdOf,
  unsupported: (realm, state) =>
    subRealmRefusal(realm, 'password policies', state),
  keepRev: true,
  ownsFolder: true,
  unwrap: unwrapPasswordPolicy,
};

/**
 * Split the password policy of each realm into a file set: one file for each realm, `realms/<realm folder>/password-policy/<name>.json`,
 * and the folder of that realm owned by the set. A file keeps `_rev` and leaves out the modified properties. Pure: it reads no
 * tenant and no file. What could not be written is a finding and not thrown: a realm that is not a name (`refused`), an entity that
 * is not an object (`unreadable`) or whose `_id` is not the id of the entity of the realm (`refused`), and a realm whose file name
 * another realm has on a file system that ignores case (`collision`). The root realm of a Cloud deployment is not looked at
 * specially here: the pull never asks for it.
 * @param {Record<string, unknown>} policies what the tenant answered, by realm (`/` for the root realm); they are not changed
 * @returns {PullResult} the file set, and the findings
 */
export function splitPasswordPolicyConfig({
  policies,
}: {
  policies: Record<string, unknown>;
}): PullResult {
  return splitRealmSingletons({
    answers: Object.entries(policies).map(([realm, object]) => ({
      realm,
      read: { object },
    })),
    spec: PASSWORD_POLICY_SPEC,
  });
}

/**
 * Merge a file set back into the password policy of each realm. Pure but for what the reader reads: the file of each realm is read
 * (only that file), placeholders filled, and the entity taken out of its wrapper if it has one. The id of the entity is the `_id`
 * that the file holds, and it has to be the id that the realm gives. A realm whose file cannot be used has its path and an error that
 * never holds the id that the file holds; a realm without a file is `missing`.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} realm Optional. The one realm to read; none, or the default key, means every realm folder of the file set
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<RealmSingletonFile[]>} one result for each realm that was visited, in the order of the realm folders
 * @throws {FrodoError} if the reader cannot list the folder `realms`
 */
export async function mergePasswordPolicyConfig({
  reader,
  realm,
  state,
}: {
  reader: FileSetReader;
  realm?: string;
  state: State;
}): Promise<RealmSingletonFile[]> {
  return mergeRealmSingletons({
    reader,
    realm,
    spec: PASSWORD_POLICY_SPEC,
    state,
  });
}

/**
 * Pull the password policy: read the list of realms (unless one realm was asked for), then the config entity of each realm with
 * `readConfigEntity`, one request for each, with the state set to the realm, and split them. The root realm of a Cloud deployment
 * is left out. A realm whose entity cannot be read is the finding of that realm, and the other realms are still read; a list of
 * realms that cannot be read gives one finding and nothing is read.
 * @param {string} realm Optional. The one realm to pull; none, or the default key, means every realm
 * @param {State} state the state
 * @returns {Promise<PullResult>} the file set, and the findings
 */
export async function pullPasswordPolicyConfig({
  realm,
  state,
}: {
  realm?: string;
  state: State;
}): Promise<PullResult> {
  return readAndSplitRealmSingletons({
    realm,
    realmNames: async () =>
      (await getRealms({ state })).map((r) => listedRealm(r) as string),
    readRealm: async (name) => ({
      object: await readConfigEntity({
        entityId: passwordPolicyIdOf(name),
        state,
      }),
    }),
    spec: PASSWORD_POLICY_SPEC,
    state,
  });
}

/**
 * Push the password policy: merge the file of each realm and import its entity with `importConfigEntities`, one request for each
 * realm, in the order of the realm folders, with the state set to the realm. A file whose `_id` is not the id of the entity of
 * its realm fails with no request. The tenant is not asked for its realms. A realm folder without a file is skipped; a realm that
 * was asked for and has no file fails. A file that cannot be used, and an entity that the tenant refuses, are the error of their
 * outcome, and the other realms are pushed. The push takes no result callback: the outcomes say how it ended.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} realm Optional. The one realm to push; none, or the default key, means every realm folder of the file set
 * @param {State} state the state
 * @returns {Promise<PushOutcome[]>} one outcome for each realm that was visited, in the order of the realm folders
 * @throws {FrodoError} if the reader cannot list the folder `realms`
 */
export async function pushPasswordPolicyConfig({
  reader,
  realm,
  state,
}: {
  reader: FileSetReader;
  realm?: string;
  state: State;
}): Promise<PushOutcome[]> {
  return mergeAndWriteRealmSingletons({
    reader,
    realm,
    spec: PASSWORD_POLICY_SPEC,
    write: ({ id, object }) =>
      importOneConfigEntity({
        importData: {
          idm: { [id as string]: object as IdObjectSkeletonInterface },
        },
        state,
      }),
    state,
  });
}

// ── The custom endpoints as a file set ──────────────────────────────────────────────────────────────────────────────
//
// A custom endpoint is a config entity `endpoint/<name>` with a script (its `source`) and the settings that go with it. The type has
// a folder for each endpoint, `endpoints/<name>/`, which holds `<name>.json` and the script, `<name>.groovy` or `<name>.js`; the
// engine for such types is `internal/ObjectFolderEngine.ts`. This module says what is its own: which entries are custom
// endpoints, what their files are called, and which write puts an endpoint back.

/** The folder of the custom endpoints in a file set: a folder for each endpoint is below it. */
const ENDPOINTS_FOLDER = 'endpoints';

/** The start of the id of a custom endpoint: the type, and the name of the endpoint after the slash. */
const ENDPOINT_ID_PREFIX = 'endpoint/';

/**
 * What a pull decides on one entry of the answer for the custom endpoints. A built-in endpoint (see `isBuiltInConfigEntity`) is
 * not a custom endpoint.
 * @param {boolean} isIGA true in an environment with Identity Governance, whose endpoints are built in there
 * @returns {ObjectFolderSpec['planOf']} the decision
 */
function endpointPlanOf(isIGA: boolean): ObjectFolderSpec['planOf'] {
  return (entry, id) => {
    const builtIn = builtInConfigEntityReason({ id, entity: entry, isIGA });
    if (builtIn !== undefined) {
      return { notOfType: builtIn };
    }
    const { source } = entry;
    if (typeof source !== 'string') {
      throw new ObjectFolderRefusal('its script is not a text');
    }
    const extension = entry.type === 'groovy' ? 'groovy' : 'js';
    return {
      name: id.slice(ENDPOINT_ID_PREFIX.length),
      // the longest ending of the two files of an endpoint: `<name>.json`, or `<name>.groovy` for a script of Groovy
      suffix: extension === 'groovy' ? '.groovy' : '.json',
      extract: (stem) => {
        const object: Record<string, unknown> = {
          ...entry,
          file: `${stem}.${extension}`,
        };
        delete object.source;
        return {
          object,
          companions: [{ name: `${stem}.${extension}`, text: source }],
        };
      },
    };
  };
}

/** The type of the custom endpoints, which the spec and the descriptor share. */
const ENDPOINTS_TYPE = { key: 'endpoints', secrets: 'replace' } as const;

/** What the engine for a folder for each object is told about the custom endpoints. */
const ENDPOINTS_SPEC: ObjectFolderSpec = {
  // a selection names an endpoint by its `_id`, and by the name after the prefix of the ids
  selection: { noun: 'endpoint', nameOf: nameAfterPrefix(ENDPOINT_ID_PREFIX) },
  fillText: fillNamesHeld,
  folder: ENDPOINTS_FOLDER,
  idPrefix: ENDPOINT_ID_PREFIX,
  type: ENDPOINTS_TYPE,
  // the command line kept `_rev` of an endpoint
  keepRev: true,
  missingFileFails: true,
  planOf: endpointPlanOf(false),
  referencesOf: (object) => {
    const { file } = object;
    // as the command line did, nothing is read for an endpoint that holds no reference
    if (file === undefined || file === null || file === '') return [];
    if (typeof file !== 'string') {
      throw new ObjectFolderRefusal(
        'its reference to the script is not a text'
      );
    }
    return [
      {
        file,
        at: [],
        label: 'the script',
        put: (text) => {
          object.source = text;
          delete object.file;
        },
      },
    ];
  },
};

/**
 * Split the config entities that a tenant answered for the custom endpoints into a file set: a folder for each endpoint with its
 * JSON and its script. Pure: it reads no tenant and no file. See `pullEndpointsConfig` for what the folders hold and what a
 * finding is.
 * @param {unknown[]} endpoints the config entities, as `readConfigEntitiesByType` gives them for `endpoint`; they are not changed
 * @param {ObjectSelector} select Optional. A selection, as `checkSelector` of `FileSetEngine.ts` made it. Default: none, every endpoint
 * @param {boolean} isIGA Optional. true if the endpoints are those of an environment with Identity Governance, whose endpoints are built in there. Default: false
 * @returns {PullResult} the file set and the findings
 */
export function splitEndpointsConfig(
  endpoints: unknown[],
  select?: ObjectSelector,
  isIGA = false
): PullResult {
  const result = splitObjectFolders({
    spec: { ...ENDPOINTS_SPEC, planOf: endpointPlanOf(isIGA) },
    entries: endpoints,
    select,
  });
  return select === undefined
    ? result
    : narrowedToSelection(result, select, ENDPOINTS_SPEC.selection, endpoints);
}

/**
 * Read the folders of the custom endpoints of a file set for a push: the JSON of each endpoint with its script in the place of
 * the reference. Pure but for what the reader reads. See `pushEndpointsConfig` for what is refused.
 * @param {FileSetReader} reader the reader of the file set
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<ObjectFolderRead[]>} one result for each folder, in the order of the folder names
 * @throws {FrodoError} if the reader cannot list the folder of the custom endpoints
 */
export async function mergeEndpointsConfig({
  reader,
  state,
}: {
  reader: FileSetReader;
  state: State;
}): Promise<ObjectFolderRead[]> {
  return mergeObjectFolders({ spec: ENDPOINTS_SPEC, reader, state });
}

/**
 * Pull the custom endpoints: read the config entities of the type with `readConfigEntitiesByType`, one request, and split them
 * (see `pullEndpointsConfig`).
 * @param {object} options the options
 * @param {ObjectSelector} options.select Optional. The endpoints to put into the file set (see the facade method); all of them when it is left out. It counts only when the options hold it themselves
 * @param {State} options.state the state
 * @returns {Promise<PullResult>} the file set and the findings
 * @throws {FrodoError} if the config entities cannot be read, or the answer of the tenant holds no list
 */
export async function pullEndpointsConfig(options: {
  select?: ObjectSelector;
  state: State;
}): Promise<PullResult> {
  const { state } = options;
  // the selection is checked first: one that is refused is the whole answer, and nothing is sent
  const { selector, refused } = selectionOfPull(options);
  if (refused !== undefined) return refused;
  return splitEndpointsConfig(
    await readConfigEntitiesByType({ type: 'endpoint', state }),
    selector,
    state.getIsIGA() === true
  );
}

/**
 * Push the custom endpoints: merge the folders, and import each endpoint with `importConfigEntities` (see `pushEndpointsConfig`).
 * @param {object} options the options
 * @param {FileSetReader} options.reader the reader of the file set
 * @param {ObjectSelector} options.select Optional. The endpoints to push (see the facade method); every folder when it is left out. It counts only when the options hold it themselves
 * @param {State} options.state the state
 * @returns {Promise<PushOutcome[]>} one outcome for each folder, in the order of the folder names
 * @throws {FrodoError} if the reader cannot list the folder of the custom endpoints, or the selection is refused
 */
export async function pushEndpointsConfig(options: {
  reader: FileSetReader;
  select?: ObjectSelector;
  state: State;
}): Promise<PushOutcome[]> {
  const { reader, state } = options;
  return mergeAndWriteObjectFolders({
    spec: ENDPOINTS_SPEC,
    reader,
    state,
    select: selectionOfPush(options),
    write: async (endpoint, id) => {
      // one call for each endpoint, as the command line made it: the requests are the same, and a failure is the endpoint's
      await importOneConfigEntity({
        importData: {
          idm: { [id]: endpoint as IdObjectSkeletonInterface },
        },
        state,
      });
    },
  });
}

/**
 * The custom endpoints in the registry of the configuration types. The type is a global type of the deployments that keep them in
 * the configuration of IDM, and is static. The order numbers are the place of the type in the Cloud list of the full pull (the
 * 11th) and in the list of static types that the full static pull and push share (the 12th), in tens.
 */
export const endpointsConfigType: ConfigTypeDescriptor = {
  ...ENDPOINTS_TYPE,
  scope: 'global',
  isStatic: true,
  deployments: ['cloud', 'forgeops'],
  exportOrder: 110,
  importOrder: 120,
  pull: pullEndpointsConfig,
  push: pushEndpointsConfig,
};

// ── The schedules as a file set ─────────────────────────────────────────────────────────────────────────────────────
//
// A schedule is a config entity `schedule/<name>`: when it runs, and what it invokes. The type has a folder for each schedule,
// `schedules/<name>/`, which holds `<name>.json` and, for a schedule that runs a script, `<name>.js`; the engine for such types is
// `internal/ObjectFolderEngine.ts`. This module says what is its own: which entries are schedules, where the script of a
// schedule is, and which write puts a schedule back.

/** The folder of the schedules in a file set: a folder for each schedule is below it. */
const SCHEDULES_FOLDER = 'schedules';

/** The start of the id of a schedule: the type, and the name of the schedule after the slash. */
const SCHEDULE_ID_PREFIX = 'schedule/';

/**
 * The keys that lead from a schedule to the object that holds its script, by the service that the schedule invokes: a schedule
 * that invokes `script` has the script in `invokeContext.script`, one that invokes `taskscanner` has it in
 * `invokeContext.task.script`. A schedule that invokes another service has no script that is taken out.
 */
const SCHEDULE_SCRIPT_PLACES: Record<string, string[]> = {
  script: ['invokeContext', 'script'],
  taskscanner: ['invokeContext', 'task', 'script'],
};

/**
 * The object of a schedule that holds its script, when the schedule invokes a service that has one.
 * @param {Record<string, unknown>} schedule the schedule
 * @returns {{ place: string[]; holder: Record<string, unknown> } | undefined} the keys that lead to the object and the object, or undefined when the service has none or the object is not there
 */
function scriptHolderOf(
  schedule: Record<string, unknown>
): { place: string[]; holder: Record<string, unknown> } | undefined {
  const service = schedule.invokeService;
  // an own key only: the name of a service is data, and `constructor` is not one
  if (
    typeof service !== 'string' ||
    !Object.hasOwn(SCHEDULE_SCRIPT_PLACES, service)
  ) {
    return undefined;
  }
  const place = SCHEDULE_SCRIPT_PLACES[service];
  let holder: unknown = schedule;
  for (const key of place) {
    if (!isJsonObject(holder)) return undefined;
    holder = holder[key];
  }
  return isJsonObject(holder) ? { place, holder } : undefined;
}

/** The type of the schedules, which the spec and the descriptor share. */
const SCHEDULES_TYPE = { key: 'schedules', secrets: 'replace' } as const;

/** What the engine for a folder for each object is told about the schedules. */
const SCHEDULES_SPEC: ObjectFolderSpec = {
  // a selection names a schedule by its `_id`, and by the name after the prefix of the ids
  selection: { noun: 'schedule', nameOf: nameAfterPrefix(SCHEDULE_ID_PREFIX) },
  fillText: fillNamesHeld,
  folder: SCHEDULES_FOLDER,
  idPrefix: SCHEDULE_ID_PREFIX,
  type: SCHEDULES_TYPE,
  // the command line kept `_rev` of a schedule
  keepRev: true,
  // a folder of the schedules that holds no JSON of its own is not a schedule, and the command line skipped it
  missingFileFails: false,
  planOf: (entry, id) => {
    const found = scriptHolderOf(entry);
    // as the command line did, an empty source is not taken out
    const source = found?.holder.source;
    const taken = found !== undefined && Boolean(source);
    if (taken && typeof source !== 'string') {
      throw new ObjectFolderRefusal('its script is not a text');
    }
    return {
      name: id.slice(SCHEDULE_ID_PREFIX.length),
      // the longest ending of the two files of a schedule: `<name>.json`
      suffix: '.json',
      extract: (stem) => {
        if (!taken) return { object: { ...entry }, companions: [] };
        const object = cloneDeep(entry) as Record<string, unknown>;
        const copy = scriptHolderOf(object);
        if (copy === undefined) {
          throw new ObjectFolderRefusal('its script is not where it was');
        }
        delete copy.holder.source;
        copy.holder.file = `${stem}.js`;
        return {
          object,
          companions: [{ name: `${stem}.js`, text: source as string }],
        };
      },
    };
  },
  referencesOf: (object) => {
    const found = scriptHolderOf(object);
    const file = found?.holder.file;
    // as the command line did, nothing is read for a schedule that holds no reference
    if (found === undefined || !file) return [];
    if (typeof file !== 'string') {
      throw new ObjectFolderRefusal(
        'its reference to the script is not a text'
      );
    }
    return [
      {
        file,
        at: found.place,
        label: 'the script',
        put: (text) => {
          found.holder.source = text;
          delete found.holder.file;
        },
      },
    ];
  },
};

/**
 * Split the config entities that a tenant answered for the schedules into a file set: a folder for each schedule with its JSON
 * and, for one that runs a script, the script. Pure: it reads no tenant and no file. See `pullSchedulesConfig` for what the
 * folders hold and what a finding is.
 * @param {unknown[]} schedules the config entities, as `readConfigEntitiesByType` gives them for `schedule`; they are not changed
 * @param {ObjectSelector} select Optional. A selection, as `checkSelector` of `FileSetEngine.ts` made it. Default: none, every schedule
 * @returns {PullResult} the file set and the findings
 */
export function splitSchedulesConfig(
  schedules: unknown[],
  select?: ObjectSelector
): PullResult {
  const result = splitObjectFolders({
    spec: SCHEDULES_SPEC,
    entries: schedules,
    select,
  });
  return select === undefined
    ? result
    : narrowedToSelection(result, select, SCHEDULES_SPEC.selection, schedules);
}

/**
 * Read the folders of the schedules of a file set for a push: the JSON of each schedule with its script in the place of the
 * reference. Pure but for what the reader reads. See `pushSchedulesConfig` for what is refused.
 * @param {FileSetReader} reader the reader of the file set
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<ObjectFolderRead[]>} one result for each folder that holds a JSON or cannot be used, in the order of the folder names
 * @throws {FrodoError} if the reader cannot list the folder of the schedules
 */
export async function mergeSchedulesConfig({
  reader,
  state,
}: {
  reader: FileSetReader;
  state: State;
}): Promise<ObjectFolderRead[]> {
  return mergeObjectFolders({ spec: SCHEDULES_SPEC, reader, state });
}

/**
 * Pull the schedules: read the config entities of the type with `readConfigEntitiesByType`, one request, and split them (see
 * `pullSchedulesConfig`).
 * @param {object} options the options
 * @param {ObjectSelector} options.select Optional. The schedules to put into the file set (see the facade method); all of them when it is left out. It counts only when the options hold it themselves
 * @param {State} options.state the state
 * @returns {Promise<PullResult>} the file set and the findings
 * @throws {FrodoError} if the config entities cannot be read, or the answer of the tenant holds no list
 */
export async function pullSchedulesConfig(options: {
  select?: ObjectSelector;
  state: State;
}): Promise<PullResult> {
  const { state } = options;
  // the selection is checked first: one that is refused is the whole answer, and nothing is sent
  const { selector, refused } = selectionOfPull(options);
  if (refused !== undefined) return refused;
  return splitSchedulesConfig(
    await readConfigEntitiesByType({ type: 'schedule', state }),
    selector
  );
}

/**
 * Push the schedules: merge the folders, and import each schedule with `importConfigEntities` (see `pushSchedulesConfig`).
 * @param {object} options the options
 * @param {FileSetReader} options.reader the reader of the file set
 * @param {ObjectSelector} options.select Optional. The schedules to push (see the facade method); every folder when it is left out. It counts only when the options hold it themselves
 * @param {State} options.state the state
 * @returns {Promise<PushOutcome[]>} one outcome for each folder that holds a JSON or cannot be used, in the order of the folder names
 * @throws {FrodoError} if the reader cannot list the folder of the schedules, or the selection is refused
 */
export async function pushSchedulesConfig(options: {
  reader: FileSetReader;
  select?: ObjectSelector;
  state: State;
}): Promise<PushOutcome[]> {
  const { reader, state } = options;
  return mergeAndWriteObjectFolders({
    spec: SCHEDULES_SPEC,
    reader,
    state,
    select: selectionOfPush(options),
    write: async (schedule, id) => {
      // one call for each schedule, in the order of the folders: the command line made one call for all of them, which is the
      // same requests in the same order
      await importOneConfigEntity({
        importData: {
          idm: { [id]: schedule as IdObjectSkeletonInterface },
        },
        state,
      });
    },
  });
}

/**
 * The schedules in the registry of the configuration types. The type is a global type of the deployments that keep them in the
 * configuration of IDM, and is static. The order numbers are the place of the type in the Cloud list of the full pull (the
 * 22nd) and in the list of static types that the full static pull and push share (the 20th), in tens.
 */
export const schedulesConfigType: ConfigTypeDescriptor = {
  ...SCHEDULES_TYPE,
  scope: 'global',
  isStatic: true,
  deployments: ['cloud', 'forgeops'],
  exportOrder: 220,
  importOrder: 200,
  pull: pullSchedulesConfig,
  push: pushSchedulesConfig,
};
