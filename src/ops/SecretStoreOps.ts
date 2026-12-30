import {
  createSecretStoreMapping as _createSecretStoreMapping,
  deleteSecretStore as _deleteSecretStore,
  deleteSecretStoreMapping as _deleteSecretStoreMapping,
  getSecretStore,
  getSecretStoreMapping,
  getSecretStoreMappings,
  getSecretStores,
  getSecretStoreSchema,
  putSecretStore,
  putSecretStoreMapping,
  SecretStoreMappingSkeleton,
  SecretStoreSchemaSkeleton,
  SecretStoreSkeleton,
} from '../api/SecretStoreApi';
import Constants from '../shared/Constants';
import { State } from '../shared/State';
import {
  createProgressIndicator,
  debugMessage,
  stopProgressIndicator,
  updateProgressIndicator,
} from '../utils/Console';
import { getMetadata, getResult } from '../utils/ExportImportUtils';
import { type FileSetReader } from '../utils/FileSetUtils';
import { getCurrentRealmName } from '../utils/ForgeRockUtils';
import { FrodoError } from './FrodoError';
import {
  listedRealm,
  mergeAndWriteRealmList,
  mergeRealmList,
  ownMemberOf,
  readAndSplitRealmList,
  selectionOf,
  splitRealmList,
  type ListRead,
  type RealmRead,
  type RealmSpecOf,
  type SelectionRules,
} from './internal/FileSetEngine';
import {
  itemsOfPage,
  objectOfAnswer,
  skipWhenNotAvailable,
  wrapFailure,
} from './internal/OperationNotAvailable';
import {
  ExportMetaData,
  ResultCallback,
  type ConfigTypeDescriptor,
  type ObjectSelector,
  type PullResult,
  type PushOutcome,
} from './OpsTypes';
import { getRealms } from './RealmOps';

