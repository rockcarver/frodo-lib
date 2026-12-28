import {
  deleteSoftwarePublisher as _deleteSoftwarePublisher,
  getSoftwarePublishers as _getSoftwarePublishers,
  putSoftwarePublisher as _putSoftwarePublisher,
  type SoftwarePublisherSkeleton,
} from '../api/OAuth2SoftwarePublisherApi';
import { State } from '../shared/State';
import { debugMessage } from '../utils/Console';
import { getMetadata } from '../utils/ExportImportUtils';
import { getCurrentRealmName } from '../utils/ForgeRockUtils';
import { type AgentExportInterface } from './AgentOps';
import { FrodoError } from './FrodoError';
import { routeAgentSection } from './internal/AgentSectionRouting';
import { isAgentTypeOffered } from './internal/AgentTypeHelpers';
import { itemsOfPage, wrapFailure } from './internal/OperationNotAvailable';
import { type ExportMetaData, type ResultCallback } from './OpsTypes';

export type OAuth2SoftwarePublisher = {
  /**
   * Create an empty software publisher export template
   * @returns {SoftwarePublisherExportInterface} an empty software publisher export template
   */
  createSoftwarePublisherExportTemplate(): SoftwarePublisherExportInterface;
  /**
   * Find out whether the realm offers software publishers. The answer comes from the agent type list of the deployment; a realm that the deployment does not offer agents in answers false.
   * @param {boolean} refreshCache true to ask the server again before answering. Default: false.
   * @returns {Promise<boolean>} a promise that resolves to true if the realm offers the agent type SoftwarePublisher and false otherwise
   */
  isSoftwarePublisherAvailable(refreshCache?: boolean): Promise<boolean>;
  /**
   * Read all software publishers of the realm, sorted by id. A software publisher is a trust anchor: a software statement that it signs is accepted when a client registers itself. A realm that does not offer software publishers has none: the result is empty and no request for publishers is made.
   * @returns {Promise<SoftwarePublisherSkeleton[]>} a promise that resolves to an array of software publisher objects
   */
  readSoftwarePublishers(): Promise<SoftwarePublisherSkeleton[]>;
  /**
   * Read a software publisher. It is picked from the list of the realm, and only the one whose id is exactly the given id.
   * @param {string} publisherId software publisher id
   * @returns {Promise<SoftwarePublisherSkeleton>} a promise that resolves to a software publisher object
   * @throws {FrodoError} if the realm has no publisher with that id
   */
  readSoftwarePublisher(
    publisherId: string
  ): Promise<SoftwarePublisherSkeleton>;
  /**
   * Delete all software publishers of the realm. Every publisher is tried: one that cannot be deleted does not stop the others.
   * @param {ResultCallback<SoftwarePublisherSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every publisher is passed to it as it happens (a failed publisher as an error that names it) and a failed publisher does not throw. Without it, the failures are collected and thrown as one error after every publisher was tried. Failing to read the publishers always throws.
   * @returns {Promise<SoftwarePublisherSkeleton[]>} a promise that resolves to the software publishers that were deleted
   */
  deleteSoftwarePublishers(
    resultCallback?: ResultCallback<SoftwarePublisherSkeleton>
  ): Promise<SoftwarePublisherSkeleton[]>;
  /**
   * Delete a software publisher. Only the publisher whose id is exactly the given id is deleted.
   * @param {string} publisherId software publisher id
   * @returns {Promise<SoftwarePublisherSkeleton>} a promise that resolves to the deleted software publisher object
   * @throws {FrodoError} if the realm has no publisher with that id, or the delete fails
   */
  deleteSoftwarePublisher(
    publisherId: string
  ): Promise<SoftwarePublisherSkeleton>;
  /**
   * Export all software publishers of the realm. The response can be saved to file as is. A realm that does not offer software publishers has none to export.
   * @param {ResultCallback<SoftwarePublisherSkeleton>} resultCallback Optional callback to process individual results: every publisher that is part of the export is passed to it.
   * @returns {Promise<SoftwarePublisherExportInterface>} a promise that resolves to the export data
   */
  exportSoftwarePublishers(
    resultCallback?: ResultCallback<SoftwarePublisherSkeleton>
  ): Promise<SoftwarePublisherExportInterface>;
  /**
   * Export a software publisher
   * @param {string} publisherId software publisher id
   * @returns {Promise<SoftwarePublisherExportInterface>} a promise that resolves to the export data
   */
  exportSoftwarePublisher(
    publisherId: string
  ): Promise<SoftwarePublisherExportInterface>;
  /**
   * Import a software publisher: create it, or replace the one with that id. A software publisher is a trust anchor, so an import changes who may register clients.
   * @param {string} publisherId software publisher id
   * @param {SoftwarePublisherImportData} importData import data: an export of software publishers, or an agent export that holds software publishers in its agent section
   * @returns {Promise<SoftwarePublisherSkeleton>} a promise that resolves to the imported software publisher
   * @throws {FrodoError} if the data holds no publisher with that id, or the write fails
   */
  importSoftwarePublisher(
    publisherId: string,
    importData: SoftwarePublisherImportData
  ): Promise<SoftwarePublisherSkeleton>;
  /**
   * Import software publishers: create each one, or replace the one with its id. A software publisher is a trust anchor, so an import changes who may register clients. Every publisher is tried.
   * @param {SoftwarePublisherImportData} importData import data: an export of software publishers, or an agent export that holds software publishers in its agent section
   * @param {ResultCallback<SoftwarePublisherSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every publisher is passed to it as it happens (a failed publisher as an error that names it) and a failed publisher does not throw. Without it, the failures are collected and thrown as one error after every publisher was tried.
   * @returns {Promise<SoftwarePublisherSkeleton[]>} a promise that resolves to the imported software publishers
   */
  importSoftwarePublishers(
    importData: SoftwarePublisherImportData,
    resultCallback?: ResultCallback<SoftwarePublisherSkeleton>
  ): Promise<SoftwarePublisherSkeleton[]>;
};

