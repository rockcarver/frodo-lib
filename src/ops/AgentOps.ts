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
import Constants from '../shared/Constants';
import { State } from '../shared/State';
import {
  createProgressIndicator,
  debugMessage,
  stopProgressIndicator,
  updateProgressIndicator,
} from '../utils/Console';
import { getMetadata } from '../utils/ExportImportUtils';
import { getCurrentRealmName } from '../utils/ForgeRockUtils';
import { cloneDeep } from '../utils/JsonUtils';
import { FrodoError, isNotFoundError } from './FrodoError';
import { readAgentTypeItems } from './internal/AgentTypeHelpers';
import { keepExactMatches } from './internal/ExactMatch';
import { assertRequestSegment } from './internal/RequestPathIds';
import {
  addRelationship,
  createManagedObject,
  queryManagedObjects,
  queryRelatedManagedObjects,
  readManagedObject,
  readManagedObjects,
  replaceRelationship,
} from './ManagedObjectOps';
import { readManagedObjectSchema } from './ManagedObjectSchemaOps';
import { type ExportMetaData, type ResultCallback } from './OpsTypes';

export type Agent = {
  /**
   * Read all agent types. Agent types that have their own module (OAuth2 clients, trusted JWT issuers, CIMD profiles) are not part of the answer; see `frodo.oauth2oidc`.
   * @param {boolean} refreshCache true to ask the server again and replace the cached list of the realm. Default: false.
   * @returns {Promise<AgentType[]>} a promise that resolves to an array of agent type strings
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
   * Read all agents. At realm level, agent types that have their own module (OAuth2 clients, trusted JWT issuers, CIMD profiles) are not included; see `frodo.oauth2oidc`.
   * @param {boolean} globalConfig true if global agent is the target of the operation, false otherwise. Default: false.
   * @returns {Promise<AgentSkeleton[]>} a promise that resolves to an array of agent objects
   */
  readAgents(globalConfig: boolean): Promise<AgentSkeleton[]>;
  /**
   * Read agent. At realm level, agent types that have their own module (OAuth2 clients, trusted JWT issuers, CIMD profiles) are not searched: an agent of such a type is not found; see `frodo.oauth2oidc`.
   * @param {string} agentId agent id/name
   * @param {boolean} globalConfig true if global agent is the target of the operation, false otherwise. Default: false.
   * @returns {Promise<AgentSkeleton>} a promise that resolves to an agent object
   */
  readAgent(agentId: string, globalConfig: boolean): Promise<AgentSkeleton>;
  /**
   * Delete all agents. Agent types that have their own module (OAuth2 clients, trusted JWT issuers, CIMD profiles) are not deleted; see `frodo.oauth2oidc`.
   * @param {ResultCallback<AgentSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every delete is passed to it as it happens (a failed delete as an error that names the agent) and a failed delete does not throw. Without it, the failures are collected and thrown as one error after every agent was tried. Failing to read the agents always throws.
   * @throws {FrodoError} An agent that the tenant lists with an id that is not one name is not deleted and counts as one that failed, as a delete that fails does: no request is sent for it.
   */
  deleteAgents(resultCallback?: ResultCallback<AgentSkeleton>): Promise<void>;
  /**
   * Delete agent. Agent types that have their own module (OAuth2 clients, trusted JWT issuers, CIMD profiles) are not searched: an agent of such a type is not found; see `frodo.oauth2oidc`.
   * @param agentId agent id/name
   * @throws {FrodoError} An agent that the tenant lists with an id that is not one name is not deleted: no delete request is sent for it.
   */
  deleteAgent(agentId: string): Promise<void>;
  /**
   * Export all agents. The response can be saved to file as is. At realm level, agent types that have their own module (OAuth2 clients, trusted JWT issuers, CIMD profiles) are not included; see `frodo.oauth2oidc`.
   * @param {boolean} globalConfig true if global agent is the target of the operation, false otherwise. Default: false.
   * @returns {Promise<AgentExportInterface>} Promise resolving to an AgentExportInterface object.
   */
  exportAgents(globalConfig: boolean): Promise<AgentExportInterface>;
  /**
   * Export agent. The response can be saved to file as is. At realm level, agent types that have their own module (OAuth2 clients, trusted JWT issuers, CIMD profiles) are not searched: an agent of such a type is not found; see `frodo.oauth2oidc`.
   * @param agentId agent id/name
   * @param {boolean} globalConfig true if global agent is the target of the operation, false otherwise. Default: false.
   * @returns {Promise<AgentExportInterface>} Promise resolving to an AgentExportInterface object.
   */
  exportAgent(
    agentId: string,
    globalConfig: boolean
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
    globalConfig: boolean,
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
    globalConfig: boolean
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
   * @throws {FrodoError} An agent that the tenant lists with an id that is not one name is not deleted and counts as one that failed, as a delete that fails does: no request is sent for it.
   */
  deleteIdentityGatewayAgents(
    resultCallback?: ResultCallback<AgentSkeleton>
  ): Promise<void>;
  /**
   * Delete identity gateway agent
   * @param agentId agent id/name
   * @throws {FrodoError} Only an agent whose id is the given id, character for character, is deleted: if no agent has the id, or more than one has, none is deleted. An agent that the tenant lists with an id that is not one name is not deleted: no delete request is sent for it.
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
   * @throws {FrodoError} An agent that the tenant lists with an id that is not one name is not deleted and counts as one that failed, as a delete that fails does: no request is sent for it.
   */
  deleteJavaAgents(
    resultCallback?: ResultCallback<AgentSkeleton>
  ): Promise<void>;
  /**
   * Delete java agent
   * @param agentId agent id/name
   * @throws {FrodoError} Only an agent whose id is the given id, character for character, is deleted: if no agent has the id, or more than one has, none is deleted. An agent that the tenant lists with an id that is not one name is not deleted: no delete request is sent for it.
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
   * @throws {FrodoError} An agent that the tenant lists with an id that is not one name is not deleted and counts as one that failed, as a delete that fails does: no request is sent for it.
   */
  deleteWebAgents(
    resultCallback?: ResultCallback<AgentSkeleton>
  ): Promise<void>;
  /**
   * Delete web agent
   * @param agentId agent id/name
   * @throws {FrodoError} Only an agent whose id is the given id, character for character, is deleted: if no agent has the id, or more than one has, none is deleted. An agent that the tenant lists with an id that is not one name is not deleted: no delete request is sent for it.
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
   * Read AI agents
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
   * @throws {FrodoError} An agent that the tenant lists with an id that is not one name is not deleted and counts as one that failed, as a delete that fails does: no request is sent for it.
   */
  deleteAIAgents(resultCallback?: ResultCallback<AgentSkeleton>): Promise<void>;
  /**
   * Delete AI agent and agent identity and privileges
   * @param {string} agentId agent id/name
   * @throws {FrodoError} Only an agent whose id is the given id, character for character, is deleted: if no agent has the id, or more than one has, none is deleted. An agent that the tenant lists with an id that is not one name is not deleted: no delete request is sent for it.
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
   */
  readAgentGroup(groupId: string): Promise<AgentGroupSkeleton>;
  /**
   * Read all agent groups.
   * @returns {Promise<AgentGroupSkeleton[]>} a promise that resolves to an array of agent group objects
   */
  readAgentGroups(): Promise<AgentGroupSkeleton[]>;
  /**
   * Export a single agent group by id. The response can be saved to file as is.
   * @param {string} groupId Group id
   * @returns {Promise<AgentGroupExportInterface>} Promise resolving to a AgentGroupExportInterface object.
   */
  exportAgentGroup(groupId: string): Promise<AgentGroupExportInterface>;
  /**
   * Export all agent groups. The response can be saved to file as is.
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
 * through `isAgentTypeOffered`. Add a type to this list in the same change that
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
 * Read all available agent types. Agent types that have their own module (OAuth2 clients, trusted JWT issuers, CIMD profiles) are not returned; see `frodo.oauth2oidc`.
 * @param {object} params structured and named parameters
 * @param {boolean} params.refreshCache true to ask the server again and replace the cached list. Default: false.
 * @param {State} params.state the state object
 * @returns {Promise<AgentType[]>} a promise that resolves to an array of agent type ids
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
 * Get all agents. Results are sorted alphabetically. At realm level, agent types that have their own module (OAuth2 clients, trusted JWT issuers, CIMD profiles) are not included; see `frodo.oauth2oidc`.
 * @param {boolean} globalConfig true if global agent is the target of the operation, false otherwise. Default: false.
 * @returns {Promise<AgentSkeleton[]>} a promise that resolves to an array of agent objects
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
      const resolved = await _getAgents({ state, globalConfig });
      agents = agents.concat(resolved.result);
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
        if (result.status === 'fulfilled') {
          agents = agents.concat(result.value.result);
        } else {
          const error = result.reason as Error & {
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
    if (
      (error.response?.status === 403 &&
        error.response?.data?.message ===
          'This operation is not available in PingOne Advanced Identity Cloud.') ||
      error.response?.status === 404
    ) {
      return [];
    } else {
      throw new FrodoError(
        `Error reading ${getCurrentRealmName(state) + ' realm'} agents`,
        error
      );
    }
  }
}

/**
 * Get agent. At realm level, agent types that have their own module (OAuth2 clients, trusted JWT issuers, CIMD profiles) are not searched: an agent of such a type is not found; see `frodo.oauth2oidc`.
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
    throw new FrodoError(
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
 * through this one, so the id that goes into the path of the request is checked once, here: an id that is not one name is refused
 * before the request is sent, and is one failed agent where the agents are deleted one after the other.
 * @param {object} params structured and named parameters
 * @param {AgentType} params.agentType the agent type, as listed
 * @param {string} params.agentId the agent id, as listed
 * @param {State} params.state state object
 * @returns {Promise<AgentSkeleton>} the deleted agent
 * @throws {FrodoError} if the agent id is not one name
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
  assertRequestSegment(agentId, 'agent id');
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
 * Delete all agents. Agent types that have their own module (OAuth2 clients, trusted JWT issuers, CIMD profiles) are not deleted; see `frodo.oauth2oidc`.
 * @param {object} params structured and named parameters
 * @param {ResultCallback<AgentSkeleton>} params.resultCallback Optional callback to process individual results. When given, the outcome of every delete is passed to it as it happens (a failed delete as an error that names the agent) and a failed delete does not throw. Without it, the failures are collected and thrown as one error after every agent was tried.
 * @param {State} params.state state object
 * @throws {FrodoError} If the agents cannot be read (always), or if one or more agents cannot be deleted and there is no result callback.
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
    throw new FrodoError(`Error deleting agents`, error);
  }
}

/**
 * Delete agent. Agent types that have their own module (OAuth2 clients, trusted JWT issuers, CIMD profiles) are not searched: an agent of such a type is not found; see `frodo.oauth2oidc`.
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
    throw new FrodoError(
      `Error deleting ${getCurrentRealmName(state) + ' realm'} agent ${agentId}`,
      error
    );
  }
}

/**
 * Export all agents. The response can be saved to file as is. At realm level, agent types that have their own module (OAuth2 clients, trusted JWT issuers, CIMD profiles) are not included; see `frodo.oauth2oidc`.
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
    const agents = await readAgents({ state, globalConfig });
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
 * Export agent. The response can be saved to file as is. At realm level, agent types that have their own module (OAuth2 clients, trusted JWT issuers, CIMD profiles) are not searched: an agent of such a type is not found; see `frodo.oauth2oidc`.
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
    throw new FrodoError(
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
 * Get AI agents
 * @param {object} params structured and named parameters
 * @param {boolean} [params.includeAgentIdentity=true] whether to also read agent identity and privileges and merge into result (only for cloud/ForgeOps)
 * @param {State} params.state state object
 * @returns {Promise} a promise that resolves to an array of AIAgent objects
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
    const { result } = await _getAgentsByType({
      agentType: 'AIAgent',
      state,
    });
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
        // deleteAIAgent finds the agent by this id before it deletes it: the id that the tenant listed is checked before that read
        assertRequestSegment(agent['_id'], 'agent id');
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
 * Read all agent groups.
 * @returns {Promise<AgentGroupSkeleton[]>} a promise that resolves to an array of agent group objects
 */
export async function readAgentGroups({
  state,
}: {
  state: State;
}): Promise<AgentGroupSkeleton[]> {
  try {
    const { result } = await _getAgentGroups({ state });
    return result;
  } catch (error) {
    if (
      error.response?.status === 403 &&
      error.response?.data?.message ===
        'This operation is not available in PingOne Advanced Identity Cloud.'
    ) {
      return [];
    } else {
      throw new FrodoError(
        `Error reading ${getCurrentRealmName(state) + ' realm'} agent groups`,
        error
      );
    }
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
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} agent group ${groupId}`,
      error
    );
  }
}

/**
 * Export all agent groups. The response can be saved to file as is.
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
    const groups = await readAgentGroups({ state });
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
