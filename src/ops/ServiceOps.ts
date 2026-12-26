import { type IdObjectSkeletonInterface } from '../api/ApiTypes';
import { holdsKeptSecret, keepBeforeDelete } from '../api/KeptSecretWrite';
import {
  deleteServiceNextDescendent as _deleteServiceNextDescendent,
  getListOfServices as _getListOfServices,
  deleteService,
  getService,
  getServiceDescendents,
  putService,
  putServiceNextDescendent,
  type AmServiceSkeleton,
  type FullService,
} from '../api/ServiceApi';
import Constants from '../shared/Constants';
import { State } from '../shared/State';
import {
  createProgressIndicator,
  debugMessage,
  printMessage,
  stopProgressIndicator,
  updateProgressIndicator,
} from '../utils/Console';
import { findFailedRequest, getMetadata } from '../utils/ExportImportUtils';
import { nameInFolder, sameOnAnyFileSystem } from '../utils/FileSetPathUtils';
import {
  buildFileSet,
  compareOrdinal,
  type FileSetReader,
  type VirtualFile,
  type VirtualFileSet,
} from '../utils/FileSetUtils';
import { getCurrentRealmName } from '../utils/ForgeRockUtils';
import { cloneDeep } from '../utils/JsonUtils';
import { isOperationNotAvailable } from '../utils/OperationNotAvailableUtils';
import { listedIdOf, ownValueOf } from '../utils/RequestPathUtils';
import { createVariableNames } from '../utils/secrets/PullRule';
import { type ReferenceNamer } from '../utils/secrets/ReplaceSecrets';
import { FrodoError, getFailedResponse } from './FrodoError';
import { importConfigEntities, readConfigEntity } from './IdmConfigOps';
import {
  assertEsvPlaceholdersInDataBeforeWrite,
  resetEsvNamesWrittenInFiles,
} from './internal/EsvPlaceholderPrecondition';
import {
  assignFileNames,
  fileOfObject,
  inRealm,
  isCloudRootRealm,
  isSelected,
  isSelectedEntry,
  listedRealm,
  listFolderAsSpelled,
  mergeSingleton,
  noFolderSentence,
  noFolderWords,
  notFoundInRealm,
  ownMemberOf,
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
  settleSelectionOfRealm,
  skippedOf,
  splitSingleton,
  splitSingletonWithFindings,
  statusWords,
  withoutRequest,
  type RealmOrder,
} from './internal/FileSetEngine';
import { isJsonObject } from './internal/ObjectFolderEngine';
import {
  itemsOfPage,
  skipWhenNotAvailable,
  wrapFailure,
} from './internal/OperationNotAvailable';
import { SecretRefusal } from './internal/SecretRuleStep';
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

export type Service = {
  createServiceExportTemplate(): ServiceExportInterface;
  /**
   * Get list of services. A realm that the deployment does not offer services in (the root realm of a PingOne Advanced Identity Cloud tenant) is not a realm without services: the call fails with the error code OPERATION_NOT_AVAILABLE instead of answering an empty list. An answer that is not a list of services fails as well.
   * @param {boolean} globalConfig true if the list of global services is requested, false otherwise. Default: false.
   * @returns {Promise<AmServiceSkeleton[]>} a promise that resolves to an array of services
   * @throws {FrodoError} with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer services; without a code if the request fails or the answer is not a list of services
   */
  getListOfServices(
    globalConfig?: boolean
  ): Promise<import('../api/ServiceApi').AmServiceSkeleton[]>;
  /**
   * Get all services including their descendents. A realm that the deployment does not offer services in (the root realm of a PingOne Advanced Identity Cloud tenant) is not a realm without services: the call fails with the error code OPERATION_NOT_AVAILABLE instead of answering an empty list. An answer that is not a list of services fails as well. `exportServices` skips it.
   * @param {boolean} globalConfig true if the global service is the target of the operation, false otherwise. Default: false.
   * @param {ResultCallback<FullService>} resultCallback Optional callback to process individual results. With a callback, a service that cannot be read is passed to it as an error that names the service and does not fail the read: the services that could be read are returned.
   * @returns Promise resolving to an array of services with their descendants
   * @throws {FrodoError} With the code `OPERATION_NOT_AVAILABLE` if the realm does not offer services. Without a callback, after all services are attempted, names each failed service. A service that is not available in PingOne Advanced Identity Cloud is skipped.
   */
  getFullServices(
    globalConfig?: boolean,
    resultCallback?: ResultCallback<FullService>
  ): Promise<FullService[]>;
  /**
   * Deletes the specified service and its descendents.
   * @param {string} serviceId The service to delete
   * @param {boolean} globalConfig true if the global service is the target of the operation, false otherwise. Default: false.
   * @returns {Promise<AmServiceSkeleton>} The deleted service
   * @throws {FrodoError} If the service id is not a plain id (it is empty, `.` or `..`, or holds a backslash, `;`, `?`, `#`, `%`, a control character or a lone surrogate, or a slash that is not the one of `federation/<name>`, or starts or ends with a blank): it is refused before any request, and nothing is sent.
   */
  deleteFullService(
    serviceId: string,
    globalConfig?: boolean
  ): Promise<AmServiceSkeleton>;
  /**
   * Deletes one next descendent of a service and leaves the service itself in place. The descendent is looked up in the list that the server gives for the service and deleted by the id it is listed with, so the name must match a listed id exactly, case included.
   * @param {string} serviceId The service that holds the descendent
   * @param {string} nextDescendentName The id (the name) of the next descendent to delete
   * @param {boolean} globalConfig true if the global service is the target of the operation, false otherwise. Default: false.
   * @returns {Promise<AmServiceSkeleton>} Promise resolving to the deleted descendent
   * @throws {FrodoError} If the service id is not a plain id (it is empty, `.` or `..`, or holds a backslash, `;`, `?`, `#`, `%`, a control character or a lone surrogate, or a slash that is not the one of `federation/<name>`, or starts or ends with a blank): it is refused before any request, and nothing is sent. If the service has no next descendent of that name: nothing is deleted then. A listed descendent whose id (or type) is `.` or `..`, is not a text, is empty or is blank is refused, and nothing is sent for it.
   */
  deleteServiceNextDescendent(
    serviceId: string,
    nextDescendentName: string,
    globalConfig?: boolean
  ): Promise<AmServiceSkeleton>;
  /**
   * Deletes all next descendents of a service and leaves the service itself in place. Every descendent is attempted. Without a result callback the function throws one error after all were attempted, which names each descendent that could not be deleted. With a result callback each result is passed to it as it is known (a descendent that could not be deleted as an error that names it), nothing is thrown for such a descendent, and the descendents that were deleted are returned. A failure to read the descendents of the service always throws.
   * @param {string} serviceId The service that holds the descendents
   * @param {boolean} globalConfig true if the global service is the target of the operation, false otherwise. Default: false.
   * @param {ResultCallback<AmServiceSkeleton>} resultCallback Optional callback to process individual results
   * @returns {Promise<AmServiceSkeleton[]>} Promise resolving to the deleted descendents
   * @throws {FrodoError} If the service id is not a plain id (it is empty, `.` or `..`, or holds a backslash, `;`, `?`, `#`, `%`, a control character or a lone surrogate, or a slash that is not the one of `federation/<name>`, or starts or ends with a blank): it is refused before any request, nothing is deleted, the function throws also when a callback is given, and the callback is not called. If the descendents cannot be read. Without a callback, also after all descendents were attempted, naming each one that could not be deleted. A listed descendent whose id (or type) is `.` or `..`, is not a text, is empty or is blank is refused: it is not deleted and counts as one that could not be.
   */
  deleteServiceNextDescendents(
    serviceId: string,
    globalConfig?: boolean,
    resultCallback?: ResultCallback<AmServiceSkeleton>
  ): Promise<AmServiceSkeleton[]>;
  /**
   * Deletes all services, one after the other in the order of the list. A listed service whose id is not a plain id (see `deleteFullService`) is not deleted, no request is sent for it, and it counts as one that failed. A realm that the deployment does not offer services in (the root realm of a PingOne Advanced Identity Cloud tenant) is not an empty realm: nothing is deleted and the error carries the code OPERATION_NOT_AVAILABLE.
   * @param {boolean} globalConfig true if the global service is the target of the operation, false otherwise. Default: false.
   * @returns Promise resolving to an array of deleted services
   * @throws {FrodoError} With the code `OPERATION_NOT_AVAILABLE` if the realm does not offer services (it is not an empty realm: nothing is deleted). After all services are attempted, names each failed service. Successful deletes are reported, and services unavailable in PingOne Advanced Identity Cloud are skipped.
   */
  deleteFullServices(globalConfig?: boolean): Promise<AmServiceSkeleton[]>;
  /**
   * Export service. The response can be saved to file as is.
   * @param serviceId service id/name
   * @param {boolean} globalConfig true if the global service is the target of the operation, false otherwise. Default: false.
   * @returns {Promise<ServiceExportInterface>} Promise resolving to a ServiceExportInterface object.
   */
  exportService(
    serviceId: string,
    globalConfig?: boolean
  ): Promise<ServiceExportInterface>;
  /**
   * Export all services. A realm that the deployment does not offer services in (the root realm of a PingOne Advanced Identity Cloud tenant) has none to export: the export holds none, and nothing is reported.
   * @param {boolean} globalConfig true if the global service is the target of the operation, false otherwise. Default: false.
   * @param {ResultCallback<FullService>} resultCallback Optional callback to process individual results. With a callback, a service that cannot be read is passed to it as an error that names the service and is left out of the export; without one the export fails.
   */
  exportServices(
    globalConfig?: boolean,
    resultCallback?: ResultCallback<FullService>
  ): Promise<ServiceExportInterface>;
  /**
   * Imports a single service using a reference to the service and a file to read the data from. Optionally clean (remove) an existing service first. The top-level `enabled` switch of an entry is written as the entry holds it: an entry exported as disabled is sent as disabled, and an entry without `enabled` is sent without it (none is added). Each next descendent is written with its own PUT, and its own `enabled` is sent as it is.
   * @param {string} serviceId The service id/name to add
   * @param {ServiceExportInterface} importData The service configuration export data to import
   * @param {ServiceImportOptions} options Import options
   * @returns {Promise<AmServiceSkeleton>} A promise resolving to a service object
   */
  importService(
    serviceId: string,
    importData: ServiceExportInterface,
    options: ServiceImportOptions
  ): Promise<AmServiceSkeleton>;
  /**
   * Imports multiple services from the same file. Optionally clean (remove) existing services first. The top-level `enabled` switch of an entry is written as the entry holds it: an entry exported as disabled is sent as disabled, and an entry without `enabled` is sent without it (none is added). Each next descendent is written with its own PUT, and its own `enabled` is sent as it is.
   * @param {ServiceExportInterface} importData The service configuration export data to import
   * @param {ServiceImportOptions} options Import options
   * @param {ResultCallback<AmServiceSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every service is passed to it as it happens (a failed service as an error that names it) and a failed service does not throw: the services that could be imported are returned. A service of the file that does not belong to the target (another realm, or global when importing into the realm) is not imported and not reported. Without it, the failures are collected and thrown as one error after every service was tried.
   * @returns {Promise<AmServiceSkeleton[]>} A promise resolving to an array of service objects
   */
  importServices(
    importData: ServiceExportInterface,
    options: ServiceImportOptions,
    resultCallback?: ResultCallback<AmServiceSkeleton>
  ): Promise<AmServiceSkeleton[]>;
  /**
   * Pull the services of the realms as a file set: one JSON file for each service, `realms/<realm folder>/services/<service id>.json`, and one for each next descendent of a service, `realms/<realm folder>/services/<service id>/<descendent id>.json`. The id of a service is the id of its type, `_type._id`, which is what the tenant lists it by (the `_id` member of a service is empty in the answer of the tenant and stays as the tenant gave it). The folder of the root realm is `root`, and the id of a service and of a descendent is the name of a file as the library writes every name of a file (a character that a path has is written as `%XX`, a name that is too long is cut and ends with a checksum). The JSON of a service has every `${` escaped, so that a push reads it as text, the keys in order, and the `_rev` as the tenant gave it; `location` and the modified properties are left out, and the descendents are the files of the folder of the service and not a member of its JSON. A pull reads the list of realms first (unless one realm was asked for), then the services of each realm in the order of the list: the list of the services, and for each service one read of the service and one of its descendents. What cannot be read or written is a finding and not an error, so that one realm or one service does not stop the others: a realm that cannot be read is an `unreadable` finding with the status, and the realm leaves no file and no owned folder; a realm that does not offer services is a `notice` finding; a service that cannot be read is an `unreadable` finding with the status; a service that PingOne Advanced Identity Cloud does not offer in the realm (the tenant answers that the operation is not available) is left out without a finding, and `DataStoreService` is never written (a `notice` finding). A service that holds no `_type._id` that is a text is `unreadable`, an id that is not an id of a service is `refused` (an id of a service, or the `_id` or `_type._id` of a next descendent, that is not one name that a request path can hold is refused by the rule that a push uses, so that no file is written that a push would refuse: see `pushServicesConfig`), and two services or descendents whose names are one name on a file system that ignores case are a `collision` finding for the later one. A realm that is not a name is `refused`, and no request is sent for it. A list of realms that cannot be read is one `unreadable` finding that names the list (`realms`), and nothing else is read. The root realm of a Cloud deployment has no services: it is left out of the list of realms, and when it was asked for the answer is one `notice` finding and no request. The id of a finding is `<realm folder>/<service id>`, `<realm folder>/<service id>/<descendent id>` for a descendent, and the realm folder for a finding about the realm. The file set owns the folder of the services of every realm that was read without a finding that says a service or a descendent is missing from it. The global services are not part of a pull. A secret is not written: where an object holds one (a member that is named like a secret, a header that carries a credential, a private key or an address with a password), the file has the placeholder of a variable, `${TYPE_REALM_OBJECT_MEMBER}`, in its place and a `notice` finding says so, and a push fills it from the variable of that name; a secret that no variable can stand for, such as a private key inside a script, gives the object no file and a `refused` finding. Nothing is written: the caller writes the file set where it wants it.
   * @param {string} realm Optional. The one realm to pull; every realm of the deployment when it is left out
   * @param {ObjectSelector} select Optional. Pull only the service that this names: the service whose `_type._id` is an id (`{ id }`); every service when it is left out. The services take an id only, so a selection by name or by prefix is refused. The pull reads the list of realms when no realm was asked for and the list of the services of each realm, as the pull of every service does, and then, in each realm, only the service that the selection names (one read of the service and one of its descendents): the list holds the id of every service, which is the id that a service is read by. The files and the findings are those that the pull of every service gives for that service. Only the selected service is read, so the pull does not see that its file name is, on a file system that ignores case, the file name of another service: that finding is made by the pull of every service. No finding has a `name`: a service is named by its id. A realm that was read and lists no service with the selected id is one `unreadable` finding, `<realm folder>/<id>`; a realm that does not offer services is the `notice` of the pull of every service. The file set owns no folder, so that a caller that cleans owned folders removes nothing. A selection that is refused (not an object, none of the members, more than one, a text that is empty, a member that is not `id`, or a member that is not a plain value of the object itself: a getter, one that is not enumerable) is one `refused` finding that holds neither an id nor a name, and nothing is sent. Only the members that the selection holds itself count: one that only its prototype holds is not read, so it is ignored when the selection holds one member itself, and a selection that holds none itself is refused as one that holds none. The selection is read once and copied: nothing that the caller does to it afterwards reaches the pull, and what it does when it is read (a getter or a revoked `Proxy` that throws) is a refusal too. The findings of a realm, of the list of realms and of the root realm of a Cloud deployment are the findings of the pull of every service.
   * @returns {Promise<PullResult>} a promise resolving to the file set and the findings of the pull: what was not put into it, and what the caller should be told
   */
  pullServicesConfig(
    realm?: string,
    select?: ObjectSelector
  ): Promise<PullResult>;
  /**
   * Push the services of the realms from a file set: for each realm, read the files `realms/<realm folder>/services/*.json` in the order of their names, attach to each the descendents of the folder with the name of the file (`<name>/*.json`, in the order of their names), fill the placeholders of the JSON (`${NAME}`) with the values that the state holds (and, when the switch of the state for it is on, with the variables of the process), and write each service with `putFullService`: the service with its own `PUT`, then each descendent with its own `PUT`. The services are written as the files hold them: the `enabled` member of a service and of a descendent is sent as it is in the file (`false` too, and none is added to a file that has none), and nothing is retried without it; the `_rev` of the file of a service is not sent (a descendent is sent as its file holds it). The id of a service is the `_type._id` that its JSON holds, never the name of its file, and no service is removed or cleaned first. The realms are the realm that was asked for, or every realm folder of the file set: no request asks the tenant for its realms. A file that cannot be used (it is not JSON, it holds no `_type._id` that is a text, the `_type._id` of a service or the `_id` or `_type._id` of a descendent is not one name because it would reach the tenant as more than one segment of a path, a query or an escape (it is `.` or `..`, begins with `;`, holds a slash, a backslash, `?`, `#`, `%`, `${` or a control character, or has a blank at an end; a descendent that is refused keeps its whole service from being written, with the other descendents of the service), it holds a `nextDescendents` member that is not an empty list (an empty list is read as no member, and the descendents of a service are the files of its folder), a descendent holds no `_id` and `_type._id` that are texts, two descendents are one, another file holds the same service, or a folder of descendents has no file of its service), and a service that names an ESV that the tenant does not hold (the service is refused before anything is written, and the others are written), are the error of their outcome, and the push does not throw for it. A service that the tenant refuses (a `PUT` that answers with a status of 400, the `CorsService` of a Cloud tenant that is written as disabled, say) is a failed outcome with the answer of the tenant, and the other services are still written: a service that fails after its own `PUT` has its descendents written in part, because a service is not written atomically. The root realm of a Cloud deployment is never pushed. The id of an outcome is `<realm folder>/<service id>`, the path of the file when it could not be used, and the realm folder for a realm that failed as a whole.
   * @param {FileSetReader} reader the reader of the file set
   * @param {string} realm Optional. The one realm to push; every realm folder of the file set when it is left out
   * @param {ObjectSelector} select Optional. Push only the service that this names: the service whose `_type._id` is an id (`{ id }`); every service when it is left out. The services take an id only, so a selection by name or by prefix is refused. The files are listed and read as they are for every service (the placeholders are filled and the id is checked), and the service that a file holds, as it holds it after the placeholders are filled, is matched. The file of a service that was not selected is not used: it has no outcome, nothing is sent for it, the files of its descendents are not read and its ESVs are not checked. A selected service goes through every step that it goes through when every service is pushed, in the same order: its descendents, the check of the ESVs that it names, and the writes. Of two files with one selected id only the selected ones count, so that a file of another service with that id is no reason to refuse the selected one. A file that cannot be used (it is not JSON, it holds no `_type._id`, a descendent of it cannot be used) has its error as its outcome, as it does when every service is pushed, unless a service that was selected was found in another file of its realm: then its outcome is `skipped` and has no error, because the file is not the one that was asked for. The error of a file that holds a selected service is always the error of its outcome. A realm in which no file holds the service that the selection names, and no file failed, has one outcome with an error whose id is the realm folder. A selection that is refused (not an object, none of the members, more than one, a text that is empty, a member that is not `id`, or a member that is not a plain value of the object itself: a getter, one that is not enumerable) throws before a file is listed or read, with a message that holds nothing of what the caller gave. Only the members that the selection holds itself count: one that only its prototype holds is not read, so it is ignored when the selection holds one member itself, and a selection that holds none itself is refused as one that holds none. The selection is read once and copied: what it does when it is read (a getter or a revoked `Proxy` that throws) is a refusal too.
   * @param {'realm-name' | 'folder-name'} realmOrder Optional. The order in which the realms of the file set are visited when no one realm was asked for: `realm-name` is the order of the names of the realms, in which the root realm (`/`) comes first, and `folder-name` is the order of the names of the folders below `realms` (the folder of the root realm is `root`, so with the folders `alpha`, `bravo` and `root` the root realm comes last). Both are ordinal: no case is folded and no form of Unicode is changed. It changes the order of the outcomes and of the requests, and nothing else. Default: `realm-name`, the order that the push has always had. A text that is none of the two throws before a file is listed or read
   * @returns {Promise<PushOutcome[]>} a promise resolving to one outcome for each service file, realm by realm in the order given by `realmOrder` (the order of the names of the realms unless it says otherwise) and, in a realm, in the order of the file names
   * @throws {FrodoError} if the reader cannot list the folder `realms`, the selection is refused, or `realmOrder` is none of the two orders
   */
  pushServicesConfig(
    reader: FileSetReader,
    realm?: string,
    select?: ObjectSelector,
    realmOrder?: 'realm-name' | 'folder-name'
  ): Promise<PushOutcome[]>;
  /**
   * Pull the global CORS configuration as a file set: one file, `cors/cors-config.json`, and the folder `cors`, which the file set owns. The file holds three members: `corsServiceGlobal`, the entry of the global service `CorsService` (its `enabled` switch and its `_rev` as the tenant gave them; `location` and the next descendents are left out), `corsServices`, the configurations of that service in the order that the tenant gives them, and `idmCorsConfig`, the IDM configuration `servletfilter/cors`, which is the CORS filter of IDM. The JSON has the keys in order, every `${` escaped so that a push reads it as text (a `${NAME}` that the file holds escaped stays text in both parts, see `pushCorsConfig`), and a newline at the end. A pull reads only the one service `CorsService` with `readFullService`, as the entry and its next descendents (two requests), and then, on every deployment that has IDM, the IDM configuration `servletfilter/cors` with `readConfigEntity` (one request, as the tenant has it): a classic deployment has no IDM, so nothing is requested from it and `idmCorsConfig` is `{}`. An unset deployment type is not a classic one. The service is read before the IDM configuration. A part that cannot be read (the service is not there or is not available in PingOne Advanced Identity Cloud, the IDM configuration is not there, either read fails, the entry is not of the service type `CorsService`, or a configuration is one that a push would refuse: it holds no `_id` or `_type._id` that is one name, or its `_id` is the one of another configuration, see `pushCorsConfig`) ends the pull with an error that names the part and never holds the request that failed: no file set is made from half of the parts, because it would be written over a whole file. A `nextDescendents` member of the entry is not refused: the configurations are the list `corsServices`. The findings are always empty: the type has one file. Nothing is written: the caller writes the file set where it wants it.
   * @returns {Promise<PullResult>} a promise resolving to the file set and the findings of the pull, which are none for this type
   * @throws {FrodoError} if a part cannot be read, or the service holds an entry or a configuration that a push would refuse; nothing is returned then, and the IDM configuration is not asked for after the service failed
   */
  pullCorsConfig(): Promise<PullResult>;
  /**
   * Push the global CORS configuration from a file set: read the file `cors/cors-config.json` through the reader, fill its placeholders (`${NAME}`) with the values that the state holds (and, when the switch of the state for it is on, with the variables of the process), and write its two parts, the IDM part first: the IDM configuration `servletfilter/cors` (member `idmCorsConfig`) with one request through `importConfigEntities`, then the entry of the global service `CorsService` (member `corsServiceGlobal`), and then each configuration of the service (the list `corsServices`), each with its own request, as the file holds it, through `putFullService`. Nothing is deleted and each part is replaced whole: the filter and each configuration that the file holds are written as the file holds them (a member that the file lacks is gone from the copy of the tenant, and an `acceptedOrigins` that is empty empties it), and a configuration of the tenant that the file lacks is left as it is. A `${NAME}` that the file holds escaped stays text in both parts. The name of the file is never read and no other file of the reader is read or listed. Every part is one object of the run, with an outcome of its own, and a part that fails does not stop the other: the service is written although the IDM part failed. The ids are those of the type and never those of the file: the IDM configuration has to hold the `_id` `servletfilter/cors`, and the entry the `_type._id` `CorsService`. The service is checked whole before its first request: the entry is a JSON object without a `nextDescendents` member (the configurations are the list `corsServices`), `corsServices` is a list (a file that has none, or `null`, an object or a text in its place, is refused for the service part, and the IDM part is still written), the list holds JSON objects, each with an `_id` and a `_type._id` that are one name (not empty, not `.` or `..`, no slash, backslash, `?`, `#`, `%`, `${`, control character or lone surrogate, not starting with `;`, `.;` or `..;` (blanks before the `;` count), and no blank at either end: a space or another Unicode separator, the no-break space too), and no `_id` twice; one configuration that is refused keeps the entry and the other configurations from being written. The entry and each configuration are sent as the file holds them: `enabled` is sent as it is (`false` too, and none is added to a file that has none), and nothing is retried without it, so a tenant that refuses an entry that is disabled (the PingOne Advanced Identity Cloud answers with 400 for this service) gives a failed outcome for the service, and the configurations after the entry are then not written. The entry is not sent with its `_rev`. A deployment that has no IDM (a classic one) is never sent the IDM part: when the file holds a filter, one outcome with `skipped` says so, and a file with `{}` or no filter has no outcome for it. On every other deployment an IDM part that is not a JSON object, is `{}` (what a file pulled from a classic deployment holds: pushed to Cloud it gives an error for the IDM part and writes the service), holds another `_id`, or holds no `initParams` that is an object (the filter is written whole, and without `initParams` it would lose its allowed origins; an object that is empty counts as one, and so does one that holds other members only) is the error of the IDM outcome and nothing is sent to IDM, and the service is written. A part that names an ESV that the tenant does not hold is refused alone and nothing is written for it. The push changes who may call the tenant from a browser: read the file before pushing it. Whatever fails (a file that is not there, is not JSON or is not a JSON object, a placeholder that has no value, a part that is refused, a refusal of the tenant) is the error of an outcome, without the request that failed, and the push does not throw for it. The id of an outcome is `servletfilter/cors` for the IDM part and `CorsService` for the service; the path of the file, `cors/cors-config.json`, when the file could not be used.
   * @param {FileSetReader} reader the reader of the file set
   * @returns {Promise<PushOutcome[]>} a promise resolving to one outcome for each part that was written, the IDM part first, or one outcome with the path of the file when it could not be used; a part that a classic deployment skips has an outcome with `skipped` when the file holds a filter
   */
  pushCorsConfig(reader: FileSetReader): Promise<PushOutcome[]>;
};