export default (state: State): OAuth2SoftwarePublisher => {
  return {
    createSoftwarePublisherExportTemplate(): SoftwarePublisherExportInterface {
      return createSoftwarePublisherExportTemplate({ state });
    },
    async isSoftwarePublisherAvailable(
      refreshCache?: boolean
    ): Promise<boolean> {
      return isSoftwarePublisherAvailable({ refreshCache, state });
    },
    async readSoftwarePublishers(): Promise<SoftwarePublisherSkeleton[]> {
      return readSoftwarePublishers({ state });
    },
    async readSoftwarePublisher(
      publisherId: string
    ): Promise<SoftwarePublisherSkeleton> {
      return readSoftwarePublisher({ publisherId, state });
    },
    async deleteSoftwarePublishers(
      resultCallback?: ResultCallback<SoftwarePublisherSkeleton>
    ): Promise<SoftwarePublisherSkeleton[]> {
      return deleteSoftwarePublishers({ resultCallback, state });
    },
    async deleteSoftwarePublisher(
      publisherId: string
    ): Promise<SoftwarePublisherSkeleton> {
      return deleteSoftwarePublisher({ publisherId, state });
    },
    async exportSoftwarePublishers(
      resultCallback?: ResultCallback<SoftwarePublisherSkeleton>
    ): Promise<SoftwarePublisherExportInterface> {
      return exportSoftwarePublishers({ resultCallback, state });
    },
    async exportSoftwarePublisher(
      publisherId: string
    ): Promise<SoftwarePublisherExportInterface> {
      return exportSoftwarePublisher({ publisherId, state });
    },
    async importSoftwarePublisher(
      publisherId: string,
      importData: SoftwarePublisherImportData
    ): Promise<SoftwarePublisherSkeleton> {
      return importSoftwarePublisher({ publisherId, importData, state });
    },
    async importSoftwarePublishers(
      importData: SoftwarePublisherImportData,
      resultCallback?: ResultCallback<SoftwarePublisherSkeleton>
    ): Promise<SoftwarePublisherSkeleton[]> {
      return importSoftwarePublishers({ importData, resultCallback, state });
    },
  };
};

export interface SoftwarePublisherExportInterface {
  meta?: ExportMetaData;
  softwarePublisher: Record<string, SoftwarePublisherSkeleton>;
}

/**
 * The data of a software publisher import: an export of software publishers, or an agent export
 * (an `agent export` file, or the `agent` section of a full export made by an earlier version) that
 * holds software publishers in its `agent` section.
 */
