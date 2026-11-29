import { EventSkeleton, queryEvents } from '../../../api/cloud/iga/IgaEventApi';
import {
  getRequestFormAssignments,
  RequestFormSkeleton,
} from '../../../api/cloud/iga/IgaRequestFormApi';
import {
  queryRequestTypes,
  RequestTypeSkeleton,
} from '../../../api/cloud/iga/IgaRequestTypeApi';
import {
  deleteDraftWorkflow as _deleteDraftWorkflow,
  deletePublishedWorkflow as _deletePublishedWorkflow,
  publishWorkflow as _publishWorkflow,
  getDraftWorkflow,
  getPublishedWorkflow,
  putWorkflow,
  queryWorkflows,
  WorkflowSkeleton,
} from '../../../api/cloud/iga/IgaWorkflowApi';
import { VariableSkeleton } from '../../../api/cloud/VariablesApi';
import { State } from '../../../shared/State';
import {
  createProgressIndicator,
  debugMessage,
  stopProgressIndicator,
  updateProgressIndicator,
} from '../../../utils/Console';
import {
  getErrorCallback,
  getIGANotificationEmailTemplateDependencies,
  getMetadata,
  getResult,
  objectRecurse,
  settlePromises,
  transformScriptArraysToStrings,
  transformScriptStringsToArrays,
} from '../../../utils/ExportImportUtils';
import { mergeDeep } from '../../../utils/JsonUtils';
import {
  EmailTemplateSkeleton,
  importEmailTemplates,
} from '../../EmailTemplateOps';
import { FrodoError } from '../../FrodoError';
import { assertRequestSegment } from '../../internal/RequestPathIds';
import { ExportMetaData, ResultCallback } from '../../OpsTypes';
import { importVariables } from '../VariablesOps';
import { importEvents } from './IgaEventOps';
import {
  createRequestFormExportTemplate,
  deleteOrphanedRequestFormAssignments,
  exportRequestForm,
  importRequestForms,
  RequestFormExportInterface,
} from './IgaRequestFormOps';
import { exportRequestType, importRequestTypes } from './IgaRequestTypeOps';