export default (state: State): Service => {
  return {
    createServiceExportTemplate(): ServiceExportInterface {
      return createServiceExportTemplate({ state });
    },

    /**
     * Get list of services
     * @param {boolean} globalConfig true if the list of global services is requested, false otherwise. Default: false.
     */
    async getListOfServices(globalConfig = false) {
      return getListOfServices({ globalConfig, state });
    },

    /**
     * Get all services including their descendents.
     * @param {boolean} globalConfig true if the global service is the target of the operation, false otherwise. Default: false.
     * @param {ResultCallback<FullService>} resultCallback Optional callback to process individual results
     * @returns Promise resolving to an array of services with their descendants
     */
    async getFullServices(
      globalConfig = false,
      resultCallback: ResultCallback<FullService> = void 0
    ): Promise<FullService[]> {
      return getFullServices({ globalConfig, resultCallback, state });
    },

    /**
     * Deletes the specified service and its descendents.
     * @param {string} serviceId The service to delete
     * @param {boolean} globalConfig true if the global service is the target of the operation, false otherwise. Default: false.
     * @returns {Promise<AmServiceSkeleton>} The deleted service
     */
    async deleteFullService(
      serviceId: string,
      globalConfig = false
    ): Promise<AmServiceSkeleton> {
      return deleteFullService({ serviceId, globalConfig, state });
    },

    /**
     * Deletes one next descendent of a service and leaves the service itself in place. The descendent is looked up in the list that the server gives for the service and deleted by the id it is listed with, so the name must match a listed id exactly, case included.
     * @param {string} serviceId The service that holds the descendent
     * @param {string} nextDescendentName The id (the name) of the next descendent to delete
     * @param {boolean} globalConfig true if the global service is the target of the operation, false otherwise. Default: false.
     * @returns {Promise<AmServiceSkeleton>} Promise resolving to the deleted descendent
     * @throws {FrodoError} If the service id is not a plain id (it is empty, `.` or `..`, or holds a backslash, `;`, `?`, `#`, `%`, a control character or a lone surrogate, or a slash that is not the one of `federation/<name>`, or starts or ends with a blank): it is refused before any request, and nothing is sent. If the service has no next descendent of that name: nothing is deleted then. A listed descendent whose id (or type) is `.` or `..`, is not a text, is empty or is blank is refused, and nothing is sent for it.
     */
    async deleteServiceNextDescendent(
      serviceId: string,
      nextDescendentName: string,
      globalConfig = false
    ): Promise<AmServiceSkeleton> {
      return deleteServiceNextDescendent({
        serviceId,
        nextDescendentName,
        globalConfig,
        state,
      });
    },

    /**
     * Deletes all next descendents of a service and leaves the service itself in place. Every descendent is attempted. Without a result callback the function throws one error after all were attempted, which names each descendent that could not be deleted. With a result callback each result is passed to it as it is known (a descendent that could not be deleted as an error that names it), nothing is thrown for such a descendent, and the descendents that were deleted are returned. A failure to read the descendents of the service always throws.
     * @param {string} serviceId The service that holds the descendents
     * @param {boolean} globalConfig true if the global service is the target of the operation, false otherwise. Default: false.
     * @param {ResultCallback<AmServiceSkeleton>} resultCallback Optional callback to process individual results
     * @returns {Promise<AmServiceSkeleton[]>} Promise resolving to the deleted descendents
     * @throws {FrodoError} If the service id is not a plain id (it is empty, `.` or `..`, or holds a backslash, `;`, `?`, `#`, `%`, a control character or a lone surrogate, or a slash that is not the one of `federation/<name>`, or starts or ends with a blank): it is refused before any request, nothing is deleted, the function throws also when a callback is given, and the callback is not called. If the descendents cannot be read. Without a callback, also after all descendents were attempted, naming each one that could not be deleted. A listed descendent whose id (or type) is `.` or `..`, is not a text, is empty or is blank is refused: it is not deleted and counts as one that could not be.
     */
    async deleteServiceNextDescendents(
      serviceId: string,
      globalConfig = false,
      resultCallback: ResultCallback<AmServiceSkeleton> = void 0
    ): Promise<AmServiceSkeleton[]> {
      return deleteServiceNextDescendents({
        serviceId,
        globalConfig,
        resultCallback,
        state,
      });
    },

    /**
     * Deletes all services, one after the other in the order of the list.
     * @param {boolean} globalConfig true if the global service is the target of the operation, false otherwise. Default: false.
     */
    async deleteFullServices(
      globalConfig: boolean = false
    ): Promise<AmServiceSkeleton[]> {
      return deleteFullServices({ globalConfig, state });
    },

    /**
     * Export service. The response can be saved to file as is.
     * @param serviceId service id/name
     * @param {boolean} globalConfig true if the global service is the target of the operation, false otherwise. Default: false.
     * @returns {Promise<ServiceExportInterface>} Promise resolving to a ServiceExportInterface object.
     */
    async exportService(
      serviceId: string,
      globalConfig = false
    ): Promise<ServiceExportInterface> {
      return exportService({ serviceId, globalConfig, state });
    },

    /**
     * Export all services
     * @param {boolean} globalConfig true if the global service is the target of the operation, false otherwise. Default: false.
     * @param {ResultCallback<FullService>} resultCallback Optional callback to process individual results
     */
    async exportServices(
      globalConfig = false,
      resultCallback: ResultCallback<FullService> = void 0
    ): Promise<ServiceExportInterface> {
      return exportServices({ globalConfig, resultCallback, state });
    },

    /**
     * Imports a single service using a reference to the service and a file to read the data from. Optionally clean (remove) an existing service first. The top-level `enabled` switch of an entry is written as the entry holds it: an entry exported as disabled is sent as disabled, and an entry without `enabled` is sent without it (none is added). Each next descendent is written with its own PUT, and its own `enabled` is sent as it is.
     * @param {string} serviceId The service id/name to add
     * @param {ServiceExportInterface} importData The service configuration export data to import
     * @param {ServiceImportOptions} options Import options
     * @returns {Promise<AmServiceSkeleton>} A promise resolving to a service object
     */
    async importService(
      serviceId: string,
      importData: ServiceExportInterface,
      options: ServiceImportOptions = {
        clean: false,
        global: false,
        realm: false,
      }
    ): Promise<AmServiceSkeleton> {
      return importService({
        serviceId,
        importData,
        options,
        state,
      });
    },

    /**
     * Imports multiple services from the same file. Optionally clean (remove) existing services first. The top-level `enabled` switch of an entry is written as the entry holds it: an entry exported as disabled is sent as disabled, and an entry without `enabled` is sent without it (none is added). Each next descendent is written with its own PUT, and its own `enabled` is sent as it is.
     * @param {ServiceExportInterface} importData The service configuration export data to import
     * @param {ServiceImportOptions} options Import options
     * @param {ResultCallback<AmServiceSkeleton>} resultCallback Optional callback to process individual results
     * @returns {Promise<AmServiceSkeleton[]>} A promise resolving to an array of service objects
     */
    async importServices(
      importData: ServiceExportInterface,
      options: ServiceImportOptions = {
        clean: false,
        global: false,
        realm: false,
      },
      resultCallback?: ResultCallback<AmServiceSkeleton>
    ): Promise<AmServiceSkeleton[]> {
      return importServices({
        importData,
        options,
        resultCallback,
        state,
      });
    },

    async pullServicesConfig(
      realm?: string,
      select?: ObjectSelector
    ): Promise<PullResult> {
      return pullServicesConfig({ realm, select, state });
    },

    async pushServicesConfig(
      reader: FileSetReader,
      realm?: string,
      select?: ObjectSelector,
      realmOrder?: RealmOrder
    ): Promise<PushOutcome[]> {
      return pushServicesConfig({ reader, realm, select, realmOrder, state });
    },

    async pullCorsConfig(): Promise<PullResult> {
      return pullCorsConfig({ state });
    },

    async pushCorsConfig(reader: FileSetReader): Promise<PushOutcome[]> {
      return pushCorsConfig({ reader, state });
    },
  };
};