export type SoftwarePublisherImportData =
  SoftwarePublisherExportInterface | AgentExportInterface;

/**
 * The software publishers an import reads: those of the `softwarePublisher` section, extended with
 * those of the `agent` section that the first section does not have. The import data is not modified.
 * @param {SoftwarePublisherImportData} importData the import data
 * @returns {Record<string, SoftwarePublisherSkeleton>} the publishers by id
 */
function getPublishersToImport(
  importData: SoftwarePublisherImportData
): Record<string, SoftwarePublisherSkeleton> {
  return routeAgentSection(importData).routed.softwarePublisher ?? {};
}

/**
 * Create an empty software publisher export template
 * @param {object} params structured and named parameters
 * @param {State} params.state the state object
 * @returns {SoftwarePublisherExportInterface} an empty software publisher export template
 */
export function createSoftwarePublisherExportTemplate({
  state,
}: {
  state: State;
}): SoftwarePublisherExportInterface {
  return {
    meta: getMetadata({ state }),
    softwarePublisher: {},
  };
}

/**
 * Find out whether the realm offers software publishers, from the agent type list of the deployment.
 * @param {object} params structured and named parameters
 * @param {boolean} params.refreshCache true to ask the server again before answering. Default: false.
 * @param {State} params.state the state object
 * @returns {Promise<boolean>} a promise that resolves to true if the realm offers the agent type SoftwarePublisher and false otherwise
 */
export async function isSoftwarePublisherAvailable({
  refreshCache = false,
  state,
}: {
  refreshCache?: boolean;
  state: State;
}): Promise<boolean> {
  return isAgentTypeOffered({
    agentType: 'SoftwarePublisher',
    refreshCache,
    state,
  });
}

/**
 * Read all software publishers of the realm, sorted by id. A realm that does not offer the type has
 * none, and neither has one whose list answers HTTP 501.
 * @param {object} params structured and named parameters
 * @param {State} params.state the state object
 * @returns {Promise<SoftwarePublisherSkeleton[]>} a promise that resolves to an array of software publisher objects
 */
export async function readSoftwarePublishers({
  state,
}: {
  state: State;
}): Promise<SoftwarePublisherSkeleton[]> {
  debugMessage({
    message: `OAuth2SoftwarePublisherOps.readSoftwarePublishers: start`,
    state,
  });
  try {
    if (!(await isSoftwarePublisherAvailable({ state }))) return [];
    const publishers = itemsOfPage<SoftwarePublisherSkeleton>(
      await _getSoftwarePublishers({ state }),
      'software publishers'
    );
    debugMessage({
      message: `OAuth2SoftwarePublisherOps.readSoftwarePublishers: end`,
      state,
    });
    return [...publishers].sort((a, b) => a._id.localeCompare(b._id));
  } catch (error) {
    if (error.httpStatus === 501 || error.response?.status === 501) return [];
    throw wrapFailure(
      `Error reading ${getCurrentRealmName(state) + ' realm'} software publishers`,
      error
    );
  }
}

/**
 * Read a software publisher: the one of the list of the realm whose id is exactly the given id.
 * @param {object} params structured and named parameters
 * @param {string} params.publisherId software publisher id
 * @param {State} params.state the state object
 * @returns {Promise<SoftwarePublisherSkeleton>} a promise that resolves to a software publisher object
 * @throws {FrodoError} if the realm has no publisher with that id
 */
export async function readSoftwarePublisher({
  publisherId,
  state,
}: {
  publisherId: string;
  state: State;
}): Promise<SoftwarePublisherSkeleton> {
  const publisher = (await readSoftwarePublishers({ state })).find(
    (item) => item._id === publisherId
  );
  if (!publisher) {
    throw new FrodoError(
      `${getCurrentRealmName(state) + ' realm'} software publisher ${publisherId} not found`
    );
  }
  return publisher;
}

/**
 * Report the outcome of one publisher: to the result callback if there is one, otherwise a failure is collected.
 * @param {object} params structured and named parameters
 * @param {SoftwarePublisherSkeleton} params.publisher the publisher that was processed (undefined if it failed)
 * @param {FrodoError} params.failure the error that names the publisher (undefined if it succeeded)
 * @param {FrodoError[]} params.errors where the failures are collected when there is no result callback
 * @param {ResultCallback<SoftwarePublisherSkeleton>} params.resultCallback Optional callback to process individual results
 */
