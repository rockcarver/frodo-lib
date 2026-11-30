import {
  createResourceType as _createResourceType,
  deleteResourceType as _deleteResourceType,
  getResourceType as _getResourceType,
  getResourceTypeByName as _getResourceTypeByName,
  getResourceTypes as _getResourceTypes,
  putResourceType as _putResourceType,
  type ResourceTypeSkeleton,
} from '../api/ResourceTypesApi';
import { State } from '../shared/State';
import {
  createProgressIndicator,
  debugMessage,
  stopProgressIndicator,
  updateProgressIndicator,
} from '../utils/Console';
import { getMetadata, updateRemote } from '../utils/ExportImportUtils';
import { getCurrentRealmName } from '../utils/ForgeRockUtils';
import { FrodoError } from './FrodoError';
import { keepExactMatches } from './internal/ExactMatch';
import { assertRequestSegment } from './internal/RequestPathIds';
import { ExportMetaData, ResultCallback } from './OpsTypes';

export type ResourceType = {
  /**
   * Read resource type
   * @param resourceTypeUuid resource type uuid
   * @returns {Promise<ResourceTypeSkeleton>} a promise that resolves to a resource type object
   */
  readResourceType(resourceTypeUuid: string): Promise<ResourceTypeSkeleton>;
  /**
   * Read all resource types
   * @returns {Promise<ResourceTypeSkeleton[]>} a promise that resolves to an array of resource type objects
   */
  readResourceTypes(): Promise<ResourceTypeSkeleton[]>;
  /**
   * Read resource type by name. Only a resource type whose name is the given name is returned.
   * @param {string} resourceTypeName resource type name
   * @returns {Promise<ResourceTypeSkeleton>} a promise that resolves to a resource type object
   */
  readResourceTypeByName(
    resourceTypeName: string
  ): Promise<ResourceTypeSkeleton>;
  /**
   * Create resource type
   * @param resourceTypeData resource type data
   * @param resourceTypeUuid resource type uuid
   * @returns {Promise<ResourceTypeSkeleton>} a promise that resolves to a resource type object
   */
  createResourceType(
    resourceTypeData: ResourceTypeSkeleton,
    resourceTypeUuid?: string
  ): Promise<ResourceTypeSkeleton>;
  /**
   * Update resource type
   * @param resourceTypeUuid resource type uuid
   * @param {string} resourceTypeData resource type data
   * @returns {Promise<ResourceTypeSkeleton | null>} a promise that resolves to a resource type object, or null if no update was made
   */
  updateResourceType(
    resourceTypeUuid: string,
    resourceTypeData: ResourceTypeSkeleton
  ): Promise<ResourceTypeSkeleton | null>;
  /**
   * Delete resource type
   * @param {string} resourceTypeUuid resource type uuid
   * @returns {Promise<ResourceTypeSkeleton>} Promise resolvig to a resource type object
   * @throws {FrodoError} If the resource type id is not one name (it is empty, `.` or `..`, or holds a slash, a backslash, `?`, `#`, `%`, a control character or a lone surrogate, or starts or ends with a blank). Nothing is requested then.
   */
  deleteResourceType(resourceTypeUuid: string): Promise<ResourceTypeSkeleton>;
  /**
   * Delete resource type by name. Only a resource type whose name is the given name is deleted.
   * @param {string} resourceTypeName resource type name
   * @returns {Promise<ResourceTypeSkeleton>} Promise resolvig to a resource type object
   * @throws {FrodoError} If no resource type has the name, or more than one has: nothing is deleted then. A resource type that the tenant lists with an id that is not one name is not deleted and counts as one that failed, as a delete that fails does: no request is sent for it.
   */
  deleteResourceTypeByName(
    resourceTypeName: string
  ): Promise<ResourceTypeSkeleton>;
  /**
   * Export resource type
   * @param {string} resourceTypeUuid resource type uuid
   * @returns {Promise<ResourceTypeExportInterface>} a promise that resolves to an ResourceTypeExportInterface object
   */
  exportResourceType(
    resourceTypeUuid: string
  ): Promise<ResourceTypeExportInterface>;
  /**
   * Export resource type by name
   * @param {string} resourceTypeName resource type name
   * @returns {Promise<ResourceTypeExportInterface>} a promise that resolves to an ResourceTypeExportInterface object
   */
  exportResourceTypeByName(
    resourceTypeName: string
  ): Promise<ResourceTypeExportInterface>;
  /**
   * Export resource types
   * @returns {Promise<ResourceTypeExportInterface>} a promise that resolves to an ResourceTypeExportInterface object
   */
  exportResourceTypes(): Promise<ResourceTypeExportInterface>;
  /**
   * Import resource type by uuid
   * @param {string} resourceTypeUuid client uuid
   * @param {ResourceTypeExportInterface} importData import data
   * @returns {Promise<ResourceTypeSkeleton | null>} a promise that resolves to the imported resource type object, or null if no update was made
   */
  importResourceType(
    resourceTypeUuid: string,
    importData: ResourceTypeExportInterface
  ): Promise<ResourceTypeSkeleton | null>;
  /**
   * Import resource type by name
   * @param {string} resourceTypeName client id
   * @param {ResourceTypeExportInterface} importData import data
   * @returns {Promise<ResourceTypeSkeleton | null>} a promise that resolves to the imported resource type object, or null if no update was made
   */
  importResourceTypeByName(
    resourceTypeName: string,
    importData: ResourceTypeExportInterface
  ): Promise<ResourceTypeSkeleton | null>;
  /**
   * Import first resource type
   * @param {ResourceTypeExportInterface} importData import data
   * @returns {Promise<ResourceTypeSkeleton | null>} a promise that resolves to the imported resource type object, or null if no update was made
   */
  importFirstResourceType(
    importData: ResourceTypeExportInterface
  ): Promise<ResourceTypeSkeleton | null>;
  /**
   * Import resource types
   * @param {ResourceTypeExportInterface} importData import data
   * @param {ResultCallback<ResourceTypeSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every resource type is passed to it once, as it happens: a resource type that was imported as the resource type (a resource type that needed no update as it is in the import data), a resource type that could not be imported as an error that names the resource type and carries the cause. Such a resource type is not part of the result and does not stop the others, and the function does not throw for it. Without it, the failures are collected and thrown as one error after every resource type was tried.
   * @returns {Promise<ResourceTypeSkeleton[]>} a promise that resolves to the imported resource type objects
   */
  importResourceTypes(
    importData: ResourceTypeExportInterface,
    resultCallback?: ResultCallback<ResourceTypeSkeleton>
  ): Promise<ResourceTypeSkeleton[]>;
};

