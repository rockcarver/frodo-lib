import util from 'util';
import Constants from '../shared/Constants';
import { State } from '../shared/State';
import { getConfigPath, getRealmPathGlobal } from '../utils/ForgeRockUtils';
import { assertPlainId, isFilledText } from '../utils/RequestPathUtils';
import { AmConfigEntityInterface, PagedResult } from './ApiTypes';
import { generateAmApi } from './BaseApi';

const serviceURLTemplate = '%s/json%s/%s/services/%s';
const serviceURLNextDescendentsTemplate =
  '%s/json%s/%s/services/%s?_action=nextdescendents';
const serviceURLNextDescendentTemplate = '%s/json%s/%s/services/%s/%s/%s';
//Use _action=nextdescendents since it works on all deployments
const serviceListURLTemplate = '%s/json%s/%s/services?_action=nextdescendents';
const apiVersion = 'protocol=2.0,resource=%s';
const globalVersion = '1.0';
const realmVersion = '1.0';

const getApiConfig = (globalConfig: boolean) => {
  return {
    apiVersion: util.format(
      apiVersion,
      globalConfig ? globalVersion : realmVersion
    ),
  };
};

/** The start of the id of a service of the federation family (`federation/common`), the one id of a service that holds a slash. */
const FEDERATION_PREFIX = 'federation/';

/**
 * Refuse the id of a service that a function is about to put into the path of a request, before any request is made: the id is a
 * plain id (one name that holds no `;`, see `assertPlainId`). A service of the federation family has the id `federation/<name>`
 * (`federation/common`), so for such an id the part after `federation/` is the one that has to be a plain id; a `/` anywhere else
 * is refused. The type and the id of a next descendent are not checked here: they are written into the path as one encoded segment
 * each, so that they name the object they say.
 * @param {unknown} serviceId the id of a service, as a list gave it or a caller typed it
 * @throws {Error} if the id is not a plain id (the message never holds the id): nothing is requested then
 */
function assertPlainServiceId(serviceId: unknown): void {
  assertPlainId(
    typeof serviceId === 'string' && serviceId.startsWith(FEDERATION_PREFIX)
      ? serviceId.slice(FEDERATION_PREFIX.length)
      : serviceId,
    'service id'
  );
}

export type AmServiceSkeleton = AmConfigEntityInterface & {
  [key: string]: any;
};

export interface ServiceNextDescendentResponse {
  result: ServiceNextDescendent;
}

export interface ServiceNextDescendent {
  [key: string]: any;
}

export interface FullService extends AmServiceSkeleton {
  nextDescendents?: ServiceNextDescendent[];
}

/**
 * Get a list of services
 * @param {boolean} globalConfig true if the global list of services is requested, false otherwise. Default: false.
 * @returns {Promise<ServiceListItem[]>} a promise resolving to an array of service list items.
 */
export async function getListOfServices({
  globalConfig = false,
  state,
}: {
  globalConfig: boolean;
  state: State;
}): Promise<PagedResult<AmServiceSkeleton>> {
  const urlString = util.format(
    serviceListURLTemplate,
    state.getHost(),
    getRealmPathGlobal(globalConfig, state),
    getConfigPath(globalConfig)
  );
  const { data } = await generateAmApi({
    resource: getApiConfig(globalConfig),
    requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
    state,
  }).post<PagedResult<AmServiceSkeleton>>(urlString, undefined, {
    withCredentials: true,
  });
  return data;
}

/**
 * Get service
 * @param {string} serviceId servide id
 * @param {boolean} globalConfig true if the global service is the target of the operation, false otherwise. Default: false.
 * @returns {Promise<AmService>} a promise resolving to a service object
 * @throws {Error} if the service id is not a plain id (one name that holds no `;`; `federation/<name>` is the one id that holds a slash): nothing is requested then
 */
