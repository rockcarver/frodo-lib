import { PatchOperationInterface } from '../../../api/ApiTypes';
import {
  getRequestFormAssignments,
  queryRequestForms,
  RequestFormSkeleton,
} from '../../../api/cloud/iga/IgaRequestFormApi';
import {
  createRequestType as _createRequestType,
  deleteRequestType as _deleteRequestType,
  getRequestType,
  patchRequestType,
  putRequestType,
  queryRequestTypes,
  RequestTypeSchema,
  RequestTypeSkeleton,
} from '../../../api/cloud/iga/IgaRequestTypeApi';
import { State } from '../../../shared/State';
import {
  createProgressIndicator,
  debugMessage,
  stopProgressIndicator,
  updateProgressIndicator,
} from '../../../utils/Console';
import {
  getErrorCallback,
  getMetadata,
  getResult,
  updateRemote,
} from '../../../utils/ExportImportUtils';
import { escapeFilterValue } from '../../../utils/QueryFilterUtils';
import { FrodoError } from '../../FrodoError';
import { keepExactMatches } from '../../internal/ExactMatch';
import { ExportMetaData, ResultCallback } from '../../OpsTypes';
import {
  deleteOrphanedRequestFormAssignments,
  exportRequestForm,
  importRequestForms,
} from './IgaRequestFormOps';

