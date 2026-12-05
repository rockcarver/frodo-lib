import {
  createCircleOfTrust as _createCircleOfTrust,
  deleteCircleOfTrust as _deleteCircleOfTrust,
  getCircleOfTrust as _getCircleOfTrust,
  getCirclesOfTrust as _getCirclesOfTrust,
  updateCircleOfTrust as _updateCircleOfTrust,
  type CircleOfTrustSkeleton,
} from '../api/CirclesOfTrustApi';
import { type Saml2ProviderSkeleton } from '../api/Saml2Api';
import { type ScriptSkeleton } from '../api/ScriptApi';
import { State } from '../shared/State';
import {
  createProgressIndicator,
  debugMessage,
  stopProgressIndicator,
  updateProgressIndicator,
} from '../utils/Console';
import { getMetadata } from '../utils/ExportImportUtils';
import { getCurrentRealmName } from '../utils/ForgeRockUtils';
import { isOperationNotAvailable } from '../utils/OperationNotAvailableUtils';
import { FrodoError } from './FrodoError';
import {
  itemsOfPage,
  noteSkipped,
  wrapFailure,
} from './internal/OperationNotAvailable';
import { type ExportMetaData, type ResultCallback } from './OpsTypes';
import { readSaml2EntityIds } from './Saml2Ops';

