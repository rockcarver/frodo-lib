import util from 'util';
import Constants from '../../../shared/Constants';
import { State } from '../../../shared/State';
import { governanceApiSearchAll } from '../../../utils/ExportImportUtils';
import { getHostOnlyUrl } from '../../../utils/ForgeRockUtils';
import {
  encodePathName,
  encodeTargetName,
} from '../../../utils/RequestPathUtils';
import { generateGovernanceApi } from '../../BaseApi';
import { StaticNodeRefSkeletonInterface } from '../../NodeApi';

const allWorkflowsURLTemplate = '%s/iga/governance/workflow';
const workflowURLTemplate = allWorkflowsURLTemplate + '/%s';
const draftWorkflowURLTemplate = workflowURLTemplate + '/draft';
const publishedWorkflowURLTemplate = workflowURLTemplate + '/published';
const publishWorkflowURLTemplate = allWorkflowsURLTemplate + '?_action=publish';

// The orchestration endpoints are an alternative API for workflows that can be used
const allOrchestrationsURLTemplate = '%s/auto/orchestration/definition';
const orchestrationURLTemplate = allOrchestrationsURLTemplate + '/%s';
const draftOrchestrationURLTemplate = orchestrationURLTemplate + '/draft';
const publishedOrchestrationURLTemplate =
  orchestrationURLTemplate + '/published';

export type StepType =
  | 'scriptTask'
  | 'violationTask'
  | 'fulfillmentTask'
  | 'emailTask'
  | 'waitTask'
  | 'approvalTask';

export type ApprovalMode = 'any';

export interface TaskConfiguration {
  nextStep: {
    // Condition is a script expression
    condition: null | string;
    outcome: string;
    step: null | string;
  }[];
}

export interface ScriptTask extends TaskConfiguration {
  language: 'javascript';
  script: string;
  gatewayType?: 'inclusive';
}

export interface ViolationTask extends TaskConfiguration {
  approvalMode: ApprovalMode;
  actors: WorkflowExpression | WorkflowActor[];
  events: {
    assignment?: WorkflowNotification;
    reassign?: WorkflowNotification;
    reminder?: WorkflowNotification;
    escalation?: WorkflowNotification;
    expiration?: WorkflowNotification;
  };
}

// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface FulfillmentTask extends ViolationTask {} // Same as ViolationTask

export interface EmailTask extends TaskConfiguration {
  to: string | WorkflowExpression;
  cc: string | WorkflowExpression;
  bcc: string | WorkflowExpression;
  object: Record<string, string | number | boolean>;
  templateName: string;
}

export interface WaitTask extends TaskConfiguration {
  resumeDate: WorkflowExpression;
}

// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface ApprovalTask extends ViolationTask {} // Same as ViolationTask

export interface WorkflowActor {
  id: string | WorkflowExpression;
  permissions?: {
    approve?: boolean;
    fulfill?: boolean;
    allow?: boolean;
    reject?: boolean;
    deny?: boolean;
    exception?: boolean;
    remediate?: boolean;
    modify?: boolean;
    reassign: boolean;
    comment: boolean;
  };
  type?:
    | 'user'
    | 'role'
    | 'applicationOwner'
    | 'manager'
    | 'entitlementOwner'
    | 'roleOwner';
}

export interface WorkflowExpression {
  isExpression?: boolean;
  value: string;
}

export interface WorkflowNotification {
  action?: 'reassign';
  notification?: string;
  frequency?: number;
  date?: WorkflowExpression;
  actors?: WorkflowActor[];
}

export interface WorkflowSkeleton {
  id: string;
  name: string;
  displayName: string;
  description: string;
  type?: string;
  childType: boolean;
  _rev: number;
  steps: WorkflowStep[];
  staticNodes: {
    startNode: WorkflowStaticNode;
    endNode: WorkflowStaticNode;
    uiConfig: Record<string, StepStaticNode>;
  };
  status: 'published' | 'draft';
  mutable: boolean;
}

