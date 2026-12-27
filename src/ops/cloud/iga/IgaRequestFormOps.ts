import {
  deleteRequestForm as _deleteRequestForm,
  assignRequestForm,
  getRequestForm,
  getRequestFormAssignments,
  getRequestFormUrl,
  putRequestForm,
  queryRequestForms,
  RequestFormAssignment,
  RequestFormSkeleton,
  unassignRequestForm,
} from '../../../api/cloud/iga/IgaRequestFormApi';
import {
  queryRequestTypes,
  RequestTypeSkeleton,
} from '../../../api/cloud/iga/IgaRequestTypeApi';
import { State } from '../../../shared/State';
import {
  createProgressIndicator,
  debugMessage,
  stopProgressIndicator,
  updateProgressIndicator,
  verboseMessage,
} from '../../../utils/Console';
import {
  getErrorCallback,
  getMetadata,
  getResult,
  transformScriptArraysToStrings,
  transformScriptStringsToArrays,
  updateRemote,
} from '../../../utils/ExportImportUtils';
import { escapeFilterValue } from '../../../utils/QueryFilterUtils';
import { assertAddressableTarget } from '../../../utils/RequestPathUtils';
import { queryApplications } from '../../ApplicationOps';
import { FrodoError, isNotFoundError } from '../../FrodoError';
import { keepExactMatches } from '../../internal/ExactMatch';
import { assertPathBeforeWrites } from '../../internal/RequestPathPrecondition';
import { ExportMetaData, ResultCallback } from '../../OpsTypes';
import { exportRequestType, importRequestTypes } from './IgaRequestTypeOps';
import { readGroupedWorkflows, WorkflowGroups } from './IgaWorkflowOps';