export type CirclesOfTrust = {
  /**
   * Create an empty agent export template
   * @returns {CirclesOfTrustExportInterface} an empty agent export template
   */
  createCirclesOfTrustExportTemplate(): CirclesOfTrustExportInterface;
  /**
   * Read all circles of trust. A realm that the deployment does not offer circles of trust in (the root realm of a PingOne Advanced Identity Cloud tenant) fails with the error code OPERATION_NOT_AVAILABLE. An answer that is not a page of circles of trust, or a page that says that it is cut, fails as well.
   * @param {string[]} entityProviders filter by entity providers
   * @throws {FrodoError} with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer circles of trust; without a code if the request fails or the answer is not a page
   */
  readCirclesOfTrust(
    entityProviders?: string[]
  ): Promise<CircleOfTrustSkeleton[]>;
  /**
   * Read circle of trust
   * @param {string} cotId circle of trust id/name
   */
  readCircleOfTrust(cotId: string): Promise<CircleOfTrustSkeleton>;
  /**
   * Create circle of trust
   * @param {string} cotId circle of trust id/name
   * @param {CircleOfTrustSkeleton} cotData circle of trust data
   */
  createCircleOfTrust(
    cotId?: string,
    cotData?: CircleOfTrustSkeleton
  ): Promise<CircleOfTrustSkeleton>;
  /**
   * Update circle of trust
   * @param {string} cotId circle of trust id/name
   * @param cotData circle of trust data
   */
  updateCircleOfTrust(
    cotId: string,
    cotData: CircleOfTrustSkeleton
  ): Promise<CircleOfTrustSkeleton>;
  /**
   * Delete circle of trust
   * @param {string} cotId circle of trust id/name
   * @throws {FrodoError} If the circle of trust id leaves the route of the request. The request path guard of the library refuses it, and nothing is sent.
   */
  deleteCircleOfTrust(cotId: string): Promise<CircleOfTrustSkeleton>;
  /**
   * Delete circles of trust. A realm that the deployment does not offer circles of trust in is not an empty realm: nothing is deleted and the error carries the code OPERATION_NOT_AVAILABLE. An answer that is not a page of circles of trust, or a page that says it is cut, deletes nothing either: the function fails (it used to delete the circles of the first page of a cut answer).
   * @param {string[]} entityProviders filter by entity providers
   * @throws {FrodoError} With the code `OPERATION_NOT_AVAILABLE` if the realm does not offer circles of trust; without a code if they cannot be read or the answer is not a page. A circle of trust that the tenant lists with an id that leaves the route of the request is not deleted and counts as one that failed, as a delete that fails does: the request for it is refused.
   */
  deleteCirclesOfTrust(
    entityProviders?: string[]
  ): Promise<CircleOfTrustSkeleton[]>;
  /**
   * Export circle of trust
   * @param {string} cotId circle of trust id/name
   */
  exportCircleOfTrust(cotId: string): Promise<CirclesOfTrustExportInterface>;
  /**
   * Export all circles of trust. A deployment that does not offer them (PingOne Advanced Identity Cloud answers that the operation is not available) exports none and nothing is thrown; every other failure, including a credential without the scope it needs, throws. An answer that is not a page of circles of trust, or a page that says it is cut, exports nothing and throws (it used to export the first page of a cut answer).
   * @param {string[]} entityProviders filter by entity providers
   */
  exportCirclesOfTrust(
    entityProviders?: string[]
  ): Promise<CirclesOfTrustExportInterface>;
  /**
   * Import a circle of trust by id/name from file
   * @param {string} cotId Circle of trust id/name
   * @param {CirclesOfTrustExportInterface} importData Import data
   * @returns {Promise<CircleOfTrustSkeleton[]>} a promise resolving to the circle of trust object that was created or updated. Note: If the circle of trust already exists and does not need updating, null is returned.
   * @throws {FrodoError} With the code `OPERATION_NOT_AVAILABLE` if the realm does not offer SAML2 providers, whose entity ids the import needs to keep the trusted providers that exist.
   */
  importCircleOfTrust(
    cotId: string,
    importData: CirclesOfTrustExportInterface
  ): Promise<CircleOfTrustSkeleton>;
  /**
   * Import first circle of trust
   * @param {CirclesOfTrustExportInterface} importData Import data
   * @returns {Promise<CircleOfTrustSkeleton[]>} a promise resolving to the circle of trust object that was created or updated. Note: If the circle of trust already exists and does not need updating, null is returned.
   * @throws {FrodoError} With the code `OPERATION_NOT_AVAILABLE` if the realm does not offer SAML2 providers, whose entity ids the import needs to keep the trusted providers that exist.
   */
  importFirstCircleOfTrust(
    importData: CirclesOfTrustExportInterface
  ): Promise<CircleOfTrustSkeleton>;
  /**
   * Import all circles of trust
   * @param {CirclesOfTrustExportInterface} importData Import data
   * @param {string[]} entityProviders filter by entity providers
   * @param {ResultCallback<CircleOfTrustSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every circle of trust that was created or updated is passed to it as it happens (a failed circle of trust as an error that names it) and a failed circle of trust does not throw: the circles of trust that could be imported are returned. A circle of trust that is filtered out or does not need updating is not reported. Without it, the failures are collected and thrown as one error after every circle of trust was tried. Failing to read the entity providers always throws.
   * @returns {Promise<CircleOfTrustSkeleton[]>} a promise resolving to an array of circle of trust objects that were created or updated. Note: If a circle of trust already exists and does not need updating, it is omitted from the response array.
   * @throws {FrodoError} With the code `OPERATION_NOT_AVAILABLE` if the realm does not offer SAML2 providers, whose entity ids the import needs to keep the trusted providers that exist (also with a result callback).
   */
  importCirclesOfTrust(
    importData: CirclesOfTrustExportInterface,
    entityProviders?: string[],
    resultCallback?: ResultCallback<CircleOfTrustSkeleton>
  ): Promise<CircleOfTrustSkeleton[]>;
};

