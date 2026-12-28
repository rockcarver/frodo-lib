import {
  createProvider as _createProvider,
  deleteProvider as _deleteProvider,
  getProvider as _getProviderByLocationAndId,
  getProviderMetadata as _getProviderMetadata,
  getProviderMetadataUrl as _getProviderMetadataUrl,
  getProviderStubs as _getProviderStubs,
  queryProviderStubs as _queryProviderStubs,
  updateProvider as _updateProvider,
  type Saml2ProiderLocation,
  type Saml2ProviderSkeleton,
  type Saml2ProviderStub,
} from '../api/Saml2Api';
import { getScript, type ScriptSkeleton } from '../api/ScriptApi';
import Constants from '../shared/Constants';
import { State } from '../shared/State';
import { decodeBase64Url, encode, encodeBase64Url } from '../utils/Base64Utils';
import {
  createProgressIndicator,
  debugMessage,
  stopProgressIndicator,
  updateProgressIndicator,
} from '../utils/Console';
import {
  convertBase64TextToArray,
  convertBase64UrlTextToArray,
  convertTextArrayToBase64,
  convertTextArrayToBase64Url,
  escapePlaceholders,
  findFailedRequest,
  getMetadata,
} from '../utils/ExportImportUtils';
import {
  assertFileSetPath,
  isOneSafeSegment,
  shownInMessage,
  underscoredName,
} from '../utils/FileSetPathUtils';
import {
  buildFileSet,
  compareOrdinal,
  type FileSetReader,
} from '../utils/FileSetUtils';
import { getCurrentRealmName } from '../utils/ForgeRockUtils';
import { get } from '../utils/JsonUtils';
import { isOperationNotAvailable } from '../utils/OperationNotAvailableUtils';
import { escapeFilterValue } from '../utils/QueryFilterUtils';
import { labelledValuesOfProvider } from '../utils/secrets/LabelSupplied';
import {
  createVariableNames,
  findEsvReferencesAtSecrets,
  findPulledSecrets,
  namePlaces,
  secretVariableName,
  type SecretPath,
} from '../utils/secrets/PullRule';
import { OWN_PLACEHOLDER } from '../utils/secrets/SecretShapes';
import { FrodoError, getFailedResponse } from './FrodoError';
import {
  assertEsvPlaceholdersInDataBeforeWrite,
  resetEsvNamesWrittenInFiles,
} from './internal/EsvPlaceholderPrecondition';
import { keepExactMatches } from './internal/ExactMatch';
import {
  inRealm,
  isCloudRootRealm,
  listedRealm,
  listFolderAsSpelled,
  noFolderSentence,
  ownMemberOf,
  ownPlainMember,
  parseAsWritten,
  readAndSplitRealmList,
  readFileSetJson,
  realmFolderIfName,
  realmOfDir,
  realmOrderOf,
  realmsOfTree,
  realmsToVisit,
  refusalOfListId,
  runPerObject,
  selectionOf,
  splitRealmList,
  statusWords,
  withoutRequest,
  type AfterOverrides,
  type ListRead,
  type RealmObjectFailure,
  type RealmOrder,
  type RealmRead,
  type RealmSpecOf,
} from './internal/FileSetEngine';
import {
  itemsOfPage,
  noteSkipped,
  objectOfAnswer,
  skipWhenNotAvailable,
  wrapFailure,
} from './internal/OperationNotAvailable';
import { assertMetadataNamesEntity } from './internal/SamlMetadata';
import {
  mappedSecretLabelsForPull,
  takeOutSuppliedValues,
  type MappedLabels,
} from './internal/SecretLabelSupply';
import { describePlace, isObject } from './internal/SecretReferences';
import {
  type ConfigTypeDescriptor,
  type ExportMetaData,
  type PullResult,
  type PushOutcome,
  type ResultCallback,
} from './OpsTypes';
import { getRealms } from './RealmOps';
import { updateScript } from './ScriptOps';

export type Saml2 = {
  /**
   * Read all SAML2 entity provider stubs. A realm that the deployment does not offer SAML2 providers in (the root realm of a PingOne Advanced Identity Cloud tenant) fails with the error code OPERATION_NOT_AVAILABLE: it does not answer an empty list. An answer that is not a list of providers, and a list that says it is cut, fail as well.
   * @returns {Promise<Saml2ProviderStub[]>} a promise that resolves to an array of saml2 entity stubs
   * @throws {FrodoError} with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer SAML2 providers (the answer of the platform is the cause), and without a code if the request fails, the answer is not a list of providers, or the list was cut.
   */
  readSaml2ProviderStubs(): Promise<Saml2ProviderStub[]>;
  /**
   * Read the stub of an entity provider. Only a provider whose entity id is the given entity id is returned.
   * @param {string} entityId Provider entity id
   * @returns {Promise<Saml2ProviderStub>} Promise resolving to a Saml2ExportInterface object.
   * @throws {FrodoError} If no provider has the entity id, or more than one has.
   */
  readSaml2ProviderStub(entityId: string): Promise<Saml2ProviderStub>;
  /**
   * Export a single entity provider. The response can be saved to file as is.
   * @param {string} entityId Provider entity id
   * @returns {Promise<Saml2ProviderSkeleton>} Promise resolving to a Saml2ExportInterface object.
   */
  readSaml2Provider(entityId: string): Promise<Saml2ProviderSkeleton>;
  /**
   * Create a SAML2 entity provider
   * @param {Saml2ProiderLocation} location 'hosted' or 'remote'
   * @param {Saml2ProviderSkeleton} providerData Object representing a SAML entity provider
   * @param {string} metaData Base64-encoded metadata XML. Only required for remote providers. The server creates the provider that it names, so a metadata that names another entity id than `providerData.entityId` is refused
   * @returns {Promise<Saml2ProviderSkeleton>} a promise that resolves to a saml2 entity provider object
   */
  createSaml2Provider(
    location: Saml2ProiderLocation,
    providerData: Saml2ProviderSkeleton,
    metaData: string
  ): Promise<Saml2ProviderSkeleton>;
  /**
   * Update SAML2 entity provider
   * @param {Saml2ProiderLocation} location Entity provider location (hosted or remote)
   * @param {Saml2ProviderSkeleton} providerData Object representing a SAML entity provider
   * @param {string} entityId SAML2 entity id
   * @returns {Promise<Saml2ProviderSkeleton>} a promise that resolves to a saml2 entity provider object
   */
  updateSaml2Provider(
    location: Saml2ProiderLocation,
    providerData: Saml2ProviderSkeleton,
    entityId?: string
  ): Promise<Saml2ProviderSkeleton>;
  /**
   * Delete an entity provider. Only a provider whose entity id is the given entity id is deleted. The response can be saved to file as is.
   * @param {string} entityId Provider entity id
   * @returns {Promise<Saml2ProviderSkeleton>} Promise resolving to a Saml2ExportInterface object.
   * @throws {FrodoError} If no provider has the entity id, or more than one has: nothing is deleted then. The entity id is a URL and is not checked. A provider that the tenant lists with an id that leaves the route of the request is not deleted: no delete request is sent for it.
   */
  deleteSaml2Provider(entityId: string): Promise<Saml2ProviderSkeleton>;
  /**
   * Delete all entity providers. Every provider is tried: a provider that cannot be deleted does not stop the others. A realm that the deployment does not offer SAML2 providers in (the root realm of a PingOne Advanced Identity Cloud tenant) is not an empty realm: nothing is deleted and the error carries the code OPERATION_NOT_AVAILABLE.
   * @returns {Promise<Saml2ProviderSkeleton[]>} Promise resolving to an array of Saml2ProviderSkeleton objects.
   * @throws {FrodoError} If the providers cannot be read (with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer SAML2 providers), or if any provider cannot be deleted. The error carries one nested error per failed provider, naming it. A provider that the tenant lists with an id that leaves the route of the request is not deleted and counts as one that failed, as a delete that fails does: the request for it is refused.
   */
  deleteSaml2Providers(): Promise<Saml2ProviderSkeleton[]>;
  /**
   * Get a SAML2 entity provider's metadata URL by entity id
   * @param {string} entityId SAML2 entity id
   * @returns {string} the URL to get the metadata from
   */
  getSaml2ProviderMetadataUrl(entityId: string): string;
  /**
   * Get a SAML2 entity provider's metadata by entity id
   * @param {string} entityId SAML2 entity id
   * @returns {Promise<object>} a promise that resolves to an object containing a SAML2 metadata
   */
  getSaml2ProviderMetadata(entityId: string): Promise<any>;
  /**
   * Export a single entity provider. The response can be saved to file as is.
   * @param {string} entityId Provider entity id
   * @param {Saml2EntitiesExportOptions} options export options
   * @returns {Promise<Saml2ExportInterface>} Promise resolving to a Saml2ExportInterface object.
   */
  exportSaml2Provider(
    entityId: string,
    options?: Saml2EntitiesExportOptions
  ): Promise<Saml2ExportInterface>;
  /**
   * Export all entity providers. The response can be saved to file as is. A realm that the deployment does not offer SAML2 providers in (the root realm of a PingOne Advanced Identity Cloud tenant) has none to export: the result holds none, and nothing is reported.
   * @param {Saml2EntitiesExportOptions} options export options
   * @param {ResultCallback<Saml2ProviderSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every provider is passed to it as it happens (a failed provider as an error that names it) and a failed provider does not throw: the providers that could be exported are returned. Without it, the failures are collected and thrown as one error after every provider was tried. Failing to list the providers always throws.
   * @returns {Promise<Saml2ExportInterface>} Promise resolving to a Saml2ExportInterface object.
   */
  exportSaml2Providers(
    options?: Saml2EntitiesExportOptions,
    resultCallback?: ResultCallback<Saml2ProviderSkeleton>
  ): Promise<Saml2ExportInterface>;
  /**
   * Import a SAML entity provider. A remote provider whose metadata names another entity id than the provider is refused and nothing of it is written
   * @param {string} entityId Provider entity id
   * @param {Saml2ExportInterface} importData Import data
   * @param {Saml2EntitiesImportOptions} options import options
   * @returns {Promise<Saml2ProviderSkeleton>} a promise resolving to a provider object
   */
  importSaml2Provider(
    entityId: string,
    importData: Saml2ExportInterface,
    options?: Saml2EntitiesImportOptions
  ): Promise<Saml2ProviderSkeleton>;
  /**
   * Import SAML entity providers
   * @param {Saml2ExportInterface} importData Import data
   * @param {Saml2EntitiesImportOptions} options import options
   * @param {ResultCallback<Saml2ProviderSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every provider is passed to it as it happens (a failed provider as an error that names it) and a failed provider does not throw: the providers that could be imported are returned. Without it, the failures are collected and thrown as one error after every provider was tried. A remote provider whose metadata names another entity id than the provider is one that failed, and nothing of it is written.
   * @returns {Promise<Saml2ProviderSkeleton[]>} a promise resolving to an array of provider objects
   */
  importSaml2Providers(
    importData: Saml2ExportInterface,
    options?: Saml2EntitiesImportOptions,
    resultCallback?: ResultCallback<Saml2ProviderSkeleton>
  ): Promise<Saml2ProviderSkeleton[]>;
  /**
   * Pull the SAML2 entity providers of every realm (or of one realm) as a file set. The file set holds one file for each provider, `realms/<realm folder>/realm-config/saml/hosted/<name>.json` or `.../saml/remote/<name>.json`, where the folder of the root realm is `root`, and owns both folders of every realm that was read, also when the realm has no provider. A file holds `config`, the provider as the tenant answers it, and `metadata`, its metadata as `getSaml2ProviderMetadata` reads it, without the blank lines between markup lines (`removeBlankMarkupLines`) and with every tab as four spaces. The name of a file is the entity id with `_` for every character that a file name cannot hold; a name that does not fit in a file name is shortened and ends with a checksum of the complete entity id. The pull lists the providers of a realm with `readSaml2ProviderStubs`, one request for each realm, and then reads each provider by its location and id, and its metadata, in the order of the entity ids: for one provider the requests are those of `exportSaml2Provider` without its dependencies, the export that this pull replaces, except that a pull of every provider takes the stub of each from the list. The file keeps `_rev`, leaves out the modified properties, has the keys in order and every `${` escaped, so that a push reads it as text. A secret is never written in the clear: the rule of the pull for secrets (`frodo.utils.secrets`) writes a variable `${SAML_PROVIDERS_<REALM>_<HOSTED or REMOTE>_<ENTITY ID>_<PLACE>_<CHECKSUM>}` (cut when it is longer than 100 characters) in the place of a value at a member whose name is that of a secret (`key` is none: it names an entry of a map in a provider), for example the secret of an application of secure attribute exchange (`applicationSecurityConfiguration`) or a password of basic authentication, and of another secret such as an address with a password, with a `notice` finding that names the place and the variable and never the value, and a push fills it from the value of that name. A reference to an ESV (`&{esv.<name>}`) that the tenant holds at such a member gets a variable too: AM substitutes no reference in a SAML provider, which is dynamic configuration, so the variable has to hold the secret itself (the notice says so). The password of basic authentication of a role of a remote provider (`assertionContent.basicAuthentication.password`) is not written, and gets no variable, when the role has a Secret Label Identifier (`assertionContent.secrets.secretIdIdentifier`) and a secret store of the realm maps the label `am.applications.federation.entity.providers.saml2.<identifier>.basicauth`, which supplies it: a `notice` finding names the place and the label, and a realm that the provider is pushed to has to map the label too. A hosted provider keeps its variable: AM documents the label in place of the password for a remote provider only. The mappings of a realm are read only when a provider of it has such a password; when they cannot be read, the variable is written and a `notice` finding of the realm says so. A secret that no variable can stand for, such as a private key inside a text, gives the provider no file and a `refused` finding. What cannot be read or written is a finding and not an error, so one bad entry does not stop the others: a provider that cannot be read, one whose entity id holds `${`, a control character or a lone surrogate (no request is sent for it), and one whose file name another provider of the same folder has (the entity id that sorts first keeps it, also on a file system that ignores case). A realm that cannot be read (also because the answer is not a page or is cut) is a finding that names its folder, and the other realms are still pulled; it owns no folder. A realm that the deployment does not offer SAML2 providers in is a `notice` finding and owns no folder, the root realm of a Cloud deployment is never read, and a list of realms that cannot be read is one `unreadable` finding that names the list (`realms`). The id of a finding is `<realm folder>/<entity id>`, and `<realm folder>` for a finding about the realm. The scripts that a provider names are not in the file set. Nothing is written: the caller writes the file set where it wants it.
   * @param {string} realm Optional. The one realm to pull; every realm of the deployment when it is left out
   * @param {Record<string, string[]>} select Optional. The entity ids of the providers to read, for each realm; the list is not read, each provider is asked for by its entity id and then read, a realm that it does not name is not read, and the set owns no folder, so that a caller that cleans owned folders removes nothing that the selection did not name. A realm of the selection is compared by its folder (`/alpha` is `alpha`). With `realm`, only that realm of the selection is read; a provider that is named in no realm that is read (the selection names none for `realm`, or one is named in the root realm of a Cloud deployment) is an `unreadable` finding. An entity id that no provider of the realm has, that more than one has, or that holds `${` or a control character, is a finding for it. A selection that is not an object of lists of texts (a getter, a list with a hole, a revoked `Proxy`) is one `refused` finding and no request is sent; it counts only as a plain value of its own
   * @returns {Promise<PullResult>} a promise resolving to the file set and the findings of the pull: what was not put into it, and what the caller should be told
   */
  pullSaml2ProvidersConfig(
    realm?: string,
    select?: Record<string, string[]>
  ): Promise<PullResult>;
  /**
   * Push the SAML2 entity providers from a file set: for every realm that the file set has a folder for (or the one that was asked for), list the folders `realms/<realm folder>/realm-config/saml/hosted` and `.../remote` through the reader, read every file of them whose name ends in `.json` (no other file is read), fill its placeholders (`${NAME}`) with the values that the state holds (and, when the switch of the state for it is on, with the variables of the process), and write each provider with `importSaml2Providers`, without its dependencies (no script is written), the hosted providers before the remote ones, each in the order of the entity ids. A provider is created, a remote one from its metadata and then updated with its configuration, and one that cannot be created, because it exists, is updated, so a second push of the same files sends the same requests. For the same files the requests are those of `importSaml2Providers`, the import that this push replaces. The id of a provider is `config.entityId` once its placeholders are filled, so it can be a value of the environment, and never the name of the file: the request is made for the base64url of the entity id, and an entity id that holds `${`, a control character or a character that is not text is refused. A file whose `config._id` is another one is refused too, unless a placeholder made the entity id: that `_id` is the one of another environment and is not sent. A remote provider needs its `metadata`, a text; a hosted one does not. Two files of one realm with one entity id, also in the two folders or when the ids differ only in case, are not both pushed: the later one fails and names the earlier one. A file that cannot be used, and a provider that the tenant refuses, are the error of their outcome, and the others are written; no error holds the request that was sent. A secret of a provider that is a reference to an ESV (`&{esv.<name>}`), as the file holds it or as a placeholder filled it, is refused: AM substitutes no reference in a SAML provider, so the file is the error of its outcome, which names each place and what to write there, and nothing is sent for the provider. A provider that names an ESV elsewhere that the tenant does not hold is not written. Push the providers before the circles of trust, which take only members that are providers of the realm. The root realm of a Cloud deployment is not visited. The id of an outcome is `<realm folder>/<entity id>`, or the path of the file when it could not be used.
   * @param {FileSetReader} reader the reader of the file set
   * @param {string} realm Optional. The one realm to push; every realm that the file set has a folder for when it is left out
   * @param {Record<string, string[]>} select Optional. The entity ids of the providers to push, for each realm. Only the files of the providers that it names are pushed, and only the realms that it names are read. A realm of the selection is compared by its folder (`/alpha` is `alpha`). With `realm`, only that realm of the selection is read; a provider that is named in no realm that is read (the selection names none for `realm`, or one is named in the root realm of a Cloud deployment) is an outcome with an error. A file that cannot be used is the error of its outcome unless every provider that was named for its realm was found in another file, and then its outcome is `skipped`; a provider that no file of its realm holds is an outcome with an error, unless a file of the realm cannot be used. A selection that is not an object of lists of texts is refused, before anything is listed or read; it counts only as a plain value of its own
   * @param {'realm-name' | 'folder-name'} realmOrder Optional. The order in which the realms of the file set are visited when no one realm was asked for: `realm-name` is the order of the names of the realms (the root realm first), which is the default, and `folder-name` is the order of the names of the folders below `realms`
   * @returns {Promise<PushOutcome[]>} a promise resolving to one outcome for each provider file, realm by realm
   * @throws {FrodoError} if the reader cannot list the folder `realms`, or `realmOrder` is none of the two orders
   */
  pushSaml2ProvidersConfig(
    reader: FileSetReader,
    realm?: string,
    select?: Record<string, string[]>,
    realmOrder?: 'realm-name' | 'folder-name'
  ): Promise<PushOutcome[]>;
};