export type Workflow = {
  /**
   * Publish an existing draft workflow
   * @param {string} workflowId the workflow id
   * @returns {Promise<WorkflowSkeleton>} a promise that resolves to the published workflow object
   */
  publishWorkflow(workflowId: string): Promise<WorkflowSkeleton>;
  /**
   * Read draft workflow
   * @param {string} workflowId the workflow id
   * @returns {Promise<WorkflowSkeleton>} a promise that resolves to a workflow object
   */
  readDraftWorkflow(workflowId: string): Promise<WorkflowSkeleton>;
  /**
   * Read published workflow
   * @param {string} workflowId the workflow id
   * @returns {Promise<WorkflowSkeleton>} a promise that resolves to a workflow object
   */
  readPublishedWorkflow(workflowId: string): Promise<WorkflowSkeleton>;
  /**
   * Read workflow group
   * @param {string} workflowId the workflow id
   * @returns {Promise<WorkflowGroup>} a promise that resolves to a grouped workflow object (contains both draft and published versions)
   */
  readWorkflowGroup(workflowId: string): Promise<WorkflowGroup>;
  /**
   * Read all workflows
   * @returns {Promise<WorkflowSkeleton[]>} a promise that resolves to an array of workflow objects
   */
  readWorkflows(): Promise<WorkflowSkeleton[]>;
  /**
   * Read all workflow groups
   * @returns {Promise<WorkflowGroup[]>} a promise that resolves to an array of grouped workflow objects (contain both draft and published versions)
   */
  readWorkflowGroups(): Promise<WorkflowGroup[]>;
  /**
   * Export workflow
   * @param {string} workflowId the workflow id
   * @param {WorkflowExportOptions} options workflow export options
   * @returns {Promise<WorkflowExportInterface>} a promise that resolves to a workflow export object
   */
  exportWorkflow(
    workflowId: string,
    options?: WorkflowExportOptions
  ): Promise<WorkflowExportInterface>;
  /**
   * Export all workflows
   * @param {WorkflowExportOptions} options workflow export options
   * @param {ResultCallback} resultCallback Optional callback to process individual results
   * @returns {Promise<WorkflowExportInterface>} a promise that resolves to a workflow export object
   */
  exportWorkflows(
    options?: WorkflowExportOptions,
    resultCallback?: ResultCallback<WorkflowExportInterface>
  ): Promise<WorkflowExportInterface>;
  /**
   * Update workflow
   * @param {string} workflowId the workflow id
   * @param {WorkflowSkeleton} workflowData the workflow object
   * @returns {Promise<WorkflowSkeleton>} a promise that resolves to a workflow object
   */
  updateWorkflow(
    workflowId: string,
    workflowData: WorkflowSkeleton
  ): Promise<WorkflowSkeleton>;
  /**
   * Import workflows
   * @param {string} workflowId The workflow id. If supplied, only the workflow of that id is imported.
   * @param {WorkflowExportInterface} importData workflow import data
   * @param {WorkflowImportOptions} options workflow import options
   * @param {ResultCallback<WorkflowSkeleton>} resultCallback Optional callback to process individual results
   * @returns {Promise<WorkflowSkeleton[]>} the imported workflows
   */
  importWorkflows(
    workflowId: string,
    importData: WorkflowExportInterface,
    options?: WorkflowImportOptions,
    resultCallback?: ResultCallback<WorkflowSkeleton>
  ): Promise<WorkflowSkeleton[]>;
  /**
   * Delete draft workflow
   * @param {string} workflowId the workflow id
   * @param {WorkflowDeleteOptions} options workflow delete options
   * @returns {Promise<WorkflowSkeleton>} a promise that resolves to a workflow object
   * @throws {FrodoError} If the workflow id is not one name (it is empty, `.` or `..`, or holds a slash, a backslash, `?`, `#`, `%`, a control character or a lone surrogate, or starts or ends with a blank). Nothing is requested then.
   */
  deleteDraftWorkflow(
    workflowId: string,
    options?: WorkflowDeleteOptions
  ): Promise<WorkflowSkeleton>;
  /**
   * Delete published workflow
   * @param {string} workflowId the workflow id
   * @param {WorkflowDeleteOptions} options workflow delete options
   * @returns {Promise<WorkflowSkeleton>} a promise that resolves to a workflow object
   * @throws {FrodoError} If the workflow id is not one name (it is empty, `.` or `..`, or holds a slash, a backslash, `?`, `#`, `%`, a control character or a lone surrogate, or starts or ends with a blank). Nothing is requested then.
   */
  deletePublishedWorkflow(
    workflowId: string,
    options?: WorkflowDeleteOptions
  ): Promise<WorkflowSkeleton>;
  /**
   * Delete workflow
   * @param {string} workflowId the workflow id
   * @param {boolean} deleteDraft true to attempt to delete the draft workflow. Default: true
   * @param {boolean} deletePublished true to attempt to delete the published workflow. Default: true
   * @param {WorkflowDeleteOptions} options workflow delete options
   * @param {ResultCallback} resultCallback Optional callback to process individual results
   * @returns {Promise<WorkflowGroup>} a promise that resolves to a workflow group object
   * @throws {FrodoError} If the workflow id is not one name (it is empty, `.` or `..`, or holds a slash, a backslash, `?`, `#`, `%`, a control character or a lone surrogate, or starts or ends with a blank). Nothing is requested then (the draft and the published workflow are neither deleted, and the result callback is not called).
   */
  deleteWorkflow(
    workflowId: string,
    deleteDraft?: boolean,
    deletePublished?: boolean,
    options?: WorkflowDeleteOptions,
    resultCallback?: ResultCallback<WorkflowSkeleton>
  ): Promise<WorkflowGroup>;
  /**
   * Delete workflows
   * @param {boolean} deleteDraft true to attempt to delete draft workflows. Default: true
   * @param {boolean} deletePublished true to attempt to delete published workflows. Default: true
   * @param {WorkflowDeleteOptions} options workflow delete options
   * @param {ResultCallback} resultCallback Optional callback to process individual results
   * @returns {Promise<WorkflowSkeleton[]>} promise that resolves to an array of workflow objects
   * @throws {FrodoError} A listed workflow that the tenant lists with an id that is not one name is not deleted and counts as one that failed, as a delete that fails does: no request is sent for it.
   */
  deleteWorkflows(
    deleteDraft?: boolean,
    deletePublished?: boolean,
    options?: WorkflowDeleteOptions,
    resultCallback?: ResultCallback<WorkflowSkeleton>
  ): Promise<WorkflowSkeleton[]>;
};