/**
 * True if the server refused every request that failed because it does not offer the service in PingOne Advanced
 * Identity Cloud. The error is looked at through the whole tree of errors: an operation that calls other operations
 * wraps a failure in a `FrodoError` at every level, and only the error of a request carries the answer of the server.
 * An error that holds several causes (the one of `deleteServiceNextDescendents` holds one per descendent that could not
 * be deleted) counts as unavailable only if EVERY cause is, so that a real failure next to a refusal is never skipped
 * with it.
 * @param {unknown} error the error that was caught, wrapped or not
 * @returns {boolean} true if every failure behind the error is the refusal of an unavailable service
 */
function isUnavailableServiceError(error: unknown): boolean {
  const pending: unknown[] = [error];
  const seen = new Set<unknown>();
  let refusals = 0;
  while (pending.length > 0) {
    const node = pending.pop();
    // a cause that is no error object is not known to be a refusal
    if (!node || typeof node !== 'object') return false;
    if (seen.has(node)) continue;
    seen.add(node);
    const { response, originalErrors, httpStatus, httpMessage } = node as {
      response?: { status?: number; data?: { message?: string } };
      originalErrors?: unknown;
      httpStatus?: number;
      httpMessage?: string;
    };
    const hasResponse = !!response && typeof response === 'object';
    if (
      !hasResponse &&
      Array.isArray(originalErrors) &&
      originalErrors.length
    ) {
      for (const cause of originalErrors) pending.push(cause);
      continue;
    }
    if (
      (response?.status ?? httpStatus) !== 403 ||
      (response?.data?.message ?? httpMessage) !==
        'This operation is not available in PingOne Advanced Identity Cloud.'
    ) {
      return false;
    }
    refusals++;
  }
  return refusals > 0;
}

export interface ServiceExportInterface {
  meta?: ExportMetaData;
  service: Record<string, AmServiceSkeleton>;
}

/**
 * Service import options
 */
export interface ServiceImportOptions {
  /**
   * Indicates whether to remove previously existing services of the same id before importing
   */
  clean: boolean;

  /**
   * Indicates whether to import service(s) as global services
   */
  global: boolean;

  /**
   * Indicates whether to import service(s) to the current realm
   */
  realm: boolean;
}

/**
 * Create an empty service export template
 * @returns {SingleTreeExportInterface} an empty service export template
 */
export function createServiceExportTemplate({
  state,
}: {
  state: State;
}): ServiceExportInterface {
  return {
    meta: getMetadata({ state }),
    service: {},
  } as ServiceExportInterface;
}

/**
 * Get list of services. A realm that the deployment does not offer services in answers with an error that carries the code `OPERATION_NOT_AVAILABLE`, not with an empty list.
 * @param {boolean} globalConfig true if the list of global services is requested, false otherwise. Default: false.
 * @returns {Promise<AmServiceSkeleton[]>} a promise that resolves to an array of services
 * @throws {FrodoError} with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer services; without a code if the request fails or the answer is not a list of services
 */
export async function getListOfServices({
  globalConfig = false,
  state,
}: {
  globalConfig: boolean;
  state: State;
}): Promise<AmServiceSkeleton[]> {
  try {
    debugMessage({ message: `ServiceOps.getListOfServices: start`, state });
    // Filter out the Scripting service entities since they consist of scripts, which are handled in ScriptOps.
    const services = itemsOfPage<AmServiceSkeleton>(
      await _getListOfServices({ globalConfig, state }),
      'services'
    ).filter((s) => !(s._type && s._type.name === 'Scripting'));
    debugMessage({ message: `ServiceOps.getListOfServices: end`, state });
    return services;
  } catch (error) {
    throw wrapFailure(
      `Error getting list of ${globalConfig ? 'global' : `${getCurrentRealmName(state) + ' realm'}`} services`,
      error
    );
  }
}

/**
 * Read one service with its next descendents: the service and its descendents are read together, and every failure that is not the refusal of
 * an unavailable service is the failure of the service. The one place that reads a full service, for `getFullServices` and for the pull of
 * the services as a file set.
 * @param {string} serviceId the service id / name
 * @param {boolean} globalConfig true if the global service is the target of the operation, false otherwise
 * @returns {Promise<FullService | undefined>} the service with its descendents, or undefined when PingOne Advanced Identity Cloud does not offer the service (it is left out, and a debug message says so)
 * @throws {FrodoError} naming the service, with the failures of the two reads, when one of them failed for another reason than that the service is not available
 */
async function readFullService({
  serviceId,
  globalConfig,
  state,
}: {
  serviceId: string;
  globalConfig: boolean;
  state: State;
}): Promise<FullService | undefined> {
  const results = await Promise.allSettled([
    getService({ serviceId, globalConfig, state }),
    getServiceDescendents({ serviceId, globalConfig, state }),
  ]);
  const failures = results
    .filter((result) => result.status === 'rejected')
    .filter((result) => !isUnavailableServiceError(result.reason));
  if (failures.length > 0) {
    throw new FrodoError(
      `Error reading service '${serviceId}'`,
      failures.map((result) => result.reason)
    );
  }
  const [service, nextDescendents] = results;
  if (
    service.status !== 'fulfilled' ||
    nextDescendents.status !== 'fulfilled'
  ) {
    const unavailable = results.find(
      (result) =>
        result.status === 'rejected' && isUnavailableServiceError(result.reason)
    ) as PromiseRejectedResult | undefined;
    const request = findFailedRequest(unavailable?.reason);
    debugMessage({
      message: `ServiceOps.getFullServices: skipped service ${serviceId}, this operation is not available in PingOne Advanced Identity Cloud${request ? ` [${request}]` : ''}`,
      state,
    });
    return undefined;
  }
  return { ...service.value, nextDescendents: nextDescendents.value };
}

/**
 * Get all services including their descendents. A realm that the deployment does not offer services in is not a realm without services: the error carries the code `OPERATION_NOT_AVAILABLE`, and `exportServices` is the caller that skips it.
 * Every service is attempted. Without a result callback the function throws one error after all services were attempted that carries one nested error per service that could not be read. With a result callback each service is passed to it as it is read (a service that cannot be read as an error that names the service), nothing is thrown for such a service, and the services that could be read are returned. A failure to list the services always throws.
 * @param {boolean} globalConfig true if the global service is the target of the operation, false otherwise. Default: false.
 * @param {ResultCallback<FullService>} resultCallback Optional callback to process individual results
 * @returns Promise resolving to an array of services with their descendants
 * @throws {FrodoError} with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer services; otherwise after all services are attempted, naming each service that failed (without a result callback)
 */
export async function getFullServices({
  globalConfig = false,
  resultCallback = void 0,
  state,
}: {
  globalConfig: boolean;
  resultCallback?: ResultCallback<FullService>;
  state: State;
}): Promise<FullService[]> {
  const errors: FrodoError[] = [];
  let fullServiceData: FullService[];
  try {
    debugMessage({
      message: `ServiceOps.getFullServices: start, globalConfig=${globalConfig}`,
      state,
    });
    // a realm that does not offer services is not a realm without services: the error of the list, with its code, is thrown
    const serviceList = await getListOfServices({ globalConfig, state });

    fullServiceData = await Promise.all(
      serviceList.map(async (listItem) => {
        // the id as an own data property, read once (see `listedIdOf`): what is checked is what is sent
        const listedId = listedIdOf(listItem) as string;
        try {
          const fullService = await readFullService({
            serviceId: listedId,
            globalConfig,
            state,
          });
          // a service that is not available in PingOne Advanced Identity Cloud is left out
          if (!fullService) return;
          if (resultCallback) resultCallback(undefined, fullService);
          return fullService;
        } catch (error) {
          if (!isUnavailableServiceError(error)) {
            const failure = new FrodoError(
              `Unable to retrieve data for service '${typeof listedId === 'string' ? listedId : '(not text)'}'`,
              error
            );
            if (resultCallback) resultCallback(failure);
            else errors.push(failure);
          }
        }
      })
    );
  } catch (error) {
    throw wrapFailure(
      `Error getting ${globalConfig ? 'global' : `${getCurrentRealmName(state) + ' realm'}`} full service configs`,
      error
    );
  }
  if (errors.length > 0) {
    throw new FrodoError(
      `Error getting ${globalConfig ? 'global' : `${getCurrentRealmName(state) + ' realm'}`} full service configs: ${errors.map((error) => error.message).join('; ')}`,
      errors
    );
  }
  debugMessage({ message: `ServiceOps.getFullServices: end`, state });
  return fullServiceData.filter((data) => !!data); // make sure to filter out any undefined objects
}

/** A service as the tenant holds it, with its descendents, or undefined when it holds none. */
async function readStoredService({
  serviceId,
  globalConfig,
  state,
}: {
  serviceId: string;
  globalConfig: boolean;
  state: State;
}): Promise<FullService | undefined> {
  let service: AmServiceSkeleton;
  try {
    service = await getService({ serviceId, globalConfig, state });
  } catch (error) {
    if (getFailedResponse(error)?.status === 404) return undefined;
    throw error;
  }
  const nextDescendents = await getServiceDescendents({
    serviceId,
    globalConfig,
    state,
  });
  return { ...service, nextDescendents };
}

/**
 * Saves a service including descendents. The service entry is written with its own `enabled` switch as it holds it (an entry that has none is written without it, none is added). `_rev`, `location` and `nextDescendents` are not part of the entry's own write; each next descendent is written on its own, with its own `enabled`.
 * @param {string} serviceId the service id / name
 * @param {FullService} fullServiceData service object including descendants
 * @param {boolean} globalConfig true if the global service is the target of the operation, false otherwise. Default: false.
 * @returns promise resolving to a service object
 */