export default (state: State): CirclesOfTrust => {
  return {
    createCirclesOfTrustExportTemplate() {
      return createCirclesOfTrustExportTemplate({ state });
    },
    async readCirclesOfTrust(entityProviders: string[] = []) {
      return readCirclesOfTrust({ entityProviders, state });
    },
    async readCircleOfTrust(cotId: string) {
      return readCircleOfTrust({ cotId, state });
    },
    async createCircleOfTrust(cotId: string, cotData: CircleOfTrustSkeleton) {
      return createCircleOfTrust({ cotId, cotData, state });
    },
    async updateCircleOfTrust(cotId: string, cotData: CircleOfTrustSkeleton) {
      return updateCircleOfTrust({ cotId, cotData, state });
    },
    async deleteCircleOfTrust(cotId: string) {
      return deleteCircleOfTrust({ cotId, state });
    },
    async deleteCirclesOfTrust(
      entityProviders: string[] = []
    ): Promise<CircleOfTrustSkeleton[]> {
      return deleteCirclesOfTrust({ entityProviders, state });
    },
    async exportCircleOfTrust(cotId: string) {
      return exportCircleOfTrust({ cotId, state });
    },
    async exportCirclesOfTrust(entityProviders: string[] = []) {
      return exportCirclesOfTrust({ entityProviders, state });
    },
    async importCircleOfTrust(
      cotId: string,
      importData: CirclesOfTrustExportInterface
    ) {
      return importCircleOfTrust({ cotId, importData, state });
    },
    async importFirstCircleOfTrust(importData: CirclesOfTrustExportInterface) {
      return importFirstCircleOfTrust({ importData, state });
    },
    async importCirclesOfTrust(
      importData: CirclesOfTrustExportInterface,
      entityProviders: string[] = [],
      resultCallback?: ResultCallback<CircleOfTrustSkeleton>
    ): Promise<CircleOfTrustSkeleton[]> {
      return importCirclesOfTrust({
        importData,
        entityProviders,
        resultCallback,
        state,
      });
    },
  };
};

export interface CirclesOfTrustExportInterface {
  meta?: ExportMetaData;
  script: Record<string, ScriptSkeleton>;
  saml: {
    hosted: Record<string, Saml2ProviderSkeleton>;
    remote: Record<string, Saml2ProviderSkeleton>;
    metadata: Record<string, string[]>;
    cot: Record<string, CircleOfTrustSkeleton>;
  };
}

/**
 * Create an empty agent export template
 * @returns {CirclesOfTrustExportInterface} an empty agent export template
 */
export function createCirclesOfTrustExportTemplate({
  state,
}: {
  state: State;
}): CirclesOfTrustExportInterface {
  return {
    meta: getMetadata({ state }),
    script: {},
    saml: {
      hosted: {},
      remote: {},
      metadata: {},
      cot: {},
    },
  } as CirclesOfTrustExportInterface;
}

/**
 * Get circles of trust. A realm that the deployment does not offer circles of trust in answers with an error that carries the code `OPERATION_NOT_AVAILABLE`. An answer that is not a page of circles of trust, or a page that says that it is cut, fails as well, and an empty page is believed.
 * @throws {FrodoError} with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer circles of trust; without a code if the request fails or the answer is not a page
 */
export async function readCirclesOfTrust({
  entityProviders = [],
  state,
}: {
  entityProviders?: string[];
  state: State;
}): Promise<CircleOfTrustSkeleton[]> {
  try {
    debugMessage({
      message: `CirclesOfTrustOps.readCirclesOfTrust: start`,
      state,
    });
    let result = itemsOfPage<CircleOfTrustSkeleton>(
      await _getCirclesOfTrust({ state }),
      'circles of trust'
    );
    if (entityProviders.length) {
      debugMessage({
        message: `CirclesOfTrustOps.readCirclesOfTrust: filtering results to entity providers: ${entityProviders}`,
        state,
      });
      entityProviders = entityProviders.map((id) => `${id}|saml2`);
      result = result.filter((circleOfTrust) => {
        let hasEntityId = false;
        for (const trustedProvider of circleOfTrust.trustedProviders) {
          if (!hasEntityId && entityProviders.includes(trustedProvider)) {
            hasEntityId = true;
          }
        }
        return hasEntityId;
      });
    }
    debugMessage({
      message: `CirclesOfTrustOps.readCirclesOfTrust: end`,
      state,
    });
    return result;
  } catch (error) {
    throw wrapFailure(
      `Error reading ${getCurrentRealmName(state) + ' realm'} circles of trust`,
      error
    );
  }
}

/**
 * Get circle of trust
 * @param {string} cotId circle of trust id/name
 * @returns {Promise<CirclesOfTrustExportInterface>} a promise that resolves to an CirclesOfTrustExportInterface object
 */
