import {
  deleteAgentByTypeAndId as _deleteAgentByTypeAndIdApi,
  findAgentByTypeAndId as _findAgentByTypeAndId,
  getAgentByTypeAndId as _getAgentByTypeAndId,
  getAgentGroups as _getAgentGroups,
  getAgents as _getAgents,
  getAgentsByType as _getAgentsByType,
  putAgentByTypeAndId as _putAgentByTypeAndId,
  putAgentGroupByTypeAndId as _putAgentGroupByTypeAndId,
  type AgentGroupSkeleton,
  type AgentSkeleton,
  type AgentType,
} from '../api/AgentApi';
import { IdObjectSkeletonInterface } from '../api/ApiTypes';
import { putManagedObject as _putManagedObject } from '../api/ManagedObjectApi';
import Constants from '../shared/Constants';
import { State } from '../shared/State';
import {
  createProgressIndicator,
  debugMessage,
  stopProgressIndicator,
  updateProgressIndicator,
} from '../utils/Console';
import { getMetadata } from '../utils/ExportImportUtils';
import { encodedName, isOneSafeSegment } from '../utils/FileSetPathUtils';
import { compareOrdinal, type FileSetReader } from '../utils/FileSetUtils';
import { getCurrentRealmName } from '../utils/ForgeRockUtils';
import { cloneDeep } from '../utils/JsonUtils';
import { isOperationNotAvailable } from '../utils/OperationNotAvailableUtils';
import { isRequestSegment } from '../utils/RequestPathUtils';
import { FrodoError, isNotFoundError } from './FrodoError';
import {
  agentFolderOf,
  declaredAgentType,
  plainObjects,
  plainRealmOverrides,
  selectedIds,
  withoutOperationalAttributes,
} from './internal/AgentFileShape';
import {
  keySetFillValues,
  redactKeySetsAfterOverrides,
} from './internal/AgentKeySets';
import {
  isAgentTypeOffered,
  readAgentTypeItems,
} from './internal/AgentTypeHelpers';
import { keepExactMatches } from './internal/ExactMatch';
import {
  httpStatusBelow,
  listedRealm,
  listFolderAsSpelled,
  mergeAndWriteRealmList,
  mergeRealmList,
  readAndSplitRealmList,
  refusalOfListId,
  splitRealmList,
  statusWords,
  withoutRequest,
  type ListRead,
  type RealmObjectFailure,
  type RealmObjects,
  type RealmOverrides,
  type RealmRead,
  type RealmSpecOf,
} from './internal/FileSetEngine';
import {
  itemsOfPage,
  noteSkipped,
  skipWhenNotAvailable,
  wrapFailure,
} from './internal/OperationNotAvailable';
import {
  addRelationship,
  createManagedObject,
  queryManagedObjects,
  queryRelatedManagedObjects,
  readManagedObject,
  readManagedObjects,
  replaceRelationship,
  type RelationshipTarget,
} from './ManagedObjectOps';
import { readManagedObjectSchema } from './ManagedObjectSchemaOps';
import {
  type ConfigTypeDescriptor,
  type ExportMetaData,
  type PullResult,
  type PushOutcome,
  type ResultCallback,
} from './OpsTypes';
import { getRealms } from './RealmOps';

export type Agent = {
  /**
   * Read all agent types. Agent types that have their own module (OAuth2 clients, trusted JWT issuers, CIMD profiles, AI agents) are not part of the answer; see `frodo.oauth2oidc`, and `readAIAgents` and the other AI agent functions for the AI agents. A realm that the deployment does not offer agents in (the root realm of a PingOne Advanced Identity Cloud tenant) fails with the error code OPERATION_NOT_AVAILABLE instead of answering an empty list; `frodo.oauth2oidc.cimd.isCIMDProfileAvailable` is the question that answers no without an error.
   * @param {boolean} refreshCache true to ask the server again and replace the cached list of the realm. Default: false.
   * @returns {Promise<AgentType[]>} a promise that resolves to an array of agent type strings
   * @throws {FrodoError} with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer agents; without a code if the request fails or the answer is not a list of agent types
   */
  readAgentTypes(refreshCache?: boolean): Promise<AgentType[]>;
  /**
   * Read agent by type and id
   * @param {string} agentType agent type (IdentityGatewayAgent, J2EEAgent, WebAgent)
   * @param {string} agentId agent id/name
   * @returns {Promise<AgentSkeleton>} a promise that resolves to an agent object
   */
  readAgentByTypeAndId(
    agentType: AgentType,
    agentId: string
  ): Promise<AgentSkeleton>;
  /**
   * Read all agents. At realm level, agent types that have their own module (OAuth2 clients, trusted JWT issuers, CIMD profiles, AI agents) are not included; see `frodo.oauth2oidc`, and `readAIAgents` and the other AI agent functions for the AI agents. A realm that the deployment does not offer agents in (the root realm of a PingOne Advanced Identity Cloud tenant) is not a realm without agents: the call fails with the error code OPERATION_NOT_AVAILABLE instead of answering an empty list. An answer that is not a list of agents fails as well.
   * @param {boolean} globalConfig true if global agent is the target of the operation, false otherwise. Default: false.
   * @returns {Promise<AgentSkeleton[]>} a promise that resolves to an array of agent objects
   * @throws {FrodoError} with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer agents; without a code if a request fails or an answer is not a list of agents
   */
  readAgents(globalConfig?: boolean): Promise<AgentSkeleton[]>;
  /**
   * Read agent. At realm level, agent types that have their own module (OAuth2 clients, trusted JWT issuers, CIMD profiles, AI agents) are not searched: an agent of such a type is not found; see `frodo.oauth2oidc`, and `readAIAgents` and the other AI agent functions for the AI agents.
   * @param {string} agentId agent id/name
   * @param {boolean} globalConfig true if global agent is the target of the operation, false otherwise. Default: false.
   * @returns {Promise<AgentSkeleton>} a promise that resolves to an agent object
   * @throws {FrodoError} with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer agents (it is not an agent that is missing); without a code if the agent is not found, or more than one is
   */
  readAgent(agentId: string, globalConfig?: boolean): Promise<AgentSkeleton>;
  /**
   * Delete all agents. Agent types that have their own module (OAuth2 clients, trusted JWT issuers, CIMD profiles, AI agents) are not deleted; see `frodo.oauth2oidc`, and `readAIAgents` and the other AI agent functions for the AI agents.
   * @param {ResultCallback<AgentSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every delete is passed to it as it happens (a failed delete as an error that names the agent) and a failed delete does not throw. Without it, the failures are collected and thrown as one error after every agent was tried. Failing to read the agents always throws.
   * @throws {FrodoError} An agent that the tenant lists with an id that leaves the route of the request (a dot segment, a backslash, an escaped slash, a control character, a `#`) is not deleted and counts as one that failed, as a delete that fails does: the request path guard of the library refuses the request for it. An id with a `?` is not refused: the delete goes to the agent before the `?`.
   * @throws {FrodoError} with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer agents (nothing is deleted: it is not a realm without agents)
   */
  deleteAgents(resultCallback?: ResultCallback<AgentSkeleton>): Promise<void>;
  /**
   * Delete agent. Agent types that have their own module (OAuth2 clients, trusted JWT issuers, CIMD profiles, AI agents) are not searched: an agent of such a type is not found; see `frodo.oauth2oidc`, and `readAIAgents` and the other AI agent functions for the AI agents.
   * @param agentId agent id/name
   * @throws {FrodoError} An agent that the tenant lists with an id that leaves the route of the request (a dot segment, a backslash, an escaped slash, a control character, a `#`) is not deleted: the request path guard of the library refuses the delete request for it. An id with a `?` is not refused: the delete goes to the agent before the `?`.
   * @throws {FrodoError} with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer agents
   */
  deleteAgent(agentId: string): Promise<void>;
  /**
   * Export all agents. The response can be saved to file as is. At realm level, agent types that have their own module (OAuth2 clients, trusted JWT issuers, CIMD profiles, AI agents) are not included; see `frodo.oauth2oidc`, and `readAIAgents` and the other AI agent functions for the AI agents. A realm that the deployment does not offer agents in (the root realm of a PingOne Advanced Identity Cloud tenant) has none to export: the result holds none, and nothing is reported.
   * @param {boolean} globalConfig true if global agent is the target of the operation, false otherwise. Default: false.
   * @returns {Promise<AgentExportInterface>} Promise resolving to an AgentExportInterface object.
   */
  exportAgents(globalConfig?: boolean): Promise<AgentExportInterface>;
  /**
   * Export agent. The response can be saved to file as is. At realm level, agent types that have their own module (OAuth2 clients, trusted JWT issuers, CIMD profiles, AI agents) are not searched: an agent of such a type is not found; see `frodo.oauth2oidc`, and `readAIAgents` and the other AI agent functions for the AI agents.
   * @param agentId agent id/name
   * @param {boolean} globalConfig true if global agent is the target of the operation, false otherwise. Default: false.
   * @returns {Promise<AgentExportInterface>} Promise resolving to an AgentExportInterface object.
   */
  exportAgent(
    agentId: string,
    globalConfig?: boolean
  ): Promise<AgentExportInterface>;
  /**
   * Import agents. The import data is usually read from an agent export file.
   * @param {AgentExportInterface} importData agent import data.
   * @param {boolean} globalConfig true if global agent is the target of the operation, false otherwise. Default: false.
   * @param {ResultCallback<AgentSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every agent is passed to it as it happens (a failed agent as an error that names the agent and its type) and a failed agent does not throw. Without it, the failures are collected and thrown as one error after every agent was tried.
   * @returns {Promise<AgentSkeleton[]>} The agents that were imported.
   */
  importAgents(
    importData: AgentExportInterface,
    globalConfig?: boolean,
    resultCallback?: ResultCallback<AgentSkeleton>
  ): Promise<AgentSkeleton[]>;
  /**
   * Import agent. The import data is usually read from an agent export file.
   * @param {string} agentId agent id/name
   * @param {AgentExportInterface} importData agent import data.
   * @param {boolean} globalConfig true if global agent is the target of the operation, false otherwise. Default: false.
   * @returns {Promise<AgentSkeleton>} Promise resolving to an agent object.
   */
  importAgent(
    agentId: string,
    importData: AgentExportInterface,
    globalConfig?: boolean
  ): Promise<AgentSkeleton>;
  // IdentityGatewayAgent
  /**
   * Read identity gateway agents
   * @returns {Promise<AgentSkeleton[]>} a promise that resolves to an array of IdentityGatewayAgent objects
   */
  readIdentityGatewayAgents(): Promise<AgentSkeleton[]>;
  /**
   * Read identity gateway agent
   * @param {string} gatewayId gateway id
   * @returns {Promise<AgentSkeleton>} a promise that resolves to an object containing an IdentityGatewayAgent object
   */
  readIdentityGatewayAgent(gatewayId: string): Promise<AgentSkeleton>;
  /**
   * Create identity gateway agent
   * @param {string} gatewayId gateway id
   * @param {AgentSkeleton} gatewayData IdentityGatewayAgent object
   * @returns {Promise<AgentSkeleton>} a promise that resolves to an object containing an IdentityGatewayAgent object
   */
  createIdentityGatewayAgent(
    gatewayId: string,
    gatewayData: AgentSkeleton
  ): Promise<AgentSkeleton>;
  /**
   * Update or create identity gateway agent
   * @param {string} gatewayId gateway id
   * @param {AgentSkeleton} gatewayData IdentityGatewayAgent object
   * @returns {Promise<AgentSkeleton>} a promise that resolves to an object containing an IdentityGatewayAgent object
   */
  updateIdentityGatewayAgent(
    gatewayId: string,
    gatewayData: AgentSkeleton
  ): Promise<AgentSkeleton>;
  /**
   * Delete all identity gateway agents
   * @param {ResultCallback<AgentSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every delete is passed to it as it happens (a failed delete as an error that names the agent) and a failed delete does not throw. Without it, the failures are collected and thrown as one error after every agent was tried. Failing to read the agents always throws.
   * @throws {FrodoError} An agent that the tenant lists with an id that leaves the route of the request (a dot segment, a backslash, an escaped slash, a control character, a `#`) is not deleted and counts as one that failed, as a delete that fails does: the request path guard of the library refuses the request for it. An id with a `?` is not refused: the delete goes to the agent before the `?`.
   */
  deleteIdentityGatewayAgents(
    resultCallback?: ResultCallback<AgentSkeleton>
  ): Promise<void>;
  /**
   * Delete identity gateway agent. Only an agent whose id is the given id is deleted.
   * @param agentId agent id/name
   * @throws {FrodoError} If no agent has the id, or more than one has: nothing is deleted then. An agent that the tenant lists with an id that leaves the route of the request (a dot segment, a backslash, an escaped slash, a control character, a `#`) is not deleted: the request path guard of the library refuses the delete request for it. An id with a `?` is not refused: the delete goes to the agent before the `?`.
   */
  deleteIdentityGatewayAgent(agentId: string): Promise<void>;
  /**
   * Export all identity gateway agents. The response can be saved to file as is.
   * @returns {Promise<AgentExportInterface>} Promise resolving to an AgentExportInterface object.
   */
  exportIdentityGatewayAgents(): Promise<AgentExportInterface>;
  /**
   * Export identity gateway agent. The response can be saved to file as is.
   * @param agentId agent id/name
   * @returns {Promise<AgentExportInterface>} Promise resolving to an AgentExportInterface object.
   */
  exportIdentityGatewayAgent(agentId: string): Promise<AgentExportInterface>;
  /**
   * Import identity gateway agents. The import data is usually read from an agent export file.
   * @param {AgentExportInterface} importData agent import data.
   * @param {ResultCallback<AgentSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every agent is passed to it as it happens (a failed agent as an error that names the agent and its type) and a failed agent does not throw. Without it, the failures are collected and thrown as one error after every agent was tried.
   */
  importIdentityGatewayAgents(
    importData: AgentExportInterface,
    resultCallback?: ResultCallback<AgentSkeleton>
  ): Promise<void>;
  /**
   * Import identity gateway agent. The import data is usually read from an agent export file.
   * @param {string} agentId agent id/name
   * @param {AgentExportInterface} importData agent import data.
   * @returns {Promise<AgentSkeleton>} Promise resolving to an agent object.
   */
  importIdentityGatewayAgent(
    agentId: string,
    importData: AgentExportInterface
  ): Promise<AgentSkeleton>;
  // J2EEAgent
  /**
   * Read java agents
   * @returns {Promise<AgentSkeleton[]>} a promise that resolves to an array of J2EEAgent objects
   */
  readJavaAgents(): Promise<AgentSkeleton[]>;
  /**
   * Read java agent
   * @param {string} agentId java agent id
   * @returns {Promise<AgentSkeleton>} a promise that resolves to an object containing an J2EEAgent object
   */
  readJavaAgent(agentId: string): Promise<AgentSkeleton>;
  /**
   * Create java agent
   * @param {string} agentId java agent id
   * @param {AgentSkeleton} agentData java agent object
   * @returns {Promise<AgentSkeleton>} a promise that resolves to an object containing an java agent object
   */
  createJavaAgent(
    agentId: string,
    agentData: AgentSkeleton
  ): Promise<AgentSkeleton>;
  /**
   * Update or create java agent
   * @param {string} agentId java agent id
   * @param {AgentSkeleton} agentData java agent object
   * @returns {Promise<AgentSkeleton>} a promise that resolves to an object containing an java agent object
   */
  updateJavaAgent(
    agentId: string,
    agentData: AgentSkeleton
  ): Promise<AgentSkeleton>;
  /**
   * Delete all java agents
   * @param {ResultCallback<AgentSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every delete is passed to it as it happens (a failed delete as an error that names the agent) and a failed delete does not throw. Without it, the failures are collected and thrown as one error after every agent was tried. Failing to read the agents always throws.
   * @throws {FrodoError} An agent that the tenant lists with an id that leaves the route of the request (a dot segment, a backslash, an escaped slash, a control character, a `#`) is not deleted and counts as one that failed, as a delete that fails does: the request path guard of the library refuses the request for it. An id with a `?` is not refused: the delete goes to the agent before the `?`.
   */
  deleteJavaAgents(
    resultCallback?: ResultCallback<AgentSkeleton>
  ): Promise<void>;
  /**
   * Delete java agent. Only an agent whose id is the given id is deleted.
   * @param agentId agent id/name
   * @throws {FrodoError} If no agent has the id, or more than one has: nothing is deleted then. An agent that the tenant lists with an id that leaves the route of the request (a dot segment, a backslash, an escaped slash, a control character, a `#`) is not deleted: the request path guard of the library refuses the delete request for it. An id with a `?` is not refused: the delete goes to the agent before the `?`.
   */
  deleteJavaAgent(agentId: string): Promise<void>;
  /**
   * Export all java agents. The response can be saved to file as is.
   * @returns {Promise<AgentExportInterface>} Promise resolving to an AgentExportInterface object.
   */
  exportJavaAgents(): Promise<AgentExportInterface>;
  /**
   * Export java agent. The response can be saved to file as is.
   * @param agentId agent id/name
   * @returns {Promise<AgentExportInterface>} Promise resolving to an AgentExportInterface object.
   */
  exportJavaAgent(agentId: string): Promise<AgentExportInterface>;
  /**
   * Import java agents. The import data is usually read from an agent export file.
   * @param {AgentExportInterface} importData agent import data.
   * @param {ResultCallback<AgentSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every agent is passed to it as it happens (a failed agent as an error that names the agent and its type) and a failed agent does not throw. Without it, the failures are collected and thrown as one error after every agent was tried.
   */
  importJavaAgents(
    importData: AgentExportInterface,
    resultCallback?: ResultCallback<AgentSkeleton>
  ): Promise<void>;
  /**
   * Import java agent. The import data is usually read from an agent export file.
   * @param {string} agentId agent id/name
   * @param {AgentExportInterface} importData agent import data.
   * @returns {Promise<AgentSkeleton>} Promise resolving to an agent object.
   */
  importJavaAgent(
    agentId: string,
    importData: AgentExportInterface
  ): Promise<AgentSkeleton>;
  // WebAgent
  /**
   * Read web agents
   * @returns {Promise<AgentSkeleton[]>} a promise that resolves to an array of WebAgent objects
   */
  readWebAgents(): Promise<AgentSkeleton[]>;
  /**
   * Read web agent
   * @param {string} agentId web agent id
   * @returns {Promise<AgentSkeleton>} a promise that resolves to an object containing an WebAgent object
   */
  readWebAgent(agentId: string): Promise<AgentSkeleton>;
  /**
   * Create web agent
   * @param {string} agentId web agent id
   * @param {AgentSkeleton} agentData WebAgent object
   * @returns {Promise<AgentSkeleton>} a promise that resolves to an object containing an WebAgent object
   */
  createWebAgent(
    agentId: string,
    agentData: AgentSkeleton
  ): Promise<AgentSkeleton>;
  /**
   * Update or create web agent
   * @param {string} agentId web agent id
   * @param {AgentSkeleton} agentData WebAgent object
   * @returns {Promise<AgentSkeleton>} a promise that resolves to an object containing an WebAgent object
   */
  updateWebAgent(
    agentId: string,
    agentData: AgentSkeleton
  ): Promise<AgentSkeleton>;
  /**
   * Delete all web agents
   * @param {ResultCallback<AgentSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every delete is passed to it as it happens (a failed delete as an error that names the agent) and a failed delete does not throw. Without it, the failures are collected and thrown as one error after every agent was tried. Failing to read the agents always throws.
   * @throws {FrodoError} An agent that the tenant lists with an id that leaves the route of the request (a dot segment, a backslash, an escaped slash, a control character, a `#`) is not deleted and counts as one that failed, as a delete that fails does: the request path guard of the library refuses the request for it. An id with a `?` is not refused: the delete goes to the agent before the `?`.
   */
  deleteWebAgents(
    resultCallback?: ResultCallback<AgentSkeleton>
  ): Promise<void>;
  /**
   * Delete web agent. Only an agent whose id is the given id is deleted.
   * @param agentId agent id/name
   * @throws {FrodoError} If no agent has the id, or more than one has: nothing is deleted then. An agent that the tenant lists with an id that leaves the route of the request (a dot segment, a backslash, an escaped slash, a control character, a `#`) is not deleted: the request path guard of the library refuses the delete request for it. An id with a `?` is not refused: the delete goes to the agent before the `?`.
   */
  deleteWebAgent(agentId: string): Promise<void>;
  /**
   * Export all web agents. The response can be saved to file as is.
   * @returns {Promise<AgentExportInterface>} Promise resolving to an AgentExportInterface object.
   */
  exportWebAgents(): Promise<AgentExportInterface>;
  /**
   * Export web agent. The response can be saved to file as is.
   * @param agentId agent id/name
   * @returns {Promise<AgentExportInterface>} Promise resolving to an AgentExportInterface object.
   */
  exportWebAgent(agentId: string): Promise<AgentExportInterface>;
  /**
   * Import web agents. The import data is usually read from an agent export file.
   * @param {AgentExportInterface} importData agent import data.
   * @param {ResultCallback<AgentSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every agent is passed to it as it happens (a failed agent as an error that names the agent and its type) and a failed agent does not throw. Without it, the failures are collected and thrown as one error after every agent was tried.
   */
  importWebAgents(
    importData: AgentExportInterface,
    resultCallback?: ResultCallback<AgentSkeleton>
  ): Promise<void>;
  /**
   * Import web agent. The import data is usually read from an agent export file.
   * @param {string} agentId agent id/name
   * @param {AgentExportInterface} importData agent import data.
   * @returns {Promise<AgentSkeleton>} Promise resolving to an agent object.
   */
  importWebAgent(
    agentId: string,
    importData: AgentExportInterface
  ): Promise<AgentSkeleton>;
  // AIAgent
  /**
   * Read AI agents. The list is read in one page: an answer that is not a page, or a page that says it is cut, is an error and never the first page of a longer list.
   * @param {boolean} includeAgentIdentity whether to include related AI agent identity details
   * @returns {Promise<AgentSkeleton[]>} a promise that resolves to an array of AIAgent objects
   */
  readAIAgents(includeAgentIdentity?: boolean): Promise<AgentSkeleton[]>;
  /**
   * Read AI agent
   * @param {string} agentId AI agent id
   * @param {boolean} includeAgentIdentity whether to include related AI agent identity details
   * @returns {Promise<AgentSkeleton>} a promise that resolves to an object containing an AIAgent object
   */
  readAIAgent(
    agentId: string,
    includeAgentIdentity?: boolean
  ): Promise<AgentSkeleton>;
  /**
   * Create AI agent
   * @param {string} agentId AI agent id
   * @param {AgentSkeleton} agentData AIAgent object
   * @param {boolean} includeAgentIdentity whether to create related AI agent identity objects
   * @returns {Promise<AgentSkeleton>} a promise that resolves to an object containing an AIAgent object
   */
  createAIAgent(
    agentId: string,
    agentData: AgentSkeleton,
    includeAgentIdentity?: boolean
  ): Promise<AgentSkeleton>;
  /**
   * Update or create AI agent
   * @param {string} agentId AI agent id
   * @param {AgentSkeleton} agentData AIAgent object
   * @param {boolean} includeAgentIdentity whether to update related AI agent identity objects
   * @returns {Promise<AgentSkeleton>} a promise that resolves to an object containing an AIAgent object
   */
  updateAIAgent(
    agentId: string,
    agentData: AgentSkeleton,
    includeAgentIdentity?: boolean
  ): Promise<AgentSkeleton>;
  /**
   * Delete all AI agents and their agent identity and privileges
   * @param {ResultCallback<AgentSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every delete is passed to it as it happens (a failed delete as an error that names the agent) and a failed delete does not throw. Without it, the failures are collected and thrown as one error after every agent was tried. Failing to read the agents always throws.
   * @throws {FrodoError} An agent that the tenant lists with an id that leaves the route of the request (a dot segment, a backslash, an escaped slash, a control character, a `#`) is not deleted and counts as one that failed, as a delete that fails does: the request path guard of the library refuses the request for it. An id with a `?` is not refused: the delete goes to the agent before the `?`.
   */
  deleteAIAgents(resultCallback?: ResultCallback<AgentSkeleton>): Promise<void>;
  /**
   * Delete AI agent and agent identity and privileges. Only an agent whose id is the given id is deleted.
   * @param {string} agentId agent id/name
   * @throws {FrodoError} If no agent has the id, or more than one has: nothing is deleted then. An agent that the tenant lists with an id that leaves the route of the request (a dot segment, a backslash, an escaped slash, a control character, a `#`) is not deleted: the request path guard of the library refuses the delete request for it. An id with a `?` is not refused: the delete goes to the agent before the `?`.
   */
  deleteAIAgent(agentId: string): Promise<void>;
  /**
   * Export all AI agents. The response can be saved to file as is.
   * @returns {Promise<AgentExportInterface>} Promise resolving to an AgentExportInterface object.
   */
  exportAIAgents(): Promise<AgentExportInterface>;
  /**
   * Export AI agent. The response can be saved to file as is.
   * @param agentId agent id/name
   * @param {boolean} includeAgentIdentity whether to export related AI agent identity details
   * @returns {Promise<AgentExportInterface>} Promise resolving to an AgentExportInterface object.
   */
  exportAIAgent(
    agentId: string,
    includeAgentIdentity?: boolean
  ): Promise<AgentExportInterface>;
  /**
   * Import AI agents. The import data is usually read from an agent export file.
   * @param {AgentExportInterface} importData agent import data.
   * @param {boolean} includeAgentIdentity whether to import related AI agent identity objects
   * @param {ResultCallback<AgentSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every agent is passed to it as it happens (a failed agent as an error that names the agent and its type) and a failed agent does not throw. Without it, the failures are collected and thrown as one error after every agent was tried.
   */
  importAIAgents(
    importData: AgentExportInterface,
    includeAgentIdentity?: boolean,
    resultCallback?: ResultCallback<AgentSkeleton>
  ): Promise<void>;
  /**
   * Import AI agent. The import data is usually read from an agent export file.
   * @param {string} agentId agent id/name
   * @param {AgentExportInterface} importData agent import data.
   * @param {boolean} includeAgentIdentity whether to import related AI agent identity objects
   * @returns {Promise<AgentSkeleton>} Promise resolving to an agent object.
   */
  importAIAgent(
    agentId: string,
    importData: AgentExportInterface,
    includeAgentIdentity?: boolean
  ): Promise<AgentSkeleton>;
  // Agent Groups
  /**
   * Read agent group by id
   * @param {string} groupId Group id
   * @returns {Promise<AgentGroupSkeleton>} a promise that resolves to a agent group object
   * @throws {FrodoError} with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer agents (it is not a group that is missing); without a code if the group does not exist
   */
  readAgentGroup(groupId: string): Promise<AgentGroupSkeleton>;
  /**
   * Read all agent groups. A realm that the deployment does not offer agents in (the root realm of a PingOne Advanced Identity Cloud tenant) is not a realm without agent groups: the call fails with the error code OPERATION_NOT_AVAILABLE instead of answering an empty list. An answer that is not a list of agent groups fails as well.
   * @returns {Promise<AgentGroupSkeleton[]>} a promise that resolves to an array of agent group objects
   * @throws {FrodoError} with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer agents; without a code if the request fails or the answer is not a list of agent groups
   */
  readAgentGroups(): Promise<AgentGroupSkeleton[]>;
  /**
   * Export a single agent group by id. The response can be saved to file as is.
   * @param {string} groupId Group id
   * @returns {Promise<AgentGroupExportInterface>} Promise resolving to a AgentGroupExportInterface object.
   */
  exportAgentGroup(groupId: string): Promise<AgentGroupExportInterface>;
  /**
   * Export all agent groups. The response can be saved to file as is. A realm that the deployment does not offer agents in has no agent groups to export: the result holds none, and nothing is reported.
   * @returns {Promise<AgentGroupExportInterface>} Promise resolving to a AgentGroupExportInterface object.
   */
  exportAgentGroups(): Promise<AgentGroupExportInterface>;
  /**
   * Import agents groups. The import data is usually read from an agent group export file.
   * Every agent group is tried: an agent group that cannot be imported does not stop the others.
   * @param {AgentExportInterface} importData agent import data.
   * @param {ResultCallback<AgentGroupSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every agent group is passed to it as it happens (a failed agent group as an error that names the agent group and its type, with the cause nested) and a failed agent group does not throw: the agent groups that could be imported are returned. Without it, the failures are collected and thrown as one error after every agent group was tried. An agent group type that answers HTTP 501 is a failed agent group like any other.
   * @returns {Promise<AgentGroupSkeleton[]>} The agent groups that were imported.
   */
  importAgentGroups(
    importData: AgentGroupExportInterface,
    resultCallback?: ResultCallback<AgentGroupSkeleton>
  ): Promise<AgentGroupSkeleton[]>;
  /**
   * Import agent group. The import data is usually read from an agent group export file.
   * @param {string} agentGroupId agent group id/name
   * @param {AgentGroupExportInterface} importData agent group import data.
   * @returns {Promise<AgentGroupSkeleton>} Promise resolving to an agent group object.
   */
  importAgentGroup(
    agentGroupId: string,
    importData: AgentGroupExportInterface
  ): Promise<AgentGroupSkeleton>;
  // Export template
  /**
   * Create an empty agent export template
   * @returns {AgentExportInterface} an empty agent export template
   */
  createAgentExportTemplate(): AgentExportInterface;
  /**
   * Create an empty agent group export template
   * @returns {AgentGroupExportInterface} an empty agent export template
   */
  createAgentGroupExportTemplate(): AgentGroupExportInterface;
  // File sets
  /**
   * Pull the software publishers of every realm (or of one realm, or the ones that are named) as a file set. A software publisher is a trust anchor: a software statement that it signs is accepted when a client registers itself, so what the files hold decides who may register clients after the next push. The file set holds one file for each publisher, `realms/<realm folder>/realm-config/agents/SoftwarePublisher/<name>.json`, where the folder of the root realm is `root`, and owns the folder of every realm that was read, also when the realm has no publisher. When the read was narrowed to the objects that were named, the set owns no folder, so that a caller that cleans owned folders removes nothing that the selection did not name. The pull asks the realm for its agent types (a realm that does not list the type has no publisher), lists the publishers of the realm with one request (the list of the agent type `SoftwarePublisher` that `getAgentsByType` makes; it does not call `readAgents`, which lists every agent type), and reads each of them with `readAgentByTypeAndId`, in the realm, and splits what it read. The file is the publisher in the plain shape (a property that is set on the object as its value; one that is unset, inherited or `null` is left out), without `_rev`, with the keys in order and every `${` escaped, so that a push reads it as text. The overrides, if there are any, are merged into the publisher after the escaping and written as they are, so that a `${NAME}` in an override stays a placeholder for a push to fill; an entry names a publisher by its id, ignoring case. A key set (`jwkSet`) that holds private or secret key material is never written, the overrides included: the file has `${<ID>_JWKSET}` in its place and a finding of the kind `notice` says so. A `jwkSet` that is a text that is not strict JSON (cut off, a trailing comma, single quotes, a byte order mark, a PEM key, base64), is a text more than three levels deep, or is deeper than 16 levels, longer than 1 MiB or larger than 100,000 parts could hold a private key and cannot be looked into: it is not written either, the file has the same placeholder, and the notice says that it could not be read. The raw text of a key set that looks public is looked at as well: a private or symmetric member name (`d`, `p`, `q`, `dp`, `dq`, `qi`, `oth`, `k`, in any case or spelling) or a PEM block anywhere in it, also in a member that is not a key or in a text inside a text, makes it secret. The name of a file is the id of the publisher, made into a name that a file can have. A secret that the key set rule does not cover, such as a `userpassword` in the clear, is not written either: the rule of the pull for secrets (`frodo.utils.secrets`, core record 0032) writes a variable `${OAUTH_SOFTWARE_PUBLISHERS_<REALM>_<ID>_<PLACE>}` in its place, which ends with a checksum when a name is not lower-case letters and digits, with a `notice` finding that names the place and the variable and never the value, and a push fills it from the value of that name. What cannot be read or written is a finding and not an error, so one bad entry does not stop the others: a publisher whose id is not one name or holds `${` (no request is sent for it), one that cannot be read, one that leaves no file name, and one whose file name another publisher has (the id that sorts first keeps it, also on a file system that ignores case). A realm that cannot be read is a finding that names its folder, and the other realms are still pulled; it owns no folder. A list of realms that cannot be read is one finding of the kind `unreadable` that names the list (`realms`), with the status. A realm that does not offer the type, the root realm of a Cloud deployment (it has none) and an entry of the overrides that matched no publisher are findings of the kind `notice`. The id of a finding is `<realm folder>/<id>`, and `<realm folder>` for a finding about the realm. Nothing is written: the caller writes the file set where it wants it.
   * @param {string} realm Optional. The one realm to pull; every realm of the deployment when it is left out
   * @param {Record<string, string[]>} select Optional. The ids of the publishers to read, for each realm; the list is not read, each publisher is read by its id, and a realm that it does not name is not read. An id that no publisher of the realm has, or that is not an id of the type, is a finding for it
   * @param {RealmOverrides} overrides Optional. The overrides of the publishers, for each realm: a list of entries, each with the id of a publisher and the values to merge into it
   * @returns {Promise<PullResult>} a promise resolving to the file set and the findings of the pull: what was not put into it, and what the caller should be told
   */
  pullSoftwarePublishersConfig(
    realm?: string,
    select?: Record<string, string[]>,
    overrides?: RealmOverrides
  ): Promise<PullResult>;
  /**
   * Push the software publishers from a file set: for every realm that the file set has a folder for (or the one that was asked for), list the folder `realms/<realm folder>/realm-config/agents/SoftwarePublisher` through the reader, read every file of it whose name ends in `.json` (no other file is read), fill its placeholders (`${NAME}`) with the values that the state holds (and, when the switch of the state for it is on, with the variables of the process; a placeholder that stands for a whole key set is filled with the key set as it is), and write each publisher with `importAgent`, with the state set to its realm: a publisher that does not exist is created and one that does is replaced by the file. A publisher is a trust anchor, so a push changes who may register clients: read the files before pushing them. The server may complete a publisher that it creates with its defaults, so a publisher that did not exist is written a second time; the realm is asked for its agent types and for its publishers once, before the first write. A publisher is never deleted. The id of a publisher is the `_id` that its file holds once its placeholders are filled (a placeholder can make it), and never the name of the file; it has to be one name and must not hold `${`. A file of another `_type` is refused and nothing is sent for it; a file without a `_type` is accepted. A `_type` that is not an object (a text, `null`, a list) is refused like a `_type` of another type. Two files of one folder whose ids differ only in case are not both pushed: the server holds one object for them, so the later file (in the order of the paths) fails with an error that names the path of the earlier one. The publishers are written in the order of their ids, realm by realm. A realm that does not offer the type receives none of its files: one outcome for the realm, with `skipped` and no error, says so, and the run does not fail for it. The root realm of a Cloud deployment is not visited. Whatever fails for a publisher (a file that cannot be read or is not JSON, a placeholder that has no value, a refused id, a file of another `_type`, a refusal of the tenant, the second write) is the error of its outcome, and the push does not throw for it: the other publishers are pushed. The error of a write that the tenant refused holds the status and the answer of the tenant, and not the request that was sent: the body of a request can hold a key set. The id of an outcome is `<realm folder>/<id>`, or the path of the file when it could not be used.
   * @param {FileSetReader} reader the reader of the file set
   * @param {string} realm Optional. The one realm to push; every realm that the file set has a folder for when it is left out
   * @returns {Promise<PushOutcome[]>} a promise resolving to one outcome for each file, realm by realm, in the order of the ids, each with the id and the error, if there was one
   * @throws {FrodoError} if the reader cannot list the folder `realms`
   */
  pushSoftwarePublishersConfig(
    reader: FileSetReader,
    realm?: string
  ): Promise<PushOutcome[]>;
  /**
   * Pull the agents of every realm (or of one realm, or the ones that are named) as a file set: every agent type that no other type of the file sets pulls (the identity gateway, Java, web and 2.2 agents, the shared and the remote consent agents, the Soap STS agents of a classic deployment, the OAuth2 things, and any type that a later deployment adds). The trusted JWT issuers, the CIMD profiles, the software publishers, the AI agents and the OAuth2 clients are never listed or read here: each has another owner, so that an object is written by one type. The file set holds one file for each agent, `realms/<realm folder>/realm-config/agents/<agent type>/<name>.json`, where the folder of the root realm is `root`, and owns the folder of every agent type that the realm lists. When the read was narrowed to the objects that were named, the set owns no folder, so that a caller that cleans owned folders removes nothing that the selection did not name. The pull asks the realm for its agent types, lists each type that it pulls with one request (the list of an agent type that `getAgentsByType` makes; it does not call `readAgents`, which lists the types that other owners pull too), and reads each agent with `readAgentByTypeAndId`, in the realm, and splits what it read. The file is the agent in the plain shape (a property that is set on the object as its value; one that is unset, inherited or `null` is left out), without `_rev`, with the keys in order and every `${` escaped, so that a push reads it as text; a password is not in it, because the tenant does not answer with one: an override can put a placeholder in its place. The overrides, if there are any, are merged into the agent after the escaping and written as they are, so that a `${NAME}` in an override stays a placeholder for a push to fill; an entry names an agent by its id, ignoring case. A key set (`jwkSet`) that holds private or secret key material is never written, the overrides included: the file has `${<ID>_JWKSET}` in its place and a finding of the kind `notice` says so. A `jwkSet` that is a text that is not strict JSON (cut off, a trailing comma, single quotes, a byte order mark, a PEM key, base64), is a text more than three levels deep, or is deeper than 16 levels, longer than 1 MiB or larger than 100,000 parts could hold a private key and cannot be looked into: it is not written either, the file has the same placeholder, and the notice says that it could not be read. The raw text of a key set that looks public is looked at as well: a private or symmetric member name (`d`, `p`, `q`, `dp`, `dq`, `qi`, `oth`, `k`, in any case or spelling) or a PEM block anywhere in it, also in a member that is not a key or in a text inside a text, makes it secret. What cannot be read or written is a finding and not an error, so one bad entry does not stop the others: an agent whose id is not one name or holds `${` (no request is sent for it), one that cannot be read, one that leaves no file name, and one whose file name another agent of its type has. An agent type that is not a name is a finding and has no folder. A realm that cannot be read is a finding that names its folder, and the other realms are still pulled; it owns no folder. A list of realms that cannot be read is one finding of the kind `unreadable` that names the list (`realms`), with the status. The root realm of a Cloud deployment (it has none) and an entry of the overrides that matched no agent are findings of the kind `notice`. The id of a finding is `<realm folder>/<id>`, and `<realm folder>` for a finding about the realm. A secret is not written: where an object holds one (a member that is named like a secret, a header that carries a credential, a private key or an address with a password), the file has the placeholder of a variable, `${TYPE_REALM_OBJECT_MEMBER}`, in its place and a `notice` finding says so, and a push fills it from the variable of that name; a secret that no variable can stand for, such as a private key inside a script, gives the object no file and a `refused` finding. Nothing is written: the caller writes the file set where it wants it.
   * @param {string} realm Optional. The one realm to pull; every realm of the deployment when it is left out
   * @param {Record<string, Record<string, string[]>>} select Optional. The ids of the agents to read, for each realm and agent type; the types are not listed, each agent is read by its type and id, and a realm that it does not name is not read. An id that no agent of the realm has, that is not an id of the type, or that is named for an agent type that another owner pulls, is a finding for it
   * @param {RealmOverrides} overrides Optional. The overrides of the agents, for each realm: a list of entries, each with the id of an agent and the values to merge into it
   * @returns {Promise<PullResult>} a promise resolving to the file set and the findings of the pull: what was not put into it, and what the caller should be told
   */
  pullAgentsConfig(
    realm?: string,
    select?: Record<string, Record<string, string[]>>,
    overrides?: RealmOverrides
  ): Promise<PullResult>;
  /**
   * Push the agents from a file set: for every realm that the file set has a folder for (or the one that was asked for), list the folders below `realms/<realm folder>/realm-config/agents` through the reader (the folders of the agent types that another owner writes are not read), read every file of each whose name ends in `.json` (no other file is read), fill its placeholders (`${NAME}`) with the values that the state holds (and, when the switch of the state for it is on, with the variables of the process; a placeholder that stands for a whole key set is filled with the key set as it is), and write each agent with `importAgent`, with the state set to its realm: an agent that does not exist is created and one that does is replaced by the file. The agent type of an agent is the name of its folder: a file whose `_type` names another type is refused and nothing is sent for it, so that a file cannot make this push write an object that another type owns; a file without a `_type` is written with the type of its folder. A `_type` that is not an object (a text, `null`, a list) is refused like a `_type` of another type. A folder whose name is not an agent type is never listed or read: it is one failed outcome, and the folders of the other types are pushed. Two files of one folder whose ids differ only in case are not both pushed: the server holds one object for them, so the later file (in the order of the paths) fails with an error that names the path of the earlier one. An agent is never deleted. The id of an agent is the `_id` that its file holds once its placeholders are filled (a placeholder can make it), and never the name of the file; it has to be one name and must not hold `${`. The agents are written in the order of their ids, folder by folder, realm by realm. The root realm of a Cloud deployment is not visited. Whatever fails for an agent (a file that cannot be read or is not JSON, a placeholder that has no value, a refused id, a file of another `_type`, a refusal of the tenant) is the error of its outcome, and the push does not throw for it: the other agents are pushed. The error of a write that the tenant refused holds the status and the answer of the tenant, and not the request that was sent: the body of a request can hold a key set. The id of an outcome is `<realm folder>/<id>`, or the path of the file when it could not be used.
   * @param {FileSetReader} reader the reader of the file set
   * @param {string} realm Optional. The one realm to push; every realm that the file set has a folder for when it is left out
   * @returns {Promise<PushOutcome[]>} a promise resolving to one outcome for each file, realm by realm, in the order of the folders and the ids, each with the id and the error, if there was one
   * @throws {FrodoError} if the reader cannot list the folder `realms`
   */
  pushAgentsConfig(
    reader: FileSetReader,
    realm?: string
  ): Promise<PushOutcome[]>;
  /**
   * Pull the AI agents of every realm (or of one realm, or the ones that are named) as a file set. An AI agent is an object of Access Management and, on Cloud and ForgeOps, an identity with its owners and its privileges in IDM, and one file holds both: `realms/<realm folder>/realm-config/agents/AIAgent/<name>.json`, where the folder of the root realm is `root`. The file holds the object of Access Management in the plain shape (a property that is set on the object as its value; one that is unset, inherited or `null` is left out), without `_rev`, with the keys in order and every `${` escaped, so that a push reads it as text, and a member `_aiAgentIdentity` with the `owners` of the identity and its `_privileges`; the name, the description and the custom attributes of the identity are not in it twice (they are the `aiAgentIdentityAttributes` of the object), and neither are what the tenant derives or mints (the edges, the virtual members). A privilege holds its `_id`, its `description` and `permissions`, its `resource`, its `subjectGroups` and its `subjects`. A reference to a thing that is data of a tenant is written by name, so that the file makes sense on another tenant: a user by its `userName` (an owner and a subject), an application by its name, and a group is its own id. The users and the applications are named with one request for each chunk of them for all the agents of a realm. The `userName` of a user can be an e-mail address, and it is data of the tenant: it is in the file. The privileges and the owners are in the order of their ids. The pull reads the identities and the privileges of the realm once for all the agents, and reads each agent once, so the file of an agent that was named is the file of the same agent in the pull of the whole realm. The overrides, if there are any, are merged into the object after the escaping and written as they are; an entry names an agent by its id, ignoring case. A key set (`jwkSet`) that holds private or secret key material is never written, the overrides included: the file has `${<ID>_JWKSET}` in its place and a finding of the kind `notice` says so. A `jwkSet` that is a text that is not strict JSON (cut off, a trailing comma, single quotes, a byte order mark, a PEM key, base64), is a text more than three levels deep, or is deeper than 16 levels, longer than 1 MiB or larger than 100,000 parts could hold a private key and cannot be looked into: it is not written either, the file has the same placeholder, and the notice says that it could not be read. The raw text of a key set that looks public is looked at as well: a private or symmetric member name (`d`, `p`, `q`, `dp`, `dq`, `qi`, `oth`, `k`, in any case or spelling) or a PEM block anywhere in it, also in a member that is not a key or in a text inside a text, makes it secret. A secret that the key set rule does not cover, such as a `userpassword` in the clear, is not written either: the rule of the pull for secrets (`frodo.utils.secrets`, core record 0032) writes a variable `${AIAGENTS_<REALM>_<ID>_<PLACE>}` in its place, which ends with a checksum when a name is not lower-case letters and digits, with a `notice` finding that names the place and the variable and never the value, and a push fills it from the value of that name. What cannot be read or written is a finding and not an error, so one bad entry does not stop the others. A realm that does not list the agent type, or lists it and has its feature closed (the platform answers 501), is a finding of the kind `notice` and owns no folder: the pull never enables the feature and never repairs it. A user or an application that an agent names and that no longer exists is a finding of the kind `notice` for the agent, and is not in its file. The id of a finding is `<realm folder>/<id>`, and `<realm folder>` for a finding about the realm. Nothing is written: the caller writes the file set where it wants it.
   * @param {string} realm Optional. The one realm to pull; every realm of the deployment when it is left out
   * @param {Record<string, string[]>} select Optional. The ids of the AI agents to read, for each realm; the list of the agents is not read, each agent is read by its id, and a realm that it does not name is not read. An id that no agent of the realm has, or that is not an id of the type, is a finding for it
   * @param {RealmOverrides} overrides Optional. The overrides of the AI agents, for each realm: a list of entries, each with the id of an agent and the values to merge into it
   * @returns {Promise<PullResult>} a promise resolving to the file set and the findings of the pull: what was not put into it, and what the caller should be told
   */
  pullAiAgentsConfig(
    realm?: string,
    select?: Record<string, string[]>,
    overrides?: RealmOverrides
  ): Promise<PullResult>;
  /**
   * Push the AI agents from a file set: for every realm that the file set has a folder for (or the one that was asked for), list the folder `realms/<realm folder>/realm-config/agents/AIAgent` through the reader, read every file of it whose name ends in `.json` (no other file is read), fill its placeholders (`${NAME}`) with the values that the state holds (and, when the switch of the state for it is on, with the variables of the process; a placeholder that stands for a whole key set is filled with the key set as it is), and write each AI agent with the state set to its realm: the object of Access Management first (a PUT, which creates the agent or replaces it), then, on Cloud and ForgeOps, each privilege of the file, and then the owners. A privilege that the file names is created, or, when it exists, updated to what the file says: it is written with a PUT (its description and its permissions are replaced), and then the links that the file names are set. The file is the truth for each privilege that it names; what the tenant does with a link that the file does not name, when the PUT replaces the privilege, has not been checked against a tenant. A privilege that the file does not name is NOT removed, and the owners of an identity are replaced only when the file names owners; nothing is ever deleted. The users and the applications that the files of a realm name are found by name in the realm before the first write of the realm (one request for each kind and each chunk of 40 distinct names for all the files of the realm; the ids of a realm are never used for another realm); a name that matches no user or application, or more than one, fails that link and nothing is guessed, and the outcome names it. A group is linked by its id. The identity that is linked is the one that the tenant answered for the write of the object of Access Management, and the one of the file only when the tenant answered none. Every id inside the file that goes into a path or a reference (the id of a privilege, of a group and of the identity) has to be one name, as does an id that a name was found to stand for: a file that holds another is refused before its first request, with an error that names the part and never holds the value; a file whose second half is malformed (not an object, a privilege twice) is refused whole as well, and `_provisioningStatus` is never sent. The agent of Access Management stands when a later part fails: the outcome of the file has an error that names each part that failed. The id of an AI agent is the `_id` that its file holds once its placeholders are filled (a placeholder can make it), and never the name of the file; it has to be one name and must not hold `${`. A file of another `_type` is refused and nothing is sent for it. A `_type` that is not an object (a text, `null`, a list) is refused like a `_type` of another type. Two files of one folder whose ids differ only in case are not both pushed: the server holds one object for them, so the later file (in the order of the paths) fails with an error that names the path of the earlier one. The error of a write that the tenant refused holds the status and the answer of the tenant, and not the request that was sent: the body of a request can hold a key set. The AI agents are written in the order of their ids, realm by realm. A realm that does not list the agent type receives nothing (one outcome for the realm, with `skipped` and no error, says so), and the root realm of a Cloud deployment is not visited; a realm that lists the type and has its feature closed fails with an error that says so, and nothing is enabled or repaired. The id of an outcome is `<realm folder>/<id>`, or the path of the file when it could not be used.
   * @param {FileSetReader} reader the reader of the file set
   * @param {string} realm Optional. The one realm to push; every realm that the file set has a folder for when it is left out
   * @returns {Promise<PushOutcome[]>} a promise resolving to one outcome for each file, realm by realm, in the order of the ids, each with the id and the error, if there was one
   * @throws {FrodoError} if the reader cannot list the folder `realms`
   */
  pushAiAgentsConfig(
    reader: FileSetReader,
    realm?: string
  ): Promise<PushOutcome[]>;
};