export type RequestForm = {
  /**
   * Read request form
   * @param {string} formId The request form id
   * @returns {Promise<RequestFormSkeleton>} a promise that resolves to a request form object
   */
  readRequestForm(formId: string): Promise<RequestFormSkeleton>;
  /**
   * Read request form by its name. Only a request form whose name is the given name is returned. Since names are NOT necessarily unique, this method will throw if it finds multiple of the same name.
   * @param {string} formName the request form name
   * @returns {Promise<RequestFormSkeleton>} a promise that resolves to a request form object
   */
  readRequestFormByName(formName: string): Promise<RequestFormSkeleton>;
  /**
   * Read all request forms
   * @returns {Promise<RequestFormSkeleton[]>} a promise that resolves to an array of request form objects
   */
  readRequestForms(): Promise<RequestFormSkeleton[]>;
  /**
   * Export request form
   * @param {string} formId the request form id
   * @param {RequestFormExportOptions} options export options
   * @returns {Promise<RequestFormExportInterface>} a promise that resolves to a request form export object
   */
  exportRequestForm(
    formId: string,
    options?: RequestFormExportOptions
  ): Promise<RequestFormExportInterface>;
  /**
   * Export request form by its name. Since names are NOT necessarily unique, this method will throw if it finds multiple of the same name.
   * @param {string} formName the request form name
   * @param {RequestFormExportOptions} options export options
   * @returns {Promise<RequestFormExportInterface>} a promise that resolves to a request form export object
   */
  exportRequestFormByName(
    formName: string,
    options?: RequestFormExportOptions
  ): Promise<RequestFormExportInterface>;
  /**
   * Export all request forms
   * @param {RequestFormExportOptions} options export options
   * @param {ResultCallback<RequestFormExportInterface>} resultCallback Optional callback to process individual results
   * @returns {Promise<RequestFormExportInterface>} a promise that resolves to a request form export object
   */
  exportRequestForms(
    options?: RequestFormExportOptions,
    resultCallback?: ResultCallback<RequestFormExportInterface>
  ): Promise<RequestFormExportInterface>;
  /**
   * Update request form. With force update off nothing is written when the tenant holds the same request form. An id that no request form has creates a request form with an id that the tenant chooses.
   * @param {string} formId the request form id
   * @param {RequestFormSkeleton} formData the request form object
   * @returns {Promise<RequestFormSkeleton | null>} a promise that resolves to a request form object if an update is made, or null if no update is made
   */
  updateRequestForm(
    formId: string,
    formData: RequestFormSkeleton
  ): Promise<RequestFormSkeleton | null>;
  /**
   * Import request forms and their assignments. A request form of the file is written to the form with its id. The tenant gives a new request form an id of its own, so when no form has that id, a form of the same name is used: one that is assigned to one of the same objects; else one of the same type that names the same request type in its categories; else one of the same type and categories that is assigned to nothing. A form is created when there is none, and the import of that form fails when there are several. With force update off, a form and its assignments that the tenant holds already are not written and not returned.
   * @param {RequestFormExportInterface} importData request form import data
   * @param {string} formId The request form id. If supplied, only the request form of that id is imported. Takes priority over formName if it is provided.
   * @param {string} formName The request form name. If supplied, only the request form(s) of that name is imported.
   * @param {RequestFormImportOptions} options import options
   * @param {ResultCallback<RequestFormSkeleton>} resultCallback Optional callback to process individual results
   * @returns {Promise<RequestFormSkeleton[]>} the imported request forms
   */
  importRequestForms(
    importData: RequestFormExportInterface,
    formId?: string,
    formName?: string,
    options?: RequestFormImportOptions,
    resultCallback?: ResultCallback<RequestFormSkeleton>
  ): Promise<RequestFormSkeleton[]>;
  /**
   * Delete request form
   * @param {string} formId the request form id
   * @returns {Promise<RequestFormSkeleton>} a promise that resolves to a request form object
   * @throws {FrodoError} If the request form id leaves the route of the request. The request path guard of the library refuses it, and nothing is sent.
   */
  deleteRequestForm(formId: string): Promise<RequestFormSkeleton>;
  /**
   * Delete request form by its name. Only a request form whose name is the given name is deleted. Since names are NOT necessarily unique, this method will throw if it finds multiple of the same name.
   * @param {string} formName the request form name
   * @returns {Promise<RequestFormSkeleton>} a promise that resolves to a request form object
   * @throws {FrodoError} If no request form has the name, or more than one has: nothing is deleted then. A request form that the tenant lists with an id that leaves the route of the request is not deleted and counts as one that failed, as a delete that fails does: the request for it is refused.
   */
  deleteRequestFormByName(formName: string): Promise<RequestFormSkeleton>;
  /**
   * Delete request forms
   * @param {ResultCallback} resultCallback Optional callback to process individual results
   * @returns {Promise<RequestFormSkeleton[]>} promise that resolves to an array of request form objects
   * @throws {FrodoError} A request form that the tenant lists with an id that leaves the route of the request is not deleted and counts as one that failed, as a delete that fails does: the request for it is refused.
   */
  deleteRequestForms(
    resultCallback?: ResultCallback<RequestFormSkeleton>
  ): Promise<RequestFormSkeleton[]>;
  /**
   * Delete orphaned request form assignments. If no ids are specified, it will remove all orphans. When a workflow, application or request type id is specified, only the assignments of that exact id are looked at, and not those of an id that only starts with the same letters.
   * @param {string} formId The optional request form id. If specified, deletes orphaned assignments for the specified form.
   * @param {string} workflowId The optional workflow id. If specified, deletes orphaned assignments for the specified workflow.
   * @param {string} applicationId The optional application id. If specified, deletes orphaned assignments for the specified application.
   * @param {string} requestTypeId The optional request type id. If specified, deletes orphaned assignments for the specified request type.
   * @param {boolean} onlyWorkflow Optional flag to return only workflow related assignments. Default: false
   * @param {ResultCallback<RequestFormAssignment>} resultCallback Optional callback to process individual results
   * @returns {RequestFormAssignment[]} the deleted orphaned form assignments
   * @throws {FrodoError} If the workflow id leaves the route of the request where it goes into a path: the workflow of a listed assignment is read by its id, the request path guard of the library refuses an id that leaves the route, and nothing is written. The assignments are listed with the id inside a filter, where it is data and is sent as it is (a `#` as `%23`), so an id that no listed assignment carries ends the call with an empty list. The other ids select which assignments are looked at, and the assignments are removed with the body of a POST that holds what the tenant listed.
   */
  deleteOrphanedRequestFormAssignments(
    formId?: string,
    workflowId?: string,
    applicationId?: string,
    requestTypeId?: string,
    onlyWorkflow?: boolean,
    resultCallback?: ResultCallback<RequestFormAssignment>
  ): Promise<RequestFormAssignment[]>;
};

