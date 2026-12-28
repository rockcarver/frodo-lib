import {
  createNewVersionOfSecret as _createNewVersionOfSecret,
  deleteSecret as _deleteSecret,
  deleteVersionOfSecret as _deleteVersionOfSecret,
  getSecret as _getSecret,
  getSecrets as _getSecrets,
  getSecretVersions as _getSecretVersions,
  getVersionOfSecret as _getVersionOfSecret,
  putSecret as _putSecret,
  setSecretDescription as _setSecretDescription,
  setStatusOfVersionOfSecret as _setStatusOfVersionOfSecret,
  SecretSkeleton,
  VersionOfSecretSkeleton,
} from '../../api/cloud/SecretsApi';
// FrodoLib is imported lazily (dynamic import inside the *External* functions
// below) instead of statically. SecretsOps is one of the modules that
// FrodoLib's factory composes itself from, so a static import here creates a
// module-evaluation cycle: FrodoLib.ts calls SecretsOps(state) while its own
// module (and therefore FrodoLib's binding in this module) is still
// initializing, which jest >= 30.5 correctly reports as "Cannot access
// 'SecretsOps' before initialization". All four call sites are inside async
// functions, so a deferred import is behavior-preserving.
import { State } from '../../shared/State';
import { decode, encode, isBase64Encoded } from '../../utils/Base64Utils';
import {
  createProgressIndicator,
  debugMessage,
  printMessage,
  stopProgressIndicator,
  updateProgressIndicator,
} from '../../utils/Console';
import { readProcessEnvironment } from '../../utils/CredentialVariables';
import {
  getMetadata,
  getResult,
  updateRemote,
} from '../../utils/ExportImportUtils';
import { shownInMessage } from '../../utils/FileSetPathUtils';
import { compareOrdinal, type FileSetReader } from '../../utils/FileSetUtils';
import { removeUserInfo } from '../../utils/SensitiveDataUtils';
import { FrodoError } from '../FrodoError';
import { decrypt, decryptMap, isEncrypted } from '../IdmCryptoOps';
import { evaluateScript } from '../IdmScriptOps';
import {
  assertEsvPlaceholdersInDataBeforeWrite,
  declareEsvIds,
  forgetEsvIndex,
  resetEsvNamesWrittenInFiles,
} from '../internal/EsvPlaceholderPrecondition';
import {
  copyOfOwnMembers,
  entriesOfList,
  isCutAnswer,
  isSelectedEntry,
  mergeList,
  ownMemberOf,
  ownPlainMember,
  refusalOfListId,
  runPerObject,
  selectionOf,
  selectionOfPull,
  selectorOrThrow,
  settleSelectionOfRealm,
  skippedOf,
  splitList,
  withoutRequest,
  type ListRead,
  type ListSpec,
} from '../internal/FileSetEngine';
import {
  ExportMetaData,
  ResultCallback,
  type ConfigTypeDescriptor,
  type ObjectSelector,
  type PullFinding,
  type PullResult,
  type PushOutcome,
} from '../OpsTypes';

export type Secret = {
  /**
   * Read all secrets
   * @returns {Promise<SecretSkeleton[]>} a promise that resolves to an array of secrets
   */
  readSecrets(): Promise<SecretSkeleton[]>;
  /**
   * Read secret
   * @param {string} secretId secret id/name
   * @returns {Promise<SecretSkeleton>} a promise that resolves to a secret
   */
  readSecret(secretId: string): Promise<SecretSkeleton>;
  /**
   * Read the value of a secret
   * @param {string} secretId secret id/name
   * @param {string} target Host URL of target environment to encrypt secret value for
   * @param {boolean} decrypt retrieve secret value in the clear (default: false)
   * @returns {Promise<string>} a promise that resolves to the value of the secret
   */
  readSecretValue(
    secretId: string,
    target?: string,
    decrypt?: boolean
  ): Promise<any>;
  /**
   * Read the values of an array of secrets
   * @param {string} secretIds secret id/name
   * @param {string} target Host URL of target environment to encrypt secret values for
   * @param {boolean} decrypt retrieve secret values in the clear (default: false)
   * @returns {Promise<{ [key: string]: string }>} a promise that resolves to a map of secret ids and values
   */
  readSecretValues(
    secretIds: string[],
    target?: string,
    decrypt?: boolean
  ): Promise<{ [key: string]: string }>;
  /**
   * Export secret. The response can be saved to file as is.
   * @param {string} secretId secret id/name
   * @param {boolean} includeActiveValue include active value of secret (default: false)
   * @param {string} target Host URL of target environment to encrypt secret value for
   * @returns {Promise<SecretsExportInterface>} Promise resolving to a SecretsExportInterface object.
   */
  exportSecret(
    secretId: string,
    includeActiveValue?: boolean,
    target?: string
  ): Promise<SecretsExportInterface>;
  /**
   * Export all secrets
   * @param {boolean} includeActiveValues include active values of secrets (default: false)
   * @param {string} target Host URL of target environment to encrypt secret values for
   * @returns {Promise<SecretsExportInterface>} Promise resolving to an SecretsExportInterface object.
   */
  exportSecrets(
    includeActiveValues?: boolean,
    target?: string
  ): Promise<SecretsExportInterface>;
  /**
   * Import secret by id
   * @param {string} secretId secret id/name
   * @param {SecretsExportInterface} importData import data
   * @param {boolean} includeActiveValue include active value of secret (default: false)
   * @param {string} source Host URL of source environment where the secret was exported from
   * @returns {Promise<SecretSkeleton | null>} imported secret object, or null if no update was made
   */
  importSecret(
    secretId: string,
    importData: SecretsExportInterface,
    includeActiveValue?: boolean,
    source?: string
  ): Promise<SecretSkeleton | null>;
  /**
   * Import secrets
   * @param {SecretsExportInterface} importData import data
   * @param {boolean} includeActiveValues include active values of secrets (default: false)
   * @param {string} source Host URL of source environment where the secrets were exported from
   * @param {ResultCallback<SecretSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every secret is passed to it once, as it happens: a secret that was imported as the secret (a secret that needed no update as it is in the import data, without its value), a secret that could not be imported as an error that names the secret and carries the cause. Such a secret is not part of the result and does not stop the others, and the function does not throw for it. Without it, the failures are collected and thrown as one error after every secret was tried. Failing to resolve the values of the secrets (for example a value that cannot be decrypted) always throws, before any secret is imported.
   * @returns {Promise<SecretSkeleton[]>} array of imported secret objects
   */
  importSecrets(
    importData: SecretsExportInterface,
    includeActiveValues?: boolean,
    source?: string,
    resultCallback?: ResultCallback<SecretSkeleton>
  ): Promise<SecretSkeleton[]>;
  /**
   * Create secret
   * @param {string} secretId secret id/name
   * @param {string} value secret value
   * @param {string} description secret description
   * @param {string} encoding secret encoding (only `generic` is supported)
   * @param {boolean} useInPlaceholders flag indicating if the secret can be used in placeholders
   * @returns {Promise<SecretSkeleton>} a promise that resolves to a secret
   */
  createSecret(
    secretId: string,
    value: string,
    description: string,
    encoding?: string,
    useInPlaceholders?: boolean
  ): Promise<SecretSkeleton>;
  /**
   * Update secret description
   * @param {string} secretId secret id/name
   * @param {string} description secret description
   * @returns {Promise<SecretSkeleton | null>} a promise that resolves to the updated secret object if a change was made, otherwise returns null
   */
  updateSecretDescription(
    secretId: string,
    description: string
  ): Promise<SecretSkeleton | null>;
  /**
   * Delete secret
   * @param {string} secretId secret id/name
   * @returns {Promise<SecretSkeleton>} a promise that resolves to a secret object
   * @throws {FrodoError} If the secret id leaves the route of the request. The request path guard of the library refuses it, and nothing is sent.
   */
  deleteSecret(secretId: string): Promise<SecretSkeleton>;
  /**
   * Read versions of secret
   * @param {string} secretId secret id/name
   * @returns {Promise<VersionOfSecretSkeleton[]>} a promise that resolves to an array of secret versions
   */
  readVersionsOfSecret(secretId: string): Promise<VersionOfSecretSkeleton[]>;
  /**
   * Create version of secret
   * @param {string} secretId secret id/name
   * @param {string} value secret value
   * @returns {Promise<VersionOfSecretSkeleton>} a promise that resolves to a version object
   */
  createVersionOfSecret(
    secretId: string,
    value: string
  ): Promise<VersionOfSecretSkeleton>;
  /**
   * Update secret
   * @param {string} secretId secret id/name
   * @param {string} description optional secret description; if provided, attempts to update the secret description
   * @param {string} value optional secret value; if provided, attempts to create a new version of the secret
   * @returns {Promise<SecretSkeleton | null>} imported secret object, or null if no update was made
   */
  updateSecret(
    secretId: string,
    description?: string,
    value?: string
  ): Promise<SecretSkeleton | null>;
  /**
   * Read version of secret
   * @param {string} secretId secret id/name
   * @param {string} version secret version
   * @returns {Promise<VersionOfSecretSkeleton>} a promise that resolves to a version object
   */
  readVersionOfSecret(
    secretId: string,
    version: string
  ): Promise<VersionOfSecretSkeleton>;
  /**
   * Enable a version of a secret
   * @param {string} secretId secret id/name
   * @param {string} version secret version
   * @returns {Promise<VersionOfSecretSkeleton>} a promise that resolves to a status object
   */
  enableVersionOfSecret(
    secretId: string,
    version: string
  ): Promise<VersionOfSecretSkeleton>;
  /**
   * Disable a version of a secret
   * @param {string} secretId secret id/name
   * @param {string} version secret version
   * @returns {Promise<VersionOfSecretSkeleton>} a promise that resolves to a status object
   */
  disableVersionOfSecret(
    secretId: string,
    version: string
  ): Promise<VersionOfSecretSkeleton>;
  /**
   * Delete version of secret
   * @param {string} secretId secret id/name
   * @param {string} version secret version
   * @returns {Promise<VersionOfSecretSkeleton>} a promise that resolves to a version object
   * @throws {FrodoError} If the secret id or the version leaves the route of the request. The request path guard of the library refuses it, and nothing is sent.
   */
  deleteVersionOfSecret(
    secretId: string,
    version: string
  ): Promise<VersionOfSecretSkeleton>;
  /**
   * Find the versions of a secret that pruneVersionsOfSecret would delete, without deleting anything
   * @param {string} secretId secret id/name
   * @param {boolean} keepLoaded true to keep the currently loaded secret versions regardless of if they are active or not. Default: false
   * @param {boolean} keepDeactivated true to keep the deactivated versions and only prune the active versions that aren't the latest version. Default: false
   * @returns {Promise<VersionOfSecretSkeleton[]>} a promise that resolves to the version objects that would be pruned
   */
  findVersionsToPrune(
    secretId: string,
    keepLoaded?: boolean,
    keepDeactivated?: boolean
  ): Promise<VersionOfSecretSkeleton[]>;
  /**
   * Prune versions of secret that are not the latest secret version
   * @param {string} secretId secret id/name
   * @param {boolean} keepLoaded true to keep the currently loaded secret versions regardless of if they are active or not. Default: false
   * @param {boolean} keepDeactivated true to keep the deactivated versions and only prune the active versions that aren't the latest version. Default: false
   * @param {ResultCallback<VersionOfSecretSkeleton>} resultCallback Optional callback to process individual results
   * @returns {Promise<VersionOfSecretSkeleton[]>} a promise that reolves to the pruned version objects
   * @throws {FrodoError} If the secret id leaves the route of the request. The request path guard of the library refuses it, and nothing is sent. A version that the tenant lists with a number that leaves the route of the request is not deleted and counts as one that failed.
   */
  pruneVersionsOfSecret(
    secretId: string,
    keepLoaded?: boolean,
    keepDeactivated?: boolean,
    resultCallback?: ResultCallback<VersionOfSecretSkeleton>
  ): Promise<VersionOfSecretSkeleton[]>;
  /**
   * Pull the ESV secrets as a file set: one JSON file for each secret, `esvs/secrets/<id>.json`, with `_id`, `description`, `encoding` and `useInPlaceholders` as the tenant has them and `versions`, each with `version`, `status` and `valueBase64`. A file never holds a value, not even an encrypted one: every `valueBase64` is a placeholder, `${ESV_<ID>_<n>}` (the id in capital letters with each `-` written as `_`, and the number of the version), which a push fills from the value that the caller supplies for that name. The versions that are destroyed are left out; the others are numbered from the oldest (`1`) to the newest, and the version that the tenant has active comes last, so that a push writes it last. When the tenant names none of them as active, the newest one that is not disabled comes last and the secret has a `notice` finding. With `activeOnly`, a file has one `valueBase64`, `${ESV_<ID>}`, and no versions. A `${` in a description is escaped, so that a push reads it as text, the keys are in order, and the text ends with a newline. The pull sends one request, the list of the secrets that `readSecrets` reads, and one for the versions of each secret (none with `activeOnly`); it never reads a value. A secret that cannot be written is a finding and not an error, so that one bad secret does not stop the others: an entry that is not an object that holds an id that is a text (`unreadable`), an id that is not one name that a request path can hold (`refused`), a member of the wrong type, a placeholder that is not made of capital letters, digits and underscores, or a secret that has no version that can be written (`refused`), two ids that make one placeholder, or one id twice (`collision`), and a secret whose versions cannot be read (`unreadable`). A list that the tenant cuts, one that says that more results remain or carries a paged results cookie, is one `unreadable` finding. The file set owns the folder `esvs/secrets`, unless a finding says that a secret of the tenant is not in it or the list is cut (a caller that cleans an owned folder would remove its file). An answer that holds no list of secrets is an error and never an empty file set. Nothing is written: the caller writes the file set where it wants it. Given a selection (`{ id }`), only that secret is read further and put into the file set, the set owns no folder, and a secret that the list does not hold is a finding; a selection that is refused is one `refused` finding and sends no request.
   * @param {ObjectSelector} select Optional. The secret to put into the file set, as `{ id }`; every secret when it is left out
   * @param {boolean} activeOnly Optional. True to give one `valueBase64` for each secret and no versions, with no request for the versions. Default: false
   * @returns {Promise<PullResult>} the file set, and the findings: what the tenant holds that is not in it, and what the caller should be told
   * @throws {FrodoError} if the list of the secrets cannot be read, or the answer of the tenant holds no list; the error never holds the request that failed
   */
  pullSecretsConfig(
    select?: ObjectSelector,
    activeOnly?: boolean
  ): Promise<PullResult>;
  /**
   * Push the ESV secrets from a file set: read the `.json` files of the folder `esvs/secrets` through the reader, in the order of their paths, fill their placeholders (`${NAME}`) with the values that the state holds (and, when the switch of the state for it is on, with the variables of the process), and write each secret, one after the other in the order of the ids. A value is the `valueBase64` of the file after the fill, as text, and is encoded on its way out as the encoding of the secret needs it: for `generic` it is written as base64, and for `pem`, `base64hmac` and `base64aes` a value that is encoded already is kept. The id of a secret is the `_id` that its file holds once its placeholders are filled (a placeholder can make it), never the name of the file. The list of the secrets is read once, when there is a file to write: a secret that the tenant does not hold is created with the first version of its file, and with its `description`, `encoding` and `useInPlaceholders`, and each further version is written as a new version, as is each version of a secret that the tenant holds, in the order of the numbers, so that the last one is the active version afterwards. A secret is created with `createSecret` and every other version is written with `createVersionOfSecret`. When a write fails after another version of the same secret was written, what was written stays: a version of the file that is not its last one, which can be one that the tenant had disabled when the file was pulled, can be the active version until a push succeeds; the error of the outcome says that the secret was partly written, `created` and `versions` say what was written, and pushing again writes every version and ends with the last one. A request that got no answer may have been carried out all the same. The `status` of a version is not sent (a disabled version is written as a new enabled one), and the description, the encoding and the flags of a secret that the tenant holds are not changed. The tenant makes no new version for a value that equals the newest one, so a second push of a file with one version changes nothing, while a file with several versions writes each of them again. A push never deletes a secret, and deletes versions only with `prune`: before anything is written for a secret that the tenant holds, its old versions are deleted for good with `deleteVersionOfSecret`, those that `pruneVersionsOfSecret` with `keepLoaded` true and `keepDeactivated` true deletes: every version but the active one, the loaded one (also when it is not the active one), the disabled ones and those destroyed already (`findSecretsConfigVersionsToPrune` lists them beforehand). The versions are read with the checks of a pull, and nothing is deleted or written for a secret whose versions cannot be read, whose read (`readSecret`) names no active version that is a text and one of the versions that are not destroyed, or whose answers do not say which version is loaded. The read says it with a `loadedVersion` that is the number of one of the versions, or with an empty `loadedVersion` and `loaded` false, as for a secret that is not loaded. A `loadedVersion` that is left out, `null`, or empty without `loaded` false needs the entry of a version to say `loaded` true, and a `loadedVersion` of any other shape always deletes nothing. A delete that fails is the error of that secret, nothing is written for it, and its outcome says which versions were deleted. A file that cannot be used (it is not JSON once its placeholders are filled, a placeholder has no value, the `_id` is no id, is the id of another file, or makes a placeholder that is not made of capital letters, digits and underscores or that the `_id` of another file makes too, it holds no `_id` of its own, a `description` or an `encoding` that is not a text, a `useInPlaceholders` that is not true or false, or no version with a value: neither `valueBase64` nor `versions`, an empty `valueBase64`, or a version without a number of its own or without a value) is the error of its own outcome, nothing is sent for it, and the other secrets are written. Before a secret is created, its description is read for the ESV placeholders that it names (`&{esv.<name>}` with no default): one that names an ESV that the tenant does not hold is the error of its outcome, and no request writes it; the state option that allows unresolved ESV placeholders lifts the refusal. A value is never read for them, and every usable file of the push counts as held for that check. A list of secrets that is cut does not say whether a secret that it does not hold exists, so that secret is not written and is the error of its outcome. A secret that the tenant does not hold is not created either when another secret of the tenant has its placeholder, as a pull gives a file for one of the two only. A failed write keeps a copy of its error without the request and without what the tenant answered to it: the bearer token and the value are not in it. A folder that does not exist is nothing to push: the result is empty. The push takes no result callback: the outcomes say what was done for each secret. Given a selection (`{ id }`), only the file that holds that `_id` is used, whatever it is called: the files of the other secrets are read only for their `_id` and its placeholder, nothing is asked of the tenant or written for them, and a file that cannot be used is left alone (`skipped`) when the selected secret is in another file. When no file holds it and none failed, the push gives one outcome with an error.
   * @param {FileSetReader} reader the reader of the file set
   * @param {ObjectSelector} select Optional. The secret to push, as `{ id }`; every secret when it is left out
   * @param {boolean} prune Optional. True to delete the old versions of each secret that the tenant holds before its versions are written. Default: false
   * @returns {Promise<SecretsPushOutcome[]>} one outcome for each file, in the order of the ids: the id of the secret, or the path of the file when it could not be used, what was done for the secret, and the error
   * @throws {FrodoError} if the selection is refused, the reader cannot list the folder, or the list of the secrets cannot be read or holds no list; nothing is written then, and the error never holds the request that failed
   */
  pushSecretsConfig(
    reader: FileSetReader,
    select?: ObjectSelector,
    prune?: boolean
  ): Promise<SecretsPushOutcome[]>;
  /**
   * Find the versions that `pushSecretsConfig` with `prune` would delete, without deleting or writing anything: read the files of the folder `esvs/secrets` as the push reads them (with their placeholders filled, so that a file the push cannot use is not one of the plan), read the list of the secrets once, and then, for each file of a secret that the tenant holds, the secret (`readSecret`) and its versions (`readVersionsOfSecret`). The versions are those that the push would delete: every version but the active one, the loaded one, the disabled ones and those destroyed already, each with its number, `status` and `loaded` only. A file that cannot be used, a secret whose versions cannot be read with the checks of a pull, a secret whose read names no active version that is one of them, and a secret whose answers do not say which version is loaded (as for `pushSecretsConfig`), is the error of its outcome, has nothing in the plan and does not stop the others.
   * @param {FileSetReader} reader the reader of the file set
   * @param {ObjectSelector} select Optional. The secret to look at, as `{ id }`; every secret when it is left out
   * @returns {Promise<SecretsPrunePlan>} what the prune keeps, the versions that it would delete for each secret, and one outcome for each file
   * @throws {FrodoError} if the selection is refused, the reader cannot list the folder, or the list of the secrets cannot be read or holds no list
   */
  findSecretsConfigVersionsToPrune(
    reader: FileSetReader,
    select?: ObjectSelector
  ): Promise<SecretsPrunePlan>;
};