export async function putFullService({
  serviceId,
  fullServiceData,
  clean,
  globalConfig = false,
  state,
}: {
  serviceId: string;
  fullServiceData: FullService;
  clean: boolean;
  globalConfig: boolean;
  state: State;
}): Promise<AmServiceSkeleton> {
  try {
    debugMessage({
      message: `ServiceOps.putFullService: start, serviceId=${serviceId}, globalConfig=${globalConfig}`,
      state,
    });
    let fullServiceDataCopy = cloneDeep(fullServiceData);
    let nextDescendents = fullServiceDataCopy.nextDescendents;

    // the entry keeps its own `enabled` switch when it has one (frodo-lib#1152);
    // each next descendent is written with its own PUT below, the revision is the server's
    delete fullServiceDataCopy.nextDescendents;
    delete fullServiceDataCopy._rev;

    // a clean import deletes the service before it writes it, so the stored values of secrets of an export that could not be
    // opened are taken first
    if (clean && holdsKeptSecret({ ...fullServiceDataCopy, nextDescendents })) {
      const stored = await readStoredService({
        serviceId,
        globalConfig,
        state,
      });
      const kept = keepBeforeDelete(
        { ...fullServiceDataCopy, nextDescendents },
        stored,
        `service ${serviceId}`,
        state
      ) as FullService | undefined;
      // left as it is: the file changes where a secret of the tenant would be sent
      if (kept === undefined) return stored;
      nextDescendents = kept.nextDescendents;
      delete kept.nextDescendents;
      fullServiceDataCopy = kept;
    }
    const transportType = fullServiceDataCopy.transportType;

    if (clean) {
      try {
        debugMessage({ message: `ServiceOps.putFullService: clean`, state });
        await deleteFullService({ serviceId, globalConfig, state });
      } catch (error) {
        const failed = getFailedResponse(error);
        if (!(
          failed?.status === 404 && failed?.data?.message === 'Not Found'
        )) {
          throw new FrodoError(
            `Error deleting service '${serviceId}' before import`,
            error
          );
        }
      }
    }

    // delete location field before adding or updating the service
    delete fullServiceDataCopy.location;

    // special-case email service, which may contain circular dependency
    if (serviceId === 'email' && transportType) {
      // delete transport type so we can set it later from fullServiceDataCopy
      delete fullServiceDataCopy.transportType;
    }

    // create service first
    let result = await putService({
      serviceId,
      serviceData: fullServiceDataCopy,
      globalConfig,
      state,
    });

    // return fast if no next descendents supplied
    if (!nextDescendents || nextDescendents.length === 0) {
      debugMessage({
        message: `ServiceOps.putFullService: end (w/o descendents)`,
        state,
      });
      return result;
    }

    // now create next descendents
    const nextDescendentResult = await Promise.all(
      nextDescendents.map(async (descendent) => {
        // If performing an update (not create), idp updates will throw an HTTP 500 error unless the redirectAfterFormPostURI attribute has a value.
        // If no redirectAfterFormPostURI is provided, importing with an empty string as its value will perform the same function without the 500 error.
        if (
          serviceId === 'SocialIdentityProviders' &&
          descendent.redirectAfterFormPostURI === undefined
        ) {
          descendent.redirectAfterFormPostURI = '';
        }
        const type = descendent._type._id;
        const descendentId = descendent._id;
        debugMessage({
          message: `ServiceOps.putFullService: descendentId=${descendentId}`,
          state,
        });
        let result;
        try {
          result = await putServiceNextDescendent({
            serviceId,
            serviceType: type,
            serviceNextDescendentId: descendentId,
            serviceNextDescendentData: descendent,
            globalConfig,
            state,
          });
        } catch (error) {
          throw new FrodoError(
            `Error putting descendent '${descendentId}' of service '${serviceId}'`,
            error
          );
        }
        return result;
      })
    );

    // special-case email service, which may contain circular dependency
    if (serviceId === 'email' && transportType) {
      // delete transport type so we can set it later from fullServiceDataCopy
      fullServiceDataCopy.transportType = transportType;

      // create service first
      result = await putService({
        serviceId,
        serviceData: fullServiceDataCopy,
        globalConfig,
        state,
      });
    }

    // finally add nextDescendentResult
    result.nextDescendents = nextDescendentResult;

    debugMessage({
      message: `ServiceOps.putFullService: end (w/ descendents)`,
      state,
    });
    return result;
  } catch (error) {
    throw new FrodoError(
      `Error putting ${
        globalConfig ? 'global' : `${getCurrentRealmName(state) + ' realm'}`
      } full service config ${serviceId}`,
      error
    );
  }
}

/**
 * Saves multiple services using the serviceEntries which contain both id and data with descendants. Each service entry is written with its own `enabled` switch when it has one (see putFullService).
 * Every service is tried: a service that cannot be saved does not stop the others.
 * @param {[string, FullService][]} serviceEntries The services to add
 * @param {boolean} clean Indicates whether to remove possible existing services first
 * @param {boolean} globalConfig true if the global service is the target of the operation, false otherwise. Default: false.
 * @param {boolean} realmConfig true if the current realm service is the target of the operation, false otherwise. Default: false.
 * @param {ResultCallback<AmServiceSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every service is passed to it as it happens (a failed service as an error that names it) and a failed service does not throw: the services that could be saved are returned. A service that does not belong to the target is not saved and not reported. Without it, the failures are collected and thrown as one error after every service was tried.
 * @returns {Promise<AmService[]>} promise resolving to an array of service objects
 */
export async function putFullServices({
  serviceEntries,
  clean,
  globalConfig = false,
  realmConfig = false,
  resultCallback = void 0,
  state,
}: {
  serviceEntries: [string, FullService][];
  clean: boolean;
  globalConfig: boolean;
  realmConfig: boolean;
  resultCallback?: ResultCallback<AmServiceSkeleton>;
  state: State;
}): Promise<AmServiceSkeleton[]> {
  debugMessage({
    message: `ServiceOps.putFullServices: start, globalConfig=${globalConfig}`,
    state,
  });
  const errors: Error[] = [];
  const results: AmServiceSkeleton[] = [];
  for (const [id, data] of serviceEntries) {
    let result: AmServiceSkeleton;
    let failure: Error;
    try {
      if (globalConfig || (!realmConfig && data.location === 'global')) {
        result = await putFullService({
          serviceId: id,
          fullServiceData: data,
          clean,
          globalConfig: true,
          state,
        });
      }
      if (
        realmConfig ||
        (!globalConfig && data.location === state.getRealm())
      ) {
        result = await putFullService({
          serviceId: id,
          fullServiceData: data,
          clean,
          globalConfig: false,
          state,
        });
      }
      debugMessage({ message: `Imported: ${id}`, state });
    } catch (error) {
      failure = error;
    }
    if (failure) {
      if (resultCallback) {
        resultCallback(
          new FrodoError(`Error importing service ${id}`, failure),
          undefined
        );
      } else {
        errors.push(failure);
      }
    } else if (result) {
      results.push(result);
      if (resultCallback) resultCallback(undefined, result);
    }
  }
  if (errors.length > 0) {
    throw new FrodoError(
      `Error putting ${globalConfig ? 'global' : `${getCurrentRealmName(state) + ' realm'}`} full service configs`,
      errors
    );
  }
  debugMessage({ message: `ServiceOps.putFullServices: end`, state });
  return results;
}

/**
 * Deletes one next descendent of a service and leaves the service itself in place. The descendent is looked up in the list that the server gives for the service and deleted by the id it is listed with, so the name must match a listed id exactly, case included.
 * @param {string} serviceId The service that holds the descendent
 * @param {string} nextDescendentName The id (the name) of the next descendent to delete
 * @param {boolean} globalConfig true if the global service is the target of the operation, false otherwise. Default: false.
 * @returns {Promise<AmServiceSkeleton>} Promise resolving to the deleted descendent
 * @throws {FrodoError} If the service id is not a plain id (it is empty, `.` or `..`, or holds a backslash, `;`, `?`, `#`, `%`, a control character or a lone surrogate, or a slash that is not the one of `federation/<name>`, or starts or ends with a blank): it is refused before any request, and nothing is sent. If the service has no next descendent of that name: nothing is deleted then. A listed descendent whose id (or type) is `.` or `..`, is not a text, is empty or is blank is refused, and nothing is sent for it.
 */
export async function deleteServiceNextDescendent({
  serviceId,
  nextDescendentName,
  globalConfig = false,
  state,
}: {
  serviceId: string;
  nextDescendentName: string;
  globalConfig?: boolean;
  state: State;
}): Promise<AmServiceSkeleton> {
  try {
    debugMessage({
      message: `ServiceOps.deleteServiceNextDescendent: start, globalConfig=${globalConfig}`,
      state,
    });
    const descendents = await getServiceDescendents({
      serviceId,
      globalConfig,
      state,
    });
    const descendent = descendents.find(
      (item) => listedIdOf(item) === nextDescendentName
    );
    if (!descendent) {
      throw new FrodoError(`Descendent '${nextDescendentName}' not found`);
    }
    // read as own data properties: the api layer refuses a type or an id that names nothing
    const result = await _deleteServiceNextDescendent({
      serviceId,
      serviceType: listedIdOf(ownValueOf(descendent, '_type')) as string,
      serviceNextDescendentId: listedIdOf(descendent) as string,
      globalConfig,
      state,
    });
    debugMessage({
      message: `ServiceOps.deleteServiceNextDescendent: end`,
      state,
    });
    return result;
  } catch (error) {
    throw new FrodoError(
      `Error deleting descendent '${nextDescendentName}' of service '${serviceId}'`,
      error
    );
  }
}

/**
 * Deletes all next descendents of a service and leaves the service itself in place. Every descendent is attempted. Without a result callback the function throws one error after all were attempted, which names each descendent that could not be deleted. With a result callback each result is passed to it as it is known (a descendent that could not be deleted as an error that names it), nothing is thrown for such a descendent, and the descendents that were deleted are returned. A failure to read the descendents of the service always throws.
 * @param {string} serviceId The service that holds the descendents
 * @param {boolean} globalConfig true if the global service is the target of the operation, false otherwise. Default: false.
 * @param {ResultCallback<AmServiceSkeleton>} resultCallback Optional callback to process individual results
 * @returns {Promise<AmServiceSkeleton[]>} Promise resolving to the deleted descendents
 * @throws {FrodoError} If the service id is not a plain id (it is empty, `.` or `..`, or holds a backslash, `;`, `?`, `#`, `%`, a control character or a lone surrogate, or a slash that is not the one of `federation/<name>`, or starts or ends with a blank): it is refused before any request, nothing is deleted, the function throws also when a callback is given, and the callback is not called. If the descendents cannot be read. Without a callback, also after all descendents were attempted, naming each one that could not be deleted. A listed descendent whose id (or type) is `.` or `..`, is not a text, is empty or is blank is refused: it is not deleted and counts as one that could not be.
 */
export async function deleteServiceNextDescendents({
  serviceId,
  globalConfig = false,
  resultCallback = void 0,
  state,
}: {
  serviceId: string;
  globalConfig?: boolean;
  resultCallback?: ResultCallback<AmServiceSkeleton>;
  state: State;
}): Promise<AmServiceSkeleton[]> {
  // the failures by position in the list, so that the error names them in the order they were listed, not in the order
  // in which the deletes happened to fail
  const failures: FrodoError[] = [];
  let outcomes: { result: AmServiceSkeleton }[];
  debugMessage({
    message: `ServiceOps.deleteServiceNextDescendents: start, globalConfig=${globalConfig}`,
    state,
  });
  try {
    const descendents = await getServiceDescendents({
      serviceId,
      globalConfig,
      state,
    });
    outcomes = await Promise.all(
      descendents.map(async (descendent, index) => {
        let result: AmServiceSkeleton;
        const descendentId = listedIdOf(descendent) as string;
        try {
          result = await _deleteServiceNextDescendent({
            serviceId,
            serviceType: listedIdOf(ownValueOf(descendent, '_type')) as string,
            serviceNextDescendentId: descendentId,
            globalConfig,
            state,
          });
        } catch (error) {
          const failure = new FrodoError(
            `Error deleting descendent '${typeof descendentId === 'string' ? descendentId : '(not text)'}' of service '${serviceId}'`,
            error
          );
          if (resultCallback) resultCallback(failure);
          else failures[index] = failure;
          return undefined;
        }
        if (resultCallback) resultCallback(undefined, result);
        return { result };
      })
    );
  } catch (error) {
    throw new FrodoError(
      `Error deleting descendents of service '${serviceId}'`,
      error
    );
  }
  const errors = failures.filter((failure) => !!failure);
  if (errors.length > 0) {
    throw new FrodoError(
      `Error deleting descendents of service '${serviceId}': ${errors.map((error) => error.message).join('; ')}`,
      errors
    );
  }
  debugMessage({
    message: `ServiceOps.deleteServiceNextDescendents: end`,
    state,
  });
  return outcomes
    .filter((outcome) => !!outcome)
    .map((outcome) => outcome.result);
}

/**
 * Deletes the specified service and its descendents.
 * @param {string} serviceId The service to delete
 * @param {boolean} globalConfig true if the global service is the target of the operation, false otherwise. Default: false.
 * @returns {Promise<AmServiceSkeleton>} The deleted service
 * @throws {FrodoError} If the service id is not a plain id (it is empty, `.` or `..`, or holds a backslash, `;`, `?`, `#`, `%`, a control character or a lone surrogate, or a slash that is not the one of `federation/<name>`, or starts or ends with a blank): it is refused before any request, and nothing is sent.
 */
export async function deleteFullService({
  serviceId,
  globalConfig = false,
  state,
}: {
  serviceId: string;
  globalConfig?: boolean;
  state: State;
}) {
  try {
    debugMessage({
      message: `ServiceOps.deleteFullService: start, globalConfig=${globalConfig}`,
      state,
    });
    await deleteServiceNextDescendents({ serviceId, globalConfig, state });
    debugMessage({ message: `ServiceOps.deleteFullService: end`, state });
    return await deleteService({ serviceId, globalConfig, state });
  } catch (error) {
    throw new FrodoError(
      `Error deleting ${
        globalConfig ? 'global' : `${getCurrentRealmName(state) + ' realm'}`
      } full service config ${serviceId}`,
      error
    );
  }
}

/**
 * Deletes all services, one after the other in the order of the list. A listed service whose id is not a plain id (see `deleteFullService`) is not deleted and no request is sent for it: it counts as one service that could not be deleted, and the others are still tried. A realm that the deployment does not offer services in is not an empty realm: nothing is deleted and the error carries the code `OPERATION_NOT_AVAILABLE`.
 * @param {boolean} globalConfig true if the global service is the target of the operation, false otherwise. Default: false.
 * @return {Promise<AmServiceSkeleton[]>} a promise resolving to an array of deleted service objects
 */
export async function deleteFullServices({
  globalConfig = false,
  state,
}: {
  globalConfig: boolean;
  state: State;
}): Promise<AmServiceSkeleton[]> {
  const errors: FrodoError[] = [];
  const deleted: AmServiceSkeleton[] = [];
  debugMessage({
    message: `ServiceOps.deleteFullServices: start, globalConfig=${globalConfig}`,
    state,
  });
  try {
    // a realm that does not offer services is not an empty realm: the error of the list, with its code, is thrown
    const serviceList = await getListOfServices({ globalConfig, state });

    // one after the other, in the order of the list: the requests, the messages and the errors come in that order, and no delete
    // runs while another one is still on its way (a service may depend on the configuration of another)
    for (const serviceListItem of serviceList) {
      // the id as an own data property, read once (see `listedIdOf`): what is checked is what is sent
      const serviceId = listedIdOf(serviceListItem) as string;
      const label = typeof serviceId === 'string' ? serviceId : '(not text)';
      try {
        // refuses an id that is not a plain id before it sends a request: a refused service is one failed service
        const service = await deleteFullService({
          serviceId,
          globalConfig,
          state,
        });
        printMessage({
          message: `Deleted service '${label}'.`,
          state,
        });
        deleted.push(service);
      } catch (error) {
        if (!isUnavailableServiceError(error)) {
          errors.push(
            new FrodoError(`Error deleting service '${label}'`, error)
          );
        }
      }
    }
  } catch (error) {
    throw wrapFailure(
      `Error deleting ${
        globalConfig ? 'global' : `${getCurrentRealmName(state) + ' realm'}`
      } full service configs`,
      error
    );
  }
  if (errors.length > 0) {
    throw new FrodoError(
      `Error deleting ${globalConfig ? 'global' : `${getCurrentRealmName(state) + ' realm'}`} full service configs: ${errors.map((error) => error.message).join('; ')}`,
      errors
    );
  }
  debugMessage({ message: `ServiceOps.deleteFullServices: end`, state });
  return deleted.filter((service) => !!service);
}