export type RequestType = {
  /**
   * Create request type
   * @param {RequestTypeSkeleton} typeData the request type object
   * @returns {Promise<RequestTypeSkeleton>} a promise that resolves to a request type object
   */
  createRequestType(
    typeData: RequestTypeSkeleton
  ): Promise<RequestTypeSkeleton>;
  /**
   * Read request type
   * @param {string} typeId the request type id
   * @returns {Promise<RequestTypeSkeleton>} a promise that resolves to a request type object
   */
  readRequestType(typeId: string): Promise<RequestTypeSkeleton>;
  /**
   * Read request type by its display name. Only a request type whose display name is the given name is returned.
   * @param {string} typeName the request type display name
   * @returns {Promise<RequestTypeSkeleton>} a promise that resolves to a request type object
   */
  readRequestTypeByName(typeName: string): Promise<RequestTypeSkeleton>;
  /**
   * Read all request types
   * @returns {Promise<RequestTypeSkeleton[]>} a promise that resolves to an array of request type objects
   */
  readRequestTypes(): Promise<RequestTypeSkeleton[]>;
  /**
   * Export request type. A call without options, or with `deps`, also exports the request forms that are assigned to the type or that name it in their categories, and the request types of those forms. An assignment that names a request form that no longer exists makes the export of the type fail.
   * @param {string} typeId the request type id
   * @param {RequestTypeExportOptions} options export options
   * @returns {Promise<RequestTypeExportInterface>} a promise that resolves to a request type export object
   */
  exportRequestType(
    typeId: string,
    options?: RequestTypeExportOptions
  ): Promise<RequestTypeExportInterface>;
  /**
   * Export request type by its display name, with its request forms as `exportRequestType` does.
   * @param {string} typeName the request type display name
   * @param {RequestTypeExportOptions} options export options
   * @returns {Promise<RequestTypeExportInterface>} a promise that resolves to a request type export object
   */
  exportRequestTypeByName(
    typeName: string,
    options?: RequestTypeExportOptions
  ): Promise<RequestTypeExportInterface>;
  /**
   * Export all request types, with their request forms as `exportRequestType` does. A type that cannot be exported is handed to the callback and left out; without a callback its error ends the export.
   * @param {RequestTypeExportOptions} options export options
   * @param {ResultCallback<RequestTypeExportInterface>} resultCallback Optional callback to process individual results
   * @returns {Promise<RequestTypeExportInterface>} a promise that resolves to a request type export object
   */
  exportRequestTypes(
    options?: RequestTypeExportOptions,
    resultCallback?: ResultCallback<RequestTypeExportInterface>
  ): Promise<RequestTypeExportInterface>;
  /**
   * Update request type. With force update off nothing is written when the tenant holds the same request type, linked to the same workflow.
   * @param {string} typeId the request type id
   * @param {RequestTypeSkeleton} typeData the request type object
   * @returns {Promise<RequestTypeSkeleton | null>} a promise that resolves to a request type object if an update is made, or null if no update is made
   */
  updateRequestType(
    typeId: string,
    typeData: RequestTypeSkeleton
  ): Promise<RequestTypeSkeleton | null>;
  /**
   * Import request types. A call without options, or with `deps`, then imports the request forms of the file that belong to the imported types: those that are assigned to one of them or name one of them in their categories. An import of a type named by `typeId` or `typeName` assigns these forms only to that type, so that no other request type, LCM operation or application of the tenant loses its form. A form that cannot be imported is handed to the callback as an error. The forms are imported as `importRequestForms` does.
   * @param {RequestTypeExportInterface} importData request type import data
   * @param {string} typeId The request type id. If supplied, only the request type of that id is imported. Takes priority over typeName if they are all provided.
   * @param {string} typeName The request type display name. If supplied, only the request type of that display name is imported.
   * @param {RequestTypeImportOptions} options import options
   * @param {ResultCallback<RequestTypeSkeleton>} resultCallback Optional callback to process individual results
   * @returns {Promise<RequestTypeSkeleton[]>} the imported request types
   */
  importRequestTypes(
    importData: RequestTypeExportInterface,
    typeId?: string,
    typeName?: string,
    options?: RequestTypeImportOptions,
    resultCallback?: ResultCallback<RequestTypeSkeleton>
  ): Promise<RequestTypeSkeleton[]>;
  /**
   * Delete request type
   * @param {string} typeId the request type id
   * @returns {Promise<RequestTypeSkeleton>} a promise that resolves to a request type object
   * @throws {FrodoError} If the request type id leaves the route of the request. The request path guard of the library refuses it, and nothing is sent.
   */
  deleteRequestType(typeId: string): Promise<RequestTypeSkeleton>;
  /**
   * Delete request type by its display name. Only a request type whose display name is the given name is deleted.
   * @param {string} typeName the request type display name
   * @returns {Promise<RequestTypeSkeleton>} a promise that resolves to a request type object
   * @throws {FrodoError} If no request type has the display name, or more than one has: nothing is deleted then. A request type that the tenant lists with an id that leaves the route of the request is not deleted and counts as one that failed, as a delete that fails does: the request for it is refused.
   */
  deleteRequestTypeByName(typeName: string): Promise<RequestTypeSkeleton>;
  /**
   * Delete request types
   * @param {ResultCallback} resultCallback Optional callback to process individual results
   * @returns {Promise<RequestTypeSkeleton[]>} promise that resolves to an array of request type objects
   * @throws {FrodoError} A request type that the tenant lists with an id that leaves the route of the request is not deleted and counts as one that failed, as a delete that fails does: the request for it is refused.
   */
  deleteRequestTypes(
    resultCallback?: ResultCallback<RequestTypeSkeleton>
  ): Promise<RequestTypeSkeleton[]>;
};

