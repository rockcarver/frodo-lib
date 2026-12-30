import util from 'util';
import Constants from '../shared/Constants';
import { State } from '../shared/State';
import { getCurrentRealmPath } from '../utils/ForgeRockUtils';
import { cloneDeep, deleteDeepByKey } from '../utils/JsonUtils';
import { encodeTargetName } from '../utils/RequestPathUtils';
import { type AmConfigEntityInterface, type PagedResult } from './ApiTypes';
import { generateAmApi } from './BaseApi';

const softwarePublisherURLTemplate =
  '%s/json%s/realm-config/agents/SoftwarePublisher/%s';
const softwarePublisherListURLTemplate =
  '%s/json%s/realm-config/agents/SoftwarePublisher?_queryFilter=true';
// the same requests as the generic agent api makes for the type
const apiVersion = 'protocol=2.1,resource=1.0';
const getApiConfig = () => {
  return {
    apiVersion,
  };
};

/**
 * An OAuth2 software publisher (agent type `SoftwarePublisher`) as Access Management answers it.
 */
export type SoftwarePublisherSkeleton = AmConfigEntityInterface;

/**
 * Get all OAuth2 software publishers of the realm
 * @param {object} params structured and named parameters
 * @param {State} params.state the state object
 * @returns {Promise<PagedResult<SoftwarePublisherSkeleton>>} a promise that resolves to a PagedResult object containing an array of software publisher objects
 */
export async function getSoftwarePublishers({
  state,
}: {
  state: State;
}): Promise<PagedResult<SoftwarePublisherSkeleton>> {
  const urlString = util.format(
    softwarePublisherListURLTemplate,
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
  return data;
}

/**
 * Put an OAuth2 software publisher: create it, or replace it. The object that is passed in is not modified: the request body is a copy without the attributes the server does not accept (`_rev`, `_provider` and the encrypted attributes).
 * @param {object} params structured and named parameters
 * @param {string} params.id software publisher id
 * @param {SoftwarePublisherSkeleton} params.publisherData software publisher object
 * @param {State} params.state the state object
 * @returns {Promise<SoftwarePublisherSkeleton>} a promise that resolves to a software publisher object
 */
export async function putSoftwarePublisher({
  id,
  publisherData,
  state,
}: {
  id: string;
  publisherData: SoftwarePublisherSkeleton;
  state: State;
}): Promise<SoftwarePublisherSkeleton> {
  // until we figure out a way to use transport keys in Frodo,
  // we'll have to drop those encrypted attributes.
  const publisher = deleteDeepByKey(cloneDeep(publisherData), '-encrypted');
  delete publisher._provider;
  delete publisher._rev;
  const urlString = util.format(
    softwarePublisherURLTemplate,
    state.getHost(),
    getCurrentRealmPath(state),
    id
  );
  const { data } = await generateAmApi({
    resource: getApiConfig(),
    requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
    state,
  }).put(urlString, publisher, {
    withCredentials: true,
  });
  return data;
}

/**
 * Delete an OAuth2 software publisher
 * @param {object} params structured and named parameters
 * @param {string} params.id software publisher id
 * @param {State} params.state the state object
 * @returns {Promise<SoftwarePublisherSkeleton>} a promise that resolves to a software publisher object
 */
export async function deleteSoftwarePublisher({
  id,
  state,
}: {
  id: string;
  state: State;
}): Promise<SoftwarePublisherSkeleton> {
  const urlString = util.format(
    softwarePublisherURLTemplate,
    state.getHost(),
    getCurrentRealmPath(state),
    encodeTargetName(id)
  );
  const { data } = await generateAmApi({
    resource: getApiConfig(),
    requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
    state,
  }).delete(urlString, {
    withCredentials: true,
  });
  return data;
}