export default (state: State): Saml2 => {
  return {
    async readSaml2ProviderStubs(): Promise<Saml2ProviderStub[]> {
      return readSaml2ProviderStubs({ state });
    },
    async readSaml2ProviderStub(entityId: string): Promise<Saml2ProviderStub> {
      return readSaml2ProviderStub({ entityId, state });
    },
    async readSaml2Provider(entityId: string): Promise<Saml2ProviderSkeleton> {
      return readSaml2Provider({ entityId, state });
    },
    async createSaml2Provider(
      location: Saml2ProiderLocation,
      providerData: Saml2ProviderSkeleton,
      metaData: string
    ): Promise<Saml2ProviderSkeleton> {
      return createSaml2Provider({ location, providerData, metaData, state });
    },
    async updateSaml2Provider(
      location: Saml2ProiderLocation,
      providerData: Saml2ProviderSkeleton,
      entityId?: string
    ): Promise<Saml2ProviderSkeleton> {
      return updateSaml2Provider({ location, providerData, entityId, state });
    },
    async deleteSaml2Provider(
      entityId: string
    ): Promise<Saml2ProviderSkeleton> {
      return deleteSaml2Provider({ entityId, state });
    },
    async deleteSaml2Providers(): Promise<Saml2ProviderSkeleton[]> {
      return deleteSaml2Providers({ state });
    },
    getSaml2ProviderMetadataUrl(entityId: string): string {
      return getSaml2ProviderMetadataUrl({ entityId, state });
    },
    async getSaml2ProviderMetadata(entityId: string) {
      return getSaml2ProviderMetadata({ entityId, state });
    },
    async exportSaml2Provider(
      entityId: string,
      options: Saml2EntitiesExportOptions = { deps: true }
    ): Promise<Saml2ExportInterface> {
      return exportSaml2Provider({ entityId, options, state });
    },
    async exportSaml2Providers(
      options: Saml2EntitiesExportOptions = { deps: true },
      resultCallback?: ResultCallback<Saml2ProviderSkeleton>
    ): Promise<Saml2ExportInterface> {
      return exportSaml2Providers({ options, resultCallback, state });
    },
    async importSaml2Provider(
      entityId: string,
      importData: Saml2ExportInterface,
      options: Saml2EntitiesImportOptions = { deps: true }
    ): Promise<Saml2ProviderSkeleton> {
      return importSaml2Provider({ entityId, importData, options, state });
    },
    async importSaml2Providers(
      importData: Saml2ExportInterface,
      options: Saml2EntitiesImportOptions = { deps: true },
      resultCallback?: ResultCallback<Saml2ProviderSkeleton>
    ): Promise<Saml2ProviderSkeleton[]> {
      return importSaml2Providers({
        importData,
        options,
        resultCallback,
        state,
      });
    },
    async pullSaml2ProvidersConfig(
      realm?: string,
      select?: Record<string, string[]>
    ): Promise<PullResult> {
      return pullSaml2ProvidersConfig({ realm, select, state });
    },
    async pushSaml2ProvidersConfig(
      reader: FileSetReader,
      realm?: string,
      select?: Record<string, string[]>,
      realmOrder?: RealmOrder
    ): Promise<PushOutcome[]> {
      return pushSaml2ProvidersConfig({
        reader,
        realm,
        select,
        realmOrder,
        state,
      });
    },
  };
};

export interface Saml2EntitiesImportOptions {
  /**
   * Include any dependencies (scripts).
   */
  deps: boolean;
}

export interface Saml2EntitiesExportOptions {
  /**
   * Include any dependencies (scripts).
   */
  deps: boolean;
}

export interface Saml2ExportInterface {
  meta?: ExportMetaData;
  script: Record<string, ScriptSkeleton>;
  saml: {
    hosted: Record<string, Saml2ProviderSkeleton>;
    remote: Record<string, Saml2ProviderSkeleton>;
    metadata: Record<string, string[]>;
  };
}

// use a function vs a template variable to avoid problems in loops
export function createSaml2ExportTemplate({
  state,
}: {
  state: State;
}): Saml2ExportInterface {
  return {
    meta: getMetadata({ state }),
    script: {},
    saml: {
      hosted: {},
      remote: {},
      metadata: {},
    },
  } as Saml2ExportInterface;
}

/**
 * Get SAML2 entity provider stubs. A realm that the deployment does not offer SAML2 providers in answers with an error that carries the code `OPERATION_NOT_AVAILABLE`, not with an empty list: a caller that wants to go on without the providers (an export) says so. An empty page is believed: the realm holds none.
 * @returns {Promise<Saml2ProviderStub[]>} a promise that resolves to an array of saml2 entity stubs
 * @throws {FrodoError} with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer SAML2 providers; without a code if the request fails, if the answer is not a page of providers, or if the page says that it is cut
 */
export async function readSaml2ProviderStubs({
  state,
}: {
  state: State;
}): Promise<Saml2ProviderStub[]> {
  try {
    return itemsOfPage<Saml2ProviderStub>(
      await _getProviderStubs({ state }),
      'saml2 entity providers'
    );
  } catch (error) {
    throw wrapFailure(
      `Error reading ${getCurrentRealmName(state) + ' realm'} saml2 provider stubs`,
      error
    );
  }
}

/**
 * The entity id that an entry of the list of providers holds itself. One that only the prototype chain holds is none: the ids of
 * the providers of a realm decide which members a circle of trust may have.
 * @param {unknown} stub one entry of the list
 * @returns {string} the entity id
 * @throws {FrodoError} if the entry holds no entity id of its own that is a text
 */
function entityIdOfStub(stub: unknown): string {
  const entityId = isObject(stub) ? ownMemberOf(stub, 'entityId') : undefined;
  if (typeof entityId !== 'string') {
    throw new FrodoError(
      'The list of providers holds an entry without an entity id of its own'
    );
  }
  return entityId;
}

/**
 * Get all SAML2 entity ids. A realm that the deployment does not offer SAML2 providers in answers with an error that carries the code `OPERATION_NOT_AVAILABLE`, not with an empty list: a list of entity ids that is empty because the realm refuses is not the list of the realm.
 * @returns {Promise<string[]>} a promise that resolves to an array of saml2 entity ids
 * @throws {FrodoError} with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer SAML2 providers; without a code if the request fails, if the answer is not a page of providers, if the page says that it is cut, or if an entry of the list holds no entity id of its own
 */
