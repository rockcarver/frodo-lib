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
 * the ids. The system functions compare an id exactly, apart from the case of the ASCII letters (`isInternalSystemRoleId`); the regular
 * functions refuse more than that, every spelling that folds onto one of the ids (`listedInternalSystemRoleId`).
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
 * An id in lower case, where only the ASCII letters change case: `OpenIDM-Admin` is `openidm-admin`, and the Kelvin sign (U+212A),
 * which the lower case of other functions maps to a `k`, stays what it is.
 * @param {string} id the id
 * @returns {string} the id with the letters A to Z in lower case
 */
function asciiLowerCase(id: string): string {
  return id.replace(/[A-Z]/g, (letter) =>
    String.fromCharCode(letter.charCodeAt(0) + 32)
  );
}

/**
 * Whether an id is the id of an internal system role, which is the test of the system functions and of the list of the system
 * roles. The comparison ignores the case of the ASCII letters, so `OpenIDM-Admin` is the role `openidm-admin`, and nothing else:
 * it does not trim, decode, cut or fold the id, so `openidm-admin `, `openidm%2Dadmin`, `openidm-admın` and the Kelvin sign in
 * `openidm-tasks-manager` are not system role ids. A system function never sends a spelling that is not the listed one. No
 * function puts such a spelling into the path of a request or the body of a write as an id: the functions of this module refuse it,
 * because it is not a member, and the functions of the regular module refuse it, because it is not one name or because it folds
 * onto a member (`listedInternalSystemRoleId`). A name that a caller types to look a role up by its name goes into a query filter,
 * and the roles that the query answers with are filtered by their ids.
 * @param {unknown} id the id to check
 * @returns {boolean} true if the id is a text that is, apart from the case of its ASCII letters, one of `INTERNAL_SYSTEM_ROLE_IDS`
 */
export function isInternalSystemRoleId(id: unknown): boolean {
  return (
    typeof id === 'string' &&
    INTERNAL_SYSTEM_ROLE_IDS.includes(asciiLowerCase(id))
  );
}

/** The dashes that a platform may match with the hyphen-minus: every dash of Unicode (category Pd, the full width and small forms among them), the minus sign and the hyphen bullet. */
const DASHES = /[\p{Pd}\u2043\u2212]/gu;

/** The characters that a platform may ignore: combining marks, format and control characters, unassigned code points (the default ignorable ones among them) and the Hangul fillers. */
const IGNORED = /[\p{M}\p{Cf}\p{Cc}\p{Cn}\u115F\u1160\u3164\uFFA0]/gu;

/**
 * The canonical form of a role id, the form in which the regular functions compare an id with the list. It folds the spellings that
 * a platform that matches ids loosely may treat as the same id, and a few more: a regular function refuses an id that the
 * platform may not match with a system role, which is the price of not knowing how the platform matches ids (it is not verified).
 * What it folds: the id is decomposed in its compatibility form (`NFKD`: full width and superscript letters, the long s and the
 * Kelvin sign become the ASCII letters), the combining marks, the format characters (the soft hyphen, the zero width space, the
 * byte order mark, the bidirectional controls), the control characters, the unassigned code points (among them the default
 * ignorable ones) and the Hangul fillers are removed, the dashes and the minus sign become `-`, the dotless i (U+0131) becomes `i`,
 * and the letters are put in lower case. What it does not fold: a server that normalises the whole path before it parses it, for
 * which U+037E, U+FF1B and U+FE54 act as `;` and U+FF0F as `/` (the checks of one name and of the `;` look at the id as it is
 * typed), and every equivalence that a platform may have and that is not listed here. The Mongolian free variation sign U+1806 is a
 * dash here (see `listedInternalSystemRoleId` for the other way a platform may read it).
 * @param {string} id the id
 * @returns {string} the canonical form of the id
 */
export function canonicalInternalRoleId(id: string): string {
  return id
    .normalize('NFKD')
    .replace(IGNORED, '')
    .replace(DASHES, '-')
    .replace(/\u0131/g, 'i')
    .toLowerCase();
}

/**
 * The internal system role that an id names, in the spelling of the list: the id itself apart from case, and every spelling that
 * folds onto it (`canonicalInternalRoleId`). It is the test of the regular functions, which refuse such an id, and of the regular
 * lists, which leave such a role out: a custom role whose id folds onto a system role id is refused too, which is the price of not
 * knowing how the platform matches ids. U+1806 is read both ways: as a dash that stands for the hyphen, and as a character that a
 * directory ignores, so an id that holds it is compared once with it as a dash and once without it.
 * @param {unknown} id the id to check
 * @returns {string | undefined} the listed id that the id names, or undefined when it names none
 */
export function listedInternalSystemRoleId(id: unknown): string | undefined {
  if (typeof id !== 'string') return undefined;
  const canonical = canonicalInternalRoleId(id);
  const withoutU1806 = canonicalInternalRoleId(id.replace(/\u1806/g, ''));
  return INTERNAL_SYSTEM_ROLE_IDS.find(
    (listed) => listed === canonical || listed === withoutU1806
  );
}

/**
 * The text of the error that a function of the regular internal role module (`InternalRoleApi`, `InternalRoleOps`) gives for an id
 * that is the id of an internal system role.
 * @param {string} id the listed id of the system role that the caller named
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
    INTERNAL_SYSTEM_ROLE_IDS.find((listed) => listed === asciiLowerCase(id)) ??
    id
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