export default (state: State): RequestType => {
  return {
    createRequestType(
      typeData: RequestTypeSkeleton
    ): Promise<RequestTypeSkeleton> {
      return createRequestType({
        typeData,
        state,
      });
    },
    readRequestType(typeId: string): Promise<RequestTypeSkeleton> {
      return readRequestType({
        typeId,
        state,
      });
    },
    readRequestTypeByName(typeName: string): Promise<RequestTypeSkeleton> {
      return readRequestTypeByName({
        typeName,
        state,
      });
    },
    readRequestTypes(): Promise<RequestTypeSkeleton[]> {
      return readRequestTypes({
        state,
      });
    },
    exportRequestType(
      typeId: string,
      options: RequestTypeExportOptions = {
        deps: true,
        onlyCustom: false,
        useStringArrays: true,
      }
    ): Promise<RequestTypeExportInterface> {
      return exportRequestType({
        typeId,
        options,
        state,
      });
    },
    exportRequestTypeByName(
      typeName: string,
      options: RequestTypeExportOptions = {
        deps: true,
        onlyCustom: false,
        useStringArrays: true,
      }
    ): Promise<RequestTypeExportInterface> {
      return exportRequestTypeByName({
        typeName,
        options,
        state,
      });
    },
    exportRequestTypes(
      options: RequestTypeExportOptions = {
        deps: true,
        onlyCustom: false,
        useStringArrays: true,
      },
      resultCallback: ResultCallback<RequestTypeExportInterface> = void 0
    ): Promise<RequestTypeExportInterface> {
      return exportRequestTypes({
        options,
        resultCallback,
        state,
      });
    },
    updateRequestType(
      typeId: string,
      typeData: RequestTypeSkeleton
    ): Promise<RequestTypeSkeleton | null> {
      return updateRequestType({
        typeId,
        typeData,
        state,
      });
    },
    importRequestTypes(
      importData: RequestTypeExportInterface,
      typeId?: string,
      typeName?: string,
      options: RequestTypeImportOptions = {
        deps: true,
        onlyCustom: false,
      },
      resultCallback: ResultCallback<RequestTypeSkeleton> = void 0
    ): Promise<RequestTypeSkeleton[]> {
      return importRequestTypes({
        typeId,
        typeName,
        importData,
        options,
        resultCallback,
        state,
      });
    },
    deleteRequestType(typeId: string): Promise<RequestTypeSkeleton> {
      return deleteRequestType({
        typeId,
        state,
      });
    },
    deleteRequestTypeByName(typeName: string): Promise<RequestTypeSkeleton> {
      return deleteRequestTypeByName({
        typeName,
        state,
      });
    },
    deleteRequestTypes(
      resultCallback: ResultCallback<RequestTypeSkeleton> = void 0
    ): Promise<RequestTypeSkeleton[]> {
      return deleteRequestTypes({
        resultCallback,
        state,
      });
    },
  };
};

export interface RequestTypeExportInterface {
  meta?: ExportMetaData;
  requestType: Record<string, RequestTypeSkeleton>;
  requestForm?: Record<string, RequestFormSkeleton>;
}

/**
 * Request type import options
 */
export interface RequestTypeImportOptions {
  /**
   * Include request form dependencies in import if true. A call without options includes them, options without this member do not.
   */
  deps?: boolean;
  /**
   * Include only custom request types in import if true, also when a type is named by id or name.
   * Note that non-custom request type imports will only modify the workflow ID as in the UI.
   */
  onlyCustom: boolean;
}

/**
 * Request type export options
 */
export interface RequestTypeExportOptions {
  /**
   * Include request form dependencies in export if true. A call without options includes them, options without this member do not.
   */
  deps?: boolean;
  /**
   * Include only custom request types in export if true
   */
  onlyCustom: boolean;
  /**
   * Use string arrays to store script code
   */
  useStringArrays: boolean;
}

/**
 * Create an empty request type export template
 * @returns {RequestTypeExportInterface} an empty request type export template
 */
export function createRequestTypeExportTemplate({
  state,
}: {
  state: State;
}): RequestTypeExportInterface {
  return {
    meta: getMetadata({ state }),
    requestType: {},
    requestForm: {},
  };
}

/**
 * Create request type
 * @param {RequestTypeSkeleton} typeData the request type object
 * @returns {Promise<RequestTypeSkeleton>} a promise that resolves to a request type object
 */
export async function createRequestType({
  typeData,
  state,
}: {
  typeData: RequestTypeSkeleton;
  state: State;
}): Promise<RequestTypeSkeleton> {
  try {
    typeData = prepareRequestTypeForImport(typeData);
    return await _createRequestType({ typeData, state });
  } catch (error) {
    throw new FrodoError(
      `Error creating request type ${typeData.displayName}`,
      error
    );
  }
}