export default (state: State): Workflow => {
  return {
    publishWorkflow(workflowId: string): Promise<WorkflowSkeleton> {
      return publishWorkflow({
        workflowId,
        state,
      });
    },
    readDraftWorkflow(workflowId: string): Promise<WorkflowSkeleton> {
      return readDraftWorkflow({
        workflowId,
        state,
      });
    },
    readPublishedWorkflow(workflowId: string): Promise<WorkflowSkeleton> {
      return readPublishedWorkflow({
        workflowId,
        state,
      });
    },
    readWorkflowGroup(workflowId: string): Promise<WorkflowGroup> {
      return readWorkflowGroup({
        workflowId,
        state,
      });
    },
    readWorkflows(): Promise<WorkflowSkeleton[]> {
      return readWorkflows({
        state,
      });
    },
    readWorkflowGroups(): Promise<WorkflowGroup[]> {
      return readWorkflowGroups({
        state,
      });
    },
    exportWorkflow(
      workflowId: string,
      options: WorkflowExportOptions = {
        deps: true,
        useStringArrays: true,
        coords: true,
        includeReadOnly: false,
      }
    ): Promise<WorkflowExportInterface> {
      return exportWorkflow({
        workflowId,
        options,
        state,
      });
    },
    exportWorkflows(
      options: WorkflowExportOptions = {
        deps: true,
        useStringArrays: true,
        coords: true,
        includeReadOnly: false,
      },
      resultCallback: ResultCallback<WorkflowExportInterface> = void 0
    ): Promise<WorkflowExportInterface> {
      return exportWorkflows({
        options,
        resultCallback,
        state,
      });
    },
    updateWorkflow(
      workflowId: string,
      workflowData: WorkflowSkeleton
    ): Promise<WorkflowSkeleton> {
      return updateWorkflow({
        workflowId,
        workflowData,
        state,
      });
    },
    importWorkflows(
      workflowId: string,
      importData: WorkflowExportInterface,
      options: WorkflowImportOptions = {
        deps: true,
      },
      resultCallback: ResultCallback<WorkflowSkeleton> = void 0
    ): Promise<WorkflowSkeleton[]> {
      return importWorkflows({
        workflowId,
        importData,
        options,
        resultCallback,
        state,
      });
    },
    deleteDraftWorkflow(
      workflowId: string,
      options: WorkflowDeleteOptions = {
        force: false,
      }
    ): Promise<WorkflowSkeleton> {
      return deleteDraftWorkflow({
        workflowId,
        options,
        state,
      });
    },
    deletePublishedWorkflow(
      workflowId: string,
      options: WorkflowDeleteOptions = {
        force: false,
      }
    ): Promise<WorkflowSkeleton> {
      return deletePublishedWorkflow({
        workflowId,
        options,
        state,
      });
    },
    deleteWorkflow(
      workflowId: string,
      deleteDraft: boolean = true,
      deletePublished: boolean = true,
      options: WorkflowDeleteOptions = {
        force: false,
      },
      resultCallback?: ResultCallback<WorkflowSkeleton>
    ): Promise<WorkflowGroup> {
      return deleteWorkflow({
        workflowId,
        deleteDraft,
        deletePublished,
        options,
        resultCallback,
        state,
      });
    },
    deleteWorkflows(
      deleteDraft: boolean = true,
      deletePublished: boolean = true,
      options: WorkflowDeleteOptions = {
        force: false,
      },
      resultCallback?: ResultCallback<WorkflowSkeleton>
    ): Promise<WorkflowSkeleton[]> {
      return deleteWorkflows({
        deleteDraft,
        deletePublished,
        options,
        resultCallback,
        state,
      });
    },
  };
};

export interface WorkflowGroup {
  draft?: null | WorkflowSkeleton;
  published?: null | WorkflowSkeleton;
}

export type WorkflowGroups = Record<string, WorkflowGroup>;

export interface WorkflowExportInterface {
  meta?: ExportMetaData;
  workflow: WorkflowGroups;
  emailTemplate: Record<string, EmailTemplateSkeleton>;
  event: Record<string, EventSkeleton>;
  requestForm: Record<string, RequestFormSkeleton>;
  requestType: Record<string, RequestTypeSkeleton>;
  variable: Record<string, VariableSkeleton>;
}

/**
 * Workflow import options
 */
export interface WorkflowImportOptions {
  /**
   * Include any dependencies (email templates).
   */
  deps: boolean;
}

/**
 * Workflow export options
 */
export interface WorkflowExportOptions {
  /**
   * Include any dependencies (email templates, request forms, request types, events).
   */
  deps: boolean;
  /**
   * Use string arrays to store script code
   */
  useStringArrays: boolean;
  /**
   * Include x and y coordinate positions of the workflow nodes.
   */
  coords: boolean;
  /**
   * Export the read only (non-mutable) workflows
   */
  includeReadOnly: boolean;
}

/**
 * Workflow delete options
 */
export interface WorkflowDeleteOptions {
  /**
   * Force workflow delete even if there are outstanding requests or associated request types with it. Default: false
   */
  force: boolean;
}

/**
 * Create an empty workflow export template
 * @returns {WorkflowExportInterface} an empty workflow export template
 */
export function createWorkflowExportTemplate({
  state,
}: {
  state: State;
}): WorkflowExportInterface {
  return {
    meta: getMetadata({ state }),
    workflow: {},
    emailTemplate: {},
    event: {},
    requestForm: {},
    requestType: {},
    variable: {},
  };
}

/**
 * Publish an existing draft workflow
 * @param {string} workflowId the workflow id
 * @returns {Promise<WorkflowSkeleton>} a promise that resolves to the published workflow object
 */
export async function publishWorkflow({
  workflowId,
  state,
}: {
  workflowId: string;
  state: State;
}): Promise<WorkflowSkeleton> {
  try {
    const draftWorkflow = await readDraftWorkflow({ workflowId, state });
    return await _publishWorkflow({ workflowData: draftWorkflow, state });
  } catch (error) {
    throw new FrodoError(
      `Error publishing draft workflow ${workflowId}`,
      error
    );
  }
}

/**
 * Read draft workflow
 * @param {string} workflowId the workflow id
 * @returns {Promise<WorkflowSkeleton>} a promise that resolves to a workflow object
 */
export async function readDraftWorkflow({
  workflowId,
  state,
}: {
  workflowId: string;
  state: State;
}): Promise<WorkflowSkeleton> {
  try {
    return await getDraftWorkflow({ workflowId, state });
  } catch (error) {
    throw new FrodoError(`Error reading draft workflow ${workflowId}`, error);
  }
}

