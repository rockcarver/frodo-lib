import util from 'util';
import { FrodoError } from '../ops/FrodoError';
import Constants from '../shared/Constants';
import { State } from '../shared/State';
import { getIdmBaseUrl } from '../utils/ForgeRockUtils';
import { IdObjectSkeletonInterface, PagedResult } from './ApiTypes';
import { generateIdmApi } from './BaseApi';

const internalRoleByIdURLTemplate = '%s/internal/role/%s';
const queryAllInternalRolesURLTemplate = `%s/internal/role?_queryFilter=true&_pageSize=%s`;

export const DEFAULT_PAGE_SIZE: number = 1000;

/**
 * The internal system roles: the roles that the platform defines itself when IDM starts for the first time (the `internal/role`
 * entries of its first-start data). They are known by id, never by what they grant: a built-in role that a tenant has given
 * privileges is still an internal system role, and a custom role that has no privileges is not one.
 *
 * The regular internal role module (`InternalRoleApi`) refuses these ids (and leaves the roles out of every list it reads), and
 * only this module reads and deletes them. The list is a snapshot of the built-in roles that frodo knows, kept in the order of
 * the ids. Ids are compared without regard to case (see `isInternalSystemRoleId`).
 */
export const INTERNAL_SYSTEM_ROLE_IDS: readonly string[] = [
  'openidm-admin',
  'openidm-authorized',
  'openidm-cert',
  'openidm-prometheus',
  'openidm-reg',
  'openidm-tasks-manager',
  'platform-provisioning',
];

/**
 * Whether an id is the id of an internal system role. The comparison ignores case, so `OpenIDM-Admin` is the role `openidm-admin`;
 * it compares the id as it is given and does not trim, decode or cut it, so `openidm-admin ` and `openidm%2Dadmin` are not system
 * role ids. No function puts such a spelling into the path of a request or the body of a write as an id: the functions of this
 * module refuse it, because it is not a member, and the functions of the regular module refuse it, because it is not one name
 * (`InternalRoleApi`). A name that a caller types to look a role up by its name goes into a query filter, and the roles that the
 * query answers with are filtered by their ids.
 * @param {unknown} id the id to check
 * @returns {boolean} true if the id is a text that is, apart from case, one of `INTERNAL_SYSTEM_ROLE_IDS`
 */
export function isInternalSystemRoleId(id: unknown): boolean {
  return (
    typeof id === 'string' &&
    INTERNAL_SYSTEM_ROLE_IDS.includes(id.toLowerCase())
  );
}

/**
 * The text of the error that a function of the regular internal role module (`InternalRoleApi`, `InternalRoleOps`) gives for an id
 * that is the id of an internal system role.
 * @param {string} id the id that was given, which is one of the listed ids apart from case
 * @returns {string} the message
 */
export function internalSystemRoleRefusal(id: string): string {
  return `Internal role '${id}' is an internal system role. Use the internal system role functions for this role.`;
}

/**
 * The spelling that the list holds for an id that is, apart from case, one of its ids; any other id as it is.
 * @param {string} id the id of an internal system role
 * @returns {string} the listed spelling of the id
 */
function listedSpelling(id: string): string {
  return (
    INTERNAL_SYSTEM_ROLE_IDS.find((listed) => listed === id.toLowerCase()) ?? id
  );
}

/**
 * The text of the error that a function of this module gives for an id that is not the id of an internal system role.
 * @param {string} id the id that was given
 * @returns {string} the message
 */
function unsupportedIdMessage(id: string): string {
  return `Unsupported internal system role: ${id}. The internal system roles are: ${INTERNAL_SYSTEM_ROLE_IDS.join(
    ', '
  )}`;
}

/**
 * Get internal system role
 * @param {string} id internal system role id, as listed in `INTERNAL_SYSTEM_ROLE_IDS` (case does not matter, the request is sent with the listed spelling)
 * @param {string[]} fields array of fields to include
 * @param {State} state library state
 * @returns {Promise<IdObjectSkeletonInterface>} a promise that resolves to an object containing an internal system role
 * @throws {FrodoError} if the id is not the id of an internal system role (no request is sent)
 */
export async function getInternalSystemRole({
  id,
  fields = ['*'],
  state,
}: {
  id: string;
  fields?: string[];
  state: State;
}): Promise<IdObjectSkeletonInterface> {
  if (!isInternalSystemRoleId(id)) {
    throw new FrodoError(unsupportedIdMessage(id));
  }
  const fieldsParam = `_fields=${fields.join(',')}`;
  const urlString = util.format(
    `${internalRoleByIdURLTemplate}?${fieldsParam}`,
    getIdmBaseUrl(state),
    listedSpelling(id)
  );
  const { data } = await generateIdmApi({
    requiredScopes: [Constants.AVAILABLE_SCOPES.IdmFullScope],
    requestOverride: {},
    state,
  }).get(urlString);
  return data as IdObjectSkeletonInterface;
}

/**
 * Query all internal roles and keep the internal system roles of the page. The request is the one that `queryAllInternalRoles` of
 * `InternalRoleApi` sends (the same URL), and the page is filtered in memory the other way round: the roles that are not internal
 * system roles are dropped, `resultCount` is adjusted to what is left and the paged results cookie is left as the server sent
 * it, so a reader goes on to the next page also when this page holds no system role.
 * @param {string[]} fields fields to retrieve
 * @param {number} pageSize page size
 * @param {string} pageCookie paged results cookie
 * @param {State} state library state
 * @returns {Promise<PagedResult<IdObjectSkeletonInterface>>} a promise that resolves to one page that holds only internal system roles
 */
export async function queryAllInternalSystemRoles({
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
  const page = data as PagedResult<IdObjectSkeletonInterface>;
  if (!Array.isArray(page?.result)) return page;
  const result = page.result.filter((role) =>
    isInternalSystemRoleId(role?._id)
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
 * Delete internal system role
 * @param {string} id internal system role id, as listed in `INTERNAL_SYSTEM_ROLE_IDS` (case does not matter, the request is sent with the listed spelling)
 * @param {State} state library state
 * @returns {Promise<IdObjectSkeletonInterface>} a promise that resolves to an object containing the deleted internal system role
 * @throws {FrodoError} if the id is not the id of an internal system role (no request is sent)
 */
export async function deleteInternalSystemRole({
  id,
  state,
}: {
  id: string;
  state: State;
}): Promise<IdObjectSkeletonInterface> {
  if (!isInternalSystemRoleId(id)) {
    throw new FrodoError(unsupportedIdMessage(id));
  }
  const urlString = util.format(
    internalRoleByIdURLTemplate,
    getIdmBaseUrl(state),
    listedSpelling(id)
  );
  const { data } = await generateIdmApi({
    requiredScopes: [Constants.AVAILABLE_SCOPES.IdmFullScope],
    requestOverride: {},
    state,
  }).delete(urlString);
  return data;
}