/**
 * Read request type
 * @param {string} typeId the request type id
 * @returns {Promise<RequestTypeSkeleton>} a promise that resolves to a request type object
 */
export async function readRequestType({
  typeId,
  state,
}: {
  typeId: string;
  state: State;
}): Promise<RequestTypeSkeleton> {
  try {
    return await getRequestType({ typeId, state });
  } catch (error) {
    throw new FrodoError(`Error reading request type ${typeId}`, error);
  }
}

/**
 * Read request type by its display name
 * @param {string} typeName the request type display name
 * @returns {Promise<RequestTypeSkeleton>} a promise that resolves to a request type object
 */
export async function readRequestTypeByName({
  typeName,
  state,
}: {
  typeName: string;
  state: State;
}): Promise<RequestTypeSkeleton> {
  try {
    const answered = await queryRequestTypes({
      queryFilter: `displayName eq "${escapeFilterValue(typeName, '"')}"`,
      state,
    });
    // the name goes into the filter of the lookup, which can answer more than the request type that was named
    const types = keepExactMatches(
      answered,
      typeName,
      (type) => type.displayName
    );
    if (types.length !== 1) {
      throw new FrodoError(
        `Expected to find a single request type named '${typeName}', but ${types.length} were found.`
      );
    }
    return types[0];
  } catch (error) {
    throw new FrodoError(`Error reading request type ${typeName}`, error);
  }
}

/**
 * Read all request types
 * @returns {Promise<RequestTypeSkeleton[]>} a promise that resolves to an array of request type objects
 */
export async function readRequestTypes({
  state,
}: {
  state: State;
}): Promise<RequestTypeSkeleton[]> {
  try {
    return await queryRequestTypes({ state });
  } catch (error) {
    throw new FrodoError(`Error reading request types`, error);
  }
}

/**
 * Export request type
 * @param {string} typeId the request type id
 * @param {RequestTypeExportOptions} options export options
 * @returns {Promise<RequestTypeExportInterface>} a promise that resolves to a request type export object
 */
export async function exportRequestType({
  typeId,
  options = { deps: true, onlyCustom: false, useStringArrays: true },
  state,
}: {
  typeId: string;
  options: RequestTypeExportOptions;
  state: State;
}): Promise<RequestTypeExportInterface> {
  try {
    debugMessage({
      message: `IgaRequestTypeOps.exportRequestType: start`,
      state,
    });
    const type = await readRequestType({
      typeId,
      state,
    });
    const exportData = await prepareRequestTypeForExport({
      typeData: type,
      options,
      state,
    });
    debugMessage({
      message: `IgaRequestTypeOps.exportRequestType: end`,
      state,
    });
    return exportData;
  } catch (error) {
    throw new FrodoError(`Error exporting request type ${typeId}`, error);
  }
}

/**
 * Export request type by its display name
 * @param {string} typeName the request type display name
 * @param {RequestTypeExportOptions} options export options
 * @returns {Promise<RequestTypeExportInterface>} a promise that resolves to a request type export object
 */
export async function exportRequestTypeByName({
  typeName,
  options = { deps: true, onlyCustom: false, useStringArrays: true },
  state,
}: {
  typeName: string;
  options: RequestTypeExportOptions;
  state: State;
}): Promise<RequestTypeExportInterface> {
  try {
    debugMessage({
      message: `IgaRequestTypeOps.exportRequestTypeByName: start`,
      state,
    });
    const type = await readRequestTypeByName({
      typeName,
      state,
    });
    const exportData = await prepareRequestTypeForExport({
      typeData: type,
      options,
      state,
    });
    debugMessage({
      message: `IgaRequestTypeOps.exportRequestTypeByName: end`,
      state,
    });
    return exportData;
  } catch (error) {
    throw new FrodoError(`Error exporting request type ${typeName}`, error);
  }
}

