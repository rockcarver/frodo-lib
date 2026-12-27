import { type ScriptSkeleton } from '../api/ScriptApi';
import {
  getSocialIdentityProviders as _getSocialIdentityProviders,
  putProviderByTypeAndId as _putProviderByTypeAndId,
  deleteProviderByTypeAndId,
  type SocialIdpSkeleton,
} from '../api/SocialIdentityProvidersApi';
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
  convertBase64TextToArray,
  convertTextArrayToBase64,
  getMetadata,
} from '../utils/ExportImportUtils';
import { getCurrentRealmName } from '../utils/ForgeRockUtils';
import {
  readValidAttributesToRepair,
  repairKeepsAMember,
} from '../utils/InvalidAttributeUtils';
import { FrodoError } from './FrodoError';
import {
  itemsOfPage,
  skipWhenNotAvailable,
  wrapFailure,
} from './internal/OperationNotAvailable';
import { type ExportMetaData, type ResultCallback } from './OpsTypes';
import { readScript, updateScript } from './ScriptOps';

export type Idp = {
  /**
   * Read all social identity providers. A realm that the deployment does not offer social identity providers in (the root realm of a PingOne Advanced Identity Cloud tenant) is not a realm without providers: the call fails with the error code OPERATION_NOT_AVAILABLE instead of answering an empty list. An answer that is not a list of providers, and a list that says it is cut, fail as well. A service account that is not allowed to list them in the root realm of a Cloud tenant still gets an empty list.
   * @returns {Promise<SocialIdpSkeleton[]>} a promise that resolves to an array of social identity providers
   * @throws {FrodoError} with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer social identity providers; without a code if the request fails, the answer is not a list of providers, or the list was cut
   */
  readSocialIdentityProviders(): Promise<SocialIdpSkeleton[]>;
  /**
   * Read social identity provider
   * @param {string} providerId identity provider id/name
   * @returns {Promise<SocialIdpSkeleton>} a promise that resolves a social identity provider object
   */
  readSocialIdentityProvider(providerId: string): Promise<SocialIdpSkeleton>;
  /**
   * Create social identity provider
   * @param {string} providerType identity provider type
   * @param {string} providerId identity provider id/name
   * @param {SocialIdpSkeleton} providerData identity provider data
   * @returns {Promise<SocialIdpSkeleton>} a promise that resolves a social identity provider object
   */
  createSocialIdentityProvider(
    providerType: string,
    providerId: string,
    providerData: SocialIdpSkeleton
  ): Promise<SocialIdpSkeleton>;
  /**
   * Update or create social identity provider. When the server refuses the provider with "Invalid attribute specified." and names the attributes it accepts, the other attributes are left out of the provider object that was passed in, and it is sent once more. A list that names no attribute (an empty list), or that is not a list of names, is not used: nothing is left out, nothing is sent a second time, and the error of the first request is the cause of the error that is thrown. The same holds for a list that names none of the attributes of the provider except its `_id`, `_type` and `_rev`: the provider would be sent with nothing of what the caller gave.
   * @param {string} providerType identity provider type
   * @param {string} providerId identity provider id/name
   * @param {SocialIdpSkeleton} providerData identity provider data
   * @returns {Promise<SocialIdpSkeleton>} a promise that resolves a social identity provider object
   */
  updateSocialIdentityProvider(
    providerType: string,
    providerId: string,
    providerData: SocialIdpSkeleton
  ): Promise<SocialIdpSkeleton>;
  /**
   * Delete all social identity providers. A realm that the deployment does not offer social identity providers in (the root realm of a PingOne Advanced Identity Cloud tenant) is not an empty realm: nothing is deleted and the error carries the code OPERATION_NOT_AVAILABLE.
   * @returns {Promise<SocialIdpSkeleton[]>} a promise that resolves to an array of social identity provider objects
   * @throws {FrodoError} With the code `OPERATION_NOT_AVAILABLE` if the realm does not offer social identity providers. A provider that the tenant lists with an id that leaves the route of the request is not deleted and counts as one that failed, as a delete that fails does: the request for it is refused.
   */
  deleteSocialIdentityProviders(): Promise<SocialIdpSkeleton[]>;
  /**
   * Delete social identity provider
   * @param {string} providerId social identity provider id/name
   * @returns {Promise<SocialIdpSkeleton>} a promise that resolves a social identity provider object
   * @throws {FrodoError} If the provider id leaves the route of the request. The request path guard of the library refuses it, and nothing is sent.
   */
  deleteSocialIdentityProvider(providerId: string): Promise<SocialIdpSkeleton>;
  /**
   * Export social identity provider
   * @param {string} providerId provider id/name
   * @returns {Promise<SocialProviderExportInterface>} a promise that resolves to a SocialProviderExportInterface object
   */
  exportSocialIdentityProvider(
    providerId: string
  ): Promise<SocialProviderExportInterface>;
  /**
   * Export all social identity providers. A realm that the deployment does not offer social identity providers in (the root realm of a PingOne Advanced Identity Cloud tenant) has none to export: the result holds none, and nothing is reported.
   * @param {SocialIdentityProviderExportOptions} options export options
   * @param {ResultCallback<SocialIdpSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every provider is passed to it as it happens (a failed provider as an error that names it) and a failed provider does not throw: the providers that could be exported are returned. Without it, the failures are collected and thrown as one error after every provider was tried. Failing to read the providers always throws.
   * @returns {Promise<SocialProviderExportInterface>} a promise that resolves to a SocialProviderExportInterface object
   */
  exportSocialIdentityProviders(
    options?: SocialIdentityProviderExportOptions,
    resultCallback?: ResultCallback<SocialIdpSkeleton>
  ): Promise<SocialProviderExportInterface>;
  /**
   * Import social identity provider
   * @param {string} providerId provider id/name
   * @param {SocialProviderExportInterface} importData import data
   * @param {SocialIdentityProviderImportOptions} options import options
   * @returns {Promise<SocialIdpSkeleton>} a promise resolving to a social identity provider object
   */
  importSocialIdentityProvider(
    providerId: string,
    importData: SocialProviderExportInterface,
    options: SocialIdentityProviderImportOptions
  ): Promise<SocialIdpSkeleton>;
  /**
   * Import first social identity provider
   * @param {SocialProviderExportInterface} importData import data
   * @param {SocialIdentityProviderImportOptions} options import options
   * @returns {Promise<SocialIdpSkeleton>} a promise resolving to a social identity provider object
   */
  importFirstSocialIdentityProvider(
    importData: SocialProviderExportInterface,
    options: SocialIdentityProviderImportOptions
  ): Promise<SocialIdpSkeleton>;
  /**
   * Import all social identity providers. Every provider is tried: a provider that cannot be imported does not stop the others.
   * @param {SocialProviderExportInterface} importData import data
   * @param {SocialIdentityProviderImportOptions} options import options
   * @param {ResultCallback<SocialIdpSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every provider is passed to it as it happens (a failed provider as an error that names it, with the reasons nested) and a failed provider does not throw: the providers that could be imported are returned. A provider whose script could not be imported is a failed provider, although the provider itself may have been written. Without it, the failures are collected and thrown as one error after every provider was tried.
   * @returns {Promise<SocialIdpSkeleton[]>} a promise resolving to an array of social identity provider objects
   */
  importSocialIdentityProviders(
    importData: SocialProviderExportInterface,
    options: SocialIdentityProviderImportOptions,
    resultCallback?: ResultCallback<SocialIdpSkeleton>
  ): Promise<SocialIdpSkeleton[]>;
};