export async function getService({
  serviceId,
  globalConfig = false,
  state,
}: {
  serviceId: string;
  globalConfig?: boolean;
  state: State;
}): Promise<AmServiceSkeleton> {
  assertPlainServiceId(serviceId);
  const urlString = util.format(
    serviceURLTemplate,
    state.getHost(),
    getRealmPathGlobal(globalConfig, state),
    getConfigPath(globalConfig),
    serviceId
  );
  const { data } = await generateAmApi({
    resource: getApiConfig(globalConfig),
    requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
    state,
  }).get<AmServiceSkeleton>(urlString, {
    withCredentials: true,
  });
  return data;
}

/**
 * Get a service's decendents (applicable for structured services only, e.g. SocialIdentityProviders)
 * @param {string} serviceId service id
 * @param {boolean} globalConfig true if the global service is the target of the operation, false otherwise. Default: false.
 * @returns {Promise<ServiceNextDescendent[]>} a promise resolving to an array of the service's next decendents
 * @throws {Error} if the service id is not a plain id (one name that holds no `;`; `federation/<name>` is the one id that holds a slash): nothing is requested then
 */
export async function getServiceDescendents({
  serviceId,
  globalConfig = false,
  state,
}: {
  serviceId: string;
  globalConfig?: boolean;
  state: State;
}): Promise<ServiceNextDescendent[]> {
  assertPlainServiceId(serviceId);
  const urlString = util.format(
    serviceURLNextDescendentsTemplate,
    state.getHost(),
    getRealmPathGlobal(globalConfig, state),
    getConfigPath(globalConfig),
    serviceId
  );
  const { data } = await generateAmApi({
    resource: getApiConfig(globalConfig),
    requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
    state,
  }).post<ServiceNextDescendentResponse>(urlString, undefined, {
    withCredentials: true,
  });
  return data.result as ServiceNextDescendent[];
}

/**
 * Create or update a service
 * @param {string} serviceId service id
 * @param {AmService} serviceData service configuration
 * @param {boolean} globalConfig true if the global service is the target of the operation, false otherwise. Default: false.
 * @returns {Promise<AmService>} a promise resolving to a service object
 */
export async function putService({
  serviceId,
  serviceData,
  globalConfig = false,
  state,
}: {
  serviceId: string;
  serviceData: AmServiceSkeleton;
  globalConfig?: boolean;
  state: State;
}): Promise<AmServiceSkeleton> {
  const urlString = util.format(
    serviceURLTemplate,
    state.getHost(),
    getRealmPathGlobal(globalConfig, state),
    getConfigPath(globalConfig),
    serviceId
  );
  const { data } = await generateAmApi({
    resource: getApiConfig(globalConfig),
    requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
    state,
  }).put(urlString, serviceData, {
    withCredentials: true,
    headers: serviceId.startsWith('federation/') ? { 'If-Match': '*' } : {},
  });
  return data;
}

/**
 * Create or update a service next descendent instance
 * @param {string} serviceId service id
 * @param {string} serviceType service type
 * @param {string} serviceNextDescendentId service instance id
 * @param {ServiceNextDescendent} serviceNextDescendentData service next descendent configuration
 * @param {boolean} globalConfig true if the global service is the target of the operation, false otherwise. Default: false.
 * @returns {Promise<ServiceNextDescendent>} a promise resolving to a service next descendent
 */
export async function putServiceNextDescendent({
  serviceId,
  serviceType,
  serviceNextDescendentId,
  serviceNextDescendentData,
  globalConfig = false,
  state,
}: {
  serviceId: string;
  serviceType: string;
  serviceNextDescendentId: string;
  serviceNextDescendentData: ServiceNextDescendent;
  globalConfig?: boolean;
  state: State;
}): Promise<ServiceNextDescendent> {
  const urlString = util.format(
    serviceURLNextDescendentTemplate,
    state.getHost(),
    getRealmPathGlobal(globalConfig, state),
    getConfigPath(globalConfig),
    serviceId,
    serviceType,
    serviceNextDescendentId
  );
  const { data } = await generateAmApi({
    resource: getApiConfig(globalConfig),
    requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
    state,
  }).put(urlString, serviceNextDescendentData, {
    withCredentials: true,
    headers: serviceId.startsWith('federation/') ? { 'If-Match': '*' } : {},
  });
  return data;
}

