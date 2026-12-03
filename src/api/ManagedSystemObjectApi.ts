import util from 'util';
import { FrodoError } from '../ops/FrodoError';
import Constants from '../shared/Constants';
import { State } from '../shared/State';
import { getIdmBaseUrl } from '../utils/ForgeRockUtils';
import { assertOneName } from '../utils/RequestPathUtils';
import {
  IdObjectSkeletonInterface,
  PagedResult,
  PatchOperationInterface,
} from './ApiTypes';
import { generateIdmSystemApi } from './BaseApi';
import type { ManagedObjectSchema } from './ManagedObjectApi';

const managedObjectSchemaURLTemplate = '%s/schema/managed/%s';
const createManagedObjectURLTemplate = '%s/managed/%s?_action=create';
const managedObjectByIdURLTemplate = '%s/managed/%s/%s';
const queryAllManagedObjectURLTemplate = `%s/managed/%s?_queryFilter=true&_pageSize=%s`;
const queryAllRelatedManagedObjectURLTemplate = `%s/managed/%s/%s/%s?_queryFilter=true&_pageSize=%s`;
const queryManagedObjectURLTemplate = `%s/managed/%s?_queryFilter=%s&_pageSize=%s`;
const countManagedObjectURLTemplate = `%s/managed/%s?_queryFilter=%s&_pageSize=0&_totalPagedResultsPolicy=EXACT`;

export const DEFAULT_PAGE_SIZE: number = 1000;

export const MANAGED_SYSTEM_OBJECT_TYPES = ['svcacct', 'teammember'];

/**
 * Get managed system object schema
 * @param {string} type managed system object type, e.g. svcacct or teammember
 * @param {State} state library state
 * @returns {Promise<ManagedObjectSchema>} a promise that resolves to a managed system object schema
 */
export async function getManagedSystemObjectSchema({
  type,
  state,
}: {
  type: string;
  state: State;
}): Promise<ManagedObjectSchema> {
  if (!MANAGED_SYSTEM_OBJECT_TYPES.includes(type)) {
    throw new FrodoError(
      `Unsupported managed system object type: ${type}. Supported types are: ${MANAGED_SYSTEM_OBJECT_TYPES.join(
        ', '
      )}`
    );
  }
  const urlString = util.format(
    managedObjectSchemaURLTemplate,
    getIdmBaseUrl(state),
    type
  );
  const { data } = await generateIdmSystemApi({
    requiredScopes: [Constants.AVAILABLE_SCOPES.IdmFullScope],
    requestOverride: {},
    state,
  }).get(urlString);
  return data as ManagedObjectSchema;
}

/**
 * Get managed system object
 * @param {string} type managed system object type, e.g. svcacct or teammember
 * @param {string} id managed system object id
 * @param {string[]} id array of fields to include
 * @param {State} state library state
 * @throws {Error} if the id is not one name (nothing is requested then)
 * @returns {Promise<IdObjectSkeletonInterface>} a promise that resolves to an ObjectSkeletonInterface
 */
export async function getManagedSystemObject({
  type,
  id,
  fields = ['*'],
  state,
}: {
  type: string;
  id: string;
  fields: string[];
  state: State;
}): Promise<IdObjectSkeletonInterface> {
  if (!MANAGED_SYSTEM_OBJECT_TYPES.includes(type)) {
    throw new FrodoError(
      `Unsupported managed system object type: ${type}. Supported types are: ${MANAGED_SYSTEM_OBJECT_TYPES.join(
        ', '
      )}`
    );
  }
  assertOneName(id, 'managed system object id');
  const fieldsParam = `_fields=${fields.join(',')}`;
  const urlString = util.format(
    `${managedObjectByIdURLTemplate}?${fieldsParam}`,
    getIdmBaseUrl(state),
    type,
    id
  );
  const { data } = await generateIdmSystemApi({
    requiredScopes: [Constants.AVAILABLE_SCOPES.IdmFullScope],
    requestOverride: {},
    state,
  }).get(urlString);
  return data as IdObjectSkeletonInterface;
}