/**
 * Read published workflow
 * @param {string} workflowId the workflow id
 * @returns {Promise<WorkflowSkeleton>} a promise that resolves to a workflow object
 */
export async function readPublishedWorkflow({
  workflowId,
  state,
}: {
  workflowId: string;
  state: State;
}): Promise<WorkflowSkeleton> {
  try {
    return await getPublishedWorkflow({ workflowId, state });
  } catch (error) {
    throw new FrodoError(
      `Error reading published workflow ${workflowId}`,
      error
    );
  }
}

/**
 * Read workflow group
 * @param {string} workflowId the workflow id
 * @returns {Promise<WorkflowGroup>} a promise that resolves to a grouped workflow object (contains both draft and published versions)
 */
export async function readWorkflowGroup({
  workflowId,
  state,
}: {
  workflowId: string;
  state: State;
}): Promise<WorkflowGroup> {
  try {
    return Object.values(
      await readGroupedWorkflows({ workflowId, includeReadOnly: true, state })
    )[0];
  } catch (error) {
    throw new FrodoError(`Error reading workflow groups`, error);
  }
}

/**
 * Read all workflows
 * @returns {Promise<WorkflowSkeleton[]>} a promise that resolves to an array of workflow objects
 */
export async function readWorkflows({
  state,
}: {
  state: State;
}): Promise<WorkflowSkeleton[]> {
  try {
    return await queryWorkflows({ state });
  } catch (error) {
    throw new FrodoError(`Error reading workflows`, error);
  }
}

/**
 * Read all workflow groups
 * @returns {Promise<WorkflowGroup[]>} a promise that resolves to an array of grouped workflow objects (contain both draft and published versions)
 */
export async function readWorkflowGroups({
  state,
}: {
  state: State;
}): Promise<WorkflowGroup[]> {
  try {
    return Object.values(
      await readGroupedWorkflows({ includeReadOnly: true, state })
    );
  } catch (error) {
    throw new FrodoError(`Error reading workflow groups`, error);
  }
}

/**
 * Export workflow
 * @param {string} workflowId the workflow id
 * @param {WorkflowExportOptions} options workflow export options
 * @returns {Promise<WorkflowExportInterface>} a promise that resolves to a workflow export object
 */
export async function exportWorkflow({
  workflowId,
  options = {
    deps: true,
    useStringArrays: true,
    coords: true,
    includeReadOnly: false,
  },
  state,
}: {
  workflowId: string;
  options?: WorkflowExportOptions;
  state: State;
}): Promise<WorkflowExportInterface> {
  try {
    debugMessage({ message: `IgaWorkflowOps.exportWorkflow: start`, state });
    const exportData = await getWorkflowExport({
      workflowId,
      options,
      state,
    });
    debugMessage({ message: `IgaWorkflowOps.exportWorkflow: end`, state });
    return exportData;
  } catch (error) {
    throw new FrodoError(`Error exporting workflow ${workflowId}`, error);
  }
}

/**
 * Export all workflows
 * @param {WorkflowExportOptions} options workflow export options
 * @param {ResultCallback} resultCallback Optional callback to process individual results
 * @returns {Promise<WorkflowExportInterface>} a promise that resolves to a workflow export object
 */
export async function exportWorkflows({
  options = {
    deps: true,
    useStringArrays: true,
    coords: true,
    includeReadOnly: false,
  },
  resultCallback = void 0,
  state,
}: {
  options?: WorkflowExportOptions;
  resultCallback: ResultCallback<WorkflowExportInterface>;
  state: State;
}): Promise<WorkflowExportInterface> {
  let indicatorId: string;
  try {
    debugMessage({ message: `IgaWorkflowOps.exportWorkflows: start`, state });
    let exportData: WorkflowExportInterface;
    if (!resultCallback) {
      // This is a simpler/faster way to export everything in one go
      indicatorId = createProgressIndicator({
        type: 'indeterminate',
        total: 0,
        message: 'Exporting workflows...',
        state,
      });
      exportData = await getWorkflowExport({
        options,
        state,
      });
    } else {
      // For result callbacks we must do each export individually
      const workflowGroups = await readGroupedWorkflows({
        includeReadOnly: options.includeReadOnly,
        state,
      });
      indicatorId = createProgressIndicator({
        total: Object.keys(workflowGroups).length,
        message: `Exporting workflows...`,
        state,
      });
      exportData = createWorkflowExportTemplate({ state });
      const workflowPromises = [];
      const workflowResults = [];
      for (const workflowId of Object.keys(workflowGroups)) {
        workflowPromises.push(
          getResult(resultCallback, undefined, exportWorkflow, {
            workflowId,
            options,
            state,
          }).then((w) => {
            updateProgressIndicator({
              id: indicatorId,
              message:
                w && Object.keys(w.workflow).length > 0
                  ? `Exported workflow ${workflowId}`
                  : `Error exporting workflow ${workflowId}`,
              state,
            });
            if (w) workflowResults.push(w);
          })
        );
      }
      await Promise.all(workflowPromises);
      workflowResults.forEach((r) => {
        exportData = mergeDeep(exportData, r);
      });
    }
    stopProgressIndicator({
      id: indicatorId,
      message: `Exported ${Object.keys(exportData.workflow).length} workflows`,
      status: 'success',
      state,
    });
    debugMessage({ message: `IgaWorkflowOps.exportWorkflows: end`, state });
    return exportData;
  } catch (error) {
    stopProgressIndicator({
      id: indicatorId,
      message: `Error exporting workflows`,
      status: 'fail',
      state,
    });
    throw new FrodoError(`Error exporting workflows`, error);
  }
}