export type SecretStore = {
  /**
   * Create an empty secret store export template
   * @returns {SecretStoreExportInterface} an empty secret store export template
   */
  createSecretStoreExportTemplate(): SecretStoreExportInterface;
  /**
   * Create secret store mapping. Will throw if type is not defined and multiple secret stores with the same id are found.
   * @param {string} secretStoreId Secret store id
   * @param {string | undefined} secretStoreTypeId Secret store type id (optional)
   * @param {SecretStoreMappingSkeleton} secretStoreMappingData The secret store mapping data,
   * @param {boolean} globalConfig true if the secret store is global, false otherwise. Default: false.
   * @returns {Promise<SecretStoreMappingSkeleton>} a promise that resolves to a secret store mapping object of the mapping created
   */
  createSecretStoreMapping(
    secretStoreId: string,
    secretStoreTypeId: string | undefined,
    secretStoreMappingData: SecretStoreMappingSkeleton,
    globalConfig?: boolean
  ): Promise<SecretStoreMappingSkeleton>;
  /**
   * Read secret store by id. Will throw if type is not defined and multiple secret stores with the same id are found.
   * @param {string} secretStoreId Secret store id
   * @param {string | undefined} secretStoreTypeId Secret store type id (optional)
   * @param {boolean} globalConfig true if global secret store is the target of the operation, false otherwise. Default: false.
   * @returns {Promise<SecretStoreSkeleton>} a promise that resolves to a secret store object
   */
  readSecretStore(
    secretStoreId: string,
    secretStoreTypeId: string | undefined,
    globalConfig?: boolean
  ): Promise<SecretStoreSkeleton>;
  /**
   * Read secret store schema
   * @param {string} secretStoreTypeId Secret store type id
   * @param {boolean} globalConfig true if the secret store is global, false otherwise. Default: false.
   * @returns {Promise<SecretStoreSchemaSkeleton>} a promise that resolves to a secret store schema object
   */
  readSecretStoreSchema(
    secretStoreTypeId: string,
    globalConfig?: boolean
  ): Promise<SecretStoreSchemaSkeleton>;
  /**
   * Read all secret stores. In a PingOne Advanced Identity Cloud tenant the one store that exists (ESV) is read. A realm that the deployment does not offer secret stores in (the root realm of such a tenant) is not a realm without secret stores: the call fails with the error code OPERATION_NOT_AVAILABLE instead of answering an empty list. An answer that is not a list of stores (not a store on Cloud), and a list that says it is cut, fail as well.
   * @param {boolean} globalConfig true if global secret stores are the target of the operation, false otherwise. Default: false.
   * @returns {Promise<SecretStoreSkeleton[]>} a promise that resolves to an array of secret store objects
   * @throws {FrodoError} with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer secret stores; without a code if the request fails or the answer is not what was asked for
   */
  readSecretStores(globalConfig?: boolean): Promise<SecretStoreSkeleton[]>;
  /**
   * Read secret store mapping. Will throw if type is not defined and multiple secret stores with the same id are found.
   * @param {string} secretStoreId Secret store id
   * @param {string | undefined} secretStoreTypeId Secret store type id (optional)
   * @param {string} secretId Secret store mapping label
   * @param {boolean} globalConfig true if the secret store is global, false otherwise. Default: false.
   * @returns {Promise<SecretStoreMappingSkeleton>} a promise that resolves to an array of secret store mapping objects
   */
  readSecretStoreMapping(
    secretStoreId: string,
    secretStoreTypeId: string | undefined,
    secretId: string,
    globalConfig?: boolean
  ): Promise<SecretStoreMappingSkeleton>;
  /**
   * Read secret store mappings. Will throw if type is not defined and multiple secret stores with the same id are found.
   * @param {string} secretStoreId Secret store id
   * @param {string | undefined} secretStoreTypeId Secret store type id (optional)
   * @param {boolean} globalConfig true if the secret store is global, false otherwise. Default: false.
   * @returns {Promise<SecretStoreMappingSkeleton[]>} a promise that resolves to an array of secret store mapping objects
   */
  readSecretStoreMappings(
    secretStoreId: string,
    secretStoreTypeId: string | undefined,
    globalConfig?: boolean
  ): Promise<SecretStoreMappingSkeleton[]>;
  /**
   * Export a single secret store by id. The response can be saved to file as is. Will throw if type is not defined and multiple secret stores with the same id are found.
   * @param {string} secretStoreId Secret store id
   * @param {string | undefined} secretStoreTypeId Secret store type id (optional)
   * @param {boolean} globalConfig true if global secret store is the target of the operation, false otherwise. Default: false.
   * @returns {Promise<SecretStoreExportInterface>} Promise resolving to a SecretStoreExportInterface object.
   */
  exportSecretStore(
    secretStoreId: string,
    secretStoreTypeId: string | undefined,
    globalConfig?: boolean
  ): Promise<SecretStoreExportInterface>;
  /**
   * Export all secret stores. The response can be saved to file as is. A realm that the deployment does not offer secret stores in has none to export: the export holds none. A secret store whose mappings cannot be read is not exported: the callback gets one error that names the store, or, without a callback, the function throws.
   * @param {boolean} globalConfig true if global secret stores are the target of the operation, false otherwise. Default: false.
   * @param {ResultCallback} resultCallback Optional callback to process individual results
   * @returns {Promise<SecretStoreExportInterface>} Promise resolving to a SecretStoreExportInterface object.
   */
  exportSecretStores(
    globalConfig?: boolean,
    resultCallback?: ResultCallback<SecretStoreSkeleton>
  ): Promise<SecretStoreExportInterface>;
  /**
   * Update secret store
   * @param {SecretStoreSkeleton} secretStoreData secret store to import
   * @param {boolean} globalConfig true if the secret store is global, false otherwise. Default: false.
   * @returns {Promise<SecretStoreSkeleton>} a promise that resolves to a secret store object
   */
  updateSecretStore(
    secretStoreData: SecretStoreSkeleton,
    globalConfig?: boolean
  ): Promise<SecretStoreSkeleton>;
  /**
   * Update secret store mapping. Will throw if type is not defined and multiple secret stores with the same id are found.
   * @param {string} secretStoreId Secret store id
   * @param {string | undefined} secretStoreTypeId Secret store type id (optional)
   * @param {SecretStoreMappingSkeleton} secretStoreMappingData secret store mapping to import
   * @param {boolean} globalConfig true if the secret store mapping is global, false otherwise. Default: false.
   * @returns {Promise<SecretStoreMappingSkeleton>} a promise that resolves to a secret store mapping object
   */
  updateSecretStoreMapping(
    secretStoreId: string,
    secretStoreTypeId: string | undefined,
    secretStoreMappingData: SecretStoreMappingSkeleton,
    globalConfig?: boolean
  ): Promise<SecretStoreMappingSkeleton>;
  /**
   * Import secret stores and mappings. Every secret store and every mapping is tried: a mapping that the tenant refuses does not stop the others. A secret store that cannot be imported, or one of whose mappings cannot be imported, is reported to the callback once as an error that names the store and holds one error for each mapping that was refused, which names its secret label, and is not part of the result. Without a callback, the function throws one error that holds the errors of those stores, after everything was tried. A mapping of a secret label of an OAuth2 client is refused until a client names the label, so import the objects that name secret labels first. When it is given a store id and the store in the file has no type, it looks the type up, and a realm that does not offer secret stores is reported that way too, with the code OPERATION_NOT_AVAILABLE in the chain of the error.
   * @param {SecretStoreExportInterface} importData secret store import data
   * @param {boolean} globalConfig true if the secret store mapping is global, false otherwise. Default: false.
   * @param {string} secretStoreId optional secret store id. If supplied, only the secret store of that id is imported.
   * @param {string} secretStoreTypeId optional secret store type id
   * @param {ResultCallback} resultCallback Optional callback to process individual results
   * @returns {Promise<SecretStoreExportSkeleton[]>} the imported secret stores and mappings
   */
  importSecretStores(
    importData: SecretStoreExportInterface,
    globalConfig?: boolean,
    secretStoreId?: string,
    secretStoreTypeId?: string,
    resultCallback?: ResultCallback<SecretStoreSkeleton>
  ): Promise<SecretStoreExportSkeleton[]>;
  /**
   * Delete secret store by id. A PingOne Advanced Identity Cloud tenant refuses the delete before any request, with an error of its own that has no code (it always did); on the other deployments a store that cannot be looked up because the realm does not offer secret stores fails with the code OPERATION_NOT_AVAILABLE in the chain of the error.
   * @param {string} secretStoreId Secret store id
   * @param {string | undefined} secretStoreTypeId Secret store type id (optional)
   * @param {boolean} globalConfig true if the secret store mapping is global, false otherwise. Default: false.
   * @returns {Promise<SecretStoreSkeleton>} a promise that resolves to a secret store object
   * @throws {FrodoError} If the secret store id (unless the store is of the type that has one store and no id) or its type leaves the route of the request. The request path guard of the library refuses it, and nothing is sent.
   */
  deleteSecretStore(
    secretStoreId: string,
    secretStoreTypeId: string | undefined,
    globalConfig?: boolean
  ): Promise<SecretStoreSkeleton>;
  /**
   * Delete all secret stores. A realm that the deployment does not offer secret stores in is not an empty realm: nothing is deleted and the error carries the code OPERATION_NOT_AVAILABLE. A PingOne Advanced Identity Cloud tenant refuses the delete before any request, with an error of its own that has no code (it always did): the code is for the other deployments.
   * @param {boolean} globalConfig true if the secret store mappings are global, false otherwise. Default: false.
   * @param {ResultCallback} resultCallback Optional callback to process individual results
   * @returns {Promise<SecretStoreSkeleton[]>} a promise that resolves to an array of secret store objects
   * @throws {FrodoError} With the code `OPERATION_NOT_AVAILABLE` if the realm does not offer secret stores. A store that the tenant lists with an id that leaves the route of the request is not deleted and counts as one that failed, as a delete that fails does: the request for it is refused.
   */
  deleteSecretStores(
    globalConfig?: boolean,
    resultCallback?: ResultCallback<SecretStoreSkeleton>
  ): Promise<SecretStoreSkeleton[]>;
  /**
   * Delete secret store mapping
   * @param {string} secretStoreId Secret store id
   * @param {string | undefined} secretStoreTypeId Secret store type id (optional)
   * @param {string} secretId Secret store mapping label. It is the last segment of the URL of the mapping, that is the `_id` of the mapping: it equals the label for a mapping that this library or the admin console created, but not for one created without an `_id` (the server then generates one and answers 404 to the label)
   * @param {boolean} globalConfig true if the secret store mapping is global, false otherwise. Default: false.
   * @returns {Promise<SecretStoreMappingSkeleton>} a promise that resolves to a secret store mapping object
   * @throws {FrodoError} If the secret store id (unless the store is of the type that has one store and no id), its type or the id of the mapping leaves the route of the request. The request path guard of the library refuses it, and nothing is sent.
   */
  deleteSecretStoreMapping(
    secretStoreId: string,
    secretStoreTypeId: string | undefined,
    secretId: string,
    globalConfig?: boolean
  ): Promise<SecretStoreMappingSkeleton>;
  /**
   * Delete secret store mappings
   * @param {string} secretStoreId Secret store id
   * @param {string | undefined} secretStoreTypeId Secret store type id (optional)
   * @param {boolean} globalConfig true if the secret store mapping is global, false otherwise. Default: false.
   * @param {ResultCallback} resultCallback Optional callback to process individual results
   * @returns {Promise<SecretStoreMappingSkeleton[]>} a promise that resolves to a secret store mapping object
   * @throws {FrodoError} If the secret store id (unless the store is of the type that has one store and no id) or its type leaves the route of the request. The request path guard of the library refuses it, and nothing is sent. A mapping that the tenant lists with an id that leaves the route of the request is not deleted and counts as one that failed, as a delete that fails does: the request for it is refused.
   */
  deleteSecretStoreMappings(
    secretStoreId: string,
    secretStoreTypeId: string | undefined,
    globalConfig?: boolean,
    resultCallback?: ResultCallback<SecretStoreMappingSkeleton>
  ): Promise<SecretStoreMappingSkeleton[]>;
  /**
   * Function that returns true if the given secret store type can have mappings, false otherwise
   * @param secretStoreTypeId The secret store type
   * @returns true if the given secret store type can have mappings, false otherwise
   */
  canSecretStoreHaveMappings(secretStoreTypeId: string): boolean;
  /**
   * Pull the secret mappings of the ESV secret store of every realm (or of one realm) as a file set. The file set holds one file for each mapping, `realms/<realm folder>/secret-mappings/<name>.json`, where the folder of a realm is its name, and owns the folder of every realm that was read, also when the realm has no mapping. The pull reads the mappings of a realm with `readSecretStoreMappings` of the store `ESV` of the type `GoogleSecretManagerSecretStoreProvider`, which is one request for the list, and splits the list items as they are: a mapping is never read a second time, and the list of realms is read first when no realm was asked for. The file is the mapping as the tenant has it, with its `_rev`, with the keys in order and every `${` escaped, so that a push reads it as text. The name of a file is the id of the mapping, made into a name that a file can have. What cannot be written is a finding and not an error, so one bad entry does not stop the others: a mapping whose id is not one name, or holds `${`, or leaves no file name, or has the file name of another mapping (the id that sorts first keeps it, also on a file system that ignores case). A realm that cannot be read is an `unreadable` finding that names its folder, and the other realms are still pulled; it owns no folder, so that a caller that cleans owned folders removes nothing for it. A realm whose folder is the folder of an earlier realm on a file system that ignores case or Unicode form (`Alpha` and `alpha`) is a `collision` finding that names its folder and the folder of the earlier realm, and the earlier realm is written. A list of realms that cannot be read is one `unreadable` finding that names the list (`realms`), with the status. The root realm has no secret mappings of this store and no request is made for it: a Cloud deployment leaves it out of the list of realms and answers it with a `notice` finding when it was asked for, and any other deployment answers it with a `notice` finding. The id of a finding is `<realm folder>/<id>`, and `<realm folder>` for a finding about the realm. Nothing is written: the caller writes the file set where it wants it. Given `select`, the pull keeps the selected mappings only, in every realm that was read: the mapping whose `_id` is an id (`{ id }`), the mapping with a name (`{ name }`, which is its `_id` too, as a mapping has no other name) or the mappings whose `_id` starts with one of the prefixes (`{ prefixes }`), exactly one of the three. It sends the requests of the pull of every mapping and splits every list whole, so that the names and the collisions are decided as they are for every mapping, and keeps the files and the findings of the selected mappings; a finding has the `name` of the mapping, and the findings about a realm or the list of realms are kept. The file set then owns no folder, so that a caller that cleans owned folders removes nothing. A realm that was read and has no mapping with the id or the name is one `unreadable` finding (`<realm folder>/<id>` for an id; the name, and no id, for a name), so a caller that looks for one mapping finds it when any realm gives its file; a selection by prefix that matches nothing has none. A selection that is refused (see `ObjectSelector`) is one `refused` finding, and no request is sent.
   * @param {string} realm Optional. The one realm to pull; every realm of the deployment when it is left out
   * @param {ObjectSelector} select Optional. The mappings to pull: `{ id }`, `{ name }` or `{ prefixes }`; every mapping when it is left out
   * @returns {Promise<PullResult>} a promise resolving to the file set and the findings of the pull: what was not put into it, and what the caller should be told
   */
  pullSecretMappingsConfig(
    realm?: string,
    select?: ObjectSelector
  ): Promise<PullResult>;
  /**
   * Push the secret mappings of the ESV secret store from a file set: for every realm that the file set has a folder for (or the one that was asked for), list the folder `realms/<realm folder>/secret-mappings` through the reader, read every file of it whose name ends in `.json` (no other file is read), fill its placeholders (`${NAME}`) with the values that the state holds (and, when the switch of the state for it is on, with the variables of the process), and write each mapping with `updateSecretStoreMapping` (one `PUT` for each, without its `_rev`), with the state set to its realm. The id of a mapping is the `_id` that its file holds once its placeholders are filled (a placeholder can make it), and never the name of the file; it has to be one name and must not hold `${`, and the `secretId` of the file has to be the same text, because the request is made for the `secretId`: a file whose two differ fails with no request. The mappings are written in the order of their ids, realm by realm. The root realm is not visited: a Cloud deployment leaves it out, and any other deployment answers it with one outcome that has `skipped` and no error. Two files of one folder whose ids differ only in case are not both pushed: the later file (in the order of the paths) fails with an error that names the path of the earlier one. A mapping is never deleted. Push the objects that name secret labels before their mappings: a tenant refuses the mapping of a secret label of an OAuth2 client until a client names the label (that mapping is then the error of its outcome, and the others are written). Whatever fails for a mapping (a file that cannot be read or is not JSON, a placeholder that has no value, a refused id, a refusal of the tenant) is the error of its outcome, and the push does not throw for it: the other mappings are pushed. The id of an outcome is `<realm folder>/<id>`, or the path of the file when it could not be used. Given `select`, the push writes the selected mappings only (by `_id`, by name, which is the `_id` too, or by prefixes of it), in every realm that the push visits. The files of a realm are read as they are for every mapping, with the placeholders filled, and the object that a file holds is matched before anything of it is checked: the file of another mapping is not used, whatever else is wrong with it (it has no outcome, its ESVs are not checked and nothing is sent for it). A file that cannot be read as an object is left alone (`skipped`) when a selected mapping was found in another file of its realm, and is the error of its outcome when none was. Every selected file of a realm that holds an id that another selected file of it holds fails. A realm in which no file holds the mapping that an id or a name selects, and none failed, has one outcome with an error, whose id is the realm folder (also a realm folder that holds no mappings at all), so a caller that looks for one mapping finds it when any realm has its outcome; a selection by prefix has none. A selection that is refused (see `ObjectSelector`) throws before a folder is listed or read, with a message that holds nothing of what the caller gave.
   * @param {FileSetReader} reader the reader of the file set
   * @param {string} realm Optional. The one realm to push; every realm that the file set has a folder for when it is left out
   * @param {ObjectSelector} select Optional. The mappings to push: `{ id }`, `{ name }` or `{ prefixes }`; every file when it is left out
   * @returns {Promise<PushOutcome[]>} a promise resolving to one outcome for each file, realm by realm, in the order of the ids, each with the id and the error, if there was one
   * @throws {FrodoError} if the reader cannot list the folder `realms`, or the selection is refused
   */
  pushSecretMappingsConfig(
    reader: FileSetReader,
    realm?: string,
    select?: ObjectSelector
  ): Promise<PushOutcome[]>;
};

