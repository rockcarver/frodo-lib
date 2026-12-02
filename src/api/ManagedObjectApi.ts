import util from 'util';
import Constants from '../shared/Constants';
import { State } from '../shared/State';
import { getIdmBaseUrl } from '../utils/ForgeRockUtils';
import { isRequestSegment } from '../utils/RequestPathUtils';
import {
  IdObjectSkeletonInterface,
  PagedResult,
  PatchOperationInterface,
} from './ApiTypes';
import { generateIdmApi } from './BaseApi';
import { MANAGED_SYSTEM_OBJECT_TYPES } from './ManagedSystemObjectApi';

const managedObjectSchemaURLTemplate = '%s/schema/managed/%s';
const managedObjectSchemaPropertyURLTemplate =
  '%s/schema/managed/%s/properties/%s';
const managedObjectSchemaApiConfig = {
  headers: { 'Accept-API-Version': 'resource=2.0' },
};
const createManagedObjectURLTemplate = '%s/managed/%s?_action=create';
const managedObjectByIdURLTemplate = '%s/managed/%s/%s';
const queryAllManagedObjectURLTemplate = `%s/managed/%s?_queryFilter=true&_pageSize=%s`;
const queryAllRelatedManagedObjectURLTemplate = `%s/managed/%s/%s/%s?_queryFilter=true&_pageSize=%s`;
const queryManagedObjectURLTemplate = `%s/managed/%s?_queryFilter=%s&_pageSize=%s`;
const countManagedObjectURLTemplate = `%s/managed/%s?_queryFilter=%s&_pageSize=0&_totalPagedResultsPolicy=EXACT`;

export const DEFAULT_PAGE_SIZE: number = 1000;

/** What one name is, in the words of a message. The message says which value is wrong and never holds it. */
const NOT_ONE_NAME_RULE =
  '(it is empty, `.` or `..`, or holds a slash, a backslash, `?`, `#`, `%`, a control character or a lone surrogate, or has no name before a `;` (`;x`, `.;x`, `..;x`), or starts or ends with a blank, also before a `;`)';

/**
 * Refuse a value that a function of this module is about to put into the path of a request, and that is not one name. A
 * request layer resolves `..` and cuts a query and a fragment off, and a server may read more than one name in a value that
 * holds a slash, `?`, `#` or `%`, decode an escape and trim a blank at an end, so the request would go to another object than
 * the one that is named: `../svcacct/x` as the id of an object of a regular type is the object `x` of the type `svcacct`. A `;`
 * ends the name for a server that cuts the path parameters off, so the part before the first `;` has to be one name too
 * (`a ;x` is refused: a blank at the end of the name). The name of a path parameter is not compared with a list here: the
 * type is, by `assertRegularManagedObjectType`.
 * @param {unknown} value the type, the id, the name of a schema property or the name of a relationship, as it is given
 * @param {string} what what the value is, in the words of the message (`managed object id`): a fixed text, never the value
 * @throws {Error} if the value is not text that is one name; the message never holds the value, and nothing is requested then
 */
function assertOneName(value: unknown, what: string): asserts value is string {
  if (
    typeof value !== 'string' ||
    !isRequestSegment(value) ||
    !isRequestSegment(value.split(';')[0])
  ) {
    throw new Error(`The ${what} is not one name ${NOT_ONE_NAME_RULE}.`);
  }
}

/**
 * Refuse a managed object type that a function of this module is about to put into the path of a request: the type is one
 * name, and it is never a managed system object type. The checks run in this order, and the first one is what makes the last
 * one enough. A server may read more than one name in a type that holds a slash, `?`, `#` or `%`, trim a blank at an end and
 * resolve `..`, so a spelling of `svcacct` that is not exactly the type (`svcacct `, `svcacc%74`, `x/../svcacct`) would reach
 * the system type through a function that only compared the type with the list. A type that is not one name is refused,
 * whatever it spells (see `assertOneName`). The part before the first `;` is the type that is compared with the list
 * (`svcacct;x` is refused as the system type), and the comparison is exact: the platform fixes the names of the system types.
 * @param {unknown} type the managed object type that goes into a request path
 * @throws {Error} if the type is not one name (the message never holds it), or is a managed system object type (nothing is requested then)
 */