function _reportOutcome({
  publisher,
  failure,
  errors,
  resultCallback,
}: {
  publisher?: SoftwarePublisherSkeleton;
  failure?: FrodoError;
  errors: FrodoError[];
  resultCallback?: ResultCallback<SoftwarePublisherSkeleton>;
}) {
  if (failure) {
    if (resultCallback) {
      resultCallback(failure, undefined);
    } else {
      errors.push(failure);
    }
  } else if (resultCallback) {
    resultCallback(undefined, publisher);
  }
}

/**
 * Delete all software publishers of the realm
 * @param {object} params structured and named parameters
 * @param {ResultCallback<SoftwarePublisherSkeleton>} params.resultCallback Optional callback to process individual results
 * @param {State} params.state the state object
 * @returns {Promise<SoftwarePublisherSkeleton[]>} a promise that resolves to the deleted publishers
 * @throws {FrodoError} If the publishers cannot be read (always), or if one or more cannot be deleted and there is no result callback.
 */
export async function deleteSoftwarePublishers({
  resultCallback,
  state,
}: {
  resultCallback?: ResultCallback<SoftwarePublisherSkeleton>;
  state: State;
}): Promise<SoftwarePublisherSkeleton[]> {
  debugMessage({
    message: `OAuth2SoftwarePublisherOps.deleteSoftwarePublishers: start`,
    state,
  });
  const realm = getCurrentRealmName(state) + ' realm';
  const deleted: SoftwarePublisherSkeleton[] = [];
  const errors: FrodoError[] = [];
  let publishers: SoftwarePublisherSkeleton[];
  try {
    publishers = await readSoftwarePublishers({ state });
  } catch (error) {
    throw wrapFailure(`Error deleting ${realm} software publishers`, error);
  }
  for (const publisher of publishers) {
    let failure: FrodoError | undefined;
    try {
      debugMessage({
        message: `OAuth2SoftwarePublisherOps.deleteSoftwarePublishers: '${publisher._id}'`,
        state,
      });
      await _deleteSoftwarePublisher({ id: publisher._id, state });
    } catch (error) {
      failure = new FrodoError(
        `Error deleting ${realm} software publisher ${publisher._id}`,
        error
      );
    }
    if (!failure) deleted.push(publisher);
    _reportOutcome({ publisher, failure, errors, resultCallback });
  }
  if (errors.length > 0) {
    throw new FrodoError(`Error deleting ${realm} software publishers`, errors);
  }
  debugMessage({
    message: `OAuth2SoftwarePublisherOps.deleteSoftwarePublishers: end`,
    state,
  });
  return deleted;
}

/**
 * Delete a software publisher: only the one whose id is exactly the given id.
 * @param {object} params structured and named parameters
 * @param {string} params.publisherId software publisher id
 * @param {State} params.state the state object
 * @returns {Promise<SoftwarePublisherSkeleton>} a promise that resolves to the deleted publisher
 * @throws {FrodoError} if the realm has no publisher with that id, or the delete fails
 */
export async function deleteSoftwarePublisher({
  publisherId,
  state,
}: {
  publisherId: string;
  state: State;
}): Promise<SoftwarePublisherSkeleton> {
  try {
    // the id that is deleted is one that the tenant listed, never the typed one
    const publisher = await readSoftwarePublisher({ publisherId, state });
    return await _deleteSoftwarePublisher({ id: publisher._id, state });
  } catch (error) {
    throw wrapFailure(
      `Error deleting ${getCurrentRealmName(state) + ' realm'} software publisher ${publisherId}`,
      error
    );
  }
}

/**
 * Export all software publishers of the realm
 * @param {object} params structured and named parameters
 * @param {ResultCallback<SoftwarePublisherSkeleton>} params.resultCallback Optional callback to process individual results
 * @param {State} params.state the state object
 * @returns {Promise<SoftwarePublisherExportInterface>} a promise that resolves to the export data
 */