export default (state: State): Idp => {
  return {
    async readSocialIdentityProviders() {
      return readSocialIdentityProviders({ state });
    },
    async readSocialIdentityProvider(providerId: string) {
      return readSocialIdentityProvider({ providerId, state });
    },
    async createSocialIdentityProvider(
      providerType: string,
      providerId: string,
      providerData: SocialIdpSkeleton
    ) {
      return createSocialIdentityProvider({
        providerType,
        providerId,
        providerData,
        state,
      });
    },
    async updateSocialIdentityProvider(
      providerType: string,
      providerId: string,
      providerData: SocialIdpSkeleton
    ) {
      return updateSocialIdentityProvider({
        providerType,
        providerId,
        providerData,
        state,
      });
    },
    async deleteSocialIdentityProviders(): Promise<SocialIdpSkeleton[]> {
      return deleteSocialIdentityProviders({ state });
    },
    async deleteSocialIdentityProvider(
      providerId: string
    ): Promise<SocialIdpSkeleton> {
      return deleteSocialIdentityProvider({ providerId, state });
    },
    async exportSocialIdentityProvider(
      providerId: string
    ): Promise<SocialProviderExportInterface> {
      return exportSocialIdentityProvider({ providerId, state });
    },
    async exportSocialIdentityProviders(
      options: SocialIdentityProviderExportOptions = {
        deps: true,
        useStringArrays: true,
      },
      resultCallback?: ResultCallback<SocialIdpSkeleton>
    ): Promise<SocialProviderExportInterface> {
      return exportSocialIdentityProviders({ options, resultCallback, state });
    },
    async importSocialIdentityProvider(
      providerId: string,
      importData: SocialProviderExportInterface,
      options: SocialIdentityProviderImportOptions = { deps: true }
    ): Promise<SocialIdpSkeleton> {
      return importSocialIdentityProvider({
        providerId,
        importData,
        options,
        state,
      });
    },
    async importFirstSocialIdentityProvider(
      importData: SocialProviderExportInterface,
      options: SocialIdentityProviderImportOptions = { deps: true }
    ): Promise<SocialIdpSkeleton> {
      return importFirstSocialIdentityProvider({ importData, options, state });
    },
    async importSocialIdentityProviders(
      importData: SocialProviderExportInterface,
      options: SocialIdentityProviderImportOptions = { deps: true },
      resultCallback: ResultCallback<SocialIdpSkeleton> = undefined
    ): Promise<SocialIdpSkeleton[]> {
      return importSocialIdentityProviders({
        importData,
        options,
        resultCallback,
        state,
      });
    },
  };
};