function assertRegularManagedObjectType(type: unknown): void {
  assertOneName(type, 'managed object type');
  const beforeParameter = type.split(';')[0];
  if (MANAGED_SYSTEM_OBJECT_TYPES.includes(beforeParameter)) {
    throw new Error(
      `${beforeParameter} is a managed system object type. Use the ManagedSystemObjectApi for this type.`
    );
  }
}

export type ManagedObjectSchemaPropertyType =
  | 'string'
  | 'number'
  | 'integer'
  | 'boolean'
  | 'array'
  | 'relationship'
  | 'object';

export type ManagedObjectSchemaLeafPropertyType = Extract<
  ManagedObjectSchemaPropertyType,
  'string' | 'number' | 'integer' | 'boolean'
>;

export type ManagedObjectSchemaPropertyBase = {
  description?: string;
  title?: string;
  searchable?: boolean;
  userEditable?: boolean;
  viewable?: boolean;
  returnByDefault?: boolean;
};

export interface ManagedObjectSchemaLeafProperty extends ManagedObjectSchemaPropertyBase {
  type: ManagedObjectSchemaLeafPropertyType;
  propName?: string;
  required?: boolean;
}

export interface ManagedObjectSchemaObjectProperty extends ManagedObjectSchemaPropertyBase {
  type: Extract<ManagedObjectSchemaPropertyType, 'object'>;
  order?: string[];
  properties?: Record<string, ManagedObjectSchemaProperty>;
}

export type ManagedObjectSchemaRelationshipResourceQuery = {
  fields: string[];
  queryFilter: string;
  sortKeys: string[];
};

export type ManagedObjectSchemaRelationshipResourceCollectionItem = {
  label: string;
  notify: boolean;
  path: string;
  query: ManagedObjectSchemaRelationshipResourceQuery;
};

export interface ManagedObjectSchemaRelationshipProperty extends ManagedObjectSchemaPropertyBase {
  id: string;
  notifySelf: boolean;
  properties: Record<string, ManagedObjectSchemaProperty>;
  resourceCollection: ManagedObjectSchemaRelationshipResourceCollectionItem[];
  reverseRelationship: boolean;
  reversePropertyName?: string;
  title: string;
  type: Extract<ManagedObjectSchemaPropertyType, 'relationship'>;
  validate: boolean;
}

export interface ManagedObjectSchemaArrayProperty<
  TItem extends ManagedObjectSchemaProperty = ManagedObjectSchemaProperty,
> extends ManagedObjectSchemaPropertyBase {
  type: Extract<ManagedObjectSchemaPropertyType, 'array'>;
  items: TItem;
}

export type ManagedObjectSchemaProperty =
  | ManagedObjectSchemaLeafProperty
  | ManagedObjectSchemaObjectProperty
  | ManagedObjectSchemaRelationshipProperty
  | ManagedObjectSchemaArrayProperty;

export type ManagedObjectSchema<
  TProperties extends Record<string, ManagedObjectSchemaProperty> = Record<
    string,
    ManagedObjectSchemaProperty
  >,
> = {
  $schema: string;
  icon?: string;
  order: Array<keyof TProperties & string>;
  properties: TProperties;
  required: Array<keyof TProperties & string>;
  title: string;
  type: 'object';
  resourceCollection: string;
};

/**
 * Get managed object
 * @param {string} type managed object type, e.g. alpha_user or user
 * @param {State} state library state
 * @throws {Error} if the type is not one name, or the type is a managed system object type (nothing is requested then)
 * @returns {Promise<ManagedObjectSchema>} a promise that resolves to an ObjectSkeletonInterface
 */
export async function getManagedObjectSchema({
  type,
  state,
}: {
  type: string;
  state: State;
}): Promise<ManagedObjectSchema> {
  assertRegularManagedObjectType(type);
  const urlString = util.format(
    `${managedObjectSchemaURLTemplate}`,
    getIdmBaseUrl(state),
    type
  );
  const { data } = await generateIdmApi({
    requiredScopes: [Constants.AVAILABLE_SCOPES.IdmFullScope],
    requestOverride: {},
    state,
  }).get(urlString);
  return data as ManagedObjectSchema;
}

