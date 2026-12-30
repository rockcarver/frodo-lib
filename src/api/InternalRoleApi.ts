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
import {
  internalSystemRoleRefusal,
  listedInternalSystemRoleId,
} from './InternalSystemRoleApi';

const createInternalRoleURLTemplate = '%s/internal/role?_action=create';
const internalRoleByIdURLTemplate = '%s/internal/role/%s';
const queryAllInternalRolesURLTemplate = `%s/internal/role?_queryFilter=true&_pageSize=%s`;
const queryInternalRolesURLTemplate = `%s/internal/role?_queryFilter=%s&_pageSize=%s`;

export const DEFAULT_PAGE_SIZE: number = 1000;

/**
 * Whether the field of a patch operation is the id of the role: the pointer `/_id`, and the forms of it that a server may read the
 * same way, without the slash (`_id`) and with a slash at the end (`/_id/`).
 * @param {unknown} field the `field` of a patch operation
 * @returns {boolean} true for a field that names `_id`
 */
function isIdField(field: unknown): boolean {
  return typeof field === 'string' && field.replace(/^\/+|\/+$/g, '') === '_id';
}

/**
 * Refuse an id that a function of this module is about to put into the path of a request, or into the body of a write: the id of
 * a role is one name that holds no `;`, and it is never the id of an internal system role. The one-name check is the
 * precondition of the comparison with the list, and the refusal of a `;` keeps a role that a listing names with a path parameter
 * from being read, written or deleted as the role before it: the request path guard of `BaseApi` refuses a path that leaves its
 * route, for every request, but it reads a URL and not a slot or a body, so it cannot tell `openidm-admin/` from `openidm-admin`,
 * it does not see the `_id` of a body, and it leaves a `;` after a name alone. The checks run in this order, and the first ones
 * are what makes the comparison enough. A server may read more than one name in an id that holds a slash, `?`, `#` or `%`, trim a
 * blank at an end, decode `%2D` and resolve `..`, so a spelling of `openidm-admin` that is not exactly the id (`openidm-admin `,
 * `openidm%2Dadmin`, `x/../openidm-admin`) would reach the role through a function that only compared the id with the list. An id
 * that is not one name is refused, whatever it spells. A `;` ends the name for a server that cuts the path parameters off, so the
 * part before the first `;` has to be one name too (`openidm-admin ;x` is refused: a blank at the end of the name) and is the id
 * that is compared with the list (`openidm-admin;x` is refused as the system role). The comparison folds the id in the way of
 * `listedInternalSystemRoleId`: case, the compatibility forms of the letters, combining marks, format characters and the dashes.
 * An id that passed all of that and still holds a `;` is refused last, as not one name: the more specific refusals come first.
 * @param {unknown} id the id of a role: the id of a request path, or the `_id` of a body
 * @throws {Error} if the id is not one name, or holds a `;` (the message never holds it), or names an internal system role (nothing is requested then)
 */
function assertRegularRoleId(id: unknown): void {
  const NOT_ONE_NAME =
    'The internal role id is not one name (it is empty, `.` or `..`, or holds a slash, a backslash, `;`, `?`, `#`, `%`, a control character or a lone surrogate, or starts or ends with a blank).';
  if (typeof id !== 'string' || !isRequestSegment(id)) {
    throw new Error(NOT_ONE_NAME);
  }
  const beforeParameter = id.split(';')[0];
  if (!isRequestSegment(beforeParameter)) {
    throw new Error(NOT_ONE_NAME);
  }
  const listed = listedInternalSystemRoleId(beforeParameter);
  if (listed !== undefined) {
    throw new Error(internalSystemRoleRefusal(listed));
  }
  if (id.includes(';')) {
    throw new Error(NOT_ONE_NAME);
  }
}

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
    (role) => listedInternalSystemRoleId(role?._id) === undefined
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
 * @throws {Error} if the id is not one name, or is the id of an internal system role (no request is sent): `InternalSystemRoleApi` reads those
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
  assertRegularRoleId(id);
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
 * @throws {Error} if the data holds an `_id` that is not one name, or is the id of an internal system role (no request is sent)
 */
export async function createInternalRole({
  ioData,
  state,
}: {
  ioData: IdObjectSkeletonInterface;
  state: State;
}): Promise<IdObjectSkeletonInterface> {
  if (ioData?._id !== undefined && ioData._id !== null) {
    assertRegularRoleId(ioData._id);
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
 * @throws {Error} if the id, or the `_id` of the data, is not one name or is the id of an internal system role (no request is sent): no function writes those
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
  assertRegularRoleId(id);
  if (ioData?._id !== undefined && ioData._id !== null) {
    assertRegularRoleId(ioData._id);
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
 * Partially update an internal role, with an array of operations. No function of the ops layer or of the `frodo` facade calls it.
 * Of the operations it checks the ones that carry the new `_id` as a text in their `value` (the field `_id` in the forms `/_id`,
 * `_id` and `/_id/`); a `copy` or a `move` takes the value from another field (`from`) and carries none, so it is not checked, nor
 * is a `value` that is not a text.
 * @param {string} id internal role id
 * @param {PatchOperationInterface[]} operations array of operations
 * @param {string} rev revision
 * @param {State} state library state
 * @returns {Promise<IdObjectSkeletonInterface>} a promise that resolves to an object containing an internal role
 * @throws {Error} if the id, or a text that an operation sets as the field `_id`, is not one name or is the id of an internal system role (no request is sent): no function writes those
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
  assertRegularRoleId(id);
  for (const operation of operations ?? []) {
    if (isIdField(operation?.field) && typeof operation.value === 'string') {
      assertRegularRoleId(operation.value);
    }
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
 * @throws {Error} if the id is not one name, or is the id of an internal system role (no request is sent): `InternalSystemRoleApi` deletes those
 */
export async function deleteInternalRole({
  id,
  state,
}: {
  id: string;
  state: State;
}): Promise<IdObjectSkeletonInterface> {
  assertRegularRoleId(id);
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