export default (state: State): Agent => {
  return {
    // General
    async readAgentTypes(refreshCache = false) {
      return readAgentTypes({ refreshCache, state });
    },
    async readAgentByTypeAndId(agentType, agentId) {
      return readAgentByTypeAndId({ agentType, agentId, state });
    },
    async readAgents(globalConfig = false) {
      return readAgents({ state, globalConfig });
    },
    async readAgent(agentId, globalConfig = false) {
      return readAgent({ agentId, globalConfig, state });
    },
    async deleteAgents(resultCallback?: ResultCallback<AgentSkeleton>) {
      return deleteAgents({ resultCallback, state });
    },
    async deleteAgent(agentId) {
      return deleteAgent({ agentId, state });
    },
    async exportAgents(globalConfig = false) {
      return exportAgents({ state, globalConfig });
    },
    async exportAgent(agentId, globalConfig = false) {
      return exportAgent({ agentId, globalConfig, state });
    },
    async importAgents(importData, globalConfig = false, resultCallback) {
      return importAgents({ importData, globalConfig, resultCallback, state });
    },
    async importAgent(agentId, importData, globalConfig = false) {
      return importAgent({ agentId, importData, globalConfig, state });
    },

    // IdentityGatewayAgent
    async readIdentityGatewayAgents() {
      return readIdentityGatewayAgents({ state });
    },
    async readIdentityGatewayAgent(gatewayId) {
      return readIdentityGatewayAgent({ gatewayId, state });
    },
    async createIdentityGatewayAgent(gatewayId, gatewayData) {
      return createIdentityGatewayAgent({ gatewayId, gatewayData, state });
    },
    async updateIdentityGatewayAgent(gatewayId, gatewayData) {
      return updateIdentityGatewayAgent({ gatewayId, gatewayData, state });
    },
    async deleteIdentityGatewayAgents(
      resultCallback?: ResultCallback<AgentSkeleton>
    ) {
      return deleteIdentityGatewayAgents({ resultCallback, state });
    },
    async deleteIdentityGatewayAgent(agentId) {
      return deleteIdentityGatewayAgent({ agentId, state });
    },
    async exportIdentityGatewayAgents() {
      return exportIdentityGatewayAgents({ state });
    },
    async exportIdentityGatewayAgent(agentId) {
      return exportIdentityGatewayAgent({ agentId, state });
    },
    async importIdentityGatewayAgents(importData, resultCallback) {
      return importIdentityGatewayAgents({ importData, resultCallback, state });
    },
    async importIdentityGatewayAgent(agentId, importData) {
      return importIdentityGatewayAgent({ agentId, importData, state });
    },

    // J2EEAgent
    async readJavaAgents() {
      return readJavaAgents({ state });
    },
    async readJavaAgent(agentId) {
      return readJavaAgent({ agentId, state });
    },
    async createJavaAgent(agentId, agentData) {
      return createJavaAgent({ agentId, agentData, state });
    },
    async updateJavaAgent(agentId, agentData) {
      return updateJavaAgent({ agentId, agentData, state });
    },
    async deleteJavaAgents(resultCallback?: ResultCallback<AgentSkeleton>) {
      return deleteJavaAgents({ resultCallback, state });
    },
    async deleteJavaAgent(agentId) {
      return deleteJavaAgent({ agentId, state });
    },
    async exportJavaAgents() {
      return exportJavaAgents({ state });
    },
    async exportJavaAgent(agentId) {
      return exportJavaAgent({ agentId, state });
    },
    async importJavaAgents(importData, resultCallback) {
      return importJavaAgents({ importData, resultCallback, state });
    },
    async importJavaAgent(agentId, importData) {
      return importJavaAgent({ agentId, importData, state });
    },

    // WebAgent
    async readWebAgents() {
      return readWebAgents({ state });
    },
    async readWebAgent(agentId) {
      return readWebAgent({ agentId, state });
    },
    async createWebAgent(agentId, agentData) {
      return createWebAgent({ agentId, agentData, state });
    },
    async updateWebAgent(agentId, agentData) {
      return updateWebAgent({ agentId, agentData, state });
    },
    async deleteWebAgents(resultCallback?: ResultCallback<AgentSkeleton>) {
      return deleteWebAgents({ resultCallback, state });
    },
    async deleteWebAgent(agentId) {
      return deleteWebAgent({ agentId, state });
    },
    async exportWebAgents() {
      return exportWebAgents({ state });
    },
    async exportWebAgent(agentId) {
      return exportWebAgent({ agentId, state });
    },
    async importWebAgents(importData, resultCallback) {
      return importWebAgents({ importData, resultCallback, state });
    },
    async importWebAgent(agentId, importData) {
      return importWebAgent({ agentId, importData, state });
    },

    // AIAgent
    async readAIAgents(includeAgentIdentity = true) {
      return readAIAgents({ includeAgentIdentity, state });
    },
    async readAIAgent(agentId, includeAgentIdentity = true) {
      return readAIAgent({ agentId, includeAgentIdentity, state });
    },
    async createAIAgent(agentId, agentData, includeAgentIdentity = true) {
      return createAIAgent({ agentId, agentData, includeAgentIdentity, state });
    },
    async updateAIAgent(agentId, agentData, includeAgentIdentity = true) {
      return updateAIAgent({ agentId, agentData, includeAgentIdentity, state });
    },
    async deleteAIAgents(resultCallback?: ResultCallback<AgentSkeleton>) {
      return deleteAIAgents({ resultCallback, state });
    },
    async deleteAIAgent(agentId) {
      return deleteAIAgent({ agentId, state });
    },
    async exportAIAgents(includeAgentIdentity = true) {
      return exportAIAgents({ includeAgentIdentity, state });
    },
    async exportAIAgent(agentId, includeAgentIdentity = true) {
      return exportAIAgent({ agentId, includeAgentIdentity, state });
    },
    async importAIAgents(
      importData,
      includeAgentIdentity = true,
      resultCallback
    ) {
      return importAIAgents({
        importData,
        includeAgentIdentity,
        resultCallback,
        state,
      });
    },
    async importAIAgent(agentId, importData, includeAgentIdentity = true) {
      return importAIAgent({
        agentId,
        importData,
        includeAgentIdentity,
        state,
      });
    },

    // Agent Groups
    async readAgentGroup(groupId) {
      return readAgentGroup({ groupId, state });
    },
    async readAgentGroups() {
      return readAgentGroups({ state });
    },
    async exportAgentGroup(groupId) {
      return exportAgentGroup({ groupId, state });
    },
    async exportAgentGroups() {
      return exportAgentGroups({ state });
    },
    async importAgentGroups(importData, resultCallback) {
      return importAgentGroups({ importData, resultCallback, state });
    },
    async importAgentGroup(agentGroupId, importData) {
      return importAgentGroup({ agentGroupId, importData, state });
    },

    // Export template
    createAgentExportTemplate() {
      return createAgentExportTemplate({ state });
    },
    createAgentGroupExportTemplate() {
      return createAgentGroupExportTemplate({ state });
    },

    // File sets
    async pullSoftwarePublishersConfig(realm, select, overrides) {
      return pullSoftwarePublishersConfig({ realm, select, overrides, state });
    },
    async pushSoftwarePublishersConfig(reader, realm) {
      return pushSoftwarePublishersConfig({ reader, realm, state });
    },
    async pullAgentsConfig(realm, select, overrides) {
      return pullAgentsConfig({ realm, select, overrides, state });
    },
    async pushAgentsConfig(reader, realm) {
      return pushAgentsConfig({ reader, realm, state });
    },
    async pullAiAgentsConfig(realm, select, overrides) {
      return pullAiAgentsConfig({ realm, select, overrides, state });
    },
    async pushAiAgentsConfig(reader, realm) {
      return pushAiAgentsConfig({ reader, realm, state });
    },
  };
};

export interface AgentExportInterface {
  meta?: ExportMetaData;
  agent: Record<string, AgentSkeleton>;
}

export interface AgentGroupExportInterface {
  meta?: ExportMetaData;
  agentGroup: Record<string, AgentGroupSkeleton>;
}

/**
 * Per-privilege outcome of creating and linking an AI agent's privileges,
 * as attached to `createAIAgent`'s result under `_provisioningStatus`.
 */
export interface AIAgentPrivilegeProvisioningResult {
  privilegeId: string;
  outcome: 'created' | 'reused' | 'error';
  linkedToAgent: boolean;
  linkedToApplication: boolean;
  linkedToSubjectGroups: boolean;
  linkedToSubjects: boolean;
  errors: FrodoError[];
}

/**
 * Structured, non-fatal report of the AI agent identity/privilege/owner
 * provisioning steps `createAIAgent` performs after the core agent object
 * itself has been created. None of these steps failing prevents
 * `createAIAgent` from returning the created agent -- inspect this status
 * (attached to the result as `_provisioningStatus`) to find out which, if
 * any, of them didn't complete.
 */
export interface AIAgentProvisioningStatus {
  agentIdentityId?: string;
  ownersLinked?: boolean;
  privileges: AIAgentPrivilegeProvisioningResult[];
  errors: FrodoError[];
}