/**
 * Get a single managed object schema property definition. Cloud (PingOne
 * Advanced Identity Cloud) only — part of IDM's v2 schema API
 * (`Accept-API-Version: resource=2.0`), which lets individual property/
 * relationship definitions be read, created, updated, or deleted without
 * reading and rewriting the type's entire schema document. Not available on
 * ForgeOps/classic; use the config/managed whole-type-blob path there.
 * @param {string} type managed object type, e.g. alpha_user
 * @param {string} propertyName schema property name, e.g. custom_merchantId
 * @param {State} state library state
 * @throws {Error} if the type or the property name is not one name, or the type is a managed system object type (nothing is requested then)
 * @returns {Promise<ManagedObjectSchemaProperty>} a promise that resolves to the property definition
 */
export async function getManagedObjectSchemaProperty({
  type,
  propertyName,
  state,
}: {
  type: string;
  propertyName: string;
  state: State;
}): Promise<ManagedObjectSchemaProperty> {
  assertRegularManagedObjectType(type);
  assertOneName(propertyName, 'managed object schema property name');
  const urlString = util.format(
    managedObjectSchemaPropertyURLTemplate,
    getIdmBaseUrl(state),
    type,
    propertyName
  );
  const { data } = await generateIdmApi({
    requiredScopes: [Constants.AVAILABLE_SCOPES.IdmFullScope],
    requestOverride: managedObjectSchemaApiConfig,
    state,
  }).get(urlString);
  return data as ManagedObjectSchemaProperty;
}

/**
 * Create or update a single managed object schema property definition.
 * Cloud only — see {@link getManagedObjectSchemaProperty}.
 * @param {string} type managed object type, e.g. alpha_user
 * @param {string} propertyName schema property name, e.g. custom_merchantId
 * @param {ManagedObjectSchemaProperty} propertyData the property definition to write
 * @param {boolean} wait delay the response until an OSGi service event confirms the change has been consumed by the corresponding service or the request times out. Defaults to true: an immediately-following read or dependent write (e.g. the auto-created reverse side of a relationship property) can otherwise race the config's own asynchronous propagation and fail spuriously.
 * @param {State} state library state
 * @throws {Error} if the type or the property name is not one name, or the type is a managed system object type (nothing is requested then)
 * @returns {Promise<ManagedObjectSchemaProperty>} a promise that resolves to the written property definition
 */
export async function putManagedObjectSchemaProperty({
  type,
  propertyName,
  propertyData,
  wait = true,
  state,
}: {
  type: string;
  propertyName: string;
  propertyData: ManagedObjectSchemaProperty;
  wait?: boolean;
  state: State;
}): Promise<ManagedObjectSchemaProperty> {
  assertRegularManagedObjectType(type);
  assertOneName(propertyName, 'managed object schema property name');
  const urlString = util.format(
    wait
      ? `${managedObjectSchemaPropertyURLTemplate}?waitForCompletion=true`
      : managedObjectSchemaPropertyURLTemplate,
    getIdmBaseUrl(state),
    type,
    propertyName
  );
  const { data } = await generateIdmApi({
    requiredScopes: [Constants.AVAILABLE_SCOPES.IdmFullScope],
    requestOverride: managedObjectSchemaApiConfig,
    state,
  }).put(urlString, propertyData);
  return data as ManagedObjectSchemaProperty;
}

/**
 * Delete a single managed object schema property definition. Cloud only —
 * see {@link getManagedObjectSchemaProperty}.
 * @param {string} type managed object type, e.g. alpha_user
 * @param {string} propertyName schema property name, e.g. custom_merchantId
 * @param {boolean} wait delay the response until an OSGi service event confirms the change has been consumed by the corresponding service or the request times out. Defaults to true — see {@link putManagedObjectSchemaProperty}.
 * @param {State} state library state
 * @throws {Error} if the type or the property name is not one name, or the type is a managed system object type (nothing is requested then)
 * @returns {Promise<ManagedObjectSchemaProperty>} a promise that resolves to the deleted property definition
 */