/**
 * Social identity provider export options
 */
export interface SocialIdentityProviderExportOptions {
  /**
   * Use string arrays to store multi-line text in scripts.
   */
  useStringArrays: boolean;
  /**
   * Include any dependencies (scripts).
   */
  deps: boolean;
}

/**
 * Social identity provider import options
 */
export interface SocialIdentityProviderImportOptions {
  /**
   * Include any dependencies (scripts).
   */
  deps: boolean;
}

export interface SocialProviderExportInterface {
  meta?: ExportMetaData;
  script: Record<string, ScriptSkeleton>;
  idp: Record<string, SocialIdpSkeleton>;
}

/**
 * Create an empty idp export template
 * @returns {SocialProviderExportInterface} an empty idp export template
 */
function createIdpExportTemplate({
  state,
}: {
  state: State;
}): SocialProviderExportInterface {
  return {
    meta: getMetadata({ state }),
    script: {},
    idp: {},
  } as SocialProviderExportInterface;
}

/**
 * Get all social identity providers. A realm that the deployment does not offer social identity providers in answers with an error that carries the code `OPERATION_NOT_AVAILABLE`, not with an empty list.
 * @returns {Promise} a promise that resolves to an object containing an array of social identity providers
 * @throws {FrodoError} with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer social identity providers; without a code if the request fails, the answer is not a page of providers, or the page says that it is cut
 */
export async function readSocialIdentityProviders({
  state,
}: {
  state: State;
}): Promise<SocialIdpSkeleton[]> {
  try {
    return itemsOfPage<SocialIdpSkeleton>(
      await _getSocialIdentityProviders({ state }),
      'social identity providers'
    );
  } catch (error) {
    if (
      // service accounts don't have access to social idps in root realm in AIC
      state.getDeploymentType() === Constants.CLOUD_DEPLOYMENT_TYPE_KEY &&
      error.response?.status === 403 &&
      state.getUseBearerTokenForAmApis() &&
      getCurrentRealmName(state) === '/'
    ) {
      return [];
    } else {
      throw wrapFailure(
        `Error reading ${getCurrentRealmName(state) + ' realm'} providers`,
        error
      );
    }
  }
}

/**
 * Read social identity provider
 * @param {string} providerId social identity provider id/name
 * @returns {Promise<SocialIdpSkeleton>} a promise that resolves a social identity provider object
 */