/**
 * Export service. The response can be saved to file as is.
 * @param serviceId service id/name
 * @param {boolean} globalConfig true if the global service is the target of the operation, false otherwise. Default: false.
 * @returns {Promise<ServiceExportInterface>} Promise resolving to a ServiceExportInterface object.
 */
export async function exportService({
  serviceId,
  globalConfig = false,
  state,
}: {
  serviceId: string;
  globalConfig: boolean;
  state: State;
}): Promise<ServiceExportInterface> {
  try {
    debugMessage({
      message: `ServiceOps.exportService: start, globalConfig=${globalConfig}`,
      state,
    });
    const exportData = createServiceExportTemplate({ state });
    const service = await getService({ serviceId, globalConfig, state });
    service.nextDescendents = await getServiceDescendents({
      serviceId,
      globalConfig,
      state,
    });
    service.location = globalConfig ? 'global' : state.getRealm();
    exportData.service[serviceId] = service;
    debugMessage({ message: `ServiceOps.exportService: end`, state });
    return exportData;
  } catch (error) {
    throw new FrodoError(
      `Error exporting ${
        globalConfig ? 'global' : `${getCurrentRealmName(state) + ' realm'}`
      } service ${serviceId}`,
      error
    );
  }
}

/**
 * Export all services. A realm that the deployment does not offer services in has none to export: the export holds none, and a debug message says that the list was skipped.
 * @param {boolean} globalConfig true if the global service is the target of the operation, false otherwise. Default: false.
 * @param {ResultCallback<FullService>} resultCallback Optional callback to process individual results. With a callback, a service that cannot be read is passed to it as an error that names the service and is left out of the export; without one the export fails.
 */
export async function exportServices({
  globalConfig = false,
  resultCallback = void 0,
  state,
}: {
  globalConfig: boolean;
  resultCallback?: ResultCallback<FullService>;
  state: State;
}): Promise<ServiceExportInterface> {
  debugMessage({
    message: `ServiceOps.exportServices: start, globalConfig=${globalConfig}`,
    state,
  });
  let indicatorId: string;
  try {
    const exportData = createServiceExportTemplate({ state });
    // a realm that does not offer services has none to export
    const services = await skipWhenNotAvailable({
      run: () => getFullServices({ globalConfig, resultCallback, state }),
      fallback: [] as FullService[],
      caller: 'ServiceOps.exportServices',
      what: 'reading the services',
      state,
    });
    indicatorId = createProgressIndicator({
      total: services.length,
      message: `Exporting ${globalConfig ? 'global' : `${getCurrentRealmName(state) + ' realm'}`} services...`,
      state,
    });
    for (const service of services) {
      updateProgressIndicator({
        id: indicatorId,
        message: `Exporting ${globalConfig ? 'global' : `${getCurrentRealmName(state) + ' realm'}`} service ${
          service._id
        }`,
        state,
      });
      service.location = globalConfig ? 'global' : state.getRealm();
      exportData.service[service._type._id] = service;
    }
    stopProgressIndicator({
      id: indicatorId,
      message: `Exported ${services.length} ${
        globalConfig ? 'global' : `${getCurrentRealmName(state) + ' realm'}`
      } services.`,
      state,
    });
    debugMessage({ message: `ServiceOps.exportServices: end`, state });
    return exportData;
  } catch (error) {
    stopProgressIndicator({
      id: indicatorId,
      message: `Error exporting ${globalConfig ? 'global' : `${getCurrentRealmName(state) + ' realm'}`} services.`,
      status: 'fail',
      state,
    });
    throw new FrodoError(
      `Error exporting ${globalConfig ? 'global' : `${getCurrentRealmName(state) + ' realm'}`} services`,
      error
    );
  }
}

/**
 * Imports a single service using a reference to the service and a file to read the data from. Optionally clean (remove) an existing service first. The top-level `enabled` switch of an entry is written as the entry holds it: an entry exported as disabled is sent as disabled, and an entry without `enabled` is sent without it (none is added). Each next descendent is written with its own PUT, and its own `enabled` is sent as it is.
 * @param {string} serviceId The service id/name to add
 * @param {ServiceExportInterface} importData The service configuration export data to import
 * @param {ServiceImportOptions} options Import options
 * @returns {Promise<AmServiceSkeleton>} A promise resolving to a service object
 */
export async function importService({
  serviceId,
  importData,
  options = {
    clean: false,
    global: false,
    realm: false,
  },
  state,
}: {
  serviceId: string;
  importData: ServiceExportInterface;
  options: ServiceImportOptions;
  state: State;
}): Promise<AmServiceSkeleton> {
  try {
    debugMessage({
      message: `ServiceOps.importService: start, global=${options.global}, realm=${options.realm}`,
      state,
    });
    const serviceData = importData.service[serviceId];
    let result: AmServiceSkeleton;
    if (
      options.global ||
      (!options.realm && serviceData.location === 'global')
    ) {
      result = await putFullService({
        serviceId,
        fullServiceData: serviceData,
        clean: options.clean,
        globalConfig: true,
        state,
      });
      debugMessage({ message: `ServiceOps.importService: end`, state });
      return result;
    }
    if (
      options.realm ||
      (!options.global && serviceData.location === state.getRealm())
    ) {
      result = await putFullService({
        serviceId,
        fullServiceData: serviceData,
        clean: options.clean,
        globalConfig: false,
        state,
      });
      debugMessage({ message: `ServiceOps.importService: end`, state });
      return result;
    }
    throw new FrodoError(
      `Nothing to do! If the service you are attempting to import is a global service, make sure to specify so explicitly or if the service was exported from a different realm, make sure to explicitly specify to import into the current realm. Current options:\nExplicitly import into current realm: ${options.realm}\nExported from realm: ${serviceData.location}\nGlobal service: ${options.global}`
    );
  } catch (error) {
    throw new FrodoError(`Error importing service ${serviceId}`, error);
  }
}

/**
 * Imports multiple services from the same file. Optionally clean (remove) existing services first. The top-level `enabled` switch of an entry is written as the entry holds it: an entry exported as disabled is sent as disabled, and an entry without `enabled` is sent without it (none is added). Each next descendent is written with its own PUT, and its own `enabled` is sent as it is.
 * Every service is tried: a service that cannot be imported does not stop the others.
 * @param {ServiceExportInterface} importData The service configuration export data to import
 * @param {ServiceImportOptions} options Import options
 * @param {ResultCallback<AmServiceSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every service is passed to it as it happens (a failed service as an error that names it) and a failed service does not throw: the services that could be imported are returned. A service of the file that does not belong to the target (another realm, or global when importing into the realm) is not imported and not reported. Without it, the failures are collected and thrown as one error after every service was tried.
 * @returns {Promise<AmServiceSkeleton[]>} A promise resolving to an array of service objects
 */
export async function importServices({
  importData,
  options = {
    clean: false,
    global: false,
    realm: false,
  },
  resultCallback = void 0,
  state,
}: {
  importData: ServiceExportInterface;
  options: ServiceImportOptions;
  resultCallback?: ResultCallback<AmServiceSkeleton>;
  state: State;
}): Promise<AmServiceSkeleton[]> {
  debugMessage({
    message: `ServiceOps.importServices: start, global=${options.global}, realm=${options.realm}`,
    state,
  });
  try {
    const result = await putFullServices({
      serviceEntries: Object.entries(importData.service),
      clean: options.clean,
      globalConfig: options.global,
      realmConfig: options.realm,
      resultCallback,
      state,
    });
    debugMessage({ message: `ServiceOps.importServices: end`, state });
    return result;
  } catch (error) {
    throw new FrodoError(`Error importing services`, error);
  }
}

// ── The services as a file set ──────────────────────────────────────────────────────────────────────────────────────

/**
 * The services in the registry of the configuration types. A type of the realms, static, offered by every deployment (the services
 * are a part of the configuration of AM). The order numbers are the place of the type in the Cloud list of the full pull (the 27th)
 * and in the list of static types that the full static pull and push share (the 27th), in tens.
 */
export const servicesConfigType: ConfigTypeDescriptor = {
  key: 'services',
  scope: 'realm',
  isStatic: true,
  deployments: ['cloud', 'forgeops', 'classic'],
  exportOrder: 270,
  importOrder: 270,
  pull: pullServicesConfig,
  push: pushServicesConfig,
  secrets: 'replace',
};

/** The services that a pull never writes: the tenant keeps what they hold in the realm itself. */
const SERVICES_NOT_PULLED = ['DataStoreService'];

/** The members of a selection that the services take: a service is named by its id, and it has no name that a selection can match. */
const ID_ONLY = ['id'] as const;

/** A service that a realm listed and that could not be read: its id, and why. */
type ServiceFailure = { id: string; error: unknown };

/**
 * What the tenant answered for one realm of a pull of the services: the services of the realm and those that could not be read, a
 * realm that does not offer services, or why the realm could not be read.
 */
type ServicesOfRealm =
  | {
      realm: string;
      services: unknown[];
      failed?: ServiceFailure[];
      offered?: boolean;
      /** the entries of the list of the realm, which a selection looks at to tell whether the realm lists the service that it names */
      listed?: unknown[];
    }
  | { realm: string; error: unknown };

/**
 * Judge an id of a service or of a next descendent: the one rule of both the pull and the push, so that a pull never writes a file
 * that a push would refuse. The id is put into the path of the request that writes it (`services/<id>`,
 * `services/<id>/<type>/<descendent id>`), so it must be one name: a slash, a backslash, `?`, `#`, `%`, `.`, `..`, a name that begins
 * with `;`, a control character or a blank at an end would reach the tenant as more than one segment, a query or an escape, and an
 * id that holds `${` would be read as a placeholder. The finding it gives never holds the id in its message.
 * @param {string} id the `_type._id` of a service, or the `_id` or the `_type._id` of a next descendent
 * @returns {PullFinding | undefined} the finding that refuses the id, or undefined when the id is one name that a request can hold
 */
function refusalOfServiceId(id: string): PullFinding | undefined {
  return refusalOfListId(id, '');
}

/**
 * The finding of the split of the services of one realm, made the finding of a pull of every realm: the id names the realm folder
 * and then the object, and a finding that has no id says which realm it is about.
 * @param {PullFinding} finding a finding of the split of the services of one realm
 * @param {string} realmFolder the folder of the realm
 * @returns {PullFinding} the finding with `<realm folder>/<id>` for its id (`firstId` too)
 */
function inRealmFinding(
  finding: PullFinding,
  realmFolder: string
): PullFinding {
  const result: PullFinding = { ...finding };
  if (finding.id === undefined) {
    result.message = `${finding.message} (in the realm ${realmFolder})`;
  } else {
    result.id = `${realmFolder}/${finding.id}`;
  }
  if (finding.firstId !== undefined) {
    result.firstId = `${realmFolder}/${finding.firstId}`;
  }
  return result;
}

/** What `splitServicesOfRealm` leaves of one realm. */
type ServicesSplit = {
  files: VirtualFile[];
  findings: PullFinding[];
  /** true when every service that the realm listed has its files: the folder is owned only then */
  complete: boolean;
};

/**
 * Split the services of one realm into the files of a file set, and say what could not be written. The id of a service is the id of
 * its type, `_type._id`; the services are taken in the ordinal order of their ids, and so are the descendents of a service (by `_id`),
 * so that the same services give the same files whatever order the tenant answered in. Pure: the services are not changed.
 * @param {string} realmFolder the folder of the realm below `realms`
 * @param {unknown[]} services what the tenant answered for the realm, one entry for each service with its next descendents
 * @param {ServiceFailure[]} failed the services that the realm listed and that could not be read
 * @returns {ServicesSplit} the files, the findings (the ids are `<realm folder>/<id>`), and whether nothing is missing
 */