export default (state: State): Secret => {
  return {
    async readSecrets() {
      return readSecrets({ state });
    },
    async readSecret(secretId: string) {
      return readSecret({ secretId, state });
    },
    async readSecretValue(
      secretId: string,
      target: string = null,
      decrypt: boolean = false
    ): Promise<any> {
      return readSecretValue({ secretId, target, decrypt, state });
    },
    async readSecretValues(
      secretIds: string[],
      target: string = null,
      decrypt: boolean = false
    ): Promise<{ [key: string]: string }> {
      return readSecretValues({ secretIds, target, decrypt, state });
    },
    async exportSecret(
      secretId: string,
      includeActiveValue: boolean = false,
      target: string = null
    ): Promise<SecretsExportInterface> {
      return exportSecret({
        secretId,
        options: { includeActiveValues: includeActiveValue, target },
        state,
      });
    },
    async exportSecrets(
      includeActiveValues: boolean = false,
      target: string = null
    ): Promise<SecretsExportInterface> {
      return exportSecrets({ options: { includeActiveValues, target }, state });
    },
    async importSecret(
      secretId: string,
      importData: SecretsExportInterface,
      includeActiveValue: boolean = false,
      source: string = null
    ): Promise<SecretSkeleton | null> {
      return importSecret({
        secretId,
        importData,
        options: { includeActiveValues: includeActiveValue, source },
        state,
      });
    },
    async importSecrets(
      importData: SecretsExportInterface,
      includeActiveValues: boolean = false,
      source: string = null,
      resultCallback: ResultCallback<SecretSkeleton> = void 0
    ): Promise<SecretSkeleton[]> {
      return importSecrets({
        importData,
        options: { includeActiveValues, source },
        resultCallback,
        state,
      });
    },
    async createSecret(
      secretId: string,
      value: string,
      description: string,
      encoding = 'generic',
      useInPlaceholders = true
    ) {
      return createSecret({
        secretId,
        value,
        description,
        encoding,
        useInPlaceholders,
        state,
      });
    },
    async updateSecretDescription(
      secretId: string,
      description: string
    ): Promise<SecretSkeleton | null> {
      return updateSecretDescription({ secretId, description, state });
    },
    async deleteSecret(secretId: string) {
      try {
        return await _deleteSecret({ secretId, state });
      } finally {
        // the ESVs of the tenant changed (or may have): the list that the script check kept is not true any more. This function
        // calls the api directly and does not go through `deleteSecret` of this module, so it clears the list itself
        forgetEsvIndex(state);
      }
    },
    async readVersionsOfSecret(secretId: string) {
      return _getSecretVersions({ secretId, state });
    },
    async createVersionOfSecret(secretId: string, value: string) {
      return createVersionOfSecret({ secretId, value, state });
    },
    async updateSecret(
      secretId: string,
      description?: string,
      value?: string
    ): Promise<SecretSkeleton | null> {
      return updateSecret({
        secretId,
        description,
        value,
        state,
      });
    },
    async readVersionOfSecret(secretId: string, version: string) {
      return _getVersionOfSecret({ secretId, version, state });
    },
    async enableVersionOfSecret(secretId: string, version: string) {
      return enableVersionOfSecret({
        secretId,
        version,
        state,
      });
    },
    async disableVersionOfSecret(secretId: string, version: string) {
      return disableVersionOfSecret({
        secretId,
        version,
        state,
      });
    },
    async deleteVersionOfSecret(secretId: string, version: string) {
      return _deleteVersionOfSecret({ secretId, version, state });
    },
    async findVersionsToPrune(
      secretId: string,
      keepLoaded: boolean = false,
      keepDeactivated: boolean = false
    ): Promise<VersionOfSecretSkeleton[]> {
      return findVersionsToPrune({
        secretId,
        keepLoaded,
        keepDeactivated,
        state,
      });
    },
    async pruneVersionsOfSecret(
      secretId: string,
      keepLoaded: boolean = false,
      keepDeactivated: boolean = false,
      resultCallback: ResultCallback<VersionOfSecretSkeleton> = void 0
    ): Promise<VersionOfSecretSkeleton[]> {
      return pruneVersionsOfSecret({
        secretId,
        keepLoaded,
        keepDeactivated,
        resultCallback,
        state,
      });
    },
    async pullSecretsConfig(
      select: ObjectSelector = undefined,
      activeOnly: boolean = false
    ): Promise<PullResult> {
      return pullSecretsConfig({ select, activeOnly, state });
    },
    async pushSecretsConfig(
      reader: FileSetReader,
      select: ObjectSelector = undefined,
      prune: boolean = false
    ): Promise<SecretsPushOutcome[]> {
      return pushSecretsConfig({ reader, select, prune, state });
    },
    async findSecretsConfigVersionsToPrune(
      reader: FileSetReader,
      select: ObjectSelector = undefined
    ): Promise<SecretsPrunePlan> {
      return findSecretsConfigVersionsToPrune({ reader, select, state });
    },
  };
};

export interface SecretsExportInterface {
  meta?: ExportMetaData;
  secret: Record<string, SecretSkeleton>;
}

/**
 * Secrets import options
 */
export interface SecretImportOptions {
  /**
   * Import active values of secret
   */
  includeActiveValues: boolean;
  /**
   * Host URL of source environment to decrypt secret values from
   */
  source?: string;
}

/**
 * Secrets export options
 */
export interface SecretExportOptions {
  /**
   * Export active values of secret
   */
  includeActiveValues: boolean;
  /**
   * Host URL of target environment to encrypt secret values for
   */
  target?: string;
}

function getEncodedValue(
  value: string,
  encoding: string,
  state: State
): string {
  let finalValue: string;
  debugMessage({ message: `SecretsOps.getEncodedValue: start`, state });
  if (encoding === 'pem') {
    if (isBase64Encoded(value)) {
      finalValue = value; // this means the PEM is already b64 encoded
    } else {
      finalValue = encode(value); // the PEM is unencoded, we need to encode
    }
  } else if (encoding === 'base64hmac') {
    if (isBase64Encoded(decode(value))) {
      finalValue = value; // the value is already doubly b64 encoded key
    } else {
      finalValue = encode(value); // value is b64 encoded key, need to encode before creating secret
    }
  } else if (encoding === 'base64aes') {
    if (isBase64Encoded(decode(value))) {
      finalValue = value; // the value is already doubly b64 encoded key
    } else {
      finalValue = encode(value); // value is b64 encoded key, need to encode before creating secret
    }
  } else {
    finalValue = encode(value);
  }
  debugMessage({ message: `SecretsOps.getEncodedValue: end`, state });
  return finalValue;
}

export function createSecretsExportTemplate({
  state,
}: {
  state: State;
}): SecretsExportInterface {
  return {
    meta: getMetadata({ state }),
    secret: {},
  } as SecretsExportInterface;
}

function warnSkippedActiveValueExport({
  secretId,
  state,
}: {
  secretId: string;
  state: State;
}) {
  printMessage({
    message: `Warning: Secret '${secretId}' has 'Use in Placeholders' disabled, skipping active value export.`,
    type: 'warn',
    state,
  });
}