export default (state: State): SecretStore => {
  return {
    createSecretStoreExportTemplate(): SecretStoreExportInterface {
      return createSecretStoreExportTemplate({ state });
    },
    async createSecretStoreMapping(
      secretStoreId: string,
      secretStoreTypeId: string | undefined,
      secretStoreMappingData: SecretStoreMappingSkeleton,
      globalConfig: boolean = false
    ): Promise<SecretStoreMappingSkeleton> {
      return createSecretStoreMapping({
        secretStoreId,
        secretStoreTypeId,
        secretStoreMappingData,
        globalConfig,
        state,
      });
    },
    async readSecretStore(
      secretStoreId: string,
      secretStoreTypeId: string | undefined,
      globalConfig: boolean = false
    ): Promise<SecretStoreSkeleton> {
      return readSecretStore({
        secretStoreId,
        secretStoreTypeId,
        globalConfig,
        state,
      });
    },
    readSecretStoreSchema(
      secretStoreTypeId: string,
      globalConfig: boolean = false
    ): Promise<SecretStoreSchemaSkeleton> {
      return readSecretStoreSchema({
        secretStoreTypeId,
        globalConfig,
        state,
      });
    },
    async readSecretStores(
      globalConfig: boolean = false
    ): Promise<SecretStoreSkeleton[]> {
      return readSecretStores({ globalConfig, state });
    },
    async readSecretStoreMapping(
      secretStoreId: string,
      secretStoreTypeId: string | undefined,
      secretId: string,
      globalConfig: boolean = false
    ): Promise<SecretStoreMappingSkeleton> {
      return readSecretStoreMapping({
        secretStoreId,
        secretStoreTypeId,
        secretId,
        globalConfig,
        state,
      });
    },
    async readSecretStoreMappings(
      secretStoreId: string,
      secretStoreTypeId: string | undefined,
      globalConfig: boolean = false
    ): Promise<SecretStoreMappingSkeleton[]> {
      return readSecretStoreMappings({
        secretStoreId,
        secretStoreTypeId,
        globalConfig,
        state,
      });
    },
    async exportSecretStore(
      secretStoreId: string,
      secretStoreTypeId: string | undefined,
      globalConfig: boolean = false
    ): Promise<SecretStoreExportInterface> {
      return exportSecretStore({
        secretStoreId,
        secretStoreTypeId,
        globalConfig,
        state,
      });
    },
    async exportSecretStores(
      globalConfig: boolean = false,
      resultCallback: ResultCallback<SecretStoreSkeleton> = void 0
    ): Promise<SecretStoreExportInterface> {
      return exportSecretStores({ globalConfig, resultCallback, state });
    },
    async updateSecretStore(
      secretStoreData: SecretStoreSkeleton,
      globalConfig: boolean = false
    ): Promise<SecretStoreSkeleton> {
      return updateSecretStore({
        secretStoreData,
        globalConfig,
        state,
      });
    },
    async updateSecretStoreMapping(
      secretStoreId: string,
      secretStoreTypeId: string | undefined,
      secretStoreMappingData: SecretStoreMappingSkeleton,
      globalConfig: boolean = false
    ): Promise<SecretStoreMappingSkeleton> {
      return updateSecretStoreMapping({
        secretStoreId,
        secretStoreTypeId,
        secretStoreMappingData,
        globalConfig,
        state,
      });
    },
    async importSecretStores(
      importData: SecretStoreExportInterface,
      globalConfig: boolean = false,
      secretStoreId?: string,
      secretStoreTypeId?: string,
      resultCallback: ResultCallback<SecretStoreSkeleton> = void 0
    ): Promise<SecretStoreExportSkeleton[]> {
      return importSecretStores({
        importData,
        globalConfig,
        secretStoreId,
        secretStoreTypeId,
        resultCallback,
        state,
      });
    },
    async deleteSecretStore(
      secretStoreId: string,
      secretStoreTypeId: string | undefined,
      globalConfig: boolean = false
    ): Promise<SecretStoreSkeleton> {
      return deleteSecretStore({
        secretStoreId,
        secretStoreTypeId,
        globalConfig,
        state,
      });
    },
    async deleteSecretStores(
      globalConfig: boolean = false,
      resultCallback?: ResultCallback<SecretStoreSkeleton>
    ): Promise<SecretStoreSkeleton[]> {
      return deleteSecretStores({
        globalConfig,
        resultCallback,
        state,
      });
    },
    async deleteSecretStoreMapping(
      secretStoreId: string,
      secretStoreTypeId: string | undefined,
      secretId: string,
      globalConfig: boolean = false
    ): Promise<SecretStoreMappingSkeleton> {
      return deleteSecretStoreMapping({
        secretStoreId,
        secretStoreTypeId,
        secretId,
        globalConfig,
        state,
      });
    },
    deleteSecretStoreMappings(
      secretStoreId: string,
      secretStoreTypeId: string | undefined,
      globalConfig: boolean = false,
      resultCallback?: ResultCallback<SecretStoreMappingSkeleton>
    ): Promise<SecretStoreMappingSkeleton[]> {
      return deleteSecretStoreMappings({
        secretStoreId,
        secretStoreTypeId,
        globalConfig,
        resultCallback,
        state,
      });
    },
    canSecretStoreHaveMappings,
    async pullSecretMappingsConfig(realm, select) {
      return pullSecretMappingsConfig({ realm, select, state });
    },
    async pushSecretMappingsConfig(reader, realm, select) {
      return pushSecretMappingsConfig({ reader, realm, select, state });
    },
  };
};

