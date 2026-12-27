import { IdObjectSkeletonInterface } from '../api/ApiTypes';
import { putConfigEntity } from '../api/IdmConfigApi';
import Constants from '../shared/Constants';
import { State } from '../shared/State';
import {
  createProgressIndicator,
  debugMessage,
  stopProgressIndicator,
  updateProgressIndicator,
} from '../utils/Console';
import { getMetadata } from '../utils/ExportImportUtils';
import { nameInFolder, shownInMessage } from '../utils/FileSetPathUtils';
import { compareOrdinal, type FileSetReader } from '../utils/FileSetUtils';
import { assertPlainId, isRequestSegment } from '../utils/RequestPathUtils';
import { FrodoError, isNotFoundError } from './FrodoError';
import {
  deleteConfigEntity,
  readConfigEntitiesByType,
  readConfigEntity,
} from './IdmConfigOps';
import {
  readApplicationsOfAllRealms,
  type ApplicationRecords,
} from './internal/ApplicationRecords';
import {
  assertEsvPlaceholdersInDataBeforeWrite,
  resetEsvNamesWrittenInFiles,
} from './internal/EsvPlaceholderPrecondition';
import {
  isSelectedEntry,
  narrowedToSelection,
  ownNameOf,
  runPerObject,
  selectionOfPull,
  selectionOfPush,
  withoutRequest,
  type SelectionRules,
} from './internal/FileSetEngine';
import {
  holdsScriptOutsideFolder,
  isJsonObject,
  mergeAndWriteObjectFolders,
  mergeObjectFolders,
  ObjectFolderRefusal,
  splitObjectFolders,
  type ObjectReference as FileReference,
  type ObjectCompanion,
  type ObjectFolderRead,
  type ObjectFolderSpec,
} from './internal/ObjectFolderEngine';
import {
  defineReferenceSource,
  findReferencesForIds,
  type ReferenceLookupResult,
  type ReferenceSource,
} from './internal/ReferenceLookup';
import {
  ExportMetaData,
  ResultCallback,
  type ConfigTypeDescriptor,
  type ObjectReference,
  type ObjectSelector,
  type PullFinding,
  type PullResult,
  type PushOutcome,
} from './OpsTypes';