/**
 * Create managed system object with server-generated id
 * @param {string} type managed system object type
 * @param {IdObjectSkeletonInterface} moData managed system object data
 * @param {State} state library state
 * @returns {Promise<IdObjectSkeletonInterface>} a promise that resolves to an object containing a managed system object
 */
export async function createManagedSystemObject({
  type,
  moData,
  state,
}: {
  type: string;
  moData: IdObjectSkeletonInterface;
  state: State;
}): Promise<IdObjectSkeletonInterface> {
  if (!MANAGED_SYSTEM_OBJECT_TYPES.includes(type)) {
    throw new FrodoError(
      `Unsupported managed system object type: ${type}. Supported types are: ${MANAGED_SYSTEM_OBJECT_TYPES.join(
        ', '
      )}`
    );
  }
  const urlString = util.format(
    createManagedObjectURLTemplate,
    getIdmBaseUrl(state),
    type
  );
  const { data } = await generateIdmSystemApi({
    requiredScopes: [Constants.AVAILABLE_SCOPES.IdmFullScope],
    requestOverride: {},
    state,
  }).post(urlString, moData);
  return data;
}

/**
 * Create or update managed system object
 * @param {string} id managed system object id
 * @param {IdObjectSkeletonInterface} moData managed system object
 * @param {boolean} failIfExists fail if exists
 * @param {State} state library state
 * @throws {Error} if the id is not one name (nothing is requested then)
 * @returns {Promise<IdObjectSkeletonInterface>} a promise that resolves to an object containing a managed system object
 */
export async function putManagedSystemObject({
  type,
  id,
  moData,
  failIfExists = false,
  state,
}: {
  type: string;
  id: string;
  moData: IdObjectSkeletonInterface;
  failIfExists?: boolean;
  state: State;
}): Promise<IdObjectSkeletonInterface> {
  if (!MANAGED_SYSTEM_OBJECT_TYPES.includes(type)) {
    throw new FrodoError(
      `Unsupported managed system object type: ${type}. Supported types are: ${MANAGED_SYSTEM_OBJECT_TYPES.join(
        ', '
      )}`
    );
  }
  assertOneName(id, 'managed system object id');
  const urlString = util.format(
    managedObjectByIdURLTemplate,
    getIdmBaseUrl(state),
    type,
    id
  );
  const requestOverride = failIfExists
    ? { headers: { 'If-None-Match': '*' } }
    : {};
  const { data } = await generateIdmSystemApi({
    requiredScopes: [Constants.AVAILABLE_SCOPES.IdmFullScope],
    requestOverride,
    state,
  }).put(urlString, moData);
  return data;
}

/**
 * Partially update a managed system object, with an array of operations.
 * @param {string} type managed system object type
 * @param {string} id managed system object id
 * @param {PatchOperationInterface[]} operations array of operations
 * @param {string} rev revision
 * @param {State} state library state
 * @throws {Error} if the id is not one name (nothing is requested then)
 * @returns {Promise<IdObjectSkeletonInterface>} a promise that resolves to an object containing a managed system object
 */
export async function patchManagedSystemObject({
  type,
  id,
  operations: operations,
  rev = null,
  state,
}: {
  type: string;
  id: string;
  operations: PatchOperationInterface[];
  rev?: string;
  state: State;
}): Promise<IdObjectSkeletonInterface> {
  if (!MANAGED_SYSTEM_OBJECT_TYPES.includes(type)) {
    throw new FrodoError(
      `Unsupported managed system object type: ${type}. Supported types are: ${MANAGED_SYSTEM_OBJECT_TYPES.join(
        ', '
      )}`
    );
  }
  assertOneName(id, 'managed system object id');
  const urlString = util.format(
    managedObjectByIdURLTemplate,
    getIdmBaseUrl(state),
    type,
    id
  );
  const requestOverride = rev ? { headers: { 'If-Match': rev } } : {};
  const { data } = await generateIdmSystemApi({
    requiredScopes: [Constants.AVAILABLE_SCOPES.IdmFullScope],
    requestOverride,
    state,
  }).patch(urlString, operations);
  return data;
}