export const SECRET_STORES_WITH_NO_MAPPINGS = [
  'EnvironmentAndSystemPropertySecretStore',
  'FileSystemSecretStore',
];

export type SecretStoreExportSkeleton = SecretStoreSkeleton & {
  mappings?: SecretStoreMappingSkeleton[];
};

export interface SecretStoreExportInterface {
  meta?: ExportMetaData;
  secretstore: Record<string, SecretStoreExportSkeleton>;
}

/**
 * Create an empty secret store export template
 * @returns {SecretStoreExportInterface} an empty secret store export template
 */
export function createSecretStoreExportTemplate({
  state,
}: {
  state: State;
}): SecretStoreExportInterface {
  return {
    meta: getMetadata({ state }),
    secretstore: {},
  };
}

/**
 * Create secret store mapping. Will throw if type is not defined and multiple secret stores with the same id are found.
 * @param {string} secretStoreId Secret store id
 * @param {string | undefined} secretStoreTypeId Secret store type id (optional)
 * @param {SecretStoreMappingSkeleton} secretStoreMappingData The secret store mapping data,
 * @param {boolean} globalConfig true if the secret store is global, false otherwise. Default: false.
 * @returns {Promise<SecretStoreMappingSkeleton>} a promise that resolves to a secret store mapping object of the mapping created
 */
export async function createSecretStoreMapping({
  secretStoreId,
  secretStoreTypeId,
  secretStoreMappingData,
  globalConfig = false,
  state,
}: {
  secretStoreId: string;
  secretStoreTypeId: string | undefined;
  secretStoreMappingData: SecretStoreMappingSkeleton;
  globalConfig: boolean;
  state: State;
}): Promise<SecretStoreMappingSkeleton> {
  try {
    debugMessage({
      message: `SecretStoreOps.createSecretStoreMapping: start`,
      state,
    });
    if (!secretStoreTypeId)
      secretStoreTypeId = (
        await findSecretStore({ secretStoreId, globalConfig, state })
      )._type._id;
    if (!canSecretStoreHaveMappings(secretStoreTypeId))
      throw new FrodoError(
        `Cannot create mappings for the ${getCurrentRealmName(state) + ' realm'} secret store type '${secretStoreTypeId}'`
      );
    const mapping = await _createSecretStoreMapping({
      secretStoreId,
      secretStoreTypeId,
      secretStoreMappingData,
      globalConfig,
      state,
    });
    debugMessage({
      message: `SecretStoreOps.createSecretStoreMapping: end`,
      state,
    });
    return mapping;
  } catch (error) {
    throw new FrodoError(
      `Error creating mapping '${secretStoreMappingData.secretId}' for the ${getCurrentRealmName(state) + ' realm'} secret store '${secretStoreId}'`,
      error
    );
  }
}

/**
 * Read secret store by id. Will throw if type is not defined and multiple secret stores with the same id are found.
 * @param {string} secretStoreId Secret store id
 * @param {string | undefined} secretStoreTypeId Secret store type id (optional)
 * @param {boolean} globalConfig true if global secret store is the target of the operation, false otherwise. Default: false.
 * @returns {Promise<SecretStoreSkeleton>} a promise that resolves to a secret store object
 */
export async function readSecretStore({
  secretStoreId,
  secretStoreTypeId,
  globalConfig = false,
  state,
}: {
  secretStoreId: string;
  secretStoreTypeId: string | undefined;
  globalConfig: boolean;
  state: State;
}): Promise<SecretStoreSkeleton> {
  try {
    return secretStoreTypeId
      ? await getSecretStore({
          secretStoreId,
          secretStoreTypeId,
          globalConfig,
          state,
        })
      : await findSecretStore({ secretStoreId, globalConfig, state });
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} secret store ${secretStoreId} of type ${secretStoreTypeId}`,
      error
    );
  }
}

/**
 * Read secret store schema
 * @param {string} secretStoreTypeId Secret store type id
 * @param {boolean} globalConfig true if the secret store is global, false otherwise. Default: false.
 * @returns {Promise<SecretStoreSchemaSkeleton>} a promise that resolves to a secret store schema object
 */
export async function readSecretStoreSchema({
  secretStoreTypeId,
  globalConfig = false,
  state,
}: {
  secretStoreTypeId: string;
  globalConfig: boolean;
  state: State;
}): Promise<SecretStoreSchemaSkeleton> {
  try {
    debugMessage({
      message: `SecretStoreOps.readSecretStoreSchema: start`,
      state,
    });
    const result = await getSecretStoreSchema({
      secretStoreTypeId,
      globalConfig,
      state,
    });
    debugMessage({
      message: `SecretStoreOps.readSecretStoreSchema: end`,
      state,
    });
    return result;
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} secret store schema for type ${secretStoreTypeId}`,
      error
    );
  }
}

/**
 * Read all secret stores. In a PingOne Advanced Identity Cloud tenant the one store that exists (ESV) is read. A realm that the deployment does not offer secret stores in answers with an error that carries the code `OPERATION_NOT_AVAILABLE`, not with an empty list.
 * @param {boolean} globalConfig true if global secret stores are the target of the operation, false otherwise. Default: false.
 * @returns {Promise<SecretStoreSkeleton[]>} a promise that resolves to an array of secret store objects
 * @throws {FrodoError} with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer secret stores; without a code if the request fails or the answer is not what was asked for
 */
export async function readSecretStores({
  globalConfig = false,
  state,
}: {
  globalConfig: boolean;
  state: State;
}): Promise<SecretStoreSkeleton[]> {
  try {
    debugMessage({
      message: `SecretStoreOps.readSecretStores: start`,
      state,
    });
    const isCloudDeployment =
      state.getDeploymentType() === Constants.CLOUD_DEPLOYMENT_TYPE_KEY;
    let result = [];
    if (isCloudDeployment) {
      result.push(
        objectOfAnswer<SecretStoreSkeleton>(
          await getSecretStore({
            secretStoreId: 'ESV',
            secretStoreTypeId: 'GoogleSecretManagerSecretStoreProvider',
            globalConfig,
            state,
          }),
          'the secret store ESV'
        )
      );
    } else {
      result = itemsOfPage<SecretStoreSkeleton>(
        await getSecretStores({ globalConfig, state }),
        'secret stores'
      );
    }
    debugMessage({ message: `SecretStoreOps.readSecretStores: end`, state });
    return result;
  } catch (error) {
    throw wrapFailure(
      `Error reading ${getCurrentRealmName(state) + ' realm'} secret stores`,
      error
    );
  }
}