function splitServicesOfRealm({
  realmFolder,
  services,
  failed,
  names: variables,
}: {
  realmFolder: string;
  services: unknown[];
  failed: ServiceFailure[];
  names: ReferenceNamer;
}): ServicesSplit {
  const folder = `realms/${realmFolder}/services`;
  const files: VirtualFile[] = [];
  const findings: PullFinding[] = [];
  let complete = true;
  const missing = (finding: PullFinding) => {
    findings.push(finding);
    complete = false;
  };
  for (const { id, error } of failed) {
    missing({
      kind: 'unreadable',
      id: `${realmFolder}/${id}`,
      message: `the service could not be read${statusWords(error)}`,
    });
  }
  const entries: { id: string; service: Record<string, unknown> }[] = [];
  for (const service of services) {
    const type = isJsonObject(service) ? service._type : undefined;
    const id = isJsonObject(type) ? type._id : undefined;
    if (!isJsonObject(service) || typeof id !== 'string' || id === '') {
      missing(
        inRealmFinding(
          {
            kind: 'unreadable',
            message:
              'an entry of the answer is not a service that holds the id of its type as a text',
          },
          realmFolder
        )
      );
      continue;
    }
    if (SERVICES_NOT_PULLED.includes(id)) {
      findings.push({
        kind: 'notice',
        id: `${realmFolder}/${id}`,
        message: 'this service is never written to a file set',
      });
      continue;
    }
    const refusal = refusalOfServiceId(id);
    if (refusal) {
      missing(inRealmFinding(refusal, realmFolder));
      continue;
    }
    entries.push({ id, service });
  }
  entries.sort((a, b) => compareOrdinal(a.id, b.id));
  const { names, collisions, refused } = assignFileNames(
    entries.map(({ id }) => id),
    (id) => nameInFolder(id)
  );
  for (const { id, firstId } of collisions) {
    missing({
      kind: 'collision',
      id: `${realmFolder}/${id}`,
      firstId: `${realmFolder}/${firstId}`,
      message: 'another service has the same file name',
    });
  }
  for (const { id } of refused) {
    missing({
      kind: 'refused',
      id: `${realmFolder}/${id}`,
      message: 'its id does not give a name that a file can have',
    });
  }
  // a file of a service or of a next descendent, with the notices of the rule for secrets about it
  const serviceFile = ({
    path,
    object,
    id,
    name,
  }: {
    path: string;
    object: object;
    id: string;
    name: string;
  }): VirtualFile => {
    const told: string[] = [];
    const file = fileOfObject({
      path,
      object,
      keepRev: true,
      keepModifiedProperties: false,
      type: servicesConfigType,
      realm: realmFolder,
      name,
      names: variables,
      tell: (message) => told.push(message),
    });
    for (const message of told) {
      findings.push({ kind: 'notice', id, message });
    }
    return file;
  };
  // the file of one service and the folder of the descendents of another are one path on a file system that ignores case
  const fileKeys = new Map<string, string>();
  const folderKeys = new Map<string, string>();
  for (const { id, service } of entries) {
    const name = names.get(id);
    if (name === undefined) continue;
    const descendents = service.nextDescendents;
    const hasDescendents = Array.isArray(descendents) && descendents.length > 0;
    const fileKey = sameOnAnyFileSystem(`${name}.json`);
    const folderKey = sameOnAnyFileSystem(name);
    const clash =
      folderKeys.get(fileKey) ??
      (hasDescendents ? fileKeys.get(folderKey) : undefined);
    if (clash !== undefined) {
      missing({
        kind: 'collision',
        id: `${realmFolder}/${id}`,
        firstId: `${realmFolder}/${clash}`,
        message: 'another service has the same file name',
      });
      continue;
    }
    fileKeys.set(fileKey, id);
    if (hasDescendents) folderKeys.set(folderKey, id);
    const object: Record<string, unknown> = { ...service };
    delete object.nextDescendents;
    delete object.location;
    try {
      files.push(
        serviceFile({
          path: `${folder}/${name}.json`,
          object,
          id: `${realmFolder}/${id}`,
          name: id,
        })
      );
    } catch (error) {
      missing({
        kind: 'refused',
        id: `${realmFolder}/${id}`,
        message:
          error instanceof SecretRefusal
            ? error.message
            : 'the service cannot be turned into a file',
      });
      continue;
    }
    if (descendents === undefined || descendents === null) continue;
    if (!Array.isArray(descendents)) {
      missing({
        kind: 'refused',
        id: `${realmFolder}/${id}`,
        message: 'its next descendents are not a list',
      });
      continue;
    }
    const wanted: { id: string; descendent: Record<string, unknown> }[] = [];
    for (const descendent of descendents) {
      const descendentId = isJsonObject(descendent)
        ? descendent._id
        : undefined;
      if (
        !isJsonObject(descendent) ||
        typeof descendentId !== 'string' ||
        descendentId === ''
      ) {
        missing({
          kind: 'unreadable',
          id: `${realmFolder}/${id}`,
          message: 'a next descendent holds no _id that is a text',
        });
        continue;
      }
      const descendentType = typeIdOf(descendent);
      const refusalOfDescendent =
        refusalOfServiceId(descendentId) ??
        (descendentType === undefined
          ? undefined
          : refusalOfServiceId(descendentType));
      if (refusalOfDescendent) {
        missing({
          ...refusalOfDescendent,
          id: `${realmFolder}/${id}/${descendentId}`,
        });
        continue;
      }
      wanted.push({ id: descendentId, descendent });
    }
    wanted.sort((a, b) => compareOrdinal(a.id, b.id));
    const named = assignFileNames(
      wanted.map((entry) => entry.id),
      (descendentId) => nameInFolder(descendentId)
    );
    for (const { id: descendentId, firstId } of named.collisions) {
      missing({
        kind: 'collision',
        id: `${realmFolder}/${id}/${descendentId}`,
        firstId: `${realmFolder}/${id}/${firstId}`,
        message:
          'another next descendent of the service has the same file name',
      });
    }
    for (const { id: descendentId } of named.refused) {
      missing({
        kind: 'refused',
        id: `${realmFolder}/${id}/${descendentId}`,
        message: 'its id does not give a name that a file can have',
      });
    }
    for (const { id: descendentId, descendent } of wanted) {
      const descendentName = named.names.get(descendentId);
      if (descendentName === undefined) continue;
      try {
        files.push(
          serviceFile({
            path: `${folder}/${name}/${descendentName}.json`,
            object: descendent,
            id: `${realmFolder}/${id}/${descendentId}`,
            name: `${id}.${descendentId}`,
          })
        );
      } catch (error) {
        missing({
          kind: 'refused',
          id: `${realmFolder}/${id}/${descendentId}`,
          message:
            error instanceof SecretRefusal
              ? error.message
              : 'the next descendent cannot be turned into a file',
        });
      }
    }
  }
  return { files, findings, complete };
}

/**
 * Split what the tenant answered for each realm into a file set, and say what could not be written. Pure: no tenant, no file, no
 * output, and the answers are not changed.
 * - A realm that is not a name or a path of names (`..`, `a%2fb`, `;x`, `${x}`) is a `refused` finding and leaves no
 *   file. A realm whose read failed is an `unreadable` finding with the status of the answer, and a realm that does not
 *   offer services is a `notice` finding: neither leaves a file or an owned folder, so that a caller that cleans owned
 *   folders has nothing to remove for it. A realm whose folder is the folder of an earlier realm on a file system that ignores
 *   case or Unicode form is a `collision` finding and leaves nothing.
 * - The services of a realm are split by `splitServicesOfRealm`. The realm owns its folder of services only when every service
 *   that it listed has its files.
 * - Given a selection, the answers hold only the service that it names, so the split keeps what it gives for that service, and a
 *   realm that was read and lists no service that the selection names is one `unreadable` finding (see `notFoundInRealm`). The
 *   file set owns no folder, as a read that was narrowed to the services that were named cannot say what the tenant no longer has.
 * @param {ServicesOfRealm[]} answers what the tenant answered, realm by realm
 * @param {ObjectSelector} select Optional. A selection, as `checkSelector` of the engine made it. Default: none, and the pull is the pull of every service
 * @returns {PullResult} the file set of every realm that was read, and the findings, realm by realm in the order given
 */
function splitServicesOfRealms(
  answers: ServicesOfRealm[],
  select?: ObjectSelector
): PullResult {
  const files: VirtualFile[] = [];
  const ownedFolders: string[] = [];
  const findings: PullFinding[] = [];
  const firstOfFolder = new Map<string, string>();
  // one namer for the variables of the pull
  const variables = createVariableNames();
  for (const answer of answers) {
    const realmFolder = realmFolderIfName(answer.realm);
    if (realmFolder === undefined) {
      findings.push({
        kind: 'refused',
        id: answer.realm,
        message: noFolderWords(answer.realm),
      });
      continue;
    }
    if ('error' in answer) {
      findings.push({
        kind: 'unreadable',
        id: realmFolder,
        message: `the realm could not be read${statusWords(answer.error)}`,
      });
      continue;
    }
    if (answer.offered === false) {
      findings.push({
        kind: 'notice',
        id: realmFolder,
        message: 'the realm does not offer this type of object',
      });
      continue;
    }
    // only a realm that leaves files or an owned folder can collide: one that failed or does not offer services leaves none
    const key = sameOnAnyFileSystem(`realms/${realmFolder}`);
    const first = firstOfFolder.get(key);
    if (first !== undefined) {
      findings.push({
        kind: 'collision',
        id: realmFolder,
        firstId: first,
        message: 'another realm has the same file name',
      });
      continue;
    }
    firstOfFolder.set(key, realmFolder);
    const result = splitServicesOfRealm({
      realmFolder,
      services: answer.services,
      failed: answer.failed ?? [],
      names: variables,
    });
    files.push(...result.files);
    if (result.complete && select === undefined) {
      ownedFolders.push(`realms/${realmFolder}/services`);
    }
    findings.push(...result.findings);
    // a realm that was read and lists no service that the selection names is told so; the realms that were not read have said why
    if (select !== undefined) {
      const missing = notFoundInRealm(select, realmFolder, answer.listed ?? []);
      if (missing) findings.push(missing);
    }
  }
  return { fileSet: buildFileSet({ files, ownedFolders }), findings };
}

/**
 * Split the services that a tenant answered into a file set: a file for each service in the folder of its realm, and a file for each
 * of its next descendents in the folder of the service. Pure: it reads no tenant and no file, and prints nothing. See
 * `pullServicesConfig` for what the files hold and what a finding is.
 * @param {Record<string, unknown[]>} services what the tenant answered for each realm, as `getFullServices` gives the services of a realm; they are not changed
 * @returns {PullResult} the file set, and the findings (the ids are `<realm folder>/<id>`)
 */
export function splitServicesConfig({
  services,
}: {
  services: Record<string, unknown[]>;
}): PullResult {
  return splitServicesOfRealms(
    Object.entries(services).map(([realm, list]) => ({
      realm,
      services: list,
    }))
  );
}

/**
 * The services of one realm of a file set, read for a push: one result for each file of a service, or for a folder of descendents that
 * has no file of its service.
 * @property {string} id the id of the service: the `_type._id` of its JSON; the path of the file when the file could not be used
 * @property {string} path the path of the file (or of the folder, for a folder of descendents without a file)
 * @property {FullService} service Optional. The service with its next descendents attached, with the placeholders filled; not there when the file could not be used
 * @property {Error} error Optional. Why the file could not be used; never holds the id or a value of the file
 * @property {boolean} selected Optional. Only for a read that was given a selection and failed: true when the file holds the service that the selection names and failed after that (a file of its descendents could not be used, or another selected file holds its id), so that the error is about the selected service. Never set otherwise
 * @property {string} skipped Optional. Only for a read of a realm that was given a selection: why a file that could not be used is left alone, because the service that was selected was found in another file of the realm. Never set otherwise
 */
type ServiceRead = {
  id: string;
  path: string;
  service?: FullService;
  error?: Error;
  selected?: boolean;
  skipped?: string;
};

/**
 * Read one JSON file of the folders of the services as an object that holds `_type._id`, or the reason that it cannot be used.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} path the path of the file
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<Record<string, unknown>>} the data of the file, with the placeholders filled
 * @throws {FrodoError} if the file cannot be read or parsed, or is not a JSON object
 */
async function readServiceFile({
  reader,
  path,
  state,
}: {
  reader: FileSetReader;
  path: string;
  state: State;
}): Promise<Record<string, unknown>> {
  const data = await readFileSetJson({ reader, path, state });
  if (data === undefined) {
    throw new FrodoError(`The file ${path} is gone.`);
  }
  if (!isJsonObject(data)) {
    throw new FrodoError(`The file ${path} does not hold a JSON object.`);
  }
  return data;
}

/** The id of the type of a service or of a next descendent, if it holds one that is a text that is not empty. */
function typeIdOf(data: Record<string, unknown>): string | undefined {
  const type = data._type;
  const id = isJsonObject(type) ? type._id : undefined;
  return typeof id === 'string' && id !== '' ? id : undefined;
}

/**
 * Refuse, on a push, an id that {@link refusalOfServiceId} refuses (the rule that a pull uses too). The message names the file and
 * never the id.
 * @param {string} id the id: the `_type._id` of a service, or the `_id` or the `_type._id` of a next descendent
 * @param {string} path the path of the file that holds it
 * @throws {FrodoError} if the id is not one name
 */
function refuseIdThatIsNotOneName(id: string, path: string): void {
  const refusal = refusalOfServiceId(id);
  if (refusal) {
    throw new FrodoError(`The file ${path}: ${refusal.message}.`);
  }
}

/**
 * Read the files of the services of one realm of a file set: every `*.json` file of the folder `realms/<realm folder>/services`, in
 * the order of the names, with the `*.json` files of the folder of the same name as its next descendents. The id of a service is the
 * `_type._id` of its JSON. A file or a folder that cannot be used is a result of its own, with the path and the error, which never
 * holds an id of the file or a reference; the other files are still read.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} realmFolder the folder of the realm below `realms`
 * @param {State} state the state, which holds the values of the placeholders
 * @param {ObjectSelector} select Optional. A selection, as `selectorOrThrow` of the engine made it. Every file is read, its placeholders are filled and its id is checked as they are for the whole folder, and then the service that it holds is matched: a file whose service the selection does not name has no result, is not looked at for a duplicate id, and the files of its descendents are not read. The error of a file that fails after its service was matched has `selected` set, as it is about the selected service. Default: none, and every file has its result
 * @returns {Promise<ServiceRead[]>} one result for each file of a service, and one for each folder of descendents without a file of its service
 * @throws {Error} if the reader cannot list the folder of the services: the error of the reader, as a copy without the request that failed
 */
async function readServicesOfRealmFolder({
  reader,
  realmFolder,
  state,
  select,
}: {
  reader: FileSetReader;
  realmFolder: string;
  state: State;
  select?: ObjectSelector;
}): Promise<ServiceRead[]> {
  const folder = `realms/${realmFolder}/services`;
  let entries: Awaited<ReturnType<FileSetReader['listDirectory']>>;
  try {
    entries = await listFolderAsSpelled(reader, folder);
  } catch (error) {
    // the error of a reader on a remote store holds its request, with its headers (a bearer token) and its body
    throw withoutRequest(error);
  }
  const names = (entries ?? []).map((entry) => entry);
  const jsonFiles = names
    .filter((entry) => !entry.isDirectory && entry.name.endsWith('.json'))
    .map((entry) => entry.name)
    .sort(compareOrdinal);
  const folders = names
    .filter((entry) => entry.isDirectory)
    .map((entry) => entry.name)
    .sort(compareOrdinal);
  const reads: ServiceRead[] = [];
  const idsSeen = new Map<string, string>();
  const fileStems = new Set<string>();
  for (const file of jsonFiles) {
    const path = `${folder}/${file}`;
    const stem = file.slice(0, -'.json'.length);
    fileStems.add(stem);
    // whether the service of the file is the one that the selection names; set only when a selection was given
    let isMine = false;
    try {
      const service = (await readServiceFile({
        reader,
        path,
        state,
      })) as FullService;
      const id = typeIdOf(service);
      if (id === undefined) {
        throw new FrodoError(
          `The file ${path} holds no _type._id that is a text.`
        );
      }
      refuseIdThatIsNotOneName(id, path);
      if (select !== undefined) {
        // a file that holds a service that is not selected is read as every file is, and then left out: nothing is done for it
        if (!isSelected(select, { id })) continue;
        isMine = true;
      }
      const earlier = idsSeen.get(id);
      if (earlier !== undefined) {
        throw new FrodoError(
          `The file ${path} holds the service of the file ${earlier}: the service is not pushed twice.`
        );
      }
      if (Object.hasOwn(service, 'nextDescendents')) {
        const member: unknown = service.nextDescendents;
        // an empty list says no more than an absent member and a file of the commands can hold one: it is dropped, and the
        // descendents of the service are the files of its folder; any other value is refused
        if (!Array.isArray(member) || member.length > 0) {
          throw new FrodoError(
            `The file ${path} holds a nextDescendents member: the next descendents of a service are the files of its folder.`
          );
        }
        delete service.nextDescendents;
      }
      idsSeen.set(id, path);
      const descendents: Record<string, unknown>[] = [];
      if (folders.includes(stem)) {
        const subEntries =
          (await reader.listDirectory(`${folder}/${stem}`)) ?? [];
        const seen = new Set<string>();
        for (const name of subEntries
          .filter((entry) => !entry.isDirectory && entry.name.endsWith('.json'))
          .map((entry) => entry.name)
          .sort(compareOrdinal)) {
          const descendentPath = `${folder}/${stem}/${name}`;
          const descendent = await readServiceFile({
            reader,
            path: descendentPath,
            state,
          });
          const descendentId = descendent._id;
          const descendentType = typeIdOf(descendent);
          if (
            typeof descendentId !== 'string' ||
            descendentId === '' ||
            descendentType === undefined
          ) {
            throw new FrodoError(
              `The file ${descendentPath} holds no _id and _type._id that are texts.`
            );
          }
          refuseIdThatIsNotOneName(descendentId, descendentPath);
          refuseIdThatIsNotOneName(descendentType, descendentPath);
          const key = `${descendentType}\u0000${descendentId}`;
          if (seen.has(key)) {
            throw new FrodoError(
              `The file ${descendentPath} holds a next descendent that another file of the folder holds as well.`
            );
          }
          seen.add(key);
          descendents.push(descendent);
        }
      }
      if (descendents.length > 0) service.nextDescendents = descendents;
      reads.push({ id, path, service });
    } catch (error) {
      // the error of a reader on a remote store holds its request, with its headers (a bearer token) and its body
      reads.push({
        id: path,
        path,
        error: withoutRequest(error),
        ...(isMine ? { selected: true } : {}),
      });
    }
  }
  for (const name of folders) {
    if (fileStems.has(name)) continue;
    const path = `${folder}/${name}`;
    let holdsDescendents: boolean;
    try {
      holdsDescendents = ((await reader.listDirectory(path)) ?? []).some(
        (entry) => !entry.isDirectory && entry.name.endsWith('.json')
      );
    } catch (error) {
      reads.push({
        id: path,
        path,
        error: new FrodoError(
          `Error listing the folder ${path}`,
          withoutRequest(error)
        ),
      });
      continue;
    }
    if (holdsDescendents) {
      reads.push({
        id: path,
        path,
        error: new FrodoError(
          `The folder ${path} holds next descendents and there is no file of their service: ${name}.json.`
        ),
      });
    }
  }
  return reads;
}