export async function exportSecret({
  secretId,
  options = { includeActiveValues: false, target: null },
  state,
}: {
  secretId: string;
  options?: SecretExportOptions;
  state: State;
}): Promise<SecretsExportInterface> {
  try {
    debugMessage({ message: `SecretsOps.exportSecret: start`, state });
    const { includeActiveValues, target } = options;
    const exportData = createSecretsExportTemplate({ state });
    const secret = await readSecret({ secretId, state });
    if (includeActiveValues) {
      if (secret.useInPlaceholders) {
        secret.activeValue = await readSecretValue({
          secretId: secret._id,
          target,
          state,
        });
      } else {
        warnSkippedActiveValueExport({ secretId: secret._id, state });
      }
    }
    exportData.secret[secret._id] = secret;
    debugMessage({ message: `SecretsOps.exportSecret: end`, state });
    return exportData;
  } catch (error) {
    throw new FrodoError(`Error exporting secret ${secretId}`, error);
  }
}

export async function exportSecrets({
  options = { includeActiveValues: false, target: null },
  state,
}: {
  options?: SecretExportOptions;
  state: State;
}): Promise<SecretsExportInterface> {
  let indicatorId: string;
  try {
    debugMessage({ message: `SecretsOps.exportSecrets: start`, state });
    const { includeActiveValues, target } = options;
    const exportData = createSecretsExportTemplate({ state });
    const secrets = await readSecrets({ state });
    indicatorId = createProgressIndicator({
      total: secrets.length,
      message: 'Exporting secrets...',
      state,
    });
    if (includeActiveValues) {
      const mapOfSecrets = await readSecretValues({
        secretIds: secrets.map((s) => s._id),
        target,
        state,
      });
      for (const secret of secrets) {
        updateProgressIndicator({
          id: indicatorId,
          message: `Exporting secret ${secret._id}`,
          state,
        });
        if (secret.useInPlaceholders) {
          secret.activeValue = mapOfSecrets[secret._id];
        } else {
          warnSkippedActiveValueExport({ secretId: secret._id, state });
        }
        exportData.secret[secret._id] = secret;
      }
    } else {
      for (const secret of secrets) {
        updateProgressIndicator({
          id: indicatorId,
          message: `Exporting secret ${secret._id}`,
          state,
        });
        exportData.secret[secret._id] = secret;
      }
    }
    stopProgressIndicator({
      id: indicatorId,
      message: `Exported ${secrets.length} secrets.`,
      state,
    });
    debugMessage({ message: `SecretsOps.exportSecrets: end`, state });
    return exportData;
  } catch (error) {
    stopProgressIndicator({
      id: indicatorId,
      message: `Error exporting secrets`,
      status: 'fail',
      state,
    });
    throw new FrodoError(`Error exporting secrets`, error);
  }
}

async function decryptExternalValue({
  source,
  value,
  state,
}: {
  source: string;
  value: any;
  state: State;
}): Promise<any> {
  debugMessage({
    message: `SecretsOps.decryptExternalValue: start [source=${source}]`,
    state,
  });
  const external = (await import('../../lib/FrodoLib')).default({
    host: source,
  });
  external.state.setDebug(state.getDebug());
  external.state.setVerbose(state.getVerbose());
  external.state.setCurlirize(state.getCurlirize());
  external.state.setCurlirizeSecrets(state.getCurlirizeSecrets());
  external.state.setAllowInsecureConnection(state.getAllowInsecureConnection());
  external.state.setUseTokenCache(false);
  try {
    await external.login.getTokens(false, false);
    const decryptedValue = await external.idm.crypto.decrypt(value);
    debugMessage({ message: `SecretsOps.decryptExternalValue: end`, state });
    return decryptedValue;
  } catch (error) {
    throw new FrodoError(
      `Error connecting to source encryption environment ${removeUserInfo(external.state.getHost())}`,
      error
    );
  }
}

async function decryptExternalMap({
  source,
  map,
  state,
}: {
  source: string;
  map: { [key: string]: any };
  state: State;
}): Promise<any> {
  debugMessage({
    message: `SecretsOps.decryptExternalMap: start [source=${source}]`,
    state,
  });
  const external = (await import('../../lib/FrodoLib')).default({
    host: source,
    debug: true,
  });
  external.state.setDebug(state.getDebug());
  external.state.setVerbose(state.getVerbose());
  external.state.setCurlirize(state.getCurlirize());
  external.state.setCurlirizeSecrets(state.getCurlirizeSecrets());
  external.state.setAllowInsecureConnection(state.getAllowInsecureConnection());
  external.state.setUseTokenCache(false);
  await external.login.getTokens(false, false);
  const decryptedMap = await external.idm.crypto.decryptMap(map);
  debugMessage({ message: `SecretsOps.decryptExternalMap: end`, state });
  return decryptedMap;
}

async function encryptExternalValue({
  target,
  value,
  state,
}: {
  target: string;
  value: any;
  state: State;
}): Promise<any> {
  debugMessage({
    message: `SecretsOps.encryptExternalValue: start [target=${target}]`,
    state,
  });
  const external = (await import('../../lib/FrodoLib')).default({
    host: target,
    debug: true,
  });
  external.state.setDebug(state.getDebug());
  external.state.setVerbose(state.getVerbose());
  external.state.setCurlirize(state.getCurlirize());
  external.state.setCurlirizeSecrets(state.getCurlirizeSecrets());
  external.state.setAllowInsecureConnection(state.getAllowInsecureConnection());
  external.state.setUseTokenCache(false);
  try {
    await external.login.getTokens(false, false);
    const encryptedValue = await external.idm.crypto.encrypt(value);
    debugMessage({ message: `SecretsOps.encryptExternalValue: end`, state });
    return encryptedValue;
  } catch (error) {
    throw new FrodoError(
      `Error connecting to target encryption environment ${removeUserInfo(external.state.getHost())}`,
      error
    );
  }
}

async function encryptExternalMap({
  target,
  map,
  state,
}: {
  target: string;
  map: { [key: string]: any };
  state: State;
}): Promise<{ [key: string]: any }> {
  debugMessage({
    message: `SecretsOps.encryptExternalMap: start [target=${target}]`,
    state,
  });
  const external = (await import('../../lib/FrodoLib')).default({
    host: target,
    debug: true,
  });
  external.state.setDebug(state.getDebug());
  external.state.setVerbose(state.getVerbose());
  external.state.setCurlirize(state.getCurlirize());
  external.state.setCurlirizeSecrets(state.getCurlirizeSecrets());
  external.state.setAllowInsecureConnection(state.getAllowInsecureConnection());
  external.state.setUseTokenCache(false);
  await external.login.getTokens(false, false);
  const encryptedMap = await external.idm.crypto.encryptMap(map);
  debugMessage({ message: `SecretsOps.encryptExternalMap: end`, state });
  return encryptedMap;
}

export async function readSecretValue({
  secretId,
  decrypt = false,
  target = null,
  state,
}: {
  secretId: string;
  decrypt?: boolean;
  target?: string;
  state: State;
}): Promise<any> {
  debugMessage({ message: `SecretsOps.readSecretValue: start`, state });
  const name = secretId.replaceAll('-', '.');
  let script = 'var value = identityServer.getProperty(name);\n';
  script += 'if (!decrypt && !target) {\n';
  script +=
    '  value = openidm.encrypt(value, null, "idm.password.encryption");\n';
  script += '}\n';
  script += 'value\n';
  const globals = {
    name,
    decrypt,
    target,
  };
  let secretValue = await evaluateScript({
    script,
    globals,
    state,
  });
  if (target) {
    secretValue = await encryptExternalValue({
      target,
      value: secretValue,
      state,
    });
  }
  debugMessage({ message: `SecretsOps.readSecretValue: end`, state });
  return secretValue;
}

export async function readSecretValues({
  secretIds,
  decrypt = false,
  target = null,
  state,
}: {
  secretIds: string[];
  decrypt?: boolean;
  target?: string;
  state: State;
}): Promise<{ [key: string]: string }> {
  debugMessage({
    message: `SecretsOps.readSecretValues: start [decrypt=${decrypt}, target='${target}']`,
    state,
  });
  let script = 'var secrets = {}\n';
  script += 'for (var i = 0; i < secretIds.length; i++) {\n';
  script +=
    '  var secretValue = identityServer.getProperty(secretIds[i].split("-").join("."));\n';
  script += '  if (secretValue) {\n';
  script += '    if (decrypt || target) {\n';
  script += '      secrets[secretIds[i]] = secretValue;\n';
  script += '    } else {\n';
  script +=
    '      secrets[secretIds[i]] = openidm.encrypt(secretValue, null, "idm.password.encryption");\n';
  script += '    }\n';
  script += '  }\n';
  script += '}\n';
  script += 'JSON.stringify(secrets);';
  const globals = {
    secretIds,
    decrypt,
    target,
  };
  const scriptResponse = await evaluateScript({
    script,
    globals,
    state,
  });
  let secretValues = JSON.parse(scriptResponse);
  if (target) {
    secretValues = await encryptExternalMap({
      target,
      map: secretValues,
      state,
    });
  }
  debugMessage({ message: `SecretsOps.readSecretValues: end`, state });
  return secretValues;
}

async function resolveSecretValue({
  secretData,
  includeActiveValues = false,
  source,
  state,
}: {
  secretData: SecretSkeleton;
  includeActiveValues: boolean;
  source: string;
  state: State;
}): Promise<any> {
  debugMessage({
    message: `SecretsOps.resolveSecretValue: start [values=${includeActiveValues}, source=${source}]`,
    state,
  });
  let secretValue = 'placeholder secret value';
  try {
    if (includeActiveValues) {
      const secretEnvName = '' + secretData._id.replaceAll('-', '_');
      const fromEnvironment = readProcessEnvironment(secretEnvName);
      if (fromEnvironment) {
        state.noteNameTakenFromProcessEnvironment?.(secretEnvName);
        secretValue = fromEnvironment;
      } else if (isEncrypted(secretData.activeValue)) {
        if (source) {
          secretValue = await decryptExternalValue({
            source,
            value: secretData.activeValue,
            state,
          });
        } else {
          secretValue = await decrypt({ value: secretData.activeValue, state });
        }
      } else {
        secretValue = secretData.activeValue;
      }
    }
  } catch (error) {
    throw new FrodoError(
      `Unable to resolve value for secret ${secretData._id}`,
      error
    );
  }
  debugMessage({ message: `SecretsOps.resolveSecretValue: end`, state });
  return secretValue;
}

async function resolveSecretValues({
  secrets,
  includeActiveValues = false,
  source,
  state,
}: {
  secrets: SecretSkeleton[];
  includeActiveValues: boolean;
  source: string;
  state: State;
}): Promise<{ [key: string]: any }> {
  debugMessage({ message: `SecretsOps.resolveSecretValues: start`, state });
  // final result map containing all resolved values
  const resolvedSecretValues: { [key: string]: any } = {};
  try {
    // working map of encrypted values that need decryption
    const mapOfEncryptedValues: { [key: string]: any } = {};
    // working map of decrypted values
    let mapOfDecryptedValues: { [key: string]: any } = {};
    if (includeActiveValues) {
      for (const secret of secrets) {
        let secretValue = 'placeholder secret value';
        const secretEnvName = '' + secret._id.replaceAll('-', '_');
        const fromEnvironment = readProcessEnvironment(secretEnvName);
        if (fromEnvironment) {
          state.noteNameTakenFromProcessEnvironment?.(secretEnvName);
          secretValue = fromEnvironment;
        } else if (secret.activeValue) {
          secretValue = secret.activeValue;
        }
        if (isEncrypted(secretValue)) {
          mapOfEncryptedValues[secret._id] = secretValue;
        }
        resolvedSecretValues[secret._id] = secretValue;
      }
    }
    // only decrypt if there is at least one encrypted value
    if (Object.keys(mapOfEncryptedValues).length > 0) {
      if (source) {
        mapOfDecryptedValues = await decryptExternalMap({
          source,
          map: mapOfEncryptedValues,
          state,
        });
      } else {
        mapOfDecryptedValues = await decryptMap({
          map: mapOfEncryptedValues,
          state,
        });
      }
    }
    // update the resolved values with the decrypted values
    for (const decryptedId of Object.keys(mapOfDecryptedValues)) {
      resolvedSecretValues[decryptedId] = mapOfDecryptedValues[decryptedId];
    }
  } catch (error) {
    throw new FrodoError(
      `Unable to resolve values for secrets ${secrets.map((s) => s._id).join(', ')}`,
      error
    );
  }
  debugMessage({ message: `SecretsOps.resolveSecretValues: end`, state });
  return resolvedSecretValues;
}

/**
 * Import secret by id
 * @param {string} secretId secret id/name
 * @param {SecretsExportInterface} importData import data
 * @param {SecretImportOptions} options import options
 * @returns {Promise<SecretSkeleton | null>} imported secret object, or null if no update was made
 */
export async function importSecret({
  secretId,
  importData,
  options = { includeActiveValues: true, source: '' },
  state,
}: {
  secretId: string;
  importData: SecretsExportInterface;
  options?: SecretImportOptions;
  state: State;
}): Promise<SecretSkeleton | null> {
  debugMessage({ message: `SecretsOps.importSecret: start`, state });
  let response = null;
  const { includeActiveValues, source } = options;
  const errors = [];
  const imported = [];
  for (const id of Object.keys(importData.secret)) {
    if (id === secretId || !secretId) {
      try {
        const secretData = importData.secret[id];
        delete secretData._rev;
        response = await updateRemote({
          type: 'ESV secret',
          updateFn: async () =>
            await updateSecret({
              secretId: secretData._id,
              description: secretData.description,
              value: includeActiveValues
                ? await resolveSecretValue({
                    secretData,
                    includeActiveValues,
                    source,
                    state,
                  })
                : undefined,
              state,
            }),
          createFn: async () =>
            await createSecret({
              secretId: secretData._id,
              value: await resolveSecretValue({
                secretData,
                includeActiveValues,
                source,
                state,
              }),
              description: secretData.description,
              encoding: secretData.encoding,
              useInPlaceholders: secretData.useInPlaceholders,
              state,
            }),
          state,
        });
        imported.push(id);
      } catch (error) {
        errors.push(error);
      }
      break;
    }
  }
  if (errors.length > 0) {
    throw new FrodoError(`Error importing secret ${secretId}`, errors);
  }
  if (0 === imported.length) {
    throw new FrodoError(`Secret ${secretId} not found in import data`);
  }
  debugMessage({ message: `SecretsOps.importSecret: end`, state });
  return response;
}