export async function readSocialIdentityProvider({
  providerId,
  state,
}: {
  providerId: string;
  state: State;
}): Promise<SocialIdpSkeleton> {
  try {
    const response = await readSocialIdentityProviders({ state });
    const foundProviders = response.filter(
      (provider) => provider._id === providerId
    );
    switch (foundProviders.length) {
      case 1:
        return foundProviders[0];
      case 0:
        throw new FrodoError(`Not found`);
      default:
        throw new FrodoError(`Multiple providers found`);
    }
  } catch (error) {
    throw wrapFailure(
      `Error reading ${getCurrentRealmName(state) + ' realm'} provider ${providerId}`,
      error
    );
  }
}

export async function createSocialIdentityProvider({
  providerType,
  providerId,
  providerData,
  errorIfExists = true,
  state,
}: {
  providerType: string;
  providerId: string;
  providerData: SocialIdpSkeleton;
  errorIfExists?: boolean;
  state: State;
}): Promise<SocialIdpSkeleton> {
  debugMessage({
    message: `IdpOps.createSocialIdentityProvider: start`,
    state,
  });
  let result: SocialIdpSkeleton;
  try {
    result = await readSocialIdentityProvider({ providerId, state });
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
  } catch (error) {
    try {
      result = await updateSocialIdentityProvider({
        providerType,
        providerId,
        providerData,
        state,
      });
      debugMessage({
        message: `IdpOps.createSocialIdentityProvider: end`,
        state,
      });
      return result;
    } catch (error) {
      throw new FrodoError(
        `Error creating ${getCurrentRealmName(state) + ' realm'} provider ${providerId}`,
        error
      );
    }
  }
  if (errorIfExists) {
    throw new FrodoError(
      `${getCurrentRealmName(state) + ' realm'} provider ${providerId} already exists`
    );
  }
  return result;
}

/**
 * Update or create social identity provider. When the server refuses the provider with "Invalid attribute specified."
 * and names the attributes it accepts, the other attributes are left out of the provider object that was passed in, and
 * it is sent once more. A list that names no attribute (an empty list), or that is not a list of names, is not used:
 * nothing is left out, nothing is sent a second time, and the error of the first request is the cause of the error
 * that is thrown. The same holds for a list that names none of the attributes of the provider except its `_id`,
 * `_type` and `_rev`: the provider would be sent with nothing of what the caller gave.
 * @param {string} providerType identity provider type
 * @param {string} providerId identity provider id/name
 * @param {SocialIdpSkeleton} providerData identity provider data
 * @returns {Promise<SocialIdpSkeleton>} a promise that resolves a social identity provider object
 */
export async function updateSocialIdentityProvider({
  providerType,
  providerId,
  providerData,
  state,
}: {
  providerType: string;
  providerId: string;
  providerData: SocialIdpSkeleton;
  state: State;
}): Promise<SocialIdpSkeleton> {
  debugMessage({
    message: `IdpOps.updateSocialIdentityProvider: start`,
    state,
  });
  try {
    const response = await _putProviderByTypeAndId({
      type: providerType,
      id: providerId,
      providerData,
      state,
    });
    debugMessage({
      message: `IdpOps.updateSocialIdentityProvider: end`,
      state,
    });
    return response;
  } catch (error) {
    // the attributes that the server named as valid, only if a repair may rely on them (a non-empty list of names)
    const validAttributes = readValidAttributesToRepair(error.response);
    if (
      error.response?.status === 500 &&
      error.response?.data?.message ===
        'Unable to update SMS config: Data validation failed for the attribute, Redirect after form post URL'
    ) {
      providerData['redirectAfterFormPostURI'] = '';
      try {
        await _putProviderByTypeAndId({
          type: providerType,
          id: providerId,
          providerData,
          state,
        });
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
      } catch (importError2) {
        throw new FrodoError(`Error updating provider ${providerId}`, error);
      }
    } else if (
      error.response?.status === 400 &&
      error.response?.data?.message === 'Invalid attribute specified.' &&
      validAttributes &&
      // a list that names none of the attributes of the provider would send it with nothing but its id and type
      repairKeepsAMember(providerData, validAttributes)
    ) {
      for (const attribute of Object.keys(providerData)) {
        if (!validAttributes.includes(attribute)) {
          if (state.getVerbose())
            printMessage({
              message: `\nRemoving invalid attribute: ${attribute}`,
              type: 'warn',
              newline: false,
              state,
            });
          delete providerData[attribute];
        }
      }
      if (state.getVerbose())
        printMessage({ message: '\n', type: 'warn', newline: false, state });
      try {
        const response = await _putProviderByTypeAndId({
          type: providerType,
          id: providerId,
          providerData,
          state,
        });
        debugMessage({
          message: `IdpOps.updateSocialIdentityProvider: end (after retry)`,
          state,
        });
        return response;
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
      } catch (importError2) {
        throw new FrodoError(`Error updating provider ${providerId}`, error);
      }
    } else {
      // unhandleable error
      throw new FrodoError(
        `Error updating ${getCurrentRealmName(state) + ' realm'} provider ${providerId}`,
        error
      );
    }
  }
}