export async function deleteManagedObjectSchemaProperty({
  type,
  propertyName,
  wait = true,
  state,
}: {
  type: string;
  propertyName: string;
  wait?: boolean;
  state: State;
}): Promise<ManagedObjectSchemaProperty> {
  assertRegularManagedObjectType(type);
  assertOneName(propertyName, 'managed object schema property name');
  const urlString = util.format(
    wait
      ? `${managedObjectSchemaPropertyURLTemplate}?waitForCompletion=true`
      : managedObjectSchemaPropertyURLTemplate,
    getIdmBaseUrl(state),
    type,
    propertyName
  );
  const { data } = await generateIdmApi({
    requiredScopes: [Constants.AVAILABLE_SCOPES.IdmFullScope],
    requestOverride: managedObjectSchemaApiConfig,
    state,
  }).delete(urlString);
  return data as ManagedObjectSchemaProperty;
}

/**
 * Get managed object
 * @param {string} type managed object type, e.g. alpha_user or user
 * @param {string} id managed object id
 * @param {string[]} id array of fields to include
 * @param {State} state library state
 * @throws {Error} if the type or the id is not one name, or the type is a managed system object type (nothing is requested then)
 * @returns {Promise<IdObjectSkeletonInterface>} a promise that resolves to an ObjectSkeletonInterface
 */