export type Mapping = {
  /**
   * Create an empty mapping export template
   * @returns {MappingExportInterface} an empty mapping export template
   */
  createMappingExportTemplate(): MappingExportInterface;
  /**
   * Read mappings from sync.json (legacy)
   * @returns {Promise<MappingSkeleton[]>} a promise that resolves to an array of mapping objects
   */
  readSyncMappings(): Promise<MappingSkeleton[]>;
  /**
   * Read mappings
   * @param {string} connectorId limit mappings to connector
   * @param {string} moType limit mappings to managed object type
   * @returns {Promise<MappingSkeleton[]>} a promise that resolves to an array of mapping objects
   */
  readMappings(
    connectorId?: string,
    moType?: string
  ): Promise<MappingSkeleton[]>;
  /**
   * Read mapping
   * @param {string} mappingId id of the mapping (new: 'mapping/\<name>', legacy: 'sync/\<name>')
   * @returns {Promise<MappingSkeleton>} a promise that resolves an mapping object
   */
  readMapping(mappingId: string): Promise<MappingSkeleton>;
  /**
   * Create mapping
   * @param {string} mappingId id of the mapping (new: 'mapping/\<name>', legacy: 'sync/\<name>')
   * @param {MappingSkeleton} mappingData mapping object
   * @returns {Promise<MappingSkeleton>} a promise that resolves to an mapping object
   */
  createMapping(
    mappingId: string,
    mappingData: MappingSkeleton
  ): Promise<MappingSkeleton>;
  /**
   * Update or create mapping. A legacy mapping is put in the place of the entry of the `sync` configuration that has its name, or added at the end: the data is written without its `_id` (`sync/<name>`) and its `syncAfter`, which the library derives when it reads a mapping and never writes, and every other entry and every other property of the configuration as they were read.
   * @param {string} mappingId id of the mapping (new: 'mapping/\<name>', legacy: 'sync/\<name>')
   * @param {MappingSkeleton} mappingData mapping object
   * @returns {Promise<MappingSkeleton>} a promise that resolves to an mapping object
   */
  updateMapping(
    mappingId: string,
    mappingData: MappingSkeleton
  ): Promise<MappingSkeleton>;
  /**
   * Update or create mappings in sync.json (legacy). The array is written as the `mappings` of the `sync` configuration object with an update (PUT) request: a mapping that the array leaves out is not kept. The configuration is read first, and its other properties are written as they were read. A mapping is written without its `_id` (`sync/<name>`) and its `syncAfter`, which the library derives when it reads one.
   * @param {MappingSkeleton[]} mappings array of mapping objects
   * @returns {Promise<MappingSkeleton[]>} a promise that resolves to an array of mapping objects
   */
  updateSyncMappings(mappings: MappingSkeleton[]): Promise<MappingSkeleton[]>;
  /**
   * Delete all mappings, or only the mappings of a connector and/or a managed object type. With both, only the mappings that belong to both are deleted. Every selected mapping is tried: a mapping that cannot be deleted does not stop the others. Mappings that are not selected are left alone: the entries of the `sync` configuration that stay, null entries and entries without a name included, and its other properties are written as they were read.
   * @param {string} connectorId limit mappings to connector
   * @param {string} moType limit mappings to managed object type
   * @param {ResultCallback<MappingSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every delete is passed to it as it happens (a failed delete as an error that names the mapping) and a failed delete does not throw. Without it, the failures are collected and thrown as one error after every mapping was tried. Failing to read the mappings always throws.
   * @returns {Promise<MappingSkeleton[]>} a promise that resolves to an array of the deleted mapping objects
   * @throws {FrodoError} If the mappings cannot be read (always), or if one or more mappings cannot be deleted and there is no result callback. The error carries one nested error per failed mapping, naming it.
   */
  deleteMappings(
    connectorId?: string,
    moType?: string,
    resultCallback?: ResultCallback<MappingSkeleton>
  ): Promise<MappingSkeleton[]>;
  /**
   * Delete mapping. A legacy mapping is taken out of the `sync` configuration: the configuration is read, the one entry is left out and the rest is written back with an update (PUT) request, as it was read. Stored entries and other properties are kept as read: nothing is derived or added (no `_id`, no `syncAfter`). A null entry and an entry without a name are kept as stored, in their places, when another mapping is deleted (an entry without a name has the id `sync/undefined`, as `readSyncMappings` lists it). References to the deleted mapping (for example in the `syncAfter` of another mapping) are not removed. The configuration is read and written in two requests without a revision check, so a change made in between is lost. The returned mapping has the `_id` and the `syncAfter` that `readSyncMappings` gives it.
   * @param {string} mappingId id of the mapping (new: 'mapping/\<name>', legacy: 'sync/\<name>')
   * @returns {Promise<MappingSkeleton>} a promise that resolves an mapping object
   * @throws {FrodoError} If the id of a new-style mapping is not the prefix `mapping/` followed by a plain id (the name is empty, `.` or `..`, or holds a slash, a backslash, `;`, `?`, `#`, `%`, a control character or a lone surrogate, or starts or ends with a blank): nothing is read or deleted then, and no request is sent for it. If the mapping is not found (or found more than once) in the `sync` configuration, if the configuration cannot be read or written, or if the entry is still in the configuration after the update.
   */
  deleteMapping(mappingId: string): Promise<MappingSkeleton>;
  /**
   * Export mapping
   * @param {string} mappingId id of the mapping (new: 'mapping/\<name>', legacy: 'sync/\<name>')
   * @param {MappingExportOptions} options export options
   * @returns {Promise<MappingExportInterface>} a promise that resolves to a MappingExportInterface object
   */
  exportMapping(
    mappingId: string,
    options?: MappingExportOptions
  ): Promise<MappingExportInterface>;
  /**
   * Export all mappings
   * @param {MappingExportOptions} options export options
   * @returns {Promise<MappingExportInterface>} a promise that resolves to a MappingExportInterface object
   */
  exportMappings(
    options?: MappingExportOptions
  ): Promise<MappingExportInterface>;
  /**
   * Import mapping
   * @param {string} mappingId id of the mapping (new: 'mapping/\<name>', legacy: 'sync/\<name>')
   * @param {MappingExportInterface} importData import data
   * @param {MappingImportOptions} options import options
   * @returns {Promise<MappingSkeleton>} a promise resolving to a MappingSkeleton object
   */
  importMapping(
    mappingId: string,
    importData: MappingExportInterface,
    options?: MappingImportOptions
  ): Promise<MappingSkeleton>;
  /**
   * Import first mapping
   * @param {MappingExportInterface} importData import data
   * @param {MappingImportOptions} options import options
   * @returns {Promise<MappingSkeleton>} a promise resolving to a MappingSkeleton object
   */
  importFirstMapping(
    importData: MappingExportInterface,
    options?: MappingImportOptions
  ): Promise<MappingSkeleton>;
  /**
   * Import all mappings. Every mapping is tried: a mapping that cannot be imported does not stop the others.
   * @param {MappingExportInterface} importData import data
   * @param {MappingImportOptions} options import options
   * @param {ResultCallback<MappingSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every mapping is passed to it as it happens (a failed mapping as an error that names the mapping and carries the cause) and a failed mapping does not throw: the mappings that were imported are returned. Without it, the failures are collected and thrown as one error after every mapping was tried.
   * @returns {Promise<MappingSkeleton[]>} a promise resolving to an array of MappingSkeleton objects
   * @throws {FrodoError} If one or more mappings cannot be imported and there is no result callback. The error carries one nested error per failed mapping.
   */
  importMappings(
    importData: MappingExportInterface,
    options?: MappingImportOptions,
    resultCallback?: ResultCallback<MappingSkeleton>
  ): Promise<MappingSkeleton[]>;
  /**
   * Helper that returns a boolean indicating whether the mapping is a legacy mapping or not given the id
   * @param {string} mappingId the mapping id
   * @returns {boolean} true if the mapping is a legacy mapping, false otherwise
   * @throws {FrodoError} if the id is invalid
   */
  isLegacyMapping(mappingId: string): boolean;
  /**
   * Find what still names a mapping, in the whole tenant, before it is deleted. The mapping is given by its name, without the `sync/` or `mapping/` prefix. Every source is read once, together, and the answer is joined in memory: the other mappings (a `links` that equals the name, which reuses the links of this mapping, or a `syncAfter` that lists it, in the `sync` configuration and in the `mapping/` configurations; a mapping is never a holder of itself, and a mapping that is stored in both places is one reference per field, not two), the schedules (`invokeContext.mapping` equal to the name) and the applications of every realm (`mappingNames`). Applications exist on Cloud and ForgeOps only: they are read there, in every realm and without switching the active realm, and a classic deployment is sent no request for them. That is about six requests on Cloud with two realms (one more for each further realm; three on a classic deployment) however many names are looked up. The mapping does not have to exist, so the same call after a delete lists what now points at nothing. Each reference has a source (`mapping`, `schedule` or `application`), a dependency flag, the id of the holder (`sync/<name>` or `mapping/<name>` for a mapping, `schedule/<name>`, the id of the application with its `realm`) and `from`, the field that holds the name (`links`, `syncAfter`, `invokeContext.mapping`, `mappingNames`); a mapping and an application also have their name. The flag is `hard` for a schedule, an application and a `links` (the holder needs the mapping to do its work) and `soft` for a `syncAfter` (it only puts the holders in order). It says what the holder needs, not what the platform does when the mapping is deleted, which this lookup does not say. The answer is ordered by source, then by id and field. Not read, and so not seen: scripts and endpoints that name a mapping, the link tables, running or past reconciliations, the order of the entries of the `sync` configuration (it is not read as a `syncAfter`: only an entry that lists the name in a `syncAfter` of its own is a holder), other tenants and environments; also an entry of the `sync` configuration that has no `name` (it cannot be addressed, so it is left out even when it names the mapping). An empty list is never proof that a mapping is unused: it means only that none of those sources names it. Fails closed: if any source cannot be read in full, every source is still attempted and one error is thrown that names each source that failed; there is no partial list. A source that is not there (no `sync` configuration, a realm without applications) is none, not a failure. Read-only. A caller that holds a value that is either one name or a list calls the form that fits it (`Array.isArray` tells which): the two forms answer differently, so the facade has no single signature for the union.
   * @param {string} mappingName name of the mapping, without the type prefix
   * @returns {Promise<MappingReference[]>} a promise that resolves to every reference found
   */
  findMappingReferences(mappingName: string): Promise<MappingReference[]>;
  /**
   * The same lookup for a list of mappings, with one set of reads whatever the number of names. This form does not fail when a source cannot be read: it answers with what it found and names the sources it could not read in `unreadable`, so that a caller can list the holders it found and say what it could not check (an empty `unreadable` means every source was read). `references` is an object with one entry per distinct name, and a name that nothing names has an empty list; read it by key, because an object does not promise the order of its keys (JavaScript lists keys that look like integers first). It has no prototype, so a name such as `__proto__` is a plain key. An empty list is answered with an empty result and no request. A blank or non-string name in the list throws before anything is read. A mapping that is looked up is not reported as a holder of itself, and a holder that is another mapping of the same list is reported like any other. Everything the single form says about what is read and not seen holds here too, and an empty list for a name is never proof that the mapping is unused.
   * @param {string[]} mappingNames names of the mappings, without the type prefix
   * @returns {Promise<object>} a promise that resolves to an object with `references` (the references to each name, as the single form returns them) and `unreadable` (the sources that could not be read)
   */
  findMappingReferences(
    mappingNames: string[]
  ): Promise<
    ReferenceLookupResult<MappingReference['source'], MappingReference>
  >;
  // File sets
  /**
   * Pull the connector mappings as a file set. A mapping is known by its `name`, and the file set has one folder for each mapping, `sync/mappings/<name>/`, which holds `<name>.json` and one file for each script that the mapping holds as a member of its top level (`<name>.<member>.js`, the script source as it is, and the JSON refers to it with `file` in the place of `source`). The keys of each JSON are in order, `_rev` is kept, the modified properties are left out and every `${` is escaped, so that a push reads it as text; a name that does not fit in a file name is cut and ends with a checksum, and every file of the mapping has the same cut name. The file set owns the folder `sync/mappings`, unless a mapping of the tenant could not be written (see below), because a caller that cleans an owned folder would remove its folder. A secret is not written: where an object holds one (a member that is named like a secret, a header that carries a credential, a private key or an address with a password), the file has the placeholder of a variable, `${TYPE_REALM_OBJECT_MEMBER}`, in its place and a `notice` finding says so, and a push fills it from the variable of that name; a secret that no variable can stand for, such as a private key inside a script, gives the object no file and a `refused` finding. Nothing is written: the caller writes the file set where it wants it, and narrows it to the mappings it wants. A mapping with no secret in it is not changed; the pull makes no reference to an ESV for a mapping.
   * By default the pull reads the mappings as `readMappings` does, two requests: the entries of the `sync` configuration (legacy mappings) and the configurations whose id starts with `mapping/` (new mappings), each with the `_id` (`sync/<name>` or `mapping/<name>`) and, derived from its place, the `syncAfter` that the library gives it (the names of the entries before it): the files are not what is stored, and a push writes neither of them for a legacy mapping. With `legacyOnly` it reads the `sync` configuration only, one request, and writes each entry as it is stored: with no `_id` and no `syncAfter` that was not stored. A tenant that has no `sync` configuration has no legacy mapping and that is no error; a `sync` configuration that holds no list of mappings, and an answer of the list read that holds no list, are errors and give no file set (an empty file set that owns the folder would let a caller that cleans remove every mapping). The order of the mappings is not kept: the folders have no order, and a push writes them in the order of their names.
   * What cannot be written is a finding and not an error, so that one bad entry does not stop the others: an entry that is not an object that has a `name` that is a text (`unreadable`), a name that a folder cannot have, a name that is not one name of a mapping configuration for a new mapping, a property of the top level that holds a script and has a name that a file cannot have, a source that is not a text (`refused`), and two entries with one folder name (`collision`: of a new and a legacy mapping with one name the legacy one is written, and of two entries with one name the first is). The pull then owns no folder. Given `select`, the pull keeps the selected mappings only: the mapping with a name (`{ id }` and `{ name }` both match the `name` of a mapping, which is what it is known by) or the mappings whose name starts with one of the prefixes (`{ prefixes }`), exactly one of the three. It sends the requests of the pull of every mapping and splits the whole list, so that the folder names and the collisions are decided as they are for every mapping, and keeps the folders and the findings of the selected mappings; a finding has the `name` of the mapping. The file set then owns no folder, so that a caller that cleans owned folders removes nothing. A list that holds no mapping with the id or the name is one `unreadable` finding that has the `id` or the `name`; a selection by prefix that matches nothing has none. A selection that is refused (see `ObjectSelector`) is one `refused` finding, and no request is sent.
   * @param {boolean} legacyOnly Optional. Read the entries of the `sync` configuration only, as they are stored (one request). Default: false, which reads the legacy and the new mappings
   * @param {ObjectSelector} select Optional. The mappings to pull: `{ id }`, `{ name }` or `{ prefixes }`; every mapping when it is left out
   * @returns {Promise<PullResult>} a promise resolving to the file set and the findings of the pull
   * @throws {FrodoError} if the mappings cannot be read, or an answer holds no list
   */
  pullConnectorMappingsConfig(
    legacyOnly?: boolean,
    select?: ObjectSelector
  ): Promise<PullResult>;
  /**
   * Push the connector mappings from a file set: read the folders of `sync/mappings` through the reader, in the order of their names, put the text of each script file in the place of its reference (the member of the top level that holds `{ type: 'text/javascript', file }` with a plain file name, no slash and no backslash in it, and no `source`; a script that is any other reference to a file that stays in the folder passes as it is, because it names a file of the server; a mapping with a script (`text/javascript` with a `file`), at any depth, whose `file` leaves its folder (it goes up out of it, is absolute, starts with a drive letter, or is a value other than a text, such as a number or a list; a `file` that is empty, `null`, `false` or `0` is written as it is) is refused, and nothing is sent for it), fill the placeholders (`${NAME}`) of each JSON with the values that the state holds (and, when the switch of the state for it is on, with the variables of the process), and write each mapping. The name of a mapping is the `name` that its JSON holds and never the name of its folder, and two folders that hold one name make the later fail. A JSON with no `_id` is a legacy mapping; one with `_id` `sync/<name>` is too, and one with `_id` `mapping/<name>` is a new mapping, and the `_id` of a JSON has to be one of the three. A script that is a reference to a file of the folder and lies below the top level of the mapping is refused, because a pull never writes one.
   * By default each mapping is written one after the other, in the order of the folder names: a legacy mapping is one `GET config/sync` and one `PUT config/sync` of the configuration as it is stored, with this mapping put in the place of the entry that has its name, or added at the end, and every other entry and every other property of the configuration written back exactly as it was read (nothing is derived for them: no `_id` and no `syncAfter` is added to another entry), a new mapping is one `PUT config/mapping/<name>`. A new mapping is written as the file holds it, and so is a legacy mapping but for its `_id` (`sync/<name>`) and its `syncAfter`: a file set that the DEFAULT pull gave holds in every JSON the two that the library derives from the place of each entry, and a push writes neither. Nothing is deleted: a mapping that the tenant has and the file set lacks stays. Before a mapping is written, every string and every member name of it, with the text of its script files put in and its placeholders filled, is read for the ESV placeholders that it names (`&{esv.<name>}` with no default): a mapping that names an ESV that the tenant does not hold is the error of the outcome of its folder, with the code `ESV_PLACEHOLDER_UNRESOLVED` (`ESV_PLACEHOLDER_UNVERIFIED` when the ESVs of the tenant cannot be read, or the token lacks the scope that reads them), and no request writes it; a name that the filling of a placeholder builds is checked and never named in the error. A push whose files name no ESV sends no request for the ESVs, and the state option that allows unresolved ESV placeholders lifts the refusal. A folder that cannot be read, a name or an `_id` that cannot be used, or a write that the tenant refuses is the error of the outcome of that folder, and the other mappings are written. With `replaceAll` the `sync` configuration is replaced with the legacy mappings of the file set, in the order of the folder names, in one `PUT config/sync` of `{ _id: 'sync', mappings }`: every legacy mapping that the file set lacks is DELETED from the tenant, and every other property of the stored `sync` configuration is dropped. The body is what the JSON files hold, without the `_id` (`sync/<name>`) and the `syncAfter` of each. It is a replacement and not an addition, so it is refused, and nothing is sent, when a folder of the file set cannot be read or used (each folder has an outcome: its own error, or that nothing was sent), when a mapping names an ESV that the tenant does not hold (the check is of every mapping, before the one request: the mapping that is refused has the error, and each of the others the outcome that nothing was sent), when a folder is a new mapping (the replacement writes the `sync` configuration only), and when the file set holds no mapping at all (the call is rejected). A caller must not use it for a file set that lacks mappings that something else owns (the mappings that an application owns are in the `sync` configuration too). The push takes no result callback: the outcomes say how it ended. Given `select`, the push writes the selected mappings only (by `{ id }` or `{ name }`, both the `name` of a mapping, or by prefixes of the name). The folders are read as they are for every mapping up to their JSON, with the placeholders filled, and the object that a JSON holds is matched before anything else of it is checked: the folder of another mapping is not used, whatever else is wrong with it (it has no outcome, its scripts are not read, its ESVs are not checked and nothing is sent for it). A folder whose JSON cannot be read as an object is left alone (`skipped`) when a selected mapping was found in another folder, and is the error of its outcome when none was; a folder that holds no JSON stays an error. Every selected folder that holds a name that another selected folder holds fails. When no folder holds the mapping that an id or a name selects, there is one outcome more, the last, whose id is that id or name and whose error says so, also when other folders failed; a selection by prefix that matches nothing has none. `select` cannot be combined with `replaceAll`, which would delete the mappings that the selection does not name: the call is rejected before a folder is listed or read, and so is a selection that is refused (see `ObjectSelector`).
   * @param {FileSetReader} reader the reader of the file set
   * @param {boolean} replaceAll Optional. Replace the `sync` configuration with the legacy mappings of the file set, which deletes the ones that it lacks (one request). Default: false, which writes each mapping and deletes none
   * @param {ObjectSelector} select Optional. The mappings to push: `{ id }`, `{ name }` or `{ prefixes }`; every folder when it is left out. Not with `replaceAll`
   * @returns {Promise<PushOutcome[]>} a promise resolving to one outcome for each folder, in the order of the folder names: the name of the mapping (the path of the JSON when the folder could not be used) and the error, if there was one
   * @throws {FrodoError} if the reader cannot list the folder `sync/mappings`, `replaceAll` is set and the file set holds no mapping, `select` is given with `replaceAll`, or the selection is refused
   */
  pushConnectorMappingsConfig(
    reader: FileSetReader,
    replaceAll?: boolean,
    select?: ObjectSelector
  ): Promise<PushOutcome[]>;
};