/**
 * Delete all social identity providers. A realm that the deployment does not offer social identity providers in is not an empty realm: nothing is deleted and the error carries the code `OPERATION_NOT_AVAILABLE`.
 * @returns {Promise<SocialIdpSkeleton[]>} a promise that resolves to an array of social identity provider objects
 */
export async function deleteSocialIdentityProviders({
  state,
}: {
  state: State;
}): Promise<SocialIdpSkeleton[]> {
  debugMessage({
    message: `IdpOps.deleteSocialProviders: start`,
    state,
  });
  const result: SocialIdpSkeleton[] = [];
  const errors = [];
  try {
    const providers = await readSocialIdentityProviders({ state });
    for (const provider of providers) {
      try {
        debugMessage({
          message: `IdpOps.deleteSocialProviders: '${provider._id}'`,
          state,
        });
        result.push(
          await deleteSocialIdentityProvider({
            providerId: provider._id,
            state,
          })
        );
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length > 0) {
      throw new FrodoError(`Error deleting providers`, errors);
    }
    debugMessage({
      message: `IdpOps.deleteSocialProviders: end`,
      state,
    });
    return result;
  } catch (error) {
    // re-throw previously caught errors
    if (errors.length > 0) {
      throw error;
    }
    throw wrapFailure(
      `Error deleting ${getCurrentRealmName(state) + ' realm'} providers`,
      error
    );
  }
}

/**
 * Delete social identity provider by id
 * @param {String} providerId social identity provider id/name
 * @returns {Promise} a promise that resolves a social identity provider object
 */
export async function deleteSocialIdentityProvider({
  providerId,
  state,
}: {
  providerId: string;
  state: State;
}): Promise<SocialIdpSkeleton> {
  try {
    const response = await readSocialIdentityProviders({ state });
    const foundProviders = response.filter(
      (provider) => provider._id === providerId
    );
    switch (foundProviders.length) {
      case 1:
        return await deleteProviderByTypeAndId({
          type: foundProviders[0]._type._id,
          providerId: foundProviders[0]._id,
          state,
        });
      case 0:
        throw new Error(`Not found`);
      default:
        throw new Error(`Multiple providers found`);
    }
  } catch (error) {
    throw wrapFailure(
      `Error deleting ${getCurrentRealmName(state) + ' realm'} provider ${providerId}`,
      error
    );
  }
}

/**
 * Export social provider by id
 * @param {string} providerId provider id/name
 * @returns {Promise<SocialProviderExportInterface>} a promise that resolves to a SocialProviderExportInterface object
 */
export async function exportSocialIdentityProvider({
  providerId,
  state,
}: {
  providerId: string;
  state: State;
}): Promise<SocialProviderExportInterface> {
  try {
    debugMessage({ message: `IdpOps.exportSocialProvider: start`, state });
    const idpData = await readSocialIdentityProvider({ providerId, state });
    const exportData = createIdpExportTemplate({ state });
    exportData.idp[idpData._id] = idpData;
    if (idpData.transform) {
      try {
        const scriptData = await readScript({
          scriptId: idpData.transform,
          state,
        });
        scriptData.script = convertBase64TextToArray(
          scriptData.script as string
        );
        exportData.script[idpData.transform] = scriptData;
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
      } catch (error) {
        throw new FrodoError(
          `Error reading ${getCurrentRealmName(state) + ' realm'} script ${idpData.transform}`
        );
      }
    }
    debugMessage({ message: `IdpOps.exportSocialProvider: end`, state });
    return exportData;
  } catch (error) {
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} provider ${providerId}`,
      error
    );
  }
}

/**
 * Export all providers
 * Every provider is tried: a provider that cannot be exported does not stop the others. A realm that the deployment does not offer social identity providers in has none to export: the result holds none.
 * @param {SocialIdentityProviderExportOptions} options export options
 * @param {ResultCallback<SocialIdpSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every provider is passed to it as it happens (a failed provider as an error that names it) and a failed provider does not throw: the providers that could be exported are returned. Without it, the failures are collected and thrown as one error after every provider was tried. Failing to read the providers always throws.
 * @returns {Promise<SocialProviderExportInterface>} a promise that resolves to a SocialProviderExportInterface object
 */
export async function exportSocialIdentityProviders({
  options = { deps: true, useStringArrays: true },
  resultCallback = void 0,
  state,
}: {
  options?: SocialIdentityProviderExportOptions;
  resultCallback?: ResultCallback<SocialIdpSkeleton>;
  state: State;
}): Promise<SocialProviderExportInterface> {
  const errors: Error[] = [];
  let indicatorId: string;
  try {
    const exportData = createIdpExportTemplate({ state });
    // a realm that does not offer social identity providers has none to export
    const allIdpsData = await skipWhenNotAvailable({
      run: () => readSocialIdentityProviders({ state }),
      fallback: [] as SocialIdpSkeleton[],
      caller: 'IdpOps.exportSocialIdentityProviders',
      what: 'reading the social identity providers',
      state,
    });
    indicatorId = createProgressIndicator({
      total: allIdpsData.length,
      message: `Exporting ${getCurrentRealmName(state) + ' realm'} providers`,
      state,
    });
    for (const idpData of allIdpsData) {
      let scriptData: ScriptSkeleton;
      let failure: FrodoError;
      try {
        updateProgressIndicator({
          id: indicatorId,
          message: `Exporting ${getCurrentRealmName(state) + ' realm'} provider ${idpData._id}`,
          state,
        });
        if (options.deps && idpData.transform) {
          scriptData = await readScript({
            scriptId: idpData.transform,
            state,
          });
          if (options.useStringArrays) {
            scriptData.script = convertBase64TextToArray(
              scriptData.script as string
            );
          }
        }
      } catch (error) {
        failure = new FrodoError(
          `Error exporting ${getCurrentRealmName(state) + ' realm'} provider ${idpData._id}`,
          error
        );
      }
      if (failure) {
        // a provider without its script is not a complete export of the provider
        if (resultCallback) {
          resultCallback(failure, undefined);
        } else {
          errors.push(failure);
        }
      } else {
        exportData.idp[idpData._id] = idpData;
        if (scriptData) exportData.script[idpData.transform] = scriptData;
        if (resultCallback) resultCallback(undefined, idpData);
      }
    }
    if (errors.length > 0) {
      throw new FrodoError(
        `Error exporting ${getCurrentRealmName(state) + ' realm'} dependencies`,
        errors
      );
    }
    stopProgressIndicator({
      id: indicatorId,
      message: `${allIdpsData.length} ${getCurrentRealmName(state) + ' realm'} providers exported.`,
      state,
    });
    return exportData;
  } catch (error) {
    stopProgressIndicator({
      id: indicatorId,
      message: `Error exporting ${getCurrentRealmName(state) + ' realm'} providers`,
      status: 'fail',
      state,
    });
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} providers`,
      error
    );
  }
}