export async function readCircleOfTrust({
  cotId,
  state,
}: {
  cotId: string;
  state: State;
}): Promise<CircleOfTrustSkeleton> {
  try {
    const response = await _getCircleOfTrust({ cotId, state });
    return response;
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} circle of trust ${cotId}`,
      error
    );
  }
}

/**
 * Create circle of trust
 * @param {string} cotId circle of trust id/name
 * @param {CircleOfTrustSkeleton} cotData circle of trust data
 * @returns {Promise<CirclesOfTrustExportInterface>} a promise that resolves to an CirclesOfTrustExportInterface object
 */
export async function createCircleOfTrust({
  cotId = undefined,
  cotData = {},
  state,
}: {
  cotId?: string;
  cotData?: CircleOfTrustSkeleton;
  state: State;
}): Promise<CircleOfTrustSkeleton> {
  if (cotId) cotData._id = cotId;
  try {
    const response = await _createCircleOfTrust({ cotData, state });
    return response;
  } catch (createError) {
    if (
      createError.response?.data?.code === 500 &&
      createError.response?.data?.message ===
        "Unable to update entity provider's circle of trust"
    ) {
      try {
        const response = await _updateCircleOfTrust({ cotId, cotData, state });
        return response;
      } catch (updateError) {
        throw new FrodoError(
          `Error creating ${getCurrentRealmName(state) + ' realm'} circle of trust ${cotId}`,
          updateError
        );
      }
    } else {
      throw new FrodoError(
        `Error creating ${getCurrentRealmName(state) + ' realm'} circle of trust ${cotId}`,
        createError
      );
    }
  }
}

/**
 * Update circle of trust
 * @param {string} cotId circle of trust id/name
 * @param {CircleOfTrustSkeleton} cotData circle of trust data
 * @returns {Promise<CircleOfTrustSkeleton>} a promise that resolves to an CircleOfTrustSkeleton object
 */
export async function updateCircleOfTrust({
  cotId,
  cotData,
  state,
}: {
  cotId: string;
  cotData: CircleOfTrustSkeleton;
  state: State;
}): Promise<CircleOfTrustSkeleton> {
  try {
    const response = await _updateCircleOfTrust({ cotId, cotData, state });
    return response || cotData;
  } catch (error) {
    if (
      error.response?.data?.code === 500 &&
      (error.response?.data?.message ===
        "Unable to update entity provider's circle of trust" ||
        error.response?.data?.message ===
          'An error occurred while updating the COT memberships')
    ) {
      try {
        const response = await _updateCircleOfTrust({ cotId, cotData, state });
        return response || cotData;
      } catch (error) {
        throw new FrodoError(
          `Error updating ${getCurrentRealmName(state) + ' realm'} circle of trust ${cotId}`,
          error
        );
      }
    } else {
      throw new FrodoError(
        `Error updating ${getCurrentRealmName(state) + ' realm'} circle of trust ${cotId}`,
        error
      );
    }
  }
}

/**
 * Delete circle of trust
 * @param {string} cotId circle of trust id/name
 * @returns {Promise<CirclesOfTrustExportInterface>} a promise that resolves to an CirclesOfTrustExportInterface object
 */
export async function deleteCircleOfTrust({
  cotId,
  state,
}: {
  cotId: string;
  state: State;
}): Promise<CircleOfTrustSkeleton> {
  try {
    const response = await _deleteCircleOfTrust({ cotId, state });
    return response;
  } catch (error) {
    throw new FrodoError(
      `Error deleting ${getCurrentRealmName(state) + ' realm'} circle of trust ${cotId}`,
      error
    );
  }
}

/**
 * Delete circles of trust. A realm that the deployment does not offer circles of trust in is not an empty realm: nothing is deleted and the error carries the code `OPERATION_NOT_AVAILABLE`. An answer that is not a page of circles of trust, or a page that says it is cut, deletes nothing either: the function fails (it used to delete the circles of the first page of a cut answer).
 * @returns {Promise<CirclesOfTrustExportInterface>} a promise that resolves to an CirclesOfTrustExportInterface object
 * @throws {FrodoError} with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer circles of trust; without a code if they cannot be read or the answer is not a page, or after all circles of trust are attempted, naming each one that failed
 */
export async function deleteCirclesOfTrust({
  entityProviders = [],
  state,
}: {
  entityProviders?: string[];
  state: State;
}): Promise<CircleOfTrustSkeleton[]> {
  const errors: Error[] = [];
  try {
    debugMessage({
      message: `CirclesOfTrustOps.deleteCirclesOfTrust: start`,
      state,
    });
    const deleted: CircleOfTrustSkeleton[] = [];
    const cots = await readCirclesOfTrust({ entityProviders, state });
    for (const cot of cots) {
      try {
        deleted.push(await deleteCircleOfTrust({ cotId: cot._id, state }));
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length > 0) {
      throw new FrodoError(
        `Error deleting ${getCurrentRealmName(state) + ' realm'} circles of trust`,
        errors
      );
    }
    debugMessage({
      message: `CirclesOfTrustOps.deleteCirclesOfTrust: end`,
      state,
    });
    return deleted;
  } catch (error) {
    // just re-throw previously caught errors
    if (errors.length > 0) {
      throw error;
    }
    // the circles could not be read: that error is the cause (with the code OPERATION_NOT_AVAILABLE if the realm does not offer them)
    throw wrapFailure(
      `Error deleting ${getCurrentRealmName(state) + ' realm'} circles of trust`,
      error
    );
  }
}

/**
 * Export circle of trust
 * @param {string} cotId circle of trust id/name
 * @returns {Promise<CirclesOfTrustExportInterface>} a promise that resolves to an CirclesOfTrustExportInterface object
 */
export async function exportCircleOfTrust({
  cotId,
  state,
}: {
  cotId: string;
  state: State;
}): Promise<CirclesOfTrustExportInterface> {
  try {
    debugMessage({
      message: `CirclesOfTrustOps.exportCircleOfTrust: start`,
      state,
    });
    const exportData = createCirclesOfTrustExportTemplate({ state });
    const cotData = await readCircleOfTrust({
      cotId,
      state,
    });
    exportData.saml.cot[cotData._id] = cotData;
    debugMessage({
      message: `CirclesOfTrustOps.exportCircleOfTrust: end`,
      state,
    });
    return exportData;
  } catch (error) {
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} circle of trust ${cotId}`,
      error
    );
  }
}