export default (state: State): RequestForm => {
  return {
    readRequestForm(formId: string): Promise<RequestFormSkeleton> {
      return readRequestForm({
        formId,
        state,
      });
    },
    readRequestFormByName(formName: string): Promise<RequestFormSkeleton> {
      return readRequestFormByName({
        formName,
        state,
      });
    },
    readRequestForms(): Promise<RequestFormSkeleton[]> {
      return readRequestForms({
        state,
      });
    },
    exportRequestForm(
      formId: string,
      options: RequestFormExportOptions = { deps: true, useStringArrays: true }
    ): Promise<RequestFormExportInterface> {
      return exportRequestForm({
        formId,
        options,
        state,
      });
    },
    exportRequestFormByName(
      formName: string,
      options: RequestFormExportOptions = { deps: true, useStringArrays: true }
    ): Promise<RequestFormExportInterface> {
      return exportRequestFormByName({
        formName,
        options,
        state,
      });
    },
    exportRequestForms(
      options: RequestFormExportOptions = { deps: true, useStringArrays: true },
      resultCallback: ResultCallback<RequestFormExportInterface> = void 0
    ): Promise<RequestFormExportInterface> {
      return exportRequestForms({
        options,
        resultCallback,
        state,
      });
    },
    updateRequestForm(
      formId: string,
      formData: RequestFormSkeleton
    ): Promise<RequestFormSkeleton | null> {
      return updateRequestForm({
        formId,
        formData,
        state,
      });
    },
    importRequestForms(
      importData: RequestFormExportInterface,
      formId?: string,
      formName?: string,
      options: RequestFormImportOptions = { deps: true },
      resultCallback: ResultCallback<RequestFormSkeleton> = void 0
    ): Promise<RequestFormSkeleton[]> {
      return importRequestForms({
        formId,
        formName,
        importData,
        options,
        resultCallback,
        state,
      });
    },
    deleteRequestForm(formId: string): Promise<RequestFormSkeleton> {
      return deleteRequestForm({
        formId,
        state,
      });
    },
    deleteRequestFormByName(formName: string): Promise<RequestFormSkeleton> {
      return deleteRequestFormByName({
        formName,
        state,
      });
    },
    deleteRequestForms(
      resultCallback: ResultCallback<RequestFormSkeleton> = void 0
    ): Promise<RequestFormSkeleton[]> {
      return deleteRequestForms({
        resultCallback,
        state,
      });
    },
    deleteOrphanedRequestFormAssignments(
      formId?: string,
      workflowId?: string,
      applicationId?: string,
      requestTypeId?: string,
      onlyWorkflow: boolean = false,
      resultCallback: ResultCallback<RequestFormAssignment> = void 0
    ): Promise<RequestFormAssignment[]> {
      return deleteOrphanedRequestFormAssignments({
        formId,
        workflowId,
        applicationId,
        requestTypeId,
        onlyWorkflow,
        resultCallback,
        state,
      });
    },
  };
};

export interface RequestFormExportInterface {
  meta?: ExportMetaData;
  requestForm: Record<string, RequestFormSkeleton>;
  requestType?: Record<string, RequestTypeSkeleton>;
}

/**
 * Request form import options
 */
export interface RequestFormImportOptions {
  /**
   * Include any dependencies (request types).
   */
  deps: boolean;
}

/**
 * Request form export options
 */
export interface RequestFormExportOptions {
  /**
   * Include any dependencies (request types).
   */
  deps: boolean;
  /**
   * Use string arrays to store script code
   */
  useStringArrays: boolean;
}

/**
 * Create an empty request form export template
 * @returns {RequestFormExportInterface} an empty request form export template
 */
export function createRequestFormExportTemplate({
  state,
}: {
  state: State;
}): RequestFormExportInterface {
  return {
    meta: getMetadata({ state }),
    requestForm: {},
    requestType: {},
  };
}

/**
 * Read request form
 * @param {string} formId the request form id
 * @returns {Promise<RequestFormSkeleton>} a promise that resolves to a request form object
 */
export async function readRequestForm({
  formId,
  state,
}: {
  formId: string;
  state: State;
}): Promise<RequestFormSkeleton> {
  try {
    return await getRequestForm({ formId, state });
  } catch (error) {
    throw new FrodoError(`Error reading request form ${formId}`, error);
  }
}

/**
 * Read request form by its name. Since names are NOT necessarily unique, this method will throw if it finds multiple of the same name.
 * @param {string} formName the request form name
 * @returns {Promise<RequestFormSkeleton>} a promise that resolves to a request form object
 */
export async function readRequestFormByName({
  formName,
  state,
}: {
  formName: string;
  state: State;
}): Promise<RequestFormSkeleton> {
  try {
    const answered = await queryRequestForms({
      queryFilter: `name eq "${escapeFilterValue(formName, '"')}"`,
      state,
    });
    // the name goes into the filter of the lookup, which can answer more than the request form that was named
    const forms = keepExactMatches(answered, formName, (form) => form.name);
    if (forms.length !== 1) {
      throw new FrodoError(
        `Expected to find a single request form named '${formName}', but ${forms.length} were found.`
      );
    }
    return forms[0];
  } catch (error) {
    throw new FrodoError(`Error reading request form ${formName}`, error);
  }
}

/**
 * Read all request forms
 * @returns {Promise<RequestFormSkeleton[]>} a promise that resolves to an array of request form objects
 */