export async function readSaml2EntityIds({
  state,
}: {
  state: State;
}): Promise<string[]> {
  try {
    return itemsOfPage<Saml2ProviderStub>(
      await _getProviderStubs({ state }),
      'saml2 entity providers'
    ).map(entityIdOfStub);
  } catch (error) {
    throw wrapFailure(
      `Error reading ${getCurrentRealmName(state) + ' realm'} saml2 entity ids`,
      error
    );
  }
}

/**
 * Get a SAML2 entity provider's metadata URL by entity id
 * @param {string} entityId SAML2 entity id
 * @returns {string} the URL to get the metadata from
 */
export function getSaml2ProviderMetadataUrl({
  entityId,
  state,
}: {
  entityId: string;
  state: State;
}): string {
  try {
    return _getProviderMetadataUrl({ entityId, state });
  } catch (error) {
    throw new FrodoError(
      `Error getting metadata URL for ${getCurrentRealmName(state) + ' realm'} saml2 provider ${entityId}`,
      error
    );
  }
}

/**
 * Get a SAML2 entity provider's metadata by entity id
 * @param {string} entityId SAML2 entity id
 * @returns {Promise<object>} a promise that resolves to an object containing a SAML2 metadata
 */
export async function getSaml2ProviderMetadata({
  entityId,
  state,
}: {
  entityId: string;
  state: State;
}) {
  try {
    return await _getProviderMetadata({ entityId, state });
  } catch (error) {
    throw new FrodoError(
      `Error getting metadata for saml2 provider ${entityId}`,
      error
    );
  }
}

/**
 * Get the scripts a SAML entity provider refers to: the attribute mapper
 * script and the IdP adapter script of an identity provider, and the SP
 * adapter script of a service provider. `[Empty]` is not a reference.
 * @param {Saml2ProviderSkeleton} providerData Object representing a SAML entity provider
 * @returns {{ field: string; label: string; scriptId: string }[]} the script id, the dotted path of the field that refers to it and a label for messages
 */
export function getSaml2ProviderScriptReferences(
  providerData: Saml2ProviderSkeleton
): { field: string; label: string; scriptId: string }[] {
  const fields: { path: string[]; label: string }[] = [
    {
      path: [
        'identityProvider',
        'assertionProcessing',
        'attributeMapper',
        'attributeMapperScript',
      ],
      label: 'attribute mapper script',
    },
    {
      path: ['identityProvider', 'advanced', 'idpAdapter', 'idpAdapterScript'],
      label: 'idp adapter script',
    },
    {
      path: [
        'serviceProvider',
        'assertionProcessing',
        'adapter',
        'spAdapterScript',
      ],
      label: 'sp adapter script',
    },
  ];
  const references: { field: string; label: string; scriptId: string }[] = [];
  for (const { path, label } of fields) {
    const scriptId = get(providerData, path);
    if (scriptId && scriptId !== '[Empty]') {
      references.push({ field: path.join('.'), label, scriptId });
    }
  }
  return references;
}

/**
 * Include dependencies in the export file
 * @param {object} providerData Object representing a SAML entity provider
 * @param {object} fileData File data object to add dependencies to
 */