/**
 * Query managed system object
 * @param {object} params structured and named parameters
 * @param {string} params.type managed system object type, e.g. svcacct or teammember
 * @param {string} params.filter CREST search filter
 * @param {string[]} params.fields array of fields to include
 * @param {string} params.pageCookie paged results cookie
 * @param {State} params.state library state
 * @returns {Promise<IdObjectSkeletonInterface[]>} a promise that resolves to an array of managed system objects
 */
export async function queryManagedSystemObjects({
  type,
  filter,
  fields = ['*'],
  pageSize = DEFAULT_PAGE_SIZE,
  pageCookie,
  state,
}: {
  type: string;
  filter: string;
  fields?: string[];
  pageSize?: number;
  pageCookie?: string;
  state: State;
}): Promise<PagedResult<IdObjectSkeletonInterface>> {
  if (!MANAGED_SYSTEM_OBJECT_TYPES.includes(type)) {
    throw new FrodoError(
      `Unsupported managed system object type: ${type}. Supported types are: ${MANAGED_SYSTEM_OBJECT_TYPES.join(
        ', '
      )}`
    );
  }
  const fieldsParam = `_fields=${fields.join(',')}`;
  const urlString = util.format(
    pageCookie
      ? `${queryManagedObjectURLTemplate}&${fieldsParam}&_pagedResultsCookie=${encodeURIComponent(
          pageCookie
        )}`
      : `${queryManagedObjectURLTemplate}&${fieldsParam}`,
    getIdmBaseUrl(state),
    type,
    encodeURIComponent(filter),
    pageSize
  );
  const { data } = await generateIdmSystemApi({
    requiredScopes: [Constants.AVAILABLE_SCOPES.IdmFullScope],
    requestOverride: {},
    state,
  }).get(urlString);
  return data as PagedResult<IdObjectSkeletonInterface>;
}

/**
 * Query related managed object
 * @param {object} params structured and named parameters
 * @param {string} params.type managed system object type, e.g. alpha_user or user
 * @param {string} params.id managed system object id
 * @param {string} params.relationship relationship name
 * @param {string[]} params.fields array of fields to include
 * @param {string} params.pageCookie paged results cookie
 * @param {State} params.state library state
 * @throws {Error} if the id or the relationship name is not one name (nothing is requested then)
 * @returns {Promise<IdObjectSkeletonInterface[]>} a promise that resolves to an array of related managed system objects
 */
export async function queryRelatedManagedSystemObjects({
  type,
  id,
  relationship,
  fields = ['*'],
  pageSize = DEFAULT_PAGE_SIZE,
  pageCookie,
  state,
}: {
  type: string;
  id: string;
  relationship: string;
  fields?: string[];
  pageSize?: number;
  pageCookie?: string;
  state: State;
}): Promise<PagedResult<IdObjectSkeletonInterface>> {
  if (!MANAGED_SYSTEM_OBJECT_TYPES.includes(type)) {
    throw new FrodoError(
      `Unsupported managed system object type: ${type}. Supported types are: ${MANAGED_SYSTEM_OBJECT_TYPES.join(
        ', '
      )}`
    );
  }
  assertOneName(id, 'managed system object id');
  assertOneName(relationship, 'managed system object relationship name');
  const fieldsParam = `_fields=${fields.join(',')}`;
  const urlString = util.format(
    pageCookie
      ? `${queryAllRelatedManagedObjectURLTemplate}&${fieldsParam}&_pagedResultsCookie=${encodeURIComponent(
          pageCookie
        )}`
      : `${queryAllRelatedManagedObjectURLTemplate}&${fieldsParam}`,
    getIdmBaseUrl(state),
    type,
    id,
    relationship,
    pageSize
  );
  const { data } = await generateIdmSystemApi({
    requiredScopes: [Constants.AVAILABLE_SCOPES.IdmFullScope],
    requestOverride: {},
    state,
  }).get(urlString);
  return data as PagedResult<IdObjectSkeletonInterface>;
}

/**
 * Count managed system objects matching a filter.
 *
 * @param {string} type managed system object type, e.g. svcacct or teammember
 * @param {string} filter CREST search filter
 * @param {State} state library state
 * @returns {Promise<number>} a promise that resolves to an exact total when available
 */