function sanitizeAIAgentPayload(agentData: AgentSkeleton): AgentSkeleton {
  const sanitized = cloneDeep(agentData);
  delete sanitized._aiAgentIdentity;
  return sanitized;
}

function collectAIAgentProvisioningErrors(
  status: AIAgentProvisioningStatus | undefined
): FrodoError[] {
  if (!status) {
    return [];
  }
  return [
    ...status.errors,
    ...status.privileges.flatMap((privilege) => privilege.errors),
  ];
}

/**
 * AM returns `aiAgentIdentityUid` as a plain string from the agent-list endpoint but as a
 * wrapped `{ inherited, value }` object (AM's standard "writable" config-property shape) from
 * the single-agent endpoint. Both `readAIAgents` and `readAIAgent` normalize the field to a
 * plain string via this helper so the shape is consistent regardless of which was called.
 */
function resolveAiAgentIdentityUid(raw: unknown): string | undefined {
  if (typeof raw === 'string') {
    return raw;
  }
  if (raw && typeof raw === 'object' && typeof raw['value'] === 'string') {
    return raw['value'] as string;
  }
  return undefined;
}

function isAlreadyExistsError(error: unknown): boolean {
  return (
    (error as { httpStatus?: number })?.httpStatus === 409 ||
    (error as { httpStatus?: number })?.httpStatus === 412 ||
    (error as { response?: { status?: number } })?.response?.status === 409 ||
    (error as { response?: { status?: number } })?.response?.status === 412
  );
}

/**
 * The agent types that have a module of their own, and so are handled by that
 * module alone.
 *
 * The generic agent code in this file reads every agent type that a realm lists,
 * except the types on this list: handling them here as well would export, import
 * and delete the same object twice (once through the generic code and once
 * through the module). Each type here has its own key in a full export (see
 * `ConfigOps.ts`) and its own module that reads the type list of the realm
 * through `isAgentTypeOffered` (for the AI agents the module is the group of
 * AI agent functions of this file, `readAIAgents` and the others, with the api
 * module `AIAgentApi.ts`). Add a type to this list in the same change that
 * gives it a module, and never add one at run time: the list is shared by every
 * facade instance in the process. What the generic code skips for one state
 * (the Soap STS agent outside classic deployments) is worked out per call, by
 * `getAgentTypeBlacklist`.
 *
 * The generic import (`importAgent`, `importAgents`) and `readAgentByTypeAndId`
 * do not consult this list, so an export that still holds such an object under
 * `agent` keeps importing.
 */
export const AGENT_TYPES_WITH_OWN_MODULE: readonly AgentType[] = [
  'OAuth2Client',
  'TrustedJwtIssuer',
  'CIMDProfile',
  'AIAgent',
];

/**
 * The agent types that the generic agent code skips for a state: the types that
 * have a module of their own, and, outside classic deployments, the Soap STS
 * agent (a classic-only type, which the generic import refuses elsewhere).
 *
 * Worked out from the deployment type of the state at the time of the call, and
 * returned as a new array, so that two states in one process, and a state whose
 * deployment type is set after the facade was created, never affect each other.
 * @param {State} state the state object
 * @returns {AgentType[]} the agent type ids the generic agent code does not read, export or delete
 */
function getAgentTypeBlacklist(state: State): AgentType[] {
  const blacklist: AgentType[] = [...AGENT_TYPES_WITH_OWN_MODULE];
  if (state.getDeploymentType() !== Constants.CLASSIC_DEPLOYMENT_TYPE_KEY) {
    blacklist.push('SoapSTSAgent');
  }
  return blacklist;
}

/**
 * Read all available agent types. Agent types that have their own module (OAuth2 clients, trusted JWT issuers, CIMD profiles, AI agents) are not returned; see `frodo.oauth2oidc`, and `readAIAgents` and the other AI agent functions for the AI agents. A realm that the deployment does not offer agents in is not a realm without types: the error carries the code `OPERATION_NOT_AVAILABLE`.
 * @param {object} params structured and named parameters
 * @param {boolean} params.refreshCache true to ask the server again and replace the cached list. Default: false.
 * @param {State} params.state the state object
 * @returns {Promise<AgentType[]>} a promise that resolves to an array of agent type ids
 * @throws {FrodoError} with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer agents; without a code if the request fails or the answer is not a list of agent types
 */
export async function readAgentTypes({
  refreshCache = false,
  state,
}: {
  refreshCache?: boolean;
  state: State;
}): Promise<AgentType[]> {
  debugMessage({ message: `AgentOps.readAgentTypes: start`, state });
  const agentTypeItems = await readAgentTypeItems({ refreshCache, state });
  // the list is cached as the server answered it: the types this code does not
  // handle are left out here, per call
  const blacklist = getAgentTypeBlacklist(state);
  debugMessage({ message: `AgentOps.readAgentTypes: end`, state });
  return agentTypeItems
    .filter((item) => !blacklist.includes(item._id))
    .map((item) => item._id);
}

/**
 * Get all agents. Results are sorted alphabetically. At realm level, agent types that have their own module (OAuth2 clients, trusted JWT issuers, CIMD profiles, AI agents) are not included; see `frodo.oauth2oidc`, and `readAIAgents` and the other AI agent functions for the AI agents. A realm that the deployment does not offer agents in is not a realm without agents: the error carries the code `OPERATION_NOT_AVAILABLE`, and the answer of a deployment without the endpoint (404) is still an empty list.
 * @param {boolean} globalConfig true if global agent is the target of the operation, false otherwise. Default: false.
 * @returns {Promise<AgentSkeleton[]>} a promise that resolves to an array of agent objects
 * @throws {FrodoError} with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer agents; without a code if a request fails or an answer is not a list of agents
 */
export async function readAgents({
  state,
  globalConfig = false,
}: {
  state: State;
  globalConfig: boolean;
}): Promise<AgentSkeleton[]> {
  return _readAgents({ state, globalConfig });
}

/**
 * Read agents, allowing unrelated type failures only when the requested id is found.
 */
async function _readAgents({
  state,
  globalConfig,
  agentId,
}: {
  state: State;
  globalConfig: boolean;
  agentId?: string;
}): Promise<AgentSkeleton[]> {
  let hasAgentTypeErrors = false;
  try {
    debugMessage({ message: `AgentOps.readAgents: start`, state });
    let agents = [];
    if (globalConfig) {
      agents = agents.concat(
        itemsOfPage<AgentSkeleton>(
          await _getAgents({ state, globalConfig }),
          'agents'
        )
      );
    } else {
      // readAgentTypes leaves out the types that this code does not handle
      const availableAgentTypes = await readAgentTypes({ state });
      const resolved = await Promise.allSettled(
        availableAgentTypes.map((agentType) =>
          _getAgentsByType({ agentType, state })
        )
      );
      const errors: Error[] = [];
      const failedAgentTypes: AgentType[] = [];
      resolved.forEach((result, index) => {
        let items: AgentSkeleton[] | undefined;
        let failure: unknown = result.status === 'rejected' && result.reason;
        if (result.status === 'fulfilled') {
          try {
            items = itemsOfPage<AgentSkeleton>(
              result.value,
              `agents of type '${availableAgentTypes[index]}'`
            );
          } catch (error) {
            failure = error;
          }
        }
        if (items) {
          agents = agents.concat(items);
        } else {
          const error = failure as Error & {
            httpStatus?: number;
            response?: { status?: number };
          };
          if (error.httpStatus !== 501 && error.response?.status !== 501) {
            const agentType = availableAgentTypes[index];
            failedAgentTypes.push(agentType);
            errors.push(
              new FrodoError(
                `Error reading ${getCurrentRealmName(state) + ' realm'} agents of type '${agentType}'`,
                error
              )
            );
          }
        }
      });
      if (
        errors.length > 0 &&
        (agentId === undefined ||
          !agents.some((agent) => agent._id === agentId))
      ) {
        hasAgentTypeErrors = true;
        throw new FrodoError(
          `Error reading ${getCurrentRealmName(state) + ' realm'} agents of types: ${failedAgentTypes.join(', ')}`,
          errors
        );
      }
    }
    agents.sort((a, b) => a._id.localeCompare(b._id));
    debugMessage({ message: `AgentOps.readAgents: end`, state });
    return agents;
  } catch (error) {
    if (hasAgentTypeErrors) {
      throw error;
    }
    if (error.response?.status === 404) {
      return [];
    } else {
      throw wrapFailure(
        `Error reading ${getCurrentRealmName(state) + ' realm'} agents`,
        error
      );
    }
  }
}

/**
 * Get agent. At realm level, agent types that have their own module (OAuth2 clients, trusted JWT issuers, CIMD profiles, AI agents) are not searched: an agent of such a type is not found; see `frodo.oauth2oidc`, and `readAIAgents` and the other AI agent functions for the AI agents.
 * @param {string} agentId agent id/name
 * @param {boolean} globalConfig true if global agent is the target of the operation, false otherwise. Default: false.
 * @returns {Promise<AgentSkeleton>} a promise that resolves to an agent object
 */
export async function readAgent({
  agentId,
  globalConfig = false,
  state,
}: {
  agentId: string;
  globalConfig: boolean;
  state: State;
}): Promise<AgentSkeleton> {
  let agents: AgentSkeleton[];
  try {
    debugMessage({ message: `AgentOps.readAgent: start`, state });
    agents = (await _readAgents({ globalConfig, state, agentId })).filter(
      (a) => a._id === agentId
    );
    if (agents.length === 1) {
      debugMessage({ message: `AgentOps.readAgent: end`, state });
      return agents[0];
    }
  } catch (error) {
    throw wrapFailure(
      `Error reading ${getCurrentRealmName(state) + ' realm'} agent ${agentId}`,
      error
    );
  }
  if (agents.length === 0) {
    throw new FrodoError(
      `${getCurrentRealmName(state) + ' realm'} agent '${agentId}' not found`
    );
  } else {
    throw new FrodoError(
      `${agents.length} ${getCurrentRealmName(state) + ' realm'} agents '${agentId}' found`
    );
  }
}

/**
 * Delete an agent by its type and id, both as the tenant listed them. Every function of this module that deletes an agent deletes it
 * through this one, so the request is built once, here, and the request path guard of the library reads it: an id that leaves the route
 * of the request is refused before the request is sent, and is one failed agent where the agents are deleted one after the other.
 * @param {object} params structured and named parameters
 * @param {AgentType} params.agentType the agent type, as listed
 * @param {string} params.agentId the agent id, as listed
 * @param {State} params.state state object
 * @returns {Promise<AgentSkeleton>} the deleted agent
 * @throws {FrodoError} if the agent id leaves the route of the request (the request path guard of the library refuses it)
 */
async function _deleteAgentByTypeAndId({
  agentType,
  agentId,
  state,
}: {
  agentType: AgentType;
  agentId: string;
  state: State;
}): Promise<AgentSkeleton> {
  return _deleteAgentByTypeAndIdApi({ agentType, agentId, state });
}

/**
 * Delete the agent of one type that has the id that the caller typed. The agent is looked up with a filter that holds the typed id,
 * and a filter can answer more than the agent that was named (the id can hold filter text, and a server can match more than the
 * text), so only an agent whose id is the typed id, character for character, is deleted: when the answer holds no such agent
 * nothing is deleted, and when it holds more than one nothing is deleted either. The agent that is found is deleted through
 * `_deleteAgentByTypeAndId`, which checks the id that goes into the path of the request.
 * @param {object} params structured and named parameters
 * @param {AgentType} params.agentType the agent type that is looked up
 * @param {string} params.agentLabel what the messages call the agent (`java agent`)
 * @param {string} params.debugName name of the public function, used in the debug messages
 * @param {string} params.agentId the agent id, as the caller typed it
 * @param {State} params.state state object
 * @throws {FrodoError} if there is no agent with the id, if there is more than one, or if the agent cannot be deleted
 */
async function _deleteTypedAgent({
  agentType,
  agentLabel,
  debugName,
  agentId,
  state,
}: {
  agentType: AgentType;
  agentLabel: string;
  debugName: string;
  agentId: string;
  state: State;
}): Promise<void> {
  try {
    debugMessage({ message: `AgentOps.${debugName}: start`, state });
    const answered = await _findAgentByTypeAndId({
      agentType,
      agentId,
      state,
    });
    const agents = keepExactMatches(answered, agentId, (agent) => agent['_id']);
    if (agents.length == 0) {
      throw new FrodoError(
        `${getCurrentRealmName(state) + ' realm'} ${agentLabel} '${agentId}' not found!`
      );
    }
    if (agents.length > 1) {
      // the sentence holds no id: the id is text that the caller typed, and the caller knows it
      throw new FrodoError('More than one agent has this id: none was deleted');
    }
    const [agent] = agents;
    debugMessage({
      message: `AgentOps.${debugName}: '${agent['_id']}'`,
      state,
    });
    await _deleteAgentByTypeAndId({
      agentType: agent['_type']['_id'] as AgentType,
      agentId: agent['_id'],
      state,
    });
    debugMessage({ message: `AgentOps.${debugName}: end`, state });
  } catch (error) {
    throw new FrodoError(
      `Error deleting ${getCurrentRealmName(state) + ' realm'} ${agentLabel} ${agentId}`,
      error
    );
  }
}

/**
 * Delete the given agents one by one. Every agent is tried: a failed delete does not stop the others.
 * @param {object} params structured and named parameters
 * @param {AgentSkeleton[]} params.agents the agents to delete
 * @param {string} params.debugName name used in the debug messages
 * @param {Function} params.deleteOne deletes one agent
 * @param {Function} params.errorMessage message of the error for an agent that could not be deleted
 * @param {ResultCallback<AgentSkeleton>} params.resultCallback Optional callback to process individual results. When given, every outcome is passed to it and nothing is collected.
 * @param {State} params.state state object
 * @returns {Promise<FrodoError[]>} the errors of the agents that could not be deleted (empty if there is a result callback)
 */
async function _deleteEachAgent({
  agents,
  debugName,
  deleteOne,
  errorMessage,
  resultCallback,
  state,
}: {
  agents: AgentSkeleton[];
  debugName: string;
  deleteOne: (agent: AgentSkeleton) => Promise<unknown>;
  errorMessage: (agent: AgentSkeleton) => string;
  resultCallback?: ResultCallback<AgentSkeleton>;
  state: State;
}): Promise<FrodoError[]> {
  const errors: FrodoError[] = [];
  for (const agent of agents) {
    let failure: FrodoError | undefined;
    try {
      debugMessage({
        message: `AgentOps.${debugName}: '${agent['_id']}'`,
        state,
      });
      await deleteOne(agent);
    } catch (error) {
      failure = new FrodoError(errorMessage(agent), error);
    }
    if (failure) {
      if (resultCallback) {
        resultCallback(failure, undefined);
      } else {
        errors.push(failure);
      }
    } else if (resultCallback) {
      resultCallback(undefined, agent);
    }
  }
  return errors;
}

/**
 * Report the outcome of importing one agent: to the result callback if there is one, otherwise a failure is collected.
 * @param {object} params structured and named parameters
 * @param {AgentSkeleton} params.agent the agent that was imported (undefined if the import failed)
 * @param {FrodoError} params.failure the error that names the agent (undefined if the import succeeded)
 * @param {FrodoError[]} params.errors where the failures are collected when there is no result callback
 * @param {ResultCallback<AgentSkeleton>} params.resultCallback Optional callback to process individual results
 */
function _reportAgentImport({
  agent,
  failure,
  errors,
  resultCallback,
}: {
  agent?: AgentSkeleton;
  failure?: FrodoError;
  errors: FrodoError[];
  resultCallback?: ResultCallback<AgentSkeleton>;
}) {
  if (failure) {
    if (resultCallback) {
      resultCallback(failure, undefined);
    } else {
      errors.push(failure);
    }
  } else if (resultCallback) {
    resultCallback(undefined, agent);
  }
}

/**
 * Delete all agents. Agent types that have their own module (OAuth2 clients, trusted JWT issuers, CIMD profiles, AI agents) are not deleted; see `frodo.oauth2oidc`, and `readAIAgents` and the other AI agent functions for the AI agents.
 * @param {object} params structured and named parameters
 * @param {ResultCallback<AgentSkeleton>} params.resultCallback Optional callback to process individual results. When given, the outcome of every delete is passed to it as it happens (a failed delete as an error that names the agent) and a failed delete does not throw. Without it, the failures are collected and thrown as one error after every agent was tried.
 * @param {State} params.state state object
 * @throws {FrodoError} If the agents cannot be read (always), or if one or more agents cannot be deleted and there is no result callback. A realm that the deployment does not offer agents in is not an empty realm: the error carries the code `OPERATION_NOT_AVAILABLE` and nothing is deleted.
 */
export async function deleteAgents({
  resultCallback,
  state,
}: {
  resultCallback?: ResultCallback<AgentSkeleton>;
  state: State;
}) {
  let errors: FrodoError[] = [];
  try {
    debugMessage({ message: `AgentOps.deleteAgents: start`, state });
    const agents = await readAgents({ state, globalConfig: false });
    errors = await _deleteEachAgent({
      agents,
      debugName: 'deleteAgents',
      deleteOne: (agent) =>
        _deleteAgentByTypeAndId({
          agentType: agent['_type']['_id'] as AgentType,
          agentId: agent['_id'],
          state,
        }),
      errorMessage: (agent) =>
        `Error deleting ${getCurrentRealmName(state) + ' realm'} agent ${agent['_id']} of type ${agent['_type']['_id']}`,
      resultCallback,
      state,
    });
    if (errors.length > 0) {
      throw new FrodoError(`Error deleting agents`, errors);
    }
    debugMessage({ message: `AgentOps.deleteAgents: end`, state });
  } catch (error) {
    // just re-throw previously caught errors
    if (errors.length > 0) {
      throw error;
    }
    throw wrapFailure(`Error deleting agents`, error);
  }
}

/**
 * Delete agent. Agent types that have their own module (OAuth2 clients, trusted JWT issuers, CIMD profiles, AI agents) are not searched: an agent of such a type is not found; see `frodo.oauth2oidc`, and `readAIAgents` and the other AI agent functions for the AI agents.
 * @param agentId agent id/name
 */
export async function deleteAgent({
  agentId,
  state,
}: {
  agentId: string;
  state: State;
}) {
  try {
    debugMessage({ message: `AgentOps.deleteAgent: start`, state });
    const agents = (await readAgents({ globalConfig: false, state })).filter(
      (a) => a._id === agentId
    );
    if (agents.length == 0) {
      throw new FrodoError(
        `${getCurrentRealmName(state) + ' realm'} agent '${agentId}' not found!`
      );
    }
    for (const agent of agents) {
      debugMessage({
        message: `AgentOps.deleteAgent: '${agent['_id']}'`,
        state,
      });
      await _deleteAgentByTypeAndId({
        agentType: agent['_type']['_id'] as AgentType,
        agentId: agent['_id'],
        state,
      });
    }
    debugMessage({ message: `AgentOps.deleteAgent: end`, state });
  } catch (error) {
    throw wrapFailure(
      `Error deleting ${getCurrentRealmName(state) + ' realm'} agent ${agentId}`,
      error
    );
  }
}

/**
 * Export all agents. The response can be saved to file as is. At realm level, agent types that have their own module (OAuth2 clients, trusted JWT issuers, CIMD profiles, AI agents) are not included; see `frodo.oauth2oidc`, and `readAIAgents` and the other AI agent functions for the AI agents. A realm that the deployment does not offer agents in has none to export: the result holds none.
 * @param {boolean} globalConfig true if global agent is the target of the operation, false otherwise. Default: false.
 * @returns {Promise<AgentExportInterface>} Promise resolving to an AgentExportInterface object.
 */
export async function exportAgents({
  state,
  globalConfig = false,
}: {
  state: State;
  globalConfig: boolean;
}): Promise<AgentExportInterface> {
  let indicatorId: string;
  try {
    debugMessage({ message: `AgentOps.exportAgents: start`, state });
    const exportData = createAgentExportTemplate({ state });
    // a realm that does not offer agents has none to export
    const agents = await skipWhenNotAvailable({
      run: () => readAgents({ state, globalConfig }),
      fallback: [] as AgentSkeleton[],
      caller: 'AgentOps.exportAgents',
      what: 'reading the agents',
      state,
    });
    indicatorId = createProgressIndicator({
      total: agents.length,
      message: `Exporting ${getCurrentRealmName(state) + ' realm'} agents...`,
      state,
    });
    for (const agent of agents) {
      updateProgressIndicator({
        id: indicatorId,
        message: `Exporting ${getCurrentRealmName(state) + ' realm'} agent ${agent._id}`,
        state,
      });
      exportData.agent[agent._id] = agent;
    }
    stopProgressIndicator({
      id: indicatorId,
      message: `Exported ${agents.length} ${getCurrentRealmName(state) + ' realm'} agents.`,
      state,
    });
    debugMessage({ message: `AgentOps.exportAgents: end`, state });
    return exportData;
  } catch (error) {
    stopProgressIndicator({
      id: indicatorId,
      message: `Error exporting ${getCurrentRealmName(state) + ' realm'} agents`,
      status: 'fail',
      state,
    });
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} agents`,
      error
    );
  }
}

/**
 * Export agent. The response can be saved to file as is. At realm level, agent types that have their own module (OAuth2 clients, trusted JWT issuers, CIMD profiles, AI agents) are not searched: an agent of such a type is not found; see `frodo.oauth2oidc`, and `readAIAgents` and the other AI agent functions for the AI agents.
 * @param agentId agent id/name
 * @param {boolean} globalConfig true if global agent is the target of the operation, false otherwise. Default: false.
 * @returns {Promise<AgentExportInterface>} Promise resolving to an AgentExportInterface object.
 */
export async function exportAgent({
  agentId,
  globalConfig = false,
  state,
}: {
  agentId: string;
  globalConfig: boolean;
  state: State;
}): Promise<AgentExportInterface> {
  try {
    debugMessage({ message: `AgentOps.exportAgent: start`, state });
    const exportData = createAgentExportTemplate({ state });
    const agentObject = await readAgent({ agentId, globalConfig, state });
    exportData.agent[agentId] = agentObject;
    debugMessage({ message: `AgentOps.exportAgent: end`, state });
    return exportData;
  } catch (error) {
    throw wrapFailure(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} agent ${agentId}`,
      error
    );
  }
}

/**
 * Import agents. The import data is usually read from an agent export file.
 * Every agent is tried: an agent that cannot be imported does not stop the others. An agent type that answers HTTP 501 is a failed agent like any other.
 * @param {AgentExportInterface} importData agent import data.
 * @param {boolean} globalConfig true if global agent is the target of the operation, false otherwise. Default: false.
 * @param {ResultCallback<AgentSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every agent is passed to it as it happens (a failed agent as an error that names the agent and its type) and a failed agent does not throw. Without it, the failures are collected and thrown as one error after every agent was tried.
 * @returns {Promise<AgentSkeleton[]>} The agents that were imported.
 */
export async function importAgents({
  importData,
  globalConfig = false,
  resultCallback,
  state,
}: {
  importData: AgentExportInterface;
  globalConfig: boolean;
  resultCallback?: ResultCallback<AgentSkeleton>;
  state: State;
}): Promise<AgentSkeleton[]> {
  const response: AgentSkeleton[] = [];
  const errors: FrodoError[] = [];
  try {
    debugMessage({ message: `AgentOps.importAgents: start`, state });
    for (const agentId of Object.keys(importData.agent)) {
      let agentType: AgentType;
      let agent: AgentSkeleton;
      let failure: FrodoError;
      try {
        agentType = importData.agent[agentId]._type._id as AgentType;
        debugMessage({
          message: `AgentOps.importAgents: ${agentId} [${agentType}]`,
          state,
        });
        if (
          agentType === 'SoapSTSAgent' &&
          state.getDeploymentType() !== Constants.CLASSIC_DEPLOYMENT_TYPE_KEY
        ) {
          throw new FrodoError(
            `Can't import Soap STS agents for '${state.getDeploymentType()}' deployment type.`
          );
        }
        agent = await _putAgentByTypeAndId({
          agentType,
          agentId,
          agentData: importData.agent[agentId],
          globalConfig,
          state,
        });
      } catch (error) {
        failure = new FrodoError(
          `Error importing ${getCurrentRealmName(state) + ' realm'} agent ${agentId} of type ${agentType}`,
          error
        );
      }
      if (!failure) response.push(agent);
      _reportAgentImport({ agent, failure, errors, resultCallback });
    }
    if (errors.length > 0) {
      throw new FrodoError(
        `Error importing ${getCurrentRealmName(state) + ' realm'} agents`,
        errors
      );
    }
    debugMessage({ message: `AgentOps.importAgents: end`, state });
    return response;
  } catch (error) {
    // just re-throw previously caught errors
    if (errors.length > 0) {
      throw error;
    }
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} agents`,
      error
    );
  }
}

/**
 * Import agent. The import data is usually read from an agent export file.
 * @param {string} agentId agent id/name
 * @param {AgentExportInterface} importData agent import data.
 * @param {boolean} globalConfig true if global agent is the target of the operation, false otherwise. Default: false.
 * @returns {Promise<AgentSkeleton>} Promise resolving to an agent object.
 */
export async function importAgent({
  agentId,
  importData,
  globalConfig = false,
  state,
}: {
  agentId: string;
  importData: AgentExportInterface;
  globalConfig: boolean;
  state: State;
}): Promise<AgentSkeleton> {
  try {
    debugMessage({ message: `AgentOps.importAgent: start`, state });
    const agentType = importData.agent[agentId]?._type._id as AgentType;
    if (
      agentType === 'SoapSTSAgent' &&
      state.getDeploymentType() !== Constants.CLASSIC_DEPLOYMENT_TYPE_KEY
    ) {
      throw new FrodoError(
        `Can't import Soap STS agents for '${state.getDeploymentType()}' deployment type.`
      );
    }
    const agentData =
      agentType === 'AIAgent'
        ? sanitizeAIAgentPayload(importData.agent[agentId])
        : importData.agent[agentId];
    const result = await _putAgentByTypeAndId({
      agentType,
      agentId,
      agentData,
      globalConfig,
      state,
    });
    debugMessage({ message: `AgentOps.importAgent: end`, state });
    return result;
  } catch (error) {
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} agent ${agentId}`,
      error
    );
  }
}

/**
 * Get agent by type and id
 * @param {AgentType} agentType agent type
 * @param {string} agentId agent id/name
 * @returns {Promise<AgentSkeleton>} a promise that resolves to an agent object
 */
export async function readAgentByTypeAndId({
  agentType,
  agentId,
  state,
}: {
  agentType: AgentType;
  agentId: string;
  state: State;
}): Promise<AgentSkeleton> {
  try {
    debugMessage({ message: `AgentOps.readAgentByTypeAndId: start`, state });
    const result = await _getAgentByTypeAndId({
      agentType,
      agentId,
      globalConfig: false,
      state,
    });
    debugMessage({ message: `AgentOps.readAgentByTypeAndId: start`, state });
    return result;
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} agent ${agentId} of type ${agentType}`,
      error
    );
  }
}

/**
 * Get identity gateway agents
 * @returns {: Promise<AgentSkeleton[]>} a promise that resolves to an array of IdentityGatewayAgent objects
 */
export async function readIdentityGatewayAgents({
  state,
}: {
  state: State;
}): Promise<AgentSkeleton[]> {
  try {
    debugMessage({
      message: `AgentOps.readIdentityGatewayAgents: start`,
      state,
    });
    const { result } = await _getAgentsByType({
      agentType: 'IdentityGatewayAgent',
      state,
    });
    debugMessage({ message: `AgentOps.readIdentityGatewayAgents: end`, state });
    return result;
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} identity gateway agents`,
      error
    );
  }
}

/**
 * Get identity gateway agent
 * @param {string} gatewayId gateway id
 * @returns {Promise<AgentSkeleton>} a promise that resolves to an object containing an IdentityGatewayAgent object
 */
export async function readIdentityGatewayAgent({
  gatewayId,
  state,
}: {
  gatewayId: string;
  state: State;
}): Promise<AgentSkeleton> {
  try {
    debugMessage({
      message: `AgentOps.readIdentityGatewayAgent: start`,
      state,
    });
    const result = await readAgentByTypeAndId({
      agentType: 'IdentityGatewayAgent',
      agentId: gatewayId,
      state,
    });
    debugMessage({ message: `AgentOps.readIdentityGatewayAgent: end`, state });
    return result;
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} identity gateway agent ${gatewayId}`,
      error
    );
  }
}

/**
 * Create identity gateway agent
 * @param {string} gatewayId gateway id
 * @param {AgentSkeleton} gatewayData IdentityGatewayAgent object
 * @returns {Promise<AgentSkeleton>} a promise that resolves to an object containing an IdentityGatewayAgent object
 */
