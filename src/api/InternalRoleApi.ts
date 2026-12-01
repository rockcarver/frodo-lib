import util from 'util';
import Constants from '../shared/Constants';
import { State } from '../shared/State';
import { getIdmBaseUrl } from '../utils/ForgeRockUtils';
import {
  IdObjectSkeletonInterface,
  PagedResult,
  PatchOperationInterface,
} from './ApiTypes';
import { generateIdmApi } from './BaseApi';
import {
  internalSystemRoleRefusal,
  isInternalSystemRoleId,
} from './InternalSystemRoleApi';

const createInternalRoleURLTemplate = '%s/internal/role?_action=create';
const internalRoleByIdURLTemplate = '%s/internal/role/%s';
const queryAllInternalRolesURLTemplate = `%s/internal/role?_queryFilter=true&_pageSize=%s`;
const queryInternalRolesURLTemplate = `%s/internal/role?_queryFilter=%s&_pageSize=%s`;

export const DEFAULT_PAGE_SIZE: number = 1000;

/**
 * Leave the internal system roles out of one page of the role list: they are read, listed and deleted by `InternalSystemRoleApi`
 * only. The page is filtered in memory, `resultCount` is adjusted to what is left, and the paged results cookie and the totals
 * stay as the server sent them, so that a reader goes on to the next page also when this page holds nothing but system roles.
 * The answer of the server is not changed.
 * @param {PagedResult<IdObjectSkeletonInterface>} page one page of the role list, as the server answered
 * @returns {PagedResult<IdObjectSkeletonInterface>} the page without the internal system roles
 */
function withoutInternalSystemRoles(
  page: PagedResult<IdObjectSkeletonInterface>
): PagedResult<IdObjectSkeletonInterface> {
  if (!Array.isArray(page?.result)) return page;
  const result = page.result.filter(
    (role) => !isInternalSystemRoleId(role?._id)
  );
  return {
    ...page,
    result,
    ...(typeof page.resultCount === 'number' && {
      resultCount: page.resultCount - (page.result.length - result.length),
    }),
  };
}

/**
 * Get internal role
 * @param {string} id internal role id
 * @param {string[]} fields array of fields to include
 * @param {State} state library state
 * @returns {Promise<IdObjectSkeletonInterface>} a promise that resolves to an object containing an internal role
 * @throws {Error} if the id is the id of an internal system role (no request is sent): `InternalSystemRoleApi` reads those
 */
export async function getInternalRole({
  id,
  fields = ['*'],
  state,
}: {
  id: string;
  fields: string[];
  state: State;
}): Promise<IdObjectSkeletonInterface> {
  if (isInternalSystemRoleId(id)) {
    throw new Error(internalSystemRoleRefusal(id));
  }
  const fieldsParam = `_fields=${fields.join(',')}`;
  const urlString = util.format(
    `${internalRoleByIdURLTemplate}?${fieldsParam}`,
    getIdmBaseUrl(state),
    id
  );
  const { data } = await generateIdmApi({
    requiredScopes: [Constants.AVAILABLE_SCOPES.IdmFullScope],
    requestOverride: {},
    state,
  }).get(urlString);
  return data as IdObjectSkeletonInterface;
}

/**
 * Create internal role with server-generated id
 * @param {IdObjectSkeletonInterface} ioData internal role data
 * @param {State} state library state
 * @returns {Promise<IdObjectSkeletonInterface>} a promise that resolves to an object containing an internal role
 * @throws {Error} if the data holds the id of an internal system role as its `_id` (no request is sent)
 */
export async function createInternalRole({
  ioData,
  state,
}: {
  ioData: IdObjectSkeletonInterface;
  state: State;
}): Promise<IdObjectSkeletonInterface> {
  if (isInternalSystemRoleId(ioData?._id)) {
    throw new Error(internalSystemRoleRefusal(ioData._id));
  }
  const urlString = util.format(
    createInternalRoleURLTemplate,
    getIdmBaseUrl(state)
  );
  const { data } = await generateIdmApi({
    requiredScopes: [Constants.AVAILABLE_SCOPES.IdmFullScope],
    requestOverride: {},
    state,
  }).post(urlString, ioData);
  return data;
}

/**
 * Create or update internal role
 * @param {string} id internal role id
 * @param {IdObjectSkeletonInterface} ioData internal role
 * @param {boolean} failIfExists fail if exists
 * @param {State} state library state
 * @returns {Promise<IdObjectSkeletonInterface>} a promise that resolves to an object containing an internal role
 * @throws {Error} if the id is the id of an internal system role (no request is sent): no function writes those
 */
export async function putInternalRole({
  id,
  ioData,
  failIfExists = false,
  state,
}: {
  id: string;
  ioData: IdObjectSkeletonInterface;
  failIfExists?: boolean;
  state: State;
}): Promise<IdObjectSkeletonInterface> {
  if (isInternalSystemRoleId(id)) {
    throw new Error(internalSystemRoleRefusal(id));
  }
  const urlString = util.format(
    internalRoleByIdURLTemplate,
    getIdmBaseUrl(state),
    id
  );
  const requestOverride = failIfExists
    ? { headers: { 'If-None-Match': '*' } }
    : {};
  const { data } = await generateIdmApi({
    requiredScopes: [Constants.AVAILABLE_SCOPES.IdmFullScope],
    requestOverride,
    state,
  }).put(urlString, ioData);
  return data;
}