export default (state: State): ResourceType => {
  return {
    async readResourceType(resourceTypeUuid: string) {
      return readResourceType({ resourceTypeUuid, state });
    },
    async readResourceTypes(): Promise<ResourceTypeSkeleton[]> {
      return readResourceTypes({ state });
    },
    async readResourceTypeByName(
      resourceTypeName: string
    ): Promise<ResourceTypeSkeleton> {
      return readResourceTypeByName({ resourceTypeName, state });
    },
    async createResourceType(
      resourceTypeData: ResourceTypeSkeleton,
      resourceTypeUuid: string = undefined
    ): Promise<ResourceTypeSkeleton> {
      return createResourceType({ resourceTypeData, resourceTypeUuid, state });
    },
    async updateResourceType(
      resourceTypeUuid: string,
      resourceTypeData: ResourceTypeSkeleton
    ): Promise<ResourceTypeSkeleton | null> {
      return updateResourceType({
        resourceTypeUuid,
        resourceTypeData,
        state,
      });
    },
    async deleteResourceType(resourceTypeUuid: string) {
      return deleteResourceType({ resourceTypeUuid, state });
    },
    async deleteResourceTypeByName(
      resourceTypeName: string
    ): Promise<ResourceTypeSkeleton> {
      return deleteResourceTypeByName({ resourceTypeName, state });
    },
    async exportResourceType(
      resourceTypeUuid: string
    ): Promise<ResourceTypeExportInterface> {
      return exportResourceType({ resourceTypeUuid, state });
    },
    async exportResourceTypeByName(
      resourceTypeName: string
    ): Promise<ResourceTypeExportInterface> {
      return exportResourceTypeByName({ resourceTypeName, state });
    },
    async exportResourceTypes(): Promise<ResourceTypeExportInterface> {
      return exportResourceTypes({ state });
    },
    async importResourceType(
      resourceTypeUuid: string,
      importData: ResourceTypeExportInterface
    ): Promise<ResourceTypeSkeleton | null> {
      return importResourceType({
        resourceTypeUuid,
        importData,
        state,
      });
    },
    async importResourceTypeByName(
      resourceTypeName: string,
      importData: ResourceTypeExportInterface
    ): Promise<ResourceTypeSkeleton | null> {
      return importResourceTypeByName({
        resourceTypeName,
        importData,
        state,
      });
    },
    async importFirstResourceType(
      importData: ResourceTypeExportInterface
    ): Promise<ResourceTypeSkeleton | null> {
      return importFirstResourceType({ importData, state });
    },
    async importResourceTypes(
      importData: ResourceTypeExportInterface,
      resultCallback: ResultCallback<ResourceTypeSkeleton> = void 0
    ): Promise<ResourceTypeSkeleton[]> {
      return importResourceTypes({ importData, resultCallback, state });
    },
  };
};