export async function createIdentityGatewayAgent({
  gatewayId,
  gatewayData,
  state,
}: {
  gatewayId: string;
  gatewayData: AgentSkeleton;
  state: State;
}): Promise<AgentSkeleton> {
  debugMessage({
    message: `AgentOps.createIdentityGatewayAgent: start`,
    state,
  });
  try {
    await readIdentityGatewayAgent({ gatewayId, state });
  } catch (error) {
    if (!isNotFoundError(error)) {
      throw new FrodoError(
        `Error checking if ${getCurrentRealmName(state) + ' realm'} identity gateway agent ${gatewayId} already exists`,
        error
      );
    }
    try {
      const result = await _putAgentByTypeAndId({
        agentType: 'IdentityGatewayAgent',
        agentId: gatewayId,
        agentData: gatewayData,
        globalConfig: false,
        state,
      });
      debugMessage({
        message: `AgentOps.createIdentityGatewayAgent: end`,
        state,
      });
      return result;
    } catch (error) {
      throw new FrodoError(
        `Error creating ${getCurrentRealmName(state) + ' realm'} identity gateway agent ${gatewayId}`,
        error
      );
    }
  }
  throw new FrodoError(
    `${getCurrentRealmName(state) + ' realm'} identity gateway agent ${gatewayId} already exists!`
  );
}

/**
 * Update or create identity gateway agent
 * @param {string} gatewayId gateway id
 * @param {AgentSkeleton} gatewayData IdentityGatewayAgent object
 * @returns {Promise<AgentSkeleton>} a promise that resolves to an object containing an IdentityGatewayAgent object
 */
export async function updateIdentityGatewayAgent({
  gatewayId,
  gatewayData,
  state,
}: {
  gatewayId: string;
  gatewayData: AgentSkeleton;
  state: State;
}): Promise<AgentSkeleton> {
  try {
    debugMessage({
      message: `AgentOps.updateIdentityGatewayAgent: start`,
      state,
    });
    const result = await _putAgentByTypeAndId({
      agentType: 'IdentityGatewayAgent',
      agentId: gatewayId,
      agentData: gatewayData,
      globalConfig: false,
      state,
    });
    debugMessage({
      message: `AgentOps.updateIdentityGatewayAgent: end`,
      state,
    });
    return result;
  } catch (error) {
    throw new FrodoError(
      `Error updating ${getCurrentRealmName(state) + ' realm'} identity gateway agent ${gatewayId}`,
      error
    );
  }
}

/**
 * Delete all identity gateway agents
 * @param {object} params structured and named parameters
 * @param {ResultCallback<AgentSkeleton>} params.resultCallback Optional callback to process individual results. When given, the outcome of every delete is passed to it as it happens (a failed delete as an error that names the agent) and a failed delete does not throw. Without it, the failures are collected and thrown as one error after every agent was tried.
 * @param {State} params.state state object
 * @throws {FrodoError} If the agents cannot be read (always), or if one or more agents cannot be deleted and there is no result callback.
 */
export async function deleteIdentityGatewayAgents({
  resultCallback,
  state,
}: {
  resultCallback?: ResultCallback<AgentSkeleton>;
  state: State;
}) {
  let errors: FrodoError[] = [];
  try {
    debugMessage({
      message: `AgentOps.deleteIdentityGatewayAgents: start`,
      state,
    });
    const agents = await readIdentityGatewayAgents({ state });
    errors = await _deleteEachAgent({
      agents,
      debugName: 'deleteIdentityGatewayAgent',
      deleteOne: (agent) =>
        _deleteAgentByTypeAndId({
          agentType: agent['_type']['_id'] as AgentType,
          agentId: agent['_id'],
          state,
        }),
      errorMessage: (agent) =>
        `Error deleting ${getCurrentRealmName(state) + ' realm'} agent ${agent['_id']} of type ${agent['_type']['_id']}`,
      resultCallback,
      state,
    });
    if (errors.length > 0) {
      throw new FrodoError(`Error deleting identity gateway agents`, errors);
    }
    debugMessage({
      message: `AgentOps.deleteIdentityGatewayAgents: end`,
      state,
    });
  } catch (error) {
    // just re-throw previously caught errors
    if (errors.length > 0) {
      throw error;
    }
    throw new FrodoError(`Error deleting identity gateway agents`, error);
  }
}

/**
 * Delete identity gateway agent. Only an agent whose id is the given id is deleted.
 * @param agentId agent id/name
 * @throws {FrodoError} If no agent has the id, if more than one has, or if the agent cannot be deleted.
 */
export async function deleteIdentityGatewayAgent({
  agentId,
  state,
}: {
  agentId: string;
  state: State;
}): Promise<void> {
  return _deleteTypedAgent({
    agentType: 'IdentityGatewayAgent',
    agentLabel: 'identity gateway agent',
    debugName: 'deleteIdentityGatewayAgent',
    agentId,
    state,
  });
}

/**
 * Export all identity gateway agents. The response can be saved to file as is.
 * @returns {Promise<AgentExportInterface>} Promise resolving to an AgentExportInterface object.
 */
export async function exportIdentityGatewayAgents({
  state,
}: {
  state: State;
}): Promise<AgentExportInterface> {
  let indicatorId: string;
  try {
    debugMessage({
      message: `AgentOps.exportIdentityGatewayAgents: start`,
      state,
    });
    const exportData = createAgentExportTemplate({ state });
    const agents = await readIdentityGatewayAgents({ state });
    indicatorId = createProgressIndicator({
      total: agents.length,
      message: `Exporting ${getCurrentRealmName(state) + ' realm'} identity gateway agents...`,
      state,
    });
    for (const agent of agents) {
      updateProgressIndicator({
        id: indicatorId,
        message: `Exporting ${getCurrentRealmName(state) + ' realm'} identity gateway agent ${agent._id}`,
        state,
      });
      exportData.agent[agent._id] = agent;
    }
    stopProgressIndicator({
      id: indicatorId,
      message: `Exported ${agents.length} ${getCurrentRealmName(state) + ' realm'} identity gateway agents.`,
      state,
    });
    debugMessage({
      message: `AgentOps.exportIdentityGatewayAgents: end`,
      state,
    });
    return exportData;
  } catch (error) {
    stopProgressIndicator({
      id: indicatorId,
      message: `Error exporting ${getCurrentRealmName(state) + ' realm'} identity gateway agents`,
      status: 'fail',
      state,
    });
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} identity gateway agents`,
      error
    );
  }
}

/**
 * Export identity gateway agent. The response can be saved to file as is.
 * @param agentId agent id/name
 * @returns {Promise<AgentExportInterface>} Promise resolving to an AgentExportInterface object.
 */
export async function exportIdentityGatewayAgent({
  agentId,
  state,
}: {
  agentId: string;
  state: State;
}): Promise<AgentExportInterface> {
  try {
    debugMessage({
      message: `AgentOps.exportIdentityGatewayAgent: start`,
      state,
    });
    const exportData = createAgentExportTemplate({ state });
    const agentObject = await readIdentityGatewayAgent({
      gatewayId: agentId,
      state,
    });
    exportData.agent[agentId] = agentObject;
    debugMessage({
      message: `AgentOps.exportIdentityGatewayAgent: end`,
      state,
    });
    return exportData;
  } catch (error) {
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} identity gateway agent ${agentId}`,
      error
    );
  }
}

/**
 * Import identity gateway agents. The import data is usually read from an agent export file.
 * Every agent is tried: an agent that cannot be imported does not stop the others.
 * @param {AgentExportInterface} importData agent import data.
 * @param {ResultCallback<AgentSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every agent is passed to it as it happens (a failed agent as an error that names the agent and its type) and a failed agent does not throw. Without it, the failures are collected and thrown as one error after every agent was tried.
 */
export async function importIdentityGatewayAgents({
  importData,
  resultCallback,
  state,
}: {
  importData: AgentExportInterface;
  resultCallback?: ResultCallback<AgentSkeleton>;
  state: State;
}): Promise<void> {
  const errors: FrodoError[] = [];
  try {
    debugMessage({
      message: `AgentOps.importIdentityGatewayAgents: start`,
      state,
    });
    for (const agentId of Object.keys(importData.agent)) {
      let agentType: AgentType;
      let agent: AgentSkeleton;
      let failure: FrodoError;
      try {
        agentType = importData.agent[agentId]._type._id as AgentType;
        if (agentType !== 'IdentityGatewayAgent')
          throw new FrodoError(
            `Wrong agent type! Expected 'IdentityGatewayAgent' but got '${agentType}'.`
          );
        agent = await _putAgentByTypeAndId({
          agentType,
          agentId,
          agentData: importData.agent[agentId],
          globalConfig: false,
          state,
        });
      } catch (error) {
        failure = new FrodoError(
          `Error importing ${getCurrentRealmName(state) + ' realm'} agent ${agentId} of type ${agentType}`,
          error
        );
      }
      _reportAgentImport({ agent, failure, errors, resultCallback });
    }
    if (errors.length > 0) {
      throw new FrodoError(
        `Error importing ${getCurrentRealmName(state) + ' realm'} identity gateway agents`,
        errors
      );
    }
    debugMessage({
      message: `AgentOps.importIdentityGatewayAgents: end`,
      state,
    });
  } catch (error) {
    // just re-throw previously caught errors
    if (errors.length > 0) {
      throw error;
    }
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} identity gateway agents`,
      error
    );
  }
}

/**
 * Import identity gateway agent. The import data is usually read from an agent export file.
 * @param {string} agentId agent id/name
 * @param {AgentExportInterface} importData agent import data.
 * @returns {Promise<AgentSkeleton>} Promise resolving to an agent object.
 */
export async function importIdentityGatewayAgent({
  agentId,
  importData,
  state,
}: {
  agentId: string;
  importData: AgentExportInterface;
  state: State;
}): Promise<AgentSkeleton> {
  try {
    debugMessage({
      message: `AgentOps.importIdentityGatewayAgent: start`,
      state,
    });
    const agentType = importData.agent[agentId]?._type._id as AgentType;
    if (agentType !== 'IdentityGatewayAgent')
      throw new FrodoError(
        `Wrong agent type! Expected 'IdentityGatewayAgent' but got '${agentType}'.`
      );
    const result = await _putAgentByTypeAndId({
      agentType,
      agentId,
      agentData: importData.agent[agentId],
      globalConfig: false,
      state,
    });
    debugMessage({
      message: `AgentOps.importIdentityGatewayAgent: end`,
      state,
    });
    return result;
  } catch (error) {
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} identity gateway agent ${agentId}`,
      error
    );
  }
}

/**
 * Get java agents
 * @returns {Promise<AgentSkeleton[]>} a promise that resolves to an array of J2EEAgent objects
 */
export async function readJavaAgents({
  state,
}: {
  state: State;
}): Promise<AgentSkeleton[]> {
  try {
    debugMessage({ message: `AgentOps.readJavaAgents: start`, state });
    const { result } = await _getAgentsByType({
      agentType: 'J2EEAgent',
      state,
    });
    debugMessage({ message: `AgentOps.readJavaAgents: end`, state });
    return result;
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} java agents`,
      error
    );
  }
}

/**
 * Get java agent
 * @param {string} agentId java agent id
 * @returns {Promise} a promise that resolves to an object containing an J2EEAgent object
 */
export async function readJavaAgent({
  agentId,
  state,
}: {
  agentId: string;
  state: State;
}): Promise<AgentSkeleton> {
  try {
    debugMessage({ message: `AgentOps.readJavaAgent: start`, state });
    const result = await readAgentByTypeAndId({
      agentType: 'J2EEAgent',
      agentId,
      state,
    });
    debugMessage({ message: `AgentOps.readJavaAgent: end`, state });
    return result;
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} java agent ${agentId}`,
      error
    );
  }
}

/**
 * Create java agent
 * @param {string} agentId java agent id
 * @param {Object} agentData java agent object
 * @returns {Promise} a promise that resolves to an object containing an java agent object
 */
export async function createJavaAgent({
  agentId,
  agentData,
  state,
}: {
  agentId: string;
  agentData: AgentSkeleton;
  state: State;
}): Promise<AgentSkeleton> {
  debugMessage({ message: `AgentOps.createJavaAgent: start`, state });
  try {
    await readJavaAgent({ agentId, state });
  } catch (error) {
    if (!isNotFoundError(error)) {
      throw new FrodoError(
        `Error checking if ${getCurrentRealmName(state) + ' realm'} java agent ${agentId} already exists`,
        error
      );
    }
    try {
      const result = await _putAgentByTypeAndId({
        agentType: 'J2EEAgent',
        agentId,
        agentData,
        globalConfig: false,
        state,
      });
      debugMessage({
        message: `AgentOps.createJavaAgent: end`,
        state,
      });
      return result;
    } catch (error) {
      throw new FrodoError(
        `Error creating ${getCurrentRealmName(state) + ' realm'} java agent ${agentId}`,
        error
      );
    }
  }
  throw new FrodoError(
    `${getCurrentRealmName(state) + ' realm'} java agent ${agentId} already exists!`
  );
}

/**
 * Update or create java agent
 * @param {string} agentId java agent id
 * @param {Object} agentData java agent object
 * @returns {Promise} a promise that resolves to an object containing an java agent object
 */
export async function updateJavaAgent({
  agentId,
  agentData,
  state,
}: {
  agentId: string;
  agentData: AgentSkeleton;
  state: State;
}): Promise<AgentSkeleton> {
  try {
    debugMessage({ message: `AgentOps.updateJavaAgent: start`, state });
    const result = await _putAgentByTypeAndId({
      agentType: 'J2EEAgent',
      agentId,
      agentData,
      globalConfig: false,
      state,
    });
    debugMessage({ message: `AgentOps.updateJavaAgent: end`, state });
    return result;
  } catch (error) {
    throw new FrodoError(
      `Error updating ${getCurrentRealmName(state) + ' realm'} java agent ${agentId}`,
      error
    );
  }
}

/**
 * Delete all java agents
 * @param {object} params structured and named parameters
 * @param {ResultCallback<AgentSkeleton>} params.resultCallback Optional callback to process individual results. When given, the outcome of every delete is passed to it as it happens (a failed delete as an error that names the agent) and a failed delete does not throw. Without it, the failures are collected and thrown as one error after every agent was tried.
 * @param {State} params.state state object
 * @throws {FrodoError} If the agents cannot be read (always), or if one or more agents cannot be deleted and there is no result callback.
 */
export async function deleteJavaAgents({
  resultCallback,
  state,
}: {
  resultCallback?: ResultCallback<AgentSkeleton>;
  state: State;
}) {
  let errors: FrodoError[] = [];
  try {
    debugMessage({ message: `AgentOps.deleteJavaAgents: start`, state });
    const agents = await readJavaAgents({ state });
    errors = await _deleteEachAgent({
      agents,
      debugName: 'deleteJavaAgent',
      deleteOne: (agent) =>
        _deleteAgentByTypeAndId({
          agentType: agent['_type']['_id'] as AgentType,
          agentId: agent['_id'],
          state,
        }),
      errorMessage: (agent) =>
        `Error deleting ${getCurrentRealmName(state) + ' realm'} agent ${agent['_id']} of type ${agent['_type']['_id']}`,
      resultCallback,
      state,
    });
    if (errors.length > 0) {
      throw new FrodoError(
        `Error deleting ${getCurrentRealmName(state) + ' realm'} java agents`,
        errors
      );
    }
    debugMessage({ message: `AgentOps.deleteJavaAgents: end`, state });
  } catch (error) {
    // just re-throw previously caught errors
    if (errors.length > 0) {
      throw error;
    }
    throw new FrodoError(
      `Error deleting ${getCurrentRealmName(state) + ' realm'} java agents`,
      error
    );
  }
}

/**
 * Delete java agent. Only an agent whose id is the given id is deleted.
 * @param agentId agent id/name
 * @throws {FrodoError} If no agent has the id, if more than one has, or if the agent cannot be deleted.
 */
export async function deleteJavaAgent({
  agentId,
  state,
}: {
  agentId: string;
  state: State;
}): Promise<void> {
  return _deleteTypedAgent({
    agentType: 'J2EEAgent',
    agentLabel: 'java agent',
    debugName: 'deleteJavaAgent',
    agentId,
    state,
  });
}

/**
 * Export all java agents. The response can be saved to file as is.
 * @returns {Promise<AgentExportInterface>} Promise resolving to an AgentExportInterface object.
 */
export async function exportJavaAgents({
  state,
}: {
  state: State;
}): Promise<AgentExportInterface> {
  let indicatorId: string;
  try {
    debugMessage({ message: `AgentOps.exportJavaAgents: start`, state });
    const exportData = createAgentExportTemplate({ state });
    const agents = await readJavaAgents({ state });
    indicatorId = createProgressIndicator({
      total: agents.length,
      message: `Exporting ${getCurrentRealmName(state) + ' realm'} Java agents...`,
      state,
    });
    for (const agent of agents) {
      updateProgressIndicator({
        id: indicatorId,
        message: `Exporting ${getCurrentRealmName(state) + ' realm'} Java agent ${agent._id}`,
        state,
      });
      exportData.agent[agent._id] = agent;
    }
    stopProgressIndicator({
      id: indicatorId,
      message: `Exported ${agents.length} ${getCurrentRealmName(state) + ' realm'} Java agents.`,
      state,
    });
    debugMessage({ message: `AgentOps.exportJavaAgents: end`, state });
    return exportData;
  } catch (error) {
    stopProgressIndicator({
      id: indicatorId,
      message: `Error exporting ${getCurrentRealmName(state) + ' realm'} java agents`,
      status: 'fail',
      state,
    });
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} java agents`,
      error
    );
  }
}

/**
 * Export java agent. The response can be saved to file as is.
 * @param agentId agent id/name
 * @returns {Promise<AgentExportInterface>} Promise resolving to an AgentExportInterface object.
 */
export async function exportJavaAgent({
  agentId,
  state,
}: {
  agentId: string;
  state: State;
}): Promise<AgentExportInterface> {
  try {
    debugMessage({ message: `AgentOps.exportJavaAgent: start`, state });
    const exportData = createAgentExportTemplate({ state });
    const agentObject = await readJavaAgent({ agentId, state });
    exportData.agent[agentId] = agentObject;
    debugMessage({ message: `AgentOps.exportJavaAgent: end`, state });
    return exportData;
  } catch (error) {
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} java agent ${agentId}`,
      error
    );
  }
}

/**
 * Import java agents. The import data is usually read from an agent export file.
 * Every agent is tried: an agent that cannot be imported does not stop the others.
 * @param {AgentExportInterface} importData agent import data.
 * @param {ResultCallback<AgentSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every agent is passed to it as it happens (a failed agent as an error that names the agent and its type) and a failed agent does not throw. Without it, the failures are collected and thrown as one error after every agent was tried.
 */
export async function importJavaAgents({
  importData,
  resultCallback,
  state,
}: {
  importData: AgentExportInterface;
  resultCallback?: ResultCallback<AgentSkeleton>;
  state: State;
}): Promise<void> {
  const errors: FrodoError[] = [];
  try {
    debugMessage({
      message: `AgentOps.importJavaAgents: start`,
      state,
    });
    for (const agentId of Object.keys(importData.agent)) {
      let agentType: AgentType;
      let agent: AgentSkeleton;
      let failure: FrodoError;
      try {
        agentType = importData.agent[agentId]._type._id as AgentType;
        if (agentType !== 'J2EEAgent')
          throw new FrodoError(
            `Wrong agent type! Expected 'J2EEAgent' but got '${agentType}'.`
          );
        agent = await _putAgentByTypeAndId({
          agentType,
          agentId,
          agentData: importData.agent[agentId],
          globalConfig: false,
          state,
        });
      } catch (error) {
        failure = new FrodoError(
          `Error importing ${getCurrentRealmName(state) + ' realm'} agent ${agentId} of type ${agentType}`,
          error
        );
      }
      _reportAgentImport({ agent, failure, errors, resultCallback });
    }
    if (errors.length > 0) {
      throw new FrodoError(
        `Error importing ${getCurrentRealmName(state) + ' realm'} java agents`,
        errors
      );
    }
    debugMessage({
      message: `AgentOps.importJavaAgents: end`,
      state,
    });
  } catch (error) {
    // just re-throw previously caught errors
    if (errors.length > 0) {
      throw error;
    }
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} java agents`,
      error
    );
  }
}

/**
 * Import java agent. The import data is usually read from an agent export file.
 * @param {string} agentId agent id/name
 * @param {AgentExportInterface} importData agent import data.
 * @returns {Promise<AgentSkeleton>} Promise resolving to an agent object.
 */
export async function importJavaAgent({
  agentId,
  importData,
  state,
}: {
  agentId: string;
  importData: AgentExportInterface;
  state: State;
}): Promise<AgentSkeleton> {
  try {
    debugMessage({ message: `AgentOps.importJavaAgent: start`, state });
    const agentType = importData.agent[agentId]?._type._id as AgentType;
    if (agentType !== 'J2EEAgent')
      throw new FrodoError(
        `Wrong agent type! Expected 'J2EEAgent' but got '${agentType}'.`
      );
    const result = await _putAgentByTypeAndId({
      agentType,
      agentId,
      agentData: importData.agent[agentId],
      globalConfig: false,
      state,
    });
    debugMessage({ message: `AgentOps.importJavaAgent: end`, state });
    return result;
  } catch (error) {
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} java agent ${agentId}`,
      error
    );
  }
}

/**
 * Get web agents
 * @returns {Promise} a promise that resolves to an array of WebAgent objects
 */
export async function readWebAgents({ state }: { state: State }) {
  try {
    debugMessage({ message: `AgentOps.readWebAgents: start`, state });
    const { result } = await _getAgentsByType({
      agentType: 'WebAgent',
      state,
    });
    debugMessage({ message: `AgentOps.readWebAgents: end`, state });
    return result;
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} web agents`,
      error
    );
  }
}

/**
 * Get web agent
 * @param {string} agentId web agent id
 * @returns {Promise} a promise that resolves to an object containing an WebAgent object
 */
export async function readWebAgent({
  agentId,
  state,
}: {
  agentId: string;
  state: State;
}) {
  try {
    debugMessage({ message: `AgentOps.readWebAgent: start`, state });
    const result = await readAgentByTypeAndId({
      agentType: 'WebAgent',
      agentId,
      state,
    });
    debugMessage({ message: `AgentOps.readWebAgent: end`, state });
    return result;
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} web agent ${agentId}`,
      error
    );
  }
}

/**
 * Create web agent
 * @param {string} agentId java agent id
 * @param {Object} agentData java agent object
 * @returns {Promise} a promise that resolves to an object containing an java agent object
 */
export async function createWebAgent({
  agentId,
  agentData,
  state,
}: {
  agentId: string;
  agentData: AgentSkeleton;
  state: State;
}): Promise<AgentSkeleton> {
  debugMessage({ message: `AgentOps.createWebAgent: start`, state });
  try {
    await readWebAgent({ agentId, state });
  } catch (error) {
    if (!isNotFoundError(error)) {
      throw new FrodoError(
        `Error checking if ${getCurrentRealmName(state) + ' realm'} web agent ${agentId} already exists`,
        error
      );
    }
    try {
      const result = await _putAgentByTypeAndId({
        agentType: 'WebAgent',
        agentId,
        agentData,
        globalConfig: false,
        state,
      });
      debugMessage({
        message: `AgentOps.createWebAgent: end`,
        state,
      });
      return result;
    } catch (error) {
      throw new FrodoError(
        `Error creating ${getCurrentRealmName(state) + ' realm'} web agent ${agentId}`,
        error
      );
    }
  }
  throw new FrodoError(
    `${getCurrentRealmName(state) + ' realm'} web agent ${agentId} already exists!`
  );
}

/**
 * Update or create web agent
 * @param {string} agentId web agent id
 * @param {Object} agentData WebAgent object
 * @returns {Promise} a promise that resolves to an object containing an WebAgent object
 */
export async function updateWebAgent({
  agentId,
  agentData,
  state,
}: {
  agentId: string;
  agentData: AgentSkeleton;
  state: State;
}) {
  try {
    debugMessage({ message: `AgentOps.updateWebAgent: start`, state });
    const result = await _putAgentByTypeAndId({
      agentType: 'WebAgent',
      agentId,
      agentData,
      globalConfig: false,
      state,
    });
    debugMessage({ message: `AgentOps.updateWebAgent: end`, state });
    return result;
  } catch (error) {
    throw new FrodoError(
      `Error updating ${getCurrentRealmName(state) + ' realm'} web agent ${agentId}`,
      error
    );
  }
}

/**
 * Delete all web agents
 * @param {object} params structured and named parameters
 * @param {ResultCallback<AgentSkeleton>} params.resultCallback Optional callback to process individual results. When given, the outcome of every delete is passed to it as it happens (a failed delete as an error that names the agent) and a failed delete does not throw. Without it, the failures are collected and thrown as one error after every agent was tried.
 * @param {State} params.state state object
 * @throws {FrodoError} If the agents cannot be read (always), or if one or more agents cannot be deleted and there is no result callback.
 */
export async function deleteWebAgents({
  resultCallback,
  state,
}: {
  resultCallback?: ResultCallback<AgentSkeleton>;
  state: State;
}) {
  let errors: FrodoError[] = [];
  try {
    debugMessage({ message: `AgentOps.deleteWebAgents: start`, state });
    const agents = await readWebAgents({ state });
    errors = await _deleteEachAgent({
      agents,
      debugName: 'deleteWebAgent',
      deleteOne: (agent) =>
        _deleteAgentByTypeAndId({
          agentType: agent['_type']['_id'] as AgentType,
          agentId: agent['_id'],
          state,
        }),
      errorMessage: (agent) =>
        `Error deleting ${getCurrentRealmName(state) + ' realm'} agent ${agent['_id']} of type ${agent['_type']['_id']}`,
      resultCallback,
      state,
    });
    if (errors.length > 0) {
      throw new FrodoError(
        `Error deleting ${getCurrentRealmName(state) + ' realm'} web agents`,
        errors
      );
    }
    debugMessage({ message: `AgentOps.deleteWebAgents: end`, state });
  } catch (error) {
    // just re-throw previously caught errors
    if (errors.length > 0) {
      throw error;
    }
    throw new FrodoError(
      `Error deleting ${getCurrentRealmName(state) + ' realm'} web agents`,
      error
    );
  }
}

/**
 * Delete web agent. Only an agent whose id is the given id is deleted.
 * @param agentId agent id/name
 * @throws {FrodoError} If no agent has the id, if more than one has, or if the agent cannot be deleted.
 */
export async function deleteWebAgent({
  agentId,
  state,
}: {
  agentId: string;
  state: State;
}): Promise<void> {
  return _deleteTypedAgent({
    agentType: 'WebAgent',
    agentLabel: 'web agent',
    debugName: 'deleteWebAgent',
    agentId,
    state,
  });
}

/**
 * Export all web agents. The response can be saved to file as is.
 * @returns {Promise<AgentExportInterface>} Promise resolving to an AgentExportInterface object.
 */
export async function exportWebAgents({
  state,
}: {
  state: State;
}): Promise<AgentExportInterface> {
  let indicatorId: string;
  try {
    debugMessage({ message: `AgentOps.exportWebAgents: start`, state });
    const exportData = createAgentExportTemplate({ state });
    const agents = await readWebAgents({ state });
    indicatorId = createProgressIndicator({
      total: agents.length,
      message: `Exporting ${getCurrentRealmName(state) + ' realm'} web agents...`,
      state,
    });
    for (const agent of agents) {
      updateProgressIndicator({
        id: indicatorId,
        message: `Exporting ${getCurrentRealmName(state) + ' realm'} web agent ${agent._id}`,
        state,
      });
      exportData.agent[agent._id] = agent;
    }
    stopProgressIndicator({
      id: indicatorId,
      message: `Exported ${agents.length} ${getCurrentRealmName(state) + ' realm'} web agents.`,
      state,
    });
    debugMessage({ message: `AgentOps.exportWebAgents: end`, state });
    return exportData;
  } catch (error) {
    stopProgressIndicator({
      id: indicatorId,
      message: `Error exporting ${getCurrentRealmName(state) + ' realm'} web agents`,
      status: 'fail',
      state,
    });
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} web agents`,
      error
    );
  }
}

/**
 * Export web agent. The response can be saved to file as is.
 * @param agentId agent id/name
 * @returns {Promise<AgentExportInterface>} Promise resolving to an AgentExportInterface object.
 */
export async function exportWebAgent({
  agentId,
  state,
}: {
  agentId: string;
  state: State;
}): Promise<AgentExportInterface> {
  try {
    debugMessage({ message: `AgentOps.exportWebAgent: start`, state });
    const exportData = createAgentExportTemplate({ state });
    const agentObject = await readWebAgent({ agentId, state });
    exportData.agent[agentId] = agentObject;
    debugMessage({ message: `AgentOps.exportWebAgent: end`, state });
    return exportData;
  } catch (error) {
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} web agent ${agentId}`,
      error
    );
  }
}

/**
 * Import web agents. The import data is usually read from an agent export file.
 * Every agent is tried: an agent that cannot be imported does not stop the others.
 * @param {AgentExportInterface} importData agent import data.
 * @param {ResultCallback<AgentSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every agent is passed to it as it happens (a failed agent as an error that names the agent and its type) and a failed agent does not throw. Without it, the failures are collected and thrown as one error after every agent was tried.
 */