/**
 * Export all request types
 * @param {RequestTypeExportOptions} options export options
 * @param {ResultCallback<RequestTypeExportInterface>} resultCallback Optional callback to process individual results
 * @returns {Promise<RequestTypeExportInterface>} a promise that resolves to a request type export object
 */
export async function exportRequestTypes({
  options = { deps: true, onlyCustom: false, useStringArrays: true },
  resultCallback = void 0,
  state,
}: {
  options?: RequestTypeExportOptions;
  resultCallback?: ResultCallback<RequestTypeExportInterface>;
  state: State;
}): Promise<RequestTypeExportInterface> {
  let indicatorId: string;
  try {
    debugMessage({
      message: `IgaRequestTypeOps.exportRequestTypes: start`,
      state,
    });
    const exportData = createRequestTypeExportTemplate({ state });
    const requestTypes = (await readRequestTypes({ state })).filter(
      (t) => !options.onlyCustom || t.custom
    );
    indicatorId = createProgressIndicator({
      total: requestTypes.length,
      message: 'Exporting request types...',
      state,
    });
    for (const requestType of requestTypes) {
      updateProgressIndicator({
        id: indicatorId,
        message: `Exporting request type ${requestType.displayName}...`,
        state,
      });
      const typeExport = await getResult(
        resultCallback,
        `Error exporting request type ${requestType.displayName}`,
        prepareRequestTypeForExport,
        {
          typeData: requestType,
          options,
          state,
        }
      );
      // nothing when the callback took the error of this type
      if (typeExport) {
        Object.assign(exportData.requestType, typeExport.requestType);
        Object.assign(exportData.requestForm, typeExport.requestForm);
      }
    }
    stopProgressIndicator({
      id: indicatorId,
      message: `Exported ${requestTypes.length} request types`,
      status: 'success',
      state,
    });
    debugMessage({
      message: `IgaRequestTypeOps.exportRequestTypes: end`,
      state,
    });
    return exportData;
  } catch (error) {
    stopProgressIndicator({
      id: indicatorId,
      message: `Error exporting request types`,
      status: 'fail',
      state,
    });
    throw new FrodoError(`Error exporting request types`, error);
  }
}

/**
 * Update request type
 * @param {string} typeId the request type id
 * @param {RequestTypeSkeleton} typeData the request type object
 * @returns {Promise<RequestTypeSkeleton | null>} a promise that resolves to a request type object if an update is made, or null if no update is made
 */
export async function updateRequestType({
  typeId,
  typeData,
  state,
}: {
  typeId: string;
  typeData: RequestTypeSkeleton;
  state: State;
}): Promise<RequestTypeSkeleton | null> {
  try {
    typeData = prepareRequestTypeForImport(typeData);
    return await updateRemote({
      data: typeData,
      type: 'request type',
      readFn: async () => await readRequestType({ typeId, state }),
      updateFn: async () =>
        await putRequestType({
          typeId,
          typeData,
          state,
        }),
      isDifferent: (remote) => workflowIdOf(remote) !== workflowIdOf(typeData),
      ignoreAttributes: ['metadata'],
      state,
    });
  } catch (error) {
    throw new FrodoError(`Error updating request type '${typeId}'`, error);
  }
}

/**
 * Import request types
 * @param {string} typeId The request type id. If supplied, only the request type of that id is imported. Takes priority over typeName if they are all provided.
 * @param {string} typeName The request type display name. If supplied, only the request type of that display name is imported.
 * @param {RequestTypeExportInterface} importData request type import data
 * @param {RequestTypeImportOptions} options import options
 * @param {ResultCallback<RequestTypeSkeleton>} resultCallback Optional callback to process individual results
 * @returns {Promise<RequestTypeSkeleton[]>} the imported request types
 */