export async function exportSoftwarePublishers({
  resultCallback,
  state,
}: {
  resultCallback?: ResultCallback<SoftwarePublisherSkeleton>;
  state: State;
}): Promise<SoftwarePublisherExportInterface> {
  try {
    const exportData = createSoftwarePublisherExportTemplate({ state });
    // the list carries the whole objects, so there is no per-publisher failure here
    for (const publisher of await readSoftwarePublishers({ state })) {
      exportData.softwarePublisher[publisher._id] = publisher;
      if (resultCallback) resultCallback(undefined, publisher);
    }
    return exportData;
  } catch (error) {
    throw wrapFailure(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} software publishers`,
      error
    );
  }
}

/**
 * Export a software publisher
 * @param {object} params structured and named parameters
 * @param {string} params.publisherId software publisher id
 * @param {State} params.state the state object
 * @returns {Promise<SoftwarePublisherExportInterface>} a promise that resolves to the export data
 */
export async function exportSoftwarePublisher({
  publisherId,
  state,
}: {
  publisherId: string;
  state: State;
}): Promise<SoftwarePublisherExportInterface> {
  try {
    const exportData = createSoftwarePublisherExportTemplate({ state });
    const publisher = await readSoftwarePublisher({ publisherId, state });
    exportData.softwarePublisher[publisher._id] = publisher;
    return exportData;
  } catch (error) {
    throw wrapFailure(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} software publisher ${publisherId}`,
      error
    );
  }
}

/**
 * Import a software publisher
 * @param {object} params structured and named parameters
 * @param {string} params.publisherId software publisher id
 * @param {SoftwarePublisherImportData} params.importData import data
 * @param {State} params.state the state object
 * @returns {Promise<SoftwarePublisherSkeleton>} a promise that resolves to the imported publisher
 * @throws {FrodoError} if the data holds no publisher with that id, or the write fails
 */
export async function importSoftwarePublisher({
  publisherId,
  importData,
  state,
}: {
  publisherId: string;
  importData: SoftwarePublisherImportData;
  state: State;
}): Promise<SoftwarePublisherSkeleton> {
  try {
    const publishers = getPublishersToImport(importData);
    if (!Object.hasOwn(publishers, publisherId)) {
      throw new FrodoError(`${publisherId} not found in the import data`);
    }
    return await _putSoftwarePublisher({
      id: publisherId,
      publisherData: publishers[publisherId],
      state,
    });
  } catch (error) {
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} software publisher ${publisherId}`,
      error
    );
  }
}

/**
 * Import software publishers
 * @param {object} params structured and named parameters
 * @param {SoftwarePublisherImportData} params.importData import data
 * @param {ResultCallback<SoftwarePublisherSkeleton>} params.resultCallback Optional callback to process individual results
 * @param {State} params.state the state object
 * @returns {Promise<SoftwarePublisherSkeleton[]>} a promise that resolves to the imported publishers
 * @throws {FrodoError} if one or more publishers cannot be written and there is no result callback
 */
export async function importSoftwarePublishers({
  importData,
  resultCallback,
  state,
}: {
  importData: SoftwarePublisherImportData;
  resultCallback?: ResultCallback<SoftwarePublisherSkeleton>;
  state: State;
}): Promise<SoftwarePublisherSkeleton[]> {
  debugMessage({
    message: `OAuth2SoftwarePublisherOps.importSoftwarePublishers: start`,
    state,
  });
  const imported: SoftwarePublisherSkeleton[] = [];
  const errors: FrodoError[] = [];
  const publishers = getPublishersToImport(importData);
  for (const id of Object.keys(publishers)) {
    let publisher: SoftwarePublisherSkeleton | undefined;
    let failure: FrodoError | undefined;
    try {
      publisher = await _putSoftwarePublisher({
        id,
        publisherData: publishers[id],
        state,
      });
    } catch (error) {
      failure = new FrodoError(
        `Error importing ${getCurrentRealmName(state) + ' realm'} software publisher ${id}`,
        error
      );
    }
    if (!failure) imported.push(publisher);
    _reportOutcome({ publisher, failure, errors, resultCallback });
  }
  if (errors.length > 0) {
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} software publishers`,
      errors
    );
  }
  debugMessage({
    message: `OAuth2SoftwarePublisherOps.importSoftwarePublishers: end`,
    state,
  });
  return imported;
}