export interface ResourceTypeExportInterface {
  meta?: ExportMetaData;
  resourcetype: Record<string, ResourceTypeSkeleton>;
}

/**
 * Create an empty export template
 * @returns {ResourceTypeExportInterface} an empty export template
 */
export function createResourceTypeExportTemplate({
  state,
}: {
  state: State;
}): ResourceTypeExportInterface {
  return {
    meta: getMetadata({ state }),
    script: {},
    policy: {},
    policyset: {},
    resourcetype: {},
  } as ResourceTypeExportInterface;
}

export async function readResourceType({
  resourceTypeUuid,
  state,
}: {
  resourceTypeUuid: string;
  state: State;
}) {
  try {
    const response = await _getResourceType({ resourceTypeUuid, state });
    return response;
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} resource type ${resourceTypeUuid}`,
      error
    );
  }
}

/**
 * Get all resource types
 * @returns {Promise} a promise that resolves to an array of resource type objects
 */
export async function readResourceTypes({
  state,
}: {
  state: State;
}): Promise<ResourceTypeSkeleton[]> {
  try {
    const { result } = await _getResourceTypes({ state });
    return result;
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} resource types`,
      error
    );
  }
}

/**
 * Get resource type by name. Only a resource type whose name is the given name is returned.
 * @param {string} resourceTypeName resource type name
 * @returns {Promise<ResourceTypeSkeleton>} a promise that resolves to a resource type object
 */