export async function readRequestForms({
  state,
}: {
  state: State;
}): Promise<RequestFormSkeleton[]> {
  try {
    return await queryRequestForms({ state });
  } catch (error) {
    throw new FrodoError(`Error reading request forms`, error);
  }
}

/**
 * Export request form
 * @param {string} formId the request form id
 * @param {RequestFormExportOptions} options export options
 * @returns {Promise<RequestFormExportInterface>} a promise that resolves to a request form export object
 */
export async function exportRequestForm({
  formId,
  options = { deps: true, useStringArrays: true },
  state,
}: {
  formId: string;
  options: RequestFormExportOptions;
  state: State;
}): Promise<RequestFormExportInterface> {
  try {
    debugMessage({
      message: `IgaRequestFormOps.exportRequestForm: start`,
      state,
    });
    const form = await readRequestForm({
      formId,
      state,
    });
    const exportData = await prepareFormForExport({
      form,
      options,
      state,
    });
    debugMessage({
      message: `IgaRequestFormOps.exportRequestForm: end`,
      state,
    });
    return exportData;
  } catch (error) {
    throw new FrodoError(`Error exporting request form ${formId}`, error);
  }
}

/**
 * Export request form by its name. Since names are NOT necessarily unique, this method will throw if it finds multiple of the same name.
 * @param {string} formName the request form name
 * @param {RequestFormExportOptions} options export options
 * @returns {Promise<RequestFormExportInterface>} a promise that resolves to a request form export object
 */
export async function exportRequestFormByName({
  formName,
  options = { deps: true, useStringArrays: true },
  state,
}: {
  formName: string;
  options?: RequestFormExportOptions;
  state: State;
}): Promise<RequestFormExportInterface> {
  try {
    debugMessage({
      message: `IgaRequestFormOps.exportRequestFormByName: start`,
      state,
    });
    const form = await readRequestFormByName({
      formName,
      state,
    });
    const exportData = await prepareFormForExport({
      form,
      options,
      state,
    });
    debugMessage({
      message: `IgaRequestFormOps.exportRequestFormByName: end`,
      state,
    });
    return exportData;
  } catch (error) {
    throw new FrodoError(`Error exporting request form ${formName}`, error);
  }
}

/**
 * Export all request forms
 * @param {RequestFormExportOptions} options export options
 * @param {ResultCallback} resultCallback Optional callback to process individual results
 * @returns {Promise<RequestFormExportInterface>} a promise that resolves to a request form export object
 */
export async function exportRequestForms({
  options = { deps: true, useStringArrays: true },
  resultCallback = void 0,
  state,
}: {
  options?: RequestFormExportOptions;
  resultCallback?: ResultCallback<RequestFormExportInterface>;
  state: State;
}): Promise<RequestFormExportInterface> {
  let indicatorId: string;
  try {
    debugMessage({
      message: `IgaRequestFormOps.exportRequestForms: start`,
      state,
    });
    const forms = await readRequestForms({ state });
    indicatorId = createProgressIndicator({
      total: forms.length,
      message: 'Exporting request forms...',
      state,
    });
    const exportData = createRequestFormExportTemplate({ state });
    for (const form of forms) {
      updateProgressIndicator({
        id: indicatorId,
        message: `Exporting request form ${form.name}...`,
        state,
      });
      const formExport = await getResult(
        resultCallback,
        `Error exporting request form ${form.name}`,
        prepareFormForExport,
        {
          form,
          options,
          state,
        }
      );
      if (formExport) {
        Object.assign(exportData.requestForm, formExport.requestForm);
        Object.assign(exportData.requestType, formExport.requestType);
      }
    }
    stopProgressIndicator({
      id: indicatorId,
      message: `Exported ${forms.length} request forms`,
      status: 'success',
      state,
    });
    debugMessage({
      message: `IgaRequestFormOps.exportRequestForms: end`,
      state,
    });
    return exportData;
  } catch (error) {
    stopProgressIndicator({
      id: indicatorId,
      message: `Error exporting request forms`,
      status: 'fail',
      state,
    });
    throw new FrodoError(`Error exporting request forms`, error);
  }
}

/**
 * Update request form
 * @param {string} formId the request form id
 * @param {RequestFormSkeleton} formData the request form object
 * @returns {Promise<RequestFormSkeleton | null>} a promise that resolves to a request form object if an update is made, or null if no update is made
 */
export async function updateRequestForm({
  formId,
  formData,
  state,
}: {
  formId: string;
  formData: RequestFormSkeleton;
  state: State;
}): Promise<RequestFormSkeleton | null> {
  try {
    return await writeRequestForm({
      formId,
      formData,
      readFn: async () => await readRequestForm({ formId, state }),
      state,
    });
  } catch (error) {
    throw new FrodoError(`Error updating request form '${formId}'`, error);
  }
}