export async function importRequestTypes({
  typeId,
  typeName,
  importData,
  options = {
    deps: true,
    onlyCustom: false,
  },
  resultCallback = void 0,
  state,
}: {
  typeId?: string;
  typeName?: string;
  importData: RequestTypeExportInterface;
  options?: RequestTypeImportOptions;
  resultCallback?: ResultCallback<RequestTypeSkeleton>;
  state: State;
}): Promise<RequestTypeSkeleton[]> {
  debugMessage({
    message: `IgaRequestTypeOps.importRequestTypes: start`,
    state,
  });
  const response = [];
  // the ids of the types whose forms are imported below: every selected type that did not fail
  const importedTypeIds = new Set<string>();
  for (const existingId of Object.keys(importData.requestType)) {
    const requestType = importData.requestType[existingId];
    const shouldNotImport =
      (typeId && typeId !== requestType.id) ||
      (typeName && typeName !== requestType.displayName) ||
      (options.onlyCustom && !requestType.custom);
    if (shouldNotImport) continue;
    let failed = false;
    response.push(
      await getResult(
        resultCallback &&
          ((error, result: RequestTypeSkeleton) => {
            failed ||= !!error;
            resultCallback(error, result);
          }),
        `Error importing request type ${requestType.displayName}`,
        importRequestType,
        { requestType, state }
      )
    );
    // a type without an id would stand for every form that names no type
    if (!failed && requestType.id) importedTypeIds.add(requestType.id);
  }
  // Must import request forms after request types because the request form assignments that get imported as part of the request form imports need the request types to already exist
  if (options.deps) {
    const requestForm = formsOfRequestTypes(
      importData.requestForm,
      importedTypeIds,
      !!(typeId || typeName)
    );
    if (Object.keys(requestForm).length) {
      await importRequestForms({
        importData: { requestForm },
        options: { deps: false },
        resultCallback: resultCallback && getErrorCallback(resultCallback),
        state,
      });
    }
  }
  debugMessage({ message: `IgaRequestTypeOps.importRequestTypes: end`, state });
  return response.filter((t) => t);
}

/**
 * Helper that imports one request type of a file
 * @param {RequestTypeSkeleton} requestType the request type of the file
 * @returns {Promise<RequestTypeSkeleton | null>} the written request type, or null if no update is made
 */
async function importRequestType({
  requestType,
  state,
}: {
  requestType: RequestTypeSkeleton;
  state: State;
}): Promise<RequestTypeSkeleton | null> {
  requestType = prepareRequestTypeForImport(requestType);
  return await updateRemote({
    data: requestType,
    type: 'request type',
    readFn: async () =>
      await readRequestType({
        typeId: requestType.id,
        state,
      }),
    updateFn: async () => {
      if (requestType.custom) {
        return await createRequestType({
          typeData: requestType,
          state,
        });
      }
      const ops: PatchOperationInterface[] = [
        // For some reason the UI will patch customValidation to null during an update on a non-custom request type, so we do the same here just to be safe
        {
          operation: 'replace',
          field: '/customValidation',
          value: null,
        },
        // We want to remove any custom schema if applicable since it's not a custom request type
        {
          operation: 'remove',
          field: '/schemas/custom',
        },
        // We want to set the custom field to false since it's not a custom request type (removing the field doesn't work)
        {
          operation: 'replace',
          field: '/custom',
          value: false,
        },
      ];
      if (requestType.workflow?.id) {
        ops.push({
          operation: 'replace',
          field: '/workflow/id',
          value: requestType.workflow.id,
        });
      }
      return await patchRequestType({
        typeId: requestType.id,
        ops,
        // Must use low level api to patch non-custom request types
        useLowLevelApi: true,
        state,
      });
    },
    createFn: async () =>
      await createRequestType({
        typeData: requestType,
        state,
      }),
    notFoundCheck: (error) =>
      // Need to check if it's non custom because, if it is custom, it should return false since it already attempted a create.
      !requestType.custom &&
      error.response?.status === 404 &&
      error.response?.data?.message &&
      error.response.data.message === "Request Type Id doesn't exist",
    // a custom type is written as a whole, a built-in type only gets the workflow id that the file names
    isDifferent: (remote) =>
      (requestType.custom || !!requestType.workflow?.id) &&
      workflowIdOf(remote) !== workflowIdOf(requestType),
    ignoreAttributes: ['metadata'],
    state,
  });
}