export async function readResourceTypeByName({
  resourceTypeName,
  state,
}: {
  resourceTypeName: string;
  state: State;
}): Promise<ResourceTypeSkeleton> {
  try {
    const { result } = await _getResourceTypeByName({
      resourceTypeName,
      state,
    });
    // the name goes into the filter of the lookup, which can answer more than the resource type that was named
    const resourceTypes = keepExactMatches(
      result as ResourceTypeSkeleton[],
      resourceTypeName,
      (resourceType) => resourceType.name
    );
    switch (resourceTypes.length) {
      case 1:
        return resourceTypes[0];
      case 0:
        throw new FrodoError(
          `Resource Type with name ${resourceTypeName} does not exist in realm ${state.getRealm()}`
        );
      default:
        throw new FrodoError(
          `${resourceTypes.length} ${getCurrentRealmName(state) + ' realm'} resource types '${resourceTypeName}' found`
        );
    }
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} resource type ${resourceTypeName}`,
      error
    );
  }
}

/**
 * Update resource type
 * @param resourceTypeUuid resource type uuid
 * @param {string} resourceTypeData resource type data
 * @returns {Promise<ResourceTypeSkeleton | null>} a promise that resolves to a resource type object, or null if no update was made
 */
export async function updateResourceType({
  resourceTypeUuid,
  resourceTypeData,
  state,
}: {
  resourceTypeUuid: string;
  resourceTypeData: ResourceTypeSkeleton;
  state: State;
}): Promise<ResourceTypeSkeleton | null> {
  try {
    return await updateRemote({
      data: resourceTypeData,
      type: 'resource type',
      readFn: async () => await readResourceType({ resourceTypeUuid, state }),
      updateFn: async () =>
        await _putResourceType({ resourceTypeUuid, resourceTypeData, state }),
      state,
    });
  } catch (error) {
    throw new FrodoError(
      `Error updating ${getCurrentRealmName(state) + ' realm'} resource type ${resourceTypeUuid}`,
      error
    );
  }
}

export async function deleteResourceType({
  resourceTypeUuid,
  state,
}: {
  resourceTypeUuid: string;
  state: State;
}) {
  assertRequestSegment(resourceTypeUuid, 'resource type id');
  try {
    const response = await _deleteResourceType({ resourceTypeUuid, state });
    return response;
  } catch (error) {
    throw new FrodoError(
      `Error deleting ${getCurrentRealmName(state) + ' realm'} resource type ${resourceTypeUuid}`,
      error
    );
  }
}

/**
 * Delete resource type by name. Only a resource type whose name is the given name is deleted.
 * @param {string} resourceTypeName resource type name
 * @returns {Promise<ResourceTypeSkeleton>} Promise resolvig to a resource type object
 * @throws {FrodoError} If no resource type has the name, if more than one has, or if the resource type cannot be deleted.
 */
export async function deleteResourceTypeByName({
  resourceTypeName,
  state,
}: {
  resourceTypeName: string;
  state: State;
}): Promise<ResourceTypeSkeleton> {
  try {
    const resourceTypeUuid = (
      await readResourceTypeByName({ resourceTypeName, state })
    ).uuid;
    // the id that the tenant listed for the name is checked before it is sent
    assertRequestSegment(resourceTypeUuid, 'resource type id');
    const response = await _deleteResourceType({ resourceTypeUuid, state });
    return response;
  } catch (error) {
    throw new FrodoError(
      `Error deleting ${getCurrentRealmName(state) + ' realm'} resource type ${resourceTypeName}`,
      error
    );
  }
}

/**
 * Export resource type
 * @param {string} resourceTypeUuid resource type uuid
 * @returns {Promise<ResourceTypeExportInterface>} a promise that resolves to an ResourceTypeExportInterface object
 */
export async function exportResourceType({
  resourceTypeUuid,
  state,
}: {
  resourceTypeUuid: string;
  state: State;
}): Promise<ResourceTypeExportInterface> {
  debugMessage({ message: `ResourceTypeOps.exportResourceType: start`, state });
  const exportData = createResourceTypeExportTemplate({ state });
  try {
    const resourceTypeData = await _getResourceType({
      resourceTypeUuid,
      state,
    });
    exportData.resourcetype[resourceTypeData.uuid] = resourceTypeData;
    debugMessage({ message: `ResourceTypeOps.exportResourceType: end`, state });
    return exportData;
  } catch (error) {
    if (error.response?.status === 404) {
      throw new FrodoError(
        `${getCurrentRealmName(state) + ' realm'} resource type ${resourceTypeUuid} does not exist`,
        error
      );
    } else {
      throw new FrodoError(
        `Error exporting ${getCurrentRealmName(state) + ' realm'} resource type ${resourceTypeUuid}`,
        error
      );
    }
  }
}

/**
 * Export resource type by name
 * @param {string} resourceTypeName resource type name
 * @returns {Promise<ResourceTypeExportInterface>} a promise that resolves to an ResourceTypeExportInterface object
 */
export async function exportResourceTypeByName({
  resourceTypeName,
  state,
}: {
  resourceTypeName: string;
  state: State;
}): Promise<ResourceTypeExportInterface> {
  debugMessage({
    message: `ResourceTypeOps.exportResourceTypeByName: start`,
    state,
  });
  const exportData = createResourceTypeExportTemplate({ state });
  try {
    const resourceTypeData = await readResourceTypeByName({
      resourceTypeName,
      state,
    });
    exportData.resourcetype[resourceTypeData.uuid] = resourceTypeData;
    debugMessage({
      message: `ResourceTypeOps.exportResourceTypeByName: end`,
      state,
    });
    return exportData;
  } catch (error) {
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} resource type ${resourceTypeName}`,
      error
    );
  }
}

/**
 * Export resource types
 * @returns {Promise<ResourceTypeExportInterface>} a promise that resolves to an ResourceTypeExportInterface object
 */