/** The services of one realm of a file set, read for a push. */
type ServiceRealmFiles = {
  realm: string;
  realmFolder?: string;
  reads: ServiceRead[];
  error?: FrodoError;
};

/**
 * Read the files of the services of the realms of a file set: the realm that was asked for, or every folder below `realms`. The root
 * realm of a Cloud deployment is never visited. A realm that is not a name reaches nothing, and a realm whose folder the reader cannot
 * list is a result with the error; the other realms are still read.
 *
 * Given a selection, every file of a realm is listed and read as it is without one, and only the file of the selected service is used
 * (see `readServicesOfRealmFolder`): the files of its descendents are read only for it. A file that cannot be used is left as it is,
 * with its error, unless the service that was selected is in another file of the realm, and then it has `skipped`. A realm in which
 * no file holds the service that the selection names, and none failed, is a result with an error, which says so.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} realm Optional. The one realm to read; none, or the default key, means every realm that the file set has a folder for
 * @param {State} state the state, which holds the values of the placeholders
 * @param {ObjectSelector} select Optional. A selection of the service to read, as `selectorOrThrow` of the engine made it. Default: none, and every file is used
 * @param {RealmOrder} order Optional. The order of the realms when no one realm was asked for (see `realmsOfTree`). Default: the order of the names of the realms
 * @returns {Promise<ServiceRealmFiles[]>} one result for each realm that was visited
 * @throws {Error} if the reader cannot list the folder `realms`: the error of the reader, as a copy without the request that failed
 */
async function readServiceRealms({
  reader,
  realm,
  state,
  select,
  order,
}: {
  reader: FileSetReader;
  realm?: string;
  state: State;
  select?: ObjectSelector;
  order?: RealmOrder;
}): Promise<ServiceRealmFiles[]> {
  const results: ServiceRealmFiles[] = [];
  for (const visit of await realmsToVisit({
    realm,
    realmNames: () => realmsOfTree(reader, order, state),
    state,
  })) {
    const realmFolder = realmFolderIfName(visit);
    if (realmFolder === undefined) {
      results.push({
        realm: visit,
        reads: [],
        error: new FrodoError(noFolderSentence(visit)),
      });
      continue;
    }
    try {
      const lists = [
        {
          reads: await readServicesOfRealmFolder({
            reader,
            realmFolder,
            state,
            select,
          }),
        },
      ];
      if (select !== undefined) {
        const why = settleSelectionOfRealm(lists, select, 'service');
        if (why !== undefined) {
          results.push({
            realm: visit,
            realmFolder,
            reads: lists[0].reads,
            error: why,
          });
          continue;
        }
      }
      results.push({ realm: visit, realmFolder, reads: lists[0].reads });
    } catch (error) {
      // readServicesOfRealmFolder leaves the request out of every error that it throws
      results.push({
        realm: visit,
        realmFolder,
        reads: [],
        error: new FrodoError(
          `Error reading the files of the realm ${realmFolder}`,
          error
        ),
      });
    }
  }
  return results;
}

/**
 * Merge a file set back into the services of every realm that it has a folder for: the files of the services of each realm are read
 * in the order of their names, and the files of the folder of a service are attached to it as its next descendents. The id of a
 * service is the `_type._id` that its JSON holds, never the name of its file. A `nextDescendents` member of a file that is an empty
 * list is dropped, as if the file had none; any other value of it makes the file one that cannot be used. A file that cannot be used
 * is a result of its own with its path and the error, which never holds the id that the JSON holds. Pure but for what the reader
 * reads.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} realm Optional. The one realm to read; every realm that the file set has a folder for when it is left out
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<Record<string, ServiceRead[]>>} the services of each realm, with the service of each file that could be used; a realm that could not be read as a whole has one result with its error
 * @throws {Error} if the reader cannot list the folder `realms`
 */
export async function mergeServicesConfig({
  reader,
  realm,
  state,
}: {
  reader: FileSetReader;
  realm?: string;
  state: State;
}): Promise<Record<string, ServiceRead[]>> {
  const merged: [string, ServiceRead[]][] = [];
  for (const files of await readServiceRealms({ reader, realm, state })) {
    merged.push([
      files.realm,
      files.error
        ? [
            {
              id: files.realmFolder ?? files.realm,
              path: files.realmFolder ?? files.realm,
              error: files.error,
            },
          ]
        : files.reads,
    ]);
  }
  return Object.fromEntries(merged);
}

/**
 * Pull the services: for every realm that is visited, read the services of the realm (the list, and for each service one read of the
 * service and one of its descendents) and split them (see the facade method `pullServicesConfig`). A realm whose read fails is the
 * finding of that realm and gives no file set for it: an empty file set would own the folder, and a caller that cleans an owned folder
 * would remove every service that it holds.
 * Given a selection, the list of the services of each realm is read as it is, and only the service that the selection names is read
 * (one read of the service and one of its descendents), by the id that the list holds for it.
 * @param {object} options the options
 * @param {string} options.realm Optional. The one realm to pull; every realm of the deployment when it is left out
 * @param {ObjectSelector} options.select Optional. The service to put into the file set (see the facade method `pullServicesConfig`); every service when it is left out. It counts only when the options hold it themselves
 * @param {State} options.state the state
 * @returns {Promise<PullResult>} the file set, and the findings
 */
export async function pullServicesConfig(options: {
  realm?: string;
  select?: ObjectSelector;
  state: State;
}): Promise<PullResult> {
  const { realm, state } = options;
  // the selection is checked first: one that is refused is the whole answer, and nothing is sent. The services take an id only
  const { selector, refused } = selectionOfPull(options, ID_ONLY);
  if (refused !== undefined) return refused;
  if (isCloudRootRealm({ realm, state })) {
    return {
      fileSet: buildFileSet({ files: [], ownedFolders: [] }),
      findings: [
        {
          kind: 'notice',
          id: 'root',
          message:
            'the root realm of a Cloud deployment has no objects of this type',
        },
      ],
    };
  }
  let visits: string[];
  try {
    visits = await realmsToVisit({
      realm,
      realmNames: async () =>
        (await getRealms({ state })).map((r) => listedRealm(r) as string),
      state,
    });
  } catch (error) {
    // the list of realms is the one read that no realm can stand for: the finding names the list, and nothing was read
    return {
      fileSet: buildFileSet({ files: [], ownedFolders: [] }),
      findings: [
        {
          kind: 'unreadable',
          id: 'realms',
          message: `the list of realms could not be read${statusWords(error)}`,
        },
      ],
    };
  }
  const answers: ServicesOfRealm[] = [];
  for (const visit of visits) {
    // a realm that is not a name is not read: the split says so
    if (realmFolderIfName(visit) === undefined) {
      answers.push({ realm: visit, error: undefined });
      continue;
    }
    try {
      answers.push(
        await inRealm({
          realm: visit,
          state,
          work: async (): Promise<ServicesOfRealm> => {
            let list: AmServiceSkeleton[];
            try {
              list = await getListOfServices({ globalConfig: false, state });
            } catch (error) {
              // a realm that the deployment does not offer services in is not a realm without services
              if (isOperationNotAvailable(error)) {
                return { realm: visit, services: [], offered: false };
              }
              throw error;
            }
            const services: unknown[] = [];
            const failed: ServiceFailure[] = [];
            await Promise.all(
              // a selection reads only the service that it names: the list holds the id that a service is read by
              list
                .filter(
                  (item) =>
                    selector === undefined || isSelectedEntry(selector, item)
                )
                .map(async (item) => {
                  try {
                    const full = await readFullService({
                      serviceId: item._id,
                      globalConfig: false,
                      state,
                    });
                    if (full) services.push(full);
                  } catch (error) {
                    failed.push({ id: item._id, error });
                  }
                })
            );
            return { realm: visit, services, failed, listed: list };
          },
        })
      );
    } catch (error) {
      answers.push({ realm: visit, error });
    }
  }
  return splitServicesOfRealms(answers, selector);
}

/**
 * Push the services: read the files of every realm (see `mergeServicesConfig`), check each service for the ESVs that it names (a
 * service that names one that the tenant does not hold is refused, and the others are written), and write each service with
 * `putFullService`, as its file holds it. A service that cannot be written is the error of its own outcome, a realm that cannot be
 * read as a whole and a file that cannot be used are the error of theirs. Nothing is thrown for them, and the other services and
 * realms are written. Given a selection, only the file of the selected service is used (see the facade method
 * `pushServicesConfig`): a file of another service has no outcome and nothing is read, checked or written for it.
 * @param {object} options the options
 * @param {FileSetReader} options.reader the reader of the file set
 * @param {string} options.realm Optional. The one realm to push; every realm folder of the file set when it is left out
 * @param {ObjectSelector} options.select Optional. The service to push (see the facade method `pushServicesConfig`); every service when it is left out. It counts only when the options hold it themselves
 * @param {RealmOrder} options.realmOrder Optional. The order of the realms when no one realm was asked for (see the facade method `pushServicesConfig`). It counts only when the options hold it themselves
 * @param {State} options.state the state
 * @returns {Promise<PushOutcome[]>} one outcome for each file of a service, realm by realm
 * @throws {Error} if the reader cannot list the folder `realms`, the selection is refused, or `realmOrder` is none of the two orders
 */
export async function pushServicesConfig(options: {
  reader: FileSetReader;
  realm?: string;
  select?: ObjectSelector;
  realmOrder?: RealmOrder;
  state: State;
}): Promise<PushOutcome[]> {
  // the names that files wrote are those of this push
  resetEsvNamesWrittenInFiles(options.state);
  const { reader, realm, state } = options;
  // a selection and an order that are refused throw before a file is listed or read; both count only as members of the options.
  // The services take an id only
  const select = selectionOf(options);
  const selector =
    select === undefined ? undefined : selectorOrThrow(select, ID_ONLY);
  const order = realmOrderOf(options);
  const outcomes: PushOutcome[] = [];
  for (const files of await readServiceRealms({
    reader,
    realm,
    state,
    select: selector,
    order,
  })) {
    const { realm: visit, realmFolder, reads } = files;
    if (files.error) {
      outcomes.push({ id: realmFolder ?? visit, error: files.error });
      continue;
    }
    // a file that is left alone (a selection found the service in another file) has its outcome here, among the others in the
    // order of the files, and nothing is done for it
    const ran = await runPerObject({
      objects: reads
        .map((read, place) => ({ read, place }))
        .filter(({ read }) => skippedOf(read) === undefined)
        .map(({ read, place }) => ({
          id: ownMemberOf(read, 'service')
            ? `${realmFolder}/${read.id}`
            : read.path,
          place,
        })),
      work: async ({ object }) => {
        const read = reads[object.place];
        if (read.error) throw read.error;
        try {
          await assertEsvPlaceholdersInDataBeforeWrite({
            data: read.service,
            fromFiles: true,
            state,
          });
          await inRealm({
            realm: visit,
            state,
            work: () =>
              putFullService({
                serviceId: read.id,
                fullServiceData: read.service,
                clean: false,
                globalConfig: false,
                state,
              }),
          });
        } catch (error) {
          // the request that failed holds its headers, which hold the bearer token, and its body, which holds the service
          throw withoutRequest(error);
        }
      },
    });
    let next = 0;
    outcomes.push(
      ...reads.map((read) => {
        const skipped = skippedOf(read);
        return skipped === undefined ? ran[next++] : { id: read.path, skipped };
      })
    );
  }
  return outcomes;
}

// ── The global CORS configuration as a file set ─────────────────────────────────────────────────────────────────────
//
// One file, `cors/cors-config.json`, holds the two places that decide which origins a browser may call: the global service
// `CorsService` of Access Management (the entry and its configurations, which are its next descendents) and the IDM configuration
// `servletfilter/cors` (the filter of IDM). The type belongs to this module because every deployment has the service, and the IDM
// part is reached through the IDM module and skipped by the deployment type, as the AI agents skip their IDM half. A pull reads the
// service and then the filter; a push writes the filter first, then the entry, then the configurations, and every part is one
// object of the run with an outcome of its own, so that a part that fails does not stop the other. Nothing here prints or touches
// a file.

/** The id of the IDM configuration that holds the CORS filter of IDM. It is the id of the type, never read from a file. */
const CORS_IDM_ID = 'servletfilter/cors';

/** The id of the global service of Access Management that holds the CORS configurations: the `_type._id` of its entry. */
const CORS_SERVICE_ID = 'CorsService';

/** The path of the one file of the type in a file set. */
const CORS_PATH = 'cors/cors-config.json';

/**
 * The CORS configuration in the registry of the configuration types. A global type, static, offered by every deployment: the
 * service is there on all three, and a classic deployment skips the IDM part by its type. The order numbers are the place of the
 * type in the Cloud list of the full pull (the 6th) and in the list of static types that the full static push uses (the 7th), in
 * tens.
 */