/**
 * Read secret store mapping. Will throw if type is not defined and multiple secret stores with the same id are found.
 * @param {string} secretStoreId Secret store id
 * @param {string | undefined} secretStoreTypeId Secret store type id (optional)
 * @param {string} secretId Secret store mapping label
 * @param {boolean} globalConfig true if the secret store is global, false otherwise. Default: false.
 * @returns {Promise<SecretStoreMappingSkeleton>} a promise that resolves to an array of secret store mapping objects
 */
export async function readSecretStoreMapping({
  secretStoreId,
  secretStoreTypeId,
  secretId,
  globalConfig = false,
  state,
}: {
  secretStoreId: string;
  secretStoreTypeId: string | undefined;
  secretId: string;
  globalConfig: boolean;
  state: State;
}): Promise<SecretStoreMappingSkeleton> {
  try {
    debugMessage({
      message: `SecretStoreOps.readSecretStoreMapping: start`,
      state,
    });
    if (!secretStoreTypeId)
      secretStoreTypeId = (
        await findSecretStore({ secretStoreId, globalConfig, state })
      )._type._id;
    if (!canSecretStoreHaveMappings(secretStoreTypeId))
      throw new FrodoError(
        `No mappings exist for the ${getCurrentRealmName(state) + ' realm'} secret store type '${secretStoreTypeId}'`
      );
    const mapping = await getSecretStoreMapping({
      secretStoreId,
      secretStoreTypeId,
      secretId,
      globalConfig,
      state,
    });
    debugMessage({
      message: `SecretStoreOps.readSecretStoreMapping: end`,
      state,
    });
    return mapping;
  } catch (error) {
    throw new FrodoError(
      `Error reading secret store mapping '${secretId}' for the ${getCurrentRealmName(state) + ' realm'} secret store '${secretStoreId}'`,
      error
    );
  }
}

/**
 * Read secret store mappings. Will throw if type is not defined and multiple secret stores with the same id are found.
 * @param {string} secretStoreId Secret store id
 * @param {string | undefined} secretStoreTypeId Secret store type id (optional)
 * @param {boolean} globalConfig true if the secret store is global, false otherwise. Default: false.
 * @returns {Promise<SecretStoreMappingSkeleton[]>} a promise that resolves to an array of secret store mapping objects
 */
export async function readSecretStoreMappings({
  secretStoreId,
  secretStoreTypeId,
  globalConfig = false,
  state,
}: {
  secretStoreId: string;
  secretStoreTypeId: string | undefined;
  globalConfig: boolean;
  state: State;
}): Promise<SecretStoreMappingSkeleton[]> {
  try {
    debugMessage({
      message: `SecretStoreOps.readSecretStoreMappings: start`,
      state,
    });
    if (!secretStoreTypeId)
      secretStoreTypeId = (
        await findSecretStore({ secretStoreId, globalConfig, state })
      )._type._id;
    if (!canSecretStoreHaveMappings(secretStoreTypeId))
      throw new FrodoError(
        `No mappings exist for the ${getCurrentRealmName(state) + ' realm'} secret store type '${secretStoreTypeId}'`
      );
    const { result } = await getSecretStoreMappings({
      secretStoreId,
      secretStoreTypeId,
      globalConfig,
      state,
    });
    debugMessage({
      message: `SecretStoreOps.readSecretStoreMappings: end`,
      state,
    });
    return result;
  } catch (error) {
    throw new FrodoError(
      `Error reading secret store mappings for the ${getCurrentRealmName(state) + ' realm'} secret store '${secretStoreId}'`,
      error
    );
  }
}

/**
 * Export a single secret store by id. The response can be saved to file as is. Will throw if type is not defined and multiple secret stores with the same id are found.
 * @param {string} secretStoreId Secret store id
 * @param {string | undefined} secretStoreTypeId Secret store type id (optional)
 * @param {boolean} globalConfig true if global secret store is the target of the operation, false otherwise. Default: false.
 * @returns {Promise<SecretStoreExportInterface>} Promise resolving to a SecretStoreExportInterface object.
 */
export async function exportSecretStore({
  secretStoreId,
  secretStoreTypeId,
  globalConfig = false,
  state,
}: {
  secretStoreId: string;
  secretStoreTypeId: string | undefined;
  globalConfig: boolean;
  state: State;
}): Promise<SecretStoreExportInterface> {
  try {
    const secretStore = (await readSecretStore({
      secretStoreId,
      secretStoreTypeId,
      globalConfig,
      state,
    })) as SecretStoreExportSkeleton;
    // the type that the store has, not the one that the caller gave: it may be left out
    if (canSecretStoreHaveMappings(secretStore._type._id)) {
      secretStore.mappings = await readSecretStoreMappings({
        secretStoreId,
        secretStoreTypeId: secretStore._type._id,
        globalConfig,
        state,
      });
    }
    const exportData = createSecretStoreExportTemplate({ state });
    exportData.secretstore[secretStoreId] =
      secretStore as SecretStoreExportSkeleton;
    return exportData;
  } catch (error) {
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} secret store ${secretStoreId}`,
      error
    );
  }
}

/**
 * Export all secret stores. The response can be saved to file as is. A realm that the deployment does not offer secret stores in has none to export: the export holds none. A secret store whose mappings cannot be read is not exported: the callback gets one error that names the store, or, without a callback, the function throws.
 * @param {boolean} globalConfig true if global secret stores are the target of the operation, false otherwise. Default: false.
 * @param {ResultCallback} resultCallback Optional callback to process individual results
 * @returns {Promise<SecretStoreExportInterface>} Promise resolving to a SecretStoreExportInterface object.
 */
export async function exportSecretStores({
  globalConfig = false,
  resultCallback = void 0,
  state,
}: {
  globalConfig: boolean;
  resultCallback?: ResultCallback<SecretStoreSkeleton>;
  state: State;
}): Promise<SecretStoreExportInterface> {
  let indicatorId: string;
  try {
    debugMessage({
      message: `SecretStoreOps.exportSecretStores: start`,
      state,
    });
    const exportData = createSecretStoreExportTemplate({ state });
    // a realm that does not offer secret stores has none to export
    const secretStores = await skipWhenNotAvailable({
      run: () => readSecretStores({ globalConfig, state }),
      fallback: [] as SecretStoreSkeleton[],
      caller: 'SecretStoreOps.exportSecretStores',
      what: 'reading the secret stores',
      state,
    });
    indicatorId = createProgressIndicator({
      total: secretStores.length,
      message: 'Exporting secret stores...',
      state,
    });
    for (const secretStore of secretStores) {
      updateProgressIndicator({
        id: indicatorId,
        message: `Exporting secret store ${secretStore._id}`,
        state,
      });
      if (canSecretStoreHaveMappings(secretStore._type._id)) {
        try {
          secretStore.mappings = await readSecretStoreMappings({
            secretStoreId: secretStore._id,
            secretStoreTypeId: secretStore._type._id,
            globalConfig,
            state,
          });
        } catch (e) {
          // a store without its mappings is not a complete export of the store
          const error = new FrodoError(
            `Error exporting ${getCurrentRealmName(state) + ' realm'} secret store ${secretStore._id}`,
            e
          );
          if (!resultCallback) throw error;
          resultCallback(error);
          continue;
        }
      }
      exportData.secretstore[secretStore._id] =
        secretStore as SecretStoreExportSkeleton;
      if (resultCallback) resultCallback(undefined, secretStore);
    }
    stopProgressIndicator({
      id: indicatorId,
      message: `Exported ${secretStores.length} secret stores.`,
      state,
    });
    debugMessage({ message: `SecretStoreOps.exportSecretStores: end`, state });
    return exportData;
  } catch (error) {
    stopProgressIndicator({
      id: indicatorId,
      message: `Error exporting secret stores.`,
      status: 'fail',
      state,
    });
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} secret stores`,
      error
    );
  }
}