export async function exportResourceTypes({
  state,
}: {
  state: State;
}): Promise<ResourceTypeExportInterface> {
  debugMessage({ message: `ResourceTypeOps.exportResourceType: start`, state });
  const exportData = createResourceTypeExportTemplate({ state });
  let indicatorId: string;
  try {
    const resourceTypes = await readResourceTypes({ state });
    indicatorId = createProgressIndicator({
      total: resourceTypes.length,
      message: `Exporting ${getCurrentRealmName(state) + ' realm'} resource types...`,
      state,
    });
    for (const resourceTypeData of resourceTypes) {
      updateProgressIndicator({
        id: indicatorId,
        message: `Exporting ${getCurrentRealmName(state) + ' realm'} resource type ${resourceTypeData._id}`,
        state,
      });
      exportData.resourcetype[resourceTypeData.uuid] = resourceTypeData;
    }
    stopProgressIndicator({
      id: indicatorId,
      message: `Exported ${resourceTypes.length} ${getCurrentRealmName(state) + ' realm'} resource types.`,
      state,
    });
    debugMessage({ message: `ResourceTypeOps.exportResourceType: end`, state });
    return exportData;
  } catch (error) {
    stopProgressIndicator({
      id: indicatorId,
      message: `Error exporting ${getCurrentRealmName(state) + ' realm'} resource types`,
      status: 'fail',
      state,
    });
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} resource types`,
      error
    );
  }
}

/**
 * Import resource type by uuid
 * @param {string} resourceTypeUuid client uuid
 * @param {ResourceTypeExportInterface} importData import data
 * @returns {Promise<ResourceTypeSkeleton | null>} a promise that resolves to the imported resource type object, or null if no update was made
 */
export async function importResourceType({
  resourceTypeUuid,
  importData,
  state,
}: {
  resourceTypeUuid: string;
  importData: ResourceTypeExportInterface;
  state: State;
}): Promise<ResourceTypeSkeleton | null> {
  let response = null;
  const errors = [];
  const imported = [];
  for (const id of Object.keys(importData.resourcetype)) {
    if (id === resourceTypeUuid) {
      try {
        const resourceTypeData = importData.resourcetype[id];
        delete resourceTypeData._rev;
        response = await updateRemote({
          data: resourceTypeData,
          type: 'resource type',
          readFn: async () =>
            await readResourceType({ resourceTypeUuid, state }),
          updateFn: async () =>
            await _putResourceType({
              resourceTypeUuid,
              resourceTypeData,
              state,
            }),
          createFn: async () =>
            await _createResourceType({ resourceTypeData, state }),
          state,
        });
        imported.push(id);
      } catch (error) {
        errors.push(error);
      }
    }
  }
  if (errors.length > 0) {
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} resource type ${resourceTypeUuid}`,
      errors
    );
  }
  if (0 === imported.length) {
    throw new FrodoError(
      `Resource type ${resourceTypeUuid} not found in import data`
    );
  }
  return response;
}

/**
 * Import resource type by name
 * @param {string} resourceTypeName client id
 * @param {ResourceTypeExportInterface} importData import data
 * @returns {Promise<ResourceTypeSkeleton | null>} a promise that resolves to the imported resource type object, or null if no update was made
 */
