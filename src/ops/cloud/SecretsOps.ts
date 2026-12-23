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
import {
  getMetadata,
  getResult,
  updateRemote,
} from '../../utils/ExportImportUtils';
import { compareOrdinal, type FileSetReader } from '../../utils/FileSetUtils';
import { FrodoError } from '../FrodoError';
import { decrypt, decryptMap, isEncrypted } from '../IdmCryptoOps';
import { evaluateScript } from '../IdmScriptOps';
import { forgetEsvIndex } from '../internal/EsvPlaceholderPrecondition';
import {
  copyOfOwnMembers,
  entriesOfList,
  isCutAnswer,
  isSelectedEntry,
  mergeList,
  ownMemberOf,
  ownPlainMember,
  refusalOfListId,
  selectionOf,
  selectionOfPull,
  selectorOrThrow,
  splitList,
  type ListRead,
  type ListSpec,
} from '../internal/FileSetEngine';
import {
  ExportMetaData,
  ResultCallback,
  type ObjectSelector,
  type PullFinding,
  type PullResult,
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
      `Error connecting to source encryption environment ${external.state.getHost()}`,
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
      `Error connecting to target encryption environment ${external.state.getHost()}`,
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
      if (process.env[secretEnvName]) {
        secretValue = process.env[secretEnvName];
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
        if (process.env[secretEnvName]) {
          secretValue = process.env[secretEnvName];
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
  let indicatorId;
  try {
    debugMessage({
      message: `SecretsOps.pruneVersionsOfSecret: start`,
      state,
    });
    const secret = await readSecret({ secretId, state });
    const pruned = [];
    const versions = selectVersionsToPrune({
      secret,
      versions: await readVersionsOfSecret({ secretId, state }),
      keepLoaded,
      keepDeactivated,
    });
    indicatorId = createProgressIndicator({
      total: versions.length,
      message: `Pruning versions of secret ${secretId}...`,
      state,
    });
    for (const v of versions) {
      pruned.push(
        await getResult(
          resultCallback,
          `Failed to prune version ${v.version} of secret ${secretId}`,
          _deleteVersionOfSecret,
          { secretId, version: v.version, state }
        )
      );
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
    debugMessage({ message: `SecretsOps.pruneVersionsOfSecret: end`, state });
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
    throw new FrodoError(`Error pruning versions of secret ${secretId}`, error);
  }
}

// ── The ESV secrets as a file set ───────────────────────────────────────────────────────────────────────────────────
//
// One file for each secret, `esvs/secrets/<name>.json`. A file never holds the value of a secret: the value of each version (or
// of the secret, when only the active version is taken) is a placeholder, `${ESV_<ID>_<n>}` (or `${ESV_<ID>}`), which a push
// fills with the value that the caller supplies for that name. The id of a secret is the `_id` that its file holds and never the
// name of the file.
//
// The versions that a file holds are numbered from the oldest (`1`) to the newest, the destroyed ones left out, and the version
// that the tenant has active comes last. A push writes the versions in the order of their numbers, so the last one that it writes
// is the one that was active. When the tenant names none of those versions as active, the newest one that is not disabled comes
// last, and the split says so in a finding.

/** The folder of the secrets in a file set. */
const SECRETS_FOLDER = 'esvs/secrets';

/**
 * What the list functions of the engine need to know about the secrets: the folder, what an id looks like (one name, with no
 * prefix), and the type. A tenant has a few hundred secrets at most, so the type is bounded.
 */
const SECRETS_SPEC: ListSpec = {
  folder: SECRETS_FOLDER,
  idPrefix: '',
  type: { key: 'secrets', volume: 'bounded' },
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

/** The members of a version that a split reads: nothing else of it can reach a file. */
const VERSION_MEMBERS = ['version', 'status'] as const;

/** A version of a secret as a split reads it. */
type SecretVersionRead = { number: number; status: string };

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
 * The versions of one secret that its file holds, in the order of their numbers: the destroyed ones are left out, and the version
 * that the tenant has active comes last. When the active version is not one of them (there is none, it cannot be read, or it is
 * destroyed), the newest version that is not disabled comes last, with a notice; a secret that has no such version cannot be
 * written then. Only the members `version` and `status` of an entry are read, as plain values of the entry itself.
 * @param {unknown} answer what the tenant answered for the versions of the secret
 * @param {unknown} activeVersion the active version of the secret, as the list of the secrets has it
 * @returns {{ versions: SecretVersionRead[]; notice?: string } | SecretVersionsProblem} the versions, with a sentence when the last one is not one that the tenant named, or why they cannot be written
 */
function versionsOfSecretAnswer(
  answer: unknown,
  activeVersion: unknown
): { versions: SecretVersionRead[]; notice?: string } | SecretVersionsProblem {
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
    const number =
      copy === null ? undefined : versionNumberOf(ownMemberOf(copy, 'version'));
    const status = copy === null ? undefined : ownMemberOf(copy, 'status');
    if (number === undefined || typeof status !== 'string') {
      return {
        kind: 'unreadable',
        message:
          'one of its versions has no number and status that can be read',
      };
    }
    read.push({ number, status });
  }
  if (new Set(read.map(({ number }) => number)).size !== read.length) {
    return {
      kind: 'refused',
      message: 'two of its versions have the same number',
    };
  }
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
 * last and the secret has a finding of the kind `notice`; when every one of them is disabled then, the secret has no file.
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
 * read, in the order of their paths, and nothing else is listed or read. The id of a secret is the `_id` that its file holds,
 * never the name of the file, and it has to be one name that a request path can hold. The object of a result holds `_id`, the
 * members that the file has of `description`, `encoding` and `useInPlaceholders`, and `versions`, each with `version` and
 * `valueBase64`, in the order of their numbers; a file that has `valueBase64` gives it as the one version and its `versions` are
 * not looked at. A file that cannot be used is a result of its own, with its path for an id and the error, which never holds a
 * value or an id that the file holds: it is not JSON once its placeholders are filled, a placeholder has no value, the id is not
 * an id or is the id of another file, the file holds no `_id` of its own, `description` or `encoding` is there and is not a text,
 * `useInPlaceholders` is there and is not true or false, or it holds no version with a value: neither `valueBase64` nor
 * `versions`, an empty `valueBase64`, or a version without a number of its own or without a value.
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
  const reads = await mergeList({
    ...SECRETS_SPEC,
    reader,
    state,
    select: selector,
  });
  return reads.map((read) => {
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
}