/**
 * Update secret store
 * @param {SecretStoreSkeleton} secretStoreData secret store to import
 * @param {boolean} globalConfig true if the secret store is global, false otherwise. Default: false.
 * @returns {Promise<SecretStoreSkeleton>} a promise that resolves to a secret store object
 */
export async function updateSecretStore({
  secretStoreData,
  globalConfig,
  state,
}: {
  secretStoreData: SecretStoreSkeleton;
  globalConfig: boolean;
  state: State;
}): Promise<SecretStoreSkeleton> {
  return putSecretStore({
    secretStoreData,
    globalConfig,
    state,
  });
}

/**
 * Update secret store mapping. Will throw if type is not defined and multiple secret stores with the same id are found.
 * @param {string} secretStoreId Secret store id
 * @param {string | undefined} secretStoreTypeId Secret store type id (optional)
 * @param {SecretStoreMappingSkeleton} secretStoreMappingData secret store mapping to import
 * @param {boolean} globalConfig true if the secret store mapping is global, false otherwise. Default: false.
 * @returns {Promise<SecretStoreMappingSkeleton>} a promise that resolves to a secret store mapping object
 */
export async function updateSecretStoreMapping({
  secretStoreId,
  secretStoreTypeId,
  secretStoreMappingData,
  globalConfig,
  state,
}: {
  secretStoreId: string;
  secretStoreTypeId: string | undefined;
  secretStoreMappingData: SecretStoreMappingSkeleton;
  globalConfig: boolean;
  state: State;
}): Promise<SecretStoreMappingSkeleton> {
  if (!secretStoreTypeId)
    secretStoreTypeId = (
      await findSecretStore({ secretStoreId, globalConfig, state })
    )._type._id;
  return putSecretStoreMapping({
    secretStoreId,
    secretStoreTypeId,
    secretStoreMappingData,
    globalConfig,
    state,
  });
}
/**
 * Import secret stores and mappings. Every secret store and every mapping is tried: a mapping that the tenant refuses does not stop the others. A secret store that cannot be imported, or one of whose mappings cannot be imported, is reported to the callback once as an error that names the store and holds one error for each mapping that was refused, which names its secret label, and is not part of the result. Without a callback, the function throws one error that holds the errors of those stores, after everything was tried. A mapping of a secret label of an OAuth2 client is refused until a client names the label, so import the objects that name secret labels first. When it is given a store id and the store in the file has no type, it looks the type up, and a realm that does not offer secret stores is reported that way too, with the code OPERATION_NOT_AVAILABLE in the chain of the error.
 * @param {SecretStoreExportInterface} importData secret store import data
 * @param {boolean} globalConfig true if the secret store mapping is global, false otherwise. Default: false.
 * @param {string} secretStoreId optional secret store id. If supplied, only the secret store of that id is imported.
 * @param {string} secretStoreTypeId optional secret store type id
 * @param {ResultCallback} resultCallback Optional callback to process individual results
 * @returns {Promise<SecretStoreExportSkeleton[]>} the imported secret stores and mappings
 */
export async function importSecretStores({
  importData,
  globalConfig,
  secretStoreId,
  secretStoreTypeId,
  resultCallback = void 0,
  state,
}: {
  importData: SecretStoreExportInterface;
  globalConfig: boolean;
  secretStoreId?: string;
  secretStoreTypeId?: string;
  resultCallback?: ResultCallback<SecretStoreSkeleton>;
  state: State;
}): Promise<SecretStoreExportSkeleton[]> {
  debugMessage({
    message: `SecretStoreOps.importSecretStores: start`,
    state,
  });
  const response = [];
  // without a callback, what could not be imported is thrown after everything was tried
  const failed: FrodoError[] = [];
  for (const secretStore of Object.values(importData.secretstore)) {
    // why this store could not be imported; a refused mapping does not stop the others
    const errors: Error[] = [];
    try {
      if (secretStoreId && secretStore._id !== secretStoreId) {
        continue;
      }
      if (secretStoreId && !secretStoreTypeId)
        secretStoreTypeId =
          secretStore._type?._id ||
          (await findSecretStore({ secretStoreId, globalConfig, state }))._type
            ._id;
      const isCloudDeployment =
        state.getDeploymentType() === Constants.CLOUD_DEPLOYMENT_TYPE_KEY;
      let result = secretStore;
      const secretStoreMappings = secretStore.mappings;
      // Do secret store import first in case it doesn't exist
      if (!isCloudDeployment || secretStore._id !== 'ESV') {
        delete secretStore.mappings;
        result = (await updateSecretStore({
          secretStoreData: secretStore,
          globalConfig,
          state,
        })) as SecretStoreExportSkeleton;
      }
      secretStore.mappings = secretStoreMappings;
      // Do mapping imports next
      if (secretStoreMappings) {
        const imported: SecretStoreMappingSkeleton[] = [];
        for (const mapping of secretStoreMappings) {
          try {
            imported.push(
              await updateSecretStoreMapping({
                secretStoreId: secretStore._id,
                secretStoreTypeId: secretStore._type._id,
                secretStoreMappingData: mapping,
                globalConfig,
                state,
              })
            );
          } catch (error) {
            errors.push(
              new FrodoError(
                `Error importing secret mapping ${mapping.secretId}`,
                error
              )
            );
          }
        }
        result.mappings = imported;
      }
      if (errors.length === 0) {
        response.push(result);
        if (resultCallback) resultCallback(undefined, result);
      }
    } catch (error) {
      errors.push(error);
    }
    if (errors.length > 0) {
      const error = new FrodoError(
        `Error importing ${getCurrentRealmName(state) + ' realm'} secret store ${secretStore._id}`,
        errors
      );
      if (resultCallback) resultCallback(error);
      else failed.push(error);
    }
  }
  debugMessage({ message: `SecretStoreOps.importSecretStores: end`, state });
  if (failed.length > 0) {
    throw new FrodoError('Error importing secret stores', failed);
  }
  return response;
}

/**
 * Delete secret store by id. A PingOne Advanced Identity Cloud tenant refuses the delete before any request, with an error of its own that has no code (it always did); on the other deployments a store that cannot be looked up because the realm does not offer secret stores fails with the code `OPERATION_NOT_AVAILABLE` in the chain of the error.
 * @param {string} secretStoreId Secret store id
 * @param {string | undefined} secretStoreTypeId Secret store type id (optional)
 * @param {boolean} globalConfig true if the secret store mapping is global, false otherwise. Default: false.
 * @returns {Promise<SecretStoreSkeleton>} a promise that resolves to a secret store object
 */
export async function deleteSecretStore({
  secretStoreId,
  secretStoreTypeId,
  globalConfig = false,
  state,
}: {
  secretStoreId: string;
  secretStoreTypeId: string | undefined;
  globalConfig: boolean;
  state: State;
}): Promise<SecretStoreSkeleton> {
  if (state.getDeploymentType() === Constants.CLOUD_DEPLOYMENT_TYPE_KEY) {
    throw new Error(
      'Delete operation is not available in PingOne Advanced Identity Cloud.'
    );
  }
  try {
    debugMessage({ message: `SecretStoreOps.deleteSecretStore: start`, state });
    if (!secretStoreTypeId)
      secretStoreTypeId = (
        await findSecretStore({ secretStoreId, globalConfig, state })
      )._type._id;
    const store = await _deleteSecretStore({
      secretStoreId,
      secretStoreTypeId,
      globalConfig,
      state,
    });
    debugMessage({ message: `SecretStoreOps.deleteSecretStore: end`, state });
    return store;
  } catch (e) {
    throw new FrodoError(
      `Error deleting the ${getCurrentRealmName(state) + ' realm'} secret store ${secretStoreId}`,
      e
    );
  }
}

/**
 * Delete all secret stores. A realm that the deployment does not offer secret stores in is not an empty realm: nothing is deleted and the error carries the code `OPERATION_NOT_AVAILABLE`. A PingOne Advanced Identity Cloud tenant refuses the delete before any request, with an error of its own that has no code (it always did): the code is for the other deployments.
 * @param {boolean} globalConfig true if the secret store mappings are global, false otherwise. Default: false.
 * @param {ResultCallback} resultCallback Optional callback to process individual results
 * @returns {Promise<SecretStoreSkeleton[]>} a promise that resolves to an array of secret store objects
 * @throws {FrodoError} with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer secret stores
 */