/**
 * Write a request form, without its assignments. With force update off and a way to read what the tenant holds, nothing is written
 * when both are the same.
 */
async function writeRequestForm({
  formId,
  formData,
  readFn,
  state,
}: {
  formId: string;
  formData: RequestFormSkeleton;
  readFn?: () => Promise<RequestFormSkeleton>;
  state: State;
}): Promise<RequestFormSkeleton | null> {
  const formDataCopy = { ...formData };
  delete formDataCopy.assignments;
  transformScriptArraysToStrings(formDataCopy.form);
  return await updateRemote({
    data: formDataCopy,
    type: 'request form',
    readFn,
    updateFn: async () =>
      await putRequestForm({ formId, formData: formDataCopy, state }),
    ignoreAttributes: ['metadata'],
    state,
  });
}

/**
 * The request form of the tenant that the import of a request form of a file is written to, or null when the write is to create
 * one. The tenant gives a new request form an id of its own, so the id of the file does not stand for the same form in another
 * tenant, nor in the same tenant once an import has created it: without a form of that id it is a form of the same name.
 */
async function findImportTarget({
  form,
  state,
}: {
  form: RequestFormSkeleton;
  state: State;
}): Promise<{ formId: string; remote: RequestFormSkeleton } | null> {
  try {
    const remote = await getRequestForm({ formId: form.id, state });
    return { formId: form.id, remote };
  } catch (error) {
    if (!isNotFoundError(error)) {
      throw new FrodoError(`Error reading request form ${form.id}`, error);
    }
  }
  const named = keepExactMatches(
    await queryRequestForms({
      queryFilter: `name eq "${escapeFilterValue(form.name, '"')}"`,
      state,
    }),
    form.name,
    (candidate) => candidate.name
  );
  const candidates: { candidate: RequestFormSkeleton; objectIds: string[] }[] =
    [];
  for (const candidate of named) {
    const assignments = await getRequestFormAssignments({
      formId: candidate.id,
      state,
    });
    candidates.push({
      candidate,
      objectIds: assignments.map((assignment) => assignment.objectId),
    });
  }
  const requestTypeId = form.categories?.requestType;
  const wanted = new Set(
    (form.assignments ?? []).map((assignment) => assignment.objectId)
  );
  if (requestTypeId) wanted.add(`requestType/${requestTypeId}`);
  // the first of these rules that finds a form decides
  const rules: ((entry: (typeof candidates)[number]) => boolean)[] = [
    // assigned to one of the same objects
    ({ objectIds }) => objectIds.some((objectId) => wanted.has(objectId)),
    // the categories of a form do not assign it: it names its request type there
    ({ candidate }) =>
      !!requestTypeId &&
      candidate.type === form.type &&
      candidate.categories?.requestType === requestTypeId,
    // assigned to nothing: a form of no object, or the one of an import whose assignments failed
    ({ candidate, objectIds }) =>
      !objectIds.length &&
      candidate.type === form.type &&
      haveSameCategories(candidate, form),
  ];
  for (const rule of rules) {
    const matches = candidates.filter(rule).map((entry) => entry.candidate);
    if (matches.length > 1) {
      throw new FrodoError(
        `No request form has the id '${form.id}', and ${matches.length} request forms named '${form.name}' match it (${matches.map((match) => match.id).join(', ')}). Delete or rename all but one of them, then import again.`
      );
    }
    if (matches.length) {
      return { formId: matches[0].id, remote: matches[0] };
    }
  }
  return null;
}

/** True when two request forms are of the same categories: the tenant holds an absent one as null or leaves it out. */
function haveSameCategories(
  one: RequestFormSkeleton,
  other: RequestFormSkeleton
): boolean {
  return (
    [
      'applicationType',
      'objectType',
      'operation',
      'lcmType',
      'requestType',
    ] as const
  ).every(
    (name) =>
      (one.categories?.[name] ?? null) === (other.categories?.[name] ?? null)
  );
}

/**
 * Write the request form of a file to the tenant. Returns the id of the form in the tenant, and the written form, which is null
 * when the tenant holds the same one already.
 */
async function writeImportedRequestForm({
  form,
  state,
}: {
  form: RequestFormSkeleton;
  state: State;
}): Promise<{ formId: string; written: RequestFormSkeleton | null }> {
  const target = await findImportTarget({ form, state });
  let formData = form;
  if (target && target.formId !== form.id) {
    // the id and the revision of the file are not those of the form that is written
    formData = { ...form, id: target.formId };
    delete formData._rev;
  }
  const written = await writeRequestForm({
    formId: target ? target.formId : form.id,
    formData,
    readFn: target ? async () => target.remote : undefined,
    state,
  });
  const formId = target ? target.formId : written.id;
  if (written && formId !== form.id) {
    verboseMessage({
      message: target
        ? `Request form '${form.name}' of the file (id '${form.id}') was written to the request form '${formId}' of the same name.`
        : `Request form '${form.name}' was created with the id '${formId}'; the file has the id '${form.id}'.`,
      state,
    });
  }
  return { formId, written };
}