/**
 * Application export options
 */
export type CircleOfTrustExportOptions = {
  /**
   * Indicate progress
   */
  indicateProgress: boolean;
};

/**
 * Export circles of trust. A deployment that does not offer them (PingOne Advanced Identity Cloud answers that the operation is not available) exports none and nothing is thrown; every other failure, including a credential without the scope it needs, throws. An answer that is not a page of circles of trust, or a page that says it is cut, exports nothing and throws (it used to export the first page of a cut answer).
 * @returns {Promise<CirclesOfTrustExportInterface>} a promise that resolves to an CirclesOfTrustExportInterface object
 * @throws {FrodoError} If the circles of trust cannot be read for any other reason. The error carries the original error.
 */
export async function exportCirclesOfTrust({
  entityProviders = [],
  options = { indicateProgress: true },
  state,
}: {
  entityProviders?: string[];
  options?: CircleOfTrustExportOptions;
  state: State;
}): Promise<CirclesOfTrustExportInterface> {
  const exportData = createCirclesOfTrustExportTemplate({ state });
  try {
    debugMessage({
      message: `CirclesOfTrustOps.exportCirclesOfTrust: start`,
      state,
    });
    let indicatorId: string;
    const cots = await readCirclesOfTrust({ entityProviders, state });
    if (options.indicateProgress)
      indicatorId = createProgressIndicator({
        total: cots.length,
        message: `Exporting ${getCurrentRealmName(state) + ' realm'} circles of trust...`,
        state,
      });
    for (const cot of cots) {
      if (options.indicateProgress)
        updateProgressIndicator({
          id: indicatorId,
          message: `Exporting ${getCurrentRealmName(state) + ' realm'} circle of trust ${cot._id}`,
          state,
        });
      exportData.saml.cot[cot._id] = cot;
    }
    if (options.indicateProgress)
      stopProgressIndicator({
        id: indicatorId,
        message:
          cots.length > 1
            ? `Exported ${cots.length} ${getCurrentRealmName(state) + ' realm'} circles of trust.`
            : null,
        state,
      });
    debugMessage({
      message: `CirclesOfTrustOps.exportCirclesOfTrust: end`,
      state,
    });
    return exportData;
  } catch (error) {
    if (isOperationNotAvailable(error)) {
      // not an error: the deployment does not offer circles of trust, so there are none to export
      noteSkipped({
        error,
        caller: 'CirclesOfTrustOps.exportCirclesOfTrust',
        what: 'the circles of trust',
        state,
      });
      return exportData;
    } else {
      throw new FrodoError(
        `Error exporting ${getCurrentRealmName(state) + ' realm'} circles of trust`,
        error
      );
    }
  }
}