export async function deleteSecretStores({
  globalConfig = false,
  resultCallback = void 0,
  state,
}: {
  globalConfig: boolean;
  resultCallback?: ResultCallback<SecretStoreSkeleton>;
  state: State;
}): Promise<SecretStoreSkeleton[]> {
  if (state.getDeploymentType() === Constants.CLOUD_DEPLOYMENT_TYPE_KEY) {
    throw new Error(
      'Delete operation is not available in PingOne Advanced Identity Cloud.'
    );
  }
  try {
    debugMessage({
      message: `SecretStoreOps.deleteSecretStores: start`,
      state,
    });
    const deleted = [];
    for (const store of await readSecretStores({ globalConfig, state })) {
      const result = await getResult(
        resultCallback,
        undefined,
        deleteSecretStore,
        {
          secretStoreId: store._id,
          secretStoreTypeId: store._type._id,
          globalConfig,
          state,
        }
      );
      deleted.push(result);
    }
    debugMessage({ message: `SecretStoreOps.deleteSecretStores: end`, state });
    return deleted.filter((s) => s);
  } catch (e) {
    throw wrapFailure(
      `Error deleting ${getCurrentRealmName(state) + ' realm'} secret stores`,
      e
    );
  }
}

/**
 * Delete secret store mapping
 * @param {string} secretStoreId Secret store id
 * @param {string | undefined} secretStoreTypeId Secret store type id (optional)
 * @param {string} secretId Secret store mapping label. It is the last segment of the URL of the mapping, that is the `_id` of the mapping: it equals the label for a mapping that this library or the admin console created, but not for one created without an `_id` (the server then generates one and answers 404 to the label)
 * @param {boolean} globalConfig true if the secret store mapping is global, false otherwise. Default: false.
 * @returns {Promise<SecretStoreMappingSkeleton>} a promise that resolves to a secret store mapping object
 */
export async function deleteSecretStoreMapping({
  secretStoreId,
  secretStoreTypeId,
  secretId,
  globalConfig = false,
  state,
}: {
  secretStoreId: string;
  secretStoreTypeId: string | undefined;
  secretId: string;
  globalConfig: boolean;
  state: State;
}): Promise<SecretStoreMappingSkeleton> {
  try {
    debugMessage({
      message: `SecretStoreOps.deleteSecretStoreMapping: start`,
      state,
    });
    if (!secretStoreTypeId)
      secretStoreTypeId = (
        await findSecretStore({ secretStoreId, globalConfig, state })
      )._type._id;
    const store = await _deleteSecretStoreMapping({
      secretStoreId,
      secretStoreTypeId,
      secretId,
      globalConfig,
      state,
    });
    debugMessage({
      message: `SecretStoreOps.deleteSecretStoreMapping: end`,
      state,
    });
    return store;
  } catch (e) {
    throw new FrodoError(
      `Error deleting the secret store mapping ${secretId} from the ${getCurrentRealmName(state) + ' realm'} secret store ${secretStoreId}`,
      e
    );
  }
}

/**
 * Delete secret store mappings
 * @param {string} secretStoreId Secret store id
 * @param {string | undefined} secretStoreTypeId Secret store type id (optional)
 * @param {boolean} globalConfig true if the secret store mapping is global, false otherwise. Default: false.
 * @param {ResultCallback} resultCallback Optional callback to process individual results
 * @returns {Promise<SecretStoreMappingSkeleton[]>} a promise that resolves to a secret store mapping object
 */
export async function deleteSecretStoreMappings({
  secretStoreId,
  secretStoreTypeId,
  globalConfig = false,
  resultCallback = void 0,
  state,
}: {
  secretStoreId: string;
  secretStoreTypeId: string | undefined;
  globalConfig: boolean;
  resultCallback?: ResultCallback<SecretStoreMappingSkeleton>;
  state: State;
}): Promise<SecretStoreMappingSkeleton[]> {
  try {
    debugMessage({
      message: `SecretStoreOps.deleteSecretStoreMappings: start`,
      state,
    });
    if (!secretStoreTypeId)
      secretStoreTypeId = (
        await findSecretStore({ secretStoreId, globalConfig, state })
      )._type._id;
    const deleted = [];
    for (const mapping of await readSecretStoreMappings({
      secretStoreId,
      secretStoreTypeId,
      globalConfig,
      state,
    })) {
      const result = await getResult(
        resultCallback,
        undefined,
        deleteSecretStoreMapping,
        {
          secretStoreId,
          secretStoreTypeId,
          secretId: mapping._id,
          globalConfig,
          state,
        }
      );
      deleted.push(result);
    }
    debugMessage({
      message: `SecretStoreOps.deleteSecretStoreMappings: end`,
      state,
    });
    return deleted.filter((s) => s);
  } catch (e) {
    throw new FrodoError(
      `Error deleting the secret store mappings from the ${getCurrentRealmName(state) + ' realm'} secret store ${secretStoreId}`,
      e
    );
  }
}

/**
 * Function that returns true if the given secret store type can have mappings, false otherwise
 * @param secretStoreTypeId The secret store type
 * @returns true if the given secret store type can have mappings, false otherwise
 */
export function canSecretStoreHaveMappings(secretStoreTypeId: string): boolean {
  return !SECRET_STORES_WITH_NO_MAPPINGS.includes(secretStoreTypeId);
}

/**
 * Helper to find a secret store with a specified id. Throws if none or multiple secret stores with the same id are found across different secret store types.
 * @param {string} secretStoreId Secret store id
 * @param {boolean} globalConfig true if the secret store mapping is global, false otherwise. Default: false.
 * @returns {Promise<SecretStoreSkeleton>} a promise that resolves to a secret store mapping object
 */
async function findSecretStore({
  secretStoreId,
  globalConfig = false,
  state,
}: {
  secretStoreId: string;
  globalConfig: boolean;
  state: State;
}): Promise<SecretStoreSkeleton> {
  const stores = (
    await readSecretStores({
      globalConfig,
      state,
    })
  ).filter((s) => s._id === secretStoreId);
  if (stores.length === 0) {
    throw new FrodoError(
      `${getCurrentRealmName(state) + ' realm'} secret store with id '${secretStoreId} not found!'`
    );
  }
  if (stores.length > 1) {
    throw new FrodoError(
      `Multiple ${getCurrentRealmName(state) + ' realm'} secret stores with id '${secretStoreId} found! Try specifying the secret store type as well.'`
    );
  }
  return stores[0];
}

// ── The secret mappings as a file set ───────────────────────────────────────────────────────────────────────────────
//
// A type that is visited by realm: one folder of files for each realm, `realms/<realm folder>/secret-mappings`, one file for
// each mapping of the ESV secret store of the realm. The functions for a realm are the engine's (`splitRealmList`,
// `readAndSplitRealmList`, `mergeRealmList` and `mergeAndWriteRealmList`). What this type tells them: where the files are, that
// an id is one name, what the files keep (`_rev`, not the modified properties), that the list of a realm is one request, and
// that the root realm has none.

/** The id of the secret store whose mappings are pulled and pushed: the one that holds the mappings of the ESV secrets. */
const ESV_SECRET_STORE_ID = 'ESV';

/** The type of the secret store `ESV`. */
const ESV_SECRET_STORE_TYPE = 'GoogleSecretManagerSecretStoreProvider';

/**
 * The secret mappings in the registry of the configuration types. The type is static and is visited by realm, and only
 * PingOne Advanced Identity Cloud offers it. The order numbers are the place of the type in the Cloud list of the full pull (the
 * 25th) and in the list of static types that the full static pull and push share (the 24th), in tens.
 */
export const secretMappingsConfigType: ConfigTypeDescriptor = {
  key: 'secret-mappings',
  scope: 'realm',
  isStatic: true,
  deployments: ['cloud'],
  exportOrder: 250,
  importOrder: 240,
  pull: pullSecretMappingsConfig,
  push: pushSecretMappingsConfig,
  secrets: 'none',
};