export async function importWebAgents({
  importData,
  resultCallback,
  state,
}: {
  importData: AgentExportInterface;
  resultCallback?: ResultCallback<AgentSkeleton>;
  state: State;
}): Promise<void> {
  const errors: FrodoError[] = [];
  try {
    debugMessage({
      message: `AgentOps.importWebAgents: start`,
      state,
    });
    for (const agentId of Object.keys(importData.agent)) {
      let agentType: AgentType;
      let agent: AgentSkeleton;
      let failure: FrodoError;
      try {
        agentType = importData.agent[agentId]._type._id as AgentType;
        if (agentType !== 'WebAgent')
          throw new FrodoError(
            `Wrong agent type! Expected 'WebAgent' but got '${agentType}'.`
          );
        agent = await _putAgentByTypeAndId({
          agentType,
          agentId,
          agentData: importData.agent[agentId],
          globalConfig: false,
          state,
        });
      } catch (error) {
        failure = new FrodoError(
          `Error importing ${getCurrentRealmName(state) + ' realm'} agent ${agentId} of type ${agentType}`,
          error
        );
      }
      _reportAgentImport({ agent, failure, errors, resultCallback });
    }
    if (errors.length > 0) {
      throw new FrodoError(
        `Error importing ${getCurrentRealmName(state) + ' realm'} web agents`,
        errors
      );
    }
    debugMessage({
      message: `AgentOps.importWebAgents: end`,
      state,
    });
  } catch (error) {
    // just re-throw previously caught errors
    if (errors.length > 0) {
      throw error;
    }
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} web agents`,
      error
    );
  }
}

/**
 * Import java agent. The import data is usually read from an agent export file.
 * @param {string} agentId agent id/name
 * @param {AgentExportInterface} importData agent import data.
 * @returns {Promise<AgentSkeleton>} Promise resolving to an agent object.
 */
export async function importWebAgent({
  agentId,
  importData,
  state,
}: {
  agentId: string;
  importData: AgentExportInterface;
  state: State;
}): Promise<AgentSkeleton> {
  try {
    debugMessage({ message: `AgentOps.importWebAgent: start`, state });
    const agentType = importData.agent[agentId]?._type._id as AgentType;
    if (agentType !== 'WebAgent')
      throw new FrodoError(
        `Wrong agent type! Expected 'WebAgent' but got '${agentType}'.`
      );
    const result = await _putAgentByTypeAndId({
      agentType,
      agentId,
      agentData: importData.agent[agentId],
      globalConfig: false,
      state,
    });
    debugMessage({ message: `AgentOps.importWebAgent: end`, state });
    return result;
  } catch (error) {
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} web agent ${agentId}`,
      error
    );
  }
}

/**
 * Get AI agents. The list is read in one page, and an answer that is not a page, or a page that says it is cut (a paged results cookie, or more results remaining), is an error: a read never returns the first page of a longer list.
 * @param {object} params structured and named parameters
 * @param {boolean} [params.includeAgentIdentity=true] whether to also read agent identity and privileges and merge into result (only for cloud/ForgeOps)
 * @param {State} params.state state object
 * @returns {Promise} a promise that resolves to an array of AIAgent objects
 * @throws {FrodoError} if the agents cannot be read, the answer is not a page of AI agents or the page is cut
 */
export async function readAIAgents({
  includeAgentIdentity = true,
  state,
}: {
  includeAgentIdentity?: boolean;
  state: State;
}): Promise<AgentSkeleton[]> {
  try {
    debugMessage({ message: `AgentOps.readAIAgents: start`, state });
    const result = itemsOfPage<AgentSkeleton>(
      await _getAgentsByType({
        agentType: 'AIAgent',
        state,
      }),
      'AI agents'
    );
    if (includeAgentIdentity) {
      switch (state.getDeploymentType()) {
        case Constants.CLOUD_DEPLOYMENT_TYPE_KEY:
        case Constants.FORGEOPS_DEPLOYMENT_TYPE_KEY: {
          // also read agent identity and privileges from IDM and merge into result
          const aiAgentIdentitySchema = await readManagedObjectSchema({
            type: `${getCurrentRealmName(state)}_aiagent`,
            state,
          });
          const aiAgentIdentities = await readManagedObjects({
            type: `${getCurrentRealmName(state)}_aiagent`,
            fields: aiAgentIdentitySchema
              ? Object.keys(aiAgentIdentitySchema.properties)
              : ['*'],
            state,
          });
          const aiAgentPrivilegeSchema = await readManagedObjectSchema({
            type: `${getCurrentRealmName(state)}_aiagentprivilege`,
            state,
          });
          const aiAgentPrivileges = await queryManagedObjects({
            type: `${getCurrentRealmName(state)}_aiagentprivilege`,
            fields: aiAgentPrivilegeSchema
              ? Object.keys(aiAgentPrivilegeSchema.properties)
              : ['*'],
            state,
          });
          const aiAgentPrivilegesByAgentIdentityUid: Record<
            string,
            IdObjectSkeletonInterface[]
          > = {};
          for (const privilege of aiAgentPrivileges) {
            const agentId = privilege['agentID'] as string;
            if (agentId) {
              if (!aiAgentPrivilegesByAgentIdentityUid[agentId]) {
                aiAgentPrivilegesByAgentIdentityUid[agentId] =
                  [] as IdObjectSkeletonInterface[];
              }
              aiAgentPrivilegesByAgentIdentityUid[agentId].push(
                privilege as IdObjectSkeletonInterface
              );
            }
          }
          for (const aiAgentIdentity of aiAgentIdentities) {
            const privileges =
              aiAgentPrivilegesByAgentIdentityUid[aiAgentIdentity._id] || [];
            aiAgentIdentity._privileges = privileges;
          }
          for (const agent of result) {
            const identityUid = resolveAiAgentIdentityUid(
              agent['aiAgentIdentityUid']
            );
            if (identityUid) {
              agent['aiAgentIdentityUid'] = identityUid;
              const aiAgentIdentity = aiAgentIdentities.find(
                (i) => i._id === identityUid
              );
              if (aiAgentIdentity) {
                agent._aiAgentIdentity = aiAgentIdentity;
              }
            }
          }
          break;
        }
        case Constants.CLASSIC_DEPLOYMENT_TYPE_KEY:
        default:
          break;
      }
    }
    debugMessage({ message: `AgentOps.readAIAgents: end`, state });
    return result;
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} AI agents`,
      error
    );
  }
}

/**
 * Get AI agent
 * @param {object} params structured and named parameters
 * @param {string} params.agentId AI agent id
 * @param {boolean} [params.includeAgentIdentity=true] whether to also read agent identity and privileges and merge into result (only for cloud/ForgeOps)
 * @param {State} params.state state object
 * @returns {Promise} a promise that resolves to an object containing an AIAgent object
 */
export async function readAIAgent({
  agentId,
  includeAgentIdentity = true,
  state,
}: {
  agentId: string;
  includeAgentIdentity?: boolean;
  state: State;
}): Promise<AgentSkeleton> {
  try {
    debugMessage({ message: `AgentOps.readAIAgent: start`, state });
    const result = await readAgentByTypeAndId({
      agentType: 'AIAgent',
      agentId,
      state,
    });
    if (includeAgentIdentity) {
      switch (state.getDeploymentType()) {
        case Constants.CLOUD_DEPLOYMENT_TYPE_KEY:
        case Constants.FORGEOPS_DEPLOYMENT_TYPE_KEY: {
          // also read agent identity and privileges from IDM and merge into result
          const identityUid = resolveAiAgentIdentityUid(
            result['aiAgentIdentityUid']
          );
          if (identityUid) {
            result['aiAgentIdentityUid'] = identityUid;
            const aiAgentIdentitySchema = await readManagedObjectSchema({
              type: `${getCurrentRealmName(state)}_aiagent`,
              state,
            });
            const aiAgentPrivilegeSchema = await readManagedObjectSchema({
              type: `${getCurrentRealmName(state)}_aiagentprivilege`,
              state,
            });
            const aiAgentIdentity = await readManagedObject({
              type: `${getCurrentRealmName(state)}_aiagent`,
              id: identityUid,
              fields: aiAgentIdentitySchema
                ? Object.keys(aiAgentIdentitySchema.properties)
                : ['*'],
              state,
            });
            const aiAgentPrivileges = await queryRelatedManagedObjects({
              type: `${getCurrentRealmName(state)}_aiagent`,
              id: identityUid,
              relationship: 'privileges',
              fields: aiAgentPrivilegeSchema
                ? Object.keys(aiAgentPrivilegeSchema.properties)
                : ['*'],
              state,
            });
            aiAgentIdentity._privileges = aiAgentPrivileges;
            result._aiAgentIdentity = aiAgentIdentity;
          }
          break;
        }
        case Constants.CLASSIC_DEPLOYMENT_TYPE_KEY:
        default:
          break;
      }
    }
    debugMessage({ message: `AgentOps.readAIAgent: end`, state });
    return result;
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} AI agent ${agentId}`,
      error
    );
  }
}

/**
 * Create AI agent
 * @param {object} params structured and named parameters
 * @param {string} params.agentId AI agent id
 * @param {Object} params.agentData AI agent object
 * @param {boolean} [params.includeAgentIdentity=true] whether to also update agent identity and privileges. Agent data without an `_aiAgentIdentity` is created without an identity and without privileges.
 * @param {State} params.state state object
 * @returns {Promise<AgentSkeleton>} a promise that resolves to an object containing an AI agent object. When
 * `includeAgentIdentity` is true and the agent data carries an `_aiAgentIdentity`, the result also carries a `_provisioningStatus`
 * ({@link AIAgentProvisioningStatus}) reporting the outcome of the identity/privilege/owner
 * provisioning steps performed after the agent object itself was created. Those steps are
 * best-effort and non-fatal: a failure there is reported in `_provisioningStatus`, not thrown --
 * only a failure to create the core agent object rejects the promise.
 */
export async function createAIAgent({
  agentId,
  agentData,
  includeAgentIdentity = true,
  state,
}: {
  agentId: string;
  agentData: AgentSkeleton;
  includeAgentIdentity?: boolean;
  state: State;
}): Promise<AgentSkeleton> {
  debugMessage({ message: `AgentOps.createAIAgent: start`, state });
  try {
    await readAIAgent({ agentId, state });
    // Agent already exists. importAIAgent relies on this falling through to
    // (re)create/overwrite rather than refusing -- an existing, tested
    // upsert-style behavior this fix isn't meant to change. It's the
    // *read failing* case below (permission, network, 5xx, malformed
    // response) that must not be silently treated as "doesn't exist yet."
  } catch (error) {
    if (!isNotFoundError(error)) {
      throw error;
    }
  }

  // clone ai agent identity data, then work with a sanitized clone of agent
  // data for the rest of this function -- must not mutate the caller's own
  // agentData object by deleting _aiAgentIdentity from it directly. Agent data
  // without an identity (an export taken without it, or from a deployment that
  // does not return it) is valid: the agent is created and the identity and
  // privilege steps are skipped. cloneDeep(undefined) would throw.
  let aiAgentIdentity: IdObjectSkeletonInterface | undefined;
  if (includeAgentIdentity && agentData._aiAgentIdentity) {
    aiAgentIdentity = cloneDeep(agentData._aiAgentIdentity);
  }
  agentData = sanitizeAIAgentPayload(agentData);

  // create the ai agent first before creating the agent identity and privileges. Only this
  // step is fatal -- nothing has been persisted if it fails.
  let result: AgentSkeleton;
  try {
    result = await _putAgentByTypeAndId({
      agentType: 'AIAgent',
      agentId,
      agentData,
      globalConfig: false,
      state,
    });
  } catch (error) {
    throw new FrodoError(
      `Error creating ${getCurrentRealmName(state) + ' realm'} AI agent ${agentId}`,
      error
    );
  }

  // if includeAgentIdentity is true, create agent identity and privileges for the AI agent.
  // From here on, failures are collected into a structured status rather than thrown, since
  // the agent object itself has already been successfully created.
  if (includeAgentIdentity && aiAgentIdentity) {
    const status: AIAgentProvisioningStatus = {
      agentIdentityId: aiAgentIdentity._id,
      privileges: [],
      errors: [],
    };
    // clone privileges array and remove it from the ai agent identity before creating the ai agent identity
    const privileges = (cloneDeep(aiAgentIdentity._privileges) ??
      []) as IdObjectSkeletonInterface[];
    delete aiAgentIdentity._privileges;
    try {
      // create skeleton managed objects for privileges
      debugMessage({
        message: `AgentOps.createAIAgent: Creating privileges for AI agent identity ${aiAgentIdentity._id}`,
        state,
      });
      for (const privilege of privileges) {
        const privilegeStatus: AIAgentPrivilegeProvisioningResult = {
          privilegeId: privilege._id as string,
          outcome: 'error',
          linkedToAgent: false,
          linkedToApplication: false,
          linkedToSubjectGroups: false,
          linkedToSubjects: false,
          errors: [],
        };
        try {
          {
            // create skeleton managed object for each privilege and persist it before creating the AI agent identity itself,
            // otherwise the privileges won't be properly linked to the identity
            const privilegeSkeleton: IdObjectSkeletonInterface =
              cloneDeep(privilege);
            // The IDM policy requires /agent when creating an AI privilege.
            const privilegeSkeletonSchema = await readManagedObjectSchema({
              type: `${getCurrentRealmName(state)}_aiagentprivilege`,
              options: {
                excludeVirtual: true,
                excludeRelationships: true,
              },
              state,
            });
            for (const prop of Object.keys(privilegeSkeleton)) {
              if (!privilegeSkeletonSchema.properties[prop]) {
                delete privilegeSkeleton[prop];
              }
            }
            privilegeSkeleton.agent = {
              _ref: `managed/${getCurrentRealmName(state)}_aiagent/${aiAgentIdentity._id}`,
              _refResourceCollection: `managed/${getCurrentRealmName(state)}_aiagent`,
              _refResourceId: aiAgentIdentity._id,
            };
            try {
              await createManagedObject({
                type: `${getCurrentRealmName(state)}_aiagentprivilege`,
                id: privilegeSkeleton._id,
                moData: privilegeSkeleton,
                state,
              });
              privilegeStatus.outcome = 'created';
            } catch (createPrivilegeError) {
              if (!isAlreadyExistsError(createPrivilegeError)) {
                throw createPrivilegeError;
              }
              privilegeStatus.outcome = 'reused';
              debugMessage({
                message: `AgentOps.createAIAgent: privilege ${privilegeSkeleton._id} already exists; reusing existing object`,
                state,
              });
            }
          }

          // Link privilege to agent identity and create reverse link from agent identity to privilege
          try {
            // Link privilege to agent identity
            await replaceRelationship({
              type: `${getCurrentRealmName(state)}_aiagentprivilege`,
              id: privilege._id,
              field: 'agent',
              target: {
                type: `${getCurrentRealmName(state)}_aiagent`,
                id: aiAgentIdentity._id,
              },
              state,
            });
            privilegeStatus.linkedToAgent = true;
          } catch (error) {
            privilegeStatus.errors.push(
              new FrodoError(
                `Error linking privilege ${privilege._id} to AI agent identity ${aiAgentIdentity._id}`,
                error
              )
            );
          }

          // Link privilege to application and create reverse link from application to privilege
          if (
            privilege['resource'] &&
            privilege['resource']['_refResourceId']
          ) {
            try {
              // Link privilege to application
              await replaceRelationship({
                type: `${getCurrentRealmName(state)}_aiagentprivilege`,
                id: privilege._id,
                field: 'resource',
                target: {
                  type: `${getCurrentRealmName(state)}_application`,
                  id: privilege['resource']['_refResourceId'] as string,
                },
                state,
              });
              privilegeStatus.linkedToApplication = true;
              // create reverse link from application to privilege (best effort)
              try {
                await addRelationship({
                  type: `${getCurrentRealmName(state)}_application`,
                  id: privilege['resource']['_refResourceId'] as string,
                  field: 'aiagentprivileges',
                  target: {
                    type: `${getCurrentRealmName(state)}_aiagentprivilege`,
                    id: privilege._id,
                  },
                  state,
                });
              } catch {
                debugMessage({
                  message: `AgentOps.createAIAgent: optional reverse application link failed for privilege ${privilege._id} and application ${privilege['resource']['_refResourceId']}`,
                  state,
                });
              }
            } catch (error) {
              privilegeStatus.errors.push(
                new FrodoError(
                  `Error linking privilege ${privilege._id} to AI agent identity ${aiAgentIdentity._id}`,
                  error
                )
              );
            }
          }

          // Link privileges to subject groups and create reverse link from subject groups to privileges
          if (
            privilege['subjectGroups'] &&
            Array.isArray(privilege['subjectGroups']) &&
            privilege['subjectGroups'].length > 0
          ) {
            try {
              // Link privilege to subject groups
              const subjectGroups = privilege['subjectGroups'].map((group) => ({
                type: `${getCurrentRealmName(state)}_group`,
                id: group['_refResourceId'] as string,
              }));
              await replaceRelationship({
                type: `${getCurrentRealmName(state)}_aiagentprivilege`,
                id: privilege._id,
                field: 'subjectGroups',
                target: subjectGroups,
                state,
              });
              privilegeStatus.linkedToSubjectGroups = true;
              // create reverse link from subject groups to privilege
              for (const group of privilege['subjectGroups']) {
                try {
                  await addRelationship({
                    type: `${getCurrentRealmName(state)}_group`,
                    id: group['_refResourceId'] as string,
                    field: 'aiagentprivileges',
                    target: {
                      type: `${getCurrentRealmName(state)}_aiagentprivilege`,
                      id: privilege._id,
                    },
                    state,
                  });
                } catch {
                  debugMessage({
                    message: `AgentOps.createAIAgent: optional reverse group link failed for privilege ${privilege._id} and group ${group['_refResourceId']}`,
                    state,
                  });
                }
              }
            } catch (error) {
              privilegeStatus.errors.push(
                new FrodoError(
                  `Error linking privilege ${privilege._id} to subject groups for AI agent identity ${aiAgentIdentity._id}`,
                  error
                )
              );
            }
          }

          // Link privileges to subjects (users)
          if (
            privilege['subjects'] &&
            Array.isArray(privilege['subjects']) &&
            privilege['subjects'].length > 0
          ) {
            try {
              // Link privilege to subjects
              const subjects = privilege['subjects'].map((subject) => ({
                type: `${getCurrentRealmName(state)}_user`,
                id: subject['_refResourceId'] as string,
              }));
              await replaceRelationship({
                type: `${getCurrentRealmName(state)}_aiagentprivilege`,
                id: privilege._id,
                field: 'subjects',
                target: subjects,
                state,
              });
              privilegeStatus.linkedToSubjects = true;
            } catch (error) {
              privilegeStatus.errors.push(
                new FrodoError(
                  `Error linking privilege ${privilege._id} to user subjects for AI agent identity ${aiAgentIdentity._id}`,
                  error
                )
              );
            }
          }
        } catch (error) {
          privilegeStatus.errors.push(
            new FrodoError(
              `Error creating privilege ${privilege._id} for AI agent identity ${aiAgentIdentity._id}`,
              error
            )
          );
        }
        status.privileges.push(privilegeStatus);
      }
      debugMessage({
        message: `AgentOps.createAIAgent: Finished creating privileges for AI agent identity ${aiAgentIdentity._id}`,
        state,
      });
    } catch (error) {
      status.errors.push(
        new FrodoError(
          `Error creating AI agent identity ${aiAgentIdentity._id}`,
          error
        )
      );
    }

    // Link ai agent to owners (users)
    if (
      aiAgentIdentity['owners'] &&
      Array.isArray(aiAgentIdentity['owners']) &&
      aiAgentIdentity['owners'].length > 0
    ) {
      try {
        const owners = aiAgentIdentity['owners'].map((owner) => ({
          type: `${getCurrentRealmName(state)}_user`,
          id: owner['_refResourceId'] as string,
        }));
        await replaceRelationship({
          type: `${getCurrentRealmName(state)}_aiagent`,
          id: aiAgentIdentity._id,
          field: 'owners',
          target: owners,
          state,
        });
        status.ownersLinked = true;
      } catch (error) {
        status.errors.push(
          new FrodoError(
            `Error linking AI agent identity ${aiAgentIdentity._id} to owners for AI agent ${agentId}`,
            error
          )
        );
      }
    }

    result._provisioningStatus = status;
  }
  debugMessage({
    message: `AgentOps.createAIAgent: end`,
    state,
  });
  return result;
}

/**
 * Update or create AI agent
 * @param {object} params structured and named parameters
 * @param {string} params.agentId AI agent id
 * @param {Object} params.agentData AIAgent object
 * @param {boolean} [params.includeAgentIdentity=true] whether to also read agent identity and privileges and merge into result (only for cloud/ForgeOps)
 * @param {State} params.state state object
 * @returns {Promise} a promise that resolves to an object containing an AIAgent object
 */
export async function updateAIAgent({
  agentId,
  agentData,
  includeAgentIdentity = true,
  state,
}: {
  agentId: string;
  agentData: AgentSkeleton;
  includeAgentIdentity?: boolean;
  state: State;
}): Promise<AgentSkeleton> {
  try {
    debugMessage({
      message: `AgentOps.updateAIAgent: start [includeAgentIdentity=${includeAgentIdentity}]`,
      state,
    });
    const sanitizedAgentData = sanitizeAIAgentPayload(agentData);
    const result = await _putAgentByTypeAndId({
      agentType: 'AIAgent',
      agentId,
      agentData: sanitizedAgentData,
      globalConfig: false,
      state,
    });
    debugMessage({ message: `AgentOps.updateAIAgent: end`, state });
    return result;
  } catch (error) {
    throw new FrodoError(
      `Error updating ${getCurrentRealmName(state) + ' realm'} AI agent ${agentId}`,
      error
    );
  }
}

/**
 * Delete all AI agents
 * @param {object} params structured and named parameters
 * @param {ResultCallback<AgentSkeleton>} params.resultCallback Optional callback to process individual results. When given, the outcome of every delete is passed to it as it happens (a failed delete as an error that names the agent) and a failed delete does not throw. Without it, the failures are collected and thrown as one error after every agent was tried.
 * @param {State} params.state state object
 * @throws {FrodoError} If the agents cannot be read (always), or if one or more agents cannot be deleted and there is no result callback.
 */
export async function deleteAIAgents({
  resultCallback,
  state,
}: {
  resultCallback?: ResultCallback<AgentSkeleton>;
  state: State;
}) {
  let errors: FrodoError[] = [];
  try {
    debugMessage({
      message: `AgentOps.deleteAIAgents: start`,
      state,
    });
    const agents = await readAIAgents({ includeAgentIdentity: false, state });
    errors = await _deleteEachAgent({
      agents,
      debugName: 'deleteAIAgents',
      deleteOne: (agent) => {
        return deleteAIAgent({ agentId: agent['_id'], state });
      },
      errorMessage: (agent) =>
        `Error deleting ${getCurrentRealmName(state) + ' realm'} AI agent ${agent['_id']}`,
      resultCallback,
      state,
    });
    if (errors.length > 0) {
      throw new FrodoError(
        `Error deleting ${getCurrentRealmName(state) + ' realm'} AI agents`,
        errors
      );
    }
    debugMessage({ message: `AgentOps.deleteAIAgents: end`, state });
  } catch (error) {
    // just re-throw previously caught errors
    if (errors.length > 0) {
      throw error;
    }
    throw new FrodoError(
      `Error deleting ${getCurrentRealmName(state) + ' realm'} AI agents`,
      error
    );
  }
}

/**
 * Delete AI agent and agent identity and privileges (only for cloud/ForgeOps). Only an agent whose id is the given id is deleted.
 * @param {object} params structured and named parameters
 * @param {string} params.agentId agent id/name
 * @param {State} params.state state object
 * @throws {FrodoError} If no agent has the id, if more than one has, or if the agent cannot be deleted.
 */
export async function deleteAIAgent({
  agentId,
  state,
}: {
  agentId: string;
  state: State;
}): Promise<void> {
  return _deleteTypedAgent({
    agentType: 'AIAgent',
    agentLabel: 'AI agent',
    debugName: 'deleteAIAgent',
    agentId,
    state,
  });
}

/**
 * Export all AI agents. The response can be saved to file as is.
 * @param {object} params structured and named parameters
 * @param {boolean} [params.includeAgentIdentity=true] whether to also read agent identity and privileges and merge into result (only for cloud/ForgeOps)
 * @param {State} params.state state object
 * @returns {Promise<AgentExportInterface>} Promise resolving to an AgentExportInterface object.
 */
export async function exportAIAgents({
  includeAgentIdentity = true,
  state,
}: {
  includeAgentIdentity?: boolean;
  state: State;
}): Promise<AgentExportInterface> {
  let indicatorId: string;
  try {
    debugMessage({
      message: `AgentOps.exportAIAgents: start [includeAgentIdentity=${includeAgentIdentity}]`,
      state,
    });
    const exportData = createAgentExportTemplate({ state });
    const agents = await readAIAgents({ state });
    indicatorId = createProgressIndicator({
      total: agents.length,
      message: `Exporting ${getCurrentRealmName(state) + ' realm'} AI agents...`,
      state,
    });
    for (const agent of agents) {
      updateProgressIndicator({
        id: indicatorId,
        message: `Exporting ${getCurrentRealmName(state) + ' realm'} AI agent ${agent._id}`,
        state,
      });
      exportData.agent[agent._id] = agent;
    }
    stopProgressIndicator({
      id: indicatorId,
      message: `Exported ${agents.length} ${getCurrentRealmName(state) + ' realm'} AI agents.`,
      state,
    });
    debugMessage({ message: `AgentOps.exportAIAgents: end`, state });
    return exportData;
  } catch (error) {
    stopProgressIndicator({
      id: indicatorId,
      message: `Error exporting ${getCurrentRealmName(state) + ' realm'} AI agents`,
      status: 'fail',
      state,
    });
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} AI agents`,
      error
    );
  }
}

/**
 * Export AI agent. The response can be saved to file as is.
 * @param {object} params structured and named parameters
 * @param {string} params.agentId agent id/name
 * @param {boolean} [params.includeAgentIdentity=true] whether to also read agent identity and privileges and merge into result (only for cloud/ForgeOps)
 * @param {State} params.state state object
 * @returns {Promise<AgentExportInterface>} Promise resolving to an AgentExportInterface object.
 */
export async function exportAIAgent({
  agentId,
  includeAgentIdentity = true,
  state,
}: {
  agentId: string;
  includeAgentIdentity?: boolean;
  state: State;
}): Promise<AgentExportInterface> {
  try {
    debugMessage({
      message: `AgentOps.exportAIAgent: start [includeAgentIdentity=${includeAgentIdentity}]`,
      state,
    });
    const exportData = createAgentExportTemplate({ state });
    const agentObject = await readAIAgent({ agentId, state });
    exportData.agent[agentId] = agentObject;
    debugMessage({ message: `AgentOps.exportAIAgent: end`, state });
    return exportData;
  } catch (error) {
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} AI agent ${agentId}`,
      error
    );
  }
}

/**
 * Import AI agents. The import data is usually read from an agent export file.
 * Every agent is tried: an agent that cannot be imported does not stop the others.
 * @param {object} params structured and named parameters
 * @param {AgentExportInterface} params.importData agent import data.
 * @param {boolean} [params.includeAgentIdentity=true] whether to also import agent identity and privileges (only for cloud/ForgeOps)
 * @param {ResultCallback<AgentSkeleton>} params.resultCallback Optional callback to process individual results. When given, the outcome of every agent is passed to it as it happens (a failed agent as an error that names the agent and its type) and a failed agent does not throw. Without it, the failures are collected and thrown as one error after every agent was tried.
 * @param {State} params.state state object
 */