/**
 * The id of the workflow of a request type. The comparison of `updateRemote` leaves out `id` at every depth, so it is compared here.
 */
function workflowIdOf(requestType: RequestTypeSkeleton): string | null {
  return requestType?.workflow?.id ?? null;
}

/**
 * The request forms of a file that belong to one of the request types: assigned to it, or naming it in their categories. With
 * `onlyTheirAssignments` each form keeps only its assignments to these request types.
 */
function formsOfRequestTypes(
  forms: Record<string, RequestFormSkeleton> | undefined,
  typeIds: Set<string>,
  onlyTheirAssignments: boolean
): Record<string, RequestFormSkeleton> {
  const isOfTheTypes = ({ objectId }: { objectId?: string }) =>
    !!objectId?.startsWith('requestType/') &&
    typeIds.has(objectId.slice('requestType/'.length));
  return Object.fromEntries(
    Object.entries(forms ?? {})
      .filter(
        ([, form]) =>
          typeIds.has(form.categories?.requestType) ||
          (form.assignments ?? []).some(isOfTheTypes)
      )
      .map(([id, form]) => [
        id,
        onlyTheirAssignments
          ? {
              ...form,
              assignments: (form.assignments ?? []).filter(isOfTheTypes),
            }
          : form,
      ])
  );
}

/**
 * Delete request type
 * @param {string} typeId the request type id
 * @returns {Promise<RequestTypeSkeleton>} a promise that resolves to a request type object
 */
export async function deleteRequestType({
  typeId,
  state,
}: {
  typeId: string;
  state: State;
}): Promise<RequestTypeSkeleton> {
  try {
    const deletedRequestType = await _deleteRequestType({ typeId, state });
    await deleteOrphanedRequestFormAssignments({
      requestTypeId: typeId,
      state,
    });
    return deletedRequestType;
  } catch (error) {
    throw new FrodoError(`Error deleting request type ${typeId}`, error);
  }
}

/**
 * Delete request type by its display name
 * @param {string} typeName the request type display name
 * @returns {Promise<RequestTypeSkeleton>} a promise that resolves to a request type object
 */
export async function deleteRequestTypeByName({
  typeName,
  state,
}: {
  typeName: string;
  state: State;
}): Promise<RequestTypeSkeleton> {
  try {
    const requestType = await readRequestTypeByName({
      typeName,
      state,
    });
    return await deleteRequestType({
      typeId: requestType.id,
      state,
    });
  } catch (error) {
    throw new FrodoError(`Error deleting request type ${typeName}`, error);
  }
}

/**
 * Delete request types
 * @param {ResultCallback} resultCallback Optional callback to process individual results
 * @returns {Promise<RequestTypeSkeleton[]>} promise that resolves to an array of request type objects
 */
export async function deleteRequestTypes({
  resultCallback = void 0,
  state,
}: {
  resultCallback?: ResultCallback<RequestTypeSkeleton>;
  state: State;
}): Promise<RequestTypeSkeleton[]> {
  const result = await readRequestTypes({ state });
  // Unable to delete non-custom request types, so filter them out
  const requestTypes = result.filter((s) => s.custom);
  const deletedRequestTypes = [];
  for (const requestType of requestTypes) {
    const result = await getResult(
      resultCallback,
      `Error deleting request type ${requestType.id}`,
      deleteRequestType,
      { typeId: requestType.id, state }
    );
    if (result) {
      deletedRequestTypes.push(result);
    }
  }
  return deletedRequestTypes;
}

/**
 * Helper that prepares a request type for export
 * @param {RequestTypeSkeleton} typeData the request type data
 * @param {RequestTypeExportOptions} options export options
 * @returns {Promise<RequestTypeExportInterface>} the request type export object
 */