/**
 * Import secrets
 * @param {SecretsExportInterface} importData import data
 * @param {SecretImportOptions} options import options
 * @param {ResultCallback<SecretSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every secret is passed to it once, as it happens: a secret that was imported as the secret (a secret that needed no update as it is in the import data, without its value), a secret that could not be imported as an error that names the secret and carries the cause. Such a secret is not part of the result and does not stop the others, and the function does not throw for it. Without it, the failures are collected and thrown as one error after every secret was tried. Failing to resolve the values of the secrets (for example a value that cannot be decrypted) always throws, before any secret is imported.
 * @returns {Promise<SecretSkeleton[]>} array of imported secret objects
 */
export async function importSecrets({
  importData,
  options = { includeActiveValues: true, source: '' },
  resultCallback = void 0,
  state,
}: {
  importData: SecretsExportInterface;
  options?: SecretImportOptions;
  resultCallback?: ResultCallback<SecretSkeleton>;
  state: State;
}): Promise<SecretSkeleton[]> {
  debugMessage({ message: `SecretsOps.importSecrets: start`, state });
  const response = [];
  const { includeActiveValues, source } = options;
  const errors = [];
  const resolvedSecretValues = await resolveSecretValues({
    secrets: Object.values(importData.secret),
    includeActiveValues,
    source,
    state,
  });
  for (const id of Object.keys(importData.secret)) {
    let imported: SecretSkeleton | null;
    try {
      const secretData = importData.secret[id];
      delete secretData._rev;
      imported = await updateRemote({
        type: 'ESV secret',
        updateFn: async () =>
          await updateSecret({
            secretId: secretData._id,
            description: secretData.description,
            value: includeActiveValues
              ? resolvedSecretValues[secretData._id]
              : undefined,
            state,
          }),
        createFn: async () =>
          await createSecret({
            secretId: secretData._id,
            value: resolvedSecretValues[secretData._id],
            description: secretData.description,
            encoding: secretData.encoding,
            useInPlaceholders: secretData.useInPlaceholders,
            state,
          }),
        state,
      });
    } catch (error) {
      if (!resultCallback) {
        errors.push(error);
      } else {
        // the caller reports the failure: name the secret and keep the cause
        resultCallback(new FrodoError(`Error importing secret ${id}`, error));
      }
      continue;
    }
    response.push(imported);
    if (resultCallback) {
      // a secret that needed no update is reported as it is in the import data, never with its value
      const unchanged = { ...importData.secret[id] };
      delete unchanged.activeValue;
      resultCallback(undefined, imported ?? unchanged);
    }
  }
  if (errors.length > 0) {
    throw new FrodoError(`Error importing secrets`, errors);
  }
  debugMessage({ message: `SecretsOps.importSecrets: end`, state });
  return response.filter((s) => s);
}

export async function enableVersionOfSecret({
  secretId,
  version,
  state,
}: {
  secretId: string;
  version: string;
  state: State;
}) {
  try {
    debugMessage({
      message: `SecretsOps.enableVersionOfSecret: start`,
      state,
    });
    const response = await _setStatusOfVersionOfSecret({
      secretId,
      version,
      status: 'ENABLED',
      state,
    });
    debugMessage({
      message: `SecretsOps.enableVersionOfSecret: end`,
      state,
    });
    return response;
  } catch (error) {
    throw new FrodoError(
      `Error enabling version ${version} of secret ${secretId}`,
      error
    );
  }
}

export async function disableVersionOfSecret({
  secretId,
  version,
  state,
}: {
  secretId: string;
  version: string;
  state: State;
}): Promise<VersionOfSecretSkeleton> {
  try {
    debugMessage({
      message: `SecretsOps.disableVersionOfSecret: start`,
      state,
    });
    const response = await _setStatusOfVersionOfSecret({
      secretId,
      version,
      status: 'DISABLED',
      state,
    });
    debugMessage({ message: `SecretsOps.disableVersionOfSecret: end`, state });
    return response;
  } catch (error) {
    throw new FrodoError(
      `Error disabling version ${version} of secret ${secretId}`,
      error
    );
  }
}

export async function readSecret({
  secretId,
  state,
}: {
  secretId: string;
  state: State;
}): Promise<SecretSkeleton> {
  try {
    debugMessage({ message: `SecretsOps.readSecret: start`, state });
    const response = await _getSecret({ secretId, state });
    debugMessage({ message: `SecretsOps.readSecret: end`, state });
    return response;
  } catch (error) {
    throw new FrodoError(`Error reading secret ${secretId}`, error);
  }
}

export async function readSecrets({
  state,
}: {
  state: State;
}): Promise<SecretSkeleton[]> {
  try {
    debugMessage({ message: `SecretsOps.readSecrets: start`, state });
    const { result } = await _getSecrets({ state });
    debugMessage({ message: `SecretsOps.readSecrets: end`, state });
    return result;
  } catch (error) {
    throw new FrodoError(`Error reading secrets`, error);
  }
}

export async function createSecret({
  secretId,
  value,
  description,
  encoding = 'generic',
  useInPlaceholders = true,
  state,
}: {
  secretId: string;
  value: string;
  description: string;
  encoding: string;
  useInPlaceholders: boolean;
  state: State;
}) {
  try {
    debugMessage({ message: `SecretsOps.createSecret: start`, state });
    const response = await _putSecret({
      secretId,
      value: getEncodedValue(value, encoding, state),
      description,
      encoding,
      useInPlaceholders,
      state,
    });
    debugMessage({ message: `SecretsOps.createSecret: end`, state });
    return response;
  } catch (error) {
    throw new FrodoError(`Error creating secret ${secretId}`, error);
  } finally {
    // the ESVs of the tenant changed (or may have): the list that the script check kept is not true any more
    forgetEsvIndex(state);
  }
}

export async function createVersionOfSecret({
  secretId,
  value,
  state,
}: {
  secretId: string;
  value: string;
  state: State;
}) {
  try {
    debugMessage({ message: `SecretsOps.createVersionOfSecret: start`, state });
    // first get the secret encoding
    let secret: SecretSkeleton = null;
    secret = await readSecret({ secretId, state });
    // now create the new version (using encoding to calculate the correctly encoded value)
    const response = await _createNewVersionOfSecret({
      secretId,
      value: getEncodedValue(value, secret.encoding, state),
      state,
    });
    debugMessage({ message: `SecretsOps.createVersionOfSecret: end`, state });
    return response;
  } catch (error) {
    throw new FrodoError(
      `Error creating new version of secret ${secretId}`,
      error
    );
  }
}

/**
 * Update secret
 * @param {string} secretId secret id/name
 * @param {string} description optional secret description; if provided, attempts to update the secret description
 * @param {string} value optional secret value; if provided, attempts to create a new version of the secret
 * @returns {Promise<SecretSkeleton | null>} imported secret object, or null if no update was made
 */
export async function updateSecret({
  secretId,
  description,
  value,
  state,
}: {
  secretId: string;
  description?: string;
  value?: string;
  state: State;
}): Promise<SecretSkeleton | null> {
  try {
    debugMessage({ message: `SecretsOps.updateSecret: start`, state });
    let versionUpdated = false;
    // There isn't a way to compare the value with the current version in AIC (since the loaded version, which we can access, may differ from the current version which we can't access)
    // However, a new version does not get created unless it differs from the current version, so attempting to create a new one should be fine even if state.getForceUpdate() is false
    if (value) {
      const beforeSecret = await readSecret({ secretId, state });
      const versionResponse = await createVersionOfSecret({
        secretId,
        value: value,
        state,
      });
      versionUpdated = versionResponse.version !== beforeSecret.activeVersion;
    }
    let updatedSecret = null;
    if (description) {
      updatedSecret = await updateSecretDescription({
        secretId,
        description,
        state,
      });
    }
    if (!updatedSecret && versionUpdated) {
      updatedSecret = await readSecret({ secretId, state });
    }
    debugMessage({ message: `SecretsOps.updateSecret: end`, state });
    return updatedSecret;
  } catch (error) {
    throw new FrodoError(`Error updating secret ${secretId}`, error);
  }
}

export async function deleteSecret({
  secretId,
  state,
}: {
  secretId: string;
  state: State;
}) {
  try {
    debugMessage({ message: `SecretsOps.deleteSecret: start`, state });
    const response = await _deleteSecret({ secretId, state });
    debugMessage({ message: `SecretsOps.deleteSecret: end`, state });
    return response;
  } catch (error) {
    throw new FrodoError(`Error deleting secret ${secretId}`, error);
  } finally {
    // the ESVs of the tenant changed (or may have): the list that the script check kept is not true any more
    forgetEsvIndex(state);
  }
}

export async function readVersionOfSecret({
  secretId,
  version,
  state,
}: {
  secretId: string;
  version: string;
  state: State;
}) {
  try {
    debugMessage({ message: `SecretsOps.readVersionOfSecret: start`, state });
    const response = await _getVersionOfSecret({ secretId, version, state });
    debugMessage({ message: `SecretsOps.readVersionOfSecret: end`, state });
    return response;
  } catch (error) {
    throw new FrodoError(
      `Error deleting version ${version} of secret ${secretId}`,
      error
    );
  }
}

export async function readVersionsOfSecret({
  secretId,
  state,
}: {
  secretId: string;
  state: State;
}) {
  try {
    debugMessage({ message: `SecretsOps.readVersionsOfSecret: start`, state });
    const response = await _getSecretVersions({ secretId, state });
    debugMessage({ message: `SecretsOps.readVersionsOfSecret: end`, state });
    return response;
  } catch (error) {
    throw new FrodoError(`Error reading secret ${secretId}`, error);
  }
}

export async function updateSecretDescription({
  secretId,
  description,
  state,
}: {
  secretId: string;
  description: string;
  state: State;
}): Promise<SecretSkeleton | null> {
  try {
    debugMessage({
      message: `SecretsOps.updateSecretDescription: start`,
      state,
    });
    const response = await updateRemote({
      data: {
        description,
      } as SecretSkeleton,
      type: 'ESV secret description',
      readFn: async () => await readSecret({ secretId, state }),
      updateFn: async () => {
        await _setSecretDescription({
          secretId,
          description,
          state,
        });
        // Must return the updated ESV since _setSecretDescription doesn't return it
        return await readSecret({ secretId, state });
      },
      ignoreAttributes: [
        'loaded',
        'activeVersion',
        'encoding',
        'loadedVersion',
        'useInPlaceholders',
      ],
      state,
    });
    debugMessage({ message: `SecretsOps.updateSecretDescription: end`, state });
    return response;
  } catch (error) {
    throw new FrodoError(
      `Error updating description of secret ${secretId}`,
      error
    );
  }
}

/**
 * Select the versions of a secret that pruning deletes: every version except
 * the active one and the ones already destroyed, and except the loaded and/or
 * deactivated ones when keepLoaded/keepDeactivated ask for that. The one place
 * that decides, shared by findVersionsToPrune and pruneVersionsOfSecret so a
 * preview can never differ from the deletion.
 * @param {SecretSkeleton} secret the secret, for its active and loaded version
 * @param {VersionOfSecretSkeleton[]} versions all versions of the secret
 * @param {boolean} keepLoaded true to keep the currently loaded secret versions regardless of if they are active or not
 * @param {boolean} keepDeactivated true to keep the deactivated versions
 * @returns {VersionOfSecretSkeleton[]} the versions to prune
 */
export function selectVersionsToPrune({
  secret,
  versions,
  keepLoaded = false,
  keepDeactivated = false,
}: {
  secret: Pick<SecretSkeleton, 'activeVersion' | 'loadedVersion'>;
  versions: VersionOfSecretSkeleton[];
  keepLoaded?: boolean;
  keepDeactivated?: boolean;
}): VersionOfSecretSkeleton[] {
  return versions.filter((v) => {
    const isActive = v.version === secret.activeVersion;
    const isDestroyed = v.status === 'DESTROYED';
    const isLoaded =
      keepLoaded && (v.loaded || secret.loadedVersion === v.version);
    const isDeactivated = keepDeactivated && v.status === 'DISABLED';
    return !isActive && !isDestroyed && !isLoaded && !isDeactivated;
  });
}

/**
 * Find the versions of a secret that pruneVersionsOfSecret would delete, without deleting anything
 * @param {string} secretId secret id/name
 * @param {boolean} keepLoaded true to keep the currently loaded secret versions regardless of if they are active or not. Default: false
 * @param {boolean} keepDeactivated true to keep the deactivated versions and only prune the active versions that aren't the latest version. Default: false
 * @returns {Promise<VersionOfSecretSkeleton[]>} a promise that resolves to the version objects that would be pruned
 */
export async function findVersionsToPrune({
  secretId,
  keepLoaded = false,
  keepDeactivated = false,
  state,
}: {
  secretId: string;
  keepLoaded?: boolean;
  keepDeactivated?: boolean;
  state: State;
}): Promise<VersionOfSecretSkeleton[]> {
  try {
    debugMessage({
      message: `SecretsOps.findVersionsToPrune: start`,
      state,
    });
    const secret = await readSecret({ secretId, state });
    const versions = await readVersionsOfSecret({ secretId, state });
    const found = selectVersionsToPrune({
      secret,
      versions,
      keepLoaded,
      keepDeactivated,
    });
    debugMessage({ message: `SecretsOps.findVersionsToPrune: end`, state });
    return found;
  } catch (error) {
    throw new FrodoError(
      `Error finding versions of secret ${secretId} to prune`,
      error
    );
  }
}

