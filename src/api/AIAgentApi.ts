import util from 'util';
import Constants from '../shared/Constants';
import { State } from '../shared/State';
import { debugMessage } from '../utils/Console';
import { getCurrentRealmPath } from '../utils/ForgeRockUtils';
import { deleteDeepByKey } from '../utils/JsonUtils';
import { escapeFilterValue } from '../utils/QueryFilterUtils';
import { encodeTargetName } from '../utils/RequestPathUtils';
import { type AmConfigEntityInterface, type PagedResult } from './ApiTypes';
import { generateAmApi } from './BaseApi';

const aiAgentURLTemplate = '%s/json%s/realm-config/agents/AIAgent/%s';
const aiAgentListURLTemplate =
  '%s/json%s/realm-config/agents/AIAgent?_queryFilter=true';
const aiAgentQueryURLTemplate =
  "%s/json%s/realm-config/agents/AIAgent?_queryFilter=_id+eq+'%s'";

// The resource version that the agent type AIAgent is requested with; every other agent type is requested with 1.0.
const apiVersion = 'protocol=2.1,resource=2.0';
const getApiConfig = () => {
  return {
    apiVersion,
  };
};

/**
 * An AI agent (agent type `AIAgent`) as Access Management answers it.
 */
type AIAgentSkeleton = AmConfigEntityInterface;

/**
 * Get all AI agents of the realm
 * @param {object} params structured and named parameters
 * @param {State} params.state the state object
 * @returns {Promise<PagedResult<AIAgentSkeleton>>} a promise that resolves to an object containing an array of AI agent objects
 */
export async function getAIAgents({
  state,
}: {
  state: State;
}): Promise<PagedResult<AIAgentSkeleton>> {
  debugMessage({ message: `AIAgentApi.getAIAgents: start`, state });
  const urlString = util.format(
    aiAgentListURLTemplate,
    state.getHost(),
    getCurrentRealmPath(state)
  );
  const { data } = await generateAmApi({
    resource: getApiConfig(),
    requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
    state,
  }).get(urlString, {
    withCredentials: true,
  });
  debugMessage({ message: `AIAgentApi.getAIAgents: end`, state });
  return data;
}

/**
 * Find an AI agent by id
 * @param {object} params structured and named parameters
 * @param {string} params.agentId AI agent id
 * @param {State} params.state the state object
 * @returns {Promise<AIAgentSkeleton[]>} a promise that resolves to an array with one or zero AI agent objects
 */
export async function findAIAgentById({
  agentId,
  state,
}: {
  agentId: string;
  state: State;
}): Promise<AIAgentSkeleton[]> {
  debugMessage({ message: `AIAgentApi.findAIAgentById: start`, state });
  const urlString = util.format(
    aiAgentQueryURLTemplate,
    state.getHost(),
    getCurrentRealmPath(state),
    encodeURIComponent(escapeFilterValue(agentId, "'"))
  );
  const { data } = await generateAmApi({
    resource: getApiConfig(),
    requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
    state,
  }).get(urlString, {
    withCredentials: true,
  });
  debugMessage({ message: `AIAgentApi.findAIAgentById: end`, state });
  return data.result;
}

/**
 * Get an AI agent
 * @param {object} params structured and named parameters
 * @param {string} params.agentId AI agent id
 * @param {State} params.state the state object
 * @returns {Promise<AIAgentSkeleton>} a promise that resolves to an object containing an AI agent object
 */
export async function getAIAgent({
  agentId,
  state,
}: {
  agentId: string;
  state: State;
}): Promise<AIAgentSkeleton> {
  debugMessage({ message: `AIAgentApi.getAIAgent: start`, state });
  const urlString = util.format(
    aiAgentURLTemplate,
    state.getHost(),
    getCurrentRealmPath(state),
    agentId
  );
  const { data } = await generateAmApi({
    resource: getApiConfig(),
    requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
    state,
  }).get(urlString, {
    withCredentials: true,
  });
  debugMessage({ message: `AIAgentApi.getAIAgent: end`, state });
  return data;
}

/**
 * Put an AI agent. The attributes that Frodo cannot write (the ones whose name contains `-encrypted`, `_provider` and `_rev`) are removed from the object that is passed in, which is changed.
 * @param {object} params structured and named parameters
 * @param {string} params.agentId AI agent id
 * @param {AIAgentSkeleton} params.agentData AI agent object
 * @param {State} params.state the state object
 * @returns {Promise<AIAgentSkeleton>} a promise that resolves to an object containing an AI agent object
 */
export async function putAIAgent({
  agentId,
  agentData,
  state,
}: {
  agentId: string;
  agentData: AIAgentSkeleton;
  state: State;
}): Promise<AIAgentSkeleton> {
  debugMessage({ message: `AIAgentApi.putAIAgent: start`, state });
  // until we figure out a way to use transport keys in Frodo,
  // we'll have to drop those encrypted attributes.
  const agent = deleteDeepByKey(agentData, '-encrypted');
  delete agent._provider;
  delete agent._rev;
  const urlString = util.format(
    aiAgentURLTemplate,
    state.getHost(),
    getCurrentRealmPath(state),
    agentId
  );
  const { data } = await generateAmApi({
    resource: getApiConfig(),
    requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
    state,
  }).put(urlString, agent, {
    withCredentials: true,
  });
  debugMessage({ message: `AIAgentApi.putAIAgent: end`, state });
  return data;
}

/**
 * Delete an AI agent
 * @param {object} params structured and named parameters
 * @param {string} params.agentId AI agent id
 * @param {State} params.state the state object
 * @returns {Promise<AIAgentSkeleton>} a promise that resolves to an object containing an AI agent object
 */
export async function deleteAIAgent({
  agentId,
  state,
}: {
  agentId: string;
  state: State;
}): Promise<AIAgentSkeleton> {
  debugMessage({ message: `AIAgentApi.deleteAIAgent: start`, state });
  const urlString = util.format(
    aiAgentURLTemplate,
    state.getHost(),
    getCurrentRealmPath(state),
    encodeTargetName(agentId)
  );
  const { data } = await generateAmApi({
    resource: getApiConfig(),
    requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
    state,
  }).delete(urlString, {
    withCredentials: true,
  });
  debugMessage({ message: `AIAgentApi.deleteAIAgent: end`, state });
  return data;
}