export default (state: State): Mapping => {
  return {
    createMappingExportTemplate(): MappingExportInterface {
      return createMappingExportTemplate({ state });
    },
    async readSyncMappings(): Promise<MappingSkeleton[]> {
      return readSyncMappings({ state });
    },
    async readMappings(
      connectorId: string = undefined,
      moType: string = undefined
    ): Promise<any> {
      return readMappings({ connectorId, moType, state });
    },
    async readMapping(mappingId: string): Promise<any> {
      return readMapping({ mappingId, state });
    },
    async createMapping(
      mappingId: string,
      mappingData: MappingSkeleton
    ): Promise<any> {
      return createMapping({
        mappingId,
        mappingData,
        state,
      });
    },
    async updateMapping(
      mappingId: string,
      mappingData: MappingSkeleton
    ): Promise<MappingSkeleton> {
      return updateMapping({
        mappingId,
        mappingData,
        state,
      });
    },
    async updateSyncMappings(
      mappings: MappingSkeleton[]
    ): Promise<MappingSkeleton[]> {
      return updateLegacyMappings({
        mappings,
        state,
      });
    },
    async deleteMappings(
      connectorId: string = undefined,
      moType: string = undefined,
      resultCallback: ResultCallback<MappingSkeleton> = undefined
    ): Promise<MappingSkeleton[]> {
      return deleteMappings({ connectorId, moType, resultCallback, state });
    },
    async deleteMapping(mappingId: string): Promise<MappingSkeleton> {
      return deleteMapping({ mappingId, state });
    },
    async exportMapping(
      mappingId: string,
      options: MappingExportOptions = { deps: true, useStringArrays: true }
    ): Promise<MappingExportInterface> {
      return exportMapping({ mappingId, options, state });
    },
    async exportMappings(
      options: MappingExportOptions = { deps: true, useStringArrays: true }
    ): Promise<MappingExportInterface> {
      return exportMappings({ options, state });
    },
    async importMapping(
      mappingId: string,
      importData: MappingExportInterface,
      options?: MappingImportOptions
    ): Promise<MappingSkeleton> {
      return importMapping({ mappingId, importData, options, state });
    },
    async importFirstMapping(
      importData: MappingExportInterface,
      options?: MappingImportOptions
    ): Promise<MappingSkeleton> {
      return importFirstMapping({ importData, options, state });
    },
    async importMappings(
      importData: MappingExportInterface,
      options?: MappingImportOptions,
      resultCallback: ResultCallback<MappingSkeleton> = undefined
    ): Promise<MappingSkeleton[]> {
      return importMappings({ importData, options, resultCallback, state });
    },
    isLegacyMapping,
    async pullConnectorMappingsConfig(
      legacyOnly?: boolean,
      select?: ObjectSelector
    ): Promise<PullResult> {
      return pullConnectorMappingsConfig({ legacyOnly, select, state });
    },
    async pushConnectorMappingsConfig(
      reader: FileSetReader,
      replaceAll?: boolean,
      select?: ObjectSelector
    ): Promise<PushOutcome[]> {
      return pushConnectorMappingsConfig({ reader, replaceAll, select, state });
    },
    // one name answers a list, a list of names answers an object: the
    // overloads of the type say which, this delegates both to the one function
    findMappingReferences: (async (mappingNames: string | string[]) =>
      findMappingReferences({
        mappingNames,
        state,
      })) as Mapping['findMappingReferences'],
  };
};

/**
 * One place that names a mapping, found by {@link findMappingReferences}: a
 * schedule that reconciles it (`hard`), an application that owns it (`hard`),
 * or another mapping that reuses its links (`links`, `hard`) or runs after it
 * (`syncAfter`, `soft`). `id` is the id of the holder (`sync/<name>` or
 * `mapping/<name>` for a mapping, `schedule/<name>`, the id of the application
 * with its `realm`), `from` is the field that holds the name. An empty answer
 * is never proof that a mapping is unused, see {@link findMappingReferences}.
 */
export type MappingReference = ObjectReference<
  'mapping' | 'schedule' | 'application'
>;

export type MappingPolicy = {
  action: 'CREATE' | 'DELETE' | 'EXCEPTION' | 'IGNORE' | 'UPDATE';
  situation:
    | 'ABSENT'
    | 'ALL_GONE'
    | 'AMBIGUOUS'
    | 'CONFIRMED'
    | 'FOUND'
    | 'FOUND_ALREADY_LINKED'
    | 'LINK_ONLY'
    | 'MISSING'
    | 'SOURCE_IGNORED'
    | 'SOURCE_MISSING'
    | 'TARGET_IGNORED'
    | 'UNASSIGNED'
    | 'UNQUALIFIED';
};

export type MappingProperty = {
  source?: string;
  target: string;
  transform?: {
    globals: any;
    source: string;
    type: string;
  };
};

export type MappingSkeleton = IdObjectSkeletonInterface & {
  name: string;
  displayName?: string;
  linkQualifiers?: string[];
  consentRequired?: boolean;
  policies?: MappingPolicy[];
  properties?: MappingProperty[];
  source?: string;
  target?: string;
  syncAfter?: string[];
};

export type SyncSkeleton = IdObjectSkeletonInterface & {
  mappings: MappingSkeleton[];
};

export interface MappingExportInterface {
  meta?: ExportMetaData;
  mapping: Record<string, MappingSkeleton>;
  sync: SyncSkeleton;
}

/**
 * Mapping export options
 */
export interface MappingExportOptions {
  /**
   * Use string arrays to store multi-line text in scripts.
   */
  useStringArrays: boolean;
  /**
   * Include any dependencies.
   */
  deps: boolean;
  /**
   * limit mappings to connector
   */
  connectorId?: string;
  /**
   * limit mappings to managed object type
   */
  moType?: string;
}

/**
 * Mapping import options
 */
export interface MappingImportOptions {
  /**
   * Include any dependencies.
   */
  deps: boolean;
}

export function createMappingExportTemplate({
  state,
}: {
  state: State;
}): MappingExportInterface {
  return {
    meta: getMetadata({ state }),
    mapping: {},
    sync: {
      _id: 'sync',
      mappings: [],
    },
  } as MappingExportInterface;
}

function noLegacySyncMappings(error: unknown): boolean {
  const queue: unknown[] = [error];
  const visited = new Set<unknown>();

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || visited.has(current)) {
      continue;
    }
    visited.add(current);

    const status = (current as { response?: { status?: number } }).response
      ?.status;
    const url = (current as { config?: { url?: string } }).config?.url;
    if (
      status === 404 &&
      typeof url === 'string' &&
      /\/openidm\/config\/sync(?:\?|$)/.test(url)
    ) {
      return true;
    }

    const nestedErrors = (current as { originalErrors?: unknown[] })
      .originalErrors;
    if (Array.isArray(nestedErrors)) {
      queue.push(...nestedErrors);
    }
  }

  return false;
}

/**
 * The mappings of the `sync` configuration as the library presents them: the entries that are not null, each as a copy with the `_id` (`sync/<name>`) and the `syncAfter` (the names of the entries before it) that its place gives it.
 * The entries that are passed in are not changed: a copy is what is derived on, so what was read can be written back as it was.
 * @param {MappingSkeleton[]} rawMappings the entries of `mappings` as stored
 * @returns {MappingSkeleton[]} the derived copies of the entries that are not null, in their order
 */
function deriveSyncMappings({
  rawMappings,
  state,
}: {
  rawMappings: MappingSkeleton[];
  state: State;
}): MappingSkeleton[] {
  const mappings = rawMappings
    .filter((it) => {
      if (!it) {
        debugMessage({
          message:
            'MappingOps.readLegacyMappings: skipping null/malformed entry in sync.json mappings array',
          state,
        });
        return false;
      }
      return true;
    })
    .map((it) => ({ ...it, _id: `sync/${it.name}` }));
  //Add syncAfter property to mappings, according to the ordering
  const syncAfter = [];
  for (const mapping of mappings) {
    mapping.syncAfter = syncAfter.slice();
    syncAfter.push(mapping.name);
  }
  return mappings;
}

/**
 * Read mappings from sync.json (legacy)
 * @returns {Promise<MappingSkeleton[]>} a promise that resolves to an array of mapping objects
 */
export async function readSyncMappings({
  state,
}: {
  state: State;
}): Promise<MappingSkeleton[]> {
  try {
    debugMessage({
      message: `MappingOps.readLegacyMappings: start`,
      state,
    });
    const sync = await readConfigEntity({
      entityId: 'sync',
      state,
    });
    const mappings = deriveSyncMappings({
      rawMappings: sync.mappings as MappingSkeleton[],
      state,
    });
    debugMessage({
      message: `MappingOps.readLegacyMappings: end`,
      state,
    });
    return mappings;
  } catch (error) {
    // Newer IDM deployments may not expose the legacy /config/sync endpoint.
    if (noLegacySyncMappings(error)) {
      debugMessage({
        message:
          'MappingOps.readLegacyMappings: legacy sync endpoint not available, continuing without legacy mappings',
        state,
      });
      return [];
    }
    throw new FrodoError(`Error reading sync mappings`, error);
  }
}

/**
 * Read the new mappings that are not legacy (i.e. those not from sync.json)
 * @returns {Promise<MappingSkeleton[]>} a promise that resolves to an array of mapping objects
 */
export async function readNewMappings({
  state,
}: {
  state: State;
}): Promise<MappingSkeleton[]> {
  try {
    debugMessage({
      message: `MappingOps.readNewMappings: start`,
      state,
    });
    const mapping = (await readConfigEntitiesByType({
      type: 'mapping',
      state,
    })) as MappingSkeleton[];
    const mappings = mapping.map((it) => {
      it._id = `mapping/${it.name}`;
      return it;
    });
    debugMessage({
      message: `MappingOps.readNewMappings: end`,
      state,
    });
    return sortMappings(mappings);
  } catch (error) {
    throw new FrodoError(`Error reading new mappings`, error);
  }
}

/**
 * Select the mappings that belong to a connector and/or a managed object type.
 * With both, a mapping has to belong to both. With neither, every mapping is selected.
 * @param {MappingSkeleton[]} mappings the mappings to select from
 * @param {string} connectorId limit mappings to connector
 * @param {string} moType limit mappings to managed object type
 * @returns {MappingSkeleton[]} the selected mappings
 */
function filterMappings({
  mappings,
  connectorId,
  moType,
}: {
  mappings: MappingSkeleton[];
  connectorId?: string;
  moType?: string;
}): MappingSkeleton[] {
  let selected = mappings;
  if (connectorId)
    selected = selected.filter(
      (mapping) =>
        mapping.source.startsWith(`system/${connectorId}/`) ||
        mapping.target.startsWith(`system/${connectorId}/`)
    );
  if (moType)
    selected = selected.filter(
      (mapping) =>
        mapping.source === `managed/${moType}` ||
        mapping.target === `managed/${moType}`
    );
  return selected;
}

/**
 * Read mappings in order of which they are synced.
 * @param {string} connectorId limit mappings to connector
 * @param {string} moType limit mappings to managed object type
 * @returns {Promise<MappingSkeleton[]>} a promise that resolves to an array of mapping objects
 */
export async function readMappings({
  connectorId,
  moType,
  state,
}: {
  connectorId?: string;
  moType?: string;
  state: State;
}): Promise<MappingSkeleton[]> {
  try {
    debugMessage({
      message: `MappingOps.readMappings: start [connectorId=${
        connectorId ? connectorId : 'all'
      }, moType=${moType ? moType : 'all'}]`,
      state,
    });
    let mappings = await readSyncMappings({ state });
    mappings = mappings.concat(await readNewMappings({ state }));
    mappings = filterMappings({ mappings, connectorId, moType });
    debugMessage({
      message: `MappingOps.readMappings: end`,
      state,
    });
    return sortMappings(mappings);
  } catch (error) {
    throw new FrodoError(`Error reading mappings`, error);
  }
}

/**
 * Read mapping
 * @param {string} mappingId id of the mapping (new: 'mapping/\<name>', legacy: 'sync/\<name>')
 * @returns {Promise<MappingSkeleton>} a promise that resolves an mapping object
 */
export async function readMapping({
  mappingId,
  state,
}: {
  mappingId: string;
  state: State;
}): Promise<MappingSkeleton> {
  const mappings = await readMappings({ state });
  for (const mapping of mappings) {
    if (mapping._id === mappingId) return mapping;
  }
  throw new FrodoError(`Mapping '${mappingId}' not found!`);
}

/**
 * Create mapping
 * @param {string} mappingId id of the mapping (new: 'mapping/\<name>', legacy: 'sync/\<name>')
 * @param {MappingSkeleton} mappingData mapping object
 * @returns {Promise<MappingSkeleton>} a promise that resolves to an mapping object
 */
export async function createMapping({
  mappingId,
  mappingData,
  state,
}: {
  mappingId: string;
  mappingData: MappingSkeleton;
  state: State;
}): Promise<MappingSkeleton> {
  debugMessage({
    message: `MappingOps.createMapping: start`,
    state,
  });
  // readMapping's own "not found" signal is a synthetic, locally-thrown
  // FrodoError (readMappings reads the whole list; there's no per-item GET
  // to return a real 404 from), not an HTTP status isNotFoundError could
  // recognize -- so existence is checked directly against the list instead
  // of via a try/catch around readMapping. A genuine readMappings failure
  // (permission/network/5xx) propagates unchanged, not treated as "absent".
  const mappings = await readMappings({ state });
  if (mappings.some((mapping) => mapping._id === mappingId)) {
    throw new FrodoError(`Mapping ${mappingId} already exists!`);
  }
  try {
    const result = await updateMapping({
      mappingId,
      mappingData,
      state,
    });
    debugMessage({
      message: `MappingOps.createMapping: end`,
      state,
    });
    return result as MappingSkeleton;
  } catch (error) {
    throw new FrodoError(`Error creating mapping ${mappingId}`, error);
  }
}