/**
 * Import social identity provider
 * @param {string} providerId provider id/name
 * @param {SocialProviderExportInterface} importData import data
 * @param {SocialIdentityProviderImportOptions} options import options
 * @returns {Promise<SocialIdpSkeleton>} a promise resolving to a social identity provider object
 */
export async function importSocialIdentityProvider({
  providerId,
  importData,
  options = { deps: true },
  state,
}: {
  providerId: string;
  importData: SocialProviderExportInterface;
  options?: SocialIdentityProviderImportOptions;
  state: State;
}): Promise<SocialIdpSkeleton> {
  let response = null;
  const errors = [];
  const imported = [];
  for (const idpId of Object.keys(importData.idp)) {
    if (idpId === providerId) {
      try {
        if (options.deps && importData.idp[idpId].transform) {
          try {
            const scriptId = importData.idp[idpId].transform as string;
            const scriptData = importData.script[scriptId as string];
            if (scriptId && scriptData) {
              scriptData.script = convertTextArrayToBase64(
                scriptData.script as string[]
              );
              await updateScript({ scriptId, scriptData, state });
            }
          } catch (error) {
            errors.push(error);
          }
        }
        response = await updateSocialIdentityProvider({
          providerType: importData.idp[idpId]._type._id,
          providerId: idpId,
          providerData: importData.idp[idpId],
          state,
        });
        imported.push(idpId);
      } catch (error) {
        errors.push(error);
      }
    }
  }
  if (errors.length > 0) {
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} provider ${providerId}`,
      errors
    );
  }
  if (0 === imported.length) {
    throw new FrodoError(
      `${getCurrentRealmName(state) + ' realm'} provider ${providerId} not found in import data`
    );
  }
  return response;
}

/**
 * Import first social identity provider
 * @param {SocialProviderExportInterface} importData import data
 * @param {SocialIdentityProviderImportOptions} options import options
 * @returns {Promise<SocialIdpSkeleton>} a promise resolving to a social identity provider object
 */
export async function importFirstSocialIdentityProvider({
  importData,
  options = { deps: true },
  state,
}: {
  importData: SocialProviderExportInterface;
  options?: SocialIdentityProviderImportOptions;
  state: State;
}): Promise<SocialIdpSkeleton> {
  let response = null;
  const errors = [];
  const imported = [];
  for (const idpId of Object.keys(importData.idp)) {
    try {
      if (options.deps && importData.idp[idpId].transform) {
        try {
          const scriptId = importData.idp[idpId].transform as string;
          const scriptData = importData.script[scriptId as string];
          if (scriptId && scriptData) {
            scriptData.script = convertTextArrayToBase64(
              scriptData.script as string[]
            );
            await updateScript({ scriptId, scriptData, state });
          }
        } catch (error) {
          errors.push(error);
        }
      }
      response = await updateSocialIdentityProvider({
        providerType: importData.idp[idpId]._type._id,
        providerId: idpId,
        providerData: importData.idp[idpId],
        state,
      });
      imported.push(idpId);
    } catch (error) {
      errors.push(error);
    }
    break;
  }
  if (errors.length > 0) {
    throw new FrodoError(
      `Error importing first ${getCurrentRealmName(state) + ' realm'} provider`,
      errors
    );
  }
  if (0 === imported.length) {
    throw new FrodoError(`No providers found in import data`);
  }
  return response;
}

/**
 * Import all social identity providers. Every provider is tried: a provider that cannot be imported does not stop the others.
 * @param {SocialProviderExportInterface} importData import data
 * @param {SocialIdentityProviderImportOptions} options import options
 * @param {ResultCallback<SocialIdpSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every provider is passed to it as it happens (a failed provider as an error that names it, with the reasons nested) and a failed provider does not throw: the providers that could be imported are returned. A provider whose script could not be imported is a failed provider, although the provider itself may have been written. Without it, the failures are collected and thrown as one error after every provider was tried.
 * @returns {Promise<SocialIdpSkeleton[]>} a promise resolving to an array of social identity provider objects
 * @throws {FrodoError} If one or more providers cannot be imported and there is no result callback. The error carries the nested errors of the failed providers.
 */
export async function importSocialIdentityProviders({
  importData,
  options = { deps: true },
  resultCallback = undefined,
  state,
}: {
  importData: SocialProviderExportInterface;
  options?: SocialIdentityProviderImportOptions;
  resultCallback?: ResultCallback<SocialIdpSkeleton>;
  state: State;
}): Promise<SocialIdpSkeleton[]> {
  const response = [];
  const errors = [];
  for (const idpId of Object.keys(importData.idp)) {
    // what went wrong with this provider: the script, then the provider itself
    const failures: unknown[] = [];
    let imported: SocialIdpSkeleton;
    try {
      if (
        options.deps &&
        importData.idp[idpId].transform &&
        importData.script
      ) {
        try {
          const scriptId = importData.idp[idpId].transform as string;
          const scriptData = { ...importData.script[scriptId as string] };
          if (scriptId && scriptData) {
            scriptData.script = convertTextArrayToBase64(
              scriptData.script as string[]
            );
            await updateScript({ scriptId, scriptData, state });
          }
        } catch (error) {
          failures.push(error);
        }
      }
      imported = await updateSocialIdentityProvider({
        providerType: importData.idp[idpId]._type._id,
        providerId: idpId,
        providerData: importData.idp[idpId],
        state,
      });
    } catch (error) {
      failures.push(error);
    }
    // the callback is called outside the try: an exception of the callback must
    // not be taken for a failed import and reported a second time
    if (failures.length === 0) {
      response.push(imported);
      if (resultCallback) resultCallback(undefined, imported);
    } else if (resultCallback) {
      resultCallback(
        new FrodoError(
          `Error importing ${getCurrentRealmName(state) + ' realm'} provider ${idpId}`,
          failures as Error[]
        ),
        undefined
      );
    } else {
      errors.push(...failures);
    }
  }
  if (errors.length > 0) {
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} providers`,
      errors
    );
  }
  return response;
}