/**
 * Update workflow
 * @param {string} workflowId the workflow id
 * @param {WorkflowSkeleton} workflowData the workflow object
 * @returns {Promise<WorkflowSkeleton>} a promise that resolves to a workflow object
 */
export async function updateWorkflow({
  workflowId,
  workflowData,
  state,
}: {
  workflowId: string;
  workflowData: WorkflowSkeleton;
  state: State;
}): Promise<WorkflowSkeleton> {
  try {
    transformScriptArraysToStrings(workflowData);
    return await (
      workflowData.status === 'published' ? _publishWorkflow : putWorkflow
    )({ workflowId, workflowData, state });
  } catch (error) {
    throw new FrodoError(`Error updating workflow '${workflowId}'`, error);
  }
}

/**
 * Import workflows
 * @param {string} workflowId The workflow id. If supplied, only the workflow of that id is imported.
 * @param {WorkflowExportInterface} importData workflow import data
 * @param {WorkflowImportOptions} options workflow import options
 * @param {ResultCallback<WorkflowSkeleton>} resultCallback Optional callback to process individual results
 * @returns {Promise<WorkflowSkeleton[]>} the imported workflows
 */
export async function importWorkflows({
  workflowId,
  importData,
  options = {
    deps: true,
  },
  resultCallback,
  state,
}: {
  workflowId?: string;
  importData: WorkflowExportInterface;
  options?: WorkflowImportOptions;
  resultCallback?: ResultCallback<WorkflowSkeleton>;
  state: State;
}): Promise<WorkflowSkeleton[]> {
  debugMessage({ message: `IgaWorkflowOps.importWorkflows: start`, state });
  const errorCallback = getErrorCallback(resultCallback);
  const response = [];
  // Import dependencies first
  if (options.deps) {
    // Import variables
    if (importData.variable && Object.keys(importData.variable).length > 0) {
      await getResult(
        errorCallback,
        'Error importing ESV variable dependencies',
        importVariables,
        {
          importData,
          state,
        }
      );
    }
    // Import email templates
    if (
      importData.emailTemplate &&
      Object.keys(importData.emailTemplate).length > 0
    ) {
      await getResult(
        errorCallback,
        'Error importing email template dependencies',
        importEmailTemplates,
        {
          importData,
          state,
        }
      );
    }
    // Import request types
    if (
      importData.requestType &&
      Object.keys(importData.requestType).length > 0
    ) {
      await getResult(
        errorCallback,
        'Error importing request type dependencies',
        importRequestTypes,
        {
          importData,
          options: { onlyCustom: false },
          state,
        }
      );
    }
    // Import request forms
    if (
      importData.requestForm &&
      Object.keys(importData.requestForm).length > 0
    ) {
      await getResult(
        errorCallback,
        'Error importing request form dependencies',
        importRequestForms,
        {
          importData,
          options: { deps: false },
          state,
        }
      );
    }
    // Import events
    if (importData.event && Object.keys(importData.event).length > 0) {
      await getResult(
        errorCallback,
        'Error importing event dependencies',
        importEvents,
        {
          importData,
          options: { deps: false },
          state,
        }
      );
    }
  }
  // Read server workflows in the event we need to update coordinates
  // Note that if workflowId is undefined, it will get all workflows
  const serverWorkflows = await readGroupedWorkflows({
    workflowId,
    state,
  });
  for (const existingId of Object.keys(importData.workflow)) {
    const workflow = importData.workflow[existingId];
    const shouldNotImportWorkflow =
      (!workflow.draft && !workflow.published) ||
      (workflow.draft &&
        (!workflow.draft.mutable ||
          (workflowId && workflowId !== workflow.draft.id))) ||
      (workflow.published &&
        (!workflow.published.mutable ||
          (workflowId && workflowId !== workflow.published.id)));
    if (shouldNotImportWorkflow) continue;
    debugMessage({
      message: `IgaWorkflowOps.importWorkflows: Importing workflow ${existingId}`,
      state,
    });
    // Import workflows
    // Get the draft workflow if it exists and we don't have it, since it will be deleted when we publish the published one, this way we can restore the draft version after.
    // Note that we don't need to worry about request form assignments here, because when it deletes the draft, it doesn't delete the assignments (they are temporarily orphaned until we re-import the draft).
    if (!workflow.draft) {
      workflow.draft = serverWorkflows[workflow.published.id]?.draft;
    }
    // Import published first because publishing ends up deleting the draft workflow if it exists
    if (workflow.published) {
      fillCoordinates(
        workflow.published,
        serverWorkflows[workflow.published.id]?.published
      );
      response.push(
        await getResult(
          resultCallback,
          `Error importing published workflow ${workflow.published.id}`,
          updateWorkflow,
          {
            workflowId: workflow.published.id,
            workflowData: workflow.published,
            state,
          }
        )
      );
    }
    if (workflow.draft) {
      fillCoordinates(
        workflow.draft,
        serverWorkflows[workflow.draft.id]?.draft
      );
      response.push(
        await getResult(
          resultCallback,
          `Error importing draft workflow ${workflow.draft.id}`,
          updateWorkflow,
          {
            workflowId: workflow.draft.id,
            workflowData: workflow.draft,
            state,
          }
        )
      );
    }
  }
  // We want to delete any orphaned assignments that could be caused as a result of the import (since relevant nodes could have been deleted from the workflow(s))
  // Note that if workflowId is undefined, then it will delete all orphaned workflow assignments
  await deleteOrphanedRequestFormAssignments({
    workflowId,
    onlyWorkflow: true,
    resultCallback: errorCallback,
    state,
  });
  debugMessage({ message: `IgaWorkflowOps.importWorkflows: end`, state });
  return response.filter((w) => w);
}