/**
 * Delete service
 * @param {string} serviceId service id
 * @param {boolean} globalConfig true if the global service is the target of the operation, false otherwise. Default: false.
 * @returns {Promise<AmService>} a promise resolving to a service object
 * @throws {Error} if the service id is not a plain id (one name that holds no `;`; `federation/<name>` is the one id that holds a slash): nothing is requested then
 */
export async function deleteService({
  serviceId,
  globalConfig = false,
  state,
}: {
  serviceId: string;
  globalConfig?: boolean;
  state: State;
}): Promise<AmServiceSkeleton> {
  assertPlainServiceId(serviceId);
  const urlString = util.format(
    serviceURLTemplate,
    state.getHost(),
    getRealmPathGlobal(globalConfig, state),
    getConfigPath(globalConfig),
    serviceId
  );
  const { data } = await generateAmApi({
    resource: getApiConfig(globalConfig),
    requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
    state,
  }).delete(urlString, {
    withCredentials: true,
  });
  return data;
}

/**
 * Refuse the type or the id of a next descendent that a delete is about to put into the path of a request, when it is not a
 * text, is empty or is blank: the path would end at the collection and not at one object.
 * @param {unknown} value the type or the id, as it was listed or given
 * @param {string} what what the value is, in the words of the message: a fixed text, never the value
 * @throws {Error} if the value is such a value; nothing is requested then
 */
function assertNamedDescendent(value: unknown, what: string): void {
  if (!isFilledText(value)) {
    throw new Error(`The ${what} is not a text, is empty or is blank.`);
  }
}

/**
 * Delete service next descendent
 *
 * The service type and the instance id are two segments of the request path and are encoded, so that an id with `#`,
 * `?`, `/` or `%` names the object it says and no other. An id that is `.` or `..` cannot be encoded to anything that
 * names an object (the path would be resolved to its parent or to the collection): the request path guard of the
 * library refuses the request and sends nothing. A type or an id that is not a text, is empty or is blank would end the path at
 * the collection, too: it is refused here and nothing is sent.
 * @param {string} serviceId service id
 * @param {string} serviceType service type
 * @param {string} serviceNextDescendentId service instance id
 * @param {boolean} globalConfig true if the global service is the target of the operation, false otherwise. Default: false.
 * @returns {Promise<ServiceNextDescendent>} a promise resolving to a service next descendent
 * @throws {FrodoError} if the service type or the instance id is `.` or `..` (the request is not sent)
 * @throws {Error} if the service id is not a plain id (one name that holds no `;`; `federation/<name>` is the one id that holds a slash), or the service type or the instance id is not a text, is empty or is blank: nothing is requested then
 */
export async function deleteServiceNextDescendent({
  serviceId,
  serviceType,
  serviceNextDescendentId,
  globalConfig = false,
  state,
}: {
  serviceId: string;
  serviceType: string;
  serviceNextDescendentId: string;
  globalConfig?: boolean;
  state: State;
}): Promise<ServiceNextDescendent> {
  assertPlainServiceId(serviceId);
  assertNamedDescendent(serviceType, 'type of the next descendent');
  assertNamedDescendent(serviceNextDescendentId, 'id of the next descendent');
  const urlString = util.format(
    serviceURLNextDescendentTemplate,
    state.getHost(),
    getRealmPathGlobal(globalConfig, state),
    getConfigPath(globalConfig),
    serviceId,
    encodeURIComponent(serviceType),
    encodeURIComponent(serviceNextDescendentId)
  );
  const { data } = await generateAmApi({
    resource: getApiConfig(globalConfig),
    requiredScopes: [Constants.AVAILABLE_SCOPES.AmFullScope],
    state,
  }).delete(urlString, {
    withCredentials: true,
  });
  return data;
}