export async function importAIAgents({
  importData,
  includeAgentIdentity = true,
  resultCallback,
  state,
}: {
  importData: AgentExportInterface;
  includeAgentIdentity?: boolean;
  resultCallback?: ResultCallback<AgentSkeleton>;
  state: State;
}): Promise<void> {
  const errors: FrodoError[] = [];
  try {
    debugMessage({
      message: `AgentOps.importAIAgents: start [includeAgentIdentity=${includeAgentIdentity}]`,
      state,
    });
    for (const agentId of Object.keys(importData.agent)) {
      let agentType: AgentType;
      let agent: AgentSkeleton;
      let failure: FrodoError;
      try {
        agentType = importData.agent[agentId]._type._id as AgentType;
        if (agentType !== 'AIAgent')
          throw new FrodoError(
            `Wrong agent type! Expected 'AIAgent' but got '${agentType}'.`
          );
        if (includeAgentIdentity) {
          const result = await createAIAgent({
            agentId,
            agentData: cloneDeep(importData.agent[agentId]),
            includeAgentIdentity,
            state,
          });
          const provisioningErrors = collectAIAgentProvisioningErrors(
            result._provisioningStatus as AIAgentProvisioningStatus
          );
          if (provisioningErrors.length > 0) {
            const errorSummary = provisioningErrors
              .map((entry) => entry.getCombinedMessage())
              .join(' | ');
            throw new FrodoError(
              `Error creating AI agent identity and privileges: ${errorSummary}`,
              provisioningErrors
            );
          }
          agent = result;
        } else {
          const agentData = sanitizeAIAgentPayload(importData.agent[agentId]);
          agent = await _putAgentByTypeAndId({
            agentType,
            agentId,
            agentData,
            globalConfig: false,
            state,
          });
        }
      } catch (error) {
        failure = new FrodoError(
          `Error importing ${getCurrentRealmName(state) + ' realm'} agent ${agentId} of type ${agentType}`,
          error
        );
      }
      _reportAgentImport({ agent, failure, errors, resultCallback });
    }
    if (errors.length > 0) {
      throw new FrodoError(
        `Error importing ${getCurrentRealmName(state) + ' realm'} AI agents`,
        errors
      );
    }
    debugMessage({ message: `AgentOps.importAIAgents: end`, state });
  } catch (error) {
    // just re-throw previously caught errors
    if (errors.length > 0) {
      throw error;
    }
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} AI agents`,
      error
    );
  }
}

/**
 * Import AI agent. The import data is usually read from an agent export file.
 * @param {object} params structured and named parameters
 * @param {string} params.agentId agent id/name
 * @param {AgentExportInterface} params.importData agent import data.
 * @param {boolean} [params.includeAgentIdentity=true] whether to also import agent identity and privileges (only for cloud/ForgeOps)
 * @param {State} params.state state object
 * @returns {Promise<AgentSkeleton>} Promise resolving to an agent object.
 */
export async function importAIAgent({
  agentId,
  importData,
  includeAgentIdentity = true,
  state,
}: {
  agentId: string;
  importData: AgentExportInterface;
  includeAgentIdentity?: boolean;
  state: State;
}): Promise<AgentSkeleton> {
  try {
    debugMessage({
      message: `AgentOps.importAIAgent: start [includeAgentIdentity=${includeAgentIdentity}]`,
      state,
    });
    const agentType = importData.agent[agentId]?._type._id as AgentType;
    if (agentType !== 'AIAgent') {
      throw new FrodoError(
        `Wrong agent type! Expected 'AIAgent' but got '${agentType}'.`
      );
    }
    const result = includeAgentIdentity
      ? await createAIAgent({
          agentId,
          agentData: cloneDeep(importData.agent[agentId]),
          includeAgentIdentity,
          state,
        })
      : await _putAgentByTypeAndId({
          agentType,
          agentId,
          agentData: sanitizeAIAgentPayload(importData.agent[agentId]),
          globalConfig: false,
          state,
        });
    if (includeAgentIdentity) {
      const provisioningErrors = collectAIAgentProvisioningErrors(
        result._provisioningStatus as AIAgentProvisioningStatus
      );
      if (provisioningErrors.length > 0) {
        const errorSummary = provisioningErrors
          .map((entry) => entry.getCombinedMessage())
          .join(' | ');
        throw new FrodoError(
          `Error creating AI agent identity and privileges: ${errorSummary}`,
          provisioningErrors
        );
      }
    }
    debugMessage({ message: `AgentOps.importAIAgent: end`, state });
    return result;
  } catch (error) {
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} AI agent ${agentId}`,
      error
    );
  }
}

/**
 * Read agent group by id
 * @param {string} groupId Agent group id
 * @returns {Promise<AgentGroupSkeleton>} a promise that resolves to a agent group object
 * @throws {FrodoError} with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer agents (it is not a group that is missing); without a code if the group does not exist
 */
export async function readAgentGroup({
  groupId,
  state,
}: {
  groupId: string;
  state: State;
}): Promise<AgentGroupSkeleton> {
  const groups = await readAgentGroups({ state });
  for (const group of groups) {
    if (group._id === groupId) {
      return group;
    }
  }
  throw new FrodoError(
    `${getCurrentRealmName(state) + ' realm'} agent group with id '${groupId}' does not exist.`
  );
}

/**
 * Read all agent groups. A realm that the deployment does not offer agents in is not a realm without agent groups: the error carries the code `OPERATION_NOT_AVAILABLE`.
 * @returns {Promise<AgentGroupSkeleton[]>} a promise that resolves to an array of agent group objects
 * @throws {FrodoError} with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer agents; without a code if the request fails or the answer is not a list of agent groups
 */
export async function readAgentGroups({
  state,
}: {
  state: State;
}): Promise<AgentGroupSkeleton[]> {
  try {
    return itemsOfPage<AgentGroupSkeleton>(
      await _getAgentGroups({ state }),
      'agent groups'
    );
  } catch (error) {
    throw wrapFailure(
      `Error reading ${getCurrentRealmName(state) + ' realm'} agent groups`,
      error
    );
  }
}

/**
 * Export a single agent group by id. The response can be saved to file as is.
 * @param {string} groupId Agent group id
 * @returns {Promise<AgentGroupExportInterface>} Promise resolving to a AgentGroupExportInterface object.
 */
export async function exportAgentGroup({
  groupId,
  state,
}: {
  groupId: string;
  state: State;
}): Promise<AgentGroupExportInterface> {
  try {
    const group = await readAgentGroup({
      groupId,
      state,
    });
    const exportData = createAgentGroupExportTemplate({ state });
    exportData.agentGroup[groupId] = group;
    return exportData;
  } catch (error) {
    throw wrapFailure(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} agent group ${groupId}`,
      error
    );
  }
}

/**
 * Export all agent groups. The response can be saved to file as is. A realm that the deployment does not offer agents in has no agent groups to export: the result holds none, and a debug message says that the read was skipped.
 * @returns {Promise<AgentGroupExportInterface>} Promise resolving to a AgentGroupExportInterface object.
 */
export async function exportAgentGroups({
  state,
}: {
  state: State;
}): Promise<AgentGroupExportInterface> {
  let indicatorId: string;
  try {
    debugMessage({
      message: `AgentOps.exportAgentGroups: start`,
      state,
    });
    const exportData = createAgentGroupExportTemplate({ state });
    // a realm that does not offer agents has no agent groups to export
    const groups = await skipWhenNotAvailable({
      run: () => readAgentGroups({ state }),
      fallback: [] as AgentGroupSkeleton[],
      caller: 'AgentOps.exportAgentGroups',
      what: 'reading the agent groups',
      state,
    });
    indicatorId = createProgressIndicator({
      total: groups.length,
      message: `Exporting ${getCurrentRealmName(state) + ' realm'} agent groups...`,
      state,
    });
    for (const group of groups) {
      updateProgressIndicator({
        id: indicatorId,
        message: `Exporting ${getCurrentRealmName(state) + ' realm'} agent group ${group._id}`,
        state,
      });
      exportData.agentGroup[group._id] = group;
    }
    stopProgressIndicator({
      id: indicatorId,
      message: `Exported ${groups.length} ${getCurrentRealmName(state) + ' realm'} agent groups.`,
      state,
    });
    debugMessage({ message: `AgentOps.exportAgentGroups: end`, state });
    return exportData;
  } catch (error) {
    stopProgressIndicator({
      id: indicatorId,
      message: `Error exporting ${getCurrentRealmName(state) + ' realm'} agent groups.`,
      status: 'fail',
      state,
    });
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} agent groups`,
      error
    );
  }
}

/**
 * Import agent groups. The import data is usually read from an agent group export file.
 * Every agent group is tried: an agent group that cannot be imported does not stop the others.
 * @param {AgentGroupExportInterface} importData agent group import data.
 * @param {ResultCallback<AgentGroupSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every agent group is passed to it as it happens (a failed agent group as an error that names the agent group and its type, with the cause nested) and a failed agent group does not throw: the agent groups that could be imported are returned. Without it, the failures are collected and thrown as one error after every agent group was tried. An agent group type that answers HTTP 501 is a failed agent group like any other.
 * @returns {Promise<AgentGroupSkeleton[]>} The agent groups that were imported.
 * @throws {FrodoError} If one or more agent groups cannot be imported and there is no result callback. The error carries one nested error per failed agent group.
 */
export async function importAgentGroups({
  importData,
  resultCallback = undefined,
  state,
}: {
  importData: AgentGroupExportInterface;
  resultCallback?: ResultCallback<AgentGroupSkeleton>;
  state: State;
}): Promise<AgentGroupSkeleton[]> {
  const response: AgentGroupSkeleton[] = [];
  const errors: Error[] = [];
  try {
    debugMessage({ message: `AgentOps.importAgentGroups: start`, state });
    for (const agentGroupId of Object.keys(importData.agentGroup)) {
      let agentType: AgentType;
      let imported: AgentGroupSkeleton;
      let failure: FrodoError;
      try {
        agentType = importData.agentGroup[agentGroupId]._type._id as AgentType;
        debugMessage({
          message: `AgentOps.importAgentGroups: ${agentGroupId} [${agentType}]`,
          state,
        });
        if (
          agentType === 'SoapSTSAgent' &&
          state.getDeploymentType() !== Constants.CLASSIC_DEPLOYMENT_TYPE_KEY
        ) {
          throw new FrodoError(
            `Can't import ${getCurrentRealmName(state) + ' realm'} Soap STS agent groups for '${state.getDeploymentType()}' deployment type.`
          );
        }
        imported = await _putAgentGroupByTypeAndId({
          agentType,
          agentGroupId,
          agentGroupData: importData.agentGroup[agentGroupId],
          state,
        });
      } catch (error) {
        // every failure counts, an agent group type that answers HTTP 501 too
        // (as for agents, see importAgents)
        failure = new FrodoError(
          `Error importing ${getCurrentRealmName(state) + ' realm'} agent group ${agentGroupId} of type ${agentType}`,
          error
        );
      }
      // the callback is called outside the try: an exception of the callback
      // must not be taken for a failed import and reported a second time
      if (failure) {
        if (resultCallback) {
          resultCallback(failure, undefined);
        } else {
          errors.push(failure);
        }
      } else {
        response.push(imported);
        if (resultCallback) resultCallback(undefined, imported);
      }
    }
    if (errors.length > 0) {
      throw new FrodoError(
        `Error importing ${getCurrentRealmName(state) + ' realm'} agent groups`,
        errors
      );
    }
    debugMessage({ message: `AgentOps.importAgentGroups: end`, state });
    return response;
  } catch (error) {
    // just re-throw previously caught errors
    if (errors.length > 0) {
      throw error;
    }
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} agent groups`,
      error
    );
  }
}

/**
 * Import agent group. The import data is usually read from an agent group export file.
 * @param {string} agentGroupId agent group id/name
 * @param {AgentGroupExportInterface} importData agent group import data.
 * @returns {Promise<AgentGroupSkeleton>} Promise resolving to an agent object.
 */
export async function importAgentGroup({
  agentGroupId,
  importData,
  state,
}: {
  agentGroupId: string;
  importData: AgentGroupExportInterface;
  state: State;
}): Promise<AgentGroupSkeleton> {
  try {
    debugMessage({ message: `AgentOps.importAgentGroup: start`, state });
    const agentType = importData.agentGroup[agentGroupId]?._type
      ._id as AgentType;
    if (
      agentType === 'SoapSTSAgent' &&
      state.getDeploymentType() !== Constants.CLASSIC_DEPLOYMENT_TYPE_KEY
    ) {
      throw new FrodoError(
        `Can't import Soap STS agent groups for '${state.getDeploymentType()}' deployment type.`
      );
    }
    const result = await _putAgentGroupByTypeAndId({
      agentType,
      agentGroupId,
      agentGroupData: importData.agentGroup[agentGroupId],
      state,
    });
    debugMessage({ message: `AgentOps.importAgentGroup: end`, state });
    return result;
  } catch (error) {
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} agent group ${agentGroupId}`,
      error
    );
  }
}

/**
 * Create an empty agent export template
 * @returns {AgentExportInterface} an empty agent export template
 */
export function createAgentExportTemplate({
  state,
}: {
  state: State;
}): AgentExportInterface {
  return {
    meta: getMetadata({ state }),
    agent: {},
  } as AgentExportInterface;
}

/**
 * Create an empty agent export template
 * @returns {AgentGroupExportInterface} an empty agent export template
 */
export function createAgentGroupExportTemplate({
  state,
}: {
  state: State;
}): AgentGroupExportInterface {
  return {
    meta: getMetadata({ state }),
    agentGroup: {},
  } as AgentGroupExportInterface;
}

// ── The software publishers and the agents as a file set ────────────────────────────────────────────────────────────
//
// Two types that are visited by realm, one folder of files for each realm and agent type, `realms/<realm folder>/realm-config/
// agents/<agent type>`, one file for each object. The functions for a realm are the engine's. A type that has an owner module of
// its own (trusted JWT issuers, CIMD profiles) is pulled and pushed by that owner; the software publishers are the code of the
// agents that handles every agent type, and the `agents` type is every other agent type: the five types below are left out of its pull and its push, so that
// one object has one writer (a configuration type has one owner in every layer).

/** The agent type of a software publisher, which names the folder of its files. */
const SOFTWARE_PUBLISHER_AGENT_TYPE = 'SoftwarePublisher';

/**
 * The `_type` of a software publisher as the server reports it, which the import of an agent reads to decide where an object goes:
 * added to a file that has none, so that a small hand-written file works. A file that has one keeps its own.
 */
const SOFTWARE_PUBLISHER_TYPE = {
  _id: SOFTWARE_PUBLISHER_AGENT_TYPE,
  name: 'OAuth2 Software Publisher',
  collection: true,
};

/**
 * The agent types that the pull and the push of the `agents` type leave to another owner: the trusted JWT issuers, the CIMD
 * profiles and the software publishers have a type of their own in the registry, the AI agents are written by the type of the AI
 * agents, and the OAuth2 clients are the clients' (their file-set type does not exist yet, so they are written by the agent import
 * that routes by `_type` until it does). Every agent type that a deployment lists belongs to exactly one registry type, or to the
 * OAuth2 clients: the test `AgentOps.fileSetOwners.unit.test.ts` walks the types that the recordings hold.
 */
export const AGENT_TYPES_OUTSIDE_AGENTS_CONFIG: readonly string[] = [
  'TrustedJwtIssuer',
  'CIMDProfile',
  'SoftwarePublisher',
  'AIAgent',
  'OAuth2Client',
];

/**
 * The software publishers in the registry of the configuration types. The type is dynamic and is visited by realm. Its
 * `exportOrder` is the place in the Cloud list of the full pull (the 34th), in tens (340); its `importOrder` is 1000 plus its
 * `exportOrder`, as for every type that is not static. The owner is the agent code of this module, which reads, writes
 * and deletes the type.
 */
export const softwarePublishersConfigType: ConfigTypeDescriptor = {
  key: 'oauth-software-publishers',
  scope: 'realm',
  isStatic: false,
  deployments: ['cloud', 'forgeops', 'classic'],
  exportOrder: 340,
  importOrder: 1340,
  pull: pullSoftwarePublishersConfig,
  push: pushSoftwarePublishersConfig,
  secrets: 'replace',
};

/**
 * The agents (every agent type that no other registry type pulls) in the registry of the configuration types. The type is
 * dynamic and is visited by realm, and every agent type of a realm has a folder of its own. Its `exportOrder` is the place in
 * the Cloud list of the full pull (the 36th), in tens (360); its `importOrder` is 1000 plus its `exportOrder`.
 */
export const agentsConfigType: ConfigTypeDescriptor = {
  key: 'agents',
  scope: 'realm',
  isStatic: false,
  deployments: ['cloud', 'forgeops', 'classic'],
  exportOrder: 360,
  importOrder: 1360,
  pull: pullAgentsConfig,
  push: pushAgentsConfig,
  secrets: 'replace',
};

/**
 * What the engine needs to know about the folder of the software publishers of a realm: where it is, that an id is one name, and
 * that a file is called after its id with every character of a path written as `%XX`, the colon too (the way that these files
 * were always named).
 */
const softwarePublishersSpecOf: RealmSpecOf = ({ realmFolder }) => ({
  folder: agentFolderOf(realmFolder, SOFTWARE_PUBLISHER_AGENT_TYPE),
  idPrefix: '',
  type: softwarePublishersConfigType,
  nameOf: encodedName,
});

/**
 * What the engine needs to know about the folder of one agent type of a realm: where it is, and that an id is one name. A file is
 * called after its id as one name of a file when it is one (`Login:SSO` keeps its colon), the way that these files were always
 * named.
 */
const agentsSpecOf: RealmSpecOf = ({ realmFolder, group }) => ({
  folder: agentFolderOf(realmFolder, group as string),
  idPrefix: '',
  type: agentsConfigType,
});

/**
 * The folder of an agent type of a file set that is read for a push: the folder of a name that is not an agent type is not read. The
 * name comes from the reader, which a person or a tool made, and a name that is not one (`..`, `a%2fb`, `;x`, `${x}`, `C:`) is
 * never given to it as a path: the folder is the failed result of its own, and the other folders are read.
 * @param {string} realmFolder the folder of the realm
 * @param {string} group the name of the folder below `agents`
 * @returns {ListSpec} the spec of the folder
 * @throws {FrodoError} if the name is not an agent type
 */
const agentsFolderSpecOf: RealmSpecOf = ({ realmFolder, group }) => {
  if (!isUsableAgentType(group as string)) {
    throw new FrodoError(
      'The folder is not the name of an agent type, so it is not read.'
    );
  }
  return agentsSpecOf({ realmFolder, group });
};

/**
 * Whether an agent type is the name of one folder and one request segment, which the type of an agent that goes into a url and into
 * the path of a file has to be (a name that holds `C:` is a request segment, and no folder can have it).
 * @param {string} agentType the agent type, as the tenant or a file set names it
 * @returns {boolean} true for a type that can be used
 */
function isUsableAgentType(agentType: string): boolean {
  return (
    isRequestSegment(agentType) &&
    isOneSafeSegment(agentType) &&
    !agentType.includes('${')
  );
}

/**
 * Split the software publishers that a tenant answered into a file set: one file for each publisher in the folder of its realm,
 * the plain shape of the publisher (see `pullSoftwarePublishersConfig`). Pure: it reads no tenant and no file, and prints nothing.
 * @param {Record<string, unknown[]>} publishers what the tenant answered for each realm, as `readAgentByTypeAndId` gives each publisher; they are not changed
 * @param {RealmOverrides} overrides Optional. The overrides of the publishers, for each realm
 * @returns {PullResult} the file set, and the findings (the ids are `<realm folder>/<id>`)
 */
export function splitSoftwarePublishersConfig({
  publishers,
  overrides,
}: {
  publishers: Record<string, unknown[]>;
  overrides?: RealmOverrides;
}): PullResult {
  return splitRealmList({
    answers: Object.entries(publishers).map(([realm, objects]) => ({
      realm,
      read: { lists: [{ objects: plainObjects(objects) }] },
    })),
    specOf: softwarePublishersSpecOf,
    keepRev: false,
    keepModifiedProperties: true,
    overrides: plainRealmOverrides(overrides),
    afterOverrides: redactKeySetsAfterOverrides(),
  });
}

/**
 * Split the agents that a tenant answered into a file set: one file for each agent in the folder of its agent type in the folder of
 * its realm, the plain shape of the agent (see `pullAgentsConfig`). An agent type that another owner pulls is not split: its
 * agents are not written here. Pure: it reads no tenant and no file, and prints nothing.
 * @param {Record<string, Record<string, unknown[]>>} agents what the tenant answered for each realm and agent type, as `readAgentByTypeAndId` gives each agent; they are not changed
 * @param {RealmOverrides} overrides Optional. The overrides of the agents, for each realm; an entry names an agent by its id
 * @returns {PullResult} the file set, and the findings (the ids are `<realm folder>/<id>`)
 */
export function splitAgentsConfig({
  agents,
  overrides,
}: {
  agents: Record<string, Record<string, unknown[]>>;
  overrides?: RealmOverrides;
}): PullResult {
  return splitRealmList({
    answers: Object.entries(agents).map(([realm, byType]) => ({
      realm,
      read: agentsRead(byType),
    })),
    specOf: agentsSpecOf,
    keepRev: false,
    keepModifiedProperties: true,
    overrides: plainRealmOverrides(overrides),
    afterOverrides: redactKeySetsAfterOverrides(),
  });
}

/**
 * The read of the agents of one realm, as the engine takes it, for the objects of each agent type: a list for each type that this
 * type pulls, in the order of the type names, and a failure for an agent type that this type does not pull or that is not a name.
 * @param {Record<string, unknown[]>} byType the objects of each agent type
 * @returns {RealmRead} the lists, and the failures
 */
function agentsRead(byType: Record<string, unknown[]>): RealmRead {
  const lists: RealmObjects[] = [];
  const failed: RealmObjectFailure[] = [];
  for (const agentType of Object.keys(byType).sort(compareOrdinal)) {
    if (AGENT_TYPES_OUTSIDE_AGENTS_CONFIG.includes(agentType)) continue;
    if (!isUsableAgentType(agentType)) {
      failed.push({
        kind: 'refused',
        id: agentType,
        message: 'it is not the name of an agent type that a request can have',
      });
      continue;
    }
    lists.push({ group: agentType, objects: plainObjects(byType[agentType]) });
  }
  return { lists, failed };
}

/**
 * Merge a file set back into the software publishers of every realm that it has a folder for: the `.json` files of the folder of
 * each realm are read, in the order of their paths, and nothing else is listed or read. The id of a publisher is the `_id` that its
 * file holds, never the name of the file. A file that cannot be used is a result of its own with its path and the error, which never
 * holds the id that the file holds. Pure but for what the reader reads.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} realm Optional. The one realm to read; every realm that the file set has a folder for when it is left out
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<Record<string, ListRead[]>>} the files of each realm, with the publisher of each file that could be used
 * @throws {FrodoError} if the reader cannot list the folder `realms`
 */
export async function mergeSoftwarePublishersConfig({
  reader,
  realm,
  state,
}: {
  reader: FileSetReader;
  realm?: string;
  state: State;
}): Promise<Record<string, ListRead[]>> {
  const merged: [string, ListRead[]][] = [];
  for (const files of await mergeRealmList({
    reader,
    realm,
    specOf: softwarePublishersSpecOf,
    fillValuesOf: keySetFillValues,
    state,
  })) {
    merged.push([files.realm, files.lists.flatMap((list) => list.reads)]);
  }
  return Object.fromEntries(merged);
}

/**
 * Merge a file set back into the agents of every realm that it has a folder for: the `.json` files of the folder of each agent type
 * of each realm are read, in the order of the paths, and nothing else is listed or read. The folders of the agent types that another
 * owner writes are not read. The id of an agent is the `_id` that its file holds, never the name of the file. A file that cannot be
 * used is a result of its own with its path and the error, which never holds the id that the file holds. Pure but for what the
 * reader reads.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} realm Optional. The one realm to read; every realm that the file set has a folder for when it is left out
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<Record<string, Record<string, ListRead[]>>>} the files of each realm and agent type, with the agent of each file that could be used
 * @throws {FrodoError} if the reader cannot list the folder `realms`
 */
export async function mergeAgentsConfig({
  reader,
  realm,
  state,
}: {
  reader: FileSetReader;
  realm?: string;
  state: State;
}): Promise<Record<string, Record<string, ListRead[]>>> {
  const merged: [string, Record<string, ListRead[]>][] = [];
  for (const files of await mergeRealmList({
    reader,
    realm,
    specOf: agentsFolderSpecOf,
    groupsOf: agentTypesOfFolders,
    fillValuesOf: keySetFillValues,
    state,
  })) {
    merged.push([
      files.realm,
      Object.fromEntries(
        files.lists.map((list) => [list.group as string, list.reads])
      ),
    ]);
  }
  return Object.fromEntries(merged);
}

/**
 * The agent types that a realm of a file set has folders for, as the folders say: the folders below `agents`, in ordinal order,
 * without the agent types that another owner writes.
 * @param {string} realmFolder the folder of the realm
 * @param {FileSetReader} reader the reader of the file set
 * @returns {Promise<string[]>} the names of the folders
 */
async function agentTypesOfFolders({
  realmFolder,
  reader,
}: {
  realmFolder: string;
  reader: FileSetReader;
}): Promise<string[]> {
  let entries: Awaited<ReturnType<FileSetReader['listDirectory']>>;
  try {
    entries = await listFolderAsSpelled(
      reader,
      `realms/${realmFolder}/realm-config/agents`
    );
  } catch (error) {
    // the error of a reader on a remote store holds its request, with its headers (a bearer token) and its body
    throw withoutRequest(error);
  }
  return (entries ?? [])
    .filter(
      (entry) =>
        entry.isDirectory &&
        !AGENT_TYPES_OUTSIDE_AGENTS_CONFIG.includes(entry.name)
    )
    .map((entry) => entry.name)
    .sort(compareOrdinal);
}

/**
 * What a read of the software publishers of one realm gives the engine: the realm is asked for its agent types first (a realm
 * that does not list the type has none), then the ids come from the list of the type, or from the selection, and each publisher is
 * read by its id. An id that is not one name is refused before any request.
 * @param {string} realm the realm, which the state is set to
 * @param {Record<string, string[]>} select Optional. The ids to read, for each realm
 * @param {State} state the state
 * @returns {Promise<RealmRead>} that the realm does not offer the type, or the publishers in the plain shape and the ones that were not read
 */
async function readSoftwarePublishersOfRealm({
  realm,
  select,
  state,
}: {
  realm: string;
  select?: Record<string, string[]>;
  state: State;
}): Promise<RealmRead> {
  const named = selectedIds(select, realm);
  const failed: RealmObjectFailure[] = [];
  let asked: string[] | undefined;
  if (named !== undefined) {
    // an id that is not one name is refused before any request, and with nothing left to ask for nothing is requested
    asked = named.filter((id) => {
      const refusal = refusalOfListId(id, '');
      if (refusal) {
        failed.push({ kind: 'refused', id, message: refusal.message });
      }
      return !refusal;
    });
    if (asked.length === 0) return { lists: [{ objects: [], failed }] };
  }
  if (
    !(await isAgentTypeOffered({
      agentType: SOFTWARE_PUBLISHER_AGENT_TYPE,
      state,
    }))
  ) {
    return asked === undefined
      ? { offered: false }
      : {
          offered: false,
          failed: [
            ...failed,
            ...asked.map((id) => ({
              id,
              message: 'its realm does not offer this type of object',
            })),
          ],
        };
  }
  const ids =
    asked ??
    (
      await _getAgentsByType({
        agentType: SOFTWARE_PUBLISHER_AGENT_TYPE,
        state,
      })
    ).result.map((agent) => agent._id);
  const read = await readAgentsByIds({
    agentType: SOFTWARE_PUBLISHER_AGENT_TYPE,
    ids,
    state,
  });
  return {
    lists: [{ ...read, failed: [...failed, ...(read.failed ?? [])] }],
  };
}

/**
 * Read agents of one type by their ids, one request each. An id that is not one name is refused before any request, and an agent
 * that cannot be read is reported with the status of the answer, and the others are read.
 * @param {string} agentType the agent type, which names the folder (it is left out of the list when it is not asked for as a group)
 * @param {string[]} ids the ids to read
 * @param {boolean} grouped true when the list is the list of one agent type of several, which the type names
 * @param {State} state the state
 * @returns {Promise<RealmObjects>} the agents in the plain shape, and the ones that were not read
 */
async function readAgentsByIds({
  agentType,
  ids,
  grouped = false,
  state,
}: {
  agentType: string;
  ids: string[];
  grouped?: boolean;
  state: State;
}): Promise<RealmObjects> {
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
      objects.push(
        await readAgentByTypeAndId({
          agentType: agentType as AgentType,
          agentId: id,
          state,
        })
      );
    } catch (error) {
      failed.push({
        id,
        message: `it could not be read from the tenant${statusWords(error)}`,
      });
    }
  }
  return {
    ...(grouped ? { group: agentType } : {}),
    objects: plainObjects(objects),
    failed,
  };
}

/**
 * What a read of the agents of one realm gives the engine, when ids were named: for each agent type that the selection names for
 * the realm, each id is read by the type and the id, with no list. A type that another owner pulls, or that is not a name, is
 * refused for each of its ids, and no request is sent.
 * @param {Record<string, string[]>} asked the ids to read, for each agent type
 * @param {State} state the state
 * @returns {Promise<RealmRead>} the agents in the plain shape, and the ones that were not read
 */
async function readSelectedAgents(
  asked: Record<string, string[]>,
  state: State
): Promise<RealmRead> {
  const lists: RealmObjects[] = [];
  const failed: RealmObjectFailure[] = [];
  for (const [agentType, ids] of Object.entries(asked)) {
    const unique = [...new Set(Array.isArray(ids) ? ids : [])];
    if (AGENT_TYPES_OUTSIDE_AGENTS_CONFIG.includes(agentType)) {
      failed.push(
        ...unique.map((id) => ({
          kind: 'refused' as const,
          id,
          message: 'its agent type is pulled by another type of the registry',
        }))
      );
    } else if (!isUsableAgentType(agentType)) {
      failed.push(
        ...unique.map((id) => ({
          kind: 'refused' as const,
          id,
          message: 'its agent type is not a name that a request can have',
        }))
      );
    } else {
      lists.push(
        await readAgentsByIds({ agentType, ids: unique, grouped: true, state })
      );
    }
  }
  return { lists, failed };
}