async function exportDependencies({
  providerData,
  fileData,
  state,
}: {
  providerData: Saml2ProviderSkeleton;
  fileData: Saml2ExportInterface;
  state: State;
}) {
  const errors: Error[] = [];
  for (const { label, scriptId } of getSaml2ProviderScriptReferences(
    providerData
  )) {
    try {
      const scriptData = await getScript({
        scriptId,
        state,
      });
      scriptData.script = convertBase64TextToArray(scriptData.script as string);
      fileData.script[scriptId] = scriptData;
    } catch (error) {
      errors.push(
        new FrodoError(
          `Error getting ${getCurrentRealmName(state) + ' realm'} ${label}`,
          error
        )
      );
    }
  }

  if (errors.length > 0) {
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} saml2 dependencies`,
      errors
    );
  }

  // const metaDataResponse = await getSaml2ProviderMetadata({
  //   entityId: providerData.entityId,
  //   state,
  // });
  // if (!metaDataResponse) {
  //   throw new Error(
  //     `Unable to obtain metadata from ${getSaml2ProviderMetadataUrl({
  //       entityId: providerData.entityId,
  //       state,
  //     })}`
  //   );
  // }
  // fileData.saml.metadata[providerData._id] = convertBase64UrlTextToArray(
  //   encodeBase64Url(metaDataResponse)
  // );
}

/**
 * A start tag or an empty-element tag of a `Signature` element, with any
 * namespace prefix or none. White space is space, tab, carriage return and
 * line feed; a prefix is every character up to the colon except white space
 * and `<`, `>`, `:`, `/`, `=`, `"` and `'` (so `é:Signature` counts too).
 */
const SIGNATURE_ELEMENT = /<(?:[^ \t\r\n<>:/="']+:)?Signature[ \t\r\n>/]/;

/** where a line starts or ends: in markup or text, in a CDATA section, in a comment */
const OUTSIDE = 0;
const IN_CDATA = 1;
const IN_COMMENT = 2;

const CDATA_START = '<![CDATA[';
const CDATA_END = ']]>';
const COMMENT_START = '<!--';
const COMMENT_END = '-->';

/**
 * White space for the rule: space, tab and carriage return. This is the only
 * definition of white space in the rule: a no-break space, a form feed, a byte
 * order mark or any other Unicode space is a character like any other.
 * @param {number} c a character code
 * @returns {boolean} true for a space, a tab or a carriage return
 */
function isSpace(c: number): boolean {
  return c === 0x20 || c === 0x09 || c === 0x0d;
}

/**
 * A line that holds nothing but spaces and tabs (and the carriage return of a
 * `\r\n` line ending), or nothing at all.
 * @param {string} line one line of text, without its `\n`
 * @returns {boolean} true if the line is blank
 */
function isBlankLine(line: string): boolean {
  for (let i = 0; i < line.length; i++) {
    if (!isSpace(line.charCodeAt(i))) return false;
  }
  return true;
}

/**
 * Does a line that is not blank end with `>`, not counting the spaces, tabs
 * and carriage return at its end?
 * @param {string} line one line of text that is not blank
 * @returns {boolean} true if the last character that is not a space is `>`
 */
function endsWithTagClose(line: string): boolean {
  let i = line.length - 1;
  while (i >= 0 && isSpace(line.charCodeAt(i))) i--;
  return i >= 0 && line.charCodeAt(i) === 0x3e;
}

/**
 * Does a line start with `<`, not counting the spaces and tabs at its start?
 * @param {string} line one line of text
 * @returns {boolean} true if the first character that is not a space is `<`
 */
function startsWithTagOpen(line: string): boolean {
  let i = 0;
  while (i < line.length && isSpace(line.charCodeAt(i))) i++;
  return i < line.length && line.charCodeAt(i) === 0x3c;
}

/**
 * Follow the CDATA sections and comments through one line.
 * @param {string} line one line of text
 * @param {number} start where the line starts: OUTSIDE, IN_CDATA or IN_COMMENT
 * @returns {number} where the line ends: OUTSIDE, IN_CDATA or IN_COMMENT
 */
function regionAfterLine(line: string, start: number): number {
  let region = start;
  let pos = 0;
  // the next start of a CDATA section and of a comment at or after pos:
  // -2 not looked up yet, -1 there is none in the rest of the line
  let cdata = -2;
  let comment = -2;
  for (;;) {
    if (region === OUTSIDE) {
      if (cdata !== -1 && cdata < pos) cdata = line.indexOf(CDATA_START, pos);
      if (comment !== -1 && comment < pos) {
        comment = line.indexOf(COMMENT_START, pos);
      }
      if (cdata === -1 && comment === -1) return region;
      if (comment === -1 || (cdata !== -1 && cdata < comment)) {
        region = IN_CDATA;
        pos = cdata + CDATA_START.length;
      } else {
        region = IN_COMMENT;
        pos = comment + COMMENT_START.length;
      }
    } else {
      const end = line.indexOf(
        region === IN_CDATA ? CDATA_END : COMMENT_END,
        pos
      );
      if (end === -1) return region;
      pos = end + (region === IN_CDATA ? CDATA_END : COMMENT_END).length;
      region = OUTSIDE;
    }
  }
}

/**
 * Remove the whitespace-only lines that sit between two lines of markup.
 *
 * The server puts such lines into the metadata of a remote provider (inside
 * `ds:KeyInfo` and `EncryptionMethod`) and adds one more every time the
 * provider is saved. A blank line (empty, or only spaces, tabs and a carriage
 * return) is removed when the nearest line before it that is not blank ends
 * with `>` and the nearest line after it that is not blank starts with `<`;
 * spaces, tabs and a carriage return at the end of the first and at the start
 * of the second line do not count. A run of blank lines between two such
 * lines is removed as a whole. Any other character, a no-break space or a form
 * feed for example, makes a line not blank and is not skipped at the ends of
 * the lines either.
 *
 * Everything else stays as it is: blank lines at the start or the end of the
 * document, the line endings, every line that is not blank and the text of
 * every element that has text (certificates included). A blank line inside a
 * CDATA section or a comment is text and stays; both are followed from line to
 * line.
 * A document that contains a `Signature` element (with any prefix) is returned
 * unchanged, because white space inside signed XML is part of what the
 * signature covers, and so is a document that contains `xml:space`, which asks
 * for white space to be kept.
 *
 * The rule treats a blank line as indentation between markup lines everywhere,
 * except inside CDATA sections and comments and in documents with `xml:space`
 * or a `Signature` element. It reads lines, not a parsed document, so it can
 * take a blank line that is not indentation for one: wherever a line ends with
 * `>` and a later line starts with `<` without either being markup. Examples:
 * a line of text that ends with `>` (such as `a > b >`); a processing
 * instruction, or the entity value of a DOCTYPE, that goes over several lines;
 * an element whose only content is blank lines (`<a>`, a blank line, `</a>`),
 * which keeps one line break. Metadata from the server has none of them.
 * @param {string} xml the metadata XML as the server returned it
 * @returns {string} the metadata XML without the blank lines between markup lines
 */
export function removeBlankMarkupLines(xml: string): string {
  if (typeof xml !== 'string' || xml.indexOf('>') === -1) return xml;
  if (xml.indexOf('xml:space') !== -1 || SIGNATURE_ELEMENT.test(xml)) {
    return xml;
  }
  const lines = xml.split('\n');
  const kept: string[] = [];
  // does the nearest line before that is not blank end with '>'? (false
  // while there is none)
  let previousEndsMarkup = false;
  // where the last line that is not blank ends: a blank line does not change it
  let region = OUTSIDE;
  let i = 0;
  while (i < lines.length) {
    if (!isBlankLine(lines[i])) {
      previousEndsMarkup = endsWithTagClose(lines[i]);
      region = regionAfterLine(lines[i], region);
      kept.push(lines[i]);
      i++;
      continue;
    }
    // the whole run of blank lines [i, end)
    let end = i + 1;
    while (end < lines.length && isBlankLine(lines[end])) end++;
    const nextStartsMarkup =
      end < lines.length && startsWithTagOpen(lines[end]);
    if (!(region === OUTSIDE && previousEndsMarkup && nextStartsMarkup)) {
      for (let k = i; k < end; k++) kept.push(lines[k]);
    }
    i = end;
  }
  return kept.join('\n');
}

/**
 * Include metadata in the export file
 * @param {object} providerData Object representing a SAML entity provider
 * @param {object} fileData File data object to add metadata to
 */
async function exportMetadata({
  providerData,
  fileData,
  state,
}: {
  providerData: Saml2ProviderSkeleton;
  fileData: Saml2ExportInterface;
  state: State;
}) {
  fileData.saml.metadata[providerData._id] = await readMetadataLines({
    entityId: providerData.entityId,
    state,
  });
}

/**
 * The metadata of a provider as an export and a pull write it: the lines of the XML that the server answers, without the
 * whitespace-only lines between markup lines (the server puts them into the metadata of a remote provider and adds one with every
 * save) and with every tab as four spaces.
 * @param {string} entityId Provider entity id
 * @returns {Promise<string[]>} the lines
 * @throws {FrodoError} if the metadata cannot be read, or is empty
 */
async function readMetadataLines({
  entityId,
  state,
}: {
  entityId: string;
  state: State;
}): Promise<string[]> {
  const metaDataResponse = await getSaml2ProviderMetadata({ entityId, state });
  if (!metaDataResponse) {
    throw new FrodoError(
      `Unable to obtain metadata from ${getSaml2ProviderMetadataUrl({
        entityId,
        state,
      })}`
    );
  }
  return convertBase64UrlTextToArray(
    encodeBase64Url(removeBlankMarkupLines(metaDataResponse))
  );
}

/**
 * Ask for the stubs of the providers that have an entity id. The entity id goes into the filter of the query, which can answer
 * more than the provider that was named: a caller keeps the exact matches.
 * @param {string} entityId the entity id
 * @param {State} state the state
 * @returns {Promise<PagedResult<Saml2ProviderStub>>} what the tenant answers
 */
function queryStubsOfEntityId(entityId: string, state: State) {
  return _queryProviderStubs({
    filter: `entityId eq '${escapeFilterValue(entityId, "'")}'`,
    state,
  });
}

/**
 *
 * @param {string} entityId Provider entity id
 * @returns {Promise<Saml2ProviderStub>} Promise resolving to a Saml2ExportInterface object.
 */
export async function readSaml2ProviderStub({
  entityId,
  state,
}: {
  entityId: string;
  state: State;
}): Promise<Saml2ProviderStub> {
  try {
    debugMessage({
      message: `Saml2Ops.getSaml2ProviderStub: start [entityId=${entityId}]`,
      state,
    });
    const found = await queryStubsOfEntityId(entityId, state);
    // the entity id goes into the filter of the lookup, which can answer more than the provider that was named
    const stubs = keepExactMatches(
      found.result ?? [],
      entityId,
      (stub) => stub.entityId
    );
    switch (stubs.length) {
      case 0:
        throw new FrodoError(
          `No ${getCurrentRealmName(state) + ' realm'} provider with entity id '${entityId}' found`
        );
      case 1: {
        debugMessage({
          message: `Saml2Ops.getSaml2ProviderStub: end [entityId=${entityId}]`,
          state,
        });
        return stubs[0];
      }
      default:
        throw new FrodoError(
          `Multiple ${getCurrentRealmName(state) + ' realm'} providers with entity id '${entityId}' found`
        );
    }
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} saml2 provider stub ${entityId}`,
      error
    );
  }
}

/**
 * Export a single entity provider. The response can be saved to file as is.
 * @param {string} entityId Provider entity id
 * @returns {Promise<Saml2ProviderSkeleton>} Promise resolving to a Saml2ExportInterface object.
 */
export async function readSaml2Provider({
  entityId,
  state,
}: {
  entityId: string;
  state: State;
}): Promise<Saml2ProviderSkeleton> {
  try {
    debugMessage({
      message: `Saml2Ops.getSaml2Provider: start [entityId=${entityId}]`,
      state,
    });
    const stub = await readSaml2ProviderStub({ entityId, state });
    const { location } = stub;
    const entityId64 = stub._id;
    const providerData = await _getProviderByLocationAndId({
      location,
      entityId64,
      state,
    });
    debugMessage({
      message: `Saml2Ops.getSaml2Provider: end [entityId=${entityId}]`,
      state,
    });
    return providerData;
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} saml2 provider ${entityId}`,
      error
    );
  }
}

/**
 * Create a SAML2 entity provider
 * @param {Saml2ProiderLocation} location 'hosted' or 'remote'
 * @param {Saml2ProviderSkeleton} providerData Object representing a SAML entity provider
 * @param {string} metaData Base64-encoded metadata XML. Only required for remote providers
 * @returns {Promise<Saml2ProviderSkeleton>} a promise that resolves to a saml2 entity provider object
 */
export async function createSaml2Provider({
  location,
  providerData,
  metaData,
  state,
}: {
  location: Saml2ProiderLocation;
  providerData: Saml2ProviderSkeleton;
  metaData?: string;
  state: State;
}): Promise<Saml2ProviderSkeleton> {
  try {
    // the server creates the provider of the metadata: it has to be the provider that was asked for
    if (location === 'remote' && metaData && providerData?.entityId) {
      assertMetadataNamesEntity(metaData, providerData.entityId as string);
    }
    return await _createProvider({ location, providerData, metaData, state });
  } catch (error) {
    throw new FrodoError(
      `Error creating ${getCurrentRealmName(state) + ' realm'} saml2 provider`,
      error
    );
  }
}

/**
 * Update SAML2 entity provider
 * @param {Saml2ProiderLocation} location Entity provider location (hosted or remote)
 * @param {string} entityId SAML2 entity id
 * @param {Saml2ProviderSkeleton} providerData Object representing a SAML entity provider
 * @returns {Promise<Saml2ProviderSkeleton>} a promise that resolves to a saml2 entity provider object
 */
export async function updateSaml2Provider({
  location,
  entityId = undefined,
  providerData,
  state,
}: {
  location: Saml2ProiderLocation;
  entityId?: string;
  providerData: Saml2ProviderSkeleton;
  state: State;
}): Promise<Saml2ProviderSkeleton> {
  try {
    return await _updateProvider({ location, entityId, providerData, state });
  } catch (error) {
    throw new FrodoError(
      `Error updating ${getCurrentRealmName(state) + ' realm'} saml2 provider`,
      error
    );
  }
}

/**
 * Delete an entity provider. The response can be saved to file as is.
 * @param {string} entityId Provider entity id
 * @returns {Promise<Saml2ProviderSkeleton>} Promise resolving to a Saml2ExportInterface object.
 */
export async function deleteSaml2Provider({
  entityId,
  state,
}: {
  entityId: string;
  state: State;
}): Promise<Saml2ProviderSkeleton> {
  try {
    debugMessage({
      message: `Saml2Ops.deleteSaml2Provider: start [entityId=${entityId}]`,
      state,
    });
    const stub = await readSaml2ProviderStub({ entityId, state });
    const { location } = stub;
    const id = stub._id;
    const providerData = await _deleteProvider({
      location,
      entityId64: id,
      state,
    });
    debugMessage({
      message: `Saml2Ops.deleteSaml2Provider: end [entityId=${entityId}]`,
      state,
    });
    return providerData;
  } catch (error) {
    throw new FrodoError(
      `Error deleting ${getCurrentRealmName(state) + ' realm'} saml2 provider ${entityId}`,
      error
    );
  }
}

/**
 * Delete all entity providers. Every provider is tried: a provider that cannot be deleted does not stop the others. A realm that the deployment does not offer SAML2 providers in (the root realm of a PingOne Advanced Identity Cloud tenant) is not an empty realm: nothing is deleted and the error carries the code `OPERATION_NOT_AVAILABLE`.
 * @returns {Promise<Saml2ProviderSkeleton[]>} Promise resolving to an array of Saml2ProviderSkeleton objects.
 * @throws {FrodoError} If the providers cannot be read (with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer SAML2 providers), or if any provider cannot be deleted. The error carries one nested error per failed provider, naming it.
 */
export async function deleteSaml2Providers({
  state,
}: {
  state: State;
}): Promise<Saml2ProviderSkeleton[]> {
  const errors: Error[] = [];
  try {
    debugMessage({ message: `Saml2Ops.deleteSaml2Providers: start`, state });
    const providers: Saml2ProviderSkeleton[] = [];
    const stubs = await readSaml2ProviderStubs({ state });
    for (const stub of stubs) {
      try {
        const provider = await _deleteProvider({
          location: stub.location,
          entityId64: stub._id,
          state,
        });
        providers.push(provider);
      } catch (error) {
        errors.push(
          new FrodoError(
            `Error deleting ${getCurrentRealmName(state) + ' realm'} saml2 provider ${stub.entityId}`,
            error
          )
        );
      }
    }
    if (errors.length > 0) {
      throw new FrodoError(
        `Error deleting ${getCurrentRealmName(state) + ' realm'} saml2 providers`,
        errors
      );
    }
    debugMessage({
      message: `Saml2Ops.deleteSaml2Providers: end [deleted ${providers.length} providers]`,
      state,
    });
    return providers;
  } catch (error) {
    // just re-throw the failures collected above
    if (errors.length > 0) {
      throw error;
    }
    throw wrapFailure(
      `Error deleting ${getCurrentRealmName(state) + ' realm'} saml2 providers`,
      error
    );
  }
}

/**
 * Export a single entity provider. The response can be saved to file as is.
 * @param {string} entityId Provider entity id
 * @returns {Promise<Saml2ExportInterface>} Promise resolving to a Saml2ExportInterface object.
 */
export async function exportSaml2Provider({
  entityId,
  options = { deps: true },
  state,
}: {
  entityId: string;
  options?: Saml2EntitiesExportOptions;
  state: State;
}): Promise<Saml2ExportInterface> {
  try {
    debugMessage({
      message: `Saml2Ops.exportSaml2Provider: start [entityId=${entityId}]`,
      state,
    });
    const exportData = createSaml2ExportTemplate({ state });
    const stub = await readSaml2ProviderStub({ entityId, state });
    const { location } = stub;
    const id = stub._id;
    const providerData = await _getProviderByLocationAndId({
      location,
      entityId64: id,
      state,
    });
    exportData.saml[stub.location][providerData._id] = providerData;
    await exportMetadata({ providerData, fileData: exportData, state });
    if (options.deps) {
      await exportDependencies({ providerData, fileData: exportData, state });
    }
    debugMessage({
      message: `Saml2Ops.exportSaml2Provider: end [entityId=${entityId}]`,
      state,
    });
    return exportData;
  } catch (error) {
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} saml2 provider ${entityId}`,
      error
    );
  }
}

/**
 * Export all entity providers. The response can be saved to file as is.
 * Every provider is tried: a provider that cannot be exported does not stop the others. Providers that are not available in PingOne Advanced Identity Cloud are skipped, and so is the list of providers of a realm that does not offer them: the export holds none.
 * @param {Saml2EntitiesExportOptions} options export options
 * @param {ResultCallback<Saml2ProviderSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every provider is passed to it as it happens (a failed provider as an error that names it) and a failed provider does not throw: the providers that could be exported are returned. Without it, the failures are collected and thrown as one error after every provider was tried. Failing to list the providers always throws.
 * @returns {Promise<Saml2ExportInterface>} Promise resolving to a Saml2ExportInterface object.
 */
export async function exportSaml2Providers({
  options = { deps: true },
  resultCallback = void 0,
  state,
}: {
  options?: Saml2EntitiesExportOptions;
  resultCallback?: ResultCallback<Saml2ProviderSkeleton>;
  state: State;
}): Promise<Saml2ExportInterface> {
  let indicatorId: string;
  const errors: Error[] = [];
  try {
    const fileData = createSaml2ExportTemplate({ state });
    // a realm that does not offer SAML2 providers has none to export
    const stubs = await skipWhenNotAvailable({
      run: () => readSaml2ProviderStubs({ state }),
      fallback: [] as Saml2ProviderStub[],
      caller: 'Saml2Ops.exportSaml2Providers',
      what: 'reading the saml2 providers',
      state,
    });
    indicatorId = createProgressIndicator({
      total: stubs.length,
      message: `Exporting ${getCurrentRealmName(state) + ' realm'} SAML2 providers...`,
      state,
    });
    for (const stub of stubs) {
      let exported: Saml2ProviderSkeleton;
      let failure: FrodoError;
      try {
        updateProgressIndicator({
          id: indicatorId,
          message: `Exporting ${getCurrentRealmName(state) + ' realm'} SAML2 provider ${stub._id}`,
          state,
        });
        const providerData = await _getProviderByLocationAndId({
          location: stub.location,
          entityId64: stub._id,
          state,
        });
        // the metadata and the dependencies of a provider are collected apart
        // and added to the export only when the provider is complete
        const providerExport = {
          script: {},
          saml: { hosted: {}, remote: {}, metadata: {} },
        } as Saml2ExportInterface;
        await exportMetadata({ providerData, fileData: providerExport, state });
        let dependencyError: Error;
        if (options.deps) {
          try {
            await exportDependencies({
              providerData,
              fileData: providerExport,
              state,
            });
          } catch (error) {
            dependencyError = error;
          }
        }
        if (dependencyError) {
          if (resultCallback) {
            // the provider fails, the error below names it
            throw dependencyError;
          }
          errors.push(dependencyError);
        } else {
          Object.assign(fileData.script, providerExport.script);
          Object.assign(fileData.saml.metadata, providerExport.saml.metadata);
          fileData.saml[stub.location][providerData._id] = providerData;
          exported = providerData;
        }
      } catch (error) {
        const failed = getFailedResponse(error);
        if (
          // operation is not available in PingOne Advanced Identity Cloud
          failed?.status === 403 &&
          failed?.data?.message ===
            'This operation is not available in PingOne Advanced Identity Cloud.'
        ) {
          const request = findFailedRequest(error);
          debugMessage({
            message: `Saml2Ops.exportSaml2Providers: skipped provider ${stub._id}, this operation is not available in PingOne Advanced Identity Cloud${request ? ` [${request}]` : ''}`,
            state,
          });
        } else {
          failure = new FrodoError(
            `Error exporting ${getCurrentRealmName(state) + ' realm'} saml2 provider ${stub._id}`,
            error
          );
        }
      }
      if (failure) {
        if (resultCallback) {
          resultCallback(failure, undefined);
        } else {
          errors.push(failure);
        }
      } else if (exported && resultCallback) {
        resultCallback(undefined, exported);
      }
    }
    if (errors.length > 0) {
      throw new FrodoError(
        `Error exporting ${getCurrentRealmName(state) + ' realm'} saml2 providers`,
        errors
      );
    }
    stopProgressIndicator({
      id: indicatorId,
      message: `Exported ${stubs.length} ${getCurrentRealmName(state) + ' realm'} SAML2 providers.`,
      state,
    });
    return fileData;
  } catch (error) {
    stopProgressIndicator({
      id: indicatorId,
      message: `Error exporting ${getCurrentRealmName(state) + ' realm'} saml2 providers`,
      status: 'fail',
      state,
    });
    // re-throw previously caught error
    if (errors.length > 0) {
      throw error;
    }
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} saml2 providers`,
      error
    );
  }
}

/**
 * Include dependencies from the import file
 * @param {object} providerData Object representing a SAML entity provider
 * @param {object} fileData File data object to read dependencies from
 */
export async function importDependencies({
  providerData,
  fileData,
  state,
}: {
  providerData: Saml2ProviderSkeleton;
  fileData: Saml2ExportInterface;
  state: State;
}) {
  debugMessage({ message: `Saml2Ops.importDependencies: start`, state });
  const errors: Error[] = [];
  const attrMapperScriptId = get(providerData, [
    'identityProvider',
    'assertionProcessing',
    'attributeMapper',
    'attributeMapperScript',
  ]);
  if (attrMapperScriptId && attrMapperScriptId !== '[Empty]') {
    try {
      debugMessage({
        message: `Saml2Ops.importDependencies: attributeMapperScript=${attrMapperScriptId}`,
        state,
      });
      const scriptData = get(fileData, ['script', attrMapperScriptId]);
      scriptData.script = convertTextArrayToBase64(
        scriptData.script as string[]
      );
      await updateScript({ scriptId: attrMapperScriptId, scriptData, state });
    } catch (error) {
      errors.push(
        new FrodoError(
          `Error getting ${getCurrentRealmName(state) + ' realm'} attribute mapper script`,
          error
        )
      );
    }
  }
  const idpAdapterScriptId = get(providerData, [
    'identityProvider',
    'advanced',
    'idpAdapter',
    'idpAdapterScript',
  ]);
  if (idpAdapterScriptId && idpAdapterScriptId !== '[Empty]') {
    try {
      debugMessage({
        message: `Saml2Ops.importDependencies: idpAdapterScript=${idpAdapterScriptId}`,
        state,
      });
      const scriptData = get(fileData, ['script', idpAdapterScriptId]);
      scriptData.script = convertTextArrayToBase64(
        scriptData.script as string[]
      );
      await updateScript({ scriptId: idpAdapterScriptId, scriptData, state });
    } catch (error) {
      errors.push(
        new FrodoError(
          `Error getting ${getCurrentRealmName(state) + ' realm'} attribute mapper script`,
          error
        )
      );
    }
  }
  const spAdapterScriptId = get(providerData, [
    'serviceProvider',
    'assertionProcessing',
    'adapter',
    'spAdapterScript',
  ]);
  if (spAdapterScriptId && spAdapterScriptId !== '[Empty]') {
    try {
      debugMessage({
        message: `Saml2Ops.importDependencies: spAdapterScriptId=${spAdapterScriptId}`,
        state,
      });
      const scriptData = get(fileData, ['script', spAdapterScriptId]);
      scriptData.script = convertTextArrayToBase64(
        scriptData.script as string[]
      );
      await updateScript({ scriptId: spAdapterScriptId, scriptData, state });
    } catch (error) {
      errors.push(
        new FrodoError(
          `Error getting ${getCurrentRealmName(state) + ' realm'} attribute mapper script`,
          error
        )
      );
    }
  }
  if (errors.length > 0) {
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} saml2 dependencies`,
      errors
    );
  }
  debugMessage({ message: `Saml2Ops.importDependencies: end`, state });
}

/**
 * Find provider in import file and return its location
 * @param {string} entityId64 Base64-encoded provider entity id
 * @param {Saml2ExportInterface} data Import file json data
 * @returns {string} 'hosted' or 'remote' if found, undefined otherwise
 */
function getLocation(
  entityId64: string,
  data: Saml2ExportInterface
): Saml2ProiderLocation {
  if (data.saml.hosted[entityId64]) {
    return 'hosted';
  }
  if (data.saml.remote[entityId64]) {
    return 'remote';
  }
  return undefined;
}

/**
 * Import a SAML entity provider
 * @param {string} entityId Provider entity id
 * @param {Saml2ExportInterface} importData Import data
 * @param {Saml2ProviderImportOptions} options import options
 * @returns {Promise<Saml2ProviderSkeleton>} a promise resolving to a provider object
 */
export async function importSaml2Provider({
  entityId,
  importData,
  options = { deps: true },
  state,
}: {
  entityId: string;
  importData: Saml2ExportInterface;
  options?: Saml2EntitiesImportOptions;
  state: State;
}): Promise<Saml2ProviderSkeleton> {
  debugMessage({ message: `Saml2Ops.importSaml2Provider: start`, state });
  let response;
  try {
    const entityId64 = encode(entityId, false);
    const location = getLocation(entityId64, importData);
    debugMessage({
      message: `Saml2Ops.importSaml2Provider: entityId=${entityId}, entityId64=${entityId64}, location=${location}`,
      state,
    });
    if (location) {
      const providerData = importData.saml[location][entityId64];
      if (options.deps) {
        await importDependencies({ providerData, fileData: importData, state });
      }
      let metaData = null;
      if (location === 'remote') {
        metaData = convertTextArrayToBase64Url(
          importData.saml.metadata[entityId64]
        );
        // before the create, and outside the fallback to an update: a mismatch writes nothing
        assertMetadataNamesEntity(
          metaData,
          (providerData.entityId as string) ?? entityId
        );
      }
      try {
        response = await _createProvider({
          location,
          providerData,
          metaData,
          state,
        });
        // remote entity providers are created from standard metadata only, so
        // the remainder of their configuration must be applied with a
        // subsequent update
        if (location === 'remote') {
          const updateResponse = await _updateProvider({
            location,
            providerData,
            state,
          });
          response = { ...response, ...updateResponse };
        }
      } catch (createProviderErr) {
        try {
          response = await _updateProvider({ location, providerData, state });
        } catch (updateProviderErr) {
          throw new FrodoError(
            `Error creating or updating ${getCurrentRealmName(state) + ' realm'} saml2 provider`,
            [createProviderErr, updateProviderErr]
          );
        }
      }
    } else {
      throw new FrodoError(
        `Saml2 provider ${entityId} not found in import data!`
      );
    }
  } catch (error) {
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} saml2 provider ${entityId}`,
      error
    );
  }
  debugMessage({ message: `Saml2Ops.importSaml2Provider: end`, state });
  return response;
}