/**
 * Update or create mapping
 * @param {string} mappingId id of the mapping (new: 'mapping/\<name>', legacy: 'sync/\<name>')
 * @param {MappingSkeleton} mappingData mapping object
 * @returns {Promise<MappingSkeleton>} a promise that resolves to an mapping object
 */
export async function updateMapping({
  mappingId,
  mappingData,
  state,
}: {
  mappingId: string;
  mappingData: MappingSkeleton;
  state: State;
}): Promise<MappingSkeleton> {
  if (isLegacyMapping(mappingId)) {
    try {
      // the stored configuration, as it is: only the entry of this mapping changes
      const { sync, mappings } = await readStoredSync({ state });
      const written = await writeSyncMappings({
        sync,
        mappings: withMapping(
          mappings,
          (entry) => `${SYNC_MAPPING_PREFIX}${entry.name}` === mappingId,
          withoutDerived(mappingData)
        ),
        state,
      });
      // the entry as the server answers it, with the `_id` of its name
      for (const entry of written.filter((it) => !!it)) {
        const id = `${SYNC_MAPPING_PREFIX}${entry.name}`;
        if (id === mappingId) return { ...entry, _id: id };
      }
    } catch (error) {
      throw new FrodoError(`Error updating sync mapping ${mappingId}`, error);
    }
    throw new FrodoError(
      `Mapping ${mappingId} not found after successful update!`
    );
  } else {
    try {
      const mapping = await putConfigEntity({
        entityId: mappingId,
        entityData: mappingData,
        state,
      });
      return mapping as MappingSkeleton;
    } catch (error) {
      throw new FrodoError(`Error updating mapping ${mappingId}`, error);
    }
  }
}

/**
 * Update or create multiple mappings
 * @param {MappingSkeleton[]} mappings array of mapping objects
 * @returns {Promise<MappingSkeleton[]>} a promise that resolves to an array of mapping objects
 */
export async function updateLegacyMappings({
  mappings,
  state,
}: {
  mappings: MappingSkeleton[];
  state: State;
}): Promise<MappingSkeleton[]> {
  try {
    // every other key of the stored configuration is written as it was read
    const sync = await readSyncDocument(state);
    return await writeSyncMappings({
      sync,
      mappings: mappings.map(withoutDerived),
      state,
    });
  } catch (error) {
    throw new FrodoError(`Error updating legacy mappings`, error);
  }
}

/**
 * Write the `sync` configuration with a list of mappings: every other key is the one that was read. The `_id` is not part
 * of the body: the request names the configuration.
 * @param {unknown} sync the stored configuration, undefined when the tenant has none
 * @param {unknown[]} mappings the entries to write
 * @param {State} state the state
 * @returns {Promise<MappingSkeleton[]>} the entries as the server answers them
 */
async function writeSyncMappings({
  sync,
  mappings,
  state,
}: {
  sync: unknown;
  mappings: unknown[];
  state: State;
}): Promise<MappingSkeleton[]> {
  const others: Record<string, unknown> = isJsonObject(sync) ? { ...sync } : {};
  delete others._id;
  const written = await putConfigEntity({
    entityId: 'sync',
    entityData: {
      ...others,
      mappings,
    } as unknown as IdObjectSkeletonInterface,
    state,
  });
  return written.mappings as MappingSkeleton[];
}

/**
 * Delete all mappings, or only the mappings of a connector and/or a managed object type. With both, only the mappings that belong to both are deleted. Every selected mapping is tried: a mapping that cannot be deleted does not stop the others. Mappings that are not selected are left alone.
 * @param {string} connectorId limit mappings to connector
 * @param {string} moType limit mappings to managed object type
 * @param {ResultCallback<MappingSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every delete is passed to it as it happens (a failed delete as an error that names the mapping) and a failed delete does not throw. Without it, the failures are collected and thrown as one error after every mapping was tried. Failing to read the mappings always throws.
 * @returns {Promise<MappingSkeleton[]>} a promise that resolves to an array of the deleted mapping objects
 * @throws {FrodoError} If the mappings cannot be read (always), or if one or more mappings cannot be deleted and there is no result callback. The error carries one nested error per failed mapping, naming it.
 */
export async function deleteMappings({
  connectorId,
  moType,
  resultCallback,
  state,
}: {
  connectorId?: string;
  moType?: string;
  resultCallback?: ResultCallback<MappingSkeleton>;
  state: State;
}): Promise<MappingSkeleton[]> {
  const errors: FrodoError[] = [];
  try {
    debugMessage({ message: `MappingOps.deleteMappings: start`, state });
    // the mappings as `readMappings` gives them, and the `sync` configuration as it is stored: what is written back is the
    // stored entries, never the copies with their derived `_id` and `syncAfter`
    let sync: Record<string, unknown> | undefined;
    let storedMappings: unknown[];
    let mappings: MappingSkeleton[];
    // the derived copy of each stored entry, to tell which stored entries were selected
    let copies: Map<unknown, MappingSkeleton>;
    try {
      ({ sync, mappings: storedMappings } = await readStoredSync({ state }));
      const legacy = deriveSyncMappings({
        rawMappings: storedMappings as MappingSkeleton[],
        state,
      });
      const entries = storedMappings.filter((entry) => !!entry);
      copies = new Map(entries.map((entry, at) => [entry, legacy[at]]));
      mappings = sortMappings(legacy.concat(await readNewMappings({ state })));
    } catch (error) {
      throw new FrodoError(`Error reading mappings`, error);
    }
    const deletedMappings: MappingSkeleton[] = [];
    // a deleted mapping goes to the result and to the callback
    const succeed = (mapping: MappingSkeleton) => {
      deletedMappings.push(mapping);
      if (resultCallback) resultCallback(undefined, mapping);
    };
    // a failure goes to the callback, or is collected to be thrown after every mapping was tried
    const fail = (error: FrodoError) => {
      if (resultCallback) resultCallback(error, undefined);
      else errors.push(error);
    };
    // delete the new-style mappings one by one: a failed delete does not stop the others
    const deleteNewMappings = async (toDelete: MappingSkeleton[]) => {
      for (const mapping of toDelete) {
        let deleted: MappingSkeleton;
        let failure: FrodoError;
        try {
          deleted = await deleteMapping({ mappingId: mapping._id, state });
        } catch (error) {
          // deleteMapping names the mapping in its error
          failure = error;
        }
        if (failure) fail(failure);
        else succeed(deleted);
      }
    };
    // delete all mappings
    if (!connectorId && !moType) {
      // delete all mappings in sync.json (one update: if it fails, that is one error). A tenant with no `sync`
      // configuration has none, and none is made
      let failure: FrodoError;
      if (sync) {
        try {
          await writeSyncMappings({ sync, mappings: [], state });
        } catch (error) {
          failure = new FrodoError(`Error updating legacy mappings`, error);
        }
      }
      if (failure) fail(failure);
      else {
        for (const mapping of mappings.filter((it) =>
          isLegacyMapping(it._id)
        )) {
          succeed(mapping);
        }
      }
      // delete all the new mappings
      await deleteNewMappings(
        mappings.filter((it) => !isLegacyMapping(it._id))
      );
      if (errors.length > 0) {
        throw new FrodoError(`Error deleting mappings`, errors);
      }
      return deletedMappings;
    }
    // delete filtered mappings
    else {
      // select first: only the selected mappings are touched
      debugMessage({
        message: `MappingOps.deleteMappings: select mappings [connectorId=${
          connectorId ? connectorId : 'all'
        }, moType=${moType ? moType : 'all'}]`,
        state,
      });
      const mappingsToDelete = filterMappings({
        mappings,
        connectorId,
        moType,
      });
      const legacyMappingsToDelete = mappingsToDelete.filter((it) =>
        isLegacyMapping(it._id)
      );
      const newMappingsToDelete = mappingsToDelete.filter(
        (it) => !isLegacyMapping(it._id)
      );
      const legacyMappingIdsToDelete = legacyMappingsToDelete.map(
        (it) => it._id
      );
      debugMessage({
        message: `MappingOps.deleteMappings: selected ${
          mappingsToDelete.length
        } mappings: ${mappingsToDelete.map((it) => it._id).join(', ')}`,
        state,
      });
      // what stays in sync.json: every stored entry that was not selected, as it was read (null entries and entries without
      // a name too). The new-style mappings are not part of sync.json and are never written to it
      const selected = new Set(legacyMappingsToDelete);
      const remaining = storedMappings.filter(
        (entry) => !entry || !selected.has(copies.get(entry))
      );
      // the name is what an entry of the answer is known by: it may come back with no `_id`
      const idOfEntry = (entry: unknown) =>
        `${SYNC_MAPPING_PREFIX}${(entry as MappingSkeleton).name}`;
      const remainingIds = new Set(
        remaining.filter((entry) => !!entry).map(idOfEntry)
      );
      debugMessage({
        message: `MappingOps.deleteMappings: ${
          remainingIds.size
        } remaining legacy mappings: ${[...remainingIds].join(', ')}`,
        state,
      });
      // update sync.json only if a legacy mapping was selected (one update: if it fails, that is one error)
      let undeletedIds: string[] = [];
      if (legacyMappingsToDelete.length > 0) {
        let finalMappings: MappingSkeleton[];
        let failure: FrodoError;
        try {
          finalMappings = await writeSyncMappings({
            sync,
            mappings: remaining,
            state,
          });
        } catch (error) {
          failure = new FrodoError(`Error updating legacy mappings`, error);
        }
        if (failure) fail(failure);
        else {
          const finalIds = finalMappings
            .filter((entry) => !!entry)
            .map(idOfEntry);
          debugMessage({
            message: `MappingOps.deleteMappings: ${
              finalMappings.length
            } mappings after update: ${finalIds.join(', ')}`,
            state,
          });
          // are there any mappings that were not deleted?
          undeletedIds = finalIds.filter(
            (id) =>
              legacyMappingIdsToDelete.includes(id) && !remainingIds.has(id)
          );
          for (const mapping of legacyMappingsToDelete.filter(
            (it) => !undeletedIds.includes(it._id)
          )) {
            succeed(mapping);
          }
        }
      }
      // delete the selected new mappings
      await deleteNewMappings(newMappingsToDelete);
      // if there were undeleted mappings, that is an error too
      if (undeletedIds.length > 0) {
        const message = `${
          undeletedIds.length
        } mappings were not deleted from sync.json: ${undeletedIds.join(', ')}`;
        debugMessage({
          message,
          state,
        });
        fail(new FrodoError(message));
      }
      if (errors.length > 0) {
        throw new FrodoError(`Error deleting mappings`, errors);
      }
      debugMessage({
        message: `MappingOps.deleteMappings: deleted ${
          deletedMappings.length
        } mappings: ${deletedMappings.map((it) => it._id).join(', ')}`,
        state,
      });
      debugMessage({ message: `MappingOps.deleteMappings: end`, state });
      // otherwise return deleted mappings
      return deletedMappings;
    }
  } catch (error) {
    // just re-throw previously collected errors
    if (errors.length > 0) {
      throw error;
    }
    throw new FrodoError(`Error deleting mappings`, error);
  }
}

/**
 * Delete mapping. A legacy mapping is taken out of the `sync` configuration: the configuration is read, the one entry is left out and the rest is written back with an update (PUT) request, as it was read. Stored entries and other properties are kept as read: nothing is derived or added (no `_id`, no `syncAfter`). A null entry and an entry without a name are kept as stored, in their places, when another mapping is deleted (an entry without a name has the id `sync/undefined`, as `readSyncMappings` lists it). References to the deleted mapping (for example in the `syncAfter` of another mapping) are not removed. The configuration is read and written in two requests without a revision check, so a change made in between is lost. The returned mapping has the `_id` and the `syncAfter` that `readSyncMappings` gives it.
 * @param {string} mappingId id of the mapping (new: 'mapping/\<name>', legacy: 'sync/\<name>')
 * @returns {Promise<MappingSkeleton>} a promise that resolves an mapping object
 * @throws {FrodoError} If the id of a new-style mapping is not the prefix `mapping/` followed by a plain id (the name is empty, `.` or `..`, or holds a slash, a backslash, `;`, `?`, `#`, `%`, a control character or a lone surrogate, or starts or ends with a blank): nothing is read or deleted then, and no request is sent for it. If the mapping is not found (or found more than once) in the `sync` configuration, if the configuration cannot be read or written, or if the entry is still in the configuration after the update.
 */