/**
 * Delete draft workflow
 * @param {string} workflowId the workflow id
 * @param {WorkflowDeleteOptions} options workflow delete options
 * @returns {Promise<WorkflowSkeleton>} a promise that resolves to a workflow object
 */
export async function deleteDraftWorkflow({
  workflowId,
  options = {
    force: false,
  },
  state,
}: {
  workflowId: string;
  options: WorkflowDeleteOptions;
  state: State;
}): Promise<WorkflowSkeleton> {
  assertRequestSegment(workflowId, 'workflow id');
  try {
    const deletedWorkflow = await _deleteDraftWorkflow({
      workflowId,
      useOrchestrationApi: options.force,
      state,
    });
    await deleteOrphanedRequestFormAssignments({
      workflowId,
      state,
    });
    return deletedWorkflow;
  } catch (error) {
    let newError = error;
    if (
      error.status === 404 ||
      (options.force &&
        error.status === 500 &&
        error.response.data === 'Exception: argument "content" is null ')
    ) {
      newError = new FrodoError(
        `Draft workflow with id: ${workflowId} was not found`,
        error
      );
    }
    throw new FrodoError(
      `Error deleting draft workflow ${workflowId}`,
      newError
    );
  }
}

/**
 * Delete published workflow
 * @param {string} workflowId the workflow id
 * @param {WorkflowDeleteOptions} options workflow delete options
 * @returns {Promise<WorkflowSkeleton>} a promise that resolves to a workflow object
 */
export async function deletePublishedWorkflow({
  workflowId,
  options = {
    force: false,
  },
  state,
}: {
  workflowId: string;
  options: WorkflowDeleteOptions;
  state: State;
}): Promise<WorkflowSkeleton> {
  assertRequestSegment(workflowId, 'workflow id');
  try {
    const deletedWorkflow = await _deletePublishedWorkflow({
      workflowId,
      useOrchestrationApi: options.force,
      state,
    });
    await deleteOrphanedRequestFormAssignments({
      workflowId,
      state,
    });
    return deletedWorkflow;
  } catch (error) {
    let newError = error;
    if (
      error.status === 404 ||
      (options.force &&
        error.status === 500 &&
        error.response.data === 'Exception: argument "content" is null ')
    ) {
      newError = new FrodoError(
        `Published workflow with id: ${workflowId} was not found`,
        error
      );
    }
    throw new FrodoError(
      `Error deleting published workflow ${workflowId}`,
      newError
    );
  }
}

/**
 * Delete workflow
 * @param {string} workflowId the workflow id
 * @param {boolean} deleteDraft true to attempt to delete the draft workflow. Default: true
 * @param {boolean} deletePublished true to attempt to delete the published workflow. Default: true
 * @param {WorkflowDeleteOptions} options workflow delete options
 * @param {ResultCallback} resultCallback Optional callback to process individual results
 * @returns {Promise<WorkflowGroup>} a promise that resolves to a workflow group object
 */
export async function deleteWorkflow({
  workflowId,
  deleteDraft = true,
  deletePublished = true,
  options = {
    force: false,
  },
  resultCallback,
  state,
}: {
  workflowId: string;
  deleteDraft?: boolean;
  deletePublished?: boolean;
  options: WorkflowDeleteOptions;
  resultCallback?: ResultCallback<WorkflowSkeleton>;
  state: State;
}): Promise<WorkflowGroup> {
  // an id that is not one name is refused once, before the draft and before the published workflow are deleted, and the
  // result callback is not called for it
  assertRequestSegment(workflowId, 'workflow id');
  const deletedWorkflowGroup: WorkflowGroup = {
    draft: null,
    published: null,
  };
  // Attempt to delete draft first
  if (deleteDraft) {
    const result: WorkflowSkeleton = await getResult(
      resultCallback,
      undefined,
      deleteDraftWorkflow,
      { workflowId, options, state }
    );
    if (result) {
      deletedWorkflowGroup.draft = result;
    }
  }
  // Attempt to delete published second
  if (deletePublished) {
    const result: WorkflowSkeleton = await getResult(
      resultCallback,
      undefined,
      deletePublishedWorkflow,
      { workflowId, options, state }
    );
    if (result) {
      deletedWorkflowGroup.published = result;
    }
  }
  return deletedWorkflowGroup;
}