/**
 * Import SAML entity providers
 * Every provider is tried: a provider that cannot be imported does not stop the others.
 * @param {Saml2ExportInterface} importData Import data
 * @param {Saml2ProviderImportOptions} options import options
 * @param {ResultCallback<Saml2ProviderSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every provider is passed to it as it happens (a failed provider as an error that names it, with the reasons nested) and a failed provider does not throw: the providers that could be imported are returned. A provider whose dependencies could not be imported is a failed provider, although the provider itself may have been written. Without a callback, the failures are collected and thrown as one error after every provider was tried.
 * @returns {Promise<Saml2ProviderSkeleton[]>} a promise resolving to an array of provider objects
 */
export async function importSaml2Providers({
  importData,
  options = { deps: true },
  resultCallback = void 0,
  state,
}: {
  importData: Saml2ExportInterface;
  options?: Saml2EntitiesImportOptions;
  resultCallback?: ResultCallback<Saml2ProviderSkeleton>;
  state: State;
}): Promise<Saml2ProviderSkeleton[]> {
  debugMessage({ message: `Saml2Ops.importSaml2Providers: start`, state });
  const response: Saml2ProviderSkeleton[] = [];
  const errors = [];
  try {
    // find providers in hosted and in remote and map locations
    const hostedIds = Object.keys(importData.saml.hosted);
    const remoteIds = Object.keys(importData.saml.remote);
    const providerIds = hostedIds.concat(remoteIds);
    for (const entityId64 of providerIds) {
      const entityId = decodeBase64Url(entityId64);
      debugMessage({
        message: `Saml2Ops.importSaml2Providers: entityId=${entityId}`,
        state,
      });
      const location: Saml2ProiderLocation = hostedIds.includes(entityId64)
        ? 'hosted'
        : 'remote';
      const providerData = importData.saml[location][entityId64];
      // what went wrong with this provider
      const failures: Error[] = [];
      // report the outcome of this provider: to the result callback, or
      // collect the failures as one error each
      const report = (imported?: Saml2ProviderSkeleton) => {
        if (failures.length === 0) {
          response.push(imported);
          if (resultCallback) resultCallback(undefined, imported);
        } else if (resultCallback) {
          resultCallback(
            new FrodoError(
              `Error importing ${getCurrentRealmName(state) + ' realm'} saml2 provider ${entityId}`,
              failures
            ),
            undefined
          );
        } else {
          errors.push(...failures);
        }
      };
      if (options.deps) {
        try {
          await importDependencies({
            providerData,
            fileData: importData,
            state,
          });
        } catch (error) {
          failures.push(
            new FrodoError(
              `Error importing ${getCurrentRealmName(state) + ' realm'} saml2 provider ${entityId} dependencies`,
              error
            )
          );
        }
      }
      let metaData = null;
      if (location === 'remote') {
        try {
          metaData = convertTextArrayToBase64Url(
            importData.saml.metadata[entityId64]
          );
        } catch (error) {
          if (!resultCallback) throw error;
          failures.push(
            new FrodoError(
              `Error reading the metadata of ${getCurrentRealmName(state) + ' realm'} saml2 provider ${entityId} from the import data`,
              error
            )
          );
          report();
          continue;
        }
        // before the create, and outside the fallback to an update: a mismatch writes nothing of this provider
        try {
          assertMetadataNamesEntity(
            metaData,
            (providerData.entityId as string) ?? entityId
          );
        } catch (error) {
          failures.push(error);
          report();
          continue;
        }
      }
      let imported: Saml2ProviderSkeleton;
      try {
        const createResponse = await _createProvider({
          location,
          providerData,
          metaData,
          state,
        });
        // remote entity providers are created from standard metadata only, so
        // the remainder of their configuration must be applied with a
        // subsequent update
        if (location === 'remote') {
          const updateResponse = await _updateProvider({
            location,
            providerData,
            state,
          });
          imported = { ...createResponse, ...updateResponse };
        } else {
          imported = createResponse;
        }
      } catch (createProviderErr) {
        try {
          imported = await _updateProvider({ location, providerData, state });
        } catch (updateProviderErr) {
          failures.push(
            new FrodoError(
              `Error creating or updating ${getCurrentRealmName(state) + ' realm'} saml2 provider ${entityId}`,
              [createProviderErr, updateProviderErr]
            )
          );
        }
      }
      report(imported);
    }
    if (errors.length > 0) {
      throw new FrodoError(
        `Error importing ${getCurrentRealmName(state) + ' realm'} saml2 providers`,
        errors
      );
    }
  } catch (error) {
    // re-throw previously caught error
    if (errors.length > 0) {
      throw error;
    }
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} saml2 providers`,
      error
    );
  }
  debugMessage({ message: `Saml2Ops.importSaml2Providers: end`, state });
  return response;
}

/**
 * The ids that a pull or a push of the SAML types was asked for, for each realm, copied once from the selection of the caller.
 * Only what the selection holds as plain values of its own is read: a getter, a list with a hole, an entry that is no text and a
 * value that cannot be read are refused. A realm whose list is `undefined` is left out.
 * @param {unknown} select what the caller gave
 * @returns {Map<string, string[]> | undefined} the ids of each realm without repeats, or undefined when the selection is refused
 */
export function idsOfRealmSelection(
  select: unknown
): Map<string, string[]> | undefined {
  try {
    if (
      typeof select !== 'object' ||
      select === null ||
      Array.isArray(select)
    ) {
      return undefined;
    }
    const ids = new Map<string, string[]>();
    for (const realm of Object.keys(select)) {
      const held = ownPlainMember(select, realm);
      if (held === null || held === undefined) return undefined;
      if (held.value === undefined) continue;
      const list = held.value;
      if (!Array.isArray(list)) return undefined;
      const length = Object.getOwnPropertyDescriptor(list, 'length')
        ?.value as number;
      const copy: string[] = [];
      for (let index = 0; index < length; index++) {
        const entry = ownPlainMember(list, String(index));
        if (!entry || typeof entry.value !== 'string') return undefined;
        copy.push(entry.value);
      }
      ids.set(realm, [...new Set(copy)]);
    }
    return ids;
  } catch {
    // a getter or a trap of the selection threw, or a revoked `Proxy` was given: what it said is not repeated
    return undefined;
  }
}

// ── The SAML2 entity providers as a file set ────────────────────────────────────────────────────────────────────────
//
// A type that is visited by realm: two folders of files for each realm, `realms/<realm folder>/realm-config/saml/hosted` and
// `.../remote`, one file for each provider, `{ config, metadata }`. The id of a provider is `config.entityId`, so a file holds no
// `_id` at its top, which the merge of the engine of the file sets reads: the pull is split by the engine (the entity id is
// the `_id` of an entry until the file is written), and the merge and the push are made of its primitives, with the checks of
// an id written here. What is sent for a provider is what `importSaml2Providers` sends.

/** Where a provider lives, in the order that a pull reads the two folders of a realm and a push writes them. */
const PROVIDER_LOCATIONS: Saml2ProiderLocation[] = ['hosted', 'remote'];

/**
 * The SAML2 entity providers in the registry of the configuration types. The type is dynamic and is visited by realm. Its
 * `importOrder` is 1000 plus its `exportOrder`, as for every type that is not static, and it is below the circles of trust, which
 * take only members that are providers of the realm. The type exists on every deployment.
 */
export const saml2ProvidersConfigType: ConfigTypeDescriptor = {
  key: 'saml-providers',
  scope: 'realm',
  isStatic: false,
  deployments: ['cloud', 'forgeops', 'classic'],
  exportOrder: 380,
  importOrder: 1380,
  pull: pullSaml2ProvidersConfig,
  push: pushSaml2ProvidersConfig,
  secrets: 'replace',
  esvNotSubstituted: true,
};

/**
 * What the engine needs to know about one folder of providers of a realm: where it is, that the id is not put into a request as
 * it is, and how a file is called: the entity id with `_` for every character that a file name cannot hold, shortened with a
 * checksum of the complete entity id when that does not fit.
 */
const saml2ProvidersSpecOf: RealmSpecOf = ({ realmFolder, group }) => ({
  folder: `realms/${realmFolder}/realm-config/saml/${group}`,
  idPrefix: null,
  type: saml2ProvidersConfigType,
  nameOf: (entityId) => underscoredName(entityId),
});

/**
 * The step of a pull on the data of each provider: it takes off the `_id` that the engine named and ordered the file by, and the
 * password of basic authentication of a remote provider that a secret label supplies where the realm maps the label (see `labelledValuesOfProvider`),
 * with a notice for each. The other secrets of a provider are those of the rule of its type for secrets, which runs after this
 * step and writes a variable for each.
 * @param {MappedLabels} mapped Optional. The labels that the realms map, by the folder of the realm; none when it is left out
 * @returns {AfterOverrides} the step
 */
const providerStep =
  (mapped?: MappedLabels): AfterOverrides =>
  ({ data, realm = '' }) => {
    delete data._id;
    const values = labelledValuesOfProvider(data.config, true).map(
      ({ path, label }) => ({ path: ['config', ...path], label })
    );
    return takeOutSuppliedValues(data, values, mapped?.get(realm));
  };

/** Whether a provider of a read has a password of basic authentication that a secret label could supply. */
function hasLabelledPassword(read: RealmRead): boolean {
  return (
    'lists' in read &&
    read.lists.some((list) =>
      list.objects.some(
        (provider) =>
          isObject(provider) &&
          labelledValuesOfProvider(ownMemberOf(provider, 'config')).length > 0
      )
    )
  );
}

/** Whether every place of a list holds a text of its own: a hole is not read through the prototype chain. */
const isListOfTexts = (list: unknown[]): boolean => {
  for (let index = 0; index < list.length; index++) {
    if (typeof ownPlainMember(list, String(index))?.value !== 'string') {
      return false;
    }
  }
  return true;
};

/**
 * The providers of one realm as the engine splits them: one list for each place, `hosted` and `remote`, each with the entries
 * whose `_id` is the entity id. An entry that holds no entity id of its own is one that the split reports as without an id; one
 * that is neither hosted nor remote, or has no metadata, is a failure of its own.
 * @param {unknown[]} providers each provider of the realm: `{ location, config, metadata }`, with the metadata as its lines
 * @param {RealmObjectFailure[]} failed Optional. The providers that could not be read
 * @returns {RealmRead} the read of the realm
 */
function readOfProviders(
  providers: unknown[],
  failed: RealmObjectFailure[] = []
): RealmRead {
  const objects: Record<Saml2ProiderLocation, unknown[]> = {
    hosted: [],
    remote: [],
  };
  const refused = [...failed];
  for (const provider of providers) {
    const config = isObject(provider)
      ? ownMemberOf(provider, 'config')
      : undefined;
    const entityId = isObject(config)
      ? ownMemberOf(config, 'entityId')
      : undefined;
    if (typeof entityId !== 'string') {
      // the split says that the entry holds no id
      objects.hosted.push(null);
      continue;
    }
    const location = ownMemberOf(provider as object, 'location');
    const lines = ownMemberOf(provider as object, 'metadata');
    if (location !== 'hosted' && location !== 'remote') {
      refused.push({
        kind: 'refused',
        id: entityId,
        message: 'it is neither a hosted nor a remote provider',
      });
    } else if (!Array.isArray(lines) || !isListOfTexts(lines)) {
      refused.push({
        kind: 'refused',
        id: entityId,
        message: 'it has no metadata that is a list of lines',
      });
    } else {
      objects[location].push({
        _id: entityId,
        config,
        metadata: lines.join('\n'),
      });
    }
  }
  return {
    lists: PROVIDER_LOCATIONS.map((group) => ({
      group,
      objects: objects[group],
    })),
    failed: refused,
  };
}

/**
 * Split the SAML2 entity providers that a tenant answered into a file set: one file for each provider, in the folder of its
 * place in the folder of its realm (see the facade method `pullSaml2ProvidersConfig`). Pure: it reads no tenant and no file, and
 * prints nothing. The answers are not changed.
 * @param {Record<string, unknown[]>} providers the providers of each realm, each `{ location, config, metadata }`, where `metadata` is the list of the lines of its metadata
 * @param {MappedLabels} mappedSecretLabels Optional. The secret labels that each realm maps, by the folder of the realm: a password of basic authentication of a remote provider that one of them supplies is not written. None when it is left out, so every such password gets its variable
 * @returns {PullResult} the file set, and the findings (the ids are `<realm folder>/<entity id>`)
 */
export function splitSaml2ProvidersConfig({
  providers,
  mappedSecretLabels,
}: {
  providers: Record<string, unknown[]>;
  mappedSecretLabels?: MappedLabels;
}): PullResult {
  return splitRealmList({
    answers: Object.entries(providers).map(([realm, list]) => ({
      realm,
      read: readOfProviders(list),
    })),
    specOf: saml2ProvidersSpecOf,
    keepRev: true,
    keepModifiedProperties: false,
    afterOverrides: providerStep(mappedSecretLabels),
  });
}

/** The entity id that an entry of a list holds itself, or the empty text: the order of the reads of the providers. */
const listedEntityIdOf = (stub: unknown): string => {
  const entityId = isObject(stub) ? ownMemberOf(stub, 'entityId') : undefined;
  return typeof entityId === 'string' ? entityId : '';
};

/**
 * Read the provider of one entry of a list, and its metadata. No request is sent for an entity id, a place or an id that cannot
 * be put into one, and a provider that the tenant answers with another entity id is not read.
 * @param {unknown} stub the entry: what a list, or a query by entity id, answered for the provider
 * @param {State} state the state, which is set to the realm
 * @returns {Promise<{ provider: unknown } | { failure: RealmObjectFailure }>} the provider as the split takes it (`null` for an entry without an entity id), or why it is not read
 */
async function readProviderOfStub({
  stub,
  state,
}: {
  stub: unknown;
  state: State;
}): Promise<{ provider: unknown } | { failure: RealmObjectFailure }> {
  const entityId = isObject(stub) ? ownMemberOf(stub, 'entityId') : undefined;
  if (typeof entityId !== 'string') return { provider: null };
  const refusal = refusalOfListId(entityId, null);
  if (refusal) {
    return {
      failure: { kind: 'refused', id: entityId, message: refusal.message },
    };
  }
  const location = ownMemberOf(stub as object, 'location');
  const id64 = ownMemberOf(stub as object, '_id');
  if (
    (location !== 'hosted' && location !== 'remote') ||
    typeof id64 !== 'string' ||
    refusalOfListId(id64, '')
  ) {
    return {
      failure: {
        kind: 'refused',
        id: entityId,
        message:
          'the tenant lists it with a place or an id that cannot be put into a request',
      },
    };
  }
  try {
    const config = objectOfAnswer<Record<string, unknown>>(
      await _getProviderByLocationAndId({
        location,
        entityId64: id64,
        state,
      }),
      'saml2 entity provider'
    );
    if (ownMemberOf(config, 'entityId') !== entityId) {
      return {
        failure: {
          id: entityId,
          message:
            'the tenant answered it with another entity id, or with none of its own',
        },
      };
    }
    const metadata = await readMetadataLines({ entityId, state });
    return { provider: { location, config, metadata } };
  } catch (error) {
    return {
      failure: {
        id: entityId,
        message: `it could not be read from the tenant${statusWords(error)}`,
      },
    };
  }
}

/**
 * Read one provider that was named: the stub with exactly its entity id is asked for, and then the provider and its metadata.
 * An entity id that cannot be put into a request is refused before any. The pull of the applications reads the providers that
 * an application names with it (`pullApplicationsConfig`); it is not on the facade.
 * @param {string} entityId the entity id that was named
 * @param {State} state the state, which is set to the realm
 * @returns {Promise<{ provider: unknown } | { failure: RealmObjectFailure }>} the provider as the split takes it, or why it is not read
 */
export async function readNamedProvider({
  entityId,
  state,
}: {
  entityId: string;
  state: State;
}): Promise<{ provider: unknown } | { failure: RealmObjectFailure }> {
  const refusal = refusalOfListId(entityId, null);
  if (refusal) {
    return {
      failure: { kind: 'refused', id: entityId, message: refusal.message },
    };
  }
  let stubs: unknown[];
  try {
    stubs = keepExactMatches(
      itemsOfPage<unknown>(
        await queryStubsOfEntityId(entityId, state),
        'saml2 entity providers'
      ),
      entityId,
      listedEntityIdOf
    );
  } catch (error) {
    return {
      failure: {
        id: entityId,
        message: `it could not be read from the tenant${statusWords(error)}`,
      },
    };
  }
  if (stubs.length !== 1) {
    return {
      failure: {
        id: entityId,
        message:
          stubs.length === 0
            ? 'the realm has no object with this id'
            : 'more than one provider of the realm has this entity id',
      },
    };
  }
  return readProviderOfStub({ stub: stubs[0], state });
}

/**
 * What a read of the providers of one realm gives the engine: the list of the realm, and each provider with its metadata, in the
 * order of the entity ids (the order that the command line reads them in), or each of the named providers, in the order that they
 * were named. A realm that the deployment does not offer SAML2 providers in (its list fails with the code
 * `OPERATION_NOT_AVAILABLE`) answers that it does not offer them.
 * @param {string[]} ids Optional. The entity ids to read in the realm; the list of the realm is read when it is left out
 * @param {State} state the state, which is set to the realm
 * @returns {Promise<RealmRead>} the providers, and the ones that were not read
 */
async function readProvidersOfRealm({
  ids,
  state,
}: {
  ids?: string[];
  state: State;
}): Promise<RealmRead> {
  const providers: unknown[] = [];
  const failed: RealmObjectFailure[] = [];
  const keep = (
    read: { provider: unknown } | { failure: RealmObjectFailure }
  ) => {
    if ('failure' in read) failed.push(read.failure);
    else providers.push(read.provider);
  };
  if (ids !== undefined) {
    for (const entityId of ids) {
      keep(await readNamedProvider({ entityId, state }));
    }
    return readOfProviders(providers, failed);
  }
  let stubs: unknown[];
  try {
    stubs = await readSaml2ProviderStubs({ state });
  } catch (error) {
    if (!isOperationNotAvailable(error)) throw error;
    noteSkipped({
      error,
      caller: 'Saml2Ops.pullSaml2ProvidersConfig',
      what: 'the SAML2 providers of the realm',
      state,
    });
    return { offered: false };
  }
  for (const stub of [...stubs].sort((a, b) =>
    compareOrdinal(listedEntityIdOf(a), listedEntityIdOf(b))
  )) {
    keep(await readProviderOfStub({ stub, state }));
  }
  return readOfProviders(providers, failed);
}

/** The reason of a selection that is refused. */
const SELECTION_REFUSED =
  'the selection is not an object that holds a list of ids for each realm';

/** Why a provider that was named is neither read nor pushed. */
const NOT_VISITED =
  'the provider was named in a realm that is not read: the root realm of a Cloud deployment, or a realm other than the one that was asked for';

/** A realm as a file set names it: `/alpha` and `alpha` are one realm, and `root` is `/`. What is no realm name is kept. */
function realmAsNamed(realm: string): string {
  const folder = realmFolderIfName(realm);
  return folder === undefined ? realm : realmOfDir(folder);
}

/**
 * The realms that a pull or a push of named providers reads, with the entity ids of each, and the named providers that it does
 * not read. A realm is compared by its folder, so `/alpha` is `alpha`. With a realm that was asked for, only that realm is read;
 * when the selection names no provider for it, every named provider is one that is not read, and so is a provider that is named
 * in the root realm of a Cloud deployment, unless another realm was asked for and named.
 * @param {Map<string, string[]>} ids the ids of each realm of the selection
 * @param {string} realm Optional. The one realm that was asked for
 * @param {State} state the state, which knows the deployment type
 * @returns {{ visits: Map<string, string[]>; unread: { realm: string; entityId: string }[] }} the realms to read, and the providers that are named in no realm that is read
 */
function providersOfSelection(
  ids: Map<string, string[]>,
  realm: string | undefined,
  state: State
): {
  visits: Map<string, string[]>;
  unread: { realm: string; entityId: string }[];
} {
  const named = new Map<string, string[]>();
  for (const [key, list] of ids) {
    if (list.length === 0) continue;
    const name = realmAsNamed(key);
    named.set(name, [...new Set([...(named.get(name) ?? []), ...list])]);
  }
  const asked =
    realm && realm !== Constants.DEFAULT_REALM_KEY
      ? realmAsNamed(realm)
      : undefined;
  const visits = new Map<string, string[]>();
  const unread: { realm: string; entityId: string }[] = [];
  for (const [name, list] of named) {
    // a realm that the call narrows away is left out without a word when the realm that it asks for is named
    if (asked !== undefined && name !== asked && named.has(asked)) continue;
    if (
      (asked === undefined || name === asked) &&
      !isCloudRootRealm({ realm: name, state })
    ) {
      visits.set(name, list);
    } else {
      unread.push(...list.map((entityId) => ({ realm: name, entityId })));
    }
  }
  return { visits, unread };
}

/** The id of a finding or an outcome of a named provider: the folder of its realm, and its entity id. */
const idOfNamedProvider = (realm: string, entityId: string): string =>
  `${realmFolderIfName(realm) ?? realm}/${entityId}`;

/**
 * Pull the SAML2 entity providers: for every realm that is visited, list the providers or ask for the named ones, read each one
 * and its metadata (in the realm), and split them. A read of the list that fails is the finding of its realm and gives no file set
 * for it: an empty file set would own the folders, and a caller that cleans an owned folder would remove every provider that it
 * holds.
 * @param {string} realm Optional. The one realm to pull; every realm of the deployment when it is left out
 * @param {Record<string, string[]>} select Optional. The entity ids of the providers to read, for each realm (see the facade method `pullSaml2ProvidersConfig`). It counts only when the options hold it themselves
 * @param {State} state the state
 * @returns {Promise<PullResult>} the file set, and the findings
 */
export async function pullSaml2ProvidersConfig(options: {
  realm?: string;
  select?: Record<string, string[]>;
  state: State;
}): Promise<PullResult> {
  const { realm, state } = options;
  const select = selectionOf(options);
  const ids = select === undefined ? undefined : idsOfRealmSelection(select);
  if (select !== undefined && ids === undefined) {
    return {
      fileSet: buildFileSet({ files: [], ownedFolders: [] }),
      findings: [{ kind: 'refused', message: SELECTION_REFUSED }],
    };
  }
  const selection =
    ids === undefined ? undefined : providersOfSelection(ids, realm, state);
  // the labels that a realm maps, read only when a provider of it has a password that a label could supply
  const mapped = new Map<string, ReadonlySet<string>>();
  const mappingNotices: PullResult['findings'] = [];
  const result = await readAndSplitRealmList({
    // a selection names the realms that are read, so the realm that was asked for only narrows them
    realm: selection === undefined ? realm : undefined,
    selectedRealms:
      selection === undefined ? undefined : [...selection.visits.keys()],
    // the name that the realm holds itself: one without a name of its own is a finding, and no request is sent for it
    realmNames: async () =>
      (await getRealms({ state })).map((r) => listedRealm(r) as string),
    readRealm: async (visit) => {
      const read = await readProvidersOfRealm({
        ids: selection?.visits.get(visit),
        state,
      });
      const realmFolder = realmFolderIfName(visit);
      if (realmFolder !== undefined && hasLabelledPassword(read)) {
        const { labels, notice } = await mappedSecretLabelsForPull(state);
        mapped.set(realmFolder, labels);
        if (notice) {
          mappingNotices.push({
            kind: 'notice',
            id: realmFolder,
            message: notice,
          });
        }
      }
      return read;
    },
    specOf: saml2ProvidersSpecOf,
    keepRev: true,
    keepModifiedProperties: false,
    afterOverrides: providerStep(mapped),
    partial: selection !== undefined,
    state,
  });
  const findings = [...result.findings, ...mappingNotices];
  if (selection === undefined) return { fileSet: result.fileSet, findings };
  return {
    fileSet: result.fileSet,
    findings: [
      ...findings,
      ...selection.unread.map((provider) => ({
        kind: 'unreadable' as const,
        id: idOfNamedProvider(provider.realm, provider.entityId),
        message: NOT_VISITED,
      })),
    ],
  };
}

/** One provider file of a realm, read for a merge or a push: the provider and its entity id, or why the file cannot be used. */
type ProviderFile = ListRead & {
  location: Saml2ProiderLocation;
  entityId?: string;
};

/** The text that a parsed file holds at a place, if it holds one there. */
function textAt(data: unknown, place: SecretPath): string | undefined {
  const value = place.reduce<unknown>(
    (holder, step) =>
      holder !== null && typeof holder === 'object'
        ? (holder as Record<string | number, unknown>)[step]
        : undefined,
    data
  );
  return typeof value === 'string' ? value : undefined;
}

/**
 * Refuse a provider file that holds a reference to an ESV at a secret of the provider, as it is written or as a placeholder was
 * filled. The platform substitutes no reference in a SAML provider, so such a secret cannot be written. The error names each
 * place and what to write there: the placeholder that the file has there, or the variable that a pull of the provider writes.
 * It never holds a value.
 * @param {object} parameters the file
 * @param {unknown} parameters.data the data of the file, with its placeholders filled
 * @param {unknown} parameters.raw the data of the file as it is written
 * @param {string} parameters.path the path of the file
 * @param {string} parameters.realmFolder the folder of the realm
 * @param {Saml2ProiderLocation} parameters.location where the provider lives
 * @param {string} parameters.entityId the entity id of the provider
 * @throws {FrodoError} if a secret of the provider is a reference to an ESV
 */
function assertNoEsvReferenceAtSecret({
  data,
  raw,
  path,
  realmFolder,
  location,
  entityId,
}: {
  data: unknown;
  raw: unknown;
  path: string;
  realmFolder: string;
  location: Saml2ProiderLocation;
  entityId: string;
}): void {
  const places = findEsvReferencesAtSecrets(data);
  if (places.length === 0) return;
  // The names are those of a pull, which escapes the object and names all of its secret places: the checksum of an entry of a
  // list then holds none of its secrets, the ones that are no reference included.
  const pulled = escapePlaceholders(data as object);
  const found = findPulledSecrets(pulled, {
    escaped: true,
    esvNotSubstituted: true,
  });
  const secrets = 'places' in found ? found.places : [];
  const named = namePlaces(pulled, secrets);
  const namedAt = new Map(
    'named' in named
      ? secrets.map((place, index) => [
          JSON.stringify(place),
          named.named[index],
        ])
      : []
  );
  const names = createVariableNames();
  const fixes = places.map((place) => {
    const written = textAt(raw, place);
    const name = namedAt.get(JSON.stringify(place));
    // a place that a pull cannot name for a variable (see `findPulledSecrets` and `namePlaces`) gets a general word
    const variable =
      written !== undefined && OWN_PLACEHOLDER.test(written)
        ? written
        : name
          ? `\${${secretVariableName(
              {
                type: saml2ProvidersConfigType.key,
                realm: realmFolder,
                name: `${location}-${entityId}`,
                path: name.path,
                said: name.said,
              },
              names
            )}}`
          : 'a variable';
    return `at ${describePlace(place)} write ${variable}`;
  });
  throw new FrodoError(
    `The file ${path} is not pushed: it holds a reference to an ESV (&{esv...}) at a secret of the provider, which is not substituted in a SAML provider. Write a variable there instead (${fixes.join('; ')}), and give the push the secret itself, not a reference, as the value of that name.`
  );
}

/**
 * Read one provider file and check what it names, before anything is sent for it. The id of a provider is `config.entityId` once
 * its placeholders are filled (an entity id is often a value of the environment), and the request is made for the base64url of
 * it, whatever the file is called. The filled entity id has to be one that a request can be made for: a text without `${`,
 * control characters and lone surrogates. A `config._id` that the file holds has to be the one of the entity id, unless a
 * placeholder made the entity id: the `_id` of the file is then the one of another environment, and it is not sent. A secret of
 * the provider that is a reference to an ESV refuses the file (see `assertNoEsvReferenceAtSecret`).
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} realmFolder the folder of the realm
 * @param {string} folder the folder that the file was listed in
 * @param {string} name the name of the file, as the reader gave it
 * @param {Saml2ProiderLocation} location where the provider of the folder lives
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<{ entityId: string; object: Record<string, unknown> }>} the entity id, and what is written: the `config`, with the `_id` of the entity id, and for a remote provider the `metadata`
 * @throws {FrodoError} if the file cannot be used; the message names the path and never an entity id
 */
async function providerOfFile({
  reader,
  realmFolder,
  folder,
  name,
  location,
  state,
}: {
  reader: FileSetReader;
  realmFolder: string;
  folder: string;
  name: string;
  location: Saml2ProiderLocation;
  state: State;
}): Promise<{ entityId: string; object: Record<string, unknown> }> {
  const path = `${folder}/${name}`;
  // a name that is not one name of a file would lead the reader out of the folder: the reader is never asked for it
  if (!isOneSafeSegment(name)) {
    throw new FrodoError(
      `The reader listed a file of the folder ${folder} whose name is not one name of a file: "${shownInMessage(name)}".`
    );
  }
  try {
    assertFileSetPath(path);
  } catch (error) {
    throw new FrodoError(
      `The reader listed a file of the folder ${folder} whose path is not a path inside a file set.`,
      error
    );
  }
  // the text as the reader gave it is kept, to compare the entity id before the placeholders were filled
  let text: unknown;
  const watching: FileSetReader = {
    listDirectory: (where) => reader.listDirectory(where),
    async readFile(where) {
      const content = await reader.readFile(where);
      text = content;
      return content;
    },
  };
  const data = await readFileSetJson({ reader: watching, path, state });
  if (data === undefined) {
    throw new FrodoError(`The file ${path} does not exist.`);
  }
  const raw = parseAsWritten(text as string);
  const config = isObject(data) ? ownMemberOf(data, 'config') : undefined;
  const entityId = isObject(config)
    ? ownMemberOf(config, 'entityId')
    : undefined;
  if (typeof entityId !== 'string' || entityId === '') {
    throw new FrodoError(
      `The file ${path} holds no config.entityId that is a text.`
    );
  }
  if (refusalOfListId(entityId, null)) {
    throw new FrodoError(
      `The file ${path} holds a config.entityId that is filled or written with a placeholder opener, a control character or a character that is not text.`
    );
  }
  const rawConfig = isObject(raw) ? ownMemberOf(raw, 'config') : undefined;
  // whether a placeholder made the entity id: it is another text in the file than once the placeholders are filled
  const templated =
    !isObject(rawConfig) || ownMemberOf(rawConfig, 'entityId') !== entityId;
  const id64 = encodeBase64Url(entityId);
  const held = ownMemberOf(config as object, '_id');
  if (!templated && held !== undefined && held !== id64) {
    throw new FrodoError(
      `The file ${path} holds a config._id that is not the one of its config.entityId.`
    );
  }
  const metadata = ownMemberOf(data as object, 'metadata');
  if (location === 'remote' && (typeof metadata !== 'string' || !metadata)) {
    throw new FrodoError(
      `The file ${path} holds no metadata that is a text, which a remote provider is created from.`
    );
  }
  if (metadata !== undefined && typeof metadata !== 'string') {
    throw new FrodoError(
      `The file ${path} holds a metadata that is not a text.`
    );
  }
  assertNoEsvReferenceAtSecret({
    data,
    raw,
    path,
    realmFolder,
    location,
    entityId,
  });
  return {
    entityId,
    object: {
      // the `_id` of the entity id, and no other: a `_id` of the prototype chain is not the file's
      config: { ...(config as Record<string, unknown>), _id: id64 },
      ...(location === 'remote' ? { metadata } : {}),
    },
  };
}

/**
 * Read the provider files of one realm, hosted and then remote, in the order of their paths. Only the `.json` files that lie in
 * the two folders are read; a file that cannot be used is a result of its own with its path and the error, and so is a folder
 * that cannot be listed, and the others are read. Of two files that hold one entity id, also in the two folders or when the ids
 * differ only in case, the later one is one that cannot be used, and its error names the earlier file.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} realmFolder the folder of the realm
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<ProviderFile[]>} the files
 */
async function readProviderFiles({
  reader,
  realmFolder,
  state,
}: {
  reader: FileSetReader;
  realmFolder: string;
  state: State;
}): Promise<ProviderFile[]> {
  const files: ProviderFile[] = [];
  // the entity id of each provider that was read, in lower case, and the file it was read from
  const holders = new Map<string, string>();
  for (const location of PROVIDER_LOCATIONS) {
    const folder = `realms/${realmFolder}/realm-config/saml/${location}`;
    let entries: Awaited<ReturnType<FileSetReader['listDirectory']>>;
    try {
      entries = await listFolderAsSpelled(reader, folder);
    } catch (error) {
      // the error of a reader on a remote store holds its request, with its headers (a bearer token) and its body
      files.push({
        id: folder,
        path: folder,
        location,
        error: new FrodoError(
          `Error listing the folder ${folder}`,
          withoutRequest(error)
        ),
      });
      continue;
    }
    const names = (entries ?? [])
      .filter((entry) => !entry.isDirectory && entry.name.endsWith('.json'))
      .map((entry) => entry.name)
      .sort(compareOrdinal);
    for (const name of names) {
      const path = `${folder}/${name}`;
      try {
        const { entityId, object } = await providerOfFile({
          reader,
          realmFolder,
          folder,
          name,
          location,
          state,
        });
        const earlier = holders.get(entityId.toLowerCase());
        if (earlier !== undefined) {
          files.push({
            id: path,
            path,
            location,
            entityId,
            error: new FrodoError(
              `The file ${path} holds the config.entityId of the file ${earlier}, or one that differs from it only in case: one provider is not pushed twice.`
            ),
          });
          continue;
        }
        holders.set(entityId.toLowerCase(), path);
        files.push({ id: entityId, path, location, entityId, object });
      } catch (error) {
        files.push({
          id: path,
          path,
          location,
          error: error instanceof Error ? error : new Error(String(error)),
        });
      }
    }
  }
  return files;
}

/**
 * Merge a file set back into the providers of every realm that it has a folder for: the `.json` files of the folders `hosted` and
 * `remote` of each realm are read, in the order of their paths, and nothing else is listed or read. The id of a provider is the
 * `config.entityId` that its file holds, once its placeholders are filled, never the name of the file. A file that cannot be used
 * (also one with an entity id that holds `${`, a control character or a lone surrogate once it is filled, a `config._id` of
 * another entity id where no placeholder made the entity id, a remote provider without metadata, or the entity id of an earlier
 * file) is a result of its own with its path and the error, which never holds the entity id. Pure but for
 * what the reader reads.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} realm Optional. The one realm to read; every realm that the file set has a folder for when it is left out
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<Record<string, ListRead[]>>} the files of each realm, hosted then remote, each with what is written for it: `config` and, for a remote provider, `metadata`
 * @throws {FrodoError} if the reader cannot list the folder `realms`
 */
export async function mergeSaml2ProvidersConfig({
  reader,
  realm,
  state,
}: {
  reader: FileSetReader;
  realm?: string;
  state: State;
}): Promise<Record<string, ListRead[]>> {
  const realms: [string, ListRead[]][] = [];
  for (const visit of await realmsToVisit({
    realm,
    realmNames: () => realmsOfTree(reader, 'realm-name', state),
    state,
  })) {
    const realmFolder = realmFolderIfName(visit);
    realms.push([
      visit,
      realmFolder === undefined
        ? [
            {
              id: visit,
              path: visit,
              error: new FrodoError(noFolderSentence(visit)),
            },
          ]
        : (await readProviderFiles({ reader, realmFolder, state })).map(
            ({ id, path, object, error }) => ({
              id,
              path,
              ...(object ? { object } : {}),
              ...(error ? { error } : {}),
            })
          ),
    ]);
  }
  return Object.fromEntries(realms);
}

/**
 * The data that `importSaml2Providers` takes for one provider.
 * @param {Saml2ProiderLocation} location where the provider lives
 * @param {Record<string, unknown>} object the `config` with the `_id` of the entity id, and for a remote provider the `metadata`
 * @returns {Saml2ExportInterface} the data, keyed by the `_id` of the provider
 */
function importDataOfProvider(
  location: Saml2ProiderLocation,
  object: Record<string, unknown>
): Saml2ExportInterface {
  const config = object.config as Saml2ProviderSkeleton;
  const data: Saml2ExportInterface = {
    script: {},
    saml: { hosted: {}, remote: {}, metadata: {} },
  };
  data.saml[location][config._id] = config;
  if (location === 'remote') {
    data.saml.metadata[config._id] = [object.metadata as string];
  }
  return data;
}

/**
 * The named realms in the order that a push visits them: the order of their names, or of the names of their folders.
 * @param {string[]} realms the realms
 * @param {RealmOrder} order Optional. The order
 * @returns {string[]} the realms in that order
 */
function inRealmOrder(realms: string[], order?: RealmOrder): string[] {
  const sortedBy = (name: string): string =>
    order === 'folder-name' ? (realmFolderIfName(name) ?? name) : name;
  return realms.sort((a, b) => compareOrdinal(sortedBy(a), sortedBy(b)));
}

/** Why a push that was given a selection leaves a file that cannot be used alone. */
const LEFT_ALONE =
  'the file cannot be used, and the providers that were selected are in other files of its realm, so this one is left alone';

/**
 * What a push that was given a selection makes of the files of one realm: the files of the named providers are used. A file whose
 * entity id could not be told is left alone when every named provider was found in another file; when one was not found and no
 * file is of an unknown entity id, the realm has an error for it.
 * @param {ProviderFile[]} files the files of the realm
 * @param {string[]} wanted the entity ids that were named for the realm
 * @returns {{ files: ProviderFile[]; skipped: ProviderFile[]; missing: string[] }} the files that are pushed, the ones that are left alone, and the named providers that no file holds
 */
function selectProviderFiles(
  files: ProviderFile[],
  wanted: string[]
): { files: ProviderFile[]; skipped: ProviderFile[]; missing: string[] } {
  const asked = new Set(wanted);
  const kept = files.filter(
    (file) => file.entityId === undefined || asked.has(file.entityId)
  );
  const found = new Set(kept.map((file) => file.entityId));
  const missing = wanted.filter((entityId) => !found.has(entityId));
  const unknown = kept.filter((file) => file.entityId === undefined);
  const complete = missing.length === 0;
  return {
    files: complete ? kept.filter((file) => file.entityId !== undefined) : kept,
    skipped: complete ? unknown : [],
    missing: unknown.length === 0 ? missing : [],
  };
}

/**
 * Push the SAML2 entity providers: merge the files of the folders of every realm and write each provider, one after the other, with
 * `importSaml2Providers` and without its dependencies, hosted before remote and each in the order of the entity ids. An object
 * that names an ESV is checked before it is written. The push takes no result callback: the outcomes say how it ended.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} realm Optional. The one realm to push; every realm that the file set has a folder for when it is left out
 * @param {Record<string, string[]>} select Optional. The entity ids of the providers to push, for each realm (see the facade method `pushSaml2ProvidersConfig`). It counts only when the options hold it themselves
 * @param {RealmOrder} realmOrder Optional. The order of the realms when no one realm was asked for (see the facade method `pushSaml2ProvidersConfig`). It counts only when the options hold it themselves
 * @param {State} state the state
 * @returns {Promise<PushOutcome[]>} one outcome for each file
 * @throws {FrodoError} if the reader cannot list the folder `realms`, `realmOrder` is none of the two orders, or the selection is refused
 */
export async function pushSaml2ProvidersConfig(options: {
  reader: FileSetReader;
  realm?: string;
  select?: Record<string, string[]>;
  realmOrder?: RealmOrder;
  state: State;
}): Promise<PushOutcome[]> {
  // the names that files wrote are those of this push
  resetEsvNamesWrittenInFiles(options.state);
  const { reader, realm, state } = options;
  const order = realmOrderOf(options);
  const select = selectionOf(options);
  const ids = select === undefined ? undefined : idsOfRealmSelection(select);
  if (select !== undefined && ids === undefined) {
    throw new FrodoError(`The push was refused: ${SELECTION_REFUSED}.`);
  }
  const selection =
    ids === undefined ? undefined : providersOfSelection(ids, realm, state);
  const outcomes: PushOutcome[] = [];
  const visits =
    selection === undefined
      ? await realmsToVisit({
          realm,
          realmNames: () => realmsOfTree(reader, order, state),
          state,
        })
      : inRealmOrder([...selection.visits.keys()], order);
  for (const visit of visits) {
    // a folder that is named like the key of the default realm is no realm: it would set the state to every realm
    const realmFolder =
      visit === Constants.DEFAULT_REALM_KEY
        ? undefined
        : realmFolderIfName(visit);
    if (realmFolder === undefined) {
      outcomes.push({
        id: visit,
        error: new FrodoError(noFolderSentence(visit)),
      });
      continue;
    }
    const read = await readProviderFiles({ reader, realmFolder, state });
    const { files, skipped, missing } =
      selection === undefined
        ? { files: read, skipped: [], missing: [] }
        : selectProviderFiles(read, selection.visits.get(visit));
    outcomes.push(
      ...(await inRealm({
        realm: visit,
        state,
        work: () =>
          runPerObject({
            // hosted before remote, and each in the order of the ids, which is the path of a file that cannot be used
            objects: PROVIDER_LOCATIONS.flatMap((location) =>
              files
                .filter((file) => file.location === location)
                .sort((a, b) => compareOrdinal(a.id, b.id))
            ).map((file) => ({
              id: file.object ? `${realmFolder}/${file.id}` : file.path,
              file,
            })),
            work: async ({ object: { file } }) => {
              if (file.error) throw file.error;
              try {
                const data = file.object as Record<string, unknown>;
                await assertEsvPlaceholdersInDataBeforeWrite({
                  data,
                  fromFiles: true,
                  state,
                });
                return await importSaml2Providers({
                  importData: importDataOfProvider(file.location, data),
                  options: { deps: false },
                  state,
                });
              } catch (error) {
                // the request that failed holds its headers, which hold the bearer token, and its body, which holds the provider
                throw withoutRequest(error);
              }
            },
          }),
      })),
      ...skipped.map((file) => ({ id: file.path, skipped: LEFT_ALONE })),
      ...missing.map((entityId) => ({
        id: `${realmFolder}/${entityId}`,
        error: new FrodoError(
          'No file of the realm holds the provider that was selected.'
        ),
      }))
    );
  }
  for (const { realm: named, entityId } of selection?.unread ?? []) {
    outcomes.push({
      id: idOfNamedProvider(named, entityId),
      error: new FrodoError(`The provider was not pushed: ${NOT_VISITED}.`),
    });
  }
  return outcomes;
}