export async function getManagedObject({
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
  assertRegularManagedObjectType(type);
  assertOneName(id, 'managed object id');
  const fieldsParam = `_fields=${fields.join(',')}`;
  const urlString = util.format(
    `${managedObjectByIdURLTemplate}?${fieldsParam}`,
    getIdmBaseUrl(state),
    type,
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
 * Create managed object with server-generated id
 * @param {string} type managed object type
 * @param {IdObjectSkeletonInterface} moData managed object data
 * @param {State} state library state
 * @throws {Error} if the type is not one name, or the type is a managed system object type (nothing is requested then)
 * @returns {Promise<IdObjectSkeletonInterface>} a promise that resolves to an object containing a managed object
 */
export async function createManagedObject({
  type,
  moData,
  state,
}: {
  type: string;
  moData: IdObjectSkeletonInterface;
  state: State;
}): Promise<IdObjectSkeletonInterface> {
  assertRegularManagedObjectType(type);
  const urlString = util.format(
    createManagedObjectURLTemplate,
    getIdmBaseUrl(state),
    type
  );
  const { data } = await generateIdmApi({
    requiredScopes: [Constants.AVAILABLE_SCOPES.IdmFullScope],
    requestOverride: {},
    state,
  }).post(urlString, moData);
  return data;
}

/**
 * Create or update managed object
 * @param {string} id managed object id
 * @param {IdObjectSkeletonInterface} moData managed object
 * @param {boolean} failIfExists fail if exists
 * @param {State} state library state
 * @throws {Error} if the type or the id is not one name, or the type is a managed system object type (nothing is requested then)
 * @returns {Promise<IdObjectSkeletonInterface>} a promise that resolves to an object containing a managed object
 */
export async function putManagedObject({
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
  assertRegularManagedObjectType(type);
  assertOneName(id, 'managed object id');
  const urlString = util.format(
    managedObjectByIdURLTemplate,
    getIdmBaseUrl(state),
    type,
    id
  );
  const requestOverride = failIfExists
    ? { headers: { 'If-None-Match': '*' } }
    : {};
  const { data } = await generateIdmApi({
    requiredScopes: [Constants.AVAILABLE_SCOPES.IdmFullScope],
    requestOverride,
    state,
  }).put(urlString, moData);
  return data;
}

/**
 * Partially update a managed object, with an array of operations.
 * @param {string} type managed object type
 * @param {string} id managed object id
 * @param {PatchOperationInterface[]} operations array of operations
 * @param {string} rev revision
 * @param {State} state library state
 * @throws {Error} if the type or the id is not one name, or the type is a managed system object type (nothing is requested then)
 * @returns {Promise<IdObjectSkeletonInterface>} a promise that resolves to an object containing a managed object
 */
export async function patchManagedObject({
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
  assertRegularManagedObjectType(type);
  assertOneName(id, 'managed object id');
  const urlString = util.format(
    managedObjectByIdURLTemplate,
    getIdmBaseUrl(state),
    type,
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
 * Query managed object
 * @param {string} type managed object type, e.g. alpha_user or user
 * @param {string} filter CREST search filter
 * @param {string[]} id array of fields to include
 * @param {string} pageCookie paged results cookie
 * @param {State} state library state
 * @throws {Error} if the type is not one name, or the type is a managed system object type (nothing is requested then)
 * @returns {Promise<IdObjectSkeletonInterface[]>} a promise that resolves to an ObjectSkeletonInterface
 */
export async function queryManagedObjects({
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
  assertRegularManagedObjectType(type);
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
  const { data } = await generateIdmApi({
    requiredScopes: [Constants.AVAILABLE_SCOPES.IdmFullScope],
    requestOverride: {},
    state,
  }).get(urlString);
  return data as PagedResult<IdObjectSkeletonInterface>;
}

/**
 * Query related managed object
 * @param {object} params structured and named parameters
 * @param {string} params.type managed system object type, e.g. svcacct or teammember
 * @param {string} params.id managed object id
 * @param {string} params.relationship name of the relationship to query, e.g. "members" for team membership relationships
 * @param {string[]} params.fields array of fields to include
 * @param {string} params.pageCookie paged results cookie
 * @param {State} params.state library state
 * @throws {Error} if the type, the id or the relationship name is not one name, or the type is a managed system object type (nothing is requested then)
 * @returns {Promise<IdObjectSkeletonInterface[]>} a promise that resolves to an array of managed system objects
 */
export async function queryRelatedManagedObjects({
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
  assertRegularManagedObjectType(type);
  assertOneName(id, 'managed object id');
  assertOneName(relationship, 'managed object relationship name');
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
  const { data } = await generateIdmApi({
    requiredScopes: [Constants.AVAILABLE_SCOPES.IdmFullScope],
    requestOverride: {},
    state,
  }).get(urlString);
  return data as PagedResult<IdObjectSkeletonInterface>;
}

/**
 * Count managed objects matching a filter.
 *
 * @param {string} type managed object type, e.g. alpha_user or user
 * @param {string} filter CREST search filter
 * @param {State} state library state
 * @throws {Error} if the type is not one name, or the type is a managed system object type (nothing is requested then)
 * @returns {Promise<number>} a promise that resolves to an exact total when available
 */
export async function countManagedObjects({
  type,
  filter = 'true',
  state,
}: {
  type: string;
  filter?: string;
  state: State;
}): Promise<number> {
  assertRegularManagedObjectType(type);

  const urlString = util.format(
    countManagedObjectURLTemplate,
    getIdmBaseUrl(state),
    type,
    encodeURIComponent(filter)
  );
  const { data } = await generateIdmApi({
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
 * Query managed objects
 * @param {string} type managed object type
 * @param {string[]} fields fields to retrieve
 * @param {string} pageCookie paged results cookie
 * @throws {Error} if the type is not one name, or the type is a managed system object type (nothing is requested then)
 * @returns {Promise<{result: any[]; resultCount: number; pagedResultsCookie: any; totalPagedResultsPolicy: string; totalPagedResults: number; remainingPagedResults: number;}>} a promise that resolves to managed objects of the desired type
 */
export async function queryAllManagedObjectsByType({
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
  assertRegularManagedObjectType(type);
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
  const { data } = await generateIdmApi({
    requiredScopes: [Constants.AVAILABLE_SCOPES.IdmFullScope],
    state,
  }).get(urlString);
  return data;
}

/**
 * Delete managed object
 * @param {string} id managed object id
 * @param {State} state library state
 * @throws {Error} if the type or the id is not one name, or the type is a managed system object type (nothing is requested then)
 * @returns {Promise<IdObjectSkeletonInterface>} a promise that resolves to an object containing a managed object
 */
export async function deleteManagedObject({
  type,
  id,
  state,
}: {
  type: string;
  id: string;
  state: State;
}): Promise<IdObjectSkeletonInterface> {
  assertRegularManagedObjectType(type);
  assertOneName(id, 'managed object id');
  const urlString = util.format(
    managedObjectByIdURLTemplate,
    getIdmBaseUrl(state),
    type,
    id
  );
  const { data } = await generateIdmApi({
    requiredScopes: [Constants.AVAILABLE_SCOPES.IdmFullScope],
    requestOverride: {},
    state,
  }).delete(urlString);
  return data;
}