/**
 * Partially update an internal role, with an array of operations.
 * @param {string} id internal role id
 * @param {PatchOperationInterface[]} operations array of operations
 * @param {string} rev revision
 * @param {State} state library state
 * @returns {Promise<IdObjectSkeletonInterface>} a promise that resolves to an object containing an internal role
 * @throws {Error} if the id is the id of an internal system role (no request is sent): no function writes those
 */
export async function patchInternalRole({
  id,
  operations: operations,
  rev = null,
  state,
}: {
  id: string;
  operations: PatchOperationInterface[];
  rev?: string;
  state: State;
}): Promise<IdObjectSkeletonInterface> {
  if (isInternalSystemRoleId(id)) {
    throw new Error(internalSystemRoleRefusal(id));
  }
  const urlString = util.format(
    internalRoleByIdURLTemplate,
    getIdmBaseUrl(state),
    id
  );
  const requestOverride = rev ? { headers: { 'If-Match': rev } } : {};
  const { data } = await generateIdmApi({
    requiredScopes: [Constants.AVAILABLE_SCOPES.IdmFullScope],
    requestOverride,
    state,
  }).patch(urlString, operations);
  return data;
}

/**
 * Query internal roles
 * @param {string} filter CREST search filter
 * @param {string[]} fields array of fields to include
 * @param {number} pageSize page size
 * @param {string} pageCookie paged results cookie
 * @param {State} state library state
 * @returns {Promise<PagedResult<IdObjectSkeletonInterface>>} a promise that resolves to one page of internal roles, without the internal system roles (they are dropped from the page in memory, also when the filter matches them)
 */
export async function queryInternalRoles({
  filter,
  fields = ['*'],
  pageSize = DEFAULT_PAGE_SIZE,
  pageCookie,
  state,
}: {
  filter: string;
  fields?: string[];
  pageSize?: number;
  pageCookie?: string;
  state: State;
}): Promise<PagedResult<IdObjectSkeletonInterface>> {
  const fieldsParam = `_fields=${fields.join(',')}`;
  const urlString = util.format(
    pageCookie
      ? `${queryInternalRolesURLTemplate}&${fieldsParam}&_pagedResultsCookie=${encodeURIComponent(
          pageCookie
        )}`
      : `${queryInternalRolesURLTemplate}&${fieldsParam}`,
    getIdmBaseUrl(state),
    encodeURIComponent(filter),
    pageSize
  );
  const { data } = await generateIdmApi({
    requiredScopes: [Constants.AVAILABLE_SCOPES.IdmFullScope],
    requestOverride: {},
    state,
  }).get(urlString);
  return withoutInternalSystemRoles(
    data as PagedResult<IdObjectSkeletonInterface>
  );
}

/**
 * Query all internal roles
 * @param {string[]} fields fields to retrieve
 * @param {number} pageSize page size
 * @param {string} pageCookie paged results cookie
 * @returns {Promise<{result: any[]; resultCount: number; pagedResultsCookie: any; totalPagedResultsPolicy: string; totalPagedResults: number; remainingPagedResults: number;}>} a promise that resolves to one page of internal roles, without the internal system roles (they are dropped from the page in memory: the request is the same one that `InternalSystemRoleApi` sends)
 */
export async function queryAllInternalRoles({
  fields = [],
  pageSize = DEFAULT_PAGE_SIZE,
  pageCookie = undefined,
  state,
}: {
  fields?: string[];
  pageSize?: number;
  pageCookie?: string;
  state: State;
}): Promise<PagedResult<IdObjectSkeletonInterface>> {
  const fieldsParam =
    fields.length > 0 ? `&_fields=${fields.join(',')}` : '&_fields=_id';
  const urlTemplate = pageCookie
    ? `${queryAllInternalRolesURLTemplate}${fieldsParam}&_pagedResultsCookie=${encodeURIComponent(
        pageCookie
      )}`
    : `${queryAllInternalRolesURLTemplate}${fieldsParam}`;
  const urlString = util.format(urlTemplate, getIdmBaseUrl(state), pageSize);
  const { data } = await generateIdmApi({
    requiredScopes: [Constants.AVAILABLE_SCOPES.IdmFullScope],
    state,
  }).get(urlString);
  return withoutInternalSystemRoles(data);
}

/**
 * Delete internal role
 * @param {string} id internal role id
 * @param {State} state library state
 * @returns {Promise<IdObjectSkeletonInterface>} a promise that resolves to an object containing the deleted internal role
 * @throws {Error} if the id is the id of an internal system role (no request is sent): `InternalSystemRoleApi` deletes those
 */
export async function deleteInternalRole({
  id,
  state,
}: {
  id: string;
  state: State;
}): Promise<IdObjectSkeletonInterface> {
  if (isInternalSystemRoleId(id)) {
    throw new Error(internalSystemRoleRefusal(id));
  }
  const urlString = util.format(
    internalRoleByIdURLTemplate,
    getIdmBaseUrl(state),
    id
  );
  const { data } = await generateIdmApi({
    requiredScopes: [Constants.AVAILABLE_SCOPES.IdmFullScope],
    requestOverride: {},
    state,
  }).delete(urlString);
  return data;
}