export async function countManagedSystemObjects({
  type,
  filter = 'true',
  state,
}: {
  type: string;
  filter?: string;
  state: State;
}): Promise<number> {
  if (!MANAGED_SYSTEM_OBJECT_TYPES.includes(type)) {
    throw new FrodoError(
      `Unsupported managed system object type: ${type}. Supported types are: ${MANAGED_SYSTEM_OBJECT_TYPES.join(
        ', '
      )}`
    );
  }

  const urlString = util.format(
    countManagedObjectURLTemplate,
    getIdmBaseUrl(state),
    type,
    encodeURIComponent(filter)
  );
  const { data } = await generateIdmSystemApi({
    requiredScopes: [Constants.AVAILABLE_SCOPES.IdmFullScope],
    requestOverride: {},
    state,
  }).get(urlString);

  if (
    typeof data?.totalPagedResults === 'number' &&
    data.totalPagedResults >= 0
  ) {
    return data.totalPagedResults;
  }
  if (typeof data?.resultCount === 'number' && data.resultCount >= 0) {
    return data.resultCount;
  }
  return Array.isArray(data?.result) ? data.result.length : 0;
}

/**
 * Query managed system objects by type
 * @param {string} type managed system object type
 * @param {string[]} fields fields to retrieve
 * @param {string} pageCookie paged results cookie
 * @returns {Promise<{result: any[]; resultCount: number; pagedResultsCookie: any; totalPagedResultsPolicy: string; totalPagedResults: number; remainingPagedResults: number;}>} a promise that resolves to managed system objects of the desired type
 */
export async function queryAllManagedSystemObjectsByType({
  type,
  fields = [],
  pageSize = DEFAULT_PAGE_SIZE,
  pageCookie = undefined,
  state,
}: {
  type: string;
  fields?: string[];
  pageSize?: number;
  pageCookie?: string;
  state: State;
}): Promise<PagedResult<IdObjectSkeletonInterface>> {
  if (!MANAGED_SYSTEM_OBJECT_TYPES.includes(type)) {
    throw new FrodoError(
      `Unsupported managed system object type: ${type}. Supported types are: ${MANAGED_SYSTEM_OBJECT_TYPES.join(
        ', '
      )}`
    );
  }
  const fieldsParam =
    fields.length > 0 ? `&_fields=${fields.join(',')}` : '&_fields=_id';
  const urlTemplate = pageCookie
    ? `${queryAllManagedObjectURLTemplate}${fieldsParam}&_pagedResultsCookie=${encodeURIComponent(
        pageCookie
      )}`
    : `${queryAllManagedObjectURLTemplate}${fieldsParam}`;
  const urlString = util.format(
    urlTemplate,
    getIdmBaseUrl(state),
    type,
    pageSize
  );
  const { data } = await generateIdmSystemApi({
    requiredScopes: [Constants.AVAILABLE_SCOPES.IdmFullScope],
    state,
  }).get(urlString);
  return data;
}

/**
 * Delete managed system object
 * @param {string} type managed system object type, e.g. alpha_user or user
 * @param {string} id managed system object id
 * @param {State} state library state
 * @throws {Error} if the id is not one name (nothing is requested then)
 * @returns {Promise<IdObjectSkeletonInterface>} a promise that resolves to an object containing a managed system object
 */
export async function deleteManagedSystemObject({
  type,
  id,
  state,
}: {
  type: string;
  id: string;
  state: State;
}): Promise<IdObjectSkeletonInterface> {
  if (!MANAGED_SYSTEM_OBJECT_TYPES.includes(type)) {
    throw new FrodoError(
      `Unsupported managed system object type: ${type}. Supported types are: ${MANAGED_SYSTEM_OBJECT_TYPES.join(
        ', '
      )}`
    );
  }
  assertOneName(id, 'managed system object id');
  const urlString = util.format(
    managedObjectByIdURLTemplate,
    getIdmBaseUrl(state),
    type,
    id
  );
  const { data } = await generateIdmSystemApi({
    requiredScopes: [Constants.AVAILABLE_SCOPES.IdmFullScope],
    requestOverride: {},
    state,
  }).delete(urlString);
  return data;
}