export async function deleteMapping({
  mappingId,
  state,
}: {
  mappingId: string;
  state: State;
}): Promise<MappingSkeleton> {
  try {
    debugMessage({ message: `MappingOps.deleteMapping: start`, state });
    if (isLegacyMapping(mappingId)) {
      // read the stored configuration as it is: what is written back is this, minus the one entry
      let sync: SyncSkeleton;
      try {
        sync = (await readConfigEntity({
          entityId: 'sync',
          state,
        })) as SyncSkeleton;
      } catch (error) {
        // a deployment without the legacy sync configuration holds no legacy mapping
        if (!noLegacySyncMappings(error)) {
          throw new FrodoError(`Error reading sync mappings`, error);
        }
      }
      const storedMappings = sync ? sync.mappings : [];
      if (!Array.isArray(storedMappings)) {
        throw new FrodoError(
          `The sync configuration does not hold a list of mappings.`
        );
      }
      // the derived _id and syncAfter are on copies, never on what is written
      const mappingsToDelete = deriveSyncMappings({
        rawMappings: storedMappings,
        state,
      }).filter((mapping) => mapping._id === mappingId);
      if (mappingsToDelete.length !== 1) {
        const message = `Mapping ${mappingId} not found in sync.json or multiple mappings found!`;
        debugMessage({
          message: `MappingOps.deleteMapping: ${message}`,
          state,
        });
        throw new FrodoError(message);
      }
      // every other entry stays as it was read, null entries and entries without a name included
      const remainingMappings = storedMappings.filter(
        (mapping) => !mapping || `sync/${mapping.name}` !== mappingId
      );
      debugMessage({
        message: `MappingOps.deleteMapping: ${
          remainingMappings.length
        } remaining mappings in sync.json: ${remainingMappings
          .map((mapping) => `sync/${mapping?.name}`)
          .join(', ')}`,
        state,
      });
      // update the configuration: every other property is written as it was read
      let finalMappings: MappingSkeleton[];
      try {
        const written = await putConfigEntity({
          entityId: 'sync',
          entityData: { ...sync, mappings: remainingMappings },
          state,
        });
        finalMappings = written.mappings as MappingSkeleton[];
      } catch (error) {
        throw new FrodoError(`Error updating legacy mappings`, error);
      }
      debugMessage({
        message: `MappingOps.deleteMapping: ${
          finalMappings.length
        } mappings in sync.json after update: ${finalMappings
          .map((mapping) => `sync/${mapping?.name}`)
          .join(', ')}`,
        state,
      });
      // is the mapping still there? It is looked for by name: an entry that was written without an _id comes back without one
      const undeletedMappings = finalMappings.filter(
        (mapping) => !!mapping && `sync/${mapping.name}` === mappingId
      );
      // if so, throw exception
      if (undeletedMappings.length > 0) {
        const message = `Mapping ${mappingId} was not deleted from sync.json after successful update.`;
        debugMessage({
          message,
          state,
        });
        throw new FrodoError(message);
      }
      debugMessage({
        message: `MappingOps.deleteMapping: deleted legacy mapping ${mappingId} from sync.json.`,
        state,
      });
      debugMessage({ message: `MappingOps.deleteMapping: end`, state });
      // otherwise return deleted mapping
      return mappingsToDelete[0];
    } else {
      // the id of a new-style mapping is the prefix and one plain name, whether a caller typed it or the list of the mappings held
      // it: it is the id of the configuration entity that the request names, so it is checked before any request
      assertPlainId(mappingId.slice('mapping/'.length), 'name of the mapping');
      const mapping = await deleteConfigEntity({
        entityId: mappingId,
        state,
      });
      debugMessage({ message: `MappingOps.deleteMapping: end`, state });
      return mapping as MappingSkeleton;
    }
  } catch (error) {
    throw new FrodoError(`Error deleting mapping ${mappingId}`, error);
  }
}

/**
 * Export mapping
 * @param {string} mappingId id of the mapping (new: 'mapping/\<name>', legacy: 'sync/\<name>')
 * @param {MappingExportOptions} options export options
 * @returns {Promise<MappingExportInterface>} a promise that resolves to a MappingExportInterface object
 */
export async function exportMapping({
  mappingId,
  options = { deps: true, useStringArrays: true },
  state,
}: {
  mappingId: string;
  options?: MappingExportOptions;
  state: State;
}): Promise<MappingExportInterface> {
  try {
    debugMessage({ message: `MappingOps.exportMapping: start`, state });
    const mappingData = await readMapping({ mappingId, state });
    const exportData = createMappingExportTemplate({ state });
    if (options.deps) {
      // TODO
    }
    if (options.useStringArrays) {
      // TODO
    }
    if (isLegacyMapping(mappingId)) {
      exportData.sync.mappings.push(mappingData);
    } else {
      exportData.mapping[mappingId] = mappingData;
    }
    debugMessage({ message: `MappingOps.exportMapping: end`, state });
    return exportData;
  } catch (error) {
    throw new FrodoError(`Error exporting mappings`, error);
  }
}

/**
 * Export all mappings
 * @param {MappingExportOptions} options export options
 * @returns {Promise<MappingExportInterface>} a promise that resolves to a MappingExportInterface object
 */
export async function exportMappings({
  options = { deps: true, useStringArrays: true },
  state,
}: {
  options?: MappingExportOptions;
  state: State;
}): Promise<MappingExportInterface> {
  let indicatorId: string | undefined;
  try {
    const exportData = createMappingExportTemplate({ state });
    const allMappingsData = await readMappings({
      connectorId: options.connectorId,
      moType: options.moType,
      state,
    });
    indicatorId = createProgressIndicator({
      total: allMappingsData.length,
      message: 'Exporting mappings',
      state,
    });
    for (const mappingData of allMappingsData) {
      updateProgressIndicator({
        id: indicatorId,
        message: `Exporting mapping ${mappingData._id}`,
        state,
      });
      if (options.deps) {
        // TODO
      }
      if (options.useStringArrays) {
        // TODO
      }
      if (isLegacyMapping(mappingData._id)) {
        exportData.sync.mappings.push(mappingData);
      } else {
        exportData.mapping[mappingData._id] = mappingData;
      }
    }
    stopProgressIndicator({
      id: indicatorId,
      message: `${allMappingsData.length} mappings exported.`,
      state,
    });
    return exportData;
  } catch (error) {
    if (indicatorId) {
      stopProgressIndicator({
        id: indicatorId,
        message: `Error exporting mappings`,
        status: 'fail',
        state,
      });
    }
    throw new FrodoError(`Error exporting mappings`, error);
  }
}

/**
 * Import mapping
 * @param {string} mappingId id of the mapping (new: 'mapping/\<name>', legacy: 'sync/\<name>')
 * @param {MappingExportInterface} importData import data
 * @param {MappingImportOptions} options import options
 * @returns {Promise<MappingSkeleton>} a promise resolving to a MappingSkeleton object
 */
export async function importMapping({
  mappingId,
  importData,
  options = { deps: true },
  state,
}: {
  mappingId: string;
  importData: MappingExportInterface;
  options?: MappingImportOptions;
  state: State;
}): Promise<MappingSkeleton> {
  let response = null;
  const errors = [];
  const imported = [];
  const isLegacy = isLegacyMapping(mappingId);
  for (const key of isLegacy
    ? importData.sync.mappings.map((m) => m._id)
    : Object.keys(importData.mapping)) {
    if (key === mappingId) {
      try {
        if (options.deps) {
          // TODO
        }
        response = await updateMapping({
          mappingId,
          mappingData: isLegacy
            ? importData.sync.mappings.find((m) => m._id === mappingId)
            : importData.mapping[mappingId],
          state,
        });
        imported.push(key);
      } catch (error) {
        errors.push(error);
      }
    }
  }
  if (errors.length > 0) {
    throw new FrodoError(`Error importing mapping ${mappingId}`, errors);
  }
  if (0 === imported.length) {
    throw new FrodoError(`Mapping ${mappingId} not found in import data`);
  }
  return response;
}

/**
 * Import first mapping
 * @param {MappingExportInterface} importData import data
 * @param {MappingImportOptions} options import options
 * @returns {Promise<MappingSkeleton>} a promise resolving to a MappingSkeleton object
 */