export const corsConfigType: ConfigTypeDescriptor = {
  key: 'cors',
  scope: 'global',
  isStatic: true,
  deployments: ['cloud', 'forgeops', 'classic'],
  exportOrder: 60,
  importOrder: 70,
  pull: pullCorsConfig,
  push: pushCorsConfig,
  secrets: 'none',
};

/** Whether the deployment of the state has no IDM: a classic deployment is Access Management only, and any other type has it. */
const hasNoIdm = (state: State): boolean =>
  state.getDeploymentType() === Constants.CLASSIC_DEPLOYMENT_TYPE_KEY;

/**
 * Check the service part of the CORS configuration as a whole, before anything is requested for it: the entry is a JSON object
 * whose `_type._id` is the id of the service (a constant of the type, never taken from the file), the configurations are a list of
 * JSON objects, each with an `_id` and a `_type._id` that are one name of a request path (they go into the path of the request that
 * writes the configuration), and no `_id` is there twice. One configuration that is refused is a reason to write nothing of the
 * service. The messages name the position of the configuration and never an id, which can be the value of a placeholder.
 * @param {unknown} entry the entry of the service
 * @param {unknown} configurations the configurations of the service
 * @param {string} subject what the messages say that holds them: the file, or the answer of the tenant
 * @param {boolean} refuseDescendents true for a file, whose entry must not hold a `nextDescendents` member (the configurations are the list), false for the answer of the tenant, which the split takes it out of
 * @returns {{ entry: Record<string, unknown>; configurations: Record<string, unknown>[] }} the entry and the configurations, as they were given
 * @throws {FrodoError} if the entry or a configuration is refused
 */
function corsServiceChecked(
  entry: unknown,
  configurations: unknown,
  subject: string,
  refuseDescendents: boolean
): {
  entry: Record<string, unknown>;
  configurations: Record<string, unknown>[];
} {
  if (!isJsonObject(entry)) {
    throw new FrodoError(
      `${subject} holds no entry of the global service ${CORS_SERVICE_ID} that is a JSON object.`
    );
  }
  if (typeIdOf(entry) !== CORS_SERVICE_ID) {
    throw new FrodoError(
      `${subject}: the entry of the global service does not hold the service type ${JSON.stringify(CORS_SERVICE_ID)}.`
    );
  }
  if (refuseDescendents && Object.hasOwn(entry, 'nextDescendents')) {
    throw new FrodoError(
      `${subject}: the entry of the global service holds a nextDescendents member, but its configurations are the list corsServices.`
    );
  }
  if (!Array.isArray(configurations)) {
    throw new FrodoError(
      `${subject} holds no list of the configurations of the global service ${CORS_SERVICE_ID}.`
    );
  }
  // the ids come from a tenant or a file: a map, so that no id (`__proto__`, `constructor`) is a name of a property
  const seen = new Map<string, number>();
  configurations.forEach((configuration, place) => {
    const which = `${subject}: configuration ${place + 1} of the global service ${CORS_SERVICE_ID}`;
    if (!isJsonObject(configuration)) {
      throw new FrodoError(`${which} is not a JSON object.`);
    }
    for (const [what, id] of [
      ['_id', configuration._id],
      ['_type._id', typeIdOf(configuration)],
    ] as const) {
      if (typeof id !== 'string') {
        throw new FrodoError(`${which} holds no ${what} that is a text.`);
      }
      const refusal = refusalOfServiceId(id);
      if (refusal) {
        throw new FrodoError(`${which}: ${what}: ${refusal.message}.`);
      }
    }
    const id = configuration._id as string;
    if (seen.has(id)) {
      throw new FrodoError(
        `${which} holds an _id that configuration ${(seen.get(id) as number) + 1} holds as well.`
      );
    }
    seen.set(id, place);
  });
  return {
    entry,
    configurations: configurations as Record<string, unknown>[],
  };
}

/**
 * Split the global CORS configuration into a file set: one file, `cors/cors-config.json`, and the folder `cors`, which the set
 * owns. The file keeps `_rev` and leaves out the modified properties, as the file of the command line did; `location` and the
 * next descendents are left out of the entry (the configurations are the list), the configurations are in the order that the tenant
 * gave them, and every `${` is escaped. The service part gets the checks of the push that a file that a pull wrote can fail (a `nextDescendents` member of the
 * entry is not one of them: it is taken out), so that such a file is never refused for its service part; the IDM member is only checked
 * to be a JSON object, so that `{}`, which a deployment without IDM gives, and the filter of a tenant that holds no `initParams` object
 * are pulled as they are, and a push to a deployment that has IDM refuses both for the IDM part. Pure: it reads no tenant and no file, and what it is given is not changed.
 * @param {Record<string, unknown>} corsServiceGlobal the entry of the global service `CorsService`, as the tenant has it
 * @param {Record<string, unknown>[]} corsServices the configurations of the service, as the tenant has them
 * @param {Record<string, unknown>} idmCorsConfig the IDM configuration `servletfilter/cors`, or `{}` for a deployment that has no IDM
 * @returns {VirtualFileSet} the file set
 * @throws {FrodoError} if the entry or the IDM configuration is not a JSON object, the configurations are not a list, or the service holds what a push refuses
 */
export function splitCorsConfig({
  corsServiceGlobal,
  corsServices,
  idmCorsConfig,
}: {
  corsServiceGlobal: Record<string, unknown>;
  corsServices: Record<string, unknown>[];
  idmCorsConfig: Record<string, unknown>;
}): VirtualFileSet {
  return splitSingleton({
    object: corsObjectOf({ corsServiceGlobal, corsServices, idmCorsConfig }),
    path: CORS_PATH,
    keepRev: true,
    keepModifiedProperties: false,
    type: corsConfigType,
  });
}

/**
 * The object of the file of the CORS configuration: the entry of the service, its configurations and the IDM configuration.
 * @param {object} parts what the tenant answered
 * @returns {Record<string, unknown>} the object
 * @throws {FrodoError} if a part holds what a push would refuse
 */
function corsObjectOf({
  corsServiceGlobal,
  corsServices,
  idmCorsConfig,
}: {
  corsServiceGlobal: Record<string, unknown>;
  corsServices: Record<string, unknown>[];
  idmCorsConfig: Record<string, unknown>;
}): Record<string, unknown> {
  const { entry, configurations } = corsServiceChecked(
    corsServiceGlobal,
    corsServices,
    'The answer of the tenant',
    false
  );
  if (!isJsonObject(idmCorsConfig)) {
    throw new FrodoError(
      `The answer of the tenant holds no IDM configuration ${CORS_IDM_ID} that is a JSON object.`
    );
  }
  const own: Record<string, unknown> = { ...entry };
  delete own.nextDescendents;
  delete own.location;
  return {
    corsServiceGlobal: own,
    corsServices: configurations,
    idmCorsConfig,
  };
}

/**
 * Merge a file set back into what a push of the CORS configuration writes: the JSON object of the file `cors/cors-config.json`,
 * with its placeholders filled. Pure but for what the reader reads: only that file is asked for, and no other is read or listed.
 * The parts are not judged here: the push judges each one when it writes it, so that one part that is refused leaves the other
 * to be written.
 * @param {FileSetReader} reader the reader of the file set
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<Record<string, unknown>>} the object of the file, with the placeholders filled
 * @throws {FrodoError} if the file is not there or cannot be read, a placeholder has no value, the text is not JSON, or the file does not hold a JSON object
 */
export async function mergeCorsConfig({
  reader,
  state,
}: {
  reader: FileSetReader;
  state: State;
}): Promise<Record<string, unknown>> {
  return (await mergeSingleton({
    reader,
    path: CORS_PATH,
    id: CORS_SERVICE_ID,
    idKey: null,
    state,
  })) as Record<string, unknown>;
}

/**
 * Pull the global CORS configuration: read the service `CorsService` (the entry and its next descendents, two requests), then,
 * unless the deployment is a classic one, the IDM configuration `servletfilter/cors` (one request), and split them (see the
 * facade method `pullCorsConfig`). A part that cannot be read ends the pull: a file set with one part of two would be written over a
 * file that holds both. The type has one file: there are no findings but what the rule for secrets says.
 * @param {State} state the state
 * @returns {Promise<PullResult>} the file set, and the findings
 * @throws {FrodoError} if a part cannot be read or holds what a push would refuse; the error names the part and holds no request
 */
export async function pullCorsConfig({
  state,
}: {
  state: State;
}): Promise<PullResult> {
  let service: FullService | undefined;
  try {
    service = await readFullService({
      serviceId: CORS_SERVICE_ID,
      globalConfig: true,
      state,
    });
  } catch (error) {
    // the request that failed holds its headers, which hold the bearer token
    throw new FrodoError(
      `Error reading the global service ${CORS_SERVICE_ID}`,
      withoutRequest(error)
    );
  }
  if (!service) {
    throw new FrodoError(
      `The global service ${CORS_SERVICE_ID} is not available in this deployment.`
    );
  }
  let idmCorsConfig: Record<string, unknown> = {};
  if (!hasNoIdm(state)) {
    try {
      idmCorsConfig = (await readConfigEntity({
        entityId: CORS_IDM_ID,
        state,
      })) as Record<string, unknown>;
    } catch (error) {
      throw new FrodoError(
        `Error reading the IDM configuration ${CORS_IDM_ID}`,
        withoutRequest(error)
      );
    }
  }
  const { nextDescendents, ...entry } = service;
  return splitSingletonWithFindings({
    id: CORS_SERVICE_ID,
    object: corsObjectOf({
      corsServiceGlobal: entry,
      corsServices: nextDescendents as Record<string, unknown>[],
      idmCorsConfig,
    }),
    path: CORS_PATH,
    keepRev: true,
    keepModifiedProperties: false,
    type: corsConfigType,
  });
}

/**
 * The IDM part of a push, checked: the member `idmCorsConfig` is a JSON object that is not empty, holds the id of the IDM
 * configuration and holds an `initParams` object, empty or not. A file pulled from a classic deployment holds `{}`, which says so. The filter is
 * written whole, so a filter that holds no `initParams` object (where the filter has its allowed origins and its other settings)
 * would leave the tenant with a filter that has none of them. The messages never hold the id of the file.
 * @param {Record<string, unknown>} file the file, with its placeholders filled
 * @returns {Record<string, unknown>} the IDM configuration
 * @throws {FrodoError} if the member is refused
 */
function corsFilterChecked(
  file: Record<string, unknown>
): Record<string, unknown> {
  const filter = file.idmCorsConfig;
  if (!isJsonObject(filter)) {
    throw new FrodoError(
      `The file ${CORS_PATH} holds no idmCorsConfig that is a JSON object: nothing was sent to IDM.`
    );
  }
  if (Object.keys(filter).length === 0) {
    throw new FrodoError(
      `The file ${CORS_PATH} holds an empty idmCorsConfig, which is what a pull of a deployment without IDM writes: nothing was sent to IDM.`
    );
  }
  // the id that the file holds is not in the message: it is what the placeholders of the file made of it
  if (filter._id !== CORS_IDM_ID) {
    throw new FrodoError(
      `The file ${CORS_PATH}: idmCorsConfig does not hold the id of the IDM configuration, ${JSON.stringify(CORS_IDM_ID)}: nothing was sent to IDM.`
    );
  }
  // the write replaces the whole filter: without `initParams` the tenant would be left with a filter that has no allowed origins
  if (!isJsonObject(filter.initParams)) {
    throw new FrodoError(
      `The file ${CORS_PATH}: idmCorsConfig holds no initParams that is a JSON object, and the filter is written whole: nothing was sent to IDM.`
    );
  }
  return filter;
}

/** What a push of the CORS configuration writes, one object of the run: a part of the file, or the file that could not be used. */
type CorsPart = {
  id: string;
  part: 'idm' | 'service' | 'file';
  error?: Error;
};

/**
 * Push the global CORS configuration: merge the file `cors/cors-config.json`, then write the IDM configuration, the entry of the
 * service and its configurations (see the facade method `pushCorsConfig`). The parts are the objects of one run of
 * `runPerObject`: the check of the part, the check of the ESVs that it names and its write are in the `work` function, in a `try`
 * whose `catch` leaves the request out of the error, so that a part that fails is the error of its own outcome and the other part is
 * still written. A deployment without IDM is never sent the IDM part.
 * @param {FileSetReader} reader the reader of the file set
 * @param {State} state the state
 * @returns {Promise<PushOutcome[]>} one outcome for each part, the IDM part first, or one for the file when it could not be used
 */
export async function pushCorsConfig({
  reader,
  state,
}: {
  reader: FileSetReader;
  state: State;
}): Promise<PushOutcome[]> {
  // the names that files wrote are those of this push
  resetEsvNamesWrittenInFiles(state);
  const outcomes: PushOutcome[] = [];
  let file: Record<string, unknown> = {};
  let parts: CorsPart[];
  try {
    file = await mergeCorsConfig({ reader, state });
    parts = [{ id: CORS_SERVICE_ID, part: 'service' }];
    if (!hasNoIdm(state)) {
      parts.unshift({ id: CORS_IDM_ID, part: 'idm' });
    } else if (
      isJsonObject(file.idmCorsConfig) &&
      Object.keys(file.idmCorsConfig).length > 0
    ) {
      outcomes.push({
        id: CORS_IDM_ID,
        skipped:
          'the deployment has no IDM, so the filter of the file was not sent',
      });
    }
  } catch (error) {
    // a reader on a remote store can throw the error of a request, which holds the bearer token of that store
    parts = [{ id: CORS_PATH, part: 'file', error: withoutRequest(error) }];
  }
  outcomes.push(
    ...(await runPerObject({
      objects: parts,
      work: async ({ object }) => {
        if (object.error) throw object.error;
        try {
          if (object.part === 'idm') {
            const filter = corsFilterChecked(file);
            await assertEsvPlaceholdersInDataBeforeWrite({
              data: filter,
              fromFiles: true,
              state,
            });
            return await importConfigEntities({
              importData: {
                idm: { [CORS_IDM_ID]: filter as IdObjectSkeletonInterface },
              },
              options: { validate: false },
              placeholders: 'filled',
              state,
            });
          }
          const { entry, configurations } = corsServiceChecked(
            file.corsServiceGlobal,
            file.corsServices,
            `The file ${CORS_PATH}`,
            true
          );
          const service: FullService = {
            ...entry,
            nextDescendents: configurations,
          } as FullService;
          await assertEsvPlaceholdersInDataBeforeWrite({
            data: service,
            fromFiles: true,
            state,
          });
          return await putFullService({
            serviceId: CORS_SERVICE_ID,
            fullServiceData: service,
            clean: false,
            globalConfig: true,
            state,
          });
        } catch (error) {
          // the request that failed holds its headers, which hold the bearer token, and its body, which holds the part
          throw withoutRequest(error);
        }
      },
    }))
  );
  return outcomes;
}