/**
 * Import request forms
 * @param {string} formId The request form id. If supplied, only the request form of that id is imported. Takes priority over formName if it is provided.
 * @param {string} formName The request form name. If supplied, only the request form(s) of that name is imported.
 * @param {RequestFormExportInterface} importData request form import data
 * @param {RequestFormImportOptions} options import options
 * @param {ResultCallback<RequestFormSkeleton>} resultCallback Optional callback to process individual results
 * @returns {Promise<RequestFormSkeleton[]>} the imported request forms
 */
export async function importRequestForms({
  formId,
  formName,
  importData,
  options = { deps: true },
  resultCallback = void 0,
  state,
}: {
  formId?: string;
  formName?: string;
  importData: RequestFormExportInterface;
  options?: RequestFormImportOptions;
  resultCallback?: ResultCallback<RequestFormSkeleton>;
  state: State;
}): Promise<RequestFormSkeleton[]> {
  debugMessage({
    message: `IgaRequestFormOps.importRequestForms: start`,
    state,
  });
  // Import request type dependencies
  if (
    options.deps &&
    importData.requestType &&
    Object.keys(importData.requestType).length
  ) {
    try {
      await importRequestTypes({
        //@ts-expect-error Since we ensure requestType exists before this, we can ignore the error
        importData,
        options: { deps: false, onlyCustom: false },
        state,
      });
    } catch (e) {
      if (resultCallback) {
        resultCallback(e, undefined);
      } else {
        throw new FrodoError(`Error importing request type dependencies`, e);
      }
    }
  }
  // Import request forms
  const response = [];
  const report = (message: string, error: Error) => {
    if (!resultCallback) throw new FrodoError(message, error);
    resultCallback(new FrodoError(message, error), undefined);
  };
  for (const existingId of Object.keys(importData.requestForm)) {
    const form = importData.requestForm[existingId];
    const shouldNotImport =
      (formId && formId !== form.id) || (formName && formName !== form.name);
    if (shouldNotImport) continue;
    const outcome = await getResult(
      resultCallback && getErrorCallback(resultCallback),
      `Error importing request form ${form.name}`,
      writeImportedRequestForm,
      { form, state }
    );
    if (!outcome) continue;
    // Import assignments, also for a form that needed no update
    let assigned = false;
    try {
      if (form.assignments?.length) {
        const current = state.getForceUpdate()
          ? []
          : await getRequestFormAssignments({
              formId: outcome.formId,
              state,
            });
        for (const assignment of form.assignments) {
          if (current.some((a) => a.objectId === assignment.objectId)) continue;
          await assignRequestForm({
            formId: outcome.formId,
            objectId: assignment.objectId,
            state,
          });
          assigned = true;
        }
      }
    } catch (error) {
      report(
        `Error importing assignments for request form ${form.name}`,
        error
      );
    }
    if (!outcome.written && !assigned) continue;
    let result = outcome.written;
    try {
      result ??= await readRequestForm({ formId: outcome.formId, state });
      // Get all assignments in case there are others not included in the import
      result.assignments = await getRequestFormAssignments({
        formId: outcome.formId,
        state,
      });
    } catch (error) {
      report(`Error reading request form ${form.name} after import`, error);
    }
    if (!result) continue;
    resultCallback?.(undefined, result);
    response.push(result);
  }
  debugMessage({ message: `IgaRequestFormOps.importRequestForms: end`, state });
  return response;
}

/**
 * Delete request form
 * @param {string} formId the request form id
 * @returns {Promise<RequestFormSkeleton>} a promise that resolves to a request form object
 */
export async function deleteRequestForm({
  formId,
  state,
}: {
  formId: string;
  state: State;
}): Promise<RequestFormSkeleton> {
  try {
    // the assignments are removed before the request that deletes the form, which is the first one that carries its id in a
    // path: ask the guard about that path now, so that an id that it refuses removes no assignment
    assertAddressableTarget(formId);
    assertPathBeforeWrites(getRequestFormUrl({ formId, state }));
    // Must delete request form assignments first before you can delete the request form
    const assignments = await getRequestFormAssignments({ formId, state });
    for (const assignment of assignments) {
      await unassignRequestForm({
        formId: assignment.formId,
        objectId: assignment.objectId,
        state,
      });
    }
    const result = await _deleteRequestForm({ formId, state });
    result.assignments = assignments;
    return result;
  } catch (error) {
    throw new FrodoError(`Error deleting request form ${formId}`, error);
  }
}