/**
 * Delete workflows
 * @param {boolean} deleteDraft true to attempt to delete draft workflows. Default: true
 * @param {boolean} deletePublished true to attempt to delete published workflows. Default: true
 * @param {WorkflowDeleteOptions} options workflow delete options
 * @param {ResultCallback} resultCallback Optional callback to process individual results
 * @returns {Promise<WorkflowSkeleton[]>} promise that resolves to an array of workflow objects
 */
export async function deleteWorkflows({
  deleteDraft = true,
  deletePublished = true,
  options = {
    force: false,
  },
  resultCallback,
  state,
}: {
  deleteDraft?: boolean;
  deletePublished?: boolean;
  options: WorkflowDeleteOptions;
  resultCallback?: ResultCallback<WorkflowSkeleton>;
  state: State;
}): Promise<WorkflowSkeleton[]> {
  const workflows = await readWorkflows({ state });
  const deletedWorkflows = [];
  for (const workflow of workflows.filter(
    (w) =>
      w.mutable &&
      ((deleteDraft && w.status === 'draft') ||
        (deletePublished && w.status === 'published'))
  )) {
    const result: WorkflowSkeleton = await getResult(
      resultCallback,
      `Error deleting workflow ${workflow.id}`,
      workflow.status === 'published'
        ? deletePublishedWorkflow
        : deleteDraftWorkflow,
      { workflowId: workflow.id, options, state }
    );
    if (result) {
      deletedWorkflows.push(result);
    }
  }
  return deletedWorkflows;
}

// Helper functions

/**
 * Get request forms/types workflow dependencies
 * @param {WorkflowGroups} workflows The workflows to get the request forms/types of
 * @param {WorkflowExportOptions} options workflow export options
 * @param {FrodoError[]} errors the errors encountered while getting the dependencies
 * @returns {RequestFormExportInterface} The exported dependencies of requestForms and requestTypes
 */
async function getWorkflowRequestFormAndTypeDependencies({
  workflows,
  options = {
    deps: true,
    useStringArrays: true,
    coords: true,
    includeReadOnly: false,
  },
  errors = [],
  state,
}: {
  workflows: WorkflowGroups;
  options?: WorkflowExportOptions;
  errors?: FrodoError[];
  state: State;
}): Promise<RequestFormExportInterface> {
  let results = createRequestFormExportTemplate({ state });
  for (const workflowId of Object.keys(workflows)) {
    // Step 1: Get all request forms and their request type dependencies
    try {
      const forms = await settlePromises(
        (
          await getRequestFormAssignments({
            workflowId,
            state,
          })
        ).map((a) =>
          exportRequestForm({
            formId: a.formId,
            options: { deps: true, useStringArrays: options.useStringArrays },
            state,
          })
        ),
        errors
      );
      for (const form of forms) {
        results = mergeDeep(results, form);
      }
    } catch (e) {
      errors.push(
        new FrodoError(
          `Error exporting request form dependencies for workflow '${workflowId}'`,
          e
        )
      );
    }
    // Step 2: Get all request types that reference the workflow that haven't already been exported
    try {
      const types = await settlePromises(
        (
          await queryRequestTypes({
            // This query only works if the workflow ID is all lowercase (probably because workflow IDs are case insensitive)
            queryFilter: `workflow/id eq "${workflowId.toLowerCase()}"`,
            fields: ['id'],
            state,
          })
        ).map((t) =>
          exportRequestType({
            typeId: t.id,
            options: {
              onlyCustom: false,
              useStringArrays: options.useStringArrays,
            },
            state,
          })
        ),
        errors
      );
      for (const type of types) {
        results = mergeDeep(results, type);
      }
    } catch (e) {
      errors.push(
        new FrodoError(
          `Error exporting request type dependencies for workflow '${workflowId}'`,
          e
        )
      );
    }
  }
  return results;
}

/**
 * Get event workflow dependencies
 * @param {WorkflowGroups} workflows The workflows to get the request forms/types of
 * @param {FrodoError[]} errors the errors encountered while getting the dependencies
 * @returns {EventSkeleton[]} The exported dependencies of requestForms and requestTypes
 */
async function getEventDependencies({
  workflows,
  errors = [],
  state,
}: {
  workflows: WorkflowGroups;
  errors?: FrodoError[];
  state: State;
}): Promise<EventSkeleton[]> {
  try {
    return (
      await queryEvents({
        // Must use 'co ""' since 'pr' amd 'eq "*"' do not work for this type of query filter
        queryFilter: 'action.name co ""',
        state,
      })
    ).filter((e) => e.action.name in workflows);
  } catch (e) {
    errors.push(e);
  }
  return [];
}

/**
 * Gets workflow export if id is provided, or all workflow exports if no id provided
 *
 * @param {string} workflowId the workflow id
 * @param {WorkflowExportOptions} options workflow export options
 * @returns {Promise<WorkflowExportInterface>} a promise that resolves to a workflow export object
 */
