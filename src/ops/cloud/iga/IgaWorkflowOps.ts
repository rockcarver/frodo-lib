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
import { withTrailingNewline } from '../../../utils/ExportFileFormatUtils';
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
import {
  assertFileSetPath,
  encodedName,
  isOneSafeSegment,
  sameOnAnyFileSystem,
  shownInMessage,
} from '../../../utils/FileSetPathUtils';
import {
  buildFileSet,
  compareOrdinal,
  type FileSetReader,
  type VirtualFile,
} from '../../../utils/FileSetUtils';
import { mergeDeep } from '../../../utils/JsonUtils';
import { escapeFilterValue } from '../../../utils/QueryFilterUtils';
import { createVariableNames } from '../../../utils/secrets/PullRule';
import { type ReferenceNamer } from '../../../utils/secrets/ReplaceSecrets';
import {
  EmailTemplateSkeleton,
  importEmailTemplates,
} from '../../EmailTemplateOps';
import { FrodoError } from '../../FrodoError';
import {
  assertEsvPlaceholdersInDataBeforeWrite,
  resetEsvNamesWrittenInFiles,
} from '../../internal/EsvPlaceholderPrecondition';
import {
  assignFileNames,
  fileOfObject,
  isSelected,
  listFolderAsSpelled,
  ownMemberOf,
  ownNameOf,
  ownPlainMember,
  readFileSetJson,
  refusalOfListId,
  runPerObject,
  selectionOf,
  selectionOfPull,
  selectorOrThrow,
  settleSelectionOfRealm,
  skippedOf,
  withoutRequest,
  type ListRead,
} from '../../internal/FileSetEngine';
import {
  asShown,
  isJsonObject,
  ObjectFolderRefusal,
  readReferencedTexts,
  type ObjectReference,
} from '../../internal/ObjectFolderEngine';
import {
  assertSecretsStayInObject,
  SecretRefusal,
} from '../../internal/SecretRuleStep';
import {
  ConfigTypeDescriptor,
  ExportMetaData,
  ObjectSelector,
  PullFinding,
  PullResult,
  PushOutcome,
  ResultCallback,
} from '../../OpsTypes';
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
   * @throws {FrodoError} If the workflow id leaves the route of the request. The request path guard of the library refuses it, and nothing is sent.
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
   * @throws {FrodoError} If the workflow id leaves the route of the request. The request path guard of the library refuses it, and nothing is sent.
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
   * @throws {FrodoError} If the workflow id leaves the route of the request. The request path guard of the library refuses it and nothing is sent: the draft and the published workflow are not deleted. Without a result callback the call throws the refusal of the draft; with one it does not throw, and the callback is called twice with the refusal, once for the draft and once for the published workflow.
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
   * @throws {FrodoError} A workflow that the tenant lists with an id that leaves the route of the request is not deleted and counts as one that failed, as a delete that fails does: the request for it is refused.
   */
  deleteWorkflows(
    deleteDraft?: boolean,
    deletePublished?: boolean,
    options?: WorkflowDeleteOptions,
    resultCallback?: ResultCallback<WorkflowSkeleton>
  ): Promise<WorkflowSkeleton[]>;
  /**
   * Pull the IGA workflows as a file set (Cloud with IGA only): for each workflow a folder `iga/workflows/<workflow name>` with the file of the same name, which holds the workflow without its steps, and for each step a folder `steps/<display name> - <step name>` with the JSON of the step and, for a script task with a script, the script in a `.js` file of the same name, to which the JSON refers with `{ "file": "<name>.js" }`. The folders are named after the names, never after the id, with the characters that a file name cannot hold written as `%XX` and a name that is too long shortened with a checksum of the whole name. The JSON files keep `_rev`, leave out the modified properties, have their keys in order and every `${` escaped, so that a push reads it as text; a script is written as it is. The pull sends one request, the list of the workflows that `readWorkflows` reads, and no other one. A workflow can have a draft and a published version: the published one is written, and the draft that is left out is a `notice` finding. A workflow that cannot be written is a finding and not an error, so that one bad entry does not stop the others: an entry that is not an object that holds an id that is a text (`unreadable`); an id that is not one name that a request path can hold, a name that is not a text that a folder can have, a step that has no name or cannot have a folder of its own, a script that is not a text (`refused`); two workflows whose folders are one on a file system that ignores case, or a version that the answer holds twice (`collision`: the id that sorts first keeps the folder). The file set owns the folder `iga/workflows` when nothing but notices was found, also when the read only workflows are left out, so a caller that cleans an owned folder removes their folders too (a push never writes them). A tenant that has no IGA gives an empty file set, one `notice` finding and no request. A secret is not written: where an object holds one (a member that is named like a secret, a header that carries a credential, a private key or an address with a password), the file has the placeholder of a variable, `${TYPE_REALM_OBJECT_MEMBER}`, in its place and a `notice` finding says so, and a push fills it from the variable of that name; a secret that no variable can stand for, such as a private key inside a script, gives the object no file and a `refused` finding. Nothing is written: the caller writes the file set where it wants it.
   * @param {boolean} includeReadOnly Optional. Also write the read only (not mutable) workflows. Default: false
   * @param {ObjectSelector} select Optional. Pull only the workflow that this names, by its `id` (`{ id }`) or by its name (`{ name }`), compared with the version that would be written (the published one when there is a draft too); every workflow when it is left out. A selection by prefix is refused. The pull sends the same one request and splits the whole list, so that the files and the findings are those that the pull of every workflow gives for that workflow (of two workflows with one folder name the id that sorts first keeps it, also when only the other one is selected), and keeps only the files and the findings of the selected one. A list that holds no such workflow is one `unreadable` finding, which holds the id or the name that was asked for. The file set owns no folder, so that a caller that cleans owned folders removes nothing. A selection that is refused (not an object, none of the members, more than one, a text that is empty, a member that is not `id` or `name`, or a member that is not a plain value of the object itself: a getter, one that is not enumerable) is one `refused` finding that holds neither an id nor a name, and no request is sent. Only the members that the selection holds itself count, and the selection is read once and copied.
   * @returns {Promise<PullResult>} a promise resolving to the file set and the findings of the pull: what was not put into it, and what the caller should be told
   * @throws {FrodoError} if the workflows cannot be read (the error never holds the request that failed) or the answer of the tenant holds no list
   */
  pullIgaWorkflowsConfig(
    includeReadOnly?: boolean,
    select?: ObjectSelector
  ): Promise<PullResult>;
  /**
   * Push the IGA workflows from a file set (Cloud with IGA only): read the folders below `iga/workflows` through the reader, in the order of their names, fill the placeholders (`${NAME}`) of their JSON files with the values that the state holds (and, when the switch of the state for it is on, with the variables of the process), put the steps back into each workflow, in the order of the names of their folders, with the text of each script, as it is, in the place of its reference, and write each workflow with `updateWorkflow`: published, or, with `draft`, as a draft. A workflow is never read from the tenant first, and nothing but the version that the files hold is written: a draft that the tenant holds besides a published workflow is not read, kept or written again. A workflow that is read only (its `mutable` is false or missing) is not written, its steps are not read and its outcome is `skipped`. The id of a workflow is the `id` that its file holds, never the name of its folder: once its placeholders are filled (a placeholder can make it) it has to be one name that a request path can hold, and the later of two folders that hold one id, also in another case, fails. A workflow that cannot be used (its JSON or the JSON of a step is missing, is not JSON once its placeholders are filled or is not an object, its id is not usable, a reference to a script leaves the folder of its step, is made by a placeholder or names a file that is not there) is the error of its own outcome and sends no request, and the other workflows are written. Before a workflow is written, every string and every member name of it, with its scripts, is read for the ESV placeholders that it names (`&{esv.<name>}` with no default): a workflow that names an ESV that the tenant does not hold is the error of its outcome, and no request writes it; the state option that allows unresolved ESV placeholders lifts the refusal. A failed write is kept as a copy of its error without the request. A folder that does not exist is nothing to push: the result is empty. A tenant that has no IGA gives one skipped outcome, reads no file and sends no request. The push takes no result callback: the outcomes say how it ended.
   * @param {FileSetReader} reader the reader of the file set
   * @param {boolean} draft Optional. Save each workflow as a draft instead of publishing it. Default: false
   * @param {ObjectSelector} select Optional. Push only the workflow that this names, by its `id` (`{ id }`) or by the name that its file holds (`{ name }`); every workflow when it is left out. A selection by prefix is refused. The folders are listed and each JSON is read, filled and checked as they are for every workflow, and the workflow that it holds is matched. The folder of a workflow that was not selected is not used: its steps are not read, it has no outcome, nothing is sent for it and its ESVs are not checked. A folder that cannot be used has its error as its outcome, as it has when every workflow is pushed, unless a selected workflow was found in another folder: then its outcome is `skipped` and has no error, because it is not the one that was asked for. When no folder holds the selected workflow and no folder failed, there is one outcome with an error, whose id is the selected id (or `iga/workflows` for a name). A selection that is refused throws before a folder is listed or read, with a message that holds nothing of what the caller gave.
   * @returns {Promise<PushOutcome[]>} a promise resolving to one outcome for each folder, in the order of the folder names: the id of the workflow (the path of its file when the folder could not be used) and the error or the reason that it was skipped, if there was one
   * @throws {FrodoError} if the reader cannot list the folder `iga/workflows`, or the selection is refused
   */
  pushIgaWorkflowsConfig(
    reader: FileSetReader,
    draft?: boolean,
    select?: ObjectSelector
  ): Promise<PushOutcome[]>;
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
    pullIgaWorkflowsConfig(
      includeReadOnly?: boolean,
      select?: ObjectSelector
    ): Promise<PullResult> {
      return pullIgaWorkflowsConfig({ includeReadOnly, select, state });
    },
    pushIgaWorkflowsConfig(
      reader: FileSetReader,
      draft?: boolean,
      select?: ObjectSelector
    ): Promise<PushOutcome[]> {
      return pushIgaWorkflowsConfig({ reader, draft, select, state });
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
          options: { deps: false, onlyCustom: false },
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
            queryFilter: `workflow/id eq "${escapeFilterValue(workflowId.toLowerCase(), '"')}"`,
            fields: ['id'],
            state,
          })
        ).map((t) =>
          exportRequestType({
            typeId: t.id,
            options: {
              deps: true,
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

// ── The IGA workflows as a file set ─────────────────────────────────────────────────────────────────────────────────
//
// A workflow has a folder, `iga/workflows/<name>/`, which holds `<name>.json` (the workflow without its steps) and a folder for
// each step, `steps/<display name> - <step name>/`, with the JSON of the step and, for a script task, the script in a `.js` file
// that the JSON refers to with `{ "file": "<name>.js" }`. A folder is named after the name of the workflow or step, never after a
// text that could leave its folder. A tenant can hold a draft and a published version of one workflow: the published one is
// written to the files. A push publishes, or saves as a draft, each workflow that can be changed.

/** The folder of the IGA workflows in a file set: a folder for each workflow is below it. */
const IGA_WORKFLOWS_FOLDER = 'iga/workflows';

/** The folder of the steps, in the folder of a workflow. */
const STEPS_FOLDER = 'steps';

/** What a selection of workflows takes: the id or the name. */
const ID_OR_NAME = ['id', 'name'] as const;

/** What a pull and a push say on a tenant that has no IGA workflows. */
const NO_IGA = 'the tenant does not offer IGA workflows';

/** What a push says of a workflow that cannot be changed. */
const READ_ONLY = 'the workflow is read only, so it is never written';

/** One entry of the answer of a tenant: a version of a workflow, a draft or a published one. */
type WorkflowVersion = {
  id: string;
  name: unknown;
  published: boolean;
  mutable: boolean;
  entry: Record<string, unknown>;
};

/** A member that an object holds as a plain value of its own: a getter and a member of a prototype give nothing. */
const plainValueOf = (holder: object, name: string): unknown =>
  ownPlainMember(holder, name)?.value;

/**
 * The entries of a list, each the plain value of its own place, and how many places hold none (a hole, a getter). Only the places
 * that exist are visited, so that a list that claims billions of places is not walked. A value that is no list, or that cannot be
 * read, gives nothing.
 */
function entriesOfList(
  list: unknown
): { entries: unknown[]; missing: number } | undefined {
  try {
    if (!Array.isArray(list)) return undefined;
    const length = Object.getOwnPropertyDescriptor(list, 'length')
      ?.value as number;
    const places = Object.keys(list).filter(
      (key) => /^(?:0|[1-9]\d*)$/.test(key) && Number(key) < length
    );
    return {
      entries: places.map((key) => plainValueOf(list, key)),
      missing: length - places.length,
    };
  } catch {
    return undefined;
  }
}

/** The version that an entry of the answer is, or nothing when the entry is not an object that holds an id that is a text. */
function versionOf(entry: unknown): WorkflowVersion | undefined {
  try {
    if (!isJsonObject(entry)) return undefined;
    const id = plainValueOf(entry, 'id');
    if (typeof id !== 'string' || id === '') return undefined;
    return {
      id,
      name: plainValueOf(entry, 'name'),
      published: plainValueOf(entry, 'status') === 'published',
      mutable: Boolean(plainValueOf(entry, 'mutable')),
      entry,
    };
  } catch {
    return undefined;
  }
}

/** The name that an entry of the answer holds, for an entry that holds no usable id. */
function nameOfEntry(entry: unknown): unknown {
  try {
    return isJsonObject(entry) ? plainValueOf(entry, 'name') : undefined;
  } catch {
    return undefined;
  }
}

/** The finding for a selection that no workflow of the list matched. */
function notFoundFinding(selector: ObjectSelector): PullFinding {
  const id = ownMemberOf(selector, 'id') as string | undefined;
  const member = id === undefined ? 'name' : 'id';
  return {
    kind: 'unreadable',
    ...(id === undefined
      ? { name: ownMemberOf(selector, 'name') as string }
      : { id }),
    message: `the list holds no workflow with this ${member} (a read only workflow is left out unless it is asked for)`,
  };
}

/** What the rule for secrets needs to know of the files of one workflow: the namer of the pull and where its notices go. */
type WorkflowSecrets = {
  names: ReferenceNamer;
  tell: (notice: string) => void;
};

/** The JSON file of a workflow or of a step: `_rev` is kept, the modified properties are not, and every `${` is escaped. */
const jsonFileOf = (
  path: string,
  object: object,
  name: string,
  { names, tell }: WorkflowSecrets
): VirtualFile =>
  fileOfObject({
    path,
    object,
    keepRev: true,
    keepModifiedProperties: false,
    type: igaWorkflowsConfigType,
    name,
    names,
    tell,
  });

/**
 * The files of one workflow: its JSON without its steps, and for every step its JSON and, for a script task, its script. All of
 * them are made and checked before any is returned, so that a file that cannot be made refuses the whole workflow.
 * @throws {ObjectFolderRefusal} if the workflow cannot be turned into files
 */
function filesOfWorkflow(
  workflow: Record<string, unknown>,
  folderName: string,
  id: string,
  secrets: WorkflowSecrets
): VirtualFile[] {
  const folder = `${IGA_WORKFLOWS_FOLDER}/${folderName}`;
  const rest = { ...workflow };
  delete rest.steps;
  const files = [jsonFileOf(`${folder}/${folderName}.json`, rest, id, secrets)];
  const steps = ownPlainMember(workflow, 'steps');
  if (steps !== undefined) {
    const list = entriesOfList(steps?.value);
    if (list === undefined || list.missing > 0) {
      throw new ObjectFolderRefusal('its steps are not a list of steps');
    }
    const taken = new Set<string>();
    for (const step of list.entries) {
      files.push(
        ...filesOfStep(step, `${folder}/${STEPS_FOLDER}`, taken, id, secrets)
      );
    }
  }
  return files;
}

/** The files of one step, in a folder of its own that no other step of the workflow has. */
function filesOfStep(
  step: unknown,
  stepsFolder: string,
  taken: Set<string>,
  id: string,
  secrets: WorkflowSecrets
): VirtualFile[] {
  if (!isJsonObject(step)) {
    throw new ObjectFolderRefusal('one of its steps is not an object');
  }
  const name = plainValueOf(step, 'name');
  if (typeof name !== 'string' || name === '') {
    throw new ObjectFolderRefusal(
      'one of its steps has no name that is a text'
    );
  }
  const display = plainValueOf(step, 'displayName');
  if (typeof display === 'object' && display !== null) {
    throw new ObjectFolderRefusal(
      'one of its steps has a display name that is not a text'
    );
  }
  // the separator keeps a step name from being `.`, `..` or empty, which are the names that no folder can have
  const stepName = encodedName(`${display} - ${name}`);
  const same = sameOnAnyFileSystem(stepName);
  if (taken.has(same)) {
    throw new ObjectFolderRefusal(
      'two of its steps would have one folder name'
    );
  }
  taken.add(same);
  const folder = `${stepsFolder}/${stepName}`;
  const data: Record<string, unknown> = { ...step };
  const files: VirtualFile[] = [];
  const task = plainValueOf(step, 'scriptTask');
  if (plainValueOf(step, 'type') === 'scriptTask' && isJsonObject(task)) {
    const script = plainValueOf(task, 'script');
    if (script) {
      if (typeof script !== 'string') {
        throw new ObjectFolderRefusal(
          'the script of one of its steps is not a text'
        );
      }
      data.scriptTask = { ...task, script: { file: `${stepName}.js` } };
      // before the script is cut out: its file holds no variable
      assertSecretsStayInObject({
        type: igaWorkflowsConfigType,
        before: step,
        after: data,
        texts: [script],
      });
      files.push({
        path: `${folder}/${stepName}.js`,
        content: withTrailingNewline(script),
      });
    }
  }
  files.push(
    jsonFileOf(`${folder}/${stepName}.json`, data, `${id}.${name}`, secrets)
  );
  return files;
}

/**
 * Split the workflows that a tenant answered into a file set: a folder for each workflow with its JSON and, for each step, a
 * folder with the JSON of the step and its script (see `pullIgaWorkflowsConfig`). Pure: it reads no tenant and no file, prints
 * nothing, and what it is given is not changed. What could not be written is a finding and not thrown.
 * @param {object} options the options
 * @param {unknown} options.workflows what the tenant answered, one entry for each version of a workflow
 * @param {boolean} options.includeReadOnly Optional. Whether the read only (not mutable) workflows are written as well. Default: false
 * @param {ObjectSelector} options.select Optional. The workflow to put into the file set (see the facade method `pullIgaWorkflowsConfig`); every workflow when it is left out. It counts only when the options hold it themselves
 * @returns {PullResult} the file set, and the findings
 * @throws {FrodoError} if `workflows` is no list
 */
export function splitIgaWorkflowsConfig(options: {
  workflows: unknown;
  includeReadOnly?: boolean;
  select?: ObjectSelector;
}): PullResult {
  // a selection that is refused is the whole answer: one finding, and no file
  const { selector, refused } = selectionOfPull(options, ID_OR_NAME);
  if (refused !== undefined) return refused;
  const includeReadOnly = ownMemberOf(options, 'includeReadOnly');
  const list = entriesOfList(ownMemberOf(options, 'workflows'));
  if (list === undefined) {
    throw new FrodoError(
      'The answer of the tenant holds no list of workflows.'
    );
  }
  const unreadable: PullFinding[] = [];
  const versions = new Map<string, WorkflowVersion[]>();
  for (const entry of list.entries) {
    const version = versionOf(entry);
    if (version === undefined) {
      const name = nameOfEntry(entry);
      // a selection keeps an entry that holds no usable id only when it names the entry by its name
      if (selector === undefined || isSelected(selector, { name })) {
        unreadable.push({
          kind: 'unreadable',
          ...(selector === undefined ? {} : { name: name as string }),
          message: 'the entry is not an object that holds an id that is a text',
        });
      }
    } else if (includeReadOnly || version.mutable) {
      versions.set(version.id, [...(versions.get(version.id) ?? []), version]);
    }
  }
  if (list.missing > 0 && selector === undefined) {
    unreadable.push({
      kind: 'unreadable',
      message: `${list.missing} of the places of the list hold no entry`,
    });
  }

  // the ids in ordinal order, so that the same workflows give the same files whatever order the tenant answered in
  const others: PullFinding[] = [];
  const chosen = new Map<string, WorkflowVersion>();
  // the ids that the selection names, with the name that their findings carry
  const selected = new Map<string, string | undefined>();
  for (const id of [...versions.keys()].sort(compareOrdinal)) {
    const all = versions.get(id) as WorkflowVersion[];
    // the published version wins over a draft, whatever order the tenant answered in
    const version = all.find(({ published }) => published) ?? all[0];
    if (
      selector !== undefined &&
      isSelected(selector, { id, name: version.name })
    ) {
      selected.set(
        id,
        typeof version.name === 'string' ? version.name : undefined
      );
    }
    const refusal = refusalOfListId(id, '');
    if (refusal !== undefined) {
      others.push(refusal);
      continue;
    }
    if (
      all.some(
        (other) => other !== version && other.published === version.published
      )
    ) {
      others.push({
        kind: 'collision',
        id,
        firstId: id,
        message:
          'the answer holds this version of the workflow twice, and the first one is written',
      });
    }
    if (all.some((other) => other.published !== version.published)) {
      others.push({
        kind: 'notice',
        id,
        message:
          'the workflow has a draft and a published version: the published one is written and the draft is left out',
      });
    }
    if (typeof version.name !== 'string' || version.name === '') {
      others.push({
        kind: 'refused',
        id,
        message: 'its name is not a text that is not empty',
      });
      continue;
    }
    chosen.set(id, version);
  }

  const {
    names,
    collisions,
    refused: unnamed,
  } = assignFileNames([...chosen.keys()], (id) =>
    encodedName((chosen.get(id) as WorkflowVersion).name as string)
  );
  for (const { id, firstId } of collisions) {
    others.push({
      kind: 'collision',
      id,
      firstId,
      message: 'another workflow has the same folder name',
    });
  }
  for (const { id } of unnamed) {
    others.push({
      kind: 'refused',
      id,
      message: 'its name is not a name that a folder can have',
    });
  }

  const files: VirtualFile[] = [];
  // one namer for the variables of the pull
  const variables = createVariableNames();
  for (const [id, folderName] of names) {
    // the folder names are made as for the whole list; only the selected workflows are written
    if (selector !== undefined && !selected.has(id)) continue;
    const told: string[] = [];
    try {
      files.push(
        ...filesOfWorkflow(
          (chosen.get(id) as WorkflowVersion).entry,
          folderName,
          id,
          { names: variables, tell: (message) => told.push(message) }
        )
      );
      for (const message of told) {
        others.push({ kind: 'notice', id, message });
      }
    } catch (error) {
      others.push({
        kind: 'refused',
        id,
        message:
          error instanceof ObjectFolderRefusal || error instanceof SecretRefusal
            ? error.message
            : 'it cannot be written to a file',
      });
    }
  }
  // a stable sort that keeps the findings of one id in the order they were made
  others.sort((a, b) => compareOrdinal(a.id as string, b.id as string));
  if (selector !== undefined) {
    const findings = [
      ...unreadable,
      ...others
        .filter(
          (finding) =>
            selected.has(finding.id as string) ||
            selected.has(ownMemberOf(finding, 'firstId') as string)
        )
        .map((finding) => {
          const name = selected.get(finding.id as string);
          return name === undefined ? finding : { ...finding, name };
        }),
    ];
    if (selected.size === 0 && unreadable.length === 0) {
      findings.push(notFoundFinding(selector));
    }
    // a selection says nothing about what the tenant no longer has, so the set owns no folder
    return {
      fileSet: buildFileSet({ files, ownedFolders: [] }),
      findings,
    };
  }
  const findings = [...unreadable, ...others];
  return {
    fileSet: buildFileSet({
      files,
      // a caller that cleans an owned folder would remove the folder of a workflow that could not be written
      ownedFolders: findings.every(({ kind }) => kind === 'notice')
        ? [IGA_WORKFLOWS_FOLDER]
        : [],
    }),
    findings,
  };
}

/** The names of the folders that a listing holds, in ordinal order. */
const foldersOf = (
  listed: Awaited<ReturnType<FileSetReader['listDirectory']>>
): string[] =>
  (listed ?? [])
    .filter((entry) => entry.isDirectory)
    .map((entry) => entry.name)
    .sort(compareOrdinal);

/**
 * The path of the JSON of a folder that the reader listed. A name that is not one name of a file would lead the reader out of the
 * folder, so the reader is never asked for it.
 */
function jsonPathOfListed(folder: string, name: string): string {
  if (!isOneSafeSegment(name)) {
    throw new FrodoError(
      `The reader listed a folder of ${folder} whose name is not one name of a file: "${shownInMessage(name)}".`
    );
  }
  const path = `${folder}/${name}/${name}.json`;
  assertFileSetPath(path);
  return path;
}

/** The object of a JSON file, with its placeholders filled, and the text as the reader gave it. */
async function objectOfFile(
  reader: FileSetReader,
  path: string,
  state: State
): Promise<{ data: Record<string, unknown>; text: string }> {
  let text: unknown;
  const watching: FileSetReader = {
    listDirectory: (folder) => reader.listDirectory(folder),
    async readFile(file) {
      text = await reader.readFile(file);
      return text as string;
    },
  };
  const data = await readFileSetJson({ reader: watching, path, state });
  if (data === undefined) {
    throw new FrodoError(`The file ${path} does not exist.`);
  }
  if (!isJsonObject(data)) {
    throw new FrodoError(`The file ${path} does not hold a JSON object.`);
  }
  return { data, text: text as string };
}

/**
 * The id that the JSON of a workflow holds, once its placeholders are filled (a placeholder can make it). It goes into the path
 * of a request, so it has to be one name. No message holds it.
 */
function idOfWorkflowFile(data: Record<string, unknown>, path: string): string {
  const id = ownMemberOf(data, 'id');
  if (typeof id !== 'string' || id === '') {
    throw new FrodoError(`The file ${path} holds no id that is a text.`);
  }
  if (refusalOfListId(id, '') !== undefined) {
    throw new FrodoError(`The file ${path} holds an id that is not one name.`);
  }
  return id;
}

/** The reference to its script that the JSON of a step holds, which a script task with a script has. */
function referencesOfStep(
  step: Record<string, unknown>,
  path: string
): ObjectReference[] {
  const task = ownMemberOf(step, 'scriptTask');
  if (ownMemberOf(step, 'type') !== 'scriptTask' || !isJsonObject(task)) {
    return [];
  }
  const script = ownMemberOf(task, 'script');
  if (!isJsonObject(script) || !Object.hasOwn(script, 'file')) return [];
  const { file } = script;
  if (typeof file !== 'string' || file === '') {
    throw new FrodoError(
      `The file ${path} cannot be used: its reference to the script is not a text that is not empty.`
    );
  }
  return [
    {
      file,
      at: ['scriptTask', 'script'],
      label: `the script of ${asShown(path)}`,
      put: (text) => {
        task.script = text;
      },
    },
  ];
}

/**
 * Put the steps of a workflow back into it, in the order of the names of their folders, with the text of each script in the place
 * of its reference. A workflow that has no folder of steps is left as its file holds it.
 */
async function readSteps({
  reader,
  folder,
  workflow,
  state,
}: {
  reader: FileSetReader;
  folder: string;
  workflow: Record<string, unknown>;
  state: State;
}): Promise<void> {
  const stepsFolder = `${folder}/${STEPS_FOLDER}`;
  const listed = await listFolderAsSpelled(reader, stepsFolder);
  if (listed === undefined) return;
  const steps: Record<string, unknown>[] = [];
  for (const name of foldersOf(listed)) {
    const path = jsonPathOfListed(stepsFolder, name);
    const { data, text } = await objectOfFile(reader, path, state);
    await readReferencedTexts({
      references: referencesOfStep(data, path),
      folder: `${stepsFolder}/${name}`,
      folderWords: 'the folder of the step',
      path,
      data,
      given: text,
      reader,
      state,
    });
    steps.push(data);
  }
  workflow.steps = steps;
}

/**
 * Read the folders of the workflows of a file set for a push: each JSON with its placeholders filled, with its steps and their
 * scripts put back into it. Pure but for what the reader reads. See `pushIgaWorkflowsConfig` for what is refused.
 * @param {object} options the options
 * @param {FileSetReader} options.reader the reader of the file set
 * @param {ObjectSelector} options.select Optional. The workflow to use (see the facade method `pushIgaWorkflowsConfig`); every workflow when it is left out. It counts only when the options hold it themselves
 * @param {State} options.state the state, which holds the values of the placeholders
 * @returns {Promise<ListRead[]>} one result for each folder, in the order of the folder names: the workflow, or why the folder cannot be used; a folder of a workflow that was not selected has none
 * @throws {FrodoError} if the reader cannot list the folder of the workflows, or the selection is refused
 */
export async function mergeIgaWorkflowsConfig(options: {
  reader: FileSetReader;
  select?: ObjectSelector;
  state: State;
}): Promise<ListRead[]> {
  const { reader, state } = options;
  const select = selectionOf(options);
  const selector =
    select === undefined ? undefined : selectorOrThrow(select, ID_OR_NAME);
  let listed: Awaited<ReturnType<FileSetReader['listDirectory']>>;
  try {
    listed = await listFolderAsSpelled(reader, IGA_WORKFLOWS_FOLDER);
  } catch (error) {
    throw new FrodoError(
      `Error listing the folder ${IGA_WORKFLOWS_FOLDER}`,
      withoutRequest(error)
    );
  }
  const reads: ListRead[] = [];
  const holders = new Map<string, string>();
  for (const name of foldersOf(listed)) {
    const folder = `${IGA_WORKFLOWS_FOLDER}/${name}`;
    let path = `${folder}/${name}.json`;
    // whether the folder holds a workflow that the selection names, set only when a selection was given
    let selected = false;
    try {
      path = jsonPathOfListed(IGA_WORKFLOWS_FOLDER, name);
      const { data } = await objectOfFile(reader, path, state);
      const id = idOfWorkflowFile(data, path);
      if (selector !== undefined) {
        // a workflow that is not selected is read up to its JSON as every workflow is, and then left out
        if (!isSelected(selector, { id, name: ownNameOf(data) })) continue;
        selected = true;
      }
      // the server takes ids that differ only in case for one workflow
      const earlier = holders.get(id.toLowerCase());
      if (earlier !== undefined) {
        throw new FrodoError(
          `The file ${path} holds the same id as the file ${earlier}, or one that differs from it only in case.`
        );
      }
      holders.set(id.toLowerCase(), path);
      // a read only workflow is never written, so its steps are not read
      if (ownMemberOf(data, 'mutable')) {
        await readSteps({ reader, folder, workflow: data, state });
      }
      reads.push({ id, path, object: data });
    } catch (error) {
      // the error of a reader on a remote store holds its request, with its headers (a bearer token) and its body
      reads.push({
        id: asShown(path),
        path,
        error: withoutRequest(error),
        ...(selected ? { selected } : {}),
      });
    }
  }
  return reads;
}

/**
 * Pull the IGA workflows: read the list with one request, the one that `readWorkflows` sends, and split it (see the facade method
 * `pullIgaWorkflowsConfig`). A tenant that has no IGA gives one notice and an empty file set, and no request.
 * @param {object} options the options
 * @param {boolean} options.includeReadOnly Optional. Whether the read only workflows are written as well. Default: false
 * @param {ObjectSelector} options.select Optional. The workflow to pull (see the facade method). It counts only when the options hold it themselves
 * @param {State} options.state the state
 * @returns {Promise<PullResult>} the file set, and the findings
 * @throws {FrodoError} if the workflows cannot be read, or the answer of the tenant holds no list; the error never holds the request that failed
 */
export async function pullIgaWorkflowsConfig(options: {
  includeReadOnly?: boolean;
  select?: ObjectSelector;
  state: State;
}): Promise<PullResult> {
  const { state } = options;
  // the selection is checked first: one that is refused is the whole answer, and nothing is sent
  const { selector, refused } = selectionOfPull(options, ID_OR_NAME);
  if (refused !== undefined) return refused;
  if (!state.getIsIGA()) {
    return {
      fileSet: buildFileSet({ files: [], ownedFolders: [] }),
      findings: [{ kind: 'notice', message: NO_IGA }],
    };
  }
  let workflows: unknown;
  try {
    workflows = await queryWorkflows({ state });
  } catch (error) {
    // the request that failed holds its headers, which hold the bearer token
    throw new FrodoError('Error reading workflows', withoutRequest(error));
  }
  return splitIgaWorkflowsConfig({
    workflows,
    includeReadOnly: ownMemberOf(options, 'includeReadOnly') as boolean,
    select: selector,
  });
}

/**
 * Push the IGA workflows: read the folders (see `mergeIgaWorkflowsConfig`) and write each workflow that can be changed with
 * `updateWorkflow`, one after the other (see the facade method `pushIgaWorkflowsConfig`). A tenant that has no IGA gives one
 * skipped outcome, reads no file and sends no request.
 * @param {object} options the options
 * @param {FileSetReader} options.reader the reader of the file set
 * @param {boolean} options.draft Optional. Whether each workflow is saved as a draft instead of published. Default: false
 * @param {ObjectSelector} options.select Optional. The workflow to push (see the facade method); every workflow when it is left out. It counts only when the options hold it themselves
 * @param {State} options.state the state
 * @returns {Promise<PushOutcome[]>} one outcome for each folder, in the order of the folder names
 * @throws {FrodoError} if the reader cannot list the folder of the workflows, or the selection is refused
 */
export async function pushIgaWorkflowsConfig(options: {
  reader: FileSetReader;
  draft?: boolean;
  select?: ObjectSelector;
  state: State;
}): Promise<PushOutcome[]> {
  // the names that files wrote are those of this push
  resetEsvNamesWrittenInFiles(options.state);
  const { reader, state } = options;
  // a selection that is refused throws before a folder is listed or read; it counts only as a member of the options
  const select = selectionOf(options);
  const selector =
    select === undefined ? undefined : selectorOrThrow(select, ID_OR_NAME);
  if (!state.getIsIGA()) {
    return [{ id: IGA_WORKFLOWS_FOLDER, skipped: NO_IGA }];
  }
  const status = ownMemberOf(options, 'draft') ? 'draft' : 'published';
  const lists = [
    {
      reads: await mergeIgaWorkflowsConfig({
        reader,
        select: selector,
        state,
      }),
    },
  ];
  if (
    selector !== undefined &&
    settleSelectionOfRealm(lists, selector) !== undefined
  ) {
    // no folder holds the selected workflow, and none failed: no folder has an outcome of its own to say so
    return [
      {
        id:
          (ownMemberOf(selector, 'id') as string | undefined) ??
          IGA_WORKFLOWS_FOLDER,
        error: new FrodoError(
          `No folder of ${IGA_WORKFLOWS_FOLDER} holds the workflow that was selected.`
        ),
      },
    ];
  }
  const reads = lists[0].reads;
  const readOnly = new Set<number>();
  const outcomes = await runPerObject({
    objects: reads.map((read, place) => ({ id: read.id, place })),
    work: async ({ object }) => {
      const read = reads[object.place];
      const error = ownMemberOf(read, 'error');
      if (error !== undefined) throw error;
      const workflow = ownMemberOf(read, 'object') as Record<string, unknown>;
      if (!ownMemberOf(workflow, 'mutable')) {
        readOnly.add(object.place);
        return;
      }
      const data = { ...workflow, status };
      try {
        await assertEsvPlaceholdersInDataBeforeWrite({
          data,
          fromFiles: true,
          state,
        });
        await updateWorkflow({
          workflowId: read.id,
          workflowData: data as unknown as WorkflowSkeleton,
          state,
        });
      } catch (failure) {
        // the request that failed holds its headers, which hold the bearer token
        throw withoutRequest(failure);
      }
    },
  });
  // a folder that is left alone, whose error is not about the selected workflow, says why in place of the error
  return outcomes.map((outcome, place) => {
    const skipped =
      skippedOf(reads[place]) ?? (readOnly.has(place) ? READ_ONLY : undefined);
    return skipped === undefined ? outcome : { id: outcome.id, skipped };
  });
}

/**
 * The IGA workflows in the registry of the configuration types. A type of Cloud only, global and dynamic: its place in an export
 * is after the telemetry exporters, and in an import after the static types (1000 plus its place, as every dynamic type has). The
 * type is bounded: a tenant has a few dozen workflows.
 */
export const igaWorkflowsConfigType: ConfigTypeDescriptor = {
  key: 'iga-workflows',
  scope: 'global',
  isStatic: false,
  deployments: ['cloud'],
  exportOrder: 410,
  importOrder: 1410,
  volume: 'bounded',
  pull: pullIgaWorkflowsConfig,
  push: pushIgaWorkflowsConfig,
  secrets: 'replace',
};
