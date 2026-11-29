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
import { FrodoError } from '../FrodoError';
import { decrypt, decryptMap, isEncrypted } from '../IdmCryptoOps';
import { evaluateScript } from '../IdmScriptOps';
import { assertRequestSegment } from '../internal/RequestPathIds';
import { ExportMetaData, ResultCallback } from '../OpsTypes';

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
   * @throws {FrodoError} If the secret id is not one name (it is empty, `.` or `..`, or holds a slash, a backslash, `?`, `#`, `%`, a control character or a lone surrogate, or starts or ends with a blank). Nothing is requested then.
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
   * @throws {FrodoError} If the secret id or the version is not one name (it is empty, `.` or `..`, or holds a slash, a backslash, `?`, `#`, `%`, a control character or a lone surrogate, or starts or ends with a blank). Nothing is requested then.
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
   * @throws {FrodoError} If the secret id is not one name (it is empty, `.` or `..`, or holds a slash, a backslash, `?`, `#`, `%`, a control character or a lone surrogate, or starts or ends with a blank). Nothing is requested then. A version that the tenant lists with a number that is not one name is not deleted and counts as one that failed.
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
      // the facade calls the api layer, which does not check the id: it is checked here
      assertRequestSegment(secretId, 'secret id');
      return _deleteSecret({ secretId, state });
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
      // the facade calls the api layer, which does not check the ids: they are checked here
      assertRequestSegment(secretId, 'secret id');
      assertRequestSegment(version, 'secret version');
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
  assertRequestSegment(secretId, 'secret id');
  try {
    debugMessage({ message: `SecretsOps.deleteSecret: start`, state });
    const response = await _deleteSecret({ secretId, state });
    debugMessage({ message: `SecretsOps.deleteSecret: end`, state });
    return response;
  } catch (error) {
    throw new FrodoError(`Error deleting secret ${secretId}`, error);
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
 * Deletes one version of a secret, with the version as the tenant listed it. The version goes into the path of the request, so it is
 * checked here: a version that is not one name is refused before the request is sent, and is one failed version of a prune.
 * @param {object} params structured and named parameters
 * @param {string} params.secretId the id of the secret
 * @param {string} params.version the version, as listed
 * @param {State} params.state state object
 * @returns {Promise<VersionOfSecretSkeleton>} the deleted version
 * @throws {FrodoError} if the secret id or the version is not one name
 */
async function deleteListedVersionOfSecret({
  secretId,
  version,
  state,
}: {
  secretId: string;
  version: string;
  state: State;
}): Promise<VersionOfSecretSkeleton> {
  // the secret id was checked when the prune began
  assertRequestSegment(version, 'secret version');
  return _deleteVersionOfSecret({ secretId, version, state });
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
  // the secret id and the versions go into the path of the requests that delete the versions: they are checked before anything is read
  assertRequestSegment(secretId, 'secret id');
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
          deleteListedVersionOfSecret,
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
