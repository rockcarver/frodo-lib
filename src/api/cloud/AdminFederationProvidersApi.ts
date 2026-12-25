import util from 'util';
import Constants from '../../shared/Constants';
import { State } from '../../shared/State';
import { getRealmPath } from '../../utils/ForgeRockUtils';
import { deleteDeepByKey } from '../../utils/JsonUtils';
import { encodeTargetName } from '../../utils/RequestPathUtils';
import {
  type EntityType,
  type IdObjectSkeletonInterface,
  type PagedResult,
} from '../ApiTypes';
import { generateAmApi } from '../BaseApi';
import { type SocialIdpSkeleton } from '../SocialIdentityProvidersApi';

const getAllProviderTypesURLTemplate =
  '%s/json%s/realm-config/services/SocialIdentityProviders?_action=getAllTypes';
const providerByTypeAndIdURLTemplate =
  '%s/json%s/realm-config/services/SocialIdentityProviders/%s/%s';
const getAllProvidersURLTemplate =
  '%s/json%s/realm-config/services/SocialIdentityProviders?_action=nextdescendents';
const getProvidersByTypeURLTemplate =
  '%s/json%s/realm-config/services/SocialIdentityProviders/%s?_queryFilter=true';
const apiVersion = 'protocol=2.1,resource=1.0';
const getApiConfig = () => {
  const configPath = getRealmPath('/');
  return {
    path: `${configPath}/realm-config/services/SocialIdentityProviders`,
    apiVersion,
  };
};

export type AdminFederationConfigSkeleton = IdObjectSkeletonInterface & {
  groups: {
    claim: string;
    mappings: {
      'super-admins': string[];
      'tenant-admins': string[];
    };
  };
};

/**
 * Get admin federation provider types
 * @returns {Promise} a promise that resolves to an object containing an array of admin federation provider types
 */
export async function getAdminFederationProviderTypes({
  state,
}: {
  state: State;
}): Promise<PagedResult<EntityType>> {
  const urlString = util.format(
    getAllProviderTypesURLTemplate,
    state.getHost(),
    getRealmPath('/')
  );
  const { data } = await generateAmApi({
    resource: getApiConfig(),
    requiredScopes: [Constants.AVAILABLE_SCOPES.AdminFederationFullScope],
    state,
  }).get(urlString, {
    withCredentials: true,
  });
  return data;
}

/**
 * Get admin federation providers by type
 * @param {String} providerType admin federation provider type
 * @returns {Promise<PagedResult<SocialIdpSkeleton>>} a promise that resolves to an object containing an array of admin federation providers of the requested type
 */
export async function getAdminFederationProvidersByType({
  providerType,
  state,
}: {
  providerType: string;
  state: State;
}): Promise<PagedResult<SocialIdpSkeleton>> {
  const urlString = util.format(
    getProvidersByTypeURLTemplate,
    state.getHost(),
    getRealmPath('/'),
    providerType
  );
  const { data } = await generateAmApi({
    resource: getApiConfig(),
    requiredScopes: [Constants.AVAILABLE_SCOPES.AdminFederationFullScope],
    state,
  }).get(urlString, {
    withCredentials: true,
  });
  return data;
}

/**
 * Get all admin federation providers
 * @returns {Promise<PagedResult<SocialIdpSkeleton>>} a promise that resolves to an object containing an array of admin federation providers
 */
export async function getAdminFederationProviders({
  state,
}: {
  state: State;
}): Promise<PagedResult<SocialIdpSkeleton>> {
  const urlString = util.format(
    getAllProvidersURLTemplate,
    state.getHost(),
    getRealmPath('/')
  );
  const { data } = await generateAmApi({
    resource: getApiConfig(),
    requiredScopes: [Constants.AVAILABLE_SCOPES.AdminFederationFullScope],
    state,
  }).post(
    urlString,
    {},
    {
      withCredentials: true,
    }
  );
  return data;
}

/**
 * Get admin federation provider by type and id
 * @param {*} type admin federation provider type
 * @param {*} id admin federation provider id/name
 * @returns {Promise<SocialIdpSkeleton>} a promise that resolves to an object containing a admin federation provider
 */
export async function getProviderByTypeAndId({
  providerType,
  providerId,
  state,
}: {
  providerType: string;
  providerId: string;
  state: State;
}): Promise<SocialIdpSkeleton> {
  const urlString = util.format(
    providerByTypeAndIdURLTemplate,
    state.getHost(),
    getRealmPath('/'),
    providerType,
    providerId
  );
  const { data } = await generateAmApi({
    resource: getApiConfig(),
    requiredScopes: [Constants.AVAILABLE_SCOPES.AdminFederationFullScope],
    state,
  }).get(urlString, {
    withCredentials: true,
  });
  return data;
}

/**
 * Get admin federation provider by type and id
 * @param {String} providerType admin federation provider type
 * @param {String} providerId admin federation provider id/name
 * @param {Object} providerData a admin federation provider object
 * @returns {Promise<SocialIdpSkeleton>} a promise that resolves to an object containing a admin federation provider
 */
export async function putProviderByTypeAndId({
  providerType,
  providerId,
  providerData,
  state,
}: {
  providerType: string;
  providerId: string;
  providerData: SocialIdpSkeleton;
  state: State;
}): Promise<SocialIdpSkeleton> {
  // until we figure out a way to use transport keys in Frodo,
  // we'll have to drop those encrypted attributes.
  const cleanData = deleteDeepByKey(providerData, '-encrypted');
  const urlString = util.format(
    providerByTypeAndIdURLTemplate,
    state.getHost(),
    getRealmPath('/'),
    providerType,
    providerId
  );
  const { data } = await generateAmApi({
    resource: getApiConfig(),
    requiredScopes: [Constants.AVAILABLE_SCOPES.AdminFederationFullScope],
    state,
  }).put(urlString, cleanData, {
    withCredentials: true,
  });
  return data;
}

/**
 * Delete admin federation provider by type and id
 * @param {string} providerId provider type
 * @param {string} providerId provider id
 * @returns {Promise<SocialIdpSkeleton>} a promise that resolves to a admin federation provider
 */
export async function deleteProviderByTypeAndId({
  providerType,
  providerId,
  state,
}: {
  providerType: string;
  providerId: string;
  state: State;
}): Promise<SocialIdpSkeleton> {
  const urlString = util.format(
    providerByTypeAndIdURLTemplate,
    state.getHost(),
    getRealmPath('/'),
    encodeTargetName(providerType),
    encodeTargetName(providerId)
  );
  const { data } = await generateAmApi({
    resource: getApiConfig(),
    requiredScopes: [Constants.AVAILABLE_SCOPES.AdminFederationFullScope],
    state,
  }).delete(urlString, {
    withCredentials: true,
  });
  return data;
}