export type WorkflowStep = {
  [s in StepType]?:
    | ApprovalTask
    | ViolationTask
    | FulfillmentTask
    | ScriptTask
    | WaitTask
    | EmailTask;
} & {
  name: string;
  displayName: string;
  type: StepType;
  approvalMode?: ApprovalMode;
};

export interface WorkflowStaticNode extends StaticNodeRefSkeletonInterface {
  id: string;
  connections: null | {
    start?: string;
  };
  name?: string;
  nodeType?: string;
  displayType?: string;
  isDroppable?: boolean;
  isDeleteable?: boolean;
  isEditable?: boolean;
  isHovered?: boolean;
  hasError?: boolean;
  displayDetails?: {
    icon: string;
    variant: string;
    value: string;
  };
  _outcomes?: { id: string; displayName: string }[];
  template?: null;
  schema?: null;
}

export interface StepStaticNode extends StaticNodeRefSkeletonInterface {
  actors?: WorkflowExpression | WorkflowActor[];
  events?: {
    resumeDateType?: string;
    resumeDateNumber?: number;
    resumeDateTimeSpan?: string;
    escalationDate?: number;
    escalationTimeSpan?: string;
    escalationType?: string;
    expirationDate?: number;
    expirationTimeSpan?: string;
    reminderDate?: number;
    reminderTimeSpan?: string;
    expirationDateType?: string;
    expirationDateVariable?: string;
    reassignedActors?: WorkflowActor[];
    resumeDateRequestProperty?: string;
    resumeDateVariable?: string;
  };
}

/**
 * Get draft workflow
 * @param {string} workflowId the workflow id
 * @returns {Promise<WorkflowSkeleton>} a promise that resolves to a workflow object
 */
export async function getDraftWorkflow({
  workflowId,
  state,
}: {
  workflowId: string;
  state: State;
}): Promise<WorkflowSkeleton> {
  const urlString = util.format(
    draftWorkflowURLTemplate,
    getHostOnlyUrl(state.getHost()),
    encodePathName(workflowId)
  );
  const { data } = await generateGovernanceApi({
    resource: {},
    requiredScopes: [Constants.AVAILABLE_SCOPES.IGAFullScope],
    state,
  }).get(urlString, {
    withCredentials: true,
  });
  return data;
}

/**
 * Get published workflow
 * @param {string} workflowId the workflow id
 * @returns {Promise<WorkflowSkeleton>} a promise that resolves to a workflow object
 */
export async function getPublishedWorkflow({
  workflowId,
  state,
}: {
  workflowId: string;
  state: State;
}): Promise<WorkflowSkeleton> {
  const urlString = util.format(
    publishedWorkflowURLTemplate,
    getHostOnlyUrl(state.getHost()),
    encodePathName(workflowId)
  );
  const { data } = await generateGovernanceApi({
    resource: {},
    requiredScopes: [Constants.AVAILABLE_SCOPES.IGAFullScope],
    state,
  }).get(urlString, {
    withCredentials: true,
  });
  return data;
}

/**
 * Query all workflows
 * @param {string} queryString The query string that matches name, displayName, and description keys. Default is '' which returns all workflows (see https://docs.pingidentity.com/pingoneaic/identity-governance/rest-api/endpoints/rest-iga.html#rest-api-workflow)
 * @returns {Promise<WorkflowSkeleton[]>} a promise that resolves to an object containing an array of workflow objects
 */
export async function queryWorkflows({
  queryString = '',
  state,
}: {
  queryString?: string;
  state: State;
}): Promise<WorkflowSkeleton[]> {
  const urlString = util.format(
    allWorkflowsURLTemplate,
    getHostOnlyUrl(state.getHost())
  );
  return await governanceApiSearchAll({
    url: urlString,
    queryParamBuilder: (size, offset) =>
      `_queryString=${queryString}&_pageSize=${size}&_pagedResultsOffset=${offset}`,
    state,
  });
}

/**
 * Put workflow
 * @param {string} workflowId the workflow id
 * @param {WorkflowSkeleton} workflowData the workflow object
 * @returns {Promise<WorkflowSkeleton>} a promise that resolves to a workflow object
 */