export async function importResourceTypeByName({
  resourceTypeName,
  importData,
  state,
}: {
  resourceTypeName: string;
  importData: ResourceTypeExportInterface;
  state: State;
}): Promise<ResourceTypeSkeleton | null> {
  let response = null;
  const errors = [];
  const imported = [];
  for (const id of Object.keys(importData.resourcetype)) {
    if (importData.resourcetype[id].name === resourceTypeName) {
      try {
        const resourceTypeData = importData.resourcetype[id];
        delete resourceTypeData._rev;
        response = await updateRemote({
          data: resourceTypeData,
          type: 'resource type',
          readFn: async () =>
            await readResourceType({ resourceTypeUuid: id, state }),
          updateFn: async () =>
            await _putResourceType({
              resourceTypeUuid: id,
              resourceTypeData,
              state,
            }),
          createFn: async () =>
            await _createResourceType({ resourceTypeData, state }),
          state,
        });
        imported.push(id);
      } catch (error) {
        errors.push(error);
      }
    }
  }
  if (errors.length > 0) {
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} resource type ${resourceTypeName}`,
      errors
    );
  }
  if (0 === imported.length) {
    throw new FrodoError(
      `Resource type ${resourceTypeName} not found in import data`
    );
  }
  return response;
}

/**
 * Import first resource type
 * @param {ResourceTypeExportInterface} importData import data
 * @returns {Promise<ResourceTypeSkeleton | null>} a promise that resolves to the imported resource type object, or null if no update was made
 */
export async function importFirstResourceType({
  importData,
  state,
}: {
  importData: ResourceTypeExportInterface;
  state: State;
}): Promise<ResourceTypeSkeleton | null> {
  let response = null;
  const errors = [];
  const imported = [];
  for (const id of Object.keys(importData.resourcetype)) {
    try {
      const resourceTypeData = importData.resourcetype[id];
      delete resourceTypeData._provider;
      delete resourceTypeData._rev;
      response = await updateRemote({
        data: resourceTypeData,
        type: 'resource type',
        readFn: async () =>
          await readResourceType({ resourceTypeUuid: id, state }),
        updateFn: async () =>
          await _putResourceType({
            resourceTypeUuid: id,
            resourceTypeData,
            state,
          }),
        createFn: async () =>
          await _createResourceType({ resourceTypeData, state }),
        state,
      });
      imported.push(id);
    } catch (error) {
      errors.push(error);
    }
    break;
  }
  if (errors.length > 0) {
    throw new FrodoError(
      `Error importing first ${getCurrentRealmName(state) + ' realm'} resource type`,
      errors
    );
  }
  if (0 === imported.length) {
    throw new FrodoError(`No resource types found in import data!`);
  }
  return response;
}

/**
 * Import resource types
 * @param {ResourceTypeExportInterface} importData import data
 * @param {ResultCallback<ResourceTypeSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every resource type is passed to it once, as it happens: a resource type that was imported as the resource type (a resource type that needed no update as it is in the import data), a resource type that could not be imported as an error that names the resource type and carries the cause. Such a resource type is not part of the result and does not stop the others, and the function does not throw for it. Without it, the failures are collected and thrown as one error after every resource type was tried.
 * @returns {Promise<ResourceTypeSkeleton[]>} a promise that resolves to the imported resource type objects
 */
export async function importResourceTypes({
  importData,
  resultCallback = void 0,
  state,
}: {
  importData: ResourceTypeExportInterface;
  resultCallback?: ResultCallback<ResourceTypeSkeleton>;
  state: State;
}): Promise<ResourceTypeSkeleton[]> {
  const response = [];
  const errors = [];
  for (const id of Object.keys(importData.resourcetype)) {
    let imported: ResourceTypeSkeleton | null;
    try {
      const resourceTypeData = importData.resourcetype[id];
      delete resourceTypeData._rev;
      imported = await updateRemote({
        data: resourceTypeData,
        type: 'resource type',
        readFn: async () =>
          await readResourceType({ resourceTypeUuid: id, state }),
        updateFn: async () =>
          await _putResourceType({
            resourceTypeUuid: id,
            resourceTypeData,
            state,
          }),
        createFn: async () =>
          await _createResourceType({ resourceTypeData, state }),
        state,
      });
    } catch (error) {
      if (!resultCallback) {
        errors.push(error);
      } else {
        // the caller reports the failure: name the resource type and keep the cause
        const name = importData.resourcetype[id]?.name;
        resultCallback(
          new FrodoError(
            `Error importing ${getCurrentRealmName(state) + ' realm'} resource type ${name ? `${name} (${id})` : id}`,
            error
          )
        );
      }
      continue;
    }
    response.push(imported);
    // a resource type that needed no update is reported as it is in the import data
    if (resultCallback)
      resultCallback(undefined, imported ?? importData.resourcetype[id]);
  }
  if (errors.length > 0) {
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} resource types`,
      errors
    );
  }
  return response.filter((r) => r);
}

export async function createResourceType({
  resourceTypeData,
  resourceTypeUuid,
  state,
}: {
  resourceTypeData: ResourceTypeSkeleton;
  resourceTypeUuid?: string;
  state: State;
}): Promise<ResourceTypeSkeleton> {
  try {
    if (resourceTypeUuid)
      return await _putResourceType({
        resourceTypeUuid,
        resourceTypeData,
        failIfExists: true,
        state,
      });
    const response = await _createResourceType({ resourceTypeData, state });
    return response;
  } catch (error) {
    throw new FrodoError(
      `Error creating ${getCurrentRealmName(state) + ' realm'} resource type${
        resourceTypeUuid ? ' ' + resourceTypeUuid : ''
      }`,
      error
    );
  }
}