/**
 * Prune versions of secret that are not the latest secret version
 * @param {string} secretId secret id/name
 * @param {boolean} keepLoaded true to keep the currently loaded secret versions regardless of if they are active or not. Default: false
 * @param {boolean} keepDeactivated true to keep the deactivated versions and only prune the active versions that aren't the latest version. Default: false
 * @param {ResultCallback<VersionOfSecretSkeleton>} resultCallback Optional callback to process individual results
 * @returns {Promise<VersionOfSecretSkeleton[]>} a promise that reolves to the pruned version objects
 */
export async function pruneVersionsOfSecret({
  secretId,
  keepLoaded = false,
  keepDeactivated = false,
  resultCallback = void 0,
  state,
}: {
  secretId: string;
  keepLoaded?: boolean;
  keepDeactivated?: boolean;
  resultCallback?: ResultCallback<VersionOfSecretSkeleton>;
  state: State;
}): Promise<VersionOfSecretSkeleton[]> {
  try {
    debugMessage({
      message: `SecretsOps.pruneVersionsOfSecret: start`,
      state,
    });
    const secret = await readSecret({ secretId, state });
    const versions = selectVersionsToPrune({
      secret,
      versions: await readVersionsOfSecret({ secretId, state }),
      keepLoaded,
      keepDeactivated,
    });
    const pruned = await deleteSelectedVersions({
      secretId,
      versions,
      resultCallback,
      state,
    });
    debugMessage({ message: `SecretsOps.pruneVersionsOfSecret: end`, state });
    return pruned;
  } catch (error) {
    throw new FrodoError(`Error pruning versions of secret ${secretId}`, error);
  }
}

/**
 * Delete the versions of a secret that were selected for it, one after the other, with a progress indicator. The number of each
 * version that was deleted is added to `deleted` as it is deleted, so that a caller knows what is gone when a later delete fails.
 */
async function deleteSelectedVersions({
  secretId,
  versions,
  resultCallback,
  deleted,
  state,
}: {
  secretId: string;
  versions: VersionOfSecretSkeleton[];
  resultCallback?: ResultCallback<VersionOfSecretSkeleton>;
  deleted?: string[];
  state: State;
}): Promise<VersionOfSecretSkeleton[]> {
  let indicatorId;
  try {
    const pruned = [];
    indicatorId = createProgressIndicator({
      total: versions.length,
      message: `Pruning versions of secret ${secretId}...`,
      state,
    });
    for (const v of versions) {
      const result = await getResult(
        resultCallback,
        `Failed to prune version ${v.version} of secret ${secretId}`,
        _deleteVersionOfSecret,
        { secretId, version: v.version, state }
      );
      if (result !== null) deleted?.push(v.version);
      pruned.push(result);
      updateProgressIndicator({
        id: indicatorId,
        message: `Pruned secret version ${v.version}`,
        state,
      });
    }
    stopProgressIndicator({
      id: indicatorId,
      message: `Pruned ${versions.length} versions from secret ${secretId}.`,
      state,
    });
    return pruned;
  } catch (error) {
    if (indicatorId) {
      stopProgressIndicator({
        id: indicatorId,
        message: `Error pruning versions of secret ${secretId}`,
        status: 'fail',
        state,
      });
    }
    throw error;
  }
}

// ── The ESV secrets as a file set ───────────────────────────────────────────────────────────────────────────────────
//
// One file for each secret, `esvs/secrets/<name>.json`. A file never holds the value of a secret: the value of each version (or
// of the secret, when only the active version is taken) is a placeholder, `${ESV_<ID>_<n>}` (or `${ESV_<ID>}`), which a push
// fills with the value that the caller supplies for that name. The id of a secret is the `_id` that its file holds once its placeholders are filled (a placeholder can make it) and never the
// name of the file.
//
// The versions that a file holds are numbered from the oldest (`1`) to the newest, the destroyed ones left out, and the version
// that the tenant has active comes last. A push writes the versions in the order of their numbers, so the last one that it writes
// is the one that was active. When the tenant names none of those versions as active, the newest one that is not disabled comes
// last, and the split says so in a finding.

/** The folder of the secrets in a file set. */
const SECRETS_FOLDER = 'esvs/secrets';

/**
 * The ESV secrets in the registry of the configuration types. A type of Cloud only, global, and dynamic (a secret is not static
 * configuration): its place in the full pull is after the scripts, and in the push after the static types (1000 plus its place,
 * as every dynamic type has). The type is bounded: a tenant has a few hundred secrets at most.
 *
 * It is declared before the spec below, which holds it as its `type`, so that the flag that makes the engine refuse an unbounded
 * type has one source; the pull and the push are functions of the module, which are known before any line runs.
 */
export const secretsConfigType: ConfigTypeDescriptor = {
  key: 'secrets',
  scope: 'global',
  isStatic: false,
  deployments: ['cloud'],
  exportOrder: 240,
  importOrder: 1240,
  volume: 'bounded',
  pull: pullSecretsConfig,
  push: pushSecretsConfig,
  secrets: 'none',
};

/**
 * What the list functions of the engine need to know about the secrets: the folder, what an id looks like (one name, with no
 * prefix), and the type.
 */
const SECRETS_SPEC: ListSpec = {
  folder: SECRETS_FOLDER,
  idPrefix: '',
  type: secretsConfigType,
};

/** The secrets take an id as a selection and nothing else. */
const SECRETS_SELECTOR = ['id'] as const;

/** What the name of a placeholder may be made of: the name is put into `${}` in a file, and filled from the state by that name. */
const SECRET_PLACEHOLDER_NAME = /^[A-Z0-9_]+$/;

/** The members of a secret whose value, when it is there, is a text; with the words that a message of a file uses for each. */
const SECRET_TEXT_MEMBERS = [
  ['description', 'a description'],
  ['encoding', 'an encoding'],
] as const;

/** The members that a file of a secret has, besides its values. */
const SECRET_FILE_MEMBERS = [
  '_id',
  'description',
  'encoding',
  'useInPlaceholders',
] as const;

/** The members of an entry of the list that a split reads: `activeVersion` orders the versions and is not written. */
const SECRET_ENTRY_MEMBERS = [...SECRET_FILE_MEMBERS, 'activeVersion'] as const;

/** The members of a version that are read: nothing else of it can reach a file, the plan of a prune or a request. */
const VERSION_MEMBERS = ['version', 'status', 'loaded'] as const;

/**
 * A version of a secret as it is read from the answer of the tenant: its number, the number as the tenant wrote it (a text, which
 * goes into the path of a delete), its status, whether it may be loaded (whatever its entry holds as `loaded` that is not false),
 * and whether its entry says so (`loaded` is true).
 */
type SecretVersionRead = {
  number: number;
  version: string;
  status: string;
  loaded: boolean;
  saysLoaded: boolean;
};

/** Why the versions of a secret cannot be written to its file. */
type SecretVersionsProblem = {
  kind: 'unreadable' | 'refused';
  message: string;
};

/** The findings that mean that a secret that the tenant has is not in the file set. */
const MISSING_SECRET_FINDINGS: PullFinding['kind'][] = [
  'refused',
  'collision',
  'unreadable',
];

/** The finding for an answer that holds some of the secrets only. */
const CUT_SECRETS_FINDING: PullFinding = {
  kind: 'unreadable',
  message:
    'the tenant says that more secrets remain than the answer holds, so the file set would hold some of them only',
};

/**
 * The name of the placeholder that stands for the values of a secret: the id in capital letters, with each `-` written as `_`
 * (`esv-matrix-key` is `ESV_MATRIX_KEY`). The name of one version has `_` and its number after it.
 * @param {string} id the id of the secret
 * @returns {string} the name, without the `${` and the `}`
 */
function secretPlaceholderName(id: string): string {
  return id.toUpperCase().replaceAll('-', '_');
}

/**
 * The number that a value stands for, when it is the number of a version: a text of digits (as the tenant writes it), or a whole
 * number that is not negative (as a person may write it in a file).
 * @param {unknown} value what the answer or the file holds
 * @returns {number | undefined} the number, or undefined when the value is none
 */
function versionNumberOf(value: unknown): number | undefined {
  const number =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && /^\d+$/.test(value)
        ? Number(value)
        : -1;
  return Number.isSafeInteger(number) && number >= 0 ? number : undefined;
}

/**
 * The versions that the tenant answered for one secret, or why they cannot be read: the answer is no list, a place of the list
 * holds no entry that can be read, an entry has no number and status, or two entries have the same number. Only the members
 * `version`, `status` and `loaded` of an entry are read, as plain values of the entry itself. The split of a pull and the prune
 * of a push read the versions of a secret with this.
 * @param {unknown} answer what the tenant answered for the versions of the secret
 * @returns {{ versions: SecretVersionRead[] } | SecretVersionsProblem} every version, destroyed ones too, in the order of the answer
 */
function readVersionsAnswer(
  answer: unknown
): { versions: SecretVersionRead[] } | SecretVersionsProblem {
  if (answer === undefined) {
    return { kind: 'unreadable', message: 'its versions could not be read' };
  }
  const list = entriesOfList(answer);
  if (list === undefined) {
    return {
      kind: 'unreadable',
      message: 'the answer for its versions holds no list of versions',
    };
  }
  if (list.missing > 0) {
    return {
      kind: 'unreadable',
      message:
        'a place of the list of its versions holds no entry that can be read',
    };
  }
  const read: SecretVersionRead[] = [];
  for (const entry of list.entries) {
    const copy = copyOfOwnMembers(entry, VERSION_MEMBERS);
    const version = copy === null ? undefined : ownMemberOf(copy, 'version');
    const number = versionNumberOf(version);
    const status = copy === null ? undefined : ownMemberOf(copy, 'status');
    if (number === undefined || typeof status !== 'string') {
      return {
        kind: 'unreadable',
        message:
          'one of its versions has no number and status that can be read',
      };
    }
    read.push({
      number,
      version: String(version),
      status,
      // whatever says that a version may be loaded keeps it from a prune
      loaded: Boolean(ownMemberOf(copy, 'loaded')),
      saysLoaded: ownMemberOf(copy, 'loaded') === true,
    });
  }
  if (new Set(read.map(({ number }) => number)).size !== read.length) {
    return {
      kind: 'refused',
      message: 'two of its versions have the same number',
    };
  }
  return { versions: read };
}

/**
 * The versions of one secret that its file holds, in the order of their numbers: the destroyed ones are left out, and the version
 * that the tenant has active comes last. When the active version is not one of them (there is none, it cannot be read, or it is
 * destroyed), the newest version that is not disabled comes last, with a notice; a secret that has no such version cannot be
 * written then. The answer is read by `readVersionsAnswer`.
 * @param {unknown} answer what the tenant answered for the versions of the secret
 * @param {unknown} activeVersion the active version of the secret, as the list of the secrets has it
 * @returns {{ versions: SecretVersionRead[]; notice?: string } | SecretVersionsProblem} the versions, with a sentence when the last one is not one that the tenant named, or why they cannot be written
 */
function versionsOfSecretAnswer(
  answer: unknown,
  activeVersion: unknown
): { versions: SecretVersionRead[]; notice?: string } | SecretVersionsProblem {
  const checked = readVersionsAnswer(answer);
  if (Object.hasOwn(checked, 'kind')) return checked as SecretVersionsProblem;
  const read = (checked as { versions: SecretVersionRead[] }).versions;
  const versions = read
    .filter(({ status }) => status !== 'DESTROYED')
    .sort((a, b) => a.number - b.number);
  if (versions.length === 0) {
    return {
      kind: 'refused',
      message: 'it has no version that is not destroyed',
    };
  }
  // the version that the tenant has active goes last: a push writes the versions in the order of their numbers
  const active = versionNumberOf(activeVersion);
  const named = versions.findIndex(({ number }) => number === active);
  // when none is named, the newest version that is not disabled goes last
  const last =
    named >= 0
      ? named
      : versions.map(({ status }) => status !== 'DISABLED').lastIndexOf(true);
  if (last < 0) {
    return {
      kind: 'refused',
      message:
        'the tenant names no active version, and every version that is not destroyed is disabled',
    };
  }
  versions.push(...versions.splice(last, 1));
  return named >= 0
    ? { versions }
    : {
        versions,
        notice:
          'the tenant names no active version among the versions that are not destroyed, so the newest version that is not disabled is numbered last',
      };
}

/** Whether a copy of an entry of the list holds an id that is a text that is not empty. */
const hasSecretId = (copy: Record<string, unknown> | null): boolean =>
  copy !== null && typeof copy._id === 'string' && copy._id !== '';

/**
 * What is wrong with the members of an entry of the list that a file of a secret writes.
 * @param {Record<string, unknown>} copy the copy of the entry
 * @returns {string | undefined} why the secret cannot be written, or undefined
 */
function problemOfSecretEntry(
  copy: Record<string, unknown>
): string | undefined {
  for (const [member] of SECRET_TEXT_MEMBERS) {
    if (Object.hasOwn(copy, member) && typeof copy[member] !== 'string') {
      return `its ${member} is not a text`;
    }
  }
  if (
    Object.hasOwn(copy, 'useInPlaceholders') &&
    typeof copy.useInPlaceholders !== 'boolean'
  ) {
    return 'its useInPlaceholders is not true or false';
  }
  return undefined;
}