/**
 * What a read of the agents of one realm gives the engine: the realm is asked for its agent types, the list of each type that this
 * type pulls is read (one request for each, the types that another owner pulls and the Soap STS agent outside a classic
 * deployment are not asked for, so no request is sent for the AI agents and no 501 comes from them), and each agent is read by its
 * type and id. A type whose list answers 501 has no agent here and no folder; any other failure of a list fails the realm, after
 * every list was tried. A realm that the deployment does not offer agents in (its list of agent types fails with the code
 * `OPERATION_NOT_AVAILABLE`) answers that it does not offer the type: a finding of the kind `notice`, and no folder.
 * @param {string} realm the realm, which the state is set to
 * @param {Record<string, Record<string, string[]>>} select Optional. The ids to read, for each realm and agent type
 * @param {State} state the state
 * @returns {Promise<RealmRead>} the agents in the plain shape, a list for each agent type, and the ones that were not read
 * @throws {FrodoError} if the list of an agent type fails (other than with 501)
 */
async function readAgentsOfRealm({
  realm,
  select,
  state,
}: {
  realm: string;
  select?: Record<string, Record<string, string[]>>;
  state: State;
}): Promise<RealmRead> {
  if (select !== undefined) {
    return readSelectedAgents(
      Object.hasOwn(select, realm) ? select[realm] : {},
      state
    );
  }
  const skipped = new Set<string>(AGENT_TYPES_OUTSIDE_AGENTS_CONFIG);
  if (state.getDeploymentType() !== Constants.CLASSIC_DEPLOYMENT_TYPE_KEY) {
    skipped.add('SoapSTSAgent');
  }
  let typeItems: Awaited<ReturnType<typeof readAgentTypeItems>>;
  try {
    typeItems = await readAgentTypeItems({ state });
  } catch (error) {
    if (!isOperationNotAvailable(error)) throw error;
    // the deployment does not offer agents in this realm: a notice, not an empty folder
    noteSkipped({
      error,
      caller: 'AgentOps.pullAgentsConfig',
      what: 'the agents of the realm',
      state,
    });
    return { offered: false };
  }
  const types = typeItems
    .map((item) => item._id as string)
    .filter((agentType) => !skipped.has(agentType));
  const lists: RealmObjects[] = [];
  const failed: RealmObjectFailure[] = [];
  const errors: Error[] = [];
  for (const agentType of types) {
    if (!isUsableAgentType(agentType)) {
      failed.push({
        kind: 'refused',
        id: agentType,
        message: 'it is not the name of an agent type that a request can have',
      });
      continue;
    }
    let ids: string[];
    try {
      ids = (
        await _getAgentsByType({ agentType: agentType as AgentType, state })
      ).result
        .map((agent) => agent._id)
        .filter((id) => typeof id === 'string');
    } catch (error) {
      // the type is listed and the gate of the realm for it is closed: it has no agent here
      if (httpStatusBelow(error) !== 501) errors.push(error as Error);
      continue;
    }
    lists.push(await readAgentsByIds({ agentType, ids, grouped: true, state }));
  }
  if (errors.length > 0) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} agents`,
      errors
    );
  }
  return { lists, failed };
}

/**
 * Pull the software publishers: for every realm that is visited, ask the realm for its agent types, list the publishers and read
 * each one (in the realm), and split them. A read of the list that fails is the finding of its realm and gives no file set for it:
 * an empty file set would own the folder, and a caller that cleans an owned folder would remove every publisher that it holds.
 * @param {string} realm Optional. The one realm to pull; every realm of the deployment when it is left out
 * @param {Record<string, string[]>} select Optional. The ids of the publishers to read, for each realm
 * @param {RealmOverrides} overrides Optional. The overrides of the publishers, for each realm
 * @param {State} state the state
 * @returns {Promise<PullResult>} the file set, and the findings
 */
export async function pullSoftwarePublishersConfig({
  realm,
  select,
  overrides,
  state,
}: {
  realm?: string;
  select?: Record<string, string[]>;
  overrides?: RealmOverrides;
  state: State;
}): Promise<PullResult> {
  return readAndSplitRealmList({
    realm,
    selectedRealms: select === undefined ? undefined : Object.keys(select),
    realmNames: async () =>
      (await getRealms({ state })).map((r) => listedRealm(r) as string),
    readRealm: (visit) =>
      readSoftwarePublishersOfRealm({ realm: visit, select, state }),
    specOf: softwarePublishersSpecOf,
    keepRev: false,
    keepModifiedProperties: true,
    overrides: plainRealmOverrides(overrides),
    afterOverrides: redactKeySetsAfterOverrides(),
    partial: select !== undefined,
    state,
  });
}

/**
 * Pull the agents: for every realm that is visited, ask the realm for its agent types, list each type that this type pulls and read
 * each agent (in the realm), and split them, one folder for each agent type. The agent types that another owner pulls are never
 * listed or read. A realm that fails is the finding of that realm and owns no folder.
 * @param {string} realm Optional. The one realm to pull; every realm of the deployment when it is left out
 * @param {Record<string, Record<string, string[]>>} select Optional. The ids of the agents to read, for each realm and agent type; the types are not listed, each agent is read by its type and id
 * @param {RealmOverrides} overrides Optional. The overrides of the agents, for each realm
 * @param {State} state the state
 * @returns {Promise<PullResult>} the file set, and the findings
 */
export async function pullAgentsConfig({
  realm,
  select,
  overrides,
  state,
}: {
  realm?: string;
  select?: Record<string, Record<string, string[]>>;
  overrides?: RealmOverrides;
  state: State;
}): Promise<PullResult> {
  return readAndSplitRealmList({
    realm,
    selectedRealms: select === undefined ? undefined : Object.keys(select),
    realmNames: async () =>
      (await getRealms({ state })).map((r) => listedRealm(r) as string),
    readRealm: (visit) => readAgentsOfRealm({ realm: visit, select, state }),
    specOf: agentsSpecOf,
    keepRev: false,
    keepModifiedProperties: true,
    overrides: plainRealmOverrides(overrides),
    afterOverrides: redactKeySetsAfterOverrides(),
    partial: select !== undefined,
    state,
  });
}

/**
 * Push the software publishers: merge the files of the folder of every realm and write each publisher with `importAgent`, one
 * after the other, in the order of the ids. The realm is asked for its agent types once, and for its publishers once, before the
 * first write. A publisher that did not exist is written a second time, because the server may complete what it creates. A file of
 * another `_type` is refused before a request. A realm that does not offer the type receives nothing. The push takes no result
 * callback: the outcomes say how it ended.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} realm Optional. The one realm to push; every realm that the file set has a folder for when it is left out
 * @param {State} state the state
 * @returns {Promise<PushOutcome[]>} one outcome for each file
 * @throws {FrodoError} if the reader cannot list the folder `realms`
 */
export async function pushSoftwarePublishersConfig({
  reader,
  realm,
  state,
}: {
  reader: FileSetReader;
  realm?: string;
  state: State;
}): Promise<PushOutcome[]> {
  // the ids that a realm has, asked once for the realm, the first time that a file of it is written
  const existingOf = new Map<string, Promise<Set<string>>>();
  const existing = (visit: string): Promise<Set<string>> => {
    if (!existingOf.has(visit)) {
      existingOf.set(
        visit,
        _getAgentsByType({
          agentType: SOFTWARE_PUBLISHER_AGENT_TYPE,
          state,
        }).then(({ result }) => new Set(result.map((i) => i._id.toLowerCase())))
      );
    }
    return existingOf.get(visit) as Promise<Set<string>>;
  };
  return mergeAndWriteRealmList({
    reader,
    realm,
    specOf: softwarePublishersSpecOf,
    fillValuesOf: keySetFillValues,
    isOffered: () =>
      isAgentTypeOffered({ agentType: SOFTWARE_PUBLISHER_AGENT_TYPE, state }),
    state,
    write: async ({ realm: visit, id, object }) => {
      const body = withoutOperationalAttributes(object);
      const type = declaredAgentType(body);
      if (type !== undefined && type !== SOFTWARE_PUBLISHER_AGENT_TYPE) {
        throw new FrodoError(
          `The _type of the file is not the agent type ${SOFTWARE_PUBLISHER_AGENT_TYPE}.`
        );
      }
      if (type === undefined) body._type = { ...SOFTWARE_PUBLISHER_TYPE };
      const importData = () =>
        ({
          agent: { [id]: structuredClone(body) },
        }) as unknown as AgentExportInterface;
      const known = await existing(visit);
      await importAgent({
        agentId: id,
        importData: importData(),
        globalConfig: false,
        state,
      });
      // the server may complete what it creates: a publisher that did not exist is written again, so that it equals the file
      if (!known.has(id.toLowerCase())) {
        try {
          await importAgent({
            agentId: id,
            importData: importData(),
            globalConfig: false,
            state,
          });
        } catch (error) {
          throw new FrodoError(
            'The publisher was created, but the second write that makes it equal to its file failed',
            error
          );
        }
      }
    },
  });
}

/**
 * Push the agents: merge the files of the folder of every agent type of every realm (the folders of the agent types that another
 * owner writes are not read) and write each agent with `importAgent`, one after the other, in the order of the ids, folder by
 * folder. The agent type of an agent is the one of its folder: a file whose `_type` names another type is refused before a
 * request, so that a file cannot make this type write an object that another type owns, and a file that has none is written with the
 * type of its folder. The push takes no result callback: the outcomes say how it ended.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} realm Optional. The one realm to push; every realm that the file set has a folder for when it is left out
 * @param {State} state the state
 * @returns {Promise<PushOutcome[]>} one outcome for each file
 * @throws {FrodoError} if the reader cannot list the folder `realms`
 */
export async function pushAgentsConfig({
  reader,
  realm,
  state,
}: {
  reader: FileSetReader;
  realm?: string;
  state: State;
}): Promise<PushOutcome[]> {
  return mergeAndWriteRealmList({
    reader,
    realm,
    specOf: agentsFolderSpecOf,
    groupsOf: agentTypesOfFolders,
    fillValuesOf: keySetFillValues,
    state,
    write: async ({ group, id, object }) => {
      const agentType = group as string;
      if (!isUsableAgentType(agentType)) {
        throw new FrodoError(
          'The folder of the file is not the name of an agent type.'
        );
      }
      const body = withoutOperationalAttributes(object);
      const declared = declaredAgentType(body);
      if (declared !== undefined && declared !== agentType) {
        throw new FrodoError(
          'The _type of the file is not the agent type of its folder.'
        );
      }
      if (declared === undefined) {
        body._type = {
          ...(typeof body._type === 'object' && body._type !== null
            ? body._type
            : {}),
          _id: agentType,
        };
      }
      return importAgent({
        agentId: id,
        importData: {
          agent: { [id]: body },
        } as unknown as AgentExportInterface,
        globalConfig: false,
        state,
      });
    },
  });
}

// ── The AI agents as a file set ─────────────────────────────────────────────────────────────────────────────────────
//
// An AI agent is two objects that the library joins under one key: the Access Management object `.../realm-config/agents/AIAgent/
// <id>` and, on Cloud and ForgeOps, the IDM identity `<realm>_aiagent` with its privileges `<realm>_aiagentprivilege`. One file
// holds both, `realms/<realm folder>/realm-config/agents/AIAgent/<name>.json`: the Access Management object in the plain shape,
// and a member `_aiAgentIdentity` that holds only what the identity has of its own, the owners and the privileges (the name, the
// description and the custom attributes of the identity are a mirror of `aiAgentIdentityAttributes` of the object, and what the
// tenant derives, the edges and the identifiers that it mints are not written). A reference to something that is data of a
// tenant is written by name, so that a file makes sense on another tenant: a user by its `userName`, an application by its name;
// a group is its own id.

/** The agent type of an AI agent, which names the folder of its files. */
const AI_AGENT_TYPE = 'AIAgent';

/**
 * The AI agents in the registry of the configuration types. The type is dynamic and is visited by realm. Its `exportOrder` is the
 * place in the Cloud list of the full pull that follows the applications (395: the privilege of an AI agent names an
 * application), and its `importOrder` is 1000 plus its `exportOrder`, as for every type that is not static. On a classic
 * deployment only the Access Management object exists.
 */
export const aiAgentsConfigType: ConfigTypeDescriptor = {
  key: 'aiagents',
  scope: 'realm',
  isStatic: false,
  deployments: ['cloud', 'forgeops', 'classic'],
  exportOrder: 395,
  importOrder: 1395,
  pull: pullAiAgentsConfig,
  push: pushAiAgentsConfig,
  secrets: 'replace',
};

/** What the engine needs to know about the folder of the AI agents of a realm: where it is, and that an id is one name. */
const aiAgentsSpecOf: RealmSpecOf = ({ realmFolder }) => ({
  folder: agentFolderOf(realmFolder, AI_AGENT_TYPE),
  idPrefix: '',
  type: aiAgentsConfigType,
});

/** Whether the deployment of the state has the IDM identity of an AI agent: Cloud and ForgeOps do, a classic deployment does not. */
const hasAiAgentIdentity = (state: State): boolean =>
  state.getDeploymentType() !== Constants.CLASSIC_DEPLOYMENT_TYPE_KEY;

/** The managed object types of the AI agents of the realm that the state is set to. */
const aiAgentManagedTypes = (state: State) => ({
  identity: `${getCurrentRealmName(state)}_aiagent`,
  privilege: `${getCurrentRealmName(state)}_aiagentprivilege`,
  user: `${getCurrentRealmName(state)}_user`,
  application: `${getCurrentRealmName(state)}_application`,
  group: `${getCurrentRealmName(state)}_group`,
});

/** The id of what a reference of a managed object points to, or nothing. */
const refId = (reference: unknown): string | undefined => {
  const id = (reference as { _refResourceId?: unknown } | null)?._refResourceId;
  return typeof id === 'string' && id !== '' ? id : undefined;
};

/** The ids of what a relationship of many values points to, in the order given. */
const refIds = (references: unknown): string[] =>
  (Array.isArray(references) ? references : [])
    .map(refId)
    .filter((id): id is string => id !== undefined);

/** Whether a value is an object that is not a list. */
const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * A name from a file or a tenant (a user name, an application name) as it is shown in a message: a control or a format character
 * (the escape of a terminal, a bidirectional mark, a zero-width space) and the backslash are written as `\u{..}` escapes, so that
 * what the name holds cannot change what a terminal shows, and a name of more than 200 characters (code points, not the halves of
 * a pair) is shown as its first 200 and its length (a name of two million characters would make a message of eight million). A
 * name of 200 characters or fewer is shown whole, with no mark. An id is never put in a message.
 * @param {string} name the name
 * @returns {string} the name, written so that it can be shown
 */
function shownName(name: string): string {
  const points = Array.from(name);
  const shown = points
    .slice(0, 200)
    .join('')
    .replace(/[\\\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (char) =>
      char === '\\'
        ? '\\\\'
        : `\\u{${(char.codePointAt(0) as number).toString(16)}}`
    );
  return points.length > 200
    ? `${shown}... (${points.length} characters)`
    : shown;
}

/** What one name is, in the words of a message: what `isRequestSegment` accepts. */
const PART_ID_NAME_RULES =
  'not empty, not "." or "..", not starting with ";", ".;" or "..;", with or without blanks before the ";", no slash, backslash, "?", "#", "%", control character or lone surrogate, and no blank at either end';

/**
 * Refuses an id that is about to go into the path of a request or into a reference of IDM: the ids inside the file of an AI agent
 * (the privileges, the groups, the identity) and the ids that a name was found to stand for come from a file set or a tenant that
 * the library does not control, and an id such as `../../config/x`, `a/b`, `x?y=1` or `;x` would aim a write at another object of
 * IDM, or add a query to it. The rule is the one of every other id of the file set code (`isRequestSegment`, and no `${`).
 * @param {unknown} value the id
 * @param {string} what what the id is, in words (`group id of privilege 2 of the file`): a fixed text, never the id
 * @throws {FrodoError} if the value is not one name; the message names the part and never holds the value
 */
function assertPartId(value: unknown, what: string): asserts value is string {
  if (typeof value !== 'string' || !isRequestSegment(value)) {
    throw new FrodoError(
      `The ${what} is not one name (${PART_ID_NAME_RULES}).`
    );
  }
  if (value.includes('${')) {
    throw new FrodoError(`The ${what} holds a placeholder, so it is not used.`);
  }
}

/** The members of the identity half of the file of an AI agent that this push reads, checked by {@link checkAiAgentIdentityHalf}. */
type AiAgentIdentityHalf = {
  owners?: string[];
  _privileges?: Record<string, unknown>[];
};

/**
 * Checks the identity half of the file of an AI agent (`_aiAgentIdentity`) before any request is made for the file: the half is an
 * object; the owners are a list of user names; the privileges are a list of objects, each with an id that is one name and that no
 * other privilege of the file has, with a resource that is an application name, and with groups (ids) and subjects (user names)
 * that are lists of texts, each group id one name; and the id of the identity that the file holds, when it has one, is one name. A
 * file that fails is refused whole, with an error that names the part (the number of the privilege) and never holds a value: it is
 * never half written, and nothing is guessed about a file that does not say what it means.
 * @param {unknown} identity the member `_aiAgentIdentity` of the file
 * @param {string | undefined} uidOfFile the `aiAgentIdentityUid` of the file, which is the id of the identity when the tenant gives none
 * @throws {FrodoError} if the half is malformed or holds an id that is not one name
 */
function checkAiAgentIdentityHalf(
  identity: unknown,
  uidOfFile: string | undefined
): asserts identity is AiAgentIdentityHalf {
  if (!isPlainRecord(identity)) {
    throw new FrodoError(
      'The member _aiAgentIdentity of the file is not an object.'
    );
  }
  const isTexts = (value: unknown): value is string[] =>
    Array.isArray(value) && value.every((item) => typeof item === 'string');
  if (identity['owners'] !== undefined && !isTexts(identity['owners'])) {
    throw new FrodoError(
      'The owners of the identity in the file are not a list of user names.'
    );
  }
  const privileges = identity['_privileges'];
  if (privileges !== undefined && !Array.isArray(privileges)) {
    throw new FrodoError(
      'The privileges of the identity in the file are not a list.'
    );
  }
  const first = new Map<string, number>();
  ((privileges ?? []) as unknown[]).forEach((privilege, index) => {
    const number = index + 1;
    if (!isPlainRecord(privilege)) {
      throw new FrodoError(`Privilege ${number} of the file is not an object.`);
    }
    if (typeof privilege['_id'] !== 'string' || privilege['_id'] === '') {
      throw new FrodoError(`Privilege ${number} of the file has no _id.`);
    }
    assertPartId(privilege['_id'], `id of privilege ${number} of the file`);
    const earlier = first.get(privilege['_id']);
    if (earlier !== undefined) {
      throw new FrodoError(
        `Privilege ${number} of the file has the same _id as privilege ${earlier}.`
      );
    }
    first.set(privilege['_id'], number);
    if (
      privilege['resource'] !== undefined &&
      typeof privilege['resource'] !== 'string'
    ) {
      throw new FrodoError(
        `The resource of privilege ${number} of the file is not an application name.`
      );
    }
    for (const member of ['subjects', 'subjectGroups']) {
      if (privilege[member] !== undefined && !isTexts(privilege[member])) {
        throw new FrodoError(
          `The ${member} of privilege ${number} of the file are not a list of texts.`
        );
      }
    }
    for (const group of (privilege['subjectGroups'] ?? []) as string[]) {
      assertPartId(group, `group id of privilege ${number} of the file`);
    }
  });
  if (uidOfFile !== undefined) {
    assertPartId(uidOfFile, 'AI agent identity id of the file');
  }
}

/**
 * The values of a field of the managed objects that have given ids, found with as few requests as possible: one request for each
 * chunk of the ids, whatever the number of agents that name them.
 * @param {string} type the managed object type
 * @param {string} field the field that holds the name (`userName` or `name`)
 * @param {string[]} ids the ids, without repeats
 * @param {State} state the state
 * @returns {Promise<Map<string, string>>} the name of each id that exists
 */
async function readNamesByIds({
  type,
  field,
  ids,
  state,
}: {
  type: string;
  field: string;
  ids: string[];
  state: State;
}): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  const quoted = (text: string) => JSON.stringify(text);
  for (let start = 0; start < ids.length; start += 40) {
    const chunk = ids.slice(start, start + 40);
    for (const object of await queryManagedObjects({
      type,
      filter: chunk.map((id) => `_id eq ${quoted(id)}`).join(' or '),
      fields: ['_id', field],
      state,
    })) {
      const name = object[field];
      if (typeof name === 'string' && name !== '') {
        names.set(object._id, name);
      }
    }
  }
  return names;
}

/**
 * The ids of the managed objects that have given names, for a push: for each name, every id that has it. A name that matches no
 * object has no id and a name that matches several has several: the caller decides what that is, nothing is guessed. A name
 * matches by equality, character for character (the query that finds the candidates may ignore case, and a candidate whose name
 * differs is not an answer).
 * @param {string} type the managed object type
 * @param {string} field the field that holds the name
 * @param {string[]} names the names
 * @param {State} state the state
 * @returns {Promise<Map<string, string[]>>} the ids of each name, in the order of the names
 */
async function readIdsByNames({
  type,
  field,
  names,
  state,
}: {
  type: string;
  field: string;
  names: string[];
  state: State;
}): Promise<Map<string, string[]>> {
  const found = new Map<string, string[]>(names.map((name) => [name, []]));
  // no user or application has a control character in its name, and a name that has one is never sent in a query: it matches none
  const unique = [...new Set(names)].filter((name) => !/\p{Cc}/u.test(name));
  for (let start = 0; start < unique.length; start += 40) {
    const chunk = unique.slice(start, start + 40);
    for (const object of await queryManagedObjects({
      type,
      filter: chunk
        .map((name) => `${field} eq ${JSON.stringify(name)}`)
        .join(' or '),
      fields: ['_id', field],
      state,
    })) {
      const ids = found.get(object[field] as string);
      if (ids && !ids.includes(object._id)) ids.push(object._id);
    }
  }
  return found;
}

/**
 * Find the users of the realm by their names, for a push.
 * @param {object} params structured and named parameters
 * @param {string[]} params.names the `userName` of each user
 * @param {State} params.state state object
 * @returns {Promise<Map<string, string[]>>} for each name, the ids of the users that have it: none when no user has it, several when more than one does
 * @throws {FrodoError} if the users cannot be queried
 */
export async function resolveUserIdsByName({
  names,
  state,
}: {
  names: string[];
  state: State;
}): Promise<Map<string, string[]>> {
  try {
    return await readIdsByNames({
      type: aiAgentManagedTypes(state).user,
      field: 'userName',
      names,
      state,
    });
  } catch (error) {
    throw new FrodoError(
      `Error finding the users of the ${getCurrentRealmName(state) + ' realm'} by their names`,
      error
    );
  }
}

/**
 * Find the applications of the realm by their names, for a push: applications are matched by name, as everywhere else in the
 * library, and never by the id that a tenant minted.
 * @param {object} params structured and named parameters
 * @param {string[]} params.names the name of each application
 * @param {State} params.state state object
 * @returns {Promise<Map<string, string[]>>} for each name, the ids of the applications that have it: none when no application has it, several when more than one does
 * @throws {FrodoError} if the applications cannot be queried
 */
export async function resolveApplicationIdsByName({
  names,
  state,
}: {
  names: string[];
  state: State;
}): Promise<Map<string, string[]>> {
  try {
    return await readIdsByNames({
      type: aiAgentManagedTypes(state).application,
      field: 'name',
      names,
      state,
    });
  } catch (error) {
    throw new FrodoError(
      `Error finding the applications of the ${getCurrentRealmName(state) + ' realm'} by their names`,
      error
    );
  }
}

/**
 * Say whether the realm offers AI agents, without installing or repairing anything: `absent` when the realm does not list the
 * agent type, `closed` when it lists it and the platform answers 501 to the list (the feature of the realm is not enabled),
 * `open` otherwise. It asks the realm for its agent types (kept for the life of the process) and, when the type is listed, for the
 * list of the AI agents.
 * @param {object} params structured and named parameters
 * @param {State} params.state state object
 * @returns {Promise<'absent' | 'closed' | 'open'>} the state of the type in the realm
 * @throws {FrodoError} if the realm cannot be asked
 */
export async function readAiAgentTypeState({
  state,
}: {
  state: State;
}): Promise<'absent' | 'closed' | 'open'> {
  try {
    if (!(await isAgentTypeOffered({ agentType: AI_AGENT_TYPE, state }))) {
      return 'absent';
    }
    try {
      await _getAgentsByType({ agentType: AI_AGENT_TYPE, state });
      return 'open';
    } catch (error) {
      if (httpStatusBelow(error) === 501) return 'closed';
      throw error;
    }
  } catch (error) {
    throw new FrodoError(
      `Error finding out whether the ${getCurrentRealmName(state) + ' realm'} offers AI agents`,
      error
    );
  }
}

/** What the file of an AI agent holds of a privilege: the members that the privilege has of its own, with names for references. */
type AiAgentPrivilegeFile = {
  _id: string;
  description?: string;
  permissions?: unknown;
  resource?: string;
  subjectGroups?: string[];
  subjects?: string[];
};

/**
 * Make the file object of one AI agent: the object of Access Management as it answered, and, when the agent has an identity, the
 * member `_aiAgentIdentity` with the owners and the privileges of the identity. Pure. A user and an application are named, and the
 * arrays that the tenant answers in no stable order are sorted; what the tenant derives and mints (the virtual members, the edges
 * and the mirror of the attributes of the agent) is left out.
 * @param {AgentSkeleton} agent the object of Access Management, as `readAgentByTypeAndId` gives it
 * @param {Record<string, unknown> | undefined} identity the identity of the agent, as the list of the identities gives it
 * @param {Record<string, unknown>[]} privileges the privileges of the identity, as the list of the privileges gives them
 * @param {Map<string, string>} users the `userName` of each user id that is known
 * @param {Map<string, string>} applications the name of each application id that is known
 * @returns {{ object: Record<string, unknown>; missing: { users: boolean; applications: boolean } }} the object, and whether a user or an application that it names could not be named
 */
function aiAgentFileObject({
  agent,
  identity,
  privileges,
  users,
  applications,
}: {
  agent: AgentSkeleton;
  identity?: Record<string, unknown>;
  privileges: Record<string, unknown>[];
  users: Map<string, string>;
  applications: Map<string, string>;
}): {
  object: Record<string, unknown>;
  missing: { users: boolean; applications: boolean };
} {
  const missing = { users: false, applications: false };
  const namesOf = (
    ids: string[],
    names: Map<string, string>,
    what: 'users' | 'applications'
  ): string[] =>
    ids
      .map((id) => {
        const name = names.get(id);
        if (name === undefined) missing[what] = true;
        return name;
      })
      .filter((name): name is string => name !== undefined)
      .sort(compareOrdinal);
  const uid = resolveAiAgentIdentityUid(agent['aiAgentIdentityUid']);
  const object: Record<string, unknown> = {
    ...cloneDeep(agent),
    ...(uid === undefined ? {} : { aiAgentIdentityUid: uid }),
  };
  if (identity === undefined) return { object, missing };
  const owners = namesOf(refIds(identity['owners']), users, 'users');
  const files: AiAgentPrivilegeFile[] = [];
  for (const privilege of privileges) {
    if (typeof privilege._id !== 'string') continue;
    const file: AiAgentPrivilegeFile = { _id: privilege._id };
    if (typeof privilege['description'] === 'string') {
      file.description = privilege['description'];
    }
    if (
      privilege['permissions'] !== undefined &&
      privilege['permissions'] !== null
    ) {
      file.permissions = cloneDeep(privilege['permissions']);
    }
    const resource = refId(privilege['resource']);
    if (resource !== undefined) {
      const [name] = namesOf([resource], applications, 'applications');
      if (name !== undefined) file.resource = name;
    }
    const groups = refIds(privilege['subjectGroups']).sort(compareOrdinal);
    if (groups.length > 0) file.subjectGroups = groups;
    const subjects = namesOf(refIds(privilege['subjects']), users, 'users');
    if (subjects.length > 0) file.subjects = subjects;
    files.push(file);
  }
  files.sort((a, b) => compareOrdinal(a._id, b._id));
  object['_aiAgentIdentity'] = {
    ...(owners.length > 0 ? { owners } : {}),
    _privileges: files,
  };
  return { object, missing };
}

/**
 * Read the AI agents of the realm that the state is set to, for a file set. The ids come from the list of the agents, or are the
 * ones that were given and then no list is read. Each agent is read by its id, once, in the shape that a single read gives (the
 * list answers a shape of its own, so the realm-wide and the one-id read give one file). On Cloud and ForgeOps the identities
 * and the privileges are read for all of them together, whatever their number: the two schemas and the two lists, one request each
 * after the first read of the process, and only when an agent has an identity. The users and the applications that the identities
 * and the privileges point to are named, with one request for each chunk of them. Nothing is installed or repaired: a realm that
 * does not list the type is `absent`, and one that lists it and answers 501 is `closed`, and both have no agent and no error.
 * @param {object} params structured and named parameters
 * @param {string[]} params.ids Optional. The ids to read; every AI agent of the realm when it is left out
 * @param {State} params.state state object
 * @returns {Promise<{ typeState: 'absent' | 'closed' | 'open'; agents: Record<string, unknown>[]; failed: RealmObjectFailure[] }>} the state of the type, the file object of each agent that was read, and what could not be read, or was read with something missing, each with a reason that holds no id
 * @throws {FrodoError} if the list of the agents or the identities and privileges cannot be read
 */