async function prepareRequestTypeForExport({
  typeData,
  options,
  state,
}: {
  typeData: RequestTypeSkeleton;
  options: RequestTypeExportOptions;
  state: State;
}): Promise<RequestTypeExportInterface> {
  const exportData = createRequestTypeExportTemplate({ state });
  if (
    options.useStringArrays &&
    typeData.validation &&
    typeof typeData.validation.source === 'string'
  ) {
    typeData.validation.source = typeData.validation.source.split('\n');
  }

  // We do this step before dependencies because if deps is true then it will be overridden by the later version of the request type that is read.
  exportData.requestType[typeData.id] = typeData;

  if (options.deps) {
    // There are two sources for request form dependencies, so get the ids for all of them before exporting them.
    //
    // Note: For assignments, you can only have one form assigned to a specific request type, if you try to assign
    // the request type to another form it will unassign the previous form assignment (this is also detailed in the docs:
    // https://docs.pingidentity.com/pingoneaic/identity-governance/administration/governance-forms-custom-request.html#key_points).
    // However, you can have a request type referenced by multiple forms with the categories attribute, so we pull all forms that
    // reference the request type.
    // the query matches the start of the object id, which also finds a type whose id only starts with this one
    const assignments = keepExactMatches(
      await getRequestFormAssignments({
        requestTypeId: typeData.id,
        state,
      }),
      `requestType/${typeData.id}`,
      (assignment) => assignment.objectId
    );
    const forms = await queryRequestForms({
      queryFilter: `categories/requestType eq "${escapeFilterValue(typeData.id, '"')}"`,
      fields: ['id'],
      state,
    });

    const formIds = new Set(
      assignments.map((a) => a.formId).concat(forms.map((f) => f.id))
    );

    const dependencyExports = await Promise.all(
      Array.from(formIds, (formId) =>
        exportRequestForm({
          formId,
          options: {
            // In practice, this form will not have other request type dependencies, meaning false would be fine here. However, because
            // it is possible to have multiple request type dependencies on a form, we do deps: true here to pull those types. This has
            // the downside of exporting this request type twice, but it's not a big deal since request types are small configurations and we
            // end up just merging it into the final export anyways as if it was the only one exported (along with any others). Since
            // deps is always false when the request form exports its dependencies, we won't run into an infinite loop here.
            deps: true,
            useStringArrays: options.useStringArrays,
          },
          state,
        })
      )
    );

    for (const dependencyExport of dependencyExports) {
      Object.assign(exportData.requestForm, dependencyExport.requestForm);
      Object.assign(exportData.requestType, dependencyExport.requestType);
    }
  }

  return exportData;
}

/**
 * Helper that prepares a request type for import
 * @param {RequestTypeSkeleton} typeData the request type data
 * @returns {RequestTypeSkeleton} the updated request type data
 */
function prepareRequestTypeForImport(
  typeData: RequestTypeSkeleton
): RequestTypeSkeleton {
  if (Array.isArray(typeData.validation?.source)) {
    typeData.validation.source = typeData.validation.source.join('\n');
  }
  // There is a bug with the import endpoint (both PUT and POST, as of AIC version 20814.0) where if the common array has an object, but the custom array doesn't have one at the first position,
  // it will throw a 500 error, so we add in an empty object to the custom array so that on import it will import successfully.
  if (
    Array.isArray(typeData.schemas?.common) &&
    typeData.schemas.common.some(
      (o) => typeof o === 'object' && !Array.isArray(o) && o !== null
    )
  ) {
    if (
      !Array.isArray(typeData.schemas.custom) ||
      typeData.schemas.custom.length === 0
    ) {
      typeData.schemas.custom = [{}] as RequestTypeSchema[];
    } else if (
      typeof typeData.schemas.custom[0] !== 'object' ||
      typeData.schemas.custom[0] === null
    ) {
      typeData.schemas.custom.unshift({} as RequestTypeSchema);
    }
  }
  return typeData;
}