/**
 * Split the secrets that a tenant answered into a file set: one file for each secret, `esvs/secrets/<name>.json`, which holds
 * `_id`, `description`, `encoding` and `useInPlaceholders` (when the secret has them) and `versions` (`version`, `status` and
 * `valueBase64`), or, when only the active version is taken, `valueBase64`. Every `valueBase64` is a placeholder,
 * `${ESV_<ID>_<n>}` or `${ESV_<ID>}`, and never a value. The versions that are destroyed are left out; the others are numbered
 * from the oldest (`1`) to the newest, and the version that the tenant has active comes last (see `mergeSecretsConfig`, which
 * gives them in this order). When the tenant names none of these versions as active, the newest one that is not disabled comes
 * last and the secret has a `notice` finding; when every one of them is disabled then, the secret has no file.
 *
 * Pure: it reads no tenant and no file, prints nothing, and what it is given is not changed; only the members that an object holds
 * itself are read, as plain values. What could not be written is a finding and not thrown, so that one bad secret does not stop
 * the others. The set owns the folder `esvs/secrets` unless a secret of the answer could not be written or the answer says that
 * more secrets remain, and never when a selection was given.
 * @param {object} options the options
 * @param {unknown} options.secrets what the tenant answered for the list of the secrets: the page, whose `result` is the list
 * @param {ReadonlyMap<string, unknown>} options.versions Optional. What the tenant answered for the versions of each secret, by the id of the secret. A secret that has none is a finding, and only the selected secret needs one; none is needed when only the active version is taken
 * @param {boolean} options.activeOnly Optional. True to give one `valueBase64` for each secret and no versions. Default: false
 * @param {ObjectSelector} options.select Optional. The secret to put into the file set, as `{ id }`; every secret when it is left out. It counts only when the options hold it themselves
 * @returns {PullResult} the file set, and the findings
 * @throws {FrodoError} if `secrets` holds no list
 */
export function splitSecretsConfig(options: {
  secrets: unknown;
  versions?: ReadonlyMap<string, unknown>;
  activeOnly?: boolean;
  select?: ObjectSelector;
}): PullResult {
  // a selection that is refused is the whole answer: one finding, and no file
  const { selector, refused } = selectionOfPull(options, SECRETS_SELECTOR);
  if (refused !== undefined) return refused;
  const activeOnly = ownMemberOf(options, 'activeOnly') === true;
  const answers = ownMemberOf(options, 'versions');
  const page = ownMemberOf(options, 'secrets');
  const list = entriesOfList(resultOfPage(page));
  if (list === undefined) {
    throw new FrodoError('The answer of the tenant holds no list of secrets.');
  }
  const copies = list.entries.map((entry) =>
    copyOfOwnMembers(entry, SECRET_ENTRY_MEMBERS)
  );
  const mine: PullFinding[] = [];
  const droppedIds = new Set<string>();
  const owners = new Map<string, string>();
  const versionsOfId = new Map<string, SecretVersionRead[]>();
  const seen = new Set<string>();
  // the ids in ordinal order, so that of two secrets that have one placeholder the id that sorts first keeps it, whatever order
  // the tenant answered in; an id that the answer holds twice is looked at once (the engine says that it is held twice)
  const withIds = copies
    .filter(hasSecretId)
    .sort((a, b) => compareOrdinal(a?._id as string, b?._id as string));
  for (const copy of withIds) {
    const id = (copy as Record<string, unknown>)._id as string;
    if (seen.has(id)) continue;
    seen.add(id);
    // an id that is not an id of the type is refused by the engine, with its own sentence, and claims nothing
    if (refusalOfListId(id, '') !== undefined) continue;
    const drop = (problem: SecretVersionsProblem): void => {
      mine.push({ kind: problem.kind, id, message: problem.message });
      droppedIds.add(id);
    };
    const problem = problemOfSecretEntry(copy as Record<string, unknown>);
    if (problem !== undefined) {
      drop({ kind: 'refused', message: problem });
      continue;
    }
    const name = secretPlaceholderName(id);
    if (!SECRET_PLACEHOLDER_NAME.test(name)) {
      drop({
        kind: 'refused',
        message:
          'its placeholder is not made of capital letters, digits and underscores',
      });
      continue;
    }
    const first = owners.get(name);
    if (first !== undefined) {
      mine.push({
        kind: 'collision',
        id,
        firstId: first,
        message: 'its placeholder is the placeholder of another secret',
      });
      droppedIds.add(id);
      continue;
    }
    owners.set(name, id);
    if (activeOnly) continue;
    const read = versionsOfSecretAnswer(
      answers instanceof Map ? answers.get(id) : undefined,
      ownMemberOf(copy as Record<string, unknown>, 'activeVersion')
    );
    if (Object.hasOwn(read, 'versions')) {
      versionsOfId.set(
        id,
        (read as { versions: SecretVersionRead[] }).versions
      );
      // the secret is written, and the caller is told that the tenant did not name the version that comes last
      if (Object.hasOwn(read, 'notice')) {
        mine.push({
          kind: 'notice',
          id,
          message: (read as { notice: string }).notice,
        });
      }
    } else {
      drop(read as SecretVersionsProblem);
    }
  }
  // what the engine writes of a secret: the members of a file, and the status of each version; the values are put in after the
  // escaping, because they are the placeholders
  const objects = copies
    .filter(
      (copy) => !(hasSecretId(copy) && droppedIds.has(copy?._id as string))
    )
    .map((copy) => {
      if (copy === null) return copy;
      // no prototype, because the engine reads `_id` as a member of the entry
      const object = Object.create(null) as Record<string, unknown>;
      for (const member of SECRET_FILE_MEMBERS) {
        if (Object.hasOwn(copy, member)) object[member] = copy[member];
      }
      const versions = versionsOfId.get(ownMemberOf(copy, '_id') as string);
      if (versions !== undefined) {
        object.versions = versions.map(({ status }, index) => ({
          status,
          version: String(index + 1),
        }));
      }
      return object;
    });
  const { fileSet, findings } = splitList({
    ...SECRETS_SPEC,
    objects,
    keepRev: false,
    keepModifiedProperties: false,
    overridesFor: (id) => {
      const name = secretPlaceholderName(id);
      return activeOnly
        ? { valueBase64: `\${${name}}` }
        : {
            versions: (versionsOfId.get(id) ?? []).map((_, index) => ({
              valueBase64: `\${${name}_${index + 1}}`,
            })),
          };
    },
    select: selector,
  });
  const all: PullFinding[] = [];
  if (selector === undefined) {
    all.push(...findings, ...mine);
    // the places that hold no entry are not about a secret: the sort below puts this finding in front, whatever it follows
    if (list.missing > 0) {
      all.push({
        kind: 'unreadable',
        message:
          list.missing === 1
            ? '1 place of the list holds no entry that can be read'
            : `${list.missing} places of the list hold no entry that can be read`,
      });
    }
  } else {
    // a selection keeps the findings about the selected secret, as the engine does for its own
    const wanted = ownMemberOf(selector, 'id') as string;
    all.push(
      ...findings,
      ...mine.filter(
        (finding) => finding.id === wanted || finding.firstId === wanted
      )
    );
    if (
      !copies.some((copy) => copy !== null && isSelectedEntry(selector, copy))
    ) {
      all.push({
        kind: 'unreadable',
        id: wanted,
        message: 'the list holds no secret with this id',
      });
    }
  }
  // the findings that name no id come first, then the others by id
  const placeOf = (finding: PullFinding) => (finding.id === undefined ? 0 : 1);
  all.sort(
    (a, b) =>
      placeOf(a) - placeOf(b) ||
      (a.id !== undefined && b.id !== undefined
        ? compareOrdinal(a.id, b.id)
        : 0)
  );
  const cut = isCutAnswer(page);
  if (cut) all.unshift(CUT_SECRETS_FINDING);
  const complete =
    selector === undefined &&
    !cut &&
    !all.some(({ kind }) => MISSING_SECRET_FINDINGS.includes(kind));
  return {
    fileSet: complete ? fileSet : { ...fileSet, ownedFolders: [] },
    findings: all,
  };
}

/**
 * The list that a page of the tenant holds, as a plain value of its own.
 * @param {unknown} page what the tenant answered
 * @returns {unknown} the value of `result`, or undefined when the page is not an object that holds it
 */
function resultOfPage(page: unknown): unknown {
  try {
    if (typeof page !== 'object' || page === null) return undefined;
    return ownPlainMember(page, 'result')?.value;
  } catch {
    return undefined;
  }
}

/** One version of a secret as a push writes it: its number, and the value that its placeholder was filled with. */
type SecretFileVersion = { version: string; valueBase64: string };

/**
 * The versions that the file of a secret holds, in the order of their numbers: `valueBase64` is the one version and takes the
 * place of `versions`, which is not looked at then. No message holds a value or a number of the file, which can be what a
 * placeholder was filled with.
 * @param {Record<string, unknown>} object the object of the file, with its placeholders filled
 * @returns {{ versions: SecretFileVersion[] } | { problem: string }} the versions, or what is wrong, to follow `holds`
 */
function versionsOfSecretFile(
  object: Record<string, unknown>
): { versions: SecretFileVersion[] } | { problem: string } {
  if (Object.hasOwn(object, 'valueBase64')) {
    const value = object.valueBase64;
    if (typeof value !== 'string') {
      return { problem: 'a valueBase64 that is not a text' };
    }
    if (value === '') return { problem: 'an empty valueBase64' };
    return { versions: [{ version: '1', valueBase64: value }] };
  }
  if (!Object.hasOwn(object, 'versions')) {
    return { problem: 'neither a valueBase64 nor versions' };
  }
  const list = entriesOfList(object.versions);
  if (list === undefined) return { problem: 'versions that are not a list' };
  if (list.entries.length === 0) return { problem: 'no version' };
  const read: { number: number; valueBase64: string }[] = [];
  for (const entry of list.entries) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      return { problem: 'a version that is not an object' };
    }
    const number = versionNumberOf(ownMemberOf(entry, 'version'));
    if (number === undefined) {
      return { problem: 'a version whose number is not a number' };
    }
    const value = ownMemberOf(entry, 'valueBase64');
    if (typeof value !== 'string') {
      return { problem: 'a version whose valueBase64 is not a text' };
    }
    if (value === '') {
      return { problem: 'a version with an empty valueBase64' };
    }
    read.push({ number, valueBase64: value });
  }
  if (new Set(read.map(({ number }) => number)).size !== read.length) {
    return { problem: 'two versions with the same number' };
  }
  return {
    versions: read
      .sort((a, b) => a.number - b.number)
      .map(({ number, valueBase64 }) => ({
        version: String(number),
        valueBase64,
      })),
  };
}

/**
 * The secret that the file holds, as a push writes it, or what is wrong with the file. The sentence names the path and never a
 * value.
 * @param {Record<string, unknown>} object the object of the file, with its placeholders filled
 * @param {string} path the path of the file
 * @returns {{ secret: Record<string, unknown> } | { problem: string }} `_id`, the members that the file has of `description`, `encoding` and `useInPlaceholders`, and `versions`; or the sentence
 */
function secretOfFile(
  object: Record<string, unknown>,
  path: string
): { secret: Record<string, unknown> } | { problem: string } {
  const holds = (what: string) => ({
    problem: `The file ${path} holds ${what}.`,
  });
  if (!Object.hasOwn(object, '_id')) return holds('no _id of its own');
  // a pull writes no file for such an id, so a push creates no secret under it
  if (
    !SECRET_PLACEHOLDER_NAME.test(secretPlaceholderName(object._id as string))
  ) {
    return holds(
      'an _id whose placeholder is not made of capital letters, digits and underscores'
    );
  }
  const secret: Record<string, unknown> = { _id: object._id };
  for (const [member, words] of SECRET_TEXT_MEMBERS) {
    const value = ownMemberOf(object, member);
    if (value === undefined) continue;
    if (typeof value !== 'string') return holds(`${words} that is not a text`);
    secret[member] = value;
  }
  const useInPlaceholders = ownMemberOf(object, 'useInPlaceholders');
  if (useInPlaceholders !== undefined) {
    if (typeof useInPlaceholders !== 'boolean') {
      return holds('a useInPlaceholders that is not true or false');
    }
    secret.useInPlaceholders = useInPlaceholders;
  }
  const versions = versionsOfSecretFile(object);
  if (Object.hasOwn(versions, 'problem')) {
    return holds((versions as { problem: string }).problem);
  }
  secret.versions = (versions as { versions: SecretFileVersion[] }).versions;
  return { secret };
}

/**
 * Merge a file set back into the secrets. Pure but for what the reader reads: the `.json` files of the folder `esvs/secrets` are
 * read, in the order of their paths, and nothing else is listed or read. The id of a secret is the `_id` that its file holds
 * once its placeholders are filled (a placeholder can make it), never the name of the file, and it has to be one name that a request path can hold. The object of a result holds `_id`, the
 * members that the file has of `description`, `encoding` and `useInPlaceholders`, and `versions`, each with `version` and
 * `valueBase64`, in the order of their numbers; a file that has `valueBase64` gives it as the one version and its `versions` are
 * not looked at. A file that cannot be used is a result of its own, with its path for an id and the error, which never holds a
 * value or an id that the file holds: it is not JSON once its placeholders are filled, a placeholder has no value, the id is not
 * an id or is the id of another file, the file holds no `_id` of its own, `description` or `encoding` is there and is not a text,
 * `useInPlaceholders` is there and is not true or false, or it holds no version with a value: neither `valueBase64` nor
 * `versions`, an empty `valueBase64`, or a version without a number of its own or without a value. A file is refused too, as a
 * pull would give no file back, when its id makes no placeholder of capital letters, digits and underscores, and when its id
 * makes the placeholder of the id of another file (the id that sorts first keeps it).
 * @param {object} options the options
 * @param {FileSetReader} options.reader the reader of the file set
 * @param {ObjectSelector} options.select Optional. The secret to use, as `{ id }`; every file when it is left out. It counts only when the options hold it themselves
 * @param {State} options.state the state, which holds the values of the placeholders
 * @returns {Promise<ListRead[]>} one result for each file, in the order of the paths; a file of a secret that was not selected has none
 * @throws {FrodoError} if the reader cannot list the folder, or the selection is refused
 */
