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
import Constants from '../shared/Constants';
import { State } from '../shared/State';
import {
  createProgressIndicator,
  debugMessage,
  stopProgressIndicator,
  updateProgressIndicator,
} from '../utils/Console';
import { getMetadata } from '../utils/ExportImportUtils';
import { buildFileSet, type FileSetReader } from '../utils/FileSetUtils';
import { getCurrentRealmName } from '../utils/ForgeRockUtils';
import { isOperationNotAvailable } from '../utils/OperationNotAvailableUtils';
import { listedIdOf } from '../utils/RequestPathUtils';
import { FrodoError } from './FrodoError';
import {
  mergeAndWriteRealmList,
  mergeRealmList,
  ownMemberOf,
  ownNameOf,
  ownPlainMember,
  readAndSplitRealmList,
  realmOrderOf,
  realmsOfTree,
  refusalOfListId,
  selectionOf,
  splitRealmList,
  statusWords,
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
  wrapFailure,
} from './internal/OperationNotAvailable';
import {
  type ConfigTypeDescriptor,
  type ExportMetaData,
  type PullResult,
  type PushOutcome,
  type ResultCallback,
} from './OpsTypes';
import { getRealms } from './RealmOps';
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
  /**
   * Pull the circles of trust of every realm (or of one realm, or the ones that are named) as a file set. The file set holds one file for each circle of trust, `realms/<realm folder>/realm-config/saml/COT/<name>.json`, where the folder of the root realm is `root`, and owns that folder of every realm that was read, also when the realm has no circle of trust. The name of a file is the id of the circle of trust, made into a name that a file can have. The pull lists the circles of a realm with `readCirclesOfTrust`, one request for each realm. With a selection it reads each named circle with `readCircleOfTrust`, no list is read, a realm that the selection does not name is not read, and the set owns no folder, so that a caller that cleans owned folders removes nothing that the selection did not name. The file is the circle of trust as the tenant answers it, with its `_rev`, without the modified properties, with the keys in order and every `${` escaped, so that a push reads it as text. What cannot be read or written is a finding and not an error, so one bad entry does not stop the others: a circle whose id is not one name or holds `${` (no request is sent for it), one that cannot be read, one that leaves no file name, and one whose file name another circle has (the id that sorts first keeps it, also on a file system that ignores case). A realm that cannot be read (also because the answer is not a page or is cut) is a finding that names its folder, and the other realms are still pulled; it owns no folder. A realm that the deployment does not offer circles of trust in is a `notice` finding and owns no folder, the root realm of a Cloud deployment is never read, and a list of realms that cannot be read is one `unreadable` finding that names the list (`realms`). The id of a finding is `<realm folder>/<id>`, and `<realm folder>` for a finding about the realm. Nothing is written: the caller writes the file set where it wants it.
   * @param {string} realm Optional. The one realm to pull; every realm of the deployment when it is left out
   * @param {Record<string, string[]>} select Optional. The ids of the circles of trust to read, for each realm; the list is not read, each circle is read by its id, and a realm that it does not name is not read. An id that no circle of trust of the realm has, or that is not one name, is a finding for it. A selection that is not an object of lists of texts (a getter, a list with a hole, a revoked `Proxy`) is one `refused` finding and no request is sent; it counts only as a plain value of its own
   * @returns {Promise<PullResult>} a promise resolving to the file set and the findings of the pull: what was not put into it, and what the caller should be told
   */
  pullCirclesOfTrustConfig(
    realm?: string,
    select?: Record<string, string[]>
  ): Promise<PullResult>;
  /**
   * Push the circles of trust from a file set: for every realm that the file set has a folder for (or the one that was asked for), list the folder `realms/<realm folder>/realm-config/saml/COT` through the reader, read every file of it whose name ends in `.json` (no other file is read), fill its placeholders (`${NAME}`) with the values that the state holds (and, when the switch of the state for it is on, with the variables of the process), and write each circle of trust. The entity ids of the SAML2 providers of a realm are read once, with `readSaml2EntityIds`, before the first write of the realm: a member (`<entity id>|saml2`) that is not a provider of the realm is left out, so push the providers first. A circle is created with `createCircleOfTrust`, which writes it with an update, members of the file included, when the server answers that it cannot update the circle of trust of a provider (as the import does). When the circle exists (the server answers 409) it is read with `readCircleOfTrust` and the members of the file that it lacks are added with `updateCircleOfTrust`: a member is never removed and nothing else of an existing circle is changed (its description and status stay as they are). `_rev` is not sent. The id of a circle is the `_id` that its file holds and never the name of the file; it has to be one name and must not hold `${`. A file that cannot be used, a file whose `trustedProviders` is not a list of texts, and a circle that the tenant refuses are the error of their outcome, and the others are written; the error holds the status and the answer of the tenant and not the request that was sent. For the same circles the requests are those of `importCirclesOfTrust`, the import that this push replaces. A realm that the deployment does not offer SAML2 providers in receives nothing: one outcome for it says so. The circles are written in the order of their ids, realm by realm. The root realm of a Cloud deployment is not visited. The id of an outcome is `<realm folder>/<id>`, or the path of the file when it could not be used.
   * @param {FileSetReader} reader the reader of the file set
   * @param {string} realm Optional. The one realm to push; every realm that the file set has a folder for when it is left out
   * @param {'realm-name' | 'folder-name'} realmOrder Optional. The order in which the realms of the file set are visited when no one realm was asked for: `realm-name` is the order of the names of the realms (the root realm first), which is the default, and `folder-name` is the order of the names of the folders below `realms`
   * @returns {Promise<PushOutcome[]>} a promise resolving to one outcome for each circle of trust file, realm by realm
   * @throws {FrodoError} if the reader cannot list the folder `realms`, or `realmOrder` is none of the two orders
   */
  pushCirclesOfTrustConfig(
    reader: FileSetReader,
    realm?: string,
    realmOrder?: 'realm-name' | 'folder-name'
  ): Promise<PushOutcome[]>;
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
    async pullCirclesOfTrustConfig(
      realm?: string,
      select?: Record<string, string[]>
    ): Promise<PullResult> {
      return pullCirclesOfTrustConfig({ realm, select, state });
    },
    async pushCirclesOfTrustConfig(
      reader: FileSetReader,
      realm?: string,
      realmOrder?: RealmOrder
    ): Promise<PushOutcome[]> {
      return pushCirclesOfTrustConfig({ reader, realm, realmOrder, state });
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

// ── The circles of trust as a file set ──────────────────────────────────────────────────────────────────────────────
//
// A type that is visited by realm: one folder of files for each realm, `realms/<realm folder>/realm-config/saml/COT`, one
// file for each circle of trust, the whole circle with its `_rev`. The functions for a realm are the engine's. What this type
// tells them: where the files are, that an id is one name, that the files keep `_rev` and not the modified properties, that a
// circle is read by its id when it is named, and what a write is: the members that the realm lacks are left out, the circle is
// created, and one that exists only gets the members that it lacks.

/**
 * The circles of trust in the registry of the configuration types. The type is dynamic and is visited by realm. Its
 * `importOrder` is 1000 plus its `exportOrder`, as for every type that is not static. The type exists on every deployment.
 */
export const circlesOfTrustConfigType: ConfigTypeDescriptor = {
  key: 'saml-circles-of-trust',
  scope: 'realm',
  isStatic: false,
  deployments: ['cloud', 'forgeops', 'classic'],
  exportOrder: 385,
  importOrder: 1385,
  pull: pullCirclesOfTrustConfig,
  push: pushCirclesOfTrustConfig,
};

/**
 * What the engine needs to know about the folder of the circles of trust of a realm: where it is, and that an id is one name.
 * A file is called after its id as it is, unless the id is not one name of a file.
 */
const circlesOfTrustSpecOf: RealmSpecOf = ({ realmFolder }) => ({
  folder: `realms/${realmFolder}/realm-config/saml/COT`,
  idPrefix: '',
  type: circlesOfTrustConfigType,
});

/**
 * The entries that hold an id of their own: an entry that holds none (an id of the prototype chain, a getter, a value that
 * cannot be read) is nothing that can be written, and the split reports it as an entry without an id.
 * @param {unknown[]} entries what the tenant answered, one entry for each circle of trust
 * @returns {unknown[]} the entries in their order, each that holds no id of its own replaced by `null`
 */
function withOwnId(entries: unknown[]): unknown[] {
  return entries.map((entry) =>
    listedIdOf(entry) === undefined ? null : entry
  );
}

/**
 * Split the circles of trust that a tenant answered into a file set: one file for each circle of trust in the folder of its
 * realm (see `pullCirclesOfTrustConfig`). Pure: it reads no tenant and no file, and prints nothing. The answers are not changed.
 * @param {Record<string, unknown[]>} circles the circles of trust of each realm, as the tenant answered them
 * @returns {PullResult} the file set, and the findings (the ids are `<realm folder>/<id>`)
 */
export function splitCirclesOfTrustConfig({
  circles,
}: {
  circles: Record<string, unknown[]>;
}): PullResult {
  return splitRealmList({
    answers: Object.entries(circles).map(([realm, objects]) => ({
      realm,
      read: { lists: [{ objects: withOwnId(objects) }] },
    })),
    specOf: circlesOfTrustSpecOf,
    keepRev: true,
    keepModifiedProperties: false,
  });
}

/**
 * Merge a file set back into the circles of trust of every realm that it has a folder for: the `.json` files of the folder of
 * each realm are read, in the order of their paths, and nothing else is listed or read. The id of a circle of trust is the
 * `_id` that its file holds, never the name of the file. A file that cannot be used (also one without an id, with an id that
 * holds `${`, or with the id of an earlier file in the same or another case) is a result of its own with its path and the
 * error, which never holds the id. Pure but for what the reader reads.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} realm Optional. The one realm to read; every realm that the file set has a folder for when it is left out
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<Record<string, ListRead[]>>} the files of each realm, with the circle of trust of each file that could be used
 * @throws {FrodoError} if the reader cannot list the folder `realms`
 */
export async function mergeCirclesOfTrustConfig({
  reader,
  realm,
  state,
}: {
  reader: FileSetReader;
  realm?: string;
  state: State;
}): Promise<Record<string, ListRead[]>> {
  const realms = await mergeRealmList({
    reader,
    realm,
    specOf: circlesOfTrustSpecOf,
    state,
  });
  return Object.fromEntries(
    realms.map((files) => [
      files.realm,
      files.lists.flatMap((list) => list.reads),
    ])
  );
}

/**
 * The ids of the circles of trust that a pull was asked for, for each realm, copied once from the selection of the caller. Only
 * what the selection holds as plain values of its own is read: a getter, a list with a hole, an entry that is no text and a
 * value that cannot be read are refused. A realm whose list is `undefined` is left out.
 * @param {unknown} select what the caller gave
 * @returns {Map<string, string[]> | undefined} the ids of each realm without repeats, or undefined when the selection is refused
 */
function circleIdsOfSelection(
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

/**
 * What a read of the circles of trust of one realm gives the engine: the list of the realm, or each of the named circles by its
 * id. An id that is not one name is refused before any request; a circle that cannot be read is one that is reported, and the
 * others are read. A realm that the deployment does not offer circles of trust in (its list fails with the code
 * `OPERATION_NOT_AVAILABLE`) answers that it does not offer them.
 * @param {string[]} ids Optional. The ids to read in the realm; the list of the realm is read when it is left out
 * @param {State} state the state, which is set to the realm
 * @returns {Promise<RealmRead>} the circles of trust, and the ones that were not read
 */
async function readCirclesOfTrustOfRealm({
  ids,
  state,
}: {
  ids?: string[];
  state: State;
}): Promise<RealmRead> {
  if (ids === undefined) {
    try {
      const circles = await readCirclesOfTrust({ entityProviders: [], state });
      return { lists: [{ objects: withOwnId(circles) }] };
    } catch (error) {
      if (!isOperationNotAvailable(error)) throw error;
      noteSkipped({
        error,
        caller: 'CirclesOfTrustOps.pullCirclesOfTrustConfig',
        what: 'the circles of trust of the realm',
        state,
      });
      return { offered: false };
    }
  }
  const objects: unknown[] = [];
  const failed: RealmObjectFailure[] = [];
  for (const id of ids) {
    // a request is never sent for an id that is not one name: it is the finding that the split would give for it
    const refusal = refusalOfListId(id, '');
    if (refusal) {
      failed.push({ kind: 'refused', id, message: refusal.message });
      continue;
    }
    try {
      objects.push(await readCircleOfTrust({ cotId: id, state }));
    } catch (error) {
      failed.push({
        id,
        message: `it could not be read from the tenant${statusWords(error)}`,
      });
    }
  }
  return { lists: [{ objects: withOwnId(objects), failed }] };
}

/**
 * Pull the circles of trust: for every realm that is visited, list the circles of trust or read the named ones (in the realm),
 * and split them. A read of the list that fails is the finding of its realm and gives no file set for it: an empty file set
 * would own the folder, and a caller that cleans an owned folder would remove every circle of trust that it holds.
 * @param {string} realm Optional. The one realm to pull; every realm of the deployment when it is left out
 * @param {Record<string, string[]>} select Optional. The ids of the circles of trust to read, for each realm (see the facade method `pullCirclesOfTrustConfig`). It counts only when the options hold it themselves
 * @param {State} state the state
 * @returns {Promise<PullResult>} the file set, and the findings
 */
export async function pullCirclesOfTrustConfig(options: {
  realm?: string;
  select?: Record<string, string[]>;
  state: State;
}): Promise<PullResult> {
  const { realm, state } = options;
  const select = selectionOf(options);
  const ids = select === undefined ? undefined : circleIdsOfSelection(select);
  if (select !== undefined && ids === undefined) {
    return {
      fileSet: buildFileSet({ files: [], ownedFolders: [] }),
      findings: [
        {
          kind: 'refused',
          message:
            'the selection is not an object that holds a list of ids for each realm',
        },
      ],
    };
  }
  return readAndSplitRealmList({
    realm,
    selectedRealms: ids === undefined ? undefined : [...ids.keys()],
    // the name that the realm holds itself: one without a name of its own is a finding, and no request is sent for it
    realmNames: async () =>
      (await getRealms({ state })).map((r) => ownNameOf(r) as string),
    readRealm: (visit) =>
      readCirclesOfTrustOfRealm({
        ids: ids === undefined ? undefined : (ids.get(visit) ?? []),
        state,
      }),
    specOf: circlesOfTrustSpecOf,
    keepRev: true,
    keepModifiedProperties: false,
    partial: ids !== undefined,
    state,
  });
}

/**
 * The trusted providers that the file of a circle of trust holds. A file without the member has none to write.
 * @param {Record<string, unknown>} circle the circle of trust of the file
 * @returns {string[] | undefined} the members, or undefined when the file holds no list
 * @throws {FrodoError} if the file holds something that is not a list of texts
 */
function trustedProvidersOfFile(
  circle: Record<string, unknown>
): string[] | undefined {
  const held = ownMemberOf(circle, 'trustedProviders');
  if (held === undefined) return undefined;
  if (!Array.isArray(held) || !held.every((m) => typeof m === 'string')) {
    throw new FrodoError(
      'The trusted providers of the file are not a list of texts.'
    );
  }
  return held as string[];
}

/**
 * Add to a circle of trust that exists the members that it lacks. A member that it holds is never removed and nothing else of
 * it is changed. Nothing is written when it lacks none.
 * @param {string} cotId the id of the circle of trust
 * @param {string[]} members the members that the file holds and the realm has
 * @param {State} state the state, which is set to the realm
 * @throws {FrodoError} if the circle of trust cannot be read or written, or its members are not a list
 */
async function addTrustedProviders({
  cotId,
  members,
  state,
}: {
  cotId: string;
  members: string[];
  state: State;
}): Promise<void> {
  const existing = objectOfAnswer<CircleOfTrustSkeleton>(
    await readCircleOfTrust({ cotId, state }),
    'circle of trust'
  );
  const held = ownMemberOf(existing, 'trustedProviders') ?? [];
  if (!Array.isArray(held)) {
    throw new FrodoError(
      'The trusted providers of the circle of trust that exists are not a list.'
    );
  }
  const added = members.filter((member) => !held.includes(member));
  if (added.length === 0) return;
  existing.trustedProviders = [...(held as string[]), ...added];
  await updateCircleOfTrust({ cotId, cotData: existing, state });
}

/**
 * Push the circles of trust: merge the files of the folder of every realm and write each circle of trust, one after the other,
 * in the order of the ids. The entity ids of the SAML2 providers of a realm are read once, before the first write of the realm
 * (a failure of the read is the error of each circle of the realm, and a realm that does not offer providers receives none). A
 * member that is not a provider of the realm is left out. A circle of trust that exists only gets the members that it lacks.
 * The push takes no result callback: the outcomes say how it ended.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} realm Optional. The one realm to push; every realm that the file set has a folder for when it is left out
 * @param {RealmOrder} realmOrder Optional. The order of the realms when no one realm was asked for (see the facade method `pushCirclesOfTrustConfig`). It counts only when the options hold it themselves
 * @param {State} state the state
 * @returns {Promise<PushOutcome[]>} one outcome for each file
 * @throws {FrodoError} if the reader cannot list the folder `realms`, or `realmOrder` is none of the two orders
 */
export async function pushCirclesOfTrustConfig(options: {
  reader: FileSetReader;
  realm?: string;
  realmOrder?: RealmOrder;
  state: State;
}): Promise<PushOutcome[]> {
  const { reader, realm, state } = options;
  const order = realmOrderOf(options);
  // the members that each realm has, asked once for the realm, before the first write of it
  const providersOfRealm = new Map<string, Promise<string[]>>();
  const providersOf = (visit: string): Promise<string[]> => {
    let providers = providersOfRealm.get(visit);
    if (providers === undefined) {
      providers = readSaml2EntityIds({ state }).then((entityIds) =>
        entityIds.map((entityId) => `${entityId}|saml2`)
      );
      providersOfRealm.set(visit, providers);
    }
    return providers;
  };
  const write = async ({
    realm: visit,
    id,
    object,
  }: {
    realm: string;
    id: string;
    object: Record<string, unknown>;
  }): Promise<void> => {
    // an `_id` that only the prototype chain holds is not the file's
    if (!Object.hasOwn(object, '_id')) {
      throw new FrodoError('The file holds no _id.');
    }
    const members = trustedProvidersOfFile(object);
    const providers = await providersOf(visit);
    // what is sent, made once from what the file holds itself: the members of the file that are providers of the realm, or no
    // member at all for a file without the list. Nothing reads them back from the circle, whose prototype chain is not the file
    let sent: string[] | undefined;
    if (members !== undefined) {
      const wanted = new Set(members);
      sent = providers.filter((provider) => wanted.has(provider));
    }
    const circle: CircleOfTrustSkeleton = {
      ...(object as CircleOfTrustSkeleton),
    };
    delete circle._rev;
    if (sent !== undefined) circle.trustedProviders = sent;
    try {
      await createCircleOfTrust({ cotId: id, cotData: circle, state });
    } catch (error) {
      if ((error as FrodoError).httpStatus !== 409) throw error;
      await addTrustedProviders({ cotId: id, members: sent ?? [], state });
    }
  };
  // the engine has one order of realms, so the realms are listed here, in the order that was asked for, and pushed one at a time
  const realms =
    realm && realm !== Constants.DEFAULT_REALM_KEY
      ? [realm]
      : await realmsOfTree(reader, order);
  const outcomes: PushOutcome[] = [];
  for (const visit of realms) {
    // the engine takes the key of the default realm for every realm: a folder of that name is no realm
    if (visit === Constants.DEFAULT_REALM_KEY) {
      outcomes.push({
        id: visit,
        error: new FrodoError(
          'It is not the name of a realm: a request is never sent for it.'
        ),
      });
      continue;
    }
    outcomes.push(
      ...(await mergeAndWriteRealmList({
        reader,
        realm: visit,
        specOf: circlesOfTrustSpecOf,
        // a realm that does not offer providers receives no circle: one outcome for it says so, and it is no failure. Any
        // other failure of the question is left to the write of each file, which reports it
        isOffered: async () => {
          try {
            await providersOf(state.getRealm());
          } catch (error) {
            if (isOperationNotAvailable(error)) {
              noteSkipped({
                error,
                caller: 'CirclesOfTrustOps.pushCirclesOfTrustConfig',
                what: 'the circles of trust of the realm',
                state,
              });
              return false;
            }
          }
          return true;
        },
        state,
        write,
      }))
    );
  }
  return outcomes;
}