/**
 * Delete request form by its name. Since names are NOT necessarily unique, this method will throw if it finds multiple of the same name.
 * @param {string} formName the request form name
 * @returns {Promise<RequestFormSkeleton>} a promise that resolves to a request form object
 */
export async function deleteRequestFormByName({
  formName,
  state,
}: {
  formName: string;
  state: State;
}): Promise<RequestFormSkeleton> {
  try {
    const requestForm = await readRequestFormByName({
      formName,
      state,
    });
    return await deleteRequestForm({
      formId: requestForm.id,
      state,
    });
  } catch (error) {
    throw new FrodoError(`Error deleting request form ${formName}`, error);
  }
}

/**
 * Delete request forms
 * @param {ResultCallback} resultCallback Optional callback to process individual results
 * @returns {Promise<RequestFormSkeleton[]>} promise that resolves to an array of request form objects
 */
export async function deleteRequestForms({
  resultCallback = void 0,
  state,
}: {
  resultCallback?: ResultCallback<RequestFormSkeleton>;
  state: State;
}): Promise<RequestFormSkeleton[]> {
  const forms = await readRequestForms({ state });
  const deletedRequestForms = [];
  for (const form of forms) {
    const result = await getResult(
      resultCallback,
      `Error deleting request form ${form.id}`,
      deleteRequestForm,
      { formId: form.id, state }
    );
    if (result) {
      deletedRequestForms.push(result);
    }
  }
  return deletedRequestForms;
}

/**
 * Keep the assignments of the objects that were named. The object id of an assignment starts with the type of the object and its id,
 * as `<type>/<id>` or `<type>/<id>/...` (`workflow`, `application` or `requestType`). When ids were given, an assignment is kept only
 * if its first part is the type that a given id names and its second part is exactly that id. When no id was given, every
 * assignment is kept.
 * @param {object} params structured and named parameters
 * @param {RequestFormAssignment[]} params.assignments the assignments that the lookup answered
 * @param {Record<string, string | undefined>} params.ids the ids that were given, by the first part of the object id that they go with
 * @returns {RequestFormAssignment[]} the assignments of the objects that were named
 */
function selectAssignmentsOfIds({
  assignments,
  ids,
}: {
  assignments: RequestFormAssignment[];
  ids: Record<string, string | undefined>;
}): RequestFormAssignment[] {
  const wanted = Object.entries(ids).filter(([, id]) => id);
  if (wanted.length === 0) return assignments;
  return assignments.filter((assignment) => {
    const [first, id] = assignment.objectId.split('/');
    return wanted.some(
      ([wantedFirst, wantedId]) => first === wantedFirst && id === wantedId
    );
  });
}

/**
 * Delete orphaned request form assignments. If no ids are specified, it will remove all orphans
 * @param {string} formId The optional request form id. If specified, deletes orphaned assignments for the specified form.
 * @param {string} workflowId The optional workflow id. If specified, deletes orphaned assignments for the specified workflow.
 * @param {string} applicationId The optional application id. If specified, deletes orphaned assignments for the specified application.
 * @param {string} requestTypeId The optional request type id. If specified, deletes orphaned assignments for the specified request type.
 * @param {boolean} onlyWorkflow Optional flag to return only workflow related assignments. Default: false
 * @param {ResultCallback<RequestFormAssignment>} resultCallback Optional callback to process individual results
 * @returns {RequestFormAssignment[]} the deleted orphaned form assignments
 */