async function getWorkflowExport({
  workflowId,
  options = {
    deps: true,
    useStringArrays: true,
    coords: true,
    includeReadOnly: false,
  },
  state,
}: {
  workflowId?: string;
  options?: WorkflowExportOptions;
  state: State;
}): Promise<WorkflowExportInterface> {
  const exportData = createWorkflowExportTemplate({ state });
  exportData.workflow = await readGroupedWorkflows({
    workflowId,
    includeReadOnly: options.includeReadOnly,
    state,
  });
  if (
    workflowId &&
    !exportData.workflow[workflowId].draft &&
    !exportData.workflow[workflowId].published
  ) {
    throw new FrodoError(`Workflow '${workflowId}' not found.`);
  }
  if (options.useStringArrays)
    transformScriptStringsToArrays(exportData.workflow);
  if (!options.coords) removeCoordinates(exportData.workflow);
  if (options.deps) {
    const errors = [];
    // Get request forms/types
    const requestPromise = getWorkflowRequestFormAndTypeDependencies({
      workflows: exportData.workflow,
      options,
      errors,
      state,
    }).then((requests) => {
      exportData.requestForm = requests.requestForm;
      exportData.requestType = requests.requestType;
    });
    // Get email templates
    const variables: Record<string, VariableSkeleton> = {};
    const emailTemplatePromise = getIGANotificationEmailTemplateDependencies(
      exportData.workflow,
      variables,
      errors,
      state
    ).then((templates) => {
      exportData.emailTemplate = Object.fromEntries(
        templates.map((e) => [e._id.split('/')[1], e])
      );
    });
    // Get events
    const eventPromise = getEventDependencies({
      workflows: exportData.workflow,
      errors,
      state,
    }).then((events) => {
      exportData.event = Object.fromEntries(events.map((e) => [e.id, e]));
    });
    // Await promises
    await requestPromise;
    await emailTemplatePromise;
    await eventPromise;
    // Add variables to export
    exportData.variable = variables;
    if (errors.length) {
      throw new FrodoError(
        'Errors occurred while exporting workflow dependencies',
        errors
      );
    }
  }
  return exportData;
}

/**
 * Helper that reads workflows (both draft and published) into a grouped object by id. If id is provided, only returns the workflows for the specified id.
 *
 * @param {string} workflowId the workflow id
 * @param {boolean} includeReadOnly get the read only (non-mutable) workflows
 * @returns {Promise<WorkflowExportInterface>} a promise that resolves to a grouped object containing all draft/published workflows per id
 */
export async function readGroupedWorkflows({
  workflowId,
  includeReadOnly = false,
  state,
}: {
  workflowId?: string;
  includeReadOnly?: boolean;
  state: State;
}): Promise<WorkflowGroups> {
  if (!workflowId) {
    return (await readWorkflows({ state }))
      .filter((w) => includeReadOnly || w.mutable)
      .reduce((flows, flow) => {
        if (!flows[flow.id]) flows[flow.id] = { draft: null, published: null };
        flows[flow.id][flow.status] = flow;
        return flows;
      }, {});
  }
  const workflow: WorkflowGroup = { draft: null, published: null };
  try {
    workflow.draft = await getDraftWorkflow({ workflowId, state });
  } catch (e) {
    if (e.response?.status !== 404)
      throw new FrodoError(`Error reading draft workflow ${workflowId}`, e);
  }
  try {
    workflow.published = await getPublishedWorkflow({ workflowId, state });
  } catch (e) {
    if (e.response?.status !== 404)
      throw new FrodoError(`Error reading published workflow ${workflowId}`, e);
  }
  return { [workflowId]: workflow };
}

/**
 * Removes any found x/y coordinates in the object or its children
 *
 * @param {any} obj The object to remove coordinates from
 */
function removeCoordinates(obj: any) {
  objectRecurse(obj, (o) => {
    if (typeof o.x === 'number' || typeof o.y === 'number') {
      delete o.x;
      delete o.y;
    }
  });
}

/**
 * Helper to fill missing coordinates in a workflow with coordinates from the server
 *
 * @param {WorkflowSkeleton} workflow The workflow to fill in missing coordinates
 * @param {WorkflowSkeleton} serverWorkflow The server workflow to get missing coordinates from
 */
function fillCoordinates(
  workflow: WorkflowSkeleton,
  serverWorkflow: WorkflowSkeleton
) {
  // If export is missing coordinates, and server doesn't have a workflow, we just import as is since the server will fill the coordinates with default values automatically.
  if (!serverWorkflow) return;
  const nodesToCompare = [
    [workflow.staticNodes.startNode, serverWorkflow.staticNodes.startNode],
    [workflow.staticNodes.endNode, serverWorkflow.staticNodes.endNode],
    ...Object.entries(workflow.staticNodes.uiConfig).map(([id, node]) => [
      node,
      serverWorkflow.staticNodes.uiConfig[id],
    ]),
  ];
  for (const [node, serverNode] of nodesToCompare) {
    if (!serverNode) continue;
    if (!node.x) node.x = serverNode.x;
    if (!node.y) node.y = serverNode.y;
  }
}