export async function mergeSecretsConfig(options: {
  reader: FileSetReader;
  select?: ObjectSelector;
  state: State;
}): Promise<ListRead[]> {
  const { reader, state } = options;
  const select = selectionOf(options);
  const selector =
    select === undefined
      ? undefined
      : selectorOrThrow(select, SECRETS_SELECTOR);
  // with a selection the files are gone through twice, for the selected secret and for every secret, because whose placeholder
  // a file shares is a matter of all the files: the reader is still asked once for each
  const files = selector === undefined ? reader : readingOnce(reader);
  const merge = async (only?: ObjectSelector): Promise<ListRead[]> =>
    (
      await mergeList({ ...SECRETS_SPEC, reader: files, state, select: only })
    ).map((read): ListRead => {
      const object = ownMemberOf(read, 'object') as
        Record<string, unknown> | undefined;
      if (ownMemberOf(read, 'error') !== undefined || object === undefined) {
        return read;
      }
      const checked = secretOfFile(object, read.path);
      return Object.hasOwn(checked, 'problem')
        ? {
            id: read.path,
            path: read.path,
            error: new FrodoError((checked as { problem: string }).problem),
            // a file that held the selected secret and cannot be used is the file of that secret
            ...(selector === undefined ? {} : { selected: true }),
          }
        : {
            id: read.id,
            path: read.path,
            object: (checked as { secret: Record<string, unknown> }).secret,
          };
    });
  const reads = await merge(selector);
  const shared = sharedPlaceholdersOf(
    selector === undefined ? reads : await merge()
  );
  return reads.map((read): ListRead => {
    const owner = shared.get(read.path);
    return owner === undefined
      ? read
      : {
          id: read.path,
          path: read.path,
          error: new FrodoError(
            `The file ${read.path} holds an _id whose placeholder is the placeholder of the secret of the file ${owner}.`
          ),
          ...(selector === undefined ? {} : { selected: true }),
        };
  });
}

/**
 * The files whose secret has the placeholder of the secret of another file, as a pull gives a file for one of the two only: the
 * id that sorts first keeps the placeholder. A push would fill the two secrets from one value.
 * @param {ListRead[]} reads the files that were merged, of every secret
 * @returns {Map<string, string>} for the path of each file that does not keep its placeholder, the path of the file that does
 */
function sharedPlaceholdersOf(reads: ListRead[]): Map<string, string> {
  const owners = new Map<string, string>();
  const shared = new Map<string, string>();
  for (const read of reads
    .filter((candidate) => ownMemberOf(candidate, 'error') === undefined)
    .sort((a, b) => compareOrdinal(a.id, b.id))) {
    const name = secretPlaceholderName(read.id);
    const owner = owners.get(name);
    if (owner === undefined) owners.set(name, read.path);
    else shared.set(read.path, owner);
  }
  return shared;
}

/**
 * A reader that asks the given one once for each listing and once for each file, for a merge that goes through the files twice.
 * @param {FileSetReader} reader the reader of the file set
 * @returns {FileSetReader} the reader
 */
function readingOnce(reader: FileSetReader): FileSetReader {
  const listings = new Map<
    string,
    ReturnType<FileSetReader['listDirectory']>
  >();
  const contents = new Map<string, ReturnType<FileSetReader['readFile']>>();
  return {
    listDirectory(path) {
      if (!listings.has(path)) listings.set(path, reader.listDirectory(path));
      return listings.get(path);
    },
    readFile(path) {
      if (!contents.has(path)) contents.set(path, reader.readFile(path));
      return contents.get(path);
    },
  };
}

/** A secret as the merge gives it: the members of its file, with its versions in the order of their numbers. */
type MergedSecret = {
  _id: string;
  description?: string;
  encoding?: string;
  useInPlaceholders?: boolean;
  versions: SecretFileVersion[];
};

/**
 * What a push with `prune` would delete, found without deleting anything.
 * - `keepLoaded`, `keepDeactivated`: what the prune keeps of each secret besides the active version.
 * - `plan`: for each file of a secret that the tenant holds, the id of the secret and the versions that would be deleted (an
 *   empty list for a secret that has none).
 * - `outcomes`: one for each file, in the order of the ids: its error when the file cannot be used or the versions of the
 *   secret cannot be read, or why the file is left alone (`skipped`).
 */
export type SecretsPrunePlan = {
  keepLoaded: boolean;
  keepDeactivated: boolean;
  plan: { secretId: string; versions: VersionOfSecretSkeleton[] }[];
  outcomes: PushOutcome[];
};

/**
 * What a push that prunes keeps besides the active version: the loaded version, which the environment serves until it is applied
 * again, and the disabled versions. The push and the preview of its prune take their choice from here, so that they cannot differ.
 */
const PUSH_PRUNE_KEEP_LOADED = true;
const PUSH_PRUNE_KEEP_DEACTIVATED = true;

/**
 * What became of one secret of a push of a file set: its id (or the path of its file, when the file could not be used) and the
 * error, as for every push, and what was done for the secret. What was done before a failure stays in the outcome of the secret
 * that failed.
 * - `pruned`: only for a push with `prune`, for a secret that the tenant holds: the numbers of the versions that were deleted.
 * - `created`: true when the tenant did not hold the secret and it was created, with the first version of its file.
 * - `versions`: what the tenant answered for each version that was written as a new version, in the order in which they were
 *   written: its number, and whether it is the number of the version that was the newest before it, which is what a tenant
 *   answers for a value that it holds as the newest one already. The first version of a secret that was created is not here.
 * - `changed`: only for a secret that was written without a failure: whether the active version differs from the one that the
 *   tenant had before the push (true for a secret that was created).
 */
export type SecretsPushOutcome = PushOutcome & {
  pruned?: string[];
  created?: boolean;
  versions?: { version: string; unchanged: boolean }[];
  changed?: boolean;
};

/** What a push did for one secret, which is added to its outcome. */
type SecretReport = Omit<SecretsPushOutcome, keyof PushOutcome>;

/**
 * The page of the list of the secrets, with one request, the one that `readSecrets` sends, as the tenant has it. An answer that
 * holds no list is an error: a file set that is made of it would be empty and would own its folder, and a push would take every
 * secret for one that the tenant does not hold.
 * @param {State} state the state
 * @returns {Promise<unknown>} the page
 * @throws {FrodoError} if the list cannot be read or the answer holds no list; the error never holds the request that failed
 */
async function readSecretsPage(state: State): Promise<unknown> {
  let page: unknown;
  try {
    page = await _getSecrets({ state });
  } catch (error) {
    // the request that failed holds its headers, which hold the bearer token
    throw new FrodoError('Error reading secrets', withoutRequest(error));
  }
  if (entriesOfList(resultOfPage(page)) === undefined) {
    throw new FrodoError(
      'Error reading secrets: the answer of the tenant holds no list'
    );
  }
  return page;
}

/**
 * The ids of the secrets of a page whose versions a pull needs, once each and in ordinal order: those that can be put into the
 * path of a request and make a placeholder. The split refuses the others, whatever their versions are.
 * @param {unknown} page the page of the list
 * @returns {string[]} the ids
 */
function secretIdsOfPage(page: unknown): string[] {
  const ids = (entriesOfList(resultOfPage(page))?.entries ?? []).map(
    (entry) => {
      const copy = copyOfOwnMembers(entry, ['_id']);
      return copy === null ? undefined : ownMemberOf(copy, '_id');
    }
  );
  return [
    ...new Set(
      ids.filter(
        (id): id is string =>
          typeof id === 'string' &&
          refusalOfListId(id, '') === undefined &&
          SECRET_PLACEHOLDER_NAME.test(secretPlaceholderName(id))
      )
    ),
  ].sort(compareOrdinal);
}

/**
 * Pull the ESV secrets: read the list with one request, the one that `readSecrets` sends, then the versions of each secret, one
 * request for each, and split them (see `splitSecretsConfig`). A pull never reads a value. A secret whose versions cannot be
 * read gets a finding and no file, and the others are read. With a selection only the versions of the selected secret are read.
 * @param {object} options the options
 * @param {ObjectSelector} options.select Optional. The secret to put into the file set, as `{ id }`; every secret when it is left out. It counts only when the options hold it themselves
 * @param {boolean} options.activeOnly Optional. True to give one `valueBase64` for each secret and no versions, with no request for the versions. Default: false. It counts only when the options hold it themselves
 * @param {State} options.state the state
 * @returns {Promise<PullResult>} the file set, and the findings
 * @throws {FrodoError} if the list of the secrets cannot be read, or the answer of the tenant holds no list; the error never holds the request that failed
 */
export async function pullSecretsConfig(options: {
  select?: ObjectSelector;
  activeOnly?: boolean;
  state: State;
}): Promise<PullResult> {
  const { state } = options;
  // the selection is checked first: one that is refused is the whole answer, and nothing is sent
  const { selector, refused } = selectionOfPull(options, SECRETS_SELECTOR);
  if (refused !== undefined) return refused;
  const activeOnly = ownMemberOf(options, 'activeOnly') === true;
  const page = await readSecretsPage(state);
  const wanted =
    selector === undefined ? undefined : ownMemberOf(selector, 'id');
  const ids = activeOnly
    ? []
    : secretIdsOfPage(page).filter(
        (id) => wanted === undefined || id === wanted
      );
  const versions = new Map<string, unknown>();
  for (const id of ids) {
    try {
      versions.set(id, await _getSecretVersions({ secretId: id, state }));
    } catch {
      // the secret has no entry, and the split says that its versions could not be read
    }
  }
  return splitSecretsConfig({
    secrets: page,
    versions,
    activeOnly,
    select: selector,
  });
}

/**
 * The secrets that the tenant holds: the version that each one has active, by id, and whether the list is the whole list.
 * @param {unknown} page the page of the list
 * @returns {{ activeVersions: Map<string, unknown>; complete: boolean }} what the tenant holds
 */
function heldSecretsOf(page: unknown): {
  activeVersions: Map<string, unknown>;
  complete: boolean;
} {
  const list = entriesOfList(resultOfPage(page));
  const activeVersions = new Map<string, unknown>();
  for (const entry of list?.entries ?? []) {
    const copy = copyOfOwnMembers(entry, ['_id', 'activeVersion']);
    const id = copy === null ? undefined : ownMemberOf(copy, '_id');
    if (typeof id === 'string') {
      activeVersions.set(id, ownMemberOf(copy, 'activeVersion'));
    }
  }
  return {
    activeVersions,
    complete: list?.missing === 0 && !isCutAnswer(page),
  };
}

/**
 * The number of the version that the read of a secret names as loaded, when it names one. A prune keeps the loaded version, so
 * answers that do not say which version that is delete nothing. They do say it when
 * - the read holds a `loadedVersion` that is the number of one of the versions (a text of digits or a whole number);
 * - or the read holds an empty `loadedVersion` and `loaded` false, which is what the tenant answers for a secret that is not
 *   loaded, one that was never loaded among them;
 * - or the read holds no `loadedVersion`, `null`, or an empty one, and the entry of a version says that it is loaded.
 * A `loadedVersion` of any other shape says nothing, whatever the entries hold.
 * @param {object} secret what the tenant answered for the secret
 * @param {SecretVersionRead[]} versions the versions of the secret
 * @returns {number | undefined} the number, or undefined when the read names none
 * @throws {FrodoError} if the answers do not say which version is loaded
 */
function loadedVersionOfSecret(
  secret: object,
  versions: SecretVersionRead[]
): number | undefined {
  const held = ownPlainMember(secret, 'loadedVersion');
  if (
    held === undefined ||
    (held !== null && [undefined, null, ''].includes(held.value as string))
  ) {
    if (held?.value === '' && ownMemberOf(secret, 'loaded') === false) {
      return undefined;
    }
    if (versions.some(({ saysLoaded }) => saysLoaded)) return undefined;
  } else {
    const number = versionNumberOf(held?.value);
    if (versions.some((version) => version.number === number)) return number;
  }
  throw new FrodoError(
    'Nothing was deleted: the answers for the secret do not say which of its versions is loaded.'
  );
}

/**
 * The versions that a push with `prune` deletes of one secret, from one read of the secret and one of its versions. The push and
 * the preview of its prune both take them from here. The versions are read with the checks of a pull, and nothing is selected
 * unless the answers say which version is the active one: the read of the secret has to name an active version that is a text and
 * is one of the versions that are not destroyed. A version is not selected when its entry holds a `loaded` that is not false or
 * when the read of the secret names it as `loadedVersion`, and nothing is selected when the answers do not say which version is
 * loaded (see `loadedVersionOfSecret`). Of each version only its number, its status and whether it is loaded are kept.
 * @param {object} options the options
 * @param {string} options.secretId the id of the secret
 * @param {State} options.state the state
 * @returns {Promise<VersionOfSecretSkeleton[]>} the versions to delete, in the order of the answer
 * @throws {FrodoError} if a read fails or its answer cannot be used; nothing is deleted then
 */
async function versionsToPruneOfSecret({
  secretId,
  state,
}: {
  secretId: string;
  state: State;
}): Promise<VersionOfSecretSkeleton[]> {
  const secret = await readSecret({ secretId, state });
  const checked = readVersionsAnswer(
    await readVersionsOfSecret({ secretId, state })
  );
  if (Object.hasOwn(checked, 'kind')) {
    throw new FrodoError(
      `Nothing was deleted: ${(checked as SecretVersionsProblem).message}.`
    );
  }
  const { versions } = checked as { versions: SecretVersionRead[] };
  const activeVersion = answeredText(secret, 'activeVersion');
  if (
    !versions.some(
      ({ version, status }) =>
        version === activeVersion && status !== 'DESTROYED'
    )
  ) {
    throw new FrodoError(
      'Nothing was deleted: the read of the secret names no active version that is one of its versions.'
    );
  }
  const loadedNumber = loadedVersionOfSecret(secret as object, versions);
  return selectVersionsToPrune({
    secret: { activeVersion },
    versions: versions.map(
      ({ number, version, status, loaded }) =>
        ({
          version,
          status,
          loaded: loaded || number === loadedNumber,
        }) as VersionOfSecretSkeleton
    ),
    keepLoaded: PUSH_PRUNE_KEEP_LOADED,
    keepDeactivated: PUSH_PRUNE_KEEP_DEACTIVATED,
  });
}