// Deprecated

/**
 * Import provider by id/name
 * @param {string} providerId provider id/name
 * @param {SocialProviderExportInterface} importData import data
 * @returns {Promise<boolean>} a promise resolving to true if successful, false otherwise
 */
export async function importSocialProvider({
  providerId,
  importData,
  state,
}: {
  providerId: string;
  importData: SocialProviderExportInterface;
  state: State;
}): Promise<boolean> {
  for (const idpId of Object.keys(importData.idp)) {
    if (idpId === providerId) {
      const scriptId = importData.idp[idpId].transform as string;
      const scriptData = importData.script[scriptId as string];
      if (scriptId && scriptData) {
        scriptData.script = convertTextArrayToBase64(
          scriptData.script as string[]
        );
        await updateScript({ scriptId, scriptData, state });
      }
      await updateSocialIdentityProvider({
        providerType: importData.idp[idpId]._type._id,
        providerId: idpId,
        providerData: importData.idp[idpId],
        state,
      });
      return true;
    }
  }
  return false;
}

/**
 * Import first provider
 * @param {SocialProviderExportInterface} importData import data
 * @returns {Promise<boolean>} a promise resolving to true if successful, false otherwise
 */
export async function importFirstSocialProvider({
  importData,
  state,
}: {
  importData: SocialProviderExportInterface;
  state: State;
}): Promise<boolean> {
  for (const idpId of Object.keys(importData.idp)) {
    const scriptId = importData.idp[idpId].transform as string;
    const scriptData = importData.script[scriptId as string];
    if (scriptId && scriptData) {
      scriptData.script = convertTextArrayToBase64(
        scriptData.script as string[]
      );
      await updateScript({ scriptId, scriptData, state });
    }
    await updateSocialIdentityProvider({
      providerType: importData.idp[idpId]._type._id,
      providerId: idpId,
      providerData: importData.idp[idpId],
      state,
    });
    return true;
  }
  return false;
}

/**
 * Import all providers
 * @param {SocialProviderExportInterface} importData import data
 * @returns {Promise<boolean>} a promise resolving to true if successful, false otherwise
 */
export async function importSocialProviders({
  importData,
  state,
}: {
  importData: SocialProviderExportInterface;
  state: State;
}): Promise<boolean> {
  let outcome = true;
  for (const idpId of Object.keys(importData.idp)) {
    try {
      const scriptId = importData.idp[idpId].transform as string;
      const scriptData = { ...importData.script[scriptId as string] };
      if (scriptId && scriptData) {
        scriptData.script = convertTextArrayToBase64(
          scriptData.script as string[]
        );
        await updateScript({ scriptId, scriptData, state });
      }
      await updateSocialIdentityProvider({
        providerType: importData.idp[idpId]._type._id,
        providerId: idpId,
        providerData: importData.idp[idpId],
        state,
      });
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
    } catch (error) {
      outcome = false;
    }
  }
  return outcome;
}