export async function deleteOrphanedRequestFormAssignments({
  formId,
  workflowId,
  applicationId,
  requestTypeId,
  onlyWorkflow = false,
  resultCallback = void 0,
  state,
}: {
  formId?: string;
  workflowId?: string;
  applicationId?: string;
  requestTypeId?: string;
  onlyWorkflow?: boolean;
  resultCallback?: ResultCallback<RequestFormAssignment>;
  state: State;
}): Promise<RequestFormAssignment[]> {
  // the workflow is read by its id, and what is read says which assignments are removed
  assertAddressableTarget(workflowId);
  const answered = await getRequestFormAssignments({
    formId,
    workflowId,
    applicationId,
    requestTypeId,
    onlyWorkflow,
    state,
  });
  // the filter selects the assignments whose object id starts with `workflow/<id>`, `application/<id>` or `requestType/<id>`, which
  // also answers the assignments of every other id that starts with the same letters: only those of the ids that were given are looked at
  const assignments = selectAssignmentsOfIds({
    assignments: answered,
    ids: {
      workflow: workflowId,
      application: applicationId,
      requestType: requestTypeId,
    },
  });
  const orphanedAssignments: RequestFormAssignment[] = [];
  const resultAssignments: RequestFormAssignment[] = [];
  let existingWorkflows: WorkflowGroups;
  let existingApplicationIds: Set<string>;
  let existingRequestTypeIds: Set<string>;
  for (const assignment of assignments) {
    const id = assignment.objectId.split('/')[1];
    if (assignment.objectId.startsWith('workflow')) {
      if (!existingWorkflows)
        existingWorkflows = await readGroupedWorkflows({ workflowId, state });
      if (!Object.hasOwn(existingWorkflows, id)) {
        orphanedAssignments.push(assignment);
        continue;
      }
      // If the workflow exists, we check if the assignment is orphaned by the node it references (we must check both draft and published because it must be orphaned by both workflows to count)
      const workflowGroup = existingWorkflows[id];
      const nodeName = assignment.objectId.split('/').pop();
      if (
        (!workflowGroup.draft ||
          !workflowGroup.draft.steps.some((s) => s.name === nodeName)) &&
        (!workflowGroup.published ||
          !workflowGroup.published.steps.some((s) => s.name === nodeName))
      ) {
        orphanedAssignments.push(assignment);
      }
    } else if (assignment.objectId.startsWith('application')) {
      if (!existingApplicationIds)
        existingApplicationIds = new Set(
          (
            await queryApplications({
              filter: applicationId
                ? `_id eq "${escapeFilterValue(applicationId, '"')}"`
                : 'true',
              fields: ['_id'],
              state,
            })
          ).map((a) => a._id)
        );
      if (!existingApplicationIds.has(id)) {
        orphanedAssignments.push(assignment);
      }
    } else if (assignment.objectId.startsWith('requestType')) {
      if (!existingRequestTypeIds)
        existingRequestTypeIds = new Set(
          (
            await queryRequestTypes({
              queryFilter: requestTypeId
                ? `id eq "${escapeFilterValue(requestTypeId, '"')}"`
                : 'true',
              fields: ['id'],
              state,
            })
          ).map((t) => t.id)
        );
      if (!existingRequestTypeIds.has(id)) {
        orphanedAssignments.push(assignment);
      }
    }
  }
  for (const assignment of orphanedAssignments) {
    const result = await getResult(
      resultCallback,
      'Error deleting orphaned assignment',
      unassignRequestForm,
      {
        formId: assignment.formId,
        objectId: assignment.objectId,
        state,
      }
    );
    resultAssignments.push(result);
  }
  return resultAssignments;
}

/**
 * Helper that prepares a form for export
 * @param {RequestFormSkeleton} form the request form data
 * @param {RequestFormExportOptions} options export options
 * @returns {RequestFormExportInterface} the request form export object
 */
async function prepareFormForExport({
  form,
  options,
  state,
}: {
  form: RequestFormSkeleton;
  options: RequestFormExportOptions;
  state: State;
}): Promise<RequestFormExportInterface> {
  const exportData = createRequestFormExportTemplate({ state });
  form.assignments = await getRequestFormAssignments({
    formId: form.id,
    state,
  });
  if (options.deps && form.type === 'request') {
    // There are two sources for request type dependencies, so get the type IDs from both of them.
    //
    // Note: In practice, there should only ever be at most one request type dependency for a form.
    // This is because the UI only lets you set one type per form. However, you can technically have multiple
    // request types per form if you create multiple assignments with different request types using the API
    // or if you have both a requestType category with an assigned requestType as well, so we support exporting
    // all of them if they exist.
    const typeIds = new Set(
      form.assignments
        .filter((a) => a.objectId.startsWith('requestType/'))
        .map((a) => a.objectId.split('/').pop())
        .concat(form.categories?.requestType ?? [])
    );
    exportData.requestType = Object.fromEntries(
      (
        await Promise.all(
          Array.from(typeIds, (typeId) =>
            exportRequestType({
              typeId,
              options: {
                // We don't worry about whether there are other form dependencies besides this form associated
                // with the request type because those other forms are not necessary for the request types
                // (and by extension this form) to exist. The other reason is that if deps is true here,
                // since exportRequestType uses deps: true when exporting request form dependencies,
                // we would end up in an infinite loop of exporting dependencies, so we stop here since
                // the request forms of the request types are not necessary for this form or it's request types
                // to exist.
                deps: false,
                useStringArrays: options.useStringArrays,
                onlyCustom: false,
              },
              state,
            })
          )
        )
      ).flatMap((r) => Object.entries(r.requestType))
    );
  }
  if (options.useStringArrays) {
    transformScriptStringsToArrays(form.form);
  }
  exportData.requestForm[form.id] = form;
  return exportData;
}