export async function importFirstMapping({
  importData,
  options = { deps: true },
  state,
}: {
  importData: MappingExportInterface;
  options?: MappingImportOptions;
  state: State;
}): Promise<MappingSkeleton> {
  let response = null;
  const errors = [];
  const imported = [];
  const mappingIds = Object.keys(importData.mapping);
  let mappingId;
  // Sync order starts with mappings in sync.json first before moving on to sync the individual mapping files, so try sync mappings first.
  // See https://backstage.forgerock.com/docs/idm/7.5/synchronization-guide/mappings.html
  if (importData.sync?.mappings?.length > 0) {
    mappingId = importData.sync.mappings[0]._id;
  } else if (mappingIds.length > 0) {
    mappingId = mappingIds[0];
  }
  if (mappingId) {
    try {
      if (options.deps) {
        // TODO
      }
      response = await updateMapping({
        mappingId,
        mappingData: isLegacyMapping(mappingId)
          ? importData.sync.mappings.find((m) => m._id === mappingId)
          : importData.mapping[mappingId],
        state,
      });
      imported.push(mappingId);
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length > 0) {
    throw new FrodoError(`Error importing first mapping`, errors);
  }
  if (0 === imported.length) {
    throw new FrodoError(`No mappings found in import data!`);
  }
  return response;
}

/**
 * Import all mappings. Every mapping is tried: a mapping that cannot be imported does not stop the others.
 * @param {MappingExportInterface} importData import data
 * @param {MappingImportOptions} options import options
 * @param {ResultCallback<MappingSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every mapping is passed to it as it happens (a failed mapping as an error that names the mapping and carries the cause) and a failed mapping does not throw: the mappings that were imported are returned. Without it, the failures are collected and thrown as one error after every mapping was tried.
 * @returns {Promise<MappingSkeleton[]>} a promise resolving to an array of MappingSkeleton objects
 * @throws {FrodoError} If one or more mappings cannot be imported and there is no result callback. The error carries one nested error per failed mapping.
 */
export async function importMappings({
  importData,
  options = { deps: true },
  resultCallback = undefined,
  state,
}: {
  importData: MappingExportInterface;
  options?: MappingImportOptions;
  resultCallback?: ResultCallback<MappingSkeleton>;
  state: State;
}): Promise<MappingSkeleton[]> {
  const response = [];
  const errors = [];
  let mappings = [];
  if (importData.mapping) {
    mappings = mappings.concat(Object.values(importData.mapping));
  }
  if (importData.sync && Array.isArray(importData.sync.mappings)) {
    mappings = mappings.concat(importData.sync.mappings);
  }
  for (const [index, mappingData] of mappings.entries()) {
    let imported: MappingSkeleton;
    let failed = false;
    let failure: unknown;
    try {
      if (options.deps) {
        // TODO
      }
      imported = await updateMapping({
        mappingId: mappingData._id,
        mappingData,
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
      if (resultCallback) resultCallback(undefined, imported);
    } else if (resultCallback) {
      // a mapping without an id is named by its name, or else by its position
      const label =
        mappingData?._id ?? mappingData?.name ?? `at position ${index + 1}`;
      resultCallback(
        new FrodoError(`Error importing mapping ${label}`, failure as Error),
        undefined
      );
    } else {
      errors.push(failure);
    }
  }
  if (errors.length > 0) {
    throw new FrodoError(`Error importing mappings`, errors);
  }
  return response;
}

/**
 * Helper that returns a boolean indicating whether the mapping is a legacy mapping or not given the id
 * @param {string} mappingId the mapping id
 * @returns {boolean} true if the mapping is a legacy mapping, false otherwise
 * @throws {FrodoError} if the id is invalid
 */
export function isLegacyMapping(mappingId: string): boolean {
  if (
    !mappingId ||
    (!mappingId.startsWith('sync/') && !mappingId.startsWith('mapping/'))
  ) {
    throw new FrodoError(
      `Invalid mapping id ${mappingId}. Must start with 'sync/' or 'mapping/'`
    );
  }
  return mappingId.startsWith('sync/');
}

/**
 * Helper that sorts an array of mappings in place and returns the sorted array. It sorts first by mapping type (legacy mappings come before non-legacy mappings), and then by the syncAfter property.
 * If syncAfter doesn't exist, it prioritizes mappings without the syncAfter property (note that the behavior that should happen in this instance is not specified in the documentation, at least as of July 9, 2024).
 *
 * See sync order documentation: https://backstage.forgerock.com/docs/idm/7.5/synchronization-guide/mappings.html
 *
 * Note: According to the documentation, then endpoint /openidm/sync/mappings?_queryFilter=true should return all mappings (legacy and new) in the correct order, which would make this method unnecessary when reading mappings. However, this doesn't
 * seem to always be the case. The endpoint prioritizes non-legacy mappings over legacy mappings which is opposite what the documentation says the correct sync order should be. Additionally, the endpoint does not always return all the mappings.
 * In the future, if the endpoint is fixed, we may instead want to use /openidm/sync/mappings?_queryFilter=true to determine correct ordering.
 *
 * @param {MappingSkeleton[]} mappings The list of mappings to sort in place
 * @returns The sorted list of mappings
 */
export function sortMappings(mappings: MappingSkeleton[]) {
  return mappings.sort((m1, m2) => {
    // Order by mapping type first. Sync (legacy) mappings get synced first according to the documentation: https://backstage.forgerock.com/docs/idm/7.5/synchronization-guide/mappings.html
    const m1IsLegacy = isLegacyMapping(m1._id);
    const m2IsLegacy = isLegacyMapping(m2._id);
    if (m1IsLegacy && !m2IsLegacy) {
      return -1;
    }
    if (m2IsLegacy && !m1IsLegacy) {
      return 1;
    }
    // The reason for sorting by the length of the syncAfter array is because this is how syncAfter works for sync.json mappings when you query the /openidm/sync/mappings?_queryFilter=true endpoint. For example, the last mapping
    // in sync.json would have a list of all the mappings that get synced prior to it, meaning it would have the longest syncAfter array, while the first mapping would have an empty syncAfter array.
    if (m1.syncAfter && m2.syncAfter) {
      if (m1.syncAfter.length < m2.syncAfter.length) {
        return -1;
      }
      if (m1.syncAfter.length > m2.syncAfter.length) {
        return 1;
      }
      return 0;
    }
    // Prioritize those mappings that don't have a syncAfter property if none is provided for one of them. The reason for this decision is this is how the /openidm/sync/mappings?_queryFilter=true endpoint orders mappings that don't
    // have this property, at least according to my observations. The actual behavior for when mappings don't have syncAfter is not specified in the documentation.
    if (m1.syncAfter) {
      return 1;
    }
    if (m2.syncAfter) {
      return -1;
    }
    return 0;
  });
}

const MAPPING_PREFIX = 'mapping/';
const SCHEDULE_PREFIX = 'schedule/';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const byIdThenFrom = (a: MappingReference, b: MappingReference) =>
  a.id.localeCompare(b.id) || a.from.localeCompare(b.from);

/**
 * Reads the `sync` configuration. One that is not there (no legacy
 * configuration) is none (null), any other failure is thrown.
 */
async function readSyncConfigOrNone(state: State): Promise<unknown> {
  try {
    return await readConfigEntity({ entityId: 'sync', state });
  } catch (error) {
    if (isNotFoundError(error)) {
      return null;
    }
    throw error;
  }
}

/** What the mapping source reads: the `sync` configuration and the `mapping/` configurations. */
type MappingStores = { sync: unknown; mappings: unknown };

/** The two fields of a mapping that name another mapping, and how much the holder depends on it. */
const MAPPING_HOLDER_FIELDS = [
  { from: 'links', dependency: 'hard' },
  { from: 'syncAfter', dependency: 'soft' },
] as const;

/** Whether a mapping entry names `mappingName` in the field: `links` is the name, `syncAfter` lists it. */
function namesMapping(
  entry: Record<string, unknown>,
  from: (typeof MAPPING_HOLDER_FIELDS)[number]['from'],
  mappingName: string
): boolean {
  const value = entry[from];
  return from === 'links'
    ? value === mappingName
    : Array.isArray(value) && value.includes(mappingName);
}

/**
 * The mappings that name a mapping, in either store. A mapping is never a
 * holder of itself (by name, so a mapping that is stored in both places is
 * neither). A holder that is stored in both places is one reference per field:
 * the id is `mapping/<name>` when that store holds a match for the field, else
 * `sync/<name>`. A `sync` entry without a name cannot be addressed and is left
 * out.
 */
function findMappingHolders(
  stores: MappingStores,
  mappingName: string
): MappingReference[] {
  const folded = new Map<
    string,
    {
      name: string;
      from: (typeof MAPPING_HOLDER_FIELDS)[number]['from'];
      dependency: (typeof MAPPING_HOLDER_FIELDS)[number]['dependency'];
      id: string;
    }
  >();
  const note = (
    entry: Record<string, unknown>,
    name: string,
    id: string | undefined
  ) => {
    if (name === mappingName) return;
    for (const { from, dependency } of MAPPING_HOLDER_FIELDS) {
      if (namesMapping(entry, from, mappingName)) {
        // the sync store is noted first, so a note with an id (the mapping
        // configuration) replaces the legacy id of the same mapping and field
        folded.set(JSON.stringify([name, from]), {
          name,
          from,
          dependency,
          id: id ?? `sync/${name}`,
        });
      }
    }
  };
  const syncMappings =
    isRecord(stores.sync) && Array.isArray(stores.sync.mappings)
      ? stores.sync.mappings
      : [];
  for (const entry of syncMappings) {
    if (!isRecord(entry) || typeof entry.name !== 'string') continue;
    note(entry, entry.name, undefined);
  }
  for (const entry of Array.isArray(stores.mappings) ? stores.mappings : []) {
    if (
      !isRecord(entry) ||
      typeof entry._id !== 'string' ||
      !entry._id.startsWith(MAPPING_PREFIX)
    )
      continue;
    note(
      entry,
      typeof entry.name === 'string'
        ? entry.name
        : entry._id.substring(MAPPING_PREFIX.length),
      entry._id
    );
  }
  return [...folded.values()]
    .map(({ name, from, dependency, id }) => ({
      source: 'mapping' as const,
      dependency,
      id,
      name,
      from,
    }))
    .sort(byIdThenFrom);
}

/** The schedules that name a mapping: an `invokeContext.mapping` equal to the name. */
function findScheduleHolders(
  schedules: unknown,
  mappingName: string
): MappingReference[] {
  return (Array.isArray(schedules) ? schedules : [])
    .flatMap((schedule) => {
      if (
        !isRecord(schedule) ||
        typeof schedule._id !== 'string' ||
        !schedule._id.startsWith(SCHEDULE_PREFIX) ||
        !isRecord(schedule.invokeContext) ||
        schedule.invokeContext.mapping !== mappingName
      ) {
        return [];
      }
      return [
        {
          source: 'schedule' as const,
          dependency: 'hard' as const,
          id: schedule._id,
          from: 'invokeContext.mapping',
        },
      ];
    })
    .sort(byIdThenFrom);
}

/** The applications that name a mapping: a `mappingNames` that lists the name. */
function findApplicationHolders(
  records: ApplicationRecords,
  mappingName: string
): MappingReference[] {
  return records
    .flatMap(({ realm, application }) => {
      if (
        !isRecord(application) ||
        typeof application._id !== 'string' ||
        !Array.isArray(application.mappingNames) ||
        !application.mappingNames.includes(mappingName)
      ) {
        return [];
      }
      return [
        {
          source: 'application' as const,
          dependency: 'hard' as const,
          id: application._id,
          ...(typeof application.name === 'string' && {
            name: application.name,
          }),
          ...(realm !== undefined && { realm }),
          from: 'mappingNames',
        },
      ];
    })
    .sort(byIdThenFrom);
}

/**
 * Every source that findMappingReferences reads, in the order of the result.
 * Adding a holder is a row here.
 */
const mappingReferenceSources: readonly ReferenceSource<
  MappingReference['source'],
  MappingReference
>[] = [
  defineReferenceSource<
    MappingReference['source'],
    MappingReference,
    MappingStores
  >({
    source: 'mapping',
    label: 'mappings',
    read: async (state) => {
      const [sync, mappings] = await Promise.all([
        readSyncConfigOrNone(state),
        readConfigEntitiesByType({ type: 'mapping', state }),
      ]);
      return { sync, mappings };
    },
    find: findMappingHolders,
  }),
  defineReferenceSource<MappingReference['source'], MappingReference, unknown>({
    source: 'schedule',
    label: 'schedules',
    read: async (state) =>
      readConfigEntitiesByType({ type: 'schedule', state }),
    find: findScheduleHolders,
  }),
  defineReferenceSource<
    MappingReference['source'],
    MappingReference,
    ApplicationRecords
  >({
    source: 'application',
    label: 'applications',
    // applications are an object of Cloud and ForgeOps: a classic deployment
    // is sent no request for them
    appliesTo: (state) =>
      state.getDeploymentType() !== Constants.CLASSIC_DEPLOYMENT_TYPE_KEY,
    read: async (state) =>
      readApplicationsOfAllRealms({ fields: ['name', 'mappingNames'], state }),
    find: findApplicationHolders,
  }),
];

/**
 * Find what still names a mapping, in the whole tenant. See the facade method
 * for the sources, for what is not seen and for what an empty answer does and
 * does not mean.
 *
 * For one name the lookup fails closed: if any source cannot be read, every
 * source is still attempted, then one error is thrown that nests one error per
 * source that failed. For a list of names the same reads answer every name, and
 * a source that cannot be read is named in `unreadable` instead of failing the
 * call.
 * @param {string | string[]} mappingNames name of the mapping without the type prefix, or a list of them
 * @returns {Promise<MappingReference[] | object>} a promise that resolves to every reference found for one name, or to `{ references, unreadable }` for a list
 */
export function findMappingReferences(params: {
  mappingNames: string;
  state: State;
}): Promise<MappingReference[]>;
export function findMappingReferences(params: {
  mappingNames: string[];
  state: State;
}): Promise<
  ReferenceLookupResult<MappingReference['source'], MappingReference>
>;
export function findMappingReferences(params: {
  mappingNames: string | string[];
  state: State;
}): Promise<
  | MappingReference[]
  | ReferenceLookupResult<MappingReference['source'], MappingReference>
>;
export async function findMappingReferences({
  mappingNames,
  state,
}: {
  mappingNames: string | string[];
  state: State;
}) {
  return findReferencesForIds({
    sources: mappingReferenceSources,
    state,
    ids: mappingNames,
    subject: 'mapping',
  });
}

// ── The connector mappings as a file set ────────────────────────────────────────────────────────────────────────────
//
// A mapping is known by its name. It is stored in one of two places: as an entry of the list `mappings` of the `sync`
// configuration (a legacy mapping, whose place in the list is its order), or as a configuration of its own, `mapping/<name>` (a
// new mapping, which says what it runs after in `syncAfter`). The file set has one folder for each mapping,
// `sync/mappings/<name>/`, which holds `<name>.json` and a file for each script of the mapping, `<name>.<member>.js`; the engine
// for such types is `internal/ObjectFolderEngine.ts`. The folder does not say where the mapping is stored: the `_id` of its JSON
// does (`sync/<name>` or `mapping/<name>`), and a JSON with no `_id` is an entry of the `sync` configuration as it is stored.

/** The folder of the connector mappings in a file set: a folder for each mapping is below it. */
const CONNECTOR_MAPPINGS_FOLDER = 'sync/mappings';

/** What the id of a legacy mapping starts with: the entry of the `sync` configuration that has its name. */
const SYNC_MAPPING_PREFIX = 'sync/';

/** The type of the value that is a script. */
const SCRIPT_TYPE = 'text/javascript';

/**
 * The connector mappings in the registry of the configuration types. The type is a global type of the deployments that have an
 * IDM, and is static. The order numbers are the place of the type in the full pull (after the agents, before the AI agents) and in
 * the list of static types that the full static pull and push share (after the connector definitions: a mapping names a connector,
 * so the connectors are pushed before the mappings), in tens. The type is bounded: a tenant has a few dozen mappings.
 *
 * It is declared before the spec below, which holds it as its `type`, so that the flag that makes the engine refuse an unbounded
 * type has one source; the pull and the push are functions of the module, which are known before any line runs.
 */
export const connectorMappingsConfigType: ConfigTypeDescriptor = {
  key: 'connector-mappings',
  scope: 'global',
  isStatic: true,
  deployments: ['cloud', 'forgeops'],
  exportOrder: 370,
  importOrder: 50,
  volume: 'bounded',
  pull: pullConnectorMappingsConfig,
  push: pushConnectorMappingsConfig,
  secrets: 'replace',
};

/**
 * Whether an entry is a mapping that is a configuration of its own (`mapping/<name>`), and not an entry of the `sync`
 * configuration.
 * @param {Record<string, unknown>} entry the entry
 * @returns {boolean} true if the `_id` of the entry starts with `mapping/`
 */
function isNewMappingEntry(entry: Record<string, unknown>): boolean {
  return typeof entry._id === 'string' && entry._id.startsWith(MAPPING_PREFIX);
}

/**
 * Whether a value is a script that a pull takes out into a file: a `text/javascript` with a source. A script with no source (an
 * empty one, or a reference to a file) stays where it is.
 * @param {unknown} value the value of a member of a mapping
 * @returns {boolean} true for a script with a source
 */
function isScriptWithSource(value: unknown): value is Record<string, unknown> {
  return isJsonObject(value) && value.type === SCRIPT_TYPE && !!value.source;
}

/**
 * Whether a value is a reference to a file of the folder of the mapping, as a pull writes it in the place of a script source: a
 * `text/javascript` that has no source and a `file` that is a plain file name. A `file` with a path (`script/x.js`) is how IDM
 * names a file of its own, on the server, and is not read (a push refuses one that leaves the folder of the mapping).
 * @param {unknown} value the value of a member of a mapping
 * @returns {boolean} true for a reference to a file of the folder
 */
function isFileOfFolder(value: unknown): value is Record<string, unknown> {
  return (
    isJsonObject(value) &&
    value.type === SCRIPT_TYPE &&
    value.source === undefined &&
    typeof value.file === 'string' &&
    value.file !== '' &&
    !/[\\/]/.test(value.file)
  );
}

/**
 * How a selection names the mappings: a mapping is known by its `name`, a push leaves a folder that cannot be read alone when
 * a selected mapping was found, and no two folders of one selected name are written.
 */
const CONNECTOR_MAPPINGS_SELECTION: SelectionRules = {
  noun: 'connector mapping',
  nameOf: ownNameOf,
  idProperty: 'name',
  leavesUnreadable: true,
  refusesEveryDuplicate: true,
};

/**
 * The longest ending that a file of one mapping has after its name: `.json` for the JSON, and `.<member>.js` for each script. The
 * name of the folder is made once with it, so that a name that has to be cut is cut once and every file of the mapping has the
 * same cut name.
 * @param {string[]} members the names of the members that hold a script
 * @returns {string} the longest ending, the first of the longest by bytes
 * @throws {Error} if a member has a name that leaves no file name
 */
function longestMappingEnding(members: string[]): string {
  return [
    '.json',
    ...members.map((member) => `.${nameInFolder(member)}.js`),
  ].reduce((longest, ending) =>
    Buffer.byteLength(ending) > Buffer.byteLength(longest) ? ending : longest
  );
}

/**
 * The text of the source of a script: a text as it is, a list of texts joined with a newline each.
 * @param {unknown} source the source of the script
 * @returns {string} the text
 * @throws {ObjectFolderRefusal} if the source is neither a text nor a list of texts
 */
function scriptText(source: unknown): string {
  if (typeof source === 'string') return source;
  if (
    Array.isArray(source) &&
    source.every((line) => typeof line === 'string')
  ) {
    return source.join('\n');
  }
  throw new ObjectFolderRefusal(
    'a script of the mapping has a source that is not a text or a list of texts'
  );
}

/**
 * Whether a mapping holds, below the top level, a reference to a file of its folder. A pull never writes one (it takes out the
 * scripts of the top level only) and a push does not read one, so the push refuses the mapping instead of sending the reference
 * to the tenant, where it names no file. The walk keeps its own list of what is left to see, so that no depth can overflow it.
 * @param {Record<string, unknown>} mapping the mapping
 * @returns {boolean} true if there is one
 */
function holdsDeeperFileReference(mapping: Record<string, unknown>): boolean {
  const left: unknown[] = [];
  for (const value of Object.values(mapping)) {
    // a member of the top level that is a reference is read by the push, and has nothing below it
    if (!isFileOfFolder(value)) left.push(value);
  }
  while (left.length > 0) {
    const value = left.pop();
    if (Array.isArray(value)) {
      left.push(...value);
    } else if (isJsonObject(value)) {
      if (isFileOfFolder(value)) return true;
      left.push(...Object.values(value));
    }
  }
  return false;
}

/**
 * What the engine for a folder for each object is told about the connector mappings. The id of a mapping is its `name`: a
 * mapping that is a configuration of its own has an `_id` that is made from its name, and an entry of the `sync` configuration
 * has none.
 */
const CONNECTOR_MAPPINGS_SPEC: ObjectFolderSpec = {
  folder: CONNECTOR_MAPPINGS_FOLDER,
  // a name is any name that a folder can have; the name of a mapping configuration is a request path as well, and is checked
  // where the mapping is, below
  idPrefix: null,
  idProperty: 'name',
  type: connectorMappingsConfigType,
  // a pull keeps `_rev`
  keepRev: true,
  missingFileFails: true,
  selection: CONNECTOR_MAPPINGS_SELECTION,
  planOf: (entry, name) => {
    if (isNewMappingEntry(entry) && !isRequestSegment(name)) {
      throw new ObjectFolderRefusal(
        'its name is not a name that a mapping configuration can have'
      );
    }
    const members = Object.keys(entry)
      .filter((member) => isScriptWithSource(entry[member]))
      .sort(compareOrdinal);
    let suffix: string;
    try {
      suffix = longestMappingEnding(members);
    } catch {
      throw new ObjectFolderRefusal(
        'a member that holds a script has a name that a file cannot have'
      );
    }
    return {
      name,
      suffix,
      extract: (stem) => {
        const object: Record<string, unknown> = { ...entry };
        const companions: ObjectCompanion[] = [];
        for (const member of members) {
          const { source, ...script } = entry[member] as Record<
            string,
            unknown
          >;
          const ending = `.${nameInFolder(member)}.js`;
          object[member] = { ...script, file: `${stem}${ending}` };
          companions.push({
            name: `${stem}${ending}`,
            text: scriptText(source),
          });
        }
        return { object, companions };
      },
    };
  },
  referencesOf: (object, folderName): FileReference[] => {
    const folder = `${CONNECTOR_MAPPINGS_FOLDER}/${folderName}`;
    if (holdsScriptOutsideFolder(object, folder)) {
      throw new ObjectFolderRefusal(
        'a script of the mapping refers to a file outside the folder of the mapping'
      );
    }
    if (holdsDeeperFileReference(object)) {
      throw new ObjectFolderRefusal(
        'a script below the top level of the mapping refers to a file of the folder, which a pull never writes and a push does not read'
      );
    }
    return Object.keys(object)
      .filter((member) => isFileOfFolder(object[member]))
      .map((member) => ({
        file: (object[member] as Record<string, unknown>).file as string,
        at: [member],
        label: `the script in "${shownInMessage(member)}"`,
        put: (text: string) => {
          const script = object[member] as Record<string, unknown>;
          script.source = text;
          delete script.file;
        },
      }));
  },
};

/**
 * The mappings without the mapping configurations that have the name of a mapping of the `sync` configuration: the legacy one is
 * written, and each one that is left out is a `collision` finding. What is not a list is given back as it is, for the split to
 * refuse.
 * @param {unknown[]} mappings the mappings, as `readMappings` gives them or as the `sync` configuration stores them
 * @returns {{ entries: unknown[]; shadowed: PullFinding[] }} the mappings to write, and the findings for the ones left out
 */
function withoutShadowedMappings(mappings: unknown[]): {
  entries: unknown[];
  shadowed: PullFinding[];
} {
  const shadowed: PullFinding[] = [];
  if (!Array.isArray(mappings)) return { entries: mappings, shadowed };
  const legacyNames = new Set<unknown>(
    mappings
      .filter(
        (entry): entry is Record<string, unknown> =>
          isJsonObject(entry) && !isNewMappingEntry(entry)
      )
      .map((entry) => entry.name)
  );
  const entries = mappings.filter((entry) => {
    if (
      isJsonObject(entry) &&
      isNewMappingEntry(entry) &&
      typeof entry.name === 'string' &&
      legacyNames.has(entry.name)
    ) {
      shadowed.push({
        kind: 'collision',
        id: entry.name,
        firstId: entry.name,
        message:
          'a mapping of the sync configuration has the same name: it is written, and the mapping configuration is not',
      });
      return false;
    }
    return true;
  });
  return { entries, shadowed };
}

/**
 * Split the mappings that a tenant answered into a file set: a folder for each mapping with its JSON and its scripts. Pure: it
 * reads no tenant and no file. See `pullConnectorMappingsConfig` for what the folders hold and what a finding is.
 *
 * Of a new mapping and a legacy mapping with one name the legacy one is written and the new one is a `collision` (its message says
 * which is which, because the id of both findings is the name); the file set then owns no folder.
 * @param {unknown[]} mappings the mappings, as `readMappings` gives them or as the `sync` configuration stores them; they are not changed
 * @param {ObjectSelector} select Optional. A selection, as `checkSelector` of `FileSetEngine.ts` made it. Default: none, every mapping
 * @returns {PullResult} the file set and the findings
 * @throws {FrodoError} if the mappings are not a list
 */
export function splitConnectorMappingsConfig(
  mappings: unknown[],
  select?: ObjectSelector
): PullResult {
  const { entries, shadowed } = withoutShadowedMappings(mappings);
  const { fileSet, findings } = splitObjectFolders({
    spec: CONNECTOR_MAPPINGS_SPEC,
    entries,
    select,
  });
  const shadowedOfSelection =
    select === undefined
      ? shadowed
      : shadowed
          .filter(({ id }) =>
            isSelectedEntry(select, { name: id }, CONNECTOR_MAPPINGS_SELECTION)
          )
          .map((finding) => ({ ...finding, name: finding.id }));
  const unreadable = findings.filter(({ kind }) => kind === 'unreadable');
  const others = [
    ...findings.filter(({ kind }) => kind !== 'unreadable'),
    ...shadowedOfSelection,
  ].sort((a, b) => compareOrdinal(a.id ?? '', b.id ?? ''));
  const result = {
    fileSet: shadowed.length > 0 ? { ...fileSet, ownedFolders: [] } : fileSet,
    findings: [...unreadable, ...others],
  };
  return select === undefined
    ? result
    : narrowedToSelection(
        result,
        select,
        CONNECTOR_MAPPINGS_SELECTION,
        entries
      );
}

/**
 * The folders of a list of mappings below a folder of the caller: for each mapping `<folder>/<name>/<name>.json` and the files of
 * its scripts, as `splitConnectorMappingsConfig` writes them, for a type that keeps its mappings in a folder of its own (an
 * application, see `pullApplicationsConfig`). Of a legacy mapping and a mapping configuration with one name the legacy one is
 * written, as there. Pure: it reads no tenant and no file. It is not on the facade.
 * @param {unknown[]} mappings the mappings, each known by its `name`; they are not changed
 * @param {string} folder the folder that holds the folders of the mappings
 * @returns {PullResult} the file set and the findings
 */
export function splitMappingsIntoFolder({
  mappings,
  folder,
}: {
  mappings: unknown[];
  folder: string;
}): PullResult {
  const { entries, shadowed } = withoutShadowedMappings(mappings);
  const split = splitObjectFolders({
    spec: { ...CONNECTOR_MAPPINGS_SPEC, folder },
    entries,
  });
  return {
    fileSet: split.fileSet,
    findings: [...split.findings, ...shadowed],
  };
}

/**
 * Read the folders of the connector mappings of a file set for a push: the JSON of each mapping with its scripts in the place of
 * the references. Pure but for what the reader reads. See `pushConnectorMappingsConfig` for what is refused.
 * @param {FileSetReader} reader the reader of the file set
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<ObjectFolderRead[]>} one result for each folder, in the order of the folder names
 * @throws {FrodoError} if the reader cannot list the folder of the mappings
 */
export async function mergeConnectorMappingsConfig({
  reader,
  state,
}: {
  reader: FileSetReader;
  state: State;
}): Promise<ObjectFolderRead[]> {
  return mergeObjectFolders({ spec: CONNECTOR_MAPPINGS_SPEC, reader, state });
}

/**
 * The `sync` configuration as the tenant answers it.
 * @param {State} state the state
 * @returns {Promise<unknown>} the configuration, undefined when the deployment has none
 * @throws {FrodoError} if it cannot be read
 */
async function readSyncDocument(state: State): Promise<unknown> {
  try {
    return await readConfigEntity({ entityId: 'sync', state });
  } catch (error) {
    if (noLegacySyncMappings(error)) return undefined;
    throw new FrodoError('Error reading sync mappings', error);
  }
}

/**
 * The `sync` configuration as it is stored, and its list of mappings: no `_id` and no `syncAfter` that were not stored, null
 * entries included (they are findings of the split). A tenant with no `sync` configuration has none, and no mapping.
 * @param {State} state the state
 * @returns {Promise<{ sync: Record<string, unknown> | undefined; mappings: unknown[] }>} the configuration (undefined when the tenant has none) and its entries
 * @throws {FrodoError} if the configuration cannot be read, or holds no list of mappings
 */
async function readStoredSync({ state }: { state: State }): Promise<{
  sync: Record<string, unknown> | undefined;
  mappings: unknown[];
}> {
  const sync = await readSyncDocument(state);
  // a deployment without the legacy sync configuration holds no legacy mapping
  if (sync === undefined) return { sync: undefined, mappings: [] };
  const mappings = isJsonObject(sync) ? sync.mappings : undefined;
  if (!isJsonObject(sync) || !Array.isArray(mappings)) {
    throw new FrodoError(
      'Error reading sync mappings: the sync configuration does not hold a list of mappings'
    );
  }
  return { sync, mappings };
}

/**
 * The entries of the `sync` configuration as it stores them (see {@link readStoredSync}).
 * @param {State} state the state
 * @returns {Promise<unknown[]>} the entries
 * @throws {FrodoError} if the configuration cannot be read, or holds no list of mappings
 */
async function readStoredSyncMappings({
  state,
}: {
  state: State;
}): Promise<unknown[]> {
  return (await readStoredSync({ state })).mappings;
}

/**
 * A legacy mapping as it is written: without the `_id` (`sync/<name>`) and the `syncAfter` that the library derives from the
 * place of an entry when it reads one. The library writes neither into the `sync` configuration: the order of its entries is
 * the order of the mappings. The mapping is not changed.
 * @param {unknown} mapping the mapping as a caller or a file holds it
 * @returns {unknown} the mapping to write
 */
function withoutDerived(mapping: unknown): unknown {
  if (!isJsonObject(mapping)) return mapping;
  const written = { ...mapping };
  delete written.syncAfter;
  if (String(written._id).startsWith(SYNC_MAPPING_PREFIX)) delete written._id;
  return written;
}

/**
 * The entries of the `sync` configuration with one mapping put in the place of the first entry that matches, or added at the
 * end; every other entry stays as it is.
 */
function withMapping(
  mappings: unknown[],
  matches: (entry: Record<string, unknown>) => boolean,
  mapping: unknown
): unknown[] {
  const place = mappings.findIndex(
    (entry) => isJsonObject(entry) && matches(entry)
  );
  const written = [...mappings];
  if (place === -1) written.push(mapping);
  else written[place] = mapping;
  return written;
}

/**
 * Write one legacy mapping into the `sync` configuration without touching anything else of it: read the configuration as it is
 * stored (`GET config/sync`), put the mapping in the place of the entry that has its name, or add it at the end, and write the
 * configuration back (`PUT config/sync`) with every other entry and every other property as they were read. The derived `_id` and
 * `syncAfter` that the library gives a mapping it reads are written into no entry: not the other ones, and not this one (see
 * `withoutDerived`).
 * @param {string} name the name of the mapping
 * @param {Record<string, unknown>} mapping the mapping, with its placeholders filled, as the file holds it
 * @param {State} state the state
 * @returns {Promise<void>} a promise that resolves when the configuration is written
 * @throws {FrodoError} if the configuration cannot be read or written, or holds no list of mappings
 */
async function writeLegacyMapping({
  name,
  mapping,
  state,
}: {
  name: string;
  mapping: Record<string, unknown>;
  state: State;
}): Promise<void> {
  const { sync, mappings } = await readStoredSync({ state });
  const written = withMapping(
    mappings,
    (entry) => entry.name === name,
    withoutDerived(mapping)
  );
  try {
    await putConfigEntity({
      entityId: 'sync',
      entityData: { ...sync, mappings: written } as IdObjectSkeletonInterface,
      state,
    });
  } catch (error) {
    throw new FrodoError(
      `Error updating sync mapping ${SYNC_MAPPING_PREFIX}${name}`,
      error
    );
  }
}

/**
 * Pull the connector mappings (see the facade method). Without `legacyOnly` they are read with `readMappings` (two requests); with
 * it, the entries of the `sync` configuration are read as they are stored (one request).
 * @param {boolean} options.legacyOnly Optional. Read the entries of the `sync` configuration only, as they are stored. Default: false
 * @param {ObjectSelector} options.select Optional. The mappings to put into the file set (see the facade method); all of them when it is left out. It counts only when the options hold it themselves
 * @param {State} options.state the state
 * @returns {Promise<PullResult>} the file set and the findings
 * @throws {FrodoError} if the mappings cannot be read, or an answer holds no list
 */
export async function pullConnectorMappingsConfig(options: {
  legacyOnly?: boolean;
  select?: ObjectSelector;
  state: State;
}): Promise<PullResult> {
  const { legacyOnly = false, state } = options;
  const { selector, refused } = selectionOfPull(options);
  if (refused !== undefined) return refused;
  return splitConnectorMappingsConfig(
    legacyOnly
      ? await readStoredSyncMappings({ state })
      : await readMappings({ state }),
    selector
  );
}

/**
 * The id under which a mapping is written: `sync/<name>` for a JSON that has no `_id` or that has this one, and `mapping/<name>`
 * for a JSON that has this one. Any other `_id` is not an id of the mapping, and the JSON is not written.
 * @param {Record<string, unknown>} mapping the mapping, with its placeholders filled
 * @param {string} name the name of the mapping, which is the `name` that its JSON holds
 * @returns {string} the id
 * @throws {FrodoError} if the `_id` is not one of the two ids of the name, or the name cannot be the name of a mapping configuration
 */
export function mappingIdOf(
  mapping: Record<string, unknown>,
  name: string
): string {
  const id = mapping._id;
  if (id === undefined || id === `${SYNC_MAPPING_PREFIX}${name}`) {
    return `${SYNC_MAPPING_PREFIX}${name}`;
  }
  if (id === `${MAPPING_PREFIX}${name}`) {
    if (!isRequestSegment(name)) {
      throw new FrodoError(
        'its name is not a name that a mapping configuration can have'
      );
    }
    return id;
  }
  throw new FrodoError(
    'its _id is not "sync/" or "mapping/" followed by its name'
  );
}

/**
 * What keeps a folder out of a replacement of the `sync` configuration: it cannot be read, it is a mapping configuration (the
 * replacement writes the `sync` configuration only), or its `_id` is not one of the two ids of a legacy mapping.
 * @param {ObjectFolderRead} read what the merge read of the folder
 * @returns {Error | undefined} why the folder cannot be written into the replacement, or undefined when it can
 */
function whyNotInReplacement(read: ObjectFolderRead): Error | undefined {
  if (read.error) return read.error;
  const mapping = read.object as Record<string, unknown>;
  if (isNewMappingEntry(mapping)) {
    return new FrodoError(
      'it is a mapping configuration, and the replacement of the sync configuration does not write one'
    );
  }
  try {
    mappingIdOf(mapping, read.id);
  } catch (error) {
    return error as Error;
  }
  return undefined;
}

/**
 * Push the connector mappings (see the facade method). Without `replaceAll` each legacy mapping is written into the stored `sync`
 * configuration with `writeLegacyMapping` and each new mapping with `updateMapping`, through the engine of the folders (which
 * checks each mapping for the ESVs that it names, before it is written); with it the `sync` configuration is replaced with the
 * legacy mappings of the file set, in one request that this function checks itself: it reads all the folders first, refuses the
 * replacement when one of them cannot be used, asks for the ESVs that each mapping names (`assertEsvPlaceholdersInDataBeforeWrite`),
 * and only when every folder can be used and none is refused sends one `PUT config/sync` of `{ _id: 'sync', mappings }`, in the
 * order of the folder names. Each folder has an outcome: its own error, or that nothing was sent, or the failure of the one
 * request.
 * @param {FileSetReader} options.reader the reader of the file set
 * @param {boolean} options.replaceAll Optional. Replace the `sync` configuration, which deletes the legacy mappings that the file set lacks. Default: false
 * @param {ObjectSelector} options.select Optional. The mappings to push (see the facade method); every folder when it is left out. It counts only when the options hold it themselves
 * @param {State} options.state the state
 * @returns {Promise<PushOutcome[]>} one outcome for each folder, in the order of the folder names
 * @throws {FrodoError} if the reader cannot list the folder, `replaceAll` is set and the file set holds no mapping, `select` is given with `replaceAll`, or the selection is refused
 */
export async function pushConnectorMappingsConfig(options: {
  reader: FileSetReader;
  replaceAll?: boolean;
  select?: ObjectSelector;
  state: State;
}): Promise<PushOutcome[]> {
  // the names that files wrote are those of this push
  resetEsvNamesWrittenInFiles(options.state);
  const { reader, replaceAll = false, state } = options;
  const select = selectionOfPush(options);
  // a replacement deletes what the file set lacks, and a selection would make the file set lack everything else
  if (select !== undefined && replaceAll) {
    throw new FrodoError(
      'Nothing was sent: a selection cannot replace the sync configuration, which would delete every mapping that the selection does not name.'
    );
  }
  if (!replaceAll) {
    return mergeAndWriteObjectFolders({
      spec: CONNECTOR_MAPPINGS_SPEC,
      reader,
      state,
      select,
      write: async (mapping, name) => {
        const mappingId = mappingIdOf(mapping, name);
        // a legacy mapping is one entry of the stored `sync` configuration, which is read and written back as it is
        if (isLegacyMapping(mappingId)) {
          await writeLegacyMapping({ name, mapping, state });
        } else {
          await updateMapping({
            mappingId,
            mappingData: mapping as MappingSkeleton,
            state,
          });
        }
      },
    });
  }
  const reads = await mergeConnectorMappingsConfig({ reader, state });
  // an empty list would delete every mapping of the tenant
  if (reads.length === 0) {
    throw new FrodoError(
      'Nothing was sent: the file set holds no mapping, and replacing the sync configuration with an empty list would delete every mapping.'
    );
  }
  // what keeps each folder out of the replacement, and one outcome for each folder with the id that a message may show
  const refusals = reads.map(whyNotInReplacement);
  const objects = reads.map((read, place) => ({
    id: read.shown ?? read.id,
    place,
  }));
  // the replacement is one request for the whole file set: it is decided once, when the outcome of the first folder is made, and
  // the outcome of every folder tells what was decided
  let decision: Promise<void> | undefined;
  let failure: Error | undefined;
  return runPerObject({
    objects,
    work: async ({ object }) => {
      decision ??= (async () => {
        // a mapping that names an ESV that the tenant does not hold is refused like a folder that cannot be used, and nothing is sent
        if (refusals.every((refusal) => refusal === undefined)) {
          for (const [place, read] of reads.entries()) {
            try {
              await assertEsvPlaceholdersInDataBeforeWrite({
                data: read.object,
                fromFiles: true,
                state,
              });
            } catch (error) {
              // the error of a failed read of the ESVs holds the request that failed, with its headers (the bearer token)
              refusals[place] = withoutRequest(error);
            }
          }
        }
        if (refusals.every((refusal) => refusal === undefined)) {
          try {
            await putConfigEntity({
              entityId: 'sync',
              entityData: {
                _id: 'sync',
                mappings: reads.map((read) => withoutDerived(read.object)),
              } as IdObjectSkeletonInterface,
              state,
            });
          } catch (error) {
            // the request that failed holds its headers, which hold the bearer token, and its body, which holds every mapping
            failure = withoutRequest(
              new FrodoError(
                'Error replacing the mappings of the sync configuration',
                error
              )
            );
          }
        }
      })();
      await decision;
      const own = refusals[object.place];
      if (own) throw own;
      if (refusals.some((refusal) => refusal !== undefined)) {
        throw new FrodoError(
          'Nothing was sent: the sync configuration is replaced only when every folder of the file set can be used, and another one cannot.'
        );
      }
      if (failure) throw failure;
    },
  });
}