/**
 * Import a circle of trust by id/name from file
 * @param {String} cotId Circle of trust id/name
 * @param {CirclesOfTrustExportInterface} importData import data
 * @throws {FrodoError} with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer SAML2 providers, whose entity ids the import needs to keep the trusted providers that exist
 */
export async function importCircleOfTrust({
  cotId,
  importData,
  state,
}: {
  cotId: string;
  importData: CirclesOfTrustExportInterface;
  state: State;
}) {
  const imported = [];
  try {
    let response = null;
    for (const id of Object.keys(importData.saml.cot)) {
      if (id === cotId) {
        const validEntityIds = await readSaml2EntityIds({ state });
        const validProviders = validEntityIds.map((id) => `${id}|saml2`);
        const cotData = importData.saml.cot[id];
        delete cotData._rev;
        // only allow adding valid providers
        cotData.trustedProviders = validProviders.filter((value) =>
          cotData.trustedProviders.includes(value)
        );
        try {
          response = await createCircleOfTrust({ cotId, cotData, state });
          return response;
        } catch (createError) {
          if ((createError as FrodoError).httpStatus === 409) {
            debugMessage({
              message: `Circle of trust: ${cotId} already exists, updating...`,
              state,
            });
            const existingCot = await readCircleOfTrust({ cotId, state });
            debugMessage({
              message: `CirclesOfTrustOps.importCirclesOfTrust: Existing trusted providers for ${cotId}:\n${existingCot.trustedProviders
                .map((it) => it.split('|')[0])
                .join('\n')}.`,
              state,
            });
            const providers = [
              ...new Set([
                ...existingCot.trustedProviders,
                ...cotData.trustedProviders,
              ]),
            ];
            debugMessage({
              message: `CirclesOfTrustOps.importCirclesOfTrust: Merged trusted providers for ${cotId}:\n${providers
                .map((it) => it.split('|')[0])
                .join('\n')}.`,
              state,
            });
            if (providers.length > existingCot.trustedProviders.length) {
              existingCot.trustedProviders = providers;
              response = await updateCircleOfTrust({
                cotId,
                cotData: existingCot,
                state,
              });
              imported.push(id);
              return response;
            } else {
              debugMessage({
                message: `CirclesOfTrustOps.importCirclesOfTrust: No new trusted providers for ${cotId}.`,
                state,
              });
              imported.push(id);
              return existingCot;
            }
          } else {
            throw createError;
          }
        }
      }
    }
    if (imported.length == 0) {
      throw new FrodoError(`Import error:\n${cotId} not found in import data!`);
    }
  } catch (error) {
    // just re-throw our own errors
    if (imported.length == 0) {
      throw error;
    }
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} circle of trust ${cotId}`
    );
  }
}

/**
 * Import first circle of trust
 * @param {CirclesOfTrustExportInterface} importData import data
 * @throws {FrodoError} with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer SAML2 providers, whose entity ids the import needs to keep the trusted providers that exist
 */
export async function importFirstCircleOfTrust({
  importData,
  state,
}: {
  importData: CirclesOfTrustExportInterface;
  state: State;
}): Promise<CircleOfTrustSkeleton> {
  try {
    for (const cotId of Object.keys(importData.saml.cot)) {
      const validEntityIds = await readSaml2EntityIds({ state });
      const validProviders = validEntityIds.map((id) => `${id}|saml2`);
      const cotData = importData.saml.cot[cotId];
      delete cotData._rev;
      // only allow adding valid providers
      cotData.trustedProviders = validProviders.filter((value) =>
        cotData.trustedProviders.includes(value)
      );
      try {
        const response = await createCircleOfTrust({ cotId, cotData, state });
        return response;
      } catch (createError) {
        if ((createError as FrodoError).httpStatus === 409) {
          debugMessage({
            message: `Circle of trust: ${cotId} already exists, updating...`,
            state,
          });
          const existingCot = await readCircleOfTrust({ cotId, state });
          debugMessage({
            message: `CirclesOfTrustOps.importCirclesOfTrust: Existing trusted providers for ${cotId}:\n${existingCot.trustedProviders
              .map((it) => it.split('|')[0])
              .join('\n')}.`,
            state,
          });
          const providers = [
            ...new Set([
              ...existingCot.trustedProviders,
              ...cotData.trustedProviders,
            ]),
          ];
          debugMessage({
            message: `CirclesOfTrustOps.importCirclesOfTrust: Merged trusted providers for ${cotId}:\n${providers
              .map((it) => it.split('|')[0])
              .join('\n')}.`,
            state,
          });
          if (providers.length > existingCot.trustedProviders.length) {
            existingCot.trustedProviders = providers;
            const response = await updateCircleOfTrust({
              cotId,
              cotData: existingCot,
              state,
            });
            return response;
          } else {
            debugMessage({
              message: `CirclesOfTrustOps.importCirclesOfTrust: No new trusted providers for ${cotId}.`,
              state,
            });
            return existingCot;
          }
        } else {
          throw createError;
        }
      }
      break;
    }
  } catch (error) {
    throw wrapFailure(
      `Error importing first circle of trust into ${getCurrentRealmName(state) + ' realm'}`,
      error
    );
  }
  throw new FrodoError(`No circles of trust found in import data!`);
}

/**
 * Import circles of trust
 * Every circle of trust is tried: one that cannot be imported does not stop the others.
 * @param {string[]} entityProviders filter by entity providers
 * @param {CirclesOfTrustExportInterface} importData import data
 * @param {ResultCallback<CircleOfTrustSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every circle of trust that was created or updated is passed to it as it happens (a failed circle of trust as an error that names it) and a failed circle of trust does not throw: the circles of trust that could be imported are returned. A circle of trust that is filtered out or does not need updating is not reported. Without it, the failures are collected and thrown as one error after every circle of trust was tried. Failing to read the entity providers always throws.
 * @returns {Promise<CircleOfTrustSkeleton[]>} the circles of trust that were created or updated
 * @throws {FrodoError} with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer SAML2 providers, whose entity ids the import needs to keep the trusted providers that exist (also with a result callback)
 */
export async function importCirclesOfTrust({
  entityProviders = [],
  importData,
  resultCallback = void 0,
  state,
}: {
  entityProviders?: string[];
  importData: CirclesOfTrustExportInterface;
  resultCallback?: ResultCallback<CircleOfTrustSkeleton>;
  state: State;
}): Promise<CircleOfTrustSkeleton[]> {
  const responses: CircleOfTrustSkeleton[] = [];
  const errors = [];
  try {
    entityProviders = entityProviders.map((id) => `${id}|saml2`);
    const validEntityIds = await readSaml2EntityIds({ state });
    const validProviders = validEntityIds.map((id) => `${id}|saml2`);
    for (const cotId of Object.keys(importData.saml.cot)) {
      let imported: CircleOfTrustSkeleton;
      let failure: Error;
      try {
        const cotData: CircleOfTrustSkeleton = importData.saml.cot[cotId];
        delete cotData._rev;
        // apply filter and merge logic
        if (entityProviders.length) {
          // only allow filtering for valid providers
          entityProviders = validProviders.filter((value) =>
            entityProviders.includes(value)
          );
          // determine if cot import candidate matches entity providers filter
          let hasEntityId = false;
          for (const trustedProvider of cotData.trustedProviders) {
            if (!hasEntityId && entityProviders.includes(trustedProvider)) {
              hasEntityId = true;
            }
          }
          if (hasEntityId) {
            try {
              const response = await createCircleOfTrust({
                cotId,
                cotData,
                state,
              });
              imported = response;
            } catch (createError) {
              if ((createError as FrodoError).httpStatus === 409) {
                debugMessage({
                  message: `Circle of trust: ${cotId} already exists, updating...`,
                  state,
                });
                const existingCot = await readCircleOfTrust({ cotId, state });
                debugMessage({
                  message: `CirclesOfTrustOps.importCirclesOfTrust: Existing trusted providers for ${cotId}:\n${existingCot.trustedProviders
                    .map((it) => it.split('|')[0])
                    .join('\n')}.`,
                  state,
                });
                const providers = [
                  ...new Set([
                    ...existingCot.trustedProviders,
                    ...entityProviders,
                  ]),
                ];
                debugMessage({
                  message: `CirclesOfTrustOps.importCirclesOfTrust: Updated trusted providers for ${cotId}:\n${providers
                    .map((it) => it.split('|')[0])
                    .join('\n')}.`,
                  state,
                });
                if (providers.length > existingCot.trustedProviders.length) {
                  existingCot.trustedProviders = providers;
                  const response = await updateCircleOfTrust({
                    cotId,
                    cotData: existingCot,
                    state,
                  });
                  imported = response;
                } else {
                  debugMessage({
                    message: `CirclesOfTrustOps.importCirclesOfTrust: No new trusted providers for ${cotId}.`,
                    state,
                  });
                }
              } else {
                throw createError;
              }
            }
          }
        }
        // import unfiltered but merge if existing cot
        else {
          // only allow adding valid providers
          cotData.trustedProviders = validProviders.filter((value) =>
            cotData.trustedProviders.includes(value)
          );
          try {
            const response = await createCircleOfTrust({
              cotId,
              cotData,
              state,
            });
            imported = response;
          } catch (createError) {
            if ((createError as FrodoError).httpStatus === 409) {
              debugMessage({
                message: `Circle of trust: ${cotId} already exists, updating...`,
                state,
              });
              const existingCot = await readCircleOfTrust({ cotId, state });
              debugMessage({
                message: `CirclesOfTrustOps.importCirclesOfTrust: Existing trusted providers for ${cotId}:\n${existingCot.trustedProviders
                  .map((it) => it.split('|')[0])
                  .join('\n')}.`,
                state,
              });
              const providers = [
                ...new Set([
                  ...existingCot.trustedProviders,
                  ...cotData.trustedProviders,
                ]),
              ];
              debugMessage({
                message: `CirclesOfTrustOps.importCirclesOfTrust: Merged trusted providers for ${cotId}:\n${providers
                  .map((it) => it.split('|')[0])
                  .join('\n')}.`,
                state,
              });
              if (providers.length > existingCot.trustedProviders.length) {
                existingCot.trustedProviders = providers;
                const response = await updateCircleOfTrust({
                  cotId,
                  cotData: existingCot,
                  state,
                });
                imported = response;
              } else {
                debugMessage({
                  message: `CirclesOfTrustOps.importCirclesOfTrust: No new trusted providers for ${cotId}.`,
                  state,
                });
              }
            } else {
              throw createError;
            }
          }
        }
      } catch (error) {
        debugMessage({
          message: `Error ${error.response?.status} creating/updating ${getCurrentRealmName(state) + ' realm'} circle of trust: ${error.response?.data?.message}`,
          state,
        });
        failure = error;
      }
      if (failure) {
        if (resultCallback) {
          resultCallback(
            new FrodoError(
              `Error importing ${getCurrentRealmName(state) + ' realm'} circle of trust ${cotId}`,
              failure
            ),
            undefined
          );
        } else {
          errors.push(failure);
        }
      } else if (imported) {
        responses.push(imported);
        if (resultCallback) resultCallback(undefined, imported);
      }
    }
    if (errors.length > 0) {
      throw new FrodoError(
        `Error importing ${getCurrentRealmName(state) + ' realm'} circles of trust`,
        errors
      );
    }
    return responses;
  } catch (error) {
    // just re-throw previously caught errors
    if (errors.length > 0) {
      throw error;
    }
    throw wrapFailure(
      `Error importing ${getCurrentRealmName(state) + ' realm'} circles of trust`,
      error
    );
  }
}