export async function putWorkflow({
  workflowId,
  workflowData,
  state,
}: {
  workflowId: string;
  workflowData: WorkflowSkeleton;
  state: State;
}): Promise<WorkflowSkeleton> {
  const urlString = util.format(
    workflowURLTemplate,
    getHostOnlyUrl(state.getHost()),
    workflowId
  );
  const { data } = await generateGovernanceApi({
    resource: {},
    requiredScopes: [Constants.AVAILABLE_SCOPES.IGAFullScope],
    state,
  }).put(urlString, workflowData, {
    withCredentials: true,
  });
  return data;
}

/**
 * Delete draft workflow
 * @param {string} workflowId the workflow id
 * @param {boolean} useOrchestrationApi true to use orchestration API, false to use normal IGA API. Default: false
 * @returns {Promise<WorkflowSkeleton>} a promise that resolves to a workflow object
 */
export async function deleteDraftWorkflow({
  workflowId,
  useOrchestrationApi = false,
  state,
}: {
  workflowId: string;
  useOrchestrationApi?: boolean;
  state: State;
}): Promise<WorkflowSkeleton> {
  const urlString = util.format(
    // See comment in deletePublishedWorkflow for the differences between orchestration vs normal workflow API
    useOrchestrationApi
      ? draftOrchestrationURLTemplate
      : draftWorkflowURLTemplate,
    getHostOnlyUrl(state.getHost()),
    encodeTargetName(workflowId)
  );
  const { data } = await generateGovernanceApi({
    resource: {},
    requiredScopes: [Constants.AVAILABLE_SCOPES.IGAFullScope],
    state,
  }).delete(urlString, {
    withCredentials: true,
  });
  return data;
}

/**
 * Delete published workflow
 * @param {string} workflowId the workflow id
 * @param {boolean} useOrchestrationApi true to use orchestration API, false to use normal IGA API. Default: false
 * @returns {Promise<WorkflowSkeleton>} a promise that resolves to a workflow object
 */
export async function deletePublishedWorkflow({
  workflowId,
  useOrchestrationApi = false,
  state,
}: {
  workflowId: string;
  useOrchestrationApi?: boolean;
  state: State;
}): Promise<WorkflowSkeleton> {
  const urlString = util.format(
    // (AIC 22555.0) The orchestration API is what the UI used to use for workflows. By default we use the normal IGA API for workflows to follow what the UI does, but there are some
    // differences between the two, especially with deleting. First difference is the orchestration API returns the full workflow object on delete, while the normal API
    // returns a message in a JSON object indicating what happened. Second difference is the orchestration API throws a 500 HTTP error when deleting a non-existing workflow
    // while the normal API throws a 404 HTTP error. Third difference is the orchestration API allows you to delete a workflow that is referenced by a request type, while
    // the normal API throws a 500 HTTP error. Both have their own advantages, so we support both at the moment.
    useOrchestrationApi
      ? publishedOrchestrationURLTemplate
      : publishedWorkflowURLTemplate,
    getHostOnlyUrl(state.getHost()),
    encodeTargetName(workflowId)
  );
  const { data } = await generateGovernanceApi({
    resource: {},
    requiredScopes: [Constants.AVAILABLE_SCOPES.IGAFullScope],
    state,
  }).delete(urlString, {
    withCredentials: true,
  });
  return data;
}

/**
 * Publish workflow
 * @param {WorkflowSkeleton} workflowData the workflow object
 * @returns {Promise<WorkflowSkeleton>} a promise that resolves to a workflow object
 */
export async function publishWorkflow({
  workflowData,
  state,
}: {
  workflowData: WorkflowSkeleton;
  state: State;
}): Promise<WorkflowSkeleton> {
  const urlString = util.format(
    publishWorkflowURLTemplate,
    getHostOnlyUrl(state.getHost())
  );
  const { data } = await generateGovernanceApi({
    resource: {},
    requiredScopes: [Constants.AVAILABLE_SCOPES.IGAFullScope],
    state,
  }).post(urlString, workflowData, {
    withCredentials: true,
  });
  return data;
}