export async function readAiAgentsOfRealm({
  ids,
  state,
}: {
  ids?: string[];
  state: State;
}): Promise<{
  typeState: 'absent' | 'closed' | 'open';
  agents: Record<string, unknown>[];
  failed: RealmObjectFailure[];
}> {
  const failed: RealmObjectFailure[] = [];
  // an id that was asked for and is not one name is refused before any request, and with nothing left to ask for nothing is requested
  let asked: string[] = [];
  if (ids !== undefined) {
    asked = [...new Set(ids)].filter((id) => {
      const refusal = refusalOfListId(id, '');
      if (refusal) {
        failed.push({ kind: 'refused', id, message: refusal.message });
      }
      return !refusal;
    });
    if (asked.length === 0) return { typeState: 'open', agents: [], failed };
  }
  try {
    if (!(await isAgentTypeOffered({ agentType: AI_AGENT_TYPE, state }))) {
      return { typeState: 'absent', agents: [], failed };
    }
    if (ids === undefined) {
      try {
        asked = (
          await _getAgentsByType({ agentType: AI_AGENT_TYPE, state })
        ).result
          .map((agent) => agent._id)
          .filter((id) => typeof id === 'string');
      } catch (error) {
        if (httpStatusBelow(error) === 501) {
          return { typeState: 'closed', agents: [], failed };
        }
        throw error;
      }
    }
    const agents: AgentSkeleton[] = [];
    for (const id of asked) {
      // a request is never sent for an id that is not one name: it is the finding that the split would give for it
      const refusal = refusalOfListId(id, '');
      if (refusal) {
        failed.push({ kind: 'refused', id, message: refusal.message });
        continue;
      }
      try {
        agents.push(
          await readAgentByTypeAndId({
            agentType: AI_AGENT_TYPE,
            agentId: id,
            state,
          })
        );
      } catch (error) {
        // the realm lists the type and its gate is closed: no AI agent can be read in it
        if (httpStatusBelow(error) === 501) {
          return { typeState: 'closed', agents: [], failed: [] };
        }
        failed.push({
          id,
          message: `it could not be read from the tenant${statusWords(error)}`,
        });
      }
    }
    const identities: Record<string, unknown>[] = [];
    const privileges: Record<string, unknown>[] = [];
    if (
      hasAiAgentIdentity(state) &&
      agents.some((agent) =>
        resolveAiAgentIdentityUid(agent['aiAgentIdentityUid'])
      )
    ) {
      const types = aiAgentManagedTypes(state);
      const identitySchema = await readManagedObjectSchema({
        type: types.identity,
        state,
      });
      identities.push(
        ...(await readManagedObjects({
          type: types.identity,
          fields: identitySchema
            ? Object.keys(identitySchema.properties)
            : ['*'],
          state,
        }))
      );
      const privilegeSchema = await readManagedObjectSchema({
        type: types.privilege,
        state,
      });
      privileges.push(
        ...(await queryManagedObjects({
          type: types.privilege,
          fields: privilegeSchema
            ? Object.keys(privilegeSchema.properties)
            : ['*'],
          state,
        }))
      );
    }
    const joined = agents.map((agent) => {
      const uid = resolveAiAgentIdentityUid(agent['aiAgentIdentityUid']);
      const identity = identities.find((candidate) => candidate._id === uid);
      return { agent, identity };
    });
    const userIds = new Set<string>();
    const applicationIds = new Set<string>();
    for (const { identity } of joined) {
      if (!identity) continue;
      refIds(identity['owners']).forEach((id) => userIds.add(id));
      for (const privilege of privileges) {
        if (privilege['agentID'] !== identity._id) continue;
        refIds(privilege['subjects']).forEach((id) => userIds.add(id));
        const resource = refId(privilege['resource']);
        if (resource) applicationIds.add(resource);
      }
    }
    const types = aiAgentManagedTypes(state);
    const users =
      userIds.size > 0
        ? await readNamesByIds({
            type: types.user,
            field: 'userName',
            ids: [...userIds].sort(compareOrdinal),
            state,
          })
        : new Map<string, string>();
    const applications =
      applicationIds.size > 0
        ? await readNamesByIds({
            type: types.application,
            field: 'name',
            ids: [...applicationIds].sort(compareOrdinal),
            state,
          })
        : new Map<string, string>();
    const objects: Record<string, unknown>[] = [];
    for (const { agent, identity } of joined) {
      const made = aiAgentFileObject({
        agent,
        identity,
        privileges: identity
          ? privileges.filter(
              (privilege) => privilege['agentID'] === identity._id
            )
          : [],
        users,
        applications,
      });
      objects.push(made.object);
      if (made.missing.users) {
        failed.push({
          kind: 'notice',
          id: agent._id,
          message:
            'a user that it names does not exist in the realm, so the user is not in the file',
        });
      }
      if (made.missing.applications) {
        failed.push({
          kind: 'notice',
          id: agent._id,
          message:
            'an application that a privilege names does not exist in the realm, so the privilege has no resource in the file',
        });
      }
    }
    return { typeState: 'open', agents: objects, failed };
  } catch (error) {
    throw new FrodoError(
      `Error reading the ${getCurrentRealmName(state) + ' realm'} AI agents`,
      error
    );
  }
}

/**
 * Write one privilege of an AI agent, and link it: create the privilege, or, when a privilege with the id exists, update it to what
 * the file says (the file is the truth for each privilege that it names: its description and its permissions are replaced by a
 * PUT of the privilege, and the links that the file names are set; what the tenant does with a link that the PUT leaves out has
 * not been checked against a tenant; a privilege that the file does not name is not touched and never removed). The
 * privilege is linked to its agent identity, to its application, to its groups and to its users, and the reverse links of the
 * application and the groups are made on a best effort. A link that fails is an error of the result, and does not stop the others.
 * @param {object} params structured and named parameters
 * @param {IdObjectSkeletonInterface} params.privilege the privilege as the tenant has it: its `_id`, its `description` and `permissions`, and its references, each with the id of what it points to (`agent`, `resource`, `subjectGroups` and `subjects`)
 * @param {State} params.state state object
 * @returns {Promise<{ outcome: 'created' | 'updated'; errors: FrodoError[] }>} whether the privilege was created or updated, and the links that failed
 * @throws {FrodoError} if an id of the privilege (its own, the identity, the application, a group or a user) is not one name, which is checked before any request and named by the part and never by the value; or if the privilege cannot be created or updated (only a 409 or a 412 of the create leads to the update; any other failure of the create is the failure of the privilege)
 */
export async function putAiAgentPrivilege({
  privilege,
  state,
}: {
  privilege: IdObjectSkeletonInterface;
  state: State;
}): Promise<{ outcome: 'created' | 'updated'; errors: FrodoError[] }> {
  const types = aiAgentManagedTypes(state);
  const errors: FrodoError[] = [];
  const identityId = refId(privilege['agent']);
  // every id that goes into a path or a reference is checked before the first request, and no message of the check holds an id
  assertPartId(privilege._id, 'privilege id');
  if (identityId !== undefined)
    assertPartId(identityId, 'AI agent identity id');
  const checked = (id: string | undefined, what: string): void => {
    if (id !== undefined) assertPartId(id, what);
  };
  checked(refId(privilege['resource']), 'application id of the privilege');
  refIds(privilege['subjectGroups']).forEach((id) =>
    checked(id, 'group id of the privilege')
  );
  refIds(privilege['subjects']).forEach((id) =>
    checked(id, 'user id of the privilege')
  );
  try {
    if (identityId === undefined) {
      throw new FrodoError('The privilege names no AI agent identity.');
    }
    const schema = await readManagedObjectSchema({
      type: types.privilege,
      options: { excludeVirtual: true, excludeRelationships: true },
      state,
    });
    // what the privilege has of its own, with the reference to its agent that the IDM policy requires when one is written
    const moData: IdObjectSkeletonInterface = { _id: privilege._id };
    for (const [member, value] of Object.entries(privilege)) {
      if (schema.properties[member]) moData[member] = cloneDeep(value);
    }
    moData['agent'] = {
      _ref: `managed/${types.identity}/${identityId}`,
      _refResourceCollection: `managed/${types.identity}`,
      _refResourceId: identityId,
    };
    let outcome: 'created' | 'updated' = 'created';
    try {
      await createManagedObject({
        type: types.privilege,
        id: privilege._id,
        moData,
        state,
      });
    } catch (error) {
      if (!isAlreadyExistsError(error)) throw error;
      outcome = 'updated';
      await _putManagedObject({
        type: types.privilege,
        id: privilege._id,
        moData,
        state,
      });
    }
    const link = async (
      field: string,
      target: RelationshipTarget | RelationshipTarget[],
      part: string
    ) => {
      try {
        await replaceRelationship({
          type: types.privilege,
          id: privilege._id,
          field,
          target,
          state,
        });
      } catch (error) {
        errors.push(
          new FrodoError(
            `Error linking privilege ${privilege._id} to its ${part}`,
            error
          )
        );
        return false;
      }
      return true;
    };
    await link(
      'agent',
      { type: types.identity, id: identityId },
      'AI agent identity'
    );
    const resource = refId(privilege['resource']);
    if (resource !== undefined) {
      if (
        await link(
          'resource',
          { type: types.application, id: resource },
          'application'
        )
      ) {
        try {
          await addRelationship({
            type: types.application,
            id: resource,
            field: 'aiagentprivileges',
            target: { type: types.privilege, id: privilege._id },
            state,
          });
        } catch {
          debugMessage({
            message: `AgentOps.putAiAgentPrivilege: the reverse link of the application of privilege ${privilege._id} failed`,
            state,
          });
        }
      }
    }
    const groups = refIds(privilege['subjectGroups']);
    if (groups.length > 0) {
      if (
        await link(
          'subjectGroups',
          groups.map((id) => ({ type: types.group, id })),
          'groups'
        )
      ) {
        for (const id of groups) {
          try {
            await addRelationship({
              type: types.group,
              id,
              field: 'aiagentprivileges',
              target: { type: types.privilege, id: privilege._id },
              state,
            });
          } catch {
            debugMessage({
              message: `AgentOps.putAiAgentPrivilege: the reverse link of a group of privilege ${privilege._id} failed`,
              state,
            });
          }
        }
      }
    }
    const subjects = refIds(privilege['subjects']);
    if (subjects.length > 0) {
      await link(
        'subjects',
        subjects.map((id) => ({ type: types.user, id })),
        'users'
      );
    }
    return { outcome, errors };
  } catch (error) {
    throw new FrodoError(
      `Error writing privilege ${privilege._id} of AI agent identity ${identityId}`,
      error
    );
  }
}

/** The ids that a push found for the names of the users and the applications of the files of one realm, kept for the realm. */
type AiAgentNamesCache = {
  users: Map<string, string[]>;
  applications: Map<string, string[]>;
  /** What stopped a lookup that the step before the writes made: each file of the realm then fails with it, and the query is not repeated. */
  failures?: { users?: unknown; applications?: unknown };
};

/**
 * The ids of the names that are not known yet, found with one request for each kind, and put into the cache.
 * @param {Map<string, string[]>} known what is known: the ids of each name asked for earlier
 * @param {string[]} names the names that the file needs
 * @param {(names: string[]) => Promise<Map<string, string[]>>} resolve finds the ids of names
 * @param {unknown} failure Optional. What stopped the lookup of these names before: it is thrown instead of asking again
 */
async function knowNames(
  known: Map<string, string[]>,
  names: string[],
  resolve: (names: string[]) => Promise<Map<string, string[]>>,
  failure?: unknown
): Promise<void> {
  const unknown = [...new Set(names)].filter((name) => !known.has(name));
  if (unknown.length === 0) return;
  if (failure !== undefined) throw failure;
  for (const [name, ids] of await resolve(unknown)) known.set(name, ids);
}

/**
 * The one id that a name stands for, or the error that says why there is none: the name of the user or the application is in the
 * message, and nothing is guessed.
 * @param {Map<string, string[]>} known what is known: the ids of each name
 * @param {string} name the name
 * @param {string} what what the name is, for the message (`user`, `application`)
 * @returns {string | FrodoError} the id, or the error
 */
function idOfName(
  known: Map<string, string[]>,
  name: string,
  what: 'user' | 'application'
): string | FrodoError {
  const ids = known.get(name) ?? [];
  if (ids.length === 1) {
    // the id comes from the tenant and goes into a path and a reference: it is checked, and never echoed
    try {
      assertPartId(
        ids[0],
        `id that the ${what} '${shownName(name)}' stands for`
      );
    } catch (error) {
      return error as FrodoError;
    }
    return ids[0];
  }
  return new FrodoError(
    ids.length === 0
      ? `The ${what} '${shownName(name)}' matches no ${what} of the realm, so it is not linked.`
      : `The ${what} '${shownName(name)}' matches more than one ${what} of the realm, so it is not linked.`
  );
}

/**
 * The names of the users and the applications that the identity half of a file asks for, in the order that a write finds them:
 * the owners, then the subjects of each privilege, and the resource of each privilege. Without repeats.
 * @param {AiAgentIdentityHalf} half the identity half of a file, which was checked
 * @returns {{ users: string[]; applications: string[] }} the names
 */
function namesOfIdentityHalf(half: AiAgentIdentityHalf): {
  users: string[];
  applications: string[];
} {
  const privileges = half._privileges ?? [];
  const texts = (value: unknown): string[] =>
    Array.isArray(value)
      ? value.filter((v): v is string => typeof v === 'string')
      : [];
  return {
    users: [
      ...new Set([
        ...(half.owners ?? []),
        ...privileges.flatMap((p) => texts(p['subjects'])),
      ]),
    ],
    applications: [
      ...new Set(
        privileges.flatMap((p) =>
          typeof p['resource'] === 'string' ? [p['resource']] : []
        )
      ),
    ],
  };
}

/**
 * Find the ids of all the names that the files of a realm ask for, before the first write of the realm: the distinct user names
 * and application names of every file whose identity half is well formed, one request for each kind and each chunk of 40 names
 * (not one for each file). What cannot be found is kept in the cache, and each file that needs it fails with it. A realm that has
 * no identity (a classic deployment), and a file without an identity half, ask for nothing.
 * @param {Record<string, unknown>[]} objects the objects of the files of the realm that can be used
 * @param {AiAgentNamesCache} names the cache of the realm, which the call adds to
 * @param {State} state the state, set to the realm
 */
async function knowNamesOfRealm(
  objects: Record<string, unknown>[],
  names: AiAgentNamesCache,
  state: State
): Promise<void> {
  if (!hasAiAgentIdentity(state)) return;
  const users: string[] = [];
  const applications: string[] = [];
  for (const object of objects) {
    const half: unknown = object['_aiAgentIdentity'];
    if (half === undefined) continue;
    try {
      // a file of another `_type`, or whose `_type` is no object, is refused when it is written: nothing of it is asked for
      const declared = declaredAgentType(object);
      if (declared !== undefined && declared !== AI_AGENT_TYPE) continue;
    } catch {
      continue;
    }
    try {
      checkAiAgentIdentityHalf(
        half,
        resolveAiAgentIdentityUid(object['aiAgentIdentityUid'])
      );
    } catch {
      // the file fails its own check when it is written, and asks for nothing
      continue;
    }
    const asked = namesOfIdentityHalf(half);
    users.push(...asked.users);
    applications.push(...asked.applications);
  }
  names.failures ??= {};
  try {
    await knowNames(names.users, users, (unknown) =>
      resolveUserIdsByName({ names: unknown, state })
    );
  } catch (error) {
    names.failures.users = error;
  }
  try {
    await knowNames(names.applications, applications, (unknown) =>
      resolveApplicationIdsByName({ names: unknown, state })
    );
  } catch (error) {
    names.failures.applications = error;
  }
}

/**
 * Write one AI agent from the object of its file: the object of Access Management first (a PUT, whose answer says the id of the
 * identity), then each privilege of the file, and then the owners. The users and the applications that the file names are found
 * by name in the realm, with one request for each kind for all the names of the file that are not known yet (the push of the
 * files of a realm finds the names of all its files before the first write, so this finds nothing more). The identity half of the
 * file is checked whole before the first request: it is an object, its privileges have one id each that is one name and that no
 * other privilege has, its groups are ids that are one name, and a file that fails is refused with no request (an id such as
 * `../../config/x` reaches no request). The identity that the tenant answered for the write is the one that is linked, never the
 * one of the file (a file from another tenant names an identity that this tenant does not have). Whatever fails after
 * the object of Access Management was written is an error of a part, and the others are still written: the object stands, and
 * every error is collected and thrown together at the end, each naming its part. A privilege that the file names is created or
 * updated to what the file says; a privilege that it does not name, and an owner that it does not name, are left as they are.
 * @param {object} params structured and named parameters
 * @param {string} params.id the id of the AI agent, as its file holds it
 * @param {Record<string, unknown>} params.object the object of the file, with its placeholders filled: the object of Access Management, and `_aiAgentIdentity` with `owners` and `_privileges` when the agent has an identity
 * @param {AiAgentNamesCache} params.names Optional. What an earlier call found for the names of the users and the applications, which the call adds to
 * @param {State} params.state state object
 * @returns {Promise<AgentSkeleton>} the object of Access Management as the tenant answered the write
 * @throws {FrodoError} if the object of Access Management cannot be written, or a part of the identity cannot (the agent is stored then, and the error names each part that failed)
 */
export async function importAiAgentConfig({
  id,
  object,
  names = { users: new Map(), applications: new Map() },
  state,
}: {
  id: string;
  object: Record<string, unknown>;
  names?: AiAgentNamesCache;
  state: State;
}): Promise<AgentSkeleton> {
  const type = declaredAgentType(object);
  if (type !== undefined && type !== AI_AGENT_TYPE) {
    throw new FrodoError(
      `The _type of the file is not the agent type ${AI_AGENT_TYPE}.`
    );
  }
  const body = withoutOperationalAttributes(object);
  const identity: unknown = body['_aiAgentIdentity'];
  delete body['_aiAgentIdentity'];
  // a member that only the result of `createAIAgent` has, and never an object of Access Management
  delete body['_provisioningStatus'];
  // the identity half is checked whole, and the ids in it are one name each, before the first request: a malformed file is not
  // written in part, and an id such as `../../config/x` reaches no request
  if (identity !== undefined) {
    checkAiAgentIdentityHalf(
      identity,
      resolveAiAgentIdentityUid(body['aiAgentIdentityUid'])
    );
  }
  if (type === undefined) body._type = { _id: AI_AGENT_TYPE };
  const written = await updateAIAgent({
    agentId: id,
    agentData: body as AgentSkeleton,
    includeAgentIdentity: false,
    state,
  });
  if (identity === undefined) return written;
  const half = identity as AiAgentIdentityHalf;
  const errors: FrodoError[] = [];
  const parts = async (): Promise<void> => {
    if (!hasAiAgentIdentity(state)) {
      throw new FrodoError(
        'The identity of an AI agent exists on Cloud and ForgeOps only, so the owners and the privileges of the file are not written.'
      );
    }
    // the identity of the agent is the one that the tenant answered for the write, and the one of the file only when the tenant gave none
    const identityId =
      resolveAiAgentIdentityUid(written['aiAgentIdentityUid']) ??
      resolveAiAgentIdentityUid(body['aiAgentIdentityUid']);
    if (identityId === undefined) {
      throw new FrodoError(
        'The tenant gave the AI agent no identity, so the owners and the privileges of the file are not written.'
      );
    }
    assertPartId(identityId, 'AI agent identity id');
    const types = aiAgentManagedTypes(state);
    const privileges = half._privileges ?? [];
    const owners = half.owners ?? [];
    const stringsOf = (value: unknown): string[] =>
      Array.isArray(value)
        ? value.filter((v): v is string => typeof v === 'string')
        : [];
    const { users: userNames, applications: applicationNames } =
      namesOfIdentityHalf(half);
    await knowNames(
      names.users,
      userNames,
      (unknown) => resolveUserIdsByName({ names: unknown, state }),
      names.failures?.users
    );
    await knowNames(
      names.applications,
      applicationNames,
      (unknown) => resolveApplicationIdsByName({ names: unknown, state }),
      names.failures?.applications
    );
    // each reference of a name is made an id, or the error that says why not, and the others of the privilege are still linked
    const idsOf = (
      list: string[],
      known: Map<string, string[]>,
      what: 'user' | 'application'
    ) =>
      list.flatMap((name) => {
        const found = idOfName(known, name, what);
        if (found instanceof FrodoError) {
          errors.push(found);
          return [];
        }
        return [found];
      });
    for (const privilege of [...privileges].sort((a, b) =>
      compareOrdinal(String(a._id), String(b._id))
    )) {
      const resource =
        typeof privilege['resource'] === 'string'
          ? idsOf([privilege['resource']], names.applications, 'application')
          : [];
      const tenantPrivilege = {
        _id: privilege._id,
        ...(privilege['description'] === undefined
          ? {}
          : { description: privilege['description'] }),
        ...(privilege['permissions'] === undefined
          ? {}
          : { permissions: privilege['permissions'] }),
        agent: { _refResourceId: identityId },
        ...(resource.length > 0
          ? { resource: { _refResourceId: resource[0] } }
          : {}),
        subjectGroups: stringsOf(privilege['subjectGroups']).map((group) => ({
          _refResourceId: group,
        })),
        subjects: idsOf(
          stringsOf(privilege['subjects']),
          names.users,
          'user'
        ).map((user) => ({
          _refResourceId: user,
        })),
      };
      try {
        errors.push(
          ...(
            await putAiAgentPrivilege({
              privilege: tenantPrivilege as IdObjectSkeletonInterface,
              state,
            })
          ).errors
        );
      } catch (error) {
        errors.push(error as FrodoError);
      }
    }
    if (owners.length > 0) {
      const ownerIds = idsOf(owners, names.users, 'user');
      if (ownerIds.length > 0) {
        try {
          await replaceRelationship({
            type: types.identity,
            id: identityId,
            field: 'owners',
            target: ownerIds.map((owner) => ({ type: types.user, id: owner })),
            state,
          });
        } catch (error) {
          errors.push(
            new FrodoError(
              `Error linking AI agent identity ${identityId} to its owners`,
              error
            )
          );
        }
      }
    }
  };
  try {
    await parts();
  } catch (error) {
    errors.push(error as FrodoError);
  }
  if (errors.length > 0) {
    throw new FrodoError(
      `The AI agent was written, but ${errors.length === 1 ? 'a part' : `${errors.length} parts`} of it failed: ${errors
        .map((e) => e.getCombinedMessage())
        .join(' | ')}`,
      errors
    );
  }
  return written;
}

/**
 * Split the AI agents that a tenant answered into a file set: one file for each AI agent in the folder of its realm (see
 * `pullAiAgentsConfig`). Pure: it reads no tenant and no file, and prints nothing. What it is given is what `readAiAgentsOfRealm`
 * gives: the object of Access Management and the member `_aiAgentIdentity` with names for users and applications.
 * @param {Record<string, unknown[]>} agents the file objects of each realm; they are not changed
 * @param {RealmOverrides} overrides Optional. The overrides of the AI agents, for each realm
 * @returns {PullResult} the file set, and the findings (the ids are `<realm folder>/<id>`)
 */
export function splitAiAgentsConfig({
  agents,
  overrides,
}: {
  agents: Record<string, unknown[]>;
  overrides?: RealmOverrides;
}): PullResult {
  return splitRealmList({
    answers: Object.entries(agents).map(([realm, objects]) => ({
      realm,
      read: { lists: [{ objects: plainObjects(objects) }] },
    })),
    specOf: aiAgentsSpecOf,
    keepRev: false,
    keepModifiedProperties: true,
    overrides: plainRealmOverrides(overrides),
    afterOverrides: redactKeySetsAfterOverrides(),
  });
}

/**
 * Merge a file set back into the AI agents of every realm that it has a folder for: the `.json` files of the folder of each
 * realm are read, in the order of their paths, and nothing else is listed or read. The id of an AI agent is the `_id` that its file
 * holds, never the name of the file. A file that cannot be used is a result of its own with its path and the error, which never
 * holds the id that the file holds. Pure but for what the reader reads.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} realm Optional. The one realm to read; every realm that the file set has a folder for when it is left out
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<Record<string, ListRead[]>>} the files of each realm, with the object of each file that could be used
 * @throws {FrodoError} if the reader cannot list the folder `realms`
 */
export async function mergeAiAgentsConfig({
  reader,
  realm,
  state,
}: {
  reader: FileSetReader;
  realm?: string;
  state: State;
}): Promise<Record<string, ListRead[]>> {
  const merged: [string, ListRead[]][] = [];
  for (const files of await mergeRealmList({
    reader,
    realm,
    specOf: aiAgentsSpecOf,
    fillValuesOf: keySetFillValues,
    state,
  })) {
    merged.push([files.realm, files.lists.flatMap((list) => list.reads)]);
  }
  return Object.fromEntries(merged);
}

/**
 * Pull the AI agents: for every realm that is visited, read the AI agents of the realm (`readAiAgentsOfRealm`, in the realm) and
 * split them. A realm that does not list the type, or lists it and has its feature closed, is a finding of the kind `notice` and
 * owns no folder; the pull never enables the feature or repairs it. A read that fails is the finding of its realm.
 * @param {string} realm Optional. The one realm to pull; every realm of the deployment when it is left out
 * @param {Record<string, string[]>} select Optional. The ids of the AI agents to read, for each realm
 * @param {RealmOverrides} overrides Optional. The overrides of the AI agents, for each realm
 * @param {State} state the state
 * @returns {Promise<PullResult>} the file set, and the findings
 */
export async function pullAiAgentsConfig({
  realm,
  select,
  overrides,
  state,
}: {
  realm?: string;
  select?: Record<string, string[]>;
  overrides?: RealmOverrides;
  state: State;
}): Promise<PullResult> {
  return readAndSplitRealmList({
    realm,
    selectedRealms: select === undefined ? undefined : Object.keys(select),
    realmNames: async () =>
      (await getRealms({ state })).map((r) => listedRealm(r) as string),
    readRealm: async (visit) => {
      const named = selectedIds(select, visit);
      // nothing is asked for in this realm: nothing is requested
      if (named?.length === 0) return { lists: [{ objects: [] }] };
      const read = await readAiAgentsOfRealm({ ids: named, state });
      if (read.typeState !== 'open') {
        const refused = new Set(read.failed.map((failure) => failure.id));
        return named === undefined
          ? { offered: false }
          : {
              offered: false,
              failed: [
                ...read.failed,
                ...named
                  .filter((id) => !refused.has(id))
                  .map((id) => ({
                    id,
                    message: 'its realm does not offer this type of object',
                  })),
              ],
            };
      }
      return {
        lists: [{ objects: plainObjects(read.agents), failed: read.failed }],
      };
    },
    specOf: aiAgentsSpecOf,
    keepRev: false,
    keepModifiedProperties: true,
    overrides: plainRealmOverrides(overrides),
    afterOverrides: redactKeySetsAfterOverrides(),
    partial: select !== undefined,
    state,
  });
}

/**
 * Push the AI agents: merge the files of the folder of every realm and write each AI agent with `importAiAgentConfig`, one after
 * the other, in the order of the ids. A realm that does not list the type receives nothing; a realm that lists it and has its
 * feature closed fails with an error that says so, and nothing is enabled or repaired. The users and the applications that the files
 * of a realm name are found by name before the first write of the realm, with one request for each kind and each chunk of 40
 * distinct names for all the files of the realm (a realm's ids are never used for another realm). The push takes no result
 * callback: the outcomes say how it ended.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} realm Optional. The one realm to push; every realm that the file set has a folder for when it is left out
 * @param {State} state the state
 * @returns {Promise<PushOutcome[]>} one outcome for each file
 * @throws {FrodoError} if the reader cannot list the folder `realms`
 */
export async function pushAiAgentsConfig({
  reader,
  realm,
  state,
}: {
  reader: FileSetReader;
  realm?: string;
  state: State;
}): Promise<PushOutcome[]> {
  // the ids that a push found for the names of a realm, kept for the realm and never shared between realms
  const namesOfRealms = new Map<string, AiAgentNamesCache>();
  const cacheOf = (visit: string): AiAgentNamesCache => {
    if (!namesOfRealms.has(visit)) {
      namesOfRealms.set(visit, { users: new Map(), applications: new Map() });
    }
    return namesOfRealms.get(visit) as AiAgentNamesCache;
  };
  return mergeAndWriteRealmList({
    reader,
    realm,
    specOf: aiAgentsSpecOf,
    fillValuesOf: keySetFillValues,
    isOffered: async () => {
      const typeState = await readAiAgentTypeState({ state });
      if (typeState === 'closed') {
        throw new FrodoError(
          'The realm lists AI agents, but the feature is not enabled in it.'
        );
      }
      return typeState === 'open';
    },
    state,
    beforeWrites: async ({ realm: visit, objects }) => {
      await knowNamesOfRealm(
        objects.map(({ object }) => object),
        cacheOf(visit),
        state
      );
    },
    write: async ({ realm: visit, id, object }) =>
      importAiAgentConfig({
        id,
        object,
        names: cacheOf(visit),
        state,
      }),
  });
}