/**
 * How a selection names the secret mappings: a mapping has no name of its own, so its `_id` is its name, a push leaves a file
 * that cannot be read alone when a selected mapping was found in another file of the realm, and no two files of one selected id
 * are written.
 */
const SECRET_MAPPINGS_SELECTION: SelectionRules = {
  noun: 'secret mapping',
  nameOf: (object) => ownMemberOf(object, '_id'),
  leavesUnreadable: true,
  refusesEveryDuplicate: true,
};

/**
 * What the engine needs to know about the folder of the secret mappings of a realm: where it is, and that an id is one name. A
 * file is called after the id of its mapping, with every character of a path written as `%XX`.
 */
const secretMappingsSpecOf: RealmSpecOf = ({ realmFolder }) => ({
  folder: `realms/${realmFolder}/secret-mappings`,
  idPrefix: '',
  type: secretMappingsConfigType,
  selection: SECRET_MAPPINGS_SELECTION,
});

/**
 * Split the secret mappings that a tenant answered into a file set: one file for each mapping in the folder of its realm (see
 * `pullSecretMappingsConfig`). Pure: it reads no tenant and no file, and prints nothing.
 * A realm whose folder is the folder of an earlier realm on a file system that ignores case or Unicode form is a finding of the
 * kind `collision` and leaves nothing in the set: the set would not be one that a file system can hold.
 * @param {Record<string, unknown[]>} mappings the list that the tenant answered for each realm, as `readSecretStoreMappings` gives it; they are not changed
 * @returns {PullResult} the file set, and the findings (the ids are `<realm folder>/<id>`, and `<realm folder>` for a finding about a realm)
 */
export function splitSecretMappingsConfig({
  mappings,
}: {
  mappings: Record<string, unknown[]>;
}): PullResult {
  return splitRealmList({
    answers: Object.entries(mappings).map(([realm, objects]) => ({
      realm,
      read: { lists: [{ objects }] },
    })),
    specOf: secretMappingsSpecOf,
    keepRev: true,
    keepModifiedProperties: false,
    findRealmCollisions: true,
  });
}

/**
 * Merge a file set back into the secret mappings of every realm that it has a folder for: the `.json` files of the folder of each
 * realm are read, in the order of their paths, and nothing else is listed or read. The id of a mapping is the `_id` that its file
 * holds, never the name of the file. A file that cannot be used is a result of its own with its path and the error, which never
 * holds the id that the file holds. Pure but for what the reader reads.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} realm Optional. The one realm to read; every realm that the file set has a folder for when it is left out
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<Record<string, ListRead[]>>} the files of each realm, with the mapping of each file that could be used
 * @throws {FrodoError} if the reader cannot list the folder `realms`
 */
export async function mergeSecretMappingsConfig({
  reader,
  realm,
  state,
}: {
  reader: FileSetReader;
  realm?: string;
  state: State;
}): Promise<Record<string, ListRead[]>> {
  const merged: [string, ListRead[]][] = [];
  for (const files of await mergeRealmList({
    reader,
    realm,
    specOf: secretMappingsSpecOf,
    state,
  })) {
    merged.push([files.realm, files.lists.flatMap((list) => list.reads)]);
  }
  return Object.fromEntries(merged);
}

/**
 * What a read of the secret mappings of one realm gives the engine: the list of the store `ESV`, one request. The root realm has
 * none, and no request is made for it.
 * @param {string} realm the realm, which the state is set to
 * @param {State} state the state
 * @returns {Promise<RealmRead>} that the realm does not offer the type, or its mappings as the tenant has them
 * @throws {FrodoError} if the list cannot be read or the answer holds no list
 */
async function readSecretMappingsOfRealm({
  realm,
  state,
}: {
  realm: string;
  state: State;
}): Promise<RealmRead> {
  if (realm === '/') return { offered: false };
  const mappings = await readSecretStoreMappings({
    secretStoreId: ESV_SECRET_STORE_ID,
    secretStoreTypeId: ESV_SECRET_STORE_TYPE,
    globalConfig: false,
    state,
  });
  // an answer that holds no list is not an empty list: a caller that cleans the folders that a set owns would remove every
  // mapping that the realm holds
  if (!Array.isArray(mappings)) {
    throw new FrodoError(
      'Error reading the secret mappings: the answer of the tenant holds no list'
    );
  }
  return { lists: [{ objects: mappings }] };
}

/**
 * Pull the secret mappings: for every realm that is visited, read the list of the mappings of the store `ESV` (one request each,
 * in the realm), and split it. A mapping is the list item, so no request is made for one mapping. A read that fails is the finding
 * of its realm and gives no file set for it: an empty file set would own the folder, and a caller that cleans an owned folder would
 * remove every mapping that it holds. Two realms whose folders are one folder on a file system that ignores case or Unicode form
 * are a finding of the kind `collision` for the later one, and not a failure of the pull.
 * @param {string} options.realm Optional. The one realm to pull; every realm of the deployment when it is left out
 * @param {ObjectSelector} options.select Optional. The mappings to put into the file set (see the facade method); all of them when it is left out. It counts only when the options hold it themselves
 * @param {State} options.state the state
 * @returns {Promise<PullResult>} the file set, and the findings
 */
export async function pullSecretMappingsConfig(options: {
  realm?: string;
  select?: ObjectSelector;
  state: State;
}): Promise<PullResult> {
  const { realm, state } = options;
  return readAndSplitRealmList({
    // the selection counts only when the options hold it themselves, and what it is is checked by the engine
    select: selectionOf(options) as ObjectSelector | undefined,
    realm,
    realmNames: async () =>
      (await getRealms({ state })).map((r) => listedRealm(r) as string),
    readRealm: (visit) => readSecretMappingsOfRealm({ realm: visit, state }),
    specOf: secretMappingsSpecOf,
    keepRev: true,
    keepModifiedProperties: false,
    findRealmCollisions: true,
    state,
  });
}

/**
 * Push the secret mappings: merge the files of the folder of every realm and write each mapping with `updateSecretStoreMapping`,
 * one request for each, in the order of the ids. The request is made for the `secretId` of the mapping, so a file whose `secretId`
 * is not its `_id` fails before any request. The root realm receives nothing. The push takes no result callback: the outcomes say
 * how it ended.
 * @param {FileSetReader} options.reader the reader of the file set
 * @param {string} options.realm Optional. The one realm to push; every realm that the file set has a folder for when it is left out
 * @param {ObjectSelector} options.select Optional. The mappings to push (see the facade method); every file when it is left out. It counts only when the options hold it themselves
 * @param {State} options.state the state
 * @returns {Promise<PushOutcome[]>} one outcome for each file
 * @throws {FrodoError} if the reader cannot list the folder `realms`, or the selection is refused
 */
export async function pushSecretMappingsConfig(options: {
  reader: FileSetReader;
  realm?: string;
  select?: ObjectSelector;
  state: State;
}): Promise<PushOutcome[]> {
  const { reader, realm, state } = options;
  return mergeAndWriteRealmList({
    // the selection counts only when the options hold it themselves, and what it is is checked by the engine
    select: selectionOf(options) as ObjectSelector | undefined,
    reader,
    realm,
    specOf: secretMappingsSpecOf,
    isOffered: async () => state.getRealm() !== '/',
    state,
    write: async ({ id, object }) => {
      // the url of the write is made from the `secretId`, and the id of the file was checked: they have to be one name
      if (object.secretId !== id) {
        throw new FrodoError(
          'The mapping holds a secretId that is not its _id: the request is made for the secretId, so nothing is sent.'
        );
      }
      // the write takes `_rev` off the body itself, so that the file keeps the revision that the tenant had and a push never sends it
      return updateSecretStoreMapping({
        secretStoreId: ESV_SECRET_STORE_ID,
        secretStoreTypeId: ESV_SECRET_STORE_TYPE,
        secretStoreMappingData: object as SecretStoreMappingSkeleton,
        globalConfig: false,
        state,
      });
    },
  });
}