/**
 * Whether the tenant holds a secret. A secret that it does not hold is one that a push creates, which is refused when the list
 * does not say that it is absent, or when another secret of the tenant has its placeholder (a pull gives a file for one of the
 * two only).
 * @param {object} held what the tenant holds, as `heldSecretsOf` gives it
 * @param {string} id the id of the secret
 * @returns {boolean} true if the list holds it
 * @throws {FrodoError} if the list does not hold it and is not the whole list, which does not say whether the secret exists, or holds a secret with the same placeholder
 */
function holdsSecret(
  held: ReturnType<typeof heldSecretsOf>,
  id: string
): boolean {
  if (held.activeVersions.has(id)) return true;
  if (!held.complete) {
    throw new FrodoError(
      'The list of the secrets of the tenant is cut, so it cannot be told whether the secret exists. Nothing was written.'
    );
  }
  const name = secretPlaceholderName(id);
  if (
    [...held.activeVersions.keys()].some(
      (other) => secretPlaceholderName(other) === name
    )
  ) {
    throw new FrodoError(
      'The placeholder of the secret is the placeholder of another secret of the tenant, so a pull would give a file for one of them only. Nothing was written.'
    );
  }
  return false;
}

/**
 * The files of the secrets as a push, and the preview of its prune, take them: merged, in the order of their ids, and with a
 * selection the files that cannot be used and hold no selected secret marked as left alone.
 * @param {object} options the options of the push
 * @returns {Promise<{ reads: ListRead[] } | { notHeld: PushOutcome }>} the reads, or, for a selection that no file holds, the outcome that says so
 * @throws {FrodoError} if the selection is refused, or the reader cannot list the folder
 */
async function secretFiles(options: {
  reader: FileSetReader;
  select?: ObjectSelector;
  state: State;
}): Promise<{ reads: ListRead[] } | { notHeld: PushOutcome }> {
  const { reader, state } = options;
  // a selection that is refused throws before a file is listed or read; it counts only as a member of the options
  const select = selectionOf(options);
  const selector =
    select === undefined
      ? undefined
      : selectorOrThrow(select, SECRETS_SELECTOR);
  const lists = [
    {
      reads: (
        await mergeSecretsConfig({ reader, select: selector, state })
      ).sort((a, b) => compareOrdinal(a.id, b.id)),
    },
  ];
  if (
    selector !== undefined &&
    settleSelectionOfRealm(lists, selector) !== undefined
  ) {
    // no file holds the selected secret, and none failed: the folder has no outcome of its own to say so
    return {
      notHeld: {
        id: ownMemberOf(selector, 'id') as string,
        error: new FrodoError(
          `No file of the folder ${SECRETS_FOLDER} holds the secret that was selected.`
        ),
      },
    };
  }
  return { reads: lists[0].reads };
}

/** The value of a member that an answer of the tenant holds itself, when it is a text. */
function answeredText(answer: unknown, name: string): string | undefined {
  const held =
    typeof answer === 'object' && answer !== null
      ? ownMemberOf(answer, name)
      : undefined;
  return typeof held === 'string' ? held : undefined;
}

/**
 * Take everything that an answer of the server said out of a copy of an error, and out of the errors that it holds. The status of
 * the answer and its transaction id stay.
 * @param {unknown} error a copy of an error, which is changed
 * @param {Set<unknown>} seen the errors that have been looked at
 */
function forgetAnswer(error: unknown, seen: Set<unknown>): void {
  if (typeof error !== 'object' || error === null || seen.has(error)) return;
  seen.add(error);
  const held = error as {
    response?: {
      status?: number;
      headers?: Record<string, unknown>;
      config?: unknown;
    };
    errors?: unknown[];
  };
  if (error instanceof FrodoError) {
    error.httpMessage = null;
    error.httpDetail = null;
    error.httpErrorText = null;
    error.httpErrorReason = null;
    error.httpDescription = null;
    error.originalErrors.forEach((original) => forgetAnswer(original, seen));
  }
  if (held.response) {
    const transactionId = held.response.headers?.['x-forgerock-transactionid'];
    held.response = {
      status: held.response.status,
      headers: transactionId
        ? { 'x-forgerock-transactionid': transactionId }
        : {},
      config: held.response.config,
    };
  }
  held.errors?.forEach((original) => forgetAnswer(original, seen));
}

/**
 * Send a request that carries the value of a secret. A failure is kept as a copy without the request (see `withoutRequest`: its
 * headers hold the bearer token and its body holds the value) and without what the server answered, which can hold the value
 * that was sent.
 * @param {() => Promise<R>} write sends the request
 * @returns {Promise<R>} what the server answered
 */
async function writeValue<R>(write: () => Promise<R>): Promise<R> {
  try {
    return await write();
  } catch (failure) {
    const copy = withoutRequest(failure);
    forgetAnswer(copy, new Set());
    throw copy;
  }
}

/**
 * Write one secret: a secret that the tenant does not hold is created with its first version, then each version that is left is
 * written as a new version, in the order of the numbers of the file, so that the last one written is the version that the tenant
 * has active. What is done is added to the report as it is done.
 * @param {object} options the options
 * @param {MergedSecret} options.secret the secret, as the merge gave it
 * @param {boolean} options.exists whether the tenant holds the secret
 * @param {unknown} options.activeVersion the version that the tenant has active, when it holds the secret
 * @param {SecretReport} options.report what was done, which this function adds to
 * @param {State} options.state the state
 */
async function writeSecretVersions({
  secret,
  exists,
  activeVersion,
  report,
  state,
}: {
  secret: MergedSecret;
  exists: boolean;
  activeVersion: unknown;
  report: SecretReport;
  state: State;
}): Promise<void> {
  const secretId = secret._id;
  let newest = exists ? activeVersion : undefined;
  let versions = secret.versions;
  if (!exists) {
    const [first, ...rest] = versions;
    const created = await writeValue(() =>
      createSecret({
        secretId,
        value: first.valueBase64,
        description: ownMemberOf(secret, 'description') as string,
        encoding: ownMemberOf(secret, 'encoding') as string,
        useInPlaceholders: ownMemberOf(secret, 'useInPlaceholders') as boolean,
        state,
      })
    );
    report.created = true;
    newest = answeredText(created, 'activeVersion');
    versions = rest;
  }
  for (const { valueBase64 } of versions) {
    const written = await writeValue(() =>
      createVersionOfSecret({ secretId, value: valueBase64, state })
    );
    const version = answeredText(written, 'version');
    (report.versions ??= []).push({ version, unchanged: version === newest });
    newest = version;
  }
  report.changed = !exists || newest !== activeVersion;
}

/**
 * Push the ESV secrets: merge the files of the folder `esvs/secrets` (see `mergeSecretsConfig`) and write each secret, one after
 * the other in the order of the ids. The list of the secrets is read once, and only when a file can be written; a secret that the
 * tenant does not hold is created with the first version of its file, and every other version is written as a new version. Before
 * a secret is created its description is checked for the ESVs that it names; its values are never looked at, because a value is
 * not a text that the tenant resolves. Every usable file of the push counts as held for that check for the whole run (see
 * `declareEsvIds`). Given a selection, only the file of the selected secret is used. The push never deletes a secret, and
 * deletes versions only with `prune`: for a secret that the tenant holds, after its checks and before anything is written for
 * it, the versions that `findSecretsConfigVersionsToPrune` lists.
 * @param {object} options the options
 * @param {FileSetReader} options.reader the reader of the file set
 * @param {ObjectSelector} options.select Optional. The secret to push, as `{ id }`; every secret when it is left out. It counts only when the options hold it themselves
 * @param {boolean} options.prune Optional. True to delete old versions first. Default: false. It counts only when the options hold it themselves
 * @param {State} options.state the state
 * @returns {Promise<SecretsPushOutcome[]>} one outcome for each file, in the order of the ids
 * @throws {FrodoError} if the selection is refused, the reader cannot list the folder, or the list of the secrets cannot be read or holds no list
 */
export async function pushSecretsConfig(options: {
  reader: FileSetReader;
  select?: ObjectSelector;
  prune?: boolean;
  state: State;
}): Promise<SecretsPushOutcome[]> {
  // the names that files wrote are those of this push
  resetEsvNamesWrittenInFiles(options.state);
  const { state } = options;
  const prune = ownMemberOf(options, 'prune') === true;
  const files = await secretFiles(options);
  if ('notHeld' in files) return [files.notHeld];
  const { reads } = files;
  // a file that is left alone (a selection found the secret in another file) has its outcome here, among the others in the order
  // of the ids, and nothing is done for it
  const objects = reads
    .map((read, place) => ({ read, place }))
    .filter(({ read }) => skippedOf(read) === undefined)
    .map(({ read, place }) => ({ id: read.id, place }));
  const usable = objects
    .filter(({ place }) => ownMemberOf(reads[place], 'error') === undefined)
    .map(({ id }) => id);
  // what the tenant holds is asked once, and only when there is a secret to write
  const held =
    usable.length === 0
      ? undefined
      : heldSecretsOf(await readSecretsPage(state));
  const release = declareEsvIds(state, usable);
  const reports = new Map<number, SecretReport>();
  const ran = await runPerObject({
    objects,
    work: async ({ object }) => {
      const read = reads[object.place];
      const error = ownMemberOf(read, 'error');
      if (error !== undefined) throw error;
      const secret = ownMemberOf(read, 'object') as MergedSecret;
      const exists = holdsSecret(held, read.id);
      try {
        // the description of a secret that is created is the one text of a secret that the tenant may resolve
        await assertEsvPlaceholdersInDataBeforeWrite({
          data: exists
            ? {}
            : { description: ownMemberOf(secret, 'description') },
          fromFiles: true,
          state,
        });
      } catch (failure) {
        // the error of a failed read of the ESVs holds the request that failed, with its headers (the bearer token)
        throw withoutRequest(failure);
      }
      const report: SecretReport = {};
      reports.set(object.place, report);
      if (prune && exists) {
        report.pruned = [];
        try {
          await deleteSelectedVersions({
            secretId: read.id,
            versions: await versionsToPruneOfSecret({
              secretId: read.id,
              state,
            }),
            deleted: report.pruned,
            state,
          });
        } catch (failure) {
          // the error holds the request that failed, with its headers (the bearer token)
          throw withoutRequest(
            new FrodoError(
              `Error pruning versions of secret ${read.id}`,
              failure as Error
            )
          );
        }
      }
      try {
        await writeSecretVersions({
          secret,
          exists,
          activeVersion: held.activeVersions.get(read.id),
          report,
          state,
        });
      } catch (failure) {
        if (!report.created && report.versions === undefined) throw failure;
        // what was written stays, and the version that is active now can be one of the file that is not its last
        throw new FrodoError(
          'The secret was partly written: a version of the file that is not its last one can be the active version now. Run the push again.',
          failure as Error
        );
      }
    },
  }).finally(release);
  let next = 0;
  return reads.map((read, place) => {
    const skipped = skippedOf(read);
    return skipped === undefined
      ? { ...ran[next++], ...reports.get(place) }
      : { id: read.path, skipped };
  });
}

/**
 * Find the versions that a push of the secrets with `prune` would delete, without deleting or writing anything: the files are
 * read as the push reads them, the list of the secrets is read once, and for each file of a secret that the tenant holds, the
 * secret and its versions.
 * @param {object} options the options
 * @param {FileSetReader} options.reader the reader of the file set
 * @param {ObjectSelector} options.select Optional. The secret to look at, as `{ id }`; every secret when it is left out. It counts only when the options hold it themselves
 * @param {State} options.state the state
 * @returns {Promise<SecretsPrunePlan>} what the prune keeps, what it would delete, and one outcome for each file
 * @throws {FrodoError} if the selection is refused, the reader cannot list the folder, or the list of the secrets cannot be read or holds no list
 */
export async function findSecretsConfigVersionsToPrune(options: {
  reader: FileSetReader;
  select?: ObjectSelector;
  state: State;
}): Promise<SecretsPrunePlan> {
  const { state } = options;
  const found: SecretsPrunePlan = {
    keepLoaded: PUSH_PRUNE_KEEP_LOADED,
    keepDeactivated: PUSH_PRUNE_KEEP_DEACTIVATED,
    plan: [],
    outcomes: [],
  };
  const files = await secretFiles(options);
  if ('notHeld' in files) return { ...found, outcomes: [files.notHeld] };
  const usable = files.reads.some(
    (read) =>
      skippedOf(read) === undefined && ownMemberOf(read, 'error') === undefined
  );
  const held = usable ? heldSecretsOf(await readSecretsPage(state)) : undefined;
  for (const read of files.reads) {
    const skipped = skippedOf(read);
    if (skipped !== undefined) {
      found.outcomes.push({ id: read.path, skipped });
      continue;
    }
    try {
      const error = ownMemberOf(read, 'error');
      if (error !== undefined) throw error;
      if (holdsSecret(held, read.id)) {
        found.plan.push({
          secretId: read.id,
          versions: await versionsToPruneOfSecret({
            secretId: read.id,
            state,
          }),
        });
      }
      found.outcomes.push({ id: read.id });
    } catch (failure) {
      // the words of the outcome of a push for the same file
      found.outcomes.push({
        id: read.id,
        error: new FrodoError(
          `Error processing ${/[\p{Cc}\p{Cs}]/u.test(read.id) ? shownInMessage(read.id) : read.id}`,
          withoutRequest(failure)
        ),
      });
    }
  }
  return found;
}
